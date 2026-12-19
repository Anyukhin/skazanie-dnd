import {
  BoxGeometry, BufferGeometry, Color, CylinderGeometry, DataTexture, DodecahedronGeometry,
  DoubleSide, Euler, Float32BufferAttribute, Group, LinearFilter, LinearMipmapLinearFilter,
  Matrix4, Mesh, Quaternion, SphereGeometry, TorusGeometry, Vector3,
} from 'three'
import { geometry, material, type Resources } from '../board3d-prop-resources'

export type Point = [number, number, number]
export const oak = '#864e32', cedar = '#b27543', walnut = '#482728', ink = '#241a27'
export const gilt = '#efb857', bronze = '#b9753e', iron = '#415065', steel = '#8fa4af'
export const flax = '#dab17a', linen = '#f6dfac', clay = '#bf5831', ash = '#7b7771'
export const wine = '#a32b3f', teal = '#177575', blue = '#203b63', jade = '#30765a'
export const moss = '#6d8438', bud = '#b9c84e', amber = '#ffe494'
export const sides = [-1, 1], half = Math.PI / 2, turn = 2 * Math.PI
const metals = new Set([gilt, bronze, iron, steel])
const wood = new Set([oak, cedar, walnut, '#342732', '#47333a', '#533935'])
const fabric = new Set([linen, flax, wine, teal, blue, '#b47043', '#cf752c'])
const unit: Point = [1, 1, 1], zero: Point = [0, 0, 0]

// В одном атласе волокна дерева, полотно, камень и следы патины.
// Развёртки отступают от границ четвертей, чтобы рисунки не смешивались.
function grain(pool: Resources) {
  const size = 128, tile = size / 2
  const pixels = new Uint8Array(size * size * 4)
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const stripe = Math.sin(y * .94 + .82 * Math.sin(x * .13) + 1.65 * Math.sin(x * .1 + y * .21))
    const noise = Math.sin(82.31 * x + 17.93 * y) * 45328
    const grit = (noise - Math.floor(noise)) - .5
    const spots = Math.sin(x * .31 + y * .49) * Math.sin(y * .61 - x * .25) + grit
    const stain = Math.max(0, spots - .42)
    const metal = x >= tile && y >= tile
    const grain = y < tile
      ? x < tile ? 15 * stripe - 27 * stripe ** 8 + 27 * grit : (x % 2 + y % 2 - 1) * 22 + 39 * grit
      : metal ? 24 * grit - 57 * stain : 66 * grit - 36 * stain + 7 * spots
    const l = Math.min(255, 222 + grain)
    const k = (x + y * size) * 4
    pixels[k] = l - (metal ? 65 * stain : 0)
    pixels[k + 1] = l
    pixels[k + 2] = l - (metal ? 12 * stain : 0)
    pixels[k + 3] = 255
  }
  const map = new DataTexture(pixels, size, size)
  map.generateMipmaps = true
  map.minFilter = LinearMipmapLinearFilter
  map.magFilter = LinearFilter
  map.needsUpdate = true
  pool.textures.add(map)
  return map
}

const finishes = ['matte', 'metal', 'light'] as const
type Finish = typeof finishes[number]

function coating(pool: Resources, finish: Finish) {
  const key = 'scenery/' + finish
  const preset = pool.materialPool.get(key)
  if (preset) return preset
  const map = pool.materialPool.get('scenery/matte')?.map ?? grain(pool)
  const options = finish === 'metal' ? { map, metalness: .56, roughness: .34 }
    : finish === 'light' ? { emissive: '#ffac3a', emissiveIntensity: 1.65 }
    : { map, roughness: .83 }
  return material(pool, key, '#ffffff', { ...options, vertexColors: true, side: DoubleSide })
}

class Batch {
  p: number[] = []
  uv: number[] = []
  rgb: number[] = []
  index: number[] = []

  build() {
    const mesh = new BufferGeometry()
    mesh.setAttribute('position', new Float32BufferAttribute(this.p, 3))
    mesh.setAttribute('uv', new Float32BufferAttribute(this.uv, 2))
    mesh.setAttribute('color', new Float32BufferAttribute(this.rgb, 3))
    mesh.setIndex(this.index)
    mesh.computeVertexNormals()
    return mesh
  }
}

