import assert from 'node:assert/strict'
import { setTimeout as sleep } from 'node:timers/promises'
import test from 'node:test'

import { createCampaignState, partyDecisionOpenedEvent, resolvePartyVote } from './kit/fixtures.mjs'
import { addPlayer, createCampaign, expectStatus, registerUser, setupAdmin, startTestServer } from './kit/http.mjs'
import { appendJournal, readJournal } from './kit/journal.mjs'
import { runnerTimeout } from './shared-runner-timeout.mjs'

const HEROES = ['first', 'first-alt', 'second']
const DESTINATION = 'astohan-mittlayd'
const START = 'astohan-stormberg'

async function setup(t, code, { ttl = 120_000, detour = false, fight = false } = {}) {
  const server = await startTestServer(t)
  const { client: admin } = await setupAdmin(server)
  const state = await createCampaignState({
    code, worldTemplateId: 'astohan-plains', rulesetId: 'dnd_5e_2014', campaignMode: 'adventure',
    players: HEROES.map((id) => ({ id, character: id, name: id, hp: 18, maxHp: 18, armor: 13, abilities: { str: 12 }, inventory: [] })),
  })
  state.partyDecisionPolicy = { ...state.partyDecisionPolicy, decisionTtlMs: ttl }
  if (fight) state.enemies = [{ id: 'enemy', name: 'Страж', hp: 12, maxHp: 12, armor: 12, x: 5, y: 4 }]
  if (detour) {
    const origin = state.worldMap.locations.find((location) => location.id === START)
    state.worldMap.locations.push({
      id: 'detour', name: 'Сосновый хутор', kind: 'village', known: true,
      x: origin.x + 15, y: origin.y, regionId: origin.regionId,
    })
    state.worldMap.routes.push({ id: 'detour-road', from: START, to: 'detour', kind: 'road', discovered: true, distance: 1 })
    state.worldMemory.quests.push({
      id: 'quest-test', title: 'Охота на дракона', summary: 'Охота на дракона', status: 'active', visibility: 'party',
      objectives: ['Охота на дракона'], entity_ids: [], clock: { current: 0, max: 4, label: 'Срок' },
    })
  }
  await createCampaign(admin, { code, state })
  const { client: first } = await addPlayer(server, admin, code, { heroIds: HEROES.slice(0, 2) })
  const { client: second } = await addPlayer(server, admin, code, { heroIds: [HEROES[2]] })
  const { client: observer } = await registerUser(server)
  return { server, admin, first, second, observer }
}

const room = async (client, code) => expectStatus(await client.get('/api/rooms/' + code)).state

async function waitUntilRoom(client, code, predicate) {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const state = await room(client, code)
    if (predicate(state)) return state
    await sleep(100)
  }
  assert.fail('Кампания не достигла ожидаемого состояния')
}

function say(client, code, action, key) {
  return client.post('/api/narrate', { campaign_id: code, actor_id: HEROES[0], action, idempotency_key: key })
}
function vote(client, code, decision, actor, option, key) {
  return client.post('/api/campaigns/' + code + '/party-decisions/' + decision.id + '/votes', {
    actor_id: actor, option_id: option, idempotency_key: key,
  })
}

const combatStarted = {
  event_type: 'CombatStarted', visibility: 'party',
  payload: { round: 1, active_index: 0, initiative: [{ actor_id: HEROES[0], total: 14 }, { actor_id: HEROES[2], total: 9 }, { actor_id: 'enemy', total: 6 }] },
}
const combatEnded = { event_type: 'CombatEnded', visibility: 'party', payload: {} }

async function restartWith(server, code, key, events) {
  await server.stop()
  const head = await readJournal(server, code)
  await appendJournal(server, code, { expected_state_version: head.state_version, idempotency_key: key, events })
  await server.start()
}

