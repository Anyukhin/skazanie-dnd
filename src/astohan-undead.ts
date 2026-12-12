import * as THREE from 'three'
import { carving, patina, gilt, brass, ink, chalk } from './astohan-carving'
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
  const shape = mesh(parent, new THREE.SphereGeometry(1, 10, 7), paint, name, at, rotation)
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
  const d = carving(root, .86)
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
    d.oval(finger,knuckle,[.037,.037,.039],'#aa7065')
    d.limb(finger,[knuckle[0],.043,knuckle[2]],[tip[0],-.083,tip[2]],.012,.013,'#d7ad91','#84554d')
    if(i===2) {
      d.ring(finger,[.006,.017,.061],.041,.009,brass).rotation.x=-.24
      d.rock(finger,[.006,.061,.061],[.022,.013,.028],patina)
    }
    taper(finger, skin, 'claw-finger', knuckle, tip, .032, .024)
    taper(finger, nail, 'claw-tip-' + i, tip, [tip[0], -.136, tip[2] + .034], .025, .003)
  }
  const thumb = joint(palm, 'finger-thumb', [-.13, -.015, .025])
  taper(thumb, skin, 'claw-thumb', [0, 0, 0], [-.13, -.05, .04], .056, .039)
  taper(thumb, nail, 'claw-thumb-tip', [-.13, -.05, .04], [-.17, -.12, .105], .04, .002)
  d.limb(palm, [.013,.046,-.149], [.024,.066,-.184], .098,.091, '#3a2630', brass)
  for (let i=0; i<4; i++) {
    const x = (i-1.5)*.075
    d.stroke(palm, [x*.3,.058,-.12], [x*.67,.082,-.018], [x,.03,.12], .014, '#774a4c', '#d2ad97', chalk)
  }
  return d.finish()
}

function flameSkull() {
  const root = body('flameskull', true)
  const d = carving(root, .86)
  const head = joint(root, 'head', [0, .42, 0])
  const bone = material('#d5dbb3')
  const socket = material('#171f19')
  const flame = luminous('#139943', .54)
  const flameSkin = new THREE.MeshStandardMaterial({ roughness:.86,vertexColors:true,emissive:flame.emissive,emissiveIntensity:flame.emissiveIntensity })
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
    const plume=d.loft(lick,[
      [0,0,0,width,width,'#daef6a'],
      [...local(bend),width*.75,width*.65,'#37d567'],
      [...local([(bend[0]+tip[0])*.5,(bend[1]+tip[1])*.5,tip[2]]),width*.38,width*.43,'#0eac5e'],
      [...local(tip),.002,.002,'#027351'],
    ],9)
    plume.name='flame-tongue-'+i
    plume.material=flameSkin
    const flicker=d.stroke(lick,[0,0,.074],local([bend[0]+width*.41,bend[1],bend[2]+.061]),
      local([tip[0],tip[1]+.045,tip[2]]),width*.44,'#ecffad','#3bcc78','#2e7764')
    flicker.material=flameSkin
    taper(lick, heart, 'flame-core', [0, 0, .06], local([bend[0], bend[1] + .055, bend[2] + .045]), width * .56, .002)
  }
  for (const s of [-1,1]) {
    d.stroke(head,[s*.015,.069,.168],[s*.101,.109,.161],[s*.19,.093,.069],.032,'#836546',chalk,'#a7804d')
    d.stroke(head,[s*.095,.003,.149],[s*.145,-.038,.141],[s*.085,-.123,.162],.032,'#795339','#c7ad7f',chalk)
    d.stroke(head,[s*.165,.014,-.023],[s*.261,.097,-.038],[s*.306,.23,-.163],.049,'#0d7552','#17c677','#effd95')
    for (let i=0;i<3;i++) {
      const x=s*(.02+i*.036)
      d.oval(head,[x,-.127,.193-i*.009],[.017,.035-i*.003,.019],i===1?chalk:'#c5a873')
    }
  }
  d.stroke(head,[0,.09,.173],[-.045,.172,.139],[.022,.231,.076],.011,'#3d3729','#534739','#ac8450')
  return d.finish()
}