/** Локальная мастерская запекает координаты, тон и рисунок до отправки на видеокарту. */
function workshop() {
  const batches = { matte: new Batch(), metal: new Batch(), light: new Batch() }
  const cube = new BoxGeometry(), sphere = new SphereGeometry(.5, 9, 6), shard = new DodecahedronGeometry(.5)
  const point = new Vector3(), color = new Color(), up = new Vector3(0, 1, 0)
  const matrix = new Matrix4(), orientation = new Quaternion()
  function frame(basis: Matrix4) {
    function put(shape: BufferGeometry, pigment: string, at: Point, size: Point, rotation: Point | Quaternion) {
      const out = pigment === amber ? batches.light : metals.has(pigment) ? batches.metal : batches.matte
      const start = out.p.length / 3, p = shape.attributes.position, uv = shape.attributes.uv
      const q = rotation instanceof Quaternion ? rotation : orientation.setFromEuler(new Euler(...rotation))
      matrix.compose(new Vector3(...at), q, new Vector3(...size)).premultiply(basis)
      const board = wood.has(pigment)
      const tile = board ? 0 : fabric.has(pigment) ? 1 : metals.has(pigment) ? 3 : 2
      color.set(pigment)
      for (let i = 0; i < p.count; i++) {
        point.fromBufferAttribute(p, i).applyMatrix4(matrix)
        out.p.push(point.x, point.y, point.z)
        const light = (.96 + .11 * Math.sin(point.x * 36 + point.y * 11 + point.z * 28))
        out.rgb.push(color.r * light, color.g * light, color.b * light)
        let u = uv.getX(i), v = uv.getY(i)
        if (board && (shape !== cube || size[1] > size[0])) [u, v] = [v, u]
        out.uv.push(.025 + (tile % 2) * .5 + u * .45, .025 + (tile >= 2 ? .5 : 0) + v * .45)
      }
      const index = shape.getIndex()
      if (index) for (let i = 0; i < index.count; i++) out.index.push(start + index.getX(i))
      else for (let i = 0; i < p.count; i++) out.index.push(start + i)
    }
    function box(c: string, at: Point, size: Point, r: Point = zero) { put(cube, c, at, size, r) }
    function oval(c: string, at: Point, size: Point, r: Point = zero) { put(sphere, c, at, size, r) }
    function rock(c: string, at: Point, size: Point, r: Point = zero) { put(shard, c, at, size, r) }
    function hoop(c: string, at: Point, radius: number, wire: number, r: Point = zero, arc = turn) {
      put(new TorusGeometry(radius, wire, 4, Math.max(6, Math.ceil((radius < .12 ? 12 : 18) * arc / turn)), arc), c, at, unit, r)
    }
    function drum(c: string, at: Point, radius: number, height: number, top = radius, r: Point = zero, count = 14) {
      put(new CylinderGeometry(top, radius, height, count), c, at, unit, r)
    }
    function rod(c: string, start: Point, end: Point, radius: number, top = radius, count = 7) {
      const a = new Vector3(...start), b = new Vector3(...end), diff = b.clone().sub(a)
      const shape = new CylinderGeometry(top, radius, diff.length(), count)
      put(shape, c, a.lerp(b, .5).toArray(), unit, orientation.setFromUnitVectors(up, diff.normalize()))
    }
    // Кромка, изгиб и орнамент используют одну и ту же параметризацию полотна.
    function sheet(c: string, cols: number, rows: number, sample: (u: number, v: number) => Point) {
      const p: number[] = [], uv: number[] = [], f: number[] = []
      for (let j = 0; j <= rows; j++) for (let i = 0; i <= cols; i++) {
        const u = i / cols, v = j / rows, a = p.length / 3
        p.push(...sample(u, v))
        uv.push(u, v)
        if (i && j) f.push(a - cols - 2, a - cols - 1, a, a, a - 1, a - cols - 2)
      }
      const g = new BufferGeometry()
      g.setAttribute('position', new Float32BufferAttribute(p, 3))
      g.setAttribute('uv', new Float32BufferAttribute(uv, 2))
      g.setIndex(f)
      put(g, c, zero, unit, zero)
    }
    function local(at: Point, r: Point = zero, scale = 1): Frame {
      const rel = new Matrix4().makeRotationFromEuler(new Euler(...r)).scale(new Vector3().setScalar(scale))
      return frame(rel.setPosition(...at).premultiply(basis))
    }
    return { box, oval, rock, hoop, drum, rod, sheet, local }
  }
  return { batches, frame: frame(new Matrix4()) }
}

export type Frame = ReturnType<typeof workshop>['frame']
export type Recipe = (frame: Frame, alternate: boolean) => void

/** Три возможных слоя на модель. В пуле живут только готовые сетки и материалы.
 * Исходные формы никогда не передаются рендереру. */
export function assemble(pool: Resources, key: string, recipe: Recipe, alternate: boolean) {
  const root = new Group()
  root.name = key
  root.userData.board3dPickable = false
  if (!pool.geometryPool.has(key + '/matte')) {
    const { frame, batches } = workshop()
    recipe(frame, alternate)
    // Единая нижняя точка нужна также у наклонных опор и рваного края ткани.
    let bottom = Infinity
    for (const { p } of Object.values(batches)) {
      for (let i = 1; i < p.length; i += 3) bottom = Math.min(bottom, p[i])
    }
    for (const { p } of Object.values(batches)) {
      for (let i = 1; i < p.length; i += 3) p[i] -= bottom
    }
    for (const layer of finishes) {
      const batch = batches[layer]
      if (batch.index.length) geometry(pool, key + '/' + layer, () => batch.build())
    }
  }
  for (const layer of finishes) {
    const shape = pool.geometryPool.get(key + '/' + layer)
    if (!shape) continue
    const mesh = new Mesh(shape, coating(pool, layer))
    mesh.name = key + '/' + layer
    mesh.userData.board3dPickable = false
    mesh.castShadow = layer !== 'light'
    mesh.receiveShadow = true
    root.add(mesh)
  }
  return root
}
