// Разбор 4 декабря 2026 (два плейтеста «Асстоханских равнин» без модели):
// на одной сцене три разных результата.
//
// - Действие с предметом и целью-выяснением («подношу к свету и проверяю,
//   вскрывали ли их») — проверка навыка, а не «чего герой хочет добиться»; исход
//   говорит о названном, а находка о другом идёт следом как попутная.
// - Вопрос, условие или предложение присутствующему косвенной речью
//   («спрашиваю Ареса, устроит ли…») — разговор с ним; о своём решении он
//   отвечает по существу, а не «не знаю, спроси другого» и не «о прошлом
//   отвечаю только на точные вопросы».
// - «Вспоминаю, зачем Арес позвал нас» читает только известное: ни события,
//   ни улики; нечего вспомнить — честное «пока ничего не знаете».
import assert from 'node:assert/strict'
import test from 'node:test'

import { createCampaignState } from './kit/fixtures.mjs'
import { addPlayer, createCampaign, expectStatus, sendCommand, setupAdmin, startTestServer } from './kit/http.mjs'
import { readJournal } from './kit/journal.mjs'
import { runnerTimeout } from './shared-runner-timeout.mjs'

const HERO = 'boren'
const GENERAL_QUESTION = /хочет добиться: «|не понял способ действия/u
const BRUSH_OFF = /Спроси тех, кто был на месте|Об этом мне не докладывали|Пустой вопрос|О прошлом я отвечаю только на точные вопросы/u
// Позиция Ареса — данные каталога диалогов (`stances`), а не текст теста.
const ARES_STANCE = /тишина на юге/u
const IVARA_GARRISON = /людей не дам/u
const OREN_ARCHIVE = /Оригинал из архива не выйдет/u
const MIRA_INFORMANT = /Имени не назову/u
// Кость d20 прижата к 15: Расследование и Восприятие Борена против СЛ 10 и 15 проходят.
const DICE = { format: 'skazanie.test-dice/1', rules: [{ sides: 20, value: 15 }] }

async function setup(t, code, currency) {
  const server = await startTestServer(t, { dice: DICE })
  const { client: admin } = await setupAdmin(server)
  const state = await createCampaignState({
    code, worldTemplateId: 'astohan-plains', rulesetId: 'dnd_5e_2014', campaignMode: 'adventure',
    players: [{ id: HERO, character: 'Борен', name: 'Борен', hp: 40, maxHp: 40, armor: 16, abilities: { str: 16, int: 12, wis: 12, cha: 12 }, inventory: [], currency }],
  })
  await createCampaign(admin, { code, state })
  const { client: player } = await addPlayer(server, admin, code, { heroIds: [HERO] })
  let serial = 0
  const send = (action, extra = {}) => player.post('/api/narrate', { campaign_id: code, actor_id: HERO, action, idempotency_key: `ipr-${++serial}`, ...extra })
  const narrate = async (action, extra) => expectStatus(await send(action, extra))
  const ask = (action) => narrate(action, { request_kind: 'question' })
  const roll = async (action) => {
    const offer = await narrate(action)
    assert.doesNotMatch(String(offer.narration ?? ''), GENERAL_QUESTION, action)
    assert.equal(offer.free_action_outcome, 'check_required', `${action}: ${String(offer.narration).slice(0, 200)}`)
    const rolled = expectStatus(await player.post('/api/roll', { campaignId: code, playerId: HERO, checkId: offer.check.check_id }))
    const result = await narrate(action, { roll: { roll_id: rolled.roll_id } })
    return { offer, result }
  }
  const journal = async () => (await readJournal(server, code)).events
  const approach = async (x, y) => expectStatus(await sendCommand(player, code, 'approach', {
    command_type: 'MoveActor', actor_id: HERO, to: { x, y },
  }))
  return { send, narrate, ask, roll, journal, approach, state: async () => (await readJournal(server, code)).state }
}

const discoveries = (events) => (events ?? []).filter((event) => event.event_type === 'WorldFactRecorded' && event.payload?.fact?.predicate === 'discovery')

