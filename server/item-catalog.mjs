import { DND_2014_RULESET_ID } from './ruleset-config.mjs'

export const ITEM_CATALOG_SCHEMA_VERSION = 'skazanie:item-catalog:v1'

export const ITEM_CATALOG_SOURCE = Object.freeze({
  source_url: 'https://media.dndbeyond.com/compendium-images/srd/5.2/SRD_CC_v5.2.1.pdf',
  source_version: 'SRD 5.2.1',
  source_sha256: '8974902d109d6e63672d7c490bde9ccf052410503d9cfa768237154fbc5e3d87',
  license: 'CC-BY-4.0',
  attribution: 'This work includes material from the System Reference Document 5.2.1 (“SRD 5.2.1”) by Wizards of the Coast LLC, available at https://www.dndbeyond.com/srd. The SRD 5.2.1 is licensed under the Creative Commons Attribution 4.0 International License, available at https://creativecommons.org/licenses/by/4.0/legalcode.',
})

// Компоненты этой волны сверены по профилю D&D 5e 2014. Не приписываем их
// механические факты SRD 5.2.1: собственные русские формулировки остаются
// парафразом, а ссылки ведут на dnd.su и официальный Basic Rules 2014.
const SPELLCASTING_COMPONENT_SOURCE = Object.freeze({
  source_url: 'https://5e14.dnd.su/articles/inventory/98-equipment/',
  source_version: 'D&D 5e 2014 Basic Rules',
  secondary_source_url: 'https://www.dndbeyond.com/sources/dnd/basic-rules-2014/equipment',
  license: 'ORIGINAL-PARAPHRASE',
  attribution: 'Краткие формулировки предметов и их ценностей — самостоятельный парафраз правил D&D 5e 2014; источники: 5e14.dnd.su и Basic Rules 2014.',
})

export const ITEM_MECHANICS_STATUSES = Object.freeze(['verified', 'partial', 'ruling-only'])

/**
 * Откуда вещь взялась. Словарь один на оба мира: на экземпляры противников и
 * контейнеров (`origin.kind`, `server/item-instances.mjs`) и на инвентарь героя
 * (`item.origin`, `server/merchant-economy.mjs`). Живёт он здесь, в каталоге,
 * потому что каталог не импортирует ничего, а те два модуля импортируют его:
 * объявить список в любом из них значило бы либо цикл, либо второй словарь — а
 * происхождение переезжает вместе с вещью, и разойдись списки, снятое с тела
 * меняло бы имя своей истории на границе кармана.
 *
 * `unknown` — не «движок не знает», а честная запись про вещь из сохранения,
 * сделанного до этой волны: происхождения у героев тогда не было вовсе, и
 * выдумывать его задним числом значило бы соврать в летописи.
 *
 * Ключи английские по `AGENTS.md` §7 (поля и значения контракта — английские);
 * подписи для стола — в `ITEM_ORIGIN_LABELS`.
 */
export const ITEM_ORIGIN_KINDS = Object.freeze([
  'enemy_loadout', 'purchased', 'found', 'looted', 'stolen', 'gifted', 'reward', 'unknown',
])

export const DEFAULT_ITEM_ORIGIN_KIND = 'unknown'

/**
 * Происхождение, которое принадлежит только своему герою и ведущему.
 *
 * Краденое — единственный вид, который сам по себе улика: он называет, что
 * герой взял чужое. Соседу по столу это знание не принадлежит — не из
 * стыдливости, а потому что «у Ильмы в сумке краденое» решает за него, доносить
 * ли, и обесценивает саму кражу. Список закрыт и читается обеими поверхностями
 * сразу: проекцией (`server/viewer-projection.mjs`) и карточкой вещи.
 */
export const PRIVATE_ITEM_ORIGIN_KINDS = Object.freeze(['stolen'])

/** Как происхождение называется за столом. */
export const ITEM_ORIGIN_LABELS = Object.freeze({
  enemy_loadout: 'снаряжение врага',
  purchased: 'куплено',
  found: 'найдено',
  looted: 'снято с трупа',
  stolen: 'украдено',
  gifted: 'подарено',
  reward: 'награда',
  unknown: 'неизвестно',
})

/** Приведение недоверенного происхождения к словарю. */
export function normalizeItemOriginKind(value, fallback = DEFAULT_ITEM_ORIGIN_KIND) {
  const kind = String(value ?? '').trim()
  return ITEM_ORIGIN_KINDS.includes(kind) ? kind : fallback
}
export const ITEM_AVAILABILITY_CHANNELS = Object.freeze(['shop', 'loot', 'magic_loot', 'crafting'])
export const ITEM_RECHARGE_SCHEMA_VERSION = 1

/**
 * Чем стреляет оружие со свойством `ammunition`.
 *
 * Второй такой таблицей владеет `server/enemy-loadouts.mjs`
 * (`AMMUNITION_BY_WEAPON`) — она выдаёт колчан противнику **до** боя. Здесь
 * список повторён нарочно, а не вынесен: каталог не импортирует ничего, а
 * `enemy-loadouts` импортирует каталог, и общий модуль замкнул бы их кольцом.
 * Расхождение ловит сторож в `test/item-catalog.test.mjs`: таблицы обязаны
 * совпадать поимённо, иначе герой и существо стреляли бы разными стрелами.
 *
 * `unit` — как один снаряд называется за столом: он попадает в счётчик хотбара
 * («12×стрела»), где «Стрелы, 20 штук» звучало бы неправдой.
 */
const WEAPON_AMMUNITION = Object.freeze({
  'srd_5_2_1:blowgun': 'srd_5_2_1:needles-50',
  'srd_5_2_1:hand-crossbow': 'srd_5_2_1:bolts-20',
  'srd_5_2_1:heavy-crossbow': 'srd_5_2_1:bolts-20',
  'srd_5_2_1:light-crossbow': 'srd_5_2_1:bolts-20',
  'srd_5_2_1:longbow': 'srd_5_2_1:arrows-20',
  'srd_5_2_1:musket': 'srd_5_2_1:firearm-bullets-10',
  'srd_5_2_1:pistol': 'srd_5_2_1:firearm-bullets-10',
  'srd_5_2_1:shortbow': 'srd_5_2_1:arrows-20',
  'srd_5_2_1:sling': 'srd_5_2_1:sling-bullets-20',
})

export const AMMUNITION_CATALOG_BY_WEAPON = WEAPON_AMMUNITION

/** Каталожный боеприпас этого оружия. `null` — оружие не требует снарядов. */
export function ammunitionCatalogIdForWeapon(weaponCatalogId) {
  return WEAPON_AMMUNITION[String(weaponCatalogId ?? '')] ?? null
}

/**
 * Сколько выстрелов в одном комплекте. В каталоге снаряды лежат пачками
 * (`ammunition.amount`), и в инвентаре считаются пачками же: у героя с двумя
 * колчанами сорок выстрелов, а не два.
 */
export function ammunitionBundleAmount(catalogId) {
  const amount = Number(catalogItem(catalogId)?.ammunition?.amount)
  return Number.isSafeInteger(amount) && amount > 0 ? amount : 1
}

/**
 * Ёмкость пачек: сколько выстрелов было бы в этом стеке, будь он нестрелянным.
 * Она же уезжает в событие расхода как `charges.max`.
 */
export function ammunitionCapacity(item) {
  const quantity = Math.max(0, Number.isSafeInteger(Number(item?.quantity)) ? Number(item.quantity) : 1)
  return quantity * ammunitionBundleAmount(String(item?.catalog_id ?? item?.catalogId ?? ''))
}

/**
 * Остаток выстрелов в экземпляре боеприпасов.
 *
 * Считается по `charges` — тому же полю, которым набор лекаря считает свои
 * применения, а колчан противника — свои стрелы (`server/npc-equipment.mjs`).
 * Пока не стреляли ни разу, поля нет, и остаток выводится из числа пачек по
 * живому каталогу. В событие расхода уезжают уже посчитанные абсолютные числа,
 * поэтому replay старого боя не зависит от будущей перебалансировки пачки.
 *
 * Докупленная пачка складывается со стреляным колчаном молча: торговля и добыча
 * сливают одинаковые вещи в один стек по `stack_key`, где остатка нет вовсе, —
 * и без слагаемого ниже двадцать купленных стрел просто не появились бы в
 * колчане, из которого один раз выстрелили. Поэтому к остатку прибавляется
 * прирост ёмкости: `charges.max` помнит, на сколько пачек этот остаток был
 * посчитан, а всё, что появилось в стеке сверх того, ещё не стреляно.
 */
export function ammunitionShotsLeft(item) {
  if (!item) return 0
  const capacity = ammunitionCapacity(item)
  if (capacity <= 0) return 0
  const charges = item.charges && typeof item.charges === 'object' ? Number(item.charges.current) : Number.NaN
  if (!Number.isSafeInteger(charges)) return capacity
  const countedCapacity = Math.max(0, Number.isSafeInteger(Number(item.charges.max)) ? Number(item.charges.max) : capacity)
  return Math.max(0, charges) + Math.max(0, capacity - countedCapacity)
}

const SHOP_IDS = new Set([
  'srd_5_2_1:dagger',
  'srd_5_2_1:longsword',
  'srd_5_2_1:longbow',
  'srd_5_2_1:shortbow',
  'srd_5_2_1:leather-armor',
  'srd_5_2_1:shield',
  'srd_5_2_1:explorers-pack',
  'srd_5_2_1:potion-of-healing',
  'srd_5_2_1:rations-one-day',
  'srd_5_2_1:rope-hempen-50-feet',
  'srd_5_2_1:torch',
  'srd_5_2_1:arrows-20',
  // Компоненты заклинаний продаются обычным торговцем как снаряжение.
  // Наличие записи в каталоге само по себе не выдаёт её старым героям:
  // покупка или новый стартовый выбор всё равно создают экземпляр явно.
  'srd_5_2_1:component-pouch',
  'srd_5_2_1:arcane-focus-crystal',
  'srd_5_2_1:arcane-focus-orb',
  'srd_5_2_1:arcane-focus-rod',
  'srd_5_2_1:arcane-focus-staff',
  'srd_5_2_1:arcane-focus-wand',
  'srd_5_2_1:druidic-focus-mistletoe',
  'srd_5_2_1:druidic-focus-totem',
  'srd_5_2_1:druidic-focus-wooden-staff',
  'srd_5_2_1:druidic-focus-yew-wand',
  'srd_5_2_1:holy-symbol-amulet',
  'srd_5_2_1:holy-symbol-emblem',
  'srd_5_2_1:holy-symbol-reliquary',
  'srd_5_2_1:diamond-50gp',
  'srd_5_2_1:bagpipes',
  'srd_5_2_1:drum',
  'srd_5_2_1:dulcimer',
  'srd_5_2_1:flute',
  'srd_5_2_1:lute',
  'srd_5_2_1:lyre',
  'srd_5_2_1:horn',
  'srd_5_2_1:pan-flute',
  'srd_5_2_1:shawm',
  'srd_5_2_1:viol',
  'srd_5_2_1:material-summon-beast-200gp',
  'srd_5_2_1:material-summon-undead-300gp',
  'srd_5_2_1:material-summon-shadowspawn-300gp',
  'srd_5_2_1:material-summon-fey-300gp',
  'srd_5_2_1:material-shadow-of-moil-150gp',
  'srd_5_2_1:material-summon-aberration-400gp',
  'srd_5_2_1:material-summon-construct-400gp',
  'srd_5_2_1:material-summon-elemental-400gp',
  'srd_5_2_1:material-summon-draconic-spirit-500gp',
  'srd_5_2_1:material-summon-celestial-500gp',
  'srd_5_2_1:material-dawn-100gp',
  'srd_5_2_1:material-circle-of-death-500gp',
  'srd_5_2_1:material-summon-fiend-600gp',
  'srd_5_2_1:material-diamond-dust-100gp',
  // Р13 (решение владельца 30 ноября 2026): жемчужина для «Опознания».
  'srd_5_2_1:material-pearl-100gp',
])

/**
 * Магическая добыча открыта **отдельным** списком, а не редкостью и не фактом
 * наличия записи в каталоге. Добавить предмет в manifest — не значит выдать его
 * партии: сюда попадают только вещи с исполненной серверной механикой, которые
 * не ломают бой одним появлением.
 *
 * Жезл и Огненный язык сюда намеренно не входят: у первого расходуемые заряды и
 * уничтожение на натуральной единице, у второго — активация бонусным действием.
 * Оба требуют объяснения игроку, поэтому остаются наградой за сюжет, а не
 * случайной находкой.
 */
const MAGIC_LOOT_IDS = new Set([
  'srd_5_2_1:longsword-plus-1',
  'srd_5_2_1:cloak-of-protection',
  'srd_5_2_1:brooch-of-shielding',
  'srd_5_2_1:adamantine-chain-mail',
  'srd_5_2_1:weapon-of-warning-longsword',
  'srd_5_2_1:ring-of-protection',
  'srd_5_2_1:ring-of-fire-resistance',
  'srd_5_2_1:vicious-longsword',
])

const LOOT_IDS = new Set([
  'srd_5_2_1:arrows-20',
  'srd_5_2_1:battleaxe',
  'srd_5_2_1:bolts-20',
  'srd_5_2_1:chain-shirt',
  'srd_5_2_1:club',
  'srd_5_2_1:dagger',
  'srd_5_2_1:dart',
  'srd_5_2_1:greataxe',
  'srd_5_2_1:greatclub',
  'srd_5_2_1:handaxe',
  'srd_5_2_1:healers-kit',
  'srd_5_2_1:hide-armor',
  'srd_5_2_1:javelin',
  'srd_5_2_1:leather-armor',
  'srd_5_2_1:light-crossbow',
  'srd_5_2_1:longsword',
  'srd_5_2_1:mace',
  'srd_5_2_1:quarterstaff',
  'srd_5_2_1:rations-one-day',
  'srd_5_2_1:ring-mail',
  'srd_5_2_1:rope-hempen-50-feet',
  'srd_5_2_1:shield',
  'srd_5_2_1:shortbow',
  'srd_5_2_1:shortsword',
  'srd_5_2_1:sickle',
  'srd_5_2_1:sling',
  'srd_5_2_1:sling-bullets-20',
  'srd_5_2_1:spear',
  'srd_5_2_1:torch',
  'srd_5_2_1:war-pick',
])

function deepFreeze(value) {
  if (!value || typeof value !== 'object' || Object.isFrozen(value)) return value
  for (const nested of Object.values(value)) deepFreeze(nested)
  return Object.freeze(value)
}

function clone(value) {
  return structuredClone(value)
}

export function normalizeItemRechargeProfile(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null
  if (Number(input.schema_version) !== ITEM_RECHARGE_SCHEMA_VERSION) return null
  if (String(input.trigger ?? '').trim().toLowerCase() !== 'dawn') return null
  if (String(input.formula ?? '').trim().toLowerCase().replace(/\s+/g, '') !== '1d6+1') return null
  return {
    schema_version: ITEM_RECHARGE_SCHEMA_VERSION,
    trigger: 'dawn',
    formula: '1d6+1',
  }
}

function availability(catalogId) {
  return {
    shop: SHOP_IDS.has(catalogId),
    loot: LOOT_IDS.has(catalogId),
    magic_loot: MAGIC_LOOT_IDS.has(catalogId),
    crafting: false,
  }
}

function provenance(sourcePage, { sourcePages = null, mechanicsSourcePage = null, sourceBase = ITEM_CATALOG_SOURCE } = {}) {
  return {
    ...sourceBase,
    source_page: sourcePage,
    ...(sourcePages ? { source_pages: sourcePages } : {}),
    ...(mechanicsSourcePage ? { mechanics_source_page: mechanicsSourcePage } : {}),
  }
}

