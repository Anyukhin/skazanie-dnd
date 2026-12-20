import * as THREE from 'three'
import { sculptEye, type EyeShape } from './astohan-orbits'
import { carving, brass, gilt, ink } from './astohan-carving'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { addAstohanJoint } from './astohan-figure-rig'
import { dressOutlaw, isOutlaw, type Outlaw } from './astohan-outlaws'

export type RaiderSlug = Outlaw | 'orc' | 'gnoll' | 'hobgoblin' | 'bugbear'
type Point = [number, number, number]

const iron = '#505961'
const steel = '#9baab1'
const leather = '#513529'
const ironwood = '#624333'
const ivory = '#e1cb9e'
const dark = '#252326'

function part(parent: THREE.Object3D, name: string, geometry: THREE.BufferGeometry, color: string, position: Point, rotation: Point = [0, 0, 0]) {
  const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color, roughness: .85, flatShading: true }))
  mesh.name = 'astohan-raider-' + name
  mesh.position.set(...position)
  mesh.rotation.set(...rotation)
  mesh.castShadow = true
  mesh.receiveShadow = true
  mesh.userData.board3dPickable = false
  parent.add(mesh)
  return mesh
}

function block(parent: THREE.Object3D, name: string, color: string, position: Point, size: Point, rotation?: Point) {
  return part(parent, name, new THREE.BoxGeometry(...size), color, position, rotation)
}

function oval(parent: THREE.Object3D, name: string, color: string, position: Point, radii: Point, rotation?: Point) {
  const geometry = new THREE.SphereGeometry(1, 8, 5)
  geometry.scale(...radii)
  return part(parent, name, geometry, color, position, rotation)
}

function taper(parent: THREE.Object3D, name: string, color: string, start: Point, end: Point, startRadius: number, endRadius: number, sides = 7) {
  const from = new THREE.Vector3(...start)
  const to = new THREE.Vector3(...end)
  const direction = to.clone().sub(from)
  const mesh = part(parent, name, new THREE.CylinderGeometry(endRadius, startRadius, direction.length(), sides), color, from.lerp(to, .5).toArray())
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction.normalize())
  return mesh
}

function plate(parent: THREE.Object3D, name: string, color: string, position: Point, outline: readonly [number, number][], depth: number, rotation?: Point) {
  const shape = new THREE.Shape()
  shape.moveTo(...outline[0])
  for (const point of outline.slice(1)) shape.lineTo(...point)
  shape.closePath()
  const geometry = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false })
  geometry.translate(0, 0, -depth / 2)
  return part(parent, name, geometry, color, position, rotation)
}

function figure(slug: RaiderSlug, height: number, hipWidth: number, hipZ: number, head: Point) {
  const root = new THREE.Group()
  root.name = 'astohan-raider-' + slug
  root.userData.astohanRaiderStyle = slug
  const torso = addAstohanJoint(root, 'torso', [0, height, hipZ])
  const skull = addAstohanJoint(torso, 'head', head)
  const leftLeg = addAstohanJoint(root, 'leftLeg', [-hipWidth, height, hipZ])
  const rightLeg = addAstohanJoint(root, 'rightLeg', [hipWidth, height, hipZ])
  return { root, torso, skull, legs: [leftLeg, rightLeg] as const }
}

function arm(torso: THREE.Group, side: -1 | 1, shoulder: Point, elbow: Point, hand: Point, radius: number, skin: string, wrapping: string) {
  const upper = addAstohanJoint(torso, side < 0 ? 'leftArm' : 'rightArm', shoulder)
  const forearm = addAstohanJoint(upper, side < 0 ? 'leftForearm' : 'rightForearm', elbow)
  taper(upper, 'upper-arm', skin, [0, 0, 0], elbow, radius, radius * .72)
  oval(upper, 'deltoid', skin, [0, -.045, 0], [radius * 1.02, radius * 1.13, radius])
  taper(forearm, 'forearm', wrapping, [0, .025, 0], hand, radius * .8, radius * .54)
  oval(forearm, 'fist', skin, hand, [radius * .68, radius * .71, radius * .66])
  for (let i = -1; i <= 1; i++) {
    oval(forearm, 'knuckle', skin, [hand[0]+radius*i*.34,hand[1]-.012,hand[2]+radius*.48], [radius*.21,radius*.35,radius*.23])
  }
  for(const t of [.22,.71]) {
    const at = (u: number): Point => [hand[0]*u,hand[1]*u,hand[2]*u]
    taper(forearm,'cuff',side<0?iron:leather,at(t),at(t+.086),radius*(.89-.28*t),radius*(.87-.28*t))
  }
  return { upper, forearm }
}

