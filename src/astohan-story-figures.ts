import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { dressVillager } from './astohan-villagers'
import type { Villager } from './astohan-village-tailor'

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

export function dressStoryNpc(root: THREE.Object3D, style: Villager, orientation: Orientation): void {
  const head = root.getObjectByName(orientation === 'glb' ? 'Head' : 'rig-head')
  const torso = root.getObjectByName(orientation === 'glb' ? 'spine_02' : 'rig-torso')
  if (!head || !torso) return
  dressVillager(root, style, orientation === 'procedural')
}
