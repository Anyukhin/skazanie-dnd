// Таблица исходов свободного действия (план Асстохана, 3.2): удачный осмотр,
// поиск, кража и «прячусь» меняют состояние событием, провал не выдаёт улику и
// называет цену, «здесь больше нечего искать» приходит без броска. Повтор
// ключа и перезапуск сходятся. Кости: у Мирель каждая d20 — 20, у Борена — 1.
import assert from 'node:assert/strict'
import test from 'node:test'

import { campaignScenario, createCampaignState, normalizeCampaignState, planScene, resolveCommands, scenarioClueFactId } from './kit/fixtures.mjs'
import { addPlayer, createCampaign, expectStatus, setupAdmin, startTestServer } from './kit/http.mjs'
import { readJournal } from './kit/journal.mjs'
import { runnerTimeout } from './shared-runner-timeout.mjs'

const DICE = {
  format: 'skazanie.test-dice/1',
  rules: [
    { actor: '^mirel$', sides: 20, value: 20 },
    { actor: '^boren$', sides: 20, value: 1 },
  ],
}

const PLAYERS = [
  { id: 'mirel', character: 'Мирель', name: 'Мирель', characterClass: 'rogue', level: 3, hp: 24, maxHp: 24, armor: 14, abilities: { str: 10, dex: 16, con: 12, int: 12, wis: 14, cha: 12 }, classSkillProficiencies: ['stealth', 'sleight_of_hand', 'perception'], inventory: [] },
  { id: 'boren', character: 'Борен', name: 'Борен', characterClass: 'fighter', level: 3, hp: 30, maxHp: 30, armor: 16, abilities: { str: 16, dex: 10, con: 14, int: 9, wis: 10, cha: 10 }, inventory: [] },
]

// Отряд выходит из Штормберга и идёт к месту `location` — по шагу карты за раз.
async function arrive(code, location) {
  let state = await createCampaignState({ code, worldTemplateId: 'astohan-plains', campaignMode: 'adventure', rulesetId: 'dnd_5e_2014', players: PLAYERS })
  for (let hop = 0; hop < 8 && state.scene.location_id !== location; hop += 1) {
    const { sceneArgs } = await planScene({ state, decision: `В ${location}`, destinationLocationId: location })
    state = await normalizeCampaignState((await resolveCommands([{ command_type: 'AdvanceScene', command_id: `arrive-${hop}`, scene_args: sceneArgs }], state, { fixed: 10, context: { isAdmin: true } })).state)
  }
  assert.equal(state.scene.location_id, location)
  return state
}

async function setup(t, code, location, { withMap = false, positions = {} } = {}) {
  const state = await arrive(code, location)
  // Р18: спрятаться можно только у укрытия — героев ставят к нему заранее.
  for (const [id, [x, y]] of Object.entries(positions)) {
    const player = state.players.find((entry) => entry.id === id)
    Object.assign(player, { x, y })
    if (state.mechanics?.positions?.[id]) Object.assign(state.mechanics.positions[id], { x, y })
  }
  const server = await startTestServer(t, { storagePrefix: 'skazanie-free-action-outcomes-', dice: DICE })
  const { client: admin } = await setupAdmin(server)
  await createCampaign(admin, { code, state: {
    sessionCode: code, partyMemberIds: state.partyMemberIds, players: state.players, activePlayerId: 'mirel',
    ruleset_id: state.ruleset_id, ruleset_version: state.ruleset_version, enabled_rule_packs: state.enabled_rule_packs,
    campaignConcept: state.campaignConcept, adventure: state.adventure, worldMemory: state.worldMemory, social: state.social,
    // Карта нужна только там, где важны вещи сцены: кража берёт предмет карты.
    scene: withMap ? state.scene : { location_id: location, location: state.scene.location, objective: state.scene.objective, title: state.scene.title, cells: [] },
    ...(withMap ? { mechanics: state.mechanics } : {}),
  } })
  const clients = {
    mirel: (await addPlayer(server, admin, code, { heroIds: ['mirel'], email: `${code.toLowerCase()}-mirel@example.test`, name: 'Мирель' })).client,
    boren: (await addPlayer(server, admin, code, { heroIds: ['boren'], email: `${code.toLowerCase()}-boren@example.test`, name: 'Борен' })).client,
  }
  const scenario = await campaignScenario(state)
  let serial = 0
  // Заявка до конца: карточка броска, бросок и исход тем же ключом.
  async function act(hero, action) {
    const key = `${hero}-${++serial}`
    const narrate = (extra) => clients[hero].post('/api/narrate', { campaignId: code, actor_id: hero, action, idempotency_key: key, ...extra })
    const offer = expectStatus(await narrate({ manual_roll: true }))
    if (!offer.check?.check_id) return { offer, key }
    const roll = expectStatus(await clients[hero].post('/api/roll', { campaignId: code, playerId: hero, checkId: offer.check.check_id }))
    const body = { roll: { roll_id: roll.roll_id } }
    const result = expectStatus(await narrate(body))
    return { offer, result, key, replay: () => narrate(body) }
  }
  const room = async (hero = 'mirel') => expectStatus(await clients[hero].get(`/api/rooms/${code}`)).state
  return { server, act, room, scenario }
}

