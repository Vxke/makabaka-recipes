import {strict as assert} from 'node:assert'
import {chromium} from 'playwright-core'
import {startServer} from './app/server.mjs'

// Two non-persistent browser contexts. Only the mobile API calls can be cut off.
// The shell assets remain available, as in the local Android WebView.
const {server,localUrl,code}=await startServer({memory:true})
server.prependListener('request',req=>{
 if(req.headers['x-test-phone'])Object.defineProperty(req.socket,'remoteAddress',{value:'192.168.0.32',configurable:true})
})
let browser,phone,desktop,offline=true,gate,posts=0
const errors=[]
const button=key=>phone.locator('[data-action="'+key+'"]:visible').first()
const act=async key=>button(key).tap()
const confirm=async(ok=true)=>phone.tap('#confirm [value='+(ok?'yes':'no')+']')
const state=async()=>phone.evaluate(()=>{
 const {local,auth,online,syncing,conflict,target,issue}=Phone.state()
 return {auth,online,syncing,issue,target:target?.id,pending:local?.pending.map(x=>x.label),id:local?.book.libraryId,
  paused:!!local?.paused,revision:local?.remoteRevision,conflicts:conflict?.items.map(x=>x.label),screen,dirty}
})
const remote=()=>desktop.evaluate(()=>api('recipes'))
const poll=()=>phone.evaluate(()=>Phone.poll())
const settled=()=>phone.waitForFunction(()=>{
 const {local,auth,online,syncing,issue,conflict,target}=Phone.state()
 return !syncing&&auth&&online&&!issue&&!conflict&&!target&&local?.last&&!local.paused&&!local.pending.length
})
const startInterception=(lose=false)=>{
 const ack=Promise.withResolvers(),release=Promise.withResolvers()
 const timeout=setTimeout(()=>ack.reject(Error('手机没有发起预期的同步请求')),6000)
 gate={ack,release,lose,timeout}
 return {committed:ack.promise,resume:release.resolve}
}
const addRecord=(page,recipeId,note)=>page.evaluate(async({recipeId,note})=>{
 await catalog('saveRecord',{recipeId,date:'2026-01-06',rating:4,note})
},{recipeId,note})
const getRecipe=(page,id)=>page.evaluate(async id=>(await api('recipes')).recipes.find(r=>r.id===id),id)
const notes=r=>r.records.map(x=>x.note).sort()
const submit=page=>page.locator('#editor .footer button.primary').click()
const openEditor=async(page,id)=>{
 await page.locator('.tile[data-id="'+id+'"]').click()
 await page.locator('#panel [data-action=edit]').click()
 await page.locator('#editor').waitFor()
}
try{
 browser=await chromium.launch({executablePath:process.env.MK_CHROME||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true})
 phone=await browser.newPage({viewport:{width:390,height:844},userAgent:'Mozilla/5.0 Android MakabakaAndroid/1.4 MakabakaLocal/1.4',
  isMobile:true,hasTouch:true,deviceScaleFactor:1,reducedMotion:'reduce',extraHTTPHeaders:{'x-test-phone':'yes'}})
 desktop=await browser.newPage({reducedMotion:'reduce'})
 for(const page of [phone,desktop]){
  page.setDefaultTimeout(6000)
  page.on('pageerror',e=>errors.push(e.message))
  await page.route('**/*',async route=>{
   const url=new URL(route.request().url())
   if(url.origin!==new URL(localUrl).origin){errors.push('外部请求 '+url.origin);return route.abort()}
   if(page===desktop)return route.continue()
   if(url.pathname==='/__offline/recipes')return route.fulfill({status:404,body:''})
   if(!url.pathname.startsWith('/api/'))return route.continue()
   if(offline)return route.abort('internetdisconnected')
   if(url.pathname!=='/api/sync')return route.continue()
   posts++
   if(!gate)return route.continue()
   const {ack,release,lose,timeout}=gate
   gate=null
   try{
    // Deliver the original, authenticated POST to the in-memory server first.
    const response=await route.fetch()
    assert.equal(response.status(),200)
    ack.resolve(await response.json())
    await release.promise
    if(lose)return route.abort('connectionreset')
    return route.fulfill({response})
   }catch(e){ack.reject(e);return route.abort()}
   finally{clearTimeout(timeout)}
  })
 }
 await desktop.goto(localUrl)
 await desktop.locator('.tile').first().waitFor()
 const original=await remote()
 assert.equal(await desktop.evaluate(()=>info.memory),true)
 await phone.goto(localUrl)
 await act('sync-create')
 await phone.locator('#sync-box').waitFor()
 assert.equal(await phone.evaluate(()=>Phone.active&&Phone.state().local.book.recipes.length),0)
 const fresh=await state()
 assert.ok(fresh.paused&&!fresh.online&&fresh.id!==original.libraryId)
 await act('close')
 await act('new')
 const title='离线记下的黄瓜片'
 await phone.fill('#editor [name=title]',title)
 await phone.fill('#editor .ingredient .name','黄瓜')
 await phone.fill('#editor .ingredient .amount','1 根')
 await phone.fill('#editor .step-edit .text','洗净，切片。')
 await phone.fill('#editor .step-edit .memo','现切现吃。')
 await submit(phone)
 await phone.locator('.detail-top').waitFor()
 const id=await phone.evaluate(()=>current.id)
 await phone.reload()
 await phone.locator('.tile').waitFor()
 assert.equal(await phone.locator('.tile').count(),1)
 assert.equal((await getRecipe(phone,id)).steps[0].note,'现切现吃。')
 assert.equal((await state()).pending.length,1)
 assert.equal((await remote()).revision,original.revision)
 console.log('PASS phone starts with no server or cached catalog, saves a recipe and reopens it offline')

 offline=false
 await poll()
 await act('sync-center')
 await act('sync-pair')
 await phone.fill('#confirm input[name=code]',code)
 await confirm()
 await button('sync-merge').waitFor()
 assert.equal((await state()).target,original.libraryId)
 await act('sync-merge')
 await confirm(false)
 await poll()
 assert.equal(posts,0)
 assert.equal((await remote()).revision,original.revision)
 assert.equal((await state()).id,fresh.id)
 await act('sync-merge')
 await confirm()
 await settled()
 const joined=await remote()
 assert.equal(joined.recipes.length,original.recipes.length+1)
 assert.deepEqual(new Set(joined.recipes.map(x=>x.id)),new Set([...original.recipes.map(x=>x.id),id]))
 assert.equal((await state()).id,original.libraryId)
 assert.equal((await getRecipe(desktop,id)).title,title)
 assert.equal((await state()).revision,joined.revision)
 await desktop.evaluate(()=>synchronize(true))
 console.log('PASS connecting a different library waits for confirmation, cancellation leaves both untouched, merge preserves both')

 // A second local edit lands after the first commit but before its ACK.
 offline=true
 await addRecord(desktop,id,'电脑先记')
 await addRecord(phone,id,'手机第一条')
 let held=startInterception()
 offline=false
 const first=poll()
 const sent=(await held.committed).recipes.find(r=>r.id===id)
 assert.deepEqual(notes(sent),['电脑先记','手机第一条'].sort())
 await addRecord(phone,id,'手机第二条')
 assert.equal((await state()).pending.length,2)
 offline=true
 held.resume()
 await first
 assert.equal((await state()).pending.length,1)
 assert.ok(notes(await getRecipe(phone,id)).includes('手机第二条'))
 assert.equal((await getRecipe(desktop,id)).records.length,2)
 offline=false
 await poll()
 await settled()
 const all=['电脑先记','手机第一条','手机第二条'].sort()
 assert.deepEqual(notes(await getRecipe(phone,id)),all)
 assert.deepEqual(notes(await getRecipe(desktop,id)),all)
 console.log('PASS mobile edits during an in-flight sync remain queued, then converge with the concurrent desktop edit')

 // Simulate a server commit whose response never reaches the phone. Restart
 // before retrying so this tests the persisted baseline, not only JS state.
 offline=true
 await addRecord(phone,id,'回执丢失')
 held=startInterception(true)
 offline=false
 const lost=poll()
 const committed=await held.committed
 offline=true
 held.resume()
 await lost
 assert.equal((await state()).pending.length,1)
 assert.equal((await state()).online,false)
 await phone.reload()
 await phone.locator('.tile').first().waitFor()
 assert.equal((await state()).pending.length,1)
 const beforeRetry=posts
 offline=false
 await poll()
 await settled()
 const afterRetry=await remote()
 // The persisted receipt is sufficient. Never issue a second write.
 assert.equal(posts,beforeRetry)
 assert.equal(afterRetry.revision,committed.revision)
 const final=afterRetry.recipes.find(r=>r.id===id)
 assert.deepEqual(notes(final),[...all,'回执丢失'].sort())
 assert.deepEqual(final,await getRecipe(phone,id))
 assert.equal(new Set(final.records.map(r=>r.id)).size,4)
 console.log('PASS lost ACK and restart retry do not duplicate a record or advance the desktop revision twice')

 // Do not refresh an open form, even when the peer submits a competing title.
 await desktop.evaluate(()=>synchronize(true))
 await openEditor(phone,id)
 await openEditor(desktop,id)
 const name='#editor [name=title]',mine='手机编辑的黄瓜片',theirs='网页编辑的黄瓜片'
 await phone.fill(name,mine)
 await desktop.fill(name,theirs)
 await submit(desktop)
 await desktop.locator('.detail-top').waitFor()
 await poll()
 assert.equal((await state()).dirty,true)
 assert.equal(await phone.inputValue(name),mine)
 assert.equal((await getRecipe(phone,id)).title,title)
 assert.equal((await getRecipe(desktop,id)).title,theirs)
 await submit(phone)
 await phone.locator('.detail-top').waitFor()
 await poll()
 assert.equal((await state()).conflicts.length,1)
 assert.equal((await getRecipe(desktop,id)).title,theirs)
 await act('close')
 await act('sync-center')
 const conflict=await phone.locator('#sync-resolve').innerText()
 assert.ok(conflict.includes(mine)&&conflict.includes(theirs))
 await phone.check('#sync-resolve [value=both]')
 await act('sync-resolve')
 await settled()
 const copies=(await remote()).recipes.filter(r=>r.title.includes('编辑的黄瓜片'))
 assert.equal(copies.length,2)
 assert.equal(new Set(copies.map(r=>r.id)).size,2)
 assert.ok(copies.some(r=>r.title.includes(mine))&&copies.some(r=>r.title.includes(theirs)))
 for(const copy of copies)assert.deepEqual(notes(copy),notes(final))
 console.log('PASS active mobile editor survives concurrent web submission, conflict shows both titles and keeps two complete recipes')

 // Reverse the writers. A stale web form may be kept open or saved separately.
 await desktop.locator('#panel [data-action=close]').first().click()
 await desktop.evaluate(()=>synchronize(true))
 await act('close')
 await openEditor(desktop,id)
 const draft='网页没保存的黄瓜片',published='手机已经保存的黄瓜片'
 await desktop.fill(name,draft)
 await openEditor(phone,id)
 await phone.fill(name,published)
 await submit(phone)
 await phone.locator('.detail-top').waitFor()
 await poll()
 await settled()
 await desktop.evaluate(()=>synchronize())
 assert.equal((await getRecipe(desktop,id)).title,published)
 assert.equal(await desktop.inputValue(name),draft)
 await submit(desktop)
 await desktop.click('#confirm [value=no]')
 assert.equal(await desktop.inputValue(name),draft)
 assert.equal(await desktop.evaluate(()=>dirty),true)
 await submit(desktop)
 await desktop.click('#confirm [value=yes]')
 await desktop.locator('.detail-top').waitFor()
 await poll()
 const saved=(await remote()).recipes.filter(r=>r.title.includes(draft)||r.title===published)
 assert.equal(saved.length,2)
 assert.equal(saved.find(r=>r.id===id).title,published)
 assert.ok(saved.find(r=>r.id!==id).title.includes(draft))
 for(const r of saved)assert.deepEqual(await getRecipe(phone,r.id),r)
 console.log('PASS active desktop draft survives a mobile update, cancellation and explicit save as a separate copy')

 // A fresh mobile library can be unnumbered. Also verify a restored backup
 // carrying a different, nonempty library ID cannot silently replace this PC.
 await act('close')
 await act('sync-center')
 const prior=await remote(),foreignId='fe9184f3-2869-4a22-9de2-5795f809ad4b'
 const other={...original,libraryId:foreignId,recipes:[{...original.recipes[0],id:'other-phone',title:'另一台手机的红烧肉'}]}
 await phone.setInputFiles('#sync-file',{name:'other.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(other))})
 await confirm()
 await phone.waitForFunction(id=>Phone.state().local.book.libraryId===id,foreignId)
 await poll()
 await button('sync-merge').waitFor()
 assert.equal((await state()).target,prior.libraryId)
 assert.equal((await state()).id,foreignId)
 assert.equal((await remote()).revision,prior.revision)
 await act('sync-merge')
 await confirm()
 await settled()
 const combined=await remote()
 assert.equal(combined.libraryId,prior.libraryId)
 assert.equal((await state()).id,prior.libraryId)
 assert.deepEqual(new Set(combined.recipes.map(r=>r.id)),new Set(['other-phone',...prior.recipes.map(r=>r.id)]))
 assert.equal((await getRecipe(phone,'other-phone')).title,'另一台手机的红烧肉')
 assert.deepEqual(errors,[])
 console.log('PASS a restored backup with a different library ID waits for explicit confirmation and retains both catalogs')
}catch(e){
 console.error(errors)
 if(phone&&!phone.isClosed())console.error(await state().catch(()=>null),(await phone.locator('body').innerText()).slice(-900))
 throw e
}finally{
 if(gate)clearTimeout(gate.timeout)
 await browser?.close()
 server.closeAllConnections()
 server.close()
}
