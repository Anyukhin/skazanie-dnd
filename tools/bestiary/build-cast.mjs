import { readFileSync, existsSync } from 'node:fs'
import { actorAppearanceFor } from '../../server/actor-appearance.mjs'
import { classicMonstersForTheme } from '../../server/encounter-assembler.mjs'
import { WILD_SHAPE_FORMS } from '../../server/wild-shape.mjs'
import { createStarterMerchant } from '../../server/merchant-economy.mjs'

const file = path => new URL('../../' + path, import.meta.url)
const read = path => readFileSync(file(path), 'utf8')
const json = path => JSON.parse(read(path))
const classic = 'dnd_5e_2014:monster:'
const srd = 'srd_5_2_1:'
const trait = (name, summary) => ({ name, summary })
const appearance = (kind, name) => actorAppearanceFor(kind, { name })

// Номера старого альбома хранятся отдельно от меняющихся правил и моделей.
// В книгу попадают только выбранные поля авторских данных.
export function buildCast(monsters) {
  const { order, classes } = json('tools/bestiary/cast.json')
  const world = json('data/campaign-worlds-v1.json').templates.find(w => w.id === 'astohan-plains')
  const scenario = json('data/campaign-scenarios-v1.json').scenarios.find(s => s.id === 'astohan-dragon-hunt')
  const places = new Map(world.world_map.locations.map(l => [l.id, l.name]))
  const stats = new Map(monsters.map(m => [m.id, m]))
  const rows = new Map()
  function add(id, card) {
    if (rows.has(id)) throw Error('Повтор образа ' + id)
    rows.set(id, { id, side: 1, traits: [], locations: [], statIds: [], spoiler: false, ...card })
  }

  function npc(id, person, locations, group = 'Сюжет') {
    const { name, summary, voice, role } = person
    const block = stats.get(id)
    const portrait = '/assets/npcs/astohan/' + id + '-v1.png'
    const traits = [trait(group === 'Торговцы' ? 'Торговля' : 'Портрет', summary), trait('Манера речи', voice)]
    if (id === scenario.knight.npc_id) {
      const hour = minute => String(Math.floor(minute / 60)).padStart(2, '0') + ':' + String(minute % 60).padStart(2, '0')
      const night = scenario.knight.night
      traits.push(trait('Ночной дозор', `Появляется с ${hour(night.from_minute)} до ${hour(night.to_minute)}.`))
    }
    add(id, {
      name, group, role, locations, traits, side: block?.side ?? 1, statIds: block ? [id] : [],
      spoiler: Boolean(block?.spoiler || ['astohan-cliffs-maid', 'astohan-ash-watcher', 'astohan-ash-stranger'].includes(id)),
      portrait: existsSync(file('public' + portrait)) ? portrait : undefined,
      actor: block?.actorInput ?? { id, kind: 'neutral', label: name, archetype: role, color: '#9d8f72', appearance: appearance('neutral', name) },
    })
  }
  for (const n of world.opening.npcs) npc(n.id, n, [n.location])
  for (const l of scenario.locations) {
    for (const n of l.npcs ?? []) npc(n.id, n, [places.get(l.location_id)])
  }
  const watcher = scenario.attention.omens.find(o => o.kind === 'watcher')
  const stranger = scenario.attention.stranger
  npc(watcher.npc.npc_id, watcher.npc, watcher.location_ids.map(id => places.get(id)))
  npc(stranger.npc_id, stranger, stranger.location_ids.map(id => places.get(id)))
  const lomar = rows.get('astohan-lomar')
  add('astohan-lomar-combat', {
    name: 'Ломар в бою', group: 'Формы', role: 'Боевой облик Ломара из карточки №08', spoiler: true,
    statIds: lomar.statIds, portrait: lomar.portrait, locations: lomar.locations,
    actor: { ...lomar.actor, kind: 'enemy', color: '#c86c5d', archetype: 'humanoid', appearance: appearance('enemy', lomar.name) },
  })

  const starter = createStarterMerchant()
  npc(starter.id, { ...starter, role: starter.title, summary: starter.description }, [world.opening.scene.location], 'Торговцы')
  const shop = read('rust/crates/sk-economy/src/shop_assembler.rs')
  for (const [, id, name, role, summary, voice] of shop.matchAll(/template_id: "([^"]+)",\s*name: "([^"]+)",\s*title: "([^"]+)",\s*description: "([^"]+)",\s*greeting: "[^"]+",\s*voice: "([^"]+)"/g)) {
    if (id === 'road-provisioner') {
      rows.get(starter.id).traits.push(trait('В других лавках', role))
    } else npc(id, { name, role, summary, voice }, [], 'Торговцы')
  }

  const pilots = json('data/astohan-pilot-builds-v1.json').builds
  const options = json('data/dndsu-class-actions-1-12.json').classes
  for (const [archetype, { name, profile, equipment, models }] of Object.entries(classes)) {
    const id = 'hero-' + archetype
    const loadout = Object.fromEntries(Object.entries(models).map(([slot, model_key]) => [slot, { model_key }]))
    const pilot = pilots.find(p => p.id === archetype)
    const actions = options.find(c => c.classKey === archetype).actions
      .filter(a => !a.subclass && a.minimumLevel >= 1 && a.minimumLevel <= 12)
      .sort((a, b) => a.minimumLevel - b.minimumLevel)
      .map(a => a.minimumLevel + '-й ур. — ' + a.name.toLocaleLowerCase('ru-RU'))
    add(id, {
      name, group: 'Классы', role: pilot ? 'Готовая сборка · ' + pilot.subclass : 'Пример класса',
      traits: [
        trait('Внешность', 'Пример героя 7-го уровня на боевом стенде. Снаряжение и внешность зависят от листа героя.'),
        trait('Справочник класса с 1-го по 12-й уровень · D&D 2014', [...new Set(actions)].join(' · ')),
        trait('Выбор умений', 'Приведены примеры из справочника. Доступность зависит от сборки героя и поддержки отдельных действий.'),
      ],
      actor: { id, kind: 'hero', label: name, species: 'Человек', archetype, color: '#50776b', appearance: { version: 2, profile, equipment, loadout } },
    })
  }
  for (const { id, name } of WILD_SHAPE_FORMS) {
    const beast = stats.get(classic + id)
    const { appearance, archetype, color } = rows.get('hero-druid').actor
    add('form-' + id, {
      name, group: 'Формы', role: 'Дикий облик друида', formId: id, side: beast.side, statIds: [beast.id], portrait: beast.image,
      traits: [trait('Облик', 'Круг и уровень друида определяют доступность. От зверя берутся хиты, КД, скорость, размер и основная атака.')],
      actor: { id: 'form-' + id, kind: 'hero', label: name, appearance, archetype, color },
    })
  }

  addSummons(add)
  addEncounters(add, order.filter(id => !rows.has(id)), stats, scenario, places)
  if (order.length !== 147 || new Set(order).size !== rows.size) throw Error('Нарушена нумерация альбома')
  return order.map((id, i) => {
    const card = rows.get(id)
    if (!card?.name || card.locations.some(l => !l) || card.traits.some(t => !t.summary)) throw Error('Неполная карточка ' + id)
    return { number: i + 1, ...card }
  })
}

function addSummons(add) {
  const overrides = json('data/dndsu-spell-mechanics-overrides.json').spells
  for (const spell of json('data/dndsu-spells-0-6.json').spells) {
    const rules = overrides[spell.id] ?? {}
    if ((rules.kind ?? spell.kind) !== 'summon') continue
    const mm = rules.mechanics2014
    const entries = mm?.summonByRoll?.entries ?? [{ summon: mm?.summon ?? rules.summon ?? spell }]
    for (const [i, { summon, min, max, count }] of entries.entries()) {
      const id = 'summon-' + spell.id + (i ? '-' + i : '')
      const { name, hostile, attackName, damage, hp, armor, speed } = summon
      const kind = hostile ? 'enemy' : 'summon'
      const traits = [trait('Заклинание', `${spell.name} · ${spell.level}-й круг · ${spell.school}`)]
      if (count) traits.push(trait('Бросок в D&D 2014', `${mm.summonByRoll.die} · на ${min}–${max} появляются враждебные существа (${count} шт.).`))
      if (attackName) {
        traits.push(trait(attackName, `Урон ${damage} · дальность ${summon.range} фт.`))
        traits.push(trait('Параметры призыва', summon.untargetable ? 'Нельзя выбрать целью атаки.' : `ОЗ ${hp} · КД ${armor} · скорость ${speed} фт.`))
      }
      if (rules.supportNote && !count && !mm?.upcastSummonsPerLevel && !mm?.summonCountMultiplierBySlotLevel) traits.push(trait('В игре', rules.supportNote))
      if (mm?.upcastSummonsPerLevel) traits.push(trait('Усиление в D&D 2014', 'За каждый дополнительный круг ячейки прибавляется существ или предметов — ' + mm.upcastSummonsPerLevel + '.'))
      if (mm?.summonCountMultiplierBySlotLevel) {
        const multipliers = Object.entries(mm.summonCountMultiplierBySlotLevel).map(([level, factor]) => level + '-й круг × ' + factor)
        traits.push(trait('Число существ в D&D 2014', [count ?? rules.summonCount, ...multipliers].join(' · ')))
      }
      if (!attackName && !rules.supportNote) traits.push(trait('Каталог', 'Образ из описания заклинания. Появление отдельной фигуры в кампании не подтверждено.'))
      add(id, {
        name, group: 'Призывы', role: hostile ? 'Низший демон' : spell.name, sourceSpellId: spell.id, traits,
        actor: { id, kind, label: name, color: hostile ? '#c86c5d' : '#70a78b', appearance: appearance(kind, name), ...(hostile ? { archetype: 'fiend' } : {}) },
      })
    }
  }
}

function addEncounters(add, ids, stats, scenario, places) {
  const locations = new Map()
  const aliases = new Map()
  function record(id, place) {
    if (!stats.has(id)) throw Error('Нет характеристик ' + id)
    if (!locations.has(id)) locations.set(id, new Set())
    locations.get(id).add(place)
  }
  for (const l of scenario.locations) {
    for (const table of Object.values(l.encounter?.table ?? {})) {
      for (const group of table) {
        for (const creature of group.creatures) {
          if (creature.name) aliases.set(creature.id, creature.name)
          record(creature.id, places.get(l.location_id))
        }
      }
    }
  }
  // Темы засады и стражи не входят в таблицы отдельных мест.
  const source = read('rust/crates/sk-encounters/src/encounter_assembler.rs')
  for (const [theme, label] of [[scenario.attention.finale.ready_ambush.theme, 'Засада'], ['law', 'Стража']]) {
    for (const row of classicMonstersForTheme(theme)) record(row.id, label)
    const roster = source.match(new RegExp(`"${theme}",\\s*&\\[([^\\]]+)\\]`))?.[1]
    if (!roster) throw Error('Нет темы ' + theme)
    const extra = theme === 'law' ? source.match(/"law"\s*=>\s*&\[([^\]]+)\]/)[1] : ''
    for (const id of (roster + extra).match(/srd_5_2_1:[\w-]+/g)) record(id, label)
  }

  for (const id of ids) {
    const mask = id === 'lake-serpent' || id === 'srd-serpent'
    const key = id === 'lake-serpent' ? classic + 'water-elemental' : id === 'srd-serpent' ? srd + 'giant-crocodile'
      : id.startsWith('srd-') ? srd + id.slice(4) : classic + id
    const block = stats.get(key)
    if (!block) throw Error('Нет профиля для ' + id)
    const name = mask ? aliases.get(key) : block.name
    const statIds = [key]
    // В прежней книге отдельные номера получили обе версии бандитов.
    // Объединяем только совпадающие имена и идентификаторы из таблиц обеих редакций.
    const other = srd + id
    if (locations.has(key) && locations.has(other) && stats.get(other)?.name === name && !ids.includes('srd-' + id)) statIds.push(other)
    const locationsByStatId = Object.fromEntries(statIds.map(k => [k, !mask && aliases.has(k) ? [] : [...(locations.get(k) ?? [])]]))
    const all = [...new Set(Object.values(locationsByStatId).flat())]
    const actor = mask ? { ...block.actorInput, id, label: name, appearance: appearance('enemy', name) } : block.actorInput
    const traits = mask ? [trait('Встреча на озере', 'Характеристики существа «' + block.name + '» под именем «' + name + '».')] : []
    if (!all.length && scenario.forbidden_creature_types.includes(block.creatureType)) traits.push(trait('Ограничение', 'Сценарий исключает этот тип из случайных встреч.'))
    add(id, {
      name, group: all.length ? 'Встречи в кампании' : 'Другие существа', role: mask ? 'Морской змей озера' : '',
      locations: all, locationsByStatId, statIds, traits, actor, side: block.side, portrait: mask ? undefined : block.image,
    })
  }
}
