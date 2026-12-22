import { cuts, dimensions } from './model.js'

const PI = Math.PI
const TAN_HALF_FOV = Math.tan((13 * PI) / 180) // ~26 deg studio telephoto lens
const CREASE_COS = Math.cos((38 * PI) / 180) // smooth curves/scoops, crisp 45/90 deg bevels

export const views = {
  Iso: [0.56, 0.58],
  Top: [0, PI / 2],
  Front: [0, 0],
  Side: [PI / 2, 0],
  Base: [0, -PI / 2],
}
export const orthoViews = new Set(['Top', 'Front', 'Side', 'Base'])
export const palette = {
  Orange: [255, 114, 36],
  Blue: [76, 159, 251],
  Green: [75, 199, 142],
  Stone: [220, 216, 209],
  Graphite: [104, 110, 121],
}

function parseColor(str, fallback = [0.5, 0.5, 0.5]) {
  const s = (str || '').trim()
  if (s[0] === '#') {
    const hex = s.slice(1)
    if (hex.length === 3)
      return [parseInt(hex[0] + hex[0], 16) / 255, parseInt(hex[1] + hex[1], 16) / 255, parseInt(hex[2] + hex[2], 16) / 255]
    if (hex.length >= 6)
      return [parseInt(hex.slice(0, 2), 16) / 255, parseInt(hex.slice(2, 4), 16) / 255, parseInt(hex.slice(4, 6), 16) / 255]
  }
  const m = /rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/i.exec(s)
  if (m) return [+m[1] / 255, +m[2] / 255, +m[3] / 255]
  return fallback
}

// Compute camera basis + exact blended ortho/perspective projection parameters.
// Using a fixed 3D framing diameter in Iso/Orbit eliminates scale pumping while orbiting.
function computeCamera(cw, ch, w, d, h, { angle, lift, zoom = 1, persp = 1, mini = false }) {
  const a = Math.cos(angle),
    b = Math.sin(angle),
    c = Math.cos(lift),
    s = Math.sin(lift)
  const R = [a, b, 0]
  const U = [-s * b, s * a, c]
  const F = [c * b, -c * a, s]

  const padX = mini ? 4 : Math.min(cw * 0.24, 136)
  const padY = mini ? 4 : Math.min(ch * 0.34, 178)
  const availW = Math.max(32, cw - padX)
  const availH = Math.max(32, ch - padY)

  const span = Math.max(1e-3, Math.abs(a) * w + Math.abs(b) * d)
  const rise = Math.max(1e-3, Math.abs(s) * (Math.abs(b) * w + Math.abs(a) * d) + c * h)
  const orthoScale = Math.min(availW / span, availH / rise)

  const dia = Math.hypot(w, d, h)
  const horiz = Math.hypot(w, d)
  const orbitScale = mini
    ? orthoScale
    : Math.min(availW / (horiz * 0.96), availH / (dia * 0.88))

  const p = mini ? 0.85 : Math.max(0, Math.min(1, persp))
  const baseScale = mini ? orthoScale : orthoScale + (orbitScale - orthoScale) * p
  const scale = baseScale * zoom

  const halfW = (cw * 0.5) / scale
  const halfH = (ch * 0.5) / scale
  // Keep camera distance fixed across zoom so zooming behaves like a crisp lens without near-plane clipping.
  const D = Math.max((Math.hypot(cw, ch) * 0.28) / baseScale / TAN_HALF_FOV, dia * 2.2)
  const k = p / D
  const uNear = -0.82 * D
  const uFar = 3.5 * D
  const depthA = (2 + k * (uFar + uNear)) / (uFar - uNear)
  const depthB = 1 + k * uFar - depthA * uFar
  const yShift = mini ? 0 : 0.02

  return {
    a,
    b,
    c,
    s,
    R,
    U,
    F,
    centerZ: h * 0.5,
    invHalfW: 1 / halfW,
    invHalfH: 1 / halfH,
    k,
    yShift,
    depthA,
    depthB,
    scale,
    cw,
    ch,
    project(x, y, z) {
      const dx = x,
        dy = y,
        dz = z - h * 0.5
      const vx = dx * R[0] + dy * R[1]
      const vy = dx * U[0] + dy * U[1] + dz * U[2]
      const vz = dx * F[0] + dy * F[1] + dz * F[2]
      const u = -vz
      const wClip = 1 + k * u
      const ndcX = (vx / halfW) / wClip
      const ndcY = (vy / halfH) / wClip + yShift
      return [(ndcX * 0.5 + 0.5) * cw, (0.5 - ndcY * 0.5) * ch, vz]
    },
  }
}

