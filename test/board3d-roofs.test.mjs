import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { compileClientModules, repositoryRoot as root } from './kit/client-ts.mjs'
import test from 'node:test'

import { addZone, cellAt as serverCellAt, createTacticalMap, serializeTacticalMap, setCell, setEdge } from '../server/tactical-map.mjs'
import { buildThemedScene } from '../server/scene-themes.mjs'
import { publicTacticalMapWithHashFor } from '../server/viewer-projection.mjs'

const build = await compileClientModules([
  'src/board3d-roofs.ts', 'src/board3d-scene.ts', 'src/tactical-map-client.ts', 'src/board-render.ts',
])
const [roofs3d, scene3d, mapClient, render] = build.modules
const THREE = await import('three')

function mapFor({ theme = 'building', levelIndex = 0, hidden = null, seed = `roof-${theme}` } = {}) {
  const map = createTacticalMap({ width: 8, height: 7, seed, theme, levelIndex })
  addZone(map, { id: 'room', kind: 'interior', material: theme === 'crypt' ? 'stone' : 'wood', lightLevel: 'dim', floorDirection: 'horizontal', label: 'Комната' })
  addZone(map, { id: 'walls', kind: 'interior', material: 'stone', lightLevel: 'dark', floorDirection: 'horizontal', label: '' })
  for (let y = 0; y < map.height; y += 1) for (let x = 0; x < map.width; x += 1) {
    setCell(map, x, y, { passable: false, material: 'stone', zone: 'walls', revealed: false })
  }
  for (let y = 1; y <= 5; y += 1) for (let x = 1; x <= 6; x += 1) {
    const isHidden = hidden?.x === x && hidden?.y === y
    setCell(map, x, y, { passable: true, material: theme === 'crypt' ? 'stone' : 'wood', zone: 'room', revealed: !isHidden })
  }
  for (let x = 1; x <= 6; x += 1) {
    setEdge(map, x, 1, x, 0, { kind: 'wall', blocksMove: true, blocksSight: true })
    setEdge(map, x, 5, x, 6, { kind: 'wall', blocksMove: true, blocksSight: true })
  }
  for (let y = 1; y <= 5; y += 1) {
    setEdge(map, 1, y, 0, y, { kind: 'wall', blocksMove: true, blocksSight: true })
    setEdge(map, 6, y, 7, y, { kind: 'wall', blocksMove: true, blocksSight: true })
  }
  return mapClient.decodeTacticalMap(JSON.parse(JSON.stringify(serializeTacticalMap(map))))
}

function meshesNamed(root, prefix) {
  const matches = []
  root.traverse((object) => { if (object.name.startsWith(prefix)) matches.push(object) })
  return matches
}

function resourcesIn(root) {
  const resources = new Set()
  root.traverse((object) => {
    if (object.geometry) resources.add(object.geometry)
    if (object.material) {
      const materials = Array.isArray(object.material) ? object.material : [object.material]
      for (const material of materials) resources.add(material)
    }
  })
  return resources
}

test('в срезе кровля затеняет раскрытую комнату и пропускает основной кадр', () => {
  const map = mapFor({ hidden: { x: 3, y: 3 } })
  const roofs = roofs3d.createBoard3DRoofs(map, render.DEFAULT_BOARD_PALETTE, { cutawayShade: true })
  try {
    const shadow = roofs.group.getObjectByName('cutaway-ceiling-shadow')
    assert.ok(shadow?.visible && shadow.castShadow)
    assert.equal(shadow.material.colorWrite || shadow.material.depthWrite, false)
    const points = shadow.geometry.attributes.position
    for (let i = 0; i < points.count; i += 6) {
      const cell = mapClient.cellAt(map, points.getX(i), points.getZ(i))
      assert.ok(cell?.revealed && cell.passable && cell.zone)
    }
    roofs.setMode('full')
    assert.equal(shadow.visible, false)
    roofs.setMode('hidden')
    assert.equal(shadow.visible, false)
  } finally { roofs.dispose() }
})

test('скатная крыша строится из видимой interior-zone и канонического контура стен', () => {
  const controller = roofs3d.createBoard3DRoofs(mapFor(), render.DEFAULT_BOARD_PALETTE, { wallHeight: .68 })
  try {
    assert.deepEqual([...controller.structuralRoles].sort(), ['chimney_brick', 'roof_dormer_roundtile'])
    const shell = controller.group.getObjectByName('roof-shells')
    const structure = controller.group.getObjectByName('roof-structures')
    const upperWalls = controller.group.getObjectByName('roof-upper-walls')
    assert.ok(shell && structure)
    assert.ok(upperWalls)
    assert.ok(meshesNamed(shell, 'roof-slope:').length >= 2, 'у скатной крыши должны быть два наклонных полотна')
    assert.ok(meshesNamed(structure, 'roof-ridge').length > 0, 'у крыши должен быть конёк')
    assert.ok(meshesNamed(structure, 'roof-eave:').length > 0, 'карниз следует контуру рёбер')
    assert.ok(meshesNamed(structure, 'roof-rafter:').length >= 2, 'полная конструкция получает узкие стропила')
    assert.ok(meshesNamed(upperWalls, 'roof-wall-upper:').length > 0, 'полная высота стены строится по рёбрам')
    const ridge = meshesNamed(structure, 'roof-ridge')[0]
    const rafter = meshesNamed(structure, 'roof-rafter:')[0]
    assert.equal(ridge.material.color.getHexString(), '594630', 'деревянный конёк приглушён')
    assert.equal(ridge.geometry.parameters.height, .095, 'конёк не выглядит debug-line')
    assert.equal(ridge.geometry.parameters.depth, .095, 'конёк имеет плотное сечение')
    assert.equal(rafter.material.color.getHexString(), '594630', 'стропила приглушены тёмным деревом')
    assert.equal(rafter.geometry.parameters.width, .09, 'стропило имеет плотное сечение по X')
    assert.equal(rafter.geometry.parameters.height, .09, 'стропило имеет плотное сечение по Y')
    const bounds = new THREE.Box3().setFromObject(shell)
    assert.ok(bounds.max.y - bounds.min.y > .2, 'скат не должен быть плоской заглушкой')
    shell.traverse((object) => {
      if (!object.isMesh) return
      const materials = Array.isArray(object.material) ? object.material : [object.material]
      assert.ok(materials.every((material) => material.fog === true), `${object.name}: материал крыши обязан учитывать туман`)
      assert.equal(object.userData.board3dRoof, true, `${object.name}: mesh помечен как крыша`)
      assert.equal(object.userData.board3dPickable, false, `${object.name}: отдельная крыша не выбирается picker-ом`)
    })
    const far = controller.group.getObjectByName('roof-shell:far')
    const near = controller.group.getObjectByName('roof-shell:near')
    assert.equal(controller.getMode(), 'cutaway')
    assert.equal(shell.visible, false, 'непрозрачная оболочка крыши скрыта в срезе')
    assert.equal(far.visible, false, 'дальний скат тоже скрыт в срезе')
    assert.equal(near.visible, false, 'ближний скат скрыт в срезе')
    assert.equal(upperWalls.visible, false, 'верхняя часть стены скрыта в срезе')
    assert.equal(structure.visible, true, 'узкая конструкция крыши остаётся в срезе')
    assert.equal(rafter.visible, false, 'поперечное стропило скрыто в срезе, чтобы открыть интерьер')
    assert.ok(meshesNamed(structure, 'roof-eave:').some((mesh) => mesh.visible), 'карниз у открытой стены остаётся в срезе')
    controller.setMode('full')
    assert.equal(shell.visible, true)
    assert.equal(near.visible, true)
    assert.equal(rafter.visible, true)
    assert.equal(upperWalls.visible, true)
    assert.ok(new THREE.Box3().setFromObject(upperWalls).max.y >= 1.8, 'полная стена доходит до карниза выше героя')
    controller.setMode('hidden')
    assert.equal(controller.group.visible, false)
    controller.setMode('cutaway')
    assert.equal(controller.group.visible, true)
  } finally {
    controller.dispose()
  }
})

