// Разговор с вариантами через основной сайт: проекция вариантов игроку,
// команда своим героем, ответ собеседника в летописи, повтор ключа, отказы.
// Этап 1 `docs/offline-playable-plan.md`: король Арес отвечает по-авторски, а не
// «Больше мне сказать нечего».
import assert from 'node:assert/strict'
import test from 'node:test'

import { buildScenarioArcPlan, scenarioForWorldTemplate, scenarioSecretsFor } from './kit/fixtures.mjs'
import { addPlayer, createCampaign, expectStatus, registerUser, sendCommand, setupAdmin, startTestServer } from './kit/http.mjs'
import { appendJournal, readJournal } from './kit/journal.mjs'
import { runnerTimeout } from './shared-runner-timeout.mjs'

const SESSION = 'DIALOGUE-API'
const ARES = 'astohan-ares'
const hero = (id, character) => ({
  id, character, name: character, role: 'Воин · ур. 7', species: 'Человек', background: 'Солдат', level: 7, hp: 70, maxHp: 70, armor: 18, speed: 30,
})

test('игрок выбирает вариант у Ареса: ответ в летописи от его имени, повтор и чужой герой', { timeout: runnerTimeout(60_000) }, async (t) => {
  const server = await startTestServer(t, { storagePrefix: 'skazanie-dialogue-api-' })
  const { client: gm } = await setupAdmin(server)
  await createCampaign(gm, { code: SESSION, bootstrap: { partyName: 'Отряд', worldTemplateId: 'astohan-plains', players: [hero('dlg-hero', 'Мирт'), hero('dlg-ally', 'Лиса')] } })
  const { client: player } = await addPlayer(server, gm, SESSION, { heroIds: ['dlg-hero'] })

  const room = expectStatus(await player.get(`/api/rooms/${SESSION}`))
  const ares = room.state.scene_dialogues?.[ARES]
  assert.ok(ares, JSON.stringify(Object.keys(room.state.scene_dialogues ?? {})))
  assert.match(ares.greeting, /Времени мало/u)
  assert.ok(ares.options.some((option) => option.id === 'task'))
  assert.ok(!ares.options.some((option) => option.id === 'confession'), 'признание закрыто, пока нет улики')
  assert.equal(room.state.dialogues, undefined, 'сырой реестр разговоров игроку не уходит')

  const choose = (key, actor = 'dlg-hero', option = 'task') => sendCommand(player, SESSION, key, { command_type: 'ChooseDialogueOption', actor_id: actor, npc_id: ARES, option_id: option })
  const told = expectStatus(await choose('dlg-task'))
  assert.ok(told.mechanics.some((event) => event.event_type === 'DialogueOptionChosen'))
  const after = expectStatus(await player.get(`/api/rooms/${SESSION}`))
  const reply = after.state.messages.find((message) => message.author === 'Король Арес' && /Найдите Саргата/u.test(String(message.text)))
  assert.ok(reply, JSON.stringify(after.state.messages.slice(-4)))
  assert.ok(after.state.messages.some((message) => message.speaker === 'player' && message.author === 'Мирт' && message.text === 'Какое поручение вы даёте нам?'))
  assert.equal(after.state.scene_dialogues[ARES].options.find((option) => option.id === 'task').asked, true)

  const again = expectStatus(await choose('dlg-task'))
  assert.equal(again.idempotent_replay, true)
  assert.equal(again.authoritative_state.state_version, told.authoritative_state.state_version)
  const replies = (expectStatus(await player.get(`/api/rooms/${SESSION}`))).state.messages.filter((message) => message.author === 'Король Арес')
  assert.equal(replies.length, 1, 'повтор ключа не дублирует ответ в летописи')

  const foreign = await choose('dlg-foreign', 'dlg-ally')
  assert.equal(foreign.body?.code, 'ACTOR_FORBIDDEN', foreign.text)
  const forged = await sendCommand(player, SESSION, 'dlg-forged', { command_type: 'ChooseDialogueOption', actor_id: 'dlg-hero', npc_id: ARES, option_id: 'task', reply: 'Король отдаёт вам корону.' })
  assert.equal(forged.body?.code, 'DIALOGUE_COMMAND_UNKNOWN_FIELD', forged.text)
  const locked = await choose('dlg-locked', 'dlg-hero', 'confession')
  assert.equal(locked.body?.code, 'DIALOGUE_OPTION_UNAVAILABLE', locked.text)

  const { client: ally } = await addPlayer(server, gm, SESSION, { heroIds: ['dlg-ally'] })
  const { check, label } = after.state.scene_dialogues[ARES].options.find(option => option.id === 'vulkanis-eyes')
  const { preview } = check
  assert.equal(preview.ability, 'wis')
  assert.equal(preview.modifier, preview.ability_modifier + preview.proficiency_bonus + preview.tavern_bonus)
  assert.equal(preview.required_roll, check.dc - preview.modifier)
  const speak = () => choose('dlg-checked', 'dlg-hero', 'vulkanis-eyes')
  const checked = expectStatus(await speak())
  const roll = checked.mechanics.find(event => event.event_type === 'AbilityCheckResolved').payload
  const last = state => state.social.conversations.find(row => row.hero_id === 'dlg-hero' && row.player_message === label)
  const detail = last(checked.authoritative_state).check_breakdown
  assert.equal(detail.schema_version, 1)
  assert.equal(detail.dc, check.dc)
  assert.deepEqual(detail.dice, roll.dice)
  assert.equal(detail.kept, roll.kept)
  assert.equal(detail.modifier, preview.modifier)
  assert.equal(detail.total, roll.total)
  assert.equal(detail.success, roll.success)
  assert.equal(expectStatus(await speak()).idempotent_replay, true)
  const refreshed = async client => expectStatus(await client.get(`/api/rooms/${SESSION}`)).state
  assert.deepEqual(last(await refreshed(player)).check_breakdown, detail)
  assert.equal(last(await refreshed(ally))?.check_breakdown, undefined)
})

