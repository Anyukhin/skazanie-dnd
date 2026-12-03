import * as THREE from 'three'
import { addAstohanJoint as joint } from './astohan-figure-rig'

type Point = [number, number, number]
type Outline = [number, number][]

function material(color: string, options: THREE.MeshStandardMaterialParameters = {}) {
  return new THREE.MeshStandardMaterial({ color, roughness: .86, flatShading: true, ...options })
}

function luminous(color: string, intensity = .65) {
  return material(color, { emissive: color, emissiveIntensity: intensity })
}

function mist(color: string, opacity: number) {
  return material(color, { transparent: true, opacity, depthWrite: false })
}

function body(profile: string, floating = false) {
  const root = new THREE.Group()
  root.name = 'astohan-undead-' + profile
  root.userData.undeadProfile = profile
  if (floating) root.userData.floating = true
  return root
}

function mesh(parent: THREE.Object3D, geometry: THREE.BufferGeometry, paint: THREE.Material, name: string, at: Point, rotation: Point = [0, 0, 0]) {
  const object = new THREE.Mesh(geometry, paint)
  object.name = name
  object.position.set(...at)
  object.rotation.set(...rotation)
  object.castShadow = !paint.transparent
  object.receiveShadow = !paint.transparent
  parent.add(object)
  return object
}

function block(parent: THREE.Object3D, paint: THREE.Material, name: string, size: Point, at: Point, rotation?: Point) {
  return mesh(parent, new THREE.BoxGeometry(...size), paint, name, at, rotation)
}

function facet(parent: THREE.Object3D, paint: THREE.Material, name: string, size: Point, at: Point, rotation?: Point) {
  const shape = mesh(parent, new THREE.SphereGeometry(1, 6, 4), paint, name, at, rotation)
  shape.scale.set(...size)
  return shape
}

function taper(parent: THREE.Object3D, paint: THREE.Material, name: string, from: Point, to: Point, base: number, tip: number, sides = 5) {
  const start = new THREE.Vector3(...from)
  const end = new THREE.Vector3(...to)
  const direction = new THREE.Vector3().subVectors(end, start)
  const object = mesh(parent, new THREE.CylinderGeometry(tip, base, direction.length(), sides), paint, name, [0, 0, 0])
  object.position.copy(start).lerp(end, .5)
  object.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction.normalize())
  return object
}

function plate(parent: THREE.Object3D, paint: THREE.Material, name: string, outline: Outline, depth: number, at: Point, rotation?: Point) {
  const shape = new THREE.Shape(outline.map(([x, y]) => new THREE.Vector2(x, y)))
  return mesh(parent, new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false }), paint, name, at, rotation)
}

function arm(parent: THREE.Group, side: number, shoulder: Point, elbow: Point) {
  const name = side < 0 ? 'left' : 'right'
  const upper = joint(parent, name + 'Arm', shoulder)
  return { upper, forearm: joint(upper, name + 'Forearm', elbow) }
}

function leg(parent: THREE.Group, side: number, hip: Point) {
  return joint(parent, side < 0 ? 'leftLeg' : 'rightLeg', hip)
}

function pupils(parent: THREE.Object3D, socket: THREE.Material, glow: THREE.Material, spread: number, y: number, z: number, size = .036) {
  for (const side of [-1, 1]) {
    facet(parent, socket, 'eye-socket', [size * 1.45, size, .025], [side * spread, y, z], [0, 0, side * .24])
    facet(parent, glow, 'eye-glint', [size * .56, size * .46, .012], [side * spread, y, z + .02])
  }
}

function crawlingClaw() {
  const root = body('crawling-claw')
  const palm = joint(root, 'torso', [0, .14, 0])
  const skin = material('#b58f79')
  const sinew = material('#774a4c')
  const nail = material('#e0c6a5')
  facet(palm, skin, 'claw-palm', [.19, .086, .16], [0, 0, 0])
  taper(palm, sinew, 'claw-stump', [0, .015, -.10], [.035, .09, -.23], .095, .075)
  facet(palm, nail, 'claw-wrist-bone', [.035, .042, .042], [.036, .092, -.24])
  for (let i = 0; i < 4; i++) {
    const offset = (i - 1.5) * .075
    const finger = joint(palm, 'finger-' + i, [offset, .006, .11])
    const knuckle: Point = [offset * .31, .035, .11 + .032 * (1.5 - Math.abs(i - 1.5))]
    const tip: Point = [knuckle[0] * 1.8, -.09, knuckle[2] + .082]
    taper(finger, skin, 'claw-phalanx', [0, 0, 0], knuckle, .038, .032)
    taper(finger, skin, 'claw-finger', knuckle, tip, .032, .024)
    taper(finger, nail, 'claw-tip-' + i, tip, [tip[0], -.136, tip[2] + .034], .025, .003)
  }
  const thumb = joint(palm, 'finger-thumb', [-.13, -.015, .025])
  taper(thumb, skin, 'claw-thumb', [0, 0, 0], [-.13, -.05, .04], .056, .039)
  taper(thumb, nail, 'claw-thumb-tip', [-.13, -.05, .04], [-.17, -.12, .105], .04, .002)
  return root
}

