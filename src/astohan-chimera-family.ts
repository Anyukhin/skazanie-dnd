import * as THREE from 'three'
import { sculptEye, type EyeShape } from './astohan-orbits'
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

function eyes(head: THREE.Group, x: number, y: number, z: number, size: number, dark: Paint, iris: Paint, kind: EyeShape) {
  for (const side of sides) sculptEye(head,[side*x,y,z],size,kind,'#'+iris.color.getHexString(),dark)
}

function paw(leg: THREE.Group, x: number, y: number, z: number, width: number, fur: Paint, claw: Paint) {
  mass(leg,'paw',[x,y,z],[width,.092,width*1.34],fur)
  for(const toe of [-1,0,1]){
    const center=x+toe*width*.55, reach=z+width*(.96-.19*Math.abs(toe))
    mass(leg,'toe',[center,y-.027,reach],[width*.41,.063,width*.6],fur)
    taperedTube(leg,'claw',[[center,y-.017,reach+width*.29],[center+toe*.011,y-.029,reach+width*.61],
      [center+toe*.019,y-.084,reach+width*.83]],width*.19,.002,claw)
  }
}

function buildQuadrupedLeg(leg: THREE.Group, side: number, hip: number, reach: number, width: number, fur: Paint, claw: Paint) {
  const rear=reach<0
  const knee:Vec3=[side*width*.45,-hip*.46,rear?.117:-.071]
  const ankle:Vec3=[side*width*.72,-hip+.112,reach]
  const hock:Vec3=[side*width*.69,-hip*.71,rear?-.136:-.021]
  mass(leg,'haunch',[knee[0]*.57,-hip*.15,knee[2]*.49],[width*1.07,hip*.41,width*1.28],fur,rear?-.26:.14)
  taperedTube(leg,'shin',[[0,0,0],knee,hock,ankle],width*.83,width*.49,fur)
  mass(leg,'hock',hock,[width*.69,width*.72,width*.74],fur)
  paw(leg,ankle[0],-hip+.1,reach+width*.28,width*.82,fur,claw)
}

function quadrupedLeg(torso: THREE.Group, side: number, joint: string, position: Vec3, reach: number, width: number, fur: Paint, claw: Paint) {
  const leg = addAstohanJoint(torso, 'leg-' + sideName(side) + '-' + joint, position)
  buildQuadrupedLeg(leg, side, position[1], reach, width, fur, claw)
}

