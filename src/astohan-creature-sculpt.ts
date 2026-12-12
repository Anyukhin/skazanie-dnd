import {
  BoxGeometry, BufferGeometry, Color, DataTexture, DodecahedronGeometry, Float32BufferAttribute, Group, LinearFilter,
  LinearMipmapLinearFilter, Mesh, MeshStandardMaterial, RepeatWrapping, SphereGeometry, Vector3,
} from 'three'
import { registerAstohanRig } from './astohan-figure-rig'

export type Point = [number, number, number]
type Ring = [x: number, y: number, z: number, width: number, depth: number, color: string]

export const joint = '#13192d', shade = '#112939', shell = '#16545e', jade = '#209886'
export const edge = '#96d4b0', horn = '#b07c4a', ivory = '#f9e3b5', tip = '#422436'

/** Обводы хитина, гребни и отростки. Цвет запечён в вершины и сохраняется при склейке. */
export function sculpture(emission = '#ff7112', roughness = .73, metalness = .08) {
  const chitin = new MeshStandardMaterial({ vertexColors: true, roughness, metalness })
  const glow = new MeshStandardMaterial({ color: emission === '#ff7112' ? '#ffc553' : emission, emissive: emission, emissiveIntensity: 1.3, roughness: .25 })

  function solid(parent: Group, at: Point, size: Point, pigment: string, geometry: BufferGeometry) {
    const uv = geometry.attributes.uv
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * size[0] * 8, uv.getY(i) * size[1] * 4)
    const colors = new Float32Array(geometry.attributes.position.count * 3)
    const color = new Color(pigment === 'eye' ? '#fff' : pigment)
    for (let i = 0; i < colors.length; i += 3) color.toArray(colors, i)
    geometry.setAttribute('color', new Float32BufferAttribute(colors, 3))
    const part = new Mesh(geometry, pigment === 'eye' ? glow : chitin)
    part.position.set(...at)
    part.scale.set(...size)
    parent.add(part)
    return part
  }

  function oval(parent: Group, at: Point, size: Point, pigment: string) {
    return solid(parent, at, size, pigment, new SphereGeometry(1, 12, 8))
  }
  function block(parent: Group, at: Point, size: Point, pigment: string) {
    return solid(parent, at, size, pigment, new BoxGeometry(1, 1, 1))
  }
  function rock(parent: Group, at: Point, size: Point, pigment: string) {
    return solid(parent, at, size, pigment, new DodecahedronGeometry(1))
  }

  // Кольца перпендикулярны оси сегмента. Перенос поперечной оси вдоль кривой
  // сохраняет ориентацию широких панцирных пластин и загнутых кончиков.
  function loft(parent: Group, rings: Ring[], sides = 12, keel = 0, wide: Point = [1, 0, 0], axis?: Point) {
    const vertices: number[] = [], colors: number[] = [], faces: number[] = [], uv: number[] = []
    const centers = rings.map(([x, y, z]) => new Vector3(x, y, z))
    const circumference = 1.52 * Math.PI * Math.max(...rings.map(r => r[3] + r[4]))
    let distance = 0
    const direction = new Vector3(), across = new Vector3(...wide), normal = new Vector3()
    const position = new Vector3(), color = new Color()
    rings.forEach(([, , , width, depth, pigment], i) => {
      if (axis) direction.set(...axis)
      else direction.subVectors(centers[Math.min(i + 1, centers.length - 1)], centers[Math.max(0, i - 1)]).normalize()
      normal.crossVectors(direction, across).normalize()
      if (normal.lengthSq() < .001) normal.set(0, 0, 1).cross(direction).normalize()
      across.crossVectors(normal, direction).normalize()
      if (i) distance += centers[i].distanceTo(centers[i - 1])
      for (let j = 0; j <= sides; j++) {
        const angle = j * Math.PI * 2 / sides - Math.PI / 2
        uv.push(j * circumference / sides, distance * 1.52)
        const u = Math.cos(angle), v = Math.sin(angle)
        const ridge = keel * Math.pow(Math.max(0, v), 16)
        position.copy(centers[i]).addScaledVector(across, u * width).addScaledVector(normal, (v + ridge) * depth)
        vertices.push(position.x, position.y, position.z)
        const mottling = .19 * Math.sin(position.x * 112 + position.y * 79 + position.z * 123)
        color.set(pigment).multiplyScalar(.91 + v * .24 + ridge * 2.8 + mottling)
        colors.push(color.r, color.g, color.b)
        if (!i || j === sides) continue
        const a = i * (sides + 1) + j
        faces.push(a - sides - 1, a - sides, a, a, a - sides, a + 1)
      }
    })
    const last = (rings.length - 1) * (sides + 1)
    for (let j = 1; j < sides - 1; j++) faces.push(0, j + 1, j, last, last + j, last + j + 1)
    const geometry = new BufferGeometry()
    geometry.setAttribute('position', new Float32BufferAttribute(vertices, 3))
    geometry.setAttribute('color', new Float32BufferAttribute(colors, 3))
    geometry.setAttribute('uv', new Float32BufferAttribute(uv, 2))
    geometry.setIndex(faces)
    geometry.computeVertexNormals()
    const normals = geometry.attributes.normal
    for (let i = 0; i < vertices.length / 3; i += sides + 1) {
      normal.fromBufferAttribute(normals, i).add(direction.fromBufferAttribute(normals, i + sides)).normalize()
      normals.setXYZ(i, normal.x, normal.y, normal.z)
      normals.setXYZ(i + sides, normal.x, normal.y, normal.z)
    }
    const part = new Mesh(geometry, chitin)
    parent.add(part)
    return part
  }

  function spine(parent: Group, from: Point, bend: Point, end: Point, r: number, base = shell, cap = ivory) {
    const delta = new Vector3(...bend).sub(new Vector3(...from)).normalize()
    const axis: Point = Math.abs(delta.x) > .84 ? [0, 0, 1] : [1, 0, 0]
    loft(parent, [
      [...from, r, r, base], [...bend, r * .61, r * .54, horn], [...end, .001, .001, cap],
    ], 8, .14, axis)
  }
  function limb(parent: Group, a: Point, b: Point, r: number, end: number, color: string, tipColor = color, sides = 10) {
    return loft(parent, [[...a, r, r, color], [...b, end, end, tipColor]], sides)
  }
  return { oval, loft, spine, limb, block, rock }
}

