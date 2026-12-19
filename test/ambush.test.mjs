import { test } from 'node:test'
import assert from 'node:assert/strict'
import { compileClientModules } from './kit/client-ts.mjs'
const { modules: [{ ambushAdvice, ambushParty, hideTitle }] } = await compileClientModules(['src/ambush.ts', 'src/world-combat-measures.ts'])

function view() {
  const hero = { id: 'a', characterClass: 'rogue', hp: 8 }
  const ally = { id: 'b', character: 'Лея', hp: 7 }
  const world = { location_id: 'trail', x: 5, z: 7 }
  const state = {
    ruleset_id: 'dnd_5e_2014', players: [hero, ally], enemies: [{ id: 'e' }],
    scene: { location_id: 'trail', cells: [] },
    mechanics: { positions: { a: { world }, b: { world: { ...world }, combat_point: { x: 2, z: 1 } } }, conditions: {} },
    combatForecast: { actor_id: 'a', targets: { e: [{ item_id: 'bow', in_range: true }] } },
  }
  return { state, hero, party: state.players, distanceFeet: () => 5, targetId: 'e', itemId: 'bow', eligible: true }
}

test('В мире видны только открытые герои того же этажа, скрытность берётся из условий', () => {
  const v = view()
  delete v.distanceFeet
  v.state.mechanics.conditions.a = [{ id: 'hidden' }]
  v.state.mechanics.conditions.b = [{ id: 'invisible' }]
  assert.deepEqual(ambushParty(v).map(m => m.hidden), [true, false])
  v.state.mechanics.positions.b.world.floor = 1
  assert.equal(ambushParty(v).length, 1)
  v.state.mechanics.positions.b.world.floor = 0
  v.state.awaiting_departure = ['b']
  assert.equal(ambushParty(v).length, 1)
})

test('Поддержка на границе 5 футов без скрытности, потеря поддержки и преимущество', () => {
  const v = view()
  assert.match(ambushAdvice(v), /Лея/)
  v.state.mechanics.conditions.b = [{ id: 'stunned' }]
  assert.doesNotMatch(ambushAdvice(v), /Лея/)
  v.state.mechanics.conditions.b = []
  v.distanceFeet = () => 5.01
  assert.doesNotMatch(ambushAdvice(v), /Лея/)
  const row = v.state.combatForecast.targets.e[0]
  row.advantage = true
  assert.match(ambushAdvice(v), /один раз за ход/)
  row.disadvantage = true
  assert.match(ambushAdvice(v), /Помеха/)
  row.in_range = false
  assert.match(ambushAdvice(v), /недосягаема/)
})

test('Прогноз не подменяется чужим, другим оружием или пропавшей целью', () => {
  const v = view()
  assert.match(ambushAdvice({ ...v, itemId: 'sword' }), /проверит сервер/)
  assert.match(ambushAdvice({ ...v, eligible: false }), /оружие/)
  assert.match(ambushAdvice({ ...v, spent: true }), /уже/)
  v.state.combatForecast.actor_id = 'b'
  assert.match(ambushAdvice(v), /проверит сервер/)
  v.state.enemies = []
  assert.match(ambushAdvice(v), /видимого/)
  v.hero.characterClass = 'fighter'
  assert.equal(ambushAdvice(v), null)
})

test('Стенд без прогноза сравнивает рапиру и лук с видимой дистанцией, не раскрывая КД', () => {
  const v = view()
  delete v.state.combatForecast
  v.state.enemies[0].armor = 99
  let feet = 20
  v.distanceFeet = actor => actor.id === v.hero.id ? feet : 5
  const rapier = { ...v, itemId: 'rapier', weaponRange: 5, normalRange: 5, ranged: false }
  const bow = { ...v, weaponRange: 320, normalRange: 80, ranged: true }
  assert.match(ambushAdvice(rapier), /6,1 м.*Досягаемость 1,52 м.*Подойдите/)
  assert.match(ambushAdvice(bow), /обычной дальности.*Лея.*проверит сервер/)
  assert.doesNotMatch(ambushAdvice(bow), /99|КД|гарант/)
  feet = 5
  assert.match(ambushAdvice(rapier), /В пределах досягаемости/)
  feet = 80
  assert.match(ambushAdvice(bow), /обычной дальности/)
  feet = 81
  assert.match(ambushAdvice(bow), /с помехой/)
  feet = 321
  assert.match(ambushAdvice(bow), /Предельная дальность/)
})

test('Подсказка приседа различает скрытность и невидимость, скрывает ушедших и чужие броски', () => {
  const v = view()
  v.state.mechanics.conditions.b = [{ id: 'hidden', check_total: 87 }]
  assert.match(hideTitle(v, false), /Спрятаться.*Лея — в засаде/)
  assert.doesNotMatch(hideTitle(v, true), /87|Спрятаться/)
  v.state.mechanics.conditions.b = [{ id: 'invisible' }]
  assert.match(hideTitle(v, false), /Лея — невидимость/)
  v.state.awaiting_departure = ['b']
  assert.doesNotMatch(hideTitle(v, true), /Лея/)
  assert.match(hideTitle(v, false, 'Действие потрачено.'), /Действие потрачено/)
})