function membraneWing(torso: THREE.Group, side: number, pos: Vec3, span: number, rise: number, sweep: number, skin: Paint, rib: Paint) {
  const wing=addAstohanJoint(torso,'wing-'+sideName(side),pos)
  const root: Vec3=[0,0,0], wrist: Vec3=[side*span*.49,rise*.89,.116]
  const fingers: Vec3[]=[[side*span,rise*1.04,-.174],[side*span*1.036,rise*.41,-sweep*.54],
    [side*span*.87,rise*.028,-sweep*.89],[side*span*.53,-.147,-sweep],
    [side*span*.14,-.27,-sweep*.75],root]
  const points:number[]=[],colors:number[]=[],uv:number[]=[],indices:number[]=[]
  const n=8
  const joint=new THREE.Vector3(...wrist)
  // Свободный край втянут между пальцами. У запястья сходятся лучевые
  // складки, вдоль костей просвечивают более тёмные полоски перепонки.
  for(let i=1;i<fingers.length;i++){
    const prev=new THREE.Vector3(...fingers[i-1]), end=new THREE.Vector3(...fingers[i])
    const offset=points.length/3
    for(let k=0;k<=n;k++)for(let j=0;j<=n;j++){
      const u=j/n,v=k/n,fold=Math.sin(u*Math.PI)
      const reach=v*(1-(.126+.019*i)*fold*v**3)
      const point=prev.clone().lerp(end,u).lerp(joint,1-reach)
      const arch=Math.sin(Math.PI*reach)
      point.y+=.057*span*arch*(1-.45*fold)
      point.z+=.099*span*fold*arch
      points.push(point.x,point.y,point.z)
      const shade=.55+.34*fold+.27*v+.093*Math.sin(20*u)*v
      colors.push(shade*(.91+.25*v),shade*(.57+.33*v),shade*(.72+.24*fold))
      uv.push(point.x+point.y*.39,point.y-point.z)
      if(!k||!j)continue
      const d=offset+k*(n+1)+j
      if(k>1)indices.push(d-n-2,d-1,d-n-1)
      indices.push(d-n-1,d-1,d)
    }
  }
  const geo=new THREE.BufferGeometry()
  geo.setAttribute('position',new THREE.Float32BufferAttribute(points,3))
  geo.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2))
  geo.setAttribute('color',new THREE.Float32BufferAttribute(colors,3))
  geo.setIndex(indices)
  geo.computeVertexNormals()
  skin.vertexColors=true
  skin.flatShading=false
  shape(wing,'membrane',geo,skin,root)
  const bone=paint('#ddbe8a')
  const elbow: Vec3=[side*span*.236,rise*.44,-.121]
  taperedTube(wing,'leading-edge',[root,elbow,wrist],.095,.044,rib)
  mass(wing,'wing-wrist',wrist,[.063,.059,.067],rib)
  for(const [i,end] of fingers.entries()) {
    const mid=joint.clone().lerp(new THREE.Vector3(...end),.49)
    mid.y+=.057*span
    taperedTube(wing,'wing-finger',[wrist,mid.toArray(),end],i===0?.054:.029,.009,rib)
    if(i===fingers.length-1)continue
    const base=mid.clone().lerp(new THREE.Vector3(...end),.85)
    const tip:Vec3=[end[0]+side*.023,end[1]-.041,end[2]-.048]
    taperedTube(wing,'wing-nail',[base.toArray(),end,tip],.021,.001,bone)
  }
  taperedTube(wing,'wrist-claw',[wrist,[wrist[0]+side*.052,wrist[1]+.098,.131],
    [wrist[0]+side*.027,wrist[1]+.176,.176]],.04,.001,bone)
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
  eyes(head, .19, .143, .429, .101, dark, honey, 'owl')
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
  eyes(lion, .102, .16, .408, .045, dark, ember, 'cat')
  for (const side of sides) mass(lion, 'round-ear', [side * .21, .30, .17], [.096, .099, .060], ocher)

  const goat = addAstohanJoint(torso, 'head-goat', [.49, 1.19, .50])
  taper(goat, 'goat-neck', [-.14, -.24, -.10], [0, .13, .11], .217, .19, horn)
  mass(goat, 'goat-face', [0, .10, .28], [.185, .256, .21], cream, -.38)
  mass(goat, 'goat-nose', [0, -.035, .433], [.113, .076, .078], horn)
  taper(goat, 'goat-beard', [0, -.08, .35], [0, -.30, .41], .095, 0, cream)
  eyes(goat, .106, .144, .424, .036, dark, ember, 'ungulate')
  for (const side of sides) {
    taperedTube(goat, 'goat-horn', [[side * .12, .28, .19], [side * .245, .43, .10], [side * .254, .56, -.01], [side * .17, .59, -.08]], .084, .005, horn)
  }

  const dragon = addAstohanJoint(torso, 'head', [0, 1.14, .27])
  taper(dragon, 'dragon-neck', [0, -.15, -.12], [0, .51, .22], .27, .164, rust)
  mass(dragon, 'dragon-skull', [0, .49, .30], [.223, .193, .23], rust)
  block(dragon, 'dragon-snout', [0, .47, .50], [.27, .14, .29], rust, -.13)
  eyes(dragon, .119, .535, .514, .044, dark, ember, 'drake')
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
  const cream = paint('#f2d5a2')
  const wingSkin = paint('#a96569')
  const orange = paint('#ffb34a')
  const dark = paint('#251b23')

  const coat='#af5836', burgundy='#5c2430', caramel='#cf854e', skin='#c48057'
  d.loft(torso,[[0,.723,-.951,.177,.169,burgundy],[0,.747,-.733,.395,.362,coat],
    [0,.761,-.462,.414,.329,caramel],[0,.783,-.231,.372,.287,coat],[0,.79,.023,.47,.394,coat],
    [0,.878,.256,.512,.486,burgundy],[0,.973,.489,.486,.453,'#76332c'],
    [0,1.043,.606,.313,.317,burgundy]],18)
  for (const side of sides) {
    quadrupedLeg(torso, side, 'front', [side * .32, .68, .43], .14, .18, copper, cream)
    quadrupedLeg(torso, side, 'rear', [side * .34, .63, -.56], -.15, .19, copper, cream)
    membraneWing(torso,side,[side*.354,1.036,-.052],1.028,.596,1.027,wingSkin,umber)
    for(let i=0;i<7;i++){
      const y=1.167-i*.069,x=.44-.014*i
      d.stroke(torso,[side*.264,y,.279],[side*x,y-.128,.358-i*.046],
        [side*(x+.129),y-.259,.21-i*.079],.088,burgundy,i%2?coat:'#803527',caramel)
    }
  }

  const head=addAstohanJoint(torso,'head',[0,1.078,.592])
  // Лицо старого хищника. Виски и выступающие скулы переходят в бакенбарды,
  // переносица остаётся человеческой, верхняя губа задрана над клыками.
  d.loft(head,[[0,-.181,.123,.252,.199,burgundy],[0,-.022,.146,.414,.286,'#743028'],
    [0,.151,.117,.417,.311,burgundy],[0,.315,.08,.374,.274,'#75342c'],
    [0,.447,.083,.237,.212,coat],[0,.516,.062,.123,.096,burgundy]],17)
  d.loft(head,[[0,-.049,.323,.114,.108,'#6b312b'],[0,.038,.34,.184,.119,skin],
    [0,.113,.296,.235,.159,caramel],[0,.177,.281,.209,.151,skin],
    [0,.251,.273,.221,.159,'#d4925d'],[0,.333,.244,.191,.132,coat],
    [0,.372,.202,.093,.069,burgundy]],16,0,[1,0,0],[0,1,0])
  eyes(head,.092,.158,.421,.052,dark,orange,'human')
  d.loft(head,[[0,.222,.405,.023,.027,coat],[0,.173,.437,.028,.03,caramel],
    [0,.101,.48,.034,.036,skin],[0,.079,.498,.047,.034,'#a04d38'],
    [0,.056,.485,.026,.022,'#55262a']],12)
  d.oval(head,[0,-.034,.368],[.146,.092,.117],'#351727')
  const jaw=addAstohanJoint(head,'jaw',[0,.019,.258])
  d.loft(jaw,[[0,-.039,.044,.127,.067,coat],[0,-.109,.121,.136,.061,'#9b4a32'],
    [0,-.138,.192,.086,.049,skin],[0,-.126,.223,.038,.031,caramel]],12)
  d.oval(jaw,[0,-.083,.174],[.139,.032,.064],'#783039')
  for(const s of sides){
    d.loft(head,[[s*.122,.19,.138,.101,.069,burgundy],[s*.244,.22,.176,.093,.041,coat],
      [s*.364,.301,.103,.057,.032,caramel],[s*.43,.405,.025,.002,.003,burgundy]],9,.134,[0,1,0])
    d.stroke(head,[s*.234,.21,.203],[s*.319,.274,.197],[s*.381,.353,.094],.036,ink,'#7f3540','#b57544')
    d.stroke(head,[s*.014,.18,.441],[s*.092,.212,.436],[s*.204,.237,.346],.034,'#a95b37',caramel,coat)
    d.stroke(head,[s*.014,.189,.444],[s*.118,.221,.442],[s*.207,.274,.358],.016,burgundy,'#602b29',burgundy)
    d.stroke(head,[s*.031,.21,.423],[s*.047,.262,.438],[s*.033,.289,.409],.008,coat,'#99412f',caramel)
    d.stroke(head,[s*.191,.17,.323],[s*.186,.104,.399],[s*.093,.024,.432],.052,coat,caramel,skin)
    d.stroke(head,[s*.064,.117,.429],[s*.147,.118,.414],[s*.208,.149,.346],.013,'#8e4838','#88382c',caramel)
    d.oval(head,[s*.038,.076,.487],[.032,.023,.029],coat)
    d.oval(head,[s*.035,.066,.511],[.016,.009,.009],'#411e24')
    d.loft(head,[[s*.014,.041,.455,.027,.039,skin],[s*.069,.042,.453,.039,.037,caramel],
      [s*.119,.031,.436,.034,.033,'#9e4f37'],[s*.157,.002,.391,.021,.017,burgundy]],10,.13,[0,1,0])
    d.stroke(head,[s*.033,.063,.47],[s*.088,.052,.494],[s*.193,-.043,.392],.019,burgundy,coat,caramel)
    for(let i=0;i<6;i++) {
      const x=s*(.013+i*.023),z=.485-.0021*i*i,r=i===3?.021:.012
      const length=i===3?.106:.031+.011*Math.sin(2*i)
      d.loft(head,[[x,.022,z-.014,r,r,'#7e3828'],[x,.009,z,r*.95,r*.86,'#e1ba7a'],
        [x*.981,-length*.61,z+.008,r*.61,r*.53,chalk],[x*.86,-length,z-.003,.001,.001,'#fff2c4']],7)
      d.loft(jaw,[[x,-.099,z-.265,.013,.013,'#983c37'],[x,-.067,z-.259,.011,.01,chalk],
        [x*.93,i===4?-.021:-.047,z-.253,.002,.002,'#f1d7a4']],7)
    }
    for(let i=0;i<8;i++){
      d.stroke(head,[s*.177,.173-i*.031,.278],[s*(.238+.027*Math.sin(i)),.152-i*.043,.33],
        [s*(.34-.022*i),.061-i*.061,.339-.033*Math.cos(i)],.057,burgundy,i%2?'#7b2c26':coat,caramel)
    }
  }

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
    for(let i=0;i<3;i++) {
      d.stroke(jaw,[s*.016,-.16,.192],[s*(.035+i*.036),-.197,.203],
        [s*(.06+i*.048),-.332+.036*i,.109],.041,burgundy,'#723026','#b76236')
      d.stroke(tail,[.55+s*.044,.812,-.06+i*.137],[.55+s*.122,.873,-.029+i*.137],
        [.55+s*.207,.907,.049+i*.151],.049,'#943731','#e48644',chalk)
    }
  }
  for(let i=0;i<5;i++){
    const t=i*.18,x=.181+.349*t,y=.129+.742*t,z=-.36-.095*Math.sin(4*t)
    d.stroke(tail,[x-.037,y,z],[x+.053,y+.094,z-.053],
      [x+.112,y+.21,z-.166],.044,burgundy,caramel,chalk)
  }
  d.stroke(jaw,[0,-.147,.161],[0,-.227,.182],[0,-.392,.103],.077,ink,'#6b2126','#d4763b')
  return d.finish()
}

