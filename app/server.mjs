// 玛卡巴卡菜谱，Node.js 24。数据根目录和网页目录严格分离。
import { createServer, request } from 'node:http'
import { networkInterfaces } from 'node:os'
import { createHash, randomInt, randomUUID } from 'node:crypto'
import { isIPv4 } from 'node:net'
import { spawn } from 'node:child_process'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { join, sep, extname, resolve } from 'node:path'
import * as fs from 'node:fs/promises'
import { HttpError, fail, record, str, checkUrl, recipeFields, editCatalog, promptRequest, inTrash, createId, loadCatalog } from './catalog.mjs'
import { DEFAULT_BODY, PROTECTED_RULES } from './prompts.mjs'
import { offlineArchive } from './offline.mjs'
import { historyManager } from './history.mjs'
import { startupControl } from './autostart.mjs'
import { claimDirectory, diskFiles, decodeJSON, loadHistory, advance, validHead } from './persistence.mjs'
import { openLibrary, checkLibrary, pairedDevices, synchronizedCatalog, equivalentCatalog } from './library.mjs'
import { cloudArchive, cloudSnapshot } from './cloud-backup.mjs'
import { applyMobileChanges } from './mobile-changes.mjs'

const APP = import.meta.dirname
const VERSION = '1.8.1'
// 1.8.1 phones still send 1.8.0 when pairing so they also work with a
// 1.8.0 desktop. Keep the wire versions independent of this release label.
const MOBILE_PROTOCOLS = new Set(['1.8.0', '1.8.1'])
const SYNC_LIMIT = 256 * 1024 * 1024
const WEB = join(APP, 'web')
const DATA = resolve(APP, '..', 'data')
const emptyConfig = () => ({
  llm: { endpoint: '', model: 'gemini-3.5-flash-lite', apiKey: '', mode: 'gemini' },
  agent: { type: 'http', allowMobile: false, endpoint: '', apiKey: '' },
})
const types = new Map(Object.entries({
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp',
  '.avif': 'image/avif', '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf',
}))
const headers = {
  'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Cache-Control': 'no-store',
  'Referrer-Policy': 'no-referrer', 'Cross-Origin-Resource-Policy': 'same-origin',
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
}
const localHeaders = {
  ...headers,
  'Content-Security-Policy': headers['Content-Security-Policy'].replace("connect-src 'self'", "connect-src 'self' https://*.supabase.co"),
}
function reply(res, data, status = 200) {
  const body = JSON.stringify(data)
  res.writeHead(status, { ...headers, 'Content-Type': 'application/json; charset=utf-8' })
  res.end(body)
}
// Only the public recipe fields are shared. Do not serialize whole recipe
// objects and rely on the viewer to hide records, photos or future fields.
function sharedRecipe({ id, version, createdAt, updatedAt, title, categoryIds, category,
  minutes, servings, difficulty, ingredients, steps, cover }) {
  return { id, version, createdAt, updatedAt, title, categoryIds, category,
    minutes, servings, difficulty, ingredients, steps, cover, sourceUrl: '', records: [], favorite: false }
}
function updateConfig(input, old) {
  if (!record(input) || !record(input.llm) || !record(input.agent)) fail(400, '请填写完整配置')
  const mode = input.llm.mode
  if (!['gemini', 'video_url', 'transcript'].includes(mode)) fail(400, '不支持该解析模式')
  const { type = 'http', allowMobile = false } = input.agent
  if (!['http', 'codex', 'agy'].includes(type)) fail(400, '不支持该 Agent 类型')
  if (typeof allowMobile !== 'boolean') fail(400, '请明确选择是否允许已配对设备使用本机命令行')
  function channel(which) {
    const data = input[which]
    const endpoint = str(data.endpoint, '接口地址', 2048, true)
    if (endpoint) {
      const url = checkUrl(endpoint, '接口地址')
      const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
      if ((!loopback && (which === 'agent' || url.protocol !== 'https:')) || url.search || url.hash)
        fail(400, '本地 Agent 仅支持回环地址，远程模型需用 HTTPS，地址中请勿带参数或密钥')
    }
    if (!Object.hasOwn(data, 'apiKey') && old[which].apiKey && old[which].endpoint !== endpoint)
      fail(400, '接口地址已变更，请重新填写密钥或明确清空')
    const apiKey = Object.hasOwn(data, 'apiKey') ? (data.apiKey === '' ? '' : str(data.apiKey, '密钥', 4096)) : old[which].apiKey
    if (apiKey && !/^[\x21-\x7e]+$/.test(apiKey)) fail(400, '密钥请勿包含空格或特殊控制字符')
    return { endpoint, apiKey }
  }
  return { llm: { ...channel('llm'), mode, model: str(input.llm.model, '模型名', 128, true) },
    agent: { ...channel('agent'), type, allowMobile } }
}
function redact(config) {
  const strip = ({ apiKey, ...data }) => ({ ...data, hasKey: !!apiKey })
  return { llm: strip(config.llm), agent: strip(config.agent) }
}
// The desktop cloud editor has its own template library. Validate a one-call
// template using the same rules as a saved one, without changing the LAN book.
function deviceInstructions(body) {
  const activeId = body.promptId
  const template = { id: activeId, body: body.promptBody }
  const base = loadCatalog([])
  const templates = activeId === 'default' ? [template] :
    [...base.promptSettings.templates, { ...template, name: '本机临时模板' }]
  const selected = loadCatalog({ ...base, promptSettings: { activeId, templates } })
  return promptRequest(selected.promptSettings, body)
}
async function readBody(req, max = 17_000_000) {
  if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] || ''))
    fail(415, '请使用 JSON 格式提交')
  if (Number(req.headers['content-length']) > max) fail(413, '提交内容过大，请缩小图片或文字')
  let size = 0
  const chunks = []
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length
    if (size > max) fail(413, '提交内容过大，请缩小图片或文字')
    chunks.push(chunk)
  }
  try {
    const obj = decodeJSON(Buffer.concat(chunks))
    if (record(obj)) return obj
  } catch {}
  fail(400, 'JSON 内容不正确')
}

