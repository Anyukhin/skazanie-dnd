import * as THREE from 'three'
import { cellAt, edgeBetween } from '../tactical-map-client'
import type { SeeThrough } from '../board3d-see-through'
import type { TacticalMap, TacticalProp } from '../types'
import { entranceSupports } from './entrance-supports'
import { crimson, half, sides, workshop } from './palace-atelier'
import { councilSeats, councilTable } from '../astohan-council'
import { archiveDesk, bookStack, chair, chartDesk, councilDesk, throne } from './palace-furniture'
import { palacePaint } from './palace-paint'
import { picture, portalFrame, wall } from './palace-walls'

function openFloor(map: TacticalMap, x: number, z: number) {
  const cell = cellAt(map, x, z)
  return cell?.revealed && !cell.elevation
}

function gallery(group: THREE.Group, high: THREE.Group, map: TacticalMap,
  props: ReadonlyMap<string, TacticalProp>, models: ReadonlyMap<string, THREE.Group>) {
  const art = palacePaint()
  const low = workshop(group), upper = workshop(high)
  // Размеры накладок сняты с конкретной мебели. На старой, перемещённой
  // или повреждённой опоре остаётся её собственная модель.
  function support(id: string, asset: string, x: number, z: number, depth = 2, rotation = 0) {
    const p = props.get(id), model = models.get(id)
    if (!p || !model || p.assetId !== asset || p.state || !p.blocksMove || p.mount || p.transition
      || p.rotation !== rotation || p.scale !== 1 || p.footprint.length !== 2 * depth
      || model.userData.modelSource !== 'glb' || model.position.x !== x || model.position.z !== z
      || model.position.y !== 0 || p.interaction?.pointOfInterest) return
    for (let i = x - 1; i < x + 1; i++) for (let j = z - depth / 2; j < z + depth / 2; j++) {
      if (!openFloor(map, i, j) || !p.footprint.some(c => c.x === i && c.y === j)) return
    }
    return model
  }
  const desk = support('war-table', 'table_royal', 12, 8.5, 5, 90)
  if (desk?.getObjectByName('ares-council-papers') && Number.isFinite(desk.userData.surfaceHeight)) {
    councilDesk(low.place, desk, art)
  }
  const council = councilTable(map)
  if (council && props.get(council.id) === council && council.footprint.every(c => openFloor(map, c.x, c.y))) {
    for (const seat of councilSeats) {
      // Приглушённая контактная тень не должна выступать за раскрытое пятно.
      if (openFloor(map, seat.x, seat.y)) chair(low.place(seat.seatX, seat.seatZ, seat.yaw, .019), crimson, art.shade)
    }
  }
  const seat = support('throne', 'royal_throne', 12, 3)
  if (seat) throne(low.place, seat, null, art.shade)
  const west = support('council-table', 'table_round', 4, 8)
  const east = support('archive-desk', 'table_small', 20, 8)
  if (west) chartDesk(low.place, new THREE.Box3().setFromObject(west).max.y, art)
  if (east) archiveDesk(low.place, new THREE.Box3().setFromObject(east).max.y)
  const shelf = props.get('east-books'), bookcase = models.get('east-books')
  if (bookcase && shelf?.assetId === 'bookshelf' && !shelf.state && !shelf.mount && !shelf.rotation
    && shelf.footprint.length === 4 && [18, 19, 20, 21].every(x => openFloor(map, x, 5)
      && shelf.footprint.some(c => c.x === x && c.y === 5))) {
    const top = new THREE.Box3().setFromObject(bookcase).max.y
    for (const [x, count] of [[18.48, 3], [18.75, 4], [19.25, 2], [20.46, 3], [21.2, 4], [21.45, 2]]) {
      bookStack(low.place, x, 5.57, top, count)
    }
  }

  // Отделка на лицевой стороне каждого простенка. Не достраиваем стену
  // в тумане, поверх пробитого проёма или в соседней закрытой комнате.
  function panel(x: number, z: number, yaw: number, width: number, painting?: 'harbour' | 'dusk' | 'chart') {
    const dx = Math.round(Math.sin(yaw)), dz = Math.round(Math.cos(yaw))
    for (let i = .5 - width / 2; i < width / 2; i++) {
      const px = Math.floor(x + dx * .5 + i * dz), pz = Math.floor(z + dz * .5 - i * dx)
      if (!openFloor(map, px, pz) || edgeBetween(map, px, pz, px - dx, pz - dz)?.kind !== 'wall') return
    }
    wall(low.place(x, z, yaw), width, art, false, 'low')
    const face = upper.place(x, z, yaw)
    wall(face, width, art, true, 'high')
    if (painting) {
      const [span, height] = width === 4 ? [2.23, 1.637] : width === 5 ? [2.56, 1.689] : [2.88, 1.799]
      picture(face, art[painting], span, height)
    }
  }
  function hasDoor(x: number, z: number, dx: number, dz: number) {
    const id = edgeBetween(map, x, z, x + dx, z + dz)?.doorId
    return id && map.doors.some(door => door.id === id && door.state !== 'broken')
  }
  for (const s of sides) {
    // Над существующей створкой, без замены её петли и полотна.
    const inside = s < 0 ? 7 : 16
    if (openFloor(map, inside, 8) && hasDoor(inside, 8, s, 0)) {
      portalFrame(upper.place(12 + s * 5, 8.5, -s * half, 0, .5), art, 1.916, 1.695)
    }
    panel(12 + s * 5, 6, -s * half, 4, s < 0 ? 'harbour' : 'dusk')
    panel(12 + s * 5, 11.5, -s * half, 5, s < 0 ? 'dusk' : 'harbour')
    panel(12 + s * 3, 14, Math.PI, 4)
    panel(12 + s * 3, 15.5, -s * half, 3)
    panel(12 + s * 11, 8, -s * half, 6, s < 0 ? 'chart' : 'dusk')
    panel(12 + s * 8, 11, Math.PI, 6)
    panel(12 + s * 8, 5, 0, 6)
  }
  if ([11, 12].every(x => openFloor(map, x, 13) && hasDoor(x, 13, 0, 1))) {
    portalFrame(upper.place(12, 14, Math.PI), art, 1.916)
  }
  low.finish()
  upper.finish()
}