function boot(leg: THREE.Group, height: number, radius: number, knee: Point, ankle: Point, trousers: string, greave: string) {
  taper(leg, 'thigh', trousers, [0, .04, 0], knee, radius, radius * .78)
  taper(leg, 'greave', greave, knee, ankle, radius * .77, radius * .64)
  block(leg, 'boot', leather, [ankle[0], .054 - height, ankle[2] + .050], [radius * 1.8, .108, radius * 2.5])
  taper(leg,'boot-cuff',greave,[ankle[0],.106-height,ankle[2]],[ankle[0],.168-height,ankle[2]],radius*.93,radius*.83)
  oval(leg,'boot-toe',leather,[ankle[0],.053-height,ankle[2]+radius*1.41],[radius*.93,.053,radius*.66])
  block(leg,'sole',dark,[ankle[0],.016-height,ankle[2]+.051],[radius*1.88,.032,radius*2.7])
}

function belt(torso: THREE.Group, radius: number, height: number, depth: number, buckle: string) {
  const band = taper(torso, 'belt', leather, [0, height - .035, 0], [0, height + .025, 0], radius, radius)
  band.scale.z = depth / radius
  block(torso, 'buckle', buckle, [0, height, depth], [.086, .075, .036])
}

function tusks(jaw: THREE.Group, width: number, length: number, depth: number) {
  for (const side of [-1, 1]) {
    taper(jaw, 'tusk', ivory, [side * width, 0, depth], [side * (width + .025), length, depth + .025], .031, 0, 5)
  }
}

function brow(skull: THREE.Group, width: number, y: number, z: number, skin: string, eyes: string, kind: EyeShape) {
  for (const side of [-1, 1]) {
    const socket=oval(skull,'eye-socket',dark,[side*width,y,z],[.039,.021,.015],[0,side*.18,side*.156])
    sculptEye(skull,[side*width,y,z+.009],.03,kind,eyes,socket.material).name='astohan-raider-eye'
    oval(skull,'heavy-brow',skin,[side*width,y+.031,z+.004],[.052,.019,.027],[0,side*.26,side*.22])
  }
}

