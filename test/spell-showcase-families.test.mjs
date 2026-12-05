import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { createTacticalMap, serializeTacticalMap, setCell } from '../server/tactical-map.mjs'
import { compileClientModules } from './kit/client-ts.mjs'

// Семейные эффекты (этап Г3): у каждого заклинания каталога без авторского
// эффекта — эффект своего семейства (форма × стихия) в приёме «Огненного шара».

const { modules: [board3d, showcase, families, familyLook, effects, mapClient, look2d] } = await compileClientModules([
  'src/board3d-spell-effects.ts', 'src/spell-showcase-3d.ts', 'src/spell-families.ts', 'src/spell-showcase-families.ts', 'src/spell-effects.ts', 'src/tactical-map-client.ts',
  'src/spell-family-look-2d.ts',
], { args: ['--resolveJsonModule'] })

const catalog = JSON.parse(readFileSync(new URL('../data/dndsu-spells-0-6.json', import.meta.url), 'utf8')).spells
const overrides = JSON.parse(readFileSync(new URL('../data/dndsu-spell-mechanics-overrides.json', import.meta.url), 'utf8')).spells
const support = (id) => overrides[id]?.mechanicsSupport ?? (overrides[id] ? 'partial' : 'heuristic')

const actors = [{ id: 'mage', x: 2, y: 6 }, { id: 'ally', x: 3, y: 7 }, { id: 'foe', x: 7, y: 6 }, { id: 'foe-2', x: 8, y: 5 }]

function map(edit = () => {}) {
  const value = createTacticalMap({ width: 16, height: 14, locationId: 'spell-families', fill: { passable: true, revealed: true, material: 'stone' } })
  edit(value)
  return mapClient.decodeTacticalMap(JSON.parse(JSON.stringify(serializeTacticalMap(value))))
}
const MAP = map()

/** Такт, каким его собирает `spellCueFromCast` для заклинания каталога. */
function cueFor(spell, extra = {}) {
  const merged = { ...spell, ...(overrides[spell.id] ?? {}) }
  const profile = effects.spellVisualProfile(spell.id)
  const base = { id: 'cue:' + spell.id, spellId: spell.id, school: profile.school, actorId: 'mage', durationMs: 700 }
  const ally = merged.target === 'ally' || merged.target === 'self' || merged.kind === 'buff' || merged.kind === 'healing'
  const targetIds = merged.target === 'self' ? ['mage'] : ally ? ['ally'] : ['foe', 'foe-2']
  if (profile.kind === 'projectile') return { ...base, kind: 'projectile', targetIds, projectileCount: profile.projectileCount ?? targetIds.length, ...extra }
  if (profile.kind === 'beam') return { ...base, kind: 'beam', targetIds, chain: profile.chain === true, ...extra }
  if (profile.kind === 'aura') return { ...base, kind: 'aura', radiusFeet: profile.radiusFeet ?? 10, auraType: 'spell', active: true, ...extra }
  if (profile.kind === 'burst') {
    const shape = profile.areaShape ?? 'sphere'
    const self = profile.areaOrigin === 'self' || shape === 'cone' || shape === 'line'
    return {
      ...base, kind: 'burst', targetIds: ['foe', 'foe-2'], origin: { x: 2, y: 6 }, center: self && shape !== 'sphere' ? { x: 6, y: 6 } : self ? { x: 2, y: 6 } : { x: 7, y: 6 },
      shape, originMode: self ? 'self' : 'point', sizeFeet: Math.min(30, profile.sizeFeet ?? 10), ...(profile.areaSideFeet ? { areaSideFeet: Math.min(30, profile.areaSideFeet) } : {}), ...extra,
    }
  }
  const channelType = profile.family === 'teleport' ? 'teleport' : merged.kind === 'healing' ? 'healing' : merged.kind === 'summon' ? 'summon' : 'cast'
  return {
    ...base, kind: 'channel', targetId: targetIds[0], targetIds, channelType,
    ...(channelType === 'teleport' ? { from: { x: 2, y: 6 }, position: { x: 6, y: 8 } } : {}),
    ...(channelType === 'summon' ? { position: { x: 5, y: 6 } } : {}),
    ...extra,
  }
}

