import {
  Box3, Color, Float32BufferAttribute, Group, Matrix4, Mesh, MeshStandardMaterial, Vector3,
  type BufferGeometry, type Material, type Object3D,
} from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import type { ActorPose } from './actor-models'
import { combatConditionLean, isCombatConditionPose, preparePoseGrounding, type CombatConditionPose } from './astohan-combat-poses'

type FigurePose = (pose: ActorPose, progress: number, crawl?: number) => void
const customRigs = new WeakMap<Group, () => FigurePose | undefined>()

/** У фигур со своей кинематикой суставы по-прежнему задают границы склейки сеток. */
export function registerAstohanRig(figure: Group, prepare: () => FigurePose | undefined) {
  customRigs.set(figure, prepare)
}

export function addAstohanJoint(parent: Group, name: string, position: [number, number, number] = [0, 0, 0]): Group {
  const pivot = new Group()
  pivot.name = `rig-${name}`
  pivot.position.set(...position)
  parent.add(pivot)
  return pivot
}

function flatMaterial(mesh: Mesh): MeshStandardMaterial | null {
  if (Array.isArray(mesh.material) || !(mesh.material instanceof MeshStandardMaterial)) return null
  const material = mesh.material
  if (material.map || material.normalMap || material.alphaMap || material.displacementMap) return null
  return material
}

function materialStyle(material: MeshStandardMaterial) {
  // Цвет и оттенок металла дают рисунок фигурки. Эмиссия и прозрачность
  // отделены, чтобы стекло, призрачная ткань и угли не изменили вид.
  return [material.transparent, material.opacity, material.depthWrite, material.side, material.alphaTest,
    material.emissive.getHex(), material.emissiveIntensity, material.roughness, material.metalness].join(':')
}

function paintMesh(mesh: Mesh, material: MeshStandardMaterial, local: Matrix4, keepUv: boolean): BufferGeometry {
  const geometry = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry.clone()
  geometry.clearGroups()
  geometry.applyMatrix4(local)
  if (material.flatShading || !geometry.getAttribute('normal')) geometry.computeVertexNormals()
  const positions = geometry.getAttribute('position')
  const prior = material.vertexColors ? geometry.getAttribute('color') : null
  const paint = material.color ?? new Color('white')
  const colors = new Float32Array(positions.count * 3)
  for (let i = 0; i < positions.count; i += 1) {
    colors[i * 3] = paint.r * (prior?.getX(i) ?? 1)
    colors[i * 3 + 1] = paint.g * (prior?.getY(i) ?? 1)
    colors[i * 3 + 2] = paint.b * (prior?.getZ(i) ?? 1)
  }
  for (const attr of Object.keys(geometry.attributes)) {
    if (attr !== 'position' && attr !== 'normal' && !(keepUv && attr === 'uv')) geometry.deleteAttribute(attr)
  }
  geometry.setAttribute('color', new Float32BufferAttribute(colors, 3))
  return geometry
}

type PaintedMesh = { mesh: Mesh; material: MeshStandardMaterial }

