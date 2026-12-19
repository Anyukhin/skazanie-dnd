import test from 'node:test'
import assert from 'node:assert/strict'
import { createGroupFollow } from '../tools/open-world/group-follow.ts'

function setup(route = (_, to) => [to]) {
  const calls = []
  const group = createGroupFollow({
    // Вне города единица атласа длиннее метра.
    delta: (x, z, u, v) => [(u - x) * 1.25, (v - z) * 1.25],
    offset: (x, z, dx, dz) => [x + dx / 1.25, z + dz / 1.25],
    route: (from, to) => {
      calls.push({ from, to })
      return route(from, to)
    },
  })
  const me = { id: 'me', locationId: 'city', online: true, x: 10, z: 10 }
  const friend = { ...me, id: 'friend', x: 14 }
  const frame = {
    self: me.id, heroes: [me, { ...me, id: 'near', x: 11 }, friend],
    x: 10, z: 10, floor: 0, blocked: false, paused: false,
  }
  return { group, frame, me, friend, calls }
}

test('Идём от своего героя к выбранному участнику, оставляем полтора метра', () => {
  const { group, frame, calls, friend } = setup()
  assert.equal(group.tick(frame, 0), undefined)
  for (const id of ['', 'me', 'absent']) assert.equal(group.start(id, frame), false)
  assert.ok(group.start('friend', frame))
  assert.equal(group.target(), 'friend')
  assert.deepEqual(group.tick(frame, 0), [[12.8, 10]])
  assert.deepEqual(calls, [{ from: [10, 10], to: [12.8, 10] }])
  assert.equal(friend.x, 14)
  assert.equal(group.tick(frame, 500), undefined)
  friend.x++
  assert.deepEqual(group.tick(frame, 510), [[13.8, 10]])
  friend.x++
  assert.equal(group.tick(frame, 530), undefined)
  assert.equal(calls.length, 2)
  group.cancel()
  assert.equal(group.tick(frame, 900), undefined)
  assert.equal(group.target(), undefined)
})

test('Стоим рядом, на паузе очищаем путь и при продолжении берём новую позицию', () => {
  const { group, frame, friend, calls } = setup()
  frame.paused = true
  assert.equal(group.start('friend', frame), false)
  frame.paused = false
  friend.x = 11
  assert.ok(group.start('friend', frame))
  assert.deepEqual(group.tick(frame, 0), [])
  assert.equal(calls.length, 0)
  friend.x = 14
  assert.deepEqual(group.tick(frame, 10), [[12.8, 10]])
  frame.paused = true
  friend.x = 15
  assert.deepEqual(group.tick(frame, 500), [])
  assert.equal(group.target(), 'friend')
  frame.paused = false
  assert.deepEqual(group.tick(frame, 600), [[13.8, 10]])
  frame.x = 14
  assert.deepEqual(group.tick(frame, 610), [])
  assert.equal(calls.length, 2)
})

test('Не начинаем издалека, прекращаем при потере дистанции', () => {
  const { group, frame, friend } = setup()
  friend.x = 17
  assert.equal(group.start('friend', frame), false)
  friend.x = 16
  assert.ok(group.start('friend', frame))
  friend.x = 19
  assert.ok(group.tick(frame, 0).length)
  friend.x = 20
  assert.deepEqual(group.tick(frame, 1), [])
  assert.equal(group.target(), undefined)
})

for (const [reason, change] of Object.entries({
  'смена режима или блокировка': ({ frame }) => { frame.blocked = true },
  'смена владельца': ({ frame }) => { frame.self = 'near' },
  'выход участника': ({ friend }) => { friend.online = false },
  'потеря связи': ({ me }) => { me.online = false },
  'потеря обзора': ({ frame }) => { frame.heroes.pop() },
  'неизвестная позиция': ({ friend }) => { friend.z = NaN },
  'другой этаж': ({ friend }) => { friend.floor = 1 },
  'переход на этаж вместе': ({ frame, me, friend }) => { frame.floor = me.floor = friend.floor = 1 },
  'смена места': ({ me, friend }) => { me.locationId = friend.locationId = 'port' },
})) {
  test('Отмена даже на паузе — ' + reason, () => {
    const data = setup()
    const { group, frame, calls } = data
    assert.ok(group.start('friend', frame))
    group.tick(frame, 0)
    change(data)
    frame.paused = true
    assert.deepEqual(group.tick(frame, 1), [])
    assert.equal(group.target(), undefined)
    frame.paused = false
    assert.equal(group.tick(frame, 1000), undefined)
    assert.equal(calls.length, 1)
  })
}

test('Нет прохода или нужен дальний обход — останавливаемся без повторных попыток', () => {
  for (const path of [null, [], [[10, 30], [12.8, 10]], [[NaN, 10]]]) {
    const { group, frame, calls } = setup(() => path)
    assert.ok(group.start('friend', frame))
    assert.deepEqual(group.tick(frame, 0), [])
    assert.equal(group.target(), undefined)
    assert.equal(group.tick(frame, 500), undefined)
    assert.equal(calls.length, 1)
  }
})

test('Догоняем только по просьбе и на границе 8 м ждём повторного выбора', () => {
  const { group, frame, friend } = setup()
  assert.ok(group.start('friend', frame))
  friend.x = 22
  assert.deepEqual(group.tick(frame, 0), [])
  assert.equal(group.interruption().reason, 'distance')
  assert.ok(group.start('friend', frame, true))
  assert.ok(group.tick(frame, 1).length)
  frame.x = 15.6
  assert.deepEqual(group.tick(frame, 2), [])
  assert.equal(group.interruption().reason, 'arrived')
  assert.equal(group.target(), undefined)
  assert.equal(group.tick(frame, 500), undefined)
  assert.ok(group.start('friend', frame))
  assert.equal(group.interruption(), undefined)
  assert.ok(group.tick(frame, 501).length)
})

test('При догонянии пропажа цели или смена этажа стирает путь до новой попытки', () => {
  for (const reason of ['hidden','floor','offline']) {
    const { group, frame, friend, calls } = setup()
    friend.x = 22
    assert.ok(group.start('friend', frame, true))
    assert.ok(group.tick(frame, 0).length)
    if (reason==='hidden') frame.heroes.pop()
    else if (reason==='floor') friend.floor=1
    else friend.online=false
    assert.deepEqual(group.tick(frame, 1), [])
    assert.deepEqual(group.interruption(), {id:'friend',reason})
    assert.equal(group.start('friend', frame, true), false)
    assert.equal(calls.length, 1)
  }
})
