import assert from 'node:assert/strict'
import test from 'node:test'
import { createTacticalMap, serializeTacticalMap, setCell, setEdge } from '../server/tactical-map.mjs'
import { compileClientModules } from './kit/client-ts.mjs'

const { modules: [showcase, board3d, mapClient, bolts, mist] } = await compileClientModules([
  'src/spell-showcase-3d.ts', 'src/board3d-spell-effects.ts', 'src/tactical-map-client.ts', 'src/spell-showcase-bolts.ts',
  'src/spell-mist.ts',
], { args: ['--resolveJsonModule'] })

const actors = [{ id: 'mage', x: 1, y: 6 }, { id: 'ally', x: 2, y: 8 }, { id: 'foe', x: 6, y: 6 }, { id: 'weapon', x: 4, y: 5 }]

function map(edit = () => {}) {
  const value = createTacticalMap({ width: 12, height: 12, locationId: 'spell-showcase-bolts', fill: { passable: true, revealed: true, material: 'stone' } })
  edit(value)
  return mapClient.decodeTacticalMap(JSON.parse(JSON.stringify(serializeTacticalMap(value))))
}

/** Такт каждого заклинания пачки — в том виде, в каком его строит доска. */
const CUES = {
  'fire-bolt': { kind: 'projectile', actorId: 'mage', targetIds: ['foe'], school: 'evocation', projectileCount: 1, targetOutcomes: { foe: 'hit' } },
  'guiding-bolt': { kind: 'projectile', actorId: 'mage', targetIds: ['foe'], school: 'evocation', projectileCount: 1, targetOutcomes: { foe: 'hit' } },
  'scorching-ray': { kind: 'beam', actorId: 'mage', targetIds: ['foe'], school: 'evocation', chain: false, targetOutcomes: { foe: 'hit' } },
  'eldritch-blast': { kind: 'beam', actorId: 'mage', targetIds: ['foe'], school: 'evocation', chain: false, targetOutcomes: { foe: 'hit' } },
  'sacred-flame': { kind: 'channel', channelType: 'cast', actorId: 'mage', targetId: 'foe', targetIds: ['foe'], targetOutcomes: { foe: 'hit' } },
  'healing-word': { kind: 'channel', channelType: 'healing', actorId: 'mage', targetId: 'ally', amount: 7 },
  'misty-step': { kind: 'channel', channelType: 'teleport', actorId: 'mage', targetId: 'mage', from: { x: 1, y: 6 }, position: { x: 4, y: 8 } },
  'spiritual-weapon': { kind: 'channel', channelType: 'summon', actorId: 'mage', targetId: 'weapon', position: { x: 4, y: 5 } },
}
const cue = (spellId, extra = {}) => ({ id: spellId, spellId, durationMs: 700, ...CUES[spellId], ...extra })
const PHASES = Array.from({ length: 41 }, (_, index) => index / 40)
/** Кадры стенда (полёт, удар, остаток) и точки брифа. */
const SHOWN = [.16, .24, .66, .69, .93]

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

/** Снимок нарисованного: позиции экземпляров всех слоёв (для сравнения фаз). */
function signature(effect) {
  return effect.group.children.map((child) => child.isInstancedMesh ? Array.from(child.instanceMatrix.array, (value) => value.toFixed(3)).join(',') : `${child.visible}`).join('|')
}

test('у заклинаний пачки свой образцовый эффект, и доска берёт именно его', () => {
  const board = map()
  for (const spellId of Object.keys(CUES)) {
    assert.equal(bolts.BOLT_SHOWCASE[spellId]?.kind, CUES[spellId].kind, spellId)
    assert.equal(showcase.SHOWCASE_SPELLS[spellId], CUES[spellId].kind, spellId)
    const effect = board3d.createSpellEffect3D(cue(spellId), actors, board)
    assert.ok(effect, spellId)
    assert.equal(effect.group.userData.showcase, spellId)
    assert.equal(effect.group.userData.astohanPrimary === true, spellId === 'misty-step',
      `${spellId}: объёмный вихрь заменяет второй портал на полу`)
    assert.ok(Array.isArray(effect.group.userData.lights), `${spellId}: контракт света`)
    effect.dispose()
  }
})

