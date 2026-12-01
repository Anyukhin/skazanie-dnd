import * as THREE from 'three'
import { addAstohanJoint } from './astohan-figure-rig'

type Vec3 = [number, number, number]
type Paint = THREE.MeshStandardMaterial

function paint(color: string) {
  return new THREE.MeshStandardMaterial({ color, roughness: .83, flatShading: true, side: THREE.DoubleSide })
}

function base(profile: string) {
  const root = new THREE.Group()
  root.name = 'astohan-' + profile
  root.userData.actorProfile = profile
  root.userData.board3dPickable = false
  return root
}

function offset(root: THREE.Group, position: Vec3) {
  const group = new THREE.Group()
  group.position.set(...position)
  root.add(group)
  return group
}

function shape(root: THREE.Group, name: string, geometry: THREE.BufferGeometry, material: Paint, position: Vec3) {
  const mesh = new THREE.Mesh(geometry, material)
  mesh.name = name
  mesh.position.set(...position)
  mesh.castShadow = true
  mesh.receiveShadow = true
  mesh.userData.board3dPickable = false
  root.add(mesh)
  return mesh
}

function mass(root: THREE.Group, name: string, pos: Vec3, scale: Vec3, material: Paint, tilt = 0) {
  const mesh = shape(root, name, new THREE.SphereGeometry(1, 8, 6), material, pos)
  mesh.scale.set(...scale)
  mesh.rotation.x = tilt
  return mesh
}

function block(root: THREE.Group, name: string, pos: Vec3, size: Vec3, material: Paint, tilt = 0) {
  const mesh = shape(root, name, new THREE.BoxGeometry(...size), material, pos)
  mesh.rotation.x = tilt
  return mesh
}

function taper(root: THREE.Group, name: string, from: Vec3, to: Vec3, baseRadius: number, tipRadius: number, material: Paint) {
  const a = new THREE.Vector3(...from)
  const b = new THREE.Vector3(...to)
  const delta = b.clone().sub(a)
  const mesh = shape(root, name, new THREE.CylinderGeometry(tipRadius, baseRadius, delta.length(), 6), material, [0, 0, 0])
  mesh.position.copy(a).lerp(b, .5)
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), delta.normalize())
  return mesh
}

function taperedTube(root: THREE.Group, name: string, path: Vec3[], start: number, end: number, material: Paint) {
  const curve = new THREE.CatmullRomCurve3(path.map(point => new THREE.Vector3(...point)))
  const steps = (path.length - 1) * 4
  const sides = 6
  const geometry = new THREE.TubeGeometry(curve, steps, 1, sides)
  const positions = geometry.getAttribute('position')
  const vertex = new THREE.Vector3()
  for (let step = 0; step <= steps; step++) {
    const center = curve.getPointAt(step / steps)
    const radius = THREE.MathUtils.lerp(start, end, step / steps)
    for (let side = 0; side <= sides; side++) {
      const index = step * (sides + 1) + side
      vertex.fromBufferAttribute(positions, index).sub(center).multiplyScalar(radius).add(center)
      positions.setXYZ(index, vertex.x, vertex.y, vertex.z)
    }
  }
  return shape(root, name, geometry, material, [0, 0, 0])
}

const sides = [-1, 1] as const
const sideName = (side: number) => side < 0 ? 'left' : 'right'

function eyes(head: THREE.Group, x: number, y: number, z: number, size: number, dark: Paint, iris: Paint) {
  for (const side of sides) {
    const socket = mass(head, 'eye-socket', [side * x, y, z], [size * 1.20, size, size * .43], dark)
    socket.rotation.z = side * .28
    mass(head, 'eye', [side * x, y, z + size * .39], [size * .60, size * .57, size * .24], iris)
  }
}

function paw(leg: THREE.Group, x: number, y: number, z: number, width: number, fur: Paint, claw: Paint) {
  mass(leg, 'paw', [x, y, z], [width, .095, width * 1.34], fur)
  for (const toe of [-1, 0, 1]) {
    const offset = x + toe * width * .56
    taper(leg, 'claw', [offset, y, z + width * .84], [offset, y - .045, z + width * 1.56], width * .21, 0, claw)
  }
}

