import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'

type CourtStyle = 'ares' | 'ivara' | 'oren' | 'mira'
type Orientation = 'glb' | 'procedural'
type Point = [number, number, number]

const TAU = Math.PI * 2

function surface(color: string, metalness = 0, roughness = .82) {
  return new THREE.MeshStandardMaterial({ color, metalness, roughness })
}

function cloth() {
  return new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: .92 })
}

function anchor(root: THREE.Object3D, ...names: string[]) {
  for (const name of names) {
    const joint = root.getObjectByName(name)
    if (joint) return joint
  }
  return root
}

function tint(root: THREE.Object3D, color: string, matches: (object: THREE.Mesh, material: THREE.MeshStandardMaterial) => boolean) {
  root.traverse(node => {
    if (!(node instanceof THREE.Mesh)) return
    for (const material of Array.isArray(node.material) ? node.material : [node.material]) {
      if (material instanceof THREE.MeshStandardMaterial && matches(node, material)) material.color.set(color)
    }
  })
}

function hide(root: THREE.Object3D, ...names: string[]) {
  for (const name of names) {
    const part = root.getObjectByName(name)
    if (part) part.visible = false
  }
}

function addPart(parent: THREE.Object3D, mesh: THREE.Mesh, name: string) {
  mesh.name = 'astohan-npc-' + name
  mesh.castShadow = true
  mesh.receiveShadow = true
  mesh.userData.board3dPickable = false
  parent.add(mesh)
}

function decorate(parent: THREE.Object3D, frame: THREE.Object3D, transform: THREE.Matrix4) {
  const toJoint = parent.matrixWorld.clone().invert().multiply(frame.matrixWorld).multiply(transform)
  return (name: string, material: THREE.Material, ...pieces: THREE.BufferGeometry[]) => {
    let geometry = pieces[0]
    if (pieces.length > 1) {
      const patches = pieces.map(piece => {
        const patch = piece.index ? piece.toNonIndexed() : piece
        patch.deleteAttribute('uv')
        return patch
      })
      geometry = mergeGeometries(patches)!
      new Set([...pieces, ...patches]).forEach(piece => piece.dispose())
    }
    geometry.applyMatrix4(toJoint)
    addPart(parent, new THREE.Mesh(geometry, material), name)
  }
}

type Decorate = ReturnType<typeof decorate>

function sheet(
  columns: number, rows: number, point: (u: number, v: number) => Point,
  color?: (u: number, v: number) => THREE.Color,
) {
  const vertices: number[] = []
  const indices: number[] = []
  const colors: number[] = []
  for (let row = 0; row <= rows; row++) {
    for (let column = 0; column <= columns; column++) {
      const u = column / columns, v = row / rows
      vertices.push(...point(u, v))
      if (color) colors.push(...color(u, v).toArray())
      if (row < rows && column < columns) {
        const i = row * (columns + 1) + column
        indices.push(i, i + columns + 1, i + 1, i + 1, i + columns + 1, i + columns + 2)
      }
    }
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3))
  if (color) geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3))
  geometry.setIndex(indices)
  geometry.computeVertexNormals()
  return geometry
}

function ball(position: Point, radii: Point) {
  return new THREE.SphereGeometry(1, 12, 8).scale(...radii).translate(...position)
}

function bar(position: Point, dimensions: Point, roll = 0) {
  return new THREE.BoxGeometry(...dimensions).rotateZ(roll).translate(...position)
}

function path(points: Point[], radius: number, segments = 20) {
  return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points.map(point => new THREE.Vector3(...point))), segments, radius, 6)
}

function ring(position: Point, radius: number, tube: number) {
  return new THREE.TorusGeometry(radius, tube, 6, 16).translate(...position)
}

function plate(outline: [number, number][], z: number, depth: number) {
  const shape = new THREE.Shape(outline.map(point => new THREE.Vector2(...point)))
  return new THREE.ExtrudeGeometry(shape, { depth, steps: 1, bevelThickness: .012, bevelSize: .012, bevelSegments: 1 }).translate(0, 0, z)
}

