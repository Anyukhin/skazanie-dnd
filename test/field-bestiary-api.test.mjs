// Полевой бестиарий через обычную комнату, журнал и личный HTTP-маршрут.
import assert from 'node:assert/strict'
import test from 'node:test'
import { addPlayer, createCampaign, expectStatus, sendCommand, setupAdmin, startTestServer } from './kit/http.mjs'
import { buildCombatLabState, createCampaignState, normalizeCampaignState, readMap } from './kit/fixtures.mjs'
import { readJournal } from './kit/journal.mjs'
import { runnerTimeout } from './shared-runner-timeout.mjs'

const code = 'FIELD-BESTIARY'
const path = `/api/campaigns/${code}/bestiary`
const first = 'scribe'
const second = 'witness'
const secret = 'ЛИЧНАЯ-ЗАПИСЬ-ТОЛЬКО-ГЕРОЮ'
const read = (client, id, status = 200) => client.get(path + '?actorId=' + id).then(r => expectStatus(r, status))
const write = (client, key, actorId, action = 'buy', data = {}) =>
  client.post(path, { actorId, action, ...data }, { idempotencyKey: key })
const room = async client => expectStatus(await client.get('/api/rooms/' + code)).state
const noLeak = value => assert.doesNotMatch(JSON.stringify(value), /ЛИЧНАЯ-ЗАПИСЬ|field_bestiaries|note_ref|FieldBestiaryNoteWritten|FieldBestiaryPageRead/u)
const coin = p => p.currency.gold * 100 + p.currency.silver * 10 + p.currency.copper + p.currency.platinum * 1000

async function stormberg() {
  const lab = await buildCombatLabState({
    mapId: 'open-courtyard', party: [{ source: 'class', classId: 'fighter', level: 3, x: 1, y: 1 }],
    enemies: [{ monsterId: 'dnd_5e_2014:monster:wolf', x: 2, y: 1 }],
  })
  const players = [first, second].map((id, i) => ({
    id, name: id, character: id, characterClass: 'fighter', level: 3, hp: 60, maxHp: 60, armor: 18,
    abilities: { str: 18, dex: 14, con: 14, int: 10, wis: 10, cha: 10 }, currency: { gold: i ? 4 : 9 },
    inventory: [{ id: 'sword-' + id, name: 'Меч', type: 'weapon', quantity: 1, equipped: true,
      combat: { kind: 'melee', ability: 'str', damage: '1d8', damageType: 'slashing', normalRange: 5 } }],
  }))
  const state = await createCampaignState({
    code, worldTemplateId: 'astohan-plains', campaignMode: 'adventure', rulesetId: 'dnd_5e_2014', players,
  })
  const positions = { [first]: { x: 9, y: 9 }, [second]: { x: 11, y: 10 }, wolf: { x: 10, y: 8 } }
  state.players.forEach(p => Object.assign(p, positions[p.id]))
  state.enemies = [{ ...lab.enemies[0], ...positions.wolf, id: 'wolf', hp: 1, maxHp: 1, armor: 8 }]
  state.mechanics.positions = positions
  state.activePlayerId = first
  return { ...await normalizeCampaignState(state), locationMaps: undefined, messages: [], battleLog: [] }
}

