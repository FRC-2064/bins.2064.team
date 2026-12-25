import { focusTrap } from './ui/focusTrap.ts'
import { trackPill } from './ui/pill.ts'
import {
  Box,
  RectangleHorizontal,
  Columns2,
  Rows2,
  Grid2x2,
  RotateCcw,
  ListChecks,
  ArrowLeftRight,
  ChevronDown,
  ArrowRight,
  Plus,
  Minus,
  X,
  Tag,
  Ruler,
  Scan,
  Moon,
  Sun,
  Download,
  Mouse,
  Radius,
  SlidersHorizontal,
  Upload,
  Trash2,
} from 'lucide'
import { zipSync, strToU8 } from 'fflate'
import factory from 'manifold-3d'
import wasm from 'manifold-3d/manifold.wasm'
import { defaults, dimensions, designKey, filename, normalize, makeBin } from './model.js'
import { stl, threeMF, bambu3MF } from './export.js'
import { extractProfile, summarizeProfile, validateProfile } from './profile.js'
import { count, restoreList, describe, remaining, estimate } from './stock.js'
import { views, orthoViews, palette, createRenderer, createThumbnailer } from './preview.js'

const $ = (id) => document.getElementById(id)
const glyphs = {
  cube: Box,
  RectangleHorizontal,
  Columns2,
  Rows2,
  Grid2x2,
  reset: RotateCcw,
  list: ListChecks,
  swap: ArrowLeftRight,
  down: ChevronDown,
  arrow: ArrowRight,
  plus: Plus,
  minus: Minus,
  close: X,
  label: Tag,
  ruler: Ruler,
  fit: Scan,
  moon: Moon,
  sun: Sun,
  download: Download,
  mouse: Mouse,
  scoop: Radius,
  sliders: SlidersHorizontal,
  upload: Upload,
  trash: Trash2,
}
function icon(name) {
  const content = glyphs[name]
    .map(
      ([tag, attrs]) =>
        '<' +
        tag +
        ' ' +
        Object.entries(attrs)
          .map(([k, v]) => k + '="' + v + '"')
          .join(' ') +
        '/>',
    )
    .join('')
  return (
    '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' +
    content +
    '</svg>'
  )
}
document.querySelectorAll('[data-icon]').forEach((el) => (el.innerHTML = icon(el.dataset.icon)))
let lib,
  model,
  p = { ...defaults },
  qty = 1,
  inventory,
  timer,
  building = false,
  profile = null,
  sharedProfile = false,
  profileBusy = false
