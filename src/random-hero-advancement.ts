import type { CatalogPolicy, Player } from './types'
import { DND_CLASS_OPTIONS, playerClassKey, subclassOptionsFor } from './combat-actions'
import { classSkillRulesFor, featureChoiceGroupsFor } from './character-progression'
import { fallbackCombatSpells, spellSelectionRules } from './combat-spells'

/**
 * Случайный герой в кампании с повышенным стартом (внешний плейтест
 * Асстохана, 2026-12-04): мастер собирал только первый уровень, и герой
 * оставался на нём, пока игрок вручную не проходил шесть повышений. Здесь —
 * следующий шаг поэтапной подготовки тем же путём, что у ручного героя в
 * редакторе и у готового листа: `SetCharacterChoices`, `SetSpellSelections`,
 * `LevelUp`. Модуль только выбирает варианты, как выбрал бы игрок; уровень,
 * хиты и допустимость считает и проверяет сервер, а его отказ останавливает
 * подготовку с сообщением.
 */

type Ability = 'str' | 'dex' | 'con' | 'int' | 'wis' | 'cha'

/** Ведущая характеристика класса: в неё уходит лучшее значение и прибавки. */
export const PRIMARY_ABILITY: Record<string, Ability> = {
  barbarian: 'str', bard: 'cha', cleric: 'wis', druid: 'wis', fighter: 'str', monk: 'dex',
  paladin: 'str', ranger: 'dex', rogue: 'dex', sorcerer: 'cha', warlock: 'cha', wizard: 'int',
}

/** Уровни улучшения характеристик — как у сервера (`ability_score_choice_levels_for`) и редактора. */
const abilityScoreChoiceLevels = (classKey: string) => classKey === 'fighter' ? [4, 6, 8, 12] : classKey === 'rogue' ? [4, 8, 10, 12] : [4, 8, 12]

export type RandomAdvancementCommand =
  | {
      command_type: 'SetCharacterChoices'
      actor_id: string
      subclass: string
      class_skill_proficiencies: string[]
      selected_feature_ids: string[]
      ability_score_level?: number
      ability_score_increases?: string[]
    }
  | { command_type: 'SetSpellSelections'; actor_id: string; known_spell_ids: string[]; prepared_spell_ids: string[] }
  | { command_type: 'LevelUp'; actor_id: string; expected_level: number }

type Random = () => number

// Только для старых комнат 2014 без серверных списков. Сохраняем сделанные
// вручную выборы. В новых комнатах генератор получает те же списки, что редактор.
const PHB_SUBCLASSES = new Set([
  'barbarian-put-berserka', 'barbarian-put-totemnogo-voina',
  'bard-kollegiya-doblesti', 'bard-kollegiya-znaniy',
  'cleric-domen-buri', 'cleric-domen-voyny', 'cleric-domen-zhizni', 'cleric-domen-znaniy',
  'cleric-domen-obmana', 'cleric-domen-prirody', 'cleric-domen-sveta',
  'druid-krug-zemli', 'druid-krug-luny',
  'fighter-master-boevyh-iskusstv', 'fighter-misticheskiy-rytsar', 'fighter-chempion',
  'monk-put-otkrytoy-ladoni', 'monk-put-teni', 'monk-put-chetyreh-stihiy',
  'paladin-klyatva-predannosti', 'paladin-klyatva-drevnih', 'paladin-klyatva-mesti',
  'ranger-ohotnik', 'ranger-povelitel-zverey',
  'rogue-vor', 'rogue-ubiytsa', 'rogue-misticheskiy-lovkach',
  'sorcerer-nasledie-drakoney-krovi', 'sorcerer-dikaya-magiya',
  'warlock-arhifeya', 'warlock-ischadie', 'warlock-velikiy-drevniy',
  'wizard-shkola-voploscheniya', 'wizard-shkola-vyzova', 'wizard-shkola-illyuzii', 'wizard-shkola-nekromantii',
  'wizard-shkola-ograzhdeniya', 'wizard-shkola-ocharovaniya', 'wizard-shkola-preobrazovaniya', 'wizard-shkola-proritsaniya',
])