test('эффект пачки виден в полёте, ударе и остатке, фазы разные, к концу всё гаснет', () => {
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
      const lights = effect.group.userData.lights
      assert.ok(lights.length <= 2, `${label}@${phase}: не больше двух источников света`)
      for (const light of lights) assert.ok(Number.isFinite(light.x + light.y + light.z + light.intensity), `${label}@${phase}: свет`)
    }
    const frames = SHOWN.map((phase) => {
      effect.update(phase)
      assert.ok(visibleParts(effect) > 0, `${label}@${phase}: есть что показать`)
      return signature(effect)
    })
    assert.equal(new Set(frames).size, frames.length, `${label}: кадры полёта, удара и остатка различаются`)
    effect.update(1)
    assert.equal(effect.group.visible, false, `${label}: после конца группы нет в кадре`)
    assert.equal(effect.group.userData.lights.length, 0, `${label}: свет погашен`)
    effect.dispose()
    assert.equal(effect.group.parent, null)
  }
})

test('бюджет пачки: слои — InstancedMesh, не больше 16 отрисовок, на минимальной детализации света нет', () => {
  const board = map()
  for (const spellId of Object.keys(CUES)) {
    const full = showcase.createShowcaseSpellEffect3D(cue(spellId, { detail: 'full' }), actors, board)
    const minimal = showcase.createShowcaseSpellEffect3D(cue(spellId, { detail: 'minimal' }), actors, board)
    assert.ok(full.group.children.length <= 16, `${spellId}: ${full.group.children.length} отрисовок`)
    assert.ok(full.group.children.some((child) => child.isInstancedMesh), spellId)
    const instances = (effect) => effect.group.children.reduce((sum, child) => sum + (child.isInstancedMesh ? child.count : 0), 0)
    assert.ok(instances(minimal) < instances(full), `${spellId}: экономный уровень легче полного`)
    let lit = 0
    for (const phase of PHASES) {
      minimal.update(phase)
      assert.equal(minimal.group.userData.lights.length, 0, `${spellId}@${phase}`)
      full.update(phase)
      lit += full.group.userData.lights.length
    }
    assert.ok(lit > 0, `${spellId}: полный уровень подсвечивает сцену`)
    full.dispose(); minimal.dispose()
  }
})

test('туман войны: скрытая цель или заклинатель — эффекта нет, прежний путь решает сам', () => {
  const hiddenFoe = map((value) => setCell(value, 6, 6, { revealed: false }))
  const hiddenMage = map((value) => setCell(value, 1, 6, { revealed: false }))
  for (const spellId of ['fire-bolt', 'guiding-bolt', 'scorching-ray', 'eldritch-blast']) {
    assert.equal(showcase.createShowcaseSpellEffect3D(cue(spellId), actors, hiddenFoe), null, `${spellId}: скрытая цель`)
    assert.equal(showcase.createShowcaseSpellEffect3D(cue(spellId), actors, hiddenMage), null, `${spellId}: скрытый заклинатель`)
  }
  // Пламя сходит сверху, слово без говорящего расходится от цели: им виден только адресат.
  const hiddenAlly = map((value) => setCell(value, 2, 8, { revealed: false }))
  assert.equal(showcase.createShowcaseSpellEffect3D(cue('sacred-flame'), actors, hiddenFoe), null, 'sacred-flame: скрытая цель')
  assert.equal(showcase.createShowcaseSpellEffect3D(cue('healing-word'), actors, hiddenAlly), null, 'healing-word: скрытая цель')
  const unseen = showcase.createShowcaseSpellEffect3D(cue('healing-word'), actors, hiddenMage)
  assert.ok(unseen, 'healing-word: скрытый заклинатель — волны у цели')
  assert.equal(unseen.group.userData.spoken, false, 'healing-word: от скрытого заклинателя слово не летит')
  unseen.dispose()
  assert.ok(showcase.createShowcaseSpellEffect3D(cue('sacred-flame'), actors, hiddenMage), 'sacred-flame: столб сверху виден и без заклинателя')
})