const pref = '2064-bin-studio-v1'
const profilePref = '2064-bin-profile-v1'
const canUseApi = location.protocol === 'http:' || location.protocol === 'https:'
try {
  inventory = restoreList(JSON.parse(localStorage.getItem(pref)))
} catch {
  inventory = restoreList([])
}
try {
  const cached = localStorage.getItem(profilePref)
  if (cached) profile = validateProfile(JSON.parse(cached))
} catch {
  profile = null
}
const camera = { color: 'Orange', zoom: 1, measure: true, persp: 1 }
const stage = $('preview')
const renderer = createRenderer(stage, $('overlay'))
const meshCache = new Map()
const MAX_CACHE = 24
function getSolid(params) {
  const key = designKey(params)
  if (meshCache.has(key)) {
    const hit = meshCache.get(key)
    meshCache.delete(key)
    meshCache.set(key, hit)
    return hit
  }
  const built = makeBin(lib, params)
  meshCache.set(key, built)
  if (meshCache.size > MAX_CACHE) meshCache.delete(meshCache.keys().next().value)
  return built
}
function theme() {
  const dark = document.documentElement.dataset.theme === 'dark'
  $('theme').innerHTML = icon(dark ? 'sun' : 'moon')
  $('theme').title = dark ? 'Switch to light theme' : 'Switch to dark theme'
  $('theme').setAttribute('aria-label', $('theme').title)
  renderer.invalidateTheme()
  schedulePaint()
}
$('theme').onclick = () => {
  const html = document.documentElement
  html.dataset.theme = html.dataset.theme === 'dark' ? 'light' : 'dark'
  try {
    localStorage.setItem('2064-theme', html.dataset.theme)
  } catch {}
  theme()
}
theme()
const trackers = {}
function select(id, chosen) {
  const group = $(id)
  const buttons = [...group.querySelectorAll('button')]
  const active = buttons.find(chosen)
  if (active && active.classList.contains('is-active')) return
  for (const b of buttons) {
    b.classList.toggle('is-active', b === active)
    b.setAttribute('aria-pressed', b === active)
  }
  trackers[id]?.()
  let pill = group.querySelector('.segmented-indicator')
  if (!active) {
    pill?.remove()
    return
  }
  if (!pill) {
    pill = document.createElement('span')
    pill.className = 'segmented-indicator'
    group.append(pill)
  }
  trackers[id] = trackPill(group, pill, (ready) => pill.classList.toggle('is-ready', ready))
}
function show(message) {
  clearTimeout(timer)
  $('toast').textContent = message
  $('toast').hidden = false
  timer = setTimeout(() => ($('toast').hidden = true), 2700)
}
function cacheProfile(next) {
  try {
    if (next) localStorage.setItem(profilePref, JSON.stringify(next))
    else localStorage.removeItem(profilePref)
  } catch {}
}
function addProfileRow(container, label, buildValue) {
  const row = document.createElement('div')
  row.className = 'seg-row profile-row'
  const keyEl = document.createElement('span')
  keyEl.textContent = label
  const valEl = document.createElement('div')
  valEl.className = 'profile-val'
  buildValue(valEl)
  row.append(keyEl, valEl)
  container.append(row)
}
function renderProfile() {
  const active = !!profile
  const s = active ? summarizeProfile(profile) : null
  $('profileDot').hidden = !active
  $('profileBtn').classList.toggle('btn-tonal', active)
  $('profileBtn').classList.toggle('btn-secondary', !active)
  $('downloadExt').textContent = active ? '3MF' : 'STL'
  $('threeMF').hidden = active
  $('stlAlt').hidden = !active
  $('batchLabel').textContent = active ? '3MF pack' : 'STL pack'
  $('listDesc').textContent = active
    ? 'Starting estimates include 65 hardware bins, 19 optional extras and 8 divider trials. Edit the targets or enter what you’ve made. Select a bin to edit it. The 3MF pack includes one Bambu project per remaining design with the saved print settings, plus a CSV of quantities.'
    : 'Starting estimates include 65 hardware bins, 19 optional extras and 8 divider trials. Edit the targets or enter what you’ve made. Select a bin to edit it. The STL pack includes one file per remaining design and a CSV of quantities.'
  $('stageProfile').hidden = !active
  if (active) {
    $('stageProfile').textContent = 'Bambu 3MF · ' + s.printer
    $('stageProfile').title = 'Open saved Bambu print settings'
  }
  $('dropTitle').textContent = active
    ? 'Drop a new Bambu .3mf to replace settings'
    : 'Drop a Bambu .3mf project here'
  $('uploadLabel').textContent = profileBusy ? 'Saving…' : active ? 'Replace .3mf' : 'Choose .3mf'
  $('uploadProfile').disabled = profileBusy
  $('clearProfile').hidden = !active
  $('clearProfile').disabled = profileBusy
  const details = $('profileDetails')
  details.replaceChildren()
  details.hidden = !active
  if (active) {
    addProfileRow(details, 'Source', (val) => {
      const code = document.createElement('strong')
      code.className = 'type-mono'
      code.textContent = s.sourceFile || 'Uploaded .3mf'
      val.append(code)
    })
    addProfileRow(details, 'Printer', (val) => {
      const name = document.createElement('strong')
      name.textContent = s.printer
      val.append(name)
      const bed = document.createElement('span')
      bed.textContent =
        s.bedSize[0] + ' × ' + s.bedSize[1] + ' mm bed' + (s.nozzle ? ' · ' + s.nozzle + ' mm nozzle' : '')
      val.append(bed)
    })
    addProfileRow(details, 'Filament', (val) => {
      if (s.filamentColor) {
        const dot = document.createElement('span')
        dot.className = 'profile-swatch'
        dot.style.background = s.filamentColor
        val.append(dot)
      }
      const name = document.createElement('strong')
      name.textContent = s.filament
      val.append(name)
      const extra = [s.filamentType && s.filamentType !== s.filament ? s.filamentType : '', s.extruder !== '1' ? 'Slot ' + s.extruder : '']
        .filter(Boolean)
        .join(' · ')
      if (extra) {
        const span = document.createElement('span')
        span.textContent = extra
        val.append(span)
      }
    })
    const specs = [
      s.layerHeight ? s.layerHeight + ' mm layers' : '',
      s.walls ? s.walls + ' walls' : '',
      s.infill ? s.infill + (s.infillPattern ? ' ' + s.infillPattern : ' infill') : '',
      s.bedType || '',
      s.overrideCount ? s.overrideCount + ' object override' + (s.overrideCount === 1 ? '' : 's') : '',
    ].filter(Boolean)
    addProfileRow(details, 'Process', (val) => {
      if (s.process) {
        const name = document.createElement('strong')
        name.textContent = s.process
        val.append(name)
      }
      if (specs.length) {
        const span = document.createElement('span')
        span.textContent = specs.join(' · ')
        val.append(span)
      }
    })
  }
  $('profileNote').textContent = profileBusy
    ? 'Saving print settings…'
    : active
      ? sharedProfile
        ? 'Shared with everyone on this site'
        : 'Saved in this browser'
      : sharedProfile
        ? 'No shared print settings saved yet'
        : 'No print profile saved'
}
async function syncProfile() {
  if (!canUseApi) return
  try {
    const res = await fetch('/api/profile', { cache: 'no-store' })
    if (!res.ok) return
    const type = res.headers.get('content-type') || ''
    if (!type.includes('application/json')) return
    const data = await res.json()
    if (!data || !('profile' in data)) return
    sharedProfile = !!data.shared
    if (sharedProfile) {
      profile = data.profile ? validateProfile(data.profile) : null
      cacheProfile(profile)
    }
    renderProfile()
    refreshBedNotice()
  } catch {}
}
function save() {
  try {
    localStorage.setItem(
      pref,
      JSON.stringify(inventory.map(({ params, made, target }) => ({ params, made, target }))),
    )
  } catch {
    $('saveNote').textContent = 'Storage unavailable. Export CSV to keep your changes.'
  }
  totals()
}
function totals() {
  const left = inventory.reduce((sum, row) => sum + remaining(row), 0)
  const mass = inventory.reduce((sum, row) => sum + remaining(row) * estimate(row.params), 0)
  $('remaining').textContent = left
  $('batch').disabled = building || !left || !lib
  $('summary').textContent = left + ' left to print  ·  ~' + (mass / 1000).toFixed(2) + ' kg PLA'
  const row = inventory.find((r) => r.key === designKey(p))
  $('target').textContent = row ? remaining(row) + ' left in list' : 'New size'
}
let paintRaf = 0,
  anim = null
const reduceMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches
function shortestAngleDelta(from, to) {
  let d = ((to - from + Math.PI) % (2 * Math.PI)) - Math.PI
  if (d < -Math.PI) d += 2 * Math.PI
  return d
}
function paintNow() {
  paintRaf = 0
  if (anim) {
    const t = Math.min(1, (performance.now() - anim.t0) / anim.dur)
    const e = 1 - (1 - t) ** 3 // smooth cubic ease-out
    if (anim.angle !== undefined) camera.angle = anim.fromAngle + anim.dAngle * e
    if (anim.lift !== undefined) camera.lift = anim.fromLift + (anim.lift - anim.fromLift) * e
    if (anim.zoom !== undefined) camera.zoom = anim.fromZoom + (anim.zoom - anim.fromZoom) * e
    if (anim.persp !== undefined) camera.persp = anim.fromPersp + (anim.persp - anim.fromPersp) * e
    if (t >= 1) anim = null
    else paintRaf = requestAnimationFrame(paintNow)
  }
  if (model) renderer.render(camera)
}
function schedulePaint() {
  if (!paintRaf) paintRaf = requestAnimationFrame(paintNow)
}
function stopAnim() {
  anim = null
}
function setView(key, instant = false) {
  const [targetAngle, targetLift] = views[key]
  const targetPersp = orthoViews.has(key) ? 0 : 1
  $('view').value = key
  if (instant || !model || reduceMotion() || camera.angle === undefined) {
    stopAnim()
    camera.angle = targetAngle
    camera.lift = targetLift
    camera.zoom = 1
    camera.persp = targetPersp
    schedulePaint()
    return
  }
  anim = {
    t0: performance.now(),
    dur: 190,
    fromAngle: camera.angle,
    dAngle: shortestAngleDelta(camera.angle, targetAngle),
    angle: targetAngle,
    fromLift: camera.lift,
    lift: targetLift,
    fromZoom: camera.zoom,
    zoom: 1,
    fromPersp: camera.persp,
    persp: targetPersp,
  }
  schedulePaint()
}
function zoom(factor) {
  if (anim) anim.zoom = undefined
  camera.zoom = Math.max(0.4, Math.min(4, camera.zoom * factor))
  schedulePaint()
}
function orbit(dx, dy) {
  camera.angle -= dx * 0.01
  camera.lift = Math.min(Math.PI / 2, Math.max(-Math.PI / 2, camera.lift + dy * 0.01))
  $('view').value = 'Orbit'
  if (camera.persp < 1) {
    if (reduceMotion()) {
      stopAnim()
      camera.persp = 1
    } else if (!anim || anim.persp !== 1 || anim.angle !== undefined) {
      // Smoothly ease from orthographic preset into natural perspective when starting an orbit
      anim = {
        t0: performance.now(),
        dur: 160,
        fromPersp: camera.persp,
        persp: 1,
      }
    }
  } else if (anim && anim.angle !== undefined) {
    stopAnim()
  }
}
let pointers = new Map()
const pinch = () => {
  const [a, b] = [...pointers.values()]
  return Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)
}
stage.onpointerdown = (e) => {
  if (anim && anim.angle !== undefined) stopAnim()
  stage.setPointerCapture(e.pointerId)
  pointers.set(e.pointerId, e)
}
stage.onpointermove = (e) => {
  const old = pointers.get(e.pointerId)
  if (!old) return
  const distance = pointers.size === 2 ? pinch() : 0
  pointers.set(e.pointerId, e)
  if (distance) camera.zoom = Math.max(0.4, Math.min(4, (camera.zoom * pinch()) / distance))
  else orbit(e.clientX - old.clientX, e.clientY - old.clientY)
  schedulePaint()
}
stage.onlostpointercapture = (e) => {
  pointers.delete(e.pointerId)
}
stage.onwheel = (e) => {
  e.preventDefault()
  zoom(Math.exp(-e.deltaY * 0.0015))
}
stage.onkeydown = (e) => {
  const moves = { ArrowUp: [0, 10], ArrowDown: [0, -10], ArrowLeft: [-10, 0], ArrowRight: [10, 0] }
  if (moves[e.key]) {
    orbit(...moves[e.key])
    schedulePaint()
  } else if (e.key === 'Home') setView('Iso')
  else if (['+', '=', '-'].includes(e.key)) zoom(e.key === '-' ? 0.85 : 1 / 0.85)
  else return
  e.preventDefault()
}
$('view').onchange = (e) => setView(e.target.value)
$('fit').onclick = () => setView('Iso')
$('in').onclick = () => zoom(1.18)
$('out').onclick = () => zoom(1 / 1.18)
$('measure').onclick = () => {
  camera.measure = !camera.measure
  $('measure').setAttribute('aria-pressed', camera.measure)
  schedulePaint()
}
for (const [name, rgb] of Object.entries(palette)) {
  const swatch = document.createElement('button')
  swatch.className = 'swatch'
  swatch.title = name
  swatch.setAttribute('aria-label', name)
  swatch.style.setProperty('--color', 'rgb(' + rgb.join(',') + ')')
  swatch.setAttribute('aria-pressed', camera.color === name)
  swatch.onclick = () => {
    document.querySelectorAll('.swatch').forEach((el) => el.setAttribute('aria-pressed', el === swatch))
    camera.color = name
    schedulePaint()
  }
  document.querySelector('.colors').append(swatch)
}
new ResizeObserver(() => schedulePaint()).observe(stage)
setView('Iso', true)
const controls = {
  x: ['Width in cells', 1, 9],
  y: ['Depth in cells', 1, 7],
  h: ['Height in mm', 21, 112],
  cols: ['Columns', 1, 10],
  rows: ['Rows', 1, 10],
  qty: ['Extra copies', 1, 999],
}
for (const el of document.querySelectorAll('[data-step]')) {
  const { step: id, label } = el.dataset,
    [description, min, max] = controls[id]
  el.innerHTML =
    (label ? '<label for="' + id + '">' + label + '</label>' : '') +
    `<div class="stepper"><button class="icon-btn icon-btn-sm" aria-label="Decrease ${description}">${icon('minus')}</button><input id="${id}" type="number" inputmode="numeric" min="${min}" max="${max}" aria-label="${description}">${id === 'h' ? '<small>mm</small>' : ''}<button class="icon-btn icon-btn-sm" aria-label="Increase ${description}">${icon('plus')}</button></div>`
  const input = $(id)
  function change(v) {
    if (id === 'qty') {
      qty = Math.min(max, Math.max(min, count(v)))
      updateSteps()
    } else update({ ...p, [id]: v })
  }
  input.onchange = () => change(input.value || input.defaultValue || min)
  input.onkeydown = (e) => {
    if (e.key === 'Enter') input.blur()
  }
  el.querySelectorAll('button').forEach((b, i) => (b.onclick = () => change(+input.value + (i ? 1 : -1))))
}
function updateSteps() {
  $('cols').max = Math.min(p.x * 2, 10)
  $('rows').max = Math.min(p.y * 2, 10)
  for (const id of Object.keys(controls)) {
    const el = $(id)
    el.value = id === 'qty' ? qty : p[id]
    el.parentElement.firstElementChild.disabled = +el.value <= +el.min
    el.parentElement.lastElementChild.disabled = +el.value >= +el.max
  }
}
function bedWarning(params) {
  const [w, d] = dimensions(params)
  if (profile) {
    const [bw, bd] = summarizeProfile(profile).bedSize
    if (Math.max(w, d) > Math.max(bw, bd) || Math.min(w, d) > Math.min(bw, bd)) {
      return `Oversize for the saved ${bw} × ${bd} mm bed. Check bed size.`
    }
  }
  if (Math.max(params.x, params.y) > 6) return 'Oversize for a 256 mm bed. Check bed size.'
  if (Math.max(params.x, params.y) > 5) return 'Check bed margins before slicing a 6-cell bin.'
  if (params.h > 62) return 'Check loaded drawer clearance above 62 mm.'
  return ''
}
function refreshBedNotice() {
  const warning = bedWarning(p)
  $('notice').hidden = !warning
  $('notice').textContent = warning
  totals()
}
let buildRaf = 0,
  builtKey = ''
