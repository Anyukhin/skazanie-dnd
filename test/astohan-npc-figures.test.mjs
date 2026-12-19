import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import test from 'node:test'
import * as THREE from 'three'

import { compileClientModules } from './kit/client-ts.mjs'

const { modules: [figures, models] } = await compileClientModules(['src/astohan-npc-figures.ts', 'src/actor-models.ts'])
const manifest = JSON.parse(readFileSync(new URL('../public/assets/models/manifest.json', import.meta.url), 'utf8'))

function actor() {
  const root = new THREE.Group()
  const head = new THREE.Bone(); head.name = 'Head'
  const spine = new THREE.Bone(); spine.name = 'spine_02'
  const arm = new THREE.Bone(); arm.name = 'lowerarm_r'
  root.add(head, spine, arm)
  return root
}

test('именованные NPC Асстохана получают различимые публичные варианты', () => {
  const cases = [
    ['Король Арес', 'король', 'ares', ['crown', 'mantle-ermine']],
    ['Маршал Ивара Тейн', 'командующая', 'ivara', ['marshal-half-cloak']],
    ['Орен Фаль', 'хранитель Архива', 'oren', ['spectacles-left', 'archive-robe']],
    ['Мира Венн', 'посланница', 'mira', ['rider-braid', 'riding-bow']],
    ['Ломар', 'чародей', 'lomar', ['lomar-long-hair', 'lomar-bronze-robe']],
    ['Ларс', 'перевозчик', 'lars', ['lars-river-vest', 'mooring-rope']],
    ['Тобан', 'мельник', 'toban', ['miller-cap', 'miller-apron']],
    ['Гедрик Сол', 'комендант лагеря', 'gedrik', ['gedrik-grey-hair', 'steel-cuirass', 'gedrik-field-cuff']],
  ]
  for (const [label, archetype, style, parts] of cases) {
    const root = actor()
    assert.equal(figures.applyAstohanNpcFigure(root, { id: 'opaque', label, archetype, kind: 'neutral' }, 'glb'), style)
    for (const part of parts) assert.ok(root.getObjectByName(`astohan-npc-${part}`), `${label}: ${part}`)
    root.traverse(object => { if (object.isMesh) assert.equal(object.userData.board3dPickable, false) })
  }
})

test('восемь костюмов «Семи узлов» применяются лишь к открытым посетителям этой таверны', () => {
  for (const [id, label, archetype, style, base] of [
    ['elsa', 'Эльза', 'хозяйка таверны', 'elva', 'hero-female'],
    ['tim', 'Тим', 'разносчик', 'toban', 'hero-male'],
    ['bor', 'Бор', 'матрос', 'lars', 'hero-male'],
    ['lea', 'Лея', 'шкипер', 'mira', 'hero-female'],
    ['fin', 'Финн', 'рыбак', 'torren', 'hero-male'],
    ['ina', 'Инга', 'парусный мастер', 'ilara', 'hero-female'],
    ['roy', 'Рой', 'гонец', 'marten', 'hero-male'],
    ['gerd', 'Герд', 'смотритель маяка', 'gedrik', 'hero-male'],
  ]) {
    const guest = { id: 'resident-knots-' + id, label, archetype, kind: 'neutral',
      appearance: { version: 1, profile: 'warrior', equipment: 'unknown' } }
    assert.equal(models.resolveModelProfile(guest, manifest).key, base)
    const root = actor()
    assert.equal(figures.applyAstohanNpcFigure(root, guest, 'glb'), style)
    assert.ok(root.getObjectByProperty('isMesh', true))
    for (const change of [{ id: 'other' }, { label: 'Незнакомец' }, { archetype: 'прохожий' },
      { kind: 'hero' }, { appearance: { ...guest.appearance, profile: 'goblin' } }]) {
      assert.equal(figures.applyAstohanNpcFigure(actor(), { ...guest, ...change }, 'glb'), null)
    }
  }
})

test('имя замаскированной фигуры не раскрывает сюжетный стиль', () => {
  const root = actor()
  assert.equal(figures.applyAstohanNpcFigure(root, { id: 'astohan-oren', label: 'Неизвестный', archetype: 'humanoid', kind: 'neutral' }), null)
  assert.equal(root.userData.astohanNpcStyle, undefined)
})