test('обычные генераторы building, temple и crypt получают крыши из тех же зон и рёбер', () => {
  for (const themeId of ['building', 'temple', 'crypt']) {
    const generated = buildThemedScene({ themeId, seed: `roof-generator-${themeId}`, locationId: `roof-generator-${themeId}`, width: 26, height: 26 }).map
    for (let y = 0; y < generated.height; y += 1) for (let x = 0; x < generated.width; x += 1) {
      if (serverCellAt(generated, x, y)) setCell(generated, x, y, { revealed: true })
    }
    const map = mapClient.decodeTacticalMap(JSON.parse(JSON.stringify(serializeTacticalMap(generated))))
    const controller = roofs3d.createBoard3DRoofs(map, render.DEFAULT_BOARD_PALETTE, { mode: 'full' })
    try {
      const roofs = meshesNamed(controller.group, 'roof-slope:').length + meshesNamed(controller.group, 'vault-shell').length
      assert.ok(roofs > 0, `${themeId}: генератор с каноническими зонами не получил крышу`)
      assert.ok(new THREE.Box3().setFromObject(controller.group).max.y > .6, `${themeId}: крыша не поднята над срезом стены`)
    } finally { controller.dispose() }
  }
})

test('полный вид и cutaway держат героя ростом 1.25 при камере 45° на трёх seed', () => {
  for (const seed of ['roof-seed-a', 'roof-seed-b', 'roof-seed-c']) {
    const generated = buildThemedScene({ themeId: 'building', seed, locationId: `roof-camera-${seed}`, width: 26, height: 26 }).map
    for (let y = 0; y < generated.height; y += 1) for (let x = 0; x < generated.width; x += 1) {
      if (serverCellAt(generated, x, y)) setCell(generated, x, y, { revealed: true })
    }
    const map = mapClient.decodeTacticalMap(JSON.parse(JSON.stringify(serializeTacticalMap(generated))))
    const controller = roofs3d.createBoard3DRoofs(map, render.DEFAULT_BOARD_PALETTE, { mode: 'full' })
    try {
      const target = new THREE.Vector3(map.width / 2, 1.25, map.height / 2)
      const camera = new THREE.PerspectiveCamera(45, 1, .1, 200)
      camera.position.set(target.x + 12, target.y + 16, target.z + 12)
      camera.lookAt(target)
      camera.updateProjectionMatrix()
      const projected = target.clone().project(camera)
      assert.equal(projected.toArray().every(Number.isFinite), true, `${seed}: камера 45° не видит точку героя`)
      assert.ok(new THREE.Box3().setFromObject(controller.group).max.y > target.y, `${seed}: полный карниз должен быть выше героя`)
      const shells = controller.group.getObjectByName('roof-shells')
      assert.equal(shells.visible, true, `${seed}: полный вид показывает оболочку`)
      controller.setMode('cutaway')
      assert.equal(shells.visible, false, `${seed}: cutaway не закрывает игровое поле сплошным скатом`)
      assert.equal(controller.group.getObjectByName('roof-upper-walls')?.visible, false, `${seed}: cutaway скрывает верхние панели стен`)
      assert.equal(controller.group.getObjectByName('roof-structures')?.visible, true, `${seed}: cutaway сохраняет карнизный слой`)
      assert.equal(meshesNamed(controller.group, 'roof-rafter:').every((mesh) => mesh.visible === false), true, `${seed}: cutaway скрывает поперечные стропила`)
    } finally { controller.dispose() }
  }
})

test('свод склепа имеет криволинейную оболочку и каменные рёбра', () => {
  const controller = roofs3d.createBoard3DRoofs(mapFor({ theme: 'crypt', levelIndex: -1 }), render.DEFAULT_BOARD_PALETTE)
  try {
    assert.deepEqual(controller.structuralRoles, [], 'свод не требует загрузки труб и слуховых окон')
    const shell = controller.group.getObjectByName('vault-shell')
    const ribs = meshesNamed(controller.group, 'vault-rib:')
    assert.ok(shell, 'для crypt строится оболочка свода')
    assert.ok(ribs.length >= 2, 'свод получает поперечные каменные рёбра')
    assert.ok(shell.geometry.getAttribute('position').count >= 12 * 4 * 6, 'свод имеет сегментированную криволинейную форму')
    const bounds = new THREE.Box3().setFromObject(controller.group)
    assert.ok(bounds.max.y - bounds.min.y > .35, 'свод должен иметь подъём')
    const farShell = controller.group.getObjectByName('roof-vault:room:1,1,6,5')
    assert.equal(farShell?.visible, false, 'в cutaway оболочка свода скрывается, структура остаётся')
    assert.equal(ribs.every((mesh) => mesh.userData.board3dRoof === true), true)
    assert.equal(ribs.every((mesh) => mesh.visible === false), true, 'поперечные рёбра свода скрыты в срезе')
    controller.setMode('full')
    assert.equal(ribs.every((mesh) => mesh.visible === true), true, 'полный вид показывает рёбра свода')
  } finally {
    controller.dispose()
  }
})

