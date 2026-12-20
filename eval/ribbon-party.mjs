// Проверка общей ленты через настоящий сервер с test-hooks и две учётные записи.
// Задать SKAZANIE_RUST_SERVER_BIN и DND_DATA_DIR со сборкой. Запуск из корня.
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { wait, withBrowser } from '../.agent-tasks/browser.mjs'
import { addPlayer, createCampaign, expectStatus, REPO_ROOT, setupAdmin, startTestServer } from '../test/kit/http.mjs'
import { cityState } from '../test/shared-world-spell-fixture.mjs'
import { materializeCatalogItem } from '../test/kit/fixtures.mjs'
import { frame, openParty, press, returnFromJournal, waitForParty } from './open-world-errands.mjs'
import { turnCamera } from './open-world-assault.mjs'

const output = resolve(REPO_ROOT, 'tmp/taste26/hud48/street', String(Date.now()))
await mkdir(output, { recursive: true })
console.log(output)
const code = 'CITY-RIBBON', heroes = ['mirta', 'runa']
const desktop = { width: 1440, height: 900 }, compact = { width: 1280, height: 720 }
const resize = (p, size) => p.command('Emulation.setDeviceMetricsOverride', { ...size, deviceScaleFactor: 1, mobile: false })
const snap = async (p, name) => {
  await wait(450)
  await p.screenshot(resolve(output, name + '.png'), { fullPage: false })
}
// Снимаем паузу в разговоре жителей, ничего не скрывая на странице.
async function cityShot(p, name) {
  await p.waitFor(frame => {
    const doc = document.querySelector(frame).contentDocument
    return ![...doc.body.children].some(el => !el.hidden && el.style.position === 'fixed' &&
      el.style.maxWidth.includes('265px') && el.textContent)
  }, { args: [frame], timeoutMs: 20000, label: 'Ратушная площадь без реплики' })
  await p.screenshot(resolve(output, name + '.png'), { fullPage: false })
}
const seen = (p, q) => p.evaluate(q => !!document.querySelector(q)?.getClientRects().length, q)
const cleanup = [], errors = [], sent = [], failures = []
const close = '[aria-label="Закрыть книгу заклинаний"]'
const scopes = '.spellbook-catalog nav[aria-label="Область каталога"]'
const key = (p, letter) => press(p, letter.toLowerCase(), 'Key' + letter, letter.charCodeAt(0))
const mode = (p, name) => p.waitFor((frame, name) => document.querySelector(frame)?.contentDocument.querySelector('#world')?.dataset.mode === name,
  { args: [frame, name], label: name, timeoutMs: 6500 })
