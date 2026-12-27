// Node.js 24 + playwright-core. The server and browser profiles are disposable.
// Run from the repository root with node qa18/access-lan.mjs.
import assert from 'node:assert/strict'
import {mkdir} from 'node:fs/promises'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {chromium} from 'playwright-core'
import {startServer} from '../app/server.mjs'

const app='https://appassets.androidplatform.net'
const assets=process.env.MK_WEB||fileURLToPath(new URL('../app/web/',import.meta.url))
const shots=process.env.MK_SHOTS
const errors=[]
const client={
 locale:'zh-CN',isMobile:true,hasTouch:true,reducedMotion:'reduce',
 userAgent:'Android MakabakaAndroid/1.8.1 MakabakaLocal/1.8.1',
 viewport:{width:390,height:844}
}
const watch=p=>{
 p.setDefaultTimeout(8000)
 p.on('pageerror',e=>errors.push(e.message))
}
const settled=p=>p.waitForFunction(()=>!busy&&!Phone.state().syncing&&!!Phone.state().local)
const poll=async p=>{
 await p.evaluate(()=>Phone.poll())
 await settled(p)
}
const label=p=>p.locator('.status b').innerText()
const snapshot=p=>p.evaluate(()=>{
 const {local}=Phone.state()
 return {libraryId:local.book.libraryId,revision:local.remoteRevision,head:local.head}
})
async function widths(p,name){
 for(const width of [320,390]){
  await p.setViewportSize({width,height:width===320?640:844})
  const overflow=await p.evaluate(async()=>{
   await document.fonts.ready
   await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))
   const parts='html,body,.nav,.utilities,.status,.status b,#home,#offline-banner,#grid,#panel[open],#confirm[open],#sync-box,.sync-summary'
   return [...document.querySelectorAll(parts)].filter(el=>el.clientWidth&&el.scrollWidth>el.clientWidth+1)
    .map(el=>[el.id||el.className||el.tagName,el.clientWidth,el.scrollWidth])
  })
  assert.deepEqual(overflow,[],name+' at '+width+'px')
  if(shots)await p.screenshot({path:join(shots,'access-lan-'+name+'-'+width+'.png'),animations:'disabled'})
 }
}
async function offline(p,net){
 net.down=true
 await poll(p)
 assert.equal(await p.evaluate(()=>Phone.state().online),false)
 assert.doesNotMatch(await label(p),/只读连接|可双向同步/)
 assert.equal(await p.locator('.status.ok').count(),0)
 assert(await p.locator('#offline-banner').isVisible())
 await widths(p,net.legacy?'offline-old':'offline')
 net.down=false
 await poll(p)
 assert.equal(await label(p),net.legacy?'只读连接':'可双向同步')
}