test('скрытая клетка не порождает крышу и туман не раскрывается геометрией', () => {
  const hidden = { x: 3, y: 3 }
  const map = mapFor({ hidden })
  const controller = roofs3d.createBoard3DRoofs(map, render.DEFAULT_BOARD_PALETTE, { mode: 'full' })
  try {
    const hiddenPoint = new THREE.Vector3(hidden.x + .5, .72, hidden.y + .5)
    const roofObjects = []
    controller.group.traverse((object) => {
      if (object.isMesh && object.name.startsWith('roof-slope:')) roofObjects.push(object)
    })
    assert.ok(roofObjects.length > 0)
    assert.equal(roofObjects.some((object) => new THREE.Box3().setFromObject(object).containsPoint(hiddenPoint)), false, 'скат не должен закрывать туманную клетку')
    const scene = scene3d.createBoard3DScene(map, { roofMode: 'full' })
    try {
      assert.equal(scene.getRoofMode(), 'full')
      assert.equal(scene.getPropPickTargets().some((target) => target.object.userData.board3dRoof === true), false, 'крыши не попадают в picker')
    } finally { scene.dispose() }
  } finally {
    controller.dispose()
  }
})

test('освобождение крыш идемпотентно и не оставляет детей', () => {
  const controller = roofs3d.createBoard3DRoofs(mapFor(), render.DEFAULT_BOARD_PALETTE)
  const resources = resourcesIn(controller.group)
  const disposed = new Map([...resources].map((resource) => [resource, 0]))
  for (const resource of resources) resource.addEventListener('dispose', () => disposed.set(resource, disposed.get(resource) + 1))
  controller.dispose()
  controller.dispose()
  assert.equal(controller.group.children.length, 0)
  assert.ok([...disposed.values()].every((count) => count === 1), 'каждый ресурс крыши освобождён ровно один раз')
})

test('нераскрытое помещение за стенами закрыто крышкой, а не чёрным провалом', () => {
  // Этап 5 плана карт: пол дома не раскрыт, и в 3D на его месте зиял провал.
  // Крышка встаёт только над областью, со всех сторон закрытой стенами:
  // одна нераскрытая клетка посреди видимой комнаты остаётся туманом.
  const closedRoom = createTacticalMap({ width: 8, height: 7, seed: 'closed-room', theme: 'building' })
  addZone(closedRoom, { id: 'room', kind: 'interior', material: 'wood', lightLevel: 'dim', floorDirection: 'horizontal', label: 'Комната' })
  addZone(closedRoom, { id: 'yard', kind: 'exterior', material: 'grass', lightLevel: 'bright', floorDirection: 'horizontal', label: '' })
  for (let y = 0; y < 7; y += 1) for (let x = 0; x < 8; x += 1) setCell(closedRoom, x, y, { passable: true, material: 'grass', zone: 'yard', revealed: true })
  for (let y = 2; y <= 4; y += 1) for (let x = 2; x <= 5; x += 1) setCell(closedRoom, x, y, { passable: true, material: 'wood', zone: 'room', revealed: false })
  for (let x = 2; x <= 5; x += 1) {
    setEdge(closedRoom, x, 2, x, 1, { kind: 'wall', blocksMove: true, blocksSight: true })
    setEdge(closedRoom, x, 4, x, 5, { kind: 'wall', blocksMove: true, blocksSight: true })
  }
  for (let y = 2; y <= 4; y += 1) {
    setEdge(closedRoom, 2, y, 1, y, { kind: 'wall', blocksMove: true, blocksSight: true })
    setEdge(closedRoom, 5, y, 6, y, { kind: 'wall', blocksMove: true, blocksSight: true })
  }
  const decoded = mapClient.decodeTacticalMap(JSON.parse(JSON.stringify(serializeTacticalMap(closedRoom))))
  assert.equal(roofs3d.closedUnrevealedRegions(decoded).length, 1)
  const controller = roofs3d.createBoard3DRoofs(decoded, render.DEFAULT_BOARD_PALETTE, { wallHeight: .68 })
  try {
    const caps = meshesNamed(controller.group, 'roof-closed:')
    assert.ok(caps.length >= 1, 'над нераскрытой комнатой есть крышка')
    const bounds = new THREE.Box3().setFromObject(controller.group.getObjectByName('roof-closed-caps'))
    assert.ok(bounds.min.x >= 2 - 1e-6 && bounds.max.x <= 6 + 1e-6, 'крышка не шире комнаты')
  } finally {
    controller.dispose()
  }
  const discoveredBuilding = roofs3d.createBoard3DRoofs(decoded, render.DEFAULT_BOARD_PALETTE, { mode: 'full' })
  try {
    assert.ok(meshesNamed(discoveredBuilding.group, 'roof-slope:').length >= 2,
      'полный вид снаружи должен показывать крышу здания, даже если пол внутри ещё в тумане')
  } finally {
    discoveredBuilding.dispose()
  }
  // Одна нераскрытая клетка в видимой комнате — туман, а не дом.
  assert.equal(roofs3d.closedUnrevealedRegions(mapFor({ hidden: { x: 3, y: 3 } })).length, 0)
})

