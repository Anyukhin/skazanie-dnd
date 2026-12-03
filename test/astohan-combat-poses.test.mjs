import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { Box3, BoxGeometry, Group, Mesh, MeshBasicMaterial } from 'three'
import { compileClientModules } from './kit/client-ts.mjs'

const { modules: [{ combatRestPose, preparePoseGrounding }, { createActorModel, createProceduralActorModel }] } = await compileClientModules([
  'src/astohan-combat-poses.ts',
  'src/actor-models.ts',
])
const manifest = JSON.parse(readFileSync(new URL('../public/assets/models/manifest.json', import.meta.url), 'utf8'))
const conditions = (...ids) => ids.map(id => ({ id }))

test('поза опирается на открытые состояния, а нулевые ОЗ героя сами по себе не означают смерть', () => {
  const hero = { kind: 'hero', defeated: true }
  const enemy = { kind: 'enemy', defeated: true }
  assert.equal(combatRestPose(hero), 'unconscious')
  assert.equal(combatRestPose(hero, conditions('unconscious', 'dead', 'prone')), 'death')
  assert.equal(combatRestPose(enemy), 'death')
  assert.equal(combatRestPose(enemy, conditions('prone')), 'death')
  assert.equal(combatRestPose(enemy, conditions('prone', 'unconscious', 'unconscious')), 'unconscious')
  assert.equal(combatRestPose(enemy, conditions('morale-tested', 'surrendered')), 'surrendered')
  assert.equal(combatRestPose(enemy, conditions('fled', 'frightened')), 'fled')
  assert.equal(combatRestPose({ kind: 'hero' }, conditions('prone')), 'prone')
  assert.equal(combatRestPose({ kind: 'hero' }, conditions('poisoned', 'concentrating')), 'idle')
})

test('опора кэширует повторный кадр позы и меряет новый кадр отдельно', () => {
  const root = new Group()
  const motion = new Group()
  const mesh = new Mesh(new BoxGeometry(1, 1, 1), new MeshBasicMaterial())
  motion.add(mesh)
  root.add(motion)
  const grounding = preparePoseGrounding(motion, root)
  const initial = grounding.stats.measurements
  grounding.prime('death', () => {
    motion.rotation.z = 1
    return () => { motion.rotation.z = 0 }
  })
  const firstFrame = grounding.stats.measurements
  grounding.apply('death', 0)
  grounding.apply('death', .5)
  grounding.apply('death', 1)
  assert.equal(grounding.stats.measurements, firstFrame)
  assert.equal(grounding.stats.cacheHits, 3)
  grounding.prime('death', () => {
    motion.rotation.z = .5
    return () => { motion.rotation.z = 0 }
  })
  assert.equal(grounding.stats.measurements, firstFrame)
  assert.equal(initial, 1)
  mesh.geometry.dispose()
  mesh.material.dispose()
})

function figureBounds(motion) {
  motion.updateWorldMatrix(true, false)
  motion.updateMatrixWorld(true)
  const bounds = new Box3()
  motion.traverseVisible(object => {
    if (object.isMesh) bounds.union(new Box3().setFromObject(object, true))
  })
  return bounds
}

function poseSignature(motion) {
  const parts = []
  motion.traverse(object => {
    if (object === motion || object.isBone || object.name.startsWith('rig-')) {
      parts.push(...object.position.toArray(), ...object.quaternion.toArray(), ...object.scale.toArray())
    }
  })
  return parts.map(n => n.toFixed(5)).join(',')
}

function checkCombatPoses(actor) {
  const tile = new Group()
  tile.position.set(2, 1.6, -3)
  tile.rotation.y = .74
  tile.add(actor)
  const motion = actor.getObjectByName('actor-motion')
  assert.ok(motion, 'Тело имеет независимый узел позы')
  actor.setPose('idle', 0)
  const standing = figureBounds(motion)
  const idle = poseSignature(motion)
  const poses = new Set()
  for (const pose of ['surrendered', 'fled', 'prone', 'unconscious', 'death']) {
    actor.setPose(pose, pose === 'death' ? 1 : undefined)
    const signature = poseSignature(motion)
    assert.notEqual(signature, idle, pose)
    poses.add(signature)
    actor.update(.2)
    assert.equal(poseSignature(motion), signature, `${pose}: поза покоя не проигрывается сама`)
    if (pose !== 'death') {
      const bounds = figureBounds(motion)
      assert.ok(Math.abs(bounds.min.y - standing.min.y) < .05, `${actor.modelKey}, ${pose}: ${bounds.min.y} уходит от пола ${standing.min.y}`)
      if (pose === 'prone' || pose === 'unconscious') {
        assert.ok(bounds.max.y - bounds.min.y < (standing.max.y - standing.min.y) * .78, `${actor.modelKey}, ${pose}: тело остаётся вертикальным`)
      }
    }
    actor.setPose('idle', 0)
    assert.equal(poseSignature(motion), idle, `${pose}: возвращаются матрицы свободной стойки`)
    actor.setPose(pose, 1)
    assert.equal(poseSignature(motion), signature, `${pose}: сохраняется точный кадр`)
  }
  assert.equal(poses.size, 5, 'Каждое боевое состояние меняет силуэт по-своему')
}

test('встроенный герой и авторский огр удерживают отдельные позы и возвращаются в стойку', () => {
  const hero = createProceduralActorModel({
    id: 'hero', kind: 'hero', label: 'Герой', modelKey: 'fighter',
    appearance: {version: 1, profile: 'warrior', equipment: 'unarmed'},
  }, manifest)
  const ogre = createProceduralActorModel({ id: 'enemy', kind: 'enemy', label: 'Огр', archetype: 'giant' }, manifest)
  try {
    for (const actor of [hero, ogre]) {
      checkCombatPoses(actor)
      const motion = actor.getObjectByName('actor-motion')
      actor.setPose('idle')
      const idle = poseSignature(motion)
      actor.update(.25)
      assert.notEqual(poseSignature(motion), idle, 'В свободной стойке фигурка дышит')
    }
  } finally {
    hero.dispose()
    ogre.dispose()
  }
})

test('штатные GLB человека и паука сохраняют боевые позы и возвращаются к тому же кадру клипа', async () => {
  const previousSelf = globalThis.self
  const previousCreateImageBitmap = globalThis.createImageBitmap
  globalThis.self = globalThis
  globalThis.createImageBitmap = async () => ({ width: 4, height: 4, close() {} })
  try {
    for (const input of [
      { id: 'fighter', kind: 'hero', label: 'Боец', modelKey: 'fighter', appearance: { version: 1, profile: 'warrior', equipment: 'unarmed' } },
      { id: 'spider', kind: 'enemy', label: 'Паук', modelKey: 'spider' },
    ]) {
      const actor = await createActorModel(input, {
        manifest,
        fetcher: async url => new Response(readFileSync(new URL(`../public${url}`, import.meta.url))),
      })
      try {
        assert.equal(actor.source, 'glb')
        checkCombatPoses(actor)
      } finally {
        actor.dispose()
      }
    }
  } finally {
    if (previousSelf === undefined) delete globalThis.self
    else globalThis.self = previousSelf
    if (previousCreateImageBitmap === undefined) delete globalThis.createImageBitmap
    else globalThis.createImageBitmap = previousCreateImageBitmap
  }
})
