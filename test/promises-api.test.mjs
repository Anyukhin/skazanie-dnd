// План «Асстоханские равнины», задача 4.4 «Обещания»: «обещаю…» в свободной
// реплике собеседнику записывается обещанием со сроком по мировым часам —
// тем же событием `NpcPromiseRecorded`, что обещание модели, и без модели.
// «Что я обещал?» отвечает списком только обещаний спрашивающего. Повтор
// ключа и повтор тех же слов записи не плодят; перезапуск и replay сходятся.
// Обещание без адресата — прямой ответ «кому?» без записи. Обещание вместе с
// подкупом и угроза «обещаю утопить» идут слоем 3.4, как прежде.
import assert from 'node:assert/strict'
import test from 'node:test'

import { createCampaignState, normalizeCampaignState } from './kit/fixtures.mjs'
import { addPlayer, createCampaign, expectStatus, sendCommand, setupAdmin, startTestServer } from './kit/http.mjs'
import { readJournal } from './kit/journal.mjs'
import { runnerTimeout } from './shared-runner-timeout.mjs'

const OREN = 'astohan-oren'
const ARES = 'astohan-ares'

const hero = (id, name) => ({
  id, character: name, name, hp: 30, maxHp: 30, armor: 14,
  abilities: { str: 12, dex: 12, con: 12, int: 12, wis: 12, cha: 12 },
  inventory: [], currency: { copper: 0, silver: 0, gold: 20, platinum: 0 },
})
const HEROES = [hero('lucky', 'Везунчик'), hero('unlucky', 'Неудачник')]
const DICE = { format: 'skazanie.test-dice/1', rules: [{ actor: '^lucky$', sides: 20, value: 'max' }, { actor: '^unlucky$', sides: 20, value: 'min' }] }

const ofType = (events, type) => (events ?? []).filter((event) => event.event_type === type)
const socialCheck = (events) => ofType(events, 'AbilityCheckResolved').find((event) => event.payload?.social_check)

/** Кампания в Штормберге, по аккаунту на героя; `prepare` правит состояние до создания. */
async function table(t, code, prepare = () => {}) {
  const server = await startTestServer(t, { dice: DICE, storagePrefix: 'skazanie-promises-' })
  const { client: admin } = await setupAdmin(server)
  const state = await normalizeCampaignState(await createCampaignState({ code, worldTemplateId: 'astohan-plains', rulesetId: 'dnd_5e_2014', players: HEROES, campaignMode: 'adventure' }))
  prepare(state)
  await createCampaign(admin, { code, state: { ...state, locationMaps: undefined, messages: [], battleLog: [] } })
  const players = Object.fromEntries(await Promise.all(['lucky', 'unlucky'].map(async (id) => [id, (await addPlayer(server, admin, code, { heroIds: [id] })).client])))
  const say = async (actor, action, key, extra = {}) => expectStatus(await players[actor].post('/api/narrate', { campaign_id: code, actor_id: actor, action, idempotency_key: key, ...extra }))
  const journal = (options) => readJournal(server, code, options)
  const promisesIn = async () => ofType((await journal()).events, 'NpcPromiseRecorded').map((event) => event.payload.promise)
  return { server, admin, say, journal, promisesIn }
}