test('роль Трента остаётся профилем древнего дерева', () => {
  assert.equal(figures.astohanNpcStyle({ label: 'Трент', archetype: 'страж Дикого леса' }), 'trent')
  const root = models.createProceduralActorModel({ id: 'opaque', label: 'Трент', archetype: 'страж Дикого леса', kind: 'neutral' })
  try {
    const face = root.getObjectByName('elder-tree-face')
    const eyes = root.getObjectByName('astohan-npc-trent-resin-face')
    assert.equal(eyes?.parent, face)
    assert.equal(root.getObjectByName('astohan-npc-trent-bark-shoulders')?.parent, face)
    const front = new THREE.Box3().setFromObject(eyes).getCenter(new THREE.Vector3())
    assert.ok(front.z > face.getWorldPosition(new THREE.Vector3()).z, 'смола направлена по +Z')
  } finally { root.dispose() }
})

test('Каэлан получает всадника, коня и призрачную голову', () => {
  const root = actor()
  assert.equal(figures.applyAstohanNpcFigure(root, { id: 'opaque', label: 'Каэлан Вердант', archetype: 'Дуннахан Замка Забытых Скал', kind: 'neutral' }), 'kaelan')
  assert.ok(root.getObjectByName('kaelan-horse-body'))
  assert.ok(root.getObjectByName('kaelan-floating-head'))
  assert.ok(root.getObjectByName('kaelan-moon-judge'))
  const bounds = new THREE.Box3().setFromObject(root)
  assert.ok(bounds.max.y > 1.5 && bounds.max.x - bounds.min.x < 1.2)
})

test('ростер именованных NPC кампании покрывает все публичные варианты', () => {
  const expected = new Map([
    ['Король Арес', 'ares'], ['Маршал Ивара Тейн', 'ivara'], ['Орен Фаль', 'oren'], ['Мира Венн', 'mira'],
    ['Ломар', 'lomar'], ['Каэлан Вердант', 'kaelan'], ['Саргат', 'sargat'], ['Ларс', 'lars'], ['Тобан', 'toban'], ['Гедрик Сол', 'gedrik'], ['Трент', 'trent'],
  ])
  for (const [label, style] of expected) assert.equal(figures.astohanNpcStyle({ label, archetype: '' }), style)
})

test('частичные совпадения имён и общая роль не раскрывают чужой NPC', () => {
  assert.equal(figures.astohanNpcStyle({ label: 'Земира', archetype: 'жительница' }), null)
  assert.equal(figures.astohanNpcStyle({ label: 'Случайный мельник', archetype: 'мельник' }), null)
  assert.equal(figures.applyAstohanNpcFigure(actor(), { id: 'masked', label: 'Неизвестный', archetype: 'король', kind: 'neutral' }), null)
  assert.equal(figures.applyAstohanNpcFigure(actor(), { id: 'hero', label: 'Король Арес', archetype: 'король', kind: 'hero' }), null)
})

test('аксессуары NPC прикреплены к костям, а габарит остаётся миниатюрным', () => {
  const root = actor()
  figures.applyAstohanNpcFigure(root, { id: 'npc', label: 'Король Арес', archetype: 'король', kind: 'neutral' }, 'glb')
  assert.equal(root.getObjectByName('astohan-npc-crown')?.parent?.name, 'Head')
  assert.equal(root.getObjectByName('astohan-npc-cape')?.parent?.name, 'spine_02')
  const bounds = new THREE.Box3().setFromObject(root)
  const crown = new THREE.Box3().setFromObject(root.getObjectByName('astohan-npc-crown'))
  assert.ok(crown.max.y < 1.93, 'зубцы венца не вытягивают силуэт головы')
  const plate = root.getObjectByName('astohan-npc-royal-breastplate')
  assert.equal(plate.parent.name, 'spine_02')
  const chest = new THREE.Box3().setFromObject(plate)
  assert.ok(chest.min.z < -.1 && chest.max.z > .1, 'кираса охватывает корпус спереди и со спины')
  assert.ok(bounds.max.y < 2.3 && bounds.max.x - bounds.min.x < 1.4)
})

test('Ивара и Мира выбирают женскую базу, ручной ключ остаётся приоритетом', () => {
  assert.equal(figures.astohanNpcModelKey({ kind: 'neutral', label: 'Маршал Ивара Тейн', archetype: 'командующая гарнизоном' }), 'hero-female')
  assert.equal(figures.astohanNpcModelKey({ kind: 'neutral', label: 'Мира Венн', archetype: 'посланница' }), 'hero-female')
  assert.equal(figures.astohanNpcModelKey({ kind: 'neutral', label: 'Мира Венн', archetype: 'посланница' }), 'hero-female')
})

