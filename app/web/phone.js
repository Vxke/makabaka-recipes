'use strict'
// 仅 1.4+ 安卓壳启用。手机的一次保存同时提交菜谱、共同基线和待同步清单。
const Phone=(()=>{
 const native=/MakabakaAndroid\/(?:1\.(?:[4-9]|\d{2,})|[2-9]\d*)/.test(navigator.userAgent)&&!navigator.userAgent.includes('MakabakaOffline/')
 const roleKey='mkbk-role-v16'
 let role='admin',personal
 try{if(localStorage.getItem(roleKey)==='reader'&&!navigator.userAgent.includes('MakabakaOffline/'))role='reader'}catch{}
 const isReader=()=>role==='reader'
 if(Modes.role)role=Modes.role
 const active=()=>Modes.device||native||isReader()
 const labels={addStepNote:'新增步骤批注',deleteStepNote:'删除步骤批注',favorite:'修改收藏',saveRecord:'保存实践记录',removeRecord:'删除实践记录',recordToNote:'转为步骤注解',savePrompt:'保存提示词',usePrompt:'切换提示词',removePrompt:'删除模板',saveCategory:'保存分类',removeCategory:'删除分类',orderCategories:'调整分类顺序',assign:'调整菜谱分类',deleteRecipes:'移入回收站',orderRecipes:'调整菜谱顺序',saveTip:'保存通用注解',removeTip:'删除通用注解',restoreRecipe:'恢复菜谱',purgeRecipe:'彻底删除菜谱'}
 let db,lib,defaults,engine,initial,local,task,timer,conflict,target,online=null,auth=false,issue='',retry=false,locked=false
 // A downloaded book alone proves read access only. Offline drafts require a
 // previously writable copy. A live denial overrides even that cached copy.
 let denied=Modes.cloudReadOnly,paintedAccess
 const canChange=()=>!isReader()||!!(token&&local?.mobileChanges===true&&!denied&&(!auth||info?.mobileChanges===true))
 const time=()=>new Date().toISOString()
 const pending=label=>({label,at:time()})
 const read=key=>engine.read(db,key)
 const clean=(book,data)=>engine.clean(book,data)
 function adopted(value){
  local=value;conflict=null;target=null
 }
 async function put(expected,next,savePrevious=false,resetFlight=false,attempt){
  if(local!==expected)throw engine.stale()
  adopted(await engine.commit(db,expected,{...next,background:false},savePrevious,resetFlight||savePrevious,attempt))
 }
 async function catchUp(){
  const before=local
  if(!before||blocked()||locked||await read('id')===before.id)return
  const latest=await read('current')
  if(latest&&local===before&&!blocked()&&!locked){
   adopted(latest)
   paint()
  }
 }
 // A draft may have stayed open while Android successfully exchanged a newer copy.
 // Apply the user's delta to that copy, or preserve the draft against its original
 // baseline so that the next sync explicitly asks about conflicting fields.
 async function saveChange(before,book,entry){
  try{
   await put(before,{...before,book,pending:[...before.pending,entry]})
  }catch(e){
   if(!e.stale||local!==before)throw e
   const fresh=await read('current')
   if(!fresh?.background||fresh.book.libraryId!==before.book.libraryId||fresh.pending.length||local!==before)throw e
   const merged=engine.mergeCatalog(before.book,book,fresh.book)
   const changes=merged.conflicts.length
    ?{...fresh,base:before.book,book,head:before.head,last:fresh.last,remoteRevision:''}
    :{...fresh,book:lib.loadCatalog(merged.catalog)}
   adopted(await engine.commit(db,fresh,{...changes,background:false,pending:[entry]}))
  }
 }
 function snapshot(){
  const book=isReader()?personal.readerView(local.book,local.personal):local.book
  return {...book,role,trash:book.trash.filter(lib.inTrash),revision:local.id,defaultPrompt:defaults.DEFAULT_BODY,protectedRules:defaults.PROTECTED_RULES}
 }
 const blocked=()=>phoneView&&(PhoneMenu.paused()||DishNotes.paused())||overlay||dirty||confirmBox.open||Organize.paused()||!['','detail','records','reader-journal','settings','sync-center','sync-trash','sync-background'].includes(screen)
 function paint(force=false){
  if(!local)return
  info={video:{},...info,authorized:true,role,local:false,offline:false}
  const access=canChange()
  if((revision!==local.id||paintedAccess!==access)&&(force||!blocked())){
   paintedAccess=access
   $('#start').hidden=true
   $('#start').replaceChildren()
   $('#home').hidden=false
   adopt(snapshot())
   if(screen==='records')Records.refresh()
   if(screen==='reader-journal')ReaderUI.journal(panel.scrollTop)
   if(screen==='detail'&&current){
    const fresh=recipes.find(r=>r.id===current.id)
    if(!fresh){closePanel();toast('这道菜已在其他设备删除')}
    else if(fresh!==current){
     const y=panel.scrollTop
     detail(fresh)
     panel.scrollTop=y
    }
   }
  }
  SyncUI.refresh()
  Background.openRequested()
 }
 async function init(){
  ;[lib,defaults,engine]=await Promise.all([import('/catalog.mjs'),import('/defaults.mjs'),import('/sync-engine.mjs')])
  if(isReader())personal=await import('/personal.mjs')
  db=await engine.open(role)
  local=await read('current')
  if(!local&&Modes.solo){
   const book={...lib.loadCatalog([]),libraryId:lib.randomUUID()}
   await put(undefined,{book,base:book,pending:[]})
  }
  if(!local&&!Modes.device&&!isReader()&&navigator.userAgent.includes('MakabakaLocal/')){
   let seed
   try{const response=await fetch('/__offline/recipes',{cache:'no-store'});if(response.ok)seed=await response.json()}catch{}
   if(seed){
    const book=lib.loadCatalog({...seed,schema:2})
    await put(undefined,{book,base:book,pending:[],source:'1.3 离线副本'})
   }
  }
  if(local){
   if(isReader()!==!!local.personal)throw Error('存储身份不匹配，已暂停更新。')
   paint(true)
  }
 }
 async function ready(){
  if(!initial)initial=init().catch(e=>{initial=null;throw e})
  return initial
 }
 function schedule(ms=480){
  clearTimeout(timer)
  timer=setTimeout(()=>{if(!document.hidden)synchronize()},ms)
 }
 function freshChoice(prev,remote,answers){
  return prev?.id===local.id&&prev?.revision===remote.revision?answers||{}:{}
 }
 // The previous identity keeps its own store, even when it has unsent edits.
 async function paired(result){
  if(!['reader','admin'].includes(result.role)||!result.syncTarget){
   token='';try{localStorage.removeItem(tokenKey)}catch{}
   throw Error('请先升级到配套的 1.8 电脑端，然后重新配对。')
  }
  locked=true
  try{
   if(task)await task
   const nextRole=result.role
   if(nextRole==='reader')phoneView=true
   if(nextRole!==role){
    clearTimeout(timer)
    if(initial)await initial.catch(()=>{})
    Background.unpair()
    if(panel.open)closePanel()
    db?.close();db=null;local=null;initial=null;target=null;conflict=null;personal=null
    info=undefined;recipes=[];categories=[];tips=[];trash=[];shown=[]
    revision='';libraryId='';current=null;editing=null;category='全部';favorites=false
    $('#query').value='';$('#home').hidden=true;$('#grid').replaceChildren()
    $('#offline-banner').hidden=true
    role=nextRole
   }
   localStorage.setItem(roleKey,role)
   denied=isReader()&&result.mobileChanges!==true
   auth=false;issue='';online=isReader()?null:true
   if(!active())return
   await ready()
   engine.rememberTarget({...result,authorized:true})
  }finally{locked=false}
 }
 async function enterReader(status){
  if(!status.authorized||status.role!=='reader'||!token)throw Error('请重新配对。')
  await paired(status)
  return poll()
 }
 async function probe(){
  const ctrl=new AbortController(),timer=setTimeout(()=>ctrl.abort(),4500)
  try{
   const res=await fetch('/api/status',{headers:{'X-Makabaka-Probe':'1'},cache:'no-store',
    redirect:'error',credentials:'omit',signal:ctrl.signal})
   if(!res.ok)throw Error()
   return await res.json()
  }catch{throw Object.assign(Error('无法核对电脑身份。'),{connection:true})}
  finally{clearTimeout(timer)}
 }
 async function identity(){
  if(Modes.cloud){Modes.assertActive();return Modes.target}
  const original=token
  const value=await probe()
  if(!original)return null
  let saved
  try{saved=JSON.parse(localStorage.getItem(engine.targetKey))}catch{}
  if(!saved?.id||!/^[a-f0-9]{64}$/.test(saved.tag)||saved.tag!==value.syncTarget||token!==original){
   throw Object.assign(Error('电脑身份已变化或尚未核对。请确认电脑地址，使用配套的 1.8 电脑端重新配对。'),{identity:true})
  }
  return saved
 }
 async function exchange(answers,decision){
  await catchUp()
  if(locked||blocked())return
  const prior=local,previous=conflict,priorTarget=target
  const known=await identity()
  if(locked)return
  const status=known?await network('status','GET',null,4500):{authorized:false}
  if(locked)return
  online=true;auth=status.authorized;issue=''
  if(!auth){
   denied=true
   if(!local)pairPanel()
   return
  }
  if(status.role!==role||engine.activeRole()!==role)throw Object.assign(Error('设备身份已变更，请重新打开应用并配对。'),{identity:true})
  if(known.id!==status.libraryId||known.tag!==status.syncTarget)throw Object.assign(Error('菜谱本已更换，请核对电脑并重新配对。'),{identity:true})
  if(!status.syncHead||!status.revision)throw Error('请先核对同步版本。原内容已保留。')
  denied=isReader()&&status.mobileChanges!==true
  info={...status,local:false}
  if(local!==prior||blocked()){retry=true;return}
  if(prior?.head===status.syncHead&&prior.remoteRevision===status.revision&&!prior.pending.length&&!prior.paused&&(!prior.personal||!!status.mobileChanges===!!prior.mobileChanges)){
   target=null;conflict=null;return
  }
  const data=await network('recipes','GET',null,60000)
  if(local!==prior||locked||blocked()){retry=true;return}
  const remote=lib.loadCatalog(data),head=engine.head(data)
  if(!data.revision||!remote.libraryId||status.libraryId!==remote.libraryId){retry=true;return}
  if(data.role!==role)throw Object.assign(Error('菜谱权限已变化，请重新配对。'),{identity:true})
  if(isReader()&&prior?.pending.length&&(denied||data.mobileChanges!==true||!prior.mobileChanges))
   throw Error('手机上的修改仍保存在本机。请恢复双向同步后再上传。')
  if(isReader()&&!prior?.pending.length){
   const switched=prior&&prior.book.libraryId!==remote.libraryId
   if(prior&&(switched||!engine.continuous(prior,data,remote))){
    if(decision!=='replace'||priorTarget?.id!==remote.libraryId||priorTarget.revision!==data.revision||priorTarget.local!==prior.id){
     target={id:remote.libraryId,revision:data.revision,local:prior.id,count:remote.recipes.length,
      reason:switched?'已切换菜谱本。请先导出个人备份。原个人资料会保留在本设备，按原菜谱本分开保存。':'共享版本可能回退，请核对后再更新本机的公共副本。'}
     if(decision)issue='版本有变化，请重新核对。'
     return
    }
   }
   const next=await engine.readerCopy(db,prior,data,remote)
   if(locked||blocked()||local!==prior){retry=true;return}
   await put(prior,next)
   return
  }
  if(!prior){await put(prior,clean(remote,data));return}
  const different=prior.book.libraryId!==remote.libraryId
  const review=()=>{
   conflict=null
   target={id:remote.libraryId,revision:data.revision,local:prior.id,count:remote.recipes.length,
    reason:prior.source||(different?'菜谱本已更换或恢复':'数据可能回退，或无法核对共同版本。已暂停自动同步')}
   if(decision)issue='菜谱本已有变化，请重新核对。'
  }
  if(isReader()&&(different||!engine.continuous(prior,data,remote))){
   if(decision==='replace'&&priorTarget?.id===remote.libraryId&&priorTarget.revision===data.revision&&priorTarget.local===prior.id){
    const next=await engine.readerCopy(db,prior,data,remote)
    await put(prior,next,true)
    return
   }
   return review()
  }
  if(different||prior.paused||prior.source==='1.3 离线副本'||decision&&priorTarget||!engine.continuous(prior,data,remote)){
   if(!decision||priorTarget?.id!==remote.libraryId||priorTarget.revision!==data.revision||priorTarget.local!==prior.id)return review()
   if(decision==='replace'){await put(prior,clean(remote,data),true);return}
   if(decision!=='merge')throw Error('请选择同步方式。')
   // A restored copy or a fork is a separate source. A deletion made on
   // either side since the old baseline must not remove unique content.
   const purge=new Set(different?[]:engine.purgeList(prior.pending))
   const base={...lib.loadCatalog([]),recipes:[],categories:[],tips:[],libraryId:remote.libraryId,
    trash:prior.base.trash.filter(t=>purge.has(t.id))}
   const book={...prior.book,libraryId:remote.libraryId}
   const changes=different?prior.pending.map(({label,at})=>({label,at})):prior.pending
   await put(prior,{book,base,head,pending:[...changes,pending('确认合并菜谱本')]},false,true)
   retry=true
   return
  }
  target=null
  const choices=freshChoice(previous,data,answers)
  const result=await engine.prepare(db,prior,data,remote,choices)
  if(locked||local!==prior||blocked()){retry=true;return}
  if(result.review)return review()
  if(result.conflicts){
   conflict={id:prior.id,revision:data.revision,items:result.conflicts,choices}
   if(answers&&!Object.keys(choices).length)issue='共享菜谱内容已变化，请重新核对。'
   return
  }
  if(result.receipt){await put(prior,result.receipt,false,false,result.attempt);return}
  const response=await network('sync','POST',result.payload,120000)
  if(locked)return
  if(result.fence){retry=true;return}
  const receipt=await engine.checkedReceipt(db,prior,response,result.payload.attempt)
  if(local!==prior){
   if(local.base===prior.base&&!local.paused){
    await put(local,engine.remaining(local,prior,receipt),false,true,result.payload.attempt)
   }
   retry=true
   return
  }
  await put(prior,receipt,false,false,result.payload.attempt)
 }
 async function poll(answers,decision){
  if(Modes.solo){await catchUp();paint();return}
  if(task){
   if(answers||decision){
    const id=local?.id,version=conflict?.revision,destination=target?.revision
    await task
    if(id!==local?.id||version!==conflict?.revision||destination!==target?.revision)throw Error('菜谱本刚有变化，请重新核对。')
    return poll(answers,decision)
   }
   retry=true;return task
  }
  if(locked||blocked())return
  retry=false
  task=exchange(answers,decision).then(()=>{
   if(auth&&online&&!locked&&local&&!target&&!conflict&&!issue&&!local.paused&&token){
    Background.connected(!!local.pending.length)
    if(Modes.cloud)Modes.mirror(local)
   }
  }).catch(e=>{
   if(e.identity||e.status===401||Modes.cloud&&e.status===403)denied=true
   if(e.identity){online=true;auth=false;issue=e.message;target=null;conflict=null}
   else if(e.status===401||Modes.cloud&&e.status===403){auth=false;online=true;issue=Modes.cloud?e.message:''}
   else if(e.stale){retry=true}
   else if(e.status===409){conflict=null;issue=Modes.cloud?'云端刚有更新，稍后重新核对。':'电脑刚有更新，稍后重新核对。';retry=true}
   else if(e.connection){online=false;issue=''}
   else issue=e.message
   if(!local){
    pairPanel()
    if(!online||issue)problem(issue||(Modes.cloud?'云端暂不可用，请检查网络，稍后再试。':'电脑暂时连不上。可以先在手机上使用，或从备份恢复。'))
   }
  }).finally(()=>{
   task=null
   paint()
   if(retry&&!blocked()&&!locked)schedule(900)
  })
  if(local)SyncUI.refresh()
  return task
 }
 async function synchronize(force=false){
  try{
   await ready()
   if(local&&revision!==local.id)paint(force)
   if(Modes.solo){await catchUp();return}
   if(force&&local){schedule();return}
   await poll()
  }catch(e){
   if(!local)welcome(`<h2>暂时无法打开本机菜谱</h2><p>${esc(e.message)}</p>${btn('retry','重试','refresh-cw')}${changeComputer}`)
   else problem(e.message)
  }
 }
 async function savePrivate(data){
  const before=local
  if(locked||!isReader()||data.revision!==before.id||engine.activeRole()!==role)throw engine.stale()
  const profile=personal.applyPersonal(before.book,before.personal,data)
  const next=fresh=>({...fresh,personal:personal.reconcilePersonal(fresh.book,profile),personalId:lib.randomUUID()})
  const waiting=target
  try{
   await put(before,next(before))
  }catch(e){
   if(!e.stale||before!==local)throw e
   const fresh=await read('current')
   // The background only changes public data. A separate window editing
   // private notes cannot be overwritten by a stale editor.
   if(!fresh?.personal||fresh.personalId!==before.personalId||fresh.book.libraryId!==before.book.libraryId)throw e
   if(before!==local)throw engine.stale()
   adopted(await engine.commit(db,fresh,{...next(fresh),background:false}))
  }
  if(waiting)target={...waiting,local:local.id}
  SyncUI.refresh()
  return snapshot()
 }
 async function change(book,label,purgeId){
  const before=local
  if(Modes.solo){
   await put(before,{book,base:book,pending:[]})
   SyncUI.refresh();return
  }
  await saveChange(before,book,{...pending(label),purgeId,...(isReader()?{mobile:true}:{})})
  Background.pending()
  issue=''
  schedule()
  SyncUI.refresh()
 }
 async function api(path,method,data,controller){
  Modes.assertActive()
  if(path==='pair')return network(path,method,data)
  if(!local)throw Error('请先打开手机菜谱本。')
  if(path==='recipes'&&method==='GET')return snapshot()
  const publicEdit=path==='catalog'&&method==='POST'&&['assign','addStepNote','deleteStepNote'].includes(data?.action)
  if(isReader()&&!publicEdit){
   if(path==='catalog'&&method==='POST'&&['removeMyNote','saveMyNote'].includes(data?.action))return savePrivate(data)
   lib.fail(403,'请在网页管理菜谱。')
  }
  if(phoneView&&!publicEdit)lib.fail(403,'请在网页管理菜谱。')
  if(!canChange())lib.fail(403,'当前连接不能修改分类或批注。请在「同步与备份」查看连接状态和处理办法。')
  if(isReader()&&(target||conflict))lib.fail(409,'请先在同步中心核对待处理的修改。')
  const {book}=local
  if(path==='catalog'&&method==='POST'){
   if(data.revision!==local.id)lib.fail(409,'菜谱刚有更新，请重新操作。')
   const next=lib.editCatalog(book,data)
   const title=book.recipes.find(x=>x.id===(data.recipeId||data.ids?.[0]))?.title||data.title||data.name
   await change(next,(labels[data.action]||'编辑菜谱本')+(title?' · '+title+(data.ids?.length>1?' 等':''):''),data.action==='purgeRecipe'?data.id:undefined)
   return snapshot()
  }
  if(/^recipes(?:\/|$)/.test(path)){
   const url=new URL('/'+path,location.origin),id=url.pathname.split('/')[2]
   const old=book.recipes.find(r=>r.id===id)
   if(method!=='POST'){
    if(!old)lib.fail(404,'手机里未找到该菜谱。')
    if(old.version!==(method==='DELETE'?+url.searchParams.get('version'):data.version))lib.fail(409,'菜谱刚有更新，请重新操作。')
   }
   if(method==='DELETE'){
    await change(lib.editCatalog(book,{action:'deleteRecipes',ids:[id]}),'移入回收站 · '+old.title)
    return {}
   }
   const now=time(),recipe={...lib.recipeFields(data,book,old),id:old?.id||lib.createId(data,book.recipes,book.trash),version:(old?.version||0)+1,createdAt:old?.createdAt||now,updatedAt:now,records:old?.records||[]}
   await change({...book,recipes:old?book.recipes.map(r=>r===old?recipe:r):[recipe,...book.recipes]},(old?old.favorite!==recipe.favorite?'修改收藏':'编辑菜谱':'新增菜谱')+' · '+recipe.title)
   return {recipe:local.book.recipes.find(r=>r.id===recipe.id)||recipe}
  }
  if(Modes.device)return Modes.video(path,method,data,controller)
  if(!online||!auth||target||local.paused)throw Error('视频解析需要连接并配对电脑，请先检查同步状态。')
  const known=await identity()
  if(!known||known.id!==local.book.libraryId)throw Error('请重新核对电脑连接。')
  if(path==='status'){
   const status=await network(path,'GET',null,4500)
   if(!status.authorized||status.libraryId!==local.book.libraryId)throw Error('请先打开同步中心核对电脑连接。')
   return {...status,local:false}
  }
  return network(path,method,data,undefined,controller)
 }
 async function restorePrivate(input,undo=false,sharedDraft){
  if(!local||!isReader()||locked)throw Error('请先用设备配对码连接原菜谱本。')
  const before=local
  const profile=personal.loadPersonal(input,before.book.libraryId)
  if(before.pending.length)throw Error('请先同步手机上的修改，再恢复备份。')
  const restored=engine.restoredChanges(before,sharedDraft)
  if(restored.book&&!canChange())throw Error('备份包含共享修改，请先在「同步与备份」恢复双向同步。')
  locked=true
  try{
   if(task)await task
   if(before!==local)throw engine.stale()
   const impact=restored.book?'备份中的分类和步骤批注也会合并到当前菜谱，并同步给其他设备。':'共享菜谱不会改变。'
   if(!await ask(undo?'切回上一份本机备份？':'恢复本机备份？','将替换 '+profile.entries.length+' 道菜对应的本机私人资料。'+impact+' 恢复前的资料会保留为上一份副本。',undo?'切回备份':'确认恢复',true))return
   await put(before,{...before,...restored,personal:personal.reconcilePersonal(restored.book||before.book,profile),personalId:lib.randomUUID()},true)
   if(restored.book)Background.pending()
   paint(true);SyncUI.center();toast('已恢复本机备份')
  }finally{locked=false;schedule()}
 }
 async function install(input){
  await ready()
  if(isReader()){
   if(input?.type!=='makabaka-personal-v1')throw Error('请选择这本菜谱对应的手机备份。')
   return restorePrivate(input.personal,false,input.sharedDraft)
  }
  if(phoneView&&!Modes.solo)throw Error('手机导入整本菜谱请切换至单机模式。')
  if(input?.type==='makabaka-personal-v1')throw Error('请连接原菜谱本后再恢复个人备份。')
  const book=lib.loadCatalog(input||[])
  if(Modes.solo)book.libraryId||=lib.randomUUID()
  const imported=input?.mobile?.base
  const base=imported?lib.loadCatalog(imported):book
  if(base.libraryId!==book.libraryId)throw Error('备份中的同步基线与菜谱本不匹配。')
  const changes=input?[pending('恢复手机备份')]:[]
  if(imported&&Array.isArray(input.mobile.purgeIds)){
   const ids=new Set(input.mobile.purgeIds)
   for(const entry of base.trash)if(ids.has(entry.id))changes.push({...pending('清理回收站 · '+entry.recipe.title),purgeId:entry.id})
  }
  locked=true
  try{
   if(task)await task
   if(local&&!await ask(Modes.device?'替换本机菜谱本？':'替换手机里的菜谱本？','备份含 '+book.recipes.length+' 道菜。当前内容将另存为上一次副本。'+(Modes.solo?'':Modes.cloud?'云端不会立即改变，请稍后核对同步方式。':'电脑不会立即改变。'),Modes.device?'恢复到本机':'恢复到手机',true))return
   await put(local,Modes.solo?{book,base:book,pending:[]}:{book,base,pending:changes,paused:true,source:input?'导入的备份':'手机新建',restoredBase:!!imported},true)
   paint(true);SyncUI.center()
  }finally{locked=false;schedule()}
 }
 async function undo(){
  const saved=await previous()
  if(isReader())return saved?.type==='makabaka-personal-v1'?restorePrivate(saved.personal,true,saved.sharedDraft):restorePrivate(saved,true)
  if(!saved)throw Error('没有上一份手机副本。')
  if(!await ask(Modes.device?'切回上一份本机副本？':'切回上一份手机副本？',Modes.solo?'当前内容会保留为上一份副本。':'当前内容也会保留为上一份副本。确认后需重新选择同步方式。','切回副本'))return
  await put(local,Modes.solo?{book:saved.book,base:saved.book,pending:[]}:{...saved,paused:true,restoredBase:true},true)
  paint(true);SyncUI.center();schedule()
 }
 function previous(){return read(isReader()?'previous:'+local.book.libraryId:'previous')}
 function backup(){
  if(isReader())return engine.deviceBackup(local)
  const {book,pending,base}=local
  const mobile={format:1,exportedAt:time(),pendingCount:pending.length}
  if(pending.length&&(!local.paused||local.restoredBase)&&book.libraryId){
   mobile.purgeIds=engine.purgeList(pending)
   mobile.base={...base,trash:base.trash.filter(lib.inTrash)}
  }
  return {...book,trash:book.trash.filter(lib.inTrash),mobile}
 }
 function state(){return {local,online,auth,issue,conflict,target,syncing:!!task}}
 async function unpair(switching=false){
  if(locked)return
  const hint=isReader()?'本机副本和未同步修改仍会保留，重新配对后继续同步。'+(switching?'更换地址前请先导出个人备份。':''):switching?'手机菜谱和待同步修改会留在原电脑地址下。请先导出手机备份。':'手机菜谱和待同步修改会保留。'
  if(!await ask(switching?'更换电脑？':'断开与电脑的配对？',hint+' 将尝试撤销原电脑上的授权。',switching?'更换电脑':'断开配对',true))return
  locked=true
  try{
   if(task)await task
   let revoked=!token
   if(token)try{
    if(await identity())revoked=(await network('pair','DELETE',null,4500)).ok===true
   }catch(e){if(e.status===401)revoked=true}
   if(!revoked&&!await ask('原电脑授权未撤销','无法确认原电脑已解除配对。继续只会清除本机配对，请稍后到原电脑的「设备与存储 → 授权设备」撤销这台手机。',switching?'仍然更换':'仅断开本机',true))return
   try{localStorage.removeItem(tokenKey);localStorage.removeItem(engine.targetKey)}
   catch{throw Error('未能清除本机配对，请重新打开应用再试。')}
   token='';target=null;conflict=null;issue=''
   Background.unpair()
   denied=true;auth=false;online=true;info={authorized:true,local:false,video:{}}
   if(switching){
    if(!Offline.send({type:'changeComputer'}))location.href='makabaka://disconnect'
    return
   }
   if(local){paint();SyncUI.center()}
   toast(revoked?'已断开配对':'已断开，请在电脑上核对授权')
  }finally{locked=false}
 }
 if(native&&!Modes.device)document.addEventListener('click',event=>{
  if(!event.target.closest('a[href="makabaka://disconnect"]'))return
  event.preventDefault()
  run(()=>unpair(true))
 },true)
 window.addEventListener('online',()=>{if(active())schedule(100)})
 return {get active(){return active()},isReader,canChange,enterReader,orphaned:()=>isReader()&&local?snapshot().orphaned:[],state,paired,api,synchronize,poll,backup,install,undo,unpair,hasPrevious:()=>previous().then(Boolean)}
})()