test('обещания словами: два обещания со сроком, повтор не дублирует, «что я обещал» после перезапуска', { timeout: runnerTimeout(240_000) }, async (t) => {
  const { server, say, journal, promisesIn } = await table(t, 'PROMISES')

  const ares = await say('lucky', 'Клянусь королю Аресу, что найду предателя до конца недели', 'promise-ares')
  assert.equal(ares.turn_consumed === false && ares.action_kind === 'answer', false, `обещание — ход разговора: ${ares.narration}`)
  const oren = await say('lucky', 'Обещаю Орену Фалю вернуть книгу архива до заката', 'promise-oren')
  assert.match(String(oren.narration), /Ловлю на слове: вернуть книгу архива до заката/u, String(oren.narration))

  let promises = await promisesIn()
  assert.equal(promises.length, 2, JSON.stringify(promises))
  const [toAres, toOren] = promises
  assert.equal(toAres.npc_id, ARES)
  assert.equal(toAres.text, 'найду предателя до конца недели')
  assert.equal(toOren.npc_id, OREN)
  assert.equal(toOren.direction, 'party_to_npc')
  assert.equal(toOren.status, 'open')
  assert.match(toOren.due_hint, /^до заката \(через \d+ час/u)
  const state = (await journal()).state
  const clock = (480 + state.mechanics.world_time.elapsed_minutes) % 1440
  assert.equal(toOren.deadline_minutes - toOren.created_at_minutes, Math.floor((1320 - clock) / 60) * 60, 'срок — закат по мировым часам, не позже его')
  assert.ok(toAres.deadline_minutes > toOren.deadline_minutes, 'конец недели позже заката')

  // Повтор ключа — прежний коммит; те же слова новым ключом — без второй записи.
  const again = await say('lucky', 'Обещаю Орену Фалю вернуть книгу архива до заката', 'promise-oren')
  assert.equal(again.idempotent_replay, true)
  for (const key of ['promise-oren-2', 'promise-oren-3']) {
    const repeat = await say('lucky', 'Обещаю Орену Фалю вернуть книгу архива до заката', key)
    assert.match(String(repeat.narration), /уже обещал/u, String(repeat.narration))
  }
  assert.equal((await promisesIn()).length, 2, 'три одинаковые реплики — одно обещание')

  // Без адресата — прямой ответ без записи и без открытого уточнения.
  const before = (await journal()).current_state_version
  const nobody = await say('unlucky', 'Обещаю вернуться к утру', 'promise-nobody')
  assert.equal(nobody.promise_refusal?.code, 'PROMISE_ADDRESSEE_REQUIRED', String(nobody.narration))
  assert.match(String(nobody.narration), /Кому вы даёте слово/u)
  assert.equal(nobody.clarification, undefined)
  const absent = await say('unlucky', 'Обещаю Ларсу вернуться к утру', 'promise-absent')
  assert.equal(absent.promise_refusal?.code, 'PROMISE_ADDRESSEE_ABSENT', String(absent.narration))
  assert.equal((await journal()).current_state_version, before, 'ответ «кому?» ничего не пишет')
  // Следующая реплика к ответу не приклеивается: это новый разговор.
  const next = await say('unlucky', 'Убеждаю Орена Фаля пустить меня в архив', 'after-nobody')
  assert.equal(socialCheck(next.mechanics)?.payload.social_check.npc_id, OREN, String(next.narration))

  const list = async (actor, action, key, extra) => String((await say(actor, action, key, extra)).narration)
  const check = async (suffix) => {
    const mine = await list('lucky', 'Что я обещал?', `ask-${suffix}`, { request_kind: 'question' })
    assert.match(mine, /Орен Фаль: «вернуть книгу архива до заката» — в силе; срок — до заката/u, mine)
    assert.match(mine, /Король Арес: «найду предателя до конца недели» — в силе/u, mine)
    const words = await list('lucky', 'мои обещания', `mine-${suffix}`)
    assert.equal(words, mine, '«мои обещания» без вопроса — тот же список')
    const theirs = await list('unlucky', 'Кому я что обещал?', `theirs-${suffix}`, { request_kind: 'question' })
    assert.equal(theirs, 'Вы пока никому ничего не обещали, и вам никто ничего не обещал.', 'чужих обещаний в ответе нет')
    const party = await list('unlucky', 'Что мы обещали?', `party-${suffix}`, { request_kind: 'question' })
    assert.match(party, /Везунчик → Орен Фаль: «вернуть книгу архива до заката»/u, party)
    assert.match(party, /Везунчик → Король Арес: «найду предателя до конца недели»/u, party)
  }
  const version = (await journal()).current_state_version
  await check('1')
  assert.equal((await journal()).current_state_version, version, 'список — без коммита')

  // Replay с нуля и перезапуск сходятся.
  const live = (await journal()).state.social.promises
  assert.deepEqual((await journal({ useSnapshots: false })).state.social.promises, live)
  await server.restart()
  assert.deepEqual((await journal()).state.social.promises, live)
  await check('2')
  promises = await promisesIn()
  assert.equal(promises.length, 2)
})

test('обещание и поступок 3.4 в одной реплике: подкуп и Убеждение как прежде, обещание один раз; «обещаю утопить» — Запугивание', { timeout: runnerTimeout(240_000) }, async (t) => {
  const { say, journal, promisesIn } = await table(t, 'PROMISES-DEEDS')
  await say('lucky', 'Убеждаю Орена Фаля пустить меня в архив', 'talk-oren')

  // «Даю слово и пять золотых» — подкуп Орена (с кем говорили) и слово.
  const bribe = await say('lucky', 'Даю слово и пять золотых, пусть расскажет, кто листал журнал', 'word-and-gold')
  const bribeCheck = socialCheck(bribe.mechanics)
  assert.equal(bribeCheck?.payload.skill, 'persuasion', String(bribe.narration))
  assert.equal(bribeCheck.payload.social_check.npc_id, OREN)
  const offered = ofType(bribe.mechanics, 'NpcBribeOffered')
  assert.equal(offered.length, 1)
  assert.equal(offered[0].payload.amount_cp, 500, 'подкуп списан, как в 3.4')
  let promises = await promisesIn()
  assert.equal(promises.length, 1, JSON.stringify(promises))
  assert.equal(promises[0].npc_id, OREN)

  // «Обещаю привести стражу, если скажешь…» — слова проверки не просят (как и
  // без обещания: `free_reply_social_skill` их не читает), обещание записано один раз.
  const guard = await say('lucky', 'Обещаю привести стражу, если скажешь, кто листал журнал', 'word-and-ask')
  assert.equal(socialCheck(guard.mechanics), undefined, String(guard.narration))
  promises = await promisesIn()
  assert.equal(promises.length, 2, JSON.stringify(promises))
  assert.equal(promises[1].text, 'привести стражу, если скажешь, кто листал журнал')

  // Угроза обещанием — Запугивание, обещанием не становится.
  const threat = await say('unlucky', 'Хватаю Орена за ворот и обещаю утопить, если не скажет правду', 'threat')
  assert.equal(socialCheck(threat.mechanics)?.payload.skill, 'intimidation', String(threat.narration))
  assert.equal((await promisesIn()).length, 2, 'угроза — не обещание')

  // Обещание не даёт выгоды проверке: СЛ Убеждения карточная (13), «обещаю
  // заплатить потом» — не взятка, провал обещания не записывает.
  const dcOf = async (check) => {
    const event = (await journal()).events.find((entry) => entry.payload?.social_check?.check_id === check.payload.social_check.check_id)
    return event?.payload?.social_check?.difficulty ?? event?.payload?.difficulty
  }
  const failed = await say('unlucky', 'Убеждаю Орена Фаля пустить меня в архив и обещаю вернуть книги к вечеру', 'persuade-promise-fail')
  const failedCheck = socialCheck(failed.mechanics)
  assert.equal(failedCheck?.payload.skill, 'persuasion', String(failed.narration))
  assert.equal(failedCheck.payload.success, false)
  assert.equal(await dcOf(failedCheck), 13, 'обещание СЛ не снижает')
  assert.equal((await promisesIn()).length, 2, 'проваленная проверка обещания не записывает')
  const later = await say('lucky', 'Убеждаю Орена Фаля пустить меня в архив, обещаю заплатить пять золотых потом', 'persuade-pay-later')
  const laterCheck = socialCheck(later.mechanics)
  assert.equal(laterCheck?.payload.skill, 'persuasion', String(later.narration))
  assert.equal(await dcOf(laterCheck), 13, '«заплачу потом» — не подкуп')
  assert.deepEqual(ofType(later.mechanics, 'NpcBribeOffered'), [], 'монеты не списаны')
  promises = await promisesIn()
  assert.equal(promises.length, 3, 'удачная проверка — обещание записано один раз')
  assert.equal(promises[2].text, 'заплатить пять золотых потом')

  // Исполнение словами не объявляется: обещание остаётся в силе.
  await say('lucky', 'Я исполнил обещание и привёл стражу, Орен', 'claim-fulfilled')
  const state = (await journal()).state
  assert.ok(state.social.promises.every((promise) => promise.status === 'open'), JSON.stringify(state.social.promises.map((promise) => promise.status)))
  assert.deepEqual(ofType((await journal()).events, 'NpcPromiseResolved'), [], 'ни статуса «исполнено», ни сдвига отношения')
})

test('обещание без срока — три дня: NPC называет срок, по сроку ломается тем же путём; прежнее обещание без срока остаётся без срока', { timeout: runnerTimeout(240_000) }, async (t) => {
  // Решение владельца Р23. Прежнее обещание без срока — запись кампании до
  // правила: новое правило его не трогает.
  const { server, admin, say, journal, promisesIn } = await table(t, 'PROMISES-DEFAULT', (state) => {
    state.social.promises = [{
      id: 'promise:before-r23', npc_id: ARES, hero_id: 'unlucky', direction: 'party_to_npc', text: 'помочь с обороной',
      due_hint: '', visibility: 'party', status: 'open', source_conversation_id: '', created_at_minutes: 0, deadline_minutes: null,
    }]
  })

  const reply = await say('lucky', 'Обещаю Орену Фалю вернуться с головой дракона', 'promise-dragon')
  assert.match(String(reply.narration), /Ловлю на слове: вернуться с головой дракона\. Три дня\. Я запомню\./u, String(reply.narration))
  const recorded = (await promisesIn()).at(-1)
  assert.equal(recorded.npc_id, OREN)
  assert.equal(recorded.due_hint, 'три дня (через 3 дня)', 'правило срока видно в событии')
  assert.equal(recorded.deadline_minutes - recorded.created_at_minutes, 3 * 1_440)

  const advance = async (key, minutes) => expectStatus(await sendCommand(admin, 'PROMISES-DEFAULT', key, { command_type: 'AdvanceTime', actor_id: 'lucky', amount: minutes, unit: 'minute' }))
  const now = (await journal()).state.mechanics.world_time.elapsed_minutes
  const early = await advance('almost-three-days', recorded.deadline_minutes - now - 1)
  assert.deepEqual(ofType(early.mechanics, 'NpcPromiseResolved'), [], 'до срока обещание в силе')
  const due = await advance('three-days', 1)
  const broken = ofType(due.mechanics, 'NpcPromiseResolved')
  assert.equal(broken.length, 1, JSON.stringify(due.mechanics?.map((event) => event.event_type)))
  assert.equal(broken[0].payload.promise_id, recorded.id)
  assert.equal(broken[0].payload.resolution_reason, 'deadline', 'тот же путь, что у названного срока')
  const relationship = ofType(due.mechanics, 'NpcRelationshipAdjusted').find((event) => event.payload.npc_id === OREN)
  assert.ok(relationship && relationship.payload.delta < 0, JSON.stringify(due.mechanics))

  const later = await advance('a-year-later', 365 * 1_440)
  assert.deepEqual(ofType(later.mechanics, 'NpcPromiseResolved'), [], 'обещание без срока не ломается')
  const promises = (await journal()).state.social.promises
  const old = promises.find((promise) => promise.id === 'promise:before-r23')
  assert.equal(old.status, 'open')
  assert.equal(old.deadline_minutes, null, 'прежнее обещание без срока так и осталось без срока')
  assert.equal(promises.find((promise) => promise.id === recorded.id).status, 'broken')

  // Replay с нуля и перезапуск сходятся.
  assert.deepEqual((await journal({ useSnapshots: false })).state.social.promises, promises)
  await server.restart()
  assert.deepEqual((await journal()).state.social.promises, promises)
})