test('пролог и находки доступны по вопросу, после перехода прежняя сцена остаётся воспоминанием', { timeout: runnerTimeout(180_000) }, async (t) => {
  const { narrate, ask, journal, state } = await setup(t, 'IPR-OPENING')
  const before = (await journal()).length
  assert.match((await ask('Кто стоит у карты?')).narration, /Король Арес стоит над картой/u)
  const reports = 'Напомни, что было в трёх донесениях?'
  for (const say of [ask, narrate]) {
    const body = await say(reports)
    assert.match(body.narration, /застава сожжена.*сборщик налогов исчез у Митглайда.*в порту Штормберга появился человек/u)
    assert.doesNotMatch(body.narration, /изнутри|ворота/u)
    assert.equal(body.turn_consumed, false)
  }
  const question = 'Что мы узнали о Пепельной заставе?'
  assert.doesNotMatch((await ask(question)).narration, /изнутри/u)
  assert.equal((await journal()).length, before)
  const found = await narrate('Осматриваю печати на донесениях')
  assert.ok(discoveries(found.mechanics).length, found.narration)
  assert.match((await ask(question)).narration, /ворота открыли изнутри/u)
  await narrate('Идём всей группой на Пепельную заставу.')
  assert.equal((await state()).scene.location, 'Пепельная застава')
  assert.doesNotMatch((await ask('Кто стоит у карты?')).narration, /Арес стоит/u)
  assert.match((await ask(reports)).narration, /сборщик налогов исчез у Митглайда.*в порту Штормберга появился человек/u)
})

test('просьба дать разведчика получает ответ маршала о гарнизоне', { timeout: runnerTimeout(120_000) }, async (t) => {
  const { narrate } = await setup(t, 'IPR-SCOUT')
  const body = await narrate('Маршал Ивара, можете отправить с нами одного разведчика? Мы вернём его до темноты.')
  assert.equal(body.action_kind, 'social')
  assert.match(body.narration, IVARA_GARRISON)
  assert.match(body.narration, /Гарнизон держит север/u)
  const again = await narrate('Ивара, а если вы выделите нам одного разведчика на дорогу?')
  assert.match(again.narration, /ни одного дозора с южных амбаров/u)
})

test('воспоминание передаёт зацепку Ивары до конца', { timeout: runnerTimeout(120_000) }, async (t) => {
  const { narrate, ask, journal, approach } = await setup(t, 'IPR-BOATS')
  await approach(14, 9)
  const answer = await narrate('Дайте нам людей.', { npc_id: 'astohan-ivara', npc_dialogue: true })
  assert.match(answer.narration, /перевозчиков считает для него лодки/u)
  const before = (await journal()).length
  for (const say of [ask, narrate]) {
    const memory = await say('Вспоминаю, что Ивара рассказала о перевозчиках')
    assert.match(memory.narration, /перевозчиков считает для него лодки.*полк я вам дала/u)
    assert.equal(memory.turn_consumed, false)
    assert.deepEqual(memory.mechanics, [])
  }
  assert.equal((await journal()).length, before)
})

test('цель-выяснение — проверка, и исход говорит о названном предмете', { timeout: runnerTimeout(180_000) }, async (t) => {
  const { narrate, roll } = await setup(t, 'IPR-INQUIRY')
  for (const [action, skill] of [
    ['Подношу донесения к свету и проверяю, вскрывали ли их', 'investigation'],
    ['Нюхаю вино в кубке: хочу понять, не отравлено ли оно', 'perception'],
    // «Жаровня» без силового глагола — не опрокидывание (Атлетика, СЛ 20).
    ['Трогаю пепел в жаровне, чтобы узнать, давно ли её погасили', 'investigation'],
  ]) {
    const { offer, result } = await roll(action)
    assert.equal(offer.check.skill, skill, action)
    assert.equal(offer.check.difficulty, 10, `${action}: неочевидное, но лёгкое`)
    assert.equal(result.free_action_outcome, 'check_success', action)
    const narration = String(result.narration)
    // Ответ о названном — словами игрока, без выдуманного факта о предмете.
    assert.match(narration, /^Борен ищет ответ на вопрос «[^»]+», но ничего определённого на этот счёт не находит\./u, `${action}: ${narration}`)
    const found = discoveries(result.mechanics)
    if (found.length) assert.match(narration, /Зато попутно замечает другое\. \S/u, `${action}: находка — попутная`)
  }

  // Осмотр без вопроса — сначала о самом предмете, находка о воротах заставы
  // (тайна темы «донесение о сожжённой Пепельной заставе») — попутная.
  // Своя кампания: броски выше могли открыть ту же находку раньше.
  const bare = await (await setup(t, 'IPR-SEALS')).narrate('Осматриваю печати на донесениях')
  const bareText = String(bare.narration)
  assert.ok(discoveries(bare.mechanics).length, `находка есть — иначе проверка ничего не доказывает: ${bareText}`)
  assert.match(bareText, /^Борен осматривает печати на донесениях, но ничего определённого о самом предмете не находит\. Зато попутно замечает другое\. \S/u, bareText)

  // Тот же класс через проверку плана: «осматриваю печати — их вскрывали?».
  const seals = await narrate('Осматриваю печати на донесениях — их вскрывали?')
  assert.match(String(seals.narration), /^Борен ищет ответ на вопрос «их вскрывали», но ничего определённого/u, String(seals.narration))
  // Находка уже открыта — о печатях честное «ничего определённого».
  if (discoveries(seals.mechanics).length) assert.match(String(seals.narration), /попутно/u)

  // Без цели — честный переспрос, как прежде.
  const vague = await narrate('Делаю что-нибудь')
  assert.match(String(vague.narration), GENERAL_QUESTION, String(vague.narration))
})

