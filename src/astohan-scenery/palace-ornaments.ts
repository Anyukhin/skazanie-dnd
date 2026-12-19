import * as THREE from 'three'
import { bronze, crimson, ebony, gilt, half, linen, navy, oak, sides, walnut, type Frame, type Place } from './palace-atelier'
import type { PalacePaint } from './palace-paint'

function silk() {
  const shape = new THREE.PlaneGeometry(1, 1, 24, 6)
  const points = shape.getAttribute('position')
  for (let i = 0; i < points.count; i++) {
    const x = points.getX(i), y = points.getY(i)
    points.setZ(i, .026 * Math.sin(x * 31 + y) + .011 * Math.sin(x * 52))
    points.setY(i, y - (.5 - y) * .155 * (1 - 2 * Math.abs(x)))
  }
  shape.computeVertexNormals()
  return shape
}

export function sconce({ box, bell, ball, art, disc }: Frame, x: number, y: number, aura: THREE.Material) {
  box(x, y, .165, .165, .165, .075, walnut, Math.PI / 4)
  box(x, y, .204, .113, .113, .025, gilt, Math.PI / 4)
  box(x, y, .24, .034, .04, .16, bronze)
  bell(x, y + .02, .317, .158, .081, gilt)
  disc(x, y + .066, .317, .163, .018, walnut)
  disc(x, y + .128, .317, .068, .111, linen)
  ball(x, y + .218, .317, .043, .096, .046, '#fff3ba', -.12, 0, true)
  art(x, y + .21, .165, 1.31, 1.48, aura)
  art(x, y + .21, .37, .44, .54, aura)
}

export function banners(paint: PalacePaint) {
  let cloth: THREE.PlaneGeometry | undefined
  function banner({ box, art, ball }: Frame, x: number, w: number) {
    const h = w * 2.22
    box(x, 2.63, .21, w + .15, .034, .037, bronze)
    for (const s of sides) ball(x + s * (w / 2 + .086), 2.63, .21, .08, .08, .08, gilt)
    art(x, 2.625 - h / 2, .245, w, h, paint.standard, 0, cloth ??= silk())
  }
  return banner
}

export function pillar(place: Place, x: number, z: number, shade: THREE.Material, base: Place = place) {
  const p = place(x, z)
  const stone = '#a59483', pearl = '#d9c4a0'
  const foot = base(x, z)
  foot.art(0, .025, 0, 1.108, 1.108, shade, -half)
  p.disc(0, 1.493, 0, .39, 2.466, stone)
  for (const h of [.081, 3.071]) {
    const part = h < 1 ? foot : p
    part.box(0, h, 0, .567, .172, .567, stone)
    part.box(0, h + .074, 0, .582, .033, .582, pearl)
  }
  for (const h of [.199, .347, 2.672, 2.924]) {
    const part = h < 1 ? foot : p
    part.disc(0, h, 0, .527, .069, walnut)
    part.disc(0, h + .031, 0, .531, .032, gilt)
  }
  foot.bell(0, .274, 0, .503, .133, pearl, Math.PI)
  p.bell(0, 2.807, 0, .626, .22, pearl)
  p.box(0, 2.982, 0, .644, .067, .644, walnut)
  for (let i = 0; i < 12; i++) {
    const a = i * Math.PI / 6, stripe = place(x, z, a)
    stripe.box(0, 1.523, .19, .053, 2.279, .018, i % 3 ? '#897464' : '#705249')
    stripe.box(.032, 1.523, .194, .014, 2.286, .017, pearl)
    if (i % 3) continue
    stripe.box(0, 1.519, .206, .014, 2.245, .012, gilt)
    stripe.box(0, 1.464, .213, .121, .121, .026, bronze, Math.PI / 4)
    stripe.box(0, 1.464, .228, .092, .092, .019, navy, Math.PI / 4)
    stripe.box(0, 1.464, .242, .048, .048, .015, gilt, Math.PI / 4)
    stripe.hoop(0, 2.849, .286, .144, bronze)
    for (const s of sides) stripe.box(.069 * s, 2.799, .249, .05, .186, .038, bronze, -s * .354, .389)
  }
}

export function ship({ box, ball }: Frame) {
  const rope = (x: number, y: number, x2: number, y2: number, z: number, width: number, tint: string) =>
    box((x + x2) / 2, (y + y2) / 2, z, width, Math.hypot(x2 - x, y2 - y), width, tint, -Math.atan2(x2 - x, y2 - y))
  box(0, .685, .344, .618, .049, .167, walnut)
  box(0, .714, .344, .582, .015, .133, gilt)
  for (let j = -6; j <= 6; j++) {
    const x = .058 * j, h = .825 + .00167 * j * j, depth = .169 - .0028 * j * j
    const foot = .721 + .00132 * j * j
    box(x, (h + foot) / 2, .344, .059, h - foot, depth, j % 3 ? oak : walnut)
    box(x, h, .344, .062, .013, depth + .009, gilt)
    box(x, h - .071, .344, .062, .009, depth + .002, ebony)
    box(x, h - .033, .345 + depth / 2, .029, .028, .009, navy)
  }
  rope(-.333, .797, -.454, .931, .344, .016, bronze)
  for (const [x, h, width] of [[-.157, 1.301, .24], [.103, 1.382, .256], [.297, 1.186, .115]]) {
    box(x, (.814 + h) / 2, .344, .014, h - .814, .019, walnut)
    const span = (h - .986) / 2
    for (let j = 0; j < 2; j++) {
      const top = h - .073 - j * span, w = width * (.801 + j * .146)
      box(x, top, .361, w + .021, .009, .013, bronze)
      // Полотнища выгнуты к зрителю, края пришнурованы к реям.
      for (let i = 0; i < 7; i++) {
        const sag = 1 - ((i - 3) / 3) ** 2
        box(x + (i - 3) * w / 7, top - span * .454, .361 + .012 * sag, w / 7 + .001, span * (.814 + sag * .109), .009, i % 3 ? linen : '#e3ca95')
      }
      if (j === 1 && x < .29) {
        for (const angle of [0, Math.PI / 4]) box(x, top - span * .43, .384, .048, .048, .005, crimson, angle)
        ball(x, top - span * .43, .391, .024, .024, .012, gilt)
      }
      for (const s of sides) rope(x + s * w / 2, top, x + s * .054, .837, .351, .004, oak)
    }
    box(x + .055, h - .021, .344, .113, .035, .012, crimson)
    ball(x, h, .344, .022, .023, .022, gilt)
  }
  rope(-.454, .931, -.157, 1.289, .345, .005, oak)
  rope(.103, 1.365, .356, .89, .354, .005, oak)
}
