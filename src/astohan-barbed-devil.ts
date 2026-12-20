import * as THREE from 'three'
import { carving, ink, gilt } from './astohan-carving'
import { addAstohanJoint } from './astohan-figure-rig'

type Point = [number, number, number]

const hide = '#8f4432'
const plates = '#b56545'
const shadow = '#422725'
const bone = '#dcad7a'
const amber = '#ffd75d'

/** Хамат с костяным гребнем, крючковатыми когтями и шипастым хвостом. */
export function buildBarbedDevil() {
  const body = new THREE.Group()
  const d = carving(body,.86)
  body.name = 'barbed-devil'
  const material = new THREE.MeshStandardMaterial({
    vertexColors: true,
    flatShading: true,
    roughness: .86,
  })
  const up = new THREE.Vector3(0, 1, 0)

  function part(parent: THREE.Group, geometry: THREE.BufferGeometry, tint: string) {
    const color = new THREE.Color(tint)
    const colors = new Float32Array(geometry.attributes.position.count * 3)
    for (let i = 0; i < colors.length; i += 3) color.toArray(colors, i)
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3))
    const mesh = new THREE.Mesh(geometry, material)
    mesh.castShadow = true
    mesh.receiveShadow = true
    parent.add(mesh)
    return mesh
  }

  function facet(parent: THREE.Group, at: Point, size: Point, tint: string) {
    const mesh = part(parent, new THREE.SphereGeometry(1, 8, 4), tint)
    mesh.position.set(...at)
    mesh.scale.set(...size)
    return mesh
  }

  function taper(parent: THREE.Group, start: Point, end: Point, base: number, tip: number, tint: string) {
    const from = new THREE.Vector3(...start)
    const to = new THREE.Vector3(...end)
    const axis = to.clone().sub(from)
    const mesh = part(parent, new THREE.CylinderGeometry(tip, base, axis.length(), 5), tint)
    mesh.position.copy(from).lerp(to, .5)
    mesh.quaternion.setFromUnitVectors(up, axis.normalize())
  }

  const torso = addAstohanJoint(body, 'torso', [0, .76, 0])
  const cuirass = new THREE.LatheGeometry([
    new THREE.Vector2(0, -.12),
    new THREE.Vector2(.16, -.07),
    new THREE.Vector2(.18, .13),
    new THREE.Vector2(.30, .42),
    new THREE.Vector2(.24, .55),
    new THREE.Vector2(.13, .62),
    new THREE.Vector2(0, .65),
  ], 8)
  cuirass.scale(1, 1, .72)
  part(torso, cuirass, hide)
  for (let row = 0; row < 3; row++) {
    const plate = facet(torso, [0, .15 + row * .105, .12 + row * .023],
      [.12 + row * .041, .07, .062], plates)
    plate.rotation.x = -.3
  }

  const head = addAstohanJoint(torso, 'head', [0, .56, .14])
  taper(head, [0, -.07, -.105], [0, .10, -.012], .136, .113, hide)
  facet(head, [0, .145, .02], [.153, .155, .135], hide)
  facet(head, [0, .063, .139], [.116, .049, .09], shadow)
  facet(head, [0, .106, .150], [.088, .057, .093], plates)
  facet(head, [0, .023, .128], [.092, .035, .077], hide)

  for (const [side, direction] of [['left', 1], ['right', -1]] as const) {
    // Раскрытый венец рогов оставляет глаза и клыки в просвете.
    taper(head, [direction * .095, .231, .006], [direction * .217, .314, -.046], .069, .043, bone)
    taper(head, [direction * .217, .314, -.046], [direction * .248, .453, -.095], .045, 0, shadow)
    taper(head, [direction * .105, .10, .041], [direction * .18, .11, -.057], .044, 0, plates)
    facet(head, [direction * .076, .151, .12], [.055, .045, .038], shadow)
    facet(head, [direction * .078, .149, .15], [.035, .018, .019], amber).rotation.z = direction * .23
    facet(head, [direction * .084, .185, .143], [.061, .022, .039], plates).rotation.z = direction * .28
    taper(head, [direction * .071, .101, .193], [direction * .075, .048, .216], .021, 0, bone)

    const arm = addAstohanJoint(torso, `${side}Arm`, [direction * .266, .455, -.024])
    facet(arm, [direction * .033, .024, 0], [.159, .131, .141], plates)
    taper(arm, [direction * .045, -.026, .012], [direction * .143, -.27, -.055], .118, .076, hide)
    taper(arm, [direction * .025, .078, -.082], [direction * .141, .278, -.181], .090, 0, bone)
    taper(arm, [direction * .123, .020, -.037], [direction * .293, .134, -.117], .076, 0, bone)

    const forearm = addAstohanJoint(arm, `${side}Forearm`, [direction * .143, -.27, -.055])
    taper(forearm, [0, 0, 0], [direction * .118, -.249, .176], .103, .065, hide)
    taper(forearm, [direction * .033, -.024, -.019], [direction * .19, .049, -.229], .072, 0, bone)
    taper(forearm, [direction * .087, -.134, .028], [direction * .24, -.102, -.086], .057, 0, bone)
    facet(forearm, [direction * .118, -.274, .196], [.089, .079, .067], shadow)
    for (let finger = 0; finger < 3; finger++) {
      const x = direction * (.060 + finger * .052)
      const hookY = -.421 + Math.abs(finger - 1) * .029
      taper(forearm, [x, -.301, .203], [x + direction * .019, hookY + .04, .247], .030, .021, hide)
      taper(forearm, [x + direction * .019, hookY + .04, .247], [x, hookY, .318], .023, 0, bone)
    }
    taper(forearm, [direction * .064, -.254, .217], [direction * .004, -.312, .275], .030, 0, bone)

    const leg = addAstohanJoint(body, `${side}Leg`, [direction * .126, .75, .024])
    taper(leg, [0, .03, 0], [direction * .063, -.298, .112], .118, .082, hide)
    taper(leg, [direction * .063, -.298, .112], [direction * .09, -.611, -.095], .092, .055, hide)
    facet(leg, [direction * .066, -.319, .151], [.087, .107, .066], plates)
    taper(leg, [direction * .09, -.601, -.095], [direction * .103, -.692, .053], .058, .067, shadow)
    facet(leg, [direction * .103, -.702, .09], [.082, .048, .125], shadow)
    for (const toe of [-1, 1]) {
      const x = direction * .103 + toe * .037
      taper(leg, [x, -.706, .159], [x + toe * .016, -.728, .247], .033, 0, bone)
    }

    for (let row = 0; row < 3; row++) {
      const x = direction * (.106 + row * .028)
      const y = .133 + row * .125
      taper(torso, [x, y, -.119], [x + direction * .126, y + .093, -.334 - row * .027], .071, 0, bone)
    }
  }

  taper(torso, [0, .50, -.134], [0, .735, -.29], .089, 0, bone)
  const tail = addAstohanJoint(torso, 'tail', [0, -.061, -.11])
  taper(tail, [0, 0, 0], [.057, -.176, -.231], .093, .062, shadow)
  taper(tail, [.027, -.071, -.104], [.026, .032, -.204], .057, 0, bone)
  const tailTip = addAstohanJoint(tail, 'tail-1', [.057, -.174, -.23])
  taper(tailTip, [0, 0, 0], [.152, -.018, -.217], .065, .049, hide)
  taper(tailTip, [.152, -.018, -.217], [.232, .111, -.342], .051, .032, hide)
  taper(tailTip, [.091, -.007, -.129], [.081, .101, -.209], .043, 0, bone)
  taper(tailTip, [.174, .024, -.24], [.171, .156, -.29], .043, 0, bone)
  taper(tailTip, [.232, .105, -.338], [.257, .285, -.335], .042, 0, bone)

  for(const s of [-1,1]) {
    d.stroke(head,[s*.019,.193,.139],[s*.124,.234,.098],[s*.169,.329,-.039],.033,shadow,'#9b251e',gilt)
    d.oval(head,[s*.078,.151,.169],[.006,.014,.006],ink)
    d.oval(head,[s*.039,.106,.232],[.015,.009,.006],shadow)
    for(let i=0;i<3;i++) {
      d.stroke(head,[s*.074,.153-i*.044,.069],[s*.146,.159-i*.042,.057],[s*.246,.215-i*.081,-.026],
        .039,shadow,'#b52e19','#faae45')
      d.limb(head,[s*(.013+i*.02),.076,.221],[s*(.014+i*.019),.048,.226],.011,.002,'#a55b38',bone)
    }
    for(let i=0;i<5;i++) {
      d.stroke(torso,[s*.178,.453-i*.075,.051],[s*.125,.421-i*.072,.199-i*.017],
        [0,.374-i*.069,.242-i*.019],.039,shadow,i%2?'#7b261c':'#be411e','#fd992e')
      d.stroke(torso,[s*.069,.448-i*.092,-.069],[s*.149,.459-i*.092,-.134],
        [s*.264,.489-i*.091,-.206],.042,shadow,hide,gilt)
    }
  }
  d.stroke(head,[0,.021,.149],[0,-.013,.192],[0,-.118,.197],.041,shadow,'#76261f',gilt)
  d.rock(head,[0,.228,.134],[.024,.041,.014],amber)
  return d.finish()
}
