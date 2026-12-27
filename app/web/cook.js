'use strict'
// Cooking is a temporary view. Checks, step positions and timers stay in this
// session; opening a recipe never writes changes back to the recipe server.
const Cook=(()=>{
 const sizes=['标准','大字','特大']
 const find=selector=>panel.querySelector(selector)
 const active=()=>!!session&&panel.open&&screen==='cook'
 const action=(key,txt,icon='',style='',attrs='')=>`<button type="button" data-cook="${key}" class="${style}" ${attrs}>${icon?ic(icon):''}${esc(txt)}</button>`
 const pad=n=>String(n).padStart(2,'0')
 const clock=n=>pad(Math.floor(n/60))+':'+pad(n%60)
 const seconds=t=>t.end?Math.max(0,Math.ceil((t.end-Date.now())/1000)):t.left
 function suggestedDuration(text){
  // 0 keeps the usual default when there is no duration. null requires a
  // choice when a time is mentioned but cannot be interpreted unambiguously.
  const units={秒:1,秒钟:1,分钟:60,小时:3600}
  const source=text.normalize('NFKC').replace(/[⁄∕]/g,'/')
  const mentions=source.match(/分钟|秒钟?|小时|[\d一二两三四五六七八九十半]\s*分(?!钟)/g)
  if(!mentions)return 0
  if(mentions.length!==1||/\d\s*[¼½¾⅐-⅞]/.test(text))return null
  const match=/(半|\d+)(?:\s*\/\s*(\d+))?\s*(?:个\s*)?(分钟|秒钟?|小时)/.exec(source)
  if(!match)return null
  const before=source.slice(0,match.index),after=source.slice(match.index+match[0].length)
  if(/(?:[至到~—–\-+.约近半\d分/一二两三四五六七八九十百]|个|至少|最多|不足|超过|大概|不满|多于|少于)\s*$/.test(before)||
     /^\s*(?:左右|以上|以下|上下|至|到|[~—–\-半\d一二两三四五六七八九十])/.test(after))return null
  const half=match[1]==='半'
  if(half&&match[2])return null
  const amount=half?1:Number(match[1]),divisor=half?2:Number(match[2]||1)
  const numerator=amount*units[match[3]]
  const duration=numerator/divisor
  return Number.isSafeInteger(numerator)&&Number.isInteger(duration)&&duration>0&&duration<60000?duration:null
 }
 const count=()=>session.r.steps.length
 const glyph=(paths)=>`<svg class="ico" viewBox="0 0 24 24" fill="none" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`
 const sun=glyph('<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19m0-14-1.5 1.5m-11 11L5 19"/>')
 const timerIcon=glyph('<circle cx="12" cy="14" r="8"/><path d="M10 2h4m-2 12 3-4m3-2 2-2"/>')
 const pauseIcon=glyph('<path d="M9 5v14m6-14v14" stroke-width="3"/>')
 let session=null, size=1, touch=null
 // A checklist belongs to this visit, never to the saved recipe. Track the
 // occurrence too, since a recipe may list the same amount twice.
 let prepared=null
 function ingredientKeys(r){
  const counts=new Map()
  return r.ingredients.map(({name,amount})=>{
   const pair=JSON.stringify([name,amount])
   const n=counts.get(pair)||0
   counts.set(pair,n+1)
   return pair+':'+n
  })
 }
 function rememberIngredients(r,ready){
  prepared={id:r.id,keys:new Set(ingredientKeys(r).filter((_,i)=>ready.has(i)))}
 }
 function clearIngredients(){prepared=null}
 function restoreIngredients(r){
  if(!prepared||prepared.id!==r.id){clearIngredients();return}
  const keys=ingredientKeys(r)
  const ready=new Set()
  panel.querySelectorAll('.detail .ingredients input').forEach((el,i)=>{
   el.checked=prepared.keys.has(keys[i])
   if(el.checked)ready.add(keys[i])
  })
  prepared.keys=ready
 }
 function detailChecks(){
  const ready=new Set()
  panel.querySelectorAll('.detail .ingredients input').forEach((el,i)=>{if(el.checked)ready.add(i)})
  return ready
 }
 function message(text){
  if(!active())return
  const box=find('.ck-message')
  box.textContent=text;box.hidden=false
  clearTimeout(session.hideMessage)
  session.hideMessage=setTimeout(()=>box.hidden=true,3600)
 }
 function setAwakeState(state){
  const el=find('[data-cook=awake]')
  if(!el)return
  const text={on:'常亮中',off:'常亮关',pending:'常亮…',blocked:'常亮受限'}[state]
  el.innerHTML=sun+'<span>'+text+'</span>'
  el.dataset.state=state
  el.setAttribute('aria-pressed',String(state==='on'))
  el.title=state==='blocked'?'当前环境未启用常亮，点按重试':'屏幕常亮'
 }
 function stopAwake(s){
  s.attempt++
  if(s.native){
   try{Offline.keepAwake(false)}catch{}
   s.native=false
  }
  const prior=s.lock
  s.lock=null
  if(prior)prior.release().catch(()=>{})
 }
 async function wake(on,user=false){
  const s=session
  if(!s)return
  s.wanted=on
  if(!on){stopAwake(s);setAwakeState('off');return}
  if(s.native||s.lock||s.complete)return
  const attempt=++s.attempt
  const same=()=>session===s&&s.attempt===attempt
  setAwakeState('pending')
  try{
   if(typeof Offline!=='undefined'&&Offline.keepAwake?.(true)===true){
    s.native=true
    setAwakeState('on')
    return
   }
  }catch{}
  try{
   if(!navigator.wakeLock?.request)throw Error()
   const lock=await navigator.wakeLock.request('screen')
   if(!same()){await lock.release();return}
   s.lock=lock
   setAwakeState('on')
   lock.addEventListener('release',()=>{
    if(!same()||s.lock!==lock)return
    s.lock=null
    setAwakeState('blocked')
   })
  }catch{
   if(!same())return
   setAwakeState('blocked')
   if(user)message('当前环境无法开启常亮。可在设备设置中延长自动锁屏时间。')
  }
 }
 function applySize(){
  const el=find('[data-cook=size]')
  panel.dataset.cookSize=size
  el.innerHTML='<b>A<span>A</span></b>'+sizes[size]
  el.setAttribute('aria-label','当前'+sizes[size]+'，切换为'+sizes[(size+1)%sizes.length])
 }
 function open(r){
  if(!r?.steps?.length)return
  dispose()
  current=r
  const ready=detailChecks()
  rememberIngredients(r,ready)
  session={r,index:0,ready,timers:new Map(),alarms:[],view:'step',complete:false,wanted:true,attempt:0,scroll:0,sound:true,audio:null}
  show('cook',r.title,`
   <div class="ck-message" role="status" hidden></div>
   <div class="ck-alert" role="alert" hidden></div>
   <div class="ck-main"></div>
   <div class="ck-foot"></div>`,'cook-screen')
  const title=find('#modal-title')
  title.innerHTML=`<span>做饭模式 · ${r.servings} 人份</span><b>${esc(r.title)}</b>`
  title.title=r.title
  title.insertAdjacentHTML('beforebegin',`<img class="ck-photo" src="${esc(r.cover||'/images/pot.svg')}" alt="">`)
  title.insertAdjacentHTML('afterend',action('size','','','ck-size','title="切换字号"')+action('awake','','','ck-awake'))
  const close=find('[data-action=close]')
  close.title='返回';close.setAttribute('aria-label','返回')
  applySize()
  step(0)
  wake(true)
 }
 function view(name,body,foot,scroll=0){
  if(session.view==='step'&&name!=='step')session.scroll=find('.ck-scroll')?.scrollTop||0
  session.view=name
  panel.dataset.cookView=name
  find('.ck-main').innerHTML=body
  find('.ck-foot').innerHTML=foot
  find('.ck-scroll').scrollTop=scroll
  find('.ck-heading')?.focus({preventScroll:true})
  touch=null
 }
 function ingredientCount(){
  return `${session.ready.size}/${session.r.ingredients.length}`
 }
 function step(i,restore=false){
  const s=session
  if(!s||i<0||i>=count())return
  s.index=i
  const part=s.r.steps[i]
  const last=i===count()-1
  const notes=part.note?`<div class="note">${ic('lightbulb')}<span>${esc(part.note)}</span></div>`:''
  view('step',`<div class="ck-progress">
   <div><h3 class="ck-heading" tabindex="-1">第 ${i+1} 步 <small>/ ${count()}</small></h3>
   ${!i&&!last?'<span class="ck-hint">左右滑动翻步</span>':''}
   ${action('jump','全部步骤','list-ordered')}</div>
   <progress max="${count()}" value="${i+1}" aria-label="当前步骤"></progress>
   </div>
   <div class="ck-scroll ck-recipe" tabindex="0" aria-label="步骤做法与注解">
    <p class="ck-instruction">${esc(part.text)}</p>
    ${notes}${Tips.detail(part)}${ReaderUI.notes(part,i,true)}
   </div>`,
   `<div class="ck-tools">
    <button type="button" data-cook="items">${ic('salad')}食材 <small>${ingredientCount()}</small></button>
    <button type="button" data-cook="timer">${timerIcon}<span>倒计时</span></button>
   </div>
   <div class="ck-arrows">${action('prev','上一步','chevron-left','btn',i===0?'disabled':'')}
   <button type="button" data-cook="next" class="btn primary">${last?'完成做饭':'下一步'}${ic(last?'check':'chevron-right')}</button></div>`,restore?s.scroll:0)
  paintTimes()
 }
 function heading(name,icon){
  return `<h3 class="ck-heading" tabindex="-1">${ic(icon)}${esc(name)}</h3>`
 }
 const backButton=()=>action('return','返回做法','arrow-left','btn ck-return')
 function jump(){
  view('jump',`<div class="ck-scroll ck-directory">${heading('全部步骤','list-ordered')}
   ${session.r.steps.map((part,i)=>`<button type="button" data-cook="go" data-index="${i}" ${i===session.index?'aria-current="step"':''}>
    <b>${i+1}</b><span class="ck-snippet">${esc(part.text)}</span><small data-clock="${i}"></small>${ic('chevron-right')}</button>`).join('')}</div>`,backButton())
  paintTimes()
  find('[aria-current=step]')?.scrollIntoView({block:'nearest'})
 }
 function items(){
  const s=session
  view('items',`<div class="ck-scroll ck-items">${heading('食材清单 · '+s.r.servings+' 人份','salad')}
   <div class="ingredients">${s.r.ingredients.map((item,i)=>`
    <label><input type="checkbox" data-ingredient="${i}" ${s.ready.has(i)?'checked':''}><span>${esc(item.name)}</span><b>${esc(item.amount)}</b></label>`).join('')}</div></div>`,
   `<div class="ck-items-foot"><b id="ck-count" aria-live="polite">已备好 ${ingredientCount()}</b>${backButton()}</div>`)
 }
 function timer(){
  const i=session.index
  if(!session.timers.has(i)){
   const suggestion=suggestedDuration(session.r.steps[i].text)
   const duration=suggestion===0?180:suggestion
   session.timers.set(i,{duration,left:duration,end:0,mode:'idle',suggestion})
  }
  const t=session.timers.get(i)
  const idle=t.mode==='idle',running=t.mode==='run',finished=t.mode==='done'
  const label=running?'暂停':finished?'重新开始':idle?'开始计时':'继续计时'
  view('timer',`<div class="ck-scroll ck-timer">${heading('第 '+(i+1)+' 步 · 倒计时','clock')}
   <p class="ck-caption">${esc(session.r.steps[i].text)}</p>
   ${idle?`<div class="ck-duration">
    <label><input type="number" id="ck-min" min="0" max="999" value="${t.duration===null?'':Math.floor(t.duration/60)}" inputmode="numeric" aria-label="分钟">分</label>
    <label><input type="number" id="ck-sec" min="0" max="59" value="${t.duration===null?'':pad(t.duration%60)}" inputmode="numeric" aria-label="秒">秒</label>
    </div><div class="ck-presets">${[1,3,5,10].map(n=>action('preset',n+' 分钟','','','data-min="'+n+'"')).join('')}</div>`:
    `<div class="ck-time" role="timer">${clock(seconds(t))}</div><p class="ck-time-status">${running?'计时中':finished?'时间到':'已暂停'} · 共 ${clock(t.duration)}</p>`}
   ${idle&&t.duration===null?'<p class="ck-manual">这一步的计时时长不明确，请手动设置。</p>':''}
   <div class="ck-time-actions">${action('reset','重置','rotate-cw','btn',idle?'disabled':'')}
   <button type="button" data-cook="start" class="btn primary">${running?pauseIcon:ic('play')}${label}</button></div>
   <label class="checkbox ck-sound"><input type="checkbox" id="ck-sound" ${session.sound?'checked':''}>计时结束时播放提示音</label>
   <p class="ck-fine">${idle&&t.suggestion&&t.duration===t.suggestion?'已按步骤中的时长预填，可自行调整。<br>':''}切换步骤后会继续计时。请保持做饭模式在前台，锁屏或切到后台可能错过提醒。</p>
   <div class="ck-time-list">${[...session.timers].filter(([n,v])=>n!==i&&['run','paused'].includes(v.mode)).map(([n])=>`<button type="button" data-cook="go" data-index="${n}">第 ${n+1} 步 <span data-clock="${n}"></span>${ic('chevron-right')}</button>`).join('')}</div>
   </div>`,backButton())
  paintTimes()
 }
 function toggleTimer(){
  const i=session.index,t=session.timers.get(i)
  if(t.mode==='run'){
   t.left=seconds(t);t.end=0;t.mode=t.left?'paused':'done'
   if(!t.left)alarm(i)
  }else{
   if(t.mode==='idle'){
    const min=find('#ck-min'),sec=find('#ck-sec')
    for(const el of [min,sec]){
     if(el.validity.badInput||!el.validity.valid||!/^\d*$/.test(el.value)){
      el.focus();message('请输入 0 至 999 分钟、0 至 59 秒的整数。');return
     }
    }
    const duration=Number(min.value)*60+Number(sec.value)
    if(!duration){message('请设置至少 1 秒。');return}
    const msg=find('.ck-message')
    msg.hidden=true
    t.duration=duration
   }
   if(t.mode!=='paused')t.left=t.duration
   t.mode='run';t.end=Date.now()+t.left*1000
   enableSound()
   dismiss(i)
  }
  interval()
  timer()
 }
 function enableSound(){
  const s=session
  if(!s.sound)return
  const failed=()=>{
   if(s!==session)return
   s.sound=false
   if(find('#ck-sound'))find('#ck-sound').checked=false
   message('此设备暂时不能播放提示音，请留意屏幕提醒。')
  }
  try{
   if(!s.audio)s.audio=new AudioContext()
   if(s.audio.state!=='running')s.audio.resume().catch(failed)
  }catch{failed()}
 }
 function signal(){
  const ctx=session?.audio
  if(!session?.sound||ctx?.state!=='running')return
  // If several steps expire during one chime, list all of them without
  // stacking identical sounds. Older unacknowledged alerts never mute a new chime.
  if(ctx.currentTime<session.chimingUntil)return
  session.chimingUntil=ctx.currentTime+.8
  // Three short identical pulses. Device mute and volume are left untouched.
  for(const delay of [0,.29,.58]){
   const beep=ctx.createOscillator(),gain=ctx.createGain(),at=ctx.currentTime+delay
   beep.frequency.value=870
   gain.gain.setValueAtTime(0,at)
   gain.gain.linearRampToValueAtTime(.13,at+.014)
   gain.gain.linearRampToValueAtTime(0,at+.20)
   beep.connect(gain).connect(ctx.destination)
   beep.start(at);beep.stop(at+.215)
  }
 }
 function stopSound(s){
  if(s.audio){s.audio.close().catch(()=>{});s.audio=null}
  s.chimingUntil=0
 }
 function alarm(i){
  try{signal()}catch{}
  session.alarms.push(i)
  showAlarm()
 }
 function dismiss(i){
  session.alarms=session.alarms.filter(n=>n!==i)
  showAlarm()
 }
 function showAlarm(){
  const target=find('.ck-alert'),queue=session.alarms
  target.hidden=!queue.length
  const pending=queue.map(n=>n+1).join('、')
  target.innerHTML=queue.length?`${timerIcon}<b>第 ${pending} 步计时结束</b>${action('dismiss',queue.length>1?'确认第 '+(queue[0]+1)+' 步':'知道了')}`:''
 }
 function paintTimes(){
  const i=session.index,here=session.timers.get(i)
  const button=find('[data-cook=timer]')
  if(button){
   const other=[...session.timers.values()].filter(t=>t.end&&t!==here).length
   const label=here?.mode==='done'?'时间到':here?.mode==='paused'?'已暂停 '+clock(here.left):here?.end?clock(seconds(here)):other?'倒计时 · '+other+' 个运行中':'倒计时'
   const span=button.querySelector('span')
   if(span.textContent!==label)span.textContent=label
   button.classList.toggle('ck-ticking',!!here?.end||!!other)
  }
  const digits=find('.ck-time')
  if(digits&&digits.textContent!==clock(seconds(here)))digits.textContent=clock(seconds(here))
  panel.querySelectorAll('[data-clock]').forEach(el=>{
   const t=session.timers.get(+el.dataset.clock)
   if(t&&t.mode!=='idle')el.textContent=t.mode==='done'?'时间到':(t.mode==='paused'?'暂停 ':'')+clock(seconds(t))
  })
 }
 function interval(){
  const s=session
  const running=[...s.timers.values()].some(t=>t.end)
  if(running&&!s.ticker)s.ticker=setInterval(tick,300)
  if(!running&&s.ticker){clearInterval(s.ticker);s.ticker=0}
 }
 function tick(){
  if(!active()||session.complete)return
  let rebuild=false
  for(const [i,t] of session.timers){
   if(t.end&&Date.now()>=t.end){
    t.end=0;t.left=0;t.mode='done'
    alarm(i)
    if(session.view==='timer'&&i===session.index)rebuild=true
   }
  }
  if(rebuild)timer()
  else paintTimes()
  interval()
 }
 async function canStop(verb){
  if(![...session.timers.values()].some(t=>t.end||t.mode==='paused'))return true
  const s=session
  s.stopping=true
  try{return await ask(verb+'做饭模式？','这会清除所有运行中和已暂停的倒计时。','停止计时并'+verb)}
  finally{s.stopping=false}
 }
 async function complete(){
  const s=session
  if(!await canStop('结束')||s!==session)return
  stopAwake(s)
  clearInterval(s.ticker)
  s.timers.clear();s.alarms=[];showAlarm()
  s.complete=true
  stopSound(s)
  view('complete',`<div class="ck-scroll ck-complete">
    <div class="ck-plated"><img src="${esc(s.r.cover||'/images/pot.svg')}" alt=""><span>${ic('check')}</span></div>
    <h3 class="ck-heading" tabindex="-1">开饭啦！</h3>
    <p>${esc(s.r.title)}</p>
    <small>已完成全部 ${count()} 步</small>
    <p class="ck-fine">${phoneView?(info?.offline||!Phone.canChange()?'回到菜谱详情，可以查看步骤和批注。':'回到菜谱详情，可以给步骤添加批注。'):info?.offline?'离线时可以查看菜谱，重新连接电脑后再记录心得。':'火候、调味和下次想改的地方，都可以记下来。'}</p>
   </div>`,
   `<div class="ck-finish">${action('exit','返回菜谱','','btn')}${info?.offline||phoneView?'':action('record','记录心得','notebook-pen','btn primary')}</div>`)
 }
 function dispose(){
  if(!session)return
  const s=session
  session=null;touch=null
  if(s.stopping&&confirmBox.open)confirmBox.close('no')
  clearInterval(s.ticker);clearTimeout(s.hideMessage)
  stopSound(s)
  stopAwake(s)
  delete panel.dataset.cookSize;delete panel.dataset.cookView
 }
 async function back(){
  const s=session
  if(!s||confirmBox.open)return
  if(!['step','complete'].includes(s.view)){step(s.index,true);return}
  if(!await canStop('退出')||s!==session)return
  dispose()
  detail(current)
 }
 async function run(b){
  const cmd=b.dataset.cook,s=session
  if(cmd==='prev')step(s.index-1)
  if(cmd==='next'){if(s.index===count()-1)await complete();else step(s.index+1)}
  if(cmd==='jump')jump()
  if(cmd==='go')step(Number(b.dataset.index))
  if(cmd==='items')items()
  if(cmd==='timer')timer()
  if(cmd==='start')toggleTimer()
  if(cmd==='preset'){find('#ck-min').value=b.dataset.min;find('#ck-sec').value='00'}
  if(cmd==='reset'){
   const t=s.timers.get(s.index)
   t.left=t.duration;t.end=0;t.mode='idle'
   dismiss(s.index);interval();timer()
  }
  if(cmd==='dismiss')dismiss(s.alarms[0])
  if(cmd==='size'){size=(size+1)%sizes.length;applySize()}
  if(cmd==='awake')await wake(!s.native&&!s.lock,true)
  if(cmd==='return'||cmd==='exit')await back()
  if(cmd==='record'){
   if(info?.offline){message('连接电脑后即可记录心得。');return}
   dispose()
   try{await Records.create(current)}catch(e){detail(current);problem(e.message)}
  }
 }
 panel.addEventListener('click',e=>{
  const b=e.target.closest('[data-cook]')
  if(!b||!active()||b.disabled||confirmBox.open)return
  run(b).catch(err=>message(err.message))
 })
 panel.addEventListener('change',e=>{
  if(screen==='detail'&&current&&e.target.matches('.detail .ingredients input')){
   rememberIngredients(current,detailChecks())
   return
  }
  if(active()&&e.target.id==='ck-sound'){
   session.sound=e.target.checked
   if(session.sound)enableSound();else stopSound(session)
   return
  }
  if(!active()||!e.target.matches('[data-ingredient]'))return
  const i=Number(e.target.dataset.ingredient)
  if(e.target.checked)session.ready.add(i);else session.ready.delete(i)
  rememberIngredients(session.r,session.ready)
  find('#ck-count').textContent='已备好 '+ingredientCount()
 })
 panel.addEventListener('keydown',e=>{
  if(!active()||confirmBox.open||e.altKey||e.ctrlKey||e.metaKey)return
  if(session.view==='timer'&&e.key==='Enter'&&e.target.tagName==='INPUT'){e.preventDefault();toggleTimer()}
  if(session.view!=='step')return
  if(e.key==='ArrowLeft'||e.key==='ArrowRight'){
   e.preventDefault();step(session.index+(e.key==='ArrowLeft'?-1:1))
  }
 })
 panel.addEventListener('touchstart',e=>{
  touch=null
  if(!active()||session.view!=='step'||e.touches.length!==1||!e.target.closest('.ck-recipe'))return
  const point=e.touches[0]
  touch={x:point.clientX,y:point.clientY,id:point.identifier}
 },{passive:true})
 panel.addEventListener('touchcancel',()=>{touch=null},{passive:true})
 panel.addEventListener('touchend',e=>{
  const start=touch,point=e.changedTouches[0]
  touch=null
  if(!start||!active()||session.view!=='step'||point?.identifier!==start.id)return
  const dx=point.clientX-start.x,dy=point.clientY-start.y
  if(Math.abs(dx)>55&&Math.abs(dx)>Math.abs(dy)*1.6&&!window.getSelection()?.toString())step(session.index+(dx<0?1:-1))
 },{passive:true})
 function resume(){
  if(!active()||document.hidden||session.complete)return
  tick()
  if(session.wanted)wake(true)
 }
 document.addEventListener('visibilitychange',resume)
 window.addEventListener('pageshow',resume)
 window.addEventListener('pagehide',()=>{if(session)stopAwake(session)})
 return {open,back,dispose,restoreIngredients,clearIngredients}
})()