// Expand indexed mesh into interleaved [x,y,z, nx,ny,nz] with crease-angle vertex normals:
// curved fillets and the front scoop shade smoothly while 45°/90° edges remain razor sharp.
function buildGeometry(solid) {
  const { positions: pos, indices: idx } = solid
  const numVerts = pos.length / 3
  const numTris = idx.length / 3
  const fn = new Float32Array(numTris * 3)
  const fa = new Float32Array(numTris)

  // Linked list of incident corners per vertex (zero object allocations)
  const head = new Int32Array(numVerts).fill(-1)
  const next = new Int32Array(idx.length)

  for (let t = 0; t < numTris; t++) {
    const t3 = t * 3
    const ia = idx[t3],
      ib = idx[t3 + 1],
      ic = idx[t3 + 2]
    next[t3] = head[ia]
    head[ia] = t3
    next[t3 + 1] = head[ib]
    head[ib] = t3 + 1
    next[t3 + 2] = head[ic]
    head[ic] = t3 + 2

    const a3 = ia * 3,
      b3 = ib * 3,
      c3 = ic * 3
    const ax = pos[b3] - pos[a3],
      ay = pos[b3 + 1] - pos[a3 + 1],
      az = pos[b3 + 2] - pos[a3 + 2]
    const bx = pos[c3] - pos[a3],
      by = pos[c3 + 1] - pos[a3 + 1],
      bz = pos[c3 + 2] - pos[a3 + 2]
    const nx = ay * bz - az * by,
      ny = az * bx - ax * bz,
      nz = ax * by - ay * bx
    const area2 = Math.hypot(nx, ny, nz)
    fa[t] = area2
    if (area2 > 1e-10) {
      fn[t3] = nx / area2
      fn[t3 + 1] = ny / area2
      fn[t3 + 2] = nz / area2
    }
  }

  const out = new Float32Array(numTris * 18)
  let ptr = 0
  for (let t = 0; t < numTris; t++) {
    const t3 = t * 3
    const fnx = fn[t3],
      fny = fn[t3 + 1],
      fnz = fn[t3 + 2]
    for (let k = 0; k < 3; k++) {
      const v = idx[t3 + k]
      const v3 = v * 3
      let sx = 0,
        sy = 0,
        sz = 0
      for (let edge = head[v]; edge !== -1; edge = next[edge]) {
        const ot = (edge / 3) | 0
        const o3 = ot * 3
        const dot = fnx * fn[o3] + fny * fn[o3 + 1] + fnz * fn[o3 + 2]
        if (dot >= CREASE_COS) {
          // Area-squared weighting (CAD weighted normals): flat floors/walls stay dead flat
          // while adjacent curved fillets and scoops blend smoothly with zero diagonal seams.
          const wt = fa[ot] * fa[ot]
          sx += fn[o3] * wt
          sy += fn[o3 + 1] * wt
          sz += fn[o3 + 2] * wt
        }
      }
      const len = Math.hypot(sx, sy, sz)
      out[ptr++] = pos[v3]
      out[ptr++] = pos[v3 + 1]
      out[ptr++] = pos[v3 + 2]
      if (len > 1e-10) {
        out[ptr++] = sx / len
        out[ptr++] = sy / len
        out[ptr++] = sz / len
      } else {
        out[ptr++] = fnx
        out[ptr++] = fny
        out[ptr++] = fnz
      }
    }
  }
  return { data: out, vertexCount: numTris * 3 }
}

const BIN_VS_2 = `#version 300 es
precision highp float;
in vec3 aPos;
in vec3 aNor;
uniform vec3 uR, uU, uF;
uniform float uCenterZ;
uniform vec4 uProj;
uniform vec2 uDepth;
out vec3 vPos;
out vec3 vNor;
out vec3 vViewNor;
void main() {
  vec3 d = aPos - vec3(0.0, 0.0, uCenterZ);
  float vx = dot(d, uR);
  float vy = dot(d, uU);
  float vz = dot(d, uF);
  float u = -vz;
  float wClip = 1.0 + uProj.z * u;
  gl_Position = vec4(vx * uProj.x, vy * uProj.y + uProj.w * wClip, uDepth.x * u + uDepth.y, wClip);
  vPos = aPos;
  vNor = aNor;
  vViewNor = vec3(dot(aNor, uR), dot(aNor, uU), dot(aNor, uF));
}
`

