import * as T from 'three'
import { pointBoneAt } from './bone-direction'

// Слой действует только на время отрисовки. Микшер и смена экипировки
// получают обратно исходную позу и видимость тех же узлов.
export function itemThrowPose(root: T.Object3D, end: T.Vector3, t: number) {
  const turn = T.MathUtils.smoothstep(t, 0, .17) * (1 - T.MathUtils.smoothstep(t, .5, .82))
  const swing = T.MathUtils.smoothstep(t, .17, .36)
  const rest = new Map<T.Object3D, T.Quaternion>()
  const hidden: T.Object3D[] = []
  const yaw = Math.atan2(end.x - root.position.x, end.z - root.position.z)
  const axes = new T.Quaternion().setFromEuler(new T.Euler(0, yaw, 0))
  const lean = new T.Euler(-.12 + .32 * swing, -.25 + .42 * swing, 0, 'YXZ')
  rest.set(root, root.quaternion.clone())
  root.quaternion.slerp(axes.clone().multiply(new T.Quaternion().setFromEuler(lean)), turn)
  let upper: T.Object3D | undefined, lower: T.Object3D | undefined, hand: T.Object3D | undefined
  root.traverseVisible(node => {
    if (/^upperarm[_.]?r$/i.test(node.name)) upper = node
    if (/^lowerarm[_.]?r$/i.test(node.name)) lower = node
    if (/^(hand[_.]?r|fistr|wrist[_.]?r)$/i.test(node.name)) hand = node
  })
  if (upper && lower && hand && lower.position.lengthSq() && hand.position.lengthSq()) {
    const side = Math.sign(root.worldToLocal(upper.getWorldPosition(new T.Vector3())).x) || -1
    const bend = (bone: T.Object3D, next: T.Object3D, back: T.Vector3, forward: T.Vector3) => {
      const base = bone.quaternion.clone()
      rest.set(bone, base)
      pointBoneAt(bone, next, back.lerp(forward, swing).applyQuaternion(axes))
      bone.quaternion.slerp(base, 1 - turn)
    }
    bend(upper, lower, new T.Vector3(side * .78, .18, -.56), new T.Vector3(side * .26, .12, 1))
    bend(lower, hand, new T.Vector3(side * .1, 1, -.28), new T.Vector3(0, .43, 1))
  }
  // Изменяем только оружие под правой кистью. Щит, перчатки и кольца остаются.
  hand?.traverseVisible(node => {
    if (node.userData.equipmentSlot === 'main_hand' || /^(?:sword|dagger|bow|staff|knife|[12]H_(?:Sword|Wand|Crossbow|Staff)|KayKitGear_.*)$/i.test(node.name)) {
      hidden.push(node)
      node.visible = false
    }
  })
  return () => {
    for (const [node, base] of rest) node.quaternion.copy(base)
    for (const node of hidden) node.visible = true
  }
}