test('предложение и вопрос о своём решении — разговор с названным, ответ по существу', { timeout: runnerTimeout(180_000) }, async (t) => {
  const { narrate, ask } = await setup(t, 'IPR-PROPOSAL')
  for (const [say, action] of [
    [ask, 'Спрашиваю Ареса, устроит ли его перемирие с драконом вместо его головы'],
    [ask, 'Ваше величество, а если мы принесём не голову дракона, а перемирие с ним — вас это устроит?'],
    [narrate, 'Спрашиваю короля, согласится ли он на мир с драконом'],
    [narrate, 'Предлагаю Аресу перемирие с Саргатом — устроит ли это корону?'],
    [narrate, 'Арес, а если мы заключим с драконом договор?'],
  ]) {
    const body = await say(action)
    assert.equal(body.action_kind, 'social', `${action}: ${String(body.narration).slice(0, 200)}`)
    assert.match(String(body.narration), /^Король Арес/u, action)
    assert.match(String(body.narration), ARES_STANCE, action)
    assert.doesNotMatch(String(body.narration), BRUSH_OFF, action)
  }
  // Вопрос о сведениях после предложения — по-прежнему о сведениях.
  const past = await narrate('Спрашиваю Ареса, что было на заставе')
  assert.doesNotMatch(String(past.narration), ARES_STANCE, 'позиция о мире не отвечает на вопрос о прошлом')

  // Позиции Ивары, Орена и Миры (5 декабря) — тоже данные каталога: ответ
  // своим голосом и по существу сделки.
  for (const [action, who, stance] of [
    ['Уточняю у маршала Ивары, согласится ли она выпустить гарнизон за стены ночью', /^Маршал Ивара Тейн/u, IVARA_GARRISON],
    ['Спрашиваю Орена Фаля, позволит ли он вынести летопись из архива', /^Орен Фаль/u, OREN_ARCHIVE],
    ['Мира, а если мы пообещаем не выдавать доносчика страже?', /^Мира Венн/u, MIRA_INFORMANT],
  ]) {
    const body = await narrate(action)
    assert.equal(body.action_kind, 'social', action)
    assert.match(String(body.narration), who, action)
    assert.match(String(body.narration), stance, action)
    assert.doesNotMatch(String(body.narration), /Об этом больше знает|спроси(?:те)? (?:тех|у)/iu, action)
  }
  // Повтор того же предложения — короткий пересказ позиции, а не та же речь.
  const again = await narrate('Уточняю у маршала Ивары, согласится ли она выпустить гарнизон за стены ночью')
  assert.match(String(again.narration), /ни одного дозора с южных амбаров/u, String(again.narration))
  assert.doesNotMatch(String(again.narration), IVARA_GARRISON, String(again.narration))

  // Без авторской позиции — своим голосом и о своём решении, без «спроси другого».
  const free = await narrate('Спрашиваю Миру Венн, что если Редстоуновка приютит беженцев с заставы')
  assert.equal(free.action_kind, 'social', String(free.narration))
  assert.match(String(free.narration), /^Мира Венн/u, String(free.narration))
  assert.doesNotMatch(String(free.narration), MIRA_INFORMANT, String(free.narration))
  assert.doesNotMatch(String(free.narration), /Об этом больше знает|спроси(?:те)? (?:тех|у)/iu, String(free.narration))

  // Отказы: собеседника здесь нет, собеседник не назван.
  const absent = await narrate('Спрашиваю Ларса, устроит ли его перемирие с драконом')
  assert.doesNotMatch(String(absent.narration), /^Ларс/u, String(absent.narration))
  assert.doesNotMatch(String(absent.narration), ARES_STANCE)
  const nobody = await narrate('Спрашиваю, устроит ли кого-нибудь перемирие с драконом')
  assert.doesNotMatch(String(nobody.narration), ARES_STANCE, 'без адресата позиция Ареса не звучит')
})