function flameSkull() {
  const root = body('flameskull', true)
  const head = joint(root, 'head', [0, .42, 0])
  const bone = material('#d5dbb3')
  const socket = material('#171f19')
  const flame = luminous('#58df57', .85)
  const heart = luminous('#ceff68', 1)
  facet(head, bone, 'flameskull-cranium', [.22, .23, .18], [0, .025, 0])
  facet(head, bone, 'flameskull-cheeks', [.168, .103, .115], [0, -.078, .103])
  pupils(head, socket, heart, .084, .034, .167, .057)
  plate(head, socket, 'flameskull-nose', [[-.032, -.06], [.032, -.06], [0, -.012]], .012, [0, 0, .202])
  const jaw = joint(head, 'jaw', [0, -.133, .037])
  block(jaw, bone, 'flameskull-jaw', [.233, .053, .155], [0, -.043, .09], [-.18, 0, 0])
  for (const side of [-1, 1]) {
    taper(jaw, bone, 'flameskull-jaw-hinge', [side * .104, .015, -.012], [side * .106, -.037, .105], .032, .029)
    for (const x of [.026, .069]) {
      block(head, bone, 'flameskull-upper-tooth', [.034, .04, .032], [side * x, -.153, .175])
    }
  }
  const tongues: [Point, Point, Point, number][] = [
    [[-.115, .124, -.037], [-.225, .257, -.069], [-.188, .41, -.114], .105],
    [[.01, .153, -.065], [-.011, .345, -.104], [.082, .508, -.17], .14],
    [[.137, .091, -.037], [.244, .208, -.092], [.182, .347, -.21], .108],
  ]
  for (const [i, [pivot, bend, tip, width]] of tongues.entries()) {
    const lick = joint(head, 'flame-' + i, pivot)
    const local = ([x, y, z]: Point): Point => [x - pivot[0], y - pivot[1], z - pivot[2]]
    taper(lick, flame, 'flame-tongue-' + i, [0, 0, 0], local(bend), width, width * .63)
    taper(lick, flame, 'flame-tip', local(bend), local(tip), width * .63, .002)
    taper(lick, heart, 'flame-core', [0, 0, .06], local([bend[0], bend[1] + .055, bend[2] + .045]), width * .56, .002)
  }
  return root
}

function banshee() {
  const root = body('banshee', true)
  const torso = joint(root, 'torso', [0, .89, 0])
  const silk = material('#467fab')
  const lace = material('#91ccd9')
  const veil = mist('#8ed9f2', .58)
  const hair = material('#cfedf0')
  const skin = material('#d1ecf4')
  const dark = material('#20364c')
  const light = luminous('#bcffff')
  const gown = mesh(torso, new THREE.CylinderGeometry(.133, .36, .59, 6), silk, 'banshee-gown', [0, -.39, -.043], [.2, 0, .08])
  gown.scale.z = .63
  const bodice = mesh(torso, new THREE.CylinderGeometry(.224, .116, .33, 6), silk, 'banshee-bodice', [0, .039, 0])
  bodice.scale.z = .63
  plate(torso, lace, 'banshee-collar', [[-.213, .083], [-.139, .138], [0, .029], [.141, .138], [.213, .083], [0, -.072]], .028, [0, .11, .093])
  const frontHem = joint(torso, 'hem-front', [0, -.47, -.048])
  for (const side of [-1, 1]) {
    const hem = joint(torso, side < 0 ? 'hem-left' : 'hem-right', [side * .205, -.47, -.048])
    const tatters: Outline = [[0, .115], [side * .18, .045], [side * .335, -.265], [side * .146, -.213], [side * .074, -.36], [-side * .073, -.176]]
    plate(hem, veil, 'ghost-tail', tatters, .035, [0, 0, .002], [-.51, -side * .19, 0])
    plate(frontHem, lace, 'banshee-torn-train', [[0, .16], [side * .12, .08], [side * .182, -.194], [side * .04, -.109], [-side * .11, .02]], .023, [side * .205, 0, .169], [-.44, 0, 0])
    const { upper, forearm } = arm(torso, side, [side * .208, .155, -.008], [side * .226, -.096, .029])
    taper(upper, silk, 'banshee-sleeve', [0, .035, 0], [side * .22, -.097, .029], .097, .055)
    taper(forearm, skin, 'banshee-forearm', [0, 0, 0], [side * .169, .059, .135], .043, .025)
    taper(forearm, lace, 'banshee-cuff', [side * .053, .016, .045], [side * .106, .035, .095], .061, .044)
    facet(forearm, skin, 'banshee-hand', [.06, .023, .046], [side * .185, .052, .157])
    for (const finger of [-1, 0, 1]) {
      taper(forearm, skin, 'banshee-nail', [side * .194, .06, .161 + finger * .028], [side * (.26 - Math.abs(finger) * .022), .022, .175 + finger * .052], .014, .002)
    }
  }
  const head = joint(torso, 'head', [0, .252, .027])
  facet(head, hair, 'banshee-hair-cap', [.192, .208, .143], [0, .139, -.045])
  facet(head, skin, 'ghost-face', [.132, .177, .114], [0, .103, .043], [.15, 0, 0])
  for (const side of [-1, 1]) {
    const lock = plate(head, hair, 'banshee-windswept-hair', [[0, .19], [side * .13, .12], [side * .20, -.025], [side * .43, -.178], [side * .20, -.135], [side * .06, -.227], [side * .104, -.063], [0, .072]], .066, [side * .098, .055, -.131], [-.22, -side * .19, 0])
    lock.rotation.z = side * .13
    taper(head, hair, 'banshee-temple-lock', [side * .087, .225, .132], [side * .171, -.09, .086], .042, .002)
  }
  pupils(head, dark, light, .056, .148, .141, .029)
  facet(head, dark, 'banshee-wail', [.046, .061, .018], [0, .045, .143])
  const jaw = joint(head, 'jaw', [0, .039, .055])
  facet(jaw, skin, 'banshee-jaw', [.071, .038, .058], [0, -.037, .057])
  return root
}