const BIN_FS_2 = `#version 300 es
precision highp float;
in vec3 vPos;
in vec3 vNor;
in vec3 vViewNor;
uniform vec3 uColor;
uniform vec3 uDim;
uniform float uShelf;
uniform float uLiftSin;
uniform float uMini;
uniform float uXWall[11];
uniform float uYWall[11];
uniform int uNX;
uniform int uNY;
out vec4 fragColor;

void main() {
  vec3 n = normalize(vNor);
  vec3 vn = normalize(vViewNor);

  // Camera-relative 3-point studio lighting so every orbit angle stays crisp and sculpted
  vec3 lKey = normalize(vec3(-0.42, 0.62, 0.66));
  vec3 lFill = normalize(vec3(0.68, -0.22, 0.55));
  float diff1 = max(dot(vn, lKey), 0.0);
  float diff2 = max(dot(vn, lFill), 0.0);
  float hemi = 0.5 + 0.5 * n.z;

  float light = 0.50 + 0.49 * diff1 + 0.17 * diff2 + 0.09 * hemi;
  vec3 hKey = normalize(lKey + vec3(0.0, 0.0, 1.0));
  float nh = max(dot(vn, hKey), 0.0);
  float nh2 = nh * nh;
  float nh4 = nh2 * nh2;
  float nh16 = nh4 * nh4;
  float spec = 0.14 * nh16 * nh4;
  float invV = 1.0 - max(vn.z, 0.0);
  float rim = 0.055 * invV * invV;

  bool interior =
    abs(vPos.x) < uDim.x * 0.5 - 1.45 &&
    abs(vPos.y) < uDim.y * 0.5 - 1.45 &&
    vPos.z > 6.2 &&
    vPos.z < uDim.z - 0.01;

  if (interior) {
    float dx = 1e4;
    for (int i = 0; i < uNX; i++) {
      dx = min(dx, abs(vPos.x - uXWall[i]));
    }
    float dy = 1e4;
    for (int i = 0; i < uNY; i++) {
      dy = min(dy, abs(vPos.y - uYWall[i]));
    }
    float floorD = max(0.0, vPos.z - 6.4);
    float ao = abs(n.x) > 0.92 ? dy : (abs(n.y) > 0.92 ? dx : min(dx, dy));
    if (n.z < 0.85) ao = min(ao, floorD);
    light *= 0.62 + 0.36 * (vPos.z / uDim.z) + 0.075 * min(ao / 12.0, 1.0) - 0.17 / (1.0 + ao * 0.28);
    if (uShelf > 0.5 && vPos.y > uDim.y * 0.5 - 14.0 && vPos.z < uDim.z - 1.0) {
      light *= 0.84;
    }
  }

  float shine = 0.0;
  if (n.z > 0.98 && vPos.z > uDim.z - 0.12) {
    light = max(light, 1.12);
    shine = 0.12;
  }

  // Distinct Gridfinity foot step when viewed from above, clean lighting when inspecting base
  if (vPos.z < 4.76 && n.z > -0.7) {
    light *= mix(0.92, 0.82, clamp(uLiftSin, 0.0, 1.0));
  } else if (vPos.z >= 4.76 && vPos.z < 6.32 && n.z > -0.7) {
    light *= mix(0.96, 0.92, clamp(uLiftSin, 0.0, 1.0));
  }

  // Distance-antialiased subtle 0.24mm PLA layer texture (auto-fades when zoomed out)
  if (uMini < 0.5) {
    float fw = fwidth(vPos.z);
    float layerFade = 1.0 - smoothstep(0.08, 0.22, fw);
    light += 0.013 * layerFade * sin(6.2831853 * vPos.z / 0.24) * (1.0 - abs(n.z));
  }

  vec3 col = uColor * (light + rim) + vec3(spec + shine);
  fragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
`

const FLOOR_VS_2 = `#version 300 es
precision highp float;
in vec2 aQuad;
uniform vec3 uR, uU, uF;
uniform float uCenterZ;
uniform vec4 uProj;
uniform vec2 uDepth;
uniform float uFloorR;
out vec2 vXY;
void main() {
  vec2 xy = aQuad * uFloorR;
  vec3 pos = vec3(xy, -0.02);
  vec3 d = pos - vec3(0.0, 0.0, uCenterZ);
  float vx = dot(d, uR);
  float vy = dot(d, uU);
  float vz = dot(d, uF);
  float u = -vz;
  float wClip = 1.0 + uProj.z * u;
  gl_Position = vec4(vx * uProj.x, vy * uProj.y + uProj.w * wClip, uDepth.x * u + uDepth.y, wClip);
  vXY = xy;
}
`

