'use strict'
;(()=>{
 let started=false
 // Native transport uses the Wi-Fi Network assigned to the job. Never follow redirects.
 async function request(path,token,payload){
  const headers=token?{Authorization:'Bearer '+token}:{'X-Makabaka-Probe':'1'}
  const body=payload?JSON.stringify(payload):undefined
  if(payload){
   const bytes=new TextEncoder().encode(body)
   headers['Content-Type']='application/json'
   headers['X-Library-Id']=payload.libraryId
   headers['X-Makabaka-Bytes']=String(bytes.length)
   // WebResourceRequest omits the request body. Expose only this active, validated snapshot.
   window.makabakaSyncChunk=offset=>{
    if(!Number.isSafeInteger(offset)||offset<0||offset>=bytes.length)return ''
    const end=Math.min(offset+49152,bytes.length)
    let text=''
    for(let i=offset;i<end;i+=4096)text+=String.fromCharCode(...bytes.subarray(i,Math.min(i+4096,end)))
    return btoa(text)
   }
  }
  const controller=new AbortController()
  const timeout=setTimeout(()=>controller.abort(),path==='status'?8000:95000)
  try{
   const res=await fetch('/api/'+path,{method:payload?'POST':'GET',headers,body,credentials:'omit',cache:'no-store',redirect:'error',signal:controller.signal})
   let value
   try{value=await res.json()}catch{throw Object.assign(Error('无法确认电脑响应'),{status:res.status,connection:res.ok})}
   if(!res.ok)throw Object.assign(Error('同步未完成'),{status:res.status,code:value?.code})
   return value
  }catch(e){
   if(e.status)throw e
   throw Object.assign(Error('电脑未连接'),{connection:true})
  }finally{clearTimeout(timeout);delete window.makabakaSyncChunk}
 }
 window.addEventListener('message',async event=>{
  if(started||window!==window.top||event.data!=='makabaka:background-port'||event.ports.length!==1)return
  started=true
  const port=event.ports[0]
  let status='error'
  try{
   const {backgroundExchange}=await import('/sync-engine.mjs')
   if(Modes.virtual)status=Modes.cloud&&!Modes.setup?await backgroundExchange(Modes.request,()=>Modes.active()?'cloud':''):'unpaired'
   else status=await backgroundExchange(request,()=>localStorage.getItem('mkbk-pair'))
  }finally{port.postMessage(JSON.stringify({type:'bgResult',status}))}
 })
})()