function wyvern() {
  const root = base('wyvern')
  const d = carving(root, .83, .47, true)
  const torso = addAstohanJoint(root, 'torso')
  const charcoal = paint('#2d3443')
  const velvet = paint('#a26575')
  const pearl = paint('#c0b0a2')
  const gold = paint('#f2ad5a')
  const dark = paint('#2b1d28')

  const slate='#505c71',deep='#273345',scale='#69778a',shell='#bc9d8e',red='#843753'
  d.loft(torso,[[0,.771,-.773,.186,.159,deep],[0,.801,-.546,.304,.301,slate],
    [0,.879,-.312,.391,.404,scale],[0,.959,-.046,.438,.437,slate],
    [0,1.034,.183,.367,.321,deep],[0,1.184,.294,.258,.276,slate],
    [0,1.354,.353,.197,.191,scale],[0,1.522,.493,.16,.169,deep]],17,.063)
  for(let i=0;i<9;i++){
    const t=i/8,z=.291+.314*Math.sin(t*1.713),y=.708+t*.678,w=.191+.046*Math.sin(t*4.9)
    d.loft(torso,[[0,y-.045,z-.057,w*.74,.067,deep],[0,y,z,w,.071,'#a38680'],
      [0,y+.045,z+.009,w*.96,.059,shell],[0,y+.072,z-.033,w*.71,.043,'#ad918c']],11,.107)
  }
  for (const side of sides) {
    const leg = addAstohanJoint(torso, sideName(side) + 'Leg', [side * .29, .81, -.10])
    d.loft(leg,[[0,.145,-.079,.089,.083,deep],[side*.054,.048,.009,.169,.145,scale],
      [side*.091,-.128,.074,.181,.174,slate],[side*.113,-.263,.173,.124,.136,deep],
      [side*.102,-.344,.122,.105,.113,scale],[side*.113,-.48,-.013,.079,.086,deep],
      [side*.136,-.564,-.035,.069,.074,slate],[side*.162,-.663,.079,.059,.069,scale],
      [side*.172,-.722,.174,.071,.091,slate]],12,.053,[1,0,0],[0,-1,0])
    d.oval(leg,[side*.17,-.719,.168],[.131,.064,.136],slate)
    for(let j=-1;j<=1;j++){
      const x=side*.17+j*.087,z=.331-.048*Math.abs(j)
      d.loft(leg,[[side*.17+j*.054,-.704,.168,.044,.055,deep],[x,-.741,z-.067,.056,.049,scale],
        [x+j*.017,-.729,z,.042,.042,slate],[x+j*.033,-.742,z+.047,.028,.032,shell],
        [x+j*.039,-.807,z+.108,.002,.001,chalk]],9)
      d.stroke(leg,[side*.08,-.059+j*.066,-.019],[side*.211,-.096+j*.068,.025],
        [side*.302,-.083+j*.069,-.143],.058,deep,slate,j===1?shell:scale)
    }
    for(let j=0;j<4;j++) {
      const t=j*.039
      d.loft(leg,[[side*.121,-.522-t,-.026+.76*t,.067,.053,deep],
        [side*(.139+t*.18),-.547-t,.029+t,.076,.057,scale],
        [side*.159,-.56-t,.041+t,.058,.052,slate]],9,.08)
    }
    membraneWing(torso,side,[side*.266,1.137,-.047],1.136,.773,.921,velvet,charcoal)
  }

  const head = addAstohanJoint(torso, 'head', [0, 1.48, .48])
  d.loft(head,[[0,.07,-.153,.14,.123,deep],[0,.097,-.011,.218,.193,scale],
    [0,.093,.132,.224,.165,slate],[0,.038,.257,.185,.103,deep],
    [0,.021,.372,.128,.081,slate],[0,.023,.483,.141,.073,scale],
    [0,.014,.551,.113,.063,deep],[0,-.031,.607,.045,.032,slate]],16,.154,[1,0,0],[0,0,1])
  eyes(head,.15,.118,.232,.054,dark,gold,'drake')
  const jaw=addAstohanJoint(head,'jaw',[0,-.027,.149])
  d.loft(jaw,[[0,0,-.082,.159,.079,deep],[0,-.044,.086,.164,.083,slate],
    [0,-.076,.234,.112,.046,scale],[0,-.079,.344,.111,.044,slate],[0,-.068,.417,.047,.034,deep]],12)
  d.oval(jaw,[0,-.043,.238],[.111,.036,.159],'#753447')
  for(const s of sides) {
    d.loft(head,[[s*.069,.166,.126,.069,.061,deep],[s*.128,.219,.039,.079,.071,scale],
      [s*.182,.285,-.058,.064,.059,shell],[s*.229,.337,-.185,.047,.039,'#d7c6a9'],
      [s*.263,.341,-.297,.024,.021,'#a4826b'],[s*.291,.314,-.386,.002,.003,deep]],10,.13)
    for(let i=0;i<4;i++){
      const t=i*.044
      d.loft(head,[[s*(.122+t*.78),.19+t*.64,.034-t*1.53,.059-t*.19,.053-t*.18,deep],
        [s*(.146+t*.78),.224+t*.72,.012-t*1.53,.077-t*.23,.071-t*.22,shell],
        [s*(.157+t*.78),.242+t*.76,-.011-t*1.53,.067-t*.21,.059-t*.21,slate]],9)
    }
    d.stroke(head,[s*.077,.128,.258],[s*.157,.181,.204],[s*.262,.215,.012],.047,deep,scale,shell)
    d.stroke(head,[s*.193,.055,.181],[s*.232,.021,.141],[s*.334,-.057,-.094],.067,deep,scale,shell)
    d.stroke(jaw,[s*.107,-.038,.052],[s*.178,-.084,.03],[s*.186,-.177,-.081],.038,deep,slate,shell)
    for(let i=0;i<3;i++) {
      const z=.126+i*.091,x=.14-i*.012
      d.loft(jaw,[[s*x,-.086,z,.02,.018,slate],[s*x,-.046,z+.009,.017,.012,shell],
        [s*(x-.008),i===2?.013:-.012,z+.018,.001,.002,chalk]],7)
    }
  }

  const tail = addAstohanJoint(torso, 'tail', [0, .86, -.64])
  const spine:Vec3[]=[[0,0,0],[-.24,-.19,-.31],[-.49,-.12,-.63],[-.73,.09,-.8]]
  taperedTube(tail,'whip-tail',spine,.147,.068,paint(slate))
  const arc=new THREE.CatmullRomCurve3(spine.map(p=>new THREE.Vector3(...p)))
  const tip = addAstohanJoint(tail, 'tail-sting', [-.73, .09, -.80])
  taperedTube(tip, 'arced-tip', [[0, 0, 0], [-.18, .22, .01], [-.25, .42, .10]], .076, .084, charcoal)
  const stinger=taperedTube(tip,'hooked-stinger',[[-.25,.42,.1],[-.275,.49,.221],[-.259,.452,.354],[-.219,.361,.422]],.105,.001,pearl)
  stinger.material.flatShading=false
  for(let i=0;i<7;i++){
    const t=i/6,{x,y,z}=arc.getPoint(t)
    d.stroke(tail,[x,y,z],[x-.034,y+.121-.048*t,z-.052],[x-.11,y+.236-.068*t,z-.148],.044,deep,red,shell)
    d.stroke(tip,[-.212+.114*Math.cos(t*2),.247+t*.154,.067],[-.24,.298+t*.167,.061],
      [-.351,.294+t*.236,-.035],.027,deep,slate,shell)
  }
  for(const s of sides) {
    d.stroke(head,[s*.047,.13,.282],[s*.137,.181,.254],[s*.241,.254,.077],.036,ink,'#8f5e73','#d39462')
    d.oval(head,[s*.074,.077,.496],[.024,.012,.029],ink)
    d.stroke(head,[s*.059,.069,.446],[s*.089,.093,.489],[s*.079,.062,.543],.016,deep,scale,deep)
    for(let i=0;i<4;i++) {
      d.stroke(head,[s*.127,.163-i*.038,.103],[s*.223,.191-i*.066,.054],[s*.356,.274-i*.125,-.124],
        .062,ink,i%2?'#5e4466':'#8d4361','#da8465')
      const x=s*(.098+i*.012),z=.492-i*.06
      d.loft(head,[[x,-.017,z,.022,.021,'#54343d'],[x,-.049,z+.008,.017,.014,shell],
        [x*.92,i===1?-.144:-.092,z-.017,.001,.001,chalk]],8)
    }
    for(let i=0;i<8;i++) {
      const t=i/7, x=.149+.214*t,y=1.41-.386*t,z=.414-.391*t*t
      d.stroke(torso,[s*x*.74,y+.031,z+.077],[s*x,y,z],
        [s*(x+.088),y-.107,z-.124],.059,deep,i%2?slate:scale,'#86888a')
      d.stroke(torso,[s*x*.59,y+.057,z-.097],[s*x*.82,y+.083,z-.153],
        [s*x,y+.151,z-.283],.047,deep,i%2?red:slate,'#c77364')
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
  eyes(head, .178, .114, .425, .061, dark, citron, 'lizard')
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
  eyes(head, .115, .098, .314, .046, dark, vermilion, 'snake')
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
  eyes(head, .133, .108, .391, .057, dark, eye, 'fox')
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
  eyes(head, .162, .121, .33, .054, dark, eye, 'bull')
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
  eyes(head, .087, .241, .284, .038, hair, horn, 'human')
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
