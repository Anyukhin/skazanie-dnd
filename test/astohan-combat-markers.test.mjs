import assert from 'node:assert/strict'
import test from 'node:test'
import { Group } from 'three'
import { compileClientModules } from './kit/client-ts.mjs'

const { modules: [{ createCombatMarker }] } = await compileClientModules(['src/astohan-combat-markers.ts'], {
  args: ['--resolveJsonModule'],
})

test('3D-метки рисуют только известные состояния из проекции и переиспользуют текстуру', (t) => {
  const glyphs = []
  const text = []
  const context = {
    beginPath() {}, save() {}, restore() {}, translate() {}, roundRect() {},
    fill() {}, stroke() {}, moveTo() {}, closePath() {}, arc() {},
    lineTo() { glyphs.push('stunned') },
    bezierCurveTo() { glyphs.push('poisoned') },
    quadraticCurveTo() { glyphs.push('concentration') },
    fillText(value) { text.push(value) },
    clearRect() { glyphs.length = 0; text.length = 0 },
  }
  const canvas = { getContext: () => context }
  context.canvas = canvas
  let canvases = 0
  const originalDocument = Object.getOwnPropertyDescriptor(globalThis, 'document')
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: { createElement() { canvases += 1; return canvas } },
  })
  t.after(() => {
    if (originalDocument) Object.defineProperty(globalThis, 'document', originalDocument)
    else delete globalThis.document
  })

  const marker = createCombatMarker()
  const { object } = marker
  const group = new Group()
  group.add(object)
  marker.update([{ id: 'hidden-role' }, { id: ' CONCENTRATION ' }])
  assert.equal(object.visible, false)
  assert.equal(canvases, 0)

  const conditions = [{ id: 'stunned' }, { id: 'poisoned' }, 'stunned', 'hasted', 'prone', 'hidden-role']
  marker.update(conditions, true, 1.6)
  assert.equal(object.visible, true)
  assert.equal(object.position.y, 1.6)
  assert.deepEqual([...new Set(glyphs)], ['concentration', 'stunned', 'poisoned'])
  assert.deepEqual(text, ['+2'])
  assert.equal(canvases, 1)
  const texture = object.material.map
  assert.equal(texture.repeat.x, .5)
  const version = texture.version

  marker.update([...conditions].reverse(), true, 2)
  assert.equal(object.position.y, 2)
  assert.equal(texture.version, version)

  marker.update(['hasted'])
  assert.deepEqual(text, ['СК'])
  assert.equal(texture.repeat.x, .125)
  assert.equal(object.material.map, texture)
  marker.update([{ id: 'prone', source: 'drop-prone' }])
  assert.deepEqual(text, ['Лежит'])
  marker.update(['prone', 'unconscious'])
  assert.deepEqual(text, ['Без сознания', 'Лежит'])
  assert.equal(texture.repeat.x, .75)
  assert.equal(object.scale.x, 6 * object.scale.y)
  marker.update([])
  assert.equal(object.visible, false)
  marker.update([], true)
  assert.equal(object.visible, true)
  assert.equal(object.material.map, texture)
  assert.equal(canvases, 1)

  let textureDisposals = 0
  let materialDisposals = 0
  texture.addEventListener('dispose', () => { textureDisposals += 1 })
  object.material.addEventListener('dispose', () => { materialDisposals += 1 })
  marker.dispose()
  marker.dispose()
  marker.update(['poisoned'])
  assert.equal(object.visible, false)
  assert.equal(object.parent, null)
  assert.equal(textureDisposals, 1)
  assert.equal(materialDisposals, 1)
})
