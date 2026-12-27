// A phone sends its merged public view. Never store that view as the full
// catalog: the server owns all data not present in the public projection.
import { isDeepStrictEqual as same } from 'node:util'
import { fail, loadCatalog, record } from './catalog.mjs'

const synthetic = id => typeof id === 'string' && /^orig_\d+_\d+$/.test(id)
const restricted = () => fail(403, '手机只能调整菜品分类、添加或删除步骤批注。请先同步最新菜谱。')

// The merge engine may assign synthetic IDs when two devices touch an
// anonymous legacy row. Preserve the original identity and relative order.
function sameRow(before, next) {
  if (!before.rowId && synthetic(next.rowId)) {
    const { rowId, ...fields } = next
    return same(before, fields)
  }
  return same(before, next)
}
function stepChanges(previous, next) {
  if (same(previous, next)) return previous
  const { notes: oldNotes, note: oldNote, ...original } = previous
  const { notes, note, ...instruction } = next
  if (!sameRow(original, instruction) || (note !== oldNote && note !== '')) restricted()
  let cursor = 0
  const accepted = notes.map(item => {
    const index = oldNotes.findIndex((n, i) => i >= cursor && sameRow(n, item))
    if (index !== -1) {
      cursor = index + 1
      return oldNotes[index]
    }
    if (!item.rowId || synthetic(item.rowId) || oldNotes.some(n => n.rowId === item.rowId) ||
        item.tipId !== undefined || (item.source !== undefined && item.source !== 'personal')) restricted()
    return item
  })
  return { ...previous, note, notes: accepted }
}

// The canonical public input excludes promptSettings, private overlays, trash
// and envelope fields. A change to the order or identity of any dish or step
// fails the entire request, even if another row in that request was valid.
export function applyMobileChanges(current, input, publicRecipes) {
  if (!record(input) || !Array.isArray(input.recipes) || input.recipes.length !== current.recipes.length) restricted()
  const { recipes, ...header } = input
  const { schema, libraryId, categories, tips } = current
  if (!same(header, { schema, libraryId, categories, tips, trash: [] })) restricted()
  const parsed = loadCatalog(input)
  if (!same(parsed.recipes, recipes)) restricted()
  const now = new Date().toISOString()
  const merged = current.recipes.map((old, i) => {
    const expected = publicRecipes[i], received = recipes[i]
    if (same(received, expected)) return old
    const { categoryIds, category, steps, version, updatedAt } = received
    if (!same(received, { ...expected, categoryIds, category, steps, version, updatedAt }) ||
        old.steps.length !== steps.length) restricted()
    const result = { ...old, categoryIds, category,
      steps: old.steps.map((step, j) => stepChanges(step, steps[j])) }
    if (same(result, old)) return old
    if (old.version >= Number.MAX_SAFE_INTEGER) fail(400, '菜谱版本超出可用范围')
    return { ...result, version: old.version + 1, updatedAt: now }
  })
  return { ...current, recipes: merged }
}
