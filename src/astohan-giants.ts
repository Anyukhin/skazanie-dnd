import * as THREE from 'three'
import { sculptEye } from './astohan-orbits'
import { carving, brass, chalk, gilt, ink, patina } from './astohan-carving'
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
  const result = mesh(root, name, new THREE.SphereGeometry(1, 12, 8), color, position)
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

function face(d: ReturnType<typeof carving>, head: THREE.Group, kind: Giant, p: Palette, second = false) {
  const troll = kind === 'troll', ettin = kind === 'ettin', cyclops = kind === 'cyclops', hill = kind === 'hill-giant'
  const width = ettin ? .195 : troll ? .17 : .235
  const height = troll ? .22 : .2
  const eyeY = cyclops ? .066 : .027
  for (const s of [-1,1]) {
    d.oval(head,[s*.035,troll?-.06:-.055,troll?.267:.239],[.016,.013,.012],p.shade)
    if (troll) {
      for(let i=0;i<5;i++) {
        d.stroke(head,[s*.024,.157-i*.024,.034],[s*(.074+i*.027),.249-i*.025,-.054],
          [s*(.07+i*.053),.317-i*.034,-.271],.047,'#34503f',i%2?'#2b372f':'#213f3d','#85a54d')
      }
      d.stroke(head,[s*.14,.06,.062],[s*.131,.007,.121],[s*.087,-.048,.191],.034,p.shade,'#9b9d52','#c6bd68')
    } else {
      d.oval(head,[s*width,.026,.041],[.043,.05,.024],'#764439')
      d.stroke(head,[s*.16,.008,.088],[s*.119,-.025,.151],[s*.071,-.065,.194],.028,p.shade,p.light,p.skin)
      if (cyclops) {
        d.stroke(head,[s*.022,.18,.16],[s*.154,.192,.124],[s*.294,.305,-.153],.037,'#6b4c37',brass,gilt)
        d.stroke(head,[s*.16,.126,.055],[s*.196,.012,.104],[s*.161,-.18,.117],.055,ink,'#3b2733','#6b342f')
      } else if (hill || second) {
        const color = hill?'#863820':'#432737'
        for(let i=0;i<4;i++) {
          const x=s*(.024+i*.047)
          d.stroke(head,[x,-.11,.22-i*.016],[x,-.177+i*.019,.24-i*.015],[x*1.08,-.32+i*.037,.16-i*.015],
            .04,ink,color,hill?'#dd7948':'#b96b53')
          d.stroke(head,[x,.14,-.024],[x,.21,-.019],[x*1.36,.27-i*.042,-.19],.06,color,hill?'#a5552e':ink,'#7c4840')
        }
        d.stroke(head,[0,-.055,.221],[s*.106,-.066,.242],[s*.214,-.036,.15],.04,color,hill?'#a35431':'#412632','#794631')
      } else if (ettin) {
        for(let i=0;i<3;i++) d.stroke(head,[s*.024,.181,.086-i*.071],[s*.037,.273,.015-i*.075],
          [s*.046,.347-i*.053,-.087-i*.065],.041,'#453339','#af896f',chalk)
      } else {
        d.stroke(head,[s*.015,.129,.143],[s*.119,.106,.141],[s*.201,.031,.081],.028,p.shade,'#8e3724','#672b28')
      }
    }
  }
  if (cyclops) {
    d.ring(head,[0,.066,.213],.046,.009,patina)
    d.oval(head,[-.011,.086,.222],[.012,.013,.005],chalk)
  } else if (!troll) {
    d.ring(head,[second?.218:-width,-.039,.041],.054,.012,brass)
  }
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
    const eyeWidth=cyclops?.09:troll?.039:.044
    const socket=facet(head,'giant-eye-socket',[x,eyeY,.147],[eyeWidth*1.29,cyclops?.092:.046,.039],p.shade)
    const shape=cyclops?'watcher':troll?'fox':hill?'bear':ettin&&!second?'hungry':'human'
    sculptEye(head,[x,eyeY,.176],eyeWidth,shape,cyclops?'#56c6aa':troll?'#eabb4e':'#c7945a',socket.material).name='giant-eye'
    const s=x<0?-1:1, y=eyeY+(cyclops?.077:.039)
    d.loft(head,[[x-s*eyeWidth*1.19,y-.017,.167,.017,.024,p.shade],
      [x,y,.17,.029,.035,p.skin],[x+s*eyeWidth,y+.017,.149,.031,.039,p.light],
      [x+s*eyeWidth*1.8,y+.011,.101,.006,.009,p.skin]],8,.048,[0,1,0])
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
  const d = carving(root,.88)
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
    face(d, first, kind, p)
    face(d, second, kind, p, true)
  } else {
    limb(torso, 'giant-neck', [0, rise * .9, ribs], [headX, headY, headZ], .144, .134, p.shade)
    const head = joint(torso, 'head', [headX, headY, headZ])
    head.rotation.x = troll ? .16 : -.055
    face(d, head, kind, p)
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
    for(let i=-1;i<=1;i++) {
      if (!troll) {
        d.oval(forearm,[grip[0]+bulk*.35*i,grip[1]-.018,grip[2]+bulk*.64],[bulk*.21,bulk*.41,bulk*.23],p.skin)
      }
      if (hill || troll) {
        d.stroke(upper,[side*.027,.049,i*.067],[side*(bulk+.027),.099,i*.092],[side*(bulk+.136),troll?.168:-.142,i*.124],.067,
          p.shade,troll?'#2c4c3a':'#693b29',troll?'#94af52':'#c99864')
      } else if (cyclops || (ogre && side < 0)) {
        d.rock(upper,[side*(.071+i*.077),.055+i*.012,cyclops?.171-Math.abs(i)*.017:.184],[.025,.026,.024],cyclops?gilt:brass)
      }
    }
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
  for(const s of [-1,1]) {
    if(troll) {
      for(let i=0;i<5;i++) {
        d.stroke(torso,[s*.28,.458-i*.06,.111],[s*.159,.404-i*.059,.293+i*.011],[0,.328-i*.043,.331+i*.007],.036,
          p.shade,'#869657',p.light)
        d.rock(torso,[s*(.194+i*.042),.571-i*.018,-.012],[.035,.051,.035],i%2?'#899f4f':p.shade)
      }
    } else if(hill || kind==='ettin') {
      for(let i=0;i<5;i++) {
        const x=s*(.043+i*.098)
        d.stroke(torso,[x,.548,-.094],[x,.595,.191-i*.015],[x*1.1,.382+i*.023,.341-i*.033],
          .084,ink,hill?i%2?'#664c30':'#8c5a35':i%2?'#3f2a2a':'#60343a',hill?'#daa76e':'#c67644')
      }
    } else {
      d.stroke(torso,[s*.402,.629,.131],[s*.267,.532,.337],[0,.372,.348],.037,ink,p.leather,brass)
    }
    if(!hill) {
      for(let i=0;i<3;i++) {
        const x=s*waist*(.083+i*.237)
        d.stroke(torso,[x,.027,.293-i*.03],[x*1.18,-.104,.331-i*.042],[x*1.26,-.33+i*.055,.28-i*.043],
          waist*.136,p.leather,i%2?p.shade:p.cloth,troll?'#96945c':gilt)
      }
    }
  }
  if(ogre) {
    for(let i=-1;i<=1;i++) d.stroke(torso,[-.151+i*.047,.389,.278],[-.009+i*.047,.252,.421],[.191+i*.039,.139,.375],
      .015,'#823822','#ab4c30','#793423')
    d.ring(torso,[0,.432,.329],.071,.019,brass)
  } else if(cyclops) {
    d.ring(torso,[0,.401,.323],.081,.018,gilt)
    d.rock(torso,[0,.401,.321],[.082,.088,.034],patina)
    d.oval(torso,[0,.4,.352],[.019,.051,.013],ink)
  } else if(hill) {
    d.oval(torso,[0,.153,.456],[.036,.022,.013],p.shade)
    for(let i=-4;i<=4;i++) {
      const t=i*.21
      const knot: Point=[t*.456,.408+t*t*.112,.374-t*t*.132]
      const u=t+.21
      if(i<4) d.limb(torso,knot,[u*.456,.408+u*u*.112,.374-u*u*.132],.019,.021,p.leather)
      d.limb(torso,knot,[t*.479,.29+t*t*.123,.457-t*t*.152],.039,.005,'#8e623e',chalk)
    }
  } else if(kind==='ettin') {
    for(const s of [-1,1]) {
      d.limb(torso,[s*.376,.521,.195],[0,.228,.317],.046,.044,p.leather,'#794137')
      d.limb(torso,[0,.228,.317],[-s*.251,.055,.264],.044,.034,'#794137',p.leather)
    }
    d.ring(torso,[0,.228,.34],.087,.018,brass)
    d.rock(torso,[0,.228,.354],[.058,.061,.031],p.metal)
  }
  return d.finish()
}

