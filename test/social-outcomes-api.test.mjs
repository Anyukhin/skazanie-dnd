// План «Асстоханские равнины», задача 3.4 «Социальный исход — командой»:
// подкуп, Запугивание, Обман и Проницательность свободной репликой через
// настоящий HTTP.
//
// * Без модели: подкуп списывает названную сумму событием, ступень меряется
//   суммой (медяк СЛ не двигает), повтор ключа не списывает второй раз, replay
//   и перезапуск сходятся; без монет — честный ответ без броска. Тайну
//   хранитель называет только после проверки — текстом, в книге знаний и в
//   прогрессе сценария. Удачная Проницательность слышит тему недоговорённого,
//   но не текст улики. Собеседника без имени берёт тот, с кем говорили.
// * С заглушкой модели: запертой тайны нет в брифе, а названный моделью
//   запертый факт не рождает `KnowledgeRevealed`.
import assert from 'node:assert/strict'
import test from 'node:test'

import { createCampaignState, normalizeCampaignState, planScene, resolveCommands, scenarioSecretsFor, serverCall } from './kit/fixtures.mjs'
import { addPlayer, createCampaign, expectStatus, setupAdmin, startTestServer } from './kit/http.mjs'
import { readJournal } from './kit/journal.mjs'
import { chatCompletion, startFakeProvider } from './kit/llm.mjs'
import { runnerTimeout } from './shared-runner-timeout.mjs'

const SCENARIO_SECRET = (clue) => `fact:secret:scenario:astohan-dragon-hunt:${clue}`
const LARS_SECRET = SCENARIO_SECRET('mittlayd-informant')
const ARES_SECRET = SCENARIO_SECRET('ares-confession')
const LARS_CLUE = 'Он считает каждую лодку с оружием'
const MITTLAYD = 'astohan-mittlayd'

const hero = (id, name, gold) => ({
  id, character: name, name, hp: 30, maxHp: 30, armor: 14,
  abilities: { str: 12, dex: 12, con: 12, int: 12, wis: 12, cha: 12 },
  inventory: [], currency: { copper: 0, silver: 0, gold, platinum: 0 },
})
// У «везучего» любая d20 — 20, у «невезучего» — 1: исход проверки задан костями, а не случаем.
const HEROES = [hero('lucky', 'Везунчик', 20), hero('unlucky', 'Неудачник', 2)]
const DICE = { format: 'skazanie.test-dice/1', rules: [{ actor: '^lucky$', sides: 20, value: 'max' }, { actor: '^unlucky$', sides: 20, value: 'min' }] }

/** Кампания Асстохана, приведённая в место `locationId` штатной сменой сцены. */
async function campaignAt(code, locationId) {
  let state = await normalizeCampaignState(await createCampaignState({ code, worldTemplateId: 'astohan-plains', rulesetId: 'dnd_5e_2014', players: HEROES, campaignMode: 'adventure' }))
  for (let hop = 0; hop < 8 && locationId && state.scene.location_id !== locationId; hop += 1) {
    const { sceneArgs } = await planScene({ state, decision: `Идём в ${locationId}`, destinationLocationId: locationId })
    state = await normalizeCampaignState((await resolveCommands([{ command_type: 'AdvanceScene', command_id: `${code}:arrive:${hop}`, scene_args: sceneArgs }], state, { fixed: 10, context: { isAdmin: true } })).state)
  }
  if (locationId) assert.equal(state.scene.location_id, locationId)
  // Карты места сервер строит сам; тело запроса создания держим малым.
  return { ...state, locationMaps: undefined, messages: [], battleLog: [] }
}

const purseCp = (state, heroId) => {
  const currency = state.players.find((entry) => entry.id === heroId)?.currency ?? {}
  return (currency.copper ?? 0) + 10 * (currency.silver ?? 0) + 100 * (currency.gold ?? 0) + 1000 * (currency.platinum ?? 0)
}
const ofType = (events, type) => (events ?? []).filter((event) => event.event_type === type)
const socialCheck = (events) => ofType(events, 'AbilityCheckResolved').find((event) => event.payload?.social_check)
const revealed = (events, factId) => ofType(events, 'KnowledgeRevealed').filter((event) => event.payload?.fact_id === factId)
const relationshipDelta = (events) => ofType(events, 'NpcRelationshipAdjusted').map((event) => event.payload.delta)
const clueFound = async (state, clueId) => (await serverCall('scenarioProgress', state)).clues.find((clue) => clue.id === clueId)?.found

