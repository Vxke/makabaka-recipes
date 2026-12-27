'use strict'
// The selected mode is immutable for one page lifetime. Switching reloads the
// built-in application. The LAN token, cloud credential and databases never mix.
const Modes=(()=>{
 const virtual=location.origin==='https://appassets.androidplatform.net'
 const pc=!navigator.userAgent.includes('MakabakaAndroid')&&['localhost','127.0.0.1','[::1]'].includes(location.hostname)
 const available=virtual||pc
 const key='mkbk-mode-17',profileKey='mkbk-cloud-17'
 const get=k=>{try{return localStorage.getItem(k)||''}catch{return ''}}
 const profile=available?get(profileKey):''
 let cfg
 try{cfg=JSON.parse(profile)}catch{}
 if(!cfg||!['reader','admin'].includes(cfg.role)||!/^[0-9a-f]{64}$/.test(cfg.syncTarget)||!cfg.libraryId)cfg=null
 const requested=virtual?new URLSearchParams(location.search).get('mode'):null
 if(['solo','cloud'].includes(requested)){
  try{localStorage.setItem(key,requested);history.replaceState(null,'','/')}catch{}
 }
 const selected=()=>available&&['solo','cloud'].includes(get(key))?get(key):virtual?'solo':'lan'
 const mode=selected(),cloud=mode==='cloud',solo=mode==='solo',device=cloud||solo
 const scope=cloud&&cfg?'cloud17-'+cfg.syncTarget:solo?'solo17':''
 const setup=cloud&&!cfg
 const role=cloud&&cfg?cfg.role:solo?'admin':''
 const target=cloud&&cfg?{id:cfg.libraryId,tag:cfg.syncTarget}:null
 const active=()=>selected()===mode&&(!cloud||get(profileKey)===profile)
 function assertActive(){
  if(!active())throw Object.assign(Error('其他窗口已切换模式，请重新打开菜谱。原有内容仍保留。'),{identity:true})
 }
 async function request(path,auth,body){
  assertActive()
  if(!cloud||!cfg)throw Error('请先连接云端。')
  if(path==='status'&&!auth)return {syncTarget:cfg.syncTarget}
  if(!auth||!['recipes','sync','status'].includes(path))throw Error('当前云端连接不支持此操作。')
  const {rpc}=await import('/cloud.mjs')
  assertActive()
  const data=await rpc(cfg,path,body)
  assertActive()
  return {...data,local:false,video:{},authorized:true}
 }
 const label=()=>cloud?'云端同步':solo||info?.solo?'单机模式':'局域网同步'
 const source=()=>cloud?cfg?.url:solo?'仅保存在本设备':location.host
 const name=()=>role==='reader'?'普通用户':'管理员'
 const message=()=>solo?'保存到本设备，不上传。请定期导出独立备份。':cloud?
  (role==='reader'?'只下载公共菜谱，收藏、批注和实践记录仅保存在本设备。':'手机和电脑直接与云端同步。请定期导出独立备份。'):
  info?.solo?'仅这台电脑可访问，局域网配对已关闭。':'在同一家庭网络内通过电脑更新菜谱。'
 const link=()=>available||android?btn('mode-picker','切换模式','monitor'):''
 function card(){
  if(!available&&!android)return ''
  return `<div class="mode-card"><div><b>${label()}</b><small>${esc(message())}</small></div>${link()}</div>`
 }
 let stored='',backupNote='',saving=null,next
 function backupText(){
  return cloud&&pc&&role==='admin'?`<p class="hint" id="mode-backup">${esc(backupNote||'本机网页打开并完成同步后，会在电脑的 data/cloud-backups 中单独备份。')}</p>`:''
 }
 function devices(){
  return `<div class="devices"><p class="version-label">玛卡巴卡菜谱 · 1.7.0</p>${card()}${SyncUI.tools()}
   ${cloud?`<h3>${ic('refresh-cw')}云端连接 · ${name()}</h3><code>${esc(source())}</code>${backupText()}
    <div class="cluster">${!Phone.isReader()?btn('mode-share','生成普通用户订阅码','link'):''}${btn('mode-connect','重新连接')}${btn('mode-logout','退出云端')}</div>`:''}
    <p class="hint">${pc?'当前浏览器的离线内容与电脑本地菜谱本分开保存。清除浏览器数据前请导出备份。视频解析沿用本机配置。':'卸载或清除应用数据前请导出备份。视频导入请在电脑本机网页操作。'}</p></div>`
 }
 function status(){
  if(!$('#start').hidden&&!panel.open)welcome(`<h2>云端菜谱</h2><p>用订阅码查看家人的菜谱，或连接自己的 Supabase 项目。</p><div class="cluster">${btn('mode-connect','连接云端','link','primary')}${btn('mode-picker','切换模式')}</div><div class="error" hidden></div>`)
  statusLabel('等待连接','cached')
 }
 function picker(){
  const row=(id,title,text,icon,on)=>`<button type="button" data-action="mode-${id}" class="mode-option ${on?'chosen':''}">${ic(icon)}<span><b>${title} ${on?'<em>当前</em>':''}</b><small>${text}</small></span>${ic('chevron-right')}</button>`
  const local=solo||!cloud&&info?.solo
  show('mode-picker','选择使用模式',`<div class="content mode-page"><p>各模式分开保存。切换不会自动合并、删除或上传原菜谱。</p>
   ${row('solo','单机模式',pc?'在本浏览器单独记录。使用电脑文件保存可运行「单机启动.cmd」。':'只在手机上保存，无需电脑和网络。','hard-drive',local)}
   ${row('lan','局域网同步',pc?'连接这台电脑的本地菜谱本，和家人通过内网共享。':'连接家中电脑，使用内网配对和原离线副本。','monitor',!cloud&&!local)}
   ${row('cloud','云端同步','通过 Wi-Fi 或移动网络更新，电脑关机也能使用。','refresh-cw',cloud&&!setup)}
   ${pc?'<p class="hint">网页切换不会更改电脑服务的监听范围。若需关闭局域网访问，先停止原服务，再双击「单机启动.cmd」。</p>':''}
   ${device&&pc?btn('mode-local','返回电脑本地菜谱','arrow-left','plain'):''}
   <div class="error" hidden></div></div>`)
 }
 function open(admin=false){
  const seed=pc?'<option value="pc">复制电脑本地菜谱</option>':''
  const here=solo&&Phone.state().local?'<option value="here">复制当前单机菜谱</option>':''
  show('mode-connect','连接云端',`<div class="content mode-page">
   <div class="switches"><button data-action="mode-reader" class="${admin?'':'chosen'}">普通用户</button><button data-action="mode-admin" class="${admin?'chosen':''}">管理员</button></div>
   ${admin?`<p>使用自己的 Supabase 项目。首次开通请在 SQL Editor 运行完整包内的 cloud/init.sql。</p>
   <label>项目地址<input id="mc-url" type="url" required autocomplete="off" maxlength="100" placeholder="https://项目编号.supabase.co"></label>
   <label>Publishable key<input id="mc-key" required maxlength="220" autocomplete="off" placeholder="sb_publishable_…"></label>
   <label>管理员令牌<input id="mc-secret" type="password" autocomplete="new-password" required maxlength="80" placeholder="init.sql 返回的 admin_token"></label>
   <label>普通用户令牌（选填，用于分享）<input id="mc-reader" type="password" autocomplete="new-password" maxlength="80" placeholder="reader_token，可稍后补填"></label>
   <label>仅在云端为空时<select id="mc-seed">${here}${seed}<option value="empty">新建空白菜谱本</option></select></label>
   <p class="hint">云端已有数据时直接连接，绝不以本地菜谱覆盖。管理员的菜谱、照片和提示词都会保存在自己的云项目中。请勿填写服务端密钥。</p>`:
   `<p>请向管理员索取普通用户订阅码。订阅后只接收公共菜谱，个人笔记和照片保留在这台设备。</p>
   <label>普通用户订阅码<textarea id="mc-code" required rows="4" maxlength="512" autocomplete="off" spellcheck="false" placeholder="粘贴 MKBK17. 开头的订阅码"></textarea></label>
   <p class="hint">请只使用信任的家人或朋友发来的订阅码。首次切换时，可通过个人备份迁移同一本菜谱的笔记。</p>`}
   <p class="hint">凭据将保存在本设备。请勿在共用设备上登录。更新可能使用移动流量。</p>
   <div class="error" hidden></div><div class="cluster">${btn('mode-join',admin?'验证并连接':'订阅菜谱','check','primary')}${btn('mode-picker','切换模式')}</div></div>`)
 }
 async function switchTo(nextMode,config,forget=false){
  assertActive()
  if(Phone.state().syncing)throw Error('正在更新，请稍后再切换模式。')
  const n=Phone.state().local?.pending.length
  if(n&&!solo&&!await ask('仍有修改未同步','有 '+n+' 项修改保存在原模式，切回原模式后才能继续同步。请先导出备份。','仍然切换'))return
  if(virtual||android)Background.unpair()
  if(config)localStorage.setItem(profileKey,JSON.stringify(config))
  if(forget)localStorage.removeItem(profileKey)
  localStorage.setItem(key,nextMode)
  location.replace(location.origin+'/')
 }
 function nativeSelect(){
  Background.unpair()
  if(!Offline.send({type:'changeComputer'}))location.href='makabaka://disconnect'
 }
 async function connect(){
  const {readInvite,connect}=await import('/cloud.mjs')
  const value=id=>$('#mc-'+id)?.value.trim()
  const raw=$('#mc-code')?readInvite(value('code')):{url:value('url'),key:value('key'),secret:value('secret'),reader:value('reader')}
  const from=value('seed')
  const seed=async()=>{
   if(from==='pc'&&pc)return localAPI('recipes')
   if(from==='here'&&solo)return Phone.state().local.book
   return []
  }
  const ok=book=>ask('首次创建云端菜谱本？','此云端项目为空。将上传 '+book.recipes.length+' 道菜、关联的管理员记录、照片、提示词及回收站。配对信息、模型密钥和普通用户的个人资料不会上传。原模式仍保留独立副本。','确认创建')
  const config=await connect(raw,seed,ok)
  if(!config)return
  if(cfg&&cfg.syncTarget!==config.syncTarget&&!await ask('切换云端项目？','原云端副本会留在本设备。请保管好原项目凭据和备份，重新连接原项目才能继续使用。','切换项目'))return
  await switchTo('cloud',config)
 }
 async function share(){
  if(!cloud||role!=='admin'||!cfg)throw Error('请先以管理员身份连接云端。')
  assertActive()
  let reader=cfg.reader
  if(!reader){
   if(!await ask('生成普通用户订阅码','粘贴开通脚本返回的 reader_token。只会生成只读订阅码，不会包含管理员令牌。','验证并生成',false,'<input type="password" name="reader" autocomplete="new-password" required maxlength="64" placeholder="reader_token">'))return
   reader=$('#confirm [name=reader]').value.trim()
  }
  const code=await (await import('/cloud.mjs')).invite({...cfg,reader})
  assertActive()
  show('mode-share','普通用户订阅码',`<div class="content mode-page"><p>只把下方订阅码交给信任的家人或朋友。持有者可读取公共菜谱，不能修改。</p>
   <textarea readonly id="mode-invite" rows="5" aria-label="普通用户订阅码">${esc(code)}</textarea>
   <div class="cluster">${btn('mode-copy','复制订阅码','link','primary')}${btn('close','完成')}</div>
   <p class="hint">要收回访问权限，请在云端更换普通用户令牌并分发新码，旧码将对所有订阅者失效。已下载的副本仍保留。</p></div>`)
 }
 async function action(a,b){
  if(a==='mode-picker')return picker()
  if(!available){
   if(android&&a==='mode-lan')return closePanel()
   if(android&&await ask('返回模式选择页？','局域网副本会保留。请在应用首页选择单机或云端模式。','继续'))return Phone.unpair(true)
   return
  }
  if(a==='mode-connect'||a==='mode-reader'||a==='mode-admin')return open(a==='mode-admin'||a==='mode-connect'&&role==='admin'&&cloud)
  if(a==='mode-solo')return solo||!device&&info?.solo?closePanel():switchTo('solo')
  if(a==='mode-lan'||a==='mode-local'){
   if(virtual){
    if(await ask('返回局域网连接页？','当前副本保留在手机上，切回原模式即可继续。','继续'))return nativeSelect()
    return
   }
   if(!device&&info?.solo&&a==='mode-lan')throw Error('请先停止电脑上的单机服务，再运行「启动菜谱.cmd」。')
   return device?switchTo('lan'):closePanel()
  }
  if(a==='mode-cloud'){
   if(cloud&&!setup)return closePanel()
   if(cfg&&await ask('继续使用已连接的云端项目？','将打开 '+cfg.url+' 的'+(cfg.role==='reader'?'普通用户':'管理员')+'副本。取消可重新填写凭据。','继续使用'))return switchTo('cloud',cfg)
   return open()
  }
  if(a==='mode-join'){
   if(Phone.state().syncing)throw Error('本轮更新正在完成，请稍后再连接。')
   const bad=$$('.mode-page :invalid')[0]
   if(bad){bad.reportValidity();return}
   b.disabled=true;b.textContent='正在验证…'
   try{return await connect()}finally{b.disabled=false;b.textContent=$('#mc-code')?'订阅菜谱':'验证并连接'}
  }
  if(a==='mode-share')return share()
  if(a==='mode-copy'){
   const field=$('#mode-invite')
   field.focus();field.select();field.setSelectionRange(0,field.value.length)
   try{await navigator.clipboard.writeText(field.value);toast('订阅码已复制')}catch{toast(document.execCommand('copy')?'订阅码已复制':'长按已选内容复制订阅码')}
  }
  if(a==='mode-logout'&&cloud&&await ask('退出云端连接？','本机会清除连接凭据并停止更新。已下载的菜谱和未同步的内容仍保留，请在退出前导出备份。','退出云端',true))return switchTo(virtual?'solo':'lan',null,true)
 }
 async function localAPI(path,method='GET',data,ctrl){
  if(!pc)throw Error('此功能需要在电脑本机运行。')
  const res=await fetch('/api/'+path,{method,redirect:'error',cache:'no-store',credentials:'omit',signal:ctrl?.signal,
   headers:data?{'Content-Type':'application/json'}:{},body:data?JSON.stringify(data):undefined})
  const json=await res.json()
  if(!res.ok)throw Error(json.error||'电脑操作未成功')
  return json
 }
 async function video(path,method,data,ctrl){
  if(!pc||role==='reader')throw Error('视频解析请在管理员的电脑网页操作。')
  if(path==='status'){
   const {video,agentType,mode}=await localAPI('status')
   return {...info,video,agentType,mode,local:false}
  }
  if(['manual/prompt','manual/draft','video'].includes(path))return localAPI(path,method,{...data,deviceTemplate:true},ctrl)
  throw Error('当前模式无法执行此操作。')
 }
 // Queue just the newest clean revision. Never back up a reader or an unconfirmed local edit.
 async function mirror(local){
  const marker=new Date().toDateString()+' '+local?.head
  if(!pc||!cloud||role!=='admin'||!active()||!local||local.personal||local.pending.length||local.paused||
     local.head!==local.remoteRevision||!local.head||stored===marker||local.book.libraryId!==target.id)return
  if(saving){next=local;return}
  saving=true
  try{
   const result=await localAPI('cloud-backup','POST',{revision:local.head,syncTarget:target.tag,catalog:{...local.book,syncHistory:local.chain||[local.head]}})
   if(!result.ok)throw Error()
   stored=marker
   backupNote=result.memory?'临时预览不会在电脑上写入备份。':'此版本已另存到电脑的 data/cloud-backups 文件夹。'
  }catch{backupNote='电脑独立备份未完成，请检查磁盘或手动导出。稍后将重试。'}
  finally{
   saving=false
   const hint=$('#mode-backup')
   if(hint)hint.textContent=backupNote
   const later=next;next=null
   if(later&&later!==local)mirror(later)
  }
 }
 return {pc,virtual,available,mode,cloud,solo,device,setup,scope,role,target,active,assertActive,request,
  picker,label,source,card,link,devices,action,open,status,video,mirror,backupText}
})()
globalThis.RecipeMode=Modes
