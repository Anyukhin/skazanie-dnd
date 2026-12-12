import assert from 'node:assert/strict'
import test from 'node:test'
import { compileClientModules } from './kit/client-ts.mjs'

const { modules: [client] } = await compileClientModules(['src/ai-client.ts'])
const classic = 'dnd_5e_2014'
const modern = 'srd_5_2_1'
const policy = {
  id: 'phb-2014-core-v1',
  spell_ids: ['light'],
  class_spell_ids: { wizard: ['light'], fighter: [] },
  subclass_ids: ['champion'],
  feature_ids: ['defense'],
  class_action_ids: ['action-surge'],
}
const phb = { feats: [{ id: 'alert' }] }

test('обычный каталог запрашивается без параметра, базовый PHB только с меткой комнаты', async (t) => {
  const requests = []
  t.mock.method(globalThis, 'fetch', async (url) => {
    requests.push(url)
    return Response.json({
      ruleset_id: url.includes(modern) ? modern : classic,
      ...(url.includes('?') ? { catalog_policy: policy, phb } : {}),
    })
  })
  assert.equal((await client.getCharacterCreationCatalog(modern)).ruleset_id, modern)
  assert.equal((await client.getCharacterCreationCatalog(classic)).catalog_policy, undefined)
  assert.deepEqual((await client.getCharacterCreationCatalog(classic, policy.id)).catalog_policy, policy)
  assert.deepEqual(requests, [
    '/api/rulesets/srd_5_2_1/character-creation',
    '/api/rulesets/dnd_5e_2014/character-creation',
    '/api/rulesets/dnd_5e_2014/character-creation?catalog_policy_id=phb-2014-core-v1',
  ])
})

test('неизвестный набор книг и PHB для чужой редакции отклоняются до отправки', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({ ruleset_id: classic }))
  await assert.rejects(client.getCharacterCreationCatalog(classic, 'unknown'), /набор книг/iu)
  await assert.rejects(client.getCharacterCreationCatalog(modern, policy.id), /набор книг/iu)
  assert.equal(fetch.mock.callCount(), 0)
})

test('не подставляем другой каталог, если сервер прислал не ту редакцию или неполный набор книг', async (t) => {
  let reply
  t.mock.method(globalThis, 'fetch', async () => Response.json(reply))
  for (const body of [
    { ruleset_id: modern, catalog_policy: policy },
    { ruleset_id: classic },
    { ruleset_id: classic, catalog_policy: { ...policy, id: 'old' } },
    { ruleset_id: classic, catalog_policy: { ...policy, class_spell_ids: { wizard: 'light' } } },
    { ruleset_id: classic, catalog_policy: { ...policy, class_action_ids: undefined } },
    { ruleset_id: classic, catalog_policy: { ...policy, spell_ids: [null] } },
    { ruleset_id: classic, catalog_policy: { ...policy, feature_ids: [] } },
    { ruleset_id: classic, catalog_policy: { ...policy, class_spell_ids: {} } },
    { ruleset_id: classic, catalog_policy: { ...policy, class_spell_ids: { wizard: [] } } },
    { ruleset_id: classic, catalog_policy: policy, phb: undefined },
    { ruleset_id: classic, catalog_policy: policy, phb: { feats: [] } },
  ]) {
    reply = { phb, ...body }
    await assert.rejects(client.getCharacterCreationCatalog(classic, policy.id), /каталог|набор книг/iu)
  }
  reply = { ruleset_id: classic, catalog_policy: policy }
  await assert.rejects(client.getCharacterCreationCatalog(classic), /набор книг/iu)
})

test('смена источника прерывает незавершённый запрос и разрешает получить другой справочник', async (t) => {
  let cancelled = false
  t.mock.method(globalThis, 'fetch', (url, init) => {
    if (!url.includes('?')) return Promise.resolve(Response.json({ ruleset_id: classic }))
    return new Promise((_, reject) => {
      init.signal.addEventListener('abort', () => { cancelled = true; reject(init.signal.reason) }, { once: true })
    })
  })
  const controller = new AbortController()
  const pending = client.getCharacterCreationCatalog(classic, policy.id, controller.signal)
  controller.abort()
  await assert.rejects(pending, { name: 'AbortError' })
  assert.equal(cancelled, true)
  assert.equal((await client.getCharacterCreationCatalog(classic)).catalog_policy, undefined)
})
