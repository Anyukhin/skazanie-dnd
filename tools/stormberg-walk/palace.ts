import * as THREE from 'three'
import { councilSeats } from '../../src/astohan-council'
import type { createBoard3DScene } from '../../src/board3d-scene'
import { bronze, crimson, ebony, gilt, half, linen, navy, oak, sea, sides, walnut, workshop, type Block, type Frame } from './palace-atelier'
import { paint } from './palace-paint'
import { palaceWalls } from './palace-walls'
import { chair, archiveDesk, chartDesk, councilDesk, throne } from '../../src/astohan-scenery/palace-furniture'
import { ship } from '../../src/astohan-scenery/palace-ornaments'
import { column, displays } from './palace-regalia'

// Макет корабля в кабинете и отдельные ячейки под свитки в архиве.
function credenza(f: Frame, study: boolean) {
  const { box, solid, disc, ball, bell } = f
  solid(0, .34, 1.674, .397, study ? 1.392 : 1.238)
  box(0, .337, .324, 1.548, .556, .349, walnut)
  box(0, .628, .334, 1.652, .064, .395, oak)
  box(0, .592, .334, 1.609, .018, .379, gilt)
  box(0, .067, .334, 1.593, .127, .368, ebony)
  for (const x of [-.501, 0, .501]) for (const y of [.232, .463]) {
    box(x, y, .496, .478, .208, .042, oak)
    box(x, y, .522, .423, .158, .016, walnut)
    disc(x, y, .542, .056, .031, gilt, 0, half)
  }
  for (const side of sides) {
    const x = side * .609
    disc(x, .669, .344, .113, .018, gilt)
    ball(x, .774, .344, .174, .235, .174, sea)
    bell(x, .883, .344, .125, .088, bronze)
    for (let i = -2; i <= 2; i++) {
      box(x + i * .027, 1.021, .344, .008, .228, .009, '#54704b', -i * .235)
      const bud = x + i * .051, height = 1.136 - i * i * .013
      ball(bud, height, .342, .072, .077, .081, i % 2 ? crimson : linen)
      ball(bud, height + .014, .372, .046, .034, .033, i % 2 ? '#c7474a' : gilt)
      ball(bud + .014, height - .064, .344, .025, .078, .019, '#34634c', -.68)
    }
  }
  if (study) {
    ship(f)
  } else {
    box(0, .881, .271, .87, .442, .182, ebony)
    for (const y of [.683, .828, .974, 1.118]) box(0, y, .351, .822, .024, .317, oak)
    for (let i = -2; i <= 2; i++) {
      box(.191 * i, .894, .351, .024, .421, .317, bronze)
      for (let j = 0; j < 3; j++) if (i < 2 && (i + j) % 4) {
        disc(i * .191 + .098, .739 + j * .146, .425, .084, .18, linen, 0, half)
        disc(i * .191 + .098, .739 + j * .146, .516, .041, .005, bronze, 0, half)
      }
    }
  }
}

export function addPalace(scene: THREE.Scene, board: ReturnType<typeof createBoard3DScene>, block: Block) {
  const { place, finish } = workshop(scene, block)
  const art = paint()
  palaceWalls(place, art)
  const prop = (id: string) => board.getPropPickTargets().find(it => it.propId === id)!
  for (const x of [4, 20]) {
    credenza(place(x, 11, Math.PI), x === 4)
    const floor = place(x, 8)
    floor.art(0, .018, 0, 3.456, 3.456, art.rug, -half)
    floor.art(0, .02, 0, 2.64, 2.64, art.shade, -half)
    floor.art(0, .022, 0, 1.097, 1.097, art.shade, -half)
  }
  for (const { propId, object, bounds } of board.getPropPickTargets()) {
    if (propId.startsWith('gallery-pillar')) column(place, object, bounds, art.shade)
    if (propId === 'throne') throne(place, object, bounds, art.shade)
  }
  const entries = displays(place, art)
  const runner = board.group.getObjectByName('prop:royal-runner')
  if (runner) {
    runner.visible = false
    const path = place(12, 12.5)
    path.art(0, .012, 0, 1.648, 2.895, art.runner, -half)
    for (const s of sides) for (let i = -22; i <= 22; i++) {
      path.box(i * .036, .01, s * 1.465, .021, .007, .045, i % 2 ? gilt : linen)
    }
  }
  // У стола совета поверхность уже выставлена общей моделью. В архиве
  // подгоняем только стол, до раскладки книг и расчёта препятствий.
  const archive = prop('archive-desk')
  archive.object.scale.y *= .535 / archive.bounds.max.y
  archive.bounds.setFromObject(archive.object)
  const east = archive.bounds.max.y
  archiveDesk(place, east)
  chair(place(20, 7.23, 0, .019), navy, art.shade)

  const west = prop('council-table').bounds.max.y
  chartDesk(place, west, art)
  for (const s of sides) chair(place(4, 8 + s * 1.016, s > 0 ? Math.PI : 0, .019), sea, art.shade)
  chair(place(2.917, 8, 1.62, .019), sea, art.shade)

  councilDesk(place, prop('war-table').object, art)
  for (const { seatX, seatZ, yaw } of councilSeats) {
    chair(place(seatX, seatZ, yaw, .019), crimson, art.shade)
  }
  finish()
  return entries
}
