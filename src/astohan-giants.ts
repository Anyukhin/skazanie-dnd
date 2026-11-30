import * as THREE from 'three'
import { addAstohanJoint as joint } from './astohan-figure-rig'

type Point = [number, number, number]
type Palette = { skin: string; shade: string; light: string; cloth: string; leather: string; metal: string }
type Giant = 'ogre' | 'ettin' | 'hill-giant' | 'cyclops' | 'troll'

const bone = '#e4cd9b'
const night = '#29212b'
const palettes: Record<Giant, Palette> = {
  ogre: { skin: '#a36b49', shade: '#7c4838', light: '#be8858', cloth: '#955044', leather: '#4c3437', metal: '#797c7e' },
  ettin: { skin: '#95685e', shade: '#674852', light: '#ba8d77', cloth: '#566271', leather: '#422f38', metal: '#696b7c' },
  'hill-giant': { skin: '#b98b62', shade: '#946446', light: '#c99e70', cloth: '#62704d', leather: '#54452f', metal: '#7f8471' },
  cyclops: { skin: '#b9834c', shade: '#935c3f', light: '#c8945b', cloth: '#893f52', leather: '#4c3536', metal: '#658783' },
  troll: { skin: '#637e4e', shade: '#3d5540', light: '#9aa557', cloth: '#4b4c42', leather: '#3c3931', metal: '#7e8460' },
}

function mesh(root: THREE.Group, name: string, geometry: THREE.BufferGeometry, color: string, position: Point = [0, 0, 0]) {
  const result = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color, roughness: .88, flatShading: true }))
  result.name = name
  result.position.set(...position)
  result.castShadow = true
  result.receiveShadow = true
  result.userData.board3dPickable = false
  root.add(result)
  return result
}

function facet(root: THREE.Group, name: string, position: Point, scale: Point, color: string, yaw = 0) {
  const result = mesh(root, name, new THREE.SphereGeometry(1, 8, 5), color, position)
  result.scale.set(...scale)
  result.rotation.y = yaw
  return result
}

function block(root: THREE.Group, name: string, position: Point, size: Point, color: string, tilt = 0) {
  const result = mesh(root, name, new THREE.BoxGeometry(...size), color, position)
  result.rotation.z = tilt
  return result
}

function limb(root: THREE.Group, name: string, from: Point, to: Point, start: number, end: number, color: string, sides = 6) {
  const a = new THREE.Vector3(...from), b = new THREE.Vector3(...to)
  const direction = b.clone().sub(a)
  const result = mesh(root, name, new THREE.CylinderGeometry(end, start, direction.length(), sides), color)
  result.position.copy(a).lerp(b, .5)
  result.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction.normalize())
  return result
}

// Горизонтальные сечения задают плечи, талию и слои одежды.
type Section = [height: number, width: number, depth: number, offset: number]
function volume(root: THREE.Group, name: string, sections: Section[], color: string) {
  const sides = 8, positions: number[] = [], indices: number[] = []
  for (const [y, width, depth, z] of sections) {
    for (let i = 0; i < sides; i++) {
      const angle = (i + .5) * 2 * Math.PI / sides
      positions.push(Math.cos(angle) * width, y, z + Math.sin(angle) * depth)
    }
  }
  const top = (sections.length - 1) * sides
  for (let start = 0; start < top; start += sides) {
    for (let i = 0; i < sides; i++) {
      const a = start + i, b = start + (i + 1) % sides
      indices.push(a, a + sides, b + sides, a, b + sides, b)
    }
  }
  for (let i = 1; i < sides - 1; i++) indices.push(0, i, i + 1, top, top + i + 1, top + i)
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geometry.setIndex(indices)
  geometry.computeVertexNormals()
  return mesh(root, name, geometry, color)
}

function plate(root: THREE.Group, name: string, points: Point[], color: string) {
  const geometry = new THREE.BufferGeometry()
  const back = points.map(([x, y, z]) => [x, y, z - .012])
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([...points, ...back].flat(), 3))
  geometry.setIndex([
    0, 1, 2, 0, 2, 3, 4, 6, 5, 4, 7, 6,
    0, 4, 5, 0, 5, 1, 1, 5, 6, 1, 6, 2,
    2, 6, 7, 2, 7, 3, 3, 7, 4, 3, 4, 0,
  ])
  geometry.computeVertexNormals()
  return mesh(root, name, geometry, color)
}