const FLOOR_FS_2 = `#version 300 es
precision highp float;
in vec2 vXY;
uniform vec3 uDim;
uniform vec2 uGridOff;
uniform vec3 uGridColor;
uniform vec3 uShadowColor;
uniform float uShadowAlpha;
uniform float uLiftSin;
out vec4 fragColor;

float gridMask(vec2 coord, float stepMm, float widthPx) {
  vec2 fw = max(fwidth(coord / stepMm), vec2(1e-5));
  vec2 g = abs(fract(coord / stepMm - 0.5) - 0.5) / fw;
  float line = 1.0 - smoothstep(widthPx * 0.5, widthPx * 0.5 + 1.0, min(g.x, g.y));
  // Fade lines cleanly before they alias into a solid smear
  float antiMoire = 1.0 - smoothstep(0.22, 0.48, max(fw.x, fw.y));
  return line * antiMoire;
}

void main() {
  float elevFade = smoothstep(0.02, 0.22, uLiftSin);
  if (elevFade <= 0.001) discard;

  // Radial vignette so the grid acts as a clean studio build-plate, never filling the sky
  float refR = max(max(uDim.x, uDim.y) * 0.65, 58.0);
  float radial = 1.0 - smoothstep(0.95, 2.55, length(vXY) / refR);

  vec2 gc = vXY + uGridOff;
  float major = gridMask(gc, 42.0, 1.15);
  float minor = gridMask(gc, 10.5, 0.85);
  float gridA = max(major * 0.38, minor * 0.17) * radial * elevFade;

  // Analytic rounded-rectangle contact + ambient drop shadow on z = 0
  vec2 halfExt = uDim.xy * 0.5 - 3.75;
  vec2 q = abs(vXY) - max(halfExt, vec2(0.0));
  float sd = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - 3.75;
  float shadowA = 0.0;
  if (sd < 64.0) {
    float contact = exp(-max(sd, 0.0) * 0.34) * 0.62;
    float ambient = exp(-max(sd, 0.0) * 0.068) * 0.36;
    shadowA = clamp((contact + ambient) * uShadowAlpha * smoothstep(0.0, 0.18, uLiftSin), 0.0, 0.85);
  }

  // Composite shadow over grid cleanly
  float outA = shadowA + gridA * (1.0 - shadowA);
  if (outA <= 0.002) discard;
  vec3 outCol = (uShadowColor * shadowA + uGridColor * gridA * (1.0 - shadowA)) / outA;
  fragColor = vec4(outCol, outA);
}
`

function toGL1VS(src) {
  return src
    .replace('#version 300 es\n', '')
    .replace(/\bin\b/g, 'attribute')
    .replace(/\bout\b/g, 'varying')
}
function toGL1FS(src, hasDeriv) {
  let out = src
    .replace('#version 300 es\n', hasDeriv ? '#extension GL_OES_standard_derivatives : enable\n' : '')
    .replace(/\bin\b/g, 'varying')
    .replace(/out vec4 fragColor;\n?/, '')
    .replaceAll('fragColor', 'gl_FragColor')
    .replace(
      'for (int i = 0; i < uNX; i++) {\n      dx = min(dx, abs(vPos.x - uXWall[i]));\n    }',
      'for (int i = 0; i < 11; i++) {\n      if (i < uNX) dx = min(dx, abs(vPos.x - uXWall[i]));\n    }',
    )
    .replace(
      'for (int i = 0; i < uNY; i++) {\n      dy = min(dy, abs(vPos.y - uYWall[i]));\n    }',
      'for (int i = 0; i < 11; i++) {\n      if (i < uNY) dy = min(dy, abs(vPos.y - uYWall[i]));\n    }',
    )
  if (!hasDeriv) {
    out = out
      .replace('float fw = fwidth(vPos.z);', 'float fw = 0.06;')
      .replace('vec2 fw = max(fwidth(coord / stepMm), vec2(1e-5));', 'vec2 fw = vec2(0.015);')
  }
  return out
}

function compileProgram(gl, vsSrc, fsSrc) {
  const mk = (type, src) => {
    const sh = gl.createShader(type)
    gl.shaderSource(sh, src)
    gl.compileShader(sh)
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      const log = gl.getShaderInfoLog(sh)
      gl.deleteShader(sh)
      throw new Error('Shader compile failed: ' + log)
    }
    return sh
  }
  const vs = mk(gl.VERTEX_SHADER, vsSrc)
  const fs = mk(gl.FRAGMENT_SHADER, fsSrc)
  const prog = gl.createProgram()
  gl.attachShader(prog, vs)
  gl.attachShader(prog, fs)
  gl.linkProgram(prog)
  gl.deleteShader(vs)
  gl.deleteShader(fs)
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(prog)
    gl.deleteProgram(prog)
    throw new Error('Program link failed: ' + log)
  }
  return prog
}

