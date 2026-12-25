import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { unzipSync, strFromU8 } from 'fflate'
import init from 'manifold-3d'
import { defaults, makeBin, filename } from '../src/model.js'
import { bambu3MF, threeMF } from '../src/export.js'
import { validateProfile } from '../src/profile.js'

const executablePath = process.env.CHROMIUM_PATH || chromium.executablePath()
const skip = existsSync(executablePath)
  ? false
  : 'Install Chromium with npx playwright install chromium or set CHROMIUM_PATH'
const hosted = process.env.BIN_STUDIO_URL
const target = hosted || new URL('../bin-studio.html', import.meta.url).href

async function makeSampleBambuFiles() {
  const lib = await init()
  lib.setup()
  const solid = makeBin(lib, defaults)
  const checkSettings = JSON.parse(readFileSync('test/fixtures/check-settings.json', 'utf8'))
  const profile = validateProfile({
    sourceFile: 'team-x1c-bin.3mf',
    appMeta: { application: 'BambuStudio-02.08.01.55', version3mf: '1', clientVersion: '02.08.01.55' },
    projectSettings: {
      ...checkSettings,
      printer_settings_id: 'Bambu Lab X1 Carbon 0.4 nozzle',
      print_settings_id: '0.20mm Standard @BBL X1C',
      filament_settings_id: ['Bambu PLA Basic'],
      filament_type: ['PLA'],
      filament_colour: ['#F2754E'],
      curr_bed_type: 'Textured PEI Plate',
    },
    objectSettings: { extruder: '1', sparse_infill_density: '15%' },
    plateSettings: { curr_bed_type: 'Textured PEI Plate' },
  })
  return {
    profile,
    bambu: bambu3MF(solid, profile, filename(defaults)),
    plain: threeMF(solid),
  }
}

