import * as THREE from 'three'
import { terrainHeightAt } from './board3d-terrain'
import { createWalkMotion, walkKey, type ExplorationWalk } from './exploration-walk'
import { passableAt, movementStepBlocked, revealedAt, sightEdgeBlocked } from './tactical-map-client'
import type { TacticalMap } from './types'

/** Укорачиваем плечо до первой преграды. Идём от героя, чтобы камера
 * никогда не оказалась по ту сторону стены или за краем раскрытой карты. */
export function cameraClearance(map: TacticalMap, origin: THREE.Vector3, back: THREE.Vector3, distance: number) {
  let from = { x: Math.floor(origin.x), y: Math.floor(origin.z) }
  for (let d = .06; d <= distance + .12; d += .06) {
    const x = Math.floor(origin.x + back.x * d), y = Math.floor(origin.z + back.z * d)
    if (x === from.x && y === from.y) continue
    if (!revealedAt(map, x, y) || !passableAt(map, x, y)
      || sightEdgeBlocked(map, from, { x, y }) || movementStepBlocked(map, from.x, from.y, x, y)
      || terrainHeightAt(map, x, y) + .13 > origin.y + back.y * d) return Math.max(.04, d - .19)
    from = { x, y }
  }
  return distance
}

export function keyboardCaptured() {
  const focus = document.activeElement
  return document.hidden || Boolean(focus instanceof HTMLElement && (focus.isContentEditable
    || focus.closest('input, textarea, select, [role="textbox"], [role="combobox"]')))
    || Boolean(document.querySelector('dialog[open], [role="dialog"][aria-modal="true"], [role="alertdialog"], .board3d-view[open], .neutral-token-menu'))
}

/** Поворачиваем к цели с одинаковой инерцией при разной частоте кадров.
 * Угол накапливается без обрезания на границе ±π. */
export function walkCameraAngle(value: number, target: number, delta: number, motion = true) {
  if (!motion || Math.abs(target - value) < .001) return target
  return THREE.MathUtils.damp(value, target, 22, delta)
}

/** Обзор за плечом работает в том же кадре, что и ходьба фигурки.
 * У тактической камеры остаются собственные масштаб, центр и ориентация. */
