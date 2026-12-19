import { bronze, crimson, ebony, gilt, half, linen, oak, sea, sides, walnut, type Frame, type Place } from './palace-atelier'
import type { Art } from './tavern-decor-paint'

const pi = Math.PI
const pine = '#87513c', iron = '#2c2530'

function wall(f: Frame, art: Art, width: number) {
  const { box } = f
  const bays = 4, size = width / bays
  box(0, 1.99, -.102, width + .16, 4.1, .2, walnut)
  for (let i = 0; i < bays; i++) {
    const x = (i - 1.5) * size
    art.plaster(f, x, 1.97, 0, size, 2.45)
    art.paneling(f, x, .45, .012, size, .84)
    box(x, .456, .028, .077, .89, .055, walnut)
    for (const s of sides) box(x + s * (size * .5 - .415), 2.815, .065, .132, 1.07, .13, oak, -s * .832)
  }
  for (let i = -2; i <= 2; i++) {
    const x = i * size
    box(x, 1.78, .061, .197, 3.56, .215, walnut)
    box(x, 1.88, .169, .131, 2.6, .028, oak)
    for (const y of [.12, .73, 2.54, 2.77]) box(x, y, .064, .245, .089, .25, iron)
  }
  for (const y of [.095, .833, 3.126]) {
    box(0, y, .047, width, .138, .13, walnut)
    box(0, y + .044, .121, width, .022, .024, bronze)
  }
  art.fade(f, 0, .003, .13, width * 2, 1.93, -half)
}

function windowArch(f: Frame, art: Art) {
  const { box } = f
  art.glass(f, 0, 1.756, .092, 1.04, 1.925)
  for (const s of sides) {
    box(s * .565, 1.535, .113, .1, 1.45, .09, walnut)
    box(s * .524, 1.535, .155, .023, 1.45, .048, gilt)
    box(s * .345, 1.535, .128, .02, 1.45, .035, iron)
  }
  for (let i = -7; i <= 7; i++) {
    const a = i * pi / 15
    box(.559 * Math.sin(a), 2.245 + .52 * Math.cos(a), .11, .129, .105, .135, i ? walnut : bronze, -a)
  }
  for (const y of [1.223, 2.243]) box(0, y, .137, 1.09, .033, .045, iron)
  box(0, .848, .105, 1.36, .116, .2, oak)
  art.halo(f, 0, 1.65, .21, 2.3, 2.45)
  for (const s of sides) {
    f.box(.693 * s, 1.52, .083, .17, 1.451, .094, sea)
    f.box(.773 * s, 1.52, .137, .031, 1.451, .033, walnut)
    for (const y of [.998, 1.971]) f.box(s * .676, y, .156, .228, .041, .023, bronze)
  }
}

// Штурвал, латунная ступица и рукоятки составлены из тех же деталей, что и мебель.
export function helm(f: Frame, x: number, y: number, z: number, d: number) {
  f.hoop(x, y, z, d, bronze)
  f.hoop(x, y, z, .89 * d, oak)
  f.hoop(x, y, z, .79 * d, gilt)
  f.disc(x, y, z, .265 * d, .107, oak, 0, half)
  f.disc(x, y, z + .057, .155 * d, .024, gilt, 0, half)
  for (let i = 0; i < 8; i++) {
    const a = i * pi / 4, dx = Math.sin(a) * d, dy = Math.cos(a) * d
    f.box(x + .346 * dx, y + .346 * dy, z, .044 * d, .592 * d, .043, pine, -a)
    f.ball(x + .606 * dx, y + .606 * dy, z, .069 * d, .17 * d, .074 * d, oak, -a)
    f.ball(x + .45 * dx, y + .45 * dy, z + .017, .062 * d, .062 * d, .045, gilt)
  }
}

function door(f: Frame, art: Art) {
  const { box, disc, hoop } = f
  box(0, 1, .083, 1.72, 2.04, .104, ebony)
  for (let i = -4; i <= 4; i++) box(i * .164, .945, .147, .158, 1.89, .033, i % 2 ? pine : oak)
  for (const s of sides) {
    box(.827 * s, .96, .14, .153, 1.92, .133, walnut)
    for (const y of [.28, 1.57]) {
      box(s * .505, y, .173, .545, .069, .046, iron)
      for (let i = 0; i < 3; i++) disc(s * (.309 + i * .165), y, .2, .032, .016, bronze, 0, half)
    }
  }
  box(0, 1.986, .14, 1.95, .19, .145, walnut)
  disc(.531, .842, .188, .178, .04, iron, 0, half)
  hoop(.531, .783, .235, .153, gilt)
  disc(.531, .842, .214, .059, .081, gilt, 0, half)
  helm(f, 0, 1.235, .187, .459)
  art.fade(f, 0, .003, .22, 2.12, .59, -half)
}