function weaponCombat({ group, damage, damageType, properties = [], normalRange = 5, longRange = null, attackBonus = 0, damageBonus = 0 }) {
  const ranged = group.endsWith('ranged')
  const finesse = properties.includes('finesse')
  const abilities = finesse ? ['str', 'dex'] : ranged ? ['dex'] : ['str']
  const meleeRange = properties.includes('reach') ? 10 : 5
  const twoHanded = properties.includes('two-handed') || properties.includes('two-handed-unless-mounted')
  const versatile = properties.find((property) => property.startsWith('versatile-'))?.slice('versatile-'.length) ?? null
  const common = {
    abilities,
    properties: [...properties],
    ...(attackBonus ? { attackBonus } : {}),
    ...(damageBonus ? { damageBonus } : {}),
  }
  const modes = ranged
    ? [{ id: 'ranged', kind: 'ranged', ability: abilities.at(-1), damage, damageType, normalRange, ...(longRange != null ? { longRange } : {}), ...(twoHanded ? { twoHanded: true } : {}), ...(properties.includes('ammunition') ? { ammunition: true } : {}) }]
    : [
        { id: 'melee', kind: 'melee', ability: abilities.at(-1), damage, damageType, normalRange: meleeRange, ...(twoHanded ? { twoHanded: true } : {}) },
        ...(versatile ? [{ id: 'two-handed', kind: 'melee', ability: abilities.at(-1), damage: versatile, damageType, normalRange: meleeRange, twoHanded: true }] : []),
        ...(properties.includes('thrown') ? [{ id: 'thrown', kind: 'ranged', ability: abilities.at(-1), damage, damageType, normalRange, ...(longRange != null ? { longRange } : {}), thrown: true }] : []),
      ]
  const primary = modes[0]
  return {
    ...common,
    kind: primary.kind,
    ability: primary.ability,
    damage: primary.damage,
    damageType: primary.damageType,
    normalRange: primary.normalRange,
    ...(primary.longRange != null ? { longRange: primary.longRange } : {}),
    ...(primary.twoHanded ? { twoHanded: true } : {}),
    ...(primary.ammunition ? { ammunition: true } : {}),
    modes,
  }
}

function weaponEntry({
  id,
  name,
  description,
  group,
  damage,
  damageType,
  properties = [],
  mastery,
  weight,
  price,
  normalRange = 5,
  longRange = null,
}) {
  const catalogId = `srd_5_2_1:${id}`
  const combat = weaponCombat({ group, damage, damageType, properties, normalRange, longRange })
  return {
    catalog_id: catalogId,
    ...ITEM_CATALOG_SOURCE,
    display_name: name,
    name,
    manifest_section: 'weapon',
    description,
    category: 'weapon',
    type: 'weapon',
    price_cp: price,
    base_price_cp: price,
    weight,
    lifecycle: { equippable: true, equip_slot: 'main_hand', transferable: true, stackable: false },
    equip: { slot: 'main_hand' },
    combat,
    use: null,
    attunement: { required: false },
    charges: null,
    recharge: null,
    crafting: { implemented: false, hooks: [] },
    weapon: { group, damage, damage_type: damageType, properties, mastery, normal_range_feet: normalRange, long_range_feet: longRange },
    mechanics_status: 'partial',
    limitation: 'Базовая атака, выбор хвата, finesse, reach, метание и расход ammunition исполняются сервером; mastery, возврат брошенного оружия и подбор выпущенных снарядов пока не автоматизированы.',
    availability: availability(catalogId),
    source_page: 91,
    provenance: provenance(91),
  }
}

function armorEntry({
  id,
  name,
  description,
  category,
  armorClassBase = null,
  dexterityCap = null,
  armorClassBonus = null,
  strength = null,
  stealthDisadvantage = false,
  weight,
  price,
}) {
  const catalogId = `srd_5_2_1:${id}`
  const shield = category === 'shield'
  const armorProfile = shield
    ? { kind: 'shield', armorClassBonus, speedPenalty: 0 }
    : { kind: 'armor', armorClassBase, dexterityCap, speedPenalty: 0, strengthRequirement: strength, stealthDisadvantage }
  return {
    catalog_id: catalogId,
    ...ITEM_CATALOG_SOURCE,
    display_name: name,
    name,
    manifest_section: 'armor',
    description: `${description} ${shield
      ? `Даёт +${armorClassBonus} к КД.`
      : `КД ${armorClassBase}${dexterityCap === 0 ? '' : dexterityCap == null ? ' + модификатор Ловкости' : ` + модификатор Ловкости (не более ${dexterityCap})`}.`}`,
    category: 'armor',
    type: 'armor',
    price_cp: price,
    base_price_cp: price,
    weight,
    lifecycle: { equippable: true, equip_slot: shield ? 'off_hand' : 'body', transferable: true, stackable: false },
    equip: { slot: shield ? 'off_hand' : 'body', armor: armorProfile },
    combat: null,
    use: null,
    attunement: { required: false },
    charges: null,
    recharge: null,
    crafting: { implemented: false, hooks: [] },
    armor: {
      category,
      armor_class_base: armorClassBase,
      dexterity_cap: dexterityCap,
      armor_class_bonus: armorClassBonus,
      strength,
      stealth_disadvantage: stealthDisadvantage,
    },
    mechanics_status: 'partial',
    limitation: 'КД, требование Силы и помеха Скрытности считаются сервером; training и время don/doff пока не автоматизированы.',
    availability: availability(catalogId),
    source_page: 92,
    provenance: provenance(92),
  }
}

function ammunitionEntry({ id, name, description, unit, amount, storage, weight, price }) {
  const catalogId = `srd_5_2_1:${id}`
  return {
    catalog_id: catalogId,
    ...ITEM_CATALOG_SOURCE,
    display_name: name,
    name,
    manifest_section: 'ammunition',
    description: `${name}: комплект из ${amount} шт. ${description} Выстрел расходует один снаряд даже при промахе.`,
    category: 'ammunition',
    type: 'other',
    price_cp: price,
    base_price_cp: price,
    weight,
    lifecycle: { equippable: false, equip_slot: null, transferable: true, stackable: true },
    equip: null,
    combat: null,
    use: null,
    attunement: { required: false },
    charges: null,
    recharge: null,
    crafting: { implemented: false, hooks: [] },
    ammunition: { amount, storage, unit },
    mechanics_status: 'partial',
    limitation: 'Покупка, хранение, передача и расход исполнимы: выстрел оружием со свойством ammunition снимает один снаряд и у героя, и у противника, промах тратит его наравне с попаданием, а пустой колчан закрывает дальнюю атаку до броска. Не исполнен подбор снарядов после боя — выпущенная стрела не возвращается.',
    availability: availability(catalogId),
    source_page: 96,
    provenance: provenance(96),
  }
}

function toolEntry({
  id,
  name,
  description,
  ability,
  weight,
  price,
  hooks = [],
  craftingFamilies = [],
  manifestSection = 'artisan-tool',
  sourcePage = 93,
  sourcePages = null,
}) {
  const catalogId = `srd_5_2_1:${id}`
  return {
    catalog_id: catalogId,
    ...ITEM_CATALOG_SOURCE,
    display_name: name,
    name,
    manifest_section: manifestSection,
    description,
    category: 'tool',
    type: 'tool',
    price_cp: price,
    base_price_cp: price,
    weight,
    lifecycle: { equippable: false, equip_slot: null, transferable: true, stackable: false },
    equip: null,
    combat: null,
    use: null,
    attunement: { required: false },
    charges: null,
    recharge: null,
    crafting: { implemented: false, hooks },
    crafting_families: craftingFamilies,
    tool: { ability },
    mechanics_status: 'ruling-only',
    limitation: 'Каталог хранит точные цену, вес и crafting hooks, но Utilize/Craft не исполняются движком.',
    availability: availability(catalogId),
    source_page: sourcePage,
    ...(sourcePages ? { source_pages: sourcePages } : {}),
    provenance: provenance(sourcePage, { sourcePages }),
  }
}

function gearEntry({
  id,
  name,
  type = 'tool',
  weight,
  price,
  description,
  use = null,
  charges = null,
  stackable = true,
  mechanicsStatus = null,
  limitation,
  mechanicsSourcePage = null,
  dndsuReferenceUrl = null,
}) {
  const catalogId = `srd_5_2_1:${id}`
  const partial = SHOP_IDS.has(catalogId) || use != null
  const sourcePages = mechanicsSourcePage ? [95, mechanicsSourcePage] : null
  return {
    catalog_id: catalogId,
    ...ITEM_CATALOG_SOURCE,
    display_name: name,
    name,
    manifest_section: 'practical-gear',
    description,
    category: type === 'consumable' ? 'consumable' : type === 'other' ? 'gear' : 'tool',
    type,
    price_cp: price,
    base_price_cp: price,
    weight,
    lifecycle: { equippable: false, equip_slot: null, transferable: true, stackable },
    equip: null,
    combat: null,
    use,
    attunement: { required: false },
    charges,
    recharge: null,
    crafting: { implemented: false, hooks: [] },
    mechanics_status: mechanicsStatus ?? (partial ? 'partial' : 'ruling-only'),
    limitation,
    availability: availability(catalogId),
    source_page: 95,
    ...(sourcePages ? { source_pages: sourcePages } : {}),
    ...(mechanicsSourcePage ? { mechanics_source_page: mechanicsSourcePage } : {}),
    ...(dndsuReferenceUrl ? { dndsu_reference_url: dndsuReferenceUrl } : {}),
    provenance: provenance(95, { sourcePages, mechanicsSourcePage }),
  }
}

/**
 * Материальные предметы заклинателя живут в том же каталоге, что и обычное
 * снаряжение. Их механические поля намеренно плоские и каталожные: валидатор
 * заклинания читает их по `catalog_id`, а имя/описание экземпляра не являются
 * доказательством наличия фокуса или дорогого компонента.
 */
function spellcastingComponentEntry({
  id,
  name,
  description,
  itemType = 'other',
  price,
  weight,
  spellcastingFocus = null,
  componentPouch = false,
  materialComponent = null,
  equipSlot = null,
  focusMode = null,
}) {
  const catalogId = `srd_5_2_1:${id}`
  return {
    catalog_id: catalogId,
    ...SPELLCASTING_COMPONENT_SOURCE,
    display_name: name,
    name,
    manifest_section: 'spellcasting-component',
    description,
    category: 'focus',
    type: itemType,
    price_cp: price,
    base_price_cp: price,
    weight,
    lifecycle: { equippable: equipSlot != null, equip_slot: equipSlot, transferable: true, stackable: false },
    equip: equipSlot != null ? { slot: equipSlot, ...(focusMode ? { focus_mode: focusMode } : {}) } : null,
    combat: null,
    use: null,
    attunement: { required: false },
    charges: null,
    recharge: null,
    crafting: { implemented: false, hooks: [] },
    ...(spellcastingFocus ? { spellcasting_focus: [...spellcastingFocus] } : {}),
    ...(componentPouch ? { component_pouch: true } : {}),
    ...(materialComponent ? { material_component: { ...materialComponent } } : {}),
    ...(focusMode ? { focus_mode: focusMode } : {}),
    mechanics_status: 'partial',
    limitation: 'Наличие и пригодность компонента проверяются по каталогу экземпляра; название вещи и монеты сами по себе не заменяют фокус или дорогой материал.',
    availability: availability(catalogId),
    source_page: 95,
    provenance: provenance(95, { sourceBase: SPELLCASTING_COMPONENT_SOURCE }),
  }
}

function spellMaterialEntry({
  id,
  name,
  description,
  costCp,
  kind,
  spellIds,
  sourceUrl,
  sourceUrls = [sourceUrl],
  stackable = false,
}) {
  const catalogId = `srd_5_2_1:material-${id}`
  const source = {
    source_url: sourceUrl,
    source_urls: [...new Set(sourceUrls)],
    source_version: 'D&D 5e 2014 spell card · dnd.su',
    secondary_source_url: 'https://www.dndbeyond.com/sources/dnd/basic-rules-2014/spellcasting',
    license: 'ORIGINAL-PARAPHRASE',
    attribution: 'Краткая формулировка материального компонента — самостоятельный парафраз карточки заклинания D&D 5e 2014; источник: dnd.su.',
  }
  return {
    catalog_id: catalogId,
    ...source,
    display_name: name,
    name,
    manifest_section: 'spell-material',
    description,
    category: 'material-component',
    type: 'other',
    price_cp: costCp,
    base_price_cp: costCp,
    weight: 0,
    lifecycle: { equippable: false, equip_slot: null, transferable: true, stackable },
    equip: null,
    combat: null,
    use: null,
    attunement: { required: false },
    charges: null,
    recharge: null,
    crafting: { implemented: false, hooks: [] },
    material_component: { kind, value_cp: costCp, spell_ids: [...spellIds] },
    mechanics_status: 'partial',
    limitation: 'Наличие настоящего компонента проверяется по каталогу экземпляра; расходование порции выполняет обработчик заклинания после успешной проверки.',
    availability: availability(catalogId),
    source_page: 1,
    provenance: provenance(1, { sourceBase: { ...source, source_ref: `dndsu:spell:${spellIds.join(',')}` } }),
  }
}

