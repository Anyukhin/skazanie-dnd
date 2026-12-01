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

/** Опора остаётся на той же высоте относительно основания при смене позы. */
export function preparePoseGrounding(motion: Group, figure: Group = motion): () => void {
  const bounds = new Box3()
  const part = new Box3()
  const measure = () => {
    figure.updateWorldMatrix(true, false)
    figure.updateMatrixWorld(true)
    bounds.makeEmpty()
    figure.traverseVisible(object => {
      if (object instanceof Mesh) bounds.union(part.setFromObject(object, true))
    })
    return bounds.min.y
  }
  const first = measure()
  const parent = motion.parent
  const floor = (first - (parent?.matrixWorld.elements[13] ?? 0)) / (parent?.matrixWorld.elements[5] || 1)
  return () => {
    const low = measure()
    if (Number.isFinite(low) && Number.isFinite(floor)) {
      motion.position.y += floor - (low - (parent?.matrixWorld.elements[13] ?? 0)) / (parent?.matrixWorld.elements[5] || 1)
    }
  }
}