function apparition(profile: 'ghost' | 'specter') {
  const root = body(profile, true)
  const specter = profile === 'specter'
  const torso = joint(root, 'torso', [0, .82, 0])
  const cloak = material(specter ? '#345363' : '#7d93aa')
  const lining = material(specter ? '#537f8a' : '#afcbe0')
  const face = material(specter ? '#afdcd6' : '#d6e5ee')
  const darkness = material(specter ? '#152b38' : '#394c65')
  const eyes = luminous(specter ? '#83fae7' : '#d2f8ff')
  const vapor = mist(specter ? '#69bfbf' : '#b9d5ed', .68)
  const chest = mesh(torso, new THREE.CylinderGeometry(specter ? .25 : .296, .137, .352, 6), cloak, 'spectral-chest', [0, .005, 0], [specter ? .24 : -.07, 0, 0])
  chest.scale.z = .67
  const trail = joint(torso, 'tail', [0, -.15, -.024])
  taper(trail, cloak, 'spectral-waist', [0, .055, .008], [specter ? -.18 : .14, -.272, -.1], .16, .11).scale.z = .66
  const tow = joint(trail, 'tail-tip', [specter ? -.18 : .14, -.272, -.10])
  taper(tow, vapor, 'ghost-tail', [0, .042, 0], [specter ? -.25 : .273, -.412, .088], .135, .005)
  const head = joint(torso, 'head', [0, .243, specter ? .09 : 0])
  if (specter) {
    facet(head, cloak, 'specter-cowl', [.197, .252, .17], [0, .135, -.018], [-.23, 0, 0])
    facet(head, darkness, 'specter-cowl-interior', [.14, .177, .053], [0, .104, .125])
    facet(head, face, 'ghost-face', [.096, .133, .059], [0, .084, .148])
  } else {
    facet(head, face, 'ghost-face', [.153, .173, .134], [0, .114, .017])
    facet(head, lining, 'ghost-hair', [.161, .12, .136], [0, .185, -.016])
    plate(torso, lining, 'ghost-lapels', [[-.23, .14], [-.11, .177], [0, .035], [.122, .177], [.23, .142], [.105, .027], [0, -.108], [-.107, .027]], .02, [0, .054, .14])
  }
  pupils(head, darkness, eyes, specter ? .047 : .067, .127, specter ? .199 : .146, .031)
  for (const side of [-1, 1]) {
    const { upper, forearm } = arm(torso, side, [side * .223, .143, 0], [side * (specter ? .21 : .145), specter ? -.145 : -.19, specter ? .14 : .029])
    const elbow: Point = [forearm.position.x, forearm.position.y, forearm.position.z]
    const palm: Point = [side * (specter ? .17 : .09), specter ? -.13 : -.07, specter ? .19 : .2]
    taper(upper, cloak, 'spectral-sleeve', [0, .048, 0], elbow, specter ? .103 : .127, .071)
    taper(forearm, lining, 'spectral-cuff', [0, .012, 0], palm, specter ? .073 : .088, specter ? .036 : .102)
    taper(forearm, face, 'spectral-hand', [palm[0], palm[1], palm[2] - .026], [palm[0] + side * .026, palm[1] - .01, palm[2] + .10], .052, .028)
    if (specter) {
      for (const finger of [-1, 0, 1]) {
        taper(forearm, face, 'specter-talon', [palm[0] + finger * .035, palm[1], palm[2] + .07], [palm[0] + finger * .052, palm[1] - .071, palm[2] + .187], .018, .002)
      }
      plate(torso, cloak, 'specter-torn-shoulder', [[0, 0], [side * .22, .178], [side * .39, .19], [side * .31, -.077], [side * .16, -.264]], .019, [side * .047, .072, -.116], [-.51, 0, 0])
    }
  }
  return root
}

