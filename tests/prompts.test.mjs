import test from 'node:test'
import assert from 'node:assert/strict'
import {manualDraft,manualPrompt,parseVideo} from '../app/video.mjs'
import {DEFAULT_BODY,PROTECTED_RULES} from '../app/prompts.mjs'
import {instructions,agentTask} from '../app/web/compose.mjs'

const url='https://youtu.be/aBcD1234567'
const input={url,transcript:'切片，再去籽。',promptBody:'分步讲解，标明要点。',extra:'留意切片。'}
const recipe={title:'柠檬水',category:'饮品',minutes:2,servings:1,difficulty:'简单',
 ingredients:[{name:'柠檬',amount:'1 片'},{name:'水',amount:'1 杯'}],
 steps:[{text:'把柠檬切片，去籽，加水。',notes:[
  {source:'video',title:'去籽',text:'作者说先挑掉籽。'},
  {source:'model',title:'切片',text:'水果放稳后再切。'}]}]}
const prompt=instructions({body:input.promptBody,extra:input.extra,rules:PROTECTED_RULES})
test('manual and CLI preview use the same default, custom preferences and protected contract',()=>{
 const normal=manualPrompt({url})
 assert.ok(normal.includes(DEFAULT_BODY.split('\n')[0]))
 assert.ok(normal.includes(PROTECTED_RULES))
 assert.equal(manualPrompt(input),agentTask(prompt,input))
 assert.ok(!manualPrompt({...input,promptBody:'@file',extra:'@new'}).includes('@'))
 assert.throws(()=>manualPrompt({...input,extra:'x'.repeat(1001)}),{status:400})
})
test('every configured adapter sends current preferences with fixed source rules and parses both origins',async t=>{
 let mode
 const fetch=t.mock.method(globalThis,'fetch',async(_url,opts)=>{
  const req=JSON.parse(opts.body)
  const content=JSON.stringify(recipe)
  if(mode==='agent'){
   assert.deepEqual(req,{version:1,url,transcript:input.transcript,prompt})
   return Response.json({recipe})
  }
  if(mode==='gemini'){
   assert.equal(req.systemInstruction.parts[0].text,prompt)
   return Response.json({candidates:[{content:{parts:[{text:content}]}}]})
  }
  assert.equal(req.messages[0].content,prompt)
  if(mode==='transcript')assert.ok(!opts.body.includes(url))
  return Response.json({choices:[{message:{content}}]})
 })
 for(mode of ['gemini','transcript','video_url','agent']){
  const provider=mode==='agent'?'agent':'llm'
  const settings={endpoint:'http://127.0.0.1:9912',mode,model:'test'}
  const draft=await parseVideo({...input,provider},{[provider]:settings})
  assert.deepEqual(draft.steps[0].notes,recipe.steps[0].notes)
  assert.equal(draft.steps[0].note,'')
 }
 assert.equal(fetch.mock.callCount(),4)
})
test('invalid sources, missing provenance, excessive model additions and mixed legacy data cannot be misattributed',()=>{
 const [v,m]=recipe.steps[0].notes
 const parse=(notes,note='')=>manualDraft({url,result:JSON.stringify({...recipe,steps:[{text:'切片',note,notes}]})})
 for(const notes of [[{...v,source:undefined}],[{...m,source:'personal'}],[{...m,source:'VIDEO'}],[m,m,m],[null],[{tipId:'bad'}],[{...v,title:''}],Array(21).fill(v),'bad']){
  assert.throws(()=>parse(notes),{status:422})
 }
 assert.throws(()=>parse([m],'混合'),{status:422})
 assert.deepEqual(parse([{...v,tipId:'irrelevant'},m]).steps[0].notes,[v,m])
 assert.deepEqual(parse([]).steps[0].notes,[])
 assert.deepEqual(parse(undefined,'旧备注').steps[0],{text:'切片',note:'旧备注'})
})
