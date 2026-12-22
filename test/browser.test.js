import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { unzipSync, strFromU8 } from 'fflate'

const executablePath = process.env.CHROMIUM_PATH || chromium.executablePath()
const skip = existsSync(executablePath)
  ? false
  : 'Install Chromium with npx playwright install chromium or set CHROMIUM_PATH'
const hosted = process.env.BIN_STUDIO_URL
const target = hosted || new URL('../bin-studio.html', import.meta.url).href
test(
  `${hosted ? 'Hosted' : 'Offline'} editor, themes, model downloads and saved print queue`,
  { skip },
  async (t) => {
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
    }
    await page.waitForSelector('#download:enabled')
    assert.equal(await page.textContent('#remaining'), '92')
    const download = async (selector) => {
      const [dl] = await Promise.all([page.waitForEvent('download'), page.click(selector)])
      return { name: dl.suggestedFilename(), data: readFileSync(await dl.path()) }
    }
    const single = await download('#download')
    assert.equal(single.data.length, 84 + 50 * single.data.readUInt32LE(80))
    const fit = async () =>
      assert.equal(
        await page.evaluate(() => {
          const els = [
            document.documentElement,
            ...document.querySelectorAll('dialog[open],.inventory,.gridrow,aside,#quick,header,.section'),
          ]
          return els
            .filter((el) => el.scrollWidth > el.clientWidth + 1)
            .map((el) => el.className || el.tagName)
            .join(',')
        }),
        '',
      )
    await fit()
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
    await page.waitForSelector('dialog', { state: 'hidden' })
    assert.equal(await page.evaluate(() => document.activeElement.id), 'list')
    await page.click('#theme')
    await page.click('[aria-label="Columns"]')
    await page.locator('#split').press('ArrowRight')
    assert.equal(await page.textContent('#percent'), '55% from left')
    await page.click('#more')
    const model = await download('#threeMF')
    assert.match(model.name, /55pct\.3mf$/)
    assert.ok(unzipSync(model.data)['3D/3dmodel.model'])
    await page.click('#add')
    await page.reload()
    await page.waitForSelector('#download:enabled')
    assert.equal(await page.getAttribute('html', 'data-theme'), 'light')
    assert.equal(await page.textContent('#remaining'), '87')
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
      await page.waitForSelector('dialog', { state: 'hidden' })
      await page.click('#theme')
    }
    assert.deepEqual(errors, [])
  },
)
