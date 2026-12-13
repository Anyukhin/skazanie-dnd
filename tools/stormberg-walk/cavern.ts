import * as THREE from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { cellAt, edgeKey } from '../../src/tactical-map-client'
import { cellNoise, smoothNoise, isLavaCell } from '../../src/board3d-landscape'
import { terrainHeightAt } from '../../src/board3d-terrain'
import { edgeCenter, edgeFloorHeight } from '../../src/board3d-walls'
import type { TacticalMap } from '../../src/types'
import type { createBoard3DScene } from '../../src/board3d-scene'
import type { makeSpace } from './space'

type Block = ReturnType<typeof makeSpace>['block']
type Board = ReturnType<typeof createBoard3DScene>
type Point = [number, number, number]
const sides = [[0, -1], [1, 0], [0, 1], [-1, 0]]
// У старой шахты штольни размечены как exterior, кроме конторы и кладовой.
// Под небом остаются только подходы с перевала и выходы на склон.
const openAir = new Set(['mountain-path', 'tunnel-vent', 'slope', 'trail', 'mountain-exit'])

/** Профиль грота в узлах сетки. Обе стороны перепада используют одну
 * вершину, в том числе над лестницей. Пролёт растёт к середине зала. */
export function cavernProfile(map: TacticalMap) {
  const heights = new Float32Array((map.width + 1) * (map.height + 1))
  const covered = (x: number, z: number) => {
    const cell = cellAt(map, x, z)
    return cell && !openAir.has(cell.zone)
  }
  function top(x: number, z: number) {
    const index = z * (map.width + 1) + x
    if (!heights[index]) {
      let floor = 0, span = 0
      for (let dz = -3; dz < 3; dz++) for (let dx = -3; dx < 3; dx++) {
        if (!covered(x + dx, z + dz)) continue
        const reach = Math.hypot(dx + .5, dz + .5)
        floor = Math.max(floor, terrainHeightAt(map, x + dx, z + dz) - Math.max(0, reach - 1) * .78)
        span++
      }
      heights[index] = floor + 2.45 + span * .065 + smoothNoise(x * .3, z * .3) * 1.65 + cellNoise(x, z, 17) * .62
    }
    return heights[index]
  }
  return { covered, top }
}

