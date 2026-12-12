import * as THREE from 'three'
import { carving, brass, gilt, chalk, ink, patina } from './astohan-carving'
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
  const mesh = shape(root, name, new THREE.SphereGeometry(1, 10, 7), material, pos)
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
    mass(head, 'pupil', [side*x,y,z+size*.61], [size*.23,size*.41,size*.09], dark)
    mass(head, 'catchlight', [side*x-size*.16,y+size*.21,z+size*.69], [size*.12,size*.12,size*.047], paint('#ffebc5'))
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
  const tones = [], coords = []
  for (let i=0;i<positions.length;i+=3) {
    const x=positions[i], y=positions[i+1], z=positions[i+2]
    const distance=Math.hypot(x-wrist[0],y-wrist[1],z-wrist[2])
    tones.push(.58+distance*.78,.31+distance*.75,.52+distance*.8)
    coords.push(x,y-z)
  }
  geometry.setAttribute('color',new THREE.Float32BufferAttribute(tones,3))
  geometry.setAttribute('uv',new THREE.Float32BufferAttribute(coords,2))
  skin.vertexColors=true
  shape(wing, 'membrane', geometry, skin, root)
  const tipPaint=paint('#ddbe8a')
  for (const end of fingers.slice(0,-1)) {
    const p = new THREE.Vector3(...end).lerp(new THREE.Vector3(...wrist),.1)
    taper(wing,'wing-nail',p.toArray(),end,.019,.004,tipPaint)
  }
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
  const harpy = rise < .4
  const quill = paint(harpy ? '#d79568' : '#f1b959')
  for (let i=0;i<10;i++) {
    const f=i/9
    const base: Vec3=[side*span*(.1+.44*f),rise*f*.64,.075]
    const end: Vec3=[side*span*(.21+.84*f),rise*f*.81-(harpy?.42:.215)*(1-f*.56),-.53+.56*f]
    feather(wing,base,end,.092,flight[(i+2)%flight.length])
    taper(wing,'quill',base,[end[0],end[1],end[2]+.025],.013,.002,quill)
    feather(wing,[base[0],base[1]+.057,.128],[side*span*(.16+.57*f),rise*f*.72-.139,.126],.062,i%3?cover:quill)
  }
  return wing
}

function owlBear() {
  const root = base('owlbear')
  const d = carving(root, .83, .47, true)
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
  for(const s of sides) {
    for(let i=0;i<10;i++) {
      const t=i*.345-.24, x=.21+Math.cos(t)*.175, y=.149+Math.sin(t)*.21
      d.stroke(head,[s*(x-.033),y-.034,.314],[s*x,y,.392],
        [s*(x+.094*Math.cos(t)),y+.134*Math.sin(t),.288],.058,'#70422b',i%2?'#e1b976':chalk,'#a4522b')
      const a=i*.31
      d.stroke(torso,[s*.39*Math.cos(a),1.31,.27+.45*Math.sin(a)],
        [s*.6*Math.cos(a),1.16,.22+.733*Math.sin(a)],
        [s*.81*Math.cos(a),.8,.22+.721*Math.sin(a)],.098,'#563329',i%2?'#945128':'#ac7035','#e6b365')
    }
    for(let i=0;i<4;i++) {
      d.stroke(head,[s*.061,.234,.419],[s*(.179+i*.049),.301,.448-i*.039],
        [s*(.374+i*.061),.441+i*.046,.31-i*.073],.054,'#51332b',i%2?'#96502c':'#af6630','#e3b46b')
      d.stroke(torso,[s*.043,1.08,.844],[s*(.046+i*.102),.898,.936-i*.039],
        [s*(.091+i*.106),.581+i*.039,.831-i*.025],.087,'#57332c',i%2?'#ad6636':'#bd8547','#f2ca8b')
    }
  }
  d.loft(head,[[0,.184,.441,.093,.069,'#8e4a1f'],[0,.104,.528,.079,.053,'#e99838'],
    [0,.013,.559,.042,.034,'#a85e24'],[0,-.074,.527,.004,.004,ink]],10,.19)
  return d.finish()
}

