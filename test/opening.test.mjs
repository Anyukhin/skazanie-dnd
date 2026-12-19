import assert from 'node:assert/strict'
import test from 'node:test'
import { compileClientModules } from './kit/client-ts.mjs'

const { modules: [{ claimOpening, shouldShowOpening }] } = await compileClientModules(['src/opening.ts'], { prefix: 'opening-' })

function tab() {
  const values = new Map()
  return (path = '/', navigation = 'navigate', reduced = false) => claimOpening(
    new URL(path, 'https://example.test'), navigation, reduced,
    { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) },
  )
}

test('заставка появляется один раз при обычном запуске и при первичной настройке', () => {
  for (const path of ['/', '/?setup=local']) {
    const visit = tab()
    assert.equal(visit(path), true)
    assert.equal(visit('/'), false)
  }
})

test('приглашение, прямая ссылка, восстановление и уменьшение движения сразу открывают игру', () => {
  for (const args of [
    ['/?room=ABC#invite=test'], ['/?room=ABC'], ['/#invite=test'], ['/game'],
    ['/', 'reload'], ['/', 'back_forward'], ['/', 'navigate', true],
  ]) {
    const visit = tab()
    assert.equal(visit(...args), false)
    assert.equal(visit('/'), false)
  }
})

test('без доступа к браузерным API игра открывается сразу', () => {
  assert.equal(shouldShowOpening(), false)
})