test('Бой блокирует маршрут из фразы и с карты до голосования, затем доступна новая заявка', { timeout: runnerTimeout(90_000) }, async (t) => {
  const code = 'TRAVEL-BLOCKED'
  const { server, first } = await setup(t, code, { fight: true })
  await restartWith(server, code, 'begin', [combatStarted])
  const before = await readJournal(server, code)
  assert.equal(before.state.mechanics.combat.active, true)
  for (const [i, text] of ['Идём в Митглайд', '[ГЛОБАЛЬНАЯ КАРТА] [destination_location_id=astohan-mittlayd] Идём в Митглайд'].entries()) {
    assert.equal(expectStatus(await say(first, code, text, 'blocked-' + i), 400).code, 'SCENE_ADVANCE_DURING_COMBAT')
  }
  assert.equal((await readJournal(server, code)).state_version, before.state_version)
  await restartWith(server, code, 'end', [combatEnded])
  expectStatus(await say(first, code, 'Идём в Митглайд', 'again'))
  assert.equal((await room(first, code)).agentInteraction.destinationLocationId, DESTINATION)
})

test('Стража в текущем городе блокирует открытие маршрута до ответа отряда', { timeout: runnerTimeout(90_000) }, async (t) => {
  const code = 'TRAVEL-GUARD'
  const { server, first } = await setup(t, code)
  await restartWith(server, code, 'stop', [{
    event_type: 'GuardEncounterStarted', visibility: 'party',
    payload: { encounter: { id: 'guard', region_id: 'stormberg', node_id: START, demand: 'Стойте!' } },
  }])
  const before = await readJournal(server, code)
  assert.equal(before.state.law.encounter.node_id, START)
  assert.equal(expectStatus(await say(first, code, 'Идём в Митглайд', 'blocked'), 400).code, 'GUARD_ENCOUNTER_BLOCKS_SCENE')
  assert.equal((await readJournal(server, code)).state_version, before.state_version)
})

test('Бой во время голосования отменяет переход в коммите последнего голоса', { timeout: runnerTimeout(90_000) }, async (t) => {
  const code = 'TRAVEL-INTERRUPTED'
  const { server, first, second } = await setup(t, code, { fight: true })
  expectStatus(await say(first, code, 'Идём в Митглайд', 'start'))
  const decision = (await room(first, code)).agentInteraction
  const option = decision.options[0].id
  expectStatus(await vote(first, code, decision, HEROES[0], option, 'first'))
  await restartWith(server, code, 'fight', [combatStarted])
  const before = await room(second, code)
  assert.deepEqual(before.agentInteraction.votes, { first: option })
  const last = () => vote(second, code, decision, HEROES[2], option, 'second')
  const accepted = expectStatus(await last())
  assert.equal(accepted.state.agentInteraction, null)
  assert.equal(accepted.state.mechanics.combat.active, true)
  assert.equal(accepted.state.worldMap.currentLocationId, START)
  assert.deepEqual(accepted.state.mechanics.world_time, before.mechanics.world_time)
  assert.ok(accepted.state.messages.some((m) => /Переход отменён.*бой/u.test(m.text)))
  expectStatus(await last())
  const journal = await readJournal(server, code)
  assert.deepEqual(journal.commits.find((entry) => entry.idempotency_key === 'second').events.map((e) => e.event_type),
    ['PartyVoteCast', 'PartyDecisionResolved', 'PartyDecisionConsumed'])
  assert.equal(journal.events.filter((e) => e.event_type === 'PartyDecisionConsumed').length, 1)
  assert.deepEqual((await readJournal(server, code, { useSnapshots: false })).state, journal.state)
})

