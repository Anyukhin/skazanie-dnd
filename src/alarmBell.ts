import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { loadSharedModelBuffer, registerCspSafeEmbeddedTextureLoader } from './model-assets'
import { disposePropModelAssets } from './prop-model-assets'
import type { CombatAlarm } from './types'
import { highlightLayout, localHud, type Bounds } from '../tools/open-world/world-highlight-layout'

const labels = { armed: 'Тревога со 2-го раунда', cut: 'Верёвка перерезана', rung: 'Подмога прибыла', stopped: 'Дозорный повержен' }

const panels = '.initiative-ribbon.combat,.party-overlay .player-card .avatar,.world-party-rail > button,#hero-ribbon,.hud-choice,.board3d-tools button'

function occupied(host: HTMLElement, width: number, height: number) {
  const doc = host.ownerDocument
  const boxes: Bounds[] = []
  function collect(root: Document, selector: string, area: DOMRect) {
    if (!area.width || !area.height) return
    for (const node of root.querySelectorAll(selector)) {
      const rect = node.getBoundingClientRect()
      if (rect.width && rect.height) boxes.push(localHud(rect, area, width, height))
    }
  }
  collect(doc, panels + ',.world-radar,#high,.pin:not([hidden])', host.getBoundingClientRect())
  const frame = doc.defaultView?.frameElement
  if (frame) collect(frame.ownerDocument, panels, frame.getBoundingClientRect())
  return boxes
}

export function alarmLabelPosition(x: number, y: number, w: number, h: number, width: number, height: number, boxes: Bounds[]) {
  if (x < 0 || y < 0 || x > width || y > height) return
  const bounds = { left: 0, top: 0, right: width, bottom: height }
  // Около верхнего края пробуем место рядом с рамой, затем под портретами.
  const baseline = Math.max(y, h + 14)
  for (const row of [baseline, baseline + h + 9, baseline + 2 * (h + 9)]) {
    const position = highlightLayout(x, row, w, h, bounds, boxes)
    if (position) return position
  }
}

export function createAlarmBell(scene: THREE.Scene, unitMeters: number, invalidate?: () => void) {
  const root = new THREE.Group()
  const abort = new AbortController()
  let phase: CombatAlarm['status'] | undefined

  async function load() {
    const loader = new GLTFLoader()
    registerCspSafeEmbeddedTextureLoader(loader)
    const buffer = await loadSharedModelBuffer('/assets/maps/detail-v1/models/bell_frame.glb', {
      signal: abort.signal, timeoutMs: 15000, maxBytes: 8000000,
    })
    if (abort.signal.aborted) return
    const model = (await loader.parseAsync(buffer, '')).scene
    if (abort.signal.aborted) return disposePropModelAssets(new Map([['bell', model]]))
    // В исходном файле ширина рамы 2,6 м. В бою оставляем соседние клетки свободными.
    model.scale.setScalar(0.58)
    model.rotation.y = Math.PI
    root.add(model)
    invalidate?.()
  }

  const hitBox = new THREE.Box3()
  const projected = new THREE.Vector3()
  let marker: HTMLButtonElement | undefined
  function label(host: HTMLElement, open: () => void) {
    if (marker) return marker
    marker = host.ownerDocument.createElement('button')
    marker.type = 'button'
    marker.dataset.alarmMarker = ''
    marker.style.cssText = 'position:absolute;left:0;top:0;z-index:6;border:1px solid currentColor;background:#24180fef;padding:5px 9px;white-space:nowrap;cursor:pointer;font:600 14px Georgia,serif;box-shadow:0 2px 6px #0009;line-height:18px'
    marker.addEventListener('click', event => { event.stopPropagation(); open() })
    host.append(marker)
    return marker
  }

  return {
    sync(p?: THREE.Vector3, status: CombatAlarm['status'] = 'armed') {
      root.visible = Boolean(p)
      if (!p || abort.signal.aborted) {
        if (marker) marker.hidden = true
        return
      }
      if (!phase) {
        root.scale.setScalar(1 / unitMeters)
        scene.add(root)
        // Даже при недоступном GLB оставляем ориентир и команду.
        void load().catch(() => undefined)
      }
      root.position.copy(p)
      phase = status
      // Охватываем также верёвку и проём под чашей.
      hitBox.min.set(-.76, 0, -.36).divideScalar(unitMeters).add(p)
      hitBox.max.set(.76, 1.52, .36).divideScalar(unitMeters).add(p)
    },
    hit(ray: THREE.Ray) {
      return Boolean(phase && root.visible && ray.intersectsBox(hitBox))
    },
    project(host: HTMLElement, camera: THREE.Camera, width: number, height: number, aiming: boolean, open: () => void) {
      if (!phase || !root.visible) return
      const button = label(host, open)
      projected.copy(root.position)
      projected.y += 1.58 / unitMeters
      projected.project(camera)
      button.hidden = aiming || Math.abs(projected.z) > 1 || Math.abs(projected.x) > 1 || Math.abs(projected.y) > 1
      if (button.hidden) return
      if (button.dataset.alarmMarker !== phase) {
        button.dataset.alarmMarker = phase
        button.textContent = labels[phase]
        button.setAttribute('aria-label', 'Рында · ' + labels[phase])
        button.style.color = phase === 'rung' ? '#ffa479' : phase === 'armed' ? '#ffda88' : '#c4deb8'
        button.style.pointerEvents = 'auto'
      }
      const x = (1 + projected.x) * width / 2
      const y = (1 - projected.y) * height / 2
      const area = alarmLabelPosition(x, y, button.offsetWidth, button.offsetHeight, width, height, occupied(host, width, height))
      button.style.visibility = area ? 'visible' : 'hidden'
      if (area) button.style.transform = 'translate(' + area.left + 'px,' + area.top + 'px)'
    },
    dispose() {
      abort.abort()
      root.removeFromParent()
      marker?.remove()
      disposePropModelAssets(new Map([['bell', root]]))
    },
  }
}
