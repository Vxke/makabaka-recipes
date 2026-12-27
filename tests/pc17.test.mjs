// 只使用回环网络、模拟启动项和 Map 文件系统。没有真实菜谱、数据库或云端请求。
import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { basename, dirname, join } from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { diskStore, existingService, startServer } from '../app/server.mjs'
import { startupControl, windowsShortcut } from '../app/autostart.mjs'
import { PROTECTED_RULES } from '../app/prompts.mjs'
import { manualPrompt } from '../app/video.mjs'

const dish = { id: 'egg', title: '水煮蛋', category: '家常菜', difficulty: '简单', minutes: 15, servings: 2,
  ingredients: [{ name: '鸡蛋', amount: '两枚' }], steps: [{ text: '煮鸡蛋', note: '煮熟' }] }
const project = 'a'.repeat(64)
const root = 'memory-only'
function virtual() {
  const files = new Map()
  const raw = name => {
    if (!files.has(name)) throw Object.assign(Error(), { code: 'ENOENT' })
    return files.get(name)
  }
  const io = {
    mkdir: async () => {},
    readdir: async dir => [...files.keys()].filter(key => dirname(key) === dir)
      .map(key => ({ name: basename(key), isFile: () => true })),
    stat: async name => ({ size: Buffer.byteLength(raw(name)) }),
    readFile: async name => raw(name),
    writeFile: async (name, value, opts) => {
      assert.equal(opts.flag, 'wx')
      assert.equal(opts.flush, true)
      assert.ok(!files.has(name))
      files.set(name, value)
    },
    rename: async (from, to) => {
      if (io.reject?.(to)) throw Object.assign(Error(), { code: 'EIO' })
      files.set(to, raw(from))
      files.delete(from)
    },
    unlink: async name => { raw(name); files.delete(name) },
  }
  return { files, io, read: name => JSON.parse(raw(name)), store: diskStore(io, root) }
}
async function host(t, options = {}) {
  if (options.memory === false) assert.ok(options.solo && options.store)
  const session = await startServer({ examples: [dish], memory: true, startupAdapter: async () => 'off', ...options })
  const { server, localUrl } = session
  t.after(() => { server.close(); server.closeAllConnections() })
  assert.equal(server.address().address, '127.0.0.1')
  server.prependListener('request', req => {
    if (req.headers['x-remote']) Object.defineProperty(req.socket, 'remoteAddress', { value: '192.168.1.40', configurable: true })
    else Object.defineProperty(req.socket, 'remoteAddress', { value: '127.0.0.1', configurable: true })
  })
  const api = async (path, data, status = 200, headers = {}) => {
    const reply = await fetch(localUrl + '/api/' + path, {
      headers: { 'Content-Type': 'application/json', ...headers },
      method: data ? 'POST' : 'GET', body: data ? JSON.stringify(data) : undefined,
    })
    const result = await reply.json()
    assert.equal(reply.status, status, result.error ?? path)
    return result
  }
  return { ...session, api, port: server.address().port }
}

test('单机只绑定回环，不探测网卡、不下发配对码、不接受旧设备或局域网请求', async t => {
  let probes = 0
  const { api, port } = await host(t, { solo: true, interfaces: () => { probes++; return {} } })
  const status = await api('status')
  assert.equal(status.solo, true)
  assert.equal(status.version, '1.8.1')
  assert.equal(status.local, true)
  assert.deepEqual([status.code, status.readerCode, status.urls], ['', '', []])
  assert.equal(probes, 0)
  await api('pair', { code: '' }, 403)
  await api('status', null, 403, { 'x-remote': '1' })
  await api('recipes', null, 403, { Authorization: 'Bearer unused' })
  assert.equal(await existingService(port, true, false), false)
  assert.equal(await existingService(port, true, true), true)
  const entry = join(import.meta.dirname, '../app/server.mjs')
  const args = [entry, '--memory', '--no-open', '--port=' + port]
  const run = promisify(execFile)
  await assert.rejects(run(process.execPath, args, { timeout: 6000, windowsHide: true }), /本目录已启动单机模式/)
  const launch = await run(process.execPath, [...args, '--solo'], { timeout: 6000, windowsHide: true })
  assert.match(launch.stdout, /已在运行/)
})

