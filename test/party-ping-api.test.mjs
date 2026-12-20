import assert from 'node:assert/strict'
import test from 'node:test'
import { addPlayer, createCampaign, createClient, expectStatus, setupAdmin, startTestServer } from './kit/http.mjs'
import { readJournal } from './kit/journal.mjs'
import { runnerTimeout } from './shared-runner-timeout.mjs'

const code = 'CITY-PING'
const campaign = '/api/campaigns/' + code
const location_id = 'astohan-stormberg'
const world = { space: 'world', x: 1104, z: 224, floor: 0 }
const tactical = { space: 'tactical', x: 3, y: 3, locationId: location_id }

// Кадр ввода завершает серию. Так отсутствие доставки проверяется без паузы.
async function listen(t, client, path = campaign) {
  const controller = new AbortController()
  t.after(() => controller.abort())
  const response = await client.fetch(path + '/stream', { signal: controller.signal })
  assert.equal(response.status, 200)
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
  const pings = []
  return { async read() {
    let buffered = ''
    for (;;) {
      const chunk = await reader.read()
      assert.equal(chunk.done, false)
      buffered += chunk.value
      const frames = buffered.split('\n\n')
      buffered = frames.pop()
      for (const frame of frames) {
        if (frame.includes('event: party.ping')) pings.push(JSON.parse(frame.split('data: ')[1]))
        if (frame.includes('event: presence') && JSON.parse(frame.split('data: ')[1]).typing_actor_ids.includes('hero')) return pings
      }
    }
  } }
}

test('Сигнал виден только владельцам героев рядом, не меняет комнату и журнал', { timeout: runnerTimeout(60000) }, async t => {
  const server = await startTestServer(t)
  const { client: admin } = await setupAdmin(server)
  const ids = ['hero', 'friend', 'far']
  const state = {
    sessionCode: code, partyMemberIds: ids, activePlayerId: 'hero', engine_mode: 'enforce',
    players: ids.map((id, i) => ({ id, character: id, hp: 20, maxHp: 20, x: 3+i, y: 3, inventory: [] })),
    scene: { title: 'Площадь', location: 'Штормберг', location_id, turn: 1,
      cells: [3, 4, 5, 6].map(x => ({ x, y: 3, type: 'floor', revealed: x !== 6 })) },
    mechanics: { positions: Object.fromEntries(ids.map((id, i) => [id, {
      x: 3+i, y: 3, world: { location_id, x: 1104, z: i === 2 ? 200 : 224+i },
    }])) },
  }
  await createCampaign(admin, { code, state })
  const players = []
  for (const id of ids) players.push((await addPlayer(server, admin, code, { heroIds: [id] })).client)
  const [hero, friend, far] = players
  const streams = await Promise.all([hero, friend, far, admin].map(client => listen(t, client)))
  const otherCode = 'ELSEWHERE'
  const otherPath = '/api/campaigns/' + otherCode
  await createCampaign(admin, { code: otherCode, state: { ...state, sessionCode: otherCode } })
  const { client: outsider } = await addPlayer(server, admin, otherCode, { heroIds: ['hero'] })
  const unrelated = await listen(t, outsider, otherPath)
  const before = await readJournal(server, code)
  const version = async () => expectStatus(await hero.get('/api/rooms/' + code)).version
  const initial = await version()
  const send = (client, ping, actor_id = 'hero') => client.put(campaign + '/presence/ping', { actor_id, ping })
  expectStatus(await send(createClient(server), world), 401)
  expectStatus(await send(friend, world), 403)
  expectStatus(await send(outsider, world), 403)
  expectStatus(await send(far, world, 'far'), 403)
  expectStatus(await send(hero, { ...world, message: 'текст' }), 400)
  expectStatus(await send(hero, { ...world, floor: 1 }), 403)
  expectStatus(await send(hero, { ...world, x: -1 }), 403)
  expectStatus(await send(hero, { ...tactical, locationId: 'other' }), 403)
  expectStatus(await send(hero, { ...tactical, x: 6 }), 403)
  expectStatus(await send(hero, world))
  expectStatus(await send(hero, tactical))
  const reconnected = await listen(t, friend)
  expectStatus(await outsider.put(otherPath + '/presence/typing', { actor_id: 'hero', typing: true }))
  expectStatus(await hero.put(campaign + '/presence/typing', { actor_id: 'hero', typing: true }))
  const [echo, received, distant, observer] = await Promise.all(streams.map(stream => stream.read()))
  assert.deepEqual(echo, [world, tactical])
  assert.deepEqual(received, [world, tactical])
  assert.ok(!distant.some(ping => ping.space === 'world'))
  assert.deepEqual(observer, [])
  assert.deepEqual(await reconnected.read(), [])
  assert.deepEqual(await unrelated.read(), [])
  assert.equal(await version(), initial)
  assert.deepEqual(await readJournal(server, code), before)
})
