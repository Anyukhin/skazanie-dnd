import catalogPayload from '../data/dndsu-spells-0-6.json'
import mechanicsOverrides from '../data/dndsu-spell-mechanics-overrides.json'
import type { CatalogPolicy, CombatSpell, Player } from './types'
import { isClassSpellAvailable } from '../server/character-creation-feats.mjs'

const defaultPartialNote = 'Сервер исполняет формализованную часть карточки; полный набор исключений и взаимодействий ещё не подтверждён.'
const defaultRulingNote = 'Карточка известна каталогу, но для её эффекта ещё нет исполняемого серверного решения.'

const fullSlots = [[], [2], [3], [4, 2], [4, 3], [4, 3, 2], [4, 3, 3], [4, 3, 3, 1], [4, 3, 3, 2], [4, 3, 3, 3, 1], [4, 3, 3, 3, 2], [4, 3, 3, 3, 2, 1], [4, 3, 3, 3, 2, 1]]
const halfSlots = [[], [], [2], [3], [3], [4, 2], [4, 2], [4, 3], [4, 3], [4, 3, 2], [4, 3, 2], [4, 3, 3], [4, 3, 3]]
const pactSlots = [null, [1, 1], [2, 1], [2, 2], [2, 2], [2, 3], [2, 3], [2, 4], [2, 4], [2, 5], [2, 5], [3, 5], [3, 5]] as const

const thirdSlots = [[], [], [], [2], [3], [3], [3], [4, 2], [4, 2], [4, 2], [4, 3], [4, 3], [4, 3]]
type Caster = { key: string; ability: CombatSpell['spellcastingAbility']; progression: 'full' | 'half' | 'third' | 'pact' }

const CANTRIPS: Record<string, number[]> = {
  fighter: [0, 0, 0, 2, 2, 2, 2, 2, 2, 2, 3, 3, 3],
  rogue: [0, 0, 0, 3, 3, 3, 3, 3, 3, 3, 4, 4, 4],
  bard: [0, 2, 2, 2, 3, 3, 3, 3, 3, 3, 4, 4, 4],
  cleric: [0, 3, 3, 3, 4, 4, 4, 4, 4, 4, 5, 5, 5],
  druid: [0, 2, 2, 2, 3, 3, 3, 3, 3, 3, 4, 4, 4],
  sorcerer: [0, 4, 4, 4, 5, 5, 5, 5, 5, 5, 6, 6, 6],
  warlock: [0, 2, 2, 2, 3, 3, 3, 3, 3, 3, 4, 4, 4],
  wizard: [0, 3, 3, 3, 4, 4, 4, 4, 4, 4, 5, 5, 5],
}

const SPELLS_KNOWN: Record<string, number[]> = {
  fighter: [0, 0, 0, 3, 4, 4, 4, 5, 6, 6, 7, 8, 8],
  rogue: [0, 0, 0, 3, 4, 4, 4, 5, 6, 6, 7, 8, 8],
  bard: [0, 4, 5, 6, 7, 8, 9, 10, 11, 12, 14, 15, 15],
  ranger: [0, 0, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7],
  sorcerer: [0, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 12],
  warlock: [0, 2, 3, 4, 5, 6, 7, 8, 9, 10, 10, 11, 11],
}

function caster(player?: Player, previewRuleset?: string): Caster | null {
  const explicit = player?.characterClass
  // В редакторе игрок выбирает подкласс и заклинания до первой отправки.
  // На сохранённом листе доступность подтверждает событие сервера.
  if ((previewRuleset === 'dnd_5e_2014' || player?.subclassProgressionVersion === 1) && Number(player?.level) >= 3) {
    if (explicit === 'fighter' && player?.subclass === 'Мистический рыцарь') return { key: explicit, ability: 'int', progression: 'third' }
    if (explicit === 'rogue' && player?.subclass === 'Мистический ловкач') return { key: explicit, ability: 'int', progression: 'third' }
  }
  if (explicit === 'cleric') return { key: 'cleric', ability: 'wis', progression: 'full' }
  if (explicit === 'druid') return { key: 'druid', ability: 'wis', progression: 'full' }
  if (explicit === 'bard') return { key: 'bard', ability: 'cha', progression: 'full' }
  if (explicit === 'sorcerer') return { key: 'sorcerer', ability: 'cha', progression: 'full' }
  if (explicit === 'warlock') return { key: 'warlock', ability: 'cha', progression: 'pact' }
  if (explicit === 'wizard') return { key: 'wizard', ability: 'int', progression: 'full' }
  if (explicit === 'ranger') return { key: 'ranger', ability: 'wis', progression: 'half' }
  if (explicit === 'paladin') return { key: 'paladin', ability: 'cha', progression: 'half' }
  const role = String(player?.role ?? '').toLocaleLowerCase('ru')
  if (/жрец|cleric/u.test(role)) return { key: 'cleric', ability: 'wis', progression: 'full' }
  if (/друид|druid/u.test(role)) return { key: 'druid', ability: 'wis', progression: 'full' }
  if (/бард|bard/u.test(role)) return { key: 'bard', ability: 'cha', progression: 'full' }
  if (/чарод|sorcer/u.test(role)) return { key: 'sorcerer', ability: 'cha', progression: 'full' }
  if (/колдун|warlock/u.test(role)) return { key: 'warlock', ability: 'cha', progression: 'pact' }
  if (/волшеб|wizard|маг\b/u.test(role)) return { key: 'wizard', ability: 'int', progression: 'full' }
  if (/следопыт|ranger/u.test(role)) return { key: 'ranger', ability: 'wis', progression: 'half' }
  if (/паладин|paladin/u.test(role)) return { key: 'paladin', ability: 'cha', progression: 'half' }
  return null
}