function ghoul(profile: 'ghoul' | 'ghast') {
  const root = body(profile)
  const ghast = profile === 'ghast'
  const hide = material(ghast ? '#9a859c' : '#9aae75')
  const back = material(ghast ? '#594760' : '#48583c')
  const claws = material(ghast ? '#dab9b4' : '#d0be94')
  const mouth = material(ghast ? '#362435' : '#352c2c')
  const eyes = luminous(ghast ? '#f5c987' : '#dafa7b')
  const torso = joint(root, 'torso', [0, .54, -.06])
  facet(torso, back, 'ghoul-hunched-back', [ghast ? .251 : .217, ghast ? .318 : .238, .291], [0, .205, -.045], [.48, 0, 0])
  facet(torso, hide, 'ghoul-torso', [.241, .249, .203], [0, .16, .119], [.37, 0, 0])
  plate(torso, back, 'ghoul-loincloth', [[-.172,.06], [.166,.06], [.123,-.11], [.055,-.064], [.018,-.17], [-.067,-.105], [-.12,-.145]], .045, [0, -.044, .121], [.24, 0, 0])
  if (ghast) {
    for (let spike = 0; spike < 4; spike++) {
      taper(torso, claws, 'ghast-spine', [0, .32 - spike * .08, -.13 - spike * .043], [0, .54 - spike * .117, -.184 - spike * .055], .051 - spike * .007, .002)
    }
  }
  const head = joint(torso, 'head', [0, .325, .213])
  facet(head, hide, 'ghoul-skull', [ghast ? .18 : .144, .148, .151], [0, .074, .045], [.25, 0, 0])
  for (const side of [-1, 1]) {
    taper(head, hide, 'ghoul-ear', [side * .11, .05, .035], [side * (ghast ? .23 : .184), .14, -.023], .051, .002)
  }
  pupils(head, mouth, eyes, .059, .091, .172, .034)
  facet(head, mouth, 'ghoul-mouth', [.113, .073, .081], [0, -.006, .141])
  const jaw = joint(head, 'jaw', [0, -.013, .038])
  facet(jaw, hide, 'ghoul-jaw', [.102, .043, .101], [0, -.049, .102], [.13, 0, 0])
  for (const side of [-1, 1]) {
    taper(head, claws, 'ghoul-fang', [side * .064, -.002, .202], [side * .052, -.058, .208], .02, .002)
    taper(jaw, claws, 'ghoul-lower-fang', [side * .063, -.03, .169], [side * .053, .027, .181], .018, .002)
    const { upper, forearm } = arm(torso, side, [side * .199, .258, .066], [side * .144, -.26, .034])
    taper(upper, hide, 'ghoul-upper-arm', [0, .04, 0], [side * .144, -.26, .034], ghast ? .097 : .077, .055)
    facet(upper, back, 'ghoul-shoulder', [ghast ? .121 : .097, .113, .105], [side * .024, -.014, -.029], [0, 0, side * -.48])
    if (ghast) {
      taper(upper, claws, 'ghast-shoulder-spur', [side * .044, .031, -.055], [side * .181, .192, -.121], .064, .003)
      taper(upper, hide, 'ghast-shoulder-spur', [side * .083, .003, -.033], [side * .234, .067, -.101], .044, .003)
    }
    taper(forearm, hide, 'ghoul-forearm', [0, 0, 0], [side * .069, -.247, .196], .059, .033)
    facet(forearm, hide, 'ghoul-palm', [.071, .05, .096], [side * .065, -.251, .213], [.63, 0, 0])
    for (const finger of [-1, 0, 1]) {
      const x = side * .076 + finger * .041
      taper(forearm, claws, finger === 0 ? 'ghoul-claw-' + side : 'ghoul-finger',
        [x, -.262, .257], [x + finger * .019, -.427 + Math.abs(finger) * .033, .386], .025, .002)
    }
    const rear = leg(root, side, [side * .124, .48, -.04])
    taper(rear, back, 'ghoul-thigh', [0, .055, 0], [side * .091, -.192, .096], .098, .068)
    taper(rear, hide, 'ghoul-shin', [side * .091, -.192, .096], [side * .07, -.421, -.026], .06, .042)
    facet(rear, hide, 'ghoul-foot', [.083, .058, .121], [side * .07, -.421, .039])
    for (const toe of [-1, 1]) taper(rear, claws, 'ghoul-toe', [side * .07 + toe * .037, -.42, .105], [side * .07 + toe * .041, -.47, .154], .026, .002)
  }
  return root
}

