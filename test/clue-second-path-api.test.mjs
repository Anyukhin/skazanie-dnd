// Второй путь к улике (решение владельца Р14): у шести улик, что прежде
// имели один источник, появился хранитель. Здесь — `redstone-tower-rumor`
// Редстоуновки через настоящий HTTP: поиск провален, улики нет; тот же отряд
// расспрашивает мельника Тобана — успешная проверка разговора, и сервер сам
// называет улику: `KnowledgeRevealed`, находка в прогрессе сценария, текст
// улики в ответе. Повтор ключа и перезапуск сходятся.
import assert from 'node:assert/strict'
import test from 'node:test'

import { campaignScenario, createCampaignState, normalizeCampaignState, planScene, resolveCommands, scenarioClueFactId, serverCall } from './kit/fixtures.mjs'
import { addPlayer, createCampaign, expectStatus, setupAdmin, startTestServer } from './kit/http.mjs'
import { readJournal } from './kit/journal.mjs'
import { runnerTimeout } from './shared-runner-timeout.mjs'

const CODE = 'CLUE-SECOND-PATH'
const REDSTONE = 'astohan-redstone'
const CLUE = 'redstone-tower-rumor'
const CLUE_TEXT = 'Маг из башни появился лет пять назад'
// У Мирель любая d20 — 20, у Борена — 1: исход задан костями.
const DICE = { format: 'skazanie.test-dice/1', rules: [{ actor: '^mirel$', sides: 20, value: 20 }, { actor: '^boren$', sides: 20, value: 1 }] }
const PLAYERS = [
  { id: 'mirel', character: 'Мирель', name: 'Мирель', characterClass: 'rogue', level: 3, hp: 24, maxHp: 24, armor: 14, abilities: { str: 10, dex: 16, con: 12, int: 12, wis: 14, cha: 12 }, classSkillProficiencies: ['stealth', 'perception'], inventory: [] },
  { id: 'boren', character: 'Борен', name: 'Борен', characterClass: 'fighter', level: 3, hp: 30, maxHp: 30, armor: 16, abilities: { str: 16, dex: 10, con: 14, int: 9, wis: 10, cha: 10 }, inventory: [] },
]

const ofType = (events, type) => (events ?? []).filter((event) => event.event_type === type)
const clueFound = async (state) => (await serverCall('scenarioProgress', state)).clues.find((clue) => clue.id === CLUE)?.found

async function arrive() {
  let state = await normalizeCampaignState(await createCampaignState({ code: CODE, worldTemplateId: 'astohan-plains', campaignMode: 'adventure', rulesetId: 'dnd_5e_2014', players: PLAYERS }))
  for (let hop = 0; hop < 8 && state.scene.location_id !== REDSTONE; hop += 1) {
    const { sceneArgs } = await planScene({ state, decision: `В ${REDSTONE}`, destinationLocationId: REDSTONE })
    state = await normalizeCampaignState((await resolveCommands([{ command_type: 'AdvanceScene', command_id: `arrive-${hop}`, scene_args: sceneArgs }], state, { fixed: 10, context: { isAdmin: true } })).state)
  }
  assert.equal(state.scene.location_id, REDSTONE)
  return { ...state, locationMaps: undefined, messages: [], battleLog: [] }
}

test('провал поиска не запирает улику: её называет хранитель после проверки разговора', { timeout: runnerTimeout(240_000) }, async (t) => {
  const state = await arrive()
  const factId = await scenarioClueFactId(await campaignScenario(state), CLUE)
  const toban = state.social.npcs.find((npc) => npc.id === 'astohan-toban')
  assert.ok(toban?.known_fact_ids?.includes(factId), `Тобан знает слух о башне: ${JSON.stringify(toban?.known_fact_ids)}`)
  const server = await startTestServer(t, { storagePrefix: 'skazanie-clue-second-path-', dice: DICE })
  const { client: admin } = await setupAdmin(server)
  await createCampaign(admin, { code: CODE, state })
  const clients = {
    mirel: (await addPlayer(server, admin, CODE, { heroIds: ['mirel'], email: 'second-path-mirel@example.test', name: 'Мирель' })).client,
    boren: (await addPlayer(server, admin, CODE, { heroIds: ['boren'], email: 'second-path-boren@example.test', name: 'Борен' })).client,
  }
  // Заявка до конца: карточка броска, бросок и исход тем же ключом.
  async function act(hero, action, key) {
    const narrate = (extra) => clients[hero].post('/api/narrate', { campaignId: CODE, actor_id: hero, action, idempotency_key: key, ...extra })
    const offer = expectStatus(await narrate({ manual_roll: true }))
    if (!offer.check?.check_id) return { offer, result: offer, replay: () => narrate({ manual_roll: true }) }
    const roll = expectStatus(await clients[hero].post('/api/roll', { campaignId: CODE, playerId: hero, checkId: offer.check.check_id }))
    const body = { roll: { roll_id: roll.roll_id } }
    return { offer, result: expectStatus(await narrate(body)), replay: () => narrate(body) }
  }

  await t.test('поиск провален: ни находки, ни текста улики', async () => {
    const { offer, result } = await act('boren', 'Осматриваю выжженную землю у башни мага', 'search-1')
    assert.ok(offer.check?.check_id, String(offer.narration))
    const events = result.visible_state_changes ?? result.mechanics ?? []
    assert.equal(ofType(events, 'AbilityCheckResolved')[0]?.payload.success, false)
    assert.ok(!ofType(events, 'WorldFactRecorded').some((event) => event.payload.fact?.supersedes_fact_id === factId), 'провал не открывает улику')
    assert.ok(!String(result.narration).includes(CLUE_TEXT))
    assert.equal(await clueFound((await readJournal(server, CODE)).state), false)
  })

  let told
  await t.test('Тобана прижали — он называет улику, и узел её узнаёт', async () => {
    const { result } = await act('mirel', 'Хватаю Тобана за ворот и требую рассказать всё о маге из башни', 'toban-1')
    told = result
    const events = result.mechanics ?? result.visible_state_changes ?? []
    const check = ofType(events, 'AbilityCheckResolved').find((event) => event.payload?.social_check)
    assert.ok(check, `проверка разговора: ${JSON.stringify(events.map((event) => event.event_type))}`)
    assert.equal(check.payload.social_check.npc_id, 'astohan-toban')
    assert.equal(check.payload.success, true)
    assert.equal(ofType(events, 'KnowledgeRevealed').filter((event) => event.payload?.fact_id === factId).length, 1, 'хранитель называет улику без модели')
    assert.ok(String(result.narration).includes(CLUE_TEXT), String(result.narration))
    assert.equal(await clueFound((await readJournal(server, CODE)).state), true, 'находка в прогрессе сценария')
  })

  await t.test('повтор ключа и перезапуск сходятся', async () => {
    const before = await readJournal(server, CODE)
    const again = expectStatus(await clients.mirel.post('/api/narrate', { campaignId: CODE, actor_id: 'mirel', action: 'Хватаю Тобана за ворот и требую рассказать всё о маге из башни', idempotency_key: 'toban-1', manual_roll: true }))
    assert.equal((await readJournal(server, CODE)).events.length, before.events.length, 'второго раскрытия нет')
    assert.ok(again)
    await server.restart()
    const after = await readJournal(server, CODE)
    assert.equal(after.current_state_version, before.current_state_version)
    assert.equal(await clueFound(after.state), true)
    assert.equal((after.state.worldMemory.knowledge_revealed ?? []).filter((entry) => entry.fact_id === factId).length, 1)
    assert.ok(told)
  })
})
