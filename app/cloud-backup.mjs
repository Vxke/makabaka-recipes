// This archive belongs to the local desktop. Cloud snapshots never enter
// the LAN book, its sync history, the device list, or the LAN restore dialog.
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { fail, loadCatalog, record } from './catalog.mjs'
import { diskFiles, loadHistory, validHead } from './persistence.mjs'

function validTarget(value) {
  return typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
}
export function cloudSnapshot({ syncTarget, revision, catalog }) {
  if (!validTarget(syncTarget) || !validHead(revision)) fail(400, '云端项目标记或版本编号无效。')
  if (!record(catalog) || !catalog.libraryId || catalog.schema !== 2 ||
      (catalog.role !== undefined && catalog.role !== 'admin') ||
      catalog.personal !== undefined || catalog.type === 'makabaka-personal-v1' ||
      !record(catalog.promptSettings) || !Array.isArray(catalog.trash) || !Array.isArray(catalog.recipes) ||
      catalog.recipes.some(r => !Array.isArray(r?.records)) || catalog.trash.some(t => !Array.isArray(t?.recipe?.records)))
    fail(400, '请提供完整的管理员云端菜谱，不能用个人备份或公共副本替代。')
  const syncHistory = catalog.syncHistory === undefined ? [revision] : loadHistory(catalog.syncHistory)
  if (syncHistory[0] !== revision) fail(409, '云端备份版本不一致，请刷新后再试。')
  // Only serialize fields produced by the catalog parser, never the raw
  // request or cloud connection settings that may have been sent alongside.
  return { syncTarget, book: { ...loadCatalog(catalog), syncHistory } }
}
const day = date => [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'),
  String(date.getDate()).padStart(2, '0')].join('-')

export function cloudArchive(io, root) {
  return async function saveCloud({ syncTarget, book }, now) {
    if (!validTarget(syncTarget)) fail(400, '云端项目标记无效。')
    const directory = join(root, 'cloud-backups', syncTarget)
    await io.mkdir(directory, { recursive: true, mode: 0o700 })
    const { read, write } = diskFiles(io, directory)
    const name = 'daily-' + day(now) + '.json'
    const previous = await read(name)
    let unchanged = false
    // This is a local archive receipt list, NOT a fabricated chain of remote
    // ancestors. Keep it separate because some clients send only the head.
    let archived = book.syncHistory
    if (previous !== undefined) {
      if (previous?.libraryId !== book.libraryId || !Array.isArray(previous.syncHistory))
        fail(409, '本日已有不同菜谱本的备份，原文件已保留。请核对云端项目。')
      const versions = loadHistory(previous.cloudReceipts ?? previous.syncHistory)
      const before = loadCatalog(previous)
      if (versions.includes(book.syncHistory[0])) {
        if (versions[0] !== book.syncHistory[0] || !isDeepStrictEqual(before, loadCatalog(book)))
          fail(409, '此备份版本落后或内容不一致，请重新获取云端菜谱。')
        unchanged = true
      }
      archived = [...new Set([...book.syncHistory, ...versions])].slice(0, 512)
    }
    const files = await io.readdir(directory, { withFileTypes: true })
    // The shared writer flushes to an exclusive temporary file and renames it.
    // No expiration is attempted until a complete copy is in place.
    if (!unchanged) await write(name, { ...book, cloudReceipts: archived })
    const oldest = new Date(now)
    oldest.setDate(oldest.getDate() - 29)
    const cutoff = day(oldest)
    for (const file of files) {
      const date = /^daily-(\d{4}-\d{2}-\d{2})\.json$/.exec(file.name)?.[1]
      if (file.isFile() && date && date < cutoff) {
        try { await io.unlink(join(directory, file.name)) }
        catch { console.error('云端菜谱备份已保存，部分过期文件未清理，请检查 cloud-backups 目录权限。') }
      }
    }
  }
}
