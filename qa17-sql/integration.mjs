// Verify the real app/web/cloud.mjs serialization using a local-only adapter to the in-memory RPC.
import { invite, connect, readInvite, rpc } from '../app/web/cloud.mjs'
import { createFixture } from './fixture.mjs'
import { loadCatalog, recipeFields, randomUUID } from '../app/web/catalog.mjs'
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
  if(p_token===f.reader_token)assert.ok(p_payload===null)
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
  await f.ownerScript('rotate-reader.sql')
  await assert.rejects(rpc(viewer,'status'),{status:401})
  assert.equal((await rpc(admin,'status')).revision,sent.revision)
  console.log('PASS 管理员新建空白云端、生成订阅码、普通用户浏览、上传首道菜、拒绝写入、校验冲突与撤回授权。')
}finally{
  globalThis.fetch=native
  await f.close()
}