const authored = (id) => Boolean(showcase.SHOWCASE_SPELLS[id]) || id === 'fireball'
// Особые формы прежнего пути (`spellHasSpecialForm`): страж и смысловые варианты.
const special = (id) => families.spellHasSpecialForm(id)
const ownLook = (id) => authored(id) || special(id)
const SPECIAL_FORMS = [
  'borrowed-knowledge', 'creating-spelljamming-helm', 'dispel-evil-and-good', 'dispel-magic', 'guardian-of-faith', 'infestation', 'jump', 'leomund-s-secret-chest',
  'longstrider', 'mage-hand', 'magic-jar', 'mind-sliver', 'prestidigitation', 'tasha-s-mind-whip', 'toll-the-dead',
]
const PHASES = Array.from({ length: 41 }, (_, index) => index / 40)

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
  let sum = 0
  effect.group.traverse((child) => {
    if (child === effect.group || !child.isMesh || child.visible === false) return
    sum += child.isInstancedMesh ? drawn(child) : 1
  })
  return sum
}

function drawCalls(effect) {
  let count = 0
  effect.group.traverse((child) => { if (child.isMesh) count += 1 })
  return count
}

/** Набор слоёв формы: вид геометрии × материал смешения × число деталей. */
function layerSet(effect) {
  const layers = []
  effect.group.traverse((child) => {
    if (!child.isMesh) return
    layers.push(`${child.geometry.type}${child.isInstancedMesh ? '×' + child.count : ''}:${child.material.blending}`)
  })
  return layers.sort().join(' ')
}

/** Отпечаток кадра: что видно, где и насколько ярко. */
function frameSignature(effect) {
  let sum = 0
  effect.group.traverse((child) => {
    if (!child.isMesh || child.visible === false) return
    if (child.isInstancedMesh) {
      const a = child.instanceMatrix.array
      for (let index = 0; index < a.length; index += 1) sum += a[index] * ((index % 7) + 1)
    } else sum += child.position.x * 3 + child.position.y * 5 + child.scale.x * 7 + child.scale.y * 11
  })
  return Math.round(sum * 1000)
}

const combatSpells = catalog.filter((spell) => support(spell.id) === 'verified' || support(spell.id) === 'partial')

test('каждое боевое заклинание каталога получает эффект — авторский или семейный, ни одно не остаётся без эффекта', () => {
  assert.ok(combatSpells.length > 200, 'в каталоге больше двухсот исполнимых заклинаний')
  const missing = []
  for (const spell of catalog) {
    const cue = cueFor(spell)
    const effect = board3d.createSpellEffect3D(cue, actors, MAP)
    if (!effect) { missing.push(spell.id + ':' + cue.kind); continue }
    const tag = effect.group.userData.showcase ?? effect.group.userData.family
    if (!tag && !ownLook(spell.id)) missing.push(spell.id + ':без-метки')
    if (!ownLook(spell.id)) assert.equal(effect.group.userData.family, families.spellFamilyOf(cue).key, spell.id)
    effect.dispose()
  }
  assert.deepEqual(missing, [], 'заклинания без эффекта')
  // Особые формы — закрытый список: новое заклинание не уходит мимо семейства молча.
  assert.deepEqual(catalog.map((spell) => spell.id).filter(special).sort(), SPECIAL_FORMS)
})

test('авторские эффекты выше семейных: 27 образцов и «Огненный шар» не подменяются', () => {
  for (const spellId of Object.keys(showcase.SHOWCASE_SPELLS)) {
    const spell = catalog.find((entry) => entry.id === spellId)
    if (!spell) continue
    const effect = board3d.createSpellEffect3D(cueFor(spell), actors, MAP)
    if (!effect) continue
    assert.equal(effect.group.userData.family, undefined, spellId)
    effect.dispose()
  }
})

