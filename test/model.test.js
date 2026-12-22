import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import init from 'manifold-3d'
import { unzipSync, strFromU8 } from 'fflate'
import { defaults, normalize, makeBin, dimensions, designKey, cuts } from '../src/model.js'
import { stl, threeMF } from '../src/export.js'
import { starterList, remaining, restoreList } from '../src/stock.js'
const lib = await init()
lib.setup()

function verify(solid) {
  const { positions, indices, params } = solid
  const bytes = stl(solid)
  assert.equal(bytes.byteLength, 84 + (indices.length / 3) * 50)
  const points = new Set(),
    edges = new Map(),
    min = [Infinity, Infinity, Infinity],
    max = min.map((v) => -v)
  for (let i = 0; i < positions.length; i += 3) {
    points.add(positions.slice(i, i + 3).join())
    for (let k = 0; k < 3; k++) {
      min[k] = Math.min(min[k], positions[i + k])
      max[k] = Math.max(max[k], positions[i + k])
    }
  }
  assert.equal(points.size, positions.length / 3)
  assert.equal(min[2], 0)
  assert.deepEqual(
    max.map((v, i) => v - min[i]),
    dimensions(params),
  )
  for (let t = 0; t < indices.length; t += 3) {
    for (let i = 0; i < 3; i++) {
      const a = indices[t + i],
        b = indices[t + ((i + 1) % 3)],
        key = Math.min(a, b) * positions.length + Math.max(a, b)
      const flags = edges.get(key) || 0,
        flag = a > b ? 1 : 2
      assert.equal(flags & flag, 0)
      edges.set(key, flags | flag)
    }
  }
  assert.ok([...edges.values()].every((mask) => mask === 3))
  assert.equal(points.size - edges.size + indices.length / 3, 2)
}
function stlVolume(data) {
  let total = 0
  for (let off = 96; off < data.length; off += 50) {
    const [a, b, c, d, e, f, g, h, i] = Array.from({ length: 9 }, (_, n) => data.readFloatLE(off + n * 4))
    total += a * (e * i - f * h) + b * (f * g - d * i) + c * (d * h - e * g)
  }
  return total / 6
}
test('Each previous scoop design matches the reference CAD volume within 0.05%', () => {
  const volumes = JSON.parse(readFileSync('test/fixtures/cad-volumes-mm3.json', 'utf8'))
  for (const { params: p } of starterList().filter((r) => !r.trial)) {
    const expected = volumes[`scoop-${p.x}x${p.y}-${p.h}.stl`]
    const solid = makeBin(lib, p)
    const volume = stlVolume(Buffer.from(stl(solid)))
    assert.ok(Math.abs(volume / expected - 1) < 0.0005, designKey(p))
    verify(solid)
  }
})
test('Divider trials, grid bounds and non-standard sizes all yield one closed shell', () => {
  for (const config of [
    ...starterList()
      .filter((r) => r.trial)
      .map((r) => r.params),
    { x: 1, y: 1, cols: 2, rows: 2, h: 21 },
    { x: 1, y: 1, rows: 2, split: 45, h: 21 },
    { x: 4, y: 3, h: 27, cols: 3, rows: 6 },
    { x: 9, y: 7, h: 112, cols: 10, rows: 10 },
    { x: 3, y: 2, h: 23, rows: 2, split: 75 },
    { x: 5, y: 5, cols: 6, rows: 3, h: 49 },
    { x: 1, y: 5, cols: 1, rows: 6, scoop: false },
    { x: 3, y: 1, cols: 4, shelf: false },
    { x: 5, y: 2, cols: 2, split: 85, shelf: false, scoop: false },
  ]) {
    const params = { ...defaults, ...config }
    try {
      verify(makeBin(lib, params))
    } catch (err) {
      console.log(params)
      throw err
    }
  }
})
test('One divider can move and geometry respects the requested offset', () => {
  const p = { ...defaults, cols: 2, split: 30 }
  const [[x]] = cuts(p)
  assert.ok(x < -16 && x > -17)
  const { positions: v } = makeBin(lib, p)
  for (const side of [x - 0.8, x + 0.8])
    assert.ok(v.some((n, i) => i % 3 === 0 && Math.abs(n - side) < 1e-4 && v[i + 2] === 42))
  assert.equal(normalize({ ...p, x: 1 }).split, 45)
})
test('3MF is a single mm object containing the complete preview surface', () => {
  const model = makeBin(lib, { ...defaults, cols: 2 })
  const files = unzipSync(threeMF(model))
  assert.ok(files['_rels/.rels'] && files['[Content_Types].xml'])
  const xml = strFromU8(files['3D/3dmodel.model'])
  assert.match(xml, /unit="millimeter"/)
  assert.equal(xml.match(/<vertex /g).length, model.positions.length / 3)
  assert.equal(xml.match(/<triangle /g).length, model.indices.length / 3)
  assert.equal(xml.match(/<item /g).length, 1)
})
test('Stock totals reflect the count sheet with no duplicate models and eight extra trials', () => {
  const items = starterList()
  const csv = readFileSync('test/fixtures/simple-bin-counts.csv', 'utf8').trim().split(/\r?\n/).slice(1)
  const counts = {}
  for (const line of csv) {
    const [, name, , , , qty] = line.split(',')
    counts[name] = (counts[name] || 0) + Number(qty)
  }
  for (const { params: p, target } of items.filter((r) => !r.trial)) {
    assert.equal(target, counts['scoop-' + p.x + 'x' + p.y + '-' + p.h])
  }
  assert.equal(new Set(items.map((r) => r.key)).size, items.length)
  assert.equal(
    items.reduce((s, r) => s + r.base, 0),
    65,
  )
  assert.equal(
    items.reduce((s, r) => s + r.optional, 0),
    19,
  )
  assert.equal(
    items.reduce((s, r) => s + r.trial, 0),
    8,
  )
  items[0].made = 10
  const list = restoreList(items)
  assert.equal(
    list.reduce((n, r) => n + remaining(r), 0),
    82,
  )
})