function bugbear() {
  const fur = '#8e5836'
  const mane = '#523227'
  const tips = '#b37b50'
  const { root, torso, skull, legs } = figure('bugbear', .68, .158, -.025, [0, .61, .15])
  const d = carving(root, .85)
  taper(torso, 'thick-torso', fur, [0, .02, 0], [0, .57, 0], .19, .345).scale.z = .70
  oval(torso, 'hunched-shoulders', mane, [0, .50, -.095], [.36, .22, .242])
  oval(torso, 'chest', tips, [0, .29, .117], [.234, .275, .135])
  for (const [x, y, z] of [[-.142, .385, .213], [.148, .327, .209], [-.062, .279, .241]] as const) {
    taper(torso, 'ragged-chest-fur', fur, [x, y, z], [x * 1.22, y - .185, z - .031], .065, 0, 5)
  }
  belt(torso, .218, .03, .154, '#af8252')

  oval(skull, 'skull', mane, [0, .118, -.044], [.221, .191, .164])
  oval(skull, 'face', fur, [0, .067, .067], [.171, .137, .138])
  oval(skull, 'nose', dark, [0, .078, .190], [.077, .036, .034])
  brow(skull, .083, .123, .169, mane, '#e8a447', 'bear')
  const jaw = addAstohanJoint(skull, 'jaw', [0, -.007, .106])
  oval(jaw, 'jaw', '#a06546', [0, -.029, .016], [.142, .071, .104])
  tusks(jaw, .088, .079, .079)

  for (const [index, side] of ([-1, 1] as const).entries()) {
    taper(skull, 'pointed-ear', fur, [side * .155, .104, -.035], [side * .326, .266, -.023], .087, 0, 5)
    taper(skull, 'ear-fold', tips, [side * .189, .136, .027], [side * .294, .238, .006], .042, 0, 5)
    const hand: Point = [side * .06, -.259, .096]
    const { upper, forearm } = arm(torso, side, [side * .308, .465, -.010], [side * .111, -.300, .022], hand, .133, fur, mane)
    for (const z of [-.084, .069]) {
      taper(upper, 'ragged-shoulder-fur', z < 0 ? mane : tips, [side * .037, .020, z], [side * .153, -.243, z + .055], .103, 0, 5)
    }
    taper(forearm, 'forearm-fur', fur, [side * .026, -.035, .037], [side * .073, -.211, .090], .083, 0, 5)
    boot(legs[index], .68, .132, [side * .070, -.281, .054], [side * .102, -.580, -.024], mane, fur)
    if (side < 0) continue

    const mount = new THREE.Group()
    mount.position.set(...hand)
    mount.rotation.set(.62, 0, -.38)
    forearm.add(mount)
    taper(mount, 'morningstar-handle', ironwood, [0, -.123, 0], [0, .407, 0], .036, .032)
    taper(mount, 'morningstar-ferrule', steel, [0, .316, 0], [0, .381, 0], .048, .046)
    oval(mount, 'morningstar-head', iron, [0, .441, 0], [.122, .122, .116])
    for (const direction of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, 0, 1], [0, 0, -1]] as const) {
      const [x, y, z] = direction
      taper(mount, 'morningstar-spike', steel, [x * .064, .441 + y * .064, z * .064], [x * .174, .441 + y * .174, z * .174], .053, 0, 5)
    }
  }
  for(const s of [-1,1]) {
    for(let i=0;i<6;i++) {
      const t=i*.61
      d.stroke(skull,[s*.064,.09,.04],[s*.159*Math.sin(t),.096+.17*Math.cos(t),.095],
        [s*.272*Math.sin(t),.095+.211*Math.cos(t),-.05],.051,mane,i%2?fur:mane,tips)
      d.stroke(torso,[s*.067,.451,.052],[s*(.044+i*.05),.396,.259-i*.024],
        [s*(.06+i*.066),.202+i*.027,.226-i*.016],.058,mane,i%2?fur:tips,i%2?tips:ivory)
    }
    d.stroke(skull,[s*.035,.15,.182],[s*.101,.177,.155],[s*.186,.187,.041],.028,dark,mane,tips)
    d.stroke(skull,[s*.025,.067,.201],[s*.093,.044,.18],[s*.168,.036,.124],.029,mane,tips,ivory)
    d.oval(skull,[s*.039,.085,.219],[.017,.009,.009],ink)
    d.limb(torso,[s*.187,.098,.109],[s*.123,-.193,.168],.036,.022,leather,'#92543e')
  }
  d.ring(skull,[-.212,.106,.017],.039,.009,brass)
  return d.finish()
}

