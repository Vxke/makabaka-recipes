import assert from 'node:assert/strict'
import {mkdir} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'
import {chromium} from 'playwright-core'
import {startServer} from './app/server.mjs'

const dir=fileURLToPath(new URL('./qa151-notes/',import.meta.url))
await mkdir(dir,{recursive:true})
const browser=await chromium.launch({executablePath:process.env.MK_CHROME||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true})
async function check(width,android=false){
 const {server,localUrl,code}=await startServer({memory:true})
 const errors=[]
 server.prependListener('request',req=>{
  if(req.headers['x-mock-android'])Object.defineProperty(req.socket,'remoteAddress',{value:'192.168.0.85',configurable:true})
 })
 const p=await browser.newPage({viewport:{width,height:820},hasTouch:true,isMobile:width<680,reducedMotion:'reduce',
  ...android?{userAgent:'Android MakabakaAndroid/1.5 MakabakaLocal/1.5',extraHTTPHeaders:{'x-mock-android':'yes'}}:{}})
 const other=await browser.newPage({reducedMotion:'reduce'})
 for(const page of [p,other]){
  page.setDefaultTimeout(4500)
  page.on('pageerror',e=>errors.push(e.message))
 }
 const first=sel=>p.locator(sel).first()
 const tap=sel=>first(sel).tap()
 const wait=sel=>first(sel).waitFor()
 const act=name=>tap('[data-action="'+name+'"]')
 const tip=name=>tap('[data-tip="'+name+'"]')
 const choose=id=>tap('.tp-card[data-id="'+id+'"] [data-tip=select]')
 const center=sel=>first(sel).evaluate(el=>el.scrollIntoView({block:'center'}))
 const shot=async key=>{
  await p.waitForTimeout(70)
  const bad=await p.evaluate(()=>[...document.querySelectorAll('#panel[open],#tip-dialog[open],.tp-card,.tp-headline,.tp-body,.tp-undo,.tp-part,.step-actions,.tp-top,.tp-detail')].filter(x=>x.clientWidth+2<x.scrollWidth).map(x=>x.className))
  assert.deepEqual(bad,[])
  await p.screenshot({path:dir+width+'-'+key+'.png'})
 }
 const submit=()=>tap('#editor .footer button.primary')
 const entered=()=>p.evaluate(()=>[...document.querySelectorAll('.step-edit')].map(s=>({
  text:s.querySelector('.text').value,memo:s.querySelector('.memo').value,notes:Tips.read(s)
 })))
 const library=async()=>await(await fetch(localUrl+'/api/recipes')).json()
 const link=async id=>{await tip('pick');await tip('link');await choose(id);await tip('apply')}
 const popLibrary=async()=>{
  await other.goto(localUrl)
  await other.locator('.tile').first().waitFor()
  await other.click('[data-action=tips]')
 }
 const erase=async id=>{
  await popLibrary()
  await other.click('.tp-card[data-id="'+id+'"] [data-tip=delete]')
  await other.click('#confirm [value=yes]')
  await other.locator('.tp-card[data-id="'+id+'"]').waitFor({state:'hidden'})
 }
 try{
  const original=await library()
  const blanch=original.tips.find(t=>t.id==='blanch')
  const response=await fetch(localUrl+'/api/catalog',{method:'POST',headers:{'Content-Type':'application/json'},
   body:JSON.stringify({action:'saveTip',revision:original.revision,...blanch,source:'video'})})
  assert.equal(response.status,200)
  await p.goto(localUrl)
  if(android){
   await p.fill('#pair input[aria-label=配对码]',code)
   await p.tap('#pair button')
  }
  await tap('.tile[data-id=example-pork]');await act('edit')
  await first('.step-edit .text').fill('按原稿切块并擦干表面。')
  await first('.memo').fill('仅在本次编辑里输入的手写标注。')
  await tip('write')
  await p.fill('#tip-title','慢炖入味')
  await p.fill('#tip-text','分两次调味，最后再微调。')
  await tap('#tip-form [type=submit]')
  await link('blanch')
  await tip('pick')
  assert.match(await first('.tp-card[data-id=blanch]').innerText(),/本步已关联/)
  await tip('link');await choose('blanch')
  assert.match(await first('.tp-error').innerText(),/已关联/)
  assert.equal(await first('[data-tip=apply]').isDisabled(),true)
  await shot('duplicate')
  await tip('copy');await choose('blanch');await choose('chicken');await tip('link')
  assert.match(await first('.tp-msg').innerText(),/跳过/)
  assert.equal(await first('[data-id=blanch] [data-tip=select]').getAttribute('aria-pressed'),'false')
  assert.equal(await first('[data-id=chicken] [data-tip=select]').getAttribute('aria-pressed'),'true')
  await shot('mixed')
  await tip('apply')
  await tip('pick');await choose('blanch');await tip('apply')
  await tip('pick');await choose('blanch');await tip('apply')
  await p.locator('.step-edit').nth(1).locator('[data-tip=pick]').tap()
  await tip('link');await choose('blanch');await tip('apply')
  const draft=await entered()
  assert.equal(draft[0].notes.filter(n=>n.tipId==='blanch').length,1)
  assert.equal(draft[0].notes.filter(n=>n.title===blanch.title).length,2)
  assert.equal(draft[1].notes[0].tipId,'blanch')
  const sizes=await p.evaluate(()=>[...document.querySelectorAll('.step-actions,.tp-part .tp-controls')].map(el=>{
   const children=[...el.querySelectorAll('button')].map(b=>b.getBoundingClientRect())
   return children.every((b,i)=>b.height>=44&&b.width>=44&&(!i||b.left-children[i-1].right>=5))
  }))
  assert.ok(sizes.length&&sizes.every(Boolean))
  await center('.tp-part')
  await shot('touch')
  await tap('.tp-part [data-tip=remove]')
  await tap('.tp-part[data-ref=blanch] [data-tip=remove]')
  await center('.step-actions')
  await act('del-step')
  await shot('undo-step')
  assert.equal((await entered()).length,draft.length-1)
  await tip('undo');await shot('undo-note')
  await tip('undo');await tip('undo')
  assert.deepEqual(await entered(),draft)
  assert.equal(await first('.tp-undo').isVisible(),false)
  await center('.tp-part')
  await shot('restored')
  await tap('.tp-part[data-ref=blanch] [data-tip=remove]')
  await link('blanch');await tip('undo')
  assert.equal((await entered())[0].notes.filter(n=>n.tipId==='blanch').length,1)
  assert.equal((await entered())[0].notes.filter(n=>n.title===blanch.title).length,3)
  await submit();await wait('.detail')
  await act('edit')
  assert.equal(await first('.tp-undo').isVisible(),false)
  assert.equal((await entered())[0].notes[0].source,'personal')
  console.log('PASS',width,'独立副本重复添加、不同步骤可关联、重复关联提示、多选保留新条目、连续撤销、手写内容和来源、触控间距')
  if(android)return

  // A saved reference disappears on the other computer: the old version
  // conflicts, then Save as copy must keep the exact text seen by the user.
  const unsaved='这一行只有当前草稿里有。'
  const linkedId=await first('.step-edit:nth-child(2) .tp-part[data-ref=blanch]').getAttribute('data-row-id')
  assert.ok(linkedId)
  await first('.memo').fill(unsaved)
  await erase('blanch')
  await submit()
  await wait('#confirm[open]')
  await shot('copy-offer')
  await tap('#confirm [value=no]')
  assert.equal(await first('.memo').inputValue(),unsaved)
  await submit();await tap('#confirm [value=yes]')
  await wait('.detail')
  assert.match(await first('.tp-recovered').innerText(),/2 条关联注解/)
  await shot('copy-notice')
  await center('.tp-detail');await shot('copy-saved')
  const after=await library()
  assert.equal(after.recipes.length,original.recipes.length+1)
  const copy=after.recipes.find(r=>r.title.endsWith('（副本）'))
  assert.equal(copy.steps[0].note,unsaved)
  assert.notEqual(after.recipes.find(r=>r.id==='example-pork').steps[0].note,unsaved)
  assert.equal(copy.steps[0].notes.filter(n=>n.tipId==='chicken').length,1)
  assert.ok(!copy.steps.flatMap(s=>s.notes).some(n=>n.tipId==='blanch'))
  assert.deepEqual(copy.steps[1].notes[0],{title:blanch.title,text:blanch.text,source:'video',rowId:linkedId})

  // A newly linked (unsaved) tip is deleted elsewhere; there is no version
  // conflict in this case. The same recipe should save without duplicating it.
  await act('edit');await link('oil')
  await erase('oil')
  await submit();await wait('.detail')
  assert.match(await first('.tp-recovered').innerText(),/1 条关联注解/)
  const latest=await library()
  assert.equal(latest.recipes.length,after.recipes.length)
  const last=latest.recipes.find(r=>r.id===copy.id).steps[0].notes.at(-1)
  assert.equal(last.text,original.tips.find(t=>t.id==='oil').text)
  assert.equal(last.tipId,undefined)
  console.log('PASS',width,'已保存和未保存的关联在另一端被删除，取消后可另存，快照保留来源，有效引用保留')
 }finally{
  await p.close();await other.close();server.closeAllConnections();server.close()
  assert.deepEqual(errors,[])
 }
}
try{
 await check(390)
 await check(320,true)
 await check(1280)
}finally{await browser.close()}
