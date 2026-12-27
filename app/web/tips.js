'use strict'
// Step notes live in the unsaved editor until its own save. The library has a
// separate dialog and save cycle so editing it never rebuilds the recipe form.
const Tips=(()=>{
 const box=document.createElement('dialog')
 box.id='tip-dialog'
 box.setAttribute('aria-labelledby','tip-heading')
 document.body.append(box)
 const at=s=>box.querySelector(s)
 const button=(action,text,icon='',style='',attrs='')=>`<button type="button" data-tip="${action}" class="${style}" ${attrs}>${icon?ic(icon):''}${esc(text)}</button>`
 const icon=(action,name,label)=>button(action,'',name,'icon-btn',`title="${esc(label)}" aria-label="${esc(label)}"`)
 const tipBy=id=>tips.find(t=>t.id===id)
 const MAX=20
 let state, edit, working=false
 const origins={
  video:{name:'视频提到',icon:'circle-play'},
  model:{name:'模型补充',icon:'sparkles'},
  personal:{name:'个人备注',icon:'pencil'}
 }
 const originOf=key=>Object.hasOwn(origins,key)?key:''
 const sourceField=key=>originOf(key)?{source:key}:{}
 const independent=t=>({title:t.title,text:t.text,...sourceField(t.source)})
 const snapshot=el=>independent({title:el.querySelector('.tp-title').textContent,text:el.querySelector('.tp-text').textContent,source:el.dataset.source})
 const resolved=n=>n.tipId?tipBy(n.tipId):n
 function sourceBadge(key){
  const origin=origins[originOf(key)]
  return origin?`<small class="tp-source" data-source="${key}">${ic(origin.icon)}${key==='personal'&&Phone.isReader()?'作者备注':origin.name}</small>`:''
 }
 function sourceChoices(selected){
  return `<fieldset class="tp-origins"><legend>注解来源</legend><div class="tp-sources">
   ${[...Object.keys(origins),''].map(key=>`<label><input type="radio" name="tip-source" value="${key}" ${key===selected?'checked':''}>
    <span data-source="${key}">${key?ic(origins[key].icon)+origins[key].name:'未标来源'}</span></label>`).join('')}
   </div></fieldset>`
 }
 // A recipe may quote the same tip in several steps. Count it only once.
 function references(){
  const counts=new Map()
  for(const r of recipes){
   const ids=new Set()
   for(const s of r.steps)for(const n of s.notes||[])if(n.tipId)ids.add(n.tipId)
   for(const id of ids)counts.set(id,(counts.get(id)||0)+1)
  }
  return counts
 }
 const fieldsEqual=(a,b)=>a&&b&&a.title===b.title&&a.group===b.group&&a.text===b.text&&originOf(a.source)===originOf(b.source)
 function displayPart(n,editable=true){
  const t=resolved(n)
  if(!t)return ''
  const linked=!!n.tipId
  const title=`<b class="tp-title">${esc(t.title)}</b>`
  const kind=linked?`<small class="tp-badge">${ic('link-2')}关联</small>`:''
  const source=originOf(t.source)
  const attrs=(source?' data-source="'+source+'"':'')+(linked?' data-ref="'+esc(n.tipId)+'"':'')
  const labels=`<div class="tp-labels">${sourceBadge(source)||'<small class="tp-unknown">未标来源</small>'}${title}${kind}</div>`
  if(!editable)return `<div class="note tp-detail"${attrs}>${source?'':ic('lightbulb')}<div>${labels}<p class="tp-text">${esc(t.text)}</p></div></div>`
  return `<div class="tp-part" data-row-id="${esc(n.rowId||rowKey())}"${attrs}>
   <div class="tp-top">${labels}<div class="tp-controls">
    ${linked?button('detach','转为独立','unlink','tp-detach'):icon('adjust','pencil','编辑这条注解')+icon('keep','book-plus','存入注解库')}
    ${icon('remove','x','从这一步移除')}
   </div></div><p class="tp-text">${esc(t.text)}</p></div>`
 }
 function row(s={}){
  const notes=s.notes||[]
  const full=notes.length>=MAX?'disabled':''
  return `<div class="tp-extra"><div class="tp-parts">${notes.map(n=>displayPart(n)).join('')}</div>
  <div class="tp-tools">${button('pick','从注解库选','library','tp-pick',full)}${button('write','手写一条','plus','',full)}${button('collect','存入库','book-plus','tp-save','title="将上方手写标注存入注解库" '+(s.note?.trim()?'':'disabled'))}</div>
  <div class="tp-feedback" role="status" hidden></div></div>`
 }
 function read(stepElement){
  return [...stepElement.querySelectorAll('.tp-part')].map(el=>{
   const id=el.dataset.ref
   // Explicitly clear an old source when a user switches it back to unmarked.
   return {rowId:el.dataset.rowId,...(id&&tipBy(id)?{tipId:id}:{...snapshot(el),source:originOf(el.dataset.source)})}
  })
 }
 // Keep the text actually visible in this draft. Another client can remove
 // a library entry between opening the editor and saving a separate copy.
 function linkCopies(form){
  return new Map([...form.querySelectorAll('.tp-part[data-ref]')].map(el=>[el.dataset.ref,snapshot(el)]))
 }
 function recoverLinks(steps,copies,latest){
  const known=new Set(latest.map(t=>t.id))
  let count=0
  const recovered=steps.map(s=>({...s,notes:s.notes.map(n=>{
   if(!n.tipId||known.has(n.tipId)||!copies.has(n.tipId))return n
   count++
   return {...copies.get(n.tipId),rowId:n.rowId}
  })}))
  return {steps:recovered,count}
 }
 // Scoped to this editor only. Detached DOM nodes retain draft inputs,
 // auto-sized textareas, note origins and links until save or cancellation.
 const undoByForm=new WeakMap()
 function showUndo(form,stack){
  const bar=form.querySelector('.tp-undo')
  bar.hidden=!stack.length
  bar.querySelector('span').textContent=stack.length?'已移除'+stack.at(-1).label:''
 }
 function removeRow(node){
  const form=node.closest('#editor'),parent=node.parentElement
  const stack=undoByForm.get(form)||[]
  const label=node.classList.contains('step-edit')?node.querySelector('strong').textContent:'一条注解'
  stack.push({node,parent,index:[...parent.children].indexOf(node),label})
  undoByForm.set(form,stack)
  node.remove()
  showUndo(form,stack)
 }
 function undo(form){
  const stack=undoByForm.get(form)
  if(!stack?.length)return
  const {node,parent,index}=stack.at(-1)
  const isStep=parent.id==='steps'
  if(parent.childElementCount>=(isStep?100:MAX)){
   form.querySelector('.tp-undo span').textContent=isStep?'步骤已满，无法恢复':'本步注解已满，无法恢复'
   return
  }
  const duplicate=node.dataset.ref&&[...parent.children].some(el=>el.dataset.ref===node.dataset.ref)
  parent.insertBefore(node,parent.children[index]||null)
  if(duplicate)node.outerHTML=displayPart({...snapshot(node),rowId:node.dataset.rowId})
  stack.pop()
  showUndo(form,stack)
  if(isStep)renumber()
  else change(parent.closest('.step-edit'))
  refresh()
  const target=parent.children[index]
  target.scrollIntoView({block:'nearest'})
  if(duplicate)feedback(target.closest('.step-edit'),'本步骤已有相同关联，已恢复为独立副本。')
 }
 function detail(s={}){return (s.notes||[]).map(n=>displayPart(n,false)).join('')}
 function refresh(){
  for(const el of document.querySelectorAll('.tp-part[data-ref],.tp-detail[data-ref]')){
   const id=el.dataset.ref,t=tipBy(id),copy=snapshot(el)
   if(!t||t.title!==copy.title||t.text!==copy.text||t.source!==copy.source)el.outerHTML=displayPart({...(t?{tipId:id}:copy),rowId:el.dataset.rowId},el.classList.contains('tp-part'))
  }
  if(box.open&&!edit&&!working&&state)refreshList()
 }
 function feedback(step,message){
  const status=step.querySelector('.tp-feedback')
  status.textContent=message;status.hidden=false
  setTimeout(()=>{if(status.textContent===message)status.hidden=true},3500)
 }
 function change(step){
  dirty=true
  const full=read(step).length>=MAX
  step.querySelector('[data-tip=write]').disabled=full
  step.querySelector('[data-tip=pick]').disabled=full
  if(full)feedback(step,'这一步已添加 20 条注解。')
 }
 function add(notes){
  const step=state.step
  if(read(step).length+notes.length>MAX)throw Error('每一步最多可添加 20 条注解，请减少选择。')
  step.querySelector('.tp-parts').insertAdjacentHTML('beforeend',notes.map(n=>displayPart(n)).join(''))
  change(step)
  finish()
  step.querySelector('.tp-part:last-child')?.scrollIntoView({block:'nearest'})
 }
 function start(step,library){
  const linkedHere=new Set(step?[...step.querySelectorAll('.tp-part[data-ref]')].map(el=>el.dataset.ref):[])
  state={step,library,linkedHere,chosen:new Set(),group:null,q:'',linked:false,scroll:0,counts:new Map()}
  edit=null
 }
 function show(body,style,title,actions=''){
  box.className=style
  box.innerHTML=`<div class="modal-head"><h2 id="tip-heading" tabindex="-1">${ic('notebook-pen')}${esc(title)}</h2>${actions}${icon('back','x','关闭')}</div>${body}`
  if(!box.open){
   box.showModal()
   document.body.classList.add('tp-open')
   overlayOpened()
  }
  box.scrollTop=0
  at('#tip-heading').focus({preventScroll:true})
 }
 function finish(){
  if(!box.open)return
  box.close()
  box.replaceChildren()
  document.body.classList.remove('tp-open')
  edit=null;state=null
  overlayClosed()
 }
 function fail(message){
  const el=at('.tp-error')
  if(el){el.hidden=false;el.textContent=message;el.scrollIntoView({block:'nearest'})}
 }
 function open(step=null){
  if(box.open)return
  start(step,true)
  browse()
 }
 function groups(){return [...new Set(tips.map(t=>t.group||''))]}
 function browse(message=''){
  edit=null
  const picker=!!state.step
  show(`<div class="tp-filter">
   <div class="tp-find">${ic('search')}<input type="search" id="tip-search" aria-label="搜索注解" maxlength="120" placeholder="搜标题、内容、分组或来源" value="${esc(state.q)}"></div>
   <div class="tp-groups" aria-label="按分组筛选"></div>
   <div class="error tp-error" role="alert" hidden></div><div class="tp-msg" role="status" ${!message?'hidden':''}>${esc(message)}</div>
  </div><div class="tp-list"></div>
  ${picker?`<div class="tp-foot">
   <div class="tp-format"><div class="switches">${button('copy','独立副本','copy')}${button('link','关联引用','link-2')}</div><p id="tip-mode"></p></div>
   <div class="tp-end">${button('clearSelection','清空选择')}${button('apply','添加到步骤','check','btn primary')}</div></div>`:''}`, 'tp-browser', picker?'选择注解':'我的注解库',button('create','新建注解','plus','btn '+(picker?'':'primary')))
  refreshList()
  at('.tp-list').scrollTop=state.scroll
 }
 function refreshList(){
  if(!box.open||edit||!state.library)return
  const data=groups()
  state.counts=references()
  if(!data.includes(state.group))state.group=null
  for(const id of state.chosen)if(!tipBy(id))state.chosen.delete(id)
  const container=at('.tp-groups'),offset=container.scrollLeft
  container.innerHTML=[null,...data].map(g=>button('group',g===null?'全部 '+tips.length:g||'未分组','','',
   (g===null?'':'data-group="'+esc(g)+'"')+' aria-pressed="'+(state.group===g)+'"')).join('')
  container.scrollLeft=offset
  list()
 }
 function list(){
  const keys=state.q.toLowerCase().trim().split(/\s+/)
  const matches=tips.filter(t=>(state.group===null||state.group===t.group)&&keys.every(k=>[t.title,t.group,t.text,origins[originOf(t.source)]?.name||'未标来源'].join(' ').toLowerCase().includes(k)))
  const picker=!!state.step
  const target=at('.tp-list')
  target.innerHTML=matches.map(t=>{
   const checked=state.chosen.has(t.id),count=state.counts.get(t.id)||0
   const usage=state.linkedHere.has(t.id)?'本步已关联':count?count+' 道菜':''
   const select=picker?'select':'edit'
   return `<div class="tp-card" data-id="${esc(t.id)}" data-selected="${checked}">
   <button type="button" class="tp-main" data-tip="${select}" data-id="${esc(t.id)}" ${picker?'aria-pressed="'+checked+'"':''}>
    ${picker?'<span class="tp-check">'+ic('check')+'</span>':''}
    <span class="tp-body">
     <span class="tp-headline"><b>${esc(t.title)}</b>${sourceBadge(t.source)}<small class="tp-group">${esc(t.group||'未分组')}</small>${usage?`<small class="tp-linked">${ic('link-2')}${usage}</small>`:''}</span>
     <span class="tp-text">${esc(t.text)}</span>
    </span>
   </button>
   <div class="tp-controls">${icon('edit','pencil','编辑注解')}${icon('delete','trash-2','删除注解')}</div></div>`
  }).join('')||`<div class="tp-empty">${ic(tips.length?'search':'lightbulb')}<b>${tips.length?'没有找到注解':'把烹饪诀窍留在这里'}</b>
    <p>${tips.length?'试试其他关键词，或查看全部分组。':'写下常用技巧，做不同的菜时都能选用。'}</p>
    ${tips.length?button('reset','清除筛选','','btn'):button('create','新建第一条注解','plus','btn primary')}</div>`
  updateSelection()
 }
 function updateSelection(){
  if(!state.step)return
  const n=state.chosen.size
  for(const key of ['copy','link']){
   const el=at('[data-tip='+key+']'),active=state.linked===(key==='link')
   el.classList.toggle('chosen',active);el.setAttribute('aria-pressed',String(active))
  }
  at('#tip-mode').textContent=state.linked?'随注解库更新，可随时转为独立。':'可单独编辑，不随注解库更新。'
  const apply=at('[data-tip=apply]')
  apply.disabled=!n
  apply.innerHTML=ic('check')+(n?'添加 '+n+' 条注解':'添加到步骤')
  at('[data-tip=clearSelection]').disabled=!n
 }
 const formNames={create:'新建注解',edit:'编辑库中注解',write:'手写注解',adjust:'编辑这条注解',collect:'存入注解库'}
 function form(mode,t={},part=null){
  if(at('.tp-list'))state.scroll=at('.tp-list').scrollTop
  const local=mode==='write'||mode==='adjust'
  const groupsList=groups().filter(Boolean)
  const count=t.id?state.counts.get(t.id)||0:0
  const description=local?'只保存在这一步，不会修改注解库。':count?'保存后，关联这条注解的 '+count+' 道菜会同步更新。':mode==='collect'?'存入库后，当前步骤里的原文保持独立。':'保存后，可在任何烹饪步骤中选用。'
  const title=t.title||(mode==='collect'?Array.from(t.text.split(/[。！？；\n]/)[0]).slice(0,18).join(''):'')
  const group=t.group??state.group??''
  const source=mode==='write'||mode==='create'?'personal':originOf(t.source)
  edit={mode,part,local,initial:{...t},changed:false}
  show(`<form id="tip-form"><div class="content">
   <p class="tp-help">${ic('lightbulb')}${esc(description)}</p>
   ${sourceChoices(source)}
   <label>标题${local?'（选填）':''}<input id="tip-title" autocomplete="off" maxlength="80" ${local?'':'required'} placeholder="例如，如何控制油温" value="${esc(title)}"></label>
   ${local?'':`<label>分组（选填）<input id="tip-group" autocomplete="off" maxlength="30" placeholder="输入新分组，或选择已有分组" value="${esc(group)}"></label>
    ${groupsList.length?'<div class="tp-existing">'+groupsList.map(g=>button('fill',g,'','','data-group="'+esc(g)+'"')).join('')+'</div>':''}`}
   <label>注解内容<textarea id="tip-text" required maxlength="2000" rows="5" placeholder="写下判断方法、操作诀窍或容易忽略的细节…">${esc(t.text)}</textarea></label>
   </div><div class="footer"><div class="error tp-error" role="alert" hidden></div><div class="cluster">${button('back','取消','','btn')}
   <button class="btn primary" type="submit">${ic('check')}${local?(part?'保存修改':'添加到步骤'):mode==='edit'?'保存修改':'存入注解库'}</button></div></div>
  </form>`,'tp-edit',formNames[mode])
 }
 async function save(){
  const title=at('#tip-title').value.trim(),text=at('#tip-text').value.trim(),group=at('#tip-group')?.value.trim()||''
  const source=at('[name=tip-source]:checked').value
  if(!edit.local&&!title)throw Error('请为这条注解填写标题。')
  if(!text)throw Error('请填写注解内容。')
  if(edit.local){
   if(edit.part){
    edit.part.outerHTML=displayPart({title,text,...sourceField(source),rowId:edit.part.dataset.rowId})
    change(state.step);finish()
   }else add([{title,text,...sourceField(source)}])
   return
  }
  const t=edit.initial
  if(t.id&&!fieldsEqual(t,tipBy(t.id)))throw Error('这条注解已在别处更新或删除。请先复制当前文字，再返回列表核对。')
  const fields={title,text,group,...sourceField(source)}
  if(t.id&&t.source&&!source)fields.source=''
  if(t.id)fields.id=t.id
  const before=new Set(tips.map(item=>item.id))
  await catalog('saveTip',fields)
  refresh()
  if(!state.library){
   const step=state.step
   finish();feedback(step,'已存入注解库，原文保持独立。')
   return
  }
  const item=t.id?tipBy(t.id):tips.find(item=>!before.has(item.id)&&fieldsEqual(item,fields))
  if(item&&!t.id&&state.step&&state.chosen.size+read(state.step).length<MAX)state.chosen.add(item.id)
  state.q='';state.group=null
  browse(t.id?'注解已更新。':item&&state.chosen.has(item.id)?'已存入库并选中。':'已存入注解库。')
  if(item)Array.from(box.querySelectorAll('.tp-card')).find(el=>el.dataset.id===item.id)?.scrollIntoView({block:'nearest'})
 }
 async function remove(t){
  const view=visibleBook()
  const count=state.counts.get(t.id)||0
  const message=(count?'有 '+count+' 道菜正在引用这条注解。':'')+'删除后，原有引用会转成独立副本，步骤中的文字会保留。'
  if(!await ask('删除「'+t.title+'」？',message,'删除注解',true))return
  if(!fieldsEqual(t,tipBy(t.id)))throw Error('这条注解已经变动，请先核对再删除。')
  state.scroll=at('.tp-list').scrollTop
  await catalog('removeTip',{id:t.id},view)
  state.chosen.delete(t.id)
  refresh();browse('已从注解库删除，原有引用已转为独立副本。')
 }
 async function leave(){
  if(edit?.changed&&!await ask('放弃这次修改？','还没有保存的注解内容会丢失。','放弃修改',true))return
  if(edit&&state.library)browse()
  else finish()
 }
 function back(){
  if(!box.open)return false
  if(!working&&!confirmBox.open)perform(leave)
  return true
 }
 async function perform(fn){
  if(working)return
  working=true
  box.setAttribute('aria-busy','true')
  const err=at('.tp-error');if(err)err.hidden=true
  const msg=at('.tp-msg');if(msg)msg.hidden=true
  try{await fn()}
  catch(e){
   fail(e.message)
   if(e.status===409||e.status===404){await synchronize(true);refreshList()}
  }
  finally{working=false;box.removeAttribute('aria-busy')}
 }
 async function action(b){
  const key=b.dataset.tip,step=b.closest('.step-edit'),part=b.closest('.tp-part')
  if(key==='undo')return undo(b.closest('#editor'))
  if(step){
   if(key==='pick')return open(step)
   if(key==='remove'){removeRow(part);change(step);return}
   if(key==='detach'){part.outerHTML=displayPart({...tipBy(part.dataset.ref)||snapshot(part),rowId:part.dataset.rowId});change(step);return}
   start(step,false)
   if(key==='keep')return form('collect',snapshot(part))
   if(key==='collect'){
    const memo=step.querySelector('.memo')
    const personal=!memo.defaultValue.trim()||memo.dataset.newMemo==='1'
    return form('collect',{text:memo.value.trim(),...sourceField(personal?'personal':'')})
   }
   if(key==='write')return form('write')
   if(key==='adjust')return form('adjust',snapshot(part),part)
   return
  }
  if(!box.open)return
  const id=b.closest('[data-id]')?.dataset.id
  if(key==='back')return leave()
  if(key==='create')return form('create')
  if(key==='fill'){at('#tip-group').value=b.dataset.group;edit.changed=true;return}
  if(key==='edit'||key==='delete'){
   const t=tipBy(id)
   if(!t){refreshList();throw Error('这条注解已被删除。')}
   return key==='edit'?form('edit',t):remove(t)
  }
  if(key==='group'){state.group=b.dataset.group??null;state.scroll=0;refreshList();at('.tp-list').scrollTop=0;return}
  if(key==='reset'){state.group=null;state.q='';at('#tip-search').value='';refreshList();return}
  if(key==='select'){
   if(state.chosen.has(id))state.chosen.delete(id)
   else{
    if(state.linked&&state.linkedHere.has(id))throw Error('本步骤已关联这条注解。如需再添加一份，请选“独立副本”。')
    if(state.chosen.size+read(state.step).length>=MAX)throw Error('每一步最多添加 20 条注解，请取消部分选择。')
    state.chosen.add(id)
   }
   b.setAttribute('aria-pressed',String(state.chosen.has(id)))
   b.closest('.tp-card').dataset.selected=String(state.chosen.has(id))
   updateSelection();return
  }
  if(key==='copy'||key==='link'){
   state.linked=key==='link'
   const repeated=state.linked?[...state.chosen].filter(id=>state.linkedHere.has(id)):[]
   if(repeated.length){
    for(const id of repeated)state.chosen.delete(id)
    list()
    const msg=at('.tp-msg')
    msg.textContent='已跳过本步骤已有的 '+repeated.length+' 条关联。仍可选择独立副本。'
    msg.hidden=false
   }else updateSelection()
   return
  }
  if(key==='clearSelection'){state.chosen.clear();list();return}
  if(key==='apply'){
   const selected=[...state.chosen].map(tipBy)
   if(selected.some(t=>!t)){refreshList();throw Error('所选注解有变动，请再确认一次。')}
   if(selected.length)add(selected.map(t=>state.linked?{tipId:t.id}:independent(t)))
  }
 }
 document.addEventListener('click',e=>{
  const b=e.target.closest('[data-tip]')
  if(!b||b.disabled)return
  e.preventDefault()
  perform(()=>action(b))
 })
 document.addEventListener('input',e=>{
  if(e.target.classList.contains('memo')){
   const save=e.target.closest('.step-edit')?.querySelector('[data-tip=collect]')
   if(!e.target.value.trim())e.target.dataset.newMemo='1'
   if(save)save.disabled=!e.target.value.trim()
  }
 })
 box.addEventListener('input',e=>{
  if(e.target.id==='tip-search'){state.q=e.target.value;list();at('.tp-list').scrollTop=0}
  if(edit)edit.changed=true
 })
 box.addEventListener('submit',e=>{e.preventDefault();e.stopPropagation();perform(()=>saving(e.target,save))})
 box.addEventListener('cancel',e=>{e.preventDefault();back()})
 box.addEventListener('keydown',e=>{if(e.key==='/')e.stopPropagation()})
 box.addEventListener('click',e=>{
  if(e.target!==box)return
  const r=box.getBoundingClientRect()
  if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)back()
 })
 window.addEventListener('beforeunload',e=>{if(edit?.changed){e.preventDefault();e.returnValue=''}})
 return {open:()=>open(),row,read,detail,back,refresh,removeRow,linkCopies,recoverLinks}
})()
