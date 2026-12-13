import type * as THREE from 'three'
import { bronze, ebony, gilt, navy, oak, sides, walnut, type Frame } from './palace-atelier'
import type { PalacePaint } from './palace-paint'

export function arch({ box }: Frame, width: number, base: number, crown: number, depth: number) {
  for (const sign of sides) {
    let x = width / 2, y = base
    for (let j = 1; j <= 7; j++) {
      const t = j / 7
      const u = width / 2 * (1 - t * t), v = base + (crown - base) * (1.55 * t - .55 * t * t)
      const yaw = Math.atan2(sign * (x - u), v - y)
      const len = Math.hypot(x - u, v - y) + .019
      box(sign * (x + u) / 2, (y + v) / 2, depth, .092, len, .086, walnut, yaw)
      box(sign * (x + u) / 2, (y + v) / 2, depth + .045, .021, len, .019, gilt, yaw)
      x = u
      y = v
    }
    box(sign * width / 2, base, depth, .23, .052, .16, bronze)
    box(sign * width / 2, base - .052, depth, .17, .062, .14, walnut)
  }
  box(0, crown, depth + .02, .112, .112, .14, gilt, Math.PI / 4)
  box(0, crown, depth + .095, .072, .072, .02, navy, Math.PI / 4)
}

export function picture({ box, art }: Frame, mat: THREE.Material, w: number, y: number) {
  const h = w * .5
  box(0, y, .154, w + .185, h + .185, .052, ebony)
  box(0, y, .183, w + .147, h + .147, .024, bronze)
  box(0, y, .199, w + .117, h + .117, .026, walnut)
  box(0, y, .214, w + .047, h + .047, .017, gilt)
  art(0, y, .224, w, h, mat)
  for (const s of sides) for (const t of sides) {
    box(s * (w * .5 + .042), y + t * (h * .5 + .042), .231, .07, .07, .024, gilt, Math.PI / 4)
  }
}

// Низкие дубовые филёнки, карниз и верхняя ткань проходят непрерывно
// только между проёмами. У петель оставлен зазор для поворота двери.
export function wall(f: Frame, width: number, paint: PalacePaint, ornate = false, tier: 'both' | 'low' | 'high' = 'both') {
  const { box, art, solid } = f
  const n = Math.round(width / .72), span = width / n
  if (tier !== 'high') box(0, .45, .113, width, .9, .044, walnut)
  for (let i = 0; i < n; i++) {
    const x = -width / 2 + span * (i + .5)
    if (tier !== 'high') art(x, .451, .139, span - .026, .69, paint.oak)
    if (tier !== 'low') art(x, 1.911, .128, span + .001, 2.11, paint.damask)
    if (tier !== 'high') box(x + span / 2, .45, .139, .032, .719, .035, oak)
  }
  if (tier !== 'high') {
    box(0, .069, .122, width, .137, .122, walnut)
    box(0, .14, .143, width, .032, .06, bronze)
    box(0, .809, .128, width, .071, .096, walnut)
    box(0, .863, .143, width, .042, .117, oak)
    box(0, .887, .143, width, .012, .122, gilt)
  }
  if (tier === 'low') return
  box(0, 2.89, .146, width, .081, .085, oak)
  box(0, 2.938, .151, width, .022, .096, gilt)
  solid(0, .145, width - .07, .057, 3.18)
  if (!ornate) return
  for (const s of sides) {
    const x = s * (width / 2 - .136)
    box(x, 1.45, .166, .156, 2.9, .12, walnut)
    box(x, 1.49, .22, .074, 2.6, .039, oak)
    for (const side of sides) box(x + side * .048, 1.49, .229, .011, 2.55, .012, bronze)
    for (const y of [.156, .847, 2.787]) {
      box(x, y, .19, .221, .117, .146, oak)
      box(x, y + .074, .19, .257, .031, .162, gilt)
    }
  }
  arch(f, width - .272, 2.02, 2.836, .21)
}

export function portalFrame(portal: Frame, paint: PalacePaint, base: number, lintel = base) {
  portal.box(0, (lintel + 2.96) / 2, .117, 2, 2.96 - lintel, .036, walnut)
  arch(portal, 1.948, base + .064, 2.829, .179)
  for (const s of sides) portal.art(s * .488, 2.445, .141, .977, .735, paint.damask)
  portal.box(0, 2.068, .152, 1.954, .03, .043, gilt)
  portal.box(0, 2.372, .18, .275, .275, .051, gilt, Math.PI / 4)
  portal.box(0, 2.372, .213, .238, .238, .019, navy, Math.PI / 4)
  for (const angle of [0, Math.PI / 4]) portal.box(0, 2.372, .237, .122, .122, .02, gilt, angle)
}