test('полная крыша открытого фасада не раскрывает дальний дом в тумане', () => {
  const map = createTacticalMap({ width: 15, height: 8, seed: 'roof-discovery-boundary', theme: 'building' })
  addZone(map, { id: 'room', kind: 'interior', material: 'stone', lightLevel: 'dim', floorDirection: 'horizontal', label: 'Дом' })
  addZone(map, { id: 'yard', kind: 'exterior', material: 'grass', lightLevel: 'bright', floorDirection: 'horizontal', label: 'Двор' })
  for (let y = 0; y < map.height; y += 1) for (let x = 0; x < map.width; x += 1) {
    setCell(map, x, y, { passable: true, material: 'grass', zone: 'yard', revealed: true })
  }
  const rooms = [{ x: 2, y: 2 }, { x: 9, y: 2 }]
  for (const room of rooms) for (let y = room.y; y < room.y + 3; y += 1) for (let x = room.x; x < room.x + 3; x += 1) {
    setCell(map, x, y, { passable: true, material: 'stone', zone: 'room', revealed: false })
  }
  // Дальний дом и его фасад остаются в тумане: один открытый дом не даёт
  // права показать соседнюю постройку.
  for (let y = 1; y <= 5; y += 1) for (let x = 8; x <= 12; x += 1) {
    setCell(map, x, y, { passable: true, material: 'grass', zone: 'yard', revealed: false })
  }
  for (const room of rooms) {
    for (let x = room.x; x < room.x + 3; x += 1) {
      setEdge(map, x, room.y, x, room.y - 1, { kind: 'wall', blocksMove: true, blocksSight: true })
      setEdge(map, x, room.y + 2, x, room.y + 3, { kind: 'wall', blocksMove: true, blocksSight: true })
    }
    for (let y = room.y; y < room.y + 3; y += 1) {
      setEdge(map, room.x, y, room.x - 1, y, { kind: 'wall', blocksMove: true, blocksSight: true })
      setEdge(map, room.x + 2, y, room.x + 3, y, { kind: 'wall', blocksMove: true, blocksSight: true })
    }
  }
  const decoded = mapClient.decodeTacticalMap(JSON.parse(JSON.stringify(serializeTacticalMap(map))))
  const controller = roofs3d.createBoard3DRoofs(decoded, render.DEFAULT_BOARD_PALETTE, { mode: 'full' })
  try {
    const roofs = meshesNamed(controller.group, 'roof-pitched:')
    assert.equal(roofs.length, 1, 'крыша появляется только над обнаруженным фасадом')
    const bounds = new THREE.Box3().setFromObject(roofs[0])
    assert.ok(bounds.containsPoint(new THREE.Vector3(3.5, 1.8, 3.5)), 'крыша открытого дома покрывает скрытый зал')
    assert.equal(bounds.containsPoint(new THREE.Vector3(10.5, 1.8, 3.5)), false, 'дальний дом остаётся в тумане')
  } finally {
    controller.dispose()
  }
})

test('полная крыша не заменяет туман за границей видимости на улице', () => {
  const source = createTacticalMap({ width: 14, height: 12, seed: 'street-fog', theme: 'building' })
  addZone(source, { id: 'street', kind: 'exterior', material: 'earth', label: 'Улица' })
  for (let y = 0; y < source.height; y++) for (let x = 0; x < source.width; x++) {
    // У дороги видна одна стена. За ней нет замкнутого контура дома.
    setCell(source, x, y, { passable: true, material: 'earth', zone: 'street', revealed: x <= 6 && y < 9 })
  }
  for (let y = 2; y <= 5; y++) setEdge(source, 6, y, 7, y, { kind: 'wall', blocksMove: true, blocksSight: true })
  const map = mapClient.decodeTacticalMap(publicTacticalMapWithHashFor(serializeTacticalMap(source)).map)
  const roofs = roofs3d.createBoard3DRoofs(map, render.DEFAULT_BOARD_PALETTE, { mode: 'full' })
  try {
    assert.equal(meshesNamed(roofs.group, 'roof-slope:').length, 0)
    assert.equal(meshesNamed(roofs.group, 'roof-closed:').length, 0)
  } finally { roofs.dispose() }
})

test('публичная проекция сохраняет оболочку обнаруженного дома без зоны туманной комнаты', () => {
  const source = createTacticalMap({ width: 10, height: 8, seed: 'roof-public-projection', theme: 'building' })
  addZone(source, { id: 'room', kind: 'interior', material: 'stone', lightLevel: 'dim', floorDirection: 'horizontal', label: 'Дом' })
  addZone(source, { id: 'yard', kind: 'exterior', material: 'grass', lightLevel: 'bright', floorDirection: 'horizontal', label: 'Двор' })
  for (let y = 0; y < source.height; y += 1) for (let x = 0; x < source.width; x += 1) {
    setCell(source, x, y, { passable: true, material: 'grass', zone: 'yard', revealed: true })
  }
  for (let y = 2; y <= 4; y += 1) for (let x = 2; x <= 6; x += 1) {
    setCell(source, x, y, { passable: true, material: 'stone', zone: 'room', revealed: x <= 3 })
    setEdge(source, x, 2, x, 1, { kind: 'wall', blocksMove: true, blocksSight: true })
    setEdge(source, x, 4, x, 5, { kind: 'wall', blocksMove: true, blocksSight: true })
  }
  for (let y = 2; y <= 4; y += 1) {
    setEdge(source, 2, y, 1, y, { kind: 'wall', blocksMove: true, blocksSight: true })
    setEdge(source, 6, y, 7, y, { kind: 'wall', blocksMove: true, blocksSight: true })
    setEdge(source, 3, y, 4, y, { kind: 'wall', blocksMove: true, blocksSight: true })
  }
  const projected = publicTacticalMapWithHashFor(serializeTacticalMap(source))?.map
  const map = mapClient.decodeTacticalMap(projected)
  const controller = roofs3d.createBoard3DRoofs(map, render.DEFAULT_BOARD_PALETTE, { mode: 'full' })
  try {
    const slopes = meshesNamed(controller.group, 'roof-slope:')
    controller.group.updateMatrixWorld(true)
    assert.ok(slopes.length >= 2, 'публичная карта всё ещё строит крышу по обнаруженному фасаду')
    assert.ok(slopes.some((mesh) => new THREE.Box3().setFromObject(mesh).containsPoint(new THREE.Vector3(5.5, 1.8, 3.5))),
      'оболочка доходит до комнаты, скрытой от игрока')
    const hiddenFacade = controller.group.getObjectByName('roof-wall-upper:5,1,s')
    assert.ok(hiddenFacade, 'видимый снаружи фасад под скрытой комнатой должен доходить до крыши')
    const roofUnderside = controller.group.getObjectByName('roof-slope:far')
    assert.ok(roofUnderside)
    controller.group.updateMatrixWorld(true)
    const facadePosition = hiddenFacade.geometry.getAttribute('position')
    const facadeRay = new THREE.Raycaster()
    for (const along of [-.5, 0, .5]) for (const across of [-1 / 12, 1 / 12]) {
      let top = -Infinity
      for (let index = 0; index < facadePosition.count; index += 1) {
        if (Math.abs(facadePosition.getX(index) - along) > 1e-5 || Math.abs(facadePosition.getZ(index) - across) > 1e-5) continue
        top = Math.max(top, facadePosition.getY(index))
      }
      assert.ok(Number.isFinite(top), `верхняя вершина фасада ${along},${across}`)
      const world = hiddenFacade.localToWorld(new THREE.Vector3(along, top, across))
      facadeRay.set(new THREE.Vector3(world.x, 10, world.z), new THREE.Vector3(0, -1, 0))
      const roofHit = facadeRay.intersectObject(roofUnderside, false)[0]
      assert.ok(roofHit, `скат над фасадом ${along},${across}`)
      assert.ok(Math.abs(world.y - roofHit.point.y) <= .005,
        `щель под двускатной крышей ${along},${across}: ${world.y} / ${roofHit.point.y}`)
    }
    assert.equal(controller.group.getObjectByName('roof-wall-upper:3,2,e'), undefined,
      'скрытая внутренняя перегородка не должна просачиваться в оболочку')
    const inferred = []
    controller.group.getObjectByName('roof-structures')?.traverse((object) => {
      if (object.userData.board3dInferredRoof === true) inferred.push(object)
    })
    assert.ok(inferred.length > 0, 'скрытый объём помечен как inferred')
    controller.setMode('cutaway')
    assert.equal(inferred.every((object) => object.visible === false), true, 'стропила скрытого объёма не видны в cutaway')
  } finally {
    controller.dispose()
  }
})

