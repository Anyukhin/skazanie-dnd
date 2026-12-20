import { leaf } from './details'
import {
  ash, bud, cedar, clay, flax, half, jade, linen, moss, oak, sides, teal, turn, walnut, wine, type Frame, type Point, type Recipe,
} from './workshop'

function stones(f: Frame, color: string, radius: number) {
  for (let i = 0; i < 13; i++) {
    const a = i * 2.4, r = radius * (.43 + i * .041), d = .19 - i * .008
    f.rock(i % 3 ? color : ash, [Math.cos(a) * r, .041, Math.sin(a) * r], [d, .087, d * .82], [0, a, 0])
  }
}

export const mossColumn: Recipe = (f, alt) => {
  const marble = alt ? '#8e9b91' : '#cbb89c', relief = alt ? '#616b68' : '#948071'
  f.box(relief, [0, .052, 0], [.67, .104, .67], [0, .08, 0])
  f.box(marble, [0, .134, 0], [.583, .062, .583], [0, .093, 0])
  f.drum(relief, [0, .203, 0], .283, .085, .263)
  f.hoop(marble, [0, .257, 0], .235, .04, [half, 0, 0])
  f.drum(relief, [0, .467, 0], .214, .42, .199)
  for (let i = 0; i < 14; i++) {
    const side = f.local([0, 0, 0], [0, turn * i / 14, 0])
    const top = .804 + .121 * Math.sin(i * .449 + +alt * 2) + .038 * Math.sin(i * 5)
    side.rod(marble, [0, .278, .21], [0, top, .19], .05, .044, 8)
    side.rock(i % 3 ? marble : relief, [0, top - .041, .123], [.149, .129, .165], [0, i, 0])
    if (i % 3) side.rock(moss, [0, top, .169], [.122, .089, .153])
  }
  f.rock(relief, [0, .692, 0], [.352, .277, .372])
  for (const s of sides) {
    const vine = f.local([0, 0, 0], [0, s < 0 ? 2.7 : -.44, 0])
    for (let i = 0; i < 9; i++) {
      const t = i % 2 ? -1 : 1, y = .816 - i * .066
      const x = .056 * Math.cos(i * .71)
      vine.rod(moss, [x, y, .238], [.056 * Math.cos((i + 1) * .71), y - .066, .238], .009)
      leaf(vine, [x, y, .238], [x + t * .077, y - .09, .279], .079, i % 2 ? jade : moss)
    }
  }
  for (let i = 0; i < 13; i++) {
    const p = f.local([0, 0, 0], [0, turn * i / 13, 0])
    p.rock(i % 2 ? moss : '#566831', [0, .272 + .031 * Math.cos(i * 2.4), .235], [.128, .093, .141])
  }
  stones(f, relief, .384)
}

function mushroom(f: Frame, cap: string) {
  f.drum(flax, [0, .33, 0], .152, .66, .072, [0, 0, 0], 9)
  f.drum(linen, [0, .54, 0], .163, .091, .085)
  f.drum(flax, [0, .629, 0], .115, .115, .467)
  const hat = f.local([0, .672, 0], [0, 0, -.026])
  hat.drum(cap, [0, .073, 0], .518, .149, .361)
  hat.drum(cap, [0, .202, 0], .361, .109, .197)
  hat.oval(cap, [0, .236, 0], [.46, .137, .46])
  for (let i = 0; i < 8; i++) {
    const a = i * turn / 8, r = .209 + .081 * (i % 3)
    hat.rock(linen, [r * Math.sin(a), .351 - r * .567, r * Math.cos(a)], [.108, .06, .084])
  }
}

export const forestRoots: Recipe = (f, alt) => {
  const bark = alt ? '#533935' : oak
  f.drum(walnut, [0, .19, 0], .247, .38, .185, [0, 0, 0], 11)
  f.drum(cedar, [0, .398, 0], .181, .032, .175)
  for (const r of [.045, .082, .132]) f.hoop(oak, [0, .415, 0], r, .006, [half, 0, 0])
  for (let i = 0; i < 11; i++) {
    const p = f.local([0, 0, 0], [0, i * turn / 11, 0])
    const z = .397 + (i % 3) * .039 + .041 * Math.cos(i * turn / 11) ** 2 * Math.sin(i * 7.9)
    const a: Point = [.025 * Math.sin(i), .389 + .056 * Math.sin(i * 3.7), .166]
    const b: Point = [.025, .188, .221], c: Point = [-.027, .08, z - .096]
    p.rod(bark, a, b, .032, .086)
    p.rod(walnut, [a[0], a[1] - .018, .191], [.026, .174, .303], .006, .013, 5)
    p.rock(bark, b, [.17, .157, .163])
    p.rod(bark, b, c, .086, .051)
    p.rod(bark, c, [.042, .012, z], .051, .012)
    p.rod(walnut, [.025, .201, .303], [-.027, .122, c[2]], .012, .006, 5)
    p.rod(walnut, c, [-.122, .012, z - .038], .033, .009)
    if (i % 2) {
      p.rock(moss, [.02, .189, .29], [.112, .114, .123])
      leaf(p, [0, .154, .298], [.072, .219, .423], .087, jade)
    }
  }
  for (let i = 0; i < 3; i++) {
    const patch = f.local([-.267 - i * .119, 0, .242 - .037 * i])
    patch.rock(moss, [0, .033, 0], [.189, .077, .151])
    mushroom(patch.local([0, .047, 0], [0, 0, i * .061], .284 - i * .058), alt ? clay : wine)
  }
}

export const reedBed: Recipe = (f, alt) => {
  stones(f, '#716858', .342)
  for (let i = 0; i < 13; i++) {
    const p = f.local([Math.cos(i * 2.4) * .013 * i, .004, Math.sin(i * 2.4) * .013 * i], [0, 3.7 * i, 0])
    const h = .46 + .026 * i
    p.rock('#66533b', [0, .031, 0], [.143, .063, .138])
    for (let j = 0; j < 5; j++) {
      const blade = p.local([0, 0, 0], [0, j * 2.4, 0])
      blade.sheet(j % 2 ? moss : alt ? '#b29349' : '#81a74e', 2, 6, (u, v) => [
        (u - .5) * .053 * (1 - v ** 3), h * (1 - j * .103) * (v + .36 * Math.sin(v * Math.PI)),
        (.062 + j * .039) * v * v + (u === .5 ? -.009 : 0),
      ])
    }
    if (i % 2) {
      const stalk = p.local([0, 0, 0], [.106, 0, .092])
      stalk.drum(bud, [0, h * .55, 0], .01, h * 1.1, .006)
      stalk.drum(alt ? oak : walnut, [0, h, 0], .029, .171, .021)
      stalk.oval(flax, [0, h + .084, 0], [.043, .033, .043])
      stalk.drum(flax, [0, h + .113, 0], .006, .058)
    }
  }
}

export const caveFungi: Recipe = (f, alt) => {
  stones(f, '#483c4a', .314)
  for (let i = 0; i < 7; i++) {
    const a = i * 2.4, r = i ? .178 + i * .013 : 0
    const patch = f.local([r * Math.sin(a), .004, r * Math.cos(a)], [0, a, 0])
    patch.rock(alt ? jade : moss, [0, .037, 0], [.177, .082, .138])
    mushroom(patch.local([0, .016, 0], [i === 0 ? -.103 : .236, 0, .067], i ? .317 - i * .03 : .512), alt ? teal : i % 2 ? clay : wine)
  }
}
