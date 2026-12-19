// Настоящая партия в Штормберге. Запуск из корня с SKAZANIE_RUST_SERVER_BIN и DND_DATA_DIR.
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { withBrowser, wait } from '../.agent-tasks/browser.mjs'
import { addPlayer, createCampaign, expectStatus, REPO_ROOT, setupAdmin, startTestServer } from '../test/kit/http.mjs'
import { readJournal } from '../test/kit/journal.mjs'
import { city, cityState } from '../test/shared-world-spell-fixture.mjs'
import { demoBrowser } from './spells-demo-browser.mjs'
import { frame, openParty, press } from './open-world-errands.mjs'
import { prepareWeapon, turnCamera, attack } from './open-world-assault.mjs'

const output = resolve(REPO_ROOT, 'tmp/taste26/street-tactics', String(Date.now()))
await mkdir(output, { recursive: true })
console.log(output)
const code = 'CITY-TACTICS', heroes = ['mirta', 'runa']
const size = { width: 1440, height: 900 }
const snap = (page, name) => page.screenshot(resolve(output, name + '.png'), { fullPage: false })
const text = (page, selector = hint) => page.evaluate(q => document.querySelector(q)?.innerText, selector)
const shown = (page, selector) => page.evaluate(q => !!document.querySelector(q)?.getClientRects().length, selector)
const cleanup = [], errors = [], sent = [], report = {}
const hide = '.action-tile.hide-action'
const hint = '.combat-threat-hint'
const removed = '.combat-tactics,.world-ambush,.ambush-panel,.tactic-pins'
const focus = page => page.evaluate(frame => document.querySelector(frame).contentWindow.focus(), frame)
const alt = (page, down) => page.command('Input.dispatchKeyEvent', {
  type: down ? 'keyDown' : 'keyUp', key: 'Alt', code: 'AltLeft', windowsVirtualKeyCode: 18,
  modifiers: down ? 1 : 0,
})
const layer = page => page.evaluate(frame => {
  const w = document.querySelector(frame).contentWindow
  const d = w.document.querySelector('#world').dataset
  return { marks: w.document.querySelectorAll('.world-highlights [data-highlight]').length,
    airborne: d.airborne, crouched: !!w.partyState.hero.crouched, guides: d.combatGuides,
    cells: w.partyState.combat?.guides?.threat?.length ?? 0 }
}, frame)

async function walkAndHide(guest, room) {
  const dir = resolve(output, 'roam')
  await mkdir(dir)
  const video = demoBrowser(guest, dir)
  const jump = '[data-tile-id="field-jump"]'
  await guest.waitForSelector(jump + ':enabled')
  await guest.waitForSelector(hide + ':enabled')
  const initial = await room(1)
  await snap(guest, 'before')
  await video.start()
  try {
    await focus(guest)
    await alt(guest, true)
    await wait(900)
    const labels = await layer(guest)
    console.log('Осмотр', labels)
    await snap(guest, 'inspect')
    await alt(guest, false)
    await wait(350)
    assert.ok(labels.marks > 0 && !labels.cells)
    assert.equal((await layer(guest)).marks, 0)
    await guest.click(jump)
    await wait(550)
    await snap(guest, 'jump-aim')
    for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) {
      await guest.command('Input.dispatchMouseEvent', { type, x: 745, y: 635, button: 'left', clickCount: 1 })
    }
    await guest.waitFor(frame => document.querySelector(frame).contentDocument.querySelector('#world').dataset.airborne === 'true',
      { args: [frame], timeoutMs: 2000, label: 'Прыжок с ленты' })
    await wait(220)
    await snap(guest, 'jump')
    await wait(1450)
    const position = s => s.mechanics.positions.runa.world
    const landed = position(await room(1))
    console.log('Прыжок', position(initial), landed, sent)
    assert.notDeepEqual(landed, position(initial))
    assert.ok(sent.some(r => r.i === 1 && r.command === 'MoveActor' && r.jump))
    await focus(guest)
    const key = { code: 'KeyW', key: 'w', windowsVirtualKeyCode: 87 }
    await guest.command('Input.dispatchKeyEvent', { type: 'keyDown', ...key })
    await wait(450)
    await guest.command('Input.dispatchKeyEvent', { type: 'keyUp', ...key })
    await wait(1450)
    const walked = position(await room(1))
    report.travel = [position(initial), landed, walked]
    assert.ok(walked.z < landed.z)
    assert.ok(sent.some(r => r.i === 1 && r.command === 'MoveActor' && !r.jump))
    await snap(guest, 'standing')
    await press(guest, 'c', 'KeyC', 67)
    await guest.waitForSelector(hide + '[data-hidden=true]:disabled')
    await wait(1150)
    await snap(guest, 'hidden')
    const result = await room(1)
    report.hide = await guest.evaluate(q => {
      const button = document.querySelector(q)
      return [button.ariaLabel, button.title]
    }, hide)
    console.log('Скрытность', report.hide, await layer(guest))
    assert.match(report.hide.join(' '), /Скрыт/)
    assert.doesNotMatch(await text(guest, 'body'), /\bHidden\b/)
    assert.ok(result.mechanics.conditions.runa.some(c => c.id === 'hidden'))
    assert.ok((await layer(guest)).crouched)
    assert.equal(sent.filter(c => c.action === 'hide' && c.i === 1 && c.actor === 'runa').length, 1)
    assert.ok(!result.mechanics.combat?.active)
  } finally { await video.finish('roam.mp4') }
}

