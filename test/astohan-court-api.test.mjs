// Двор Штормберга. Настроение, полномочия и улики проверяет сервер при
// каждом запросе, даже если у игрока ещё открыта старая карточка Ареса.
import assert from 'node:assert/strict'
import test from 'node:test'

import { createCampaignState, normalizeCampaignState, readMap, replayEvents, scenarioClueFactId, scenarioSecretsFor } from './kit/fixtures.mjs'
import { addPlayer, createCampaign, expectStatus, sendCommand, setupAdmin, startTestServer } from './kit/http.mjs'
import { readJournal } from './kit/journal.mjs'
import { runnerTimeout } from './shared-runner-timeout.mjs'

const ares = 'astohan-ares'
const ivara = 'astohan-ivara'
const oren = 'astohan-oren'
const report = 'quest:astohan-crown-report'
const hero = 'court-mir'
const ally = 'court-lis'
const player = (id, name) => ({
  id, name, character: name, characterClass: 'fighter', level: 7, hp: 60, maxHp: 60, armor: 16,
  abilities: { str: 16, dex: 10, con: 14, int: 9, wis: 10, cha: 10 }, inventory: [],
})
const options = (state, npc = ares) => state.scene_dialogues?.[npc]?.options?.map(o => o.id) ?? []
const events = (body, type) => (body.mechanics ?? []).filter(e => e.event_type === type)
const choice = (body) => events(body, 'DialogueOptionChosen')[0]?.payload

async function court(t, code, seed = [], prepare) {
  const server = await startTestServer(t, {
    storagePrefix: 'skazanie-astohan-court-', dice: { rules: [{ sides: 20, value: 'max' }] },
  })
  const { client: gm } = await setupAdmin(server)
  let state = await normalizeCampaignState(await createCampaignState({
    code, worldTemplateId: 'astohan-plains', campaignMode: 'adventure', rulesetId: 'dnd_5e_2014',
    players: [player(hero, 'Мирт'), player(ally, 'Лиса')],
  }))
  // В настоящей игре запись Гедрика добавляется при первом посещении
  // лагеря. Без неё старое событие раскрытия правильно игнорируется.
  if (seed.some(e => e.payload?.fact_id?.endsWith(':camp-gedrik'))) {
    const secret = (await scenarioSecretsFor(state, 'astohan-quiet-watch-camp')).find(s => s.clue_id === 'camp-gedrik')
    state.worldMemory.facts.push({
      id: secret.fact_id, subject_id: 'astohan-gedrik', predicate: 'gm_secret',
      summary: secret.clue, status: 'active', visibility: 'gm_only',
    })
  }
  if (seed.length) state = await replayEvents(state, seed)
  prepare?.(state)
  await createCampaign(gm, { code, state: { ...state, locationMaps: undefined, messages: [], battleLog: [] } })
  const seat = async (id) => {
    const { client } = await addPlayer(server, gm, code, { heroIds: [id] })
    return {
      room: async () => expectStatus(await client.get(`/api/rooms/${code}`)).state,
      say: (key, action, npc_id) => client.post('/api/narrate', {
        campaign_id: code, actor_id: id, action, npc_id, idempotency_key: key,
      }),
      choose: (key, option_id, npc_id = ares, actor_id = id) => sendCommand(client, code, key, {
        command_type: 'ChooseDialogueOption', npc_id, actor_id, option_id,
      }),
      accept: key => client.post(`/api/campaigns/${code}/quests/accept`, {
        quest_id: report, actor_id: id, idempotency_key: key,
      }),
    }
  }
  const log = async (useSnapshots = true) => readJournal(server, code, { useSnapshots })
  const advance = (key, amount) => sendCommand(gm, code, key, { command_type: 'AdvanceTime', actor_id: hero, amount, unit: 'minute' })
  return { server, first: await seat(hero), second: await seat(ally), log, advance }
}