const WEAPONS = [
  { id: 'club', name: 'Дубинка', description: 'Короткая крепкая дубинка с утолщённым концом. Простое лёгкое оружие для ударов в ближнем бою.', group: 'simple-melee', damage: '1d4', damageType: 'bludgeoning', properties: ['light'], mastery: 'slow', weight: 2, price: 10 },
  { id: 'dagger', name: 'Кинжал', description: 'Небольшой обоюдоострый клинок для точных уколов. Кинжалом можно сражаться вблизи или метать его в цель.', group: 'simple-melee', damage: '1d4', damageType: 'piercing', properties: ['finesse', 'light', 'thrown'], mastery: 'nick', weight: 1, price: 200, normalRange: 20, longRange: 60 },
  { id: 'greatclub', name: 'Большая дубинка', description: 'Тяжёлая палица, которую держат обеими руками. Её массивная деревянная головка предназначена для сокрушительных ударов.', group: 'simple-melee', damage: '1d8', damageType: 'bludgeoning', properties: ['two-handed'], mastery: 'push', weight: 10, price: 20 },
  { id: 'handaxe', name: 'Ручной топор', description: 'Небольшой топор с коротким топорищем. Подходит для рубящих ударов одной рукой и для метания.', group: 'simple-melee', damage: '1d6', damageType: 'slashing', properties: ['light', 'thrown'], mastery: 'vex', weight: 2, price: 500, normalRange: 20, longRange: 60 },
  { id: 'javelin', name: 'Дротик', description: 'Лёгкое метательное копьё с длинным древком и острым наконечником. Им можно также колоть в ближнем бою.', group: 'simple-melee', damage: '1d6', damageType: 'piercing', properties: ['thrown'], mastery: 'slow', weight: 2, price: 50, normalRange: 30, longRange: 120 },
  { id: 'light-hammer', name: 'Лёгкий молот', description: 'Компактный молот с короткой рукоятью. Им наносят дробящие удары или метают его в противника.', group: 'simple-melee', damage: '1d4', damageType: 'bludgeoning', properties: ['light', 'thrown'], mastery: 'nick', weight: 2, price: 200, normalRange: 20, longRange: 60 },
  { id: 'mace', name: 'Булава', description: 'Короткая рукоять с тяжёлым металлическим навершием. Булава наносит дробящие удары и не требует заточки.', group: 'simple-melee', damage: '1d6', damageType: 'bludgeoning', properties: [], mastery: 'sap', weight: 4, price: 500 },
  { id: 'quarterstaff', name: 'Боевой посох', description: 'Прочный деревянный посох, служащий путнику опорой и оружием. Его держат одной рукой или усиливают удар хватом обеими руками.', group: 'simple-melee', damage: '1d6', damageType: 'bludgeoning', properties: ['versatile-1d8'], mastery: 'topple', weight: 4, price: 20 },
  { id: 'sickle', name: 'Серп', description: 'Короткий изогнутый клинок с рукоятью. Этот лёгкий серп приспособлен для рубящих ударов в ближнем бою.', group: 'simple-melee', damage: '1d4', damageType: 'slashing', properties: ['light'], mastery: 'nick', weight: 2, price: 100 },
  { id: 'spear', name: 'Копьё', description: 'Деревянное древко со стальным наконечником. Копьём колют одной или двумя руками, а при необходимости метают его.', group: 'simple-melee', damage: '1d6', damageType: 'piercing', properties: ['thrown', 'versatile-1d8'], mastery: 'sap', weight: 3, price: 100, normalRange: 20, longRange: 60 },
  { id: 'dart', name: 'Метательный дротик', description: 'Маленький утяжелённый дротик для метания. Занимает мало места и поражает цель остриём.', group: 'simple-ranged', damage: '1d4', damageType: 'piercing', properties: ['finesse', 'thrown'], mastery: 'vex', weight: 0.25, price: 5, normalRange: 20, longRange: 60 },
  { id: 'light-crossbow', name: 'Лёгкий арбалет', description: 'Арбалет с деревянным ложем и спусковым механизмом. Стреляет болтами и требует обеих рук для выстрела.', group: 'simple-ranged', damage: '1d8', damageType: 'piercing', properties: ['ammunition', 'loading', 'two-handed'], mastery: 'slow', weight: 5, price: 2_500, normalRange: 80, longRange: 320 },
  { id: 'shortbow', name: 'Короткий лук', description: 'Компактный лук для стрельбы обычными стрелами. При выстреле одна рука держит лук, другая натягивает тетиву.', group: 'simple-ranged', damage: '1d6', damageType: 'piercing', properties: ['ammunition', 'two-handed'], mastery: 'vex', weight: 2, price: 2_500, normalRange: 80, longRange: 320 },
  { id: 'sling', name: 'Праща', description: 'Ремни с ложем для небольшого камня или свинцового снаряда. Пращу раскручивают, затем отпускают один конец, направляя снаряд в цель.', group: 'simple-ranged', damage: '1d4', damageType: 'bludgeoning', properties: ['ammunition'], mastery: 'slow', weight: 0, price: 10, normalRange: 30, longRange: 120 },
  { id: 'battleaxe', name: 'Боевой топор', description: 'Боевой топор с широким лезвием. Его можно держать одной рукой со щитом либо обеими руками для более сильного удара.', group: 'martial-melee', damage: '1d8', damageType: 'slashing', properties: ['versatile-1d10'], mastery: 'topple', weight: 4, price: 1_000 },
  { id: 'flail', name: 'Кистень', description: 'Рукоять с тяжёлым грузом на короткой цепи. Кистень предназначен для дробящих ударов в ближнем бою.', group: 'martial-melee', damage: '1d8', damageType: 'bludgeoning', properties: [], mastery: 'sap', weight: 2, price: 1_000 },
  { id: 'glaive', name: 'Глефа', description: 'Длинное древко, увенчанное широким клинком. Глефой сражаются обеими руками, доставая противника за пределами обычного удара мечом.', group: 'martial-melee', damage: '1d10', damageType: 'slashing', properties: ['heavy', 'reach', 'two-handed'], mastery: 'graze', weight: 6, price: 2_000, normalRange: 10 },
  { id: 'greataxe', name: 'Секира', description: 'Крупный тяжёлый топор для боя двумя руками. Широкое лезвие и длинное топорище позволяют наносить мощные рубящие удары.', group: 'martial-melee', damage: '1d12', damageType: 'slashing', properties: ['heavy', 'two-handed'], mastery: 'cleave', weight: 7, price: 3_000 },
  { id: 'greatsword', name: 'Двуручный меч', description: 'Большой двуручный меч с длинным клинком и просторной рукоятью. Для владения им нужны обе свободные руки.', group: 'martial-melee', damage: '2d6', damageType: 'slashing', properties: ['heavy', 'two-handed'], mastery: 'graze', weight: 6, price: 5_000 },
  { id: 'halberd', name: 'Алебарда', description: 'Древковое оружие с лезвием топора и остриём на конце. Длинная рукоять позволяет наносить рубящие удары на расстоянии.', group: 'martial-melee', damage: '1d10', damageType: 'slashing', properties: ['heavy', 'reach', 'two-handed'], mastery: 'cleave', weight: 6, price: 2_000, normalRange: 10 },
  { id: 'lance', name: 'Пика всадника', description: 'Длинное копьё всадника с массивным древком. Предназначено для колющих ударов верхом; способ хвата зависит от того, находится ли владелец в седле.', group: 'martial-melee', damage: '1d10', damageType: 'piercing', properties: ['heavy', 'reach', 'two-handed-unless-mounted'], mastery: 'topple', weight: 6, price: 1_000, normalRange: 10 },
  { id: 'longsword', name: 'Длинный меч', description: 'Прямой обоюдоострый меч с крестовиной. Универсальная рукоять позволяет сражаться одной рукой или усиливать рубящий удар второй.', group: 'martial-melee', damage: '1d8', damageType: 'slashing', properties: ['versatile-1d10'], mastery: 'sap', weight: 3, price: 1_500 },
  { id: 'maul', name: 'Молот', description: 'Большой боевой молот на длинной рукояти. Его держат обеими руками и обрушивают тяжёлую головку на противника.', group: 'martial-melee', damage: '2d6', damageType: 'bludgeoning', properties: ['heavy', 'two-handed'], mastery: 'topple', weight: 10, price: 1_000 },
  { id: 'morningstar', name: 'Моргенштерн', description: 'Металлическое навершие с острыми шипами на прочной рукояти. Моргенштерн поражает цель шипами при ударе.', group: 'martial-melee', damage: '1d8', damageType: 'piercing', properties: [], mastery: 'sap', weight: 4, price: 1_500 },
  { id: 'pike', name: 'Длинная пика', description: 'Особенно длинное копьё для боя двумя руками. Пика позволяет удерживать противника на расстоянии и наносить колющие удары остриём.', group: 'martial-melee', damage: '1d10', damageType: 'piercing', properties: ['heavy', 'reach', 'two-handed'], mastery: 'push', weight: 18, price: 500, normalRange: 10 },
  { id: 'rapier', name: 'Рапира', description: 'Узкий длинный клинок с развитой защитой кисти. Рапира предназначена для точных выпадов и колющих ударов.', group: 'martial-melee', damage: '1d8', damageType: 'piercing', properties: ['finesse'], mastery: 'vex', weight: 2, price: 2_500 },
  { id: 'scimitar', name: 'Скимитар', description: 'Лёгкий изогнутый меч с односторонней заточкой. Хорошо подходит для быстрых рубящих ударов.', group: 'martial-melee', damage: '1d6', damageType: 'slashing', properties: ['finesse', 'light'], mastery: 'nick', weight: 3, price: 2_500 },
  { id: 'shortsword', name: 'Короткий меч', description: 'Короткий прямой меч для точных уколов. Лёгкий клинок удобен там, где для длинного оружия мало места.', group: 'martial-melee', damage: '1d6', damageType: 'piercing', properties: ['finesse', 'light'], mastery: 'vex', weight: 2, price: 1_000 },
  { id: 'trident', name: 'Трезубец', description: 'Древковое оружие с тремя острыми зубцами. Трезубцем колют в ближнем бою или метают его в цель.', group: 'martial-melee', damage: '1d8', damageType: 'piercing', properties: ['thrown', 'versatile-1d10'], mastery: 'topple', weight: 4, price: 500, normalRange: 20, longRange: 60 },
  { id: 'warhammer', name: 'Боевой молот', description: 'Боевой молот с компактной металлической головкой. Его можно держать одной рукой или обеими для более сильного дробящего удара.', group: 'martial-melee', damage: '1d8', damageType: 'bludgeoning', properties: ['versatile-1d10'], mastery: 'push', weight: 5, price: 1_500 },
  { id: 'war-pick', name: 'Боевой клевец', description: 'Боевой клевец с узким заострённым клювом. В отличие от молота, поражает цель остриём и наносит колющий урон.', group: 'martial-melee', damage: '1d8', damageType: 'piercing', properties: ['versatile-1d10'], mastery: 'sap', weight: 2, price: 500 },
  { id: 'whip', name: 'Кнут', description: 'Длинный гибкий кнут на короткой рукояти. Его удар достигает цели дальше, чем обычное одноручное оружие.', group: 'martial-melee', damage: '1d4', damageType: 'slashing', properties: ['finesse', 'reach'], mastery: 'slow', weight: 3, price: 200, normalRange: 10 },
  { id: 'blowgun', name: 'Духовая трубка', description: 'Полая трубка, из которой выдувают тонкие иглы. Для стрельбы нужны специальные снаряды; яд сам по себе в комплект не входит.', group: 'martial-ranged', damage: '1', damageType: 'piercing', properties: ['ammunition', 'loading'], mastery: 'vex', weight: 1, price: 1_000, normalRange: 25, longRange: 100 },
  { id: 'hand-crossbow', name: 'Ручной арбалет', description: 'Небольшой арбалет для стрельбы с одной руки. Использует арбалетные болты; заряжание и выстрел — разные операции.', group: 'martial-ranged', damage: '1d6', damageType: 'piercing', properties: ['ammunition', 'light', 'loading'], mastery: 'vex', weight: 3, price: 7_500, normalRange: 30, longRange: 120 },
  { id: 'heavy-crossbow', name: 'Тяжёлый арбалет', description: 'Массивный арбалет с мощной дугой. Стреляет болтами на большую дальность и требует обеих рук.', group: 'martial-ranged', damage: '1d10', damageType: 'piercing', properties: ['ammunition', 'heavy', 'loading', 'two-handed'], mastery: 'push', weight: 18, price: 5_000, normalRange: 100, longRange: 400 },
  { id: 'longbow', name: 'Длинный лук', description: 'Высокий боевой лук с тугой тетивой. Стреляет обычными стрелами на большую дальность; для выстрела нужны обе руки.', group: 'martial-ranged', damage: '1d8', damageType: 'piercing', properties: ['ammunition', 'heavy', 'two-handed'], mastery: 'slow', weight: 2, price: 5_000, normalRange: 150, longRange: 600 },
  { id: 'musket', name: 'Мушкет', description: 'Длинноствольное пороховое оружие с прикладом. Мушкет удерживают обеими руками и заряжают огнестрельными пулями.', group: 'martial-ranged', damage: '1d12', damageType: 'piercing', properties: ['ammunition', 'loading', 'two-handed'], mastery: 'slow', weight: 10, price: 50_000, normalRange: 40, longRange: 120 },
  { id: 'pistol', name: 'Пистолет', description: 'Короткоствольное пороховое оружие с рукоятью. Стреляет огнестрельными пулями и удерживается одной рукой.', group: 'martial-ranged', damage: '1d10', damageType: 'piercing', properties: ['ammunition', 'loading'], mastery: 'vex', weight: 3, price: 25_000, normalRange: 30, longRange: 90 },
]

const ARMOR = [
  { id: 'padded-armor', name: 'Стёганый доспех', description: 'Многослойная стёганая одежда с плотной набивкой. Лёгкая защита, чьи объёмные складки мешают бесшумному движению.', category: 'light', armorClassBase: 11, dexterityCap: null, stealthDisadvantage: true, weight: 8, price: 500 },
  { id: 'leather-armor', name: 'Кожаный доспех', description: 'Доспех из выделанной кожи с укреплёнными грудью и плечами. Гибкие части оставляют владельцу свободу движений.', category: 'light', armorClassBase: 11, dexterityCap: null, weight: 10, price: 1_000 },
  { id: 'studded-leather-armor', name: 'Клёпаный кожаный доспех', description: 'Гибкая кожаная броня, усиленная металлическими заклёпками. Защищает лучше обычного кожаного доспеха, сохраняя подвижность.', category: 'light', armorClassBase: 12, dexterityCap: null, weight: 13, price: 4_500 },
  { id: 'hide-armor', name: 'Шкурный доспех', description: 'Грубый доспех из толстых шкур и меха. Защитные слои закрывают тело, но оставляют часть работы ловкости владельца.', category: 'medium', armorClassBase: 12, dexterityCap: 2, weight: 12, price: 1_000 },
  { id: 'chain-shirt', name: 'Кольчужная рубаха', description: 'Рубаха из переплетённых металлических колец, прикрывающая торс. Её носят между слоями одежды, смягчающими звон металла.', category: 'medium', armorClassBase: 13, dexterityCap: 2, weight: 20, price: 5_000 },
  { id: 'scale-mail', name: 'Чешуйчатый доспех', description: 'Основа из кожи, покрытая перекрывающимися металлическими чешуйками. Надёжная, но шумная защита.', category: 'medium', armorClassBase: 14, dexterityCap: 2, stealthDisadvantage: true, weight: 45, price: 5_000 },
  { id: 'breastplate', name: 'Кираса', description: 'Металлическая защита груди и спины с гибкими ремнями крепления. Руки и ноги сохраняют свободу движений.', category: 'medium', armorClassBase: 14, dexterityCap: 2, weight: 20, price: 40_000 },
  { id: 'half-plate-armor', name: 'Полулаты', description: 'Набор формованных металлических пластин, закрывающих большую часть тела. Менее полный, чем латы, но всё ещё тяжёлый и шумный.', category: 'medium', armorClassBase: 15, dexterityCap: 2, stealthDisadvantage: true, weight: 40, price: 75_000 },
  { id: 'ring-mail', name: 'Кольчатый доспех', description: 'Кожаная основа с нашитыми металлическими кольцами. Простой тяжёлый доспех, который уступает сплошной кольчуге.', category: 'heavy', armorClassBase: 14, dexterityCap: 0, stealthDisadvantage: true, weight: 40, price: 3_000 },
  { id: 'chain-mail', name: 'Кольчуга', description: 'Плотное кольчужное плетение поверх мягкой подкладки. Тяжёлый металлический доспех защищает тело, но звенит при движении.', category: 'heavy', armorClassBase: 16, dexterityCap: 0, strength: 13, stealthDisadvantage: true, weight: 55, price: 7_500 },
  { id: 'splint-armor', name: 'Ламеллярный доспех', description: 'Длинные металлические полосы, закреплённые на кожаной основе поверх подкладки. Суставы прикрывает более гибкая защита.', category: 'heavy', armorClassBase: 17, dexterityCap: 0, strength: 15, stealthDisadvantage: true, weight: 60, price: 20_000 },
  { id: 'plate-armor', name: 'Латы', description: 'Полный комплект сочленённых металлических пластин со шлемом и защитой конечностей. Латы дают сильную защиту ценой большого веса.', category: 'heavy', armorClassBase: 18, dexterityCap: 0, strength: 15, stealthDisadvantage: true, weight: 65, price: 150_000 },
  { id: 'shield', name: 'Щит', description: 'Деревянный или металлический щит, который держат одной рукой. Прикрывает владельца в дополнение к надетому доспеху.', category: 'shield', armorClassBonus: 2, weight: 6, price: 1_000 },
]

const AMMUNITION = [
  { id: 'arrows-20', name: 'Стрелы, 20 штук', description: 'Оперённые стрелы для короткого или длинного лука; носят в колчане.', unit: 'стрела', amount: 20, storage: 'quiver', weight: 1, price: 100 },
  { id: 'bolts-20', name: 'Арбалетные болты, 20 штук', description: 'Короткие прочные снаряды для арбалета; хранят в футляре.', unit: 'болт', amount: 20, storage: 'case', weight: 1.5, price: 100 },
  { id: 'firearm-bullets-10', name: 'Огнестрельные пули, 10 штук', description: 'Пули для пистолета или мушкета; не подходят для пращи.', unit: 'пуля', amount: 10, storage: 'pouch', weight: 2, price: 300 },
  { id: 'sling-bullets-20', name: 'Пули для пращи, 20 штук', description: 'Небольшие округлые снаряды, которые раскручивают и выпускают из пращи.', unit: 'пуля', amount: 20, storage: 'pouch', weight: 1.5, price: 4 },
  { id: 'needles-50', name: 'Иглы, 50 штук', description: 'Тонкие снаряды для духовой трубки; это боеприпасы, а не швейные иглы.', unit: 'игла', amount: 50, storage: 'pouch', weight: 1, price: 100 },
]

