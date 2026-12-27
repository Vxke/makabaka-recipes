import assert from 'node:assert/strict'
import {chromium} from 'playwright-core'
import {fileURLToPath} from 'node:url'
import {mkdir,readFile,writeFile} from 'node:fs/promises'
import {startServer} from './app/server.mjs'

// Run with node work/cook-fixes151.mjs. Synthetic data and pairings live in memory only.
const evidence=new URL('./qa151-cook/',import.meta.url)
await mkdir(evidence,{recursive:true})
process.env.TMP=process.env.TEMP=fileURLToPath(evidence)
const examples=JSON.parse(await readFile(new URL('./app/examples.json',import.meta.url),'utf8'))
const scenarios=[
 ['五花肉在冷水里浸泡 1/2 小时，沥干备用。',1800,'fraction'],
 ['腌制半小时。',1800,'half'],
 ['炖 30 分钟。',1800,'plain'],
 ['小火焖半小时，最后大火收汁 2 分钟。',null,'mixed'],
 ['放入沸水焯 30 秒钟。',30],
 ['浸泡 半 个 小时。',1800],
 ['小火焖１／４小时。',900],
 ['浸泡 ½ 小时。',1800],
 ['大火煮 1 / 3 分钟。',20],
 ['爆香半分钟。',30],
 ['煮沸后 2 分钟，捞出。',120],
 ['焖煮 1 小时。',3600],
 ['翻炒至变色。',0],
 ['焖约 20 分钟。',null],
 ['文火 3～5 分钟。',null],
 ['再煮 1 小时 30 分钟。',null],
 ['等待 1 分 10 秒。',null],
 ['先煮 1 个半小时。',null],
 ['加热 1.5 小时。',null],
 ['加热 1 1/2 小时。',null],
 ['加热 1½ 小时。',null],
 ['加热 1/0 小时。',null],
 ['加热 1/7 分钟。',null],
 ['切成小块后腌 1000 分钟。',null],
 ['大火蒸 5-10 分钟。',null],
 ['静置 5 分钟左右。',null],
 ['焯水 30 秒，再浸泡 1/2 小时。',null]
]
const pork=examples.find(x=>x.id==='example-pork')
pork.steps=scenarios.map(([text])=>({text,note:''}))
pork.ingredients.push({...pork.ingredients[0]})
const {server,localUrl,code}=await startServer({memory:true,examples})
server.prependListener('request',req=>{
 if(req.headers['x-test-phone'])Object.defineProperty(req.socket,'remoteAddress',{value:'192.168.1.35',configurable:true})
})
let browser,p
const errors=[],results={durations:[],alarms:[],checks:[]}
const tap=selector=>p.locator(selector).first().tap()
const act=name=>tap('[data-action="'+name+'"]')
const ck=name=>tap('[data-cook="'+name+'"]')
const wait=selector=>p.locator(selector).first().waitFor()
const shot=async name=>{
 await p.waitForTimeout(70)
 await p.screenshot({path:fileURLToPath(new URL(name+'.png',evidence))})
 const overflow=await p.evaluate(()=>[...document.querySelectorAll('#panel[open],.ck-alert,.ck-scroll,.ck-time-actions,.ck-main,.ck-foot')].filter(el=>el.scrollWidth>el.clientWidth+1).map(el=>el.className))
 assert.deepEqual(overflow,[])
}
const checked=async(name,expected)=>{
 await wait('.detail .ingredients input')
 const selected=await p.locator('.detail .ingredients input').evaluateAll(all=>all.flatMap((el,i)=>el.checked?[i]:[]))
 results.checks.push({name,selected})
 assert.deepEqual(selected,expected,name)
}
const recent=async(name,n,matcher)=>{
 await p.waitForFunction(text=>document.querySelector('.ck-alert b')?.textContent.includes(text),matcher,{timeout:9000})
 const snapshot=await p.evaluate(()=>({label:document.querySelector('.ck-alert b').innerText,pulses:window.pulses}))
 results.alarms.push({name,...snapshot})
 await shot(name)
 assert.equal(snapshot.pulses,n)
}
const firstRecipe=()=>tap('.card[data-key=example-pork] .tile')
const openTimer=async i=>{
 await ck('jump')
 await tap('[data-cook=go][data-index="'+i+'"]')
 await ck('timer')
}
const start=async sec=>{
 await p.fill('#ck-min','0');await p.fill('#ck-sec',String(sec));await ck('start');await ck('return')
}
try{
 browser=await chromium.launch({headless:true,executablePath:process.env.MK_CHROME||'C:/Program Files/Google/Chrome/Application/chrome.exe'})
 p=await browser.newPage({viewport:{width:360,height:790},hasTouch:true,isMobile:true,userAgent:'Android MakabakaAndroid/1.5.1 MakabakaLocal/1.5.1',extraHTTPHeaders:{'x-test-phone':'1'},reducedMotion:'reduce'})
 p.on('pageerror',e=>errors.push(e.message))
 p.setDefaultTimeout(6000)
 await p.addInitScript(()=>{
  // Count the actual Web Audio oscillator starts without replacing audio playback.
  window.pulses=0
  const start=OscillatorNode.prototype.start
  OscillatorNode.prototype.start=function(...args){window.pulses++;return start.apply(this,args)}
 })
 await p.goto(localUrl)
 await p.fill('#pair [aria-label=配对码]',code)
 await tap('#pair button')
 await wait('.tile')
 await p.waitForFunction(()=>!busy&&!Phone.state().syncing)
 await firstRecipe()
 const first=p.locator('.detail .ingredients input')
 for(let i=0;i<3;i++)await first.nth(i).tap()
 await checked('before',[0,1,2]);await shot('checked-before')
 await act('rec-list');await act('rec-back')
 await checked('records back',[0,1,2]);await shot('checked-after')
 await act('rec-list');await p.goBack();await checked('system back',[0,1,2])
 await act('rec-new');await act('close');await checked('new record cancel',[0,1,2])
 await act('edit');await act('close');await checked('editor cancel',[0,1,2])
 await act('cook');await ck('items')
 assert.equal(await p.locator('.ck-items input:checked').count(),3)
 await tap('[data-ingredient="3"]');await ck('return')
 await ck('jump');await p.locator('[data-cook=go]').last().tap();await ck('next');await ck('record')
 await tap('.rec-rate label:nth-child(4)');await p.fill('#rec-form textarea','记得尝一下咸淡。')
 await tap('#rec-form .primary');await wait('.rec-item')
 await act('rec-target');await tap('[name=dest][value="2"]');await tap('#rec-target .primary')
 await wait('.rec-recent');await checked('cook to record to note',[0,1,2,3])
 await act('close');await p.waitForTimeout(110);await firstRecipe();await checked('new visit',[])
 await act('cook')
 for(const [i,[text,seconds,name]] of scenarios.entries()){
  if(i)await ck('next')
  await ck('timer')
  const [mins,secs]=await Promise.all([p.inputValue('#ck-min'),p.inputValue('#ck-sec')])
  const label=await p.locator('.ck-fine').innerText()
  results.durations.push({text,mins,secs,manual:seconds===null})
  if(name)await shot('duration-'+name)
  if(seconds===null){
   assert.deepEqual([mins,secs],['',''],text)
   await wait('.ck-manual')
   if(name==='mixed'){
    await ck('start');await wait('.ck-message')
    assert.equal(await p.locator('.ck-time').count(),0)
    await tap('[data-cook=preset][data-min="5"]');await ck('start');await wait('.ck-time')
    await ck('reset')
   }
  }else assert.equal(+mins*60 + +secs,seconds||180,text)
  assert.equal(label.includes('已按步骤'),!!seconds,text)
  await ck('return')
 }
 console.log('PASS',scenarios.length,'duration cases including mixed timings, fractional hours and manual selection')
 await openTimer(0);await start(3)
 await ck('next');await ck('timer');await start(7)
 await recent('alarm-first',3,'第 1 步计时结束')
 await recent('alarm-both',6,'第 1、2 步计时结束')
 await p.setViewportSize({width:320,height:580});await shot('alarm-narrow')
 await p.setViewportSize({width:735,height:360});await shot('alarm-landscape')
 await ck('dismiss');await recent('alarm-remaining',6,'第 2 步计时结束')
 await ck('dismiss');assert.ok(await p.locator('.ck-alert').isHidden())
 await ck('next');await ck('timer');await tap('#ck-sound');await start(1)
 await recent('alarm-muted',6,'第 3 步计时结束');await ck('dismiss')
 console.log('PASS separate chimes, pending list, single dismiss, mute and rotation')
 await p.close()

 // A desktop update can reorder checked ingredients or change their quantities.
 p=await browser.newPage({viewport:{width:1150,height:860},hasTouch:true,reducedMotion:'reduce'})
 p.on('pageerror',e=>errors.push(e.message))
 await p.goto(localUrl);await firstRecipe()
 await tap('.detail .ingredients label:nth-child(1)');await tap('.detail .ingredients label:nth-child(2)')
 await act('rec-list')
 const saved=(await(await fetch(localUrl+'/api/recipes')).json()).recipes.find(x=>x.id===pork.id)
 saved.ingredients[1].amount='10 片'
 ;[saved.ingredients[0],saved.ingredients[2]]=[saved.ingredients[2],saved.ingredients[0]]
 const update=await fetch(localUrl+'/api/recipes/'+pork.id,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(saved)})
 assert.ok(update.ok)
 await p.evaluate(()=>synchronize(true))
 await act('rec-back');await checked('reordered and changed amounts',[2])
 await shot('checked-reordered')
 await act('close');await p.waitForTimeout(120);await tap('.card[data-key=example-shrimp] .tile');await checked('other recipe',[])
 assert.deepEqual(errors,[])
 console.log('PASS',results.checks.length,'checklist cases including records, note conversion, remote changes and a new session')
 await writeFile(new URL('results.json',evidence),JSON.stringify(results,null,2))
}catch(error){
 if(p&&!p.isClosed())await p.screenshot({path:fileURLToPath(new URL('failure.png',evidence))})
 throw error
}finally{
 await browser?.close()
 server.closeAllConnections()
 server.close()
}