test('оба героя видят галерею Ареса целиком, за закрытыми дверями остаётся туман', { timeout: runnerTimeout(90_000) }, async t => {
  const { first, second, log, server } = await court(t, 'COURT-VIEW', [], state => {
    const npc = state.social.npcs.find(n => n.id === oren)
    npc.visibility = 'gm_only'
    npc.reveal_on_presence = false
  })
  const original = (await log()).state.scene
  const map = await readMap(original.map)
  const gallery = map.cells.filter(c => c.zone === 'gallery')
  assert.equal(gallery.length, 112)
  assert.ok(gallery.some(c => !c.revealed))
  const check = async state => {
    const shown = await readMap(state.scene.map)
    const lit = gallery.filter(c => shown.cellAt(c.x, c.y)?.revealed)
    assert.equal(lit.length, gallery.length)
    for (const cell of map.cells) {
      const { x, y } = cell
      const expected = cell.zone === 'gallery' || cell.revealed
      assert.equal(shown.cellAt(x, y)?.revealed, expected)
      assert.equal(state.scene.cells.find(c => c.x === x && c.y === y)?.revealed, expected)
    }
    assert.ok(shown.props.some(prop => prop.id === 'throne'))
    assert.ok(!shown.props.some(prop => ['council-table', 'archive-desk', 'east-chest'].includes(prop.id)))
    assert.ok(!shown.zones.some(zone => ['war-room', 'archive'].includes(zone.id)))
    assert.ok(state.scene_npcs.some(n => n.id === ares))
    assert.ok(!state.scene_npcs.some(n => n.id === oren))
  }
  await check(await first.room())
  await check(await second.room())
  await server.restart()
  await check(await second.room())
  assert.deepEqual((await log(false)).state.scene.map, original.map)
})

test('личный отказ закрывает поручение и снабжение одному герою, второй берёт своё', { timeout: runnerTimeout(90_000) }, async t => {
  const { first, second, server, log } = await court(t, 'COURT-SPLIT')
  const before = await first.room()
  assert.ok(options(before).includes('task'))
  assert.ok(!options(before).includes('reconcile'))
  assert.ok(!options(before).includes('confession'))
  assert.equal((await first.choose('other', 'refuse-service', ares, ally)).body.code, 'ACTOR_FORBIDDEN')
  const decline = expectStatus(await first.choose('decline', 'refuse-service'))
  assert.match(choice(decline).reply, /сам|вольн/iu)
  assert.equal(events(decline, 'WorldFactRecorded').length, 1)
  assert.equal(expectStatus(await first.choose('decline', 'refuse-service')).idempotent_replay, true)
  assert.equal((await first.choose('decline', 'task')).body.code, 'IDEMPOTENCY_CONFLICT')
  const denied = await first.room()
  assert.equal(denied.scenario_court, null)
  assert.equal((await second.room()).scenario_court.purse_available, true)
  assert.equal(denied.worldMemory.quests.find(q => q.id === report).can_accept, false)
  assert.equal((await second.room()).worldMemory.quests.find(q => q.id === report).can_accept, undefined)
  assert.doesNotMatch(denied.scene.objective, /Получить поручение|кошель/iu)
  const active = denied.worldMemory.quests.filter(q => q.status === 'active')
  assert.doesNotMatch(active.flatMap(q => [q.title, ...(q.objectives ?? [])]).join(' '), /Получить поручение Ареса|Получить кошель короля/iu)
  assert.match((await second.room()).scene.objective, /поручение/iu)
  assert.ok(!options(denied).some(id => ['task', 'reward', 'purse', 'armory', 'refuse-service'].includes(id)))
  assert.ok(options(await second.room()).includes('task'))
  assert.equal((await first.accept('refused-report')).body.code, 'QUEST_DECISION_UNAVAILABLE')
  for (const id of ['task', 'purse', 'armory']) {
    assert.equal((await first.choose(`stale-${id}`, id)).body.code, 'DIALOGUE_OPTION_UNAVAILABLE')
  }
  await first.say('purse', 'Берём кошель короля')
  await first.say('cloak', 'Беру плащ защиты из оружейной')
  const ask = await first.say('task', 'Какое ваше поручение?', ares)
  assert.doesNotMatch(ask.body.narration ?? '', /Найдите Саргата/u)
  const paid = expectStatus(await second.choose('second-purse', 'purse'))
  assert.equal(events(paid, 'ScenarioPurseGranted').length, 1)
  expectStatus(await second.choose('open', 'armory'))
  assert.ok(!options(await first.room()).includes('armory-cloak'))
  expectStatus(await second.choose('take', 'armory-cloak'))
  const journal = await log()
  for (const kind of ['ScenarioPurseGranted', 'ScenarioArmoryItemChosen']) {
    assert.deepEqual(journal.events.filter(e => e.event_type === kind).map(e => e.actor_id), [ally])
  }
  await server.restart()
  assert.ok(!options(await first.room()).includes('task'))
  assert.ok(options(await second.room()).includes('task'))
  const replay = await log(false)
  assert.deepEqual(replay.state.dialogues, journal.state.dialogues)
  assert.deepEqual(replay.state.worldMemory.facts, journal.state.worldMemory.facts)
})

