import { DEFAULT_BODY } from './defaults.mjs'

// 局域网 HTTP 页面没有 randomUUID，仍可使用 getRandomValues 生成条目编号。
export function randomUUID() {
  if (globalThis.crypto.randomUUID) return globalThis.crypto.randomUUID()
  const bytes=globalThis.crypto.getRandomValues(new Uint8Array(16))
  bytes[6]=(bytes[6]&15)|64
  bytes[8]=(bytes[8]&63)|128
  return Array.from(bytes,(b,i)=>([4,6,8,10].includes(i)?'-':'')+b.toString(16).padStart(2,'0')).join('')
}
// A create form keeps the same random ID across connection failures. The
// check runs inside the server's write queue, including for delayed retries.
export function createId({ requestId }, items, trash = []) {
  if (requestId === undefined) return randomUUID()
  if (typeof requestId !== 'string' || !/^(?:[a-f0-9]{32}|[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12})$/.test(requestId))
    fail(400, '新建请求编号不正确，请重新打开编辑页')
  if (items.some(x => x.id === requestId) || trash.some(x => x.id === requestId))
    fail(409, '这次新建请求已处理，请核对现有内容')
  return requestId
}
export const keepDays = 30
export const inTrash = entry => Date.parse(entry.deletedAt) + keepDays * 86400000 > Date.now()

const recommended = '官方推荐 · V2'

