// После сборки с test-hooks, SKAZANIE_RUST_SERVER_BIN и DND_DATA_DIR с dist.
// node eval/alarm-encounter-browser.mjs [--http-only | --record] [--lab | --world [--camp-cut]]
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { withBrowser, wait } from '../.agent-tasks/browser.mjs'
import { demoBrowser } from './spells-demo-browser.mjs'
import { addPlayer, createCampaign, expectStatus, sendCommand, setupAdmin, startTestServer } from '../test/kit/http.mjs'
import { buildCombatLabState, createCampaignState } from '../test/kit/fixtures.mjs'
import { readJournal } from '../test/kit/journal.mjs'

const dir = resolve('tmp/taste26/alarm-features', Date.now() + '-' + process.pid)
mkdirSync(dir, { recursive: true })
console.log(dir)
const save = (name, data) => writeFileSync(resolve(dir, name + '.json'), JSON.stringify(data, null, 2))
const config = {
  mapId: 'salt-wharf',
  party: [{ source: 'class', classId: 'fighter', level: 12, x: 4, y: 6 }],
  enemies: [{ monsterId: 'dnd_5e_2014:monster:guard', x: 13, y: 6 }],
}
const play = '/api/admin/combat-lab/play'
const hero = 'hero-1'
const alarm = state => state.mechanics.combat.alarm
const cut = { command_type: 'OperateSceneObject', actor_id: hero, prop_id: 'alarm-rope', intent: 'use' }
const end = { command_type: 'EndTurn', actor_id: hero }

async function until(read, ok, label) {
  for (let n = 0; n < 80; n++) {
    const value = await read()
    if (ok(value)) return value
    await wait(300)
  }
  throw Error(label)
}

async function login(page, client) {
  const pos = client.cookie.indexOf('=')
  await page.command('Network.setCookie', {
    name: client.cookie.slice(0, pos), value: client.cookie.slice(pos + 1), url: server.baseUrl, httpOnly: true,
  })
}

