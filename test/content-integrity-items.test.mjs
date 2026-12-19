import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { readItemCoverageCounts } from '../server/content-integrity.mjs'

const read = path => JSON.parse(readFileSync(new URL('../rust/' + path, import.meta.url), 'utf8'))
const catalog = read('data/item-catalog.json')

function temporaryCatalog(t) {
  const root = mkdtempSync(join(tmpdir(), 'skazanie-item-coverage-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  mkdirSync(join(root, 'rust/data'), { recursive: true })
  return value => {
    writeFileSync(join(root, 'rust/data/item-catalog.json'), JSON.stringify(value))
    return readItemCoverageCounts(root)
  }
}

test('Состав каталога, лавка и охват снаряжения совпадают с проверками Rust', () => {
  const { cases } = read('crates/sk-items/fixtures/item-catalog.json')
  const result = name => cases.find(entry => entry.fn === 'const:' + name).result
  const items = Object.values(catalog).filter(item => item.manifest_section !== 'scenario-item')
  const ids = entries => entries.map(item => item.catalog_id).sort()
  assert.deepEqual(ids(items), Object.keys(result('ITEM_CATALOG')).sort())
  assert.deepEqual(ids(items.filter(item => item.availability.shop && item.mechanics_status !== 'ruling-only')),
    [...result('ITEM_SHOP_CATALOG_IDS')].sort())

  const integrity = read('crates/sk-items-life/fixtures/content-integrity.json').real.ok.integrity
  const counts = readItemCoverageCounts()
  assert.equal(counts.equipment, integrity.item_catalog.entries)
  assert.equal(counts.commerce_equipment, integrity.item_catalog.shop_entries)
  assert.equal(counts.equipment, integrity.coverage.find(row => row.id === 'equipment').count)
})

test('Проверка использует заданный корень и исключает из лавки предметы только для решения ведущего', t => {
  const check = temporaryCatalog(t)
  const copy = structuredClone(catalog)
  const item = Object.values(copy).find(item => item.availability.shop && item.mechanics_status === 'verified')
  const before = check(copy)
  item.mechanics_status = 'ruling-only'
  assert.deepEqual(check(copy), { ...before, commerce_equipment: before.commerce_equipment - 1 })
})

test('Подмена общего предмета при прежнем размере каталога не скрывает пропажу', t => {
  const check = temporaryCatalog(t)
  const copy = structuredClone(catalog)
  const item = Object.values(copy).find(item => item.manifest_section === 'weapon')
  const scenario = Object.values(copy).find(item => item.manifest_section === 'scenario-item')
  ;[item.manifest_section, scenario.manifest_section] = [scenario.manifest_section, item.manifest_section]
  assert.throws(() => check(copy), { code: 'CATALOG_REFERENCE_INVALID' })
})

test('Проверка отклоняет неверную структуру, ключи и поля предметов', t => {
  const check = temporaryCatalog(t)
  const [id, item] = Object.entries(catalog)[0]
  for (const value of [null, [], { [id]: null }, { [id]: { ...item, catalog_id: '' } },
    { [id]: { ...item, name: '' } }, { [id]: { ...item, availability: { shop: 'false' } } },
    { [id]: { ...item, mechanics_status: 'unknown' } }]) {
    assert.throws(() => check(value), { code: 'CONTENT_MANIFEST_INVALID' })
  }
})
