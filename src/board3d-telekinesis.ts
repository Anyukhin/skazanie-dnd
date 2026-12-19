import type { Board3DPropPickTarget } from './board3d-scene'
import type { TacticalMap } from './types'
import { revealedAt } from './tactical-map-client'

type Cell = { x: number; y: number }
export type CarryObject = (propId: string, to: Cell) => void

/** Модель движется только в предпросмотре. До ответа сервера возвращаем
 * её на исходное место, в том числе при отмене или потере захвата мыши. */
export function attachTelekinesis(canvas: HTMLCanvasElement, source: {
  action: () => CarryObject | undefined
  map: () => TacticalMap | null | undefined
  cell: (event: PointerEvent) => Cell | null
  target: () => Board3DPropPickTarget | null
  redraw: () => void
}) {
  type Grip = { id: number; prop: Board3DPropPickTarget; origin: Cell; reset: () => void }
  let grip: Grip | undefined
  const reset = () => {
    const active = grip
    grip = undefined
    if (active) {
      active.reset()
      if (canvas.hasPointerCapture(active.id)) canvas.releasePointerCapture(active.id)
      source.redraw()
    }
    canvas.style.removeProperty('cursor')
  }
  const stop = (event: PointerEvent) => {
    event.preventDefault()
    event.stopImmediatePropagation()
  }
  const start = (event: PointerEvent) => {
    if (!source.action() || event.button !== 0 || grip) return
    const map = source.map()
    const cell = source.cell(event)
    const hit = source.target()
    const prop = map?.props.find(p => p.id === hit?.propId)
    if (!cell || !hit || !prop?.looseWeightLb || !map || !revealedAt(map, Math.floor(prop.x), Math.floor(prop.y))) return
    stop(event)
    canvas.setPointerCapture(event.pointerId)
    const position = hit.object.position.clone()
    grip = { id: event.pointerId, prop: hit, origin: { x: Math.floor(prop.x), y: Math.floor(prop.y) }, reset: () => hit.object.position.copy(position) }
    hit.object.position.y += .55
    canvas.style.setProperty('cursor', 'grabbing', 'important')
    source.redraw()
  }
  const move = (event: PointerEvent) => {
    if (!source.action()) { if (grip) reset(); return }
    if (!grip) {
      canvas.style.setProperty('cursor', 'grab', 'important')
      return
    }
    if (event.pointerId !== grip.id) return
    stop(event)
    const cell = source.cell(event)
    const map = source.map()
    if (!cell || !map || !revealedAt(map, cell.x, cell.y)) return
    grip.reset()
    grip.prop.object.position.x += cell.x - grip.origin.x
    grip.prop.object.position.z += cell.y - grip.origin.y
    grip.prop.object.position.y += .55
    source.redraw()
  }
  const finish = (event: PointerEvent) => {
    if (!grip || grip.id !== event.pointerId) return
    stop(event)
    const { prop, origin } = grip
    const cell = source.cell(event)
    reset()
    if (cell && (cell.x !== origin.x || cell.y !== origin.y)) source.action()?.(prop.propId, { x: cell.x, y: cell.y })
  }
  const controller = new AbortController()
  const opts = { capture: true, signal: controller.signal }
  canvas.addEventListener('pointerdown', start, opts)
  canvas.addEventListener('pointermove', move, opts)
  canvas.addEventListener('pointerup', finish, opts)
  canvas.addEventListener('pointercancel', reset, opts)
  canvas.addEventListener('lostpointercapture', reset, opts)
  window.addEventListener('blur', reset, opts)
  return {
    sync() { if (!source.action() && (grip || ['grab', 'grabbing'].includes(canvas.style.cursor))) reset() },
    dispose() { reset(); controller.abort() },
  }
}