test('признание Гедрика доступно обоим слушателям в ответе хранителя и сохраняется при replay', { timeout: runnerTimeout(60_000) }, async (t) => {
  const code = 'GEDRIK-LORE'
  const npcId = 'astohan-gedrik'
  const location = 'Лагерь Тихой Стражи'
  const locationId = 'astohan-quiet-watch-camp'
  const speaker = 'gedrik-speaker'
  const listener = 'gedrik-listener'
  const reserve = 'gedrik-reserve'
  const oldFact = 'fact:legacy-testimony'
  const privateFact = 'fact:private-testimony'
  const campaignConcept = { arc: await buildScenarioArcPlan(await scenarioForWorldTemplate('astohan-plains')) }
  const { fact_id: confessionFact, clue } = (await scenarioSecretsFor({ campaignConcept }, locationId)).find((secret) => secret.clue_id === 'camp-gedrik')
  const secret = (id, summary) => ({ id, subject_id: npcId, predicate: 'gm_secret', visibility: 'gm_only', summary })
  const server = await startTestServer(t, {
    dice: { unmatched: 'random', rules: [{ sides: 20, value: 'max' }] },
  })
  const { client: gm } = await setupAdmin(server)
  await createCampaign(gm, { code, state: {
    campaignConcept,
    scene: { location, location_id: locationId },
    players: [hero(speaker, 'Мирт'), hero(listener, 'Лиса'), hero(reserve, 'Тавин')],
    activePlayerId: speaker,
    partyMemberIds: [speaker, listener],
    social: { npcs: [{ id: npcId, name: 'Гедрик Сол', location, visibility: 'party' }] },
    worldMemory: {
      entities: [{ id: npcId, kind: 'npc', name: 'Гедрик Сол', visibility: 'party' }],
      facts: [secret(confessionFact, clue), secret(oldFact, 'Гедрик спрятал сапфир в колодце.'), secret(privateFact, 'Серебряный ключ лежит под дубом.')],
    },
  } })
  await server.stop()
  await appendJournal(server, code, { idempotency_key: 'old-testimony', command_id: 'old-testimony', events: [{
    event_type: 'KnowledgeRevealed', actor_id: speaker, target_ids: [speaker, listener], visibility: 'party',
    payload: { knowledge_id: 'dialogue:old-testimony:knowledge', hero_id: speaker, fact_id: oldFact, source_kind: 'npc' },
  }] })
  await server.start()
  const { client: player } = await addPlayer(server, gm, code, { heroIds: [speaker] })
  const { client: ally } = await addPlayer(server, gm, code, { heroIds: [listener] })
  const { client: outsider } = await registerUser(server)
  expectStatus(await sendCommand(gm, code, 'private-testimony', {
    command_type: 'RecordKnowledgeRevelation', fact_id: privateFact, target_ids: [speaker],
  }))
  const choose = (optionId) => sendCommand(player, code, optionId, {
    command_type: 'ChooseDialogueOption', actor_id: speaker, npc_id: npcId, option_id: optionId,
  })
  expectStatus(await choose('read'))
  const result = expectStatus(await choose('confess-guilt'))
  const reply = result.mechanics.find((event) => event.event_type === 'DialogueOptionChosen')?.payload.reply
  assert.match(reply, /разбил яйца/u)

  for (const [client, id] of [[player, speaker], [ally, listener]]) {
    const room = expectStatus(await client.get(`/api/rooms/${code}`))
    assert.ok(room.state.messages.some((message) => message.author === 'Гедрик Сол' && message.text === reply))
    const answer = expectStatus(await client.post('/api/narrate', {
      campaign_id: code, actor_id: id, action: 'Что мы знаем о кладке Вулканиса?', idempotency_key: `lore-${id}`,
    }))
    assert.equal(answer.provider, 'AgentWorldkeeper')
    assert.ok(answer.narration.includes(clue), `${id}: ${answer.narration}`)
    assert.equal(room.state.worldMemory.facts.some((fact) => fact.id === privateFact), id === speaker)
    assert.equal(room.state.worldMemory.facts.some((fact) => fact.id === oldFact), id === speaker)
  }
  expectStatus(await outsider.get(`/api/rooms/${code}`), 403)
  assert.equal(expectStatus(await choose('confess-guilt')).idempotent_replay, true)
  const { state } = await readJournal(server, code, { useSnapshots: false })
  const holders = (factId) => state.worldMemory.knowledge_ledger.filter((entry) => entry.fact_id === factId).map((entry) => entry.hero_id)
  assert.deepEqual(holders(confessionFact), [speaker, listener])
  assert.deepEqual(holders(oldFact), [speaker])
  assert.deepEqual(holders(privateFact), [speaker])
})

