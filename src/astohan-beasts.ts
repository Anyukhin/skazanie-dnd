import * as THREE from 'three'
import { addAstohanJoint } from './astohan-figure-rig'

type Point = [number, number, number]
type Section = [z: number, y: number, halfWidth: number, halfHeight: number]

const colors = {
  'brown-bear': ['#6b4933', '#402a20', '#b0845a', '#f1d2a0', '#e8a95a'],
  'dire-wolf': ['#66717a', '#354047', '#a7afaf', '#e8dcc5', '#e8b850'],
  lion: ['#d79a49', '#7e3f27', '#ecd197', '#f4e2ba', '#e9b14f'],
  jackal: ['#bb8852', '#523c32', '#e0bb86', '#eddfc1', '#ecae61'],
  'giant-boar': ['#755342', '#3f2b28', '#b17b65', '#f3d5a7', '#dc9e53'],
  'hell-hound': ['#40272a', '#261e29', '#84504a', '#ffd18f', '#ffc44e'],
  hyena: ['#ac835b', '#544036', '#d4ac81', '#eddbba', '#efbd68'],
} as const

export type AstohanBeastSlug = keyof typeof colors
type Material = THREE.MeshStandardMaterial
type Palette = { coat: Material; dark: Material; pale: Material; ivory: Material; eyes: Material }

const slugOf = (value: unknown) => String(value ?? '').trim().toLowerCase().replaceAll('_', '-').replace(/\s+/gu, '-')
export function isAstohanBeastSlug(value: unknown): value is AstohanBeastSlug {
  return Object.hasOwn(colors, slugOf(value))
}

function material(color: string) {
  return new THREE.MeshStandardMaterial({ color, flatShading: true, roughness: .88 })
}

function mesh(root: THREE.Group, name: string, geometry: THREE.BufferGeometry, paint: Material, position: Point = [0, 0, 0]) {
  const part = new THREE.Mesh(geometry, paint)
  part.name = name
  part.position.set(...position)
  part.castShadow = true
  part.receiveShadow = true
  part.userData.board3dPickable = false
  root.add(part)
  return part
}

function facet(root: THREE.Group, name: string, paint: Material, center: Point, size: Point) {
  const part = mesh(root, name, new THREE.SphereGeometry(1, 8, 5), paint, center)
  part.scale.set(...size)
  return part
}

// Сечения идут от хвоста к морде. Грани спины, боков и груди сходятся без швов.
const outline = [[-.52, -1], [.52, -1], [1, -.46], [1, .48], [.55, 1], [-.55, 1], [-1, .48], [-1, -.46]]

function volume(root: THREE.Group, name: string, paint: Material, sections: Section[]) {
  const vertices = sections.flatMap(([z, y, width, height]) =>
    outline.flatMap(([x, level]) => [x * width, y + level * height, z]))
  const indices: number[] = []
  const sides = outline.length
  const lastRing = (sections.length - 1) * sides
  for (let start = 0; start < lastRing; start += sides) {
    for (let corner = 0; corner < sides; corner += 1) {
      const a = start + corner
      const b = start + (corner + 1) % sides
      indices.push(a, b, a + sides, b, b + sides, a + sides)
    }
  }
  for (let corner = 1; corner < sides - 1; corner += 1) {
    indices.push(0, corner + 1, corner, lastRing, lastRing + corner, lastRing + corner + 1)
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3))
  geometry.setIndex(indices)
  geometry.computeVertexNormals()
  return mesh(root, name, geometry, paint)
}

function taper(root: THREE.Group, name: string, paint: Material, start: Point, end: Point, base: number, tip = 0) {
  const origin = new THREE.Vector3(...start)
  const axis = new THREE.Vector3(...end).sub(origin)
  const position = origin.addScaledVector(axis, .5)
  const part = mesh(root, name, new THREE.CylinderGeometry(tip, base, axis.length(), 6), paint, position.toArray())
  part.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), axis.normalize())
  return part
}

