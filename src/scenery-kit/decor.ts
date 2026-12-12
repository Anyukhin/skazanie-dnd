import { amphora, leaf, rosette, tapestry } from './details'
import {
  amber, blue, bronze, cedar, clay, flax, gilt, half, ink, iron, jade, linen, moss, oak, sides, steel,
  teal, turn, walnut, wine, type Recipe,
} from './workshop'

export const lanternBracket: Recipe = (f, alt) => {
  const rim = alt ? bronze : iron
  f.box(iron, [0, .477, .021], [.106, .358, .042])
  f.box(bronze, [0, .477, .044], [.071, .311, .014])
  for (const y of [.358, .58]) f.oval(gilt, [0, y, .056], [.031, .031, .017])
  f.rod(iron, [0, .396, .031], [0, .614, .212], .015)
  f.rod(iron, [0, .601, .023], [0, .645, .394], .021)
  f.hoop(bronze, [0, .548, .094], .052, .009, [0, half, 0])
  f.oval(gilt, [0, .648, .392], [.061, .061, .061])
  const lamp = f.local([0, 0, .314])
  lamp.hoop(bronze, [0, .568, 0], .065, .012)
  lamp.drum(rim, [0, .449, 0], .158, .118, .031, [0, 0, 0], 8)
  lamp.drum(rim, [0, .109, 0], .046, .089, .129, [0, 0, 0], 8)
  lamp.oval(gilt, [0, .045, 0], [.05, .09, .05])
  lamp.drum(amber, [0, .27, 0], .099, .238, .121, [0, 0, 0], 8)
  for (let i = 0; i < 8; i++) {
    const pane = lamp.local([0, 0, 0], [0, i * turn / 8, 0])
    pane.rod(rim, [0, .149, .112], [0, .395, .132], .011)
    pane.rod(rim, [0, .206, .119], [.086, .315, .093], .006)
  }
  for (const [y, r] of [[.155, .112], [.206, .119], [.315, .126], [.389, .144]]) lamp.hoop(rim, [0, y, 0], r, .011, [half, 0, 0])
}

export const guildSign: Recipe = (f, alt) => {
  const dye = alt ? wine : teal
  f.box(oak, [0, .534, .042], [.137, .558, .084])
  f.box(iron, [0, .708, .462], [.056, .064, .808])
  f.rod(iron, [0, .416, .083], [0, .704, .276], .024)
  f.hoop(bronze, [0, .605, .154], .065, .009, [0, half, 0])
  f.oval(gilt, [0, .708, .856], [.083, .083, .083])
  for (const s of sides) {
    for (let i = 0; i < 4; i++) f.hoop(bronze, [0, .663 - i * .05, .552 + s * .158], .031, .008, [0, i % 2 ? half : 0, 0])
    const face = f.local([s * .047, .28, .552], [0, s * half, 0])
    face.drum(dye, [0, 0, 0], .231, .012, .231, [half, 0, 0])
    face.hoop(gilt, [0, 0, .009], .21, .009)
    if (alt) {
      // Два хлебных колоса.
      for (const t of sides) {
        const stalk = face.local([.053 * t, 0, .016], [0, 0, -.363 * t])
        stalk.box(flax, [0, -.032, 0], [.012, .238, .014])
        for (let i = 0; i < 5; i++) {
          const k = i % 2 ? 1 : -1
          stalk.oval(linen, [k * .023, -.021 + i * .039, .01], [.034, .071, .024], [0, 0, -k * .647])
        }
      }
    } else {
      rosette(face.local([0, 0, .017], [0, 0, .143], .173), linen)
    }
  }
  f.drum(walnut, [0, .28, .552], .274, .093, .274, [0, 0, half], 12)
  f.hoop(bronze, [0, .28, .552], .26, .02, [0, half, 0])
}

export const herbRail: Recipe = (f, alt) => {
  f.box(oak, [0, .543, .031], [.878, .102, .062])
  for (const s of sides) f.rod(iron, [s * .364, .537, .054], [s * .364, .537, .147], .027)
  f.rod(cedar, [-.446, .54, .126], [.446, .54, .126], .028)
  for (let i = 0; i < 4; i++) {
    const p = f.local([.211 * (i - 1.5), 0, .13])
    p.hoop(iron, [0, .518, 0], .048, .008, [0, half, 0])
    p.rod(flax, [0, .479, 0], [0, .367, 0], .009)
    for (let j = 0; j < 11; j++) {
      const stem = p.local([0, .382, 0], [0, j * 2.4, 0])
      const y = -.182 - .013 * j - .058 * (i % 2)
      stem.rod(moss, [0, .047, -.013], [0, y, .08], .007, .004, 5)
      leaf(stem, [0, -.102, .019], [0, y + .048, .095], .06, j % 3 ? jade : moss)
      stem.rock(i % 2 ? alt ? wine : '#9d71ad' : alt ? clay : flax, [0, y, .078], [.044, .079, .041], [-.3, 0, 0])
    }
    p.hoop(flax, [0, .38, 0], .026, .012, [half, 0, 0])
  }
}

