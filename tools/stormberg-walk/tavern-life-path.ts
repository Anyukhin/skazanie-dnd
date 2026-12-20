import type { TavernLayout } from './tavern-room'

export type Point = { x: number; z: number }
export const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.z - b.z)
export const bearing = (a: Point, b: Point) => Math.atan2(b.x - a.x, b.z - a.z)

// У каждого гостя свой табурет. Подойти вплотную к нему разрешаем только
// при посадке или вставании. В остальное время это обычное препятствие.
export function tavernPaths(room: Pick<TavernLayout, 'blocked' | 'tables'>) {
  const stools = room.tables.flatMap(table => table.seats)
  const width = 71, height = 61
  const grid = Array.from({ length: width * height }, (_, i) =>
    ({ x: 5 + i % width / 5, z: 3 + Math.floor(i / width) / 5 }))
  const solid = grid.map(p => room.blocked(p.x, p.z, .23, true))
  const previous = new Int32Array(grid.length), queue = new Int32Array(grid.length)

  function path(from: Point, to: Point, people: Point[], seat?: Point) {
    const blocked = (p: Point, index?: number) =>
      (index == null ? room.blocked(p.x, p.z, .23, true) : solid[index])
      || stools.some(s => s !== seat && Math.abs(p.x - s.x) < .44 && Math.abs(p.z - s.z) < .44)
      || people.some(other => distance(p, other) < .56 && distance(p, other) < distance(from, other) + .001)
    function clear(a: Point, b: Point) {
      const count = Math.ceil(distance(a, b) / .055)
      for (let n = 1; n <= count; n++) {
        const f = n / count
        if (blocked({ x: a.x + (b.x - a.x) * f, z: a.z + (b.z - a.z) * f })) return false
      }
      return true
    }
    if (blocked(to)) return []
    if (clear(from, to)) return [to]

    // Поиск только при смене цели или помехе. Прямые участки сокращаем,
    // проверяя реальные габариты, в том числе у самых углов столов.
    previous.fill(-2)
    let end = 0
    const ix = Math.round((from.x - 5) * 5), iz = Math.round((from.z - 3) * 5)
    for (let row = iz - 1; row <= iz + 1; row++) for (let col = ix - 1; col <= ix + 1; col++) {
      const i = row * width + col
      if (!grid[i] || blocked(grid[i], i) || !clear(from, grid[i])) continue
      previous[i] = -1
      queue[end++] = i
    }
    for (let j = 0; j < end; j++) {
      const i = queue[j], p = grid[i]
      if (distance(p, to) < .33 && clear(p, to)) {
        const reverse = [to]
        for (let k = i; k !== -1; k = previous[k]) reverse.push(grid[k])
        const result: Point[] = []
        let a = from
        while (reverse.length) {
          const index = reverse.findIndex(b => clear(a, b))
          if (index < 0) return []
          result.push(a = reverse[index])
          reverse.length = index
        }
        return result
      }
      for (const k of [i + 1, i - 1, i + width, i - width]) {
        if (previous[k] !== -2 || blocked(grid[k], k)) continue
        previous[k] = i
        queue[end++] = k
      }
    }
    return []
  }
  return path
}
