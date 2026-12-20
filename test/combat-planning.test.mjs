import assert from 'node:assert/strict'
import test from 'node:test'
import { compileClientModules } from './kit/client-ts.mjs'

const { modules: [planning, { finishThrow }] } = await compileClientModules(['src/combat-planning.ts', 'src/ThrowPicker.tsx'])
const { buildThreatPreview } = planning
function board(width = 12, height = 1) {
  const count = width * height
  const bits = () => new Uint8Array(Math.ceil(count / 8)).fill(255)
  const layer = () => new Uint8Array(count)
  const map = {
    width, height, props: [], edges: {}, doors: [], zones: [], hazards: {},
    layers: { present: bits(), passable: bits(), revealed: bits(), moveCost: layer(), surface: layer(),
      variant: layer(), material: layer(), zoneId: layer(), elevation: layer() },
  }
  const enemy = { id:'foe', x:0, y:0, alive:true, healthKnown:'banded', speed:10, attack_profile:{ kind:'melee', range_feet:5 } }
  const state = { ruleset_id:'dnd_5e_2014', enemies:[enemy], mechanics:{ combat:{ action_economy:{} }, conditions:{} } }
  return { state, map, enemy, actors:[enemy], combatPositions:{}, fixedObstacles:new Set(), turnActorId:'hero' }
}
const covers = (preview,x,y=0) => preview.cells.some(c => c.x===x && c.y===y)
const at = (data,x,y) => covers(buildThreatPreview(data),x,y)

test('доступная ближняя атака и дальний риск разделены, движение ограничено стоимостью пола', () => {
  const data = board()
  data.enemy.action_profiles = [{kind:'ranged',range_feet:120},{kind:'melee',range_feet:10}]
  const clear = buildThreatPreview(data)
  assert.equal(clear.reachFeet,10)
  assert.match(clear.ranged,/36,58 м/)
  assert.equal(covers(clear,4),true)
  assert.equal(covers(clear,5),false)
  data.map.layers.moveCost[1]=2
  assert.equal(at(data,4),false)
  data.state.mechanics.conditions.foe=[{id:'freedom-of-movement'}]
  assert.equal(at(data,4),true)
  data.state.mechanics.conditions.foe=[{id:'prone'}]
  assert.equal(at(data,3),false)
})

test('стена, закрытая дверь, занятая позиция и туман останавливают проход', () => {
  const d = board()
  d.map.edges['1,0,e'] = {kind:'wall',blocksMove:true,blocksSight:true}
  assert.equal(at(d,2),false)
  d.map.edges['1,0,e'] = {kind:'door',doorId:'gate'}
  d.map.doors=[{id:'gate',state:'closed'}]
  assert.equal(at(d,2),false)
  d.map.doors[0].state='open'
  assert.equal(at(d,3),true)
  d.actors.push({id:'hero',x:1,y:0})
  assert.equal(at(d,1),true)
  assert.equal(at(d,2),false)
  d.actors[1].defeated = true
  assert.equal(at(d,2),true)
  d.map.layers.revealed[0] &= ~2
  assert.equal(at(d,1),false)
  assert.equal(at(d,2),false)
})

test('фигура 2×2 атакует с дальнего края, но не пролезает в узкий проход', () => {
  const d = board(10,2)
  d.enemy.footprint={version:1,size:2}
  assert.equal(at(d,4,1),true)
  d.fixedObstacles.add('2,0')
  assert.equal(at(d,2,1),true)
  assert.equal(at(d,3,1),false)
  d.fixedObstacles.clear()
  d.map.edges['1,1,e']={kind:'wall',blocksMove:true,blocksSight:true}
  assert.equal(at(d,3,0),false)
})

test('текущие ресурсы не переносятся на новый ход, остаток атаки и обездвиженность различаются',()=>{
  const d=board()
  d.turnActorId='foe'
  const economy=d.state.mechanics.combat.action_economy.foe={action:false,movement_spent:5}
  assert.deepEqual(buildThreatPreview(d).cells,[])
  Object.assign(economy,{attacks_used:1,attacks_allowed:2})
  assert.equal(at(d,2),true)
  assert.equal(at(d,3),false)
  d.turnActorId='hero'
  assert.equal(at(d,3),true)
  d.state.mechanics.conditions.foe=[{id:'grappled'}]
  assert.equal(at(d,1),true)
  assert.equal(at(d,2),false)
  d.state.mechanics.conditions.foe=[{id:'unconscious'}]
  assert.equal(at(d,1),false)
})

test('потеря видимости и смена проекции не используют старую карточку или скрытую скорость',()=>{
  const d=board()
  d.state.enemies=[{id:'foe',alive:true,healthKnown:'banded',x:0,y:0}]
  const p=buildThreatPreview(d)
  assert.equal(p.movementFeet,null)
  assert.equal(p.reachFeet,null)
  assert.equal(p.approximate,true)
  assert.equal(p.note,'Удар с места · скорость неизвестна')
  assert.equal(covers(p,2),false)
  delete d.state.enemies[0].healthKnown
  assert.deepEqual(buildThreatPreview(d).cells,[])
  d.state.enemies=[]
  assert.deepEqual(buildThreatPreview(d).cells,[])
})

