import assert from 'node:assert/strict'
import test from 'node:test'
import { createTacticalMap, serializeTacticalMap, setCell } from '../server/tactical-map.mjs'
import { compileClientModules } from './kit/client-ts.mjs'

const { modules: [looks, effects, mapClient] } = await compileClientModules([
  'src/astohan-spell-look-2d.ts',
  'src/spell-effects.ts',
  'src/tactical-map-client.ts',
], { args: ['--resolveJsonModule'] })

function scene(hidden = []) {
  const tactical = createTacticalMap({
    width: 9, height: 9, locationId: 'spell-look-test',
    fill: { passable: true, revealed: true, material: 'stone' },
  })
  hidden.forEach(({ x, y }) => setCell(tactical, x, y, { revealed: false }))
  return { map: mapClient.decodeTacticalMap(serializeTacticalMap(tactical)), cellSize: 24 }
}

function draw(board, cue, actors, progress, detail = 'full', reducedMotion = false) {
  const paths = []
  let origin, rotation, points
  const context = {
    save() {},
    restore() {},
    translate(x, y) { origin = [x, y]; rotation = 0 },
    rotate(angle) { rotation = angle },
    beginPath() { points = [] },
    moveTo(x, y) { points.push([x, y]) },
    lineTo(x, y) { points.push([x, y]) },
    closePath() {},
    stroke() { paths.push({ origin, rotation, points }) },
  }
  const family = effects.spellEffectPalette(cue.spellId).family
  looks.drawAstohanSpellLook2D(context, board, { cue, actors, progress, reducedMotion }, detail, family)
  return paths
}

test('Паутина и Огонь фей рисуют разные сигнатуры только в раскрытых клетках площади', () => {
  const board = scene([{ x: 3, y: 3 }])
  const visibleCells = new Set(['2,3', '4,3', '4,4'])
  const pathsBySpell = ['web', 'faerie-fire'].map((spellId) => {
    const cue = {
      id: spellId, kind: 'burst', actorId: 'mage', targetIds: [],
      spellId, school: 'conjuration', cells: [{ x: 2, y: 3 }, { x: 3, y: 3 }, { x: 4, y: 3 }, { x: 4, y: 4 }],
      center: { x: 3, y: 3 }, shape: 'cube', sizeFeet: 15, durationMs: 600,
    }
    const paths = draw(board, cue, [], .58)
    assert.ok(paths.length > 0)
    for (const { origin, rotation, points } of paths) {
      for (const [x, y] of points) {
        const col = Math.floor((origin[0] + x * Math.cos(rotation) - y * Math.sin(rotation)) / board.cellSize)
        const row = Math.floor((origin[1] + x * Math.sin(rotation) + y * Math.cos(rotation)) / board.cellSize)
        assert.ok(visibleCells.has(`${col},${row}`), `${spellId}: ${col},${row}`)
      }
    }
    return paths.map(({ points }) => points)
  })
  assert.notDeepEqual(pathsBySpell[0], pathsBySpell[1])
})

test('отличительный знак снаряда следует за летящим ядром и гаснет в тумане', () => {
  const cue = {
    id: 'fire-bolt', kind: 'projectile', actorId: 'mage', targetIds: ['target'],
    spellId: 'fire-bolt', school: 'evocation', projectileCount: 1, durationMs: 550,
  }
  const actors = [{ id: 'mage', x: 1, y: 2 }, { id: 'target', x: 6, y: 2 }]
  const board = scene()
  const progress = .48
  const paths = draw(board, cue, actors, progress)
  const curve = effects.projectileCurve({ x: 36, y: 60 }, { x: 156, y: 60 }, 24, 0, 1)
  const head = curve(progress)
  assert.ok(paths.length > 0)
  assert.ok(paths.some(({ origin }) => origin[0] === head.x && Math.abs(origin[1] - head.y) < 4))
  assert.deepEqual(draw(scene([{ x: 4, y: 2 }]), cue, actors, progress), [])
  const staticPaths = draw(board, cue, actors, .1, 'minimal', true)
  assert.ok(staticPaths.length > 0 && staticPaths.length <= 2)
  assert.deepEqual(staticPaths, draw(board, cue, actors, .9, 'minimal', true))
  assert.deepEqual(draw(board, { ...cue, to: actors[1] }, actors.slice(0, 1), progress), [])
})

test('известный промах оставляет рисунок в полёте, вдали от цели', () => {
  const cue = {
    id: 'guiding-bolt', kind: 'projectile', actorId: 'mage', targetIds: ['target'],
    spellId: 'guiding-bolt', school: 'evocation', projectileCount: 1, durationMs: 550,
    targetOutcomes: { target: 'miss' },
  }
  const board = scene()
  const actors = [{ id: 'mage', x: 1, y: 2 }, { id: 'target', x: 2, y: 2 }]
  assert.ok(draw(board, cue, actors, .34).length > 0)
  assert.deepEqual(draw(board, cue, actors, .75), [])
})

test('луч не получает знак между видимыми целями через туман или от отсутствующей цели цепи', () => {
  const cue = {
    id: 'chain-lightning', kind: 'beam', actorId: 'mage', targetIds: ['primary', 'secondary'],
    spellId: 'chain-lightning', school: 'evocation', chain: true, durationMs: 600,
    points: [{ x: 4, y: 2 }, { x: 7, y: 2 }],
  }
  const actors = [
    { id: 'mage', x: 1, y: 2 }, { id: 'primary', x: 4, y: 2 }, { id: 'secondary', x: 7, y: 2 },
  ]
  const open = draw(scene(), cue, actors, .72)
  assert.ok(open.some(({ origin }) => origin[0] > 108))
  const partial = draw(scene([{ x: 5, y: 2 }]), cue, actors, .72)
  assert.ok(partial.length > 0)
  assert.ok(partial.every(({ origin }) => origin[0] < 108))
  assert.deepEqual(draw(scene(), cue, actors.filter(({ id }) => id !== 'primary'), .72), [])
})

test('сигнатура благословения привязана к видимым получателям и статична при меньшем движении', () => {
  const cue = {
    id: 'bless', kind: 'channel', actorId: 'mage', targetId: 'first', targetIds: ['first', 'hidden', 'last'],
    channelType: 'cast', spellId: 'bless', school: 'enchantment', durationMs: 550,
  }
  const actors = [
    { id: 'mage', x: 1, y: 2 }, { id: 'first', x: 3, y: 2 },
    { id: 'hidden', x: 4, y: 4 }, { id: 'last', x: 6, y: 2 },
  ]
  const board = scene([{ x: 4, y: 4 }])
  const paths = draw(board, cue, actors, .5)
  assert.deepEqual(new Set(paths.map(({ origin }) => origin[0])), new Set([84, 156]))
  const early = draw(board, cue, actors, .1, 'minimal', true)
  assert.ok(early.length > 0)
  assert.deepEqual(early, draw(board, cue, actors, .9, 'minimal', true))
  assert.deepEqual(draw(board, { ...cue, targetId: 'absent', targetIds: ['absent'] }, actors, .5), [])
})
