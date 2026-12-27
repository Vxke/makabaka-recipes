// Emulate the Android WebView lifecycle without a device, a persistent Chrome
// profile, on-disk cookbook storage or a real scheduled task.
import {strict as assert} from 'node:assert'
import {fileURLToPath} from 'node:url'
import {chromium} from 'playwright-core'
import {startServer} from './app/server.mjs'

const {server,localUrl,code}=await startServer({memory:true})
const origin=new URL(localUrl).origin
server.prependListener('request',req=>{
 if(req.headers['x-test-remote'])Object.defineProperty(req.socket,'remoteAddress',{value:'192.168.0.19',configurable:true})
})
let browser,context,phone
const errors=[]
const statuses=['synced','idle','retry','conflict','pair','confirm','unpaired','busy','error']
const pc=async(path='recipes',method='GET',payload)=>{
 const response=await fetch(origin+'/api/'+path,{method,headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)})
 assert.ok(response.ok,path+' returned '+response.status)
 return response.json()
}
const find=(book,id)=>book.recipes.find(r=>r.id===id)
const notes=r=>r.records.map(x=>x.note).sort()
const stored=()=>phone.evaluate(()=>Phone.state().local)
const act=key=>phone.locator('[data-action="'+key+'"]:visible').first().click()
const closePhone=async()=>{await phone.close();phone=null}
const record=(recipeId,note)=>phone.evaluate(async({recipeId,note})=>{
 await catalog('saveRecord',{recipeId,note,step:0,date:'2026-01-10',rating:5})
},{recipeId,note})

