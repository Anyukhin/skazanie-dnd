import assert from 'node:assert/strict'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { spawnSync } from 'node:child_process'
import test from 'node:test'

import { canonicalCombatSpellFor, spellCatalogInfo } from '../server/combat-spells.mjs'
import { DiceService, SequenceDiceRng } from '../server/dice-service.mjs'
import { applyGameEvent, normalizeCampaignState, resolveCommand } from '../server/rules-engine.mjs'
import { createTacticalMap, serializeTacticalMap, setCell } from '../server/tactical-map.mjs'

const buildDir = mkdtempSync(join(tmpdir(), 'skazanie-spell-effects-'))
const repositoryRoot = fileURLToPath(new URL('..', import.meta.url))
mkdirSync(join(buildDir, 'server'), { recursive: true })
copyFileSync(join(repositoryRoot, 'server', 'circular-area-geometry.mjs'), join(buildDir, 'server', 'circular-area-geometry.mjs'))
copyFileSync(join(repositoryRoot, 'server', 'actor-footprint.mjs'), join(buildDir, 'server', 'actor-footprint.mjs'))
copyFileSync(join(repositoryRoot, 'server', 'equipment-visuals.mjs'), join(buildDir, 'server', 'equipment-visuals.mjs'))
const compiler = fileURLToPath(new URL('../node_modules/typescript/bin/tsc', import.meta.url))
const sources = ['src/spell-effects.ts', 'src/combat-animation.ts', 'src/area-geometry.ts', 'src/tactical-map-client.ts', 'src/board-render.ts']
  .map((relative) => join(repositoryRoot, relative))
const compiled = spawnSync(process.execPath, [
  compiler, '--ignoreConfig', '--target', 'ES2022', '--module', 'ESNext', '--moduleResolution', 'Bundler',
  '--lib', 'ES2022,DOM', '--strict', '--skipLibCheck', '--resolveJsonModule', '--esModuleInterop',
  '--rootDir', repositoryRoot, '--outDir', buildDir, ...sources,
], { encoding: 'utf8' })
assert.equal(compiled.status, 0, compiled.stderr || compiled.stdout)

function emittedFiles(directory) {
  return readdirSync(directory).flatMap((name) => {
    const path = join(directory, name)
    return statSync(path).isDirectory() ? emittedFiles(path) : [path]
  })
}

for (const path of emittedFiles(buildDir).filter((candidate) => candidate.endsWith('.js'))) {
  const rewritten = readFileSync(path, 'utf8')
    .replace(/(from\s+["'])(\.\.?\/[^"']+\.json)(["'])/gu, '$1$2$3 with { type: "json" }')
    .replace(/(from\s+["'])(\.\.?\/[^"']+)(["'])/gu, (match, before, specifier, after) => (
      specifier.endsWith('.json') || specifier.endsWith('.mjs') || specifier.endsWith('.js')
        ? match
        : `${before}${specifier}.mjs${after}`
    ))
  writeFileSync(path, rewritten)
  renameSync(path, path.replace(/\.js$/u, '.mjs'))
}

const animation = await import(pathToFileURL(join(buildDir, 'src/combat-animation.mjs')).href)
const effects = await import(pathToFileURL(join(buildDir, 'src/spell-effects.mjs')).href)
const render = await import(pathToFileURL(join(buildDir, 'src/board-render.mjs')).href)
const client = await import(pathToFileURL(join(buildDir, 'src/tactical-map-client.mjs')).href)
process.on('exit', () => rmSync(buildDir, { recursive: true, force: true }))

test('залп не переносит снаряды пропавшей цели на видимую', () => {
  const cue = { kind: 'projectile', actorId: 'mage', targetIds: ['lost', 'known'], projectileCount: 3 }
  const actors = [{ id: 'mage', x: 1, y: 1 }, { id: 'known', x: 3, y: 1 }]
  const { targets } = effects.projectileEndpoints(cue, actors)
  assert.deepEqual(effects.projectileVolley(cue, targets, 8), [{ target: 0, lane: 0, lanes: 1 }])
  const full = effects.projectileEndpoints(cue, [...actors, { id: 'lost', x: 5, y: 2 }]).targets
  assert.deepEqual(effects.projectileVolley(cue, full, 8).map(shot => full[shot.target].targetId), ['lost', 'known', 'lost'])
  const remaining = full.filter(point => point.targetId === 'known')
  assert.deepEqual(effects.projectileVolley(cue, remaining, 8), effects.projectileVolley(cue, targets, 8))
})
function scene(width = 8, height = 8, hidden = []) {
  const tactical = createTacticalMap({
    width,
    height,
    locationId: 'spell-test',
    fill: { passable: true, revealed: true, material: 'stone' },
  })
  hidden.forEach(({ x, y }) => setCell(tactical, x, y, { revealed: false }))
  return {
    map: client.decodeTacticalMap(JSON.parse(JSON.stringify(serializeTacticalMap(tactical)))),
    palette: render.DEFAULT_BOARD_PALETTE,
    cellSize: 24,
  }
}

function recordingContext() {
  const ops = []
  const styles = {
    fillStyle: '',
    strokeStyle: '',
    font: '',
    textAlign: 'start',
    textBaseline: 'alphabetic',
    lineWidth: 1,
    globalAlpha: 1,
    globalCompositeOperation: 'source-over',
  }
  const context = {
    ops,
    save() { ops.push({ op: 'save' }) },
    restore() { ops.push({ op: 'restore' }) },
    translate(x, y) { ops.push({ op: 'translate', x, y }) },
    rotate(angle) { ops.push({ op: 'rotate', angle }) },
    beginPath() { ops.push({ op: 'beginPath' }) },
    closePath() { ops.push({ op: 'closePath' }) },
    clip() { ops.push({ op: 'clip' }) },
    moveTo(x, y) { ops.push({ op: 'moveTo', x, y }) },
    lineTo(x, y) { ops.push({ op: 'lineTo', x, y }) },
    rect(x, y, width, height) { ops.push({ op: 'rect', x, y, width, height }) },
    arc(x, y, radius) { ops.push({ op: 'arc', x, y, radius, strokeStyle: styles.strokeStyle }) },
    fill() { ops.push({ op: 'fill', fillStyle: styles.fillStyle }) },
    stroke() { ops.push({ op: 'stroke', strokeStyle: styles.strokeStyle }) },
    fillRect(x, y, width, height) { ops.push({ op: 'fillRect', x, y, width, height, fillStyle: styles.fillStyle }) },
    strokeRect(x, y, width, height) { ops.push({ op: 'strokeRect', x, y, width, height, strokeStyle: styles.strokeStyle }) },
    clearRect(x, y, width, height) { ops.push({ op: 'clearRect', x, y, width, height }) },
    setLineDash(value) { ops.push({ op: 'setLineDash', value }) },
    drawImage(...args) { ops.push({ op: 'drawImage', args }) },
    fillText(text, x, y) { ops.push({ op: 'fillText', text, x, y, fillStyle: styles.fillStyle }) },
  }
  for (const property of Object.keys(styles)) {
    Object.defineProperty(context, property, {
      get: () => styles[property],
      set: (value) => { styles[property] = value; ops.push({ op: 'set', property, value }) },
    })
  }
  return context
}

test('Скороход, Прыжок и Ускорение рисуют разные геометрические знаки в 2D', () => {
  const signatures = ['longstrider', 'jump', 'haste'].map((spellId) => {
    const context = recordingContext()
    effects.drawSpellEffect(context, scene(), {
      cue: { id: spellId, kind: 'channel', actorId: 'caster', targetId: 'caster', targetIds: ['caster'],
        spellId, school: 'transmutation', channelType: 'cast', durationMs: 500 },
      progress: .5, detail: 'full', reducedMotion: false, actors: [actor('caster', 2, 2)],
    })
    const geometry = context.ops.filter((operation) => ['arc', 'moveTo', 'lineTo'].includes(operation.op))
    assert.ok(geometry.length > 0)
    return JSON.stringify(geometry)
  })
  assert.equal(new Set(signatures).size, 3, 'различаются примитивы, а не только подпись заклинания')
})

test('мобильность сохраняет внешний контраст и статичный знак в reduced motion', () => {
  const palettes = ['longstrider', 'jump', 'haste'].map((spellId) => effects.spellEffectPalette(spellId))
  assert.equal(new Set(palettes.map((palette) => palette.primary)).size, 3, 'три знака должны различаться цветом')
  assert.equal(new Set(palettes.map((palette) => palette.visualVariant)).size, 3, 'три знака должны различаться вариантом')

  for (const spellId of ['longstrider', 'jump', 'haste']) {
    const context = recordingContext()
    effects.drawSpellEffect(context, scene(), {
      cue: { id: `reduced-${spellId}`, kind: 'channel', actorId: 'caster', targetId: 'caster', targetIds: ['caster'],
        spellId, school: 'transmutation', channelType: 'cast', durationMs: 500, motion: 'reduced' },
      progress: .1, reducedMotion: true, actors: [actor('caster', 2, 2)], signature: false,
    })
    const strokes = context.ops.filter((operation) => operation.op === 'stroke')
    const lineWidths = context.ops.filter((operation) => operation.op === 'set' && operation.property === 'lineWidth').map((operation) => operation.value)
    const ringRadii = context.ops.filter((operation) => operation.op === 'arc').map((operation) => operation.radius)
    assert.ok(strokes.length >= 4, `${spellId}: reduced motion сохраняет читаемый знак`)
    assert.ok(Math.max(...lineWidths) >= 2.5, `${spellId}: знак не должен становиться тонкой линией`)
    assert.ok(Math.max(...ringRadii) >= 15, `${spellId}: внешний контур должен переживать обычную камеру`)
    assert.ok(context.ops.some((operation) => operation.op === 'stroke' && operation.strokeStyle === effects.spellEffectPalette(spellId).secondary),
      `${spellId}: нужен яркий основной штрих поверх контура`)
  }
})

test('generic mobility в 2D сохраняет компактное кольцо и семейный знак', () => {
  const profile = effects.spellVisualProfile('spider-climb')
  assert.equal(profile.family, 'mobility')
  assert.equal(profile.visualVariant, undefined)
  const context = recordingContext()
  effects.drawSpellEffect(context, scene(), {
    cue: { id: 'generic-spider-climb', kind: 'channel', actorId: 'caster', targetId: 'caster', targetIds: ['caster'],
      spellId: 'spider-climb', school: 'transmutation', channelType: 'cast', durationMs: 500 },
    progress: .5, actors: [actor('caster', 2, 2)],
  })
  const radii = context.ops.filter((operation) => operation.op === 'arc').map((operation) => operation.radius)
  assert.ok(Math.max(...radii) < 12, 'generic mobility не должна получать большой внешний контур')
  assert.ok(context.ops.some((operation) => operation.op === 'lineTo'), 'generic mobility сохраняет семейный направленный знак')
})

const actor = (id, x, y) => ({ id, x, y })

test('продолжение Обессиливания даёт один истощающий луч и сохраняет урон с лечением', () => {
  const events = [
    {
      event_id: 'enervation-repeat-action', event_type: 'CombatActionUsed', command_id: 'enervation-repeat-command',
      actor_id: 'caster', target_ids: ['target'],
      payload: { action_id: 'enervation-repeat', spell_id: 'enervation', continuation: true },
    },
    {
      event_id: 'enervation-repeat-action-duplicate', event_type: 'CombatActionUsed', command_id: 'enervation-repeat-command',
      actor_id: 'caster', target_ids: ['target'],
      payload: { action_id: 'enervation-repeat', spell_id: 'enervation', continuation: true },
    },
    {
      event_id: 'enervation-repeat-damage', event_type: 'DamageApplied', command_id: 'enervation-repeat-command',
      actor_id: 'caster', target_ids: ['target'],
      payload: { spell_id: 'enervation', continuation: true, applied_amount: 12, damage_type: 'necrotic', hp_after: 40 },
    },
    {
      event_id: 'enervation-repeat-healing', event_type: 'HealingApplied', command_id: 'enervation-repeat-command',
      actor_id: 'caster', target_ids: ['caster'],
      payload: { spell_id: 'enervation', continuation: true, applied_amount: 6, hp_after: 36 },
    },
  ]
  const cues = animation.combatAnimationCuesFromEvents(events)
  const beams = cues.filter((cue) => cue.kind === 'beam')
  assert.equal(beams.length, 1)
  assert.equal(beams[0].id, 'enervation-repeat-action:enervation-repeat:beam')
  assert.equal(beams[0].kind, 'beam')
  assert.equal(beams[0].actorId, 'caster')
  assert.deepEqual(beams[0].targetIds, ['target'])
  assert.equal(beams[0].spellId, 'enervation')
  assert.equal(beams[0].school, 'necromancy')
  assert.equal(beams[0].chain, false)
  assert.equal(beams[0].damageType, 'necrotic')
  assert.ok(cues.some((cue) => cue.kind === 'impact' && cue.targetId === 'target' && cue.amount === 12))
  const healing = cues.find((cue) => cue.kind === 'channel' && cue.channelType === 'healing')
  assert.equal(healing?.spellId, 'enervation')
  const context = recordingContext()
  // Семейный вид (Г3) к концу такта гаснет целиком: луч проверяется в разгаре.
  effects.drawSpellEffect(context, scene(), { cue: beams[0], progress: .6, actors: [actor('caster', 1, 1), actor('target', 5, 1)] })
  assert.ok(context.ops.some((operation) => operation.op === 'lineTo'), 'beam cue должен дойти до renderer')
})

test('первичное Обессиливание тоже получает луч, а не общий channel', () => {
  const [cue] = animation.combatAnimationCuesFromEvents([{
    event_id: 'enervation-cast', event_type: 'SpellCast', command_id: 'enervation-cast',
    actor_id: 'caster', target_ids: ['target'],
    payload: { spell_id: 'enervation', kind: 'save', damage_type: 'necrotic' },
  }])
  assert.equal(cue.kind, 'beam')
  assert.equal(cue.spellId, 'enervation')
  assert.equal(cue.chain, false)
})

test('Огненные лучи и Мистический заряд создают по одному cue на подтверждённый луч без дублей', () => {
  const events = [
    {
      event_id: 'scorching-cast', event_type: 'SpellCast', command_id: 'scorching', actor_id: 'mage', target_ids: ['goblin'],
      payload: { spell_id: 'scorching-ray', kind: 'attack', damage_type: 'fire' },
    },
    {
      event_id: 'scorching-ray-1', event_type: 'AttackResolved', command_id: 'scorching', actor_id: 'mage', target_ids: ['goblin'],
      payload: { spell_id: 'scorching-ray', hit: true, target_id: 'goblin', damage_type: 'fire' },
    },
    {
      event_id: 'scorching-ray-1-damage', event_type: 'DamageApplied', command_id: 'scorching', actor_id: 'mage', target_ids: ['goblin'],
      payload: { spell_id: 'scorching-ray', applied_amount: 8, damage_type: 'fire', hp_after: 22 },
    },
    {
      event_id: 'scorching-ray-2', event_type: 'AttackResolved', command_id: 'scorching:beam:2', actor_id: 'mage', target_ids: ['orc'],
      payload: { spell_id: 'scorching-ray', hit: true, target_id: 'orc', damage_type: 'fire' },
    },
    {
      event_id: 'scorching-ray-2-damage', event_type: 'DamageApplied', command_id: 'scorching:beam:2', actor_id: 'mage', target_ids: ['orc'],
      payload: { spell_id: 'scorching-ray', applied_amount: 6, damage_type: 'fire', hp_after: 24 },
    },
    {
      event_id: 'eldritch-cast', event_type: 'SpellCast', command_id: 'eldritch', actor_id: 'warlock', target_ids: ['goblin'],
      payload: { spell_id: 'eldritch-blast', kind: 'attack', damage_type: 'force' },
    },
    {
      event_id: 'eldritch-ray-1', event_type: 'AttackResolved', command_id: 'eldritch', actor_id: 'warlock', target_ids: ['goblin'],
      payload: { spell_id: 'eldritch-blast', hit: true, target_id: 'goblin', damage_type: 'force' },
    },
    {
      event_id: 'eldritch-ray-1-damage', event_type: 'DamageApplied', command_id: 'eldritch', actor_id: 'warlock', target_ids: ['goblin'],
      payload: { spell_id: 'eldritch-blast', applied_amount: 7, damage_type: 'force', hp_after: 15 },
    },
    {
      event_id: 'eldritch-ray-2', event_type: 'AttackResolved', command_id: 'eldritch:beam:2', actor_id: 'warlock', target_ids: ['goblin'],
      payload: { spell_id: 'eldritch-blast', hit: true, target_id: 'goblin', damage_type: 'force' },
    },
    {
      event_id: 'eldritch-ray-2-damage', event_type: 'DamageApplied', command_id: 'eldritch:beam:2', actor_id: 'warlock', target_ids: ['goblin'],
      payload: { spell_id: 'eldritch-blast', applied_amount: 5, damage_type: 'force', hp_after: 10 },
    },
  ]
  const cues = animation.combatAnimationCuesFromEvents(events)
  const beams = cues.filter((cue) => cue.kind === 'beam')
  assert.equal(beams.length, 4)
  assert.deepEqual(beams.map((cue) => cue.targetIds), [['goblin'], ['orc'], ['goblin'], ['goblin']])
  assert.ok(beams.every((cue) => cue.chain === false), 'отдельный луч не должен превращаться в цепь')
  assert.equal(cues.filter((cue) => cue.kind === 'impact' && cue.tone === 'damage').length, 4)
})