test('旧 LAN 登录入口受上次单机模式保护，新单机启动项包含 --solo，切换模式需要明确确认', async () => {
  const v = virtual()
  assert.equal(await v.store.previousSolo(), false)
  await v.store.setSolo(true)
  const next = diskStore(v.io, root)
  assert.equal(await next.previousSolo(), true)
  await next.setSolo(false)
  assert.equal(await v.store.previousSolo(), false)
  assert.equal(v.files.size, 1)
  let recorded = ''
  const adapter = windowsShortcut({ node: 'D:\\食谱\\runtime\\node.exe', folder: 'D:\\食谱', systemRoot: 'C:\\Windows',
    execute: async (exe, args, options) => {
      assert.equal(options.env.MKB_SOLO, '1')
      assert.match(args.at(-1), / --solo/)
      recorded = options.env.MKB_PORT
      return { stdout: 'on:' + recorded + ' --solo' }
    } })
  const pc = startupControl({ memory: true, solo: true, port: 4100, adapter })
  assert.equal((await pc(true)).enabled, true)
  assert.equal(recorded, '4100')
  const changed = startupControl({ memory: true, solo: false, port: 4100, adapter: async () => 'on:4100 --solo' })
  assert.match((await changed()).message, /其他模式/)
  await assert.rejects(changed(true), { status: 409 })
})

test('本机页面可访问云端，LAN 页面保持原策略；普通用户及远程管理员无权请求电脑云端备份', async t => {
  const { api, localUrl, code, readerCode } = await host(t)
  const reader = await api('pair', { code: readerCode, clientVersion: '1.7.0' })
  const legacy = await api('pair', { code: readerCode, clientVersion: '1.6.0' })
  assert.equal(legacy.role, 'reader')
  const admin = await api('pair', { code })
  for (const device of [reader, admin])
    await api('cloud-backup', {}, 403, { Authorization: 'Bearer ' + device.token })
  const csp = async headers => (await fetch(localUrl, { headers })).headers.get('Content-Security-Policy')
  assert.match(await csp({}), /connect-src 'self' https:\/\/\*\.supabase\.co;/)
  const remote = await csp({ 'x-remote': '1' })
  assert.match(remote, /connect-src 'self';/)
  assert.doesNotMatch(remote, /supabase/)
  assert.equal((await api('status')).solo, false)
})

test('云端备份校验完整性、拒绝个人笔记和不合法项目路径，预览模式不落盘', async t => {
  const v = virtual()
  const { api } = await host(t, { store: v.store })
  const before = new Map(v.files)
  const catalog = await api('recipes')
  const body = { syncTarget: project, revision: catalog.syncHistory[0], catalog }
  const preview = await api('cloud-backup', body)
  assert.deepEqual(preview, { ok: true, memory: true })
  await api('cloud-backup', null, 405)
  for (const extra of [{ syncTarget: '../data' }, { syncTarget: [project] }, { revision: '1' },
    { catalog: { ...catalog, personal: {} } }, { catalog: { ...catalog, role: 'reader' } },
    { catalog: { ...catalog, promptSettings: null } }, { catalog: { ...catalog, libraryId: undefined } },
    { catalog: { ...catalog, recipes: [{ ...catalog.recipes[0], records: undefined }] } }])
    await api('cloud-backup', { ...body, ...extra }, 400)
  await api('cloud-backup', { ...body, revision: randomUUID() }, 409)
  await api('cloud-backup', body, 403, { Origin: 'https://untrusted.invalid' })
  assert.deepEqual(v.files, before)
})

