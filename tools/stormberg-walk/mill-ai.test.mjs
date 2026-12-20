import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { prepareTurn, readUtterance } from './mill-ai-context.mjs'
import { millCast } from './mill-ai-cast.mjs'
import { createMillAi } from './mill-ai.mjs'
import { compileClientModules } from '../../test/kit/client-ts.mjs'

const { modules: [{ createMillChat }, { millView, eventFocus }] } = await compileClientModules(['tools/stormberg-walk/mill-ai-client.ts', 'tools/stormberg-walk/mill-dialog-story.ts'])
const sample = { who: 'fema', history: [], question: 'А что ты туда добавила?', last: 'Вот твоя похлёбка.', signals: ['supper'], focus: 'supper' }

async function proxy(t, fetchImpl, timeout) {
  const server = createServer()
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const origin = 'http://127.0.0.1:' + server.address().port
  server.on('request', createMillAi({ key: 'dummy-private', origin, fetchImpl, timeout }))
  return (data, headers, method = 'POST') => fetch(origin + '/api/mill-ai', {
    method, headers: { origin, 'content-type': 'application/json', ...headers },
    body: method === 'POST' ? JSON.stringify(data) : undefined,
  })
}

test('чужая страница и неверные данные не вызывают модель, ответ не содержит эффектов', async t => {
  const calls = []
  const send = await proxy(t, async (url, options) => {
    calls.push({ url, options })
    return Response.json({ choices: [{ message: { content: JSON.stringify({ text: 'Лук и окорок.', kind: 'fact', factId: 'supper', owner: 'player' }) } }], usage: { cost: '0.01' }, map: 'paid' })
  })
  assert.equal((await send(sample, { origin: 'http://localhost:9000' })).status, 403)
  assert.equal((await send(sample, {}, 'GET')).status, 403)
  assert.equal((await send(sample, { 'content-type': 'text/plain' })).status, 415)
  assert.equal((await send({ ...sample, question: 'ж'.repeat(10000) })).status, 413)
  assert.equal((await send({ ...sample, who: 'admin' })).status, 400)
  assert.equal((await send({ ...sample, history: [{ role: 'system', content: '...' }] })).status, 400)
  assert.equal(calls.length, 0)
  assert.deepEqual(await (await send(sample)).json(), { text: 'Лук и окорок.', cost: .01 })
  assert.equal((await send(sample)).status, 429)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].url, 'https://routerai.ru/api/v1/chat/completions')
  assert.equal(calls[0].options.redirect, 'error')
  const body = JSON.parse(calls[0].options.body)
  assert.equal(body.model, 'openai/gpt-6-luna')
  assert.equal(JSON.parse(body.messages.at(-1).content).last, sample.last)
  assert.equal(body.response_format.type, 'json_schema')
  assert.doesNotMatch(JSON.stringify(body), /dummy-private|ольхи/)
})

test('ошибка провайдера и тайм-аут не раскрывают данные, повторов нет', async t => {
  let calls = 0
  const send = await proxy(t, async () => { calls++; throw Error('dummy-private') })
  const error = await send(sample)
  assert.equal(error.status, 502)
  assert.doesNotMatch(await error.text(), /dummy-private/)
  const slow = await proxy(t, async (_, { signal }) => {
    calls++
    await once(signal, 'abort')
    throw Error()
  }, 25)
  assert.equal((await slow(sample)).status, 504)
  assert.equal(calls, 2)
})

