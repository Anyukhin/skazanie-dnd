import { test } from 'node:test'
import assert from 'node:assert/strict'
import { compileClientModules } from './kit/client-ts.mjs'

const { modules: [layout] } = await compileClientModules(['src/hotbar-layout.ts'])
const { ribbonSections, ribbonRows, hotbarLayout, ribbonActionKind, orderRibbonTiles, previousRibbonWidths } = layout
const tiles = [
  { id: 'hide', section: 'action' },
  { id: 'blade', kind: 'weapon', section: 'action' },
  { id: 'font-of-magic', kind: 'class', section: 'bonus' },
  { id: 'ray', section: 'spell' },
  { id: 'wand', kind: 'special', section: 'items' },
  { id: 'potion', section: 'items' },
  { id: 'quick', kind: 'special', section: 'bonus' },
  { id: 'shove', section: 'action' },
]
const combatOnly = new Set(['shove'])

test('единая лента не дублирует приёмы между группами, сохраняет порядок и источник при фильтрации', () => {
  const preferred = orderRibbonTiles(tiles, ['blade', 'hide', 'quick', 'wand'])
  const groups = ribbonSections(preferred, true, combatOnly)
  assert.deepEqual(groups.map(g => g.id), ['action', 'class', 'combat', 'spell', 'items', 'special'])
  assert.deepEqual(groups[0].tiles.map(t => t.id), ['blade', 'hide'])
  assert.deepEqual(groups.at(-1).tiles.map(t => t.id), ['quick', 'wand'])
  assert.deepEqual(groups.flatMap(g => g.tiles.map(t => t.id)).sort(), tiles.map(t => t.id).sort())
  assert.deepEqual(ribbonSections(preferred, false, combatOnly), [{ id: 'deck', tiles: preferred }])
  const items = preferred.filter(t => t.section === 'items')
  assert.deepEqual(ribbonSections(items, true, new Set()).map(g => g.id), ['items', 'special'])
  assert.deepEqual(ribbonSections([], true, new Set()), [])
})

test('метамагию определяет условие приёма, а не цена или слово в подписи', () => {
  assert.equal(ribbonActionKind({category: 'class', effect: {condition: 'metamagic-quickened'}}), 'special')
  assert.equal(ribbonActionKind({category: 'class', effect: {kind: 'twinned_spell'}}), 'special')
  assert.equal(ribbonActionKind({category: 'class', actionType: 'free', effect: {kind: 'restore_action'}}), 'class')
  assert.equal(ribbonActionKind({category: 'common', name: 'Метамагия'}), 'action')
})

test('ручной выбор рядов главнее плотности, мало места ограничивает высоту без изменения настройки', () => {
  assert.equal(ribbonRows(null, 5, 37, true), 4)
  assert.equal(ribbonRows(null, 5, 12, true), 2)
  assert.equal(ribbonRows(null, 3, 37, true), 3)
  assert.equal(ribbonRows(null, 5, 37, false), 2)
  for (const saved of [2, 3, 4, 5]) {
    assert.equal(ribbonRows(saved, 5, 37, true), saved)
    assert.equal(ribbonRows(saved, 3, 37, true), Math.min(3, saved))
  }
})

test('ширины старых групп распределяются между новыми по долям плиток', () => {
  const groups = ribbonSections(tiles, true, combatOnly)
  const previous = previousRibbonWidths(groups, combatOnly)
  assert.equal(previous.key, 'action-spell-bonus-items-combat')
  assert.deepEqual(previous.convert([.2, .3, .2, .2, .1]), [.2, .1, .1, .3, .1, .2])
  assert.equal(previous.convert([.4, .6]), undefined)
  assert.equal(previous.convert([.2, null, .2, .2, .1]), undefined)
})

test('короткие секции не растягиваются при избытке места, в тесном окне доступны все страницы', () => {
  const counts = [11, 6, 21, 4, 7]
  const wide = hotbarLayout(counts, 4, 1700, 48)
  assert.deepEqual(wide.map(g => g.size), [152, 100, 308, 48, 100])
  const narrow = hotbarLayout(counts, 4, 392, 36)
  assert.ok(narrow.some(g => g.pages > 1))
  assert.ok(narrow.every((g, i) => g.cols >= 1 && g.cols * g.pages * 4 >= counts[i]))
})

test('лента оставляет отступы только из свободной ширины и не меняет страницы ради них', () => {
  const counts = [25, 1, 11, 1, 10]
  for (const cell of [36, 48]) {
    const wide = layout.ribbonFit(counts, 4, cell, 2000)
    const minimum = wide.width - 8 * (counts.length - 1)
    assert.equal(wide.gap, 4)
    for (const extra of [-20, 0, 9, 18, 32, 90]) {
      const current = layout.ribbonFit(counts, 4, cell, minimum + extra)
      assert.equal(current.width, wide.width)
      assert.ok(current.gap >= 0 && current.gap * 2 * (counts.length - 1) <= Math.max(0, extra))
      if (extra >= 0) assert.ok(hotbarLayout(counts, 4, minimum + extra, cell).every(g => g.pages === 1))
    }
    assert.ok(layout.ribbonFit(counts, 2, cell, 2000).width > wide.width)
  }
  assert.equal(layout.ribbonFit([4], 4, 36, 1024).gap, 0)
})