function hairCap(female: boolean, color: string, silverTemples = false) {
  const hair = new THREE.Color(color), silver = new THREE.Color('#9c9b98')
  return sheet(36, 9, (u, v) => {
    const a = u * TAU, front = Math.cos(a)
    const edge = 1.32 - front * .51 + .13 * Math.sin(a * 3)
    const polar = .012 + v * edge
    const shape = Math.sin(polar) * (1 + .035 * Math.cos(a * 12))
    return [.105 * shape * Math.sin(a), (female ? 1.666 : 1.710) + .128 * Math.cos(polar),
      -.018 + .125 * shape * front]
  }, (u, v) => {
    const distanceFromPart = Math.min(u, 1 - u)
    const atTemple = distanceFromPart > .115 && distanceFromPart < .181 && v > .55 + .24 * Math.sin(u * TAU)
    return silverTemples && atTemple ? silver : hair
  })
}

function dressAres(root: THREE.Object3D, head: Decorate, torso: Decorate, orientation: Orientation) {
  const gold = surface('#d8aa52', .47, .47), sapphire = surface('#347ccb', .24, .25)
  gold.side = THREE.DoubleSide
  // Глубокие вырезы и отогнутые вершины читаются с высокой камеры доски.
  const bands = sheet(60, 3, (u, v) => {
    const a = u * TAU
    const peak = Math.max(0, 1 - Math.acos(Math.cos(5 * a)) / (Math.PI * .64))
    const height = .143 + .056 * Math.pow(Math.max(0, Math.cos(a)), 9)
    const top = 1.78 + peak * height
    const y = v === 0 ? 1.739 : v < .5 ? 1.757 : v < 1 ? top : top - .009
    const flare = 1 + .19 * peak * Math.min(1, v * 1.5)
    const rim = v === 1 ? flare - .10 : flare
    return [.114 * Math.sin(a) * rim, y, -.013 + .126 * Math.cos(a) * rim]
  })
  head('crown', gold, bands)
  head('crown-sapphire', sapphire, ...[-TAU / 5, 0, TAU / 5].map(a => {
    const size = a === 0 ? .034 : .022
    const radius = a === 0 ? .142 : .126
    return new THREE.OctahedronGeometry(size).scale(.81, 1.22, .62).rotateY(a)
      .translate(radius * Math.sin(a), a === 0 ? 1.823 : 1.799, -.013 + radius * Math.cos(a))
  }))
  if (orientation === 'procedural') head('grey-hair', cloth(), hairCap(false, '#b7b1a7'))
  tint(root, '#c5bdae', (_mesh, material) => material.name.startsWith('MI_Hair'))
  const fur = new THREE.Color('#e0d6be'), furShadow = new THREE.Color('#aa9d83')
  torso('mantle-ermine', cloth(), sheet(44, 6, (u, v) => {
    const a = .33 + (TAU - .66) * u, c = Math.cos(a)
    const waves = Math.cos(a * 18)
    const frontDrop = Math.max(0, c) * v
    return [(.109 + .325 * v + .015 * v * waves) * Math.sin(a), 1.562 - .146 * v - .132 * frontDrop + .012 * v * waves,
      (.103 + .079 * v) * c - .021]
  }, (u, v) => fur.clone().lerp(furShadow, v * (.13 + .25 * Math.sin(u * TAU * 19) ** 2))))

  const velvet = new THREE.Color('#2a4b72'), brocade = new THREE.Color('#c89e56')
  torso('cape', cloth(), sheet(48, 15, (u, v) => {
    const gap = .34 + .85 * Math.min(1, v * 2.2) - .13 * v
    const angle = gap + (TAU - 2 * gap) * u
    const fold = Math.cos(12 * angle + v)
    const shoulder = Math.min(1, v * 5)
    const width = .124 + .235 * shoulder + .174 * v
    const depth = .121 + .074 * shoulder + .101 * v
    const side = Math.sin(angle)
    const hem = 1.544 - 1.169 * v - .052 * shoulder * Math.abs(side) + .06 * v * side + .023 * v * fold
    return [(width + .019 * v * fold) * side + .08 * v ** 2, hem,
      (depth + .024 * v * fold) * Math.cos(angle) - .15 * v]
  }, (u, v) => (u < .038 || u > .962 || v >= .93 ? brocade : velvet).clone()
    .multiplyScalar(.80 + .19 * Math.cos(u * TAU * 8 + v) ** 2)))

  torso('royal-breastplate', surface('#788791', .49, .53), plate([
    [-.21, 1.421], [-.113, 1.49], [.114, 1.49], [.21, 1.421], [.177, 1.126], [0, 1.065], [-.174, 1.126],
  ], .105, .060))
  torso('royal-clasp', gold,
    ball([-.122, 1.398, .188], [.044, .047, .023]), ball([.122, 1.398, .188], [.044, .047, .023]),
    path([[-.122, 1.392, .203], [0, 1.348, .190], [.122, 1.392, .203]], .010),
    path([[-.111, 1.293, .181], [0, 1.233, .179], [.111, 1.293, .181]], .008),
    path([[-.098, 1.240, .181], [0, 1.181, .179], [.098, 1.240, .181]], .006))
}

