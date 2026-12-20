import * as T from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'

export type Merchant = 'marten' | 'torren' | 'elva' | 'ilara'
export type Villager = Merchant | 'lars' | 'toban' | 'lomar' | 'gedrik' | 'halvar' | 'watcher'
export type Point = [number, number, number]
export type Section = [height: number, width: number, depth: number, z: number, color: string, curve?: number]
type Vertex = [...Point, color: string, gain?: number, textureY?: number]
export const tau = 2 * Math.PI
export const sides = [-1, 1]

export function panel(columns: number, rows: number, point: (u: number, row: number) => Vertex) {
  const pos: number[] = [], color: number[] = [], uv: number[] = [], indices: number[] = []
  const tint = new T.Color()
  for (let i = 0; i <= rows; i++) {
    for (let j = 0; j <= columns; j++) {
      const u = j / columns, [x, y, z, pigment, gain = 1, v = i / rows] = point(u, i)
      pos.push(x, y, z)
      uv.push(u, 1 - v)
      tint.set(pigment).multiplyScalar(gain).toArray(color, color.length)
      if (i && j) {
        const n = i * (columns + 1) + j, b = n - columns - 1
        indices.push(n - 1, n, b, n - 1, b, b - 1)
      }
    }
  }
  const geo = new T.BufferGeometry().setIndex(indices)
  geo.setAttribute('position', new T.Float32BufferAttribute(pos, 3))
  geo.setAttribute('color', new T.Float32BufferAttribute(color, 3))
  geo.setAttribute('uv', new T.Float32BufferAttribute(uv, 2))
  geo.computeVertexNormals()
  return geo
}

// Развёртка от середины спины. Каждый профиль лежит в плоскости своего шва.
export function wrap(rows: Section[], folds = 0, columns = 48) {
  return panel(columns, rows.length - 1, (u, i) => {
    const [y, w, d, z, tint, bend = 0] = rows[i], a = tau * (u - .5)
    const pleat = Math.cos(12 * a + 3 * y) + .43 * Math.sin(17 * a - 7 * y)
    const f = folds * pleat
    return [(w + f) * Math.sin(a), y + bend * Math.max(0, Math.cos(a)) ** 4,
      z + (d + f) * Math.cos(a), tint, 1 + f * 23, (rows[0][0] - y) / (rows[0][0] - rows.at(-1)![0])]
  })
}

export function paint(geo: T.BufferGeometry, color: string) {
  const n = geo.getAttribute('position').count, colors = new Float32Array(3 * n), tint = new T.Color(color)
  for (let i = 0; i < n; i++) tint.toArray(colors, 3 * i)
  return geo.setAttribute('color', new T.BufferAttribute(colors, 3))
}

export function bead(at: Point, size: Point, tint: string) {
  return paint(new T.SphereGeometry(1, 10, 7).scale(...size).translate(...at), tint)
}

export function cord(points: Point[], width: number, tint: string, tip = width, segments = points.length * 2) {
  const path = new T.CatmullRomCurve3(points.map(p => new T.Vector3(...p)))
  const geo = new T.TubeGeometry(path, segments, width, 6), pos = geo.getAttribute('position')
  if (tip !== width) {
    const p = new T.Vector3()
    for (let i = 0; i <= segments; i++) {
      const center = path.getPointAt(i / segments)
      for (let j = 0; j <= 6; j++) {
        const n = i * 7 + j
        p.fromBufferAttribute(pos, n).lerp(center, (1 - tip / width) * (i / segments) ** 1.6)
        pos.setXYZ(n, p.x, p.y, p.z)
      }
    }
    geo.computeVertexNormals()
  }
  return paint(geo, tint)
}

export function finish(metalness = 0, draw?: (ctx: CanvasRenderingContext2D) => void) {
  const mat = new T.MeshStandardMaterial({ vertexColors: true, side: T.DoubleSide, roughness: .88 - metalness * .81, metalness })
  if (!draw || typeof document === 'undefined') return mat
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 512
  const ctx = canvas.getContext('2d')
  if (!ctx) return mat
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, 512, 512)
  draw(ctx)
  mat.map = new T.CanvasTexture(canvas)
  mat.map.colorSpace = T.SRGBColorSpace
  return mat
}

function join(parts: T.BufferGeometry[]) {
  if (parts.length === 1) return parts[0]
  const geo = mergeGeometries(parts)!
  parts.forEach(p => p.dispose())
  return geo
}