test('реальный протокол Мистического заряда даёт отдельный cue на каждый луч', () => {
  const state = normalizeCampaignState({
    sessionCode: 'SPELL-EFFECTS-BEAMS', partyMemberIds: ['warlock'],
    players: [{ id: 'warlock', character: 'Кель', characterClass: 'warlock', level: 5, hp: 30, maxHp: 30, armor: 13, speed: 30, proficiency: 3,
      abilities: { str: 8, dex: 14, con: 14, int: 12, wis: 10, cha: 18 }, inventory: [], x: 1, y: 1 }],
    enemies: [
      { id: 'foe', name: 'Первый', hp: 60, maxHp: 60, armor: 10, speed: 30, abilities: { str: 8, dex: 8, con: 8, int: 8, wis: 8, cha: 8 }, x: 5, y: 1, alive: true },
      { id: 'foe-two', name: 'Второй', hp: 60, maxHp: 60, armor: 10, speed: 30, abilities: { str: 8, dex: 8, con: 8, int: 8, wis: 8, cha: 8 }, x: 5, y: 2, alive: true },
    ],
    scene: { turn: 1, cells: Array.from({ length: 100 }, (_, index) => ({ x: index % 10, y: Math.floor(index / 10), type: 'floor', revealed: true })) },
    mechanics: { combat: { active: true, round: 1, active_index: 0,
      initiative: [{ actor_id: 'warlock', total: 20 }, { actor_id: 'foe', total: 8 }],
      action_economy: { warlock: { action: true, bonus_action: true, reaction: true, movement: true, movement_spent: 0 } } } },
  })
  const dice = new DiceService({ rng: new SequenceDiceRng([18, 5, 18, 5]), idFactory: (() => { let serial = 0; return () => `visual-beam-${++serial}` })(), now: () => '2026-09-26T12:00:00.000Z' })
  const result = resolveCommand({ command_type: 'CastSpell', command_id: 'visual-beams', server_authoritative: true,
    actor_id: 'warlock', spell_id: 'eldritch-blast', target_id: 'foe', target_ids: ['foe', 'foe-two'] }, state,
  { diceService: dice, context: { serverAuthoritativeCombat: true, isAdmin: true } })
  const attackEvents = result.events.filter((event) => event.event_type === 'AttackResolved')
  assert.equal(attackEvents.length, 2)
  const beams = animation.combatAnimationCuesFromEvents(result.events).filter((cue) => cue.kind === 'beam')
  assert.equal(beams.length, 2)
  assert.deepEqual(beams.map((cue) => cue.targetIds), [['foe'], ['foe-two']])
  const replayed = result.events.reduce(applyGameEvent, state)
  const battleLogBeams = animation.combatAnimationCuesFromBattleLog(replayed.battleLog).filter((cue) => cue.kind === 'beam')
  assert.equal(battleLogBeams.length, 2, 'переподключение должно сохранить отдельные лучи')
})

test('нормализованный stored multi-ray command_id не сливает лучи и не дублирует impacts', () => {
  const events = [
    { event_id: 'stored-cast', event_type: 'SpellCast', command_id: 'stored-rays', actor_id: 'warlock', target_ids: ['a'], payload: { spell_id: 'eldritch-blast', kind: 'attack', damage_type: 'force' } },
    { event_id: 'stored-ray-a', event_type: 'AttackResolved', command_id: 'stored-rays', actor_id: 'warlock', target_ids: ['a'], payload: { spell_id: 'eldritch-blast', hit: true, target_id: 'a', damage_type: 'force' } },
    { event_id: 'stored-damage-a', event_type: 'DamageApplied', command_id: 'stored-rays', actor_id: 'warlock', target_ids: ['a'], payload: { spell_id: 'eldritch-blast', applied_amount: 4, damage_type: 'force', hp_after: 20 } },
    { event_id: 'stored-ray-b', event_type: 'AttackResolved', command_id: 'stored-rays', actor_id: 'warlock', target_ids: ['b'], payload: { spell_id: 'eldritch-blast', hit: true, target_id: 'b', damage_type: 'force' } },
    { event_id: 'stored-damage-b', event_type: 'DamageApplied', command_id: 'stored-rays', actor_id: 'warlock', target_ids: ['b'], payload: { spell_id: 'eldritch-blast', applied_amount: 5, damage_type: 'force', hp_after: 19 } },
    { event_id: 'stored-ray-a-second', event_type: 'AttackResolved', command_id: 'stored-rays', actor_id: 'warlock', target_ids: ['a'], payload: { spell_id: 'eldritch-blast', hit: true, target_id: 'a', damage_type: 'force' } },
    { event_id: 'stored-damage-a-second', event_type: 'DamageApplied', command_id: 'stored-rays', actor_id: 'warlock', target_ids: ['a'], payload: { spell_id: 'eldritch-blast', applied_amount: 6, damage_type: 'force', hp_after: 14 } },
  ]
  const cues = animation.combatAnimationCuesFromEvents(events)
  const beams = cues.filter((cue) => cue.kind === 'beam')
  assert.equal(beams.length, 3)
  assert.deepEqual(beams.map((cue) => cue.id), ['stored-ray-a:beam', 'stored-ray-b:beam', 'stored-ray-a-second:beam'])
  assert.equal(cues.filter((cue) => cue.kind === 'impact' && cue.tone === 'damage').length, 3)
})

test('режим reduced cue определяется общим решением потребителя, а не только системной настройкой', () => {
  const cue = { id: 'reduced-cue', kind: 'beam', actorId: 'mage', targetIds: ['target'], spellId: 'enervation', school: 'necromancy', chain: false, durationMs: 560, motion: 'reduced' }
  assert.equal(animation.combatAnimationUsesReducedMotion(cue), true)
})

test('событие и журнал передают новую геометрию, старый журнал не получает версию из каталога', () => {
  const [confirmed] = animation.combatAnimationCuesFromEvents([{
    event_id: 'circle-cast', event_type: 'SpellCast', actor_id: 'mage',
    payload: { spell_id: 'fireball', from: { x: 1, y: 1 }, to: { x: 4, y: 4 },
      area_shape: 'sphere', radius_feet: 20, area_geometry_version: 'circle-grid-v2', area_grid_origin: { x: 4, y: 4 } },
  }])
  assert.equal(confirmed.geometryVersion, 'circle-grid-v2')
  assert.deepEqual(confirmed.gridOrigin, { x: 4, y: 4 })
  const base = { id: 'log-circle', type: 'spell', actorId: 'mage', spellId: 'fireball',
    from: { x: 1, y: 1 }, to: { x: 4, y: 4 }, area: { x: 4, y: 4, radiusFeet: 20 } }
  const [legacy] = animation.combatAnimationCuesFromBattleLog([base])
  assert.equal(legacy.geometryVersion, undefined)
  const [current] = animation.combatAnimationCuesFromBattleLog([{ ...base,
    area: { ...base.area, geometryVersion: 'circle-grid-v2', gridOrigin: { x: 4, y: 4 } } }])
  assert.equal(current.geometryVersion, 'circle-grid-v2')
  assert.deepEqual(current.gridOrigin, { x: 4, y: 4 })
})

test('2D-полёт Огненного шара приходит в gridOrigin при отличающемся центре выбора', () => {
  const context = recordingContext()
  effects.drawSpellEffect(context, scene(), {
    cue: {
      id: 'fireball-offset-grid-origin', kind: 'burst', actorId: 'mage', targetIds: [],
      spellId: 'fireball', school: 'evocation', origin: { x: 1, y: 1 }, center: { x: 4, y: 4 },
      gridOrigin: { x: 6, y: 2 }, geometryVersion: 'circle-grid-v2', shape: 'sphere', sizeFeet: 20, durationMs: 1000,
    },
    progress: .56, reducedMotion: false, detail: 'full', actors: [actor('mage', 1, 1)],
  })
  assert.ok(context.ops.some((operation) => operation.op === 'arc' && operation.x === 144 && operation.y === 48),
    'плоский снаряд должен прийти в авторитетное пересечение сетки')
})

test('конец полёта к grid-origin не смещается площадью первой задетой цели', () => {
  const context = recordingContext()
  effects.drawSpellEffect(context, scene(), {
    cue: { id: 'circle-flight', kind: 'projectile', actorId: 'caster', targetIds: ['large'],
      from: { x: 1, y: 1 }, to: { x: 4, y: 4 }, targetGridOrigin: { x: 4, y: 4 },
      projectileCount: 1, spellId: 'fireball', school: 'evocation', durationMs: 500 },
    actors: [actor('caster', 1, 1), { ...actor('large', 4, 4), footprint: { version: 1, size: 2 } }],
    progress: 1, detail: 'full', reducedMotion: false,
  })
  assert.ok(context.ops.some((operation) => operation.op === 'arc' && operation.x === 96 && operation.y === 96),
    'снаряд прибывает на пересечение4×24, а не в центр большой фигуры')
})

test('Скороход сохраняет одинаковый cue для HTTP и SSE и отмечает обе видимые цели в 2D', () => {
  const event = { event_id: 'cast-longstrider', event_type: 'SpellCast', command_id: 'cast-command', actor_id: 'caster', target_ids: ['caster', 'ally'], payload: { spell_id: 'longstrider', kind: 'buff' } }
  const live = animation.combatAnimationCuesFromEvents([event,
    { event_id: 'condition-a', event_type: 'ConditionAdded', actor_id: 'caster', target_ids: ['caster'], payload: { condition: 'longstrider' } },
    { event_id: 'condition-b', event_type: 'ConditionAdded', actor_id: 'caster', target_ids: ['ally'], payload: { condition: 'longstrider' } },
  ])
  const synced = animation.combatAnimationCuesFromBattleLog([{ id: 'cast-longstrider', type: 'spell', actorId: 'caster', targetId: 'caster', targetIds: ['caster', 'ally'], spellId: 'longstrider' }])
  assert.equal(live.length, 1)
  assert.equal(synced.length, 1)
  assert.equal(live[0].id, synced[0].id)
  assert.deepEqual(effects.spellChannelTargetIds(live[0]), ['caster', 'ally'])
  assert.deepEqual(effects.spellChannelTargetIds(synced[0]), ['caster', 'ally'])
  const context = recordingContext()
  effects.drawSpellEffect(context, scene(), { cue: live[0], progress: .5, actors: [actor('caster', 1, 1), actor('ally', 2, 1)] })
  assert.equal(context.ops.filter((op) => op.op === 'fillText').length, 2)
  const hiddenContext = recordingContext()
  effects.drawSpellEffect(hiddenContext, scene(8, 8, [{ x: 2, y: 1 }]), { cue: live[0], progress: .5, actors: [actor('caster', 1, 1), actor('ally', 2, 1)] })
  assert.equal(hiddenContext.ops.filter((op) => op.op === 'fillText').length, 1)
  const neutralCue = { ...live[0], targetIds: ['npc'] }
  const neutralContext = recordingContext()
  effects.drawSpellEffect(neutralContext, scene(), { cue: neutralCue, progress: .5, actors: [{ ...actor('npc', 2, 1), kind: 'neutral' }] })
  assert.equal(neutralContext.ops.filter((op) => op.op === 'fillText').length, 1)
  const empty = animation.combatAnimationCuesFromBattleLog([{ id: 'empty', type: 'spell', actorId: 'caster', targetIds: [], spellId: 'longstrider' }])[0]
  assert.deepEqual(effects.spellChannelTargetIds(empty), [], 'фильтрация не подменяет скрытых получателей кастером')
  const emptyContext = recordingContext()
  effects.drawSpellEffect(emptyContext, scene(), { cue: empty, progress: .5, actors: [actor('caster', 1, 1)] })
  assert.equal(emptyContext.ops.filter((op) => op.op === 'fillText').length, 0)
})

test('2D combat endpoint центрирует large actor и безопасно возвращается к anchor в неполном тумане', () => {
  const actors = [
    { id: 'mage', x: 1, y: 1, footprint: { version: 1, size: 2 } },
    { id: 'target', x: 4, y: 1, footprint: { version: 1, size: 2 } },
  ]
  const cue = {
    id: 'large-channel', kind: 'channel', actorId: 'mage', targetId: 'target',
    spellId: 'healing-word', school: 'evocation', channelType: 'healing', amount: 4,
    durationMs: 480,
  }
  const fullContext = recordingContext()
  render.drawBoardEffects(fullContext, scene(), [effects.createSpellEffectRenderer({ cue, progress: .5, actors, signature: false })])
  const fullArc = fullContext.ops.find((operation) => operation.op === 'arc')
  assert.equal(fullArc.x, 120, 'полностью раскрытая 2×2 цель получает центр x+1')
  assert.equal(fullArc.y, 48, 'полностью раскрытая 2×2 цель получает центр y+1')

  const partialContext = recordingContext()
  render.drawBoardEffects(partialContext, scene(8, 8, [{ x: 5, y: 1 }]), [
    effects.createSpellEffectRenderer({ cue, progress: .5, actors, signature: false }),
  ])
  const partialArc = partialContext.ops.find((operation) => operation.op === 'arc')
  assert.equal(partialArc.x, 108, 'неполный footprint остаётся на одноклеточном anchor')
  assert.equal(partialArc.y, 36, 'неполный footprint не раскрывает вторую строку')
})

test('2D chain lightning branches every secondary from the primary endpoint', () => {
  const actors = [
    actor('mage', 1, 1),
    actor('primary', 4, 1),
    actor('secondary-a', 2, 4),
    actor('secondary-b', 6, 4),
  ]
  const cue = {
    id: 'chain-branch', kind: 'beam', actorId: 'mage', targetIds: ['primary', 'secondary-a', 'secondary-b'],
    spellId: 'chain-lightning', school: 'evocation', chain: true, durationMs: 480,
  }
  const context = recordingContext()
  effects.drawSpellEffect(context, scene(), { cue, progress: 1, detail: 'minimal', reducedMotion: false, actors, signature: false })
  assert.deepEqual(context.ops.filter((operation) => operation.op === 'moveTo'), [
    { op: 'moveTo', x: 36, y: 36 },
    { op: 'moveTo', x: 108, y: 36 },
    { op: 'moveTo', x: 108, y: 36 },
  ])
  const ends = context.ops.filter((operation) => operation.op === 'lineTo')
  assert.ok(ends.some((operation) => operation.x === 108 && operation.y === 36))
  assert.ok(ends.some((operation) => operation.x === 60 && operation.y === 108))
  assert.ok(ends.some((operation) => operation.x === 156 && operation.y === 108))

  const genericContext = recordingContext()
  effects.drawSpellEffect(genericContext, scene(), {
    cue: { ...cue, id: 'generic-beam', spellId: 'eldritch-blast' },
    progress: 1, detail: 'minimal', reducedMotion: false, actors, signature: false,
  })
  assert.deepEqual(genericContext.ops.filter((operation) => operation.op === 'moveTo'), [
    { op: 'moveTo', x: 36, y: 36 },
    { op: 'moveTo', x: 108, y: 36 },
    { op: 'moveTo', x: 60, y: 108 },
  ])
})