async function threatCheck(page, guest, room) {
  const active = await room(0)
  const start = sent.length
  assert.ok(active.enemies.some(e => e.alive && /дозор|страж|Густав/i.test(e.name)))
  report.enemies = active.enemies.map(enemy => ({ name: enemy.name, fields: Object.keys(enemy) }))
  for (const e of active.enemies) for (const key of ['armor', 'armor_class', 'ac', 'attack_profile', 'action_profiles']) assert.ok(!Object.hasOwn(e, key), key)
  await focus(page)
  await wait(550)
  await snap(page, 'fight')
  assert.ok(await page.evaluate(frame => document.activeElement === document.querySelector(frame), frame))
  await alt(page, true)
  try {
    await wait(1000)
    await Promise.all([snap(page, 'threat'), snap(guest, 'witness')])
    report.threat = await text(page, hint)
    const street = await layer(page)
    console.log('Угроза на поле', report.threat, street)
    assert.match(report.threat ?? '', /Угроза.*Нильс/)
    assert.match(report.threat, /скорость неизвестна/i)
    assert.match(report.threat, /дальн.*неизвестна/i)
    assert.doesNotMatch(report.threat, /КД|арсенал|attack_profile|undefined|NaN/u)
    assert.ok(street.cells > 0 && street.guides.includes('threat'))
    assert.ok(!await shown(guest, hint) && !(await layer(guest)).cells)
  } finally { await alt(page, false) }
  await wait(650)
  await snap(page, 'closed')
  assert.ok(!await shown(page, hint) && !(await layer(page)).cells)
  // Через портрет противника проверяем Alt в основном документе и смену цели.
  const guard = active.enemies.find(e => e.alive && /дозор|страж|Густав/i.test(e.name))
  const portrait = '.initiative-ribbon.combat button[aria-label*="' + guard.name + '"]'
  await page.waitForSelector(portrait)
  await page.click(portrait)
  await wait(450)
  await alt(page, true)
  try {
    await wait(900)
    await snap(page, 'guard')
    report.guard = await text(page, hint)
    console.log('Угроза по портрету', report.guard)
    assert.ok(report.guard?.includes(guard.name))
    assert.ok((await layer(page)).cells > 0)
    assert.ok(!await shown(guest, hint) && !(await layer(guest)).cells)
  } finally { await alt(page, false) }
  await wait(500)
  assert.ok(!await shown(page, hint) && !(await layer(page)).cells)
  assert.ok(!await shown(page, removed))
  assert.deepEqual(sent.slice(start), [])
  const after = await room(0)
  assert.equal(after.state_version, active.state_version)
  assert.deepEqual(after.mechanics.positions, active.mechanics.positions)
  assert.deepEqual(after.mechanics.combat.action_economy, active.mechanics.combat.action_economy)
}
try {
  const server = await startTestServer({ after: fn => cleanup.push(fn) }, {
    storagePrefix: 'skazanie-street-tactics-', env: { DND_DATA_DIR: process.env.DND_DATA_DIR || REPO_ROOT },
    dice: { rules: [{ actor: '^runa$', purpose: '^combat_hide$', sides: 20, value: 'max' },
      { actor: '^mirta$', purpose: '^initiative$', sides: 20, value: 'max' },
      { sides: 20, value: 'min' }] },
  })
  const { client: admin } = await setupAdmin(server)
  const state = await cityState(code)
  await prepareWeapon(state)
  Object.assign(state.players[0], { character: 'Мирта', characterClass: 'rogue', knownSpellIds: [], preparedSpellIds: [] })
  state.players[1].character = 'Руна'
  state.mechanics.positions['astohan-stormberg-palace-0-resident-5'] = { world: { location_id: city, x: 1107, z: 214 } }
  await createCampaign(admin, { code, state })
  const clients = await Promise.all(heroes.map(async name => (await addPlayer(server, admin, code, { heroIds: [name] })).client))
  const room = async i => expectStatus(await clients[i].get('/api/rooms/' + code)).state
  await withBrowser({ gpu: true, pageCount: 2, timeoutMs: 90000, windowSize: size }, async ({ pages }) => {
    const [page, guest] = pages
    try {
      for (const i of [1, 0]) {
        const p = pages[i]
        await p.command('Emulation.setDeviceMetricsOverride', { ...size, deviceScaleFactor: 1, mobile: false })
        await openParty(p, server.baseUrl, code, heroes[i], clients[i], errors)
        await turnCamera(p, false, true, i)
        p.on('Network.requestWillBeSent', ({ request }) => {
          if (request.method !== 'POST') return
          const path = new URL(request.url).pathname
          if (!path.startsWith('/api/')) return
          const cmd = request.postData && path.endsWith('/commands') ? JSON.parse(request.postData).command : null
          sent.push({ i, path, command: cmd?.command_type, actor: cmd?.actor_id, action: cmd?.action_id, jump: cmd?.world_walk?.path?.some(p => p.jump) })
        })
        await wait(700)
      }
      for (const p of pages) assert.ok(!await shown(p, removed))
      await walkAndHide(guest, room)
      await snap(page, 'companion')
      await page.waitForSelector(hide + ':enabled')
      const video = demoBrowser(page, output)
      await video.start()
      try {
        await page.click(hide)
        await wait(1500)
        await snap(page, 'hide-click')
        assert.equal(sent.filter(c => c.action === 'hide' && c.i === 0 && c.actor === 'mirta').length, 1)
        await attack(page, snap)
        const accept = '.travel-vote[data-world-assault=true] [data-vote=accept]:enabled'
        await guest.waitForSelector(accept)
        await guest.click(accept)
        await page.waitForSelector('.open-world-party[data-combat=true]')
        await wait(3900)
        await threatCheck(page, guest, room)
      } finally { await video.finish('combat.mp4') }
      const journal = await readJournal(server, code, { useSnapshots: false })
      report.events = journal.events.map(e => [e.event_type, e.actor_id])
      for (const id of heroes) assert.ok(journal.events.some(e => e.event_type === 'AbilityCheckResolved' && e.actor_id === id))
      assert.deepEqual(errors, [])
    } catch (error) {
      console.error(errors.slice(0, 2), sent, await text(page), await layer(guest).catch(() => null))
      for (const [i, p] of pages.entries()) await snap(p, 'error-' + heroes[i]).catch(() => {})
      throw error
    } finally {
      await writeFile(resolve(output, 'checks.json'), JSON.stringify({ ...report, sent, errors }, null, 2))
    }
  })
} finally {
  for (const fn of cleanup.reverse()) await fn()
}