test('библиотека, покупка, личная встреча и заметка переживают повтор, SSE и полный replay', { timeout: runnerTimeout(100_000) }, async t => {
  const server = await startTestServer(t, { storagePrefix: 'skazanie-field-bestiary-', dice: { rules: [
    { actor: '^wolf$', sides: 20, value: 19 }, { actor: '^scribe$', sides: 20, value: 15 },
    { sides: 20, value: 6 }, { value: 3 },
  ] } })
  const { client: gm } = await setupAdmin(server)
  await createCampaign(gm, { code, state: await stormberg() })
  const { client: owner } = await addPlayer(server, gm, code, { heroIds: [first] })
  const { client: other } = await addPlayer(server, gm, code, { heroIds: [second] })
  const send = async (key, command_type, data) => expectStatus(await sendCommand(owner, code, key, { actor_id: first, command_type, ...data }))
  expectStatus(await owner.get(path + '?actorId=' + first, { cookie: null }), 401)
  await read(other, first, 403)
  await read(gm, first, 403)
  expectStatus(await write(other, 'forged', first), 403)
  expectStatus(await write(owner, 'forged-price', first, 'buy', { priceCp: 0 }), 400)
  expectStatus(await owner.post(path, { actorId: first, action: 'buy' }), 400)
  const far = await read(owner, first)
  assert.equal(far.library.accessible, false)
  assert.deepEqual(far.entries, [])
  assert.equal(expectStatus(await write(owner, 'far', first), 400).code, 'LIBRARY_OUT_OF_REACH')
  assert.equal(expectStatus(await write(other, 'short', second), 400).code, 'INSUFFICIENT_FUNDS')
  await send('approach', 'MoveActor', { to: { x: 10, y: 9 } })
  const shelf = await read(owner, first)
  assert.equal(shelf.library.accessible, true)
  assert.equal(shelf.library.priceCp, 500)
  assert.equal(shelf.library.canBuy, true)
  assert.equal(shelf.owned, false)
  assert.ok(shelf.entries.some(e => e.id === 'wolf' && !e.encountered && e.habits))
  assert.doesNotMatch(JSON.stringify(shelf), /stat_block|[Hh][Pp]|armor|save_dc|source_url|gm_only|Саргат|clue|location_id|action_id/u)
  const before = (await room(owner)).players.find(p => p.id === first)
  const purchases = await Promise.all([write(owner, 'buy-1', first), write(owner, 'buy-2', first)])
  assert.deepEqual(purchases.map(r => r.status).sort(), [200, 409])
  const key = purchases[0].status === 200 ? 'buy-1' : 'buy-2'
  assert.deepEqual(expectStatus(await write(owner, key, first)), { ok: true })
  assert.equal(expectStatus(await write(owner, key, first, 'note', { entryId: 'wolf', note: 'подмена' }), 409).code, 'IDEMPOTENCY_CONFLICT')
  const after = (await room(owner)).players.find(p => p.id === first)
  assert.equal(coin(before) - coin(after), 500)
  assert.equal(after.inventory.filter(i => i.id === 'field-bestiary').length, 1)
  assert.equal((await read(owner, first)).owned, true)
  assert.equal((await read(other, second)).owned, false)
  assert.equal(coin((await room(other)).players.find(p => p.id === second)), 400)
  expectStatus(await write(owner, 'unseen', first, 'note', { entryId: 'wolf', note: secret }), 403)
  expectStatus(await sendCommand(owner, code, 'give', { command_type: 'TransferItem', actor_id: first, item_id: 'field-bestiary', recipient_id: second, quantity: 1 }), 400)
  const start = await send('battle', 'StartCombat')
  noLeak(start)
  const seen = await read(owner, first)
  assert.equal(seen.library.accessible, false)
  assert.deepEqual(seen.entries.map(e => e.id), ['wolf'])
  assert.equal(seen.entries[0].victories, 0)
  assert.ok(seen.entries[0].observations.some(text => text.includes('укус')))
  const inspect = (client, id, status = 200) => client.get(path + '?actorId=' + id + '&inspect=wolf').then(r => expectStatus(r, status))
  assert.equal((await inspect(owner, first)).inspectedPage, 'wolf')
  assert.equal((await inspect(other, second)).inspectedPage, undefined)
  noLeak(await inspect(other, first, 403))
  assert.doesNotMatch(JSON.stringify(await inspect(owner, first)), /stat_block|[Hh][Pp]|armor|save_dc|source_url|gm_only|action_id/u)
  assert.deepEqual((await read(other, second)).entries, [])
  const hit = () => send('strike', 'MakeAttack', { target_id: 'wolf', item_id: 'sword-' + first })
  noLeak(await hit())
  noLeak(await hit())
  assert.equal((await read(owner, first)).entries.find(e => e.id === 'wolf').victories, 1)
  const controller = new AbortController()
  t.after(() => controller.abort())
  const stream = await other.fetch(`/api/campaigns/${code}/stream`, { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(runnerTimeout(20_000))]) })
  assert.equal(stream.status, 200)
  const reader = stream.body.pipeThrough(new TextDecoderStream()).getReader()
  const note = (text = secret) => write(owner, 'saved', first, 'note', { entryId: 'wolf', note: text })
  expectStatus(await note())
  expectStatus(await note())
  expectStatus(await note('подмена'), 409)
  expectStatus(await write(other, 'overwrite', first, 'note', { entryId: 'wolf', note: 'подмена' }), 403)
  expectStatus(await write(owner, 'long', first, 'note', { entryId: 'wolf', note: 'я'.repeat(241) }), 400)
  const version = (await room(owner)).state_version
  let buffer = ''
  while (!buffer.includes('"state_version":' + version)) {
    const { done, value } = await reader.read()
    assert.equal(done, false)
    buffer += value
  }
  noLeak(buffer)
  controller.abort()
  noLeak(await room(gm))
  noLeak(await room(other))
  noLeak(await read(other, second))
  noLeak(expectStatus(await other.get(`/api/campaigns/${code}/recap`)))
  noLeak(await read(other, first, 403))
  noLeak(await read(gm, first, 403))
  const cached = await owner.get(path + '?actorId=' + first)
  assert.match(cached.headers.get('cache-control'), /no-store/u)
  const roll = await other.post(`/api/campaigns/${code}/party-decisions/vote/roll`, { actor_id: second, idempotency_key: 'saved' })
  assert.equal(roll.status, 409, 'Общий бросок не должен возвращать чужой коммит')
  assert.equal(roll.body.code, 'IDEMPOTENCY_CONFLICT')
  noLeak(roll.body)
  for (const [client, id] of [[gm, first], [other, second]]) {
    const reused = await sendCommand(client, code, 'saved', { actor_id: id, command_type: 'EndTurn' })
    noLeak(reused.body)
    assert.equal(reused.status, 409)
  }
  assert.equal((await read(owner, first)).entries.find(e => e.id === 'wolf').note, secret)
  await server.restart()
  expectStatus(await write(owner, key, first))
  const restored = await read(owner, first)
  const wolf = restored.entries.find(e => e.id === 'wolf')
  assert.equal(wolf.note, secret)
  assert.equal(wolf.victories, 1)
  const replay = await readJournal(server, code, { useSnapshots: false })
  assert.equal(replay.events.filter(e => e.event_type === 'FieldBestiaryPurchased').length, 1)
  assert.equal(replay.events.filter(e => e.event_type === 'FieldBestiaryNoteWritten').length, 1)
  assert.equal(replay.state.mechanics.field_bestiaries[first].entries.wolf.victories, 1)
  assert.ok(!JSON.stringify(replay.state).includes(secret))
  expectStatus(await write(owner, 'erase', first, 'note', { entryId: 'wolf', note: '' }))
  assert.equal((await read(owner, first)).entries.find(e => e.id === 'wolf').note, '')
})

