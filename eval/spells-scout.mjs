// Из корня с test-hooks, SKAZANIE_RUST_SERVER_BIN и готовым dist. --record сохраняет кадры.
import { returnToBoard } from './return-to-board.mjs'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { wait, withBrowser } from '../.agent-tasks/browser.mjs'
import { addPlayer, createCampaign, expectStatus, REPO_ROOT, setupAdmin, startTestServer } from '../test/kit/http.mjs'
import { createCampaignState, materializeCatalogItem } from '../test/kit/fixtures.mjs'

const out = resolve(REPO_ROOT, 'tmp/scout-proof', String(Date.now()))
mkdirSync(out, { recursive: true })
console.log(out)
const cleanup = []
const code = 'SCOUT-DEMO'
const spells = ['find-familiar', 'arcane-eye', 'leomund-s-tiny-hut']
try {
  const server = await startTestServer({ after: fn => cleanup.push(fn) }, {
    storagePrefix: 'skazanie-scout-', env: { DND_DATA_DIR: resolve(process.env.DND_DATA_DIR || REPO_ROOT) },
  })
  const { client: admin } = await setupAdmin(server)
  const inventory = await Promise.all(['component-pouch', 'material-familiar-incense'].map(id =>
    materializeCatalogItem('srd_5_2_1:' + id, { id, quantity: 1 })))
  const state = await createCampaignState({ code, worldTemplateId: 'astohan-plains', campaignMode: 'adventure', rulesetId: 'dnd_5e_2014',
    players: [
      { id: 'mira', character: 'Мира', characterClass: 'wizard', level: 9, hp: 42, maxHp: 42, abilities: { int: 18, con: 14, wis: 12, dex: 16, cha: 10, str: 8 },
        knownSpellIds: spells, preparedSpellIds: spells, inventory },
      { id: 'lev', character: 'Лев', characterClass: 'fighter', level: 9, hp: 70, maxHp: 70, inventory: [] },
    ] })
  delete state.ares_departure_required
  await createCampaign(admin, { code, state })
  const { client } = await addPlayer(server, admin, code, { heroIds: ['mira'] })
  const { client: other } = await addPlayer(server, admin, code, { heroIds: ['lev'] })
  const room = async (viewer = client) => expectStatus(await viewer.get('/api/rooms/' + code)).state
  const initial = await room()
  const caster = initial.players.find(p => p.id === 'mira')
  const near = initial.scene.cells.filter(p => p.type === 'floor' && p.revealed && Math.hypot(p.x - caster.x, p.y - caster.y) <= 2
    && ![...initial.players, ...initial.enemies].some(a => a.x === p.x && a.y === p.y))
  assert.ok(near.length >= 2, 'Нужны две свободные точки для разведки')
  const cell = ({ x, y }) => ({ x, y })
  let origin = server.baseUrl
  if (process.argv.includes('--dev')) {
    process.env.AGENT_PORT = new URL(server.baseUrl).port
    const vite = await (await import('vite')).createServer({ cacheDir: 'tmp/spell-wave/scout-vite-cache',
      server: { host: '127.0.0.1', port: 0, watch: null, hmr: false } })
    await vite.listen()
    cleanup.push(() => vite.close())
    origin = new URL(vite.resolvedUrls.local[0]).origin
  }
  await withBrowser({ gpu: true, pageCount: 1, timeoutMs: 90000, windowSize: { width: 1440, height: 900 } }, async browser => {
    const page = browser.page(0)
    page.on('Runtime.exceptionThrown', ({ exceptionDetails }) => console.log(exceptionDetails.exception?.description ?? exceptionDetails.text))
    console.log('Браузер готов')
    const split = client.cookie.indexOf('=')
    let owlLoaded = false
    page.on('Network.responseReceived', ({ response }) => {
      if (new URL(response.url).pathname.endsWith('/scouts/owl.glb') && response.status === 200) owlLoaded = true
    })
    await page.command('Network.enable')
    await page.command('Network.setCookie', { name: client.cookie.slice(0, split), value: client.cookie.slice(split + 1), url: origin, httpOnly: true })
    await page.command('Page.addScriptToEvaluateOnNewDocument', { source: "if (window === top) localStorage.setItem('skazanie-audience:SCOUT-DEMO:mira', '1')" })
    const frames = []
    const record = process.argv.includes('--record')
    page.on('Page.screencastFrame', ({ data, metadata, sessionId }) => {
      writeFileSync(resolve(out, frames.length + '.jpg'), Buffer.from(data, 'base64'))
      frames.push(metadata.timestamp)
      void page.command('Page.screencastFrameAck', { sessionId }).catch(() => {})
    })
    const click = async label => {
      const match = text => Array.from(document.querySelectorAll('.scout-panel button')).find(el => el.innerText.trim() === text && !el.disabled && el.offsetWidth)?.click()
      await page.waitFor(text => Array.from(document.querySelectorAll('.scout-panel button')).some(el => el.innerText.trim() === text && !el.disabled && el.offsetWidth), { args: [label], label })
      await page.evaluate(match, label)
      await wait(800)
    }
    const snap = async name => page.screenshot(resolve(out, name + '.png'), { fullPage: false })
    try {
      await page.navigate(origin + '/?room=' + code, { timeoutMs: 90000 })
      await wait(3000)
      console.log('Вход в комнату', await page.evaluate(() => document.body.innerText.slice(0, 170)))
      await page.waitForSelector('.scout-panel', { timeoutMs: 45000 })
      await wait(1400)
      if (record) await page.command('Page.startScreencast', { format: 'jpeg', quality: 90, everyNthFrame: 1 })
      const castAt = async (label, position) => {
        await click('Разведка и укрытие')
        await click(label)
        const selector = '.scout-panel [aria-label="Сотворить в точке ' + position.x + ', ' + position.y + '"]'
        await page.waitForSelector(selector)
        await page.click(selector)
        await wait(1200)
      }
      await castAt('Поиск фамильяра', near[0])
      const before = (await room()).scouts.find(s => s.spellId === 'find-familiar')
      assert.ok(before.world, 'В мире отсутствуют координаты совы')
      for (let attempt = 0; !owlLoaded && attempt < 50; ++attempt) await wait(200)
      assert.ok(owlLoaded, 'Не получена модель совы')
      await wait(900)
      await snap('01-spirit')
      await click('Смотреть глазами фамильяра')
      await page.waitForSelector('.scout-grid [data-open=true]')
      await snap('02-familiar')
      const destination = near.find((p, i) => i > 1 && p.x !== near[0].x) ?? near[1]
      await page.click('.scout-grid [aria-label="Точка ' + destination.x + ', ' + destination.y + '"]')
      await wait(1400)
      const after = (await room()).scouts.find(s => s.spellId === 'find-familiar')
      assert.deepEqual(cell(after), cell(destination))
      assert.notDeepEqual(before.world, after.world)
      await snap('02b-flight')
      await click('К герою')
      await castAt('Магический глаз', near[1])
      await page.waitForSelector('.scout-grid [data-open=true]')
      await snap('03-eye')
      await page.click('.scout-grid [aria-label="Точка ' + near[0].x + ', ' + near[0].y + '"]')
      await wait(1000)
      const eye = (await room()).scouts.find(s => s.spellId === 'arcane-eye')
      assert.notDeepEqual(cell(eye), cell(near[1]))
      await snap('04-eye-moved')
      await click('К герою')
      assert.ok(((await room(other)).scouts ?? []).every(s => !s.cells && s.spellId === spells[2]))
      await click('Разведка и укрытие')
      await click('Леомундова хижина')
      await click('Поставить хижину')
      await wait(1000)
      assert.ok((await room()).scouts.some(s => s.spellId === spells[2]))
      await snap('05-dome')
      await returnToBoard(page)
      await wait(1400)
      await page.evaluate(() => Array.from(document.querySelectorAll('button')).find(b => b.innerText.trim() === 'Готово' && b.offsetWidth)?.click())
      await wait(1800)
      await snap('06-map')
    } catch (error) {
      console.log(await page.evaluate(() => document.querySelector('.scout-panel')?.innerText))
      await snap('failed')
      throw error
    } finally {
      if (record) await page.command('Page.stopScreencast')
      writeFileSync(resolve(out, 'frames.json'), JSON.stringify(frames))
      if (frames.length > 1) {
        const timeline = frames.map((stamp, i) => 'file ' + i + '.jpg\nduration ' + Math.min(.25, Math.max(.001, (frames[i + 1] ?? stamp + .05) - stamp)).toFixed(6))
        writeFileSync(resolve(out, 'scout.ffconcat'), 'ffconcat version 1.0\n' + timeline.join('\n') + '\n')
        execFileSync('ffmpeg', ['-hide_banner','-loglevel','error','-y','-f','concat','-i','scout.ffconcat','-an','-vf','fps=24,pad=ceil(iw/2)*2:ceil(ih/2)*2','-c:v','libx264','-threads','3','-preset','veryfast','-crf','18','-pix_fmt','yuv420p','-movflags','+faststart','scout.mp4'], { cwd: out, windowsHide: true })
      }
    }
  })
} finally { for (const fn of cleanup.reverse()) await fn() }
