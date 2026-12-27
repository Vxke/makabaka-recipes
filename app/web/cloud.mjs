// 单个 Supabase 项目对应一本家庭菜谱。密钥只发给用户确认过的项目 RPC。
import {loadCatalog,randomUUID} from './catalog.mjs'
const tokenPattern=/^[0-9a-f]{64}$/
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const error=(message,status=400)=>Object.assign(Error(message),{status})
export function credentials({url,key,secret,role='admin',reader=''}) {
 const host=/^https:\/\/([a-z0-9]{20})\.supabase\.co\/?$/.exec(String(url).trim())
 if(!host)throw error('请粘贴项目的 HTTPS 地址，例如 https://abcdefghijklmnopqrst.supabase.co')
 key=String(key).trim()
 if(!/^sb_publishable_[A-Za-z0-9_-]{12,192}$/.test(key))throw error('仅支持 sb_publishable_ 开头的 Publishable key。请勿填写数据库密码或服务端密钥。')
 if(!['admin','reader'].includes(role)||!tokenPattern.test(secret)||reader&&(!tokenPattern.test(reader)||reader===secret||role!=='admin'))throw error('请核对开通脚本生成的网页密钥和手机密钥，两者不能相同。')
 return {url:'https://'+host[1]+'.supabase.co',key,secret,role,...(reader?{reader}:{})}
}
export function readInvite(raw){
 const [v,ref,key,secret,...extra]=String(raw).trim().split('.')
 if(v!=='MKBK17'||extra.length||!/^[a-z0-9]{20}$/.test(ref))throw error('请粘贴网页端生成的完整手机连接码，开头为 MKBK17。')
 return credentials({url:'https://'+ref+'.supabase.co',key,secret,role:'reader'})
}
function audience(config){
 const {url,key,reader}=credentials(config)
 return credentials({url,key,secret:reader,role:'reader'})
}
export async function invite(config){
 const reader=audience(config)
 const verified=await rpc(reader,'status')
 if(verified.empty||verified.syncTarget!==config.syncTarget||verified.libraryId!==config.libraryId)throw error('手机密钥与当前云端菜谱不匹配。')
 if(verified.mobileChanges!==true)throw error(verified.mobileChanges===false?
  '当前手机密钥只允许查看。请用升级时保存的 reader_token 重新连接原项目，再生成手机连接码。':
  '云端未返回手机写入权限。若仍使用 1.7 脚本，请先备份，在原项目执行新版 cloud/init.sql，再用返回的新手机密钥重新连接。')
 return ['MKBK17',reader.url.slice(8,28),reader.key,reader.secret].join('.')
}
function cleanWrite(config,action,body){
 const mobile=config.role==='reader'&&action==='sync'&&body?.mobileChanges===true
 if((!mobile&&config.role!=='admin')||!body||body.personal||body.catalog?.personal||!body.catalog?.libraryId||
    body.catalog.libraryId!==body.libraryId||!uuid.test(body.attempt)||
    (action==='sync'?!uuid.test(body.revision):body.revision!==''))throw error('身份或同步版本不匹配，未发出修改。',403)
 if(action==='sync'&&(!config.libraryId||body.libraryId!==config.libraryId))throw error('云端菜谱本已变化，已暂停上传。',403)
 const catalog=loadCatalog(body.catalog)
 if(mobile){
  if(body.catalog.promptSettings||body.purgeIds?.length||catalog.trash.length||
   catalog.recipes.some(r=>r.favorite||r.records.length||r.sourceUrl))throw error('不能上传包含私人内容的手机副本。',403)
  delete catalog.promptSettings
 }
 return {libraryId:body.libraryId,revision:body.revision,attempt:body.attempt,
  catalog,purgeIds:body.purgeIds||[],...(mobile?{mobileChanges:true}:{})}
}
export async function rpc(config,action,payload){
 const {url,key,secret,role}=credentials(config)
 if(!['status','recipes','init','sync'].includes(action))throw error('不支持的云端操作。')
 const write=action==='init'||action==='sync'
 const request=JSON.stringify({p_token:secret,p_action:action,p_payload:write?cleanWrite(config,action,payload):null})
 if(write&&new TextEncoder().encode(request).length>32*1024*1024)throw error('本次上传超过 32 MiB，请先导出备份，再减少照片和回收站内容。本机修改已保留。',413)
 const ctrl=new AbortController()
 const timer=setTimeout(()=>ctrl.abort(),action==='status'?15000:100000)
 let result,res
 try{
  res=await fetch(url+'/rest/v1/rpc/mkbk_sync',{method:'POST',redirect:'error',credentials:'omit',cache:'no-store',referrerPolicy:'no-referrer',
   headers:{apikey:key,'Content-Type':'application/json'},body:request,signal:ctrl.signal})
  if(res.ok)result=await res.json()
 }catch{
  throw Object.assign(Error('暂时连不上云端，请检查网络和项目运行状态，稍后再试。'),{connection:true})
 }finally{clearTimeout(timer)}
 if(!res.ok){
  const message=({401:'请核对项目地址和 Publishable key。',403:'项目拒绝了连接，请检查 API 权限。',404:'未找到同步接口，请先在项目的 SQL Editor 执行 init.sql。',413:'云端拒绝大文件，请导出备份并减少照片。',429:'请求过于频繁，稍后自动重试。'})[res.status]
  throw error(message||'云端服务暂不可用，请检查项目是否已暂停。',res.status)
 }
 if(result?.error)throw error(({401:'云端令牌已失效，请重新连接或索取新连接码。',403:'当前身份无权执行此操作。',409:'云端刚有变化，请重新核对。',413:'超出整本上传限制，请先导出备份并减少照片。'})[result.status]||'云端未接受本次数据，请检查版本和菜谱内容。',Number(result.status)||400)
 if(result?.role!==role)throw error(role==='reader'?'连接码必须使用手机密钥。':'请使用开通时得到的网页密钥。',403)
 if(!tokenPattern.test(result.syncTarget)||config.syncTarget&&config.syncTarget!==result.syncTarget||
   config.libraryId&&config.libraryId!==result.libraryId)throw Object.assign(error('云端项目或菜谱本已变化，请核对项目后重新连接。',403),{code:'LIBRARY_MISMATCH'})
 if(action==='status'&&result.authorized!==true)throw error('云端未授权，请重新连接。',401)
 if(!result.empty&&(!uuid.test(result.revision)||!result.libraryId||(action==='status'?result.syncHead:result.syncHistory?.[0])!==result.revision))throw error('云端版本信息不完整。未修改本机内容。')
 if(action!=='status'&&(result.schema!==2||!Array.isArray(result.recipes)))throw error('收到的云端菜谱格式不正确，已保留本机原件。')
 if(role==='reader'&&action!=='status'&&(result.trash?.length||result.recipes.some(x=>x.records?.length||x.favorite||x.sourceUrl)))throw error('请检查云端项目权限，手机只接收公开内容。',403)
 return result
}
export async function connect(raw,seed,confirm){
 const cfg=credentials(raw)
 let status=await rpc(cfg,'status')
 if(cfg.reader){
  const r=await rpc(audience(cfg),'status')
  if(r.syncTarget!==status.syncTarget||r.libraryId!==status.libraryId)throw error('手机密钥所属项目不一致。')
 }
 if(status.empty){
  if(cfg.role!=='admin')throw error('网页端还没有发布菜谱，请稍后再连接。')
  const catalog=loadCatalog(await seed())
  catalog.libraryId||=randomUUID()
  if(!await confirm(catalog))return null
  const result=await rpc({...cfg,syncTarget:status.syncTarget},'init',{revision:'',attempt:randomUUID(),libraryId:catalog.libraryId,catalog,purgeIds:[]})
  if(result.libraryId!==catalog.libraryId)throw error('无法确认初始化结果，请重连。')
  status=result
 }
 // A newly entered view-only code must override an older writable cache
 // even if the phone goes offline between verification and the first pull.
 return {...cfg,libraryId:status.libraryId,syncTarget:status.syncTarget,
  ...(cfg.role==='reader'?{mobileChanges:status.mobileChanges===true}:{})}
}