test('выписка и рассказ Ареса остаются в личной книге без боя, побед и закрытых сведений', { timeout: runnerTimeout(90_000) }, async t => {
  const server = await startTestServer(t, { storagePrefix: 'skazanie-book-research-' })
  const { client: gm } = await setupAdmin(server)
  const state = await stormberg()
  state.enemies = []
  state.players[1].currency.gold = 9
  await createCampaign(gm, { code, state })
  const { client: a } = await addPlayer(server, gm, code, { heroIds: [first] })
  const { client: b } = await addPlayer(server, gm, code, { heroIds: [second] })
  const copy = (key = 'page', entryId = 'wolf') => write(a, key, first, 'read', { entryId })
  const move = (key, x, y) => sendCommand(a, code, key, { actor_id: first, command_type: 'MoveActor', to: { x, y } })
  expectStatus(await move('desk', 10, 9))
  expectStatus(await copy('without-book'), 403)
  expectStatus(await write(a, 'purchase-a', first))
  expectStatus(await write(b, 'purchase-b', second))
  expectStatus(await write(b, 'foreign', first, 'read', { entryId: 'wolf' }), 403)
  expectStatus(await copy('not-on-shelf', 'young-red-dragon'), 400)
  expectStatus(await write(a, 'forged', first, 'read', { entryId: 'wolf', source: 'Помню чудовище' }), 400)
  expectStatus(await copy())
  expectStatus(await copy())
  expectStatus(await copy('page', 'giant-rat'), 409)
  const learned = (book, id) => book.entries.find(entry => entry.id === id)
  const wolf = learned(await read(a, first), 'wolf')
  assert.deepEqual(wolf.sources, ['Архив Сломанного Клыка'])
  assert.equal(wolf.canRead, false)
  assert.deepEqual(learned(await read(b, second), 'wolf').sources, [])
  expectStatus(await write(a, 'page-note', first, 'note', { entryId: 'wolf', note: secret }))
  expectStatus(await move('king', 12, 5))
  const command = { command_type: 'ChooseDialogueOption', actor_id: first, npc_id: 'astohan-ares', option_id: 'sargat' }
  const say = async () => expectStatus(await sendCommand(a, code, 'king-sargat', command))
  const result = await say()
  noLeak(result)
  assert.equal((await say()).idempotent_replay, true)
  const book = await read(a, first)
  const dragon = learned(book, 'young-red-dragon')
  assert.deepEqual(dragon?.sources, ['Рассказ короля Ареса'])
  assert.equal(learned(await read(b, second), 'young-red-dragon'), undefined)
  for (const article of [wolf, dragon]) {
    assert.equal(article.encountered, false)
    assert.equal(article.victories, 0)
    assert.deepEqual(article.observations, [])
    assert.doesNotMatch(JSON.stringify(article), /stat_block|[Hh][Pp]|armor|save_dc|source_url|gm_only|Саргат|clue|location_id|action_id/u)
  }
  noLeak(await room(b))
  noLeak(await read(b, second))
  await server.restart()
  assert.deepEqual((await read(a, first)).entries, book.entries)
  expectStatus(await copy())
  const replay = await readJournal(server, code, { useSnapshots: false })
  assert.equal(replay.events.filter(e => e.event_type === 'FieldBestiaryPageRead').length, 1)
  assert.deepEqual(replay.state.mechanics.field_bestiaries[first].entries['young-red-dragon'].sources, dragon.sources)
  assert.deepEqual(replay.state.mechanics.field_bestiaries[second].entries, {})
})

