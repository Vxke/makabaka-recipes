import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {loadCatalog,editCatalog} from '../app/web/catalog.mjs'
import {deviceBackup,restoredChanges} from '../app/web/sync-engine.mjs'

const source={id:'pork',title:'红烧肉',category:'家常菜',difficulty:'简单',minutes:90,servings:2,
 ingredients:[{name:'五花肉',amount:'500 克'}],
 steps:[{rowId:'step-1',text:'切块',note:'旧版备注',notes:[
  {title:'切肉',text:'切大块',source:'video',rowId:'a'},{tipId:'blanch',rowId:'b'}]},
 {rowId:'step-2',text:'切块',notes:[]}]}
function sample(){return {...loadCatalog([source],true),libraryId:'book'}}
function edit(book,fields){
 const r=book.recipes[0]
 return editCatalog(book,{recipeId:r.id,version:r.version,stepIndex:0,stepId:r.steps[0].rowId,stepText:r.steps[0].text,...fields})
}
test('同一步追加多条批注，拒绝空文本、重复提交和陈旧的步骤位置',()=>{
 const b=sample(),id=randomUUID(),change={action:'addStepNote',requestId:id,text:'  切厚一点  '}
 const next=edit(b,change)
 assert.equal(next.recipes[0].steps[0].notes.at(-1).text,'切厚一点')
 assert.equal(next.recipes[0].steps[0].notes.at(-1).source,'personal')
 assert.throws(()=>edit(next,change),{status:409})
 assert.throws(()=>edit(b,{...change,text:'   '}),{status:400})
 assert.throws(()=>edit(b,{...change,stepIndex:1}),{status:409})
 assert.throws(()=>edit(next,{...change,version:b.recipes[0].version}),{status:409})
 const two=edit(next,{...change,requestId:randomUUID(),text:'另一条'})
 assert.equal(two.recipes[0].steps[0].notes.length,4)
 assert.equal(b.recipes[0].steps[0].notes.length,2)
})
test('左滑删除只作用于匹配批注，移除引用后保留注解库和其他来源',()=>{
 const b=sample(),ref=b.recipes[0].steps[0].notes[1]
 const del={action:'deleteStepNote',noteIndex:1,expected:ref}
 assert.throws(()=>edit(b,{...del,noteIndex:0}),{status:409})
 const next=edit(b,del)
 assert.deepEqual(next.tips,b.tips)
 assert.deepEqual(next.recipes[0].steps[0].notes,[b.recipes[0].steps[0].notes[0]])
 const legacy=edit(next,{action:'deleteStepNote',noteIndex:-1,expected:'旧版备注'})
 assert.equal(legacy.recipes[0].steps[0].note,'')
 assert.equal(legacy.recipes[0].steps[0].notes[0].source,'video')
})
test('离线草稿只合并同一菜谱本的批注和分类，拒绝错库、回退与伪造内容',()=>{
 const base=sample(),head=randomUUID()
 const local={base,head,book:base,mobileChanges:true,chain:[head],pending:[],personal:{format:1,libraryId:'book',entries:[]}}
 const changed=edit(base,{action:'addStepNote',text:'备份里的批注',requestId:randomUUID()})
 const saved=deviceBackup({...local,book:changed,pending:[{mobile:true}],secret:'never-export'})
 assert(!JSON.stringify(saved).includes('never-export'))
 const restored=restoredChanges(local,saved.sharedDraft)
 assert.equal(restored.book.recipes[0].steps[0].notes.at(-1).text,'备份里的批注')
 assert.equal(restored.pending[0].mobile,true)
 assert.throws(()=>restoredChanges({...local,chain:[]},saved.sharedDraft))
 assert.throws(()=>restoredChanges({...local,book:{...base,libraryId:'other'}},saved.sharedDraft))
 const other=structuredClone(saved.sharedDraft)
 other.book.recipes[0].title='偷偷改标题'
 assert.throws(()=>restoredChanges(local,other))
 assert.throws(()=>restoredChanges({...local,pending:[{mobile:true}]},saved.sharedDraft))
})
