// 所有服务均在内存模式。系统启动项、网卡和 PowerShell 执行器一律用替身。
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { createServer, request } from 'node:http'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { existingService, startServer } from '../app/server.mjs'
import { startupControl, windowsShortcut } from '../app/autostart.mjs'

async function host(t, options = {}) {
  const session = await startServer({ ...options, examples: [], memory: true })
  const { server, localUrl } = session
  t.after(() => { server.close(); server.closeAllConnections() })
  let phone = false
  server.prependListener('connection', socket => Object.defineProperty(socket, 'remoteAddress', {
    get: () => phone ? '192.168.1.20' : '127.0.0.1',
  }))
  const api = async (path = 'autostart', method = 'GET', body, headers = {}) => {
    const response = await fetch(localUrl + '/api/' + path, { method, headers: {
      'Content-Type': 'application/json', ...headers,
    }, body: body && JSON.stringify(body) })
    return { status: response.status, data: await response.json() }
  }
  const statusAt = Host => new Promise((resolve, reject) => {
    request(localUrl + '/api/status', { headers: { Host } }, res => {
      res.resume()
      resolve(res.statusCode)
    }).on('error', reject).end()
  })
  return { api, session, port: server.address().port, statusAt, mobile: flag => { phone = flag } }
}

test('预览模式默认禁用启动项，不读取或写入系统状态', async t => {
  const { api, port } = await host(t)
  const initial = await api()
  assert.equal(initial.status, 200)
  assert.equal(initial.data.supported, false)
  assert.equal(initial.data.enabled, false)
  assert.equal(initial.data.port, port)
  assert.match(initial.data.message, /临时预览/)
  for (const enabled of [true, false]) assert.equal((await api('autostart', 'PUT', { enabled })).status, 503)
  assert.deepEqual(await api(), initial)
})

test('启动项仅电脑回环页面可管理，临时与长期令牌都不能操作，只有明确开启才会写入', async t => {
  const calls = []
  let enabled = false
  const startupAdapter = async (action, port) => {
    calls.push([action, port])
    if (action !== 'read') enabled = action === 'enable'
    return enabled ? 'on:' + port : 'off'
  }
  const { session, api, port, mobile } = await host(t, { startupAdapter })
  const before = (await api('recipes')).data
  assert.deepEqual(calls, [])
  mobile(true)
  assert.equal((await api()).status, 401)
  for (const remember of [false, true]) {
    const { token } = (await api('pair', 'POST', { code: session.code, remember })).data
    const headers = { Authorization: 'Bearer ' + token }
    assert.equal((await api('autostart', 'GET', null, headers)).status, 403)
    assert.equal((await api('autostart', 'PUT', { enabled: true }, headers)).status, 403)
  }
  mobile(false)
  for (const enabled of [undefined, null, 'true', 1, {}])
    assert.equal((await api('autostart', 'PUT', { enabled })).status, 400)
  assert.equal((await api('autostart', 'POST', { enabled: true })).status, 405)
  assert.equal((await api('autostart', 'PUT', { enabled: true }, { Origin: 'http://foreign.invalid' })).status, 403)
  assert.deepEqual(calls, [])
  const initial = (await api()).data
  assert.equal(initial.supported, true)
  assert.equal(initial.enabled, false)
  const result = (await api('autostart', 'PUT', { enabled: true, port: 7000, path: 'ignored' })).data
  assert.equal(result.enabled, true)
  assert.equal(result.port, port)
  assert.deepEqual((await api()).data, result)
  assert.deepEqual((await api('autostart', 'PUT', { enabled: false })).data, initial)
  assert.deepEqual(calls, ['read', 'enable', 'read', 'disable'].map(a => [a, port]))
  assert.deepEqual((await api('recipes')).data, before)
})

test('同名文件保护、系统失败脱敏、端口变更不静默覆盖', async () => {
  const make = adapter => startupControl({ memory: true, port: 3789, adapter })
  for (const adapter of [async () => 'conflict', async () => 'unavailable', async () => 'unsafe',
      async () => { throw Error('private-path') }]) {
    const run = make(adapter)
    const state = await run()
    assert.equal(state.supported, false)
    assert.doesNotMatch(state.message, /private-path/)
    await assert.rejects(run(true), { status: 503 })
    await assert.rejects(run(false), { status: 503 })
  }
  const changedPort = make(async action => action === 'disable' ? 'off' : 'on:3790')
  assert.equal((await changedPort()).configuredPort, 3790)
  await assert.rejects(changedPort(true), { status: 409 })
  assert.equal((await changedPort(false)).enabled, false)
})