test('после гибели Ареса казна закрыта и архивист отвечает живым героям', { timeout: runnerTimeout(90_000) }, async t => {
  const { first, log } = await court(t, 'COURT-LOSS', [{
    event_type: 'NpcDied', event_id: 'court-death', actor_id: hero, target_ids: [ares], visibility: 'party',
    payload: { npc_id: ares, npc_name: 'Король Арес', location_id: 'astohan-stormberg' },
  }])
  assert.deepEqual(options(await first.room()), [])
  assert.equal((await first.room()).scenario_court, null)
  await first.say('purse', 'Берём кошель короля')
  await first.say('armory', 'Беру плащ защиты из оружейной')
  assert.equal((await first.accept('vacancy')).body.code, 'QUEST_DECISION_UNAVAILABLE')
  const roster = choice(expectStatus(await first.choose('roster', 'campaign-roster', oren)))
  assert.doesNotMatch(roster.reply, /из живых, кроме короля/iu)
  assert.match(roster.reply, /Гедрик/u)
  const evidence = expectStatus(await first.choose('journal', 'journal', oren))
  assert.equal(events(evidence, 'KnowledgeRevealed').length, 1)
  const { events: history } = await log()
  assert.equal(history.some(e => ['ScenarioPurseGranted', 'ScenarioArmoryItemChosen', 'QuestAccepted'].includes(e.event_type)), false)
})

test('живой Арес вне Штормберга не распоряжается выдачей кошеля на расстоянии', { timeout: runnerTimeout(90_000) }, async t => {
  const { first, log } = await court(t, 'COURT-AWAY', [], state => {
    state.social.npcs.find(n => n.id === ares).location = 'Митглайд'
  })
  const room = await first.room()
  assert.equal(room.scenario_court, null)
  assert.deepEqual(options(room), [])
  assert.equal((await first.choose('stale', 'purse')).body.code, 'DIALOGUE_NPC_ABSENT')
  assert.equal((await first.say('purse', 'Берём кошель короля')).body.code, 'CROWN_SERVICE_UNAVAILABLE')
  assert.equal((await first.say('armor', 'Беру плащ защиты из оружейной')).body.code, 'CROWN_SERVICE_UNAVAILABLE')
  assert.equal((await log()).events.some(e => ['DieRolled', 'ScenarioPurseGranted', 'ScenarioArmoryItemChosen'].includes(e.event_type)), false)
})

test('Ивара принимает донесение только после назначения и не открывает казну Ареса', { timeout: runnerTimeout(90_000) }, async t => {
  const office = 'office:astohan-crown'
  // В исходном журнале король погиб и освободил престол. Само вступление
  // в должность должен породить штатный ход времени через сутки.
  const { first, log, advance } = await court(t, 'COURT-OFFICE', [{
    event_type: 'NpcDied', event_id: 'court-death', actor_id: hero, target_ids: [ares], visibility: 'party',
    payload: { npc_id: ares, npc_name: 'Король Арес', location_id: 'astohan-stormberg' },
  }, {
    event_type: 'OfficeVacated', event_id: 'vacancy', target_ids: [], visibility: 'party',
    payload: {
      schema_version: 2, policy_id: 'skazanie:world-offices-v2', office_id: office, previous_holder_npc_id: ares,
      succession_id: 'succession:court', vacated_at_minutes: 0, due_at_minutes: 1440, source_event_id: 'court-death',
    },
  }])
  const state = (await log()).state
  const now = state.mechanics.world_time.elapsed_minutes
  expectStatus(await advance('before-office', 1439 - now))
  const vacant = await first.room()
  assert.equal(vacant.world_offices.find(o => o.office_id === office).status, 'vacant')
  assert.equal((await first.accept('early-office')).body.code, 'QUEST_DECISION_UNAVAILABLE')
  expectStatus(await advance('install-office', 1))
  const successor = await first.room()
  assert.equal(successor.world_offices.find(o => o.office_id === office).holder_npc_id, ivara)
  assert.equal(successor.worldMemory.quests.find(q => q.id === report).giver_npc_id, ivara)
  assert.equal(successor.worldMemory.quests.find(q => q.id === report).can_accept, undefined)
  assert.match(successor.scene_dialogues[ivara].greeting, /принимаю я/iu)
  assert.equal(successor.scenario_court, null)
  const decision = expectStatus(await first.accept('offer-office'))
  assert.equal(decision.state.agentInteraction.questAcceptance.questId, report)
  assert.equal((await log(false)).events.filter(e => e.event_type === 'OfficeHolderInstalled').length, 1)
})

