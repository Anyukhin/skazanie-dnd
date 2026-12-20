import assert from 'node:assert/strict'
import test from 'node:test'
import { compileClientModules } from './kit/client-ts.mjs'

const { modules: [{ confirmInitialMode }] } = await compileClientModules(['src/campaign-start.ts'])

test('режим «Сюжет» уже задан при создании мира и не пишет лишнее изменение', async () => {
  let requests = 0
  assert.equal(await confirmInitialMode('A', 'story', async () => { requests++ }), true)
  assert.equal(requests, 0)
})

test('ошибка, неподтверждённый режим и потеря связи не считаются успехом', async () => {
  for (const request of [
    async () => new Response(null, {status: 403}),
    async () => Response.json({ settings: { improvMode: 'story' } }),
    async () => Response.json({}),
    async () => new Response('not json'),
    async () => { throw new Error('offline') },
  ]) assert.equal(await confirmInitialMode('A', 'chaos', request), false)
})

test('повтор после отказа меняет только режим уже созданной кампании', async () => {
  const calls = []
  async function request(url, init) {
    calls.push([url, init.method, JSON.parse(init.body)])
    return Response.json({ settings: { improvMode: 'chaos' } }, { status: calls.length === 1 ? 409 : 200 })
  }
  assert.equal(await confirmInitialMode('A-1', 'chaos', request), false)
  assert.equal(await confirmInitialMode('A-1', 'chaos', request), true)
  assert.deepEqual(calls, Array(2).fill(['/api/campaigns/A-1/settings', 'PATCH', { improvMode: 'chaos' }]))
})
