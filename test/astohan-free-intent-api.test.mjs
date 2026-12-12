import assert from 'node:assert/strict'
import test from 'node:test'

import { createCampaignState, normalizeCampaignState } from './kit/fixtures.mjs'
import { addPlayer, createCampaign, expectStatus, setupAdmin, startTestServer } from './kit/http.mjs'
import { readJournal } from './kit/journal.mjs'
import { runnerTimeout } from './shared-runner-timeout.mjs'

const actor = 'boren'
const king = 'astohan-ares'
const marshal = 'astohan-ivara'
const hero = {
  id: actor, character: 'Борен', name: 'Борен', characterClass: 'fighter', level: 7,
  hp: 60, maxHp: 60, armor: 16, inventory: [],
  abilities: { str: 16, dex: 10, con: 14, int: 9, wis: 10, cha: 10 },
}

async function openCourt(t, code) {
  const server = await startTestServer(t, {
    storagePrefix: 'skazanie-intent-',
    dice: { format: 'skazanie.test-dice/1', rules: [{ actor: '^boren$', sides: 20, value: 19 }] },
  })
  const { client: admin } = await setupAdmin(server)
  const state = await normalizeCampaignState(await createCampaignState({
    code, worldTemplateId: 'astohan-plains', rulesetId: 'dnd_5e_2014', players: [hero], campaignMode: 'adventure',
  }))
  await createCampaign(admin, { code, state: { ...state, locationMaps: undefined, messages: [], battleLog: [] } })
  const { client } = await addPlayer(server, admin, code, { heroIds: [actor], name: 'Борен' })
  const say = (key, action, extra = {}) => client.post('/api/narrate', {
    campaignId: code, actor_id: actor, action, idempotency_key: key, request_kind: 'action', ...extra,
  })
  return { server, client, say, journal: () => readJournal(server, code) }
}

const types = result => result.mechanics.map(event => event.event_type)

test('Отсутствующую цель нельзя осмотреть броском или заменить случайным собеседником', { timeout: runnerTimeout(90_000) }, async t => {
  const { say } = await openCourt(t, 'INTENT-SCENE')
  for (const [key, words, clue] of [
    ['inspect', 'Осмотреть обелиск и символы на нем', /обелиск/iu],
    ['enter', 'Я протискиваусь внутрь монастыря', /здания|монастыр/iu],
    ['ask', 'Поговорить со стражниками у ворот, чтобы узнать подробности о пропавшем разведчике.', /рядом нет.*Арес/iu],
    ['talk', 'Хочу поговорить со стражниками', /рядом нет.*Арес/iu],
  ]) {
    const reply = expectStatus(await say(key, words, { manual_roll: true }))
    assert.match(reply.narration, clue)
    assert.doesNotMatch(reply.narration, /так и происходит|никто не мешает|ничто этому не препятствует/iu)
    assert.equal(reply.turn_consumed, false)
    assert.ok(!reply.clarification && !reply.check && !reply.roll_request, words)
    assert.deepEqual(types(reply), [])
  }
  const answer = expectStatus(await say('later', 'Кто рядом?', { request_kind: 'question' }))
  assert.match(answer.narration, /Арес|Ивара/iu)
})

test('Упоминание лжи другого героя не вызывает Обман говорящего', { timeout: runnerTimeout(90_000) }, async t => {
  const { say } = await openCourt(t, 'INTENT-LIES')
  const claim = expectStatus(await say('claim', 'Арес солгал'))
  assert.deepEqual(types(claim), [])
  assert.doesNotMatch(claim.narration, /так и происходит|никто не мешает|ничто этому не препятствует/iu)
  const about = expectStatus(await say('about', 'Арес солгал нам о Вулканисе.', { npc_id: marshal }))
  assert.ok(!types(about).includes('AbilityCheckResolved'))
  const lie = expectStatus(await say('lie', 'Я лгу Иваре', { npc_id: marshal }))
  assert.equal(lie.mechanics.find(e => e.event_type === 'AbilityCheckResolved')?.payload.social_check.skill, 'deception')
})

