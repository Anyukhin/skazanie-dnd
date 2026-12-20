import { leaf } from '../scenery-kit/details'
import {
  amber, ash, bronze, bud, cedar, clay, flax, gilt, half, ink, iron, jade, linen, moss, oak, sides,
  steel, teal, turn, walnut, wine, type Recipe, type Point,
} from '../scenery-kit/workshop'

/** Рост человека — около 1,18 клетки. Сиденье на уровне колена, спинка
 * лишь чуть выше столешницы. Перед у всех предметов смотрит вдоль +Z. */
export const chair: Recipe = (f, alt) => {
  const wood = alt ? walnut : oak
  for (const s of sides) {
    for (const t of sides) {
      f.rod(wood, [.153 * s, .004, .146 * t], [.132 * s, .284, .123 * t], .017, .024, 6)
      f.drum(bronze, [.152 * s, .018, .145 * t], .02, .026)
    }
    f.box(wood, [.14 * s, .122, 0], [.024, .023, .291])
    f.box(wood, [0, .246, .123 * s], [.295, .05, .031])
    f.box(wood, [.136 * s, .461, -.146], [.036, .416, .038], [-.081, 0, 0])
    f.oval(bronze, [.136 * s, .676, -.163], [.044, .049, .045])
  }
  for (const i of [-1, 0, 1]) f.box(wood, [0, .292, .109 * i], [.355, .043, .106])
  for (const s of sides) f.box(wood, [.072 * s, .476, -.15], [.026, .265, .016], [-.081, 0, s * .13])
  f.box(wood, [0, .603, -.158], [.283, .085, .032], [-.081, 0, 0])
  f.box(cedar, [0, .64, -.158], [.306, .018, .047])
  f.box(bronze, [0, .599, -.14], [.045, .045, .009], [0, 0, Math.PI / 4])
  if (alt) {
    f.box(teal, [0, .329, .027], [.321, .036, .26])
    f.box(flax, [0, .323, .158], [.308, .006, .004])
  }
}

/** Каменный портал с узким тёмным зевом, решёткой и латунной полкой. */
export const hearth: Recipe = (f, alt) => {
  const stone = alt ? '#77635a' : '#797576', mortar = '#3e3436'
  f.box(mortar, [0, .58, -.16], [1.32, 1.16, .154])
  f.box(mortar, [0, .892, -.032], [1.315, .366, .193])
  for (const s of sides) {
    f.box(stone, [s * .56, .917, .115], [.208, .312, .17])
    f.box(ash, [s * .538, 1.018, .193], [.254, .09, .04])
  }
  f.box(ink, [0, .456, -.069], [.971, .82, .04])
  f.box(stone, [0, .043, .082], [1.55, .086, .636])
  for (const s of sides) {
    f.box(mortar, [.552 * s, .46, .04], [.242, .82, .38])
    for (let i = 0; i < 5; i++) {
      f.box(i % 2 ? stone : ash, [.552 * s, .17 + i * .145, .045], [.259, .138, .392])
    }
    f.box(stone, [.55 * s, .139, .04], [.311, .108, .433])
    f.box(stone, [.55 * s, .772, .04], [.314, .081, .435])
  }
  for (let i = -4; i <= 4; i++) {
    const a = i * .258
    f.box(i === 0 ? '#bb9568' : stone, [Math.sin(a) * .515, .482 + Math.cos(a) * .515, .043],
      [.127, i ? .246 : .292, i ? .408 : .434], [0, 0, -a])
  }
  f.box(walnut, [0, 1.121, .048], [1.504, .096, .533])
  f.box(bronze, [0, 1.084, .315], [1.456, .01, .006])
  for (const s of sides) {
    f.box(iron, [.304 * s, .154, .18], [.036, .14, .333])
    f.rod(iron, [.302 * s, .086, .345], [.302 * s, .336, .345], .022)
    f.oval(bronze, [.302 * s, .348, .345], [.065, .065, .065])
  }
  for (const y of [.156, .212]) f.box(iron, [0, y, .346], [.635, .027, .026])
  for (let i = 0; i < 6; i++) {
    const s = i % 2 ? 1 : -1
    f.rod(i % 3 ? oak : ink, [-.27, .131 + i * .024, .156 + s * .076], [.27, .131 + i * .024, .156 - s * .076], .043)
    f.oval(amber, [i * .079 - .2, .27, .141], [.093, .032, .092])
  }
  for (let i = -2; i <= 2; i++) {
    const x = .083 * i
    f.rod(amber, [x, .264, .132], [x + .038, .507 - .036 * Math.abs(i), .104], .048, .004)
  }
}

export const candles: Recipe = f => {
  f.drum(iron, [0, .022, 0], .119, .044, .083)
  f.drum(bronze, [0, .047, 0], .088, .017)
  f.drum(iron, [0, .289, 0], .019, .473)
  for (const y of [.098, .35, .423]) f.oval(bronze, [0, y, 0], [.063, .056, .063])
  for (const i of [-1, 0, 1]) {
    const x = .121 * i, y = i ? .472 : .536
    if (i) {
      f.rod(iron, [0, .36, 0], [x, .418, 0], .012)
      f.rod(iron, [x, .418, 0], [x, y, 0], .012)
    }
    f.drum(bronze, [x, y, 0], .034, .032, .056)
    f.drum(linen, [x, y + .071, 0], .023, .112)
    f.oval(amber, [x, y + .15, 0], [.024, .058, .026])
  }
}

