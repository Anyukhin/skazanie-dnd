import assert from 'node:assert/strict'
import test from 'node:test'
import { compileClientModules } from './kit/client-ts.mjs'

const { modules: [client] } = await compileClientModules(['src/field-bestiary.ts'])
const reader = { accountId: 'player', campaignId: 'A/B', actorId: 'hero#2', version: 3 }
const wolf = { id: 'wolf', name: 'Волк', encountered: true, victories: 1, observations: ['Охотится стаей.'], note: 'Черновик' }
const common = { id: 'owl', name: 'Сова', encountered: false }
const book = { version: 1, actorId: reader.actorId, owned: true, library: { accessible: true }, entries: [common, wolf] }

test('Осмотр выбирает только личные результаты по этой цели и спрашивает страницу у сервера', async t => {
  const hit = { actor_id: reader.actorId, target_id: 'enemy&1', damage_type: 'cold', response: 'resistant' }
  const combat = {
    observed_defenses: [hit, { ...hit, response: 'vulnerable', actor_id: 'ally' }, { ...hit, response: 'vulnerable', target_id: 'other' }],
    observed_immunities: [{ ...hit, actor_id: 'ally' }],
  }
  const facts = actor => client.personalDefenses(combat, actor, hit.target_id).map(([, list]) => list.length)
  assert.deepEqual(facts(reader.actorId), [1, 0, 0])
  assert.deepEqual(facts('ally'), [0, 1, 1])
  t.mock.method(globalThis, 'fetch', async url => {
    assert.equal(url, '/api/campaigns/A%2FB/bestiary?actorId=hero%232&inspect=enemy%261')
    return Response.json({ ...book, inspectedPage: wolf.id })
  })
  assert.equal((await client.readBestiary(reader, new AbortController().signal, hit.target_id)).inspectedPage, wolf.id)
})

test('Полевой бестиарий показывает только личные встречи. Библиотека добавляет открытые статьи', () => {
  assert.deepEqual(client.visiblePages(book, false, ''), [wolf])
  assert.deepEqual(client.visiblePages(book, true, ' СОВ '), [common])
  assert.deepEqual(client.visiblePages({ ...book, library: null }, true, ''), [wolf])
  assert.deepEqual(client.visiblePages({ ...book, owned: false }, false, ''), [])
  assert.deepEqual(client.visiblePages({ ...book, owned: false, library: { accessible: false } }, true, ''), [])
})

test('в личной книге остаются выписка и рассказ без побед, чужие и непрочитанные страницы скрыты', () => {
  const studied = { ...common, id: 'bear', name: 'Медведь', sources: ['Архив Сломанного Клыка'], victories: 0 }
  const told = { ...common, id: 'dragon', name: 'Дракон', sources: ['Рассказ короля Ареса'], victories: 0 }
  const pages = { ...book, entries: [common, studied, told] }
  assert.deepEqual(client.visiblePages(pages, false, ''), [studied, told])
  assert.deepEqual(client.visiblePages({ ...pages, library: null }, false, 'ДРАКОН'), [told])
  assert.deepEqual(client.visiblePages({ ...pages, owned: false }, false, ''), [])
})

test('Подход к хранителю не ведёт через всю залу и обходит перекрытую линию обзора', () => {
  const hero = { x: 9, y: 9 }
  const npc = { x: 13, y: 10 }
  const cost = p => p.y === 9 ? (p.x - 9) * 5 : undefined
  assert.deepEqual(client.readingApproach(hero, npc, cost, () => true), { x: 10, y: 9, costFeet: 5 })
  assert.deepEqual(client.readingApproach(hero, npc, cost, p => p.x > 10), { x: 11, y: 9, costFeet: 10 })
  assert.equal(client.readingApproach(hero, npc, cost, () => false), undefined)
})

test('Услугу предлагает хранитель в своём городе', () => {
  const archivist = { id: 'astohan-oren', name: 'Орен Фаль' }
  assert.equal(client.isLibrarian('astohan-stormberg', archivist), true)
  assert.equal(client.isLibrarian('astohan-stormberg', { ...archivist, id: 'other' }), false)
  assert.equal(client.isLibrarian('star-nur-kesh', archivist), false)
  assert.equal(client.isLibrarian('star-nur-kesh', { id: 'local', name: 'Саида аль-Нур' }), true)
})

test('Устаревший ответ за другого героя и отказ в доступе не открывают записи', async t => {
  const signal = new AbortController().signal
  let response = Response.json({ ...book, actorId: 'hero#1' })
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(url, '/api/campaigns/A%2FB/bestiary?actorId=hero%232')
    assert.equal(init.cache, 'no-store')
    return response
  })
  await assert.rejects(client.readBestiary(reader, signal))
  response = Response.json(book, { status: 403 })
  await assert.rejects(client.readBestiary(reader, signal))
  response = Response.json(book)
  assert.deepEqual(await client.readBestiary(reader, signal), book)
})

test('Повтор покупки после обрыва использует тот же ключ. Изменение и стирание заметки — отдельные запросы', async t => {
  const writes = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(url, '/api/campaigns/A%2FB/bestiary')
    assert.equal(init.method, 'POST')
    writes.push({ key: init.headers.get('X-Idempotency-Key'), body: JSON.parse(init.body) })
    if (writes.length === 1) throw new TypeError('Обрыв соединения')
    return Response.json({ ok: true })
  })
  const write = client.bookWriter(reader)
  await assert.rejects(write({ action: 'buy' }))
  await write({ action: 'buy' })
  await write({ action: 'note', entryId: wolf.id, note: wolf.note })
  await write({ action: 'note', entryId: wolf.id, note: '' })
  assert.ok(writes.every(request => request.key))
  assert.deepEqual(writes[0], writes[1])
  assert.equal(new Set(writes.map(request => request.key)).size, 3)
  assert.deepEqual(writes[3].body, { actorId: reader.actorId, action: 'note', entryId: 'wolf', note: '' })
})

test('Отбор по источникам, встречам и заметкам не расширяет доступ к книге', () => {
  const story = { ...common, sources: ['Рассказ Ареса'] }
  const pages = { ...book, entries: [wolf, story, { id: 'bear', name: 'Медведь' }] }
  assert.deepEqual(client.visiblePages(pages, false, '', 'sources'), [story])
  assert.deepEqual(client.visiblePages(pages, true, '', 'met'), [wolf])
  assert.deepEqual(client.visiblePages(pages, false, 'вол', 'notes'), [wolf])
  assert.deepEqual(client.visiblePages(pages, true, 'сова', 'notes'), [])
  assert.deepEqual(client.visiblePages({ ...pages, owned: false }, true, '', 'notes'), [])
  assert.deepEqual(client.visiblePages({ ...pages, library: { accessible: false } }, true, '', 'all'), [wolf, story])
})
