// Улики по решениям владельца Р21 и Р22 через настоящий HTTP, без модели.
//
// Р21: удачная социальная проверка открывает тайну хранителя, только если
// реплика касается её темы (`topic_words` тайны в данных сценария). «Убеждаю
// Орена пустить в архив» — то, о чём просили, и зацепка «знает больше …», но
// не улика; «убеждаю Орена рассказать о печати» — улика. Другой собеседник
// чужую тайну не называет, знание получает только герой разговора; повтор
// ключа и перезапуск сходятся.
//
// Р22: осмотр ожогов Медициной на Пепельной заставе — наблюдение и зацепка,
// улика не найдена и счётчики поручений стоят; обыск заставы — полная улика.
import assert from 'node:assert/strict'
import test from 'node:test'

import { campaignScenario, createCampaignState, normalizeCampaignState, planScene, resolveCommands, scenarioClueFactId, serverCall } from './kit/fixtures.mjs'
import { addPlayer, createCampaign, expectStatus, setupAdmin, startTestServer } from './kit/http.mjs'
import { readJournal } from './kit/journal.mjs'
import { runnerTimeout } from './shared-runner-timeout.mjs'

const STORMBERG = 'astohan-stormberg'
const ASH_WATCH = 'astohan-ash-watch'
const SEAL_TEXT = 'печатью Вулканиса'
const SEAL_LEAD = 'явно знает больше, чем говорит, — о знаках, что дракон оставляет на пепелищах'
// У Мирель любая d20 — 20, у Борена — 1: исход задан костями.
const DICE = { format: 'skazanie.test-dice/1', rules: [{ actor: '^mirel$', sides: 20, value: 20 }, { actor: '^boren$', sides: 20, value: 1 }] }
const PLAYERS = [
  { id: 'mirel', character: 'Мирель', name: 'Мирель', characterClass: 'rogue', level: 3, hp: 24, maxHp: 24, armor: 14, abilities: { str: 10, dex: 16, con: 12, int: 12, wis: 14, cha: 12 }, classSkillProficiencies: ['stealth', 'perception'], inventory: [] },
  { id: 'boren', character: 'Борен', name: 'Борен', characterClass: 'fighter', level: 3, hp: 30, maxHp: 30, armor: 16, abilities: { str: 16, dex: 10, con: 14, int: 9, wis: 10, cha: 10 }, inventory: [] },
]

const ofType = (events, type) => (events ?? []).filter((event) => event.event_type === type)
const socialCheck = (events) => ofType(events, 'AbilityCheckResolved').find((event) => event.payload?.social_check)
const clueFound = async (state, clueId) => (await serverCall('scenarioProgress', state)).clues.find((clue) => clue.id === clueId)?.found
const revealedFacts = (state) => (state.worldMemory.knowledge_revealed ?? [])
const questClocks = (state) => (state.worldMemory.quests ?? []).map((quest) => `${quest.id}:${quest.clock?.current ?? ''}`)

/** Кампания Асстохана, проведённая штатной сменой сцены по местам `route`. */
async function campaignVia(code, route) {
  let state = await normalizeCampaignState(await createCampaignState({ code, worldTemplateId: 'astohan-plains', campaignMode: 'adventure', rulesetId: 'dnd_5e_2014', players: PLAYERS }))
  let hop = 0
  for (const place of route) {
    for (let step = 0; step < 8 && state.scene.location_id !== place; step += 1) {
      const { sceneArgs } = await planScene({ state, decision: `В ${place}`, destinationLocationId: place })
      state = await normalizeCampaignState((await resolveCommands([{ command_type: 'AdvanceScene', command_id: `${code}:hop:${hop += 1}`, scene_args: sceneArgs }], state, { fixed: 10, context: { isAdmin: true } })).state)
    }
    assert.equal(state.scene.location_id, place)
  }
  return { ...state, locationMaps: undefined, messages: [], battleLog: [] }
}