/** Пиковое число нарисованных экземпляров слоя по всем фазам. */
function peak(effect, pick) {
  const layer = effect.group.children.filter((child) => child.isInstancedMesh)[pick]
  let value = 0
  for (const phase of PHASES) { effect.update(phase); value = Math.max(value, drawn(layer)) }
  return value
}

test('«Огненный снаряд»: пламя по цели — по попаданию, промах падает за цель', () => {
  const board = map()
  const hit = showcase.createShowcaseSpellEffect3D(cue('fire-bolt'), actors, board)
  const miss = showcase.createShowcaseSpellEffect3D(cue('fire-bolt', { targetOutcomes: { foe: 'miss' } }), actors, board)
  // Слой 4 — языки пламени по цели: при попадании они взбегают выше груди.
  const tallest = (effect) => {
    const layer = effect.group.children.filter((child) => child.isInstancedMesh)[4]
    let top = 0
    for (const phase of PHASES) {
      effect.update(phase)
      for (let index = 0; index < layer.count; index += 1) top = Math.max(top, layer.instanceMatrix.array[index * 16 + 13] + layer.instanceMatrix.array[index * 16 + 5])
    }
    return top
  }
  assert.ok(tallest(hit) > 1, 'пламя взбегает по фигуре')
  assert.ok(tallest(miss) < .8, 'промах горит низко на полу')
  // Тлеющая точка промаха — за целью, дальше от заклинателя.
  const scorchX = (effect) => {
    const layer = effect.group.children.filter((child) => child.isInstancedMesh)[8]
    effect.update(.9)
    return layer.instanceMatrix.array[12]
  }
  assert.ok(scorchX(miss) > 6.5 + .5, 'промах падает за цель')
  assert.ok(scorchX(hit) < 6.5, 'попадание тлеет перед целью')
  hit.dispose(); miss.dispose()
})

test('«Направляющий снаряд»: сияющая метка держится на цели только по попаданию', () => {
  const board = map()
  const hit = showcase.createShowcaseSpellEffect3D(cue('guiding-bolt'), actors, board)
  const unknown = showcase.createShowcaseSpellEffect3D(cue('guiding-bolt', { targetOutcomes: undefined }), actors, board)
  const miss = showcase.createShowcaseSpellEffect3D(cue('guiding-bolt', { targetOutcomes: { foe: 'miss' } }), actors, board)
  assert.equal(hit.group.userData.marks, 1)
  assert.equal(unknown.group.userData.marks, 0)
  assert.equal(miss.group.userData.marks, 0)
  // Кольцо метки (слой 6) стоит и в ударе, и в остатке.
  const ring = (effect) => effect.group.children.filter((child) => child.isInstancedMesh)[6]
  for (const phase of [.69, .93]) {
    hit.update(phase)
    assert.equal(drawn(ring(hit)), 1, `метка на ${phase}`)
  }
  // Звезда удара (слой 4) — у попадания, но не у промаха.
  assert.ok(peak(hit, 4) >= 4)
  assert.equal(peak(miss, 4), 0)
  hit.dispose(); unknown.dispose(); miss.dispose()
})

