import { amphora, leaf, plankTop, rosette } from './details'
import {
  blue, bronze, bud, cedar, clay, flax, gilt, half, iron, linen, moss, oak, sides, steel, teal,
  turn, walnut, wine, type Frame, type Point, type Recipe,
} from './workshop'

function legs(f: Frame, x: number, z: number, height: number) {
  for (const s of sides) {
    for (const t of sides) {
      f.box(walnut, [s * x, height / 2, t * z], [.077, height, .077])
      f.box(iron, [s * x, .054, t * z], [.083, .064, .083])
    }
    f.box(oak, [x * s, .164, 0], [.072, .077, z * 2])
  }
}

export const fruitStall: Recipe = (f, alt) => {
  const dye = alt ? wine : teal, colors = alt ? [bud, '#d43530', '#934066'] : ['#c72f27', '#ff9125', bud]
  legs(f, .683, .264, .475)
  plankTop(f, 1.53, .697, .53, cedar)
  for (const s of sides) {
    f.box(walnut, [0, .4, s * .29], [1.476, .166, .053])
    f.box(dye, [0, .367, s * .337], [.469, .301, .024])
    f.box(flax, [0, .251, s * .351], [.469, .018, .008])
    rosette(f.local([0, .387, s * .359], [0, s < 0 ? Math.PI : 0, 0], .093))
    const side = f.local([s * .724, 0, 0])
    side.box(oak, [0, 1.192, -.292], [.071, 1.49, .071])
    side.box(oak, [0, 1.045, .296], [.065, 1.188, .065])
    side.rod(walnut, [0, 1.368, .29], [0, 1.745, -.296], .029)
    side.rod(cedar, [0, 1.595, .443], [0, 1.85, -.432], .031)
    side.rod(walnut, [0, 1.425, .284], [0, 1.588, .445], .024)
    side.oval(gilt, [0, 1.923, -.292], [.09, .101, .09])
    side.drum(bronze, [0, 1.504, .296], .053, .052)
  }
  f.rod(walnut, [-.78, 1.601, .445], [.78, 1.601, .445], .036)
  f.rod(walnut, [-.78, 1.855, -.435], [.78, 1.855, -.435], .036)
  for (let i = 0; i < 9; i++) {
    const x = (i - 4.5) * .194, color = i % 2 ? linen : dye
    f.sheet(color, 4, 7, (u, v) => [x + u * .194, 1.95 - .301 * v - .054 * Math.sin(v * Math.PI) + .023 * Math.sin(u * Math.PI), v * 1.023 - .502])
    f.sheet(color, 6, 2, (u, v) => [x + u * .194, 1.649 + .023 * Math.sin(u * Math.PI) - v * (.142 + .063 * Math.sin(u * Math.PI)), .521 + v * .02])
  }
  for (let k = 0; k < 3; k++) {
    const bin = f.local([.437 * (k - 1), .53, 0])
    bin.box(walnut, [0, .027, 0], [.401, .054, .56])
    for (const s of sides) {
      bin.box(oak, [s * .196, .074, 0], [.025, .146, .588])
      bin.box(cedar, [0, .069, s * .28], [.409, .137, .028])
      for (const t of sides) bin.oval(iron, [t * .184, .084, s * .294], [.018, .018, .018])
    }
    for (let i = 0; i < 17; i++) {
      const top = i >= 12, j = top ? i - 12 : i
      const x = (j % 3 - 1) * .116 + .008 * Math.cos(i * 3)
      const z = (Math.floor(j / 3) - (top ? .5 : 1.5)) * .122
      const y = top ? .207 : .116
      bin.oval(colors[k], [x, y, z], [.119, .108, .122])
      if (top) leaf(bin, [x, y + .048, z], [x + .057, y + .073, z + .032], .033, moss)
    }
  }
}

