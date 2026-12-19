// После сборки dist и сервера с test-hooks задайте SKAZANIE_RUST_SERVER_BIN.
// Лада начинает у подножия лестницы, Глеб остаётся внизу рядом с прилавком.
import { returnToBoard } from './return-to-board.mjs'
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { withBrowser, wait } from '../.agent-tasks/browser.mjs'
import { addPlayer, createCampaign, expectStatus, REPO_ROOT, setupAdmin, startTestServer } from '../test/kit/http.mjs'
import { createCampaignState } from '../test/kit/fixtures.mjs'
import { frame, openParty, waitForParty, walk } from './open-world-errands.mjs'

const output = resolve(REPO_ROOT, 'tmp/open-world/halls/inn-party')
const code = 'CITY-INN', actors = ['lada', 'gleb'], location_id = 'astohan-stormberg'
const cleanup = [], report = [], errors = []
await mkdir(output, { recursive: true })

async function observe(page, label, actor, floor, together) {
  await page.command('Page.bringToFront')
  await page.waitFor((frame, actor, floor, together) => {
    const w = document.querySelector(frame)?.contentWindow
    const doc = w?.document, d = doc?.querySelector('#world')?.dataset, p = w?.partyState
    return doc?.querySelector('#loading')?.hidden && p?.hero.id === actor && (p.hero.floor ?? 0) === floor &&
      +d.floor === floor && +d.height === 4*floor && Math.hypot(+d.x-p.hero.x, +d.z-p.hero.z) < .03 &&
      p.heroes.length === (together ? 2 : 1) && p.heroes.every(hero => (hero.floor ?? 0) === floor)
  }, { args: [frame, actor, floor, together], timeoutMs: 90000, label })
  const result = await page.evaluate(frame => {
    const w = document.querySelector(frame).contentWindow
    const { x, z, floor, height, area } = w.document.querySelector('#world').dataset
    return { x, z, floor, height, area, heroes: w.partyState.heroes.map(p => p.id).sort(), error: w.partyError }
  }, frame)
  assert.ok(!result.error, result.error)
  assert.deepEqual(result.heroes, together ? [...actors].sort() : [actor])
  report.push({ label, actor, ...result })
  console.log(label, actor, result.x, result.z, result.floor, result.heroes)
  await wait(650)
  await page.screenshot(resolve(output, label + '.png'), { fullPage: false })
  return result
}

try {
  const server = await startTestServer({ after: fn => cleanup.push(fn) }, { storagePrefix: 'skazanie-inn-party-', env: { DND_DATA_DIR: REPO_ROOT } })
  const { client: admin } = await setupAdmin(server)
  const state = await createCampaignState({ code, worldTemplateId: 'astohan-plains', campaignMode: 'adventure', rulesetId: 'dnd_5e_2014',
    players: actors.map((id, i) => ({ id, character: i ? 'Глеб' : 'Лада', characterClass: i ? 'fighter' : 'barbarian', level: 7, hp: 68, maxHp: 68, inventory: [] })) })
  delete state.ares_departure_required
  state.mechanics.positions = Object.fromEntries(actors.map((id, i) => [id, {
    x: state.players[i].x ?? 3 + i, y: state.players[i].y ?? 3,
    world: { location_id, x: i ? 1126 : 1121.35, z: i ? 212 : 207.43 },
  }]))
  await createCampaign(admin, { code, state })
  const clients = []
  for (const hero of actors) clients.push((await addPlayer(server, admin, code, { heroIds: [hero] })).client)
  const position = async i => expectStatus(await clients[i].get('/api/rooms/' + code)).state.mechanics.positions[actors[i]].world
  assert.equal(expectStatus(await clients[0].get('/api/campaigns/' + code + '/world-dialogue')).available, false)
  await withBrowser({ gpu: true, pageCount: 2, timeoutMs: 90000, windowSize: { width: 1440, height: 900 } }, async browser => {
    const [page, other] = actors.map((_, i) => browser.page(i))
    try {
      for (const i of [1, 0]) {
        const tab = browser.page(i)
        await tab.command('Page.bringToFront')
        await openParty(tab, i ? server.baseUrl : server.baseUrl.replace('127.0.0.1', 'localhost'), code, actors[i], clients[i], errors)
      }
      await observe(page, '01-stairs', 'lada', 0, true)
      await walk(page, [['x',1128.55],['z',211],['x',1125.93]])
      const top = await observe(page, '02-room', 'lada', 1, false)
      const saved = await position(0)
      assert.equal(saved.floor, 1)
      assert.equal((await position(1)).floor, undefined)
      await observe(other, '03-downstairs', 'gleb', 0, false)
      await page.command('Page.bringToFront')
      await returnToBoard(page)
      await page.waitFor(() => !document.querySelector('.open-world-party'), { label: 'Возврат к карте' })
      await page.command('Page.reload', { ignoreCache: true })
      await waitForParty(page, actors[0])
      assert.deepEqual(await position(0), saved)
      const restored = await observe(page, '04-restored', 'lada', 1, false)
      assert.deepEqual(restored, top)
      await walk(page, [['x',1128.55],['z',207.43],['x',1121.35]])
      await observe(page, '05-return', 'lada', 0, true)
      await observe(other, '06-together', 'gleb', 0, true)
      const end = await position(0)
      assert.ok(!Object.hasOwn(end, 'floor') && Math.hypot(end.x-1121.35,end.z-207.43) < .35)
      assert.deepEqual(await position(1), state.mechanics.positions.gleb.world)
      assert.deepEqual(errors, [])
    } catch (error) {
      errors.push(error.message)
      for (const [i, tab] of [page, other].entries()) {
        console.error(actors[i], await tab.evaluate(frame => {
          const w = document.querySelector(frame)?.contentWindow
          return { field: { ...w?.document.querySelector('#world')?.dataset }, error: w?.partyError,
            heroes: w?.partyState?.heroes.map(({ id, floor, x, z }) => ({ id, floor, x, z })) }
        }, frame).catch(() => null))
        await tab.screenshot(resolve(output, actors[i] + '-failed.png'), { fullPage: false }).catch(() => {})
      }
      throw error
    }
  })
} finally {
  for (const fn of cleanup.reverse()) await fn()
  await writeFile(resolve(output, 'report.json'), JSON.stringify({ report, errors }, null, 2))
}