function ribbon(root: THREE.Group, name: string, points: Point[], width: number, color: string) {
  const path = new THREE.CatmullRomCurve3(points.map(([x, y, z]) => new THREE.Vector3(x, y, z)))
  return mesh(root, name, new THREE.TubeGeometry(path, points.length * 2, width, 5, false), color)
}

function airElemental() {
  const root = new THREE.Group()
  const d = carving(root, .88, .33)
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
    for(let j=0;j<3;j++) {
      const wind=curl.map(([x,y,z],k): [number,number,number,number,number,string] => [
        x*(.82+j*.17), y+.074-j*.062, z*(.82+j*.17), .016+.014*Math.sin(k*.43),.01+j*.004,
        k<2?'#517396':k<5?mist:light,
      ])
      d.loft(turn,wind,7,.13,[0,1,0])
    }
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
  for(const s of [-1,1]) {
    d.stroke(head,[s*.021,.018,.194],[s*.159,.09,.183],[s*.394,.148,-.12],.051,'#5478a1',mist,light)
    d.stroke(head,[s*.031,-.055,.191],[s*.172,-.055,.145],[s*.291,.083,.061],.044,'#486893','#789ab6',light)
    for(let i=0;i<3;i++) {
      d.stroke(head,[s*.039,.139,-.047],[s*(.147+i*.05),.19-i*.035,-.106],
        [s*(.344+i*.046),.233-i*.089,-.264],.047,shade,i%2?mist:light,'#87d8f8')
    }
  }
  return d.finish()
}