test('личная улика мельницы открывает вопросы и выбор судьбы Тобана только узнавшему герою', { timeout: runnerTimeout(90_000) }, async (t) => {
  const code = 'MILL-KNOWLEDGE'
  const npcId = 'astohan-toban'
  const speaker = 'mill-speaker'
  const listener = 'mill-listener'
  const location = 'Редстоуновка'
  const locationId = 'astohan-redstone'
  const campaignConcept = { arc: await buildScenarioArcPlan(await scenarioForWorldTemplate('astohan-plains')) }
  const { fact_id: factId, clue } = (await scenarioSecretsFor({ campaignConcept }, locationId)).find((secret) => secret.clue_id === 'redstone-mill')
  const server = await startTestServer(t, { storagePrefix: 'skazanie-mill-dialogue-' })
  const { client: gm } = await setupAdmin(server)
  await createCampaign(gm, { code, state: {
    campaignConcept,
    scene: { location, location_id: locationId },
    players: [hero(speaker, 'Мирт'), hero(listener, 'Лиса')],
    activePlayerId: speaker,
    partyMemberIds: [speaker, listener],
    social: { npcs: [{ id: npcId, name: 'Тобан', location, visibility: 'party' }] },
    worldMemory: {
      entities: [{ id: npcId, kind: 'npc', name: 'Тобан', visibility: 'party' }],
      facts: [{ id: factId, subject_id: npcId, predicate: 'gm_secret', visibility: 'gm_only', summary: clue }],
    },
  } })
  const { client: first } = await addPlayer(server, gm, code, { heroIds: [speaker] })
  const { client: second } = await addPlayer(server, gm, code, { heroIds: [listener] })
  const reveal = (id) => sendCommand(gm, code, `mill-clue-${id}`, {
    command_type: 'RecordKnowledgeRevelation', fact_id: factId, target_ids: [id],
  })
  const available = async (client, known) => {
    const { state } = expectStatus(await client.get(`/api/rooms/${code}`))
    const options = state.scene_dialogues[npcId].options.map((option) => option.id)
    assert.equal(state.worldMemory.facts.some((fact) => fact.id === factId), known)
    assert.equal(state.dialogue_evidence?.find(e => e.id === 'redstone-mill')?.text, known ? clue : undefined)
    for (const id of ['correspondence', 'expose', 'turn', 'release']) {
      assert.equal(options.includes(id), known, id)
      const offered = state.scene_dialogues[npcId].options.find(o => o.id === id)
      assert.deepEqual(offered?.evidence_ids, known ? ['redstone-mill'] : undefined)
    }
  }
  await available(second, false)
  expectStatus(await reveal(speaker))
  const before = await readJournal(server, code)
  await available(first, true)
  await available(second, false)
  for (const id of ['correspondence', 'expose']) {
    const locked = await sendCommand(second, code, `locked-${id}`, {
      command_type: 'ChooseDialogueOption', actor_id: listener, npc_id: npcId, option_id: id,
    })
    assert.equal(locked.body?.code, 'DIALOGUE_OPTION_UNAVAILABLE', locked.text)
  }
  assert.equal((await readJournal(server, code)).events.length, before.events.length)
  await server.restart()
  await available(second, false)
  expectStatus(await reveal(listener))
  await available(second, true)
  const ready = (await readJournal(server, code)).state
  const result = expectStatus(await second.post('/api/narrate', {
    campaign_id: code, actor_id: listener, npc_id: npcId, request_kind: 'action',
    action: 'Что ты пишешь о путниках?', idempotency_key: 'mill-letters',
  }))
  const chosen = result.mechanics.filter(event => event.event_type === 'DialogueOptionChosen')
  assert.deepEqual(chosen.map(event => event.payload.option_id), ['correspondence'])
  assert.ok(!result.mechanics.some(event => event.event_type === 'AbilityCheckResolved'))
  const after = (await readJournal(server, code)).state
  assert.deepEqual(after.mechanics.resources, ready.mechanics.resources)
  const actor = state => state.players.find(player => player.id === listener)
  assert.deepEqual(actor(after).inventory, actor(ready).inventory)
  assert.deepEqual(actor(after).currency, actor(ready).currency)
})

