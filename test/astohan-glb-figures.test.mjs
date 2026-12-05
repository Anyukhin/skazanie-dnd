import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { AnimationMixer, Box3, Group, Vector3 } from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { compileClientModules } from './kit/client-ts.mjs'

const { modules: [{ astohanGlbHitJoints, prepareAstohanGlb }] } = await compileClientModules(['src/astohan-glb-figures.ts'])
const manifest = JSON.parse(readFileSync(new URL('../public/assets/models/manifest.json', import.meta.url)))
const lowDragon = '/assets/models/cethiel/dragon-15190f872082e85af253/dragon.glb'

async function load(key) {
  const url = key === 'astohan-red-dragon' ? lowDragon : manifest.models.find((entry) => entry.key === key).url
  const bytes = readFileSync(new URL('../public' + url, import.meta.url))
  const previousSelf = globalThis.self
  const previousCreateImageBitmap = globalThis.createImageBitmap
  globalThis.self = globalThis
  globalThis.createImageBitmap = async () => ({ width: 4, height: 4, close() {} })
  try {
    const { scene, animations } = await new GLTFLoader().parseAsync(Uint8Array.from(bytes).buffer, '')
    return { root: new Group().add(scene), clips: animations }
  } finally {
    if (previousSelf === undefined) delete globalThis.self
    else globalThis.self = previousSelf
    if (previousCreateImageBitmap === undefined) delete globalThis.createImageBitmap
    else globalThis.createImageBitmap = previousCreateImageBitmap
  }
}

function sample(root, clip, time, snapshot) {
  const mixer = new AnimationMixer(root)
  const action = mixer.clipAction(clip).play()
  action.paused = true
  action.time = time
  mixer.update(0)
  root.updateMatrixWorld(true)
  const result = snapshot()
  action.stop()
  mixer.uncacheRoot(root)
  return result
}

test('Попадание двигает конечности GLB, начинается и заканчивается родной стойкой', async () => {
  const figures = {
    spider: ['FrontLeg3L', 'BackLeg3R'],
    rat: ['FrontLowLegR', 'Tail7'],
    'skeleton-quaternius': ['RDownLeg001_end', 'LDownLeg001_end'],
    dragon: ['wing_upper_L', 'tail3'],
    'astohan-red-dragon': ['wing_upper_L', 'tail3'],
  }
  for (const [key, ends] of Object.entries(figures)) {
    const { root, clips } = await load(key)
    const snapshot = () => ends.map((name) => root.getObjectByName(name).getWorldPosition(new Vector3()))
    const rest = snapshot()
    const idle = sample(root, clips.find((clip) => /idle/iu.test(clip.name)), 0, snapshot)
    const prepared = prepareAstohanGlb(root, clips, key)
    assert.deepEqual(prepared.slice(0, -1), clips, key)
    const hit = prepared.at(-1)
    assert.match(hit.name, /hit/iu, key)
    assert.deepEqual(hit.tracks.filter((track) => track.times.length > 1).map((track) => track.name),
      astohanGlbHitJoints(key).map((joint) => `${joint}.quaternion`), key)
    assert.deepEqual(snapshot(), rest, key)
    for (const time of [0, hit.duration]) {
      sample(root, hit, time, snapshot).forEach((point, i) => assert.ok(point.distanceTo(idle[i]) < 1e-5, key))
    }
    const peak = sample(root, hit, hit.duration * .22, snapshot)
    peak.forEach((point, i) => {
      assert.ok(point.distanceTo(idle[i]) / idle[0].distanceTo(idle[1]) > .04, `${key}: ${ends[i]}`)
    })
    assert.equal(prepareAstohanGlb(root, prepared, key), prepared, key)
  }
})

test('Сетка крысы после объединения сохраняет материалы, треугольники и результат деформации', async () => {
  const { root, clips } = await load('rat')
  const clip = clips.find((item) => /walk/iu.test(item.name))
  const parts = root.getObjectByName('Rat').children
  const drawCount = (part) => part.geometry.index?.count ?? part.geometry.attributes.position.count
  const vertex = (part, index) => part.getVertexPosition(part.geometry.index?.getX(index) ?? index, new Vector3())
    .applyMatrix4(part.matrixWorld)
  const partCounts = new Map()
  const sources = [...parts]
  root.position.set(.16, .24, .4)
  root.rotation.y = .7
  root.scale.setScalar(.35)
  root.updateMatrixWorld(true)
  const bounds = new Box3().setFromObject(root, true)
  const before = sample(root, clip, .54, () => sources.map((part) => {
    const count = drawCount(part)
    const start = partCounts.get(part.material) ?? 0
    partCounts.set(part.material, start + count)
    return { start, count, material: part.material, first: vertex(part, 0), last: vertex(part, count - 1) }
  }))
  assert.equal(parts.length, 50)
  prepareAstohanGlb(root, clips, 'rat')
  assert.equal(parts.length, 2)
  assert.ok(bounds.equals(new Box3().setFromObject(root, true)))
  const batches = new Map(parts.map((part) => [part.material, part]))
  for (const [material, count] of partCounts) assert.equal(drawCount(batches.get(material)), count)
  sample(root, clip, .54, () => {
    for (const { start, count, material, first, last } of before) {
      const batch = batches.get(material)
      assert.ok(vertex(batch, start).distanceTo(first) < 1e-6)
      assert.ok(vertex(batch, start + count - 1).distanceTo(last) < 1e-6)
    }
  })
})
