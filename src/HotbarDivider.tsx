import { useRef, useState } from 'react'
import { viewerStorage } from './hud-parts'
import { hotbarLayout, resizeSections } from './hotbar-layout'

type Layout = ReturnType<typeof hotbarLayout>

export function useHotbarLayout(scope: string, counts: number[], rows: number, width: number, cell: number,
  previous?: { scope: string; convert: (old: unknown) => number[] | undefined }) {
  const key = 'skazanie-hotbar-widths:' + scope
  const [saved, setSaved] = useState<{ key: string; shares?: number[] }>({ key: '' })
  const [pages, setPages] = useState<Record<string, number>>({})
  if (saved.key !== key) {
    let shares
    try {
      const current = viewerStorage.get(key)
      if (current != null) shares = JSON.parse(current)
      else if (previous) shares = previous.convert(JSON.parse(viewerStorage.get('skazanie-hotbar-widths:' + previous.scope) ?? 'null'))
    } catch { /* Повреждённая настройка не мешает загрузить панель. */ }
    setSaved({ key, shares })
    setPages({})
  }
  const layout = hotbarLayout(counts, rows, width, cell, saved.shares)
  const update = (shares?: number[], persist = true) => {
    setSaved({ key, shares })
    if (!persist) return
    if (shares) viewerStorage.set(key, JSON.stringify(shares))
    else if (previous) viewerStorage.set(key, 'null')
    else viewerStorage.remove(key)
  }
  return {
    layout, update, pages,
    setPage: (id: string, page: number) => setPages(prev => ({ ...prev, [id]: page })),
  }
}

/** Захват указателя оставляет перетаскивание в пределах этой панели,
 * даже если указатель ушёл за край доски. */
export function HotbarDivider({ layout, index, label, update }: {
  layout: Layout; index: number; label: string
  update: (shares?: number[], persist?: boolean) => void
}) {
  const drag = useRef<{ x: number; layout: Layout } | null>(null)
  const left = layout[index - 1]
  const right = layout[index]
  const hint = 'Потяните или нажмите ← →. Двойной щелчок или Home вернёт исходную ширину секций.'
  return <span className="hotbar-section-divider" role="separator" aria-orientation="vertical" tabIndex={0}
    aria-label={label} title={hint}
    aria-valuemin={Math.round(left.min)} aria-valuemax={Math.round(left.size + right.size - right.min)}
    aria-valuenow={Math.round(left.size)} aria-valuetext={Math.round(left.size) + ' пикс.'}
    onDoubleClick={() => update()}
    onKeyDown={event => {
      if (event.key === 'Home' || event.key === 'Enter') update()
      else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') update(resizeSections(layout, index, event.key === 'ArrowLeft' ? -24 : 24))
      else return
      event.stopPropagation()
      event.preventDefault()
    }}
    onPointerDown={event => {
      if (!event.isPrimary || event.button !== 0) return
      event.currentTarget.setPointerCapture(event.pointerId)
      drag.current = { x: event.clientX, layout }
    }}
    onPointerMove={event => {
      if (event.isPrimary && drag.current) update(resizeSections(drag.current.layout, index, event.clientX - drag.current.x), false)
    }}
    onLostPointerCapture={event => {
      if (!event.isPrimary || !drag.current) return
      update(resizeSections(drag.current.layout, index, event.clientX - drag.current.x))
      drag.current = null
    }}
  />
}