const reportQuestion = 'Изучаю донесение о сожжённой Пепельной заставе: кто открыл ворота и откуда начинаются следы когтей?'

async function reportScene(t, code, d20) {
  const server = await startTestServer(t, { dice: { unmatched: 'random', rules: [{ sides: 20, value: d20 }] } })
  const { client: gm } = await setupAdmin(server)
  await createCampaign(gm, { code, bootstrap: {
    partyName: 'Отряд', worldTemplateId: 'astohan-plains', rulesetId: 'dnd_5e_2014', campaignMode: 'adventure',
    players: [hero('thorvald', 'Торвальд'), { ...hero('lada', 'Лада'), abilities: { wis: 18 } }],
  } })
  const { client: first } = await addPlayer(server, gm, code, { heroIds: ['thorvald'] })
  const { client: second } = await addPlayer(server, gm, code, { heroIds: ['lada'] })
  const narrate = async (id, action, extra = {}) => expectStatus(await second.post('/api/narrate', {
    campaign_id: code, actor_id: 'lada', idempotency_key: id, action, manual_roll: true, ...extra,
  }))
  const listen = async () => expectStatus(await sendCommand(first, code, 'ask-ivara', {
    command_type: 'ChooseDialogueOption', actor_id: 'thorvald', npc_id: 'astohan-ivara', option_id: 'ash-watch-report',
  }))
  return { server, second, narrate, listen }
}

test('Лада перечитывает донесение после того, как Торвальд узнал о воротах у Ивары', { timeout: runnerTimeout(90_000) }, async (t) => {
  const code = 'ASH-REPORT-RECALL'
  const { server, narrate, listen } = await reportScene(t, code, 18)
  const told = await listen()
  assert.ok(told.mechanics.some((event) => event.event_type === 'KnowledgeRevealed'))
  const journal = async () => (await readJournal(server, code, { useSnapshots: false })).events.length
  const before = await journal()
  const result = await narrate('study', reportQuestion)
  assert.match(result.narration, /ворота открыли изнутри.*следы когтей.*за стен/u)
  assert.match(result.narration, /Имени .* в донесении нет/u)
  assert.equal(result.turn_consumed, false)
  assert.ok(!result.check)
  assert.deepEqual(result.mechanics ?? [], [])
  assert.equal((await narrate('study-again', reportQuestion)).narration, result.narration)
  assert.equal(await journal(), before)
  const fresh = await narrate('seal', 'Подношу донесения к свету и проверяю, вскрывали ли их')
  assert.equal(fresh.check?.skill, 'investigation', fresh.narration)
})

