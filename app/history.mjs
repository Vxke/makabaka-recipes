// 快照始终为可直接迁移的菜谱 JSON。文件名携带日期、时间与数量，列目录无需解码照片。
import { randomUUID } from 'node:crypto'
import { fail, loadCatalog } from './catalog.mjs'

function day(date) {
  const two = n => String(n).padStart(2, '0')
  return [date.getFullYear(), two(date.getMonth() + 1), two(date.getDate())].join('-')
}
const fileId = /^(daily|rollback)-(\d{4}-\d{2}-\d{2})-(\d{12,14})-(\d{1,10})-([0-9a-f-]{36})$/
function memoryStorage() {
  const files = new Map()
  return {
    list: async () => [...files].map(([id, item]) => ({ id, size: item.size })),
    read: async id => files.get(id)?.catalog,
    save: async (id, catalog) => files.set(id, { catalog, size: Buffer.byteLength(JSON.stringify(catalog)) }),
    remove: async id => files.delete(id),
  }
}

export function historyManager(storage = memoryStorage(), clock = () => new Date()) {
  let lastDay = '', warning = ''
  let protectStartup = false
  async function list() {
    const found = []
    for (const { id, size } of await storage.list()) {
      const match = fileId.exec(id)
      if (!match) continue
      const [, kind, date, millis, count] = match
      found.push({ id, date, kind, size, createdAt: new Date(Number(millis)).toISOString(), count: Number(count) })
    }
    return found.sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  }
  async function save(kind, catalog, now) {
    const id = [kind, day(now), now.getTime(), catalog.recipes.length, randomUUID()].join('-')
    await storage.save(id, catalog)
    return id
  }
  async function daily(catalog, force = false, startup = false) {
    const now = clock()
    const today = day(now)
    if (startup && storage.promote) protectStartup = true
    if (!force && lastDay === today && !warning) return
    try {
      if (protectStartup) {
        // 用户可能用更早的主文件启动。未能证明同日快照属于当前历史时，不能将它删掉。
        for (const file of await list()) {
          if (file.kind !== 'daily' || file.date !== today) continue
          let saved
          try { saved = await storage.read(file.id) }
          catch (e) {
            if (!(e instanceof SyntaxError) && e.code !== 'ERR_ENCODING_INVALID_ENCODED_DATA') throw e
            // 保留原始字节供人工核对，不让一份已损坏的旧快照阻塞当天的新备份。
            console.error('检测到损坏的旧备份，已保留原件，请核对新快照。')
          }
          if (saved?.libraryId === catalog.libraryId && catalog.syncHistory?.includes(saved?.syncHistory?.[0])) continue
          const name = ['rollback', file.date, Date.parse(file.createdAt), file.count, randomUUID()].join('-')
          await storage.promote(file.id, name)
        }
        protectStartup = false
      }
      const current = await save('daily', catalog, now)
      const firstDay = new Date(now)
      firstDay.setDate(firstDay.getDate() - 29)
      const oldest = day(firstDay)
      // 仅清理由本程序命名的过期文件；新文件写好后才移除旧的同日快照。
      for (const file of await list()) {
        if (file.date < oldest || (file.kind === 'daily' && file.date === today && file.id !== current))
          await storage.remove(file.id)
      }
      lastDay = today
      warning = ''
    } catch {
      // 主文件已经保存。备份失败不能让客户端误以为写入失败并重复提交。
      if (!warning) console.error('自动备份未完成，请检查 data/backups 目录权限与可用空间。')
      warning = '自动备份未完成，请检查备份目录权限与可用空间。程序会自动重试。'
    }
  }
  async function restore(id, previous) {
    if (typeof id !== 'string' || !fileId.test(id) || !(await list()).some(item => item.id === id))
      fail(404, '没有找到这份备份，请刷新后再试')
    let parsed
    try { parsed = loadCatalog(await storage.read(id)) }
    catch { fail(400, '备份文件损坏或格式不正确，当前菜谱本未改动') }
    // 恢复前必须成功保存独立回滚点。新身份阻止旧客户端将离线修改自动写到恢复后的库。
    await save('rollback', previous, clock())
    return { ...parsed, libraryId: randomUUID() }
  }
  return { daily, restore, list, get warning() { return warning } }
}
