import { test } from 'node:test'
import assert from 'node:assert/strict'
import { startServer } from '../app/server.mjs'
import { editCatalog, loadCatalog, keepDays } from '../app/catalog.mjs'

const meal = {
  title: '番茄饭', categoryIds: ['home', 'quick'], difficulty: '简单', minutes: 20, servings: 1,
  ingredients: [{ name: '番茄', amount: '1 个' }],
  steps: [{ text: '加热', note: '记得搅拌', notes: [{ tipId: 'reduce' }, { title: '口味', text: '少糖', source: 'personal' }] }],
  favorite: true, cover: '/images/tomato.webp',
}
const examples = ['first', 'middle', 'last'].map(id => ({ ...meal, id }))
const ids = rows => rows.map(r => r.id)

async function demo(t) {
  const { server, localUrl } = await startServer({ memory: true, examples })
  t.after(() => { server.close(); server.closeAllConnections() })
  async function api(path, method = 'GET', data) {
    const response = await fetch(localUrl + '/api/' + path, { method, headers: { 'Content-Type': 'application/json' },
      body: data && JSON.stringify(data) })
    return { status: response.status, data: await response.json() }
  }
  const read = async () => (await api('recipes')).data
  const edit = async (action, fields) => {
    const { libraryId, revision } = await read()
    const result = await api('catalog', 'POST', { libraryId, revision, action, ...fields })
    assert.equal(result.status, 200, result.data.error)
    return result.data
  }
  return { api, read, edit }
}

test('单删须匹配版本，原位恢复保留记录、封面和便签，通用注解保留当时的独立副本', async t => {
  const { api, read, edit } = await demo(t)
  const note = { title: '收汁时机', text: '汤汁能挂住食材就关火。', group: '火候', source: 'video' }
  await edit('saveTip', { id: 'reduce', ...note })
  const recorded = await edit('saveRecord', {
    recipeId: 'middle', date: '2026-01-05', step: 1, note: '下次少放点糖', rating: 4,
    photo: 'data:image/jpeg;base64,/9j/2Q==',
  })
  const old = recorded.recipes[1]
  assert.equal((await api('recipes/middle?version=1', 'DELETE')).status, 409)
  assert.deepEqual((await read()).trash, [])
  assert.equal((await api('recipes/middle?version=' + old.version, 'DELETE')).status, 200)
  const removed = await read()
  assert.deepEqual(ids(removed.recipes), ['first', 'last'])
  assert.deepEqual(ids(removed.trash), ['middle'])
  const saved = removed.trash[0]
  assert.equal(saved.index, 1)
  assert.ok(Number.isFinite(Date.parse(saved.deletedAt)))
  assert.deepEqual(saved.recipe.records, old.records)
  assert.equal(saved.recipe.cover, old.cover)
  assert.equal(saved.recipe.favorite, true)
  assert.equal(saved.recipe.steps[0].note, old.steps[0].note)
  assert.deepEqual(saved.recipe.steps[0].notes, [
    { title: note.title, text: note.text, source: 'video' }, meal.steps[0].notes[1],
  ])
  await edit('saveTip', { id: 'reduce', ...note, text: '另一个版本' })
  await edit('removeTip', { id: 'reduce' })
  await edit('removeCategory', { id: 'home' })
  await edit('saveCategory', { id: 'quick', name: '十分钟', icon: '🍳' })
  const reopened = loadCatalog(await read())
  assert.deepEqual(reopened.trash[0].recipe.categoryIds, ['quick'])
  const result = await edit('restoreRecipe', { id: 'middle' })
  assert.deepEqual(result.trash, [])
  assert.deepEqual(ids(result.recipes), ids(examples))
  assert.equal(result.recipes[1].category, '十分钟')
  assert.deepEqual(result.recipes[1].categoryIds, ['quick'])
  assert.deepEqual(result.recipes[1].steps, saved.recipe.steps)
  assert.deepEqual(result.recipes[1].records, old.records)
  assert.equal(result.recipes[1].version, old.version + 1)
  assert.equal((await api('recipes/middle?version=' + old.version, 'DELETE')).status, 409)
})

test('批量删除保留原位置，彻底清理后不可通过恢复接口取回，操作具有冲突保护', async t => {
  const { api, read, edit } = await demo(t)
  const before = await read()
  const deleted = await edit('deleteRecipes', { ids: ['last', 'first'] })
  assert.deepEqual(ids(deleted.recipes), ['middle'])
  assert.deepEqual(ids(deleted.trash), ['first', 'last'])
  assert.deepEqual(deleted.trash.map(x => x.index), [0, 2])
  assert.equal((await api('catalog', 'POST', { revision: before.revision, action: 'purgeRecipe', id: 'first' })).status, 409)
  const restored = await edit('restoreRecipe', { id: 'last' })
  assert.deepEqual(ids(restored.recipes), ['middle', 'last'])
  const purged = await edit('purgeRecipe', { id: 'first' })
  assert.deepEqual(purged.trash, [])
  assert.equal((await api('catalog', 'POST', { revision: purged.revision, action: 'restoreRecipe', id: 'first' })).status, 404)
  assert.deepEqual(await read(), purged)
})

