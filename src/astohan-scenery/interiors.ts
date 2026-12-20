import * as THREE from 'three'
import { cellAt, edgeBetween, edgeNeighbor, revealedAt } from '../tactical-map-client'
import { assemble, type Recipe } from '../scenery-kit/workshop'
import type { Resources } from '../board3d-prop-resources'
import type { TacticalMap, TacticalProp } from '../types'
import { candles, chair, cistern, garden, hearth, medallion } from './furniture'
import { furnishLaboratory } from './laboratory'
import { places } from './places'

const tables = new Set(['table_round', 'table_small', 'table_long', 'war_table', 'writing_desk', 'jailer_desk',
  'workbench', 'alchemy_table', 'prep_table', 'scales_table', 'bar_counter', 'shop_counter'])
const shelves = new Set(['bookshelf', 'bookcase_tall', 'pantry_shelf', 'bar_shelf', 'display_shelf', 'wardrobe',
  'cupboard', 'potion_cabinet', 'arch_shelf', 'dresser', 'scroll_rack', 'bread_oven', 'kitchen_stove'])

function faceWall(map: TacticalMap, prop: TacticalProp, model: THREE.Group) {
  // Спинку прислоняем к длинной стене. Из соседнего, ещё закрытого
  // помещения сведений не берём, достаточно самого раскрытого ребра.
  const xs = prop.footprint.map(c => c.x), zs = prop.footprint.map(c => c.y)
  const width = Math.max(...xs) - Math.min(...xs), depth = Math.max(...zs) - Math.min(...zs)
  for (const [x, z] of [[0, 1], [1, 0], [0, -1], [-1, 0]]) {
    if ((width && x) || (depth && z)) continue
    if (!prop.footprint.every(c => edgeBetween(map, c.x, c.y, c.x - x, c.y - z)?.kind === 'wall')) continue
    model.rotation.y = Math.atan2(x, z)
    const size = new THREE.Box3().setFromObject(model).getSize(new THREE.Vector3())
    const shift = prop.assetId === 'fireplace' ? .154 : Math.max(0, .39 - (x ? size.x : size.z) / 2)
    model.position.x -= x * shift
    model.position.z -= z * shift
    return true
  }
  return false
}

function spreadRug(map: TacticalMap, prop: TacticalProp, model: THREE.Group, circular: boolean) {
  const x = Math.floor(prop.x), z = Math.floor(prop.y)
  const anchor = cellAt(map, x, z)!
  const clear = (i: number, j: number) => {
    const cell = cellAt(map, i, j)
    return cell?.revealed && cell.zone === anchor.zone && cell.elevation === anchor.elevation
      && cell.passable && !map.doors.some(d => {
        const far = edgeNeighbor(d)
        return d.x === i && d.y === j || far.x === i && far.y === j
      })
  }
  if (!clear(x, z)) return
  const room = (dx: number, dz: number) => clear(x + dx, z + dz)
    && !edgeBetween(map, x, z, x + dx, z + dz)?.blocksMove
  const left = room(-1, 0), right = room(1, 0), back = room(0, -1), front = room(0, 1)
  const centerX = x + .5 + (Number(right) - Number(left)) * .38
  const centerZ = z + .5 + (Number(front) - Number(back)) * .38
  for (const dx of [-1, 1]) for (const dz of [-1, 1]) {
    if (room(dx, 0) && room(0, dz) && !clear(x + dx, z + dz)) return
  }
  const spanX = left && right ? 1.89 : left || right ? 1.49 : .83
  const spanZ = back && front ? 1.89 : back || front ? 1.49 : .83
  const size = new THREE.Box3().setFromObject(model).getSize(new THREE.Vector3())
  if (size.x < .1 || size.z < .1) return
  const factor = Math.min(3, spanX / size.x, spanZ / size.z)
  if (factor <= 1) return
  model.scale.x *= factor
  model.scale.z *= factor
  model.position.set(centerX, 0, centerZ)
  if (circular) model.rotation.y = 0
}

/** Корректируем только локальные модели до расчёта освещения и габаритов.
 * На частично открытой карте соседние вещи не влияют на положение видимых. */
