import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID, createHash, randomBytes } from 'node:crypto'
import { startServer } from '../app/server.mjs'
import { openLibrary, pairedDevices } from '../app/library.mjs'
import { loadCatalog } from '../app/web/catalog.mjs'

const clientVersion = '1.6.0'
const image = 'data:image/jpeg;base64,/9j/2Q=='
const dish = {
  id: 'dish', title: '黄瓜拌豆腐', category: '家常菜', minutes: 10, servings: 2, difficulty: '简单',
  sourceUrl: 'https://example.org/video?signature=private-link', favorite: true,
  ingredients: [{ name: '豆腐', amount: '一盒' }], cover: '/images/pork.webp',
  steps: [{ rowId: 'chop', text: '豆腐切块', note: '先沥水', notes: [{ title: '刀工', text: '切成小块', source: 'video' }] }],
  records: [{ id: 'admin-history', date: '2026-12-20', rating: 5, note: '私人心得', photo: image, step: 0 }],
}
function memory(backup = []) {
  const saved = { devices: structuredClone(backup) }
  return {
    saved,
    async open(examples) {
      if (!saved.catalog) saved.catalog = { ...openLibrary(await examples(), true), syncHistory: [randomUUID()] }
      return {
        ...structuredClone(saved),
        config: {
          llm: { mode: 'transcript', endpoint: '', model: 'private-model', apiKey: 'private-key' },
          agent: { type: 'agy', endpoint: '', allowMobile: true, apiKey: 'other-private-key' },
        },
      }
    },
    async saveRecipes(next) { saved.catalog = structuredClone(next) },
    async saveDevices(next) { saved.devices = structuredClone(next) },
  }
}
async function fixture(t, store = memory()) {
  const service = await startServer({ memory: true, store, examples: [dish, { ...dish, id: 'removed', title: '已删菜谱' }] })
  const { server, code, readerCode } = service
  server.prependListener('request', req => {
    Object.defineProperty(req.socket, 'remoteAddress', {
      value: req.headers['x-simulate-lan'] ? '192.168.1.31' : '127.0.0.1', configurable: true,
    })
  })
  let closed = false
  const stop = async () => {
    if (closed) return
    closed = true
    await new Promise(done => { server.close(done); server.closeAllConnections() })
  }
  t.after(stop)
  async function api(path, { method = 'GET', token, body, status = 200, local = false } = {}) {
    const headers = { 'Content-Type': 'application/json' }
    if (!local) headers['X-Simulate-Lan'] = '1'
    if (token) headers.Authorization = 'Bearer ' + token
    const response = await fetch(service.localUrl + '/api/' + path, {
      method, headers, body: body && JSON.stringify(body),
    })
    assert.equal(response.status, status, method + ' /' + path)
    return response.json()
  }
  const pair = (role, remember = false, extras = {}) => api('pair', {
    method: 'POST', body: { code: role === 'admin' ? code : readerCode, clientVersion, remember, ...extras },
  })
  return { api, pair, stop, code, readerCode, store }
}

test('角色由电脑配对码决定，普通用户和远程管理员都看不到任何配对码', async t => {
  const { api, code, readerCode, pair } = await fixture(t)
  const owner = await api('status', { local: true })
  assert.equal(owner.role, 'admin')
  assert.equal(owner.readerCode, readerCode)
  assert.equal(owner.code, code)
  assert.notEqual(readerCode, code)
  assert.match(readerCode, /^\d{8}$/)
  assert.match(code, /^\d{8}$/)
  const anonymous = await api('status')
  assert.equal(anonymous.authorized, false)
  assert.equal(anonymous.role, undefined)
  await api('pair', { method: 'POST', body: { code: readerCode }, status: 400 })
  await api('pair', { method: 'POST', body: { code: readerCode, clientVersion: '1.5.2' }, status: 400 })
  for (const role of ['reader', 'admin']) {
    const response = await pair(role, true, { role: role === 'reader' ? 'admin' : 'reader' })
    assert.equal(response.role, role)
    const status = await api('status', { token: response.token })
    assert.equal(status.role, role)
    assert.equal(status.local, false)
    assert.equal(status.code, '')
    assert.equal(status.readerCode, undefined)
    assert.equal(status.libraryId, owner.libraryId)
    assert.equal(status.syncTarget, owner.syncTarget)
    assert.equal(status.syncHead, owner.syncHead)
    assert.equal(status.deviceId, response.deviceId)
  }
  assert.deepEqual((await api('devices', { local: true })).devices.map(d => d.role), ['admin', 'reader'])
})

