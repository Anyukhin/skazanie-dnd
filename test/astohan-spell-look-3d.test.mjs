import assert from 'node:assert/strict'
import test from 'node:test'
import { Matrix4, Vector3 } from 'three'
import { createTacticalMap, serializeTacticalMap, setCell, setEdge } from '../server/tactical-map.mjs'
import { compileClientModules } from './kit/client-ts.mjs'

const { modules: [{ createAstohanSpellLook3D }], load } = await compileClientModules(['src/astohan-spell-look-3d.ts'])
const { decodeTacticalMap } = await load('src/tactical-map-client.ts')

const actors = [{ id: 'mage', x: 1, y: 4 }, { id: 'target', x: 7, y: 4 }]
const common = { id: 'spell', actorId: 'mage', targetIds: ['target'], school: 'evocation', durationMs: 500 }

function board(edit = () => {}) {
  const map = createTacticalMap({ width: 10, height: 10, locationId: 'astohan-look', fill: { passable: true, revealed: true } })
  edit(map)
  return decodeTacticalMap(serializeTacticalMap(map))
}

function instanceOrigins(mesh) {
  const matrix = new Matrix4()
  return Array.from({ length: mesh.count }, (_, index) => {
    mesh.getMatrixAt(index, matrix)
    return new Vector3().setFromMatrixPosition(matrix).toArray()
  })
}

test('3D подпись области остаётся внутри раскрытых клеток и помещается в две отрисовки', () => {
  const hidden = { x: 6, y: 4 }
  const cells = [{ x: 4, y: 4 }, { x: 4, y: 5 }, { x: 5, y: 6 }, { x: 6, y: 5 }, hidden]
  const visible = new Set(cells.slice(0, -1).map(({ x, y }) => `${x},${y}`))
  const map = board((value) => {
    setCell(value, hidden.x, hidden.y, { revealed: false })
    setCell(value, 5, 6, { elevation: 10 })
  })
  const cue = { ...common, kind: 'burst', spellId: 'flame-strike', shape: 'cylinder', center: { x: 4, y: 4 }, cells, sizeFeet: 20 }
  const effect = createAstohanSpellLook3D(cue, actors, map, 'full', 'radiant')
  assert.ok(effect)
  assert.equal(effect.group.children.length, 2)
  const touched = new Set()
  for (const progress of [.22, .4, .65, .83]) {
    effect.update(progress)
    for (const mesh of effect.group.children) {
      assert.ok(mesh.isInstancedMesh && mesh.material.forceSinglePass)
      const position = mesh.geometry.getAttribute('position')
      const matrix = new Matrix4()
      for (let instance = 0; instance < mesh.count; instance += 1) {
        mesh.getMatrixAt(instance, matrix)
        for (let vertex = 0; vertex < position.count; vertex += 1) {
          const point = new Vector3().fromBufferAttribute(position, vertex).applyMatrix4(matrix)
          assert.ok(visible.has(`${Math.floor(point.x)},${Math.floor(point.z)}`), point.toArray())
          touched.add(`${Math.floor(point.x)},${Math.floor(point.z)}`)
        }
      }
    }
  }
  assert.deepEqual(touched, visible)
  let disposals = 0
  for (const mesh of effect.group.children) {
    for (const resource of [mesh, mesh.geometry, mesh.material]) resource.addEventListener('dispose', () => { disposals += 1 })
  }
  effect.dispose()
  assert.equal(disposals, 6)
})

