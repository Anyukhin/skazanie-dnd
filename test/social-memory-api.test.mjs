// План «Асстоханские равнины», задача 4.1 «Последствия видны дальше»: вторая
// встреча после поступка героя отличается и без модели.
//
// Неудачник лезет в карман к Орену Фалю и попадается (`PickpocketNpc`,
// `NpcPickpocketNoticed`, книга деяний). Вещей, которые можно стащить со
// сцены, в галерее Штормберга нет: кража привязана к тому, что сцена знает.
// Следующий разговор с Ореном другой: архивист сначала требует вернуть взятое
// (текст запасного ответа), а СЛ Убеждения выше на сдвиг «обокраден». Герой,
// который не крал, говорит с Ореном как прежде; NPC, которого рядом не было,
// о краже не знает. Память — вывод из состояния: replay и перезапуск дают ту
// же СЛ.
import assert from 'node:assert/strict'
import test from 'node:test'

import { createCampaignState, normalizeCampaignState } from './kit/fixtures.mjs'
import { addPlayer, createCampaign, expectStatus, setupAdmin, startTestServer, sendCommand } from './kit/http.mjs'
import { chatCompletion, startFakeProvider } from './kit/llm.mjs'
import { readJournal } from './kit/journal.mjs'
import { runnerTimeout } from './shared-runner-timeout.mjs'

const OREN = 'astohan-oren'
// `sk_social::social_words::memory_dc_shift::ROBBED`.
const ROBBED_SHIFT = 3
const MEMORY_LINE = /Твою руку у себя в кармане я помню/u

const hero = (id, name) => ({
  id, character: name, name, hp: 30, maxHp: 30, armor: 14,
  abilities: { str: 12, dex: 12, con: 12, int: 12, wis: 12, cha: 12 },
  inventory: [], currency: { copper: 0, silver: 0, gold: 20, platinum: 0 },
})
// У «везучего» любая d20 — 20, у «невезучего» — 1.
const HEROES = [hero('lucky', 'Везунчик'), hero('unlucky', 'Неудачник')]
const DICE = { format: 'skazanie.test-dice/1', rules: [{ actor: '^lucky$', sides: 20, value: 'max' }, { actor: '^unlucky$', sides: 20, value: 'min' }] }

const ofType = (events, type) => (events ?? []).filter((event) => event.event_type === type)
const socialCheck = (events) => ofType(events, 'AbilityCheckResolved').find((event) => event.payload?.social_check)