test('Обсуждение нападения не открывает бой, прямая заявка открывает одно голосование', { timeout: runnerTimeout(90_000) }, async t => {
  const code = 'INTENT-ATTACK'
  const { say, journal, client } = await openCourt(t, code)
  const addressed = expectStatus(await say('addressed', 'Могу ли я атаковать короля Ареса?', { npc_id: king }))
  assert.ok(!types(addressed).some(type => ['PartyDecisionOpened', 'CombatStarted', 'NpcAssaulted'].includes(type)))
  for (const [key, words] of [
    ['question', 'Можно ли напасть на короля Ареса?'],
    ['not', 'Не хочу убить короля Ареса'],
    ['refuse', 'Я не хочу нападать на Ареса'],
    ['conditional-question', 'Если я атакую короля Ареса?'],
    ['condition', 'Если король откажет, нападу на Ареса'],
    ['quote', 'Я сказал: «Хочу напасть на Ареса»'],
    ['other', 'Кто-то хочет убить короля Ареса'],
    ['order', 'Арес приказывает атаковать Ивару'],
    ['consider', 'Думаю о том, что нападу на Ареса'],
  ]) {
    const reply = expectStatus(await say(key, words))
    assert.doesNotMatch(reply.narration, /так и происходит|никто не мешает|ничто этому не препятствует/iu)
    assert.ok(!types(reply).some(type => ['PartyDecisionOpened', 'CombatStarted', 'NpcAssaulted', 'NpcDied'].includes(type)))
  }
  const ambiguous = expectStatus(await say('choice', 'Напасть на Ареса или Ивару'))
  assert.ok(ambiguous.clarification)
  assert.match(ambiguous.narration, /Арес.*Ивара|Ивара.*Арес/u)
  assert.deepEqual(types(ambiguous), [])
  const attack = () => say('attack', 'Хочу убить короля Ареса', {
    scenarioHostilityVoters: { eligibleHeroIds: ['fake'], eligibleVoterIds: ['fake'] },
  })
  const result = expectStatus(await attack())
  assert.ok(types(result).includes('PartyDecisionOpened'), result.narration)
  assert.match(result.narration, /голосован/iu)
  assert.doesNotMatch(result.narration, /начинается бой|хватается за оружие|убит/iu)
  assert.ok(!types(result).some(type => ['CombatStarted', 'NpcAssaulted', 'NpcDied'].includes(type)))
  const initial = await journal()
  assert.equal(initial.state.agentInteraction.scenarioHostility.npcId, king)
  assert.deepEqual(initial.state.agentInteraction.eligibleActorIds, [actor])
  assert.equal(initial.state.mechanics.combat?.active ?? false, false)
  expectStatus(await attack())
  assert.equal((await journal()).events.length, initial.events.length)
  assert.equal((await say('attack', 'Я хочу напасть на Ивару')).status, 409)
  const blocked = expectStatus(await say('pending', 'Я хочу напасть на короля Ареса'))
  assert.deepEqual(types(blocked), [])
  assert.ok(!blocked.clarification)
  assert.match(blocked.narration, /голосован/iu)
  const decision = initial.state.agentInteraction
  expectStatus(await client.post('/api/campaigns/' + code + '/party-decisions/' + decision.id + '/votes', {
    actor_id: actor, option_id: 'decline', idempotency_key: 'decline',
  }))
  const after = await journal()
  assert.ok(!after.state.agentInteraction)
  expectStatus(await attack())
  const repeated = await journal()
  assert.ok(!repeated.state.agentInteraction)
  assert.equal(repeated.events.length, after.events.length)
  assert.ok(!expectStatus(await client.get('/api/rooms/' + code)).state.agentInteraction)
  const fresh = expectStatus(await say('new-attack', 'Я хочу напасть на короля Ареса'))
  assert.ok(types(fresh).includes('PartyDecisionOpened'), fresh.narration)
  assert.notEqual((await journal()).state.agentInteraction.id, decision.id)
})

test('Уточнение цели одним именем сохраняет ранее объявленное намерение', { timeout: runnerTimeout(90_000) }, async t => {
  const { say, journal } = await openCourt(t, 'INTENT-TARGET')
  const choice = expectStatus(await say('choice', 'Напасть на Ареса или Ивару'))
  const selected = expectStatus(await say('name', 'Ареса', { clarification_id: choice.clarification.id }))
  assert.ok(types(selected).includes('PartyDecisionOpened'), selected.narration)
  assert.equal((await journal()).state.agentInteraction.scenarioHostility.npcId, king)
  assert.ok(!types(selected).includes('NpcAssaulted'))
})