function createGLCore(canvas) {
  const opts = {
    antialias: true,
    alpha: true,
    depth: true,
    stencil: false,
    premultipliedAlpha: false,
    preserveDrawingBuffer: false,
    powerPreference: 'default',
  }
  let isGL2 = true
  let gl = canvas.getContext('webgl2', opts)
  if (!gl) {
    isGL2 = false
    gl = canvas.getContext('webgl', opts) || canvas.getContext('experimental-webgl', opts)
  }
  if (!gl) return null

  const hasDeriv = isGL2 || !!gl.getExtension('OES_standard_derivatives')
  const binProg = compileProgram(
    gl,
    isGL2 ? BIN_VS_2 : toGL1VS(BIN_VS_2),
    isGL2 ? BIN_FS_2 : toGL1FS(BIN_FS_2, hasDeriv),
  )
  const floorProg = compileProgram(
    gl,
    isGL2 ? FLOOR_VS_2 : toGL1VS(FLOOR_VS_2),
    isGL2 ? FLOOR_FS_2 : toGL1FS(FLOOR_FS_2, hasDeriv),
  )

  const binBuf = gl.createBuffer()
  const floorBuf = gl.createBuffer()
  // Tight octagon (8 triangles, ~22% fewer corner pixels than a square quad)
  const floorVerts = []
  for (let i = 0; i < 8; i++) {
    const a0 = (i * PI) / 4,
      a1 = ((i + 1) * PI) / 4
    floorVerts.push(0, 0, Math.cos(a0), Math.sin(a0), Math.cos(a1), Math.sin(a1))
  }
  gl.bindBuffer(gl.ARRAY_BUFFER, floorBuf)
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(floorVerts), gl.STATIC_DRAW)

  const dbg = gl.getExtension('WEBGL_debug_renderer_info')
  const renStr = String(
    (dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : '') || gl.getParameter(gl.RENDERER) || '',
  )
  const isSoftwareGL = /swiftshader|llvmpipe|software|mesa offscreen|basic render/i.test(renStr)

  const loc = (prog, names) => Object.fromEntries(names.map((n) => [n, gl.getUniformLocation(prog, n)]))
  const binU = loc(binProg, [
    'uR',
    'uU',
    'uF',
    'uCenterZ',
    'uProj',
    'uDepth',
    'uColor',
    'uDim',
    'uShelf',
    'uLiftSin',
    'uMini',
    'uXWall',
    'uYWall',
    'uNX',
    'uNY',
  ])
  const floorU = loc(floorProg, [
    'uR',
    'uU',
    'uF',
    'uCenterZ',
    'uProj',
    'uDepth',
    'uFloorR',
    'uDim',
    'uGridOff',
    'uGridColor',
    'uShadowColor',
    'uShadowAlpha',
    'uLiftSin',
  ])
  const binPosAttr = gl.getAttribLocation(binProg, 'aPos')
  const binNorAttr = gl.getAttribLocation(binProg, 'aNor')
  const floorQuadAttr = gl.getAttribLocation(floorProg, 'aQuad')

  const xWallArr = new Float32Array(11)
  const yWallArr = new Float32Array(11)
  let currentSolid = null
  let vertexCount = 0
  let dims = [0, 0, 0]
  let nX = 0,
    nY = 0
  let curW = 0,
    curH = 0

  function uploadSolid(solid) {
    if (solid === currentSolid) return
    currentSolid = solid
    if (!solid) {
      vertexCount = 0
      return
    }
    const geom = solid._glGeom || (solid._glGeom = buildGeometry(solid))
    vertexCount = geom.vertexCount
    dims = dimensions(solid.params)
    const [w, d] = dims
    const [cx, cy] = cuts(solid.params)
    const xw = [-w / 2 + 0.8, ...cx, w / 2 - 0.8]
    const yw = [-d / 2 + 0.8, ...cy, d / 2 - 0.8]
    nX = Math.min(11, xw.length)
    nY = Math.min(11, yw.length)
    xWallArr.fill(0)
    yWallArr.fill(0)
    for (let i = 0; i < nX; i++) xWallArr[i] = xw[i]
    for (let i = 0; i < nY; i++) yWallArr[i] = yw[i]

    gl.bindBuffer(gl.ARRAY_BUFFER, binBuf)
    gl.bufferData(gl.ARRAY_BUFFER, geom.data, gl.STATIC_DRAW)
  }

  function resize(W, H) {
    if (W !== curW || H !== curH) {
      curW = canvas.width = W
      curH = canvas.height = H
    }
    gl.viewport(0, 0, W, H)
  }

  function clear() {
    gl.clearColor(0, 0, 0, 0)
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
  }

  function renderFrame(cam, { color = 'Orange', mini = false }, themeColors) {
    if (!currentSolid || !vertexCount) {
      clear()
      return
    }
    const [w, d, h] = dims
    const rgb = palette[color] || palette.Orange

    gl.clearColor(0, 0, 0, 0)
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)

    // 1. Opaque Bin (writes depth buffer, backface culled)
    gl.enable(gl.DEPTH_TEST)
    gl.depthFunc(gl.LESS)
    gl.depthMask(true)
    gl.disable(gl.BLEND)
    gl.enable(gl.CULL_FACE)
    gl.cullFace(gl.BACK)

    gl.useProgram(binProg)
    gl.bindBuffer(gl.ARRAY_BUFFER, binBuf)
    gl.enableVertexAttribArray(binPosAttr)
    gl.vertexAttribPointer(binPosAttr, 3, gl.FLOAT, false, 24, 0)
    gl.enableVertexAttribArray(binNorAttr)
    gl.vertexAttribPointer(binNorAttr, 3, gl.FLOAT, false, 24, 12)

    gl.uniform3fv(binU.uR, cam.R)
    gl.uniform3fv(binU.uU, cam.U)
    gl.uniform3fv(binU.uF, cam.F)
    gl.uniform1f(binU.uCenterZ, cam.centerZ)
    gl.uniform4f(binU.uProj, cam.invHalfW, cam.invHalfH, cam.k, cam.yShift)
    gl.uniform2f(binU.uDepth, cam.depthA, cam.depthB)
    gl.uniform3f(binU.uColor, rgb[0] / 255, rgb[1] / 255, rgb[2] / 255)
    gl.uniform3f(binU.uDim, w, d, h)
    gl.uniform1f(binU.uShelf, currentSolid.params.shelf ? 1 : 0)
    gl.uniform1f(binU.uLiftSin, cam.s)
    gl.uniform1f(binU.uMini, mini ? 1 : 0)
    gl.uniform1fv(binU.uXWall, xWallArr)
    gl.uniform1fv(binU.uYWall, yWallArr)
    gl.uniform1i(binU.uNX, nX)
    gl.uniform1i(binU.uNY, nY)

    gl.drawArrays(gl.TRIANGLES, 0, vertexCount)
    gl.disableVertexAttribArray(binPosAttr)
    gl.disableVertexAttribArray(binNorAttr)

    // 2. Depth-tested Ground Grid & Analytic Contact Shadow (above horizon only)
    if (!mini && cam.s > 0.02) {
      gl.depthMask(false)
      gl.disable(gl.CULL_FACE)
      gl.enable(gl.BLEND)
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA)

      gl.useProgram(floorProg)
      gl.bindBuffer(gl.ARRAY_BUFFER, floorBuf)
      gl.enableVertexAttribArray(floorQuadAttr)
      gl.vertexAttribPointer(floorQuadAttr, 2, gl.FLOAT, false, 0, 0)

      gl.uniform3fv(floorU.uR, cam.R)
      gl.uniform3fv(floorU.uU, cam.U)
      gl.uniform3fv(floorU.uF, cam.F)
      gl.uniform1f(floorU.uCenterZ, cam.centerZ)
      gl.uniform4f(floorU.uProj, cam.invHalfW, cam.invHalfH, cam.k, cam.yShift)
      gl.uniform2f(floorU.uDepth, cam.depthA, cam.depthB)
      const refR = Math.max(Math.max(w, d) * 0.65, 58)
      gl.uniform1f(floorU.uFloorR, refR * 2.8)
      gl.uniform3f(floorU.uDim, w, d, h)
      gl.uniform2f(
        floorU.uGridOff,
        currentSolid.params.x % 2 ? 21 : 0,
        currentSolid.params.y % 2 ? 21 : 0,
      )
      gl.uniform3fv(floorU.uGridColor, themeColors.outlineRgb)
      gl.uniform3fv(floorU.uShadowColor, themeColors.scrimRgb)
      gl.uniform1f(floorU.uShadowAlpha, themeColors.dark ? 0.68 : 0.28)
      gl.uniform1f(floorU.uLiftSin, cam.s)

      gl.drawArrays(gl.TRIANGLES, 0, 24)
      gl.disableVertexAttribArray(floorQuadAttr)
      gl.depthMask(true)
    }
  }

  function destroy() {
    gl.deleteBuffer(binBuf)
    gl.deleteBuffer(floorBuf)
    gl.deleteProgram(binProg)
    gl.deleteProgram(floorProg)
    gl.getExtension('WEBGL_lose_context')?.loseContext()
  }

  return { gl, isSoftwareGL, uploadSolid, resize, clear, renderFrame, destroy }
}