function chimera() {
  const root = base('chimera')
  const d = carving(root, .83, .47, true)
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
  for(const s of sides) {
    for(let i=0;i<8;i++) {
      const a=i*.435
      d.stroke(lion,[s*.131,.15,.148],[s*.279*Math.sin(a),.097+.294*Math.cos(a),.226],
        [s*.423*Math.sin(a),.077+.408*Math.cos(a),.074],.083,'#45292a',i%2?'#8c4928':'#ad5328','#5f2d1f')
    }
    d.stroke(lion,[0,.184,.404],[s*.118,.215,.382],[s*.215,.236,.273],.033,'#51282a','#994e2a',gilt)
    d.limb(lion,[s*.073,-.044,.472],[s*.086,-.143,.427],.027,.001,'#a4753e',chalk)
    d.oval(goat,[s*.044,-.03,.499],[.025,.016,.009],ink)
    d.stroke(goat,[s*.055,.184,.36],[s*.119,.183,.406],[s*.18,.29,.221],.028,'#765035','#ab9168',chalk)
    d.stroke(goat,[s*.137,.175,.186],[s*.224,.183,.182],[s*.329,.111,.117],.059,'#75472d','#b88e64',chalk)
    for(let i=0;i<3;i++) {
      d.limb(goat,[s*(.132+i*.033),.296+i*.042,.178-i*.028],[s*(.15+i*.033),.321+i*.04,.159-i*.026],
        .081-i*.005,.082-i*.006,i%2?ink:brass,'#a37d4e')
      d.stroke(dragon,[s*.157,.503-i*.034,.29],[s*.223,.542-i*.045,.222],
        [s*(.309-i*.019),.698-i*.088,.033],.045,'#6d2025','#c74824',gilt)
      d.limb(dragon,[s*.113,.442,.608-i*.073],[s*.105,.35+i*.009,.603-i*.073],.025,.002,brass,chalk)
      d.stroke(torso,[s*.318,1.193,.502],[s*.191,1.068-i*.115,.803],[0,.933-i*.115,.897-i*.027],.071,
        '#52232a','#ab4e28','#e9a546')
    }
    d.oval(dragon,[s*.074,.511,.642],[.029,.017,.013],ink)
    d.stroke(dragon,[0,.538,.514],[s*.136,.588,.482],[s*.23,.614,.27],.038,'#661829','#c04223','#f3913c')
  }
  return d.finish()
}

function manticore() {
  const root = base('manticore')
  const d = carving(root, .83, .47, true)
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
  for(const s of sides) {
    for(let i=0;i<10;i++) {
      const a=i*.34
      d.stroke(head,[s*.116,.113,.163],[s*.354*Math.sin(a),.105+.359*Math.cos(a),.255],
        [s*.548*Math.sin(a),.069+.529*Math.cos(a),.111],.086,ink,i%2?'#722938':'#94362b','#d37b43')
      d.stroke(head,[s*.103,.093,.272],[s*.235*Math.sin(a),.094+.282*Math.cos(a),.343],
        [s*.354*Math.sin(a),.061+.388*Math.cos(a),.317],.068,'#391d29',i%2?'#5c2733':'#80302e','#b05334')
    }
    d.stroke(head,[s*.055,.092,.408],[s*.177,.091,.414],[s*.213,-.026,.344],.034,'#924532','#d88850','#792f32')
    d.stroke(head,[s*.023,.201,.431],[s*.153,.23,.443],[s*.233,.326,.277],.029,ink,'#59252c','#9e3930')
    for(let i=0;i<3;i++) {
      d.limb(jaw,[s*(.023+i*.043),.077,.232],[s*(.029+i*.041),.009-i*.018,.245],.021,.001,'#c79856',chalk)
      d.stroke(tail,[.55+s*.044,.812,-.06+i*.137],[.55+s*.122,.873,-.029+i*.137],
        [.55+s*.207,.907,.049+i*.151],.049,'#943731','#e48644',chalk)
    }
  }
  d.stroke(jaw,[0,-.147,.161],[0,-.227,.182],[0,-.392,.103],.107,ink,'#6b2126','#d4763b')
  return d.finish()
}

function wyvern() {
  const root = base('wyvern')
  const d = carving(root, .83, .47, true)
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
  for(const s of sides) {
    d.stroke(head,[s*.047,.13,.282],[s*.137,.181,.254],[s*.241,.254,.077],.036,ink,'#8f5e73','#d39462')
    d.oval(head,[s*.074,.024,.512],[.033,.021,.028],ink)
    for(let i=0;i<4;i++) {
      d.stroke(head,[s*.127,.163-i*.038,.103],[s*.223,.191-i*.066,.054],[s*.356,.274-i*.125,-.124],
        .062,ink,i%2?'#5e4466':'#8d4361','#da8465')
      d.limb(head,[s*(.094+i*.012),-.018+i*.009,.469-i*.054],[s*(.099+i*.009),-.11+i*.021,.466-i*.053],
        .024,.001,'#bf7150',chalk)
    }
    for(let i=0;i<6;i++) {
      const y=1.392-i*.098,z=.623-i*.029
      d.stroke(torso,[s*.123,y,.366-i*.068],[s*(.089+i*.013),y,z-.039],[0,y-.078,z],.05,
        '#222134',i%2?'#856779':'#947181','#d9af96')
    }
  }
  for(let i=0;i<6;i++) d.stroke(torso,[0,1.144,-.02-i*.091],[0,1.283-i*.021,-.078-i*.089],
    [0,1.494-i*.05,-.173-i*.092],.06,'#32273c','#913b5a','#df8668')
  return d.finish()
}