const TOOLS = [
  { id: 'alchemists-supplies', name: 'Алхимические принадлежности', description: 'Посуда и приспособления для смешивания, нагревания и изучения веществ. Рабочий набор алхимика, а не готовый запас зелий.', ability: 'Интеллект', weight: 8, price: 5_000, hooks: ['srd_5_2_1:acid', 'srd_5_2_1:alchemists-fire', 'srd_5_2_1:oil-flask'], craftingFamilies: ['alchemical-gear'] },
  { id: 'brewers-supplies', name: 'Принадлежности пивовара', description: 'Принадлежности для приготовления напитков и работы с брожением. Позволяют пивовару заниматься своим ремеслом при наличии сырья.', ability: 'Интеллект', weight: 9, price: 2_000, hooks: ['srd_5_2_1:antitoxin'], craftingFamilies: ['brewed-remedies'] },
  { id: 'calligraphers-supplies', name: 'Принадлежности каллиграфа', description: 'Перья, чернила и принадлежности для аккуратного письма. Используются для рукописей, подписей и оформления документов.', ability: 'Ловкость', weight: 5, price: 1_000, craftingFamilies: ['written-gear', 'spell-scroll'] },
  { id: 'carpenters-tools', name: 'Инструменты плотника', description: 'Ручные инструменты для разметки, резки и соединения древесины. Предназначены для плотницких работ и ремонта деревянных конструкций.', ability: 'Сила', weight: 6, price: 800, craftingFamilies: ['wooden-gear'] },
  { id: 'cartographers-tools', name: 'Инструменты картографа', description: 'Чертёжные и измерительные принадлежности для составления карт. Помогают переносить наблюдения и замеры на бумагу.', ability: 'Мудрость', weight: 6, price: 1_500, craftingFamilies: ['map'] },
  { id: 'cobblers-tools', name: 'Инструменты сапожника', description: 'Инструменты для раскроя, сшивания и ремонта обуви. Мастер использует их с кожей, нитками и другими расходными материалами.', ability: 'Ловкость', weight: 5, price: 500, hooks: ['srd_5_2_1:climbers-kit'], craftingFamilies: ['footwear'] },
  { id: 'cooks-utensils', name: 'Кухонная утварь', description: 'Посуда и кухонные инструменты для подготовки продуктов и приготовления пищи. Пригодятся повару в лагере или на кухне.', ability: 'Мудрость', weight: 8, price: 100, hooks: ['srd_5_2_1:rations-one-day'], craftingFamilies: ['food'] },
  { id: 'glassblowers-tools', name: 'Инструменты стеклодува', description: 'Приспособления для формования горячего стекла. Стеклодуву также нужны подходящий жар и материал для работы.', ability: 'Интеллект', weight: 5, price: 3_000, craftingFamilies: ['glassware'] },
  { id: 'jewelers-tools', name: 'Инструменты ювелира', description: 'Тонкие инструменты для обработки украшений и оправ. Предназначены для работы с мелкими металлическими деталями и камнями.', ability: 'Интеллект', weight: 2, price: 2_500, craftingFamilies: ['jewelry', 'ornamental-focus'] },
  { id: 'leatherworkers-tools', name: 'Инструменты кожевника', description: 'Инструменты для раскроя, сшивания и отделки кожи. Используются при изготовлении и починке кожаных изделий.', ability: 'Ловкость', weight: 5, price: 500, craftingFamilies: ['leather-goods'] },
  { id: 'masons-tools', name: 'Инструменты каменщика', description: 'Ручные инструменты для обработки камня и кладки. Позволяют мастеру подгонять камни и ремонтировать каменные конструкции.', ability: 'Сила', weight: 8, price: 1_000, craftingFamilies: ['stone-gear'] },
  { id: 'painters-supplies', name: 'Принадлежности художника', description: 'Краски, кисти и принадлежности для рисования. Набор для живописи, зарисовок и нанесения изображений на подходящую поверхность.', ability: 'Мудрость', weight: 5, price: 1_000, craftingFamilies: ['painted-gear'] },
  { id: 'potters-tools', name: 'Инструменты гончара', description: 'Приспособления для придания формы глине и отделки керамики. Обжиг готовой работы требует отдельного подходящего очага или печи.', ability: 'Интеллект', weight: 3, price: 1_000, craftingFamilies: ['ceramic-gear'] },
  { id: 'smiths-tools', name: 'Инструменты кузнеца', description: 'Кузнечные инструменты для удержания и обработки металла. Для горячей ковки дополнительно нужны горн и оборудованное рабочее место.', ability: 'Сила', weight: 8, price: 2_000, craftingFamilies: ['metal-weapons', 'medium-armor', 'heavy-armor', 'metal-gear'], sourcePages: [93, 94] },
  { id: 'tinkers-tools', name: 'Инструменты ремонтника', description: 'Набор мелких ручных инструментов для подгонки деталей и ремонта механизмов. Подходит для работы с замысловатыми бытовыми устройствами.', ability: 'Ловкость', weight: 10, price: 5_000, craftingFamilies: ['firearms', 'mechanical-gear'], sourcePage: 94 },
  { id: 'weavers-tools', name: 'Инструменты ткача', description: 'Инструменты для работы с нитями и тканым полотном. Используются ткачом для изготовления и починки тканых вещей.', ability: 'Ловкость', weight: 5, price: 100, craftingFamilies: ['cloth-goods'], sourcePage: 94 },
  { id: 'woodcarvers-tools', name: 'Инструменты резчика по дереву', description: 'Небольшие режущие инструменты для точной работы по дереву. Предназначены для резьбы, отделки рукоятей и мелких деревянных изделий.', ability: 'Ловкость', weight: 5, price: 100, craftingFamilies: ['wooden-weapons', 'ammunition', 'wooden-focus'], sourcePage: 94 },
]

const OTHER_TOOLS = [
  {
    id: 'herbalism-kit',
    name: 'Набор травника', description: 'Принадлежности для сбора, измельчения и смешивания трав. Травник использует их для подготовки растительного сырья и снадобий.',
    ability: 'Интеллект',
    weight: 3,
    price: 500,
    hooks: [
      'srd_5_2_1:antitoxin',
      'srd_5_2_1:healers-kit',
      'srd_5_2_1:potion-of-healing',
    ],
    craftingFamilies: ['herbal-remedies'],
    manifestSection: 'other-tool',
    sourcePage: 94,
  },
]

const GEAR = [
  {
    id: 'acid',
    name: 'Кислота',
    type: 'consumable',
    weight: 1,
    price: 2_500,
    description: 'Во время действия «Атака» одна атака заменяется метанием склянки в видимую цель в пределах 20 футов. При провале спасброска Ловкости цель получает 2к6 урона кислотой.',
    use: { kind: 'thrown_flask', damage: '2d6', damage_type: 'acid', consumes: 1, combat_action: 'action', attack_replacement: true, save: { ability: 'dex', dc: { base: 8, ability: 'dex', proficiency: true } }, range_feet: 20, target: 'creature', requires_line_of_sight: true, combat_only: true },
    mechanicsStatus: 'verified',
    limitation: 'Замена одной атаки, серверный спасбросок Ловкости со СЛ 8 + модификатор Ловкости + бонус мастерства, расход склянки и 2к6 кислотой исполняются Rules Engine.',
    dndsuReferenceUrl: 'https://next.dnd.su/equipment/201-acid',
  },
  {
    id: 'alchemists-fire',
    name: 'Алхимический огонь',
    type: 'consumable',
    weight: 1,
    price: 5_000,
    description: 'Во время действия «Атака» одна атака заменяется метанием склянки в видимую цель в пределах 20 футов. При провале спасброска Ловкости цель получает 1к4 урона огнём и начинает гореть.',
    use: {
      kind: 'thrown_flask',
      damage: '1d4',
      damage_type: 'fire',
      consumes: 1,
      combat_action: 'action',
      attack_replacement: true,
      save: { ability: 'dex', dc: { base: 8, ability: 'dex', proficiency: true } },
      range_feet: 20,
      target: 'creature',
      requires_line_of_sight: true,
      combat_only: true,
      on_failed_save_condition: { id: 'alchemists-fire-flames', recurring_damage: '1d4', recurring_damage_type: 'fire' },
    },
    mechanicsStatus: 'verified',
    limitation: 'Замена одной атаки, серверный спасбросок Ловкости, начальные 1к4 огнём, горение 1к4 в начале хода и тушение действием с получением состояния «Опрокинутый» исполняются Rules Engine. Погружение в воду и перекрытие воздуха пока не автоматизированы.',
    dndsuReferenceUrl: 'https://next.dnd.su/equipment/202-alchemists-fire',
  },
  {
    id: 'antitoxin',
    name: 'Противоядие',
    type: 'consumable',
    weight: 0,
    price: 5_000,
    description: 'Бонусным действием вы выпиваете флакон. В течение часа вы совершаете с преимуществом спасброски для избежания или прекращения состояния «Отравленный».',
    use: {
      kind: 'antitoxin',
      consumes: 1,
      combat_action: 'bonus_action',
      range_feet: 0,
      target: 'self',
      duration_minutes: 60,
      save_condition: 'poisoned',
    },
    mechanicsStatus: 'partial',
    limitation: 'Выпивание, расход флакона, бонусное действие, часовой срок и преимущество исполняются сервером только на известных путях, где профиль правила явно помечает спасбросок как избегающий или завершающий Poisoned. Произвольные и будущие источники яда без такого контекста преимущества не получают; обычные спасброски Телосложения не затрагиваются.',
    dndsuReferenceUrl: 'https://next.dnd.su/equipment/204-antitoxin',
  },
  { id: 'backpack', name: 'Рюкзак', weight: 5, price: 200, description: 'Дорожный мешок с плечевыми ремнями для припасов и мелкого снаряжения. Свёрнутую постель и верёвку часто крепят снаружи.', limitation: 'Объём контейнера не моделируется.' },
  { id: 'ball-bearings', name: 'Шарики, мешочек', weight: 2, price: 100, description: 'Мешочек маленьких металлических шариков. Рассыпанные по твёрдому полу, они превращают проход в скользкое препятствие.', limitation: 'Рассыпание, площадь и падение не исполняются Rules Engine.' },
  { id: 'bedroll', name: 'Спальный мешок', weight: 7, price: 100, description: 'Походная постель, которая скатывается в плотный свёрток. Отделяет спящего от холодной земли и позволяет устроить ночлег вне постоялого двора.', limitation: 'Бонусы отдыха от снаряжения не моделируются.' },
  {
    id: 'caltrops',
    name: 'Калтропы',
    weight: 2,
    price: 100,
    description: 'Мешочек острых шипов. Действием их рассыпают по клетке в пределах 5 футов: вошедший делает спасбросок Ловкости СЛ 15, при провале получает 1 колющего урона, и его скорость падает до нуля до начала его следующего хода.',
    use: {
      kind: 'spill_zone',
      consumes: 1,
      combat_action: 'action',
      range_feet: 5,
      target: 'self',
      combat_only: true,
      zone: {
        id: 'caltrops',
        damage_amount: 1,
        damage_type: 'piercing',
        save_ability: 'dex',
        save_dc: 15,
        condition: 'caltrops-speed-zero',
        rounds: 10,
      },
    },
    mechanicsStatus: 'verified',
    limitation: 'Рассыпание по клетке, спасбросок Ловкости СЛ 15, 1 колющего и обнуление скорости до начала следующего хода цели исполняются Rules Engine. Скорость 0 вместо −10 футов до лечения — прочтение SRD 5.2.1; вариант с −10 остался в редакции 2014. Зона занимает одну клетку, сбор калтропов обратно в мешок не моделируется.',
  },
  { id: 'climbers-kit', name: 'Набор скалолаза', weight: 12, price: 2_500, description: 'Страховочные ремни, крепления и принадлежности для подъёма по крутым поверхностям. Набор помогает закрепиться на месте, но сам по себе не заменяет путь наверх.', limitation: 'Якорение и ограничения перемещения не реализованы.' },
  { id: 'crowbar', name: 'Лом', weight: 5, price: 200, description: 'Прочный металлический рычаг с загнутым концом. Им поддевают крышки, раздвигают плотно пригнанные детали и помогают себе при взломе преград.', limitation: 'Ситуативное преимущество требует ruling.' },
  { id: 'explorers-pack', name: 'Набор путешественника', weight: 55, price: 1_000, description: 'Готовый комплект для дороги: рюкзак, постель, посуда, трутница, факелы, провизия, бурдюк и верёвка. Припасы упакованы для похода и ночлега.', limitation: 'Содержимое набора не разворачивается в отдельные предметы автоматически.' },
  { id: 'grappling-hook', name: 'Крюк-кошка', weight: 4, price: 200, description: 'Металлический крюк с несколькими загнутыми зубцами. Его привязывают к верёвке, чтобы зацепиться за выступ или подходящую опору.', limitation: 'Бросок и закрепление требуют ruling.' },
  {
    id: 'healers-kit',
    name: 'Набор лекаря',
    weight: 3,
    price: 500,
    description: 'Набор перевязочных материалов для первой помощи. Одно из десяти применений стабилизирует живого героя с 0 хитов без проверки Мудрости (Медицина).',
    use: { kind: 'stabilize', consumes: 0, charges_per_use: 1, combat_action: 'action', range_feet: 5, target: 'party' },
    charges: { current: 10, max: 10 },
    stackable: false,
    mechanicsStatus: 'verified',
    limitation: 'Стабилизация, десять применений и расход действия исполняются Rules Engine; лечение хитов набор не выполняет.',
  },
  {
    id: 'holy-water',
    name: 'Святая вода',
    type: 'consumable',
    weight: 1,
    price: 2_500,
    description: 'Во время действия «Атака» одна атака заменяется метанием святой воды в видимую цель в пределах 20 футов. При провале спасброска Ловкости нежить или исчадие получает 2к8 урона излучением.',
    use: {
      kind: 'thrown_flask',
      damage: '2d8',
      damage_type: 'radiant',
      damage_creature_types: ['undead', 'fiend'],
      consumes: 1,
      combat_action: 'action',
      attack_replacement: true,
      save: { ability: 'dex', dc: { base: 8, ability: 'dex', proficiency: true } },
      range_feet: 20,
      target: 'creature',
      requires_line_of_sight: true,
      combat_only: true,
    },
    mechanicsStatus: 'verified',
    limitation: 'Замена одной атаки, серверный спасбросок Ловкости и 2к8 излучением по нежити и исчадиям исполняются Rules Engine; остальным существам вреда нет, что объявляется отдельным событием.',
    dndsuReferenceUrl: 'https://next.dnd.su/equipment/234-holy-water',
  },
  { id: 'hunting-trap', name: 'Охотничий капкан', weight: 25, price: 500, description: 'Тяжёлый пружинный капкан с зубчатыми дугами и крепёжной цепью. Наступившая на нажимную пластину добыча рискует оказаться зажатой в его челюстях.', limitation: 'Установка, спасбросок, урон и удержание не реализованы.' },
  { id: 'lantern-hooded', name: 'Закрытый фонарь', weight: 2, price: 500, description: 'Масляный фонарь с защитным корпусом и заслонкой. Заслонка позволяет приглушить свет, не гася пламя; для работы нужно топливо.', limitation: 'Топливо и световой радиус не связаны с картой.' },
  { id: 'manacles', name: 'Кандалы', weight: 6, price: 200, description: 'Пара металлических оков, соединённых короткой цепью. Предназначены для удержания пленника подходящего размера и закрываются замком.', limitation: 'Надевание, побег и прочность не реализованы.' },
  {
    id: 'oil-flask',
    name: 'Масло, фляга',
    type: 'consumable',
    weight: 1,
    price: 10,
    description: 'Во время действия «Атака» одна атака заменяется метанием масла в видимую цель в пределах 20 футов. При провале спасброска Ловкости цель облита, и следующий огненный урон по ней в течение минуты возрастает на 5. Вместо этого действием масло можно вылить на соседнюю клетку.',
    use: {
      kind: 'thrown_flask',
      consumes: 1,
      combat_action: 'action',
      attack_replacement: true,
      save: { ability: 'dex', dc: { base: 8, ability: 'dex', proficiency: true } },
      range_feet: 20,
      target: 'creature',
      requires_line_of_sight: true,
      combat_only: true,
      on_failed_save_condition: { id: 'oiled', duration: 'rounds:10', fire_damage_bonus: 5 },
      spill_mode: {
        range_feet: 5,
        zone: {
          id: 'oil-slick',
          flammable: true,
          burning_damage_amount: 5,
          burning_damage_type: 'fire',
          burning_rounds: 2,
          rounds: 10,
        },
      },
    },
    mechanicsStatus: 'verified',
    limitation: 'Замена одной атаки, спасбросок Ловкости, одноразовая добавка 5 огнём и официальное выливание на клетку 5 × 5 футов с горением два раунда исполняются Rules Engine. Шесть часов топлива для ламп и фонарей пока не моделируются.',
    dndsuReferenceUrl: 'https://next.dnd.su/equipment/249-oil',
  },
  {
    id: 'poison-basic',
    name: 'Простой яд',
    type: 'consumable',
    weight: 0,
    price: 10_000,
    description: 'Доза яда. Бонусным действием ею покрывают одно оружие: в течение минуты первый рубящий или колющий урон этим оружием добавляет 1к4 урона ядом.',
    use: {
      kind: 'coat_weapon',
      consumes: 1,
      combat_action: 'bonus_action',
      range_feet: 5,
      target: 'self',
      rider_damage: '1d4',
      rider_damage_type: 'poison',
      duration: 'rounds:10',
    },
    mechanicsStatus: 'verified',
    limitation: 'Нанесение на оружие бонусным действием, минута действия и добавка 1к4 ядом к первому подходящему попаданию исполняются Rules Engine; иммунитет цели к яду обнуляет добавку общим счётчиком урона. Покрытие до трёх отдельных боеприпасов пока не моделируется.',
    dndsuReferenceUrl: 'https://next.dnd.su/equipment/253-basic-poison',
  },
  {
    id: 'potion-of-healing',
    name: 'Зелье лечения',
    type: 'consumable',
    weight: 0.5,
    price: 5_000,
    description: 'Красное целебное зелье в небольшом флаконе. При употреблении восстанавливает 2к4 + 2 хита, не превышая максимум хитов цели; после этого зелье израсходовано.',
    use: { kind: 'healing', expression: '2d4+2', consumes: 1, combat_action: 'bonus_action', range_feet: 5, target: 'party' },
    mechanicsStatus: 'verified',
    limitation: 'Лечение 2к4 + 2, расход бонусного действия и одной порции исполняются Rules Engine.',
    mechanicsSourcePage: 99,
  },
  { id: 'rations-one-day', name: 'Сухой паёк, 1 день', type: 'consumable', weight: 2, price: 50, description: 'Дневной запас дорожной пищи длительного хранения. Сушёное мясо, сухари и другие припасы можно съесть без приготовления.', use: { kind: 'ration', consumes: 1, combat_action: null, range_feet: 0, target: 'self' }, limitation: 'Расход исполним, но голод и истощение от недоедания не моделируются.' },
  { id: 'rope-hempen-50-feet', name: 'Пеньковая верёвка, 50 футов', weight: 5, price: 100, description: 'Бухта прочной пеньковой верёвки длиной 50 футов. Пригодится для креплений, подъёма грузов и страховки при наличии надёжной опоры.', limitation: 'Связывание, прочность и лазание требуют ruling.' },
  { id: 'torch', name: 'Факел', weight: 1, price: 1, description: 'Деревянная рукоять с горючей обмоткой на конце. Зажжённый факел даёт обычный огонь и позволяет освещать путь в темноте.', limitation: 'Время горения, свет и импровизированная атака не автоматизированы.' },
  { id: 'waterskin', name: 'Бурдюк', weight: 5, price: 20, description: 'Мягкая дорожная ёмкость с закрывающимся горлышком. Позволяет нести воду в пути; указанный вес относится к наполненному бурдюку.', limitation: 'Вода, вместимость и обезвоживание не моделируются.' },
]