function buildQuadrupedLeg(leg: THREE.Group, side: number, hip: number, reach: number, width: number, fur: Paint, claw: Paint) {
  const knee: Vec3 = [side * width * .48, -hip * .48, -reach * .25]
  const ankle: Vec3 = [side * width * .75, -hip + .12, reach]
  mass(leg, 'haunch', [knee[0] / 2, knee[1] / 2, knee[2] / 2], [width, hip * .38, width * 1.15], fur)
  taper(leg, 'shin', knee, ankle, width * .73, width * .50, fur)
  paw(leg, ankle[0], -hip + .1, reach + width * .28, width * .82, fur, claw)
}

function quadrupedLeg(torso: THREE.Group, side: number, joint: string, position: Vec3, reach: number, width: number, fur: Paint, claw: Paint) {
  const leg = addAstohanJoint(torso, 'leg-' + sideName(side) + '-' + joint, position)
  buildQuadrupedLeg(leg, side, position[1], reach, width, fur, claw)
}

function membraneWing(torso: THREE.Group, side: number, pos: Vec3, span: number, rise: number, sweep: number, skin: Paint, rib: Paint) {
  const wing = addAstohanJoint(torso, 'wing-' + sideName(side), pos)
  const root: Vec3 = [0, 0, 0]
  const wrist: Vec3 = [side * span * .56, rise * .77, .12]
  const tip: Vec3 = [side * span, rise, -.19]
  const fingers: Vec3[] = [tip, [side * span * .85, rise * .27, -sweep * .68], [side * span * .56, rise * -.15, -sweep], [side * span * .11, -.18, -sweep * .75], root]
  const positions: number[] = []
  for (let index = 1; index < fingers.length; index++) {
    const end = fingers[index]
    const previous = fingers[index - 1]
    const scallop = new THREE.Vector3(...end).lerp(new THREE.Vector3(...previous), .5).lerp(new THREE.Vector3(...wrist), .19)
    positions.push(...wrist, ...previous, ...scallop.toArray(), ...wrist, ...scallop.toArray(), ...end)
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geometry.computeVertexNormals()
  shape(wing, 'membrane', geometry, skin, root)
  taper(wing, 'leading-edge', root, wrist, .077, .047, rib)
  for (const end of fingers.slice(0, -1)) taper(wing, 'wing-finger', wrist, end, .040, .010, rib)
  taper(wing, 'wrist-claw', wrist, [wrist[0] + side * .06, wrist[1] + .15, wrist[2] + .10], .054, 0, rib)
  return wing
}

function feather(root: THREE.Group, from: Vec3, tip: Vec3, width: number, material: Paint) {
  const start = new THREE.Vector3(...from)
  const end = new THREE.Vector3(...tip)
  const axis = end.clone().sub(start)
  const mesh = mass(root, 'feather', start.clone().lerp(end, .52).toArray(), [width, axis.length() * .55, width * .45], material)
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), axis.normalize())
}

function featherWing(torso: THREE.Group, side: number, pos: Vec3, span: number, rise: number, cover: Paint, flight: readonly Paint[]) {
  const wing = addAstohanJoint(torso, 'wing-' + sideName(side), pos)
  const elbow: Vec3 = [side * span * .53, rise * .64, .13]
  for (let index = 0; index < 7; index++) {
    const fraction = index / 6
    feather(wing, [elbow[0] * (.48 + .52 * fraction), elbow[1] * fraction, .04],
      [side * span * (.19 + .81 * fraction), rise * (-.14 + fraction), -.70 + .57 * fraction],
      span * .113, flight[index % flight.length])
  }
  feather(wing, [0, 0, 0], elbow, span * .16, cover)
  return wing
}