test('3D траектория уважает стену и туман, знак на цели требует исхода попадания', () => {
  const cue = { ...common, kind: 'projectile', spellId: 'fire-bolt', projectileCount: 1 }
  assert.equal(createAstohanSpellLook3D(cue, actors, board((map) => {
    setEdge(map, 3, 4, 4, 4, { kind: 'wall', blocksSight: true, blocksMove: true })
  }), 'full', 'fire'), null)
  assert.equal(createAstohanSpellLook3D(cue, actors, board((map) => {
    setCell(map, 7, 4, { revealed: false })
  }), 'full', 'fire'), null)
  const map = board()
  const targetTrace = (targetOutcomes) => {
    const effect = createAstohanSpellLook3D({ ...cue, targetOutcomes }, actors, map, 'full', 'fire')
    effect.update(.85)
    const origins = instanceOrigins(effect.group.children[1])
    effect.dispose()
    return origins.map(([x, , z]) => [x, z])
  }
  assert.deepEqual(targetTrace({ target: 'hit' }), [[7.5, 4.5]])
  assert.deepEqual(targetTrace({ target: 'critical' }), [[7.5, 4.5]])
  for (const outcome of [undefined, 'miss', 'blocked']) {
    const origins = targetTrace(outcome ? { target: outcome } : undefined)
    assert.ok(origins.every(([x]) => x < 7))
  }
})

test('3D знаки одного семейства различаются формой, а упрощённый показ остаётся неподвижным', () => {
  const map = board()
  const make = (spellId, motion, detail = 'full') => createAstohanSpellLook3D({
    ...common, kind: 'channel', targetId: 'target', channelType: 'cast', spellId, motion,
  }, actors, map, detail, 'protection')
  const shield = make('shield')
  const armor = make('mage-armor')
  const geometry = (effect) => [...effect.group.children[0].geometry.getAttribute('position').array]
  assert.notDeepEqual(geometry(shield), geometry(armor))
  shield.update(.35)
  const early = instanceOrigins(shield.group.children[0])
  shield.update(.55)
  assert.notDeepEqual(instanceOrigins(shield.group.children[0]), early)
  const still = make('shield', 'reduced', 'minimal')
  assert.equal(still.group.children.length, 1)
  still.update(.2)
  const before = still.group.children[0].instanceMatrix.array.slice()
  still.update(.8)
  assert.deepEqual(still.group.children[0].instanceMatrix.array, before)
  for (const effect of [shield, armor, still]) effect.dispose()
})

test('координаты в cue не раскрывают отсутствующую цель или скрытое звено цепи', () => {
  const map = board()
  const point = { x: 7, y: 4 }
  const absent = actors.slice(0, 1)
  const bolt = {
    ...common, kind: 'projectile', spellId: 'fire-bolt', to: point, projectileCount: 1,
    targetOutcomes: { target: 'critical' },
  }
  assert.equal(createAstohanSpellLook3D(bolt, absent, map, 'full', 'fire'), null)
  assert.equal(createAstohanSpellLook3D({ ...bolt, to: { x: 7, y: 5 } }, actors, board((value) => {
    setCell(value, 7, 4, { revealed: false })
  }), 'full', 'fire'), null)

  const chain = {
    ...common, kind: 'beam', spellId: 'chain-lightning', chain: true, targetIds: ['hidden', 'target'],
    points: [{ x: 4, y: 4 }, point], targetOutcomes: { target: 'hit' },
  }
  assert.equal(createAstohanSpellLook3D(chain, actors, map, 'full', 'lightning'), null)

  const blessing = {
    ...common, kind: 'channel', spellId: 'bless', channelType: 'cast', targetId: 'target', position: point,
  }
  assert.equal(createAstohanSpellLook3D(blessing, absent, map, 'full', 'healing'), null)
  assert.equal(createAstohanSpellLook3D({ ...blessing, targetOutcomes: { target: 'blocked' } }, actors, map, 'full', 'healing'), null)
})

test('телепорт держится в двух конечных клетках и не рисует путь через туман', () => {
  const map = board((value) => setCell(value, 4, 4, { revealed: false }))
  const cue = {
    ...common, kind: 'channel', targetIds: [], spellId: 'misty-step', channelType: 'teleport',
    from: actors[0], position: actors[1],
  }
  const effect = createAstohanSpellLook3D(cue, actors, map, 'full', 'teleport')
  assert.ok(effect)
  for (const [phase, expected] of [[.27, [1.5]], [.49, []], [.72, [7.5]]]) {
    effect.update(phase)
    const locations = effect.group.children.flatMap(instanceOrigins)
    assert.deepEqual([...new Set(locations.map(([x]) => x))], expected)
  }
  effect.dispose()
})
