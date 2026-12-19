import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { Box3, Group, Ray, Vector3 } from 'three'
import { compileClientModules } from './kit/client-ts.mjs'

const { modules: [combat, models] } = await compileClientModules(['src/board3d-combat.ts', 'src/actor-models.ts'])
const manifest = JSON.parse(readFileSync(new URL('../public/assets/models/manifest.json', import.meta.url), 'utf8'))

test('гнолл и герой падают в границах своей клетки при разных поворотах, встают без смещения', async () => {
  const previous = { self: globalThis.self, createImageBitmap: globalThis.createImageBitmap }
  globalThis.self = globalThis
  globalThis.createImageBitmap = async () => ({ width: 4, height: 4, close() {} })
  try {
    for (const input of [
      { kind: 'enemy', label: 'Гнолл', archetype: 'humanoid' },
      { kind: 'hero', label: 'Паладин', modelKey: 'hero-male' },
    ]) {
      const model = await models.createActorModel({ id: input.kind, ...input }, {
        manifest, fetcher: async url => new Response(readFileSync(new URL(`../public${url}`, import.meta.url))),
      })
      try {
        if (input.kind === 'enemy') assert.equal(model.modelKey, 'astohan-figure-gnoll')
        else assert.equal(model.source, 'glb')
        const root = new Group()
        root.position.set(9.5, 1.6, 10.5)
        const free = combat.createFigurePlacement(root, 1, true)
        free.body.add(model)
        const snapshots = []
        root.rotation.y = .79
        for (const [phase, stroke] of [[.26,0],[.57,0],[.94,0],[1,0],[1,.85],[1,-.85],[1,0],[.62,0],[.2,0]]) {
          free.setPose(model, 'prone', phase, stroke)
          model.update(.016)
          root.updateMatrixWorld(true)
          const box = new Box3()
          model.traverseVisible(mesh => {
            if (mesh.isMesh) box.union(new Box3().setFromObject(mesh, true))
          })
          assert.ok(Math.abs(box.min.y - 1.6) < .002, JSON.stringify({input, phase, stroke, box}))
          assert.equal(free.body.scale.x, 1)
          if (phase === 1) snapshots.push(box.max.toArray())
        }
        assert.notDeepEqual(snapshots[1], snapshots[2])
        assert.deepEqual(snapshots[0], snapshots[3])
        free.setPose(model, 'idle', 0)
        free.body.removeFromParent()
        const placement = combat.createFigurePlacement(root, 1)
        placement.body.add(model)
        for (const yaw of [0, .79, -1.57]) for (const pose of ['unconscious', 'prone', 'death']) {
          root.rotation.y = yaw
          for (const progress of [0, .5, 1, 1]) placement.setPose(model, pose, progress)
          root.updateMatrixWorld(true)
          const box = new Box3()
          model.traverseVisible(mesh => {
            if (mesh.isMesh) box.union(new Box3().setFromObject(mesh, true))
          })
          const label = `${model.modelKey} ${pose} ${yaw} ${JSON.stringify(box)}`
          assert.ok(Math.abs(box.min.y - 1.6) < .02, label)
          assert.ok(box.min.x >= 9 && box.max.x <= 10 && box.min.z >= 10 && box.max.z <= 11, label)
          assert.deepEqual(root.position.toArray(), [9.5, 1.6, 10.5])
          placement.setPose(model, 'idle', 0)
          assert.deepEqual(placement.body.position.toArray(), [0, 0, 0])
          assert.deepEqual(placement.body.scale.toArray(), [1, 1, 1])
        }
      } finally { model.dispose() }
    }
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete globalThis[key]
      else globalThis[key] = value
    }
  }
})

test('падение по видимому исходу следует за последним попаданием, без повтора и без требования точных ОЗ', () => {
  const shot = { kind: 'strike', actorId: 'hunter', targetId: 'gnoll', hit: true, id: 'hit' }
  const breath = { kind: 'burst', actorId: 'hound', targetIds: ['hero', 'unseen'], id: 'burst' }
  const fallen = new Set(['hero', 'gnoll'])
  const cues = combat.withProjectedFalls([shot, { ...shot, id: 'extra' }, breath], fallen)
  assert.deepEqual(cues.map(cue => cue.id), ['hit', 'extra', 'extra:fall:gnoll', 'burst', 'burst:fall:hero'])
  assert.deepEqual(combat.withProjectedFalls(cues, fallen), cues)
  assert.deepEqual(combat.withProjectedFalls([shot], new Set()), [shot])
  assert.equal(combat.withProjectedFalls([{ ...shot, hit: false }], fallen).length, 1)
  assert.equal(combat.combatFocusActor(shot), 'hunter')
  assert.equal(combat.combatFocusActor(breath), 'hound')
  assert.equal(combat.combatFocusActor({ kind: 'impact', sourceActorId: 'hound', targetId: 'hero' }), 'hound')
})

test('объём нажатия низкой позы не закрывает соседнюю фигуру и сохраняет цель у земли', () => {
  const ray = new Ray(new Vector3(1.5, 3, 1.5), new Vector3(0, -1, 0))
  assert.equal(combat.figureHitDistance(ray, new Vector3(.5, 0, 1.5), 1, 1.4, true), null)
  assert.ok(combat.figureHitDistance(ray, new Vector3(1.5, 0, 1.5), 1, .6, false) > 0)
  assert.ok(combat.figureHitDistance(ray, new Vector3(1.5, 0, 1.5), 1, 1.4, true) > 0)
  assert.ok(combat.figureHitDistance(ray, new Vector3(.6, 0, .6), 2, 1.4, false) > 0)
})
