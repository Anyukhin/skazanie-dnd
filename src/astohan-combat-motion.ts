import type { BoardPoint, SpellAnimationCue } from './combat-animation'

const CAST_GESTURE_SHARE = .2
const CAST_GESTURE_MS = 120
const clampProgress = (progress: number) => Math.max(0, Math.min(1, progress || 0))

/** Доля такта до появления эффекта. Общая для позы 3D и звука. */
export function combatCastGestureShare(cue: SpellAnimationCue, reduced = cue.motion === 'reduced') {
  // Область существа, пассивная аура и отголосок Громового шага
  // используют те же эффекты, но у них нет собственного жеста.
  if (reduced || !cue.spellId || cue.spellId === 'monster-area'
    || (cue.kind === 'aura' && (cue.auraType === 'concentration' || !cue.active || cue.spellId === 'paladin-aura-of-protection'))
    || (cue.kind === 'burst' && cue.presentationPhase === 'departure')
    || (cue.kind === 'channel' && cue.channelType === 'teleport' && cue.presentationPhase === 'arrival' && !cue.from)) {
    return 0
  }
  return Math.min(CAST_GESTURE_SHARE, CAST_GESTURE_MS / Math.max(1, cue.durationMs))
}

/** Жест занимает начало уже отведённого такта. Остаток проходит полный цикл эффекта. */
export function combatCastFrame(
  cue: SpellAnimationCue,
  progress: number,
  reduced = cue.motion === 'reduced',
): { poseProgress: number | null; effectProgress: number | null } {
  const frame = clampProgress(progress)
  const gesture = combatCastGestureShare(cue, reduced)
  return frame < gesture
    ? { poseProgress: frame / gesture, effectProgress: null }
    : { poseProgress: null, effectProgress: (frame - gesture) / (1 - gesture) }
}

/** Смещение в клетках и наклон в радианах в сторону от видимого источника удара. */
export function combatHitReaction(
  from: BoardPoint | undefined,
  to: BoardPoint | undefined,
  progress: number,
  critical = false,
): { x: number; y: number; lean: number } {
  const frame = clampProgress(progress)
  if (!from || !to || frame === 0 || frame === 1) return { x: 0, y: 0, lean: 0 }
  const dx = to.x - from.x, dy = to.y - from.y
  const distance = Math.hypot(dx, dy)
  if (!Number.isFinite(distance) || distance === 0) return { x: 0, y: 0, lean: 0 }
  // Пик приходится на первую пятую реакции, затем смещение плавно затухает.
  const peak = .2
  const recoil = (frame / peak) * ((1 - frame) / (1 - peak)) ** 4
  const offset = (critical ? .28 : .16) * recoil
  return { x: dx / distance * offset, y: dy / distance * offset, lean: (critical ? .24 : .13) * recoil }
}

/** Промах уводит стоящую цель вбок от линии удара и возвращает в её клетку. */
export function combatDodgeReaction(from: BoardPoint, to: BoardPoint, progress: number, contact: number, side: -1 | 1) {
  const dx = to.x - from.x, dy = to.y - from.y
  const length = Math.hypot(dx, dy)
  const frame = clampProgress((progress - contact + .14) / .5)
  if (!length || frame === 0 || frame === 1) return { x: 0, y: 0, lean: 0 }
  const sway = Math.sin(frame * Math.PI)
  const sideways = .22 * side * sway, backwards = .1 * sway
  return {
    x: (-dy / length) * sideways + (dx / length) * backwards,
    y: (dx / length) * sideways + (dy / length) * backwards,
    lean: .16 * sway,
  }
}