test('Арес помнит ссору конкретного героя и одно извинение за неё, не отменяя розыска', { timeout: runnerTimeout(90_000) }, async t => {
  // Сохранение после двух поступков старой версии «Приключения». В новой
  // кампании открытое нападение может уже начать отдельный бой с двором.
  const prior = [1, 2].flatMap(n => [{
    event_type: 'NpcAssaulted', command_id: `hit-${n}`, event_id: `old-hit-${n}`, actor_id: hero, target_ids: [ares], visibility: 'party',
    payload: { schema_version: 1, npc_id: ares, npc_name: 'Король Арес', hero_id: hero, at_minutes: 0, policy_id: 'skazanie:npc-assault-v2' },
  }, {
    event_type: 'NpcRelationshipAdjusted', event_id: `old-anger-${n}`, actor_id: hero, target_ids: [hero], visibility: 'specific_player',
    payload: { npc_id: ares, hero_id: hero, delta: -25, reason: 'assaulted' },
  }])
  const { first, second, log, server } = await court(t, 'COURT-PEACE', prior)
  const before = (await log()).state
  assert.equal(before.social.relationships[ares][hero], -50)
  assert.ok(options(await first.room()).includes('reconcile'))
  assert.ok(!options(await first.room()).includes('task'))
  assert.equal((await first.room()).scenario_court, null)
  assert.ok(!options(await second.room()).includes('reconcile'))
  assert.ok(options(await second.room()).includes('task'))
  const hostile = expectStatus(await first.say('dispute', 'Арес, мы с вами враги?', ares))
  assert.match(hostile.narration, /извин/iu)
  assert.equal(events(hostile, 'NpcRelationshipAdjusted').length, 0)
  assert.equal((await first.choose('old-purse', 'purse')).body.code, 'DIALOGUE_OPTION_UNAVAILABLE')
  await first.say('purse', 'Берём кошель короля')
  assert.equal((await log()).events.some(e => e.event_type === 'ScenarioPurseGranted'), false)
  const peace = expectStatus(await first.choose('peace', 'reconcile'))
  assert.equal(events(peace, 'WorldFactRecorded').length, 1)
  assert.equal(events(peace, 'NpcRelationshipAdjusted').length, 1)
  assert.ok(!options(await first.room()).includes('reconcile'))
  assert.equal((await first.choose('twice', 'reconcile')).body.code, 'DIALOGUE_OPTION_UNAVAILABLE')
  await server.restart()
  const answer = expectStatus(await first.say('ask', 'Арес, вы меня простили?', ares))
  assert.match(answer.narration, /принял.*извинение/iu)
  assert.doesNotMatch(answer.narration, /сперва извинись/iu)
  const after = (await log(false)).state
  assert.equal(after.social.relationships[ares][hero], -25)
  assert.deepEqual(after.law?.crimes, before.law?.crimes)
  assert.deepEqual(after.world_deeds.deeds, before.world_deeds.deeds)
  assert.ok(options(await first.room()).includes('task'))
  expectStatus(await first.say('insult', 'Арес, вы трус!', ares))
  assert.ok(options(await first.room()).includes('reconcile'))
  assert.ok(!options(await first.room()).includes('purse'))
})

test('публичное обвинение не подменяет доказательства, подпись и признание', { timeout: runnerTimeout(90_000) }, async t => {
  const { first, second, log } = await court(t, 'COURT-HEARING')
  const empty = expectStatus(await first.choose('empty', 'accuse'))
  assert.match(choice(empty).reply, /свидетел|доказательств/iu)
  assert.doesNotMatch(choice(empty).reply, /Гедрик|кладк|страниц/iu)
  for (const kind of ['AbilityCheckResolved', 'WorldFactRecorded', 'KnowledgeRevealed', 'NpcRelationshipAdjusted']) {
    assert.equal(events(empty, kind).length, 0)
  }
  assert.ok(options(await second.room(), ivara).includes('accuse'))
  assert.ok(!(await log()).state.dialogues[ares].flags.includes('astohan-public-hearing'))
})