test('память собеседника: после замеченной кражи Орен говорит иначе и строже, а кто не видел — как прежде', { timeout: runnerTimeout(240_000) }, async (t) => {
  const code = 'SOC-MEMORY'
  const server = await startTestServer(t, { dice: DICE, storagePrefix: 'skazanie-social-memory-' })
  const { client: admin } = await setupAdmin(server)
  const state = await normalizeCampaignState(await createCampaignState({ code, worldTemplateId: 'astohan-plains', rulesetId: 'dnd_5e_2014', players: HEROES, campaignMode: 'adventure' }))
  // До кармана надо дотянуться: Неудачник стоит вплотную к посту Орена.
  const post = state.npc_world.placements.find((entry) => entry.npc_id === OREN)
  const beside = { x: post.x - 1, y: post.y }
  state.mechanics.positions.unlucky = beside
  Object.assign(state.players.find((player) => player.id === 'unlucky'), beside)
  await createCampaign(admin, { code, state: { ...state, locationMaps: undefined, messages: [], battleLog: [] } })
  const players = Object.fromEntries(await Promise.all(['lucky', 'unlucky'].map(async (id) => [id, (await addPlayer(server, admin, code, { heroIds: [id] })).client])))
  const narrate = (actor, action, key) => players[actor].post('/api/narrate', { campaign_id: code, actor_id: actor, action, idempotency_key: key })
  const dcOf = async (check) => {
    const event = (await readJournal(server, code)).events.find((entry) => entry.payload?.social_check?.check_id === check.payload.social_check.check_id)
    return event?.payload?.social_check?.difficulty ?? event?.payload?.difficulty
  }
  const persuadeOren = async (actor, key) => {
    const body = expectStatus(await narrate(actor, 'Убеждаю Орена Фаля пустить меня в архив', key))
    const check = socialCheck(body.mechanics)
    assert.ok(check, `проверка разговора: ${body.narration}`)
    assert.equal(check.payload.social_check.npc_id, OREN)
    assert.equal(check.payload.skill, 'persuasion')
    return { body, check, dc: await dcOf(check), narration: String(body.narration) }
  }

  // Первая встреча: Везунчик уговаривает Орена — карточная СЛ, без памяти.
  const first = await persuadeOren('lucky', 'oren-1')
  assert.equal(first.dc, 13, 'СЛ Убеждения карточки Орена')
  assert.doesNotMatch(first.narration, MEMORY_LINE)

  // Вещи, которой в сцене нет, не украсть: ответ без броска и без последствий.
  const before = (await readJournal(server, code)).events.length
  const absent = expectStatus(await players.unlucky.post('/api/narrate', { campaignId: code, actor_id: 'unlucky', action: 'Тайком прячу старую закладку себе под плащ', idempotency_key: 'theft-0', manual_roll: true }))
  assert.equal(absent.check, undefined, String(absent.narration))
  assert.match(String(absent.narration), /здесь на виду нет/u)
  assert.deepEqual(ofType((await readJournal(server, code)).events.slice(before), 'FreeActionCostPaid'), [], 'нет вещи — нет и замеченной кражи')

  // Кража, которую видят: Неудачник лезет в карман к Орену и попадается.
  const theft = expectStatus(await narrate('unlucky', 'Тайком лезу в карман к Орену Фалю', 'theft-1'))
  assert.ok(ofType(theft.mechanics, 'NpcPickpocketNoticed').length === 1 || ofType((await readJournal(server, code)).events, 'NpcPickpocketNoticed').length === 1, String(theft.narration))
  const deeds = (await readJournal(server, code)).state.world_deeds?.deeds ?? []
  const deed = deeds.find((entry) => entry.kind === 'theft' && entry.actor_ids.includes('unlucky'))
  assert.ok(deed, JSON.stringify(deeds))
  const witnesses = deed.witness_ids
  assert.ok(witnesses.includes(OREN), `Орен среди свидетелей: ${JSON.stringify(witnesses)}`)

  // Вторая встреча вора с Ореном: другие слова и СЛ выше.
  const second = await persuadeOren('unlucky', 'oren-2')
  assert.equal(second.dc, first.dc + ROBBED_SHIFT, 'обокраденный Орен строже')
  assert.match(second.narration, MEMORY_LINE, `Орен помнит кражу: ${second.narration}`)
  // Строка звучит один раз, сдвиг остаётся.
  const third = await persuadeOren('unlucky', 'oren-3')
  assert.equal(third.dc, first.dc + ROBBED_SHIFT)
  assert.doesNotMatch(third.narration, MEMORY_LINE, 'упрёк не повторяется дословно')

  // Кто не крал — для Орена прежний.
  const honest = await persuadeOren('lucky', 'oren-4')
  assert.doesNotMatch(honest.narration, MEMORY_LINE)
  assert.equal(honest.dc, first.dc, 'честному герою Орен не строже')

  // Граница знания: NPC этой кампании, которого не было рядом, кражи не знает.
  const journal = await readJournal(server, code)
  const away = journal.state.social.npcs.map((npc) => npc.id).filter((id) => !witnesses.includes(id))
  assert.ok(away.length > 0, 'в кампании есть NPC вне сцены')
  for (const id of away) {
    assert.ok(!(journal.state.world_deeds?.deeds ?? []).some((deed) => deed.witness_ids.includes(id)), `${id} не свидетель`)
  }

  // Память — вывод из состояния: replay с нуля и перезапуск дают ту же СЛ.
  const replayed = await readJournal(server, code, { useSnapshots: false })
  assert.deepEqual(replayed.state.world_deeds, journal.state.world_deeds)
  await server.restart()
  const after = await persuadeOren('unlucky', 'oren-5')
  assert.equal(after.dc, first.dc + ROBBED_SHIFT, 'после перезапуска Орен помнит то же')
})

