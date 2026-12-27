import assert from 'node:assert/strict'
import {chromium} from 'playwright-core'
import {startServer} from './app/server.mjs'
import {readFile} from 'node:fs/promises'
import {extname} from 'node:path'

// The server and Android-style read-only ZIP fixture both live in memory.
const examples=JSON.parse(await readFile(new URL('./app/examples.json',import.meta.url),'utf8'))
examples[0].steps[0].notes=[
 {title:'辨别火候',text:'用筷子检查肉皮是否煮软。',source:'video'},
 {title:'调味',text:'先尝味道再加盐。',source:'model'},
 {text:'生抽容易偏咸。',source:'personal'}
]
const {localUrl,server}=await startServer({memory:true,examples})
const browser=await chromium.launch({executablePath:process.env.MK_CHROME||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true})
const archive=async()=>{
 const r=await fetch(localUrl+'/api/offline')
 assert.equal(r.status,200)
 const zip=Buffer.from(await r.arrayBuffer())
 const files=new Map()
 for(let n=0;zip.readUInt32LE(n)===0x04034b50;){
  assert.equal(zip.readUInt16LE(n+8),0)
  const size=zip.readUInt32LE(n+18),len=zip.readUInt16LE(n+26),extra=zip.readUInt16LE(n+28)
  const name=zip.toString('utf8',n+30,n+30+len)
  n+=30+len+extra
  files.set('/'+name,zip.subarray(n,n+size))
  n+=size
 }
 assert.ok(files.has('/cook.js')&&files.has('/cook.css'))
 return files
}
try{
 const files=await archive()
 const modes=[[1280,820,'web'],[390,810,'native'],[320,580,'offline'],[760,370,'restricted']]
 await Promise.all(modes.map(async([width,height,mode])=>{
  const native=['native','offline'].includes(mode)
  const p=await browser.newPage({viewport:{width,height},hasTouch:true,
    userAgent:native?'Chrome MakabakaAndroid/1.3'+(mode==='offline'?' MakabakaOffline/1.3':''):undefined})
  const errors=[],writes=[]
  p.on('pageerror',e=>errors.push(e.message))
  p.on('request',r=>{if(r.method()!=='GET')writes.push(r.url())})
  p.setDefaultTimeout(5000)
  const act=key=>p.locator('[data-action="'+key+'"]').first().click()
  const ck=key=>p.locator('[data-cook="'+key+'"]').first().click()
  const wait=s=>p.locator(s).first().waitFor()
  const gone=s=>p.locator(s).first().waitFor({state:'hidden'})
  const fits=async()=>assert.equal(await p.evaluate(()=>[...document.querySelectorAll('.cook-screen,.ck-main,.ck-foot,.ck-scroll,.ck-tools,.ck-alert,.ck-duration,.ck-time-actions,.ck-timer,.ck-arrows,.ck-directory button,.ck-snippet,.ck-complete,.ck-recipe .note')].filter(el=>el.scrollWidth>el.clientWidth+2).map(el=>el.className).join(';')),'','horizontal overflow in '+mode)
  const expectStep=async n=>assert.equal(await p.locator('.ck-progress progress').getAttribute('value'),String(n))
  const swipe=async dir=>p.locator('.ck-recipe').evaluate((el,dir)=>{
   for(const type of ['touchstart','touchend']){
    const point=new Touch({identifier:42,target:el,clientX:150+(type==='touchend'?dir*90:0),clientY:400})
    el.dispatchEvent(new TouchEvent(type,{bubbles:true,touches:type==='touchend'?[]:[point],changedTouches:[point]}))
   }
  },dir)
  try{
   if(mode==='offline'){
    const mime={'.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.html':'text/html','.webp':'image/webp','.svg':'image/svg+xml'}
    await p.route('**/*',route=>{
     const path=new URL(route.request().url()).pathname,file=path==='/'?'/index.html':path
     if(!files.has(file))return route.abort()
     return route.fulfill({status:200,contentType:mime[extname(file)]||'application/json',body:files.get(file)})
    })
   }
   await p.addInitScript(({mode})=>{
    window.calls=[]
    Object.defineProperty(navigator,'wakeLock',{value:mode==='restricted'?undefined:{async request(type){
      const lock=new EventTarget()
      window.calls.push(['web',type])
      lock.release=async()=>{window.calls.push(['web','release']);lock.dispatchEvent(new Event('release'))}
      return lock
    }}})
   },{mode})
   await p.goto(localUrl)
   await wait('.tile')
   if(native)await p.evaluate(()=>{
    const ch=new MessageChannel()
    ch.port1.onmessage=e=>{const msg=JSON.parse(e.data);if(msg.type==='keepAwake')window.calls.push(['native',msg.enabled])}
    window.postMessage('makabaka:template-port','*',[ch.port2])
   })
   await act('detail')
   await p.locator('.detail .ingredients input').first().check()
   await act('cook')
   await wait('.ck-instruction')
   await expectStep(1)
   assert.equal(await p.locator('.ck-recipe .tp-source').count(),3)
   assert.ok(await p.locator('[data-cook=prev]').isDisabled())
   await wait('[data-cook=awake][data-state='+(mode==='restricted'?'blocked':'on')+']')
   if(mode!=='restricted'){
    await ck('awake');await wait('[data-cook=awake][data-state=off]')
    await ck('awake');await wait('[data-cook=awake][data-state=on]')
   }
   const font=async()=>await p.locator('.ck-instruction').evaluate(el=>parseFloat(getComputedStyle(el).fontSize))
   const normal=await font()
   await ck('size')
   assert.ok(await font()>normal)
   await fits()
   await ck('timer')
   assert.equal(await p.inputValue('#ck-min'),'2')
   await ck('return')
   await ck('items')
   assert.equal(await p.locator('.ck-items input:checked').count(),1)
   await p.locator('.ck-items input').nth(1).check()
   await fits()
   await ck('return')
   await swipe(-1);await expectStep(2)
   await swipe(1);await expectStep(1)
   await ck('next');await expectStep(2)
   await ck('prev');await expectStep(1)
   await ck('jump');await fits()
   await p.locator('[data-cook=go][data-index="2"]').click()
   await expectStep(3)
   await ck('timer');await fits()
   await p.fill('#ck-min','0');await p.fill('#ck-sec','60')
   await ck('start');await wait('.ck-message')
   await p.fill('#ck-sec','20');await ck('start')
   await ck('start');await wait('.ck-time')
   assert.ok((await p.locator('.ck-time-status').textContent()).includes('已暂停'))
   await ck('start');await ck('return');await ck('next')
   await ck('timer')
   await p.fill('#ck-min','0');await p.fill('#ck-sec','1')
   await ck('start');await ck('return')
   await wait('.ck-alert')
   assert.match(await p.locator('.ck-alert').textContent(),/第 4 步/)
   await fits()
   await ck('dismiss')
   await ck('jump');await p.locator('[data-cook=go][data-index="2"]').click()
   await ck('timer');await ck('reset');await wait('#ck-min');await ck('return')
   await ck('items')
   assert.equal(await p.locator('.ck-items input:checked').count(),2)
   await p.keyboard.press('Escape');await wait('.ck-progress')
   await act('close');await wait('.detail')
   assert.equal(await p.locator('.detail .ingredients input:checked').count(),2)
   await act('cook')
   await ck('jump');await p.locator('[data-cook=go]').last().click()
   await ck('next');await wait('.ck-complete');await fits()
   if(mode==='offline'){
    assert.equal(await p.locator('[data-cook=record]').count(),0)
    await ck('exit');await wait('.detail')
   }else{
    await ck('record');await wait('#rec-form')
    await act('close');await wait('.detail')
   }
   if(native){
    await p.waitForFunction(()=>window.calls.length>=6)
    const calls=await p.evaluate(()=>window.calls)
    assert.deepEqual(calls,[true,false,true,false,true,false].map(v=>['native',v]))
   }
   if(mode==='web'){
    assert.equal(await p.evaluate(()=>window.calls.filter(i=>i[1]==='release').length),3)
    await act('cook');await ck('timer');await ck('start');await ck('return')
    await act('close');await wait('#confirm[open]')
    await p.route('**/api/status',route=>route.fulfill({status:200,json:{authorized:false,local:false}}))
    await p.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')))
    await wait('#pair');await gone('#confirm[open]');await gone('#panel[open]')
    assert.equal(await p.evaluate(()=>window.calls.filter(i=>i[1]==='release').length),4)
   }
   assert.deepEqual(writes,[])
   assert.deepEqual(errors,[])
   console.log('PASS',mode,width,height,'step controls, swipe, fonts, hints, checkmarks, timers, completion, wake state, no writes')
  }catch(error){
   console.log('FAILED',mode,errors,(await p.locator('body').innerText()).slice(-400))
   throw error
  }finally{await p.close()}
 }))
}finally{await browser.close();server.close()}