test('давние показания и показанный Ореном журнал можно огласить при дворе только один раз', { timeout: runnerTimeout(90_000) }, async t => {
  const fact = await scenarioClueFactId({ id: 'astohan-dragon-hunt' }, 'camp-gedrik')
  const { first, second, log } = await court(t, 'COURT-PROOF', [{
    event_type: 'KnowledgeRevealed', event_id: 'court-proof', actor_id: hero, target_ids: [hero, ally], visibility: 'party',
    payload: { fact_id: fact, source_kind: 'npc', source_event_ids: ['gedrik-testimony'] },
  }])
  expectStatus(await first.choose('my-choice', 'refuse-service'))
  expectStatus(await second.choose('journal', 'journal', oren))
  const ready = await first.room()
  const linked = ready.scene_dialogues[ivara].options.find(o => o.id === 'accuse')
  assert.deepEqual(linked.evidence_ids, ['camp-gedrik', 'stormberg-journal-page'])
  assert.ok(linked.evidence_ids.every(id => ready.dialogue_evidence.some(e => e.id === id && e.text && e.topic)))
  const open = expectStatus(await first.choose('present', linked.id, ivara))
  assert.equal(expectStatus(await first.choose('present', linked.id, ivara)).idempotent_replay, true)
  assert.ok(choice(open).sets.includes('astohan-public-hearing'))
  assert.match(choice(open).reply, /показани|обвинени/iu)
  assert.equal(events(open, 'WorldFactRecorded').length, 1)
  assert.equal(events(open, 'KnowledgeRevealed').length, 0)
  const personal = await first.room()
  assert.doesNotMatch(personal.scene.objective, /предъявить двору|подписанное признание/iu)
  assert.match(personal.scene.objective, /Саргат/iu)
  const other = await second.room()
  assert.ok(!options(other, ivara).includes('accuse'))
  assert.ok(!options(other).includes('accuse'))
  assert.ok(options(other).includes('signed-confession'))
  const replay = await log(false)
  assert.deepEqual(replay.state.dialogues, (await log()).state.dialogues)
})

test('личные сведения не выдают другому герою улики и признание, а публичное требование проходит проверку', { timeout: runnerTimeout(90_000) }, async t => {
  const clues = await Promise.all(['camp-gedrik', 'stormberg-journal-page'].map(async clue => ({
    event_type: 'KnowledgeRevealed', event_id: `court-${clue}`, actor_id: hero, target_ids: [hero], visibility: 'specific_player',
    payload: { fact_id: await scenarioClueFactId({ id: 'astohan-dragon-hunt' }, clue), source_kind: 'npc', source_event_ids: [clue] },
  })))
  const { first, second } = await court(t, 'COURT-PRIVATE', clues)
  assert.ok(!options(await second.room()).includes('signed-confession'))
  assert.ok(!options(await second.room()).includes('confession'))
  const privateView = await first.room()
  assert.equal(privateView.dialogue_evidence.length, 2)
  const otherView = await second.room()
  assert.equal(otherView.dialogue_evidence, undefined)
  assert.equal(otherView.scene_dialogues[ivara].options.find(o => o.id === 'accuse').evidence_ids, undefined)
  const denied = choice(expectStatus(await second.choose('no-proof', 'accuse')))
  assert.deepEqual(denied.sets, [])
  assert.doesNotMatch(denied.reply, /Гедрик|кладк|страниц/iu)
  const hearing = expectStatus(await first.choose('proof', 'accuse'))
  assert.ok(choice(hearing).sets.includes('astohan-public-hearing'))
  assert.ok(!choice(hearing).sets.includes('ares-signed-confession'))
  assert.equal(choice(hearing).check.skill, 'persuasion')
  assert.equal(choice(hearing).check.dc, 18)
  assert.equal(events(hearing, 'AbilityCheckResolved').length, 1)
  assert.equal(events(hearing, 'KnowledgeRevealed').length, 1)
  assert.ok(!options(await first.room()).includes('confession'))
})
