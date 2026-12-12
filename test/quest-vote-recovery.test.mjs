import assert from 'node:assert/strict'
import test from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'

import { createCampaignState } from './kit/fixtures.mjs'
import { addPlayer, createCampaign, expectStatus, setupAdmin, startTestServer } from './kit/http.mjs'
import { readJournal } from './kit/journal.mjs'
import { runnerTimeout } from './shared-runner-timeout.mjs'

const code = 'QUEST-RECOVERY'
const base = '/api/campaigns/' + code
const room = async (client) => expectStatus(await client.get('/api/rooms/' + code)).state
const status = (state, id) => state.worldMemory.quests.find((quest) => quest.id === id)?.status

async function setup(t, ttl = 120_000) {
  const server = await startTestServer(t)
  const { client: admin } = await setupAdmin(server)
  const state = await createCampaignState({
    code, worldTemplateId: 'astohan-plains', rulesetId: 'dnd_5e_2014', campaignMode: 'adventure',
    players: ['first', 'second', 'spare'].map((id) => ({
      id, character: id, name: id, hp: 18, maxHp: 18, armor: 13, abilities: { str: 12 }, inventory: [],
    })),
  })
  state.partyDecisionPolicy = { ...state.partyDecisionPolicy, decisionTtlMs: ttl }
  await createCampaign(admin, { code, state })
  const { client: first } = await addPlayer(server, admin, code, { heroIds: ['first'] })
  const { client: second } = await addPlayer(server, admin, code, { heroIds: ['second'] })
  return { server, first, second, admin }
}

async function connect(t, client) {
  const stream = new AbortController()
  t.after(() => stream.abort())
  const response = await client.fetch(base + '/stream', { signal: stream.signal })
  assert.equal(response.status, 200)
  assert.equal((await response.body.getReader().read()).done, false)
  return stream
}

async function waitForRoom(client, predicate) {
  for (let attempt = 0; attempt < 100; attempt++) {
    const state = await room(client)
    if (predicate(state)) return state
    await sleep(100)
  }
  assert.fail('Изменение не отразилось в комнате')
}

const open = async (client, action, quest) => expectStatus(await client.post(base + '/quests/' + action, {
  actor_id: 'second', quest_id: quest, idempotency_key: 'open-' + action,
})).state.agentInteraction

const vote = (client, decision, actor, option, key) => client.post(base + '/party-decisions/' + decision.id + '/votes', {
  actor_id: actor, option_id: option, idempotency_key: key,
})

test('Без единогласия задание остаётся активным, после срока можно проголосовать снова', { timeout: runnerTimeout(60_000) }, async (t) => {
  const { server, first, second, admin } = await setup(t, runnerTimeout(4_000))
  const { client: third } = await addPlayer(server, admin, code, { heroIds: ['spare'] })
  const quest = (await room(second)).worldMemory.quests.find((q) => q.status === 'active' && !q.id.startsWith('quest:chapter:')).id
  const decision = await open(second, 'abandon', quest)
  assert.equal(decision.requiredVotes, 3)
  expectStatus(await vote(second, decision, 'second', 'abandon', 'abandon-vote'))
  expectStatus(await vote(third, decision, 'spare', 'abandon', 'third-vote'))
  assert.equal((await room(first)).agentInteraction.status, 'open')
  expectStatus(await vote(first, decision, 'first', 'keep', 'keep-vote'))
  await sleep(Math.max(0, decision.expiresAt - Date.now()))
  const after = await waitForRoom(first, (state) => !state.agentInteraction)
  assert.equal(status(after, quest), 'active')
  assert.ok(after.messages.some((m) => /Решение по заданию можно предложить снова/u.test(m.text)))
  assert.ok(!after.messages.some((m) => /Переход отменён/u.test(m.text)))
  const next = expectStatus(await first.post(base + '/quests/abandon', {
    actor_id: 'first', quest_id: quest, idempotency_key: 'another-attempt',
  })).state.agentInteraction
  assert.notEqual(next.id, decision.id)
  expectStatus(await vote(second, next, 'second', 'abandon', 'another-vote'))
  expectStatus(await first.post(base + '/party-decisions/' + next.id + '/votes', {
    actor_id: 'first', abstain: true, idempotency_key: 'explicit-abstain',
  }))
  const state = await room(second)
  assert.equal(state.agentInteraction, null)
  assert.equal(status(state, quest), 'active')
  const journal = await readJournal(server, code, { useSnapshots: false })
  assert.equal(journal.events.filter((e) => e.event_type === 'PartyDecisionExpired').length, 1)
  assert.equal(journal.events.filter((e) => e.event_type === 'PartyDecisionConsumed' && e.payload.reason === 'quorum_not_reached').length, 2)
  assert.equal(journal.events.filter((e) => e.event_type === 'QuestResolved').length, 0)
})

