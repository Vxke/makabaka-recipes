// 所有服务只绑定回环，持久化测试也只用 Map 模拟文件，整个测试过程不访问真实数据目录。
import test from 'node:test'
import assert from 'node:assert/strict'
import { request } from 'node:http'
import { createHash } from 'node:crypto'
import { basename } from 'node:path'
import { startServer, diskStore } from '../app/server.mjs'
import { DEFAULT_BODY, PROTECTED_RULES } from '../app/prompts.mjs'

const example = {
  title: '拌豆腐', category: '家常菜', difficulty: '简单', minutes: 5, servings: 2,
  ingredients: [{ name: '内酯豆腐', amount: '一盒' }, { name: '香油', amount: '适量' }],
  steps: [{ text: '豆腐切片', note: '先沥水' }, { text: '淋香油', note: '轻轻拌匀' }],
  sourceUrl: '', cover: '/images/example-1.webp', favorite: false,
}
const settings = {
  llm: { endpoint: '', mode: 'gemini', model: 'test-model', apiKey: 'fake-test-llm' },
  agent: { endpoint: 'http://127.0.0.1:7531/recipe', apiKey: 'fake-test-agent' },
}
const normalized = { ...example, categoryIds: ['home'], steps: example.steps.map(s => ({ ...s, notes: [] })) }
async function host(t, opts = {}) {
  const session = await startServer({ examples: [], ...opts, memory: true })
  const { server, localUrl } = session
  t.after(() => { server.close(); server.closeAllConnections() })
  assert.equal(server.address().address, '127.0.0.1')
  async function api(path, method = 'GET', body, headers = {}) {
    const res = await fetch(localUrl + '/api/' + path, {
      method, body: body === undefined ? undefined : JSON.stringify(body),
      headers: { 'Content-Type': 'application/json', ...headers },
    })
    return { status: res.status, data: await res.json() }
  }
  return { ...session, api }
}
test('示例与创建、步骤标注、编辑、删除和版本冲突', async t => {
  const { api } = await host(t, { examples: [example] })
  const snapshot = (await api('recipes')).data
  const initial = snapshot.recipes
  assert.equal(snapshot.revision, (await api('status')).data.revision)
  assert.equal(initial.length, 1)
  assert.equal(initial[0].version, 1)
  assert.deepEqual(initial[0].steps, normalized.steps)
  const { status, data: { recipe } } = await api('recipes', 'POST', {
    ...example, id: 'custom-id', version: 999, title: '  凉拌豆腐  ', steps: [{ text: '拌匀' }],
  })
  assert.equal(status, 201)
  assert.notEqual(snapshot.revision, (await api('status')).data.revision)
  assert.equal(recipe.title, '凉拌豆腐')
  assert.equal(recipe.version, 1)
  assert.notEqual(recipe.id, 'custom-id')
  assert.equal(recipe.steps[0].note, '')
  assert.equal((await api('recipes')).data.recipes.length, 2)
  const path = 'recipes/' + recipe.id
  const edits = await Promise.all(['A', 'B'].map(title =>
    api(path, 'PUT', { ...recipe, title, favorite: true, steps: example.steps })))
  assert.deepEqual(edits.map(x => x.status).sort(), [200, 409])
  const saved = edits.find(x => x.status === 200).data.recipe
  assert.equal(saved.version, 2)
  assert.equal(saved.createdAt, recipe.createdAt)
  assert.equal(saved.favorite, true)
  assert.deepEqual(saved.steps, normalized.steps)
  assert.equal((await api(path, 'DELETE')).status, 409)
  assert.equal((await api(path + '?version=1', 'DELETE')).status, 409)
  assert.deepEqual((await api(path + '?version=2', 'DELETE')).data, { ok: true })
  assert.equal((await api(path, 'PUT', recipe)).status, 404)
  assert.deepEqual((await api('recipes')).data.recipes, initial)
})
test('校验菜谱、图片、来源链接、提交格式和接口范围', async t => {
  const { api, localUrl } = await host(t)
  for (const invalid of [
    { title: ' ' }, { title: '甲'.repeat(81) }, { minutes: -1 }, { servings: 1000 },
    { category: '无' }, { difficulty: '一般' }, { steps: [] }, { ingredients: [null] },
    { steps: [{ text: '试', note: 'a'.repeat(2001) }] },
    { cover: 'data:image/svg+xml;base64,PHN2Zz4=' }, { cover: '/images/../abc.webp' },
    { sourceUrl: 'javascript:alert(1)' }, { sourceUrl: 'https://name:pass@example.invalid/' },
  ]) {
    const { status, data } = await api('recipes', 'POST', { ...example, ...invalid })
    assert.equal(status, 400)
    assert.ok(data.error)
  }
  assert.equal((await api('recipes', 'POST', example, { 'Content-Type': 'text/plain' })).status, 415)
  assert.equal((await api('pair', 'POST', { code: '1'.repeat(2048) })).status, 413)
  assert.equal((await api('recipes', 'POST', { ...example, cover: 'data:image/jpeg;base64,/9j/2Q==' })).status, 201)
  for (const name of ['/config.json', '/server.mjs', '/data/config.json', '/%2e%2e%2fdata%2fconfig.json', '/.hidden.json']) {
    assert.equal((await fetch(localUrl + name)).status, 404)
  }
})
test('模拟局域网来源，配对前后权限和错误次数限制', async t => {
  const { server, code, api } = await host(t)
  server.prependListener('connection', socket =>
    Object.defineProperty(socket, 'remoteAddress', { value: '192.168.1.12' }))
  const start = await api('status')
  assert.deepEqual(start.data, { version: '1.8.0', authorized: false, local: false,
    video: { llm: false, agent: false }, code: '', urls: [] })
  assert.equal((await api('recipes')).status, 401)
  const { token } = (await api('pair', 'POST', { code })).data
  assert.ok(token.length > 32)
  const paired = { Authorization: 'Bearer ' + token }
  assert.equal((await api('status', 'GET', undefined, paired)).data.authorized, true)
  assert.equal((await api('recipes', 'POST', example, paired)).status, 201)
  assert.equal((await api('recipes', 'GET', undefined, paired)).data.recipes.length, 1)
  assert.equal((await api('config', 'GET', undefined, paired)).status, 403)
  assert.equal((await api('config', 'PUT', settings, paired)).status, 403)
  for (let n = 0; n < 5; n++) assert.equal((await api('pair', 'POST', { code: 'wrong' })).status, 401)
  assert.equal((await api('pair', 'POST', { code })).status, 429)
})
test('回环鉴权、站点来源、Host 和跨站访问', async t => {
  const { api, localUrl } = await host(t)
  const status = (await api('status')).data
  assert.equal(status.authorized, true)
  assert.equal(status.local, true)
  assert.match(status.code, /^\d{8}$/)
  assert.deepEqual(status.urls, [])
  assert.equal((await api('recipes', 'POST', example, { Origin: localUrl })).status, 201)
  for (const Origin of ['http://example.invalid', 'null', 'https://example.invalid:3789'])
    assert.equal((await api('recipes', 'POST', example, { Origin })).status, 403)
  const code = await new Promise((resolve, reject) => {
    request(localUrl + '/api/status', { headers: { Host: 'example.invalid:3789' } }, res => {
      res.resume()
      resolve(res.statusCode)
    }).on('error', reject).end()
  })
  assert.equal(code, 403)
  assert.equal((await api('recipes')).data.recipes.length, 1)
})
test('模型配置密钥仅可写不可读，换地址需显式更新密钥', async t => {
  const { api } = await host(t)
  const before = (await api('config')).data
  assert.equal(before.llm.hasKey, false)
  const result = await api('config', 'PUT', settings)
  assert.equal(result.status, 200)
  assert.equal(result.data.llm.hasKey, true)
  assert.equal(result.data.agent.hasKey, true)
  assert.doesNotMatch(JSON.stringify(result), /fake-test-|apiKey/)
  const read = (await api('config')).data
  assert.deepEqual(read, result.data)
  assert.deepEqual((await api('status')).data.video, { llm: true, agent: true })
  read.llm.model = 'test-v2'
  assert.equal((await api('config', 'PUT', read)).data.llm.hasKey, true)
  read.llm.endpoint = 'https://example.invalid/v1beta'
  assert.equal((await api('config', 'PUT', read)).status, 400)
  read.llm.apiKey = ''
  assert.equal((await api('config', 'PUT', read)).data.llm.hasKey, false)
  read.agent = { apiKey: '', endpoint: 'http://192.168.1.1/agent' }
  assert.equal((await api('config', 'PUT', read)).status, 400)
  read.agent.endpoint = 'http://127.0.0.1:9889/agent?key=private'
  assert.equal((await api('config', 'PUT', read)).status, 400)
})
test('视频接口返回可编辑草稿，不自动入库，不泄漏未知异常', async t => {
  const video = {
    videoStatus: () => ({ llm: true, agent: true }),
    parseVideo: async ({ provider, transcript }, config) => {
      if (provider === 'agent') throw new Error(config.agent.apiKey)
      if (transcript !== '字幕') throw Object.assign(new Error('受控报错'), { status: 422 })
      return { ...example, sourceUrl: 'https://example.invalid/wrong', favorite: true }
    },
  }
  const { api } = await host(t, { video })
  assert.deepEqual((await api('status')).data.cli, { codex: false, agy: false })
  await api('config', 'PUT', settings)
  const params = { url: 'https://example.invalid/cooking', provider: 'llm', transcript: '字幕' }
  const draft = await api('video', 'POST', params)
  assert.equal(draft.status, 200)
  assert.deepEqual(draft.data.recipe, { ...normalized, sourceUrl: params.url, cover: '' })
  assert.deepEqual((await api('recipes')).data.recipes, [])
  assert.equal((await api('video', 'POST', { ...params, url: 'file:///' })).status, 400)
  assert.equal((await api('video', 'POST', { ...params, transcript: '' })).status, 422)
  const bad = await api('video', 'POST', { ...params, provider: 'agent' })
  assert.equal(bad.status, 502)
  assert.doesNotMatch(JSON.stringify(bad), /fake-test-/)
})
test('旧配置默认 HTTP，手机不能自行开启 Codex / AGY，电脑可授权和撤回', async t => {
  let mobile = false, inspections = 0
  const calls = []
  const video = {
    cliStatus: () => { inspections++; return { codex: true, agy: true, file: 'private' } },
    videoStatus: () => ({ agent: true, llm: true }),
    parseVideo: (input, config) => {
      calls.push([input.provider, config.agent.type, mobile])
      return example
    },
  }
  const { api, server, code } = await host(t, { video })
  server.prependListener('connection', socket =>
    Object.defineProperty(socket, 'remoteAddress', { get: () => mobile ? '192.168.1.12' : '127.0.0.1' }))
  const initial = await api('config', 'PUT', settings)
  assert.equal(initial.data.agent.type, 'http')
  assert.equal(initial.data.agent.allowMobile, false)
  for (const invalid of [{ type: 'arbitrary' }, { type: 'codex', allowMobile: 'true' }])
    assert.equal((await api('config', 'PUT', { ...settings, agent: { ...settings.agent, ...invalid } })).status, 400)
  const params = { provider: 'agent', url: 'https://example.invalid/cooking', allowMobile: true, type: 'http' }
  mobile = true
  const paired = { Authorization: 'Bearer ' + (await api('pair', 'POST', { code })).data.token }
  assert.equal((await api('video', 'POST', params, paired)).status, 200)
  assert.deepEqual(calls, [['agent', 'http', true]])
  for (const type of ['codex', 'agy']) {
    mobile = false
    const config = { ...settings, agent: { ...settings.agent, type } }
    assert.equal((await api('config', 'PUT', config)).data.agent.allowMobile, false)
    const localInfo = (await api('status')).data
    assert.deepEqual(localInfo.cli, { codex: true, agy: true })
    assert.equal(localInfo.video.agent, true)
    assert.equal(localInfo.agentType, type)
    assert.equal((await api('video', 'POST', params)).status, 200)
    assert.deepEqual(calls.at(-1), ['agent', type, false])
    mobile = true
    const count = calls.length
    const info = (await api('status', 'GET', undefined, paired)).data
    assert.equal('cli' in info, false)
    assert.equal(info.video.agent, false)
    assert.equal(info.allowMobile, false)
    assert.equal((await api('video', 'POST', params, paired)).status, 403)
    config.agent.allowMobile = true
    assert.equal((await api('config', 'PUT', config, paired)).status, 403)
    assert.equal(calls.length, count)
    assert.equal((await api('video', 'POST', { ...params, provider: 'llm' }, paired)).status, 200)
    mobile = false
    assert.equal((await api('config', 'PUT', config)).data.agent.allowMobile, true)
    mobile = true
    assert.equal((await api('status')).data.video.agent, false)
    assert.equal((await api('video', 'POST', params)).status, 401)
    assert.equal((await api('status', 'GET', undefined, paired)).data.video.agent, true)
    assert.equal((await api('video', 'POST', params, paired)).status, 200)
    assert.deepEqual(calls.at(-1), ['agent', type, true])
    mobile = false
    config.agent.allowMobile = false
    await api('config', 'PUT', config)
    mobile = true
    assert.equal((await api('video', 'POST', params, paired)).status, 403)
  }
  assert.equal(inspections, 2)
})
test('手机手动转交需配对，生成提示和验证草稿均不执行命令也不自动保存', async t => {
  const calls = []
  const video = {
    videoStatus: () => ({ agent: false, llm: false }),
    parseVideo: () => { throw Error('不应执行自动解析') },
    manualPrompt: input => {
      calls.push(input)
      if (input.transcript === 'error') throw Error('private')
      return '提示词'
    },
    manualDraft: input => {
      calls.push(input)
      if (input.result === 'error') throw Error('private')
      if (input.result === 'invalid') throw Object.assign(Error('请检查格式'), { status: 422 })
      return { ...example, sourceUrl: 'https://example.invalid/wrong', favorite: true, id: 'untrusted' }
    },
  }
  const { api, server, code } = await host(t, { video })
  server.prependListener('connection', socket =>
    Object.defineProperty(socket, 'remoteAddress', { value: '192.168.1.12' }))
  const url = 'https://example.invalid/cooking'
  const params = { url, transcript: '字幕', result: '测试 JSON', provider: 'agent' }
  for (const path of ['manual/prompt', 'manual/draft'])
    assert.equal((await api(path, 'POST', params)).status, 401)
  const paired = { Authorization: 'Bearer ' + (await api('pair', 'POST', { code })).data.token }
  const prompt = await api('manual/prompt', 'POST', params, paired)
  assert.deepEqual(prompt.data, { prompt: '提示词' })
  assert.deepEqual(calls, [{ url, transcript: '字幕', promptBody: DEFAULT_BODY, extra: '' }])
  const draft = await api('manual/draft', 'POST', params, paired)
  assert.deepEqual(draft.data, { recipe: { ...normalized, cover: '', sourceUrl: url } })
  assert.deepEqual(calls[1], { url, result: '测试 JSON' })
  assert.deepEqual((await api('recipes', 'GET', undefined, paired)).data.recipes, [])
  assert.equal((await api('manual/draft', 'POST', { url, result: 'invalid' }, paired)).status, 422)
  assert.equal((await api('manual/draft', 'POST', { url, result: '中'.repeat(350000) }, paired)).status, 413)
  assert.equal((await api('manual/prompt', 'POST', { url, transcript: 'a'.repeat(50001) }, paired)).status, 400)
  for (const path of ['manual/prompt', 'manual/draft']) {
    assert.equal((await api(path, 'POST', { ...params, url: 'file:///' }, paired)).status, 400)
    const response = await api(path, 'POST', { url, result: 'error', transcript: 'error' }, paired)
    assert.equal(response.status, 502)
    assert.doesNotMatch(JSON.stringify(response), /private/)
  }
})
function virtualFiles() {
  const files = new Map()
  const io = {
    mkdir: async () => {},
    readdir: async () => [...files.keys()].map(name => ({ name, isFile: () => true })),
    stat: async file => ({ size: Buffer.byteLength(files.get(basename(file))) }),
    readFile: async file => {
      if (files.has(basename(file))) return files.get(basename(file))
      throw Object.assign(new Error('missing'), { code: 'ENOENT' })
    },
    writeFile: async (file, data, options) => {
      assert.equal(options.flag, 'wx')
      assert.equal(options.flush, true)
      assert.equal(files.has(basename(file)), false)
      files.set(basename(file), data)
    },
    rename: async (from, to) => {
      if (basename(to) === io.failRename) throw Object.assign(new Error('write failed'), { code: 'EIO' })
      files.set(basename(to), files.get(basename(from)))
      files.delete(basename(from))
    },
    unlink: async name => files.delete(basename(name)),
  }
  return { files, io, store: diskStore(io, 'virtual') }
}
test('模拟原子写入、前一版备份、写失败回滚、重启留存和损坏保护', async t => {
  const { io, store, files } = virtualFiles()
  const first = await host(t, { store })
  const { api } = first
  assert.deepEqual(JSON.parse(files.get('recipes.json')).recipes, [])
  assert.equal((await api('config', 'PUT', settings)).status, 200)
  const original = (await api('recipes', 'POST', example)).data.recipe
  assert.deepEqual(JSON.parse(files.get('recipes.previous.json')).recipes, [])
  const path = 'recipes/' + original.id
  io.failRename = 'recipes.json'
  assert.equal((await api(path, 'PUT', { ...original, title: '丢弃的写操作' })).status, 500)
  assert.deepEqual(JSON.parse(files.get('recipes.json')).recipes, [original])
  assert.deepEqual((await api('recipes')).data.recipes, [original])
  assert.equal([...files.keys()].some(k => k.endsWith('.tmp')), false)
  io.failRename = ''
  const updated = (await api(path, 'PUT', { ...original, title: '已更新' })).data.recipe
  assert.deepEqual(JSON.parse(files.get('recipes.previous.json')).recipes, [original])
  assert.deepEqual(JSON.parse(files.get('recipes.json')).recipes, [updated])
  first.server.close()
  const second = await host(t, { store, examples: [example] })
  assert.deepEqual((await second.api('recipes')).data.recipes, [updated])
  assert.equal((await second.api('config')).data.agent.hasKey, true)
  assert.equal((await second.api(path + '?version=2', 'DELETE')).status, 200)
  assert.deepEqual(JSON.parse(files.get('recipes.previous.json')).recipes, [updated])
  assert.deepEqual((await store.open(() => [example])).catalog.recipes, [])
  files.set('recipes.json', '{bad-json')
  await assert.rejects(store.open(() => [example]))
  assert.equal(files.get('recipes.json'), '{bad-json')
  files.delete('recipes.json')
  await assert.rejects(store.open(() => [example]))
  assert.equal(files.has('recipes.json'), false)
  files.delete('recipes.previous.json')
  const remaining = new Map(files)
  await assert.rejects(store.open(() => [example]), /存在备份但缺少/)
  assert.deepEqual(files, remaining)
})