// Draw crisp 2D vector dimension markers aligned to the exact 3D projection.
function drawDimensions(ctx, cam, dims, ratio, themeColors) {
  const [w, d, h] = dims
  const { a, b, c, s, cw, ch } = cam
  ctx.save()
  ctx.scale(ratio, ratio)

  function marker(from, to, mm) {
    const [x, y] = cam.project(...from)
    const [xx, yy] = cam.project(...to)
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
    ctx.strokeStyle = themeColors.onSurfaceVariant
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
    ctx.fillStyle = themeColors.onSurfaceVariant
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
    ctx.fillStyle = themeColors.surfaceContainer
    ctx.fill()
    ctx.strokeStyle = themeColors.outlineVariant
    ctx.stroke()
    ctx.fillStyle = themeColors.onSurface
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
  ctx.restore()
}

// Software 2D fallback used ONLY on environments where WebGL is completely disabled.
function drawSoftware2D(canvas, solid, opts, themeColors) {
  const dims = dimensions(solid.params)
  const [w, d, h] = dims
  const [cutsX, cutsY] = cuts(solid.params)
  const cw = canvas.clientWidth || canvas.width,
    ch = canvas.clientHeight || canvas.height
  if (!cw || !ch) return
  const ratio = opts.mini ? 2 : opts.fast ? 0.9 : Math.min(1.5, window.devicePixelRatio || 1)
  const W = Math.round(cw * ratio),
    H = Math.round(ch * ratio)
  if (canvas.width !== W || canvas.height !== H) {
    canvas.width = W
    canvas.height = H
  }
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  ctx.clearRect(0, 0, W, H)
  const cam = computeCamera(cw, ch, w, d, h, opts)
  const pixel = ctx.createImageData(W, H),
    data = pixel.data
  const depth = new Float32Array(W * H).fill(-Infinity)
  const { positions: pos, indices } = solid
  const pts = new Float64Array(pos.length)
  for (let j = 0; j < pos.length; j += 3) {
    const [sx, sy, sz] = cam.project(pos[j], pos[j + 1], pos[j + 2])
    pts[j] = sx * ratio
    pts[j + 1] = sy * ratio
    pts[j + 2] = sz
  }
  const rgba = palette[opts.color] || palette.Orange
  const xWalls = [-w / 2 + 0.8, ...cutsX, w / 2 - 0.8],
    yWalls = [-d / 2 + 0.8, ...cutsY, d / 2 - 0.8]
  const dist = (x, edges) => {
    let best = 1e4
    for (let j = 0; j < edges.length; j++) best = Math.min(best, Math.abs(x - edges[j]))
    return best
  }
  const { R, U, F } = cam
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
    if (!len) continue
    nx /= len
    ny /= len
    nz /= len
    const vnx = nx * R[0] + ny * R[1],
      vny = nx * U[0] + ny * U[1] + nz * U[2],
      vnz = nx * F[0] + ny * F[1] + nz * F[2]
    const diff1 = Math.max(0, -0.42 * vnx + 0.62 * vny + 0.66 * vnz)
    const diff2 = Math.max(0, 0.68 * vnx - 0.22 * vny + 0.55 * vnz)
    const lightBase = 0.42 + 0.46 * diff1 + 0.16 * diff2 + 0.08 * (0.5 + 0.5 * nz)
    for (let Y = y0; Y <= y1; Y++) {
      for (let X = x0; X <= x1; X++) {
        const f = ((X - x) * n - (Y - y) * m) / det,
          g = ((Y - y) * u - (X - x) * v) / det
        if (f < -2e-6 || g < -2e-6 || f + g > 1.000002) continue
        const index = Y * W + X
        const z = pts[i + 2] + (pts[j + 2] - pts[i + 2]) * f + (pts[k + 2] - pts[i + 2]) * g
        if (z < depth[index]) continue
        depth[index] = z
        const px = pos[i] + ax * f + bx * g,
          py = pos[i + 1] + ay * f + by * g,
          pz = pos[i + 2] + az * f + bz * g
        let light = lightBase,
          shine = 0
        if (Math.abs(px) < w * 0.5 - 1.45 && Math.abs(py) < d * 0.5 - 1.45 && pz > 6.2 && pz < h - 0.01) {
          const dx = dist(px, xWalls),
            dy = dist(py, yWalls)
          let ao = Math.abs(nx) > 0.92 ? dy : Math.abs(ny) > 0.92 ? dx : Math.min(dx, dy)
          if (nz < 0.85) ao = Math.min(ao, Math.max(0, pz - 6.4))
          light *= 0.63 + 0.35 * (pz / h) + 0.075 * Math.min(ao / 12, 1) - 0.17 / (1 + ao * 0.28)
          if (solid.params.shelf && py > d / 2 - 14 && pz < h - 1) light *= 0.84
        }
        if (nz > 0.98 && pz > h - 0.12) {
          light = Math.max(light, 1.08)
          shine = 28
        }
        const t4 = index * 4
        data[t4] = Math.min(255, rgba[0] * light + shine)
        data[t4 + 1] = Math.min(255, rgba[1] * light + shine)
        data[t4 + 2] = Math.min(255, rgba[2] * light + shine)
        data[t4 + 3] = 255
      }
    }
  }
  ctx.putImageData(pixel, 0, 0)
  if (!opts.mini && opts.measure) drawDimensions(ctx, cam, dims, ratio, themeColors)
}

