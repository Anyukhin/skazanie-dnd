import * as THREE from 'three'

export type Dress = (name: string, material: THREE.Material, ...pieces: THREE.BufferGeometry[]) => void
type Paint = (ctx: CanvasRenderingContext2D) => void
type Vertex = [x: number, y: number, z: number, color: THREE.Color, textureY?: number]

const TAU = Math.PI * 2

export function surface(metalness: number, roughness: number, paint?: Paint, width = 1024) {
  const material = new THREE.MeshStandardMaterial({ metalness, roughness, vertexColors: true, side: THREE.DoubleSide })
  if (!paint || typeof document === 'undefined') return material
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = width / 2
  const ctx = canvas.getContext('2d')
  if (!ctx) return material
  paint(ctx)
  const map = new THREE.CanvasTexture(canvas)
  map.colorSpace = THREE.SRGBColorSpace
  material.map = map
  return material
}

// Ряды идут от горловины к подолу, середина развёртки приходится на грудь.
export function weave(columns: number, rows: number, vertex: (u: number, row: number) => Vertex) {
  const positions: number[] = [], colors: number[] = [], uv: number[] = [], indices: number[] = []
  for (let i = 0; i <= rows; i++) {
    for (let j = 0; j <= columns; j++) {
      const u = j / columns, [x, y, z, color, v = i / rows] = vertex(u, i)
      positions.push(x, y, z)
      uv.push(u, 1 - v)
      colors.push(...color.toArray())
      const n = i * (columns + 1) + j
      if (i < rows && j < columns) indices.push(n, n + columns + 1, n + 1, n + 1, n + columns + 1, n + columns + 2)
    }
  }
  const geo = new THREE.BufferGeometry().setIndex(indices)
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3))
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
  geo.computeVertexNormals()
  return geo
}

export function jewel(radius: number, color: string) {
  const gem = new THREE.IcosahedronGeometry(radius, 0).scale(1, 1.24, .58)
  const normals = gem.getAttribute('normal'), colors: number[] = []
  for (let i = 0; i < normals.count; i++) {
    colors.push(...new THREE.Color(color).multiplyScalar(1 + .68 * normals.getY(i)).toArray())
  }
  return gem.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3))
}


type Influence = [joint: string, weight: number]
export type Fit = (name: string, material: THREE.Material, geometry: THREE.BufferGeometry,
  bind: (x: number, y: number) => Influence[]) => void

// Как у GLTFLoader, координаты выкройки заданы до позы и масштабирования.
// У края сустава нагрузку делят соседние кости исходного скелета.
export function tailor(body: THREE.SkinnedMesh, add: (mesh: THREE.Mesh, name: string) => void): Fit {
  const joints = new Map(body.skeleton.bones.map((bone, index) => [bone.name, index]))
  return (name, material, geometry, bind) => {
    const points = geometry.getAttribute('position')
    const indices = new Uint16Array(points.count * 4), weights = new Float32Array(indices.length)
    for (let i = 0; i < points.count; i++) {
      const row = bind(points.getX(i), points.getY(i))
      for (let j = 0; j < row.length; j++) {
        const [joint, weight] = row[j]
        indices[i * 4 + j] = joints.get(joint)!
        weights[i * 4 + j] = weight
      }
    }
    geometry.setAttribute('skinIndex', new THREE.BufferAttribute(indices, 4))
    geometry.setAttribute('skinWeight', new THREE.BufferAttribute(weights, 4))
    const garment = new THREE.SkinnedMesh(geometry, material)
    garment.bind(body.skeleton, body.bindMatrix)
    add(garment, name)
  }
}

type Row = [y: number, width: number, depth: number, color: string, dip?: number, offset?: number]

