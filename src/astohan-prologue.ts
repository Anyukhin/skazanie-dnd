import { canShowAudience } from './astohan-council'
import { sceneTacticalMap } from './tactical-map-client'
import type { GameState } from './types'

export function canStartPrologue(state: GameState, heroId: string, seen: (key: string) => boolean, key: string) {
  return state.scene.turn === 1
    && (state.campaignConcept as { world_template_id?: string })?.world_template_id === 'astohan-plains'
    && !seen(key) && !seen('skazanie-audience:' + state.sessionCode + ':' + heroId)
    && canShowAudience(state, sceneTacticalMap(state.scene), heroId, false)
}

/** Первые строки видны сразу, последняя остаётся выше затемнения.
 * Темп чтения — около трёх слов в секунду. На узком экране ограничиваем скорость до 37,5 пикселя в секунду. */
export function prologueScroll(height: number, size: number) {
  const start = height - Math.min(115, height * .39)
  const distance = start - Math.min(height * .76 - size, (height - size) / 2)
  return { start, distance, duration: Math.max(57_000, distance * 1000 / 37.5) }
}