function minotaurSkeleton() {
  const root = body('minotaur-skeleton')
  const bone = material('#d6c5a1')
  const ivory = material('#eee0b9')
  const socket = material('#332829')
  const hide = material('#663e37')
  const leather = material('#46352b')
  const iron = material('#53656b', { metalness: .16 })
  const edge = material('#9cafa8', { metalness: .16 })
  const glow = luminous('#f2b16b')
  const torso = joint(root, 'torso', [0, 1.03, 0])
  taper(torso, bone, 'minotaur-spine', [0, -.353, -.047], [0, .377, -.149], .103, .084)
  facet(torso, bone, 'minotaur-pelvis', [.248, .122, .141], [0, -.357, 0], [.19, 0, 0])
  block(torso, leather, 'minotaur-girdle', [.416, .089, .204], [0, -.392, .052])
  plate(torso, hide, 'minotaur-loincloth', [[-.161, 0], [.153, .012], [.123, -.237], [.024, -.292], [-.102, -.243]], .029, [0, -.407, .125], [.17, 0, 0])
  taper(torso, ivory, 'minotaur-breastbone', [0, -.046, .228], [0, .321, .211], .059, .046)
  const head = joint(torso, 'head', [0, .405, .024])
  facet(head, bone, 'minotaur-skull', [.245, .192, .21], [0, .071, .02], [.26, 0, 0])
  facet(head, ivory, 'minotaur-snout', [.148, .109, .209], [0, -.036, .221], [.32, 0, 0])
  pupils(head, socket, glow, .133, .063, .18, .057)
  const jaw = joint(head, 'jaw', [0, -.043, .038])
  facet(jaw, bone, 'minotaur-mandible', [.137, .064, .159], [0, -.092, .223], [.21, 0, 0])
  for (const side of [-1, 1]) {
    const x = side * .095
    taper(jaw, bone, 'minotaur-jaw-hinge', [side * .151, .038, 0], [side * .116, -.099, .19], .038, .04)
    block(head, socket, 'minotaur-nostril', [.044, .038, .018], [side * .068, -.025, .417], [0, side * .31, side * -.3])
    block(jaw, ivory, 'minotaur-tooth', [.045, .056, .037], [x, -.063, .343])
    const hornBase: Point = [side * .17, .132, .017]
    const hornBend: Point = [side * .345, .161, -.011]
    const hornTurn: Point = [side * .438, .268, -.024]
    taper(head, bone, 'minotaur-horn-' + side, hornBase, hornBend, .085, .065)
    taper(head, ivory, 'minotaur-horn-elbow', hornBend, hornTurn, .064, .045)
    taper(head, ivory, 'minotaur-horn-point', hornTurn, [side * .451, .416, .047], .042, .001)
    for (let i = 0; i < 4; i++) {
      const y = .267 - i * .099
      const width = .306 - i * .032
      const outerBack: Point = [side * width, y + .013, -.099]
      const outerFront: Point = [side * (width - .033), y - .019, .125]
      taper(torso, bone, 'minotaur-rib-back', [0, y + .049, -.137], outerBack, .037, .036)
      taper(torso, bone, 'minotaur-rib-side', outerBack, outerFront, .037, .033)
      taper(torso, ivory, 'minotaur-rib-front', outerFront, [side * .024, y - .024, .232], .034, .028)
    }
    const { upper, forearm } = arm(torso, side, [side * .31, .272, -.016], [side * .151, -.311, .048])
    facet(upper, bone, 'minotaur-shoulder', [.131, .134, .125], [0, -.007, 0])
    taper(upper, bone, 'minotaur-humerus', [0, 0, 0], [side * .151, -.311, .048], .069, .055)
    const hand: Point = [side * .078, side > 0 ? -.143 : -.245, side > 0 ? .23 : .097]
    for (const offset of [-.041, .048]) {
      taper(forearm, bone, 'minotaur-forearm-bone', [offset, .012, 0], [hand[0] + offset * .54, hand[1], hand[2]], .033, .028)
    }
    facet(forearm, ivory, 'minotaur-grip', [.082, .096, .073], hand)
    if (side > 0) {
      taper(forearm, leather, 'minotaur-axe-haft', [hand[0] - .039, hand[1] - .37, hand[2] + .042], [hand[0] + .107, hand[1] + .63, hand[2] - .074], .036, .032)
      plate(forearm, iron, 'minotaur-axe-head', [[-.055, -.121], [.052, -.086], [.273, -.186], [.31, -.073], [.312, .091], [.238, .182], [.04, .117], [-.053, .093]], .073, [hand[0] + .071, hand[1] + .529, hand[2] - .1], [.06, .32, -.15])
      plate(forearm, edge, 'minotaur-axe-edge', [[.236, -.163], [.273, -.186], [.31, -.073], [.312, .091], [.238, .182], [.213, .156], [.264, .068], [.265, -.068]], .079, [hand[0] + .071, hand[1] + .529, hand[2] - .103], [.06, .32, -.15])
    }
    const thigh = leg(root, side, [side * .17, .71, -.017])
    facet(thigh, bone, 'minotaur-hip', [.107, .083, .11], [0, -.037, 0])
    taper(thigh, bone, 'minotaur-femur', [0, -.021, 0], [side * .095, -.307, .072], .071, .059)
    facet(thigh, bone, 'minotaur-knee', [.084, .082, .083], [side * .095, -.312, .088])
    taper(thigh, bone, 'minotaur-shin', [side * .095, -.321, .072], [side * .076, -.628, -.005], .052, .038)
    for (const toe of [-1, 1]) block(thigh, socket, 'minotaur-split-hoof', [.075, .084, .142], [side * .076 + toe * .042, -.667, .059], [.02, toe * .11, 0])
  }
  return root
}