test(
  `${hosted ? 'Hosted' : 'Offline'} editor, themes, model downloads, Bambu print settings and saved print queue`,
  { skip },
  async (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'bin-studio-browser-'))
    t.after(() => rmSync(dir, { recursive: true, force: true }))
    const samples = await makeSampleBambuFiles()
    const bambuPath = join(dir, 'team-x1c-bin.3mf')
    const plainPath = join(dir, 'plain.3mf')
    writeFileSync(bambuPath, samples.bambu)
    writeFileSync(plainPath, samples.plain)

    const browser = await chromium.launch({ executablePath })
    t.after(() => browser.close())
    const page = await browser.newPage({ viewport: { width: 1280, height: 760 }, offline: !hosted })
    page.setDefaultTimeout(10000)
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    const response = await page.goto(target)
    if (hosted) {
      assert.equal(response.status(), 200)
      assert.ok(
        (await response.body()).equals(readFileSync('dist/index.html')),
        'Deployed build is out of date',
      )
      const apiRes = await page.request.get(new URL('/api/profile', hosted).href)
      assert.equal(apiRes.status(), 200)
      const apiJson = await apiRes.json()
      assert.equal(apiJson.shared, true)
      assert.ok('profile' in apiJson)
    }
    await page.waitForSelector('#download:enabled')
    assert.equal(await page.textContent('#remaining'), '92')
    const download = async (selector) => {
      const [dl] = await Promise.all([page.waitForEvent('download'), page.click(selector)])
      return { name: dl.suggestedFilename(), data: readFileSync(await dl.path()) }
    }
    const fit = async () =>
      assert.equal(
        await page.evaluate(() => {
          const els = [
            document.documentElement,
            ...document.querySelectorAll(
              'dialog[open],.inventory,.gridrow,aside,#quick,header,.section,#profileDetails,.profile-row',
            ),
          ]
          return els
            .filter((el) => el.scrollWidth > el.clientWidth + 1)
            .map((el) => el.className || el.tagName)
            .join(',')
        }),
        '',
      )
    await fit()

    const hasHostedProfile = (await page.textContent('#downloadExt')) === '3MF'
    const single = await download('#download')
    if (hasHostedProfile) {
      assert.match(single.name, /\.3mf$/)
      assert.ok(unzipSync(single.data)['Metadata/project_settings.config'])
    } else {
      assert.equal(single.data.length, 84 + 50 * single.data.readUInt32LE(80))
    }

    await page.click('#list')
    await page.keyboard.press('Shift+Tab')
    assert.equal(await page.evaluate(() => document.activeElement.id), 'batch')
    const pack = await download('#batch')
    const files = unzipSync(pack.data)
    assert.equal(Object.keys(files).length, 16)
    assert.deepEqual(Buffer.from(files[single.name]), single.data)
    const csv = await download('#csv')
    assert.deepEqual(Buffer.from(files[csv.name]), csv.data)
    assert.equal(strFromU8(csv.data).split('\r\n').length, 16)
    if (process.env.BIN_PACK_OUT) {
      for (const f of [pack, csv]) writeFileSync(join(process.env.BIN_PACK_OUT, f.name), f.data)
    }
    await page.locator('#items input').nth(1).fill('6')
    assert.equal(await page.textContent('#remaining'), '86')
    await page.keyboard.press('Escape')
    await page.waitForSelector('#sheet', { state: 'hidden' })
    assert.equal(await page.evaluate(() => document.activeElement.id), 'list')
    await page.click('#theme')
    await page.click('[aria-label="Columns"]')
    await page.locator('#split').press('ArrowRight')
    assert.equal(await page.textContent('#percent'), '55% from left')
    await page.click('#more')
    if (hasHostedProfile) {
      const stlModel = await download('#stlAlt')
      assert.match(stlModel.name, /55pct\.stl$/)
    } else {
      const model = await download('#threeMF')
      assert.match(model.name, /55pct\.3mf$/)
      assert.ok(unzipSync(model.data)['3D/3dmodel.model'])
    }
    await page.click('#add')
    await page.reload()
    await page.waitForSelector('#download:enabled')
    assert.equal(await page.getAttribute('html', 'data-theme'), 'light')
    assert.equal(await page.textContent('#remaining'), '87')

    if (!hosted) {
      // Test Print settings dialog upload, invalid file error, Bambu 3MF export, STL alt, 3MF batch pack, reload persistence, and removal.
      await page.click('#profileBtn')
      await page.waitForSelector('#profileDialog[open]')
      await page.setInputFiles('#profileFile', plainPath)
      await page.waitForSelector('#profileError:not([hidden])')
      assert.match(await page.textContent('#profileError'), /Bambu Studio print settings/)

      await page.setInputFiles('#profileFile', bambuPath)
      await page.waitForSelector('#profileDetails:not([hidden])')
      assert.equal(await page.isHidden('#profileError'), true)
      assert.match(await page.textContent('#profileDetails'), /Bambu Lab X1 Carbon 0\.4 nozzle/)
      assert.match(await page.textContent('#profileDetails'), /Bambu PLA Basic/)
      await fit()
      await page.click('#doneProfile')
      await page.waitForSelector('#profileDialog', { state: 'hidden' })

      assert.equal(await page.textContent('#downloadExt'), '3MF')
      assert.equal(await page.isVisible('#stageProfile'), true)
      const bambuDl = await download('#download')
      assert.match(bambuDl.name, /\.3mf$/)
      const bambuZip = unzipSync(bambuDl.data)
      assert.ok(bambuZip['3D/Objects/object_1.model'])
      assert.ok(bambuZip['Metadata/project_settings.config'])
      assert.match(strFromU8(bambuZip['Metadata/model_settings.config']), /sparse_infill_density" value="15%"/)

      await page.click('#more')
      const stlFallback = await download('#stlAlt')
      assert.match(stlFallback.name, /\.stl$/)
      assert.equal(stlFallback.data.length, 84 + 50 * stlFallback.data.readUInt32LE(80))

      await page.click('#list')
      assert.equal(await page.textContent('#batchLabel'), '3MF pack')
      const pack3mf = await download('#batch')
      const pack3mfFiles = unzipSync(pack3mf.data)
      assert.ok(Object.keys(pack3mfFiles).some((k) => k.endsWith('.3mf')))
      assert.ok(pack3mfFiles['2064-bin-list.csv'])
      await page.click('#close')
      await page.waitForSelector('#sheet', { state: 'hidden' })

      await page.reload()
      await page.waitForSelector('#download:enabled')
      assert.equal(await page.textContent('#downloadExt'), '3MF')

      await page.click('#stageProfile')
      await page.waitForSelector('#profileDialog[open]')
      await page.click('#clearProfile')
      await page.waitForSelector('#profileDetails', { state: 'hidden' })
      await page.click('#closeProfile')
      await page.waitForSelector('#profileDialog', { state: 'hidden' })
      assert.equal(await page.textContent('#downloadExt'), 'STL')
    }

    await page.fill('#h', '39')
    await page.press('#h', 'Enter')
    assert.equal(await page.locator('#heights .is-active').count(), 0)
    await page.click('[aria-label="Grid"]')
    assert.equal(await page.textContent('#cells'), '4 compartments')
    for (const width of [1280, 390, 320]) {
      await page.setViewportSize({ width, height: 844 })
      await fit()
      await page.click('#list')
      await fit()
      await page.click('#close')
      await page.waitForSelector('#sheet', { state: 'hidden' })
      await page.click('#profileBtn')
      await fit()
      await page.click('#closeProfile')
      await page.waitForSelector('#profileDialog', { state: 'hidden' })
      await page.click('#theme')
    }
    assert.deepEqual(errors, [])
  },
)

