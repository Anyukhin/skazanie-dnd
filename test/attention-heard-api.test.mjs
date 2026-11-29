// План «Асстоханские равнины», задача 4.3 «Внимание Саргата слышно» через
// настоящий HTTP, без модели:
//
// * громкий поступок под наблюдением (угроза Ларсу в Митглайде) дописывает
//   запись ведущего `ScenarioLoudDeedNoticed`, счёт растёт из журнала, а
//   игрок не видит ни записи, ни её сводки, ни счёта — в ответе хода, в
//   комнате с летописью и в живом потоке; повтор ключа не считает второй раз;
// * на втором пороге Режиссёр ставит знак мира событием `ScenarioOmenStaged`,
//   слух о знаке идёт в память мира тем же путём, что молва; игрок видит текст
//   знака без порога, счёта и id реестра; знак приходит один раз и переживает
//   перезапуск и replay;
// * чужак знака в порту знает только своё: разговор без модели не выдаёт ни
//   счёта, ни слов о слежке, удар по нему — поступок, а не бой.
import assert from 'node:assert/strict'
import test from 'node:test'

import { createCampaignState, normalizeCampaignState, planScene, resolveCommands } from './kit/fixtures.mjs'
import { addPlayer, createCampaign, expectStatus, setupAdmin, startTestServer } from './kit/http.mjs'
import { readJournal } from './kit/journal.mjs'
import { runnerTimeout } from './shared-runner-timeout.mjs'

const HERO_ID = 'heard-hero'
const MITTLAYD = 'astohan-mittlayd'
const WATCHER = 'astohan-ash-watcher'
const OMEN_TEXT = /огон[её]к/u
const HERO = {
  id: HERO_ID, character: 'Брен', name: 'Брен', hp: 30, maxHp: 30, armor: 14,
  abilities: { str: 14, dex: 12, con: 12, int: 10, wis: 12, cha: 14 },
  inventory: [], currency: { copper: 0, silver: 0, gold: 5, platinum: 0 },
}
const DICE = { format: 'skazanie.test-dice/1', unmatched: 'random', rules: [{ sides: 20, value: 'max' }] }
// То, что знает только ведущий: счёт, записи о шуме и их сводка, id реестра.
const SECRETS = ['scenario_attention', 'ScenarioLoudDeedNoticed', 'Громкий поступок замечен', 'loud-intimidation', 'loud-violence', 'scenario-omen:', 'omen:ash-whispers', 'watched_location_ids']

const ofType = (events, type) => (events ?? []).filter((event) => event.event_type === type)

/** Кампания Асстохана в Митглайде, приведённая туда штатной сменой сцены. */
async function campaignInMittlayd(code, attention) {
  let state = await normalizeCampaignState(await createCampaignState({ code, worldTemplateId: 'astohan-plains', rulesetId: 'dnd_5e_2014', players: [HERO], campaignMode: 'adventure' }))
  for (let hop = 0; hop < 8 && state.scene.location_id !== MITTLAYD; hop += 1) {
    const { sceneArgs } = await planScene({ state, decision: `Идём в ${MITTLAYD}`, destinationLocationId: MITTLAYD })
    state = await normalizeCampaignState((await resolveCommands([{ command_type: 'AdvanceScene', command_id: `${code}:arrive:${hop}`, scene_args: sceneArgs }], state, { fixed: 10, context: { isAdmin: true } })).state)
  }
  assert.equal(state.scene.location_id, MITTLAYD)
  Object.assign(state.scenario_attention, attention)
  return { ...state, locationMaps: undefined, messages: [], battleLog: [] }
}

/** Ничего из счёта и записей ведущего в том, что видит игрок. Слово
 * `gm_only` внутри раскрытой проверкой тайны — прежняя видимость факта, а не
 * запись ведущего, поэтому проверяется видимость самих событий. */