export const cistern: Recipe = f => {
  // Кадка стоит на низком настиле, отчего нижний обруч виден над травой.
  for (const i of [-2, -1, 0, 1, 2]) f.box(i % 2 ? oak : cedar, [i * .163, .054, 0], [.158, .108, .776])
  for (let i = 0; i < 16; i++) {
    const stave = f.local([0, 0, 0], [0, i * turn / 16, 0])
    stave.box(i % 3 ? oak : cedar, [0, .431, .27], [.105, .653, .039])
    stave.oval(steel, [0, .654, .298], [.02, .02, .014])
  }
  for (const y of [.177, .233, .654, .72]) f.drum(iron, [0, y, 0], .297, .035, .297, [0, 0, 0], 16)
  f.drum('#346365', [0, .711, 0], .259, .007)
  for (const r of [.074, .114]) f.hoop('#749d92', [-.072, .716, -.068], r, .003, [half, 0, 0], 3.65)
  f.rod(bronze, [0, .289, .28], [0, .289, .385], .025)
  f.rod(bronze, [0, .325, .359], [0, .247, .359], .019)
  f.box(iron, [0, .334, .359], [.084, .016, .014])
  // Ручной насос и изогнутый носик подают воду в открытую кадку.
  f.drum(bronze, [0, .567, -.33], .031, .923)
  f.drum(iron, [0, .943, -.33], .054, .19)
  f.drum(bronze, [0, 1.045, -.33], .068, .025)
  f.rod(bronze, [0, .976, -.33], [0, .967, -.107], .023)
  f.rod(bronze, [0, .967, -.107], [0, .911, -.106], .023)
  f.rod(iron, [-.047, 1.002, -.33], [-.233, .918, -.33], .016)
  f.rod(walnut, [-.231, .919, -.33], [-.34, .869, -.33], .023)
}

export const garden: Recipe = (f, alt) => {
  f.box('#462f29', [0, .075, 0], [1.695, .15, .586])
  for (const s of sides) {
    f.box(oak, [0, .102, s * .326], [1.796, .2, .056])
    f.box(cedar, [0, .201, s * .326], [1.785, .023, .068])
    f.box(oak, [s * .862, .105, 0], [.056, .207, .608])
    for (const t of sides) f.box(walnut, [s * .847, .117, t * .343], [.069, .234, .069])
  }
  for (let i = 0; i < 12; i++) {
    const p = f.local([-.69 + (i % 6) * .274, .148, (i < 6 ? -.123 : .123) + .032 * Math.cos(i * 3)])
    for (let j = 0; j < 5; j++) {
      const t = j * 2.4 + i
      leaf(p, [0, 0, 0], [.14 * Math.sin(t), .095 + .038 * (j % 3), .13 * Math.cos(t)], .085, j % 2 ? moss : jade)
    }
    const tip: Point = [.04 * Math.sin(i), .202 + .097 * Math.cos(i * 1.7), .022]
    p.rod(moss, [0, 0, 0], tip, .009, .004, 5)
    const flower = p.local(tip, [-1.12, 0, i])
    for (let j = 0; j < 5; j++) {
      const a = turn * j / 5
      flower.rock(i % 4 ? alt ? wine : '#9a7bc1' : linen, [.033 * Math.cos(a), .033 * Math.sin(a), 0], [.052, .044, .034])
    }
    flower.rock(bud, [0, 0, .017], [.037, .04, .032])
  }
}

export const medallion: Recipe = (f, alt) => {
  const dye = alt ? '#1b5156' : '#702c31'
  f.drum(dye, [0, .02, 0], .5, .009, .5, [0, 0, 0], 48)
  for (const r of [.31, .346, .455, .482]) f.hoop(flax, [0, .025, 0], r, .005, [half, 0, 0])
  for (let i = 0; i < 24; i++) {
    const p = f.local([0, .027, 0], [0, turn * i / 24, 0])
    p.box(i % 2 ? flax : clay, [0, 0, .399], [.065, .002, .065], [0, Math.PI / 4, 0])
    p.box(ink, [0, .001, .399], [.038, .002, .038], [0, Math.PI / 4, 0])
  }
  for (let i = 0; i < 12; i++) {
    const p = f.local([0, .027, 0], [0, turn * i / 12, 0])
    p.sheet(i % 2 ? '#c29c61' : '#d8b580', 2, 2, (u, v) =>
      [(u - .5) * (v === .5 ? .083 : .002), 0, .048 + v * (i % 2 ? .16 : .234)])
  }
  f.drum(flax, [0, .028, 0], .051, .004)
  f.drum(dye, [0, .031, 0], .034, .003)
}

export const gardenPath: Recipe = f => {
  for (let i = 0; i < 8; i++) {
    const x = .076 * Math.sin(i * 3.64), z = i * .47 - 1.646
    f.drum(i % 3 ? '#938066' : '#ab9872', [x, .024, z], .236, .054, .218, [0, i * .55, 0], 7)
  }
}
