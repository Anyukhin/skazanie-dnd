import { useEffect, useMemo, useRef, type MutableRefObject } from 'react'
import { CircleAlert } from 'lucide-react'
import { refusalAnchorFresh, refusalBubblePosition, REFUSAL_LIFETIME_MS, type RefusalAnchor } from './action-refusal-rules'

/**
 * Отказ сервера по действию — рядом с местом действия.
 *
 * Игрок нажал клетку, плитку панели или дверь, сервер отказал: причина
 * всплывает там, куда смотрит игрок, и уходит сама. Текст причины не
 * переписывается — его формулирует сервер (`tacticalError`). Если игрок не
 * нажимал ничего на игровом поле недавно (отказ пришёл сам), причина идёт
 * в общую ленту тостов, как прежде (`ErrorToasts`).
 */

/** Последнее нажатие на игровом поле: указатель или клавиша на кнопке. */
export function useActionAnchor(scopeSelector = '.game-area'): MutableRefObject<RefusalAnchor | null> {
  const anchor = useRef<RefusalAnchor | null>(null)
  useEffect(() => {
    if (typeof document === 'undefined') return
    const inScope = (target: EventTarget | null) => target instanceof Element && Boolean(target.closest(scopeSelector))
    const onPointer = (event: PointerEvent) => {
      if (!inScope(event.target)) return
      anchor.current = { x: event.clientX, y: event.clientY, at: performance.now() }
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Enter' && event.key !== ' ') return
      const target = document.activeElement
      if (!inScope(target) || !(target instanceof HTMLElement)) return
      const rect = target.getBoundingClientRect()
      anchor.current = { x: rect.left + rect.width / 2, y: rect.top, at: performance.now() }
    }
    document.addEventListener('pointerdown', onPointer, true)
    document.addEventListener('keydown', onKey, true)
    return () => {
      document.removeEventListener('pointerdown', onPointer, true)
      document.removeEventListener('keydown', onKey, true)
    }
  }, [scopeSelector])
  return anchor
}

/**
 * Где показать отказ: место недавнего нажатия или `null`, если отказ пришёл
 * без нажатия. Решение принимается при смене текста — синхронно, чтобы
 * лента тостов в том же кадре его не продублировала.
 */
export function useRefusalPlacement(error: string | null | undefined, anchor: MutableRefObject<RefusalAnchor | null>): RefusalAnchor | null {
  return useMemo(() => {
    if (!error) return null
    const current = anchor.current
    if (!current || !refusalAnchorFresh(current, performance.now())) return null
    return { ...current }
  // Ref читается в момент смены текста отказа — это и есть «где нажали».
  }, [error])
}

export function ActionRefusal({ text, anchor, onDismiss }: {
  text: string | null | undefined
  anchor: RefusalAnchor | null
  onDismiss: () => void
}) {
  const dismiss = useRef(onDismiss)
  dismiss.current = onDismiss
  useEffect(() => {
    if (!text || !anchor) return
    const timer = window.setTimeout(() => dismiss.current(), REFUSAL_LIFETIME_MS)
    return () => window.clearTimeout(timer)
  }, [text, anchor])
  if (!text || !anchor) return null
  const position = refusalBubblePosition(anchor, {
    width: typeof window === 'undefined' ? 1280 : window.innerWidth,
    height: typeof window === 'undefined' ? 720 : window.innerHeight,
  })
  return <div
    className={`action-refusal${position.below ? ' below' : ''}`}
    role="alert"
    style={{ left: position.left, top: position.top }}
    onPointerDown={(event) => { event.stopPropagation(); dismiss.current() }}
  >
    <CircleAlert size={14} aria-hidden="true" />
    <span>{text}</span>
  </div>
}