function orc() {
  const skin = '#6f8345'
  const jawSkin = '#8f9c54'
  const cloth = '#793d31'
  const { root, torso, skull, legs } = figure('orc', .69, .146, 0, [0, .609, .038])
  const d = carving(root, .85)
  taper(torso, 'stocky-chest', skin, [0, .035, 0], [0, .55, 0], .198, .298).scale.z = .72
  block(torso, 'diagonal-harness', leather, [-.011, .325, .176], [.089, .54, .084], [-.07, -.08, -.58])
  plate(torso, 'red-loincloth', cloth, [0, -.02, .141], [[-.16, .058], [.17, .058], [.114, -.25], [-.098, -.21]], .037)
  belt(torso, .223, .045, .147, steel)

  oval(skull, 'squared-skull', skin, [0, .08, 0], [.194, .195, .159])
  block(skull, 'square-jaw', jawSkin, [0, -.045, .074], [.264, .143, .212], [.06, 0, 0])
  oval(skull, 'broad-nose', jawSkin, [0, .054, .145], [.075, .055, .070])
  brow(skull, .078, .094, .135, skin, '#e1b159', 'human')
  const jaw = addAstohanJoint(skull, 'jaw', [0, -.063, .045])
  tusks(jaw, .105, .150, .116)
  oval(skull, 'hair-knot', dark, [0, .23, -.096], [.087, .12, .09], [-.35, 0, 0])

  for (const [index, side] of ([-1, 1] as const).entries()) {
    taper(skull, 'ear', skin, [side * .151, .064, -.015], [side * .234, .137, -.033], .055, 0, 5)
    const hand: Point = [side * .026, -.223, .122]
    const { upper, forearm } = arm(torso, side, [side * .278, .465, -.007], [side * .064, -.26, .049], hand, .111, skin, leather)
    boot(legs[index], .69, .115, [side * .04, -.309, .038], [side * .061, -.586, 0], '#424337', iron)
    if (side < 0) {
      oval(upper, 'riveted-shoulder', iron, [-.036, .033, -.009], [.155, .103, .154], [0, 0, -.33])
      block(upper, 'shoulder-rim', steel, [-.111, .026, .100], [.115, .028, .059], [0, .25, -.36])
      for(let i=-1;i<=1;i++) {
        d.stroke(upper,[-.074,.039,i*.073],[-.137,.11,i*.083],[-.204,.17-Math.abs(i)*.041,i*.114],.046,
          iron,'#a49d83',ivory)
      }
      continue
    }

    const axe = new THREE.Group()
    axe.position.set(...hand)
    axe.rotation.set(.38, .25, -.44)
    forearm.add(axe)
    taper(axe, 'axe-haft', ironwood, [0, -.252, 0], [0, .510, 0], .031, .035)
    plate(axe, 'axe-blade', iron, [0, .395, 0], [[-.072, -.071], [.049, -.069], [.202, -.178], [.278, -.100], [.284, .080], [.224, .175], [.041, .073], [-.072, .071]], .061)
    plate(axe, 'axe-edge', steel, [0, .395, 0], [[.202, -.178], [.278, -.100], [.284, .080], [.224, .175], [.205, .119], [.239, .068], [.231, -.078], [.172, -.142]], .064)
  }
  d.oval(skull,[0,-.015,.181],[.104,.022,.012],ink)
  d.limb(skull,[0,.237,-.096],[0,.279,-.089],.096,.092,cloth,brass)
  for(const s of [-1,1]) {
    d.oval(skull,[s*.034,.04,.206],[.019,.011,.009],ink)
    d.stroke(skull,[s*.044,.074,.148],[s*.12,.063,.149],[s*.166,.041,.067],.014,'#59232c','#a12820','#bc4b29')
    d.stroke(skull,[s*.026,.248,-.097],[s*.054,.345,-.147],[s*.063,.231,-.266],.043,dark,'#3f2a2a','#81383f')
    d.stroke(skull,[s*.011,-.081,.163],[s*.054,-.105,.171],[s*.04,-.178,.122],.041,dark,'#34302b',leather)
    d.stroke(torso,[s*.137,-.004,.148],[s*.098,-.111,.159],[0,-.218,.154],.016,brass,'#cc8755',ivory)
    for(let i=0;i<3;i++) {
      if(s>0) d.rock(torso,[.095-i*.052,.475-i*.085,.224-i*.008],[.017,.019,.013],brass)
      d.limb(skull,[s*(.015+i*.028),-.022,.189],[s*(.015+i*.028),.001,.19],.012,.003,'#bb966a',ivory)
    }
  }
  d.ring(torso,[-.027,.294,.226],.061,.012,brass)
  d.ring(skull,[.178,.029,.012],.038,.009,brass)
  return d.finish()
}