function bend(root: THREE.Group, name: string, paint: Material, radius: number, points: Point[]) {
  const path = new THREE.CatmullRomCurve3(points.map(point => new THREE.Vector3(...point)))
  mesh(root, name, new THREE.TubeGeometry(path, 8, radius, 5, false), paint)
}

type Leg = [x: number, y: number, z: number, width: number, bend: number]

function legs(torso: THREE.Group, paint: Palette, front: Leg, rear: Leg, feet: 'paw' | 'claw' | 'hoof' = 'paw') {
  for (const [end, [x, y, z, width, bend]] of [['front', front], ['rear', rear]] as const) {
    for (const side of [-1, 1]) {
      const leg = addAstohanJoint(torso, `leg-${side < 0 ? 'left' : 'right'}-${end}`, [side * x, y, z])
      const knee: Point = [0, -y * .56, bend]
      const ankle: Point = [0, -y + width * .62, 0]
      taper(leg, 'upper-leg', paint.coat, [0, 0, 0], knee, width, width * .66)
      taper(leg, 'lower-leg', paint.dark, knee, ankle, width * .66, width * .51)
      if (feet === 'hoof') {
        for (const split of [-1, 1]) {
          mesh(leg, 'cloven-hoof', new THREE.BoxGeometry(width * .61, width * .9, width * 1.26),
            paint.dark, [split * width * .34, -y + width * .45, width * .25])
        }
      } else {
        facet(leg, 'paw', paint.dark, [0, -y + width * .38, width * .23], [width * .84, width * .4, width * 1.1])
        if (feet === 'claw') {
          for (const toe of [-1, 0, 1]) {
            taper(leg, 'claw', paint.ivory, [toe * width * .38, -y + width * .24, width * .78],
              [toe * width * .44, -y + width * .1, width * 1.38], width * .14)
          }
        }
      }
    }
  }
}

function skull(torso: THREE.Group, paint: Palette, at: Point, cranium: Section[], muzzle: Section[]) {
  const head = addAstohanJoint(torso, 'head', at)
  volume(head, 'skull', paint.coat, cranium)
  volume(head, 'muzzle', paint.pale, muzzle)
  return head
}

function eyes(head: THREE.Group, paint: Palette, x: number, y: number, z: number, radius: number) {
  for (const side of [-1, 1]) {
    const brow = facet(head, 'brow', paint.dark, [side * x, y, z], [radius * 1.55, radius * 1.07, radius * 1.62])
    brow.rotation.y = side * .48
    facet(head, 'eye', paint.eyes, [side * (x + radius * .66), y, z + radius * .83],
      [radius * .58, radius * .52, radius * .81])
  }
}

function jaw(head: THREE.Group, paint: Palette, at: Point, width: number, length: number, height: number, tooth = 0) {
  const mandible = addAstohanJoint(head, 'jaw', at)
  volume(mandible, 'lower-jaw', paint.dark, [
    [-.025, -height * .28, width, height * .81],
    [length * .52, -height * .42, width * .92, height * .77],
    [length, -height * .16, width * .55, height * .44],
  ])
  if (tooth) {
    for (const side of [-1, 1]) {
      taper(head, 'fang', paint.ivory, [side * width * .74, at[1] + .04, at[2] + length * .72],
        [side * width * .68, at[1] + .04 - tooth, at[2] + length * .65], tooth * .25)
    }
  }
  return mandible
}