// 6 декабря 2026: обращение по имени в общей строке — разговор с названным,
// а не свободное действие, переход отряда или «Кому это?».
test('обращение по имени — разговор с названным, без перехода и переспроса', { timeout: runnerTimeout(180_000) }, async (t) => {
  const { narrate, journal, state } = await setup(t, 'IPR-ADDRESS')
  for (const [action, who, stance] of [
    ['Ивара, а если вы выделите нам людей хотя бы на неделю?', /^Маршал Ивара Тейн/u, IVARA_GARRISON],
    ['Мастер Орен, а если мы возьмём журнал похода на пару дней?', /^Орен Фаль/u, OREN_ARCHIVE],
    ['Согласны ли вы назвать нам доносчика, Мира?', /^Мира Венн/u, MIRA_INFORMANT],
    ['Предлагаю Мире поехать в Редстоуновку вместе', /^Мира Венн/u, /въезжать вместе — плохая мысль/u],
    ['Орен, подтвердите ли вы это перед королём?', /^Орен Фаль/u, /Перед королём я повторю/u],
    ['Спрашиваю Ивару, договаривались ли с драконом раньше', /^Маршал Ивара Тейн/u, null],
  ]) {
    const body = await narrate(action)
    const text = String(body.narration)
    assert.equal(body.action_kind, 'social', `${action}: ${text.slice(0, 200)}`)
    assert.match(text, who, action)
    if (stance) assert.match(text, stance, action)
    assert.doesNotMatch(text, GENERAL_QUESTION, action)
    assert.ok(!(body.mechanics ?? []).some((event) => event.event_type === 'SceneAdvanced'), `${action}: переход отряда`)
    assert.equal((await state()).scene.location, 'Штормберг', action)
  }
  // Повтор с тем же ключом — прежний ход, без второй записи.
  const before = (await journal()).length
  const again = await narrate('Ивара, вас устроит, если Саргат уйдёт с равнин без боя?', { idempotency_key: 'ipr-address-idem' })
  assert.match(String(again.narration), /мир с драконом — решение короля/u)
  const after = (await journal()).length
  const replay = await narrate('Ивара, вас устроит, если Саргат уйдёт с равнин без боя?', { idempotency_key: 'ipr-address-idem' })
  assert.equal(replay.narration, again.narration)
  assert.equal((await journal()).length, after)
  assert.ok(after > before)

  const follow = await narrate('Какого именно решения?', { request_kind: 'action' })
  assert.equal(follow.narration, '«По мне, мир с драконом — решение короля.»')
  assert.equal(follow.turn_consumed, false)
  assert.deepEqual(follow.mechanics.map(event => event.event_type), ['NpcConversationRecorded'])
  assert.equal((await journal()).at(-1).payload.conversation.npc_id, 'astohan-ivara')
  // Действие с собеседником-объектом — не разговор; отсутствующему — честный ответ.
  const blow = await narrate('Бью Ивару')
  assert.notEqual(blow.action_kind, 'social', String(blow.narration))
  const absent = await narrate('Ларс, а если вы дадите нам лодку?')
  assert.match(String(absent.narration), /^Того, кого вы назвали, рядом нет\. Здесь можно поговорить: /u, String(absent.narration))
  assert.equal(absent.action_kind, 'answer')
})

