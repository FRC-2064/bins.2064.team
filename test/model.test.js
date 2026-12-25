import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import init from 'manifold-3d'
import { unzipSync, strFromU8 } from 'fflate'
import { defaults, normalize, makeBin, dimensions, designKey, cuts, filename } from '../src/model.js'
import { stl, threeMF, bambu3MF } from '../src/export.js'
import { extractProfile, summarizeProfile, validateProfile, bedBounds, bedWarning } from '../src/profile.js'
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
test('Bambu 3MF profile extraction preserves global, object, and plate settings across bin sizes', () => {
  const rawModel = makeBin(lib, defaults)
  assert.throws(() => extractProfile(threeMF(rawModel), 'plain.3mf'), /Bambu Studio print settings/)

  const checkSettings = JSON.parse(readFileSync('test/fixtures/check-settings.json', 'utf8'))
  const seedProfile = validateProfile({
    sourceFile: 'team-bin-a1mini.3mf',
    appMeta: { application: 'BambuStudio-02.08.01.55', version3mf: '1', clientVersion: '02.08.01.55' },
    projectSettings: {
      ...checkSettings,
      printer_settings_id: 'Bambu Lab A1 mini 0.4 nozzle',
      print_settings_id: '0.20mm Standard @BBL A1M',
      printable_area: ['0x0', '180x0', '180x180', '0x180'],
      filament_settings_id: ['Bambu PLA Basic', 'Bambu PLA Matte'],
      filament_type: ['PLA', 'PLA'],
      filament_colour: ['#FF6A00', '#1A1A1A'],
      curr_bed_type: 'Textured PEI Plate',
    },
    objectSettings: { extruder: '2', sparse_infill_density: '25%', wall_loops: '4' },
    plateSettings: { curr_bed_type: 'Textured PEI Plate', filament_map_mode: 'Auto For Flush' },
  })

  const firstExport = bambu3MF(rawModel, seedProfile, filename(defaults))
  const extracted = extractProfile(firstExport, 'uploaded-box.3mf')
  const summary = summarizeProfile(extracted)
  assert.equal(summary.printer, 'Bambu Lab A1 mini 0.4 nozzle')
  assert.equal(summary.process, '0.20mm Standard @BBL A1M')
  assert.equal(summary.filament, 'Bambu PLA Matte')
  assert.equal(summary.filamentColor, '#1A1A1A')
  assert.equal(summary.extruder, '2')
  assert.equal(summary.walls, '4')
  assert.equal(summary.infill, '25%')
  assert.equal(summary.overrideCount, 2)
  assert.deepEqual(summary.bedSize, [180, 180])
  assert.deepEqual(bedBounds(extracted.projectSettings), { width: 180, depth: 180, cx: 90, cy: 90 })

  const otherParams = { ...defaults, x: 3, y: 2, h: 35, cols: 3 }
  const otherSolid = makeBin(lib, otherParams)
  const reexported = bambu3MF(otherSolid, extracted, filename(otherParams))
  const files = unzipSync(reexported)
  assert.ok(files['3D/3dmodel.model'])
  assert.ok(files['3D/_rels/3dmodel.model.rels'])
  assert.ok(files['3D/Objects/object_1.model'])
  assert.ok(files['Metadata/project_settings.config'])
  assert.ok(files['Metadata/model_settings.config'])
  assert.ok(files['Metadata/slice_info.config'])

  const rootXml = strFromU8(files['3D/3dmodel.model'])
  assert.match(rootXml, /BambuStudio-02\.08\.01\.55/)
  assert.match(rootXml, /transform="1 0 0 0 1 0 0 0 1 90 90 0"/)
  assert.match(rootXml, /transform="1 0 0 0 1 0 0 0 1 0 0 17\.5"/)

  const objXml = strFromU8(files['3D/Objects/object_1.model'])
  assert.equal(objXml.match(/<vertex /g).length, otherSolid.positions.length / 3)
  assert.equal(objXml.match(/<triangle /g).length, otherSolid.indices.length / 3)

  const modelSettingsXml = strFromU8(files['Metadata/model_settings.config'])
  assert.match(modelSettingsXml, /key="extruder" value="2"/)
  assert.match(modelSettingsXml, /key="sparse_infill_density" value="25%"/)
  assert.match(modelSettingsXml, /key="wall_loops" value="4"/)
  assert.match(modelSettingsXml, /key="curr_bed_type" value="Textured PEI Plate"/)

  const settingsJson = JSON.parse(strFromU8(files['Metadata/project_settings.config']))
  assert.equal(settingsJson.printer_settings_id, 'Bambu Lab A1 mini 0.4 nozzle')
  assert.equal(settingsJson.layer_height, '0.2')
})
test('Bed warnings respect saved printer bed sizes and keep drawer height checks independent', () => {
  const checkSettings = JSON.parse(readFileSync('test/fixtures/check-settings.json', 'utf8'))
  const makeProfile = (printable_area) => {
    const projectSettings = { ...checkSettings }
    if (printable_area === undefined) delete projectSettings.printable_area
    else projectSettings.printable_area = printable_area
    return validateProfile({ sourceFile: 'bed.3mf', projectSettings })
  }

  const profile350 = makeProfile(['0x0', '350x0', '350x350', '0x350'])
  const profile256 = makeProfile(['0x0', '256x0', '256x256', '0x256'])
  const profileRect = makeProfile(['0x0', '350x0', '350x200', '0x200'])
  const profileMissingArea = makeProfile(undefined)
  const profileInvalidArea = makeProfile(['bad', '0x0'])

  const bin7x2 = { ...defaults, x: 7, y: 2, h: 42 }
  assert.equal(bedWarning(bin7x2, profile350), '')
  assert.equal(bedWarning(bin7x2, profile256), 'Oversize for the saved 256 × 256 mm bed. Check bed size.')
  assert.equal(bedWarning(bin7x2, null), 'Oversize for a 256 mm bed. Check bed size.')
  assert.equal(bedWarning(bin7x2, profileMissingArea), 'Oversize for a 256 mm bed. Check bed size.')
  assert.equal(bedWarning(bin7x2, profileInvalidArea), 'Oversize for a 256 mm bed. Check bed size.')

  const bin6x2 = { ...defaults, x: 6, y: 2, h: 42 }
  assert.equal(bedWarning(bin6x2, profile350), '')
  assert.equal(bedWarning(bin6x2, null), 'Check bed margins before slicing a 6-cell bin.')
  assert.equal(bedWarning(bin6x2, profileMissingArea), 'Check bed margins before slicing a 6-cell bin.')

  const bin9x2 = { ...defaults, x: 9, y: 2, h: 42 }
  assert.equal(bedWarning(bin9x2, profile350), 'Oversize for the saved 350 × 350 mm bed. Check bed size.')

  assert.equal(bedWarning({ ...defaults, x: 7, y: 4, h: 42 }, profileRect), '')
  assert.equal(
    bedWarning({ ...defaults, x: 7, y: 5, h: 42 }, profileRect),
    'Oversize for the saved 350 × 200 mm bed. Check bed size.',
  )

  const tall7x2 = { ...defaults, x: 7, y: 2, h: 70 }
  assert.equal(bedWarning(tall7x2, profile350), 'Check loaded drawer clearance above 62 mm.')
  assert.equal(bedWarning(tall7x2, profile256), 'Oversize for the saved 256 × 256 mm bed. Check bed size.')
  assert.equal(bedWarning({ ...defaults, x: 2, y: 1, h: 70 }, profile256), 'Check loaded drawer clearance above 62 mm.')
  assert.equal(bedWarning({ ...defaults, x: 2, y: 1, h: 70 }, null), 'Check loaded drawer clearance above 62 mm.')
})
let hasOrca = false
try {
  execFileSync('orca-slicer', ['--help'], { cwd: tmpdir(), stdio: 'ignore' })
  hasOrca = true
} catch {}
test('Generated Bambu 3MF slices cleanly in OrcaSlicer with extracted settings', { skip: !hasOrca }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'bin-studio-3mf-'))
  try {
    const stlPath = join(dir, 'seed.stl')
    const seed3mfPath = join(dir, 'seed.3mf')
    const out3mfPath = join(dir, 'rebuilt.3mf')
    const outDir = join(dir, 'sliced')
    writeFileSync(stlPath, stl(makeBin(lib, defaults)))
    const orcaOpts = { cwd: dir, env: { ...process.env, PWD: dir }, stdio: 'pipe' }
    execFileSync(
      'orca-slicer',
      [
        '--load-settings',
        join(process.cwd(), 'test/fixtures/check-settings.json'),
        '--arrange',
        '1',
        '--outputdir',
        dir,
        '--export-3mf',
        'seed.3mf',
        stlPath,
      ],
      orcaOpts,
    )
    const profile = extractProfile(readFileSync(seed3mfPath), 'seed.3mf')
    profile.projectSettings.layer_height = '0.28'
    profile.projectSettings.initial_layer_print_height = '0.28'
    const custom = { ...defaults, x: 3, y: 2, h: 35, cols: 3 }
    writeFileSync(out3mfPath, bambu3MF(makeBin(lib, custom), profile, filename(custom)))
    execFileSync('orca-slicer', ['--slice', '0', '--export-statistics', '--outputdir', outDir, out3mfPath], orcaOpts)
    const stats = JSON.parse(readFileSync(join(outDir, 'plate_1.statistics.json'), 'utf8'))
    assert.equal(stats.summary.layer_count, Math.round(35 / 0.28))
    assert.ok(stats.summary.weight > 50 && stats.summary.weight < 90)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
test('Profile API handler validates requests cleanly', async () => {
  const api = await import('../api/profile.js')
  const prevToken = process.env.BLOB_READ_WRITE_TOKEN
  const prevStore = process.env.BLOB_STORE_ID
  delete process.env.BLOB_READ_WRITE_TOKEN
  delete process.env.BLOB_STORE_ID
  try {
    const res = await api.GET()
    assert.equal(res.status, 200)
    assert.deepEqual(await res.json(), { profile: null, shared: false })

    process.env.BLOB_READ_WRITE_TOKEN = 'test-token'
    const badJson = await api.PUT(new Request('http://localhost/api/profile', { method: 'PUT', body: '{bad' }))
    assert.equal(badJson.status, 400)
    const badProfile = await api.PUT(
      new Request('http://localhost/api/profile', {
        method: 'PUT',
        body: JSON.stringify({ projectSettings: { foo: 'bar' } }),
      }),
    )
    assert.equal(badProfile.status, 400)
  } finally {
    if (prevToken === undefined) delete process.env.BLOB_READ_WRITE_TOKEN
    else process.env.BLOB_READ_WRITE_TOKEN = prevToken
    if (prevStore === undefined) delete process.env.BLOB_STORE_ID
    else process.env.BLOB_STORE_ID = prevStore
  }
})
