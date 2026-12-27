import {strict as assert} from 'node:assert'
import {chromium} from 'playwright-core'
import {extname,join} from 'node:path'
import {readFileSync,existsSync} from 'node:fs'
import {loadCatalog} from './app/catalog.mjs'

// Entirely offline. Optionally supply a directory of extracted signed APK resources.
const dir=process.env.MK_WEB||'app/web'
const old=loadCatalog(JSON.parse(readFileSync('app/examples.json','utf8')),true)
delete old.promptSettings
delete old.trash
const browser=await chromium.launch({executablePath:process.env.MK_CHROME||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true})
const origin='http://192.168.0.100:3789'
let seedReads=0
const errors=[]
const p=await browser.newPage({viewport:{width:320,height:740},hasTouch:true,isMobile:true,userAgent:'Android MakabakaAndroid/1.4 MakabakaLocal/1.4',reducedMotion:'reduce'})
p.on('pageerror',err=>errors.push(String(err)))
p.setDefaultTimeout(5000)
const mime={'.html':'text/html','.js':'text/javascript','.mjs':'application/javascript','.css':'text/css','.webp':'image/webp','.svg':'image/svg+xml'}
const act=key=>p.locator('[data-action="'+key+'"]').first().tap()
const wait=sel=>p.locator(sel).first().waitFor()
const idle=()=>p.waitForFunction(()=>!busy&&!Phone.state().syncing)
const fits=async()=>assert.deepEqual(await p.evaluate(()=>[...document.querySelectorAll('body, #panel[open], .sync-page, .sync-entry, #offline-banner, .sync-queue, .sync-summary, .sync-tools')].filter(el=>el.scrollWidth>el.clientWidth+1).map(el=>el.id||el.className||el.nodeName)),[])
try{
 await p.route('**/*',route=>{
  const url=new URL(route.request().url())
  if(url.origin!==origin||url.pathname.startsWith('/api/'))return route.abort()
  if(url.pathname==='/__offline/recipes'){seedReads++;return route.fulfill({contentType:'application/json',body:JSON.stringify(old)})}
  const name=url.pathname==='/'?'index.html':url.pathname.slice(1)
  const path=join(dir,name)
  if(!mime[extname(name)]||!existsSync(path)){errors.push(name);return route.abort()}
  return route.fulfill({contentType:mime[extname(name)],body:readFileSync(path)})
 })
 await p.goto(origin)
 await wait('.tile');await idle();await fits()
 assert.equal(await p.evaluate(()=>window.isSecureContext),false)
 assert.equal(await p.evaluate(()=>recipes.length),old.recipes.length)
 await act('import');await wait('#toast.show')
 assert.match(await p.locator('#toast').innerText(),/电脑/)
 const book=await p.evaluate(async()=>{
  await catalog('saveCategory',{name:'妈妈的手艺',icon:'🥢'})
  await catalog('saveTip',{title:'下锅前',text:'先把食材按顺序摆好。',source:'personal'})
  await catalog('savePrompt',{name:'家常视频',body:'按步骤列出用量。'})
  const r=recipes.at(-1)
  const c=categories[0]
  await catalog('assign',{ids:[r.id],mode:'add',categoryIds:[c.id]})
  await catalog('orderRecipes',{ids:recipes.map(x=>x.id).reverse()})
  const item=structuredClone(recipes[0])
  item.favorite=!item.favorite
  item.steps[0].notes.push({tipId:tips[0].id},{source:'video',title:'技巧',text:'动作要快。'})
  await api('recipes/'+item.id,'PUT',item);await synchronize(true)
  await catalog('deleteRecipes',{ids:[recipes[1].id]})
  return Phone.state().local.book
 })
 await p.reload();await wait('.tile');await idle()
 assert.equal(seedReads,1)
 assert.deepEqual(await p.evaluate(()=>Phone.state().local.book),book)
 assert.equal(book.categories[0].name,'妈妈的手艺')
 assert.equal(book.promptSettings.templates[0].name,'家常视频')
 assert.equal(book.recipes[0].steps[0].notes.at(-2).tipId,book.tips[0].id)
 assert.equal(book.trash.length,1)
 assert.equal(await p.evaluate(()=>Phone.state().local.pending.length),7)
 await act('sync-center');await fits()
 await p.setInputFiles('#sync-file',{name:'broken.json',mimeType:'application/json',buffer:Buffer.from('{"schema":2,"categories":null}')})
 await wait('#panel .error:not([hidden])')
 assert.deepEqual(await p.evaluate(()=>Phone.state().local.book),book)
 await act('sync-trash');await wait('.sync-entry');await fits()
 await act('sync-purge');await p.tap('#confirm [value=yes]');await wait('.sync-none')
 await p.reload();await wait('.tile');await idle()
 assert.equal(await p.evaluate(()=>Phone.state().local.book.trash.length),0)
 assert.deepEqual(errors,[])
 console.log('PASS 无电脑服务，兼容 1.3 只读副本，非安全上下文离线编辑、注解、排序、分类、收藏、模板、回收站、损坏备份保护、320px 布局')
}finally{await browser.close()}