function banshee() {
  const root = body('banshee', true)
  const d = carving(root, .86)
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
  for (const s of [-1,1]) {
    for (let i=0; i<5; i++) {
      const y=.24-i*.034
      d.stroke(head,[s*.078,y,-.021],[s*(.169+i*.021),y+.034,.049-i*.034],
        [s*(.285+.05*i),y-.224+.031*i,-.041-i*.041], .056,'#446088',i%2?'#acd9e0':'#eef7fa','#72abcb')
      d.stroke(torso,[s*.04,-.092,.047],[s*(.049+i*.045),-.47,.133-i*.042],
        [s*(.114+i*.071),-.669+.039*i,.112-i*.031], .047, '#2a4472',i%2?'#4688bc':'#6aaac3','#a9ecf4')
    }
    d.stroke(head,[0,.196,.146],[s*.082,.22,.115],[s*.143,.314,.03],.019,'#32445b','#6494a8','#d8ffff')
    d.stroke(head,[s*.041,.131,.148],[s*.049,.101,.148],[s*.075,.041,.108],.009,ink,'#293c64','#8bd7dc')
    d.stroke(torso,[s*.159,.185,.092],[s*.078,.033,.122],[0,-.093,.096],.019,'#285279','#a3e4ee','#2b6879')
  }
  d.rock(head,[0,.211,.152],[.023,.041,.012],'#288196')
  d.ring(torso,[0,.095,.132],.042,.009,'#b3e1f4')
  d.rock(torso,[0,.095,.137],[.033,.05,.021],'#21517d')
  return d.finish()
}

function apparition(profile: 'ghost' | 'specter') {
  const root = body(profile, true)
  const d = carving(root, .86)
  const specter = profile === 'specter'
  const torso = joint(root, 'torso', [0, .82, 0])
  const cloak = material(specter ? '#345363' : '#7d93aa')
  const lining = material(specter ? '#537f8a' : '#afcbe0')
  const face = material(specter ? '#afdcd6' : '#d6e5ee')
  const darkness = material(specter ? '#152b38' : '#394c65')
  const eyes = luminous(specter ? '#83fae7' : '#d2f8ff')
  const vapor = mist(specter ? '#69bfbf' : '#b9d5ed', .68)
  const wisps=mist('#ffffff',.68)
  wisps.vertexColors=true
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
  const rim=specter?'#498989':'#c3dbe4', core=specter?'#16324a':'#5a6c94'
  const drift=specter?-1:1
  for (const s of [-1,1]) {
    for(let i=0;i<3;i++) {
      d.stroke(trail,[s*.096,.086,-i*.04],[s*(.125+i*.035)+drift*.05,-.164,.052-i*.052],
        [s*(.171+i*.024)+drift*.16,-.411-i*.038,-.135],.043,core,rim,'#91dfdf')
      const wisp=d.loft(tow, [
        [s*.067,.02,0,.026,.02,core],[drift*.092+s*(.061+i*.029),-.112,.063-i*.046,.041,.025,rim],
        [drift*.19+s*(.092+i*.022),-.245,.098-i*.068,.025,.018,rim],
        [drift*.304+s*(.057+i*.038),-.403+i*.054,.121-i*.089,.002,.001,'#ddffff'],
      ],7)
      wisp.material=wisps
    }
    if (specter) {
      d.stroke(head,[0,.327,.055],[s*.131,.216,.147],[s*.108,-.127,.147],.046,core,'#224459',rim)
      d.stroke(head,[s*.079,.091,.171],[s*.06,.047,.193],[s*.023,-.013,.185],.021,core,'#75a7a4',rim)
      for(let i=0;i<4;i++) {
        const y=.165-i*.061
        d.stroke(torso,[s*.17,y,.064],[s*.11,y-.032,.156],[0,y-.078,.14],.022,core,rim,'#9ee3d6')
      }
    } else {
      for(let i=0;i<4;i++) {
        d.stroke(head,[s*.036,.27,.04],[s*.13,.204-i*.052,.055],[s*(.146+i*.018),.125-i*.054,-.057],.049,core,rim,'#f3f5ef')
      }
      d.stroke(head,[0,.078,.152],[s*.053,.065,.152],[s*.116,.089,.111],.023,core,'#8796b7','#dee8fa')
      d.stroke(torso,[s*.235,.205,.048],[s*.161,.157,.157],[0,-.051,.174],.026,core,'#739bbb',rim)
      for(let i=0;i<3;i++) d.oval(torso,[s*.077,.067-i*.051,.166],[.012,.013,.008],rim)
    }
  }
  if(specter) {
    d.oval(head,[0,.036,.201],[.032,.04,.013],ink)
    for(let i=-1;i<=1;i++) d.limb(head,[i*.015,.063,.21],[i*.014,.041,.219],.007,.003,rim)
  } else {
    d.stroke(head,[0,.08,.105],[0,.033,.132],[0,-.08,.105],.058,core,'#7c93ad',rim)
    d.rock(torso,[0,.141,.174],[.053,.068,.018],'#536785')
    d.oval(torso,[0,.146,.191],[.021,.031,.011],'#a0f2f7')
  }
  return d.finish()
}

