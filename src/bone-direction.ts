import { Quaternion, Vector3, type Object3D } from 'three'

// Позы GLB вызываются из одного синхронного кадра. Общие scratch-объекты
// убирают краткоживущие Vector3/Quaternion на каждый сустав.
const POINT_BONE_SCRATCH = {
  from: new Vector3(),
  current: new Vector3(),
  direction: new Vector3(),
  turn: new Quaternion(),
  target: new Quaternion(),
  parent: new Quaternion(),
}

/**
 * Поворачивает кость так, чтобы отрезок «кость → следующий сустав» смотрел в
 * заданную сторону мира. Работает на любом риге: оси костей Quaternius и
 * KayKit разные, а направление руки — нет.
 */
export function pointBoneAt(bone: Object3D, joint: Object3D, worldDirection: Vector3): void {
  bone.updateWorldMatrix(true, true)
  const { from, current, direction, turn, target, parent } = POINT_BONE_SCRATCH
  bone.getWorldPosition(from)
  joint.getWorldPosition(current).sub(from)
  if (current.lengthSq() < 1e-10 || worldDirection.lengthSq() < 1e-10) return
  direction.copy(worldDirection).normalize()
  turn.setFromUnitVectors(current.normalize(), direction)
  target.copy(bone.getWorldQuaternion(target)).premultiply(turn)
  if (bone.parent) bone.parent.getWorldQuaternion(parent)
  else parent.identity()
  bone.quaternion.copy(parent.invert().multiply(target))
  bone.updateWorldMatrix(false, true)
}