function bear(torso: THREE.Group, paint: Palette) {
  volume(torso, 'body', paint.coat, [
    [-.85, .75, .24, .28], [-.64, .84, .44, .4], [-.28, .86, .47, .43],
    [.19, .96, .52, .45], [.48, .98, .44, .44], [.77, .92, .31, .28],
  ])
  legs(torso, paint, [.34, .72, .42, .2, -.045], [.3, .57, -.57, .19, .1], 'claw')
  const head = skull(torso, paint, [0, 1.01, .63],
    [[-.12, .06, .31, .25], [.14, .06, .31, .24], [.31, .02, .25, .18]],
    [[.18, -.07, .23, .13], [.37, -.105, .18, .12], [.47, -.095, .14, .08]])
  for (const side of [-1, 1]) {
    facet(head, 'rounded-ear', paint.dark, [side * .23, .27, .01], [.108, .12, .067])
    facet(head, 'inner-ear', paint.coat, [side * .24, .274, .06], [.061, .074, .025])
    taper(head, 'cheek-fur', paint.coat, [side * .22, .0, .13], [side * .38, -.17, .08], .133)
  }
  facet(head, 'nose', paint.dark, [0, -.068, .467], [.123, .074, .055])
  eyes(head, paint, .24, .069, .278, .055)
  jaw(head, paint, [0, -.19, .17], .178, .276, .065, .072)
  const tail = addAstohanJoint(torso, 'tail', [0, .78, -.78])
  facet(tail, 'tail-stump', paint.dark, [0, -.07, -.105], [.15, .12, .183])
  return .91
}

function direWolf(torso: THREE.Group, paint: Palette) {
  volume(torso, 'body', paint.coat, [
    [-.86, .84, .19, .22], [-.63, .89, .29, .32], [-.2, .91, .265, .245],
    [.19, .91, .385, .43], [.51, .95, .37, .45], [.83, 1.005, .24, .24],
  ])
  legs(torso, paint, [.25, .75, .47, .132, -.04], [.215, .68, -.59, .14, .16])
  const head = skull(torso, paint, [0, 1.02, .68],
    [[-.11, .07, .266, .268], [.135, .09, .279, .263], [.315, .055, .23, .18]],
    [[.22, -.065, .213, .142], [.43, -.066, .166, .103], [.62, -.093, .11, .084]])
  volume(torso, 'ruff', paint.dark, [[-.06, 1.24, .182, .12], [.30, 1.12, .385, .341], [.62, 1.13, .322, .35], [.82, 1.07, .257, .277]])
  for (const side of [-1, 1]) {
    const ear = taper(head, 'pointed-ear', paint.coat, [side * .191, .269, .183], [side * .302, .571, .195], .113)
    ear.scale.z = .66
    const inner = taper(head, 'inner-ear', paint.dark, [side * .211, .319, .242], [side * .284, .515, .222], .065)
    inner.scale.z = .48
    taper(head, 'cheek-ruff', paint.coat, [side * .20, .01, .14], [side * .359, -.15, -.14], .138)
    taper(torso, 'neck-fur', paint.coat, [side * .275, 1.08, .46], [side * .42, .91, .19], .12)
  }
  facet(head, 'nose', paint.dark, [0, -.063, .622], [.115, .067, .055])
  eyes(head, paint, .203, .09, .282, .062)
  jaw(head, paint, [0, -.17, .2], .167, .39, .057, .112)
  const tail = addAstohanJoint(torso, 'tail', [0, .91, -.8])
  volume(tail, 'brush-tail', paint.dark, [[-.71, -.46, .024, .03], [-.53, -.35, .111, .099], [-.25, -.18, .145, .128], [.04, 0, .111, .095]])
  return .9
}

