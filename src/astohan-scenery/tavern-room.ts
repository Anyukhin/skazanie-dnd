import * as THREE from 'three'
import { workshop } from './palace-atelier'
import { tavernPaint } from './tavern-decor-paint'
import { hall } from './tavern-decor-hall'
import { buffet, table, stool } from './tavern-decor-food'
import { hearth } from './tavern-decor-fire'

type Point = { x: number; z: number }
type Pose = Point & { yaw: number }
type Table = Point & { seats: Pose[] }
type Block = (xMin: number, zMin: number, xMax: number, zMax: number,
  high: number, low?: number, frame?: undefined, overhead?: boolean) => void

export type TavernLayout = {
  spawn: Pose
  exit: Point
  tables: Table[]
  blocked(x: number, z: number, radius: number, ignoreSeats?: boolean): boolean
  step(dt: number): void
}

export function tavernLayout(block: Block = () => {}): Omit<TavernLayout, 'step'> {
  const solids: { left: number; right: number; front: number; back: number; seat: boolean }[] = []
  function solid(left: number, back: number, right: number, front: number, high: number, seat = false) {
    solids.push({ left, back, right, front, seat })
    block(left, back, right, front, high)
  }
  function blocked(x: number, z: number, radius: number, ignoreSeats = false) {
    if (x < 5 || x > 19 || z < 3 || z > 15) return true
    for (const b of solids) {
      if (ignoreSeats && b.seat) continue
      const dx = Math.max(0, b.left - x, x - b.right)
      const dz = Math.max(0, b.back - z, z - b.front)
      if (dx * dx + dz * dz <= radius * radius) return true
    }
    return false
  }
  const tables = [[8.4, 6.7], [8.4, 11.3], [15.6, 10.4]].map(([x, z]) => {
    const seats = [[0, -.86], [1.08, 0], [0, .86], [-1.08, 0]].map(([dx, dz]) => {
      const sx = x + dx, sz = z + dz
      solid(sx - .2, sz - .2, sx + .2, sz + .2, .292, true)
      return { x: sx, z: sz, yaw: Math.atan2(-dx, -dz) }
    })
    solid(x - .825, z - .6, x + .825, z + .6, .505)
    block(x - .515, z - .339, x + .514, z + .302, .826, .505, undefined, true)
    return { x, z, seats }
  })
  solid(4, 2, 20, 3.19, 4)
  solid(4, 14.81, 20, 16, 4)
  solid(4, 3, 5.19, 15, 4)
  solid(18.81, 3, 20, 15, 4)
  for (const x of [5.801, 18.199]) {
    solid(x - .611, 3.17, x + .611, 3.88, 1.47)
    solid(x - .611, 14.117, x + .611, 14.84, 1.47)
  }
  for (const z of [6, 9, 12]) {
    block(5, z - .133, 5.406, z + .133, 1.927, 1.479, undefined, true)
    block(18.594, z - .133, 19, z + .133, 1.927, 1.479, undefined, true)
  }
  solid(8.5, 3, 11.8, 3.96, 4)
  solid(12.9, 5.25, 17.75, 6.05, .71)
  solid(12.75, 3, 17.9, 3.68, 2.45)
  for (const x of [13.095, 17.555]) block(x - .088, 5.736, x + .088, 5.926, 1.099, .71, undefined, true)
  block(12.959, 5.467, 17.691, 5.702, .919, .71, undefined, true)
  block(5, 3, 19, 15, 5, 3.1, undefined, true)
  block(5, 13.472, 19, 13.542, 3.16, 2.216, undefined, true)
  for (const s of [-1, 1]) {
    const x = 12 + s * 6.03
    block(x - .981, 3, x + .981, 15, 3.15, 2.322, undefined, true)
    for (let i = 0; i < 7; i++) {
      const px = 12 + s * i
      const z = 4.64 + i * .135
      block(px - 1, z - .113, px + 1, z + .113, 3.177, 2.225, undefined, true)
    }
  }
  for (const x of [8.4, 15.6]) block(x - .61, 8.39, x + .61, 9.61, 3.18, 2.318, undefined, true)
  return { spawn: { x: 12, z: 12.35, yaw: 0 }, exit: { x: 12, z: 14.65 }, tables, blocked }
}

export function buildTavern(scene: THREE.Scene, block: Block): TavernLayout {
  const layout = tavernLayout(block)
  const { place, finish } = workshop(scene, block)
  const art = tavernPaint()
  hall(place, art)
  const step = hearth(scene, place, art)
  buffet(place(15.325, 5.65), art)
  layout.tables.forEach(({ x, z, seats }, i) => {
    table(place(x, z), art, i)
    for (const seat of seats) stool(place(seat.x, seat.z, seat.yaw), art)
  })
  finish()
  return { ...layout, step }
}
