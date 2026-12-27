import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import vm from 'node:vm'
import {editCatalog, loadCatalog} from '../app/web/catalog.mjs'
import {mergeCatalog} from '../app/web/merge.mjs'
import {synchronizedCatalog} from '../app/library.mjs'

function book(){
  return {...loadCatalog([{
    id:'dish',title:'姜丝鸡',difficulty:'简单',minutes:20,servings:2,
    ingredients:[{name:'姜',amount:'1 块'},{name:'鸡肉',amount:'半只'}],
    steps:[{text:'切姜丝'},{text:'焯水'}]
  }],true),libraryId:'test'}
}
const first=b=>b.recipes[0]
const note=(text,rowId)=>({title:'小知识',text,source:'personal',...(rowId?{rowId}:{})})
const identify=(row,i)=>({...row,rowId:'orig_1_'+i})

test('备份合并缺少共同版本时，具体展示多出的心得、照片和批注数量',()=>{
  const b=book(),r=book(),l=editCatalog(r,{action:'saveRecord',recipeId:'dish',
    date:'2026-12-01',rating:5,note:'连同照片保存',photo:'data:image/jpeg;base64,/9j/2Q=='})
  b.recipes=[]
  first(l).steps[0].notes.push(note('顺着纤维切丝'))
  const {conflicts:[c]}=mergeCatalog(b,l,r)
  assert.match(c.label,/两个版本内容不同/)
  assert.match(c.local,/姜丝鸡.*1 条心得.*1 张实践照片.*2 步.*1 条批注.*切姜丝.*连同照片保存/s)
  assert.match(c.remote,/0 条心得.*0 张实践照片.*没有 2026-12-01/s)
  assert.doesNotMatch(JSON.stringify(c),/base64/)
  const {catalog}=mergeCatalog(b,l,r,{[c.key]:'both'})
  assert.equal(catalog.recipes[1].records[0].photo,first(l).records[0].photo)
})

test('步骤换序并改写，批注按身份跟随，支持匿名旧电脑给原步骤追加注解',()=>{
  for(const modern of [false,true]){
    const base=book(),left=structuredClone(base),right=structuredClone(base)
    const l=first(left),r=first(right)
    l.steps=l.steps.map(identify).reverse()
    l.steps[0].text='冷水下锅焯水'
    l.steps[1].text='切成细姜丝'
    if(modern)r.steps=r.steps.map(identify)
    r.steps[0].notes=[note('顺着纤维切丝',modern?'cut':null)]
    r.steps[1].notes=[note('及时撇浮沫',modern?'boil':null)]
    const {catalog,conflicts}=mergeCatalog(base,left,right)
    assert.deepEqual(conflicts,[])
    const saved=loadCatalog(catalog)
    assert.deepEqual(first(saved).steps.map(s=>[s.text,s.notes[0].text]),
      [['冷水下锅焯水','及时撇浮沫'],['切成细姜丝','顺着纤维切丝']])
    assert.deepEqual(mergeCatalog(base,left,saved),{catalog:saved,conflicts:[]})
  }
})

test('旧版匿名步骤多处改写或重复时不按位置套用另一端批注',()=>{
  for(const duplicate of [false,true]){
    const base=book()
    if(duplicate) first(base).steps[1].text='切姜丝'
    const l=structuredClone(base),r=structuredClone(base)
    first(l).steps[0].text='冷水下锅焯水'
    if(!duplicate) first(l).steps[1].text='切成细姜丝'
    first(r).steps[0].notes.push(note('顺着纤维'))
    const {conflicts:[c]}=mergeCatalog(base,l,r)
    assert.ok(c.both)
    assert.match(c.label,/核对/)
    const {catalog,conflicts}=mergeCatalog(base,l,r,{[c.key]:'both'})
    assert.deepEqual(conflicts,[])
    assert.deepEqual(catalog.recipes[0].steps,first(r).steps)
    assert.deepEqual(catalog.recipes[1].steps,first(l).steps)
  }
})

test('食材、嵌套注解可分别移动并改写，来源和分量仍指向正确内容',()=>{
  const b=book(),recipe=first(b)
  recipe.ingredients=recipe.ingredients.map(identify)
  recipe.steps=recipe.steps.map(identify)
  recipe.steps[0].notes=[note('先去皮','peel'),note('切细丝','thin')]
  const l=structuredClone(b),r=structuredClone(b)
  first(l).ingredients.reverse()[0].name='三黄鸡'
  first(r).ingredients[1].amount='1 只'
  first(l).steps[0].notes.reverse()[0].text='切成细丝'
  first(r).steps[0].notes[1].source='video'
  const {catalog,conflicts}=mergeCatalog(b,l,r)
  assert.deepEqual(conflicts,[])
  const result=first(loadCatalog(catalog))
  assert.deepEqual(result.steps[0].notes[0],{...note('切成细丝','thin'),source:'video'})
  assert.deepEqual(result.ingredients[0],{name:'三黄鸡',amount:'1 只',rowId:'orig_1_1'})
})

test('关联注解转副本、进回收站均保留身份，同一列表拒绝重复编号',()=>{
  const b=book()
  first(b).steps[0].notes=[{tipId:b.tips[0].id,rowId:'n1'}]
  const unlinked=editCatalog(b,{action:'removeTip',id:b.tips[0].id})
  assert.equal(first(loadCatalog(unlinked)).steps[0].notes[0].rowId,'n1')
  assert.equal(loadCatalog(drop(b)).trash[0].recipe.steps[0].notes[0].rowId,'n1')
  first(b).steps[0].notes.push(note('另一条','n1'))
  assert.throws(()=>loadCatalog(b),/重复/)
  first(b).steps[0].notes.pop()
  for(const item of first(b).steps)item.rowId='same'
  assert.throws(()=>loadCatalog(b),/重复/)
})

