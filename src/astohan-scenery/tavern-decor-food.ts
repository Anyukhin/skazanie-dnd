import { bronze, crimson, ebony, gilt, half, linen, oak, sea, sides, walnut, type Frame } from './palace-atelier'
import type { Art } from './tavern-decor-paint'

const honey = '#d99547', iron = '#392e33'
const wine = ['#486441', '#aa532f', '#4d3441', '#1d5053', '#686132']

function bottle(f: Frame, x: number, y: number, z: number, variant: number) {
  const color = wine[variant % wine.length]
  const h = .12 + ((variant * 29) % 7) * .014
  f.disc(x, y + h * .5, z, .094, h, color)
  f.bell(x, y + h + .023, z, .094, .049, color, Math.PI)
  f.disc(x, y + h + .072, z, .043, .081, color)
  f.disc(x, y + h + .111, z, .053, .02, variant % 2 ? bronze : crimson)
  if (variant % 3) f.disc(x, y + h * .535, z, .095, .059, variant % 2 ? '#dfb976' : '#cda669')
}

function candle(f: Frame, art: Art, x: number, y: number, z: number, h: number) {
  f.bell(x, y + .021, z, .128, .042, bronze, Math.PI)
  f.disc(x, y + .048, z, .026, .071, gilt)
  f.bell(x, y + .088, z, .087, .035, gilt)
  f.disc(x, y + .09 + h * .5, z, .053, h, linen)
  f.ball(x, y + .131 + h, z, .031, .066, .031, '#fff0bd', .12, 0, true)
  art.halo(f, x, y + .14 + h, z + .016, .518, .5)
  art.halo(f, x, y + .09, z, .568, .588, -half)
  art.fade(f, x, y + .003, z, .294, .294, -half)
}

function plate(f: Frame, art: Art, x: number, y: number, z: number, variant: number) {
  const { disc, ball, box } = f
  art.fade(f, x, y + .002, z, .634, .606, -half)
  f.bell(x, y + .023, z, .345, .046, variant === 1 ? sea : bronze)
  disc(x, y + .048, z, .311, .007, linen)
  if (variant === 1) {
    for (let i = 0; i < 7; i++) {
      const dx = i < 6 ? .094 * Math.sin(i * 1.047) : 0
      const dz = i < 6 ? .094 * Math.cos(i * 1.047) : 0
      ball(x + dx, y + .102, z + dz, .099, .107, .099, i % 2 ? '#a82f23' : '#8e9c3c')
      box(x + dx, y + .157, z + dz, .009, .041, .009, walnut, .36)
    }
  } else if (variant === 2) {
    ball(x, y + .087, z, .207, .093, .119, '#739390')
    for (const s of sides) ball(x + .113, y + .088, z + s * .029, .085, .036, .068, sea)
    ball(x - .058, y + .127, z, .019, .01, .019, ebony)
    for (const s of sides) disc(x + .047, y + .069, z + s * .094, .067, .019, '#eec146')
  } else {
    ball(x, y + .111, z, .279, .134, .189, honey)
    for (let i = -1; i <= 1; i++) ball(x + .061 * i, y + .167 - Math.abs(i * .006), z, .024, .023, .109, '#f4c172', -.26)
  }
}

