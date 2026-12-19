import * as THREE from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { cellAt, edgeBetween, edgeList, passableAt } from '../../src/tactical-map-client'
import { terrainHeightAt } from '../../src/board3d-terrain'
import { edgeCenter, edgeFloorHeight } from '../../src/board3d-walls'
import { isLavaCell, tileLift } from '../../src/board3d-landscape'
import { propVisualLayout } from '../../src/board-render'
import type { TacticalMap } from '../../src/types'
import type { createBoard3DScene } from '../../src/board3d-scene'
import type { makeSpace } from './space'
import { addCavern } from './cavern'

type Space = ReturnType<typeof makeSpace>
type Board = ReturnType<typeof createBoard3DScene>
const tallDecor = new Set(['signpost', 'lamp_post', 'village_fence', 'milestone', 'bench', 'stool', 'chair',
  'brazier', 'cauldron', 'grave', 'hitching_post', 'night_table', 'prayer_bench', 'tree_stump', 'timber_shoring',
  'fallen_log', 'washbasin', 'weapon_rack', 'sign_board', 'wagon_wheel', 'candelabra'])
export const solidDecoration = (asset: string) => tallDecor.has(asset)
export const palaceId = 'astohan-stormberg'
const clamp = THREE.MathUtils.clamp
const neighbors = [[0, 1], [1, 0], [0, -1], [-1, 0]]

/** На доске границы уровней вертикальны. У разрешённых перепадов в одну
 * клетку добавляем ступени со стороны низкой клетки, не меняя саму карту. */
export function landscape(map: TacticalMap, board: Board, space: Space, scene: THREE.Scene) {
  const { block } = space
  if (map.theme === 'cave') addCavern(map, board, scene, block)
  const risers: THREE.Matrix4[] = [], treads: THREE.Matrix4[] = []
  const ramps = new Map<number, [number, number][]>()
  function wall(x: number, z: number, east: boolean, bottom: number, top: number) {
    const w = east ? .11 : .5, d = east ? .5 : .11
    block(x - w, z - d, x + w, z + d, top, bottom)
  }
  for (const edge of edgeList(map)) {
    if (edge.kind === 'door' || !edge.blocksMove) continue
    const { x, z } = edgeCenter(edge)
    const floor = edgeFloorHeight(map, edge)
    wall(x, z, edge.dir === 'e', floor - 1, floor + (edge.kind === 'rail' || edge.kind === 'ledge' ? .61 : 2.26))
  }
  for (let z = -1; z <= map.height; z++) for (let x = -1; x <= map.width; x++) {
    const cell = cellAt(map, x, z)
    const level = terrainHeightAt(map, x, z)
    if (!cell?.passable || isLavaCell(map, x, z)) {
      if (neighbors.some(([dx, dz]) => passableAt(map, x + dx, z + dz))) {
        const height = cell?.surface === 'water' || isLavaCell(map, x, z) ? .06 : 2
        block(x, z, x + 1, z + 1, level + height, -8)
      }
      continue
    }
    if (map.theme !== 'cave' && map.zones.find(zone => zone.id === cell.zone)?.kind === 'interior') {
      block(x, z, x + 1, z + 1, level + 4, level + 2.02, undefined, true)
    }
    for (const [dx, dz] of neighbors) {
      if (!passableAt(map, x + dx, z + dz)) continue
      const rise = terrainHeightAt(map, x + dx, z + dz) - level
      if (rise <= 0 || edgeBetween(map, x, z, x + dx, z + dz)?.blocksMove) continue
      if (rise > 1) {
        wall(x + .5 + dx / 2, z + .5 + dz / 2, !!dx, level, level + rise)
        continue
      }
      const key = z * map.width + x
      if (!ramps.has(key)) ramps.set(key, [])
      ramps.get(key)!.push([dx, dz])
      for (let j = 0; j < 8; j++) {
        const h = (j + 1) / 8, along = -.25 + (j + .5) * .75 / 8
        risers.push(new THREE.Matrix4().makeScale(dx ? .094 : .999, h - .056, dz ? .094 : .999)
          .setPosition(x + .5 + dx * along, level + (h - .056) / 2, z + .5 + dz * along))
        // Носик плиты чуть выступает перед подступенком. Верх совпадает
        // с высотой стопы в height(), тёмный шов остаётся под плитой.
        treads.push(new THREE.Matrix4().makeRotationY(dx ? Math.PI / 2 : 0)
          .setPosition(x + .5 + dx * (along - .008), level + h - .036, z + .5 + dz * (along - .008)))
      }
    }
  }
  if (risers.length) {
    const stone = new THREE.TextureLoader().load('/assets/maps/terrain/wall-cave.png')
    stone.anisotropy = 4
    stone.repeat.set(.62, .16)
    function masonry(geometry: THREE.BufferGeometry, matrices: THREE.Matrix4[], color: string) {
      const mesh = new THREE.InstancedMesh(geometry, new THREE.MeshStandardMaterial({ map: stone, color }), matrices.length)
      matrices.forEach((m, i) => {
        mesh.setMatrixAt(i, m)
        mesh.setColorAt(i, new THREE.Color().setScalar(.78 + .22 * ((i * 13) % 17) / 17))
      })
      mesh.receiveShadow = true
      scene.add(mesh)
    }
    masonry(new THREE.BoxGeometry(), risers, '#8e8179')
    masonry(new RoundedBoxGeometry(.996, .072, .107, 1, .009), treads, '#d6c3af')
  }
  const targets = new Map(board.getPropPickTargets().map(t => [t.propId, t.bounds]))
  for (const prop of map.props) {
    if (map.theme === 'cave' && !prop.mount && ['torch_wall', 'lantern_wall'].includes(prop.assetId)) {
      const { x, y: z } = prop
      const floor = terrainHeightAt(map, x, z)
      block(x - .13, z - .13, x + .13, z + .13, floor + 1.33, floor)
      continue
    }
    if (!(prop.blocksMove || solidDecoration(prop.assetId)) || prop.mount || ['destroyed', 'broken'].includes(prop.state)) continue
    const bounds = targets.get(prop.id)
    const { x, y: z, width, depth } = propVisualLayout(prop)
    const floor = terrainHeightAt(map, x, z)
    if (prop.assetId.startsWith('tree_')) {
      // Крону прореживает штатный шейдер, непроходим только ствол.
      const r = clamp(Math.min(width, depth) * .14 * prop.scale, .13, .57)
      block(x - r, z - r, x + r, z + r, floor + 3, floor)
    } else if (bounds && !bounds.isEmpty()) {
      const { min, max } = bounds
      block(min.x, min.z, max.x, max.z, max.y, min.y)
    } else {
      for (const c of prop.footprint) block(c.x + .05, c.y + .05, c.x + .95, c.y + .95, floor + 1.1, floor)
    }
  }
  function height(x: number, z: number) {
    const col = Math.floor(x), row = Math.floor(z)
    const level = terrainHeightAt(map, col, row)
    let extra = tileLift(col, row)
    for (const [dx, dz] of ramps.get(row * map.width + col) ?? []) {
      const along = (x - col - .5) * dx + (z - row - .5) * dz
      extra = Math.max(extra, Math.ceil(clamp((along + .25) / .75, 0, 1) * 8) / 8)
    }
    return level + extra
  }
  return height
}

