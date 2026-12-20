import { ash, blue, bronze, cedar, clay, flax, half, ink, iron, linen, oak, sides, steel, teal, turn, walnut, wine, type Point, type Recipe } from './workshop'

export const campKettle: Recipe = (f, alt) => {
  const metal = alt ? bronze : iron
  for (let i = 0; i < 3; i++) {
    const fork = f.local([0, 0, 0], [0, turn * i / 3, 0])
    fork.rod(oak, [0, .01, -.446], [0, 1.116, .053], .034, .024)
    fork.rod(iron, [0, .003, -.448], [0, .123, -.396], .035, .035)
    fork.rod(cedar, [0, 1.109, .049], [0, 1.132, .059], .024)
    f.hoop(flax, [0, .96 + i * .027, 0], .052, .017, [half, 0, .12])
  }
  for (let i = 0; i < 4; i++) f.hoop(steel, [0, .946 - .055 * i, 0], .033, .007, [0, half * (i % 2), 0])
  f.hoop(iron, [0, .535, 0], .224, .014, [0, 0, 0], Math.PI)
  f.oval(metal, [0, .362, 0], [.48, .368, .48])
  f.drum(metal, [0, .472, 0], .215, .116, .201)
  f.hoop(steel, [0, .523, 0], .203, .018, [half, 0, 0])
  f.drum(iron, [0, .541, 0], .198, .042, .097)
  f.oval(walnut, [0, .575, 0], [.069, .051, .069])
  for (const s of sides) f.rod(iron, [s * .215, .467, 0], [s * .224, .536, 0], .023)
  for (let i = 0; i < 10; i++) {
    const fire = f.local([0, 0, 0], [0, turn * i / 10 + .14, 0])
    fire.rock(i % 3 ? ash : iron, [0, .056, .321], [.195, .128, .138], [0, .18, .2])
    fire.rod(ink, [0, .079, .032], [.048, .042, .25], .039, .035)
    fire.rod(walnut, [.008, .112, .098], [.037, .074, .2], .011)
  }
}

export const bedroll: Recipe = (f, alt) => {
  const rug = alt ? wine : teal, cover = alt ? clay : blue
  f.box(oak, [0, .017, 0], [.679, .034, 1.388])
  f.box(rug, [0, .053, 0], [.594, .041, 1.274])
  const fold = (u: number, v: number, lift: number): Point => [
    (u - .5) * .685,
    .045 + (.096 + .018 * Math.sin(u * 30 + v * 3) + .012 * Math.cos(v * 18)) * Math.sin(Math.PI * u) ** .31 + lift,
    v * .973 - .321 + .021 * Math.cos(u * 10),
  ]
  f.sheet(cover, 28, 24, (u, v) => fold(u, v, 0))
  for (const end of [0, 1]) f.sheet(cover, 28, 1, (u, v) => {
    const [x, y, z] = fold(u, end, 0)
    return [x, v ? y : .036, z]
  })
  for (const [a, b] of [[0, .114], [.144, .158], [.85, .87], [.911, .947]]) {
    f.sheet(a === 0 ? rug : flax, 28, 2, (u, v) => fold(u, a + (b - a) * v, .004))
  }
  f.drum(rug, [0, .163, -.508], .126, .651, .126, [0, 0, half])
  for (const s of sides) {
    f.drum(walnut, [s * .211, .163, -.508], .132, .048, .132, [0, 0, half])
    f.box(bronze, [s * .211, .297, -.508], [.058, .009, .049])
    for (const r of [.054, .098]) f.hoop(flax, [s * .326, .163, -.508], r, .006, [0, half, 0])
    for (let i = 0; i < 18; i++) f.rod(linen, [.036 * (i - 8.5), .022, .68 * s], [.036 * (i - 8.5) + .007, .01, .718 * s], .007)
  }
}