const ofType = (events, type) => (events ?? []).filter((event) => event.event_type === type)
const discoveries = (events) => ofType(events, 'WorldFactRecorded').filter((event) => event.payload.fact.predicate === 'discovery')

test('осмотр: удача открывает тайну места, провал — только время, затем «нечего искать» без броска', { timeout: runnerTimeout(180_000) }, async (t) => {
  const code = 'FREE-OUTCOME-SEARCH'
  const { server, act, room, scenario } = await setup(t, code, 'astohan-ash-watch')
  const ashClues = await Promise.all(['ash-gate', 'ash-journal', 'ash-seal'].map((clue) => scenarioClueFactId(scenario, clue)))

  // Провал (Р4): ни улики, ни «находки с ценой» — время.
  const failed = await act('boren', 'Обыскиваю всё вокруг караулки')
  assert.ok(failed.offer.check?.check_id, String(failed.offer.narration))
  assert.equal(ofType(failed.result.visible_state_changes, 'AbilityCheckResolved')[0]?.payload.success, false)
  assert.deepEqual(discoveries(failed.result.visible_state_changes), [], 'провал не открывает улику')
  const time = ofType(failed.result.visible_state_changes, 'TimeAdvanced')
  assert.equal(time.length, 1, 'цена провала — время')
  assert.ok(time[0].payload.minutes >= 10 || time[0].payload.amount >= 10 || JSON.stringify(time[0].payload).includes('10'), JSON.stringify(time[0].payload))

  // Тот же осмотр другим героем — второй путь к улике.
  const found = []
  for (const action of ['Осматриваю караулку и всё вокруг неё', 'Обыскиваю двор заставы', 'Осматриваю пепелище у стены']) {
    const { offer, result } = await act('mirel', action)
    assert.ok(offer.check?.check_id, `${action}: ${String(offer.narration).slice(0, 200)}`)
    assert.equal(ofType(result.visible_state_changes, 'AbilityCheckResolved')[0]?.payload.success, true, action)
    const facts = discoveries(result.visible_state_changes)
    assert.equal(facts.length, 1, `${action}: удача записывает находку`)
    assert.ok(ashClues.includes(facts[0].payload.fact.supersedes_fact_id), facts[0].payload.fact.supersedes_fact_id)
    found.push(facts[0].payload.fact.supersedes_fact_id)
  }
  assert.deepEqual([...found].sort(), [...ashClues].sort(), 'три осмотра — три разные тайны заставы')

  // Записей не осталось: прямой ответ, без карточки броска и без коммита.
  const before = (await readJournal(server, code)).events.length
  const { offer: nothing } = await act('mirel', 'Ещё раз осматриваю караулку')
  assert.equal(nothing.check, undefined, 'без броска')
  assert.match(String(nothing.narration), /больше нечего искать/u)
  assert.equal((await readJournal(server, code)).events.length, before, 'ответ ничего не пишет в журнал')
  // Ответ — не уточнение: следующая реплика к нему не приклеивается.
  assert.equal(nothing.clarification, undefined, JSON.stringify(nothing).slice(0, 400))

  // Названная цель — не «осмотр места»: она идёт к броску, а не в «всё найдено».
  const bolt = await act('mirel', 'Осматриваю засов ворот')
  assert.doesNotMatch(String(bolt.offer.narration), /больше нечего искать/u)
  // Воспоминание не открывает тайну места чужим навыком.
  const recall = await act('mirel', 'Вспоминаю, что я знаю о лесных зверях')
  assert.doesNotMatch(String(recall.offer.narration), /больше нечего искать/u)
  assert.deepEqual(discoveries(recall.result?.visible_state_changes), [], 'Природа тайн заставы не открывает')

  const view = await room('boren')
  for (const clue of ashClues) assert.ok(view.worldMemory.facts.some((fact) => fact.predicate === 'discovery' && fact.supersedes_fact_id === clue), clue)
})