test('Без пленного и при обсуждении его судьбы нет решения, боя или ложного успеха', { timeout: runnerTimeout(90_000) }, async t => {
  const { say, journal } = await openCourt(t, 'INTENT-CAPTIVE')
  const before = await journal()
  for (const [index, words] of [
    'Отпускаю пленного Ареса', 'Казнить пленного Ареса', 'Передаю пленного короля Ареса страже',
    'Казнить Ареса?', 'Не отпускаю Ареса', '«Казнить Ареса»', 'Если казнить Ареса, что будет?', 'Отпустить Ареса или казнить',
  ].entries()) {
    const reply = expectStatus(await say('captive-' + index, words))
    assert.doesNotMatch(reply.narration, /так и происходит|никто не мешает|ничто этому не препятствует/iu)
    assert.ok(!reply.clarification && !reply.turn_consumed, words)
    assert.deepEqual(types(reply), [], words)
  }
  assert.equal((await journal()).events.length, before.events.length)
})

test('Отказ от задания отрядом открывает голосование только по поручению Ареса', { timeout: runnerTimeout(90_000) }, async t => {
  const code = 'INTENT-QUEST'
  const { say, client, server, journal } = await openCourt(t, code)
  const assigned = state => state.worldMemory.quests.find(q => q.responsibility?.npc_id === king)
  const quest = assigned((await journal()).state)
  assert.equal(quest.status, 'active')
  const ask = () => say('refuse', 'Мы отказываемся от поручения Ареса.')
  const result = expectStatus(await ask())
  assert.ok(types(result).includes('PartyDecisionOpened'), result.narration)
  const first = await journal()
  assert.equal(first.state.agentInteraction.questAbandonment.questId, quest.id)
  assert.equal(assigned(first.state).status, 'active')
  assert.deepEqual(first.state.agentInteraction.votes, {})
  const conflict = await client.post('/api/campaigns/' + code + '/quests/abandon', {
    actor_id: actor, quest_id: quest.id, idempotency_key: 'refuse',
  })
  assert.equal(conflict.status, 409)
  assert.equal(conflict.body.code, 'IDEMPOTENCY_CONFLICT')
  for (const words of ['Я отказываюсь от поручения Ареса. Остальные решают сами.', 'Кто рядом?', 'Мы отказываемся от задания Ареса.']) {
    const changed = await say('refuse', words)
    assert.equal(changed.status, 409)
    assert.equal(changed.body.code, 'IDEMPOTENCY_CONFLICT')
  }
  await server.restart()
  expectStatus(await ask())
  const restored = await journal()
  assert.equal(restored.events.length, first.events.length)
  assert.equal(restored.state.agentInteraction.id, first.state.agentInteraction.id)
})

test('Отказ служить королю без обращения не выдаёт кошель и не решает за отряд', { timeout: runnerTimeout(90_000) }, async t => {
  const { say, journal } = await openCourt(t, 'INTENT-SERVICE')
  const before = (await journal()).state
  const result = expectStatus(await say('service', 'Я отказываюсь служить королю Аресу. Не беру кошель и не принимаю поручение'))
  assert.equal(result.mechanics.find(e => e.event_type === 'DialogueOptionChosen')?.payload.option_id, 'refuse-service', result.narration)
  assert.ok(!types(result).some(type => ['PartyDecisionOpened', 'QuestAccepted', 'QuestResolved'].includes(type)))
  const after = (await journal()).state
  assert.deepEqual(after.players[0].currency, before.players[0].currency)
})

test('Слова против короля идут в авторский разговор без выдуманной улики', { timeout: runnerTimeout(90_000) }, async t => {
  const { say, journal } = await openCourt(t, 'INTENT-COURT')
  const about = expectStatus(await say('about', 'Арес, я отказываюсь от службы?', { npc_id: king }))
  assert.ok(!types(about).includes('DialogueOptionChosen'))
  const refuse = expectStatus(await say('refuse', 'Я отказываюсь от поручения Ареса. Остальные решают сами.'))
  assert.equal(refuse.mechanics.find(e => e.event_type === 'DialogueOptionChosen')?.payload.option_id, 'refuse-service', refuse.narration)
  assert.ok(!types(refuse).some(type => ['PartyDecisionOpened', 'QuestResolved'].includes(type)))
  const accuse = expectStatus(await say('accuse', 'Маршал Ивара, я требую публичного расследования. Арес солгал нам о Вулканисе. Вы готовы выступить свидетелем?', { npc_id: marshal }))
  assert.equal(accuse.mechanics.find(e => e.event_type === 'DialogueOptionChosen')?.payload.option_id, 'accuse', accuse.narration)
  assert.ok(!types(accuse).some(type => ['KnowledgeRevealed', 'QuestResolved'].includes(type)))
  assert.ok(!accuse.mechanics.some(e => e.payload?.social_check?.skill === 'deception'))
  const data = await journal()
  assert.ok(!data.events.some(event => event.event_type === 'ScenarioTreatyConcluded'))
})
