import assert from 'node:assert/strict'
import test from 'node:test'

import { createCampaignState, normalizeCampaignState } from './kit/fixtures.mjs'
import { addPlayer, createCampaign, expectStatus, registerUser, sendCommand, setupAdmin, startTestServer } from './kit/http.mjs'
import { readJournal } from './kit/journal.mjs'
import { runnerTimeout } from './shared-runner-timeout.mjs'

const king = 'astohan-ares'
const hero = {
  id: 'boren', character: 'Борен', name: 'Борен', characterClass: 'fighter', level: 7,
  hp: 60, maxHp: 60, armor: 16, inventory: [],
  abilities: { str: 16, dex: 16, con: 14, int: 9, wis: 10, cha: 10 },
}
const ally = { ...hero, id: 'rina', character: 'Рина', name: 'Рина' }
const attack = { command_type: 'AttackNpc', actor_id: hero.id, npc_id: king }
const strike = { command_type: 'MakeAttack', actor_id: hero.id, target_id: king }
const count = (journal, type) => journal.events.filter(event => event.event_type === type).length

async function openCourt(t, code, players, faults) {
  const server = await startTestServer(t, {
    storagePrefix: 'skazanie-hostility-',
    faults,
    dice: { format: 'skazanie.test-dice/1', rules: [{ actor: '^(boren|rina)$', sides: 20, value: 5 }, { sides: 20, value: 19 }] },
  })
  const { client: admin } = await setupAdmin(server)
  const state = await normalizeCampaignState(await createCampaignState({
    code, worldTemplateId: 'astohan-plains', rulesetId: 'dnd_5e_2014', players, campaignMode: 'adventure',
  }))
  await createCampaign(admin, { code, state: { ...state, locationMaps: undefined, messages: [], battleLog: [] } })
  const { client: first } = await addPlayer(server, admin, code, { heroIds: [hero.id], name: hero.name })
  const vote = (client, id, actor, option, key) => client.post(`/api/campaigns/${code}/party-decisions/${id}/votes`, {
    actor_id: actor, option_id: option, idempotency_key: key,
  })
  return { server, admin, first, vote, journal: () => readJournal(server, code) }
}

test('Один игрок подтверждает вражду отдельно от команды удара и может отказаться без боя', { timeout: runnerTimeout(120_000) }, async t => {
  const code = 'HOSTILITY-SOLO'
  const { first, admin, vote, journal } = await openCourt(t, code, [hero])
  const propose = () => sendCommand(first, code, 'strike', strike)
  const opened = expectStatus(await propose())
  const decision = opened.authoritative_state.agentInteraction
  assert.deepEqual(decision.scenarioHostility, { schemaVersion: 1, actorId: hero.id, npcId: king })
  assert.equal(decision.requiredVotes, 1)
  assert.equal(decision.status, 'open')
  assert.equal(expectStatus(await propose()).idempotent_replay, true)
  assert.equal((await sendCommand(first, code, 'strike', attack)).status, 409)
  for (const client of [first, admin]) {
    const forged = await sendCommand(client, code, 'resolve', {
      command_type: 'ResolveScenarioHostilityDecision', interaction_id: decision.id, actor_id: hero.id, isDirector: true,
    })
    assert.equal(forged.status, 403, forged.text)
    assert.equal(forged.body.code, 'PLAYER_COMMAND_FORBIDDEN')
  }
  const decline = () => vote(first, decision.id, hero.id, 'decline', 'no')
  assert.ok(!expectStatus(await decline()).state.agentInteraction)
  expectStatus(await decline())
  const result = await journal()
  assert.equal(count(result, 'PartyDecisionOpened'), 1)
  assert.equal(count(result, 'PartyDecisionConsumed'), 1)
  for (const type of ['CombatStarted', 'AttackResolved', 'EncounterCreated', 'NpcAssaulted', 'DamageApplied']) {
    assert.equal(count(result, type), 0, type)
  }
  assert.notEqual(result.state.mechanics.combat?.active, true)
  const next = expectStatus(await sendCommand(first, code, 'new-proposal', attack)).authoritative_state.agentInteraction
  assert.notEqual(next.id, decision.id)
  assert.equal((await vote(first, decision.id, hero.id, 'accept', 'late')).status, 409)
  assert.equal((await journal()).state.agentInteraction.id, next.id)
})