// Таблица снаряжения 2014 и правила материальных компонентов. Это обычные
// покупаемые предметы; существующим инвентарям они не добавляются.
const SPELLCASTING_COMPONENTS = [
  {
    id: 'component-pouch',
    name: 'Мешочек с компонентами',
    description: 'Небольшой мешочек с обычными материальными компонентами для заклинаний без указанной цены или расходования.',
    price: 2_500,
    weight: 2,
    componentPouch: true,
  },
  {
    id: 'arcane-focus-crystal',
    name: 'Кристалл арканного фокуса',
    description: 'Кристалл, используемый как арканный фокус заклинателя.',
    price: 1_000,
    weight: 1,
    spellcastingFocus: ['sorcerer', 'warlock', 'wizard'],
    equipSlot: 'main_hand',
    focusMode: 'held',
  },
  {
    id: 'arcane-focus-orb',
    name: 'Сфера арканного фокуса',
    description: 'Сфера, используемая как арканный фокус заклинателя.',
    price: 2_000,
    weight: 3,
    spellcastingFocus: ['sorcerer', 'warlock', 'wizard'],
    equipSlot: 'main_hand',
    focusMode: 'held',
  },
  {
    id: 'arcane-focus-rod',
    name: 'Жезл арканного фокуса',
    description: 'Жезл, используемый как арканный фокус заклинателя.',
    price: 1_000,
    weight: 2,
    spellcastingFocus: ['sorcerer', 'warlock', 'wizard'],
    equipSlot: 'main_hand',
    focusMode: 'held',
  },
  {
    id: 'arcane-focus-staff',
    name: 'Посох арканного фокуса',
    description: 'Посох, используемый как арканный фокус заклинателя.',
    price: 500,
    weight: 4,
    spellcastingFocus: ['sorcerer', 'warlock', 'wizard'],
    equipSlot: 'main_hand',
    focusMode: 'held',
  },
  {
    id: 'arcane-focus-wand',
    name: 'Волшебная палочка арканного фокуса',
    description: 'Волшебная палочка, используемая как арканный фокус заклинателя.',
    price: 1_000,
    weight: 1,
    spellcastingFocus: ['sorcerer', 'warlock', 'wizard'],
    equipSlot: 'main_hand',
    focusMode: 'held',
  },
  {
    id: 'druidic-focus-mistletoe',
    name: 'Веточка омелы друидического фокуса',
    description: 'Веточка омелы, используемая друидом как друидический фокус.',
    price: 100,
    weight: 0,
    spellcastingFocus: ['druid'],
    equipSlot: 'main_hand',
    focusMode: 'held',
  },
  {
    id: 'druidic-focus-totem',
    name: 'Тотем друидического фокуса',
    description: 'Тотем, используемый друидом как друидический фокус.',
    price: 100,
    weight: 0,
    spellcastingFocus: ['druid'],
    equipSlot: 'main_hand',
    focusMode: 'held',
  },
  {
    id: 'druidic-focus-wooden-staff',
    name: 'Деревянный посох друидического фокуса',
    description: 'Деревянный посох, используемый друидом как друидический фокус.',
    price: 500,
    weight: 4,
    spellcastingFocus: ['druid'],
    equipSlot: 'main_hand',
    focusMode: 'held',
  },
  {
    id: 'druidic-focus-yew-wand',
    name: 'Тисовая палочка друидического фокуса',
    description: 'Тисовая палочка, используемая друидом как друидический фокус.',
    price: 1_000,
    weight: 1,
    spellcastingFocus: ['druid'],
    equipSlot: 'main_hand',
    focusMode: 'held',
  },
  {
    id: 'holy-symbol-amulet',
    name: 'Священный символ',
    description: 'Амулет с изображением символа божества, используемый как святой символ.',
    price: 500,
    weight: 1,
    spellcastingFocus: ['cleric', 'paladin'],
    equipSlot: 'focus',
    focusMode: 'worn',
  },
  {
    id: 'holy-symbol-emblem',
    name: 'Эмблема святого символа',
    description: 'Эмблема святого символа, которую можно носить или держать как фокус.',
    price: 500,
    weight: 0,
    spellcastingFocus: ['cleric', 'paladin'],
    equipSlot: 'off_hand',
    focusMode: 'held',
  },
  {
    id: 'holy-symbol-reliquary',
    name: 'Реликварий святого символа',
    description: 'Реликварий с останками или святыней, используемый как святой символ.',
    price: 500,
    weight: 2,
    spellcastingFocus: ['cleric', 'paladin'],
    equipSlot: 'main_hand',
    focusMode: 'held',
  },
  {
    id: 'diamond-50gp',
    name: 'Алмаз стоимостью 50 зм',
    description: 'Настоящий алмаз стоимостью не менее 50 зм. Монеты, фокус или другой камень не заменяют этот материальный компонент.',
    price: 5_000,
    weight: 0,
    materialComponent: { kind: 'diamond', value_cp: 5_000 },
  },
  {
    id: 'bagpipes',
    name: 'Волынка',
    description: 'Духовой музыкальный инструмент с мехом и несколькими трубками. Бард может держать волынку как фокус при накладывании заклинания.',
    itemType: 'tool',
    price: 3_000,
    weight: 6,
    spellcastingFocus: ['bard'],
    equipSlot: 'main_hand',
    focusMode: 'held',
  },
  {
    id: 'drum',
    name: 'Барабан',
    description: 'Переносной барабан с натянутой мембраной для ритма и сигналов. Бард может держать его как фокус при накладывании заклинания.',
    itemType: 'tool',
    price: 600,
    weight: 3,
    spellcastingFocus: ['bard'],
    equipSlot: 'main_hand',
    focusMode: 'held',
  },
  {
    id: 'dulcimer',
    name: 'Цимбалы',
    description: 'Струнный музыкальный инструмент, по струнам которого ударяют палочками. Бард может держать цимбалы как фокус при накладывании заклинания.',
    itemType: 'tool',
    price: 2_500,
    weight: 10,
    spellcastingFocus: ['bard'],
    equipSlot: 'main_hand',
    focusMode: 'held',
  },
  {
    id: 'flute',
    name: 'Флейта',
    description: 'Небольшой духовой музыкальный инструмент с отверстиями для пальцев. Бард может держать флейту как фокус при накладывании заклинания.',
    itemType: 'tool',
    price: 200,
    weight: 1,
    spellcastingFocus: ['bard'],
    equipSlot: 'main_hand',
    focusMode: 'held',
  },
  {
    id: 'lute',
    name: 'Лютня',
    description: 'Струнный музыкальный инструмент с округлым корпусом и коротким грифом. Бард может держать лютню как фокус при накладывании заклинания.',
    itemType: 'tool',
    price: 3_500,
    weight: 2,
    spellcastingFocus: ['bard'],
    equipSlot: 'main_hand',
    focusMode: 'held',
  },
  {
    id: 'lyre',
    name: 'Лира',
    description: 'Струнный музыкальный инструмент с открытой рамой и рядом струн. Бард может держать лиру как фокус при накладывании заклинания.',
    itemType: 'tool',
    price: 3_000,
    weight: 2,
    spellcastingFocus: ['bard'],
    equipSlot: 'main_hand',
    focusMode: 'held',
  },
  {
    id: 'horn',
    name: 'Рожок',
    description: 'Изогнутый духовой музыкальный инструмент для мелодий и дальних сигналов. Бард может держать рожок как фокус при накладывании заклинания.',
    itemType: 'tool',
    price: 300,
    weight: 2,
    spellcastingFocus: ['bard'],
    equipSlot: 'main_hand',
    focusMode: 'held',
  },
  {
    id: 'pan-flute',
    name: 'Свирель',
    description: 'Духовой музыкальный инструмент из ряда трубок разной длины. Бард может держать свирель как фокус при накладывании заклинания.',
    itemType: 'tool',
    price: 1_200,
    weight: 2,
    spellcastingFocus: ['bard'],
    equipSlot: 'main_hand',
    focusMode: 'held',
  },
  {
    id: 'shawm',
    name: 'Шалмей',
    description: 'Громкий духовой музыкальный инструмент с двойной тростью и раструбом. Бард может держать шалмей как фокус при накладывании заклинания.',
    itemType: 'tool',
    price: 200,
    weight: 1,
    spellcastingFocus: ['bard'],
    equipSlot: 'main_hand',
    focusMode: 'held',
  },
  {
    id: 'viol',
    name: 'Виола',
    description: 'Смычковый струнный музыкальный инструмент с мягким низким тембром. Бард может держать виолу как фокус при накладывании заклинания.',
    itemType: 'tool',
    price: 3_000,
    weight: 1,
    spellcastingFocus: ['bard'],
    equipSlot: 'main_hand',
    focusMode: 'held',
  },
].map(spellcastingComponentEntry)