test('云端备份与局域网库互不覆盖，分项目保存最近 30 天；替换失败、陈旧请求不会删除原件', async t => {
  const v = virtual()
  let now = new Date(2026, 11, 26, 12)
  const { api } = await host(t, { memory: false, solo: true, store: v.store, clock: () => now })
  const local = await api('recipes')
  const book = structuredClone(local)
  const path = (key = project, date = '2026-12-26') => join(root, 'cloud-backups', key, 'daily-' + date + '.json')
  book.libraryId = randomUUID()
  book.recipes[0].title = '云端版'
  book.secret = 'not-stored'
  book.recipes[0].token = 'not-stored'
  const first = { syncTarget: project, revision: book.syncHistory[0], catalog: book }
  assert.deepEqual(await api('cloud-backup', first), { ok: true, memory: false })
  const original = v.files.get(path())
  assert.equal(v.read(path()).recipes[0].title, '云端版')
  assert.doesNotMatch(original, /not-stored/)
  const other = 'b'.repeat(64)
  await api('cloud-backup', { ...first, syncTarget: other })
  const second = structuredClone(first)
  second.revision = randomUUID()
  // Browser mirror only has a normalized catalog and latest confirmed head.
  delete second.catalog.syncHistory
  second.catalog.recipes[0].title = '更新版'
  v.io.reject = name => name === path()
  await api('cloud-backup', second, 500)
  assert.equal(v.files.get(path()), original)
  assert.ok(![...v.files.keys()].some(key => key.endsWith('.tmp')))
  delete v.io.reject
  await api('cloud-backup', second)
  await api('cloud-backup', first, 409)
  assert.equal(v.read(path()).recipes[0].title, '更新版')
  assert.equal(v.files.get(path(other)), original)
  assert.deepEqual(await api('recipes'), local)
  now = new Date(2027, 0, 24, 12)
  await api('cloud-backup', second)
  assert.ok(v.files.has(path()))
  now = new Date(2027, 0, 25, 12)
  v.io.reject = name => name === path(project, '2027-01-25')
  await api('cloud-backup', second, 500)
  assert.ok(v.files.has(path()))
  delete v.io.reject
  await api('cloud-backup', second)
  assert.ok(!v.files.has(path()))
  assert.ok(v.files.has(path(project, '2027-01-24')))
  assert.ok(v.files.has(path(other)))
  assert.deepEqual(await api('recipes'), local)
})

test('仅本机视频及手动交接可临时使用独立模板，保留固定约束，原模板和菜谱不变', async t => {
  const requests = []
  const video = { videoStatus: () => ({}), manualPrompt, manualDraft: () => dish,
    parseVideo: async input => { requests.push(input); return dish } }
  const { api, code } = await host(t, { video })
  const { token } = await api('pair', { code })
  const before = await api('recipes')
  const body = { provider: 'llm', url: 'https://example.com/test', result: '{}',
    deviceTemplate: true, promptId: 'cloud1', promptBody: '看看火候和食材状态', extra: '分成五步' }
  for (const path of ['video', 'manual/prompt', 'manual/draft']) {
    await api(path, body, 403, { Authorization: 'Bearer ' + token })
    await api(path, { ...body, deviceTemplate: false }, 409)
    await api(path, { ...body, promptId: undefined }, 400)
    await api(path, { ...body, promptBody: '文'.repeat(12001) }, 400)
    await api(path, { ...body, extra: '附'.repeat(1001) }, 400)
    await api(path, { ...body, promptBody: '\0' }, 400)
    const response = await api(path, body)
    if (path === 'manual/prompt') {
      assert.ok(response.prompt.includes(PROTECTED_RULES))
      assert.ok(response.prompt.includes(body.promptBody))
    } else assert.equal(response.recipe.title, dish.title)
  }
  const defaultTemplate = await api('manual/prompt', { ...body, promptId: 'default' })
  assert.ok(defaultTemplate.prompt.includes(body.promptBody))
  assert.equal(requests.length, 1)
  assert.equal(requests[0].promptBody, body.promptBody)
  assert.deepEqual(await api('recipes'), before)
})
