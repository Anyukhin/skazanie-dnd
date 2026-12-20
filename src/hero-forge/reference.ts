import type { CatalogPolicy, Player } from '../types'
import { classFeatureCatalogFor, subclassOptionsFor } from '../combat-actions'
import { subclassActionNotes, subclassMilestonesFor } from '../subclass-milestones'
import { monkFeatureDescriptions } from '../subclass-descriptions'
import { canonicalHeroId } from './emblems'

export type BranchReference = {
  player?: Player
  rulesetId?: string
  policy?: CatalogPolicy
  classId?: string
}

export type BranchFeature = { level: number; name: string; description: string }

// Сравнение читает только справочник. Умения действующего героя могут принадлежать
// другой ветви, поэтому не подмешиваем сюда уже выданные действия и ресурсы.
export function branchFeatures(entry: { id: string; name: string }, context: BranchReference): BranchFeature[] {
  const { player, rulesetId, policy, classId } = context
  if (!player || rulesetId !== 'dnd_5e_2014' || entry.id.startsWith('2024-')) return []
  const candidate: Player = {
    ...player,
    characterClass: (classId ?? player.characterClass) as Player['characterClass'],
    subclass: entry.name,
  }
  const option = subclassOptionsFor(candidate, policy).find(item => item.id === canonicalHeroId(entry.id))
  if (!option) return []
  candidate.subclass = option.name
  const actions = classFeatureCatalogFor(candidate, true, rulesetId, policy)
    .filter(action => action.subclass === option.name)
    .map(action => ({
      level: action.minimumLevel ?? 1,
      name: /[А-ЯЁ]{2,}/u.test(action.name)
        ? action.name[0] + action.name.slice(1).toLocaleLowerCase('ru') : action.name,
      description: subclassActionNotes[action.id] || monkFeatureDescriptions[action.id] || action.description,
    }))
  return [...actions, ...subclassMilestonesFor(candidate, rulesetId, policy)]
    .filter(feature => feature.level >= 1 && feature.level <= 12)
    .sort((a, b) => a.level - b.level)
}
