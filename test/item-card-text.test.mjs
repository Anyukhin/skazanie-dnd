import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { createHash } from 'node:crypto'
import { effectiveEquipmentModels, itemVisualForCatalogId, publicLoadoutForItems, normalizePublicLoadout } from '../server/equipment-visuals.mjs'
import { compileClientModules } from './kit/client-ts.mjs'

const read = path => JSON.parse(readFileSync(new URL('../' + path, import.meta.url), 'utf8'))
const catalog = Object.values(read('rust/data/item-catalog.json'))
const classes = read('data/dndsu-class-actions-1-12.json').classes.map(({ classKey, label }) => ({ key: classKey, label }))
const { modules: [{ itemCardText }, { itemsWithoutModel }] } = await compileClientModules([
  'src/item-card-text.ts', 'src/equipment-missing-models.ts',
])

function inventoryItem(entry) {
  return {
    ...entry,
    id: 'my-item',
    properties: entry.description,
    capabilities: { catalog_description: entry.description, equip_slot: entry.lifecycle.equip_slot },
  }
}

test('карточки фокусов описывают внешность, место и классы экземпляра, остальные сохраняют текст каталога Rust', () => {
  const unique = new Set()
  for (const entry of catalog) {
    const item = inventoryItem(entry)
    const result = itemCardText(item, undefined, classes)
    assert.ok(result.description.trim())
    assert.equal(result.properties, undefined)
    assert.equal(result.catalogDescription, undefined)
    if (!entry.spellcasting_focus) {
      assert.equal(result.description, entry.description)
      assert.equal(result.focus, undefined)
      continue
    }
    assert.notEqual(result.description, entry.description)
    unique.add(result.description)
    assert.ok(result.focus.includes(entry.focus_mode === 'held' ? 'в руке' : 'на шее'))
    for (const { key, label } of classes) {
      assert.equal(result.focus.includes(label.toLocaleLowerCase('ru')), entry.spellcasting_focus.includes(key), entry.name)
    }
  }
  assert.equal(unique.size, 22)
})

test('собственное описание и свойства сохраняются, неполные и неизвестные предметы не получают придуманные правила', () => {
  const item = inventoryItem(catalog.find(entry => entry.catalog_id === 'srd_5_2_1:lute'))
  const custom = itemCardText({ ...item, description: 'На грифе метка.', properties: 'Реликвия семьи.' }, undefined, classes)
  assert.equal(custom.description, 'На грифе метка.')
  assert.equal(custom.properties, 'Реликвия семьи.')
  assert.equal(custom.catalogDescription, item.description)
  for (const changed of [{ spellcasting_focus: undefined }, { spellcasting_focus: ['unknown'] }, { focus_mode: undefined }, { catalog_id: 'toString' }]) {
    const result = itemCardText({ ...item, ...changed }, undefined, classes)
    assert.equal(result.description, item.description)
    assert.equal(result.focus, undefined)
  }
  const starter = itemCardText({ name: 'Лютня', description: ' ' }, 'Походная лютня.', classes)
  assert.equal(starter.description, 'Походная лютня.')
  assert.equal(starter.catalogDescription, undefined)
  assert.equal(starter.focus, undefined)
})

test('слоты выпуска совпадают с каталогом Rust, отсутствие модели отмечается только для надетой вещи', () => {
  const manifest = read('public/assets/models/equipment/manifest.json')
  const effective = effectiveEquipmentModels(manifest)
  assert.deepEqual(effective.slice(0, manifest.models.length), manifest.models)
  const slots = new Map(effective.flatMap(model => model.catalogIds.map(id => [id, model.slot])))
  assert.equal(slots.size, effective.flatMap(model => model.catalogIds).length)
  const missing = []
  for (const entry of catalog.filter(entry => entry.lifecycle.equippable)) {
    if (slots.has(entry.catalog_id)) {
      assert.equal(slots.get(entry.catalog_id), entry.lifecycle.equip_slot, entry.name)
    } else {
      missing.push(entry.catalog_id)
      const item = inventoryItem(entry)
      assert.equal(itemsWithoutModel({ inventory: [item] }).size, 0)
      assert.deepEqual([...itemsWithoutModel({ inventory: [{ ...item, equipped: true }] })], [item.id])
    }
  }
  assert.deepEqual(missing, ['scenario_astohan:kaelan-tear'])
})

test('платиновое кольцо использует исходный GLB, но не зачарование и не слот кольца защиты', () => {
  const manifest = read('public/assets/models/equipment/manifest.json')
  const id = 'srd_5_2_1:material-platinum-ring-50gp'
  const source = manifest.models.find(entry => entry.slot === 'ring-protection')
  const ring = effectiveEquipmentModels(manifest).find(entry => entry.catalogIds.includes(id))
  assert.equal(ring.slot, 'ring-platinum')
  assert.equal(ring.variant, 'default')
  assert.equal(ring.url, source.url)
  assert.equal(ring.sha256, source.sha256)
  const bytes = readFileSync(new URL('../public' + ring.url, import.meta.url))
  assert.equal(bytes.length, ring.bytes)
  assert.equal(createHash('sha256').update(bytes).digest('hex'), ring.sha256)
  assert.deepEqual(itemVisualForCatalogId(id), { slot: ring.slot, model_key: 'ring' })
  const card = catalog.find(entry => entry.catalog_id === id)
  assert.deepEqual(card.equip, { slot: ring.slot })
  assert.equal(card.attunement.required, false)
  const equipped = publicLoadoutForItems([{ ...inventoryItem(card), equipped: true }])
  assert.deepEqual(equipped, { 'ring-platinum': { model_key: 'ring' } })
  assert.deepEqual(normalizePublicLoadout({ 'ring-platinum': { model_key: 'ring', variant: 'enchanted' } }), { 'ring-platinum': null })
  for (const replacement of [null, { ...source, url: '/assets/other.glb' }, { ...source, sha256: '0'.repeat(64) }]) {
    const models = manifest.models.filter(entry => entry !== source)
    if (replacement) models.push(replacement)
    assert.ok(!effectiveEquipmentModels({ ...manifest, models }).some(entry => entry.slot === 'ring-platinum'))
  }
})
