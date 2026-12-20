import { DND_CLASS_OPTIONS, playerClassKey, subclassOptionsFor } from './combat-actions'
import { classSkillRulesFor, featureChoiceGroupsFor } from './character-progression'
import type { CatalogPolicy, DndClassKey, Player } from './types'

export type LevelClassChoice = {
  class_id: DndClassKey
  multiclass_skill?: string
  multiclass_instrument?: string
  multiclass_subclass?: string
  multiclass_features?: string[]
}

export function classIncreases(key?: string | null) {
  return key === 'fighter' ? [4, 6, 8, 12] : key === 'rogue' ? [4, 8, 10, 12] : [4, 8, 12]
}

export function improvementLevels(player: Player) {
  if (!player.classHistory?.length) return classIncreases(playerClassKey(player))
  const counts = new Map<DndClassKey, number>()
  return player.classHistory.flatMap((key, index) => {
    const level = (counts.get(key) ?? 0) + 1
    counts.set(key, level)
    return classIncreases(key).includes(level) ? [index + 1] : []
  })
}

export function classSheet(player: Player, key = playerClassKey(player)): Player {
  if (!key) return player
  const primary = key === playerClassKey(player)
  if (primary && !player.classLevels) return player
  const spells = player.classSpells?.[key]
  const levels = player.classHistory?.flatMap((id, i) => id === key ? [i + 1] : []) ?? []
  const remap = <T>(entries?: Record<string, T>) => Object.fromEntries(levels.flatMap((level, index) =>
    entries?.[level] ? [[index + 1, entries[level]]] : []))
  return {
    ...player, characterClass: key, level: player.classLevels?.[key] ?? 0,
    abilityScoreIncreases: remap(player.abilityScoreIncreases), levelFeats: remap(player.levelFeats),
    combatActions: player.combatActions?.filter(action =>
      (action as { classKey?: string }).classKey === key || action.id.startsWith(key + '-')),
    ...(!primary && {
      subclass: player.classSubclasses?.[key], selectedFeatureIds: player.classFeatures?.[key] ?? [],
      knownSpellIds: spells?.knownSpellIds ?? [], preparedSpellIds: spells?.preparedSpellIds ?? [],
      phbCreation: undefined, creationBenefits: undefined, bardSecrets: spells?.bardSecrets, subclassProgressionVersion: 1,
    }),
  }
}

export function setClassSpells(player: Player, key: DndClassKey | null, patch: Pick<Player, 'knownSpellIds' | 'preparedSpellIds'>): Player {
  if (!key || key === playerClassKey(player)) return { ...player, ...patch }
  const spells = player.classSpells?.[key] ?? { knownSpellIds: [], preparedSpellIds: [] }
  return { ...player, classSpells: { ...player.classSpells, [key]: { ...spells, ...patch } } }
}

export function levelClassPlan(player: Player, choice: LevelClassChoice, policy?: CatalogPolicy) {
  const key = choice.class_id
  const current = classSheet(player, key)
  const next = { ...current, level: current.level + 1, subclass: current.subclass || choice.multiclass_subclass }
  const option = DND_CLASS_OPTIONS.find(entry => entry.key === key)!
  const secondary = key !== playerClassKey(player)
  const subclassRequired = secondary && !current.subclass && next.level >= option.subclassLevel
  const subclasses = subclassRequired ? subclassOptionsFor(next, policy) : []
  const groups = secondary ? featureChoiceGroupsFor(next, policy) : []
  const skillsRequired = !current.level && ['bard', 'ranger', 'rogue'].includes(key)
  const known = new Set([player.classSkillProficiencies, player.creationSkillProficiencies,
    player.speciesSkillProficiencies, player.backgroundSkillProficiencies].flatMap(ids => ids ?? []).map(id => id.replaceAll('-', '_')))
  const skills = skillsRequired ? classSkillRulesFor(next)?.options.filter(skill => !known.has(skill.id.replaceAll('-', '_'))) ?? [] : []
  const selected = choice.multiclass_features ?? current.selectedFeatureIds ?? []
  const error = skillsRequired && !skills.some(skill => skill.id === choice.multiclass_skill) ? 'Выберите новый навык класса.'
    : !current.level && key === 'bard' && !choice.multiclass_instrument ? 'Выберите музыкальный инструмент.'
    : subclassRequired && !subclasses.some(entry => entry.name === next.subclass) ? 'Выберите подкласс нового класса.'
    : groups.some(group => group.options.filter(entry => selected.includes(entry.id)).length !== group.choiceCount) ? 'Завершите выбор умений нового класса.' : ''
  return { current, next, option, groups, skills, skillsRequired, subclasses, subclassRequired, selected, error,
    command: { ...choice, ...(groups.length ? { multiclass_features: selected } : {}) } }
}
