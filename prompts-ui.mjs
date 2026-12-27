// Run with node prompts-ui.mjs. All mutations are in memory and responses are fixtures.
import assert from 'node:assert/strict'
import {chromium} from 'playwright-core'
import {readFileSync} from 'node:fs'
import {startServer} from './app/server.mjs'
import {DEFAULT_BODY,PROTECTED_RULES} from './app/prompts.mjs'
const {server,localUrl,code}=await startServer({memory:true,examples:[]})
server.prependListener('request',req=>{
 if(req.headers['x-test-phone'])Object.defineProperty(req.socket,'remoteAddress',{value:'192.168.1.12',configurable:true})
})
const browser=await chromium.launch({executablePath:process.env.MK_CHROME||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true})
const errors=[]
let p
async function go(width,phone=false,apk=false){
 const page=await browser.newPage({viewport:{width,height:width>500?945:834},isMobile:phone,hasTouch:phone,reducedMotion:'reduce',
  extraHTTPHeaders:phone?{'x-test-phone':'yes'}:{},...(apk?{userAgent:'Android MakabakaAndroid/1.2'}:{})})
 page.setDefaultTimeout(3800)
 page.on('pageerror',e=>errors.push(e))
 await page.goto(localUrl)
 if(phone){await page.fill('#pair input',code);await page.click('#pair button')}
 await page.waitForSelector('#home:not([hidden])')
 return page
}
const snapshot=async()=>await(await fetch(localUrl+'/api/recipes')).json()
const current=async()=>{const x=(await snapshot()).promptSettings;return x.templates.find(t=>t.id===x.activeId)}
const tap=sel=>p.locator(sel).first().click()
const act=a=>tap('[data-action="'+a+'"]')
const yes=()=>tap('#confirm [value=yes]')
const get=sel=>p.locator(sel).first().inputValue()
const wait=sel=>p.waitForSelector(sel)
const close=async()=>{await act('close');await p.waitForSelector('#panel',{state:'hidden'});await p.waitForTimeout(100)}
const fits=async()=>assert.ok(await p.evaluate(()=>['#panel','#panel .content','#panel .footer','body'].every(s=>{const el=document.querySelector(s);return !el||el.scrollWidth<=el.clientWidth+2})))
async function snap(name){await p.waitForTimeout(120);await p.screenshot({path:'art/pr-'+name+'.png'});await fits()}
const settings=async()=>{await act('settings');await act('pt-open');await wait('#pt-body')}
const sync=async()=>p.evaluate(()=>synchronize(true))
const url='https://video.example/watch/01'
const example={title:'蒜蓉西兰花',category:'家常菜',minutes:12,servings:2,difficulty:'简单',ingredients:[
 {name:'西兰花',amount:'1 颗'},{name:'蒜',amount:'3 瓣'},{name:'食用油',amount:'适量'},{name:'盐',amount:'少许'}],
 steps:[{text:'西兰花切成大小相近的小朵，洗净沥干。蒜切成末。',notes:[]},
 {text:'锅里放油，小火炒香蒜末。',notes:[
 {title:'小火慢炒',source:'video',text:'作者提醒，蒜末刚刚泛黄就可以下菜，炒得太久容易发苦。'},
 {title:'把蒜末拨散',source:'model',text:'蒜末下锅后用锅铲轻轻拨开，让细小的蒜粒受热更均匀。'}]},
 {text:'倒入西兰花炒熟，加少许盐调味后出锅。',notes:[]}]}