const drop=b=>editCatalog(b,{action:'deleteRecipes',ids:['dish']})
const restore=b=>editCatalog(b,{action:'restoreRecipe',id:'dish'})
test('离线恢复再删除保留新心得并重新起算，重试相同删除事件不延期',()=>{
  const original=drop(book()),hour=3600_000,now=Date.now()
  original.trash[0].deletedAt=new Date(now-30*24*hour+hour).toISOString()
  for(const changed of [false,true]){
    let local=restore(original)
    if(changed)local=editCatalog(local,{action:'saveRecord',recipeId:'dish',date:'2026-12-01',rating:5,note:'离线加的心得'})
    local=drop(local)
    // The phone may have an inaccurate clock or two deletes in a single millisecond.
    local.trash[0].deletedAt=original.trash[0].deletedAt
    const {catalog,conflicts}=mergeCatalog(original,local,original)
    assert.deepEqual(conflicts,[])
    const saved=synchronizedCatalog(original,loadCatalog(catalog))
    assert.notEqual(saved.trash[0].deletionId,original.trash[0].deletionId)
    assert.equal(saved.trash[0].deletionId,local.trash[0].deletionId)
    assert.ok(Date.parse(saved.trash[0].deletedAt)>=now)
    assert.equal(saved.trash[0].recipe.records.length,Number(changed))
    const originalNow=Date.now
    try{
      Date.now=()=>now+2*hour
      assert.equal(loadCatalog(saved).trash.length,1)
    }finally{Date.now=originalNow}
    saved.trash[0].deletedAt=new Date(now-hour).toISOString()
    assert.deepEqual(synchronizedCatalog(saved,catalog),saved)
    assert.deepEqual(mergeCatalog(original,local,saved).catalog,saved)
  }
})

test('旧端无事件编号时用原始时间辨认重删，重试和旧端重存均不刷新保留期',()=>{
  const b=drop(book())
  delete b.trash[0].deletionId
  b.trash[0].deletedAt=new Date(Date.now()-86400000*28).toISOString()
  const next=drop(restore(b))
  delete next.trash[0].deletionId
  next.trash[0].deletedAt=new Date(Date.now()-86400000*2).toISOString()
  const first=synchronizedCatalog(b,mergeCatalog(b,next,b).catalog)
  assert.ok(first.trash[0].deletionId)
  assert.notEqual(first.trash[0].deletedAt,b.trash[0].deletedAt)
  first.trash[0].deletedAt=new Date(Date.now()-300000).toISOString()
  assert.deepEqual(synchronizedCatalog(first,next),first)
  const older=structuredClone(first)
  delete older.trash[0].deletionId
  assert.deepEqual(synchronizedCatalog(first,older),first)
})

function backupUI(payload){
  const js=readFileSync(new URL('../app/web/sync-ui.js',import.meta.url),'utf8')
  const state={sent:[],installed:[]}
  const context={
    document:{addEventListener(type,handler){if(type==='change')state.change=handler}},
    TextEncoder,TextDecoder,$:()=>null,Phone:{backup:()=>payload,install:x=>state.installed.push(x)},
    Offline:{send:x=>{state.sent.push(x);return true}},run:fn=>{state.task=fn()}
  }
  const ui=vm.runInNewContext(js.replace('const limit=256*1024*1024','const limit=4096')+'\nSyncUI',context)
  state.save=()=>ui.action('sync-export',{dataset:{}})
  state.load=buffer=>{state.change({target:{id:'sync-file',files:[new Blob([buffer])]}});return state.task}
  return state
}

test('导出不能为了减小体积丢掉共同基线和待清理意图',async()=>{
  const payload={schema:2,mobile:{base:{text:'中'.repeat(1450)},purgeIds:['dish']}}
  const ui=backupUI(payload)
  await assert.rejects(ui.save(),/完整备份超过 256 MB/)
  assert.deepEqual(ui.sent,[])
  assert.ok(payload.mobile.base)
  assert.deepEqual(payload.mobile.purgeIds,['dish'])
  payload.mobile.base.text='鸡蛋🍳'
  await ui.save()
  assert.equal(ui.sent[0].bytes,Buffer.byteLength(JSON.stringify(payload)))
})

test('手机拒绝可解析 JSON 中的损坏 UTF-8 和截断，正常中文、BOM 及表情可读',async()=>{
  const sample={schema:2,recipes:[{title:'番茄🍅鸡蛋'}]},ui=backupUI()
  const raw=Buffer.from(JSON.stringify(sample)),bad=Buffer.from(raw)
  bad[bad.indexOf('番')]=255
  assert.ok(JSON.parse(bad.toString()).recipes[0].title.includes('�'))
  await assert.rejects(ui.load(bad),/UTF-8/)
  await assert.rejects(ui.load(raw.subarray(0,-4)),/UTF-8/)
  assert.equal(ui.installed.length,0)
  await ui.load(raw)
  await ui.load(Buffer.concat([Buffer.from('\uFEFF'),raw]))
  assert.equal(JSON.stringify(ui.installed),JSON.stringify([sample,sample]))
})