// 写入完成并刷盘后才替换旧文件。测试可注入内存文件系统，不会触及真实数据目录。
export function diskStore(io = fs, root = DATA) {
  const { read, write, recover, saveRecipes } = diskFiles(io, root)
  const backupPath = join(root, 'backups')
  const backupFile = id => join('backups', id + '.json')
  return {
    claim: () => claimDirectory(io, root),
    saveCloud: cloudArchive(io, root),
    async previousSolo() {
      const state = await read('server-mode.json')
      if (state === undefined) return false
      if (!record(state) || typeof state.solo !== 'boolean') fail(400, '启动模式文件损坏，请检查 server-mode.json。')
      return state.solo
    },
    async setSolo(solo) {
      if (await this.previousSolo() !== solo) await write('server-mode.json', { solo })
    },
    backups: {
      async list() {
        await io.mkdir(backupPath, { recursive: true, mode: 0o700 })
        const entries = await io.readdir(backupPath, { withFileTypes: true })
        return Promise.all(entries.filter(item => item.isFile() && /^(daily|rollback)-[0-9a-f-]+\.json$/.test(item.name))
          .map(async item => ({ id: item.name.slice(0, -5), size: (await io.stat(join(backupPath, item.name))).size })))
      },
      read: id => read(backupFile(id)),
      promote: (from, to) => io.rename(join(root, backupFile(from)), join(root, backupFile(to))),
      async save(id, value) {
        await io.mkdir(backupPath, { recursive: true, mode: 0o700 })
        await write(backupFile(id), value)
      },
      remove: id => io.unlink(join(root, backupFile(id))),
    },
    async open(getExamples) {
      await io.mkdir(root, { recursive: true, mode: 0o700 })
      await recover()
      const config = updateConfig((await read('config.json')) ?? emptyConfig(), emptyConfig())
      const devices = await read('trusted-devices.json')
      const saved = await read('recipes.json')
      if (saved !== undefined) {
        const catalog = openLibrary(saved)
        if (Array.isArray(saved) || saved.libraryId === undefined) {
          catalog.syncHistory = [randomUUID()]
          const tag = Array.isArray(saved) ? 'v1' : 'before-1.4'
          await write('recipes.' + tag + '-' + Date.now() + '.json', saved)
          await write('recipes.json', catalog)
        } else if (saved.trash?.length !== undefined && saved.trash.length !== catalog.trash.length) {
          // 停机期间达到保留期限，也要从实际主文件中清掉过期内容。
          catalog.syncHistory = advance(saved.syncHistory === undefined ? [] : loadHistory(saved.syncHistory))
          await saveRecipes(catalog, saved)
        } else {
          catalog.syncHistory = loadHistory(saved.syncHistory)
          // 旧版本首次补记身份只改元数据，不覆盖已有的上一版。
          if (saved.syncHistory === undefined) await write('recipes.json', { ...saved, syncHistory: catalog.syncHistory })
        }
        return { config, catalog, devices }
      }
      // 首次启动就有当日备份，此时 previous 可能尚未生成。主文件被误移走时，
      // 不能让示例菜谱自动覆盖当天唯一的可恢复副本。
      if (await read('recipes.previous.json') !== undefined || (await this.backups.list()).length)
        fail(400, '存在备份但缺少 recipes.json，请先核对并恢复主文件')
      const catalog = openLibrary(await getExamples(), true)
      catalog.syncHistory = [randomUUID()]
      await write('recipes.json', catalog)
      return { config, catalog, devices }
    },
    saveRecipes,
    saveConfig: value => write('config.json', value),
    saveDevices: value => write('trusted-devices.json', value),
  }
}
function privateAddress(ip) {
  return /^(?:10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/.test(ip)
}
function lanAddresses(interfaces) {
  if (!interfaces) return []
  try {
    return [...new Set(Object.values(interfaces()).flat().filter(x =>
      x?.family === 'IPv4' && !x.internal && isIPv4(x.address) && privateAddress(x.address)).map(x => x.address))]
  } catch { return [] } // 网卡切换期间可能短暂无可用地址。
}
// 重复启动时只复用同一程序目录、相同运行模式的服务，避免访问无关的同端口网页。
const instance = (memory, solo) => createHash('sha256')
  .update(['Makabaka Recipes', VERSION, process.platform === 'win32' ? APP.toLowerCase() : APP, memory, solo].join('\n'))
  .digest('base64url')
export async function existingService(port, memory, solo = false) {
  if (!Number.isInteger(port) || port < 1 || port > 65535) return false
  return new Promise(resolve => {
    const check = request({
      hostname: '127.0.0.1', port, method: 'HEAD', path: '/api/instance', agent: false,
      signal: AbortSignal.timeout(2500),
    }, res => {
      res.resume()
      resolve(res.statusCode === 204 && res.headers['x-makabaka-instance'] === instance(memory, solo))
    })
    check.once('error', () => resolve(false))
    check.end()
  })
}
function openBrowser(localUrl) {
  if (process.platform !== 'win32') return
  const browser = spawn(join(process.env.SystemRoot, 'System32', 'rundll32.exe'),
    ['url.dll,FileProtocolHandler', localUrl], { detached: true, windowsHide: true, stdio: 'ignore' })
  browser.on('error', () => console.log('  请手动在浏览器中打开电脑网页地址。'))
  browser.unref()
}
async function serveFile(res, pathname, local) {
  let file
  try { file = decodeURIComponent(pathname === '/' ? '/index.html' : pathname) }
  catch { fail(400, '网址格式不正确') }
  const type = types.get(extname(file).toLowerCase())
  if (!type || !/^\/[a-z0-9_./-]+$/i.test(file) || file.split('/').some(s => s.startsWith('.')))
    fail(404, '找不到页面')
  let data
  try {
    const path = await fs.realpath(join(WEB, file))
    if (!path.startsWith(WEB + sep)) fail(404, '找不到页面')
    data = await fs.readFile(path)
  } catch { fail(404, '找不到页面') }
  res.writeHead(200, { ...(local ? localHeaders : headers), 'Content-Type': type, 'Content-Length': data.length })
  res.end(data)
}

export async function startServer({ port = 0, memory = true, solo = false, examples, video, store, clock, startupAdapter,
  interfaces = memory ? null : networkInterfaces, onAddresses } = {}) {
  const { parseVideo, videoStatus, cliStatus, manualPrompt, manualDraft } = video ?? await import('./video.mjs')
  const getExamples = async () => examples ?? JSON.parse(await fs.readFile(join(APP, 'examples.json'), 'utf8'))
  const db = store ?? (memory ? null : diskStore())
  const makeCode = () => String(randomInt(100_000_000)).padStart(8, '0')
  const code = solo ? '' : makeCode()
  let readerCode = ''
  if (!solo) do { readerCode = makeCode() } while (readerCode === code)
  const sessionId = randomUUID()
  let writes = 0
  const revision = () => sessionId + '-' + writes
  const history = historyManager(db?.backups, clock)
  const maintain = () => change(async () => {
    const trash = catalog.trash.filter(inTrash)
    if (trash.length !== catalog.trash.length) await commit({ ...catalog, trash })
    else await history.daily(persisted())
  })
  let devices
  let attempts = []
  let tail = Promise.resolve(), closing = false
  // 所有变更在一个队列中检查版本并提交，写入失败不改变内存中的版本。
  function change(callback) {
    if (closing) fail(503, '服务已停止，请重新连接')
    const current = tail.then(callback)
    tail = current.catch(() => {})
    return current
  }
  let catalog, syncHistory, config, loading = true, activeImports = 0
  const persisted = () => ({ ...catalog, syncHistory })
  const snapshot = () => ({ ...persisted(), role: 'admin', revision: revision(), defaultPrompt: DEFAULT_BODY, protectedRules: PROTECTED_RULES })
  const publicSnapshot = mobileChanges => ({
    role: 'reader', schema: catalog.schema, libraryId: catalog.libraryId, revision: revision(), syncHistory,
    mobileChanges: !!mobileChanges,
    recipes: catalog.recipes.map(sharedRecipe), categories: catalog.categories, tips: catalog.tips, trash: [],
  })
  const target = () => createHash('sha256').update(catalog.libraryId).digest('hex')
  async function commit(next, { restore = false, attempt, receiptOnly = false } = {}) {
    const dated = { ...next, libraryId: restore ? next.libraryId : catalog.libraryId }
    const ids = advance(restore ? [] : syncHistory, attempt)
    await db?.saveRecipes({ ...dated, syncHistory: ids }, persisted(), receiptOnly)
    catalog = dated
    syncHistory = ids
    writes++
    await history.daily(persisted(), true)
  }
  let exporting
  async function downloadOffline(res) {
    // 同一版的并发下载共享一份快照，最后一位下载者结束后释放引用。
    const key = revision()
    if (exporting?.revision !== key)
      exporting = { revision: key, pending: offlineArchive(catalog, key, VERSION), readers: 0 }
    const transfer = exporting
    transfer.readers++
    try {
      const { length, chunks } = await transfer.pending
      if (res.destroyed) return
      res.writeHead(200, {
        ...headers, 'Content-Type': 'application/zip', 'Content-Length': length,
        'Content-Disposition': 'attachment; filename="makabaka-offline.zip"',
      })
      await pipeline(Readable.from(chunks, { objectMode: false }), res)
    } finally {
      if (--transfer.readers === 0 && exporting === transfer) exporting = undefined
    }
  }
  let actualPort, urls = [], startup
  let startupTail = Promise.resolve()
  const localNames = ['127.0.0.1', 'localhost']
  const hostAtPort = name => name + (actualPort === 80 ? '' : ':' + actualPort)
  function refreshNetwork() {
    if (solo) return
    const next = lanAddresses(interfaces).map(ip => 'http://' + hostAtPort(ip))
    if (next.length !== urls.length || next.some((address, i) => urls[i] !== address)) {
      urls = next
      if (!loading) onAddresses?.(urls)
    }
  }
  async function pair(ip, candidate) {
    const now = Date.now()
    attempts = attempts.filter(item => item.time + 60_000 > now)
    if (attempts.length >= 50 || attempts.filter(item => item.ip === ip).length >= 5)
      fail(429, '尝试次数较多，请在一分钟后再试')
    // New clients pair only through the phone code. The second code is
    // retained for older clients; the 1.8 UI never advertises it.
    const mobileChanges = MOBILE_PROTOCOLS.has(candidate.clientVersion)
    const role = candidate.code === readerCode ? 'reader'
      : candidate.code === code && !mobileChanges ? 'admin' : null
    if (!role) {
      attempts.push({ ip, time: now })
      fail(401, '配对码不正确，请查看电脑上的最新配对码')
    }
    // The PIN alone chooses the role. An old client cannot keep private data
    // separate and must not be given a reader token even by accident.
    if (role === 'reader' && !mobileChanges && !['1.7.0', '1.6.0'].includes(candidate.clientVersion))
      fail(400, '请升级至配套的 1.8 版客户端后重新配对。')
    const result = await devices.issue(candidate, role, mobileChanges)
    return { ...result, libraryId: catalog.libraryId, syncTarget: target() }
  }
  async function handle(req, res) {
    if (loading) fail(503, '服务正在启动，请稍后重试')
    const ip = req.socket.remoteAddress
    const host = req.headers.host?.toLowerCase()
    const localHost = localNames.map(hostAtPort).includes(host)
    // An explicit credential always has that device's permissions, even on
    // a loopback test connection. Never turn a revoked token into local admin.
    const local = ip === '127.0.0.1' && localHost && req.headers.authorization === undefined
    if (solo && !local) fail(403, '单机模式仅供本机使用。')
    if (!localHost) refreshNetwork()
    if ((ip !== '127.0.0.1' && !privateAddress(ip)) || (!localHost && !urls.includes('http://' + host)))
      fail(403, '请使用电脑上显示的地址访问')
    if (req.headers.origin !== undefined && req.headers.origin !== 'http://' + host)
      fail(403, '请从本机菜谱页面发起请求')
    if (req.headers['sec-fetch-site'] === 'cross-site' && !['navigate', 'no-cors'].includes(req.headers['sec-fetch-mode']))
      fail(403, '不支持跨站请求')
    if (!/^\/(?!\/)/.test(req.url) || req.url.includes('\\')) fail(400, '网址格式不正确')
    const { pathname, searchParams } = new URL(req.url, 'http://' + host)
    const method = req.method
    if (local && method === 'HEAD' && pathname === '/api/instance') {
      res.writeHead(204, { ...headers, 'X-Makabaka-Instance': instance(memory, solo) })
      return res.end()
    }
    if (!pathname.startsWith('/api/')) {
      if (method !== 'GET' && method !== 'HEAD') fail(405, '不支持的请求方式')
      return serveFile(res, pathname, local)
    }
    const bearer = /^Bearer ([\w-]+)$/.exec(req.headers.authorization || '')
    const device = bearer && devices.find(bearer[1])
    const authorized = local || !!device
    const role = local ? 'admin' : device?.role
    const phoneSync = device?.mobileChanges === true && role === 'reader' &&
      pathname === '/api/sync' && method === 'POST'
    function guard(body, requireId = false) {
      // Check again after reading the body and waiting for the write queue.
      // A revoked phone must never commit an in-flight request.
      if (!local) {
        const active = devices.find(bearer?.[1])
        if (phoneSync ? !active?.mobileChanges : active?.role !== 'admin') fail(401, '请重新与电脑配对')
      }
      if (req.headers['x-library-id'] !== undefined) checkLibrary(catalog.libraryId, req.headers['x-library-id'])
      if (searchParams.has('libraryId')) checkLibrary(catalog.libraryId, searchParams.get('libraryId'))
      if (requireId || body?.libraryId !== undefined) checkLibrary(catalog.libraryId, body?.libraryId)
    }
    function guardRevision(body, requireId = false) {
      guard(body, requireId)
      if (body.revision !== revision()) fail(409, '菜谱本已有更新，请刷新后再操作')
    }
    const canRunAgent = () => config.agent.type === 'http' || local || (authorized && config.agent.allowMobile === true)
    if (pathname === '/api/status' && method === 'GET') {
      // 手机先不带令牌核对是否连到原来的菜谱本。标识可公开，不能用来鉴权。
      const syncTarget = authorized || req.headers['x-makabaka-probe'] === '1'
        ? target() : undefined
      if (!authorized) return reply(res, { version: VERSION, authorized: false, local: false,
        video: { llm: false, agent: false }, urls: [], code: '', syncTarget })
      const identity = { version: VERSION, authorized, role, local, memory, revision: revision(), syncTarget,
        libraryId: catalog.libraryId, syncHead: syncHistory[0], remember: !!device?.remember, deviceId: device?.id ?? '' }
      if (role === 'reader') return reply(res, { ...identity, mobileChanges: !!device.mobileChanges,
        video: { llm: false, agent: false }, urls: [], code: '' })
      if (local) refreshNetwork()
      const installed = local ? cliStatus?.() : undefined
      const cli = local ? { codex: installed?.codex === true, agy: installed?.agy === true } : undefined
      const availability = videoStatus(config)
      return reply(res, { ...identity, mode: config.llm.mode, readerCode: local ? readerCode : undefined,
        solo: local ? solo : undefined,
        backupWarning: local ? history.warning : undefined,
        agentType: config.agent.type, allowMobile: config.agent.allowMobile, cli,
        video: { llm: availability.llm, agent: canRunAgent() && availability.agent },
        urls: local ? urls : [], code: local ? code : '' })
    }
    // Closed allowlist, before parsing bodies or calling any privileged subsystem.
    // New endpoints are administrator-only unless explicitly handled here.
    if (role === 'reader' && !phoneSync) {
      if (pathname === '/api/recipes' && method === 'GET') return reply(res, publicSnapshot(device.mobileChanges))
      if (!(pathname === '/api/pair' && method === 'DELETE'))
        fail(403, device.mobileChanges ? '请在电脑网页上管理菜谱。' : '当前连接仅供查看，请用 1.8 版手机重新配对后同步批注和分类。')
    }
    if (pathname === '/api/pair' && method === 'POST') {
      if (solo) fail(403, '单机模式下不能配对，请切换到局域网模式。')
      const request = await readBody(req, 1024)
      return reply(res, await change(() => pair(ip, request)))
    }
    if (!authorized) fail(401, '请先与电脑配对')
    if (pathname === '/api/cloud-backup') {
      if (!local) fail(403, '请在电脑本机保存云端备份。')
      if (method !== 'POST') fail(405, '不支持的请求方式')
      const copy = cloudSnapshot(await readBody(req, SYNC_LIMIT))
      if (!memory) await change(() => db.saveCloud(copy, clock?.() ?? new Date()))
      return reply(res, { ok: true, memory })
    }
    if (pathname === '/api/autostart') {
      if (!local) fail(403, '请在电脑本机设置登录时启动')
      if (method !== 'GET' && method !== 'PUT') fail(405, '不支持的请求方式')
      const body = method === 'PUT' ? await readBody(req, 1024) : null
      if (body && typeof body.enabled !== 'boolean') fail(400, '请明确选择是否登录时启动')
      // 单独串行，系统设置慢时不阻塞菜谱保存或同步。
      const job = startupTail.then(() => {
        guard(body)
        return startup(body?.enabled)
      })
      startupTail = job.catch(() => {})
      return reply(res, await job)
    }
    if (pathname === '/api/pair' && method === 'DELETE') {
      if (device) await change(() => devices.forget(bearer[1]))
      return reply(res, { ok: true })
    }
    if (pathname === '/api/devices' || pathname.startsWith('/api/devices/')) {
      if (!local) fail(403, '请在电脑本机管理可信设备')
      if (pathname === '/api/devices' && method === 'GET') return reply(res, { devices: devices.list() })
      const id = /^\/api\/devices\/([a-f0-9-]{36})$/.exec(pathname)?.[1]
      if (id && method === 'DELETE') {
        await change(() => devices.revoke(id))
        return reply(res, { ok: true })
      }
    }
    if (pathname === '/api/backups' || pathname === '/api/backups/restore') {
      if (!local) fail(403, '请在电脑本机管理备份')
      if (pathname === '/api/backups' && method === 'GET')
        return reply(res, await change(async () => ({ backups: await history.list(), warning: history.warning })))
      if (pathname === '/api/backups/restore' && method === 'POST') {
        const request = await readBody(req, 4096)
        return reply(res, await change(async () => {
          guardRevision(request, true)
          const restored = await history.restore(request.id, persisted())
          await commit(restored, { restore: true })
          return snapshot()
        }))
      }
    }
    if (pathname === '/api/sync' && method === 'POST') {
      const body = await readBody(req, SYNC_LIMIT)
      return reply(res, await change(async () => {
        if (phoneSync !== (body.mobileChanges === true) ||
            (phoneSync && (!validHead(body.attempt) || !Array.isArray(body.purgeIds) || body.purgeIds.length ||
              Object.keys(body).some(k => !['mobileChanges','libraryId','revision','attempt','catalog','purgeIds'].includes(k)))))
          fail(403, '请使用对应设备的同步方式。')
        guardRevision(body, true)
        if (body.attempt !== undefined) {
          if (!validHead(body.attempt)) fail(400, '同步请求编号无效')
          if (syncHistory.includes(body.attempt)) {
            const error = new HttpError(409, '这次同步已处理，请重新核对电脑内容')
            error.code = 'SYNC_ATTEMPT_REPLAY'
            throw error
          }
        }
        const merged = phoneSync ? applyMobileChanges(catalog, body.catalog, catalog.recipes.map(sharedRecipe))
          : synchronizedCatalog(catalog, body.catalog, body.purgeIds)
        const unchanged = equivalentCatalog(merged, catalog)
        if (body.attempt || !unchanged) await commit(merged, { attempt: body.attempt, receiptOnly: unchanged })
        return phoneSync ? publicSnapshot(true) : snapshot()
      }))
    }
    if (pathname === '/api/offline' && method === 'GET') return downloadOffline(res)
    if (pathname === '/api/config') {
      if (!local) fail(403, '请在电脑本机打开设置')
      if (method === 'GET') return reply(res, redact(config))
      if (method === 'PUT') {
        const body = await readBody(req, 64_000)
        const result = await change(async () => {
          guard(body)
          const next = updateConfig(body, config)
          await db?.saveConfig(next)
          config = next
          return redact(config)
        })
        return reply(res, result)
      }
    }
    if (pathname === '/api/catalog' && method === 'POST') {
      const body = await readBody(req, 2_000_000)
      const result = await change(async () => {
        guardRevision(body)
        // 旧客户端只提交整本版本。新客户端另核对用户看到的那次删除。
        if ((body.action === 'purgeRecipe' || body.action === 'restoreRecipe') &&
            (Object.hasOwn(body, 'expectedDeletedAt') || Object.hasOwn(body, 'expectedVersion'))) {
          const item = catalog.trash.find(x => x.id === body.id)
          if (!item || item.deletedAt !== body.expectedDeletedAt || item.recipe.version !== body.expectedVersion)
            fail(409, '回收站中的菜谱已变动，请核对后重试')
        }
        await commit(editCatalog(catalog, body))
        return snapshot()
      })
      return reply(res, result)
    }
    if (pathname === '/api/recipes') {
      if (method === 'GET') return reply(res, snapshot())
      if (method === 'POST') {
        const body = await readBody(req)
        const recipe = await change(async () => {
          guard(body)
          const fields = recipeFields(body, catalog)
          const now = new Date().toISOString()
          const item = { id: createId(body, catalog.recipes, catalog.trash), version: 1, createdAt: now, updatedAt: now, ...fields, records: [] }
          await commit({ ...catalog, recipes: [item, ...catalog.recipes] })
          return item
        })
        return reply(res, { recipe }, 201)
      }
    }
    const match = /^\/api\/recipes\/([a-zA-Z0-9_-]{1,100})$/.exec(pathname)
    if (match && ['PUT', 'DELETE'].includes(method)) {
      const body = method === 'PUT' ? await readBody(req) : null
      const version = body ? body.version : Number(searchParams.get('version'))
      const result = await change(async () => {
        guard(body)
        const { recipes } = catalog
        const index = recipes.findIndex(item => item.id === match[1])
        if (index === -1) fail(404, '没有找到这道菜，可能已经删除')
        const old = recipes[index]
        if (old.version !== version) fail(409, '这道菜已有更新，请刷新后再编辑')
        if (!body) {
          await commit(editCatalog(catalog, { action: 'deleteRecipes', ids: [old.id] }))
          return { ok: true }
        }
        const next = recipes.slice()
        next[index] = { ...old, ...recipeFields(body, catalog, old), version: version + 1, updatedAt: new Date().toISOString() }
        await commit({ ...catalog, recipes: next })
        return { recipe: next[index] }
      })
      return reply(res, result)
    }
    if (method === 'POST' && ['/api/video', '/api/manual/prompt', '/api/manual/draft'].includes(pathname)) {
      const paste = pathname === '/api/manual/draft'
      const automatic = pathname === '/api/video'
      const body = await readBody(req, paste ? 2_200_000 : 420_000)
      guard(body)
      const url = str(body.url, '视频链接', 4096)
      checkUrl(url, '视频链接')
      const transcript = paste ? '' : str(body.transcript, '字幕', 50000, true)
      const result = paste ? str(body.result, '粘贴内容', 1_048_576) : ''
      if (paste && Buffer.byteLength(body.result) > 1_048_576) fail(413, '粘贴的解析结果不能超过 1 MiB')
      const { provider } = body
      if (body.deviceTemplate === true && !local) fail(403, '仅本机网页可以使用独立模板。')
      const instructions = body.deviceTemplate === true ? deviceInstructions(body) :
        paste && !Object.hasOwn(body, 'promptId') ? null : promptRequest(catalog.promptSettings, body)
      if (automatic) {
        if (!['llm', 'agent'].includes(provider)) fail(400, '请选择有效的视频解析方式')
        // 请求体中的设置不参与判断。授权检查与实际调用使用同一份电脑端配置。
        if (provider === 'agent' && !canRunAgent())
          fail(403, '此电脑未允许手机运行命令行 Agent，可在电脑上操作或使用手动转交')
        if (activeImports >= 2) fail(429, '正在解析其他视频，请稍后再试')
        activeImports++
      }
      try {
        if (pathname === '/api/manual/prompt') {
          const prompt = manualPrompt({ url, transcript, ...instructions })
          if (typeof prompt !== 'string' || !prompt.trim()) fail(502, '无法生成转交内容')
          return reply(res, { prompt })
        }
        const draft = paste ? manualDraft({ url, result }) : await parseVideo({ url, transcript, provider, ...instructions }, config)
        const recipe = recipeFields({ ...draft, sourceUrl: url, cover: '', favorite: false }, catalog)
        return reply(res, { recipe })
      } catch (e) {
        if (Number.isInteger(e?.status) && e.status >= 400 && e.status <= 599 && typeof e.message === 'string')
          fail(e.status, e.message)
        fail(502, automatic ? '视频解析失败，请检查模型配置和视频链接' : '手动转交失败，请检查链接及粘贴内容')
      } finally { if (automatic) activeImports-- }
    }
    fail(404, '找不到接口')
  }
  const server = createServer({ requestTimeout: 180_000, headersTimeout: 15_000 }, (req, res) => {
    handle(req, res).catch(e => {
      req.resume()
      if (res.headersSent || res.destroyed) return
      if (e instanceof HttpError) reply(res, { error: e.message, code: e.code }, e.status)
      else {
        console.error('请求未完成：', e.code || e.name)
        reply(res, { error: '操作未完成，请检查电脑上的文件权限和剩余空间' }, 500)
      }
    })
  })
  // 先占用端口，避免重复双击启动导致两份进程同时初始化数据。
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, memory || solo ? '127.0.0.1' : '0.0.0.0', () => {
      server.off('error', reject)
      resolve()
    })
  })
  let release
  try {
    actualPort = server.address().port
    refreshNetwork()
    startup = startupControl({ memory, solo, port: actualPort, adapter: startupAdapter })
    release = await db?.claim?.()
    const loaded = db ? await db.open(getExamples) : { catalog: openLibrary(await getExamples(), true), config: emptyConfig() }
    const { syncHistory: savedHistory, ...library } = loaded.catalog
    catalog = library
    syncHistory = loadHistory(savedHistory)
    config = loaded.config
    devices = pairedDevices(db, loaded.devices)
    await devices.removeLegacy()
    if (db && savedHistory === undefined) await db.saveRecipes(persisted(), catalog)
    await history.daily(persisted(), true, true)
    if (!memory) await db.setSolo?.(solo)
    const interval = setInterval(() => maintain().catch(() =>
      console.error('自动清理回收站失败，请检查电脑上的文件权限和剩余空间。程序会自动重试。')), 60_000)
    interval.unref()
    const networkTimer = !solo && onAddresses && interfaces ? setInterval(refreshNetwork, 10_000).unref() : undefined
    server.once('close', () => {
      closing = true
      clearInterval(interval)
      clearInterval(networkTimer)
      // 客户端断开不代表其写入已经结束。等队列清空后才能让下一进程打开目录。
      if (release) tail.then(release)
    })
    loading = false
    return { server, localUrl: 'http://' + hostAtPort('127.0.0.1'), get urls() { return urls }, code, readerCode, maintain }
  } catch (e) {
    server.close()
    release?.()
    throw e
  }
}