test('2D chain lightning keeps a missing primary as a gap instead of connecting a secondary through it', () => {
  const context = recordingContext()
  effects.drawSpellEffect(context, scene(), {
    cue: {
      id: 'chain-missing-primary', kind: 'beam', actorId: 'mage',
      targetIds: ['primary', 'secondary-a', 'secondary-b'], spellId: 'chain-lightning',
      school: 'evocation', chain: true, durationMs: 480,
    },
    progress: 1, detail: 'minimal', reducedMotion: false,
    actors: [actor('mage', 1, 1), actor('secondary-a', 2, 4), actor('secondary-b', 6, 4)],
  })
  assert.equal(context.ops.some((operation) => operation.op === 'lineTo'), false)
})
test('каталог выбирает школу, геометрию и характер ключевых заклинаний', () => {
  assert.deepEqual(
    ['magic-missile', 'fire-bolt', 'hail-of-thorns'].map((id) => effects.spellVisualProfile(id).kind),
    ['projectile', 'projectile', 'channel'],
  )
  assert.equal(effects.spellVisualProfile('magic-missile').projectileCount, 3)
  assert.equal(effects.spellVisualProfile('magic-missile').school, 'evocation')
  assert.equal(effects.spellVisualProfile('aura-of-life').kind, 'aura')
  assert.equal(effects.spellVisualProfile('aura-of-life').radiusFeet, 30)
  assert.deepEqual(
    {
      kind: effects.spellVisualProfile('chain-lightning').kind,
      chain: effects.spellVisualProfile('chain-lightning').chain,
    },
    { kind: 'beam', chain: true },
  )
  assert.equal(effects.spellVisualProfile('summon-beast').kind, 'channel')
  assert.equal(effects.spellVisualProfile('summon-beast').school, 'conjuration')
  assert.equal(effects.spellVisualProfile('fireball').areaShape, 'sphere')
  assert.equal(effects.spellVisualProfile('fireball').sizeFeet, 20)
})

test('геометрия важнее названия: молния остаётся линией, луч холода — снарядом', () => {
  assert.equal(effects.spellVisualProfile('lightning-bolt').kind, 'burst')
  assert.equal(effects.spellVisualProfile('lightning-bolt').areaShape, 'line')
  assert.equal(effects.spellVisualProfile('ray-of-frost').kind, 'projectile')
  assert.equal(effects.spellVisualProfile('ray-of-enfeeblement').kind, 'beam')
  assert.notEqual(effects.spellEffectPalette('fireball').primary, effects.SPELL_SCHOOL_STYLES.evocation.primary)
  assert.equal(effects.spellEffectPalette('healing-word', { kind: 'healing' }).primary, '#75c993')
})

test('прямые save-уроны получают направленный cue по своей стихии', () => {
  const expected = {
    'vicious-mockery': 'channel',
    infestation: 'channel',
    'toll-the-dead': 'channel',
    'mind-sliver': 'channel',
    'sacred-flame': 'channel',
    'poison-spray': 'channel',
    blight: 'channel',
    'tasha-s-mind-whip': 'beam',
  }
  for (const [spellId, kind] of Object.entries(expected)) {
    assert.equal(effects.spellVisualProfile(spellId).kind, kind, spellId)
    if (spellId !== 'vicious-mockery' && spellId !== 'poison-spray' && spellId !== 'blight') {
      assert.ok(effects.spellVisualProfile(spellId).visualVariant, `${spellId}: target-local visual variant`)
    }
    const context = recordingContext()
    const cue = kind === 'beam'
      ? { id: `direct-${spellId}`, kind, actorId: 'mage', targetIds: ['target'], spellId, school: 'evocation', chain: false, durationMs: 560 }
      : { id: `direct-${spellId}`, kind, actorId: 'mage', targetId: 'target', spellId, school: 'evocation', channelType: 'cast', durationMs: 520 }
    // Семейный вид (Г3) к концу такта гаснет целиком: рисунок проверяется в разгаре.
    effects.drawSpellEffect(context, scene(), { cue, actors: [actor('mage', 1, 1), actor('target', 5, 1)], progress: .6, detail: 'full', reducedMotion: false })
    assert.ok(context.ops.some((operation) => operation.op === 'lineTo' || operation.op === 'arc'), `${spellId}: направленный рисунок`)
  }
})

test('Hail of Thorns сохраняет подготовительный channel и один подтверждённый burst по соседним целям', () => {
  const cues = animation.combatAnimationCuesFromEvents([
    {
      event_id: 'hail-cast', event_type: 'SpellCast', command_id: 'hail-cast', actor_id: 'ranger', target_ids: ['ranger'],
      payload: { spell_id: 'hail-of-thorns', kind: 'buff', damage_type: 'piercing' },
    },
    {
      event_id: 'hail-burst-a', event_type: 'DamageApplied', command_id: 'hail-attack', actor_id: 'ranger', target_ids: ['target-a'],
      payload: { spell_id: 'hail-of-thorns', burst: true, applied_amount: 5, damage_type: 'piercing', hp_after: 20 },
    },
    {
      event_id: 'hail-burst-b', event_type: 'DamageApplied', command_id: 'hail-attack', actor_id: 'ranger', target_ids: ['target-b'],
      payload: { spell_id: 'hail-of-thorns', burst: true, applied_amount: 5, damage_type: 'piercing', hp_after: 20 },
    },
  ])
  assert.equal(cues.filter((cue) => cue.kind === 'channel' && cue.spellId === 'hail-of-thorns').length, 1)
  const bursts = cues.filter((cue) => cue.kind === 'burst' && cue.spellId === 'hail-of-thorns')
  assert.equal(bursts.length, 1)
  assert.deepEqual(bursts[0].targetIds, ['target-a', 'target-b'])
  assert.equal(cues.filter((cue) => cue.kind === 'impact' && cue.tone === 'damage').length, 2)
})

test('семантические исключения сохраняют фазу и форму действующего эффекта', () => {
  assert.equal(effects.spellVisualProfile('investiture-of-ice').kind, 'channel')
  assert.equal(effects.spellVisualProfile('investiture-of-ice').family, 'cold')
  assert.equal(effects.spellVisualProfile('investiture-of-flame').kind, 'channel')
  assert.equal(effects.spellVisualProfile('investiture-of-flame').family, 'fire')
  assert.equal(effects.spellVisualProfile('dispel-evil-and-good').visualVariant, 'cancellation')
  assert.equal(effects.spellVisualProfile('counterspell').visualVariant, 'cancellation')
  assert.equal(effects.spellVisualProfile('mordenkainen-s-private-sanctum').kind, 'burst')
  assert.equal(effects.spellVisualProfile('mordenkainen-s-private-sanctum').areaShape, 'cube')
  assert.equal(effects.spellVisualProfile('mordenkainen-s-private-sanctum').sizeFeet, 100)
  const forbiddance = effects.spellVisualProfile('forbiddance')
  assert.equal(forbiddance.kind, 'channel')
  assert.match(forbiddance.familyNote, /не передал/u)
})

test('семантические семьи покрывают каталог, а школа остаётся только fallback', () => {
  const catalog = JSON.parse(readFileSync(join(repositoryRoot, 'data', 'dndsu-spells-0-6.json'), 'utf8')).spells
  const overrides = JSON.parse(readFileSync(join(repositoryRoot, 'data', 'dndsu-spell-mechanics-overrides.json'), 'utf8')).spells
  const allowed = new Set(['fire', 'cold', 'lightning', 'thunder', 'acid', 'poison', 'necrotic', 'radiant', 'force', 'psychic', 'healing', 'protection', 'control', 'teleport', 'summon', 'earth', 'wind', 'water', 'swarm', 'weapon', 'illusion', 'divination', 'light', 'darkness', 'environment', 'enchantment', 'restoration', 'invisibility', 'flight', 'mobility', 'transmutation', 'communication', 'utility', 'school'])
  const families = new Set(catalog.map((spell) => effects.spellEffectPalette(spell.id).family))
  assert.ok(catalog.length > 400)
  assert.ok(catalog.every((spell) => allowed.has(effects.spellEffectPalette(spell.id).family)))
  for (const ruleset of ['srd_5_2_1', 'dnd_5e_2014']) {
    const expected = catalog.filter(({ id }) => {
      const row = overrides[id]
      const edition = ruleset === 'dnd_5e_2014' ? row?.mechanics2014 : undefined
      const shared = row && (!row.mechanics2014 || 'kind' in row)
      return ['partial', 'verified'].includes(edition?.mechanicsSupport ?? row?.mechanicsSupport ?? (shared ? 'partial' : 'heuristic'))
    })
    const executable = catalog.filter(({ id }) => ['partial', 'verified'].includes(canonicalCombatSpellFor(id, ruleset)?.mechanicsSupport))
    const summary = spellCatalogInfo(ruleset)
    assert.deepEqual(effects.spellVisualAudit(ruleset).map(({ id, mechanicsSupport }) => [id, mechanicsSupport]),
      catalog.map(({ id }) => [id, canonicalCombatSpellFor(id, ruleset).mechanicsSupport]), ruleset)
    assert.deepEqual(executable.map(({ id }) => id), expected.map(({ id }) => id), ruleset)
    assert.equal(executable.length, summary.partialMechanics + summary.verifiedMechanics, ruleset)
    assert.equal(catalog.length - executable.length, summary.heuristicMechanics + summary.rulingOnlyMechanics, ruleset)
    assert.deepEqual(executable.filter(({ id }) => effects.spellEffectPalette(id).family === 'school'), [], ruleset)
  }
  for (const family of ['fire', 'cold', 'lightning', 'thunder', 'acid', 'poison', 'necrotic', 'radiant', 'force', 'psychic', 'healing', 'protection', 'control', 'teleport', 'summon', 'earth', 'wind', 'water', 'swarm', 'weapon', 'illusion', 'divination', 'light', 'darkness', 'environment', 'enchantment', 'restoration', 'invisibility', 'flight', 'mobility', 'transmutation', 'communication', 'utility']) {
    assert.ok(families.has(family), `каталог не дал семейство ${family}`)
  }
  assert.equal([...families].includes('school'), false, 'каталог не должен молча падать в школьный fallback')
  const expected = {
    fireball: 'fire', 'ice-storm': 'cold', 'lightning-bolt': 'lightning', 'thunderwave': 'thunder',
    'melf-s-acid-arrow': 'acid', 'poison-spray': 'poison', 'inflict-wounds': 'necrotic', 'guiding-bolt': 'radiant',
    'magic-missile': 'force', 'vicious-mockery': 'psychic', 'healing-word': 'healing', shield: 'protection',
    web: 'control', 'silence': 'control', 'misty-step': 'teleport', 'summon-beast': 'summon', 'minor-illusion': 'illusion',
    catapult: 'earth', 'gust-of-wind': 'wind', maelstrom: 'water', 'insect-plague': 'swarm', 'cloud-of-daggers': 'weapon', knock: 'thunder',
  }
  for (const [spellId, family] of Object.entries(expected)) assert.equal(effects.spellEffectPalette(spellId).family, family, spellId)
  const soundExpected = {
    'shape-water': 'water', 'create-or-destroy-water': 'water', 'wall-of-water': 'water', 'water-breathing': 'water',
    'mold-earth': 'earth', 'move-earth': 'earth', 'stone-shape': 'earth', 'wall-of-stone': 'earth',
    'gust-of-wind': 'wind', 'air-bubble': 'wind', 'fog-cloud': 'wind', infestation: 'swarm', 'insect-plague': 'swarm',
  }
  for (const [spellId, soundFamily] of Object.entries(soundExpected)) assert.equal(effects.spellEffectPalette(spellId).soundFamily, soundFamily, spellId)
  const audit = effects.spellVisualAudit()
  assert.equal(audit.length, 439)
  assert.equal(new Set(audit.map((entry) => entry.id)).size, audit.length)
  assert.ok(audit.every((entry) => ['projectile', 'burst', 'beam', 'aura', 'channel'].includes(entry.kind)))
  assert.ok(audit.every((entry) => entry.family !== 'school' && entry.note && entry.soundFamily && entry.kind))
})

test('каждое семейство имеет читаемый Canvas-след в общей burst-отрисовке', () => {
  const representatives = {
    fire: 'fireball', cold: 'ice-storm', lightning: 'lightning-bolt', thunder: 'thunderwave', acid: 'melf-s-acid-arrow',
    poison: 'cloudkill', necrotic: 'inflict-wounds', radiant: 'guiding-bolt', force: 'magic-missile', psychic: 'vicious-mockery',
    healing: 'healing-word', protection: 'shield', control: 'web', teleport: 'misty-step', summon: 'summon-beast',
    earth: 'catapult', wind: 'gust-of-wind', water: 'maelstrom', swarm: 'insect-plague', weapon: 'cloud-of-daggers',
    illusion: 'minor-illusion', divination: 'detect-magic', light: 'light', darkness: 'darkness', environment: 'mold-earth',
    enchantment: 'charm-person', restoration: 'lesser-restoration', invisibility: 'invisibility', flight: 'fly', mobility: 'longstrider',
    transmutation: 'polymorph', communication: 'message', utility: 'mage-hand', silence: 'silence', school: 'unknown-arcane-spell',
  }
  for (const [family, spellId] of Object.entries(representatives)) {
    const context = recordingContext()
    const line = family === 'lightning'
    effects.drawSpellEffect(context, scene(), {
      cue: {
        id: `family-${family}`, kind: 'burst', actorId: 'mage', targetIds: [], spellId, school: 'evocation',
        origin: { x: 1, y: 1 }, center: { x: 3, y: 3 }, shape: line ? 'line' : 'sphere', sizeFeet: 10, durationMs: 480,
      }, actors: [actor('mage', 1, 1)], progress: .75, detail: 'full', reducedMotion: false,
    })
    assert.ok(
      context.ops.some((operation) => (
        operation.op === 'lineTo' || operation.op === 'arc'
        || ((operation.op === 'fillRect' || operation.op === 'strokeRect') && operation.width > 0 && operation.height > 0)
      )),
      `${family} (${spellId}) не оставил читаемого Canvas-следа`,
    )
  }
})