function makeHorn() {
  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, .12, .006), new THREE.Vector3(.012, .017, .038),
    new THREE.Vector3(.020, -.082, .103), new THREE.Vector3(.020, -.095, .239),
  ])
  const segments = 20, sides = 10
  const tube = new THREE.TubeGeometry(curve, segments, 1, sides)
  const vertices = tube.getAttribute('position'), point = new THREE.Vector3()
  const radius = (t: number) => .012 + .066 * t ** 1.9
  for (let i = 0; i <= segments; i++) {
    const t = i / segments, center = curve.getPointAt(t)
    for (let j = 0; j <= sides; j++) {
      const index = i * (sides + 1) + j
      point.fromBufferAttribute(vertices, index).sub(center).multiplyScalar(radius(t)).add(center)
      vertices.setXYZ(index, point.x, point.y, point.z)
    }
  }
  tube.computeVertexNormals()
  const tip = curve.getPointAt(1), axis = curve.getTangentAt(1)
  const rotate = new THREE.Matrix4().makeRotationFromQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), axis))
  const rim = new THREE.TorusGeometry(radius(1), .013, 6, 20).applyMatrix4(rotate).translate(tip.x, tip.y, tip.z)
  const mouth = new THREE.CircleGeometry(.070, 16).applyMatrix4(rotate)
    .translate(tip.x - .024 * axis.x, tip.y - .024 * axis.y, tip.z - .024 * axis.z)
  return { tube, rim, mouth }
}

function dressIvara(root: THREE.Object3D, head: Decorate, torso: Decorate, hand: Decorate) {
  head('marshal-hair', cloth(), hairCap(true, '#211f22', true))
  const steel = surface('#82939c', .47, .49), accents = surface('#acb9bc', .47, .50)
  torso('steel-cuirass', steel,
    plate([[-.174, 1.42], [-.112, 1.476], [.112, 1.476], [.174, 1.42], [.178, 1.23], [.087, 1.153], [-.087, 1.153], [-.178, 1.23]], .115, .048),
    plate([[-.141, 1.218], [.141, 1.218], [.116, 1.081], [.071, 1.05], [-.071, 1.05], [-.116, 1.081]], .133, .030))
  const pad = (side: number, y: number, size: number) => plate([
    [.119 * side, 1.493 + y], [.206 * side, 1.568 + y], [(.265 + size) * side, 1.543 + y],
    [(.277 + size) * side, 1.449 + y], [.202 * side, 1.422 + y], [.138 * side, 1.444 + y],
  ], -.105, .217)
  torso('marshal-pauldrons', steel, pad(1, -.036, -.037), pad(-1, .006, .048))
  torso('marshal-plate-ridges', accents,
    path([[-.145, 1.391, .172], [0, 1.32, .192], [.145, 1.391, .172]], .009),
    path([[-.13, 1.219, .177], [0, 1.172, .179], [.13, 1.219, .177]], .009))
  const indigo = new THREE.Color('#366397'), stitch = new THREE.Color('#789bb9')
  torso('marshal-half-cloak', cloth(), sheet(22, 13, (u, v) => {
    const a = .62 + .80 * v + (2.63 - .42 * v) * u
    const ripple = Math.sin(u * TAU * 4)
    const width = .148 + .135 * v + .018 * ripple * v
    return [(.054 + .11 * v) + width * Math.sin(a), 1.548 - v * (.30 + .13 * Math.sin(u * Math.PI)) + .015 * ripple * v,
      (.154 + .078 * v) * Math.cos(a) - .047 * v]
  }, (u, v) => (u < .055 || u > .945 || v > .92 ? stitch : indigo).clone()
    .multiplyScalar(.83 + .17 * Math.cos(u * TAU * 4) ** 2)))
  torso('marshal-clasp', accents, ball([.169, 1.482, .137], [.035, .037, .019]))
  const { tube, rim, mouth } = makeHorn()
  const horn = surface('#b89c68', .03, .73), brass = surface('#ad8c54', .39, .43), dark = surface('#3d3425')
  horn.side = THREE.DoubleSide
  dark.side = THREE.DoubleSide
  hand('signal-horn', horn, tube)
  hand('signal-horn-rim', brass, rim)
  hand('signal-horn-mouth', dark, mouth)
}

