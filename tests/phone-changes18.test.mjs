import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { startServer } from '../app/server.mjs'
import { pairedDevices } from '../app/library.mjs'
import { editCatalog, loadCatalog } from '../app/catalog.mjs'
import { mergeCatalog } from '../app/web/merge.mjs'

const source = {
  id: 'dish', title: '凉拌黄瓜', category: '家常菜', difficulty: '简单', minutes: 5, servings: 2,
  sourceUrl: 'https://example.org/private-link', favorite: true,
  records: [{ id: 'mine', date: '2026-01-02', rating: 5, note: '仅本机可见', step: 0 }],
  ingredients: [{ name: '黄瓜', amount: '一根' }],
  steps: [{ text: '切片', note: '旧步骤备注', notes: [
    { rowId: 'shared', tipId: 'garlic' }, { rowId: 'keep', title: '刀工', text: '切薄一点', source: 'video' },
    { title: '', text: '旧批注' },
  ] }, { text: '调味', rowId: 's2' }],
}
async function fixture(t) {
  const { server, localUrl, readerCode } = await startServer({ memory: true, examples: [
    source, { ...source, id: 'later' }, { ...source, id: 'trash', title: '回收站内容' },
  ] })
  t.after(() => { server.close(); server.closeAllConnections() })
  async function api(path, token, body, status = 200, method = body ? 'POST' : 'GET') {
    const headers = { 'Content-Type': 'application/json' }
    if (token) headers.Authorization = 'Bearer ' + token
    const response = await fetch(localUrl + '/api/' + path, { method, headers, body: body && JSON.stringify(body) })
    const result = await response.json()
    assert.equal(response.status, status, path + ' ' + (result.error || ''))
    return result
  }
  const owner = () => api('recipes')
  const edit = async body => api('catalog', null, { revision: (await owner()).revision, ...body })
  await edit({ action: 'deleteRecipes', ids: ['trash'] })
  await edit({ action: 'savePrompt', name: '工作用', body: '专用提示词' })
  const pair = (clientVersion = '1.8.0', remember = true) =>
    api('pair', null, { code: readerCode, clientVersion, remember })
  const phone = await pair()
  const view = () => api('recipes', phone.token)
  return { api, edit, owner, pair, phone, view }
}
function change(snapshot) {
  const { promptSettings, ...catalog } = loadCatalog(snapshot)
  return { mobileChanges: true, catalog, libraryId: catalog.libraryId, revision: snapshot.revision,
    attempt: randomUUID(), purgeIds: [] }
}
const annotation = () => ({ rowId: randomUUID(), text: '试一下先撒盐', title: '', source: 'personal' })

test('1.8.1 服务区分手机协议与软件版本，配对、状态、快照和实际写入能力一致', async t => {
  const { api, pair, owner } = await fixture(t)
  const local = await api('status')
  assert.equal(local.version, '1.8.1')
  for (const clientVersion of ['1.6.0', '1.7.0', '1.8.0', '1.8.1']) {
    const writable = clientVersion.startsWith('1.8.')
    const device = await pair(clientVersion)
    const status = await api('status', device.token)
    const book = await api('recipes', device.token)
    assert.equal(device.role, 'reader')
    assert.equal(device.mobileChanges === true, writable)
    assert.equal(status.mobileChanges, writable)
    assert.equal(book.mobileChanges, writable)
    assert.equal(status.version, local.version)
    const upload = change(book)
    const note = { ...annotation(), text: clientVersion }
    upload.catalog.recipes[0].steps[1].notes.push(note)
    const result = await api('sync', device.token, upload, writable ? 200 : 403)
    if (writable) {
      assert.equal(result.mobileChanges, true)
      assert.equal(result.syncHistory[0], upload.attempt)
      await api('pair', null, { code: local.code, clientVersion, role: 'admin' }, 401)
    } else {
      const legacy = await api('pair', null, { code: local.code, clientVersion })
      assert.equal(legacy.role, 'admin')
    }
  }
  assert.deepEqual((await owner()).recipes[0].steps[1].notes.map(n => n.text), ['1.8.0', '1.8.1'])
})