function ghoul(profile: 'ghoul' | 'ghast') {
  const root = body(profile)
  const d = carving(root, .86)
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
    d.stroke(forearm,[0,.004,.046],[side*.044,-.102,.139],[side*.075,-.231,.221],.028,'#352438',ghast?'#dbafc1':'#c6c38d','#695751')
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
  // У вурдалака костяной веер и открытая грудная клетка, у упыря клочья болотной шерсти.
  for (const s of [-1,1]) {
    d.stroke(head,[s*.004,.114,.181],[s*.066,.137,.174],[s*.138,.168,.069],.025,ink,ghast?'#765273':'#647742',chalk)
    d.stroke(head,[s*.118,.082,.084],[s*.092,.038,.171],[s*.063,.017,.192],.019,ink,ghast?'#cd9094':'#d6ce92',chalk)
    for (let i=0;i<4;i++) {
      const y=.244-i*.05
      d.stroke(torso,[s*.189,y,.185],[s*.124,y-.03,.307-i*.007],[s*.017,y-.063,.35-i*.009],
        .024,ghast?'#594760':'#58613b',ghast?'#bc8c93':'#758449',ghast?chalk:'#c6be7c')
      d.stroke(head,[s*.059,.154-i*.034,.017],[s*(.109+i*.021),.192-i*.042,-.015],
        [s*(.14+i*.039),ghast?.292-i*.065:.1-i*.064,-.107],.036,ink,ghast?'#844565':'#404330',ghast?'#eead9d':'#7d7a47')
    }
    for (let i=0;i<2;i++) {
      d.limb(head,[s*(.013+i*.025),.029,.208],[s*(.011+i*.025),.006,.225],.012,.003,'#bb835a',chalk)
    }
  }
  d.stroke(jaw,[0,-.015,.145],[.012,-.038,.218],[ghast?.073:-.032,ghast?-.192:-.088,.236],.029,'#61233b','#bc4960','#e18a7b',.37)
  return d.finish()
}

function minotaurSkeleton() {
  const root = body('minotaur-skeleton')
  const d = carving(root, .86)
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
  for(const s of [-1,1]) {
    for(let i=0;i<3;i++) {
      d.limb(head,[s*(.231+i*.039),.143+i*.006,.006-i*.007],[s*(.253+i*.038),.147+i*.006,.001-i*.007],.086-i*.005,.083-i*.005,
        i===1?patina:'#77533e',i===1?'#67c2aa':gilt)
      d.stroke(head,[s*.019,.188-i*.032,.169],[s*.087,.171-i*.024,.184],[s*.168,.195-i*.033,.107],.015,'#956033',i===0?brass:'#987459',chalk)
      d.stroke(torso,[s*.149,-.372,.144],[s*(.054+i*.043),-.455,.17],[s*(.029+i*.045),-.634+i*.039,.139],.023,ink,i===1?patina:'#9a4438',gilt)
    }
    d.limb(head,[s*.049,-.08,.389],[s*.041,-.137,.387],.021,.014,'#ad805b',chalk)
  }
  d.ring(head,[0,-.074,.426],.054,.012,brass)
  d.rock(head,[0,.191,.179],[.04,.061,.027],patina)
  d.ring(torso,[0,-.389,.166],.071,.015,brass)
  d.rock(torso,[0,-.389,.177],[.049,.057,.024],patina)
  return d.finish()
}