function assertHidden(label, value) {
  const text = JSON.stringify(value)
  for (const secret of SECRETS) assert.ok(!text.includes(secret), `${label}: игрок не видит ${secret}`)
  for (const event of [value?.mechanics, value?.events, value?.state?.events].flat().filter(Boolean)) {
    assert.notEqual(event.visibility, 'gm_only', `${label}: событие ведущего ${event.event_type}`)
  }
}

/** Живой поток игрока: все кадры, пока не придёт кадр с `until` или не выйдет срок. */
async function openStream(client, code) {
  const controller = new AbortController()
  const response = await client.fetch(`/api/campaigns/${code}/stream`, { headers: { Accept: 'text/event-stream' }, signal: controller.signal })
  assert.equal(response.status, 200)
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  const frames = []
  let buffer = ''
  const pump = (async () => {
    for (;;) {
      const read = await reader.read().catch(() => ({ done: true }))
      if (read.done) return
      buffer += decoder.decode(read.value, { stream: true })
      const blocks = buffer.split(/\r?\n\r?\n/u)
      buffer = blocks.pop() ?? ''
      for (const block of blocks) {
        const data = block.split(/\r?\n/u).filter((line) => line.startsWith('data: ')).map((line) => line.slice(6)).join('\n')
        if (data) frames.push(data)
      }
    }
  })()
  return {
    frames,
    async until(pattern, timeoutMs = 10_000) {
      const deadline = Date.now() + timeoutMs
      while (!frames.some((frame) => pattern.test(frame))) {
        if (Date.now() >= deadline) return false
        await new Promise((resolve) => setTimeout(resolve, 50))
      }
      return true
    },
    async close() { controller.abort(); await pump },
  }
}

