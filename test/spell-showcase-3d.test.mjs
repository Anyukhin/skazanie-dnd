import assert from 'node:assert/strict'
import test from 'node:test'
import { createTacticalMap, serializeTacticalMap, setCell } from '../server/tactical-map.mjs'
import { compileClientModules } from './kit/client-ts.mjs'

const { modules: [showcase, board3d, mapClient] } = await compileClientModules([
  'src/spell-showcase-3d.ts', 'src/board3d-spell-effects.ts', 'src/tactical-map-client.ts',
], { args: ['--resolveJsonModule'] })

const actors = [{ id: 'mage', x: 1, y: 6 }, { id: 'ally', x: 2, y: 6 }, { id: 'foe', x: 6, y: 6 }]

function map(edit = () => {}) {
  const value = createTacticalMap({ width: 12, height: 12, locationId: 'spell-showcase', fill: { passable: true, revealed: true, material: 'stone' } })
  edit(value)
  return mapClient.decodeTacticalMap(JSON.parse(JSON.stringify(serializeTacticalMap(value))))
}

const CUES = {
  'lightning-bolt': { kind: 'burst', actorId: 'mage', targetIds: ['foe'], school: 'evocation', origin: { x: 1, y: 6 }, center: { x: 2, y: 6 }, shape: 'line', originMode: 'self', sizeFeet: 40, targetOutcomes: { foe: 'hit' } },
  'burning-hands': { kind: 'burst', actorId: 'mage', targetIds: [], school: 'evocation', center: { x: 4, y: 6 }, shape: 'cone', originMode: 'self', sizeFeet: 15 },
  'cone-of-cold': { kind: 'burst', actorId: 'mage', targetIds: [], school: 'evocation', center: { x: 4, y: 6 }, shape: 'cone', originMode: 'self', sizeFeet: 30 },
  'cure-wounds': { kind: 'channel', actorId: 'mage', targetId: 'ally', school: 'evocation', channelType: 'healing' },
  'magic-missile': { kind: 'projectile', actorId: 'mage', targetIds: ['foe'], school: 'evocation', projectileCount: 3, targetOutcomes: { foe: 'hit' } },
}
const cue = (spellId, extra = {}) => ({ id: spellId, spellId, durationMs: 900, ...CUES[spellId], ...extra })
const PHASES = Array.from({ length: 41 }, (_, index) => index / 40)

/** Сколько экземпляров слоя сейчас нарисовано: масштаб матрицы не нулевой. */
function drawn(mesh) {
  let count = 0
  for (let index = 0; index < mesh.count; index += 1) {
    const offset = index * 16
    const a = mesh.instanceMatrix.array
    if (Math.hypot(a[offset], a[offset + 1], a[offset + 2]) > 1e-6) count += 1
  }
  return count
}

function visibleParts(effect) {
  if (!effect.group.visible) return 0
  return effect.group.children.reduce((sum, child) => sum + (child.visible === false ? 0 : child.isInstancedMesh ? drawn(child) : 1), 0)
}

test('у пяти образцовых заклинаний свой эффект, и доска берёт именно его', () => {
  const board = map()
  for (const spellId of Object.keys(CUES)) assert.equal(showcase.SHOWCASE_SPELLS[spellId], CUES[spellId].kind, spellId)
  for (const spellId of Object.keys(CUES)) {
    const effect = board3d.createSpellEffect3D(cue(spellId), actors, board)
    assert.ok(effect, spellId)
    assert.equal(effect.group.userData.showcase, spellId)
    assert.equal(effect.group.userData.astohanPrimary === true, spellId === 'magic-missile',
      `${spellId}: у объёмных стрел нет второго залпа на полу`)
    assert.ok(Array.isArray(effect.group.userData.lights), `${spellId}: контракт света`)
    effect.dispose()
  }
  // Чужой вид такта остаётся прежнему пути.
  assert.equal(showcase.createShowcaseSpellEffect3D({ ...cue('cure-wounds'), kind: 'projectile', targetIds: ['ally'], projectileCount: 1 }, actors, board), null)
  assert.equal(showcase.createShowcaseSpellEffect3D({ ...cue('magic-missile'), spellId: 'ray-of-frost' }, actors, board), null)
})

