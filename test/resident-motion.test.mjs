import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { Group } from 'three'
import { compileClientModules } from './kit/client-ts.mjs'

const { modules: [models, motion, residents, lines, performance] } = await compileClientModules([
  'src/actor-models.ts', 'src/resident-motion.ts', 'src/board3d-residents.ts', 'src/resident-lines.ts', 'src/astohan-performance.ts',
], { args: ['--resolveJsonModule', '--noUncheckedSideEffectImports', 'false'] })
const manifest = JSON.parse(readFileSync(new URL('../public/assets/models/manifest.json', import.meta.url), 'utf8'))
const actor = { id: 'opaque', label: 'Фема', archetype: 'кухарка постоялого двора', kind: 'neutral',
  x: 2, y: 0, activity: { kind: 'cook', text: 'Готовит угощение' } }

test('одежда определяется открытой ролью и не перекрывает героя или ручной выбор', () => {
  const key = changes => models.resolveModelProfile({ ...actor, ...changes }, manifest).key
  assert.equal(key({}), 'hero-female')
  assert.equal(key({ label: 'Другое имя', archetype: 'посыльная' }), 'hero-female')
  assert.equal(key({ id: 'resident-fema', archetype: 'носильщик' }), 'hero-male')
  assert.equal(key({ modelKey: 'hero-male' }), 'hero-male')
  const appearance = { version: 1, profile: 'goblin', equipment: 'unknown' }
  assert.equal(models.resolveModelProfile({ ...actor, appearance }, manifest).profile, 'goblin')
  assert.notEqual(key({ kind: 'hero', archetype: 'посыльная' }), 'hero-female')
})

test('переход только по соседству, перерыв при разговоре, без склейки при смене видимости', () => {
  const model = { source: 'procedural', setPose() {}, update() {} }
  const life = motion.createResidentMotion(model, actor, 0)
  const pose = (t, talking = false) => life.frame(t, .05, { x: 3, y: 1 }, talking)
  life.move({ x: 3, y: 0 }, 1, () => true)
  assert.equal(pose(1).x, 2)
  assert.equal(pose(1.52).x, 2.5)
  assert.equal(pose(1.53, true).x, 3)
  assert.equal(pose(1.54).walking, false)
  life.move({ x: 5, y: 0 }, 2, () => true)
  assert.equal(pose(2).x, 5)
  life.move({ x: 4, y: 0 }, 3, () => true)
  assert.ok(pose(3.2).walking)
  life.move({ x: 4, y: 0 }, 3.3, () => false)
  assert.equal(pose(3.3).x, 4)
  assert.equal(pose(3.3).walking, false)
  life.release()
})