const baseCategories = [
  ['home', '家常菜', '🍳'], ['quick', '快手菜', '⚡'], ['staple', '主食', '🍚'],
  ['soup', '汤羹', '🥣'], ['baking', '烘焙', '🥐'], ['dessert', '甜品', '🍰'],
  ['drink', '饮品', '🍹'], ['other', '其他', '🍽️'],
]
const baseTips = [
  ['blanch', '焯水', '食材处理', '肉块冷水下锅，慢慢加热，让浮沫逐渐析出。捞起后沥干，下一步煎炒时不容易溅油。'],
  ['chicken', '鸡肉不柴', '食材处理', '把鸡胸肉逆着纹理切成厚薄一致的片。少量水分次抓入，再用薄薄一层淀粉上浆，炒熟后及时盛出。'],
  ['oil', '判断油温', '火候', '试着先放一小片擦干的食材。如果边缘冒出细密小泡，就可以开始煸炒了。不要等到油冒烟。'],
  ['thicken', '勾芡', '调味收汁', '先用冷水把淀粉调匀，下锅前再搅一次。沿锅边少量多次淋入，边倒边推匀，待汤汁能薄薄挂住食材就停。'],
  ['braise', '小火慢炖', '火候', '锅里保持微微冒泡就好。中途水不够，记得补热水。'],
  ['reduce', '收汁', '调味收汁', '最后几分钟开盖翻动食材，酱汁刚能裹住表面就关火。余温还会让汁变稠。'],
  ['garlic', '蒜末不发苦', '火候', '用小火把蒜末炒出香味，颜色微微发黄就放入主料，避免蒜末炒焦。'],
  ['noodles', '拌面不结团', '主食', '捞面前先留一小碗面汤。面条趁热拌酱，觉得太干时加一两勺面汤，边拌边调。'],
]
const difficultyList = ['简单', '适中', '挑战']
export class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status }
}
export function fail(status, message) { throw new HttpError(status, message) }
export function record(value) { return value !== null && typeof value === 'object' && !Array.isArray(value) }
export function str(value, name, max, optional = false) {
  if (optional && value == null) return ''
  if (typeof value !== 'string' || (!optional && !value.trim()) || value.length > max)
    fail(400, name + '应为' + (optional ? '最多' : '1 至 ') + max + ' 个字符')
  return value.trim()
}
function integer(value, name, max) {
  if (!Number.isSafeInteger(value) || value < 1 || value > max) fail(400, name + '应为 1 至 ' + max + ' 的整数')
  return value
}
function items(values, name, fn) {
  if (!Array.isArray(values) || !values.length || values.length > 100 || !values.every(record))
    fail(400, name + '应有 1 至 100 项')
  return rows(values, name, fn)
}
// 子项编号只在同一列表内唯一。旧文件仍可没有编号，不能用加载时的位置重写已有身份。
function rows(values, name, fn) {
  const seen = new Set()
  return values.map((item, i) => {
    if (item.rowId === undefined) return fn(item, i)
    if (typeof item.rowId !== 'string' || !/^[a-zA-Z0-9_-]{1,100}$/.test(item.rowId) || seen.has(item.rowId))
      fail(400, name + '的行编号无效或重复')
    seen.add(item.rowId)
    return { ...fn(item, i), rowId: item.rowId }
  })
}
export function checkUrl(raw, name) {
  let u
  try { u = new URL(raw) } catch { fail(400, '请填写完整的' + name) }
  if (!/^https?:\/\//i.test(raw) || !u.hostname || u.username || u.password || /[\s\\\x00-\x1f\x7f]/.test(raw))
    fail(400, name + '需为不含登录信息的 HTTP 或 HTTPS 地址')
  return u
}
function categoryFields(item) {
  const name = str(item.name, '分类名称', 30)
  if (['全部', '未分类'].includes(name)) fail(400, '「全部」和「未分类」为系统保留名称，请换一个名字')
  return { name, icon: str(item.icon, '分类图标', 16, true) }
}
function sourceFields(item, old) {
  const source = Object.hasOwn(item, 'source') ? item.source : old?.source
  if (source === undefined || source === '') return {}
  if (!['video', 'model', 'personal'].includes(source)) fail(400, '注解来源无效，请选择视频、模型或个人')
  return { source }
}
function tipFields(item, old) {
  return { title: str(item.title, '注解标题', 80), group: str(item.group, '注解分组', 30, true),
    text: str(item.text, '注解内容', 2000), ...sourceFields(item, old) }
}
function idList(ids, available, name) {
  if (!Array.isArray(ids) || ids.length > available.length || new Set(ids).size !== ids.length)
    fail(400, name + '列表无效或包含重复项')
  const known = new Set(available.map(item => item.id))
  if (!ids.every(id => known.has(id))) fail(400, name + '不存在，请刷新后再试')
  return ids.slice()
}
function categoriesFor(data, categories, old) {
  if (Object.hasOwn(data, 'categoryIds')) return idList(data.categoryIds, categories, '分类')
  if (old && (data.category === undefined || data.category === old.category)) return old.categoryIds
  if (data.category === '' || data.category === undefined) return []
  const exact = categories.find(c => c.name === data.category)
  if (exact) return [exact.id]
  // 旧版及视频草稿仍使用预设名称。重命名后沿用原 ID，已被删除的分类不自动复活。
  const original = baseCategories.find(([, name]) => name === data.category)
  if (!original) fail(400, '分类不正确')
  return categories.some(c => c.id === original[0]) ? [original[0]] : []
}
function categoryName(ids, categories) {
  return categories.find(c => c.id === ids[0])?.name ?? ''
}
function stepNotes(input, tips, oldNotes) {
  if (input === undefined) return []
  if (!Array.isArray(input) || input.length > 20 || !input.every(record)) fail(400, '每一步最多添加 20 条注解')
  return rows(input, '步骤注解', (note, i) => {
    if (Object.hasOwn(note, 'tipId')) {
      if (!tips.some(tip => tip.id === note.tipId)) fail(400, '关联的通用注解不存在，请刷新后再编辑')
      return { tipId: note.tipId }
    }
    const title = str(note.title, '注解标题', 80, true)
    const text = str(note.text, '注解内容', 2000)
    const old = note.rowId ? oldNotes?.find(n => n.rowId === note.rowId) : oldNotes?.[i]
    // 旧客户端重存原步骤时可能遗漏来源。只有同位置且内容未变时沿用，空串显式清除。
    const previous = old?.title === title && old.text === text ? old : undefined
    return { title, text, ...sourceFields(note, previous) }
  })
}
function jpegPhoto(value) {
  const prefix = 'data:image/jpeg;base64,'
  const photo = str(value, '实践照片', 500_000, true)
  if (!photo) return ''
  const encoded = photo.slice(prefix.length)
  if (!photo.startsWith(prefix) || encoded.length % 4 || !/^\/9j\/[A-Za-z0-9+/]+={0,2}$/.test(encoded))
    fail(400, '实践照片应为 JPEG 图片')
  let bytes
  try { bytes = atob(encoded) } catch { fail(400, '实践照片格式错误') }
  if (bytes.charCodeAt(bytes.length-2) !== 0xff || bytes.charCodeAt(bytes.length-1) !== 0xd9) fail(400, '实践照片数据不完整')
  return photo
}
export function recordFields(data) {
  const { date, step } = data
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date) || date.startsWith('0000') ||
      !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date)
    fail(400, '请填写有效的实践日期')
  if (!Number.isInteger(step) || step < 0 || step > 100) fail(400, '请选择整道菜或有效的步骤')
  const stepText = step === 0 ? '' : str(data.stepText, '实践时的步骤', 2000)
  return {
    date, rating: integer(data.rating, '评分', 5), note: str(data.note, '实践心得', 2000, true),
    photo: jpegPhoto(data.photo), step, stepText,
  }
}
function currentStep(recipe, body) {
  const index = integer(body.step, '目标步骤', recipe.steps.length) - 1
  const target = recipe.steps[index]
  if (Object.hasOwn(body, 'targetText') && body.targetText !== target.text)
    fail(409, '所选步骤已变动，请核对最新内容后重新选择')
  return target
}
function practiceChange(recipe, body, tips) {
  const { action, id } = body
  const { records, steps } = recipe
  if (action === 'saveRecord') {
    const existing = id === undefined || id === '' ? null : selected(records, id, '实践记录')
    const step = body.step === undefined ? (existing?.step ?? 0) : body.step
    // 普通编辑保留当时的步骤。显式选择新目标并核对原文时，才更新快照。
    let stepText = ''
    if (step !== 0) {
      stepText = existing?.step === step && !Object.hasOwn(body, 'targetText')
        ? existing.stepText : currentStep(recipe, { ...body, step }).text
    }
    const fields = recordFields({
      date: body.date, rating: body.rating, step, stepText,
      note: body.note === undefined ? existing?.note : body.note,
      photo: body.photo === undefined ? existing?.photo : body.photo,
    })
    const item = { id: existing?.id ?? createId(body, records), ...fields }
    return { records: existing ? records.map(r => r === existing ? item : r) : [item, ...records] }
  }
  const item = selected(records, id, '实践记录')
  if (action === 'removeRecord') return { records: records.filter(r => r !== item) }
  if (!item.note) fail(400, '先写下实践心得，再转换为步骤注解')
  const target = currentStep(recipe, body)
  if (item.step && target.text !== item.stepText && !Object.hasOwn(body, 'targetText'))
    fail(409, '目标步骤与实践时的内容不同，请确认要写入的步骤')
  const duplicate = target.notes.some(note => {
    const content = note.tipId ? tips.find(t => t.id === note.tipId) : note
    return content?.source === 'personal' && content.text === item.note
  })
  if (duplicate) fail(400, '这一步已有相同的个人注解')
  if (target.notes.length >= 20) fail(400, '这一步已有 20 条注解，请先整理后再添加')
  const note = { title: item.date + ' 实践心得', text: item.note, source: 'personal',
    ...(target.rowId ? { rowId: randomUUID() } : {}) }
  return { steps: steps.map(s => s === target ? { ...s, notes: [...s.notes, note] } : s) }
}
export function recipeFields(data, { categories, tips }, old) {
  if (!record(data)) fail(400, '请填写菜谱')
  const title = str(data.title, '菜名', 80)
  const categoryIds = categoriesFor(data, categories, old)
  if (!difficultyList.includes(data.difficulty)) fail(400, '难度不正确')
  const minutes = integer(data.minutes, '用时', 10080)
  const servings = integer(data.servings, '人数', 999)
  const ingredients = items(data.ingredients, '食材', item => ({
    name: str(item.name, '食材名称', 80), amount: str(item.amount, '食材用量', 80, true),
  }))
  const steps = items(data.steps, '步骤', (item, i) => ({
    text: str(item.text, '步骤说明', 2000), note: str(item.note, '步骤标注', 2000, true),
    notes: stepNotes(item.notes, tips, old?.steps[i]?.text === item.text ? old?.steps[i]?.notes : undefined),
  }))
  if (old && data.steps.every(s => !Object.hasOwn(s, 'notes')) &&
      old.steps.some(s => s.notes.length)) {
    if (steps.length !== old.steps.length || steps.some((s, i) => s.text !== old.steps[i].text))
      fail(409, '这道菜含新版注解，请刷新页面后再调整步骤')
    steps.forEach((s, i) => { s.notes = old.steps[i].notes })
  }
  const sourceUrl = str(data.sourceUrl, '来源链接', 4096, true)
  if (sourceUrl) checkUrl(sourceUrl, '来源链接')
  const cover = str(data.cover, '封面', 2_000_000, true)
  if (cover && !/^\/images\/[a-z0-9-]+\.webp$/.test(cover)) {
    const prefix = 'data:image/jpeg;base64,'
    const encoded = cover.slice(prefix.length)
    if (!cover.startsWith(prefix) || encoded.length % 4 || !/^\/9j\/[A-Za-z0-9+/]+={0,2}$/.test(encoded))
      fail(400, '封面应为 JPEG 图片')
  }
  return { title, categoryIds, category: categoryName(categoryIds, categories), minutes, servings, difficulty: data.difficulty,
    ingredients, steps, sourceUrl, cover, favorite: data.favorite === true }
}
function loadRecipes(input, examples, catalog) {
  if (!Array.isArray(input)) fail(400, '菜谱文件格式错误')
  const ids = new Set()
  const now = new Date().toISOString()
  return input.map(raw => {
    const fields = recipeFields(raw, catalog)
    const id = examples ? raw.id ?? randomUUID() : raw.id
    if (typeof id !== 'string' || !/^[a-zA-Z0-9_-]{1,100}$/.test(id) || ids.has(id)) fail(400, '菜谱编号重复或无效')
    ids.add(id)
    const version = integer(examples ? raw.version ?? 1 : raw.version, '版本', Number.MAX_SAFE_INTEGER)
    const createdAt = examples ? raw.createdAt ?? now : raw.createdAt
    const updatedAt = examples ? raw.updatedAt ?? createdAt : raw.updatedAt
    if (![createdAt, updatedAt].every(d => typeof d === 'string' && Number.isFinite(Date.parse(d))))
      fail(400, '菜谱日期无效')
    const records = raw.records === undefined ? [] : readItems(raw.records, recordFields, Number.MAX_SAFE_INTEGER, '实践记录')
    return { id, version, createdAt, updatedAt, ...fields, records }
  })
}

