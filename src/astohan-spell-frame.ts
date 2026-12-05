import type { BoardPoint } from './combat-animation'
import type { SpellEffectActor } from './spell-effects'

export function spellActorsForAnimationFrame(
  actors: readonly SpellEffectActor[],
  ghostIds: readonly string[],
  drawnCenters: ReadonlyMap<string, BoardPoint>,
): SpellEffectActor[] {
  return actors.flatMap((actor) => {
    const displayCenter = drawnCenters.get(actor.id)
    if (displayCenter) return [{ ...actor, displayCenter }]
    return ghostIds.includes(actor.id) ? [] : [actor]
  })
}
