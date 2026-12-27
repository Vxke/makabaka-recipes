'use strict'
const Background=(()=>{
 const available=!Modes.solo&&Phone.active&&/MakabakaAndroid\/(?:1\.(?:[5-9]|\d{2,})|[2-9]\d*)/.test(navigator.userAgent)
 let settings,showOnReady=false,reported='',saving=false,pc,timeout
 const labels={synced:'已同步',idle:'两端内容一致',conflict:'有修改需要核对',pair:'请重新配对',confirm:'请核对菜谱本',unpaired:'等待配对',retry:'电脑暂未连接，将自动重试',busy:'手机有新修改，稍后重试',error:'检查未完成，请打开同步中心'}
 const toggle=(action,label,on,disabled=false)=>`<button type="button" data-action="auto-${action}" role="switch" class="auto-switch" aria-label="${esc(label)}" aria-checked="${!!on}" ${disabled?'disabled':''}><span></span></button>`
 const row=(action,label,summary,value,disabled)=>`<div class="auto-row"><div><b>${label}</b><small>${summary}</small></div>${toggle(action,label,value,disabled)}</div>`
 const send=(type,fields={})=>available&&Offline.send({type,...fields})
 function infoRequest(){
  if(!available)return
  send('bgInfo')
 }
 function connected(pending){
  if(!available||!token)return
  if(!info?.syncTarget)return
  const name=pending?'pending':'connected'
  if(reported!==name&&send('bgConnected',{pending}))reported=name
 }
 function pending(){
  if(token&&send('bgPending'))reported='change'
 }
 function unpair(){
  reported=''
  send('bgUnpair')
 }
 function attached(){
  if(Modes.solo){Offline.send({type:'bgUnpair'});return}
  if(!available)return
  reported=''
  infoRequest()
  const state=Phone.state()
  if(token&&state.auth&&state.local&&!state.local.paused&&!state.target&&!state.conflict)connected(!!state.local.pending.length)
 }
 function received(data){
  if(!available)return
  if(data.enabled&&!data.scheduled||data.lastAt!==settings?.lastAt&&['conflict','confirm','pair','unpaired'].includes(data.lastStatus))reported=''
  clearTimeout(timeout)
  saving=false
  settings=data
  if(data.openCenter)showOnReady=true
  display()
  openRequested()
 }
 function openRequested(){
  if(!showOnReady||!Phone.state().local||document.hidden)return
  if(busy||dirty||overlay||confirmBox.open||screen&&screen!=='sync-center'){
   if(screen||dirty||overlay||confirmBox.open){showOnReady=false;toast('请到同步中心核对菜谱，当前操作已保留')}
   else setTimeout(openRequested,200)
   return
  }
  showOnReady=false
  if(screen!=='sync-center')SyncUI.center()
 }
 function status(){
  if(!settings)return '正在读取系统设置'
  if(!settings.enabled)return '已关闭'
  if(!token)return '等待配对'
  if(Phone.state().auth&&!info?.syncTarget)return '请升级电脑端'
  if(!settings.scheduled)return '尚未安排'
  return '已开启'
 }
 function link(){
  return available?`<button type="button" class="auto-link" data-action="auto-settings">${ic('clock')}<strong>后台自动同步</strong><span id="auto-state">${status()}</span>${ic('chevron-right')}</button><div id="auto-hint" hidden></div>`:''
 }
 function display(){
  if($('#auto-state'))$('#auto-state').textContent=status()
  const hint=$('#auto-hint')
  if(hint){
   hint.hidden=!settings?.enabled||settings.permission||!settings.notifyConflict
   if(!hint.hidden)hint.innerHTML=`<div class="auto-permission">允许通知后，遇到同步冲突时会提醒你。${btn('auto-permission','允许通知')}</div>`
  }
  const box=$('#auto-panel')
  if(!box)return
  if(!settings){
   box.innerHTML=`<p>正在读取系统的后台任务设置。若一直没有结果，请重开安卓应用。</p>${btn('auto-check','重新读取','refresh-cw')}`
   return
  }
  const {enabled,permission,notifyConflict,notifySuccess,lastAt,lastStatus,scheduled,message}=settings
  const last=lastAt?new Date(lastAt).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false}):''
  const note=Modes.cloud?(enabled?'使用 Wi-Fi 或移动网络检查云端更新，实际时间由系统安排。':'仍可打开应用手动检查更新。'):enabled&&scheduled?'连接 Wi-Fi 后尝试同步，约每 15 分钟检查一次。':enabled?'请使用 1.8 电脑端，在家中 Wi-Fi 下完成配对和首次同步。':'仍可打开应用手动检查更新。'
  box.innerHTML=`<div class="auto-summary ${enabled&&scheduled?'on':''}"><div>${ic('refresh-cw')}后台同步${status()}</div>
   <p>${note}</p>${last?`<small>上次检查　${esc(last)} · ${esc(Phone.isReader()&&!Phone.canChange()&&['synced','idle'].includes(lastStatus)?'已检查菜谱更新':labels[lastStatus]||'已检查')}</small>`:'<small>还没有后台检查记录</small>'}</div>
  ${row('enabled','后台自动同步',Phone.isReader()&&!Phone.canChange()?'应用关闭时也会尝试获取菜谱更新。':'应用关闭时也会尝试同步菜谱、批注和分类。',enabled,saving)}
  <h3>通知偏好</h3>
  ${row('notifyConflict','需要核对时提醒','有冲突、换菜谱本或需要配对时通知。',notifyConflict,saving||!enabled)}
  ${row('notifySuccess','同步完成时提醒','仅在有内容更新时通知。',notifySuccess,saving||!enabled)}
  ${enabled&&!permission&&(notifyConflict||notifySuccess)?`<div class="auto-permission">系统通知未开启，同步仍会运行。${btn('auto-permission','允许通知')}</div>`:''}
  ${message?`<p role="status" class="auto-message">${esc(message)}</p>`:''}`
 }
 function page(){
  show('sync-background','后台自动同步',`<div class="content devices sync-page"><div id="auto-panel"></div>
  <p class="hint">${Modes.cloud?'云端更新不需要电脑开机，使用移动网络可能消耗流量。':'请连接可信的家庭 Wi-Fi，并让电脑端保持运行。'}休眠和系统省电策略可能延后同步。若在系统里强行停止了应用，请重新打开一次。</p>
  <div class="cluster">${btn('sync-center','返回同步中心','arrow-left')}${btn('auto-check','刷新状态','refresh-cw','plain')}</div><div class="error" hidden></div></div>`)
  display();infoRequest()
 }
 function autoStartBox(){
  return info.local?'<section id="pc-login" aria-live="polite"><p>正在读取启动设置…</p></section>':''
 }
 function addresses(){
  return info.urls.map(u=>`<code>${esc(u)}</code>`).join('')||'<p>暂未找到局域网地址，连上家庭网络后会自动更新。</p>'
 }
 function refreshAddresses(){
  const host=$('#pc-addresses')
  if(host&&info.local)host.innerHTML=addresses()
  const code=$('#pc-pair-code')
  if(code&&info.local&&code.textContent!==info.code)code.textContent=info.code||'暂不可用'
  const reader=$('#pc-reader-code')
  if(reader&&info.local&&reader.textContent!==info.readerCode)reader.textContent=info.readerCode||'暂不可用'
 }
 function drawPC(){
  const box=$('#pc-login')
  if(!box||!pc)return
  box.innerHTML=`${row('login','登录 Windows 时自动启动',!pc.supported?'当前不可用':pc.enabled?'已开启 · 仅当前 Windows 用户':'已关闭 · 仅当前 Windows 用户',pc.enabled,!pc.supported)}
   <p>${esc(pc.message||'登录时在后台启动菜谱服务，不自动打开网页。')}</p>`
 }
 async function loadPC(){
  const box=$('#pc-login')
  if(!box||!info.local)return
  try{
   const data=await network('autostart')
   if(box!==$('#pc-login'))return
   pc=data;drawPC()
  }catch(e){
   if(box===$('#pc-login'))box.innerHTML=`<p>${esc(e.message)}</p>${btn('auto-read','重新读取','refresh-cw')}`
  }
 }
 async function action(a,b){
  if(a==='auto-read')return loadPC()
  if(a==='auto-login'){
   if(!info.local||!pc?.supported)return
   const enabled=!pc.enabled
   if(!await ask(enabled?'登录后自动启动菜谱服务？':'关闭登录自启动？',enabled?
    '会为当前 Windows 用户添加一个启动快捷方式。每次登录后运行菜谱服务，已配对的手机可以连接。请只在可信家庭网络使用。':
    '将移除本程序的启动快捷方式。本次运行不受影响。',enabled?'开启自启动':'关闭自启动'))return
   b.disabled=true
   try{
    pc=await network('autostart','PUT',{enabled});drawPC()
    toast(pc.enabled?'已开启登录自启动':'已关闭登录自启动')
   }catch(e){await loadPC();throw e}
   return
  }
  if(!available)return
  if(a==='auto-settings')return page()
  if(a==='auto-check')return infoRequest()
  if(!settings||saving)return
  const key=a.slice(5)
  const config={enabled:settings.enabled,notifyConflict:settings.notifyConflict,notifySuccess:settings.notifySuccess}
  if(key in config)config[key]=!config[key]
  else if(key!=='permission')return
  const askPermission=key==='permission'||(!settings.permission&&key!=='enabled'&&config[key])
  if(!send('bgConfigure',{...config,requestPermission:!!askPermission}))throw Error('应用连接暂不可用，请重开后再试。')
  saving=true;display()
  clearTimeout(timeout)
  timeout=setTimeout(()=>{saving=false;display();infoRequest()},6000)
 }
 if(available)document.addEventListener('visibilitychange',()=>{if(!document.hidden){infoRequest();openRequested()}})
 return {available,attached,received,connected,pending,unpair,openRequested,link,autoStartBox,loadPC,addresses,refreshAddresses,action,infoRequest,reset(){reported=''}}
})()