function rebuildModelNow() {
  if (buildRaf) {
    cancelAnimationFrame(buildRaf)
    buildRaf = 0
  }
  if (!lib) return
  const key = designKey(p)
  if (model && builtKey === key) return
  try {
    model = getSolid(p)
    builtKey = key
    renderer.setSolid(model)
    $('error').hidden = true
    $('download').disabled = false
    $('more').disabled = false
    schedulePaint()
  } catch (err) {
    model = null
    builtKey = ''
    renderer.clear()
    $('download').disabled = $('more').disabled = true
    $('error').hidden = false
    $('error').textContent = 'This shape could not be built. Try fewer dividers.'
    console.error(err)
  }
}
function update(params, deferMesh = false) {
  p = normalize(params)
  updateSteps()
  $('swap').disabled = p.x > 7
  const mode = (p.cols > 1 ? 1 : 0) + (p.rows > 1 ? 2 : 0),
    cells = p.cols * p.rows
  for (const name of ['scoop', 'shelf']) $(name).setAttribute('aria-checked', p[name])
  $('parts').hidden = !mode
  $('offset').hidden = cells !== 2
  $('split').min = normalize({ ...p, split: 0 }).split
  $('split').max = 100 - Number($('split').min)
  $('split').value = p.split
  $('percent').textContent = p.split + '% from ' + (p.cols === 2 ? 'left' : 'front')
  $('cells').textContent = cells + ' compartment' + (cells === 1 ? '' : 's')
  select('heights', (b) => +b.textContent === p.h)
  select('layouts', (b, i) => mode === i)
  $('name').textContent = p.x + ' × ' + p.y + (p.scoop ? ' scoop bin' : ' bin')
  $('stats').textContent = dimensions(p).join(' × ') + ' mm  ·  ~' + Math.round(estimate(p)) + ' g PLA'
  refreshBedNotice()
  document
    .querySelectorAll('#quick button')
    .forEach((b) => b.setAttribute('aria-pressed', b.dataset.key === designKey(p)))
  if (!lib) return
  if (deferMesh) {
    if (!buildRaf) buildRaf = requestAnimationFrame(rebuildModelNow)
  } else {
    rebuildModelNow()
  }
}
function load(params) {
  qty = 1
  setView('Iso')
  update(params)
  if (matchMedia('(max-width:760px)').matches) window.scrollTo({ top: 0 })
}
$('reset').onclick = () => load(defaults)
$('swap').onclick = () => update({ ...p, x: p.y, y: p.x, cols: p.rows, rows: p.cols })
for (const id of ['scoop', 'shelf']) $(id).onclick = () => update({ ...p, [id]: !p[id] })
$('split').oninput = (e) => update({ ...p, split: +e.target.value }, true)
for (const b of $('heights').children) b.onclick = () => update({ ...p, h: +b.textContent })
;[...$('layouts').children].forEach(
  (b, i) => (b.onclick = () => update({ ...p, cols: (i % 2) + 1, rows: i > 1 ? 2 : 1, split: 50 })),
)
function download(name, data, type) {
  const url = URL.createObjectURL(new Blob([data], { type }))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.append(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 30000)
}
function menu(open) {
  $('format').hidden = !open
  $('more').setAttribute('aria-expanded', open)
}
$('more').onclick = () => menu($('format').hidden)
document.addEventListener('click', (e) => {
  if (!e.target.closest('.download')) menu(false)
})
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') menu(false)
})
function exportFile(format) {
  menu(false)
  if (buildRaf) rebuildModelNow()
  if (!model) return
  try {
    const base = filename(p)
    const data =
      format === 'stl' ? stl(model) : profile ? bambu3MF(model, profile, base) : threeMF(model)
    download(base + '.' + format, data, 'application/octet-stream')
  } catch (err) {
    show('Export failed. Try a different size.')
    console.error(err)
  }
}
$('download').onclick = () => exportFile(profile ? '3mf' : 'stl')
$('threeMF').onclick = () => exportFile('3mf')
$('stlAlt').onclick = () => exportFile('stl')

