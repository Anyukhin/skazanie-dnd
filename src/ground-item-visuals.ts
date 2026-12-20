import * as T from 'three'
import { disposeLooseItem, loadLooseItem } from './equipment-models'
import { itemThrowPose } from './item-throw-pose'
import type { GroundItem } from './ground-items'
import { arcPoint } from './throw-motion'

type View = {
  root: T.Group
  marker: T.Mesh<T.RingGeometry, T.MeshBasicMaterial>
  end: T.Vector3
  request: AbortController
  release?: T.Vector3
  owner?: string
  source?: T.Object3D
  restore?: () => void
  started: number
  catalog: string
  disposeModel?: () => void
  placeModel?: (flight: number) => void
}

function itemGrip(root: T.Object3D, out: T.Vector3, meters: number) {
  let hand: T.Object3D | undefined, grip: T.Object3D | undefined
  root.traverseVisible(node => {
    if (node.userData.equipmentRigGrip && node.userData.side === 'right') grip = node
    if (/^(hand[_.]?r|fistr|wrist[_.]?r|handslot[.]?r)$/i.test(node.name)) hand = node
  })
  if (grip) return grip.getWorldPosition(out)
  if (!hand) return root.localToWorld(out.set(-.42, 1.08, .22).divideScalar(meters))
  const base = hand.getObjectByName('middle_01_r'), tip = hand.getObjectByName('middle_03_r')
  return base && tip ? base.getWorldPosition(out).lerp(tip.getWorldPosition(new T.Vector3()), .5) : hand.getWorldPosition(out)
}

export function mountGroundItem(root: T.Group, model: T.Group, catalog: string, meters: number) {
  const bounds = new T.Box3().setFromObject(model)
  const size = bounds.getSize(new T.Vector3())
  const span = Math.max(size.x, size.y, size.z)
  const scale = (/torch|sword|axe|staff|bow|spear|javelin/.test(catalog) ? .85 : .46) / meters / Math.max(.001, span)
  const holder = new T.Group()
  holder.add(model)
  holder.scale.setScalar(scale)
  const center = bounds.getCenter(new T.Vector3())
  model.position.sub(center)
  if (size.y === span) holder.rotation.z = Math.PI / 2
  const rest = new T.Vector3(0, -new T.Box3().setFromObject(holder).min.y, 0)
  const grip = new T.Vector3()
  if (model.getObjectByName('Torch_Metal')) {
    // У Quaternius центр габаритов лежит между скобой и факелом.
    // Сечение древка на высоте -0,13 м в локальных координатах GLB.
    grip.copy(center).sub(new T.Vector3(0, -.13, .232)).multiplyScalar(scale).applyQuaternion(holder.quaternion)
  }
  root.add(holder)
  return (flight: number) => {
    holder.position.lerpVectors(grip, rest, T.MathUtils.smoothstep(flight, 0, .45))
  }
}

export function createGroundItems(scene: T.Scene, meters: number, invalidate = () => {}) {
  const views = new Map<string, View>()
  const seen = new Set<string>()
  let initialized = false
  function restore() {
    for (const view of views.values()) {
      view.restore?.()
      view.restore = undefined
    }
  }
  function remove(view: View) {
    view.restore?.()
    view.request.abort()
    view.root.removeFromParent()
    view.marker.geometry.dispose()
    view.marker.material.dispose()
    view.disposeModel?.()
  }
  async function load(view: View) {
    const signal = view.request.signal
    if (signal.aborted) return
    const model = await loadLooseItem(view.catalog, signal)
    if (signal.aborted) { disposeLooseItem(model); return }
    view.placeModel = mountGroundItem(view.root, model, view.catalog, meters)
    view.placeModel(view.release ? 0 : 1)
    view.disposeModel = () => disposeLooseItem(model)
    invalidate()
  }
  function sync(items: GroundItem[], position: (item: GroundItem) => T.Vector3,
    actor?: (id: string) => T.Object3D | undefined, now = performance.now()) {
    restore()
    const ids = new Set(items.map(item => item.id))
    for (const [id, view] of views) if (!ids.has(id)) { remove(view); views.delete(id) }
    for (const item of items) {
      const current = views.get(item.id)
      const end = position(item)
      end.y += .035 / meters
      if (current?.catalog === item.catalog) {
        current.end.copy(end)
        const source = item.owner && actor?.(item.owner)
        if (!source || !source.visible || source !== current.source) current.release = undefined
        continue
      }
      if (current) remove(current)
      const root = new T.Group()
      root.name = 'dropped-item'
      const marker = new T.Mesh(new T.RingGeometry(.24 / meters, .28 / meters, 32),
        new T.MeshBasicMaterial({ color: 0xffd989, side: T.DoubleSide, transparent: true, opacity: .9 }))
      marker.rotation.x = -Math.PI / 2
      root.add(marker)
      scene.add(root)
      const source = initialized && !seen.has(item.id) && item.owner ? actor?.(item.owner) : undefined
      const release = source?.visible ? itemGrip(source, new T.Vector3(), meters) : undefined
      const view: View = { root, marker, end, started: now, release, source, owner: item.owner, request: new AbortController(), catalog: item.catalog }
      root.position.copy(release ?? end)
      views.set(item.id, view)
      seen.add(item.id)
      // Золотая отметка остаётся при недоступном GLB.
      if (typeof document !== 'undefined') void load(view).catch(() => {})
    }
    initialized = true
  }
  function update(now: number, motion: boolean, free = (_id: string) => true) {
    restore()
    let flying = false
    for (const view of views.values()) {
      const t = motion ? T.MathUtils.clamp((now - view.started) / 1120, 0, 1) : 1
      if (view.release && view.source?.visible && view.owner && t < 1) {
        if (free(view.owner)) {
          view.restore = itemThrowPose(view.source, view.end, t)
          if (t <= .36) itemGrip(view.source, view.release, meters)
        }
        const flight = T.MathUtils.clamp((t - .36) / .58, 0, 1)
        view.root.position.copy(arcPoint(view.release, view.end, flight, meters, 0))
        view.placeModel?.(flight)
        view.root.rotation.z = Math.PI * 2 * flight
        view.marker.visible = !view.disposeModel || flight === 1
        flying = true
      } else {
        view.release = undefined
        view.source = undefined
        view.marker.visible = true
        view.root.position.copy(view.end)
        view.placeModel?.(1)
        view.root.rotation.z = 0
      }
    }
    return flying
  }
  function clear() {
    for (const view of views.values()) remove(view)
    views.clear()
    seen.clear()
    initialized = false
  }
  return { sync, update, clear, restore }
}