test('«прячусь» и кража: удача — состояние и вещь, провал — шум; повтор ключа и перезапуск сходятся', { timeout: runnerTimeout(180_000) }, async (t) => {
  const code = 'FREE-OUTCOME-COVERT'
  // Мирель и Борен — у груды камней заставы (61–62, 26–27): за ней можно укрыться.
  const { server, act, room } = await setup(t, code, 'astohan-ash-watch', { withMap: true, positions: { mirel: [61, 28], boren: [60, 28] } })

  const hide = await act('mirel', 'Прячусь за обломками стены, чтобы меня никто не заметил')
  assert.equal(hide.offer.check?.skill, 'stealth', String(hide.offer.narration))
  assert.equal(hide.result.free_action_outcome, 'check_success')
  const hidden = ofType(hide.result.mechanics, 'ConditionAdded').find((event) => event.payload.condition === 'hidden')
  assert.equal(hidden?.payload.duration, 'until-revealed')
  assert.equal(hidden.target_ids[0], 'mirel')
  assert.match(String(hide.result.narration), /затаил/u)

  // Вещи, которой в сцене нет, словами не появляются: ответ до броска. На
  // заставе на виду лежит только обгоревший журнал — его ответ и называет.
  for (const action of ['Незаметно краду со стола королевскую печать', 'Тайком прячу обгоревший флажок себе за пазуху', 'Незаметно краду со стола мешок с тысячей золотых', 'Тайком прячу обгоревший щит себе под плащ', 'Тайком засовываю себе за пазуху кинжал со стойки', 'Незаметно краду ключ от сокровищницы']) {
    const before = (await readJournal(server, code)).events.length
    const { offer } = await act('mirel', action)
    assert.equal(offer.check, undefined, `${action}: без броска`)
    assert.match(String(offer.narration), /здесь на виду нет/u, action)
    assert.match(String(offer.narration), /обгоревший журнал/u, `${action}: ответ называет, что лежит на виду`)
    assert.equal(offer.clarification, undefined, `${action}: ответ, а не открытое уточнение`)
    const added = (await readJournal(server, code)).events.slice(before)
    assert.deepEqual(added.filter((event) => event.event_type === 'ItemGranted'), [], `${action}: вещь не появилась`)
    assert.deepEqual(added.map((event) => event.event_type).filter((type) => type !== 'ActionDeclared'), [], `${action}: ни вещи, ни коммита — ${JSON.stringify(added).slice(0, 600)}`)
  }

  const sneak = await act('boren', 'Тайком прячу обгоревший журнал себе под плащ')
  assert.equal(sneak.offer.check?.skill, 'sleight-of-hand', String(sneak.offer.narration))
  assert.equal(sneak.result.free_action_outcome, 'check_failure', String(sneak.result?.narration))
  assert.deepEqual(ofType(sneak.result.mechanics, 'ItemGranted'), [], 'провал вещи не даёт')
  assert.deepEqual(ofType(sneak.result.mechanics, 'TimeAdvanced'), [], 'одна цена на провал')
  assert.match(String(sneak.result.narration), /шум/u)
  // Цена — запись ведущего: игрок её события не видит.
  assert.ok(!JSON.stringify(sneak.result).includes('FreeActionCostPaid'), 'цена — не событие игрока')

  // Удача берёт вещь сцены: имя — подпись предмета карты, а не слова заявки.
  const take = await act('mirel', 'Пока никто не смотрит, тайком прячу журнал себе за пазуху')
  assert.equal(take.offer.check?.skill, 'sleight-of-hand', String(take.offer.narration))
  assert.equal(take.result.free_action_outcome, 'check_success')
  const granted = ofType(take.result.mechanics, 'ItemGranted')
  assert.equal(granted.length, 1)
  assert.equal(granted[0].payload.item.origin, 'stolen')
  assert.equal(granted[0].payload.item.name, 'Обгоревший журнал')
  assert.equal(granted[0].payload.item.id, 'stolen:ash-journal')
  // Вещь одна: второй раз её со сцены не взять — ответ без броска.
  const twice = await act('mirel', 'Тайком прячу обгоревший журнал себе за пазуху')
  assert.equal(twice.offer.check, undefined, String(twice.offer.narration))
  assert.match(String(twice.offer.narration), /здесь на виду нет/u)

  const borenHide = await act('boren', 'Прячусь за поваленной телегой')
  assert.equal(borenHide.result.free_action_outcome, 'check_failure')
  assert.deepEqual(ofType(borenHide.result.mechanics, 'ConditionAdded').filter((event) => event.payload.condition === 'hidden'), [])

  // Повтор ключа — прежний коммит, без второй вещи.
  const again = expectStatus(await take.replay())
  assert.equal(again.idempotent_replay, true)
  const journal = (await readJournal(server, code)).events
  assert.equal(journal.filter((event) => event.event_type === 'ItemGranted' && event.payload.item.origin === 'stolen').length, 1)
  const costs = journal.filter((event) => event.event_type === 'FreeActionCostPaid')
  assert.deepEqual(costs.map((event) => [event.payload.cost, event.payload.activity, event.visibility]), [['noise', 'theft', 'gm_only'], ['noise', 'stealth', 'gm_only']], 'на заставе за отрядом не следят — цена шум')

  const check = async () => {
    const view = await room('mirel')
    const conditions = view.mechanics?.conditions?.mirel ?? []
    assert.ok(conditions.some((condition) => condition.id === 'hidden' && condition.duration === 'until-revealed'), JSON.stringify(conditions))
    const mirel = view.players.find((player) => player.id === 'mirel')
    assert.ok(mirel.inventory.some((item) => item.name === 'Обгоревший журнал' && item.origin === 'stolen'), JSON.stringify(mirel.inventory))
    const borenView = await room('boren')
    const seen = borenView.players.find((player) => player.id === 'mirel')
    assert.ok(seen, 'соотрядник по-прежнему видит фигурку спрятавшегося')
    assert.ok(!seen?.inventory?.some((item) => item.origin === 'stolen'), 'краденое чужим не видно')
  }
  await check()
  await server.restart()
  await check()
})

