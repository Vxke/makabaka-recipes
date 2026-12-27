import {browser, errors, id, run, assert} from './harness.mjs'
const find=(book)=>book.recipes.find(r=>r.id===id)
const reload=async m=>{await m.p.reload();await m.p.waitForSelector('.tile');await m.poll()}
const enter=async m=>{
 await m.p.evaluate(()=>{
  window.nativeCalls=[]
  const ch=new MessageChannel()
  ch.port1.onmessage=e=>nativeCalls.push(JSON.parse(e.data).type)
  window.postMessage('makabaka:template-port',location.origin,[ch.port2])
 })
 await m.a('sync-center')
 await m.p.locator('#panel a.switch').click()
 await m.yes()
}
try{
 await run('identity',async({mobile,pc})=>{
  const m=await mobile('identity'),calls=[]
  await m.p.route('**/api/**',async r=>{
   const req=r.request(),headers=req.headers()
   calls.push([new URL(req.url()).pathname,!!headers.authorization,headers['x-makabaka-probe']||''])
   await r.fulfill({json:{authorized:false,syncTarget:'1'.repeat(64)}})
  })
  await m.poll()
  assert.ok(calls.length>0&&calls.every(x=>x[0]==='/api/status'&&!x[1]&&x[2]==='1'))
  assert.equal((await m.state()).local.recipes.length,8)
  assert.match((await m.state()).issue,/电脑身份/)
  await m.a('sync-center');await m.shot('pause')
  return {calls,count:(await pc('devices')).devices.length}
 })
 await run('disconnect',async({mobile,pc})=>{
  const m=await mobile('forgot')
  assert.equal((await pc('devices')).devices.length,1)
  await enter(m)
  await m.p.waitForFunction(()=>nativeCalls.includes('changeComputer'))
  assert.equal((await pc('devices')).devices.length,0)
  assert.equal((await m.state()).local.recipes.length,8)
  assert.equal(await m.p.evaluate(()=>!!(localStorage.getItem('mkbk-pair')||localStorage.getItem('mkbk-target-v15'))),false)
  const n=await mobile('offline')
  n.net.down=true;await n.poll()
  await enter(n)
  await n.p.waitForFunction(()=>document.querySelector('#confirm-title')?.innerText.includes('原电脑授权未撤销'))
  await n.shot('warning')
  await n.p.click('#confirm [value=no]')
  await n.p.waitForFunction(()=>!busy)
  assert.ok(await n.p.evaluate(()=>!!localStorage.getItem('mkbk-pair')&&!nativeCalls.includes('changeComputer')))
  assert.equal((await pc('devices')).devices.length,1)
  return {onlineAfter:0,afterCancelOffline:1,items:8}
 })
 await run('reopenLost',async({mobile,pc,cat})=>{
  const m=await mobile('reopen')
  m.net.down=true;await m.poll()
  await m.local('deleteRecipes',{ids:[id]})
  m.net.failAck=true;m.net.down=false;await m.poll()
  assert.equal(m.net.accepted[0].status,200)
  await reload(m)
  await m.local('restoreRecipe',{id})
  await reload(m)
  await cat('saveCategory',{name:'重连前增加的分类',icon:''})
  m.net.down=false;await m.poll();await m.settle()
  const book=await pc()
  assert.ok(find(book));assert.equal(book.trash.length,0)
  assert.ok(book.categories.some(x=>x.name==='重连前增加的分类'))
  assert.equal(book.recipes.length,8)
  return {dish:find(book).title,otherChanges:true,offlineReloads:2}
 })
 await run('unaccepted',async({mobile,pc})=>{
  const m=await mobile('timeout')
  m.net.down=true;await m.poll()
  await m.local('deleteRecipes',{ids:[id]})
  let dropped=0
  await m.p.route('**/api/sync',async r=>{dropped++;m.net.down=true;await r.abort('connectionreset')},{times:1})
  m.net.down=false;await m.poll()
  assert.equal(dropped,1)
  await m.local('restoreRecipe',{id})
  m.net.down=false;await m.poll();await m.poll();await m.settle()
  const book=await pc()
  assert.equal(book.trash.length,0);assert.ok(find(book))
  return {dish:find(book).title,trash:book.trash.length}
 })
 await run('backupPurge',async({cat,mobile,pc})=>{
  await cat('deleteRecipes',{ids:[id]})
  const m=await mobile('purge')
  m.net.down=true;await m.poll();await m.local('purgeRecipe',{id})
  const backup=await m.saveBackup()
  assert.deepEqual(backup.mobile.purgeIds,[id]);await m.p.close()
  const n=await mobile('purge2')
  await n.a('sync-center')
  await n.p.setInputFiles('#sync-file',{name:'backup.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(backup))})
  await n.yes();await n.p.waitForFunction(()=>Phone.state().local.paused)
  await n.poll();await n.a('sync-merge')
  assert.match(await n.p.locator('#confirm').innerText(),/1 条待同步的彻底删除/)
  await n.yes();await n.settle()
  assert.equal((await pc()).trash.length,0)
  return {pending:1,warning:true,after:0}
 })
 assert.deepEqual(errors,[])
}finally{await browser.close()}