test(
  'Shared Bambu print profile syncs across separate browsers via /api/profile',
  { skip: skip || !!hosted },
  async (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'bin-studio-shared-'))
    t.after(() => rmSync(dir, { recursive: true, force: true }))
    const samples = await makeSampleBambuFiles()
    const bambuPath = join(dir, 'team-x1c-bin.3mf')
    writeFileSync(bambuPath, samples.bambu)

    let stored = null
    const html = readFileSync('dist/index.html')
    const server = createServer(async (req, res) => {
      if (req.url === '/' || req.url === '/index.html') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
        res.end(html)
        return
      }
      if (req.url === '/api/profile') {
        const headers = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }
        if (req.method === 'GET') {
          res.writeHead(200, headers)
          res.end(JSON.stringify({ profile: stored, shared: true }))
          return
        }
        if (req.method === 'PUT') {
          const chunks = []
          for await (const c of req) chunks.push(c)
          stored = validateProfile(JSON.parse(Buffer.concat(chunks).toString('utf8')))
          res.writeHead(200, headers)
          res.end(JSON.stringify({ profile: stored, shared: true }))
          return
        }
        if (req.method === 'DELETE') {
          stored = null
          res.writeHead(200, headers)
          res.end(JSON.stringify({ profile: null, shared: true }))
          return
        }
      }
      res.writeHead(404)
      res.end()
    })
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
    t.after(() => server.close())
    const url = `http://127.0.0.1:${server.address().port}/`

    const browser = await chromium.launch({ executablePath })
    t.after(() => browser.close())

    // Teammate 1 uploads a Bambu .3mf project
    const ctx1 = await browser.newContext({ viewport: { width: 1280, height: 760 } })
    const p1 = await ctx1.newPage()
    await p1.goto(url)
    await p1.waitForSelector('#download:enabled')
    assert.equal(await p1.textContent('#downloadExt'), 'STL')
    await p1.click('#profileBtn')
    await p1.setInputFiles('#profileFile', bambuPath)
    await p1.waitForSelector('#profileDetails:not([hidden])')
    assert.equal(await p1.textContent('#profileNote'), 'Shared with everyone on this site')
    await ctx1.close()

    // Teammate 2 opens the site in a completely fresh browser context
    const ctx2 = await browser.newContext({ viewport: { width: 1280, height: 760 } })
    const p2 = await ctx2.newPage()
    await p2.goto(url)
    await p2.waitForSelector('#download:enabled')
    await p2.waitForFunction(() => document.getElementById('downloadExt')?.textContent === '3MF')
    assert.match(await p2.textContent('#stageProfile'), /Bambu Lab X1 Carbon/)

    // Teammate 2 downloads a different bin size with Teammate 1's Bambu print settings
    await p2.click('[aria-label="Columns"]')
    const [dl] = await Promise.all([p2.waitForEvent('download'), p2.click('#download')])
    const data = readFileSync(await dl.path())
    const files = unzipSync(data)
    const cfg = JSON.parse(strFromU8(files['Metadata/project_settings.config']))
    assert.equal(cfg.printer_settings_id, 'Bambu Lab X1 Carbon 0.4 nozzle')
    assert.match(strFromU8(files['Metadata/model_settings.config']), /sparse_infill_density" value="15%"/)

    // Teammate 2 removes the shared profile
    await p2.click('#stageProfile')
    await p2.click('#clearProfile')
    await p2.waitForSelector('#profileDetails', { state: 'hidden' })
    await ctx2.close()

    // Teammate 3 sees default STL mode again
    const ctx3 = await browser.newContext({ viewport: { width: 1280, height: 760 } })
    const p3 = await ctx3.newPage()
    await p3.goto(url)
    await p3.waitForSelector('#download:enabled')
    assert.equal(await p3.textContent('#downloadExt'), 'STL')
    await ctx3.close()
  },
)

