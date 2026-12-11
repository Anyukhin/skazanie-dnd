import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'

type StoryStyle = 'lomar' | 'lars' | 'toban' | 'gedrik' | 'trent'
type Orientation = 'glb' | 'procedural'
type Point = [x: number, y: number, z: number]
type FabricRing = [height: number, width: number, depth: number, opening: number]

function colorPart(geometry: THREE.BufferGeometry, tint: string) {
  const color = new THREE.Color(tint)
  const count = geometry.getAttribute('position').count
  const colors = new Float32Array(count * 3)
  for (let index = 0; index < count; index++) color.toArray(colors, index * 3)
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3))
  return geometry
}

function oval(at: Point, size: Point, color: string) {
  return colorPart(new THREE.SphereGeometry(1, 10, 7).scale(...size).translate(...at), color)
}

function beam(from: Point, to: Point, base: number, tip: number, tint: string, sides = 7) {
  const start = new THREE.Vector3(...from), end = new THREE.Vector3(...to)
  const direction = end.clone().sub(start)
  const center = start.lerp(end, .5)
  const rotation = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction.clone().normalize())
  const matrix = new THREE.Matrix4().compose(center, rotation, new THREE.Vector3(1, 1, 1))
  return colorPart(new THREE.CylinderGeometry(tip, base, direction.length(), sides).applyMatrix4(matrix), tint)
}

function tube(points: Point[], radius: number, sections = 2 * points.length) {
  const path = new THREE.CatmullRomCurve3(points.map((point) => new THREE.Vector3(...point)))
  return new THREE.TubeGeometry(path, sections, radius, 6, false)
}

function surface(positions: number[], colors: number[], indices: number[]) {
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3))
  geometry.setIndex(indices)
  geometry.computeVertexNormals()
  return geometry
}

/** Открытая спереди поверхность. Оторочка и складки входят в ту же сетку. */
function fabric(rings: FabricRing[], tint: string, trim: string, edge = 1, folds = .075) {
  const positions: number[] = [], colors: number[] = [], indices: number[] = []
  const base = new THREE.Color(tint), lining = new THREE.Color(trim)
  const columns = 32
  for (const [row, [y, width, depth, opening]] of rings.entries()) {
    for (let column = 0; column <= columns; column++) {
      const angle = opening + (2 * Math.PI - 2 * opening) * column / columns
      const crease = Math.cos(9 * angle + row * .26)
      const radius = 1 + folds * crease
      positions.push(width * radius * Math.sin(angle), y, depth * radius * Math.cos(angle))
      const color = Math.min(column, columns - column) < edge ? lining : base
      color.toArray(colors, colors.length)
      for (let component = colors.length - 3; component < colors.length; component++) colors[component] *= .88 + .12 * crease
      if (row && column) {
        const a = row * (columns + 1) + column, b = a - columns - 1
        indices.push(a - 1, b, b - 1, a - 1, a, b)
      }
    }
  }
  return surface(positions, colors, indices)
}

function detail(parent: THREE.Object3D, name: string, parts: THREE.BufferGeometry[], options: THREE.MeshStandardMaterialParameters = {}) {
  // Грани одного костюма на одной кости отрисовываются одним мешем.
  for (const geometry of parts) {
    geometry.deleteAttribute('uv')
    if (!geometry.index) {
      geometry.setIndex(Array.from({ length: geometry.getAttribute('position').count }, (_, index) => index))
    }
  }
  const geometry = parts.length === 1 ? parts[0] : mergeGeometries(parts)!
  if (parts.length > 1) for (const part of parts) part.dispose()
  const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({
    vertexColors: true, roughness: .83, side: THREE.DoubleSide, ...options,
  }))
  mesh.name = 'astohan-npc-' + name
  mesh.castShadow = true
  mesh.receiveShadow = true
  mesh.userData.board3dPickable = false
  parent.add(mesh)
  return mesh
}

function hide(root: THREE.Object3D, names: RegExp) {
  root.traverse((node) => { if ((node as THREE.Mesh).isMesh && names.test(node.name)) node.visible = false })
}

function tint(root: THREE.Object3D, names: RegExp, pigment: string, gain = 1) {
  root.traverse((node) => {
    const mesh = node as THREE.Mesh
    if (!mesh.isMesh || !names.test(node.name)) return
    const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material]
    // Общий материал основы сохраняет тот же оттенок на лице и руках или одежде.
    for (const material of materials) {
      if (material instanceof THREE.MeshStandardMaterial) {
        material.color.set(pigment).multiplyScalar(gain)
      }
    }
  })
}

