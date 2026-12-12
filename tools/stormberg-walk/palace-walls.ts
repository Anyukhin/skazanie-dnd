import * as THREE from 'three'
import { bronze, ebony, gilt, half, linen, navy, oak, sides, walnut, type Frame, type Place } from './palace-atelier'
import type { Paint } from './palace-paint'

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

function arch({ box }: Frame, width: number, base: number, crown: number, depth: number) {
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

function picture({ box, art }: Frame, mat: THREE.Material, w: number, y: number) {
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

function sconce({ box, bell, ball, art, disc }: Frame, x: number, y: number, aura: THREE.Material) {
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

export function palaceWalls(place: Place, paint: Paint) {
  const cloth = silk()
  function banner({ box, art, ball }: Frame, x: number, w: number) {
    const h = w * 2.22
    box(x, 2.63, .21, w + .15, .034, .037, bronze)
    for (const s of sides) ball(x + s * (w / 2 + .086), 2.63, .21, .08, .08, .08, gilt)
    art(x, 2.625 - h / 2, .245, w, h, paint.standard, 0, cloth)
  }
  // Низкие дубовые филёнки, карниз и верхняя ткань проходят непрерывно
  // только между проёмами. У петель оставлен зазор для поворота двери.
  function wall(f: Frame, width: number, ornate = false) {
    const { box, art, solid } = f
    const n = Math.round(width / .72), span = width / n
    box(0, .45, .113, width, .9, .044, walnut)
    for (let i = 0; i < n; i++) {
      const x = -width / 2 + span * (i + .5)
      art(x, .451, .139, span - .026, .69, paint.oak)
      art(x, 1.911, .128, span + .001, 2.11, paint.damask)
      box(x + span / 2, .45, .139, .032, .719, .035, oak)
    }
    box(0, .069, .122, width, .137, .122, walnut)
    box(0, .14, .143, width, .032, .06, bronze)
    box(0, .809, .128, width, .071, .096, walnut)
    box(0, .863, .143, width, .042, .117, oak)
    box(0, .887, .143, width, .012, .122, gilt)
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
  for (const s of sides) {
    const gallery = (z: number) => place(12 + s * 5, z, -s * half)
    const north = gallery(6), south = gallery(11.5), entrance = place(12 + s * 3, 14, Math.PI)
    wall(north, 4, true)
    wall(south, 5, true)
    wall(entrance, 4, true)
    picture(north, s < 0 ? paint.harbour : paint.dusk, 2.23, 1.637)
    picture(south, s < 0 ? paint.dusk : paint.harbour, 2.56, 1.689)
    banner(entrance, 0, .827)
    for (const sign of sides) {
      sconce(north, sign * 1.536, 1.29, paint.aura)
      banner(south, sign * 1.82, .565)
      sconce(entrance, sign * 1.09, 1.244, paint.aura)
    }
    const alcove = place(12 + s * 3, 3, -s * half)
    wall(alcove, 2)
    banner(alcove, 0, .63)
    const foyer = place(12 + s * 3, 15.5, -s * half)
    wall(foyer, 3, true)
    banner(foyer, 0, .69)
    for (const sign of sides) sconce(foyer, sign * .878, 1.271, paint.aura)

    const office = 12 + s * 8
    const rear = place(office + s * 3, 8, -s * half)
    wall(rear, 6, true)
    picture(rear, s < 0 ? paint.chart : paint.dusk, 2.88, 1.799)
    for (const sign of sides) sconce(rear, sign * 2.14, 1.338, paint.aura)
    const end = place(office, 11, Math.PI)
    wall(end, 6)
    for (const sign of sides) banner(end, sign * 2.07, .73)
    const front = place(office, 5)
    wall(front, 6)
    banner(front, 0, .512)
    for (const [z, width] of [[6.5, 3], [10, 2]]) {
      const side = place(office - s * 3, z, s * half)
      wall(side, width)
      sconce(side, 0, 1.36, paint.aura)
    }
    for (const dir of sides) {
      const door = place(12 + s * 5, 8.5, dir * half)
      arch(door, .94, 1.716, 2.31, .178)
      door.box(0, 1.976, .121, .81, .453, .04, walnut)
      door.box(0, 1.976, .151, .209, .209, .04, gilt, Math.PI / 4)
      door.box(0, 1.976, .18, .16, .16, .031, navy, Math.PI / 4)
    }
  }
  for (const z of [14, 17]) {
    for (const yaw of z === 14 ? [Math.PI, 0] : [Math.PI]) {
      const portal = place(12, z, yaw)
      const base = z === 14 ? 1.916 : 2.073
      portal.box(0, (base + 2.96) / 2, .117, 2, 2.96 - base, .036, walnut)
      arch(portal, 1.948, base + .064, 2.829, .179)
      for (const s of sides) portal.art(s * .488, 2.445, .141, .977, .735, paint.damask)
      portal.box(0, 2.068, .152, 1.954, .03, .043, gilt)
      portal.box(0, 2.372, .18, .275, .275, .051, gilt, Math.PI / 4)
      portal.box(0, 2.372, .213, .238, .238, .019, navy, Math.PI / 4)
      for (const angle of [0, Math.PI / 4]) portal.box(0, 2.372, .237, .122, .122, .02, gilt, angle)
    }
    for (const side of sides) {
      wall(place(12 + side * 2, z, z === 14 ? 0 : Math.PI), 2)
    }
  }
}