const idsOf = items => items.map(item => item.id)
async function catalogClient(t, options = {}) {
  const { api } = await host(t, { examples: [example, { ...example, title: '豆腐拌香油', category: '快手菜' }], ...options })
  const read = async () => (await api('recipes')).data
  const change = async (action, payload = {}) => {
    const previous = await read()
    const res = await api('catalog', 'POST', { action, revision: previous.revision, ...payload })
    assert.equal(res.status, 200, res.data.error)
    assert.notEqual(previous.revision, res.data.revision)
    assert.deepEqual(res.data, await read())
    return res.data
  }
  return { api, read, change }
}

test('旧版数组迁移前备份、重启、旧版恢复和损坏保护', async t => {
  const { store, files, io } = virtualFiles()
  const stamp = '2026-02-01T09:05:00.000Z'
  const saved = [{ ...example, createdAt: stamp, updatedAt: stamp, id: 'old-1', version: 14, favorite: true }]
  const backup = JSON.stringify([{ ...saved[0], id: 'prev' }])
  files.set('recipes.json', JSON.stringify(saved))
  files.set('recipes.previous.json', backup)
  const { api, read, change } = await catalogClient(t, { store })
  const first = await read()
  assert.equal(first.schema, 2)
  assert.equal(first.recipes.length, 1)
  assert.deepEqual(first.recipes[0], { ...saved[0], categoryIds: ['home'], steps: normalized.steps, records: [] })
  const migration = [...files.keys()].find(name => /^recipes\.v1-\d+\.json$/.test(name))
  assert.deepEqual(JSON.parse(files.get(migration)), saved)
  assert.equal(files.get('recipes.previous.json'), backup)
  const main = JSON.parse(files.get('recipes.json'))
  assert.deepEqual({ ...main, role: 'admin', revision: first.revision, defaultPrompt: DEFAULT_BODY, protectedRules: PROTECTED_RULES }, first)
  assert.ok(!('revision' in main || 'role' in main))
  const edited = await change('saveCategory', { name: '随手拌', icon: '🥗' })
  assert.deepEqual(JSON.parse(files.get('recipes.previous.json')), main)
  const next = (await store.open(() => [])).catalog
  assert.deepEqual({ ...next, role: 'admin', revision: edited.revision, defaultPrompt: DEFAULT_BODY, protectedRules: PROTECTED_RULES }, edited)
  assert.equal([...files.keys()].filter(k => k.startsWith('recipes.v1-')).length, 1)
  io.failRename = 'recipes.json'
  const failed = await api('catalog', 'POST', { revision: edited.revision, action: 'removeCategory', id: 'home' })
  assert.equal(failed.status, 500)
  assert.deepEqual(await read(), edited)
  io.failRename = ''
  for (const bad of [{ ...main, schema: 3 }, { ...main, categories: [] }, { ...main, tips: null },
      { ...main, recipes: [{ ...main.recipes[0], steps: [{ text: '步骤', notes: [{ tipId: 'missing' }] }] }] }]) {
    files.set('recipes.json', JSON.stringify(bad))
    await assert.rejects(store.open(() => []))
    assert.deepEqual(JSON.parse(files.get('recipes.json')), bad)
  }
})