async function freshDevice(){
 if(context)await context.close()
 context=await browser.newContext({
  userAgent:'Mozilla/5.0 Android MakabakaAndroid/1.5 MakabakaLocal/1.5',
  viewport:{width:390,height:844},hasTouch:true,isMobile:true,reducedMotion:'reduce',
  extraHTTPHeaders:{'x-test-remote':'yes'}
 })
 context.setDefaultTimeout(6500)
 context.on('page',page=>page.on('pageerror',e=>errors.push(e.message)))
}
async function view(path,intercept){
 const page=await context.newPage()
 await page.route('**/*',route=>{
  const url=new URL(route.request().url())
  if(url.origin!==origin){errors.push('unexpected external request '+url.origin);return route.abort()}
  if(url.pathname==='/__offline/recipes')return route.fulfill({status:404,body:''})
  if(url.pathname.startsWith('/api/'))return intercept(route,url.pathname)
  return route.continue()
 })
 const response=await page.goto(origin+path)
 assert.equal(response.status(),200,path)
 return page
}
// All foreground reads after pairing are offline. A subsequent foreground
// reload therefore cannot hide a background failure by silently syncing.
async function foreground(pairName){
 assert.ok(!phone)
 let online=!!pairName
 phone=await view('/',route=>online?route.continue():route.abort('internetdisconnected'))
 if(pairName){
  await phone.fill('#pair input[aria-label=配对码]',code)
  await phone.fill('#pair [name=device]',pairName)
  await phone.check('#pair [name=remember]')
  await phone.click('#pair button')
 }
 await phone.locator('.card').first().waitFor()
 await phone.waitForFunction(()=>Phone.active&&Phone.state().local&&!Phone.state().syncing&&!busy)
 online=false
 await phone.evaluate(()=>Phone.poll())
 assert.equal(await phone.evaluate(()=>Phone.state().online),false)
}
async function verifyChunks(request){
 const bytes=request.postDataBuffer()
 assert.ok(bytes.length>49152,'test image should require multiple chunks')
 assert.equal(Number(request.headers()['x-makabaka-bytes']),bytes.length)
 const chunks=[]
 for(let offset=0;offset<bytes.length;){
  const encoded=await request.frame().page().evaluate(i=>window.makabakaSyncChunk(i),offset)
  assert.equal(typeof encoded,'string')
  const slice=Buffer.from(encoded,'base64')
  assert.ok(slice.length>0&&slice.length<=49152)
  assert.ok(slice.toString('base64')===encoded)
  chunks.push(slice)
  offset+=slice.length
 }
 assert.ok(chunks.length>=2)
 assert.ok(Buffer.concat(chunks).equals(bytes),'native transfer changed the POST body')
}
async function background(expected,{offline=false,onSync,allowWrite=false,checkChunks=false,differentHost=false,badStatus=false,draftOpen=false}={}){
 assert.equal(!!phone,draftOpen)
 const requests=[]
 let checked=false
 const page=await view('/background.html',async(route,path)=>{
  const req=route.request(),method=req.method(),headers=req.headers()
  requests.push(method+' '+path)
  if(requests.length===1){
   if(path!=='/api/status'||method!=='GET'||headers['x-makabaka-probe']!=='1'||headers.authorization!==undefined){
    errors.push('first background request was not an unauthenticated probe')
    return route.abort()
   }
   if(differentHost){
    const response=await route.fetch()
    const status=await response.json()
    if(status.authorized||!status.syncTarget){errors.push('probe returned no anonymous target');return route.abort()}
    const syncTarget=status.syncTarget.replace(/[a-f0-9]/i,x=>x==='1'?'2':'1')
    if(syncTarget===status.syncTarget)errors.push('could not create a distinct host identifier')
    return route.fulfill({response,json:{...status,syncTarget}})
   }
  }else if(differentHost){
   errors.push(headers.authorization?'sent credentials to another computer':'continued after mismatch')
   return route.abort()
  }else if(!headers.authorization){
   errors.push('missing credentials after the anonymous probe')
   return route.abort()
  }else if(badStatus&&path==='/api/status'){
   const response=await route.fetch(),status=await response.json()
   delete status.revision
   return route.fulfill({response,json:status})
  }
  if(offline)return route.abort('internetdisconnected')
  if(path==='/api/sync'&&method==='POST'){
   if(checkChunks){
    try{await verifyChunks(req);checked=true}
    catch(e){errors.push(e.message);return route.abort()}
   }
   if(onSync)return onSync(route)
  }
  return route.continue()
 })
 try{
  if(draftOpen)await page.bringToFront()
  assert.deepEqual(requests,[],'background work started before the native port arrived')
  await page.evaluate(()=>{
   const channel=new MessageChannel()
   window.bgResults=[]
   channel.port1.onmessage=e=>window.bgResults.push(e.data)
   window.postMessage('makabaka:background-port','*',[channel.port2])
  })
  await page.waitForFunction(()=>window.bgResults.length>0,null,{timeout:10000})
  assert.deepEqual(errors,[])
  const packets=await page.evaluate(()=>window.bgResults)
  assert.equal(packets.length,1)
  assert.equal(typeof packets[0],'string')
  const packet=JSON.parse(packets[0])
  assert.deepEqual(Object.keys(packet).sort(),['status','type'])
  assert.equal(packet.type,'bgResult')
  assert.ok(statuses.includes(packet.status),'unknown background result')
  assert.equal(packet.status,expected,requests.join(', '))
  const writes=requests.filter(x=>x==='POST /api/sync')
  if(differentHost||expected==='confirm')assert.deepEqual(requests,['GET /api/status'])
  if(expected==='unpaired')assert.deepEqual(requests,[])
  if(checkChunks){
   assert.equal(checked,true)
   assert.equal(await page.evaluate(()=>typeof window.makabakaSyncChunk),'undefined')
  }
  assert.ok(requests.every(x=>['GET /api/status','GET /api/recipes','POST /api/sync'].includes(x)))
  assert.equal(writes.length,allowWrite?1:0)
  return packet.status
 }finally{await page.close()}
}
async function offlineRecord(id,note){
 await foreground()
 await record(id,note)
 const saved=await stored()
 await closePhone()
 return saved
}
async function verifyOffline(id,expected,pending){
 await foreground()
 const {book,base,pending:queue}=await stored()
 assert.equal(queue.length,pending)
 assert.deepEqual(find(book,id),expected)
 if(!pending)assert.deepEqual(find(base,id),expected)
 await closePhone()
}
// Simulate a WebView that keeps its editor alive while the background task
// imports a new version. Check the persisted ID changed but its JS copy did not,
// so saving must really take the stale-write recovery path.
async function saveDraftAfterPull(id,selector,value,remoteFields){
 await foreground()
 await phone.locator('.tile[data-id="'+id+'"]').click()
 await act('edit')
 await phone.fill(selector,value)
 const before=(await stored()).id
 await pc('recipes/'+id,'PUT',{...find(await pc(),id),...remoteFields})
 const remote=await pc()
 await background('synced',{draftOpen:true})
 await phone.bringToFront()
 await phone.evaluate(()=>Phone.poll())
 const latest=await phone.evaluate(async()=>{
  const engine=await import('/sync-engine.mjs')
  const db=await engine.open()
  try{
   const {id,background,remoteRevision}=await engine.read(db,'current')
   return {id,background,remoteRevision}
  }finally{db.close()}
 })
 assert.equal(latest.background,true)
 assert.equal(latest.remoteRevision,remote.revision)
 assert.notEqual(latest.id,before)
 assert.equal((await stored()).id,before)
 assert.equal(await phone.evaluate(()=>dirty),true)
 assert.equal(await phone.inputValue(selector),value)
 await phone.click('#editor .footer .primary')
 await phone.locator('.detail').waitFor()
 const saved=await stored()
 assert.notEqual(saved.id,latest.id)
 assert.equal(saved.pending.length,1)
 await closePhone()
 assert.equal((await pc()).revision,remote.revision)
 return saved
}
try{
 browser=await chromium.launch({executablePath:process.env.MK_CHROME||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true})
 assert.equal((await pc('status')).memory,true)
 await freshDevice()
 await background('unpaired')
 await foreground('后台同步手机')
 const target=await phone.evaluate(()=>localStorage.getItem('mkbk-target-v15'))
 assert.ok(target)
 const original=await pc()
 assert.deepEqual(JSON.parse(target),{tag:(await pc('status')).syncTarget,id:original.libraryId})
 const title='手机离线记下的凉拌黄瓜'
 await act('new')
 await phone.fill('#editor [name=title]',title)
 await phone.fill('#editor .ingredient .name','黄瓜')
 await phone.fill('#editor .ingredient .amount','一根')
 await phone.fill('#editor .step-edit .text','洗净切片，装盘。')
 await phone.fill('#editor .step-edit .memo','现切现吃。')
 await phone.click('#editor .footer .primary')
 await phone.locator('.detail').waitFor()
 const id=await phone.evaluate(()=>current.id)
 await act('rec-new')
 await phone.locator('.rec-rate label').nth(4).click()
 await phone.fill('#rec-form textarea','第一次试做')
 await phone.setInputFiles('#rec-file',fileURLToPath(new URL('./app/web/images/shrimp.webp',import.meta.url)))
 await phone.locator('#rec-preview img').waitFor()
 await phone.click('#rec-form .primary')
 await phone.waitForFunction(()=>Phone.state().local.pending.length===2&&!busy)
 await closePhone()
 assert.equal((await pc()).revision,original.revision)
 await background('confirm',{differentHost:true})
 assert.equal((await pc()).revision,original.revision)
 await foreground()
 assert.equal((await stored()).pending.length,2)
 assert.equal(await phone.evaluate(()=>localStorage.getItem('mkbk-target-v15')),target)
 await closePhone()
 console.log('PASS 地址相同但电脑身份变化，匿名预检后不再发送任何请求，保留手机待同步内容')
 await background('synced',{allowWrite:true,checkChunks:true})
 const uploaded=await pc(),dish=find(uploaded,id)
 assert.equal(uploaded.recipes.length,original.recipes.length+1)
 assert.equal(dish.title,title)
 assert.equal(dish.steps[0].note,'现切现吃。')
 assert.deepEqual(notes(dish),['第一次试做'])
 assert.ok(dish.records[0].photo.startsWith('data:image/jpeg;base64,'))
 await verifyOffline(id,dish,0)
 await background('idle')
 console.log('PASS 未配对不写入，关闭前台后推送菜谱和含照片的记录，分块重组与请求体逐字节一致，再次执行无多余写入')

 await pc('recipes/'+id,'PUT',{...dish,title:'电脑改过的凉拌黄瓜'})
 await pc('catalog','POST',{revision:(await pc()).revision,action:'saveRecord',recipeId:id,note:'电脑追加记录',date:'2026-01-11',rating:4})
 const updated=find(await pc(),id)
 await background('synced')
 await foreground()
 assert.equal(await phone.locator('.card[data-key="'+id+'"] .card-title').innerText(),updated.title)
 assert.deepEqual(find((await stored()).book,id),updated)
 assert.equal((await stored()).pending.length,0)
 await closePhone()
 console.log('PASS 后台拉取网页更改，重新离线打开前台即可看到更新')

 const retry=await offlineRecord(id,'网络断开时的记录')
 const beforeRetry=(await pc()).revision
 await background('error',{badStatus:true})
 await background('retry',{offline:true})
 assert.equal((await pc()).revision,beforeRetry)
 await verifyOffline(id,find(retry.book,id),1)
 await background('synced',{allowWrite:true})
 const recovered=find(await pc(),id)
 assert.deepEqual(notes(recovered),notes(find(retry.book,id)))
 await verifyOffline(id,recovered,0)
 console.log('PASS 网络不可达保留待同步数据，恢复连接后自动重试')

 const lost=await offlineRecord(id,'提交成功但断线')
 let acknowledged
 await background('retry',{allowWrite:true,onSync:async route=>{
  const response=await route.fetch()
  if(response.ok())acknowledged=await response.json()
  return route.abort('connectionreset')
 }})
 assert.ok(acknowledged)
 assert.deepEqual(notes(find(acknowledged,id)),notes(find(lost.book,id)))
 await verifyOffline(id,find(lost.book,id),1)
 await background('synced')
 const replay=await pc()
 assert.equal(replay.revision,acknowledged.revision)
 assert.deepEqual(find(replay,id),find(acknowledged,id))
 await verifyOffline(id,find(replay,id),0)
 console.log('PASS 丢失成功回执后重试不重复记录，不额外提升版本')

 // Let the server accept a write, but hold its response until a new
 // foreground page has committed another edit to the same origin's IndexedDB.
 await offlineRecord(id,'后台已提交')
 const ready=Promise.withResolvers(),release=Promise.withResolvers()
 const bg=background('busy',{allowWrite:true,onSync:async route=>{
  const response=await route.fetch()
  ready.resolve(response.status())
  await release.promise
  return route.fulfill({response})
 }})
 try{
  assert.equal(await Promise.race([ready.promise,bg]),200)
  await foreground()
  await record(id,'前台新加的记录')
  assert.equal((await stored()).pending.length,2)
  await closePhone()
 }finally{release.resolve();await bg}
 await foreground()
 const newer=await stored()
 assert.ok(newer.pending.length>0)
 assert.ok(notes(find(newer.book,id)).includes('前台新加的记录'))
 await closePhone()
 await background('synced',{allowWrite:true})
 const converged=find(await pc(),id)
 assert.deepEqual(notes(converged),[...notes(find(replay,id)),'后台已提交','前台新加的记录'].sort())
 await verifyOffline(id,converged,0)
 console.log('PASS 后台旧回执不覆盖新打开的前台所做修改，两次提交最终收敛')

 const memo='手机先写下，电脑改用时后才保存'
 const disjoint=await saveDraftAfterPull(id,'#editor .step-edit .memo',memo,{minutes:31})
 assert.equal(find(disjoint.book,id).minutes,31)
 assert.equal(find(disjoint.book,id).steps[0].note,memo)
 await background('synced',{allowWrite:true})
 const merged=find(await pc(),id)
 assert.equal(merged.minutes,31)
 assert.equal(merged.steps[0].note,memo)
 assert.deepEqual(notes(merged),notes(converged))
 await verifyOffline(id,merged,0)
 console.log('PASS 前台未保存的步骤备注跨后台拉取更新，恢复后保存同时保留电脑改过的用时')

 const conflict=await saveDraftAfterPull(id,'#editor [name=title]','手机冲突版本',{title:'电脑冲突版本'})
 const otherSide=await pc()
 await background('conflict')
 assert.equal((await pc()).revision,otherSide.revision)
 assert.equal(find(await pc(),id).title,'电脑冲突版本')
 assert.equal(find(conflict.book,id).title,'手机冲突版本')
 await verifyOffline(id,find(conflict.book,id),1)
 console.log('PASS 前台未保存的菜名与后台拉取的电脑菜名冲突，保存后仍保留双方版本等待裁决')

 const device=(await pc('devices')).devices.find(x=>x.name==='后台同步手机')
 await pc('devices/'+device.id,'DELETE')
 await background('pair')
 assert.equal((await pc()).revision,otherSide.revision)
 await verifyOffline(id,find(conflict.book,id),1)
 console.log('PASS 电脑撤销授权后后台提示重新配对，不写入电脑也不移除本地修改')

 await freshDevice()
 await foreground('待核对的手机')
 await record(id,'另一台手机未同步的修改')
 const old=await stored()
 await closePhone()
 const {backups}=await pc('backups')
 const {libraryId,revision}=await pc()
 const restored=await pc('backups/restore','POST',{id:backups[0].id,libraryId,revision})
 assert.notEqual(restored.libraryId,old.book.libraryId)
 await background('confirm')
 assert.equal((await pc()).revision,restored.revision)
 await foreground()
 const retained=await stored()
 assert.deepEqual(retained.book,old.book)
 assert.deepEqual(retained.pending,old.pending)
 await closePhone()
 assert.deepEqual(errors,[])
 console.log('PASS 电脑恢复备份换库后后台不自动合并，保留手机内容等待确认')
}finally{
 await browser?.close()
 server.closeAllConnections()
 server.close()
}