// Решение владельца Р24: оскорбление присутствующего — поступок без броска.
// `sk_social::social_words::relationship_shift::INSULTED` и `memory_dc_shift::INSULTED`.
const INSULT_RELATIONSHIP = -10
const INSULTED_SHIFT = 2
const INSULT_LINE = /Твои слова в мой адрес я помню/u

test('оскорбление: отношение вниз без броска, при следующей встрече Орен холоден и строже, а честный герой — как прежде', { timeout: runnerTimeout(240_000) }, async (t) => {
  const code = 'SOC-INSULT'
  const server = await startTestServer(t, { dice: DICE, storagePrefix: 'skazanie-social-insult-' })
  const { client: admin } = await setupAdmin(server)
  const state = await normalizeCampaignState(await createCampaignState({ code, worldTemplateId: 'astohan-plains', rulesetId: 'dnd_5e_2014', players: HEROES, campaignMode: 'adventure' }))
  await createCampaign(admin, { code, state: { ...state, locationMaps: undefined, messages: [], battleLog: [] } })
  const players = Object.fromEntries(await Promise.all(['lucky', 'unlucky'].map(async (id) => [id, (await addPlayer(server, admin, code, { heroIds: [id] })).client])))
  const narrate = (actor, action, key) => players[actor].post('/api/narrate', { campaign_id: code, actor_id: actor, action, idempotency_key: key })
  const persuadeOren = async (actor, key) => {
    const body = expectStatus(await narrate(actor, 'Убеждаю Орена Фаля пустить меня в архив', key))
    const check = socialCheck(body.mechanics)
    assert.ok(check, `проверка разговора: ${body.narration}`)
    const event = (await readJournal(server, code)).events.find((entry) => entry.payload?.social_check?.check_id === check.payload.social_check.check_id)
    return { dc: event?.payload?.social_check?.difficulty ?? event?.payload?.difficulty, narration: String(body.narration) }
  }

  const first = await persuadeOren('lucky', 'oren-1')
  assert.equal(first.dc, 13)

  // Оскорбление: без броска, отношение вниз, холодный ответ.
  const before = (await readJournal(server, code)).events.length
  const insult = expectStatus(await narrate('unlucky', 'Называю Орена Фаля лжецом', 'insult-1'))
  const events = (await readJournal(server, code)).events.slice(before)
  assert.deepEqual(ofType(events, 'AbilityCheckResolved'), [], `без броска: ${insult.narration}`)
  const dropped = ofType(events, 'NpcRelationshipAdjusted')
  assert.equal(dropped.length, 1, JSON.stringify(events.map((event) => event.event_type)))
  assert.deepEqual([dropped[0].payload.npc_id, dropped[0].payload.hero_id, dropped[0].payload.reason, dropped[0].payload.delta], [OREN, 'unlucky', 'insult', INSULT_RELATIONSHIP])
  assert.match(String(insult.narration), /ледяным тоном/u, String(insult.narration))
  assert.doesNotMatch(String(insult.narration), INSULT_LINE, 'упрёк — со следующей встречи')

  // Вторая встреча: слова другие, СЛ выше; третья — без повтора упрёка.
  const second = await persuadeOren('unlucky', 'oren-2')
  assert.equal(second.dc, first.dc + INSULTED_SHIFT, 'оскорблённый Орен строже')
  assert.match(second.narration, INSULT_LINE, second.narration)
  const third = await persuadeOren('unlucky', 'oren-3')
  assert.equal(third.dc, first.dc + INSULTED_SHIFT)
  assert.doesNotMatch(third.narration, INSULT_LINE, 'упрёк звучит один раз')

  // Честный герой — как прежде.
  const honest = await persuadeOren('lucky', 'oren-4')
  assert.equal(honest.dc, first.dc)
  assert.doesNotMatch(honest.narration, INSULT_LINE)

  // Replay и перезапуск дают ту же память.
  const journal = await readJournal(server, code)
  assert.deepEqual((await readJournal(server, code, { useSnapshots: false })).state.social, journal.state.social)
  await server.restart()
  const after = await persuadeOren('unlucky', 'oren-5')
  assert.equal(after.dc, first.dc + INSULTED_SHIFT, 'после перезапуска Орен помнит оскорбление')
})