test('普通用户只看公开内容，保留步骤编号、通用注解和分类，隐藏管理端敏感字段和个人记录', async t => {
  const { api, pair } = await fixture(t)
  const admin = await pair('admin')
  const reader = await pair('reader')
  const { token } = reader
  const owner = () => api('recipes', { token: admin.token })
  const edit = async body => api('catalog', {
    token: admin.token, method: 'POST', body: { revision: (await owner()).revision, ...body },
  })
  await edit({ action: 'deleteRecipes', ids: ['removed'] })
  await edit({ action: 'savePrompt', name: '私人模板', body: '私人提示词' })
  await edit({ action: 'saveTip', title: '沥水', group: '豆腐', text: '放置两分钟' })
  const full = await owner()
  assert.equal(full.role, 'admin')
  assert.equal(full.trash[0].id, 'removed')
  assert.equal(full.recipes[0].favorite, true)
  assert.equal(full.recipes[0].records[0].photo, image)
  assert.equal(full.promptSettings.templates[0].body, '私人提示词')
  const status = await api('status', { token })
  assert.deepEqual(status.video, { llm: false, agent: false })
  for (const key of ['agentType', 'allowMobile', 'cli', 'backupWarning', 'mode', 'readerCode']) assert.ok(!(key in status))
  const limited = await api('recipes', { token })
  const book = loadCatalog(limited)
  assert.equal(limited.role, 'reader')
  assert.equal(limited.revision, full.revision)
  assert.deepEqual(limited.syncHistory, full.syncHistory)
  assert.equal(book.libraryId, full.libraryId)
  assert.deepEqual(book.categories, full.categories)
  assert.deepEqual(book.tips, full.tips)
  assert.deepEqual(book.recipes[0].steps, full.recipes[0].steps)
  assert.deepEqual(book.recipes, [{ ...full.recipes[0], records: [], favorite: false, sourceUrl: '' }])
  assert.deepEqual(limited.trash, [])
  for (const key of ['defaultPrompt', 'protectedRules', 'promptSettings', 'config']) assert.ok(!(key in limited))
  for (const secret of ['私人模板', '私人心得', '私人提示词', 'private-link', 'private-model', 'private-key', image, '已删菜谱'])
    assert.equal(JSON.stringify([limited, status]).includes(secret), false)
  for (const catalog of [limited, { type: 'makabaka-personal-v1', personal: {} }]) {
    await api('sync', { token: admin.token, method: 'POST', status: 400,
      body: { libraryId: full.libraryId, revision: full.revision, catalog } })
  }
  assert.deepEqual(await owner(), full)
  await edit({ action: 'saveCategory', name: '凉菜', icon: '🥗' })
  const refreshed = await api('recipes', { token })
  assert.equal(refreshed.categories[0].name, '凉菜')
  assert.notEqual(refreshed.revision, limited.revision)
  assert.equal((await owner()).recipes[0].records[0].photo, image)
})

