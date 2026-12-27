import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { loadCatalog, editCatalog } from '../app/web/catalog.mjs'
import { mergeCatalog } from '../app/web/merge.mjs'

const examples=JSON.parse(await readFile(new URL('../app/examples.json',import.meta.url),'utf8'))
const fixture={...loadCatalog(examples,true),libraryId:'family'}
const snapshot=()=>structuredClone(fixture)
const three=(base=snapshot())=>[base,structuredClone(base),structuredClone(base)]
const recipe=c=>c.recipes.find(r=>r.id==='example-pork')
const note=text=>({title:'备忘',text,source:'personal'})
const rec=(id,extra={})=>({id,note:'口感很好',date:'2026-11-23',rating:4,photo:'',step:0,stepText:'',...extra})
const drop=(data,id='example-pork')=>editCatalog(data,{action:'deleteRecipes',ids:[id]})
function check(base,l,r,choices={},n=0){
 const result=mergeCatalog(base,l,r,choices)
 assert.equal(result.conflicts.length,n,JSON.stringify(result.conflicts))
 // Same validator that processes a sync upload, without persistence.
 assert.deepEqual(loadCatalog(result.catalog),result.catalog)
 return result
}
const merged=(...args)=>check(...args).catalog

test('pure input, timestamps and derived labels do not conflict, different libraries fail closed',()=>{
 const [b,l,r]=three()
 recipe(l).version+=2
 recipe(l).updatedAt='2026-01-01T00:00:00.000Z'
 recipe(r).updatedAt='2026-02-01T00:00:00.000Z'
 recipe(r).category='outdated'
 recipe(r).title='新名字'
 const copy=structuredClone([b,l,r])
 const output=merged(b,l,r)
 assert.equal(recipe(output).category,'家常菜')
 assert.equal(recipe(output).title,'新名字')
 assert.deepEqual([b,l,r],copy)
 assert.throws(()=>mergeCatalog(b,{...l,libraryId:'second'},r),{code:'LIBRARY_MISMATCH'})
})
test('independent ingredients, different steps, source tags and favorite changes combine',()=>{
 const [b,l,r]=three()
 recipe(l).ingredients[0].amount='400 克'
 recipe(l).steps[0].text='肉切成块'
 recipe(l).steps[1].notes.push(note('加一片姜'))
 recipe(r).steps[1].text='锅中少放油'
 recipe(r).steps[0].note='大块更好吃'
 recipe(r).favorite=false
 const x=recipe(merged(b,l,r))
 assert.equal(x.ingredients[0].amount,'400 克')
 assert.equal(x.steps[0].text,'肉切成块')
 assert.equal(x.steps[0].note,'大块更好吃')
 assert.equal(x.steps[1].text,'锅中少放油')
 assert.deepEqual(x.steps[1].notes,[note('加一片姜')])
 assert.equal(x.favorite,false)
})
test('independent appends, notes on one step and lost acknowledgement are idempotent',()=>{
 const [b,l,r]=three()
 recipe(l).steps[2].notes.push(note('手机'),note('两边都有'))
 recipe(r).steps[2].notes.push(note('电脑'),note('两边都有'))
 recipe(l).steps[2].note+='\n手机'
 recipe(r).steps[2].note+='\n电脑'
 recipe(l).ingredients.push({name:'蒜',amount:'2 瓣'})
 recipe(r).ingredients.push({name:'葱',amount:'10 克'})
 const out=merged(b,l,r)
 assert.deepEqual(recipe(out).steps[2].notes.map(t=>t.text),['电脑','两边都有','手机'])
 assert.match(recipe(out).steps[2].note,/电脑\n手机$/)
 assert.equal(recipe(out).ingredients.length,recipe(b).ingredients.length+2)
 assert.deepEqual(merged(b,l,out),out)
})
test('a new middle step can coexist with edits to later instructions',()=>{
 const [b,l,r]=three()
 recipe(l).steps.splice(1,0,{text:'新步骤',note:'',notes:[]})
 recipe(r).steps[1].text='新做法'
 const x=recipe(merged(b,l,r))
 assert.equal(x.steps[1].text,'新步骤')
 assert.equal(x.steps[2].text,'新做法')
})
test('same recipe conflict contains localized field summaries and does not echo data images',()=>{
 const [b,l,r]=three()
 recipe(l).steps[0].text='先放葱'
 recipe(r).steps[0].text='先放姜'
 recipe(l).cover='data:image/jpeg;base64,/9j/AAAA'
 recipe(r).cover='data:image/jpeg;base64,/9j/BBBB'
 recipe(r).minutes=88
 recipe(l).servings=5
 const {catalog,conflicts:[c]}=check(b,l,r,{},1)
 assert.ok(c.both)
 assert.match(c.local,/先放葱/)
 assert.match(c.remote,/先放姜/)
 assert.match(c.label+c.local,/第 1 步/)
 assert.doesNotMatch(JSON.stringify(c),/base64|\/9j\//)
 assert.equal(recipe(catalog).steps[0].text,'先放姜')
 const a=recipe(merged(b,l,r,{[c.key]:'local'}))
 const d=recipe(merged(b,l,r,{[c.key]:'remote'}))
 assert.equal(a.steps[0].text,'先放葱')
 assert.equal(a.minutes,88)
 assert.equal(d.servings,5)
})
test('both copies receive all independent practice records and replay does not clone again',()=>{
 const b=snapshot()
 recipe(b).records=[rec('same'),rec('next')]
 const [,l,r]=three(b)
 recipe(l).title='手机做法'
 recipe(r).title='电脑做法'
 recipe(l).steps[0].text='先大火'
 recipe(r).steps[0].text='先小火'
 recipe(l).records[0].rating=5
 recipe(r).records[1].note='加点水'
 recipe(l).records.unshift(rec('android'))
 recipe(r).records.unshift(rec('desktop'))
 const c=check(b,l,r,{},1).conflicts[0]
 const out=merged(b,l,r,{[c.key]:'both'})
 assert.equal(out.recipes.length,b.recipes.length+1)
 const [first,second]=out.recipes
 assert.equal(first.title,'电脑做法')
 assert.match(second.title,/手机做法/)
 assert.equal(first.steps[0].text,'先小火')
 assert.equal(second.steps[0].text,'先大火')
 for(const x of [first,second]){
  assert.equal(x.records.length,4)
  assert.ok(x.records.some(o=>o.rating===5))
  assert.ok(x.records.some(o=>o.note==='加点水'))
 }
 assert.equal(new Set([...first.records,...second.records].map(x=>x.id)).size,8)
 second.version=17
 second.updatedAt='2026-11-12T03:00:00.000Z'
 assert.deepEqual(merged(b,l,out),out)
 assert.deepEqual(merged(b,l,out,{[c.key]:'both'}),out)
})
test('the step number and its historical text move together; deletion vs a record edit asks for a choice',()=>{
 const b=snapshot()
 recipe(b).records=[rec('a'),rec('b')]
 const [,l,r]=three(b)
 recipe(l).records[0].step=1;recipe(l).records[0].stepText='当时的做法'
 recipe(r).records[0].rating=5
 recipe(l).records.pop()
 recipe(r).records[1].note='别丢掉这条'
 const c=check(b,l,r,{},1).conflicts[0]
 assert.match(c.remote,/别丢掉这条/)
 const x=recipe(merged(b,l,r,{[c.key]:'remote'}))
 assert.equal(x.records.length,2)
 assert.deepEqual(x.records[0],rec('a',{rating:5,step:1,stepText:'当时的做法'}))
})
test('recycle vs edit, restore vs permanent delete, and independent trash movements',()=>{
 const b=snapshot(),l=drop(b),r=snapshot()
 recipe(r).steps[0].text='电脑端改过'
 const c=check(b,l,r,{},1).conflicts[0]
 assert.match(c.local,/回收站/)
 assert.match(c.remote,/电脑端改过/)
 assert.equal(merged(b,l,r,{[c.key]:'local'}).trash.length,1)
 assert.equal(merged(b,l,r,{[c.key]:'remote'}).trash.length,0)
 const restored=editCatalog(l,{action:'restoreRecipe',id:'example-pork'})
 const purged=editCatalog(l,{action:'purgeRecipe',id:'example-pork'})
 const x=check(l,restored,purged,{},1).conflicts[0]
 assert.equal(x.both,false)
 assert.ok(recipe(merged(l,restored,purged,{[x.key]:'local'})))
 assert.equal(recipe(merged(l,restored,purged,{[x.key]:'remote'})),undefined)
 const independent=merged(b,l,drop(snapshot(),'example-tomato'))
 assert.equal(independent.trash.length,2)
 assert.equal(independent.recipes.length,b.recipes.length-2)
})
test('离线清理或恢复旧回收站条目，另一端已恢复再删除同 ID 的菜，须重新核对',()=>{
 const id='example-pork',base=drop(snapshot())
 const restored=editCatalog(base,{action:'restoreRecipe',id})
 const purged=editCatalog(base,{action:'purgeRecipe',id})
 const later=drop(restored)
 // 同一毫秒重新删除时仍可通过菜谱版本辨别。保留兼容客户端只更新删除时间的情况。
 const newTime=new Date(Date.parse(base.trash[0].deletedAt)+2000).toISOString()
 for(const remote of [later,structuredClone(base),structuredClone(later)]){
  if(remote!==later)remote.trash[0].deletedAt=remote.trash[0].recipe.version===base.trash[0].recipe.version
   ?newTime:base.trash[0].deletedAt
  for(const local of [purged,restored]){
   const c=check(base,local,remote,{},1).conflicts[0]
   assert.match(c.label,/重新删除/)
   assert.deepEqual(merged(base,local,remote,{[c.key]:'remote'}).trash,remote.trash)
   assert.equal(merged(base,local,remote,{[c.key]:'local'}).trash.length,0)
   assert.equal(check(base,remote,local,{},1).conflicts.length,1)
  }
 }
 assert.equal(merged(base,purged,base).trash.length,0)
 assert.ok(recipe(merged(base,restored,base)))
})

test('deleted linked note becomes a source-preserving independent copy, keep choice retains live reference',()=>{
 const b=snapshot()
 b.tips[0].source='model'
 recipe(b).steps[0].notes=[{tipId:b.tips[0].id}]
 const l=editCatalog(b,{action:'removeTip',id:b.tips[0].id})
 const [,r]=three(b)
 r.tips[0].text='更新技巧'
 const issue=check(b,l,r,{},1).conflicts[0]
 assert.equal(issue.both,false)
 const alive=merged(b,l,r,{[issue.key]:'remote'})
 assert.deepEqual(recipe(alive).steps[0].notes,[{tipId:b.tips[0].id}])
 const dead=merged(b,l,r,{[issue.key]:'local'})
 assert.equal(recipe(dead).steps[0].notes[0].source,'model')
 assert.equal(recipe(dead).steps[0].notes[0].tipId,undefined)
})
test('adding a reference while another device removes its tip never leaves dangling IDs',()=>{
 const [b,l,r]=three()
 l.tips.shift()
 recipe(r).steps[0].notes=[{tipId:b.tips[0].id}]
 const c=check(b,l,r,{},1).conflicts[0]
 assert.ok(c.label.includes('通用注解'))
 const out=merged(b,l,r,{[c.key]:'local'})
 assert.equal(recipe(out).steps[0].notes[0].text,b.tips[0].text)
})
test('manual ordering merges compatible independent swaps and detects cycles',()=>{
 const [b,l,r]=three()
 const swap=(xs,i)=>{[xs[i],xs[i+1]]=[xs[i+1],xs[i]]}
 swap(l.recipes,0);swap(r.recipes,4)
 const x=merged(b,l,r)
 assert.equal(x.recipes[0].id,l.recipes[0].id)
 assert.equal(x.recipes[4].id,r.recipes[4].id)
 swap(l.categories,0);swap(r.categories,1)
 const c=check(b,l,r,{},1).conflicts[0]
 assert.equal(c.key,'order:category')
 assert.deepEqual(merged(b,l,r,{[c.key]:'local'}).categories,l.categories)
})
test('both category memberships and independently named entities survive',()=>{
 const [b,l,r]=three()
 l.categories.unshift({id:'one',name:'私房菜',icon:'A'})
 r.categories.unshift({id:'two',name:'私房菜',icon:'B'})
 recipe(l).categoryIds.push('one')
 recipe(r).categoryIds.push('two')
 const data=merged(b,l,r)
 assert.equal(new Set(data.categories.map(x=>x.name)).size,b.categories.length+2)
 assert.deepEqual([...recipe(data).categoryIds].sort(),['home','one','two'])
 assert.deepEqual(merged(b,l,data),data)
})
test('prompt body conflict highlights the changed region, active template stays valid',()=>{
 const [b,l,r]=three()
 l.promptSettings.templates[0].body+='手机正文'
 r.promptSettings.templates[0].body+='电脑正文'
 const c=check(b,l,r,{},1).conflicts[0]
 assert.match(c.local,/手机正文/)
 assert.match(c.remote,/电脑正文/)
 const chosen=merged(b,l,r,{[c.key]:'local'})
 assert.deepEqual(chosen.promptSettings,l.promptSettings)
})
test('different templates with concurrent activation survive after choosing the active one',()=>{
 const [b,l,r]=three()
 l.promptSettings.templates.push({id:'a',name:'新款',body:'提取食材'})
 r.promptSettings.templates.push({id:'b',name:'老款',body:'提取步骤'})
 l.promptSettings.activeId='a'
 r.promptSettings.activeId='b'
 const c=check(b,l,r,{},1).conflicts[0]
 assert.equal(c.key,'active')
 const x=merged(b,l,r,{active:'local'})
 assert.equal(x.promptSettings.activeId,'a')
 assert.equal(x.promptSettings.templates.length,3)
})
test('bounded notes do not overflow the catalog validator',()=>{
 const b=snapshot()
 recipe(b).steps[0].notes=Array.from({length:19},(_,i)=>note(String(i)))
 const [,l,r]=three(b)
 recipe(l).steps[0].notes.push(note('手机'))
 recipe(r).steps[0].notes.push(note('电脑'))
 const c=check(b,l,r,{},1).conflicts[0]
 assert.equal(recipe(merged(b,l,r,{[c.key]:'local'})).steps[0].notes.at(-1).text,'手机')
})