test('«Палящий луч»: без исходов — три выстрела один за другим, такт атаки — один', () => {
  const board = map()
  const spell = showcase.createShowcaseSpellEffect3D(cue('scorching-ray', { targetOutcomes: undefined }), actors, board)
  const attack = showcase.createShowcaseSpellEffect3D(cue('scorching-ray'), actors, board)
  assert.equal(spell.group.userData.rays, 3)
  assert.equal(attack.group.userData.rays, 1)
  // Росчерк (слой 0) — короткий отрезок: в каждый момент летит не больше одного,
  // и он заметно короче пути до цели.
  const streak = spell.group.children.filter((child) => child.isInstancedMesh)[0]
  const flights = new Set()
  for (const phase of PHASES) {
    spell.update(phase)
    assert.ok(drawn(streak) <= 1, `@${phase}: один росчерк за раз`)
    for (let index = 0; index < streak.count; index += 1) {
      const length = streak.instanceMatrix.array[index * 16 + 5] ** 2 + streak.instanceMatrix.array[index * 16 + 4] ** 2 + streak.instanceMatrix.array[index * 16 + 6] ** 2
      if (length > 1e-6) { flights.add(index); assert.ok(Math.sqrt(length) < 3.5, 'росчерк, а не стоячая линия') }
    }
  }
  assert.equal(flights.size, 3, 'каждый из трёх лучей пролетает')
  // У каждого луча своя вспышка (слой 3).
  let flashes = 0
  const flash = spell.group.children.filter((child) => child.isInstancedMesh)[3]
  for (let index = 0; index < 3; index += 1) {
    for (const phase of PHASES) { spell.update(phase); if (Math.abs(flash.instanceMatrix.array[index * 16]) > 1e-6) { flashes += 1; break } }
  }
  assert.equal(flashes, 3)
  spell.dispose(); attack.dispose()
})

test('«Мистический заряд»: кольца отдачи уходят от заклинателя за цель, у промаха их нет', () => {
  const board = map()
  const hit = showcase.createShowcaseSpellEffect3D(cue('eldritch-blast'), actors, board)
  const miss = showcase.createShowcaseSpellEffect3D(cue('eldritch-blast', { targetOutcomes: { foe: 'miss' } }), actors, board)
  const rings = (effect) => effect.group.children.filter((child) => child.isInstancedMesh)[4]
  hit.update(.5)
  const early = rings(hit).instanceMatrix.array[12]
  hit.update(.66)
  const late = rings(hit).instanceMatrix.array[12]
  assert.ok(early > 6.5 && late > early, 'кольцо за целью и уходит дальше')
  assert.ok(peak(hit, 4) >= 1)
  assert.equal(peak(miss, 4), 0)
  hit.dispose(); miss.dispose()
})

test('«Священное пламя»: столб сходит сверху на цель, при удачном спасброске бьёт рядом', () => {
  const board = map()
  const hit = showcase.createShowcaseSpellEffect3D(cue('sacred-flame'), actors, board)
  const saved = showcase.createShowcaseSpellEffect3D(cue('sacred-flame', { targetOutcomes: { foe: 'miss' } }), actors, board)
  const unknown = showcase.createShowcaseSpellEffect3D(cue('sacred-flame', { targetOutcomes: undefined }), actors, board)
  const [hx, hz] = hit.group.userData.strike
  const [sx, sz] = saved.group.userData.strike
  assert.ok(Math.hypot(hx - 6.5, hz - 6.5) < .01, 'попадание — в клетку цели')
  assert.deepEqual(unknown.group.userData.strike, hit.group.userData.strike, 'неизвестный исход — тоже по цели')
  assert.ok(Math.hypot(sx - 6.5, sz - 6.5) > .6, 'спасбросок — столб рядом с целью')
  // Столб (первая деталь не из пачек) падает: его нижний край опускается от неба к голове.
  const column = (effect) => effect.group.children.find((child) => !child.isInstancedMesh)
  const bottoms = [.1, .16, .22].map((phase) => { hit.update(phase); return column(hit).position.y })
  assert.ok(bottoms[0] > bottoms[1] && bottoms[1] > bottoms[2], `столб опускается: ${bottoms.map((v) => v.toFixed(2))}`)
  assert.ok(bottoms[0] > 2, 'начинается высоко над целью')
  // Стекание по фигуре (слой языков) есть только при попадании.
  const dripLayer = 3
  assert.ok(peak(hit, dripLayer) >= 4, 'огонь стекает по цели')
  assert.ok(peak(saved, dripLayer) === 0, 'промах по цели не стекает')
  for (const effect of [hit, saved, unknown]) effect.dispose()
})