test('громкий поступок слышно: запись ведущего, знак на пороге, повтор и перезапуск сходятся', { timeout: runnerTimeout(240_000) }, async (t) => {
  const code = 'ATTENTION-HEARD'
  const server = await startTestServer(t, { dice: DICE, storagePrefix: 'skazanie-attention-heard-' })
  const { client: admin } = await setupAdmin(server)
  // Один шаг до второго порога уже сделан расспросами.
  await createCampaign(admin, { code, state: await campaignInMittlayd(code, { value: 1 }) })
  const { client: player } = await addPlayer(server, admin, code, { heroIds: [HERO_ID] })
  const stream = await openStream(player, code)
  t.after(() => stream.close())

  const threat = { campaign_id: code, actor_id: HERO_ID, action: 'Хватаю Ларса за ворот и обещаю утопить, если не скажет правду', idempotency_key: 'loud-threat' }
  const loud = expectStatus(await player.post('/api/narrate', threat))
  assert.ok(ofType(loud.mechanics, 'AbilityCheckResolved').some((event) => event.payload?.skill === 'intimidation'), 'угроза — проверка Запугивания')
  assertHidden('ответ на угрозу', loud)

  let journal = await readJournal(server, code)
  const noticed = ofType(journal.events, 'ScenarioLoudDeedNoticed')
  assert.equal(noticed.length, 1, 'громкий поступок записан событием')
  assert.equal(noticed[0].visibility, 'gm_only')
  assert.equal(noticed[0].payload.deed, 'intimidation')
  assert.equal(noticed[0].payload.target_id, 'astohan-lars')
  assert.equal(noticed[0].payload.location_id, MITTLAYD)
  assert.equal(journal.state.scenario_attention.value, 2)
  assert.equal(journal.state.scenario_attention.history.at(-1).reason, 'loud-intimidation')

  const repeated = expectStatus(await player.post('/api/narrate', threat))
  assert.equal(repeated.idempotent_replay, true)
  assertHidden('повтор угрозы', repeated)
  journal = await readJournal(server, code)
  assert.equal(ofType(journal.events, 'ScenarioLoudDeedNoticed').length, 1, 'повтор ключа не считает второй раз')
  assert.equal(journal.state.scenario_attention.value, 2)
  assertHidden('комната и летопись игрока', expectStatus(await player.get(`/api/rooms/${code}`)))

  const advance = { idempotency_key: 'omen-advance', actor_id: HERO_ID, player_action: 'Осматриваемся у причала Митглайда' }
  const advanced = expectStatus(await admin.post(`/api/campaigns/${code}/autonomy/advance`, advance))
  journal = await readJournal(server, code)
  const omens = ofType(journal.events, 'ScenarioOmenStaged')
  assert.equal(omens.length, 1, `знак мира поставлен событием: ${JSON.stringify(advanced.intent)}`)
  assert.equal(omens[0].visibility, 'public')
  assert.equal(omens[0].payload.omen_id, 'ash-whispers')
  assert.match(omens[0].payload.text, OMEN_TEXT)
  assert.doesNotMatch(omens[0].payload.text, /\d|следят|следит/u, 'знак не называет числа и не говорит «за вами следят»')
  assert.deepEqual(Object.keys(omens[0].payload).sort(), ['kind', 'location_id', 'omen_id', 'schema_version', 'text'], 'в знаке нет ни порога, ни счёта')
  const rumors = ofType(journal.events, 'RumorRecorded').filter((event) => event.payload?.claim?.id === 'scenario-omen:ash-whispers')
  assert.equal(rumors.length, 1, 'слух знака — в памяти мира')
  assert.equal(rumors[0].visibility, 'gm_only')
  assert.equal(journal.state.scenario_attention.value, 2, 'знак счёт не двигает')
  assert.ok(journal.state.scenario_attention.counted.includes('omen:ash-whispers'))

  const room = expectStatus(await player.get(`/api/rooms/${code}`))
  assertHidden('комната после знака', room)
  assert.match(JSON.stringify(room), OMEN_TEXT, 'отряд видит знак мира')
  assert.ok(await stream.until(OMEN_TEXT), 'знак дошёл до живого потока игрока')
  for (const [index, frame] of stream.frames.entries()) {
    for (const secret of SECRETS) assert.ok(!frame.includes(secret), `кадр потока ${index}: игрок не видит ${secret}`)
  }

  const duplicate = expectStatus(await admin.post(`/api/campaigns/${code}/autonomy/advance`, advance))
  assert.equal(duplicate.duplicate, true)
  await server.restart()
  expectStatus(await admin.post(`/api/campaigns/${code}/autonomy/advance`, { ...advance, idempotency_key: 'omen-advance-2' }))
  const replay = await readJournal(server, code, { useSnapshots: false })
  const snapshot = await readJournal(server, code)
  assert.equal(ofType(replay.events, 'ScenarioOmenStaged').filter((event) => event.payload.omen_id === 'ash-whispers').length, 1, 'знак порога — один раз')
  assert.equal(ofType(replay.events, 'ScenarioLoudDeedNoticed').length, 1)
  assert.deepEqual(replay.state.scenario_attention, snapshot.state.scenario_attention, 'replay сходится со снимком')
  assert.ok(replay.state.scenario_attention.counted.includes('omen:ash-whispers'))
  assertHidden('комната после перезапуска', expectStatus(await player.get(`/api/rooms/${code}`)))
})

