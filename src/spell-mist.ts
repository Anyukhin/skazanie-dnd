import { noise, smoothstep } from './spell-light-2d'
import type { BoardPoint } from './combat-animation'
import type { TacticalMap } from './types'
import { revealedAt, sightEdgeBlocked } from './tactical-map-client'

/** У переноса нет игрового маршрута. Намёк на направление допустим лишь
 * между полностью открытыми концами, без стены или скрытого угла. */
export function mistTraceVisible(map: TacticalMap, from: BoardPoint, to: BoardPoint) {
  let x = Math.floor(from.x), y = Math.floor(from.y)
  const endX = Math.floor(to.x), endY = Math.floor(to.y)
  const dx = endX - x, dy = endY - y
  if (!revealedAt(map, x, y) || !revealedAt(map, endX, endY)) return false
  const stepX = Math.sign(dx), stepY = Math.sign(dy)
  let col = 1, row = 1
  while (x !== endX || y !== endY) {
    const a = col * Math.abs(dy), b = row * Math.abs(dx)
    const nx = x + (a <= b ? stepX : 0), ny = y + (b <= a ? stepY : 0)
    if (!revealedAt(map, nx, ny) || !revealedAt(map, x, ny) || !revealedAt(map, nx, y)) return false
    if (sightEdgeBlocked(map, { x, y }, { x: nx, y: ny }) || sightEdgeBlocked(map, { x: nx, y: ny }, { x, y })) return false
    if (nx !== x) col += 2
    if (ny !== y) row += 2
    x = nx; y = ny
  }
  return true
}

// Фазы самой магии после жеста. На .4 фигурка исчезает, на .6 возвращается.
// Вторая волна раскрывается на .62, вместе с записью прибытия.
export function mistPhase() {
  return { strength: 0, flash: 0, twist: 0, radius: 0, height: 0, scatter: 0 }
}

export function sampleMist(out: ReturnType<typeof mistPhase>, t: number, arrival: boolean, hasOrigin: boolean) {
  const start = arrival ? hasOrigin ? .43 : .02 : 0
  const peak = arrival ? .62 : .395
  const end = arrival ? 1 : .73
  const gather = smoothstep(start, peak, t)
  const release = smoothstep(peak, end, t)
  const reach = smoothstep(start, start + (peak - start) * .66, t)
  const fold = smoothstep(start + (peak - start) * .45, peak, t)
  out.strength = reach * (1 - release)
  out.flash = Math.exp(-(((t - peak) / (arrival ? .067 : .055)) ** 2))
  out.twist = (arrival ? 1 : -1) * (t * 5 + gather * 2.65 + release * 1.7)
  out.radius = .34 + .41 * reach - .38 * fold + (arrival ? .57 : .47) * release
  out.height = .14 + 1.42 * gather - (arrival ? 1.35 : .64) * release
  out.scatter = release
  return out
}

// Одно поле плотности для обеих досок. Искажение двух координат закручивает
// неровные края облака, мелкий шум дробит их на полупрозрачные пряди.
const SIZE = 96
let mist: Uint8Array<ArrayBuffer> | undefined
export function mistPixels() {
  if (mist) return mist
  const pixels = new Uint8Array(SIZE * SIZE * 4)
  const grid = Float32Array.from({ length: 1024 }, (_, i) => noise(i + 1))
  const field = (x: number, y: number) => {
    const col = Math.floor(x), row = Math.floor(y)
    const u = smoothstep(0, 1, x - col), v = smoothstep(0, 1, y - row)
    const i = col + 32 * row
    return (grid[i & 1023] * (1 - u) + grid[(i + 1) & 1023] * u) * (1 - v)
      + (grid[(i + 32) & 1023] * (1 - u) + grid[(i + 33) & 1023] * u) * v
  }
  for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) {
    const u = (2 * x + 1) / SIZE - 1, v = (2 * y + 1) / SIZE - 1
    const r = Math.hypot(u, v)
    const a = u * Math.cos(3 * r) - v * Math.sin(3 * r) + .36 * field(u * 5, v * 5)
    const b = u * Math.sin(3 * r) + v * Math.cos(3 * r) + .36 * field(v * 4, u * 4)
    const cloud = .51 * field(5 * a, 5 * b) + .29 * field(12 * a, 12 * b) + .14 * field(26 * a, 26 * b) + .06 * field(47 * a, 47 * b)
    const density = smoothstep(.16, .86, cloud + .21 - .37 * r) * (1 - smoothstep(.4, 1, r))
    const i = (y * SIZE + x) * 4
    pixels[i] = 45 + 168 * density
    pixels[i + 1] = 114 + 140 * density
    pixels[i + 2] = 255
    pixels[i + 3] = 255 * density
  }
  mist = pixels
  return mist
}