test('«Лечащее слово»: волны летят от заклинателя к цели и вспыхивают на ней, остаток оседает вниз', () => {
  const board = map()
  const effect = showcase.createShowcaseSpellEffect3D(cue('healing-word'), actors, board)
  assert.equal(effect.group.userData.spoken, true)
  const waves = effect.group.children.filter((child) => child.isInstancedMesh)[0]
  const centre = (phase) => {
    effect.update(phase)
    const a = waves.instanceMatrix.array
    return [a[12], a[14]]
  }
  const early = centre(.1)
  const late = centre(.26)
  // Первая волна идёт от мага (1.5, 6.5) к союзнику (2.5, 8.5).
  assert.ok(late[1] > early[1] && late[0] > early[0], `волна движется к цели: ${early} → ${late}`)
  // Пылинки остатка опускаются, а не поднимаются, как у «Лечения ран».
  const motes = effect.group.children.filter((child) => child.isInstancedMesh)[3]
  const heights = (phase) => {
    effect.update(phase)
    const a = motes.instanceMatrix.array
    const list = []
    for (let index = 0; index < motes.count; index += 1) if (Math.hypot(a[index * 16], a[index * 16 + 1], a[index * 16 + 2]) > 1e-6) list.push([index, a[index * 16 + 13]])
    return new Map(list)
  }
  const before = heights(.7)
  const after = heights(.74)
  let falling = 0
  let shared = 0
  for (const [index, y] of before) if (after.has(index)) { shared += 1; if (after.get(index) < y) falling += 1 }
  assert.ok(shared > 0 && falling === shared, `пылинки оседают: ${falling}/${shared}`)
  // Лечение себя: волн от говорящего нет, они сходятся к цели.
  const self = showcase.createShowcaseSpellEffect3D(cue('healing-word', { actorId: 'ally' }), actors, board)
  assert.equal(self.group.userData.spoken, false)
  effect.dispose(); self.dispose()
})

/** Средняя точка нарисованных экземпляров слоя в диапазоне [from, to). */
function centroid(layer, from = 0, to = layer.count) {
  const a = layer.instanceMatrix.array
  let x = 0, z = 0, n = 0
  for (let index = from; index < to; index += 1) {
    const offset = index * 16
    if (Math.hypot(a[offset], a[offset + 1], a[offset + 2]) <= 1e-6) continue
    x += a[offset + 12]; z += a[offset + 14]; n += 1
  }
  return n ? [x / n, z / n, n] : null
}

test('«Туманный шаг»: вихрь закрывает уход, искры видны только в промежутке, туман раскрывается на месте прибытия', () => {
  const board = map()
  const effect = showcase.createShowcaseSpellEffect3D(cue('misty-step'), actors, board)
  assert.equal(effect.group.userData.departs, true)
  const mist = effect.group.children.filter((child) => child.isInstancedMesh)[0]
  const puffs = mist.count / 2
  effect.update(.12)
  const leaving = centroid(mist, 0, puffs)
  assert.ok(leaving && Math.hypot(leaving[0] - 1.5, leaving[1] - 6.5) < 1, `туман ухода у точки ухода: ${leaving}`)
  assert.equal(centroid(mist, puffs, puffs * 2), null, 'на месте прибытия ещё пусто')
  effect.update(.62)
  const arriving = centroid(mist, puffs, puffs * 2)
  assert.ok(arriving && Math.hypot(arriving[0] - 4.5, arriving[1] - 8.5) < .8, `туман собирается у точки прибытия: ${arriving}`)
  // Ни модель, ни облако по всей траектории не перемещаются.
  const sparks = effect.group.children.find(layer => layer.geometry?.type === 'OctahedronGeometry')
  const inFlight = phase => {
    effect.update(phase)
    const a = sparks.instanceMatrix.array
    let count = 0
    for (let i = 0; i < sparks.count; i++) {
      if (a[16 * i + 12] > 2.67 && a[16 * i + 12] < 3.33) count++
    }
    return count
  }
  assert.equal(inFlight(.38), 0)
  assert.ok(inFlight(.5) > 0)
  assert.equal(inFlight(.61), 0)
  effect.update(.4)
  assert.ok(centroid(mist, 0, puffs), 'вихрь ещё скрывает исчезновение фигуры')
  const repeat = signature(effect)
  effect.update(.9)
  effect.update(.4)
  assert.equal(signature(effect), repeat)
  const textures = effect.group.children.map(mesh => mesh.material.map).filter(Boolean)
  const disposed = new Set()
  for (const texture of textures) texture.addEventListener('dispose', () => disposed.add(texture))
  effect.dispose()
  assert.ok(textures.length && disposed.size === textures.length)
  // Скрытая точка ухода — прежний путь (эффекта нет); скрытая точка прибытия — тоже.
  assert.equal(showcase.createShowcaseSpellEffect3D(cue('misty-step'), actors, map((value) => setCell(value, 1, 6, { revealed: false }))), null)
  assert.equal(showcase.createShowcaseSpellEffect3D(cue('misty-step'), actors, map((value) => setCell(value, 4, 8, { revealed: false }))), null)
  // Без точки ухода — только сбор тумана на месте прибытия.
  const arrival = showcase.createShowcaseSpellEffect3D(cue('misty-step', { from: undefined }), actors, board)
  assert.ok(arrival)
  assert.equal(arrival.group.userData.departs, false)
  arrival.dispose()
})