function basilisk() {
  const root = base('basilisk')
  const d = carving(root, .83, .47, true)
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
  for(const s of sides) {
    d.oval(head,[s*.088,.044,.554],[.034,.021,.017],ink)
    d.stroke(head,[s*.01,.14,.407],[s*.166,.189,.402],[s*.36,.268,.24],.042,ink,'#758648',gilt)
    for(let i=0;i<5;i++) {
      d.stroke(head,[s*.056,.227,.221],[s*(.074+i*.037),.285-i*.027,.158],[s*(.133+i*.076),.399-i*.076,.01],
        .053,'#2f453c',i%2?'#7b903e':'#c6a147','#e1b758')
      d.stroke(torso,[s*.047,.659,.402-i*.183],[s*.218,.673,.369-i*.177],[s*.417,.505,.268-i*.187],
        .069,'#2a4127',i%2?'#b09a53':'#728644','#c8bc71')
    }
    for(let i=0;i<3;i++) d.limb(head,[s*(.087+i*.052),-.072,.539-i*.038],[s*(.091+i*.052),-.136,.537-i*.039],
      .021,.003,'#ac944b',chalk)
  }
  return d.finish()
}

function couatl() {
  const root = base('couatl')
  const d = carving(root, .83, .47, true)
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
  d.limb(jaw,[0,0,0],[0,-.045,.113],.067,.084,patina,gilt)

  const tail = addAstohanJoint(torso, 'tail', [-.23, .25, -.43])
  taperedTube(tail, 'coiled-serpent', [[0, 0, 0], [.33, -.067, -.15], [.68, -.101, .013], [.72, -.105, .30], [.48, -.094, .51]], .197, .033, teal)
  feather(tail, [.49, -.094, .50], [.30, -.07, .62], .065, vermilion)
  for(const s of sides) {
    d.stroke(head,[s*.016,.103,.293],[s*.119,.161,.269],[s*.253,.152,.108],.038,patina,gilt,'#e86336')
    d.oval(head,[s*.064,.051,.417],[.024,.012,.014],'#8b4d2a')
    for(let i=0;i<5;i++) {
      d.stroke(head,[s*.066,.161-i*.026,.131],[s*(.11+i*.043),.204-i*.052,.114],
        [s*(.159+i*.061),.353-i*.109,.029],.047,'#173951',i%2?'#168f8d':'#2f579e',i%2?gilt:'#4ce9c7')
      d.stroke(tail,[.429,-.079,.417],[.391+s*i*.036,-.069,.626],[.291+s*i*.066,.05,.721],
        .04,'#144859',i%2?patina:'#de5938',gilt)
    }
  }
  d.rock(head,[0,.184,.266],[.038,.052,.022],'#ef5f39')
  for(let i=0;i<8;i++) {
    const x=-.284+i*.066,y=.454+i*.025
    d.stroke(torso,[x,y-.047,.18],[x,y,.242+i*.008],[x-.048,y+.058,.219],.038,
      '#1a6f83',i%2?'#24b697':patina,gilt)
  }
  return d.finish()
}

function displacer() {
  const root = base('displacer-beast')
  const d = carving(root, .83, .47, true)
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
    for(let i=0;i<4;i++) {
      d.stroke(tendril,[side*.541,.453,.165+i*.114],[side*(.61+i*.035),.559-i*.034,.221+i*.126],
        [side*(.669+i*.024),.55-i*.045,.266+i*.148],.034,'#462e56','#a36186','#e5acaf')
    }
    for (const barb of [-1, 0, 1]) taper(tendril, 'pad-barb', [tip[0] + barb * .061, tip[1] - .047, tip[2] + .13], [tip[0] + barb * .073, tip[1] - .15, tip[2] + .21], .033, 0, fangs)
  }
  const tail = addAstohanJoint(torso, 'tail', [0, .72, -.79])
  taperedTube(tail, 'cat-tail', [[0, 0, 0], [.22, -.04, -.36], [.31, .073, -.64], [.42, .26, -.71]], .089, .022, indigo)
  for(const s of sides) {
    d.stroke(head,[s*.038,.137,.402],[s*.141,.163,.362],[s*.241,.216,.188],.036,ink,'#513961','#ad77a2')
    d.stroke(head,[s*.164,.143,.163],[s*.201,.202,.183],[s*.229,.314,.11],.042,ink,'#92496c','#ec9f8c')
    for(let i=0;i<3;i++) {
      d.stroke(head,[s*.157,.081-i*.038,.29],[s*.239,.049-i*.056,.266],[s*.337,.069-i*.094,.134],
        .042,ink,i%2?'#42395d':'#645077','#ae78a8')
      d.stroke(head,[s*.077,-.033-i*.019,.427],[s*.181,-.02-i*.044,.45],[s*.316,-.019-i*.062,.414],
        .006,'#5e3b4e','#a6788e','#cbc3dc')
      d.stroke(torso,[s*.329,.789-i*.089,.571],[s*.217,.748-i*.078,.771],[0,.704-i*.089,.837-i*.03],.048,ink,'#473a68','#a277ac')
    }
    d.limb(head,[s*.112,-.069,.423],[s*.135,-.19,.401],.03,.001,'#c38f8b',chalk)
    for(let i=0;i<6;i++) {
      const z=.421-i*.175
      d.stroke(torso,[s*.091,.996,z],[s*.265,.932,z-.043],[s*.369,.714,z-.123],.039,
        ink,i%2?'#2a2441':'#4c3968','#9267a7')
    }
  }
  return d.finish()
}