const PHB_FEATURES = new Set([
  'fighting-style-defense', 'fighting-style-dueling', 'fighting-style-great-weapon', 'fighting-style-protection',
  'fighting-style-two-weapon', 'fighting-style-archery',
  'trip-attack', 'menacing-attack', 'disarming-attack', 'distracting-strike', 'goading-attack', 'lunging-attack',
  'maneuvering-attack', 'pushing-attack', 'sweeping-attack', 'precision-attack', 'feinting-attack', 'rally', 'parry', 'riposte', 'evasive-footwork',
  'careful-spell', 'distant-spell', 'empowered-spell', 'extended-spell', 'heightened-spell', 'quickened-spell', 'subtle-spell', 'twinned-spell',
  'agonizing-blast', 'repelling-blast', 'eldritch-spear', 'armor-of-shadows', 'beguiling-influence', 'devils-sight',
  'pact-tome', 'pact-blade', 'pact-chain',
])

const PHB_SPELL_CLASS: Record<string, string> = {
  bard: 'бард', cleric: 'жрец', druid: 'друид', paladin: 'паладин', ranger: 'следопыт',
  sorcerer: 'чародей', warlock: 'колдун', wizard: 'волшебник',
}

function shuffled<T>(list: readonly T[], random: Random): T[] {
  const copy = [...list]
  for (let index = copy.length - 1; index > 0; index -= 1) {
    const other = Math.floor(random() * (index + 1))
    ;[copy[index], copy[other]] = [copy[other], copy[index]]
  }
  return copy
}

const sameSet = (left: readonly string[], right: readonly string[]) => {
  const a = new Set(left)
  const b = new Set(right)
  return a.size === b.size && [...a].every((id) => b.has(id))
}

/** Улучшение характеристик: +2 к ведущей, иначе +1/+1 к ведущей и Телосложению. */
function abilityScoreChoice(player: Player, classKey: string): string[] | null {
  const abilities = player.abilities ?? ({} as Player['abilities'])
  const score = (ability: Ability) => Number(abilities[ability] ?? 10)
  const primary = PRIMARY_ABILITY[classKey] ?? 'str'
  if (score(primary) <= 18) return [primary]
  const order: Ability[] = [primary, 'con', 'dex', 'wis', 'str', 'int', 'cha']
  const open = [...new Set(order)].filter((ability) => score(ability) < 20)
  if (open.length >= 2) return open.slice(0, 2)
  const single = order.find((ability) => score(ability) <= 18)
  return single ? [single] : null
}

/** Выборы текущего уровня: подкласс, навыки, умения класса, улучшение характеристик. */
function choicesCommand(player: Player, random: Random, legacyPhb: boolean, policy?: CatalogPolicy): RandomAdvancementCommand | null {
  const classKey = playerClassKey(player) ?? ''
  const level = Math.max(1, Number(player.level) || 1)
  const classOption = DND_CLASS_OPTIONS.find((entry) => entry.key === classKey)
  let subclass = String(player.subclass ?? '')
  if (!subclass && classOption && level >= (player.subclassCatalogVersion === 'phb-2024-v1' ? 3 : classOption.subclassLevel)) {
    const options = subclassOptionsFor(player, policy).filter((entry) => !legacyPhb || PHB_SUBCLASSES.has(entry.id))
    subclass = shuffled(options, random)[0]?.name ?? ''
  }
  const candidate: Player = { ...player, subclass: subclass || undefined }

  const skillRule = classSkillRulesFor(candidate)
  let skills = [...new Set(player.classSkillProficiencies ?? [])].filter((id) => !skillRule || skillRule.skills.includes(id))
  if (skillRule && skills.length < skillRule.choiceCount) {
    const elsewhere = new Set(player.creationSkillProficiencies ?? [])
    const pool = shuffled(skillRule.skills.filter((id) => !skills.includes(id) && !elsewhere.has(id)), random)
    skills = [...skills, ...pool].slice(0, skillRule.choiceCount)
  }
  if (skillRule) skills = skills.slice(0, skillRule.choiceCount)

  const current = new Set(player.selectedFeatureIds ?? [])
  const features = featureChoiceGroupsFor(candidate, policy).flatMap((group) => {
    const kept = group.options.filter((option) => current.has(option.id)).slice(0, group.choiceCount)
    const fresh = shuffled(group.options.filter((option) => !kept.includes(option)
      && (option.minimumLevel ?? 1) <= level && (!legacyPhb || PHB_FEATURES.has(option.id))), random)
    const chosen = new Set([...kept, ...fresh].slice(0, group.choiceCount).map((option) => option.id))
    // Порядок каталога — как у сервера (`normalized_selected_feature_ids`).
    return group.options.filter((option) => chosen.has(option.id)).map((option) => option.id)
  })

  const abilityLevel = abilityScoreChoiceLevels(classKey)
    .find((choiceLevel) => choiceLevel <= level && !player.abilityScoreIncreases?.[String(choiceLevel)] && !player.levelFeats?.[String(choiceLevel)])
  const increases = abilityLevel == null ? null : abilityScoreChoice(player, classKey)

  const changed = subclass !== String(player.subclass ?? '')
    || !sameSet(skills, player.classSkillProficiencies ?? [])
    || !sameSet(features, player.selectedFeatureIds ?? [])
    || Boolean(increases)
  if (!changed) return null
  return {
    command_type: 'SetCharacterChoices',
    actor_id: player.id,
    subclass,
    class_skill_proficiencies: skills,
    selected_feature_ids: features,
    ...(abilityLevel != null && increases ? { ability_score_level: abilityLevel, ability_score_increases: increases } : {}),
  }
}