const proportions = {
  ogre: { hip: .65, belly: .49, shoulders: .61, rise: .65, arm: .79, bulk: .19, spread: .25, head: [0, .71, .09] },
  ettin: { hip: .73, belly: .38, shoulders: .57, rise: .62, arm: .69, bulk: .16, spread: .24, head: [0, .76, .04] },
  'hill-giant': { hip: .76, belly: .58, shoulders: .58, rise: .67, arm: .78, bulk: .18, spread: .32, head: [0, .76, .15] },
  cyclops: { hip: .9, belly: .34, shoulders: .53, rise: .64, arm: .68, bulk: .15, spread: .22, head: [0, .81, .04] },
  troll: { hip: .72, belly: .27, shoulders: .48, rise: .61, arm: 1.01, bulk: .125, spread: .25, head: [0, .66, .24] },
} satisfies Record<Giant, { hip: number; belly: number; shoulders: number; rise: number; arm: number; bulk: number; spread: number; head: Point }>

function face(head: THREE.Group, kind: Giant, p: Palette, second = false) {
  const troll = kind === 'troll', ettin = kind === 'ettin', cyclops = kind === 'cyclops', hill = kind === 'hill-giant'
  const width = ettin ? .195 : troll ? .17 : .235
  const height = troll ? .22 : .2
  const eyeY = cyclops ? .066 : .027
  facet(head, 'giant-skull', [0, .032, 0], [width, height, .174], second ? p.shade : p.skin)
  for (const side of [-1, 1]) {
    if (troll) {
      limb(head, 'troll-pointed-ear', [side * .12, .04, -.035], [side * .31, .195, -.05], .068, 0, p.skin)
      limb(head, 'troll-ear-ridge', [side * .16, .062, .02], [side * .3, .18, -.015], .033, 0, p.light)
    } else {
      facet(head, 'giant-ear', [side * width * .91, .02, -.004], [.073, .075, .061], p.shade)
    }
  }

  const jaw = kind === 'ogre' || troll ? joint(head, 'jaw', [0, -.064, .09]) : new THREE.Group()
  if (jaw.parent === null) {
    jaw.position.set(0, -.064, .09)
    head.add(jaw)
  }
  facet(jaw, 'giant-lower-jaw', [0, -.063, .042], [width * .84, .095, .14], p.light)
  facet(jaw, 'giant-mouth', [0, -.029, .143], [width * .68, .038, .033], night)
  facet(head, 'giant-nose', [0, troll ? -.029 : -.036, .172], [troll ? .058 : .076, cyclops ? .047 : .072, .083], p.light)
  if (troll) limb(head, 'troll-hooked-nose', [0, .012, .177], [.012, -.092, .301], .07, .029, p.light)

  for (const x of cyclops ? [0] : [-width * .46, width * .46]) {
    const eyeWidth = cyclops ? .117 : .051
    facet(head, 'giant-eye-socket', [x, eyeY, .151], [eyeWidth * 1.33, cyclops ? .087 : .052, .048], p.shade)
    facet(head, 'giant-eye', [x, eyeY, .184], [eyeWidth, cyclops ? .066 : .026, .032], troll ? '#f4cf5f' : '#f7db9e')
    facet(head, 'giant-pupil', [x, eyeY, .211], [cyclops ? .04 : .021, cyclops ? .044 : .025, .013], night)
    block(head, 'giant-brow', [x, eyeY + (cyclops ? .077 : .041), .174], [eyeWidth * 2.35, .05, .084], p.skin, x < 0 ? -.15 : .15)
  }
  if (!hill && !cyclops) {
    for (const side of [-1, 1]) {
      const x = side * width * .57
      limb(jaw, 'giant-tusk', [x, -.057, .147], [x + side * .017, .007, .192], .033, .021, bone)
      limb(jaw, 'giant-tusk-tip', [x + side * .017, .007, .192], [x + side * .012, troll ? .062 : .092, .18], .023, 0, bone)
    }
  }
  if (hill || second) {
    const hair = hill ? '#793e2c' : '#4b3541'
    facet(head, 'giant-hair', [0, .112, -.094], [width * 1.15, .154, .143], hair)
    facet(head, 'giant-beard', [0, -.119, .133], [width * .91, .154, .121], hair)
    limb(head, 'giant-pointed-beard', [0, -.12, .162], [.02, -.275, .217], width * .63, .024, hill ? '#a15938' : hair)
  } else if (cyclops) {
    facet(head, 'cyclops-black-hair', [0, .173, -.043], [.237, .095, .162], '#3a2932')
    block(head, 'cyclops-brow-band', [0, .181, .142], [.39, .052, .067], '#a99558')
    block(head, 'cyclops-brow-band-center', [0, .181, .184], [.08, .071, .031], p.metal, Math.PI / 4)
  } else if (ettin || troll) {
    for (let i = 0; i < 3; i++) {
      limb(head, 'giant-hair-spike', [0, .167 - i * .029, -.06 - i * .039], [.015, .29 - i * .044, -.13 - i * .039], .074, 0, troll ? '#334a3c' : '#a89b95')
    }
  }
}

