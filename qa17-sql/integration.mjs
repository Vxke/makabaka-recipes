// Verify the real app/web/cloud.mjs serialization using a local-only adapter to the in-memory RPC.
import { invite, connect, readInvite, rpc } from '../app/web/cloud.mjs'
import { createFixture } from './fixture.mjs'
import { loadCatalog, recipeFields, randomUUID, editCatalog } from '../app/web/catalog.mjs'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const f=await createFixture()
const url='https://abcdefghijklmnopqrst.supabase.co'
const key='sb_publishable_for_test_only_no_real_project'
const owner={url,key,secret:f.admin_token,reader:f.reader_token}
const native=globalThis.fetch
let count=0
globalThis.fetch=async (route,options)=>{
  assert.equal(route,url+'/rest/v1/rpc/mkbk_sync')
  assert.equal(options.headers.apikey,key)
  assert.equal(options.method,'POST')
  assert.equal(options.redirect,'error')
  const {p_token,p_action,p_payload}=JSON.parse(options.body)
  assert.ok(p_token===f.admin_token||p_token===f.reader_token)
  if(p_token===f.reader_token&&p_payload!==null){
    assert.equal(p_action,'sync')
    assert.equal(p_payload.mobileChanges,true)
    assert.deepEqual(p_payload.purgeIds,[])
    assert.ok(!Object.hasOwn(p_payload.catalog,'promptSettings'))
    assert.ok(p_payload.catalog.recipes.every(r=>!r.favorite&&!r.sourceUrl&&!r.records.length))
  }
  count++
  return Response.json(await f.rpc(p_action,p_token,p_payload))
}
try{
  const admin=await connect(owner,()=>[],()=>true)
  const offered=await invite(admin)
  assert.ok(!offered.includes(f.admin_token))
  const viewer=await connect(readInvite(offered),()=>assert.fail(),()=>assert.fail())
  assert.equal(viewer.libraryId,admin.libraryId)
  const initial=await rpc(admin,'recipes')
  assert.deepEqual(initial.recipes,[])
  const fresh=loadCatalog(initial)
  const raw=JSON.parse(await readFile(new URL('../app/examples.json',import.meta.url),'utf8'))[0]
  const now=new Date().toISOString()
  fresh.recipes.push({...recipeFields(raw,fresh),id:randomUUID(),createdAt:now,updatedAt:now,version:1,records:[]})
  const body={catalog:fresh,libraryId:fresh.libraryId,revision:initial.revision,attempt:randomUUID()}
  const sent=await rpc(admin,'sync',body)
  const received=await rpc(viewer,'recipes')
  assert.equal(received.revision,sent.revision)
  assert.equal(received.recipes[0].title,raw.title)
  assert.equal(received.syncHistory.length,2)
  const before=count
  await assert.rejects(rpc(viewer,'sync',body),{status:403})
  assert.equal(count,before)
  await assert.rejects(rpc(admin,'sync',body),{status:409})
  assert.equal(received.mobileChanges,true)
  const move=editCatalog(loadCatalog(received),{action:'assign',ids:[received.recipes[0].id],categoryIds:['quick']})
  const recipe=move.recipes[0],step=recipe.steps[0]
  const {promptSettings,...catalog}=editCatalog(move,{action:'addStepNote',recipeId:recipe.id,
    version:recipe.version,stepIndex:0,stepId:step.rowId||'',stepText:step.text,text:'少放一勺糖 🍳'})
  const upload={mobileChanges:true,catalog,libraryId:received.libraryId,revision:received.revision,attempt:randomUUID()}
  const saved=await rpc(viewer,'sync',upload)
  assert.equal(saved.mobileChanges,true)
  assert.equal(saved.revision,upload.attempt)
  assert.deepEqual(saved.recipes[0].categoryIds,['quick'])
  assert.equal(saved.recipes[0].steps[0].notes.at(-1).text,'少放一勺糖 🍳')
  assert.equal((await rpc(admin,'recipes')).recipes[0].favorite,raw.favorite)
  await assert.rejects(rpc(viewer,'sync',upload),{status:409})
  await f.ownerScript('rotate-reader.sql')
  await assert.rejects(rpc(viewer,'status'),{status:401})
  assert.equal((await rpc(admin,'status')).revision,saved.revision)
  console.log('PASS 网页初始化与发布、手机连接、分类和批注往返、私有字段隔离、冲突与撤回连接。')
}finally{
  globalThis.fetch=native
  await f.close()
}
