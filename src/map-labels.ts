import { useLayoutEffect, useRef } from 'react'

type Rect = Pick<DOMRect, 'left' | 'top' | 'right' | 'bottom'>

function offset(box: Rect, dx: number, dy: number) {
  return { left: box.left + dx, right: box.right + dx, top: box.top + dy, bottom: box.bottom + dy }
}

/** Сначала пробуем заданную картографом позицию, затем свободное место
 * над точкой или рядом с ней. Все размеры измерены после масштабирования SVG. */
export function labelOffset(box: Rect, bounds: Rect, occupied: Rect[], district: boolean) {
  const height = box.bottom - box.top
  const gap = Math.max(2, height * .24)
  const step = height + 2 * gap
  const lifts = district ? [0, -1, 1, -2, 2, -3, 3] : [0, .5, -2.5, 1, -3, 1.5]
  for (const lift of lifts) {
    const dy = step * lift
    for (const shift of [0, -.25, .25, -.45, .45]) {
      const dx = Math.max(bounds.left + gap - box.left, Math.min(bounds.right - gap - box.right, (box.right - box.left) * shift))
      const candidate = offset(box, dx, dy)
      if (candidate.top < bounds.top + gap || candidate.bottom > bounds.bottom - gap) continue
      if (occupied.some((other) => candidate.left < other.right + gap && candidate.right > other.left - gap
        && candidate.top < other.bottom + gap && candidate.bottom > other.top - gap)) continue
      return { dx, dy, rect: candidate }
    }
  }
  return null
}

/** Только подписи видимых точек. Координаты, области нажатия и пути неизменны. */
export function useMapLabels() {
  const ref = useRef<SVGSVGElement>(null)
  useLayoutEffect(() => {
    const svg = ref.current
    if (!svg) return
    const layout = () => {
      const scale = svg.getScreenCTM()?.a
      if (!scale) return
      const bounds = svg.getBoundingClientRect()
      const occupied: Rect[] = Array.from(svg.querySelectorAll('.location-ring,.location-symbol,.party-pin,.city-place-ring,.compass-rose'),
        (node) => node.getBoundingClientRect())
      occupied.push(...Array.from(svg.parentElement!.querySelectorAll('.world-map-tools,.world-map-legend,.city-overview-legend'),
        (node) => node.getBoundingClientRect()))
      const labels = [
        ...Array.from(svg.querySelectorAll<SVGTextElement>('.location-label,.city-place-label')),
        ...Array.from(svg.querySelectorAll<SVGTextElement>('.city-district-label,.world-region-label')),
      ]
      for (const label of labels) label.removeAttribute('transform')
      const boxes = labels.map((label) => {
        const marker = label.parentElement?.querySelector('.city-place-ring,.location-ring,.location-symbol')
        return { box: label.getBoundingClientRect(), anchor: marker?.getBoundingClientRect() }
      })
      labels.forEach((label, index) => {
        const { box, anchor = box } = boxes[index]
        const district = label.matches('.city-district-label,.world-region-label')
        const outside = anchor.right < bounds.left || anchor.left > bounds.right || anchor.bottom < bounds.top || anchor.top > bounds.bottom
        const result = outside ? null : labelOffset(box, bounds, occupied, district)
        label.style.visibility = result ? '' : 'hidden'
        if (!result) return
        label.setAttribute('transform', `translate(${result.dx / scale} ${result.dy / scale})`)
        occupied.push(result.rect)
      })
    }
    layout()
    const observer = new ResizeObserver(layout)
    observer.observe(svg)
    document.fonts.addEventListener('loadingdone', layout)
    return () => {
      observer.disconnect()
      document.fonts.removeEventListener('loadingdone', layout)
    }
  })
  return ref
}