function zombie() {
  const root = body('zombie')
  const skin = material('#849064')
  const rag = material('#9e6b48')
  const linen = material('#b6a17d')
  const trousers = material('#4c5245')
  const dark = material('#342f2b')
  const bone = material('#d5c6a0')
  const torso = joint(root, 'torso', [0, .701, 0])
  torso.rotation.set(.14, 0, .12)
  const shirt = mesh(torso, new THREE.CylinderGeometry(.228, .17, .348, 5), rag, 'zombie-tunic', [0, .087, 0], [-.08, .2, 0])
  shirt.scale.z = .69
  const lowerTunic = facet(torso, rag, 'zombie-tunic-pelvis', [.188, .118, .13], [0, -.124, .012])
  lowerTunic.rotation.x = -.19
  plate(torso, linen, 'zombie-torn-lapels', [[-.166, .16], [-.059, .169], [.011, .051], [.078, .139], [.193, .116], [.139, .04], [.075, -.038], [.026, -.127], [-.064, -.098]], .018, [0, .053, .131], [-.11, 0, 0])
  plate(torso, dark, 'zombie-ripped-tunic', [[-.112, .048], [.116, .064], [.051, -.022], [.086, -.052], [-.092, -.058]], .016, [.025, -.036, .143], [-.11, 0, 0])
  for (const rib of [-1, 1]) block(torso, bone, 'zombie-exposed-rib', [.107, .019, .03], [.055, -.037 + rib * .023, .167], [0, 0, -.12])
  const head = joint(torso, 'head', [.026, .28, .041])
  head.rotation.z = -.19
  taper(head, skin, 'zombie-neck', [0, -.044, -.018], [0, .047, 0], .068, .069)
  facet(head, skin, 'zombie-head', [.133, .166, .113], [0, .144, .019], [.18, 0, 0])
  facet(head, dark, 'zombie-hair', [.118, .092, .103], [-.018, .221, -.015], [.14, 0, .23])
  facet(head, dark, 'zombie-missing-eye', [.039, .044, .016], [-.062, .154, .12], [0, 0, -.14])
  facet(head, bone, 'zombie-clouded-eye', [.026, .024, .014], [.055, .143, .128])
  const jaw = joint(head, 'jaw', [0, .093, .024])
  facet(jaw, dark, 'zombie-open-mouth', [.07, .041, .047], [0, -.015, .083])
  facet(jaw, skin, 'zombie-slack-jaw', [.084, .045, .069], [.015, -.052, .05], [.27, 0, -.17])
  block(jaw, bone, 'zombie-tooth', [.036, .039, .025], [.016, -.02, .115], [0, 0, -.28])
  for (const side of [-1, 1]) {
    const shoulder: Point = [side * .182, side > 0 ? .163 : .192, -.011]
    const elbow: Point = [side * .077, side > 0 ? -.219 : -.1, side > 0 ? .012 : .196]
    const wrist: Point = [side * .035, side > 0 ? -.156 : -.087, side > 0 ? .135 : .214]
    const { upper, forearm } = arm(torso, side, shoulder, elbow)
    taper(upper, side > 0 ? skin : rag, 'zombie-upper-arm', [0, .042, -.01], elbow, .089, .058)
    taper(forearm, skin, 'zombie-forearm', [0, 0, 0], wrist, .063, .044)
    if (side < 0) taper(forearm, linen, 'zombie-torn-sleeve', [0, .012, .004], [-.022, -.044, .091], .077, .064)
    facet(forearm, skin, 'zombie-hand', [.059, .082, .045], [wrist[0], wrist[1] - .047, wrist[2] + .017], [.43, 0, .12])
    const shin = leg(root, side, [side * .106, .523, -.005])
    const knee: Point = [side * .021, -.241, side > 0 ? -.043 : .082]
    const ankle: Point = [side * .047, -.445, side > 0 ? -.123 : .093]
    taper(shin, trousers, 'zombie-trouser', [0, .045, 0], knee, .088, .064)
    taper(shin, side > 0 ? skin : trousers, 'zombie-shin', knee, ankle, .063, .041)
    block(shin, side > 0 ? skin : dark, 'zombie-foot', [.116, .082, side > 0 ? .179 : .219], [ankle[0], -.478, ankle[2] + .047], [0, side * .19, 0])
  }
  return root
}