export function addCavern(map: TacticalMap, board: Board, scene: THREE.Scene, block: Block) {
  const { covered, top } = cavernProfile(map)
  const hot = map.locationId === 'astohan-vulkanis-brazier'
  const positions: number[] = [], colors: number[] = [], uv: number[] = []
  const columns: [THREE.Matrix4, THREE.Color][] = []
  const spikes: typeof columns = []
  const basalt = new THREE.Color(hot ? '#998b96' : '#9d9894')
  const rust = new THREE.Color(hot ? '#d38c6a' : '#977a61')
  function quad(a: Point, b: Point, c: Point, d: Point, tint: THREE.Color, ceiling = false) {
    for (const [x, y, z] of [a, b, d, b, c, d]) {
      positions.push(x, y, z)
      uv.push((ceiling ? x : x + z) * .41, (ceiling ? z : y) * .41)
      colors.push(tint.r, tint.g, tint.b)
    }
  }
  // Наклонные шестигранники дают изломы скалы и отдельные камни осыпи.
  function shard(x: number, y: number, z: number, w: number, h: number, d: number, color: THREE.Color, lean = .16, batch = columns) {
    const angle = cellNoise(x, y, z)
    const rotation = new THREE.Euler((angle - .5) * lean, angle * 6, (cellNoise(z, x, y) - .5) * lean)
    const matrix = new THREE.Matrix4().makeRotationFromEuler(rotation).scale(new THREE.Vector3(w, h, d)).setPosition(x, y, z)
    batch.push([matrix, color])
  }
  for (let z = 0; z < map.height; z++) for (let x = 0; x < map.width; x++) {
    const cell = cellAt(map, x, z)
    if (!cell) continue
    const inside = covered(x, z)
    const level = terrainHeightAt(map, x, z)
    const tint = basalt.clone().lerp(rust, smoothNoise(x * .32, z * .32, 13) ** 2)
    if (inside) {
      const corners = [top(x, z), top(x + 1, z), top(x + 1, z + 1), top(x, z + 1)]
      const low = Math.min(...corners)
      quad([x, corners[0], z], [x + 1, corners[1], z], [x + 1, corners[2], z + 1], [x, corners[3], z + 1],
        tint.clone().multiplyScalar(.47 + .33 * cellNoise(x, z)), true)
      block(x, z, x + 1, z + 1, 16, low - .08, undefined, true)
      if (cellNoise(x, z, 11) < .16) {
        const h = Math.min(low - level - 2.34, .58 + 1.35 * cellNoise(z, x))
        for (let j = 0; j < 3; j++) {
          const r = .23 + .41 * cellNoise(x, z, j)
          const drop = h * (1 - j * .34)
          shard(x + .22 + j * .28, low + .73 - drop / 2, z + .5, r, 1.6 + drop, r, tint, .16, spikes)
        }
        block(x, z, x + 1, z + 1, low, low - h - .18, undefined, true)
      }
    }
    for (const [dx, dz] of sides) {
      const nx = x + dx, nz = z + dz
      const neighbor = cellAt(map, nx, nz)
      const cx = x + .5 + dx * .5, cz = z + .5 + dz * .5
      const n = (i: number) => cellNoise(cx, cz, i)
      if (isLavaCell(map, x, z) && neighbor && !isLavaCell(map, nx, nz)) {
        for (let i = 0; i < 6; i++) {
          const along = (i + n(7 + i)) / 6 - .5, breadth = .1 + n(i) * .17
          const height = .09 + .24 * n(i + 14)
          shard(cx + dz * along - dx * .065, level + height * .2, cz - dx * along - dz * .065,
            breadth, height, breadth * .78, tint.clone().multiplyScalar(.45 + n(i + 2) * .68), 1.3)
        }
      }
      const entrance = inside && neighbor && !covered(nx, nz)
      if (neighbor && !entrance) continue
      // На внешней границе карты тропа продолжается к горизонту.
      if (!inside && (nx < 0 || nz < 0 || nx >= map.width || nz >= map.height)) continue
      const x0 = cx - dz * .5, z0 = cz + dx * .5, x1 = cx + dz * .5, z1 = cz - dx * .5
      const bottom = entrance ? Math.min(top(x0, z0), top(x1, z1)) - .8 : -.44
      const height = entrance ? 8 + n(51) : inside ? Math.max(top(x0, z0), top(x1, z1)) + .3 : 3.8 + smoothNoise(cx / 5, cz / 5) * 4
      // Торцы лежат на ребре. В середине выступает то нижний пласт,
      // то нависающая над проходом полка. Граница на высоте героя ≤ .11.
      const tiers = 8
      const point = (i: number): Point => {
        const y = bottom + i * (height - bottom) / tiers
        // Верх каждого пролёта заведен внутрь края свода, без щелей к небу.
        const offset = y >= height - 1.4 && inside && !entrance ? .11 : n(30 + i) * (y < level + 2 ? .19 : .37) - .08
        return [cx - dx * offset, y, cz - dz * offset]
      }
      for (let i = 0; i < tiers; i++) {
        const a = point(i), b = point(i + 1)
        const shade = tint.clone().multiplyScalar((.81 + .48 * n(i)) * (i === 0 ? .52 : 1))
        quad([x0, a[1], z0], a, b, [x0, b[1], z0], shade)
        quad(a, [x1, a[1], z1], [x1, b[1], z1], b, shade)
      }
      const w = dx ? .1 : .5, d = dz ? .1 : .5
      block(cx - w, cz - d, cx + w, cz + d, 16, entrance ? bottom - .37 : bottom, undefined, true)
      // Прерывистые пласты породы чередуются с вертикальными отдельностями
      // базальта. У основания лежат отколовшиеся обломки.
      if (!entrance) {
        for (let j = 0; j < 5; j++) {
          const along = n(j + 22) - .5, r = .064 + n(j + 41) * .17
          shard(cx + dz * along - dx * .047, level + r * .26, cz - dx * along - dz * .047,
            r, r * 1.17, r * .84, tint.clone().multiplyScalar(.53 + n(12 + j)), 1.36)
        }
      }
      const layered = !entrance && smoothNoise(cx * .55, cz * .55, 74) < .57
      for (let j = 0; j < 3; j++) {
        const along = (j + .5) / 3 - .5
        const r = .26 + n(63 + j) * .24
        const h = layered ? .45 + n(16 + j) * .7 : (height - bottom) * (.44 + .65 * n(73 + j))
        const foot = entrance ? bottom - .31 * n(j) : layered ? level + j * .79 - .21 : level - .3
        shard(cx + dz * along + dx * (r - .13), foot + h / 2, cz - dx * along + dz * (r - .13),
          r, h, r, tint.clone().multiplyScalar(.55 + n(90 + j)), layered ? .29 : .033)
      }
    }
  }
  // Замыкаем зазор над целой дверью. Разрушенные пролёты остаются открыты.
  for (const door of map.doors) {
    if (door.state === 'broken') continue
    const edge = map.edges[edgeKey(door.x, door.y, door.dir)]
    const { x, z } = edgeCenter(edge)
    const floor = edgeFloorHeight(map, edge)
    const w = door.dir === 'e' ? 0 : .5, d = .5 - w
    const bottom = floor + 1.36
    const h = Math.max(top(x - w, z - d), top(x + w, z + d)) + .12
    quad([x - w, bottom, z - d], [x + w, bottom, z + d], [x + w, h, z + d], [x - w, h, z - d], basalt)
    block(x - w - .07, z - d - .07, x + w + .07, z + d + .07, h, bottom, undefined, true)
  }
  const rock = new THREE.TextureLoader().load('/assets/maps/terrain/wall-cave.png')
  rock.wrapS = rock.wrapT = THREE.RepeatWrapping
  rock.anisotropy = 4
  const material = new THREE.MeshStandardMaterial({ map: rock, bumpMap: rock, bumpScale: .039, side: THREE.DoubleSide, vertexColors: true, flatShading: true })
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3))
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
  const shell = new THREE.Mesh(geometry, material)
  shell.name = 'cavern-shell'
  shell.receiveShadow = true
  scene.add(shell)
  const surface = new THREE.MeshStandardMaterial({ map: rock, flatShading: true })
  for (const batch of [columns, spikes]) {
    const shape = batch === spikes ? new THREE.CylinderGeometry(1, .043, 1, 6) : new THREE.CylinderGeometry(.83, 1, 1, 6)
    const stones = new THREE.InstancedMesh(shape, surface, batch.length)
    stones.name = batch === spikes ? 'cavern-stalactites' : 'cavern-basalt'
    batch.forEach(([matrix, tint], i) => { stones.setMatrixAt(i, matrix); stones.setColorAt(i, tint) })
    stones.receiveShadow = true
    scene.add(stones)
  }
  board.group.traverse(node => {
    if (node instanceof THREE.PointLight && node.name === 'lava-light') node.intensity = 8
    // В прогулке кромка закрывает тактический контур опасности на полу.
    if (node.name === 'lava-surface') node.position.y += .02
  })
  dressEntrances(hot, scene, rock, block)
}