test('дворовые NPC проходят через настоящую GLB-ветку с костюмами на костях', async () => {
  const previousSelf = globalThis.self
  const previousCreateImageBitmap = globalThis.createImageBitmap
  globalThis.self = globalThis
  globalThis.createImageBitmap = async () => ({ width: 4, height: 4, close() {} })
  try {
    const cases = [
      ['Король Арес', 'hero-male', 'astohan-npc-crown'],
      ['Маршал Ивара Тейн', 'hero-female', 'astohan-npc-marshal-half-cloak'],
      ['Орен Фаль', 'hero-male', 'astohan-npc-spectacles-left'],
      ['Мира Венн', 'hero-female', 'astohan-npc-rider-braid'],
    ]
    for (const [label, modelKey, accessory] of cases) {
      const entry = manifest.models.find((candidate) => candidate.key === modelKey)
      assert.ok(entry?.url, `${label}: GLB manifest`)
      const bytes = readFileSync(join(fileURLToPath(new URL('../public/', import.meta.url)), entry.url.slice(1)))
      const model = await models.createActorModel({
        id: `glb-${label}`,
        label,
        kind: 'neutral',
        archetype: 'humanoid',
      }, {
        manifest,
        fetcher: async () => new Response(bytes, { status: 200, headers: { 'content-type': 'model/gltf-binary' } }),
      })
      try {
        assert.equal(model.source, 'glb', `${label}: production source`)
        assert.equal(model.modelKey, modelKey, `${label}: public model choice`)
        const part = model.getObjectByName(accessory)
        assert.ok(part, `${label}: accessory`)
        assert.ok(part.parent?.isBone, `${label}: accessory must follow a GLB bone`)
        if (label === 'Король Арес') {
          const crown = new THREE.Box3().setFromObject(part, true)
          const hair = new THREE.Box3().setFromObject(model.getObjectByName('Hair_SimpleParted'), true)
          assert.ok(crown.min.y < hair.max.y && crown.max.y > hair.max.y, 'венец сидит на волосах')
          for (const [side, suffix] of [['left', 'l'], ['right', 'r']]) {
            assert.equal(model.getObjectByName(`astohan-npc-${side}-sleeve`).parent.name, 'upperarm_' + suffix)
            assert.equal(model.getObjectByName(`astohan-npc-${side}-bracer`).parent.name, 'lowerarm_' + suffix)
          }
        }
        const costume = name => model.getObjectByName('astohan-npc-' + name)
        const garments = label === 'Орен Фаль' ? ['archive-robe']
          : ['left-breeches', 'right-breeches', 'left-greave', 'right-greave', label === 'Король Арес' ? 'royal-basque' : 'coat-belt']
        for (const name of garments) {
          const garment = costume(name)
          assert.equal(garment.skeleton, model.getObjectByName('Body').skeleton, label + ' / ' + name)
          const weights = garment.geometry.getAttribute('skinWeight')
          for (let i = 0; i < weights.count; i++) {
            const row = new THREE.Vector4().fromBufferAttribute(weights, i).toArray()
            assert.ok(row.every(w => w >= 0) && Math.abs(row.reduce((a, b) => a + b) - 1) < 1e-5,
              label + ' / ' + name + ' / ' + i)
          }
        }
        if (modelKey === 'hero-female') {
          const normals = model.getObjectByName('Head_Face').geometry.getAttribute('normal')
          const normal = new THREE.Vector3()
          for (let i = 0; i < normals.count; i++) {
            assert.ok(normal.fromBufferAttribute(normals, i).length() > .9, 'рельеф лица сохраняет освещение')
          }
          assert.equal(costume('left-pauldron').parent.name, 'upperarm_l')
          assert.equal(costume('right-vambrace').parent.name, 'lowerarm_r')
        }
        for (const pose of ['idle', 'walk', 'attack']) {
          model.setPose(pose, pose === 'attack' ? .46 : .30)
          model.update(.001)
          model.updateMatrixWorld(true)
          const box = part => new THREE.Box3().setFromObject(part, true)
          if (label === 'Маршал Ивара Тейн') {
            assert.equal(costume('signal-horn').parent.name, 'hand_r')
            const finger = model.getObjectByName('middle_02_r').getWorldPosition(new THREE.Vector3())
            assert.ok(box(costume('signal-horn')).distanceToPoint(finger) < .025, 'рог в кисти / ' + pose)
          }
          if (label === 'Мира Венн') {
            assert.ok(box(costume('bow-sling')).intersectsBox(box(costume('riding-bow'))), 'лук на перевязи / ' + pose)
          }
          if (label !== 'Орен Фаль') {
            for (const side of ['left', 'right']) {
              assert.ok(box(costume(side + '-greave')).intersectsBox(box(costume(side + '-breeches'))),
                label + ' / колено / ' + pose)
            }
          }
        }
        model.setPose('idle', .12)
        model.update(.001)
        model.updateMatrixWorld(true)
        const bounds = new THREE.Box3().setFromObject(model)
        assert.ok(bounds.max.y > bounds.min.y && bounds.min.y >= -.001, `${label}: finite GLB bounds`)
      } finally {
        model.dispose()
      }
    }
  } finally {
    if (previousSelf === undefined) delete globalThis.self
    else globalThis.self = previousSelf
    if (previousCreateImageBitmap === undefined) delete globalThis.createImageBitmap
    else globalThis.createImageBitmap = previousCreateImageBitmap
  }
})