test('按删除时间和菜谱版本校验旧卡片，确认期间重新删除同 ID 时即使误用新 revision 也拒绝', async t => {
  const { api, read, edit } = await demo(t)
  const id = 'first'
  const old = await edit('deleteRecipes', { ids: [id] })
  await edit('restoreRecipe', { id })
  const next = await edit('deleteRecipes', { ids: [id] })
  const { revision, libraryId } = next
  const item = next.trash[0]
  const snapshot = { id, revision, libraryId, expectedDeletedAt: item.deletedAt, expectedVersion: item.recipe.version }
  for (const action of ['restoreRecipe', 'purgeRecipe']) {
    for (const change of [{ revision: old.revision }, { expectedDeletedAt: '2020-01-01T00:00:01Z' },
        { expectedVersion: old.trash[0].recipe.version }]) {
      const res = await api('catalog', 'POST', { ...snapshot, action, ...change })
      assert.equal(res.status, 409)
      assert.deepEqual(await read(), next)
    }
  }
  assert.equal((await api('catalog', 'POST', { ...snapshot, action: 'restoreRecipe' })).status, 200)
  await edit('deleteRecipes', { ids: [id] })
  assert.equal((await edit('purgeRecipe', { id })).trash.length, 0)
})

test('离线清理不能直接移除电脑仍在使用的菜，电脑回收站只接受显式清理', async t => {
  const { api, read, edit } = await demo(t)
  const base = await edit('deleteRecipes', { ids: ['middle'] })
  const sync = (catalog, purgeIds) => api('sync', 'POST', {
    libraryId: catalog.libraryId, revision: catalog.revision, catalog, purgeIds,
  })
  const phone = structuredClone(base)
  phone.trash = []
  phone.recipes = [base.recipes[1]]
  for (const invalid of [null, 'first', [42], ['../first']]) {
    assert.equal((await sync(phone, invalid)).status, 400)
    assert.deepEqual(await read(), base)
  }
  const first = await sync(phone, ['first'])
  assert.equal(first.status, 200)
  assert.deepEqual(first.data.recipes, phone.recipes)
  assert.deepEqual(ids(first.data.trash), ['first', 'middle'])
  assert.deepEqual(first.data.trash[1], base.trash[0])
  assert.equal(first.data.trash[0].recipe.steps[0].notes[0].text, base.tips.find(t => t.id === 'reduce').text)
  const expiredOnPhone = { ...first.data, trash: [] }
  assert.deepEqual((await sync(expiredOnPhone)).data, first.data)
  const cleaned = await sync(expiredOnPhone, ['middle'])
  assert.deepEqual(ids(cleaned.data.trash), ['first'])
  const restored = await edit('restoreRecipe', { id: 'first' })
  assert.deepEqual(ids(restored.recipes), ['first', 'last'])
  assert.deepEqual(restored.trash, [])
})

test('超过 30 天的条目在加载和下一次修改时剔除，损坏或重复的回收站数据被拒绝', () => {
  assert.equal(keepDays, 30)
  const base = loadCatalog(examples, true)
  const deleted = editCatalog(base, { action: 'deleteRecipes', ids: ['first', 'last'] })
  deleted.trash[0].deletedAt = new Date(Date.now() - 30 * 86400000 - 100).toISOString()
  deleted.trash[1].deletedAt = new Date(Date.now() - 29 * 86400000).toISOString()
  assert.deepEqual(ids(loadCatalog(deleted).trash), ['last'])
  assert.deepEqual(ids(editCatalog(deleted, { action: 'usePrompt', id: 'default' }).trash), ['last'])
  assert.throws(() => editCatalog(deleted, { action: 'restoreRecipe', id: 'first' }), { status: 404 })
  for (const patch of [{ index: -1 }, { id: 'other' }, { deletedAt: 'bad' }, { recipe: null }])
    assert.throws(() => loadCatalog({ ...deleted, trash: [{ ...deleted.trash[1], ...patch }] }))
  assert.throws(() => loadCatalog({ ...base, trash: deleted.trash }))
  assert.throws(() => loadCatalog({ ...deleted, trash: [deleted.trash[1], deleted.trash[1]] }))
})
