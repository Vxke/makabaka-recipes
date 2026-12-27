import { strict as assert } from 'node:assert'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { chromium } from 'playwright-core'
import { startServer } from './app/server.mjs'

const out=resolve(import.meta.dirname,'qa151-settings')
await mkdir(out,{recursive:true})
const browser=await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true})
const mobile={viewport:{width:375,height:790},hasTouch:true,isMobile:true,userAgent:'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 Chrome/129.0.0.0 Mobile Safari/537.36 MakabakaAndroid/1.5 MakabakaLocal/1.5'}
const desktop={viewport:{width:1140,height:810}}
const errors=[]
const evidence={}
async function page(opts){
 const p=await browser.newPage(opts)
 p.setDefaultTimeout(5000)
 p.on('pageerror',e=>errors.push(e.message))
 return p
}
const action=(p,a)=>p.locator('[data-action="'+a+'"]:visible').first().click()
const yes=p=>p.locator('#confirm button[value=yes]').click()
const shot=async(p,file)=>{await p.waitForTimeout(225);await p.screenshot({path:resolve(out,file+'.png')})}
const statusTick=p=>p.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')))
const stop=async session=>{session.server.closeAllConnections();await new Promise(done=>session.server.close(done))}
async function session(){
 const first=await startServer({memory:true}),url=first.localUrl
 let current=first
 async function api(path,method='GET',body){
  const res=await fetch(url+'/api/'+path,{method,headers:{'Content-Type':'application/json'},body:body&&JSON.stringify(body)})
  const data=await res.json()
  assert.ok(res.ok,data.error)
  return data
 }
 const read=()=>api('recipes')
 async function edit(action,fields){
  const {libraryId,revision}=await read()
  return api('catalog','POST',{libraryId,revision,action,...fields})
 }
 const id='example-pork'
 const drop=()=>edit('deleteRecipes',{ids:[id]})
 async function replace(title){
  const restored=await edit('restoreRecipe',{id})
  if(title){
   const old=restored.recipes.find(r=>r.id===id)
   await api('recipes/'+id,'PUT',{...old,title})
   await edit('saveRecord',{recipeId:id,date:'2026-12-26',step:1,rating:5,note:'刚加的心得'})
  }
  return drop()
 }
 async function restart(){
  const port=current.server.address().port,oldCode=current.code
  do{
   await stop(current)
   current=await startServer({memory:true,port})
  }while(current.code===oldCode)
  return current.code
 }
 return {api,read,edit,id,drop,replace,url,code:first.code,restart,close:()=>stop(current)}
}
async function openRecycle(url){
 const p=await page(desktop)
 await p.goto(url)
 await p.locator('.tile').first().waitFor()
 await action(p,'connection')
 await action(p,'sync-trash')
 return p
}
async function recycle(){
 const s=await session()
 try{
  await s.drop()
  const p=await openRecycle(s.url)
  const seen=[]
  p.on('request',r=>{if(r.url().endsWith('/api/catalog'))seen.push(r.postDataJSON())})
  const title='红烧肉 · 妈妈新配方'
  const next=await s.replace(title)
  const other=await openRecycle(s.url)
  // 等待网页内置十秒轮询。无需手动刷新。
  await p.waitForFunction(rev=>document.querySelector('[data-trash-revision]')?.dataset.trashRevision===rev,next.revision,{timeout:15500})
  for(const tab of [p,other])assert.equal(await tab.locator('.sync-entry b').textContent(),title)
  await shot(p,'01-A-refreshed')
  await shot(other,'01-B-reopened')
  const confirm=async (title,count=2)=>{
   await action(p,'sync-purge')
   assert.ok((await p.locator('#confirm-title').innerText()).includes(title))
   const text=await p.locator('#confirm p').innerText()
   assert.match(text,/删除于 .*\d+:\d+:\d+/)
   assert.ok(text.includes('含 '+count+' 条实践记录'))
  }
  await confirm(title,1)
  await shot(p,'01-confirm-with-name')
  const second=await s.replace('红烧肉 · 新增记录后再次删除')
  // 1.5.2 确认期间暂停页面替换。模拟已有其他流程提交了新快照。
  await statusTick(p)
  assert.equal(await p.evaluate(()=>revision),next.revision)
  await p.evaluate(data=>adopt(data),second)
  await p.waitForFunction(rev=>revision===rev,second.revision)
  await yes(p)
  await p.locator('.error:visible').waitFor()
  assert.equal(seen.length,0)
  assert.equal(await p.locator('.sync-entry b').textContent(),second.trash[0].recipe.title)
  assert.equal((await s.read()).trash[0].recipe.records.length,2)
  await shot(p,'01-no-purge-during-confirm')
  // 另一种竞态，服务器已经有新条目，当前网页还没收到新版。
  await confirm(second.trash[0].recipe.title)
  const third=await s.replace()
  const rejected=p.waitForResponse(r=>r.url().endsWith('/api/catalog')&&r.status()===409)
  await yes(p);await rejected
  await p.locator('.error:visible').waitFor()
  assert.equal(seen.length,1)
  assert.equal(seen[0].revision,second.revision)
  assert.equal(seen[0].expectedDeletedAt,second.trash[0].deletedAt)
  assert.equal(seen[0].expectedVersion,second.trash[0].recipe.version)
  assert.deepEqual((await s.read()).trash,third.trash)
  await action(p,'sync-restore')
  await p.locator('.sync-none').waitFor()
  assert.equal((await s.read()).recipes.find(r=>r.id===s.id).records.length,2)
  await s.drop();await statusTick(p)
  await p.locator('.sync-entry').waitFor()
  await confirm(second.trash[0].recipe.title);await yes(p)
  await p.locator('.sync-none').waitFor()
  assert.equal((await s.read()).trash.length,0)
  evidence.desktop={autorefresh:title,staleBeforeSend:'no request',staleInFlight:409,restoredRecords:2,validPurge:true}
 }finally{await s.close()}
}
async function pair(){
 const s=await session()
 try{
  const p=await page(desktop)
  // 仅模拟正式页面的可见性。配对码、轮询和服务重启均使用真实内存服务。
  await p.route('**/api/status',async r=>{const res=await r.fetch();const data=await res.json();await r.fulfill({response:res,json:{...data,memory:false,urls:['http://192.168.1.55:3789']}})})
  await p.route('**/api/autostart',r=>r.fulfill({json:{supported:false,enabled:false,message:'测试环境中未启用登录启动。'}}))
  await p.goto(s.url);await p.locator('.tile').first().waitFor()
  await action(p,'connection')
  assert.equal(await p.locator('#pc-pair-code').textContent(),s.code)
  await shot(p,'12-before')
  const code=await s.restart()
  await p.waitForFunction(now=>document.querySelector('#pc-pair-code')?.textContent===now,code,{timeout:15300})
  await shot(p,'12-after-restart')
  const actual=await p.locator('#pc-pair-code').textContent()
  assert.notEqual(actual,s.code)
  assert.ok((await s.api('pair','POST',{code:actual})).token)
  evidence.pair={changedWithoutReopening:true,accepted:true}
 }finally{await s.close()}
}
async function nativeStub(p){
 await p.evaluate(()=>{
  const channel=new MessageChannel()
  channel.port1.onmessage=e=>{if(JSON.parse(e.data).type==='bgInfo')channel.port1.postMessage(JSON.stringify({type:'bgState',enabled:false,permission:false,scheduled:false,notifyConflict:true,notifySuccess:false}))}
  window.postMessage('makabaka:template-port',location.origin,[channel.port2])
 })
}
async function offline(){
 const s=await session()
 try{
  const p=await page(mobile)
  let online=false
  await p.route('**/api/**',r=>online?r.continue():r.abort('internetdisconnected'))
  await p.goto(s.url);await p.locator('#pair').waitFor();await nativeStub(p)
  await action(p,'sync-create')
  async function check(){
   await p.locator('#sync-box').waitFor();await p.waitForTimeout(900)
   const title=await p.locator('#sync-box strong').textContent()
   assert.equal(title,'已保存在手机')
   for(const target of ['#sync-box','#offline-banner']){
    const text=await p.locator(target).textContent()
    assert.match(text,/电脑离线.*确认同步方式/)
    assert.doesNotMatch(text,/等待确认菜谱本/)
   }
   assert.equal(await p.locator('.sync-choice').count(),0)
  }
  await check();await shot(p,'13-offline-create')
  await p.locator('#sync-file').setInputFiles({name:'backup.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(await s.read()))})
  await yes(p);await check();await shot(p,'13-offline-restore')
  online=true
  await action(p,'sync-now')
  await action(p,'sync-pair')
  await p.fill('#confirm input[name=code]',s.code);await yes(p)
  await p.locator('.sync-choice').waitFor()
  assert.equal(await p.locator('#sync-box strong').textContent(),'等待确认菜谱本')
  await shot(p,'13-online-choice')
  evidence.offline={create:true,restore:true,onlineChoice:true}
 }finally{await s.close()}
}
async function mobileTrash(){
 const s=await session()
 try{
  await s.drop()
  const p=await page(mobile)
  let online=true
  await p.route('**/api/**',r=>online?r.continue():r.abort('internetdisconnected'))
  await p.goto(s.url)
  await p.fill('#pair input[aria-label=配对码]',s.code);await p.click('#pair button')
  await p.locator('.tile').first().waitFor();await nativeStub(p)
  online=false
  await action(p,'sync-center')
  await action(p,'sync-trash')
  await p.evaluate(()=>{
   window.trashPaints=0
   new MutationObserver(records=>{for(const r of records)for(const element of r.addedNodes)if(element.matches?.('[data-trash-revision]'))window.trashPaints++})
    .observe(document.querySelector('#panel'),{childList:true})
  })
  await action(p,'sync-purge');await yes(p)
  await p.locator('.sync-none').waitFor();await p.waitForTimeout(850)
  assert.equal(await p.evaluate(()=>window.trashPaints),1)
  const newer=await s.replace()
  await action(p,'close')
  await action(p,'sync-center')
  online=true
  await action(p,'sync-now')
  await p.locator('#sync-resolve').waitFor()
  assert.match(await p.locator('#sync-resolve').innerText(),/重新删除/)
  await shot(p,'01-offline-conflict')
  assert.deepEqual((await s.read()).trash,newer.trash)
  await p.locator('#sync-resolve [value=remote]').check()
  await action(p,'sync-resolve')
  await p.waitForFunction(()=>!document.querySelector('#sync-resolve')&&document.querySelector('#sync-box strong')?.textContent==='已同步到电脑')
  assert.deepEqual((await s.read()).trash,newer.trash)
  evidence.mobile={trashRepaints:1,offlineConflict:true,acceptedNewer:true}
 }finally{await s.close()}
}
try{
 const results=await Promise.allSettled([recycle(),pair(),offline(),mobileTrash()])
 for(const r of results)if(r.status==='rejected')console.error(r.reason)
 console.log(evidence,errors)
 await writeFile(resolve(out,'results.json'),JSON.stringify({evidence,errors},null,2))
 assert.equal(results.filter(r=>r.status==='rejected').length,0)
 assert.deepEqual(errors,[])
}finally{await browser.close()}
