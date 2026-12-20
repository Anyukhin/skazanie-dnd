import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { Group, Vector3 } from 'three'
import { compileClientModules } from './kit/client-ts.mjs'

const { modules: [{ styleKey }, { portraitCache }, { mountStyles, styleBase, styleBounds }, { previewInput, showHero }, models] } =
  await compileClientModules([
    'src/character-creation/StylePreview.tsx', 'src/character-creation/portrait-cache.ts',
    'src/character-creation/style-model.ts', 'src/character-creation/hero-scene.ts', 'src/actor-models.ts',
  ])
const manifest = JSON.parse(readFileSync(new URL('../public/assets/models/manifest.json', import.meta.url)))
const look = {
  version: 1, heightCm: 170, face: 'angular', build: 'slim', hair: 'short', beard: 'none',
  skinTone: 'bronze', hairColor: 'copper', eyeColor: 'blue',
}

test('при отключённом WebGL редактор и миниатюры переходят к запасному виду до запуска Three', () => {
  const canvas = { getContext: () => null }
  for (const size of [undefined, 192]) {
    assert.throws(() => showHero(canvas, new AbortController().signal, size), /WebGL недоступен/u)
  }
})

test('рост и выбор в том же ряду не сбрасывают снимки, черты героя и соседний ряд меняют их', () => {
  const props = { feature: 'hair', speciesId: 'human', classId: 'fighter', look }
  const braid = hero => styleKey({ ...props, look: { ...hero, hair: 'braid' } })
  assert.equal(braid(look), braid({ ...look, heightCm: 185, hair: 'swept' }))
  for (const patch of [{ beard: 'short' }, { skinTone: 'honey' }, { hairColor: 'black' },
    { eyeColor: 'red' }, { face: 'oval' }, { build: 'sturdy' }]) {
    assert.notEqual(braid(look), braid({ ...look, ...patch }))
  }
  for (const patch of [{ speciesId: 'tiefling' }, { classId: 'wizard' }, { feature: 'beard' }]) {
    assert.notEqual(styleKey(props), styleKey({ ...props, ...patch }))
  }
})

test('очередь снимает устаревшие заявки до кадра, сообщает об отказе и ограничивает размер кэша', async () => {
  const frames = [], result = []
  let release, unsubscribe
  const done = new Promise(resolve => { release = resolve })
  const queue = portraitCache(async signal => {
    signal.addEventListener('abort', release)
    return async id => { frames.push(id); return id === 'empty' ? 'data:,' : id }
  }, 2, async () => unsubscribe())
  const add = id => queue.subscribe(id, id, url => result.push(url), () => result.push('error'))
  unsubscribe = add('old')
  for (const key of ['first', 'empty', 'second', 'third']) add(key)
  await done
  assert.deepEqual(frames, ['first', 'empty', 'second', 'third'])
  assert.deepEqual(result, ['first', 'error', 'second', 'third'])
  assert.equal(queue.get('first'), undefined)
  assert.equal(queue.get('empty'), undefined)
  assert.equal(queue.get('second'), 'second')
})

test('при переходе между вариантами холст один, при выходе освобождается, при возврате остаются кадры', async () => {
  const studios = []
  const cache = portraitCache(async signal => {
    studios.push(signal)
    return async id => id
  })
  const request = id => new Promise(resolve => cache.subscribe(id, id, resolve))
  const hair = cache.retain()
  const beard = cache.retain()
  await request('coils')
  hair()
  await request('moustache')
  assert.equal(studios.length, 1)
  assert.equal(studios[0].aborted, false)
  beard()
  assert.equal(studios[0].aborted, true)
  const reopened = cache.retain()
  assert.equal(await request('coils'), 'coils')
  assert.equal(studios.length, 1)
  await request('short')
  reopened()
  assert.equal(studios[1].aborted, true)
})

// Сопоставляем с отдельной фигуркой редактора, в том числе скиннинг сетки
// бороды. Одинаковое имя узла ещё не означает одинаковую форму или окраску.
function geometry(model) {
  model.updateMatrixWorld(true)
  const shapes = {}
  const point = new Vector3()
  model.traverseVisible(mesh => {
    if (!mesh.isMesh || !/^(Head_|Hair_|hero-)/u.test(mesh.name)) return
    const hash = createHash('sha256')
    const { position, color } = mesh.geometry.attributes
    if (color) hash.update(color.array)
    const vertices = new Float32Array(position.count * 3)
    for (let i = 0; i < position.count; i++) {
      mesh.getVertexPosition(i, point).applyMatrix4(mesh.matrixWorld).toArray(vertices, i * 3)
    }
    assert.ok(!shapes[mesh.name], mesh.name)
    shapes[mesh.name] = [mesh.material.color.getHex(), hash.update(vertices).digest('hex')]
  })
  return shapes
}

test('повторная примерка на одном GLB совпадает с центральной фигуркой для каждой причёски и бороды', async t => {
  const previous = { self: globalThis.self, createImageBitmap: globalThis.createImageBitmap }
  globalThis.self = globalThis
  globalThis.createImageBitmap = async () => ({ width: 4, height: 4, close() {} })
  t.after(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete globalThis[key]
      else globalThis[key] = value
    }
  })
  async function make(customization) {
    const actor = await models.createActorModel(previewInput('rogue', 'tiefling', [], customization), {
      manifest, height: 1.3, fetcher: async url => new Response(readFileSync(new URL('../public' + url, import.meta.url))),
    })
    assert.equal(actor.source, 'glb')
    await actor.equipmentReady
    actor.setPose('idle', .12)
    actor.update(.001)
    return actor
  }
  const base = await make(styleBase(look))
  t.after(() => base.dispose())
  const choose = mountStyles(base)
  const figure = new Group()
  figure.add(base)
  for (const [hair, beard] of [
    ['swept', 'short'], ['braid', 'braided'], ['short', 'long'], ['bald', 'none'],
    ['long', 'moustache'], ['crest', 'none'], ['swept', 'long'], ['braid', 'braided'],
  ]) {
    const variant = { ...look, hair, beard }
    choose(variant)
    const reference = await make(variant)
    try {
      figure.rotation.y = 0
      figure.updateMatrixWorld(true)
      assert.deepEqual(geometry(base), geometry(reference), hair + ' / ' + beard)
      figure.rotation.y = 39 * Math.PI / 180
      const box = styleBounds(figure, 'beard')
      assert.ok(box.getSize(new Vector3()).y > .21)
      assert.ok(box.getSize(new Vector3()).y < .55)
      if (beard === 'long') assert.ok(styleBounds(figure, 'hair').min.y > box.min.y)
    } finally { reference.dispose() }
  }
})