function batchPaintedParts(figure: Group, pivots: ReadonlySet<Object3D>) {
  figure.updateWorldMatrix(true, true)
  const batches = new Map<Object3D, Map<string, PaintedMesh[]>>()
  figure.traverseVisible(object => {
    if (!(object instanceof Mesh)) return
    const material = flatMaterial(object)
    if (!material) return
    let pivot = object.parent
    while (pivot && pivot !== figure && !pivots.has(pivot)) pivot = pivot.parent
    if (!pivot) return
    let byStyle = batches.get(pivot)
    if (!byStyle) batches.set(pivot, byStyle = new Map())
    const style = materialStyle(material)
    const sources = byStyle.get(style) ?? []
    sources.push({ mesh: object, material })
    byStyle.set(style, sources)
  })

  const oldGeometry = new Set<BufferGeometry>()
  const oldMaterials = new Set<Material>()
  for (const [pivot, byStyle] of batches) {
    const toPivot = pivot.matrixWorld.clone().invert()
    for (const sources of byStyle.values()) {
      if (sources.length < 2) continue
      const keepUv = customRigs.has(figure) && sources.every(({ mesh }) => mesh.geometry.hasAttribute('uv'))
      const parts = sources.map(({ mesh, material }) => paintMesh(mesh, material, new Matrix4().multiplyMatrices(toPivot, mesh.matrixWorld), keepUv))
      const merged = mergeGeometries(parts, false)
      parts.forEach(part => part.dispose())
      if (!merged) continue
      const style = sources[0].material
      const surface = new MeshStandardMaterial({
        vertexColors: true, roughness: style.roughness, metalness: style.metalness, side: style.side,
        transparent: style.transparent, opacity: style.opacity, depthWrite: style.depthWrite,
        alphaTest: style.alphaTest, emissive: style.emissive, emissiveIntensity: style.emissiveIntensity,
      })
      // У тонкой ткани сохраняется форма через рисунок грани. Один проход
      // прозрачного материала оставляет место для движения остальных частей.
      surface.forceSinglePass = true
      const batch = new Mesh(merged, surface)
      batch.name = `${pivot.name || 'figure'}-paint`
      batch.userData.partNames = sources.map(({ mesh }) => mesh.name)
      if (sources.every(({ mesh }) => mesh.userData.board3dPickable === false)) batch.userData.board3dPickable = false
      for (const { mesh, material } of sources) {
        oldGeometry.add(mesh.geometry)
        oldMaterials.add(material)
        mesh.removeFromParent()
      }
      pivot.add(batch)
    }
  }
  figure.traverse(object => {
    if (object instanceof Mesh) {
      oldGeometry.delete(object.geometry)
      for (const material of Array.isArray(object.material) ? object.material : [object.material]) oldMaterials.delete(material)
    }
  })
  oldGeometry.forEach(geometry => geometry.dispose())
  oldMaterials.forEach(material => material.dispose())
}

type JointRole = 'body' | 'head' | 'arm' | 'elbow' | 'leg' | 'wing' | 'tail' | 'jaw' | 'detail'

function roleOf(name: string): JointRole {
  if (name === 'torso') return 'body'
  if (name.startsWith('head')) return 'head'
  if (name.endsWith('Forearm')) return 'elbow'
  if (name.endsWith('Arm')) return 'arm'
  if (name.endsWith('Leg') || name.startsWith('leg-')) return 'leg'
  if (name.startsWith('wing-')) return 'wing'
  if (name.startsWith('tail')) return 'tail'
  if (name === 'jaw') return 'jaw'
  return 'detail'
}

function buildJoint(node: Group, index: number) {
  const name = node.name.slice(4)
  const role = roleOf(name)
  const side = /left/iu.test(name) ? 1 : /right/iu.test(name) ? -1 : index % 2 ? 1 : -1
  const stride = (name.includes('rear') || name.includes('middle')) ? -side : side
  return { node, role, name, side, stride, position: node.position.clone(), rotation: node.rotation.clone() }
}

function applyConditionToJoint(joint: ReturnType<typeof buildJoint>, pose: CombatConditionPose, amount: number, upright: boolean) {
  const { node, role, side, stride, name } = joint
  const prone = pose === 'prone', unconscious = pose === 'unconscious', surrender = pose === 'surrendered'
  if (role === 'head') {
    node.rotation.x += amount * (surrender ? .32 : unconscious ? .28 : prone ? upright ? -.15 : .42 : -.25)
  } else if (role === 'arm' || role === 'elbow') {
    const forearm = role === 'elbow'
    node.rotation.x -= amount * (surrender ? forearm ? .92 : 1.05 : unconscious ? forearm ? 1.1 : .90 : prone ? forearm ? .15 : 2.96 : -.72 * side)
    node.rotation.z += amount * side * (surrender ? forearm ? .1 : -.85 : unconscious ? forearm ? .35 : 1.05 : prone ? -.38 : -.1)
  } else if (role === 'leg') {
    if (!upright && (prone || surrender)) {
      node.rotation.x += amount * (name.endsWith('-rear') ? .85 : -.76)
      node.rotation.z -= amount * side * (prone ? 1.1 : .40)
    } else {
      node.rotation.x += amount * (surrender ? side < 0 ? -.78 : .50 : unconscious ? -.86 + side * .27 : prone ? -.13 : -.84 * stride)
    }
  } else if (role === 'wing') {
    node.rotation.z += side * amount * (pose === 'fled' ? -.48 : .65)
  } else if (role === 'tail') {
    node.rotation.y += amount * (unconscious ? .64 : prone ? -.27 : pose === 'fled' ? -.25 : .23)
  }
}

