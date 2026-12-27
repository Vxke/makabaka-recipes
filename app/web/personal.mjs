// A reader profile is local to a device and a single public library. It is never
// a catalog, a merge base or a candidate for upload. Only readerView joins them.
import {createId, editCatalog, fail, record, recordFields, str} from './catalog.mjs'

const validId = id => typeof id === 'string' && /^[a-zA-Z0-9_-]{1,100}$/.test(id)
const invalid = () => fail(400, '个人数据不完整或格式错误，请保留原文件，检查备份。')
function checkLibrary(profile, libraryId) {
  if (!record(profile) || profile.format !== 1 || !validId(profile.libraryId) || !Array.isArray(profile.entries)) invalid()
  if (profile.libraryId !== libraryId) fail(409, '个人数据属于另一本菜谱，已停止操作。请核对原菜谱本。')
}
export function emptyPersonal(libraryId) {
  if (!validId(libraryId)) invalid()
  return {format:1, libraryId, entries:[]}
}
function rows(items, key, clean) {
  if (!Array.isArray(items)) invalid()
  const seen = new Set(), result = []
  for (const item of items) {
    if (!record(item) || !validId(item[key]) || seen.has(item[key])) invalid()
    seen.add(item[key])
    result.push(clean(item))
  }
  return result
}
function readNote(n) {
  const {id,step,stepVersion,rowId,unique} = n
  if (!Number.isSafeInteger(step) || step < 1 || step > 100 ||
      !Number.isSafeInteger(stepVersion) || stepVersion < 1 ||
      typeof unique !== 'boolean' || rowId !== '' && !validId(rowId) ||
      n.detached !== undefined && (n.detached !== true || rowId !== '')) invalid()
  return {id, step, stepVersion, rowId, unique, ...(n.detached ? {detached:true} : {}),
    text:str(n.text,'我的批注',2000), stepText:str(n.stepText,'原步骤',2000)}
}
function readRecord(r) {
  if (typeof r.photo !== 'string' || typeof r.note !== 'string' || typeof r.stepText !== 'string' ||
      r.step === 0 && r.stepText !== '') invalid()
  return {id:r.id, ...recordFields(r)}
}
// Validate the entire import before the caller replaces anything. Missing dishes
// and steps are valid: their private records must also survive backup and restore.
export function loadPersonal(input, libraryId) {
  checkLibrary(input, libraryId)
  const entries = rows(input.entries, 'recipeId', item => {
    if (typeof item.favorite !== 'boolean') invalid()
    return {recipeId:item.recipeId, title:str(item.title,'原菜名',80), favorite:item.favorite,
      records:rows(item.records,'id',readRecord), notes:rows(item.notes,'id',readNote)}
  })
  return {format:1, libraryId, entries}
}

// The first edit of a legacy recipe assigns orig_<version>_<old index> before
// the editor lets the user reorder steps. A fresh, unrelated ID with the same
// text must never be substituted for the ID of a removed step.
function matchStep(recipe, note) {
  const steps = recipe.steps
  if (note.rowId) return steps.findIndex(s => s.rowId === note.rowId)
  const original = 'orig_' + note.stepVersion + '_'
  const identified = steps.findIndex(s => s.rowId === original + (note.step-1))
  if (identified !== -1) return identified
  // Once ambiguity has been observed, a later step that happens to reuse the
  // same text cannot silently inherit this note. Require a manual choice.
  if (note.detached) return -1
  const pos = note.step - 1
  if (recipe.version === note.stepVersion && !steps[pos]?.rowId && steps[pos]?.text === note.stepText) return pos
  if (!note.unique || steps.some(s => s.rowId?.startsWith(original))) return -1
  const index = steps.findIndex(s => s.text === note.stepText)
  if (index === -1 || steps.some((s,i) => i !== index && s.text === note.stepText)) return -1
  return index
}
// On receipt of a new public snapshot, pin a previously anonymous step to its
// first confirmed stable ID. Keep historical text when later versions change.
export function reconcilePersonal(book, personal) {
  checkLibrary(personal, book.libraryId)
  const recipes = new Map(book.recipes.map(r => [r.id,r]))
  const entries = personal.entries.map(entry => {
    const recipe = recipes.get(entry.recipeId)
    if (!recipe) return entry
    const notes = entry.notes.map(n => {
      if (n.rowId) return n
      const index = matchStep(recipe,n)
      if (index === -1) return n.detached ? n : {...n,detached:true}
      const rowId = recipe.steps[index].rowId
      if (rowId) {
        const {detached,...other} = n
        return {...other,rowId}
      }
      if (n.step === index+1 && n.stepVersion === recipe.version) return n
      return {...n,step:index+1,stepVersion:recipe.version}
    })
    if (entry.title === recipe.title && notes.every((n,i) => n === entry.notes[i])) return entry
    return {...entry,title:recipe.title,notes}
  })
  return entries.every((e,i) => e === personal.entries[i]) ? personal : {...personal,entries}
}
const copies = values => values.map(value => ({...value}))
export function readerView(book, personal) {
  checkLibrary(personal, book.libraryId)
  const unmatched = new Map(personal.entries.map(e => [e.recipeId,e]))
  const recipes = book.recipes.map(recipe => {
    const entry = unmatched.get(recipe.id)
    unmatched.delete(recipe.id)
    const steps = recipe.steps.map(s => ({...s,myNotes:[]}))
    const unmatchedNotes = []
    for (const note of entry?.notes || []) {
      const i = matchStep(recipe,note)
      const destination = i === -1 ? unmatchedNotes : steps[i].myNotes
      destination.push({...note})
    }
    return {...recipe, steps, unmatchedNotes, favorite:entry?.favorite ?? false, records:copies(entry?.records || [])}
  })
  const orphaned = [...unmatched.values()].map(e => ({...e,notes:copies(e.notes),records:copies(e.records)}))
  return {...book, recipes, trash:[], orphaned}
}