try{
 const desk=p=await go(1280)
 await settings()
 assert.equal(await get('#pt-body'),DEFAULT_BODY)
 await snap('desktop')
 await act('pt-full');await p.fill('#pt-body','讲清楚火候。')
 await p.keyboard.press('Escape');await wait('#pt-save')
 assert.equal(await get('#pt-body'),'讲清楚火候。')
 await act('pt-preview');assert.ok((await get('#pt-preview textarea')).includes(PROTECTED_RULES))
 await act('pt-back');await tap('#pt-save');await wait('#pt-notice')
 assert.equal((await current()).body,'讲清楚火候。')
 await act('pt-restore');await yes();await p.waitForFunction(()=>document.getElementById('pt-body').value.startsWith('你是一名'))
 assert.equal((await current()).body,DEFAULT_BODY)
 console.log('PASS desktop edit, full screen, preview, persistent selection, restore')
 const mob=p=await go(390,true)
 await settings();await snap('mobile')
 assert.equal(await p.locator('#settings').count(),0)
 await p.fill('#pt-body','只讲原视频给出的蒸制要点。')
 await act('pt-clone');await p.fill('#confirm input','清蒸');await yes();await wait('#pt-name')
 const item=await current()
 assert.equal(item.name,'清蒸')
 for(const ext of ['txt','md']){
  const waitFor=p.waitForEvent('download')
  await act('pt-'+ext)
  const dl=await waitFor
  assert.ok(dl.suggestedFilename().endsWith('.'+ext))
  assert.equal(readFileSync(await dl.path(),'utf8'),item.body)
 }
 const upload=(name,value)=>p.locator('#pt-file').setInputFiles({name,mimeType:'text/plain',buffer:Buffer.from(value)})
 await upload('too-big.txt','a'.repeat(12001))
 await wait('#pt-editor .error:not([hidden])')
 assert.equal(await get('#pt-body'),item.body)
 await upload('烘焙.md','\uFEFF烘焙用量和温度逐条列出。\r\n不要补写温度。')
 await p.waitForFunction(()=>document.getElementById('pt-name').value==='烘焙')
 assert.equal(await get('#pt-body'),'烘焙用量和温度逐条列出。\n不要补写温度。')
 await tap('#pt-save');await p.waitForFunction(()=>!dirty)
 assert.equal((await current()).name,'烘焙')
 await p.selectOption('#pt-templates',item.id);await p.waitForFunction(()=>document.getElementById('pt-name').value==='清蒸')
 await tap('#pt-save')
 await p.waitForFunction(()=>document.getElementById('pt-notice').textContent.includes('已保存'))
 assert.equal((await current()).id,item.id)
 console.log('PASS authorized phone clone, UTF-8 TXT/MD export, validated import and change active template')
 p=desk;await sync()
 assert.equal(await get('#pt-body'),item.body)
 await p.fill('#pt-body','电脑修改版本')
 p=mob;await p.fill('#pt-body','手机修改版本');await tap('#pt-save');await p.waitForFunction(()=>!dirty)
 p=desk;await sync()
 assert.equal(await get('#pt-body'),'电脑修改版本')
 await tap('#pt-save');await wait('#confirm[open]')
 assert.equal((await current()).body,'手机修改版本')
 await yes();await p.waitForFunction(()=>!dirty)
 assert.equal((await current()).body,'电脑修改版本')
 await act('pt-delete');await yes();await p.waitForFunction(()=>!document.getElementById('pt-name'))
 assert.equal((await current()).id,'default')
 await close()
 await act('connection')
 const dlWait=p.waitForEvent('download');await act('backup')
 const saved=JSON.parse(readFileSync(await(await dlWait).path(),'utf8'))
 assert.deepEqual(saved.promptSettings,(await snapshot()).promptSettings)
 assert.ok(!saved.protectedRules&&!saved.defaultPrompt)
 console.log('PASS cross-device conflict prevents overwrite, save new copy, remove and back up templates')
 p=mob;await sync();await close()
 await act('import');await tap('[data-to=manual]')
 await p.fill('[name=url]',url);await p.fill('[name=transcript]','蒜末刚泛黄就放西兰花，久了发苦。')
 await tap('.pt-box summary');await p.fill('[name=extra]','重点讲清楚什么时候放蒜。')
 await snap('import')
 await act('pt-open');await tap('#pt-save');await wait('#import')
 assert.equal(await get('[name=url]'),url)
 await act('pt-preview')
 const preview=await get('#pt-preview textarea')
 assert.ok(preview.includes('重点讲清楚')&&preview.includes(PROTECTED_RULES))
 await snap('preview')
 await act('pt-back');await act('prompt')
 await p.waitForFunction(()=>document.getElementById('promptText').value.length>100)
 assert.equal(await get('#promptText'),preview)
 assert.ok(!JSON.stringify(await snapshot()).includes('重点讲清楚'))
 await p.fill('[name=result]',JSON.stringify(example));await tap('#parse')
 await wait('#editor .tp-part[data-source=video]');await wait('#editor .tp-part[data-source=model]')
 const rowIds=await p.locator('.step-edit:nth-child(2) .tp-part').evaluateAll(nodes=>nodes.map(n=>n.dataset.rowId))
 assert.equal(new Set(rowIds).size,2)
 assert.ok(rowIds.every(Boolean))
 assert.equal((await snapshot()).recipes.length,0)
 await tap('#editor .primary')
 await wait('.tp-detail[data-source=model]')
 await snap('detail')
 assert.deepEqual((await snapshot()).recipes[0].steps[1].notes,example.steps[1].notes.map((n,i)=>({...n,rowId:rowIds[i]})))
 await p.reload();await act('detail');await wait('.tp-detail[data-source=video]')
 await close();await act('import')
 assert.equal(await get('[name=extra]'),'')
 console.log('PASS preview equals actual task, extra never persists, imported notes retain both labels after reload')
 const apk=p=await go(320,true,true)
 await settings();await snap('320')
 await p.evaluate(()=>{
  const channel=new MessageChannel()
  channel.port1.onmessage=e=>{window.packet=JSON.parse(e.data);channel.port1.postMessage(JSON.stringify({type:'saveTemplateResult',status:'saved',message:'已导出'}))}
  window.postMessage('makabaka:template-port','*',[channel.port2])
 })
 await act('pt-md');await p.waitForFunction(()=>window.packet&&document.getElementById('pt-notice').textContent==='已导出')
 assert.deepEqual(await apk.evaluate(()=>window.packet),{type:'saveTemplate',format:'md',text:DEFAULT_BODY})
 await act('pt-full');await snap('full320');await act('pt-back')
 assert.deepEqual(errors,[])
 console.log('PASS narrow layout and simulated native document port')
} catch(e){
 console.error('Page errors',errors);console.error(await p?.locator('#panel').innerText().catch(()=>''));await p?.screenshot({path:'art/pr-failed.png'});throw e
} finally {await browser.close();server.closeAllConnections();server.close()}