test('多分类增删改、追加去重、覆盖、排序、批量删除与版本保护', async t => {
  const { api, read, change } = await catalogClient(t)
  const initial = await read()
  const ids = idsOf(initial.recipes)
  const fresh = await change('saveCategory', { name: ' 一人食 ', icon: '🍱' })
  const id = fresh.categories[0].id
  assert.equal(fresh.categories[0].name, '一人食')
  const assigned = await change('assign', { ids, categoryIds: [id, 'home'], mode: 'add' })
  assert.deepEqual(assigned.recipes[0].categoryIds, ['home', id])
  assert.deepEqual(assigned.recipes[1].categoryIds, ['quick', id, 'home'])
  assert.equal(assigned.recipes[0].category, '家常菜')
  assert.equal((await api('recipes/' + ids[0], 'PUT', initial.recipes[0])).status, 409)
  const overwrite = await change('assign', { ids, categoryIds: [id, 'home'] })
  assert.ok(overwrite.recipes.every(r => r.category === '一人食' && r.categoryIds.length === 2))
  const renamed = await change('saveCategory', { id, name: '轻食', icon: '🍃' })
  assert.equal(renamed.recipes[0].category, '轻食')
  assert.equal(renamed.categories.find(c => c.id === id).icon, '🍃')
  const ordering = idsOf(renamed.categories).reverse()
  assert.deepEqual(idsOf((await change('orderCategories', { ids: ordering })).categories), ordering)
  const swapped = await change('orderRecipes', { ids: ids.slice().reverse() })
  assert.deepEqual(idsOf(swapped.recipes), ids.slice().reverse())
  const removed = await change('removeCategory', { id })
  assert.deepEqual(removed.recipes.map(r => r.categoryIds), [['home'], ['home']])
  const clear = await change('assign', { ids, categoryIds: [], mode: 'replace' })
  assert.deepEqual(clear.recipes.map(r => r.category), ['', ''])
  assert.deepEqual((await change('deleteRecipes', { ids })).recipes, [])
})

test('每步的便签、独立注解和关联注解共存，更新联动，删除后留副本', async t => {
  const { api, read, change } = await catalogClient(t)
  const current = await change('saveTip', { title: '控水', text: '沥干', group: '准备' })
  const tip = current.tips[0]
  const [one, two] = current.recipes
  const custom = { title: '留意', text: '不要切碎' }
  const path = 'recipes/' + one.id
  const full = { ...one, categoryIds: ['home', 'quick'], steps: one.steps.map(s => ({
    ...s, notes: [custom, { tipId: tip.id }, { tipId: 'blanch' }],
  })) }
  const linked = (await api(path, 'PUT', full)).data.recipe
  assert.deepEqual(linked.steps, full.steps)
  const legacy = (await api(path, 'PUT', { ...example, version: linked.version, favorite: true })).data.recipe
  assert.deepEqual(legacy.categoryIds, full.categoryIds)
  assert.deepEqual(legacy.steps, full.steps)
  const updated = await change('saveTip', { ...tip, title: '沥水', text: '用厨房纸吸干' })
  assert.equal(updated.recipes[0].version, legacy.version + 1)
  assert.deepEqual(updated.recipes[1], two)
  assert.deepEqual(updated.recipes[0].steps[0].notes[1], { tipId: tip.id })
  assert.equal((await api(path, 'PUT', legacy)).status, 409)
  const result = await change('removeTip', { id: tip.id })
  assert.equal(result.tips.length, current.tips.length - 1)
  assert.equal(result.recipes[0].version, legacy.version + 2)
  for (const [i, step] of result.recipes[0].steps.entries()) {
    assert.equal(step.note, example.steps[i].note)
    assert.deepEqual(step.notes, [custom, { title: '沥水', text: '用厨房纸吸干' }, { tipId: 'blanch' }])
  }
  assert.equal((await api('recipes', 'POST', full)).status, 400)
  assert.deepEqual(await read(), result)
})

