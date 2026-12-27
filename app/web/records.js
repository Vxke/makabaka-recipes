'use strict'
const Records=(()=>{
 let journalY=null
 let base,entry,photo='',photoDirty=false,returnTo='records',offset=0
 const handles=s=>['records','record-edit','record-target','record-photo'].includes(s)
 const currentRecipe=()=>recipes.find(r=>r.id===current?.id)
 const all=r=>r?.records||[]
 const avg=r=>(all(r).reduce((s,x)=>s+x.rating,0)/all(r).length).toFixed(1)
 const stats=r=>all(r).length?`<span>做过 ${all(r).length} 次</span><span class="rec-score">${ic('star')}${avg(r)} 分</span>`:''
 const starRow=n=>`<span class="rec-stars" aria-label="${n} 分">${[1,2,3,4,5].map(i=>`<i class="${i<=n?'lit':''}">${ic('star')}</i>`).join('')}</span>`
 function summary(r){
  if(info.offline&&!all(r).length)return ''
  return `<div class="rec-summary"><button type="button" data-action="rec-list">${ic('notebook-pen')}<b>${Phone.isReader()?'我的实践':'实践记录'}</b>${stats(r)}${ic('chevron-right')}</button>
   ${info.offline?'':btn('rec-new','记一次','plus')}</div>`
 }
 function latest(){
  const found=currentRecipe()
  if(!found){closePanel();toast('这道菜已在其他设备删除');return false}
  current=found
  return true
 }
 function header(r){
  return `<div class="rec-head">${cover(r)}<div><h3>${esc(r.title)}</h3><div>${stats(r)||'<span>记下火候、口味和下次想调整的地方</span>'}</div></div></div>`
 }
 const tool=(action,text,icon,id)=>`<button type="button" data-action="rec-${action}" data-id="${esc(id)}" aria-label="${esc(text)}">${ic(icon)}${text}</button>`
 function card(x){
  const already=x.note?current.steps.findIndex(s=>Phone.isReader()?s.myNotes?.some(n=>n.text===x.note):s.notes?.some(n=>n.source==='personal'&&n.text===x.note)):-1
  return `<article class="rec-item" data-uid="${esc(x.id)}">
  <div class="rec-day"><time datetime="${esc(x.date)}">${esc(x.date.replaceAll('-','.'))}</time>${starRow(x.rating)}</div>
  ${x.photo?`<button class="rec-shot" aria-label="查看成品照片" data-action="rec-photo" data-id="${esc(x.id)}"><img loading="lazy" alt="成品照片" src="${esc(x.photo)}"></button>`:''}
  ${x.step?`<details class="rec-step"><summary>${ic('cooking-pot')}当时的第 ${x.step} 步 ${ic('chevron-down')}</summary><p>${esc(x.stepText)}</p></details>`:''}
  ${x.note?`<p class="rec-text">${esc(x.note)}</p>`:''}
  ${already>=0?`<div class="rec-done">${ic('check-circle-2')}第 ${already+1} 步已有这条心得</div>`:''}
  ${info.offline?'':`<div class="rec-tools">${x.note?tool('target',Phone.isReader()?'转为我的批注':'转为步骤注解','book-plus',x.id):''}${tool('edit','编辑','pencil',x.id)}${tool('delete','删除','trash-2',x.id)}</div>`}
  </article>`
 }
 function fromJournal(r){
  journalY=panel.scrollTop
  current=r
  list()
 }
 function list(position=0){
  if(!latest())return
  const rows=all(current).slice().sort((a,b)=>b.date.localeCompare(a.date))
  const text=rows.length?rows.map(card).join(''):`<div class="rec-empty">${ic('notebook-pen')}<h3>还没有实践记录</h3><p>每做一次，记下成品和心得。下次做这道菜时，就能回看。</p></div>`
  show('records',Phone.isReader()?'我的实践记录':'烹饪实践记录',`<div class="content rec-history">${header(current)}${text}</div>
  <div class="footer"><div class="error" hidden></div><div class="cluster">${btn('rec-back',journalY===null?'返回菜谱':'返回总览','arrow-left')}${info.offline?'':btn('rec-new','记一次','plus','primary')}</div></div>`,'rec-panel')
  panel.scrollTop=position
 }
 function refresh(){
  if(screen==='records'&&(panelLibrary!==libraryId||current?.version!==currentRecipe()?.version))list(panel.scrollTop)
 }
 function back(){
  if(screen==='records'&&journalY!==null&&Phone.isReader()){
   const y=journalY
   journalY=null
   return ReaderUI.journal(y)
  }
  if(screen==='records'||screen==='record-edit'&&returnTo==='detail'){
   if(latest())detail(current)
  }else list(offset)
 }
 const today=()=>{const d=new Date();return new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,10)}
 const excerpt=text=>Array.from(text.trim().replace(/\s+/g,' ')).slice(0,32).join('')+(text.length>32?'…':'')
 const choices=(r,index)=>r.steps.map((s,i)=>`<option value="${i+1}" ${i+1===index?'selected':''}>第 ${i+1} 步 · ${esc(excerpt(s.text))}</option>`).join('')
 function create(r,record){
  if(info.offline)return
  if(screen!=='records')journalY=null
  current=r
  if(!latest())return
  base=current
  entry=record
  returnTo=screen==='records'?'records':'detail'
  offset=returnTo==='records'?panel.scrollTop:0
  photo=record?.photo||''
  photoDirty=false
  const frozen=record?.step&&base.steps[record.step-1]?.text!==record.stepText
  const stars=[1,2,3,4,5].map(n=>`<label><input type="radio" name="rating" value="${n}" aria-label="${n} 分" required ${record?.rating===n?'checked':''}><span>${ic('star')}</span></label>`).join('')
  const camera=android||window.matchMedia('(pointer:coarse)').matches
  show('record-edit',record?'编辑实践记录':'记录这次做菜',`<form id="rec-form" autocomplete="off"><div class="content">
   ${header(base)}
   ${Phone.isReader()?'<p class="reader-privacy">'+ic('notebook-pen')+'仅保存在本机，管理员和其他设备看不到。</p>':''}
   <div class="rec-fields"><label>做菜日期<input type="date" name="date" required value="${esc(record?.date||today())}" max="${today()}"></label>
   <fieldset class="rec-rate"><legend>这次打几分？</legend><div>${stars}</div></fieldset></div>
   <label>记录对象<select name="step"><option value="0">整道菜</option>${frozen?`<option selected value="old">保留原第 ${record.step} 步 · ${esc(excerpt(record.stepText))}</option>`:''}${choices(base,frozen?0:record?.step)}</select></label>
   <p id="rec-reference" hidden></p>
   <label>烹饪心得 <small>选填</small><textarea name="note" maxlength="2000" rows="4" placeholder="比如，最后收汁多了半分钟，下次可以早点关火。">${esc(record?.note)}</textarea></label>
   <div class="rec-image-field"><strong>成品照片 <small>选填</small></strong>
    <div id="rec-preview" hidden></div>
    <div class="rec-files">
    ${camera?`<label>${ic('camera')}拍照<input type="file" accept="image/*" capture="environment" id="rec-camera"></label>`:''}
    <label>${ic('image-plus')}选择照片<input type="file" accept="image/*" id="rec-file"></label>
    ${btn('rec-clear','移除照片','x')}</div>
   </div></div>
   <div class="footer"><div class="error" hidden></div><div class="cluster">${btn('close','取消')}<button class="btn primary">${ic('check')}保存记录</button></div></div></form>`,'rec-panel')
  updateRating();updatePhoto();updateStep()
 }
 function updateStep(){
  const value=$('#rec-form select').value
  const ref=$('#rec-reference')
  ref.hidden=value==='0'
  ref.textContent=value==='old'?entry.stepText:base.steps[Number(value)-1]?.text||''
 }
 function updateRating(){
  const rating=Number($('#rec-form [name=rating]:checked')?.value||0)
  $$('.rec-rate label').forEach((el,i)=>el.classList.toggle('lit',i<rating))
 }
 function updatePhoto(){
  $('#rec-preview').hidden=!photo
  $('#rec-preview').innerHTML=photo?`<img alt="成品照片预览" src="${esc(photo)}">`:''
  $('[data-action=rec-clear]').hidden=!photo
 }
 async function upload(input){
  const file=input.files?.[0]
  if(!file)return
  input.value=''
  if(!file.type.startsWith('image/')||file.type.includes('svg')||file.size>22000000)throw Error('请选择 22 MB 以内的 JPG、PNG 或 WebP 照片。')
  const url=URL.createObjectURL(file)
  try{
   const img=new Image()
   img.src=url;await img.decode()
   const canvas=document.createElement('canvas'),ctx=canvas.getContext('2d')
   for(const side of [1200,960,740,500]){
    const scale=Math.min(1,side/Math.max(img.naturalWidth,img.naturalHeight))
    canvas.width=Math.max(1,Math.round(img.naturalWidth*scale))
    canvas.height=Math.max(1,Math.round(img.naturalHeight*scale))
    ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height)
    ctx.drawImage(img,0,0,canvas.width,canvas.height)
    const result=canvas.toDataURL('image/jpeg',.82)
    if(result.startsWith('data:image/jpeg;base64,')&&result.length<=500000){
     photo=result;dirty=photoDirty=true;updatePhoto();return
    }
   }
   throw Error()
  }catch{throw Error('无法读取这张照片，请选择其他照片。')}
  finally{URL.revokeObjectURL(url)}
 }


 async function save(){
  checkBook()
  const data=Object.fromEntries(new FormData($('#rec-form')))
  let id=entry?.id
  const r=currentRecipe()
  if(!r)throw Error('这道菜已在其他设备删除，无法保存。')
  const newer=all(r).find(x=>x.id===id)
  if(entry&&JSON.stringify(newer)!==JSON.stringify(entry)){
   if(!await ask('记录已在其他设备修改','你的编辑内容仍保留，可以另存为一条新记录。','另存一条'))return
   id=undefined
  }
  const step=data.step==='old'?entry.step:Number(data.step)
  const fields={recipeId:r.id,id,date:data.date,rating:Number(data.rating),note:data.note.trim(),step}
  if(photoDirty||!id)fields.photo=photo
  if(step&&data.step!=='old'){
   fields.targetText=base.steps[step-1].text
   if(r.steps[step-1]?.text!==fields.targetText){
    base=r
    $('#rec-form select').innerHTML='<option value="0" selected>整道菜</option>'+choices(r,0)
    updateStep()
    throw Error('步骤有变动，已保留照片和心得。请重新选择记录对象。')
   }
  }else if(step&&!id)throw Error('原步骤已变动。请为新记录重新选择步骤或整道菜。')
  await catalog('saveRecord',fields)
  dirty=false
  list()
  if(id)panel.querySelector('[data-uid="'+id+'"]')?.scrollIntoView({block:'center'})
 }
 function target(item){
  entry=item;base=current
  const match=item.step&&base.steps[item.step-1]?.text===item.stepText
  show('record-target',Phone.isReader()?'转为我的批注':'转为步骤注解',`<form id="rec-target"><div class="content">
  <div class="rec-copy">${ic('pencil')}<span>个人备注 · ${esc(item.date)}</span><p>${esc(item.note)}</p></div>
  ${item.step&&!match?`<div class="notice">${ic('info')}原第 ${item.step} 步已有变化，请按现在的内容重新选择。</div>`:''}
  <h3>放到哪一步？</h3><div class="rec-target-list">${base.steps.map((s,i)=>`<label><input type="radio" name="dest" value="${i+1}" required ${match&&item.step===i+1?'checked':''}><span><b>第 ${i+1} 步</b>${esc(s.text)}</span></label>`).join('')}</div>
  <p class="hint">${Phone.isReader()?'在本机生成一条独立批注，不会修改公共菜谱。原实践记录仍然保留。':'生成一条独立注解，原记录会保留。之后编辑或删除记录不影响这条注解。'}</p></div>
  <div class="footer"><div class="error" hidden></div><div class="cluster">${btn('rec-back','取消')}<button class="btn primary">${ic('check')}${Phone.isReader()?'添加批注':'添加注解'}</button></div></div></form>`,'rec-panel')
 }
 async function transfer(){
  checkBook()
  const step=Number($('#rec-target [name=dest]:checked').value)
  const fresh=currentRecipe()
  if(fresh?.version!==base.version){
   const newer=all(fresh).find(x=>x.id===entry.id)
   if(!newer?.note){list();return}
   current=fresh;target(newer)
   throw Error('菜谱已更新，请核对新的步骤和心得。')
  }
  await catalog('recordToNote',{recipeId:base.id,id:entry.id,step,targetText:base.steps[step-1].text})
  if(latest()){
   detail(current)
   const row=$$('.detail .step')[step-1]
   const added=Phone.isReader()?Array.from(row?.querySelectorAll('.reader-note')||[]).find(n=>n.querySelector('p').textContent===entry.note):row?.querySelector('.tp-detail:last-child')
   added?.scrollIntoView({block:'center'})
   added?.classList.add('rec-recent')
  }
 }
 async function action(a,b){
  if(a==='rec-list'){journalY=null;return list()}
  if(a==='rec-back')return back()
  if(a==='rec-new')return create(current)
  if(a==='rec-clear'){dirty=photoDirty=true;photo='';return updatePhoto()}
  const item=all(current).find(x=>x.id===b.dataset.id)
  if(!item)throw Error('未找到该记录，请刷新后再试。')
  offset=panel.scrollTop
  if(a==='rec-edit')return create(current,item)
  if(a==='rec-target')return target(item)
  if(a==='rec-photo')return show('record-photo',item.date+' · 成品照片',`<div class="content rec-photo"><img src="${esc(item.photo)}" alt="成品照片">${item.note?`<p>${esc(item.note)}</p>`:''}</div>`,'wide')
  if(a==='rec-delete'){
   const view=visibleBook(),recipeId=current.id
   if(!await ask('删除这条实践记录？',item.date+' 的评分、照片和心得会删除。'+(Phone.isReader()?'已转为我的批注的内容会保留。':'已转为步骤注解的内容会保留。'),'删除记录',true))return
   await catalog('removeRecord',{recipeId,id:item.id},view)
   list(offset)
  }
 }
 document.addEventListener('input',e=>{
  if(!e.target.closest('#rec-form')||e.target.type==='file')return
  dirty=true
  if(e.target.name==='rating')updateRating()
  if(e.target.name==='step')updateStep()
 })
 document.addEventListener('change',e=>{
  if(e.target.closest('#rec-form')&&e.target.type==='file')run(()=>upload(e.target))
 })
 return {handles,summary,back,action,save,transfer,create,refresh,fromJournal}
})()