function saveNote(recipe, entry, body) {
  const {step,targetText} = body
  const row = Number.isInteger(step) && recipe.steps[step-1]
  if (!row || targetText !== row.text || body.targetRowId !== undefined && body.targetRowId !== row.rowId)
    fail(409,'菜谱步骤已变化，请重新确认批注对应的步骤。')
  const transfer = body.action === 'recordToNote'
  const rec = transfer && entry.records.find(r => r.id === body.id)
  if (transfer && !rec) fail(404,'未找到这条个人实践记录。')
  if (transfer && !rec.note) fail(400,'请先填写实践心得。')
  const text = str(transfer ? rec.note : body.text,'我的批注',2000)
  if (transfer && entry.notes.some(n => n.text === text && matchStep(recipe,n) === step - 1))
    fail(400,'这一步已有相同的个人批注。')
  const updating = !transfer && body.id !== undefined && body.id !== ''
  const existing = updating && entry.notes.find(n => n.id === body.id)
  if (updating && !existing) fail(404,'未找到这条个人批注。')
  const note = {id:existing?.id ?? createId(body,entry.notes), text, step, stepText:row.text,
    stepVersion:recipe.version, rowId:row.rowId || '', unique:recipe.steps.filter(s => s.text === row.text).length === 1}
  return existing ? entry.notes.map(n => n === existing ? note : n) : [...entry.notes,note]
}

export function applyPersonal(book, personal, body) {
  checkLibrary(personal,book.libraryId)
  if (!record(body)) invalid()
  if (body.libraryId !== undefined && body.libraryId !== personal.libraryId)
    fail(409,'菜谱本已切换，请重新打开要编辑的菜谱。')
  const {action,id} = body
  if (!['favorite','saveRecord','removeRecord','recordToNote','saveMyNote','removeMyNote'].includes(action))
    fail(403,'普通用户只能修改自己的收藏、批注和实践记录。')
  const recipeId = action === 'favorite' ? id : body.recipeId
  const recipe = book.recipes.find(r => r.id === recipeId)
  const existing = personal.entries.find(e => e.recipeId === recipeId)
  // The owner can still discard private content after a public dish disappears.
  const deleting = action === 'removeRecord' || action === 'removeMyNote' || action === 'favorite' && body.favorite === false
  if (!recipe && !(existing && deleting)) fail(404,'这道公共菜谱已不在当前菜谱本中。')
  const entry = {recipeId,favorite:false,records:[],notes:[],...existing,title:recipe?.title ?? existing?.title}
  switch (action) {
    case 'favorite':
      if (typeof body.favorite !== 'boolean') fail(400,'请明确是否收藏。')
      if (recipe && recipe.version !== body.version) fail(409,'菜谱刚有更新，请重新核对。')
      entry.favorite = body.favorite
      break
    case 'saveRecord':
    case 'removeRecord': {
      // Reuse catalog validation and step snapshots, with the private records
      // substituted first. No data from the resulting catalog is ever persisted.
      const dish = recipe || {id:recipeId,version:1}
      const isolated = {recipes:[{...dish,records:entry.records}]}
      entry.records = editCatalog(isolated,body).recipes[0].records
      break
    }
    case 'recordToNote':
    case 'saveMyNote':
      entry.notes = saveNote(recipe,entry,body)
      break
    case 'removeMyNote':
      entry.notes = entry.notes.filter(n => n.id !== id)
      if (!existing || entry.notes.length === existing.notes.length) fail(404,'未找到这条个人批注。')
      break
  }
  const entries = personal.entries.filter(e => e.recipeId !== recipeId)
  if (entry.favorite || entry.notes.length || entry.records.length) entries.unshift(entry)
  return {...personal,entries}
}