test('все девятнадцать форм есть в каталоге, и формы различаются набором слоёв', () => {
  const sample = new Map()
  for (const spell of combatSpells) {
    if (ownLook(spell.id)) continue
    const cue = cueFor(spell)
    const family = families.spellFamilyOf(cue)
    if (!sample.has(family.form)) sample.set(family.form, cue)
  }
  // Цилиндра у героев нет (оба столба каталога авторские): столб проверяется
  // на такте области существа, который рисуется тем же путём.
  if (!sample.has('column')) sample.set('column', { id: 'monster', kind: 'burst', spellId: 'monster-area', school: 'evocation', actorId: 'foe', targetIds: ['mage'], origin: { x: 7, y: 6 }, center: { x: 3, y: 6 }, shape: 'cylinder', originMode: 'point', sizeFeet: 10, damageType: 'fire', durationMs: 900 })
  for (const form of families.SPELL_FORMS) assert.ok(sample.has(form), 'нет заклинания формы ' + form)
  const sets = new Map()
  for (const [form, cue] of sample) {
    const effect = board3d.createSpellEffect3D(cue, actors, MAP)
    assert.ok(effect, form)
    const set = layerSet(effect)
    assert.ok(!sets.has(set), `форма ${form} совпадает по слоям с ${sets.get(set)}: ${set}`)
    sets.set(set, form)
    effect.dispose()
  }
})

test('семейный эффект: конечные числа, есть что показать в полёте, ударе и остатке, к концу гаснет, свет не больше двух, бюджет отрисовок', () => {
  const seen = new Set()
  for (const spell of combatSpells) {
    if (ownLook(spell.id)) continue
    const cue = cueFor(spell)
    const family = families.spellFamilyOf(cue)
    // По одному заклинанию на пару форма × стихия — так проверяются все семейства.
    if (seen.has(family.key)) continue
    seen.add(family.key)
    for (const detail of ['full', 'reduced', 'minimal']) {
      const effect = board3d.createSpellEffect3D({ ...cue, detail }, actors, MAP)
      assert.ok(effect, spell.id + ':' + detail)
      assert.ok(drawCalls(effect) <= 16, `${spell.id}: ${drawCalls(effect)} отрисовок`)
      const signatures = []
      for (const phase of PHASES) {
        effect.update(phase)
        effect.group.traverse((child) => {
          if (child.isInstancedMesh) assert.ok([...child.instanceMatrix.array].every(Number.isFinite), spell.id + ' матрицы')
          else if (child.isMesh) assert.ok(Number.isFinite(child.position.x + child.scale.x + child.scale.y), spell.id + ' позиция')
        })
        const lights = effect.group.userData.lights
        assert.ok(lights.length <= 2, spell.id + ' свет')
        if (detail === 'minimal') assert.equal(lights.length, 0, spell.id + ' свет на минимуме')
        for (const light of lights) assert.ok(Number.isFinite(light.intensity) && light.intensity > 0, spell.id + ' сила света')
      }
      for (const phase of [.24, .69, .93]) {
        effect.update(phase)
        assert.ok(visibleParts(effect) > 0, `${spell.id}/${detail}: пусто на ${phase}`)
        signatures.push(frameSignature(effect))
      }
      assert.equal(new Set(signatures).size, 3, `${spell.id}: кадры полёта, удара и остатка совпадают`)
      effect.update(1)
      assert.equal(effect.group.visible, false, spell.id + ' к концу видим')
      assert.equal(effect.group.userData.lights.length, 0, spell.id + ' свет к концу')
      effect.dispose()
    }
  }
  assert.ok(seen.size >= 40, `семейств в бою мало: ${seen.size}`)
})

test('update() не выделяет геометрию и материалы и ничего не добавляет в сцену', () => {
  for (const spell of combatSpells.filter((entry) => !ownLook(entry.id)).slice(0, 80)) {
    const effect = board3d.createSpellEffect3D(cueFor(spell), actors, MAP)
    const before = []
    effect.group.traverse((child) => before.push(child, child.geometry, child.material))
    for (const phase of PHASES) effect.update(phase)
    const after = []
    effect.group.traverse((child) => after.push(child, child.geometry, child.material))
    assert.equal(after.length, before.length, spell.id)
    after.forEach((entry, index) => assert.equal(entry, before[index], spell.id))
    effect.dispose()
  }
})

test('туман войны: скрытая цель — нет семейного эффекта, частично скрытая область — прежний путь', () => {
  const fogged = map((value) => {
    for (let y = 0; y < 14; y += 1) for (let x = 6; x < 16; x += 1) setCell(value, x, y, { revealed: false })
  })
  const byId = (id) => catalog.find((spell) => spell.id === id)
  for (const id of ['vicious-mockery', 'hold-person', 'chill-touch', 'witch-bolt', 'erupting-earth', 'charm-person']) {
    const effect = board3d.createSpellEffect3D(cueFor(byId(id)), actors, fogged)
    assert.equal(effect?.group.userData.family, undefined, id)
    effect?.dispose()
  }
})

