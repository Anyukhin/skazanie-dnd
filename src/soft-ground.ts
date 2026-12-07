/**
 * Мягкие границы покрытий пола на 2D-доске (четвёртый круг отрисовки карт).
 *
 * На нарисованной боевой карте земля переходит в камень неровным краем, тропа
 * — мазок, а не лесенка клеток. Здесь граница покрытия — линия уровня поля:
 * индикатор покрытия по центрам клеток раскладывается билинейно и сдвигается
 * плавным шумом от мировых координат точки. На прямом стыке линия гуляет
 * около ребра клетки, на углу скругляется дугой. Шум общий для обеих сторон
 * стыка, поэтому соседние клетки сходятся без шва, а рисунок одинаков в любом
 * кадре, на любом зуме и у любого игрока.
 *
 * Модуль — чистая геометрия: он не знает ни карты, ни фактур. Сетка, клики и
 * проходимость не меняются — это только рисунок.
 */

/** Контекст, которому достаточно путей: подмножество `CanvasRenderingContext2D`. */
export type PathSink = {
  moveTo(x: number, y: number): void
  lineTo(x: number, y: number): void
  closePath(): void
}

/** Хеш строки сида в 32 бита (FNV-1a). */
export function softSeed(seed: string): number {
  let hash = 0x811c9dc5
  for (let index = 0; index < seed.length; index += 1) {
    hash ^= seed.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193)
  }
  return hash >>> 0
}

function lattice(seed: number, x: number, y: number) {
  let hash = Math.imul(x | 0, 0x27d4eb2d) ^ Math.imul(y | 0, 0x165667b1) ^ seed
  hash = Math.imul(hash ^ (hash >>> 15), 0x2c1b3c6d)
  hash = Math.imul(hash ^ (hash >>> 12), 0x297a2d39)
  hash ^= hash >>> 15
  return ((hash >>> 0) % 2048) / 1023.5 - 1
}

function valueNoise(seed: number, x: number, y: number) {
  const x0 = Math.floor(x)
  const y0 = Math.floor(y)
  const fx = x - x0
  const fy = y - y0
  const sx = fx * fx * (3 - 2 * fx)
  const sy = fy * fy * (3 - 2 * fy)
  const top = lattice(seed, x0, y0) + (lattice(seed, x0 + 1, y0) - lattice(seed, x0, y0)) * sx
  const bottom = lattice(seed, x0, y0 + 1) + (lattice(seed, x0 + 1, y0 + 1) - lattice(seed, x0, y0 + 1)) * sx
  return top + (bottom - top) * sy
}

/**
 * Плавный шум −1..1 в точке карты (в клетках): крупная волна около клетки и
 * мелкая рябь вдвое короче. Решётка повёрнута относительно сетки, чтобы узлы
 * шума не ложились на углы клеток и кромка не повторяла шаг сетки.
 */
export function softNoise(seed: number, x: number, y: number) {
  const u = x * 0.83 + y * 0.31
  const v = y * 0.83 - x * 0.31
  return Math.max(-1, Math.min(1, valueNoise(seed, u, v) * 0.72 + valueNoise(seed ^ 0x5bd1e995, u * 2.1 + 17.3, v * 2.1 - 5.9) * 0.34))
}

/** Сколько отрезков кромки на сторону клетки: на крупной клетке кромка глаже. */
export function softSteps(size: number) {
  return size <= 20 ? 3 : size <= 44 ? 4 : 6
}

/**
 * Добавляет в текущий путь область клетки, где `field(u, v) > 0` (`u, v` —
 * доли клетки 0..1 от её левого верхнего угла). Клетка делится на `steps²`
 * ячеек, в каждой область отсекается по линейной интерполяции значений в
 * углах (marching squares). Все многоугольники обходятся по часовой стрелке,
 * поэтому один `fill()` закрашивает их объединение без швов между ячейками.
 * Возвращает, добавлено ли хоть что-то.
 */