function owlBear() {
  const root = base('owlbear')
  const torso = addAstohanJoint(root, 'torso')
  const umber = paint('#704630')
  const sienna = paint('#a46d42')
  const dark = paint('#30221f')
  const ivory = paint('#e4caa1')
  const honey = paint('#f2aa46')

  mass(torso, 'bear-rump', [0, .72, -.34], [.49, .51, .64], umber)
  mass(torso, 'broad-shoulders', [0, 1.02, .26], [.73, .68, .67], sienna, -.20)
  for (const side of sides) {
    quadrupedLeg(torso, side, 'front', [side * .43, .94, .43], .18, .26, sienna, ivory)
    quadrupedLeg(torso, side, 'rear', [side * .36, .58, -.55], -.11, .21, umber, dark)
    for (let index = 0; index < 3; index++) {
      feather(torso, [side * (.27 + index * .11), 1.29 - index * .10, .55],
        [side * (.37 + index * .15), .88 - index * .10, .59], .145, index === 1 ? umber : sienna)
    }
  }
  const head = addAstohanJoint(torso, 'head', [0, 1.32, .63])
  mass(head, 'owl-skull', [0, .11, .075], [.48, .43, .35], umber)
  for (const side of sides) {
    mass(head, 'face-disc', [side * .19, .13, .35], [.25, .30, .094], ivory)
    taper(head, 'ear-tuft', [side * .27, .30, .10], [side * .46, .65, .08], .153, 0, sienna)
    block(head, 'owl-brow', [side * .20, .26, .42], [.28, .071, .105], sienna).rotation.z = side * .22
  }
  eyes(head, .19, .143, .438, .104, dark, honey)
  taper(head, 'hooked-beak', [0, .175, .46], [0, -.056, .55], .114, 0, honey)
  const jaw = addAstohanJoint(head, 'jaw', [0, -.067, .30])
  mass(jaw, 'lower-beak', [0, 0, .117], [.071, .053, .103], dark)
  return root
}

function chimera() {
  const root = base('chimera')
  const torso = addAstohanJoint(root, 'torso')
  const ocher = paint('#bd8047')
  const fur = paint('#754329')
  const cream = paint('#ded0ae')
  const horn = paint('#4a4538')
  const rust = paint('#a9462f')
  const ember = paint('#ffe074')
  const membrane = paint('#82708e')
  const dark = paint('#34232b')

  mass(torso, 'lion-flanks', [0, .76, .03], [.59, .42, .76], ocher)
  mass(torso, 'deep-chest', [0, .88, .41], [.53, .50, .44], fur)
  const hindquarters = addAstohanJoint(torso, 'leg-rear', [0, .67, -.49])
  for (const side of sides) {
    quadrupedLeg(torso, side, 'front', [side * .36, .70, .35], .09, .182, ocher, horn)
    buildQuadrupedLeg(offset(hindquarters, [side * .37, 0, 0]), side, .67, -.14, .17, fur, horn)
    membraneWing(torso, side, [side * .39, 1.14, -.14], .99, .28, .84, membrane, dark)
  }
  const lion = addAstohanJoint(torso, 'head-lion', [-.48, 1.12, .53])
  mass(lion, 'lion-mane', [0, .10, .055], [.33, .38, .29], fur)
  mass(lion, 'lion-face', [0, .12, .25], [.235, .255, .18], ocher)
  mass(lion, 'lion-muzzle', [0, -.015, .409], [.16, .104, .104], cream)
  mass(lion, 'lion-nose', [0, .046, .487], [.086, .052, .041], dark)
  eyes(lion, .102, .16, .406, .049, dark, ember)
  for (const side of sides) mass(lion, 'round-ear', [side * .21, .30, .17], [.096, .099, .060], ocher)

  const goat = addAstohanJoint(torso, 'head-goat', [.49, 1.19, .50])
  taper(goat, 'goat-neck', [-.14, -.24, -.10], [0, .13, .11], .217, .19, horn)
  mass(goat, 'goat-face', [0, .10, .28], [.185, .256, .21], cream, -.38)
  mass(goat, 'goat-nose', [0, -.035, .433], [.113, .076, .078], horn)
  taper(goat, 'goat-beard', [0, -.08, .35], [0, -.30, .41], .095, 0, cream)
  eyes(goat, .106, .144, .424, .038, dark, ember)
  for (const side of sides) {
    taperedTube(goat, 'goat-horn', [[side * .12, .28, .19], [side * .245, .43, .10], [side * .254, .56, -.01], [side * .17, .59, -.08]], .084, .005, horn)
  }

  const dragon = addAstohanJoint(torso, 'head', [0, 1.14, .27])
  taper(dragon, 'dragon-neck', [0, -.15, -.12], [0, .51, .22], .27, .164, rust)
  mass(dragon, 'dragon-skull', [0, .49, .30], [.223, .193, .23], rust)
  block(dragon, 'dragon-snout', [0, .47, .50], [.27, .14, .29], rust, -.13)
  eyes(dragon, .119, .53, .507, .044, dark, ember)
  for (const side of sides) taper(dragon, 'dragon-horn', [side * .135, .62, .24], [side * .206, .78, .08], .062, 0, cream)
  const jaw = offset(dragon, [0, .37, .27])
  block(jaw, 'dragon-jaw', [0, -.009, .213], [.232, .079, .31], horn)
  for (const side of sides) taper(jaw, 'dragon-fang', [side * .08, .025, .27], [side * .08, .115, .28], .030, 0, cream)
  const tail = addAstohanJoint(torso, 'tail', [0, .73, -.61])
  taperedTube(tail, 'lion-tail', [[0, 0, 0], [-.15, -.1, -.32], [-.29, .08, -.61], [-.38, .36, -.69]], .099, .035, ocher)
  mass(tail, 'tail-tuft', [-.39, .38, -.70], [.112, .165, .09], fur)
  return root
}