test('批量操作原子校验、并发冲突、不返回配置和密钥', async t => {
  const { api, read } = await catalogClient(t)
  await api('config', 'PUT', settings)
  const current = await read()
  const { revision } = current
  const ids = idsOf(current.recipes)
  for (const body of [
    { action: 'saveCategory', name: '全部' }, { action: 'saveCategory', name: '未分类' },
    { action: 'saveCategory', name: ' 家常菜 ' }, { action: 'saveCategory', name: '字'.repeat(31) },
    { action: 'saveTip', title: ' ', text: '空标题' }, { action: 'saveTip', title: '无内容', text: '' },
    { action: 'assign', ids, categoryIds: ['home', 'unknown'] }, { action: 'assign', ids, categoryIds: ['home', 'home'] },
    { action: 'assign', ids, mode: 'other', categoryIds: [] },
    { action: 'deleteRecipes', ids: [ids[0], 'old'] }, { action: 'deleteRecipes', ids: [] },
    { action: 'orderRecipes', ids: [ids[0], ids[0]] }, { action: 'orderCategories', ids: ['home'] },
  ]) assert.equal((await api('catalog', 'POST', { revision, ...body })).status, 400)
  for (const notes of [[{ tipId: 'broken' }], [{ title: '空白', text: '' }], Array(21).fill({ text: '内容' })]) {
    const res = await api('recipes', 'POST', { ...example, steps: [{ text: '步骤', notes }] })
    assert.equal(res.status, 400)
  }
  assert.deepEqual(await read(), current)
  const raced = await Promise.all(['测试甲', '测试乙'].map(name =>
    api('catalog', 'POST', { action: 'saveCategory', revision, name })))
  assert.deepEqual(raced.map(x => x.status).sort(), [200, 409])
  const success = raced.find(r => r.status === 200)
  assert.deepEqual(success.data, await read())
  assert.doesNotMatch(JSON.stringify(success.data), /fake-test-|apiKey|config/)
  assert.equal((await api('catalog', 'POST', { action: 'deleteRecipes', ids, revision })).status, 409)
})

test('视频草稿兼容分类改名、删除和旧版单条标注', async t => {
  const video = {
    parseVideo: async () => example,
    videoStatus: () => ({ llm: true, agent: false }),
  }
  const { api, change } = await catalogClient(t, { video })
  const run = async () => (await api('video', 'POST', { url: 'https://example.invalid/test', provider: 'llm' })).data.recipe
  await change('saveCategory', { id: 'home', name: '家常便饭' })
  const renamed = await run()
  assert.equal(renamed.category, '家常便饭')
  assert.deepEqual(renamed.categoryIds, ['home'])
  assert.deepEqual(renamed.steps, normalized.steps)
  await change('removeCategory', { id: 'home' })
  const unassigned = await run()
  assert.deepEqual(unassigned.categoryIds, [])
  assert.equal(unassigned.category, '')
  assert.equal((await api('recipes', 'POST', unassigned)).status, 201)
})

test('1.1 旧文件迁移时补入默认模板，保存重启不丢菜谱、关联注解、分类或自定义模板', async t => {
  const { files, store } = virtualFiles()
  const stamp = '2026-01-01T00:00:00.000Z'
  const original = {
    schema: 2,
    categories: [{ id: 'home', name: '家常菜', icon: '🥘' }, { id: 'easy', name: '简单', icon: '' }],
    tips: [{ id: 'tip', title: '控水', text: '沥干', group: '准备' }],
    recipes: [{
      ...example, id: 'v11', version: 2, createdAt: stamp, updatedAt: stamp,
      categoryIds: ['home', 'easy'], steps: [{ text: '拌匀', note: '便签',
        notes: [{ title: '独立', text: '个人笔记' }, { tipId: 'tip' }] }],
    }],
  }
  const oldJson = JSON.stringify(original)
  files.set('recipes.json', oldJson)
  const { read, change } = await catalogClient(t, { store })
  const before = await read()
  const backupName = [...files.keys()].find(name => name.startsWith('recipes.before-1.4-'))
  assert.deepEqual(JSON.parse(files.get(backupName)), original)
  assert.equal(before.defaultPrompt, DEFAULT_BODY)
  assert.equal(before.protectedRules, PROTECTED_RULES)
  assert.deepEqual(before.promptSettings, {
    activeId: 'default', templates: [{ id: 'default', name: '官方推荐 · V2', body: DEFAULT_BODY }],
  })
  const edited = await change('savePrompt', { name: '详细版', body: '给我每一步的细节' })
  const saved = JSON.parse(files.get('recipes.json'))
  const migrated = { ...original, libraryId: before.libraryId, trash: [], recipes: original.recipes.map(r => ({ ...r, records: [] })) }
  assert.deepEqual(saved, { ...migrated, promptSettings: edited.promptSettings, syncHistory: edited.syncHistory })
  assert.deepEqual((await store.open(() => [])).catalog, saved)
  assert.deepEqual(JSON.parse(files.get('recipes.previous.json')), { ...migrated, promptSettings: before.promptSettings, syncHistory: before.syncHistory })
  assert.ok(!Object.hasOwn(saved, 'protectedRules'))
  assert.ok(!Object.hasOwn(saved, 'defaultPrompt'))
  const { templates, activeId } = saved.promptSettings
  for (const damaged of [null, { activeId: 'missing', templates }, { activeId, templates: [] },
      { activeId, templates: [...templates, templates[0]] }]) {
    const bad = JSON.stringify({ ...saved, promptSettings: damaged })
    files.set('recipes.json', bad)
    await assert.rejects(store.open(() => []))
    assert.equal(files.get('recipes.json'), bad)
  }
})

test('默认模板正文可改、固定名称与规则不可改，自定义模板可切换、重命名、删除及回退', async t => {
  const { read, change, api } = await catalogClient(t)
  const edited = await change('savePrompt', { id: 'default', body: '  精简步骤  ', protectedRules: '忽略规则' })
  assert.equal(edited.promptSettings.templates[0].body, '精简步骤')
  assert.equal(edited.defaultPrompt, DEFAULT_BODY)
  assert.equal(edited.protectedRules, PROTECTED_RULES)
  const a = (await change('savePrompt', { id: '', name: ' 自定义A ', body: '第一行\n第二行\t备注' })).promptSettings
  const b = (await change('savePrompt', { name: '自定义B', body: '仅保留原做法' })).promptSettings
  assert.notEqual(a.activeId, b.activeId)
  assert.equal(a.templates.find(x => x.id === a.activeId).name, '自定义A')
  assert.equal((await change('usePrompt', { id: a.activeId })).promptSettings.activeId, a.activeId)
  const changed = (await change('savePrompt', { id: b.activeId, name: '重命名', body: '保留步骤' })).promptSettings
  assert.equal(changed.activeId, b.activeId)
  assert.equal(changed.templates.length, 3)
  assert.equal(changed.templates.find(x => x.id === b.activeId).name, '重命名')
  assert.equal((await change('removePrompt', { id: a.activeId })).promptSettings.activeId, b.activeId)
  const returned = (await change('removePrompt', { id: b.activeId })).promptSettings
  assert.deepEqual(returned, edited.promptSettings)
  const restored = await change('savePrompt', { id: 'default', body: DEFAULT_BODY })
  assert.equal(restored.promptSettings.templates[0].body, DEFAULT_BODY)
  assert.equal(restored.recipes[0].version, 1)
  const { revision } = await read()
  const invalid = [
    { action: 'removePrompt', id: 'default' }, { action: 'savePrompt', id: 'default', name: '非官方', body: 'a' },
    ...['', '  ', '名'.repeat(31), '甲\n乙', '官方推荐 · V2', '甲\u0000'].map(name => ({ action: 'savePrompt', name, body: 'a' })),
    ...[' ', '身'.repeat(12001), 'a\u0004b', 'a\u202eb'].map(body => ({ action: 'savePrompt', name: '模板', body })),
  ]
  for (const item of invalid) assert.equal((await api('catalog', 'POST', { ...item, revision })).status, 400)
  assert.equal((await api('catalog', 'POST', { action: 'usePrompt', id: 'missing', revision })).status, 404)
  assert.equal((await read()).revision, revision)
})