// Материалы с указанной стоимостью берутся с карточек dnd.su. Они не
// экипируются и не заменяются деньгами; `spell_ids` связывает вещь с теми
// заклинаниями, которым её может предъявить общий matcher компонентов.
const SPELL_MATERIAL_COMPONENTS = [
  {
    id: 'summon-beast-200gp', spellIds: ['summon-beast'], kind: 'summon-beast-200gp', costCp: 20_000,
    name: 'Позолоченный жёлудь',
    description: 'перо, пучок меха и рыбий хвост внутри позолоченного жёлудя стоимостью не менее 200 зм',
    sourceUrl: 'https://www.dnd.su/spells/3063-summon-beast/',
  },
  {
    id: 'summon-undead-300gp', spellIds: ['summon-undead'], kind: 'summon-undead-300gp', costCp: 30_000,
    name: 'Позолоченный череп',
    description: 'Позолоченный череп стоимостью не менее 300 зм — материальный компонент заклинания «Призыв духа нежити».',
    sourceUrl: 'https://www.dnd.su/spells/3067-summon-undead/',
  },
  {
    id: 'summon-shadowspawn-300gp', spellIds: ['summon-shadowspawn'], kind: 'summon-shadowspawn-300gp', costCp: 30_000,
    name: 'Камень со слезами',
    description: 'слезы внутри драгоценного камня стоимостью не менее 300 зм',
    sourceUrl: 'https://www.dnd.su/spells/3069-summon-shadowspawn/',
  },
  {
    id: 'summon-fey-300gp', spellIds: ['summon-fey'], kind: 'summon-fey-300gp', costCp: 30_000,
    name: 'Позолоченный цветок',
    description: 'Позолоченный цветок стоимостью не менее 300 зм — материальный компонент заклинания «Призыв духа феи».',
    sourceUrl: 'https://www.dnd.su/spells/3070-summon-fey/',
  },
  {
    id: 'shadow-of-moil-150gp', spellIds: ['shadow-of-moil'], kind: 'shadow-of-moil-150gp', costCp: 15_000,
    name: 'Камень с глазом нежити',
    description: 'глазное яблоко Нежити, заключенное в драгоценный камень стоимостью не менее 150 зм',
    sourceUrl: 'https://www.dnd.su/spells/478-shadow-of-moil/',
  },
  {
    id: 'summon-aberration-400gp', spellIds: ['summon-aberration'], kind: 'summon-aberration-400gp', costCp: 40_000,
    name: 'Сосуд с глазом и щупальцем',
    description: 'заспиртованные щупальце и глазное яблоко в сосуде с платиновой инкрустацией стоимостью не менее 400 зм',
    sourceUrl: 'https://www.dnd.su/spells/3062-summon-aberration/',
  },
  {
    id: 'summon-construct-400gp', spellIds: ['summon-construct'], kind: 'summon-construct-400gp', costCp: 40_000,
    name: 'Каменно-металлическая шкатулка',
    description: 'затейливая шкатулка с замком, сделанная из камня и металла, стоимостью не менее 400 зм',
    sourceUrl: 'https://www.dnd.su/spells/3065-summon-construct/',
  },
  {
    id: 'summon-elemental-400gp', spellIds: ['summon-elemental'], kind: 'summon-elemental-400gp', costCp: 40_000,
    name: 'Флакон четырёх стихий',
    description: 'воздух, галька, пепел и вода во флаконе с золотой инкрустацией стоимостью не менее 400 зм',
    sourceUrl: 'https://www.dnd.su/spells/3068-summon-elemental/',
  },
  {
    id: 'summon-draconic-spirit-500gp', spellIds: ['summon-draconic-spirit'], kind: 'summon-draconic-spirit-500gp', costCp: 50_000,
    name: 'Драконья гравировка',
    description: 'предмет с выгравированным на нём изображением дракона стоимостью не менее 500 зм',
    sourceUrl: 'https://www.dnd.su/spells/3819-summon-draconic-spirit/',
  },
  {
    id: 'summon-celestial-500gp', spellIds: ['summon-celestial'], kind: 'summon-celestial-500gp', costCp: 50_000,
    name: 'Золотой реликварий',
    description: 'Золотой реликварий стоимостью не менее 500 зм — материальный компонент заклинания «Призыв небожителя».',
    sourceUrl: 'https://www.dnd.su/spells/3066-summon-celestial/',
  },
  {
    id: 'dawn-100gp', spellIds: ['dawn'], kind: 'dawn-100gp', costCp: 10_000,
    name: 'Кулон солнечных лучей',
    description: 'Кулон солнечных лучей стоимостью не менее 100 зм — материальный компонент заклинания «Рассвет».',
    sourceUrl: 'https://www.dnd.su/spells/489-dawn/',
  },
  {
    id: 'circle-of-death-500gp', spellIds: ['circle-of-death'], kind: 'circle-of-death-500gp', costCp: 50_000,
    name: 'Порошок чёрной жемчужины',
    description: 'порошок растолчённой чёрной жемчужины, стоящей как минимум 500 зм',
    sourceUrl: 'https://www.dnd.su/spells/136-circle-of-death/',
  },
  {
    id: 'summon-fiend-600gp', spellIds: ['summon-fiend'], kind: 'summon-fiend-600gp', costCp: 60_000,
    name: 'Рубиновый флакон с кровью',
    description: 'кровь Гуманоида внутри рубинового флакона стоимостью не менее 600 зм',
    sourceUrl: 'https://www.dnd.su/spells/3064-summon-fiend/',
  },
  {
    id: 'diamond-dust-100gp', spellIds: ['greater-restoration', 'stoneskin'], kind: 'diamond-dust', costCp: 10_000,
    name: 'Бриллиантовая пыль',
    description: 'бриллиантовая пыль, стоящая как минимум 100 зм, расходуемая заклинанием',
    sourceUrl: 'https://www.dnd.su/spells/39-greater-restoration/',
    sourceUrls: ['https://www.dnd.su/spells/39-greater-restoration/', 'https://www.dnd.su/spells/129-stoneskin/'],
    stackable: true,
  },
  // Р13: компонент «Опознания» в D&D 2014. Заклинание её не расходует; перо
  // совы цены не имеет и входит в ту же запись. Поведение — в Rust
  // (`sk-items` `item_catalog/tables.rs`), здесь запись для клиента и
  // инструментов контента.
  {
    id: 'pearl-100gp', spellIds: ['identify'], kind: 'pearl', costCp: 10_000,
    name: 'Жемчужина',
    description: 'Жемчужина стоимостью не менее 100 зм с пером совы — материальный компонент заклинания «Опознание»; заклинание её не расходует.',
    sourceUrl: 'https://www.dnd.su/spells/210-identify/',
  },
].map(spellMaterialEntry)

const MAGIC_ITEMS = [
  {
    catalog_id: 'srd_5_2_1:longsword-plus-1',
    ...ITEM_CATALOG_SOURCE,
    display_name: 'Длинный меч +1',
    name: 'Длинный меч +1',
    // Единственная магическая запись, у которой не было видимой редкости:
    // остальные девять её несут, а игрок обязан отличать находку от обычного
    // меча до того, как разберётся в бонусах.
    rarity: 'необычный',
    manifest_section: 'magic-item',
    description: 'Магически усиленный длинный меч. Атаки этим оружием получают +1 к броску атаки и +1 к броску урона.',
    category: 'weapon',
    type: 'weapon',
    price_cp: 41_500,
    base_price_cp: 41_500,
    weight: 3,
    lifecycle: { equippable: true, equip_slot: 'main_hand', transferable: true, stackable: false },
    equip: { slot: 'main_hand' },
    combat: weaponCombat({ group: 'martial-melee', damage: '1d8', damageType: 'slashing', properties: ['versatile-1d10'], attackBonus: 1, damageBonus: 1 }),
    use: null,
    attunement: { required: false },
    charges: null,
    recharge: null,
    crafting: { implemented: false, hooks: [] },
    weapon: {
      group: 'martial-melee',
      damage: '1d8',
      damage_type: 'slashing',
      properties: ['versatile-1d10'],
      mastery: 'sap',
      normal_range_feet: 5,
      long_range_feet: null,
    },
    magic_item: {
      category: 'weapon',
      rarity: 'uncommon',
      bonus: 1,
      base_item_catalog_id: 'srd_5_2_1:longsword',
      value_formula: '400 gp (Uncommon magic item) + 15 gp (Longsword)',
    },
    mechanics_status: 'partial',
    limitation: 'Бонус +1 к атаке и урону исполняется сервером; versatile, mastery Sap и полная смена хвата ещё не автоматизированы.',
    availability: availability('srd_5_2_1:longsword-plus-1'),
    source_page: 253,
    source_pages: [91, 206, 253],
    mechanics_source_page: 253,
    provenance: provenance(253, { sourcePages: [91, 206, 253], mechanicsSourcePage: 253 }),
  },
  {
    catalog_id: 'srd_5_2_1:ring-of-protection',
    ...ITEM_CATALOG_SOURCE,
    display_name: 'Кольцо защиты',
    name: 'Кольцо защиты',
    manifest_section: 'magic-item',
    description: 'Пока вы носите это кольцо и настроены на него, вы получаете +1 к КД и всем спасброскам.',
    category: 'ring',
    type: 'other',
    rarity: 'редкий',
    price_cp: 400_000,
    base_price_cp: 400_000,
    weight: 0,
    lifecycle: { equippable: true, equip_slot: 'ring-protection', transferable: true, stackable: false },
    equip: { slot: 'ring-protection' },
    use: null,
    attunement: { required: true },
    charges: null,
    recharge: null,
    crafting: { implemented: false, hooks: [] },
    passive_effects: [{
      schema_version: 1,
      effect_id: 'srd_5_2_1:ring-of-protection:protection',
      group: 'srd_5_2_1:ring-of-protection',
      requires_equipped: true,
      requires_attunement: true,
      armor_class_bonus: 1,
      saving_throw_bonus: 1,
    }],
    magic_item: {
      category: 'ring',
      rarity: 'rare',
      bonus: 1,
      value_formula: '4,000 gp (Rare magic item)',
    },
    mechanics_status: 'partial',
    limitation: 'Числовые бонусы +1 к КД и спасброскам исполняются сервером. Общая настройка упрощена: отдельный Short Rest для неё пока не моделируется.',
    availability: availability('srd_5_2_1:ring-of-protection'),
    source_page: 237,
    source_pages: [101, 205, 237],
    mechanics_source_page: 237,
    provenance: provenance(237, { sourcePages: [101, 205, 237], mechanicsSourcePage: 237 }),
  },
  {
    catalog_id: 'srd_5_2_1:wand-of-magic-missiles',
    ...ITEM_CATALOG_SOURCE,
    display_name: 'Жезл волшебных стрел',
    name: 'Жезл волшебных стрел',
    manifest_section: 'magic-item',
    description: 'Пока вы держите этот жезл, вы можете потратить от 1 до 3 зарядов, чтобы наложить Волшебную стрелу: один заряд создаёт версию 1-го круга, каждый дополнительный повышает круг на 1.',
    category: 'wand',
    type: 'other',
    rarity: 'необычный',
    price_cp: 40_000,
    base_price_cp: 40_000,
    weight: 0,
    lifecycle: { equippable: true, equip_slot: 'main_hand', transferable: true, stackable: false },
    equip: { slot: 'main_hand' },
    use: {
      kind: 'cast_spell',
      spell_id: 'magic-missile',
      min_charges_to_spend: 1,
      max_charges_to_spend: 3,
      default_charges_to_spend: 1,
      combat_action: 'action',
      combat_only: true,
      requires_equipped: true,
      requires_line_of_sight: true,
      range_feet: 120,
      target: 'enemy',
    },
    attunement: { required: false },
    charges: { current: 7, max: 7 },
    recharge: { schema_version: ITEM_RECHARGE_SCHEMA_VERSION, trigger: 'dawn', formula: '1d6+1' },
    crafting: { implemented: false, hooks: [] },
    magic_item: {
      category: 'wand',
      rarity: 'uncommon',
      value_formula: '400 gp (Uncommon magic item)',
    },
    mechanics_status: 'partial',
    limitation: 'Сервер исполняет Волшебную стрелу по одной вражеской цели, используя один бросок 1к4 + 1 для всех дротиков, заряды, разрушение и рассветную перезарядку. Counterspell для заклинания без компонентов из предмета не открывается; автоматический Shield NPC и доставание жезла в бою пока не моделируются.',
    availability: availability('srd_5_2_1:wand-of-magic-missiles'),
    source_page: 250,
    source_pages: [145, 205, 250],
    mechanics_source_page: 250,
    provenance: provenance(250, { sourcePages: [145, 205, 250], mechanicsSourcePage: 250 }),
  },
  {
    catalog_id: 'srd_5_2_1:cloak-of-protection',
    ...ITEM_CATALOG_SOURCE,
    display_name: 'Плащ защиты',
    name: 'Плащ защиты',
    manifest_section: 'magic-item',
    description: 'Пока вы носите этот плащ и настроены на него, вы получаете +1 к КД и всем спасброскам.',
    category: 'cloak',
    type: 'other',
    rarity: 'необычный',
    price_cp: 40_000,
    base_price_cp: 40_000,
    weight: 0,
    lifecycle: { equippable: true, equip_slot: 'cloak', transferable: true, stackable: false },
    equip: { slot: 'cloak' },
    use: null,
    activation: null,
    attunement: { required: true },
    charges: null,
    recharge: null,
    crafting: { implemented: false, hooks: [] },
    passive_effects: [{
      schema_version: 1,
      effect_id: 'srd_5_2_1:cloak-of-protection:protection',
      group: 'srd_5_2_1:cloak-of-protection',
      requires_equipped: true,
      requires_attunement: true,
      armor_class_bonus: 1,
      saving_throw_bonus: 1,
    }],
    magic_item: { category: 'wondrous-item', rarity: 'uncommon', bonus: 1, value_formula: '400 gp (Uncommon magic item)' },
    mechanics_status: 'partial',
    limitation: 'Бонусы +1 к КД и спасброскам исполняются сервером и складываются с Кольцом защиты как разные источники. Настройка пока не требует отдельного Short Rest.',
    availability: availability('srd_5_2_1:cloak-of-protection'),
    source_page: 223,
    source_pages: [206, 223],
    mechanics_source_page: 223,
    provenance: provenance(223, { sourcePages: [206, 223], mechanicsSourcePage: 223 }),
  },
  {
    catalog_id: 'srd_5_2_1:brooch-of-shielding',
    ...ITEM_CATALOG_SOURCE,
    display_name: 'Брошь защиты',
    name: 'Брошь защиты',
    manifest_section: 'magic-item',
    description: 'Пока вы носите эту брошь и настроены на неё, вы получаете сопротивление урону силовым полем и иммунитет к заклинанию «Волшебная стрела».',
    category: 'brooch',
    type: 'other',
    rarity: 'необычный',
    price_cp: 40_000,
    base_price_cp: 40_000,
    weight: 0,
    lifecycle: { equippable: true, equip_slot: 'brooch', transferable: true, stackable: false },
    equip: { slot: 'brooch' },
    use: null,
    activation: null,
    attunement: { required: true },
    charges: null,
    recharge: null,
    crafting: { implemented: false, hooks: [] },
    passive_effects: [{
      schema_version: 1,
      effect_id: 'srd_5_2_1:brooch-of-shielding:shielding',
      group: 'srd_5_2_1:brooch-of-shielding',
      requires_equipped: true,
      requires_attunement: true,
      damage_resistances: ['force'],
      spell_immunities: ['magic-missile'],
    }],
    magic_item: { category: 'wondrous-item', rarity: 'uncommon', value_formula: '400 gp (Uncommon magic item)' },
    mechanics_status: 'partial',
    limitation: 'Сопротивление силовому урону и иммунитет к каноническому spell_id magic-missile исполняются общим серверным контуром. Настройка пока не требует отдельного Short Rest.',
    availability: availability('srd_5_2_1:brooch-of-shielding'),
    source_page: 216,
    source_pages: [206, 216],
    mechanics_source_page: 216,
    provenance: provenance(216, { sourcePages: [206, 216], mechanicsSourcePage: 216 }),
  },
  // Настройка здесь не потеряна: в редакции 2024 (SRD 5.2.1) Ring of Resistance
  // её больше не требует — это отличие от 2014, где строка была
  // «Ring, rare (requires attunement)». Все справочники по старой редакции
  // говорят обратное, поэтому не «чините» это обратно без сверки со стр. 237.
  {
    catalog_id: 'srd_5_2_1:ring-of-fire-resistance',
    ...ITEM_CATALOG_SOURCE,
    display_name: 'Кольцо сопротивления (огонь)',
    name: 'Кольцо сопротивления (огонь)',
    manifest_section: 'magic-item',
    description: 'Пока вы носите это гранатовое кольцо, вы получаете сопротивление урону огнём.',
    category: 'ring',
    type: 'other',
    rarity: 'редкий',
    price_cp: 400_000,
    base_price_cp: 400_000,
    weight: 0,
    lifecycle: { equippable: true, equip_slot: 'ring-fire-resistance', transferable: true, stackable: false },
    equip: { slot: 'ring-fire-resistance' },
    use: null,
    activation: null,
    attunement: { required: false },
    charges: null,
    recharge: null,
    crafting: { implemented: false, hooks: [] },
    passive_effects: [{
      schema_version: 1,
      effect_id: 'srd_5_2_1:ring-of-fire-resistance:resistance',
      group: 'srd_5_2_1:ring-of-fire-resistance',
      requires_equipped: true,
      requires_attunement: false,
      damage_resistances: ['fire'],
    }],
    magic_item: { category: 'ring', rarity: 'rare', variant: 'fire', value_formula: '4,000 gp (Rare magic item)' },
    mechanics_status: 'partial',
    limitation: 'Сопротивление огненному урону исполняется общим серверным damage pipeline только для надетого кольца. Прочие девять вариантов Кольца сопротивления пока не представлены отдельными catalog-записями.',
    availability: availability('srd_5_2_1:ring-of-fire-resistance'),
    source_page: 237,
    source_pages: [101, 205, 237],
    mechanics_source_page: 237,
    provenance: provenance(237, { sourcePages: [101, 205, 237], mechanicsSourcePage: 237 }),
  },
  {
    catalog_id: 'srd_5_2_1:adamantine-chain-mail',
    ...ITEM_CATALOG_SOURCE,
    display_name: 'Адамантиновая кольчуга',
    name: 'Адамантиновая кольчуга',
    manifest_section: 'magic-item',
    description: 'Кольчуга из адамантина: пока доспех надет, критическое попадание по владельцу становится обычным попаданием.',
    category: 'armor',
    type: 'armor',
    rarity: 'необычный',
    price_cp: 47_500,
    base_price_cp: 47_500,
    weight: 55,
    lifecycle: { equippable: true, equip_slot: 'body', transferable: true, stackable: false },
    equip: { slot: 'body', armor: { kind: 'armor', armorClassBase: 16, dexterityCap: 0, speedPenalty: 0, strengthRequirement: 13, stealthDisadvantage: true } },
    combat: null,
    use: null,
    activation: null,
    attunement: { required: false },
    charges: null,
    recharge: null,
    crafting: { implemented: false, hooks: [] },
    armor: { category: 'heavy', armor_class_base: 16, dexterity_cap: 0, armor_class_bonus: null, strength: 13, stealth_disadvantage: true },
    passive_effects: [{
      schema_version: 1,
      effect_id: 'srd_5_2_1:adamantine-chain-mail:critical-protection',
      group: 'srd_5_2_1:adamantine-chain-mail',
      requires_equipped: true,
      requires_attunement: false,
      prevents_critical_hits: true,
    }],
    magic_item: { category: 'armor', rarity: 'uncommon', base_item_catalog_id: 'srd_5_2_1:chain-mail', value_formula: '400 gp (Uncommon magic item) + 75 gp (Chain Mail)' },
    mechanics_status: 'partial',
    limitation: 'Надетая кольчуга задаёт КД 16, отменяет удвоение всех костей критического попадания, учитывает требование Силы и помеху Скрытности. Training и время надевания ещё не автоматизированы.',
    availability: availability('srd_5_2_1:adamantine-chain-mail'),
    source_page: 209,
    source_pages: [92, 206, 209],
    mechanics_source_page: 209,
    provenance: provenance(209, { sourcePages: [92, 206, 209], mechanicsSourcePage: 209 }),
  },
  {
    catalog_id: 'srd_5_2_1:weapon-of-warning-longsword',
    ...ITEM_CATALOG_SOURCE,
    display_name: 'Длинный меч предупреждения',
    name: 'Длинный меч предупреждения',
    manifest_section: 'magic-item',
    description: 'Пока меч находится в вашем инвентаре и вы настроены на него, вы совершаете броски инициативы с преимуществом.',
    category: 'weapon',
    type: 'weapon',
    rarity: 'необычный',
    price_cp: 41_500,
    base_price_cp: 41_500,
    weight: 3,
    lifecycle: { equippable: true, equip_slot: 'main_hand', transferable: true, stackable: false },
    equip: { slot: 'main_hand' },
    combat: weaponCombat({ group: 'martial-melee', damage: '1d8', damageType: 'slashing', properties: ['versatile-1d10'] }),
    use: null,
    activation: null,
    attunement: { required: true },
    charges: null,
    recharge: null,
    crafting: { implemented: false, hooks: [] },
    weapon: { group: 'martial-melee', damage: '1d8', damage_type: 'slashing', properties: ['versatile-1d10'], mastery: 'sap', normal_range_feet: 5, long_range_feet: null },
    passive_effects: [{
      schema_version: 1,
      effect_id: 'srd_5_2_1:weapon-of-warning-longsword:warning',
      group: 'srd_5_2_1:weapon-of-warning-longsword',
      requires_equipped: false,
      requires_attunement: true,
      initiative_advantage: true,
    }],
    magic_item: { category: 'weapon', rarity: 'uncommon', base_item_catalog_id: 'srd_5_2_1:longsword', value_formula: '400 gp (Uncommon magic item) + 15 gp (Longsword)' },
    mechanics_status: 'partial',
    limitation: 'Сервер бросает инициативу с преимуществом и сохраняет обе кости, пока настроенный меч находится в собственном инвентаре («под рукой» в текущей модели). Полная механика surprise версии 2014 не заявляется.',
    availability: availability('srd_5_2_1:weapon-of-warning-longsword'),
    source_page: 253,
    source_pages: [91, 206, 253],
    mechanics_source_page: 253,
    provenance: provenance(253, { sourcePages: [91, 206, 253], mechanicsSourcePage: 253 }),
  },
  {
    catalog_id: 'srd_5_2_1:vicious-longsword',
    ...ITEM_CATALOG_SOURCE,
    display_name: 'Жестокий длинный меч',
    name: 'Жестокий длинный меч',
    manifest_section: 'magic-item',
    description: 'Каждое попадание этим мечом наносит дополнительно 2к6 рубящего урона; при критическом попадании дополнительные кости удваиваются до 4к6.',
    category: 'weapon',
    type: 'weapon',
    rarity: 'редкий',
    price_cp: 401_500,
    base_price_cp: 401_500,
    weight: 3,
    lifecycle: { equippable: true, equip_slot: 'main_hand', transferable: true, stackable: false },
    equip: { slot: 'main_hand' },
    combat: weaponCombat({ group: 'martial-melee', damage: '1d8', damageType: 'slashing', properties: ['versatile-1d10'] }),
    use: null,
    activation: null,
    attunement: { required: false },
    charges: null,
    recharge: null,
    crafting: { implemented: false, hooks: [] },
    weapon: { group: 'martial-melee', damage: '1d8', damage_type: 'slashing', properties: ['versatile-1d10'], mastery: 'sap', normal_range_feet: 5, long_range_feet: null },
    passive_effects: [{
      schema_version: 1,
      effect_id: 'srd_5_2_1:vicious-longsword:vicious-damage',
      group: 'srd_5_2_1:vicious-longsword',
      requires_equipped: true,
      requires_attunement: false,
      weapon_damage_rider: { expression: '2d6', damage_type: 'slashing', critical_doubles: true },
    }],
    magic_item: { category: 'weapon', rarity: 'rare', base_item_catalog_id: 'srd_5_2_1:longsword', value_formula: '4,000 gp (Rare magic item) + 15 gp (Longsword)' },
    mechanics_status: 'partial',
    limitation: 'Дополнительные 2к6 рубящего урона на каждом попадании и 4к6 при критическом попадании исполняются отдельным серверным damage rider. Versatile и mastery Sap ещё не автоматизированы.',
    availability: availability('srd_5_2_1:vicious-longsword'),
    source_page: 250,
    source_pages: [91, 206, 250],
    mechanics_source_page: 250,
    provenance: provenance(250, { sourcePages: [91, 206, 250], mechanicsSourcePage: 250 }),
  },
  {
    catalog_id: 'srd_5_2_1:flame-tongue-longsword',
    ...ITEM_CATALOG_SOURCE,
    display_name: 'Огненный длинный меч',
    name: 'Огненный длинный меч',
    manifest_section: 'magic-item',
    description: 'Настроенный владелец может бонусным действием зажечь или погасить клинок. Пока пламя горит, попадание наносит дополнительно 2к6 урона огнём, или 4к6 при критическом попадании.',
    category: 'weapon',
    type: 'weapon',
    rarity: 'редкий',
    price_cp: 401_500,
    base_price_cp: 401_500,
    weight: 3,
    lifecycle: { equippable: true, equip_slot: 'main_hand', transferable: true, stackable: false },
    equip: { slot: 'main_hand' },
    combat: weaponCombat({ group: 'martial-melee', damage: '1d8', damageType: 'slashing', properties: ['versatile-1d10'] }),
    use: null,
    activation: {
      schema_version: 1,
      activation_id: 'srd_5_2_1:flame-tongue-longsword:flame',
      combat_action: 'bonus_action',
      requires_equipped: true,
      requires_attunement: true,
    },
    attunement: { required: true },
    charges: null,
    recharge: null,
    crafting: { implemented: false, hooks: [] },
    weapon: { group: 'martial-melee', damage: '1d8', damage_type: 'slashing', properties: ['versatile-1d10'], mastery: 'sap', normal_range_feet: 5, long_range_feet: null },
    passive_effects: [{
      schema_version: 1,
      effect_id: 'srd_5_2_1:flame-tongue-longsword:flame-damage',
      group: 'srd_5_2_1:flame-tongue-longsword',
      requires_equipped: true,
      requires_attunement: true,
      requires_activated: true,
      weapon_damage_rider: { expression: '2d6', damage_type: 'fire', critical_doubles: true },
    }],
    magic_item: { category: 'weapon', rarity: 'rare', base_item_catalog_id: 'srd_5_2_1:longsword', value_formula: '4,000 gp (Rare magic item) + 15 gp (Longsword)' },
    mechanics_status: 'partial',
    limitation: 'Зажигание и гашение — явная server-authoritative команда; в бою она расходует бонусное действие. Дополнительные 2к6/4к6 огня исполняются, но свет клинка, versatile и mastery Sap не моделируются.',
    availability: availability('srd_5_2_1:flame-tongue-longsword'),
    source_page: 234,
    source_pages: [91, 206, 234],
    mechanics_source_page: 234,
    provenance: provenance(234, { sourcePages: [91, 206, 234], mechanicsSourcePage: 234 }),
  },
]