function lion(torso: THREE.Group, paint: Palette) {
  volume(torso, 'body', paint.coat, [
    [-.91, .76, .247, .22], [-.72, .78, .337, .295], [-.28, .762, .324, .241],
    [.28, .8, .392, .328], [.59, .89, .327, .295], [.83, .96, .248, .215],
  ])
  legs(torso, paint, [.25, .64, .49, .139, -.043], [.26, .605, -.65, .144, .175])
  const head = addAstohanJoint(torso, 'head', [0, 1.03, .57])
  volume(head, 'mane', paint.dark, [
    [-.3, .015, .248, .285], [-.087, .018, .413, .496], [.17, -.002, .506, .535],
    [.365, -.042, .414, .47], [.452, -.107, .275, .312],
  ])
  volume(head, 'face', paint.coat, [[.265, .107, .256, .254], [.42, .105, .286, .265], [.56, .06, .219, .202]])
  volume(head, 'muzzle', paint.pale, [[.43, -.038, .247, .144], [.593, -.061, .209, .112], [.665, -.077, .139, .084]])
  for (const side of [-1, 1]) {
    facet(head, 'rounded-ear', paint.coat, [side * .23, .312, .421], [.11, .11, .061])
    facet(head, 'inner-ear', paint.dark, [side * .236, .322, .463], [.068, .067, .023])
    taper(head, 'mane-flare', paint.dark, [side * .386, -.055, .19], [side * .575, -.295, .02], .138)
    taper(head, 'mane-tuft', paint.dark, [side * .33, -.24, .23], [side * .334, -.547, .11], .153)
  }
  facet(head, 'nose', paint.dark, [0, -.053, .665], [.133, .06, .043])
  eyes(head, paint, .2, .13, .528, .054)
  jaw(head, paint, [0, -.154, .41], .194, .231, .051, .082)
  const tail = addAstohanJoint(torso, 'tail', [0, .823, -.83])
  bend(tail, 'long-tail', paint.coat, .041, [[0, 0, .02], [.06, -.14, -.255], [.17, -.034, -.49], [.205, .215, -.621], [.185, .308, -.694]])
  const tuft = facet(tail, 'tail-tuft', paint.dark, [.18, .335, -.708], [.101, .171, .093])
  tuft.rotation.x = -.49
  return .79
}

function jackal(torso: THREE.Group, paint: Palette) {
  volume(torso, 'body', paint.coat, [
    [-.65, .63, .115, .145], [-.47, .655, .19, .192], [-.17, .66, .176, .145],
    [.12, .685, .231, .24], [.35, .712, .215, .258], [.63, .84, .145, .16],
  ])
  volume(torso, 'dark-saddle', paint.dark, [[-.6, .737, .08, .063], [-.43, .78, .133, .079],
    [.03, .834, .165, .074], [.28, .893, .174, .082], [.47, .907, .068, .056]])
  legs(torso, paint, [.155, .595, .32, .074, -.045], [.151, .538, -.455, .08, .1])
  const head = skull(torso, paint, [0, .884, .524],
    [[-.068, .036, .159, .161], [.123, .042, .184, .17], [.245, -.013, .129, .118]],
    [[.137, -.065, .144, .103], [.318, -.057, .091, .065], [.475, -.102, .052, .054]])
  for (const side of [-1, 1]) {
    const earRoot: Point = [side * .129, .155, .037]
    const earTip: Point = [side * .229, .53, .063]
    const ear = taper(head, 'oversized-ear', paint.coat, earRoot, earTip, .115)
    ear.scale.z = .64
    const inner = taper(head, 'inner-ear', paint.dark, [side * .144, .192, .09], [side * .219, .474, .09], .073)
    inner.scale.z = .4
  }
  facet(head, 'nose', paint.dark, [0, -.086, .477], [.059, .045, .042])
  eyes(head, paint, .13, .054, .204, .036)
  jaw(head, paint, [0, -.147, .153], .099, .31, .043, .053)
  const tail = addAstohanJoint(torso, 'tail', [0, .67, -.61])
  volume(tail, 'low-tail', paint.coat, [[-.42, -.244, .065, .071], [-.22, -.12, .095, .087], [.02, -.017, .081, .081]])
  volume(tail, 'tail-tip', paint.dark, [[-.598, -.326, .019, .029], [-.48, -.279, .058, .07], [-.39, -.23, .07, .071]])
  return .64
}