/** Сервер, кампании и игроки: по аккаунту на героя (один аккаунт — один герой). */
async function table(t, options) {
  const server = await startTestServer(t, { dice: DICE, ...options })
  const { client: admin } = await setupAdmin(server)
  const players = {}
  const open = async (code, locationId) => {
    await createCampaign(admin, { code, state: await campaignAt(code, locationId) })
    players[code] = Object.fromEntries(await Promise.all(['lucky', 'unlucky'].map(async (heroId) => [heroId, (await addPlayer(server, admin, code, { heroIds: [heroId] })).client])))
  }
  const narrate = (code, actor, action, key, extra = {}) => players[code][actor].post('/api/narrate', { campaign_id: code, actor_id: actor, action, idempotency_key: key, ...extra })
  /** СЛ броска игроку закрыта (`difficulty_hidden`), поэтому — из журнала. */
  const dcOf = async (code, check) => {
    const event = (await readJournal(server, code)).events.find((entry) => entry.payload?.social_check?.check_id === check.payload.social_check.check_id)
    return event?.payload?.social_check?.difficulty ?? event?.payload?.difficulty
  }
  return { server, open, narrate, dcOf, players }
}

test('социальный исход без модели: подкуп по сумме, нажим, обман, Проницательность и тайна хранителя до конца', { timeout: runnerTimeout(300_000) }, async (t) => {
  const { server, open, narrate, dcOf, players } = await table(t)
  const mitt = 'SOC-MITT'
  await open(mitt, MITTLAYD)

  await t.test('Проницательность словами «слежу, не врёт ли» — бросок карточки (СЛ 13), провал тайну не открывает', async () => {
    const body = expectStatus(await narrate(mitt, 'unlucky', 'Слежу за Ларсом, не врёт ли он', 'insight-1'))
    const check = socialCheck(body.mechanics)
    assert.ok(check, 'проверка разговора брошена')
    assert.equal(check.payload.skill, 'insight')
    assert.equal(check.payload.social_check.npc_id, 'astohan-lars')
    assert.equal(check.payload.success, false)
    assert.equal(await dcOf(mitt, check), 13, 'СЛ Проницательности из social_dcs Ларса')
    const detail = body.authoritative_state.social.conversations.find(row => row.check?.check_id === check.payload.social_check.check_id)?.check_breakdown
    assert.deepEqual(detail.dice, check.payload.dice)
    assert.equal(detail.total, check.payload.total)
    assert.equal(detail.success, false)
    for (const key of ['dc', 'difficulty', 'required_roll', 'margin']) assert.equal(key in detail, false)
    for (const [id, client] of Object.entries(players[mitt])) {
      const byId = expectStatus(await client.get(body.explanation_url))
      const answer = expectStatus(await narrate(mitt, id, '/why', 'why-insight-' + id))
      assert.equal(answer.turn_id, byId.turn_id)
      assert.doesNotMatch(answer.narration, /СЛ\s*13/u)
      for (const why of [byId, answer.explanation]) {
        assert.equal(why.rolls.some(roll => roll.difficulty != null), false, id)
        assert.equal(why.commands.some(command => command.difficulty != null), false, id)
        assert.equal(why.commands.some(command => command.social_check?.request_fingerprint != null), false, id)
        if (id !== 'unlucky') assert.equal(JSON.stringify(why).includes('check_breakdown'), false, id)
      }
    }
    assert.equal(revealed(body.mechanics, LARS_SECRET).length, 0)
    assert.deepEqual(relationshipDelta(body.mechanics), [], 'Проницательность отношение не двигает')
    const view = JSON.stringify(body.authoritative_state)
    assert.ok(!view.includes(LARS_SECRET) && !view.includes(LARS_CLUE), 'в книге знаний героя тайны нет')
    assert.ok(!String(body.narration).includes(LARS_CLUE), 'и в запасном ответе её нет')
  })

  await t.test('Запугивание делом «хватаю за ворот и обещаю утопить» — СЛ 14, проваленный нажим −15', async () => {
    const body = expectStatus(await narrate(mitt, 'unlucky', 'Хватаю Ларса за ворот и обещаю утопить, если не скажет правду', 'intimidate-1'))
    const check = socialCheck(body.mechanics)
    assert.ok(check, 'проверка разговора, а не свободное действие')
    assert.equal(check.payload.skill, 'intimidation')
    assert.equal(check.payload.success, false)
    assert.equal(await dcOf(mitt, check), 14, 'СЛ Запугивания из social_dcs Ларса')
    assert.deepEqual(relationshipDelta(body.mechanics), [-15])
    assert.equal(revealed(body.mechanics, LARS_SECRET).length, 0)
    assert.ok(!String(body.narration).includes(LARS_CLUE))
  })

  await t.test('без названной суммы в кошеле — честный ответ без броска и без списания', async () => {
    const before = await readJournal(server, mitt)
    const body = expectStatus(await narrate(mitt, 'unlucky', 'Даю Ларсу пять золотых, пусть расскажет, кто переправлялся', 'broke-1'))
    assert.equal(body.social_refusal?.code, 'INSUFFICIENT_FUNDS')
    assert.equal(body.social_refusal.amount_cp, 500)
    assert.equal(body.social_refusal.purse_cp, 200)
    assert.deepEqual(body.mechanics, [])
    assert.equal(body.turn_consumed, false)
    assert.match(String(body.narration), /2 зм/u)
    const after = await readJournal(server, mitt)
    assert.equal(after.current_state_version, before.current_state_version, 'ни броска, ни события')
    assert.equal(purseCp(after.state, 'unlucky'), 200)
  })

  await t.test('медяк — мелочь: монета списана, а СЛ Убеждения не сдвинута', async () => {
    const body = expectStatus(await narrate(mitt, 'unlucky', 'Даю Ларсу медяк, пусть скажет, кто переправлялся', 'copper-1'))
    const check = socialCheck(body.mechanics)
    assert.ok(check)
    assert.equal(check.payload.skill, 'persuasion')
    assert.equal(await dcOf(mitt, check), 15, 'СЛ Убеждения карточки без сдвига ступени')
    const offered = ofType(body.mechanics, 'NpcBribeOffered')
    assert.equal(offered.length, 1)
    assert.equal(offered[0].payload.amount_cp, 1)
    assert.equal(offered[0].payload.tier_id, 'token')
    assert.equal(purseCp((await readJournal(server, mitt)).state, 'unlucky'), 199)
  })

  let bribeVersion = 0
  let bribeDetail
  const savedBribe = state => state.social.conversations.find(row => row.hero_id === 'lucky' && row.check?.skill === 'persuasion')?.check_breakdown
  await t.test('подкуп «даю Ларсу пять золотых» — 5 зм списаны, ступень «кошель» (СЛ 13), Ларс называет улику, узел сценария сдвинулся', async () => {
    assert.equal(await clueFound((await readJournal(server, mitt)).state, 'mittlayd-informant'), false, 'до подкупа улика не найдена')
    const body = expectStatus(await narrate(mitt, 'lucky', 'Даю Ларсу пять золотых, пусть расскажет, кто переправлялся', 'bribe-1'))
    const check = socialCheck(body.mechanics)
    assert.ok(check)
    assert.equal(check.payload.skill, 'persuasion')
    assert.equal(check.payload.success, true)
    assert.equal(await dcOf(mitt, check), 13, '5 зм из 20 — ступень «кошель», −2 к СЛ 15')
    bribeDetail = savedBribe(body.authoritative_state)
    assert.equal(bribeDetail.kept, 20)
    assert.equal(bribeDetail.total, check.payload.total)
    assert.equal(bribeDetail.dc, undefined)
    const offered = ofType(body.mechanics, 'NpcBribeOffered')
    assert.equal(offered.length, 1)
    assert.equal(offered[0].payload.amount_cp, 500)
    assert.equal(offered[0].payload.tier_id, 'purse')
    assert.equal(offered[0].payload.balance_before_cp, 2000)
    assert.equal(offered[0].payload.balance_after_cp, 1500)
    assert.deepEqual(relationshipDelta(body.mechanics), [10], 'принятый подкуп — +10')
    assert.equal(revealed(body.mechanics, LARS_SECRET).length, 1, 'хранитель называет тайну без модели')
    assert.ok(String(body.narration).includes(LARS_CLUE), `улика звучит текстом: ${body.narration}`)
    const journal = await readJournal(server, mitt)
    assert.equal(purseCp(journal.state, 'lucky'), 1500)
    assert.ok(journal.state.worldMemory.knowledge_revealed.some((entry) => entry.fact_id === LARS_SECRET && entry.hero_id === 'lucky'), 'в книге знаний героя')
    assert.equal(await clueFound(journal.state, 'mittlayd-informant'), true, 'и в прогрессе сценария')
    bribeVersion = journal.current_state_version
  })

  await t.test('повтор того же ключа не списывает второй раз; replay с нуля и перезапуск сходятся', async () => {
    const repeat = expectStatus(await narrate(mitt, 'lucky', 'Даю Ларсу пять золотых, пусть расскажет, кто переправлялся', 'bribe-1'))
    assert.equal(repeat.idempotent_replay, true)
    let journal = await readJournal(server, mitt)
    assert.equal(journal.current_state_version, bribeVersion)
    assert.equal(ofType(journal.events, 'NpcBribeOffered').filter((event) => event.payload.amount_cp === 500).length, 1)
    const replayed = await readJournal(server, mitt, { useSnapshots: false })
    assert.equal(purseCp(replayed.state, 'lucky'), 1500, 'replay с нуля даёт тот же кошель')
    assert.deepEqual(replayed.state.social.relationships, journal.state.social.relationships)
    assert.deepEqual(savedBribe(replayed.state), bribeDetail)
    assert.deepEqual(replayed.state.worldMemory.knowledge_revealed, journal.state.worldMemory.knowledge_revealed)

    await server.restart()
    const again = expectStatus(await narrate(mitt, 'lucky', 'Даю Ларсу пять золотых, пусть расскажет, кто переправлялся', 'bribe-1'))
    assert.equal(again.idempotent_replay, true)
    assert.deepEqual(savedBribe(again.authoritative_state), bribeDetail)
    journal = await readJournal(server, mitt)
    assert.equal(journal.current_state_version, bribeVersion, 'и после перезапуска повтор ничего не пишет')
    assert.equal(purseCp(journal.state, 'lucky'), 1500)
    assert.equal(await clueFound(journal.state, 'mittlayd-informant'), true)
  })

  await t.test('удар — не запугивание: «бью Ларса» социальную проверку не бросает', async () => {
    const response = await narrate(mitt, 'lucky', 'Бью Ларса кулаком в челюсть', 'assault-1')
    const check = socialCheck(response.body?.mechanics)
    assert.ok(!check, `удар ушёл в разговор: ${JSON.stringify(check?.payload ?? null)}`)
  })

  const storm = 'SOC-STORM'
  await open(storm, null)

  await t.test('«Лгу королю Аресу, что нас прислал маршал» — бросок Обмана, раскрытый обман −15, признание короля закрыто', async () => {
    const body = expectStatus(await narrate(storm, 'unlucky', 'Лгу королю Аресу, что нас прислал маршал', 'lie-1'))
    const check = socialCheck(body.mechanics)
    assert.ok(check)
    assert.equal(check.payload.skill, 'deception')
    assert.equal(check.payload.social_check.npc_id, 'astohan-ares')
    assert.equal(check.payload.success, false)
    assert.deepEqual(relationshipDelta(body.mechanics), [-15])
    assert.equal(revealed(body.mechanics, ARES_SECRET).length, 0)
    const journal = await readJournal(server, storm)
    assert.ok(!(journal.state.worldMemory.knowledge_revealed ?? []).some((entry) => entry.fact_id === ARES_SECRET))
  })

  await t.test('удачная Проницательность у хранителя слышит тему недоговорённого, но не текст улики', async () => {
    const journal = await readJournal(server, storm)
    const page = (await scenarioSecretsFor(journal.state, 'astohan-stormberg')).find((secret) => secret.clue_id === 'stormberg-journal-page')
    const body = expectStatus(await narrate(storm, 'lucky', 'Слежу за Ореном Фалем, не врёт ли он', 'insight-oren'))
    const check = socialCheck(body.mechanics)
    assert.ok(check)
    assert.equal(check.payload.skill, 'insight')
    assert.equal(check.payload.success, true)
    assert.ok(String(body.narration).includes(page.topic), `тема звучит: ${body.narration}`)
    assert.ok(!String(body.narration).includes('оттиск печати'), 'текста улики нет')
    assert.equal(revealed(body.mechanics, page.fact_id).length, 0)
  })

  await t.test('собеседник без имени — тот, с кем герой говорил последним', async () => {
    const body = expectStatus(await narrate(storm, 'lucky', 'Хватаю его за ворот и обещаю утопить, если не скажет правду', 'pronoun-1'))
    const check = socialCheck(body.mechanics)
    assert.ok(check, `нет проверки: ${body.narration}`)
    assert.equal(check.payload.skill, 'intimidation')
    assert.equal(check.payload.social_check.npc_id, 'astohan-oren')
  })
})

