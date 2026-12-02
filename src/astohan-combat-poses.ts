import { Box3, Mesh, type Group } from 'three'
import type { ActorKind, ActorPose } from './actor-models'

export type CombatConditionPose = 'unconscious' | 'surrendered' | 'fled' | 'prone'

export function isCombatConditionPose(pose: ActorPose): pose is CombatConditionPose {
  return pose === 'unconscious' || pose === 'surrendered' || pose === 'fled' || pose === 'prone'
}

/** Наклон корпуса до поправок на отдельные суставы. */
export function combatConditionLean(pose: CombatConditionPose, upright: boolean): readonly [pitch: number, roll: number] {
  switch (pose) {
    case 'surrendered': return [upright ? .05 : .22, 0]
    case 'fled': return [upright ? .34 : .14, .12]
    case 'prone': return [upright ? 1.44 : .19, .03]
    case 'unconscious': return [.13, 1.53]
  }
}

/** Стойка определяется только состояниями и признаком выбытия из проекции. */
export function combatRestPose(
  actor: { kind: ActorKind; defeated?: boolean },
  conditions?: readonly { id: string }[],
): ActorPose {
  const has = (id: string) => conditions?.some(condition => condition.id === id)
  if (has('dead')) return 'death'
  if (has('unconscious')) return 'unconscious'
  if (has('surrendered')) return 'surrendered'
  if (has('fled')) return 'fled'
  // Герой с нулём ОЗ может ещё проходить спасброски от смерти.
  if (actor.defeated) return actor.kind === 'hero' ? 'unconscious' : 'death'
  return has('prone') ? 'prone' : 'idle'
}

export type PoseGrounding = {
  prime: (poseKey: string, sampleFinal: () => () => void) => void
  apply: (poseKey?: string, progress?: number) => void
  stats: {
    measurements: number
    cacheHits: number
  }
}

/**
 * Опора остаётся на той же высоте относительно основания при смене позы.
 * Полный обход вершин выполняется только для нового кадра позы. Доска часто
 * синхронизирует один и тот же финальный кадр смерти несколько раз, поэтому
 * кэш по ключу позы убирает повторный setFromObject.
 */
export function preparePoseGrounding(motion: Group, figure: Group = motion): PoseGrounding {
  const bounds = new Box3()
  const part = new Box3()
  const cache = new Map<string, number>()
  const stats = { measurements: 0, cacheHits: 0 }
  const measure = () => {
    figure.updateWorldMatrix(true, false)
    figure.updateMatrixWorld(true)
    bounds.makeEmpty()
    figure.traverseVisible(object => {
      if (object instanceof Mesh) bounds.union(part.setFromObject(object, true))
    })
    stats.measurements += 1
    return bounds.min.y
  }
  const first = measure()
  const parent = motion.parent
  const floor = (first - (parent?.matrixWorld.elements[13] ?? 0)) / (parent?.matrixWorld.elements[5] || 1)
  return {
    stats,
    prime(poseKey, sampleFinal) {
      if (cache.has(poseKey)) return
      const restore = sampleFinal()
      const low = measure()
      const correction = Number.isFinite(low) && Number.isFinite(floor)
        ? floor - (low - (parent?.matrixWorld.elements[13] ?? 0)) / (parent?.matrixWorld.elements[5] || 1)
        : 0
      cache.set(poseKey, correction)
      restore()
    },
    apply(poseKey = 'default', progress = 1) {
      const cached = cache.get(poseKey)
      if (cached !== undefined) {
        motion.position.y += cached * Math.max(0, Math.min(1, progress))
        stats.cacheHits += 1
      }
    },
  }
}
