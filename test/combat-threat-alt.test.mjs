import { test } from 'node:test'
import assert from 'node:assert/strict'
import { compileClientModules } from './kit/client-ts.mjs'

const { modules: [{ visibleThreatTarget, listenForThreatAlt, frameThreatAlt }] } = await compileClientModules(['src/combat-threat-alt.ts'])

test('Alt выбирает наведение, затем выделение и ближайшего видимого противника', () => {
  const visible = [{ id: 'far', healthKnown: 'exact', x: 7 }, { id: 'near', healthStatus: 'wounded', x: 3 }]
  const actors = [...visible, { id: 'unseen', healthKnown: 'exact', x: 1 }, { id: 'heard', x: 2 }].map(e => ({ ...e, alive: true }))
  const choose = (...preferred) => visibleThreatTarget(actors, preferred, e => e.id !== 'unseen', e => e.x)?.id
  assert.equal(choose('near', 'far'), 'near')
  assert.equal(choose('heard', 'far'), 'far')
  assert.equal(choose('unseen', 'heard'), 'near')
  actors[1].alive = false
  assert.equal(choose('near'), 'far')
  assert.equal(visibleThreatTarget(actors, ['far'], () => false, () => 1), undefined)
})

test('Alt не отменяет обычную подсветку и не залипает при потере фокуса, диалоге или вводе', t => {
  globalThis.window = new EventTarget()
  globalThis.document = new EventTarget()
  t.after(() => { delete globalThis.window; delete globalThis.document })
  let modal = false, input = false, held = false
  document.querySelector = () => modal
  document.activeElement = { closest: () => input }
  const stop = listenForThreatAlt(value => { held = value })
  const press = (type = 'keydown', repeat = false) => window.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), { key: 'Alt', repeat }))
  assert.ok(press())
  assert.ok(held)
  press('keyup')
  assert.ok(!held)
  for (const [target, event] of [[window, 'blur'], [document, 'visibilitychange'], [document, 'beforeinput']]) {
    press()
    target.dispatchEvent(new Event(event))
    press('keydown', true)
    assert.ok(!held)
  }
  press()
  input = true
  document.dispatchEvent(new Event('focusin'))
  press()
  assert.ok(!held)
  input = false
  press()
  modal = true
  document.dispatchEvent(new Event('toggle'))
  assert.ok(!held)
  modal = false
  stop()
  press()
  assert.ok(!held)
})

test('Alt из окна 3D включается только в актуальном бою в фокусе, отпускание переживает смену версии', () => {
  const combat = { locationId: 'pier', version: 3 }
  const input = { ...combat, held: true }
  assert.equal(frameThreatAlt(input, combat, true), true)
  assert.equal(frameThreatAlt(input, combat, false), undefined)
  assert.equal(frameThreatAlt(input, null, true), undefined)
  for (const change of [{ held: 'true' }, { held: 1 }, { locationId: 'town' }, { version: 2 }]) {
    assert.equal(frameThreatAlt({ ...input, ...change }, combat, true), undefined)
  }
  assert.equal(frameThreatAlt({ ...input, held: false, version: 2 }, combat, false), false)
})