// Вырез спереди меняется независимо от посадки воротника на затылке.
export function cut(rows: Row[], folds = 0, columns = 40) {
  return weave(columns, rows.length - 1, (u, i) => {
    const [y, width, depth, color, dip = 0, z = -.024] = rows[i]
    const a = 2 * Math.PI * (u - .5), s = Math.sin(a), c = Math.cos(a)
    const pleat = Math.cos(a * 12 + y) + .4 * Math.cos(a * 17 - y * 4)
    const ripple = folds * pleat
    const front = Math.max(0, c) * (1 - Math.abs(s))
    const shade = .9 + .09 * Math.cos(a * 5) ** 2 + 19 * ripple
    return [(width + ripple) * s, y - dip * front, z + (depth + ripple) * c + .009 * front ** 4,
      new THREE.Color(color).multiplyScalar(shade)]
  })
}

export function grain(ctx: CanvasRenderingContext2D) {
  const { width, height } = ctx.canvas
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, width, height)
  let seed = 2171
  const rand = () => (seed = seed * 16807 % 2147483647) / 2147483647
  ctx.fillStyle = '#452d223b'
  for (let i = 0; i < width * height / 15; i++) {
    ctx.fillRect(rand() * width, rand() * height, 1 + 4 * rand(), 1)
  }
}

export function sleeve(x0: number, y: number, z: number, side: number, rows: [number, number, string][]) {
  return weave(18, rows.length - 1, (u, i) => {
    const a = Math.PI * 2 * u, [dx, radius, color] = rows[i]
    const flute = Math.cos(6 * a + dx * 6)
    const r = radius * (1 + .04 * flute)
    return [side * (x0 + dx), y + r * Math.cos(a), z + r * Math.sin(a),
      new THREE.Color(color).multiplyScalar(.92 + .16 * flute)]
  })
}

// Две дорожки тесьмы на развёртке приходятся на наружный шов бриджей.
// Ромб повторяет вышивку края королевской мантии.
function galloon(ctx: CanvasRenderingContext2D) {
  ctx.fillStyle = '#36578c'
  ctx.fillRect(0, 0, 512, 256)
  ctx.translate(256, 0)
  ctx.fillStyle = '#142746'
  ctx.fillRect(-18, 0, 36, 256)
  ctx.fillStyle = '#efc068'
  ctx.lineWidth = 2
  ctx.strokeStyle = '#efc068'
  for (const x of [-18, -13, 11, 16]) ctx.fillRect(x, 0, 2, 256)
  for (let y = 0; y < 256; y += 24) {
    ctx.stroke(new Path2D('M0 0L8 12L0 24L-8 12Z'))
    ctx.fillRect(-2, 10, 4, 4)
    ctx.translate(0, 24)
  }
}