test('реальная GLB держит утварь на кистях, останавливается по id и возвращает позу для боя', async t => {
  const image = globalThis.createImageBitmap, self = globalThis.self
  globalThis.self = globalThis
  globalThis.createImageBitmap = async () => ({ width: 4, height: 4, close() {} })
  t.after(() => {
    if (image === undefined) delete globalThis.createImageBitmap
    else globalThis.createImageBitmap = image
    if (self === undefined) delete globalThis.self
    else globalThis.self = self
  })
  const model = await models.createActorModel(actor, { manifest, fetcher: async url =>
    new Response(readFileSync(new URL('../public' + url, import.meta.url))) })
  t.after(() => model.dispose())
  assert.equal(model.source, 'glb')
  const root = new Group()
  root.position.set(2.5, 0, .5)
  root.add(model)
  const hand = model.getObjectByName('hand_r'), initial = hand.quaternion.clone()
  const hero = { x: 0, y: 0, id: 'hero', kind: 'hero' }
  const map = { width: 5, height: 1, layers: { present: [31], revealed: [31] }, edges: {} }
  const props = { map, animationActors: [actor, hero], focusActorId: hero.id }
  const layer = residents.createResidentLayer(new Map([
    [actor.id, { root, model, height: 1.3, restPose: 'idle' }], [hero.id, { root: new Group() }],
  ]))
  const hint = { textContent: '', style: {}, dataset: {} }
  let now = 0
  function frame(n = 1, enabled = true) {
    for (let i = 0; i < n; i++) layer.frame(props, enabled, now += .05, .05,
      () => ({ x: 150, y: 120, visible: true }), 400, 400, hint)
    return hand.quaternion.clone()
  }
  frame()
  assert.ok(hint.textContent)
  const long = 'Только и успевай за огнём поглядывать, а то опять всё угощение ко дну прилипнет.'
  props.takeResidentLine = id => id === actor.id ? long : undefined
  frame(85)
  assert.equal(hint.textContent, long)
  props.takeResidentLine = () => undefined
  frame()
  assert.ok(hint.textContent && hint.textContent !== long, 'новый герой не видит строку прежнего')
  assert.ok(hand.getObjectByName('resident-tool-cook'))
  assert.ok(model.getObjectByName('hand_l').getObjectByName('resident-tool-cook'))
  props.talkingNpcId = actor.id
  const pause = frame(45)
  assert.equal(hint.textContent, '')
  assert.ok(frame(15).angleTo(pause) < .001)
  props.talkingNpcId = 'another'
  assert.ok(frame(19).angleTo(pause) > .01)
  assert.deepEqual(root.position.toArray(), [2.5, 0, .5])
  props.talkingNpcId = null
  map.layers.revealed = [29]
  frame(240)
  assert.equal(hint.textContent, '', 'через туман не слышно реплик')
  map.layers.revealed = [31]
  map.edges['1,0,e'] = { kind: 'wall', blocksSight: true }
  frame()
  assert.equal(hint.textContent, '', 'через стену не слышно реплик')
  props.passClickThroughAnimation = true
  assert.deepEqual(frame().toArray(), initial.toArray())
  assert.equal(model.getObjectByName('resident-tool-cook'), undefined)
  props.passClickThroughAnimation = false
  frame()
  assert.ok(model.getObjectByName('resident-tool-cook'))
  frame(1, false)
  assert.equal(model.getObjectByName('resident-tool-cook'), undefined)
  layer.remove(actor.id)
})

test('запас строк на подходе, одна партия на таймере, стена, смена героя и тихий повтор', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] })
  t.mock.method(AbortSignal, 'timeout', ms => {
    const timer = new AbortController()
    setTimeout(() => timer.abort(), ms)
    return timer.signal
  })
  const requests = []
  const document = globalThis.document
  let enabled = false
  globalThis.document = { hidden: false, querySelector: selector => enabled && selector.includes('data-enabled') }
  t.after(() => {
    if (document === undefined) delete globalThis.document
    else globalThis.document = document
  })
  t.mock.method(globalThis, 'fetch', (url, init) => new Promise(resolve => {
    requests.push({ url, ...JSON.parse(init.body), signal: init.signal, finish: data => resolve(Response.json(data)) })
  }))
  const tick = async ms => {
    t.mock.timers.tick(ms)
    await new Promise(resolve => setImmediate(resolve))
  }
  const hero = { kind: 'hero', id: 'hero', x: 0, y: 0 }
  const map = { width: 16, height: 1, layers: { present: [65535], revealed: [65535] }, edges: {} }
  const actors = [hero, ...[14, 8, 7, 6, 5, 4].map(x => ({ ...actor, id: 'n' + x, x }))]
  const scene = lines.createResidentLines('room', hero.id)
  const update = () => scene.update(map, actors)
  update()
  await tick(1000)
  assert.equal(requests.length, 0, 'без активного 3D-слоя запросов нет')
  enabled = true
  await tick(5000)
  assert.equal(requests[0].url, '/api/rooms/room/ambient')
  assert.equal(requests[0].actor_id, hero.id)
  assert.deepEqual(requests[0].npc_ids, ['n4', 'n5', 'n6', 'n7'])
  for (let i = 0; i < 80; i++) update()
  assert.equal(scene.take('n4'), undefined)
  await tick(270_000)
  assert.equal(requests[0].signal.aborted, false, 'холодный запуск и генерация помещаются целиком')
  assert.equal(requests.length, 1)
  map.edges['4,0,e'] = { kind: 'wall', blocksSight: true }
  update()
  map.edges = {}
  update()
  const answer = { lines: requests[0].npc_ids.map(npc_id => ({ npc_id, text: 'Угощайся!' })), retry_after_ms: 45_000 }
  requests[0].finish(answer)
  await tick(1)
  assert.equal(scene.take('n5'), undefined, 'не возвращать ответ из-за стены')
  assert.equal(scene.take('n4'), 'Угощайся!')
  assert.equal(scene.take('n4'), undefined)
  await tick(44_000)
  assert.equal(requests.length, 1)
  await tick(1000)
  requests[1].finish({ lines: [], retry_after_ms: 300_000 })
  await tick(1)
  await tick(299_000)
  assert.equal(requests.length, 2)
  await tick(1000)
  requests[2].finish({ lines: [], retry_after_ms: 5000 })
  await tick(1)
  await tick(9000)
  assert.equal(requests.length, 3)
  await tick(1000)
  assert.equal(requests.length, 4, 'занятая очередь не считается сбоем сети')
  map.layers.revealed = [1]
  update()
  assert.ok(requests[3].signal.aborted, 'туман прерывает ожидание немедленно')
  map.layers.revealed = [65535]
  update()
  await tick(20_000)
  scene.stop()
  assert.ok(requests[4].signal.aborted)
  requests[4].finish(answer)
  await tick(60_000)
  assert.equal(scene.take('n4'), undefined)
  assert.equal(requests.length, 5)
})