test('Windows 入口使用固定脚本，路径只作为数据传入，从不调用系统执行器', async () => {
  const folder = "D:\\食谱收藏 & 家人 (1)\\O'Neil"
  const node = folder + '\\runtime\\node.exe'
  const systemRoot = 'C:\\Windows'
  const calls = []
  const execute = async (exe, args, options) => {
    calls.push({ exe, args, options })
    return { stdout: 'on:3789\r\n' }
  }
  const shortcut = windowsShortcut({ folder, node, systemRoot, execute })
  assert.equal(await shortcut('enable', 3789), 'on:3789')
  const [{ exe, args, options }] = calls
  assert.equal(exe, 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe')
  assert.equal(options.shell, false)
  assert.equal(options.windowsHide, true)
  assert.equal(options.env.MKB_ACTION, 'enable')
  assert.equal(options.env.MKB_FOLDER, folder)
  assert.equal(options.env.MKB_NODE, node)
  assert.equal(options.env.MKB_ENTRY, folder + '\\app\\server.mjs')
  assert.equal(options.env.MKB_PORT, '3789')
  assert.equal(args.join(' ').includes(folder), false)
  for (const unsafe of ['relative', 'D:\\%TEMP%\\folder', 'C:\\unsafe"path', '\\\\network\\share']) {
    const reject = windowsShortcut({ folder: unsafe, node, systemRoot, execute })
    assert.equal(await reject('enable', 3789), 'unsafe')
  }
  assert.equal(calls.length, 1)
})

test('登录时 Wi-Fi 尚未连接，之后能接受新地址，旧地址和非私有地址立即失效', async t => {
  let network = {}
  const updates = []
  const { api, session, port, statusAt } = await host(t, {
    interfaces: () => network, onAddresses: values => updates.push(values),
  })
  const ipv4 = address => ({ address, internal: false, family: 'IPv4' })
  const wifi = '192.168.1.120:' + port
  const wired = '10.0.1.8:' + port
  assert.deepEqual((await api('status')).data.urls, [])
  assert.equal(await statusAt(wifi), 403)
  const address = ipv4('192.168.1.120')
  network = { wireless: [address, address, ipv4('1.2.3.4'), ipv4('169.254.0.4'),
    ipv4('192.168.1.120.invalid'), { ...ipv4('172.20.4.5'), internal: true }] }
  assert.equal(await statusAt(wifi), 200)
  assert.deepEqual((await api('status')).data.urls, ['http://' + wifi])
  assert.equal(await statusAt('1.2.3.4:' + port), 403)
  assert.equal(await statusAt('192.168.1.120.invalid:' + port), 403)
  network = { ethernet: [ipv4('10.0.1.8')] }
  assert.equal(await statusAt(wifi), 403)
  assert.equal(await statusAt(wired), 200)
  assert.deepEqual(session.urls, ['http://' + wired])
  network = {}
  assert.deepEqual((await api('status')).data.urls, [])
  assert.deepEqual(updates, [['http://' + wifi], ['http://' + wired], []])
})

test('重复启动只复用同一模式的本机服务，拒绝无关网页，命令不打开真实浏览器', async t => {
  const { port } = await host(t)
  assert.equal(await existingService(port, true), true)
  assert.equal(await existingService(port, false), false)
  assert.equal(await existingService(0, true), false)
  const entry = join(import.meta.dirname, '..', 'app', 'server.mjs')
  const { stdout } = await promisify(execFile)(process.execPath, [entry, '--memory', '--no-open', '--port=' + port],
    { timeout: 6000, windowsHide: true })
  assert.match(stdout, /已在运行/)
  const foreign = createServer((req, res) => {
    res.writeHead(204, { 'X-Makabaka-Instance': 'unrelated' })
    res.end()
  })
  await new Promise(resolve => foreign.listen(0, '127.0.0.1', resolve))
  t.after(() => foreign.close())
  assert.equal(await existingService(foreign.address().port, true), false)
})