function manticore() {
  const root = base('manticore')
  const torso = addAstohanJoint(root, 'torso')
  const copper = paint('#bb6a43')
  const umber = paint('#512828')
  const ocher = paint('#e2aa6e')
  const cream = paint('#f2d5a2')
  const wingSkin = paint('#a96569')
  const orange = paint('#ffb34a')
  const dark = paint('#251b23')

  mass(torso, 'lion-body', [0, .72, -.13], [.49, .44, .86], copper)
  mass(torso, 'shoulder-mane', [0, .91, .41], [.56, .55, .40], umber)
  for (const side of sides) {
    quadrupedLeg(torso, side, 'front', [side * .32, .68, .43], .14, .18, copper, cream)
    quadrupedLeg(torso, side, 'rear', [side * .34, .63, -.56], -.15, .19, copper, cream)
    membraneWing(torso, side, [side * .38, 1.06, -.02], .91, .31, .95, wingSkin, umber)
  }

  const head = addAstohanJoint(torso, 'head', [0, 1.10, .57])
  mass(head, 'mane', [0, .08, .075], [.42, .43, .34], umber)
  mass(head, 'human-face', [0, .10, .325], [.247, .295, .128], ocher)
  mass(head, 'human-nose', [0, .076, .453], [.073, .092, .068], ocher)
  eyes(head, .109, .161, .432, .051, dark, orange)
  for (const side of sides) {
    block(head, 'furrowed-brow', [side * .103, .204, .438], [.140, .034, .041], umber).rotation.z = side * .22
    taper(head, 'pointed-ear', [side * .20, .21, .17], [side * .373, .39, .16], .101, 0, copper)
    feather(head, [side * .34, .13, .14], [side * .32, -.34, .29], .116, umber)
  }
  const jaw = addAstohanJoint(head, 'jaw', [0, -.075, .282])
  mass(jaw, 'grinning-mouth', [0, .025, .15], [.182, .107, .075], dark)
  block(jaw, 'teeth', [0, .047, .217], [.229, .053, .030], cream)
  mass(jaw, 'chin', [0, -.084, .144], [.145, .093, .088], ocher)

  const tail = addAstohanJoint(torso, 'tail', [0, .76, -.81])
  taperedTube(tail, 'arched-tail', [[0, 0, 0], [.16, .11, -.36], [.37, .53, -.46], [.52, .84, -.18], [.54, .84, .06]], .147, .085, umber)
  mass(tail, 'barbed-tail-club', [.55, .84, .11], [.176, .148, .255], copper, -.24)
  for (const side of sides) {
    taper(tail, 'side-barb', [.55 + side * .098, .85, .10], [.55 + side * .224, .98, .27], .065, 0, cream)
  }
  taper(tail, 'tip-barb', [.55, .84, .24], [.55, .74, .52], .104, 0, cream)
  taper(tail, 'top-barb', [.55, .93, .091], [.56, 1.12, .19], .082, 0, cream)
  return root
}

