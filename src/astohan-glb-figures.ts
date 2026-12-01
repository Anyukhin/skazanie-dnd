import { AnimationClip, AnimationMixer, Euler, Quaternion, QuaternionKeyframeTrack, type Bone, type Group, type Material, type SkinnedMesh } from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'

type JointRecoil = Readonly<Record<string, readonly [x: number, y: number, z: number]>>

// Углы отдачи заданы относительно фигурки: +Y вверх, +Z вперёд.
const DRAGON_RECOIL: JointRecoil = {
  neck1: [-.29, -.12, .08], neck2: [-.14, -.13, 0], jaw_lower: [.35, 0, 0],
  wing_lower_L: [.12, -.09, .42], wing_lower_R: [.09, .17, -.32],
  leg_front_upper_L: [.25, 0, .14], tail1: [-.16, .30, 0], tail2: [.08, .22, 0],
}

const HIT_JOINTS: Readonly<Record<string, JointRecoil>> = {
  spider: {
    Thorax: [-.20, .09, 0], Head: [-.18, .13, 0], Abdomen: [.16, -.09, -.09],
    FrontLegL: [-.24, .06, .30], FrontLegR: [-.23, -.04, -.42],
    MidFrontLegL: [0, .16, .23], MidFrontLegR: [0, -.14, -.29],
    MidBackLegL: [.14, .06, .12], MidBackLegR: [.20, -.11, -.24],
    BackLegL: [.16, .12, .19], BackLegR: [.23, -.08, -.24],
  },
  rat: {
    Shoulders: [-.20, 0, .08], Neck: [-.24, .13, 0], Head: [-.18, .11, .13],
    FrontUpLegL: [.32, 0, .17], FrontUpLegR: [.47, 0, -.26], BackUpLegR: [-.15, .10, -.18],
    Tail1: [.21, -.19, 0], Tail3: [-.31, -.37, 0], Tail5: [0, -.25, 0],
  },
  'skeleton-quaternius': {
    Torso: [-.23, .17, -.16], Neck: [-.18, .22, .12],
    // У этих четырёх костей в исходном GLB имена ног, но они ведут руки.
    RUpperLeg001: [-.31, -.10, .45], RDownLeg001: [-.6, 0, .18],
    LUpperLeg001: [-.56, .13, -.53], LDownLeg001: [-.37, .13, -.21],
    LUpperLeg: [.18, 0, -.09], LDownLeg: [-.27, 0, 0],
  },
  dragon: DRAGON_RECOIL,
  'astohan-red-dragon': DRAGON_RECOIL,
}

const HIT_TIMES = [0, .096, .22, .32, .44]
const HIT_AMOUNTS = [0, 1, .62, -.22, 0]

function hitRecoil(modelKey: string): JointRecoil | undefined {
  return Object.hasOwn(HIT_JOINTS, modelKey) ? HIT_JOINTS[modelKey] : undefined
}

export function astohanGlbHitJoints(modelKey: string): readonly string[] {
  const recoil = hitRecoil(modelKey)
  return recoil ? Object.keys(recoil) : []
}

function batchRatPrimitives(root: Group) {
  const parts = root.getObjectByName('Rat')?.children ?? []
  const byMaterial = new Map<Material, SkinnedMesh[]>()
  for (const object of parts) {
    const part = object as SkinnedMesh
    if (!part.isSkinnedMesh || Array.isArray(part.material) || part.children.length) continue
    const batch = byMaterial.get(part.material) ?? []
    batch.push(part)
    byMaterial.set(part.material, batch)
  }

  // Разрозненные примитивы одной сетки имеют общие координаты, скелет и bind pose.
  root.updateMatrixWorld(true)
  for (const batch of byMaterial.values()) {
    const first = batch[0]
    if (batch.length < 2 || batch.some((part) => part.skeleton !== first.skeleton || part.bindMode !== first.bindMode
      || !part.bindMatrix.equals(first.bindMatrix) || !part.matrix.equals(first.matrix))) continue
    const previous = new Set(batch.map((part) => part.geometry))
    const geometry = mergeGeometries(batch.map((part) => part.geometry))
    if (!geometry) continue
    first.geometry = geometry
    if (first.boundingBox) first.computeBoundingBox()
    if (first.boundingSphere) first.computeBoundingSphere()
    batch.slice(1).forEach((part) => part.removeFromParent())
    previous.forEach((source) => source.dispose())
  }
}

export function prepareAstohanGlb(root: Group, clips: readonly AnimationClip[], modelKey: string): readonly AnimationClip[] {
  if (modelKey === 'rat') batchRatPrimitives(root)
  const recoil = hitRecoil(modelKey)
  if (!recoil || clips.some((clip) => /hit|hurt|damage|react/iu.test(clip.name))) return clips
  const idle = clips.find((clip) => /idle/iu.test(clip.name))
  if (!idle) return clips

  // У некоторых фигур поза покоя из GLB отличается от исходной стойки костей.
  const mixer = new AnimationMixer(root)
  const action = mixer.clipAction(idle).play()
  try {
    mixer.update(0)
    root.updateMatrixWorld(true)
    const reactions = new Map<string, QuaternionKeyframeTrack>()
    for (const [name, [x, y, z]] of Object.entries(recoil)) {
      const bone = root.getObjectByName(name) as Bone | undefined
      if (!bone?.isBone || !bone.parent) continue
      const parent = bone.parent.getWorldQuaternion(new Quaternion())
      const inverseParent = parent.clone().invert()
      const rest = bone.quaternion.clone()
      const values = HIT_AMOUNTS.flatMap((amount) => {
        const delta = new Quaternion().setFromEuler(new Euler(x * amount, y * amount, z * amount))
        return inverseParent.clone().multiply(delta).multiply(parent).multiply(rest).normalize().toArray()
      })
      const path = `${bone.name}.quaternion`
      reactions.set(path, new QuaternionKeyframeTrack(path, HIT_TIMES, values))
    }
    if (!reactions.size) return clips

    const still = idle.tracks.filter((track) => !reactions.has(track.name)).map((track) => {
      const first = track.times[0]
      return track.clone().trim(first, first).shift(-first)
    })
    return [...clips, new AnimationClip('Astohan_Hit', HIT_TIMES.at(-1), [...still, ...reactions.values()])]
  } finally {
    action.stop()
    mixer.uncacheRoot(root)
    root.updateMatrixWorld(true)
  }
}