function onHead(head: THREE.Object3D, name: string, pieces: THREE.BufferGeometry[], orientation: Orientation) {
  const mesh = detail(head, name, pieces)
  if (orientation === 'procedural') {
    // У встроенного лица начало координат в центре головы, у GLB у шеи.
    mesh.position.y = -.135
    mesh.scale.set(1.47, 1.14, 1.39)
    mesh.rotation.y = Math.PI
  }
  return mesh
}

function onTorso(torso: THREE.Object3D, name: string, pieces: THREE.BufferGeometry[], orientation: Orientation) {
  const mesh = detail(torso, name, pieces)
  if (orientation === 'procedural') {
    mesh.position.y = -.027
    mesh.scale.set(1.14, .78, 1.37)
    mesh.rotation.y = Math.PI
  }
  return mesh
}

const STOCK_HAIR = /^(?:Hair_.*|.+_Head_Hood|Mage_Hat|mage-hood(?:-band)?|rogue-hood|helmet(?:-rim|-crest)?)$/u

function lomar(root: THREE.Object3D, head: THREE.Object3D, torso: THREE.Object3D, orientation: Orientation) {
  hide(root, STOCK_HAIR)
  hide(root, /(?:^spell-focus$|^Male_Ranger_Body_Belt_|^Mage_Cape$)/u)
  if (orientation === 'glb') {
    tint(root, /(?:Head_Face|^Male_Ranger_Arms_2$)/u, '#e8f4ff', 1.42)
  } else tint(root, /^head-shape$/u, '#e1c7b7')
  tint(root, /^(?:Male_Ranger_Body|mage-robe|torso-armor|torso-panel)$/u, '#2b5d60')
  const hair = fabric([
    [.232, .014, .025, 0], [.211, .071, .078, 0], [.166, .104, .108, .72],
    [.105, .11, .111, 1.16], [.025, .115, .104, 1.20],
    [-.10, .104, .098, 1.29], [-.22, .082, .089, 1.50],
  ], '#1e232c', '#343040', 2, .054)
  onHead(head, 'lomar-long-hair', [
    hair,
    oval([-.087, -.053, .045], [.030, .142, .037], '#262831'),
    oval([.087, -.073, .036], [.026, .14, .036], '#181c23'),
  ], orientation)

  const bronze = '#bd8952'
  const robe = fabric([
    [.38, .11, .103, .37], [.30, .195, .139, .41], [.24, .249, .156, .46],
    [.055, .218, .182, .29], [-.178, .182, .173, .18],
    [-.414, .235, .197, .30], [-.68, .313, .219, .48], [-.710, .318, .226, .61],
  ], '#21494f', bronze, 2)
  const clasp = new THREE.OctahedronGeometry(.034).scale(1, 1, .37).translate(0, .225, .168)
  onTorso(torso, 'lomar-bronze-robe', [robe, colorPart(clasp, bronze)], orientation)
}

function lars(root: THREE.Object3D, head: THREE.Object3D, torso: THREE.Object3D, orientation: Orientation) {
  hide(root, STOCK_HAIR)
  hide(root, /(?:_Pauldron|_Bracer|^quiver$|^rogue-scarf$|^torso-panel$)/u)
  const closeHair = fabric([
    [.230, .008, .019, 0], [.214, .068, .078, 0], [.172, .096, .104, .54],
    [.123, .1, .104, 1.12], [.081, .093, .094, 1.56],
  ], '#332a24', '#4d392e', 1)
  const copper = colorPart(new THREE.TorusGeometry(.025, .006, 6, 12)
    .rotateY(.65).translate(-.095, .055, .014), '#c58a43')
  onHead(head, 'lars-copper-earring', [closeHair, copper], orientation)

  const vest = fabric([
    [.325, .112, .086, .50], [.256, .181, .148, .62], [.183, .196, .162, .65],
    [-.115, .156, .150, .20], [-.180, .157, .155, .31],
  ], '#544136', '#9f7850', 2, .034)
  onTorso(torso, 'lars-river-vest', [vest], orientation)

  const coil: Point[] = [[-.194, .103, .086], [-.253, .033, .111]]
  for (let step = 0; step <= 64; step++) {
    const angle = step / 64 * Math.PI * 8
    const radius = .092 - .027 * step / 64
    coil.push([-.249 + radius * Math.sin(angle) + .042 * Math.cos(angle),
      -.082 + radius * 1.31 * Math.cos(angle), .127 + step * .00084 + .041 * Math.sin(angle)])
  }
  coil.push([-.210, -.029, .21], [-.254, -.166, .206], [-.208, -.255, .176])
  const hip = root.getObjectByName(orientation === 'glb' ? 'pelvis' : 'rig-pelvis') ?? torso
  const rope = detail(hip, 'mooring-rope', [colorPart(tube(coil, .013, 56), '#c5a978')])
  if (orientation === 'procedural') rope.rotation.y = Math.PI
}

