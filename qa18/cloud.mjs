import {chromium} from 'playwright-core'
import {createFixture} from '../qa17-sql/fixture.mjs'
import {startServer} from '../app/server.mjs'
import assert from 'node:assert/strict'
import {join} from 'node:path'
import fs from 'node:fs'
const app='https://appassets.androidplatform.net'
const host='https://abcdefghijklmnop1234.supabase.co'
const key='sb_publishable_'+'k'.repeat(28)
const csp="default-src 'none';script-src 'self';style-src 'self' 'unsafe-inline';img-src 'self' data: blob:;font-src 'self' data:;connect-src 'self' https://*.supabase.co/rest/v1/rpc/mkbk_sync;frame-src 'none';worker-src 'none';form-action 'none';base-uri 'none'"
const db=await createFixture()
const pc=await startServer({memory:true})
const b=await chromium.launch({headless:true,executablePath:process.env.MK_CHROME||'C:/Program Files/Google/Chrome/Application/chrome.exe'})
const pages=[],issues=[],proof=[],mirrors=[]
const ok=text=>{console.log('PASS',text);proof.push(text)}
const web=process.env.MK_WEB||'app/web'
const act=(p,id)=>p.locator('dialog[open]').count().then(n=>p.locator((n?'#panel ':'')+'[data-action="'+id+'"]:visible').first().click())
const yes=p=>p.click('#confirm [value=yes]')
const stable=p=>p.waitForFunction(()=>typeof Phone!=='undefined'&&!busy&&!Phone.state().syncing&&!!Phone.state().local&&!!revision)
const poll=async p=>{await p.evaluate(()=>Phone.poll());await stable(p)}
const shot=async(p,name)=>{
 if(!process.env.MK_SHOTS)return
 // Simulate the native background settings response for screenshot previews.
 if(await p.locator('.auto-link').count())await p.evaluate(()=>Background.received({enabled:true,scheduled:true,permission:true,notifyConflict:true}))
 await p.waitForTimeout(220)
 const over=await p.evaluate(()=>[document.body,...document.querySelectorAll('#panel[open],.mode-card,.mode-option,.mode-page')].filter(e=>e.scrollWidth>e.clientWidth+2).map(e=>[e.id||e.className,e.clientWidth,e.scrollWidth]))
 assert.deepEqual(over,[])
 await p.screenshot({path:process.env.MK_SHOTS+'/'+name+'.png'})
}
const pcBook=async()=>await (await fetch(pc.localUrl+'/api/recipes')).json()
const cloudBook=async()=>await db.rpc('recipes',db.admin_token)
const ctx=async(ua=true,width=390)=>{
 const net={down:false,lost:false},calls=[]
 const c=await b.newContext({viewport:{width,height:width>850?960:840},locale:'zh-CN',reducedMotion:'reduce',...(ua?{userAgent:'Android MakabakaAndroid/1.8.1 MakabakaLocal/1.8.1',isMobile:true,hasTouch:true}:{})})
 c.setDefaultTimeout(8500)
 await c.route('**/*',async route=>{
  const req=route.request(),url=new URL(req.url()),path=url.pathname
  if(url.origin===app){
   const file=join(web,path==='/'?'index.html':path.slice(1))
   if(!fs.existsSync(file)){issues.push('missing file '+path);return route.abort()}
   return route.fulfill({path:file,headers:{'Content-Security-Policy':csp},...(file.endsWith('.mjs')?{contentType:'application/javascript'}:{})})
  }
  if(url.origin===host&&path==='/rest/v1/rpc/mkbk_sync'){
   const headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'apikey,content-type','Access-Control-Allow-Methods':'POST, OPTIONS'}
   if(req.method()==='OPTIONS')return route.fulfill({headers,status:204,body:''})
   if(req.method()!=='POST'||req.headers().apikey!==key||req.headers().authorization)issues.push('invalid request')
   const {p_token,p_action,p_payload}=req.postDataJSON()
   calls.push(p_action)
   if((req.postData()||'').includes('私人内容'))issues.push('privacy')
   if(net.down)return route.abort('internetdisconnected')
   const result=await db.rpc(p_action,net.revoked?'0'.repeat(64):p_token,p_payload)
   if(net.oldScript)delete result.mobileChanges
   if(net.lost&&p_action==='sync'){net.lost=false;return route.abort('connectionreset')}
   return route.fulfill({headers,json:result})
  }
  if(url.origin===pc.localUrl){
   if(path==='/api/cloud-backup'){
    const raw=req.postData()
    if(raw.includes(db.admin_token)||raw.includes(db.reader_token)||raw.includes('私人内容'))issues.push('private mirror')
    mirrors.push(req.postDataJSON().revision)
   }
   return route.continue()
  }
  issues.push('unexpected origin');return route.abort()
 })
 c.on('page',p=>{pages.push(p);p.on('pageerror',e=>issues.push(e.message))})
 return {c,p:await c.newPage(),calls,net}
}
const adminForm=async(p,reader=false)=>{

 await p.fill('#mc-url',host);await p.fill('#mc-key',key);await p.fill('#mc-secret',db.admin_token)
 if(reader)await p.fill('#mc-reader',db.reader_token)
}
const reload=async(p,button='mode-join')=>{
 await Promise.all([p.waitForEvent('domcontentloaded'),act(p,button)]);await stable(p)
}
const bg=async(c,expected)=>{
 const p=await c.newPage();await p.goto(app+'/background.html')
 const result=await p.evaluate(()=>new Promise((resolve,reject)=>{
  const ch=new MessageChannel()
  ch.port1.onmessage=e=>resolve(JSON.parse(e.data).status)
  setTimeout(()=>reject(Error('timeout')),6500)
  window.postMessage('makabaka:background-port','*',[ch.port2])
 }))
 await p.close()
 assert.equal(result,expected)
}
const readerJoin=async(x,code)=>{
 await x.p.goto(app+'/?mode=cloud');await x.p.fill('#mc-code',code);await reload(x.p)
}