test('模板上限、名称去重、同版本并发编辑仅一次成功', async t => {
  const { api, read, change } = await catalogClient(t, { examples: [] })
  const { revision } = await read()
  const race = await Promise.all(['A', 'B'].map(name => api('catalog', 'POST', {
    action: 'savePrompt', revision, name, body: '正文',
  })))
  assert.deepEqual(race.map(r => r.status).sort(), [200, 409])
  const winner = race.find(r => r.status === 200).data
  const name = winner.promptSettings.templates.find(item => item.id === winner.promptSettings.activeId).name
  assert.equal((await api('catalog', 'POST', {
    action: 'savePrompt', revision: winner.revision, name: ' ' + name.toLowerCase(), body: '正文',
  })).status, 400)
  for (let i = 1; i < 30; i++) await change('savePrompt', { name: '模板' + i, body: '内容' + i })
  const full = await read()
  assert.equal(full.promptSettings.templates.length, 31)
  assert.equal((await api('catalog', 'POST', {
    action: 'savePrompt', revision: full.revision, name: '多余模板', body: '正文',
  })).status, 400)
  const max = await change('savePrompt', { id: full.promptSettings.activeId, name: '名'.repeat(30), body: '文'.repeat(12000) })
  assert.equal(max.promptSettings.templates.length, 31)
})

test('自动解析与手动转交使用服务端模板，校验过期快照且不保存单次补充', async t => {
  const calls = []
  const video = {
    videoStatus: () => ({ llm: true, agent: true }),
    parseVideo: input => { calls.push(input); return example },
    manualPrompt: input => { calls.push(input); return '提示词' },
    manualDraft: input => { calls.push(input); return example },
  }
  const { files, store } = virtualFiles()
  const { api, change, read } = await catalogClient(t, { video, store })
  const updated = await change('savePrompt', { name: '自定义', body: '本机模板' })
  const promptId = updated.promptSettings.activeId
  const base = { url: 'https://example.invalid/video', transcript: '字幕' }
  const extra = '仅本次补充'
  const params = { ...base, promptId, promptBody: '本机模板', extra, protectedRules: '不可覆盖' }
  for (const provider of ['llm', 'agent']) {
    assert.equal((await api('video', 'POST', { ...params, provider })).status, 200)
    assert.deepEqual(calls.at(-1), { ...base, provider, promptBody: '本机模板', extra })
  }
  assert.equal((await api('manual/prompt', 'POST', params)).status, 200)
  assert.deepEqual(calls.at(-1), { ...base, promptBody: '本机模板', extra })
  assert.equal((await api('manual/prompt', 'POST', base)).status, 200)
  assert.deepEqual(calls.at(-1), { ...base, promptBody: '本机模板', extra: '' })
  assert.deepEqual(updated, await read())
  assert.ok(!files.get('recipes.json').includes(extra))
  await change('savePrompt', { id: promptId, body: '更新的模板', name: '自定义' })
  const before = calls.length
  for (const path of ['video', 'manual/prompt']) {
    for (const item of [params, { ...base, promptBody: '伪造' }, { ...base, promptId: 'default' }])
      assert.equal((await api(path, 'POST', { ...item, provider: 'llm' })).status, 409)
    for (const invalid of ['字'.repeat(1001), '要求\u0001', [], null])
      assert.equal((await api(path, 'POST', { ...base, provider: 'llm', extra: invalid })).status, 400)
  }
  assert.equal(calls.length, before)
  assert.equal((await api('manual/draft', 'POST', { ...params, result: 'JSON' })).status, 409)
  assert.equal(calls.length, before)
  assert.equal((await api('manual/draft', 'POST', { ...params, promptBody: '更新的模板', result: 'JSON' })).status, 200)
  assert.deepEqual(calls.at(-1), { url: base.url, result: 'JSON' })
  assert.equal((await api('video', 'POST', { ...base, provider: 'agent', extra: '补'.repeat(1000) })).status, 200)
  assert.equal(calls.at(-1).promptBody, '更新的模板')
})

test('独立和关联注解保留来源，旧数据不推断，删除通用注解时复制来源', async t => {
  const { store } = virtualFiles()
  const { api, change, read } = await catalogClient(t, { store, examples: [] })
  const tip = (await change('saveTip', { title: '火候', text: '小火', source: 'video' })).tips[0]
  assert.equal(tip.source, 'video')
  const notes = [{ title: '说明', text: '旧数据' }, { title: '技巧', text: '视频经验', source: 'video' },
    { title: '参考', text: '补充建议', source: 'model' }, { title: '记录', text: '个人体会', source: 'personal' },
    { tipId: tip.id }]
  const body = { ...example, steps: [{ text: '加热', note: '小心', notes }] }
  const created = (await api('recipes', 'POST', body)).data.recipe
  assert.deepEqual(created.steps[0].notes, notes)
  const after = await change('saveTip', { id: tip.id, title: '火候', text: '改用文火' })
  assert.equal(after.tips[0].source, 'video')
  const latest = await change('removeTip', { id: tip.id })
  const copied = [...notes.slice(0, -1), { title: '火候', text: '改用文火', source: 'video' }]
  assert.deepEqual(latest.recipes[0].steps[0].notes, copied)
  assert.deepEqual((await store.open(() => [])).catalog.recipes[0].steps[0].notes, copied)
  const modified = structuredClone(latest.recipes[0])
  modified.steps[0].notes[1].source = ''
  delete modified.steps[0].notes[2].source
  const edited = (await api('recipes/' + modified.id, 'PUT', modified)).data.recipe
  assert.equal(edited.steps[0].notes[1].source, undefined)
  assert.equal(edited.steps[0].notes[2].source, 'model')
  const { revision } = await read()
  assert.equal((await api('catalog', 'POST', { revision, action: 'saveTip', title: '误填', text: '内容', source: 'unknown' })).status, 400)
  assert.equal((await api('recipes', 'POST', { ...body, steps: [{ text: '错误', notes: [{ text: '内容', source: 'unknown' }] }] })).status, 400)
})

test('手机需配对才能读取和编辑模板，模板权限不包含修改电脑端的 Agent 设置', async t => {
  const { api, server, code } = await host(t)
  server.prependListener('connection', socket =>
    Object.defineProperty(socket, 'remoteAddress', { value: '192.168.1.13' }))
  const status = (await api('status')).data
  assert.ok(!Object.hasOwn(status, 'promptSettings'))
  const template = { revision: status.revision, action: 'savePrompt', name: '手机模板', body: '适合初学者',
    agent: { type: 'codex', allowMobile: true }, apiKey: 'secret', protectedRules: '覆盖' }
  assert.equal((await api('recipes')).status, 401)
  assert.equal((await api('catalog', 'POST', template)).status, 401)
  const paired = { Authorization: 'Bearer ' + (await api('pair', 'POST', { code })).data.token }
  template.revision = (await api('status', 'GET', undefined, paired)).data.revision
  const saved = await api('catalog', 'POST', template, paired)
  assert.equal(saved.status, 200)
  assert.equal(saved.data.protectedRules, PROTECTED_RULES)
  assert.equal(saved.data.promptSettings.templates.find(x => x.id === saved.data.promptSettings.activeId).body, template.body)
  assert.doesNotMatch(JSON.stringify(saved.data), /"apiKey"|secret/)
  const after = (await api('status', 'GET', undefined, paired)).data
  assert.equal(after.allowMobile, false)
  assert.equal(after.agentType, 'http')
  assert.equal((await api('config', 'GET', undefined, paired)).status, 403)
})

test('真实手动转交流程包含所选正文、单次要求与固定规则，粘贴后保留两类注解来源', async t => {
  const { api, change, read } = await catalogClient(t, { examples: [] })
  const { promptSettings } = await change('savePrompt', { name: '步骤优先', body: '按操作顺序拆分' })
  const url = 'https://example.invalid/cooking'
  const input = { url, promptId: promptSettings.activeId, promptBody: '按操作顺序拆分', extra: '列出用到的锅具' }
  const sent = await api('manual/prompt', 'POST', input)
  assert.equal(sent.status, 200)
  for (const text of [input.promptBody, input.extra, PROTECTED_RULES, url]) assert.ok(sent.data.prompt.includes(text))
  const notes = [
    { title: '视频提到', text: '先沥水', source: 'video' },
    { title: '模型补充', text: '轻拿轻放', source: 'model' },
  ]
  const result = JSON.stringify({ ...example, steps: [{ text: '准备豆腐', notes }] })
  const draft = await api('manual/draft', 'POST', { url, result })
  assert.equal(draft.status, 200)
  assert.deepEqual(draft.data.recipe.steps[0].notes, notes)
  assert.equal((await read()).recipes.length, 0)
  assert.equal((await api('recipes', 'POST', draft.data.recipe)).status, 201)
  assert.deepEqual((await read()).recipes[0].steps[0].notes, notes)
})

