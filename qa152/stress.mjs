import {run,id,assert,browser,errors,artifact} from './harness.mjs'
const roll=async(m)=>{for(let i=0;i<8;i++){await m.poll();const state=await m.state();if(!state.pending.length||state.conflicts.length)return;await m.p.waitForTimeout(95)}}
const take=async(m,txt)=>{
 const {p,a}=m
 await p.locator('[data-action=detail][data-id=example-pork]').click()
 await a('rec-new')
 await p.fill('#rec-form textarea',txt)
 await p.click('.rec-rate label:nth-child(5)')
 await p.setInputFiles('#rec-file',artifact('../app/web/images/pork.webp'))
 await p.waitForSelector('#rec-preview img')
 await p.click('#rec-form .btn.primary')
 await p.waitForSelector('.rec-item')
 await a('rec-back')
 await p.waitForSelector('.detail')
 await a('close')
 await p.waitForTimeout(160)
 const entry=(await m.state()).local.recipes.find(r=>r.id===id).records.find(x=>x.note===txt)
 assert.ok(entry.photo.startsWith('data:image/jpeg;base64,')&&entry.photo.length>4000)
 return entry
}
const add=(idx,name)=>({recipeId:id,step:1,note:name+'-'+idx,rating:5,date:'2026-11-11'})
async function recoverAndJoin(m,backup){
 await m.a('sync-center')
 await m.p.setInputFiles('#sync-file',{name:'家庭菜谱导出.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(backup))})
 await m.yes()
 await m.p.waitForFunction(()=>Phone.state().local.paused)
 await m.poll()
 await m.p.waitForSelector('[data-action=sync-merge]')
 await m.a('sync-merge');await m.yes();await m.p.waitForFunction(()=>!Phone.state().local.paused&&!busy)
 await roll(m)
}
try{
 await run('threeWay',async({pc,mobile,cat,edit})=>{
  const a=await mobile('triA'),b=await mobile('triB')
  a.net.down=b.net.down=true
  const entry=await take(a,'第一次成功，减糖 5 克')
  await edit(r=>{r.steps[2].notes=[{title:'火候',text:'小火慢炖',source:'personal'}]})
  await b.local('assign',{ids:[id],categoryIds:['quick'],mode:'add'})
  const verified=[]
  for(let i=1;i<=12;i++){
   a.net.down=b.net.down=true
   await Promise.all([a.local('saveRecord',add(i,'甲手机')),b.local('saveRecord',add(i,'乙手机')),cat('saveRecord',add(i,'网页'))])
   if(i===4||i===8){await a.p.reload();await a.p.waitForSelector('.tile')}
   a.net.down=b.net.down=false
   await Promise.all([roll(a),roll(b)])
   await Promise.all([roll(a),roll(b)])
   const book=await pc(),r=book.recipes.find(x=>x.id===id)
   const notes=r.records.map(z=>z.note)
   assert.equal(notes.length,i*3+1);assert.equal(new Set(notes).size,notes.length)
   assert.equal(r.records.find(x=>x.id===entry.id).photo,entry.photo)
   assert.equal(r.steps[2].notes[0].text,'小火慢炖');assert.ok(r.categoryIds.includes('quick'))
   for(const m of [a,b]){
    const s=await m.state()
    assert.deepEqual(s.pending,[]);assert.deepEqual(s.conflicts,[])
    const local=s.local.recipes.find(x=>x.id===id)
    assert.deepEqual(local.records,r.records)
    assert.deepEqual(local.steps,r.steps)
   }
   verified.push(notes.length)
  }
  await b.p.locator('[data-action=detail][data-id=example-pork]').click()
  await b.a('rec-list');await b.p.locator('.rec-shot img').first().scrollIntoViewIfNeeded()
  await b.p.locator('.rec-shot img').first().evaluate(e=>e.decode())
  await b.shot('photo')
  return {verified,report:{clients:3,cycles:verified.length,finalCount:verified.at(-1),offlineReloads:2,photoChars:entry.photo.length,photoEqualAndDecoded:true,editsIntact:true,posts:[a.net.calls.length,b.net.calls.length]}}
 })
 await run('actualImage',async({pc,mobile,cat})=>{
  const m=await mobile('real')
  const e=await take(m,'今天照着照片做的')
  await roll(m)
  const clean=await m.saveBackup()
  m.net.down=true
  await m.local('saveCategory',{name:'离线分类',icon:''})
  const dirty=await m.saveBackup()
  const original=clean.recipes.find(r=>r.id===id)
  assert.deepEqual(original,dirty.recipes.find(r=>r.id===id))
  assert.ok(!clean.mobile.base&&dirty.mobile.base)
  await m.p.close()
  await cat('removeRecord',{recipeId:id,id:e.id})
  const b=await mobile('dirtyBackup')
  await recoverAndJoin(b,dirty)
  const check=async m=>{
    const book=await pc(),s=await m.state()
    const lookup=x=>x.recipes.find(r=>r.id===id).records.find(r=>r.id===e.id)
    return {pcPhoto:lookup(book)?.photo===e.photo,phonePhoto:lookup(s.local)?.photo===e.photo,conflict:s.conflicts.length,pending:s.pending.length}
  }
  const dirtyRes=await check(b)
  assert.ok(dirtyRes.phonePhoto&&!dirtyRes.pcPhoto&&dirtyRes.conflict===1)
  await b.p.locator('#sync-resolve').scrollIntoViewIfNeeded()
  await b.shot('review')
  await b.p.close()
  const c=await mobile('cleanBackup')
  await recoverAndJoin(c,clean)
  const cleanRes=await check(c)
  const s=await c.state()
  assert.ok(cleanRes.phonePhoto&&!cleanRes.pcPhoto&&cleanRes.conflict===1)
  await c.p.check('#sync-resolve [value=both]');await c.a('sync-resolve');await c.settle()
  const recovered=(await pc()).recipes.find(r=>r.title.includes('手机副本')&&r.records.some(z=>z.photo===e.photo))
  assert.ok(recovered)
  return {report:{recordIdSame:true,photoLength:e.photo.length,dirtyRes,cleanRes,copyHasPhoto:true,cleanConflict:s.conflicts.map(x=>x.label)}}
 })
 await run('deleteKeepBoth',async({pc,mobile,cat})=>{
  const m=await mobile('both')
  m.net.down=true
  const e=await take(m,'多加半勺糖')
  await cat('deleteRecipes',{ids:[id]})
  m.net.down=false;await roll(m)
  assert.equal((await m.state()).conflicts.length,1)
  await m.a('sync-center');await m.p.click('input[value=both]');await m.a('sync-resolve');await m.settle()
  const next=await pc()
  const copy=next.recipes.find(r=>r.title.includes('手机副本'))
  assert.ok(copy?.records.some(rec=>rec.photo===e.photo))
  assert.ok(next.trash.some(x=>x.id===id))
  return {report:{conflict:true,choice:'both',pcCopies:next.recipes.filter(r=>r.title.includes('手机副本')).length,originalTrashed:true,photoPreservedInCopy:true}}
 })
}finally{console.log('errors',errors);await browser.close()}