function club(hand: THREE.Group, grip: Point, side: number, hill: boolean, p: Palette) {
  const [x, y, z] = grip
  const coat = hill ? '#665141' : '#59382a'
  const along = (distance: number): Point => [x + side * .53 * distance, y + .85 * distance, z + (hill ? .28 : -.19) * distance]
  const radius = hill ? .151 : .174
  limb(hand, 'greatclub-handle', along(-.19), along(.46), .057, .107, '#694332', 7)
  limb(hand, 'greatclub-heartwood', along(.46), along(.91), .107, radius, coat, 7)
  limb(hand, 'greatclub-endgrain', along(.91), along(.99), radius, radius * .71, '#ba8857', 7)
  for (const distance of [-.14, .12]) limb(hand, 'greatclub-grip-binding', along(distance), along(distance + .047), .073, .073, p.leather, 7)
  if (hill) {
    limb(hand, 'greatclub-broken-branch', along(.66), [x + side * .51, y + .72, z + .39], .09, .034, coat)
    limb(hand, 'greatclub-broken-branch', along(.81), [x + side * .37, y + .79, z + .48], .087, .028, coat)
  } else {
    limb(hand, 'greatclub-iron-hoop', along(.68), along(.745), .147, .158, p.metal, 7)
    limb(hand, 'greatclub-knob', along(.82), [x + side * .59, y + .716, z + .021], .061, .031, '#8d6343')
  }
}

function ettinWeapon(hand: THREE.Group, grip: Point, side: number, p: Palette) {
  const [x, y, z] = grip
  const top: Point = [x + side * .14, y + .49, z + .19]
  limb(hand, 'ettin-weapon-haft', [x - side * .065, y - .13, z - .07], top, .045, .047, '#594132')
  if (side === -1) {
    facet(hand, 'ettin-morningstar', top, [.138, .149, .134], p.metal)
    for (let i = 0; i < 5; i++) {
      const angle = 2 * Math.PI * i / 5, dx = Math.cos(angle), dz = Math.sin(angle)
      limb(hand, 'ettin-morningstar-spike', [top[0] + .07 * dx, top[1], top[2] + .07 * dz], [top[0] + .209 * dx, top[1] + .055, top[2] + .209 * dz], .053, 0, '#a6a7a6')
    }
  } else {
    const [a, b, c] = top
    const blade = block(hand, 'ettin-axe-head', [a + .072, b - .05, c], [.213, .185, .087], p.metal, -.2)
    blade.rotation.y = -.28
    plate(hand, 'ettin-axe-edge', [[a + .035, b + .059, c + .05], [a + .091, b - .158, c + .045], [a + .238, b - .194, c + .035], [a + .264, b + .125, c + .02]], '#adb6b5')
  }
}