test('осмотр обожжённых ладоней Ларса — Медицина, и она открывает тайну перевозчика', { timeout: runnerTimeout(120_000) }, async (t) => {
  const code = 'FREE-OUTCOME-MEDICINE'
  const { act, scenario } = await setup(t, code, 'astohan-mittlayd')
  const informant = await scenarioClueFactId(scenario, 'mittlayd-informant')
  const { offer, result } = await act('mirel', 'Осматриваю обожжённые ладони перевозчика Ларса')
  assert.equal(offer.check?.skill, 'medicine', String(offer.narration))
  assert.equal(ofType(result.visible_state_changes, 'AbilityCheckResolved')[0]?.payload.success, true)
  assert.equal(discoveries(result.visible_state_changes)[0]?.payload.fact.supersedes_fact_id, informant)
})

test('в Митлайде за отрядом следят: провал тайного — внимание, но игрок видит те же слова, что и при шуме', { timeout: runnerTimeout(120_000) }, async (t) => {
  const code = 'FREE-OUTCOME-WATCHED'
  const { server, act, room } = await setup(t, code, 'astohan-mittlayd')
  const failed = await act('boren', 'Прячусь за поваленной телегой')
  assert.equal(failed.result.free_action_outcome, 'check_failure', String(failed.result?.narration))
  assert.match(String(failed.result.narration), /Укрыться не вышло: герой на виду, и его возню слышно\./u)
  assert.doesNotMatch(String(failed.result.narration), /следит|слух/u, 'слова провала не выдают, следят ли за местом')
  const text = JSON.stringify(failed.result)
  assert.ok(!text.includes('attention') && !text.includes('FreeActionCostPaid'), 'внимания игрок не видит')
  const view = JSON.stringify(await room('boren'))
  assert.ok(!view.includes('FreeActionCostPaid') && !view.includes('free-action-cost') && !view.includes('срывается'), 'ни события, ни его сводки в проекции')
  const journal = (await readJournal(server, code)).events
  const cost = journal.find((event) => event.event_type === 'FreeActionCostPaid')
  assert.equal(cost?.payload.cost, 'attention')
  assert.equal(cost?.visibility, 'gm_only')

  // Кража у человека рядом — его карман, а не вещь из слов заявки.
  const pocket = await act('mirel', 'Незаметно краду у перевозчика Ларса нож')
  const after = (await readJournal(server, code)).events
  assert.ok(!after.some((event) => event.event_type === 'ItemGranted' && event.payload.item?.name === 'Нож'), 'ножа из слов нет')
  assert.ok(after.some((event) => event.event_type === 'NpcPocketPicked') || /карман|кошел|ближе|дотянуться|подойти/iu.test(String(pocket.offer.narration)), String(pocket.offer.narration))
})