/** Выпуклый льняной передник. Неровные пятна муки запечены в цвет вершин. */
function apron() {
  const rings: [y: number, width: number, depth: number][] = [
    [.226, .110, .159], [.187, .113, .177], [.073, .135, .211], [-.085, .200, .222],
    [-.183, .223, .243], [-.305, .218, .242], [-.46, .230, .227], [-.604, .236, .208],
  ]
  const positions: number[] = [], colors: number[] = [], indices: number[] = []
  const linen = new THREE.Color('#d1be97'), flour = new THREE.Color('#eee5ce')
  const columns = 14
  for (const [row, [y, width, depth]] of rings.entries()) {
    for (let column = 0; column <= columns; column++) {
      const u = 2 * column / columns - 1
      const fold = Math.cos(16 * u + row * .31)
      positions.push(u * width, y + .012 * u * fold, depth - .06 * u * u + .006 * fold)
      const dust = .39 + .25 * Math.cos(3 * u - row * .7) + .23 * Math.sin(row * 2.7 + column * 6.9)
      linen.clone().lerp(flour, dust).multiplyScalar(.93 + .07 * fold).toArray(colors, colors.length)
      if (row && column) {
        const a = row * (columns + 1) + column, b = a - columns - 1
        indices.push(a - 1, a, b, a - 1, b, b - 1)
      }
    }
  }
  return surface(positions, colors, indices)
}

function toban(root: THREE.Object3D, head: THREE.Object3D, torso: THREE.Object3D, orientation: Orientation) {
  hide(root, STOCK_HAIR)
  hide(root, /^torso-panel$/u)
  tint(root, /^(?:Male_Peasant_Body|Body|torso-armor)$/u, '#a49a79')
  if (orientation === 'procedural') {
    const coat = root.getObjectByName('torso-armor')
    if (coat) coat.scale.x *= 1.22
    for (const name of ['left-shoulder', 'right-shoulder']) {
      const shoulder = root.getObjectByName(name)
      if (shoulder) shoulder.scale.x *= 1.32
    }
  }
  const cap = colorPart(new THREE.SphereGeometry(1, 16, 6, 0, Math.PI * 2, 0, Math.PI * .56)
    .scale(.121, .089, .122).translate(0, .167, .005), '#e2d7ba')
  const capBand = colorPart(new THREE.TorusGeometry(.108, .014, 6, 16).rotateX(Math.PI / 2)
    .scale(1.04, 1, 1.07).translate(0, .160, .005), '#a99a7d')
  onHead(head, 'miller-cap', [cap, capBand], orientation)
  onTorso(torso, 'miller-apron', [
    apron(),
    beam([-.093, .208, .157], [-.081, .354, .097], .018, .014, '#d4c9a9', 5),
    beam([.096, .208, .157], [.080, .354, .097], .018, .014, '#d4c9a9', 5),
    beam([-.093, -.235, .240], [.086, -.241, .244], .012, .011, '#ab966e', 5),
  ], orientation)
}

/** Обычный житель получает костюм по открытой роли. Сведения из лавки,
 * инвентаря, идентификатора и других скрытых данных сюда не передаются. */