function humanoid(kind: Giant, p: Palette) {
  const root = new THREE.Group()
  root.name = 'astohan-giant-' + kind
  const shape = proportions[kind]
  const { hip, belly, shoulders, rise, arm, bulk, spread } = shape
  const torso = joint(root, 'torso', [0, hip, 0])
  const ogre = kind === 'ogre', hill = kind === 'hill-giant', troll = kind === 'troll', cyclops = kind === 'cyclops'
  const ribs = troll ? -.11 : 0
  volume(torso, 'giant-body', [
    [-.145, belly * .77, .215, .026],
    [.09, belly, hill ? .38 : .27, .07],
    [rise * .57, shoulders * .88, hill ? .345 : .275, .036],
    [rise * .91, shoulders, .236, ribs],
    [rise + .072, shoulders * .57, .177, ribs],
  ], p.skin)
  if (ogre || hill) {
    facet(torso, 'giant-belly', [0, hill ? .16 : .194, .229], [belly * .84, hill ? .298 : .24, hill ? .24 : .18], p.light)
  }
  if (ogre || cyclops) {
    for (const side of [-1, 1]) {
      const pec = facet(torso, 'giant-pectorals', [side * shoulders * .36, rise * .76, .171], [shoulders * .43, .142, .159], p.skin)
      pec.rotation.z = side * .19
    }
    limb(torso, 'giant-crossbody-strap', [-shoulders * .7, rise * .93, .221], [shoulders * .57, .014, .309], .042, .045, p.leather)
  }
  if (troll) {
    for (let i = 0; i < 4; i++) {
      const y = .18 + i * .132
      limb(torso, 'troll-dorsal-spine', [0, y, -.18], [0, y + .13, -.359 - i * .023], .081, 0, p.shade)
    }
  }

  const waist = belly * 1.01
  volume(torso, 'giant-hide-skirt', [[-.195, waist * 1.03, .235, .026], [-.093, waist * 1.05, .252, .033], [.039, waist, .265, .049]], p.cloth)
  volume(torso, 'giant-belt', [[-.015, waist * 1.025, .282, .049], [.057, waist * 1.025, .275, .049]], p.leather)
  if (!troll) {
    const hemX = waist * .36
    plate(torso, 'giant-loincloth', [[-hemX, .016, .329], [-hemX * .9, -.236, .294], [hemX * .42, -.345, .25], [hemX, -.02, .322]], p.cloth)
    const buckle = block(torso, 'giant-buckle', [.024, .024, .325], [.117, .099, .043], cyclops ? '#b89b5c' : p.metal, -.09)
    buckle.rotation.x = -.1
  }

  const [headX, headY, headZ] = shape.head
  if (kind === 'ettin') {
    const first = joint(torso, 'head-left', [-.24, headY - .04, headZ + .04])
    const second = joint(torso, 'head-right', [.24, headY + .056, headZ])
    first.rotation.set(.05, -.2, .14)
    second.rotation.set(-.058, .24, -.12)
    limb(torso, 'ettin-left-neck', [-.17, .5, .023], [-.24, .69, .05], .139, .111, p.skin)
    limb(torso, 'ettin-right-neck', [.17, .54, 0], [.24, .79, .04], .138, .105, p.shade)
    face(first, kind, p)
    face(second, kind, p, true)
  } else {
    limb(torso, 'giant-neck', [0, rise * .9, ribs], [headX, headY, headZ], .144, .134, p.shade)
    const head = joint(torso, 'head', [headX, headY, headZ])
    head.rotation.x = troll ? .16 : -.055
    face(head, kind, p)
  }

  for (const side of [-1, 1]) {
    const label = side < 0 ? 'left' : 'right'
    const thigh = joint(torso, label + 'Leg', [side * spread, -.12, -.035])
    const shin: Point = [side * .05, -hip + .2, troll ? -.05 : .048]
    limb(thigh, 'giant-thigh', [0, .048, .024], [side * .03, -hip * .46, .09], bulk * 1.12, bulk * .77, p.shade)
    limb(thigh, 'giant-shin', [side * .03, -hip * .46, .09], shin, bulk * .78, bulk * .57, p.skin)
    facet(thigh, 'giant-foot', [side * .05, -hip + .208, .147], [bulk * .85, .093, troll ? .207 : .178], troll || hill ? p.skin : p.leather)
    if (hill || troll) {
      for (const toe of [-.064, .007, .064]) {
        limb(thigh, 'giant-toe', [side * .05 + toe, -hip + .188, .235], [side * .05 + toe * 1.12, -hip + .159, troll ? .369 : .312], .034, troll ? 0 : .024, troll ? bone : p.light)
      }
    } else {
      limb(thigh, 'giant-boot-cuff', [side * .046, -hip + .298, .044], [side * .051, -hip + .216, .059], bulk * .73, bulk * .68, p.leather)
      block(thigh, 'giant-boot-wrap', [side * .05, -hip + .248, .165], [bulk * 1.36, .045, .066], p.cloth, side * .12)
    }

    const upper = joint(torso, label + 'Arm', [side * shoulders * .81, rise * .83, ribs])
    const elbow: Point = [side * (troll ? .23 : .17), -arm * .48, -.013]
    const forearm = joint(upper, label + 'Forearm', elbow)
    const grip: Point = [side * (troll ? .117 : .025), -arm * .42, troll ? .177 : side === 1 ? .234 : .087]
    limb(upper, 'giant-upper-arm', [-side * .04, .027, .005], elbow, bulk * 1.07, bulk * .74, p.skin)
    facet(upper, 'giant-deltoid', [side * .058, -.027, .014], [bulk * 1.13, bulk * 1.23, bulk * 1.08], p.skin)
    limb(forearm, 'giant-forearm', [0, .038, 0], grip, bulk * .82, bulk * .55, p.skin)
    facet(forearm, 'giant-fist', grip, [bulk * .72, bulk * .68, bulk * .89], p.light)
    if (ogre && side < 0) {
      block(upper, 'ogre-pauldron-hide', [side * .057, .06, .006], [.38, .17, .36], p.leather, side * .29)
      block(upper, 'ogre-pauldron-plate', [side * .069, .128, .015], [.32, .09, .295], p.metal, side * .29)
      limb(upper, 'ogre-pauldron-bone', [side * .116, .129, .032], [side * .271, .268, .046], .068, .014, bone)
    } else if (cyclops) {
      facet(upper, 'giant-pauldron-hide', [side * .063, .024, -.038], [bulk * 1.42, bulk * .93, bulk * 1.43], p.leather)
      facet(upper, 'giant-pauldron-plate', [side * .083, .078, -.013], [bulk * 1.30, bulk * .87, bulk * 1.34], p.metal)
    }
    if (troll) {
      for (const finger of [-1, 0, 1]) {
        const x = grip[0] + finger * .071
        const y = grip[1] - .065
        limb(forearm, 'troll-finger', [x, grip[1], grip[2] + .034], [x + finger * .018, y, grip[2] + .108], .036, .025, p.light)
        limb(forearm, 'troll-talon', [x + finger * .018, y, grip[2] + .108], [x + finger * .031, y - .075, grip[2] + .204], .027, 0, bone)
      }
      limb(forearm, 'troll-elbow-spike', [0, -.032, -.051], [side * .091, .094, -.164], .064, 0, p.shade)
    } else {
      const [x, y, z] = grip
      limb(forearm, 'giant-wrist-wrap', [x, y + .061, z * .86], [x, y + .152, z * .69], bulk * .67, bulk * .69, p.leather)
      if (kind === 'ettin') ettinWeapon(forearm, grip, side, p)
      else if (side === 1) club(forearm, grip, side, hill, p)
    }
  }
  return root
}

