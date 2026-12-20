import type { Object3D } from 'three'
import { visiblePropsOnBoard } from './board-render'
import { containerLidOf, poseContainer, poseToppled } from './board3d-props'
import { doorSwingChanges, lidSwingChanges, propHasLid, stateSnapshot, swingDuration, swingEase, swingOpens, type ActiveSwing } from './scene-swings'
import { revealedAt } from './tactical-map-client'
import type { TacticalMap } from './types'

type Motion = ActiveSwing & { start: number; openness: number; lastFrame: number; target?: Object3D }

/** Учитываем только предметы, видимые в обеих проекциях. Первый снимок,
 * другой этаж, смена карты и выход из тумана сразу дают конечную позу. */
export function createBoardSwings() {
  let scene = ''
  let doors = new Map<string, string>()
  let lids = new Map<string, string>()
  let active: Motion[] = []
  let props = new Map<string, string>()
  const falling = new Map<string, { elapsed: number; last?: number }>()

  function observe(map: TacticalMap, enabled: boolean) {
    const key = JSON.stringify([map.locationId, map.levelIndex, map.seed])
    const visibleDoors = map.doors.filter(({ x, y, dir }) => revealedAt(map, x, y)
      || revealedAt(map, x + Number(dir === 'e'), y + Number(dir === 's')))
    const visible = visiblePropsOnBoard(map)
    const visibleLids = visible.filter(propHasLid)
    const nextProps = stateSnapshot(visible)
    if (!enabled || key !== scene) {
      active = []
      falling.clear()
    } else {
      for (const id of falling.keys()) if (nextProps.get(id) !== 'toppled') falling.delete(id)
      for (const [id, state] of nextProps) {
        const previous = props.get(id)
        if (state === 'toppled' && previous != null && previous !== state) falling.set(id, { elapsed: 0 })
      }
      const changes = [
        ...doorSwingChanges(doors, visibleDoors).map(change => ({ ...change, kind: 'door' as const })),
        ...lidSwingChanges(lids, visibleLids).map(change => ({ ...change, kind: 'lid' as const })),
      ]
      for (const change of changes) {
        const previous = active.find(m => m.kind === change.kind && m.id === change.id)
        active = active.filter(m => m !== previous)
        // Если дверь тут же закрыли, она идёт обратно из последнего видимого
        // положения. Время сборки сцены не отнимается у первого кадра.
        const start = previous?.openness ?? (swingOpens(change) ? 0 : 1)
        active.push({ ...change, startedAt: NaN, lastFrame: NaN, start, openness: start })
      }
    }
    scene = key
    props = nextProps
    doors = stateSnapshot(visibleDoors)
    lids = stateSnapshot(visibleLids)
    active = active.filter(m => {
      const state = (m.kind === 'door' ? doors : lids).get(m.id)
      return state != null && state !== 'broken' && state !== 'burned' && state !== 'toppled'
    })
  }

  function update(root: Object3D, now: number, enabled: boolean) {
    for (const [id, frame] of falling) {
      const model = root.getObjectByName(`prop:${id}`)
      if (!model?.userData.topple) { falling.delete(id); continue }
      frame.elapsed += Math.min(75, Math.max(0, now - (frame.last ?? now)))
      frame.last = now
      const t = enabled ? Math.min(1, frame.elapsed / 700) : 1
      // Падение с ускорением до удара, затем короткое покачивание на ребре.
      const angle = t === 1 ? 1 : t < .8 ? (t / .8) ** 2 : 1 - .06 * Math.sin((t - .8) * 5 * Math.PI)
      poseToppled(model, angle)
      model.userData.topple.bounds?.setFromObject(model)
      if (t === 1) falling.delete(id)
    }
    if (!active.length) return
    active = active.filter(m => {
      // Подгрузка GLB заменяет ветку реквизита даже без смены карты.
      let node = m.target
      while (node && node !== root) node = node.parent ?? undefined
      if (!node) m.target = m.kind === 'door'
        ? root.getObjectByName(`door-swing:${m.id}`)?.getObjectByName('door-swing-leaf')
        : containerLidOf(root.getObjectByName(`prop:${m.id}`))
      if (!m.target) return false
      // Первый показ тяжёлой сцены иногда задерживает следующий кадр на
      // весь поворот. Сохраняем хотя бы четыре промежуточных положения.
      if (Number.isNaN(m.startedAt)) m.startedAt = now
      else m.startedAt += Math.max(0, now - m.lastFrame - 75)
      m.lastFrame = now
      const end = swingOpens(m) ? 1 : 0
      const duration = swingDuration(m.kind) * Math.max(.3, Math.abs(end - m.start))
      const t = enabled ? Math.min(1, Math.max(0, now - m.startedAt) / duration) : 1
      const position = m.start + (end - m.start) * swingEase(t)
      // Косяк не даёт створке пройти сквозь раму. При закрытии она
      // слегка отскакивает от упора и садится в притвор.
      m.openness = t === 1 ? end : position < 0 ? -position * .35 : position
      if (m.kind === 'door') {
        m.target.rotation.y = m.target.userData.openYaw * m.openness
        const sway = t === 1 ? 0 : Math.sin(t * Math.PI * 3) * Math.sin(t * Math.PI) * (end - m.start)
        for (const hook of m.target.children) if (hook.name === 'door-pull') {
          const side = hook.userData.side
          hook.rotation.x = -side * Math.max(0, side * sway) * .85
        }
      } else poseContainer(m.target, m.openness)
      return t < 1
    })
  }

  return {
    observe, update,
    get playing() { return active.length > 0 || falling.size > 0 },
    get fallingProps() { return new Set(falling.keys()) },
    get liveDoors() { return new Set(active.filter(m => m.kind === 'door').map(m => m.id)) },
  }
}