try{
 const desktop=await ctx(false,1280),d=desktop.p
 await d.goto(pc.localUrl);await d.waitForSelector('.tile')
 await act(d,'connection');await act(d,'mode-picker');await act(d,'mode-cloud')
 assert.equal(await d.locator('[data-action=mode-admin],[data-action=mode-reader]').count(),0)
 await adminForm(d,true)
 await act(d,'mode-join')
 await d.waitForSelector('#confirm[open]')
 await Promise.all([d.waitForEvent('domcontentloaded'),yes(d)])
 await stable(d);await d.waitForSelector('.tile')
 await act(d,'connection');await act(d,'mode-share')
 const code=await d.inputValue('#mode-invite')
 assert.ok(code.includes(db.reader_token)&&!code.includes(db.admin_token))
 await act(d,'close')
 ok('Web project created in memory, device code only, no account picker')
 // Preserve the 1.7 reader hash like an upgraded database. The cookbook
 // and server revision stay identical while one handset changes credentials.
 const legacy='e'.repeat(64)
 await db.db.query("update mkbk_private.cookbook set reader_hash=sha256(convert_to($1,'UTF8'))",[legacy])
 const oldCode=code.replace(db.reader_token,legacy)
 const x=await ctx(),p=x.p
 const badge=()=>p.locator('.status b').innerText()
 const summary=p.locator('#sync-box')
 const rev=(await cloudBook()).revision
 const readOnly=async()=>{
  assert.equal(await badge(),'只读连接')
  assert.equal(await p.locator('.status.ok,.dish-move,.dish-add,.sync-summary.done').count(),0)
  assert.equal(await p.evaluate(()=>Phone.canChange()),false)
  assert(await p.locator('#offline-banner [data-action=sync-center]').isVisible())
 }
 x.net.oldScript=true
 await readerJoin(x,oldCode)
 await readOnly()
 await p.tap('#offline-banner [data-action=sync-center]')
 assert.match(await summary.innerText(),/只读连接[\s\S]*云端脚本/)
 await summary.locator('summary').tap()
 assert.match(await summary.innerText(),/cloud\/init\.sql/)
 await shot(p,'old-script')
 x.net.oldScript=false
 await poll(p)
 await readOnly()
 assert.match(await summary.innerText(),/当前手机连接码只有查看权限/)
 assert.doesNotMatch(await summary.innerText(),/cloud\/init\.sql/)
 assert.equal(await summary.locator('[data-action=sync-now]').innerText(),'检查更新')
 await act(p,'close')
 await shot(p,'readonly')
 await p.locator('.dish-open').first().tap()
 assert.equal(await p.locator('#panel .dish-add,#panel .dish-delete').count(),0)
 await p.tap('#panel .dish-upgrade')
 assert.match(await summary.innerText(),/只读连接/)
 await act(p,'close')
 const pos=await p.locator('.dish-open').first().boundingBox()
 const touch=await p.context().newCDPSession(p)
 await touch.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:pos.x+30,y:pos.y+35}]})
 await p.waitForSelector('#sync-box')
 await touch.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]})
 await touch.detach()
 assert.match(await summary.innerText(),/只读连接/)
 await shot(p,'guide')
 await p.setViewportSize({width:320,height:650})
 await shot(p,'guide-small')
 await p.setViewportSize({width:390,height:840})
 await act(p,'sync-now')
 await stable(p)
 await readOnly()
 assert.equal(x.calls.includes('sync'),false)
 await act(p,'sync-pair')
 await p.fill('#mc-code',code)
 await reload(p)
 await p.waitForFunction(()=>Phone.state().online&&!Phone.state().syncing)
 assert.equal(await badge(),'可双向同步')
 assert(await p.locator('.dish-move').first().isVisible())
 assert.equal(await p.locator('#offline-banner').isVisible(),false)
 assert.equal((await cloudBook()).revision,rev)
 assert.equal(x.calls.includes('sync'),false)
 await shot(p,'writable')
 await p.tap('.status')
 assert.equal(await summary.locator('.done strong').innerText(),'可双向同步')
 assert.equal(await summary.locator('[data-action=sync-pair],.sync-guide').count(),0)
 await shot(p,'writable-center')
 ok('Cloud read-only script and token, touch help and rejoin on unchanged revision')
 x.net.down=true
 await poll(p)
 assert.equal(await badge(),'本机副本')
 assert.equal(await summary.locator('.done').count(),0)
 assert.equal(await p.evaluate(()=>Phone.canChange()),true)
 x.net.down=false
 x.net.revoked=true
 await poll(p)
 assert.equal(await badge(),'连接失效')
 assert.equal(await p.evaluate(()=>Phone.canChange()),false)
 assert.equal(await summary.locator('.done,.sync-guide').count(),0)
 assert(await summary.locator('[data-action=sync-pair]').isVisible())
 x.net.revoked=false
 await poll(p)
 assert.equal(await badge(),'可双向同步')
 ok('Offline and revoked credential are distinct and never green')
 await act(p,'close')
 const a=await ctx(),u=await ctx()
 await readerJoin(a,code);await readerJoin(u,code)
 const first=async()=> (await cloudBook()).recipes[0]
 const initial=await first()
 const note='关火后焖一会儿'
 const note2='第二部手机添加的批注'
 const write=async(x,txt)=>{
  const p=x.p
  await p.locator('.dish-open').first().click()
  await act(p,'dish-add')
  await p.fill('#dish-note textarea',txt)
  await p.click('#dish-note [type=submit]')
  await p.waitForFunction(()=>!busy&&screen==='detail')
  await act(p,'close')
 }
 // An unsent edit must survive a real change to a read-only code, an
 // offline restart and a second change back to a writable code.
 x.net.down=true
 const draft='测试断网保存，换码后只上传一次'
 await write(x,draft)
 await poll(p)
 const pending=()=>p.evaluate(()=>Phone.state().local.pending.length)
 assert.equal(await pending(),1)
 const replaceCode=async value=>{
  await p.tap('.utilities [data-action=settings]')
  await act(p,'mode-connect')
  await p.fill('#mc-code',value)
  await act(p,'mode-join')
  await p.waitForSelector('#confirm[open]')
  await Promise.all([p.waitForEvent('domcontentloaded'),yes(p)])
  await stable(p)
  await poll(p)
 }
 x.net.down=false
 const priorPosts=x.calls.filter(a=>a==='sync').length
 await replaceCode(oldCode)
 await readOnly()
 assert.equal(await pending(),1)
 await p.tap('.status')
 assert.match(await summary.innerText(),/修改仍保存在本机/)
 assert.equal((await cloudBook()).revision,rev)
 x.net.down=true
 await p.reload()
 await stable(p)
 await poll(p)
 assert.equal(await p.evaluate(()=>Phone.canChange()),false)
 assert.equal(await pending(),1)
 x.net.down=false
 await poll(p)
 await readOnly()
 const posted=x.calls.filter(a=>a==='sync').length
 assert.equal(posted,priorPosts)
 await replaceCode(code)
 assert.equal(await pending(),0)
 assert.equal(await badge(),'可双向同步')
 assert.equal(x.calls.filter(a=>a==='sync').length-posted,1)
 assert.equal((await first()).steps[0].notes.filter(n=>n.text===draft).length,1)
 await x.c.close()
 await poll(a.p);await poll(u.p)
 ok('Unsent phone edit retained through read-only code and offline restart, then uploaded once')
 a.net.down=true
 await write(a,note)
 await poll(a.p)
 assert.equal(await a.p.evaluate(()=>Phone.state().local.pending.length),1)
 assert.equal(await a.p.locator('.status b').innerText(),'本机副本')
 assert.equal(await a.p.locator('.status.ok').count(),0)
 await write(u,note2)
 await poll(u.p)
 assert((await first()).steps[0].notes.some(n=>n.text===note2))
 await a.p.close();a.net.down=false
 await bg(a.c,'synced')
 const next=await first()
 for(const title of [note,note2])assert.equal(next.steps[0].notes.filter(n=>n.text===title).length,1)
 assert.deepEqual(next.favorite,initial.favorite)
 await poll(d)
 assert(await d.evaluate(txt=>recipes[0].steps[0].notes.some(n=>n.text===txt),note))
 ok('Two simultaneous phone notes on the same step merge through the background job and reach the desktop')
 await poll(u.p)
 await u.p.evaluate(async()=>moveDish(recipes[0].id,'soup',''))
 await poll(u.p)
 assert.equal((await first()).categoryIds[0],'soup')
 await u.p.locator('.dish-open').first().click()
 const row=u.p.locator('.dish-swipe').filter({hasText:note})
 await row.locator('.dish-more').click()
 await row.locator('.dish-delete').click()
 await yes(u.p)
 await stable(u.p)
 await poll(u.p)
 assert(!(await first()).steps[0].notes.some(n=>n.text===note))
 assert((await first()).steps[0].notes.some(n=>n.text===note2))
 ok('Cloud category and targeted note deletion reach the same book')
 assert.deepEqual(issues,[])
}finally{
 if(issues.length)console.log(issues)
 for(const page of pages)if(!page.isClosed())console.log(await page.evaluate(()=>({screen,local:Phone.state()?.local?.pending?.length,issue:Phone.state()?.issue,error:document.querySelector('dialog[open] .error')?.innerText})).catch(()=>null))
 await b.close();pc.server.closeAllConnections();pc.server.close();await db.close()
}