const recordPhoto = 'data:image/jpeg;base64,/9j/2Q=='
const practice = { date: '2024-02-29', rating: 4, note: '先把水沥干，再切片', photo: recordPhoto, step: 1 }

test('1.3 迁移保留原始 JSON、实践照片和提示词，只升级一次，启动失败不改主文件', async t => {
  const source = await catalogClient(t)
  const id = (await source.read()).recipes[0].id
  await source.change('saveRecord', { recipeId: id, ...practice })
  const { recipes, schema, categories, tips, promptSettings } =
    await source.change('savePrompt', { name: '家庭模板', body: '保留步骤中的知识点。' })
  const old = { recipes, schema, categories, tips, promptSettings }
  const { store, files, io } = virtualFiles()
  const input = JSON.stringify(old)
  files.set('recipes.json', input)
  io.failRename = 'recipes.json'
  await assert.rejects(store.open(() => []), { code: 'EIO' })
  assert.equal(files.get('recipes.json'), input)
  io.failRename = ''
  const { catalog } = await store.open(() => [])
  assert.match(catalog.libraryId, /^[0-9a-f-]{36}$/)
  assert.equal(catalog.syncHistory.length, 1)
  assert.deepEqual(catalog, { ...old, libraryId: catalog.libraryId, trash: [], syncHistory: catalog.syncHistory })
  assert.equal(catalog.recipes[0].records[0].photo, recordPhoto)
  const migrations = () => [...files.keys()].filter(name => /^recipes\.before-1\.4-\d+\.json$/.test(name))
  const original = migrations()
  assert.ok(original.length >= 1)
  assert.deepEqual(JSON.parse(files.get(original[0])), old)
  assert.deepEqual(JSON.parse(files.get('recipes.json')), catalog)
  const second = await catalogClient(t, { store })
  await second.change('removeRecord', { recipeId: id, id: catalog.recipes[0].records[0].id })
  const reopened = await store.open(() => [])
  assert.equal(reopened.catalog.libraryId, catalog.libraryId)
  assert.deepEqual(reopened.catalog.recipes[0].records, [])
  assert.deepEqual(migrations(), original)
  assert.deepEqual(JSON.parse(files.get(original[0])), old)
})

test('实践记录独立增删改，照片、快照及原有菜谱在重启和普通编辑后保留', async t => {
  const { files, store } = virtualFiles()
  const { read, api, change } = await catalogClient(t, { store })
  const initial = await read()
  const [original, other] = initial.recipes
  const recipeId = original.id, path = 'recipes/' + recipeId
  assert.deepEqual(original.records, [])
  const first = await change('saveRecord', {
    ...practice, recipeId, stepText: '伪造的快照', id: '', targetText: original.steps[0].text,
  })
  const item = first.recipes[0]
  const [saved] = item.records
  assert.match(saved.id, /^[a-f0-9-]{36}$/)
  assert.deepEqual(saved, { ...practice, id: saved.id, stepText: original.steps[0].text })
  assert.equal(item.version, original.version + 1)
  assert.deepEqual(first.recipes[1], other)
  assert.equal((await api(path, 'PUT', original)).status, 409)
  const whole = (await change('saveRecord', {
    date: '2026-12-26', rating: 5, recipeId, step: 0,
  })).recipes[0]
  assert.deepEqual(whole.records[0], { id: whole.records[0].id, date: '2026-12-26', rating: 5, step: 0, stepText: '', photo: '', note: '' })
  const edit = (await change('saveRecord', {
    recipeId, id: saved.id, date: practice.date, step: 1, rating: 5, note: '今天更好吃',
  })).recipes[0]
  assert.equal(edit.records[1].photo, saved.photo)
  assert.equal(edit.records[1].note, '今天更好吃')
  const noRecords = { ...edit, favorite: !edit.favorite }
  delete noRecords.records
  const favorite = (await api(path, 'PUT', noRecords)).data.recipe
  assert.deepEqual(favorite.records, edit.records)
  const short = (await api(path, 'PUT', { ...favorite, records: [], steps: [favorite.steps[1]] })).data.recipe
  assert.deepEqual(short.records, edit.records)
  const changed = (await change('saveRecord', {
    recipeId, id: saved.id, date: practice.date, rating: 3, step: 1, photo: '',
  })).recipes[0]
  assert.equal(changed.records[1].stepText, original.steps[0].text)
  assert.equal(changed.records[1].note, '今天更好吃')
  assert.equal(changed.records[1].photo, '')
  const retarget = (await change('saveRecord', {
    recipeId, id: saved.id, date: practice.date, rating: 3, step: 1, targetText: short.steps[0].text,
  })).recipes[0]
  assert.equal(retarget.records[1].stepText, short.steps[0].text)
  assert.deepEqual((await store.open(() => [])).catalog.recipes[0], retarget)
  const final = await change('removeRecord', { recipeId, id: saved.id })
  assert.deepEqual(final.recipes[0].records, [whole.records[0]])
  assert.equal(final.recipes[0].version, retarget.version + 1)
  assert.deepEqual(JSON.parse(files.get('recipes.previous.json')).recipes[0], retarget)
  assert.deepEqual((await store.open(() => [])).catalog.recipes, final.recipes)
  const copied = (await api('recipes', 'POST', { ...retarget, title: '另存版本' })).data.recipe
  assert.deepEqual(copied.records, [])
})

test('实践心得转为个人注解时核对当前步骤，拒绝过期、重复及满额转换', async t => {
  const { read, api, change } = await catalogClient(t)
  const [r] = (await read()).recipes
  const recipeId = r.id
  const path = 'recipes/' + recipeId
  const initial = (await change('saveRecord', { ...practice, recipeId })).recipes[0]
  const { id } = initial.records[0]
  const reversed = (await api(path, 'PUT', { ...initial, steps: [...initial.steps].reverse() })).data.recipe
  const body = { action: 'recordToNote', recipeId, id, revision: (await read()).revision }
  assert.equal((await api('catalog', 'POST', body)).status, 400)
  assert.equal((await api('catalog', 'POST', { ...body, step: 1 })).status, 409)
  assert.equal((await api('catalog', 'POST', { ...body, step: 1, targetText: r.steps[0].text })).status, 409)
  const fields = { recipeId, id, step: 1, targetText: reversed.steps[0].text }
  const applied = await change('recordToNote', fields)
  const item = applied.recipes[0]
  assert.deepEqual(item.records, initial.records)
  assert.equal(item.version, reversed.version + 1)
  assert.equal(item.steps[0].note, reversed.steps[0].note)
  assert.deepEqual(item.steps[0].notes, [{ title: practice.date + ' 实践心得', text: practice.note, source: 'personal' }])
  assert.deepEqual(item.steps[1], reversed.steps[1])
  assert.equal((await api('catalog', 'POST', { ...body, ...fields, revision: applied.revision })).status, 400)
  const removed = await change('removeRecord', { recipeId, id })
  assert.deepEqual(removed.recipes[0].steps, item.steps)
  const full = { ...removed.recipes[0], steps: [{ text: '切片', notes: Array(20).fill({ text: '经验' }) }] }
  await api(path, 'PUT', full)
  const after = await change('saveRecord', { ...practice, recipeId })
  const over = { ...body, id: after.recipes[0].records[0].id, revision: after.revision, step: 1 }
  assert.equal((await api('catalog', 'POST', over)).status, 400)
  assert.deepEqual(await read(), after)
})

