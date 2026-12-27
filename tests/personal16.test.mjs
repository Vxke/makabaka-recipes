import test from 'node:test'
import assert from 'node:assert/strict'
import {editCatalog,loadCatalog} from '../app/web/catalog.mjs'
import {applyPersonal,emptyPersonal,loadPersonal,readerView,reconcilePersonal} from '../app/web/personal.mjs'

const recipeId = 'pork'
const photo = 'data:image/jpeg;base64,/9j/2Q=='
const block = (fn,status) => assert.throws(fn,e => e.status === status)
const empty = () => emptyPersonal('kitchen')
const favorite = {action:'favorite',id:recipeId,version:1,favorite:true}
const note = {action:'saveMyNote',recipeId,step:1,targetText:'焯水',text:'冷水下锅'}
const practice = {action:'saveRecord',recipeId,step:1,targetText:'焯水',note:'水沸后捞起',photo,date:'2026-12-26',rating:4}
function publicBook() {
  const book = loadCatalog([{
    id:recipeId,title:'红烧肉',minutes:80,servings:2,difficulty:'简单',
    ingredients:[{name:'五花肉'}],favorite:true,
    steps:[
      {text:'焯水',rowId:'water',notes:[{title:'关键',text:'水沸后捞起',source:'personal'}]},
      {text:'收汁',rowId:'sauce'}
    ]
  }],true)
  return {...book,libraryId:'kitchen'}
}
function change(book,steps) {
  const dish = book.recipes[0]
  return {...book,recipes:[{...dish,version:dish.version+1,steps}]}
}
const first = (book,p) => readerView(book,p).recipes[0]
const full = book => [favorite,note,practice].reduce((p,body) => applyPersonal(book,p,body),empty())

test('多人查看同一道菜，各自收藏、批注、心得和照片互不影响，管理员菜谱无改动',()=>{
  const book = editCatalog(publicBook(),{...practice,note:'管理员自己的心得'})
  const before = structuredClone(book)
  const a = applyPersonal(book,applyPersonal(book,applyPersonal(book,empty(),note),practice),{...favorite,version:2})
  const b = applyPersonal(book,empty(),{...note,text:'加生姜'})
  const left = first(book,a), right = first(book,b)
  assert.equal(left.favorite,true)
  assert.equal(right.favorite,false)
  assert.equal(left.steps[0].myNotes[0].text,note.text)
  assert.equal(right.steps[0].myNotes[0].text,'加生姜')
  assert.equal(left.steps[0].notes[0].text,practice.note)
  assert.deepEqual(left.records.map(r => [r.photo,r.note]),[[photo,practice.note]])
  assert.deepEqual(right.records,[])
  assert.equal(JSON.stringify(a).includes('管理员自己的心得'),false)
  left.records[0].photo = ''
  left.steps[0].myNotes[0].text = '临时编辑'
  assert.equal(first(book,a).records[0].photo,photo)
  assert.equal(first(book,a).steps[0].myNotes[0].text,note.text)
  assert.deepEqual(book,before)
})

test('个人批注跟随编号而非索引，删除原步骤后同名新步骤不继承，核对后可手动重联',()=>{
  const book = publicBook()
  const p = applyPersonal(book,empty(),note)
  const [water,sauce] = book.recipes[0].steps
  const moved = change(book,[sauce,{...water,text:'小火慢慢焯水'}])
  const visible = first(moved,p)
  assert.deepEqual(visible.steps[0].myNotes,[])
  assert.equal(visible.steps[1].myNotes[0].text,note.text)
  const revised = change(moved,[sauce,{...water,rowId:'replaced'}])
  const missing = first(revised,p)
  assert.ok(missing.steps.every(s => !s.myNotes.length))
  assert.equal(missing.unmatchedNotes[0].stepText,'焯水')
  const id = missing.unmatchedNotes[0].id
  block(()=>applyPersonal(revised,p,{...note,id}),409)
  const linked = applyPersonal(revised,p,{...note,id,step:2,text:'可以再晚一点捞起'})
  const fixed = first(revised,linked)
  assert.deepEqual(fixed.unmatchedNotes,[])
  assert.deepEqual(fixed.steps[1].myNotes.map(v => [v.id,v.text]),[[id,'可以再晚一点捞起']])
  assert.equal(first(revised,p).unmatchedNotes.length,1)
})

test('匿名旧步骤只在原版本、唯一原文或可靠迁移编号匹配时展示批注',()=>{
  const book = publicBook(), steps = book.recipes[0].steps
  steps.forEach(s => delete s.rowId)
  const p = applyPersonal(book,empty(),note)
  const reordered = change(book,[steps[1],steps[0]])
  assert.equal(first(reordered,p).steps[1].myNotes[0].text,note.text)
  const modern = change(book,[steps[1],{...steps[0],rowId:'orig_1_0',text:'冷水下锅，焯水'}])
  const current = reconcilePersonal(modern,p)
  assert.equal(first(modern,current).steps[1].myNotes[0].text,note.text)
  assert.equal(current.entries[0].notes[0].rowId,'orig_1_0')
  assert.equal(reconcilePersonal(modern,current),current)
  const repeated = change(book,[steps[0],steps[0]])
  assert.equal(first(repeated,p).unmatchedNotes.length,1)
  const dup = applyPersonal(repeated,empty(),{...note,step:2})
  assert.equal(first(repeated,dup).steps[1].myNotes.length,1)
  assert.equal(first(change(repeated,[steps[0]]),dup).unmatchedNotes.length,1)
  const replaced = change(book,[{...steps[1],rowId:'orig_1_1'},{...steps[0],rowId:'other'}])
  assert.equal(first(replaced,p).unmatchedNotes.length,1)
  const lost = reconcilePersonal(change(book,[steps[1]]),p)
  const restoredProfile = loadPersonal(JSON.parse(JSON.stringify(lost)),book.libraryId)
  assert.equal(first(reordered,restoredProfile).unmatchedNotes.length,1)
  const recovered = reconcilePersonal(modern,restoredProfile)
  assert.equal(first(modern,recovered).steps[1].myNotes[0].text,note.text)
  assert.deepEqual(loadPersonal(recovered,book.libraryId),recovered)
})

