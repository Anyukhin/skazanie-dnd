import buildRules from '../data/dndsu-class-build-rules-1-12.json'
import type { CatalogPolicy, CombatAction, Player } from './types'
import { classFeatureCatalogFor, playerClassKey } from './combat-actions'

export type DndSkill = { id: string; name: string; ability: keyof Player['abilities'] }
export type ClassSkillRule = { classKey: string; choiceCount: number; skills: string[]; sourceUrl: string }
export type FeatureChoiceOption = { id: string; name: string; minimumLevel?: number }
export type FeatureChoiceGroup = { id: string; classKey: string; subclass?: string; name: string; unlockLevel: number; countsByLevel: Record<string, number>; options: FeatureChoiceOption[] }

const skills = new Map((buildRules.skills as DndSkill[]).map((entry) => [entry.id, entry]))
const classRules = new Map((buildRules.classes as ClassSkillRule[]).map((entry) => [entry.classKey, entry]))
const featureGroups = buildRules.featureChoiceGroups as unknown as FeatureChoiceGroup[]
const normalizedName = (value?: string | null) => String(value ?? '').toLocaleLowerCase('ru').replace(/ё/gu, 'е').replace(/[^a-zа-я0-9]+/giu, ' ').trim()

export function classSkillRulesFor(player?: Player) {
  const classKey = playerClassKey(player)
  const rule = classKey ? classRules.get(classKey) : undefined
  if (!rule) return null
  return {
    ...rule,
    options: rule.skills.map((id) => skills.get(id)).filter((entry): entry is DndSkill => Boolean(entry)),
  }
}

export function featureChoiceGroupsFor(player?: Player, policy?: CatalogPolicy) {
  const classKey = playerClassKey(player)
  const level = Math.max(1, Math.min(12, Number(player?.level) || 1))
  const subclass = normalizedName(player?.subclass)
  return featureGroups
    .filter((group) => group.classKey === classKey && level >= group.unlockLevel && (!group.subclass || normalizedName(group.subclass) === subclass))
    .map((group) => ({
      ...structuredClone(policy ? { ...group, options: group.options.filter((option) => policy.feature_ids.includes(option.id)) } : group),
      choiceCount: player?.subclassProgressionVersion === 1 && level >= 10 && subclass === 'чемпион' && group.id === 'fighter-fighting-style'
        ? 2 : Number(Object.entries(group.countsByLevel).sort(([left], [right]) => Number(right) - Number(left)).find(([minimum]) => level >= Number(minimum))?.[1] ?? 0),
    }))
}

export function normalizedSelectedFeatures(player?: Player, policy?: CatalogPolicy) {
  const selected = new Set(player?.selectedFeatureIds ?? [])
  return featureChoiceGroupsFor(player, policy).flatMap((group) => group.options.filter((option) => selected.has(option.id)).slice(0, group.choiceCount).map((option) => option.id))
}

// В справочнике и на сервере одно умение иногда названо по-разному.
// Статус и описание уже выданного действия берём только из проекции.
const actionAliases: Record<string, string> = {
  'monk-postup-vetra': 'step-of-the-wind',
  'monk-uskorennoe-istselenie': 'quickened-healing',
}

export function developmentActions(player: Player, rulesetId?: string, policy?: CatalogPolicy) {
  const projection = (player.combatActions ?? []).filter(action => action.category === 'class')
  const ids = new Set(projection.map(action => action.id))
  const projected = projection.filter(action => !ids.has(actionAliases[action.id]))
  const names = new Set(projected.map(action => normalizedName(action.name)))
  const reference = classFeatureCatalogFor(player, true, rulesetId, policy)
    .filter(action => !ids.has(action.id) && !ids.has(actionAliases[action.id]) && !names.has(normalizedName(action.name)))
  return [
    ...projected.map((action: CombatAction) => ({ action, projected: true })),
    ...reference.map((action: CombatAction) => ({ action, projected: false })),
  ]
}

export function abilityIncreaseCommand(points: string[]) {
  return points.length === 2 && points[0] === points[1] ? [points[0]] : points
}
