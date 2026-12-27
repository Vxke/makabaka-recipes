'use strict'
const Prompts=(()=>{
 let library,original,rules,selected,inUse,scroll=0,committing=false
 async function commit(action,fields,view){
  committing=true
  try{return await catalog(action,fields,view)}finally{committing=false}
 }
 const active=()=>library.templates.find(t=>t.id===library.activeId)
 const same=(a,b)=>a?.id===b?.id&&a?.name===b?.name&&a?.body===b?.body
 const resultTemplate=()=>({...inUse})
 const isStale=snapshot=>!!snapshot&&!same(snapshot,active())
 const manualTemplate=()=>({promptId:active().id,promptBody:active().body})
 const text=()=>$('#pt-body').value.trim()
 const chosenName=()=>$('#pt-name')?.value.trim()??selected.name
 const edited=t=>t.id==='default'&&t.body!==original
 const display=t=>t.name+(edited(t)?'（已修改）':'')
 const mini=(a,title,icon='')=>`<button class="pt-mini" type="button" data-action="pt-${a}">${icon?ic(icon):''}${title}</button>`
 const discard=()=>!dirty||ask('放弃未保存的修改？','只会保留上次保存的模板。','放弃修改',true)
 const templateChanged=()=>selected?.id&&!same(selected,library.templates.find(t=>t.id===selected.id))

 function adopt(data){
  const prior=library
  library=data.promptSettings
  original=data.defaultPrompt
  rules=data.protectedRules
  if(!prior||committing||JSON.stringify(prior)===JSON.stringify(library))return
  if(screen==='import'&&$('#pt-link')&&!same(inUse,active())){
   invalidateCopy()
   $('#pt-updated').hidden=false
   if($('#import [name=result]')?.value.trim()){
    importData.stale=true
    $('#result-warning').hidden=false
   }
  }
  if(screen==='prompts'&&$('#pt-editor')){
   if(!dirty&&!panel.classList.contains('pt-previewing')&&!panel.classList.contains('pt-full'))open(formOrigin,active(),'模板已同步')
   else $('#pt-changed').hidden=false
  }
 }
 function tabs(tab){
  const item=(key,action,icon,title)=>`<button type="button" class="${tab===key?'chosen':''}" aria-pressed="${tab===key}" data-action="${action}">${ic(icon)}${title}</button>`
  return `<div class="switches tabs pt-tabs">${info.local?item('providers','settings','sparkles','视频解析'):''}${item('prompts','pt-open','notebook-pen','提示词管理')}${item('devices','connection','monitor','设备与存储')}</div>`
 }
 function importMarkup(d){
  inUse=active()
  if(d.result?.trim()&&isStale(d.resultTemplate))d.stale=true
  return `<div class="pt-box">
   <div class="pt-row"><strong>${ic('notebook-pen')}提示词</strong>${mini('preview','预览完整提示词','file-text')}</div>
   <button type="button" id="pt-link" data-action="pt-open" aria-label="提示词管理，${esc(display(inUse))}"><span>${esc(display(inUse))}</span><b>管理 ${ic('chevron-right')}</b></button>
   <div id="pt-updated" hidden>其他设备更新了模板，请打开管理查看后再生成。</div>
   <details ${d.extra?'open':''}><summary>${ic('plus')}本次追加要求<span>选填，不保存</span></summary>
    <textarea rows="2" name="extra" maxlength="1000" aria-label="本次追加要求" placeholder="如：特别留意视频里判断火候的细节">${esc(d.extra)}</textarea>
   </details></div>`
 }
 function request(){
  if(!same(active(),inUse))throw Error('模板已在别处更新。请打开提示词管理，核对后返回。')
  return {promptId:inUse.id,promptBody:inUse.body,extra:importData.extra||''}
 }
 function invalidateCopy(){
  if(!$('#promptText'))return
  $('#promptText').value=''
  $('#promptLabel').hidden=true
  $('[data-action=prompt]').innerHTML=ic('copy')+'复制任务给 Agent'
 }
 function open(origin='',template=active(),message=''){
  selected=template
  const isDefault=selected.id==='default'
  formOrigin=origin
  const items=selected.id?library.templates:[selected,...library.templates]
  show('prompts','提示词管理',`${origin==='import'?'':tabs('prompts')}
  <form id="pt-editor" autocomplete="off" class="pt-editor">
   <div class="content">
    <div class="pt-row"><label for="pt-templates">菜谱生成模板</label>${mini('clone','另存为新模板','plus')}</div>
    <select id="pt-templates">${items.map(t=>`<option value="${esc(t.id)}" ${t.id===selected.id?'selected':''}>${esc(display(t))}${t.id===library.activeId?' · 使用中':t.id?'':' · 未保存'}</option>`).join('')}</select>
    ${!isDefault?`<label class="pt-custom">模板名称<input required maxlength="30" id="pt-name" value="${esc(selected.name)}"></label>`:''}
    <div class="pt-row pt-label"><label for="pt-body">提示词正文</label><span id="pt-count"></span>${mini('full','全屏编辑','pencil')}</div>
    <textarea id="pt-body" required maxlength="12000" spellcheck="false" rows="9" placeholder="写下你希望怎样整理菜谱…">${esc(selected.body)}</textarea>
    <div class="pt-row pt-tools">
     <input type="file" id="pt-file" accept=".txt,.md,text/plain,text/markdown" hidden>
     ${mini('import','导入','folder-open')}${mini('txt','导出 TXT','download')}${mini('md','导出 MD','download')}
     ${isDefault?mini('restore','恢复默认','rotate-cw'):selected.id?mini('delete','删除模板','trash-2'):''}
    </div>
    <details class="pt-rules"><summary>${ic('key-round')}固定规则<span>格式与来源 · 只读</span>${ic('chevron-down')}</summary>
    <div>${esc(rules)}</div></details>
    <p class="hint">所有已配对设备共用所选模板。正文会发给解析工具，请勿填写密钥。导入和导出仅包含模板正文。</p>
    <div id="pt-changed" hidden>其他设备更新了模板。请核对后保存，或另存为新模板。</div>
    <div id="pt-notice" role="status" ${message?'':'hidden'}>${esc(message)}</div>
   </div>
   <div class="footer"><div class="error" hidden></div><div class="cluster">
    ${btn('pt-preview','预览完整提示词','file-text')}
    <button type="submit" class="btn primary" id="pt-save">${ic('check')}保存并使用</button>
   </div></div>
  </form>`,'wide pt-settings')
  dirty=!selected.id
  update()
 }
 function update(){
  $('#pt-count').textContent=$('#pt-body').value.length+' / 12000'
  $('#pt-save').innerHTML=ic('check')+(!dirty&&selected.id!==library.activeId?'使用此模板':'保存并使用')
 }
 function announce(message){
  const el=$('#pt-notice')
  if(el){el.textContent=message;el.hidden=false;el.scrollIntoView({block:'nearest'})}
  else toast(message)
 }
 function saved(){
  dirty=false
  if(formOrigin==='import')videoForm()
  else open('',active(),'已保存，下一次视频导入将使用此模板')
 }
 async function save(){
  if(panel.classList.contains('pt-full')){exitView();return}
  if(!text()||!chosenName())throw Error('请填写模板名称和提示词正文。')
  if(templateChanged())return clone('这份模板已在别处改动。你可以将手上的内容另存为新模板，保留两个版本。')
  if(!dirty&&selected.id){
   if(selected.id!==library.activeId)await commit('usePrompt',{id:selected.id})
  }else await commit('savePrompt',{id:selected.id,name:chosenName(),body:text()})
  saved()
 }
 function unique(name){
  const base=(name||'我的模板').slice(0,26)
  let value=base,i=1
  while(library.templates.some(t=>t.name.toLowerCase()===value.toLowerCase()))value=base+' '+(++i)
  return value
 }
 async function clone(message='保存后会在手机和网页上使用新模板，原模板保持不变。'){
  if(!text())throw Error('请先填写提示词正文。')
  const name=unique((selected.id==='default'?'我的菜谱':chosenName().slice(0,21))+' · 副本')
  if(!await ask('另存为新模板',message,'保存并使用',false,`<label>新模板名称<input required aria-label="新模板名称" maxlength="30" value="${esc(name)}"></label>`))return
  await commit('savePrompt',{name:$('#confirm input').value.trim(),body:text()})
  saved()
 }
 async function choose(select){
  const id=select.value
  select.value=selected.id
  if(id!==selected.id&&await discard())open(formOrigin,library.templates.find(t=>t.id===id))
 }
 function enterView(cls,title){
  scroll=panel.scrollTop
  panel.classList.add(cls)
  panel.querySelector('.modal-head').hidden=true
  panel.insertAdjacentHTML('afterbegin',`<div class="modal-head pt-head">${ib('pt-back','arrow-left','返回')}<h2 id="pt-title">${title}</h2>${mini('back','完成','check')}</div>`)
  panel.setAttribute('aria-labelledby','pt-title')
  panel.scrollTop=0
 }
 function exitView(){
  if(!panel.querySelector('.pt-head'))return false
  panel.classList.remove('pt-full','pt-previewing')
  panel.querySelector('.pt-head').remove()
  $('#pt-preview')?.remove()
  panel.querySelector('.modal-head').hidden=false
  panel.setAttribute('aria-labelledby','modal-title')
  panel.scrollTop=scroll
  return true
 }
 async function preview(){
  const {instructions,agentTask,materialText}=await import('/compose.mjs')
  if(screen==='import')readImport()
  const actual=formOrigin==='import'||screen==='import'
  const {provider,extra,url,transcript}=actual?importData:{}
  const body=screen==='import'?inUse.body:text()
  if(!body)throw Error('请先填写提示词正文。')
  let value=instructions({body,extra,rules}),caption='模板正文与固定规则，导入时会另附素材。'
  if(actual){
   if(provider==='manual'||(provider==='agent'&&info.agentType!=='http')){
    value=agentTask(value,{url,transcript})
    caption='转交给 '+(provider==='manual'?'Agent':agentName())+' 的完整任务。'
   }else if(provider==='llm'){
    value+='\n\n【素材说明】\n'+materialText(info.mode,transcript)
    caption=info.mode==='transcript'?'仅发送字幕和提示词，链接留在电脑上。':'视频作为单独的输入附在提示词之外。'
   }else caption='提示词通过 prompt 字段发送，链接和字幕单独传递。'
  }
  enterView('pt-previewing','完整提示词')
  panel.insertAdjacentHTML('beforeend',`<form id="pt-preview" class="content"><p class="hint">${esc(caption)}预览不会调用模型。</p><textarea readonly rows="14" aria-label="完整提示词"></textarea>${btn('pt-copy','复制完整提示词','copy','add')}</form>`)
  $('#pt-preview textarea').value=value
 }
 async function copy(button){
  const el=$('#pt-preview textarea')
  try{await navigator.clipboard.writeText(el.value)}
  catch{el.focus();el.select();if(!document.execCommand('copy')){button.textContent='请长按或选中文字复制';return}}
  button.textContent='已复制'
 }


 async function load(file){
  if(!file)return
  if(!/\.(txt|md)$/i.test(file.name)||file.size>65536)throw Error('请选择 64 KiB 以内的 TXT 或 MD 文件。')
  let body
  try{
   body=new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer()).replace(/\r\n?/g,'\n').trim()
  }catch{throw Error('文件读取失败，请使用 UTF-8 编码的文本文件。')}
  if(!body||body.length>12000||/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/.test(body))
   throw Error('模板应为 1 至 12000 个字符的纯文本，请检查长度和特殊字符。')
  if(await discard())open(formOrigin,{id:'',name:unique(file.name.replace(/\.[^.]+$/,'').trim()),body},'文件已读入，请核对正文后保存为新模板')
 }
 function download(format){
  const body=text()
  if(!body)throw Error('请先填写提示词正文。')
  if(android){
   if(!Offline.send({type:'saveTemplate',format,text:body}))throw Error('请使用 1.2 及以上版本安卓客户端重新连接，或用手机浏览器导出。')
   return
  }
  const a=document.createElement('a')
  a.href=URL.createObjectURL(new Blob([body],{type:format==='md'?'text/markdown;charset=utf-8':'text/plain;charset=utf-8'}))
  a.download=(chosenName()||'菜谱模板').replace(/[\\/:*?"<>|]/g,'_')+'.'+format
  a.click()
  setTimeout(()=>URL.revokeObjectURL(a.href),5000)
 }
 async function action(a,b){
  switch(a){
   case 'pt-open':
    if(screen==='import'){readImport();return open('import')}
    if(screen==='prompts'&&!$('#pt-changed')?.hidden){if(await discard())open(formOrigin);return}
    if(screen!=='prompts'&&await discard())open(formOrigin)
    break
   case 'pt-full':enterView('pt-full','编辑提示词');$('#pt-body').focus();break
   case 'pt-back':exitView();break
   case 'pt-preview':return preview()
   case 'pt-copy':return copy(b)
   case 'pt-txt':case 'pt-md':return download(a.slice(3))
   case 'pt-import':$('#pt-file').click();break
   case 'pt-clone':return saving($('#pt-editor'),()=>clone())
   case 'pt-restore':{
    const view=visibleBook()
    if(templateChanged())return clone('模板在其他设备已改变。可先另存当前内容，再切回官方模板恢复默认。')
    if(await ask('恢复官方推荐模板？','恢复后将启用原版 V2，替换这份模板的内容。其他模板会保留。','恢复并使用')){
     await saving($('#pt-editor'),()=>commit('savePrompt',{id:'default',body:original},view))
     saved()
    }
    break
   }
   case 'pt-delete':{
    if(templateChanged())throw Error('模板已更改。请重新打开提示词管理。')
    const view=visibleBook(),{id,name}=selected
    if(await ask('删除「'+name+'」？','所有设备都会移除这份模板。若正在使用，将切回默认模板。菜谱不受影响。','删除模板',true)){
     await saving($('#pt-editor'),()=>commit('removePrompt',{id},view))
     open(formOrigin,active(),'已删除模板')
    }
    break
   }
  }
 }
 document.addEventListener('change',e=>{
  const el=e.target
  if(el.id==='pt-templates')run(()=>choose(el))
  if(el.id==='pt-file'){
   const file=el.files[0]
   el.value=''
   run(()=>load(file))
  }
 })
 document.addEventListener('input',e=>{
  const el=e.target
  if(el.closest('#import')&&['url','transcript','extra'].includes(el.name))invalidateCopy()
  if(el.id==='pt-body'||el.id==='pt-name'){
   dirty=!selected.id||chosenName()!==selected.name||text()!==selected.body
   $('#pt-notice').hidden=true
   update()
  }
 })
 return {adopt,action,save,tabs,importMarkup,request,exitView,announce,resultTemplate,isStale,manualTemplate}
})()

