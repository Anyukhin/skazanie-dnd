// SKAZANIE_RUST_SERVER_BIN с test-hooks, DND_DATA_DIR с dist.
// node eval/throw-actors-browser.mjs [--campaign | --lab] [--record]
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { withBrowser, wait } from '../.agent-tasks/browser.mjs'
import { addPlayer, createCampaign, expectStatus, registerUser, setupAdmin, startTestServer } from '../test/kit/http.mjs'
import { buildCombatLabState } from '../test/kit/fixtures.mjs'
import { readJournal } from '../test/kit/journal.mjs'
import { demoBrowser } from './spells-demo-browser.mjs'

const dir = resolve('tmp/taste26/throw-qa', String(Date.now()))
mkdirSync(dir, { recursive: true })
console.log(dir)
const save = (name, data) => writeFileSync(resolve(dir, name + '.json'), JSON.stringify(data, null, 2))
const hero = 'hero-1', ally = 'hero-2', goblin = 'enemy-goblin-1', ogre = 'enemy-ogre-2'
const config = {
  mapId: 'salt-wharf',
  party: [
    { source: 'class', classId: 'fighter', level: 11, x: 5, y: 5 },
    { source: 'class', classId: 'rogue', level: 3, x: 6, y: 5 },
  ],
  enemies: [
    { monsterId: 'dnd_5e_2014:monster:goblin', x: 5, y: 6 },
    { monsterId: 'dnd_5e_2014:monster:ogre', x: 3, y: 5 },
  ],
}
const combat = state => state.mechanics.combat
const action = state => combat(state).action_economy[hero].action
const position = (state, target) => state.mechanics.positions[target]
const cleanup = []
const server = await startTestServer({ after: fn => cleanup.push(fn) }, {
  storagePrefix: 'skazanie-throw-',
  env: { DND_DATA_DIR: resolve(process.env.DND_DATA_DIR || '.') },
  dice: { rules: [
    { purpose: '^throw-creature:athletics$', sides: 20, value: 19 },
    { purpose: '^throw-creature:defense$', sides: 20, value: 2 },
  ] },
})

async function campaign(admin, target) {
  const code = target === ally ? 'THROW-ALLY' : 'THROW-FOE'
  const state = await buildCombatLabState(config)
  state.players[0].abilities.str = 20
  state.players[1].weight_lb = 95
  // На стенде огр чуть за пределами досягаемости. Здесь он на 30 см ближе.
  state.mechanics.positions[ogre].combat_point = { x: 4.872, z: 7.62 }
  state.sessionCode = code
  state.partyMemberIds = [hero, ally]
  state.activePlayerId = hero
  const order = [hero, ally, goblin, ogre]
  state.mechanics.combat = {
    active: true, active_index: 0, round: 1,
    initiative: order.map((actor_id, i) => ({ actor_id, total: 20 - i })),
    action_economy: Object.fromEntries(order.map(id => [id, { action: true, bonus_action: true, reaction: true, movement: true, movement_spent: 0 }])),
  }
  await createCampaign(admin, { code, state })
  const players = []
  for (const id of [hero, ally]) players.push((await addPlayer(server, admin, code, { heroIds: [id] })).client)
  return {
    players, url: '/?room=' + code,
    read: async (seat = 0) => expectStatus(await players[seat].get('/api/rooms/' + code)).state,
    journal: () => readJournal(server, code, { useSnapshots: false }),
  }
}