function hobgoblin() {
  const skin = '#aa5d3c'
  const red = '#9c322b'
  const brass = '#c29654'
  const { root, torso, skull, legs } = figure('hobgoblin', .83, .121, 0, [0, .608, .017])
  const d = carving(root, .85)
  taper(torso, 'marching-coat', red, [0, -.21, 0], [0, .50, 0], .177, .237).scale.z = .68
  for (const y of [.192, .279, .366]) {
    block(torso, 'lamellar-row', iron, [0, y, .134], [.362 + y * .15, .089, .09], [-.18, 0, 0])
    block(torso, 'lamellar-binding', brass, [0, y + .032, .185], [.299 + y * .15, .014, .012])
  }
  belt(torso, .188, .093, .136, brass)

  oval(skull, 'narrow-long-skull', skin, [0, .095, .007], [.143, .191, .131])
  oval(skull, 'nose', '#c4794d', [0, .072, .128], [.045, .055, .051])
  brow(skull, .065, .108, .111, '#804432', '#f2bd65', 'fey')
  block(skull, 'mouth', '#4c2b28', [0, -.019, .104], [.082, .026, .020])
  oval(skull, 'helmet', iron, [0, .177, -.022], [.159, .126, .154])
  plate(skull, 'helmet-plume', red, [0, .240, -.03], [[-.133, -.035], [.128, -.045], [.103, .073], [.025, .114], [-.103, .066]], .053, [0, Math.PI / 2, 0])
  block(skull, 'helmet-band', brass, [0, .166, .108], [.239, .026, .049])

  for (const [index, side] of ([-1, 1] as const).entries()) {
    taper(skull, 'long-ear', skin, [side * .112, .076, -.026], [side * .248, .122, -.047], .049, 0, 5)
    const hand: Point = [side * .014, -.22, .154]
    const { upper, forearm } = arm(torso, side, [side * .211, .415, -.012], [side * .071, -.266, .012], hand, .079, red, iron)
    oval(upper, 'shoulder-plate', steel, [side * .023, .017, .006], [.105, .072, .112], [0, 0, side * .38])
    boot(legs[index], .83, .091, [side * .016, -.357, .039], [side * .065, -.742, 0], '#393841', iron)
    if (side < 0) {
      const shield = new THREE.Group()
      shield.position.set(-.043, -.120, .127)
      shield.rotation.y = -.29
      forearm.add(shield)
      plate(shield, 'shield-rim', brass, [0, 0, 0], [[-.185, .216], [.185, .216], [.185, -.055], [0, -.283], [-.185, -.055]], .059)
      plate(shield, 'shield-field', red, [0, -.003, .032], [[-.159, .189], [.159, .189], [.159, -.045], [0, -.241], [-.159, -.045]], .019)
      oval(shield, 'shield-boss', iron, [0, .053, .05], [.072, .072, .041])
      d.ring(shield,[0,.053,.048],.071,.009,gilt)
      for(const s of [-1,1]) {
        d.stroke(shield,[s*.144,.145,.041],[s*.094,.028,.045],[0,-.156,.042],.019,brass,gilt,brass)
        for(let i=0;i<4;i++) d.rock(shield,[s*.169,.183-i*.073,.032],[.009,.009,.007],steel)
      }
      continue
    }

    const sword = new THREE.Group()
    sword.position.set(...hand)
    sword.rotation.set(.67, .25, -.27)
    forearm.add(sword)
    taper(sword, 'sword-grip', leather, [0, -.098, 0], [0, .107, 0], .029, .026)
    block(sword, 'sword-guard', brass, [0, .093, 0], [.170, .041, .050], [0, 0, -.09])
    plate(sword, 'sword-blade', steel, [0, .091, 0], [[-.049, 0], [.049, 0], [.044, .442], [0, .552], [-.033, .431]], .038)
  }
  for(const s of [-1,1]) {
    d.stroke(skull,[s*.126,.179,.077],[s*.129,.075,.09],[s*.084,-.062,.081],.028,iron,'#435265',brass)
    d.limb(skull,[s*.041,-.028,.116],[s*.044,.011,.125],.012,.002,brass,ivory)
    for(let i=0;i<4;i++) {
      d.stroke(skull,[0,.256,.068-i*.052],[s*.033,.365,.014-i*.065],[s*.041,.42-i*.049,-.129-i*.059],
        .041,red,i%2?'#b82f26':'#832231','#de6637')
      for(let j=0;j<3;j++) {
        const x=s*(.025+i*.046)
        d.rock(torso,[x,.186+j*.087,.183],[.009,.013,.008],gilt)
        d.limb(torso,[x,.162+j*.087,.178],[x,.206+j*.087,.18],.004,.004,ink)
      }
      const x=s*(.028+i*.055)
      d.stroke(torso,[x,.104,.115],[x,.016,.144-i*.012],[x*1.1,-.173+i*.022,.121-i*.01],.032,
        iron,i%2?'#5c2a2a':red,brass)
    }
  }
  d.rock(skull,[0,.199,.132],[.039,.063,.017],gilt)
  d.rock(skull,[0,.204,.149],[.019,.037,.009],red)
  return d.finish()
}