/** У Жаровни — разбитые ворота культа. У шахты — затяжки над путями
 * и бревенчатый накат над конторой. Ни одна стойка не сужает проход. */
function dressEntrances(hot: boolean, scene: THREE.Scene, rock: THREE.Texture, block: Block) {
  const pieces: [THREE.Matrix4, THREE.Color][] = []
  const oak = '#946246', iron = '#514444', gold = '#e5ae58', basalt = '#88767a', rim = '#bf9873'
  function box(x: number, y: number, z: number, w: number, h: number, d: number, color: string, lean = 0) {
    const matrix = hot ? new THREE.Matrix4().makeRotationZ(lean) : new THREE.Matrix4().makeRotationX(lean)
    pieces.push([matrix.scale(new THREE.Vector3(w, h, d)).setPosition(x, y, z), new THREE.Color(color)])
  }
  if (hot) {
    for (const z of [52, 48]) {
      const height = z === 52 ? 2.19 : 1.94
      for (const sign of [-1, 1]) {
        const x = 60.5 + 1.57 * sign
        for (let j = 0; j < 6; j++) {
          const chipped = sign === 1 && z === 52 && j === 3
          box(x + (chipped ? .055 : 0), (j + .5) * height / 6, z, chipped ? .24 : .35, height / 6 - .009, .51, j % 3 ? basalt : rim, .03 * sign)
        }
        for (const y of [.12, height - .105]) {
          box(x, y, z, .44, .175, .62, rim)
          box(x, y, z, .45, .046, .637, gold)
        }
        box(x - sign * .235, height - .18, z, .88, .18, .34, basalt, -.72 * sign)
      }
      box(60.5, height + .075, z, 3.66, .22, .47, basalt)
      for (const side of [-1, 1]) {
        for (let j = -5; j <= 5; j++) {
          if ((j === -3 && z === 52) || (j === 2 && z === 48)) continue
          box(60.5 + j * .301, height + .078, z + side * .246, .22, .09, .026, rim)
        }
        for (let j = 0; j < 3; j++) {
          const d = .38 - .118 * j
          box(60.5, height + .04, z + side * (.26 + .036 * j), d, d, .072, j === 1 ? iron : gold, Math.PI / 4)
        }
      }
      block(58.7, z - .34, 62.3, z + .34, height + .38, height - .32, undefined, true)
      for (const x of [59, 62]) block(x - .18, z - .31, x + .18, z + .31, height)
    }
  } else {
    for (const x of [57.77, 54.23, 50.55]) {
      box(x, 2.11, 28.5, .235, .24, 3.35, oak)
      for (const s of [-1, 1]) {
        const z = 28.5 + s * 1.436
        box(x, 1, z, .184, 2, .185, oak)
        box(x, 1.724, z - s * .307, .126, .138, .89, oak, s * .77)
        for (const y of [.16, 1.5, 1.919]) box(x, y, z, .206, .099, .21, iron)
        block(x - .103, z - .11, x + .103, z + .11, 2.11)
      }
      block(x - .14, 27, x + .14, 30, 2.27, 1.92, undefined, true)
    }
    // Над срезом деревянных стен продолжаем обвязку до балок перекрытия.
    for (const y of [1.476, 1.726, 1.976]) {
      for (const x of [47, 52]) box(x, y, 33, .146, .254, 6, oak)
      box(50.5, y, 30, 7.13, .254, .146, oak)
    }
    for (let j = 0; j < 24; j++) box(50.5, 2.19, 30.125 + j * .25, 7.18, .14, .252, j % 3 ? oak : '#704833')
    for (let x = 47; x <= 54; x++) box(x, 2.056, 33, .157, .16, 6.05, '#684231')
    block(47, 30, 54, 36, 2.3, 1.97, undefined, true)
  }
  const mesh = new THREE.InstancedMesh(new RoundedBoxGeometry(1, 1, 1, 1, .051), new THREE.MeshStandardMaterial({ map: rock }), pieces.length)
  pieces.forEach(([matrix, tint], i) => { mesh.setMatrixAt(i, matrix); mesh.setColorAt(i, tint) })
  mesh.receiveShadow = mesh.castShadow = true
  mesh.name = hot ? 'vulkanis-gate' : 'mine-beams'
  scene.add(mesh)
}