const traps = new WeakMap()
function openDialog(dialog, focusEl) {
  traps.get(dialog)?.destroy()
  traps.set(dialog, focusTrap(dialog))
  dialog.showModal()
  focusEl.focus()
}
function closeDialog(dialog) {
  if (!dialog.open || dialog.classList.contains('closing')) return
  const done = () => {
    dialog.close()
    dialog.classList.remove('closing')
    traps.get(dialog)?.destroy()
    traps.delete(dialog)
  }
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return done()
  dialog.classList.add('closing')
  dialog
    .getAnimations()
    .find((a) => a.animationName === 'exit')
    ?.finished.then(done, done) ?? done()
}
function wireDialog(dialog, closeButtons) {
  for (const btn of closeButtons) btn.onclick = () => closeDialog(dialog)
  dialog.oncancel = (e) => {
    e.preventDefault()
    closeDialog(dialog)
  }
  dialog.onclick = (e) => {
    if (e.target !== dialog) return
    const r = e.target.getBoundingClientRect()
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)
      closeDialog(dialog)
  }
}

function openList() {
  document.querySelector('.inventory').scrollTop = 0
  $('items').replaceChildren()
  for (const r of inventory) {
    const { params: q } = r
    const tr = document.createElement('div')
    tr.className = 'seg-row gridrow type-num'
    tr.setAttribute('role', 'listitem')
    const title = q.x + ' × ' + q.y + ' · ' + q.h + ' mm'
    const origin = r.trial
      ? 'Trial'
      : r.custom
        ? 'Custom'
        : r.base
          ? r.optional
            ? r.base + ' base + ' + r.optional + ' extra'
            : 'Base'
          : 'Extra'
    tr.innerHTML = `<button class="load-size">${title}<small>${describe(q)} · ${origin}</small></button><input type="number" min="0" max="9999" value="${r.target}" aria-label="${title} ${describe(q)} target"><input type="number" min="0" max="9999" value="${r.made}" aria-label="${title} ${describe(q)} made"><span>${remaining(r)}</span>`
    tr.querySelector('button').onclick = () => {
      closeDialog($('sheet'))
      load(q)
    }
    tr.querySelectorAll('input').forEach((input, i) => {
      input.oninput = () => {
        r[i ? 'made' : 'target'] = count(input.value)
        tr.lastElementChild.textContent = remaining(r)
        save()
      }
      input.onchange = () => (input.value = count(input.value))
    })
    $('items').append(tr)
  }
  openDialog($('sheet'), $('close'))
}
$('list').onclick = $('all').onclick = openList
wireDialog($('sheet'), [$('close')])

