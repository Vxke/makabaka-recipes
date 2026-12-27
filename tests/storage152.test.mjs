// 全部菜谱、授权、备份都在 Map 内。跨进程互斥测试只占用一个 IPC 名称，不创建数据目录。
import test from 'node:test'
import assert from 'node:assert/strict'
import { basename, normalize } from 'node:path'
import { once } from 'node:events'
import { spawn } from 'node:child_process'
import { realpath, stat } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { diskStore, startServer } from '../app/server.mjs'
import { advance, claimDirectory, loadHistory } from '../app/persistence.mjs'
import { openLibrary } from '../app/library.mjs'

const dish = {
  id: 'rice', title: '香米饭', category: '家常菜', difficulty: '简单', minutes: 20, servings: 2,
  ingredients: [{ name: '米', amount: '一碗' }], steps: [{ text: '蒸米饭', note: '先洗米' }],
}
const missing = () => Object.assign(new Error('missing'), { code: 'ENOENT' })
const fault = () => Object.assign(new Error('injected'), { code: 'EIO' })
function virtual() {
  const files = new Map()
  const raw = name => { if (!files.has(basename(name))) throw missing(); return files.get(basename(name)) }
  const read = (name = 'recipes.json') => JSON.parse(raw(name))
  const io = {
    mkdir: async () => {},
    readdir: async () => [...files.keys()].map(name => ({ name, isFile: () => true })),
    stat: async name => ({ size: Buffer.byteLength(raw(name)) }),
    readFile: async name => raw(name),
    writeFile: async (name, text, options) => {
      assert.equal(options.flag, 'wx')
      assert.equal(options.flush, true)
      if (io.fail?.('write', basename(name))) throw fault()
      assert.ok(!files.has(basename(name)))
      files.set(basename(name), text)
    },
    rename: async (from, to) => {
      if (io.fail?.('rename', basename(to))) throw fault()
      files.set(basename(to), raw(from))
      files.delete(basename(from))
    },
    unlink: async file => {
      if (io.fail?.('unlink', basename(file))) throw fault()
      if (!files.delete(basename(file))) throw missing()
    },
  }
  return { io, files, read, store: () => diskStore(io, normalize('test-only/recipes')) }
}
async function launch(t, v, options = {}) {
  const s = await startServer({ store: v.store(), examples: [dish], ...options, memory: true })
  const stop = async () => {
    if (!s.server.listening) return
    const stopped = once(s.server, 'close')
    s.server.close()
    s.server.closeAllConnections()
    await stopped
  }
  t.after(stop)
  async function api(path, body, expected = 200, method = body === undefined ? 'GET' : 'POST') {
    const res = await fetch(s.localUrl + '/api/' + path, {
      method, body: body === undefined || Buffer.isBuffer(body) ? body : JSON.stringify(body),
      headers: { 'Content-Type': 'application/json' },
    })
    const result = await res.json()
    assert.equal(res.status, expected, result.error ?? path)
    return result
  }
  const book = () => api('recipes')
  const edit = async (title, expected) => {
    const { libraryId, recipes } = await book()
    return api('recipes/rice', { ...recipes[0], libraryId, title }, expected, 'PUT')
  }
  return { ...s, stop, api, book, edit }
}

test('不同端口也不能双开同一数据目录，撤销设备和菜谱重启后保持不变', async t => {
  const v = virtual()
  const a = await launch(t, v)
  const { libraryId, syncTarget, deviceId } = await a.api('pair', { code: a.code, remember: true })
  const status = await a.api('status')
  assert.equal(status.libraryId, libraryId)
  assert.equal(status.syncTarget, syncTarget)
  await a.edit('先保存')
  const before = new Map(v.files)
  await assert.rejects(launch(t, v), /数据目录正在使用/)
  await assert.rejects(launch(t, v, { port: a.server.address().port }), { code: 'EADDRINUSE' })
  assert.deepEqual(v.files, before)
  await a.api('devices/' + deviceId, undefined, 200, 'DELETE')
  const head = (await a.book()).syncHistory[0]
  await a.stop()
  const b = await launch(t, v)
  assert.equal((await b.book()).recipes[0].title, '先保存')
  assert.equal((await b.api('status')).syncHead, head)
  assert.deepEqual((await b.api('devices')).devices, [])
  assert.equal((await b.api('backups')).backups.length, 1)
})