function fitArchiveRobe(root: THREE.Object3D, torso: Decorate, orientation: Orientation, geometry: THREE.BufferGeometry) {
  const material = cloth()
  const body = root.getObjectByName('Body')
  const joints = ['spine_03', 'spine_02', 'pelvis', 'thigh_l', 'thigh_r', 'calf_l', 'calf_r']
  const skeleton = body instanceof THREE.SkinnedMesh ? body.skeleton : null
  const bones = skeleton ? joints.map(name => skeleton.bones.findIndex(bone => bone.name === name)) : []
  if (orientation === 'procedural' || !skeleton || bones.includes(-1)) {
    torso('archive-robe', material, geometry)
    return
  }

  // Мантия сгибается вместе с поясом и ногами, когда архивист шагает
  // или падает. У переднего и заднего швов обе ноги делят нагрузку.
  const indices: number[] = [], weights: number[] = []
  const [chest, waist, hips, leftThigh, rightThigh, leftCalf, rightCalf] = bones
  const vertices = geometry.getAttribute('position')
  for (let i = 0; i < vertices.count; i++) {
    const y = vertices.getY(i)
    const left = .5 + .44 * THREE.MathUtils.clamp(vertices.getX(i) / .22, -1, 1)
    if (y >= 1.17) {
      const blend = THREE.MathUtils.smoothstep(y, 1.17, 1.38)
      indices.push(waist, chest, 0, 0)
      weights.push(1 - blend, blend, 0, 0)
    } else if (y >= .93) {
      const blend = THREE.MathUtils.smoothstep(y, .93, 1.17)
      indices.push(hips, waist, 0, 0)
      weights.push(1 - blend, blend, 0, 0)
    } else if (y >= .70) {
      const blend = THREE.MathUtils.smoothstep(y, .70, .93)
      indices.push(hips, leftThigh, rightThigh, 0)
      weights.push(blend, (1 - blend) * left, (1 - blend) * (1 - left), 0)
    } else {
      const blend = THREE.MathUtils.smoothstep(y, .46, .70)
      indices.push(leftThigh, rightThigh, leftCalf, rightCalf)
      weights.push(blend * left, blend * (1 - left), (1 - blend) * left, (1 - blend) * (1 - left))
    }
  }
  geometry.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(indices, 4))
  geometry.setAttribute('skinWeight', new THREE.Float32BufferAttribute(weights, 4))
  const robe = new THREE.SkinnedMesh(geometry, material)
  // GLTFLoader использует ту же матрицу для геометрии костюма в координатах GLB.
  robe.bind(skeleton, new THREE.Matrix4())
  addPart(root, robe, 'archive-robe')
}

