import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import * as THREE from 'three'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { compileClientModules } from './kit/client-ts.mjs'

const { modules: [{ AlarmBell, alarmGuides, alarmRang, alarmTransition }, { combatDistanceFeet }, { createAlarmBell, alarmLabelPosition }] } =
  await compileClientModules(['src/AlarmBellPanel.tsx', 'src/world-combat-measures.ts', 'src/alarmBell.ts'], { args: ['--resolveJsonModule'] })

test('Рында остаётся у рамы и не заходит под инициативу, мини-карту, портрет или ленту', () => {
  const boxes = [
    { left: 470, top: 10, right: 680, bottom: 76 },
    { left: 970, top: 68, right: 1120, bottom: 260 },
    { left: 12, top: 64, right: 100, bottom: 152 },
    { left: 0, top: 650, right: 1150, bottom: 820 },
  ]
  for (const [x, y] of [[450, 15], [974, 152], [90, 112], [590, 679]]) {
    const area = alarmLabelPosition(x, y, 190, 30, 1150, 820, boxes)
    assert.ok(area)
    assert.ok(boxes.every(box => area.left >= box.right || area.right <= box.left || area.top >= box.bottom || area.bottom <= box.top))
  }
  assert.equal(alarmLabelPosition(450, -1, 190, 30, 1150, 820, boxes), undefined)
})

test('На обеих досках выбор охватывает раму сбоку и сверху, не захватывает соседнюю клетку', () => {
  for (const unit of [1, 1.524]) {
    const scene = new THREE.Scene()
    const bell = createAlarmBell(scene, unit)
    const center = new THREE.Vector3(3, 0, 7)
    const focus = center.clone().add(new THREE.Vector3(0, .9 / unit, 0))
    const button = { offsetWidth: 190, offsetHeight: 30, dataset: {}, style: {}, setAttribute() {}, remove() {}, addEventListener(_, fn) { this.click = fn } }
    const host = {
      ownerDocument: { createElement: () => button, querySelectorAll: () => [] },
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 1280, height: 720 }), append() {},
    }
    let selections = 0
    bell.sync(center)
    for (const angle of [[0, 5, .01], [-4, 1, 0], [1, 2, -3]]) {
      const camera = new THREE.PerspectiveCamera(60, 16 / 9, .01, 100)
      camera.position.copy(focus).add(new THREE.Vector3(...angle))
      camera.lookAt(focus)
      camera.updateMatrixWorld()
      const ray = new THREE.Raycaster()
      ray.setFromCamera(new THREE.Vector2(), camera)
      assert.ok(bell.hit(ray.ray))
      bell.project(host, camera, 1280, 720, false, () => { selections++ })
      assert.equal(button.hidden, false)
      assert.equal(button.textContent, 'Тревога со 2-го раунда')
      button.click({ stopPropagation() {} })
      bell.project(host, camera, 1280, 720, true, () => {})
      assert.equal(button.hidden, true)
    }
    assert.equal(selections, 3)
    const beside = focus.clone().add(new THREE.Vector3(1.524 / unit, 0, 0))
    assert.equal(bell.hit(new THREE.Ray(beside, new THREE.Vector3(0, -1, 0))), false)
    bell.sync()
    assert.equal(bell.hit(new THREE.Ray(focus, new THREE.Vector3(0, -1, 0))), false)
    assert.equal(button.hidden, true)
    bell.dispose()
    assert.equal(scene.children.length, 0)
  }
})

function scene(status = 'armed') {
  return {
    sessionCode: 'wharf', players: [{ id: 'hero', hp: 8, x: 1, y: 1 }],
    enemies: [{ id: 'guard', name: 'Страж причала' }],
    mechanics: { combat: {
      active: true, initiative: [{ actor_id: 'guard', total: 17 }],
      alarm: { x: 3.048, z: 1.524, anchor: { x: 2, y: 1 }, prop_id: 'alarm-rope', watchman_id: 'guard', status },
    } },
  }
}

function panel(state, props = {}) {
  return renderToStaticMarkup(createElement(AlarmBell, {
    state, actorId: 'hero', actionReady: true, clearPath: true,
    distanceFeet: (a, b) => combatDistanceFeet(a, b, {}, () => 1),
    ...props,
  }))
}

test('Верёвка доступна на границе досягаемости, за её пределами и без действия есть объяснение', () => {
  const state = scene()
  assert.match(panel(state), /Страж причала · инициатива 17/)
  assert.match(panel(state), /Перерезать верёвку/)
  assert.doesNotMatch(panel(state), /disabled/)
  assert.match(panel(state, { actionReady: false }), /Действие уже потрачено.*disabled/)
  assert.match(panel(state, { actorId: null }), /Нужен ход.*disabled/)
  assert.match(panel(state, { clearPath: false }), /преграждён.*disabled/)
  state.mechanics.conditions = { hero: [{ id: 'stunned' }] }
  assert.match(panel(state), /не может действовать.*disabled/)
  state.mechanics.conditions = { hero: [{ id: 'prone' }] }
  assert.doesNotMatch(panel(state), /disabled/)
  state.players[0].y = 0
  assert.match(panel(state), /Подойдите на 1,52 м.*disabled/)
  delete state.mechanics.combat.alarm.watchman_id
  assert.doesNotMatch(panel(state), /Страж причала|инициатива 17/)
})

test('У рынды нет повторного действия, после боя снимается и метка', () => {
  for (const [status, message] of [['cut', 'Верёвка перерезана'], ['rung', 'два стражника'], ['stopped', 'Дозорный повержен']]) {
    const state = scene(status)
    assert.ok(panel(state).includes(message))
    assert.doesNotMatch(panel(state), /Перерезать верёвку/)
    assert.match(panel(state), /Закрыть · Esc/)
    assert.deepEqual(alarmGuides(state), { alarm: [{ x: 3.048, z: 1.524 }], alarmStatus: status })
    state.mechanics.combat.active = false
    assert.deepEqual(alarmGuides(state), {})
    assert.equal(panel(state), '')
  }
})

test('Звон возникает только при переходе в тревогу в той же партии', () => {
  const armed = alarmTransition(scene())
  const rung = alarmTransition(scene('rung'))
  assert.equal(alarmRang(armed, rung), true)
  assert.equal(alarmRang(undefined, rung), false)
  assert.equal(alarmRang(rung, rung), false)
  assert.equal(alarmRang(armed, { ...rung, session: 'other' }), false)
  assert.equal(alarmRang(armed, alarmTransition(scene('cut'))), false)
  const manifest = JSON.parse(readFileSync('public/assets/audio/combat/manifest.json', 'utf8'))
  assert.ok(manifest.clips[manifest.actions['alarm:bell'][0]].url)
})