function zombie() {
  const root = body('zombie')
  const d = carving(root, .86)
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
    for(let i=-1;i<=1;i++) {
      const [x,y,z]=wrist
      d.limb(forearm,[x+i*.026,y-.063,z+.021],[x+i*.037,y-.141+Math.abs(i)*.024,z+.062],.017,.012,'#657059','#b2ac7a')
      d.stroke(upper,[side*.02,.026,i*.034],[side*.078,-.01,i*.054],[side*.116,-.094,i*.073],.03,'#603224','#9d6441','#d0a578')
    }
    const shin = leg(root, side, [side * .106, .523, -.005])
    const knee: Point = [side * .021, -.241, side > 0 ? -.043 : .082]
    const ankle: Point = [side * .047, -.445, side > 0 ? -.123 : .093]
    taper(shin, trousers, 'zombie-trouser', [0, .045, 0], knee, .088, .064)
    taper(shin, side > 0 ? skin : trousers, 'zombie-shin', knee, ankle, .063, .041)
    block(shin, side > 0 ? skin : dark, 'zombie-foot', [.116, .082, side > 0 ? .179 : .219], [ankle[0], -.478, ankle[2] + .047], [0, side * .19, 0])
  }
  d.oval(head,[.056,.144,.139],[.011,.011,.006],'#88a986')
  d.stroke(head,[.006,.159,.119],[.007,.115,.143],[-.015,.098,.142],.021,'#6b8058','#a7ab6d','#754437')
  d.stroke(head,[-.011,.271,.054],[-.041,.223,.118],[-.084,.178,.105],.016,'#462d2a','#86372b','#c8805b')
  for(let i=0;i<5;i++) {
    d.stroke(head,[-.022,.239,.062],[-.09+i*.034,.266,.073],[-.176+i*.051,.148+i*.03,.039],.036,
      '#1c2123','#372a27','#7c5235')
    d.stroke(torso,[-.106+i*.054,-.082,.096],[-.126+i*.061,-.133,.118],[i*.075-.151,-.221-i%2*.061,.083],
      .033,'#573825',i%2?'#734634':'#9d573b','#ceb079')
  }
  for(const s of [-1,1]) {
    d.stroke(torso,[s*.147,.226,.083],[s*.086,.142,.159],[.026,.041,.162],.03,'#553b25','#d6bd85','#83432b')
    d.limb(jaw,[s*.04,.005,.12],[s*.049,-.017,.132],.012,.009,'#a89063',chalk)
  }
  return d.finish()
}

function mummy() {
  const root = body('mummy')
  const d = carving(root, .86)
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
    for(let i=-1;i<=1;i++) {
      const [x,y,z]=wrist
      d.limb(forearm,[x+i*.026,y-.013,z+.057],[x+i*.033,y-.047,z+.125-Math.abs(i)*.022],.015,.009,'#89643a',chalk)
    }
    d.limb(upper,[side*.016,-.016,.031],[side*.037,-.058,.039],.082,.071,brass,gilt)
    const shank = leg(root, side, [side * .109, .598, -.014])
    taper(shank, linen, 'mummy-shank', [0, .026, 0], [side * .032, -.523, .018], .087, .046)
    for (let i = 0; i < 4; i++) {
      const y = -.039 - i * .123
      taper(shank, wrap, 'mummy-leg-wrap', [side * .008 * i, y - .054, .018], [side * .008 * i, y, .014], .086 - i * .009, .09 - i * .009)
    }
    block(shank, wrap, 'mummy-wrapped-foot', [.114, .094, .185], [side * .035, -.547, .07], [0, side * .14, 0])
  }
  for(const s of [-1,1]) {
    for(let i=0;i<4;i++) {
      const y=.277-i*.03
      d.stroke(torso,[s*(.181-i*.024),.282,.103],[s*(.097-i*.011),y-.029,.159],[0,y-.075,.178],.02,
        '#654032',i%2?patina:brass,i%2?'#72c6aa':gilt)
      d.stroke(head,[s*.079,.217-i*.044,.045],[s*.133,.193-i*.045,.046],[s*.127,.102-i*.042,.105],
        .037,'#704f32',i%2?chalk:'#ac8958','#8e7042')
    }
    d.stroke(torso,[s*.14,.005,.019],[s*.179,-.103,-.041],[s*.234,-.263,-.174],.035,'#724328','#ba9e6d',chalk)
  }
  d.oval(head,[0,.246,.019],[.123,.067,.11],'#c7ab7b')
  d.stroke(head,[0,.234,.123],[0,.297,.155],[0,.361,.107],.034,brass,gilt,patina)
  d.rock(head,[0,.254,.146],[.019,.032,.011],patina)
  d.ring(torso,[0,.143,.174],.045,.011,brass)
  d.rock(torso,[0,.143,.184],[.034,.049,.022],'#1b666b')
  return d.finish()
}

