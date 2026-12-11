// Фразы об уходе, которых разбор ухода не знал (план Асстохана, 3.1): «отряд
// выезжает к …» и «сразу идём дальше в …» открывают переход, а «идём дальше»
// без названного места получает знакомые отряду дороги вместо общего вопроса.
import assert from 'node:assert/strict'
import test from 'node:test'

import { createCampaignState } from './kit/fixtures.mjs'
import { addPlayer, createCampaign, expectStatus, setupAdmin, startTestServer } from './kit/http.mjs'
import { runnerTimeout } from './shared-runner-timeout.mjs'

const HERO = 'boren'

async function setup(t, code) {
  const server = await startTestServer(t)
  const { client: admin } = await setupAdmin(server)
  const state = await createCampaignState({
    code, worldTemplateId: 'astohan-plains', rulesetId: 'dnd_5e_2014', campaignMode: 'adventure',
    players: [{ id: HERO, character: 'Борен', name: 'Борен', hp: 40, maxHp: 40, armor: 16, abilities: { str: 16, cha: 12 }, inventory: [] }],
  })
  await createCampaign(admin, { code, state })
  const { client: player } = await addPlayer(server, admin, code, { heroIds: [HERO] })
  const say = async (action, key, extra = {}) => expectStatus(await player.post('/api/narrate', { campaign_id: code, actor_id: HERO, action, idempotency_key: key, ...extra }))
  const room = async () => expectStatus(await player.get(`/api/rooms/${code}`)).state
  return { say, room }
}

test('«отряд выезжает к …» ведёт отряд в названное место', { timeout: runnerTimeout(120_000) }, async (t) => {
  const { say, room } = await setup(t, 'TRAVEL-THIRD')
  const body = await say('Отряд выезжает из Штормберга к Пепельной заставе.', 'ride-out')
  assert.doesNotMatch(String(body.narration ?? ''), /хочет добиться: «/u)
  assert.equal((await room()).scene.location, 'Пепельная застава', String(body.narration).slice(0, 200))
})

test('наречие между глаголом и местом не мешает переходу', { timeout: runnerTimeout(120_000) }, async (t) => {
  const { say, room } = await setup(t, 'TRAVEL-ADVERB')
  const body = await say('Не задерживаемся в столице, сразу идём дальше в Пепельную заставу.', 'move-on')
  assert.doesNotMatch(String(body.narration ?? ''), /хочет добиться: «/u)
  assert.equal((await room()).scene.location, 'Пепельная застава', String(body.narration).slice(0, 200))
})

test('«всей группой» сохраняет проверку места и различает ход и обсуждение', { timeout: runnerTimeout(120_000) }, async (t) => {
  const { say, room } = await setup(t, 'TRAVEL-GROUP')
  const move = 'Идём всей группой на Пепельную заставу'
  for (const request_kind of ['discussion', 'question']) {
    const body = await say(move, request_kind, { request_kind })
    assert.equal(body.turn_consumed, false)
    assert.ok(!body.effects?.interaction)
  }
  const unknown = await say('Идём всем отрядом в Туманницу', 'missing')
  assert.match(unknown.narration, /Такого места пока нет/u)
  assert.equal((await room()).scene.location, 'Штормберг')
  await say(move, 'go')
  assert.equal((await room()).scene.location, 'Пепельная застава')
})

test('«идём дальше» без места называет знакомые дороги и никуда не ведёт', { timeout: runnerTimeout(120_000) }, async (t) => {
  const { say, room } = await setup(t, 'TRAVEL-ONWARD')
  const before = (await room()).state_version
  for (const extra of [{ request_kind: 'question' }, {}]) {
    const body = await say('Куда теперь?', extra.request_kind ?? 'auto', extra)
    assert.match(body.narration, /Знакомые дороги отсюда: .*Пепельная застава/u)
    assert.doesNotMatch(body.narration, /Митглайд/u, 'дальнее место не соседствует со Штормбергом')
    assert.deepEqual(body.mechanics, [])
    assert.equal(body.turn_consumed, false)
  }
  const specific = await say('Куда теперь пропал сборщик налогов у Митглайда?', 'specific', { request_kind: 'question' })
  assert.doesNotMatch(specific.narration, /Знакомые дороги отсюда/u)
  assert.equal((await room()).state_version, before)
  for (const [action, key] of [['Можем ли мы двигаться дальше', 'onward-1'], ['Действую дальше', 'onward-2']]) {
    const body = await say(action, key)
    assert.match(String(body.narration), /^Отряд может идти дальше\. Знакомые дороги отсюда: /u, action)
    assert.match(String(body.narration), /Пепельная застава/u)
    assert.equal(body.turn_consumed, false)
  }
  assert.equal((await room()).scene.location, 'Штормберг', 'ответ на вопрос отряд не уводит')
})
