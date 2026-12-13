import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { Group } from 'three'
import { compileClientModules } from './kit/client-ts.mjs'

const { modules: [models, motion, residents] } = await compileClientModules([
  'src/actor-models.ts', 'src/resident-motion.ts', 'src/board3d-residents.ts',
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
  const hint = { textContent: '', style: {} }
  let now = 0
  function frame(n = 1, enabled = true) {
    for (let i = 0; i < n; i++) layer.frame(props, enabled, now += .05, .05,
      () => ({ x: 150, y: 120, visible: true }), 400, 400, hint)
    return hand.quaternion.clone()
  }
  frame()
  assert.ok(hint.textContent)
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