test('进程被终止后互斥自动释放，另一进程不能同时持有同一个目录', { timeout: 12000 }, async t => {
  // 只查询现有 tests 目录编号，不写文件。不同进程相同路径、不同拼写。
  const folder = import.meta.dirname
  const url = new URL('../app/persistence.mjs', import.meta.url).href
  const script = [
    'import {claimDirectory} from ' + JSON.stringify(url),
    'import {realpath,stat} from "node:fs/promises"',
    'await claimDirectory({mkdir:async()=>{},realpath,stat}, process.argv[1])',
    'process.stdout.write("locked")',
  ].join('\n')
  const child = spawn(process.execPath, ['--input-type=module', '-e', script, folder], {
    stdio: ['ignore', 'pipe', 'inherit'], windowsHide: true,
  })
  t.after(() => { if (child.exitCode === null && !child.killed) child.kill('SIGKILL') })
  const exited = once(child, 'exit')
  const ready = await Promise.race([once(child.stdout, 'data'), exited])
  assert.equal(String(ready[0]), 'locked')
  const take = () => claimDirectory({ mkdir: async () => {}, realpath, stat }, folder + '/.')
  await assert.rejects(take(), /数据目录正在使用/)
  child.kill('SIGKILL')
  await exited
  const release = await take()
  release()
})

test('写临时文件、替换上一版或主文件失败，原主文件、上一版、当日快照与同步历史都不变', async t => {
  const v = virtual()
  const s = await launch(t, v)
  const initial = new Map(v.files)
  v.io.fail = (op, name) => op === 'rename' && name === 'recipes.json'
  await s.edit('无上一版时失败', 500)
  assert.deepEqual(v.files, initial)
  v.io.fail = undefined
  await s.edit('误操作')
  const saved = await s.book()
  const before = new Map(v.files)
  for (const [stage, target] of [['write', 'recipes.pending.json.'], ['write', 'recipes.previous.json.'],
    ['rename', 'recipes.previous.json'], ['write', 'recipes.json.'], ['rename', 'recipes.json']]) {
    v.io.fail = (op, name) => op === stage && name.startsWith(target)
    await s.edit('失败的操作', 500)
    assert.deepEqual(v.files, before)
    assert.deepEqual(await s.book(), saved)
  }
  v.io.fail = undefined
  await s.edit('正常保存')
  assert.equal(v.read('recipes.previous.json').recipes[0].title, '误操作')
  assert.equal(v.read().recipes[0].title, '正常保存')
})

test('写入中断又无法当场回滚时保留原件，重启先恢复上一版，再提供服务', async t => {
  const v = virtual()
  const s = await launch(t, v)
  await s.edit('第一次修改')
  const expected = new Map(v.files)
  let stopped = false
  v.io.fail = (op, name) => {
    if (op === 'rename' && name === 'recipes.json') stopped = true
    return op === 'rename' && stopped
  }
  await s.edit('不会提交', 500)
  assert.ok(v.files.has('recipes.pending.json'))
  assert.ok([...v.files].some(([name, text]) => name.endsWith('.hold') && text === expected.get('recipes.previous.json')))
  await s.stop()
  await assert.rejects(launch(t, v), { code: 'EIO' })
  v.io.fail = undefined
  const b = await launch(t, v)
  assert.equal((await b.book()).recipes[0].title, '第一次修改')
  for (const file of ['recipes.json', 'recipes.previous.json']) assert.equal(v.files.get(file), expected.get(file))
  assert.ok(![...v.files.keys()].some(name => /pending|\.hold|\.tmp/.test(name)))
})

test('主文件已替换、清理标记失败时仍只提交一次，重启保留新的上一版', async t => {
  const v = virtual()
  // 模拟 NTFS 硬链接指向旧内容，目标被替换后旧文件仍在。
  v.io.link = async (from, to) => v.files.set(basename(to), await v.io.readFile(from))
  const s = await launch(t, v)
  await s.edit('第 1 版')
  v.io.fail = (op, name) => op === 'unlink' && name === 'recipes.pending.json'
  await s.edit('第 2 版')
  assert.ok(v.files.has('recipes.pending.json'))
  await s.stop()
  v.io.fail = undefined
  const b = await launch(t, v)
  assert.equal((await b.book()).recipes[0].title, '第 2 版')
  assert.equal(v.read('recipes.previous.json').recipes[0].title, '第 1 版')
  assert.ok(![...v.files.keys()].some(name => /pending|\.hold|\.tmp/.test(name)))
})

test('恢复旧目录后不会用旧数据抹掉同日较新的备份，内置恢复换库且不沿用快照历史', async t => {
  const v = virtual()
  const s = await launch(t, v)
  const old = v.files.get('recipes.json')
  await s.edit('后来新增')
  const latest = await s.book()
  await s.stop()
  v.files.set('recipes.json', old)
  const b = await launch(t, v)
  const { backups } = await b.api('backups')
  const rollback = backups.find(file => file.kind === 'rollback')
  assert.ok(rollback)
  const { revision, libraryId, syncHistory } = await b.book()
  assert.ok(!syncHistory.includes(latest.syncHistory[0]))
  const restored = await b.api('backups/restore', { id: rollback.id, revision, libraryId })
  assert.notEqual(restored.libraryId, libraryId)
  assert.equal(restored.recipes[0].title, '后来新增')
  assert.equal(restored.syncHistory.length, 1)
  assert.ok(!latest.syncHistory.includes(restored.syncHistory[0]))
})

