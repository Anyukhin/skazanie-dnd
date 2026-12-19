// Клиент из dist, сервер с test-hooks через SKAZANIE_RUST_SERVER_BIN.
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { withBrowser, wait } from '../.agent-tasks/browser.mjs'
import { addPlayer, createCampaign, expectStatus, REPO_ROOT, setupAdmin, startTestServer } from '../test/kit/http.mjs'
import { createCampaignState } from '../test/kit/fixtures.mjs'
import { frame, openParty, walk } from './open-world-errands.mjs'

const output = resolve(REPO_ROOT, 'tmp/open-world/mitt/travel', String(Date.now()))
await mkdir(output, { recursive: true })
console.log(output)
const cleanup = [], errors = [], t = { after: fn => cleanup.push(fn) }
const front = page => page.command('Page.bringToFront')
const vote = '.open-world-party .travel-vote'
async function check(page, name, open) {
  await front(page)
  await page.waitFor((frame, vote, open) => {
    const current = document.querySelector(frame)
    return current && current.contentDocument === window.initialWorld && !!document.querySelector(vote) === open
      && current.contentWindow.partyState.locked === open
  }, { args: [frame, vote, open], label: name, timeoutMs: 20000 })
  await page.screenshot(resolve(output, name + '.png'), { fullPage: false })
  console.log(name)
}
try {
  const code = 'ROAD-VOTE', lake = 'astohan-mirror-lake', town = 'astohan-mittlayd'
  const ids = ['mirta', 'runa']
  const players = ids.map(id => ({ id, character: id, characterClass: 'fighter', level: 7, hp: 60, maxHp: 60, inventory: [] }))
  const state = await createCampaignState({ code, worldTemplateId: 'astohan-plains', campaignMode: 'adventure', rulesetId: 'dnd_5e_2014', players })
  delete state.ares_departure_required
  Object.assign(state.scene, { location_id: lake, location: 'Озеро Двух Отражений' })
  state.worldMap.currentLocationId = lake
  state.mechanics.positions = Object.fromEntries(ids.map((id, i) => [id, {
    x: 3 + i, y: 3, world: { location_id: lake, x: 1064, z: 705 - i },
  }]))
  const server = await startTestServer(t, { env: { DND_DATA_DIR: process.env.DND_DATA_DIR || (process.env.SKAZANIE_STAGED === '1' ? resolve(REPO_ROOT, 'tmp/open-world/integration') : REPO_ROOT) }, storagePrefix: 'skazanie-travel-vote-' })
  const { client: admin } = await setupAdmin(server)
  await createCampaign(admin, { code, state: { ...state, locationMaps: undefined, messages: [], battleLog: [] } })
  const { client: a } = await addPlayer(server, admin, code, { heroIds: ['mirta'] })
  const { client: b } = await addPlayer(server, admin, code, { heroIds: ['runa'] })
  const room = async who => expectStatus(await who.get('/api/rooms/' + code)).state
  await withBrowser({ gpu: true, pageCount: 2, timeoutMs: 90000, windowSize: { width: 1440, height: 900 } }, async browser => {
    const pages = [browser.page(0), browser.page(1)]
    try {
      for (const i of [1, 0]) {
        await front(pages[i])
        await openParty(pages[i], server.baseUrl, code, ids[i], [a, b][i], errors)
        await pages[i].evaluate(frame => { window.initialWorld = document.querySelector(frame).contentDocument }, frame)
      }
      await walk(pages[0], [['z', 709]])
      for (const accepted of [false, true]) {
        await front(pages[0])
        // Удерживаем клавишу и после запроса, пока iframe теряет фокус.
        await pages[0].command('Input.dispatchKeyEvent', { type: 'keyDown', key: 's', code: 'KeyS', windowsVirtualKeyCode: 83 })
        try {
          await check(pages[0], 'request-' + accepted, true)
          await check(pages[1], 'partner-' + accepted, true)
          const before = (await room(a)).mechanics.positions
          await front(pages[0])
          await pages[0].click(vote + ' button:first-of-type')
          await front(pages[1])
          await pages[1].waitFor(vote => document.querySelector(vote)?.innerText.includes('1 из 2'),
            { args: [vote], label: 'Первый голос виден спутнику' })
          await pages[1].click(vote + (accepted ? ' button:first-of-type' : ' button:last-of-type'))
          for (const [i, page] of pages.entries()) {
            await check(page, 'outcome-' + accepted + '-' + i, false)
            await wait(600)
            const current = await room([a, b][i])
            assert.equal(current.scene.location_id, accepted ? town : lake)
            assert.ok(!current.agentInteraction)
            for (const id of ids) {
              const point = current.mechanics.positions[id].world
              if (accepted) assert.ok(point.location_id === town && point.z >= 711 && point.z < 719)
              else assert.deepEqual(point, before[id].world)
            }
          }
        } finally {
          await pages[0].command('Input.dispatchKeyEvent', { type: 'keyUp', key: 's', code: 'KeyS', windowsVirtualKeyCode: 83 })
        }
      }
      await walk(pages[1], [['z', 719]])
      assert.ok((await room(a)).mechanics.positions.runa.world.z > 718)
      assert.deepEqual(errors, [])
    } catch (error) {
      for (const [i, page] of pages.entries()) await page.screenshot(resolve(output, 'failed-' + i + '.png'), { fullPage: false }).catch(() => {})
      console.error(errors)
      throw error
    }
  })
} finally {
  for (const fn of cleanup.reverse()) await fn()
}