function setProfileError(message) {
  $('profileError').textContent = message || ''
  $('profileError').hidden = !message
}
function openProfileDialog() {
  setProfileError('')
  renderProfile()
  openDialog($('profileDialog'), $('closeProfile'))
}
$('profileBtn').onclick = $('stageProfile').onclick = openProfileDialog
wireDialog($('profileDialog'), [$('closeProfile'), $('doneProfile')])

async function handleProfileFile(file) {
  if (!file || profileBusy) return
  setProfileError('')
  let next
  try {
    next = extractProfile(await file.arrayBuffer(), file.name)
  } catch (err) {
    setProfileError(err.message || 'Could not read print settings from this file.')
    return
  }
  if (canUseApi) {
    profileBusy = true
    renderProfile()
    try {
      const res = await fetch('/api/profile', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(next),
      })
      if (res.ok) {
        const data = await res.json()
        sharedProfile = !!data.shared
        profile = validateProfile(data.profile || next)
        cacheProfile(profile)
        show('Saved Bambu print settings for everyone')
      } else if (res.status === 404 || res.status === 503) {
        sharedProfile = false
        profile = next
        cacheProfile(profile)
        show('Saved Bambu print settings in this browser')
      } else {
        const errData = await res.json().catch(() => ({}))
        setProfileError(errData.error || 'Could not save print settings.')
      }
    } catch {
      sharedProfile = false
      profile = next
      cacheProfile(profile)
      show('Saved Bambu print settings in this browser')
    } finally {
      profileBusy = false
      renderProfile()
      refreshBedNotice()
    }
  } else {
    profile = next
    cacheProfile(profile)
    renderProfile()
    refreshBedNotice()
    show('Saved Bambu print settings in this browser')
  }
}

