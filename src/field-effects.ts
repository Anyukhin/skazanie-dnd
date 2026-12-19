import { toWorld } from '../tools/open-world/world-space'
import type { CombatAnimationCue } from './combat-animation'
import type { BattleEvent, GameState, WorldSpellPoint } from './types'

export type FieldEffect = {
  eventId: string
  actorId: string
  id: string
  from: WorldSpellPoint
  to: WorldSpellPoint
  radiusFeet: number
  strike?: Extract<CombatAnimationCue, { kind: 'strike' }>
  damage?: (WorldSpellPoint & { amount: number })[]
}

function strikeDurationMs(kind: BattleEvent['attackKind']) {
  return kind === 'ranged' || kind === 'thrown' ? 1050 : 820
}

export function fieldStrikeDelay(kind: BattleEvent['attackKind'], reduced: boolean) {
  const contact = kind === 'ranged' || kind === 'thrown' ? .72 : .3
  return contact * (reduced ? .18 : strikeDurationMs(kind) / 1000)
}

export function fieldDurationMs(id: string): number {
  return id === 'fireball' ? 2400 : 1820
}

// Доля эффекта до удара. Совпадение с расписанием combatAudio проверяет тест.
export function fieldContact(id: string): number {
  return id === 'fireball' ? .56 : id === 'shatter' ? .36 : .72
}

function point(p?: WorldSpellPoint): p is WorldSpellPoint {
  return !!p && Number.isFinite(p.x) && Number.isFinite(p.z) && (p.floor === 0 || p.floor === 1)
}

function cast(entry: BattleEvent): FieldEffect | undefined {
  const { id, actorId, spellId, worldFrom: from, worldTo: to, radiusFeet } = entry
  if ('noEffectReason' in entry && entry.noEffectReason) return
  if (entry.worldCast !== true || entry.countered || entry.blocked || !id || !actorId ||
      !spellId || !['fireball', 'shatter', 'circle-of-death'].includes(spellId) ||
      !point(from) || !point(to) || from.floor !== to.floor ||
      !radiusFeet || !Number.isFinite(radiusFeet) || radiusFeet <= 0) return
  return { eventId: id, actorId, id: spellId, from, to, radiusFeet }
}

function addDamage(event: FieldEffect, at: WorldSpellPoint, amount: number) {
  if (!point(at) || at.floor !== event.to.floor || !(amount > 0) || !Number.isFinite(amount)) return
  const [tx, tz] = toWorld(at.x, at.z)
  const [cx, cz] = toWorld(event.to.x, event.to.z)
  if (Math.hypot(tx - cx, tz - cz) > event.radiusFeet * .3048 + 1e-6) return
  event.damage ??= []
  event.damage.push({ x: at.x, z: at.z, floor: at.floor, amount })
}

export function fieldEffects(state: GameState): FieldEffect[] {
  const effects: FieldEffect[] = []
  let current: FieldEffect | undefined
  let turn: number | undefined
  // Журнал дополняется с конца. Новое применение закрывает предыдущее даже при отмене.
  for (const entry of state.battleLog ?? []) {
    if (entry.type === 'attack' && entry.worldWeapon) {
      current = undefined
      const { id, actorId, targetId, attackKind, worldFrom: from, worldTo: to, roll, damage } = entry
      if (!id || !actorId || !targetId || !point(from) || !point(to) || from.floor !== to.floor ||
          typeof roll?.hit !== 'boolean' || entry.blocked || entry.countered) continue
      const amount = roll.hit && damage && Number.isFinite(damage) && damage > 0 ? damage : null
      const strike: NonNullable<FieldEffect['strike']> = {
        id: id + ':strike', kind: 'strike', actorId, targetId, attackKind, hit: roll.hit, amount,
        durationMs: strikeDurationMs(attackKind),
      }
      effects.push({ eventId: id, actorId, id: 'weapon', from, to, radiusFeet: 0, strike,
        damage: amount ? [{ ...to, amount }] : undefined })
      continue
    }
    if (entry.type === 'spell') {
      current = cast(entry)
      turn = entry.sceneTurn
      if (current) {
        effects.push(current)
        // Для погибшего жителя позиция доступна в самом событии удара.
        for (const hit of entry.worldHits ?? []) {
          if (!hit.residentId || !hit.position || (hit.position.location_id && hit.position.location_id !== state.scene.location_id)) continue
          addDamage(current, hit.position, hit.damage)
        }
      }
      continue
    }
    if (!current || (entry.type !== 'spell-save' && entry.type !== 'spell-damage') ||
        entry.sceneTurn !== turn || entry.actorId !== current.actorId || entry.spellId !== current.id ||
        entry.blocked || entry.countered || !entry.targetId ||
        !entry.damage || !Number.isFinite(entry.damage) || entry.damage <= 0) continue
    const world = state.mechanics?.positions?.[entry.targetId]?.world
    if (!world || world.location_id !== state.scene.location_id) continue
    // Позиция в проекции могла уже измениться. Не ставим число за пределами взрыва.
    const { x, z, floor = 0 } = world
    addDamage(current, { x, z, floor }, entry.damage)
  }
  return effects
}

export function fieldSound(event: FieldEffect): CombatAnimationCue {
  if (event.strike) return event.strike
  return {
    id: event.eventId + ':burst', kind: 'burst', actorId: event.actorId, targetIds: [],
    spellId: event.id, school: event.id === 'circle-of-death' ? 'necromancy' : 'evocation',
    damageType: event.id === 'fireball' ? 'fire' : event.id === 'shatter' ? 'thunder' : 'necrotic',
    origin: { x: event.from.x, y: event.from.z }, center: { x: event.to.x, y: event.to.z },
    shape: 'sphere', originMode: 'point', sizeFeet: event.radiusFeet, durationMs: fieldDurationMs(event.id),
  }
}