function garland(f: Frame, art: Art, span: number) {
  const n = Math.round(span * 2.13)
  const w = span / n
  const height = (x: number) => 2.763 + .517 * (2 * x / span) ** 2
  for (let i = 0; i < n; i++) {
    const x = (i + .5) * w - span / 2
    const dy = height(x + w / 2) - height(x - w / 2)
    f.box(x, height(x), 0, Math.hypot(w, dy) + .008, .016, .016, '#ab7b4a', Math.atan2(dy, w))
    art.flags[i % 2](f, x, height(x) - .202 - Math.cos(i * 5) * .03, -.01, w * .667, .45 + .072 * Math.cos(i * 5))
  }
}

function chandelier(f: Frame, art: Art) {
  const { disc, ball, hoop, box } = f
  disc(0, 3.06, 0, .028, .84, iron)
  for (const y of [2.36, 2.46]) hoop(0, y, 0, 1.14, iron, 0, half)
  for (const side of sides) {
    box(.26 * side, 2.756, 0, .021, .786, .021, bronze, side * .725)
    box(0, 2.756, .26 * side, .021, .786, .021, bronze, 0, -side * .725)
  }
  for (let i = 0; i < 8; i++) {
    const x = .54 * Math.sin(i * pi / 4), z = .54 * Math.cos(i * pi / 4)
    disc(x, 2.414, z, .05, .134, bronze)
    disc(x, 2.485, z, .127, .024, gilt)
    disc(x, 2.547, z, .064, .131, linen)
    ball(x, 2.652, z, .046, .091, .046, '#ffefab', .12, 0, true)
    art.halo(f, x, 2.651, z + .036, .58, .54)
  }
}

function shipBell(f: Frame, art: Art) {
  const { box, disc, bell, ball } = f
  box(0, 2.04, .092, .072, .67, .096, walnut)
  box(0, 2.302, .182, .081, .081, .394, bronze)
  disc(0, 2.16, .305, .028, .273, iron)
  bell(0, 1.953, .305, .233, .236, gilt, pi)
  disc(0, 1.846, .305, .254, .039, bronze)
  ball(0, 1.803, .305, .056, .106, .056, iron)
  art.fade(f, 0, 1.93, .013, .584, .846)
}

function catchOfDay(f: Frame, art: Art) {
  const { box, ball } = f
  // Ячеи сети провисают между гвоздями, внизу — связки вяленой рыбы.
  const height = (x: number) => 2.227 + .285 * x * x
  for (let i = -6; i <= 6; i++) {
    const x = i * .158
    for (const s of sides) {
      const tilt = s * .36 + x * .26
      box(x, height(x) - .454, .079, .013, 1.03, .014, '#976e44', tilt)
      if (i % 3 === 0) ball(x + s * .048, height(x), .099, .088, .107, .064, s < 0 ? crimson : linen)
    }
    box(x, height(x), .095, .188, .032, .029, bronze, x * .541)
  }
  for (let i = -3; i <= 3; i++) {
    const x = i * .211, y = 1.524 + Math.sin(i * 3.95) * .156
    box(x, (y + height(x)) * .5, .119, .009, height(x) - y, .012, walnut)
    const color = [sea, '#729488', '#9d6242'][Math.abs(i) % 3]
    ball(x, y, .135, .139, .477, .096, color, .094)
    for (const s of sides) ball(x + s * .041, y + .222, .135, .087, .154, .045, color, -s * .56)
    ball(x + .024, y - .172, .166, .027, .027, .022, ebony)
    box(x, y + .128, .18, .111, .024, .012, gilt, .095)
  }
  art.fade(f, 0, 1.647, .013, 2.63, 1.725)
}

function shipTrophy(f: Frame, art: Art) {
  art.fade(f, 0, 1.75, .012, 2.67, 2.311)
  for (const s of sides) {
    f.box(0, 1.76, .066, .053, 2.154, .046, bronze, s * .887)
    f.ball(-s * .724, 2.35, .074, .187, .559, .071, oak, s * .887)
    f.box(-s * .62, 2.265, .11, .129, .038, .016, gilt, s * .887)
  }
  f.disc(0, 1.76, .087, 1.23, .052, sea, 0, half)
  f.hoop(0, 1.76, .123, 1.246, gilt)
  helm(f, 0, 1.76, .141, .977)
}

