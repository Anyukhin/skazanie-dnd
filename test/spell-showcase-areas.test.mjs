import assert from 'node:assert/strict'
import test from 'node:test'
import { createTacticalMap, serializeTacticalMap, setCell } from '../server/tactical-map.mjs'
import { compileClientModules } from './kit/client-ts.mjs'

const { modules: [showcase, areas, board3d, mapClient] } = await compileClientModules([
  'src/spell-showcase-3d.ts', 'src/spell-showcase-areas.ts', 'src/board3d-spell-effects.ts', 'src/tactical-map-client.ts',
], { args: ['--resolveJsonModule'] })

const actors = [{ id: 'mage', x: 1, y: 6 }, { id: 'ally', x: 2, y: 7 }, { id: 'foe', x: 6, y: 6 }, { id: 'foe-2', x: 7, y: 5 }]

function map(edit = () => {}) {
  const value = createTacticalMap({ width: 14, height: 14, locationId: 'spell-showcase-areas', fill: { passable: true, revealed: true, material: 'stone' } })
  edit(value)
  return mapClient.decodeTacticalMap(JSON.parse(JSON.stringify(serializeTacticalMap(value))))
}

const burst = (shape, sizeFeet, extra = {}) => ({ kind: 'burst', actorId: 'mage', targetIds: ['foe', 'foe-2'], school: 'evocation', origin: { x: 1, y: 6 }, center: { x: 6, y: 6 }, shape, originMode: 'point', sizeFeet, ...extra })
const CUES = {
  thunderwave: burst('cube', 15, { originMode: 'self', center: { x: 4, y: 6 }, areaSideFeet: 15 }),
  shatter: burst('sphere', 10),
  'flame-strike': burst('sphere', 10),
  'ice-storm': burst('sphere', 20),
  'call-lightning': burst('sphere', 5),
  moonbeam: burst('sphere', 5),
  sleep: burst('sphere', 20),
  web: burst('cube', 10, { areaSideFeet: 20 }),
  entangle: burst('cube', 10, { areaSideFeet: 20 }),
  'faerie-fire': burst('cube', 10, { areaSideFeet: 20 }),
  darkness: burst('sphere', 15),
  silence: burst('sphere', 20),
  'wall-of-fire': burst('line', 60, { cells: [3, 4, 5, 6, 7, 8, 9].map((y) => ({ x: 6, y })) }),
  'spirit-guardians': { kind: 'aura', actorId: 'mage', school: 'conjuration', radiusFeet: 15, auraType: 'spell', active: true },
}
const SPELLS = Object.keys(CUES)
const cue = (spellId, extra = {}) => ({ id: spellId, spellId, durationMs: 700, ...CUES[spellId], ...extra })
const PHASES = Array.from({ length: 41 }, (_, index) => index / 40)
const present = SPELLS.filter((spellId) => areas.AREA_SHOWCASE[spellId])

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

/** Отпечаток кадра: что видно, где и насколько ярко. */
function frameSignature(effect) {
  let sum = 0
  for (const child of effect.group.children) {
    if (child.visible === false) continue
    if (child.isInstancedMesh) {
      const a = child.instanceMatrix.array
      for (let index = 0; index < a.length; index += 1) sum += a[index] * ((index % 7) + 1)
    } else sum += child.position.x + child.position.y * 3 + child.scale.x * 5 + child.scale.y * 7 + (child.material.opacity ?? 0) * 11
  }
  return sum.toFixed(4)
}

test('у площадных заклинаний пачки свой эффект, и доска берёт именно его', () => {
  const board = map()
  assert.ok(present.length > 0)
  for (const spellId of present) {
    assert.equal(showcase.SHOWCASE_SPELLS[spellId], CUES[spellId].kind, spellId)
    const effect = board3d.createSpellEffect3D(cue(spellId), actors, board)
    assert.ok(effect, spellId)
    assert.equal(effect.group.userData.showcase, spellId)
    assert.notEqual(effect.group.userData.astohanPrimary, true, `${spellId}: без слоя штампов`)
    assert.ok(Array.isArray(effect.group.userData.lights), `${spellId}: контракт света`)
    if (CUES[spellId].kind === 'burst') assert.ok(effect.group.userData.area.cells.length > 0, `${spellId}: область — клетки сервера`)
    effect.dispose()
  }
})

test('эффект виден в начале, на ударе и в остатке, кадры разные, числа конечны, к концу всё гаснет', () => {
  const board = map()
  for (const spellId of present) for (const detail of ['full', 'reduced', 'minimal']) {
    const label = `${spellId}/${detail}`
    const effect = showcase.createShowcaseSpellEffect3D(cue(spellId, { detail }), actors, board)
    assert.ok(effect, label)
    for (const phase of PHASES) {
      effect.update(phase)
      for (const child of effect.group.children) {
        if (child.isInstancedMesh) assert.ok(child.instanceMatrix.array.every(Number.isFinite), `${label}@${phase}: матрицы слоя`)
        else assert.ok(Number.isFinite(child.position.x + child.position.y + child.position.z + child.scale.x + child.scale.y), `${label}@${phase}: деталь`)
      }
      assert.ok(effect.group.userData.lights.length <= 2, `${label}@${phase}: не больше двух источников света`)
    }
    const signature = []
    for (const phase of [.24, .69, .93]) {
      effect.update(phase)
      assert.ok(visibleParts(effect) > 0, `${label}@${phase}: есть что показать`)
      signature.push(frameSignature(effect))
    }
    assert.ok(signature[0] !== signature[1] && signature[1] !== signature[2], `${label}: три кадра разные`)
    effect.update(1)
    assert.equal(effect.group.visible, false, `${label}: после конца группы нет в кадре`)
    assert.equal(effect.group.userData.lights.length, 0, `${label}: свет погашен`)
    effect.dispose()
    assert.equal(effect.group.parent, null)
  }
})

test('бюджет: слои — InstancedMesh, отрисовок не больше 16, на минимальной детализации света нет', () => {
  const board = map()
  for (const spellId of present) {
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

test('туман войны: частично скрытая область и скрытый заклинатель отдают эффект прежнему пути', () => {
  // Клетка (6,6) лежит в каждой области пачки, кроме ауры у заклинателя.
  const fogged = map((value) => setCell(value, 6, 6, { revealed: false }))
  for (const spellId of present.filter((id) => CUES[id].kind === 'burst' && id !== 'thunderwave')) {
    assert.equal(showcase.createShowcaseSpellEffect3D(cue(spellId), actors, fogged), null, spellId)
  }
  if (present.includes('thunderwave')) {
    assert.equal(showcase.createShowcaseSpellEffect3D(cue('thunderwave'), actors, map((value) => setCell(value, 3, 6, { revealed: false }))), null)
  }
  if (present.includes('spirit-guardians')) {
    assert.equal(showcase.createShowcaseSpellEffect3D(cue('spirit-guardians'), actors, map((value) => setCell(value, 1, 6, { revealed: false }))), null)
  }
})
