import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

// В клиент попадают только публичные параметры SRD. Ни сюжета и описаний,
// ни сведений о выпадении, ни зависящих от редакции цен действий.
function pick(source, keys) {
  return Object.fromEntries(keys.filter(key => source?.[key] != null).map(key => [key, source[key]]))
}

export function publicItemStats(catalog) {
  const result = {}
  for (const [id, item] of Object.entries(catalog)) {
    if (!id.startsWith('srd_5_2_1:')) continue
    const row = pick(item, ['type', 'category', 'mechanics_status'])
    if (item.combat) {
      row.combat = pick(item.combat, ['kind', 'damage', 'damageType', 'normalRange', 'longRange', 'properties',
        'twoHanded', 'ammunition', 'attackBonus', 'damageBonus'])
      row.group = item.weapon.group
      if (item.magic_item?.base_item_catalog_id) row.base = item.magic_item.base_item_catalog_id
      for (const mode of item.combat.modes) {
        if (mode.id === 'two-handed') row.versatile = mode.damage
        if (mode.id === 'thrown') row.thrown = pick(mode, ['normalRange', 'longRange'])
      }
    }
    if (item.armor) row.armor = pick(item.armor, ['category', 'armor_class_base', 'armor_class_bonus', 'dexterity_cap', 'strength', 'stealth_disadvantage'])
    if (item.use) row.use = pick(item.use, ['kind', 'expression', 'damage', 'damage_type', 'rider_damage', 'rider_damage_type',
      'duration', 'duration_minutes', 'consumes', 'save_condition',
      'range_feet', 'requires_equipped', 'combat_only', 'spell_id', 'min_charges_to_spend', 'max_charges_to_spend', 'charges_per_use'])
    if (item.attunement?.required) row.attunement = true
    if (item.activation) row.activation = item.activation.combat_action
    if (item.passive_effects) row.passives = item.passive_effects.map(effect => {
      const passive = pick(effect, ['requires_equipped', 'requires_activated', 'armor_class_bonus', 'saving_throw_bonus',
        'damage_resistances', 'spell_immunities', 'prevents_critical_hits', 'initiative_advantage'])
      if (effect.weapon_damage_rider) passive.rider = pick(effect.weapon_damage_rider, ['expression', 'damage_type', 'critical_doubles'])
      return passive
    })
    result[id] = row
  }
  return result
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const source = JSON.parse(readFileSync(new URL('../rust/data/item-catalog.json', import.meta.url), 'utf8'))
  const rows = Object.entries(publicItemStats(source)).map(([id, row]) => `  ${JSON.stringify(id)}: ${JSON.stringify(row)}`)
  writeFileSync(new URL('../src/item-stats-catalog.json', import.meta.url), `{\n${rows.join(',\n')}\n}\n`)
}
