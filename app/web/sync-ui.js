'use strict'
const SyncUI=(()=>{
 let sending,viewKey='',shownConflict,restoreRevision,trashRevision
 const stamp=value=>value?new Date(value).toLocaleString('zh-CN',{year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false}):'尚未同步'
 const withId=(act,id,title,style='')=>`<button class="btn ${style}" type="button" data-action="sync-${act}" data-id="${esc(id)}">${title}</button>`
 const fileInput=()=>`<input type="file" accept=".json,application/json" id="sync-file" hidden>${btn('sync-load','从备份恢复','hard-drive')}`
 const pairFields=()=>`<div class="sync-trust"><input name="device" maxlength="40" aria-label="设备名称" placeholder="设备名称（选填）"><label class="checkbox"><input name="remember" type="checkbox" ${Phone.active?'checked':''}>信任此设备，电脑重启后自动连接</label><small>仅在自己的设备上勾选。可在电脑端撤销授权。</small></div>`
 function start(){
  if(Phone.isReader())return '<p class="hint">请用普通用户码连接原菜谱本，再恢复个人备份。</p>'
  return `<div class="sync-start"><p class="hint">电脑没开？可以先用手机记菜谱，连接后再合并。</p><div class="cluster">${btn('sync-create','先在手机上用','smartphone')}${fileInput()}</div></div>`
 }
 function stateText(){
  const {local,online,auth,issue,conflict,target,syncing}=Phone.state()
  const count=local.pending.length
  if(Modes.solo)return {title:'单机模式',note:android?'只保存在这部手机':'只保存在当前浏览器',ok:true}
  if(Modes.cloud){
   const pair=online&&!auth,paused=!!(target||local.paused)
   const title=pair?'云端连接已失效':paused?'等待核对菜谱本':conflict?'有 '+conflict.items.length+' 处需要核对':issue?'更新未完成':!online?'云端离线 · 本机副本':count?count+' 项修改待同步':syncing?'正在检查云端':Phone.isReader()?'云端菜谱已更新':'已同步到云端'
   const note=issue||(pair?'请重新连接，原数据已保留':paused?'核对后再更新本机副本':conflict?'请选择要保留的内容':Phone.isReader()?'仅接收更新，个人资料保存在本设备':!online||count?'修改保存在本机，联网后自动重试':'上次同步 '+stamp(local.last))
   return {title,note,pair,paused,ok:!issue&&!pair&&!paused&&!conflict&&online&&!count}
  }
  const pair=online&&!auth
  const paused=target||local.paused
  if(Phone.isReader()){
   const title=pair?'请重新配对':paused?'待核对公共菜谱':issue?'更新未完成':!online?'离线查看':syncing?'正在检查公共菜谱':'公共菜谱已更新'
   const note=pair?'原有个人资料仍在本设备':paused?'确认后再更新本机公共副本':issue?'请在同步中心查看原因':android?'个人资料只保存在这部手机':'个人资料只保存在当前浏览器'
   return {title,note,pair,paused,ok:online&&!pair&&!paused&&!issue}
  }
  if(paused&&!pair&&!(online&&auth&&target)){
   return {title:'已保存在手机',note:online?'连上电脑后再确认同步方式':'电脑离线 · 连上后再确认同步方式',pair,paused,ok:false}
  }
  const title=pair?'电脑需要配对':paused?'等待确认菜谱本':conflict?'有 '+conflict.items.length+' 处需要核对':issue?'同步暂未完成':count?count+' 项修改待同步':!online?'已保存在手机':syncing?'正在核对更新':'已同步到电脑'
  const note=pair?'手机内容已保留，配对后继续':paused?'确认后才会同步到电脑':conflict?'核对两边的修改后再同步':issue?'请在同步中心查看原因':!online?'电脑离线 · 连接后自动同步':count?'已保存到手机 · '+(syncing?'正在同步':'稍后自动同步'):'上次同步 '+stamp(local.last)
  return {title,note,pair,paused,ok:!issue&&!pair&&!paused&&!conflict&&online&&!count}
 }
 function tools(){
  if(Phone.isReader())return btn('sync-center','同步与个人备份','refresh-cw','primary')
  return `<div class="sync-tools">${Phone.active?btn('sync-center',Modes.solo?'本机备份':Modes.cloud?'同步与备份':'同步与手机备份','refresh-cw','primary'):''}${btn('sync-trash','回收站','trash-2')}${info.local?btn('sync-backups','自动备份','hard-drive')+(info.solo?'':btn('sync-devices','授权设备','smartphone')):''}</div>`
 }
 function refresh(){
  const {local,online,auth,conflict,target,syncing,issue}=Phone.state()
  if(!local)return
  const {title,note,pair,paused,ok}=stateText()
  const banner=$('#offline-banner')
  banner.hidden=false;banner.classList.toggle('synced',!!ok)
  banner.innerHTML=`${ic(ok?'check':!online?'wifi-off':'refresh-cw')}<div><b>${esc(title)}</b><span>${esc(note)}</span></div>${btn('sync-center',conflict?'去核对':Modes.solo?'本机备份':'同步中心')}`
  if(Modes.device)statusLabel(Modes.solo?'单机模式':ok?'云端同步':'本机副本',ok?'ok':'cached')
  else if(Phone.isReader())statusLabel(ok?'已连接':online?'待核对':'本机副本',ok?'ok':'cached')
  else statusLabel(ok?'已同步':!online?'手机存储':'待同步',ok?'ok':'cached')
  const box=$('#sync-box')
  const key=JSON.stringify([local.id,online,auth,issue,conflict?.revision,conflict?.items.map(x=>x.key),target?.id,target?.revision])
  refreshTrash()
  if(!box||Modes.solo)return
  if($('#last-synced'))$('#last-synced').textContent=local.last?'上次同步 '+stamp(local.last):'还没有完成过同步'
  if(key!==viewKey){
   viewKey=key;shownConflict=conflict
   const q=local.pending
   if(Phone.isReader()){
    const entries=local.personal.entries
    const total=key=>entries.reduce((sum,item)=>sum+item[key].length,0)
    box.innerHTML=`<section class="sync-summary ${ok?'done':''}"><div>${ic(ok?'check':online?'refresh-cw':'wifi-off')}<strong>${esc(title)}</strong></div>
      <p>${esc(issue||note)}</p><small>${local.book.recipes.length} 道公共菜谱 · ${entries.filter(e=>e.favorite).length} 道收藏 · ${total('notes')} 条批注 · ${total('records')} 条心得</small>
      <div class="cluster">${btn('sync-now','检查更新','refresh-cw')}${pair?btn('sync-pair',Modes.cloud?'重新连接':'重新配对','smartphone','primary'):''}</div></section>
      ${paused&&online&&auth&&target?`<section class="sync-choice"><h3>确认公共菜谱本</h3><p>${esc(target.reason)} ${Modes.cloud?'云端':'电脑'}有 ${target.count} 道，当前副本有 ${local.book.recipes.length} 道。</p>${btn('sync-replace',Modes.cloud?'使用云端的公共菜谱':'使用电脑的公共菜谱','','primary')}</section>`:''}`
   }else box.innerHTML=`<section class="sync-summary ${ok?'done':''}"><div>${ic(ok?'check':online?'refresh-cw':'wifi-off')}<strong>${esc(title)}</strong></div>
    <p>${esc(issue||note)}</p><small>${local.book.recipes.length} 道菜谱 · ${q.length} 项待同步</small>
    <div class="cluster">${btn('sync-now','立即同步','refresh-cw')}${pair?btn('sync-pair',Modes.cloud?'重新连接':'重新配对','smartphone','primary'):''}</div></section>
    ${paused&&online&&auth&&target?`<section class="sync-choice"><h3>确认要同步的菜谱本</h3><p>${esc(target.reason)}。${Modes.cloud?'云端':'电脑'}有 ${target.count} 道，本机有 ${local.book.recipes.length} 道。合并会保留双方独有内容，遇到冲突再逐项选择。也可只使用${Modes.cloud?'云端':'电脑'}内容，并在本机保留一份替换前的副本。</p><div class="cluster">${btn('sync-merge',Modes.cloud?'合并到云端':'合并到这台电脑','','primary')}${btn('sync-replace',Modes.cloud?'改用云端版本':'改用电脑版本')}</div></section>`:''}
    ${conflict?conflicts(conflict):''}
    ${q.length?`<h3>待同步的修改<small>${q.length} 项</small></h3><div class="sync-queue">${q.slice(-50).reverse().map(x=>`<div><b>${esc(x.label)}</b><small>${esc(stamp(x.at).slice(5))}</small></div>`).join('')}</div>${q.length>50?'<small>显示最近 50 项，同步时会处理所有修改。</small>':''}`:''}`
  }
  const now=$('[data-action="sync-now"]')
  if(now){now.disabled=syncing;now.textContent=syncing?(Phone.isReader()?'正在检查…':'正在同步…'):Phone.isReader()?'检查更新':'立即同步'}
  if($('#sync-box strong'))$('#sync-box strong').textContent=title
 }
 function center(){
  viewKey=''
  if(Phone.isReader()){
   show('sync-center','同步与个人备份',`<div class="content devices sync-page">
    <div id="sync-box"></div>${Background.link()}
    <h3>${ic('hard-drive')}我的个人备份</h3>
    <p>只保存我的收藏、步骤批注、实践记录和照片。公共菜谱由管理员维护，个人资料不会上传。</p>
    <div class="cluster">${btn('sync-export','导出个人备份','download','primary')}${fileInput()}</div>
    <div id="sync-progress" role="status"></div><div id="sync-previous"></div>
    <p class="hint">备份是明文 JSON。换设备时，先以普通用户身份连接同一本公共菜谱，再从备份恢复。请在卸载或清除本机数据前另存一份。</p>
    <h3>${ic('monitor')}公共菜谱来源</h3><code>${esc(Modes.source())}</code><p id="last-synced"></p>
    <div class="cluster">${Modes.cloud?Modes.link():`${token?btn('sync-unpair','断开配对','smartphone'):''}${changeComputer}`}</div>
    <div class="error" hidden></div></div>`)
  }else show('sync-center',Modes.solo?'本机备份':Modes.cloud?'云端同步与备份':'同步与手机备份',`<div class="content devices sync-page">
  <div id="sync-box"></div>${Background.link()}
  <h3>${ic('hard-drive')}${Modes.device?'本机独立备份':'手机独立备份'}</h3><p>离线也能导出。包含未同步的修改、封面、步骤注解、实践照片、分类、提示词和回收站，不含配对凭据和模型密钥。</p>
  <div class="cluster">${btn('sync-export','导出备份','download','primary')}${fileInput()}</div>
  <div id="sync-progress" role="status"></div><div id="sync-previous"></div>
  <p class="hint">备份为明文 JSON，请存放在安全位置。换机或卸载前请先导出，并另存到安全的位置。</p>
  ${Modes.device?`${Modes.backupText()}${Modes.cloud?'<h3>云端项目</h3><code>'+esc(Modes.source())+'</code><p id="last-synced"></p>':''}${Modes.card()}`:`<h3>${ic('monitor')}同步电脑</h3><code>${esc(Modes.source())}</code><p><span id="last-synced"></span>。视频解析需要电脑在线。</p>`}
  <div class="cluster">${btn('sync-trash','回收站','trash-2')}${Modes.device?'':changeComputer}</div>
  <div class="error" hidden></div></div>`)
  refresh();Background.infoRequest();progress(sending?'备份导出中，请保持应用打开。':'')
  Phone.hasPrevious().then(has=>{if(has&&$('#sync-previous'))$('#sync-previous').innerHTML=btn('sync-undo',Phone.isReader()?'切回上一份个人资料':Modes.device?'切回上一份本机副本':'切回上一份手机副本','refresh-cw','plain')}).catch(()=>{})
 }
 function conflicts({items}){
  return `<h3>两边都改过的内容</h3><p>仅需选择有冲突的部分，其他改动会自动合并。选择保留两份时，本机版本会另存为一道菜。</p>
   <form id="sync-resolve">${items.map((row,i)=>`<fieldset><legend>${esc(row.label)}</legend>
    <p>上次同步　${esc(row.base)}</p>
    ${[['local',Modes.cloud?'用本机的':'用手机的',row.local],['remote',Modes.cloud?'用云端的':'用电脑的',row.remote],...(row.both?[['both','保留两份','']]:[])].map(([key,name,value])=>`<label><input type="radio" name="answer${i}" value="${key}" required><span><b>${name}</b>${esc(value)}</span></label>`).join('')}</fieldset>`).join('')}
    ${btn('sync-resolve','确认选择并同步','check','primary')}</form>`
 }
 function recycle(){
  const y=screen==='sync-trash'?panel.scrollTop:0
  trashRevision=revision
  const valid=trash.filter(x=>Date.parse(x.deletedAt)+30*86400000>Date.now())
  show('sync-trash','菜谱回收站',`<div class="content devices sync-page" data-trash-revision="${esc(trashRevision)}"><p>删除后保留 30 天。恢复时会带回步骤、注解和实践记录。已移除的分类不会跟着恢复。</p>
  ${valid.map(x=>`<article class="sync-entry" data-deleted-at="${esc(x.deletedAt)}" data-version="${esc(x.recipe.version)}" data-record-count="${x.recipe.records?.length||0}"><b>${esc(x.recipe.title)}</b><small>${esc(stamp(x.deletedAt))} 删除 · 剩余 ${Math.ceil((Date.parse(x.deletedAt)+30*86400000-Date.now())/86400000)} 天</small><div class="cluster">${withId('restore',x.id,'恢复菜谱','primary')}${withId('purge',x.id,'彻底删除','plain')}</div></article>`).join('')||'<div class="sync-none">回收站是空的</div>'}<div class="error" role="alert" hidden></div></div>`)
  panel.scrollTop=y
 }
 function refreshTrash(){
  if(screen==='sync-trash'&&!confirmBox.open&&trashRevision!==revision)recycle()
 }
 async function changeTrash(action,button){
  // 绑定用户看到的那次删除。确认期间轮询或其他设备都可能替换同一编号的菜。
  const row=button.closest('[data-deleted-at]')
  const seen=button.closest('[data-trash-revision]')?.dataset.trashRevision
  const purge=action==='sync-purge'
  const stale=()=>!row||!button.isConnected||seen!==revision||screen!=='sync-trash'
  const changed='回收站已更新，本次操作已取消。请核对最新菜谱后重试。'
  if(stale()){refreshTrash();return problem(changed)}
  const fields={id:button.dataset.id,revision:seen,expectedDeletedAt:row.dataset.deletedAt,expectedVersion:Number(row.dataset.version)}
  if(purge){
   const when=new Date(fields.expectedDeletedAt).toLocaleString('zh-CN',{hour12:false})
   const ok=await ask('彻底删除「'+row.querySelector('b').textContent+'」？',
    '删除于 '+when+'，含 '+row.dataset.recordCount+' 条实践记录。彻底删除后无法从回收站恢复，实践照片也会删除。','彻底删除',true)
   refreshTrash()
   if(!ok)return
   if(stale())return problem(changed)
  }
  try{
   await catalog(purge?'purgeRecipe':'restoreRecipe',fields)
  }catch(e){
   if(e.status!==404&&e.status!==409&&!e.stale)throw e
   await synchronize(true)
   refreshTrash()
   return problem(changed)
  }
  refreshTrash()
  toast(purge?'已彻底删除':'菜谱已恢复')
 }
 async function manage(type){
  const history=type==='backups',result=await network(type)
  restoreRevision=revision
  const contents=history?result.backups.map(item=>`<article class="sync-entry"><b>${item.kind==='daily'?'每日备份':'恢复前副本'} · ${esc(stamp(item.createdAt))}</b><small>${item.count} 道菜 · ${(item.size/1048576).toFixed(2)} MB</small>${withId('rollback',item.id,'恢复此版本')}</article>`)
   :result.devices.map(item=>`<article class="sync-entry"><b>${esc(item.name)}</b><small>${item.role==='reader'?'普通用户':'管理员'} · 授权于 ${esc(stamp(item.createdAt))}</small>${withId('revoke',item.id,'撤销授权')}</article>`)
  show('sync-'+type,history?'电脑自动备份':'长期授权设备',`<div class="content devices sync-page">
  <p>${history?'保留最近 30 天的备份。恢复前会再保存一份当前内容，手机需重新核对同步。':'仅显示勾选了「信任此设备」的设备。撤销授权会阻止后续同步，手机里已有的内容仍会保留。'}</p>
  ${result.warning?'<p role="alert">'+esc(result.warning)+'</p>':''}
  ${contents.join('')||'<div class="sync-none">暂无'+(history?'备份':'长期授权设备')+'</div>'}
  <div class="error" hidden></div></div>`)
 }
 function progress(text){
  const node=$('#sync-progress')
  if(node)node.textContent=text
  const btn=$('[data-action=sync-export]')
  if(btn)btn.disabled=!!sending
 }
 function send(message){
  if(!Offline.send(message)){sending=null;throw Error('导出通道未连接，请重新打开应用后再试。')}
 }
 function exportFile(){
  if(sending)return
  const payload=Phone.backup()
  // 基线和清理请求必须随备份一起交付。超限时不打开文件选择器，更不能覆盖旧文件。
  const limit=256*1024*1024,encoder=new TextEncoder()
  const tooLarge=payload.type==='makabaka-personal-v1'?'个人备份超过 256 MiB，未导出。请保留现有资料和原备份。':'完整备份超过 256 MB，未导出。请保留手机数据和原备份，核对两端内容并完成同步后再导出。'
  let bytes
  try{
   const json=JSON.stringify(payload)
   if(json.length>limit)throw Error(tooLarge)
   // 先分段计数，避免中文大文件在发现超限之前就分配数百 MB 的字节数组。
   if(json.length>limit/3){
    let size=0
    for(let i=0;i<json.length;){
     let end=Math.min(i+262144,json.length)
     if(end<json.length&&/[\uD800-\uDBFF]/.test(json[end-1]))end--
     size+=encoder.encode(json.slice(i,end)).length
     if(size>limit)throw Error(tooLarge)
     i=end
    }
   }
   bytes=encoder.encode(json)
  }catch(e){
   if(e.message===tooLarge)throw e
   throw Error('未能生成完整备份，未导出。请保留手机数据和原备份，检查可用内存后重试。')
  }
  if(typeof android!=='undefined'&&!android){
   const link=document.createElement('a'),url=URL.createObjectURL(new Blob([bytes],{type:'application/json'}))
   link.href=url;link.download=(payload.type==='makabaka-personal-v1'?'玛卡巴卡-个人备份-':'玛卡巴卡-菜谱备份-')+new Date().toISOString().replace(/[:.]/g,'-')+'.json'
   link.click();setTimeout(()=>URL.revokeObjectURL(url),30000)
   progress('已发起下载，请核对保存的备份。');return
  }
  sending={bytes,next:0}
  send({type:'backupStart',bytes:bytes.length})
  progress('准备导出，请选择保存位置。')
 }
 function received(message){
  if(!sending)return
  try{
   if(!['ready','chunk'].includes(message.status)){
    const saved=message.status==='saved'
    sending=null
    const text=message.message||(saved?'手机备份已保存':'本次备份未保存')
    progress(text);toast(text)
    return
   }
   const {bytes,next}=sending,start=next*49152
   if(message.next!==undefined&&message.next!==next)throw Error('备份传输中断，请重试。')
   if(start>=bytes.length){
    progress('正在保存备份…');send({type:'backupEnd'});return
   }
   let text=''
   for(let i=start;i<Math.min(bytes.length,start+49152);i+=4096)text+=String.fromCharCode(...bytes.subarray(i,i+4096))
   sending.next++
   progress('正在导出 '+Math.floor(start/bytes.length*100)+'%')
   send({type:'backupChunk',index:next,data:btoa(text)})
  }catch(e){
   Offline.send({type:'backupAbort'});sending=null;progress(e.message)
  }
 }
 async function action(a,b){
  const id=b.dataset.id
  if(Phone.isReader?.()&&!['sync-center','sync-unpair','sync-export','sync-load','sync-undo','sync-now','sync-pair','sync-replace'].includes(a))throw Error('普通用户不能操作公共菜谱。')
  switch(a){
   case 'sync-center':return center()
   case 'sync-unpair':return Phone.unpair()
   case 'sync-export':return exportFile()
   case 'sync-load':return $('#sync-file').click()
   case 'sync-create':return Phone.install()
   case 'sync-undo':return Phone.undo()
   case 'sync-now':return Phone.poll()
   case 'sync-pair':
    if(Modes.cloud)return Modes.open(!Phone.isReader())
    if(await ask('重新配对','输入电脑端的 8 位配对码。自己查看请用普通用户码，维护公共菜谱请用管理员码。两种身份的数据各自保存。','配对',false,'<input name="code" aria-label="配对码" required pattern="[0-9]{8}" inputmode="numeric" maxlength="8">'+pairFields()))
     await repair($('#confirm input').value,confirmBox)
    return
   case 'sync-merge':
   case 'sync-replace':
    {
    const {local,target}=Phone.state()
    if(!target||!local)return problem('菜谱本刚有变化，请重新核对。')
    if(Phone.isReader()){
     if(await ask('更新本机公共菜谱？',target.reason+' 不会上传任何个人资料。','确认更新')){
      if(Phone.state().target?.revision!==target.revision||Phone.state().local!==local)return problem('已发生变化，请重新核对。')
      return Phone.poll(null,'replace')
     }
     return
    }
    const purge=local.book.libraryId===target.id?local.pending.filter(x=>x.purgeId).length:0
    const warning=purge?' 将继续处理 '+purge+' 条待同步的彻底删除操作，请核对回收站并先导出备份。':' 建议先导出手机备份。'
    if(await ask(a==='sync-merge'?(Modes.cloud?'合并到云端？':'合并到当前电脑？'):(Modes.cloud?'用云端版本替换本机内容？':'用电脑版本替换手机内容？'),a==='sync-merge'?'合并结果会同步，内容不同的同一道菜需要核对。'+warning:'原内容可以在同步中心切回。','确认',a==='sync-replace'||!!purge)){
     if(Phone.state().target?.revision!==target.revision||Phone.state().local!==local)return problem('菜谱本刚有变化，请重新核对。')
     return Phone.poll(null,a.slice(5))
    }
    return
   }
   case 'sync-resolve':{
    if(!$('#sync-resolve').reportValidity())return
    const data=new FormData($('#sync-resolve')),choices={...shownConflict.choices}
    shownConflict.items.forEach(({key},i)=>choices[key]=data.get('answer'+i))
    return Phone.poll(choices)
   }
   case 'sync-trash':return recycle()
   case 'sync-restore':
   case 'sync-purge':return changeTrash(a,b)
   case 'sync-devices':return manage('devices')
   case 'sync-backups':return manage('backups')
   case 'sync-revoke':
    if(await ask('撤销这台设备的授权？','以后需要重新配对才能连接。此操作无法抹掉该设备上的菜谱。','撤销授权',true)){
     await network('devices/'+encodeURIComponent(id),'DELETE');await manage('devices');toast('已撤销授权')
    }
    return
   case 'sync-rollback':
    if(await ask('恢复这份电脑备份？','电脑上的菜谱、注解、实践记录和提示词都会回到备份时的内容。当前内容也会保留一份。','恢复备份',true)){
     adopt(await network('backups/restore','POST',{id,revision:restoreRevision,libraryId}))
     await manage('backups');toast('已恢复，手机下次连接时需确认菜谱本')
    }
  }
 }
 document.addEventListener('change',e=>{
  if(e.target.id!=='sync-file'||!e.target.files.length)return
  const file=e.target.files[0]
  e.target.value=''
  run(async()=>{
   if(file.size>256*1024*1024)throw Error('备份不能超过 256 MB。')
   let data
   try{
    // File.text() 遇到损坏的中文会静默填入替换字符。必须在确认、保存前拒绝。
    const bytes=await file.arrayBuffer()
    if(bytes.byteLength!==file.size)throw Error()
    data=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes))
   }catch{throw Error('无法读取备份，请选择完整的 UTF-8 菜谱 JSON 文件。手机数据未更改。')}
   if(data?.schema!==2&&data?.type!=='makabaka-personal-v1')throw Error('请选择完整的菜谱 JSON 备份。')
   await Phone.install(data)
  })
 })
 return {action,refresh,refreshTrash,tools,pairFields,start,received,center}
})()