function boar(torso: THREE.Group, paint: Palette) {
  volume(torso, 'body', paint.coat, [
    [-.84, .61, .21, .18], [-.66, .65, .382, .29], [-.23, .731, .442, .37],
    [.2, .809, .468, .415], [.51, .824, .379, .382], [.75, .749, .275, .252],
  ])
  legs(torso, paint, [.287, .586, .438, .118, -.03], [.253, .494, -.595, .108, .115], 'hoof')
  const head = skull(torso, paint, [0, .809, .569],
    [[-.112, .041, .312, .292], [.186, -.061, .293, .229], [.476, -.199, .199, .153], [.63, -.228, .146, .11]],
    [[.57, -.218, .157, .106], [.693, -.218, .173, .118], [.742, -.224, .145, .093]])
  for (const side of [-1, 1]) {
    taper(head, 'ear', paint.dark, [side * .223, .229, .041], [side * .382, .457, -.024], .102)
    facet(head, 'nostril', paint.dark, [side * .067, -.2, .742], [.029, .022, .014])
  }
  eyes(head, paint, .265, -.006, .241, .048)
  const lower = jaw(head, paint, [0, -.256, .266], .214, .404, .096)
  for (const side of [-1, 1]) {
    bend(lower, 'tusk', paint.ivory, .043,
      [[side * .145, -.054, .257], [side * .259, -.019, .336], [side * .312, .088, .375], [side * .313, .145, .383]])
    taper(lower, 'tusk-point', paint.ivory, [side * .313, .143, .383], [side * .287, .252, .395], .043)
  }
  for (let index = 0; index < 7; index += 1) {
    const z = -.56 + .165 * index
    const y = .941 + .22 * Math.sin(index * .27)
    taper(torso, 'bristle', paint.dark, [0, y, z], [0, y + .245, z - .103], .111)
  }
  const tail = addAstohanJoint(torso, 'tail', [0, .64, -.799])
  bend(tail, 'curled-tail', paint.dark, .031, [[0, 0, 0], [0, .027, -.123], [-.027, .143, -.205],
    [-.06, .198, -.146], [-.068, .136, -.093]])
  return .71
}

function hellHound(torso: THREE.Group, paint: Palette) {
  const embers = material('#df552d')
  volume(torso, 'body', paint.coat, [
    [-.83, .776, .13, .155], [-.57, .835, .239, .245], [-.18, .852, .171, .16],
    [.173, .818, .303, .353], [.415, .918, .33, .337], [.73, .918, .22, .189],
  ])
  legs(torso, paint, [.215, .684, .418, .118, -.064], [.179, .589, -.56, .112, .175], 'claw')
  const head = skull(torso, paint, [0, .942, .572],
    [[-.111, .077, .261, .239], [.088, .078, .284, .228], [.305, .018, .223, .179]],
    [[.179, -.056, .21, .127], [.418, -.098, .159, .109], [.574, -.137, .127, .08]])
  for (const side of [-1, 1]) {
    taper(head, 'swept-ear', paint.dark, [side * .193, .196, .042], [side * .312, .557, -.233], .117)
    taper(head, 'burning-edge', embers, [side * .218, .207, .1], [side * .282, .406, -.065], .056)
    taper(head, 'cheek-ember', embers, [side * .268, .026, .153], [side * .199, -.104, .407], .052)
  }
  for (const [y, z, size] of [[1.05, -.22, .09], [1.162, -.035, .11], [1.219, .175, .14], [1.216, .405, .15]]) {
    taper(torso, 'ember-spine', embers, [0, y, z], [0, y + size * 1.98, z - size], size)
  }
  facet(head, 'nose', paint.dark, [0, -.103, .578], [.117, .07, .048])
  eyes(head, paint, .235, .07, .267, .065)
  const lower = jaw(head, paint, [0, -.178, .175], .191, .382, .089, .127)
  facet(lower, 'ember-throat', embers, [0, -.011, .173], [.126, .025, .148])
  const tail = addAstohanJoint(torso, 'tail', [0, .805, -.76])
  bend(tail, 'raised-tail', paint.dark, .057, [[0, 0, .04], [0, .039, -.22], [.093, .202, -.455], [.04, .42, -.61]])
  taper(tail, 'ember-tail-tip', embers, [.04, .377, -.596], [.0, .594, -.654], .085)
  return .81
}