async function lab(admin, seed) {
  const { client: guest, user } = await registerUser(server)
  const rooms = '/api/combat-lab/rooms'
  const created = expectStatus(await admin.client.post(rooms, { config, seed }))
  const room = rooms + '/' + created.code
  let lobby = expectStatus(await guest.post(room + '/join', {}))
  const party = config.party.map((p, i) => ({ ...p, ownerId: i ? user.id : admin.user.id }))
  lobby = expectStatus(await admin.client.post(room + '/setup', { version: lobby.version, config: { ...config, party }, seed }))
  const players = [admin.client, guest]
  for (const player of players) lobby = expectStatus(await player.post(room + '/ready', { version: lobby.version, ready: true }))
  const play = room + '/play'
  const battle = expectStatus(await admin.client.post(play, { version: lobby.version }))
  console.log('Стенд', seed, battle.actorId, battle.heroIds, battle.view.enemies.map(e => [e.id, e.x, e.y]))
  const readBattle = async (seat = 0) => expectStatus(await players[seat].get(play))
  return {
    players, url: '/?combatLab=1&sandbox=1&labRoom=' + created.code,
    read: async seat => (await readBattle(seat)).view,
    journal: async () => {
      const current = await readBattle()
      return { state: current.view, events: current.frames.flatMap(frame => frame.gameEvents ?? []) }
    },
  }
}

const button = '[aria-label="Бросить"]'
const consent = '[aria-label="Согласие на бросок"]'
const choice = id => '.throw-picker button[data-throw-key="actor:' + id + '"]'
const confirm = '.throw-picker .confirm'
const windowSize = { width: 1600, height: 960 }
async function open(page, player, url) {
  await page.navigate('about:blank')
  await page.command('Network.enable')
  await page.command('Emulation.setDeviceMetricsOverride', { ...windowSize, deviceScaleFactor: 1, mobile: false })
  const pos = player.cookie.indexOf('=')
  await page.command('Network.setCookie', {
    name: player.cookie.slice(0, pos), value: player.cookie.slice(pos + 1), url: server.baseUrl, httpOnly: true,
  })
  await page.navigate(server.baseUrl + url)
  await page.waitForSelector('[data-actor-id="hero-1"], [data-lab-id="hero-1"]', { timeoutMs: 45000 })
  await page.evaluate(() => {
    window.throwPhases = []
    new MutationObserver(() => {
      const phase = document.querySelector('canvas[data-throw-phase]')?.dataset.throwPhase
      if (phase && window.throwPhases.at(-1) !== phase) window.throwPhases.push(phase)
    }).observe(document.body, { attributes: true, attributeFilter: ['data-throw-phase'], subtree: true })
  })
}

async function until(read, ok, label) {
  for (let i = 0; i < 80; i++) {
    const value = await read()
    if (ok(value)) return value
    await wait(200)
  }
  throw Error(label)
}