for (const d20 of [1, 18]) {
  test(`Первый осмотр донесения сохраняет проверку и исход при d20 = ${d20}`, { timeout: runnerTimeout(90_000) }, async (t) => {
    const code = `ASH-REPORT-CHECK-${d20}`
    const { second, narrate } = await reportScene(t, code, d20)
    const offer = await narrate('study', reportQuestion)
    assert.equal(offer.check?.skill, 'perception')
    const roll = expectStatus(await second.post('/api/roll', { campaignId: code, playerId: 'lada', checkId: offer.check.check_id }))
    assert.equal(roll.success, d20 === 18)
    const result = await narrate('study-roll', reportQuestion, { roll: { roll_id: roll.roll_id } })
    const checks = result.mechanics.filter((event) => event.event_type === 'AbilityCheckResolved')
    assert.deepEqual(checks.map((event) => event.payload.success), [roll.success])
    const discoveries = result.mechanics.filter((event) => event.event_type === 'WorldFactRecorded')
    assert.equal(discoveries.length, roll.success ? 1 : 0)
    if (roll.success) {
      assert.match(result.narration, /ворота открыли изнутри/u)
      const reread = await narrate('reread', reportQuestion)
      assert.match(reread.narration, /ворота открыли изнутри/u)
      assert.ok(!reread.check)
      assert.deepEqual(reread.mechanics ?? [], [])
    } else {
      assert.ok(result.mechanics.some((event) => event.event_type === 'TimeAdvanced'))
      assert.doesNotMatch(result.narration, /ворота открыли изнутри|Имени .* в донесении нет/u)
    }
  })
}