test('у переноса через скрытый угол или стену сохраняются вихри, но исчезает намёк на направление', () => {
  const from = { x: 1, y: 6 }, to = { x: 6, y: 1 }
  const boards = [
    map(value => setCell(value, 3, 5, { revealed: false })),
    map(value => setEdge(value, 2, 5, 3, 5, { kind: 'wall', blocksSight: true, blocksMove: true })),
  ]
  assert.equal(mist.mistTraceVisible(map(), from, to), true)
  for (const board of boards) {
    assert.equal(mist.mistTraceVisible(board, from, to), false)
    assert.equal(mist.mistTraceVisible(board, to, from), false)
    const effect = board3d.createSpellEffect3D(cue('misty-step', { position: to }), actors, board)
    assert.ok(effect)
    effect.update(.51)
    assert.ok(visibleParts(effect) > 0)
    for (const layer of effect.group.children) {
      if (!layer.isInstancedMesh) continue
      const a = layer.instanceMatrix.array
      for (let i = 0; i < layer.count; i++) {
        const x = a[16 * i + 12]
        assert.ok(x < 3 || x > 5)
      }
    }
    effect.dispose()
  }
})

test('«Духовное оружие»: оружие из звеньев собирается из света и делает замах от заклинателя', () => {
  const board = map()
  const effect = showcase.createShowcaseSpellEffect3D(cue('spiritual-weapon'), actors, board)
  const layers = effect.group.children.filter((child) => child.isInstancedMesh)
  const [links, flanges] = layers
  effect.update(.08)
  assert.equal(drawn(links), 0, 'в начале оружия ещё нет')
  effect.update(.24)
  const partial = drawn(links)
  effect.update(.45)
  assert.ok(partial > 0 && partial < drawn(links), 'звенья загораются по одному')
  assert.ok(drawn(flanges) >= 6, 'у навершия есть рёбра')
  // Навершие (шип — последний стержень рёбер) до замаха позади, после — впереди по линии маг → оружие (+x).
  const tip = () => flanges.instanceMatrix.array[(flanges.count - 1) * 16 + 12]
  effect.update(.4)
  const raised = tip()
  effect.update(.6)
  const struck = tip()
  assert.ok(struck - raised > .8, `замах вперёд: ${raised.toFixed(2)} → ${struck.toFixed(2)}`)
  effect.dispose()
  // Призыв без заклинателя в кадре — оружие всё равно видно; другой тип такта — прежний путь.
  assert.ok(showcase.createShowcaseSpellEffect3D(cue('spiritual-weapon'), actors, map((value) => setCell(value, 1, 6, { revealed: false }))))
  assert.equal(showcase.createShowcaseSpellEffect3D(cue('spiritual-weapon'), actors, map((value) => setCell(value, 4, 5, { revealed: false }))), null)
  assert.equal(showcase.createShowcaseSpellEffect3D(cue('spiritual-weapon', { channelType: 'cast' }), actors, board), null)
  assert.equal(showcase.createShowcaseSpellEffect3D(cue('healing-word', { channelType: 'cast' }), actors, board), null)
})