test(
  'Bed oversize notice adapts to 350 mm, 256 mm, and absent profiles without hiding drawer height warnings',
  { skip: skip || !!hosted },
  async (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'bin-studio-bed-warning-'))
    t.after(() => rmSync(dir, { recursive: true, force: true }))
    const lib = await init()
    lib.setup()
    const solid = makeBin(lib, defaults)
    const checkSettings = JSON.parse(readFileSync('test/fixtures/check-settings.json', 'utf8'))
    const writeProfile = (fileName, printer, printableArea) => {
      const profile = validateProfile({
        sourceFile: fileName,
        projectSettings: {
          ...checkSettings,
          printer_settings_id: printer,
          printable_area: printableArea,
        },
      })
      const filePath = join(dir, fileName)
      writeFileSync(filePath, bambu3MF(solid, profile, filename(defaults)))
      return filePath
    }
    const profile350Path = writeProfile('large-350.3mf', 'Voron 2.4 350', ['0x0', '350x0', '350x350', '0x350'])
    const profile256Path = writeProfile('x1c-256.3mf', 'Bambu Lab X1 Carbon 0.4 nozzle', [
      '0x0',
      '256x0',
      '256x256',
      '0x256',
    ])

    const browser = await chromium.launch({ executablePath })
    t.after(() => browser.close())
    const page = await browser.newPage({ viewport: { width: 1280, height: 760 }, offline: true })
    page.setDefaultTimeout(10000)
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    await page.goto(target)
    await page.waitForSelector('#download:enabled')

    await page.fill('#x', '7')
    await page.press('#x', 'Enter')
    await page.fill('#y', '2')
    await page.press('#y', 'Enter')
    assert.equal(await page.isHidden('#notice'), false)
    assert.equal(await page.textContent('#notice'), 'Oversize for a 256 mm bed. Check bed size.')

    await page.click('#profileBtn')
    await page.waitForSelector('#profileDialog[open]')
    await page.setInputFiles('#profileFile', profile350Path)
    await page.waitForSelector('#profileDetails:not([hidden])')
    await page.click('#doneProfile')
    await page.waitForSelector('#profileDialog', { state: 'hidden' })
    assert.equal(await page.isHidden('#notice'), true)

    await page.fill('#h', '70')
    await page.press('#h', 'Enter')
    assert.equal(await page.isHidden('#notice'), false)
    assert.equal(await page.textContent('#notice'), 'Check loaded drawer clearance above 62 mm.')

    await page.fill('#h', '42')
    await page.press('#h', 'Enter')
    assert.equal(await page.isHidden('#notice'), true)

    await page.click('#stageProfile')
    await page.waitForSelector('#profileDialog[open]')
    await page.setInputFiles('#profileFile', profile256Path)
    await page.waitForSelector('#profileDetails:not([hidden])')
    await page.click('#doneProfile')
    await page.waitForSelector('#profileDialog', { state: 'hidden' })
    assert.equal(await page.isHidden('#notice'), false)
    assert.equal(await page.textContent('#notice'), 'Oversize for the saved 256 × 256 mm bed. Check bed size.')

    await page.click('#stageProfile')
    await page.waitForSelector('#profileDialog[open]')
    await page.click('#clearProfile')
    await page.waitForSelector('#profileDetails', { state: 'hidden' })
    await page.click('#closeProfile')
    await page.waitForSelector('#profileDialog', { state: 'hidden' })
    assert.equal(await page.isHidden('#notice'), false)
    assert.equal(await page.textContent('#notice'), 'Oversize for a 256 mm bed. Check bed size.')
    assert.deepEqual(errors, [])
  },
)

