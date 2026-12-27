import assert from 'node:assert/strict'
import {mkdir} from 'node:fs/promises'
import {chromium} from 'playwright-core'
import {startServer} from '../app/server.mjs'
const svc=await startServer({memory:true})
svc.server.prependListener('request',req=>{if(req.headers['x-test-phone'])Object.defineProperty(req.socket,'remoteAddress',{value:'192.168.0.32',configurable:true})})
const browser=await chromium.launch({headless:true,executablePath:process.env.MK_CHROME||'C:/Program Files/Google/Chrome/Application/chrome.exe'})
const base=svc.localUrl
const book=async()=>await (await fetch(base+'/api/recipes')).json()
const errors=[]
const art=process.env.MK_SHOTS
if(art)await mkdir(art,{recursive:true})
const shot=async(p,name)=>{if(art){await p.waitForTimeout(300);await p.screenshot({path:art+'/'+name+'.png',animations:'disabled'})}}
let p,pc,net=true,lost=false
const sync=async p=>{await p.evaluate(()=>Phone.poll());await p.waitForFunction(()=>!busy&&!Phone.state().syncing)}
const state=async p=>p.evaluate(()=>{const s=Phone.state();return {online:s.online,issue:s.issue,authorized:s.auth,queue:s.local?.pending?.length,view:screen,conflicts:s.conflict?.items?.length,text:document.querySelector('#panel[open] .error')?.innerText}})
const act=(p,id)=>p.locator('[data-action="'+id+'"]:visible').first().click()
const start=async()=>{
 const c=await browser.newContext({viewport:{width:390,height:844},hasTouch:true,isMobile:true,locale:'zh-CN',userAgent:'Android MakabakaAndroid/1.8.1 MakabakaLocal/1.8.1',extraHTTPHeaders:{'x-test-phone':'1'},reducedMotion:'reduce'})
 c.setDefaultTimeout(6500)
 await c.route('**/api/**',async route=>{
  if(!net)return route.abort('internetdisconnected')
  if(route.request().url().endsWith('/sync')){
   const data=route.request().postDataJSON()
   if(data.mobileChanges!==true||data.catalog.promptSettings||JSON.stringify(data).includes('private-v16'))errors.push('invalid mobile payload')
   if(lost){lost=false;await route.fetch();return route.abort('connectionreset')}
  }
  return route.continue()
 })
 const page=await c.newPage()
 page.on('pageerror',e=>errors.push(e.message))
 page.on('response',r=>{if(r.status()>=400&&r.url().includes('/sync'))r.json().then(x=>console.log('Sync error',x.error))})
 await page.goto(base)
 await page.fill('#pair [aria-label=配对码]',svc.readerCode)
 await page.click('#pair button')
 await page.waitForSelector('.menu-dish')
 await page.waitForFunction(()=>!busy&&!Phone.state().syncing)
 return page
}
const write=async(page,text)=>{
 await act(page,'dish-add')
 await page.fill('#dish-note textarea',text)
 await page.click('#dish-note button[type=submit]')
 await page.waitForFunction(()=>!busy&&screen==='detail')
 assert(await page.locator('.detail').getByText(text,{exact:true}).isVisible())
}
async function drag(page,x,y,toX,toY,delay=0){
 const cdp=await page.context().newCDPSession(page)
 const send=(type,x,y)=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints:type==='touchEnd'?[]:[{x,y}]})
 await send('touchStart',x,y)
 await page.waitForTimeout(delay)
 for(let i=1;i<=12;i++){await send('touchMove',x+(toX-x)*i/12,y+(toY-y)*i/12);await page.waitForTimeout(15)}
 if(delay&&art)await page.screenshot({path:art+'/drag.png',animations:'disabled'})
 await send('touchEnd')
 await cdp.detach()
}
try{
 pc=await browser.newPage({viewport:{width:1340,height:890},locale:'zh-CN'})
 pc.on('pageerror',e=>errors.push(e.message))
 await pc.goto(base)
 await pc.waitForSelector('#home:not([hidden])')
 await shot(pc,'web')
 assert(await pc.isVisible('[data-action="new"]'))
 assert(await pc.isVisible('[data-action=import]'))
 const orig=(await book()).recipes[0],id=orig.id
 const recipe=async()=> (await book()).recipes.find(r=>r.id===id)
 p=await start()
 await shot(p,'list')
 assert.equal(await p.locator('[data-action=new]:visible,[data-action=import]:visible,[data-action=multi]:visible').count(),0)
 assert.equal(await p.evaluate(()=>DishNotes.ready()),true)
 await p.click('[data-view=large]')
 await shot(p,'large')
 await p.reload()
 await p.waitForSelector('#grid[data-view=large] .menu-dish')
 await p.waitForFunction(()=>Phone.state().online&&!Phone.state().syncing)
 await p.click('[data-view=list]')
 const dish=p.locator('.menu-dish').first()
 const dest=(await book()).categories.slice(0,5).find(c=>!orig.categoryIds.includes(c.id))
 const a=await dish.boundingBox(),b=await p.locator('.filters [data-id="'+dest.id+'"]').boundingBox()
 await drag(p,a.x+55,a.y+32,b.x+b.width/2,b.y+b.height/2,650)
 await p.waitForFunction(dest=>!busy&&recipes[0].categoryIds.includes(dest),dest.id)
 await sync(p)
 assert((await recipe()).categoryIds.includes(dest.id))
 console.log('PASS desktop controls, mobile menu and native touch drag to LAN')
 await p.waitForTimeout(500) // suppress the synthetic click which follows touchend
 await dish.locator('.dish-open').click()
 const caption='起锅前留一点汤汁，拌饭更香。'
 await write(p,caption)
 await sync(p)
 assert((await recipe()).steps[0].notes.some(n=>n.text===caption))
 await pc.evaluate(()=>synchronize(true))
 await pc.locator('.tile').first().click()
 assert(await pc.locator('.detail').getByText(caption,{exact:true}).isVisible())
 await shot(p,'notes')
 const row=p.locator('.dish-swipe').filter({hasText:caption})
 await row.scrollIntoViewIfNeeded()
 const box=await row.boundingBox()
 await drag(p,box.x+box.width-60,box.y+28,box.x+20,box.y+28)
 await row.locator('.dish-delete[tabindex="0"]').waitFor()
 await shot(p,'delete')
 await row.locator('.dish-delete').click()
 await p.click('#confirm [value=no]')
 assert(await row.isVisible())
 await row.locator('.dish-more').click()
 await row.locator('.dish-delete').click()
 await p.click('#confirm [value=yes]')
 await p.waitForFunction(()=>!busy)
 await sync(p)
 assert.deepEqual((await recipe()).steps[0].notes,orig.steps[0].notes)
 console.log('PASS add > PC, swipe > cancel > delete, unrelated notes retained')
 net=false
 await write(p,'离线批注')
 await sync(p)
 assert.equal((await state(p)).queue,1)
 await p.reload()
 await p.waitForSelector('.menu-dish')
 assert.equal((await state(p)).queue,1)
 const saved=await p.evaluate(()=>Phone.backup())
 assert.equal(saved.sharedDraft.book.libraryId,saved.personal.libraryId)
 const clone=await startWithNetwork()
 async function startWithNetwork(){net=true;const c=await start();net=false;return c}
 await clone.evaluate(data=>{window.restore=Phone.install(data)},saved)
 await clone.click('#confirm [value=yes]')
 await clone.evaluate(()=>window.restore)
 assert.equal((await state(clone)).queue,1)
 assert(await clone.evaluate(()=>recipes[0].steps[0].notes.some(n=>n.text==='离线批注')))
 await clone.close()
 console.log('PASS backup with offline draft restored on a second device')
 net=true;lost=true
 await sync(p);await sync(p)
 assert.equal((await recipe()).steps[0].notes.filter(n=>n.text==='离线批注').length,1)
 assert.equal((await state(p)).queue,0)
 console.log('PASS offline reload and lost response retry')
 assert.deepEqual(errors,[])
}finally{
 if(p){console.log(await state(p));await shot(p,'final')}
 if(errors.length)console.log(errors)
 await browser.close();svc.server.closeAllConnections();svc.server.close()
}