function wyvern() {
  const root = base('wyvern')
  const torso = addAstohanJoint(root, 'torso')
  const plum = paint('#566274')
  const charcoal = paint('#2d3443')
  const velvet = paint('#a26575')
  const pearl = paint('#c0b0a2')
  const gold = paint('#f2ad5a')
  const dark = paint('#2b1d28')

  mass(torso, 'wyvern-body', [0, .90, -.19], [.41, .43, .59], plum, .40)
  taper(torso, 'raised-neck', [0, .94, .13], [0, 1.49, .48], .271, .156, plum)
  taper(torso, 'breast', [0, .78, .28], [0, 1.48, .53], .19, .112, pearl)
  for (const side of sides) {
    const leg = addAstohanJoint(torso, sideName(side) + 'Leg', [side * .29, .81, -.10])
    mass(leg, 'thigh', [side * .05, -.18, .085], [.168, .294, .155], plum, -.27)
    taper(leg, 'hock', [side * .09, -.29, .17], [side * .14, -.57, -.05], .115, .070, charcoal)
    taper(leg, 'ankle', [side * .14, -.57, -.05], [side * .17, -.71, .14], .078, .061, plum)
    paw(leg, side * .17, -.71, .19, .121, plum, pearl)
    membraneWing(torso, side, [side * .27, 1.12, -.07], 1.09, .72, .98, velvet, charcoal)
  }

  const head = addAstohanJoint(torso, 'head', [0, 1.48, .48])
  mass(head, 'wyvern-skull', [0, .088, .105], [.245, .182, .211], plum)
  mass(head, 'long-snout', [0, .022, .321], [.155, .099, .246], charcoal, .13)
  eyes(head, .128, .12, .265, .047, dark, gold)
  for (const side of sides) {
    taper(head, 'swept-horn', [side * .142, .205, .035], [side * .259, .349, -.19], .082, 0, pearl)
    taper(head, 'cheek-spur', [side * .166, .004, .08], [side * .307, -.025, -.077], .081, 0, plum)
  }
  const jaw = addAstohanJoint(head, 'jaw', [0, -.041, .17])
  mass(jaw, 'lower-jaw', [0, -.029, .155], [.142, .074, .227], plum)
  for (const side of sides) taper(jaw, 'lower-fang', [side * .097, .01, .20], [side * .097, .102, .224], .036, 0, pearl)

  const tail = addAstohanJoint(torso, 'tail', [0, .86, -.64])
  taperedTube(tail, 'whip-tail', [[0, 0, 0], [-.24, -.19, -.31], [-.49, -.12, -.63], [-.73, .09, -.80]], .147, .068, plum)
  const tip = addAstohanJoint(tail, 'tail-sting', [-.73, .09, -.80])
  taperedTube(tip, 'arced-tip', [[0, 0, 0], [-.18, .22, .01], [-.25, .42, .10]], .076, .084, charcoal)
  taper(tip, 'hooked-stinger', [-.25, .42, .10], [-.29, .39, .39], .121, 0, pearl)
  return root
}

