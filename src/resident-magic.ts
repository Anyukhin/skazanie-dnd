import { spellSlotAvailabilityFor, type GameState, type MemoryChoice, type MemoryEdit, type Player } from './types'

export type ResidentCast = { spellId: string; slotLevel: number; spellOption?: string; memory?: MemoryEdit }
export type ResidentMagic = {
  spells: { id: string; name: string; levels: number[]; reason?: string; supportNote?: string }[]
  minds: ResidentMagic['spells']
  events: MemoryChoice[]
  minutes: number
}

export function residentMagic(state: GameState, hero: Player): ResidentMagic {
  const mindIds = ['disguise-self', 'magic-mouth', 'detect-thoughts']
  const all = (hero.combatSpells ?? []).filter(spell =>
    ['modify-memory', 'remove-curse', 'greater-restoration', ...mindIds].includes(spell.id)
    && spell.prepared !== false && spell.mechanicsSupport !== 'heuristic' && spell.mechanicsSupport !== 'ruling-only'
  ).map(spell => {
    const slots = spellSlotAvailabilityFor(spell, state.mechanics?.resources?.[hero.id] ?? {})
    const levels = !slots.ready ? [] : slots.levels.length ? slots.levels : [slots.fixedLevel ?? spell.level]
    const reason = spell.componentAvailability?.available === false
      ? spell.componentAvailability.reason || 'Не хватает компонентов.'
      : !slots.ready ? 'Нет свободной ячейки.' : undefined
    return { id: spell.id, name: spell.name, levels, reason, supportNote: spell.supportNote }
  })
  const spells = all.filter(s => !mindIds.includes(s.id))
  return { spells, minds: all.filter(s => mindIds.includes(s.id)), events: spells.some(s => s.id === 'modify-memory') ? state.memoryChoices ?? [] : [],
    minutes: state.mechanics?.world_time?.elapsed_minutes ?? 0 }
}

export function memoryAge(now: number, when: number) {
  const age = Math.max(0, Math.floor(now - when))
  return age >= 1440 ? Math.floor(age / 1440) + ' дн. назад'
    : age >= 60 ? Math.floor(age / 60) + ' ч. назад' : age ? age + ' мин. назад' : 'Только что'
}