export function arrival(map: TacticalMap, space: Space) {
  if (map.locationId === palaceId) return { x: 11.5, z: 11.62, yaw: 0 }
  const spawn = map.spawnPoints.find(point => point.role === 'party')
  const sx = (spawn?.x ?? map.width / 2) + .5, sz = (spawn?.y ?? map.height / 2) + .5
  const toward = Math.atan2(map.width / 2 - sx, sz - map.height / 2)
  // На границе леса точка прихода может лежать ещё за самой тропой.
  const trail = map.locationId === 'astohan-wild-forest' ? 'redstone-trail'
    : map.locationId === 'astohan-eldrin-heart' ? 'forest-trail' : undefined
  const entryZone = trail ?? cellAt(map, Math.floor(sx), Math.floor(sz))?.zone
  const origin = new THREE.Vector3(), direction = new THREE.Vector3()
  const choices = []
  for (let z = .5; z < map.height; z++) for (let x = .5; x < map.width; x++) {
    if (!passableAt(map, Math.floor(x), Math.floor(z))) continue
    const dist = Math.hypot(sx - x, sz - z)
    choices.push({ x, z, dist })
  }
  choices.sort((a, b) => a.dist - b.dist)
  let best = -Infinity, result
  for (const { x, z, dist } of choices) {
    if (dist > 9 && result) break
    const y = terrainHeightAt(map, x, z)
    if (!space.canStand(x, z, y)) continue
    const here = cellAt(map, Math.floor(x), Math.floor(z))
    const route = here?.zone === entryZone ? (trail ? 4 : 1.15) : 0
    const ground = here?.material === 'grass' ? -.8 : .3
    for (let i = 0; i < 12; i++) {
      const yaw = i * Math.PI / 6, dx = Math.sin(yaw), dz = -Math.cos(yaw)
      const trailBehind = trail && cellAt(map, Math.floor(x - dx * 2), Math.floor(z - dz * 2))?.zone === trail
      const base = route + ground + (trailBehind ? 1.75 : 0) + Math.cos(yaw - toward) * 1.7 - Math.abs(dist - 3.5) * .14
      // Пропускаем только заведомо проигрывающие направления, даже если
      // вся длина шага, оба края пути и плечо камеры окажутся свободными.
      if (base + 8 * .13 + 2.4 + 5.11 * .85 < best) continue
      const camera = space.clearance(origin.set(x, y + .93, z), direction.set(-dx, .22, -dz).normalize(), 2.4)
      let path = 0
      while (path < 5 && space.canStand(x + dx * path, z + dz * path, y)) path += .15
      let margin = 0
      for (const sign of [-1, 1]) for (const d of [-1, 0, 1, 2]) {
        if (space.canStand(x + dx * d + dz * sign * .46, z + dz * d - dx * sign * .46, y)) margin += .13
      }
      const score = base + margin + camera + path * .85
      if (score > best) { result = { x, z, yaw }; best = score }
    }
  }
  if (!result) throw Error('Нет свободной точки входа')
  return result
}