test('cue Fireball читает точку из реального SpellCast engine event', () => {
  const target = { x: 6, y: 2 }
  const cells = Array.from({ length: 12 * 8 }, (_, index) => ({
    x: index % 12, y: Math.floor(index / 12), type: 'floor', revealed: true,
  }))
  const state = normalizeCampaignState({
    players: [{ id: 'mage', character: 'Маг', role: 'Волшебник', level: 5, hp: 30, maxHp: 30, armor: 12, speed: 30, proficiency: 3, abilities: { int: 18, dex: 12 }, inventory: [], x: 1, y: 2 }],
    enemies: [{ id: 'goblin', name: 'Гоблин', hp: 20, maxHp: 20, armor: 10, speed: 30, abilities: { dex: 8 }, x: target.x, y: target.y, alive: true }],
    scene: { turn: 1, cells },
    mechanics: {
      resources: { mage: { spell_slots_3: { current: 2, max: 2 } } },
      combat: {
        active: true, round: 1, initiative: [{ actor_id: 'mage', total: 20 }, { actor_id: 'goblin', total: 8 }], active_index: 0,
        action_economy: {
          mage: { action: true, bonus_action: true, reaction: true, movement: true, movement_spent: 0 },
          goblin: { action: true, bonus_action: true, reaction: true, movement: true, movement_spent: 0 },
        },
      },
    },
  })
  const dice = new DiceService({ rng: new SequenceDiceRng(Array(30).fill(2)), idFactory: (() => { let id = 0; return () => `spell-effect-roll-${++id}` })(), now: () => '2026-09-17T12:00:00.000Z' })
  const result = resolveCommand({ command_type: 'CastSpell', command_id: 'engine-fireball', actor_id: 'mage', spell_id: 'fireball', to: target, server_authoritative: true }, state, {
    diceService: dice,
    context: { serverAuthoritativeCombat: true, isAdmin: true },
  })
  const event = result.events.find((entry) => entry.event_type === 'SpellCast')
  assert.deepEqual(event?.payload?.to, target, 'engine должен записать авторитетную точку заклинания')
  const [cue] = animation.combatAnimationCuesFromEvents([event])
  assert.equal(cue.kind, 'burst')
  assert.deepEqual(cue.center, target, '3D и 2D cue должны лететь к точке, а не к первой цели')
})

test('реальный Misty Step становится одним teleport channel без walk cue', () => {
  const target = { x: 4, y: 2 }
  const cells = Array.from({ length: 8 * 6 }, (_, index) => ({ x: index % 8, y: Math.floor(index / 8), type: 'floor', revealed: true }))
  const state = normalizeCampaignState({
    players: [{ id: 'mage', character: 'Маг', role: 'Волшебник', level: 5, hp: 30, maxHp: 30, armor: 12, speed: 30, proficiency: 3, abilities: { int: 18, dex: 12 }, inventory: [], x: 1, y: 2 }],
    enemies: [], scene: { turn: 1, cells },
    mechanics: {
      resources: { mage: { spell_slots_2: { current: 2, max: 2 } } },
      combat: { active: true, round: 1, initiative: [{ actor_id: 'mage', total: 20 }], active_index: 0, action_economy: { mage: { action: true, bonus_action: true, reaction: true, movement: true, movement_spent: 0 } } },
    },
  })
  const result = resolveCommand({ command_type: 'CastSpell', command_id: 'engine-misty-step', actor_id: 'mage', spell_id: 'misty-step', to: target, server_authoritative: true }, state, {
    diceService: new DiceService({ rng: new SequenceDiceRng([]), idFactory: (() => { let id = 0; return () => `teleport-roll-${++id}` })(), now: () => '2026-09-18T12:00:00.000Z' }),
    context: { serverAuthoritativeCombat: true, isAdmin: true },
  })
  assert.ok(result.events.some((event) => event.event_type === 'ActorMoved' && event.payload?.teleport === true))
  const cues = animation.combatAnimationCuesFromEvents(result.events)
  const teleport = cues.filter((cue) => cue.kind === 'channel' && cue.channelType === 'teleport')
  assert.equal(teleport.length, 1)
  assert.equal(cues.filter((cue) => cue.kind === 'move').length, 0)
  assert.deepEqual(teleport[0].from, { x: 1, y: 2 })
  assert.deepEqual(teleport[0].position, target)
})