test('исход цели: промах не получает вспышки и света удара', () => {
  const spell = catalog.find((entry) => entry.id === 'chill-touch')
  const hit = board3d.createSpellEffect3D(cueFor(spell, { targetIds: ['foe'], projectileCount: 1, targetOutcomes: { foe: 'hit' } }), actors, MAP)
  const miss = board3d.createSpellEffect3D(cueFor(spell, { targetIds: ['foe'], projectileCount: 1, targetOutcomes: { foe: 'miss' } }), actors, MAP)
  const lightAt = (effect) => {
    let maximum = 0
    for (const phase of PHASES.filter((value) => value > .7 && value < .88)) {
      effect.update(phase)
      for (const light of effect.group.userData.lights) if (Math.hypot(light.x - 7.5, light.z - 6.5) < .4) maximum = Math.max(maximum, light.intensity)
    }
    return maximum
  }
  assert.ok(lightAt(hit) > 1, 'попадание светит у цели')
  assert.equal(lightAt(miss), 0, 'промах у цели не светит')
  hit.dispose(); miss.dispose()
})

test('семейства разводят соседей: стихия меняет частицы, форма — геометрию', () => {
  const keyOf = (id) => families.spellFamilyOf(cueFor(catalog.find((spell) => spell.id === id))).key
  assert.equal(keyOf('chill-touch'), 'bolt:necrotic')
  assert.equal(keyOf('ray-of-frost'), 'bolt:cold')
  assert.equal(keyOf('vicious-mockery'), 'strike:psychic')
  assert.equal(keyOf('shocking-grasp'), 'touch:lightning')
  assert.equal(keyOf('hold-person'), 'hex:none')
  assert.equal(keyOf('charm-person'), 'charm:none')
  assert.equal(keyOf('cause-fear'), 'fear:none')
  assert.equal(keyOf('shield'), 'ward:none')
  assert.equal(keyOf('bless'), 'empower:none')
  assert.equal(keyOf('mass-cure-wounds'), 'heal:none')
  assert.equal(keyOf('summon-beast'), 'summon:none')
  assert.equal(keyOf('dimension-door'), 'teleport:none')
  assert.equal(keyOf('detect-magic'), 'glyph:none')
  assert.equal(keyOf('erupting-earth'), 'blast:stone')
  assert.equal(keyOf('insect-plague'), 'blast:swarm')
  assert.equal(keyOf('aganazzar-s-scorcher'), 'line:fire')
  assert.equal(keyOf('frost-fingers'), 'cone:cold')
  assert.equal(keyOf('grease'), 'field:none')
  assert.equal(keyOf('crusader-s-mantle'), 'aura:radiant')
  assert.equal(keyOf('chain-lightning'), 'ray:lightning')
  // Стихия меняет форму частиц: огонь — языки, холод — грани.
  const geometryOf = (id) => {
    const effect = board3d.createSpellEffect3D(cueFor(catalog.find((spell) => spell.id === id)), actors, MAP)
    const types = new Set()
    effect.group.traverse((child) => { if (child.isInstancedMesh) types.add(child.geometry.type) })
    effect.dispose()
    return [...types].sort().join(',')
  }
  assert.notEqual(geometryOf('produce-flame'), geometryOf('ray-of-frost'))
  assert.equal(familyLook.createFamilySpellEffect3D({ id: 'x', kind: 'aura', actorId: 'mage', spellId: 'hex', school: 'necromancy', radiusFeet: 0, auraType: 'concentration', active: true, durationMs: 1 }, actors, MAP), null, 'знак концентрации — не семейство')
})


