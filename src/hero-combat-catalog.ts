import { fallbackCombatActions, fallbackCombatResources, spellSubclassLabels } from './combat-actions'
import { allCatalogCombatSpells, fallbackCombatSpells, fallbackSpellResources, type CatalogCombatSpell } from './combat-spells'
import type { CatalogPolicy, GameState, Player } from './types'

type CatalogRoom = Pick<GameState, 'ruleset_id' | 'catalog_policy_id'>

/** До загрузки справочника доступность уже определена самой комнатой. */
export function usesServerCatalog(state: CatalogRoom) {
  return state.ruleset_id === 'dnd_5e_2014' && state.catalog_policy_id != null
}

export function heroCombatCardsFor(state: CatalogRoom, hero?: Player) {
  const projectedSpells = hero?.combatSpells ?? []
  const actions = hero?.combatActions ?? []
  if (!hero || usesServerCatalog(state)) return { actions, spells: projectedSpells }

  // В старых снимках сервер мог передать решение о доступности без описания
  // компонентов. Дополняем описание, сохраняя решение из проекции.
  const fallbackSpells = fallbackCombatSpells(hero, state.ruleset_id)
  const fallbackSpellById = new Map(fallbackSpells.map((spell) => [spell.id, spell]))
  const spells = [...new Map([...fallbackSpells, ...projectedSpells].map((spell) => [spell.id, spell])).entries()]
    .map(([id, spell]) => {
      const fallback = fallbackSpellById.get(id)
      return fallback?.components && !spell.components ? { ...spell, components: fallback.components } : spell
    })
  return { actions: actions.length ? actions : fallbackCombatActions(hero), spells }
}

/** Справочник открывается отдельно от панели действий. Пока нет ответа
 * текущей комнаты, не подставляем расширенные списки из локальных данных. */
export function spellbookForRoom(state: CatalogRoom, heroSpells: CatalogCombatSpell[], policy?: CatalogPolicy, projected = heroSpells) {
  if (!usesServerCatalog(state)) return { hero: heroSpells, catalog: allCatalogCombatSpells(projected, state.ruleset_id) }
  const active = policy?.id === state.catalog_policy_id ? policy : undefined
  const subclasses = active && spellSubclassLabels(active)
  const classSpells = Object.entries(active?.class_spell_ids ?? {}).map(([key, ids]) => [key, new Set(ids)] as const)
  const readerCard = (spell: CatalogCombatSpell) => {
    const classes = classSpells.filter(([, ids]) => ids.has(spell.id)).map(([key]) => key)
    return {
      ...spell,
      classes,
      sourceClasses: classes,
      subclasses: (spell.subclasses ?? []).filter((name) => subclasses?.has(name.toLocaleLowerCase('ru'))),
    }
  }
  const hero = heroSpells.map(readerCard)
  if (!active) return { hero, catalog: hero }
  const allowed = new Set(active.spell_ids)
  const catalog = allCatalogCombatSpells(projected, state.ruleset_id).filter((spell) => allowed.has(spell.id)).map(readerCard)
  return { hero, catalog }
}

/** Пустая карта ресурсов тоже является ответом сервера. */
export function heroResourcesFor(
  state: GameState,
  actorId: string,
  player?: Player | null,
): Record<string, { current: number; max: number }> {
  const resources = state.mechanics?.resources
  if (resources && Object.hasOwn(resources, actorId)) return resources[actorId] ?? {}
  if (usesServerCatalog(state)) return {}
  const fallbackPlayer = player ?? undefined
  return { ...fallbackCombatResources(fallbackPlayer), ...fallbackSpellResources(fallbackPlayer) }
}