function mummy() {
  const root = body('mummy')
  const linen = material('#998050')
  const wrap = material('#d7c196')
  const dry = material('#574530')
  const trim = material('#48756c')
  const light = luminous('#f5a951')
  const torso = joint(root, 'torso', [0, .67, 0])
  const chest = mesh(torso, new THREE.CylinderGeometry(.206, .151, .412, 7), linen, 'mummy-body', [0, .1, 0])
  chest.scale.z = .66
  for (let i = 0; i < 5; i++) {
    const band = mesh(torso, new THREE.CylinderGeometry(.16 + i * .012, .157 + i * .012, .048, 7), wrap,
      'mummy-bandage-' + i, [0, -.064 + i * .08, .005], [0, 0, i % 2 ? .12 : -.15])
    band.scale.z = .69
  }
  block(torso, trim, 'mummy-funerary-collar', [.259, .056, .076], [0, .236, .122], [.06, 0, .15])
  plate(torso, wrap, 'mummy-loose-wrap', [[-.051, .039], [.046, .05], [.067, -.154], [.023, -.311], [-.045, -.255]], .026, [.091, -.048, .134], [.22, .55, -.31])
  const head = joint(torso, 'head', [0, .302, .024])
  facet(head, linen, 'mummy-skull', [.144, .181, .133], [0, .116, 0])
  plate(head, dry, 'mummy-veil', [[-.132, .011], [-.061, .028], [.139, .022], [.112, -.044], [-.112, -.065]], .031, [0, .146, .104], [0, 0, .09])
  pupils(head, dry, light, .053, .149, .143, .029)
  block(head, wrap, 'mummy-brow-wrap', [.22, .045, .036], [0, .201, .114], [0, 0, .19])
  block(head, wrap, 'mummy-mouth-wrap', [.19, .059, .038], [0, .08, .124], [0, 0, -.23])
  for (const side of [-1, 1]) {
    const { upper, forearm } = arm(torso, side, [side * .182, .243, .014], [side * .085, -.179, .119])
    const elbow: Point = [side * .085, -.179, .119]
    const wrist: Point = [side * .035, -.014 + side * .04, .275]
    taper(upper, linen, 'mummy-upper-arm', [0, .056, 0], elbow, .076, .058)
    taper(forearm, linen, 'mummy-reaching-arm', [0, 0, 0], wrist, .061, .043)
    for (const fraction of [.28, .61, .86]) {
      taper(forearm, wrap, 'mummy-arm-wrap', [wrist[0] * fraction, wrist[1] * fraction, wrist[2] * fraction],
        [wrist[0] * (fraction + .14), wrist[1] * (fraction + .14), wrist[2] * (fraction + .14)], .067 - fraction * .016, .063 - fraction * .015)
    }
    facet(forearm, dry, 'mummy-fist', [.049, .043, .067], [wrist[0], wrist[1] - .018, wrist[2] + .037])
    const shank = leg(root, side, [side * .109, .598, -.014])
    taper(shank, linen, 'mummy-shank', [0, .026, 0], [side * .032, -.523, .018], .087, .046)
    for (let i = 0; i < 4; i++) {
      const y = -.039 - i * .123
      taper(shank, wrap, 'mummy-leg-wrap', [side * .008 * i, y - .054, .018], [side * .008 * i, y, .014], .086 - i * .009, .09 - i * .009)
    }
    block(shank, wrap, 'mummy-wrapped-foot', [.114, .094, .185], [side * .035, -.547, .07], [0, side * .14, 0])
  }
  return root
}

function wight() {
  const root = body('wight')
  const cape = material('#495969')
  const plateMetal = material('#515a61')
  const edge = material('#8eaaa4')
  const shadow = material('#272e37')
  const bone = material('#c1cdc0')
  const belt = material('#765144')
  const light = luminous('#b4dcdb')
  const torso = joint(root, 'torso', [0, .67, 0])
  const chest = mesh(torso, new THREE.CylinderGeometry(.241, .155, .361, 6), plateMetal, 'wight-cuirass', [0, .106, .006])
  chest.scale.z = .68
  block(torso, belt, 'wight-belt', [.341, .059, .198], [0, -.081, .021])
  plate(torso, edge, 'wight-breastplate-keel', [[0, .128], [.103, .064], [.073, -.076], [0, -.105], [-.073, -.076], [-.103, .064]], .025, [0, .105, .13])
  plate(torso, cape, 'wight-cloak', [[-.239, .229], [.219, .229], [.193, -.427], [.075, -.387], [-.034, -.456], [-.058, -.317], [-.187, -.402]], .062, [0, .03, -.145], [-.18, 0, .04])
  const head = joint(torso, 'head', [0, .308, -.011])
  facet(head, shadow, 'wight-helmet', [.148, .174, .145], [0, .111, 0])
  facet(head, bone, 'wight-dead-face', [.097, .111, .063], [0, .091, .106])
  block(head, plateMetal, 'wight-helm-brow', [.239, .061, .094], [0, .177, .089], [.16, 0, 0])
  taper(head, edge, 'wight-crest', [0, .167, .158], [0, .333, -.044], .039, .003)
  pupils(head, shadow, light, .05, .117, .156, .027)
  for (const side of [-1, 1]) {
    const { upper, forearm } = arm(torso, side, [side * .217, .249, -.023], [side * .088, -.189, .019])
    facet(upper, plateMetal, 'wight-shoulder', [.118, .106, .113], [side * .022, -.002, 0])
    taper(upper, edge, 'wight-shoulder-rim', [side * .109, -.007, .003], [side * .105, -.091, .077], .044, .026)
    taper(upper, shadow, 'wight-upper-arm', [0, 0, 0], [side * .088, -.189, .019], .065, .057)
    taper(forearm, plateMetal, 'wight-gauntlet', [0, 0, 0], [side * -.024, -.13, .172], .066, .05)
    facet(forearm, bone, 'wight-grip', [.068, .06, .06], [side * -.024, -.126, .185])
    if (side > 0) {
      const grip = new THREE.Group()
      grip.rotation.set(-.32, -.24, -.23)
      grip.position.set(-.015, -.125, .196)
      forearm.add(grip)
      block(grip, belt, 'wight-sword-hilt', [.052, .17, .043], [0, 0, 0])
      block(grip, edge, 'wight-crossguard', [.233, .042, .043], [0, .081, 0])
      plate(grip, edge, 'wight-blade', [[-.041, 0], [.041, 0], [.058, .381], [0, .507], [-.056, .381]], .026, [0, .101, -.013])
    }
    const shin = leg(root, side, [side * .103, .573, .027])
    taper(shin, shadow, 'wight-leg', [0, .035, 0], [side * .045, -.51, -.034], .084, .052)
    block(shin, plateMetal, 'wight-greave', [.104, .276, .072], [side * .031, -.358, .009], [.13, 0, side * .09])
    block(shin, shadow, 'wight-boot', [.128, .078, .192], [side * .045, -.524, .027], [0, side * .15, 0])
  }
  return root
}