function gnoll() {
  const fur = '#b48f54'
  const tawny = '#d0ad71'
  const mane = '#4d3831'
  const { root, torso, skull, legs } = figure('gnoll', .76, .138, -.095, [0, .495, .209])
  const d = carving(root, .85)
  torso.rotation.x = .27
  taper(torso, 'sloping-chest', fur, [0, -.037, -.03], [0, .525, -.01], .149, .257).scale.z = .93
  oval(torso, 'arched-back', mane, [0, .376, -.139], [.246, .247, .142])
  for (const y of [.22, .34, .46, .55]) {
    taper(torso, 'mane', mane, [0, y, -.173], [0, y + .09, -.333], .082, 0, 5)
  }
  plate(torso, 'hide-kilt', '#785044', [0, -.019, .131], [[-.152, .102], [.156, .069], [.113, -.156], [.024, -.128], [-.087, -.219]], .044)
  belt(torso, .174, .015, .135, ivory)
  const tail = addAstohanJoint(root, 'tail', [0, .748, -.184])
  taper(tail, 'short-tail', mane, [0, 0, 0], [0, -.187, -.237], .076, .012, 6)

  oval(skull, 'hyena-skull', fur, [0, .072, -.003], [.167, .157, .181])
  // Калибровка профиля из Blender для сборки без локальных GLB.
  // Челюсть сохраняет собственную ось, зубы и нос следуют своим секциям.
  function snout(parent: THREE.Group, pivot: number) {
    const section = new THREE.Group()
    section.scale.set(1.13, 1.01, .528)
    section.position.set(0, .018, .472 * (.105 - pivot))
    parent.add(section)
    return section
  }
  const bridge = snout(skull, 0)
  const muzzle = taper(bridge, 'hyena-muzzle', '#786047', [0, .027, .091], [0, -.038, .390], .114, .066)
  muzzle.scale.z = .72
  oval(bridge, 'nose', dark, [0, -.030, .373], [.072, .049, .045])
  brow(skull, .093, .105, .111, mane, '#e0a34d', 'hound')
  const jaw = snout(addAstohanJoint(skull, 'jaw', [0, -.042, .087]), .087)
  oval(jaw, 'lower-jaw', tawny, [0, -.035, .139], [.100, .043, .170], [.11, 0, 0])

  for (const [index, side] of ([-1, 1] as const).entries()) {
    oval(skull, 'rounded-ear', mane, [side * .140, .212, -.068], [.080, .126, .049], [0, side * .3, side * -.24])
    oval(skull, 'ear-fold', tawny, [side * .152, .218, -.036], [.046, .083, .026], [0, side * .30, side * -.22])
    taper(bridge, 'fang', ivory, [side * .078, -.010, .264], [side * .087, -.088, .272], .021, 0, 5)

    const hand: Point = [side * -.025, -.224, .099]
    const { upper, forearm } = arm(torso, side, [side * .228, .397, .025], [side * .093, -.257, -.037], hand, .094, fur, tawny)
    oval(upper, 'fur-spot', mane, [side * .081, -.078, .046], [.047, .049, .041])
    oval(upper, 'fur-spot', mane, [side * .101, -.168, .067], [.035, .037, .023])
    const leg = legs[index]
    const knee: Point = [side * .066, -.278, .134]
    const hock: Point = [side * .104, -.525, -.084]
    const paw: Point = [side * .122, -.696, .078]
    taper(leg, 'hyena-thigh', fur, [0, .034, 0], knee, .104, .072)
    taper(leg, 'reversed-shin', tawny, knee, hock, .074, .049)
    taper(leg, 'metatarsus', mane, hock, paw, .053, .054)
    block(leg, 'paw', mane, [paw[0], -.711, .110], [.125, .098, .211])
    if (side < 0) continue

    const spear = new THREE.Group()
    spear.position.set(...hand)
    spear.rotation.set(.41, .37, -.53)
    forearm.add(spear)
    taper(spear, 'spear-shaft', '#594435', [0, -.461, 0], [0, .745, 0], .031, .027)
    block(spear, 'spear-binding', ivory, [0, .642, 0], [.061, .096, .061], [0, .54, 0])
    plate(spear, 'spearhead', steel, [0, .715, 0], [[-.029, -.058], [-.105, .027], [0, .271], [.102, .034], [.029, -.058]], .052)
  }
  for(const s of [-1,1]) {
    d.oval(bridge,[s*.034,-.021,.408],[.014,.012,.008],ink)
    d.oval(skull,[s*.087,.096,.137],[.024,.016,.014],gilt)
    d.oval(skull,[s*.087,.091,.149],[.009,.011,.006],ink)
    for(let i=0;i<4;i++) {
      d.stroke(skull,[s*.08,.092,.057],[s*.151,.092-i*.038,.065],[s*.231,.097-i*.062,-.058],
        .048,mane,i%2?tawny:fur,mane)
      d.stroke(skull,[s*.022,.196,.052-i*.046],[s*.042,.263,.007-i*.059],[s*.051,.311-i*.012,-.083-i*.062],
        .049,dark,mane,'#8e5a36')
      d.oval(bridge,[s*(.071+i*.009),-.017+i*.018,.315-i*.053],[.013,.012,.018],mane)
      d.stroke(torso,[s*.173,.407-i*.054,.026],[s*.108,.357-i*.063,.214],[0,.277-i*.061,.235-i*.012],.044,
        mane,i%2?fur:tawny,ivory)
    }
    d.limb(bridge,[s*.063,-.034,.333],[s*.074,-.108,.339],.016,.002,brass,ivory)
    d.ring(skull,[s*.185,.172,-.039],.036,.009,brass)
  }
  return d.finish()
}