export const brokenWheel: Recipe = (f, alt) => {
  const wheel = f.local([-.069, .337, -.048], [.53, alt ? -.12 : .12, 0])
  const cut = alt ? 1.29 : 1.97
  for (const [r, w, c] of [[.339, .041, oak], [.377, .012, iron], [.301, .012, cedar]] as const) {
    wheel.hoop(c, [0, 0, 0], r, w, [0, 0, cut], turn - 1.47)
  }
  wheel.drum(oak, [0, 0, 0], .098, .244, .088, [half, 0, 0])
  for (const s of sides) wheel.drum(iron, [0, 0, s * .123], .086, .039, .085, [half, 0, 0])
  wheel.drum(cedar, [0, 0, .142], .059, .027, .059, [half, 0, 0])
  for (let i = 0; i < 12; i++) {
    const spoke = wheel.local([0, 0, 0], [0, 0, cut + turn * i / 12])
    if (i >= 10) {
      const length = i === 10 ? .134 : .23
      spoke.rod(oak, [.071, 0, 0], [length, 0, 0], .026, .019, 6)
      for (const s of sides) spoke.rod(cedar, [length, .009 * s, 0], [length + .042 + .014 * s, .012 * s, .004], .012, .001, 4)
      continue
    }
    spoke.rod(oak, [.071, 0, 0], [.336, 0, 0], .026, .019, 6)
    spoke.oval(bronze, [.34, 0, .035], [.034, .034, .025])
  }
  // Обломок оси подпирает наклонённое колесо. Дуга обода осталась в траве.
  f.rod(walnut, [-.068, .336, -.048], [-.08, .045, .308], .072, .057, 9)
  f.rod(iron, [-.072, .214, .102], [-.074, .174, .149], .073)
  const rim = f.local([.19, .035, -.066], [half, 0, .92])
  rim.hoop(oak, [0, 0, 0], .339, .032, [0, 0, 0], .973)
  rim.hoop(iron, [0, 0, 0], .371, .009, [0, 0, 0], .973)
  f.rod(cedar, [.259, .019, -.101], [.347, .018, .142], .016, .021, 7)
  for (let i = 0; i < 6; i++) {
    f.rock(i % 2 ? ash : '#675953', [.036 + i * .084, .046, -.161 + .08 * Math.cos(i * 3)], [.14, .106, .134], [0, i, 0])
  }
  for (const x of [-.382, .353]) for (let i = 0; i < 7; i++) {
    f.rod(i % 2 ? '#7a7435' : '#c89953', [x, 0, .056], [x + .072 * Math.cos(i * 2.4), .145 - .012 * i, .06 + .087 * Math.sin(i * 2.4)], .011, .001, 4)
  }
}

export const charredBeams: Recipe = (f, alt) => {
  for (let i = 0; i < 27; i++) {
    const a = i * 2.4, r = .24 + .0027 * i
    f.rock(i % 3 ? '#494045' : ash, [r * 1.38 * Math.sin(a), .037, r * Math.cos(a)], [.13, .079, .091], [0, a, 0])
  }
  for (const i of [-1, 0, 1]) {
    const beam = f.local([.024 * i, .088, .174 * i], [0, .158 * i, 0])
    const length = i === 0 ? .929 : i === 1 ? .727 : .625
    beam.box('#241e25', [0, 0, 0], [length, .162, .146])
    for (const s of sides) {
      beam.box('#645854', [length * .5 * s, 0, 0], [.009, .116, .109])
      for (let n = 0; n < 6; n++) beam.rock(n % 2 ? ink : '#413434', [s * length * .5, .061 * Math.cos(n * 2), .045 * Math.sin(n * 2)], [.029 + .02 * (n % 3), .063, .056])
    }
    for (let j = 0; j < 5; j++) {
      for (let k = -2; k <= 2; k++) {
        const fragmented = Math.cos(k * 8 + j * 7 + i)
        beam.rock(fragmented > .7 ? '#726067' : k % 2 ? ink : '#312932', [length * k * .19, .081, (j - 2) * .032], [.207 + fragmented * .056, .027, .036], [0, .091 * fragmented, 0])
      }
      if (j % 2) beam.rod('#a75132', [-.248 + j * .066, .093, j * .024 - .056], [-.123 + j * .077, .093, j * .024 - .04], .007, .001, 4)
    }
  }
  const post = f.local([alt ? -.235 : .215, .15, -.087], [0, .12, alt ? -.19 : .24])
  for (let i = 0; i < 5; i++) {
    const h = .244 + .036 * Math.cos(i * 2.42) + .035 * Math.sin(i)
    post.box(i % 2 ? '#17171b' : '#342732', [.036 * (i - 2), h * .5, 0], [.036, h, .16])
    for (const s of sides) post.rod(i % 2 ? '#493638' : '#70584e', [.036 * (i - 2), h - .007, .041 * s], [.043 * (i - 2), h + .058 + .032 * s, .056 * s], .027, .001, 4)
  }
  for (const s of sides) for (let n = 0; n < 5; n++) {
    const x = .036 * (n - 2)
    post.rod(n % 2 ? '#6d6260' : ink, [x, .017, .08 * s], [x + .011, .218, .081 * s], .007, .001, 4)
  }
  post.box(iron, [0, .168, 0], [.192, .043, .169])
  post.oval(steel, [0, .168, .087], [.023, .023, .023])
}