async function lan(browser,svc){
 const c=await browser.newContext({...client,extraHTTPHeaders:{'x-test-phone':'1'}})
 const net={legacy:true,down:false}
 const pairs=[]
 let uploads=0
 await c.route('**/api/**',route=>{
  if(net.down)return route.abort('internetdisconnected')
  const req=route.request(),path=new URL(req.url()).pathname
  if(path==='/api/pair'&&req.method()==='POST'){
   // Only the first handshake emulates 1.7. The actual server issues the
   // read-only token and the real 1.8.1 UI handles every subsequent action.
   const body=req.postDataJSON()
   if(net.legacy)body.clientVersion='1.7.0'
   pairs.push(body.clientVersion)
   return route.continue({postData:JSON.stringify(body)})
  }
  if(path==='/api/sync'&&req.method()==='POST')uploads++
  return route.continue()
 })
 const p=await c.newPage()
 watch(p)
 const hostBook=async()=>{
  const response=await fetch(svc.localUrl+'/api/recipes')
  assert(response.ok)
  return response.json()
 }
 const original=await hostBook()
 await p.goto(svc.localUrl)
 await p.fill('#pair [aria-label=配对码]',svc.readerCode)
 await p.tap('#pair button')
 await p.waitForSelector('.menu-dish')
 await settled(p)
 assert.equal(await label(p),'只读连接')
 assert.equal(await p.locator('.status.ok,.dish-move:visible').count(),0)
 assert.equal(await p.evaluate(()=>!!DishNotes.ready()),false)
 const before=await snapshot(p)
 assert.equal(before.libraryId,original.libraryId)
 assert.equal(before.revision,original.revision)
 await widths(p,'readonly')
 await offline(p,net)
 await p.reload()
 await p.waitForSelector('.menu-dish')
 await settled(p)
 assert.equal(await label(p),'只读连接')
 await p.locator('.dish-open').first().tap()
 assert.equal(await p.locator('#panel [data-action=dish-add],#panel [data-action=dish-delete]').count(),0)
 assert(await p.locator('#panel [data-action=sync-center]').isVisible())
 await p.tap('#panel [data-action=close]')
 const center=p.locator('#offline-banner [data-action=sync-center]')
 assert(await center.isVisible(),'只读连接应在首页指向同步中心')
 await center.tap()
 const box=p.locator('#sync-box')
 const repair=box.locator('[data-action=sync-pair]')
 assert.match(await box.innerText(),/只读连接/)
 assert.match(await box.innerText(),/配对码|网页端|电脑端/)
 assert.match(await repair.innerText(),/重新配对/)
 assert(await repair.isEnabled())
 await widths(p,'guide')
 await repair.tap()
 await widths(p,'pair-dialog')
 await p.tap('#confirm [value=no]')
 await settled(p)
 assert.equal(await label(p),'只读连接')
 assert.deepEqual(pairs,['1.7.0'])
 assert.equal(uploads,0)
 await p.tap('#panel [data-action=close]')
 await p.tap('.utilities [data-action=settings]')
 assert.match(await p.locator('#panel').innerText(),/只读连接/)
 await p.tap('#panel [data-action=sync-center]')
 assert.match(await box.innerText(),/只读连接/)
 console.log('PASS legacy LAN pairing, read-only guidance, cancel and offline recovery')

 net.legacy=false
 await repair.tap()
 await p.fill('#confirm [aria-label=配对码]',svc.readerCode)
 await p.tap('#confirm [value=yes]')
 await settled(p)
 // The 1.8.1 UI also speaks the 1.8.0 LAN pairing protocol.
 assert.equal(pairs.length,2)
 assert.match(pairs[1],/^1\.8\.[01]$/)
 assert.equal(await label(p),'可双向同步')
 assert.equal(await p.locator('.status.ok').count(),1)
 assert.match(await box.innerText(),/可双向同步/)
 assert.doesNotMatch(await box.innerText(),/只读连接/)
 assert.equal(await p.evaluate(()=>DishNotes.ready()),true)
 assert.deepEqual(await snapshot(p),before,'重配时一本菜谱的远端版本和同步基线不应改变')
 assert.equal((await hostBook()).revision,original.revision)
 assert.equal(uploads,0)
 await widths(p,'repaired')
 await p.tap('#panel [data-action=close]')
 await p.waitForSelector('#panel[open]',{state:'detached'})
 assert(await p.locator('.dish-move').first().isVisible())
 await widths(p,'writable')
 await offline(p,net)
 console.log('PASS same library and revision gain write access, offline badge and reconnect')

 // Check the capability, not just the text: one shared note must reach the PC.
 await p.locator('.dish-open').first().tap()
 await p.locator('[data-action=dish-add]').first().tap()
 const text='关火后再加葱花'
 await p.fill('#dish-note textarea',text)
 await p.tap('#dish-note button[type=submit]')
 await p.waitForFunction(()=>!busy&&screen==='detail')
 await poll(p)
 const recipe=(await hostBook()).recipes.find(r=>r.id===original.recipes[0].id)
 assert.equal(recipe.steps[0].notes.filter(n=>n.text===text).length,1)
 assert.equal(await p.evaluate(()=>Phone.state().local.pending.length),0)
 assert.equal(uploads,1)
 await c.close()
 console.log('PASS newly paired phone publishes a step annotation to the shared book')
}

async function solo(browser){
 const c=await browser.newContext(client)
 await c.route('**/*',route=>{
  const url=new URL(route.request().url())
  if(url.origin!==app||url.pathname.startsWith('/api/')){
   errors.push('Unexpected solo request '+url.pathname)
   return route.abort()
  }
  const path=join(assets,url.pathname==='/'?'index.html':url.pathname.slice(1))
  return route.fulfill({path,...(path.endsWith('.mjs')?{contentType:'application/javascript'}:{})})
 })
 const p=await c.newPage()
 watch(p)
 await p.goto(app+'/?mode=solo')
 await p.waitForSelector('#home:not([hidden])')
 await settled(p)
 assert.equal(await p.evaluate(()=>Modes.solo),true)
 assert.equal(await label(p),'单机模式')
 await widths(p,'solo')
 await c.close()
 console.log('PASS standalone phone displays local mode without any sync request')
}

if(shots)await mkdir(shots,{recursive:true})
const svc=await startServer({memory:true})
svc.server.prependListener('request',req=>{
 if(req.headers['x-test-phone'])Object.defineProperty(req.socket,'remoteAddress',{value:'192.168.0.32',configurable:true})
})
let browser
try{
 browser=await chromium.launch({headless:true,executablePath:process.env.MK_CHROME||'C:/Program Files/Google/Chrome/Application/chrome.exe'})
 await lan(browser,svc)
 await solo(browser)
 assert.deepEqual(errors,[])
}finally{
 await browser?.close()
 svc.server.closeAllConnections()
 svc.server.close()
}