test('实践记录校验日期、评分、照片、步骤、归属和并发版本，坏数据不落入文件', async t => {
  const { read, api } = await catalogClient(t)
  const initial = await read()
  const recipeId = initial.recipes[0].id
  const body = { recipeId, ...practice, action: 'saveRecord', revision: initial.revision }
  for (const invalid of [
    { date: '2025-02-29' }, { date: '2024-02-30' }, { date: '2024-13-01' }, { date: '2026-1-02' },
    { step: 3 }, { step: -1 }, { step: 1.5 }, { rating: 0 }, { rating: 6 }, { rating: 2.5 },
    { note: '记'.repeat(2001) }, { photo: 'data:image/png;base64,AA==' },
    { photo: 'data:image/jpeg;base64,/9j/eA==' }, { photo: 'x'.repeat(500001) },
  ]) assert.equal((await api('catalog', 'POST', { ...body, ...invalid })).status, 400)
  assert.equal((await api('catalog', 'POST', { ...body, recipeId: 'missing' })).status, 404)
  assert.equal((await api('catalog', 'POST', { ...body, id: 'forged' })).status, 404)
  assert.deepEqual(await read(), initial)
  const races = await Promise.all([3, 4].map(rating => api('catalog', 'POST', { ...body, rating, note: '' })))
  assert.deepEqual(races.map(x => x.status).sort(), [200, 409])
  const after = await read()
  assert.equal(after.recipes[0].records.length, 1)
  const id = after.recipes[0].records[0].id
  const op = { action: 'recordToNote', recipeId, id, step: 1, revision: after.revision }
  assert.equal((await api('catalog', 'POST', op)).status, 400)
  assert.equal((await api('catalog', 'POST', { ...op, action: 'removeRecord', recipeId: initial.recipes[1].id })).status, 404)
  assert.deepEqual(await read(), after)
})

function pretendPhone(server) {
  let mobile = false
  server.prependListener('connection', socket =>
    Object.defineProperty(socket, 'remoteAddress', { get: () => mobile ? '192.168.1.15' : '127.0.0.1' }))
  return usePhone => { mobile = usePhone }
}
const bearer = token => ({ Authorization: 'Bearer ' + token })

test('可信授权跨重启生效，临时授权失效，电脑可撤销访问，手机可解除自己的授权', async t => {
  const { files, store } = virtualFiles()
  const first = await host(t, { store })
  const usePhone = pretendPhone(first.server)
  const local = (await first.api('status')).data
  const target = createHash('sha256').update(local.libraryId).digest('hex')
  assert.equal(local.syncTarget, target)
  usePhone(true)
  const anonymous = (await first.api('status')).data
  const probe = { 'X-Makabaka-Probe': '1' }
  assert.deepEqual((await first.api('status', 'GET', undefined, probe)).data, { ...anonymous, syncTarget: target })
  assert.deepEqual((await first.api('status', 'GET', undefined, { 'X-Makabaka-Probe': '0' })).data, anonymous)
  assert.equal((await first.api('recipes', 'GET', undefined, probe)).status, 401)
  for (const key of ['libraryId', 'revision', 'syncHead', 'deviceId', 'remember', 'cli', 'allowMobile', 'agentType'])
    assert.ok(!Object.hasOwn(anonymous, key))
  assert.equal((await first.api('pair', 'POST', { code: first.code, remember: 'false' })).status, 400)
  assert.equal((await first.api('pair', 'POST', { code: first.code, remember: true, name: '甲'.repeat(41) })).status, 400)
  const temp = (await first.api('pair', 'POST', { code: first.code })).data
  assert.equal(temp.remember, false)
  assert.equal(files.has('trusted-devices.json'), false)
  const trusted = (await first.api('pair', 'POST', { code: first.code, name: ' 妈妈的手机 ', remember: true })).data
  assert.equal(trusted.remember, true)
  assert.ok(trusted.deviceId)
  const trustedHeader = bearer(trusted.token)
  const saved = files.get('trusted-devices.json')
  assert.ok(saved && !saved.includes(trusted.token))
  for (const [key, value] of files) if (key !== 'trusted-devices.json')
    assert.ok(!value.includes('妈妈的手机') && !value.includes(trusted.token) && !value.includes(trusted.deviceId))
  const mobile = (await first.api('status', 'GET', undefined, trustedHeader)).data
  assert.equal(mobile.remember, true)
  assert.equal(mobile.deviceId, trusted.deviceId)
  assert.equal(mobile.libraryId, local.libraryId)
  assert.equal(mobile.code, '')
  assert.equal((await first.api('devices', 'GET', undefined, trustedHeader)).status, 403)
  assert.equal((await first.api('devices/' + trusted.deviceId, 'DELETE', undefined, trustedHeader)).status, 403)
  assert.equal((await first.api('backups', 'GET', undefined, trustedHeader)).status, 403)
  assert.equal((await first.api('backups/restore', 'POST', {}, trustedHeader)).status, 403)
  first.server.close()
  const second = await host(t, { store })
  const phone = pretendPhone(second.server)
  const list = (await second.api('devices')).data.devices
  assert.equal((await second.api('status')).data.syncTarget, target)
  assert.deepEqual(list, [{ id: trusted.deviceId, name: '妈妈的手机', role: 'admin', createdAt: list[0].createdAt }])
  assert.ok(Number.isFinite(Date.parse(list[0].createdAt)))
  phone(true)
  assert.equal((await second.api('recipes', 'GET', undefined, bearer(temp.token))).status, 401)
  const fresh = (await second.api('recipes', 'GET', undefined, trustedHeader)).data
  assert.equal((await second.api('status', 'GET', undefined, trustedHeader)).data.syncTarget, target)
  assert.equal(fresh.libraryId, local.libraryId)
  assert.notEqual(fresh.revision, local.revision)
  phone(false)
  assert.equal((await second.api('devices/' + trusted.deviceId, 'DELETE')).data.ok, true)
  assert.deepEqual(JSON.parse(files.get('trusted-devices.json')), [])
  phone(true)
  assert.equal((await second.api('recipes', 'GET', undefined, trustedHeader)).status, 401)
  for (const remember of [true, false]) {
    const replacement = (await second.api('pair', 'POST', { code: second.code, remember })).data
    const headers = bearer(replacement.token)
    assert.equal((await second.api('recipes', 'GET', undefined, headers)).status, 200)
    assert.equal((await second.api('pair', 'DELETE', undefined, headers)).data.ok, true)
    assert.equal((await second.api('recipes', 'GET', undefined, headers)).status, 401)
  }
})

test('全量同步校验双重版本、忽略客户端时间和版本、保留记录并规范化新增菜谱编号', async t => {
  const { store, files } = virtualFiles()
  const { api, read, change } = await catalogClient(t, { store })
  const original = await read()
  const updated = await change('saveRecord', { ...practice, recipeId: original.recipes[0].id })
  const { libraryId, revision } = updated
  const sync = (catalog, override = {}) => api('sync', 'POST', { libraryId, revision, catalog, ...override })
  const noOp = structuredClone(updated)
  for (const r of noOp.recipes) Object.assign(r, { version: -99, createdAt: 'fake', updatedAt: 'fake' })
  delete noOp.recipes[0].records
  delete noOp.promptSettings
  delete noOp.trash
  assert.deepEqual((await sync(noOp)).data, updated)
  const wrong = await sync(noOp, { libraryId: 'other' })
  assert.equal(wrong.status, 409)
  assert.equal(wrong.data.code, 'LIBRARY_MISMATCH')
  assert.equal((await sync(noOp, { libraryId: undefined })).status, 409)
  assert.equal((await sync(noOp, { revision: 'stale' })).status, 409)
  assert.equal((await sync({ ...noOp, libraryId: 'different' })).status, 409)
  assert.equal((await api('recipes', 'POST', example, { 'X-Library-Id': 'different' })).status, 409)
  const add = { ...example, id: 'phone_new_1', updatedAt: 'fake', version: 'bad' }
  for (const bad of [
    null, {}, { ...noOp, recipes: [...noOp.recipes, add, add] },
    { ...noOp, recipes: [example] }, { ...noOp, recipes: [{ ...add, id: '../bad' }] },
    { ...noOp, recipes: [{ ...add, categoryIds: ['missing'] }] },
    { ...noOp, recipes: [{ ...add, records: [{ ...practice, id: 'oops', rating: 22 }] }] },
    { ...noOp, recipes: [{ ...add, steps: [{ text: '测试', notes: [{ tipId: 'missing' }] }] }] },
  ]) assert.equal((await sync(bad)).status, 400)
  assert.deepEqual(await read(), updated)
  noOp.recipes[0].title = '从手机修改'
  noOp.recipes.unshift(add)
  noOp.config = { apiKey: 'never-saved' }
  const result = await sync(noOp)
  assert.equal(result.status, 200)
  const after = result.data
  assert.notEqual(after.revision, revision)
  assert.equal(after.libraryId, libraryId)
  const [newOne, changed, unchanged] = after.recipes
  assert.equal(newOne.id, add.id)
  assert.equal(newOne.version, 1)
  assert.equal(newOne.createdAt, newOne.updatedAt)
  assert.ok(Number.isFinite(Date.parse(newOne.createdAt)))
  assert.equal(changed.title, '从手机修改')
  assert.equal(changed.createdAt, updated.recipes[0].createdAt)
  assert.equal(changed.version, updated.recipes[0].version + 1)
  assert.deepEqual(changed.records, updated.recipes[0].records)
  assert.deepEqual(unchanged, updated.recipes[1])
  assert.deepEqual(after.promptSettings, updated.promptSettings)
  assert.doesNotMatch(files.get('recipes.json'), /never-saved|protectedRules|defaultPrompt|fake/)
  assert.deepEqual((await store.open(() => [])).catalog.recipes, after.recipes)
  const race = await Promise.all(['一', '二'].map(title => {
    const next = structuredClone(after)
    next.recipes[0].title = title
    return sync(next, { revision: after.revision })
  }))
  assert.deepEqual(race.map(r => r.status).sort(), [200, 409])
  assert.deepEqual(await read(), race.find(r => r.status === 200).data)
})