for (const [action, initial, alternative, final, outcome] of [
  ['abandon', 'active', 'keep', 'abandoned', 'QuestResolved'],
  ['accept', 'offered', 'later', 'active', 'QuestAccepted'],
]) {
  test('Решение по заданию переживает разрыв SSE и перезапуск, ' + action, { timeout: runnerTimeout(90_000) }, async (t) => {
    const { server, first, second, admin } = await setup(t)
    const one = await connect(t, first)
    const two = await connect(t, second)
    const before = await room(second)
    const quest = before.worldMemory.quests.find((q) => q.status === initial && !q.id.startsWith('quest:chapter:')).id
    const decision = await open(second, action, quest)
    assert.equal(decision.policy.quorumMode, 'unanimous_roster')
    assert.equal(decision.policy.disconnectAction, 'retain')
    assert.deepEqual(decision.eligibleActorIds, ['first', 'second'])
    assert.equal(decision.eligibleVoterIds.length, 2)
    expectStatus(await vote(second, decision, 'second', action, 'second-vote'))
    expectStatus(await vote(first, decision, 'first', alternative, 'first-vote'))
    const checkTie = (state) => {
      assert.equal(status(state, quest), initial)
      assert.equal(state.agentInteraction?.id, decision.id)
      assert.equal(state.agentInteraction.status, 'open')
      assert.equal(state.agentInteraction.requiredVotes, 2)
      assert.equal(state.agentInteraction.expiresAt, decision.expiresAt)
      assert.deepEqual(state.agentInteraction.votes, { first: alternative, second: action })
    }
    checkTie(await room(first))
    one.abort()
    checkTie(await waitForRoom(second, (state) => state.players.find((p) => p.id === 'first').online === false))
    // Ведущий управляет кампанией, но не голосует за отключившегося участника.
    expectStatus(await vote(admin, decision, 'first', action, 'admin-vote'), 403)
    expectStatus(await vote(admin, decision, 'first', alternative, 'first-vote'), 403)
    checkTie(await room(second))
    two.abort()
    await server.restart()
    await connect(t, second)
    checkTie(await room(second))
    await connect(t, first)
    checkTie(await room(first))
    const { client: late } = await addPlayer(server, admin, code, { heroIds: ['spare'] })
    expectStatus(await vote(late, decision, 'spare', action, 'late-vote'), 403)
    expectStatus(await vote(second, decision, 'first', action, 'foreign-vote'), 403)
    assert.equal(expectStatus(await vote(first, decision, 'first', action, 'first-vote'), 409).code, 'IDEMPOTENCY_CONFLICT')
    expectStatus(await vote(first, decision, 'first', alternative, 'first-vote'))
    checkTie(await room(second))
    expectStatus(await vote(first, decision, 'first', action, 'change-vote'))
    expectStatus(await vote(first, decision, 'first', action, 'change-vote'))
    for (const client of [first, second]) {
      const state = await room(client)
      assert.equal(status(state, quest), final)
      assert.equal(state.agentInteraction, null)
    }
    const journal = await readJournal(server, code)
    assert.equal(journal.events.filter((e) => e.event_type === 'PartyDecisionAbstained').length, 0)
    assert.equal(journal.events.filter((e) => e.event_type === 'PartyVoteCast').length, 3)
    assert.equal(journal.events.filter((e) => e.event_type === outcome && e.payload.quest_id === quest).length, 1)
    assert.deepEqual((await readJournal(server, code, { useSnapshots: false })).state, journal.state)
  })
}
