import * as THREE from 'three'
import { edgeFloorHeight, libraryPortalContext } from '../../src/board3d-walls'
import { edgeKey } from '../../src/tactical-map-client'
import type { TacticalMap } from '../../src/types'
import type { createBoard3DScene } from '../../src/board3d-scene'
import type { makeSpace } from './space'

type Board = ReturnType<typeof createBoard3DScene>
type Block = ReturnType<typeof makeSpace>['block']

import { gateLeaf } from '../../src/astohan-scenery/outer-gate'

/** Одна команда на весь дверной проём. Каждая створка сохраняет
 * собственную петлю, ручку и геометрию штатной двери доски. */
export function dressDoors(board: Board, map: TacticalMap, block: Block) {
  const stormberg = map.locationId === 'astohan-stormberg'
  const original = board.group.getObjectByName('doors')
  for (const child of original?.children ?? []) child.visible = child.name.startsWith('door-swing:')
  const styled = !!board.group.getObjectByName('styled-edges')
  const trim = new THREE.MeshStandardMaterial({ color: '#b48743', metalness: .48, roughness: .38 })
  const pin = new THREE.CylinderGeometry(.026, .026, .18, 12)
  const oak = new THREE.MeshStandardMaterial({ color: '#62402d' })
  const cube = new THREE.BoxGeometry()
  const stud = new THREE.SphereGeometry(.014, 8, 6)
  function leafFor(id: string, x: number, z: number, angle: number, width: number, height: number, hand: number, floor: number, arched: boolean) {
    const outside = stormberg && z === 17
    const gate = outside ? gateLeaf(board.group, width, height) : null
    const pivot = gate?.pivot ?? board.group.getObjectByName('door-swing:' + id)!
    const leaf = gate?.leaf ?? pivot.getObjectByName('door-swing-leaf')!
    // На случай резервной палитры доска строит створки вдоль разных осей.
    // У всех петель демо локальный +X направлен от петли к ручке.
    const verticalFallback = !styled && angle === -Math.PI / 2
    const basis = verticalFallback ? -Math.PI / 2 : 0
    if (!arched) {
      pivot.position.set(x, floor, z)
      pivot.rotation.y = angle - basis
    }
    const span = width / (styled ? .5 : .57)
    if (!arched && !outside && !stormberg) leaf.scale.set(verticalFallback ? 1 : span, height / 1.25, verticalFallback ? span : 1)
    const details = new THREE.Group()
    details.userData.walkOwned = true
    pivot.add(details)
    if (stormberg && !outside) for (const side of [-1, 1]) for (const y of [.14 * height, .86 * height]) {
      const hinge = new THREE.Mesh(pin, trim)
      hinge.position.set(0, y, side * .054)
      details.add(hinge)
      for (const u of [.09, .53, .92]) {
        const rivet = new THREE.Mesh(stud, trim)
        rivet.position.set(width * u, y, side * .041)
        details.add(rivet)
      }
    }
    const local = new THREE.Matrix4(), world = new THREE.Matrix4(), relative = new THREE.Vector3()
    // Одинаковая ориентированная коробка у камеры и у героя. Пустой угол
    // между косяком и приоткрытой дверью остаётся свободным для обзора.
    const thickness = outside ? .111 : .064
    const bounds = block(0, -thickness, width, thickness, height, 0, { local, world })
    function pose(yaw: number) {
      leaf.rotation.y = yaw * hand
      details.rotation.y = basis + leaf.rotation.y
      world.makeRotationY(angle + leaf.rotation.y).setPosition(x, floor, z)
      local.copy(world).invert()
    }
    return {
      pose,
      intersects(p: THREE.Vector3) {
        return bounds.distanceToPoint(relative.copy(p).applyMatrix4(local)) < .19 - 1e-6
      },
      yaw: () => angle + leaf.rotation.y,
    }
  }

  const edges = map.doors.filter(d => d.state !== 'broken' && board.group.getObjectByName('door-swing:' + d.id))
  const pairs = new Set<string>()
  const groups = edges.flatMap(first => {
    if (pairs.has(first.id)) return []
    const other = edges.find(d => d.dir === first.dir && d.state === first.state && d.x === first.x + Number(d.dir === 's') && d.y === first.y + Number(d.dir === 'e'))
    if (other) pairs.add(other.id)
    return [other ? [first, other] : [first]]
  })
  if (stormberg) {
    const entrance = edges.find(d => d.dir === 's')!
    groups.push([11, 12].map(x => ({ ...entrance, id: 'walk-gate-' + x, x, y: 16, state: 'open' })))
  }
  // Одиночные двери и смежные пары используют одну физику поворота.
  return groups.map(parts => {
    const double = parts.length === 2, first = parts[0]
    const horizontal = first.dir === 's'
    const edge = map.edges[edgeKey(first.x, first.y, first.dir)]
    const floor = edgeFloorHeight(map, edge)
    const arched = libraryPortalContext(map, edge)
    const x = first.x + (horizontal ? parts.length / 2 : 1)
    const z = first.y + (horizontal ? 1 : parts.length / 2)
    const half = arched ? .445 : parts.length / 2 - .1
    const gate = stormberg && z === 17
    const height = gate ? 1.96 : arched ? 1.65 : stormberg ? (double ? 1.81 : 1.59) : 1.28
    const width = double ? half - .001 : half * 2
    const leaves = parts.map(({ id }, index) => {
      const along = index ? half : -half
      return leafFor(id, x + (horizontal ? along : 0), z + (horizontal ? 0 : along),
        (horizontal ? 0 : -Math.PI / 2) + index * Math.PI, width, height,
        (horizontal ? -1 : 1) * (index ? -1 : 1), floor, arched)
    })
    if (!stormberg) {
      for (const s of [-1, 1, 0]) {
        const post = !!s, span = post ? .11 : parts.length, depth = .205
        const dx = horizontal ? span / 2 : depth / 2, dz = horizontal ? depth / 2 : span / 2
        const px = x + (horizontal ? s * (half + .05) : 0), pz = z + (horizontal ? 0 : s * (half + .05))
        const bottom = floor + (post ? 0 : height)
        const top = floor + (arched ? 1.8 : 1.38)
        block(px - dx, pz - dz, px + dx, pz + dz, top, bottom, undefined, !post)
        if (!arched) {
          const beam = new THREE.Mesh(cube, oak)
          beam.position.set(px, (bottom + top) / 2, pz)
          beam.scale.set(dx * 2, top - bottom, dz * 2)
          beam.receiveShadow = true
          beam.userData.walkOwned = true
          board.group.add(beam)
        }
      }
    }
    const initial = first.state === 'open'
    let open = initial, progress = initial ? 1 : 0, sign = 1
    function pose(t: number) {
      const yaw = sign * Math.PI / 2 * t * t * (3 - 2 * t)
      leaves.forEach(leaf => leaf.pose(yaw))
    }
    function side(p: THREE.Vector3) { return horizontal ? p.z - z : p.x - x }
    function blocked(p: THREE.Vector3) {
      return open && (Math.abs(side(p)) < .31 || (side(p) * sign > 0 && Math.abs(side(p)) < (double ? 1.18 : 1.08)))
    }
    function step(dt: number, p: THREE.Vector3) {
      const next = THREE.MathUtils.clamp(progress + (open ? 1 : -1) * dt * 2.15, 0, 1)
      if (next === progress) return
      pose(next)
      // Если герой рванул навстречу закрывающейся створке, возвращаем
      // обе половинки в безопасное положение и открываем проход.
      if (leaves.some(leaf => leaf.intersects(p))) {
        pose(progress)
        open = true
      } else progress = next
    }
    pose(progress)
    return {
      x, z, step, blocked, get open() { return open },
      get busy() { return progress > 0 && progress < 1 },
      angles: () => leaves.map(leaf => leaf.yaw()),
      name: gate ? 'ворота дворца' : stormberg ? (double ? 'двери галереи' : x < 12 ? 'дверь кабинета' : 'дверь архива') :
        first.state === 'locked' ? 'замок в режиме осмотра' : double ? 'ворота' : 'дверь',
      toggle(p: THREE.Vector3) {
        if (blocked(p) || (progress > 0 && progress < 1)) return
        if (!open) sign = side(p) > 0 ? -1 : 1
        open = !open
      },
      clear(p: THREE.Vector3) {
        if (!leaves.some(leaf => leaf.intersects(p))) return
        sign = side(p) > 0 ? -1 : 1
        open = true
        progress = 1
        pose(progress)
      },
      reset() { sign = 1; open = initial; progress = initial ? 1 : 0; pose(progress) },
    }
  })
}