test('Старое решение, принятое во время уже завершённого боя, не переносит отряд при загрузке', { timeout: runnerTimeout(90_000) }, async (t) => {
  const code = 'TRAVEL-AFTER-FIGHT'
  const { server, first } = await setup(t, code)
  expectStatus(await say(first, code, 'Идём в Митглайд', 'begin-travel'))
  const decision = (await room(first, code)).agentInteraction
  const option = decision.options[0].id
  expectStatus(await vote(first, code, decision, HEROES[0], option, 'first'))
  const head = await readJournal(server, code)
  const last = await resolvePartyVote(head.state, { interactionId: decision.id, heroId: HEROES[2], optionId: option })
  await restartWith(server, code, 'old-save', [combatStarted, ...last.events, combatEnded])
  const recovered = await waitUntilRoom(first, code, (state) => !state.agentInteraction)
  assert.equal(recovered.worldMap.currentLocationId, START)
  assert.equal(recovered.mechanics.combat.active, false)
  assert.ok(recovered.messages.some((m) => /Переход отменён.*бой/u.test(m.text)))
  await server.restart()
  const journal = await readJournal(server, code, { useSnapshots: false })
  assert.equal(journal.events.filter((e) => e.event_type === 'SceneAdvanced').length, 0)
  assert.equal(journal.events.filter((e) => e.event_type === 'PartyDecisionConsumed').length, 1)
  expectStatus(await say(first, code, 'Идём в Митглайд', 'retry'))
  assert.equal((await room(first, code)).agentInteraction.status, 'open')
})

test('известный путь голосуют аккаунты: restart, один переход со всеми транзитами', { timeout: runnerTimeout(90_000) }, async (t) => {
  const code = 'WORLD-TRAVEL-VOTE'
  const { server, first, second, observer } = await setup(t, code)
  const initial = await room(first, code)
  assert.equal(initial.worldMap.currentLocationId, START)
  expectStatus(await say(first, code, 'Идём в Митглайд', 'travel-open'))
  const decision = (await room(first, code)).agentInteraction
  assert.equal(decision.destinationLocationId, DESTINATION)
  assert.equal(decision.requiredVotes, 2)
  assert.equal(decision.eligibleVoterIds.length, 2)
  assert.equal(decision.policy.disconnectAction, 'retain')
  assert.equal(decision.options.length, 2)
  const option = decision.options[0].id
  expectStatus(await vote(observer, code, decision, HEROES[0], option, 'observer'), 403)
  expectStatus(await vote(first, code, decision, HEROES[0], option, 'vote-first'))
  expectStatus(await vote(first, code, decision, HEROES[1], option, 'unclaimed-hero'), 403)
  await server.restart()
  const restarted = await room(second, code)
  assert.equal(restarted.agentInteraction.requiredVotes, 2)
  assert.deepEqual(restarted.agentInteraction.votes, { [HEROES[0]]: option })
  assert.equal(restarted.worldMap.currentLocationId, START)

  expectStatus(await vote(second, code, decision, HEROES[2], option, 'vote-second'))
  const arrived = await room(second, code)
  assert.equal(arrived.worldMap.currentLocationId, DESTINATION)
  assert.equal(arrived.adventure.chapter, initial.adventure.chapter + 1)
  const shortcut = (route) => [route.from, route.to].includes(START) && [route.from, route.to].includes(DESTINATION)
  assert.equal(initial.worldMap.routes.some(shortcut), false)
  assert.equal(arrived.worldMap.routes.some(shortcut), false, 'переход по отрезкам не создаёт прямую дорогу')
  assert.equal(arrived.agentInteraction, null)
  await server.restart()
  expectStatus(await vote(second, code, decision, HEROES[2], option, 'vote-second'))
  const journal = await readJournal(server, code)
  const travel = journal.events.filter((event) => event.event_type === 'SceneAdvanced' && event.payload.party_decision?.interaction_id === decision.id)
  assert.equal(travel.length, 1)
  assert.equal(journal.state.adventure.history.at(-1).location_id, START)
  assert.equal(journal.state.adventure.history.at(-1).entry_from_location_id, 'astohan-mirror-lake')
  assert.match(travel[0].payload.transition, /через «Озеро Двух Отражений»/u)
  // Штормберг → озеро — дорога на 120 минут, озеро → Митглайд — река на 150.
  const travelCommit = journal.commits.find((commit) => commit.events.some((event) => event.event_id === travel[0].event_id))
  const time = travelCommit.events.filter((event) => event.event_type === 'TimeAdvanced')
  assert.deepEqual(time.map((event) => event.payload.elapsed_minutes), [120 + 150])
  assert.deepEqual((await readJournal(server, code, { useSnapshots: false })).state, journal.state)
})

