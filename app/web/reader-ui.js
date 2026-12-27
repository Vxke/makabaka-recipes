'use strict'
// Private overlays are derived from the per-device view. This module never
// writes a recipe, touches its public step notes, or sends a network request.
const ReaderUI=(()=>{
 const allowedActions=new Set(['home','favorites','filter','clear','heart','detail','random','cook','connection','settings',
  'sync-center','sync-pair','sync-now','sync-unpair','sync-export','sync-load','sync-replace','sync-undo'])
 const allowed=a=>allowedActions.has(a)||a.startsWith('reader-')||a.startsWith('rec-')||a.startsWith('auto-')&&!['auto-read','auto-login'].includes(a)
 const handles=s=>s==='reader-note'||s==='reader-archive'
 let draft,journalY=0
 const short=text=>Array.from((text||'').replace(/\s+/g,' ')).slice(0,45).join('')+(text?.length>45?'…':'')
 const privacy=()=>'这里是旧版保存在本机的收藏、批注和心得，仅在这台设备上可见。'
 const rowButton=(a,id,label,icon,extra='')=>`<button type="button" data-action="reader-${a}" data-id="${esc(id)}" ${extra}>${ic(icon)}${esc(label)}</button>`
 function chrome(reader){
  if(reader&&!document.body.classList.contains('reader'))Organize.finish()
  document.body.classList.toggle('reader',reader)
  $('#nav-title').textContent=reader?'全部菜谱':'菜谱管理'
  $('#sort option[value=manual]').textContent=reader?'默认顺序':'手动排序'
 }
 function settings(){return DishNotes.settings()}
 function chip(item,index,reading){
  const attrs='data-step="'+index+'"'
  return `<div class="reader-note" data-note-id="${esc(item.id)}">
   <div class="reader-note-head"><strong>${ic('notebook-pen')}旧版批注 · 仅本机</strong>${reading?'':`<div class="reader-tools">
    ${rowButton('edit',item.id,index?'编辑':'重新关联',index?'pencil':'link',attrs)}
    ${rowButton('remove',item.id,'删除','trash-2',attrs)}</div>`}</div>
   ${index?'':`<div class="reader-origin">原第 ${item.step} 步 · ${esc(item.stepText)}</div>`}
   <p>${esc(item.text)}</p></div>`
 }
 function notes(step,i,reading=false){
  if(!Phone.isReader())return ''
  return (step.myNotes||[]).map(item=>chip(item,i+1,reading)).join('')
 }
 function unmatched(r){
  if(!Phone.isReader()||!r.unmatchedNotes?.length)return ''
  return `<section class="reader-unmatched"><h3>${ic('unlink')}有 ${r.unmatchedNotes.length} 条批注待关联</h3>
   <p>做法有变化，原批注仍在。请核对现在的步骤，再选择关联位置。</p>
   ${r.unmatchedNotes.map(n=>chip(n,0,false)).join('')}</section>`
 }
 function openNote(b){
  const step=+b.dataset.step
  const source=step?current.steps[step-1]?.myNotes:current.unmatchedNotes
  const existing=source?.find(n=>n.id===b.dataset.id)
  if(b.dataset.id&&!existing)throw Error('这条批注已变更，请重新打开。')
  draft={view:visibleBook(),recipe:current,existing,y:panel.scrollTop}
  show('reader-note',step?existing?'编辑我的批注':'写我的批注':'重新关联批注',`<form id="reader-note" autocomplete="off">
   <div class="content">
    <h3>${esc(current.title)}</h3>
    ${step?'':`<div class="reader-origin">原第 ${existing.step} 步 · ${esc(existing.stepText)}</div>`}
    <label>关联步骤<select name="step" required>
     ${step?'':'<option selected disabled value="">请选择现在的步骤</option>'}
     ${current.steps.map((s,i)=>`<option value="${i+1}" ${step===i+1?'selected':''}>第 ${i+1} 步 · ${esc(short(s.text))}</option>`).join('')}
    </select></label>
    <p id="reader-target" class="reader-origin" ${step?'':'hidden'}>${esc(current.steps[step-1]?.text)}</p>
    <label>我的批注<textarea name="text" required maxlength="2000" rows="4" placeholder="例如，下次只放半勺糖。">${esc(existing?.text)}</textarea></label>
    <p class="reader-privacy">${ic('notebook-pen')}${android?'仅存到这部手机':'仅存到当前浏览器'}，不会改动公共菜谱。</p>
   </div>
   <div class="footer"><div class="error" role="alert" hidden></div><div class="cluster">${btn('close','取消')}<button class="btn primary" type="submit">${ic('check')}${step?'保存批注':'确认关联'}</button></div></div>
  </form>`)
  const form=$('#reader-note')
  const select=form.elements.namedItem('step')
  select.onchange=()=>{
   dirty=true
   const preview=$('#reader-target')
   preview.hidden=false
   preview.textContent=draft.recipe.steps[+select.value-1].text
  }
  form.oninput=()=>{dirty=true}
 }
 function restoreDetail(id,y){
  const r=recipes.find(item=>item.id===id)
  if(!r){journal();return false}
  detail(r)
  panel.scrollTop=y
  return true
 }
 async function save(form){
  if(!Phone.isReader()||!draft)throw Error('身份已改变，请重新核对。')
  const data=new FormData(form),step=Number(data.get('step')),text=data.get('text').trim()
  if(!text)throw Error('请填写批注内容。')
  const {recipe,existing,view,y}=draft
  await catalog('saveMyNote',{recipeId:recipe.id,id:existing?.id,step,targetText:recipe.steps[step-1].text,text},view)
  draft=null
  if(!restoreDetail(recipe.id,y))return
  const all=$$('.detail .step')[step-1]?.querySelectorAll('.reader-note')||[]
  const row=existing?Array.from(all).find(el=>el.dataset.noteId===existing.id):all[all.length-1]
  row?.scrollIntoView({block:'center'})
  row?.classList.add('rec-recent')
  toast('已保存我的批注')
 }
 function back(){
  if(screen==='reader-archive')return journal(journalY)
  if(screen==='reader-note'&&draft){
   const {recipe,y}=draft
   draft=null;restoreDetail(recipe.id,y)
  }
 }
 function journal(y=0){
  const entries=Phone.state().local.personal.entries
  const cards=entries.map(entry=>{
   const live=recipes.find(r=>r.id===entry.recipeId)
   return `<article class="reader-entry"><button type="button" class="reader-open" data-action="reader-archive" data-id="${esc(entry.recipeId)}">
   <span><b>${esc(live?.title||entry.title)}</b><small>${entry.favorite?'已收藏 · ':''}${entry.notes.length} 条批注 · ${entry.records.length} 次实践</small></span>${ic('chevron-right')}</button>
   ${live?rowButton('detail',entry.recipeId,'打开菜谱','book-open'):''}</article>`
  }).join('')
  show('reader-journal','旧版个人资料',`<div class="content reader-journal"><p class="reader-privacy">${ic('notebook-pen')}${privacy()}</p>
   ${cards||'<p>没有旧版个人资料。</p>'}<div class="error" hidden></div></div>`)
  panel.scrollTop=y
 }
 function archive(id){
  const item=Phone.state().local.personal.entries.find(x=>x.recipeId===id)
  if(!item)return journal(journalY)
  show('reader-archive','旧版个人资料',`<div class="content reader-archive"><h3>${esc(item.title)}</h3>
   <p class="reader-privacy">${ic('folder-open')}${item.favorite?'已收藏 · ':''}仅保存在本机</p>
   ${item.notes.map(n=>`<article class="reader-note"><strong>原第 ${n.step} 步 · ${esc(n.stepText)}</strong><p>${esc(n.text)}</p></article>`).join('')}
   ${item.records.map(x=>`<article class="rec-item"><strong>${esc(x.date)} · ${x.rating} 分</strong>
    ${x.step?`<div class="reader-origin">原第 ${x.step} 步 · ${esc(x.stepText)}</div>`:''}
    ${x.photo?`<img class="reader-photo" src="${esc(x.photo)}" loading="lazy" alt="我的成品照片">`:''}
    <p class="rec-text">${esc(x.note)}</p></article>`).join('')}
   <div class="error" hidden></div></div><div class="footer">${btn('close','返回个人资料','arrow-left')}</div>`)
 }
 async function action(a,b){
  const id=b.dataset.id
  if(a==='reader-journal')return journal()
  if(a==='reader-detail')return detail(recipes.find(x=>x.id===id))
  if(a==='reader-edit')return openNote(b)
  const view=visibleBook(),y=panel.scrollTop
  if(a==='reader-remove'){
   const recipeId=current.id
   if(!await ask('删除我的批注？','仅删除本机的这条批注，公共菜谱不会改变。','删除批注',true))return
   await catalog('removeMyNote',{recipeId,id},view)
   return restoreDetail(recipeId,y)
  }
  if(a==='reader-archive'){journalY=y;return archive(id)}
 }
 return {chrome,settings,allowed,handles,notes,unmatched,back,save,journal,action}
})()