function readThemeColors(el) {
  const styles = getComputedStyle(el)
  const role = (name) => styles.getPropertyValue('--color-' + name).trim()
  const dark = document.documentElement.dataset.theme === 'dark'
  return {
    dark,
    outlineRgb: parseColor(role('outline'), dark ? [0.55, 0.57, 0.6] : [0.45, 0.47, 0.46]),
    scrimRgb: parseColor(role('scrim'), [0, 0, 0]),
    onSurface: role('on-surface') || (dark ? '#e3e3e3' : '#1f1f1f'),
    onSurfaceVariant: role('on-surface-variant') || (dark ? '#c4c7c5' : '#444746'),
    surfaceContainer: role('surface-container') || (dark ? '#1e1f20' : '#ffffff'),
    outlineVariant: role('outline-variant') || (dark ? '#444746' : '#c4c7c5'),
  }
}

export function createRenderer(canvas, overlayCanvas) {
  let core = null
  let solid = null
  let themeKey = ''
  let themeColors = null
  let lastOverlayW = 0,
    lastOverlayH = 0,
    overlayDirty = false
  const overlayCtx = overlayCanvas ? overlayCanvas.getContext('2d') : null

  function initGL() {
    try {
      core = createGLCore(canvas)
    } catch {
      core = null
    }
  }
  initGL()

  canvas.addEventListener('webglcontextlost', (e) => {
    e.preventDefault()
    core = null
  })
  canvas.addEventListener('webglcontextrestored', () => {
    initGL()
    if (core && solid) core.uploadSolid(solid)
  })

  function getTheme() {
    const key = document.documentElement.dataset.theme || 'dark'
    if (!themeColors || key !== themeKey) {
      themeKey = key
      themeColors = readThemeColors(canvas)
    }
    return themeColors
  }

  function clearOverlay() {
    if (!overlayCtx || !overlayDirty) return
    overlayCtx.clearRect(0, 0, lastOverlayW, lastOverlayH)
    overlayDirty = false
  }

  return {
    isWebGL: () => !!core,
    invalidateTheme() {
      themeKey = ''
    },
    setSolid(next) {
      solid = next
      if (core) core.uploadSolid(next)
    },
    clear() {
      solid = null
      if (core) core.clear()
      else canvas.width = canvas.width
      clearOverlay()
    },
    render(opts) {
      if (!solid) return
      const cw = canvas.clientWidth,
        ch = canvas.clientHeight
      if (!cw || !ch) return
      const colors = getTheme()
      if (!core) {
        drawSoftware2D(canvas, solid, opts, colors)
        return
      }
      const maxRatio = core.isSoftwareGL ? 1.25 : 2
      const ratio = Math.min(maxRatio, window.devicePixelRatio || 1)
      const W = Math.round(cw * ratio),
        H = Math.round(ch * ratio)
      const dims = dimensions(solid.params)
      const cam = computeCamera(cw, ch, dims[0], dims[1], dims[2], opts)

      core.resize(W, H)
      core.renderFrame(cam, opts, colors)

      if (overlayCtx) {
        if (opts.measure) {
          if (W !== lastOverlayW || H !== lastOverlayH) {
            lastOverlayW = overlayCanvas.width = W
            lastOverlayH = overlayCanvas.height = H
          } else {
            overlayCtx.clearRect(0, 0, W, H)
          }
          drawDimensions(overlayCtx, cam, dims, ratio, colors)
          overlayDirty = true
        } else {
          clearOverlay()
        }
      }
    },
  }
}

