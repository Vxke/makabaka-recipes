'use strict'
// One native port for template export, read-only snapshots and screen wake.
const Offline=(()=>{
 const supported=android&&/MakabakaAndroid\/(?:1\.(?:[3-9]|\d{2,})|[2-9]\d*)/.test(navigator.userAgent)
 const storageKey='mkbk-auto-offline'
 let port,state,automatic=true,requested='',lost=false,waiting=false,lastError='',syncTimer=0
 try{automatic=localStorage.getItem(storageKey)!=='off'}catch{}
 const readOnly=!!navigator.userAgent.includes('MakabakaOffline/')
 const available=()=>state?.available===true
 function send(data){
  if(!port)return false
  try{port.postMessage(JSON.stringify(data));return true}catch{return false}
 }
 function keepAwake(enabled){return supported&&send({type:'keepAwake',enabled:!!enabled})}
 function setAuto(value){
  automatic=value
  try{localStorage.setItem(storageKey,automatic?'on':'off')}catch{}
 }
 function request(force=false){
  if(Phone.active)return
  clearTimeout(syncTimer)
  if(!supported||!port||!state||!info?.authorized||info.local||info.offline||readOnly||!token||!revision||waiting||lost)return
  if(!force&&(!automatic||requested===revision||state.revision===revision&&available()))return
  if(state.status==='syncing')return
  waiting=true
  requested=revision
  lastError=''
  if(!send({type:'syncOffline',revision})){
   waiting=false
   lastError='请重新打开应用后重试。'
  }
  refresh()
 }
 function schedule(){
  if(Phone.active)return
  clearTimeout(syncTimer)
  if(supported&&!info?.offline&&automatic)syncTimer=setTimeout(()=>request(),450)
 }
 window.addEventListener('message',event=>{
  if(!android||window!==window.top||event.data!=='makabaka:template-port'||event.ports.length!==1)return
  port?.close()
  port=event.ports[0]
  port.onmessage=e=>{
   let data
   try{data=JSON.parse(e.data)}catch{return}
   if(data?.type==='backupResult'){SyncUI.received(data);return}
   if(data?.type==='bgState'){Background.received(data);return}
   if(data?.type==='saveTemplateResult'){Prompts.announce(data.message);return}
   if(data?.type!=='offlineState')return
   state=data
   waiting=state.status==='syncing'
   lastError=state.status==='error'?state.message||'更新失败，请重试。':''
   refresh()
   if(!waiting&&!lastError)schedule()
  }
  if(supported&&!Phone.active)send({type:'offlineInfo'})
  if(Phone.active)Background.attached()
 })
 function stamp(){
  const time=new Date(state?.savedAt||info?.generatedAt||'')
  return Number.isFinite(time.valueOf())?time.toLocaleString('zh-CN',{year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false}):''
 }
 function pairNotice(){
  if(Phone.active)return SyncUI.start()
  return supported?`<p class="hint off-pair">配对后默认在本机保存菜谱、照片和实践记录，可在设备与存储关闭。</p><div id="off-pair" hidden>${btn('off-open','查看离线副本','book-open')}</div>`:''
 }
 function deviceCard(){
  if(Phone.active||!supported||info.local)return ''
  return '<section id="off-card"></section>'
 }
 function refresh(){
  if(Phone.active)return
  const banner=$('#offline-banner')
  const offline=info?.offline
  if($('#off-pair'))$('#off-pair').hidden=!available()
  if(offline||lost){
   const action=offline?btn('off-reconnect','重新连接','refresh-cw'):available()?btn('off-open','打开副本','book-open'):btn('retry','重试','refresh-cw')
   banner.hidden=false
   banner.innerHTML=`${ic(offline?'book-open':'wifi-off')}<div><b>${offline?'离线菜谱 · 只读':'电脑连接已中断'}</b><span>${offline?'更新于 '+esc(stamp()):available()?'本机有离线副本':'可继续阅读已打开的菜谱'}</span></div>${action}`
  }else banner.hidden=true
  const card=$('#off-card')
  if(!card)return
  const pending=waiting||state?.status==='syncing'
  const label=lastError?'更新失败':pending?'正在同步…':!state?'正在检查…':!available()?'尚无副本':state.revision===revision?'已是最新':'有新内容'
  card.innerHTML=`<h3>${ic('book-open')}手机离线副本<small>${label}</small></h3>
   <p>${available()?'上次保存于 '+esc(stamp()):'保存后，电脑关机也能查看菜谱。'}</p>
   <p class="hint">副本含照片、注解和实践记录，只能阅读。提示词和模型密钥不随副本保存。</p>
   <label class="checkbox"><input id="off-auto" type="checkbox" ${automatic?'checked':''}>连接后自动更新副本</label>
   ${lastError?`<div class="off-warn" role="status">${esc(lastError)}</div>`:''}
   <div class="cluster">${btn('off-sync','立即更新','refresh-cw')}${available()?btn('off-open','离线查看','book-open')+btn('off-clear','清除副本','trash-2'):''}</div>`
  card.querySelector('[data-action=off-sync]').disabled=pending||!state||lost
 }
 function adopt(){
  document.body.classList.toggle('offline',!!info.offline)
  refresh()
  schedule()
 }
 function disconnected(){lost=true;refresh()}
 function connected(){
  const retry=lost
  lost=false
  if(retry){requested='';schedule()}
  if(retry||info.offline)refresh()
 }
 function unpaired(){
  clearTimeout(syncTimer)
  if(supported)send({type:'unpaired'})
  state=null;requested='';waiting=false
  setAuto(true)
 }
 function settings(){
  show('settings','离线菜谱',`<div class="content devices"><h3>${ic('book-open')}已保存 ${recipes.length} 道菜谱</h3>
   <p>最后更新于 ${esc(stamp())}</p><p>可搜索菜谱、看实践记录、使用做饭模式和计时器。编辑与同步需要连接电脑。</p>
   <div class="cluster">${btn('off-reconnect','重新连接电脑','refresh-cw','primary')}</div><div class="error" hidden></div></div>`)
 }
 const allowed=a=>['home','favorites','clear','filter','detail','random','cook','settings','connection','rec-list','rec-photo','rec-back'].includes(a)
 async function action(a){
  if(a==='off-sync')return request(true)
  if(a==='off-clear'){
   if(!await ask('清除这台手机上的副本？','同时关闭自动更新，电脑上的菜谱不会删除。','清除副本',true))return
   setAuto(false);clearTimeout(syncTimer);requested=''
   if(!send({type:'clearOffline'}))throw Error('暂时无法清除，请重启应用后重试。')
   refresh()
  }
  if(a==='off-open'&&!send({type:'openOffline'}))throw Error('离线副本暂不可用，请重启应用。')
  if(a==='off-reconnect'&&!send({type:'reconnect'}))throw Error('请重新打开应用连接电脑。')
 }
 document.addEventListener('change',e=>{
  if(e.target.id!=='off-auto')return
  setAuto(e.target.checked)
  requested=''
  if(automatic)request()
 })
 return {adopt,send,connected,disconnected,refresh,unpaired,keepAwake,pairNotice,deviceCard,settings,allowed,action}
})()

