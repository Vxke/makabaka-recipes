import {chromium} from 'playwright-core'
import {startServer} from '../app/server.mjs'
import {strict as assert} from 'node:assert'
import fs from 'node:fs'
import {join,extname} from 'node:path'
const dir=import.meta.dirname
const server=await startServer({memory:true})
const port=server.localUrl
server.server.prependListener('request',req=>{if(req.headers['x-test-phone'])Object.defineProperty(req.socket,'remoteAddress',{value:'192.168.0.32',configurable:true})})
const browser=await chromium.launch({headless:true,executablePath:process.env.MK_CHROME||'C:/Program Files/Google/Chrome/Application/chrome.exe'})
const log=[],errors=[],id='example-pork',privateText='自己的批注：糖减半',recText='私密心得 651',photo='data:image/jpeg;base64,/9j/2Q=='
const ok=x=>{log.push(x);console.log('PASS '+x)}
const pc=async (path='recipes',data,method=data?'POST':'GET')=>{
 const r=await fetch(port+'/api/'+path,{method,body:data?JSON.stringify(data):undefined,headers:{'Content-Type':'application/json'}})
 const value=await r.json();assert.ok(r.ok,value.error);return value
}
const cat=async (action,fields)=>pc('catalog',{action,revision:(await pc()).revision,...fields})
const dish=b=>b.recipes.find(x=>x.id===id)
const state=async p=>p.evaluate(()=>({role:info?.role,reader:Phone.isReader(),local:Phone.state().local,view:recipes.find(x=>x.id==='example-pork'),orphaned:Phone.orphaned()}))
const btn=(p,k)=>p.locator('[data-action="'+k+'"]:visible').first().click()
const yes=p=>p.click('#confirm [value=yes]')
const settle=async p=>{await p.waitForSelector('.tile');await p.waitForFunction(()=>!busy&&!Phone.state().syncing)}
const poll=async p=>{await p.evaluate(()=>Phone.poll());await p.waitForFunction(()=>!Phone.state().syncing)}
const ctx=async (web=false)=>{
 const calls=[],net={offline:false}
 const c=await browser.newContext({userAgent:web?'Chrome Test Web':'Android MakabakaAndroid/1.6.0 MakabakaLocal/1.6.0',viewport:{width:web?1160:390,height:860},extraHTTPHeaders:{'x-test-phone':'1'},hasTouch:!web,isMobile:!web,deviceScaleFactor:1,reducedMotion:'reduce'})
 c.setDefaultTimeout(5500)
 c.on('page',p=>p.on('pageerror',e=>errors.push(e.message)))
 await c.route('**/*',r=>{
  const req=r.request(),path=new URL(req.url()).pathname
  if(new URL(req.url()).origin!==port)return r.abort()
  if(path==='/__offline/recipes')return r.fulfill({status:404,body:''})
  if(path.startsWith('/api/')){
   const msg=req.postData()||''
   if([privateText,recText,photo].some(x=>msg.includes(x)))errors.push('private data on network '+path)
   calls.push(req.method()+' '+path)
   return net.offline?r.abort('internetdisconnected'):r.continue()
  }
  if(!web&&process.env.MK_WEB){
    const file=join(process.env.MK_WEB,path==='/'?'index.html':path.slice(1))
    if(!fs.existsSync(file))return r.fulfill({status:404})
    return r.fulfill({path:file,contentType:['.mjs','.js'].includes(extname(file))?'text/javascript':undefined})
  }
  return r.continue()
 })
 const p=await c.newPage()
 await p.goto(port)
 await p.fill('#pair [aria-label=配对码]',server.readerCode)
 await p.click('#pair button')
 await settle(p)
 return {p,c,calls,net}
}
const bg=async (c,expected)=>{
 const p=await c.newPage();await p.goto(port+'/background.html')
 const status=await p.evaluate(()=>new Promise((resolve,reject)=>{
  const ch=new MessageChannel()
  ch.port1.onmessage=e=>resolve(JSON.parse(e.data).status)
  setTimeout(()=>reject(Error('timeout')),6500)
  window.postMessage('makabaka:background-port','*',[ch.port2])
 }))
 await p.close();assert.equal(status,expected)
}
async function add(p){
 await p.evaluate(async({id,photo,privateText,recText})=>{
  const r=recipes.find(x=>x.id===id)
  await catalog('favorite',{id,version:r.version,favorite:true})
  await catalog('saveMyNote',{recipeId:id,step:1,text:privateText,targetText:r.steps[0].text})
  await catalog('saveRecord',{recipeId:id,step:1,date:'2026-01-05',rating:4,note:recText,targetText:r.steps[0].text,photo})
 },{id,photo,privateText,recText})
}
function check(s,index=0){
 assert.ok(s.reader&&s.view.favorite)
 assert.equal(s.view.records[0].note,recText);assert.equal(s.view.records[0].photo,photo)
 assert.equal(s.view.steps[index].myNotes[0].text,privateText)
 assert.equal(s.local.pending.length,0)
 assert.ok(!JSON.stringify(s.local.book).includes(privateText))
}
const snap=async(p,name)=>{await p.waitForTimeout(150);await p.screenshot({path:join(dir,name+'.png')})}
try{
 const owner=dish(await pc())
 await cat('favorite',{id,version:owner.version,favorite:true})
 await cat('saveRecord',{recipeId:id,step:0,note:'管理员的个人记录',rating:4,date:'2025-05-15'})
 const old=await pc()
 const a=await ctx(),b=await ctx(),w=await ctx(true)
 for(const m of [a,b,w]){
  const first=await state(m.p)
  assert.equal(first.role,'reader');assert.equal(first.view.records.length,0)
  assert.equal(first.view.favorite,false);assert.ok(!JSON.stringify(first.local).includes('管理员的个人记录'))
 }
 ok('两部手机与一个网页仅收到公共菜谱，管理员收藏和实践记录未下发')
 a.net.offline=true;await poll(a.p);await add(a.p);check(await state(a.p))
 await a.p.reload();await settle(a.p);check(await state(a.p))
 assert.equal((await state(b.p)).view.records.length,0)
 assert.equal((await state(w.p)).view.favorite,false)
 a.net.offline=false;await poll(a.p)
 assert.deepEqual(await pc(),old)
 ok('离线、重启及重连保留三种个人数据和照片，无设备间串写')
 await add(w.p)
 await btn(w.p,'sync-center');await snap(w.p,'web-sync')
 const download=w.p.waitForEvent('download')
 await btn(w.p,'sync-export')
 const file=await download
 const raw=fs.readFileSync(await file.path(),'utf8')
 const profile=JSON.parse(raw)
 assert.equal(profile.type,'makabaka-personal-v1')
 assert.ok(!profile.recipes&&!raw.includes('管理员的个人记录')&&!raw.includes('mkbk-pair'))
 await w.p.reload();await settle(w.p);check(await state(w.p))
 const backup=await a.p.evaluate(()=>Phone.backup())
 assert.deepEqual(Object.keys(backup).sort(),['exportedAt','personal','type'])
 await btn(b.p,'sync-center');await b.p.setInputFiles('#sync-file',{name:'personal.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(backup))})
 await yes(b.p);await b.p.waitForFunction(()=>!busy)
 check(await state(b.p));await b.p.waitForSelector('[data-action=sync-undo]');await btn(b.p,'sync-undo');await yes(b.p);await b.p.waitForFunction(()=>!busy)
 assert.equal((await state(b.p)).view.records.length,0)
 ok('网页下载和手机恢复、撤销个人备份均可用，备份不包含公共库或管理员资料')
 const r=dish(old)
 const marked=r.steps.map((s,i)=>({...s,rowId:s.rowId||'orig_'+r.version+'_'+i}))
 const first=marked.shift()
 marked.push({...first,text:'先按新配方处理五花肉'})
 await pc('recipes/'+id,{...r,steps:marked},'PUT')
 const idx=marked.length-1
 await a.p.close();await bg(a.c,'synced')
 a.net.offline=true
 a.p=await a.c.newPage();await a.p.goto(port);await settle(a.p)
 check(await state(a.p),idx);assert.equal((await state(a.p)).view.steps[idx].text,'先按新配方处理五花肉')
 ok('后台只下载，重排并更新步骤后原批注跟随同一编号，照片保留')
 const second=dish(await pc());second.steps.pop();await pc('recipes/'+id,second,'PUT')
 a.net.offline=false;await poll(a.p)
 assert.equal((await state(a.p)).view.unmatchedNotes[0].text,privateText)
 await cat('deleteRecipes',{ids:[id]});await poll(a.p)
 const hidden=await state(a.p);assert.ok(!hidden.view);assert.equal(hidden.orphaned[0].notes[0].text,privateText)
 await cat('restoreRecipe',{id});await poll(a.p)
 assert.equal((await state(a.p)).view.records[0].photo,photo)
 assert.equal((await state(a.p)).view.unmatchedNotes.length,1)
 ok('步骤消失留待关联，整道菜移除后个人内容可查看，恢复可再找回')
 const onlyRead=m=>m.calls.filter(s=>!['GET /api/status','GET /api/recipes','POST /api/pair'].includes(s))
 for(const m of [a,b,w])assert.deepEqual(onlyRead(m),[])
 ok('三端网络观察只出现配对和读取请求，普通用户 0 次写入或上传')
 const dev=(await pc('devices')).devices.find(x=>x.role==='reader')
 await pc('devices/'+dev.id,null,'DELETE')
 await poll(a.p);await poll(b.p)
 assert.equal([await a.p.evaluate(()=>Phone.state().auth),await b.p.evaluate(()=>Phone.state().auth)].filter(Boolean).length,1)
 assert.equal((await state(a.p)).view.records[0].photo,photo)
 ok('设备撤销后停止读取更新，已存个人记录仍在')
 assert.deepEqual(errors,[])
 fs.writeFileSync(join(dir,'verify.json'),JSON.stringify(log,null,2))
}catch(e){
 for(const c of browser.contexts())for(const p of c.pages())console.log((await p.locator('body').innerText().catch(()=>'' )).slice(-300))
 console.log(errors);throw e
}finally{await browser.close();server.server.closeAllConnections();server.server.close()}