test('手机分类及批注连同回执一次提交，保护未公开字段，重试不得重复添加', async t => {
  const { api, owner, phone, view, pair } = await fixture(t)
  const original = await owner()
  const temporary = await pair('1.8.0', false)
  for (const device of [phone, temporary]) {
    assert.equal(device.mobileChanges, true)
    assert.equal((await api('status', device.token)).mobileChanges, true)
  }
  const snapshot = await view()
  assert.equal(snapshot.mobileChanges, true)
  const payload = change(snapshot)
  const dish = payload.catalog.recipes[0]
  dish.categoryIds = ['quick', 'home']
  dish.category = '快手菜'
  dish.version = 55
  dish.updatedAt = '1999-12-31'
  const step = dish.steps[0]
  step.note = ''
  step.notes.shift()
  step.notes[1].rowId = 'orig_1_2'
  step.notes.push(annotation())
  const receipt = await api('sync', phone.token, payload)
  assert.equal(receipt.syncHistory[0], payload.attempt)
  assert.deepEqual(receipt, await api('recipes', temporary.token))
  assert.ok(!JSON.stringify(receipt).match(/专用提示词|仅本机可见|private-link|回收站内容/))
  const full = await owner(), old = original.recipes[0]
  const expected = { ...old, updatedAt: full.recipes[0].updatedAt, version: old.version + 1,
    categoryIds: dish.categoryIds, category: dish.category, steps: [
      { ...old.steps[0], note: '', notes: [...old.steps[0].notes.slice(1), step.notes.at(-1)] }, old.steps[1],
    ] }
  assert.deepEqual(full.recipes, [expected, original.recipes[1]])
  assert.equal(full.recipes[0].updatedAt === dish.updatedAt, false)
  for (const key of ['tips', 'categories', 'promptSettings', 'trash']) assert.deepEqual(full[key], original[key])
  await api('sync', phone.token, payload, 409)
  await api('sync', phone.token, { ...payload, revision: receipt.revision }, 409)
  assert.deepEqual(await owner(), full)
  const remove = change(receipt)
  remove.catalog.recipes[0].steps[0].notes.pop()
  remove.catalog.recipes[0].categoryIds = []
  remove.catalog.recipes[0].category = ''
  const updated = await api('sync', temporary.token, remove)
  assert.equal(updated.recipes[0].steps[0].notes.length, 2)
  assert.deepEqual((await owner()).recipes[0].categoryIds, [])

  // Both phones annotate the same legacy step before either has seen the
  // other's write. A stale upload must fail; the rebased upload keeps both.
  const base = loadCatalog(updated), step0 = base.recipes[0].steps[0]
  const add = text => editCatalog(base, { action: 'addStepNote', recipeId: 'dish', stepIndex: 0,
    version: base.recipes[0].version, stepText: step0.text, stepId: step0.rowId || '', text })
  const upload = (book, data) => {
    const { promptSettings, ...catalog } = loadCatalog(book)
    return { ...change(data), catalog }
  }
  const first = add('甲的补充'), second = add('乙的补充')
  const latest = await api('sync', phone.token, upload(first, updated))
  await api('sync', temporary.token, upload(second, updated), 409)
  const merged = mergeCatalog(base, second, loadCatalog(latest))
  assert.deepEqual(merged.conflicts, [])
  const both = await api('sync', temporary.token, upload(merged.catalog, latest))
  const notes = both.recipes[0].steps[0].notes
  assert.deepEqual(notes.map(n => n.text), ['切薄一点', '旧批注', '甲的补充', '乙的补充'])
  assert.deepEqual(notes.slice(0, 2), step0.notes)
  assert.deepEqual((await owner()).recipes[0].records, original.recipes[0].records)
})

test('拒绝手机覆盖整本菜谱、改步骤或注解来源、改私有字段和清理回收站', async t => {
  const { api, owner, phone, view, edit } = await fixture(t)
  const before = await owner(), snapshot = await view()
  const bad = [
    p => delete p.mobileChanges, p => p.purgeIds.push('trash'), p => p.catalog.recipes.pop(),
    p => p.catalog.recipes.reverse(), p => p.catalog.categories.pop(), p => p.catalog.tips.pop(),
    p => p.catalog.promptSettings = before.promptSettings, p => p.catalog.personal = {},
    (_, r) => r.title = '改写', (_, r) => r.favorite = true, (_, r) => r.steps.reverse(),
    (_, r) => r.records = before.recipes[0].records, (_, r) => r.ingredients[0].name = '改动',
    (_, r, s) => s.text = '揉面', (_, r, s) => s.note = '改写',
    (_, r, s) => s.notes[1].text = '覆盖', (_, r, s) => s.notes.reverse(),
    (_, r, s) => s.notes.push({ ...annotation(), source: 'model' }),
    (_, r, s) => s.notes.push({ rowId: 'n', tipId: 'blanch' }),
  ]
  for (const mutate of bad) {
    const p = change(snapshot), dish = p.catalog.recipes[0]
    dish.steps[1].notes.push(annotation())
    mutate(p, dish, dish.steps[0])
    await api('sync', phone.token, p, 403)
  }
  const invalid = change(snapshot)
  invalid.catalog.recipes[0].categoryIds = ['gone']
  await api('sync', phone.token, invalid, 400)
  await api('sync', null, change(snapshot), 403)
  await api('catalog', phone.token, { action: 'deleteRecipes', ids: ['dish'] }, 403)
  assert.deepEqual(await owner(), before)
  await edit({ action: 'saveCategory', name: '新分类', icon: '🍋' })
  await api('sync', phone.token, change(snapshot), 409)
  assert.equal((await view()).categories[0].name, '新分类')
})

test('旧配对保持只读，重新配对后权限受摘要保护，撤销后无法继续提交', async t => {
  const { api, pair, phone, view } = await fixture(t)
  const local = await api('status')
  await api('pair', null, { code: local.code, clientVersion: '1.8.0', role: 'admin' }, 401)
  const previous = await api('pair', null, { code: local.code, clientVersion: '1.7.0' })
  assert.equal((await api('recipes', previous.token)).recipes[0].favorite, true)
  const old = await pair('1.7.0')
  assert.equal((await api('status', old.token)).mobileChanges, false)
  await api('sync', old.token, change(await view()), 403)
  await api('devices/' + phone.deviceId, null, null, 200, 'DELETE')
  await api('sync', phone.token, {}, 401)
  let saved
  const registry = pairedDevices({ saveDevices: async items => { saved = structuredClone(items) } })
  const last = await registry.issue({ remember: true }, 'reader')
  const fresh = await registry.issue({ remember: true }, 'reader', true)
  const restarted = pairedDevices(null, saved)
  assert.equal(restarted.find(fresh.token).mobileChanges, true)
  assert.equal(restarted.find(last.token).mobileChanges, undefined)
  assert.equal(pairedDevices(null, saved.map(d => ({ ...d, mobileChanges: true }))).find(last.token), undefined)
})