function basilisk() {
  const root = base('basilisk')
  const torso = addAstohanJoint(root, 'torso')
  const green = paint('#75834d')
  const moss = paint('#424f41')
  const stone = paint('#adb68a')
  const bone = paint('#ded0a0')
  const citron = paint('#eced68')
  const dark = paint('#252a27')

  mass(torso, 'low-scaled-body', [0, .43, -.02], [.43, .31, .83], green)
  for (const side of sides) {
    const prefix = 'leg-' + sideName(side)
    const middle = addAstohanJoint(torso, prefix + '-middle', [side * .28, .32, 0])
    const legs = [
      addAstohanJoint(torso, prefix + '-front', [side * .28, .32, .52]),
      offset(middle, [0, 0, .18]),
      offset(middle, [0, 0, -.18]),
      addAstohanJoint(torso, prefix + '-rear', [side * .28, .32, -.52]),
    ]
    for (const leg of legs) {
      const elbow: Vec3 = [side * .23, -.085, -.06]
      const wrist: Vec3 = [side * .32, -.224, .055]
      taper(leg, 'splayed-limb', [0, 0, 0], elbow, .123, .072, green)
      taper(leg, 'forefoot', elbow, wrist, .075, .052, moss)
      paw(leg, wrist[0], wrist[1], .10, .087, green, bone)
    }
  }
  for (let index = 0; index < 6; index++) {
    const z = .48 - index * .205
    taper(torso, 'dorsal-spike', [0, .63, z], [0, .94 - index * .02, z - .11], .091, 0, index % 2 ? green : stone)
  }
  const head = addAstohanJoint(torso, 'head', [0, .52, .57])
  mass(head, 'stone-brow', [0, .075, .18], [.35, .254, .29], moss)
  mass(head, 'wide-snout', [0, -.008, .36], [.292, .136, .23], green)
  for (const side of sides) {
    const brow = block(head, 'brow-plate', [side * .195, .183, .315], [.252, .08, .173], stone)
    brow.rotation.z = side * .30
    taper(head, 'cheek-spike', [side * .261, .036, .13], [side * .445, .017, .03], .095, 0, stone)
  }
  eyes(head, .178, .110, .412, .079, dark, citron)
  const jaw = addAstohanJoint(head, 'jaw', [0, -.072, .079])
  mass(jaw, 'lower-jaw', [0, -.032, .266], [.277, .075, .238], moss)
  for (const side of sides) taper(jaw, 'fang', [side * .176, .015, .385], [side * .17, .099, .40], .039, 0, bone)
  const tail = addAstohanJoint(torso, 'tail', [0, .38, -.63])
  taperedTube(tail, 'reptile-tail', [[0, 0, 0], [.07, -.13, -.36], [.29, -.23, -.66], [.52, -.21, -.75]], .199, .013, green)
  return root
}

function couatl() {
  const root = base('couatl')
  root.userData.floating = true
  const torso = addAstohanJoint(root, 'torso')
  const teal = paint('#2f9b9a')
  const emerald = paint('#418765')
  const blue = paint('#315d92')
  const yellow = paint('#f2d476')
  const vermilion = paint('#d36952')
  const dark = paint('#203b56')

  taperedTube(torso, 'rising-serpent', [[-.23, .25, -.43], [-.30, .39, .05], [.24, .55, .13], [.25, .81, .31], [0, 1.14, .47]], .202, .132, teal)
  taperedTube(torso, 'golden-throat', [[.29, .64, .245], [.34, .80, .37], [.216, .99, .51], [0, 1.15, .56]], .106, .099, yellow)
  for (const side of sides) {
    featherWing(torso, side, [.19 + side * .12, .76, .22], 1.01, .64, emerald, [yellow, blue, teal, blue, vermilion, yellow, vermilion])
  }

  const head = addAstohanJoint(torso, 'head', [0, 1.12, .47])
  mass(head, 'serpent-head', [0, .065, .126], [.205, .145, .253], emerald)
  mass(head, 'golden-muzzle', [0, .021, .291], [.161, .081, .145], yellow)
  eyes(head, .115, .098, .314, .052, dark, vermilion)
  for (const side of sides) {
    feather(head, [side * .107, .13, .148], [side * .278, .328, -.08], .099, vermilion)
    feather(head, [side * .07, .14, .167], [side * .119, .391, -.015], .087, yellow)
  }
  const jaw = addAstohanJoint(head, 'jaw', [0, .009, .075])
  mass(jaw, 'lower-jaw', [0, -.045, .179], [.138, .060, .183], yellow)

  const tail = addAstohanJoint(torso, 'tail', [-.23, .25, -.43])
  taperedTube(tail, 'coiled-serpent', [[0, 0, 0], [.33, -.067, -.15], [.68, -.101, .013], [.72, -.105, .30], [.48, -.094, .51]], .197, .033, teal)
  feather(tail, [.49, -.094, .50], [.30, -.07, .62], .065, vermilion)
  return root
}