function ribbon(root: THREE.Group, name: string, points: Point[], width: number, color: string) {
  const path = new THREE.CatmullRomCurve3(points.map(([x, y, z]) => new THREE.Vector3(x, y, z)))
  return mesh(root, name, new THREE.TubeGeometry(path, points.length * 2, width, 5, false), color)
}

function airElemental() {
  const root = new THREE.Group()
  root.name = 'astohan-air-elemental'
  root.userData.floating = true
  const torso = joint(root, 'torso', [0, .68, 0])
  const mist = '#c1d8e2', shade = '#849fb7', light = '#e4edf1', shadow = '#4d697b'
  for (let i = 0; i < 4; i++) {
    const turn = joint(torso, 'swirl-' + i, [0, -.563 + i * .231, 0])
    const reach = .102 + i * .123
    const curl: Point[] = []
    for (let j = 0; j < 8; j++) {
      const angle = j * .733 + i * 2.9, r = reach * (.66 + j * .073)
      curl.push([Math.cos(angle) * r, j * .036, Math.sin(angle) * r * .84])
    }
    ribbon(turn, 'air-spiral', curl, .042 + i * .014, i % 2 ? shade : mist)
    ribbon(turn, 'air-spiral-edge', curl.slice(2, 7).map(([x, y, z]) => [x * 1.14, y + .046, z * 1.14]), .024, light)
  }
  const head = joint(torso, 'head', [0, .46, .056])
  facet(head, 'air-cloud-head', [0, .018, 0], [.277, .175, .187], mist)
  facet(head, 'air-cloud-chin', [0, -.072, .117], [.194, .099, .113], shade)
  for (const side of [-1, 1]) {
    block(head, 'air-shadow-eye', [side * .107, .017, .163], [.144, .051, .085], shadow, side * .26)
    block(head, 'air-white-eye', [side * .106, .025, .208], [.104, .029, .043], light, side * .26)
    const arm = joint(torso, side < 0 ? 'leftArm' : 'rightArm', [side * .18, .329, .04])
    const direction = side < 0 ? .04 : -.065
    ribbon(arm, 'air-cloud-arm', [[0, 0, -.04], [side * .24, .039, -.055], [side * .42, direction, .103], [side * .49, direction - .094, .273], [side * .379, direction - .19, .317]], .095, mist)
    ribbon(arm, 'air-cloud-arm-edge', [[side * .1, .044, -.055], [side * .333, .105, .01], [side * .536, direction + .048, .159], [side * .532, direction - .038, .291]], .041, light)
    limb(arm, 'air-wind-tip', [side * .44, direction - .159, .292], [side * .271, direction - .252, .35], .076, 0, shade)
  }
  ribbon(head, 'air-cloud-crown', [[-.26, .046, -.049], [-.172, .165, -.13], [.021, .22, -.134], [.23, .199, -.058], [.345, .26, -.074]], .056, light)
  return root
}

