// Millimetres, +Y faces the rear shelf. Dimensions follow cad/parts.py.
export const PITCH = 42,
  WALL = 1.6,
  DECK = 6.4
export const defaults = { x: 2, y: 1, h: 42, cols: 1, rows: 1, split: 50, scoop: true, shelf: true }
export const dimensions = ({ x, y, h }) => [x * PITCH - 0.5, y * PITCH - 0.5, h]
export const designKey = (p) =>
  [p.x + 'x' + p.y, p.h, p.cols + 'x' + p.rows, p.split, +p.scoop, +p.shelf].join('-')
export const filename = (p) =>
  '2064-' +
  (p.scoop ? 'scoop' : 'bin') +
  '-' +
  p.x +
  'x' +
  p.y +
  '-' +
  p.h +
  'mm' +
  (p.shelf ? '-label' : '') +
  (p.cols * p.rows > 1
    ? '-' + p.cols + 'x' + p.rows + '-cells' + (p.split === 50 ? '' : '-' + p.split + 'pct')
    : '')
export function normalize(p) {
  const int = (v, lo, hi) => (Number.isFinite(+v) ? Math.max(lo, Math.min(hi, Math.round(+v))) : lo)
  const x = int(p.x, 1, 9),
    y = int(p.y, 1, 7),
    h = int(p.h, 21, 112)
  const cols = int(p.cols, 1, Math.min(10, x * 2)),
    rows = int(p.rows, 1, Math.min(10, y * 2))
  const axis = cols === 2 ? x : y,
    min = axis === 1 ? 45 : axis === 2 ? 25 : 15
  const split = cols * rows === 2 ? int(p.split, min, 100 - min) : 50
  return { x, y, h, cols, rows, split, scoop: !!p.scoop, shelf: !!p.shelf }
}

// CCW outline with matching samples at every height of the Gridfinity foot.
function ring(w, d, r) {
  const points = []
  for (let c = 0; c < 4; c++) {
    const cx = (w / 2 - r) * [1, -1, -1, 1][c],
      cy = (d / 2 - r) * [1, 1, -1, -1][c]
    for (let j = 0; j <= 12; j++) {
      const a = ((c + j / 12) * Math.PI) / 2
      points.push([cx + r * Math.cos(a), cy + r * Math.sin(a)])
    }
  }
  return points
}
function foot({ Manifold, Mesh }) {
  const vs = [],
    ts = []
  let n
  for (const [z, r] of [
    [0, 0.8],
    [0.8, 1.6],
    [2.6, 1.6],
    [4.75, 3.75],
  ]) {
    const pts = ring(34 + r * 2, 34 + r * 2, r)
    n = pts.length
    for (const [x, y] of pts) vs.push(x, y, z)
  }
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n
    if (i > 0 && j > 0) ts.push(0, j, i, 3 * n, 3 * n + i, 3 * n + j)
    for (let k = 0; k < 3; k++) {
      const a = k * n + i,
        b = k * n + j
      ts.push(a, b, b + n, a, b + n, a + n)
    }
  }
  return new Manifold(
    new Mesh({ numProp: 3, vertProperties: new Float32Array(vs), triVerts: new Uint32Array(ts) }),
  )
}
const footCache = new WeakMap()
function getFoot(lib) {
  let cached = footCache.get(lib)
  if (!cached) {
    cached = foot(lib)
    footCache.set(lib, cached)
  }
  return cached
}
export function cuts(p) {
  const [w, d] = dimensions(p)
  function offsets(count, length) {
    return Array.from(
      { length: count - 1 },
      (_, i) => ((p.rows * p.cols === 2 ? p.split / 100 : (i + 1) / count) - 0.5) * (length - WALL),
    )
  }
  return [offsets(p.cols, w), offsets(p.rows, d)]
}
export function makeBin(lib, params) {
  const p = normalize(params),
    [w, d, h] = dimensions(p)
  const { Manifold: M } = lib
  // Manifold owns WASM memory. Release intermediate solids after taking a mesh copy.
  const used = []
  function keep(item) {
    used.push(item)
    return item
  }
  try {
    const pad = getFoot(lib),
      shell = keep(keep(M.extrude([ring(w, d, 3.75)], h - 4.75)).translate(0, 0, 4.75))
    const pads = []
    for (let j = 0; j < p.y; j++)
      for (let i = 0; i < p.x; i++)
        pads.push(keep(pad.translate((i - (p.x - 1) / 2) * 42, (j - (p.y - 1) / 2) * 42, 0)))
    const padSet = pads.length > 1 ? keep(M.compose(pads)) : pads[0]
    const body = keep(M.union(shell, padSet))
    const limit = d / 2 - WALL
    const r = p.scoop ? Math.min(14, p.y * 6) : 0
    const path = [[-limit, h + 1]]
    if (r)
      for (let i = 0; i <= 28; i++) {
        let a = ((Math.PI / 2) * i) / 28
        path.push([-limit + r * (1 - Math.cos(a)), DECK + r * (1 - Math.sin(a))])
      }
    else path.push([-limit, DECK])
    path.push([limit, DECK])
    if (p.shelf) path.push([limit, h - 11], [limit - 10, h - 1], [limit - 10, h + 1])
    else path.push([limit, h + 1])
    // Convert the extruded YZ cavity profile to the model's XYZ coordinates.
    const prof = keep(
      keep(M.extrude([path], w)).transform([0, 1, 0, 0, 0, 0, 1, 0, 1, 0, 0, 0, -w / 2, 0, 0, 1]),
    )
    const cavity = keep(
      prof.intersect(keep(M.extrude([ring(w - 2 * WALL, d - 2 * WALL, 3.75 - WALL)], h + 1))),
    )
    const [xs, ys] = cuts(p)
    const xWalls = xs.map((x) => keep(keep(M.cube([WALL, d, 2 * h + 4], true)).translate(x, 0, 0)))
    const yWalls = ys.map((y) => keep(keep(M.cube([w, WALL, 2 * h + 4], true)).translate(0, y, 0)))
    let wallSolid = null
    if (xWalls.length && yWalls.length) {
      const xg = xWalls.length > 1 ? keep(M.compose(xWalls)) : xWalls[0]
      const yg = yWalls.length > 1 ? keep(M.compose(yWalls)) : yWalls[0]
      wallSolid = keep(M.union(xg, yg))
    } else if (xWalls.length) {
      wallSolid = xWalls.length > 1 ? keep(M.compose(xWalls)) : xWalls[0]
    } else if (yWalls.length) {
      wallSolid = yWalls.length > 1 ? keep(M.compose(yWalls)) : yWalls[0]
    }
    const voids = wallSolid ? keep(cavity.subtract(wallSolid)) : cavity
    // Remove Boolean seam IDs before merging sub-micron slivers at the pad shoulders.
    const solid = keep(keep(keep(body.subtract(voids)).asOriginal()).simplify(0.001))
    if (solid.status() !== 'NoError' || solid.isEmpty() || solid.genus() !== 0) throw Error('Invalid solid')
    const data = solid.getMesh()
    return { positions: data.vertProperties, indices: data.triVerts, volume: solid.volume(), params: p }
  } finally {
    while (used.length) used.pop().delete()
  }
}
