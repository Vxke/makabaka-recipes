import {strict as assert} from 'node:assert'
import {chromium} from 'playwright-core'
import {startServer} from './app/server.mjs'
import {mkdirSync} from 'node:fs'
mkdirSync('art',{recursive:true})
const browser=await chromium.launch({executablePath:process.env.MK_CHROME||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true})
const errors=[],events=[]
let login=false,layoutIP='192.168.1.32'
// No access to a Windows Startup directory. The adapter lives only in this process.
const startupAdapter=async(action,port)=>{
 events.push(action)
 if(action==='enable')login=true
 if(action==='disable')login=false
 return login?'on:'+port:'off'
}
const {server,localUrl,code}=await startServer({memory:true,startupAdapter,interfaces:()=>({home:[{family:'IPv4',address:layoutIP,internal:false}]})})
server.prependListener('request',req=>{
 if(req.headers['x-test-remote'])Object.defineProperty(req.socket,'remoteAddress',{value:'192.168.1.35',configurable:true})
})
let p
const watch=page=>{
 page.on('pageerror',e=>{errors.push(e.message);console.log(e.message)})
 page.setDefaultTimeout(5500)
}
const act=a=>p.locator('[data-action="'+a+'"]').first().click()
const wait=s=>p.locator(s).first().waitFor()
const close=async()=>{await act('close');await p.waitForTimeout(160)}
const yes=()=>p.click('#confirm [value=yes]')
const state=(key,on)=>wait('[data-action="auto-'+key+'"][aria-checked="'+on+'"]:enabled')
const idle=()=>p.waitForFunction(()=>!busy&&!Phone.state().syncing)
const shot=async name=>{
 await p.waitForTimeout(180)
 const overflow=await p.evaluate(()=>[...document.querySelectorAll('body, #panel[open], .content, .auto-summary, .auto-row, .auto-permission, #pc-login')].filter(x=>x.scrollWidth>x.clientWidth+1).map(x=>x.id||x.className||x.nodeName))
 assert.deepEqual(overflow,[])
 await p.screenshot({path:'art/auto-'+name+'.png'})
}
try{
 p=await browser.newPage({viewport:{width:1120,height:890},reducedMotion:'reduce'})
 watch(p)
 // Show the normal devices panel with synthetic LAN data and pairing code only.
 await p.route('**/api/status',async route=>{
  const response=await route.fetch()
  const data=await response.json()
  await route.fulfill({response,json:{...data,memory:false,code:'12345678'}})
 })
 await p.goto(localUrl)
 await wait('.tile');await act('connection');await state('login',false)
 await act('auto-login');await p.click('#confirm [value=no]');await idle()
 assert.equal(login,false)
 await act('auto-login');await yes();await state('login',true);await idle()
 assert.equal(login,true)
 await close();await act('connection');await state('login',true)
 await shot('pc')
 layoutIP='192.168.1.41'
 await p.evaluate(()=>synchronize())
 assert.ok((await p.locator('#pc-addresses').innerText()).includes(layoutIP))
 await act('auto-login');await yes();await state('login',false);await idle()
 assert.deepEqual(events.filter(x=>x!=='read'),['enable','disable'])
 console.log('PASS 电脑自启动 UI 的取消、开启、重开后读取、关闭及网卡变动更新（内存替身）')
 await p.close()
 p=await browser.newPage({viewport:{width:390,height:875},deviceScaleFactor:1.5,hasTouch:true,isMobile:true,userAgent:'Android MakabakaAndroid/1.5 MakabakaLocal/1.5',extraHTTPHeaders:{'x-test-remote':'yes'},reducedMotion:'reduce'})
 watch(p);await p.goto(localUrl)
 await wait('#pair')
 await p.evaluate(()=>{
  const ports=new MessageChannel()
  const info={type:'bgState',enabled:true,scheduled:false,permission:false,notifyConflict:true,notifySuccess:false,lastAt:0,lastStatus:''}
  window.seen=[]
  window.sendState=extra=>ports.port1.postMessage(JSON.stringify({...info,...extra}))
  ports.port1.onmessage=e=>{
   const cmd=JSON.parse(e.data)
   seen.push(cmd)
   if(cmd.type==='bgConnected')info.scheduled=info.enabled
   if(cmd.type==='bgConfigure'){
    for(const key of ['enabled','notifySuccess','notifyConflict'])info[key]=cmd[key]
    if(cmd.requestPermission)info.permission=true
    info.scheduled=info.enabled
   }
   if(cmd.type==='bgUnpair')info.scheduled=false
   if(['bgConnected','bgConfigure','bgInfo','bgUnpair'].includes(cmd.type))window.sendState()
  }
  window.sampleSync=()=>{
   info.lastAt=Date.now()
   info.lastStatus='synced'
   window.sendState()
  }
  window.postMessage('makabaka:template-port','*',[ports.port2])
 })
 await p.fill('#pair [aria-label=配对码]',code);await p.click('#pair button')
 await wait('.tile');await idle()
 await p.waitForFunction(()=>seen.some(x=>x.type==='bgConnected'))
 await act('sync-center');await wait('#auto-state')
 assert.equal(await p.locator('#auto-state').innerText(),'已开启')
 await act('auto-settings');await state('enabled',true);await state('notifyConflict',true);await state('notifySuccess',false)
 await act('auto-permission');await p.locator('.auto-permission').waitFor({state:'hidden'})
 await p.evaluate(()=>sampleSync())
 await shot('mobile')
 await act('auto-enabled');await state('enabled',false)
 assert.ok(await p.isDisabled('[data-action=auto-notifyConflict]'))
 await act('auto-enabled');await state('enabled',true)
 await act('auto-notifySuccess');await state('notifySuccess',true)
 await act('auto-notifyConflict');await state('notifyConflict',false)
 await p.setViewportSize({width:320,height:675});await shot('small')
 await close();await p.evaluate(()=>sendState({openCenter:true}));await wait('#sync-box')
 await close();await act('new');await p.fill('[name=title]','这份草稿不要丢')
 await p.evaluate(()=>sendState({openCenter:true}))
 await p.waitForTimeout(120)
 assert.equal(await p.inputValue('[name=title]'),'这份草稿不要丢')
 await act('close');await yes();await p.waitForTimeout(180)
 await act('heart');await idle()
 await p.waitForFunction(()=>seen.some(x=>x.type==='bgPending'))
 await p.waitForFunction(()=>seen.filter(x=>x.type==='bgConnected'&&!x.pending).length>1)
 await act('settings');await act('sync-unpair');await yes()
 await p.waitForFunction(()=>seen.some(x=>x.type==='bgUnpair'))
 assert.equal(await p.evaluate(()=>localStorage.getItem('mkbk-target-v15')),null)
 assert.equal(errors.length,0)
 console.log('PASS 安卓模拟通道，注册、偏好开关、通知授权、通知跳转、草稿保护、保存/断开指令、320px')
} catch(e){
 console.log((await p.locator('body').innerText()).slice(-540))
 await p.screenshot({path:'art/auto-error.png'})
 throw e
}finally{await browser.close();server.closeAllConnections();server.close()}