// ------------------------------------------------------ рисованный стиль

const stylePackModule = await build.load('src/board3d-style.ts')
const paintedPack = stylePackModule.validateGraphicsStylePack(JSON.parse(readFileSync(join(root, 'public', 'assets', 'styles', 'stylized', 'manifest.json'), 'utf8')))
const fakeTextures = { loadTexture: (_url, done) => { done(); return new THREE.Texture() } }

function paintedRoofs(map, options = {}) {
  return roofs3d.createBoard3DRoofs(map, render.DEFAULT_BOARD_PALETTE, { mode: 'full', stylePack: paintedPack, ...fakeTextures, ...options })
}

function withZoneMaterial(map, material) {
  map.zones.find((zone) => zone.id === 'room').material = material
  return map
}

test('рисованная крыша: черепица по UV ската, фронтоны кладкой дома, брус на стропилах, без полос гонта', () => {
  const controller = paintedRoofs(withZoneMaterial(mapFor(), 'stone'))
  try {
    assert.equal(roofs3d.packHasRoofLooks(paintedPack), true)
    assert.equal(controller.group.userData.roofStyle, 'painted')
    const slopes = meshesNamed(controller.group, 'roof-slope:')
    assert.equal(slopes.length, 2)
    for (const slope of slopes) {
      assert.equal(slope.material.name, 'roof:tiles')
      // UV в повторах фактуры: ряды по длине конька, от карниза вверх по скату.
      const uv = slope.geometry.getAttribute('uv')
      let maxU = -Infinity, minU = Infinity, maxV = -Infinity, minV = Infinity
      for (let index = 0; index < uv.count; index += 1) {
        maxU = Math.max(maxU, uv.getX(index)); minU = Math.min(minU, uv.getX(index))
        maxV = Math.max(maxV, uv.getY(index)); minV = Math.min(minV, uv.getY(index))
      }
      assert.ok(maxU - minU > 2, 'по длине конька несколько повторов черепицы')
      assert.ok(minV >= 0 && maxV > .5, 'по скату — от карниза вверх')
    }
    assert.equal(meshesNamed(controller.group, 'roof-shingle:').length, 0, 'полосы гонта нарисованы фактурой')
    assert.equal(controller.group.getObjectByName('roof-gable:end-west').material.name, 'wall:stone')
    assert.ok(meshesNamed(controller.group, 'roof-rafter:').every((mesh) => mesh.material.name === 'wall:timber'))
    assert.ok(meshesNamed(controller.group, 'roof-wall-upper:').every((mesh) => mesh.material.name === 'wall:stone'), 'верх стен продолжает кладку')
  } finally { controller.dispose() }
})

test('у сруба крыша дощатая, у фахверка — черепица и брус на верхнем этаже', () => {
  const wooden = paintedRoofs(mapFor())
  try {
    assert.ok(meshesNamed(wooden.group, 'roof-slope:').every((mesh) => mesh.material.name === 'roof:shingles'))
    assert.equal(wooden.group.getObjectByName('roof-gable:end-west').material.name, 'wall:planks')
  } finally { wooden.dispose() }
  const map = mapFor()
  map.zones.find((zone) => zone.id === 'room').wall = 'fachwerk'
  const fachwerk = paintedRoofs(map)
  try {
    assert.ok(meshesNamed(fachwerk.group, 'roof-slope:').every((mesh) => mesh.material.name === 'roof:tiles'))
    assert.ok(meshesNamed(fachwerk.group, 'roof-wall-upper:').every((mesh) => mesh.material.name === 'wall:plaster'))
    assert.ok(meshesNamed(fachwerk.group, 'roof-wall-timber:brace').length > 0, 'раскосы фахверка и наверху')
    assert.ok(meshesNamed(fachwerk.group, 'roof-wall-timber:post').length > 0)
  } finally { fachwerk.dispose() }
})

test('рисованная крыша круче прежней, свод склепа — тёсаный камень', () => {
  const plain = roofs3d.createBoard3DRoofs(withZoneMaterial(mapFor(), 'stone'), render.DEFAULT_BOARD_PALETTE, { mode: 'full' })
  const painted = paintedRoofs(withZoneMaterial(mapFor(), 'stone'))
  try {
    assert.equal(plain.group.userData.roofStyle, 'plain')
    assert.ok(meshesNamed(plain.group, 'roof-shingle:').length > 0, 'без пакета крыша прежняя')
    const top = (controller) => new THREE.Box3().setFromObject(controller.group.getObjectByName('roof-shells')).max.y
    assert.ok(top(painted) > top(plain) + .2, 'скат рисованной крыши круче')
  } finally { plain.dispose(); painted.dispose() }
  const crypt = paintedRoofs(mapFor({ theme: 'crypt', levelIndex: -1 }))
  try {
    assert.equal(crypt.group.getObjectByName('vault-shell').material.name, 'wall:fortress')
    assert.ok(meshesNamed(crypt.group, 'vault-rib:').every((mesh) => mesh.material.name === 'wall:stone'))
  } finally { crypt.dispose() }
})

