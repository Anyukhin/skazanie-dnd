import { strict as assert } from 'node:assert'
import { statSync } from 'node:fs'
import test from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { compileClientModules } from './kit/client-ts.mjs'

const { modules: [{ indexRibbonSheets, ribbonCell, ribbonStone }, { RibbonGlyph, RibbonItemArt }, { ribbonGlyphAtlas }] } =
  await compileClientModules(['src/ribbon-glyphs.ts', 'src/RibbonGlyph.tsx', 'src/ribbon-glyph-atlas.ts'], { prefix: 'ribbon-glyphs-', args: ['--resolveJsonModule'] })

test('Листы ленты существуют, границы упорядочены, идентификаторы не перекрывают друг друга', () => {
  const seen = new Set()
  for (const { file, columns, rows, ids, xs, ys, inset = 0 } of ribbonGlyphAtlas) {
    assert.ok(statSync(new URL('../public/assets/ui/ribbon-stone/' + file, import.meta.url)).size > 0)
    assert.ok(ids.length <= columns * rows, file)
    for (const [bounds, count] of [[xs, columns], [ys, rows]]) {
      if (!bounds) continue
      assert.equal(bounds.length, count + 1, file)
      assert.equal(bounds[0], 0, file)
      for (let i = 0; i < count; i++) assert.ok(bounds[i + 1] - bounds[i] > 2 * inset, file)
    }
    for (const id of ids.flat().filter(Boolean)) {
      assert.ok(!seen.has(id), id)
      seen.add(id)
    }
  }
})

test('Яркий знак декоративный, вне покрытия остаётся прежняя иконка', () => {
  const render = (id, kind) => renderToStaticMarkup(createElement(RibbonGlyph, { id, kind }))
  assert.match(render('jump', 'action'), /class="ribbon-glyph"[^>]+aria-hidden="true"/)
  assert.match(render('cast:shield', 'spell'), /ribbon-glyph-art/)
  assert.match(render('unmapped', 'deck'), /combat-icon/)
})

const cells = indexRibbonSheets([
  { file: 'a.webp', columns: 2, rows: 2, ids: [['jump', 'leap'], 'base-attack', 'shield', 'spell:shield'] },
  { file: 'b.webp', columns: 2, rows: 2, ids: ['fireball', 'cure-wounds', 'item:healing', 'class'],
    xs: [0, 40, 100], ys: [0, 60, 100], inset: 5 },
])

test('Знак привязан к действию и типу, а не к подписи или позиции в списке', () => {
  assert.equal(cells.get('jump'), cells.get('leap'))
  assert.equal(ribbonCell(cells, { id: '__base-attack__', kind: 'weapon' }), cells.get('base-attack'))
  assert.equal(ribbonCell(cells, { id: 'cast:shield', kind: 'spell' }), cells.get('spell:shield'))
  assert.equal(ribbonCell(cells, { id: 'shield', kind: 'item' }), cells.get('shield'))
  assert.equal(ribbonCell(cells, { id: 'srd_5_2_1:shield', kind: 'item' }), undefined)
  assert.equal(ribbonCell(cells, { id: 'unknown:shield', kind: 'item' }), undefined)
  assert.equal(ribbonCell(cells, { id: 'missing', kind: 'action', hint: 'jump' }), undefined)
})

test('Обрезка второго ряда учитывает реальную границу, отступ и ширину колонки', () => {
  assert.deepEqual(cells.get('shield').style, { width: '200%', height: '200%', left: '0%', top: '-100%' })
  assert.deepEqual(cells.get('class').style, {
    width: '200%', height: 10000 / 30 + '%', left: '-90%', top: -6500 / 30 + '%',
  })
})

test('У нового варианта сохраняется знак стихии или вида действия', () => {
  const unknown = { id: 'new', kind: 'spell' }
  assert.equal(ribbonCell(cells, { ...unknown, damageType: 'fire' }), cells.get('fireball'))
  assert.equal(ribbonCell(cells, { ...unknown, detailKind: 'healing' }), cells.get('cure-wounds'))
  assert.equal(ribbonCell(cells, { ...unknown, kind: 'item', detailKind: 'healing' }), cells.get('item:healing'))
  assert.equal(ribbonCell(cells, { ...unknown, kind: 'action', category: 'class' }), cells.get('class'))
})

test('Камень учитывает источник, обычный удар не считается предметом', () => {
  for (const id of ['movement', 'jump', 'shove']) assert.equal(ribbonStone({ kind: 'action', id }), 'slate')
  assert.equal(ribbonStone({ kind: 'weapon', id: '__base-attack__' }), 'brown')
  assert.equal(ribbonStone({ kind: 'spell', id: 'fireball' }), 'brown')
  assert.equal(ribbonStone({ kind: 'spell', id: 'cast:hex' }), 'wine')
  assert.equal(ribbonStone({ kind: 'action', id: 'action-surge', category: 'class' }), 'amethyst')
  assert.equal(ribbonStone({ kind: 'spell', id: 'hex', source: 'equipment' }), 'gold')
})

test('Три разных арбалета, жезл и зелье показывают иллюстрации инвентаря по полному каталожному ID', () => {
  for (const id of ['hand-crossbow', 'light-crossbow', 'heavy-crossbow', 'wand-of-magic-missiles', 'potion-of-healing', 'bolts-20', 'quarterstaff', 'longbow']) {
    const item = { id: 'instance', catalog_id: 'srd_5_2_1:' + id, name: id }
    const html = renderToStaticMarkup(createElement(RibbonItemArt, { item }))
    assert.ok(html.includes('src="/assets/items/item-srd-5-2-1-' + id + '.png"'), id)
    assert.doesNotMatch(html, /ribbon-stone|combat-icon/)
  }
  const action = renderToStaticMarkup(createElement(RibbonGlyph, { id: 'magic-missile', kind: 'spell', source: 'equipment' }))
  assert.match(action, /data-stone="gold"/)
  assert.match(action, /ribbon-glyph-art/)
})

test('У пользовательской картинки приоритет над каталогом, у старого атласа сохраняется позиция', () => {
  const item = { catalog_id: 'srd_5_2_1:dagger', image: '/custom.png', imageCustom: true }
  assert.match(renderToStaticMarkup(createElement(RibbonItemArt, { item })), /src="\/custom.png"/)
  const legacy = { image: '/assets/items/item-atlas.png', imagePosition: '100% 0%' }
  assert.match(renderToStaticMarkup(createElement(RibbonItemArt, { item: legacy })), /background-position:100% 0%/)
})

test('Быстрые свитки и ягода показывают предмет, редкость берётся у экземпляра', () => {
  for (const id of ['magic-missile', 'misty-step']) {
    const item = { id: 'scroll', catalog_id: 'dnd_5e_2014:spell-scroll-' + id, rarity: 'очень редкий' }
    const html = renderToStaticMarkup(createElement(RibbonItemArt, { item }))
    assert.ok(html.includes('src="/assets/items/item-dnd-5e-2014-spell-scroll-' + id + '.png"'))
    assert.match(html, /data-rarity="очень редкий"/)
  }
  const item = { id: 'temporary', capabilities: { use: { kind: 'goodberry' } } }
  const html = renderToStaticMarkup(createElement(RibbonItemArt, { item }))
  assert.match(html, /item-goodberry\.png/)
  assert.doesNotMatch(html, /data-rarity=/)
})