/**
 * Заклинания текущего уровня. Сначала — карточки, которые сервер исполняет
 * (`verified`, затем `partial`): случайный заклинатель не должен получить
 * книгу из одних заблокированных карточек.
 */
function spellsCommand(player: Player, rulesetId: string, random: Random, policy?: CatalogPolicy): RandomAdvancementCommand | null {
  const rules = spellSelectionRules(player, rulesetId)
  if (!rules) return null
  const existing = new Set([...(player.knownSpellIds ?? []), ...(player.preparedSpellIds ?? [])])
  const expanded = player.creationBenefits?.expanded_spells
  const available = fallbackCombatSpells(player, rulesetId, policy).filter((spell) => {
    // Уровень Тайн магии может одновременно открыть обычный заговор барда.
    // Случайные Тайны выбираем из заклинаний с кругом, а уже взятые сохраняем.
    if (policy) return !rules.secrets || spell.level > 0 || existing.has(spell.id) || policy.class_spell_ids.bard?.includes(spell.id)
    if (rulesetId !== 'dnd_5e_2014' || existing.has(spell.id) || rules.schools) return true
    // У некоторых заклинаний самой PHB список классов расширен поздними
    // книгами. В исходных данных такие классы идут с пометкой «(TCE)».
    const { sourceBooks, sourceClasses } = spell
    return sourceBooks?.some((book) => book.toLowerCase() === "player's handbook")
      && (sourceClasses?.includes(PHB_SPELL_CLASS[rules.classKey]) || (Array.isArray(expanded) && expanded.includes(spell.id))
        || (spell.level > 0 && rules.secrets?.pending.some((cap) => spell.level <= cap)))
  })
  const byId = new Map(available.map((spell) => [spell.id, spell]))
  const bardSpell = (id: string) => policy ? policy.class_spell_ids.bard?.includes(id) : byId.get(id)?.sourceClasses?.includes('бард')
  const rank = (id: string) => {
    const support = byId.get(id)?.mechanicsSupport
    return support === 'verified' ? 0 : support === 'partial' ? 1 : 2
  }
  const pick = (pool: string[], count: number) => shuffled(pool, random).sort((left, right) => rank(left) - rank(right)).slice(0, Math.max(0, count))
  const known = [...new Set(player.knownSpellIds ?? [])].filter((id) => byId.has(id))
  const prepared = [...new Set(player.preparedSpellIds ?? [])].filter((id) => byId.has(id))
  const levelOf = (id: string) => byId.get(id)?.level ?? 0

  const cantrips = known.filter((id) => levelOf(id) === 0).slice(0, rules.cantrips)
  if (rules.classKey === 'rogue' && !cantrips.includes('mage-hand')) {
    if (!byId.has('mage-hand')) throw new Error('В каталоге нет обязательного заговора «Волшебная рука». Откройте создание героя заново.')
    cantrips.push('mage-hand')
  }
  const nextCantrips = [...cantrips, ...pick(available.filter((spell) => spell.level === 0 && !cantrips.includes(spell.id)).map((spell) => spell.id), rules.cantrips - cantrips.length)]

  // Тайный арканум колдуна (6-й круг) — не известное заклинание.
  const leveledPool = available.filter((spell) => spell.level > 0 && (rules.classKey !== 'warlock' || spell.level <= 5)).map((spell) => spell.id)
  const knownLeveled = known.filter((id) => levelOf(id) > 0)
  const knownTarget = rules.mode === 'known' ? rules.spellsKnown : rules.mode === 'spellbook' ? rules.spellbookMinimum : knownLeveled.length
  const keptLeveled = knownLeveled.slice(0, knownTarget)
  // Новое известное заклинание уровня берётся из старшего доступного круга:
  // иначе выбор первого уровня сохранялся до седьмого, и случайный чародей
  // 7-го уровня не знал ни одного заклинания 3–4 круга при полных ячейках
  // (вечер вдвоём, 2026-12-05). Исполнимые карточки по-прежнему впереди.
  const pickLeveled = (pool: string[], count: number) => shuffled(pool, random)
    .sort((left, right) => Number(rank(left) === 2) - Number(rank(right) === 2) || levelOf(right) - levelOf(left) || rank(left) - rank(right))
    .slice(0, Math.max(0, count))
  const inSchool = (id: string) => !rules.schools || rules.schools.includes(byId.get(id)?.school ?? '')
  let free = (rules.unrestricted ?? 0) - keptLeveled.filter((id) => !inSchool(id)).length
  const ordered = pickLeveled(leveledPool.filter((id) => !keptLeveled.includes(id)), leveledPool.length)
  const nextLeveled = [...keptLeveled]
  for (const cap of rules.secrets?.pending ?? []) {
    if (nextLeveled.length >= knownTarget) break
    const secret = ordered.find((id) => !nextLeveled.includes(id) && levelOf(id) <= cap && !bardSpell(id) && rank(id) < 2)
    if (secret) nextLeveled.push(secret)
  }
  for (const id of ordered) {
    if (nextLeveled.length >= knownTarget) break
    if (rules.secrets && !bardSpell(id)) continue
    if (!inSchool(id)) {
      if (free <= 0) continue
      free -= 1
    }
    nextLeveled.push(id)
  }
  const nextKnown = [...nextCantrips, ...nextLeveled]

  const preparePool = rules.mode === 'prepared' ? leveledPool : rules.mode === 'spellbook' ? nextLeveled : []
  const keptPrepared = prepared.filter((id) => preparePool.includes(id)).slice(0, rules.preparedLimit)
  const nextPrepared = [...keptPrepared, ...pick(preparePool.filter((id) => !keptPrepared.includes(id)), rules.preparedLimit - keptPrepared.length)]

  if (sameSet(nextKnown, player.knownSpellIds ?? []) && sameSet(nextPrepared, player.preparedSpellIds ?? [])) return null
  return { command_type: 'SetSpellSelections', actor_id: player.id, known_spell_ids: nextKnown, prepared_spell_ids: nextPrepared }
}

/**
 * Следующая команда случайной подготовки героя до `targetLevel` или `null`,
 * когда всё сделано. Вызывать заново после каждого ответа сервера: выбор
 * строится по свежему листу, поэтому повтор после сбоя продолжает с того
 * места, где подготовка остановилась.
 */
export function nextRandomAdvancementCommand(player: Player, targetLevel: number, rulesetId = 'srd_5_2_1', random: Random = Math.random, policy?: CatalogPolicy): RandomAdvancementCommand | null {
  const choices = choicesCommand(player, random, !policy && rulesetId === 'dnd_5e_2014', policy)
  if (choices) return choices
  const spells = spellsCommand(player, rulesetId, random, policy)
  if (spells) return spells
  const level = Math.max(1, Number(player.level) || 1)
  if (player.characterSetupStage === 'leveling' && level < targetLevel) return { command_type: 'LevelUp', actor_id: player.id, expected_level: level }
  return null
}