function wight() {
  const root = body('wight')
  const d = carving(root, .86)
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
    for(let i=0;i<3;i++) {
      d.stroke(upper,[0,.056-i*.043,.033],[side*.1,.035-i*.05,.072],[side*.177,.117-i*.084,.019],.043,
        ink,'#53717d',i===0?gilt:'#a4cabb')
    }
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
  for(const s of [-1,1]) {
    d.stroke(head,[s*.079,.176,.108],[s*.117,.227,.072],[s*.176,.318,-.052],.041,ink,'#486f70','#c6d6c6')
    d.stroke(head,[s*.115,.148,.11],[s*.097,.073,.131],[s*.045,-.048,.144],.029,'#252434','#526d77','#b6c5a5')
    d.stroke(torso,[s*.217,.262,.064],[s*.114,.182,.147],[0,.127,.17],.029,ink,'#567483','#bad3ca')
    for(let i=0;i<3;i++) {
      d.stroke(torso,[s*.036,-.018,.113],[s*(.031+i*.055),-.114,.149-i*.018],[s*(.044+i*.07),-.247+i*.022,.132-i*.019],
        .039,ink,i%2?'#435763':'#255658','#b78249')
    }
    d.oval(torso,[s*.149,.218,.14],[.028,.028,.017],brass)
  }
  d.oval(head,[0,.052,.158],[.064,.026,.015],ink)
  for(let i=-2;i<=2;i++) d.limb(head,[i*.019,.071,.171],[i*.019,.046,.169],.009,.005,'#a8b8b2',chalk)
  d.rock(torso,[0,.115,.17],[.051,.095,.023],'#1c3e4d')
  d.rock(torso,[0,.116,.193],[.024,.055,.009],'#92dfcc')
  return d.finish()
}

function vampireSpawn() {
  const root = body('vampire-spawn')
  const d = carving(root, .86)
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
    d.limb(forearm,[side*.049,-.061,.12],[side*.069,-.084,.166],.055,.065,'#752445','#d57c78')
    for(let i=-1;i<=1;i++) d.stroke(forearm,[side*.053+i*.03,-.05,.132],[side*.079+i*.031,-.052,.176],
      [side*.107+i*.044,-.073,.218],.019,'#7c6373','#caa49e',chalk)
    facet(forearm, skin, 'vampire-hand', [.061, .05, .061], [side * .092, -.098, .237], [.12, 0, -.2])
    for (const finger of [-1, 0, 1]) {
      taper(forearm, skin, 'vampire-talon', [side * .092 + finger * .036, -.097, .269], [side * .11 + finger * .053, -.147, .352 - Math.abs(finger) * .021], .018, .002)
    }
    const calf = leg(root, side, [side * .094, .581, .002])
    taper(calf, jacket, 'vampire-leg', [0, .028, 0], [side * .061, -.35, -.019], .074, .049)
    taper(calf, shadow, 'vampire-tall-boot', [side * .059, -.322, -.019], [side * .064, -.529, .008], .057, .042)
    block(calf, shadow, 'vampire-boot-foot', [.103, .084, .18], [side * .064, -.538, .064], [0, side * .2, 0])
  }
  d.oval(head,[0,.167,-.018],[.145,.147,.117],'#211a2d')
  d.stroke(head,[0,.124,.133],[0,.095,.149],[0,.082,.151],.013,'#c28b83','#f2d5bf','#995959')
  for(const s of [-1,1]) {
    for(let i=0;i<3;i++) {
      d.stroke(head,[s*.032,.25,.102],[s*(.089+i*.016),.285-i*.041,.053],[s*.178,.25-i*.066,-.153],
        .047,ink,i===1?'#492536':'#332437','#855171')
      d.stroke(torso,[s*.017,.298-i*.048,.142],[s*.041,.254-i*.041,.174],[0,.202-i*.042,.168],.03,
        '#603749',i%2?'#ce947a':'#e7c7a6','#a4595d')
      d.oval(torso,[s*.055,.08-i*.046,.116],[.011,.011,.009],brass)
    }
    d.stroke(head,[s*.019,.148,.134],[s*.061,.164,.136],[s*.103,.176,.104],.011,ink,'#402138',ink)
    d.stroke(torso,[s*.192,.295,.042],[s*.113,.215,.146],[0,.032,.132],.048,'#581d34','#9b264c','#d56865')
    d.stroke(torso,[s*.12,.028,-.076],[s*.206,-.141,-.124],[s*.288,-.409,-.229],.066,ink,'#5d2445','#bd3d54')
  }
  d.ring(torso,[0,.274,.175],.03,.007,brass)
  d.rock(torso,[0,.274,.183],[.023,.033,.015],'#ac163a')
  return d.finish()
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