$('uploadProfile').onclick = () => $('profileFile').click()
$('profileFile').onchange = (e) => {
  const file = e.target.files?.[0]
  e.target.value = ''
  handleProfileFile(file)
}
const drop = $('profileDrop')
drop.ondragover = (e) => {
  e.preventDefault()
  drop.classList.add('is-drag')
}
drop.ondragleave = (e) => {
  if (!drop.contains(e.relatedTarget)) drop.classList.remove('is-drag')
}
drop.ondrop = (e) => {
  e.preventDefault()
  drop.classList.remove('is-drag')
  const file = e.dataTransfer?.files?.[0]
  handleProfileFile(file)
}
$('clearProfile').onclick = async () => {
  if (profileBusy) return
  setProfileError('')
  if (canUseApi && sharedProfile) {
    profileBusy = true
    renderProfile()
    try {
      const res = await fetch('/api/profile', { method: 'DELETE' })
      if (!res.ok && res.status !== 404 && res.status !== 503) {
        const errData = await res.json().catch(() => ({}))
        setProfileError(errData.error || 'Could not remove shared print settings.')
        return
      }
    } catch {
      setProfileError('Could not reach the server to remove shared settings.')
      return
    } finally {
      profileBusy = false
    }
  }
  profile = null
  cacheProfile(null)
  renderProfile()
  refreshBedNotice()
  show('Print settings removed')
}