test('шесть основных школ различаются и цветом, и поведением', () => {
  const schools = ['evocation', 'abjuration', 'necromancy', 'enchantment', 'conjuration', 'transmutation']
  const styles = schools.map((school) => effects.SPELL_SCHOOL_STYLES[school])
  assert.equal(new Set(styles.map((style) => style.primary)).size, schools.length)
  assert.deepEqual(
    styles.map((style) => style.behavior),
    ['flash', 'dome', 'inward', 'wave', 'materialize', 'morph'],
  )
  assert.ok(styles.every((style) => /^#[0-9a-f]{6}$/iu.test(style.primary)), 'палитра должна оставаться контролируемой, без CSS-неона')
})

test('живой пакет создаёт projectile, burst, beam, aura, channel, лечение, призыв и концентрацию', () => {
  const cues = animation.combatAnimationCuesFromEvents([
    { event_id: 'cast-mm', command_id: 'mm', event_type: 'SpellCast', actor_id: 'mage', target_ids: ['goblin'], payload: { spell_id: 'magic-missile', kind: 'damage', damage_type: 'force' } },
    { event_id: 'cast-fireball', command_id: 'fireball', event_type: 'SpellCast', actor_id: 'mage', target_ids: ['goblin', 'orc'], payload: { spell_id: 'fireball', kind: 'area-save', damage_type: 'fire' } },
    { event_id: 'cast-chain', command_id: 'chain', event_type: 'SpellCast', actor_id: 'mage', target_ids: ['goblin', 'orc', 'troll'], payload: { spell_id: 'chain-lightning', kind: 'save', damage_type: 'lightning' } },
    { event_id: 'cast-aura', command_id: 'aura', event_type: 'SpellCast', actor_id: 'cleric', target_ids: ['cleric'], payload: { spell_id: 'aura-of-life', kind: 'buff', concentration: true } },
    { event_id: 'concentration-start', command_id: 'aura', event_type: 'ConcentrationStarted', actor_id: 'cleric', target_ids: ['cleric'], payload: { effect_id: 'aura-of-life:aura' } },
    { event_id: 'heal', command_id: 'heal', event_type: 'HealingApplied', actor_id: 'cleric', target_ids: ['fighter'], payload: { spell_id: 'healing-word', applied_amount: 7 } },
    { event_id: 'summon', command_id: 'summon', event_type: 'SummonedCreatureCreated', actor_id: 'druid', target_ids: ['beast'], payload: { summon: { id: 'beast', sourceSpellId: 'summon-beast', x: 4, y: 3 } } },
    { event_id: 'concentration-end', command_id: 'aura-end', event_type: 'ConcentrationEnded', actor_id: 'cleric', target_ids: ['cleric'], payload: { effect_id: 'aura-of-life:aura', reason: 'failed-save' } },
  ])
  assert.ok(cues.some((cue) => cue.kind === 'projectile' && cue.projectileCount === 3))
  assert.ok(cues.some((cue) => cue.kind === 'burst' && cue.shape === 'sphere' && cue.sizeFeet === 20))
  assert.ok(cues.some((cue) => cue.kind === 'beam' && cue.chain && cue.targetIds.length === 3))
  assert.ok(cues.some((cue) => cue.kind === 'aura' && cue.auraType === 'spell' && cue.radiusFeet === 30))
  assert.ok(cues.some((cue) => cue.kind === 'aura' && cue.auraType === 'concentration' && cue.active))
  assert.ok(cues.some((cue) => cue.kind === 'aura' && cue.auraType === 'concentration' && !cue.active))
  assert.ok(cues.some((cue) => cue.kind === 'channel' && cue.channelType === 'healing' && cue.amount === 7))
  assert.equal(cues.some((cue) => cue.kind === 'impact' && cue.tone === 'healing'), false)
  assert.ok(cues.some((cue) => cue.kind === 'channel' && cue.channelType === 'summon' && cue.position.x === 4))
})

test('Волшебная стрела сохраняет явное назначение каждого дротика в animation cue', () => {
  const [cue] = animation.combatAnimationCuesFromEvents([{
    event_id: 'cast-mm-explicit', command_id: 'mm-explicit', event_type: 'SpellCast', actor_id: 'mage', target_ids: ['goblin', 'orc'],
    payload: { spell_id: 'magic-missile', kind: 'damage', damage_type: 'force', missile_target_ids: ['goblin', 'goblin', 'goblin', 'orc'] },
  }, {
    event_id: 'damage-mm-explicit', command_id: 'mm-explicit', event_type: 'DamageApplied', actor_id: 'mage', target_ids: ['goblin'],
    payload: { spell_id: 'magic-missile', projectile_count: 4, blocked_by_shield: false, damage_type: 'force' },
  }])
  assert.equal(cue.kind, 'projectile')
  assert.deepEqual(cue.projectileTargetIds, ['goblin', 'goblin', 'goblin', 'orc'])
  assert.equal(cue.projectileCount, 4)
})

test('AttackResolved передаёт вид атаки, снимок снаряжения и концы серверной траектории', () => {
  const [cue] = animation.combatAnimationCuesFromEvents([{
    event_id: 'attack-bow', command_id: 'attack-bow', event_type: 'AttackResolved', actor_id: 'hero', target_ids: ['goblin'],
    payload: {
      hit: true,
      attack_kind: 'ranged',
      attack_visual: { version: 1, equipment: 'bow' },
      trajectory: [{ x: 1, y: 2 }, { x: 2, y: 2 }, { x: 5, y: 3 }],
    },
  }])
  assert.equal(cue.kind, 'strike')
  assert.equal(cue.attackKind, 'ranged')
  assert.equal(cue.equipment, 'bow')
  assert.deepEqual(cue.from, { x: 1, y: 2 })
  assert.deepEqual(cue.to, { x: 5, y: 3 })
  assert.equal(animation.strikeImpactProgress(cue), .72)
})

test('v2 attack snapshot доносит loadout в strike cue и сохраняет старый anchor trajectory', () => {
  const [cue] = animation.combatAnimationCuesFromEvents([{
    event_id: 'attack-crossbow', command_id: 'attack-crossbow', event_type: 'AttackResolved', actor_id: 'hero', target_ids: ['goblin'],
    payload: {
      hit: true,
      attack_visual: {
        version: 2,
        equipment: 'unknown',
        loadout: { main_hand: { model_key: 'heavy-crossbow', variant: 'default' }, off_hand: null },
      },
      trajectory: [{ x: 2, y: 1 }, { x: 6, y: 1 }],
    },
  }])
  assert.deepEqual(cue.loadout, { main_hand: { model_key: 'heavy-crossbow' }, off_hand: null })
  assert.deepEqual(cue.from, { x: 2, y: 1 })
  assert.deepEqual(cue.to, { x: 6, y: 1 })
  assert.equal(animation.strikeImpactProgress(cue), .72)
})

test('старый AttackResolved остаётся generic strike и не угадывает дальний бой по дальности', () => {
  const [cue] = animation.combatAnimationCuesFromEvents([{
    event_id: 'attack-old', command_id: 'attack-old', event_type: 'AttackResolved', actor_id: 'goblin', target_ids: ['hero'],
    payload: { hit: true, range_feet: 60, item_name: 'Метательное копьё' },
  }])
  assert.equal(cue.kind, 'strike')
  assert.equal(cue.attackKind, undefined)
  assert.equal(cue.equipment, undefined)
  assert.equal(cue.from, undefined)
  assert.equal(cue.to, undefined)
  assert.equal(animation.strikeImpactProgress(cue), .3)
})

test('итоговая поза смерти ждёт начала своего клипа и не опережает удар', () => {
  const cues = animation.combatAnimationCuesFromEvents([
    {
      event_id: 'attack-defeat', command_id: 'attack-defeat', event_type: 'AttackResolved', actor_id: 'hero', target_ids: ['goblin'],
      payload: { hit: true, attack_kind: 'ranged', attack_visual: { version: 1, equipment: 'bow' }, trajectory: [{ x: 1, y: 1 }, { x: 5, y: 1 }] },
    },
    {
      event_id: 'damage-defeat', command_id: 'attack-defeat', event_type: 'DamageApplied', actor_id: 'hero', target_ids: ['goblin'],
      payload: { applied_amount: 9, hp_after: 0, damage_type: 'piercing' },
    },
  ])
  assert.deepEqual(cues.map((cue) => cue.kind), ['strike', 'death'])
  assert.equal(animation.shouldDeferDefeat('goblin', undefined, cues), true)
  assert.equal(animation.shouldDeferDefeat('goblin', cues[0], [cues[1]]), true)
  assert.equal(animation.shouldDeferDefeat('goblin', undefined, [cues[1]]), true, 'между ударом и началом death клипа труп не мелькает на один кадр')
  assert.equal(animation.shouldDeferDefeat('goblin', cues[1], []), false)
  assert.equal(animation.shouldDeferDefeat('goblin', undefined, [{ id: 'impact', kind: 'impact', targetId: 'goblin', amount: 4, tone: 'damage', durationMs: 360 }, cues[1]]), true)
  const prone = { id: 'condition-prone', kind: 'condition', targetId: 'goblin', condition: 'prone', label: 'Сбит с ног', durationMs: 420 }
  assert.equal(animation.shouldDeferDefeat('goblin', undefined, [prone]), true, 'итоговая prone-поза ждёт condition cue')
  assert.equal(animation.shouldDeferDefeat('goblin', prone, []), false, 'активная condition cue уже объясняет позу')
  assert.equal(animation.shouldDeferDefeat('goblin', undefined, []), false)
})

test('резервный журнал доставляет те же поля атаки без чтения текущего инвентаря', () => {
  const [cue] = animation.combatAnimationCuesFromBattleLog([{
    id: 'attack-thrown', type: 'attack', actorId: 'hero', targetId: 'goblin',
    roll: { total: 17, difficulty: 12, hit: true }, damage: 4,
    attackKind: 'thrown', attackVisual: { version: 1, equipment: 'dagger' },
    trajectory: [{ x: 2, y: 1 }, { x: 6, y: 1 }],
  }])
  assert.equal(cue.attackKind, 'thrown')
  assert.equal(cue.equipment, 'dagger')
  assert.deepEqual(cue.from, { x: 2, y: 1 })
  assert.deepEqual(cue.to, { x: 6, y: 1 })
})

test('лечение без величины доходит до клетки словом: пакет отдаёт отсутствие, а не ноль', () => {
  // У чужого лечения санитайзер снимает `applied_amount` целиком
  // (`eventForViewer`, `server/viewer-projection.mjs`), и «ноль вместо
  // отсутствия» — единственная развилка, которая отличает «зелье не
  // сработало» от «сработало, но числа не видно». Живёт она в `safeAmount`, и
  // без этой проверки подмена `null` на `0` оставляла корпус зелёным:
  // рисующий сторож ниже подаёт `amount: null` уже готовой репликой и до
  // разбора события не доходит вовсе.
  const [cue] = animation.combatAnimationCuesFromEvents([
    { event_id: 'heal-hidden', command_id: 'sip', event_type: 'HealingApplied', actor_id: 'goblin', target_ids: ['goblin'], payload: {} },
  ])
  assert.equal(cue.channelType, 'healing')
  assert.equal(cue.amount, null, 'снятая сервером величина обязана остаться отсутствующей, а не стать нулём')

  const context = recordingContext()
  render.drawBoardEffects(context, scene(), [
    effects.createSpellEffectRenderer({ cue, progress: .65, actors: [actor('goblin', 3, 3)], reducedMotion: false }),
  ])
  assert.ok(context.ops.some((operation) => operation.op === 'fillText' && operation.text === 'ЛЕЧЕНИЕ'))
  assert.equal(
    context.ops.some((operation) => operation.op === 'fillText' && String(operation.text).startsWith('+')),
    false,
    'над клеткой не должно быть «+0»',
  )
})

test('смазанный клинок над клеткой подписан в обеих формах — и чужой, и свой', () => {
  // Проекция обезличивает только карман противника (`publicConditionsFor`,
  // `server/viewer-projection.mjs`): у врага в клиент приезжает
  // `weapon-coated`, у героя — точная `weapon-coated:<item_instance_id>`.
  // Качественная подпись стоит под первую форму, и без запасной ветки над
  // клеткой героя общий гуманизатор рисовал «Weapon Coated:hero Blade» —
  // ключ вещи прямо на доске.
  const cues = animation.combatAnimationCuesFromEvents([
    { event_id: 'coat-foe', command_id: 'coat-foe', event_type: 'ConditionAdded', actor_id: 'spy', target_ids: ['spy'], payload: { condition: 'weapon-coated' } },
    { event_id: 'coat-hero', command_id: 'coat-hero', event_type: 'ConditionAdded', actor_id: 'hero', target_ids: ['hero'], payload: { condition: 'weapon-coated:hero-blade' } },
  ])
  assert.deepEqual(
    cues.filter((cue) => cue.kind === 'condition').map((cue) => cue.label),
    ['Клинок смазан', 'Клинок смазан ядом'],
  )
})

test('SpellAreaCreated использует точные клетки и не дублирует приблизительный burst', () => {
  const cues = animation.combatAnimationCuesFromEvents([
    { event_id: 'cast-web', command_id: 'web', event_type: 'SpellCast', actor_id: 'mage', payload: { spell_id: 'web', kind: 'area-save' } },
    {
      event_id: 'area-web',
      command_id: 'web',
      event_type: 'SpellAreaCreated',
      actor_id: 'mage',
      payload: {
        effect: {
          id: 'web:web',
          spell_id: 'web',
          center: { x: 3, y: 3 },
          cells: [{ x: 2, y: 2 }, { x: 3, y: 2 }],
          radius_feet: 20,
          area_shape: 'cube',
        },
      },
    },
  ])
  const bursts = cues.filter((cue) => cue.kind === 'burst')
  assert.equal(bursts.length, 1)
  assert.deepEqual(bursts[0].cells, [{ x: 2, y: 2 }, { x: 3, y: 2 }])
})

test('резервный боевой журнал сохраняет типы магии при повторном подключении', () => {
  const cues = animation.combatAnimationCuesFromBattleLog([
    { id: 'spell', type: 'spell', actorId: 'mage', targetId: 'goblin', spellId: 'magic-missile', spellName: 'Волшебная стрела' },
    { id: 'heal', type: 'healing', actorId: 'cleric', targetId: 'fighter', spellId: 'healing-word', healing: 5 },
    { id: 'summon', type: 'summon', actorId: 'druid', targetId: 'beast', spellId: 'summon-beast' },
    { id: 'focus-end', type: 'concentration-end', actorId: 'druid', spellId: 'summon-beast' },
  ])
  assert.deepEqual(
    cues.map((cue) => cue.kind),
    ['projectile', 'channel', 'channel', 'aura'],
  )
  assert.equal(cues[1].channelType, 'healing')
  assert.equal(cues[2].channelType, 'summon')
  assert.equal(cues[3].active, false)
})

test('observer battle log Misty Step объединяет spell и teleport move в один channel', () => {
  const cues = animation.combatAnimationCuesFromBattleLog([
    {
      id: 'misty-spell', type: 'spell', actorId: 'mage', spellId: 'misty-step', spellName: 'Туманный шаг',
      from: { x: 1, y: 2 }, to: { x: 4, y: 2 }, sceneTurn: 3, commandId: 'misty-command',
    },
    {
      id: 'misty-move', type: 'move', actorId: 'mage', from: { x: 1, y: 2 }, to: { x: 4, y: 2 },
      path: [{ x: 4, y: 2 }], sceneTurn: 3, commandId: 'misty-command', teleport: true,
    },
  ])
  const teleport = cues.filter((cue) => cue.kind === 'channel' && cue.channelType === 'teleport')
  assert.equal(teleport.length, 1)
  assert.equal(cues.some((cue) => cue.kind === 'move'), false)
  assert.deepEqual(teleport[0].from, { x: 1, y: 2 })
  assert.deepEqual(teleport[0].position, { x: 4, y: 2 })
})

test('Thunder Step даёт departure thunder burst перед teleport channel и уроном', () => {
  const cues = animation.combatAnimationCuesFromEvents([
    {
      event_id: 'thunder-cast', command_id: 'thunder-command', event_type: 'SpellCast', actor_id: 'mage', target_ids: [],
      payload: { spell_id: 'thunder-step', kind: 'teleport', damage_type: 'thunder', from: { x: 1, y: 2 }, to: { x: 8, y: 2 } },
    },
    {
      event_id: 'thunder-move', command_id: 'thunder-command', event_type: 'ActorMoved', actor_id: 'mage', target_ids: ['mage'],
      payload: { from: { x: 1, y: 2 }, to: { x: 8, y: 2 }, teleport: true },
    },
    {
      event_id: 'thunder-damage', command_id: 'thunder-command', event_type: 'DamageApplied', actor_id: 'mage', target_ids: ['goblin'],
      payload: { applied_amount: 12, damage_type: 'thunder', hp_after: 8 },
    },
  ])
  const departure = cues.find((cue) => cue.kind === 'burst' && cue.presentationPhase === 'departure')
  const teleport = cues.find((cue) => cue.kind === 'channel' && cue.channelType === 'teleport')
  const impact = cues.find((cue) => cue.kind === 'impact' && cue.targetId === 'goblin')
  assert.ok(departure)
  assert.equal(departure.visualFamily, 'thunder')
  assert.deepEqual(departure.center, { x: 1, y: 2 })
  assert.ok(teleport)
  assert.equal(teleport.presentationPhase, 'arrival')
  assert.deepEqual(teleport.from, { x: 1, y: 2 })
  assert.deepEqual(teleport.position, { x: 8, y: 2 })
  assert.ok(impact)
  assert.equal(cues.some((cue) => cue.kind === 'move'), false)
  assert.equal(new Set(cues.map((cue) => cue.id)).size, cues.length)
  assert.ok(cues.indexOf(teleport) < cues.indexOf(departure))
  assert.ok(cues.indexOf(departure) < cues.indexOf(impact))
})

test('observer Thunder Step связывает departure с teleport move и не создаёт walk', () => {
  const cues = animation.combatAnimationCuesFromBattleLog([
    {
      id: 'thunder-spell', type: 'spell', actorId: 'mage', spellId: 'thunder-step', spellName: 'Громовой шаг',
      from: { x: 1, y: 2 }, to: { x: 8, y: 2 }, sceneTurn: 4, commandId: 'thunder-command', damageType: 'thunder',
    },
    {
      id: 'thunder-move', type: 'move', actorId: 'mage', from: { x: 1, y: 2 }, to: { x: 8, y: 2 },
      path: [{ x: 8, y: 2 }], sceneTurn: 4, commandId: 'thunder-command', teleport: true,
    },
  ])
  const departure = cues.find((cue) => cue.kind === 'burst' && cue.presentationPhase === 'departure')
  const teleport = cues.find((cue) => cue.kind === 'channel' && cue.channelType === 'teleport')
  assert.ok(departure)
  assert.equal(departure.visualFamily, 'thunder')
  assert.deepEqual(departure.center, { x: 1, y: 2 })
  assert.ok(teleport)
  assert.equal(teleport.presentationPhase, 'arrival')
  assert.equal(cues.some((cue) => cue.kind === 'move'), false)
})

test('обычная spell attack не дублируется physical strike, а weapon cantrip сохраняет его', () => {
  const hitCues = animation.combatAnimationCuesFromEvents([
    { event_id: 'bolt-cast', command_id: 'bolt-command', event_type: 'SpellCast', actor_id: 'mage', target_ids: ['goblin'], payload: { spell_id: 'fire-bolt', kind: 'attack', damage_type: 'fire' } },
    { event_id: 'bolt-attack', command_id: 'bolt-command', event_type: 'AttackResolved', actor_id: 'mage', target_ids: ['goblin'], payload: { spell_id: 'fire-bolt', hit: true, critical: false, target_id: 'goblin' } },
    { event_id: 'bolt-damage', command_id: 'bolt-command', event_type: 'DamageApplied', actor_id: 'mage', target_ids: ['goblin'], payload: { spell_id: 'fire-bolt', applied_amount: 7, damage_type: 'fire', hp_after: 13 } },
  ])
  assert.equal(hitCues.filter((cue) => cue.kind === 'strike').length, 0)
  assert.deepEqual(hitCues.find((cue) => cue.kind === 'projectile')?.targetOutcomes, { goblin: 'hit' })
  assert.equal(hitCues.filter((cue) => cue.kind === 'impact' && cue.tone === 'damage').length, 1)

  const missCues = animation.combatAnimationCuesFromEvents([
    { event_id: 'bolt-miss-cast', command_id: 'bolt-miss-command', event_type: 'SpellCast', actor_id: 'mage', target_ids: ['goblin'], payload: { spell_id: 'fire-bolt', kind: 'attack', damage_type: 'fire' } },
    { event_id: 'bolt-miss-attack', command_id: 'bolt-miss-command', event_type: 'AttackResolved', actor_id: 'mage', target_ids: ['goblin'], payload: { spell_id: 'fire-bolt', hit: false, target_id: 'goblin' } },
  ])
  assert.equal(missCues.filter((cue) => cue.kind === 'strike').length, 0)
  assert.equal(missCues.find((cue) => cue.kind === 'impact')?.tone, 'miss')

  const cantripCues = animation.combatAnimationCuesFromEvents([
    { event_id: 'blade-cast', command_id: 'blade-command', event_type: 'SpellCast', actor_id: 'mage', target_ids: ['goblin'], payload: { spell_id: 'booming-blade', kind: 'attack', damage_type: 'thunder' } },
    { event_id: 'blade-attack', command_id: 'blade-command', event_type: 'AttackResolved', actor_id: 'mage', target_ids: ['goblin'], payload: { spell_id: 'booming-blade', hit: true, attack_kind: 'melee', attack_visual: { version: 1, equipment: 'sword' }, target_id: 'goblin' } },
    { event_id: 'blade-damage', command_id: 'blade-command', event_type: 'DamageApplied', actor_id: 'mage', target_ids: ['goblin'], payload: { spell_id: 'booming-blade', applied_amount: 8, damage_type: 'slashing', hp_after: 12 } },
  ])
  assert.equal(cantripCues.filter((cue) => cue.kind === 'strike').length, 1)
})

test('Shield блокирует Magic Missile в presentation path без impact flash', () => {
  const events = [
    { event_id: 'shield-mm-cast', command_id: 'shield-mm', event_type: 'SpellCast', actor_id: 'mage', target_ids: ['goblin'], payload: { spell_id: 'magic-missile', kind: 'damage', damage_type: 'force' } },
    { event_id: 'shield-mm-damage', command_id: 'shield-mm', event_type: 'DamageApplied', actor_id: 'mage', target_ids: ['goblin'], payload: { spell_id: 'magic-missile', blocked_by_shield: true, applied_amount: 0, hp_before: 20, hp_after: 20, damage_type: 'force' } },
  ]
  const cues = animation.combatAnimationCuesFromEvents(events)
  const projectile = cues.find((cue) => cue.kind === 'projectile')
  assert.deepEqual(projectile?.targetOutcomes, { goblin: 'blocked' })
  assert.equal(cues.some((cue) => cue.kind === 'impact'), false)
})

test('обычное попадание Magic Missile сохраняет damage impact, а shield marker блокирует только miss', () => {
  const hitCues = animation.combatAnimationCuesFromEvents([
    { event_id: 'mm-hit-cast', command_id: 'mm-hit', event_type: 'SpellCast', actor_id: 'mage', target_ids: ['goblin'], payload: { spell_id: 'magic-missile', kind: 'damage', damage_type: 'force' } },
    { event_id: 'mm-hit-damage', command_id: 'mm-hit', event_type: 'DamageApplied', actor_id: 'mage', target_ids: ['goblin'], payload: { spell_id: 'magic-missile', blocked_by_shield: false, applied_amount: 5, hp_before: 20, hp_after: 15, damage_type: 'force' } },
  ])
  assert.equal(hitCues.find((cue) => cue.kind === 'projectile')?.targetOutcomes, undefined)
  assert.equal(hitCues.filter((cue) => cue.kind === 'impact' && cue.tone === 'damage').length, 1)

  const blocked = animation.combatAnimationCuesFromEvents([
    { event_id: 'blade-shielded-cast', command_id: 'blade-shielded', event_type: 'SpellCast', actor_id: 'mage', target_ids: ['goblin'], payload: { spell_id: 'booming-blade', kind: 'attack', damage_type: 'thunder' } },
    { event_id: 'blade-shielded-attack', command_id: 'blade-shielded', event_type: 'AttackResolved', actor_id: 'mage', target_ids: ['goblin'], payload: { spell_id: 'booming-blade', hit: false, shielded_by_reaction: true, target_id: 'goblin' } },
  ])
  const blockedStrike = blocked.find((cue) => cue.kind === 'strike')
  assert.equal(blockedStrike?.blocked, true)
  assert.equal(animation.attackOutcome(blockedStrike), 'blocked')

  const realHit = animation.combatAnimationCuesFromEvents([
    { event_id: 'blade-hit-cast', command_id: 'blade-hit', event_type: 'SpellCast', actor_id: 'mage', target_ids: ['goblin'], payload: { spell_id: 'booming-blade', kind: 'attack', damage_type: 'thunder' } },
    { event_id: 'blade-hit-attack', command_id: 'blade-hit', event_type: 'AttackResolved', actor_id: 'mage', target_ids: ['goblin'], payload: { spell_id: 'booming-blade', hit: true, critical: true, shielded_by_reaction: true, target_id: 'goblin' } },
  ])
  const hitStrike = realHit.find((cue) => cue.kind === 'strike')
  assert.equal(hitStrike?.blocked, undefined)
  assert.equal(animation.attackOutcome(hitStrike), 'critical')
})

test('battle log сохраняет только shield-blocked marker и не создаёт impact cue', () => {
  const initial = normalizeCampaignState({
    players: [{ id: 'mage', character: 'Маг', hp: 20, maxHp: 20, armor: 12, abilities: { int: 16 }, x: 1, y: 1 }],
    enemies: [{ id: 'goblin', name: 'Гоблин', hp: 20, maxHp: 20, armor: 12, abilities: { dex: 10 }, x: 3, y: 1, alive: true }],
    scene: { turn: 1, cells: Array.from({ length: 24 }, (_, index) => ({ x: index % 8, y: Math.floor(index / 8), type: 'floor', revealed: true })) },
    battleLog: [],
  })
  const cast = { event_id: 'battle-mm-cast', command_id: 'battle-mm', event_type: 'SpellCast', actor_id: 'mage', target_ids: ['goblin'], payload: { spell_id: 'magic-missile', name: 'Волшебная стрела', kind: 'damage', damage_type: 'force' } }
  const damage = { event_id: 'battle-mm-damage', command_id: 'battle-mm', event_type: 'DamageApplied', actor_id: 'mage', target_ids: ['goblin'], payload: { spell_id: 'magic-missile', blocked_by_shield: true, applied_amount: 0, raw_amount: 15, hp_before: 20, hp_after: 20, damage_type: 'force' } }
  const after = applyGameEvent(applyGameEvent(initial, cast), damage)
  assert.equal(after.battleLog.find((entry) => entry.type === 'spell')?.blocked, true)
  const cues = animation.combatAnimationCuesFromBattleLog(after.battleLog)
  assert.deepEqual(cues.find((cue) => cue.kind === 'projectile')?.targetOutcomes, { goblin: 'blocked' })
  assert.equal(cues.some((cue) => cue.kind === 'impact'), false)
})

test('observer spell attack outcomes не превращаются в physical strike, weapon cantrip остаётся ударом', () => {
  const cues = animation.combatAnimationCuesFromBattleLog([
    { id: 'observer-bolt', type: 'spell', actorId: 'mage', targetId: 'goblin', spellId: 'fire-bolt', commandId: 'observer-bolt-command', from: { x: 1, y: 2 }, to: { x: 5, y: 2 }, damageType: 'fire' },
    { id: 'observer-bolt-attack', type: 'attack', actorId: 'mage', targetId: 'goblin', spellId: 'fire-bolt', commandId: 'observer-bolt-command', roll: { total: 8, hit: true }, damage: 5, damageType: 'fire' },
    { id: 'observer-bolt-damage', type: 'spell-damage', actorId: 'mage', targetId: 'goblin', damage: 5, damageType: 'fire', hpAfter: 15 },
    { id: 'observer-blade', type: 'spell', actorId: 'mage', targetId: 'goblin', spellId: 'booming-blade', commandId: 'observer-blade-command', from: { x: 1, y: 2 }, to: { x: 2, y: 2 }, damageType: 'thunder' },
    { id: 'observer-blade-attack', type: 'attack', actorId: 'mage', targetId: 'goblin', spellId: 'booming-blade', commandId: 'observer-blade-command', attackKind: 'melee', attackVisual: { version: 1, equipment: 'sword' }, roll: { total: 18, hit: true }, damage: 6, damageType: 'slashing' },
  ])
  assert.equal(cues.filter((cue) => cue.kind === 'strike').length, 1)
  assert.deepEqual(cues.find((cue) => cue.kind === 'projectile')?.targetOutcomes, { goblin: 'hit' })
})

test('observer battle log сохраняет фактическую форму и радиус области', () => {
  const [cue] = animation.combatAnimationCuesFromBattleLog([{
    id: 'area-observer', type: 'spell', actorId: 'mage', spellId: 'burning-hands', spellName: 'Огненные ладони',
    from: { x: 1, y: 2 }, to: { x: 4, y: 2 }, area: { x: 4, y: 2, radiusFeet: 15, shape: 'cube', area_origin: 'point' },
  }])
  assert.equal(cue.kind, 'burst')
  assert.deepEqual(cue.center, { x: 4, y: 2 })
  assert.equal(cue.shape, 'cube')
  assert.equal(cue.sizeFeet, 15)
})

test('burst renderer получает клетки из общей areaCells и проходит через drawBoardEffects', () => {
  const context = recordingContext()
  const boardScene = scene()
  const cue = {
    id: 'fireball',
    kind: 'burst',
    actorId: 'mage',
    targetIds: [],
    spellId: 'fireball',
    school: 'evocation',
    origin: { x: 0, y: 0 },
    center: { x: 3, y: 3 },
    shape: 'sphere',
    sizeFeet: 5,
    durationMs: 480,
    motion: 'full',
    detail: 'full',
  }
  const renderer = effects.createSpellEffectRenderer({ cue, progress: .75, actors: [actor('mage', 0, 0)], reducedMotion: false })
  render.drawBoardEffects(context, boardScene, [renderer])
  assert.equal(context.ops.filter((operation) => operation.op === 'fillRect').length, 0)
  assert.equal(context.ops.filter((operation) => operation.op === 'strokeRect').length, 0)
  assert.ok(context.ops.some((operation) => operation.op === 'fill'))
  assert.ok(context.ops.some((operation) => operation.op === 'lineTo'))
  assert.equal(context.ops.filter((operation) => operation.op === 'save').length, context.ops.filter((operation) => operation.op === 'restore').length)
})

test('spellBurstCells ведёт линию крупного заклинателя от anchor, как wallCells сервера, и умеет вернуть fog footprint', () => {
  const board = scene(10, 8)
  setCell(board.map, 3, 1, { revealed: false })
  const cue = {
    id: 'large-line', kind: 'burst', actorId: 'mage', targetIds: [], spellId: 'lightning-bolt', school: 'evocation',
    origin: { x: 1, y: 1 }, center: { x: 6, y: 1 }, shape: 'line', originMode: 'self', sizeFeet: 10, durationMs: 480,
  }
  const actors = [{ id: 'mage', x: 1, y: 1, footprint: { version: 1, size: 2 } }]
  const all = effects.spellBurstCells(board.map, cue, actors, { includeHidden: true })
  const visible = effects.spellBurstCells(board.map, cue, actors)
  // Сервер шагает от anchor (1,1): 10 фт — две клетки, (2,1) и (3,1). Клетки
  // второго ряда площади линию не продлевают и не расширяют.
  assert.deepEqual(all, [{ x: 2, y: 1 }, { x: 3, y: 1 }])
  assert.ok(all.length > visible.length, 'fog footprint должен быть доступен 3D-проверке, но не 2D рисунку')
  assert.equal(visible.some((cell) => cell.x === 3 && cell.y === 1), false)
})

test('огненный шар летит к подтверждённой точке и только затем раскрывает площадь', () => {
  const [cue] = animation.combatAnimationCuesFromEvents([{
    event_id: 'cast-fireball-flight', command_id: 'fireball-flight', event_type: 'SpellCast', actor_id: 'mage', target_ids: ['goblin'],
    payload: { spell_id: 'fireball', kind: 'area-save', damage_type: 'fire' },
  }])
  const actors = [actor('mage', 1, 1), actor('goblin', 5, 1)]
  const flight = recordingContext()
  render.drawBoardEffects(flight, scene(), [effects.createSpellEffectRenderer({ cue, progress: .25, actors, reducedMotion: false })])
  assert.ok(flight.ops.some((operation) => operation.op === 'lineTo'), 'снаряд должен иметь видимую траекторию')
  assert.equal(flight.ops.some((operation) => operation.op === 'fillRect'), false, 'площадь не должна появляться до взрыва')

  const explosion = recordingContext()
  render.drawBoardEffects(explosion, scene(), [effects.createSpellEffectRenderer({ cue, progress: .9, actors, reducedMotion: false })])
  assert.ok(explosion.ops.some((operation) => operation.op === 'fill'), 'после полёта должна быть видна площадь взрыва')
})

test('огненный burst рисует движущиеся клубы, а не одинаковые стрелки по клеткам', () => {
  const cue = {
    id: 'fireball-clouds', kind: 'burst', actorId: 'mage', targetIds: [], spellId: 'fireball', school: 'evocation',
    origin: { x: 1, y: 1 }, center: { x: 4, y: 3 }, shape: 'sphere', sizeFeet: 20, durationMs: 850,
  }
  const actors = [actor('mage', 1, 1)]
  const context = recordingContext()
  effects.drawSpellEffect(context, scene(), { cue, actors, progress: 1, detail: 'full', reducedMotion: false })
  const clouds = context.ops.filter((operation) => operation.op === 'arc')
  assert.ok(clouds.length >= 16, 'у огненной волны должно быть несколько клубов и ядер')
  assert.ok(new Set(clouds.map((operation) => `${operation.x}:${operation.y}`)).size >= 8, 'клубы должны иметь разные движущиеся центры')
  assert.ok(Math.max(...clouds.map((operation) => operation.y)) - Math.min(...clouds.map((operation) => operation.y)) > 4 * 24,
    'клубы охватывают область, а не собираются в первых двух рядах клеток')
  assert.ok(context.ops.some((operation) => operation.op === 'set' && operation.property === 'fillStyle' && operation.value === '#e85b2f'))
  assert.ok(context.ops.some((operation) => operation.op === 'set' && operation.property === 'fillStyle' && operation.value === '#ffd27a'))
  assert.equal(context.ops.some((operation) => operation.op === 'strokeRect'), false)
})

test('явные miss и blocked не получают 2D вспышку попадания', () => {
  const actors = [actor('mage', 1, 1), actor('target', 5, 1), actor('other', 5, 3)]
  const projectile = {
    id: 'miss-projectile', kind: 'projectile', actorId: 'mage', targetIds: ['target'], from: { x: 1, y: 1 }, to: { x: 5, y: 1 },
    projectileCount: 1, spellId: 'fire-bolt', school: 'evocation', durationMs: 520, targetOutcomes: { target: 'miss' },
  }
  const projectileContext = recordingContext()
  effects.drawSpellEffect(projectileContext, scene(), { cue: projectile, actors, progress: 1, detail: 'full', reducedMotion: false })
  assert.equal(projectileContext.ops.some((operation) => operation.op === 'arc'), false)

  const beam = {
    id: 'blocked-beam', kind: 'beam', actorId: 'mage', targetIds: ['other'], from: { x: 1, y: 1 }, points: [{ x: 5, y: 3 }],
    spellId: 'chain-lightning', school: 'evocation', durationMs: 560, chain: true, targetOutcomes: { other: 'blocked' },
  }
  const beamContext = recordingContext()
  effects.drawSpellEffect(beamContext, scene(), { cue: beam, actors, progress: 1, detail: 'full', reducedMotion: false })
  assert.equal(beamContext.ops.some((operation) => operation.op === 'arc'), false)
})

test('линия молнии, лёд и паутина получают собственный рисунок по реальным клеткам', () => {
  const actors = [actor('mage', 1, 4), actor('goblin', 6, 4)]
  const lightningContext = recordingContext()
  render.drawBoardEffects(lightningContext, scene(), [effects.createSpellEffectRenderer({
    cue: {
      id: 'bolt', kind: 'burst', actorId: 'mage', targetIds: ['goblin'], spellId: 'lightning-bolt', school: 'evocation',
      shape: 'line', originMode: 'self', sizeFeet: 100, durationMs: 480,
    }, progress: .8, actors, reducedMotion: false,
  })])
  assert.ok(lightningContext.ops.some((operation) => operation.op === 'lineTo'))
  assert.equal(lightningContext.ops.some((operation) => operation.op === 'fillRect'), false)

  const wallContext = recordingContext()
  render.drawBoardEffects(wallContext, scene(), [effects.createSpellEffectRenderer({
    cue: {
      id: 'wall', kind: 'burst', actorId: 'mage', targetIds: ['goblin'], spellId: 'wall-of-fire', school: 'evocation',
      shape: 'line', sizeFeet: 10, damageType: 'fire', durationMs: 480,
    }, progress: .8, actors, reducedMotion: false, signature: false,
  })])
  assert.ok(wallContext.ops.some((operation) => operation.op === 'fill'), 'стена остаётся клеточной line-областью')
  assert.ok(wallContext.ops.some((operation) => operation.op === 'arc'), 'огненная line-область получает bounded flame clouds')

  const coldContext = recordingContext()
  render.drawBoardEffects(coldContext, scene(), [effects.createSpellEffectRenderer({
    cue: {
      id: 'ice', kind: 'burst', actorId: 'mage', targetIds: ['goblin'], spellId: 'ice-storm', school: 'evocation',
      shape: 'sphere', sizeFeet: 10, durationMs: 480,
    }, progress: .7, actors, reducedMotion: false,
  })])
  assert.ok(coldContext.ops.some((operation) => operation.op === 'closePath'), 'лёд должен читаться кристаллической формой')

  const webContext = recordingContext()
  render.drawBoardEffects(webContext, scene(), [effects.createSpellEffectRenderer({
    cue: {
      id: 'web', kind: 'burst', actorId: 'mage', targetIds: [], spellId: 'web', school: 'conjuration', cells: [{ x: 2, y: 2 }, { x: 3, y: 2 }, { x: 2, y: 3 }],
      center: { x: 2, y: 2 }, shape: 'cube', sizeFeet: 10, durationMs: 480,
    }, progress: .7, actors, reducedMotion: false,
  })])
  assert.ok(webContext.ops.filter((operation) => operation.op === 'lineTo').length >= 6, 'паутина должна иметь нити, а не только заливку')
})

test('projectile, цепной beam, aura, лечение и призыв остаются читаемыми без частиц', () => {
  const boardScene = scene()
  const actors = [actor('mage', 1, 1), actor('goblin', 4, 1), actor('orc', 5, 3), actor('cleric', 2, 5), actor('beast', 4, 5)]
  const cases = [
    {
      cue: { id: 'p', kind: 'projectile', actorId: 'mage', targetIds: ['goblin'], projectileCount: 3, spellId: 'magic-missile', school: 'evocation', durationMs: 520 },
      expected: (ops) => ops.some((operation) => operation.op === 'lineTo') && ops.filter((operation) => operation.op === 'fill').length === 3,
    },
    {
      cue: { id: 'b', kind: 'beam', actorId: 'mage', targetIds: ['goblin', 'orc'], chain: true, spellId: 'chain-lightning', school: 'evocation', durationMs: 560 },
      expected: (ops) => ops.filter((operation) => operation.op === 'lineTo').length >= 2,
    },
    {
      cue: { id: 'a', kind: 'aura', actorId: 'cleric', radiusFeet: 30, auraType: 'spell', active: true, spellId: 'aura-of-life', school: 'abjuration', durationMs: 440 },
      expected: (ops) => ops.some((operation) => operation.op === 'arc' && operation.radius > 100),
    },
    {
      cue: { id: 'h', kind: 'channel', actorId: 'cleric', targetId: 'cleric', channelType: 'healing', amount: 6, spellId: 'healing-word', school: 'evocation', durationMs: 480 },
      expected: (ops) => ops.some((operation) => operation.op === 'fillText' && operation.text === '+6'),
    },
    {
      // Лечение без величины: у неопознанного противника сервер число не
      // присылает, и «+0» означало бы, что зелье не сработало.
      cue: { id: 'h0', kind: 'channel', actorId: 'goblin', targetId: 'goblin', channelType: 'healing', amount: null, spellId: '', school: 'evocation', durationMs: 480 },
      expected: (ops) => ops.some((operation) => operation.op === 'fillText' && operation.text === 'ЛЕЧЕНИЕ'),
    },
    {
      cue: { id: 's', kind: 'channel', actorId: 'cleric', targetId: 'beast', channelType: 'summon', spellId: 'summon-beast', school: 'conjuration', durationMs: 480 },
      expected: (ops) => ops.some((operation) => operation.op === 'fillText' && operation.text === 'ПРИЗЫВ'),
    },
  ]
  for (const entry of cases) {
    const context = recordingContext()
    render.drawBoardEffects(context, boardScene, [
      effects.createSpellEffectRenderer({ cue: entry.cue, progress: .65, actors, reducedMotion: false, signature: false }),
    ])
    assert.ok(entry.expected(context.ops), `${entry.cue.kind} не получил читаемый рисунок`)
  }
})

test('лечение поднимается мягкими потоками вверх', () => {
  const context = recordingContext()
  render.drawBoardEffects(context, scene(), [effects.createSpellEffectRenderer({
    cue: { id: 'heal-rise', kind: 'channel', actorId: 'cleric', targetId: 'cleric', channelType: 'healing', amount: 6, spellId: 'healing-word', school: 'evocation', durationMs: 480 },
    progress: .65, actors: [actor('cleric', 3, 3)], reducedMotion: false,
  })])
  assert.ok(context.ops.some((operation) => operation.op === 'lineTo'))
})

test('2D Туманный шаг не пропадает между вихрями, не проводит след через туман и замирает на месте прибытия', () => {
  const cue = { id: 'mist', kind: 'channel', actorId: 'mage', targetId: 'mage', from: { x: 1, y: 3 }, position: { x: 10, y: 3 },
    channelType: 'teleport', spellId: 'misty-step', school: 'conjuration', durationMs: 1880 }
  const frame = (progress, hidden = [], reducedMotion = false) => {
    const context = recordingContext()
    effects.drawSpellEffect(context, scene(13, 8, hidden), {
      cue, actors: [actor('mage', 10, 3)], progress, detail: 'full', reducedMotion,
    })
    return context.ops.slice(context.ops.findIndex(op => op.op === 'clip') + 1)
  }
  const middle = trace => trace.some(op => op.op === 'lineTo' && op.x > 90 && op.x < 190)
  assert.ok(middle(frame(.5)), 'на видимом пути направление показывают искры')
  const obscured = frame(.5, [{ x: 5, y: 3 }])
  assert.equal(middle(obscured), false)
  assert.ok(obscured.some(op => op.op === 'arc' && op.x === 36))
  assert.ok(obscured.some(op => op.op === 'arc' && op.x === 252))
  assert.equal(frame(.49, [cue.position]).some(op => op.op === 'fill'), false)
  assert.equal(frame(1).some(op => op.op === 'fill'), false)
  const still = frame(.2, [], true)
  assert.deepEqual(still, frame(.88, [], true))
  assert.equal(still.some(op => op.op === 'arc' && op.x < 190), false)
})

test('teleport channel рисует departure и arrival portals без физического луча', () => {
  const cue = {
    id: 'teleport', kind: 'channel', actorId: 'mage', targetId: undefined, from: { x: 1, y: 1 }, position: { x: 4, y: 1 },
    channelType: 'teleport', spellId: 'misty-step', school: 'conjuration', durationMs: 480,
  }
  const actors = [actor('mage', 1, 1)]
  const departure = recordingContext()
  effects.drawSpellEffect(departure, scene(), { cue, actors, progress: .2, detail: 'full', reducedMotion: false, signature: false })
  assert.ok(departure.ops.some((operation) => operation.op === 'arc' && operation.x === 36), 'портал должен начинаться у from')
  assert.equal(departure.ops.some((operation) => operation.op === 'lineTo' && operation.x > 60), false, 'телепорт не должен рисовать луч через стены')

  const arrival = recordingContext()
  effects.drawSpellEffect(arrival, scene(), { cue, actors, progress: .8, detail: 'full', reducedMotion: false, signature: false })
  assert.ok(arrival.ops.some((operation) => operation.op === 'arc' && operation.x === 108), 'портал должен появляться у position')
})

test('постоянная аура показывает опубликованные клетки и метку концентрации', () => {
  const context = recordingContext()
  const center = { x: 3, y: 3 }
  const persistent = effects.createPersistentSpellEffectsRenderer([
    { id: 'aura', kind: 'aura', actorId: 'cleric', spellId: 'aura-of-life', radiusFeet: 30,
      center, cells: [center, { x: 4, y: 3 }] },
    { id: 'focus', kind: 'concentration', actorId: 'cleric', spellId: 'aura-of-life' },
  ], [actor('cleric', 3, 3)], { detail: 'reduced', reducedMotion: false })
  render.drawBoardEffects(context, scene(8, 8, [{ x: 4, y: 3 }]), [persistent])
  assert.deepEqual(context.ops.filter(({ op }) => op === 'rect'), [{ op: 'rect', x: 72, y: 72, width: 24, height: 24 }])
  assert.ok(context.ops.some((operation) => operation.op === 'fillText' && operation.text === 'К'))
})

test('постоянный Страж веры показывает силуэт на открытой точке и исчезает в тумане', () => {
  const context = recordingContext()
  const renderer = effects.createPersistentSpellEffectsRenderer([
    { id: 'faith', kind: 'area', spellId: 'guardian-of-faith', center: { x: 3, y: 3 }, shape: 'sphere', sizeFeet: 10 },
  ], [actor('cleric', 2, 2)], { detail: 'reduced', reducedMotion: true })
  render.drawBoardEffects(context, scene(), [renderer])
  assert.ok(context.ops.some(operation => operation.op === 'arc'), 'у стража видна голова')
  assert.ok(context.ops.some(operation => operation.op === 'lineTo'), 'у стража есть силуэт оружия или щита')
  const fog = recordingContext()
  const hiddenScene = scene(8, 8, [{ x: 3, y: 3 }])
  render.drawBoardEffects(fog, hiddenScene, [renderer])
  assert.equal(fog.ops.filter(operation => !['save', 'restore'].includes(operation.op)).length, 0, 'скрытая точка не рисует стража')
})

test('проекция сохраняет точные клетки области, ауру и актуальную концентрацию', () => {
  assert.equal(effects.spellIdFromEffect('spell:web'), 'web')
  assert.equal(effects.spellIdFromEffect('aura-of-life:command-1'), 'aura-of-life')
  const projected = effects.persistentSpellEffectsFromProjection([
    {
      id: 'web-area',
      effect_id: 'web:command-1',
      spell_id: 'web',
      source_actor: 'mage',
      center: { x: 3, y: 3 },
      cells: [{ x: 2, y: 2 }, { x: 3, y: 2 }],
      radius_feet: 20,
      area_shape: 'cube',
    },
    {
      id: 'life-aura',
      effect_id: 'aura-of-life:command-2',
      spell_id: 'aura-of-life',
      source_actor: 'cleric',
      center: { x: 4, y: 4 },
      radius_feet: 30,
    },
  ], {
    mage: { effect_id: 'spell:web' },
    cleric: { effect_id: 'aura-of-life:command-2' },
  })
  const area = projected.find((effect) => effect.kind === 'area')
  assert.deepEqual(area?.cells, [{ x: 2, y: 2 }, { x: 3, y: 2 }])
  assert.equal(area?.shape, 'cube')
  assert.ok(projected.some((effect) => effect.kind === 'aura' && effect.radiusFeet === 30))
  assert.deepEqual(
    projected.filter((effect) => effect.kind === 'concentration').map((effect) => effect.spellId),
    ['web', 'aura-of-life'],
  )

  const context = recordingContext()
  const renderer = effects.createPersistentSpellEffectsRenderer(
    projected.filter((effect) => effect.kind === 'area'),
    [actor('mage', 1, 1)],
    { detail: 'reduced', reducedMotion: false },
  )
  render.drawBoardEffects(context, scene(), [renderer])
  assert.equal(context.ops.filter((operation) => operation.op === 'strokeRect').length, 2)
})

test('неопознанная зона не получает лишних клеток, старая зона получает только знак центра', () => {
  const projected = effects.persistentSpellEffectsFromProjection([
    { id: 'area-public-v1:area', spell_id: '', cells: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 3, y: 1 }] },
    { id: 'old-zone', spell_id: 'web', source_actor: 'druid', center: { x: 4, y: 3 }, radius_feet: 20 },
  ], {})
  const context = recordingContext()
  const renderer = effects.createPersistentSpellEffectsRenderer(projected, [actor('druid', 4, 3)], { reducedMotion: true })
  render.drawBoardEffects(context, scene(8, 8, [{ x: 1, y: 0 }]), [renderer])
  assert.deepEqual(context.ops.filter(({ op }) => op === 'rect').map(({ x, y }) => [x, y]), [[0, 0], [72, 24]])
  assert.deepEqual(context.ops.filter(({ op }) => op === 'arc').map(({ x, y }) => [x, y]), [[108, 84]])
})

