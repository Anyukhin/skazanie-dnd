// После сборки клиента и Rust с test-hooks. Обе учётные записи и партия временные.
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { withBrowser, wait } from '../.agent-tasks/browser.mjs'
import { addPlayer, createCampaign, expectStatus, REPO_ROOT, sendCommand, setupAdmin, startTestServer } from '../test/kit/http.mjs'

process.env.SKAZANIE_RUST_SERVER_BIN ??= resolve(REPO_ROOT, 'tmp/open-world/port-tests.exe')
const output = resolve(REPO_ROOT, 'tmp/open-world/justice')
await mkdir(output, { recursive: true })
const code = 'CITY-JUSTICE'
const city = 'astohan-stormberg'
const dialog = '.open-world-party[open]'
const cleanup = []
const failures = []
const clients = {}
const room = async (id = 'mirta') => expectStatus(await clients[id].get('/api/rooms/' + code)).state
const send = (actor_id, key, command) => sendCommand(clients[actor_id], code, key, { actor_id, ...command })
const step = (x, z) => ({ command_type: 'MoveActor', world_walk: { version: 1, path: [{ x, z }] } })
const point = (x, z) => ({ location_id: city, x, z })

async function prepare(server) {
  const { client: admin } = await setupAdmin(server)
  const players = ['mirta', 'gleb'].map((id, i) => ({
    id, character: i ? 'Глеб' : 'Мирта', name: i ? 'Глеб' : 'Мирта',
    level: 3, hp: 30, maxHp: 30, armor: 12, speed: 30, inventory: [],
    currency: { copper: 0, silver: 0, gold: 20, platinum: 0 },
  }))
  await createCampaign(admin, { code, bootstrap: {
    players, worldTemplateId: 'astohan-plains', partyName: 'Караул', campaignMode: 'adventure',
  } })
  for (const { id } of players) clients[id] = (await addPlayer(server, admin, code, { heroIds: [id] })).client
  for (const { id } of players) {
    for (const option_id of ['task', 'depart']) {
      expectStatus(await send(id, id + '-' + option_id, {
        command_type: 'ChooseDialogueOption', npc_id: 'astohan-ares', option_id,
      }))
    }
  }
  expectStatus(await send('gleb', 'square', step(1104, 216)))
  expectStatus(await send('mirta', 'near-ares', { command_type: 'MoveActor', to: { x: 12, y: 5 } }))
  const theft = expectStatus(await send('mirta', 'theft', { command_type: 'PickpocketNpc', npc_id: 'astohan-ares' }))
  assert.ok(theft.mechanics.some(event => event.event_type === 'NpcPickpocketNoticed'))
  for (let i = 0; i < 15 && !(await room()).guard_inquiry; i++) {
    expectStatus(await sendCommand(admin, code, 'wait-' + i, {
      command_type: 'AdvanceTime', actor_id: 'mirta', amount: 3, unit: 'second',
    }))
  }
  assert.equal((await room()).guard_case?.phase, 'inquiry')
}

async function login(page, origin, id) {
  const { cookie } = clients[id]
  const split = cookie.indexOf('=')
  await page.command('Network.enable')
  await page.command('Network.setCookie', {
    name: cookie.slice(0, split), value: cookie.slice(split + 1), url: origin, httpOnly: true,
  })
  page.on('Runtime.exceptionThrown', ({ exceptionDetails: e }) => failures.push(e.exception?.description ?? e.text))
  page.on('Runtime.consoleAPICalled', ({ args }) => {
    const text = args.map(a => a.value).join(' ')
    if (/GL_INVALID|shader error|WebGLProgram.*error/iu.test(text)) failures.push(text.slice(0, 300))
  })
  await page.command('Page.addScriptToEvaluateOnNewDocument', { source: `
    if (window === top) localStorage.setItem('skazanie-audience:${code}:${id}', '1')
    else window.addEventListener('message', e => {
      if (e.origin === location.origin && e.source === parent && e.data?.channel === 'skazanie:stormberg'
          && e.data.type === 'state') window.partyState = e.data
    })
  ` })
}

async function enter(page, origin, id) {
  await page.command('Page.bringToFront')
  await page.navigate(origin + '/?room=' + code)
  await page.waitFor(() => {
    document.querySelector('.audio-mixer-done')?.click()
    if (document.querySelector('.open-world-party[open]')) return true
    const button = document.querySelector('.open-world-entry:enabled')
    if (!button) return false
    const box = button.getBoundingClientRect()
    if (button.contains(document.elementFromPoint(box.x + box.width/2, box.y + box.height/2))) button.click()
    return false
  }, { timeoutMs: 30000, label: 'Вход в город для ' + id })
  await page.waitFor(id => {
    const w = document.querySelector('.open-world-party iframe')?.contentWindow
    return w?.partyState?.hero.id === id && w.document.querySelector('#loading')?.hidden
  }, { args: [id], timeoutMs: 90000, label: 'Загрузка города для ' + id })
}

const capture = async (page, name) => {
  await wait(550)
  await page.screenshot(resolve(output, name + '.png'), { fullPage: false })
}
async function resolveCase(page, action) {
  const selector = dialog + ' .city-justice button[data-resolution="' + action + '"]:enabled'
  await page.waitForSelector(selector)
  await page.click(selector)
  if (action === 'surrender') {
    const confirm = dialog + ' .city-justice .guard-confirm button.is-primary:enabled'
    await page.waitForSelector(confirm)
    await page.click(confirm)
  }
}