test('без бруса или черепицы в пакете крыши остаются прежними; ресурсы рисованных крыш освобождаются', () => {
  for (const key of ['tiles', 'timber']) {
    const broken = structuredClone(paintedPack)
    delete broken.walls[key]
    assert.equal(roofs3d.packHasRoofLooks(broken), false, key)
    const controller = roofs3d.createBoard3DRoofs(mapFor(), render.DEFAULT_BOARD_PALETTE, { stylePack: broken, ...fakeTextures })
    assert.equal(controller.group.userData.roofStyle, 'plain')
    controller.dispose()
  }
  const controller = paintedRoofs(mapFor())
  const resources = resourcesIn(controller.group)
  const disposed = new Map([...resources].map((resource) => [resource, 0]))
  for (const resource of resources) resource.addEventListener('dispose', () => disposed.set(resource, disposed.get(resource) + 1))
  controller.dispose()
  assert.ok([...disposed.values()].every((count) => count === 1), 'каждый материал и сетка освобождены ровно один раз')
})

// ------------------------------------------------- цельная крыша дома

const hip = await build.load('src/board3d-hip-roof.ts')
const footprintOf = (cells) => new Set(cells.map(([x, y]) => `${x},${y}`))
const rectCells = (x0, y0, w, h) => Array.from({ length: w * h }, (_, index) => [x0 + index % w, y0 + Math.floor(index / w)])

test('вальма: высота — расстояние L∞ до края, у Г-образного дома ендова во внутреннем углу', () => {
  // Г: полоса 6×3 и нога 3×3 под её левым краем.
  const footprint = footprintOf([...rectCells(0, 0, 6, 3), ...rectCells(0, 3, 3, 3)])
  const distance = hip.createHipDistance(footprint)
  assert.equal(distance(0, 0), 0, 'угол дома — карниз')
  assert.equal(distance(1.5, 1.5), 1.5, 'середина квадрата 3×3 — макушка')
  assert.equal(distance(4.5, 1.5), 1.5, 'конёк полосы на полуширине')
  // Внутренний угол (3, 3): по диагонали внутрь высота растёт одинаково — ендова.
  assert.equal(distance(2.5, 2.5), .5)
  assert.equal(distance(2, 2), 1)
  const runs = hip.hipRoofRuns(footprint)
  assert.equal(runs.length, 6, 'у Г шесть отрезков края')
  const reflex = runs.filter((run) => !run.convexStart || !run.convexEnd)
  assert.equal(reflex.length, 2, 'внутренний угол — у двух отрезков')
  assert.equal(hip.hipRoofDepth(footprint), 1.5)
})

test('вальма: ровные скаты лицом вверх, свес ниже карниза, UV в повторах фактуры', () => {
  const footprint = footprintOf([...rectCells(0, 0, 7, 3), ...rectCells(2, 3, 3, 4)])
  const geometry = hip.createHipRoofGeometry(footprint, { slope: .6, overhang: .12, covering: { u: 1.7, v: 1.7 } })
  const position = geometry.getAttribute('position'), normal = geometry.getAttribute('normal'), uv = geometry.getAttribute('uv')
  let maxY = -Infinity, minY = Infinity
  for (let index = 0; index < position.count; index += 1) {
    maxY = Math.max(maxY, position.getY(index)); minY = Math.min(minY, position.getY(index))
    assert.ok(normal.getY(index) > 0, 'каждый треугольник смотрит вверх')
    assert.ok(Number.isFinite(uv.getX(index)) && Number.isFinite(uv.getY(index)))
  }
  assert.ok(Math.abs(maxY - 1.5 * .6) < 1e-6, 'макушка — полуширина крыла на уклон')
  assert.ok(Math.abs(minY + .12 * .6) < 1e-6, 'свес продолжает скат ниже карниза')
  geometry.dispose()
})

test('стропила вальмы идут от карниза до ребра и не выходят за дом', () => {
  const footprint = footprintOf(rectCells(0, 0, 4, 2))
  const rafters = hip.hipRoofRafters(footprint, .5)
  assert.ok(rafters.length >= 4)
  for (const rafter of rafters) {
    assert.equal(rafter.from.y, 0)
    assert.ok(rafter.to.y > 0 && rafter.to.y <= .5 + 1e-6, 'конец на высоте ската, не выше конька')
    assert.ok(rafter.to.x >= 0 && rafter.to.x <= 4 && rafter.to.z >= 0 && rafter.to.z <= 2)
  }
})

function houseMap(cells, zones = { main: cells }) {
  const all = Object.values(zones).flat()
  const map = createTacticalMap({ width: 12, height: 12, seed: 'house-roof', theme: 'building' })
  addZone(map, { id: 'yard', kind: 'exterior', material: 'grass' })
  for (const id of Object.keys(zones)) addZone(map, { id, kind: 'interior', material: 'stone', label: id })
  for (let y = 0; y < 12; y += 1) for (let x = 0; x < 12; x += 1) setCell(map, x, y, { passable: true, revealed: true, material: 'grass', zone: 'yard' })
  for (const [id, list] of Object.entries(zones)) for (const [x, y] of list) setCell(map, x, y, { material: 'stone', zone: id })
  const set = footprintOf(all)
  for (const [x, y] of all) for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    if (!set.has(`${x + dx},${y + dy}`)) setEdge(map, x, y, x + dx, y + dy, { kind: 'wall', blocksMove: true, blocksSight: true })
  }
  // Перегородка между комнатами — тоже стена, но крышу она не делит.
  if (Object.keys(zones).length > 1) {
    const [first, second] = Object.values(zones)
    const firstSet = footprintOf(first)
    for (const [x, y] of second) for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      if (firstSet.has(`${x + dx},${y + dy}`)) setEdge(map, x, y, x + dx, y + dy, { kind: 'wall', blocksMove: true, blocksSight: true })
    }
  }
  return mapClient.decodeTacticalMap(JSON.parse(JSON.stringify(serializeTacticalMap(map))))
}