test('знаки Благословения, Сглаза и Метки и связь концентрации следуют публичной проекции', () => {
  const bless = 'spell:bless:cast'
  const areaId = 'area-public-v1:zone'
  const actors = [actor('cleric', 1, 1), actor('ally', 5, 1), actor('ranger', 1, 4),
    actor('marked', 4, 4), actor('hexed', 4, 5), actor('hidden', 6, 2)]
  const concentration = {
    cleric: { effect_id: bless },
    ranger: { effect_id: areaId },
    'caster-outside-projection': { effect_id: 'spell:hex:cast' },
  }
  const conditions = {
    ally: [{ id: 'bless-d4', spell_id: 'bless', effect_id: bless, source_actor: 'cleric' }, 'bless-d4'],
    hidden: [{ id: 'bless-d4', effect_id: bless, source_actor: 'cleric' }],
    marked: [{ id: 'hunters-mark:ranger', source_actor: 'ranger' }],
    hexed: [{ id: 'hexed:caster-outside-projection', spell_id: 'hex', effect_id: 'spell:hex:cast' }],
  }
  const projected = effects.persistentSpellEffectsFromProjection([{
    id: areaId, effect_id: areaId, spell_id: 'moonbeam', source_actor: 'ranger',
    cells: [{ x: 5, y: 4 }, { x: 6, y: 4 }],
  }], concentration, conditions)
  const marks = projected.filter(({ kind }) => kind === 'mark')
  assert.deepEqual(marks.map(({ actorId, spellId }) => [actorId, spellId]), [
    ['ally', 'bless'], ['hidden', 'bless'], ['marked', 'hunter-s-mark'], ['hexed', 'hex'],
  ])
  const visible = scene(8, 8, [{ x: 6, y: 2 }])
  const markShapes = marks.map((mark) => {
    const context = recordingContext()
    render.drawBoardEffects(context, visible, [effects.createPersistentSpellEffectsRenderer([mark], actors)])
    return context.ops.filter(({ op }) => op === 'lineTo').length
  })
  assert.equal(markShapes[1], 0)
  assert.equal(new Set(markShapes).size, 4)
  const focus = projected.filter(({ kind }) => kind === 'concentration')
  const drawLinks = (board) => {
    const context = recordingContext()
    render.drawBoardEffects(context, board, [effects.createPersistentSpellEffectsRenderer(focus, actors)])
    return context.ops.filter(({ op }) => op === 'lineTo').map(({ x, y }) => [x, y])
  }
  assert.deepEqual(drawLinks(visible), [[132, 36], [132, 108]])
  assert.deepEqual(drawLinks(scene(8, 8, [{ x: 6, y: 2 }, { x: 3, y: 1 }])), [[132, 108]])
  assert.deepEqual(effects.persistentSpellEffectsFromProjection([], {}, {}), [])
})

