import {setup,browser,errors,save,artifact,assert} from './harness.mjs'
import {openLibrary} from '../app/library.mjs'
let saved,devices,service
const store={async open(examples){
 if(!saved)saved={...openLibrary(await examples(),true),syncHistory:[crypto.randomUUID()]}
 return {catalog:structuredClone(saved),devices:structuredClone(devices),config:{llm:{mode:'gemini',endpoint:'',model:'',apiKey:''},agent:{type:'http',endpoint:'',apiKey:'',allowMobile:false}}}
},saveRecipes:async next=>{saved=structuredClone(next)},saveDevices:async next=>{devices=structuredClone(next)}}
const read=async p=>p.evaluate(async()=>{
 const eng=await import('/sync-engine.mjs'),db=await eng.open()
 const current=await eng.read(db,'current'),previous=await eng.read(db,'previous')
 db.close()
 const book=current.book
 return {count:book.recipes.length,first:book.recipes[0]?.title,trash:book.trash.length,pending:current.pending.length,previous:!!previous,paused:!!current.paused,background:current.background}
})
try{
 service=await setup({store})
 const {server,pc,cat,localUrl,mobile}=service
 const m=await mobile('rollback'),n=await mobile('rollbackBg')
 assert.equal(devices.length,2)
 const older=structuredClone(saved)
 const sample=structuredClone(saved.recipes[0])
 sample.title='新学的山药排骨汤'
 const {recipe}=await pc('recipes',sample)
 await cat('saveRecord',{recipeId:recipe.id,step:1,note:'家人最喜欢的一次',rating:5,date:'2026-11-11'})
 await m.poll();await n.poll()
 const before=await read(m.p);assert.equal(before.count,9)
 await m.shot('before')
 const ctx=n.p.context()
 await n.p.close()
 const port=server.address().port
 await new Promise(r=>{server.close(r);server.closeAllConnections()})
 saved=older
 service=await setup({store,port})
 assert.equal(service.localUrl,localUrl)
 const job=await ctx.newPage()
 await job.goto(localUrl+'/background.html')
 const status=await job.evaluate(()=>new Promise((resolve,reject)=>{
   const channel=new MessageChannel()
   setTimeout(()=>reject(Error('timeout')),8000)
   channel.port1.onmessage=e=>resolve(JSON.parse(e.data))
   window.postMessage('makabaka:background-port','*',[channel.port2])
 }))
 const bg=await read(job)
 await m.poll()
 const after=await read(m.p);await m.a('sync-center');await m.shot('after')
 assert.equal(status.status,'confirm');assert.equal(bg.count,9);assert.equal(after.count,9)
 assert.ok(await m.p.evaluate(()=>!!Phone.state().target))
 assert.equal(saved.recipes.length,8)
 const report={before,after,bg,status,conflict:(await m.state()).conflicts.length,pc:saved.recipes.length,errors}
 console.log(report);save('rollback',report)
}finally{if(service)await service.end();await browser.close()}