function cargo(f: Frame, art: Art, ropes: boolean) {
  const { box, disc } = f
  art.fade(f, 0, .003, 0, 2.091, 1.51, -half)
  box(-.267, .309, 0, .597, .618, .555, oak)
  art.paneling(f, -.267, .311, .28, .587, .604)
  for (const s of sides) {
    box(-.267 + s * .262, .312, 0, .051, .629, .629, walnut)
    box(-.267, .313 + s * .274, 0, .63, .074, .632, walnut)
    box(-.267, .314, .315, .059, .66, .032, bronze, s * .793)
  }
  const x = .314
  disc(x, .376, 0, .548, .749, oak)
  disc(x, .756, 0, .502, .018, pine)
  for (const y of [.054, .273, .52, .702]) disc(x, y, 0, .568, .048, iron)
  if (ropes) {
    for (let i = 0; i < 6; i++) f.hoop(-.257, .641 + i * .031, 0, .465 - i * .019, '#bf935a', 0, half)
  } else {
    f.bell(-.267, .796, 0, .413, .312, sea)
    disc(-.267, .949, 0, .424, .046, bronze)
    for (let i = -3; i <= 3; i++) {
      const h = 1.169 - i * i * .013
      f.ball(-.267 + i * .049, h, Math.sin(i * 2) * .106, .103, .541, .087, i % 2 ? '#496340' : '#739548', -i * .23)
      f.ball(-.267 + i * .092, h + .149, Math.sin(i * 2) * .106, .103, .109, .096, i % 3 ? crimson : linen)
    }
  }
}

export function hall(place: Place, art: Art) {
  const floor = place(12, 9)
  floor.box(0, -.052, 0, 14.25, .102, 12.25, walnut)
  for (const s of sides) for (const t of sides) art.deck(floor, s * 3.5, 0, t * 3, 7, 6, -half)
  for (const z of [3.76, .37, -3.02]) art.carpet(floor, 0, .002, z, 1.725, 3.39, -half)
  floor.box(0, 3.864, 0, 14, .27, 12, oak)
  for (let x = -6; x <= 6; x += 2) floor.box(x, 3.619, 0, .14, .291, 12, walnut)
  for (let z = -6; z <= 6; z += 3) {
    floor.box(0, 3.343, z, 14, .28, .233, walnut)
    for (const s of sides) {
      floor.box(s * 5.94, 2.901, z, 2.09, .163, .172, walnut, -s * .47)
      floor.box(s * 5.95, 2.812, z, 2.08, .036, .125, pine, -s * .47)
    }
  }
  wall(place(12, 3), art, 14)
  wall(place(12, 15, pi), art, 14)
  for (const s of sides) {
    const x = 12 + s * 7
    wall(place(x, 9, -s * half), art, 12)
    for (const z of [4.5, 10.5, 13.5]) windowArch(place(x, z, -s * half), art)
    const side = place(x, 7.5, -s * half)
    if (s < 0) catchOfDay(side, art)
    else shipTrophy(side, art)
    windowArch(place(12 + s * 1.75, 15, pi), art)
    const back = place(12 + s * 5.25, 15, pi)
    if (s > 0) catchOfDay(back, art)
    else shipTrophy(back, art)
    cargo(place(12 + s * 6.199, 14.467, pi), art, s < 0)
    cargo(place(12 + s * 6.199, 3.53), art, s > 0)
  }
  windowArch(place(6.75, 3), art)
  shipBell(place(12.294, 3), art)
  door(place(12, 15, pi), art)
  garland(place(8.5, 5.047, .135), art, 6.87)
  garland(place(15.5, 5.047, -.135), art, 6.87)
  garland(place(12, 13.507), art, 13.95)
  for (const x of [8.4, 15.6]) chandelier(place(x, 9), art)
  for (const s of sides) for (const z of [6, 9, 12]) {
    const f = place(12 + s * 7, z, -s * half)
    f.box(0, 1.87, .202, .073, .082, .314, iron)
    f.disc(0, 1.673, .287, .096, .315, bronze)
    f.ball(0, 1.677, .287, .164, .26, .164, '#ffe29b', 0, 0, true)
    f.bell(0, 1.833, .287, .223, .113, iron, pi)
    f.disc(0, 1.514, .287, .198, .039, iron)
    art.halo(f, 0, 1.667, .384, 1.47, 1.69)
  }
}
