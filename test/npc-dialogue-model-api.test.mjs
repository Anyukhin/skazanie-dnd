// Настроенная модель кампании отвечает за NPC через настоящий HTTP-сервер.
// Провайдер локальный. Проверяем его вход, ответ игроку и записанный исход.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { addPlayer, createCampaign, expectStatus, sendCommand, setupAdmin, startTestServer } from './kit/http.mjs'
import { chatCompletion, startFakeProvider } from './kit/llm.mjs'
import { readJournal } from './kit/journal.mjs'
import { runnerTimeout } from './shared-runner-timeout.mjs'

const CODE = 'NPC-MODEL'
const HERO = 'mirta'
const KING = 'astohan-ares'
const MODEL = 'openai/gpt-6-luna'
const OFFER = 'Арес, а если мы заключим с драконом договор?'
const FIRST = 'Пусть на юге стихнет грохот. Пока что я жду решения.'
const SECOND = 'Решения дракона. Хочу услышать, на каких условиях он готов отступить.'
const ABOUT_MARSHAL = 'Я прислушиваюсь к ней, даже когда мы спорим.'
const conversation = result => result.mechanics.find(event => event.event_type === 'NpcConversationRecorded')?.payload.conversation

test('живая речь NPC использует модель кампании, сохраняет память и отбрасывает чужой ответ', { timeout: runnerTimeout(150_000) }, async t => {
  const calls = []
  const provider = await startFakeProvider(t, ({ path, body }) => {
    if (path !== '/chat/completions') return null
    if (!body.messages?.[0]?.content?.includes('PROMPT_ID: npc_controller/social-v14')) return chatCompletion({ ok: true })
    const data = body.messages[1].content.split('<<<UNTRUSTED_DATA:npc_social_brief>>>')[1].split('<<<END_UNTRUSTED_DATA:npc_social_brief>>>')[0]
    const brief = JSON.parse(data)
    calls.push({ model: body.model, brief, system: body.messages[0].content })
    const result = {
      npc_id: KING, reply: FIRST, stance: 'guarded', disclosed_fact_ids: [], disclosed_claim_ids: [],
      relationship_delta: 2, confidence: 1,
      promise: { direction: 'party_to_npc', text: 'Дарю королю всё золото.', due_hint: 'завтра' },
    }
    if (calls.length === 2) result.reply = SECOND
    if (calls.length === 3) Object.assign(result, { npc_id: 'astohan-mira', reply: 'Чужая реплика' })
    if (calls.length === 4) Object.assign(result, { disclosed_fact_ids: ['fact:secret:scenario:astohan-dragon-hunt:ares-confession'], reply: 'Закрытая разгадка' })
    if (calls.length === 5) result.reply = ABOUT_MARSHAL
    return chatCompletion(result, { model: body.model })
  })
  const server = await startTestServer(t, {
    storagePrefix: 'skazanie-npc-model-', env: { ...provider.env, DND_AI_MODEL: 'z-ai/glm-5.3-flash', DND_AI_FALLBACK_MODELS: '' },
  })
  const { client: admin } = await setupAdmin(server)
  const hero = (id, character) => ({ id, name: character, character, level: 3, hp: 24, maxHp: 24, speed: 30, inventory: [] })
  await createCampaign(admin, { code: CODE, bootstrap: {
    partyName: 'Караул', worldTemplateId: 'astohan-plains', players: [hero(HERO, 'Мирта'), hero('wolf', 'Вульф')],
  } })
  expectStatus(await admin.patch(`/api/campaigns/${CODE}/settings`, { model: MODEL }))
  const { client: player } = await addPlayer(server, admin, CODE, { heroIds: [HERO] })
  const { client: friend } = await addPlayer(server, admin, CODE, { heroIds: ['wolf'] })
  const say = (key, action, client = player) => client.post('/api/narrate', {
    campaign_id: CODE, actor_id: HERO, npc_id: KING, request_kind: 'action', npc_dialogue: true, idempotency_key: key, action,
  })
  const state = async client => expectStatus(await client.get(`/api/rooms/${CODE}`)).state
  assert.equal((await say('other', OFFER, friend)).status, 403)
  assert.equal((await say('far', OFFER)).body.code, 'NPC_TOO_FAR')
  assert.equal(calls.length, 0)
  expectStatus(await sendCommand(player, CODE, 'approach-king', { command_type: 'MoveActor', actor_id: HERO, to: { x: 12, y: 5 } }))

  const first = expectStatus(await say('first', OFFER))
  assert.equal(calls.length, 1)
  assert.equal(calls[0].model, MODEL)
  const prompt = await readFile(new URL('../prompts/npc_controller/social_v14.txt', import.meta.url), 'utf8')
  assert.equal(calls[0].system.replaceAll('\r\n', '\n'), prompt.replaceAll('\r\n', '\n'))
  const { brief } = calls[0]
  assert.equal(brief.npc.id, KING)
  assert.equal(brief.npc_bond, undefined)
  assert.ok(brief.npc.public_summary && brief.npc.activity.text && brief.npc.voice)
  const traits = ['character', 'motivation', 'speech', 'disagreement', 'trust']
  for (const key of [...traits, 'reaction']) {
    assert.ok(typeof brief.personality[key] === 'string' && brief.personality[key].trim(), key)
  }
  assert.equal(brief.speaking_hero.name, 'Мирта')
  assert.match(brief.established_position, /тишина на юге/u)
  assert.ok(!JSON.stringify(brief).includes('ares-confession'))
  assert.equal(brief.player_message, OFFER)
  assert.equal(first.narration, FIRST)
  const readTrace = async () => JSON.parse(await readFile(join(server.storageDir, 'turn-traces', CODE, first.turn_id + '.json'), 'utf8'))
  const trace = await readTrace()
  assert.equal(trace.narration_result.prompt_version, 'npc_controller/social-v14')
  assert.equal(trace.prompt_versions.narrator, trace.narration_result.prompt_version)
  assert.equal(conversation(first).reply_source, 'model')
  assert.ok(!first.mechanics.some(event => /Promise|Relationship|Treaty/u.test(event.event_type)))
  assert.ok((await state(friend)).social.conversations.some(talk => talk.npc_reply === FIRST && talk.reply_source === 'model'))

  const ask = (key, action, client = player, actor = HERO) => client.post('/api/narrate', {
    campaign_id: CODE, actor_id: actor, request_kind: 'question', idempotency_key: key, action,
  })
  await server.restart()
  const replay = expectStatus(await say('first', OFFER))
  assert.equal(replay.idempotent_replay, true)
  assert.equal(replay.narration, FIRST)
  assert.equal((await readTrace()).narration_result.prompt_version, trace.narration_result.prompt_version)
  assert.equal((await say('first', 'А если без договора?')).body.code, 'IDEMPOTENCY_CONFLICT')
  assert.equal(calls.length, 1)
  const follow = expectStatus(await ask('follow', 'Какого решения?'))
  const savedFollow = (await state(player)).social.conversations.at(-1)
  assert.equal(savedFollow.npc_id, KING)
  assert.equal(savedFollow.visibility, 'specific_player')
  assert.equal(savedFollow.npc_reply, SECOND)
  assert.equal(follow.narration, SECOND)
  assert.equal(follow.turn_consumed, false)
  assert.deepEqual(follow.mechanics.map(event => event.event_type), ['NpcConversationRecorded'])
  assert.equal(calls[1].brief.player_message, 'Какого решения?')
  assert.deepEqual(calls[1].brief.recent_conversation.at(-1), { player_message: OFFER, npc_reply: FIRST, stance: 'guarded' })
  for (const key of traits) assert.equal(calls[1].brief.personality[key], brief.personality[key], key)
  assert.deepEqual(calls[1].brief.relationship, brief.relationship)
  assert.deepEqual(calls[1].brief.open_promises, [])
  const other = await state(friend)
  assert.ok(!JSON.stringify(other).includes(SECOND))
  assert.ok(!JSON.stringify(other).includes('Какого решения?'))
  const crossReplay = await ask('follow', 'Какого решения?', friend, 'wolf')
  assert.equal(crossReplay.body.code, 'IDEMPOTENCY_CONFLICT')
  assert.ok(!JSON.stringify(crossReplay.body).includes(SECOND))
  assert.deepEqual(expectStatus(await ask('other-hero', 'Почему?', friend, 'wolf')).mechanics, [])
  assert.equal(calls.length, 2)

  for (const [key, question] of [['wrong-person', 'Кто сегодня на страже?'], ['secret', 'Что вы скрываете?']]) {
    const result = expectStatus(await say(key, question))
    assert.equal(conversation(result).reply_source, 'fallback')
    assert.deepEqual(conversation(result).disclosed_fact_ids, [])
    assert.doesNotMatch(result.narration, /Чужая реплика|Закрытая разгадка/u)
  }
  assert.equal(calls.length, 4)
  const replayFollow = expectStatus(await ask('follow', 'Какого решения?'))
  assert.equal(replayFollow.idempotent_replay, true)
  assert.equal(replayFollow.narration, SECOND)
  assert.equal((await ask('follow', 'Почему?')).body.code, 'IDEMPOTENCY_CONFLICT')
  assert.equal(calls.length, 4)
  const saved = (await readJournal(server, CODE)).state.social.conversations.filter(talk => talk.npc_id === KING)
  assert.deepEqual(saved.map(talk => talk.reply_source), ['model', 'model', 'fallback', 'fallback'])
  const ledger = JSON.parse(await readFile(join(server.storageDir, 'engine', 'llm-usage.json'), 'utf8'))
  const social = Object.values(ledger.requests).filter(entry => entry.role === 'npc_social')
  assert.equal(social.length, 4, 'учтены и непригодные ответы, а повтор ключа не списывает токены второй раз')
  assert.ok(social.every(entry => entry.model === MODEL))

  const about = expectStatus(await say('about-marshal', 'Арес, что вы думаете об Иваре?'))
  assert.equal(conversation(about).reply_source, 'model')
  assert.equal(about.narration, ABOUT_MARSHAL)
  assert.equal(calls.length, 5)
  const bond = calls[4].brief.npc_bond
  assert.equal(bond.name, 'Маршал Ивара Тейн')
  assert.ok(bond.baseline?.trim())
  assert.ok(Object.keys(bond).every(key => ['name', 'baseline', 'attitude', 'emotion'].includes(key)))
  assert.equal(calls[4].brief.npc.id, KING)
  assert.ok(!JSON.stringify(calls[4].brief).includes('ivara-front-orders'))
})

