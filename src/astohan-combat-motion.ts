import type { BoardPoint, SpellAnimationCue } from './combat-animation'

const CAST_GESTURE_SHARE = .2
const clampProgress = (progress: number) => Math.max(0, Math.min(1, progress || 0))

// При ускорении очереди плавно убираем длинный замах и замедление на краях.
// Так у короткой реплики остаётся время на сам эффект.
function fullTempo(cue: SpellAnimationCue) {
  return cue.motion === 'reduced' ? 0 : clampProgress((cue.durationMs - 1000) / 600)
}

// Сила набирается постепенно, середина проходит быстрее, след медленно гаснет.
// Обе половины имеют одинаковую скорость в точке встречи. Обратная степень
// даёт точное время кадра, по которому назначается звук.
function easePhase(value: number, power: number) {
  return value < .5 ? .5 * (2 * value) ** power : 1 - .5 * (2 * (1 - value)) ** power
}

export function spellEffectFrame(cue: SpellAnimationCue, progress: number) {
  return easePhase(clampProgress(progress), 1 + .5 * fullTempo(cue))
}

export function spellEffectTime(cue: SpellAnimationCue, frame: number) {
  return easePhase(clampProgress(frame), 1 / (1 + .5 * fullTempo(cue)))
}

/** Видим только два положения переноса. Во время между ними есть след
 * заклинания, но у фигуры нет промежуточного положения на клетках. */
export function teleportFigureFrame(cue: Extract<SpellAnimationCue, { kind: 'channel' }>, phase: number, reduced = cue.motion === 'reduced') {
  if (reduced) return { position: cue.position, alpha: 1 }
  if (phase < .4) return { position: cue.from, alpha: clampProgress((.4 - phase) / .16) }
  if (phase < .6) return { position: undefined, alpha: 0 }
  return { position: cue.position, alpha: clampProgress((phase - .6) / .14) }
}

/** Моменты вылета и прибытия в цикле эффекта, общие для обеих досок и записи. */
export function spellProjectileTiming(spellId: string, index = 0, count = 1) {
  if (spellId === 'magic-missile') {
    const lane = index / Math.max(1, count)
    return { launch: .04 + .2 * lane, arrival: .46 + .26 * lane }
  }
  if (spellId === 'fire-bolt') return { launch: .05 + index * .05, arrival: .45 + index * .05 }
  if (spellId === 'guiding-bolt') return { launch: .06 + index * .05, arrival: .32 + index * .05 }
  return { launch: .025 + index * .025, arrival: .665 + index * .025 }
}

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
  const gestureMs = 120 + 300 * fullTempo(cue)
  return Math.min(CAST_GESTURE_SHARE, gestureMs / Math.max(1, cue.durationMs))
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
    : { poseProgress: null, effectProgress: reduced ? frame : spellEffectFrame(cue, (frame - gesture) / (1 - gesture)) }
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
