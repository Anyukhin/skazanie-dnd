import { bronze, bud, cedar, flax, gilt, half, ink, jade, linen, moss, oak, sides, turn, walnut, type Frame, type Point } from './workshop'

/** Рельефная розетка в плоскости XY. */
export function rosette(f: Frame, color = gilt, n = 8) {
  for (let i = 0; i < n; i++) {
    const p = f.local([0, 0, 0], [0, 0, i * turn / n])
    const r = i % 2 ? .72 : 1
    p.rod(color, [0, .14, 0], [0, r, 0], .16, .003, 5)
  }
  f.oval(bronze, [0, 0, 0], [.48, .48, .28])
}

/** Узор и край повторяют складки вывешенного полотна. */
export function tapestry(f: Frame, width: number, height: number, dye: string, trim: string) {
  function cloth(u: number, v: number, lift: number): Point {
    return [(u - .5) * width, -v * height + .075 * width * Math.abs(u - .5) * v,
      lift + .024 * Math.sin(u * turn * 3) * Math.sin(v * 1.73)]
  }
  f.sheet(dye, 24, 6, (u, v) => cloth(u, v, 0))
  for (const [a, b] of [[.06, .08], [.81, .825], [.88, .95]]) {
    f.sheet(trim, 24, 1, (u, v) => cloth(u, a + (b - a) * v, .002))
  }
  for (const s of sides) {
    for (const t of sides) {
      f.sheet(trim, 8, 1, (u, v) => cloth(.5 + s * u / 3, .48 + t * (.25 * (1 - u) + .022 * v), .004))
    }
  }
  for (let i = 0; i < 13; i++) {
    const [x, y, z] = cloth((i + .5) / 13, 1, 0)
    f.rod(i % 2 ? trim : flax, [x, y, z], [x, y - .035, z + .004], .004, .008, 5)
  }
}

export function plankTop(f: Frame, width: number, depth: number, y: number, color = oak) {
  f.box(walnut, [0, y - .043, 0], [width - .015, .034, depth - .015])
  for (let i = -2; i <= 2; i++) {
    f.box(color, [0, y - .014, i * depth / 5], [width, .028, depth / 5 - .003])
  }
}

/** Полый кувшин с завёрнутой кромкой и ручками. */
export function amphora(f: Frame, glaze: string, rim = flax, handles = true) {
  f.drum(glaze, [0, .09, 0], .19, .18, .27)
  f.oval(glaze, [0, .4, 0], [.72, .69, .72])
  f.drum(glaze, [0, .73, 0], .28, .24, .155)
  f.drum(glaze, [0, .88, 0], .155, .1, .2)
  f.hoop(rim, [0, .93, 0], .19, .026, [half, 0, 0])
  f.drum(ink, [0, .931, 0], .17, .003)
  for (const [y, r] of [[.04, .21], [.38, .36], [.46, .355], [.8, .185]]) {
    f.hoop(rim, [0, y, 0], r, .014, [half, 0, 0])
  }
  if (handles) for (const s of sides) f.hoop(glaze, [s * .252, .66, 0], .137, .039)
}

export function leaf(f: Frame, from: Point, tip: Point, width: number, color = jade) {
  f.sheet(color, 2, 4, (u, v) => {
    const spread = Math.sin(v * Math.PI)
    const w = spread * (u - .5) * width
    const a = Math.atan2(tip[2] - from[2], tip[0] - from[0])
    return [
      from[0] + (tip[0] - from[0]) * v - w * Math.sin(a),
      from[1] + (tip[1] - from[1]) * v + width * spread * (u === .5 ? .68 : .49),
      from[2] + (tip[2] - from[2]) * v + w * Math.cos(a),
    ]
  })
}

export function bouquet(f: Frame, color: string) {
  for (let i = 0; i < 21; i++) {
    const a = i * 2.4, r = .195 + .027 * (i % 6)
    leaf(f, [0, 0, 0], [Math.sin(a) * r, .19 - i * .009, Math.cos(a) * r], .103, i % 2 ? moss : jade)
  }
  for (let i = 0; i < 10; i++) {
    const a = i * 2.4, r = i * .023
    const at: Point = [Math.cos(a) * r, .32 - i * .019 + .03 * Math.cos(a), Math.sin(a) * r]
    f.rod(moss, [0, 0, 0], at, .009, .004, 5)
    const petal = f.local(at, [0, half - a, 0]).local([0, 0, 0], [-1.4 + i * .116, 0, a])
    for (let j = 0; j < 5; j++) {
      const t = j * turn / 5
      petal.rock(i % 3 ? color : linen, [.033 * Math.cos(t), .033 * Math.sin(t), .011], [.055, .045, .041], [0, -.44, t])
    }
    petal.rock(i % 3 ? bud : cedar, [0, 0, .016], [.047, .047, .046])
  }
}