export function buffet(f: Frame, art: Art) {
  const { box, ball, disc } = f
  box(0, .314, 0, 4.65, .626, .65, walnut)
  box(0, .661, 0, 4.85, .095, .8, oak)
  box(0, .642, 0, 4.862, .023, .812, bronze)
  for (const s of sides) art.board(f, 1.211 * s, .71, 0, 2.422, .799, -half)
  art.fade(f, 0, .003, 0, 9.2, 2.38, -half)
  art.fade(f, 0, .004, .283, 7.79, 1.07, -half)
  for (let i = -2; i <= 2; i++) {
    const x = .9 * i
    box(x, .352, .332, .838, .481, .027, bronze)
    box(x, .352, .35, .794, .445, .024, oak)
    box(x, .352, .371, .305, .305, .017, walnut, Math.PI / 4)
    box(x, .352, .381, .167, .167, .012, bronze, Math.PI / 4)
    disc(x, .35, .393, .117, .057, gilt, 0, half)
    for (const s of sides) for (const t of sides) disc(x + s * .319, .351 + t * .14, .367, .039, .017, gilt, 0, half)
  }
  for (const s of sides) {
    candle(f, art, 2.23 * s, .71, .18, .228)
    bottle(f, s * 2.058, .71, -.092, s + 2)
    bottle(f, s * 1.94, .71, -.068, s + 3)
    plate(f, art, s * 1.676, .71, -.094, s + 1)
  }
  for (let i = 0; i < 3; i++) {
    const x = i * .164 + .023
    disc(x, .77, -.152, .096, .119, oak)
    disc(x, .828, -.152, .098, .008, gilt)
    disc(x, .833, -.152, .081, .006, ebony)
    f.hoop(x + .05, .771, -.152, .074, bronze)
  }
  // Две полки и пять дубовых бочонков за плечами хозяйки.
  box(0, 1.091, -2.467, 5.045, 2.162, .236, ebony)
  for (const y of [.137, .784, 1.247, 2.147]) {
    box(0, y, -2.268, 5.15, .076, .557, oak)
    box(0, y + .006, -1.98, 5.15, .027, .029, bronze)
  }
  for (let i = -2; i <= 2; i++) {
    const x = i * .978
    disc(x, 1.69, -2.278, .788, .527, iron, 0, half)
    disc(x, 1.69, -2.013, .712, .057, oak, 0, half)
    for (let j = -2; j <= 2; j++) box(x, 1.69 + j * .129, -1.981, .676 - j * j * .068, .121, .016, j % 2 ? oak : '#87523a')
    f.hoop(x, 1.69, -1.965, .698, bronze)
    disc(x, 1.69, -1.974, .179, .039, walnut, 0, half)
    disc(x, 1.69, -1.895, .056, .176, gilt, 0, half)
    disc(x, 1.684, -1.823, .047, .159, bronze)
    ball(x, 1.765, -1.823, .069, .081, .069, gilt)
    for (let j = -2; j <= 2; j++) bottle(f, x + .135 * j, .823, -2.067, (i + 2) * 7 + j + 2)
    for (let j = 0; j < 5; j++) disc(x - .159, .218 + j * .042, -2.17, .274, .034, j % 2 ? linen : sea)
    f.bell(x + .157, .332, -2.174, .215, .316, '#af5d38', Math.PI)
  }
  for (let i = -2.5; i <= 2.5; i++) box(i * .967, 1.138, -2.231, .089, 2.229, .5, walnut)
}

export function stool(f: Frame, art: Art) {
  art.fade(f, 0, .003, 0, .882, .871, -half)
  f.disc(0, .242, 0, .389, .059, walnut)
  f.disc(0, .269, 0, .397, .034, '#a76b43')
  f.disc(0, .287, 0, .347, .004, sea)
  f.disc(0, .29, 0, .322, .004, '#235059')
  for (const s of sides) {
    for (const t of sides) {
      f.box(s * .111, .123, t * .111, .056, .244, .056, oak, s * .138, -t * .138)
      art.fade(f, s * .128, .004, t * .128, .168, .17, -half)
    }
    f.box(0, .083, s * .117, .249, .032, .027, bronze)
    f.box(s * .117, .11, 0, .027, .032, .249, oak)
  }
}

export function table(f: Frame, art: Art, index: number) {
  art.fade(f, 0, .004, 0, 3.59, 2.78, -half)
  art.fade(f, .146, .004, .12, 3.17, 2.378, -half)
  f.box(0, .476, 0, 1.65, .056, 1.2, oak)
  f.box(0, .448, 0, 1.636, .02, 1.189, walnut)
  art.board(f, 0, .505, 0, 1.647, 1.197, -half)
  for (const s of sides) for (const t of sides) {
    const x = s * .676, z = t * .445
    f.box(x, .223, z, .113, .446, .113, oak)
    f.box(x, .382, z, .142, .115, .142, walnut)
    f.box(x, .325, z, .146, .023, .146, bronze)
    art.fade(f, x, .005, z, .422, .428, -half)
    f.disc(x, .506, z, .033, .004, iron)
  }
  candle(f, art, .291, .505, -.274, .158)
  plate(f, art, 0, .505, 0, index)
  plate(f, art, .44, .505, .159, (index + 1) % 3)
  bottle(f, -.348, .505, -.151, index + 1)
  bottle(f, -.46, .505, -.077, index + 2)
  art.fade(f, -.425, .507, -.118, .523, .35, -half)
  f.disc(-.4, .571, .233, .122, .131, oak)
  f.disc(-.4, .639, .233, .127, .011, bronze)
  f.disc(-.4, .647, .233, .112, .009, linen)
  f.hoop(-.469, .572, .233, .092, bronze)
}
