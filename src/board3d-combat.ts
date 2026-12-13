import { Box3, Group, MathUtils, Mesh, Vector3, type Ray } from 'three'
import type { ActorModel, ActorPose } from './actor-models'
import type { CombatAnimationCue } from './combat-animation'

export function onFloor(pose: ActorPose | undefined) {
  return pose === 'death' || pose === 'unconscious' || pose === 'prone'
}

/**
 * У рига ось поворота находится у ступней. После падения середина тела
 * оказывается в стороне от неё. Подгоняем видимую модель целиком, не двигая
 * боевой корень, кольцо, тень и метки. Размер учитывает разворот на карте.
 */
export function createFigurePlacement(root: Group, side: number) {
  const body = new Group()
  root.add(body)
  let final: ReturnType<typeof measure> | undefined

  function measure(model: ActorModel, pose: ActorPose) {
    body.position.set(0, 0, 0)
    body.scale.setScalar(1)
    model.setPose(pose, 1)
    root.updateWorldMatrix(true, false)
    root.updateMatrixWorld(true)
    const bounds = new Box3(), point = new Vector3()
    // У SkinnedMesh обычный boundingBox остаётся от начальной стойки.
    // Меряем только видимые вершины, один раз для конечной позы.
    model.traverseVisible(mesh => {
      if (!(mesh instanceof Mesh)) return
      for (let i = 0; i < mesh.geometry.attributes.position.count; i++) {
        bounds.expandByPoint(mesh.getVertexPosition(i, point).applyMatrix4(mesh.matrixWorld))
      }
    })
    const size = bounds.getSize(new Vector3())
    const scale = Math.min(1, .94 * side / Math.max(size.x, size.z))
    const offset = new Vector3()
    if (!bounds.isEmpty()) {
      bounds.getCenter(offset)
      offset.y = bounds.min.y
      root.worldToLocal(offset).negate()
    }
    return { model, pose, yaw: root.rotation.y, offset, scale, height: size.y * scale }
  }

  return {
    body,
    get floorHeight() { return final?.height },
    invalidate() { final = undefined },
    setPose(model: ActorModel, pose: ActorPose, progress?: number) {
      if (onFloor(pose)) {
        if (!final || final.model !== model || final.pose !== pose || final.yaw !== root.rotation.y) {
          final = measure(model, pose)
        }
        const t = MathUtils.smoothstep(progress ?? 1, 0, 1)
        const scale = MathUtils.lerp(1, final.scale, t)
        body.scale.setScalar(scale)
        body.position.copy(final.offset).multiplyScalar(t * scale)
      } else {
        body.position.set(0, 0, 0)
        body.scale.setScalar(1)
      }
      model.setPose(pose, progress)
    },
  }
}

/** У зрителя может быть виден исход удара без точных ОЗ и отдельного
 * события падения. Показываем только новый переход из его проекции. */
export function withProjectedFalls(cues: readonly CombatAnimationCue[], fallen: ReadonlySet<string>) {
  const missing = new Set(fallen)
  for (const cue of cues) {
    if (cue.kind === 'death' || (cue.kind === 'condition' && ['dead', 'unconscious'].includes(cue.condition))) {
      missing.delete(cue.targetId)
    }
  }
  const after = new Map<string, CombatAnimationCue>()
  for (const cue of cues) {
    const targets = cue.kind === 'strike' && cue.hit || cue.kind === 'impact' && cue.tone === 'damage'
      ? [cue.targetId] : 'targetIds' in cue ? cue.targetIds ?? [] : []
    for (const id of targets) if (missing.has(id)) after.set(id, cue)
  }
  const result: CombatAnimationCue[] = []
  for (const cue of cues) {
    result.push(cue)
    for (const [id, event] of after) if (cue === event) {
      result.push({ kind: 'death', targetId: id, id: `${cue.id}:fall:${id}`, durationMs: 760, motion: cue.motion })
    }
  }
  return result
}

/** Объём выбора не включает оружие, скрытую одежду, маркеры и тень.
 * Лежащему герою по-прежнему можно помочь нажатием на его клетку. */
export function figureHitDistance(ray: Ray, center: Vector3, side: number, height: number, low: boolean) {
  const radius = side > 1 ? side / 2 : .43
  const top = low ? Math.min(height, side * .48) : height
  const box = new Box3(
    new Vector3(center.x - radius, center.y, center.z - radius),
    new Vector3(center.x + radius, center.y + top, center.z + radius),
  )
  const hit = ray.intersectBox(box, new Vector3())
  return hit ? ray.origin.distanceToSquared(hit) : null
}

export function combatFocusActor(cue: CombatAnimationCue) {
  if ('actorId' in cue) return cue.actorId
  if (cue.kind === 'impact') return cue.sourceActorId ?? cue.targetId
  return cue.targetId
}
