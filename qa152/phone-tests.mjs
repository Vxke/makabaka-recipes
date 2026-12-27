import {browser,errors,id,photo,brief,run,assert} from './harness.mjs'
const record={recipeId:id,note:'小火煮，保留原汁',rating:4,photo,date:'2026-11-10',step:1}
const del={ids:[id]}
const offline=async m=>{m.net.down=true;await m.poll()}
const online=async m=>{m.net.down=false;await m.poll()}
const recover=async(m,b)=>{
 const {p,a}=m
 await a('sync-center')
 await p.setInputFiles('#sync-file',{name:'测试菜谱备份.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(b))})
 await m.yes()
 await p.waitForFunction(()=>Phone.state().local.paused)
 await m.poll()
 await p.waitForSelector('[data-action=sync-merge]')
}
const join=async(m)=>{
 await m.a('sync-merge');await m.yes()
 await m.p.waitForFunction(()=>!Phone.state().local.paused&&!busy)
 await m.poll()
 await m.p.waitForTimeout(180)
}
try{
await run('lostAck',async({cat,mobile,pc})=>{
 await cat('saveRecord',record)
 const m=await mobile('lost')
 await offline(m)
 await m.local('deleteRecipes',del)
 m.net.failAck=true;await online(m)
 assert.equal(m.net.accepted[0].status,200)
 const first=await m.summary()
 await m.a('sync-center');await m.a('sync-trash')
 await m.a('sync-restore');await m.p.waitForFunction(()=>!busy)
 await m.a('close');await m.p.waitForTimeout(180)
 const restored=await m.summary()
 await m.shot('restored')
 await online(m)
 const retry=await m.summary();await m.shot('after')
 assert.equal(retry.mobile.pork,'active');assert.equal(retry.desktop.pork,'active')
 return {first,restored,retry,report:{before:restored.mobile.pork,after:retry.mobile.pork,pc:retry.desktop.pork,conflicts:retry.conflicts.length,banner:retry.banner,queued:retry.pending}}
})
await run('receiptEdit',async({cat,mobile,pc})=>{
 const m=await mobile('edit')
 await offline(m)
 await m.local('saveRecord',record)
 m.net.failAck=true;await online(m)
 const item=(await m.state()).local.recipes.find(r=>r.id===id).records[0]
 await m.local('removeRecord',{recipeId:id,id:item.id})
 const before=await m.summary()
 await online(m)
 const after=await m.summary()
 assert.deepEqual(after.mobile.records,[]);assert.deepEqual(after.desktop.records,[])
 return {before,after,report:{before:before.mobile.records,after:after.mobile.records,conflict:after.conflicts.length}}
})
await run('backupSame',async({cat,mobile,pc})=>{
 await cat('saveRecord',record)
 const m=await mobile('saved')
 const clean=await m.saveBackup()
 await offline(m)
 await m.local('saveCategory',{name:'随手记',icon:''})
 const dirty=await m.saveBackup()
 await m.p.close()
 await cat('deleteRecipes',del)
 await cat('purgeRecipe',{id})
 const before=brief(await pc())
 const second=await mobile('backup')
 await recover(second,dirty)
 const awaiting=await second.summary()
 await second.shot('before')
 await join(second)
 const result=await second.summary()
 await second.shot('after')
 const prev=await second.p.evaluate(async()=>{const S=await import('/sync-engine.mjs'),db=await S.open();const prev=await S.read(db,'previous');db.close();return prev.book.recipes.length})
 await second.p.close()
 const third=await mobile('clean')
 await recover(third,clean)
 await join(third)
 const control=await third.summary()
 assert.equal(result.mobile.live,8);assert.equal(result.desktop.pork,'active');assert.equal(control.mobile.live,8)
 return {before,awaiting,result,control,prev,report:{before:before.pork,backup:awaiting.mobile.pork,pendingBackupResult:result.mobile.pork,pc:result.desktop.pork,conflicts:result.conflicts.length,previousCount:prev,cleanBackupResult:control.mobile.pork}}
})
await run('backupRecord',async({cat,mobile,pc})=>{
 await cat('saveRecord',record)
 const m=await mobile('rec')
 await offline(m)
 await m.local('saveRecord',{...record,note:'新写的心得',recipeId:'example-shrimp'})
 const backup=await m.saveBackup()
 await m.p.close()
 const existing=(await pc()).recipes.find(r=>r.id===id).records[0]
 await cat('removeRecord',{recipeId:id,id:existing.id})
 const second=await mobile('backupLog')
 await recover(second,backup)
 const before=await second.summary()
 await join(second)
 const result=await second.summary()
 assert.ok(result.mobile.records[0][1]&&result.conflicts.some(x=>x.key==='recipe:'+id))
 return {before,result,report:{before:before.mobile.records,after:result.mobile.records,pc:result.desktop.records,conflicts:result.conflicts.length,unrelated:(await pc()).recipes.find(r=>r.id==='example-shrimp').records.length}}
})
await run('stepSwap',async({edit,pc,mobile})=>{
 await edit(r=>{r.steps=[{text:'切姜丝',note:'',notes:[]},{text:'焯水',note:'',notes:[]}]})
 const m=await mobile('swap')
 await offline(m)
 await m.p.locator('[data-action=detail][data-id=example-pork]').click()
 await m.a('edit');await m.a('down')
 await m.p.locator('.step-edit .text').nth(0).fill('冷水下锅焯水')
 await m.p.locator('.step-edit .text').nth(1).fill('切成细姜丝')
 await m.p.click('#editor .footer .primary');await m.p.waitForSelector('.detail')
 await m.a('close')
 await edit(r=>{r.steps[0].notes=[{title:'切姜',text:'顺着纤维切丝',source:'personal'}];r.steps[1].notes=[{title:'焯水',text:'及时撇浮沫',source:'video'}]})
 const before=await m.summary()
 await online(m)
 const after=await m.summary()
 await m.p.locator('[data-action=detail][data-id=example-pork]').click()
 await m.p.locator('.step').first().evaluate(el=>el.scrollIntoView({block:'center'}))
 await m.shot('correct')
 assert.deepEqual(after.mobile.steps,[['冷水下锅焯水','','及时撇浮沫'],['切成细姜丝','','顺着纤维切丝']])
 return {before,after,report:{before:before.mobile.steps,remote:before.desktop.steps,after:after.mobile.steps,conflicts:after.conflicts.length}}
})
}finally{console.log('errors',errors);await browser.close()}