function dressOren(root: THREE.Object3D, head: Decorate, torso: Decorate, orientation: Orientation) {
  if (orientation === 'procedural') head('grey-hair', cloth(), hairCap(false, '#827d79'))
  tint(root, '#918f89', (_mesh, material) => material.name.startsWith('MI_Hair'))
  const ash = surface('#a5a096'), wire = surface('#55514b', .43, .60)
  head('beard', ash,
    ball([0, 1.570, .079], [.067, .097, .045]),
    new THREE.ConeGeometry(.060, .175, 7).scale(1, 1, .62).rotateZ(Math.PI).rotateX(-.20).translate(0, 1.510, .068))
  head('spectacles-left', wire, ring([-.049, 1.708, .101], .040, .009), bar([0, 1.715, .106], [.029, .012, .016]))
  head('spectacles-right', wire, ring([.049, 1.708, .101], .040, .009))
  const wool = new THREE.Color('#282734'), seam = new THREE.Color('#636175')
  fitArchiveRobe(root, torso, orientation, sheet(44, 18, (u, v) => {
    const a = u * TAU, c = Math.cos(a), fold = Math.cos(a * 13)
    const shoulder = Math.sin(Math.PI * Math.min(v * 2.9, 1))
    const width = .087 + .124 * shoulder + .102 * Math.min(1, v * 4.6) + .057 * v * v
    const depth = .091 + .065 * shoulder + .052 * Math.min(1, v * 4) + .067 * v * v
    return [(width + .022 * v * fold) * Math.sin(a), 1.543 - 1.363 * v + .015 * v * fold,
      (depth + .025 * v * fold) * c - .013]
  }, (u, v) => (u < .029 || u > .971 || v > .935 ? seam : wool).clone()
    .multiplyScalar(.74 + .26 * Math.cos(u * TAU * 13) ** 2)))
  const leather = surface('#45372d'), brass = surface('#c6a16d', .37, .55)
  torso('archive-belt', leather, new THREE.CylinderGeometry(.204, .204, .049, 18, 1, true).scale(1, 1, .79).translate(0, .994, -.013))
  const keys = [[.116, .952, .145], [.156, .917, .135], [.187, .881, .120]] as const
  torso('archive-key', brass, ring([.148, .977, .144], .035, .008),
    ...keys.flatMap(([x, y, z], i) => [
      ring([x, y, z], .023 - .003 * i, .006),
      bar([x + .006, y - .045, z], [.012, .064, .012], .22),
      bar([x + .014, y - .074, z], [.028, .014, .013]),
    ]))
}

function dressMira(head: Decorate, torso: Decorate) {
  head('rider-hair', cloth(), hairCap(true, '#2c201b'))
  const darkHair = surface('#34251c'), hairLight = surface('#493327')
  const braid = new THREE.CatmullRomCurve3([
    new THREE.Vector3(.062, 1.696, -.115), new THREE.Vector3(.105, 1.582, -.114),
    new THREE.Vector3(.174, 1.485, -.053), new THREE.Vector3(.195, 1.375, .051),
    new THREE.Vector3(.190, 1.252, .151), new THREE.Vector3(.153, 1.115, .154),
  ])
  const strands = Array.from({ length: 3 }, (_, strand) => {
    const points = Array.from({ length: 25 }, (_, i): Point => {
      const t = i / 24, p = braid.getPointAt(t), curl = TAU * (t * 6 + strand / 3)
      const thickness = .022 * (1 - .59 * t ** 3)
      return [p.x + thickness * Math.cos(curl), p.y, p.z + thickness * Math.sin(curl)]
    })
    return path(points, strand === 2 ? .023 : .025, 38)
  })
  head('rider-braid', darkHair, strands[0], strands[1])
  head('rider-braid-edge', hairLight, strands[2])
  head('rider-braid-bind', surface('#a4864f'), ball([.154, 1.123, .153], [.032, .018, .031]))
  const hide = surface('#694832'), green = surface('#506248'), brushedLeather = surface('#a88251')
  torso('riding-kit', green, plate([
    [-.148, 1.416], [-.068, 1.446], [0, 1.418], [.068, 1.446], [.148, 1.416], [.153, 1.249],
    [.106, 1.154], [.154, 1.038], [0, 1.012], [-.148, 1.038], [-.104, 1.154], [-.152, 1.252],
  ], .115, .043))
  torso('riding-leather', hide,
    plate([[-.198, 1.475], [-.135, 1.489], [-.087, 1.42], [-.134, 1.342], [-.201, 1.382]], -.107, .236),
    plate([[.141, 1.453], [.185, 1.466], [.213, 1.411], [.172, 1.355], [.135, 1.387]], -.106, .20),
    bar([0, 1.197, .177], [.053, .526, .026], -.57),
    bar([-.01, 1.019, .170], [.34, .049, .028]),
    bar([-.166, .994, .140], [.092, .123, .073], -.17),
    new THREE.CylinderGeometry(.043, .034, .402, 9).rotateZ(.27).rotateX(-.20).translate(-.19, 1.254, -.187))
  torso('riding-straps', brushedLeather,
    path([[-.126, 1.385, .177], [-.083, 1.267, .185], [-.087, 1.051, .177]], .009),
    path([[.126, 1.385, .177], [.083, 1.267, .185], [.087, 1.051, .177]], .009),
    bar([0, 1.02, .194], [.057, .064, .016]),
    ...[-.03, 0, .028].map((offset, i) => bar([-.255 + offset, 1.503 + i * .021, -.225], [.013, .168, .020], .27)))
  const bowPoints: Point[] = [
    [-.283, .649, -.282], [-.244, .696, -.280], [-.069, .778, -.287], [.188, 1.075, -.275],
    [.411, 1.403, -.244], [.437, 1.570, -.224], [.492, 1.687, -.216],
  ]
  torso('riding-bow', surface('#9d6b3c', .05, .60), path(bowPoints, .023, 32))
  const bowstring = new THREE.LineCurve3(new THREE.Vector3(...bowPoints[0]), new THREE.Vector3(...bowPoints[bowPoints.length - 1]))
  torso('bowstring', brushedLeather, new THREE.TubeGeometry(bowstring, 1, .005, 5))
}