async function checkScene(page, id, venue, position, inside, name) {
  const locked = Boolean(venue)
  const selector = dialog + '[data-locked="' + locked + '"]' + (venue ? '[data-venue="' + venue + '"]' : ':not([data-venue])')
  await page.waitForSelector(selector, { timeoutMs: 25000 })
  await page.waitFor((id, x, z, inside) => {
    const w = document.querySelector('.open-world-party iframe')?.contentWindow
    const hero = w?.partyState?.hero
    const field = w?.document.querySelector('#world')?.dataset
    return hero?.id === id && hero.x === x && hero.z === z && field?.inside === inside
      && Number(field.x) === x && Number(field.z) === z
  }, { args: [id, position.x, position.z, inside], timeoutMs: 20000, label: name + ' — герой и здание' })
  const view = await room(id)
  assert.equal(view.scene.location_id, city)
  assert.deepEqual(view.mechanics.positions[id].world, position)
  assert.equal(view.guard_case?.venue, venue)
  await capture(page, name)
  console.log(name, position, inside)
}

async function blocked(page, venue, position) {
  await page.evaluate(async () => {
    const w = document.querySelector('.open-world-party iframe').contentWindow
    w.dispatchEvent(new w.KeyboardEvent('keydown', { code: 'KeyS' }))
    await new Promise(resolve => setTimeout(resolve, 750))
    w.dispatchEvent(new w.KeyboardEvent('keyup', { code: 'KeyS' }))
  })
  await wait(400)
  const coords = await page.evaluate(() => {
    const field = document.querySelector('.open-world-party iframe').contentDocument.querySelector('#world').dataset
    return [Number(field.x), Number(field.z)]
  })
  assert.deepEqual(coords, [position.x, position.z])
  const refusal = await send('mirta', 'locked-' + venue, step(position.x, position.z + .5))
  assert.equal(expectStatus(refusal, 400).code, venue === 'court' ? 'HERO_IN_COURT' : 'HERO_IN_CUSTODY')
  assert.deepEqual((await room()).mechanics.positions.mirta.world, position)
}

async function play(browser, baseUrl) {
  const mirta = browser.page(0), gleb = browser.page(1)
  const origin = baseUrl.replace('127.0.0.1', 'localhost')
  await login(mirta, origin, 'mirta')
  await login(gleb, baseUrl, 'gleb')
  await enter(mirta, origin, 'mirta')
  await mirta.waitForSelector(dialog + '[data-venue="inquiry"] .city-justice')
  await capture(mirta, '01-inquiry')
  await resolveCase(mirta, 'hearing')
  const court = point(1084, 194), prison = point(1124, 192.65)
  await checkScene(mirta, 'mirta', 'court', court, city + '-court-1', '02-court')
  await blocked(mirta, 'court', court)
  await resolveCase(mirta, 'surrender')
  await checkScene(mirta, 'mirta', 'prison', prison, city + '-prison-2', '03-prison')
  await blocked(mirta, 'prison', prison)

  const other = await room('gleb')
  assert.ok(!other.guard_case && !other.guard_inquiry)
  assert.deepEqual(other.mechanics.positions.gleb.world, point(1104, 216))
  await enter(gleb, baseUrl, 'gleb')
  await checkScene(gleb, 'gleb', undefined, point(1104, 216), '', '04-square')
  assert.equal(await gleb.evaluate(() => Boolean(document.querySelector('.city-justice'))), false)
  expectStatus(await send('gleb', 'free-step', step(1104, 217)))
  await checkScene(gleb, 'gleb', undefined, point(1104, 217), '', '05-free-step')

  await enter(mirta, origin, 'mirta')
  await checkScene(mirta, 'mirta', 'prison', prison, city + '-prison-2', '06-reconnect')
  await resolveCase(mirta, 'serve')
  await checkScene(mirta, 'mirta', undefined, point(1124, 201.65), '', '07-release')
  assert.ok(!(await room()).guard_case)
  assert.deepEqual((await room('gleb')).mechanics.positions.gleb.world, point(1104, 217))
  assert.deepEqual(failures, [])
}

try {
  const server = await startTestServer({ after: fn => cleanup.push(fn) }, {
    storagePrefix: 'skazanie-city-justice-', env: { DND_DATA_DIR: REPO_ROOT, PLAYTEST_DICE_SEED: '327' },
    dice: { format: 'skazanie.test-dice/1', rules: [{ sides: 20, value: 'min' }] },
  })
  await prepare(server)
  await withBrowser({ gpu: true, pageCount: 2, timeoutMs: 90000, windowSize: { width: 1440, height: 900 } }, async browser => {
    try { await play(browser, server.baseUrl) }
    catch (error) {
      for (const page of browser.pages) {
        await capture(page, 'error-' + page.index).catch(() => {})
        console.error(await page.evaluate(() => ({
          dialog: document.querySelector('.open-world-party')?.dataset,
          field: document.querySelector('.open-world-party iframe')?.contentDocument.querySelector('#world')?.dataset,
          actions: Array.from(document.querySelectorAll('.city-justice button'), b => b.textContent),
        })).catch(() => null))
      }
      throw error
    }
  })
} finally {
  for (const fn of cleanup.reverse()) await fn()
}
