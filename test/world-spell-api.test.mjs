import assert from 'node:assert/strict'
import test from 'node:test'
import { city, cityState, origin, destination } from './shared-world-spell-fixture.mjs'
import { addPlayer, createCampaign, expectStatus, sendCommand, setupAdmin, startTestServer } from './kit/http.mjs'
import { readJournal } from './kit/journal.mjs'
import { runnerTimeout } from './shared-runner-timeout.mjs'

async function nextCast(reader) {
  let buffer = ''
  for (;;) {
    const chunk = await reader.read()
    assert.equal(chunk.done, false)
    buffer += chunk.value
    const frames = buffer.split(/\r?\n\r?\n/u)
    buffer = frames.pop()
    for (const frame of frames) {
      if (!/^event: room$/mu.test(frame)) continue
      const room = JSON.parse(frame.slice(frame.indexOf('data: ') + 6))
      const entry = room.state?.battleLog?.find(e => e.worldCast)
      if (entry) return entry
    }
  }
}

test('Заклинание на карте мира. Права, расход ячейки, повтор и перезапуск', { timeout: runnerTimeout(90_000) }, async t => {
  const server = await startTestServer(t, { storagePrefix: 'skazanie-world-spell-' })
  const { client: admin } = await setupAdmin(server)
  const code = 'CITY-MAGIC'
  await createCampaign(admin, { code, state: await cityState(code) })
  const { client: owner } = await addPlayer(server, admin, code, { heroIds: ['mirta'] })
  const { client: guest } = await addPlayer(server, admin, code, { heroIds: ['runa'] })
  const room = async who => expectStatus(await who.get('/api/rooms/' + code)).state
  const slots = state => state.mechanics.resources.mirta.spell_slots_3.current
  const cast = { command_type: 'CastSpell', actor_id: 'mirta', spell_id: 'fireball', world_to: destination }
  const send = (key, extra = {}) => sendCommand(owner, code, key, { ...cast, ...extra })
  const start = await readJournal(server, code)
  assert.equal(expectStatus(await sendCommand(guest, code, 'foreign', cast), 403).code, 'ACTOR_FORBIDDEN')
  for (const [key, extra] of [
    ['cell', { to: { x: 3, y: 3 } }], ['target', { target_id: 'runa' }], ['targets', { targetIds: ['mirta'] }],
    ['text', { world_to: { ...destination, x: '1104' } }], ['forged', { world_to: { ...destination, location_id: city } }],
    ['floor', { world_to: { ...destination, floor: 2 } }],
    ['source', { world_from: destination }], ['aim', { world_aim: origin }], ['walk', { world_walk: {} }],
  ]) {
    assert.equal(expectStatus(await send(key, extra), 400).code, 'INVALID_WORLD_POINT', key)
  }
  assert.equal(expectStatus(await send('far', { world_to: { x: 1104, z: 300 } }), 400).code, 'WORLD_POINT_OUT_OF_RANGE')
  assert.equal(slots(await room(owner)), 2)
  assert.deepEqual((await readJournal(server, code)).events, start.events)
  const stream = await guest.fetch('/api/campaigns/' + code + '/stream', { signal: AbortSignal.timeout(runnerTimeout(20_000)) })
  assert.equal(stream.status, 200)
  const reader = stream.body.pipeThrough(new TextDecoderStream()).getReader()
  t.after(() => reader.cancel().catch(() => {}))
  const result = expectStatus(await send('cast'))
  assert.equal(slots(result.authoritative_state), 1)
  const event = result.mechanics.find(e => e.event_type === 'SpellCast')
  assert.equal(event.actor_id, 'mirta')
  assert.equal(event.target_ids, undefined)
  assert.deepEqual(event.payload, {
    spell_id: 'fireball', name: 'Огненный шар', world_cast: true, world_from: origin, world_to: { ...destination, floor: 0 }, radius_feet: 20,
  })
  const entry = await nextCast(reader)
  await reader.cancel()
  assert.equal(entry.actorId, 'mirta')
  assert.equal(entry.spellId, 'fireball')
  assert.equal(entry.radiusFeet, 20)
  assert.deepEqual(entry.worldFrom, origin)
  assert.deepEqual(entry.worldTo, { ...destination, floor: 0 })
  assert.equal(entry.targetId, undefined)
  assert.equal(entry.targetIds, undefined)
  assert.deepEqual(result.authoritative_state.battleLog.find(e => e.worldCast), entry)
  assert.equal(expectStatus(await send('cast'), 200).idempotent_replay, true)
  assert.equal(expectStatus(await send('cast', { world_to: { x: 1104, z: 235 } }), 409).code, 'IDEMPOTENCY_CONFLICT')
  await server.restart()
  assert.deepEqual((await room(guest)).battleLog.filter(e => e.worldCast), [entry])
  assert.equal(slots(await room(owner)), 1)
  assert.equal(expectStatus(await send('cast')).idempotent_replay, true)
  const replay = await readJournal(server, code, { useSnapshots: false })
  assert.equal(slots(replay.state), 1)
  assert.equal(replay.events.filter(e => e.event_type === 'SpellCast').length, 1)
})