function displacer() {
  const root = base('displacer-beast')
  const torso = addAstohanJoint(root, 'torso')
  const indigo = paint('#3e415d')
  const dark = paint('#252337')
  const purple = paint('#62506d')
  const thorn = paint('#c39494')
  const fangs = paint('#d9c9af')
  const eye = paint('#ddd584')

  mass(torso, 'long-cat-body', [0, .67, -.11], [.386, .348, .895], indigo)
  mass(torso, 'cat-shoulders', [0, .79, .45], [.449, .421, .384], purple)
  const hindquarters = addAstohanJoint(torso, 'leg-rear', [0, .64, -.62])
  for (const side of sides) {
    quadrupedLeg(torso, side, 'front', [side * .268, .71, .54], .12, .134, indigo, dark)
    quadrupedLeg(torso, side, 'middle', [side * .268, .59, -.07], -.09, .134, indigo, dark)
    buildQuadrupedLeg(offset(hindquarters, [side * .268, 0, 0]), side, .64, -.13, .134, indigo, dark)
  }
  const head = addAstohanJoint(torso, 'head', [0, .86, .66])
  mass(head, 'panther-head', [0, .032, .17], [.296, .236, .273], indigo)
  for (const side of sides) taper(head, 'cat-ear', [side * .185, .17, .127], [side * .24, .35, .072], .093, 0, dark)
  mass(head, 'cat-muzzle', [0, -.045, .348], [.207, .12, .111], purple)
  mass(head, 'cat-nose', [0, .003, .432], [.082, .059, .042], dark)
  eyes(head, .133, .108, .366, .062, dark, eye)
  const jaw = offset(head, [0, -.061, .164])
  mass(jaw, 'lower-jaw', [0, -.058, .139], [.175, .069, .137], dark)
  for (const side of sides) taper(jaw, 'cat-fang', [side * .098, -.038, .238], [side * .103, .071, .237], .029, 0, fangs)

  for (const side of sides) {
    const tendril = addAstohanJoint(torso, 'tendril-' + sideName(side), [side * .27, 1.00, .24])
    const tip: Vec3 = [side * .72, .37, .67]
    taperedTube(tendril, 'hooked-tentacle', [[0, 0, 0], [side * .29, .34, -.06], [side * .60, .52, .22], tip], .109, .062, purple)
    mass(tendril, 'barbed-pad', [tip[0], tip[1] - .021, tip[2] + .074], [.126, .073, .165], thorn, -.25)
    for (const barb of [-1, 0, 1]) taper(tendril, 'pad-barb', [tip[0] + barb * .061, tip[1] - .047, tip[2] + .13], [tip[0] + barb * .073, tip[1] - .15, tip[2] + .21], .033, 0, fangs)
  }
  const tail = addAstohanJoint(torso, 'tail', [0, .72, -.79])
  taperedTube(tail, 'cat-tail', [[0, 0, 0], [.22, -.04, -.36], [.31, .073, -.64], [.42, .26, -.71]], .089, .022, indigo)
  return root
}

function gorgon() {
  const root = base('gorgon')
  const torso = addAstohanJoint(root, 'torso')
  const steel = paint('#617983')
  const plate = paint('#8b9ca2')
  const dark = paint('#353f48')
  const pale = paint('#cbb597')
  const rust = paint('#d18b4f')
  const eye = paint('#f1b34f')

  mass(torso, 'armored-barrel', [0, .78, -.11], [.56, .46, .76], steel)
  mass(torso, 'withers', [0, .99, .33], [.568, .477, .485], dark)
  for (const side of sides) {
    for (let index = 0; index < 4; index++) {
      const segment = block(torso, 'flank-plate', [side * (.413 + .021 * (3 - index)), .88 + .025 * (3 - index), .23 - index * .230], [.166, .466, .219], index % 2 ? steel : plate, -.21)
      segment.rotation.z = side * .43
    }
    for (const [joint, z, height] of [['front', .41, .71], ['rear', -.54, .65]] as const) {
      const leg = addAstohanJoint(torso, 'leg-' + sideName(side) + '-' + joint, [side * .337, height, z])
      mass(leg, 'metal-upper-leg', [side * .044, -height * .25, -.055], [.182, height * .38, .176], steel)
      block(leg, 'greave', [side * .077, -height * .62, .013], [.204, .31, .178], plate, .10)
      for (const hoof of sides) block(leg, 'cloven-hoof', [side * .085 + hoof * .057, -height + .082, .081], [.101, .158, .226], dark)
    }
  }
  for (let index = 0; index < 4; index++) {
    taper(torso, 'armored-spine', [0, 1.19, .30 - index * .234], [0, 1.51 - index * .049, .13 - index * .234], .117, 0, plate)
  }
  const head = addAstohanJoint(torso, 'head', [0, 1.00, .54])
  mass(head, 'bull-forehead', [0, .17, .102], [.363, .353, .273], steel, -.18)
  block(head, 'forehead-plate', [0, .238, .301], [.324, .254, .090], plate, -.30)
  mass(head, 'blunt-muzzle', [0, -.065, .408], [.262, .161, .197], dark)
  eyes(head, .162, .121, .330, .062, dark, eye)
  for (const side of sides) {
    taperedTube(head, 'swept-bull-horn', [[side * .244, .30, .109], [side * .443, .31, .115], [side * .61, .413, .187], [side * .677, .62, .242]], .106, .009, pale)
    mass(head, 'nostril', [side * .13, -.018, .579], [.068, .048, .035], rust)
  }
  const jaw = addAstohanJoint(head, 'jaw', [0, -.117, .19])
  mass(jaw, 'lower-muzzle', [0, -.015, .208], [.219, .093, .156], steel)
  const tail = addAstohanJoint(torso, 'tail', [0, .99, -.72])
  taperedTube(tail, 'iron-tail', [[0, 0, 0], [-.12, -.08, -.16], [-.21, -.33, -.22], [-.31, -.42, -.18]], .087, .039, dark)
  return root
}