/**
 * Что сервер вправе положить противнику в карман **сам**, без решения автора.
 *
 * Категории оружия и боеприпасов входят целиком: это ровно то, чем стат-блок и
 * так бьёт, и то, чем стреляет. Прочее снаряжение открывается поимённо —
 * рюкзак или кандалы на теле гоблина не добыча, а мусор в списке.
 *
 * **Доспехов здесь нет, и это сторож, а не забывчивость.** В SRD 5.2.1
 * стат-блок объявляет КД числом и доспех не называет, поэтому любая кольчуга в
 * инвентаре противника была бы выдумкой — и вдобавок риском для расчёта КД,
 * если вещь однажды переедет в `actor.inventory`. Пока категория закрыта
 * здесь, `assertEnemyLoadoutItem` отклоняет доспех на входе в инвентарь, и
 * «доспехов в инвентарях нет» держится проверкой, а не тем, что никто не
 * написал строку. Снять доспех с тела это не запрещает: `corpse_loot_eligible`
 * шире и категорию не смотрит.
 */
const ENEMY_LOADOUT_CATEGORIES = new Set(['weapon', 'ammunition'])
const ENEMY_LOADOUT_GEAR_IDS = new Set([
  'srd_5_2_1:acid',
  'srd_5_2_1:alchemists-fire',
  'srd_5_2_1:antitoxin',
  'srd_5_2_1:caltrops',
  'srd_5_2_1:healers-kit',
  'srd_5_2_1:holy-water',
  'srd_5_2_1:oil-flask',
  'srd_5_2_1:poison-basic',
  'srd_5_2_1:potion-of-healing',
  'srd_5_2_1:rations-one-day',
  'srd_5_2_1:rope-hempen-50-feet',
  'srd_5_2_1:torch',
])

/**
 * Два поля отвечают на два разных вопроса, и ни одно не выводится из другого:
 *
 * - `enemy_loadout_eligible` — сервер вправе выдать вещь противнику при сборке
 *   встречи. Узкий список: обычное оружие, боеприпасы и поимённое полевое
 *   снаряжение. Магия сюда не входит намеренно — она выдаётся отдельным
 *   каналом `magic_loot` со своей политикой редкости, и «случайный бандит с
 *   кольцом защиты» обесценил бы находку. Доспех не входит тоже: см. комментарий
 *   к `ENEMY_LOADOUT_CATEGORIES`.
 * - `corpse_loot_eligible` — вещь можно снять с тела и она что-то значит в
 *   руках отряда. Шире: сюда попадает и магия, и доспех.
 *
 * Общая граница одна: `ruling-only` не материализуется нигде. Движок такую вещь
 * всё равно блокирует до расхода ресурса (AGENTS.md, §6), и выдать её как
 * добычу значило бы подсунуть отряду неисполнимую механику.
 *
 * Тематической классификации вещи здесь нет намеренно. Второй, вручную
 * поддерживаемый список тем рядом с `LOOT_BY_THEME` уже заводился и был снят
 * при ревью: у него не было ни одного потребителя в рантайме, а сверялся он в
 * одну сторону — то есть работал не источником истины, а её будущим
 * расхождением. Тему выдачи по-прежнему целиком держит `server/loot-tables.mjs`.
 */
function lootMetadata(entry) {
  const executable = entry.mechanics_status !== 'ruling-only'
  const transferable = entry.lifecycle?.transferable !== false
  const magic = Boolean(entry.magic_item)
  return {
    enemy_loadout_eligible: executable && transferable && !magic
      && (ENEMY_LOADOUT_CATEGORIES.has(entry.category) || ENEMY_LOADOUT_GEAR_IDS.has(entry.catalog_id)),
    corpse_loot_eligible: executable && transferable,
  }
}

const ENTRIES = [
  ...WEAPONS.map(weaponEntry),
  ...ARMOR.map(armorEntry),
  ...AMMUNITION.map(ammunitionEntry),
  ...TOOLS.map(toolEntry),
  ...OTHER_TOOLS.map(toolEntry),
  ...GEAR.map(gearEntry),
  ...SPELLCASTING_COMPONENTS,
  ...SPELL_MATERIAL_COMPONENTS,
  ...MAGIC_ITEMS,
].map((entry) => ({ ...entry, ...lootMetadata(entry) }))

if (ENTRIES.length !== 146) {
  throw new Error(`Item catalog manifest must contain 146 entries, got ${ENTRIES.length}`)
}

{
  const unknown = [...ENEMY_LOADOUT_GEAR_IDS].filter((catalogId) => (
    !ENTRIES.some((entry) => entry.catalog_id === catalogId)
  ))
  if (unknown.length) {
    throw new Error(`Enemy loadout gear allowlist references unknown catalog ids: ${unknown.join(', ')}`)
  }
}

const entriesById = Object.fromEntries(ENTRIES.map((entry) => [entry.catalog_id, entry]))
if (Object.keys(entriesById).length !== ENTRIES.length) {
  throw new Error('Item catalog catalog_id values must be unique')
}

export const ITEM_CATALOG = deepFreeze(entriesById)

/**
 * Предметы авторских сценариев — не SRD, поэтому отдельный каталог: у них нет
 * страницы источника и CC-BY-атрибуции, их не продают и не роняют в добыче.
 * Награду выдаёт сам сценарий. Общий поиск `catalogItem` видит обе записи,
 * поэтому сопротивление, заряды и применение работают тем же путём, что у
 * предметов SRD. Сюжет и решения владельца — `docs/astohan-scenario.md`.
 */
const SCENARIO_ITEM_SOURCE = Object.freeze({
  source_url: 'docs/astohan-scenario.md',
  source_version: 'Асстоханские равнины, сценарий владельца',
  license: 'project-own',
  attribution: 'Авторский предмет сценария «Асстоханские равнины».',
})
const SCENARIO_ITEM_AVAILABILITY = Object.freeze({ shop: false, loot: false, magic_loot: false, crafting: false })

const SCENARIO_ITEMS = [
  {
    catalog_id: 'scenario_astohan:kaelan-tear',
    ...SCENARIO_ITEM_SOURCE,
    display_name: 'Слеза Проклятого Рыцаря',
    name: 'Слеза Проклятого Рыцаря',
    manifest_section: 'scenario-item',
    description: 'Кристаллизованная скорбь Каэлана, холодная на ощупь. Пока она надета, вы сопротивляетесь холоду. Раз в сутки действием: на себя — «Щит Вечной Стражи» (50 временных хитов); на дракона в бою — «Хрупкая Чешуя»: на минуту он теряет иммунитет к огню.',
    category: 'wondrous',
    type: 'other',
    rarity: 'очень редкий',
    price_cp: 0,
    base_price_cp: 0,
    weight: 0,
    lifecycle: { equippable: true, equip_slot: 'neck-kaelan-tear', transferable: true, stackable: false },
    equip: { slot: 'neck-kaelan-tear' },
    use: {
      kind: 'knight_tear',
      charges_per_use: 1,
      combat_action: 'action',
      requires_equipped: true,
      range_feet: 60,
      target: 'creature',
      shield_temporary_hp: 50,
      scale_duration_rounds: 10,
    },
    activation: null,
    attunement: { required: false },
    charges: { current: 1, max: 1 },
    // Один заряд и «1к6+1» на рассвете — всегда полная перезарядка: раз в сутки.
    recharge: { schema_version: ITEM_RECHARGE_SCHEMA_VERSION, trigger: 'dawn', formula: '1d6+1' },
    crafting: { implemented: false, hooks: [] },
    passive_effects: [{
      schema_version: 1,
      effect_id: 'scenario_astohan:kaelan-tear:cold-resistance',
      group: 'scenario_astohan:kaelan-tear',
      requires_equipped: true,
      requires_attunement: false,
      damage_resistances: ['cold'],
    }],
    magic_item: { category: 'wondrous', rarity: 'very-rare', value_formula: 'Награда сценария' },
    mechanics_status: 'verified',
    limitation: 'Щит — 50 временных хитов владельцу (не складываются с другими временными хитами). «Хрупкая Чешуя» снимает только иммунитет к огню и только у главного противника сценария, на 10 раундов.',
    availability: SCENARIO_ITEM_AVAILABILITY,
    source_page: 1,
    provenance: { ...SCENARIO_ITEM_SOURCE, source_page: 1 },
  },
  {
    catalog_id: 'scenario_astohan:lomar-ward',
    ...SCENARIO_ITEM_SOURCE,
    display_name: 'Оберег Ломара',
    name: 'Оберег Ломара',
    manifest_section: 'scenario-item',
    description: 'Медный круг с выжженными знаками, рассчитанный на драконий огонь. Сжечь его — действие: на минуту весь отряд получает сопротивление огню. Оберег одноразовый.',
    category: 'wondrous',
    type: 'consumable',
    rarity: 'редкий',
    price_cp: 0,
    base_price_cp: 0,
    weight: 0,
    lifecycle: { equippable: false, transferable: true, stackable: false },
    use: {
      kind: 'party_fire_ward',
      consumes: 1,
      combat_action: 'action',
      range_feet: 0,
      target: 'self',
      duration_rounds: 10,
      damage_resistances: ['fire'],
    },
    activation: null,
    attunement: { required: false },
    charges: null,
    recharge: null,
    crafting: { implemented: false, hooks: [] },
    magic_item: { category: 'wondrous', rarity: 'rare', value_formula: 'Награда сценария' },
    mechanics_status: 'verified',
    limitation: 'Сопротивление огню получают все герои отряда в сцене на 10 раундов (минуту); оберег сгорает.',
    availability: SCENARIO_ITEM_AVAILABILITY,
    source_page: 1,
    provenance: { ...SCENARIO_ITEM_SOURCE, source_page: 1 },
  },
]

