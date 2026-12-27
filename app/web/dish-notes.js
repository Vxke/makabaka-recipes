'use strict'
// The menu owns pointer hit testing. A move from a specific group leaves other memberships intact.
async function moveDish(id,categoryId,fromCategoryId){
 if(!phoneView||info?.offline||panel.open)return
 const recipe=recipes.find(x=>x.id===id),dest=categories.find(c=>c.id===categoryId)
 if(!recipe||categoryId&&!dest)throw Error('菜谱或分类已变化，请重新选择。')
 let next=[]
 if(dest){
  const keep=recipe.categoryIds.filter(x=>x!==(fromCategoryId||recipe.categoryIds[0])&&x!==categoryId)
  next=[categoryId,...keep]
 }
 if(next.join()===recipe.categoryIds.join())return toast('已经在这个分类里了')
 const view=visibleBook()
 if(!dest&&recipe.categoryIds.length>1&&!await ask('移到未分类？','这道菜会从所有分类中移出，菜谱和批注都将保留。','移到未分类'))return
 await catalog('assign',{ids:[id],categoryIds:next,mode:'replace'},view)
 toast('已移到「'+(dest?.name||'未分类')+'」'+DishNotes.message())
}
const DishNotes=(()=>{
 const extra=new Set(['home','filter','clear','detail','random','connection','settings','cook',
  'sync-center','sync-pair','sync-unpair','sync-replace','sync-load','sync-undo','sync-export','sync-resolve','sync-now',
  'reader-archive','reader-detail','reader-journal','reader-edit','reader-remove'])
 const allowed=a=>extra.has(a)||a.startsWith('auto-')&&!['auto-read','auto-login'].includes(a)
 const message=()=>Modes.solo?' · 仅保存在本机':Phone.active?' · 已存本机，自动同步':''
 const ready=()=>!Phone.isReader()||Phone.state().local?.mobileChanges&&info?.mobileChanges!==false
 let draft,swipe,opened
 function settings(){
  formOrigin=''
  const device=Phone.state().local
  const legacy=device?.personal?.entries?.length
  show('settings','设备与同步',`<div class="content devices reader-settings">
   <p class="version-label">玛卡巴卡菜谱 · 1.8.0</p>${Modes.card()}
   ${!ready()?upgrade():''}
   ${Phone.active?`<div class="cluster">${btn('sync-center','同步与备份','refresh-cw','primary')}${legacy?btn('reader-journal','旧版个人资料','notebook-pen'):''}</div>`:''}
   ${Modes.cloud?`<h3>云端菜谱本</h3><code>${esc(Modes.source())}</code><div class="cluster">${btn('mode-connect','更换连接码') }${btn('mode-logout','断开云端')}</div>`:
   Modes.solo?'<p>批注和分类只保存在这台设备。可以从电脑导出的菜谱备份导入菜品。</p>':
    `<h3>${ic('monitor')}同步电脑</h3><code>${esc(location.host)}</code>
    <div class="cluster">${Phone.active?btn('sync-pair','重新配对','smartphone'):''}${token?btn('sync-unpair','断开配对','unlink'):''}${changeComputer}</div>`}
   <p class="hint">菜谱内容和分类名称请在网页端管理。${Modes.solo?'':'新增的批注会显示在所有连接这本菜谱的设备上。'}</p>
   <div class="error" hidden></div></div>`)
 }
 function upgrade(){
  return `<p class="dish-upgrade">${Modes.cloud?'请在网页端更新云端脚本，生成新的手机连接码后重新连接。':'请使用 1.8 电脑端的设备配对码重新配对。'}连接后即可同步分类和批注。</p>`
 }
 function line(content,i,n,localId=''){
  if(!phoneView||info?.offline||!localId&&!ready())return content
  const attrs=`data-step="${i}" data-note="${n}" data-local-id="${esc(localId)}"`
  return `<div class="dish-swipe">
   <button type="button" class="dish-delete" data-action="dish-delete" ${attrs} aria-label="删除第 ${i+1} 步的${localId?'本机':''}批注" tabindex="-1">${ic('trash-2')}删除</button>
   <div class="dish-face">${content}<button class="dish-more" type="button" data-action="dish-more" aria-label="批注操作" aria-expanded="false">${ic('ellipsis')}</button></div>
  </div>`
 }
 function step(s,i){
  const simple=s.note?line(`<div class="note">${ic('lightbulb')}<span>${esc(s.note)}</span></div>`,i,-1):''
  const notes=(s.notes||[]).map((n,j)=>line(Tips.detail({notes:[n]}),i,j)).join('')
  const personal=(s.myNotes||[]).map((n,j)=>line(ReaderUI.notes({myNotes:[n]},i,true),i,j,n.id)).join('')
  const add=!phoneView||info?.offline?'':ready()?`<button type="button" class="dish-add" data-action="dish-add" data-step="${i}" aria-label="给第 ${i+1} 步添加批注">${ic('plus')}添加批注</button>`:
   (i===0?upgrade()+btn('settings','连接设置','smartphone','plain'):'')
  return simple+notes+personal+add
 }
 function back(){
  const old=draft;draft=null
  const fresh=old&&old.view.libraryId===libraryId&&recipes.find(r=>r.id===old.id)
  if(!fresh)return closePanel()
  detail(fresh);panel.scrollTop=old.y
 }
 function showActions(row,on){
  if(opened&&opened!==row)showActions(opened,false)
  if(!row)return
  row.classList.toggle('revealed',on)
  row.querySelector('.dish-more').setAttribute('aria-expanded',String(on))
  row.querySelector('.dish-delete').tabIndex=on?0:-1
  row.querySelector('.dish-face').style.removeProperty('--slide')
  opened=on?row:null
 }
 function context(i){
  const s=current.steps[i]
  if(!s)throw Error('请重新打开当前步骤。')
  return {recipeId:current.id,version:current.version,stepIndex:i,stepText:s.text,stepId:s.rowId||''}
 }
 async function action(a,b){
  if(!phoneView||info?.offline||screen!=='detail'||!current)return
  const row=b.closest('.dish-swipe')
  if(a==='dish-more')return showActions(row,opened!==row)
  showActions(opened,false)
  const i=Number(b.dataset.step),s=current.steps[i],fields=context(i),view=visibleBook()
  if(a==='dish-add'){
   if(s.notes.length>=20)return toast('这一步已有 20 条批注，请先整理。')
   const {randomUUID}=await import('/catalog.mjs')
   draft={id:current.id,view,fields,y:panel.scrollTop,requestId:randomUUID()}
   show('dish-note','添加批注',`<form id="dish-note" autocomplete="off">
    <div class="content"><div class="dish-context"><b>第 ${i+1} 步</b><p>${esc(s.text)}</p></div>
    <label>批注内容<textarea required maxlength="2000" rows="5" name="text" placeholder="比如火候、时间，或这次做菜的小发现…"></textarea></label>
    <p class="dish-privacy">${ic(Modes.solo?'smartphone':'refresh-cw')}${Modes.solo?'仅保存到本机菜谱。':'保存后同步到这道菜，其他设备也能看到。'}</p></div>
    <div class="footer"><div class="error" role="alert" hidden></div><div class="cluster">${btn('close','取消')}<button type="submit" class="btn primary">${ic('check')}保存批注</button></div></div></form>`)
   $('#dish-note textarea').focus({preventScroll:true})
   return
  }
  if(a!=='dish-delete')return
  const j=Number(b.dataset.note),localId=b.dataset.localId
  const existing=localId?s.myNotes?.find(n=>n.id===localId):j===-1?s.note:s.notes[j]
  if(!existing)throw Error('批注已经变化，请重新打开。')
  const hint=localId?'这条旧版批注仅保存在本机。':(existing.tipId?'仅移除此处的引用，通用注解库会保留。':'')+(Modes.solo?'删除后无法撤销。':'删除也会同步到其他设备。')
  const y=panel.scrollTop
  if(!await ask('删除第 '+(i+1)+' 步的批注？',hint,'删除',true))return
  if(localId)await catalog('removeMyNote',{recipeId:current.id,id:localId},view)
  else await catalog('deleteStepNote',{...fields,noteIndex:j,expected:existing},view)
  detail(recipes.find(r=>r.id===fields.recipeId));panel.scrollTop=y
  toast('已删除批注'+(localId?'':message()))
 }
 async function save(form){
  const text=form.elements.text.value.trim()
  if(!text)throw Error('请先填写批注内容。')
  const {fields,view,requestId}=draft
  await catalog('addStepNote',{...fields,text,requestId},view)
  back()
  const row=$$('.detail .step')[fields.stepIndex]?.querySelector('.dish-swipe:last-of-type')
  row?.scrollIntoView({block:'nearest'})
  toast('已保存批注'+message())
 }
 // Horizontal motion belongs to a note. The WebView retains vertical scrolling and pinch zoom.
 panel.addEventListener('pointerdown',e=>{
  const row=e.target.closest('.dish-swipe')
  if(opened&&row!==opened)showActions(opened,false)
  if(!row||e.button!==0||!e.isPrimary||e.target.closest('button'))return
  swipe={row,face:row.querySelector('.dish-face'),id:e.pointerId,x:e.clientX,y:e.clientY,open:opened===row,axis:false}
 })
 panel.addEventListener('pointermove',e=>{
  const s=swipe
  if(!s||s.id!==e.pointerId)return
  const dx=e.clientX-s.x,dy=e.clientY-s.y
  if(!s.axis){
   if(Math.max(Math.abs(dx),Math.abs(dy))<7)return
   if(Math.abs(dy)>=Math.abs(dx)){swipe=null;return}
   s.axis=true;s.row.setPointerCapture(e.pointerId);s.face.classList.add('moving')
  }
  s.face.style.setProperty('--slide',Math.max(-82,Math.min(0,dx-(s.open?76:0)))+'px')
 })
 function finish(e){
  const s=swipe
  if(!s||s.id!==e.pointerId)return
  swipe=null
  s.face.classList.remove('moving')
  const dx=e.clientX-s.x
  showActions(s.row,e.type==='pointercancel'?s.open:s.axis?(s.open?dx<25:dx< -30):false)
 }
 window.addEventListener('pointerup',finish)
 window.addEventListener('pointercancel',finish)
 panel.addEventListener('close',()=>{swipe=null;opened=null})
 return {ready,allowed,settings,step,action,save,back,message,paused:()=>!!(swipe?.row.isConnected||opened?.isConnected)}
})()
