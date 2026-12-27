import {strict as assert} from 'node:assert'
import {readFileSync} from 'node:fs'
import {join,extname} from 'node:path'
import {chromium} from 'playwright-core'
import {startServer} from './app/server.mjs'
import {openLibrary} from './app/library.mjs'

// Simulate two Windows logins with the same in-memory library and trusted devices.
// Static files always come from the extracted APK if MK_WEB is set.
const root=process.env.MK_WEB||'app/web'
const mime={'.js':'application/javascript','.mjs':'application/javascript','.html':'text/html','.css':'text/css','.webp':'image/webp','.svg':'image/svg+xml'}
let saved,devices,service,port=0
const store={
 async open(examples){
  if(!saved)saved={...openLibrary(await examples(),true),syncHistory:[crypto.randomUUID()]}
  return {catalog:structuredClone(saved),devices:structuredClone(devices),
   config:{llm:{mode:'gemini',endpoint:'',model:'',apiKey:''},agent:{type:'http',endpoint:'',apiKey:'',allowMobile:false}}}
 },
 saveRecipes:async next=>{saved=structuredClone(next)},
 saveDevices:async next=>{devices=structuredClone(next)}
}
async function start(){
 service=await startServer({store,memory:true,port})
 port=service.server.address().port
 service.server.prependListener('request',req=>{
  if(req.headers['x-test-phone'])Object.defineProperty(req.socket,'remoteAddress',{value:'192.168.0.17',configurable:true})
 })
}
async function stop(){
 const server=service.server
 service=null
 await new Promise(r=>{server.close(r);server.closeAllConnections()})
}
const browser=await chromium.launch({executablePath:process.env.MK_CHROME||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true})
const errors=[]
try{
 await start()
 const url=service.localUrl
 const context=await browser.newContext({userAgent:'Android MakabakaAndroid/1.5 MakabakaLocal/1.5',isMobile:true,hasTouch:true,extraHTTPHeaders:{'x-test-phone':'yes'}})
 context.setDefaultTimeout(7000)
 context.on('page',p=>p.on('pageerror',e=>errors.push(e.message)))
 await context.route('**/*',route=>{
  const path=new URL(route.request().url())
  if(path.origin!==url)return route.abort()
  if(path.pathname.startsWith('/api/'))return service?route.continue():route.abort()
  const name=path.pathname==='/'?'index.html':path.pathname.slice(1)
  if(!mime[extname(name)]||name.includes('..'))return route.fulfill({status:404,body:''})
  return route.fulfill({contentType:mime[extname(name)],body:readFileSync(join(root,name))})
 })
 let page=await context.newPage()
 await page.goto(url)
 await page.fill('#pair input[aria-label=配对码]',service.code)
 await page.click('#pair button')
 await page.waitForFunction(()=>Phone.state().auth&&Phone.state().local?.last&&!Phone.state().syncing)
 assert.equal(devices.length,1)
 await page.close()
 await stop()
 page=await context.newPage()
 await page.goto(url)
 await page.waitForSelector('.tile')
 await page.evaluate(async()=>catalog('saveRecord',{recipeId:'example-pork',step:0,date:'2026-12-26',rating:5,note:'手机关屏前写下的心得'}))
 await page.close()
 const run=async expected=>{
  assert.equal(context.pages().length,0)
  const job=await context.newPage()
  await job.goto(url+'/background.html')
  const result=await job.evaluate(()=>new Promise((resolve,reject)=>{
   const channel=new MessageChannel()
   setTimeout(()=>reject(Error('no task response')),6500)
   channel.port1.onmessage=e=>resolve(JSON.parse(e.data))
   window.postMessage('makabaka:background-port','*',[channel.port2])
  }))
  await job.close()
  assert.deepEqual(result,{type:'bgResult',status:expected})
 }
 await run('retry')
 await start()
 assert.equal(service.localUrl,url)
 await run('synced')
 const data=await (await fetch(url+'/api/recipes')).json()
 const recipe=data.recipes.find(x=>x.id==='example-pork')
 assert.equal(recipe.records.length,1)
 assert.equal(recipe.records[0].note,'手机关屏前写下的心得')
 await stop();await start()
 await run('idle')
 assert.equal((await (await fetch(url+'/api/recipes')).json()).recipes.find(r=>r.id===recipe.id).records.length,1)
 assert.deepEqual(errors,[])
 console.log('PASS 电脑服务真正重启两次（内存存储），无前台页面也能推送离线记录，沿用长期配对，无改动时不重复通知')
}finally{if(service)await stop();await browser.close()}