function hyena(torso: THREE.Group, paint: Palette) {
  volume(torso, 'body', paint.coat, [
    [-.693, .538, .164, .147], [-.462, .602, .259, .213], [-.204, .719, .297, .241],
    [.089, .837, .359, .324], [.377, .974, .331, .382], [.64, .908, .242, .258],
  ])
  volume(torso, 'short-mane', paint.dark,
    [[-.316, .915, .079, .066], [.008, 1.097, .163, .129], [.24, 1.286, .182, .164], [.49, 1.261, .116, .124]])
  legs(torso, paint, [.242, .779, .385, .126, -.06], [.197, .456, -.457, .107, .12])
  const head = skull(torso, paint, [0, .931, .526],
    [[-.097, .07, .249, .228], [.123, .104, .247, .239], [.33, .016, .219, .175]],
    [[.186, -.075, .209, .134], [.43, -.139, .172, .112], [.538, -.14, .139, .082]])
  for (const side of [-1, 1]) {
    const ear = facet(head, 'round-ear', paint.dark, [side * .19, .303, .079], [.133, .159, .065])
    ear.rotation.z = -side * .3
    facet(head, 'inner-ear', paint.pale, [side * .204, .319, .129], [.078, .103, .026])
    for (const [x, y, z, radius, tilt] of [
      [.221, .689, -.533, .052, .42], [.258, .57, -.448, .035, 0], [.251, .788, -.34, .066, .47],
      [.285, .667, -.26, .049, 0], [.244, .927, -.146, .042, .69], [.318, .754, -.094, .067, 0],
      [.304, 1.011, .036, .063, .59], [.344, .817, .202, .041, 0], [.319, 1.11, .403, .051, 0],
    ]) {
      const spot = mesh(torso, 'coat-spot', new THREE.IcosahedronGeometry(), paint.dark, [side * x, y, z])
      spot.scale.set(.024, radius * .86, radius)
      spot.rotation.z = side * tilt
    }
  }
  facet(head, 'nose', paint.dark, [0, -.114, .54], [.127, .062, .05])
  eyes(head, paint, .205, .071, .29, .05)
  jaw(head, paint, [0, -.2, .173], .176, .35, .067, .089)
  const tail = addAstohanJoint(torso, 'tail', [0, .575, -.632])
  volume(tail, 'short-sloping-tail', paint.dark, [[-.397, -.287, .026, .023],
    [-.28, -.215, .072, .076], [-.126, -.122, .098, .094], [.029, 0, .084, .071]])
  return .75
}

const build = { 'brown-bear': bear, 'dire-wolf': direWolf, lion, jackal, 'giant-boar': boar, 'hell-hound': hellHound, hyena }

export function buildAstohanBeast(value: unknown): THREE.Group | null {
  const slug = slugOf(value)
  if (!isAstohanBeastSlug(slug)) return null
  const [coat, dark, pale, ivory, eyes] = colors[slug].map(material)
  const root = new THREE.Group()
  root.name = 'astohan-beast:' + slug
  root.userData.astohanBeastSlug = slug
  root.userData.board3dPickable = false
  const torso = addAstohanJoint(root, 'torso')
  const pivotHeight = build[slug](torso, { coat, dark, pale, ivory, eyes })
  // Переносим ось вращения в туловище, сохраняя исходную высоту лап.
  torso.position.y = pivotHeight
  for (const part of torso.children) part.position.y -= pivotHeight
  const bounds = new THREE.Box3().setFromObject(root, true)
  root.position.y -= bounds.min.y
  root.userData.astohanBeastHeight = bounds.max.y - bounds.min.y
  return root
}
