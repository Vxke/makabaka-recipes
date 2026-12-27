// 只读包只包含已校验的菜谱数据和公开的页面资源。配置、提示词、凭据均不参与打包。
import { crc32 } from 'node:zlib'
import { readFile, readdir, realpath, stat } from 'node:fs/promises'
import { join, sep } from 'node:path'
import { fail } from './catalog.mjs'

const WEB = join(import.meta.dirname, 'web')
const MAX_SIZE = 256 * 1024 * 1024
// 保持旧版 ZIP 条目和格式，同时校验 1.4 的页面依赖。
const required = [
  'index.html', 'app.js', 'icons.js', 'organize.js', 'tips.js', 'prompts.js', 'compose.mjs',
  'style.css', 'organize.css', 'tips.css', 'prompts.css', 'records.js', 'records.css',
  'offline.js', 'offline.css', 'cook.js', 'cook.css', 'api/status', 'api/recipes',
  'phone.js', 'sync-ui.js', 'sync.css', 'catalog.mjs', 'defaults.mjs', 'merge.mjs',
]
const overflow = () => fail(413, '离线包超过 256 MiB，请先精简照片后再同步')
const invalid = () => fail(503, '离线页面资源缺失或无效，请检查电脑端程序是否完整')

// 使用 ZIP 的 STORE 格式。分段计算 CRC 和长度，无需先把大文件拼成单个缓冲区。
function zipWriter(now, limit) {
  const chunks = [], directory = []
  const names = new Set()
  let offset = 0, directorySize = 0
  const clock = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1)
  const year = Math.max(1980, Math.min(2107, now.getFullYear()))
  const date = ((year - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate()
  function add(name, parts) {
    const filename = Buffer.from(name)
    const local = Buffer.alloc(30 + filename.length)
    const central = Buffer.alloc(46 + filename.length)
    if (directory.length >= 512 || name.length > 160 || names.has(name)) invalid()
    names.add(name)
    directorySize += central.length
    central.writeUInt32LE(0x02014b50)
    central.writeUInt16LE(20, 4)
    central.writeUInt32LE(offset, 42)
    local.writeUInt32LE(0x04034b50)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(0x0800, 6)
    local.writeUInt16LE(clock, 10)
    local.writeUInt16LE(date, 12)
    local.writeUInt16LE(filename.length, 26)
    filename.copy(local, 30)
    chunks.push(local)
    offset += local.length
    let crc = 0, length = 0
    for (const part of parts) {
      const block = Buffer.isBuffer(part) ? part : Buffer.from(part)
      offset += block.length
      if (offset + directorySize + 22 > limit) overflow()
      length += block.length
      crc = crc32(block, crc)
      chunks.push(block)
    }
    if (!length || (name !== 'api/recipes' && length > 16 * 1024 * 1024) ||
        (name === 'api/status' && length > 64 * 1024)) invalid()
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(length, 18)
    local.writeUInt32LE(length, 22)
    local.copy(central, 6, 4, 28)
    filename.copy(central, 46)
    directory.push(central)
  }
  function finish() {
    if (!required.every(name => names.has(name))) invalid()
    const end = Buffer.alloc(22)
    end.writeUInt32LE(0x06054b50)
    end.writeUInt16LE(directory.length, 8)
    end.writeUInt16LE(directory.length, 10)
    end.writeUInt32LE(directorySize, 12)
    end.writeUInt32LE(offset, 16)
    return { chunks: chunks.concat(directory, end), length: offset + directorySize + end.length }
  }
  return { add, finish }
}

async function addWeb(zip, dir = '') {
  const folder = join(WEB, dir)
  const files = await readdir(folder, { withFileTypes: true })
  for (const item of files) {
    const relative = dir ? dir + '/' + item.name : item.name
    if (!dir && item.name === 'images' && item.isDirectory()) {
      await addWeb(zip, item.name)
      continue
    }
    // 仅选页面资源。忽略隐藏文件、链接、备份及误放在静态目录的配置。
    const allowed = dir ? /^[a-zA-Z0-9_-][a-zA-Z0-9._-]*\.(webp|svg|png|jpe?g)$/
      : /^(index\.html|[a-zA-Z0-9_-][a-zA-Z0-9._-]*\.(js|mjs|css))$/
    if (!item.isFile() || item.name.includes('..') || !allowed.test(item.name)) continue
    const full = await realpath(join(folder, item.name))
    if (!full.startsWith(WEB + sep)) continue
    if ((await stat(full)).size > 16 * 1024 * 1024) invalid()
    zip.add(relative, [await readFile(full)])
  }
}

function* cookbookJson({ schema, libraryId, recipes, categories, tips }, revision, generatedAt) {
  yield JSON.stringify({ schema, libraryId, revision, generatedAt, categories, tips }).slice(0, -1) + ',"recipes":['
  for (const [index, { records, ...data }] of recipes.entries()) {
    yield (index ? ',' : '') + JSON.stringify(data).slice(0, -1) + ',"records":['
    for (const [i, row] of records.entries()) yield (i ? ',' : '') + JSON.stringify(row)
    yield ']}'
  }
  yield ']}'
}

export async function offlineArchive(catalog, revision, version, limit = MAX_SIZE) {
  const now = new Date()
  const generatedAt = now.toISOString()
  const zip = zipWriter(now, Math.min(limit, MAX_SIZE))
  const status = {
    authorized: true, offline: true, local: false, memory: false, revision, version, generatedAt, libraryId: catalog.libraryId,
    video: { llm: false, agent: false },
  }
  // 拒绝过大的照片集合，避免为明显超限的请求构造完整 JSON。
  let photoBytes = 0
  for (const recipe of catalog.recipes) {
    photoBytes += recipe.cover.length
    for (const row of recipe.records) photoBytes += row.photo.length
    if (photoBytes > limit || photoBytes > MAX_SIZE) overflow()
  }
  zip.add('api/status', [JSON.stringify(status)])
  zip.add('api/recipes', cookbookJson(catalog, revision, generatedAt))
  await addWeb(zip)
  return zip.finish()
}