/** Контекст-магнитофон: что и каким режимом нарисовано на плоской доске. */
function recorder() {
  const ops = []
  const state = { fillStyle: '', strokeStyle: '', lineWidth: 1, globalAlpha: 1, globalCompositeOperation: 'source-over', font: '', textAlign: 'start', textBaseline: 'alphabetic' }
  const context = { ...state, ops }
  for (const op of ['save', 'restore', 'translate', 'rotate', 'beginPath', 'closePath', 'clip', 'rect', 'moveTo', 'lineTo', 'setLineDash', 'drawImage', 'clearRect', 'strokeRect']) {
    context[op] = (...args) => ops.push({ op, args })
  }
  context.arc = (x, y, radius) => ops.push({ op: 'arc', radius, mode: context.globalCompositeOperation })
  context.fill = () => ops.push({ op: 'fill', mode: context.globalCompositeOperation, alpha: context.globalAlpha })
  context.stroke = () => ops.push({ op: 'stroke', mode: context.globalCompositeOperation, alpha: context.globalAlpha })
  context.fillRect = (...args) => ops.push({ op: 'fillRect', args })
  context.fillText = (text) => ops.push({ op: 'fillText', text })
  return context
}

const scene2d = { map: MAP, cellSize: 32, palette: {} }

test('2D: семейный вид светится режимом lighter, без плиток на клетку и без значков, гаснет к концу', () => {
  const seen = new Map()
  for (const spell of catalog) {
    if (effects.hasAuthoredSpellLook(spell.id) || special(spell.id)) continue
    const cue = cueFor(spell)
    const family = families.spellFamilyOf(cue)
    if (!family || seen.has(family.key)) continue
    seen.set(family.key, spell.id)
    const signature = []
    for (const progress of [.3, .6, .8]) {
      const context = recorder()
      effects.drawSpellEffect(context, scene2d, { cue, progress, actors, detail: 'full', reducedMotion: false })
      const paints = context.ops.filter((op) => op.op === 'fill' || op.op === 'stroke')
      assert.ok(paints.length > 0, `${spell.id}: на ${progress} нечего показать`)
      assert.ok(paints.every((op) => op.mode === 'lighter'), `${spell.id}: свет складывается, а не закрашивает`)
      assert.equal(context.ops.some((op) => op.op === 'fillRect' || op.op === 'rect' || op.op === 'fillText' || op.op === 'drawImage'), false, `${spell.id}: без плиток, подписей и значков`)
      signature.push(JSON.stringify(context.ops, (key, value) => (typeof value === 'number' ? Math.round(value * 100) / 100 : value)))
    }
    assert.equal(new Set(signature).size, 3, `${spell.id}: кадры такта различаются`)
    const end = recorder()
    effects.drawSpellEffect(end, scene2d, { cue, progress: 1, actors, detail: 'full', reducedMotion: false })
    assert.equal(end.ops.some((op) => op.op === 'fill' || op.op === 'stroke'), false, `${spell.id}: к концу такта гаснет`)
  }
  assert.ok(seen.size >= 30, `семейств в каталоге: ${seen.size}`)
})

test('2D: авторский плоский вид и такт без заклинания идут прежним путём', () => {
  for (const id of ['fireball', 'bless', 'shield', 'hold-person', 'cure-wounds']) {
    if (!effects.hasAuthoredSpellLook(id)) continue
    const context = recorder()
    assert.equal(look2d.drawFamilySpellLook2D(context, scene2d, { cue: cueFor(catalog.find((spell) => spell.id === id)), progress: .5, actors }, 'full'), false, id)
  }
  const potion = { id: 'potion', kind: 'channel', actorId: 'mage', targetId: 'mage', channelType: 'healing', durationMs: 600 }
  assert.equal(look2d.drawFamilySpellLook2D(recorder(), scene2d, { cue: potion, progress: .5, actors }, 'full'), false)
})

test('2D: формы различаются рисунком — набор операций у соседей по стихии разный', () => {
  const shapeOf = (id) => {
    const context = recorder()
    effects.drawSpellEffect(context, scene2d, { cue: cueFor(catalog.find((spell) => spell.id === id)), progress: .66, actors, detail: 'full', reducedMotion: false })
    const count = (name) => context.ops.filter((op) => op.op === name).length
    return `arc:${count('arc')} line:${count('lineTo')} fill:${count('fill')} stroke:${count('stroke')}`
  }
  const ids = ['chill-touch', 'witch-bolt', 'frost-fingers', 'aganazzar-s-scorcher', 'erupting-earth', 'grease', 'vicious-mockery', 'mass-cure-wounds', 'charm-person', 'cause-fear', 'summon-beast', 'dimension-door', 'detect-magic']
  const shapes = new Set(ids.map(shapeOf))
  assert.equal(shapes.size, ids.length, [...shapes].join(' | '))
})
