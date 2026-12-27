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
 await p.waitForTimeout(220)
 const over=await p.evaluate(()=>[document.body,...document.querySelectorAll('#panel[open],.mode-card,.mode-option,.mode-page')].filter(e=>e.scrollWidth>e.clientWidth+2).map(e=>[e.id||e.className,e.clientWidth,e.scrollWidth]))
 assert.deepEqual(over,[])
 await p.screenshot({path:'qa17/'+name+'.png'})
}
const pcBook=async()=>await (await fetch(pc.localUrl+'/api/recipes')).json()
const cloudBook=async()=>await db.rpc('recipes',db.admin_token)
const ctx=async(ua=true,width=390)=>{
 const net={down:false,lost:false},calls=[]
 const c=await b.newContext({viewport:{width,height:width>850?960:840},locale:'zh-CN',reducedMotion:'reduce',...(ua?{userAgent:'Android MakabakaAndroid/1.7.0 MakabakaLocal/1.7.0',isMobile:true,hasTouch:true}:{})})
 c.setDefaultTimeout(5300)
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
   const result=await db.rpc(p_action,p_token,p_payload)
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
 await act(p,'mode-admin')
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
const update=async(p,fields)=>p.evaluate(async fields=>{
 const r=recipes.find(x=>x.id==='example-pork')
 await api('recipes/'+r.id,'PUT',{...r,...fields})
 await Phone.synchronize(true)
},fields)
try{
 const desktop=await ctx(false,1280),d=desktop.p
 const start=await pcBook()
 await d.goto(pc.localUrl);await d.waitForSelector('.tile')
 await act(d,'connection');await act(d,'mode-picker');await shot(d,'modes-web')
 await act(d,'mode-cloud');await shot(d,'join-web');await adminForm(d,true)
 await act(d,'mode-join')
 await d.waitForSelector('#confirm[open]')
 assert.equal((await db.rpc('status',db.admin_token)).empty,true)
 await Promise.all([d.waitForEvent('domcontentloaded'),yes(d)])
 await stable(d);await d.waitForSelector('.tile')
 assert.equal((await cloudBook()).recipes.length,8)
 assert.equal((await cloudBook()).libraryId,start.libraryId)
 assert.equal(mirrors.length,1)
 await shot(d,'desktop')
 await act(d,'connection');await act(d,'mode-share')
 const code=await d.inputValue('#mode-invite')
 assert.ok(code.includes(db.reader_token)&&!code.includes(db.admin_token))
 await act(d,'close')
 ok('电脑首次发布需明确确认，保留菜谱本编号，生成只读订阅码，独立电脑备份不含凭据')
 const a=await ctx(),p=a.p
 await p.goto(app+'/?mode=solo');await stable(p)
 assert.equal(await p.evaluate(()=>recipes.length),0)
 await p.evaluate(()=>catalog('saveCategory',{name:'单机专用',icon:'🍖'}))
 await p.reload();await stable(p)
 assert.equal(await p.evaluate(()=>categories.some(c=>c.name==='单机专用')),true)
 await act(p,'settings');await act(p,'mode-picker')
 await shot(p,'picker')
 await act(p,'mode-cloud');await shot(p,'subscribe')
 await act(p,'mode-admin');await shot(p,'admin')
 assert.equal(a.calls.length,0)
 await p.fill('#mc-url',host);await p.fill('#mc-key',key);await p.fill('#mc-secret',db.admin_token)
 await reload(p)
 assert.deepEqual(a.calls.filter(x=>['init','sync'].includes(x)),[])
 assert.equal(await p.evaluate(()=>categories.some(c=>c.name==='单机专用')),false)
 ok('单机零云请求，重启保留，连已有云库只下载，未覆盖任一模式')
 const x=await ctx(),r=x.p
 await readerJoin(x,code)
 await shot(r,'reader')
 assert.equal(await r.evaluate(()=>Phone.isReader()),true)
 await r.evaluate(async()=>{
  const id='example-pork',rec=recipes.find(r=>r.id===id)
  await catalog('favorite',{id,version:rec.version,favorite:true})
  await catalog('saveMyNote',{recipeId:id,step:1,text:'私人内容，下次少放半勺糖。',targetText:rec.steps[0].text})
  await catalog('saveRecord',{recipeId:id,step:0,note:'私人内容试做',date:'2026-12-20',rating:5})
 })
 x.net.down=true;await r.reload();await stable(r)
 await r.click('.tile[data-id="example-pork"]')
 await r.locator('.reader-note').first().scrollIntoViewIfNeeded()
 await shot(r,'notes-offline')
 assert.ok((await r.locator('.reader-note').first().innerText()).includes('半勺糖'))
 await act(r,'close')
 await r.close();x.net.down=false
 const other=await ctx(true,320);await readerJoin(other,code)
 await act(other.p,'settings');await shot(other.p,'reader-settings-small')
 assert.equal(await other.p.evaluate(()=>recipes.find(r=>r.id==='example-pork').records.length),0)
 ok('两部普通用户手机的收藏、批注和心得分开保存，断网重启仍可阅读')
 a.net.down=true
 await update(p,{minutes:73});await poll(p)
 await shot(p,'pending');assert.equal(await p.evaluate(()=>Phone.state().local.pending.length),1)
 await p.close()
 a.net.down=false;await bg(a.c,'synced')
 await bg(x.c,'synced')
 assert.equal((await cloudBook()).recipes.find(r=>r.id==='example-pork').minutes,73)
 x.p=await x.c.newPage();await x.p.goto(app);await stable(x.p)
 const rr=await x.p.evaluate(()=>recipes.find(r=>r.id==='example-pork'))
 assert.equal(rr.minutes,73);assert.ok(rr.favorite&&rr.steps[0].myNotes.length===1&&rr.records.length===1)
 assert.deepEqual([...new Set(x.calls)].sort(),['recipes','status'])
 assert.equal(JSON.stringify(await cloudBook()).includes('私人内容'),false)
 await poll(d)
 assert.equal(await d.evaluate(()=>recipes.find(r=>r.id==='example-pork').minutes),73)
 assert.ok(mirrors.length>=2);assert.deepEqual(await pcBook(),start)
 ok('管理员手机离线修改后后台上传，阅读手机后台只拉取，已保留私有内容。电脑接收更新，局域网原库未改')
 a.p=await a.c.newPage();await a.p.goto(app);await stable(a.p)
 a.net.down=true
 await update(a.p,{minutes:42});await update(d,{servings:5});await poll(d)
 a.net.down=false;a.net.lost=true;await poll(a.p);await poll(a.p)
 const got=(await cloudBook()).recipes.find(r=>r.id==='example-pork')
 assert.equal(got.minutes,42);assert.equal(got.servings,5)
 assert.equal(await a.p.evaluate(()=>Phone.state().local.pending.length),0)
 ok('两位管理员离线改不同字段正确合并，云端提交后丢失回执再连未重复上传')
 await poll(d);a.net.down=true;await update(a.p,{minutes:104});await update(d,{minutes:82});await poll(d)
 a.net.down=false;await poll(a.p)
 assert.ok(await a.p.evaluate(()=>!!Phone.state().conflict))
 await act(a.p,'sync-center');await shot(a.p,'conflict')
 await a.p.locator('#sync-resolve [value=local]').first().check()
 await act(a.p,'sync-resolve');await poll(a.p)
 assert.equal((await cloudBook()).recipes.find(r=>r.id==='example-pork').minutes,104)
 ok('同一字段冲突时暂停，管理员确认后再写入')
 await act(a.p,'close');await act(a.p,'settings');await act(a.p,'mode-picker');await reload(a.p,'mode-solo')
 assert.equal(await a.p.evaluate(()=>categories.some(c=>c.name==='单机专用')),true)
 await act(a.p,'settings');await act(a.p,'mode-picker');await act(a.p,'mode-cloud')
 await Promise.all([a.p.waitForEvent('domcontentloaded'),yes(a.p)])
 await stable(a.p);assert.equal(await a.p.evaluate(()=>recipes.find(r=>r.id==='example-pork').minutes),104)
 ok('单机与云端来回切换，两个副本分别保留')
 await db.ownerScript('rotate-reader.sql');await poll(x.p)
 assert.equal(await x.p.evaluate(()=>Phone.state().auth),false)
 assert.equal(await x.p.evaluate(()=>recipes.find(r=>r.id==='example-pork').records.length),1)
 assert.equal((await db.rpc('status',db.admin_token)).authorized,true)
 assert.deepEqual(issues,[])
 ok('更换订阅令牌后旧码不能再更新，已下载笔记仍可读，管理员不受影响')
 fs.writeFileSync('qa17/verified.json',JSON.stringify(proof,null,2))
}catch(e){
 console.log('UI errors',issues)
 for(const p of pages.filter(p=>!p.isClosed()).slice(-4)){
  try{console.log(await p.evaluate(()=>({mode:typeof Modes==='undefined'?'none':Modes.mode,view:typeof screen==='string'?screen:'not ready',error:document.querySelector('.error:not([hidden])')?.textContent,issue:typeof Phone!=='undefined'?Phone.state().issue:'no phone',fields:document.querySelectorAll('.tile').length}))) }catch{}
 }
 throw e
}finally{await b.close();pc.server.closeAllConnections();pc.server.close();await db.close()}
