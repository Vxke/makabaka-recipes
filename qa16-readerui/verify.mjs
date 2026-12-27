import assert from 'node:assert/strict'
import {chromium} from 'playwright-core'
import {startServer} from '../app/server.mjs'
import {fileURLToPath} from 'node:url'
const file=s=>fileURLToPath(new URL(s,import.meta.url))
const s=await startServer({memory:true})
s.server.prependListener('request',req=>{if(req.headers['x-guest'])Object.defineProperty(req.socket,'remoteAddress',{value:'192.168.1.19',configurable:true})})
const pc=async(path='recipes',data=null,method=data?'POST':'GET')=>{
 const r=await fetch(s.localUrl+'/api/'+path,{method,body:data?JSON.stringify(data):undefined,headers:{'Content-Type':'application/json'}})
 const value=await r.json()
 assert.ok(r.ok,value.error)
 return value
}
const cat=async(action,data)=>pc('catalog',{action,...data,revision:(await pc()).revision})
const browser=await chromium.launch({headless:true,executablePath:process.env.MK_CHROME||'C:/Program Files/Google/Chrome/Application/chrome.exe'})
const target='example-pork'
const errors=[]
const fit=async p=>{
 const over=await p.evaluate(()=>[document.body,...document.querySelectorAll('#panel[open],.reader-note,.reader-note-head,.reader-entry,.reader-open,.rec-summary,.rec-tools,.reader-codes .row,.nav,.reader nav,#reader-note,.reader-tools,.reader-archive')].filter(el=>el.scrollWidth>el.clientWidth+2).map(el=>[el.className||el.id||el.tagName,el.scrollWidth,el.clientWidth]))
 assert.deepEqual(over,[])
}
const log=(tag,...s)=>console.log('PASS',tag,...s)
const shot=async(p,name)=>{await p.waitForTimeout(180);await fit(p);await p.screenshot({path:file(name+'.png')})}
const newPage=async(width,phone=true,guest=true)=>{
 const p=await browser.newPage({viewport:{width,height:width>800?960:842},isMobile:phone,hasTouch:phone,...(guest?{extraHTTPHeaders:{'x-guest':'1'}}:{}),...(phone?{userAgent:'Android MakabakaAndroid/1.6.0 MakabakaLocal/1.6.0'}:{}),locale:'zh-CN',deviceScaleFactor:1,reducedMotion:'reduce'})
 p.setDefaultTimeout(4200)
 p.on('pageerror',e=>{errors.push(e.message);console.log('pageerror',e.message)})
 return p
}
const enter=async(p,code=s.readerCode)=>{
 await p.goto(s.localUrl);await p.fill('#pair [aria-label=配对码]',code)
 await p.click('#pair button')
 await p.waitForSelector('.tile')
 await p.waitForFunction(()=>!busy&&!Phone.state().syncing)
}
const helper=p=>({
 act:a=>p.locator('[data-action="'+a+'"]:visible').first().click(),
 yes:()=>p.click('#confirm [value=yes]'),
 open:()=>p.click('.tile[data-id="'+target+'"]'),
 poll:async()=>{await p.evaluate(()=>Phone.poll());await p.waitForFunction(()=>!busy&&!Phone.state().syncing)},
 wait:async name=>p.waitForFunction(s=>screen===s&&!busy,name)
})
const adminCodes=async()=>{
 const p=await newPage(960,false,false)
 await p.route('**/api/status',async r=>{const response=await r.fetch(),status=await response.json();await r.fulfill({response,json:{...status,memory:false,urls:['http://192.168.1.50:3789']}})})
 await p.goto(s.localUrl);await p.waitForSelector('.tile')
 await helper(p).act('connection')
 await p.waitForSelector('#pc-reader-code')
 assert.equal(await p.textContent('#pc-pair-code'),s.code)
 assert.equal(await p.textContent('#pc-reader-code'),s.readerCode)
 for(const width of [960,320]){
  await p.setViewportSize({width,height:920})
  await p.locator('#pc-reader-code').scrollIntoViewIfNeeded()
  await shot(p,'admin-codes-'+width)
 }
 await p.close()
 log('Admin shows separate role codes on computer and 320px')
}
const guestTest=async(width,phone,extended=false)=>{
 const p=await newPage(width,phone)
 const {act,open,yes,wait,poll}=helper(p)
 let offline=false
 const posts=[]
 await p.route('**/api/**',r=>{
  const req=r.request(),path=new URL(req.url()).pathname
  if(req.method()!=='GET')posts.push(path)
  if(offline)return r.abort('internetdisconnected')
  return r.continue()
 })
 try{
  const start=await pc()
  await enter(p)
  assert.ok(await p.evaluate(()=>Phone.isReader()))
  assert.equal(await p.locator('[data-action=categories]:visible,[data-action=new]:visible,[data-action=multi]:visible,[data-action=import]:visible,[data-action=tips]:visible,.card-menu:visible').count(),0)
  await shot(p,'reader-home-'+width)
  const tile=p.locator('.tile[data-id="'+target+'"]')
  await tile.dispatchEvent('contextmenu')
  assert.equal(await p.locator('dialog[open]').count(),0)
  if(phone){
   const xy=await tile.boundingBox()
   const c=await p.context().newCDPSession(p)
   await c.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:xy.x+25,y:xy.y+35}]})
   await p.waitForTimeout(550)
   assert.equal(await p.locator('.lifting').count(),0)
   await c.send('Input.dispatchTouchEvent',{type:'touchCancel',touchPoints:[]})
  }
  await p.click('.card[data-key="'+target+'"] .heart')
  await p.waitForSelector('.card[data-key="'+target+'"] .heart.liked')
  await act('favorites');assert.equal(await p.locator('.tile').count(),1)
  await open();await wait('detail')
  assert.equal(await p.locator('[data-action=edit],[data-action=remove]').count(),0)
  await act('reader-add');await wait('reader-note')
  await p.fill('#reader-note textarea','下次只用半勺糖，收汁后再尝味道。')
  await shot(p,'note-edit-'+width)
  await p.click('#reader-note button.primary')
  await wait('detail')
  assert.ok(await p.locator('.reader-note').first().isVisible())
  await shot(p,'note-added-'+width)
  await act('reader-edit');await p.fill('#reader-note textarea','上次太甜，下次只放半勺糖。')
  await p.click('#reader-note button.primary');await wait('detail')
  await act('cook');await wait('cook')
  assert.match(await p.innerText('.ck-recipe'),/半勺糖/)
  await p.locator('.ck-recipe .reader-note').first().scrollIntoViewIfNeeded()
  await shot(p,'cook-reader-'+width)
  await act('close');await wait('detail')
  await act('rec-new');await wait('record-edit')
  await p.fill('#rec-form textarea','第一次试做，口味偏甜。')
  await p.click('.rec-rate label:nth-child(4)')
  await p.setInputFiles('#rec-file',file('../app/web/images/pork.webp'))
  await p.waitForSelector('#rec-preview img');await p.waitForFunction(()=>!busy)
  await p.click('#rec-form button.primary');await wait('records')
  await shot(p,'records-'+width)
  await act('rec-target');await wait('record-target')
  await p.check('#rec-target [name=dest][value="2"]');await p.click('#rec-target button.primary');await wait('detail')
  assert.equal(await p.locator('.reader-note').count(),2)
  assert.match(await p.locator('.detail .step').nth(1).locator('.reader-note.rec-recent').innerText(),/第一次试做/)
  await act('close');await wait('')
  await p.fill('#query','半勺糖')
  assert.equal(await p.locator('.tile').count(),1)
  await act('reader-journal');await wait('reader-journal')
  await shot(p,'journal-'+width)
  await act('reader-history');await wait('records')
  await act('rec-back');await wait('reader-journal')
  await act('close');await wait('')
  await act('settings');await wait('settings')
  assert.equal(await p.locator('[data-action="sync-trash"],[data-action="backup"],[data-action="sync-devices"],[data-action^=pt-]').count(),0)
  await shot(p,'reader-settings-'+width)
  await act('close');await wait('')
  offline=true
  await p.reload();await p.waitForSelector('.tile')
  await open();await wait('detail')
  assert.equal(await p.locator('.reader-note').count(),2)
  assert.equal(await p.locator('.detail .liked').count(),1)
  await act('rec-list');await wait('records')
  await p.locator('.rec-shot img').evaluate(img=>img.decode())
  await act('rec-back');await wait('detail')
  await act('reader-add');await wait('reader-note')
  await p.fill('#reader-note textarea','离线写入，删除测试')
  await p.click('#reader-note button.primary');await wait('detail')
  await p.locator('.reader-note').filter({hasText:'删除测试'}).locator('[data-action=reader-remove]').click();await yes();await wait('detail')
  assert.equal(await p.locator('.reader-note').count(),2)
  await act('close');await wait('')
  offline=false;await poll()
  assert.deepEqual((await pc()).recipes,start.recipes)
  if(extended){
   const recipe=(await pc()).recipes.find(x=>x.id===target)
   recipe.steps[0].text='去除肉皮上的残毛，切成均匀小方块。'
   await pc('recipes/'+target,recipe,'PUT')
   await poll();await open();await wait('detail')
   await p.waitForSelector('.reader-unmatched')
   await p.locator('.reader-unmatched').scrollIntoViewIfNeeded()
   await shot(p,'unmatched')
   await p.click('.reader-unmatched [data-action=reader-edit]');await wait('reader-note')
   await p.selectOption('#reader-note select','3')
   await p.click('#reader-note button.primary');await wait('detail')
   assert.match(await p.locator('.detail .step').nth(2).innerText(),/半勺糖/)
   await act('close');await wait('')
   await cat('deleteRecipes',{ids:[target]})
   await poll();await act('reader-journal');await wait('reader-journal')
   await act('reader-archive');await wait('reader-archive')
   await p.locator('.reader-photo').evaluate(img=>img.decode())
   await shot(p,'archive')
   assert.equal(await p.locator('.reader-note').count(),2)
   await act('close');await wait('reader-journal')
   await act('close');await wait('')
   await cat('restoreRecipe',{id:target});await poll();await open()
   assert.equal(await p.locator('.reader-note').count(),2)
   await act('close');await wait('')
   log('Unmatched note reattachment and view retained notes, photos, records on deleted then restored dish')
  }
  assert.deepEqual(posts,['/api/pair'])
  log('Reader',width,phone?'Android':'Web','hidden admin controls, favorite, note add/edit/remove, cook, photo, transfer, journal, offline, no writes to PC')
 }catch(e){
  console.error('FAILED',width,(await p.locator('body').innerText()).slice(-530))
  await p.screenshot({path:file('failed-'+width+'.png')})
  throw e
 }finally{await p.close()}
}
try{
 await adminCodes()
 await Promise.all([guestTest(320,true),guestTest(1220,false)])
 await guestTest(390,true,true)
 assert.deepEqual(errors,[])
}finally{await browser.close();s.server.closeAllConnections();s.server.close()}
