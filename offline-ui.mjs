import {strict as assert} from 'node:assert'
import {chromium} from 'playwright-core'
import {startServer} from './app/server.mjs'
import {extname} from 'node:path'

const {server,localUrl,code}=await startServer({memory:true})
server.prependListener('request',req=>{
 if(req.headers['x-test-remote'])Object.defineProperty(req.socket,'remoteAddress',{value:'192.168.0.12',configurable:true})
})
const browser=await chromium.launch({executablePath:process.env.MK_CHROME||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true})
const errors=[]
const ua='Mozilla/5.0 Android MakabakaAndroid/1.3'
let p
const mobile=async(off=false)=>{
 p=await browser.newPage({viewport:{width:390,height:844},userAgent:ua+(off?' MakabakaOffline/1.3':''),isMobile:true,hasTouch:true,deviceScaleFactor:1,reducedMotion:'reduce',extraHTTPHeaders:{'x-test-remote':'yes'}})
 p.setDefaultTimeout(4000)
 p.on('pageerror',e=>errors.push(e.message))
}
const act=async key=>p.locator('[data-action="'+key+'"]').first().tap()
const wait=async sel=>p.locator(sel).first().waitFor()
const hidden=async sel=>p.locator(sel).first().waitFor({state:'hidden'})
const close=async()=>{await act('close');await p.waitForTimeout(130)}
const answer=async text=>p.evaluate(text=>window.reply(text),text)
const native=async offline=>p.evaluate(offline=>{
 const ports=new MessageChannel()
 window.requests=[]
 window.reply=(data={})=>ports.port1.postMessage(JSON.stringify({type:'offlineState',offline,status:'empty',available:false,...data}))
 ports.port1.onmessage=e=>{
  const packet=JSON.parse(e.data)
  requests.push(packet)
  if(packet.type==='offlineInfo')reply(offline?{available:true,status:'ready',savedAt:Date.now()}:{})
 }
 window.postMessage('makabaka:template-port','*',[ports.port2])
},offline)
const receive=async(type,n=1)=>p.waitForFunction(({type,n})=>window.requests.filter(r=>r.type===type).length>=n,{type,n})
const post=async obj=>{
 const snapshot=await(await fetch(localUrl+'/api/recipes')).json()
 const res=await fetch(localUrl+'/api/catalog',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({revision:snapshot.revision,...obj})})
 assert.equal(res.status,200)
 return res.json()
}
try{
 await mobile()
 await p.goto(localUrl)
 await wait('#pair')
 await native(false)
 await receive('offlineInfo')
 await p.fill('#pair input',code)
 await p.tap('#pair button')
 await wait('.tile');await receive('syncOffline')
 const [first]=await p.evaluate(()=>requests.filter(r=>r.type==='syncOffline'))
 assert.equal(first.revision,await p.evaluate(()=>revision))
 await answer({status:'ready',revision:first.revision,available:true,savedAt:Date.now()})
 await act('settings')
 await wait('#off-card [data-action=off-open]')
 await p.screenshot({path:'art/off-online.png'})
 await p.uncheck('#off-auto')
 const updated=await post({action:'saveRecord',recipeId:'example-pork',date:'2026-01-03',rating:4,note:'第二次炖得很好'})
 await p.evaluate(()=>synchronize(true))
 await p.waitForTimeout(650)
 assert.equal(await p.evaluate(()=>requests.filter(x=>x.type==='syncOffline').length),1)
 await p.check('#off-auto')
 await receive('syncOffline',2)
 await answer({status:'error',available:true,revision:first.revision,savedAt:Date.now(),message:'离线更新失败，原有副本保留。'})
 await wait('#off-card .off-warn');await act('off-open');await receive('openOffline')
 await act('off-sync');await receive('syncOffline',3)
 await answer({status:'ready',available:true,revision:updated.revision,savedAt:Date.now()})
 await act('off-clear')
 await p.tap('#confirm [value=yes]');await receive('clearOffline')
 await answer({status:'cleared'})
 await hidden('#off-card [data-action=off-open]')
 assert.equal(await p.isChecked('#off-auto'),false)
 await p.check('#off-auto');await receive('syncOffline',4)
 await answer({status:'ready',available:true,revision:updated.revision,savedAt:Date.now()})
 const bearer=await p.evaluate(()=>localStorage.getItem('mkbk-pair'))
 const response=await fetch(localUrl+'/api/offline',{headers:{'x-test-remote':'yes',Authorization:'Bearer '+bearer}})
 assert.equal(response.status,200)
 const zip=Buffer.from(await response.arrayBuffer())
 assert.equal(zip.includes(bearer),false)
 await act('unpair');await p.tap('#confirm [value=yes]');await receive('unpaired');await wait('#pair')
 await p.close()
 server.closeAllConnections();server.close()
 console.log('PASS paired Android web port, update controls, failure retains snapshot, retry and explicit clear, unpair')
 const files=new Map()
 for(let i=0;zip.readUInt32LE(i)===0x04034b50;){
  const size=zip.readUInt32LE(i+18),length=zip.readUInt16LE(i+26)
  const name=zip.toString('utf8',i+30,i+30+length)
  i+=30+length+zip.readUInt16LE(i+28)
  files.set('/'+name,zip.subarray(i,i+size));i+=size
 }
 const snapshot=JSON.parse(files.get('/api/recipes'))
 assert.equal(snapshot.promptSettings,undefined)
 assert.equal(snapshot.recipes.find(r=>r.id==='example-pork').records[0].rating,4)
 const mime={'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.webp':'image/webp','.svg':'image/svg+xml'}
 const unexpected=[]
 await mobile(true)
 await p.route('**/*',route=>{
  const url=new URL(route.request().url())
  const name=url.pathname==='/'?'/index.html':url.pathname
  if(url.hostname!=='offline.makabaka.invalid'||!files.has(name)||route.request().method()!=='GET'){
   unexpected.push(name);return route.abort()
  }
  return route.fulfill({status:200,contentType:mime[extname(name)]||'application/json',body:files.get(name)})
 })
 await p.goto('https://offline.makabaka.invalid/')
 await wait('.tile');await native(true);await receive('offlineInfo')
 await wait('#offline-banner')
 for(const sel of ['[data-action=new]','[data-action=import]','[data-action=tips]','.card-menu','.manage-start','.edit-groups'])await hidden(sel)
 await p.screenshot({path:'art/off-list.png'})
 await act('favorites');assert.equal(await p.locator('.tile').count(),3)
 await act('home')
 await p.fill('#query','第二次炖得很好')
 assert.equal(await p.locator('.tile').count(),1)
 await p.locator('.tile').first().dispatchEvent('contextmenu')
 await hidden('#panel')
 await act('detail');await hidden('[data-action=edit]');await hidden('[data-action=rec-new]')
 await act('rec-list');await wait('.rec-text')
 await hidden('[data-action=rec-delete]');await act('rec-back')
 await act('cook');await wait('.ck-recipe');await receive('keepAwake')
 await p.tap('[data-cook=jump]')
 await p.locator('[data-cook=go]').last().tap()
 await p.tap('[data-cook=next]')
 await hidden('[data-cook=record]')
 await receive('keepAwake',2)
 await p.reload();await wait('.tile');await native(true)
 await act('settings');await p.tap('#panel [data-action=off-reconnect]')
 await receive('reconnect')
 assert.deepEqual(errors,[])
 assert.deepEqual(unexpected,[])
 console.log('PASS clean page with server stopped, intercepted local archive only, cold start, read-only list, records, search, cook, wake, reload and reconnect')
} catch(e){
 console.error(errors)
 if(p&&!p.isClosed()){console.error(await p.locator('body').innerText());await p.screenshot({path:'art/off-failed.png'})}
 throw e
}finally{await browser.close();server.closeAllConnections();server.close()}