test('при дворе различаются жесты и реквизит, мимика Ареса не меняет облик после аудиенции', async t => {
  const image = globalThis.createImageBitmap, self = globalThis.self
  globalThis.self = globalThis
  globalThis.createImageBitmap = async () => ({ width: 4, height: 4, close() {} })
  t.after(() => {
    if (image === undefined) delete globalThis.createImageBitmap
    else globalThis.createImageBitmap = image
    if (self === undefined) delete globalThis.self
    else globalThis.self = self
  })
  for (const [id, label, y, kind] of [
    ['ares', 'Король Арес', 5, 'study'], ['mira', 'Мира Венн', 8, 'study'],
    ['ivara', 'Маршал Ивара Тейн', 9, 'watch'], ['oren', 'Орен Фаль', 10, 'study'],
  ]) {
    const npc = { ...actor, id: 'astohan-' + id, label, x: 13, y, archetype: label, activity: { kind } }
    const model = await models.createActorModel(npc, { manifest, fetcher: async url =>
      new Response(readFileSync(new URL('../public' + url, import.meta.url))) })
    t.after(() => model.dispose())
    assert.equal(model.source, 'glb')
    const root = new Group()
    root.position.set(13.5, 0, y + .5)
    root.add(model)
    if (id === 'ares') {
      const speak = performance.kingSpeech(model)
      const meshes = ['Head_Face', 'Hair_Beard'].map(name => model.getObjectByName(name).geometry.attributes.position)
      const positions = () => meshes.map(p => Array.from({ length: p.count }, (_, i) => p.getY(i)))
      const rest = positions()
      speak(11 / 24)
      positions().forEach((p, i) => assert.ok(p.some((y, j) => rest[i][j] - y > .01)))
      speak(-1)
      assert.deepEqual(positions(), rest)
    }
    const motionClip = motion.createResidentMotion(model, npc, 0, id === 'oren' ? undefined : id)
    assert.equal(Boolean(model.getObjectByName('resident-tool-study')), id === 'oren' || id === 'mira')
    const hand = model.getObjectByName('hand_l')
    motionClip.frame(0, .1)
    const start = hand.quaternion.clone()
    for (let i = 1; i < 80; i++) motionClip.frame(i / 20, .05)
    assert.ok(hand.quaternion.angleTo(start) > .005, id)
    assert.deepEqual(root.position.toArray(), [13.5, 0, y + .5])
    motionClip.release()
    assert.equal(model.getObjectByName('resident-tool-study'), undefined)
  }
})
