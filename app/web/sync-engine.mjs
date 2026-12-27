// Shared by the main screen and an APK-only JobService WebView.
// Keep the original 1.4 database. The id comparison and full write are one transaction.
import {loadCatalog,randomUUID,editCatalog} from './catalog.mjs'
import {mergeCatalog,same} from './merge.mjs'
export {mergeCatalog}
export const targetKey='mkbk-target-v15'
export const roleKey='mkbk-role-v16'
const device=globalThis.RecipeMode
const suffix=device?.scope?'-'+device.scope:''
const readerDb='makabaka-private-v16'+suffix
export function activeRole(){
 if(device?.role)return device.role
 return localStorage.getItem(roleKey)==='reader'?'reader':'admin'
}
export const purgeList=items=>[...new Set(items.map(x=>x.purgeId).filter(Boolean))]
export function rememberTarget(status){
 try{
  if(status.authorized&&status.libraryId&&/^[a-f0-9]{64}$/.test(status.syncTarget))
   localStorage.setItem(targetKey,JSON.stringify({id:status.libraryId,tag:status.syncTarget}))
  else if(status.authorized)localStorage.removeItem(targetKey)
 }catch{}
}
export function open(role='admin'){
 return new Promise((resolve,reject)=>{
  const req=indexedDB.open(role==='reader'?readerDb:'makabaka-phone-v14'+suffix,1)
  req.onupgradeneeded=()=>req.result.createObjectStore('library')
  req.onblocked=()=>reject(Error('请关闭其他菜谱页面再试'))
  req.onerror=()=>reject(Error('手机存储无法打开，请检查系统剩余空间和应用权限。'))
  req.onsuccess=()=>{
   const db=req.result
   db.onversionchange=()=>db.close()
   resolve(db)
  }
 })
}
export function read(db,key){
 return new Promise((resolve,reject)=>{
  const req=db.transaction('library').objectStore('library').get(key)
  req.onsuccess=()=>resolve(req.result)
  req.onerror=()=>reject(Error('读取手机菜谱失败。请重新打开应用，勿卸载或清除数据。'))
 })
}
export function stale(){
 return Object.assign(Error('手机内容刚刚更新，请核对后再试。'),{stale:true})
}
export function commit(db,expected,changes,keepPrevious=false,resetFlight=false,expectedAttempt){
 const next={...changes,id:randomUUID()}
 const reader=next.role==='reader'
 if(reader!==(db.name===readerDb)||reader!==!!next.personal||
    reader&&(next.pending.length||next.personal.libraryId!==next.book.libraryId))
  throw Error('身份与本机存储不一致，已阻止写入。请重新打开菜谱。')
 return new Promise((resolve,reject)=>{
  const tx=db.transaction('library','readwrite'),store=tx.objectStore('library')
  let mismatch=false
  tx.onabort=()=>reject(mismatch?stale():Error('手机保存失败，请检查剩余空间。原来的菜谱已保留。'))
  tx.oncomplete=()=>resolve(next)
  // A delayed foreground receipt must not clear a newer background flight,
  // even when that flight has not yet changed the visible snapshot.
  const flight=expectedAttempt?store.get('outgoing'):null
  const guard=store.get('id')
  guard.onsuccess=()=>{
   if(guard.result!==expected?.id||flight&&flight.result?.attempt!==expectedAttempt){mismatch=true;tx.abort();return}
   try{
    if(reader&&expected&&expected.book.libraryId!==next.book.libraryId){
     store.put(expected.personal,'personal:'+expected.book.libraryId)
     store.delete('personal:'+next.book.libraryId)
    }
    if(keepPrevious&&expected){
     if(reader)store.put(expected.personal,'previous:'+expected.book.libraryId)
     else store.put(expected,'previous')
    }
    if(resetFlight||!next.pending.length)store.delete('outgoing')
    store.put(next,'current')
    store.put(next.id,'id')
   }catch{tx.abort()}
  }
 })
}
const v4=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
export function head(data){
 const h=data.syncHistory
 if(!Array.isArray(h)||!h.length||h.length>512||!h.every(x=>typeof x==='string'&&v4.test(x))||new Set(h).size!==h.length)
  throw Error('无法核对同步历史。请核对菜谱服务版本，本机内容已保留。')
 return h[0]
}
export function clean(book,data){
 return {book,base:book,...(device?.cloud?{chain:data.syncHistory}:{}),pending:[],last:new Date().toISOString(),remoteRevision:data.revision,head:head(data)}
}
// Only the public snapshot is refreshed. The private collection never goes
// through the administrator's change queue, three-way merge or upload path.
export async function readerCopy(db,prior,data,book){
 if(db.name!==readerDb||data.role!=='reader'||!book.libraryId||book.trash.length||
    book.recipes.some(r=>r.favorite||r.records.length))throw Error('未收到普通用户的公开菜谱，已暂停更新。')
 const {emptyPersonal,reconcilePersonal}=await import('./personal.mjs')
 const prev=prior?.book.libraryId===book.libraryId?prior:null
 const saved=prev?.personal||await read(db,'personal:'+book.libraryId)||emptyPersonal(book.libraryId)
 return {...clean(book,data),role:'reader',personal:reconcilePersonal(book,saved),personalId:prev?.personalId||randomUUID()}
}
export function readReceipt(response,id,attempt){
 const book=loadCatalog(response)
 if(book.libraryId!==id||!response.revision||head(response)!==attempt)throw Error('未确认本次保存，请重新同步核对。')
 return clean(book,response)
}
function attemptId(){
 const bytes=crypto.getRandomValues(new Uint8Array(16))
 bytes[6]=(bytes[6]&15)|64
 bytes[8]=(bytes[8]&63)|128
 return Array.from(bytes,(b,i)=>([4,6,8,10].includes(i)?'-':'')+b.toString(16).padStart(2,'0')).join('')
}
// Store the exact phone snapshot *before* sending. It remains valid across a
// WebView restart and later edits. Competing foreground/background attempts
// must compare both the current library and the last in-flight attempt.
function stage(db,prior,previous,flight){
 return new Promise((resolve,reject)=>{
  const tx=db.transaction('library','readwrite'),store=tx.objectStore('library')
  let mismatch=false
  tx.onabort=()=>reject(mismatch?stale():Error('未能保存同步进度，请检查手机空间。未发送本轮修改。'))
  tx.oncomplete=()=>resolve()
  const id=store.get('id'),old=store.get('outgoing')
  old.onsuccess=()=>{
   if(id.result!==prior.id||old.result?.attempt!==previous?.attempt){mismatch=true;tx.abort();return}
   try{store.put(flight,'outgoing')}catch{tx.abort()}
  }
 })
}
// A known ancestor proves continuity even after a PC restart. An older app
// has no checkpoint: adopt only an identical baseline without confirmation.
export function continuous(prior,data,remote){
 const current=head(data)
 if(!prior.pending.length&&prior.head===current&&!same(prior.book,remote))return false
 return prior.head?data.syncHistory.includes(prior.head):same(prior.base,remote)
}
function confirmedBase(sent,remote){
 // Server stamps receipt time. A restored item belongs to this deletion
 // only if both ends still refer to the same deletion event.
 const archived=new Map(remote.trash.map(x=>[x.id,x]))
 return {...sent,trash:sent.trash.map(x=>{
  const next=archived.get(x.id)
  if(!next||!x.deletionId||next.deletionId!==x.deletionId)return x
  const fields=({version,updatedAt,createdAt,...rest})=>rest
  return same(fields(x.recipe),fields(next.recipe))?next:x
 })}
}
export function remaining(prior,sent,receipt){
 return {...prior,base:confirmedBase(sent.book,receipt.book),pending:prior.pending.slice(sent.pending.length),
  remoteRevision:'',last:receipt.last,head:receipt.head}
}
// Only a server-confirmed attempt advances the common ancestor. If the same
// revision is still writable and there are later local edits, first make the
// old request ineligible by advancing the server revision without changing data.
// Offline deletions can outlive the local 30-day trash window. A live
// cloud recipe must still pass through the cloud trash on the first upload.
export function cloudCatalog(remote,catalog){
 const incoming=loadCatalog(catalog)
 const seen=new Set([...incoming.recipes,...incoming.trash].map(x=>x.id))
 const missing=new Set(remote.recipes.filter(x=>!seen.has(x.id)).map(x=>x.id))
 if(!missing.size)return incoming
 const removed=editCatalog(remote,{action:'deleteRecipes',ids:[...missing]})
 const preserved=removed.trash.filter(x=>missing.has(x.id))
 return loadCatalog({...incoming,trash:[...preserved,...incoming.trash]})
}
export async function prepare(db,prior,data,remote,choices={}){
 if(db.name===readerDb||prior.personal||data.role==='reader')throw Error('普通用户只能接收公共菜谱。')
 const flight=await read(db,'outgoing')
 const current=head(data)
 if(!prior.pending.length)return {receipt:clean(remote,data)}
 let anchor=flight?.anchor
 if(flight){
  if(flight.libraryId!==remote.libraryId)return {review:true}
  if(data.syncHistory.includes(flight.attempt)){
   if(flight.id===prior.id)return {receipt:clean(remote,data),attempt:flight.attempt}
   anchor={base:confirmedBase(flight.book,remote),skip:flight.count}
  }else if(!data.syncHistory.includes(flight.head))return {review:true}
  else if(flight.revision===data.revision&&flight.id!==prior.id){
   return {fence:true,payload:{libraryId:remote.libraryId,revision:data.revision,attempt:attemptId(),catalog:remote,purgeIds:[]}}
  }
 }
 const {catalog,conflicts}=mergeCatalog(anchor?.base||prior.base,prior.book,remote,choices)
 if(conflicts.length)return {conflicts}
 const reuse=flight?.revision===data.revision
 const attempt=reuse?flight.attempt:attemptId()
 const payload={libraryId:remote.libraryId,revision:data.revision,catalog:device?.cloud?cloudCatalog(remote,catalog):loadCatalog(catalog),attempt,
  purgeIds:purgeList(prior.pending.slice(anchor?.skip||0))}
 await stage(db,prior,flight,{attempt,libraryId:remote.libraryId,head:current,revision:data.revision,
    id:prior.id,book:prior.book,count:prior.pending.length,anchor})
 return {payload}
}
// Never transfer content or credentials until the known cookbook tag has been seen.
// This catches address reuse. It does not replace a trusted local network.
export async function backgroundExchange(request,credentials){
 let db
 try{
  const token=credentials()
  if(!token)return 'unpaired'
  const target=device?.target||JSON.parse(localStorage.getItem(targetKey)||'null')
  const role=activeRole()
  db=await open(role)
  const prior=await read(db,'current')
  if(!prior)return 'unpaired'
  const id=prior.book.libraryId
  if(prior.paused||!id||target?.id!==id||!/^[a-f0-9]{64}$/.test(target.tag))return 'confirm'
  const unchanged=async()=>credentials()===token&&activeRole()===role&&(device?.target?device.active():localStorage.getItem(targetKey)===JSON.stringify(target))&&await read(db,'id')===prior.id
  const probe=await request('status',null)
  if(probe.syncTarget!==target.tag)return 'confirm'
  if(!await unchanged())return 'busy'
  const status=await request('status',token)
  if(!status.authorized||status.role!==role)return 'pair'
  if(status.libraryId!==id||status.syncTarget!==target.tag)return 'confirm'
  if(!status.revision||!status.syncHead)return 'error'
  if(!await unchanged())return 'busy'
  if(prior.head===status.syncHead&&prior.remoteRevision===status.revision&&!prior.pending.length)return 'idle'
  const data=await request('recipes',token)
  const remote=loadCatalog(data)
  if(remote.libraryId!==id||data.role!==role||!data.revision)return 'confirm'
  if(!await unchanged())return 'busy'
  if(!continuous(prior,data,remote))return 'confirm'
  if(role==='reader'){
   const next=await readerCopy(db,prior,data,remote)
   if(!await unchanged())return 'busy'
   await commit(db,prior,{...next,background:true})
   return same(prior.book,remote)?'idle':'synced'
  }
  const result=await prepare(db,prior,data,remote)
  if(result.review)return 'confirm'
  if(result.conflicts)return 'conflict'
  let receipt=result.receipt
  if(!receipt){
   if(!await unchanged())return 'busy'
   const response=await request('sync',token,result.payload)
   if(result.fence)return 'retry'
   receipt=readReceipt(response,id,result.payload.attempt)
  }
  if(!await unchanged())return 'busy'
  await commit(db,prior,{...receipt,background:true},false,false,result.payload?.attempt||result.attempt)
  return !prior.pending.length&&same(prior.book,receipt.book)?'idle':'synced'
 }catch(e){
  if(e.stale)return 'busy'
  if(e.status===401||e.status===403)return 'pair'
  if(e.code==='LIBRARY_MISMATCH')return 'confirm'
  if(e.connection||e.status===409||e.status===429||e.status>=500)return 'retry'
  return 'error'
 }finally{db?.close()}
}