export const SCENARIO_ITEM_CATALOG = deepFreeze(Object.fromEntries(SCENARIO_ITEMS.map((entry) => [entry.catalog_id, entry])))

export const ITEM_SHOP_CATALOG_IDS = deepFreeze(
  Object.keys(ITEM_CATALOG).filter((catalogId) => (
    ITEM_CATALOG[catalogId].availability.shop
    && ITEM_CATALOG[catalogId].mechanics_status !== 'ruling-only'
  )),
)

export const ITEM_MAGIC_LOOT_CATALOG_IDS = deepFreeze(
  Object.keys(ITEM_CATALOG).filter((catalogId) => (
    ITEM_CATALOG[catalogId].availability.magic_loot
    && ITEM_CATALOG[catalogId].mechanics_status !== 'ruling-only'
  )),
)

export const ITEM_LOOT_CATALOG_IDS = deepFreeze(
  Object.keys(ITEM_CATALOG).filter((catalogId) => (
    ITEM_CATALOG[catalogId].availability.loot
    && ITEM_CATALOG[catalogId].mechanics_status !== 'ruling-only'
  )),
)

export const ITEM_CRAFTING_CATALOG_IDS = deepFreeze(
  Object.keys(ITEM_CATALOG).filter((catalogId) => (
    ITEM_CATALOG[catalogId].availability.crafting
    && ITEM_CATALOG[catalogId].mechanics_status === 'verified'
  )),
)

export const SRD_EQUIPMENT_CATALOG = deepFreeze(Object.fromEntries(
  ITEM_SHOP_CATALOG_IDS.map((catalogId) => [catalogId, ITEM_CATALOG[catalogId]]),
))

export function catalogItem(catalogId) {
  const id = String(catalogId ?? '')
  return ownEntry(ITEM_CATALOG, id) ?? ownEntry(SCENARIO_ITEM_CATALOG, id) ?? null
}

export function catalogIdsFor(channel) {
  if (channel === 'shop') return [...ITEM_SHOP_CATALOG_IDS]
  if (channel === 'loot') return [...ITEM_LOOT_CATALOG_IDS]
  if (channel === 'crafting') return [...ITEM_CRAFTING_CATALOG_IDS]
  return []
}

const DND_2014_ACTION_ITEM_IDS = new Set([
  'srd_5_2_1:antitoxin',
  'srd_5_2_1:potion-of-healing',
])

function itemUseProfileForRuleset(entry, rulesetId = '') {
  if (!entry?.use) return null
  const use = clone(entry.use)
  if (String(rulesetId) === DND_2014_RULESET_ID && DND_2014_ACTION_ITEM_IDS.has(entry.catalog_id)) {
    use.combat_action = 'action'
  }
  return use
}

export function itemLifecycleProfile(catalogId, { rulesetId = '' } = {}) {
  const entry = catalogItem(catalogId)
  if (!entry) return null
  const use = itemUseProfileForRuleset(entry, rulesetId)
  return clone({
    equippable: entry.lifecycle?.equippable === true,
    stackable: entry.lifecycle?.stackable !== false,
    ...(entry.equip?.slot ? { equip_slot: entry.equip.slot } : {}),
    ...(entry.equip?.armor?.kind === 'armor' ? {
      armor: {
        base: entry.equip.armor.armorClassBase,
        dexterity: entry.equip.armor.dexterityCap !== 0,
        dexterity_cap: entry.equip.armor.dexterityCap,
      },
    } : {}),
    ...(entry.equip?.armor?.kind === 'shield' ? { armor_bonus: entry.equip.armor.armorClassBonus } : {}),
    ...(use ? { use } : {}),
    ...(entry.activation ? { activation: entry.activation } : {}),
    ...(entry.charges ? { charges: entry.charges } : {}),
    ...(normalizeItemRechargeProfile(entry.recharge) ? { recharge: normalizeItemRechargeProfile(entry.recharge) } : {}),
    requires_attunement: entry.attunement?.required === true,
  })
}

export function itemRechargeProfile(catalogId) {
  const entry = catalogItem(catalogId)
  const recharge = normalizeItemRechargeProfile(entry?.recharge)
  const maximum = Math.max(0, Number(entry?.charges?.max) || 0)
  return recharge && maximum > 0 ? clone(recharge) : null
}

export const ITEM_ARMOR_PROFILES = deepFreeze(Object.fromEntries(
  Object.values(ITEM_CATALOG).flatMap((entry) => (
    entry.equip?.armor ? [[entry.catalog_id, entry.equip.armor]] : []
  )),
))

const INSTANCE_FIELDS = new Set([
  'id',
  'item_id',
  'stock_id',
  // Происхождение — свойство **этой** вещи, а не каталожной записи, и потому
  // обязано пережить материализацию наравне с количеством и надетостью. Без
  // строки здесь четыре пути разом (покупка, награда, `GrantItem` по каталогу и
  // стартовый набор) молча теряли бы историю вещи на самом входе в карман.
  'origin',
  'quantity',
  'equipped',
  'attuned_to',
  'image',
  'imagePosition',
  'imagePrompt',
  'imageStatus',
  'rarity',
  'sellable',
  'quest_item',
  'appraisal',
  'appraisal_policy_id',
  'price_provenance',
  'price_source_version',
  'charges',
  'activated',
])

function catalogChargeState(entry, source) {
  if (!entry?.charges) return null
  const maximum = Math.max(0, Number(entry.charges.max) || 0)
  const requested = source?.charges?.current ?? entry.charges.current
  return {
    current: Math.max(0, Math.min(maximum, Number.isSafeInteger(Number(requested)) ? Number(requested) : maximum)),
    max: maximum,
  }
}

export function materializeCatalogItem(catalogId, instance = {}) {
  const entry = catalogItem(catalogId)
  const source = instance && typeof instance === 'object' && !Array.isArray(instance) ? instance : {}
  if (!entry) return clone(source)
  const preserved = Object.fromEntries(
    Object.entries(source).filter(([key]) => INSTANCE_FIELDS.has(key)),
  )
  return {
    ...preserved,
    catalog_id: entry.catalog_id,
    catalog_schema_version: ITEM_CATALOG_SCHEMA_VERSION,
    name: String(source.name ?? '').trim() || entry.name,
    type: entry.type,
    weight: entry.weight,
    description: String(source.description ?? '').trim() || entry.description,
    properties: String(source.properties ?? '').trim() || entry.description,
    base_price_cp: entry.base_price_cp,
    mechanics_status: entry.mechanics_status,
    ...(entry.rarity ? { rarity: entry.rarity } : {}),
    ...(entry.combat ? { combat: clone(entry.combat) } : {}),
    ...(entry.passive_effects ? { passive_effects: clone(entry.passive_effects) } : {}),
    ...(Array.isArray(entry.spellcasting_focus) ? { spellcasting_focus: [...entry.spellcasting_focus] } : {}),
    ...(entry.component_pouch === true ? { component_pouch: true } : {}),
    ...(entry.material_component ? { material_component: clone(entry.material_component) } : {}),
    ...(entry.focus_mode ? { focus_mode: entry.focus_mode } : {}),
    ...(entry.charges ? { charges: catalogChargeState(entry, source) } : {}),
    ...(entry.activation ? { activated: source.activated === true } : {}),
    ...(normalizeItemRechargeProfile(entry.recharge) ? { recharge: normalizeItemRechargeProfile(entry.recharge) } : {}),
    ...(entry.attunement.required ? { requires_attunement: true } : {}),
  }
}

export function hydrateCatalogItem(input = {}) {
  const source = input && typeof input === 'object' && !Array.isArray(input) ? input : {}
  const catalogId = String(source.catalog_id ?? source.catalogId ?? '').trim()
  return catalogItem(catalogId) ? materializeCatalogItem(catalogId, source) : clone(source)
}

/**
 * Лёгкое оружие ближнего боя — его держат во второй руке (бой двумя оружиями,
 * PHB 2014): кинжал, короткий меч, ручной топор, скимитар, лёгкий молот…
 * @param {any} entryOrItem запись каталога или предмет инвентаря
 */
export function offHandWeaponAllowed(entryOrItem) {
  const entry = entryOrItem?.lifecycle ? entryOrItem : catalogItem(String(entryOrItem?.catalog_id ?? entryOrItem?.catalogId ?? ''))
  if (!entry || entry.type !== 'weapon' || entry.combat?.kind !== 'melee' || entry.combat?.twoHanded === true) return false
  return [...(entry.weapon?.properties ?? []), ...(entry.combat?.properties ?? [])].map(String).includes('light')
}

export function itemViewerCapabilities(item = {}, { rulesetId = '' } = {}) {
  const entry = catalogItem(item?.catalog_id ?? item?.catalogId)
  if (!entry) {
    const equipSlot = item?.type === 'weapon' && item?.combat
      ? 'main_hand'
      : item?.type === 'armor'
        ? 'body'
        : null
    const requiresAttunement = item?.requires_attunement === true
    const recharge = normalizeItemRechargeProfile(item?.recharge)
    const maximum = Math.max(0, Number(item?.charges?.max) || 0)
    const current = Math.max(0, Math.min(maximum, Number.isSafeInteger(Number(item?.charges?.current)) ? Number(item.charges.current) : maximum))
    if (!equipSlot && !requiresAttunement && (!recharge || maximum <= 0)) return null
    return {
      equippable: Boolean(equipSlot),
      equip_slot: equipSlot,
      combat_equip: Boolean(equipSlot && item?.type === 'weapon' && item?.combat),
      usable: false,
      use: null,
      charges: recharge && maximum > 0 ? { current, max: maximum } : null,
      recharge: recharge && maximum > 0 ? recharge : null,
      requires_attunement: requiresAttunement,
    }
  }
  const rulesetUse = itemUseProfileForRuleset(entry, rulesetId)
  const use = rulesetUse
    ? {
        kind: rulesetUse.kind,
        action_type: rulesetUse.combat_action,
        target: rulesetUse.target ?? 'self',
        range_feet: rulesetUse.range_feet ?? 0,
        ...(rulesetUse.charges_per_use ? { charges_per_use: rulesetUse.charges_per_use } : {}),
        ...(rulesetUse.spell_id ? { spell_id: rulesetUse.spell_id } : {}),
        ...(rulesetUse.min_charges_to_spend ? { min_charges_to_spend: rulesetUse.min_charges_to_spend } : {}),
        ...(rulesetUse.max_charges_to_spend ? { max_charges_to_spend: rulesetUse.max_charges_to_spend } : {}),
        ...(rulesetUse.default_charges_to_spend ? { default_charges_to_spend: rulesetUse.default_charges_to_spend } : {}),
        ...(rulesetUse.requires_equipped === true ? { requires_equipped: true } : {}),
        ...(rulesetUse.combat_only === true ? { combat_only: true } : {}),
        ...(rulesetUse.kind === 'spill_zone' ? { point_target: true } : {}),
        ...(rulesetUse.spill_mode ? { use_modes: ['target', 'spill'], point_target: true } : {}),
        ...(rulesetUse.kind === 'coat_weapon' ? { requires_weapon: true } : {}),
      }
    : null
  const activation = entry.activation
    ? {
        schema_version: entry.activation.schema_version,
        action_type: entry.activation.combat_action,
        requires_equipped: entry.activation.requires_equipped === true,
        requires_attunement: entry.activation.requires_attunement === true,
      }
    : null
  // Боеприпасы описываются проекцией, а не выводятся клиентом: какой снаряд
  // просит лук и сколько их в пачке знает каталог, и повторить эту таблицу в
  // браузере значило бы завести второй источник истины ровно там, где сервер
  // уже отказывает в выстреле. Пачка отдаёт остаток, оружие — чем стреляет;
  // сложить одно с другим клиент умеет сам, потому что весь карман героя у
  // него уже есть.
  const ammunition = entry.category === 'ammunition' && entry.ammunition
    ? {
        role: 'ammunition',
        shots: ammunitionShotsLeft(item),
        per_bundle: Math.max(1, Number(entry.ammunition.amount) || 1),
        unit: String(entry.ammunition.unit ?? entry.name),
      }
    : ammunitionCatalogIdForWeapon(entry.catalog_id) && entry.combat?.ammunition === true
      ? {
          role: 'weapon',
          catalog_id: ammunitionCatalogIdForWeapon(entry.catalog_id),
          unit: String(catalogItem(ammunitionCatalogIdForWeapon(entry.catalog_id))?.ammunition?.unit ?? 'снаряд'),
        }
      : null
  return clone({
    equippable: entry.lifecycle?.equippable === true,
    equip_slot: entry.lifecycle?.equip_slot ?? null,
    // Единственная клиентская подсказка для боевого инвентаря строится из того
    // же каталожного профиля, что и серверный `combatHeldItem`: броня, щит,
    // носимый фокус и магические предметы в этот список не попадают.
    combat_equip: ['main_hand', 'off_hand'].includes(String(entry.lifecycle?.equip_slot ?? ''))
      && (entry.type === 'weapon' && Boolean(entry.combat)
        || entry.focus_mode === 'held' && Array.isArray(entry.spellcasting_focus) && entry.spellcasting_focus.length > 0),
    usable: Boolean(use),
    ...(offHandWeaponAllowed(entry) ? { off_hand: true } : {}),
    catalog_description: entry.description,
    use,
    ...(activation ? {
      activatable: true,
      activation,
      activated: item?.activated === true,
    } : {}),
    ...(ammunition ? { ammunition } : {}),
    charges: catalogChargeState(entry, item),
    recharge: normalizeItemRechargeProfile(entry.recharge),
    requires_attunement: entry.attunement?.required === true,
    mechanics_status: entry.mechanics_status,
    limitation: String(rulesetId) === DND_2014_RULESET_ID && DND_2014_ACTION_ITEM_IDS.has(entry.catalog_id)
      ? `${entry.limitation ? `${entry.limitation} ` : ''}В профиле D&D 5e 2014 предмет требует основное действие.`
      : entry.limitation,
  })
}

/** Запись таблицы по собственному ключу: ключи `Object.prototype` (`constructor`, `toString`…) записями не считаются. */
function ownEntry(table, key) {
  return Object.hasOwn(table, String(key)) ? table[String(key)] : undefined
}