test('Ивара меняет отношение к Орену после поступка героя, включая повтор команды и перезапуск', { timeout: runnerTimeout(180_000) }, async t => {
  const code = 'NPC-WITNESS'
  const speaker = 'astohan-ivara'
  const cards = []
  const replies = ['Его записям я верю.', 'Сейчас за него тревожно.', 'Пожалуй, ему пригодится поддержка.']
  const provider = await startFakeProvider(t, ({ body }) => {
    const input = body?.messages?.[1]?.content?.split('<<<UNTRUSTED_DATA:npc_social_brief>>>')[1]
    if (!input) return chatCompletion({ ok: true })
    const brief = JSON.parse(input.split('<<<END_UNTRUSTED_DATA:npc_social_brief>>>')[0])
    cards.push(brief.npc_bond)
    return chatCompletion({
      npc_id: speaker, reply: replies[cards.length - 1],
      stance: 'neutral', disclosed_fact_ids: [], disclosed_claim_ids: [], confidence: 1,
      relationship_delta: 0, promise: null,
    })
  })
  const server = await startTestServer(t, {
    dice: DICE, storagePrefix: 'skazanie-npc-witness-',
    env: { ...provider.env, DND_AI_MODEL: 'openai/gpt-6-luna', DND_AI_FALLBACK_MODELS: '' },
  })
  const { client: admin } = await setupAdmin(server)
  await createCampaign(admin, { code, bootstrap: {
    partyName: 'Караул', worldTemplateId: 'astohan-plains', players: HEROES,
  } })
  const { client } = await addPlayer(server, admin, code, { heroIds: ['unlucky'] })
  const command = (key, fields) => sendCommand(client, code, key, { actor_id: 'unlucky', ...fields })
  const ask = key => client.post('/api/narrate', {
    campaign_id: code, actor_id: 'unlucky', request_kind: 'action', npc_dialogue: true,
    npc_id: speaker, idempotency_key: key, action: 'Ты доверяешь Орену Фалю?',
  })
  const approach = async (id, key) => {
    const { state } = await readJournal(server, code)
    const post = state.npc_world.placements.find(p => p.npc_id === id)
    for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
      const to = { x: post.x + dx, y: post.y + dy }
      const result = await command(key + dx + ':' + dy, { command_type: 'MoveActor', to })
      if (result.status === 200 || result.body.code === 'ALREADY_THERE') return
      assert.equal(result.body.code, 'INVALID_DESTINATION')
    }
    assert.fail('Нет свободной клетки рядом с ' + id)
  }
  await approach(speaker, 'meet')
  expectStatus(await ask('before'))
  assert.ok(cards[0]?.baseline)
  assert.equal(cards[0].emotion, undefined)
  await approach(OREN, 'walk')
  const attempt = () => command('attempt', { command_type: 'PickpocketNpc', npc_id: OREN })
  expectStatus(await attempt())
  assert.equal(expectStatus(await attempt()).idempotent_replay, true)
  const { state } = await readJournal(server, code, { useSnapshots: false })
  const deeds = state.world_deeds.deeds.filter(d => d.kind === 'theft')
  assert.equal(deeds.length, 1)
  assert.ok(deeds[0].witness_ids.includes(speaker))
  await server.restart()
  await approach(speaker, 'back')
  expectStatus(await ask('after'))
  assert.equal(expectStatus(await ask('after')).idempotent_replay, true)
  assert.equal(cards.length, 2)
  assert.equal(cards[1].baseline, cards[0].baseline)
  assert.ok(cards[1].emotion && cards[1].attitude)
  assert.notEqual(cards[1].attitude, cards[0].attitude)
  expectStatus(await sendCommand(admin, code, 'calm', {
    command_type: 'AdvanceTime', actor_id: 'unlucky', amount: 60, unit: 'minute',
  }))
  expectStatus(await ask('later'))
  assert.equal(cards.length, 3)
  assert.equal(cards[2].attitude, cards[1].attitude)
  assert.equal(cards[2].emotion, undefined)
})
