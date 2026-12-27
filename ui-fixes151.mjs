// 1.5.1 — simulated touch and desktop paths. No live models or persistent library.
import assert from 'node:assert/strict'
import {chromium} from 'playwright-core'
import {mkdirSync} from 'node:fs'
import {startServer} from './app/server.mjs'
const {server,localUrl,code}=await startServer({memory:true})
server.prependListener('request',req=>{if(req.headers['x-test-mobile'])Object.defineProperty(req.socket,'remoteAddress',{value:'192.168.0.12',configurable:true})})
const browser=await chromium.launch({executablePath:process.env.MK_CHROME||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true})
const out='qa151-ui'
mkdirSync(out,{recursive:true})
const errors=[]
const data=async()=>(await fetch(localUrl+'/api/recipes')).json()
const original=(await data()).recipes[0]
const contrast=({bg,color})=>{
 const l=s=>s.match(/\d+/g).slice(0,3).map(c=>+c/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4).reduce((a,c,i)=>a+c*[.2126,.7152,.0722][i],0)
 return (Math.max(l(bg),l(color))+.05)/(Math.min(l(bg),l(color))+.05)
}
async function test(mobile){
 const w=mobile?390:1280,h=mobile?844:820
 const p=await browser.newPage({viewport:{width:w,height:h},...mobile?{userAgent:'Android MakabakaAndroid/1.5.1 MakabakaLocal/1.5.1',isMobile:true,hasTouch:true,extraHTTPHeaders:{'x-test-mobile':'yes'}}:{},deviceScaleFactor:1,reducedMotion:'reduce',locale:'zh-CN'})
 const shot=async label=>{await p.waitForTimeout(160);await p.screenshot({path:out+'/'+w+'-'+label+'.png'})}
 p.setDefaultTimeout(4750)
 p.on('pageerror',e=>{console.log(String(e));errors.push(String(e))})
 await p.addInitScript(()=>{Object.defineProperty(navigator,'clipboard',{value:{writeText:async value=>window.copied=value}})})
 const held=[]
 await p.route('**/api/status',async r=>{
  const response=await r.fetch(),d=await response.json()
  if(d.authorized)d.video.llm=true
  await r.fulfill({response,json:d})
 })
 await p.route('**/api/video',async r=>{
  const n=held.length
  if(n<3)await new Promise(done=>held.push(done))
  await r.fulfill({json:{recipe:{...original,id:undefined,title:n<3?'迟到的任务':'第二次提交'}}}).catch(()=>{})
 })
 const a=async(name,sel='')=>p.locator(sel+'[data-action="'+name+'"]:visible').first().click()
 const closed=async()=>{await p.waitForSelector('#panel',{state:'hidden'});await p.waitForTimeout(180)}
 const answer=async yes=>{await p.click('#confirm [value='+(yes?'yes':'no')+']');await p.waitForSelector('#confirm',{state:'hidden'})}
 const checkWidth=async()=>assert.deepEqual(await p.evaluate(()=>[...(document.body.scrollWidth>innerWidth?['body']:[]),...['#multi','.selection-head','.selection-actions','.toolbar','.heading','.footer .cluster'].filter(s=>{const el=document.querySelector(s);return el&&el.scrollWidth>el.clientWidth+1})]),[])
 try{
  await p.goto(localUrl)
  if(mobile){await p.fill('#pair [aria-label=配对码]',code);await p.click('#pair button')}
  await p.waitForSelector('.tile')
  await p.waitForFunction(()=>!busy&&!Phone.state().syncing)
  const ratio=async sel=>contrast(await p.locator(sel).first().evaluate(el=>{const cs=getComputedStyle(el);return {color:cs.color,bg:cs.backgroundColor}}))
  assert.ok(await ratio('[data-action=new]')>=4.5)
  await a('new');assert.ok(await ratio('#editor .primary')>=4.5);await a('close');await closed()
  for(const width of mobile?[320,350,359,360,375,389,390,404,412,430,480,545,546,560,611,620,621,680,700,701,750,800,801,815,900,990,991,1000,1024,1150,1151,1200,1280,1440]:[1280]){
   await p.setViewportSize({width,height:h});await p.selectOption('#sort','fast');await checkWidth()
   assert.ok(await p.locator('#sort').evaluate(el=>getComputedStyle(el).color!=='rgba(0, 0, 0, 0)'&&el.offsetWidth>64))
   if([320,390,1280].includes(width))await shot('sort-'+width)
  }
  await p.setViewportSize({width:w,height:h});await p.selectOption('#sort','manual')
  await a('multi');await a('select-all')
  await p.fill('#query','红烧肉')
  assert.equal(await p.innerText('[data-action=select-all]'),'取消当前选择')
  await a('select-all')
  assert.match(await p.innerText('#multi'),/筛选外 7 道/)
  if(mobile){await p.setViewportSize({width:320,height:720});await checkWidth();await shot('multi-320');await p.setViewportSize({width:w,height:h})}
  await shot('multi')
  await a('erase','#multi ')
  assert.equal(await p.locator('#confirm li').count(),7)
  assert.equal(await p.locator('#confirm li small').count(),7)
  assert.doesNotMatch(await p.innerText('#confirm'),/红烧肉/)
  await shot('multi-warning');await answer(false)
  await a('clear-selection');assert.ok(await p.isDisabled('#multi [data-action=erase]'))
  await a('cancel-multi');await p.fill('#query','')
  console.log('PASS',w,'#05 #15 #16 batch, widths and contrast')
  await a('import');await p.click('[data-to=manual]')
  await p.fill('[name=url]','https://example.org/video/a')
  await p.fill('[name=transcript]','焯水时撇净表面的浮沫，沥干再翻炒。')
  await a('prompt');await p.waitForFunction(()=>!!window.copied)
  assert.ok(await p.evaluate(()=>window.copied.includes('/a')))
  await p.fill('[name=result]','{"title":"炒虾仁"}')
  await p.locator('#import [name=url]').evaluate(el=>{
   el.focus();el.select()
   const data=new DataTransfer();data.setData('text/plain','分享视频｜快手炒虾仁 https://example.org/video/b 复制本段内容打开')
   el.dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,cancelable:true,bubbles:true}))
  })
  assert.equal(await p.inputValue('[name=url]'),'https://example.org/video/b')
  assert.doesNotMatch(await p.innerText('[data-action=prompt]'),/已复制/)
  assert.ok(await p.isVisible('#result-warning'))
  await p.locator('#result-warning').scrollIntoViewIfNeeded();await shot('stale')
  await p.click('#parse');await answer(false)
  await a('prompt');await p.waitForFunction(()=>window.copied.includes('/video/b'))
  await a('pt-open');await a('close');await p.waitForSelector('#import')
  if(mobile)await p.goBack();else await p.mouse.click(80,360)
  await p.waitForSelector('#confirm[open]');await shot('discard');await answer(false)
  assert.equal(await p.inputValue('[name=result]'),'{"title":"炒虾仁"}')
  await a('close');await answer(true);await closed()
  await a('import');await p.click('[data-to=llm]')
  assert.equal(await p.inputValue('[name=transcript]'),'')
  await p.fill('[name=url]','https://example.org/video/c')
  for(let i=0;i<3;i++){
   await p.click('#parse');await p.waitForSelector('#parse.waiting')
   for(let j=0;j<30&&held.length<=i;++j)await p.waitForTimeout(30)
   assert.equal(held.length,i+1)
   if(i===0){await shot('waiting');await a('close','#import ')}
   if(i===1)await a('close','.modal-head ')
   if(i===2)await p.goBack()
   await p.waitForFunction(()=>!busy&&!pendingImport)
   assert.equal(await p.inputValue('[name=url]'),'https://example.org/video/c')
   assert.match(await p.innerText('#import-status'),/已停止等待/)
   assert.equal(await p.isEnabled('#parse'),true)
   if(i===0)await shot('stopped')
  }
  await p.fill('[name=url]','https://example.org/video/d')
  await p.click('#parse');await p.waitForSelector('#editor')
  held.forEach(release=>release());await p.waitForTimeout(220)
  assert.equal(await p.inputValue('#editor [name=title]'),'第二次提交')
  await a('close');await answer(true);await closed()
  console.log('PASS',w,'#06 #07 #08 draft, mixed paste, stop x3, late responses')
  if(mobile){
   await p.route('**/api/**',r=>r.abort())
   await p.evaluate(()=>Phone.poll())
   const client=await p.context().newCDPSession(p)
   const touch=(type,pos)=>client.send('Input.dispatchTouchEvent',{type,touchPoints:pos?[pos]:[]})
   const [start,end]=await p.locator('.tile').evaluateAll(tiles=>tiles.slice(0,2).map(x=>{const r=x.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}}))
   await touch('touchStart',start);await p.waitForTimeout(540)
   for(let i=1;i<=8;i++)await touch('touchMove',{x:start.x+(end.x-start.x)*i/8,y:start.y})
   await p.waitForSelector('.destination')
   await touch('touchEnd');await p.waitForFunction(()=>!busy)
   await shot('offline')
   assert.match(await p.innerText('#toast'),/待同步/)
   assert.match(await p.innerText('#offline-banner'),/待同步/)
   assert.equal((await data()).recipes[0].title,'红烧肉')
   console.log('PASS #11 offline touch sorting')
  }
 }catch(e){await shot('fault');console.log((await p.innerText('body')).slice(-520));throw e}
 finally{held.forEach(r=>r());await p.close()}
}
try{await test(false);await test(true);assert.deepEqual(errors,[])}finally{await browser.close();server.closeAllConnections();server.close()}
