import * as THREE from 'three'
import { sculptEye, type EyeShape } from './astohan-orbits'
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

function pupils(parent: THREE.Group, kind: EyeShape, glow: THREE.MeshStandardMaterial,
  spread: number, y: number, z: number, size: number) {
  for (const side of [-1, 1]) {
    sculptEye(parent,[side*spread,y,z],size,kind,'#'+glow.color.getHexString())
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
  const flame = luminous('#139943', .54)
  const flameSkin = new THREE.MeshStandardMaterial({ roughness:.86,vertexColors:true,emissive:flame.emissive,emissiveIntensity:flame.emissiveIntensity })
  const heart = luminous('#ceff68', 1)
  d.loft(head,[[0,-.116,0,.114,.105,'#987850'],[0,-.054,-.032,.18,.146,'#bea477'],
    [0,.056,-.009,.206,.178,'#ecd7ad'],[0,.163,-.019,.194,.168,'#dfcf9e'],
    [0,.227,-.035,.134,.139,'#e1d1af'],[0,.263,-.049,.057,.058,chalk]],18,0,[1,0,0],[0,1,0]).name='flameskull-cranium'
  d.loft(head,[[0,-.141,.135,.086,.055,'#a78254'],[0,-.093,.131,.105,.071,'#caa877'],
    [0,-.042,.115,.076,.087,'#debf88'],[0,.019,.084,.144,.082,'#c8af88']],14)
  d.oval(head,[0,-.155,.125],[.091,.056,.067],'#32252a')
  pupils(head, 'hollow', heart, .091, .037, .142, .063)
  const jaw = joint(head, 'jaw', [0, -.107, .031])
  d.loft(jaw,[[0,-.102,.088,.061,.061,'#ac885b'],[0,-.084,.092,.094,.069,'#b89563'],
    [0,-.072,.107,.099,.063,'#e4cc94'],[0,-.058,.114,.08,.046,'#775537']],12)
  for(const s of [-1,1]){
    d.oval(head,[s*.016,-.039,.198],[.017,.036,.011],'#231a23').rotation.z=s*.34
    d.loft(head,[[s*.122,.043,.088,.055,.047,'#a68a64'],[s*.17,-.017,.118,.043,.039,chalk],
      [s*.144,-.061,.12,.034,.034,'#dabb8b'],[s*.09,-.103,.137,.018,.02,'#8e653e']],10)
    d.loft(jaw,[[s*.148,.071,.008,.019,.023,'#b39767'],[s*.137,-.006,.047,.03,.029,'#dcc79a'],
      [s*.119,-.062,.081,.027,.037,'#b7986d'],[s*.047,-.081,.115,.025,.048,chalk]],10)
    for(let i=0;i<4;i++){
      const x=s*(.013+.023*i),z=.188-.0028*i*i
      d.loft(head,[[x,-.115,z-.012,.014,.017,'#9b7954'],[x,-.139,z,.013,.014,chalk],
        [x,-.163+.005*Math.cos(i+s),z-.003,.009,.009,'#d9b786']],8)
      d.loft(jaw,[[x,-.08,z-.039,.012,.014,'#ae8249'],[x,-.059,z-.034,.011,.012,'#d2ac70'],
        [x,-.044,z-.032,.008,.007,chalk]],7)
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
    for(let i=0;i<5;i++){
      const x=s*(.069+.037*i), y=.193-.026*i
      const lick=d.loft(head,[[x,y-.089,-.146,.053,.051,'#bcff72'],[x+s*.021,y+.042,-.13,.061,.036,'#82ea4d'],
        [x+s*.089,y+.142,-.155,.026,.021,'#39bb50'],[x+s*(.097+.041*Math.cos(i)),y+.223+.069*Math.sin(i*3),-.208,.002,.003,'#068355']],8)
      lick.material=flameSkin
      head.getObjectByName(s<0?'rig-flame-0':'rig-flame-2')!.attach(lick)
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
  pupils(head, 'drowned', light, .056, .148, .139, .032)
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
  const wisps=mist('#ffffff',.68)
  wisps.vertexColors=true
  const dark=specter?'#152b38':'#4a607d', cloth=specter?'#345363':'#7d93aa'
  const pale=specter?'#70a7ac':'#c3d5df'
  d.loft(torso,[[0,-.208,0,.118,.087,dark],[0,-.117,0,.153,.117,cloth],
    [0,.002,0,.211,.144,cloth],[0,.107,0,.258,.137,pale],[0,.161,0,.253,.131,cloth],
    [0,.204,0,.157,.09,dark],[0,.226,0,.091,.088,cloth]],15,.052).name='spectral-chest'
  const trail = joint(torso, 'tail', [0, -.15, -.024])
  const bend=specter?-.18:.14
  d.loft(trail,[[0,.087,0,.157,.115,cloth],[0,-.03,.004,.161,.131,cloth],
    [bend*.39,-.141,-.051,.174,.123,dark],[bend,-.279,-.095,.126,.104,cloth]],14).name='spectral-waist'
  const tow=joint(trail,'tail-tip',[bend,-.272,-.10])
  const plume=d.loft(tow,[[0,.052,0,.129,.117,cloth],[bend*.49,-.091,.032,.141,.118,pale],
    [bend*1.12,-.221,.054,.091,.088,cloth],[bend*1.59,-.355,.121,.046,.039,pale],
    [bend*1.68,-.391,.197,.002,.001,'#caefef']],13)
  plume.name='ghost-tail'
  plume.material=wisps
  const head = joint(torso, 'head', [0, .243, specter ? .09 : 0])
  if (specter) {
    facet(head, cloak, 'specter-cowl', [.197, .252, .17], [0, .135, -.018], [-.23, 0, 0])
    facet(head, darkness, 'specter-cowl-interior', [.14, .177, .053], [0, .104, .125])
    facet(head, face, 'ghost-face', [.096, .133, .059], [0, .084, .148])
  } else {
    d.loft(head,[[0,-.016,.063,.059,.074,'#7792ae'],[0,.036,.052,.098,.094,'#bad0de'],
      [0,.098,.03,.126,.123,'#c6daea'],[0,.156,.019,.137,.124,'#bbd2e4'],
      [0,.232,.003,.121,.118,'#acbfd2'],[0,.271,.008,.066,.071,cloth]],14).name='ghost-face'
    d.loft(head,[[0,.131,.132,.013,.014,cloth],[0,.088,.143,.019,.021,pale],
      [0,.063,.163,.024,.021,'#d4e5e9'],[0,.053,.154,.019,.014,cloth]],8)
    facet(head, lining, 'ghost-hair', [.161, .12, .136], [0, .185, -.016])
    plate(torso, lining, 'ghost-lapels', [[-.23, .14], [-.11, .177], [0, .035], [.122, .177], [.23, .142], [.105, .027], [0, -.108], [-.107, .027]], .02, [0, .054, .14])
  }
  pupils(head, specter ? 'wraith' : 'drowned', eyes, specter ? .047 : .055, .127, specter ? .195 : .135, .029)
  for (const side of [-1, 1]) {
    const { upper, forearm } = arm(torso, side, [side * .223, .143, 0], [side * (specter ? .21 : .145), specter ? -.145 : -.19, specter ? .14 : .029])
    const elbow: Point = [forearm.position.x, forearm.position.y, forearm.position.z]
    const palm: Point = [side * (specter ? .17 : .09), specter ? -.13 : -.07, specter ? .19 : .2]
    const [ex,ey,ez]=elbow,[px,py,pz]=palm
    d.loft(upper,[[0,.029,0,.056,.07,dark],[side*.025,.006,.003,.115,.123,cloth],
      [ex*.55,ey*.43,ez*.55,.099,.091,pale],[ex,ey,ez,.073,.077,cloth]],12,.058,[0,0,1])
    d.loft(forearm,[[0,.034,-.012,.063,.064,dark],[px*.25,py*.38,pz*.26,.089,.092,cloth],
      [px*.76,py*.81,pz*.69,.103,.097,cloth],[px,py,pz-.024,.114,.112,pale],
      [px,py,pz,.106,.109,dark]],14,.075)
    d.oval(forearm,[px,py+.007,pz+.045],[.051,.03,.072],pale)
    for(let i=-1;i<=1;i++) {
      const x=px+i*.045
      d.stroke(forearm,[px*.51,py*.5,pz*.31],[x,py-.081,pz*.77],
        [x+side*.044,py-.265-i*.039,pz-.021],.043,dark,cloth,pale)
      if(!specter) d.loft(forearm,[[px+i*.023,py,pz+.072,.014,.017,pale],
        [px+i*.034,py+.01,pz+.114,.013,.012,'#dfecf0'],
        [x,py-.011,pz+.146,.009,.01,pale],[x,py-.045,pz+.159,.003,.002,cloth]],7)
    }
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
      d.stroke(head,[0,.048,.161],[s*.048,.033,.154],[s*.096,.021,.118],.019,core,'#7289a3','#dee8fa')
      d.stroke(head,[s*.013,.164,.136],[s*.051,.159,.131],[s*.103,.151,.093],.011,core,cloth,pale)
      for(let j=0;j<4;j++) {
        const x=s*(.03+j*.025)
        d.stroke(head,[x,.258,.032],[x*1.32,.224-j*.016,.113-j*.013],
          [s*(.13+j*.032),.123-j*.041,-.133-j*.016],.036,cloth,pale,'#f3fcff')
        d.stroke(torso,[s*(.151+j*.019),.168,.041],[s*(.169+j*.021),.059,.097],
          [s*(.136+j*.038),-.354-j*.025,-.185],.042,dark,cloth,pale)
      }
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
  const d = carving(root, .86, .38)
  const ghast = profile === 'ghast'
  const hide = ghast?'#917987':'#89936a', back = ghast?'#4c4054':'#3e4c40'
  const tendon = ghast?'#b49790':'#b2ad79', ridge = ghast?'#c3aea3':'#cfbd89'
  const mouth = '#311e2c', gum = '#7b3745', nail = '#5c4045'
  const torso = joint(root,'torso',[0,.543,-.071])
  // Позвоночник наклонён вперёд. Тонкая талия переходит в выпирающую спину и затылок.
  d.loft(torso,[[0,-.139,-.008,.113,.088,back],[0,-.06,-.013,.187,.142,hide],
    [0,.025,-.026,.129,.114,back],[0,.109,.016,.147,.122,hide],[0,.211,.052,.223,.181,hide],
    [0,.302,.056,.262,.224,back],[0,.38,.032,.221,.199,hide],[0,.448,.027,.123,.123,back],
    [0,.467,.074,.054,.072,hide]],16,.057,[1,0,0],[0,1,0]).name='ghoul-torso'
  d.loft(torso,[[0,.326,.003,.198,.155,back],[0,.394,.156,.176,.126,hide],
    [0,.355,.267,.119,.124,back],[0,.337,.33,.111,.094,hide]],14)
  d.loft(torso,[[0,-.082,-.011,.2,.14,'#291c29'],[0,-.065,-.011,.202,.152,'#674139'],
    [0,-.031,-.017,.181,.14,'#79523e'],[0,-.016,-.024,.161,.136,'#392731']],16)
  for(let i=-3;i<=3;i++) {
    const x=i*.051,z=.126-i*i*.006
    d.loft(torso,[[x,-.058,z,.039,.023,'#4e3034'],[x*1.03,-.116,z+.016,.041,.018,i%2?'#663a3a':'#472a30'],
      [x*1.19,-.179+.024*Math.sin(3.1*i+.7),z+.023,.031,.011,'#392634'],
      [x*1.32-.02,-.25+.039*Math.cos(i*2.7),z+.032,.002,.003,'#755449']],7)
  }
  if(ghast) for(let i=0;i<6;i++) {
    const z=-.039-i*.025, y=.429-i*.047, r=.041-.003*i
    d.loft(torso,[[0,y,z,r,r,back],[0,y+.021,z-.062,r*1.12,r*.84,hide],
      [.009,y+.104-i*.007,z-.102,r*.58,r*.61,tendon],[.017,y+.156-i*.019,z-.194,.002,.002,ridge]],8).name='ghast-spine'
  }
  if (!ghast) {
    // Упырь ниже, сутулится, ещё носит обрывки рубахи на одном плече.
    torso.rotation.x=.16
    d.loft(torso,[[0,-.116,0,.202,.16,'#3b302b'],[0,-.063,0,.222,.166,'#664328'],
      [0,-.036,0,.216,.164,'#936738'],[0,-.012,0,.192,.153,'#423028']],14)
    d.ring(torso,[-.061,-.049,.156],.03,.007,brass)
    for(let i=0;i<5;i++){
      const x=-.179+.052*i
      d.loft(torso,[[x,-.078,.119,.047,.021,'#6f4831'],[x-.013,-.156,.158,.046,.026,'#534336'],
        [x-.038,-.236,.161,.032,.019,'#49362e'],[x-.057,-.267+.056*Math.sin(i*2),.162,.004,.004,'#7f5732']],7)
      d.loft(torso,[[x*.64,.312,.156,.054,.041,'#534236'],[x-.063,.335,.203,.059,.052,'#805136'],
        [x-.032,.233,.251,.051,.035,'#864e36'],[x+.045,.119,.196,.041,.03,'#71412d'],
        [x+.114,.037-.047*Math.cos(i*3),.153,.004,.013,'#442e29']],8)
    }
  }
  const head=joint(torso,'head',[0,ghast?.331:.289,ghast?.277:.303])
  head.rotation.set(ghast?.11:-.178,.043,ghast?-.074:.12)
  d.loft(head,[[0,.007,.127,.091,.069,back],[0,.051,.098,.111,.102,hide],
    [0,.099,.048,.144,.139,hide],[0,.158,.018,.142,.149,hide],
    [0,.199,-.007,.116,.13,tendon],[0,.224,-.042,.059,.071,back]],16,.045,[1,0,0],[0,1,0]).name='ghoul-skull'
  d.loft(head,[[0,.11,.153,.015,.022,back],[0,.069,.175,.026,.031,tendon],
    [0,.041,.201,.039,.025,hide],[0,.033,.212,.025,.02,back]],9)
  d.oval(head,[0,.004,.198],[.089,.031,.041],gum)
  d.oval(head,[0,-.023,.132],[.092,.078,.073],mouth)
  const jaw=joint(head,'jaw',[0,.011,.078])
  d.loft(jaw,[[0,-.033,.012,.097,.054,back],[0,-.071,.066,.099,.044,hide],
    [0,-.083,.116,.073,.035,tendon],[0,-.079,.152,.051,.027,hide]],12)
  d.oval(jaw,[0,-.055,.091],[.083,.029,.072],gum)
  // Корень языка остаётся за зубами, кончик изгибается вместе с нижней челюстью.
  d.loft(jaw,[[0,-.03,.049,.043,.039,mouth],[.006,-.04,.123,.039,.017,'#9b3949'],
    [.019,-.05,.184,.033,.016,'#b85363'],[.043,-.092,.213,.023,.013,'#af405c'],
    [ghast?.067:.048,ghast?-.161:-.108,.201,.016,.009,'#923154'],
    [ghast?.043:.066,ghast?-.194:-.125,.189,.003,.002,'#d78986']],10,.14)
  for(const s of [-1,1]) {
    const high=s<0?.009:0
    d.loft(head,[[s*.102,.079,.03,.044,.036,hide],[s*.153,.102,.017,.041,.024,back],
      [s*.191,.133,-.044,.025,.016,hide],[s*(ghast?.256:.211),.193+high,-.128,.002,.002,ridge]],9,.17,[0,1,0])
    d.stroke(head,[s*.125,.091,.05],[s*.158,.113,.029],[s*.213,.167,-.079],.018,mouth,gum,back)
    d.stroke(head,[s*.009,.122,.173],[s*.067,.139+high,.165],[s*.146,.159,.059],.026,back,tendon,hide)
    d.stroke(head,[s*.136,.095,.073],[s*.111,.069,.155],[s*.062,.031,.197],.021,back,ridge,hide)
    d.stroke(head,[s*.121,.07,.111],[s*.089,.026,.155],[s*.08,-.034,.169],.013,back,tendon,gum)
    d.oval(head,[s*.014,.049,.223],[.009,.019,.009],mouth).rotation.z=s*.29
    sculptEye(head,[s*.059,.104+high,.154],ghast?.043:.041,ghast?'hungry':'hollow',ghast?'#ffcd76':'#e0e79c')
    for(let i=0;i<5;i++){
      const x=s*(.01+.018*i),z=.237-.0022*i*i,h=i===3?.069:.021+.01*Math.abs(Math.sin(i*4+s))
      d.loft(head,[[x,.014,z-.006,.012,.012,gum],[x,.001,z,.01,.009,ridge],
        [x*.93,-h*.72,z+.003,.006,.005,chalk],[x*.87,-h,z-.005,.001,.001,chalk]],7)
      if(i>0) d.loft(jaw,[[x,-.067,z-.086,.013,.013,gum],[x,-.044,z-.078,.009,.009,ridge],
        [x*.96,i===4?.012:-.023,z-.071,.001,.001,chalk]],7)
    }
    for(let i=0;i<5;i++){
      const y=.283-i*.042, w=.222-.014*i, z=.267-.023*i
      d.loft(torso,[[s*w,y,.085,.017,.012,back],[s*w*.84,y-.016,z-.074,.025,.018,hide],
        [s*w*.54,y-.031,z-.013,.017,.015,tendon],[s*.025,y-.067,z+.003,.01,.009,i<3?ridge:hide]],8,0,[0,1,0])
      const end=ghast?.34-i*.014:.269-i*.039
      d.stroke(head,[s*.026,.19-i*.029,.01],[s*(.074+.014*i),.202-i*.024,-.081],
        [s*(.093+i*.028),end-i*.035,-.229],.031,back,ghast?hide:'#485445',ghast?ridge:'#29332c')
    }
    d.stroke(torso,[s*.195,.291,.083],[s*.123,.357,.203],[s*.058,.307,.271],.041,back,tendon,hide)
    d.loft(torso,[[s*.122,.148,.095,.044,.017,back],[s*.081,.08,.134,.043,.018,hide],
      [s*.046,.012,.095,.036,.023,tendon],[s*.044,-.035,.112,.027,.02,back]],9)
    d.stroke(torso,[s*.167,.128,.045],[s*.121,.055,.104],[s*.071,-.042,.122],.018,back,hide,tendon)
    const {upper,forearm}=arm(torso,s,[s*.214,.299,.058],[s*.139,-.262,-.013])
    d.loft(upper,[[0,.056,-.017,.065,.09,back],[s*.034,.007,-.021,.104,.116,hide],
      [s*.074,-.068,.022,.087,.089,tendon],[s*.113,-.151,.026,.072,.077,hide],
      [s*.137,-.235,-.011,.052,.057,back],[s*.142,-.283,-.017,.047,.061,hide]],12)
    d.stroke(upper,[s*.008,.032,.042],[s*.071,-.055,.103],[s*.126,-.23,.038],.038,back,tendon,back)
    if(!ghast) {
      forearm.scale.set(.84,.9,1.08)
      upper.rotation.z=-s*.142
      if(s<0) {
        d.loft(upper,[[0,.079,0,.079,.102,'#6b472b'],[-.036,.025,-.014,.125,.133,'#a37447'],
          [-.077,-.071,.024,.112,.116,'#754128'],[-.1,-.114,.024,.101,.105,'#4e3027']],12)
        for(let i=-1;i<=1;i++) d.stroke(upper,[-.093+i*.053,-.076,.103],
          [-.109+i*.056,-.127,.106],[-.12+i*.07,-.195+.04*i,.091],.042,'#744227','#8c5534','#4a2d24')
      }
    }
    if(ghast) for(let i=0;i<3;i++){
      d.stroke(upper,[s*.027,.013,-.012],[s*(.079+i*.016),.056-i*.035,-.043],
        [s*(.139+i*.061),.195-i*.071,-.163],.044,back,tendon,ridge)
    }
    d.loft(forearm,[[0,.014,-.023,.043,.055,back],[s*.032,-.064,.037,.076,.087,hide],
      [s*.025,-.167,.126,.056,.052,tendon],[s*.014,-.245,.213,.039,.041,back],
      [s*.011,-.279,.239,.066,.043,hide],[0,-.313,.271,.075,.038,tendon]],11,.07)
    for(let i=-1;i<=2;i++){
      const offset=(i-.5)*.032,x=offset*1.48,y=-.381+.015*Math.abs(i-.5)
      d.stroke(forearm,[s*.026,-.068,.103],[s*.021+offset*.55,-.202,.202],[offset,-.308,.291],.01,back,hide,tendon)
      d.loft(forearm,[[offset,-.294,.273,.022,.023,hide],[x,-.332,.323,.021,.022,tendon],
        [x*1.17,y,.349,.017,.018,hide],[x*1.18,y-.025,.341,.015,.019,nail]],8)
      d.loft(forearm,[[x*1.17,y-.011,.348,.016,.017,nail],[x*1.19,y-.049,.344,.014,.013,ridge],
        [x,y-.087,.302,.001,.001,chalk]],7).name=i===0?'ghoul-claw-'+s:'ghoul-finger'
    }
    d.loft(forearm,[[-s*.041,-.27,.253,.03,.024,hide],[-s*.085,-.306,.245,.023,.02,tendon],
      [-s*.113,-.35,.258,.015,.018,nail],[-s*.103,-.384,.289,.001,.001,ridge]],8)
    const rear=leg(root,s,[s*.099,.497,-.08])
    d.loft(rear,[[0,.056,0,.086,.084,back],[s*.04,-.048,.052,.107,.116,hide],
      [s*.103,-.137,.12,.082,.086,tendon],[s*.131,-.19,.144,.067,.067,hide],
      [s*.114,-.244,.086,.063,.071,back],[s*.093,-.325,-.016,.052,.063,hide],
      [s*.111,-.389,-.057,.04,.054,back],[s*.124,-.446,.021,.054,.065,hide]],12,0,[1,0,0],[0,-1,0])
    d.stroke(rear,[s*.057,-.034,.119],[s*.124,-.151,.201],[s*.128,-.205,.161],.035,back,hide,ridge)
    d.stroke(rear,[s*.14,-.207,.147],[s*.125,-.256,.112],[s*.11,-.393,.014],.014,back,tendon,hide)
    d.oval(rear,[s*.126,-.443,.066],[.078,.047,.104],hide)
    for(let i=-1;i<=1;i++){
      const x=s*.127+i*.046
      d.loft(rear,[[x,-.438,.096,.029,.027,hide],[x+i*.011,-.445,.164,.031,.028,tendon],
        [x+i*.014,-.461,.197,.021,.019,nail],[x+i*.021,-.492,.217,.002,.002,ridge]],8)
    }
  }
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
  pupils(head, 'hollow', glow, .133, .063, .18, .058)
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
  pupils(head, 'wraith', light, .053, .149, .137, .035)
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
  // Швы и окантовки доспехов запечены в общую сетку.
  const edge = material('#8eaaa4')
  const shadow = material('#272e37')
  const belt = material('#765144')
  const light = luminous('#b4dcdb')
  const torso = joint(root, 'torso', [0, .67, 0])
  const blue='#405865', steel='#809995', trim='#b08c54', black='#242333'
  d.loft(torso,[[0,-.116,0,.175,.113,black],[0,-.04,0,.161,.111,blue],
    [0,.064,0,.185,.126,'#3b454e'],[0,.163,0,.229,.147,steel],[0,.24,-.005,.228,.146,blue],
    [0,.288,0,.174,.098,black],[0,.304,0,.135,.093,steel]],16,.1).name='wight-cuirass'
  for(let i=0;i<3;i++){
    const y=.016+i*.039, w=.174+i*.013
    d.loft(torso,[[0,y-.037,0,w,.121+i*.007,black],[0,y-.026,0,w+.006,.131+i*.006,steel],
      [0,y+.016,0,w+.008,.131+i*.007,blue]],16,.035)
  }
  d.loft(torso,[[0,-.105,0,.188,.129,black],[0,-.091,0,.194,.134,trim],
    [0,-.078,0,.193,.136,'#6f4334'],[0,-.048,0,.179,.124,'#4e3332'],[0,-.042,0,.176,.124,trim]],16)
  d.ring(torso,[0,-.072,.141],.032,.009,brass)
  for(let i=-4;i<=4;i++) {
    const x=i*.061, end=-.426+.067*Math.sin(i*3.47)+i*.019
    d.loft(torso,[[x*.67,.268,-.071,.074,.063,black],[x,.181,-.144,.063,.056,i%2?blue:'#293b52'],
      [x*1.1,-.059,-.181,.065,.037,'#2b4052'],[x*1.27,end+.071,-.246,.046,.026,i%2?blue:'#1d2b45'],
      [x*1.35+.021,end,-.251,.006,.007,'#6e8187']],9,.14).name='wight-cloak'
  }
  const head = joint(torso, 'head', [0, .304, .01])
  head.rotation.x=.064
  d.loft(head,[[0,.016,.028,.112,.116,blue],[0,.111,.008,.148,.144,black],
    [0,.166,.007,.148,.158,blue],[0,.229,-.008,.124,.138,blue],
    [0,.284,-.014,.078,.099,steel],[0,.307,-.021,.019,.035,blue]],16,.09).name='wight-helmet'
  d.loft(head,[[0,-.024,.119,.047,.045,'#5d615b'],[0,.003,.117,.074,.052,'#9b9d8b'],
    [0,.051,.096,.092,.081,'#939588'],[0,.098,.089,.111,.08,'#b3b0a1'],
    [0,.168,.046,.085,.081,'#646d69']],14).name='wight-dead-face'
  d.loft(head,[[0,.142,.006,.151,.163,black],[0,.155,.01,.159,.171,trim],
    [0,.173,.006,.157,.172,blue],[0,.187,.003,.147,.162,steel]],18,.092)
  d.loft(head,[[0,.122,.167,.022,.021,trim],[0,.197,.16,.031,.023,steel],
    [0,.267,.117,.026,.031,blue],[0,.324,.015,.022,.021,trim],[0,.386,-.086,.002,.003,gilt]],9,.19)
  pupils(head,'wraith',light,.053,.106,.153,.031)
  for(const s of [-1,1]){
    d.stroke(head,[s*.004,.115,.169],[s*.066,.137,.16],[s*.118,.14,.12],.02,black,'#afa898',steel)
    d.stroke(head,[s*.092,.093,.132],[s*.081,.068,.16],[s*.053,.04,.16],.015,black,'#cdc2a3',steel)
    d.oval(head,[s*.009,.074,.177],[.008,.018,.006],black).rotation.z=s*.31
    d.loft(head,[[s*.113,.133,.074,.043,.052,black],[s*.122,.091,.076,.044,.067,blue],
      [s*.101,.023,.106,.031,.058,steel],[s*.069,-.061,.132,.007,.008,trim]],9,.22)
    d.stroke(head,[s*.089,.167,.113],[s*.082,.251,.079],[s*.059,.293,.014],.014,trim,trim,gilt)
    for(let i=0;i<4;i++)d.oval(head,[s*(.041+.029*i),.161,.177-i*i*.006],[.006,.006,.007],brass)
  }
  for (const side of [-1, 1]) {
    const { upper, forearm } = arm(torso, side, [side * .217, .249, -.023], [side * .088, -.189, .019])
    for(let i=0;i<3;i++) {
      const x=side*(.064-.013*i),y=.071-i*.049,w=.138-i*.011
      d.loft(upper,[[x,y-.048,0,w,.13-i*.009,black],[x,y-.039,0,w+.002,.136-i*.009,trim],
        [x,y-.026,0,w,.136-i*.009,steel],[x*.86,y+.024,0,w*.86,.111-i*.009,blue],
        [x*.59,y+.059,0,w*.49,.063,black]],12,.08)
      d.stroke(upper,[x*.48,y+.021,.073],[x*1.7,y+.016,.096],[side*(.23-.019*i),.161-.095*i,.018],
        .029,black,blue,i===0?gilt:steel)
    }
    taper(upper, shadow, 'wight-upper-arm', [0, 0, 0], [side * .088, -.189, .019], .065, .057)
    d.loft(forearm,[[0,0,0,.057,.063,black],[0,-.025,.041,.086,.093,trim],
      [0,-.045,.067,.088,.089,steel],[-side*.015,-.112,.141,.064,.067,blue],
      [-side*.021,-.127,.169,.065,.064,trim],[-side*.027,-.13,.185,.046,.047,black]],12,.091)
    for(let i=-1;i<=2;i++){
      const y=-.134+i*.023
      d.loft(forearm,[[side*.009,y,.161,.018,.021,black],[side*.012,y,.218,.019,.018,steel],
        [-side*.037,y,.243,.017,.016,blue],[-side*.055,y,.214,.011,.014,steel]],8,0,[0,1,0])
    }
    d.oval(forearm,[-side*.025,-.104,.198],[.055,.043,.041],black)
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
    const x=side*.044
    d.loft(shin,[[0,.029,0,.082,.084,black],[side*.016,-.126,.013,.087,.089,blue],
      [x,-.223,.012,.069,.081,black],[x,-.268,.012,.082,.078,trim],
      [x,-.281,.009,.087,.085,steel],[x,-.366,-.018,.072,.077,blue],
      [x,-.463,-.024,.053,.064,blue],[x,-.482,-.02,.054,.064,trim]],12,.13)
    d.rock(shin,[x,-.244,.079],[.066,.084,.043],steel)
    d.stroke(shin,[x,-.229,.128],[x,-.318,.089],[x,-.468,.051],.017,trim,steel,trim)
    d.loft(shin,[[x,-.397,-.024,.042,.054,black],[x,-.483,-.019,.063,.071,'#4c3738'],
      [x,-.527,.036,.078,.126,blue],[x,-.557,.051,.079,.137,black],
      [x,-.571,.051,.079,.137,'#422a2c']],12,0,[1,0,0],[0,-1,0])
    for(let i=0;i<3;i++){
      d.oval(shin,[x,-.511-i*.012,.065+i*.039],[.071-i*.009,.024,.038],i===0?trim:blue)
    }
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
  d.oval(head,[0,.028,.168],[.058,.019,.011],ink)
  for(let i=-3;i<=3;i++) d.limb(head,[i*.014,.041,.178-.001*i*i],[i*.014,.021-.004*Math.sin(i*2),.178-.001*i*i],.006,.005,'#a8a899',chalk)
  d.ring(torso,[0,.128,.17],.049,.009,brass)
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
  pupils(head, 'human', light, .051, .129, .125, .027)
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
