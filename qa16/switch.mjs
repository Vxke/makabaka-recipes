import {startServer} from '../app/server.mjs'
import {chromium} from 'playwright-core'
import {strict as assert} from 'node:assert'
const service=await startServer({memory:true})
const {server,code,readerCode,localUrl}=service
server.prependListener('request',r=>{if(r.headers['x-remote'])Object.defineProperty(r.socket,'remoteAddress',{value:'192.168.1.42',configurable:true})})
const b=await chromium.launch({headless:true,executablePath:process.env.MK_CHROME||'C:/Program Files/Google/Chrome/Application/chrome.exe'})
const pc=async()=>await(await fetch(localUrl+'/api/recipes')).json()
const p=await b.newPage({userAgent:'Android MakabakaAndroid/1.6.0 MakabakaLocal/1.6.0',extraHTTPHeaders:{'x-remote':'1'},viewport:{width:375,height:810}})
p.setDefaultTimeout(6000)
let down=false
const errors=[]
p.on('pageerror',e=>errors.push(e.message))
await p.route('**/api/**',r=>{
 const req=r.request()
 if((req.postData()||'').includes('个人笔记'))errors.push('Private upload')
 return down?r.abort():r.continue()
})
const a=name=>p.locator('[data-action="'+name+'"]:visible').first().click()
const ok=()=>p.click('#confirm [value=yes]')
const wait=()=>p.waitForFunction(()=>!busy&&!Phone.state().syncing)
const pair=async pin=>{
 await a('sync-pair');await p.fill('#confirm input[name=code]',pin);await ok();await wait()
 await p.waitForFunction(()=>Phone.state().auth&&!!Phone.state().local&&document.querySelector('.tile')&&!busy)
}
const unpair=async()=>{
 await a('settings');await a('sync-unpair');await ok()
 if(down){await p.waitForFunction(()=>document.querySelector('#confirm-title')?.innerText.includes('原电脑授权未撤销'));await ok();down=false;await wait();await p.evaluate(()=>Phone.poll())}
 await wait()
 await p.waitForSelector('[data-action=sync-pair]')
}
const item=async()=>p.evaluate(()=>recipes.find(r=>r.id==='example-pork'))
try{
 await p.goto(localUrl)
 await p.fill('#pair [aria-label=配对码]',code);await p.click('#pair button');await p.waitForSelector('.tile');await wait()
 down=true
 await p.evaluate(()=>catalog('saveRecord',{recipeId:'example-pork',step:0,note:'管理员未上传',date:'2026-01-01',rating:3}))
 await p.evaluate(()=>Phone.poll())
 await unpair()
 assert.equal((await pc()).recipes.find(r=>r.id==='example-pork').records.length,0)
 await pair(readerCode)
 assert.ok(await p.evaluate(()=>Phone.isReader()))
 assert.deepEqual((await item()).records,[])
 await p.evaluate(()=>catalog('saveRecord',{recipeId:'example-pork',step:0,note:'个人笔记',date:'2026-01-03',rating:4}))
 assert.equal((await item()).records[0].note,'个人笔记')
 await unpair();await pair(code)
 await p.evaluate(()=>Phone.poll())
 assert.ok(!await p.evaluate(()=>Phone.isReader()))
 const admin=(await item()).records
 assert.deepEqual(admin.map(x=>x.note),['管理员未上传'])
 await unpair();await pair(readerCode)
 assert.deepEqual((await item()).records.map(x=>x.note),['个人笔记'])
 const snapshot=await pc()
 assert.deepEqual(snapshot.recipes.find(x=>x.id==='example-pork').records.map(x=>x.note),['管理员未上传'])
 assert.ok(!JSON.stringify(snapshot).includes('个人笔记'))
 assert.deepEqual(errors,[])
 console.log('PASS 配对切换四次，管理员待上传记录保留，普通用户个人笔记单独保存，不会提升到公共库')
}catch(e){console.log((await p.locator('body').innerText()).slice(-540),errors);throw e}
finally{await b.close();server.closeAllConnections();server.close()}