test('Арес. Каждый герой сам получает поручение и отправляется в Штормберг', { timeout: runnerTimeout(90_000) }, async t => {
  const code = 'ARES-DEPART'
  const server = await startTestServer(t, { storagePrefix: 'skazanie-depart-' })
  const { client: gm } = await setupAdmin(server)
  await createCampaign(gm, { code, bootstrap: {
    partyName: 'Вестники', worldTemplateId: 'astohan-plains', campaignMode: 'adventure',
    players: [hero('mirta', 'Мирта'), hero('gleb', 'Глеб')],
  } })
  const { client: a } = await addPlayer(server, gm, code, { heroIds: ['mirta'] })
  const { client: b } = await addPlayer(server, gm, code, { heroIds: ['gleb'] })
  const view = async client => expectStatus(await client.get('/api/rooms/' + code)).state
  const option = (state, id) => state.scene_dialogues[ARES].options.find(o => o.id === id)
  const choose = (client, actor_id, option_id, key = actor_id + '-' + option_id) => sendCommand(client, code, key, {
    command_type: 'ChooseDialogueOption', actor_id, npc_id: ARES, option_id,
  })
  const step = (client, actor_id, key) => sendCommand(client, code, key, {
    command_type: 'MoveActor', actor_id, world_walk: { version: 1, path: [{ x: 1104, z: 223 }] },
  })
  const travel = (key, action) => a.post('/api/narrate', {
    campaignId: code, actor_id: 'mirta', idempotency_key: key, action,
  })
  const map = '[ГЛОБАЛЬНАЯ КАРТА] [destination_location_id=astohan-ash-watch] Отряд предлагает отправиться из «Штормберг» в «Пепельная застава».'
  const before = await view(a)
  assert.deepEqual(before.awaiting_departure, ['mirta'])
  assert.equal(option(before, 'depart'), undefined)
  assert.equal(expectStatus(await choose(a, 'mirta', 'depart', 'early'), 400).code, 'DIALOGUE_OPTION_UNAVAILABLE')
  assert.equal(expectStatus(await step(a, 'mirta', 'early-walk'), 400).code, 'WORLD_DEPARTURE_REQUIRED')
  assert.equal(expectStatus(await travel('early-map', map), 400).code, 'WORLD_DEPARTURE_REQUIRED')
  const result = expectStatus(await choose(a, 'mirta', 'task'))
  const explanation = result.mechanics.find(e => e.event_type === 'DialogueOptionChosen')
  assert.match(explanation.payload.reply, /Готовы ли вы отправляться\?/u)
  assert.equal(option(result.authoritative_state, 'depart').label, 'Отправиться')
  assert.equal(option(result.authoritative_state, 'depart').ends, true)
  assert.equal(expectStatus(await choose(a, 'mirta', 'depart', 'mirta-task'), 409).code, 'IDEMPOTENCY_CONFLICT')
  assert.equal(expectStatus(await travel('early-speech', 'Идём на Пепельную заставу.'), 400).code, 'WORLD_DEPARTURE_REQUIRED')
  expectStatus(await choose(a, 'mirta', 'sargat'))
  assert.deepEqual((await view(a)).awaiting_departure, ['mirta'])
  assert.equal(option(await view(b), 'task').asked, false)
  assert.equal(option(await view(b), 'depart'), undefined)
  assert.equal(expectStatus(await choose(b, 'mirta', 'depart', 'foreign'), 403).code, 'ACTOR_FORBIDDEN')
  const depart = () => choose(a, 'mirta', 'depart')
  const left = expectStatus(await depart())
  assert.equal(left.authoritative_state.awaiting_departure, undefined)
  assert.equal(option(left.authoritative_state, 'depart'), undefined)
  assert.equal(left.mechanics.some(e => e.event_type === 'SceneAdvanced'), false)
  assert.equal(expectStatus(await depart()).idempotent_replay, true)
  assert.equal(expectStatus(await choose(a, 'mirta', 'depart', 'twice'), 400).code, 'DIALOGUE_OPTION_UNAVAILABLE')
  assert.equal(expectStatus(await travel('other-waits', map), 400).code, 'WORLD_DEPARTURE_REQUIRED')
  assert.equal((await view(a)).scene.location_id, 'astohan-stormberg')
  expectStatus(await step(a, 'mirta', 'first-walk'))
  await server.restart()
  assert.equal((await view(a)).awaiting_departure, undefined)
  assert.deepEqual((await view(b)).awaiting_departure, ['gleb'])
  assert.equal(expectStatus(await step(b, 'gleb', 'other-walk'), 400).code, 'WORLD_DEPARTURE_REQUIRED')
  expectStatus(await choose(b, 'gleb', 'task'))
  expectStatus(await choose(b, 'gleb', 'depart'))
  expectStatus(await step(b, 'gleb', 'second-walk'))
  const replay = await readJournal(server, code, { useSnapshots: false })
  assert.deepEqual(replay.state.dialogues[ARES].chosen.depart, ['mirta', 'gleb'])
  assert.equal(replay.events.filter(e => e.event_type === 'DialogueOptionChosen' && e.payload.option_id === 'depart').length, 2)
})

test('Арес. У отказавшегося от службы героя остаётся путь на равнины', { timeout: runnerTimeout(60_000) }, async t => {
  const code = 'ARES-OWN-ROAD'
  const server = await startTestServer(t)
  const { client: gm } = await setupAdmin(server)
  await createCampaign(gm, { code, bootstrap: {
    partyName: 'Вольные', worldTemplateId: 'astohan-plains', campaignMode: 'adventure', players: [hero('mirta', 'Мирта')],
  } })
  const { client } = await addPlayer(server, gm, code, { heroIds: ['mirta'] })
  const travel = idempotency_key => client.post('/api/narrate', {
    campaignId: code, actor_id: 'mirta', idempotency_key, action: 'Идём на Пепельную заставу.',
  })
  assert.equal(expectStatus(await travel('before'), 400).code, 'WORLD_DEPARTURE_REQUIRED')
  const result = expectStatus(await sendCommand(client, code, 'refuse', {
    command_type: 'ChooseDialogueOption', npc_id: ARES, actor_id: 'mirta', option_id: 'refuse-service',
  }))
  assert.equal(result.authoritative_state.awaiting_departure, undefined)
  assert.equal(expectStatus(await travel('independent')).authoritative_state.scene.location_id, 'astohan-ash-watch')
})