$('add').onclick = () => {
  const key = designKey(p)
  let item = inventory.find((r) => r.key === key)
  if (!item) {
    item = { key, params: p, target: 0, made: 0, custom: true }
    inventory.unshift(item)
  }
  item.target = count(item.target + qty)
  save()
  show('Updated target to ' + item.target + ' bins · ' + remaining(item) + ' left to print')
}
function printCSV() {
  const lines = [
    [
      'Model',
      'Width cells',
      'Depth cells',
      'Height mm',
      'Columns',
      'Rows',
      'Divider %',
      'Target',
      'Made',
      'Left',
      'Approx PLA g left',
      'Suggested base',
      'Suggested extras',
      'Divider trials',
    ],
  ]
  for (const r of inventory) {
    const q = r.params
    lines.push([
      filename(q),
      q.x,
      q.y,
      q.h,
      q.cols,
      q.rows,
      q.rows * q.cols === 2 ? q.split : '',
      r.target,
      r.made,
      remaining(r),
      (estimate(q) * remaining(r)).toFixed(1),
      r.base || 0,
      r.optional || 0,
      r.trial || 0,
    ])
  }
  return lines.map((row) => row.join(',')).join('\r\n')
}
$('csv').onclick = () => download('2064-bin-list.csv', printCSV(), 'text/csv')
$('batch').onclick = async () => {
  const files = { '2064-bin-list.csv': strToU8(printCSV()) }
  const button = $('batch')
  const progress = $('batchProgress')
  const jobs = inventory.filter(remaining)
  const batchProfile = profile
  building = true
  button.disabled = true
  $('batchLabel').hidden = true
  progress.hidden = false
  try {
    for (const [i, row] of jobs.entries()) {
      progress.textContent = 'Building ' + (i + 1) + ' / ' + jobs.length
      await new Promise((resolve) => setTimeout(resolve, 5))
      const base = filename(row.params)
      const solid = makeBin(lib, row.params)
      files[base + (batchProfile ? '.3mf' : '.stl')] = batchProfile ? bambu3MF(solid, batchProfile, base) : stl(solid)
    }
    download('2064-bin-pack.zip', zipSync(files, { level: 4 }), 'application/zip')
  } catch (err) {
    $('saveNote').textContent = 'Pack failed. Try downloading individual models.'
    console.error(err)
  } finally {
    building = false
    progress.hidden = true
    $('batchLabel').hidden = false
    totals()
  }
}
function presets() {
  const options = restoreList([])
  const jobs = []
  for (const i of [0, 1, 4, 6, 3, 12]) {
    const { params: q, key, target } = options[i]
    const b = document.createElement('button')
    b.className = 'card card-interactive type-num'
    b.dataset.key = key
    b.setAttribute('aria-pressed', key === designKey(p))
    b.innerHTML = `<canvas aria-hidden="true" width="176" height="124"></canvas><div><strong>${q.x} × ${q.y}<span>${q.h} mm</span></strong><small>${target} ${q.cols > 1 ? 'divided' : 'bins'}</small></div>`
    b.onclick = () => load(q)
    $('quick').append(b)
    jobs.push({ thumb: b.querySelector('canvas'), q, color: i === 0 ? 'Orange' : 'Stone' })
  }
  const thumbs = createThumbnailer()
  let idx = 0
  function step() {
    const start = performance.now()
    while (idx < jobs.length) {
      const { thumb, q, color } = jobs[idx++]
      thumbs.draw(thumb, getSolid(q), { angle: 0.56, lift: 0.64, color })
      if (performance.now() - start > 10) break
    }
    if (idx < jobs.length) requestAnimationFrame(step)
    else thumbs.dispose()
  }
  requestAnimationFrame(step)
}
for (const b of document.querySelectorAll('button[aria-label]'))
  if (!b.title) b.title = b.getAttribute('aria-label')
renderProfile()
update(defaults)
syncProfile()
factory({ wasmBinary: wasm })
  .then((kernel) => {
    kernel.setup()
    lib = kernel
    update(defaults)
    presets()
  })
  .catch((err) => {
    $('error').hidden = false
    $('error').textContent = 'Model engine unavailable. Open this file in a browser with WebAssembly enabled.'
    console.error(err)
  })