export function dressTradeNpc(root: THREE.Object3D, role: string, orientation: Orientation) {
  const words = role.toLocaleLowerCase('ru').replace(/[^\p{L}]+/gu, ' ').trim()
  const innkeeper = /(?:^| )(?:трактирщик|трактирщица|корчмарь|корчмарка|хозя(?:ин|йка) (?:таверны|трактира)|innkeeper|tavern keeper)(?: |$)/u.test(words)
  const merchant = /(?:^| )(?:торговец|торговка|купец|купчиха|лавочник|лавочница|merchant|trader|shopkeeper)(?: |$)/u.test(words)
  if (!innkeeper && !merchant) return
  const head = root.getObjectByName(orientation === 'glb' ? 'Head' : 'rig-head')
  const torso = root.getObjectByName(orientation === 'glb' ? 'spine_02' : 'rig-torso')
  if (!head || !torso) return
  if (orientation === 'procedural') hide(root, /^(?:helmet(?:-rim|-crest)?|torso-panel)$/u)
  if (innkeeper) {
    // Льняной передник с завязками и широким карманом поверх винного жилета.
    const linen = '#fff2cd'
    onTorso(torso, 'innkeeper-apron', [
      fabric([
        [.33, .115, .103, .38], [.26, .209, .154, .55], [.15, .231, .17, .56],
        [-.18, .207, .185, .32], [-.27, .211, .184, .44],
      ], '#922f22', '#d48549'),
      apron(),
      ...[-1, 1].map(side => beam([side * .092, .207, .17], [side * .085, .353, .10], .02, .014, linen)),
      colorPart(tube([[-.185, -.15, .20], [0, -.15, .251], [.185, -.15, .20]], .023), '#e4ce9f'),
      colorPart(new THREE.BoxGeometry(.215, .12, .02).translate(0, -.34, .249), linen),
      beam([-.11, -.288, .265], [.11, -.288, .265], .008, .008, '#a24b34'),
    ], orientation)
    return
  }
  // Широкие поля шляпы и контрастная кайма читаются сверху. Ремень с
  // сумкой и плащ движутся вместе с грудной костью в поворотах и на шаге.
  const wool = '#175a5b', trim = '#e9b65b', leather = '#9b4e23'
  onHead(head, 'merchant-hat', [
    colorPart(new THREE.CylinderGeometry(.206, .215, .019, 18).translate(0, .176, 0), '#123e42'),
    colorPart(new THREE.CylinderGeometry(.103, .134, .116, 14).translate(0, .234, 0), wool),
    colorPart(new THREE.CylinderGeometry(.132, .137, .025, 14).translate(0, .201, 0), trim),
  ], orientation)
  onTorso(torso, 'merchant-cloak', [
    fabric([
      [.359, .128, .116, .28], [.29, .223, .159, .39], [.206, .292, .195, .57],
      [.11, .309, .219, .87], [-.205, .287, .225, 1.05], [-.54, .335, .277, 1.19], [-.595, .34, .28, 1.24],
    ], wool, trim, 2, .055),
    oval([0, .27, .169], [.04, .046, .023], trim),
  ], orientation)
  onTorso(torso, 'merchant-satchel', [
    colorPart(tube([[-.166, .315, .112], [-.112, .185, .191], [.078, -.015, .221], [.211, -.201, .19]], .021), leather),
    colorPart(new THREE.BoxGeometry(.227, .173, .106).translate(.199, -.261, .177), '#66351d'),
    colorPart(new THREE.BoxGeometry(.234, .102, .038).translate(.199, -.226, .229), leather),
    oval([.199, -.262, .251], [.026, .028, .012], trim),
  ], orientation)
}

function gedrik(root: THREE.Object3D, head: THREE.Object3D, torso: THREE.Object3D, orientation: Orientation) {
  hide(root, STOCK_HAIR)
  hide(root, /^torso-panel$/u)
  const grey = '#aaa59a'
  const hair = fabric([
    [.226, .009, .015, 0], [.216, .067, .077, 0], [.171, .095, .104, .70],
    [.107, .103, .103, 1.30], [.049, .094, .079, 1.77],
  ], grey, '#ccc6b6', 2)
  const scar = tube([[-.065, .002, .089], [-.013, -.021, .090], [.047, -.042, .067], [.08, -.067, .047]], .009)
  onHead(head, 'gedrik-grey-hair', [
    hair, oval([-.086, .074, .024], [.020, .057, .027], grey),
    oval([.086, .069, .025], [.019, .052, .027], grey), colorPart(scar, '#884f42'),
  ], orientation)

  const steel = '#687678', dark = '#485153'
  onTorso(torso, 'steel-cuirass', [
    oval([0, .134, .098], [.196, .185, .112], steel),
    oval([-.195, .235, -.004], [.108, .079, .145], dark),
    oval([.196, .218, -.014], [.093, .069, .118], dark),
    oval([0, -.028, .13], [.171, .043, .061], '#596264'),
    oval([0, -.101, .126], [.154, .040, .054], dark),
    beam([-.15, .218, .133], [.112, -.049, .167], .022, .022, '#9c764a', 6),
  ], orientation)
  const arm = root.getObjectByName(orientation === 'glb' ? 'lowerarm_r' : 'rig-rightArm')
  if (!arm) return
  const fieldCuff = detail(arm, 'gedrik-field-cuff', [
    colorPart(new THREE.CylinderGeometry(.062, .059, .101, 9), '#8f6644'),
    colorPart(new THREE.CylinderGeometry(.066, .066, .022, 9).translate(0, -.037, 0), '#bd8f53'),
    colorPart(new THREE.CylinderGeometry(.066, .065, .022, 9).translate(0, .036, 0), '#4c4441'),
    oval([.021, -.006, .053], [.048, .029, .022], '#ba945a'),
  ])
  fieldCuff.position.y = orientation === 'glb' ? .172 : -.353
}

