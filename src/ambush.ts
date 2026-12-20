import { hudMeasurements } from './world-combat-measures'
import type { Enemy, GameState, Player } from './types'

export type AmbushView = {
  state: GameState
  hero: Player
  party: Player[]
  distanceFeet?: (ally: Player, enemy: Enemy) => number
  targetId?: string
  itemId?: string | null
  eligible?: boolean
  spent?: boolean
  weaponRange?: number
  normalRange?: number
  ranged?: boolean
  attackReady?: boolean
}

const incapacitated = new Set(['unconscious', 'dead', 'stunned', 'paralyzed', 'petrified', 'incapacitated'])

export function ambushParty({ state, hero, party, distanceFeet }: AmbushView) {
  const positions = state.mechanics?.positions
  const here = positions?.[hero.id]?.world
  return state.players.filter(p => {
    if (p.id === hero.id) return true
    if (!party.some(member => member.id === p.id) || state.awaiting_departure?.includes(p.id)
      || (state.partyMemberIds && !state.partyMemberIds.includes(p.id))) return false
    const at = positions?.[p.id]
    if (distanceFeet) return Boolean(at?.combat_point || state.scene.cells.some(cell => cell.revealed && cell.x === p.x && cell.y === p.y))
    return Boolean(here && at?.world && here.location_id === state.scene.location_id &&
      here.location_id === at.world.location_id && (here.floor ?? 0) === (at.world.floor ?? 0)
      && [here.x, here.z, at.world.x, at.world.z].every(Number.isFinite))
  }).map(player => {
    const conditions = state.mechanics?.conditions?.[player.id] ?? []
    return {
      player,
      hidden: conditions.some(c => c.id === 'hidden'),
      invisible: conditions.some(c => c.id === 'invisible'),
      able: player.hp > 0 && !conditions.some(c => incapacitated.has(c.id)),
    }
  })
}

export function ambushAdvice(view: AmbushView, members = ambushParty(view)) {
  const { state, hero, itemId, targetId, distanceFeet, eligible, spent } = view
  if (hero.characterClass !== 'rogue' || state.ruleset_id !== 'dnd_5e_2014') return null
  if (!distanceFeet) return 'Нужны дальнобойное или фехтовальное оружие и преимущество либо союзник у цели без помехи.'
  if (spent) return 'Коварная атака уже нанесла урон в этом ходу.'
  if (!eligible || !itemId) return 'Выберите дальнобойное или фехтовальное оружие.'
  const target = state.enemies?.find(e => e.id === targetId && e.alive !== false)
  if (!target) return 'Выберите видимого противника.'
  const forecast = state.combatForecast?.actor_id === hero.id
    && state.combatForecast.targets[target.id]?.find(row => row.item_id === itemId)
  const ally = members.find(({ player, able }) => able && player.id !== hero.id && distanceFeet(player, target) <= 5)
  if (!forecast) {
    const { distance } = hudMeasurements(true)
    const gap = distanceFeet(hero, target)
    const { weaponRange, normalRange, ranged } = view
    const support = ally ? 'У цели помогает ' + ally.player.character + '.' : 'Без поддержки у цели нужно преимущество.'
    const check = 'Преимущество и помеху проверит сервер.'
    if (!weaponRange || !Number.isFinite(gap)) return support + ' ' + check
    const range = 'До цели ' + distance(gap) + '. '
    if (gap > weaponRange) return range + (ranged ? 'Предельная дальность ' : 'Досягаемость ') + distance(weaponRange)
      + '. Подойдите ближе или смените оружие. ' + support
    if (ranged && normalRange && gap > normalRange) return range + 'Дальше ' + distance(normalRange)
      + ' выстрел обычно идёт с помехой. ' + check
    return range + (ranged ? 'В пределах обычной дальности. ' : 'В пределах досягаемости. ')
      + support + ' ' + check
  }
  if (!forecast.in_range) return 'Цель недосягаема для этого оружия.'
  if (forecast.disadvantage) return 'Помеха мешает Коварной атаке. Сервер учитывает её даже при преимуществе.'
  const reason = forecast.advantage ? 'Есть преимущество' : ally ? 'Рядом с целью — ' + ally.player.character : null
  if (!reason) return 'Нужно преимущество или дееспособный союзник в пределах 1,52 м от цели. Прятаться необязательно.'
  return reason + '. Отметьте «Коварная атака» перед ударом. Дополнительный урон при попадании один раз за ход.'
}

export function hideTitle(view: AmbushView, hidden: boolean, reason?: string) {
  const members = ambushParty(view)
  const target = view.state.enemies?.find(e => e.id === view.targetId && e.alive !== false)
  const advice = ambushAdvice(view, members)
  const title = hidden ? 'Скрыт — атака оружием выдаст вас. В оранжевом секторе враг может заметить вас, в красной зоне заметит в упор. Свет и особые чувства учитывает сервер.' : 'Спрятаться (C) — проверка Ловкости (Скрытность). Выйдите из поля зрения ближайшего врага.'
  const party = members.filter(m => m.player.id !== view.hero.id && m.able)
    .map(m => m.player.character + (m.hidden ? ' — в засаде' : m.invisible ? ' — невидимость' : ' — на виду'))
  return [title, !hidden && reason, party.length && party.join(', ') + '.',
    advice && 'Коварная атака' + (target ? ' · ' + target.name : '') + '. ' + advice,
    advice && view.eligible && view.attackReady === false && 'Обычная атака уже недоступна.',
  ].filter(Boolean).join(' ')
}