export type Sculpture = ReturnType<typeof sculpture>


/** Бесшовное зерно хитина. Раковины в панцире имеют тёмное дно и вытертый край. */
function shellRelief(wear: number) {
  let seed = 7249
  function random() {
    seed = Math.imul(seed, 1664525) + 1013904223 | 0
    return (seed >>> 0) / 4294967296
  }
  const size = 256
  const pixels = new Uint8ClampedArray(size * size * 4)
  for (let i = 0; i < pixels.length; i += 4) {
    const grain = 255 - (98 - random()*94) * wear
    pixels[i] = pixels[i + 1] = pixels[i + 2] = grain
    pixels[i + 3] = 255
  }
  for (let n = 0; n < 1450; n++) {
    const x = Math.floor(random()*size), y = Math.floor(random()*size)
    const radius = 1 + 5 * random()**5
    const stretch = .56 + random()*.44
    for (let j = -7; j <= 7; j++) for (let i = -7; i <= 7; i++) {
      const d = Math.sqrt(i*i + j*j / (stretch*stretch)) / radius
      if (d >= 1) continue
      const k = (((x + i) & 255) + size * ((y + j) & 255)) * 4
      const cavity = Math.min(1, (1-d)*2.5) * wear
      const g = pixels[k] * (1 - cavity * (radius > 2 ? .77 : .49)) + (j > 0 && d > .6 ? 68 : 0)
      pixels[k] = g
      pixels[k+1] = g + 9 * cavity
      pixels[k+2] = g + 12 * cavity
    }
  }
  const texture = new DataTexture(new Uint8Array(pixels.buffer), size, size)
  texture.wrapS = texture.wrapT = RepeatWrapping
  texture.magFilter = LinearFilter
  texture.minFilter = LinearMipmapLinearFilter
  texture.generateMipmaps = true
  texture.needsUpdate = true
  return texture
}

export function weatherSurface(root: Group, wear = 1) {
  const patina = shellRelief(wear)
  // Глаза и мягкая ткань щупалец не несут рисунка хитина.
  root.traverse(node => {
    if (!(node instanceof Mesh) || node.material.emissive?.getHex() || node.parent?.name.startsWith('rig-feeler') || !node.geometry.hasAttribute('uv')) return
    node.material.map = patina
    node.material.bumpMap = patina
    node.material.bumpScale = .004
  })
}


export const sides = [-1, 1]
export const dusk = '#1c1725', gold = '#c38c46', steel = '#647d8e', leather = '#6f3a29'
export const hand = (s: number) => s < 0 ? 'right' : 'left'

export function creature(name: string, emission?: string, roughness?: number, metalness?: number) {
  const root = new Group()
  root.name = name
  const tools = sculpture(emission, roughness, metalness)
  registerAstohanRig(root, () => {
    weatherSurface(root, .53)
    return undefined
  })
  function iris(parent: Group, x: number, y: number, z: number, w: number, tilt = .25) {
    const s = Math.sign(x)
    tools.oval(parent, [x, y, z], [w*1.35, w*.85, w*.66], dusk).rotation.z = s*tilt
    tools.oval(parent, [x, y, z+w*.34], [w, w*.5, w*.48], 'eye').rotation.z = s*tilt
    tools.oval(parent, [x, y, z+w*.8], [w*.15, w*.46, w*.12], dusk)
  }
  function fang(parent: Group, x: number, y: number, z: number, h: number, r: number, flare = 0) {
    tools.loft(parent, [[x, y, z, r, r, horn], [x+flare*.5, y+h*.53, z+r*.52, r*.6, r*.58, ivory],
      [x+flare, y+h, z, .001, .001, ivory]], 8)
  }
  return { root, ...tools, iris, fang }
}