export const potteryStand: Recipe = (f, alt) => {
  const colors = alt ? [teal, clay, '#da953c', blue] : [clay, blue, teal, '#dfa678']
  legs(f, .46, .259, .21)
  plankTop(f, 1.081, .668, .261)
  f.box(walnut, [0, .36, -.16], [1.04, .201, .281])
  plankTop(f.local([0, 0, -.16]), 1.082, .32, .51, cedar)
  for (const i of [-1, 0, 1]) {
    const j = i + 1
    amphora(f.local([i * .351, .511, -.117], [0, half, 0], i === 0 ? .482 : .415), colors[j], linen)
    amphora(f.local([i * .334, .262, .183], [0, i * .43, 0], i === 1 ? .323 : .286), colors[j + 1], flax)
  }
}

export const forgeStock: Recipe = (f, alt) => {
  const ore = alt ? bronze : steel
  for (const s of sides) {
    f.box(walnut, [s * .301, .048, 0], [.127, .096, .681])
    f.box(oak, [s * .301, .193, -.311], [.103, .378, .071])
  }
  for (let i = 0; i < 4; i++) {
    f.box(i % 2 ? cedar : oak, [0, .123, (i - 1.5) * .156], [.881, .056, .151])
  }
  for (let j = 0; j < 3; j++) for (let i = 0; i < 4 - j; i++) {
    const bar = f.local([-.197 + Math.sin(j * 9) * .024, .158 + j * .08, .133 * (i - 1.5 + .5 * j)])
    bar.box(iron, [0, .014, 0], [.395, .028, .129])
    bar.box(ore, [0, .05, 0], [.365, .059, .102])
    bar.box(iron, [-.105, .081, 0], [.043, .004, .043], [0, .785, 0])
  }
  for (let i = 0; i < 4; i++) {
    const ring = f.local([.23, .171 + i * .041, .058])
    ring.hoop(i % 2 ? iron : ore, [0, 0, 0], .138, .024, [half, 0, 0])
  }
  for (const x of [-.261, .258]) {
    const y = .275 + (x + .38) * .306
    f.hoop(bronze, [x, y - .035, -.268], .081, .012, [0, half, 0])
  }
  for (let i = 0; i < 6; i++) {
    f.rod(i % 3 ? iron : ore, [-.38, .187 + i % 3 * .052, -.297 + Math.floor(i / 3) * .053],
      [.402, .427 + i % 3 * .052, -.289 + Math.floor(i / 3) * .053], .026, .026, 6)
  }
}

export const ropeBales: Recipe = (f, alt) => {
  function bale(p: Frame, fabric: string) {
    // Сечение ткани сжимается под двумя ремнями. Поперечные ленты
    // оборачивают этот же профиль и не выступают за скруглённые углы.
    const soft = (v: number) => Math.sign(v) * Math.abs(v) ** .47
    function wrap(x: number, v: number, lift: number): Point {
      const t = v * turn
      const end = Math.max(0, Math.abs(x) - .347) / .123
      const cord = Math.max(0, 1 - Math.abs(Math.abs(x) - .235) / .064)
      const radius = (1 - .083 * cord) * Math.sqrt(Math.max(0, 1 - end ** 3))
      return [x, .158 + (.158 * radius + lift) * soft(Math.sin(t)), (.176 * radius + lift) * soft(Math.cos(t))]
    }
    p.sheet(fabric, 24, 16, (u, v) => wrap(.94 * (u - .5), v, 0))
    for (const s of sides) {
      p.sheet(flax, 2, 16, (u, v) => wrap(s * .235 + (u - .5) * .039, v, .01))
      p.sheet(walnut, 24, 2, (u, v) => wrap(.94 * (u - .5), (s < 0 ? .5 : 0) + .008 * (v - .5), .005))
      for (const t of sides) p.box(bronze, [s * .235, .158, t * .175], [.042, .057, .014])
    }
  }
  for (const s of sides) bale(f.local([0, 0, s * .187]), s < 0 ? '#b47043' : alt ? wine : teal)
  bale(f.local([0, .316, -.104], [0, .08, 0]), alt ? blue : '#b47043')
  for (let i = 0; i < 4; i++) f.hoop(flax, [.07, .333 + i * .032, .241], .12 - i * .005, .017, [half, 0, 0])
}