export function traceSoftRegion(
  path: PathSink, field: (u: number, v: number) => number,
  left: number, top: number, size: number, steps: number,
): boolean {
  const n = steps + 1
  const values = new Float64Array(n * n)
  let any = false
  let all = true
  for (let j = 0; j < n; j += 1) {
    for (let i = 0; i < n; i += 1) {
      const value = field(i / steps, j / steps)
      values[j * n + i] = value
      if (value > 0) any = true
      else all = false
    }
  }
  if (!any) return false
  const cell = size / steps
  if (all) {
    path.moveTo(left, top)
    path.lineTo(left + size, top)
    path.lineTo(left + size, top + size)
    path.lineTo(left, top + size)
    path.closePath()
    return true
  }
  const xs = [0, 1, 1, 0]
  const ys = [0, 0, 1, 1]
  const corner = [0, 0, 0, 0]
  for (let j = 0; j < steps; j += 1) {
    for (let i = 0; i < steps; i += 1) {
      corner[0] = values[j * n + i]
      corner[1] = values[j * n + i + 1]
      corner[2] = values[(j + 1) * n + i + 1]
      corner[3] = values[(j + 1) * n + i]
      const inside = (corner[0] > 0 ? 1 : 0) + (corner[1] > 0 ? 1 : 0) + (corner[2] > 0 ? 1 : 0) + (corner[3] > 0 ? 1 : 0)
      if (inside === 0) continue
      const x0 = left + i * cell
      const y0 = top + j * cell
      let started = false
      const point = (x: number, y: number) => {
        if (started) path.lineTo(x, y)
        else { path.moveTo(x, y); started = true }
      }
      for (let k = 0; k < 4; k += 1) {
        const a = corner[k]
        const b = corner[(k + 1) % 4]
        if (a > 0) point(x0 + xs[k] * cell, y0 + ys[k] * cell)
        if ((a > 0) !== (b > 0)) {
          const t = a / (a - b)
          const ax = xs[k], ay = ys[k], bx = xs[(k + 1) % 4], by = ys[(k + 1) % 4]
          point(x0 + (ax + (bx - ax) * t) * cell, y0 + (ay + (by - ay) * t) * cell)
        }
      }
      path.closePath()
    }
  }
  return true
}

/**
 * Отрезки линии уровня `field = 0` внутри клетки — для обводки кромки (рябь у
 * берега, влажный срез). Отрезок отдаётся колбэку в пикселях холста.
 */
export function traceSoftContour(
  field: (u: number, v: number) => number,
  left: number, top: number, size: number, steps: number,
  segment: (x0: number, y0: number, x1: number, y1: number) => void,
) {
  const n = steps + 1
  const values = new Float64Array(n * n)
  let positive = false
  let negative = false
  for (let j = 0; j < n; j += 1) {
    for (let i = 0; i < n; i += 1) {
      const value = field(i / steps, j / steps)
      values[j * n + i] = value
      if (value > 0) positive = true
      else negative = true
    }
  }
  if (!positive || !negative) return
  const cell = size / steps
  const xs = [0, 1, 1, 0]
  const ys = [0, 0, 1, 1]
  const corner = [0, 0, 0, 0]
  const crossings: number[] = []
  for (let j = 0; j < steps; j += 1) {
    for (let i = 0; i < steps; i += 1) {
      corner[0] = values[j * n + i]
      corner[1] = values[j * n + i + 1]
      corner[2] = values[(j + 1) * n + i + 1]
      corner[3] = values[(j + 1) * n + i]
      crossings.length = 0
      for (let k = 0; k < 4; k += 1) {
        const a = corner[k]
        const b = corner[(k + 1) % 4]
        if ((a > 0) === (b > 0)) continue
        const t = a / (a - b)
        const ax = xs[k], ay = ys[k], bx = xs[(k + 1) % 4], by = ys[(k + 1) % 4]
        crossings.push(left + (i + ax + (bx - ax) * t) * cell, top + (j + ay + (by - ay) * t) * cell)
      }
      for (let index = 0; index + 3 < crossings.length; index += 4) {
        segment(crossings[index], crossings[index + 1], crossings[index + 2], crossings[index + 3])
      }
    }
  }
}