export function createBoardWalk(canvas: HTMLCanvasElement, current: () => ExplorationWalk | undefined,
  animating: () => boolean, invalidate: () => void, cameraMoving: () => void) {
  const camera = new THREE.PerspectiveCamera(54, 1, .035, 500)
  const steps = createWalkMotion(invalidate)
  let frame: ReturnType<typeof steps.tick>
  let leaving = false
  const anchor = new THREE.Vector3(), back = new THREE.Vector3()
  const abort = new AbortController()
  const options = { signal: abort.signal }
  let yaw = 0, pitch = .29, zoom = 2.45, distance = zoom
  let viewYaw = yaw, viewPitch = pitch
  const turning = new Set<string>()
  let turnAfter = 0
  let drag: { id: number; x: number; y: number } | null = null
  function stop() { steps.stop(); turning.clear(); drag = null }
  function moved() { cameraMoving(); invalidate() }
  function active() {
    const walk = current()
    return walk?.enabled && !walk.combat && walk.hero ? walk : null
  }
  window.addEventListener('blur', stop, options)
  document.addEventListener('visibilitychange', stop, options)
  document.addEventListener('focusin', () => { if (keyboardCaptured()) stop() }, options)
  window.addEventListener('keyup', e => {
    const key = walkKey(e)
    if (!turning.delete(key)) steps.release(key, performance.now(), current(), viewYaw)
  }, options)
  window.addEventListener('keydown', e => {
    const walk = active()
    if (!walk || leaving || e.defaultPrevented || e.isComposing || e.altKey || e.ctrlKey || e.metaKey || keyboardCaptured()) return
    const key = walkKey(e)
    if (!key) return
    e.preventDefault()
    if (key === 'ArrowLeft' || key === 'ArrowRight') {
      if (e.repeat) return
      turning.add(key)
      turnAfter = performance.now() + 140
      yaw += (key === 'ArrowRight' ? 1 : -1) * Math.PI / (e.shiftKey ? 4 : 12)
      moved()
    } else if (key === 'KeyE') {
      stop()
      if (!e.repeat && walk.ready && !walk.paused && !steps.busy) walk.interact()
    } else if (!e.repeat && (walk.ready || steps.waiting) && !walk.paused && !animating()) {
      steps.press(key, performance.now())
    }
  }, options)
  canvas.addEventListener('pointerdown', e => {
    if (!active() || e.button !== 0 && e.button !== 2) return
    canvas.setPointerCapture(e.pointerId)
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY }
  }, options)
  canvas.addEventListener('lostpointercapture', () => { drag = null }, options)
  canvas.addEventListener('pointermove', e => {
    if (!drag || e.pointerId !== drag.id || !active()) return
    yaw += (e.clientX - drag.x) * .005
    pitch = THREE.MathUtils.clamp(pitch + (e.clientY - drag.y) * .004, -.1, .95)
    drag.x = e.clientX; drag.y = e.clientY
    moved()
  }, options)
  function changeZoom(factor: number) {
    zoom = THREE.MathUtils.clamp(zoom / factor, 1.3, 4)
    moved()
  }
  canvas.addEventListener('wheel', e => {
    if (!active() || e.ctrlKey || e.metaKey) return
    e.preventDefault()
    changeZoom(e.deltaY > 0 ? .9 : 1 / .9)
  }, { ...options, passive: false })
  return {
    camera, stop, changeZoom,
    get frame() { return frame },
    clear() { stop(); leaving = false; frame = undefined; steps.reset() },
    leave() {
      stop()
      // Досылаем уже пройденный отрезок до переключения камеры.
      if (steps.busy) leaving = true
      else current()?.setEnabled(false)
    },
    get held() { return steps.held },
    turn(angle: number) { yaw += angle; moved() },
    reset() { turning.clear(); yaw = 0; pitch = .29; zoom = 2.45; invalidate() },
    update(map: TacticalMap, position: THREE.Vector3, height: number, aspect: number, now: number, delta: number, motion: boolean, seated = false) {
      const walk = active()
      if ((steps.held || turning.size) && keyboardCaptured()) stop()
      // Короткое нажатие даёт точный угол, удержание не зависит от настройки
      // автоповтора клавиатуры.
      if (turning.size && now >= turnAfter) {
        const side = Number(turning.has('ArrowRight')) - Number(turning.has('ArrowLeft'))
        yaw += side * delta * Math.PI * .75
      }
      frame = steps.tick(now, animating() ? undefined : walk ?? undefined, viewYaw)
      if (leaving && !steps.busy) {
        leaving = false
        walk?.setEnabled(false)
      }
      if (frame && !seated) {
        const { x, y } = frame.point
        position.set(x, terrainHeightAt(map, Math.floor(x), Math.floor(y)), y)
      }
      camera.aspect = aspect
      camera.fov = aspect < 1 ? 66 : 54
      camera.updateProjectionMatrix()
      anchor.set(position.x, position.y + height * .78, position.z)
      viewYaw = walkCameraAngle(viewYaw, yaw, delta, motion)
      viewPitch = walkCameraAngle(viewPitch, pitch, delta, motion)
      back.set(-Math.sin(viewYaw) * Math.cos(viewPitch), Math.sin(viewPitch), Math.cos(viewYaw) * Math.cos(viewPitch))
      const limit = cameraClearance(map, anchor, back, zoom)
      distance = Math.min(limit, THREE.MathUtils.damp(distance, limit, 10, delta))
      camera.position.copy(anchor).addScaledVector(back, distance)
      camera.lookAt(anchor)
      camera.updateMatrixWorld()
      if (turning.size || viewYaw !== yaw || viewPitch !== pitch) moved()
      else if (limit - distance > .005) invalidate()
      return distance > height * .48
    },
    dispose() { steps.reset(); abort.abort() },
  }
}
