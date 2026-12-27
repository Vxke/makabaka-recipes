import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { startServer } from '../app/server.mjs'

// Loopback, in-memory only. Simulate two clients or a delayed second POST.
async function web(t) {
  const { server, localUrl } = await startServer({ memory: true })
  t.after(() => { server.closeAllConnections(); server.close() })
  async function api(path, body, method = body ? 'POST' : 'GET') {
    const response = await fetch(localUrl + '/api/' + path, {
      method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    })
    return { status: response.status, data: await response.json() }
  }
  const read = async () => (await api('recipes')).data
  const catalog = async fields => api('catalog', { revision: (await read()).revision, ...fields })
  return { api, read, catalog }
}

test('新建菜谱回执丢失，同一次请求并发重试只有一份，回收站条目也不重复创建', async t => {
  const { api, read, catalog } = await web(t)
  const initial = await read()
  const requestId = randomUUID()
  const body = { ...initial.recipes[0], requestId, title: '同一条请求' }
  const results = await Promise.all([api('recipes', body), api('recipes', body)])
  assert.deepEqual(results.map(r => r.status).sort(), [201, 409])
  const saved = await read()
  assert.equal(saved.recipes.length, initial.recipes.length + 1)
  assert.equal(saved.recipes[0].id, requestId)
  assert.equal((await api('recipes', { ...body, title: '重试时不能覆盖' })).status, 409)
  assert.deepEqual(await read(), saved)
  assert.equal((await catalog({ action: 'deleteRecipes', ids: [requestId] })).status, 200)
  assert.equal((await api('recipes', body)).status, 409)
  assert.equal((await read()).trash[0].recipe.title, body.title)
  assert.equal((await api('recipes', { ...body, requestId: randomUUID() })).status, 201)
  assert.equal((await api('recipes', { ...body, requestId: 'example-pork' })).status, 400)
})

test('新建实践记录、注解、分类与模板均按请求编号去重，允许有意重复记录', async t => {
  const { read, catalog } = await web(t)
  const recipeId = (await read()).recipes[0].id
  const practice = { action: 'saveRecord', recipeId, rating: 4, note: '心得', date: '2026-01-10' }
  for (const data of [practice, { action: 'saveTip', title: '知识', text: '技巧' },
    { action: 'saveCategory', name: '本地分类' }, { action: 'savePrompt', name: '本地模板', body: '模板正文' }]) {
    const body = { ...data, requestId: randomUUID().replaceAll('-', '') }
    const original = await catalog(body)
    assert.equal(original.status, 200)
    assert.equal((await catalog(body)).status, 409)
    assert.deepEqual(await read(), original.data)
  }
  const next = await catalog({ ...practice, requestId: randomUUID() })
  assert.equal(next.status, 200)
  const [a, b] = next.data.recipes[0].records
  assert.notEqual(a.id, b.id)
  assert.equal(a.note, b.note)
})

test('收藏操作只更改收藏状态，忽略其他字段，拒绝已变动的菜谱和已过期的目录', async t => {
  const { read, catalog } = await web(t)
  const { recipes, revision } = await read()
  const old = recipes[0]
  const body = { action: 'favorite', id: old.id, version: old.version, favorite: !old.favorite,
    title: '旧标题', ingredients: [], minutes: 999, steps: [], records: [] }
  const first = await catalog(body)
  assert.equal(first.status, 200)
  const item = first.data.recipes[0]
  assert.deepEqual(item, { ...old, favorite: !old.favorite, version: old.version + 1, updatedAt: item.updatedAt })
  assert.equal((await catalog(body)).status, 409)
  assert.equal((await catalog({ ...body, version: item.version, revision })).status, 409)
  assert.deepEqual(await read(), first.data)
})
