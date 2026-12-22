import { defaults, designKey, normalize } from './model.js'
export const suggestions = [
  [2, 1, 42, 24, 29.7],
  [2, 2, 42, 2, 46.5],
  [1, 5, 42, 1, 60.9],
  [3, 3, 49, 3, 92.9],
  [2, 2, 35, 8, 42.3],
  [3, 1, 35, 3, 38.1],
  [3, 2, 35, 18, 59.4],
  [3, 3, 35, 3, 80],
  [3, 5, 35, 3, 120.3],
  [3, 2, 42, 6, 64.7],
  [3, 3, 42, 3, 86.5],
  [3, 2, 35, 6, 59.4],
  [3, 3, 35, 3, 80],
  [4, 3, 42, 1, 110],
  [2, 1, 42, 4, 32.2, 2, 1],
  [2, 2, 42, 2, 57, 2, 2],
  [3, 2, 35, 2, 67.7, 3, 1],
]
export function starterList() {
  const items = []
  suggestions.forEach(([x, y, h, n, g, cols = 1, rows = 1], index) => {
    const params = { ...defaults, x, y, h, cols, rows },
      key = designKey(params)
    let row = items.find((r) => r.key === key)
    if (!row) {
      row = { key, params, grams: g, base: 0, optional: 0, trial: 0, made: 0 }
      items.push(row)
    }
    if (index < 9) row.base += n
    else if (index < 14) row.optional += n
    else row.trial += n
    row.target = row.base + row.optional + row.trial
  })
  return items
}
export function restoreList(saved) {
  const items = starterList()
  for (const record of saved || []) {
    const params = normalize(record.params),
      key = designKey(params)
    let row = items.find((r) => r.key === key)
    if (!row) {
      row = { key, params, custom: true }
      items.push(row)
    }
    row.target = count(record.target)
    row.made = count(record.made)
  }
  return items
}
export function count(value) {
  return Math.max(0, Math.min(9999, Math.round(Number(value) || 0)))
}
export function remaining(item) {
  return Math.max(0, item.target - item.made)
}
export function describe(p) {
  const features =
    p.scoop && p.shelf ? 'Scoop + shelf' : p.scoop ? 'Scoop only' : p.shelf ? 'Shelf only' : 'Plain'
  return (
    features +
    (p.cols * p.rows === 1 ? '' : ` · ${p.cols} × ${p.rows} compartments`) +
    (p.split === 50 ? '' : ` · ${p.split}%`)
  )
}
// Fit a simple material proxy to the twelve open-bin reference slices.
// Thin divider walls are treated as solid PLA. Custom designs still need slicing.
export function estimate(p) {
  const sliced = suggestions.find(
    ([x, y, h, n, g, cols = 1, rows = 1]) =>
      x === p.x && y === p.y && h === p.h && cols === p.cols && rows === p.rows,
  )
  if (sliced && p.scoop && p.shelf) return sliced[4]
  const base = suggestions.find(([x, y, h, , g]) => x === p.x && y === p.y && h === p.h && g)
  const w = 42 * p.x - 0.5,
    d = 42 * p.y - 0.5
  const walls = (w + d - 3.2) * 2 * 1.6 * (p.h - 6.4)
  const grams = base ? base[4] : p.x * p.y * 5.55 + walls * 0.00121 + 3.4 * p.x + 1.8
  const removed =
    (p.shelf ? 0 : 60 * (w - 3.2)) +
    (p.scoop ? 0 : (1 - Math.PI / 4) * Math.min(14, 6 * p.y) ** 2 * (w - 3.2))
  const extra = 1.6 * (p.h - 6.4) * ((p.cols - 1) * (d - 3.2) + (p.rows - 1) * (w - 3.2 - 1.6 * (p.cols - 1)))
  return Math.round((grams + 0.00124 * (extra - removed)) * 10) / 10
}