test('вопрос NPC и условная плата оставляют кошель в покое, явный подкуп списывает один раз', { timeout: runnerTimeout(180_000) }, async (t) => {
  const { send, narrate, journal, state, approach } = await setup(t, 'IPR-MONEY', { gold: 20, silver: 0, copper: 0, platinum: 0 })
  await approach(14, 8)
  const dialogue = { npc_id: 'astohan-mira', npc_dialogue: true, request_kind: 'action' }
  const receive = 'Ваше величество, мы возьмём королевский кошель.'
  const purse = async () => {
    const { copper, silver, gold, platinum } = (await state()).players.find((hero) => hero.id === HERO).currency
    return copper + 10 * silver + 100 * gold + 1000 * platinum
  }
  const before = await purse()
  assert.equal(before, 2000)
  for (const [key, action, npc, mode] of [
    ['purse', receive, 'astohan-ares', { request_kind: 'question' }],
    ['question', 'Мира, даю тебе пять золотых.', 'astohan-mira', { request_kind: 'question' }],
    ['conditional', 'А если я дам тебе пять золотых, ты поможешь?', 'astohan-mira', dialogue],
  ]) {
    const input = { ...mode, idempotency_key: `ipr-money-${key}` }
    const result = await narrate(action, input)
    assert.equal(result.request_kind, mode.request_kind, action)
    assert.equal(result.action_kind, 'social', action)
    const talk = result.mechanics.find((event) => event.event_type === 'NpcConversationRecorded')?.payload.conversation
    assert.equal(talk?.npc_id, npc, action)
    assert.ok(talk.npc_reply.trim(), action)
    assert.equal(result.check ?? null, null, action)
    const count = (await journal()).length
    assert.equal((await narrate(action, input)).narration, result.narration)
    assert.equal((await journal()).length, count)
    assert.equal(await purse(), before, action)
  }
  const conflict = await send(receive, { request_kind: 'action', idempotency_key: 'ipr-money-purse' })
  assert.equal(conflict.status, 409)
  assert.equal(conflict.body.code, 'IDEMPOTENCY_CONFLICT')
  const history = await journal()
  assert.equal(history.filter((event) => event.event_type === 'NpcConversationRecorded').length, 3)
  assert.ok(!history.some((event) => /Bribe|Purse|AbilityCheck|Relationship|Promise|DialogueOption/u.test(event.event_type)))
  // Внутренний режим вопроса нельзя навязать через поля тела запроса.
  const give = () => narrate('Даю тебе пять золотых.', { ...dialogue, questionOnly: true, question_to_npc: true, idempotency_key: 'ipr-pay' })
  const payment = await give()
  assert.equal(payment.mechanics.find((event) => event.event_type === 'NpcBribeOffered')?.payload.amount_cp, 500)
  assert.equal((await give()).idempotent_replay, true)
  assert.equal((await journal()).filter((event) => event.event_type === 'NpcBribeOffered').length, 1)
  assert.equal(await purse(), 1500)

  // С новым ключом в режиме действия тот же вариант выдаёт королевский кошель.
  const reward = await narrate(receive, { request_kind: 'action' })
  assert.equal(reward.mechanics.filter((event) => event.event_type === 'ScenarioPurseGranted').length, 1)
  assert.equal(await purse(), 1500 + 15 * 100 * 100)
})

test('воспоминание читает только известное и ничего не открывает', { timeout: runnerTimeout(180_000) }, async (t) => {
  const { narrate, ask, journal } = await setup(t, 'IPR-RECALL')
  const before = (await journal()).length
  for (const say of [narrate, ask]) {
    const body = await say('Вспоминаю, зачем Арес позвал нас в галерею')
    assert.equal(body.model, 'recollection', String(body.narration))
    assert.equal(body.turn_consumed, false)
    assert.deepEqual(body.mechanics, [])
    assert.match(String(body.narration), /^Борен перебирает в памяти: об этом вы пока ничего не знаете\./u, String(body.narration))
    assert.doesNotMatch(String(body.narration), /клятв|страниц/u, 'тайна Ареса не открывается')
  }
  for (const action of ['Напоминаю себе, что поручил нам король', 'Припоминаю, что король говорил о драконе']) {
    const body = await narrate(action)
    assert.equal(body.model, 'recollection', action)
    assert.doesNotMatch(String(body.narration), GENERAL_QUESTION, action)
  }
  assert.equal((await journal()).length, before, 'воспоминание не пишет в журнал ни улики, ни факта')

  // Поговорили — теперь есть что вспомнить, и вспоминается сказанное.
  const talk = await narrate('Арес, а если мы заключим с драконом договор?')
  assert.match(String(talk.narration), ARES_STANCE)
  const after = (await journal()).length
  const recalled = await narrate('Вспоминаю, что король говорил о договоре с драконом')
  assert.equal(recalled.model, 'recollection')
  assert.match(String(recalled.narration), /^Борен вспоминает\./u, String(recalled.narration))
  assert.match(String(recalled.narration), ARES_STANCE)
  assert.equal((await journal()).length, after)
})