test('фасады Митглайда различаются высотой, не закрывают окна и уходят вместе с верхом стен', () => {
  const map = houseMap([], { 'inn-hall': rectCells(1, 1, 5, 5), stable: rectCells(7, 7, 4, 4) })
  map.locationId = 'astohan-mittlayd'
  mapClient.edgeList(map).find(e => e.dir === 's' && e.x === 3 && e.y === 5).kind = 'window'
  const roofs = paintedRoofs(map, { wallHeight: 1.38 })
  try {
    roofs.group.updateMatrixWorld(true)
    const facades = meshesNamed(roofs.group, 'house-facade:')
    assert.equal(facades.length, 2)
    const heights = meshesNamed(roofs.group, 'roof-pitched:').map(o => o.position.y)
    assert.ok(Math.max(...heights) - Math.min(...heights) > 1)
    const ray = new THREE.Raycaster(new THREE.Vector3(3.5, .76, 7), new THREE.Vector3(0, 0, -1), 0, 1.3)
    assert.equal(ray.intersectObjects(facades).length, 0, 'рама оставляет просвет окна')
    ray.ray.origin.x = 3.825
    assert.ok(ray.intersectObjects(facades).length, 'брус у правого косяка')
    roofs.setMode('cutaway')
    roofs.group.updateMatrixWorld(true)
    assert.ok(facades.every(f => !f.parent.visible))
    for (const eave of meshesNamed(roofs.group, 'roof-eave:')) {
      assert.ok(Math.abs(eave.getWorldPosition(new THREE.Vector3()).y - 1.355) < .001)
    }
    roofs.setMode('full')
    assert.ok(facades.every(f => f.parent.visible))
  } finally { roofs.dispose() }
})

test('под вальмой изнутри видна подшивка, в срезе она скрыта', () => {
  const map = houseMap([...rectCells(1, 1, 6, 3), ...rectCells(1, 4, 3, 4)])
  const roofs = paintedRoofs(map)
  try {
    roofs.group.updateMatrixWorld(true)
    const lining = roofs.group.getObjectByName('roof-lining:hip')
    const ray = new THREE.Raycaster(new THREE.Vector3(2.42, 1.12, 3.25), new THREE.Vector3(0, 1, 0))
    assert.ok(ray.intersectObject(lining).length)
    roofs.setMode('cutaway')
    assert.equal(lining.visible, false)
  } finally { roofs.dispose() }
})

test('скрытый Г-образный дом получает цельную inferred-крышу, а детали скрываются в cutaway', () => {
  const source = createTacticalMap({ width: 12, height: 12, seed: 'hidden-hip-roof', theme: 'building' })
  addZone(source, { id: 'room', kind: 'interior', material: 'stone', lightLevel: 'dim', floorDirection: 'horizontal', label: 'Дом' })
  addZone(source, { id: 'yard', kind: 'exterior', material: 'grass', lightLevel: 'bright', floorDirection: 'horizontal', label: 'Двор' })
  for (let y = 0; y < source.height; y += 1) for (let x = 0; x < source.width; x += 1) {
    setCell(source, x, y, { passable: true, material: 'grass', zone: 'yard', revealed: true })
  }
  const cells = [...rectCells(2, 2, 5, 2), ...rectCells(2, 4, 3, 3)]
  const members = footprintOf(cells)
  for (const [x, y] of cells) setCell(source, x, y, { passable: true, material: 'stone', zone: 'room', revealed: false })
  // Один раскрытый фрагмент толстой кладки входит в footprint вальмы. Стена
  // под её внутренним краем должна подняться к скату, а не остаться на 1.8.
  setCell(source, 1, 2, { passable: false, material: 'stone', zone: '', revealed: true })
  for (const [x, y] of cells) for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    if (members.has(`${x + dx},${y + dy}`)) continue
    setEdge(source, x, y, x + dx, y + dy, { kind: 'wall', blocksMove: true, blocksSight: true })
  }
  const map = mapClient.decodeTacticalMap(JSON.parse(JSON.stringify(serializeTacticalMap(source))))
  const controller = roofs3d.createBoard3DRoofs(map, render.DEFAULT_BOARD_PALETTE, { mode: 'full' })
  try {
    assert.equal(meshesNamed(controller.group, 'roof-hip:').length, 1, 'скрытый Г-образный дом получает одну вальму')
    assert.equal(meshesNamed(controller.group, 'roof-pitched:').length, 0)
    const upperWalls = meshesNamed(controller.group, 'roof-wall-upper:')
    assert.ok(upperWalls.length > 0, 'у inferred вальмы сохраняется видимый внешний верх стены')
    assert.ok(upperWalls.some((mesh) => new THREE.Box3().setFromObject(mesh).max.y > roofs3d.BOARD3D_FULL_WALL_HEIGHT + .03),
      'верх стены следует под скат над кольцом кладки')
    const ringPanel = controller.group.getObjectByName('roof-wall-upper:1,2,e')
    const hipSurface = controller.group.getObjectByName('roof-slope:hip')
    assert.ok(ringPanel && hipSurface)
    controller.group.updateMatrixWorld(true)
    const ringPosition = ringPanel.geometry.getAttribute('position')
    const topByAlong = new Map()
    for (let index = 0; index < ringPosition.count; index += 1) {
      const along = Math.round(ringPosition.getZ(index) * 1000) / 1000
      const y = ringPosition.getY(index)
      if (y > (topByAlong.get(along) ?? -Infinity)) topByAlong.set(along, y)
    }
    const ray = new THREE.Raycaster()
    for (const along of [-.25, 0, .25]) {
      const localY = topByAlong.get(along)
      assert.ok(Number.isFinite(localY), `верхняя вершина стены в ${along}`)
      const world = ringPanel.localToWorld(new THREE.Vector3(0, localY, along))
      ray.set(new THREE.Vector3(world.x, 10, world.z), new THREE.Vector3(0, -1, 0))
      const hit = ray.intersectObject(hipSurface, false)[0]
      assert.ok(hit, `скат под верхом стены в ${along}`)
      assert.ok(Math.abs(world.y - hit.point.y) <= .005, `щель под hip скатом в ${along}: ${world.y} / ${hit.point.y}`)
    }
    const structures = controller.group.getObjectByName('roof-structures')
    const inferred = []
    structures?.traverse((object) => { if (object.userData.board3dInferredRoof === true) inferred.push(object) })
    assert.ok(inferred.length > 0, 'структура скрытого дома помечена inferred')
    controller.setMode('cutaway')
    assert.equal(inferred.every((object) => object.visible === false), true, 'детали скрытого дома не просачиваются в cutaway')
  } finally {
    controller.dispose()
  }
})