test('эффект виден в полёте, ударе и остатке, числа конечны, к концу всё гаснет', () => {
  const board = map()
  for (const spellId of Object.keys(CUES)) for (const detail of ['full', 'reduced', 'minimal']) {
    const label = `${spellId}/${detail}`
    const effect = showcase.createShowcaseSpellEffect3D(cue(spellId, { detail }), actors, board)
    assert.ok(effect, label)
    for (const phase of PHASES) {
      effect.update(phase)
      for (const child of effect.group.children) {
        if (child.isInstancedMesh) assert.ok(child.instanceMatrix.array.every(Number.isFinite), `${label}@${phase}: матрицы слоя`)
        else assert.ok(Number.isFinite(child.position.x + child.position.y + child.position.z + child.scale.x), `${label}@${phase}: деталь`)
      }
      assert.ok(effect.group.userData.lights.length <= 2, `${label}@${phase}: не больше двух источников света`)
    }
    for (const phase of [.24, .69, .93]) {
      effect.update(phase)
      assert.ok(visibleParts(effect) > 0, `${label}@${phase}: есть что показать`)
    }
    effect.update(1)
    assert.equal(effect.group.visible, false, `${label}: после конца группы нет в кадре`)
    assert.equal(effect.group.userData.lights.length, 0, `${label}: свет погашен`)
    effect.dispose()
    assert.equal(effect.group.parent, null)
  }
})

test('бюджет: слои — InstancedMesh, отрисовок немного, на минимальной детализации света нет', () => {
  const board = map()
  for (const spellId of Object.keys(CUES)) {
    const full = showcase.createShowcaseSpellEffect3D(cue(spellId, { detail: 'full' }), actors, board)
    const minimal = showcase.createShowcaseSpellEffect3D(cue(spellId, { detail: 'minimal' }), actors, board)
    assert.ok(full.group.children.length <= 16, `${spellId}: ${full.group.children.length} отрисовок`)
    assert.ok(full.group.children.some((child) => child.isInstancedMesh), spellId)
    const instances = (effect) => effect.group.children.reduce((sum, child) => sum + (child.isInstancedMesh ? child.count : 0), 0)
    assert.ok(instances(minimal) < instances(full), `${spellId}: экономный уровень легче полного`)
    for (const phase of PHASES) {
      minimal.update(phase)
      assert.equal(minimal.group.userData.lights.length, 0, `${spellId}@${phase}`)
    }
    full.dispose(); minimal.dispose()
  }
})

test('область — по клеткам сервера: клетки такта задают длину разряда, туман отдаёт эффект прежнему пути', () => {
  const cells = [2, 3, 4, 5].map((x) => ({ x, y: 6 }))
  const short = showcase.createShowcaseSpellEffect3D(cue('lightning-bolt', { cells }), actors, map())
  assert.deepEqual(short.group.userData.reach, [5.5, 6.5])
  short.dispose()
  const fogged = map((value) => setCell(value, 4, 6, { revealed: false }))
  assert.equal(showcase.createShowcaseSpellEffect3D(cue('lightning-bolt', { cells }), actors, fogged), null)
  assert.equal(showcase.createShowcaseSpellEffect3D(cue('burning-hands'), actors, map((value) => setCell(value, 3, 6, { revealed: false }))), null)
  // Скрытая цель лечения и стрелы эффекта не выдаёт.
  const hiddenFoe = map((value) => setCell(value, 6, 6, { revealed: false }))
  assert.equal(showcase.createShowcaseSpellEffect3D(cue('magic-missile'), actors, hiddenFoe), null)
  const hiddenAlly = map((value) => setCell(value, 2, 6, { revealed: false }))
  assert.equal(showcase.createShowcaseSpellEffect3D(cue('cure-wounds'), actors, hiddenAlly), null)
})

test('число стрел — из такта, промах проходит мимо без звезды удара', () => {
  const board = map()
  const five = showcase.createShowcaseSpellEffect3D(cue('magic-missile', { projectileCount: 5 }), actors, board)
  assert.equal(five.group.userData.projectiles, 5)
  five.dispose()
  const count = (effect, type) => {
    const layer = effect.group.children.find((child) => child.isInstancedMesh && child.geometry.type === type)
    let peak = 0
    for (const phase of PHASES) { effect.update(phase); peak = Math.max(peak, drawn(layer)) }
    return peak
  }
  const hit = showcase.createShowcaseSpellEffect3D(cue('magic-missile'), actors, board)
  const blocked = showcase.createShowcaseSpellEffect3D(cue('magic-missile', { targetOutcomes: { foe: 'blocked' } }), actors, board)
  // Лучи звезды — слой из четырёхгранных стержней (CylinderGeometry, 4 сегмента).
  const rays = (effect) => effect.group.children.find((child) => child.isInstancedMesh && child.geometry.parameters?.radialSegments === 4)
  const peakRays = (effect) => { let peak = 0; for (const phase of PHASES) { effect.update(phase); peak = Math.max(peak, drawn(rays(effect))) } return peak }
  assert.ok(peakRays(hit) >= 4, 'попадание даёт звезду')
  assert.equal(peakRays(blocked), 0, 'перехваченная стрела звезды не даёт')
  assert.ok(count(hit, 'OctahedronGeometry') >= 1)
  hit.dispose(); blocked.dispose()
})