test('разговор с местным жителем через угол стены не проходит даже без признака окна', { timeout: runnerTimeout(60_000) }, async t => {
  const code = 'NPC-CORNER'
  const server = await startTestServer(t, { storagePrefix: 'skazanie-npc-corner-' })
  const { client: admin } = await setupAdmin(server)
  const npc = 'resident-bor'
  const cells = Array.from({ length: 25 }, (_, i) => ({
    x: i % 5, y: Math.floor(i / 5), type: i === 7 ? 'wall' : 'floor', revealed: true,
  }))
  const state = {
    sessionCode: code, partyMemberIds: [HERO], activePlayerId: HERO, ruleset_id: 'dnd_5e_2014', engine_mode: 'enforce',
    players: [{ id: HERO, name: 'Мирта', character: 'Мирта', hp: 12, maxHp: 12, x: 1, y: 1, inventory: [] }],
    scene: { turn: 2, title: 'Двор', location: 'Двор', location_id: 'yard', cells },
    enemies: [], actors: [],
    social: {
      npcs: [{ id: npc, name: 'Бор', role: 'страж', location: 'Двор', location_id: 'yard', visibility: 'gm_only',
        reveal_on_presence: true, available: true, tags: ['resident', 'activity:watch'] }],
      conversations: [], promises: [], relationships: {},
    },
    npc_world: { placements: [{ npc_id: npc, location_id: 'yard', x: 2, y: 2 }], vitals: { [npc]: { hp: 4, max_hp: 4, alive: true } } },
    mechanics: { combat: { active: false, round: 0, active_index: 0, initiative: [], action_economy: {} } },
  }
  await createCampaign(admin, { code, state })
  const { client: player } = await addPlayer(server, admin, code, { heroIds: [HERO] })
  const say = (key, inWindow) => player.post('/api/narrate', {
    campaign_id: code, actor_id: HERO, npc_id: npc, npc_dialogue: inWindow, request_kind: 'action',
    action: 'Бор, как дела?', idempotency_key: key,
  })
  const count = async () => (await readJournal(server, code)).events.length
  const before = await count()
  assert.equal((await say('blocked', true)).body.code, 'NPC_TOO_FAR')
  assert.equal((await say('blocked-bypass', false)).body.code, 'NPC_TOO_FAR')
  assert.equal(await count(), before)
  expectStatus(await sendCommand(player, code, 'move-round-the-corner', { command_type: 'MoveActor', actor_id: HERO, to: { x: 1, y: 2 } }))
  const talk = conversation(expectStatus(await say('face-to-face', true)))
  assert.equal(talk.npc_id, npc)
  assert.equal(talk.reply_source, 'offline')
  const ask = (key, action) => player.post('/api/narrate', {
    campaign_id: code, actor_id: HERO, request_kind: 'action', idempotency_key: key, action,
  })
  const short = expectStatus(await ask('short', 'А почему'))
  assert.deepEqual(short.mechanics.map(event => event.event_type), ['NpcConversationRecorded'])
  assert.equal((await readJournal(server, code)).events.at(-1).payload.conversation.npc_id, npc)
  assert.equal(short.turn_consumed, false)
  for (const [index, line] of ['А где?', 'То есть?', 'И что дальше?'].entries()) {
    const continued = expectStatus(await ask('continued-' + index, line))
    assert.deepEqual(continued.mechanics.map(event => event.event_type), ['NpcConversationRecorded'], line)
    assert.equal(continued.turn_consumed, false)
  }
  const ambiguous = expectStatus(await ask('ambiguous', 'А он?'))
  assert.deepEqual(ambiguous.mechanics, [])
  assert.match(ambiguous.narration, /уточнить/u)
  assert.equal(ambiguous.turn_consumed, false)
  expectStatus(await say('face-to-face-again', true))
  expectStatus(await sendCommand(player, code, 'move-away', { command_type: 'MoveActor', actor_id: HERO, to: { x: 1, y: 1 } }))
  expectStatus(await sendCommand(player, code, 'come-back', { command_type: 'MoveActor', actor_id: HERO, to: { x: 1, y: 2 } }))
  const interrupted = expectStatus(await ask('interrupted', 'Почему?'))
  assert.deepEqual(interrupted.mechanics, [])
  assert.equal(interrupted.turn_consumed, false)
  const duplicate = expectStatus(await ask('short', 'А почему'))
  assert.equal(duplicate.idempotent_replay, true)
  assert.equal(duplicate.narration, short.narration)
})