test('подсказка Alt не выводит скорость из остатка хода и скрывает сведения за туманом',()=>{
  const d=board()
  d.enemy.speed=30
  assert.equal(buildThreatPreview(d).note,'Ходьба 9,14 м · удар 1,52 м')
  delete d.enemy.speed
  d.turnActorId='foe'
  d.state.mechanics.combat.action_economy.foe={movement_remaining:30}
  d.enemy.ranged_range_ft=120
  const stationary=buildThreatPreview(d)
  assert.equal(stationary.note,'Удар с места · скорость неизвестна')
  assert.deepEqual(stationary.cells,[{x:1,y:0}])
  d.map.layers.revealed[0]=0
  const hidden=buildThreatPreview(d)
  assert.deepEqual(hidden.cells,[])
  assert.equal(hidden.note,'Нет данных о позиции')
  assert.equal(hidden.ranged,'')
  assert.equal(hidden.reachFeet,null)
})

test('на большой карте обход остаётся локальным и не читает дальний участок',()=>{
  const d=board(2048,2048)
  d.enemy.x=1000
  d.enemy.y=1000
  d.enemy.speed=40
  let reads=0
  d.map.layers.moveCost=new Proxy(d.map.layers.moveCost,{get(a,k){reads++;return a[k]}})
  const p=buildThreatPreview(d)
  assert(covers(p,1009,1000))
  assert(!covers(p,1010,1000))
  assert(reads<30000, String(reads))
})

test('известная досягаемость берётся из карточки без полного профиля и без чтения справочника',()=>{
  const d=board()
  delete d.enemy.attack_profile
  Object.assign(d.enemy,{melee_reach_ft:10,ranged_range_ft:60})
  const result=buildThreatPreview(d)
  assert.equal(result.reachFeet,10)
  assert.match(result.ranged,/18,29 м/)
  assert(covers(result,4))
  assert(!covers(result,5))
  assert(!result.note.includes('неизвестна'))
})

test('отрезок с дробным началом расходует только фактический остаток, без округления до клетки',()=>{
  const d=board()
  d.enemy.speed=4
  assert(!at(d,2))
  d.combatPositions.foe={x:.4,z:0}
  assert(at(d,2))
  assert(!at(d,3))
})

test('проверка пути крупного призыва включает внутренние стены и захваченные краем клетки',()=>{
  const d=board(8,3)
  const summon={id:'summon',x:1,y:0,footprint:{version:1,size:2}}
  const {fits,size}=planning.buildRouteChecks(d.state,d.map,d.fixedObstacles,summon)
  assert.equal(size,2)
  assert(fits(1.5,.5))
  assert(!fits(1.5,.1))
  d.fixedObstacles.add('3,1')
  assert(!fits(1.9,.5))
  assert(fits(1.5,.5))
  d.map.edges['1,0,e'] = {kind:'wall',blocksMove:true}
  assert(!fits(1.5,.5))
})

test('горизонтальный прыжок не проходит через перепад высоты, обычное движение остаётся доступным', () => {
  const { state, map, fixedObstacles, enemy } = board()
  map.layers.elevation[1] = 1
  const walk = planning.buildRouteChecks(state, map, fixedObstacles, enemy)
  const jump = planning.buildRouteChecks(state, map, fixedObstacles, enemy, true)
  assert.equal(walk.fits(1.5, 0.5), true)
  assert.equal(jump.fits(1.5, 0.5), false)
  assert.equal(jump.fits(2.5, 0.5), true)
})

test('На пристани край фигуры у воды и препятствие посередине блокируют бросок без обхода', () => {
  const { state, map, fixedObstacles } = board(20, 13)
  const origin = { id: 'ally', x: 6, y: 5 }
  const clear = (point, actors = []) => planning.throwRouteClear(state, map, fixedObstacles, origin, point, {}, actors)
  // Настил на (8,5), вода на (8,4). При первом клике центр уже на настиле.
  const water = 4 * map.width + 8
  map.layers.passable[water >> 3] &= ~(1 << (water & 7))
  const edge = { x: 11.839511703258907, z: 6.948735941229155 }
  assert.equal(clear(edge), false)
  const safe = { ...edge, z: 7.62 }
  assert.equal(clear(safe), true)
  assert.equal(clear(safe, [origin, { id: 'hero', x: 7, y: 5 }]), false)
  assert.equal(clear(safe, [origin, { id: 'hero', x: 7, y: 5, defeated: true }]), true)
  fixedObstacles.add('7,5')
  assert.equal(clear(safe), false)
})

test('Отказ сбрасывает только точку броска, запоздалый ответ не меняет чужой ход', () => {
  const submitted = { scope: 'turn1', key: 'actor:ally', point: { x: 11.84, z: 6.95 } }
  const refusal = { ok: false, error: 'На пути препятствие или граница открытой карты' }
  const retry = finishThrow(submitted, submitted, refusal)
  assert.equal(retry.key, submitted.key)
  assert.equal(retry.point, undefined)
  assert.match(retry.error, /На пути препятствие.*Укажите другое место/)
  assert.equal(finishThrow(submitted, submitted, { ok: true }), undefined)
  const next = { scope: 'turn2' }
  assert.equal(finishThrow(next, submitted, refusal), next)
  assert.equal(finishThrow(undefined, submitted, refusal), undefined)
})
