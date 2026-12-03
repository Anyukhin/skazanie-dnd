// Ближайшая проверка вместо переспроса (план Асстохана, 3.1): заявка, которую
// первая таблица способов не узнала, без модели получает карточку броска,
// исход без броска или прямой ответ — но не вопрос «чего герой хочет добиться».
import assert from 'node:assert/strict'
import test from 'node:test'

import { createCampaignState } from './kit/fixtures.mjs'
import { addPlayer, createCampaign, expectStatus, setupAdmin, startTestServer } from './kit/http.mjs'
import { runnerTimeout } from './shared-runner-timeout.mjs'

const HERO = 'boren'
const GENERAL_QUESTION = /хочет добиться: «|не понял способ действия/u

async function setup(t, code) {
  const server = await startTestServer(t)
  const { client: admin } = await setupAdmin(server)
  const state = await createCampaignState({
    code, worldTemplateId: 'astohan-plains', rulesetId: 'dnd_5e_2014', campaignMode: 'adventure',
    players: [{ id: HERO, character: 'Борен', name: 'Борен', hp: 40, maxHp: 40, armor: 16, abilities: { str: 16, cha: 12 }, inventory: [] }],
  })
  await createCampaign(admin, { code, state })
  const { client: player } = await addPlayer(server, admin, code, { heroIds: [HERO] })
  let serial = 0
  const say = async (action) => expectStatus(await player.post('/api/narrate', { campaign_id: code, actor_id: HERO, action, idempotency_key: `nearest-${++serial}` }))
  return { say }
}

test('незнакомый способ получает карточку броска с навыком по смыслу', { timeout: runnerTimeout(120_000) }, async (t) => {
  const { say } = await setup(t, 'NEAREST-CHECK')
  const cases = [
    ['Отхожу к двери и подслушиваю, о чём шепчутся маршал и посланница', 'perception'],
    ['Ставлю у дверей растяжку из верёвки с колокольчиками', 'survival'],
    ['Хватаю Орена Фаля за грудки и прижимаю к стеллажу', 'intimidation'],
    ['Прячусь за высоким стеллажом, чтобы меня никто не видел', 'stealth'],
  ]
  for (const [action, skill] of cases) {
    const body = await say(action)
    assert.doesNotMatch(String(body.narration ?? ''), GENERAL_QUESTION, action)
    assert.equal(body.free_action_outcome, 'check_required', `${action}: ${String(body.narration).slice(0, 200)}`)
    assert.equal(body.check?.skill, skill, action)
    assert.equal(body.turn_consumed, false, 'карточка броска ничего не расходует')
  }
  // Кража — только вещи, которую знает сцена: печати и донесений в галерее
  // на карте нет, поэтому ответ приходит без броска и без общего вопроса.
  // Слово «незаметно» при этом не делает заявку Скрытностью: прячут вещь.
  for (const action of ['Тайком прячу одно из донесений себе за пазуху', 'Пока все смотрят на карту, незаметно краду со стола королевскую печать']) {
    const body = await say(action)
    assert.doesNotMatch(String(body.narration ?? ''), GENERAL_QUESTION, action)
    assert.match(String(body.narration ?? ''), /здесь на виду нет/u, action)
    assert.equal(body.check, undefined, `${action}: без броска`)
    assert.equal(body.turn_consumed, false, action)
  }
})

test('жест без риска случается сам, без броска и без вопроса', { timeout: runnerTimeout(120_000) }, async (t) => {
  const { say } = await setup(t, 'NEAREST-AUTO')
  for (const action of ['Встаю на стол короля и исполняю орочью боевую пляску', 'Поднимаю шишку с пола', 'Пытаюсь вспомнить, что я читал в книгах о красных драконах']) {
    const body = await say(action)
    assert.doesNotMatch(String(body.narration ?? ''), GENERAL_QUESTION, action)
    assert.equal(body.free_action_outcome, 'auto_success', `${action}: ${String(body.narration).slice(0, 200)}`)
    assert.equal(body.check, undefined, action)
  }
})

test('прямой ответ вместо общего вопроса', { timeout: runnerTimeout(120_000) }, async (t) => {
  const { say } = await setup(t, 'NEAREST-PLAIN')
  const endTurn = await say('Заканчиваю свой ход')
  assert.match(String(endTurn.narration), /^Сейчас не бой/u)
  const absent = await say('Подсаживаюсь к перевозчику Ларсу: «Слыхал, у вас сборщик налогов пропал»')
  assert.match(String(absent.narration), /рядом нет\. Здесь можно поговорить: /u)
  assert.match(String(absent.narration), /Король Арес/u)
  const unreadable = await say('我不是丽儿啊歪了')
  assert.match(String(unreadable.narration), /^Ведущий не разобрал заявку/u)
  for (const body of [endTurn, absent, unreadable]) {
    assert.doesNotMatch(String(body.narration), /хочет добиться: «/u)
    assert.equal(body.turn_consumed, false)
  }
})

test('честные отказы остаются своими ответами', { timeout: runnerTimeout(120_000) }, async (t) => {
  const { say } = await setup(t, 'NEAREST-KEEP')
  // Нападение и чужое заклинание вторая таблица не перехватывает: нападение
  // на маршала читает слой нападения словами (3.5). Маршал — мирное лицо
  // сюжета (решение владельца Р11): это нападение (`NpcAssaulted`), а не бой.
  const spell = await say('Колдую огненный шар и ищу, куда его метнуть')
  assert.match(String(spell.narration), /не владеет магией|Такого заклинания/u)
  const hostile = await say('Ищу глазами маршала Ивару и нападаю на неё')
  assert.ok((hostile.mechanics ?? []).some((event) => event.event_type === 'NpcAssaulted'), String(hostile.narration))
  assert.ok(!(hostile.mechanics ?? []).some((event) => event.event_type === 'CombatStarted'), String(hostile.narration))
  assert.doesNotMatch(String(hostile.narration), /хочет добиться: «/u)
})