export function buildAstohanRaider(slug: string): THREE.Group | null {
  switch (slug) {
    case 'bugbear': return bugbear()
    case 'orc': return orc()
    case 'hobgoblin': return hobgoblin()
    case 'gnoll': return gnoll()
    default: return null
  }
}

function bone(root: THREE.Group, ...names: string[]) {
  for (const name of names) {
    const match = root.getObjectByName(name)
    if (match) return match
  }
  return root
}

/** Объединяет части одного костюма на кости, сохраняя цвета ткани и металла. */
function mergeCostume(parent: THREE.Object3D, first: number, name: string) {
  const parts = parent.children.slice(first) as THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>[]
  if (parts.length < 2) return
  const geometries = parts.map(mesh => {
    mesh.updateMatrix()
    const geometry = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry.clone()
    geometry.applyMatrix4(mesh.matrix)
    const colors = new Float32Array(geometry.attributes.position.count * 3)
    for (let index = 0; index < colors.length; index += 3) mesh.material.color.toArray(colors, index)
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3))
    return geometry
  })
  const geometry = mergeGeometries(geometries)
  for (const temporary of geometries) temporary.dispose()
  if (!geometry) return
  const mesh = part(parent, name, geometry, '#ffffff', [0, 0, 0])
  mesh.material.vertexColors = true
  for (const source of parts) {
    source.removeFromParent()
    source.geometry.dispose()
    source.material.dispose()
  }
}

