// Проверка готовой сборки по HTTP. Ключ --all дополнительно переснимает всю галерею.
import { withBrowser, wait } from '../../.agent-tasks/browser.mjs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import assert from 'node:assert/strict'

const root = resolve(process.argv[2] ?? 'tmp/bestiary')
const url = 'http://127.0.0.1:18848/'
const all = process.argv.includes('--all')
const site = join(root, 'site')
const shots = join(root, 'screenshots')
await mkdir(shots, { recursive: true })
const json = await (await fetch(url + 'book.json')).text()
assert.equal(json === await readFile(join(site, 'book.json'), 'utf8'), true, 'Открыта другая сборка')
const { cards, monsters, abilities } = JSON.parse(json)
const errors = []
for (const path of ['serve.mjs', '.env', 'api/session', 'assets/../book.json', 'assets/%2e%2e/.env']) {
  const response = await fetch(url + path, { method: path.includes('..') ? 'POST' : 'GET' })
  assert.equal(response.status, 404)
}

await withBrowser({ gpu: true, pageCount: 1, timeoutMs: 90000 }, async ({ pages: [page] }) => {
  const ev = (...args) => page.evaluate(...args)
  const click = selector => ev(s => document.querySelector(s).click(), selector)
  const choose = (selector, value) => ev((s, v) => {
    const field = document.querySelector(s)
    field.value = v
    field.dispatchEvent(new Event('input'))
    field.dispatchEvent(new Event('change'))
  }, selector, value)
  const waitFor = (test, ...args) => page.waitFor(test, { args, timeoutMs: 25000 })
  const ready = id => waitFor(key => {
    const { dataset } = document.querySelector('#model')
    return dataset.ready === 'true' && dataset.id === key
  }, id)
  const go = async id => { await ev(key => { location.hash = key }, id); await ready(id) }
  const screen = (width, height) => page.command('Emulation.setDeviceMetricsOverride', { width, height, mobile: width < 600, deviceScaleFactor: 1 })
  const snap = async name => {
    await ev('document.activeElement?.blur()')
    await wait(180)
    assert.equal(await ev('document.documentElement.scrollWidth <= innerWidth'), true, name)
    await page.screenshot(join(shots, name + '.png'), { fullPage: false })
  }
  await page.command('Network.enable')
  page.on('Runtime.exceptionThrown', e => errors.push(e.exceptionDetails.exception?.description))
  page.on('Runtime.consoleAPICalled', e => { if (e.type === 'error') errors.push(e.args.map(a => a.description || a.value)) })
  page.on('Network.requestWillBeSent', e => {
    // Учитываем запросы скриптов книги, исключая служебный трафик браузера.
    const app = e.initiator.stack?.callFrames.some(f => f.url.startsWith(url + 'app/'))
    if (app && e.request.url.startsWith('http') && !e.request.url.startsWith(url)) errors.push(new URL(e.request.url).origin)
  })
  page.on('Network.responseReceived', e => { if (e.response.url.startsWith(url) && e.response.status >= 400) errors.push(e.response.url) })
  await screen(1440, 940)
  await page.navigate(url + '#chuul')
  await ready('chuul')
  await ev('document.fonts.ready.then(() => true)')
  assert.equal(await ev('document.querySelectorAll("#list a").length'), cards.filter(c => !c.spoiler).length)
  assert.equal(await ev('document.querySelector("#model").dataset.key'), 'astohan-figure-chuul')
  assert.match(await ev('document.querySelector("#sheet").innerText'), /2d6\+4/)
  assert.deepEqual(await ev('[...document.querySelectorAll("#sheet .verified")].map(b=>b.parentElement.querySelector("a").firstChild.textContent.trim())'),
    ['Мультиатака','Клешня','Щупальца'])
  assert.equal(await ev('document.querySelectorAll("#sheet .reference").length'), 2)
  await snap('chuul')
  await click('#right')
  assert.equal(await ev('document.querySelector("#angle").textContent'), '51°')
  await click('#plus')
  assert.equal(await ev('document.querySelector("#zoom").textContent'), '1,25×')
  await click('#reset')
  assert.equal(await ev('document.querySelector("#angle").textContent'), '26°')
  await choose('#pose', 'attack')
  const before = await ev('Number(document.querySelector("#model").dataset.frames)')
  await click('#play')
  await waitFor(n => Number(document.querySelector('#model').dataset.frames) > n + 4, before)
  await click('#play')
  const stopped = await ev('document.querySelector("#model").dataset.frames')
  await wait(200)
  assert.equal(await ev('document.querySelector("#model").dataset.frames'), stopped)
  await choose('#phase', '63')
  assert.equal(await ev('document.querySelector("#phase").value'), '63')
  await snap('chuul-attack')
  await click('#play')
  await click('#sheet a[href="#ability/multiattack"]')
  await waitFor('document.querySelector(".variants a")')
  assert.equal(await ev('document.querySelector("#play").title'), 'Воспроизвести позу')
  assert.equal(await ev('document.querySelectorAll(".variants section").length'), abilities.find(s => s.id === 'multiattack').variants.filter(v => !monsters.find(m => m.id === v.monsterId).spoiler).length)
  await snap('abilities')
  await choose('#first', 'srd_5_2_1:tough-boss')
  await choose('#second', 'dnd_5e_2014:monster:chuul')
  assert.deepEqual(await ev('[...document.querySelectorAll(".variants section:not([hidden]) .carrier a")].map(a=>a.textContent).sort()'), ['Босс громил','Чууль'])
  await snap('comparison')
  await click('.variants a[href="#dnd_5e_2014:monster:chuul"]')
  await ready('chuul')
  await click('#skills')
  await waitFor('document.querySelector("#first")?.value === "srd_5_2_1:tough-boss"')
  await click('#browse')
  await ready('chuul')
  await click('#art')
  await snap('portrait')
  await click('#dismiss')
  await click('#quick a[href="#srd-tough-boss"]')
  await ready('srd-tough-boss')
  await snap('outlaws')
  await click('.trio [href="#srd-bandit-captain"]')
  await ready('srd-bandit-captain')
  await click('#forward')
  await ready('srd-bandit')
  await click('#note')
  await choose('#draft', 'Проверка заметок <b>текст</b>')
  await click('#dismiss')
  await click('#saved')
  assert.match(await ev('document.querySelector("#content").innerText'), /№ 96 Бандит.*<b>текст<\/b>/)
  await click('#dismiss')
  await click('#note')
  await choose('#draft','')
  await click('#mark')
  await click('#dismiss')
  await choose('#query','№ 86')
  assert.equal(await ev('document.querySelectorAll("#list a").length'), 1)
  await click('#list a')
  await ready('chuul')
  await click('#sheet [data-place]')
  assert.equal(await ev('document.querySelector("#where").value'), 'Озеро Двух Отражений')
  await click('#clear')
  for (const hidden of cards.filter(c => c.spoiler)) {
    for (const text of [hidden.name, '№ ' + hidden.number]) {
      await choose('#query', text)
      assert.equal(await ev('document.querySelectorAll("#list a").length'), 0, text)
    }
  }
  await click('#clear')
  for (const edition of ['dnd_5e_2014', 'srd_5_2_1']) {
    await choose('#chapter', edition)
    const ids = await ev('[...document.querySelectorAll("#list a")].map(a => a.hash.slice(1)).sort()')
    assert.deepEqual(ids, monsters.filter(m => m.edition === edition).map(m => m.id).sort())
  }
  await click('#clear')
  await go('wolf')
  await click('#sheet .editions a[href="#srd_5_2_1:wolf"]')
  await waitFor('document.querySelector("#sheet .editions b")?.textContent === "SRD 5.2.1"')
  await ready('wolf')
  await click('#skills')
  await waitFor('document.querySelector(".variants a")')
  await click('#browse')
  await ready('wolf')
  assert.equal(await ev('document.querySelector("#sheet .editions b").textContent'), 'SRD 5.2.1')
  await go('astohan-ares')
  await snap('king')
  await click('#gallery')
  await waitFor('document.querySelector(".gallery")')
  assert.equal(await ev('document.querySelectorAll(".gallery a").length'), cards.filter(c => !c.spoiler).length)
  await ev('document.querySelector("#spread").scrollTop = 0')
  await snap('gallery')
  await screen(390,844)
  await go('chuul')
  await snap('mobile')
  await click('#menu')
  await snap('mobile-index')
  await click('#close')
  await ev('location.hash = "astohan-sargat"')
  await waitFor('document.querySelector("#spread").innerText.includes("скрыта")')
  assert.equal(await ev('document.body.innerText.includes("Саргат")'), false)
  await click('#reveal')
  await ready('astohan-sargat')
  await click('#note')
  await choose('#draft', 'Закрытый лист')
  await click('#dismiss')
  await click('#reveal')
  await click('#saved')
  assert.equal(await ev('document.body.innerText.includes("Саргат")'), false)
  assert.equal(await ev('document.body.innerText.includes("Закрытый лист")'), false)
  await click('#dismiss')
  if (all) {
    await screen(1260, 830)
    await click('#reveal')
    await ready('astohan-sargat')
    const thumbs = {}, diagnostics = []
    const out = join(site, 'assets', 'bestiary')
    await mkdir(out, { recursive: true })
    for (const c of cards) {
      await go(c.id)
      const capture = await ev(() => {
        const canvas = document.querySelector('#model')
        const trim = document.createElement('canvas')
        trim.width = trim.height = 400
        const ctx = trim.getContext('2d')
        const scale = 400 / Math.max(canvas.width, canvas.height)
        const w = canvas.width * scale, h = canvas.height * scale
        ctx.drawImage(canvas, (400 - w) / 2, (400 - h) / 2, w, h)
        const { data } = ctx.getImageData(0, 0, 400, 400)
        let pixels = 0, border = 0
        for (let i = 3; i < data.length; i += 4) {
          if (data[i] < 30) continue
          pixels++
          const x = (i >> 2) % 400, y = Math.floor((i >> 2) / 400)
          if (x === 0 || y === 0 || x === 399 || y === 399) border++
        }
        return { key: canvas.dataset.key, source: canvas.dataset.source, pixels, border,
          name: document.querySelector('#name').textContent, data: trim.toDataURL('image/webp', .93).split(',')[1] }
      })
      const { data, ...meta } = capture
      assert.equal(meta.name, c.name)
      assert(meta.pixels > 250, c.id + ' — пустой кадр')
      assert.equal(meta.border, 0, c.id)
      const file = c.number + '.webp'
      await writeFile(join(out, file), Buffer.from(data, 'base64'))
      thumbs[c.id] = '/assets/bestiary/' + file
      diagnostics.push({ id: c.id, ...meta })
      if (c.number % 20 === 0) console.log(c.number, c.name, meta.key, errors.length)
      if (errors.length) assert.deepEqual(errors, [])
    }
    await writeFile(join(root, 'models.json'), JSON.stringify(diagnostics, null, 2))
    await writeFile(join(site, 'thumbnails.json'), JSON.stringify(thumbs))
  }
  assert.deepEqual(errors, [])
  console.log('Проверено', all ? cards.length : 'основное', '· листов', monsters.length, '· умений', abilities.length)
})
