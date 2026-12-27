// 仅由电脑服务调用。目录互斥独立于网页端口，进程退出时由操作系统回收。
import { createServer } from 'node:net'
import { createHash, randomUUID } from 'node:crypto'
import { join, resolve } from 'node:path'
import { fail, record } from './catalog.mjs'

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
export const validHead = id => typeof id === 'string' && uuid.test(id)
export function loadHistory(ids) {
  if (ids === undefined) return [randomUUID()]
  if (!Array.isArray(ids) || !ids.length || ids.length > 512 || !ids.every(validHead) || new Set(ids).size !== ids.length)
    fail(400, '菜谱本同步历史损坏，请保留数据目录并核对原文件')
  return [...ids]
}
export function advance(ids, id = randomUUID()) { return [id, ...ids.slice(0, 511)] }
export function decodeJSON(data) {
  const text = typeof data === 'string' ? data : new TextDecoder('utf-8', { fatal: true }).decode(data)
  return JSON.parse(text)
}

const simulated = new WeakMap()
const occupied = () => fail(409, '该数据目录正在使用。请先退出旧服务，再切换单机或局域网模式、更换端口或重新启动。')
export async function claimDirectory(io, root) {
  // 注入的纯内存适配器没有真实路径，只能在当前进程中共享。
  if (!io.realpath) {
    if (!simulated.has(io)) simulated.set(io, new Set())
    const owners = simulated.get(io)
    const id = resolve(root)
    if (owners.has(id)) occupied()
    owners.add(id)
    return () => owners.delete(id)
  }
  await io.mkdir(root, { recursive: true, mode: 0o700 })
  const canonical = await io.realpath(root)
  const stat = await io.stat(canonical, { bigint: true })
  if (!stat.isDirectory()) fail(400, '菜谱数据目录无效')
  // 卷号加目录文件编号可识别别名、目录联接与大小写不同的同一路径。
  const id = stat.ino ? String(stat.dev) + '/' + stat.ino :
    (process.platform === 'win32' ? canonical.toLowerCase() : canonical)
  const key = createHash('sha256').update('Makabaka Recipes directory\n' + id).digest('hex')
  const endpoint = process.platform === 'win32' ? '\\\\.\\pipe\\makabaka-recipes-' + key :
    process.platform === 'linux' ? '\0makabaka-recipes-' + key :
    { host: '127.0.0.1', port: 16000 + parseInt(key.slice(0, 4), 16) % 16000, exclusive: true }
  // 只占用名称，不接收或传送数据。异常退出后无需人工判断残留的 PID 文件。
  const lease = createServer(socket => socket.destroy())
  try {
    await new Promise((done, reject) => {
      lease.once('error', reject)
      lease.listen(endpoint, () => { lease.off('error', reject); done() })
    })
  } catch (e) {
    if (['EADDRINUSE', 'EACCES'].includes(e.code)) occupied()
    throw e
  }
  return () => lease.close()
}

// 主文件的同步版本号是提交标记。只有上一版和主文件均替换完毕才释放旧回退点。
// 若进程在两次替换之间退出，下次打开时按主文件的实际版本决定回滚或完成清理。
export function diskFiles(io, root) {
  const previous = 'recipes.previous.json'
  const primary = 'recipes.json'
  const marker = 'recipes.pending.json'
  const path = name => join(root, name)
  const hold = id => 'recipes.previous.' + id + '.hold'
  async function read(name) {
    try { return decodeJSON(await io.readFile(path(name))) }
    catch (e) { if (e.code !== 'ENOENT') throw e }
  }
  async function replace(name, content) {
    const target = path(name)
    const tmp = target + '.' + randomUUID() + '.tmp'
    try {
      await io.writeFile(tmp, content, { flag: 'wx', mode: 0o600, flush: true })
      await io.rename(tmp, target)
    } finally { await io.unlink(tmp).catch(() => {}) }
  }
  const write = (name, value) => replace(name, JSON.stringify(value, null, 2))
  async function remove(name) {
    try { await io.unlink(path(name)) }
    catch (e) { if (e.code !== 'ENOENT') throw e }
  }
  async function clone(source, target) {
    const from = path(source), to = path(target)
    // NTFS 等支持硬链接的本地磁盘不必再写一份全量照片。
    if (io.link) {
      try { await io.link(from, to); return true }
      catch (e) {
        if (e.code === 'ENOENT') return false
        if (!['EPERM', 'ENOTSUP', 'ENOSYS', 'EXDEV', 'EINVAL', 'EACCES'].includes(e.code)) throw e
      }
    }
    let data
    try { data = await io.readFile(from) }
    catch (e) { if (e.code === 'ENOENT') return false; throw e }
    try { await io.writeFile(to, data, { flag: 'wx', mode: 0o600, flush: true }) }
    catch (e) {
      if (e.code !== 'EEXIST') await remove(target).catch(() => {})
      throw e
    }
    return true
  }
  async function clear(tx) {
    // 先移除提交标记。若突然退出，最多多留一个孤立副本，绝不先删除仍需回滚的文件。
    await remove(marker)
    if (tx.copy) await remove(hold(tx.copy))
  }
  async function undo(tx) {
    if (tx.copy) {
      // 用另一个链接完成原子回退，避免空间不足时再分配一份同样大小的照片。
      const tmp = previous + '.' + randomUUID() + '.tmp'
      if (!await clone(hold(tx.copy), tmp)) fail(400, '上次保存的保护副本缺失，请保留数据目录并核对文件')
      try { await io.rename(path(tmp), path(previous)) }
      finally { await remove(tmp).catch(() => {}) }
    } else await remove(previous)
    await clear(tx)
  }
  async function recover() {
    const tx = await read(marker)
    if (tx === undefined) return
    if (!record(tx) || !validHead(tx.after) || (tx.before !== null && !validHead(tx.before)) ||
        tx.after === tx.before || (tx.copy !== null && !validHead(tx.copy)))
      fail(400, '保存记录损坏，请先复制整个数据目录并核对文件')
    const current = await read(primary)
    const head = current?.syncHistory?.[0] ?? null
    if (!record(current) || (tx.after !== head && tx.before !== head))
      fail(400, '主文件与上次保存记录不符，请先复制整个数据目录并核对文件')
    if (head === tx.after) await clear(tx)
    else await undo(tx)
  }
  async function saveRecipes(next, before, receiptOnly = false) {
    await recover()
    const after = next.syncHistory[0]
    if (!validHead(after) || after === before.syncHistory?.[0]) fail(400, '保存版本无效')
    // 单独写入同步回执时菜谱正文完全相同，不消耗一次可回退的旧版本。
    if (receiptOnly) return write(primary, next)
    const copy = randomUUID()
    const tx = { before: before.syncHistory?.[0] ?? null, after, copy: await clone(previous, hold(copy)) ? copy : null }
    let marked = false, replaced = false
    try {
      await write(marker, tx)
      marked = true
      await write(previous, before)
      replaced = true
      await write(primary, next)
    } catch (e) {
      if (replaced) await undo(tx)
      else if (marked) await clear(tx)
      else if (tx.copy) await remove(hold(tx.copy))
      throw e
    }
    // 现在主文件已提交，清理失败不可让调用者误以为提交失败并重复写入。
    await clear(tx).catch(() => console.error('菜谱已保存，临时副本未清理。请检查目录权限。'))
  }
  return { read, write, recover, saveRecipes }
}