/** Смещения задаются относительно исходной позы. Стенд и доска берут один и тот же кадр. */
export function prepareAstohanFigureRig(motion: Group, figure: Group): FigurePose | undefined {
  const pivots: Group[] = []
  figure.traverse(node => { if (node instanceof Group && node.name.startsWith('rig-')) pivots.push(node) })
  if (!pivots.length) return undefined
  batchPaintedParts(figure, new Set(pivots))
  const custom = customRigs.get(figure)?.()
  if (custom) return custom
  const joints = pivots.map(buildJoint)
  const standing = new Box3().setFromObject(figure, true)
  const dimensions = standing.getSize(new Vector3())
  const rootScale = motion.getWorldScale(new Vector3()).y || 1
  const lift = figure.userData.floating === true ? dimensions.y / rootScale * .15 : 0
  const upright = !joints.some(joint => joint.role === 'leg' && joint.name.startsWith('leg-'))
  const groundPose = preparePoseGrounding(motion, figure)
  let priming = false

  const applyPose = (pose: ActorPose, progress: number, crawl = 0) => {
    const t = Math.min(1, Math.max(0, progress))
    if (isCombatConditionPose(pose)) {
      const [pitch, roll] = combatConditionLean(pose, upright)
      motion.position.set(0, 0, 0)
      // Подвёрнутое плечо позволяет крупным фигуркам лечь с оружием в руке.
      motion.rotation.set((pose === 'unconscious' && upright ? 1 : pitch) * t, 0, roll * t)
      for (const joint of joints) {
        joint.node.rotation.copy(joint.rotation)
        joint.node.position.copy(joint.position)
        applyConditionToJoint(joint, pose, t, upright)
        if (pose === 'prone') {
          const brace = Math.sin(Math.PI * t)
          const stroke = crawl * joint.stride
          if (upright && joint.role === 'body') joint.node.rotation.x -= t * .24
          if (joint.role === 'arm') {
            joint.node.rotation.x -= stroke * .19 + brace * .34
            joint.node.rotation.z -= t * joint.side * .28
          }
          if (joint.role === 'elbow') joint.node.rotation.x += stroke * .24 - brace * .44
          if (joint.role === 'leg') {
            joint.node.rotation.x += stroke * .28 - brace * .42
            joint.node.rotation.z += joint.side * Math.max(0, -stroke) * .32
          }
          if (joint.role === 'head') joint.node.rotation.y += crawl * .13
        }
      }
      if (!priming) {
        const key = `${pose}:condition`
        groundPose.prime(key, () => {
          priming = true
          try { applyPose(pose, 1) } finally { priming = false }
          return () => { priming = true; try { applyPose(pose, t) } finally { priming = false } }
        })
        groundPose.apply(key, t)
      }
      return
    }
    const wave = Math.sin(2 * Math.PI * t)
    const offsetWave = Math.cos(2 * Math.PI * t)
    const pulse = Math.sin(Math.PI * t)
    const walking = pose === 'walk', idle = pose === 'idle'
    const attack = pose === 'attack' || pose === 'ranged-attack'
    const hit = pose === 'hit', death = pose === 'death', cast = pose === 'cast'
    const fall = death ? t * t * (3 - 2 * t) : 0
    const swing = attack ? Math.sin(Math.PI * t) * (.5 - Math.cos(Math.PI * t)) : 0
    motion.position.set(0, lift * (1 - fall) + (walking || idle ? (1 + wave) * .013 : 0), 0)
    motion.rotation.set(hit ? -pulse * .13 : 0, 0, death ? -fall * 1.44 : hit ? .17 * pulse : 0)
    for (const joint of joints) {
      const { node, role, side, stride, name } = joint
      node.rotation.copy(joint.rotation)
      node.position.copy(joint.position)
      if (role === 'body') {
        node.rotation.y += walking ? wave * .08 : idle ? .028 * wave : attack ? -.34 * swing : hit ? .13 * pulse : 0
        node.rotation.x += attack ? .19 * swing : death ? -.16 * fall : cast ? -.12 * pulse : 0
      } else if (role === 'head') {
        node.rotation.y += walking ? .08 * wave : idle ? .12 * wave : attack ? side * .10 * swing : 0
        node.rotation.x += walkOrIdle(walking, idle, offsetWave) + (attack ? -.44 * swing : hit ? .35 * pulse : death ? .34 * fall : cast ? -.27 * pulse : 0)
      } else if (role === 'arm' || role === 'elbow') {
        const elbow = role === 'elbow' ? .52 : 1
        node.rotation.x += elbow * (walking ? -.43 * wave * side : idle ? .04 * wave * side
          : attack ? -swing * (side < 0 ? 1.65 : .65) : hit ? -.38 * pulse : death ? -.52 * fall : cast ? -1.24 * pulse : 0)
        node.rotation.z += elbow * side * (attack ? -.25 * swing : hit ? .31 * pulse : death ? .68 * fall : cast ? .5 * pulse : 0)
      } else if (role === 'leg') {
        const frontClaw = name.endsWith('-front') && side < 0
        node.rotation.x += walking ? .42 * wave * stride : attack ? (frontClaw ? -.92 * swing : -.19 * swing * stride)
          : hit ? -.18 * pulse * stride : death ? fall * (.35 + stride * .18) : 0
      } else if (role === 'wing') {
        node.rotation.z += side * (walking ? -.57 * wave : idle ? -.12 * wave : attack ? -.67 * swing
          : hit ? .39 * pulse : death ? .85 * fall : cast ? -.75 * pulse : 0)
      } else if (role === 'tail') {
        node.rotation.y += walking ? wave * .32 : idle ? wave * .20 : attack ? .6 * swing : hit ? -.34 * pulse : death ? .27 * fall : cast ? .30 * pulse : 0
        node.rotation.x += name === 'tail' ? death ? .35 * fall : cast ? -.28 * pulse : 0 : walking ? .10 * offsetWave : 0
      } else if (role === 'jaw') {
        node.rotation.x += idle ? .06 * (1 + wave) : walking ? .08 * (1 + wave) : attack ? .78 * pulse : hit ? .36 * pulse : death ? .48 * fall : cast ? .49 * pulse : 0
      } else {
        node.rotation.x += side * (walking ? .31 * wave : idle ? .13 * wave : attack ? .64 * swing
          : hit ? -.39 * pulse : death ? .58 * fall : cast ? -.47 * pulse : 0)
        node.rotation.y += name.startsWith('swirl-') ? wave * .17 + (attack || cast ? pulse * .7 : fall) : 0
      }
    }
    if (death && !priming) {
      groundPose.prime('death', () => {
        priming = true
        try { applyPose(pose, 1) } finally { priming = false }
        return () => { priming = true; try { applyPose(pose, t) } finally { priming = false } }
      })
      groundPose.apply('death', t)
    }
  }
  return applyPose
}

function walkOrIdle(walking: boolean, idle: boolean, wave: number) {
  return walking ? .11 * wave : idle ? .065 * wave : 0
}
