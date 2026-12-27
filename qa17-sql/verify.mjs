// Uses only PGlite's volatile memory:// filesystem. No Supabase project or API key is needed.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { openLibrary } from '../app/library.mjs'
import { editCatalog, loadCatalog } from '../app/web/catalog.mjs'
import { createFixture } from './fixture.mjs'

const source = JSON.parse(await readFile(new URL('../app/examples.json', import.meta.url), 'utf8'))
const sample = openLibrary(source, true)
const fixture = await createFixture()
const {db,admin_token: admin, reader_token: reader, rpc, ownerScript} = fixture
const post = (catalog,revision='',attempt=randomUUID(),purgeIds=[]) => ({catalog, libraryId:catalog.libraryId,revision,attempt,purgeIds})
const ok = text => console.log('PASS',text)
const read = () => rpc('recipes',admin)
const current = () => rpc('status',admin)
const status = async (action,token,body,code) => {
  const answer = await rpc(action,token,body)
  assert.equal(answer.status,code)
  assert.deepEqual(Object.keys(answer).sort(),['error','status'])
}
try {
  for (const token of [admin,reader]) assert.ok(/^[0-9a-f]{64}$/.test(token))
  assert.ok(admin!==reader)
  const schema = await db.query("select has_schema_privilege('anon','mkbk_private','usage') sch,has_table_privilege('anon','mkbk_private.cookbook','select') tbl,has_function_privilege('anon','public.mkbk_sync(text,text,jsonb)','execute') rpc,has_function_privilege('authenticated','public.mkbk_sync(text,text,jsonb)','execute') other")
  assert.deepEqual(schema.rows[0],{sch:false,tbl:false,rpc:true,other:false})
  const start = await current()
  assert.equal(start.role,'admin')
  assert.equal(start.empty,true)
  assert.equal(start.revision,'')
  assert.equal(start.syncHead,'')
  assert.match(start.syncTarget,/^[0-9a-f]{64}$/)
  assert.ok(start.syncTarget!==admin && start.syncTarget!==reader)
  assert.equal((await rpc('status',reader)).role,'reader')
  for (const bad of ['',null,'x','0'.repeat(64)]) {
    await status('status',bad,null,401)
    await status('sync',bad,post(sample),401)
  }
  await status('recipes',reader,null,409)
  await status('init',reader,post(sample),403)
  await status('sync',admin,post(sample),409)
  ok('仅 anon 可执行公开 RPC。私有表未开放，未初始化时拒绝读库、越权写入及匿名访问。')

  const first = sample.recipes[0]
  const others = sample.recipes.slice(1)
  first.favorite=true
  first.sourceUrl='https://example.org/SECRET_ADMIN'
  first.ingredients[0].rowId='ingredient_n1'
  Object.assign(first.steps[0],{rowId:'step_1',notes:[{title:'火候',text:'开始用大火',rowId:'n1',source:'video'},
    {tipId:sample.tips[0].id,rowId:'n2'}]})
  const book = editCatalog(sample,{action:'saveRecord',recipeId:first.id,step:1,rating:4,date:'2026-01-01',
      photo:'data:image/jpeg;base64,/9j/2Q==',note:'SECRET_ADMIN_记录'})
  book.promptSettings.templates[0].body='SECRET_ADMIN_模板'
  const archived=editCatalog(book,{action:'deleteRecipes',ids:[others[0].id]})
  archived.trash[0].recipe.title='SECRET_ADMIN_已删除'
  const init=post(archived)
  const created=await rpc('init',admin,init)
  assert.equal(created.revision,init.attempt)
  assert.deepEqual(created.syncHistory,[init.attempt])
  assert.equal(created.syncTarget,start.syncTarget)
  assert.deepEqual(loadCatalog(created),loadCatalog(archived))
  const pub=await rpc('recipes',reader)
  assert.equal(pub.role,'reader')
  assert.equal(pub.libraryId,book.libraryId)
  assert.equal(pub.recipes.length,archived.recipes.length)
  assert.deepEqual(pub.recipes[0].steps,first.steps)
  assert.deepEqual(pub.recipes[0].ingredients,first.ingredients)
  assert.deepEqual(pub.categories,archived.categories)
  assert.deepEqual(pub.tips,archived.tips)
  assert.ok(!pub.promptSettings&&!pub.trash.length && !JSON.stringify(pub).includes('SECRET_ADMIN'))
  assert.ok(pub.recipes.every(r=>!r.favorite&&!r.records.length&&!r.sourceUrl))
  assert.equal(loadCatalog(pub).recipes.length,archived.recipes.length)
  await status('init',admin,init,409)
  await status('sync',reader,{...post(archived,init.attempt),role:'admin'},403)
  await status('export',reader,null,400)
  ok('示例库真实往返，管理员数据完整，阅读端的步骤批注、分类和行编号保留，所有私人字段均未下发。')

  const rerun=await ownerScript('init.sql')
  assert.ok(rerun.admin_token===null&&rerun.reader_token===null)
  assert.equal((await read()).revision,init.attempt)
  for(const delta of [{role:'reader'},{personal:{}},{recipes:[]},{recipes:null},{schema:1},
     {promptSettings:null},{trash:[{}]},{categories:null},{recipes:[first,first]},
     {recipes:[{...first,steps:null}]}]){
    await status('sync',admin,post({...archived,...delta},init.attempt),400)
  }
  await status('sync',admin,post({...archived,libraryId:randomUUID()},init.attempt),409)
  await status('sync',admin,post(archived,init.attempt,init.attempt),409)
  await status('sync',admin,post(archived,init.attempt,'bad'),400)
  assert.deepEqual(await read(),created)
  ok('重跑 init.sql 不会重置授权或数据，拒绝覆盖已有库、错库、空提交、重复编号、伪造个人备份及回放。')

  const client1=structuredClone(archived)
  const client2=structuredClone(archived)
  client1.recipes[0].title='甲端的新标题'
  client2.recipes[0].title='乙端的新标题'
  const [ack,dup]=await Promise.all([rpc('sync',admin,post(client1,init.attempt)),rpc('sync',admin,post(client2,init.attempt))])
  assert.equal(dup.status,409)
  assert.equal(ack.recipes[0].version,archived.recipes[0].version+1)
  assert.ok(ack.syncHistory.includes(init.attempt))
  assert.equal((await read()).recipes[0].title,'甲端的新标题')
  assert.equal((await current()).syncHead,ack.revision)
  const stored=await db.query('select previous_book, octet_length(admin_hash) a, octet_length(reader_hash) r from mkbk_private.cookbook')
  assert.deepEqual(stored.rows[0],{previous_book:archived,a:32,r:32})
  ok('同一基线的两个提交仅首个通过。保留前一份完整快照，凭据仅存摘要。')

  const temp=loadCatalog(ack)
  temp.trash=[]
  const retained=await rpc('sync',admin,post(temp,ack.revision))
  assert.equal(retained.trash.length,1)
  const removed=await rpc('sync',admin,post(temp,retained.revision,randomUUID(),[archived.trash[0].id]))
  assert.equal(removed.trash.length,0)
  const broken=structuredClone(temp)
  broken.recipes[0].steps[0].notes=[{tipId:'missing'}]
  await status('sync',admin,post(broken,removed.revision),400)
  const history=Array.from({length:512},()=>randomUUID())
  await db.query('update mkbk_private.cookbook set history = $1::uuid[]',['{'+history.join(',')+'}'])
  const capped=await rpc('sync',admin,post(temp,history[0]))
  assert.equal(capped.syncHistory.length,512)
  assert.equal(capped.syncHistory.at(-1),history[510])
  assert.equal(capped.syncHistory[0],capped.revision)
  ok('合并时版本号递增，回收站仅接受明确清理操作，拒绝失效引用，最多保留 512 个版本号。')

  const rotated=await ownerScript('rotate-reader.sql')
  await status('recipes',reader,null,401)
  assert.equal((await rpc('status',rotated.reader_token)).role,'reader')
  assert.equal((await current()).role,'admin')
  const replacement=await ownerScript('rotate-admin.sql')
  await status('recipes',admin,null,401)
  await status('sync',admin,post(client1,ack.revision),401)
  assert.equal((await rpc('status',replacement.admin_token)).role,'admin')
  assert.equal((await rpc('recipes',rotated.reader_token)).revision,capped.revision)
  ok('管理员与普通用户凭据可以分别重置，原授权立即失效，菜谱本和另一身份的授权均不受影响。')

  // Simulate the pre-1.8 record in this disposable in-memory fixture.
  await db.exec('update mkbk_private.cookbook set mobile_hash=null')
  const upgraded=await ownerScript('init.sql')
  assert.equal(upgraded.admin_token,null)
  assert.match(upgraded.reader_token,/^[a-f0-9]{64}$/)
  assert.notEqual(upgraded.reader_token,rotated.reader_token)
  assert.equal((await rpc('status',rotated.reader_token)).mobileChanges,false)
  const phone=upgraded.reader_token
  const oldFull=await rpc('recipes',replacement.admin_token)
  const mobileView=await rpc('recipes',phone)
  assert.equal(mobileView.mobileChanges,true)
  assert.equal(mobileView.revision,capped.revision)
  assert.equal((await ownerScript('init.sql')).reader_token,null)
  const mobilePost=snapshot=>{
    const {promptSettings,...catalog}=loadCatalog(snapshot)
    return {...post(catalog,snapshot.revision),mobileChanges:true}
  }
  const change=mobilePost(mobileView)
  const dish=change.catalog.recipes[0]
  dish.categoryIds=['quick','home']
  dish.category='快手菜'
  dish.version=2345
  dish.updatedAt='2000-01-01'
  dish.steps[0].note=''
  dish.steps[0].notes.pop()
  dish.steps[0].notes.push({rowId:randomUUID(),title:'',text:'留一点酱汁 🍳',source:'personal'})
  await status('sync',rotated.reader_token,change,403)
  await status('sync',replacement.admin_token,change,403)
  await status('sync',phone,{...change,purgeIds:['deleted']},403)
  await status('sync',phone,{...change,mobileChanges:false},403)
  await status('sync',phone,{...change,personal:{}},403)
  const invalid=[
    c=>c.recipes.pop(), c=>c.recipes.reverse(), c=>c.trash.push(archived.trash[0]),
    c=>c.categories[0].name='新分类', c=>c.tips.pop(), c=>c.promptSettings=oldFull.promptSettings,
    (_,r)=>r.title='新标题', (_,r)=>r.cover='', (_,r)=>r.records=[{}],
    (_,r)=>r.categoryIds=['quick','quick'], (_,r)=>r.categoryIds=['quick','bad'], (_,r)=>r.category='不存在',
    (_,r)=>r.steps.reverse(), (_,r)=>r.ingredients.pop(), (_,r,s)=>s.text='改动', (_,r,s)=>s.note='改动',
    (_,r,s)=>s.notes[0].text='改动', (_,r,s)=>s.notes[1].source='model', (_,r,s)=>s.notes[1].source='video',
    (_,r,s)=>s.notes[1].rowId='n1', (_,r,s)=>s.notes[1].text='🍳'.repeat(1001),
    (_,r,s)=>s.notes[1].text='　', (_,r,s)=>s.notes[1].title='太长'.repeat(41),
    (_,r,s)=>s.notes[1]={tipId:'garlic',rowId:'added'}, (_,r,s)=>s.notes[1].unknown=true,
  ]
  for(const mutate of invalid){
    const bad=structuredClone(change)
    const recipe=bad.catalog.recipes[0]
    mutate(bad.catalog,recipe,recipe.steps[0])
    await status('sync',phone,bad,403)
  }
  assert.deepEqual(await rpc('recipes',replacement.admin_token),oldFull)
  const result=await rpc('sync',phone,change)
  assert.equal(result.revision,change.attempt)
  assert.ok(result.mobileChanges&&!result.promptSettings&&!JSON.stringify(result).includes('SECRET_ADMIN'))
  assert.deepEqual(result.recipes[0].steps,dish.steps)
  await status('sync',phone,change,409)
  const latest=await rpc('recipes',replacement.admin_token)
  const expected={...oldFull.recipes[0],steps:dish.steps,categoryIds:dish.categoryIds,category:dish.category,
    updatedAt:latest.recipes[0].updatedAt,version:oldFull.recipes[0].version+1}
  assert.notEqual(expected.updatedAt,dish.updatedAt)
  assert.deepEqual(latest.recipes,[expected,...oldFull.recipes.slice(1)])
  assert.deepEqual(latest.promptSettings,oldFull.promptSettings)
  assert.deepEqual(latest.tips,oldFull.tips)
  const erase=mobilePost(result)
  erase.catalog.recipes[0].steps[0].notes.pop()
  erase.catalog.recipes[0].categoryIds=[]
  erase.catalog.recipes[0].category=''
  assert.equal((await rpc('sync',phone,erase)).recipes[0].steps[0].notes.length,1)
  const another=await ownerScript('rotate-reader.sql')
  await status('recipes',phone,null,401)
  await status('recipes',rotated.reader_token,null,401)
  assert.equal((await rpc('status',another.reader_token)).mobileChanges,true)
  ok('旧设备保持只读。新设备可移动分类、同步和删除批注。拒绝越权与重复写入，私有内容完整保留。')
} finally {await fixture.close()}