function vampireSpawn() {
  const root = body('vampire-spawn')
  const jacket = material('#424050')
  const ruby = material('#8b3a55')
  const shadow = material('#292c39')
  const skin = material('#e5d1cd')
  const fangs = material('#f3e5d6')
  const light = luminous('#e36176')
  const torso = joint(root, 'torso', [0, .64, 0])
  const chest = mesh(torso, new THREE.CylinderGeometry(.208, .129, .394, 6), jacket, 'vampire-jacket', [0, .14, 0], [.106, 0, -.061])
  chest.scale.z = .67
  facet(torso, shadow, 'vampire-waist', [.151, .104, .113], [0, -.054, 0])
  const head = joint(torso, 'head', [0, .372, .023])
  facet(head, skin, 'vampire-face', [.131, .169, .111], [0, .112, .028], [.19, 0, 0])
  plate(head, shadow, 'vampire-widows-peak', [[-.125, .021], [-.072, .106], [.066, .113], [.129, .035], [.068, .028], [.015, -.049], [-.052, .028]], .03, [0, .182, .099], [.09, 0, 0])
  pupils(head, shadow, light, .051, .129, .126, .03)
  const jaw = joint(head, 'jaw', [0, .059, .049])
  facet(jaw, shadow, 'vampire-mouth', [.075, .041, .035], [0, .004, .063])
  facet(jaw, skin, 'vampire-chin', [.079, .045, .043], [0, -.026, .045])
  for (const side of [-1, 1]) {
    taper(head, skin, 'vampire-ear', [side * .104, .104, -.005], [side * .175, .178, -.024], .043, .002)
    taper(head, fangs, 'vampire-fang', [side * .045, .061, .143], [side * .037, .019, .146], .013, .001)
    plate(torso, ruby, 'vampire-flared-collar', [[0, 0], [side * .133, .156], [side * .196, .338], [side * .069, .255], [-side * .043, .086]], .027, [side * .06, .202, -.116], [-.22, -side * .21, 0])
    plate(torso, ruby, 'vampire-torn-coattail', [[-.091, .016], [.083, .044], [.099, -.21], [.026, -.297], [-.018, -.228], [-.067, -.264]], .024, [side * .088, -.088, -.101], [-.29, side * .15, side * .12])
    const { upper, forearm } = arm(torso, side, [side * .187, .266, -.019], [side * .177, -.066, .106])
    taper(upper, jacket, 'vampire-upper-arm', [0, .035, 0], [side * .177, -.066, .106], .082, .054)
    taper(forearm, jacket, 'vampire-sleeve', [0, 0, 0], [side * .081, -.098, .195], .057, .047)
    facet(forearm, skin, 'vampire-hand', [.061, .05, .061], [side * .092, -.098, .237], [.12, 0, -.2])
    for (const finger of [-1, 0, 1]) {
      taper(forearm, skin, 'vampire-talon', [side * .092 + finger * .036, -.097, .269], [side * .11 + finger * .053, -.147, .352 - Math.abs(finger) * .021], .018, .002)
    }
    const calf = leg(root, side, [side * .094, .581, .002])
    taper(calf, jacket, 'vampire-leg', [0, .028, 0], [side * .061, -.35, -.019], .074, .049)
    taper(calf, shadow, 'vampire-tall-boot', [side * .059, -.322, -.019], [side * .064, -.529, .008], .057, .042)
    block(calf, shadow, 'vampire-boot-foot', [.103, .084, .18], [side * .064, -.538, .064], [0, side * .2, 0])
  }
  return root
}

/** Обычный скелет использует штатную модель GLB. */
export function buildAstohanUndead(slugValue: string): THREE.Group | null {
  const slug = String(slugValue ?? '').toLowerCase().replace(/_/g, '-')
  switch (slug) {
    case 'banshee': return banshee()
    case 'crawling-claw': return crawlingClaw()
    case 'flameskull': return flameSkull()
    case 'ghost':
    case 'specter': return apparition(slug)
    case 'ghast':
    case 'ghoul': return ghoul(slug)
    case 'minotaur-skeleton': return minotaurSkeleton()
    case 'mummy': return mummy()
    case 'vampire-spawn': return vampireSpawn()
    case 'wight': return wight()
    case 'zombie': return zombie()
    default: return null
  }
}