export const wovenHanging: Recipe = (f, alt) => {
  const dye = alt ? teal : wine
  for (const s of sides) {
    f.box(iron, [s * .382, 1.159, .044], [.043, .088, .088])
    f.oval(gilt, [s * .43, 1.185, .091], [.091, .1, .098])
  }
  f.rod(bronze, [-.437, 1.185, .091], [.437, 1.185, .091], .023)
  tapestry(f.local([0, 1.161, .093]), .7, 1.126, dye, flax)
  rosette(f.local([0, .614, .127], [0, 0, alt ? .385 : 0], .137), linen)
  for (const s of sides) {
    f.rod(gilt, [.321 * s, .106, .103], [.321 * s, .049, .103], .009)
    f.drum(flax, [.321 * s, .029, .103], .023, .058, .009)
  }
}

export const writingSet: Recipe = (f, alt) => {
  const dye = alt ? wine : teal
  f.box(walnut, [-.094, .014, 0], [.413, .028, .289], [0, -.083, 0])
  for (const s of sides) {
    const page = f.local([-.094 + .098 * s, .039, 0], [0, -.083, .072 * s])
    page.box(flax, [0, 0, 0], [.192, .022, .258])
    page.box(linen, [0, .013, 0], [.192, .006, .258])
    page.box(dye, [-.064, .017, -.087], [.031, .002, .033])
    for (let i = 0; i < 9; i++) {
      const n = .104 + .039 * Math.sin(i * 3.9)
      page.box(ink, [i < 2 ? .016 : -.073 + n / 2, .017, -.097 + i * .024], [i < 2 ? .094 : n, .002, .005])
    }
  }
  f.box(dye, [-.095, .059, .113], [.023, .003, .13], [0, .106, 0])
  f.drum(bronze, [.207, .016, -.048], .078, .032)
  f.oval(blue, [.207, .055, -.048], [.14, .108, .14])
  f.drum(gilt, [.207, .103, -.048], .046, .013)
  f.drum(ink, [.207, .111, -.048], .032, .007)
  const quill = f.local([.208, .093, -.048], [-.205, 0, -.297])
  quill.rod(cedar, [0, 0, 0], [0, .253, 0], .005, .002)
  for (const s of sides) for (let i = 0; i < 9; i++) {
    const y = .067 + .0171 * i
    quill.rod(alt ? flax : linen, [0, y, 0], [s * (.008 + .029 * Math.sin(i * .417)), y + .044, -.007], .011, .001, 5)
  }
}

export const breadBoard: Recipe = (f, alt) => {
  f.box(oak, [-.038, .017, 0], [.458, .034, .326])
  f.box(cedar, [.223, .016, 0], [.153, .031, .082])
  f.hoop(walnut, [.258, .032, 0], .015, .005, [half, 0, 0])
  f.oval(alt ? '#a95b2a' : '#db863d', [-.098, .106, -.013], [.318, .181, .205])
  for (let i = -1; i <= 1; i++) {
    f.oval(flax, [-.095 + .061 * i, .191 - .009 * Math.abs(i), -.014], [.018, .013, .089], [0, -.398, .348 * -i])
  }
  for (let i = 0; i < 3; i++) {
    const cut = f.local([.076 + .032 * i, .093, .018 * i], [0, -.188, -.154])
    cut.oval(cedar, [0, 0, 0], [.036, .122, .16])
    cut.oval(linen, [.013, 0, 0], [.014, .099, .135])
  }
}

export const spiceJars: Recipe = (f, alt) => {
  f.box(walnut, [0, .014, 0], [.502, .028, .294])
  for (const s of sides) {
    f.box(cedar, [s * .242, .043, 0], [.019, .064, .312])
    f.box(oak, [0, .039, .146 * s], [.485, .044, .017])
  }
  const dyes = alt ? [wine, blue, jade] : [teal, clay, blue]
  for (let i = 0; i < 3; i++) {
    const p = f.local([.151 * (i - 1), .029, i === 1 ? -.027 : .034], [0, 0, 0], i === 1 ? .205 : .173)
    amphora(p, dyes[i], gilt, false)
    p.drum(cedar, [0, .991, 0], .165, .132, .2)
    p.drum(flax, [0, 1.052, 0], .147, .024)
  }
}

export const starGlobe: Recipe = (f, alt) => {
  f.drum(walnut, [0, .031, 0], .158, .062, .128)
  f.hoop(gilt, [0, .038, 0], .141, .009, [half, 0, 0])
  f.drum(bronze, [0, .096, 0], .095, .081, .046)
  f.oval(gilt, [0, .14, 0], [.116, .092, .116])
  const globe = f.local([0, .352, 0])
  globe.hoop(bronze, [0, 0, 0], .205, .014)
  globe.hoop(gilt, [0, 0, 0], .211, .011, [half, 0, 0])
  const axle = globe.local([0, 0, 0], [0, 0, alt ? -.619 : .461])
  axle.rod(steel, [0, -.214, 0], [0, .214, 0], .009)
  for (const s of sides) axle.oval(gilt, [0, .211 * s, 0], [.036, .036, .036])
  for (const angle of [0, .93, 1.87]) axle.hoop(gilt, [0, 0, 0], .162, .007, [0, angle, 0])
  axle.hoop(bronze, [0, 0, 0], .167, .008, [half, 0, 0])
  axle.oval(alt ? teal : blue, [0, 0, 0], [.221, .221, .221])
  for (let i = 0; i < 32; i++) {
    const p = axle.local([0, 0, 0], [0, i * 2.4, 0]).local([0, 0, 0], [i * .079 - 1.24, 0, 0])
    p.rock(linen, [0, 0, .103], [.012, .015, .011])
  }
}