function readItems(items, fields, limit, name) {
  if (!Array.isArray(items) || items.length > limit) fail(400, name + '格式不正确或数量超限')
  const ids = new Set()
  return items.map(item => {
    if (!record(item) || typeof item.id !== 'string' || !/^[a-zA-Z0-9_-]{1,100}$/.test(item.id) || ids.has(item.id))
      fail(400, name + '编号无效或重复')
    ids.add(item.id)
    return { id: item.id, ...fields(item) }
  })
}
function checkCategoryNames(categories) {
  if (new Set(categories.map(c => c.name.toLowerCase())).size !== categories.length)
    fail(400, '分类名称已存在，请换一个名字')
}
function promptText(value, label, max, multiline = false, optional = false) {
  if (value === undefined && optional) return ''
  const cleaned = str(value, label, max, optional)
  const control = multiline ? /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/ : /[\x00-\x1f\x7f-\x9f]/
  if (typeof value !== 'string' || control.test(value) || /[\u202a-\u202e\u2066-\u2069]/.test(value))
    fail(400, label + '含有不支持的控制字符')
  return cleaned
}
function templateFields(item) {
  const name = promptText(item.id === 'default' && item.name === undefined ? recommended : item.name, '模板名称', 30)
  if (item.id === 'default' && name !== recommended) fail(400, '官方推荐模板的名称固定，修改名称请另存为新模板')
  return { name, body: promptText(item.body, '模板正文', 12000, true) }
}
function checkTemplates(templates, activeId) {
  if (!templates.some(t => t.id === 'default') || !templates.some(t => t.id === activeId))
    fail(400, '缺少官方推荐模板或当前模板')
  if (new Set(templates.map(t => t.name.normalize('NFKC').toLowerCase())).size !== templates.length)
    fail(400, '已有同名模板，请换一个名称')
  return { activeId, templates }
}
function readPromptSettings(value) {
  if (value === undefined) return {
    activeId: 'default', templates: [{ id: 'default', name: recommended, body: DEFAULT_BODY }],
  }
  if (!record(value)) fail(400, '提示词设置无效')
  return checkTemplates(readItems(value.templates, templateFields, 31, '提示词模板'), value.activeId)
}
function editPromptSettings({ templates, activeId }, request) {
  const { id, action } = request
  if (action === 'savePrompt') {
    if ((id === undefined || id === '') && templates.length >= 31) fail(400, '自定义提示词模板最多 30 套')
    const updated = saveItem(templates, request, templateFields, 31, '提示词模板')
    return checkTemplates(updated, id || updated[0].id)
  }
  selected(templates, id, '提示词模板')
  if (action === 'usePrompt') return { activeId: id, templates }
  if (id === 'default') fail(400, '官方推荐模板不可删除')
  return { activeId: id === activeId ? 'default' : activeId, templates: templates.filter(t => t.id !== id) }
}
export function promptRequest({ activeId, templates }, request) {
  const active = templates.find(t => t.id === activeId)
  // 客户端快照仅用于检查版本，绝不直接用于模型请求。
  if ((Object.hasOwn(request, 'promptId') && request.promptId !== active.id) ||
      (Object.hasOwn(request, 'promptBody') && request.promptBody !== active.body))
    fail(409, '当前提示词已在其他页面修改，请刷新后核对模板再提交')
  const extra = promptText(request.extra, '本次要求', 1000, true, true)
  return { promptBody: active.body, extra }
}
export function loadCatalog(raw, examples = false) {
  const legacy = Array.isArray(raw)
  if (!legacy && (!record(raw) || raw.schema !== 2)) fail(400, '不支持的菜谱文件格式')
  const categories = legacy ? baseCategories.map(([id, name, icon]) => ({ id, name, icon }))
    : readItems(raw.categories, categoryFields, 200, '分类')
  checkCategoryNames(categories)
  const tips = legacy ? baseTips.map(([id, title, group, text]) => ({ id, title, group, text }))
    : readItems(raw.tips, tipFields, 2000, '通用注解')
  const recipes = loadRecipes(legacy ? raw : raw.recipes, examples, { categories, tips })
  const known = new Set(recipes.map(r => r.id))
  const trash = readItems(raw.trash === undefined ? [] : raw.trash, item => {
    if (!record(item.recipe) || item.recipe.id !== item.id || known.has(item.id) ||
        !Number.isSafeInteger(item.index) || item.index < 0 ||
        typeof item.deletedAt !== 'string' || !Number.isFinite(Date.parse(item.deletedAt)))
      fail(400, '回收站条目无效或与现有菜谱重复')
    if (item.deletionId !== undefined && (typeof item.deletionId !== 'string' || !/^[a-zA-Z0-9_-]{1,100}$/.test(item.deletionId)))
      fail(400, '删除事件编号无效')
    const [recipe] = loadRecipes([availableCategories(item.recipe, categories)], false, { categories, tips })
    return { recipe: freezeNotes(recipe, tips), index: item.index, deletedAt: new Date(item.deletedAt).toISOString(),
      ...(item.deletionId ? { deletionId:item.deletionId } : {}) }
  }, Number.MAX_SAFE_INTEGER, '回收站').filter(inTrash)
  const result = { schema: 2, recipes, categories, tips, promptSettings: readPromptSettings(raw.promptSettings), trash }
  if (raw.libraryId !== undefined) {
    if (typeof raw.libraryId !== 'string' || !/^[a-zA-Z0-9_-]{1,100}$/.test(raw.libraryId)) fail(400, '菜谱库编号无效')
    result.libraryId = raw.libraryId
  }
  return result
}
function availableCategories(recipe, categories) {
  if (!Array.isArray(recipe.categoryIds)) fail(400, '回收站分类无效')
  const categoryIds = recipe.categoryIds.filter(id => categories.some(c => c.id === id))
  return { ...recipe, categoryIds, category: categoryName(categoryIds, categories) }
}
function freezeNotes(recipe, tips) {
  return { ...recipe, steps: recipe.steps.map(step => ({ ...step, notes: step.notes.map(note => {
    if (!note.tipId) return note
    const tip = selected(tips, note.tipId, '通用注解')
    return { title: tip.title, text: tip.text, ...sourceFields(tip), ...(note.rowId ? { rowId: note.rowId } : {}) }
  }) })) }
}

