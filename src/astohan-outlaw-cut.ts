import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { grain, surface, tailor, weave } from './astohan-court-tailoring'

export type Point = [number, number, number]
export type Piece = THREE.BufferGeometry
export const tau = Math.PI * 2
export const gold = '#e9b457', brass = '#ad7242', iron = '#39404a', steel = '#8f9fac'
export const dark = '#251a1b', umber = '#563525', hide = '#8c5130', bone = '#e7cc9d'
export const sides = [-1, 1] as const

// Размеры выкроек в мм, начало у подошв, спереди +Z. У каждого ряда —
// высота, полуоси, окраска и отступ вдоль Z. Сдвиг краёв и сборки задаёт крой.
export type Row = [number, number, number, string, number?]
type Drape = (a: number, row: number, x: number, y: number, z: number) => [number, number, number, number?, string?]
export function cut(rows: Row[], drape?: Drape, columns = 32, start = -Math.PI, span = tau) {
  const colors = rows.map(row => new THREE.Color(row[3]))
  return weave(columns, rows.length - 1, (u, i) => {
    const a = start + span * u
    const [y, w, d, , offset = 0] = rows[i]
    const x = w * Math.sin(a), z = d * Math.cos(a) + offset
    const [px, py, pz, shade = 1, color] = drape?.(a, i, x, y, z) ?? [x, y, z]
    return [px, py, pz, (color ? new THREE.Color(color) : colors[i].clone()).multiplyScalar(shade)]
  })
}

export function paint(geometry: Piece, color: string) {
  const c = new THREE.Color(color)
  const attr = new Float32Array(geometry.getAttribute('position').count * 3)
  for (let i = 0; i < attr.length; i += 3) c.toArray(attr, i)
  return geometry.setAttribute('color', new THREE.BufferAttribute(attr, 3))
}

export function oval(color: string, position: Point, size: Point, tilt = 0) {
  const sphere = new THREE.SphereGeometry(1, 10, 7).scale(...size).rotateZ(tilt).translate(...position)
  return paint(sphere, color)
}

export function line(color: string, radius: number, ...points: Point[]) {
  const path = new THREE.CatmullRomCurve3(points.map(point => new THREE.Vector3(...point)))
  return paint(new THREE.TubeGeometry(path, points.length * 2, radius, 6), color)
}

export function hoop(color: string, r: number, width: number, point: Point, tilt = 0) {
  return paint(new THREE.TorusGeometry(r, width, 6, 20).rotateY(tilt).translate(...point), color)
}

// Полосы из прядей, очинов пера или свисающего меха. Направление задаёт
// изогнутый стержень, у краёв и в глубине пучка цвет темнее.
export function lock(color: string, width: number, start: Point, bend: Point, end: Point, thin = .53) {
  const path = new THREE.QuadraticBezierCurve3(...[start, bend, end].map(p => new THREE.Vector3(...p)))
  const axis = path.getTangent(.5)
  const side = axis.clone().cross(Math.abs(axis.z) > .85 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(0, 0, 1)).normalize()
  const tint = new THREE.Color(color)
  return weave(8, 6, (u, row) => {
    const v = row / 6, a = tau * u, size = width * [.18, .83, 1, .9, .68, .39, .012][row]
    const normal = path.getTangent(v).cross(side).normalize()
    const p = path.getPoint(v).addScaledVector(side, size * Math.cos(a)).addScaledVector(normal, size * thin * Math.sin(a))
    return [p.x, p.y, p.z, tint.clone().multiplyScalar((.73 + .33 * Math.sin(a) ** 2) * (row === 0 ? .55 : 1))]
  })
}

export function join(parts: Piece[]) {
  const merged = mergeGeometries(parts)!
  for (const part of parts) part.dispose()
  return merged.scale(.001, .001, .001)
}

export function workshop(body: THREE.SkinnedMesh) {
  const sew = tailor(body, (mesh, name) => {
    mesh.name = 'astohan-raider-' + name
    mesh.castShadow = mesh.receiveShadow = true
    mesh.userData.board3dPickable = false
    body.parent!.add(mesh)
  })
  const cloth = surface(.05, .82, ctx => {
    grain(ctx)
    ctx.fillStyle = '#ffffff83'
    ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height)
  }, 512)
  const trim = surface(.4, .45)
  const blend = (below: string, above: string, t: number): [string, number][] =>
    t <= 0 ? [[below, 1]] : t >= 1 ? [[above, 1]] : [[below, 1 - t], [above, t]]
  const spine = (y: number): [string, number][] => {
    if (y < 1.14) return blend('pelvis', 'spine_01', (y - .985) / .145)
    if (y < 1.26) return blend('spine_01', 'spine_02', (y - 1.14) / .12)
    return blend('spine_02', 'spine_03', (y - 1.26) / .105)
  }
  return {
    chest: (name: string, parts: Piece[], metal = false) => sew(name, metal ? trim : cloth, join(parts), (x, y) => {
      if (y >= .98) return spine(y)
      const fall = Math.min(.95, (.98 - y) * 3.8) * Math.min(1, Math.abs(x) * 9)
      return blend('pelvis', x < 0 ? 'thigh_r' : 'thigh_l', fall)
    }),
    head: (parts: Piece[]) => sew('headwear', cloth, join(parts), () => [['Head', 1]]),
    clasp: (parts: Piece[]) => sew('clasp', trim, join(parts), () => [['spine_03', 1]]),
    // У широких шаровар внутренний шов пересекает середину в Т-позе.
    // Его кость определяется выкройкой штанины, а не знаком координаты.
    leg: (parts: Piece[], side: number) => sew(side < 0 ? 'right-boot' : 'left-boot', cloth, join(parts), (_, y) => {
      const suffix = side < 0 ? '_r' : '_l'
      if (y < .27) return blend('foot' + suffix, 'calf' + suffix, (y - .08) / .09)
      if (y < .78) return blend('calf' + suffix, 'thigh' + suffix, (y - .48) / .12)
      return blend('thigh' + suffix, 'pelvis', (y - .85) / .15)
    }),
    sleeves: (parts: Piece[]) => sew('sleeves', cloth, join(parts), x => {
      const suffix = x < 0 ? '_r' : '_l'
      if (Math.abs(x) < .33) return blend('spine_03', 'upperarm' + suffix, (Math.abs(x) - .117) / .112)
      return blend('upperarm' + suffix, 'lowerarm' + suffix, (Math.abs(x) - .397) / .091)
    }),
  }
}