const selectedIds = (player: Player | undefined, key: 'knownSpellIds' | 'preparedSpellIds') => Object.hasOwn(player ?? {}, key) ? new Set((player?.[key] ?? []).map(String)) : null

const catalogCantrips = new Set(catalogPayload.spells.filter((spell) => spell.level === 0).map((spell) => spell.id))

/** У каждой ступени собственный предел круга. При просмотре черновика
 * дополнительный заговор занимает место одного заклинания Тайн. */
function bardSecrets(player: Player, level: number, baseCantrips: number) {
  const lore = player.subclass === 'Коллегия знаний' && level >= 6
  if (!lore && level < 10) return null
  const pending: number[] = []
  const chosen: string[] = []
  for (const tier of ['6', '10'] as const) {
    if (tier === '6' ? !lore : level < 10) continue
    const saved = player.bardSecrets?.[tier]
    if (saved) chosen.push(...saved.filter((id): id is string => id !== null))
    else pending.push(...(tier === '6' ? [3, 3] : [5, 5]))
  }
  const previous = chosen.filter((id) => catalogCantrips.has(id)).length
  const proposed = (player.knownSpellIds ?? []).filter((id) => catalogCantrips.has(id)).length - baseCantrips
  const extra = Math.max(previous, Math.min(proposed, previous + pending.length))
  return { chosen, pending, extra, bonus: lore ? 2 : 0, maximumCantrips: baseCantrips + previous + pending.length }
}

export function spellSelectionRules(player?: Player, previewRuleset?: string) {
  const profile = caster(player, previewRuleset)
  if (!profile) return null
  const level = Math.max(1, Math.min(12, Number(player?.level) || 1))
  const modifier = Math.floor(((player?.abilities?.[profile.ability] ?? 10) - 10) / 2)
  const mode = profile.key === 'wizard' ? 'spellbook' : SPELLS_KNOWN[profile.key] ? 'known' : 'prepared'
  const baseCantrips = CANTRIPS[profile.key]?.[level] ?? 0
  const secrets = profile.key === 'bard' && player && (previewRuleset === 'dnd_5e_2014' || player.bardSecrets)
    ? bardSecrets(player, level, baseCantrips) : null
  const preparedLimit = profile.key === 'paladin' ? (level < 2 ? 0 : Math.max(1, Math.floor(level / 2) + modifier))
    : mode === 'prepared' || profile.key === 'wizard' ? Math.max(1, level + modifier)
      : 0
  return {
    classKey: profile.key,
    mode,
    cantrips: baseCantrips + (secrets?.extra ?? 0),
    spellsKnown: (SPELLS_KNOWN[profile.key]?.[level] ?? 0) + (secrets?.bonus ?? 0) - (secrets?.extra ?? 0),
    ...(secrets ? { secrets } : {}),
    preparedLimit,
    spellbookMinimum: profile.key === 'wizard' ? 6 + (level - 1) * 2 + (player?.scribedSpellIds?.length ?? 0) : 0,
    maximumSpellLevel: profile.progression === 'full' ? fullSlots[level].length : profile.progression === 'half' ? halfSlots[level].length
      : profile.progression === 'third' ? thirdSlots[level].length : level >= 11 ? 6 : pactSlots[level]?.[1] ?? 0,
    ...(profile.progression === 'third' ? {
      schools: profile.key === 'fighter' ? ['Ограждение', 'Воплощение'] : ['Иллюзия', 'Очарование'],
      unrestricted: level >= 8 ? 2 : 1,
    } : {}),
  }
}

