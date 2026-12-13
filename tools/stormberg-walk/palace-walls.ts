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

import { arch, picture, portalFrame, wall as panel } from '../../src/astohan-scenery/palace-walls'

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
  const wall = (f: Frame, width: number, ornate = false) => panel(f, width, paint, ornate)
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
      portalFrame(portal, paint, z === 14 ? 1.916 : 2.073)
    }
    for (const side of sides) {
      wall(place(12 + side * 2, z, z === 14 ? 0 : Math.PI), 2)
    }
  }
}
