'use strict'
// Private overlays are derived from the per-device view. This module never
// writes a recipe, touches its public step notes, or sends a network request.
const ReaderUI=(()=>{
 const allowedActions=new Set(['home','favorites','filter','clear','heart','detail','random','cook','connection','settings',
  'sync-center','sync-pair','sync-now','sync-unpair','sync-export','sync-load','sync-replace','sync-undo'])
 const allowed=a=>allowedActions.has(a)||a.startsWith('reader-')||a.startsWith('rec-')||a.startsWith('auto-')&&!['auto-read','auto-login'].includes(a)
 const handles=s=>s==='reader-note'||s==='reader-archive'
 let draft,archiveId,journalY=0
 const short=text=>Array.from((text||'').replace(/\s+/g,' ')).slice(0,45).join('')+(text?.length>45?'…':'')
 const privacy=()=>android?'收藏、批注、心得和照片仅在本机保存，管理员和其他设备看不到。':'收藏、批注、心得和照片只存在当前浏览器。清除网站数据会删除个人内容，请定期导出备份。'
 const rowButton=(a,id,label,icon,extra='')=>`<button type="button" data-action="reader-${a}" data-id="${esc(id)}" ${extra}>${ic(icon)}${esc(label)}</button>`
 function chrome(reader){
  if(reader&&!document.body.classList.contains('reader'))Organize.finish()
  document.body.classList.toggle('reader',reader)
  $('#nav-title').textContent=reader?'全部菜谱':'菜谱本'
  $('#sort option[value=manual]').textContent=reader?'默认顺序':'手动排序'
 }
 function settings(){
  formOrigin=''
  show('settings','个人设置',`<div class="content devices reader-settings">
   <p class="version-label">玛卡巴卡菜谱 · 1.7.0</p>
   <h3>${ic('book-open')}普通用户</h3><p>公共菜谱由管理员维护，本机只接收更新。${privacy()}</p>
   <div class="cluster">${btn('reader-journal','我的实践记录','notebook-pen')}${btn('sync-center','同步与个人备份','refresh-cw','primary')}</div>
   ${Modes.card()}
   ${Modes.cloud?`<h3>云端订阅</h3><code>${esc(Modes.source())}</code><div class="cluster">${btn('mode-connect','更换订阅码')}${btn('mode-logout','退出云端')}</div>`:`<h3>${ic('monitor')}同步电脑</h3><code>${esc(location.host)}</code>
   <p>断开配对后，本机仍能查看已保存的菜谱和个人内容。请勿在公用设备上使用。</p>
   <div class="cluster">${token?btn('sync-unpair','断开配对','unlink'):btn('sync-center','重新配对','smartphone')}${changeComputer}</div>`}
   <div class="error" hidden></div></div>`)
 }
 function chip(item,index,reading){
  const attrs='data-step="'+index+'"'
  return `<div class="reader-note" data-note-id="${esc(item.id)}">
   <div class="reader-note-head"><strong>${ic('notebook-pen')}我的批注</strong>${reading?'':`<div class="reader-tools">
    ${rowButton('edit',item.id,index?'编辑':'重新关联',index?'pencil':'link',attrs)}
    ${rowButton('remove',item.id,'删除','trash-2',attrs)}</div>`}</div>
   ${index?'':`<div class="reader-origin">原第 ${item.step} 步 · ${esc(item.stepText)}</div>`}
   <p>${esc(item.text)}</p></div>`
 }
 function notes(step,i,reading=false){
  if(!Phone.isReader())return ''
  return (step.myNotes||[]).map(item=>chip(item,i+1,reading)).join('')+
   (reading?'':`<button type="button" data-action="reader-add" data-step="${i+1}" class="reader-add" aria-label="在第 ${i+1} 步写我的批注">${ic('plus')}写我的批注</button>`)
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
  const orphans=Phone.orphaned()
  const rows=recipes.map(r=>{
   const latest=(r.records||[]).reduce((a,x)=>!a||a.date<x.date?x:a,null)
   const count=r.steps.reduce((n,s)=>n+(s.myNotes?.length||0),r.unmatchedNotes?.length||0)
   return {r,latest,count}
  }).filter(x=>x.latest||x.count).sort((a,b)=>(b.latest?.date||'').localeCompare(a.latest?.date||''))
  const items=rows.map(({r,latest,count})=>`<article class="reader-entry">
   <button type="button" class="reader-open" data-action="reader-${latest?'history':'detail'}" data-id="${esc(r.id)}">
    ${cover(latest?.photo?{cover:latest.photo}:r)}
    <span><b>${esc(r.title)}</b><small>${latest?esc(latest.date)+' · 做过 '+r.records.length+' 次':'暂无实践记录'}</small>${latest?.note?`<span>${esc(short(latest.note))}</span>`:''}</span>${ic('chevron-right')}
   </button>
   <div class="reader-entry-links">
    ${count?`<span>${count} 条批注${r.unmatchedNotes?.length?' · '+r.unmatchedNotes.length+' 条待关联':''}</span>`:''}
    ${latest?rowButton('detail',r.id,'查看菜谱','book-open'):''}
   </div></article>`).join('')
  const removed=orphans.length?`<h3>${ic('folder-open')}已移除的菜谱</h3><p class="hint">公共菜谱已移除，本机收藏、批注和实践记录仍然保留。</p>
   ${orphans.map(x=>`<article class="reader-entry"><button type="button" class="reader-open" data-action="reader-archive" data-id="${esc(x.recipeId)}">
   <span><b>${esc(x.title)}</b><small>${x.favorite?'已收藏 · ':''}${x.notes.length} 条批注 · ${x.records.length} 次实践</small></span>${ic('chevron-right')}</button></article>`).join('')}`:''
  show('reader-journal','我的实践记录',`<div class="content reader-journal"><p class="reader-privacy">${ic('notebook-pen')}${privacy()}</p>
   ${items||removed?'':'<div class="rec-empty">'+ic('notebook-pen')+'<h3>还没有实践记录</h3><p>打开一道菜，点「记一次」写心得，或在步骤下写我的批注。</p></div>'}${items}${removed}
   <div class="error" hidden></div></div>`)
  panel.scrollTop=y
 }
 function archive(id,y=0){
  const item=Phone.orphaned().find(x=>x.recipeId===id)
  if(!item)return journal(journalY)
  archiveId=id
  show('reader-archive','已移除的菜谱',`<div class="content reader-archive"><h3>${esc(item.title)}</h3>
   <p class="reader-privacy">${ic('folder-open')}这里保存着本机的个人内容。公共菜谱恢复后，可在原菜谱下查看。</p>
   ${item.favorite?rowButton('unfavorite',id,'取消收藏','heart'):''}
   ${item.notes.map(n=>`<article class="reader-note"><strong>原第 ${n.step} 步 · ${esc(n.stepText)}</strong><p>${esc(n.text)}</p><div class="reader-tools">${rowButton('forget-note',n.id,'删除批注','trash-2')}</div></article>`).join('')}
   ${item.records.map(x=>`<article class="rec-item"><strong>${esc(x.date)} · ${x.rating} 分</strong>
    ${x.step?`<div class="reader-origin">原第 ${x.step} 步 · ${esc(x.stepText)}</div>`:''}
    ${x.photo?`<img class="reader-photo" src="${esc(x.photo)}" loading="lazy" alt="我的成品照片">`:''}
    <p class="rec-text">${esc(x.note)}</p><div class="reader-tools">${rowButton('forget-record',x.id,'删除记录','trash-2')}</div></article>`).join('')}
   <div class="error" hidden></div></div><div class="footer">${btn('close','返回实践记录','arrow-left')}</div>`)
  panel.scrollTop=y
 }
 async function action(a,b){
  const id=b.dataset.id
  if(a==='reader-journal')return journal()
  if(a==='reader-detail'||a==='reader-history'){
   const r=recipes.find(x=>x.id===id)
   if(!r)throw Error('没有找到这道菜，请重新打开。')
   if(a==='reader-detail')return detail(r)
   return Records.fromJournal(r)
  }
  if(a==='reader-add'||a==='reader-edit')return openNote(b)
  const view=visibleBook(),y=panel.scrollTop
  if(a==='reader-remove'){
   const recipeId=current.id
   if(!await ask('删除我的批注？','仅删除本机的这条批注，公共菜谱不会改变。','删除批注',true))return
   await catalog('removeMyNote',{recipeId,id},view)
   return restoreDetail(recipeId,y)
  }
  if(a==='reader-archive'){journalY=y;return archive(id)}
  if(screen!=='reader-archive')return
  const caption={'reader-unfavorite':'取消收藏','reader-forget-note':'删除批注','reader-forget-record':'删除实践记录及照片'}[a]
  if(!caption||!await ask(caption+'？','本机的这项个人内容会移除，无法撤销。',caption,true))return
  if(a==='reader-unfavorite')await catalog('favorite',{id:archiveId,favorite:false},view)
  else await catalog(a==='reader-forget-note'?'removeMyNote':'removeRecord',{id,recipeId:archiveId},view)
  archive(archiveId,y)
 }
 return {chrome,settings,allowed,handles,notes,unmatched,back,save,journal,action}
})()
