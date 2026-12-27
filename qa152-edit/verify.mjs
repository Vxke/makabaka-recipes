import {chromium} from 'playwright-core'
import assert from 'node:assert/strict'
import {writeFile} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'
import {startServer} from '../app/server.mjs'
import {manualDraft,manualPrompt} from '../app/video.mjs'
const dir=fileURLToPath(new URL('./',import.meta.url))
const b=await chromium.launch({executablePath:process.env.MK_CHROME||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true})
const draft={title:'视频生成的黄瓜',difficulty:'简单',servings:1,minutes:5,category:'快手菜',ingredients:[{name:'黄瓜',amount:'1根'}],steps:[{text:'洗净切片。',notes:[]}]}
const logs=[]
const log=(key,evidence)=>{logs.push({key,evidence});console.log(key,JSON.stringify(evidence))}
async function run(name,cb){
 const video={videoStatus:()=>({llm:true,agent:false}),manualDraft,manualPrompt,parseVideo:async()=>structuredClone(draft)}
 let now=Date.now()
 const {server,localUrl}=await startServer({memory:true,video,clock:()=>new Date(now)})
 if(name.includes('library'))now+=86400000
 const p=await b.newPage({viewport:{width:550,height:830},reducedMotion:'reduce'})
 p.setDefaultTimeout(3600)
 const errors=[]
 p.on('pageerror',e=>errors.push(e.message))
 const sends=[]
 p.on('response',r=>{const method=r.request().method();if(method!=='GET')sends.push([method,new URL(r.url()).pathname,r.status()])})
 const pc=async(path='recipes',method='GET',body)=>{
  const r=await fetch(localUrl+'/api/'+path,{method,headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})
  if(!r.ok)throw Error('fixture '+path+' '+r.status+': '+(await r.text()).slice(0,100))
  return r.json()
 }
 const change=async(action,fields)=>pc('catalog','POST',{revision:(await pc()).revision,action,...fields})
 const get=async()=>(await pc()).recipes.find(x=>x.id==='example-pork')
 const update=async fields=>pc('recipes/example-pork','PUT',{...await get(),...fields})
 const first=s=>p.locator(s).first()
 const click=s=>first(s).click()
 const act=k=>click('[data-action="'+k+'"]:visible')
 const tip=k=>click('[data-tip="'+k+'"]:visible')
 const wait=s=>first(s).waitFor()
 const idle=()=>p.waitForFunction(()=>!busy&&!syncing&&!document.querySelector('#tip-dialog[aria-busy]'))
 const shot=async tag=>{await p.waitForTimeout(65);await p.screenshot({path:dir+name+'-'+tag+'.png'})}
 const open=async()=>{await p.goto(localUrl);await wait('.tile');await idle()}
 const pork=async()=>{await click('.tile[data-id=example-pork]');await wait('.detail')}
 const confirm=()=>click('#confirm [value=yes]')
 const visible=async()=>{await p.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));await p.waitForFunction(()=>!syncing)}
 const record=async note=>change('saveRecord',{recipeId:'example-pork',date:'2026-01-10',note,rating:3,step:0})
 const dropOnce=async path=>{
  await p.route('**/api/'+path,async r=>{
   const response=await r.fetch()
   if(!response.ok())errors.push('simulated lost ACK did not commit: '+response.status())
   await r.abort('connectionreset')
  },{times:1})
 }
 const delayed=async path=>{
  const ack=Promise.withResolvers(),release=Promise.withResolvers()
  await p.route('**/api/'+path,async r=>{
   const response=await r.fetch()
   ack.resolve(response.status())
   await release.promise
   return r.fulfill({response})
  },{times:1})
  return {ack:ack.promise,resume:release.resolve}
 }
 const addForm=async title=>{
  await act('new');await p.fill('#editor [name=title]',title)
  await p.fill('#editor .ingredient .name','黄瓜')
  await p.fill('#editor .step-edit .text','洗净切片。')
 }
 const practiceForm=async note=>{
  await pork();await act('rec-new')
  await click('#rec-form .rec-rate label');await p.fill('#rec-form textarea',note)
 }
 const app={p,pc,change,get,update,first,click,act,tip,wait,idle,shot,open,pork,confirm,visible,record,sends,dropOnce,delayed,addForm,practiceForm}
 try{await cb(app);assert.deepEqual(errors,[])}
 catch(e){log(name+'-FAIL',[String(e).slice(0,500),e.stack.slice(0,540),errors]);await shot('error');process.exitCode=1}
 finally{await p.close();server.closeAllConnections();server.close()}
}
try{
 await run('prompt-race',async({p,pc,change,click,act,open,wait,visible,shot,confirm,idle,sends})=>{
  const old=(await change('savePrompt',{name:'原拟删除的甲模板',body:'只写文字。'})).promptSettings.activeId
  await open();await act('settings');await act('pt-open');await act('pt-delete');await wait('#confirm[open]')
  const next=(await change('savePrompt',{name:'另一端刚建的乙模板',body:'保留这份。'})).promptSettings.activeId
  await visible()
  const title=await p.innerText('#confirm-title'),selected=await p.inputValue('#pt-templates')
  await shot('before-confirm');await confirm();await idle()
  const after=(await pc()).promptSettings.templates
  await shot('after')
  assert.equal(selected,old)
  assert.ok(after.some(t=>t.id===old)&&after.some(t=>t.id===next))
  log('prompt-race',{title,selectedNowB:next===selected,oldRetained:after.some(t=>t.id===old),newRetained:after.some(t=>t.id===next),sends})
 })
 await run('recipe-race',async({p,pc,open,pork,act,wait,visible,shot,confirm,idle,update,sends})=>{
  await open();await pork();await act('remove');await wait('#confirm[open]')
  await update({title:'另一端刚更新的菜谱'})
  await visible()
  const title=await p.innerText('#confirm-title'),behind=await p.innerText('.detail-top h2')
  await shot('before-confirm');await confirm();await idle()
  assert.equal((await pc()).trash.length,0)
  assert.equal(await p.innerText('.detail-top h2'),'另一端刚更新的菜谱')
  await shot('after')
  log('recipe-race',{title,behind,trash:(await pc()).trash.map(t=>t.recipe.title),sends})
 })
 await run('record-race',async({p,record,get,change,act,open,pork,wait,visible,shot,confirm,idle,sends})=>{
  await record('准备删除的旧记录')
  await open();await pork();await act('rec-list');await act('rec-delete');await wait('#confirm[open]')
  const old=(await get()).records[0]
  await change('saveRecord',{...old,recipeId:'example-pork',note:'刚更新的另一端记录',date:'2026-01-11'})
  await visible()
  const question=await p.innerText('#confirm p'),behind=await p.innerText('.rec-text')
  await shot('before-confirm');await confirm();await idle()
  assert.equal((await get()).records[0].note,'刚更新的另一端记录')
  await shot('after')
  log('record-race',{question,behind,remaining:(await get()).records.length,sends})
 })
 await run('favorite-library',async({p,pc,open,pork,act,wait,shot,click,idle,get,update,sends,visible})=>{
  await update({title:'一碗米',minutes:120})
  await open();await pork()
  const {libraryId,revision}=await pc()
  await pc('backups/restore','POST',{libraryId,revision,id:(await pc('backups')).backups.at(-1).id})
  await update({title:'三碗米',minutes:30})
  await visible()
  assert.equal(await p.innerText('.detail-top h2'),'三碗米')
  const before=await get()
  await click('#panel .heart');await idle()
  const after=await get()
  assert.equal(after.minutes,30)
  assert.equal(after.title,'三碗米')
  assert.equal(after.favorite,!before.favorite)
  await shot('after')
  log('favorite-library',{visibleTitle:await p.innerText('.detail-top h2'),minutes:after.minutes,favoriteChanged:after.favorite!==before.favorite,sends})
 })
 await run('wrong-library',async({p,pc,open,pork,act,wait,shot,click,idle,get,update,sends,confirm})=>{
  await update({title:'旧库红烧肉',minutes:120})
  await open();await pork();await act('edit');await p.fill('#editor [name=title]','旧库未提交的编辑')
  const {libraryId,revision}=await pc()
  const other=await pc('backups/restore','POST',{libraryId,revision,id:(await pc('backups')).backups.at(-1).id})
  assert.notEqual(other.libraryId,libraryId)
  await update({title:'新库红烧肉',minutes:30})
  const initial=await get()
  assert.equal(initial.version,await p.evaluate(()=>editing.version))
  await click('#editor .footer .primary');await idle()
  await shot('first')
  const error=await p.innerText('#editor .error')
  const rebound=await p.evaluate(id=>libraryId===id,other.libraryId)
  await click('#editor .footer .primary');await p.waitForTimeout(140)
  await shot('second')
  assert.equal((await get()).minutes,30)
  assert.ok(await p.isVisible('#confirm'))
  log('wrong-library',{error,rebound,beforeTitle:initial.title,beforeMinutes:initial.minutes,title:(await get()).title,afterMinutes:(await get()).minutes,confirmation:await p.isVisible('#confirm'),sends})
  await confirm();await idle()
  assert.equal((await get()).minutes,30)
  assert.equal((await pc()).recipes[0].title,'旧库未提交的编辑（副本）')
 })
 await run('category-deleted',async({p,pc,open,pork,act,wait,shot,click,idle,change,confirm,get,sends})=>{
  await open();await pork();await act('edit');await p.fill('#editor [name=title]','保存时原分类被删')
  const id=(await get()).categoryIds[0]
  await change('removeCategory',{id})
  await click('#editor .footer .primary');await wait('#confirm[open]')
  const message=await p.innerText('#confirm p')
  assert.ok(message.includes('家常菜'))
  await shot('confirm')
  await confirm();await idle()
  const result=(await pc()).recipes[0]
  assert.equal(result.title,'保存时原分类被删（副本）')
  assert.ok(!result.categoryIds.includes(id))
  await shot('after')
  log('category-deleted',{message,title:result.title,sends})
 })
 await run('recipe-retry',async({p,pc,open,dropOnce,shot,click,idle,addForm,sends,act})=>{
  const title='网络断开前已保存的食谱'
  await open();await addForm(title);await dropOnce('recipes')
  await click('#editor .footer .primary');await idle()
  const message=await p.innerText('#editor .error')
  const match=async()=>(await pc()).recipes.filter(r=>r.title===title).length
  const first=await match()
  await shot('error-after-commit')
  await click('#editor .footer .primary');await idle()
  assert.equal(await match(),1)
  assert.equal(await p.innerText('.detail-top h2'),title)
  await shot('after')
  log('recipe-retry',{message,first,afterRetry:await match(),sends})
  await act('close');await addForm(title);await click('#editor .footer .primary');await idle()
  assert.equal(await match(),2)
 })
 await run('record-retry',async({p,get,open,dropOnce,shot,click,idle,practiceForm,sends,wait})=>{
  await open();await practiceForm('回执丢失的记录');await dropOnce('catalog')
  const attempts=[]
  for(let i=0;i<2;i++){
   await click('#rec-form .primary');await idle()
   attempts.push({records:(await get()).records.length,message:await p.locator('#rec-form .error').allTextContents()})
  }
  assert.equal((await get()).records.length,1)
  await wait('.rec-history')
  await shot('after')
  log('record-retry',{attempts,sends})
 })
 await run('record-delayed',async({p,get,open,delayed,shot,click,idle,practiceForm})=>{
  await open();await practiceForm('点击保存时的记录')
  const held=await delayed('catalog')
  await click('#rec-form .primary');assert.equal(await held.ack,200)
  assert.ok(await p.isDisabled('#rec-form textarea'))
  const draft=await p.inputValue('#rec-form textarea')
  await shot('pending')
  held.resume();await idle();await shot('after')
  assert.equal((await get()).records[0].note,draft)
  log('record-delayed',{draft,stored:(await get()).records[0].note,screen:await p.evaluate(()=>screen)})
 })
 await run('recipe-delayed',async({p,open,pork,get,act,delayed,shot,click,idle})=>{
  await open();await pork();await act('edit')
  await p.fill('#editor [name=title]','首次提交的名称')
  const held=await delayed('recipes/example-pork')
  await click('#editor .footer .primary');assert.equal(await held.ack,200)
  assert.ok(await p.isDisabled('#editor [name=title]'))
  const draft=await p.inputValue('#editor [name=title]')
  await shot('pending')
  held.resume();await idle()
  assert.equal((await get()).title,draft)
  log('recipe-delayed',{draft,stored:(await get()).title,screen:await p.evaluate(()=>screen)})
 })
 await run('manual-template',async({p,pc,open,act,click,wait,shot,idle,sends,confirm})=>{
  await open();await act('import');await click('[data-action=channel][data-to=manual]')
  await p.fill('#import [name=url]','https://example.com/video/123')
  await p.fill('#import [name=result]',JSON.stringify(draft))
  await click('#pt-link')
  await p.fill('#pt-body','必须注明每一步的火候和食材安全提示。')
  await click('#pt-save');await wait('#import');await idle()
  const warned=await p.isVisible('#result-warning')
  await shot('returned')
  await click('#parse');await wait('#confirm[open]')
  assert.ok(warned)
  await shot('warning')
  log('manual-template',{warned,confirmation:await p.isVisible('#confirm'),screen:await p.evaluate(()=>screen),sends})
  await confirm();await idle();await wait('#editor')
 })
 await run('stale-prompt',async({p,pc,open,act,change,click,idle,shot,sends})=>{
  await open();await act('import');await p.fill('#import [name=url]','https://example.com/video/123')
  await change('savePrompt',{id:'default',body:'请用英文。'})
  await click('#parse');await idle();await shot('blocked')
  assert.ok(await p.isVisible('#pt-updated'))
  log('stale-prompt',{message:await p.innerText('#import .error'),hint:await p.isVisible('#pt-updated'),sends})
 })
 await run('tip-retry',async({p,pc,act,tip,open,dropOnce,shot,click,idle,wait,sends})=>{
  await open();await act('tips');await tip('create')
  await p.fill('#tip-title','回执丢失的注解');await p.fill('#tip-text','回锅再补盐。')
  await dropOnce('catalog')
  const attempts=[]
  for(let i=0;i<2;i++){
   await click('#tip-form [type=submit]');await p.waitForTimeout(50);await idle()
   attempts.push({tips:(await pc()).tips.filter(t=>t.title==='回执丢失的注解').length,message:await p.locator('#tip-form .error').allTextContents()})
  }
  assert.equal((await pc()).tips.filter(t=>t.title==='回执丢失的注解').length,1)
  await wait('.tp-list')
  await shot('after')
  log('tip-retry',{attempts,sends})
 })
 await run('category-lost',async({p,pc,act,open,change,shot,click,idle,wait,sends})=>{
  await open();await act('categories');await act('group-new')
  await p.fill('#group-name','我输入但没有保留下来的分类名称')
  await change('saveTip',{title:'另一端的注解',text:'测试'})
  await click('#group-form .primary');await idle()
  log('category-lost',{screen:await p.evaluate(()=>screen),fieldExists:await p.isVisible('#group-name'),toast:await p.innerText('#toast'),sends})
  assert.equal(await p.inputValue('#group-name'),'我输入但没有保留下来的分类名称')
  await shot('preserved')
  await click('#group-form .primary');await idle()
  assert.equal((await pc()).categories[0].name,'我输入但没有保留下来的分类名称')
 })
 await run('stale-cancel',async({p,open,pork,act,update,click,shot,idle,confirm,wait,visible,sends})=>{
  await open();await pork();await act('edit')
  await update({title:'另一端的新名称'})
  await act('quick-category');await p.fill('.quick-form input','新的分类')
  await act('quick-ok');await idle()
  await act('close')
  if(await p.isVisible('#confirm'))await confirm()
  await wait('.detail');await visible();await shot('detail')
  assert.equal(await p.innerText('.detail-top h2'),'另一端的新名称')
  log('stale-cancel',{front:await p.innerText('.detail-top h2'),cache:await p.evaluate(()=>recipes.find(x=>x.id===current.id).title),sends})
 })
 await run('record-conflict',async({p,record,get,change,open,pork,act,click,wait,idle,confirm,sends})=>{
  await record('初始心得')
  await open();await pork();await act('rec-list');await act('rec-edit')
  await p.fill('#rec-form textarea','本地改的内容')
  await change('saveRecord',{...((await get()).records[0]),recipeId:'example-pork',note:'异端改的内容'})
  await click('#rec-form .primary');await idle()
  const retained=await p.inputValue('#rec-form textarea')
  await click('#rec-form .primary');await wait('#confirm[open]');await confirm();await idle()
  const stored=(await get()).records.map(x=>x.note)
  assert.deepEqual(stored,['本地改的内容','异端改的内容'])
  log('record-conflict',{retained,stored,sends})
 })
 await run('tip-conflict',async({p,pc,tip,act,change,open,pork,wait,click,idle,confirm,get,sends})=>{
  await open();await pork();await act('edit');await tip('pick');await tip('select');await tip('link');await tip('apply')
  await click('#editor .primary');await wait('.detail')
  await act('edit');await p.fill('#editor [name=title]','本地新名称')
  const id=(await get()).steps[0].notes[0].tipId,old=(await pc()).tips.find(t=>t.id===id)
  await change('removeTip',{id})
  await click('#editor .primary');await wait('#confirm[open]');await confirm();await idle()
  const saved=(await pc()).recipes[0].steps[0].notes[0]
  assert.equal(saved.text,old.text)
  assert.equal(saved.tipId,undefined)
  log('tip-conflict',{preserved:saved.text===old.text,sends})
 })
 await run('manual-remote',async({p,pc,change,act,open,wait,shot,confirm,idle,click,sends})=>{
  await open();await act('import');await click('[data-action=channel][data-to=manual]')
  await p.fill('#import [name=url]','https://example.com/video/123')
  await p.fill('#import [name=result]',JSON.stringify(draft))
  await change('savePrompt',{id:'default',body:'另一端管理的模板。'})
  await click('#parse');await idle()
  assert.ok(await p.isVisible('#result-warning'))
  assert.ok(await p.isVisible('#pt-updated'))
  assert.equal(sends.at(-1)[2],409)
  await click('#parse');await wait('#confirm[open]')
  await confirm();await idle();await wait('#editor')
  log('manual-remote',{sends})
 })
 await run('category-rename',async({p,pc,change,act,open,wait,shot,confirm,idle,click,sends})=>{
  await open();await act('categories');await act('group-edit')
  const id=(await pc()).categories[0].id
  await p.fill('#group-name','本地改名')
  await change('saveCategory',{id,icon:'',name:'另一端改名'})
  await click('#group-form .primary');await idle()
  assert.equal(await p.inputValue('#group-name'),'本地改名')
  await click('#group-form .primary');await wait('#confirm[open]');await confirm();await idle()
  const groups=(await pc()).categories
  assert.equal(groups.find(c=>c.id===id).name,'另一端改名')
  assert.equal(groups[0].name,'本地改名')
  log('category-rename',{sends})
 })
 await run('category-reselect',async({p,pc,change,open,addForm,wait,click,idle,sends})=>{
  await open();await addForm('新建时失效的分类')
  await click('#editor-groups [data-id=home]')
  await click('#editor-groups [data-id=quick]')
  await change('removeCategory',{id:'home'})
  await click('#editor .footer .primary');await wait('#confirm[open]')
  await click('#confirm [value=no]');await idle()
  assert.equal(await p.locator('#editor-groups [data-id=home]').count(),0)
  assert.equal(await p.getAttribute('#editor-groups [data-id=quick]','aria-pressed'),'true')
  await click('#editor-groups [data-id=baking]')
  await click('#editor .footer .primary');await idle()
  assert.deepEqual((await pc()).recipes[0].categoryIds,['quick','baking'])
  log('category-reselect',{sends})
 })
 await run('category-removed',async({p,pc,change,act,open,pork,wait,confirm,idle,click,sends})=>{
  await open();await pork();await act('edit')
  await change('deleteRecipes',{ids:['example-pork']})
  await act('quick-category');await p.fill('.quick-form input','新分类')
  await act('quick-ok');await idle()
  await act('close');if(await p.isVisible('#confirm'))await confirm()
  await p.waitForFunction(()=>!document.querySelector('#panel').open)
  assert.equal(await p.locator('.tile[data-id=example-pork]').count(),0)
  log('category-removed',{sends})
 })
 await run('connection-before',async({p,pc,open,addForm,wait,click,idle,sends})=>{
  await open();await addForm('发送前断线')
  await p.route('**/api/recipes',r=>r.abort('connectionreset'),{times:1})
  await click('#editor .primary');await idle()
  assert.ok(await p.isEnabled('#editor [name=title]'))
  await p.fill('#editor [name=title]','连接后已修改')
  await click('#editor .primary');await idle();await wait('.detail')
  assert.equal((await pc()).recipes[0].title,'连接后已修改')
  log('connection-before',{sends})
 })
 await run('poll-real',async({p,pc,change,act,open,wait,shot,confirm,idle,delayed,sends})=>{
  // No synthetic browser event in this case. Let the app's own 10s poll
  // fetch the newer catalog, hold that response, then open the delete dialog.
  const old=(await change('savePrompt',{name:'甲模板',body:'旧模板。'})).promptSettings.activeId
  await open();await act('settings');await act('pt-open');await idle()
  const next=(await change('savePrompt',{name:'乙模板',body:'不可删除。'})).promptSettings.activeId
  const held=await delayed('recipes')
  const stop=AbortSignal.timeout(16000)
  await Promise.race([held.ack,new Promise((_,reject)=>stop.addEventListener('abort',()=>reject(Error('No native poll'))))])
  await act('pt-delete');await wait('#confirm[open]')
  const title=await p.innerText('#confirm-title')
  held.resume()
  await p.waitForFunction(()=>!syncing)
  const selected=await p.inputValue('#pt-templates')
  await shot('confirmed-object')
  await confirm();await idle()
  const templates=(await pc()).promptSettings.templates
  assert.equal(selected,old)
  assert.ok(templates.some(t=>t.id===old)&&templates.some(t=>t.id===next))
  log('poll-real',{title,selectedNowB:selected===next,oldRetained:templates.some(t=>t.id===old),newRetained:templates.some(t=>t.id===next),sends})
 })
}finally{
 await b.close()
 await writeFile(dir+'results.json',JSON.stringify(logs,null,2))
}
