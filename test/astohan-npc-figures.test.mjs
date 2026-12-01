import assert from 'node:assert/strict'
import test from 'node:test'
import * as THREE from 'three'

import { compileClientModules } from './kit/client-ts.mjs'

const { modules: [figures, models] } = await compileClientModules(['src/astohan-npc-figures.ts', 'src/actor-models.ts'])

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
  assert.ok(crown.max.y > 1.96, 'венец выступает над волосами базовой модели')
  assert.ok(bounds.max.y < 2.3 && bounds.max.x - bounds.min.x < 1.4)
})

test('Ивара и Мира выбирают женскую базу, ручной ключ остаётся приоритетом', () => {
  assert.equal(figures.astohanNpcModelKey({ kind: 'neutral', label: 'Маршал Ивара Тейн', archetype: 'командующая гарнизоном' }), 'hero-female')
  assert.equal(figures.astohanNpcModelKey({ kind: 'neutral', label: 'Мира Венн', archetype: 'посланница' }), 'hero-female')
  assert.equal(figures.astohanNpcModelKey({ kind: 'neutral', label: 'Мира Венн', archetype: 'посланница' }), 'hero-female')
})