test('чужак знака в порту знает только своё, а удар по нему — поступок, а не бой', { timeout: runnerTimeout(240_000) }, async (t) => {
  const code = 'ATTENTION-WATCHER'
  const server = await startTestServer(t, { dice: DICE, storagePrefix: 'skazanie-attention-watcher-' })
  const { client: admin } = await setupAdmin(server)
  await createCampaign(admin, { code, state: await campaignInMittlayd(code, {
    value: 4, counted: ['omen:ash-whispers'],
    // Незнакомец порога stranger_at уже приходил и раскрылся в Красном Камне.
    stranger: { stage: 'revealed', location_id: 'astohan-redstone', party_acted: false },
  }) })
  const { client: player } = await addPlayer(server, admin, code, { heroIds: [HERO_ID] })

  expectStatus(await admin.post(`/api/campaigns/${code}/autonomy/advance`, { idempotency_key: 'watcher-advance', actor_id: HERO_ID, player_action: 'Ждём лодку у причала' }))
  let journal = await readJournal(server, code)
  const staged = ofType(journal.events, 'ScenarioOmenStaged')
  assert.deepEqual(staged.map((event) => event.payload.omen_id), ['port-watcher'], 'на четвёртом пороге — чужак в порту')
  assert.equal(staged[0].payload.npc_id, WATCHER)
  const watcher = journal.state.social.npcs.find((npc) => npc.id === WATCHER)
  assert.ok(watcher, 'чужак — NPC мира')
  assert.deepEqual(watcher.known_fact_ids, [], 'чужак знает только своё')
  assert.equal(watcher.location_id, MITTLAYD, 'чужак остаётся у своего причала')
  const strangerId = 'astohan-ash-stranger'
  assert.notEqual(WATCHER, strangerId, 'чужак знака — не незнакомец порога stranger_at')
  assert.ok(!journal.state.social.npcs.some((npc) => npc.id === strangerId), 'второго профиля незнакомца знак не ставит')

  const view = expectStatus(await player.get(`/api/rooms/${code}`))
  assertHidden('комната с чужаком', view)
  assert.ok(view.state.social.npcs.some((npc) => npc.id === WATCHER), 'отряд видит чужака')

  const talk = expectStatus(await player.post('/api/narrate', {
    campaign_id: code, actor_id: HERO_ID, npc_id: WATCHER, idempotency_key: 'watcher-talk',
    action: 'Говорю человеку в выцветшем плаще: «Доброго дня. Давно ждёшь лодку?»',
  }))
  assertHidden('разговор с чужаком', talk)
  const reply = String(talk.narration ?? '')
  assert.ok(reply.length > 0, 'чужак отвечает и без модели')
  assert.doesNotMatch(reply, /слеж|следим|следят|внимани|Саргат|\d/u, `запасная реплика не выдаёт ни счёта, ни слежки: ${reply}`)
  journal = await readJournal(server, code)
  const conversation = ofType(journal.events, 'NpcConversationRecorded').find((event) => event.payload.conversation.npc_id === WATCHER)
  assert.ok(conversation, 'разговор с чужаком записан')
  assert.deepEqual(conversation.payload.conversation.disclosed_fact_ids, [], 'чужак не выдаёт чужих тайн')

  const blow = expectStatus(await player.post('/api/narrate', {
    campaign_id: code, actor_id: HERO_ID, npc_id: WATCHER, idempotency_key: 'watcher-blow',
    action: 'Бью человека в выцветшем плаще кулаком в лицо',
  }))
  assertHidden('удар по чужаку', blow)
  journal = await readJournal(server, code)
  assert.equal(ofType(journal.events, 'NpcAssaulted').filter((event) => event.payload.npc_id === WATCHER).length, 1, 'мирный без листа — нападение, а не бой')
  assert.equal(ofType(journal.events, 'CombatStarted').length, 0)
  const loud = ofType(journal.events, 'ScenarioLoudDeedNoticed').filter((event) => event.payload.target_id === WATCHER)
  assert.equal(loud.length, 1, 'удар у причала слышно')
  assert.equal(loud[0].visibility, 'gm_only')

  // Обокрасть чужака — тем же правилом карманной кражи, что любого NPC:
  // издалека сервер честно просит подойти вплотную.
  const theft = expectStatus(await player.post('/api/narrate', {
    campaign_id: code, actor_id: HERO_ID, npc_id: WATCHER, idempotency_key: 'watcher-theft',
    action: 'Незаметно тяну руку к поясу человека в выцветшем плаще, чтобы стащить кошель',
  }))
  assertHidden('кража у чужака', theft)
  assert.match(String(theft.narration ?? ''), /вплотную|карман|кошел/u)
})