function gorgon() {
  const root = base('gorgon')
  const d = carving(root, .83, .47, true)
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
  d.limb(jaw,[0,.075,.007],[0,-.022,.192],.109,.121,'#374652','#536c77')
  const tail = addAstohanJoint(torso, 'tail', [0, .99, -.72])
  taperedTube(tail, 'iron-tail', [[0, 0, 0], [-.12, -.08, -.16], [-.21, -.33, -.22], [-.31, -.42, -.18]], .087, .039, dark)
  for(const s of sides) {
    d.limb(head,[s*.271,.303,.107],[s*.371,.303,.107],.134,.115,ink,brass)
    d.limb(head,[s*.347,.303,.109],[s*.385,.303,.107],.122,.113,brass,gilt)
    d.stroke(head,[0,.252,.363],[s*.175,.201,.332],[s*.326,.203,.212],.045,ink,'#436271',gilt)
    d.oval(head,[s*.129,-.018,.606],[.042,.031,.013],ink)
    for(let i=0;i<3;i++) {
      d.stroke(head,[s*.147,.134-i*.069,.304],[s*.236,.106-i*.061,.302],[s*.369,.061-i*.109,.204],
        .046,ink,i===1?brass:'#497281','#92b7b6')
      d.stroke(torso,[s*.417,.917-i*.061,.464],[s*.288,.867-i*.079,.707],[0,.749-i*.076,.778],
        .049,'#21232c',i===1?brass:'#526470','#93b3b0')
    }
  }
  d.ring(head,[0,-.115,.589],.089,.019,brass)
  d.rock(head,[0,.281,.365],[.061,.106,.043],brass)
  d.rock(head,[0,.292,.399],[.028,.06,.021],patina)
  return d.finish()
}

function harpy() {
  const root = base('harpy')
  const d = carving(root, .83, .47, true)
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
  for(const s of sides) {
    d.stroke(head,[s*.014,.266,.29],[s*.087,.292,.284],[s*.167,.317,.196],.019,ink,'#572238',ink)
    d.stroke(head,[s*.043,.22,.293],[s*.123,.196,.269],[s*.125,.122,.222],.016,'#85203e','#9b3651','#c88770')
    d.ring(head,[s*.174,.161,.171],.041,.008,brass)
    for(let i=0;i<5;i++) {
      d.stroke(head,[s*.023,.351,.174],[s*(.13+i*.023),.391-i*.046,.178-i*.024],
        [s*(.285+i*.037),.457-i*.111,-.041],.06,ink,i%2?'#45263a':'#6d3045','#be694a')
      d.stroke(torso,[s*.167,1.189-i*.074,.064],[s*.116,1.097-i*.073,.226-i*.018],
        [s*.021,.988-i*.074,.241-i*.027],.061,ink,i%2?'#602e4c':'#883b49','#dd844e')
      d.stroke(torso,[s*.08,.784,.033],[s*(.079+i*.039),.667,.105-i*.031],
        [s*(.121+i*.062),.428+i*.017,.052-i*.048],.053,ink,i%2?'#69324b':'#9e494c',gilt)
    }
  }
  d.oval(jaw,[0,.003,.084],[.059,.024,.012],'#913845')
  d.rock(head,[0,.345,.258],[.028,.053,.019],gilt)
  return d.finish()
}

const builders: ReadonlyMap<string, () => THREE.Group> = new Map([
  ['owlbear', owlBear], ['chimera', chimera], ['manticore', manticore], ['wyvern', wyvern], ['basilisk', basilisk],
  ['couatl', couatl], ['displacer-beast', displacer], ['gorgon', gorgon], ['harpy', harpy],
])

export function buildAstohanChimeraFamily(slug: string): THREE.Group | null {
  return builders.get(slug)?.() ?? null
}
