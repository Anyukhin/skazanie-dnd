// Ловушки прочтения заявки (общий слой привязки заявки к сцене, решение
// владельца 30 ноября): похожие фразы читаются разными слоями, и таблица
// старшинства `sk_orchestrator::request_reading` не даёт одному слою молча
// перехватить чужую фразу. Каждая пара — в свежей кампании «Асстоханских
// равнин» (пролог в Штормберге: король Арес, маршал Ивара, архивист Орен,
// Мира; перевозчик Ларс — на переправе). Ожидания записаны по поведению
// сервера до переноса слоёв на опись сцены и таблицу: тест держит, что
// перенос его не изменил.
import assert from 'node:assert/strict'
import test from 'node:test'

import { createCampaignState } from './kit/fixtures.mjs'
import { createCampaign, expectStatus, registerUser, setupAdmin, startTestServer } from './kit/http.mjs'
import { readJournal } from './kit/journal.mjs'
import { runnerTimeout } from './shared-runner-timeout.mjs'

const HERO = 'boren'
const GENERAL_QUESTION = /хочет добиться: «|не понял способ действия/u
const hero = {
  id: HERO, character: 'Борен', name: 'Борен', characterClass: 'fighter', level: 5, hp: 44, maxHp: 44, armor: 16,
  abilities: { str: 16, dex: 12, con: 14, int: 10, wis: 12, cha: 10 }, inventory: [],
}

const types = (body) => (body.mechanics ?? []).map((event) => event.event_type)

test('ловушки прочтения: барьер и дверь, угроза и обещание, нажим с требованием и без, кража, обещания свои и чужие', { timeout: runnerTimeout(300_000) }, async (t) => {
  const server = await startTestServer(t)
  const { client: admin } = await setupAdmin(server)
  const { client: player } = await registerUser(server)
  let campaigns = 0
  const fresh = async () => {
    campaigns += 1
    const code = `TRAP-${campaigns}`
    const state = await createCampaignState({ code, worldTemplateId: 'astohan-plains', rulesetId: 'dnd_5e_2014', campaignMode: 'adventure', players: [hero] })
    await createCampaign(admin, { code, state })
    const invite = expectStatus(await admin.post(`/api/campaigns/${code}/invites`, { hero_ids: [HERO] }), 201)
    expectStatus(await player.post(`/api/campaigns/${code}/join`, { invite_token: invite.token }))
    let said = 0
    const say = async (action, extra = {}) => {
      said += 1
      return expectStatus(await player.post('/api/narrate', { campaign_id: code, actor_id: HERO, action, idempotency_key: `${code}-${said}`, ...extra }))
    }
    return { code, say }
  }

  // «Ломаю дверь» — проверка силы; «ломаю барьер Древа» — решение отряда о
  // линии Ломара, и вне Сердца леса правила отказывают без броска.
  {
    const { say } = await fresh()
    const door = await say('Ломаю дверь')
    assert.equal(door.scenario_line_refusal, undefined, 'дверь — не барьер')
    assert.match(String(door.narration), /Сила \(Атлетика\)/u, String(door.narration))
    const barrier = await say('Ломаю барьер Древа и рву его связь с лесом')
    assert.deepEqual(barrier.scenario_line_refusal, { code: 'SCENARIO_LINE_WRONG_PLACE' }, String(barrier.narration))
    assert.match(String(barrier.narration), /Сердца леса/u)
    assert.deepEqual(types(barrier), [])
    assert.equal(barrier.turn_consumed, false)
  }

  // «Обещаю утопить» — нажим делом (социальный поступок, Запугивание), а не
  // обещание; «обещаю вернуться» — обещание с записью.
  {
    const { code, say } = await fresh()
    const threat = await say('Хватаю Орена за ворот и обещаю утопить его в колодце')
    assert.equal(threat.action_kind, 'social', String(threat.narration))
    assert.ok(types(threat).includes('AbilityCheckResolved'), `${types(threat)}`)
    assert.ok(!types(threat).includes('NpcPromiseRecorded'), 'угроза — не обещание')
    assert.match(String(threat.narration), /Запугивание/u)
    const promise = await say('Обещаю Орену вернуться до заката')
    assert.equal(promise.action_kind, 'social', String(promise.narration))
    assert.ok(types(promise).includes('NpcPromiseRecorded'), `${types(promise)}`)
    assert.ok(!types(promise).includes('AbilityCheckResolved'), 'обещание — без броска')
    const journal = await readJournal(server, code)
    assert.equal(journal.events.filter((event) => event.event_type === 'NpcPromiseRecorded').length, 1, 'обещание одно — угроза его не записала')

    // «Что я обещал?» — список своих обещаний; «что нам обещала Мира?» —
    // вопрос о сказанном собеседником, не список.
    const mine = await say('Что я обещал?', { request_kind: 'question' })
    assert.match(String(mine.narration), /вернуться до заката/u, String(mine.narration))
    const theirs = await say('Что нам обещала Мира?', { request_kind: 'question' })
    assert.doesNotMatch(String(theirs.narration), /вернуться до заката/u, String(theirs.narration))
    assert.equal(theirs.turn_consumed, false)
  }

  // Обещание тому, кого рядом нет, — прямой ответ без записи.
  {
    const { say } = await fresh()
    const absent = await say('Обещаю Ларсу вернуться до заката')
    assert.deepEqual(absent.promise_refusal, { code: 'PROMISE_ADDRESSEE_ABSENT' })
    assert.match(String(absent.narration), /здесь нет/u)
    assert.deepEqual(types(absent), [])
  }

  // «Хватаю за грудки» без требования — свободное действие с броском;
  // с требованием — нажим в разговоре.
  {
    const { say } = await fresh()
    const grab = await say('Хватаю Орена за грудки')
    assert.equal(grab.action_kind, 'free', String(grab.narration))
    assert.equal(grab.free_action_outcome, 'check_required')
    assert.doesNotMatch(String(grab.narration), GENERAL_QUESTION)
    assert.deepEqual(types(grab), [])
    const demand = await say('Хватаю Орена за грудки: говори, кто открыл ворота!')
    assert.equal(demand.action_kind, 'social', String(demand.narration))
    assert.ok(types(demand).includes('AbilityCheckResolved'), `${types(demand)}`)
  }

  // Кража у того, кого рядом нет, и кража вещи, которой нет в сцене, — ответ
  // до броска: вещи из слов не появляются.
  {
    const { code, say } = await fresh()
    for (const action of ['Краду у Ларса нож', 'Краду журнал']) {
      const answer = await say(action)
      assert.equal(answer.free_action_outcome, 'clarification', `${action}: ${answer.narration}`)
      assert.match(String(answer.narration), /здесь на виду нет/u, action)
      assert.equal(answer.turn_consumed, false)
    }
    const journal = await readJournal(server, code)
    assert.ok(!journal.events.some((event) => event.event_type === 'ItemGranted'), 'ни ножа, ни журнала')
  }

  // Удар по сюжетному мирному лицу — нападение без боя; «что дальше» — шаг Режиссёра.
  {
    const { say } = await fresh()
    const blow = await say('Бью маршала Ивару')
    assert.equal(blow.free_action_outcome, 'npc_assault', String(blow.narration))
    assert.ok(types(blow).includes('NpcAssaulted'))
    assert.ok(!types(blow).includes('CombatStarted'), 'боя нет')
  }
  {
    const { say } = await fresh()
    const next = await say('Что дальше?')
    assert.equal(next.director_request, 'continue', String(next.narration))
    assert.doesNotMatch(String(next.narration), GENERAL_QUESTION)
  }
})