test('метка и связь концентрации следуют за центрами фигур в текущем кадре', () => {
  const effectId = 'spell:bless:cast'
  const board = scene()
  const projected = effects.persistentSpellEffectsFromProjection([], {
    caster: { effect_id: effectId },
  }, { ally: [{ id: 'bless-d4', effect_id: effectId, source_actor: 'caster' }] })
  const actors = [actor('caster', 1, 1), actor('ally', 6, 1)]
  const layers = effects.persistentSpellLayers(effects.createPersistentSpellEffectsRenderer(projected, actors))
  const during = actors.map((entry, index) => ({
    ...entry,
    displayCenter: { x: index === 0 ? 2.25 : 3.75, y: 1.5 },
  }))
  const context = recordingContext()
  layers.actors(context, board, during)
  assert.deepEqual(context.ops.find(({ op }) => op === 'moveTo'), { op: 'moveTo', x: 54, y: 36 })
  assert.deepEqual(context.ops.find(({ op }) => op === 'lineTo'), { op: 'lineTo', x: 90, y: 36 })
  assert.ok(context.ops.some(({ op, x, y }) => op === 'moveTo' && Math.abs(x - 83.52) < 0.01 && Math.abs(y - 41.76) < 0.01))

  const fog = recordingContext()
  layers.actors(fog, scene(8, 8, [{ x: 3, y: 1 }]), during)
  assert.equal(fog.ops.filter(({ op }) => op === 'lineTo').length, 0)
  assert.equal(fog.ops.filter(({ op }) => op === 'fillText').length, 1)
})

test('пакет не превышает 1,8 с и деградирует до доступной детализации', () => {
  const cues = Array.from({ length: 20 }, (_, index) => ({
    id: `impact-${index}`,
    kind: 'impact',
    targetId: `target-${index}`,
    amount: 1,
    tone: 'damage',
    durationMs: 500,
  }))
  const fitted = animation.fitCombatAnimationBudget(cues, { reducedMotion: false })
  assert.equal(fitted.length, animation.COMBAT_ANIMATION_QUEUE_LIMIT)
  assert.ok(fitted.reduce((sum, cue) => sum + cue.durationMs, 0) <= animation.COMBAT_ANIMATION_BATCH_BUDGET_MS)
  assert.ok(fitted.every((cue) => cue.detail === 'minimal' || cue.detail === 'reduced'))
})

test('просадка кадра упрощает эффект сразу, а восстанавливает плавно', () => {
  const budget = effects.createSpellEffectBudgetController({ frameBudgetMs: 16, recoveryFrames: 2, reducedMotion: false })
  assert.equal(budget.detail, 'full')
  assert.equal(budget.recordFrame(24), 'reduced')
  assert.equal(budget.recordFrame(40), 'minimal')
  assert.equal(budget.recordFrame(8), 'minimal')
  assert.equal(budget.recordFrame(8), 'reduced')
  assert.equal(budget.recordFrame(8), 'reduced')
  assert.equal(budget.recordFrame(8), 'full')
})

test('reduced motion превращает пакет и projectile в статические акценты', () => {
  const cues = animation.combatAnimationCuesFromEvents([
    { event_id: 'cast', event_type: 'SpellCast', actor_id: 'mage', target_ids: ['goblin'], payload: { spell_id: 'magic-missile', kind: 'damage' } },
  ], { reducedMotion: true })
  assert.equal(cues.length, 1)
  assert.equal(cues[0].durationMs, 1)
  assert.equal(cues[0].detail, 'minimal')
  assert.equal(cues[0].motion, 'reduced')

  const context = recordingContext()
  render.drawBoardEffects(context, scene(), [
    effects.createSpellEffectRenderer({
      cue: cues[0],
      progress: .1,
      actors: [actor('mage', 1, 1), actor('goblin', 4, 1)],
      reducedMotion: true, signature: false,
    }),
  ])
  assert.equal(context.ops.some((operation) => operation.op === 'lineTo'), false, 'снаряд не должен лететь при reduced motion')
  assert.ok(context.ops.some((operation) => operation.op === 'arc'), 'статическая точка попадания остаётся видимой')

  const stationary = (progress) => {
    const frame = recordingContext()
    render.drawBoardEffects(frame, scene(), [effects.createSpellEffectRenderer({
      cue: cues[0], progress, actors: [actor('mage', 1, 1), actor('goblin', 4, 1)],
      reducedMotion: true, signature: true,
    })])
    return frame.ops
  }
  assert.deepEqual(stationary(.1), stationary(.9), 'статичный floor-рисунок не должен зависеть от progress')
})

test('молния, направленная влево, начинает раскрываться у заклинателя', () => {
  const context = recordingContext()
  effects.drawSpellEffect(context, scene(), {
    cue: { id: 'left-bolt', kind: 'burst', actorId: 'mage', targetIds: [], spellId: 'lightning-bolt', school: 'evocation',
      origin: { x: 6, y: 3 }, center: { x: 5, y: 3 }, shape: 'line', originMode: 'self', sizeFeet: 25, durationMs: 480 },
    actors: [actor('mage', 6, 3)], progress: .3, reducedMotion: false, detail: 'reduced', signature: false,
  })
  // Под объёмной молнией пол светится от рук заклинателя: между центром его
  // клетки и первой клеткой полосы, на оси.
  const start = context.ops.find((operation) => operation.op === 'moveTo')
  assert.ok(start.x > 5.5 * 24 && start.x < 6.5 * 24, `начало ${start.x}`)
  assert.equal(start.y, 3.5 * 24)
  assert.equal(context.ops.some((operation) => operation.op === 'set' && operation.property === 'strokeStyle' && operation.value === '#ffffff'), false,
    'под объёмом 3D на полу нет второй ломаной — только свечение')
})

function boltPaths(ops) {
  const paths = []
  let current = null
  for (const operation of ops) {
    if (operation.op === 'beginPath') current = null
    else if (operation.op === 'moveTo') { current = [{ x: operation.x, y: operation.y }]; paths.push(current) }
    else if (operation.op === 'lineTo' && current) current.push({ x: operation.x, y: operation.y })
  }
  return paths
}

function lightningFrame(progress, overrides = {}, cueOverrides = {}) {
  const context = recordingContext()
  effects.drawSpellEffect(context, scene(10, 10), {
    cue: { id: 'knight-bolt', kind: 'burst', actorId: 'mage', targetIds: ['orc'], spellId: 'lightning-bolt', school: 'evocation',
      origin: { x: 1, y: 1 }, center: { x: 3, y: 2 }, shape: 'line', originMode: 'self', sizeFeet: 35, durationMs: 700, ...cueOverrides },
    actors: [actor('mage', 1, 1), actor('orc', 5, 3)], progress, reducedMotion: false, detail: 'full', ...overrides,
  })
  return context.ops
}