test('普通角色不允许写入、调用模型、读取完整备份或访问管理接口，即使附带角色声明也无效', async t => {
  const { api, pair, code, store } = await fixture(t)
  const admin = await pair('admin', true)
  const { token } = await pair('reader', true)
  const before = structuredClone(store.saved)
  const full = await api('recipes', { token: admin.token })
  const body = { role: 'admin', local: true, code, libraryId: full.libraryId, revision: full.revision,
    catalog: { ...full, recipes: [] }, action: 'deleteRecipes', ids: ['dish'] }
  for (const [method, paths] of [
    ['GET', ['devices', 'backups', 'offline', 'config', 'autostart']],
    ['POST', ['sync', 'catalog', 'recipes', 'video', 'manual/draft', 'manual/prompt', 'backups/restore', 'pair']],
    ['PUT', ['autostart', 'config', 'recipes/dish']],
    ['DELETE', ['recipes/dish?version=1', 'devices/' + admin.deviceId]],
  ]) for (const path of paths) {
    await api(path, { method, token, status: 403, body: method === 'GET' ? undefined : body })
  }
  const seenOnLoopback = await api('status', { token, local: true })
  assert.equal(seenOnLoopback.role, 'reader')
  assert.equal(seenOnLoopback.code, '')
  await api('sync', { token, local: true, method: 'POST', body, status: 403 })
  assert.deepEqual(store.saved, before)
  assert.deepEqual(await api('recipes', { token: admin.token }), full)
  assert.equal((await api('pair', { token, method: 'DELETE' })).ok, true)
  await api('recipes', { token, status: 401 })
  await api('recipes', { token, local: true, status: 401 })
  assert.deepEqual(store.saved.devices.map(d => d.id), [admin.deviceId])
})

test('角色跨重启持久化，临时授权失效，撤销一个普通设备不影响另一台', async t => {
  const first = await fixture(t)
  const reader = await first.pair('reader', true)
  const reader2 = await first.pair('reader', true)
  const admin = await first.pair('admin', true)
  const tmp = await first.pair('reader')
  const saved = first.store.saved.devices
  assert.equal(saved.length, 3)
  assert.ok(!JSON.stringify(saved).includes(reader.token))
  assert.ok(!JSON.stringify(saved).includes(admin.token))
  assert.ok(!JSON.stringify(first.store.saved.catalog).includes(reader.deviceId))
  assert.notEqual(saved.find(d => d.id === reader.deviceId).digest, createHash('sha256').update(reader.token).digest('hex'))
  await first.stop()
  const { api } = await fixture(t, first.store)
  assert.equal((await api('status', { token: admin.token })).role, 'admin')
  assert.equal((await api('status', { token: reader.token })).role, 'reader')
  await api('sync', { token: reader.token, method: 'POST', status: 403 })
  await api('recipes', { token: tmp.token, status: 401 })
  await api('devices/' + reader.deviceId, { method: 'DELETE', local: true })
  await api('recipes', { token: reader.token, status: 401 })
  assert.equal((await api('recipes', { token: reader2.token })).role, 'reader')
  assert.equal((await api('recipes', { token: admin.token })).role, 'admin')
})

test('旧版无角色授权需重配，不能升级为管理员，角色和令牌绑定不接受错误角色或篡改', async t => {
  const token = randomBytes(32).toString('base64url')
  const old = { id: randomUUID(), name: '1.5.2 手机', createdAt: new Date().toISOString(),
    digest: createHash('sha256').update(token).digest('hex') }
  const store = memory([old])
  const { api, pair } = await fixture(t, store)
  assert.deepEqual(store.saved.devices, [])
  assert.equal((await api('status', { token })).authorized, false)
  await api('recipes', { token, status: 401 })
  const reader = await pair('reader', true)
  const entry = store.saved.devices[0]
  assert.equal(pairedDevices(null, [{ ...entry, role: 'admin' }]).find(reader.token), undefined)
  assert.throws(() => pairedDevices(null, [{ ...entry, role: 'unknown' }]), { status: 400 })
  assert.equal((await api('recipes', { token: reader.token })).recipes.length, 2)
  assert.equal(store.saved.catalog.recipes[0].records[0].note, '私人心得')
})
