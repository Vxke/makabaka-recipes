// 所有请求使用回环内存服务，ZIP 在内存中解读，文件和用户配置均不落盘。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { crc32 } from 'node:zlib'
import { startServer } from '../app/server.mjs'
import { offlineArchive } from '../app/offline.mjs'
import { loadCatalog } from '../app/catalog.mjs'

// 从中央目录反向读取，逐项确认本地头、UTF-8 名称、长度、STORE 格式及校验和。
function entries(bytes) {
  const files = new Map()
  const end = bytes.length - 22
  assert.equal(bytes.readUInt32LE(end), 0x06054b50)
  const count = bytes.readUInt16LE(end + 10)
  const first = bytes.readUInt32LE(end + 16)
  assert.equal(first + bytes.readUInt32LE(end + 12), end)
  let pos = first, local = 0
  for (let i = 0; i < count; i++) {
    assert.equal(bytes.readUInt32LE(pos), 0x02014b50)
    assert.equal(bytes.readUInt32LE(pos + 42), local)
    assert.equal(bytes.readUInt32LE(local), 0x04034b50)
    assert.equal(bytes.readUInt16LE(local + 6), 0x0800)
    assert.equal(bytes.readUInt16LE(local + 8), 0)
    const len = bytes.readUInt32LE(pos + 24)
    assert.equal(bytes.readUInt32LE(pos + 20), len)
    assert.equal(bytes.readUInt32LE(local + 18), len)
    const nameLength = bytes.readUInt16LE(pos + 28)
    const name = bytes.toString('utf8', pos + 46, pos + 46 + nameLength)
    assert.equal(bytes.readUInt16LE(local + 26), nameLength)
    assert.equal(bytes.toString('utf8', local + 30, local + 30 + nameLength), name)
    assert.match(name, /^(?:api\/(?:status|recipes)|index\.html|[a-z0-9_-]+\.(?:m?js|css|woff2?|ttf)|images\/[a-z0-9_-]+\.(?:webp|svg|png|jpe?g|avif|ico))$/i)
    assert.equal(files.has(name), false)
    const offset = local + 30 + nameLength + bytes.readUInt16LE(local + 28)
    const data = bytes.subarray(offset, offset + len)
    assert.equal(data.length, len)
    assert.equal(crc32(data), bytes.readUInt32LE(pos + 16))
    assert.equal(crc32(data), bytes.readUInt32LE(local + 14))
    files.set(name, data)
    local = offset + len
    pos += 46 + nameLength + bytes.readUInt16LE(pos + 30) + bytes.readUInt16LE(pos + 32)
  }
  assert.equal(local, first)
  assert.equal(pos, end)
  return files
}