test('Г-образный дом получает одну цельную крышу, а не две пересекающиеся', () => {
  const map = houseMap([...rectCells(1, 1, 6, 3), ...rectCells(1, 4, 3, 4)])
  const controller = roofs3d.createBoard3DRoofs(map, render.DEFAULT_BOARD_PALETTE, { mode: 'full' })
  try {
    assert.equal(meshesNamed(controller.group, 'roof-hip:').length, 1)
    assert.equal(meshesNamed(controller.group, 'roof-pitched:').length, 0, 'прямоугольных кусков нет')
    assert.equal(meshesNamed(controller.group, 'roof-slope:hip').length, 1)
    assert.ok(meshesNamed(controller.group, 'roof-rafter:hip:').length > 0, 'в полной крыше видны стропила')
    controller.setMode('cutaway')
    assert.equal(controller.group.getObjectByName('roof-shells').visible, false)
    assert.equal(meshesNamed(controller.group, 'roof-rafter:hip:').every((mesh) => mesh.visible === false), true, 'в срезе стропила вальмы скрыты')
  } finally { controller.dispose() }
})

test('дом из двух комнат за перегородкой — одна двускатная крыша вдоль длинной стороны', () => {
  const map = houseMap(null, { hall: rectCells(1, 1, 4, 3), kitchen: rectCells(5, 1, 3, 3) })
  const controller = roofs3d.createBoard3DRoofs(map, render.DEFAULT_BOARD_PALETTE, { mode: 'full' })
  try {
    const pitched = meshesNamed(controller.group, 'roof-pitched:')
    assert.equal(pitched.length, 1, 'одна крыша на весь дом')
    assert.equal(pitched[0].rotation.y, 0, 'конёк вдоль длинной стороны (по X)')
    assert.equal(meshesNamed(controller.group, 'roof-hip:').length, 0)
  } finally { controller.dispose() }
})

test('видимая дверь между корпусами получает верх стены под общей крышей', () => {
  const map = houseMap(null, { hall: rectCells(1, 1, 4, 3), porch: rectCells(5, 1, 3, 3) })
  setEdge(map, 4, 2, 5, 2, { kind: 'door', blocksMove: false, blocksSight: false })
  const controller = roofs3d.createBoard3DRoofs(map, render.DEFAULT_BOARD_PALETTE, { mode: 'full' })
  try {
    const panel = controller.group.getObjectByName('roof-wall-upper:4,2,e')
    assert.ok(panel, 'верх двери не должен отрываться от общей крыши')
    assert.ok(new THREE.Box3().setFromObject(panel).max.y >= roofs3d.BOARD3D_FULL_WALL_HEIGHT - .001)
  } finally { controller.dispose() }
})

test('верх стены держит низкий фасад, когда пол дома поднимается выше улицы', () => {
  const map = houseMap(rectCells(1, 1, 4, 2))
  setCell(map, 2, 1, { elevation: 5 })
  const controller = roofs3d.createBoard3DRoofs(map, render.DEFAULT_BOARD_PALETTE, { mode: 'full' })
  try {
    const panel = controller.group.getObjectByName('roof-wall-upper:1,0,s')
    assert.ok(panel)
    const bounds = new THREE.Box3().setFromObject(panel)
    assert.ok(Math.abs(bounds.min.y - .68) <= .001, `низ фасада не следует своей отметке: ${bounds.min.y}`)
    assert.ok(bounds.max.y > 2.6, `верх фасада не дошёл до общей отметки крыши: ${bounds.max.y}`)
  } finally { controller.dispose() }
})

test('труба и слуховое окно садятся на готовую кровлю, а не висят над скатом', () => {
  const models = new Map()
  const entries = ['chimney_brick', 'roof_dormer_roundtile'].map((role) => {
    const template = new THREE.Group()
    template.add(new THREE.Mesh(new THREE.BoxGeometry(1, 3, 1), new THREE.MeshBasicMaterial()))
    models.set(`extra-${role}`, template)
    return { key: `extra-${role}`, label: role, category: 'style-stylized', url: `props/extra_${role}.glb`, assetIds: [role], yaw: 0, source: 'style' }
  })
  const structuralAssets = { catalog: { version: 1, models: entries }, models }
  const ray = new THREE.Raycaster()
  const roofHeightAt = (group, x, z) => {
    group.updateMatrixWorld(true)
    ray.set(new THREE.Vector3(x, 50, z), new THREE.Vector3(0, -1, 0))
    const hit = ray.intersectObject(group.getObjectByName('roof-shells'), true)[0]
    assert.ok(hit, `кровля над ${x},${z}`)
    return hit.point.y
  }
  // Двускатная крыша прямоугольного дома и вальма Г-образного: деталь по
  // нижнему краю в кровле, не глубже десятой доли клетки и не над ней.
  for (const map of [withZoneMaterial(mapFor(), 'stone'), houseMap([...rectCells(1, 1, 6, 3), ...rectCells(1, 4, 3, 4)])]) {
    const controller = paintedRoofs(map, { structuralAssets })
    try {
      const chimney = controller.group.getObjectByName('structural:chimney_brick')
      assert.ok(chimney, 'труба поставлена')
      const surface = roofHeightAt(controller.group, chimney.position.x, chimney.position.z)
      assert.ok(chimney.position.y <= surface + 1e-6 && chimney.position.y >= surface - .15, `труба на кровле: ${chimney.position.y} при кровле ${surface}`)
      const dormer = controller.group.getObjectByName('structural:roof_dormer_roundtile')
      if (dormer) assert.ok(dormer.position.y < roofHeightAt(controller.group, dormer.position.x, dormer.position.z), 'окно врезано в скат')
    } finally { controller.dispose() }
  }
})