/** Имя заклинания по идентификатору каталога — для чипа концентрации. */
export function spellNameById(id: string | null | undefined): string | null {
  if (!id) return null
  const spell = (catalogPayload.spells as unknown as CombatSpell[]).find((entry) => entry.id === id)
  return spell?.name ?? null
}

export type CatalogCombatSpell = CombatSpell & {
  school?: string
  sourceBooks?: string[]
  sourceClasses?: string[]
  classes?: readonly string[]
  subclasses?: readonly string[]
}

const overrides = mechanicsOverrides.spells as unknown as Record<string, Partial<CatalogCombatSpell>>

function spellOverride(id: string, rulesetId: string): Partial<CatalogCombatSpell> {
  const row = overrides[id]
  if (!row) return {}
  // Отдельное описание 2014 года не подтверждает общую механику других редакций.
  const common = !('mechanics2014' in row) || 'kind' in row
  const { mechanics2014, ...base } = row
  return {
    mechanicsSupport: common ? 'partial' : 'heuristic',
    mechanicsAccuracy: common ? 'verified-dndsu' : 'heuristic',
    ...base,
    ...(rulesetId === 'dnd_5e_2014' ? mechanics2014 : undefined),
  }
}

/** Полный справочник для чтения; projected-профиль имеет приоритет над локальным override. */
export function allCatalogCombatSpells(projectedSpells: readonly Partial<CatalogCombatSpell>[] = [], rulesetId = 'srd_5_2_1'): CatalogCombatSpell[] {
  const projectedById = new Map(projectedSpells.filter((spell) => spell && spell.id).map((spell) => [String(spell.id), spell]))
  return (catalogPayload.spells as unknown as CatalogCombatSpell[]).map((catalogSpell) => {
    const staticOverride = spellOverride(catalogSpell.id, rulesetId)
    const projected = projectedById.get(catalogSpell.id) ?? {}
    const mechanicsSupport = projected.mechanicsSupport
      ?? staticOverride.mechanicsSupport
      ?? 'heuristic'
    const mechanicsAccuracy = projected.mechanicsAccuracy
      ?? staticOverride.mechanicsAccuracy
      ?? 'heuristic'
    const explicitSupportNote = [projected.supportNote, staticOverride.supportNote]
      .find((note) => typeof note === 'string' && note.trim())
    const supportNote = explicitSupportNote
      ?? (mechanicsSupport === 'partial' ? defaultPartialNote : mechanicsSupport === 'ruling-only' ? defaultRulingNote : undefined)
    const components = projected.components ?? staticOverride.components ?? catalogSpell.components
    return {
      ...catalogSpell,
      ...staticOverride,
      ...projected,
      ...(components ? { components } : {}),
      // Ссылка ведёт на закреплённую карточку источника, даже когда projection
      // передаёт только runtime-поля и не повторяет её.
      sourceUrl: catalogSpell.sourceUrl,
      description: projected.description ?? catalogSpell.description,
      mechanicsAccuracy,
      mechanicsSupport,
      ...(supportNote ? { supportNote } : {}),
    }
  })
}

function isPhbWizardSpell(spell: CatalogCombatSpell) {
  return spell.sourceBooks?.some((book) => book.toLowerCase() === "player's handbook") && spell.sourceClasses?.includes('волшебник')
}