test('социальный исход с моделью: запертая тайна не уходит в бриф, а названная моделью не раскрывается', { timeout: runnerTimeout(240_000) }, async (t) => {
  /** Что получил контроллер разговора: склеенные пользовательские сообщения. */
  const briefs = []
  let answeringQuestion = false
  const provider = await startFakeProvider(t, (request) => {
    const messages = request.body?.messages ?? []
    const prompt = messages.find((message) => message.role === 'system')?.content ?? ''
    if (request.path === '/chat/completions' && prompt.includes('PROMPT_ID: npc_controller/social-v')) {
      briefs.push(messages.filter((message) => message.role !== 'system').map((message) => String(message.content)).join('\n'))
      if (answeringQuestion) {
        return chatCompletion({
          npc_id: 'astohan-lars', reply: 'Тогда поговорим у реки.', stance: 'guarded',
          disclosed_fact_ids: [LARS_SECRET], disclosed_claim_ids: [], relationship_delta: 2,
          promise: { direction: 'party_to_npc', text: 'вернуться', due_hint: 'до заката' }, confidence: 0.9,
        })
      }
      // Заглушка нарочно пытается выдать тайну всегда — границу держит сервер.
      return chatCompletion({ npc_id: 'astohan-lars', reply: 'Ладно, слушай. Скажу, что знаю.', stance: 'guarded', disclosed_fact_ids: [LARS_SECRET], disclosed_claim_ids: [], relationship_delta: 2, promise: null, confidence: 0.9 })
    }
    return chatCompletion({ ok: true })
  })
  const { server, open, narrate } = await table(t, { env: { ...provider.env, DND_AI_MODEL: 'test/text-model', DND_AI_FALLBACK_MODELS: '' } })
  const mitt = 'SOC-MODEL'
  await open(mitt, MITTLAYD)

  await t.test('провал: тайны нет в брифе, названный моделью факт вычеркнут, KnowledgeRevealed нет', async () => {
    const before = briefs.length
    const body = expectStatus(await narrate(mitt, 'unlucky', 'Хватаю Ларса за ворот и обещаю утопить, если не скажет правду', 'model-intimidate'))
    assert.equal(socialCheck(body.mechanics)?.payload.success, false)
    assert.equal(briefs.length, before + 1, 'контроллер разговора спрошен')
    assert.ok(!briefs.at(-1).includes(LARS_SECRET) && !briefs.at(-1).includes(LARS_CLUE), 'запертой тайны нет ни в фактах, ни в зацепках брифа')
    assert.equal(revealed(body.mechanics, LARS_SECRET).length, 0)
    assert.deepEqual(relationshipDelta(body.mechanics), [-15], 'сдвиг — исход проверки, а не +2 модели')
    const journal = await readJournal(server, mitt)
    assert.ok(!(journal.state.worldMemory.knowledge_revealed ?? []).some((entry) => entry.fact_id === LARS_SECRET))
  })

  await t.test('модель не может превратить вопрос в обещание или сдвиг отношения', async (t) => {
    answeringQuestion = true
    t.after(() => { answeringQuestion = false })
    const body = expectStatus(await narrate(mitt, 'lucky', 'Ларс, а если я обещаю вернуться до заката?', 'model-question', { request_kind: 'question' }))
    assert.match(body.narration, /Тогда поговорим у реки/u)
    assert.equal(body.request_kind, 'question')
    assert.equal(ofType(body.mechanics, 'NpcConversationRecorded').length, 1)
    assert.equal(ofType(body.mechanics, 'NpcPromiseRecorded').length, 0)
    assert.deepEqual(relationshipDelta(body.mechanics), [])
    assert.equal(revealed(body.mechanics, LARS_SECRET).length, 0)
  })

  await t.test('успех: тайна дана хранителю и раскрыта один раз', async () => {
    const body = expectStatus(await narrate(mitt, 'lucky', 'Даю Ларсу пять золотых, пусть расскажет, кто переправлялся', 'model-bribe'))
    assert.equal(socialCheck(body.mechanics)?.payload.success, true)
    assert.ok(briefs.at(-1).includes(LARS_SECRET), 'после успеха тайна в брифе')
    assert.equal(revealed(body.mechanics, LARS_SECRET).length, 1)
  })
})