async function table(t, code, state, prefix) {
  const server = await startTestServer(t, { storagePrefix: prefix, dice: DICE })
  const { client: admin } = await setupAdmin(server)
  await createCampaign(admin, { code, state })
  const clients = {
    mirel: (await addPlayer(server, admin, code, { heroIds: ['mirel'], email: `${prefix}mirel@example.test`, name: 'Мирель' })).client,
    boren: (await addPlayer(server, admin, code, { heroIds: ['boren'], email: `${prefix}boren@example.test`, name: 'Борен' })).client,
  }
  // Заявка до конца: карточка броска, бросок и исход тем же ключом.
  async function act(hero, action, key) {
    const narrate = (extra) => clients[hero].post('/api/narrate', { campaignId: code, actor_id: hero, action, idempotency_key: key, ...extra })
    const offer = expectStatus(await narrate({ manual_roll: true }))
    if (!offer.check?.check_id) return { offer, result: offer }
    const roll = expectStatus(await clients[hero].post('/api/roll', { campaignId: code, playerId: hero, checkId: offer.check.check_id }))
    return { offer, result: expectStatus(await narrate({ roll: { roll_id: roll.roll_id } })) }
  }
  return { server, act }
}

test('Р21: тайна хранителя — только по теме реплики, иначе зацепка', { timeout: runnerTimeout(300_000) }, async (t) => {
  const code = 'CLUE-TOPICS'
  // Отряд побывал на Пепельной заставе и вернулся: печать — тайна, которую Орен может назвать.
  const state = await campaignVia(code, [ASH_WATCH, STORMBERG])
  const scenario = await campaignScenario(state)
  const seal = await scenarioClueFactId(scenario, 'ash-seal')
  const page = await scenarioClueFactId(scenario, 'stormberg-journal-page')
  assert.ok(state.worldMemory.facts.some((fact) => fact.id === seal && fact.status === 'active'), 'факт печати заведён на заставе')
  const { server, act } = await table(t, code, state, 'skazanie-clue-topics-')

  await t.test('«убеждаю Орена пустить в архив»: успех — просимое и зацепка, но не улика', async () => {
    const { result } = await act('mirel', 'Убеждаю Орена Фаля пустить нас в архив', 'archive-1')
    const check = socialCheck(result.mechanics)
    assert.ok(check, `проверка разговора: ${JSON.stringify((result.mechanics ?? []).map((event) => event.event_type))}`)
    assert.equal(check.payload.social_check.npc_id, 'astohan-oren')
    assert.equal(check.payload.success, true)
    assert.equal(ofType(result.mechanics, 'KnowledgeRevealed').length, 0, 'ни печати, ни страницы')
    assert.ok(String(result.narration).includes(SEAL_LEAD), `зацепка звучит: ${result.narration}`)
    assert.ok(!String(result.narration).includes(SEAL_TEXT), 'текста улики нет')
    const journal = await readJournal(server, code)
    assert.equal(await clueFound(journal.state, 'ash-seal'), false)
    assert.equal(await clueFound(journal.state, 'stormberg-journal-page'), false)
    assert.ok(!revealedFacts(journal.state).some((entry) => entry.fact_id === seal || entry.fact_id === page))
  })

  await t.test('другой собеседник чужую тайну не называет и по теме', async () => {
    const { result } = await act('mirel', 'Убеждаю маршала Ивару рассказать, что за печать на чешуе с пепелища', 'ivara-1')
    const check = socialCheck(result.mechanics)
    assert.equal(check?.payload.social_check.npc_id, 'astohan-ivara', JSON.stringify(check?.payload ?? null))
    assert.equal(check.payload.success, true)
    assert.equal(ofType(result.mechanics, 'KnowledgeRevealed').filter((event) => event.payload?.fact_id === seal).length, 0)
    assert.ok(!String(result.narration).includes(SEAL_TEXT))
    assert.equal(await clueFound((await readJournal(server, code)).state, 'ash-seal'), false)
  })

  let told
  await t.test('реплика о печати — Орен называет улику, знание у героя разговора', async () => {
    const { result } = await act('mirel', 'Убеждаю Орена Фаля рассказать, что за печать на чешуе с пепелища', 'seal-1')
    told = result
    const check = socialCheck(result.mechanics)
    assert.equal(check?.payload.success, true)
    assert.equal(ofType(result.mechanics, 'KnowledgeRevealed').filter((event) => event.payload?.fact_id === seal).length, 1)
    assert.ok(String(result.narration).includes(SEAL_TEXT), String(result.narration))
    const journal = await readJournal(server, code)
    assert.equal(await clueFound(journal.state, 'ash-seal'), true, 'находка в прогрессе сценария')
    const entries = revealedFacts(journal.state).filter((entry) => entry.fact_id === seal)
    assert.deepEqual(entries.map((entry) => entry.hero_id), ['mirel'], 'знание получает только герой разговора')
    const ivara = journal.state.social.npcs.find((npc) => npc.id === 'astohan-ivara')
    assert.ok(!(ivara?.known_fact_ids ?? []).includes(seal), 'Ивара тайны не узнала')
  })

  await t.test('повтор ключа и перезапуск сходятся', async () => {
    const before = await readJournal(server, code)
    const { result: again } = await act('mirel', 'Убеждаю Орена Фаля рассказать, что за печать на чешуе с пепелища', 'seal-1')
    assert.ok(again && told)
    assert.equal((await readJournal(server, code)).events.length, before.events.length, 'второго раскрытия нет')
    const replayed = await readJournal(server, code, { useSnapshots: false })
    assert.deepEqual(revealedFacts(replayed.state), revealedFacts(before.state), 'replay с нуля даёт то же знание')
    await server.restart()
    const after = await readJournal(server, code)
    assert.equal(after.current_state_version, before.current_state_version)
    assert.equal(await clueFound(after.state, 'ash-seal'), true)
    assert.equal(revealedFacts(after.state).filter((entry) => entry.fact_id === seal).length, 1)
  })
})