test('костюм торговца и трактирщика на костях настоящего GLB и встроенной фигуры', async () => {
  const entry = manifest.models.find(item => item.key === 'hero-male')
  const bytes = readFileSync(new URL('../public' + entry.url, import.meta.url))
  const loader = new (await import('three/examples/jsm/loaders/GLTFLoader.js')).GLTFLoader()
  loader.register(() => ({ name: 'test-no-textures', loadTexture: () => Promise.resolve(new THREE.Texture()) }))
  const options = { manifest, loader, fetcher: async () => new Response(bytes) }
  for (const [role, costume] of [['странствующий торговец припасами', 'merchant-cloak'], ['трактирщица', 'innkeeper-apron']]) {
    const input = {
      id: 'opaque', label: 'Собеседник', archetype: role, kind: 'neutral',
      appearance: { version: 2, profile: 'warrior', equipment: 'unarmed', loadout: {} },
    }
    for (const source of ['glb', 'procedural']) {
      const actor = source === 'glb' ? await models.createActorModel(input, options) : models.createProceduralActorModel(input, manifest)
      try {
        assert.equal(actor.source, source)
        const coat = actor.getObjectByName('astohan-npc-' + costume)
        assert.ok(coat, role + ' / ' + source)
        assert.equal(coat.parent.name, source === 'glb' ? 'spine_02' : 'rig-torso')
        assert.equal(coat.userData.board3dPickable, false)
        assert.equal(Boolean(actor.getObjectByName('astohan-npc-merchant-satchel')), costume === 'merchant-cloak')
        for (const pose of ['idle', 'walk', 'hit']) {
          actor.setPose(pose, .38)
          actor.updateMatrixWorld(true)
          const box = new THREE.Box3().setFromObject(coat)
          assert.ok(box.min.y > 0 && box.max.y < 1.6 && box.max.x - box.min.x < 1, role + ' / ' + pose)
        }
      } finally { actor.dispose() }
    }
  }
})

test('костюм определяется только открытой ролью нейтрального персонажа и уступает особой внешности', () => {
  const input = { id: 'merchant', label: 'Мартен', archetype: 'торговец', kind: 'neutral' }
  for (const patch of [
    { archetype: 'незнакомец' }, { kind: 'hero' }, { kind: 'enemy' }, { modelKey: 'hero-male' },
    { label: 'Король Арес' }, { appearance: { version: 1, profile: 'goblin', equipment: 'unknown' } },
  ]) {
    const actor = models.createProceduralActorModel({ ...input, ...patch }, manifest)
    try { assert.equal(actor.getObjectByName('astohan-npc-merchant-cloak'), undefined) }
    finally { actor.dispose() }
  }
})

test('те же четыре NPC проходят процедурную ветку и сохраняют отдельные силуэты', () => {
  const cases = [
    ['Король Арес', 'astohan-npc-crown'],
    ['Маршал Ивара Тейн', 'astohan-npc-marshal-half-cloak'],
    ['Орен Фаль', 'astohan-npc-spectacles-left'],
    ['Мира Венн', 'astohan-npc-rider-braid'],
  ]
  for (const [label, accessory] of cases) {
    const model = models.createProceduralActorModel({
      id: `procedural-${label}`,
      label,
      kind: 'neutral',
      archetype: 'humanoid',
    }, manifest)
    try {
      assert.equal(model.source, 'procedural', `${label}: procedural source`)
      assert.equal(model.getObjectByName(accessory)?.userData.board3dPickable, false, `${label}: accessory pickability`)
      if (label === 'Король Арес') {
        const head = model.getObjectByName('head-shape').parent
        assert.equal(model.getObjectByName('astohan-npc-royal-gaze').parent, head)
        assert.equal(model.getObjectByName('astohan-npc-royal-beard').parent, head)
      }
      const bounds = new THREE.Box3().setFromObject(model)
      assert.ok(bounds.max.y > 1.1, `${label}: procedural height ${bounds.max.y}`)
      assert.ok(bounds.min.y >= -.001, `${label}: procedural floor ${bounds.min.y}`)
      assert.ok(bounds.max.x - bounds.min.x < 3, `${label}: procedural width ${bounds.max.x - bounds.min.x}`)
    } finally {
      model.dispose()
    }
  }
})