export function furnishInteriors(owned: Resources, map: TacticalMap, props: TacticalProp[], models: Map<string, THREE.Group>) {
  if (!Object.hasOwn(places, map.locationId) || map.levelIndex !== 0 || map.seed !== `authored-tactical:${map.locationId}:v1`
    || map.locationId === 'astohan-stormberg' || map.locationId === 'astohan-vulkanis-brazier') return
  const available = props.filter(p => !p.state && !p.mount && !p.transition && p.footprint.length
    && p.footprint.every(c => revealedAt(map, c.x, c.y)))
  const zone = (p: TacticalProp) => cellAt(map, Math.floor(p.x), Math.floor(p.y))?.zone
  const inside = new Set(map.zones.filter(z => z.kind === 'interior').map(z => z.id))
  const seats = available.filter(p => tables.has(p.assetId) || p.assetId === 'fireplace')
  function replace(model: THREE.Group, name: string, recipe: Recipe, alt = false) {
    model.clear()
    model.add(assemble(owned, 'interiors/' + name + '/' + Number(alt), recipe, alt))
    model.userData.modelSource = 'procedural-interior'
  }
  for (const p of available) {
    const m = models.get(p.id)!
    const id = p.assetId, room = zone(p)
    const variant = (Math.floor(p.x) + Math.floor(p.y)) % 2 === 1
    if (id === 'rain_barrel') {
      replace(m, 'cistern', cistern)
      faceWall(map, p, m)
    } else if (id === 'flower_bed') replace(m, 'garden', garden, variant)
    else if (id === 'fireplace') {
      replace(m, 'hearth', hearth, map.locationId === 'astohan-redstone')
      if (!faceWall(map, p, m) && p.id === 'astohan-lomar-tower:fireplace-70') m.rotation.y = Math.PI
      const socket = new THREE.Object3D()
      socket.name = 'flame-socket'
      socket.position.set(0, .32, .15)
      m.add(socket)
    } else if (id === 'candelabra') {
      replace(m, 'candles', candles)
      m.userData.lightHeight = .67
    } else if (id === 'chair' || id === 'stool' || id === 'armchair' || id === 'bench') {
      if (id === 'chair') replace(m, 'chair', chair, variant)
      if (id === 'armchair' || id === 'stool') {
        const h = new THREE.Box3().setFromObject(m).getSize(new THREE.Vector3()).y
        m.scale.multiplyScalar(Math.min(1, (id === 'stool' ? .368 : .81) / h))
      }
      // В кухне плотника и у ткачихи исходный стул стоит за проходом.
      // Придвигаем к свободному краю только видимый, неигровой стул.
      if (!p.interactive && !p.blocksMove && !p.interaction) {
        const seat = p.id === 'astohan-redstone:chair-197' ? [45.217, 53.5]
          : p.id === 'astohan-redstone:chair-146' ? [61.54, 36.193] : null
        if (seat && seats.some(t => t.assetId === 'table_long' && zone(t) === room)) {
          const [x, z] = seat
          const at = cellAt(map, Math.floor(x), Math.floor(z))
          if (at?.revealed && at.zone === room && at.passable
            && !available.some(other => other.blocksMove && other.footprint.some(c => c.x === at.x && c.y === at.y))) {
            m.position.set(x, 0, z)
          }
        }
      }
      let distance = 2.25, dx = 0, dz = 0
      for (const table of seats) {
        if (zone(table) !== room || (id === 'armchair') !== (table.assetId === 'fireplace')) continue
        for (const cell of table.footprint) {
          const x = cell.x + .5 - m.position.x, z = cell.y + .5 - m.position.z
          const d = Math.hypot(x, z)
          if (d > .45 && d < distance) { dx = x; dz = z; distance = d }
        }
      }
      if (!dx && !dz) continue
      if (id === 'bench') {
        // У скамьи ориентация задана двумя занятыми клетками.
        if (Math.abs(dx) > Math.abs(dz)) dz = 0
        else dx = 0
      } else m.rotation.y = Math.atan2(dx, dz)
      const shift = distance < .9 ? 0 : id === 'bench' ? .155 : id === 'armchair' ? .083 : .276
      m.position.x += dx / distance * shift
      m.position.z += dz / distance * shift
    } else if (room && inside.has(room)) {
      if (shelves.has(id)) faceWall(map, p, m)
      if (id === 'rug_round' || id === 'rug_red_large' || id === 'rug_blue') {
        if (p.interactive) m.userData.rugPickBounds = new THREE.Box3().setFromObject(m)
        const hearthRug = id === 'rug_round' && seats.some(t => t.assetId === 'fireplace' && zone(t) === room
          && Math.hypot(p.x - t.x, p.y - t.y) < 1.6)
        if (hearthRug) replace(m, 'medallion', medallion, variant)
        spreadRug(map, p, m, hearthRug)
        // Доски пола имеют небольшой рельеф. При расширении ковра за
        // пределы клетки соседний настил не должен прорезать полотно.
        if (hearthRug || m.userData.modelSource === 'stamp') {
          for (const layer of m.children) layer.position.y += hearthRug ? .018 : .024
        }
      }
    }
  }
  if (map.locationId === 'astohan-lomar-tower') furnishLaboratory(owned, available, models)
}