export function courtLegs(fit: Fit, style: 'ares' | 'ivara' | 'mira') {
  const king = style === 'ares', rider = style === 'mira'
  const braid = surface(.09, .76, king ? galloon : grain, 512), metal = surface(rider ? .11 : .37, rider ? .67 : .44)
  const gold = king ? '#efc068' : rider ? '#a07348' : '#b1a283'
  const bronze = king ? '#ab7134' : '#694526'
  const steel = rider ? '#774b31' : '#8d9193'
  const leather = rider ? '#50321f' : '#362928', dark = '#1c1619', polished = '#746661'
  for (const side of [-1, 1]) {
    const suffix = side > 0 ? 'l' : 'r', name = side > 0 ? 'left-' : 'right-'
    const thigh = 'thigh_' + suffix, calf = 'calf_' + suffix, foot = 'foot_' + suffix
    const axis = king ? .091 : .111
    const rows = [
      [1.104, .058, .078], [1.035, .063, .096], [.968, .081, .11], [.89, .096, .128], [.838, .10, .136],
      [.786, .094, .124], [.728, .087, .108], [.69, .082, .103], [.662, .09, .111],
      [.636, .077, .099], [.615, .082, .099], [.593, .072, .085], [.527, .055, .065],
    ]
    const cloth = weave(32, rows.length - 1, (u, i) => {
      const [y, width, depth] = rows[i], a = TAU * (u - .5), c = Math.cos(a), s = Math.sin(a)
      const seam = THREE.MathUtils.smoothstep(y, .783, .912)
      const crease = Math.cos(a * 9 + .09 * i) + .4 * Math.cos(a * 6 - .14 * i)
      const puff = (king ? .007 : .003) * crease * (1 - seam)
      const x = axis + width * c + puff * c - (king ? 0 : .016 * (1 - seam) * c)
      const shade = .73 + .17 * crease - (i === 7 || i === 9 ? .22 : 0)
      const silk = new THREE.Color(king ? '#ffffff' : rider ? '#533c2a' : '#323345').multiplyScalar(shade)
      const embroidery = king && Math.abs(u - .5) <= .063
      const hip = x + .068 * Math.min(c, 0) - .019 * Math.max(c, 0) - (axis - .091)
      return [side * THREE.MathUtils.lerp(Math.max(.004, x), Math.max(0, hip), seam),
        y + .014 * Math.sin(a * 2 + i * .72), -.032 + (depth + puff) * s,
        embroidery ? new THREE.Color('#ffffff') : silk]
    })
    fit(name + 'breeches', braid, cloth, (x, y) => {
      const top = THREE.MathUtils.smoothstep(y - Math.abs(x) * .16, .788, .931)
      const knee = 1 - THREE.MathUtils.smoothstep(y, .475, .62)
      const waist = THREE.MathUtils.smoothstep(y, .956, 1.074)
      return [['spine_02', waist], ['pelvis', top - waist], [thigh, 1 - top - knee], [calf, knee]]
    })

    // Выпуклый наколенник и тонкие канты на переходах к коже.
    // Высота, ширина, глубина, центр, металл или кожа, прогиб спереди.
    const sections: [number, number, number, number, string, number?][] = [
      [.571, .055, .061, -.036, dark], [.57, .085, .108, -.036, gold, .061],
      [.561, .087, .112, -.036, bronze, .061], [.528, .081, .128, -.035, '#b8af9f', .022],
      [.493, .072, .098, -.038, '#635b59', -.022], [.489, .073, .099, -.038, gold, -.022],
      [.485, .069, .086, -.038, dark, -.022], [.459, .076, .089, -.046, leather],
      [.45, .076, .09, -.046, bronze], [.446, .073, .084, -.046, dark],
      [.421, .071, .086, -.05, steel], [.351, .072, .087, -.063, '#a3998a'],
      [.217, .05, .063, -.065, polished], [.18, .049, .064, -.061, gold],
      [.174, .051, .067, -.061, bronze], [.17, .049, .063, -.061, leather],
      [.14, .052, .069, -.063, leather], [.127, .06, .076, -.058, polished],
      [.117, .057, .078, -.055, leather], [.095, .06, .102, -.031, leather],
      [.073, .062, .135, -.003, leather], [.064, .063, .148, .009, polished],
      [.057, .064, .151, .011, leather], [.031, .064, .154, .011, leather],
      [.028, .067, .156, .011, bronze], [.024, .067, .156, .011, dark],
      [.005, .067, .156, .011, dark], [.005, 0, 0, 0, dark],
    ]
    const boot = weave(20, sections.length - 1, (u, i) => {
      const [y, rx, rz, z, color, bend = 0] = sections[i], a = TAU * u
      const c = Math.cos(a), s = Math.sin(a), front = Math.max(0, c)
      const ridge = !rider && i <= 14 ? .009 * front ** 16 : 0
      const toe = i >= 20 ? Math.sign(s) * Math.abs(s) ** .68 : s
      const hide = rider && i < 13 && i !== 1 && i !== 5 && i !== 8
      const finish = hide ? (i < 6 ? '#895d39' : leather) : color
      return [side * axis + rx * toe, y + bend * front ** 4 * (rider ? .24 : 1), z + rz * c + ridge,
        new THREE.Color(finish).multiplyScalar(i < 15 ? .86 + .21 * Math.cos(a * 6) : 1)]
    })
    fit(name + 'greave', metal, boot, (_x, y) => {
      const tip = 1 - THREE.MathUtils.smoothstep(y, .088, .156)
      const knee = .56 * THREE.MathUtils.smoothstep(y, .483, .613)
      return [[calf, 1 - knee - tip], [foot, tip], [thigh, knee]]
    })
  }
}
