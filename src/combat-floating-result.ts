import { attackOutcome, strikeImpactProgress, type CombatAnimationCue } from './combat-animation'

type Tone = 'damage' | 'crit' | 'heal' | 'miss' | 'condition'
type Result = { targetId: string; tone: Tone; text: string }
type Point = { x: number; y: number }

// Берём только величину разрешённого эффекта. Разность снимков ОЗ может
// включать другие события, а для части участников точные ОЗ вообще скрыты.
export function combatFloatingResult(cue: CombatAnimationCue, progress: number, effectProgress: number | null): Result | null {
  if (cue.kind === 'condition') {
    // Если локализации ещё нет, в label приходит техническое имя состояния.
    return /[а-яё]/iu.test(cue.label) ? { targetId: cue.targetId, tone: 'condition', text: cue.label } : null
  }
  if (cue.kind !== 'strike' && cue.kind !== 'impact' && cue.kind !== 'channel') return null
  const targetId = cue.targetId
  if (!targetId) return null
  let tone: Tone = 'damage'
  if (cue.kind === 'strike') {
    if (progress < strikeImpactProgress(cue)) return null
    const outcome = attackOutcome(cue)
    if (outcome === 'blocked') return { targetId, tone: 'miss', text: 'Блок' }
    if (outcome === 'miss') return { targetId, tone: 'miss', text: 'Промах' }
    if (outcome === 'critical') tone = 'crit'
  } else if (cue.kind === 'impact') {
    if (cue.tone === 'miss') return { targetId, tone: 'miss', text: 'Промах' }
    if (cue.tone === 'healing') tone = 'heal'
  } else {
    if (cue.channelType !== 'healing' || effectProgress == null) return null
    tone = 'heal'
  }
  if (cue.amount == null || !Number.isFinite(cue.amount) || cue.amount < 0) return null
  return { targetId, tone, text: (tone === 'heal' ? '+' : '') + cue.amount }
}

// Время чтения независимо от темпа игры. Несколько ударов могут завершиться
// за один такт анимации, особенно при включённом сокращении движения.
export function createCombatFloatingResults(parent: HTMLElement) {
  const entries = new Map<CombatAnimationCue, { node: HTMLElement; target: string; start: number; reduced: boolean; offset: number }>()
  let last: CombatAnimationCue | undefined
  function clear() {
    for (const entry of entries.values()) entry.node.remove()
    entries.clear()
    last = undefined
  }
  function show(cue: CombatAnimationCue, progress: number, phase: number | null, reduced: boolean, now: number, fixed = false) {
    if (!fixed && last === cue) return
    const result = combatFloatingResult(cue, progress, phase)
    if (fixed && (last !== cue || !result)) clear()
    if (!result || last === cue) return
    for (const [other, entry] of entries) {
      if (entry.target !== result.targetId) continue
      if (result.tone === 'condition') return
      if (other.kind === 'condition') {
        entry.node.remove()
        entries.delete(other)
      }
    }
    const node = parent.ownerDocument.createElement('span')
    node.className = 'board3d-floating-result'
    node.setAttribute('aria-hidden', 'true')
    node.dataset.tone = result.tone
    node.textContent = result.text
    entries.set(cue, { node, target: result.targetId, start: now, reduced, offset: 0 })
    last = cue
  }
  function draw(now: number, width: number, height: number, project: (id: string) => Point | undefined, fixed = false) {
    const placed: Point[] = []
    for (const [cue, entry] of entries) {
      const { node, target, start, reduced } = entry
      const t = fixed ? 0 : (now - start) / 1100
      const point = t < 1 ? project(target) : undefined
      if (!point) {
        node.remove()
        entries.delete(cue)
        continue
      }
      // Во время перевода камеры цель может оказаться в кадре чуть позже контакта.
      if (point.x < 0 || point.x > width || point.y < 0 || point.y > height) {
        node.remove()
        continue
      }
      const x = Math.max(40, Math.min(width - 40, point.x))
      const lift = reduced ? 0 : 26 * (1 - (1 - t) ** 2)
      const base = Math.max(40, point.y - lift)
      let y = base + entry.offset
      while (placed.some(p => Math.abs(x - p.x) < 92 && Math.abs(y - p.y) < 39)) y -= 41
      if (y < 40) {
        y = base + 41
        while (placed.some(p => Math.abs(x - p.x) < 92 && Math.abs(y - p.y) < 39)) y += 41
      }
      entry.offset = y - base
      placed.push({ x, y })
      node.style.left = x + 'px'
      node.style.top = y + 'px'
      node.style.opacity = String(reduced ? 1 : Math.min(1, (1 - t) * 4))
      if (!node.parentNode) parent.append(node)
    }
  }
  return { show, draw, clear, get visible() { return entries.size > 0 } }
}
