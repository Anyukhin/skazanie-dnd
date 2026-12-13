import * as THREE from 'three'
import { assemble } from './scenery-kit/workshop'
import { gardenPath } from './astohan-scenery/furniture'
import { places } from './astohan-scenery/places'
import { WATER_BED_DEPTH } from './board3d-landscape'
import { resources } from './board3d-prop-resources'
import type { SeeThrough } from './board3d-see-through'
import { terrainHeightAt } from './board3d-terrain'
import { createScenery, disposeScenery, SCENERY_KIT } from './scenery-kit'
import { cellAt, edgeBetween, revealedAt } from './tactical-map-client'
import type { TacticalMap, TacticalProp } from './types'

type SceneryBounds = {
  minX: number
  maxX: number
  minZ: number
  maxZ: number
  low: number
  high: number
  label: string
  overhead: boolean
}

/** Границы до объединения сеток. В прогулке декор на стенах и столах
 * ограничивает только камеру, без новых препятствий для героя. */
export function sceneryBounds(board: THREE.Object3D): readonly SceneryBounds[] {
  return board.getObjectByName('props')?.userData.sceneryBounds ?? []
}

const normals = {
  n: [0, 1, 0], w: [1, 0, 90], e: [-1, 0, -90], s: [0, -1, 180],
} as const

/** Слой оформления только для первой версии авторских карт. Берём уже
 * отфильтрованные предметы и не создаём новых игровых целей. */
export function dressAstohan(
  parent: THREE.Group, map: TacticalMap, props: ReadonlyMap<string, TacticalProp>,
  models: ReadonlyMap<string, THREE.Group>, thickness: number, seeThrough: SeeThrough | null,
) {
  const plan = places[map.locationId]
  if (!plan || map.levelIndex !== 0 || map.seed !== `authored-tactical:${map.locationId}:v1`) return
  const pool = resources()
  const bounds: SceneryBounds[] = []
  parent.userData.sceneryBounds = bounds
  const key = (name: string) => map.locationId === 'astohan-stormberg' ? name : map.locationId + ':' + name
  function support(name: string) {
    const prop = props.get(key(name))
    if (!prop || prop.mount || prop.transition || prop.interaction?.pointOfInterest
      || prop.state || !prop.footprint.length || !prop.footprint.every(p => revealedAt(map, p.x, p.y))) return
    // При выдаче карты сервер восстанавливает действия, опущенные в каталоге.
    // Сохраняем их только на соответствующей мебели, без подмены контейнеров.
    if (prop.interactive || prop.interaction || prop.interactionKind) {
      const kind = prop.interaction?.kind ?? prop.interactionKind
      const furniture = ['market_stall', 'cart', 'bench', 'straw_bed', 'firewood_stack']
      if (!(kind === 'furnishing' && furniture.includes(prop.assetId))
        && !(kind === 'lore' && ['table_small', 'table_long', 'table_round'].includes(prop.assetId))) return
    }
    return prop
  }
  function record(model: THREE.Group, overhead: boolean) {
    model.updateWorldMatrix(true, true)
    const { min, max } = new THREE.Box3().setFromObject(model, true)
    const label = SCENERY_KIT[model.userData.sceneryKind as keyof typeof SCENERY_KIT].label
    bounds.push({ minX: min.x, maxX: max.x, minZ: min.z, maxZ: max.z, low: min.y, high: max.y, label, overhead })
  }
  for (const spot of plan) {
    if ('prop' in spot) {
      const prop = support(spot.prop)
      if (!prop || prop.assetId !== spot.asset) continue
      // Низкая расстеленная постель, как и исходная подстилка, проходима.
      if (!prop.blocksMove && !spot.pieces.every(p => p.kind === 'bedroll')) continue
      const base = models.get(prop.id)
      if (!base || base.userData.storyArtifact) continue
      let surface = base.userData.surfaceHeight
      const main = spot.pieces[0]
      const cart = prop.assetId === 'cart'
      const keep = cart || (prop.assetId === 'firewood_stack' && main.kind !== 'charredBeams')
      if (keep) {
        // У телеги потеряно колесо, у кухни сложены дрова. Оставляем
        // исходный предмет и сдвигаем его в пределах тех же клеток.
        const original = new THREE.Group()
        original.add(...base.children)
        original.scale.setScalar(cart ? .63 : .45)
        original.position.x = cart ? .36 : .255
        base.add(original)
      } else if (SCENERY_KIT[main.kind].anchor === 'floor') {
        base.clear()
        base.userData.modelSource = 'scenery-kit'
      }
      for (const p of spot.pieces) {
        const onTable = SCENERY_KIT[p.kind].anchor === 'surface'
        if (onTable && !Number.isFinite(surface)) continue
        const part = createScenery(pool, p.kind, p.variant)
        part.position.set(p.x, onTable ? surface : 0, p.z)
        part.rotation.y = THREE.MathUtils.degToRad(p.yaw)
        part.scale.setScalar(p.scale)
        if (p.kind === 'writingDesk') surface = part.userData.surfaceHeight * p.scale
        // Только сама мебель участвует в объёме выбора. Утварь и цветы
        // следуют её повороту, оставаясь отдельными узлами.
        if (p === main && !keep && !onTable) base.add(part)
        else {
          base.updateMatrix()
          part.applyMatrix4(base.matrix)
          parent.add(part)
        }
        record(part, onTable || !prop.blocksMove)
      }
      continue
    }
    const { x, z, piece } = spot
    const cell = cellAt(map, x, z)
    if (!cell?.revealed) continue
    let yaw = piece.yaw, px = x + .5, pz = z + .5, y = terrainHeightAt(map, x, z)
    if ('water' in spot) {
      if (cell.passable || cell.surface !== 'water') continue
      y -= WATER_BED_DEPTH
    } else {
      const [dx, dz, angle] = normals[spot.side]
      const edge = edgeBetween(map, x, z, x - dx, z - dz)
      if (edge?.kind !== 'wall' || !revealedAt(map, x - dx, z - dz)) continue
      // Выносные вывески и бра висят только над уже занятым местом.
      if (spot.support) {
        const prop = support(spot.support)
        if (!prop?.blocksMove || !prop.footprint.some(c => c.x === x && c.y === z)) continue
      }
      yaw = angle
      px -= dx * (.5 - thickness / 2)
      pz -= dz * (.5 - thickness / 2)
      y += 1.31 - SCENERY_KIT[piece.kind].height * piece.scale
    }
    const part = createScenery(pool, piece.kind, piece.variant)
    part.position.set(px, y, pz)
    part.rotation.y = THREE.MathUtils.degToRad(yaw)
    part.scale.setScalar(piece.scale)
    parent.add(part)
    record(part, true)
  }
  // Плиты между ручным насосом и клумбой не входят в объём выбора бочки.
  if (map.locationId === 'astohan-mittlayd' && models.has(key('rain_barrel-801'))
    && models.has(key('flower_bed-804')) && [6, 7, 8, 9].every(z => {
      const c = cellAt(map, 53, z)
      return c?.revealed && c.passable && !c.elevation && c.zone === 'yards'
    })) {
    const stones = assemble(pool, 'yard/mill-path', gardenPath, false)
    stones.position.set(53.5, 0, 8)
    stones.scale.set(1.38, 1, 1.014)
    parent.add(stones)
  }
  // Перед героем ткань и прилавки прореживаются вместе со стенами.
  if (seeThrough) for (const material of pool.materials) seeThrough.wall(material)
  return () => disposeScenery(pool)
}