function harpy() {
  const root = base('harpy')
  const torso = addAstohanJoint(root, 'torso')
  const russet = paint('#956152')
  const cover = paint('#b38864')
  const skin = paint('#e0aa88')
  const flight = paint('#594352')
  const hair = paint('#352a3b')
  const horn = paint('#dec18e')

  mass(torso, 'ribcage', [0, .97, .035], [.255, .329, .193], cover, -.17)
  mass(torso, 'waist', [0, .70, -.029], [.185, .238, .142], russet)
  for (const side of sides) {
    const wing = featherWing(torso, side, [side * .178, 1.13, -.02], .91, .22, cover, [flight, russet])
    taper(wing, 'finger-claw', [side * .34, .18, .125], [side * .47, .26, .23], .052, 0, horn)
    const leg = addAstohanJoint(torso, sideName(side) + 'Leg', [side * .13, .61, -.02])
    mass(leg, 'feathered-thigh', [side * .022, -.098, .012], [.132, .183, .14], russet)
    taper(leg, 'bird-shin', [side * .048, -.17, .081], [side * .14, -.42, -.048], .069, .049, horn)
    taper(leg, 'bird-ankle', [side * .14, -.42, -.048], [side * .16, -.523, .077], .053, .051, horn)
    paw(leg, side * .16, -.508, .125, .110, russet, horn)
  }
  const head = addAstohanJoint(torso, 'head', [0, 1.16, .071])
  mass(head, 'hair-crown', [0, .238, -.001], [.235, .305, .218], hair)
  mass(head, 'human-face', [0, .212, .192], [.178, .226, .119], skin)
  mass(head, 'human-nose', [0, .184, .296], [.057, .069, .062], skin)
  eyes(head, .087, .241, .284, .04, hair, horn)
  for (const side of sides) feather(head, [side * .146, .31, .083], [side * .232, -.132, .039], .124, hair)
  const jaw = addAstohanJoint(head, 'jaw', [0, .086, .237])
  mass(jaw, 'singing-mouth', [0, .017, .053], [.074, .059, .033], hair)
  mass(jaw, 'chin', [0, -.023, .022], [.098, .078, .067], skin)

  const tail = addAstohanJoint(torso, 'tail', [0, .66, -.13])
  for (const plume of [-2, -1, 0, 1, 2]) {
    feather(tail, [plume * .031, 0, 0], [plume * .087, -.43, -.54 + Math.abs(plume) * .062], .091, plume % 2 ? russet : flight)
  }
  return root
}

const builders: ReadonlyMap<string, () => THREE.Group> = new Map([
  ['owlbear', owlBear], ['chimera', chimera], ['manticore', manticore], ['wyvern', wyvern], ['basilisk', basilisk],
  ['couatl', couatl], ['displacer-beast', displacer], ['gorgon', gorgon], ['harpy', harpy],
])

export function buildAstohanChimeraFamily(slug: string): THREE.Group | null {
  return builders.get(slug)?.() ?? null
}
