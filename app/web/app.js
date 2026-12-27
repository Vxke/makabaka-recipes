'use strict'
const $ = s=>document.querySelector(s)
const $$ = s=>[...document.querySelectorAll(s)]
const esc = v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
const ic = name=>`<svg class="ico" viewBox="0 0 24 24" fill="none" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[name]||''}</svg>`
const options = (items,val)=>items.map(item=>`<option ${item===val?'selected':''}>${esc(item)}</option>`).join('')
const btn = (action,caption,icon='',style='')=>`<button class="btn ${style}" data-action="${action}" type="button">${icon?ic(icon):''}${esc(caption)}</button>`
const ib = (action,icon,title,extra='')=>`<button class="icon-btn" data-action="${action}" title="${title}" aria-label="${title}" type="button" ${extra}>${ic(icon)}</button>`
const panel=$('#panel'), confirmBox=$('#confirm')
let categories=[],tips=[],overlay=false,epoch=0
const levels=['简单','适中','挑战']
const android=navigator.userAgent.includes('MakabakaAndroid')
// Presentation is chosen by the client. Credentials and the storage boundary are checked separately.
let phoneView=android||/iPhone|iPod|Android.*Mobile/i.test(navigator.userAgent)||new URLSearchParams(location.search).get('view')==='phone'
document.body.classList.toggle('management',!phoneView)
if(phoneView)document.title='玛卡巴卡菜谱'
const changeComputer=android?'<a href="makabaka://disconnect" class="switch">更换电脑</a>':''
const tokenKey='mkbk-pair'
let token=''
if(Modes.cloud&&!Modes.setup)token='cloud'
else if(!Modes.device)try{token=localStorage.getItem(tokenKey)||''}catch{}
document.body.classList.toggle('device-book',Modes.device)
document.body.classList.toggle('no-video',Modes.device&&!Modes.pc)
let libraryId='',trash=[]
let panelLibrary='',overlayLibrary=''
let info, revision='', recipes=[], shown=[], category='全部', favorites=false, syncing=false
let screen='', current, editing, dirty=false, busy=false, toastTimer, lastRandom
let importData={}, formOrigin='', syncingAgain=false
let pendingImport=null
$$('[data-icon]').forEach(el=>el.outerHTML=ic(el.dataset.icon))
function toast(message){
 const el=$('#toast')
 el.textContent=message
 clearTimeout(toastTimer)
 el.classList.add('show')
 toastTimer=setTimeout(()=>el.classList.remove('show'),2900)
}
function problem(message){
 const error=$('#panel[open] .error')||$('#start:not([hidden]) .error')
 if(error){error.textContent=message;error.hidden=false;error.scrollIntoView({block:'nearest'})}
 else toast(message)
}
async function api(path,method='GET',data,controller){
 return Phone.active?Phone.api(path,method,data,controller):network(path,method,data,undefined,controller)
}
async function network(path,method='GET',data,timeout,ctrl=new AbortController()){
 if(Modes.cloud)return Modes.request(path,token,data)
 if(Modes.solo)throw Error('单机模式下不会连接电脑。')
 if(info?.offline&&!(method==='GET'&&['status','recipes'].includes(path)))throw Error('离线副本只读，请重新连接电脑后再修改。')
 const headers={}
 if(libraryId&&method!=='GET'&&path!=='pair')headers['X-Library-Id']=libraryId
 if(token&&!(path==='pair'&&method==='POST'))headers.Authorization='Bearer '+token
 if(data) headers['Content-Type']='application/json'
 const timer=setTimeout(()=>ctrl.abort(),timeout||(path==='video'?155000:25000))
 try{
  const res=await fetch('/api/'+path,{method,headers,body:data?JSON.stringify(data):undefined,cache:'no-store',redirect:'error',signal:ctrl.signal})
  const body=await res.json()
  if(!res.ok) throw Object.assign(new Error(body.error||'操作失败，请重试'),{status:res.status,code:body.code})
  return body
 }catch(e){
  if(e.status)throw e
  throw Object.assign(new Error(e.name==='AbortError'?'等待超时，请核对电脑上的结果再重试。':'无法连接电脑，请检查网络和电脑端服务。'),{connection:true})
 }finally{clearTimeout(timer)}
}
function statusLabel(str,cls){
 $('.status').className='status '+cls
 $('.status b').textContent=str
}
function welcome(html){
 $('#home').hidden=true
 $('#start').hidden=false
 $('#start').innerHTML=`<div class="pair"><img width="140" src="/images/chef.webp" alt="">${html}</div>`
}
function pairPanel(){
 if(Modes.cloud)return Modes.status()
 statusLabel('等待配对','')
 if($('#pair')&&!$('#start').hidden)return
 welcome(`<h2>连接我的菜谱本</h2><p>输入电脑端「设备与存储」中的 8 位配对码</p><p class="reader-pair-hint">配对后，首页显示「可双向同步」时即可调整分类和增删步骤批注。</p>
 <form id="pair"><input required inputmode="numeric" autocomplete="one-time-code" maxlength="8" pattern="[0-9]{8}" aria-label="配对码" placeholder="配对码">${SyncUI.pairFields()}<div class="error" hidden></div><button class="btn primary">配对并打开</button></form>${Offline.pairNotice()}<p class="hint">${esc(location.host)}</p>${changeComputer}`)
 Offline.refresh()
}
function adopt(data){
 libraryId=data.libraryId||""
 // The sync center redraws on every exchange, unlike edit forms, whose
 // original book must stay pinned until the user closes or copies them.
 if(screen==='sync-center')panelLibrary=libraryId
 if(!info?.offline)Prompts.adopt(data)
 trash=data.trash||[]
 recipes=data.recipes
 revision=data.revision
 categories=data.categories
 tips=data.tips
 epoch++
 Offline.adopt()
 if(category!=='全部'&&category!=='未分类'&&!categories.some(c=>c.id===category))category='全部'
 render()
 SyncUI.refreshTrash()
 if(screen==='edit'&&panelLibrary===libraryId&&typeof Tips!=='undefined')Tips.refresh?.()
}
// Capture the identity shown to the user before opening a confirmation dialog.
function visibleBook(){
 return {libraryId:overlay?overlayLibrary:panel.open?panelLibrary:libraryId,revision}
}
function checkBook(view=visibleBook()){
 if(view.libraryId!==libraryId)throw Object.assign(Error('菜谱本已经更换。当前内容仍保留，请先复制草稿再重新打开。'),{status:409,code:'LIBRARY_MISMATCH'})
 if(view.revision!==revision)throw Object.assign(Error('内容已有变动，操作已取消。请重新核对。'),{status:409})
}
// A fresh form is a fresh user action even if the text is identical. If
// delivery is uncertain, read the same ID back before retrying that form.
const uncertainCreates=new WeakMap()
async function createOnce(owner,path,body){
 if(!owner||Phone.active)return api(path,'POST',body)
 const kind=body.action||'saveRecipe'
 const signature=JSON.stringify({...body,revision:undefined})
 const pending=uncertainCreates.get(owner)
 if(pending){
  checkBook({libraryId:pending.libraryId,revision})
  const latest=await api('recipes')
  checkBook({libraryId:latest.libraryId,revision})
  const id=pending.id
  const found=(kind==='saveRecipe'?latest.recipes:kind==='saveRecord'?latest.recipes.find(r=>r.id===body.recipeId)?.records:
   kind==='saveTip'?latest.tips:kind==='saveCategory'?latest.categories:latest.promptSettings.templates)?.find(row=>row.id===id)
  if(found){
   if(pending.signature!==signature)throw Error('上次提交已保存，这次修改尚未保存。请先复制新内容，再打开已保存的条目修改。')
   uncertainCreates.delete(owner)
   if(kind==='saveCategory')return {...latest,createdCategoryId:id}
   return kind==='saveRecipe'?{recipe:found}:latest
  }
  if(kind==='saveRecipe'&&latest.trash.some(row=>row.id===id))throw Error('上次保存的菜谱已经移入回收站，请先核对。')
 }
 const id=pending?.id||crypto.randomUUID?.()||rowKey()
 try{
  const saved=await api(path,'POST',{...body,requestId:id})
  uncertainCreates.delete(owner)
  return saved
 }catch(e){
  if(!pending&&(e.connection||e.status>=500))uncertainCreates.set(owner,{id,libraryId,signature})
  throw e
 }
}
async function catalog(action,fields={},view=visibleBook()){
 checkBook(view)
 const changingTip=fields.id&&['saveTip','removeTip'].includes(action)
 const prior=changingTip&&screen==='edit'&&editing?.id?recipes.find(r=>r.id===editing.id):null
 const selectors={saveRecord:'#rec-form',saveTip:'#tip-form',saveCategory:screen==='group-edit'?'#group-form':'.quick-form',savePrompt:'#pt-editor'}
 const owner=!fields.id&&selectors[action]?$(selectors[action]):null
 const updated=await createOnce(owner,'catalog',{action,revision:view.revision,...fields})
 if(prior&&editing?.version===prior.version){
  const next=updated.recipes.find(r=>r.id===prior.id)
  if(next){editing.version=next.version;if(current?.id===next.id)current=next}
 }
 adopt(updated)
 return updated
}
async function synchronize(force=false){
 if(!Modes.active())return statusLabel('请重新打开','bad')
 if(Modes.setup){
  if(!panel.open&&!$('#start .pair')){Modes.status();Modes.open()}
  return
 }
 if(Phone.active)return Phone.synchronize(force)
 if(info?.offline&&revision)return
 if(syncing){if(force)syncingAgain=true;return}
 const source=panel.firstElementChild
 const paused=()=>confirmBox.open||source!==panel.firstElementChild||!force&&(busy||overlay||['dish-note','groups','group-edit','assign','manage','arrange','edit','cook','record-edit','record-photo','record-target'].includes(screen)||Organize.paused()||phoneView&&(PhoneMenu.paused()||DishNotes.paused()))
 syncing=true
 try{
  const fresh=await api('status')
  if(fresh.authorized&&fresh.role==='reader')return await Phone.enterReader(fresh)
  // Defer catalog refreshes during confirmation, never revocation of access.
  if(fresh.authorized&&(confirmBox.open||source!==panel.firstElementChild||busy&&!force))return
  info=fresh
  Background.refreshAddresses()
  Offline.connected()
  if(!info.authorized){
   if(panel.open&&dirty){statusLabel('需要配对','bad');return}
   if(panel.open)closePanel()
   pairPanel()
   return
  }
  if(paused())return
  if(force||revision!==info.revision||info.libraryId!==libraryId||$('#home').hidden){
   const before=epoch
   const data=await api('recipes')
   if(epoch!==before||paused())return
   $('#start').hidden=true
   $('#start').replaceChildren()
   $('#home').hidden=false
   adopt(data)
   if(screen==='records')Records.refresh()
   if(screen==='detail'&&current){
    const fresh=recipes.find(r=>r.id===current.id)
    if(!fresh){closePanel();toast('这道菜已在其他设备删除')}
    else if(fresh.version!==current.version||panelLibrary!==libraryId){
     const scroll=panel.scrollTop
     detail(fresh)
     panel.scrollTop=scroll
    }
   }
  }
  statusLabel(info.offline?'离线只读':info.memory?'临时预览':info.solo?'单机模式':info.local?'本机存储':'已连接电脑',info.offline?'cached':'ok')
 }catch(e){
  statusLabel('连接中断','bad')
  if($('#home').hidden&&!$('#pair'))welcome(`<h2>电脑连接中断</h2><p>${esc(e.message)}</p>${btn('retry','重新连接','refresh-cw','primary')}${Offline.pairNotice()}${changeComputer}`)
  else if(force)problem(e.message)
  Offline.disconnected()
 }finally{
  syncing=false
  if(syncingAgain){syncingAgain=false;synchronize(true)}
 }
}
function filter(){
 const words=$('#query').value.toLocaleLowerCase().trim().split(/\s+/)
 const dictionary=new Map(tips.map(t=>[t.id,t]))
 shown=recipes.filter(r=>{
  if(favorites&&!r.favorite)return false
  if(category==='未分类'?r.categoryIds.length:category!=='全部'&&!r.categoryIds.includes(category))return false
  if(!words[0])return true
  const hay=[r.title,...Organize.names(r),r.difficulty,...(r.unmatchedNotes||[]).map(n=>n.text),...(r.records||[]).map(x=>x.note),...r.ingredients.map(i=>i.name),...r.steps.flatMap(s=>[s.text,s.note,...(s.myNotes||[]).map(n=>n.text),...(s.notes||[]).flatMap(n=>{
   const tip=n.tipId?dictionary.get(n.tipId):n
   return tip?[tip.title,tip.text,tip.group]:[]
  })])].join(' ').toLocaleLowerCase()
  return words.every(w=>hay.includes(w))
 })
 const compare={
  new:(a,b)=>Date.parse(b.createdAt)-Date.parse(a.createdAt),
  updated:(a,b)=>Date.parse(b.updatedAt)-Date.parse(a.updatedAt),
  fast:(a,b)=>a.minutes-b.minutes,easy:(a,b)=>levels.indexOf(a.difficulty)-levels.indexOf(b.difficulty),
  title:(a,b)=>a.title.localeCompare(b.title,'zh-Hans-CN')
 }
 if($('#sort').value!=='manual')shown.sort(compare[$('#sort').value])
}
function heart(r){
 if(info?.offline)return r.favorite?`<span class="heart liked" title="已收藏" aria-label="已收藏">${ic('heart')}</span>`:''
 const txt=r.favorite?'取消收藏':'加入收藏'
 return `<button class="heart${r.favorite?' liked':''}" data-id="${r.id}" data-action="heart" aria-label="${txt}${esc(r.title)}" title="${txt}" aria-pressed="${r.favorite}">${ic('heart')}</button>`
}
function cover(r){
 return `<span class="cover"><img draggable="false" ${r.cover?'':'class="placeholder"'} src="${esc(r.cover||'/images/pot.svg')}" alt="" loading="lazy"></span>`
}
function meta(r,details=false){
 const labels=Organize.names(r)
 const caption=labels.length?details?labels.join(' · '):labels[0]+(labels.length>1?' +'+(labels.length-1):''):'未分类'
 return `<span class="meta"><span>${ic('clock')}${r.minutes} 分钟</span><span>${ic('chart-no-axes-column')}${r.difficulty}</span>${details?`<span>${ic('users')}${r.servings} 人份</span>`:''}<span class="tag" title="${esc(labels.join(' · '))}">${esc(caption)}</span></span>`
}
function render(){
 if(Phone.isReader())phoneView=true
 if(phoneView){
  document.body.classList.remove('management')
  document.title='玛卡巴卡菜谱'
  return PhoneMenu.render()
 }
 ReaderUI.chrome(false)
 const heading=$('.welcome h1')
 heading.innerHTML='菜谱管理<small>'+recipes.length+' 道菜 · '+categories.length+' 个分类</small>'
 if(!$('.admin-connect'))$('.welcome').insertAdjacentHTML('beforeend','<button class="admin-connect" data-action="connection">'+ic('smartphone')+'连接手机</button>')
 filter()
 $$('nav button[data-action=home],nav button[data-action=favorites]').forEach((b,i)=>{b.classList.toggle('active',!!i===favorites);b.setAttribute('aria-pressed',String(!!i===favorites))})
 $('#collection').textContent=favorites?'我的收藏':'全部菜谱'
 $('#count').textContent=shown.length+' 道'
 $('#query').placeholder=favorites?'在收藏中搜索…':window.innerWidth<680?'搜菜名、食材、标注':'搜索菜名、食材或步骤标注…'
 const filters=$('.filters')
 const offset=filters.scrollLeft
 const groups=[{id:'全部',name:'全部'},...categories]
 if(category==='未分类'||recipes.some(r=>!r.categoryIds.length))groups.push({id:'未分类',name:'未分类'})
 filters.innerHTML=groups.map((c,i)=>`<button data-action="filter" data-id="${esc(c.id)}" data-name="${esc(c.name)}" aria-pressed="${c.id===category}" class="${c.id===category?'active':''}">${i?esc(c.icon):ic('layout-grid')}${esc(c.name)}</button>`).join('')
 filters.scrollLeft=offset
 $('#grid').innerHTML=shown.map(r=>`<article class="card" data-key="${r.id}"><button class="tile" data-action="detail" data-id="${r.id}">${cover(r)}<span class="card-text"><span class="card-title">${esc(r.title)}</span>${meta(r)}</span></button>${heart(r)}<button class="card-menu" data-action="manage" data-id="${r.id}" aria-label="管理${esc(r.title)}" title="管理菜谱">${ic('ellipsis')}</button></article>`).join('')
 Organize.updateSelection()
 if(!shown.length){
  const clear=category!=='全部'||$('#query').value.trim()
  $('#grid').innerHTML=`<div class="empty">${ic(clear?'search':favorites?'heart':'book-open')}<h3>${clear?'没有匹配的菜谱':favorites?'还没有收藏':info?.offline?'离线副本里还没有菜谱':'记录你的第一道菜'}</h3><p>${clear?'换个关键词或分类试试。':info?.offline?'连接电脑后可以更新菜谱和收藏。':favorites?'点一下菜谱封面上的爱心，就能在这里找到它。':'手动写下做法，或从一条视频开始。'}</p>${clear?btn('clear','清除筛选'):favorites?btn('home','浏览菜谱'):info?.offline?'':btn('new','新建菜谱','plus','primary')}</div>`
 }
}
function resetList(fav=false){
 favorites=fav
 $('#query').value=''
 category='全部'
 $('.filters').scrollLeft=0
 render()
}
function show(name,title,body,style=''){
 if(!panel.open){
  history.pushState({panel:true},'')
  panel.showModal()
 }
 screen=name
 panelLibrary=libraryId
 dirty=false
 document.body.classList.add('open')
 panel.className=style
 panel.innerHTML=`<div class="modal-head"><h2 id="modal-title" tabindex="-1">${esc(title)}</h2>${ib('close','x','关闭')}</div>${body}`
 panel.scrollTop=0
 $('#modal-title').focus({preventScroll:true})
}
function closePanel(historyBack=true){
 if(screen==='cook')Cook.dispose()
 Cook.clearIngredients()
 panel.close()
 panel.innerHTML=''
 document.body.classList.remove('open')
 screen='';dirty=false;editing=null;formOrigin=''
 if(historyBack&&history.state?.panel)history.back()
 if(info&&!info.authorized)synchronize()
}
function ask(title,message,yes,destructive=false,extra=''){
 return new Promise(resolve=>{
  confirmBox.innerHTML=`<form method="dialog"><h3 id="confirm-title">${esc(title)}</h3><p>${esc(message)}</p>${extra}<div class="cluster"><button class="btn" value="no" autofocus formnovalidate>取消</button><button value="yes" class="btn ${destructive?'danger':'primary'}">${esc(yes)}</button></div></form>`
  confirmBox.returnValue=''
  confirmBox.onclose=()=>resolve(confirmBox.returnValue==='yes')
  confirmBox.showModal()
 })
}
async function leave(fromBack=false){
 if(pendingImport&&screen==='import'){
  pendingImport.cancel()
  return
 }
 if((busy&&screen!=='detail')||confirmBox.open)return
 if(Prompts.exitView())return
 if(screen==='cook')return Cook.back()
 if(screen==='import'){
  if(importHasText()&&!await ask('放弃这次导入？','关闭后，链接、字幕、追加要求和已粘贴的结果都会清空。','放弃导入',true))return
  importData={}
 }else if(dirty&&!await ask('放弃未保存的修改？','关闭后，本次未保存的内容会丢失。','放弃修改',true))return
 if(screen==='dish-note')return DishNotes.back()
 if(ReaderUI.handles(screen))return ReaderUI.back()
 if(Records.handles(screen))return Records.back()
 if(screen==='group-edit'){Organize.action('group-cancel',panel);return}
 if(screen==='edit'&&formOrigin==='detail'&&current){
  const latest=panelLibrary===libraryId&&recipes.find(r=>r.id===current.id)
  if(latest)detail(latest)
  else{closePanel();toast('原菜谱已删除或菜谱本已更换，请从列表重新打开。')}
  return
 }
 if((screen==='settings'||screen==='prompts')&&formOrigin==='import'){
  videoForm();return
 }
 closePanel(!fromBack)
}
function overlayOpened(){
 overlay=true
 overlayLibrary=panel.open?panelLibrary:libraryId
 if(!panel.open)history.pushState({overlay:true},'')
}
function overlayClosed(){
 overlay=false
 if(!panel.open&&history.state?.overlay)history.back()
}
window.addEventListener('popstate',()=>{
 if(panel.open||overlay){
  history.pushState(panel.open?{panel:true}:{overlay:true},'')
  if(confirmBox.open){confirmBox.close('no');return}
  if(overlay){Tips.back();return}
  leave()
 }
})
panel.addEventListener('cancel',e=>{e.preventDefault();leave()})
panel.addEventListener('click',e=>{
 if(e.target!==panel)return
 const rect=panel.getBoundingClientRect()
 if(e.clientX<rect.left||e.clientX>rect.right||e.clientY<rect.top||e.clientY>rect.bottom)leave()
})
window.addEventListener('beforeunload',e=>{if(dirty){e.preventDefault();e.returnValue=''}})
function detail(r){
 if(!r)return synchronize(true)
 current=r
 formOrigin=''
 show('detail','菜谱详情',`<div class="content detail">
 <div class="detail-top">${cover(r)}<div><h2>${esc(r.title)}</h2>${meta(r,true)}
 <div class="cluster recipe-actions">${btn('cook','开始做饭','cooking-pot','primary')}${phoneView?'':(info.offline?'':btn('edit','编辑菜谱','pencil'))+heart(r)+(info.offline?'':ib('remove','trash-2','删除菜谱'))}</div></div></div>
 ${phoneView?'':Records.summary(r)}${ReaderUI.unmatched(r)}
 <h3>${ic('salad')}食材清单<small>${r.ingredients.length} 种</small></h3>
 <div class="ingredients">${r.ingredients.map(i=>`<label><input type="checkbox"><span>${esc(i.name)}</span><b>${esc(i.amount)}</b></label>`).join('')}</div>
 <h3>${ic('cooking-pot')}烹饪步骤<small>${r.steps.length} 步</small></h3>
 ${r.steps.map((s,i)=>`<div class="step"><b>${i+1}</b><div><p>${esc(s.text)}</p>${DishNotes.step(s,i)}</div></div>`).join('')}
 ${r.sourceUrl&&!info.offline?`<a class="source" href="${esc(r.sourceUrl)}" rel="noopener noreferrer" target="${android?'_self':'_blank'}">${ic('external-link')} 查看原视频 · ${esc(new URL(r.sourceUrl).hostname)}</a>`:''}
 <div class="error" hidden></div></div>`,'wide')
 Cook.restoreIngredients(r)
}
async function favorite(r){
 if(!r)return
 await catalog('favorite',{id:r.id,version:r.version,favorite:!r.favorite})
 if(screen==='detail'&&current?.id===r.id){
  const y=panel.scrollTop
  detail(recipes.find(item=>item.id===r.id))
  panel.scrollTop=y
 }
}
async function removeRecipe(){
 const view=visibleBook(),{id,version,title}=current
 if(!await ask('删除「'+title+'」？','食材、步骤、标注和实践记录也会移入回收站，30 天内可恢复。关联注解会保存为独立副本。','确认删除',true))return
 checkBook(view)
 await api('recipes/'+id+'?version='+version,'DELETE')
 recipes=recipes.filter(r=>r.id!==id)
 closePanel();render();toast('已移入回收站，30 天内可恢复');await synchronize(true)
}