test('离线包需授权，携带静态页面、离线状态和只读菜谱，不泄露配置、配对凭据及模板', async t => {
  const { server, localUrl, code } = await startServer({ memory: true })
  t.after(() => { server.close(); server.closeAllConnections() })
  let mobile = false
  server.prependListener('connection', socket =>
    Object.defineProperty(socket, 'remoteAddress', { get: () => mobile ? '192.168.1.22' : '127.0.0.1' }))
  async function api(path, method = 'GET', body, token) {
    return fetch(localUrl + '/api/' + path, {
      method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    })
  }
  const first = await (await api('recipes')).json()
  const config = await api('config', 'PUT', {
    llm: { endpoint: '', mode: 'gemini', model: 'private-server-model', apiKey: 'do-not-copy-me' },
    agent: { type: 'http', endpoint: 'http://127.0.0.1:8789/never-in-archive', apiKey: 'private-agent-key' },
  })
  assert.equal(config.status, 200)
  const selected = await (await api('catalog', 'POST', {
    revision: first.revision, action: 'savePrompt', name: 'secret-template-name', body: 'secret-template-body',
  })).json()
  const photo = 'data:image/jpeg;base64,/9j/2Q=='
  const before = await (await api('catalog', 'POST', {
    revision: selected.revision, action: 'saveRecord', recipeId: first.recipes[0].id, step: 1,
    date: '2026-12-27', rating: 5, note: '好吃，下次也这样做', photo,
  })).json()
  mobile = true
  assert.equal((await api('offline')).status, 401)
  assert.equal((await api('offline', 'GET', undefined, 'invalid')).status, 401)
  const { token } = await (await api('pair', 'POST', { code })).json()
  assert.equal((await api('offline', 'POST', {}, token)).status, 404)
  const [res, again] = await Promise.all([api('offline', 'GET', undefined, token), api('offline', 'GET', undefined, token)])
  assert.equal(res.status, 200)
  assert.equal(res.headers.get('content-type'), 'application/zip')
  assert.equal(res.headers.get('cache-control'), 'no-store')
  const bytes = Buffer.from(await res.arrayBuffer())
  assert.equal(Number(res.headers.get('content-length')), bytes.length)
  const files = entries(bytes)
  const repeated = entries(Buffer.from(await again.arrayBuffer()))
  const html = files.get('index.html').toString()
  for (const [, path] of html.matchAll(/(?:src|href)="\/([^"?#]+)"/g))
    assert.ok(files.has(path), '缺少静态资源 ' + path)
  for (const path of ['app.js', 'offline.js', 'cook.js', 'records.js', 'style.css', 'compose.mjs', 'images/pot.svg',
      'phone.js', 'sync-ui.js', 'sync.css', 'catalog.mjs', 'defaults.mjs', 'merge.mjs'])
    assert.ok(files.has(path), path)
  for (const secret of [token, 'private-server-model', 'do-not-copy-me', 'private-agent-key', 'never-in-archive', 'secret-template-name', 'secret-template-body'])
    assert.equal(bytes.includes(secret), false)
  const status = JSON.parse(files.get('api/status'))
  const data = JSON.parse(files.get('api/recipes'))
  assert.ok(Number.isFinite(Date.parse(status.generatedAt)))
  assert.deepEqual(status, {
    authorized: true, offline: true, memory: false, local: false, revision: before.revision, version: '1.7.0',
    libraryId: before.libraryId,
    video: { llm: false, agent: false }, generatedAt: data.generatedAt,
  })
  const { schema, libraryId, categories, tips, recipes, revision } = before
  assert.ok(libraryId)
  assert.deepEqual(data, { schema, libraryId, categories, tips, recipes, revision, generatedAt: status.generatedAt })
  assert.equal(data.recipes[0].records[0].photo, photo)
  for (const recipe of data.recipes) if (recipe.cover.startsWith('/images/')) assert.ok(files.has(recipe.cover.slice(1)))
  assert.equal(JSON.parse(repeated.get('api/recipes')).revision, revision)
  assert.equal((await (await api('status', 'GET', undefined, token)).json()).revision, revision)
  const changed = await (await api('catalog', 'POST', {
    revision, action: 'deleteRecipes', ids: [recipes[0].id],
  }, token)).json()
  const fresh = entries(Buffer.from(await (await api('offline', 'GET', undefined, token)).arrayBuffer()))
  assert.equal(JSON.parse(fresh.get('api/status')).revision, changed.revision)
  assert.deepEqual(JSON.parse(fresh.get('api/recipes')).recipes, changed.recipes)
  assert.ok(!fresh.get('api/recipes').includes(photo))
})

test('空菜谱也能离线打开，限制总包大小且超限时拒绝生成半份 ZIP', async () => {
  const book = loadCatalog([])
  const { chunks, length } = await offlineArchive(book, 'revision', '1.5')
  assert.deepEqual(JSON.parse(entries(Buffer.concat(chunks, length)).get('api/recipes')).recipes, [])
  await assert.rejects(offlineArchive(book, 'revision', '1.5', length - 1), { status: 413 })
  const row = { photo: 'a'.repeat(499999) }
  book.recipes.push({ cover: '', records: Array(538).fill(row) })
  await assert.rejects(offlineArchive(book, 'revision', '1.5'), { status: 413 })
})