test('转为个人批注仅对自己的同一步查重，编辑时保留照片和原步骤，删除心得不连带删除批注',()=>{
  const book = publicBook()
  const p = applyPersonal(book,empty(),practice)
  const rec = first(book,p).records[0]
  const convert = {action:'recordToNote',recipeId,id:rec.id,step:1,targetText:'焯水'}
  const converted = applyPersonal(book,p,convert)
  assert.equal(first(book,converted).steps[0].myNotes[0].text,rec.note)
  block(()=>applyPersonal(book,converted,convert),400)
  const updated = change(book,[book.recipes[0].steps[1]])
  const edited = applyPersonal(updated,converted,{action:'saveRecord',recipeId,id:rec.id,date:rec.date,rating:5,note:'下次多煮一会'})
  const changed = first(updated,edited).records[0]
  assert.equal(changed.photo,photo)
  assert.equal(changed.stepText,'焯水')
  assert.equal(changed.rating,5)
  const removed = applyPersonal(updated,edited,{action:'removeRecord',recipeId,id:rec.id})
  assert.deepEqual(first(updated,removed).records,[])
  assert.equal(first(updated,removed).unmatchedNotes[0].text,rec.note)
})

test('公共菜谱删除和恢复时保留个人内容，失去关联仍可在本机自行删除',()=>{
  const book = publicBook(), p = full(book)
  const absent = {...book,recipes:[]}
  assert.equal(reconcilePersonal(absent,p),p)
  const archived = readerView(absent,p)
  assert.equal(archived.recipes.length,0)
  assert.deepEqual(archived.orphaned,p.entries)
  const backup = loadPersonal(JSON.parse(JSON.stringify(p)),book.libraryId)
  assert.equal(first(book,backup).records[0].photo,photo)
  assert.equal(first(book,backup).steps[0].myNotes[0].text,note.text)
  const [entry] = archived.orphaned
  block(()=>applyPersonal(absent,p,practice),404)
  const clean = [
    {...favorite,favorite:false},
    {action:'removeMyNote',recipeId,id:entry.notes[0].id},
    {action:'removeRecord',recipeId,id:entry.records[0].id}
  ].reduce((data,body) => applyPersonal(absent,data,body),backup)
  assert.deepEqual(clean,empty())
  assert.equal(first(book,p).records[0].photo,photo)
})

test('普通用户拒绝公共操作、跨库混用、失效目标、无效评级和照片',()=>{
  const book = publicBook(), p = full(book)
  const foreign = {...book,libraryId:'elsewhere'}
  for (const action of ['deleteRecipes','purgeRecipe','saveTip','saveCategory','savePrompt','orderRecipes','sync'])
    block(()=>applyPersonal(book,p,{action,ids:[recipeId]}),403)
  block(()=>applyPersonal(foreign,p,note),409)
  block(()=>applyPersonal(book,p,{...note,libraryId:'elsewhere'}),409)
  block(()=>readerView(foreign,p),409)
  block(()=>reconcilePersonal(foreign,p),409)
  block(()=>applyPersonal(book,p,{...note,targetText:'更新后的文字'}),409)
  block(()=>applyPersonal(book,p,{...favorite,version:3}),409)
  block(()=>applyPersonal(book,p,{...note,text:'菜'.repeat(2001)}),400)
  block(()=>applyPersonal(book,p,{...practice,rating:6}),400)
  block(()=>applyPersonal(book,p,{...practice,photo:'file:///photo.jpg'}),400)
  assert.equal(first(book,p).records.length,1)
})

test('个人导入校验完整性、重复 ID、照片、步骤和库号，拒绝后原有个人内容不变',()=>{
  const book = publicBook(), p = full(book), before = structuredClone(p)
  block(()=>loadPersonal(p,'elsewhere'),409)
  block(()=>loadPersonal(book,'kitchen'),400)
  for (const mutate of [
    value=>value.format=2,
    value=>value.entries.push(value.entries[0]),
    value=>value.entries[0].favorite='true',
    value=>delete value.entries[0].records[0].photo,
    value=>value.entries[0].records[0].photo='data:image/jpeg;base64,/9j/AQ==',
    value=>value.entries[0].records[0].rating=0,
    value=>value.entries[0].records.push(value.entries[0].records[0]),
    value=>value.entries[0].notes.push(value.entries[0].notes[0]),
    value=>value.entries[0].notes[0].step=0,
    value=>value.entries[0].notes[0].rowId={},
    value=>value.entries[0].notes[0].text=''
  ]) {
    const broken = structuredClone(p)
    mutate(broken)
    block(()=>loadPersonal(broken,'kitchen'),400)
  }
  assert.deepEqual(p,before)
  assert.deepEqual(loadPersonal(p,'kitchen'),before)
})
