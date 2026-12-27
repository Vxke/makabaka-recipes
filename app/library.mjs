import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { HttpError, editCatalog, fail, loadCatalog, record } from './catalog.mjs'

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const validId = id => typeof id === 'string' && /^[a-zA-Z0-9_-]{1,100}$/.test(id)
// Bind a trusted token to its exact role. The 1.5.x server must never be able
// to read a 1.6 reader token as an unrestricted legacy device after a downgrade.
const deviceHash = (token, role) => createHash('sha256').update('makabaka-device-v16\0' + role + '\0' + token).digest('hex')
// Bind limited edits to a fresh pairing. Changing a flag on an old record
// must not turn an old read-only token into a writable device credential.
const mobileHash = token => createHash('sha256').update('makabaka-mobile-v18\0' + token).digest('hex')
const roles = ['admin', 'reader']
const cleanName = raw => {
  if (raw === undefined || raw === '') return '已配对设备'
  if (typeof raw !== 'string' || raw.length > 40 || /[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/.test(raw))
    fail(400, '设备名请填写 40 字以内的单行文字')
  return raw.trim() || '已配对设备'
}

// 只存储 32 字节随机令牌的摘要。临时配对不进入本机授权文件。
export function pairedDevices(store, saved = []) {
  if (!Array.isArray(saved) || saved.length > 64) fail(400, '可信设备文件格式无效')
  const ids = new Set()
  let entries = saved.map(d => {
    if (!record(d) || !uuid.test(d.id) || ids.has(d.id) || !/^[a-f0-9]{64}$/.test(d.digest) ||
        (d.role !== undefined && !roles.includes(d.role)) ||
        (d.mobileChanges !== undefined && (d.mobileChanges !== true || d.role !== 'reader')) ||
        !Number.isFinite(Date.parse(d.createdAt))) fail(400, '可信设备信息不完整')
    ids.add(d.id)
    return { id: d.id, createdAt: d.createdAt, name: cleanName(d.name), digest: d.digest, role: d.role,
      ...(d.mobileChanges ? { mobileChanges: true } : {}) }
  }).filter(d => d.role !== undefined)
  const temporary = new Map()
  function trusted(token) {
    const digests = { admin: deviceHash(token, 'admin'), reader: deviceHash(token, 'reader') }
    const mobile = mobileHash(token)
    return entries.find(d => d.digest === (d.mobileChanges ? mobile : digests[d.role]))
  }
  async function save(next) {
    await store?.saveDevices(next)
    entries = next
  }
  return {
    // 旧配对无法证明所需权限，升级时失效。保留菜谱及各端本机内容。
    async removeLegacy() {
      if (entries.length !== saved.length) await save(entries)
    },
    find(token) {
      if (typeof token !== 'string' || token.length !== 43) return undefined
      if (temporary.has(token)) return { id: '', remember: false, ...temporary.get(token) }
      const entry = trusted(token)
      return entry ? { id: entry.id, remember: true, role: entry.role,
        ...(entry.mobileChanges ? { mobileChanges: true } : {}) } : undefined
    },
    async issue({ remember = false, name }, role, mobileChanges = false) {
      if (!roles.includes(role)) fail(403, '请使用电脑上的有效配对码')
      const access = { role, ...(role === 'reader' && mobileChanges ? { mobileChanges: true } : {}) }
      if (typeof remember !== 'boolean') fail(400, '请明确选择是否记住此设备')
      const token = randomBytes(32).toString('base64url')
      if (!remember) {
        if (temporary.size >= 64) temporary.delete(temporary.keys().next().value)
        temporary.set(token, access)
        return { token, remember, ...access, deviceId: '' }
      }
      if (entries.length >= 64) fail(400, '已记住 64 台设备，请在电脑端移除不再使用的设备')
      const entry = { id: randomUUID(), name: cleanName(name), createdAt: new Date().toISOString(), ...access,
        digest: access.mobileChanges ? mobileHash(token) : deviceHash(token, role) }
      await save([entry, ...entries])
      return { token, remember, ...access, deviceId: entry.id }
    },
    list: () => entries.map(({ id, name, createdAt, role }) => ({ id, name, createdAt, role })),
    async forget(token) {
      if (temporary.delete(token)) return
      const entry = trusted(token)
      if (entry) await save(entries.filter(d => d !== entry))
    },
    async revoke(id) {
      if (!entries.some(d => d.id === id)) fail(404, '该设备已被移除')
      await save(entries.filter(d => d.id !== id))
    },
  }
}

export function openLibrary(raw, examples = false) {
  const catalog = loadCatalog(raw, examples)
  const id = !examples && raw.libraryId !== undefined ? raw.libraryId : randomUUID()
  if (typeof id !== 'string' || !uuid.test(id)) fail(400, '菜谱本身份无效，请核对原文件')
  return { ...catalog, libraryId: id }
}

export function checkLibrary(current, supplied) {
  if (current !== supplied) {
    const error = new HttpError(409, '菜谱本已更换或已恢复备份。请先保留本机未同步的修改，确认目标菜谱本后再继续')
    error.code = 'LIBRARY_MISMATCH'
    throw error
  }
}

function contents({ id, version, createdAt, updatedAt, ...fields }) { return fields }
function changedIds(before, after) {
  const old = new Map(before.map(item => [item.id, item]))
  return new Set(after.filter(item => !isDeepStrictEqual(item, old.get(item.id))).map(item => item.id))
}

// 手机负责三方合并，服务端在同一个写入队列中核对基线、完整校验结果、重算版本和时间。
export function synchronizedCatalog(current, input, purgeIds = []) {
  if (input?.role === 'reader' || input?.type === 'makabaka-personal-v1' || input?.personal !== undefined)
    fail(400, '普通用户的公开副本和个人备份不能用作管理员同步数据')
  if (!record(input) || input.schema !== current.schema || !Array.isArray(input.recipes) ||
      !Array.isArray(input.categories) || !Array.isArray(input.tips))
    fail(400, '同步需要提交完整的菜谱、分类和通用注解')
  if (Object.hasOwn(input, 'libraryId')) checkLibrary(current.libraryId, input.libraryId)
  if (!Array.isArray(purgeIds) || !purgeIds.every(validId)) fail(400, '请提供有效的回收站清理编号')
  const purge = new Set(purgeIds)
  const previous = new Map(current.recipes.map(r => [r.id, r]))
  for (const item of current.trash ?? []) previous.set(item.id, item.recipe)
  const seen = new Set()
  const now = new Date().toISOString()
  function prepare(recipe) {
    if (!record(recipe) || !validId(recipe.id) || seen.has(recipe.id)) fail(400, '同步的菜谱编号无效或重复')
    seen.add(recipe.id)
    const old = previous.get(recipe.id)
    return {
      ...recipe, version: old?.version ?? 1, createdAt: old?.createdAt ?? now, updatedAt: old?.updatedAt ?? now,
      records: Object.hasOwn(recipe, 'records') ? recipe.records : old?.records ?? [],
    }
  }
  const recipes = input.recipes.map(prepare)
  const previousTrash = new Map((current.trash ?? []).map(t => [t.id, t]))
  const renewed = new Set()
  const entries = input.trash === undefined ? [] : input.trash
  if (!Array.isArray(entries)) fail(400, '回收站格式无效')
  let trash = entries.map(entry => {
    if (!record(entry) || !record(entry.recipe) || entry.id !== entry.recipe.id) fail(400, '回收站菜谱编号不一致')
    const old = previousTrash.get(entry.id)
    // A restore followed by a second delete may arrive in one offline batch.
    // Only a distinct event restarts the clock. Keep the server's timestamp on retries.
    let deletionId = entry.deletionId
    if (deletionId === undefined) {
      // Compatibility with pre-1.5.2 snapshots. A legacy deletion has no event ID.
      // Keep its original timestamp as an identity only, never as a server expiry time.
      if (old && entry.deletedAt === old.deletedAt) deletionId = old.deletionId
      else {
        if (typeof entry.deletedAt !== 'string' || !Number.isFinite(Date.parse(entry.deletedAt))) fail(400, '删除时间无效')
        deletionId = 'legacy_' + Date.parse(entry.deletedAt)
      }
    }
    const fresh = !old || old.deletionId !== deletionId
    if (old && fresh) renewed.add(entry.id)
    return { ...entry, deletionId, deletedAt: fresh ? now : old.deletedAt, recipe: prepare(entry.recipe) }
  })
  // 设备上未出现的条目可能仅因时钟差异而过期。仅对电脑已存入回收站且手机
  // 明确请求清理的条目执行永久删除，其余条目按电脑本地时间自然过期。
  for (const item of previousTrash.values()) {
    if (!seen.has(item.id) && !purge.has(item.id)) trash.push(item)
  }
  // 离线期间手机可能已清理 30 天前的删除。仍在电脑菜谱列表的条目
  // 不可直接消失，先在电脑回收站留一份，计时从收到删除时开始。
  const missing = new Set(current.recipes.filter(r => !seen.has(r.id)).map(r => r.id))
  if (missing.size) {
    const archived = editCatalog(current, { action: 'deleteRecipes', ids: [...missing] })
    trash = archived.trash.filter(item => missing.has(item.id)).concat(trash)
  }
  const normalized = loadCatalog({
    schema: current.schema, libraryId: current.libraryId, recipes, trash, categories: input.categories, tips: input.tips,
    promptSettings: input.promptSettings === undefined ? current.promptSettings : input.promptSettings,
  })
  const changedCategories = changedIds(current.categories, normalized.categories)
  const changedTips = changedIds(current.tips, normalized.tips)
  function corrected(r, active) {
    const old = previous.get(r.id)
    if (!old) return r
    // 分类顺序、模板变化与菜谱无关。被引用的分类或注解变化会改变菜谱的显示内容。
    const affected = active && (previousTrash.has(r.id) || r.categoryIds.some(id => changedCategories.has(id)) ||
      r.steps.some(s => s.notes.some(n => changedTips.has(n.tipId))))
    if (!affected && !renewed.has(r.id) && isDeepStrictEqual(contents(old), contents(r))) return old
    if (old.version >= Number.MAX_SAFE_INTEGER) fail(400, '菜谱版本超出可用范围')
    return { ...r, createdAt: old.createdAt, version: old.version + 1, updatedAt: now }
  }
  return {
    ...normalized, libraryId: current.libraryId, recipes: normalized.recipes.map(r => corrected(r, true)),
    trash: (normalized.trash ?? []).map(t => ({ ...t, recipe: corrected(t.recipe, false) })),
  }
}

export function equivalentCatalog(a, b) { return isDeepStrictEqual(a, b) }