test('молния «конём» — светящаяся ломаная вдоль оси без плиток и значков по клеткам', () => {
  const ops = lightningFrame(.3)
  for (const forbidden of ['fillRect', 'strokeRect', 'drawImage', 'fillText']) {
    assert.equal(ops.some((operation) => operation.op === forbidden), false, `${forbidden} — признак плитки или значка`)
  }
  assert.ok(ops.some((operation) => operation.op === 'set' && operation.property === 'globalCompositeOperation' && operation.value === 'lighter'),
    'свет складывается аддитивно')
  assert.ok(ops.some((operation) => operation.op === 'set' && operation.property === 'strokeStyle' && operation.value === '#ffffff'), 'белое ядро')
  // Ось: от центра клетки (1,1) через центр (3,2), под углом atan(1/2), а не по клеткам.
  const cell = 24
  const origin = { x: 1.5 * cell, y: 1.5 * cell }
  const length = Math.hypot(2, 1)
  const direction = { x: 2 / length, y: 1 / length }
  const across = (point) => Math.abs((point.x - origin.x) * direction.y - (point.y - origin.y) * direction.x)
  const along = (point) => (point.x - origin.x) * direction.x + (point.y - origin.y) * direction.y
  const trunk = boltPaths(ops).reduce((longest, path) => (path.length > longest.length ? path : longest), [])
  assert.ok(trunk.length >= 8, 'ствол — ломаная из многих звеньев')
  assert.ok(trunk.every((point) => across(point) <= cell * .5 + 1e-6), 'ствол держится в полосе шириной 5 футов')
  assert.ok(along(trunk[0]) > 0 && along(trunk[0]) < cell * .5, 'ствол начинается у рук заклинателя')
  assert.ok(along(trunk.at(-1)) > cell * 6, 'ствол добегает до конца полосы')
  const offsets = trunk.map(across)
  assert.ok(Math.max(...offsets) > cell * .08, 'ствол ломаный, а не прямая')
  // Отростки: короткие пути, отходящие от ствола.
  const branches = boltPaths(ops).filter((path) => path.length === 6)
  assert.ok(branches.length >= 2 && branches.length <= 3, `отростков ${branches.length}`)
})

test('форма молнии детерминирована сидом, а мерцание даёт новую форму каждой вспышке', () => {
  const trunkOf = (ops) => JSON.stringify(boltPaths(ops).reduce((longest, path) => (path.length > longest.length ? path : longest), []))
  assert.deepEqual(lightningFrame(.3), lightningFrame(.3), 'тот же такт и миг — те же операции')
  assert.notEqual(trunkOf(lightningFrame(.2)), trunkOf(lightningFrame(.36)), 'вспышки различаются формой')
  assert.notEqual(trunkOf(lightningFrame(.3)), trunkOf(lightningFrame(.3, {}, { id: 'other-bolt' })), 'другой такт — другая форма')
  const sparksNearOrc = (ops) => ops.filter((operation) => operation.op === 'lineTo'
    && Math.hypot(operation.x - 5.5 * 24, operation.y - 3.5 * 24) < 24 * 1.4).length
  assert.ok(sparksNearOrc(lightningFrame(.2)) > sparksNearOrc(lightningFrame(.1)), 'искры на задетой цели после удара')
  assert.equal(lightningFrame(.999).filter((operation) => operation.op === 'stroke').length, 0, 'к концу такта разряд погас')
})

test('reduced motion и minimal: молния без мерцания — одна мягкая вспышка одной формы', () => {
  const geometry = (ops) => JSON.stringify(ops.filter((operation) => operation.op === 'moveTo' || operation.op === 'lineTo'))
  const still = lightningFrame(.1, { reducedMotion: true }, { motion: 'reduced' })
  assert.ok(still.some((operation) => operation.op === 'stroke'))
  assert.deepEqual(still, lightningFrame(.9, { reducedMotion: true }, { motion: 'reduced' }), 'без движения кадр не зависит от времени')
  const minimal = [.25, .4, .55].map((progress) => lightningFrame(progress, { detail: 'minimal' }))
  assert.ok(minimal.every((ops) => ops.some((operation) => operation.op === 'stroke')))
  assert.equal(new Set(minimal.map(geometry)).size, 1, 'на minimal форма одна на весь показ')
  const alpha = (ops) => Math.max(...ops.filter((operation) => operation.op === 'set' && operation.property === 'globalAlpha').map((operation) => operation.value))
  assert.ok(alpha(minimal[1]) >= alpha(minimal[0]) && alpha(minimal[1]) >= alpha(minimal[2]), 'яркость — один колокол')
})

test('дыхание молнией существа рисуется той же светящейся линией', () => {
  const ops = lightningFrame(.3, {}, { id: 'blue-dragon-breath', spellId: 'monster-area', damageType: 'lightning' })
  assert.ok(ops.some((operation) => operation.op === 'set' && operation.property === 'strokeStyle' && operation.value === '#ffffff'))
  assert.equal(ops.some((operation) => operation.op === 'fillRect' || operation.op === 'strokeRect'), false)
})

test('системная prefers-reduced-motion применяется без отдельной настройки приложения', () => {
  const previous = globalThis.matchMedia
  globalThis.matchMedia = (query) => ({ matches: query === '(prefers-reduced-motion: reduce)' })
  try {
    const cues = animation.combatAnimationCuesFromBattleLog([
      { id: 'spell', type: 'spell', actorId: 'mage', targetId: 'goblin', spellId: 'fire-bolt' },
    ])
    assert.equal(effects.systemPrefersReducedMotion(), true)
    assert.equal(cues[0].motion, 'reduced')
    assert.equal(cues[0].durationMs, 1)
  } finally {
    if (previous) globalThis.matchMedia = previous
    else delete globalThis.matchMedia
  }
})

test('реальная Волшебная стрела ячейкой 3-го круга даёт cue с подтверждённым числом дротиков', () => {
  const cells = Array.from({ length: 12 * 8 }, (_, index) => ({ x: index % 12, y: Math.floor(index / 12), type: 'floor', revealed: true }))
  const state = normalizeCampaignState({
    players: [{ id: 'mage', character: 'Маг', role: 'Волшебник', level: 5, hp: 30, maxHp: 30, armor: 12, speed: 30, proficiency: 3, abilities: { int: 18, dex: 12 }, inventory: [], x: 1, y: 2 }],
    enemies: [{ id: 'goblin', name: 'Гоблин', hp: 40, maxHp: 40, armor: 10, speed: 30, abilities: { dex: 8 }, x: 6, y: 2, alive: true }],
    scene: { turn: 1, cells },
    mechanics: {
      resources: { mage: { spell_slots_3: { current: 2, max: 2 } } },
      combat: {
        active: true, round: 1, initiative: [{ actor_id: 'mage', total: 20 }, { actor_id: 'goblin', total: 8 }], active_index: 0,
        action_economy: {
          mage: { action: true, bonus_action: true, reaction: true, movement: true, movement_spent: 0 },
          goblin: { action: true, bonus_action: true, reaction: true, movement: true, movement_spent: 0 },
        },
      },
    },
  })
  const dice = new DiceService({ rng: new SequenceDiceRng(Array(30).fill(2)), idFactory: (() => { let id = 0; return () => `mm-upcast-roll-${++id}` })(), now: () => '2026-10-01T12:00:00.000Z' })
  const result = resolveCommand({
    command_type: 'CastSpell', command_id: 'engine-mm-upcast', actor_id: 'mage', spell_id: 'magic-missile', slot_level: 3,
    target_ids: ['goblin'], server_authoritative: true,
  }, state, { diceService: dice, context: { serverAuthoritativeCombat: true, isAdmin: true } })
  const damage = result.events.find((entry) => entry.event_type === 'DamageApplied')
  assert.equal(damage?.payload?.projectile_count, 5, 'сервер считает пять дротиков на ячейке 3-го круга')
  const projectile = animation.combatAnimationCuesFromEvents(result.events).find((cue) => cue.kind === 'projectile')
  assert.equal(projectile?.projectileCount, 5, 'cue берёт число дротиков из события, а не тройку из каталога')
})

test('снаряд без явного числа в каталоге получает по снаряду на цель и рисуется ко всем целям', () => {
  assert.equal(effects.spellVisualProfile('acid-splash').kind, 'projectile')
  assert.equal(effects.spellVisualProfile('acid-splash').projectileCount, undefined, 'профиль не выдумывает один снаряд')
  const [cue] = animation.combatAnimationCuesFromEvents([
    { event_id: 'cast-acid', command_id: 'acid', event_type: 'SpellCast', actor_id: 'mage', target_ids: ['a', 'b'], payload: { spell_id: 'acid-splash', kind: 'save', damage_type: 'acid' } },
  ])
  assert.equal(cue.kind, 'projectile')
  assert.equal(cue.projectileCount, 2, '«Брызги кислоты» по двум целям — два снаряда')
  const actors = [actor('mage', 1, 1), actor('a', 5, 1), actor('b', 5, 4)]
  const context = recordingContext()
  effects.drawSpellEffect(context, scene(), { cue, actors, progress: 1, detail: 'minimal', reducedMotion: false, signature: false })
  const rings = context.ops.filter((operation) => operation.op === 'arc').map((operation) => `${operation.x},${operation.y}`)
  assert.ok(rings.includes(`${5.5 * 24},${1.5 * 24}`), 'кольцо у первой цели')
  assert.ok(rings.includes(`${5.5 * 24},${4.5 * 24}`), 'кольцо у второй цели, а не только у targetIds[0]')

  const full = recordingContext()
  effects.drawSpellEffect(full, scene(), { cue, actors, progress: 1, detail: 'full', reducedMotion: false, signature: false })
  const heads = full.ops.filter((operation) => operation.op === 'arc').map((operation) => operation.y)
  assert.ok(heads.some((y) => Math.abs(y - 1.5 * 24) < 6) && heads.some((y) => Math.abs(y - 4.5 * 24) < 6), 'снаряды долетают до обеих целей')
})

test('область от заклинателя строится от клетки каста, а не от его текущей позиции', () => {
  const board = scene(12, 8)
  const cue = {
    id: 'cone-from-cast', kind: 'burst', actorId: 'mage', targetIds: [], spellId: 'burning-hands', school: 'evocation',
    origin: { x: 1, y: 3 }, center: { x: 4, y: 3 }, shape: 'cone', originMode: 'self', sizeFeet: 15, durationMs: 480,
  }
  // К началу анимации маг уже ушёл на (8,6).
  const moved = [actor('mage', 8, 6)]
  const cells = effects.spellBurstCells(board.map, cue, moved, { includeHidden: true })
  const expected = effects.spellBurstCells(board.map, cue, [actor('mage', 1, 3)], { includeHidden: true })
  assert.ok(cells.length > 0)
  assert.deepEqual(cells, expected)
  assert.ok(cells.every((cell) => cell.x >= 2 && cell.x <= 4), 'конус идёт от (1,3) на восток')
})

test('заклинание-реакция получает свою реплику каста: защитное — на себе, остальные — к цели', () => {
  const reaction = (spellId, targetId) => ({
    event_id: `reaction-${spellId}`, event_type: 'CombatActionUsed', command_id: `cmd-${spellId}`, actor_id: 'wizard', target_ids: [targetId],
    payload: { action_id: `cast:${spellId}`, category: 'spell', action_type: 'reaction', spell_id: spellId },
  })
  const [shield] = animation.combatAnimationCuesFromEvents([reaction('shield', 'orc')])
  assert.equal(shield.kind, 'channel')
  assert.equal(shield.spellId, 'shield')
  assert.deepEqual(shield.targetIds, ['wizard'], 'Щит рисуется на заклинателе, а не на атакующем')
  const [rebuke] = animation.combatAnimationCuesFromEvents([reaction('hellish-rebuke', 'orc')])
  assert.equal(rebuke.spellId, 'hellish-rebuke')
  assert.deepEqual(rebuke.targetIds, ['orc'])
  // Обычное действие без заклинания реплики каста не порождает.
  assert.deepEqual(animation.combatAnimationCuesFromEvents([{ ...reaction('shield', 'orc'), payload: { action_id: 'dodge', category: 'common', action_type: 'action' } }]), [])
})

test('Контрзаклинание рисуется знаком отмены, а прерванное заклинание не изображается сработавшим', () => {
  const cues = animation.combatAnimationCuesFromEvents([
    { event_id: 'countered', event_type: 'SpellCast', command_id: 'reaction', actor_id: 'goblin', target_ids: ['fighter'],
      payload: { spell_id: 'chromatic-orb', kind: 'attack', countered: true } },
    { event_id: 'countered-marker', event_type: 'SpellCountered', command_id: 'reaction', actor_id: 'fighter', target_ids: ['goblin'],
      payload: { spell_id: 'chromatic-orb', spell_level: 1, counterspell_level: 3 } },
    { event_id: 'counter', event_type: 'CombatActionUsed', command_id: 'reaction', actor_id: 'fighter', target_ids: ['goblin'],
      payload: { action_id: 'cast:counterspell', category: 'spell', action_type: 'reaction', spell_id: 'counterspell' } },
  ])
  assert.equal(cues.some((cue) => cue.spellId === 'chromatic-orb'), false, 'прерванный шарик не летит')
  const counter = cues.find((cue) => cue.spellId === 'counterspell')
  assert.equal(counter?.kind, 'channel')
  assert.deepEqual(counter.targetIds, ['goblin'])
  assert.equal(effects.spellEffectPalette('counterspell').visualVariant, 'cancellation')
})

test('касание и рукопашная атака заклинанием вспыхивают на цели, а не летят снарядом', () => {
  for (const spellId of ['shocking-grasp', 'inflict-wounds', 'primal-savagery', 'vampiric-touch', 'contagion', 'booming-blade']) {
    assert.equal(effects.spellVisualProfile(spellId).kind, 'channel', spellId)
  }
  assert.equal(effects.spellVisualProfile('fire-bolt').kind, 'projectile', 'дальнобойная атака по-прежнему летит')
  const [touch] = animation.combatAnimationCuesFromEvents([{ event_id: 'grasp', event_type: 'SpellCast', command_id: 'grasp', actor_id: 'mage', target_ids: ['goblin'],
    payload: { spell_id: 'shocking-grasp', kind: 'attack', damage_type: 'lightning' } }])
  assert.equal(touch.kind, 'channel')
  assert.equal(touch.targetId, 'goblin')
})

test('семьи визуала: колючки, метка, лозы, вода, яд и холодный щит', () => {
  const expected = { 'hail-of-thorns': 'weapon', 'hunter-s-mark': 'divination', 'ensnaring-strike': 'control', 'tidal-wave': 'water', 'stinking-cloud': 'poison' }
  for (const [spellId, family] of Object.entries(expected)) assert.equal(effects.spellEffectPalette(spellId).family, family, spellId)
  const [chill] = animation.combatAnimationCuesFromEvents([{ event_id: 'shield', event_type: 'SpellCast', command_id: 'shield', actor_id: 'mage', target_ids: ['mage'],
    payload: { spell_id: 'fire-shield', kind: 'buff', damage_type: 'fire', spell_option: 'chill' } }])
  assert.equal(chill.visualFamily, 'cold')
  assert.equal(effects.spellEffectPalette('elemental-weapon', { damageType: 'thunder' }).family, 'thunder', 'стихия оружия берётся из выбранного типа')
})

test('у спутника и заклинателя разные точки переноса, а при столкновении нет прибытия', () => {
  const cast = { event_id: 'pair', command_id: 'door', event_type: 'SpellCast', actor_id: 'mage', target_ids: ['ally'],
    payload: { spell_id: 'dimension-door', kind: 'teleport', from: { x: 1, y: 2 }, to: { x: 8, y: 2 } } }
  const move = (actor, y) => ({ event_id: actor, command_id: 'door', event_type: 'ActorMoved', actor_id: actor, target_ids: [actor],
    payload: { from: { x: 1, y }, to: { x: 8, y }, teleport: true, spell_id: 'dimension-door' } })
  const arrivals = events => animation.combatAnimationCuesFromEvents(events).filter(cue => cue.channelType === 'teleport')
  const cues = arrivals([cast, move('mage', 2), move('ally', 3)])
  assert.equal(cues.length, 2)
  for (const [actor, y] of [['mage', 2], ['ally', 3]]) {
    const cue = cues.find(entry => entry.actorId === actor)
    assert.equal(cue.targetId, actor)
    assert.deepEqual(cue.from, { x: 1, y })
    assert.deepEqual(cue.position, { x: 8, y })
  }
  assert.equal(arrivals([cast, { event_id: 'hurt', command_id: 'door', event_type: 'DamageApplied', actor_id: 'mage',
    target_ids: ['mage'], payload: { trigger: 'teleport-collision', applied_amount: 10, damage_type: 'force' } }]).length, 0)
})