test('винительный падеж и маркер дают одну цель, срок без голосов отменяет переход', { timeout: runnerTimeout(90_000) }, async (t) => {
  const code = 'WORLD-TRAVEL-TIMEOUT'
  const { server, first } = await setup(t, code, { ttl: 1_000, detour: true })
  const target = 'astohan-ash-watch'
  for (const [index, action] of [
    'Идём в Пепельную заставу',
    '[ГЛОБАЛЬНАЯ КАРТА] [destination_location_id=' + target + '] Идём в Пепельную заставу',
  ].entries()) {
    expectStatus(await say(first, code, action, 'open-' + index))
    const opened = (await room(first, code)).agentInteraction
    assert.equal(opened.destinationLocationId, target)
    assert.equal(opened.options.length, 2)
    const after = await waitUntilRoom(first, code, (state) => !state.agentInteraction)
    assert.equal(after.worldMap.currentLocationId, START)
    assert.ok(after.messages.some((message) => /Переход отменён.*кворум/u.test(message.text)))
  }
  expectStatus(await say(first, code, 'Идём в Сосновый хутор', 'detour'))
  const detour = (await room(first, code)).agentInteraction
  assert.equal(detour.destinationLocationId, 'detour')
  assert.ok(!detour.options.some((option) => /бросаем задание/u.test(option.label)))
  const journal = await readJournal(server, code)
  assert.equal(journal.events.filter((event) => event.event_type === 'SceneAdvanced').length, 0)
  assert.equal(journal.events.filter((event) => event.event_type === 'PartyDecisionConsumed' && event.payload.reason === 'quorum_not_reached').length, 2)
})

test('старое голосование об уходе с отказом не закрывает общее задание и не двигает отряд', { timeout: runnerTimeout(90_000) }, async (t) => {
  const code = 'TRAVEL-MIXED'
  const { server, first } = await setup(t, code, { detour: true })
  const before = await readJournal(server, code)
  const mixed = 'Уходим из «Штормберг» и идём в «Митглайд», бросаем задание «Охота на дракона»'
  const opened = await partyDecisionOpenedEvent({
    id: 'legacy-mixed', type: 'vote', destinationLocationId: DESTINATION,
    options: [{ id: 'go', label: mixed }, { id: 'stay', label: 'Остаться' }],
  }, 'first', { eligibleHeroIds: ['first', 'second', 'first-alt'] })
  const draft = { ...before.state, agentInteraction: opened.payload.interaction }
  const cast = (hero) => resolvePartyVote(draft, { interactionId: 'legacy-mixed', heroId: hero, optionId: 'go' })
  const one = await cast('first')
  draft.agentInteraction = { ...draft.agentInteraction, votes: one.votes }
  const two = await cast('second')
  await restartWith(server, code, 'legacy', [opened, ...one.events, ...two.events])
  const after = await waitUntilRoom(first, code, (state) => !state.agentInteraction)
  assert.equal(after.worldMap.currentLocationId, START)
  assert.deepEqual(after.mechanics.world_time, before.state.mechanics.world_time)
  const journal = await readJournal(server, code, { useSnapshots: false })
  assert.equal(journal.events.filter((e) => ['SceneAdvanced', 'QuestResolved'].includes(e.event_type)).length, 0)
  assert.equal(journal.events.find((e) => e.event_type === 'PartyDecisionConsumed').payload.reason, 'travel_quest_confirmation')
})

