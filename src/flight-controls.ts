import type { GameMechanics } from './types'

/** Доступное направление меняется вместе с проекцией после каждого шага. */
export function flightControls(mechanics: GameMechanics | undefined, actor: string) {
  const effects = mechanics?.conditions ?? {}
  return Object.entries(effects).flatMap(([target, conditions]) => {
    const remote = actor !== target
    const levitating = conditions.some(effect => effect.id === 'levitating' && effect.source_actor === actor)
    if (!levitating && (remote || !conditions.some(effect => effect.id === 'magic-flight'))) return []
    const height = mechanics?.positions?.[target]?.altitude_ft ?? 0
    const spent = mechanics?.combat?.action_economy?.[actor]?.levitation_spent ?? 0
    const step = remote ? 20 : 5
    return [true, false].map(up => {
      const next = Math.max(0, Math.min(60, height + (up ? step : -step)))
      const id = remote ? (up ? 'lift-higher' : 'lower-gently') : (up ? 'ascend' : 'descend')
      return { id, target, height, next, up, remote, step: Math.abs(next - height),
        disabled: next === height || (!remote && levitating && spent + step > 20) }
    })
  })
}