test('Р22: Медицина на Пепельной заставе — наблюдение и зацепка, обыск — полная улика', { timeout: runnerTimeout(300_000) }, async (t) => {
  const code = 'CLUE-HINTS'
  const state = await campaignVia(code, [ASH_WATCH])
  const { server, act } = await table(t, code, state, 'skazanie-clue-hints-')
  const scenario = await campaignScenario(state)
  const gate = await scenarioClueFactId(scenario, 'ash-gate')

  let clocks
  await t.test('«осматриваю ожоги» Медициной: наблюдение и зацепка, улика не найдена', async () => {
    const before = await readJournal(server, code)
    clocks = questClocks(before.state)
    assert.ok(clocks.length > 0, 'у кампании есть поручения со счётчиком')
    const { offer, result } = await act('mirel', 'Осматриваю ожоги', 'burns-1')
    assert.equal(offer.check?.skill, 'medicine', String(offer.narration))
    const check = ofType(result.mechanics ?? result.visible_state_changes, 'AbilityCheckResolved')[0]
    assert.equal(check?.payload.success, true)
    assert.ok(!ofType(result.mechanics, 'WorldFactRecorded').some((event) => String(event.payload?.fact?.supersedes_fact_id ?? '').startsWith('fact:secret:scenario:')), 'наблюдение — не находка')
    assert.match(String(result.narration), /Ожоги на останках дозорных не от факелов/u)
    assert.match(String(result.narration), /Стоит осмотреть ворота/u)
    const journal = await readJournal(server, code)
    for (const clue of ['ash-gate', 'ash-journal', 'ash-seal']) assert.equal(await clueFound(journal.state, clue), false, clue)
    assert.deepEqual(questClocks(journal.state), clocks, 'счётчики поручений стоят')
  })

  await t.test('повтор ключа ничего не пишет', async () => {
    const before = await readJournal(server, code)
    await act('mirel', 'Осматриваю ожоги', 'burns-1')
    assert.equal((await readJournal(server, code)).current_state_version, before.current_state_version)
  })

  await t.test('обыск заставы — полная улика', async () => {
    const { offer, result } = await act('mirel', 'Обыскиваю двор заставы', 'search-1')
    assert.ok(['investigation', 'perception'].includes(offer.check?.skill), String(offer.narration))
    const events = result.mechanics ?? result.visible_state_changes ?? []
    assert.equal(ofType(events, 'AbilityCheckResolved')[0]?.payload.success, true)
    const journal = await readJournal(server, code)
    assert.equal(await clueFound(journal.state, 'ash-gate'), true, 'ворота заставы найдены')
    assert.ok(journal.state.worldMemory.facts.some((fact) => fact.predicate === 'discovery' && fact.supersedes_fact_id === gate))
    await server.restart()
    assert.equal(await clueFound((await readJournal(server, code)).state, 'ash-gate'), true)
  })
})