// Render preset thumbnails using a single short-lived offscreen WebGL context,
// then release the context immediately so steady-state GPU memory stays minimal.
export function createThumbnailer() {
  const off = document.createElement('canvas')
  off.width = 176
  off.height = 124
  let core = null
  try {
    core = createGLCore(off)
  } catch {
    core = null
  }
  const fallbackTheme = {
    dark: true,
    outlineRgb: [0.5, 0.5, 0.5],
    scrimRgb: [0, 0, 0],
    onSurface: '#e3e3e3',
    onSurfaceVariant: '#c4c7c5',
    surfaceContainer: '#1e1f20',
    outlineVariant: '#444746',
  }
  return {
    draw(target, solid, opts) {
      const cw = target.clientWidth || 88,
        ch = target.clientHeight || 62
      const ratio = 2
      const W = Math.round(cw * ratio),
        H = Math.round(ch * ratio)
      if (!core) {
        drawSoftware2D(target, solid, { ...opts, mini: true, measure: false }, fallbackTheme)
        return
      }
      core.resize(W, H)
      core.uploadSolid(solid)
      const dims = dimensions(solid.params)
      const cam = computeCamera(cw, ch, dims[0], dims[1], dims[2], { ...opts, mini: true })
      core.renderFrame(cam, { ...opts, mini: true }, fallbackTheme)
      if (target.width !== W || target.height !== H) {
        target.width = W
        target.height = H
      }
      const ctx = target.getContext('2d')
      ctx.clearRect(0, 0, W, H)
      ctx.drawImage(off, 0, 0, W, H)
    },
    dispose() {
      core?.destroy()
      core = null
    },
  }
}

// Backwards-compatible one-shot draw helper
export function draw(canvas, solid, opts) {
  drawSoftware2D(canvas, solid, opts, readThemeColors(canvas))
}