function selected(items, id, label) {
  const item = items.find(x => x.id === id)
  if (!item) fail(404, label + '不存在，请刷新后再试')
  return item
}
function saveItem(items, data, fields, limit, label) {
  if (data.id !== undefined && data.id !== '') {
    const item = selected(items, data.id, label)
    const next = fields(data, item)
    return items.map(x => x === item ? { id: item.id, ...next } : x)
  }
  if (items.length >= limit) fail(400, label + '最多可添加 ' + limit + ' 个')
  return [{ id: createId(data, items), ...fields(data) }, ...items]
}
function order(items, ids, label) {
  const sequence = idList(ids, items, label)
  if (sequence.length !== items.length) fail(400, '排序需要包含全部' + label)
  const references = new Map(items.map(item => [item.id, item]))
  return sequence.map(id => references.get(id))
}
function selectRecipes(ids, recipes) {
  const selection = new Set(idList(ids, recipes, '菜谱'))
  if (!selection.size) fail(400, '请至少选择一道菜')
  return selection
}

// 所有变更均生成新快照。写入失败时仍可继续使用未修改的旧数据。
export function editCatalog(catalog, body) {
  catalog = { ...catalog, trash: (catalog.trash || []).filter(inTrash) }
  const { recipes, categories, tips } = catalog
  const { action, id, ids } = body
  const updatedAt = new Date().toISOString()
  const update = (recipe, fields = {}) => ({
    ...recipe, ...fields, version: recipe.version + 1, updatedAt,
  })
  switch (action) {
    case 'addStepNote':
    case 'deleteStepNote': {
      const recipe = selected(recipes, body.recipeId, '菜谱')
      const step = recipe.steps[body.stepIndex]
      if (recipe.version !== body.version || !Number.isInteger(body.stepIndex) || !step ||
          step.text !== body.stepText || (step.rowId || '') !== body.stepId)
        fail(409, '步骤已变化，请核对后重新操作')
      let changed
      if (action === 'addStepNote') {
        const note = {rowId:createId(body, step.notes.map(n=>({id:n.rowId}))), title:'', text:body.text, source:'personal'}
        changed = {...step, notes:stepNotes([...step.notes,note], tips)}
      } else if (body.noteIndex === -1) {
        if (!step.note || step.note !== body.expected) fail(409,'批注已变化，请核对后再删除')
        changed = {...step, note:''}
      } else {
        const i = body.noteIndex
        if (!Number.isInteger(i) || !step.notes[i] || JSON.stringify(step.notes[i]) !== JSON.stringify(body.expected))
          fail(409,'批注已变化，请核对后再删除')
        changed = {...step, notes:step.notes.filter((_,j)=>j!==i)}
      }
      const next = update(recipe,{steps:recipe.steps.map(s=>s===step?changed:s)})
      return {...catalog, recipes:recipes.map(r=>r===recipe?next:r)}
    }
    case 'favorite': {
      const recipe = selected(recipes, id, '菜谱')
      if (recipe.version !== body.version) fail(409, '这道菜已有更新，请重新核对收藏')
      if (typeof body.favorite !== 'boolean') fail(400, '请明确选择是否收藏')
      const next = update(recipe, { favorite: body.favorite })
      return { ...catalog, recipes: recipes.map(r => r === recipe ? next : r) }
    }
    case 'saveRecord':
    case 'removeRecord':
    case 'recordToNote': {
      const recipe = selected(recipes, body.recipeId, '菜谱')
      const next = update(recipe, practiceChange(recipe, body, tips))
      return { ...catalog, recipes: recipes.map(r => r === recipe ? next : r) }
    }
    case 'savePrompt':
    case 'usePrompt':
    case 'removePrompt':
      return { ...catalog, promptSettings: editPromptSettings(catalog.promptSettings, body) }
    case 'saveCategory': {
      const next = saveItem(categories, body, categoryFields, 200, '分类')
      checkCategoryNames(next)
      return { ...catalog, categories: next, recipes: recipes.map(r =>
        r.categoryIds.includes(id) ? update(r, { category: categoryName(r.categoryIds, next) }) : r) }
    }
    case 'removeCategory': {
      selected(categories, id, '分类')
      const next = categories.filter(c => c.id !== id)
      return { ...catalog, categories: next, recipes: recipes.map(r => {
        if (!r.categoryIds.includes(id)) return r
        const assigned = r.categoryIds.filter(c => c !== id)
        return update(r, { categoryIds: assigned, category: categoryName(assigned, next) })
      }) }
    }
    case 'orderCategories':
      return { ...catalog, categories: order(categories, ids, '分类') }
    case 'assign': {
      const selection = selectRecipes(ids, recipes)
      const incoming = idList(body.categoryIds, categories, '分类')
      const { mode = 'replace' } = body
      if (!['add', 'replace'].includes(mode)) fail(400, '请选择追加分类或覆盖分类')
      return { ...catalog, recipes: recipes.map(r => {
        if (!selection.has(r.id)) return r
        const categoryIds = mode === 'add' ? [...new Set([...r.categoryIds, ...incoming])] : incoming
        if (categoryIds.length === r.categoryIds.length && categoryIds.every((id, i) => id === r.categoryIds[i])) return r
        return update(r, { categoryIds, category: categoryName(categoryIds, categories) })
      }) }
    }
    case 'deleteRecipes': {
      const selection = selectRecipes(ids, recipes)
      const removed = recipes.flatMap((r, index) => selection.has(r.id)
        ? [{ id: r.id, recipe: freezeNotes(r, tips), index, deletedAt: updatedAt, deletionId: randomUUID() }] : [])
      return { ...catalog, recipes: recipes.filter(r => !selection.has(r.id)), trash: [...removed, ...catalog.trash] }
    }
    case 'restoreRecipe':
    case 'purgeRecipe': {
      const item = selected(catalog.trash, id, '回收站中的菜谱')
      const trash = catalog.trash.filter(r => r.id !== id)
      if (action === 'purgeRecipe') return { ...catalog, trash }
      const next = recipes.slice()
      next.splice(item.index, 0, update(availableCategories(item.recipe, categories)))
      return { ...catalog, trash, recipes: next }
    }
    case 'orderRecipes':
      return { ...catalog, recipes: order(recipes, ids, '菜谱') }
    case 'saveTip':
    case 'removeTip': {
      const removing = action === 'removeTip'
      const tip = removing ? selected(tips, id, '通用注解') : null
      const next = removing ? tips.filter(t => t.id !== id) : saveItem(tips, body, tipFields, 2000, '通用注解')
      if (id === undefined || id === '') return { ...catalog, tips: next }
      return { ...catalog, tips: next, recipes: recipes.map(r => {
        const matches = note => note.tipId === id
        if (!r.steps.some(s => s.notes.some(matches))) return r
        if (!removing) return update(r)
        return update(r, { steps: r.steps.map(s => ({ ...s, notes: s.notes.map(note =>
          matches(note) ? { title: tip.title, text: tip.text, ...sourceFields(tip),
            ...(note.rowId ? { rowId: note.rowId } : {}) } : note) })) })
      }) }
    }
    default: fail(400, '不支持该管理操作')
  }
}
