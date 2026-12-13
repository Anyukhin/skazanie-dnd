import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import * as THREE from 'three'
import { compileClientModules } from './kit/client-ts.mjs'
import { deserializeTacticalMap, serializeTacticalMap, setCell } from '../server/tactical-map.mjs'

const { modules: [council, scene3d, client, prologue] } = await compileClientModules([
  'src/astohan-council.ts', 'src/board3d-scene.ts', 'src/tactical-map-client.ts', 'src/astohan-prologue.ts',
])
const raw = JSON.parse(readFileSync(new URL('../data/authored-location-maps-v1.json', import.meta.url), 'utf8'))
  .maps.find(m => m.locationId === 'astohan-stormberg')

function gallery(hidden = []) {
  const map = deserializeTacticalMap(raw)
  for (let y = 2; y < 14; y++) for (let x = 7; x < 17; x++) {
    setCell(map, x, y, { revealed: !hidden.includes(x + ',' + y) })
  }
  return client.decodeTacticalMap(serializeTacticalMap(map))
}

function opening() {
  return {
    scene: { turn: 1 },
    players: [{ id: 'hero', hp: 16, x: 9, y: 9 }],
    scene_npcs: [{ id: 'astohan-ares', stance: 'neutral', alive: true, x: 13, y: 5 }],
    worldMemory: { quests: [{ id: 'quest:astohan-crown-report', status: 'offered' }] },
    scene_dialogues: { 'astohan-ares': { options: [{ id: 'task', asked: false }] } },
  }
}

test('Арес обращается к готовому герою только до решения по первому поручению', () => {
  const map = gallery()
  const canPlay = (state, board = map, combat = false) => council.canShowAudience(state, board, 'hero', combat)
  assert.equal(canPlay(opening()), true)
  assert.equal(canPlay(opening(), map, true), false)
  assert.equal(canPlay(opening(), gallery(['13,5'])), false)
  assert.equal(canPlay(opening(), { ...map, props: [] }), false)
  assert.equal(canPlay(opening(), { ...map, locationId: 'other' }), false)
  for (const change of [
    s => { s.players[0].characterSetupRequired = true },
    s => { s.players[0].characterSetupStage = 'leveling' },
    s => { s.scene_npcs[0].stance = 'hostile' },
    s => { s.scene_npcs[0].alive = false },
    s => { s.scene.turn++ },
    s => { s.worldMemory.quests[0].status = 'active' },
    s => { s.scene_dialogues['astohan-ares'].options[0].asked = true },
    s => { delete s.scene_dialogues },
  ]) {
    const state = opening()
    change(state)
    assert.equal(canPlay(state), false)
  }
})

test('пролог открывается лишь в начале Асстохана, до первой аудиенции и один раз для игрока', () => {
  const state = opening()
  const map = deserializeTacticalMap(raw)
  for (const actor of [...state.players, ...state.scene_npcs]) setCell(map, actor.x, actor.y, { revealed: true })
  state.scene.map = serializeTacticalMap(map)
  state.sessionCode = 'ROOM'
  state.campaignConcept = { world_template_id: 'astohan-plains' }
  const seen = new Set()
  const start = () => prologue.canStartPrologue(state, 'hero', key => seen.has(key), 'skazanie-prologue:ROOM:player')
  assert.equal(start(), true)
  seen.add('skazanie-prologue:ROOM:other')
  assert.equal(start(), true)
  seen.add('skazanie-prologue:ROOM:player')
  assert.equal(start(), false)
  seen.clear()
  seen.add('skazanie-audience:ROOM:hero')
  assert.equal(start(), false)
  seen.clear()
  state.scene.turn++
  assert.equal(start(), false)
  state.scene.turn = 1
  state.campaignConcept.world_template_id = 'other'
  assert.equal(start(), false)
})

test('на обычном экране пролог идёт 57 секунд, на длинном тексте сохраняет читаемую скорость', () => {
  const wide = prologue.prologueScroll(464, 1145)
  assert.equal(wide.duration, 57_000)
  const long = prologue.prologueScroll(360, 2500)
  assert.ok(long.duration > wide.duration)
  assert.ok(Math.abs(long.distance / long.duration * 1000 - 37.5) < 0.001)
  assert.ok(long.start - long.distance + 2500 < 360)
})

test('архивист, посланница и маршал смотрят через стол, Арес обращён к героям', () => {
  const map = gallery()
  for (const [id, y] of [['oren', 10], ['mira', 8], ['ivara', 9], ['ares', 5]]) {
    const npc = { id: 'astohan-' + id, x: 13, y, kind: 'neutral' }
    const angle = council.councilFacing(map, npc, false)
    assert.ok(Math.sin(angle) < -.5)
    assert.equal(Math.cos(angle) > 0, id === 'ares')
    assert.equal(council.councilFacing(map, { ...npc, defeated: true }, false), undefined)
    assert.equal(council.councilFacing({ ...map, props: [] }, npc, false), undefined)
  }
  const hero = { ...opening().players[0], kind: 'hero' }
  assert.ok(Math.sin(council.councilFacing(map, hero, true)) > 0)
  assert.equal(council.councilFacing(map, hero, false), undefined)
})

test('витраж освещает стол только в раскрытой галерее с включённым светом', () => {
  const light = (hidden, options = {}) => {
    const scene = scene3d.createBoard3DScene(gallery(hidden), options)
    try { return scene.group.getObjectByName('gallery-bounce')?.intensity ?? 0 }
    finally { scene.dispose() }
  }
  assert.ok(light([]) > light([], { darkness: .95 }))
  assert.equal(light(['12,2']), 0, 'скрыто окно')
  assert.equal(light(['12,5']), 0, 'скрыт след на полу')
  assert.equal(light([], { lighting: false }), 0)
  assert.equal(light([], { landscapeDetail: 'minimal' }), 0)
})

test('ковёр обходит туман, витражи не перехватывают выбор и уходят со стороны камеры', () => {
  const map = gallery(['9,4', '10,2'])
  map.props.find(prop => prop.id === 'war-table').interactive = true
  const scene = scene3d.createBoard3DScene(map)
  try {
    const carpet = scene.group.getObjectByName('council-carpet')
    const windows = scene.group.getObjectByName('gallery-windows')
    assert.equal(carpet.geometry.attributes.position.count, 41 * 6)
    assert.equal(windows.getObjectsByProperty('name', 'gallery-bay').length, 4)
    const targets = scene.getPropPickTargets()
    assert.ok(targets.some(t => t.propId === 'war-table'))
    assert.ok(targets.every(t => !t.object.getObjectByName('council-carpet') && !t.object.getObjectByName('gallery-windows')))
    const camera = new THREE.OrthographicCamera()
    scene.updatePropVisibility(camera)
    assert.equal(windows.visible, true)
    camera.rotation.y = Math.PI
    scene.updatePropVisibility(camera)
    assert.equal(windows.visible, false)
  } finally { scene.dispose() }
})