/** Костюм следует костям модели человека и её резервной фигурки. */
export function decorateRaider(root: THREE.Group, slug: string): void {
  if (!isOutlaw(slug)) return
  root.userData.astohanRaiderStyle = slug
  if (dressOutlaw(root, slug)) return
  // Облегчённая замена на время загрузки GLB и при недоступности ассета.
  if (slug === 'srd-bandit') slug = 'bandit'
  if (slug === 'srd-bandit-captain') slug = 'bandit-captain'
  if (slug === 'tough-boss') slug = 'berserker'
  if (slug === 'knight' || slug === 'guard' || slug === 'guard-captain' || slug === 'warrior-veteran') slug = 'veteran'
  if (slug === 'tough' || slug === 'gladiator') slug = 'berserker'
  if (slug === 'pirate') slug = 'bandit-captain'
  if (slug !== 'bandit-captain' && slug !== 'berserker' && slug !== 'veteran') slug = 'bandit'
  const torso = bone(root, 'spine_03', 'spine_02', 'spine_01', 'rig-torso')
  const head = bone(root, 'Head', 'head', 'rig-head')
  const torsoStart = torso.children.length
  const headStart = head.children.length
  const procedural = head.name === 'rig-head'
  const headY = procedural ? .080 : .168
  const shoulderY = procedural ? .177 : .186
  const front = procedural ? -1 : 1
  const trim = slug === 'bandit-captain' ? '#b68547' : '#775641'
  const strap = part(torso, 'belt', new THREE.TorusGeometry(.203, .028, 6, 12), trim, [0, -.175, 0], [Math.PI / 2, 0, 0])
  strap.scale.y = .80

  if (slug === 'bandit') {
    const hood = '#333d36'
    oval(head, 'hood', hood, [0, headY - .030, -.056 * front], [.146, .188, .112])
    taper(head, 'hood-peak', hood, [0, headY + .057, -.017 * front], [0, headY + .183, -.068 * front], .111, .016, 6)
    block(head, 'scarf', '#69745c', [0, headY - .133, .09 * front], [.211, .069, .113], [0, 0, -.12])
    block(torso, 'cross-strap', '#855e3f', [.007, .072, .157 * front], [.054, .462, .081], [0, 0, -.56])
  } else if (slug === 'bandit-captain') {
    const claret = '#8c433e'
    const brim = taper(head, 'captain-brim', '#473636', [0, headY + .011, .013 * front], [0, headY + .050, .013 * front], .215, .183, 8)
    brim.scale.z = .78
    brim.rotation.z = .16
    oval(head, 'captain-hat', '#563d39', [0, headY + .073, 0], [.13, .10, .107], [0, 0, .16])
    taper(head, 'captain-feather', '#b45c4a', [-.110, headY + .053, 0], [-.226, headY + .233, -.073 * front], .063, 0, 5).scale.z = .58
    plate(torso, 'captain-mantle', claret, [.012, shoulderY, -.132 * front], [[-.28, .013], [.238, .040], [.26, -.154], [.167, -.492], [-.206, -.405]], .066, [front * .22, 0, .13])
    oval(torso, 'captain-epaulet', trim, [-.225, shoulderY, 0], [.146, .071, .126], [0, 0, -.22])
  } else if (slug === 'veteran') {
    const enamel = '#465c69'
    oval(head, 'helmet', iron, [0, headY + .031, -.025 * front], [.146, .133, .133])
    block(head, 'helmet-rim', steel, [0, headY, .087 * front], [.237, .041, .066])
    for (const side of [-1, 1]) {
      block(head, 'helmet-cheek', iron, [side * .105, headY - .060, .058 * front], [.058, .109, .101], [0, side * .15, side * -.18])
      block(torso, 'square-pauldron', iron, [side * .288, shoulderY - .015, 0], [.206, .135, .268], [0, side * .16, side * -.38])
      block(torso, 'pauldron-rim', steel, [side * .311, shoulderY - .055, .120 * front], [.190, .045, .056], [0, side * .16, side * -.38])
    }
    taper(torso, 'steel-gorget', enamel, [0, shoulderY - .035, 0], [0, shoulderY + .043, 0], .192, .155, 8).scale.z = .78
  } else {
    const fur = '#755038'
    oval(torso, 'pelt-mantle', fur, [-.170, shoulderY, -.038 * front], [.256, .106, .199], [0, 0, .12])
    for (const x of [-.324, -.222, -.112]) {
      taper(torso, 'ragged-pelt', '#98683e', [x, shoulderY + .009, .103 * front], [x - .043, shoulderY - .253, .126 * front], .076, 0, 5)
    }
    plate(head, 'berserker-hair', '#a55a34', [0, headY + .071, -.053 * front], [[-.155, -.055], [.107, -.031], [.159, .093], [.053, .064], [.063, .166], [-.008, .103], [-.049, .132]], .086, [0, front * Math.PI / 2, 0])
    block(head, 'war-band', '#68352c', [0, headY - .023, .096 * front], [.204, .041, .041], [0, 0, -.18])
  }
  mergeCostume(torso, torsoStart, 'belt')
  if (head !== torso) mergeCostume(head, headStart, 'headwear')
}
