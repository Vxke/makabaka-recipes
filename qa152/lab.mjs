import {startServer} from '../app/server.mjs'
import {chromium} from 'playwright-core'
import fs from 'node:fs'
process.env.TMP=process.env.TEMP=process.cwd()
export const examples=JSON.parse(fs.readFileSync('../app/examples.json','utf8'))
export function legacy(){return JSON.parse(fs.readFileSync('legacy-fixture.json','utf8'))}
export async function lab(opts={}){
 const {server,localUrl:url,code}=await startServer({memory:true,...opts})
 server.prependListener('request',req=>{if(req.headers['x-qa-device'])Object.defineProperty(req.socket,'remoteAddress',{value:'192.168.1.35',configurable:true})})
 const browser=await chromium.launch({headless:true,executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe'})
 const context=await browser.newContext({viewport:{width:390,height:850},hasTouch:true,isMobile:true,userAgent:'Android MakabakaAndroid/1.5.2 MakabakaLocal/1.5.2',extraHTTPHeaders:{'x-qa-device':'1'},reducedMotion:'reduce'})
 const page=async()=>{
  const p=await context.newPage()
  p.setDefaultTimeout(5000)
  p.on('pageerror',e=>console.log('page-error',e.message))
  return p
 }
 const p=await page()
 const shot=async name=>{await p.waitForTimeout(175);await p.screenshot({path:name+'.png'})}
 const act=name=>p.locator('[data-action="'+name+'"]:visible').first().click()
 const yes=()=>p.locator('#confirm [value=yes]').click()
 const idle=()=>p.waitForFunction(()=>!busy&&!Phone.state().syncing)
 const enter=async()=>{await p.goto(url);await p.fill('#pair [aria-label=配对码]',code);await p.click('#pair button');await p.waitForSelector('.tile');await idle()}
 const stop=async()=>{await browser.close();server.closeAllConnections();server.close()}
 const api=async(path,method='GET',data)=>{const res=await fetch(url+'/api/'+path,{method,headers:{'Content-Type':'application/json'},body:data&&JSON.stringify(data)});if(!res.ok)throw Error(path+' '+res.status);return res.json()}
 const state=()=>p.evaluate(async()=>{const s=Phone.state();return {n:s.local?.book.recipes.length,trash:s.local?.book.trash.length,source:s.local?.source,first:s.local?.book.recipes[0]?.title,issue:s.issue,target:!!s.target,auth:s.auth,conflict:!!s.conflict,pending:s.local?.pending.length,previous:await Phone.hasPrevious()}})
 return {browser,context,p,page,url,code,shot,act,yes,idle,enter,stop,api,state}
}
