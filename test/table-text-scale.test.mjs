import assert from 'node:assert/strict'
import test from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { compileClientModules } from './kit/client-ts.mjs'

const { modules: [scale, { TableTextControls }] } = await compileClientModules([
  'src/table-text-scale.ts', 'src/TableTextControls.tsx',
])

test('размеры текста сохраняются отдельно и сбрасываются без изменения общего масштаба', (t) => {
  const values = new Map([['skazanie-ui-scale-v3', '115']])
  globalThis.window = { localStorage: {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: (key) => values.delete(key),
  } }
  t.after(() => { delete globalThis.window })
  assert.deepEqual(scale.loadTableTextScale(), { chronicle: 100, hud: 100 })
  scale.saveTableTextScale('chronicle', 85)
  scale.saveTableTextScale('hud', 125)
  assert.deepEqual(scale.loadTableTextScale(), { chronicle: 85, hud: 125 })
  scale.saveTableTextScale('chronicle', 100)
  assert.deepEqual(scale.loadTableTextScale(), { chronicle: 100, hud: 125 })
  for (const damaged of ['0', 'NaN', '99', '135', '-10']) {
    values.set('skazanie.ui.chronicle-text', damaged)
    assert.deepEqual(scale.loadTableTextScale(), { chronicle: 100, hud: 125 })
  }
  scale.saveTableTextScale('chronicle', 100)
  scale.saveTableTextScale('hud', 100)
  assert.deepEqual([...values], [['skazanie-ui-scale-v3', '115']])
})

test('блокировка хранилища не мешает применить выбранный размер в текущей игре', (t) => {
  globalThis.window = { get localStorage() { throw new Error('Нет доступа') } }
  t.after(() => { delete globalThis.window })
  assert.deepEqual(scale.loadTableTextScale(), { chronicle: 100, hud: 100 })
  assert.equal(scale.saveTableTextScale('chronicle', 80), 80)
  assert.equal(scale.saveTableTextScale('hud', 130), 130)
  assert.equal(scale.saveTableTextScale('hud', Infinity), 100)
})

test('предпросмотр показывает реплику без служебной метки и доступные значения двух регуляторов', () => {
  const html = renderToStaticMarkup(createElement(TableTextControls, {
    narration: '[РЕШЕНИЕ ГРУППЫ] Вдали виден <мост>.',
    scale: { chronicle: 85, hud: 125 }, onChange: () => {},
  }))
  assert.match(html, /Вдали виден &lt;мост&gt;\./u)
  assert.doesNotMatch(html, /РЕШЕНИЕ ГРУППЫ/u)
  assert.equal(html.match(/type="range"/gu)?.length, 2)
  for (const value of [85, 125]) assert.ok(html.includes('aria-valuetext="' + value + '%"'))
  assert.match(html, /Сбросить «Текст хроники» до 100%/u)
  assert.match(html, /Сбросить «Подписи нижней панели» до 100%/u)
})

test('предпросмотр показывает только переданную иллюстрацию и отделяет пример от реплики', () => {
  const props = { location: 'Башня у реки', scale: { chronicle: 100, hud: 100 }, onChange: () => {} }
  const plain = renderToStaticMarkup(createElement(TableTextControls, props))
  assert.doesNotMatch(plain, /<img|Рассказчик/u)
  assert.match(plain, /Пример текста/u)
  const scene = renderToStaticMarkup(createElement(TableTextControls, {
    ...props, illustration: '/assets/scenes/road-01.webp', narration: 'С реки потянуло холодом.',
  }))
  assert.match(scene, /<img[^>]+src="\/assets\/scenes\/road-01\.webp"/u)
  assert.match(scene, /Башня у реки/u)
  assert.match(scene, /С реки потянуло холодом/u)
  assert.doesNotMatch(scene, /Пример текста/u)
})