// Carry identity with DOM nodes during edits, moves and undo. Old recipes get
// matching IDs on both devices when opened from the same stored version.
function rowKey(){
 return Array.from(crypto.getRandomValues(new Uint8Array(16)),x=>x.toString(16).padStart(2,'0')).join('')
}
function itemRow(i={}){
 return `<div class="ingredient row" data-row-id="${esc(i.rowId||rowKey())}">
 <input class="name" maxlength="80" placeholder="食材名称" aria-label="食材名称" value="${esc(i.name)}" required><input class="amount" maxlength="80" aria-label="用量" placeholder="用量，如 200 克" value="${esc(i.amount)}">
 ${ib('del-item','x','移除食材')}</div>`
}
function stepRow(s={}){
 return `<div class="step-edit" data-row-id="${esc(s.rowId||rowKey())}"><div class="row step-actions"><strong></strong>
 ${ib('up','arrow-up','上移步骤')}${ib('down','arrow-down','下移步骤')}${ib('del-step','trash-2','移除步骤')}</div>
 <textarea class="text" aria-label="步骤说明" maxlength="2000" rows="2" placeholder="写下这一步的具体做法…" required>${esc(s.text)}</textarea>
 <label class="annotation">${ic('lightbulb')}<textarea rows="1" class="memo" aria-label="步骤标注" maxlength="2000" placeholder="写下火候、诀窍或易错点（选填）">${esc(s.note)}</textarea></label>${Tips.row(s)}</div>`
}
function renumber(){
 const steps=$$('.step-edit')
 steps.forEach((s,i)=>{
  s.querySelector('strong').textContent='步骤 '+(i+1)
  s.querySelector('[data-action="up"]').disabled=i===0
  s.querySelector('[data-action="down"]').disabled=i===steps.length-1
  s.querySelector('[data-action="del-step"]').disabled=steps.length===1
 })
 const items=$$('.ingredient')
 items.forEach(el=>el.querySelector('button').disabled=items.length===1)
 $('[data-action="add-item"]').disabled=items.length>=100
 $('[data-action="add-step"]').disabled=steps.length>=100
}
function coverPreview(){
 $('#photo').innerHTML=editing.cover?`<img src="${esc(editing.cover)}" alt="菜谱封面"><span>更换封面</span>`:ic('image-plus')+'添加封面'
 $('[data-action="del-photo"]').hidden=!editing.cover
}
function editor(recipe,origin=''){
 formOrigin=origin
 editing=recipe?{...recipe}:{title:'',categoryIds:categories.some(c=>c.id===category)?[category]:[],difficulty:'简单',minutes:15,servings:2,cover:'',sourceUrl:'',ingredients:[{}],steps:[{}]}
 const r=editing
 if(r.id&&r.version){
  const identify=(row,i)=>({...row,rowId:row.rowId||'orig_'+r.version+'_'+i})
  r.ingredients=r.ingredients.map(identify)
  r.steps=r.steps.map((s,i)=>({...identify(s,i),notes:(s.notes||[]).map(identify)}))
 }
 show('edit',r.id?'编辑菜谱':origin==='import'?'核对视频草稿':'新建菜谱',`<form id="editor" autocomplete="off">
 <div class="content">
 ${origin==='import'?`<div class="notice">${ic('sparkles')}<p>草稿还未保存。知识来源由解析工具标注，请对照原视频核对用量、时间和来源。点注解旁的铅笔可更正。${r.steps.some(s=>s.notes?.some(n=>!n.source))?'旧格式的注解未标来源，请单独核对。':''}</p></div>`:''}
 <div class="form-top"><div class="upload-wrap"><label class="upload"><input type="file" accept="image/*" id="file"><span id="photo"></span></label>${ib('del-photo','x','移除封面')}</div>
 <div class="basic"><label>菜名<input name="title" required maxlength="80" placeholder="给这道菜起个名字" value="${esc(r.title)}"></label>
 <div class="fields">
 <label>难度<select name="difficulty">${options(levels,r.difficulty)}</select></label>
 <label>用时（分）<input type="number" inputmode="numeric" name="minutes" required min="1" max="10080" value="${r.minutes}"></label>
 <label>几人份<input type="number" inputmode="numeric" name="servings" min="1" max="999" value="${r.servings}" required></label></div></div></div>
 <div class="editor-groups"><div class="row"><strong>分类</strong><small>可多选</small>${btn('quick-category','新建分类','plus','plain')}</div><div id="editor-groups">${Organize.picker(r.categoryIds||[])}</div>${Organize.quickForm()}</div>
 <h3>${ic('salad')}食材清单</h3>
 <div id="items">${r.ingredients.map(itemRow).join('')}</div>
 ${btn('add-item','添加食材','plus','add')}
 <h3>${ic('cooking-pot')}烹饪步骤</h3>
 <div id="steps">${r.steps.map(stepRow).join('')}</div>
 ${btn('add-step','添加步骤','plus','add')}
 <label class="url">来源链接（选填）<input type="url" maxlength="4096" name="sourceUrl" placeholder="https://" value="${esc(r.sourceUrl)}"></label>
 </div>
 <div class="footer"><div class="error" hidden></div>
 <div class="tp-undo" hidden><span role="status"></span><button type="button" data-tip="undo">撤销移除</button></div>
 <div class="cluster">${btn('close','取消')}<button class="btn primary">${ic('check')}保存菜谱</button></div></div></form>`,'wide')
 coverPreview();renumber()
 $$('#editor .memo,#editor .step-edit .text').forEach(el=>{if(el.value)el.style.height=(el.scrollHeight+2)+'px'})
 dirty=origin==='import'
}
async function uploadPhoto(file){
 if(!file)return
 if(!file.type.startsWith('image/')||file.type.includes('svg')||file.size>22000000)throw Error('请选择 22 MB 以内的 JPG、PNG 或 WebP 图片。')
 const url=URL.createObjectURL(file)
 try{
  const img=new Image()
  img.src=url
  await img.decode()
  const canvas=document.createElement('canvas'),ctx=canvas.getContext('2d')
  const scale=Math.min(1,1320/Math.max(img.naturalWidth,img.naturalHeight))
  canvas.width=Math.max(1,Math.round(img.naturalWidth*scale))
  canvas.height=Math.max(1,Math.round(img.naturalHeight*scale))
  ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height)
  ctx.drawImage(img,0,0,canvas.width,canvas.height)
  editing.cover=canvas.toDataURL('image/jpeg',.83)
  if(editing.cover.length>1900000)editing.cover=canvas.toDataURL('image/jpeg',.65)
  coverPreview()
  dirty=true
 }catch{throw Error('无法读取图片，请换一张 JPG 或 PNG 图片。')}
 finally{URL.revokeObjectURL(url);$('#file').value=''}
}
function updateRows(action,b){
 const step=b.closest('.step-edit')
 dirty=true
 if(action==='del-photo'){editing.cover='';coverPreview();return}
 if(action==='add-item'){$('#items').insertAdjacentHTML('beforeend',itemRow());$('.ingredient:last-child .name').focus()}
 if(action==='del-item')b.closest('.ingredient').remove()
 if(action==='add-step'){$('#steps').insertAdjacentHTML('beforeend',stepRow());$('.step-edit:last-child .text').focus()}
 if(action==='del-step')Tips.removeRow(step)
 if(action==='up')step.previousElementSibling.before(step)
 if(action==='down')step.nextElementSibling.after(step)
 if(['up','down'].includes(action))step.scrollIntoView({block:'nearest'})
 renumber()
}
async function saveRecipe(form){
 const fields=Object.fromEntries(new FormData(form))
 const recipe={...editing,...fields,records:undefined,categoryIds:Organize.checked('#editor-groups'),minutes:Number(fields.minutes),servings:Number(fields.servings),
  ingredients:$$('.ingredient').map(el=>({rowId:el.dataset.rowId,name:el.querySelector('.name').value.trim(),amount:el.querySelector('.amount').value.trim()})),
  steps:$$('.step-edit').map(el=>({rowId:el.dataset.rowId,text:el.querySelector('.text').value.trim(),note:el.querySelector('.memo').value.trim(),notes:Tips.read(el)}))}
 const copies=Tips.linkCopies(form)
 let saved,copy=false,recovered=0
 const changedBook=panelLibrary!==libraryId
 async function prepare(asCopy){
  const latest=await api('recipes')
  checkBook({libraryId:latest.libraryId||'',revision})
  const known=new Set(changedBook?[]:latest.categories.map(x=>x.id))
  const lost=recipe.categoryIds.filter(id=>!known.has(id))
  const names=lost.map(id=>$$('#editor-groups [data-id]').find(b=>b.dataset.id===id)?.textContent.trim()||id)
  const fixed=Tips.recoverLinks(recipe.steps,copies,changedBook?[]:latest.tips)
  if(!asCopy&&!lost.length&&!fixed.count)return false
  if(asCopy||lost.length){
   const question=changedBook?'菜谱本已更换，另存到新菜谱本？':asCopy?'这道菜已在别处改动':'已选分类有变化'
   const notice=changedBook?'将按当前草稿另存新菜谱，原来的关联注解转为独立副本。':
    asCopy?'已保留电脑上的版本。可以将现在的内容另存为一份新菜谱。':''
   const categoriesNotice=names.length?'将移除'+(changedBook?'原菜谱本的':'已失效的')+'分类「'+names.join('」「')+'」。'+(changedBook?'':'取消可重新选择分类。'):''
   const ok=await ask(question,notice+categoriesNotice,asCopy?'另存副本':'移除并保存')
   if(!ok){
    if(lost.length&&!changedBook){
     adopt(latest)
     $('#editor-groups').innerHTML=Organize.picker(recipe.categoryIds)
     dirty=true
    }
    return null
   }
  }
  recipe.categoryIds=recipe.categoryIds.filter(id=>known.has(id))
  recipe.steps=fixed.steps
  recovered+=fixed.count
  return true
 }
 async function submit(asCopy){
  const send=()=>asCopy?createOnce(form,'recipes',{...recipe,id:undefined,title:recipe.title.slice(0,76)+'（副本）'}):
   recipe.id?api('recipes/'+recipe.id,'PUT',recipe):createOnce(form,'recipes',recipe)
  try{return await send()}
  catch(e){
   if(e.status!==400||!copies.size&&!recipe.categoryIds.length)throw e
   const repaired=await prepare(false)
   if(repaired===null)return
   if(!repaired)throw e
   return send()
  }
 }
 copy=changedBook
 if(!copy){
  try{saved=await submit(false)}
  catch(e){
   if(!recipe.id||![409,404].includes(e.status)||e.code==='LIBRARY_MISMATCH')throw e
   copy=true
  }
 }
 if(copy){
  if(!await prepare(true))return
  saved=await submit(true)
 }
 if(!saved)return
 const r=saved.recipe
 recipes=!recipe.id||copy?[r,...recipes.filter(a=>a.id!==r.id)]:recipes.map(a=>a.id===r.id?r:a)
 if(!recipe.id||copy)resetList()
 else render()
 dirty=false
 detail(r)
 if(recovered){
  const notice=document.createElement('p')
  notice.className='tp-recovered'
  notice.setAttribute('role','status')
  notice.textContent='有 '+recovered+' 条关联注解在当前菜谱本已失效，原文已保存为独立副本。'
  $('#panel .detail').prepend(notice)
 }
 synchronize(true)
}
const modeHelp={
 gemini:'仅支持公开的 YouTube 视频。链接与补充字幕将发送给配置的模型。',
 video_url:'填写可直接访问的视频文件链接。模型需支持 video_url 视频输入。',
 transcript:'填写原视频链接并粘贴文字稿。仅字幕发给模型，原链接留作出处。'
}
const agentNames={http:'自定义 HTTP 服务',codex:'Codex CLI',agy:'Antigravity CLI（AGY）'}
const agentName=()=>agentNames[info.agentType]||agentNames.http
function channelLabel(id){
 const title=id==='llm'?'大模型 API':id==='agent'?'本地 Agent':'手动交接'
 return `<button type="button" data-action="channel" data-to="${id}">${ic(id==='llm'?'sparkles':id==='agent'?'bot':'copy')}${title}</button>`
}
function readImport(){
 const f=$('#import')
 if(!f)return
 importData={...importData,...Object.fromEntries(new FormData(f))}
}
function importHasText(){
 return $$('#import [name]').some(field=>field.value.trim())
}
function markImportChange(field){
 dirty=importHasText()
 const result=$('#import [name=result]')
 if(!result)return
 if(field==='result'){
  importData.resultTemplate=Prompts.resultTemplate()
  importData.stale=!!result.value.trim()&&Prompts.isStale(importData.resultTemplate)
 }
 else if(result.value.trim())importData.stale=true
 $('#result-warning').hidden=!importData.stale
}
function videoForm(fresh=false){
 if(fresh)importData={provider:info.video.agent&&!info.video.llm?'agent':'llm',url:'',transcript:'',result:''}
 const d=importData
 formOrigin=''
 show('import','视频导入',`<form id="import"><div class="content">
 <div class="switches">${['llm','agent','manual'].map(channelLabel).join('')}</div>
 <div class="hint" id="instructions"></div>
 <label>视频链接<input type="url" name="url" required placeholder="粘贴视频分享链接" maxlength="4096" value="${esc(d.url)}"></label>
 <label><span id="subtitles"></span><textarea name="transcript" rows="4" maxlength="50000" placeholder="可粘贴视频字幕、口播稿或作者发布的做法">${esc(d.transcript)}</textarea></label>
 ${Prompts.importMarkup(d)}
 <div id="handoff" hidden>${btn('prompt','复制任务给 Agent','copy','add')}<label hidden id="promptLabel">待转交的任务<textarea readonly id="promptText" rows="4"></textarea></label>
 <label>粘贴工具返回的 JSON<textarea name="result" maxlength="1048576" rows="5" placeholder="粘贴 Codex、AGY 等工具返回的完整菜谱结果">${esc(d.result)}</textarea></label>
 <div class="notice" id="result-warning" role="status" ${d.stale?'':'hidden'}>导入材料已改变，请核对上面的结果是否对应本次任务。</div></div>
 <div id="unavailable" class="notice" hidden></div>
 <p class="hint">只提交有权处理的素材。生成后可先修改，再决定是否保存。</p>
 </div><div class="footer"><div class="error" hidden></div><div id="import-status" role="status" hidden></div><div class="cluster">${btn('close','取消')}<button class="btn primary" id="parse">${ic('sparkles')}生成草稿</button></div></div></form>`)
 channel(d.provider)
 dirty=importHasText()
}
function channel(id){
 importData.provider=id
 const manual=id==='manual', agent=id==='agent',sub=id==='llm'&&info.mode==='transcript'
 const usable=manual||info.video[id]
 $$('.switches button').forEach(b=>{b.classList.toggle('chosen',b.dataset.to===id);b.setAttribute('aria-pressed',b.dataset.to===id)})
 $('#instructions').textContent=manual?'复制任务给桌面上的 Codex 或 AGY，拿到结果后粘贴回来。无需配置 API。':
  agent?(usable?agentName()+' 会在电脑上接收任务。能否读取取决于工具权限和视频平台。工具可能调用云端模型并消耗账号额度。':'可使用电脑上已登录的 Codex、Antigravity（AGY），或自行提供的本机服务。'):modeHelp[info.mode]
 $('#handoff').hidden=!manual
 $('#subtitles').textContent=sub?'视频字幕（必填）':'补充字幕（选填）'
 $('[name="transcript"]').required=sub
 $('[name="result"]').required=manual
 $('#parse').disabled=!usable
 $('#parse').innerHTML=ic('sparkles')+(manual?'读取结果':'生成草稿')
 $('#unavailable').hidden=usable
 $('#unavailable').innerHTML=info.local?`<p>${agent?'请选择并启用可用的本地工具。':'还没有可用的模型配置。'}</p>${btn('setup','去设置','settings')}`:'请在电脑端的设置中配置解析服务并允许此设备使用，或选择手动交接。'
 $('#import .error').hidden=true
}
async function copyPrompt(){
 readImport()
 const {url,transcript}=importData
 if(!$('[name="url"]').reportValidity())return
 const request={url,transcript,...Prompts.request()}
 const unchanged=()=>['url','transcript','extra'].every(key=>$('#import [name='+key+']').value===request[key])&&$('#pt-updated').hidden
 const data=await api('manual/prompt','POST',request)
 if(!unchanged())return toast('任务内容已变，请重新复制')
 $('#promptText').value=data.prompt
 try{
  await navigator.clipboard.writeText(data.prompt)
 }catch{
  if(!unchanged())return toast('任务内容已变，请重新复制')
  $('#promptLabel').hidden=false
  $('#promptText').select()
  if(!document.execCommand('copy')){$('[data-action="prompt"]').textContent='请长按或选中下方文字复制';return}
 }
 if(unchanged())$('[data-action="prompt"]').textContent='已复制任务，可粘贴到 Codex 或 AGY'
 else toast('任务内容已变，请重新复制')
}
async function parseRecipe(){
 readImport()
 const {provider,url,transcript,result}=importData
 const manual=provider==='manual'
 if(manual&&(importData.stale||Prompts.isStale(importData.resultTemplate))&&!await ask('继续使用之前的结果？','链接、字幕、模板或要求已更改。请确认这份结果与当前任务一致。','已核对，继续'))return
 const payload=manual?{url,result,...Prompts.manualTemplate()}:{url,provider,transcript,...Prompts.request()}
 const button=$('#parse'),label=button.innerHTML
 const content=$('#import .content'),cancel=$('#import [data-action=close]'),status=$('#import-status')
 const close=$('#panel .modal-head [data-action=close]')
 const controller=new AbortController()
 // Ending this wait does not imply an external model stopped running.
 const task={cancel:()=>{task.cancelled=true;controller.abort()}}
 pendingImport=task
 content.inert=true
 cancel.textContent='停止等待'
 close.setAttribute('aria-label','停止等待')
 close.title='停止等待'
 status.textContent=manual?'停止等待会保留已填内容。':'停止等待会保留已填内容，电脑上的解析可能仍在运行。'
 status.hidden=false
 button.disabled=true;button.classList.add('waiting');button.innerHTML=ic('loader-circle')+'正在整理…'
 try{
  const data=await api(manual?'manual/draft':'video','POST',payload,controller)
  if(task.cancelled||!button.isConnected)return
  // 旧服务生成的 note 不提供来源，转为可核对、更正的独立注解。
  for(const step of data.recipe.steps){
   if(step.note&&!step.notes?.length){
    step.notes=[{title:'',text:step.note}]
    step.note=''
   }
  }
  editor(data.recipe,'import')
 }catch(e){
  if(!task.cancelled)throw e
 }finally{
  pendingImport=null
  content.inert=false
  cancel.textContent='取消'
  close.setAttribute('aria-label','关闭')
  close.title='关闭'
  button.disabled=false;button.classList.remove('waiting');button.innerHTML=label
  status.hidden=!task.cancelled
  if(task.cancelled){
   status.textContent=manual?'已停止等待，输入已保留。':'已停止等待，输入已保留。电脑上的解析可能仍在运行。'
   button.focus({preventScroll:true})
  }
 }
}

