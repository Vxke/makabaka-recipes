import {strict as assert} from 'node:assert'
import {chromium} from 'playwright-core'
import {startServer} from './app/server.mjs'
import fs from 'node:fs'
fs.mkdirSync('art',{recursive:true})
const {server,localUrl,code}=await startServer({memory:true})
server.prependListener('request',req=>{
 if(req.headers['x-test-remote'])Object.defineProperty(req.socket,'remoteAddress',{value:'192.168.0.12',configurable:true})
})
const browser=await chromium.launch({executablePath:process.env.MK_CHROME||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true})
const errors=[]
let p,off=false
const init=async(options={})=>{
 const page=await browser.newPage(options)
 page.setDefaultTimeout(5500)
 page.on('pageerror',e=>{console.log(e);errors.push(e.message)})
 await page.route('**/api/**',route=>off&&options.isMobile?route.abort():route.continue())
 await page.goto(localUrl)
 return page
}
const mobile=()=>init({viewport:{width:390,height:824},userAgent:'Android MakabakaAndroid/1.4 MakabakaLocal/1.4',isMobile:true,hasTouch:true,deviceScaleFactor:1,reducedMotion:'reduce',extraHTTPHeaders:{'x-test-remote':'yes'}})
const get=async(path='recipes')=>(await fetch(localUrl+'/api/'+path)).json()
const send=async(path,method,obj)=>{
 const res=await fetch(localUrl+'/api/'+path,{method,headers:{'Content-Type':'application/json'},body:JSON.stringify(obj)})
 const data=await res.json()
 assert.ok(res.ok,JSON.stringify(data).slice(0,100))
 return data
}
const act=async a=>p.locator('[data-action="'+a+'"]').first().click()
const click=async sel=>p.locator(sel).first().click()
const wait=async sel=>p.locator(sel).first().waitFor()
const idle=async()=>p.waitForFunction(()=>!busy&&!Phone.state().syncing)
const synced=async()=>p.waitForFunction(()=>!busy&&Phone.state().online&&Phone.state().auth&&!Phone.state().target&&!Phone.state().syncing&&Phone.state().local?.pending.length===0&&!Phone.state().local?.paused)
const close=async()=>{await act('close');await p.waitForTimeout(150)}
const yes=()=>click('#confirm [value=yes]')
const recipe=async()=> (await get()).recipes.find(r=>r.id==='example-shrimp')
const open=async()=>click('[data-key=example-shrimp] .tile')
const shot=async key=>{
 await p.waitForTimeout(170)
 const bad=await p.evaluate(()=>[...document.querySelectorAll('body,#panel[open],.sync-page,.sync-entry, .sync-summary, #offline-banner, .sync-queue')].filter(x=>x.scrollWidth>x.clientWidth+1).map(x=>x.id||x.className||x.nodeName))
 assert.deepEqual(bad,[])
 await p.screenshot({path:'art/sync-'+key+'.png'})
}
const pair=async()=>{await wait('#pair');await p.fill('#pair input[aria-label=配对码]',code);await p.fill('#pair [name=device]','厨房的小手机');await click('#pair button');await wait('.card');await idle()}
const tick=async()=>p.evaluate(()=>Phone.poll())
try{
 p=await mobile()
 await pair()
 assert.equal((await get('devices')).devices.length,1)
 const original=(await recipe())
 off=true;await tick()
 await open();await act('edit')
 await p.locator('.step-edit .memo').first().fill('虾仁提前吸干水分，炒出来更香。')
 await click('#editor .primary');await wait('.detail')
 await act('rec-new');await p.locator('.rec-rate label').nth(4).click()
 await p.fill('#rec-form textarea','这次加了少许白胡椒，家里人都喜欢。')
 await p.setInputFiles('#rec-file','app/web/images/shrimp.webp')
 await wait('#rec-preview img');await click('#rec-form .primary')
 await wait('.rec-shot');await idle()
 await p.reload();await wait('.card');await idle()
 assert.equal(await p.evaluate(()=>Phone.state().local.pending.length),2)
 assert.deepEqual(await recipe(),original)
 await shot('home')
 await act('sync-center');await shot('center')
 await p.evaluate(()=>{
  const ports=new MessageChannel()
  let received=[],size=0
  const ack=(status)=>ports.port1.postMessage(JSON.stringify({type:'backupResult',status,next:received.length}))
  ports.port1.onmessage=e=>{
   const data=JSON.parse(e.data)
   if(data.type==='backupStart'){size=data.bytes;ack('ready')}
   if(data.type==='backupChunk'){
    if(data.index!==received.length)throw Error('invalid chunk')
    const raw=atob(data.data)
    if(raw.length>49152)throw Error('too large')
    received.push(Uint8Array.from(raw,c=>c.charCodeAt(0)));ack('chunk')
   }
   if(data.type==='backupEnd'){
    window.chunks=received.length
    const file=new Blob(received)
    if(file.size!==size)throw Error('size mismatch')
    file.text().then(t=>window.exported=t)
    ack('saved')
   }
  }
  window.postMessage('makabaka:template-port','*',[ports.port2])
 })
 await act('sync-export');await p.waitForFunction(()=>window.exported)
 const raw=await p.evaluate(()=>window.exported),copy=JSON.parse(raw)
 assert.ok(await p.evaluate(()=>window.chunks>=2))
 assert.equal(copy.mobile.pendingCount,2)
 assert.ok(copy.recipes.find(r=>r.id===original.id).records[0].photo.startsWith('data:image/jpeg;base64,'))
 assert.ok(!raw.includes(await p.evaluate(()=>localStorage.getItem('mkbk-pair'))))
 const one=p
 p=await mobile();await wait('#pair')
 await p.setInputFiles('#sync-file',{name:'备份.json',mimeType:'application/json',buffer:Buffer.from(raw)})
 await wait('#sync-box')
 assert.deepEqual(await p.evaluate(()=>Phone.state().local.book.recipes),copy.recipes)
 await p.reload();await wait('.card');await idle()
 assert.deepEqual(await p.evaluate(()=>Phone.state().local.book.recipes),copy.recipes)
 await p.close();p=one
 console.log('PASS 离线改步骤、拍照实践、重启保留、分块备份、另一台离线手机恢复')
 const other=await recipe()
 other.steps[0].note='先用厨房纸吸水，热锅后再下虾仁。'
 await send('recipes/'+other.id,'PUT',other)
 await send('catalog','POST',{action:'saveRecord',revision:(await get()).revision,recipeId:other.id,step:0,date:'2026-12-20',rating:4,note:'电脑端的第二条记录'})
 off=false;await p.evaluate(()=>window.dispatchEvent(new Event('online')))
 await wait('#sync-resolve')
 await click('#sync-resolve [value=both]')
 await shot('conflict')
 await act('sync-resolve');await synced()
 const after=await get()
 assert.equal(after.recipes.length,copy.recipes.length+1)
 assert.ok(after.recipes.some(r=>r.steps[0].note===other.steps[0].note))
 assert.ok(after.recipes.some(r=>r.steps[0].note.startsWith('虾仁提前')))
 assert.equal((await recipe()).records.length,2)
 await close()
 console.log('PASS 重连自动检测冲突，保留两份，实践记录合并')
 off=true;await tick()
 await open();await act('remove');await yes();await idle()
 await act('sync-center');await act('sync-trash');await wait('.sync-entry')
 await shot('trash')
 await act('sync-restore');await idle()
 assert.equal(await p.evaluate(()=>recipes.find(r=>r.id==='example-shrimp').records.length),2)
 await close();off=false;await tick();await synced()
 const pc=await init(),ph=p
 p=pc;await wait('.card');await act('connection');await act('sync-devices');await wait('.sync-entry')
 await act('sync-revoke');await yes();await wait('.sync-none');await close()
 p=ph;await tick();await act('sync-center');await wait('[data-action=sync-pair]')
 await act('sync-pair');await p.fill('#confirm [name=code]',code);await yes();await synced();await wait('.sync-summary.done')
 p=pc;await act('connection');await act('sync-backups');await wait('.sync-entry')
 const oldId=(await get()).libraryId
 await act('sync-rollback');await yes();await wait('.sync-entry:nth-of-type(2)')
 assert.notEqual((await get()).libraryId,oldId)
 p=ph;await tick();await wait('[data-action=sync-pair]')
 await act('sync-pair');await p.fill('#confirm [name=code]',code);await yes()
 await wait('[data-action=sync-replace]')
 await act('sync-replace');await yes();await synced()
 assert.equal(await p.evaluate(()=>Phone.state().local.book.libraryId),(await get()).libraryId)
 await close();await act('sync-center');await wait('[data-action=sync-undo]')
 assert.equal(errors.length,0)
 console.log('PASS 回收恢复、电脑撤销、手机重新配对、每日备份恢复、更换库隔离及保留本机回退副本')
}catch(e){
 if(p){console.log(await p.locator('body').innerText().then(t=>t.slice(-550)));console.log(await p.evaluate(()=>typeof Phone!=='undefined'?{issue:Phone.state().issue,online:Phone.state().online,auth:Phone.state().auth,busy,screen}:{}));await p.screenshot({path:'art/sync-error.png'})}
 throw e
}finally{await browser.close();server.closeAllConnections();server.close()}