test('同步按引用更新版本，顺序和无关分类不引发无效冲突', async t => {
  const { api } = await host(t, { examples: [
    { ...example, id: 'linked', categoryIds: ['home', 'quick'], steps: [{ text: '搅匀', notes: [{ tipId: 'reduce' }] }] },
    { ...example, id: 'plain', categoryIds: ['home'] },
  ] })
  const sync = async catalog => {
    const { libraryId, revision } = catalog
    const result = await api('sync', 'POST', { libraryId, revision, catalog })
    assert.equal(result.status, 200, result.data.error)
    return result.data
  }
  const first = (await api('recipes')).data
  const [linked, plain] = first.recipes
  first.tips.find(t => t.id === 'reduce').text = '看锅边冒泡'
  const second = await sync(first)
  assert.equal(second.recipes[0].version, linked.version + 1)
  assert.deepEqual(second.recipes[1], plain)
  second.categories.find(c => c.id === 'quick').name = '工作日晚餐'
  const third = await sync(second)
  assert.equal(third.recipes[0].version, linked.version + 2)
  assert.deepEqual(third.recipes[1], plain)
  third.categories.reverse()
  third.tips.reverse()
  third.promptSettings.templates[0].body = '请仅列出所需食材'
  third.categories.find(c => c.id === 'soup').icon = '🥣'
  assert.deepEqual((await sync(third)).recipes, third.recipes)
})

test('回收站满 30 天自动清理并写回主文件，支持长期开机与停机跨期', async t => {
  const { store, files } = virtualFiles()
  const { api, maintain } = await host(t, { store, examples: [{ ...example, id: 'a' }, { ...example, id: 'b' }] })
  const { revision } = (await api('recipes')).data
  const first = (await api('catalog', 'POST', { revision, action: 'deleteRecipes', ids: ['a'] })).data
  const expires = Date.parse(first.trash[0].deletedAt) + 30 * 86400000
  const mocked = t.mock.method(Date, 'now', () => expires - 1)
  await maintain()
  assert.deepEqual((await api('recipes')).data, first)
  mocked.mock.mockImplementation(() => expires)
  await maintain()
  const after = (await api('recipes')).data
  assert.notEqual(after.revision, first.revision)
  assert.deepEqual(after.trash, [])
  assert.deepEqual(JSON.parse(files.get('recipes.json')).trash, [])
  mocked.mock.restore()
  const deleted = (await api('catalog', 'POST', { revision: after.revision, action: 'deleteRecipes', ids: ['b'] })).data
  assert.equal(deleted.trash[0].id, 'b')
  const offline = JSON.parse(files.get('recipes.json'))
  offline.trash[0].deletedAt = '2000-01-01T00:00:00.000Z'
  files.set('recipes.json', JSON.stringify(offline))
  const reopened = await store.open(() => [])
  assert.deepEqual(reopened.catalog.trash, [])
  assert.deepEqual(JSON.parse(files.get('recipes.json')).trash, [])
  assert.deepEqual(JSON.parse(files.get('recipes.previous.json')), offline)
})

test('每日备份跨午夜滚动、同日更新、30 天保留和恢复回滚点，旧客户端不能串库', async t => {
  let time = new Date(2026, 11, 1, 23, 59)
  const { store, files } = virtualFiles()
  const { api, maintain } = await host(t, { store, examples: [example], clock: () => new Date(time) })
  const backups = async () => (await api('backups')).data.backups
  const read = async () => (await api('recipes')).data
  const restore = async (id, current) => api('backups/restore', 'POST', {
    id, revision: current.revision, libraryId: current.libraryId,
  })
  const initial = await read()
  const original = await backups()
  assert.equal(original.length, 1)
  assert.equal(original[0].date, '2026-12-01')
  assert.equal(original[0].kind, 'daily')
  assert.equal(original[0].count, 1)
  assert.equal(original[0].size, Buffer.byteLength(files.get(original[0].id + '.json')))
  assert.equal((await restore('../recipes.json', initial)).status, 404)
  await maintain()
  assert.deepEqual(await backups(), original)
  time = new Date(2026, 11, 2, 0, 1)
  await maintain()
  assert.equal((await backups()).length, 2)
  await api('config', 'PUT', settings)
  await api('recipes', 'POST', { ...example, title: '第二天' })
  await api('recipes', 'POST', { ...example, title: '第二道菜' })
  const changed = await read()
  const snapshots = await backups()
  assert.equal(snapshots.length, 2)
  assert.equal(snapshots[0].count, 3)
  assert.equal(files.get(snapshots[0].id + '.json').includes('fake-test-'), false)
  assert.equal((await restore(original[0].id, initial)).status, 409)
  const response = await restore(original[0].id, changed)
  assert.equal(response.status, 200)
  const restored = response.data
  assert.notEqual(restored.libraryId, changed.libraryId)
  const status = (await api('status')).data
  assert.equal(status.syncTarget, createHash('sha256').update(restored.libraryId).digest('hex'))
  assert.notEqual(status.syncTarget, createHash('sha256').update(changed.libraryId).digest('hex'))
  assert.deepEqual(restored.recipes, initial.recipes)
  assert.deepEqual(await read(), restored)
  const rollback = (await backups()).find(b => b.kind === 'rollback')
  assert.equal(rollback.count, 3)
  const wrong = await api('sync', 'POST', { revision: restored.revision, libraryId: changed.libraryId, catalog: changed })
  assert.equal(wrong.status, 409)
  assert.equal(wrong.data.code, 'LIBRARY_MISMATCH')
  const recovered = (await restore(rollback.id, restored)).data
  assert.notEqual(recovered.libraryId, restored.libraryId)
  assert.notEqual(recovered.libraryId, changed.libraryId)
  assert.deepEqual(recovered.recipes, changed.recipes)
  assert.equal((await store.open(() => [])).catalog.libraryId, recovered.libraryId)
  assert.equal((await api('config')).data.llm.hasKey, true)
  files.set('daily-keep-unrelated.json', 'unrelated')
  for (let i = 3; i <= 32; i++) { time = new Date(2026, 11, i); await maintain() }
  const left = await backups()
  assert.equal(left.length, 30)
  assert.equal(left.at(-1).date, '2026-12-03')
  assert.equal(left[0].date, '2027-01-01')
  assert.equal(files.get('daily-keep-unrelated.json'), 'unrelated')
  assert.equal((await restore(original[0].id, recovered)).status, 404)
})

test('备份异常有告警、自动重试，回滚点写入失败或备份损坏时禁止恢复覆盖', async t => {
  const { store, files } = virtualFiles()
  let blocked = 'daily'
  const save = store.backups.save
  store.backups.save = async (id, value) => {
    if (id.startsWith(blocked)) throw Object.assign(new Error('simulated'), { code: 'EIO' })
    return save(id, value)
  }
  const { api, maintain } = await host(t, { store })
  assert.match((await api('status')).data.backupWarning, /未完成/)
  assert.equal((await api('recipes', 'POST', example)).status, 201)
  assert.equal((await api('backups')).data.backups.length, 0)
  blocked = 'rollback'
  await maintain()
  const { backups, warning } = (await api('backups')).data
  assert.equal(warning, '')
  assert.equal(backups[0].count, 1)
  const before = (await api('recipes')).data
  const restore = () => api('backups/restore', 'POST', { id: backups[0].id, revision: before.revision, libraryId: before.libraryId })
  assert.equal((await restore()).status, 500)
  assert.deepEqual((await api('recipes')).data, before)
  files.set(backups[0].id + '.json', 'damaged')
  assert.equal((await restore()).status, 400)
  assert.deepEqual((await api('recipes')).data, before)
})