if (import.meta.main) {
  const args = process.argv.slice(2)
  const memory = args.includes('--memory')
  let solo = args.includes('--solo')
  const launch = !args.includes('--no-open')
  const port = Number(args.find(arg => arg.startsWith('--port='))?.slice(7) ?? 3789)
  function printAddresses(urls) {
    for (const url of urls) console.log('  手机地址    ' + url)
    if (!urls.length) console.log('  未发现局域网地址。连接家庭 Wi-Fi 后会自动更新。')
  }
  try {
    if (args.some(arg => !['--memory', '--no-open', '--solo'].includes(arg) && !/^--port=\d+$/.test(arg)) ||
        !Number.isInteger(port) || port < 1 || port > 65535) fail(400, '可用启动参数为 --memory --solo --no-open --port=3789')
    // Existing Windows shortcuts run --no-open. Keep them loopback-only if
    // this data directory was last explicitly opened in single-device mode.
    if (!launch && !memory && !solo) solo = await diskStore().previousSolo()
    const { localUrl, urls, readerCode } = await startServer({ port, memory, solo, onAddresses: printAddresses })
    if (process.platform === 'win32') process.title = '玛卡巴卡菜谱 ' + VERSION + ' · ' + port
    console.log('\n  玛卡巴卡菜谱 ' + VERSION + '\n')
    console.log('  电脑网页    ' + localUrl)
    if (memory) console.log('  内存演示模式，仅本机可用。关闭窗口后改动全部丢弃。')
    else if (solo) {
      console.log('  单机模式，仅本机可用，局域网配对和访问已关闭。')
      console.log('  数据目录    ' + DATA)
    } else {
      printAddresses(urls)
      console.log('  设备配对码  ' + readerCode + '（手机可调整分类、增删步骤批注）')
      console.log('  服务重启后配对码会更换。')
      console.log('  数据目录    ' + DATA)
      console.log('\n  仅在可信家庭网络使用，请勿转发端口到公网。')
    }
    console.log('  使用期间请保持此窗口开启，按 Ctrl+C 结束。\n')
    if (launch) openBrowser(localUrl)
  } catch (e) {
    if (e.code === 'EADDRINUSE' && await existingService(port, memory, solo)) {
      const url = 'http://127.0.0.1:' + port
      console.log('  菜谱服务已在运行。电脑网页    ' + url)
      if (launch) openBrowser(url)
    } else {
      if (e.code === 'EADDRINUSE' && await existingService(port, memory, !solo))
        console.error('本目录已启动' + (solo ? '局域网' : '单机') + '模式。请先在原服务窗口按 Ctrl+C 退出，再切换模式。')
      else if (e.code === 'EADDRINUSE') console.error('端口已被占用，请先检查是否已启动其他程序或不同版本的菜谱。')
      else if (e instanceof HttpError) console.error('启动失败，请检查参数或文件内容。' + e.message)
      else console.error('启动失败，请检查程序文件、数据目录和权限。如有旧数据请先备份。', e.code || e.name)
      process.exitCode = 1
    }
  }
}
