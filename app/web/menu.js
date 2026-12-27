'use strict'

// The phone is a view of the same catalog as the desktop. A gesture never
// commits a reordered array, only a requested move of one recipe by ID.
const PhoneMenu=(()=>{
 // A paired browser can enter the phone view after the initial handshake.
 let menu=phoneView?create():null
 return {
  render(){if(!menu)menu=create();menu.render()},
  paused:()=>!!menu?.paused()
 }
 function create(){

 const home=$('#home'),grid=$('#grid'),rail=$('#home .filters')
 const storageKey='mkbk-phone-menu-view'
 let view='list',lastFilter='',lastGroups='',gesture,blockUntil=0
 try{if(localStorage.getItem(storageKey)==='large')view='large'}catch{}

 document.body.classList.add('phone-menu')
 $('.logo img').src='/images/chef.webp'
 $('#query').placeholder='搜菜名、食材或批注'
 $('#sort').value='manual'
 rail.setAttribute('role','group')
 grid.setAttribute('role','region')
 grid.setAttribute('aria-label','菜品')
 grid.tabIndex=0
 const heading=$('#home .heading')
 const label=document.createElement('div')
 label.className='menu-label'
 const caption=document.createElement('div')
 caption.append($('#collection'),$('#count'))
 label.append(caption)
 heading.prepend(label)
 label.insertAdjacentHTML('beforeend','<small id="menu-help"></small>')
 const listIcon='<svg class="ico" viewBox="0 0 24 24" fill="none" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 5h12M9 12h12M9 19h12M3 5h1M3 12h1M3 19h1"/></svg>'
 const photoIcon='<svg class="ico" viewBox="0 0 24 24" fill="none" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="3"/><circle cx="8" cy="9" r="1.3"/><path d="m4 18 5-5 3 3 5-6 4 4"/></svg>'
 heading.insertAdjacentHTML('beforeend',`<div class="menu-views" role="group" aria-label="菜品显示方式">
  <button type="button" data-view="list">${listIcon}列表</button>
  <button type="button" data-view="large">${photoIcon}大图</button>
 </div>`)
 const help=$('#menu-help')
 const groups=()=>[{id:'全部',name:'全部'},...categories,{id:'未分类',name:'未分类'}]
 const connected=()=>info?.authorized&&!info.offline
 const writable=()=>connected()&&DishNotes.ready()
 const groupIcon=c=>c.icon?esc(c.icon):ic(c.id==='全部'?'layout-grid':c.id==='未分类'?'folder-open':'tag')
 const hint=()=>!connected()?'':!writable()?'点菜品查看做法':recipes.length?'长按菜品，拖到左侧分类':''
 const targetId=id=>id==='未分类'?'':id
 const sourceId=()=>category==='全部'||category==='未分类'?'':category

 function dish(r){
  const items=r.ingredients.slice(0,3).map(i=>i.name).join(' · ')
  const title=esc(r.title),key=esc(r.id)
  return `<article class="menu-dish" data-key="${key}">
   <button type="button" class="dish-open" data-action="detail" data-id="${key}" aria-label="查看${title}，${r.minutes} 分钟，${esc(r.difficulty)}">
    ${cover(r)}
    <span class="dish-body">
     <strong>${title}</strong>
     ${items?`<span class="dish-ingredients">${esc(items)}</span>`:''}
     <span class="dish-meta">${ic('clock')}${r.minutes} 分钟<i></i>${esc(r.difficulty)}<span class="dish-portions"><i></i>${r.servings} 人份</span></span>
    </span>
   </button>
   ${writable()?`<button class="dish-move" type="button" data-move="${key}" aria-label="移动${title}的分类" title="移动分类">${ic('folder-input')}</button>`:''}
  </article>`
 }
 function empty(){
  const searching=$('#query').value.trim(),filtered=category!=='全部'
  const title=searching?'没有找到这道菜':filtered?'分类里还没有菜品':'还没有菜谱'
  const note=searching?'试试其他菜名或食材。':filtered&&writable()?'在全部菜谱里长按菜品，拖到这个分类。':Modes.solo?'在设置中导入菜谱备份，即可在这台设备上查看。':'网页端添加菜谱后，同步到这里查看。'
  return `<div class="empty">${ic(searching?'search':'cooking-pot')}<h3>${title}</h3><p>${note}</p>
   ${searching||filtered?btn('clear',searching?'清除筛选':'查看全部'):''}</div>`
 }
 function revealGroup(el){
  const box=rail.getBoundingClientRect(),rect=el.getBoundingClientRect()
  if(rect.top<box.top)rail.scrollTop+=rect.top-box.top
  if(rect.bottom>box.bottom)rail.scrollTop+=rect.bottom-box.bottom
 }
 function render(){
  if(gesture)cancel()
  filter()
  const options=groups(),signature=JSON.stringify(options)
  const key=JSON.stringify([libraryId,category,$('#query').value,favorites])
  const refresh=key!==lastFilter
  if(signature!==lastGroups){
   const y=rail.scrollTop
   rail.innerHTML=options.map(c=>`<button type="button" data-action="filter" data-id="${esc(c.id)}" title="${esc(c.name)}">
    <span class="menu-symbol" aria-hidden="true">${groupIcon(c)}</span><span class="menu-name">${esc(c.name)}</span></button>`).join('')
   rail.scrollTop=y
   lastGroups=signature
  }
  for(const b of rail.children){
   const active=b.dataset.id===category
   b.classList.toggle('active',active)
   b.setAttribute('aria-pressed',String(active))
   if(active&&refresh)revealGroup(b)
  }
  const group=options.find(c=>c.id===category)
  $('#collection').textContent=category==='全部'?'全部菜品':group?.name||'菜品'
  $('#count').textContent=shown.length+' 道'
  help.textContent=hint()
  for(const b of heading.querySelectorAll('[data-view]'))b.setAttribute('aria-pressed',String(b.dataset.view===view))
  const y=refresh?0:grid.scrollTop
  grid.dataset.view=view
  grid.innerHTML=shown.length?shown.map(dish).join(''):empty()
  grid.scrollTop=y
  lastFilter=key
 }

 // Keep the first visible dish in view when switching between the two layouts.
 heading.addEventListener('click',e=>{
  const next=e.target.closest('[data-view]')?.dataset.view
  if(!next||next===view||busy||gesture)return
  const bounds=grid.getBoundingClientRect()
  const anchor=document.elementFromPoint(bounds.left+45,bounds.top+2)?.closest('.menu-dish')
   ||[...grid.children].find(el=>el.classList.contains('menu-dish')&&el.getBoundingClientRect().bottom>bounds.top)
  view=next
  try{localStorage.setItem(storageKey,view)}catch{}
  grid.dataset.view=view
  for(const b of heading.querySelectorAll('[data-view]'))b.setAttribute('aria-pressed',String(b.dataset.view===view))
  if(anchor)grid.scrollTop+=anchor.getBoundingClientRect().top-bounds.top
 })

 function requestMove(source,destination){
  if(!writable()||busy||!destination||destination==='全部')return
  const recipe=recipes.find(r=>r.id===source.id)
  if(!recipe||source.library!==libraryId||source.revision!==revision||
    (destination!=='未分类'&&!categories.some(c=>c.id===destination))){
   toast('菜谱刚有更新，请重新移动')
   return
  }
  if(destination===source.category||destination==='未分类'&&!recipe.categoryIds.length){
   toast('已经在这个分类里')
   return
  }
  run(()=>moveDish(source.id,targetId(destination),source.from))
 }
 const sourceFor=id=>({id,from:sourceId(),category,library:libraryId,revision})
 function choose(id){
  const r=recipes.find(d=>d.id===id)
  if(!r||!connected()||panel.open||busy)return
  if(!writable())return SyncUI.center()
  const source=sourceFor(id)
  const options=groups().slice(1).map(c=>{
   const present=c.id==='未分类'?!r.categoryIds.length:r.categoryIds.includes(c.id)
   const same=c.id===category||c.id==='未分类'&&present
   return `<button type="button" data-destination="${esc(c.id)}" ${same?'disabled':''}>
     <span class="menu-symbol" aria-hidden="true">${groupIcon(c)}</span><span>${esc(c.name)}</span>
     ${present?'<small>已归入</small>':''}${ic(same?'check':'chevron-right')}</button>`
  }).join('')
  show('move-dish','移动分类',`<div class="content menu-move-panel"><p>${esc(r.title)}</p>
    <div class="menu-destinations">${options}</div></div>`)
  $('.menu-destinations').addEventListener('click',e=>{
   const b=e.target.closest('button[data-destination]')
   if(!b||b.disabled||busy)return
   closePanel()
   requestMove(source,b.dataset.destination)
  })
 }
 grid.addEventListener('click',e=>{
  if(e.detail&&performance.now()<blockUntil){e.preventDefault();e.stopImmediatePropagation();return}
  const b=e.target.closest('[data-move]')
  if(b)choose(b.dataset.move)
 },true)

 // Keep vertical swipes native until a stationary hold arms the gesture.
 // preventDefault on the first move after arming keeps the long drag on the
 // page, without turning the whole scrollable column into a drag handle.
 function cancel(){
  const g=gesture
  if(!g)return
  clearTimeout(g.hold)
  cancelAnimationFrame(g.frame)
  if(g.active)blockUntil=performance.now()+420
  g.ghost?.remove()
  g.hit?.classList.remove('is-target')
  g.dish.classList.remove('is-held')
  home.classList.remove('is-moving')
  gesture=null
  help.textContent=hint()
 }
 function place(g){
  const left=Math.max(8,Math.min(innerWidth-g.ghost.offsetWidth-8,g.x+14))
  g.ghost.style.transform='translate('+left+'px,'+Math.max(5,g.y-62)+'px)'
  const el=document.elementFromPoint(g.x,g.y)?.closest('.filters button')
  const hit=el&&rail.contains(el)&&el.dataset.id!=='全部'?el:null
  if(hit===g.hit)return
  g.hit?.classList.remove('is-target')
  g.hit=hit
  hit?.classList.add('is-target')
  help.textContent=hit?'松开移到「'+hit.title+'」':'拖到分类上松开，移开取消'
 }
 function scrollRail(t){
  const g=gesture
  if(!g?.active)return
  const box=rail.getBoundingClientRect()
  const dt=Math.min(34,t-(g.lastTime||t))
  g.lastTime=t
  if(g.x>=box.left&&g.x<=box.right+24&&g.y>=box.top&&g.y<=box.bottom){
   const edge=Math.min(29,box.height/4)
   const speed=Math.max(0,g.y-box.bottom+edge)-Math.max(0,box.top+edge-g.y)
   if(speed){
    const y=rail.scrollTop
    rail.scrollTop+=speed/edge*dt*.45
    if(y!==rail.scrollTop)place(g)
   }
  }
  g.frame=requestAnimationFrame(scrollRail)
 }
 function begin(target,x,y,touch){
  cancel()
  const dish=target.closest('.dish-open')?.closest('.menu-dish')
  if(!dish||busy||!connected()||panel.open||confirmBox.open||performance.now()<blockUntil)return
  const g=gesture={...sourceFor(dish.dataset.key),dish,touch,x,y,startX:x,startY:y,hit:null}
  g.hold=setTimeout(()=>{
   if(gesture!==g)return
   if(!dish.isConnected||busy||panel.open||confirmBox.open||revision!==g.revision){cancel();return}
   if(!writable()){
    cancel()
    blockUntil=performance.now()+650
    SyncUI.center()
    return
   }
   g.active=true
   g.dish.classList.add('is-held')
   home.classList.add('is-moving')
   help.textContent='拖到分类上松开，移开取消'
   g.ghost=document.createElement('span')
   g.ghost.className='menu-ghost'
   g.ghost.setAttribute('aria-hidden','true')
   g.ghost.innerHTML=ic('folder-input')+'<b>'+esc(dish.querySelector('strong').textContent)+'</b>'
   document.body.append(g.ghost)
   place(g)
   g.frame=requestAnimationFrame(scrollRail)
  },420)
 }
 function move(x,y,e){
  const g=gesture
  if(!g)return
  const distance=Math.hypot(x-g.startX,y-g.startY)
  if(!g.active){
   if(distance>9)cancel()
   return
  }
  if(g.touch&&!e.cancelable){cancel();return}
  if(e.cancelable)e.preventDefault()
  if(distance>9)g.moved=true
  g.x=x;g.y=y
  place(g)
 }
 function finish(e,p){
  const g=gesture
  if(!g?.active||!p){cancel();return}
  if(e.cancelable)e.preventDefault()
  g.x=p.clientX;g.y=p.clientY
  place(g)
  const dest=g.hit?.dataset.id
  cancel()
  if(g.moved&&dest)requestMove(g,dest)
 }
 grid.addEventListener('touchstart',e=>{
  if(e.touches.length!==1)return cancel()
  begin(e.target,e.touches[0].clientX,e.touches[0].clientY,true)
 },{passive:true})
 document.addEventListener('touchstart',e=>{if(e.touches.length>1)cancel()},{passive:true,capture:true})
 grid.addEventListener('touchmove',e=>{
  if(!gesture?.touch)return
  if(e.touches.length!==1)return cancel()
  move(e.touches[0].clientX,e.touches[0].clientY,e)
 },{passive:false})
 grid.addEventListener('touchend',e=>{if(gesture?.touch)finish(e,e.changedTouches[0])},{passive:false})
 grid.addEventListener('touchcancel',cancel)
 grid.addEventListener('contextmenu',e=>{
  if(!e.target.closest('.menu-dish'))return
  e.preventDefault()
  if(!gesture?.touch&&performance.now()>=blockUntil)choose(e.target.closest('.menu-dish').dataset.key)
 })
 grid.addEventListener('mousedown',e=>{
  if(e.button===0&&!gesture?.touch)begin(e.target,e.clientX,e.clientY,false)
 })
 window.addEventListener('mousemove',e=>{if(gesture&&!gesture.touch)move(e.clientX,e.clientY,e)})
 window.addEventListener('mouseup',e=>{if(gesture&&!gesture.touch&&e.button===0)finish(e,e)})
 grid.addEventListener('scroll',()=>{if(gesture)cancel()},{passive:true})
 document.addEventListener('visibilitychange',cancel)
 window.addEventListener('blur',cancel)
 window.addEventListener('resize',cancel)
 window.addEventListener('keydown',e=>{if(e.key==='Escape')cancel()})
 return {render,paused:()=>!!gesture||screen==='move-dish'}
 }
})()