function waterElemental() {
  const root = new THREE.Group()
  root.name = 'astohan-water-elemental'
  const teal = '#258398', blue = '#1e617b', crest = '#51acb1', foam = '#cce8d7'
  const torso = joint(root, 'torso', [0, .54, 0])
  const wake = joint(torso, 'swirl-base', [0, -.432, 0])
  volume(wake, 'water-pool', [[-.093, .31, .272, .061], [-.05, .413, .381, .041], [.029, .3, .264, .009]], blue)
  volume(torso, 'water-spout', [[-.449, .212, .198, .046], [-.247, .273, .257, -.019], [.044, .234, .222, -.166], [.292, .395, .258, -.116], [.541, .327, .244, .012], [.648, .181, .166, .013]], teal)
  ribbon(torso, 'water-back-surge', [[.288, -.446, -.12], [.22, -.24, -.312], [.074, .019, -.338], [-.21, .29, -.294], [-.115, .59, -.103]], .092, crest)
  ribbon(wake, 'water-white-wake', [[-.357, -.018, .15], [-.167, .015, .327], [.114, .038, .396], [.35, .069, .231], [.388, .145, .05]], .04, foam)
  const head = joint(torso, 'head', [0, .59, .153])
  facet(head, 'water-face', [0, .045, 0], [.238, .218, .147], blue)
  for (const side of [-1, 1]) {
    block(head, 'water-eye', [side * .095, .055, .125], [.111, .041, .054], foam, side * .29)
    const arm = joint(torso, side < 0 ? 'leftArm' : 'rightArm', [side * .225, .357, .014])
    const rise = side < 0 ? .12 : .32
    ribbon(arm, 'water-wave-arm', [[0, -.039, 0], [side * .223, -.104, .047], [side * .436, .007, .165], [side * .47, rise, .209], [side * .306, rise + .019, .269]], .129, teal)
    ribbon(arm, 'water-wave-foam', [[side * .509, .043, .149], [side * .536, rise * .84, .218], [side * .446, rise + .107, .232], [side * .235, rise + .064, .305]], .06, foam)
    limb(arm, 'water-wave-droplet', [side * .403, rise - .198, .348], [side * .358, rise - .063, .303], .047, .014, crest)
  }
  ribbon(head, 'water-crown', [[.212, -.094, -.025], [.246, .121, -.078], [.103, .269, -.083], [-.155, .312, -.003], [-.312, .237, .09], [-.277, .133, .166]], .094, crest)
  ribbon(head, 'water-crown-foam', [[.161, .165, -.11], [.063, .306, -.085], [-.156, .389, -.057], [-.325, .305, .068], [-.315, .2, .143]], .048, foam)
  return root
}

