import test from 'node:test'
import assert from 'node:assert/strict'
import { compileClientModules } from '../../test/kit/client-ts.mjs'

const { modules: [{ simulateTavern }, { tavernLayout }] } = await compileClientModules([
  'tools/stormberg-walk/tavern-life-simulation.ts', 'tools/stormberg-walk/tavern-room.ts',
])
const room = tavernLayout()
const dist = (a, b) => Math.hypot(a.x - b.x, a.z - b.z)

test('настоящий план зала — за четыре минуты все участвуют в разговорах, у стойки и за столом не толкаются', () => {
  const sim = simulateTavern(room)
  const { people } = sim
  const lines = new Set(), voices = new Set(), served = new Set()
  const bor = people.find(p => p.id === 'bor')
  const cycle = ['order', 'carry', 'drink', 'talk', 'return']
  let laps = 0, index = 0
  for (let frame = 0; frame < 4800; frame++) {
    sim.tick(.05, room.spawn)
    assert.ok(people.filter(p => p.saying).length <= 2)
    for (const [i, p] of people.entries()) {
      assert.ok(!room.blocked(p.x, p.z, .225, true), p.name + ' задел мебель')
      for (const table of room.tables) for (const s of table.seats) {
        if (p.seat !== s) assert.ok(Math.max(Math.abs(s.x - p.x), Math.abs(s.z - p.z)) >= .42, p.name + ' задел табурет')
      }
      for (let j = 0; j < i; j++) assert.ok(dist(p, people[j]) >= .53, p.name + ' и ' + people[j].name)
      if (p.saying) { lines.add(p.saying); voices.add(p.id) }
      if (p.id === 'tim' && p.serve && !p.mug) {
        for (const [id, table] of room.tables.entries()) if (dist(p, table) < 1.5) served.add(id)
      }
      if (p.drink) assert.ok(p.mug, p.name + ' поднял пустую руку')
    }
    const phase = bor.z < 6.5 && bor.saying ? 'order'
      : bor.action === 'walk' && bor.mug ? 'carry'
      : bor.seated && bor.drink > .95 ? 'drink'
      : bor.seated && bor.saying ? 'talk'
      : bor.action === 'serve' && bor.z < 6.5 && !bor.mug ? 'return' : null
    if (phase === cycle[index] && ++index === cycle.length) { laps++; index = 0 }
  }
  assert.equal(voices.size, 8)
  assert.ok(lines.size >= 36)
  assert.ok(laps >= 3)
  assert.equal(served.size, 2)
})

test('Тим обходит стоящего на пути игрока, останавливается на время разговора и возвращается к работе', () => {
  const sim = simulateTavern(room)
  const hero = { x: 11.4, z: 9.5 }
  const tim = sim.people.find(p => p.id === 'tim')
  for (let frame = 0; frame < 24; frame++) {
    sim.tick(.05, hero)
    assert.ok(dist(tim, hero) >= .53)
  }
  const from = { x: tim.x, z: tim.z }
  sim.talk('tim')
  for (let i = 0; i < 80; i++) sim.tick(.05, hero)
  assert.equal(dist(from, tim), 0)
  assert.equal(tim.lookAt, hero)
  sim.close()
  for (let frame = 0; frame < 400; frame++) {
    sim.tick(.05, hero)
    assert.ok(dist(tim, hero) >= .53)
    if (!tim.mug) break
  }
  assert.ok(!tim.mug && dist(tim, room.tables[1]) < 1.5)
})

test('очередь у стойки возобновляется после освобождения места даже при редких кадрах', () => {
  const sim = simulateTavern(room)
  const hero = { x: 16, z: 6.35 }
  const roy = sim.people.find(p => p.id === 'roy')
  for (let i = 0; i < 240; i++) {
    sim.tick(.08, hero)
    assert.ok(dist(roy, hero) > .53)
  }
  let served = false
  for (let i = 0; i < 700; i++) {
    sim.tick(.08, room.spawn)
    if (roy.saying && roy.z < 6.5 && !roy.mug) served = true
  }
  assert.equal(served, true)
})

test('вариант ответа нельзя применить дважды, о решении знают Лея и соответствующий проводник', () => {
  for (const [choice, peer, clue] of [[0, 'gerd', /Лея идёт к маяку/], [1, 'fin', /Проведу Лею в обход/]]) {
    const memory = {}
    const sim = simulateTavern(room, memory)
    sim.talk('lea')
    const start = sim.conversation()
    assert.equal(start.choices.length, 2)
    sim.choose(choice)
    const result = sim.conversation()
    assert.equal(result.choices.length, 0)
    sim.choose(1 - choice)
    assert.deepEqual(sim.conversation(), result)
    sim.close()
    sim.talk('lea')
    assert.notEqual(sim.conversation().text, start.text)
    sim.close()
    sim.talk(peer)
    assert.match(sim.conversation().text, clue)
    const rewind = simulateTavern(room, memory)
    rewind.talk(peer)
    assert.match(rewind.conversation().text, clue)
    const fresh = simulateTavern(room)
    fresh.talk('lea')
    assert.deepEqual(fresh.conversation(), start)
  }
})
