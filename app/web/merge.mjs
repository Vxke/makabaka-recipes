/*
 * Three-way merge of schema-2 snapshots. No IO, random values or wall clock:
 * the same input and resolutions always produce the same copy IDs and order.
 * A result with unresolved conflicts is a PREVIEW. Call again with choices.
 */
const mapById = values => new Map(values.map(x => [x.id, x]))
const ids = values => values.map(x => x.id)
const unique = values => [...new Set(values)]
export const same = (a, b) => {
  if (a === b) return true
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false
  const keys = Object.keys(a)
  return keys.length === Object.keys(b).length && keys.every(key => Object.hasOwn(b, key) && same(a[key], b[key]))
}
const unchanged = (b, l, r) => same(l, r) || same(l, b) || same(b, r)
const agreed = (b, l, r) => same(l, b) || same(l, r) ? r : l
const compact = (value, limit = 115) => {
  const str = String(value).replace(/data:image\/[^\s]+/gi, '（图片）').replace(/\s+/g, ' ').trim()
  return str.length > limit ? str.slice(0, limit - 1) + '…' : str
}
const sourceNames = { model: '模型补充', video: '视频提到', personal: '个人备注' }
const descriptions = {
  title: '菜名', minutes: '用时', servings: '人数', difficulty: '难度', sourceUrl: '来源链接',
  favorite: '收藏', cover: '封面', date: '日期', rating: '评分', photo: '实践照片', note: '备注',
  name: '名称', icon: '图标', body: '正文', amount: '用量', text: '内容', group: '分组', source: '来源'
}
function describe(x, key = '') {
  if (x === undefined || x === null) return '无'
  if (key === 'photo' || key === 'cover' || typeof x === 'string' && x.startsWith('data:image/')) {
    return !x ? '无图片' : x.startsWith('data:') ? '自选图片（约 ' + Math.ceil(x.length * .75 / 1024) + ' KB）' : '示例封面'
  }
  if (key === 'sourceUrl') return compact(x.split(/[?#]/)[0]) || '无链接'
  if (key === 'source') return sourceNames[x] || '未标来源'
  if (typeof x === 'boolean') return x ? '已收藏' : '未收藏'
  if (typeof x !== 'object') return compact(x) || '空白'
  if (Array.isArray(x)) return compact(x.map(v => describe(v)).join('、')) || '无'
  if (x.recipe) return (x.removed ? '回收站 · ' : '在库 · ') + compact(x.recipe.title)
  if (x.tipId) return '关联注解 ' + compact(x.tipId)
  if (x.date) return compact([x.date, x.rating + ' 分', x.note, x.photo ? '含照片' : ''].filter(Boolean).join(' · '))
  if (x.step !== undefined) return x.step ? '第 ' + x.step + ' 步 · ' + compact(x.stepText) : '整道菜'
  return compact([x.title || x.name, x.icon, x.amount, x.text, x.note, x.body, x.group].filter(Boolean).join(' · ')) || '无'
}
function snippets(key, values) {
  if (['text', 'body', 'note'].includes(key) && values.every(x => typeof x === 'string')) {
    let i = 0
    while (i < values[0].length && values.every(x => x[i] === values[0][i])) i++
    if (i > 55) return values.map(x => '…' + (compact(x.slice(i - 24)) || '空白'))
  }
  return values.map(x => describe(x, key))
}

// Collect conflicts per recipe, not per scalar. Choosing both therefore makes
// exactly one extra recipe even if three different steps need resolution.
function context(side) {
  const issues = []
  function conflict(label, b, l, r, key) {
    issues.push({ label, texts: snippets(key, [b, l, r]) })
    return side === 'local' ? l : r
  }
  function field(name, b, l, r, key) {
    return unchanged(b, l, r) ? agreed(b, l, r) : conflict(name, b, l, r, key)
  }
  const summary = index => issues.slice(0, 4).map(x => x.plain ? x.texts[index] : x.label + ' · ' + x.texts[index]).join('\n') +
    (issues.length > 4 ? '\n另有 ' + (issues.length - 4) + ' 处差异' : '')
  return { side, issues, conflict, field, summary }
}
function fields(ctx, b, l, r, names, prefix = '') {
  const out = {}
  for (const name of names) {
    const value = ctx.field(prefix + descriptions[name], b[name], l[name], r[name], name)
    if (value !== undefined) out[name] = value
  }
  return out
}

// Reconcile independent reorders by applying the union of pairwise reversals.
// A cycle means the new positions are incompatible. New items are added next
// to their closest following anchor, preserving order within each source.
function overlayOrder(main, extra) {
  const seen = new Set(main)
  const before = new Map()
  let anchor = null
  for (let i = extra.length - 1; i >= 0; i--) {
    const id = extra[i]
    if (seen.has(id)) { anchor = id; continue }
    if (!before.has(anchor)) before.set(anchor, [])
    before.get(anchor).push(id)
  }
  const out = []
  for (const id of main) {
    if (before.has(id)) for (const x of before.get(id).reverse()) out.push(x)
    out.push(id)
  }
  if (before.has(null)) for (const x of before.get(null).reverse()) out.push(x)
  return out
}
function compatibleOrder(b, l, r) {
  if (unchanged(b, l, r)) return agreed(b, l, r)
  if (b.length > 2500) return null
  const li = new Map(l.map((id, i) => [id, i])), ri = new Map(r.map((id, i) => [id, i]))
  const degree = b.map(() => 0)
  for (let i = 0; i < b.length; i++) {
    for (let j = i + 1; j < b.length; j++) {
      const reverse = li.get(b[i]) > li.get(b[j]) || ri.get(b[i]) > ri.get(b[j])
      degree[reverse ? i : j]++
    }
  }
  // A complete directed order is acyclic iff all its ranks are distinct.
  if (new Set(degree).size !== b.length) return null
  const order = []
  b.forEach((id, i) => { order[degree[i]] = id })
  return order
}
function order(b, l, r, keep, resolve) {
  const ls = new Set(l), rs = new Set(r)
  const shared = b.filter(id => keep.has(id) && ls.has(id) && rs.has(id))
  const anchors = new Set(shared)
  const left = l.filter(id => anchors.has(id)), right = r.filter(id => anchors.has(id))
  const base = compatibleOrder(shared, left, right) || resolve(shared, left, right)
  const add = (list, more) => overlayOrder(list, more.filter(id => keep.has(id)))
  return add(add(add(base, r), l), [...keep])
}

// Ordered, anonymous entries (steps, ingredients, extra notes) have no IDs.
// Align insertions/deletions to the baseline using the shortest edit script.
// If a recognizable old entry moved, don't attach a change to the wrong step.
function align(base, side, knownInsertions = []) {
  const n = base.length, m = side.length
  const cost = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1))
  const extra = new Set(side.filter(y => knownInsertions.some(x => same(x,y)) && !base.some(x => same(x,y))))
  function match(x,y){
    if(same(x,y))return 0
    if(extra.has(y))return 7
    if(x.text&&x.text===y.text || x.name&&x.name===y.name)return 1
    if(x.title&&x.title===y.title || x.note&&x.note===y.note || x.amount&&x.amount===y.amount)return 2
    return 4
  }
  for (let i = n; i >= 0; i--) for (let j = m; j >= 0; j--) {
    if (i === n) cost[i][j] = 3 * (m - j)
    else if (j === m) cost[i][j] = 3 * (n - i)
    else cost[i][j] = Math.min(cost[i+1][j+1] + match(base[i],side[j]), 3 + cost[i+1][j], 3 + cost[i][j+1])
  }
  const slots = Array(n), gaps = Array.from({ length: n + 1 }, () => [])
  let i = 0, j = 0
  while (i < n || j < m) {
    if (i < n && j < m && cost[i][j] === cost[i+1][j+1] + match(base[i], side[j])) slots[i++] = side[j++]
    else if (j < m && cost[i][j] === cost[i][j+1] + 3) gaps[i].push(side[j++])
    else i++
  }
  const moved = base.some((x, k) => !same(x, slots[k]) && side.some(y => same(y, x)) &&
    base.filter(v => same(x, v)).length === 1)
  return { slots, gaps, moved }
}
function unionAdditions(l, r) {
  if (!l.length || !r.length) return l.length ? l : r
  // Keep each side's intentional duplicates, but avoid doubling the exact
  // same additions when a successful sync response was lost.
  const available = r.slice(), extra = []
  for (const a of l) {
    const i = available.findIndex(b => same(a, b))
    if (i < 0) extra.push(a)
    else available.splice(i, 1)
  }
  return [...r, ...extra]
}
const rowKey = row => row.tipId ? 'tip:'+row.tipId : row.name !== undefined ? 'name:'+row.name : 'text:'+row.text
const originalId = (version, i) => 'orig_' + version + '_' + i

// Editors carry immutable IDs through reorders. A legacy peer may send only
// text. Recover that side's identity solely from a unique, unchanged anchor,
// never from the current position of a changed row.
function identified(ctx, label, b, l, r, min, max, combine, version) {
  const uncertain = () => ctx.conflict(label + '对应关系不明确，请核对', b, l, r)
  const base = b.map((v,i)=>v.rowId?v:{...v,rowId:originalId(version,i)})
  const keys = rows => rows.map(v=>v.rowId)
  const known = new Map(base.map((v,i)=>[v.rowId,i]))
  if (known.size!==base.length) return uncertain()
  function identify(rows) {
    const seen=new Set(), result=[]
    for(const row of rows){
      let id=row.rowId
      if(!id){
        const matches=base.filter(x=>rowKey(x)===rowKey(row))
        if(matches.length!==1)return
        id=matches[0].rowId
      }else if(id.startsWith('orig_')&&!known.has(id))return
      if(seen.has(id))return
      seen.add(id)
      result.push(row.rowId?row:{...row,rowId:id})
    }
    return result
  }
  const left=identify(l),right=identify(r)
  if(!left||!right)return uncertain()
  const [lm,rm]=[left,right].map(rows=>new Map(rows.map(row=>[row.rowId,row])))
  const keep=new Map()
  for(const id of unique([...rm.keys(),...lm.keys()])){
    const i=known.get(id),a=base[i],x=lm.get(id),y=rm.get(id)
    let item
    if(unchanged(a,x,y))item=agreed(a,x,y)
    else if(!a||!x||!y)item=ctx.conflict(label+' '+(a?i+1:'新增项')+' 删除或修改',a,x,y)
    else item={...combine(a,x,y,i),rowId:id}
    if(item)keep.set(id,item)
  }
  if(keep.size<min||keep.size>max)return ctx.conflict(label+'合并后数量超限',b,l,r)
  const sorted=order(keys(base),keys(left),keys(right),new Set(keep.keys()),(a,x,y)=>{
    ctx.conflict(label+'顺序',b,l,r)
    return ctx.side==='local'?x:y
  })
  return sorted.map(id=>keep.get(id))
}
function sequence(ctx, label, b, l, r, min, max, combine, version) {
  if (unchanged(b, l, r)) return agreed(b, l, r)
  if ([b,l,r].some(list=>list.some(v=>v.rowId))) return identified(ctx,label,b,l,r,min,max,combine,version)
  let left = align(b, l), right = align(b, r)
  // An earlier successful merge can contain both a deletion and an insertion.
  // In that case length alone makes a matching new row look like a rewrite.
  const addedLeft = left.gaps.flat(), addedRight = right.gaps.flat()
  if(addedLeft.some(x=>right.slots.some(y=>same(x,y))))right = align(b,r,addedLeft)
  if(addedRight.some(x=>left.slots.some(y=>same(x,y))))left = align(b,l,addedRight)
  // Old anonymous rows cannot be safely matched when multiple names or
  // instructions changed, or a move is hidden by edits to the other fields.
  function ambiguous(side, rows){
    const keys=rows.map(rowKey)
    let rewrites=0,removed=false
    for(let i=0;i<b.length;i++){
      const old=rowKey(b[i]),row=side.slots[i]
      if(!row||rowKey(row)!==old){
        if(keys.includes(old))return true
        if(row)rewrites++
        else removed=true
      }
    }
    if(!same(b,rows)&&new Set(b.map(rowKey)).size!==b.length)return true
    return rewrites>1||rewrites&&(removed||side.gaps.some(gap=>gap.length))
  }
  if (left.moved || right.moved || ambiguous(left,l) || ambiguous(right,r))
    return ctx.conflict(label + '顺序或内容不明确，请核对', b, l, r)
  // Once a baseline row disappears, its before/after gaps are the same
  // location. Coalesce them before comparing the inserted rows on retry.
  for(let i=0;i<b.length;i++){
    const x=left.slots[i],y=right.slots[i]
    if((!x||!y)&&unchanged(b[i],x,y)){
      for(const {gaps} of [left,right]){
        gaps[i+1]=[...gaps[i],...gaps[i+1]]
        gaps[i]=[]
      }
    }
  }
  const out = []
  for (let i = 0; i <= b.length; i++) {
    out.push(...unionAdditions(left.gaps[i], right.gaps[i]))
    if (i === b.length) break
    const a = b[i], x = left.slots[i], y = right.slots[i]
    const item = unchanged(a, x, y) ? agreed(a, x, y) :
      !x || !y ? ctx.conflict(label + ' ' + (i + 1) + ' 删除与修改', a, x, y) : combine(a, x, y, i)
    if (item !== undefined) out.push(item)
  }
  if (out.length < min || out.length > max) return ctx.conflict(label + '合并后数量超限', b, l, r)
  return out
}
function memo(ctx, label, b, l, r) {
  if (unchanged(b, l, r)) return agreed(b, l, r)
  // A newly appended line is independent; incompatible rewrites still need
  // explicit resolution. Never join different rewrites just by concatenating.
  if (b && l.startsWith(b + '\n') && r.startsWith(b + '\n')) {
    const joined = [b, ...unionAdditions(l.slice(b.length+1).split('\n'), r.slice(b.length+1).split('\n'))].join('\n')
    if (joined.length <= 2000) return joined
  }
  return ctx.conflict(label, b, l, r, 'note')
}
function mergeSteps(ctx, b, l, r, version) {
  return sequence(ctx, '步骤', b, l, r, 1, 100, (a, x, y, i) => {
    const step = '第 ' + (i + 1) + ' 步'
    const text = ctx.field(step, a.text, x.text, y.text, 'text')
    const note = memo(ctx, step + '备注', a.note || '', x.note || '', y.note || '')
    const notes = sequence(ctx, step + '注解', a.notes || [], x.notes || [], y.notes || [], 0, 20, (v, m, n, j) => {
      const label = step + '注解 ' + (j + 1)
      if (v.tipId || m.tipId || n.tipId) return ctx.conflict(label, v, m, n)
      return fields(ctx, v, m, n, ['title','text','source'], label + ' ')
    }, version)
    return { text, note, notes }
  }, version)
}
function mergeRecords(ctx, b, l, r) {
  const [bm, lm, rm] = [b, l, r].map(mapById)
  const out = []
  for (const id of overlayOrder(ids(r), ids(l))) {
    const a = bm.get(id), x = lm.get(id), y = rm.get(id)
    const label = (a || x || y).date + ' 实践记录'
    let rec
    if (unchanged(a, x, y)) rec = agreed(a, x, y)
    else if (!a || !x || !y) rec = ctx.conflict(label, a, x, y)
    else {
      const ref = v => ({ step: v.step, stepText: v.stepText })
      const target = ctx.field(label + '对应步骤', ref(a), ref(x), ref(y))
      rec = { id, ...fields(ctx, a, x, y, ['date','rating','photo'], label + ' '),
        note: memo(ctx, label + '心得', a.note, x.note, y.note), ...target }
    }
    if (rec) out.push(rec)
  }
  return out
}

function byEntry(snapshot) {
  const entries = new Map()
  for (const recipe of snapshot.recipes) entries.set(recipe.id, { removed:false, recipe })
  for (const item of snapshot.trash || []) entries.set(item.id, { ...item, removed:true })
  return entries
}
function content(entry) {
  if (!entry) return undefined
  const { version, createdAt, updatedAt, category, ...recipe } = entry.recipe
  return { removed:entry.removed, ...recipe, ...(entry.removed ?
    { deletionId:entry.deletionId || 'legacy_' + Date.parse(entry.deletedAt) } : {}) }
}
// A recovered backup has no trustworthy common ancestor. Show both versions'
// contents explicitly, including a concrete differing record where available.
function differingSummary(base, entry, other) {
  if (!entry) return '已彻底删除'
  const prefix = describe(entry)
  if (!base) {
    const x=entry.recipe,y=other.recipe
    const count=x.steps.reduce((n,s)=>n+(s.note?1:0)+s.notes.length,0)
    const lines=[prefix, x.records.length+' 条心得 · '+x.records.filter(r=>r.photo).length+' 张实践照片',
      x.steps.length+' 步 · '+count+' 条批注', '第 1 步 · '+compact(x.steps[0]?.text||'',44)]
    const theirs=mapById(y.records), changed=x.records.find(v=>!same(v,theirs.get(v.id)))
    if(changed){
      const old=theirs.get(changed.id)
      lines.push((!old?'仅此版本有的心得 · ':'心得有差异 · ')+compact(describe(changed),76))
      if(old?.photo&&changed.photo&&old.photo!==changed.photo)lines.push('这条心得的照片不同')
    }else if(x.records.length<y.records.length){
      const mine=mapById(x.records),missing=y.records.find(v=>!mine.has(v.id))
      lines.push('此版本没有 '+missing.date+' 的一条心得')
    }else if(!same(x.steps,y.steps)){
      const i=x.steps.findIndex((s,k)=>!same(s,y.steps[k]))
      if(i>=0){
        const s=x.steps[i],t=y.steps[i]
        const n=s.notes.find((note,j)=>!same(note,t?.notes[j]))
        const text=s.text!==t?.text?s.text:s.note!==t?.note?'备注 · '+(s.note||'无'):n?
          '批注 · '+describe(n):s.notes.length+' 条附加注解'
        lines.push('第 '+(i+1)+' 步有差异 · '+compact(text,64))
      }
    }else{
      const detail=differingSummary(other,entry)
      if(detail!==prefix)lines.push(detail.slice(prefix.length+3))
    }
    return lines.join('\n')
  }
  const a = base.recipe, x = entry.recipe
  for (const name of ['title','minutes','servings','difficulty','cover','favorite','sourceUrl']) {
    if (!same(a[name], x[name])) return prefix + ' · ' + descriptions[name] + ' ' + describe(x[name], name)
  }
  for (const key of ['steps','ingredients','records','categoryIds']) {
    if (same(a[key], x[key])) continue
    const i = x[key].findIndex((v, n) => !same(v, a[key][n]))
    const kind = { steps:'步骤', ingredients:'食材', records:'实践记录', categoryIds:'分类' }[key]
    return prefix + ' · ' + (i < 0 ? kind + '已减少' : kind + ' ' + (i+1) + ' ' + describe(x[key][i]))
  }
  return prefix
}
function assignments(ctx, b, l, r, categoryNames) {
  const [base, left, right] = [b, l, r].map(a => new Set(a))
  const keep = new Set([...left, ...right].filter(id => categoryNames.has(id) && (!base.has(id) || left.has(id) && right.has(id))))
  return order(b, l, r, keep, (a, x, y) => {
    const label = values => values.map(id => categoryNames.get(id)?.name)
    ctx.conflict('分类顺序', label(a), label(x), label(y))
    return ctx.side === 'local' ? x : y
  })
}
function mergeRecipe(ctx, base, local, remote, categories) {
  const [b, l, r] = [base, local, remote].map(content)
  // 同一菜谱恢复后再次删除，即使正文没变也不能沿用上一次的清理或恢复决定。
  if (base?.removed) {
    const replaced = entry => entry?.removed &&
      (entry.deletionId !== base.deletionId || entry.deletedAt !== base.deletedAt || entry.recipe.version !== base.recipe.version)
    if ((!local?.removed && replaced(remote)) || (!remote?.removed && replaced(local))) {
      ctx.conflict('回收站条目已重新删除', ...[base, local, remote].map(e => differingSummary(base, e)))
      return ctx.side === 'local' ? local : remote
    }
  }
  if (unchanged(b, l, r)) return same(l, b) || same(l, r) ? remote : local
  if (!base) {
    ctx.issues.push({label:'两个版本内容不同',plain:true,texts:[
      '无法确认共同版本。选一方将使用该版本的整道菜，拿不准时请保留两份。',
      differingSummary(null,local,remote),differingSummary(null,remote,local)]})
    return ctx.side === 'local' ? local : remote
  }
  if (!local || !remote || l.removed !== r.removed || l.deletionId !== r.deletionId) {
    ctx.conflict('删除、恢复或修改', ...[base, local, remote].map(e => differingSummary(base, e)))
    return ctx.side === 'local' ? local : remote
  }
  const out = {
    ...remote.recipe,
    ...fields(ctx, b, l, r, ['title','minutes','servings','difficulty','sourceUrl','cover','favorite']),
    categoryIds: assignments(ctx, b.categoryIds, l.categoryIds, r.categoryIds, categories),
    ingredients: sequence(ctx, '食材', b.ingredients, l.ingredients, r.ingredients, 1, 100, (a, x, y, i) =>
      fields(ctx, a, x, y, ['name','amount'], '食材 ' + (a.name || i+1) + ' '), base.recipe.version),
    steps: mergeSteps(ctx, b.steps, l.steps, r.steps, base.recipe.version),
    records: mergeRecords(ctx, b.records || [], l.records || [], r.records || [])
  }
  return { ...remote, recipe:out }
}

// A deterministic suffix identifies a previously accepted "keep both"
// operation. Actual content is compared before reusing any existing ID.
function suffix(text) {
  let value = 0
  for (let i=0; i<text.length; i++) value = (Math.imul(value, 31) + text.charCodeAt(i)) >>> 0
  return value.toString(36)
}
function separate(entry, id) {
  const recipe = entry.recipe
  const title = recipe.title.slice(0, 74).replace(/[\uD800-\uDBFF]$/, '') + '（手机副本）'
  const records = recipe.records.map((item, i) => ({ ...item, id:'copy_' + suffix(id) + '_' + i + '_' + item.id.slice(0, 65) }))
  return { ...entry, id, recipe:{ ...recipe, id, title, records, version:1 } }
}
function copyOf(entry, identity, occupied, remoteEntries) {
  const stem = identity.id.slice(0, 68) + '_mobile_' + suffix([identity.id,identity.updatedAt,identity.title].join('|'))
  for (let i=0;;i++) {
    const id = stem + (i?'_'+i:'')
    const copy = separate(entry, id)
    if (!occupied.has(id)) return { copy, exists:false }
    if (same(content(copy), content(remoteEntries.get(id)))) return { copy, exists:true }
  }
}
function refs(snapshot) {
  const cats = new Set(), linked = new Set()
  for (const r of snapshot.recipes) {
    for (const id of r.categoryIds) cats.add(id+'|'+r.id)
    for (const step of r.steps) for (const n of step.notes || []) if (n.tipId) linked.add(n.tipId+'|'+r.id)
  }
  return { category:cats, tip:linked, template:new Set([snapshot.promptSettings.activeId+'|active']) }
}
function addedRefs(base, next, kind) {
  return new Set([...next[kind]].filter(key => !base[kind].has(key)).map(key => key.split('|')[0]))
}
function detached(t) {
  return { title:t.title, text:t.text, ...(t.source ? { source:t.source } : {}) }
}
function normalized(entry, original, side, catalog) {
  if (!entry) return entry
  const r = entry.recipe
  const categoryIds = r.categoryIds.filter(id => catalog.categories.has(id))
  // A category deletion also edits every recipe. If the user resolved the
  // category conflict in favor of keeping it, undo only the automatic unlink.
  if (original) for (const id of original.recipe.categoryIds) {
    if (!side.categories.has(id) && catalog.categories.has(id) && !categoryIds.includes(id)) {
      const index = original.recipe.categoryIds.indexOf(id)
      categoryIds.splice(Math.min(index, categoryIds.length), 0, id)
    }
  }
  const oldRow = (list,v,i) => !v.rowId ? list?.[i] : list?.find((row,j)=>
    (row.rowId || originalId(original.recipe.version,j))===v.rowId)
  const steps = r.steps.map((step, i) => ({
    ...step, notes:(step.notes || []).map((n, j) => {
      const prior=oldRow(original?.recipe.steps,step,i)
      const old=oldRow(prior?.notes,n,j)
      const id=n.rowId?{rowId:n.rowId}:{}
      if (!n.tipId) {
        if (!entry.removed && old?.tipId && !side.tips.has(old.tipId) && catalog.tips.has(old.tipId)) {
          const oldValue = catalog.baseTips.get(old.tipId)
          if (oldValue && same({...detached(oldValue),...id}, n)) return { tipId:old.tipId,...id }
        }
        return n
      }
      if (!entry.removed && catalog.tips.has(n.tipId)) return n
      const t = side.tips.get(n.tipId) || catalog.tips.get(n.tipId) || catalog.fallback.get(n.tipId)
      if (!t) throw new Error('有一条关联注解未找到原文，请检查菜谱副本。')
      return { ...detached(t), ...id }
    })
  }))
  return { ...entry, recipe:{ ...r, categoryIds, category:catalog.categories.get(categoryIds[0])?.name || '', steps, records:r.records || [] } }
}

// Local and remote can independently create entries with the same display
// name and different IDs. Retain both IDs and their references; tag one name.
function uniqueNames(items, kind) {
  const canonical = s => (kind === 'template' ? s.normalize('NFKC') : s).toLowerCase()
  const used = new Set()
  const names = new Map()
  const ordered = kind === 'template' ? [...items].sort((x,y) => Number(y.id==='default')-Number(x.id==='default')) : items
  for (const item of ordered) {
    let name = item.name
    for (let i=2; used.has(canonical(name)); i++) {
      const ending = '（' + i + '）'
      name = item.name.slice(0, 30 - ending.length).replace(/[\uD800-\uDBFF]$/, '') + ending
    }
    used.add(canonical(name))
    names.set(item.id, name)
  }
  return items.map(t => names.get(t.id) === t.name ? t : { ...t, name:names.get(t.id) })
}

function acceptedName(kind, local, remote, items) {
  if (kind==='tip' || !local || !remote || local.name===remote.name) return false
  if (!same({...remote,name:local.name},local) || !/（\d+）$/.test(remote.name)) return false
  // If the computer already contains exactly the name our own duplicate
  // handling would have produced, don't ask a second time after a lost ACK.
  const candidates=items.map(t=>t.id===local.id?local:t)
  return uniqueNames(candidates,kind).find(t=>t.id===local.id)?.name===remote.name
}

export function mergeCatalog(base, local, remote, choices = {}) {
  const snapshots = [base, local, remote]
  const targets = unique(snapshots.map(s => s.libraryId).filter(Boolean))
  if (targets.length > 1) throw Object.assign(new Error('菜谱库编号不一致，请先连接原来的电脑。'), { code:'LIBRARY_MISMATCH' })
  const conflicts = []
  function side(key) { return choices[key] === 'local' ? 'local' : 'remote' }
  function report(key, label, ctx, both = false) {
    if (!ctx.issues.length || ['local','remote'].includes(choices[key]) || both && choices[key]==='both') return
    conflicts.push({ key, label, base:ctx.summary(0), local:ctx.summary(1), remote:ctx.summary(2), both })
  }
  function ordered(key, label, data, result, names) {
    const values = data.map(items => ids(items))
    return order(...values, new Set(result.keys()), (b, l, r) => {
      const ctx = context(side(key))
      const start = b.findIndex((v, i) => v!==l[i] || v!==r[i])
      const preview = arr => arr.slice(Math.max(0, start-1), start+6).map(id => names(id)).join(' → ')
      ctx.conflict('顺序', ...[b,l,r].map(preview))
      report(key,label,ctx)
      return ctx.side==='local'?l:r
    }).map(id => result.get(id))
  }
  const references = snapshots.map(refs)
  function group(kind, label, data, props, max) {
    const [bm, lm, rm] = data.map(mapById)
    const extraL = addedRefs(references[0], references[1], kind), extraR = addedRefs(references[0], references[2], kind)
    const result = new Map(), start = conflicts.length
    for (const id of unique([...rm.keys(), ...lm.keys()])) {
      const [b,l,r] = [bm,lm,rm].map(m => m.get(id))
      const key = kind + ':' + id, ctx = context(side(key))
      let next
      if (b && (!l && extraR.has(id) || !r && extraL.has(id))) {
        next = ctx.conflict('删除与新增引用', b,l,r)
      } else if (unchanged(b,l,r)) next=agreed(b,l,r)
      else if (acceptedName(kind,l,r,data[2])) next=r
      else if (!b || !l || !r) next=ctx.conflict('删除与修改', b,l,r)
      else next={ id, ...fields(ctx,b,l,r,props) }
      const t = b || l || r
      report(key,label+'「'+compact(t.name||t.title,45)+'」',ctx)
      if (next) result.set(id,next)
    }
    if (result.size > max) {
      conflicts.length=start
      const key='limit:'+kind, ctx=context(side(key))
      ctx.conflict('数量', ...data.map(group=>group.length+' 项'))
      report(key,label+'合并后超过 '+max+' 项，请选择保留哪边的列表',ctx)
      return data[ctx.side==='local'?1:2].slice()
    }
    const sorted=ordered('order:'+kind,label+'排序',data,result,id=>result.get(id).name||result.get(id).title)
    return kind==='tip'?sorted:uniqueNames(sorted,kind)
  }
  const categories=group('category','分类',snapshots.map(s=>s.categories),['name','icon'],200)
  const tips=group('tip','通用注解',snapshots.map(s=>s.tips),['title','group','source','text'],2000)
  const templates=group('template','提示词模板',snapshots.map(s=>s.promptSettings.templates),['name','body'],31)
  const templateNames=mapById(templates)
  const choicesOfActive=snapshots.map(s=>templateNames.has(s.promptSettings.activeId)?s.promptSettings.activeId:'default')
  const active=context(side('active'))
  let activeId
  if(unchanged(...choicesOfActive))activeId=agreed(...choicesOfActive)
  else{
    active.conflict('已选模板',...choicesOfActive.map(id=>templateNames.get(id)?.name))
    report('active','当前使用的提示词模板',active)
    activeId=choicesOfActive[active.side==='local'?1:2]
  }
  const sources = snapshots.map(s=>({categories:mapById(s.categories),tips:mapById(s.tips),entries:byEntry(s)}))
  const catalog = { categories:mapById(categories),tips:mapById(tips),baseTips:sources[0].tips,fallback:mapById(snapshots.flatMap(s=>s.tips)) }
  const all = unique([...sources[2].entries.keys(),...sources[1].entries.keys()])
  const occupied = new Set([...all,...sources[0].entries.keys()])
  const entries = new Map(), copies=[]
  for(const id of all){
    const [b,l,r]=sources.map(s=>normalized(s.entries.get(id),sources[0].entries.get(id),s,catalog))
    const key='recipe:'+id, ctx=context(side(key))
    const merged=mergeRecipe(ctx,b,l,r,catalog.categories)
    if(merged)entries.set(id,merged)
    if(!ctx.issues.length)continue
    let both=false
    if(l&&r){
      both=true
      const alternative=mergeRecipe(context('local'),b,l,r,catalog.categories)
      const {copy,exists}=copyOf(alternative,l.recipe,occupied,sources[2].entries)
      if(exists)continue
      if(choices[key]==='both'){
        copies.push({after:id,copy})
        occupied.add(copy.recipe.id)
      }
    }
    const title=(b||l||r).recipe.title
    report(key,'菜谱「'+compact(title,48)+'」 · '+ctx.issues[0].label,ctx,both)
  }
  const result = {schema:2,...(targets[0]?{libraryId:targets[0]}:{}),categories,tips,promptSettings:{activeId,templates}}
  for(const name of ['recipes','trash']){
    const removed=name==='trash'
    const keep=new Map([...entries].filter(([,v])=>v.removed===removed))
    const items=ordered('order:'+name,removed?'回收站排序':'菜谱排序',snapshots.map(s=>s[name]||[]),keep,id=>keep.get(id).recipe.title)
    for(const {after,copy} of copies){
      if(copy.removed!==removed)continue
      const pos=items.findIndex(e=>e.recipe.id===after)
      items.splice(pos+1,0,copy)
    }
    result[name]=items.map(({recipe,deletedAt,index,deletionId})=>{
      const category=catalog.categories.get(recipe.categoryIds[0])?.name||''
      const prepared={...recipe,category}
      return removed?{id:recipe.id,recipe:prepared,deletedAt,index,...(deletionId?{deletionId}:{})}:prepared
    })
  }
  return {catalog:result,conflicts}
}