function cavern(high: THREE.Group, map: TacticalMap) {
  const hot = map.locationId === 'astohan-vulkanis-brazier'
  function visible(at: number) {
    if (hot) {
      for (const z of [at - 1, at]) {
        if (![59, 60, 61].every(x => openFloor(map, x, z))) return false
        if ([58, 62].some(x => cellAt(map, x, z) && !openFloor(map, x, z))) return false
      }
      return edgeBetween(map, 59, at - 1, 58, at - 1)?.kind === 'wall'
        && edgeBetween(map, 61, at - 1, 62, at - 1)?.kind === 'wall'
    }
    const x = Math.floor(at)
    return [27, 28, 29].every(z => openFloor(map, x, z))
      && [26, 30].every(z => !cellAt(map, x, z) || openFloor(map, x, z))
  }
  const mesh = entranceSupports(hot, visible).finish(() => {
    if (typeof document === 'undefined') return null
    const rock = new THREE.TextureLoader().load('/assets/maps/terrain/wall-cave.png')
    rock.wrapS = rock.wrapT = THREE.RepeatWrapping
    rock.anisotropy = 4
    return rock
  })
  if (mesh) {
    mesh.castShadow = false
    high.add(mesh)
  }
}

/** Только оформление из прогулки. Инстансы не входят в объёмы выбора и
 * не участвуют в расчёте движения. Сверху остаётся штатный срез стен. */
export function dressCloseUp(map: TacticalMap, props: ReadonlyMap<string, TacticalProp>,
  models: ReadonlyMap<string, THREE.Group>, seeThrough: SeeThrough | null) {
  if (map.levelIndex !== 0 || map.seed !== `authored-tactical:${map.locationId}:v1`) return
  const group = new THREE.Group(), high = new THREE.Group()
  group.name = 'authored-details'
  high.name = 'authored-upper-tier'
  if (map.locationId === 'astohan-stormberg' && map.width === 24 && map.height === 18) gallery(group, high, map, props, models)
  else if (map.locationId === 'astohan-smugglers-cave' && map.width === 64 && map.height === 56
    || map.locationId === 'astohan-vulkanis-brazier' && map.width === 72 && map.height === 60) cavern(high, map)
  else return
  high.visible = false
  group.add(high)
  const parts: THREE.InstancedMesh[] = []
  const materials = new Set<THREE.MeshStandardMaterial | THREE.MeshBasicMaterial>()
  group.traverse(object => {
    if (!(object instanceof THREE.InstancedMesh)) return
    parts.push(object)
    materials.add(object.material)
  })
  // Прореживаем только верхний ярус. Иначе при обращении Ареса
  // кольца видимости советников вырезают части печатей и переплётов.
  if (seeThrough) high.traverse(object => {
    if (object instanceof THREE.InstancedMesh) seeThrough.wall(object.material)
  })
  if (!parts.length) return
  return {
    group,
    update(camera: THREE.Camera) { high.visible = camera instanceof THREE.PerspectiveCamera },
    dispose() {
      group.removeFromParent()
      for (const mesh of parts) mesh.dispose()
      for (const shape of new Set(parts.map(m => m.geometry))) shape.dispose()
      for (const mat of materials) { mat.map?.dispose(); mat.dispose() }
    },
  }
}
