import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { compileClientModules } from './kit/client-ts.mjs'
import { publicItemStats } from '../tools/item-stats-catalog.mjs'

const source = JSON.parse(readFileSync(new URL('../rust/data/item-catalog.json', import.meta.url)))
const catalog = JSON.parse(readFileSync(new URL('../src/item-stats-catalog.json', import.meta.url)))
const { modules: [{ itemCardStats: stats }] } = await compileClientModules(['src/item-stats.ts'], { args: ['--resolveJsonModule'] })
const get = (key, extra = {}) => stats({ ...source['srd_5_2_1:' + key], ...extra })

test('Открытая часть каталога совпадает с Rust и не раскрывает сюжет', () => {
  assert.deepEqual(catalog, publicItemStats(source), 'node tools/item-stats-catalog.mjs')
  for (const [id, item] of Object.entries(source)) {
    assert.equal(Object.hasOwn(catalog, id), id.startsWith('srd_5_2_1:'))
    const card = stats({ catalog_id: id, type: item.type })
    assert.doesNotMatch(JSON.stringify(card), /NaN|undefined|scenario_astohan/)
    if (item.weapon || item.armor) assert.ok(card.primary, id)
  }
})
test('Карточка отделяет базу, итог, цену и возможности экземпляра', () => {
  assert.equal(get('longsword-plus-1').primary.value, '2–9')
  assert.equal(get('longsword-plus-1', { attack_summary: { damage_expression: '1d8+4', attack_modifier: 6 } }).primary.value, '5–12')
  assert.equal(get('shield').primary.value, '+2')
  assert.equal(get('chain-mail').primary.value, '16')
  assert.equal(get('potion-of-healing', { capabilities: { use: { kind: 'healing', action_type: 'action' } } }).primary.value, '4–10')
  assert.equal(get('potion-of-healing', { capabilities: { use: { kind: 'healing', action_type: 'action' } } }).action, 'Действие')
  assert.equal(stats({ name: 'Длинный меч', type: 'weapon' }).primary, undefined)
  assert.equal(stats({ catalog_id: 'scenario_astohan:kaelan-tear', type: 'other' }).effects.length, 0)
  assert.equal(stats({ base_price_cp: 123, quantity: 3 }).price, '1 зм 2 см 3 мм')
})

test('Тип, малый вес и длительность не подменяют данные экземпляра', () => {
  assert.equal(get('dagger').subtype, 'Простое рукопашное оружие')
  assert.equal(get('dagger', { weight: 0 }).weight, undefined)
  assert.equal(get('dagger', { weight: 0.01 }).weight, '5 г')
  assert.equal(get('dagger', { weight: 0.001 }).weight, 'менее 1 г')
  assert.equal(get('chain-mail').subtype, 'Тяжёлый доспех')
  assert.equal(get('poison-basic').duration, '10 раундов')
  const antidote = get('antitoxin', { capabilities: { use: { kind: 'antitoxin', action_type: 'action' } } })
  assert.equal(antidote.duration, '1 час')
  assert.equal(antidote.action, 'Действие')
  assert.match(antidote.effects[0].value, /Отравленный/)
  assert.equal(get('antitoxin', { capabilities: { use: null } }).duration, undefined)
})