async function aim(page, demo, target, label, hotkey) {
  if (hotkey) {
    for (const type of ['keyDown', 'keyUp']) {
      await page.command('Input.dispatchKeyEvent', { type, key: 'x', code: 'KeyX', windowsVirtualKeyCode: 88 })
    }
  } else {
    await page.waitForSelector('[data-deck="common"]')
    await page.click('[data-deck="common"]')
    await page.waitForSelector(button)
    await page.click(button)
  }
  await page.waitForSelector(choice(target))
  const heavy = await page.evaluate(q => document.querySelector(q)?.disabled, choice(ogre))
  assert.equal(heavy, label.startsWith('campaign') ? true : undefined, 'Огр должен быть недоступен')
  const description = await page.evaluate(q => document.querySelector(q).innerText, choice(target))
  assert.match(description, /кг.*м/)
  await demo.snap(label + '-01-choices')
  await page.click(choice(target))
  await wait(300)
  // Продолжение линии от воина через цель, с небольшим сдвигом от центра клетки.
  const [a, b] = await page.evaluate(ids => ids.map(id => {
    const node = document.querySelector('[data-actor-id="' + id + '"], [data-lab-id="' + id + '"]')
    const box = node.getBoundingClientRect()
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  }), [hero, target])
  const x = Math.round(b.x + 1.65 * (b.x - a.x) + 7)
  const y = Math.round(b.y + 1.65 * (b.y - a.y) + (label.startsWith('lab') ? 66 : 21))
  console.log(label, description, a, b, x, y)
  if (label === 'campaign-ally') {
    // Именно здесь предыдущая версия предлагала отправить бросок в (11.839512, 6.948736).
    assert.deepEqual([x, y - 12], [655, 464])
    const posts = []
    const stop = page.on('Network.requestWillBeSent', ({ request }) => {
      if (request.method === 'POST' && request.url.endsWith('/commands')) posts.push(request.url)
    })
    await demo.hover(x, y - 12)
    await wait(300)
    for (const type of ['mousePressed', 'mouseReleased']) {
      await page.command('Input.dispatchMouseEvent', { type, x, y: y - 12, button: 'left', clickCount: 1 })
    }
    const alert = '.throw-picker [role="alert"]'
    await page.waitForSelector(alert, { timeoutMs: 5000 })
    const reason = await page.evaluate(q => document.querySelector(q).innerText, alert)
    await demo.snap('campaign-edge')
    stop()
    assert.match(reason, /На пути или в месте приземления недостаточно места/)
    assert.equal(await page.evaluate(q => !!document.querySelector(q), confirm), false)
    assert.deepEqual(posts, [])
    console.log(reason, 'Запросов:', posts.length)
    save('campaign-edge', { x, y: y - 12, reason, posts })
  }
  await demo.hover(x, y)
  await page.waitForSelector('canvas[data-throw-aim="true"]', { timeoutMs: 5000 })
  await demo.snap(label + '-02-aim')
  for (const type of ['mousePressed', 'mouseReleased']) {
    await page.command('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 })
  }
  await page.waitForSelector(confirm, { timeoutMs: 5000 })
  await wait(300)
  await page.click(confirm)
}

async function inspectConsent(pages, scene, guest, accept) {
  await Promise.all(pages.map(page => page.waitForSelector(consent)))
  const buttons = await Promise.all(pages.map(page => page.evaluate(q =>
    [...document.querySelectorAll(q + ' button')].map(b => b.innerText), consent)))
  assert.deepEqual(buttons, [['Отозвать бросок'], ['Согласиться', 'Отказаться']])
  const request = combat(await scene.read(1)).reaction_window
  assert.equal(request.trigger, 'throw-consent')
  assert.ok(request.combat_point)
  assert.equal(request.pending_execution, undefined)
  assert.equal(action(await scene.read()), true)
  await guest.find(accept ? 'Согласиться' : 'Отказаться', consent + ' button')
  return request.combat_point
}

async function play(pages, scene, target, label) {
  const [me, friend] = pages
  const demo = demoBrowser(me, dir), guest = demoBrowser(friend, dir)
  const before = await scene.read()
  const options = combat(before).throw_options
  console.log(label, options)
  assert.ok(options?.find(o => o.target_id === target)?.range_feet > 0)
  const heavy = options.find(o => o.target_id === ogre)
  if (label.startsWith('campaign')) assert.match(heavy?.unavailable_reason ?? '', /тяжел/)
  else assert.equal(heavy, undefined)
  const other = await scene.read(1)
  assert.equal(combat(other).throw_options, undefined)
  for (const view of [before, other]) {
    assert.ok(view.enemies.some(e => e.id === goblin))
    assert.ok(view.enemies.every(e => e.hp == null && e.maxHp == null))
  }
  await Promise.all(pages.map((page, i) => open(page, scene.players[i], scene.url)))
  await wait(2800)
  for (const page of pages) if (await page.evaluate(() => !!document.querySelector('.audio-mixer-intro'))) {
    await demoBrowser(page, dir).find('Готово', '.audio-mixer-intro button')
  }
  if (target === ally) {
    await aim(me, demo, target, label + '-decline', false)
    await friend.waitForSelector(consent)
    await guest.snap(label + '-03-consent')
    await inspectConsent(pages, scene, guest, false)
    const declined = await until(scene.read, state => !combat(state).reaction_window, 'Не завершён отказ')
    assert.equal(action(declined), true)
    assert.deepEqual(position(declined, ally), position(before, ally))
    await me.waitFor(q => !document.querySelector(q), { args: [consent] })
    await wait(700)
  }
  if (label === (process.argv.includes('--lab') ? 'lab-ally' : 'campaign-ally')) await demo.start()
  await aim(me, demo, target, label, true)
  const requested = target === ally && await inspectConsent(pages, scene, guest, true)
  const after = await until(scene.read, state => action(state) === false, 'Не списано действие')
  await wait(2200)
  await demo.snap(label + '-04-end')
  if (label === (process.argv.includes('--lab') ? 'lab-ally' : 'campaign-ally')) await demo.finish(label + '.mp4')
  const phases = await Promise.all(pages.map(page => page.evaluate(() => window.throwPhases)))
  const { state, events } = await scene.journal()
  const relevant = events.filter(e => e.payload?.action_id === 'throw-creature' || e.event_type === 'ContestedCheckResolved')
  save(label, { options, phases, events: relevant, before: position(before, target), after: position(after, target) })
  console.log(label, phases, relevant.map(e => e.event_type), position(after, target))
  const ofType = name => relevant.filter(e => e.event_type === name)
  assert.equal(ofType('CombatActionUsed').length, 1)
  assert.equal(ofType('ContestedCheckResolved').length, target === ally ? 0 : 1)
  const success = ofType('CombatActionUsed')[0].payload.success
  assert.equal(success, true)
  if (target === goblin) {
    const contest = ofType('ContestedCheckResolved')[0].payload
    assert.equal(contest.success, true)
    assert.equal(contest.attacker.actor_id, hero)
    if (label.startsWith('campaign')) assert.ok(contest.attacker.total > contest.defender.total)
    else assert.equal(contest.defender, undefined)
    assert.ok(state.mechanics.conditions[goblin].some(c => c.id === 'prone'))
  }
  assert.equal(ofType('CreatureThrown').length, 1)
  assert.equal(ofType('ActorMoved').length, 1)
  assert.deepEqual(position(state, target), position(after, target))
  const { combat_point: point, to } = ofType('ActorMoved')[0].payload
  if (requested) assert.deepEqual(point, requested)
  const origin = position(before, target)
  const distance = Math.hypot(point.x - origin.x * 1.524, point.z - origin.y * 1.524)
  assert.ok(distance > .5 && distance <= options.find(o => o.target_id === target).range_feet * .3048 + 1e-6)
  assert.ok(Math.hypot(point.x - to.x * 1.524, point.z - to.y * 1.524) > .01)
  assert.deepEqual(position(after, target).combat_point, point)
  assert.deepEqual(position(await scene.read(1), target).combat_point, point)
  for (const sequence of phases) assert.deepEqual(sequence.slice(0, 2), ['lift', 'flight'])
}

// START
try {
  const admin = await setupAdmin(server)
  await withBrowser({ pageCount: 2, gpu: true, timeoutMs: 90000, windowSize }, async ({ pages }) => {
    const errors = []
    for (const page of pages) {
      page.on('Network.requestWillBeSent', ({ request }) => {
        if (request.method === 'POST' && request.postData?.includes('throw-creature')) console.log('Бросок', JSON.parse(request.postData).command)
      })
      page.on('Network.responseReceived', ({ response }) => {
        if (response.status >= 400) console.log(response.status, new URL(response.url).pathname)
      })
    }
    for (const page of pages) page.on('Runtime.exceptionThrown', ({ exceptionDetails: e }) => errors.push(e.exception?.description ?? e.text))
    try {
      for (const mode of ['campaign', 'lab']) {
        if (process.argv.includes(mode === 'campaign' ? '--lab' : '--campaign')) continue
        for (const target of [ally, goblin]) {
          const scene = mode === 'campaign' ? await campaign(admin.client, target) : await lab(admin, 81487)
          await play(pages, scene, target, mode + (target === ally ? '-ally' : '-goblin'))
        }
      }
      assert.deepEqual(errors, [])
    } catch (error) {
      const texts = await Promise.all(pages.map((page, i) => demoBrowser(page, dir).snap('failure-' + i)))
      save('failure', { errors, texts })
      console.log(errors, texts.map(t => t.slice(250, 600)))
      throw error
    }
  })
} finally {
  for (const fn of cleanup.reverse()) await fn()
}