const rows = p => p.evaluate(() => Number(document.querySelector('.turn-rail').dataset.rows))
const lock = '.hud-panel-tools button[aria-pressed]'
const prefs = p => p.evaluate(lock => [document.querySelector('.turn-rail')?.dataset.rows, document.querySelector(lock)?.ariaPressed], lock)
async function book(p, name) {
  await key(p, 'K')
  await p.waitForSelector(scopes, { timeoutMs: 5000 })
  const covered = await p.evaluate(() => [...document.querySelectorAll('.spellbook-catalog-header h1,.spellbook-catalog-header button')].filter(el => {
    const r = el.getBoundingClientRect()
    return !el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + 4))
  }).map(el => el.innerText))
  if (covered.length) failures.push([name, 'Перекрыта шапка книги', covered])
  const scope = await p.evaluate(q => document.querySelector(q).innerText, scopes)
  console.log(name, scope)
  await p.click(scopes + ' button:first-child')
  await snap(p, name)
  return scope
}
async function aim(p) {
  const tile = '[data-tile-id="fireball"]:enabled'
  if (!await seen(p, tile)) await p.click('[data-deck="magic"]')
  await p.waitForSelector(tile)
  await p.click(tile)
  await p.waitFor(frame => document.querySelector(frame).contentDocument.querySelector('#world')?.dataset.casting === 'fireball',
    { args: [frame], label: 'Прицел Огненного шара', timeoutMs: 6000 })
}
try {
  const server = await startTestServer({ after: fn => cleanup.push(fn) }, {
    storagePrefix: 'skazanie-ribbon-', env: { DND_DATA_DIR: process.env.DND_DATA_DIR || REPO_ROOT },
    dice: { rules: [{ actor: '^mirta$', purpose: '^initiative$', sides: 20, value: 'max' }] },
  })
  const { client: admin } = await setupAdmin(server)
  const state = await cityState(code)
  const cantrips = ['fire-bolt', 'mage-hand', 'light', 'ray-of-frost']
  const prepared = ['magic-missile', 'mage-armor', 'burning-hands', 'thunderwave', 'misty-step', 'shatter', 'scorching-ray', 'fireball', 'web']
  const known = [...cantrips, ...prepared, 'shield', 'sleep', 'invisibility', 'fly', 'lightning-bolt']
  Object.assign(state.players[0], { character: 'Мирта', knownSpellIds: known, preparedSpellIds: prepared,
    species: 'Эльф', abilityGeneration: { speciesOptionId: 'elf' }, appearanceV1: {
      version: 1, heightCm: 170, face: 'oval', hair: 'long', beard: 'none', build: 'slim',
      skinTone: 'porcelain', hairColor: 'white', eyeColor: 'blue',
    } })
  Object.assign(state.players[1], { character: 'Руна', characterClass: 'sorcerer', species: 'Человек',
    knownSpellIds: [...cantrips, 'minor-illusion', 'magic-missile', 'burning-hands', 'shatter', 'scorching-ray', 'fireball', 'misty-step'],
    preparedSpellIds: [], inventory: [await materializeCatalogItem('srd_5_2_1:component-pouch', { id: 'guest-pouch', quantity: 1 })] })
  state.players[1].abilities.cha = 18
  state.mechanics.positions.mirta.world.z = 219
  state.mechanics.resources.mirta.spell_slots_1 = { current: 4, max: 4 }
  state.mechanics.resources.runa = structuredClone(state.mechanics.resources.mirta)
  await createCampaign(admin, { code, state })
  const clients = await Promise.all(heroes.map(async name => (await addPlayer(server, admin, code, { heroIds: [name] })).client))
  const room = async i => expectStatus(await clients[i].get('/api/rooms/' + code)).state
  const wizard = async () => (await room(0)).players.find(hero => hero.id === 'mirta')
  await withBrowser({ gpu: true, pageCount: 2, timeoutMs: 90000, windowSize: desktop }, async ({ pages }) => {
    const [page, guest] = pages
    for (const i of [1, 0]) {
      const p = pages[i]
      await resize(p, desktop)
      await openParty(p, server.baseUrl, code, heroes[i], clients[i], errors)
      p.on('Network.requestWillBeSent', ({ request }) => {
        if (request.method !== 'POST') return
        const path = new URL(request.url).pathname
        if (!path.startsWith('/api/campaigns/' + code + '/')) return
        const cmd = request.postData && path.endsWith('/commands') ? JSON.parse(request.postData).command : null
        sent.push({ i, path, command: cmd?.command_type, actor: cmd?.actor_id })
      })
      await turnCamera(p, true, false, i)
      await wait(700)
    }
    const test = async (title, fn) => {
      try { await fn(); console.log('Пройдено', title) }
      catch (error) {
        failures.push([title, error.message])
        console.log('Ошибка', title, error.message, sent.slice(-3))
        for (const [i, p] of pages.entries()) {
          await snap(p, 'error-' + title + '-' + i).catch(() => {})
          if (await seen(p, close)) await p.click(close)
        }
      }
    }
    await cityShot(page, 'city-1440')
    await resize(page, compact)
    await wait(600)
    await cityShot(page, 'city-1280')
    await test('compact-book', async () => {
      await book(page, 'book-1280')
      await page.click(close)
      await page.waitFor(() => !document.querySelector('.spellbook-catalog'))
    })
    await resize(page, desktop)
    await wait(700)
    const otherPrefs = await prefs(guest)
    let choice
    await test('layout', async () => {
      const initial = await rows(page)
      await page.click('[aria-label="' + (initial > 2 ? 'Убрать ряд' : 'Добавить ряд') + '"]')
      await page.click(lock)
      choice = await prefs(page)
      console.log('Настройки', choice, otherPrefs)
      assert.notEqual(await rows(page), initial)
      assert.deepEqual(await prefs(guest), otherPrefs)
      await snap(page, 'layout')
    })
    await test('map', async () => {
      await key(page, 'M')
      await mode(page, 'overview')
      await wait(1200)
      await snap(page, 'overview')
      await key(page, 'M')
      await mode(page, 'walk')
      await wait(1200)
    })
    await test('board', async () => {
      await page.click('.world-more-button')
      await snap(page, 'more')
      await page.click('.world-board-return')
      await page.waitForSelector('.open-world-entry:enabled')
      await snap(page, 'board')
      await returnFromJournal(page, 'mirta')
      await turnCamera(page, true, false, 0)
      assert.deepEqual(await prefs(page), choice)
    })
    await test('turns', async () => {
      const button = '.field-turn .end-turn-hotbar'
      await key(page, 'B')
      await guest.waitForSelector(button + ':disabled')
      await page.waitForSelector('.field-stop')
      assert.equal((await room(1)).mechanics.world_turns.actor_id, 'mirta')
      await Promise.all([snap(page, 'my-turn'), snap(guest, 'other-turn')])
      await page.click(button)
      await guest.waitForSelector(button + ':enabled')
      assert.equal((await room(0)).mechanics.world_turns.actor_id, 'runa')
      await snap(guest, 'guest-turn')
      await guest.click('.field-stop')
      await page.waitFor(() => !document.querySelector('.field-stop'))
      assert.ok(!(await room(0)).mechanics.world_turns)
    })
    await test('sorcerer', async () => {
      const title = await book(guest, 'sorcerer')
      assert.doesNotMatch(title, /Подготовка/)
      await guest.click(close)
      await aim(guest)
      await snap(guest, 'sorcerer-aim')
      await press(guest, 'Escape', 'Escape', 27)
    })
    let changed
    await test('wizard', async () => {
      const before = (await room(0)).mechanics.resources.mirta
      const title = await book(page, 'wizard')
      assert.match(title, /Подготовка 9\/9/)
      await page.click(scopes + ' button:nth-child(2)')
      await snap(page, 'preparation')
      const pick = '.spellbook-prepare[aria-pressed=false]'
      await page.evaluate(q => document.querySelector(q).scrollIntoView({ block: 'center' }), pick)
      await wait(350)
      await page.click(pick)
      await page.waitForSelector('.spellbook-replace')
      await snap(page, 'replace')
      await page.click('.spellbook-replace button:nth-of-type(2)')
      await page.waitFor(() => document.querySelector('.spellbook-feedback')?.textContent.includes('Подготовлено'),
        { label: 'Замена сохранена', timeoutMs: 6500 })
      await snap(page, 'prepared')
      changed = (await wizard()).preparedSpellIds
      assert.deepEqual((await room(0)).mechanics.resources.mirta, before)
      console.log('В книге', changed)
      assert.equal(changed.length, 9)
      assert.equal(changed.filter(s => !prepared.includes(s)).length, 1)
      await page.click(close)
    })
    await test('reload', async () => {
      await page.command('Page.reload', { ignoreCache: true })
      await waitForParty(page, 'mirta')
      await turnCamera(page, true, false, 0)
      await wait(1200)
      await snap(page, 'reload')
      assert.deepEqual(await prefs(page), choice)
      assert.deepEqual((await wizard()).preparedSpellIds, changed)
      await book(page, 'book-reloaded')
      await page.click(close)
    })
    await test('battle', async () => {
      await aim(page)
      const point = { x: 540, y: 465 }
      await page.command('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point })
      await snap(page, 'fireball')
      for (const type of ['mousePressed', 'mouseReleased']) {
        await page.command('Input.dispatchMouseEvent', { type, ...point, button: 'left', clickCount: 1 })
      }
      const accept = '.travel-vote[data-world-assault=true] [data-vote=accept]:enabled'
      await guest.waitForSelector(accept)
      await guest.click(accept)
      await page.waitForSelector('.open-world-party[data-combat=true]')
      await wait(4500)
      await Promise.all([snap(page, 'battle'), snap(guest, 'battle-guest')])
      assert.deepEqual(await prefs(page), choice)
      assert.deepEqual(await prefs(guest), otherPrefs)
    })
    assert.ok(sent.every(r => !r.actor || r.actor === heroes[r.i]))
    console.log('Запросы', sent, failures)
    await writeFile(resolve(output, 'checks.json'), JSON.stringify({ sent, errors, failures, changed, choice, otherPrefs }, null, 2))
    assert.deepEqual(errors, [])
    assert.deepEqual(failures, [])
  })
} finally { for (const fn of cleanup.reverse()) await fn() }
