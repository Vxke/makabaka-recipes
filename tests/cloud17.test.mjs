import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {credentials,readInvite,rpc} from '../app/web/cloud.mjs'
import {cloudCatalog} from '../app/web/sync-engine.mjs'
import {loadCatalog,editCatalog} from '../app/web/catalog.mjs'
const cfg={url:'https://abcdefghijklmnop1234.supabase.co',key:'sb_publishable_'+'z'.repeat(32),secret:'e'.repeat(64)}
test('云端凭据拒绝非托管地址、明文传输、管理密钥和错用的分享凭据',()=>{
 assert.equal(credentials(cfg).role,'admin')
 for(const url of [cfg.url.replace('https:','http:'),cfg.url+':8787',cfg.url+'.invalid',cfg.url+'?token=val','http://localhost:8080','https://user@'+cfg.url.slice(8)])
  assert.throws(()=>credentials({...cfg,url}))
 for(const key of ['service_role','sb_secret_'+'k'.repeat(20),''])assert.throws(()=>credentials({...cfg,key}))
 assert.throws(()=>credentials({...cfg,reader:cfg.secret}))
 assert.throws(()=>readInvite('MKBK17.something'))
})
test('传输前拒绝不同菜谱本、普通用户身份及包含私人记录的写入',async()=>{
 const body={catalog:{libraryId:'one'},libraryId:'one',revision:crypto.randomUUID(),attempt:crypto.randomUUID()}
 await assert.rejects(rpc({...cfg,role:'reader'},'sync',body),{status:403})
 await assert.rejects(rpc({...cfg,libraryId:'two'},'sync',body),{status:403})
 await assert.rejects(rpc({...cfg,libraryId:'one'},'sync',{...body,personal:{}}),{status:403})
})
test('设备离线超过 30 天后首次上传仍把原菜放入云端回收站',()=>{
 const remote=loadCatalog(JSON.parse(readFileSync(new URL('../app/examples.json',import.meta.url))),true)
 const id=remote.recipes[0].id
 const next=editCatalog(remote,{action:'deleteRecipes',ids:[id]})
 next.trash[0].deletedAt='2020-01-01T00:00:00.000Z'
 const offline=loadCatalog(next)
 assert.equal(offline.trash.length,0)
 const received=cloudCatalog(remote,offline)
 assert.equal(received.trash.length,1)
 assert.equal(received.trash[0].recipe.title,remote.recipes[0].title)
 assert.equal(received.recipes.length,remote.recipes.length-1)
 const again=cloudCatalog(received,received)
 assert.deepEqual(again,received)
})
test('没有原生 randomUUID 的 WebView 也能创建符合云端规则的提交编号',async()=>{
 const api=await import('../app/web/catalog.mjs')
 const original=Object.getOwnPropertyDescriptor(crypto,'randomUUID')
 Object.defineProperty(crypto,'randomUUID',{value:null,configurable:true})
 try{assert.match(api.randomUUID(),/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)}
 finally{if(original)Object.defineProperty(crypto,'randomUUID',original);else delete crypto.randomUUID}
})
