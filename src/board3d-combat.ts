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
export function createFigurePlacement(root: Group, side: number, free = false) {
  const body = new Group()
  root.add(body)
  let final: ReturnType<typeof measure> | undefined

  function visibleBounds(model: ActorModel) {
    root.updateWorldMatrix(true, false)
    root.updateMatrixWorld(true)
    const bounds = new Box3(), point = new Vector3()
    // У SkinnedMesh обычный boundingBox остаётся от начальной стойки.
    // Учитываем видимые вершины, включая экипировку и опорную руку.
    model.traverseVisible(mesh => {
      if (!(mesh instanceof Mesh)) return
      for (let i = 0; i < mesh.geometry.attributes.position.count; i++) {
        bounds.expandByPoint(mesh.getVertexPosition(i, point).applyMatrix4(mesh.matrixWorld))
      }
    })
    return bounds
  }

  function measure(model: ActorModel, pose: ActorPose) {
    body.position.set(0, 0, 0)
    body.scale.setScalar(1)
    model.setPose(pose, 1)
    const bounds = visibleBounds(model)
    const size = bounds.getSize(new Vector3())
    const scale = free ? 1 : Math.min(1, .94 * side / Math.max(size.x, size.z))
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
    setPose(model: ActorModel, pose: ActorPose, progress?: number, crawl = 0) {
      if (onFloor(pose)) {
        if (!final || final.model !== model || final.pose !== pose || (!free && final.yaw !== root.rotation.y)) {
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
      model.setPose(pose, progress, crawl)
      // Во время переката точка опоры меняется со ступней на колени и руки.
      // Конечный кадр уже измерен и при ожидании не пересчитывается.
      if ((onFloor(pose) && (crawl || (progress != null && progress > 0 && progress < 1)))
        || pose === 'attack' || pose === 'hit') {
        const low = visibleBounds(model).min.y
        if (Number.isFinite(low)) body.position.y += (root.matrixWorld.elements[13] - low) / (root.matrixWorld.elements[5] || 1)
      }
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

/** Обе сцены используют один момент контакта. Вставание проходит через упор
 * на руки и колено, при падении после касания земли остаётся короткий отскок. */
export function proneFrame(progress: number, rising = false) {
  const smooth = MathUtils.smoothstep
  if (rising) return 1 - .28 * smooth(progress, 0, .34) - .72 * smooth(progress, .27, 1)
  if (progress < .72) return smooth(progress ** 1.45, 0, .72 ** 1.45)
  return 1 - .052 * Math.sin(Math.PI * smooth(progress, .72, 1))
}

export function crawlStroke(travel: number, progress: number) {
  return Math.sin(travel * Math.PI * 3) * MathUtils.smoothstep(progress, 0, .09)
    * (1 - MathUtils.smoothstep(progress, .91, 1))
}

/** Центр тяжести сначала отходит назад. Короткая пауза на контакте сильнее
 * для критического попадания. Серверное положение при этом не меняется. */
export function strikeFrame(progress: number, critical: boolean, hit: boolean, id: string) {
  const smooth = MathUtils.smoothstep
  const side = [...id].reduce((sum, char) => sum + char.charCodeAt(0), 0) % 2 ? 1 : -1
  const brace = smooth(progress, 0, .14) * (1 - smooth(progress, .14, .3))
  const release = hit ? critical ? .405 : .352 : .3
  const reach = smooth(progress, .13, .3) * (1 - smooth(progress, release, .94))
  const follow = smooth(progress, release, .55) * (1 - smooth(progress, .56, .96))
  const phase = progress < .3 ? .3 * (progress / .3) ** 1.18
    : .3 + .7 * Math.max(0, progress - release) / (1 - release)
  return { phase, lunge: -.072 * brace + (critical ? .31 : .235) * reach,
    twist: side * (.24 * brace - (hit ? .14 : .29) * follow), lean: .08 * reach + (hit ? .035 : .16) * follow }
}