test('Арес становится противником после двух голосов, повтор и перезапуск не дублируют бой', { timeout: runnerTimeout(150_000) }, async t => {
  const code = 'HOSTILITY-PARTY'
  const { server, first, admin, vote, journal } = await openCourt(t, code, [hero, ally])
  const { client: second } = await addPlayer(server, admin, code, { heroIds: [ally.id], name: ally.name })
  const { client: outsider } = await registerUser(server)
  const room = client => client.get(`/api/rooms/${code}`)
  const propose = () => sendCommand(first, code, 'attack', {
    ...attack, scenarioHostilityResolution: true, scenarioHostilityVoters: { eligibleHeroIds: [hero.id] },
  })
  assert.equal((await sendCommand(second, code, 'wrong-actor', attack)).status, 403)
  const decision = expectStatus(await propose()).authoritative_state.agentInteraction
  assert.equal(decision.requiredVotes, 2)
  assert.equal(expectStatus(await room(second)).state.agentInteraction.id, decision.id)
  assert.equal((await room(outsider)).status, 403)
  assert.equal((await vote(first, decision.id, ally.id, 'accept', 'stolen')).status, 403)
  assert.equal(expectStatus(await propose()).idempotent_replay, true)
  const changed = await sendCommand(first, code, 'attack', { ...attack, npc_id: 'astohan-ivara' })
  assert.equal(changed.status, 409)
  assert.equal(changed.body.code, 'IDEMPOTENCY_CONFLICT')

  // Даже если игрок занял ожидаемый серверный ключ своим голосом, решение
  // можно исполнить ровно один раз после возвращения второго участника.
  const occupied = `scenario-hostility-decision:${decision.id}`
  const partial = expectStatus(await vote(first, decision.id, hero.id, 'accept', occupied))
  assert.equal(partial.state.agentInteraction.status, 'open')
  assert.equal(count(await journal(), 'CombatStarted'), 0)
  await server.restart()
  // Пока оба игрока вне комнаты, ведущий не может подать голос за них
  // ни с новым ключом, ни повтором уже записанного голоса.
  assert.equal((await vote(admin, decision.id, ally.id, 'accept', 'admin-vote')).status, 403)
  assert.equal((await vote(admin, decision.id, hero.id, 'accept', occupied)).status, 403)
  assert.equal(expectStatus(await room(second)).state.agentInteraction.id, decision.id)
  const split = expectStatus(await vote(second, decision.id, ally.id, 'decline', 'not-yet'))
  assert.equal(split.state.agentInteraction.status, 'open')
  assert.notEqual(split.state.mechanics.combat?.active, true)
  const confirm = () => vote(second, decision.id, ally.id, 'accept', 'yes')
  const accepted = expectStatus(await confirm())
  assert.ok(!accepted.state.agentInteraction)
  const combat = accepted.state.mechanics.combat
  assert.equal(combat.active, true)
  const before = await journal()
  const combatFog = before.state.scene.map.layers.revealed
  assert.notEqual(split.state.scene.map.layers.revealed, combatFog, 'панорама галереи действует только до начала боя')
  assert.equal(accepted.state.scene.map.layers.revealed, combatFog)
  assert.ok([hero.id, ally.id].includes(combat.initiative[combat.active_index].actor_id), 'После первого хода NPC управление вернулось отряду')
  for (const client of [first, second]) {
    const view = expectStatus(await room(client))
    assert.equal(view.state.mechanics.combat.active, true)
    assert.equal(view.state.scene.map.layers.revealed, combatFog)
    assert.doesNotMatch(JSON.stringify(view), /astohan:ares-v1|action_profiles|server-owned-authored-npc-profile/u)
  }
  assert.equal(count(before, 'PartyDecisionOpened'), 1)
  assert.equal(count(before, 'PartyDecisionConsumed'), 1)
  assert.equal(count(before, 'CombatStarted'), 1)
  await server.restart()
  expectStatus(await confirm())
  assert.equal((await vote(second, decision.id, ally.id, 'decline', 'yes')).status, 409)
  assert.equal(expectStatus(await propose()).idempotent_replay, true)
  const after = await journal()
  assert.equal(count(after, 'CombatStarted'), 1)
  assert.equal(after.events.length, before.events.length)
})

test('Сбой после записи единственного голоса не теряет и не повторяет решение о вражде', { timeout: runnerTimeout(120_000) }, async t => {
  const code = 'HOSTILITY-CRASH'
  const { server, first, vote, journal } = await openCourt(t, code, [hero], {
    commit: [{ idempotency_key: 'confirm-and-crash', mode: 'exit-after' }],
  })
  const decision = expectStatus(await sendCommand(first, code, 'propose', attack)).authoritative_state.agentInteraction
  const confirm = () => vote(first, decision.id, hero.id, 'accept', 'confirm-and-crash')
  await assert.rejects(confirm())
  assert.equal(await server.waitForExit(), 71)
  await server.start({ faults: null })
  const recovered = expectStatus(await first.get(`/api/rooms/${code}`))
  assert.ok(!recovered.state.agentInteraction)
  assert.equal(recovered.state.mechanics.combat.active, true)
  expectStatus(await confirm())
  const result = await journal()
  for (const type of ['PartyVoteCast', 'PartyDecisionResolved', 'PartyDecisionConsumed', 'CombatStarted']) {
    assert.equal(count(result, type), 1, type)
  }
})

for (const route of ['commands', 'narrate']) {
  test(`/${route} отличает смену намерения от повтора после сбоя при открытии голосования`, { timeout: runnerTimeout(120_000) }, async t => {
    const code = `CRASH-${route.toUpperCase()}`
    const key = 'crash-before-trace'
    const { server, first, journal } = await openCourt(t, code, [hero], {
      commit: [{ idempotency_key: key, mode: 'exit-after' }],
    })
    const command = input => sendCommand(first, code, key, input)
    const say = action => first.post('/api/narrate', { campaignId: code, actor_id: hero.id, idempotency_key: key, request_kind: 'action', action })
    const words = 'Хочу убить короля Ареса'
    await assert.rejects(route === 'commands' ? command(attack) : say(words))
    assert.equal(await server.waitForExit(), 71)
    await server.start({ faults: null })
    for (const changed of [
      await command({ command_type: 'ExecuteCaptive', actor_id: hero.id, captive_id: 'changed-id' }),
      await say('Поговорить с Иварой'),
    ]) {
      assert.equal(changed.status, 409)
      assert.equal(changed.body.code, 'IDEMPOTENCY_CONFLICT')
    }
    const replay = route === 'commands' ? await command({ commandType: 'AttackNpc', actorId: hero.id, npcId: king }) : await say(words)
    assert.equal(expectStatus(replay).idempotent_replay, true)
    const result = await journal()
    assert.equal(count(result, 'PartyDecisionOpened'), 1)
    assert.ok(result.events.find(event => event.event_type === 'PartyDecisionOpened').narration_request_fingerprint)
    assert.equal(count(result, 'CombatStarted'), 0)
    assert.equal(result.state.agentInteraction.status, 'open')
  })
}