for (const remove of [false, true]) {
  test(
    `Shared profile ${remove ? 'removal' : 'replacement'} between jobs preserves the active pack`,
    { skip: skip || !!hosted },
    async (t) => {
      const { profile } = await makeSampleBambuFiles()
      const browser = await chromium.launch({ executablePath })
      t.after(() => browser.close())
      const page = await browser.newPage()
      const errors = []
      page.on('pageerror', (error) => errors.push(error))
      await page.addInitScript((cached) => {
        localStorage.setItem('2064-bin-profile-v1', JSON.stringify(cached))
      }, profile)
      await page.route('http://localhost/', (route) => route.fulfill({ path: 'dist/index.html' }))
      const pending = Promise.withResolvers()
      await page.route('**/api/profile', pending.resolve)
      await page.goto('http://localhost/')
      await page.waitForSelector('#download:enabled')
      await page.click('#list')

      // Hold the second job at the batch loop's yield until the shared profile has rendered.
      await page.evaluate(() => {
        const schedule = window.setTimeout
        window.setTimeout = (callback, delay, ...args) => {
          if (delay === 5 && document.querySelector('#batch').textContent.includes('Building 2 /')) {
            window.setTimeout = schedule
            window.resumeBatch = callback
            return
          }
          return schedule(callback, delay, ...args)
        }
      })
      await page.click('#batch')
      await page.waitForFunction(() => !!window.resumeBatch)
      const replacement = remove ? null : structuredClone(profile)
      if (replacement) replacement.projectSettings.printer_settings_id = 'New printer'
      const route = await pending.promise
      await route.fulfill({ json: { shared: true, profile: replacement } })
      await page.waitForFunction(
        (removed) => {
          const stage = document.querySelector('#stageProfile')
          return removed ? stage.hidden : stage.textContent.includes('New printer')
        },
        remove,
        { timeout: 5000 },
      )
      assert.match(await page.innerText('#batch'), /Building 2 \//)
      const [download] = await Promise.all([page.waitForEvent('download'), page.evaluate(() => window.resumeBatch())])
      const files = unzipSync(readFileSync(await download.path()))
      const projects = Object.keys(files).filter((name) => name.endsWith('.3mf'))
      assert.equal(projects.length, 15)
      for (const name of projects) {
        const settings = JSON.parse(strFromU8(unzipSync(files[name])['Metadata/project_settings.config']))
        assert.equal(settings.printer_settings_id, profile.projectSettings.printer_settings_id)
      }
      assert.equal(await page.innerText('#batch'), remove ? 'STL pack' : '3MF pack')
      assert.equal(await page.isEnabled('#batch'), true)
      assert.deepEqual(errors, [])
    },
  )
}