async function show(page, demo, label) {
  function locate() {
    if (document.querySelector('[data-alarm-panel]')) return { open: true }
    const frame = document.querySelector('.open-world-party iframe')
    const own = document.querySelector('[data-alarm-marker]')
    const target = own || frame?.contentDocument?.querySelector('[data-alarm-marker]')
    if (!target?.getClientRects().length) return false
    const box = target.getBoundingClientRect()
    const offset = own ? { x: 0, y: 0 } : frame.getBoundingClientRect()
    return { x: offset.x + box.x + box.width / 2, y: offset.y + box.y + box.height / 2 }
  }
  await page.waitFor(locate, { timeoutMs: 45000, label: 'Метка рынды' })
  // Дождаться окончания автоматического движения камеры за очередью противников.
  await wait(label.includes('wave') ? 5500 : 1400)
  let last = null, stable = 0
  const { open, x, y } = await until(() => page.evaluate(locate), point => {
    if (point.open) return true
    stable = point && last && point.x === last.x && point.y === last.y ? stable + 1 : 0
    last = point
    return stable >= 3
  }, 'Камера ещё движется')
  if (!open) {
    await demo.hover(x, y)
    await wait(180)
    for (const type of ['mousePressed', 'mouseReleased']) {
      await page.command('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 })
    }
  }
  const panel = '[data-alarm-panel]'
  await page.waitForSelector(panel, { timeoutMs: 6000 })
  const text = await page.evaluate(q => document.querySelector(q)?.innerText, panel)
  console.log(label, text)
  await demo.snap(label)
  return text
}
async function lab(admin, page, demo, status) {
  const read = async () => expectStatus(await admin.get(play))
  const url = server.baseUrl + '/?combatLab=1&sandbox=1'
  let battle
  if (page && status === 'cut') {
    await login(page, admin)
    await page.navigate(server.baseUrl + '/favicon.ico')
    await page.evaluate(setup => sessionStorage.setItem('skazanie-combat-lab-setup-v1-sandbox', JSON.stringify(setup)), config)
    await page.navigate(url)
    await page.waitFor(() => document.body.innerText.includes('сигнальная рында'), { timeoutMs: 30000 })
    await wait(1200)
    await demo.snap('00-setup')
    await demo.find('Начать бой')
    await page.waitForSelector('.lab-battle canvas', { timeoutMs: 45000 })
    battle = await read()
  } else {
    // Во второй партии первым ходит герой, чтобы в записи был виден разбег дозорного.
    battle = expectStatus(await admin.post(play, { config, seed: status === 'cut' ? 1 : 3571 }))
  }
  if (!alarm(battle.view)) save('initial', battle)
  const initial = alarm(battle.view)
  console.log('Арена', initial, battle.actorId)
  assert.equal(initial?.status, 'armed')
  assert.equal(battle.actorId, hero)
  const step = async command => {
    const { id, version } = battle
    battle = expectStatus(await admin.post(play + '/step', { id, version, command }))
  }
  const update = async () => {
    battle = await until(read, b => b.version > battle.version, 'Команда не прошла')
  }
  if (status === 'cut') {
    // Подход проверяет сервер. После переподключения действие выполняем кнопкой.
    await step({ command_type: 'MoveActor', actor_id: hero, to: { x: initial.anchor.x - 1, y: initial.anchor.y },
      combat_point: { x: initial.x - 1.4, z: initial.z } })
  }
  if (page) {
    await login(page, admin)
    await page.navigate(url)
    await page.waitForSelector('.lab-battle canvas', { timeoutMs: 45000 })
    await wait(1800)
    if (status === 'cut') await demo.start()
    await show(page, demo, status === 'cut' ? '01-rope' : '03-warning')
    assert.equal(await page.evaluate(() => document.querySelector('[data-alarm-panel] button.confirm')?.disabled), status === 'rung')
  }
  if (status === 'cut') {
    if (page) {
      await demo.find('Перерезать верёвку', '[data-alarm-panel] button')
      await update()
    } else await step(cut)
    assert.equal(alarm(battle.view).status, 'cut')
    assert.equal(battle.view.mechanics.combat.action_economy[hero].action, false)
    if (page) assert.match(await show(page, demo, '02-cut'), /Верёвка перерезана/i)
  }
  const turn = async () => {
    if (!page) return step(end)
    if (await page.evaluate(() => !!document.querySelector('[data-alarm-panel]'))) {
      await demo.find('Закрыть', '[data-alarm-panel] button')
    }
    await demo.find('Завершить ход', '.end-turn-hotbar')
    await wait(500)
    if (await page.evaluate(() => !!document.querySelector('.end-turn-confirm'))) {
      await demo.find('Завершить', '.end-turn-confirm .confirm')
    }
    await update()
    await wait(1600)
  }
  for (let n = 0; n < 4 && (battle.view.mechanics.combat.round < 3 || alarm(battle.view).status === 'armed'); n++) {
    await turn()
    if (status === 'rung' && alarm(battle.view).status === 'rung') break
  }
  if (status === 'rung') {
    if (page) assert.match(await show(page, demo, '04-wave'), /Рында прозвучала/i)
    await turn()
  }
  battle = await read()
  const events = battle.frames.flatMap(frame => frame.gameEvents ?? [])
  const actions = events.filter(e => e.event_type === 'CombatActionUsed' && e.payload.action_id === 'alarm-rope')
  const moves = events.filter(e => e.event_type === 'ActorMoved' && e.actor_id === initial.watchman_id)
  const enemies = battle.view.enemies.map(enemy => enemy.id)
  save(status, { initial, alarm: alarm(battle.view), round: battle.view.mechanics.combat.round, enemies, actions, moves, log: battle.view.battleLog })
  assert.equal(alarm(battle.view).status, status)
  assert.equal(battle.view.mechanics.combat.round >= 3, true)
  assert.equal(actions.length, 1)
  assert.equal(actions[0].actor_id, status === 'cut' ? hero : initial.watchman_id)
  assert.equal(actions[0].payload.action_type, 'action')
  const rows = battle.view.battleLog.filter(row => row.actionId === 'alarm-rope')
  assert.deepEqual(rows.map(row => [row.actorId, row.round]), [[actions[0].actor_id, status === 'cut' ? 1 : 2]])
  assert.equal(enemies.length, status === 'cut' ? 1 : 3)
  assert.equal(new Set(enemies).size, enemies.length)
  if (status === 'rung') {
    assert.ok(moves.length && events.indexOf(moves[0]) < events.indexOf(actions[0]))
    if (page) await demo.finish('alarm.mp4')
  }
  console.log(status, actions[0].payload.name, enemies)
}

async function world(admin, page, demo) {
  const code = 'ALARM-CAMP', id = 'city-bandits-4'
  const { players } = await buildCombatLabState(config)
  const state = await createCampaignState({
    code, worldTemplateId: 'astohan-plains', campaignMode: 'adventure', rulesetId: 'dnd_5e_2014',
    players: [{ ...players[0], name: 'Ингвар', character: 'Ингвар' }],
  })
  delete state.ares_departure_required
  // Уже принятый заказ. Бой, инициатива и сигнал создаются игровым сервером.
  state.city_jobs = { [id]: {
    id, kind: 'bandits', title: 'Грабители соляного обоза', level: 4, reward_cp: 3200,
    stage: 'active', site: { x: 1190, z: 299, name: 'Восточный выгон' }, proof_id: 'alarm-camp-proof',
  } }
  state.mechanics.positions = { [hero]: { x: players[0].x, y: players[0].y, world: { location_id: 'astohan-stormberg', x: 1190, z: 299 } } }
  await createCampaign(admin, { code, state })
  const { client } = await addPlayer(server, admin, code, { heroIds: [hero] })
  const read = async () => expectStatus(await client.get('/api/rooms/' + code)).state
  const inspect = { command_type: 'AdvanceCityJob', actor_id: hero, job_id: id, job_action: 'inspect' }
  expectStatus(await sendCommand(client, code, 'inspect', inspect))
  const first = await read()
  if (process.argv.includes('--inspect')) {
    const { commits } = await readJournal(server, code)
    const start = commits.find(c => c.events.some(e => e.event_type === 'CombatStarted'))
    save('camp-start', (await readJournal(server, code, { atVersion: start.state_version_after })).state)
    return
  }
  console.log('Штормберг', alarm(first))
  assert.equal(alarm(first)?.status, 'armed')
  if (page) {
    await login(page, client)
    await page.navigate(server.baseUrl + '/?room=' + code)
    await page.waitForSelector('.open-world-party[data-combat="true"]', { timeoutMs: 45000 })
    const camera = () => {
      const field = document.querySelector('.open-world-party iframe')?.contentDocument?.querySelector('canvas[data-combat="true"]')
      if (!field) return false
      const { heroVisible, cameraRange, cameraClearance } = field.dataset
      return { heroVisible, cameraRange, cameraClearance }
    }
    await page.waitFor(camera, { timeoutMs: 35000 })
    const start = await page.evaluate(camera)
    await page.screenshot(resolve(dir, '05-first.png'), { fullPage: false })
    if (await page.evaluate(() => !!document.querySelector('.audio-mixer-done'))) await page.click('.audio-mixer-done')
    await wait(1400)
    const settled = await page.evaluate(camera)
    console.log('Камера', start, settled)
    save('camera', { start, settled })
    await page.screenshot(resolve(dir, '05-ground.png'), { fullPage: false })
    await show(page, demo, '05-camp')
  }
  const ready = s => {
    const c = s.mechanics.combat
    return c.initiative[c.active_index]?.actor_id === hero
  }
  let current = await until(read, ready, 'Нет хода героя в лагере')
  const prevent = process.argv.includes('--camp-cut')
  const expected = prevent ? 'cut' : 'rung'
  if (prevent) {
    const command = { command_type: 'MoveActor', actor_id: hero, to: alarm(current).anchor }
    expectStatus(await sendCommand(client, code, 'move', command))
    if (page) {
      await wait(2200)
      await show(page, demo, '05-in-reach')
      await demo.find('Перерезать верёвку', '[data-alarm-panel] button')
      await until(read, s => alarm(s).status === 'cut', 'Команда перерезать верёвку')
    } else expectStatus(await sendCommand(client, code, 'cut', cut))
    const after = await read()
    assert.equal(alarm(after).status, 'cut')
    assert.equal(after.mechanics.combat.action_economy[hero].action, false)
  }
  for (let i = 0; i < 5; i++) {
    const round = current.mechanics.combat.round
    expectStatus(await sendCommand(client, code, 'end-' + i, end))
    current = await until(read, s => ready(s) && s.mechanics.combat.round > round, 'Следующий раунд в лагере')
    console.log('Раунд', current.mechanics.combat.round, alarm(current).status)
    if (alarm(current).status === expected) break
  }
  if (page) assert.match(await show(page, demo, prevent ? '07-camp-cut' : '06-camp-wave'), prevent ? /Верёвка перерезана/i : /Рында прозвучала/i)
  if (alarm(current).status !== expected) {
    const { state, events } = await readJournal(server, code)
    save('stalled', { combat: state.mechanics.combat, positions: state.mechanics.positions, events: events.filter(e => e.actor_id === alarm(first).watchman_id) })
  }
  assert.equal(alarm(current).status, expected)
  const round = current.mechanics.combat.round
  expectStatus(await sendCommand(client, code, 'extra', end))
  await until(read, s => ready(s) && s.mechanics.combat.round > round, 'Проверка повторного звонка')
  const replay = await readJournal(server, code, { useSnapshots: false })
  const resolved = replay.events.filter(e => e.event_type === 'WharfAlarmResolved')
  const actions = replay.events.filter(e => e.event_type === 'CombatActionUsed' && e.payload.action_id === 'alarm-rope')
  const enemies = replay.state.enemies.map(enemy => enemy.id)
  save(prevent ? 'camp-cut' : 'camp', { round: replay.state.mechanics.combat.round, alarm: alarm(replay.state), resolved, actions, enemies })
  assert.equal(resolved.length, 1)
  assert.equal(actions.length, 1)
  assert.equal(actions[0].actor_id, prevent ? hero : alarm(first).watchman_id)
  assert.equal(alarm(replay.state).status, expected)
  assert.equal(resolved[0].payload.wave.length, prevent ? 0 : 2)
  for (const enemy of resolved[0].payload.wave) assert.equal(enemies.filter(id => id === enemy.id).length, 1)
}

const cleanup = []
const server = await startTestServer({ after: fn => cleanup.push(fn) }, {
  storagePrefix: 'alarm-qa-', env: { DND_DATA_DIR: resolve(process.env.DND_DATA_DIR || '.') },
})
try {
  const { client: admin } = await setupAdmin(server)
  const run = async browser => {
    const page = browser?.pages[0], errors = []
    const demo = page && demoBrowser(page, dir)
    if (page) {
      await page.command('Network.enable')
      await page.command('Emulation.setDeviceMetricsOverride', { width: 1600, height: 960, deviceScaleFactor: 1, mobile: false })
      page.on('Runtime.exceptionThrown', ({ exceptionDetails: e }) => errors.push(e.exception?.description ?? e.text))
    }
    try {
      if (!process.argv.includes('--world')) {
        await lab(admin, page, demo, 'cut')
        await lab(admin, page, demo, 'rung')
      }
      if (!process.argv.includes('--lab')) await world(admin, page, demo)
      assert.deepEqual(errors, [])
    } catch (error) {
      if (page) save('failure', { errors, text: await demo.snap('failure') })
      throw error
    }
  }
  if (process.argv.includes('--http-only')) await run()
  else await withBrowser({ pageCount: 1, gpu: true, timeoutMs: 90000, windowSize: { width: 1600, height: 960 } }, run)
} finally {
  for (const fn of cleanup.reverse()) await fn()
}