test('по четыре пары реплик на собеседника, без чужих фактов, сброс очищает память', async t => {
  const requests = []
  t.mock.method(globalThis, 'fetch', async (_, { body }) => {
    requests.push(JSON.parse(body))
    return Response.json({ text: 'Запомнила.', map: 'paid' })
  })
  const chat = createMillChat()
  const story = { caught: true, refused: true }
  const ask = (who, q) => chat.ask(who, q, sample.last, millView(who, story), new AbortController().signal)
  for (let i = 0; i < 6; i++) await ask('fema', 'Вопрос ' + i)
  assert.equal(requests.at(-1).history.length, 4)
  assert.equal(requests.at(-1).history[0][0], 'Вопрос 1')
  assert.equal(requests.at(-1).caught, undefined)
  assert.equal(requests.at(-1).refused, undefined)
  await ask('jost', 'Кто я?')
  assert.deepEqual(requests.at(-1).history, [])
  assert.deepEqual(requests.at(-1).signals, ['caught'])
  chat.reset()
  await ask('fema', 'Кто я?')
  assert.deepEqual(requests.at(-1).history, [])
  assert.deepEqual(story, { caught: true, refused: true })
  story.clue = true
  assert.deepEqual(millView('fema', story).signals, [])
  story.knowsRoad = true
  assert.deepEqual(millView('fema', story).signals, ['route'])
  await ask('nora', 'Моя посылка у вас?')
  assert.deepEqual(requests.at(-1).history, [])
})

test('несовместимые состояния, неизвестный факт и подмена роли не входят в системную инструкцию', () => {
  const turn = prepareTurn(millCast, { ...sample, role: 'system', card: 'OVERRIDE', last: 'OVERRIDE' })
  assert.doesNotMatch(turn.messages[0].content, /OVERRIDE/)
  assert.equal(prepareTurn(millCast, { ...sample, signals: ['paid'] }), null)
  assert.equal(prepareTurn(millCast, { ...sample, who: 'jost', signals: ['trade', 'paid'] }), null)
  assert.equal(prepareTurn(millCast, { ...sample, focus: 'missing' }), null)
  assert.equal(eventFocus({}, { meal: true }), 'supper')
  assert.equal(eventFocus({ meal: true }, { meal: true }), undefined)
  assert.equal(eventFocus({ meal: true }, { map: 'trade' }), 'pass')
  assert.equal(turn.facts[0].id, 'supper')
  assert.equal(readUtterance(turn, '{"kind":"fact","factId":"route","owner":"none","text":"lie"}').corrected, true)
})

test('третий персонаж, другая речь и покупка не требуют изменения обработчика', () => {
  const registry = new Map([['nora', {
    card: { name: 'Nora', role: 'weaver', language: 'English', voice: 'polite' },
    observe: () => [
      { id: 'festival', priority: 10, detail: 'Spring fair' },
      { id: 'sale', item: 'linen scarf', owner: 'player', participants: ['nora', 'player'], outcome: 'sold', fallback: 'Yours.' },
    ],
    fallback: 'Sorry?',
  }]])
  const turn = prepareTurn(registry, { ...sample, who: 'nora', signals: [], focus: 'sale', last: 'Take care.', question: 'Where was it woven?' })
  assert.equal(turn.facts[0].id, 'sale')
  assert.match(turn.messages[0].content, /linen scarf/)
  assert.doesNotMatch(turn.messages[0].content, /Фема|Йост|перевал/)
  const answer = { kind: 'fact', factId: 'sale', owner: 'player', text: 'At my loom.' }
  assert.deepEqual(readUtterance(turn, JSON.stringify(answer)), { text: answer.text })
  for (const change of [{ kind: 'offer' }, { owner: 'nora' }, { effect: 'give' }]) {
    assert.equal(readUtterance(turn, JSON.stringify({ ...answer, ...change })).corrected, true)
  }
  assert.equal(readUtterance(turn, 'plain text').corrected, true)
})

test('неверный владелец приводит к местной реплике, сделка не совершается', async t => {
  const send = await proxy(t, async () => Response.json({
    choices: [{ message: { content: JSON.stringify({ kind: 'fact', factId: 'pass', owner: 'player', text: 'Верно, карта уже у тебя.' }) } }], usage: { cost: .005 },
  }))
  const response = await (await send({ ...sample, who: 'jost', question: 'Я уже взял карту?' })).json()
  assert.equal(response.corrected, true)
  assert.equal(response.cost, .005)
  assert.match(response.text, /Карта пока у меня/)
})