test('книги можно читать в самом архиве и у представителей других городов', { timeout: runnerTimeout(90_000) }, async t => {
  const server = await startTestServer(t, { storagePrefix: 'skazanie-libraries-' })
  const { client: gm } = await setupAdmin(server)
  for (const [worldTemplateId, contact] of [
    ['astohan-plains', ''], ['league-nine-tides', 'Освальд Кранц'],
    ['unfading-star-belt', 'Саида аль-Нур'], ['ashen-garden-bowl', 'Ирия Трижды-Певшая'],
  ]) {
    const code = 'LIB-' + worldTemplateId.split('-')[0].toUpperCase()
    const state = await createCampaignState({
      code, worldTemplateId, campaignMode: 'adventure', rulesetId: 'dnd_5e_2014',
      players: [{ id: first, name: 'Читатель', character: 'Читатель', characterClass: 'fighter', level: 3, hp: 30, maxHp: 30,
        abilities: { str: 14, dex: 12, con: 14, int: 10, wis: 10, cha: 10 }, currency: { gold: 5 }, inventory: [] }],
    })
    const map = await readMap(state.scene.map)
    const npc = state.social.npcs.find(n => n.name === contact)
    const desk = state.npc_world.placements.find(p => p.npc_id === npc?.id)
    const distance = c => Math.abs(c.x - desk.x) + Math.abs(c.y - desk.y)
    const cell = contact
      ? map.cells.filter(c => c.passable && c.revealed && distance(c) <= 3
        && !state.npc_world.placements.some(p => p.x === c.x && p.y === c.y)).sort((a, b) => distance(a) - distance(b))[0]
      : map.cells.find(c => c.passable && c.zone === 'archive')
    assert.ok(cell, worldTemplateId)
    const at = { x: cell.x, y: cell.y }
    Object.assign(state.players[0], at)
    state.mechanics.positions = { [first]: at }
    if (!contact) {
      // Сохранённая игра после исследования восточного читального зала.
      const layer = Buffer.from(state.scene.map.layers.revealed, 'base64')
      const index = cell.y * map.width + cell.x
      layer[index >> 3] |= 1 << (index & 7)
      state.scene.map.layers.revealed = layer.toString('base64')
      state.scene.cells.find(c => c.x === cell.x && c.y === cell.y).revealed = true
    }
    await createCampaign(gm, { code, state: { ...state, locationMaps: undefined } })
    const { client } = await addPlayer(server, gm, code, { heroIds: [first] })
    const endpoint = `/api/campaigns/${code}/bestiary`
    const book = expectStatus(await client.get(endpoint + '?actorId=' + first))
    assert.ok(book.library?.accessible, worldTemplateId + JSON.stringify(book.library))
    assert.equal(book.library.canBuy, Boolean(contact), worldTemplateId)
    assert.ok(book.entries.length > 0)
    if (!contact) {
      expectStatus(await client.post(endpoint, { actorId: first, action: 'buy' }, { idempotencyKey: 'remote' }), 400)
    }
  }
})