function waterElemental() {
  const root = new THREE.Group()
  const d = carving(root, .88, .33)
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
    for(let i=0;i<4;i++) {
      d.stroke(arm,[side*.404,.009,.203],[side*(.486-i*.022),rise+.081,.213+i*.036],
        [side*(.332-i*.049),rise-.087+i*.064,.367],.052,blue,i%2?foam:crest,foam)
      d.oval(arm,[side*(.451-i*.059),rise+.103,.227+i*.026],[.062,.046,.048],i%2?foam:'#7bd4c8')
    }
    ribbon(arm, 'water-wave-arm', [[0, -.039, 0], [side * .223, -.104, .047], [side * .436, .007, .165], [side * .47, rise, .209], [side * .306, rise + .019, .269]], .129, teal)
    ribbon(arm, 'water-wave-foam', [[side * .509, .043, .149], [side * .536, rise * .84, .218], [side * .446, rise + .107, .232], [side * .235, rise + .064, .305]], .06, foam)
    limb(arm, 'water-wave-droplet', [side * .403, rise - .198, .348], [side * .358, rise - .063, .303], .047, .014, crest)
  }
  ribbon(head, 'water-crown', [[.212, -.094, -.025], [.246, .121, -.078], [.103, .269, -.083], [-.155, .312, -.003], [-.312, .237, .09], [-.277, .133, .166]], .094, crest)
  ribbon(head, 'water-crown-foam', [[.161, .165, -.11], [.063, .306, -.085], [-.156, .389, -.057], [-.325, .305, .068], [-.315, .2, .143]], .048, foam)
  for(const s of [-1,1]) {
    d.stroke(head,[s*.01,.092,.133],[s*.172,.154,.105],[s*.264,.254,-.066],.054,'#13768d',crest,foam)
    d.stroke(head,[s*.104,.027,.114],[s*.159,-.04,.105],[s*.045,-.238,.066],.05,blue,'#2899a2','#83d9b8')
    for(let i=0;i<4;i++) {
      d.stroke(torso,[s*(.217+i*.017),.379,.101-i*.052],[s*(.137+i*.039),.205,.162-i*.058],
        [s*.021,-.11-i*.072,.122+i*.031],.053,blue,i%2?crest:'#1e9e9a',i===1?foam:blue)
      d.stroke(wake,[s*.065,-.028,.297],[s*(.231+i*.039),.045,.274-i*.096],[s*(.335+i*.044),.16+i*.011,.202-i*.133],.047,
        blue,crest,foam)
    }
  }
  for(let i=0;i<7;i++) {
    d.oval(head,[-.302+i*.069,.304+.058*Math.sin(i*.72),.116-i*.032],[.052,.049,.051],i%2?foam:'#88d6c1')
  }
  return d.finish()
}

function awakenedShrub() {
  const root = new THREE.Group()
  const d = carving(root, .88, .33)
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
    for(let j=0;j<8;j++) {
      const a=j*2.39+i
      const dx=Math.cos(a)*.126, dz=Math.sin(a)*.115
      d.stroke(head,[x*.88,y-.02,z*.91],[x+dx*.79,y+.082,z+dz*.81],
        [x+dx*1.53,y+.046+.085*Math.cos(a+i),z+dz*1.55],.045,shade,j%3?green:'#93a847',i%2?'#c5c15b':gold)
    }
    for(let j=-1;j<=1;j++) d.oval(head,[x+j*.034,y-.027+Math.abs(j)*.024,z+.109],[.023,.024,.021],j?'#b63c23':'#ed802e')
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
  for(const s of [-1,1]) {
    d.stroke(head,[s*.009,.053,.219],[s*.084,.092,.228],[s*.184,.14,.133],.027,'#403122','#9c6941',gold)
    for(let i=0;i<3;i++) {
      d.stroke(head,[s*(.032+i*.037),.012,.202],[s*(.031+i*.043),-.041,.224-i*.012],
        [s*(.02+i*.054),-.149+i*.027,.138],.032,'#533d2c','#885631','#c59162')
      d.stroke(torso,[s*.022,.132,.107],[s*(.058+i*.026),.019,.129-i*.017],[s*(.104+i*.03),-.101,.106-i*.022],
        .022,'#3b2b1f','#9a6840',bark)
    }
  }
  return d.finish()
}

export function buildAstohanGiant(slugValue: string): THREE.Group | null {
  const slug = String(slugValue ?? '').toLowerCase().replace(/_/g, '-')
  if (Object.hasOwn(palettes, slug)) return humanoid(slug as Giant, palettes[slug as Giant])
  if (slug === 'air-elemental') return airElemental()
  if (slug === 'water-elemental') return waterElemental()
  if (slug === 'awakened-shrub') return awakenedShrub()
  return null
}
