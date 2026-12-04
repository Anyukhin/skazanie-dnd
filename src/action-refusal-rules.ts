/**
 * Правила всплывающего отказа (`src/ActionRefusal.tsx`) без React: когда
 * нажатие ещё считается «местом действия» и где встаёт подпись.
 */

export type RefusalAnchor = { x: number; y: number; at: number }

/** Ответ на команду приходит за доли секунды; старое нажатие — уже не место действия. */
export const REFUSAL_ANCHOR_MAX_AGE_MS = 8_000
/** Сколько висит причина отказа у места действия. */
export const REFUSAL_LIFETIME_MS = 4_500
/** Половина наибольшей ширины подписи и отступ от края окна. */
const BUBBLE_HALF_WIDTH = 160
const EDGE_MARGIN = 12
/** Выше этой линии подписи не хватает места сверху — она встаёт под точкой. */
const BUBBLE_HEIGHT = 64

export function refusalAnchorFresh(anchor: RefusalAnchor | null | undefined, now: number): boolean {
  return Boolean(anchor) && now - anchor!.at >= 0 && now - anchor!.at <= REFUSAL_ANCHOR_MAX_AGE_MS
}

/**
 * Точка подписи: середина по горизонтали над местом нажатия, не ближе
 * `EDGE_MARGIN` к краю окна; у верхнего края — под местом нажатия.
 */
export function refusalBubblePosition(anchor: Pick<RefusalAnchor, 'x' | 'y'>, viewport: { width: number; height: number }) {
  const minLeft = BUBBLE_HALF_WIDTH + EDGE_MARGIN
  const maxLeft = Math.max(minLeft, viewport.width - BUBBLE_HALF_WIDTH - EDGE_MARGIN)
  const left = Math.round(Math.min(maxLeft, Math.max(minLeft, anchor.x)))
  const below = anchor.y < BUBBLE_HEIGHT + EDGE_MARGIN + 14
  const top = Math.round(below
    ? Math.min(viewport.height - BUBBLE_HEIGHT - EDGE_MARGIN, anchor.y + 18)
    : anchor.y - 14)
  return { left, top, below }
}