// Веса подола на бёдрах и голенях сохраняют просвет перед коленом на шаге.
// Ленты, карманы и отделка пользуются теми же весами, что и основа.
function drape(geo: T.BufferGeometry, skeleton: T.Skeleton, skirt: boolean) {
  const joints = ['Head', 'neck_01', 'spine_03', 'spine_02', 'pelvis', 'thigh_l', 'thigh_r', 'calf_l', 'calf_r']
    .map(name => skeleton.bones.findIndex(b => b.name === name))
  if (joints.includes(-1)) return false
  const [head, neck, chest, waist, hip, left, right, calfL, calfR] = joints
  const indices: number[] = [], weights: number[] = [], pos = geo.getAttribute('position')
  const { smoothstep } = T.MathUtils
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i)
    if (y >= .93) {
      const collar = y > 1.5 && Math.abs(x) < .102
      const [a, b, f] = collar ? y > 1.565
        ? [neck, head, smoothstep(y, 1.565, 1.61)]
        : [chest, neck, smoothstep(y, 1.5, 1.565)]
        : y > 1.17 ? [waist, chest, smoothstep(y, 1.17, 1.36)] : [hip, waist, smoothstep(y, .93, 1.17)]
      indices.push(a, b, 0, 0)
      weights.push(1 - f, f, 0, 0)
    } else {
      const l = smoothstep(x, -.115, .115)
      const swing = skirt ? .77 : .83 * smoothstep(pos.getZ(i), -.15, .12)
      const legs = swing * (1 - smoothstep(y, .735, .93))
      const thigh = smoothstep(y, .44, .615)
      if (Math.abs(x) < .083 && thigh < 1) {
        indices.push(hip, calfL, calfR, 0)
        weights.push(1 - legs, l * legs, (1 - l) * legs, 0)
      } else {
        indices.push(hip, left, right, x > 0 ? calfL : calfR)
        weights.push(1 - legs, thigh * legs * l, thigh * legs * (1 - l), (1 - thigh) * legs)
      }
    }
  }
  geo.setAttribute('skinIndex', new T.Uint16BufferAttribute(indices, 4))
  geo.setAttribute('skinWeight', new T.Float32BufferAttribute(weights, 4))
  return true
}

export function tailor(root: T.Object3D, procedural: boolean, female = false) {
  const find = (name: string) => root.getObjectByName(name)
  const frame = procedural ? find('procedural-body') ?? root : root
  const body = find('Body') ?? find('Male_Ranger_Body')
  root.updateWorldMatrix(true, true)
  const cloth = finish(), brass = finish(.44)
  function add(mesh: T.Mesh, parent: T.Object3D, name: string) {
    mesh.name = 'astohan-npc-' + name
    mesh.castShadow = mesh.receiveShadow = true
    mesh.userData.board3dPickable = false
    parent.add(mesh)
  }
  function fit(bone: string, transform = new T.Matrix4(), flexible = false) {
    const joint = find(bone) ?? find(procedural ? 'rig-torso' : 'spine_02') ?? root
    const toJoint = joint.matrixWorld.clone().invert().multiply(frame.matrixWorld).multiply(transform)
    return (name: string, mat: T.Material, ...pieces: T.BufferGeometry[]) => {
      const geo = join(pieces)
      if (flexible && body instanceof T.SkinnedMesh && drape(geo, body.skeleton, female)) {
        const mesh = new T.SkinnedMesh(geo, mat)
        mesh.bind(body.skeleton, body.bindMatrix)
        add(mesh, root, name)
      } else add(new T.Mesh(geo.applyMatrix4(toJoint), mat), joint, name)
    }
  }
  const head = procedural ? fit('rig-head', new T.Matrix4().makeScale(-1.51, 1.24, -1.43).setPosition(0, 1.12 - 1.704 * 1.24, 0)) : fit('Head', female ? new T.Matrix4().makeTranslation(0, -.041, 0) : undefined)
  const torso = procedural ? fit('rig-torso', new T.Matrix4().makeScale(-1.12, .671, -1.22).setPosition(0, -.066, 0)) : fit('spine_02', undefined, true)
  function arm(side: number, lower: boolean) {
    if (!procedural) return fit((lower ? 'lowerarm_' : 'upperarm_') + (side < 0 ? 'r' : 'l'))
    const transform = new T.Matrix4().set(
      0, -side, 0, side * (1.459 - .24),
      -.83 * side, 0, 0, .88 + .83 * .192,
      0, 0, -1, -.068,
      0, 0, 0, 1)
    return fit(side < 0 ? 'rig-rightArm' : 'rig-leftArm', transform)
  }
  function shin(side: number) {
    if (!procedural) return fit(side < 0 ? 'calf_r' : 'calf_l')
    const transform = new T.Matrix4().makeScale(-1, .52, -1).setPosition(-side * .014, -.013, -.046)
    return fit(side < 0 ? 'rig-rightLeg' : 'rig-leftLeg', transform)
  }
  return { head, torso, arm, shin, cloth, brass, procedural }
}

export type Tailor = ReturnType<typeof tailor>
