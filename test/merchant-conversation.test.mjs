import assert from 'node:assert/strict'
import test from 'node:test'
import { compileClientModules } from './kit/client-ts.mjs'

const { modules: [trade, maps, board] } = await compileClientModules([
  'src/merchant-conversation.ts', 'src/tactical-map-client.ts', 'src/tactical-ui.ts',
])

function market() {
  const hero = { id: 'hero', hp: 10, x: 1, y: 1 }
  const npc = { id: 'marta', alive: true, location_id: 'market', x: 2, y: 1 }
  const cells = Array.from({ length: 18 }, (_, i) => ({ x: i % 6, y: Math.floor(i / 6), type: 'floor', revealed: true }))
  const state = {
    sessionCode: 'SHOP', scene: { location_id: 'market', cells }, players: [hero], scene_npcs: [npc],
    merchants: [{ id: npc.id, location_id: 'market', available: true }],
  }
  return { state, hero, npc, map: maps.sceneTacticalMap(state.scene) }
}

test('E выбирает видимого соседа без торговой витрины, учитывает туман, дверь и размер фишки', () => {
  const { state, hero, npc, map } = market()
  const next = { ...npc, id: 'guest', y: 2 }
  assert.equal(trade.nearbyInterlocutor(map, hero, [next, npc]), npc)
  assert.equal(trade.nearbyInterlocutor(map, hero, [next, npc], { npcs: [{ id: npc.id, available: false }] }), next)
  assert.equal(trade.nearbyInterlocutor(map, hero, [{ ...npc, alive: false }, { ...npc, x: 4 }]), null)
  const large = { ...npc, footprint: { version: 1, size: 2 } }
  assert.equal(trade.nearbyInterlocutor(map, { ...hero, x: 4 }, [large]), large)
  map.edges['1,1,e'] = { kind: 'door', doorId: 'oak' }
  map.doors.push({ id: 'oak', state: 'closed' })
  assert.equal(trade.nearbyInterlocutor(map, hero, [next, npc]), null)
  state.scene.cells.find((cell) => cell.x === 2 && cell.y === 1).revealed = false
  assert.equal(trade.nearbyInterlocutor(maps.sceneTacticalMap(state.scene), hero, [npc]), null)
})

test('последний ответ остаётся у своего героя, в осмотре видны также старые записи без источника', () => {
  const first = { id: 'a', npc_id: 'guard', hero_id: 'me', npc_reply: 'Стой!' }
  const mine = { ...first, id: 'b', npc_reply: 'Не пущу.', reply_source: 'fallback' }
  const party = { ...mine, id: 'c', hero_id: 'ally', npc_reply: 'Проходи.' }
  const social = { conversations: [first, mine, party, { ...mine, npc_id: 'innkeeper' }] }
  assert.deepEqual(trade.npcConversationHistory(social, 'guard', 'me'), { lastReply: mine, previousConversations: [party, first] })
  assert.deepEqual(trade.npcConversationHistory(social, 'guard').previousConversations, [party, mine, first])
  assert.equal(trade.npcConversationHistory(social, 'guard', 'stranger').lastReply, undefined)
  assert.deepEqual(trade.npcConversationHistory(undefined, 'guard', 'me').previousConversations, [])
})

test('сквозь запертую дверь или угол стены торговать нельзя, через открытую дверь можно', () => {
  const { map, hero, npc } = market()
  map.edges['1,1,e'] = { kind: 'door', doorId: 'oak' }
  const door = { id: 'oak', state: 'locked' }
  map.doors.push(door)
  for (const state of ['locked', 'closed', 'open', 'broken']) {
    door.state = state
    assert.equal(trade.withinTradeReach(map, hero, npc), ['open', 'broken'].includes(state))
  }
  map.edges['1,1,e'] = { kind: 'wall', blocksMove: true }
  assert.equal(trade.withinTradeReach(map, hero, npc), false)
  assert.equal(trade.withinTradeReach(map, hero, npc, { x: 1, y: 2 }), false)
  assert.equal(trade.withinTradeReach(map, hero, npc, { x: 3, y: 2 }), true)
})

test('подход учитывает доступность, стоимость маршрута, чужие фишки и закрытый проход', () => {
  const { state, hero, npc, map } = market()
  npc.x = 5
  state.players.push({ id: 'ally', hp: 10, x: 4, y: 1 })
  const paths = board.buildMovementPaths(state, hero, 5, map)
  assert.equal(trade.merchantApproach(map, hero, npc, paths, new Set()), null)
  assert.equal(trade.merchantVisit(state, hero, npc.id), null)
  const approach = trade.merchantApproach(map, hero, npc, paths, new Set(paths.keys()))
  assert.equal(approach.x, 4)
  assert.notEqual(approach.y, 1)
  assert.equal(approach.costFeet, 20)
  for (let y = 0; y < 3; y++) map.edges[`4,${y},e`] = { kind: 'wall', blocksMove: true }
  const blocked = board.buildMovementPaths(state, hero, 5, map)
  assert.equal(trade.merchantApproach(map, hero, npc, blocked, new Set(blocked.keys())), null)
})

test('сессия привязана к позициям обоих участников, сцене, герою и доступной витрине', () => {
  const { state, hero, npc } = market()
  const visit = trade.merchantVisit(state, hero, npc.id)
  assert.equal(visit.merchant, state.merchants[0])
  assert.notEqual(trade.merchantVisit(state, { ...hero, y: 2 }, npc.id).context, visit.context)
  assert.notEqual(trade.merchantVisit(state, { ...hero, id: 'ally' }, npc.id).context, visit.context)
  npc.y = 2
  assert.notEqual(trade.merchantVisit(state, hero, npc.id).context, visit.context)
  assert.equal(trade.merchantVisit(state, { ...hero, hp: 0 }, npc.id), null)
  assert.equal(trade.merchantVisit({ ...state, pendingCheck: {} }, hero, npc.id), null)
  state.scene.cells.find((cell) => cell.x === 2 && cell.y === 2).revealed = false
  assert.equal(trade.merchantVisit(state, hero, npc.id), null)
})

test('прощание с Ладой остаётся в истории, Глеб видит приветствие и только свой текущий ответ', () => {
  const task = { id:'1', npc_id:'astohan-ares', hero_id:'gleb', npc_reply:'Вот карта.' }
  const depart = { ...task, id:'2', hero_id:'lada', npc_reply:'Счастливого пути. Берегите карту.' }
  const next = { ...task, id:'3', npc_reply:'Путь открыт.' }
  const view = (entries, pending) => {
    const { previousConversations } = trade.npcConversationHistory({ conversations:entries }, task.npc_id)
    return trade.npcTranscript(previousConversations, 'gleb', pending)
  }
  assert.equal(view([depart]).lastLine, undefined)
  assert.equal(view([task,depart]).lastLine, task)
  assert.deepEqual(view([task,depart]).visibleTranscript, [task,depart])
  // SSE уже принёс ответ, но бросок ещё не показан.
  assert.equal(view([task,depart,next], {after:'2'}).lastLine, task)
  assert.deepEqual(view([task,depart,next], {after:'2'}).visibleTranscript, [task,depart])
  assert.equal(view([next], {}).lastLine, undefined)
  assert.equal(view([task,depart,next]).lastLine, next)
})