test('сохранённое решение прежней версии исполняется при запуске один раз', { timeout: runnerTimeout(90_000) }, async (t) => {
  const code = 'WORLD-TRAVEL-LEGACY'
  const { server, first } = await setup(t, code)
  await server.stop()
  const head = await readJournal(server, code)
  const opened = await partyDecisionOpenedEvent({
    id: 'legacy-travel', type: 'vote', title: 'Покинуть Штормберг?',
    destinationLocationId: DESTINATION,
    options: [{ id: 'move', label: 'Уходим из «Штормберг» и идём в «Митглайд»' }, { id: 'stay', label: 'Остаться' }],
  }, HEROES[0], { eligibleHeroIds: [HEROES[0], HEROES[2]] })
  const interaction = opened.payload.interaction
  const draft = { ...head.state, agentInteraction: interaction }
  const firstVote = await resolvePartyVote(draft, { interactionId: interaction.id, heroId: HEROES[0], optionId: 'move' })
  const secondVote = await resolvePartyVote({ ...draft, agentInteraction: { ...interaction, votes: firstVote.votes } }, {
    interactionId: interaction.id, heroId: HEROES[2], optionId: 'move',
  })
  await appendJournal(server, code, {
    expected_state_version: head.state_version, idempotency_key: 'seed-old-resolved',
    events: [opened, ...firstVote.events, ...secondVote.events],
  })
  await server.start()
  const arrived = await waitUntilRoom(first, code, (state) => state.worldMap.currentLocationId === DESTINATION)
  assert.equal(arrived.agentInteraction, null)
  await server.restart()
  assert.equal((await room(first, code)).worldMap.currentLocationId, DESTINATION)
  const journal = await readJournal(server, code)
  assert.equal(journal.events.filter((event) => event.event_type === 'SceneAdvanced').length, 1)
  assert.deepEqual((await readJournal(server, code, { useSnapshots: false })).state, journal.state)
})

test('старый исход с пониженным кворумом закрывается с записью об отмене', { timeout: runnerTimeout(90_000) }, async (t) => {
  const code = 'WORLD-TRAVEL-LEGACY-LOW'
  const { server, first } = await setup(t, code)
  await server.stop()
  const before = await readJournal(server, code)
  const opened = await partyDecisionOpenedEvent({
    id: 'legacy-dropped-quorum', type: 'vote', title: 'Покинуть Штормберг?',
    destinationLocationId: DESTINATION,
    options: [{ id: 'move', label: 'Уходим из «Штормберг» и идём в «Митглайд»' }, { id: 'stay', label: 'Остаться' }],
  }, HEROES[0], { eligibleHeroIds: [HEROES[0], HEROES[2]] })
  const { interaction } = opened.payload
  const firstVote = await resolvePartyVote({ ...before.state, agentInteraction: interaction }, {
    interactionId: interaction.id, heroId: HEROES[0], optionId: 'move',
  })
  const resolvedAfterDisconnect = {
    event_type: 'PartyDecisionResolved', visibility: 'party',
    payload: {
      interaction_id: interaction.id, resolved_option_id: 'move', votes: firstVote.votes,
      active_voter_ids: ['hero:' + HEROES[0]], required_votes: 1, resolution_reason: 'quorum_after_disconnect',
    },
  }
  await appendJournal(server, code, {
    expected_state_version: before.state_version, idempotency_key: 'old-disconnect-resolved',
    events: [opened, ...firstVote.events, resolvedAfterDisconnect],
  })
  await server.start()
  const after = await waitUntilRoom(first, code, (state) => !state.agentInteraction)
  assert.equal(after.worldMap.currentLocationId, START)
  assert.ok(after.messages.some((message) => /Переход отменён.*кворум/u.test(message.text)))
  const journal = await readJournal(server, code)
  assert.equal(journal.events.filter((event) => event.event_type === 'SceneAdvanced').length, 0)
  assert.equal(journal.events.find((event) => event.event_type === 'PartyDecisionConsumed').payload.reason, 'travel_legacy_no_quorum')
})