test('损坏的 UTF-8 备份、请求正文和主文件均被拒绝，不能用替代字符悄悄写回', async t => {
  function broken(raw) {
    const buf = Buffer.from(raw)
    const index = buf.indexOf('香米饭')
    assert.ok(index > 0)
    buf[index] = 255
    assert.doesNotThrow(() => JSON.parse(buf.toString('utf8')))
    return buf
  }
  const v = virtual()
  const s = await launch(t, v)
  const before = await s.book()
  const { revision, libraryId } = before
  const [{ id }] = (await s.api('backups')).backups
  const name = id + '.json'
  v.files.set(name, broken(v.files.get(name)))
  await s.api('backups/restore', { id, revision, libraryId }, 400)
  await s.api('recipes', broken(JSON.stringify(dish)), 400)
  assert.deepEqual(await s.book(), before)
  await s.stop()
  const original = v.files.get('recipes.json')
  v.files.set('recipes.json', broken(original))
  const frozen = new Map(v.files)
  await assert.rejects(launch(t, v), { code: 'ERR_ENCODING_INVALID_ENCODED_DATA' })
  assert.deepEqual(v.files, frozen)
  v.files.set('recipes.json', original)
  const resumed = await launch(t, v)
  const { backups, warning } = await resumed.api('backups')
  assert.equal(warning, '')
  assert.equal(v.read(backups.find(x => x.kind === 'daily').id + '.json').recipes[0].title, '香米饭')
  assert.deepEqual(v.files.get(backups.find(x => x.kind === 'rollback').id + '.json'), frozen.get(name))
})

test('同步回执随内容一起提交，旧请求不能覆盖后续操作，空变更回执也持久化', async t => {
  const v = virtual()
  const s = await launch(t, v)
  await s.edit('第一次修改')
  const previous = v.files.get('recipes.previous.json')
  const base = await s.book()
  const attempt = randomUUID()
  const submit = (book, id, status = 200) => s.api('sync', {
    libraryId: book.libraryId, revision: book.revision, attempt: id, catalog: { ...book, syncHistory: [randomUUID()] },
  }, status)
  for (const invalid of ['not-id', null, 0, [], 'A' + attempt.slice(1)]) await submit(base, invalid, 400)
  assert.deepEqual(await s.book(), base)
  const saved = await submit(base, attempt)
  assert.notEqual(saved.revision, base.revision)
  assert.deepEqual(saved.syncHistory, [attempt, ...base.syncHistory])
  assert.equal(v.files.get('recipes.previous.json'), previous)
  await s.edit('其他人的改动')
  const changed = await s.book()
  assert.deepEqual(changed.syncHistory.slice(1), saved.syncHistory)
  assert.equal((await submit(changed, attempt, 409)).code, 'SYNC_ATTEMPT_REPLAY')
  assert.deepEqual(changed, await s.book())
  assert.equal((await s.api('status')).syncHead, changed.syncHistory[0])
  await s.stop()
  const next = await launch(t, v)
  assert.deepEqual((await next.book()).syncHistory, changed.syncHistory)
})

test('旧版首次打开只补历史，不动上一版。通过注入存储重启时版本稳定，历史上限 512', async t => {
  const v = virtual()
  const old = openLibrary([dish], true)
  const original = JSON.stringify(old)
  v.files.set('recipes.json', original)
  v.files.set('recipes.previous.json', original)
  const s = await launch(t, v)
  const { syncHistory } = await s.book()
  assert.equal(syncHistory.length, 1)
  assert.deepEqual(v.read(), { ...old, syncHistory })
  assert.equal(v.files.get('recipes.previous.json'), original)
  await s.stop()
  let saved = old
  const store = {
    open: async () => ({ config: {}, catalog: structuredClone(saved) }),
    saveRecipes: async next => { saved = structuredClone(next) },
  }
  const a = await launch(t, v, { store })
  const head = (await a.book()).syncHistory[0]
  await a.stop()
  const b = await launch(t, v, { store })
  assert.deepEqual((await b.book()).syncHistory, [head])
  let ids = [head]
  for (let index = 0; index < 520; index++) ids = advance(ids)
  assert.equal(loadHistory(ids).length, 512)
  assert.ok(!ids.includes(head))
  for (const bad of [null, 'bad', [], [head, head], [123], [...ids, head]]) assert.throws(() => loadHistory(bad))
})