export function fallbackCombatSpells(player?: Player, rulesetId = 'srd_5_2_1', policy?: CatalogPolicy): CatalogCombatSpell[] {
  const profile = caster(player, rulesetId)
  if (!profile) return []
  const sourceBackedComponents = rulesetId === 'dnd_5e_2014'
  const level = Math.max(1, Math.min(12, Number(player?.level) || 1))
  const rules = spellSelectionRules(player, rulesetId)
  const maximum = rules?.maximumSpellLevel ?? 0
  // Принадлежность заклинания книге и право класса выучить его различны.
  // Локальное поле classes включает и более поздние расширения списков.
  const allowed = policy && new Set(policy.spell_ids)
  const classSpells = policy && new Set(policy.class_spell_ids[profile.progression === 'third' ? 'wizard' : profile.key])
  const expanded = player?.creationBenefits?.expanded_spells
  const domain = player?.creationBenefits?.domain_spells
  const free = new Set<string>()
  if (rulesetId === 'dnd_5e_2014' && profile.key === 'cleric') {
    if (Array.isArray(domain)) for (const id of domain) free.add(id)
    for (const grant of player?.creationSpellGrants ?? []) {
      if (grant.source === 'light-domain' || grant.source === 'nature-domain') free.add(grant.id)
    }
  }
  const known = selectedIds(player, 'knownSpellIds') ?? (profile.progression === 'third' || rules?.secrets ? new Set<string>() : null)
  const prepared = selectedIds(player, 'preparedSpellIds')
  return (catalogPayload.spells as unknown as CombatSpell[])
    .filter((spell) => {
      if (spell.level > maximum || free.has(spell.id)) return false
      const secrets = rules?.secrets
      if (allowed) {
        if (!allowed.has(spell.id)) return false
        if (classSpells?.has(spell.id)) return true
        if (profile.progression === 'third') return false
        if (Array.isArray(expanded) && expanded.includes(spell.id)) return true
        return secrets?.chosen.includes(spell.id) || secrets?.pending.some((max) => spell.level <= max)
      }
      if (profile.progression === 'third') return isPhbWizardSpell(spell)
      const ordinary = isClassSpellAvailable(spell, profile.key, player)
      if (!secrets) return ordinary
      const source = spell as CatalogCombatSpell
      if (source.sourceClasses?.includes('бард') || !source.sourceBooks?.some((book) => book.toLowerCase() === "player's handbook")) return ordinary
      return (ordinary && known?.has(spell.id)) || secrets.chosen.includes(spell.id) || secrets.pending.some((max) => spell.level <= max)
    })
    .map((spell) => {
      const isPrepared = spell.level === 0 ? (known ? known.has(spell.id) : true)
        : rules?.mode === 'known' ? (known ? known.has(spell.id) : true)
          : rules?.mode === 'spellbook' ? (known ? known.has(spell.id) : true) && (prepared ? prepared.has(spell.id) : true)
            : prepared ? prepared.has(spell.id) : true
      const mechanicsOverride = spellOverride(spell.id, rulesetId)
      /* Fallback-каталог может дать описание компонентов, но никогда не
         должен превращать старое клиентское состояние в авторитетный ответ о
         наличии предмета. Такое решение приходит только в projection spell. */
      const { componentAvailability: _catalogAvailability, components: catalogComponents, ...catalogSpell } = spell
      const { componentAvailability: _overrideAvailability, components: overrideComponents, ...overrideProfile } = mechanicsOverride ?? {}
      const { areaGeometryVersion: _areaGeometryVersion, ...legacyOverrideProfile } = overrideProfile
      const components = sourceBackedComponents ? (overrideComponents ?? catalogComponents) : undefined
      const mechanicsSupport = mechanicsOverride.mechanicsSupport ?? 'heuristic'
      const slotResource = spell.level === 0 ? undefined : profile.progression === 'pact' ? spell.level === 6 ? 'mystic_arcanum_6' : 'pact_slots' : `spell_slots_${spell.level}`
      const slotLevel = spell.level === 0 ? 0 : profile.progression === 'pact' ? spell.level === 6 ? 6 : pactSlots[level]?.[1] ?? spell.level : spell.level
      return {
        ...catalogSpell,
        ...(sourceBackedComponents ? overrideProfile : legacyOverrideProfile),
        ...(components ? { components } : {}),
        description: spell.description,
        mechanicsAccuracy: mechanicsOverride.mechanicsAccuracy ?? 'heuristic',
        mechanicsSupport,
        ...((mechanicsOverride?.supportNote || mechanicsSupport === 'partial' || mechanicsSupport === 'ruling-only') ? { supportNote: mechanicsOverride?.supportNote ?? (mechanicsSupport === 'partial' ? defaultPartialNote : defaultRulingNote) } : {}),
        prepared: isPrepared, spellcastingAbility: profile.ability,
        slotResource,
        slotLevel,
      }
    })
}

export function fallbackSpellResources(player?: Player): Record<string, { current: number; max: number }> {
  const profile = caster(player)
  if (!profile) return {}
  const level = Math.max(1, Math.min(12, Number(player?.level) || 1))
  if (profile.progression === 'pact') {
    const pact = pactSlots[level]
    return { ...(pact ? { pact_slots: { current: pact[0], max: pact[0] } } : {}), ...(level >= 11 ? { mystic_arcanum_6: { current: 1, max: 1 } } : {}) }
  }
  const slots = profile.progression === 'full' ? fullSlots[level] : profile.progression === 'third' ? thirdSlots[level] : halfSlots[level]
  return Object.fromEntries(slots.map((maximum, index) => [`spell_slots_${index + 1}`, { current: maximum, max: maximum }]))
}
