// Вопросы ведущему (план Асстохана, 3.6): режим «Вопрос» без модели отвечает
// по существу — правилом из свода сервера, листом героя, тем, что отряд знает о
// названной сущности, — а вопрос, обращённый к присутствующему, уходит ему.
import assert from 'node:assert/strict'
import test from 'node:test'

import { createCampaignState } from './kit/fixtures.mjs'
import { addPlayer, createCampaign, expectStatus, setupAdmin, startTestServer } from './kit/http.mjs'
import { runnerTimeout } from './shared-runner-timeout.mjs'

const HERO = 'boren'
const GENERAL_QUESTION = /Чтобы оценить этот вариант, уточним|хочет добиться: «|не понял способ действия/u

async function setup(t, code) {
  const server = await startTestServer(t)
  const { client: admin } = await setupAdmin(server)
  const state = await createCampaignState({
    code, worldTemplateId: 'astohan-plains', rulesetId: 'dnd_5e_2014', campaignMode: 'adventure',
    players: [{
      id: HERO, character: 'Борен', name: 'Борен', characterClass: 'fighter', level: 5, hp: 44, maxHp: 44, armor: 16,
      abilities: { str: 16, dex: 12, con: 14, int: 10, wis: 12, cha: 10 }, inventory: [],
    }],
  })
  await createCampaign(admin, { code, state })
  const { client: player } = await addPlayer(server, admin, code, { heroIds: [HERO] })
  let serial = 0
  const ask = async (action) => expectStatus(await player.post('/api/narrate', { campaign_id: code, actor_id: HERO, action, request_kind: 'question', idempotency_key: `question-${++serial}` }))
  return { ask, player, code }
}

test('вопрос о правиле отвечает текстом свода и карточкой героя', { timeout: runnerTimeout(120_000) }, async (t) => {
  const { ask } = await setup(t, 'QA-RULES')
  const grapple = await ask('Как работает захват в этой игре? Могу ли я схватить дракона за крыло?')
  assert.match(String(grapple.narration), /^Правило «Захват и толчок»: В действии Атака одну атаку можно заменить захватом/u)
  assert.match(String(grapple.narration), /максимум на одну категорию размера крупнее/u)
  const twice = await ask('Можно ли в этой игре атаковать дважды за ход на 7 уровне?')
  assert.match(String(twice.narration), /^«Дополнительная атака» \(действие/u)
  const wind = await ask('Могу ли я вылечить больного своим «Вторым дыханием» или это работает только на меня?')
  assert.match(String(wind.narration), /^«Второе дыхание» \(бонусное действие, только на себя\)/u)
  const missing = await ask('Как работает полёт на грифоне?')
  assert.match(String(missing.narration), /^В своде правил сервера этого правила нет/u)
  for (const body of [grapple, twice, wind, missing]) {
    assert.doesNotMatch(String(body.narration), GENERAL_QUESTION)
    assert.equal(body.turn_consumed, false)
    assert.deepEqual(body.mechanics, [])
  }
})

test('вопрос о сущности отвечает известным отряду и не раскрывает скрытое', { timeout: runnerTimeout(120_000) }, async (t) => {
  const { ask } = await setup(t, 'QA-LORE')
  const vulkanis = await ask('Что мы знаем о Вулканисе?')
  assert.match(String(vulkanis.narration), /^Что об этом известно: .*последней охоте на Вулканиса/u)
  assert.doesNotMatch(String(vulkanis.narration), /Известно немногое: Саргат/u, 'ответ про Вулканиса, а не про Саргата')
  const boren = await ask('Что Борен знает о Вулканисе и о последней охоте на него?')
  assert.match(String(boren.narration), /последней охоте на Вулканиса/u)
  const sargat = await ask('Что я знаю о драконе Саргате?')
  assert.match(String(sargat.narration), /Саргат/u)
  // Заготовки ведущего (gm_secret) и профиль скрытого NPC в ответ не попадают.
  const outpost = await ask('Что мы знаем о Пепельной заставе?')
  const gates = await ask('Кто открыл ворота заставы изнутри?')
  for (const body of [vulkanis, boren, sargat, outpost, gates]) {
    const text = String(body.narration)
    assert.doesNotMatch(text, /открыли изнутри|кто-то впустил|дракона кто-то|клятву, о которой молчит|разбил кладку|наследник Вулканиса|скрывает страх/u, text)
    assert.doesNotMatch(text, GENERAL_QUESTION)
  }
})

test('лист героя, посторонний вопрос, движение и мир получают прямой ответ', { timeout: runnerTimeout(120_000) }, async (t) => {
  const { ask } = await setup(t, 'QA-SHEET')
  const inventory = await ask('Я проверяю сколько детей у меня в инвентаре')
  assert.match(String(inventory.narration), /^«детей» в инвентаре нет\. В инвентаре: .*Длинный меч/u)
  const offGame = await ask('Как запустить роблокс сквидгейм?')
  assert.match(String(offGame.narration), /^Это вопрос не об игре/u)
  const stuck = await ask('Почему я не могу дальше пройти')
  assert.match(String(stuck.narration), /^Сейчас не бой/u)
  const world = await ask('Поясни что это за мир')
  assert.match(String(world.narration), /Асстоханские равнины/u)
  for (const body of [inventory, offGame, stuck, world]) assert.doesNotMatch(String(body.narration), GENERAL_QUESTION)
})

test('вопрос, обращённый к присутствующему, отвечает он сам', { timeout: runnerTimeout(120_000) }, async (t) => {
  const { player, code } = await setup(t, 'QA-ARES')
  const action = 'Ваше величество, кто мог открыть ворота заставы изнутри? И почему вы отвели взгляд, когда прозвучало имя Вулканиса?'
  const send = async () => expectStatus(await player.post('/api/narrate', { campaign_id: code, actor_id: HERO, action, request_kind: 'question', idempotency_key: 'question-ares' }))
  const body = await send()
  assert.equal(body.provider, 'NpcSocialController', String(body.narration))
  assert.match(String(body.narration), /Арес/u)
  assert.equal(body.request_kind, 'question')
  assert.doesNotMatch(String(body.narration), /Этого пока никто не сказал|открыли изнутри|кто-то впустил/u)
  // Повтор с тем же ключом возвращает прежний ответ, а не второй разговор.
  const version = body.state_version
  const again = await send()
  assert.equal(again.narration, body.narration)
  assert.equal(again.state_version, version)
})