export function dressCourtNpc(root: THREE.Object3D, style: CourtStyle, orientation: Orientation): void {
  const procedural = orientation === 'procedural'
  const female = style === 'ivara' || style === 'mira'
  const frame = procedural ? root.getObjectByName('procedural-body') ?? root : root
  root.updateWorldMatrix(true, true)
  // Костюмы размечены на исходной модели лицом к +Z. Пересчёт в матрицу
  // кости сохраняет посадку при анимации и учитывает разворот встроенного тела.
  const headFrame = procedural ? new THREE.Matrix4().makeScale(-1.54, 1.22, -1.43)
    .setPosition(0, 1.12 - (female ? 1.665 : 1.704) * 1.22, 0) : new THREE.Matrix4()
  const torsoFrame = procedural ? new THREE.Matrix4().makeScale(-1.18, .59, -1.81).setPosition(0, .025, 0) : new THREE.Matrix4()
  const head = decorate(anchor(root, 'Head', 'head', 'rig-head'), frame, headFrame)
  const torso = decorate(anchor(root, 'spine_02', 'rig-torso'), frame, torsoFrame)
  hide(root, 'helmet', 'helmet-rim', 'helmet-crest', 'mage-hood', 'mage-hood-band', 'rogue-hood', 'Male_Ranger_Head_Hood')
  if (female) hide(root, 'Hair_Long', 'Hair_SimpleParted', 'Hair_Beard')

  switch (style) {
    case 'ares':
      dressAres(root, head, torso, orientation)
      break
    case 'ivara': {
      tint(root, '#7e8a99', (mesh, material) => material.name === 'MI_Peasant' || /^(?:torso-armor|hip-cloth)$/u.test(mesh.name))
      const handFrame = procedural
        ? new THREE.Matrix4().makeRotationY(Math.PI).scale(new THREE.Vector3(.79, .79, .79)).setPosition(.24, .455, -.035)
        : new THREE.Matrix4().makeTranslation(-.720, 1.425, .014)
      const hand = decorate(anchor(root, 'hand_r', 'rig-rightArm'), frame, handFrame)
      dressIvara(root, head, torso, hand)
      break
    }
    case 'oren':
      tint(root, '#575164', (mesh, material) => material.name === 'MI_Peasant' || /^(?:left|right)-(?:upper-arm|leg)$/u.test(mesh.name))
      dressOren(root, head, torso, orientation)
      break
    case 'mira':
      tint(root, '#cc9e78', mesh => mesh.name === 'Head_Face' || mesh.name === 'head-shape')
      tint(root, '#849073', (mesh, material) => material.name === 'MI_Peasant' || /^(?:torso-armor|hip-cloth)$/u.test(mesh.name))
      dressMira(head, torso)
      break
  }
}
