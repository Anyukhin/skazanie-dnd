import { Group, Vector3, type Object3D } from 'three'
import { onBoard, SCENE_UNIT_METERS, type CombatPreview } from './board3d-metric'
import { terrainHeightAt } from './board3d-terrain'
import { createSpellAimArc, type SpellAimArcOptions } from './spell-aim-arc'
import { castingPose, charge, palm } from './spell-hand'
import { spellFootprint } from './spell-footprint'
import { createSpellGroundPreview, spellAimColor } from './spell-ground-preview'
import { cellAt, revealedAt, sightEdgeBlocked } from './tactical-map-client'
import type { TacticalMap } from './types'

type Point = { x: number; z: number }
type Figure = { root: Object3D; model: Object3D; height: number }

function scenePoint(point: Point) {
  const { x, y } = onBoard(point)
  return { x, z: y }
}

export function boardSpellFootprint(preview: CombatPreview) {
  const area = spellFootprint(preview, preview.path[0] ?? preview.point, preview.point)
  return { center: scenePoint(area.center), radius: area.radius / SCENE_UNIT_METERS, polygon: area.polygon?.map(scenePoint) }
}

// В тумане не читаем содержимое клетки. Преграды уточняем только
// для уже отклонённого наведения, сохраняя разрешённые проходы сквозь стены.
function boardSpellObstruction(map: TacticalMap, from: Point, to: Point, invalid: boolean) {
  const dx = to.x - from.x, dz = to.z - from.z
  const sx = Math.sign(dx), sz = Math.sign(dz)
  let x = Math.floor(from.x), y = Math.floor(from.z)
  const endX = Math.floor(to.x), endY = Math.floor(to.z)
  while (x !== endX || y !== endY) {
    const tx = x === endX ? Infinity : (x + Number(sx > 0) - from.x) / dx
    const tz = y === endY ? Infinity : (y + Number(sz > 0) - from.z) / dz
    const previous = { x, y }
    if (tx <= tz) x += sx
    if (tz <= tx) y += sz
    if (!revealedAt(map, x, y)) return Math.min(tx, tz)
    if (!invalid) continue
    const cell = cellAt(map, x, y)
    if ((!cell?.passable && cell?.surface !== 'water') || sightEdgeBlocked(map, previous, { x, y })) return Math.min(tx, tz)
  }
}

function castingPoint(start: Point, ground: number, figures: Iterable<Figure>) {
  for (const { root, model, height } of figures) {
    if (!root.visible || Math.hypot(root.position.x - start.x, root.position.z - start.z) > .05) continue
    const hand = model.getObjectByName('hand_r') ?? model.getObjectByName('FistR') ?? model.getObjectByName('Fist.R')
      ?? model.getObjectByName('hand.R') ?? model.getObjectByName('hand.r') ?? model.getObjectByName('wrist.r')
    if (hand) return hand.getWorldPosition(new Vector3())
    return new Vector3(start.x, root.position.y + height * .63, start.z)
  }
  // Повторное наведение может начинаться у уже созданной области.
  return new Vector3(start.x, ground + .5, start.z)
}

export function createBoardSpellAim() {
  const ground = createSpellGroundPreview()
  const arc = createSpellAimArc()
  const hand = new Group()
  const scale = 1 / SCENE_UNIT_METERS
  let held: ReturnType<typeof charge> | undefined
  let heldKey = ''
  let caster: { root: Object3D; pose: ReturnType<typeof castingPose>; yaw: number; original?: number } | undefined
  // Жест и разворот существуют только в кадре прицела. Следующий такт
  // микшера всегда начинает с собственной позы, в том числе при отмене.
  function restore() {
    if (!caster || caster.original === undefined) return
    caster.pose.reset()
    caster.root.rotation.y = caster.original
    caster.original = undefined
  }
  let aim: SpellAimArcOptions | undefined
  let surface: TacticalMap
  let mask: ReadonlySet<string> | undefined
  const heightAt = (x: number, z: number) => terrainHeightAt(surface, x, z)
  const visibleAt = (x: number, z: number) => {
    const col = Math.floor(x), row = Math.floor(z)
    return revealedAt(surface, col, row) && (!mask || mask.has(`${col},${row}`))
  }

  function update(map: TacticalMap, preview: CombatPreview | null | undefined, figures: Iterable<Figure>, reducedMotion: boolean, cells?: ReadonlySet<string>, hero?: Figure) {
    restore()
    aim = undefined
    hand.visible = false
    const previous = caster
    caster = undefined
    arc.visible = ground.mesh.visible = false
    if (!preview?.spellId || !preview.path.length) return
    if (surface !== map || mask !== cells) ground.invalidate()
    mask = cells
    surface = map
    const start = scenePoint(preview.path[0]), end = scenePoint(preview.point)
    if (!revealedAt(map, Math.floor(start.x), Math.floor(start.z))
      || !revealedAt(map, Math.floor(end.x), Math.floor(end.z))) return
    const { spellId, color, danger } = preview
    const invalid = !preview.valid
    ground.update({ ...boardSpellFootprint(preview), spellId, color, danger, invalid, reducedMotion, heightAt, visibleAt })
    const from = castingPoint(start, heightAt(start.x, start.z), figures)
    const to = { ...end, y: heightAt(end.x, end.z) + .05 }
    const blockedAt = boardSpellObstruction(map, from, to, invalid)
    if (!invalid && blockedAt !== undefined) return
    if (hero?.root.visible && Math.hypot(hero.root.position.x - start.x, hero.root.position.z - start.z) <= .05) {
      const root = hero.root
      caster = previous?.root === root ? previous : { root, pose: castingPose(root), yaw: root.rotation.y }
      const tint = spellAimColor(spellId, color)
      const key = spellId + ':' + tint
      if (heldKey !== key) {
        held?.dispose()
        held = charge(spellId, tint, scale)
        hand.add(held.group)
        heldKey = key
      }
    }
    aim = { from, to, color: spellAimColor(spellId, color, invalid, danger), reducedMotion,
      blocked: invalid, blockedAt }
  }
  function tick(seconds: number, delta = 0) {
    if (!ground.mesh.visible) return false
    ground.tick(seconds)
    if (!aim) return false
    if (caster && held && caster.root.visible) {
      const { root, pose } = caster
      caster.original = root.rotation.y
      const dx = aim.to.x - root.position.x, dz = aim.to.z - root.position.z
      const reduced = !!aim.reducedMotion
      if (dx || dz) {
        const angle = Math.atan2(dx, dz) - caster.yaw
        caster.yaw += Math.atan2(Math.sin(angle), Math.cos(angle)) * (reduced ? 1 : 1 - Math.exp(-delta * 16))
      }
      root.rotation.y = caster.yaw
      pose.update(delta, true, reduced)
      hand.visible = true
      aim.from = palm(root, held.group.position, scale)
      held.update(reduced ? 0 : seconds)
    }
    aim.time = seconds
    arc.update(aim)
    return !aim.reducedMotion
  }
  return { ground: ground.mesh, arc, hand, update, tick, restore, dispose() {
    restore()
    held?.dispose()
    hand.removeFromParent()
    ground.dispose()
    arc.dispose()
  } }
}