function devices(){
 if(Modes.device)return Modes.devices()
 const preview=info.memory
 return `<div class="devices"><p class="version-label">玛卡巴卡菜谱 · 1.8.1</p>
 ${Modes.card()}${Offline.deviceCard()}${SyncUI.tools()}
 ${Background.autoStartBox()}
 ${info.local&&info.backupWarning?'<div class="error">'+esc(info.backupWarning)+'</div>':''}
 ${info.local?info.solo?'<p>单机运行，未开放局域网连接。若要开启共享，请先退出本服务，双击「启动菜谱.cmd」。</p>':preview?`<div class="notice">${ic('info')}<p>正在临时预览。仅限本机，结束服务后本次改动会清空。</p></div>`:
 `<div class="pairing"><h3>${ic('smartphone')}连接手机</h3>
 <p>让手机和电脑连接同一家庭网络，在安卓客户端输入下方地址，再输入配对码。</p>
 <div id="pc-addresses">${Background.addresses()}</div>
 <div class="reader-codes"><div><div class="row">设备配对码 <strong id="pc-reader-code">${esc(info.readerCode||"暂不可用")}</strong></div><p>手机可浏览菜谱、调整分类和增删步骤批注。</p></div></div>
 <small>重启服务后配对码会更换。请仅在可信的家庭网络中使用。</small></div>`:
 Phone.active?`<h3>${ic('monitor')}同步电脑</h3><code>${esc(location.host)}</code><p>本机菜谱按电脑地址分别保存。换地址前，请先同步或导出备份。</p><div class="cluster">${token?btn('sync-unpair','断开配对','smartphone'):''}${changeComputer}</div>`:
 `<h3>${ic('monitor')}已连接电脑</h3><code>${esc(location.host)}</code><p>菜谱保存在电脑上。换手机时，连接这台电脑并重新配对即可。</p>
 <div class="cluster">${btn('unpair','解除配对','smartphone')}${changeComputer}</div>`}
 ${info.local?`<h3>${ic('hard-drive')}菜谱备份</h3>
 <p>${preview?'可下载当前预览的菜谱副本。':'菜谱保存在程序目录的 data/recipes.json。每天自动备份，建议另存一份到其他设备。'}</p>${btn('backup','下载菜谱备份','download')}
 <p class="hint">备份包含照片、分类、排序、步骤标注、通用注解、实践记录和提示词模板，不含模型密钥。</p>`:
 `<h3>${ic('bot')}视频解析</h3><p>大模型 API · ${info.video.llm?'已配置':'未配置'}<br>${agentName()} · ${info.video.agent?'已配置':'未启用'}</p><p class="hint">请在电脑本机网页调整解析方式和访问权限。</p>`}
 </div>`
}
function keyField(type,hasKey){
 return `<label>${type==='llm'?'API 密钥':'接口密钥（选填）'}<input type="password" name="${type}Key" autocomplete="new-password" maxlength="4096" placeholder="${hasKey?'已保存，留空沿用原密钥':'输入密钥'}"></label>
 ${hasKey?`<label class="checkbox"><input type="checkbox" name="${type}Clear">清除已保存的密钥</label>`:''}`
}
function selectMap(name,dict,selected){
 return `<select name="${name}">${Object.entries(dict).map(([k,v])=>`<option value="${k}" ${k===selected?'selected':''}>${esc(v)}</option>`).join('')}</select>`
}
function configMarkup({llm,agent}){
 return `<form id="settings">
 <div class="content">
 <h3>${ic('bot')}本地 Agent</h3>
 <label>电脑上的工具${selectMap('agentType',{off:'未启用 · 可选 Codex 或 AGY',codex:agentNames.codex,agy:agentNames.agy,http:agentNames.http},agent.type==='http'&&!agent.endpoint?'off':agent.type)}</label>
 <p class="hint" id="local-hint">选择已安装并登录的命令行工具。只有桌面聊天窗口时，可在视频导入中使用「手动交接」。</p>
 <div id="cli"><div class="hint" id="detected"></div>
 <label class="checkbox"><input type="checkbox" name="allowMobile" ${agent.allowMobile?'checked':''}>允许兼容旧版的已授权设备调用此工具</label>
 <p class="hint">工具可使用电脑上已登录的账号并调用云端模型。只向可信设备开放。切换工具后需重新开启。</p></div>
 <div id="http"><label>本机服务地址<input type="url" maxlength="2048" name="agentEndpoint" value="${esc(agent.endpoint)}" placeholder="http://127.0.0.1:8791/recipe"></label>${keyField('agent',agent.hasKey)}
 <p class="hint">供已运行的本地 HTTP 服务使用。留空停用。配置后兼容旧版的已授权设备可以提交链接。</p></div>
 <h3>${ic('sparkles')}大模型 API</h3>
 <label>解析模式${selectMap('mode',{gemini:'Gemini · YouTube 公开视频',video_url:'兼容接口 · 视频文件直链',transcript:'兼容接口 · 仅解析字幕'},llm.mode)}</label>
 <p class="hint" id="mode-help"></p>
 <label>模型名称<input name="model" value="${esc(llm.model)}" maxlength="128" placeholder="服务商提供的模型名称"></label>
 <label>接口地址<input type="url" name="llmEndpoint" value="${esc(llm.endpoint)}" maxlength="2048"></label>
 ${keyField('llm',llm.hasKey)}
 <p class="hint">仅在信任的电脑上配置。密钥保存在电脑的 data/config.json 中，不会回传至手机。配置后兼容旧版的已授权设备可发起调用，可能消耗额度。</p>
 </div><div class="footer"><div class="error" hidden></div><div class="cluster">${btn('close','取消')}<button class="btn primary">${ic('check')}保存设置</button></div></div></form>`
}
function updateSettings(){
 const type=$('[name="agentType"]').value,mode=$('[name="mode"]').value
 $('#cli').hidden=type==='http'||type==='off'
 $('#local-hint').hidden=type!=='off'
 $('#http').hidden=type!=='http'
 $('#http').querySelectorAll('input').forEach(el=>el.disabled=type!=='http')
 const exists=info.cli?.[type]
 $('#detected').textContent=(exists?'已找到程序。请确保已登录并可在命令行使用。尚未验证视频读取能力。':'未找到程序。请先安装对应命令行工具并加入 PATH，再重启服务。也可以用手动交接。')
 $('#mode-help').textContent=modeHelp[mode]
 $('[name="llmEndpoint"]').placeholder=mode==='gemini'?'留空使用官方 v1beta 地址':'https://服务商域名/v1/chat/completions'
}
async function settings(tab='providers',origin=''){
 if(phoneView&&!info.offline)return DishNotes.settings()
 if(info.offline)return Offline.settings()
 if(!info.local)tab='devices'
 const config=tab==='providers'?await api('config'):null
 formOrigin=origin
 show('settings','设置',`${Prompts.tabs(tab)}
 ${config?configMarkup(config):`<div class="content">${devices()}<div class="error" hidden></div></div>`}`)
 if(config)updateSettings()
 else{Offline.refresh();Background.loadPC()}
}
async function saveConfig(form){
 const x=Object.fromEntries(new FormData(form))
 const old=await api('config')
 function entry(type){
  const item={endpoint:x[type+'Endpoint']?.trim()??old[type].endpoint}
  if(x[type+'Clear'])item.apiKey=''
  else if(x[type+'Key'])item.apiKey=x[type+'Key'].trim()
  return item
 }
 const payload={llm:{...entry('llm'),mode:x.mode,model:x.model.trim()},
  agent:x.agentType==='off'?{type:'http',endpoint:'',apiKey:'',allowMobile:false}:{...entry('agent'),type:x.agentType,allowMobile:x.agentType!=='http'&&!!x.allowMobile}}
 if(x.agentType==='off'&&(old.agent.endpoint||old.agent.hasKey)&&!await ask('停用本地 Agent？','已保存的自定义 HTTP 地址和接口密钥也会被清除。','停用并清除',true))return
 await api('config','PUT',payload)
 info=await api('status')
 dirty=false
 if(formOrigin==='import')videoForm()
 else{closePanel();toast(info.memory?'本次预览设置已更新':'设置已保存')}
}
async function backup(){
 const {schema,recipes,categories,tips,promptSettings,trash,libraryId}=await api('recipes')
 const a=document.createElement('a')
 a.href=URL.createObjectURL(new Blob([JSON.stringify({schema,recipes,categories,tips,promptSettings,trash,libraryId},null,2)],{type:'application/json'}))
 a.download='菜谱备份-'+new Date().toISOString().slice(0,10)+'.json'
 a.click();setTimeout(()=>URL.revokeObjectURL(a.href),5000)
}
async function repair(code,root=$('#pair')){
 const remember=!!root?.querySelector('[name=remember]')?.checked,name=root?.querySelector('[name=device]')?.value.trim()||(android?'安卓手机':'网页设备')
 const existing=Phone.state().local
 if(existing&&!Phone.isReader()&&existing.pending.length){
  if(!await ask('旧版副本还有未同步的修改','建议先在同步中心导出整本备份，可在单机模式导入。重新配对后，原副本仍在手机里，但不会自动转入新连接。','我已备份，继续配对'))return
 }
 // This field negotiates LAN capabilities. Original 1.8 servers require this exact value.
 const result=await api('pair','POST',{code,remember,name,clientVersion:'1.8.0'})
 token=result.token
 try{localStorage.setItem(tokenKey,token)}catch{}
 await Phone.paired(result)
 if(Phone.active){Background.reset();await Phone.poll();return}
 await synchronize(true)
}
// Read the form synchronously in task() before disabling its controls. Keep
// confirmations and the video cancel action outside the locked controls.
async function saving(form,task){
 const inputs=[...form.querySelectorAll('input:enabled,textarea:enabled,button:enabled,select:enabled')]
 const pending=task()
 form.inert=true
 form.setAttribute('aria-busy','true')
 inputs.forEach(el=>el.disabled=true)
 try{return await pending}
 finally{
  inputs.forEach(el=>el.disabled=false)
  form.inert=false
  form.removeAttribute('aria-busy')
 }
}
async function run(task){
 if(busy)return
 busy=true
 const error=$('#panel .error')||$('#pair .error')
 if(error)error.hidden=true
 try{await task()}
 catch(e){
  if(!Phone.active&&e.status===401&&screen&&info&&!info.local){
   const ok=await ask('请重新配对','电脑端配对码已更换，请输入新的配对码。原来的编辑内容会保留。','重新配对',false,'<input name="code" aria-label="配对码" required pattern="[0-9]{8}" inputmode="numeric" maxlength="8">')
   if(ok){
    try{await repair($('#confirm input').value);problem('已重新配对，请再次提交。')}catch(err){problem(err.message)}
   }
  }else problem(e.message)
  if((e.status===409||e.status===404)&&screen!=='dish-note'){
   if(['groups','manage','assign','arrange'].includes(screen)){
    Organize.finish();closePanel();toast('内容已在其他设备更新，请重新操作')
   }
   await synchronize(true)
   if(error&&!error.isConnected&&panel.open)problem('本次操作已取消，请核对最新内容。'+e.message)
  }
 }finally{busy=false}
}
async function action(b){
 const a=b.dataset.action
 if(a.startsWith('mode-'))return Modes.action(a,b)
 if(a==='retry')return synchronize(true)
 if(a.startsWith('dish-'))return DishNotes.action(a,b)
 if(phoneView&&!DishNotes.allowed(a))return
 if(Phone.isReader()&&!ReaderUI.allowed(a)&&a!=='sync-resolve')return
 if(a.startsWith('reader-'))return Phone.isReader()&&ReaderUI.action(a,b)
 if(a.startsWith('sync-'))return SyncUI.action(a,b)
 if(a.startsWith('auto-')&&info?.authorized)return Background.action(a,b)
 if(a.startsWith('off-'))return Offline.action(a)
 if(!info?.authorized)return
 if(info.offline&&!Offline.allowed(a))return
 if(a==='cook')return Cook.open(current)
 if(a.startsWith('rec-'))return Records.action(a,b)
 if(a.startsWith('pt-'))return Prompts.action(a,b)
 if(a==='tips'){Tips.open();return}
 if(Organize.handles(a))return Organize.action(a,b)
 if(a==='home'||a==='favorites'||a==='clear'){
  resetList(a==='favorites'||a==='clear'&&favorites)
  if(a!=='clear')window.scrollTo({top:0})
 }
 if(a==='filter'){
  category=b.dataset.id;render()
  const selected=$('.filters .active')
  if(selected.offsetLeft+selected.offsetWidth>$('.filters').getBoundingClientRect().right||selected.getBoundingClientRect().left<$('.filters').getBoundingClientRect().left)selected.scrollIntoView({inline:'nearest',block:'nearest'})
 }
 if(a==='detail'){
  if(Organize.toggle(b.dataset.id))return
  detail(recipes.find(r=>r.id===b.dataset.id))
 }
 if(a==='heart')await favorite(screen==='detail'?current:recipes.find(r=>r.id===b.dataset.id))
 if(a==='random'){
  if(!shown.length)return toast('当前没有可选菜谱，请先调整筛选条件')
  const pool=shown.length>1?shown.filter(r=>r.id!==lastRandom):shown
  const r=pool[Math.floor(Math.random()*pool.length)];lastRandom=r.id;detail(r)
 }
 if(a==='new')editor()
 if(a==='edit')editor(current,'detail')
 if(a==='remove')await removeRecipe()
 if(['del-photo','del-item','del-step','add-item','add-step','up','down'].includes(a))updateRows(a,b)
 if(a==='import'){info=await api('status');videoForm(true)}
 if(a==='channel')channel(b.dataset.to)
 if(a==='prompt')await copyPrompt()
 if(a==='setup'){readImport();await settings('providers','import')}
 if(a==='settings'||a==='connection'){
  if(dirty&&!await ask('切换设置页？','本页未保存的修改会丢失。','放弃修改',true))return
  if(a==='connection'&&phoneView&&Phone.isReader()&&Phone.state().local)return SyncUI.center()
  await settings(a==='settings'?'providers':'devices',formOrigin)
 }
 if(a==='backup')await backup()
 if(a==='unpair'&&await ask('解除与电脑的配对？','本机的离线副本会清除，下次连接需要重新输入配对码。电脑上的菜谱会保留。','解除配对',true)){
  try{await network('pair','DELETE')}catch{}
  Offline.unpaired()
  token='';try{localStorage.removeItem(tokenKey)}catch{}
  closePanel();recipes=[];tips=[];categories=[];Organize.finish();render();await synchronize(true)
 }
}
document.addEventListener('click',event=>{
 const b=event.target.closest('[data-action]')
 if(!b)return
 if(b.dataset.action==='close'){leave();return}
 if(busy)return
 run(()=>action(b))
})
document.addEventListener('paste',e=>{
 if(e.target.name!=='url'||!e.target.closest('#import'))return
 const raw=e.clipboardData?.getData('text/plain').trim()||''
 const links=raw.match(/https?:\/\/[^\s\u3000<>「」【】《》"“”]+/gi)
 if(links?.length!==1||raw===links[0])return
 e.preventDefault()
 e.target.value=links[0].replace(/[。，、！；]+$/,'')
 e.target.dispatchEvent(new Event('input',{bubbles:true}))
})
document.addEventListener('input',e=>{
 if(e.target.closest('#editor,#settings,#dish-note'))dirty=true
 if(e.target.closest('#import')&&e.target.name)markImportChange(e.target.name)
 if(e.target.id==='query')render()
 if(e.target.classList.contains('memo')){
  e.target.style.height='auto'
  e.target.style.height=e.target.scrollHeight+'px'
 }
})
document.addEventListener('change',e=>{
 const el=e.target
 if(el.id==='sort')render()
 if(el.id==='file')run(()=>uploadPhoto(el.files[0]))
 if(el.name==='agentType')$('[name="allowMobile"]').checked=false
 if(['agentType','mode'].includes(el.name))updateSettings()
})
document.addEventListener('submit',e=>{
 const form=e.target
 if(form.closest('#confirm'))return
 e.preventDefault()
 if(form.id==='pair')run(()=>repair($('#pair input').value))
 if(form.id==='dish-note')return run(()=>saving(form,()=>DishNotes.save(form)))
 if(phoneView&&form.id!=='reader-note')return
 if(Phone.isReader()&&!['rec-form','rec-target','reader-note'].includes(form.id))return
 if(form.id==='reader-note'&&Phone.isReader())run(()=>saving(form,()=>ReaderUI.save(form)))
 if(form.id==='editor')run(()=>saving(form,()=>saveRecipe(form)))
 if(form.id==='import')run(parseRecipe)
 if(form.id==='settings')run(()=>saving(form,()=>saveConfig(form)))
 if(form.id==='pt-editor')run(()=>saving(form,Prompts.save))
 if(form.id==='rec-form')run(()=>saving(form,Records.save))
 if(form.id==='rec-target')run(()=>saving(form,Records.transfer))
})
document.addEventListener('keydown',e=>{
 if(e.key==='/'&&!panel.open&&!overlay&&!$('#home').hidden&&document.activeElement!==$('#query')){e.preventDefault();$('#query').focus()}
})
document.addEventListener('visibilitychange',()=>{if(!document.hidden&&!info?.offline)synchronize()})
setInterval(()=>{if(!document.hidden&&!busy&&!info?.offline)synchronize()},Modes.cloud?60000:10000)
document.addEventListener('DOMContentLoaded',()=>synchronize())


