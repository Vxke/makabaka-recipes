'use strict'
// 分类与菜谱管理。ID 由服务端生成，手动顺序以完整菜谱数组为准。
const Organize=(()=>{
 const commands='manage categories group-new group-save group-edit group-erase group-up group-down group-cancel group-icon assign apply-assignment erase multi select-all clear-selection cancel-multi arrange earlier later first last open-edit quick-category quick-ok quick-hide pick-group'.split(' ')
 let selected=null, targetIds=[],groupId='',originalGroup,gesture=null,blockTileUntil=0
 const glyphs=['','🍳','🥗','🍚','🥘','🍗','🐟','🥣','🍰','🥐','☕','🧋','🥢','🍱','🌶️','🌿','⭐','❤️']
 const titleFor=c=>c.icon?c.icon+' '+c.name:c.name
 function names(r){return (r.categoryIds||[]).map(id=>categories.find(c=>c.id===id)?.name).filter(Boolean)}
 function labelFor(r){return names(r).join(' · ')||'未分类'}
 const foot=(action,text)=>`<div class="footer"><div class="error" hidden></div><div class="cluster">${btn('close','取消')}${btn(action,text,'check','primary')}</div></div>`
 function picker(ids){
  if(!categories.length)return '<p class="hint">还没有分类，可以先新建一个。</p>'
  return `<div class="group-options">${categories.map(c=>`<button type="button" data-action="pick-group" data-id="${c.id}" aria-pressed="${ids.includes(c.id)}">${esc(titleFor(c))}${ic('check')}</button>`).join('')}</div>`
 }
 function checked(wrapper){return $$(wrapper+' [data-action=pick-group][aria-pressed=true]').map(x=>x.dataset.id)}
 function quickForm(){
  return `<div class="quick-form" hidden><input aria-label="新分类名称" placeholder="输入分类名称" maxlength="30" autocomplete="off">${ib('quick-ok','check','创建并选中分类')}${ib('quick-hide','x','取消新建分类')}</div>`
 }
 function editGroup(c){
  groupId=c?.id||''
  originalGroup=c
  const name=esc(c?.name),icon=esc(c?.icon)
  show('group-edit',c?'编辑分类':'新建分类',`<form id="group-form"><div class="content">
   <div class="group-fields"><label>图标<input id="group-icon" placeholder="可选" maxlength="16" value="${icon}"></label>
   <label>分类名称<input id="group-name" maxlength="30" required placeholder="例如 周末早午餐" value="${name}" autocomplete="off"></label></div>
   <div class="glyphs">${glyphs.map(g=>`<button type="button" data-action="group-icon" aria-label="${g||'不使用图标'}" data-icon-value="${g}" aria-pressed="${icon===g}">${g||'无'}</button>`).join('')}</div>
   <p class="hint">可选择常用图标，或在图标栏输入自己喜欢的表情。</p></div>
   <div class="footer"><div class="error" hidden></div><div class="cluster">${btn('group-cancel','取消')}<button class="btn primary">${ic('check')}保存分类</button></div></div></form>`)
  $('#group-name').focus()
 }
 function groups(keep=0){
  show('groups','管理分类',`<div class="content categories-panel"><div class="row"><p class="hint">共 ${categories.length} 个分类</p>${btn('group-new','新建分类','plus','primary')}</div>
  ${categories.map((c,i)=>{
   const total=recipes.filter(r=>r.categoryIds.includes(c.id)).length
   return `<div class="group-row" data-id="${c.id}"><div class="group-label">${esc(titleFor(c))}<small>${total} 道</small></div>
   ${ib('group-up','arrow-up','上移分类',i===0?'disabled':'')}${ib('group-down','arrow-down','下移分类',i===categories.length-1?'disabled':'')}
   ${ib('group-edit','pencil','编辑分类')}${ib('group-erase','trash-2','删除分类')}</div>`
  }).join('')||'<p>添加第一个分类，整理喜欢的菜谱。</p>'}
  <p class="hint">调整顺序后，两端同步显示。删除分类会保留其中的菜谱。</p><div class="error" hidden></div></div>`)
  panel.scrollTop=keep
 }
 function selectedItems(ids){
  const keys=new Set(ids),visible=new Set(shown.map(r=>r.id))
  const items=recipes.filter(r=>keys.has(r.id))
  const hidden=items.filter(r=>!visible.has(r.id)).length
  const names=items.map(r=>`<li>${esc(r.title)}${visible.has(r.id)?'':'<small>筛选外</small>'}</li>`).join('')
  return `<div class="selected-list">${hidden?`<b>其中 ${hidden} 道不在当前结果中</b>`:''}<ul tabindex="0" aria-label="选中的菜谱">${names}</ul></div>`
 }
 function assign(ids){
  targetIds=[...ids]
  const single=targetIds.length===1
  const item=recipes.find(r=>r.id===targetIds[0])
  if(!item)return
  show('assign','设置分类',`<div class="content">
   <div class="manage-item">${cover(item)}<div><strong>${single?esc(item.title):'已选 '+targetIds.length+' 道菜'}</strong><p class="hint">${single?'可选择多个分类，全部取消后归入未分类。':'默认保留每道菜原有的分类。'}</p></div></div>
   ${selected&&targetIds.some(id=>!shown.some(r=>r.id===id))?selectedItems(targetIds):''}
   ${single?'':`<div class="assign-mode"><label><input type="radio" name="assignMode" value="add" checked> 追加分类</label><label><input type="radio" name="assignMode" value="replace"> 替换原分类</label></div>`}
   <div class="row group-heading"><strong>选择分类</strong>${btn('quick-category','新建分类','plus','plain')}</div>
   <div id="assign-groups">${picker(single?item.categoryIds:[])}</div>${quickForm()}</div>${foot('apply-assignment','保存分类')}`)
 }
 const option=(action,icon,label,extra='')=>`<button type="button" class="menu-action ${extra}" data-action="${action}">${ic(icon)}${label}${ic('chevron-right')}</button>`
 function manage(id){
  if(selected){toggle(id);return}
  const r=recipes.find(x=>x.id===id)
  if(!r)return
  targetIds=[id]
  show('manage','管理菜谱',`<div class="content manage-panel">
   <div class="manage-item">${cover(r)}<div><strong>${esc(r.title)}</strong><p class="hint">${esc(labelFor(r))}</p></div></div>
   ${option('assign','tags','设置分类')}${option('arrange','arrow-up-down','调整排序')}${option('open-edit','pencil','编辑菜谱')}${option('multi','list-checks','批量管理')}${option('erase','trash-2','删除菜谱','remove-red')}
   <p class="hint">也可以在列表里长按后拖动，或直接用鼠标拖动卡片。</p><div class="error" hidden></div></div>`,'compact')
 }
 function arrange(id){
  const r=recipes.find(x=>x.id===id)
  const index=recipes.indexOf(r)
  if(index<0)return
  show('arrange','调整排序',`<div class="content">
  <div class="manage-item">${cover(r)}<div><strong>${esc(r.title)}</strong><p class="hint">手动排序第 ${index+1} 位 · 共 ${recipes.length} 道菜</p></div></div>
  <div class="order-controls">${[['first','arrow-up-to-line','置顶'],['earlier','arrow-up','上移'],['later','arrow-down','下移'],['last','arrow-down-to-line','置底']].map(([a,i,t],n)=>`<button class="btn" data-action="${a}" ${(n<2?index===0:index===recipes.length-1)?'disabled':''}>${ic(i)}${t}</button>`).join('')}</div>
  <p class="hint">手动顺序在所有设备上共用。也可以直接填写希望排到的位置。</p>
  <form id="order-form"><label>移到第几位<input required id="slot" type="number" min="1" max="${recipes.length}" inputmode="numeric" value="${index+1}"></label><button class="btn primary">移到这里</button></form><div class="error" hidden></div></div>`)
 }
 function finish(){
  selected=null
  updateSelection()
 }
 function toggle(id){
  if(!selected)return false
  if(selected.has(id))selected.delete(id)
  else selected.add(id)
  updateSelection()
  return true
 }
 function updateSelection(){
  const bar=$('#multi')
  bar.hidden=!selected
  $('#grid').classList.toggle('selecting',!!selected)
  document.body.classList.toggle('multi-on',!!selected)
  $$('.card[data-key]').forEach(el=>{
   el.classList.toggle('marked',!!selected?.has(el.dataset.key))
   if(selected)el.querySelector('.tile').setAttribute('aria-pressed',selected.has(el.dataset.key))
   else el.querySelector('.tile').removeAttribute('aria-pressed')
  })
  if(!selected){bar.innerHTML='';return}
  const keys=new Set(recipes.map(r=>r.id))
  for(const id of selected)if(!keys.has(id))selected.delete(id)
  const visible=shown.filter(r=>selected.has(r.id)).length
  const all=shown.length&&visible===shown.length,hidden=selected.size-visible
  const inactive=selected.size?'':'disabled'
  bar.innerHTML=`<div class="selection-head"><span aria-live="polite">已选 ${selected.size} 道${hidden?`<b>筛选外 ${hidden} 道</b>`:''}</span>
   <button data-action="clear-selection" ${inactive}>清空选择</button>${ib('cancel-multi','x','退出批量管理')}</div>
   <div class="selection-actions"><button data-action="select-all" ${shown.length?'':'disabled'}>${all?'取消当前选择':'全选当前'}</button>
   <button data-action="assign" ${inactive}>${ic('tags')}分类</button>
   <button data-action="erase" class="remove-red" ${inactive}>${ic('trash-2')}删除</button></div>`
 }
 async function saveOrder(ids,announcement){
  await catalog('orderRecipes',{ids})
  $('#sort').value='manual'
  render()
  if(panel.open)closePanel()
  if(Phone.active){
   const pending=Phone.state().local?.pending?.length
   toast((announcement||'顺序已存到手机')+(pending?'，待同步':'，已同步到电脑'))
  }else toast(announcement||'已保存手动排序')
 }
 async function toIndex(index){
  const ids=recipes.map(r=>r.id),old=ids.indexOf(targetIds[0])
  if(old<0)return
  ids.splice(index,0,...ids.splice(old,1))
  await saveOrder(ids,'已移到第 '+(index+1)+' 位')
 }
 async function action(a,b){
  const id=b.dataset.id||b.closest('.group-row')?.dataset.id
  const group=categories.find(c=>c.id===id)
  const keep=panel.scrollTop
  if(a==='manage')return manage(id)
  if(a==='open-edit')return editor(recipes.find(r=>r.id===targetIds[0]))
  if(a==='categories')return groups()
  if(a==='group-new')return editGroup()
  if(a==='group-edit')return editGroup(group)
  if(a==='group-icon'){
   $('#group-icon').value=b.dataset.iconValue
   $$('.glyphs button').forEach(el=>el.setAttribute('aria-pressed',b===el))
   dirty=true
  }
  if(a==='group-save'){
   checkBook()
   const name=$('#group-name').value.trim(),icon=$('#group-icon').value.trim()
   if(!name)throw Error('请填写分类名称')
   const currentGroup=categories.find(c=>c.id===groupId)
   let id=groupId
   if(id&&(!currentGroup||currentGroup.name!==originalGroup.name||currentGroup.icon!==originalGroup.icon)){
    if(!await ask('原分类已更改或删除','已保留当前输入。是否另存为一个新分类？原有菜谱的分类不会变动。','另存新分类'))return
    id=''
   }
   if(categories.some(c=>c.id!==id&&c.name.toLowerCase()===name.toLowerCase())&&!uncertainCreates.has($('#group-form')))throw Error('分类名称已存在，请换一个名字。')
   const content=await catalog('saveCategory',{id,name,icon})
   const selectedId=id||content.createdCategoryId||content.categories[0].id
   groups()
   $$('.group-row').find(el=>el.dataset.id===selectedId)?.scrollIntoView({block:'nearest'})
   if(!groupId)$('.filters').scrollLeft=0
  }
  if(a==='group-cancel')return groups()
  if(a==='group-erase'){
   const view=visibleBook()
   if(!await ask('删除分类「'+group.name+'」？','对应菜谱和其他分类都会保留。没有其他分类的菜谱将放入「未分类」。','删除分类',true))return
   await catalog('removeCategory',{id},view);groups(keep)
  }
  if(a==='group-up'||a==='group-down'){
   const ids=categories.map(c=>c.id),index=ids.indexOf(id),next=index+(a==='group-up'?-1:1)
   if(index===-1||next<0||next>=ids.length)return
   ids.splice(next,0,...ids.splice(index,1))
   await catalog('orderCategories',{ids});groups(keep)
   $$('.group-row')[next]?.scrollIntoView({block:'nearest'})
  }
  if(a==='pick-group'){
   b.setAttribute('aria-pressed',String(b.getAttribute('aria-pressed')!=='true'))
   dirty=true
  }
  if(a==='quick-category'){$('.quick-form').hidden=false;$('.quick-form input').focus()}
  if(a==='quick-hide'){$('.quick-form').hidden=true;$('.quick-form input').value=''}
  if(a==='quick-ok'){
   const name=$('.quick-form input').value.trim()
   if(!name){$('.quick-form input').focus();throw Error('请填写分类名称')}
   const parent=screen==='assign'?'#assign-groups':'#editor-groups'
   const list=checked(parent)
   const data=await saving($('.quick-form'),()=>catalog('saveCategory',{name,icon:''}))
   $(parent).innerHTML=picker([...list,data.createdCategoryId||data.categories[0].id])
   $('.quick-form input').value='';$('.quick-form').hidden=true
   dirty=true
  }
  if(a==='assign')return assign(selected||targetIds)
  if(a==='apply-assignment'){
   const categoryIds=checked('#assign-groups')
   const mode=$('[name=assignMode]:checked')?.value||'replace'
   if(mode==='add'&&!categoryIds.length)throw Error('请选择要追加的分类')
   if(mode==='replace'&&targetIds.length>1&&!await ask('替换所选菜谱的分类？',categoryIds.length?'所选菜谱将只保留刚才勾选的分类。':'所选菜谱将全部变为未分类。','确认替换'))return
   await catalog('assign',{ids:targetIds,mode,categoryIds})
   finish();closePanel();toast('已更新 '+targetIds.length+' 道菜的分类')
  }
  if(a==='multi'){
   if(selected){finish();return}
   selected=new Set(panel.open?targetIds:[])
   if(panel.open)closePanel()
   updateSelection()
  }
  if(a==='select-all'){
   const all=shown.every(r=>selected.has(r.id))
   shown.forEach(r=>all?selected.delete(r.id):selected.add(r.id));updateSelection()
  }
  if(a==='clear-selection'){selected.clear();updateSelection()}
  if(a==='cancel-multi')finish()
  if(a==='erase'){
   const view=visibleBook()
   const ids=selected?[...selected]:targetIds
   if(!ids.length)return
   const title=ids.length===1?'「'+recipes.find(r=>r.id===ids[0]).title+'」':'选中的 '+ids.length+' 道菜'
   if(!await ask('删除'+title+'？','步骤、标注和实践记录也会移入回收站，30 天内可恢复。关联注解会保存为独立副本。','确认删除',true,selected?selectedItems(ids):''))return
   await catalog('deleteRecipes',{ids},view)
   finish();if(panel.open)closePanel()
   toast('已删除 '+ids.length+' 道菜')
  }
  if(a==='arrange')arrange(targetIds[0])
  if(['first','earlier','later','last'].includes(a)){
   const index=recipes.findIndex(r=>r.id===targetIds[0])
   await toIndex(({first:0,earlier:index-1,later:index+1,last:recipes.length-1})[a])
  }
 }
 document.addEventListener('submit',e=>{
  if(e.target.id==='group-form'){e.preventDefault();run(()=>saving(e.target,()=>action('group-save',e.target)))}
  if(e.target.id==='order-form'){e.preventDefault();run(()=>toIndex(Number($('#slot').value)-1))}
 })
 document.addEventListener('input',e=>{if(e.target.closest('#group-form'))dirty=true})
 document.addEventListener('keydown',e=>{
  if(e.key==='Escape'&&selected&&!panel.open&&!overlay&&!confirmBox.open)finish()
  if(e.key==='Enter'&&e.target.closest('.quick-form')){
   e.preventDefault();run(()=>action('quick-ok',e.target))
  }
 })


 // 短按阅读，长按松手管理，长按后移动排序。长按判定前让浏览器正常纵向滚动。
 const grid=$('#grid')
 $('.filters').addEventListener('wheel',e=>{
  const strip=e.currentTarget
  if(e.ctrlKey||e.shiftKey||Math.abs(e.deltaY)<=Math.abs(e.deltaX))return
  const room=strip.scrollWidth-strip.clientWidth
  if(room<1||e.deltaY<0&&strip.scrollLeft<=0||e.deltaY>0&&strip.scrollLeft>=room-1)return
  e.preventDefault()
  strip.scrollBy({left:e.deltaY*(e.deltaMode===1?32:1),behavior:'instant'})
 },{passive:false})
 function clearGesture(){
  if(!gesture)return
  clearTimeout(gesture.timer)
  cancelAnimationFrame(gesture.scroll)
  gesture.ghost?.remove()
  gesture.el.classList.remove('lifting')
  gesture.hit?.classList.remove('destination')
  document.body.classList.remove('moving-card')
  gesture=null
 }
 function start(el,x,y,touch){
  clearGesture()
  if(phoneView||info?.offline||Phone.isReader()||selected||busy||panel.open||!el)return
  gesture={el,x,y,px:x,py:y,touch,id:el.dataset.key,armed:!touch,hit:null}
  if(touch)gesture.timer=setTimeout(()=>{
   if(!gesture)return
   gesture.armed=true
   gesture.el.classList.add('lifting')
   toast('松开管理 · 拖动排序')
  },440)
 }
 function highlight(){
  if(!gesture)return
  const g=gesture
  const card=document.elementFromPoint(g.px,g.py)?.closest('#grid .card')
  if(card===g.hit)return
  g.hit?.classList.remove('destination')
  g.hit=card===g.el?null:card
  g.hit?.classList.add('destination')
 }
 function autoScroll(){
  if(!gesture?.ghost)return
  const g=gesture
  const dy=g.py<62?-12:g.py>innerHeight-62?12:0
  if(dy){window.scrollBy(0,dy);highlight()}
  g.scroll=requestAnimationFrame(autoScroll)
 }
 function move(x,y,event){
  if(!gesture)return
  const g=gesture,dist=Math.hypot(x-g.x,y-g.y)
  if(!g.armed){
   if(dist>9)clearGesture()
   return
  }
  if(event.cancelable)event.preventDefault()
  if(!g.ghost&&dist<8)return
  if(!g.ghost){
   g.el.classList.add('lifting')
   g.ghost=document.createElement('div')
   g.ghost.className='drag-ghost'
   const r=recipes.find(r=>r.id===g.id)
   g.ghost.innerHTML=cover(r)+'<strong>'+esc(r.title)+'</strong>'
   document.body.appendChild(g.ghost)
   document.body.classList.add('moving-card')
   $('#toast').classList.remove('show')
   g.scroll=requestAnimationFrame(autoScroll)
  }
  g.px=x;g.py=y
  g.ghost.style.transform='translate('+(x-70)+'px,'+(y-55)+'px) rotate(-4deg)'
  highlight()
 }
 function end(event){
  if(!gesture)return
  const {touch,armed,id,ghost,hit}=gesture
  const dest=hit?.dataset.key
  clearGesture()
  if(!armed||(!touch&&!ghost))return
  if(event.cancelable)event.preventDefault()
  blockTileUntil=performance.now()+360
  $('#toast').classList.remove('show')
  if(!ghost){manage(id);return}
  if(!dest||dest===id)return
  // 只重排当前筛选可见的位置，其他分类的菜谱保持原位。
  const filtered=shown.map(r=>r.id)
  const from=filtered.indexOf(id),to=filtered.indexOf(dest)
  if(from<0||to<0)return
  filtered.splice(to,0,...filtered.splice(from,1))
  const visible=new Set(filtered)
  let i=0
  const ids=recipes.map(r=>visible.has(r.id)?filtered[i++]:r.id)
  run(()=>saveOrder(ids))
 }
 const target=e=>e.target.closest('.tile')?.closest('.card')
 grid.addEventListener('contextmenu',e=>{
  if(phoneView||info?.offline||Phone.isReader())return
  const el=e.target.closest('.card')
  if(!el)return
  e.preventDefault()
  if(gesture?.touch||performance.now()<blockTileUntil||busy||panel.open)return
  clearGesture()
  manage(el.dataset.key)
 })
 grid.addEventListener('click',e=>{
  if(e.detail&&performance.now()<blockTileUntil){e.stopImmediatePropagation();e.preventDefault()}
 },true)
 grid.addEventListener('dragstart',e=>e.preventDefault())
 grid.addEventListener('touchstart',e=>{
  if(e.touches.length!==1){clearGesture();return}
  const t=e.touches[0]
  start(target(e),t.clientX,t.clientY,true)
 },{passive:true})
 grid.addEventListener('touchmove',e=>{
  if(!gesture?.touch)return
  if(e.touches.length!==1){clearGesture();return}
  move(e.touches[0].clientX,e.touches[0].clientY,e)
 },{passive:false})
 grid.addEventListener('touchend',e=>{if(gesture?.touch)end(e)},{passive:false})
 grid.addEventListener('touchcancel',clearGesture)
 grid.addEventListener('mousedown',e=>{
  if(e.button!==0||gesture?.touch)return
  blockTileUntil=0
  start(target(e),e.clientX,e.clientY,false)
 })
 window.addEventListener('mousemove',e=>{if(gesture&&!gesture.touch)move(e.clientX,e.clientY,e)})
 window.addEventListener('mouseup',e=>{if(gesture&&!gesture.touch&&e.button===0)end(e)})
 window.addEventListener('blur',clearGesture)
 return {names,picker,quickForm,checked,updateSelection,finish,toggle,handles:a=>commands.includes(a),action,paused:()=>!!gesture||!!selected}
})()
