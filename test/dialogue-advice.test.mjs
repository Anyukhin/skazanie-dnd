import assert from 'node:assert/strict'
import test from 'node:test'
import { compileClientModules } from './kit/client-ts.mjs'

const { modules: [{ coordinate, sharedAnswers, streetAnswers }] } = await compileClientModules(['src/dialogue-advice.ts'])
const request = {
  id: 'a', actor_id: 'p1', helper_id: 'p2', npc_id: 'astohan-ares',
  expires_in_ms: 500, option_ids: ['road', 'absent'], option_id: null,
}

test('В совет попадают только общие ответы со своим текстом, без заметок о прошлых вопросах', () => {
  const local = [
    { id: 'road', label: 'Дорога', asked: true, check: { dc: 15 } },
    { id: 'private', label: 'Моя тайна' },
    { id: 'depart', label: 'Отправиться' },
  ]
  assert.deepEqual(sharedAnswers(request, local), [{ id: 'road', label: 'Дорога' }])
  assert.deepEqual(sharedAnswers(request, streetAnswers), [])
  assert.deepEqual(sharedAnswers({ ...request, option_ids: ['world-intro', 'world-thanks', 'rumors'] }, streetAnswers)
    .map(o => o.label), ['Как вас зовут?', 'Спасибо за помощь.'])
})

test('Опрос скрывает чужие и истёкшие просьбы, отзыв не отправляет игровую команду', async t => {
  const calls = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    calls.push([url, init.method, JSON.parse(init.body)])
    return Response.json({ requests: [request, { ...request, helper_id: 'p3' }, { ...request, expires_in_ms: 0 }] })
  })
  assert.deepEqual(await coordinate('a/b', 'p2', { action: 'dialogue' }), [request])
  await coordinate('a/b', 'p2', { action: 'suggest', id: 'a', option_id: null })
  assert.deepEqual(calls[0], ['/api/campaigns/a%2Fb/presence/coordination', 'PUT', { actor_id: 'p2', action: 'dialogue' }])
  const [url, method, { request_id, ...command }] = calls[1]
  assert.equal(method, 'PUT')
  assert.equal(url, calls[0][0])
  assert.ok(request_id)
  assert.deepEqual(command, { actor_id: 'p2', action: 'suggest', id: 'a', option_id: null })
})

test('При отказе сервера совет не подтверждается', async t => {
  t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 403 }))
  await assert.rejects(coordinate('a', 'p2', { action: 'suggest', id: 'a', option_id: 'private' }), /недоступен/)
})
