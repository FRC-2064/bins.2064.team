import { cuts, dimensions } from './model.js'
const PI = Math.PI
export const views = {
  Iso: [0.54, 0.68],
  Top: [0, PI / 2],
  Front: [0, 0],
  Side: [PI / 2, 0],
  Base: [0, -PI / 2],
}
export const palette = {
  Orange: [255, 114, 36],
  Blue: [76, 159, 251],
  Green: [75, 199, 142],
  Stone: [220, 216, 209],
  Graphite: [104, 110, 121],
}

// Orthographic projection in millimetres. The preview uses the export mesh directly.
// A depth buffer also works on lab devices with hardware acceleration disabled.
export function draw(
  canvas,
  solid,
  { angle, lift, zoom = 1, color = 'Orange', measure = true, fast = false, mini = false },
) {
  const [w, d, h] = dimensions(solid.params),
    [cutsX, cutsY] = cuts(solid.params)
  const cw = canvas.clientWidth,
    ch = canvas.clientHeight
  if (!cw || !ch) return
  const ratio = mini ? 2 : fast ? 0.84 : Math.min(2, Math.max(1.6, window.devicePixelRatio))
  const W = (canvas.width = Math.round(cw * ratio)),
    H = (canvas.height = Math.round(ch * ratio))
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  const styles = getComputedStyle(canvas)
  const role = (name) => styles.getPropertyValue('--color-' + name).trim()
  const a = Math.cos(angle),
    b = Math.sin(angle),
    c = Math.cos(lift),
    s = Math.sin(lift)
  const span = Math.abs(a) * w + Math.abs(b) * d
  const rise = Math.abs(s) * (Math.abs(b) * w + Math.abs(a) * d) + c * h
  const base = Math.min(
    (W - (mini ? 2 : Math.min(W * 0.42, 136 * ratio))) / span,
    (H - (mini ? 2 : Math.min(H * 0.48, 186 * ratio))) / rise,
  )
  const scale = base * zoom,
    midX = W * 0.5,
    midY = H * 0.49
  const project = (x, y, z) => [
    midX + scale * (a * x + b * y),
    midY + scale * (s * (b * x - a * y) - c * (z - h / 2)),
    (b * x - a * y) * c + s * z,
  ]
  const coords = (x, y, z = 0) => project(x, y, z).slice(0, 2)
  if (!mini && Math.abs(s) > 0.035) {
    const extent = (W + H) / scale / Math.abs(s)
    const step = 10.5 * 2 ** Math.max(-2, Math.floor(Math.log2((32 * ratio) / (10.5 * scale))))
    ctx.lineWidth = ratio * 0.85
    ctx.strokeStyle = role('outline')
    for (let j = -Math.ceil(extent / step); j <= Math.ceil(extent / step); j++) {
      ctx.globalAlpha = (j % 4 === 0 ? 0.29 : 0.15) * Math.min(Math.abs(s) * 3, 1)
      ctx.beginPath()
      ctx.moveTo(...coords(j * step, -extent))
      ctx.lineTo(...coords(j * step, extent))
      ctx.moveTo(...coords(-extent, j * step))
      ctx.lineTo(...coords(extent, j * step))
      ctx.stroke()
    }
    ctx.globalAlpha = 1
    if (s > 0) {
      ctx.save()
      ctx.fillStyle = role('scrim')
      ctx.globalAlpha = document.documentElement.dataset.theme === 'dark' ? 0.77 : 0.21
      ctx.filter = 'blur(' + Math.min(35 * ratio, scale * 4) + 'px)'
      ctx.beginPath()
      for (const [i, j] of [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
      ])
        ctx.lineTo(...coords((i * w) / 2 + 2, (j * d) / 2 + 1))
      ctx.closePath()
      ctx.fill()
      ctx.restore()
    }
  }
  const rgba = palette[color]
  const pixel = ctx.getImageData(0, 0, W, H),
    data = pixel.data
  const depth = new Float32Array(W * H).fill(-Infinity)
  const { positions: pos, indices } = solid
  const pts = new Float64Array(pos.length)
  for (let j = 0; j < pos.length; j += 3) pts.set(project(pos[j], pos[j + 1], pos[j + 2]), j)
  const xWalls = [-w / 2 + 0.8, ...cutsX, w / 2 - 0.8],
    yWalls = [-d / 2 + 0.8, ...cutsY, d / 2 - 0.8]
  function distance(x, edges) {
    let nearest = 1e4
    for (let j = 0; j < edges.length; j++) nearest = Math.min(nearest, Math.abs(x - edges[j]))
    return nearest
  }
  for (let t = 0; t < indices.length; t += 3) {
    const i = indices[t] * 3,
      j = indices[t + 1] * 3,
      k = indices[t + 2] * 3
    const x = pts[i],
      y = pts[i + 1],
      u = pts[j] - x,
      v = pts[j + 1] - y,
      m = pts[k] - x,
      n = pts[k + 1] - y
    const det = u * n - v * m
    if (det >= -1e-7) continue
    const x0 = Math.max(0, Math.ceil(x + Math.min(0, u, m))),
      x1 = Math.min(W - 1, Math.floor(x + Math.max(0, u, m)))
    const y0 = Math.max(0, Math.ceil(y + Math.min(0, v, n))),
      y1 = Math.min(H - 1, Math.floor(y + Math.max(0, v, n)))
    const ax = pos[j] - pos[i],
      ay = pos[j + 1] - pos[i + 1],
      az = pos[j + 2] - pos[i + 2]
    const bx = pos[k] - pos[i],
      by = pos[k + 1] - pos[i + 1],
      bz = pos[k + 2] - pos[i + 2]
    let nx = ay * bz - az * by,
      ny = az * bx - ax * bz,
      nz = ax * by - ay * bx
    const len = Math.hypot(nx, ny, nz)
    nx /= len
    ny /= len
    nz /= len
    const light = 0.88 - 0.21 * nx - 0.095 * ny + 0.235 * nz
    const glint = 0.15 * Math.pow(Math.max(0, -0.48 * nx - 0.78 * ny + 0.4 * nz), 12)
    for (let Y = y0; Y <= y1; Y++) {
      for (let X = x0; X <= x1; X++) {
        const f = ((X - x) * n - (Y - y) * m) / det,
          g = ((Y - y) * u - (X - x) * v) / det
        if (f < -0.000002 || g < -0.000002 || f + g > 1.000002) continue
        const index = Y * W + X,
          z = pts[i + 2] + (pts[j + 2] - pts[i + 2]) * f + (pts[k + 2] - pts[i + 2]) * g
        if (z < depth[index]) continue
        depth[index] = z
        const px = pos[i] + ax * f + bx * g,
          py = pos[i + 1] + ay * f + by * g,
          pz = pos[i + 2] + az * f + bz * g
        let brightness = light + glint,
          shine = 0
        const interior =
          Math.abs(px) < w * 0.5 - 1.45 && Math.abs(py) < d * 0.5 - 1.45 && pz > 6.2 && pz < h - 0.001
        if (interior) {
          const dx = distance(px, xWalls),
            dy = distance(py, yWalls)
          const floor = Math.max(0, pz - 6.4)
          let ao = Math.abs(nx) > 0.98 ? dy : Math.abs(ny) > 0.98 ? dx : Math.min(dx, dy)
          if (nz < 0.85) ao = Math.min(ao, floor)
          brightness *= 0.61 + 0.37 * (pz / h) + 0.08 * (Math.min(ao, 12) / 12) - 0.18 / (1 + ao * 0.25)
          if (solid.params.shelf && py > d / 2 - 14 && pz < h - 1) brightness *= 0.82
        }
        if (nz > 0.99 && pz > h - 0.1) {
          brightness = 1.15
          shine = 36
        }
        if (pz < 4.76) brightness *= 0.78
        else if (pz > 4.76 && pz < 6.4) brightness *= 0.92
        if (!fast && !mini) {
          brightness +=
            0.018 * Math.sin((2 * PI * pz) / 0.24) * (1 - Math.abs(nz)) +
            0.019 * (((X * 109 + Y * 223 + (X ^ Y) * 37) % 199) / 199 - 0.5)
        }
        brightness += 0.042 * (0.5 - px / w)
        const t = index * 4
        data[t] = rgba[0] * brightness + shine
        data[t + 1] = rgba[1] * brightness + shine
        data[t + 2] = rgba[2] * brightness + shine
        data[t + 3] = 255
      }
    }
  }
  ctx.putImageData(pixel, 0, 0)
  if (!mini && measure) {
    ctx.scale(ratio, ratio)
    function marker(from, to, mm) {
      const [x, y] = coords(...from).map((v) => v / ratio),
        [xx, yy] = coords(...to).map((v) => v / ratio)
      const vx = xx - x,
        vy = yy - y,
        length = Math.hypot(vx, vy)
      if (length < 40) return
      let ux = vy / length,
        uy = -vx / length
      if ((x + xx - cw) * ux + (y + yy - ch) * uy < 0) {
        ux = -ux
        uy = -uy
      }
      const pad = cw < 500 ? 19 : 25,
        tx = (x + xx) / 2 + ux * pad,
        ty = (y + yy) / 2 + uy * pad
      if (tx < 30 || tx > cw - 30 || ty < 45 || ty > ch - 47) return
      ctx.lineWidth = 1
      ctx.strokeStyle = role('on-surface-variant')
      ctx.beginPath()
      for (const [e, f] of [
        [x, y],
        [xx, yy],
      ]) {
        ctx.moveTo(e + ux * 5, f + uy * 5)
        ctx.lineTo(e + ux * (pad + 6), f + uy * (pad + 6))
      }
      ctx.moveTo(x + ux * pad, y + uy * pad)
      ctx.lineTo(xx + ux * pad, yy + uy * pad)
      ctx.stroke()
      ctx.fillStyle = role('on-surface-variant')
      for (const [e, f] of [
        [x, y],
        [xx, yy],
      ]) {
        ctx.beginPath()
        ctx.arc(e + ux * pad, f + uy * pad, 2.2, 0, 2 * PI)
        ctx.fill()
      }
      ctx.font = '500 12px "Google Sans Flex", sans-serif'
      const label = mm + ' mm',
        width = ctx.measureText(label).width + 16
      ctx.beginPath()
      ctx.roundRect(tx - width / 2, ty - 11, width, 22, 5)
      ctx.fillStyle = role('surface-container')
      ctx.fill()
      ctx.strokeStyle = role('outline-variant')
      ctx.stroke()
      ctx.fillStyle = role('on-surface')
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText(label, tx, ty + 0.5)
    }
    const sx = ((b < 0 ? -1 : 1) * w) / 2,
      sy = ((a < 0 ? 1 : -1) * d) / 2,
      low = s < 0 ? h : 0
    if (Math.abs(a) > 0.035) marker([-sx, sy, low], [sx, sy, low], w)
    if (Math.abs(b) > 0.035 || c < 0.001) marker([sx, sy, low], [sx, -sy, low], d)
    if (c > 0.04) {
      const edge = Math.abs(a) > 0.035 ? [-sx, sy] : [sx, -sy]
      marker([...edge, 0], [...edge, h], h)
    }
  }
}
