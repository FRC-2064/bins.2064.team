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
} from 'lucide'
import { zipSync, strToU8 } from 'fflate'
import factory from 'manifold-3d'
import wasm from 'manifold-3d/manifold.wasm'
import { defaults, dimensions, designKey, filename, normalize, makeBin } from './model.js'
import { stl, threeMF } from './export.js'
import { count, restoreList, describe, remaining, estimate } from './stock.js'
import { views, palette, draw } from './preview.js'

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
  building = false
const pref = '2064-bin-studio-v1'
try {
  inventory = restoreList(JSON.parse(localStorage.getItem(pref)))
} catch {
  inventory = restoreList([])
}
const camera = { color: 'Orange', zoom: 1, measure: true }
const stage = $('preview')
function theme() {
  const dark = document.documentElement.dataset.theme === 'dark'
  $('theme').innerHTML = icon(dark ? 'sun' : 'moon')
  $('theme').title = dark ? 'Switch to light theme' : 'Switch to dark theme'
  $('theme').setAttribute('aria-label', $('theme').title)
  paint()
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
function paint(fast = false) {
  if (model) draw(stage, model, { ...camera, fast })
}
function setView(key) {
  ;[camera.angle, camera.lift] = views[key]
  camera.zoom = 1
  $('view').value = key
  paint()
}
function zoom(factor) {
  camera.zoom = Math.max(0.4, Math.min(4, camera.zoom * factor))
  paint()
}
function orbit(dx, dy) {
  camera.angle -= dx * 0.01
  camera.lift = Math.min(Math.PI / 2, Math.max(-Math.PI / 2, camera.lift + dy * 0.01))
  $('view').value = 'Orbit'
}
let pointers = new Map(),
  pending = false
const pinch = () => {
  const [a, b] = [...pointers.values()]
  return Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)
}
stage.onpointerdown = (e) => {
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
  if (!pending) {
    pending = true
    requestAnimationFrame(() => {
      paint(!!pointers.size)
      pending = false
    })
  }
}
stage.onlostpointercapture = (e) => {
  pointers.delete(e.pointerId)
  paint()
}
stage.onwheel = (e) => {
  e.preventDefault()
  zoom(Math.exp(-e.deltaY * 0.0015))
}
stage.onkeydown = (e) => {
  const moves = { ArrowUp: [0, 10], ArrowDown: [0, -10], ArrowLeft: [-10, 0], ArrowRight: [10, 0] }
  if (moves[e.key]) {
    orbit(...moves[e.key])
    paint()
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
  paint()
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
    paint()
  }
  document.querySelector('.colors').append(swatch)
}
new ResizeObserver(() => paint()).observe(stage)
setView('Iso')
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
function update(params) {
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
  $('notice').hidden = Math.max(p.x, p.y) <= 5 && p.h <= 62
  $('notice').textContent =
    Math.max(p.x, p.y) > 6
      ? 'Oversize for a 256 mm bed. Check bed size.'
      : Math.max(p.x, p.y) > 5
        ? 'Check bed margins before slicing a 6-cell bin.'
        : 'Check loaded drawer clearance above 62 mm.'
  totals()
  document
    .querySelectorAll('#quick button')
    .forEach((b) => b.setAttribute('aria-pressed', b.dataset.key === designKey(p)))
  if (!lib) return
  try {
    model = makeBin(lib, p)
    $('error').hidden = true
    $('download').disabled = false
    $('more').disabled = false
    paint()
  } catch (err) {
    model = null
    stage.width = stage.width
    $('download').disabled = $('more').disabled = true
    $('error').hidden = false
    $('error').textContent = 'This shape could not be built. Try fewer dividers.'
    console.error(err)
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
$('split').oninput = (e) => update({ ...p, split: +e.target.value })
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
  if (!model) return
  try {
    download(
      filename(p) + '.' + format,
      format === 'stl' ? stl(model) : threeMF(model),
      'application/octet-stream',
    )
  } catch (err) {
    show('Export failed. Try a different size.')
    console.error(err)
  }
}
$('download').onclick = () => exportFile('stl')
$('threeMF').onclick = () => exportFile('3mf')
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
      closeList()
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
  trap = focusTrap($('sheet'))
  $('sheet').showModal()
  $('close').focus()
}
$('list').onclick = $('all').onclick = openList
let trap
function closeList() {
  const dialog = $('sheet')
  if (!dialog.open || dialog.classList.contains('closing')) return
  const done = () => {
    dialog.close()
    dialog.classList.remove('closing')
    trap.destroy()
  }
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return done()
  dialog.classList.add('closing')
  dialog
    .getAnimations()
    .find((a) => a.animationName === 'exit')
    ?.finished.then(done, done) ?? done()
}
$('close').onclick = closeList
$('sheet').oncancel = (e) => {
  e.preventDefault()
  closeList()
}
$('sheet').onclick = (e) => {
  if (e.target !== $('sheet')) return
  const r = e.target.getBoundingClientRect()
  if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) closeList()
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
  const label = button.innerHTML
  const jobs = inventory.filter(remaining)
  building = true
  button.disabled = true
  try {
    for (const [i, row] of jobs.entries()) {
      button.textContent = 'Building ' + (i + 1) + ' / ' + jobs.length
      await new Promise((resolve) => setTimeout(resolve, 5))
      files[filename(row.params) + '.stl'] = stl(makeBin(lib, row.params))
    }
    download('2064-bin-pack.zip', zipSync(files, { level: 4 }), 'application/zip')
  } catch (err) {
    $('saveNote').textContent = 'Pack failed. Try downloading individual models.'
    console.error(err)
  } finally {
    building = false
    button.innerHTML = label
    totals()
  }
}
function presets() {
  const options = restoreList([])
  for (const i of [0, 1, 4, 6, 3, 12]) {
    const { params: q, key, target } = options[i]
    const b = document.createElement('button')
    b.className = 'card card-interactive type-num'
    b.dataset.key = key
    b.innerHTML = `<canvas aria-hidden="true" width="120" height="92"></canvas><div><strong>${q.x} × ${q.y}<span>${q.h} mm</span></strong><small>${target} ${q.cols > 1 ? 'divided' : 'bins'}</small></div>`
    b.onclick = () => load(q)
    $('quick').append(b)
    const thumb = b.querySelector('canvas'),
      shape = makeBin(lib, q)
    new ResizeObserver(() =>
      draw(thumb, shape, { angle: 0.55, lift: 0.78, color: i === 0 ? 'Orange' : 'Stone', mini: true }),
    ).observe(thumb)
  }
}
for (const b of document.querySelectorAll('button[aria-label]'))
  if (!b.title) b.title = b.getAttribute('aria-label')
update(defaults)
factory({ wasmBinary: wasm })
  .then((kernel) => {
    kernel.setup()
    lib = kernel
    presets()
    update(defaults)
  })
  .catch((err) => {
    $('error').hidden = false
    $('error').textContent = 'Model engine unavailable. Open this file in a browser with WebAssembly enabled.'
    console.error(err)
  })