test('Дребезги на карте мира. Отказ союзника сохраняет ячейку, согласие применяет урон один раз', { timeout: runnerTimeout(90_000) }, async t => {
  const server = await startTestServer(t, {
    storagePrefix: 'skazanie-world-consent-',
    dice: { rules: [{ sides: 20, value: 'min' }, { sides: 8, value: 'max' }] },
  })
  const { client: admin } = await setupAdmin(server)
  const code = 'CITY-CONSENT'
  const state = await cityState(code)
  state.mechanics.positions.runa.world = { location_id: city, ...destination }
  await createCampaign(admin, { code, state })
  const { client: owner } = await addPlayer(server, admin, code, { heroIds: ['mirta'] })
  const { client: guest } = await addPlayer(server, admin, code, { heroIds: ['runa'] })
  const room = async who => expectStatus(await who.get('/api/rooms/' + code)).state
  const slots = state => state.mechanics.resources.mirta.spell_slots_2.current
  const cast = { command_type: 'CastSpell', actor_id: 'mirta', spell_id: 'shatter', world_to: { ...destination, floor: 0 } }
  const offer = expectStatus(await sendCommand(owner, code, 'offer', { ...cast, willing: true, spellConsentActors: [] }))
  assert.equal(slots(offer.authoritative_state), 3)
  const pending = (await room(guest)).mechanics.combat.reaction_window
  assert.equal(pending.trigger, 'spell-consent')
  assert.equal(pending.actor_id, 'runa')
  assert.equal(pending.pending_spell_command, undefined)
  const answer = { command_type: 'UseCombatAction', actor_id: 'runa', action_id: 'decline-reaction', reaction_window_id: pending.id }
  expectStatus(await sendCommand(owner, code, 'forged', answer), 403)
  expectStatus(await sendCommand(guest, code, 'decline', answer))
  assert.equal(slots(await room(owner)), 3)
  const replay = await readJournal(server, code, { useSnapshots: false })
  assert.equal(slots(replay.state), 3)
  assert.equal(replay.events.some(e => ['SpellCast', 'DamageApplied'].includes(e.event_type)), false)
  expectStatus(await sendCommand(owner, code, 'offer-again', cast))
  const second = (await room(guest)).mechanics.combat.reaction_window
  const accept = { ...answer, action_id: 'accept-spell', reaction_window_id: second.id }
  const accepted = expectStatus(await sendCommand(guest, code, 'agree', accept))
  assert.equal(accepted.mechanics.find(e => e.event_type === 'SpellCast')?.payload.radius_feet, 10)
  assert.equal(expectStatus(await sendCommand(guest, code, 'agree', accept)).idempotent_replay, true)
  assert.equal(slots(await room(owner)), 2)
  const after = await readJournal(server, code, { useSnapshots: false })
  assert.equal(slots(after.state), 2)
  assert.equal(after.events.filter(e => e.event_type === 'SpellCast').length, 1)
  assert.ok(after.state.players.find(p => p.id === 'runa').hp < 40)
})