function awakenedShrub() {
  const root = new THREE.Group()
  root.name = 'astohan-awakened-shrub'
  const bark = '#714b36', shade = '#41563d', green = '#6c863e', gold = '#b0a552'
  const torso = joint(root, 'torso', [0, .235, 0])
  const head = joint(torso, 'head', [0, .223, .033])
  facet(torso, 'shrub-trunk', [0, .076, 0], [.166, .229, .148], bark)
  facet(head, 'shrub-crown', [0, .131, -.068], [.333, .231, .266], shade)
  for (let i = 0; i < 7; i++) {
    const angle = i * 2.4, y = .187 + i % 3 * .091
    const x = .235 * Math.cos(angle), z = .205 * Math.sin(angle) - .065
    const leaf = facet(head, 'shrub-canopy-leaves', [x, y, z], [.151, .102, .111], i % 3 ? green : gold, angle)
    leaf.rotation.z = i % 2 ? -.45 : .48
    limb(head, 'shrub-bough-tip', [x * .64, y * .69, z * .71], [x * 1.47, y + .119, z * 1.23], .031, 0, bark)
  }
  facet(head, 'shrub-bark-mask', [0, .011, .153], [.157, .129, .076], bark)
  for (const side of [-1, 1]) {
    block(head, 'shrub-eye-socket', [side * .073, .045, .218], [.082, .055, .032], '#3b2c26', side * .27)
    block(head, 'shrub-eye', [side * .073, .048, .234], [.055, .031, .016], '#f0ba60', side * .27)
    const leg = joint(torso, side < 0 ? 'leftLeg' : 'rightLeg', [side * .096, -.02, .008])
    limb(leg, 'shrub-branch-leg', [0, 0, 0], [side * .059, -.151, .041], .061, .046, bark)
    limb(leg, 'shrub-root-foot', [side * .055, -.137, .025], [side * .129, -.182, .157], .048, .012, bark)
    limb(leg, 'shrub-root-foot', [side * .055, -.137, .025], [side * .009, -.193, .162], .039, .011, '#9d6d49')
    const arm = joint(torso, side < 0 ? 'leftArm' : 'rightArm', [side * .112, .135, -.019])
    limb(arm, 'shrub-arm', [0, 0, 0], [side * .207, -.014, .097], .062, .039, bark)
    limb(arm, 'shrub-branch-claw', [side * .193, -.013, .091], [side * .341, .095, .159], .038, 0, bark)
    limb(arm, 'shrub-branch-claw', [side * .196, -.015, .095], [side * .288, .014, .261], .034, 0, '#9d6d49')
    facet(arm, 'shrub-arm-leaves', [side * .161, .039, .053], [.127, .097, .099], green).rotation.z = side * .46
  }
  return root
}

export function buildAstohanGiant(slugValue: string): THREE.Group | null {
  const slug = String(slugValue ?? '').toLowerCase().replace(/_/g, '-')
  if (Object.hasOwn(palettes, slug)) return humanoid(slug as Giant, palettes[slug as Giant])
  if (slug === 'air-elemental') return airElemental()
  if (slug === 'water-elemental') return waterElemental()
  if (slug === 'awakened-shrub') return awakenedShrub()
  return null
}