function trent(root: THREE.Object3D, orientation: Orientation) {
  const trunk = root.getObjectByName('elder-tree-face')
  if (!trunk) return
  // У исходной коры лицо в +Z, в отличие от процедурных гуманоидов.
  // Ветви и смола поворачиваются тем же узлом, что и лицо.
  if (orientation === 'procedural') trunk.rotateY(Math.PI)
  const wood = '#624430', oldWood = '#856244', cut = '#b49361'
  detail(trunk, 'trent-bark-shoulders', [
    beam([-.24, 1.39, .048], [-.54, 1.48, -.04], .20, .149, wood),
    beam([-.54, 1.48, -.04], [-.75, 1.79, -.005], .149, .082, oldWood),
    beam([-.75, 1.79, -.005], [-.83, 2.15, .065], .084, .018, wood),
    beam([-.73, 1.78, -.005], [-.56, 2.11, -.132], .067, .009, oldWood),
    beam([-.55, 1.47, -.01], [-.93, 1.38, .12], .097, .017, cut),
    beam([.26, 1.468, .049], [.54, 1.47, -.039], .195, .141, wood),
    beam([.54, 1.47, -.039], [.77, 1.17, .035], .141, .087, oldWood),
    beam([.77, 1.17, .035], [.65, .808, .21], .088, .018, wood),
    beam([.64, 1.348, .01], [.967, 1.44, .027], .079, .011, oldWood),
    beam([.52, 1.47, -.065], [.72, 1.77, -.17], .098, .018, oldWood),
    beam([-.15, 2.06, -.14], [-.43, 2.25, -.15], .125, .073, wood),
    beam([-.43, 2.25, -.15], [-.68, 2.39, -.16], .076, .013, oldWood),
    beam([.21, 2.02, -.132], [.49, 2.22, -.143], .11, .061, oldWood),
    beam([.48, 2.21, -.14], [.66, 2.35, -.04], .061, .011, wood),
    oval([-.36, 2.21, -.09], [.18, .054, .115], '#677044'),
    oval([.49, 2.232, -.15], [.126, .050, .095], '#626b3a'),
    beam([-.08, .89, .02], [-.63, .730, .24], .137, .009, wood),
    beam([.05, .91, .036], [.52, .719, .34], .135, .015, oldWood),
    beam([.06, .864, -.02], [.26, .72, -.43], .102, .011, wood),
  ])
  const resin = '#efbc55', knot = '#3a2b20'
  detail(trunk, 'trent-resin-face', [
    oval([-.174, 1.745, .490], [.090, .048, .038], knot),
    oval([.180, 1.753, .494], [.090, .048, .038], knot),
    oval([-.173, 1.754, .524], [.051, .026, .023], resin),
    oval([.178, 1.763, .526], [.049, .027, .022], resin),
    colorPart(tube([[-.25, 1.682, .464], [-.22, 1.618, .471], [-.243, 1.546, .450]], .014), '#d39348'),
    colorPart(tube([[.246, 1.690, .470], [.237, 1.623, .466], [.251, 1.575, .445]], .010), '#d39348'),
  ], { roughness: .55, emissive: '#684112', emissiveIntensity: .07 })
}

export function dressStoryNpc(root: THREE.Object3D, style: StoryStyle, orientation: Orientation): void {
  if (style === 'trent') return trent(root, orientation)
  const head = root.getObjectByName(orientation === 'glb' ? 'Head' : 'rig-head')
  const torso = root.getObjectByName(orientation === 'glb' ? 'spine_02' : 'rig-torso')
  if (!head || !torso) return
  const dress = { lomar, lars, toban, gedrik }[style]
  dress(root, head, torso, orientation)
}
