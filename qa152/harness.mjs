import { startServer } from '../app/server.mjs'
import {chromium} from 'playwright-core'
import {fileURLToPath} from 'node:url'
import {writeFileSync} from 'node:fs'
import assert from 'node:assert/strict'
export {assert}
export function artifact(f){return fileURLToPath(new URL(f,import.meta.url))}
export const save=(key,obj)=>writeFileSync(artifact(key+'.json'),JSON.stringify(obj,null,2))
export const browser=await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true})
export const getdata=async(url)=>await(await fetch(url+'/api/recipes')).json()
export const id='example-pork'
export const photo='data:image/jpeg;base64,/9j/2Q=='
export const errors=[]
export const addLog=(p,fn)=>p.evaluate(fn)
export async function setup(extra={}){
 const {server,localUrl,code}=await startServer({memory:true,...extra})
 server.prependListener('request',req=>{if(req.headers['x-test-phone'])Object.defineProperty(req.socket,'remoteAddress',{value:'192.168.0.32',configurable:true})})
 const pc=async(path='recipes',body,method=body?'POST':'GET')=>{
  const res=await fetch(localUrl+'/api/'+path,{method,headers:{'Content-Type':'application/json'},body:body&&JSON.stringify(body)})
  const obj=await res.json();assert.ok(res.ok,JSON.stringify(obj).slice(0,160));return obj
 }
 const cat=async(action,body)=>pc('catalog',{revision:(await pc()).revision,action,...body})
 const edit=async fn=>{const r=(await pc()).recipes.find(r=>r.id===id);fn(r);return pc('recipes/'+id,r,'PUT')}
 const mobile=async(name)=>{
  const context=await browser.newContext({userAgent:'Android MakabakaAndroid/1.5.2 MakabakaLocal/1.5.2',viewport:{width:390,height:840},extraHTTPHeaders:{'x-test-phone':'yes'},hasTouch:true,isMobile:true,deviceScaleFactor:1,reducedMotion:'reduce',locale:'zh-CN'})
  const p=await context.newPage()
  p.setDefaultTimeout(5000)
  p.on('pageerror',e=>errors.push(String(e)))
  const net={down:false,failAck:false,accepted:[],calls:[]}
  await p.route('**/*',async r=>{
   const u=new URL(r.request().url()); if(u.origin!==new URL(localUrl).origin)return r.abort()
   if(u.pathname==='/__offline/recipes')return r.fulfill({status:404,body:''})
   if(!u.pathname.startsWith('/api/'))return r.continue()
   if(net.down)return r.abort('internetdisconnected')
   if(u.pathname==='/api/sync'){
    net.calls.push({body:r.request().postDataJSON()})
    if(net.failAck){
     const response=await r.fetch()
     const ack=await response.json()
     net.accepted.push({status:response.status(),revision:ack.revision})
     net.down=true;net.failAck=false
     return r.abort('connectionreset')
    }
   }
   return r.continue()
  })
  const a=key=>p.locator('[data-action="'+key+'"]:visible').first().click()
  const shot=async key=>{await p.waitForTimeout(100);await p.screenshot({path:artifact(name+'-'+key+'.png')})}
  const poll=async()=>{await p.evaluate(()=>Phone.poll());await p.waitForFunction(()=>!Phone.state().syncing)}
  const settle=async()=>p.waitForFunction(()=>{const s=Phone.state();return s.local?.last&&!s.local.pending.length&&!s.syncing&&!s.local.paused&&s.online&&!s.issue&&!s.conflict})
  const state=async()=>p.evaluate(()=>{const s=Phone.state();return {local:s.local?.book,base:s.local?.base,paused:!!s.local?.paused,pending:s.local?.pending.map(x=>x.label),issue:s.issue,online:s.online,conflicts:s.conflict?.items||[],screen,banner:document.getElementById('offline-banner')?.innerText}})
  const local=async(action,fields)=>p.evaluate(async([action,fields])=>{await catalog(action,fields)},[action,fields])
  const summary=async()=>{const s=await state(),remote=await pc();return {mobile:brief(s.local),desktop:brief(remote),pending:s.pending,error:s.issue,conflicts:s.conflicts,banner:s.banner}}
  const saveBackup=()=>p.evaluate(()=>Phone.backup())
  const yes=()=>p.click('#confirm [value=yes]')
  await p.goto(localUrl);await p.fill('#pair input[aria-label=配对码]',code);await p.click('#pair button')
  await settle()
  return {p,a,shot,net,poll,state,summary,settle,local,saveBackup,yes}
 }
 return {server,localUrl,pc,cat,edit,mobile,end:async()=>{server.closeAllConnections();server.close()}}
}
export function brief(book){
 const match=book.recipes.find(r=>r.id===id)
 const trash=book.trash.find(x=>x.id===id)
 const r=match||trash?.recipe
 return {live:book.recipes.length,trash:book.trash.length,pork:match?'active':trash?'trash':'absent',title:r?.title,steps:r?.steps.map(s=>[s.text.slice(0,14),s.note?.slice(0,16),...s.notes.map(n=>n.text||n.tipId)]),records:r?.records.map(x=>[x.note,!!x.photo])}
}
export async function run(name,test,options){
 const site=await setup(options)
 try{
  const result=await test(site);save(name,result);console.log(name,JSON.stringify(result.report||result).slice(0,420))
 }catch(e){console.error(name,e);process.exitCode=1}finally{for(const ctx of browser.contexts())await ctx.close();await site.end()}
}
