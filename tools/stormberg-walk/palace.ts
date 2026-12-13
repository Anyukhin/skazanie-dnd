import * as THREE from 'three'
import type { createBoard3DScene } from '../../src/board3d-scene'
import { bronze, crimson, ebony, gilt, half, linen, navy, oak, sea, sides, walnut, workshop, type Block, type Frame } from './palace-atelier'
import { paint } from './palace-paint'
import { palaceWalls } from './palace-walls'
import { column, displays, throne } from './palace-regalia'

function correspondence(place: ReturnType<typeof workshop>['place'], table: THREE.Object3D, art: ReturnType<typeof paint>) {
  // После объединения моделей сами листы распределены по пакетам.
  // Оставшиеся узлы писем задают место и направление каждого оттиска.
  table.updateWorldMatrix(true, true)
  const papers = table.getObjectByName('ares-council-papers')!
  const width = new THREE.Box3().setFromObject(table).getSize(new THREE.Vector3()).z
  for (const sheet of papers.getObjectsByProperty('name', 'council-report')) {
    const { x, y, z } = sheet.getWorldPosition(new THREE.Vector3())
    const angle = new THREE.Euler().setFromQuaternion(sheet.getWorldQuaternion(new THREE.Quaternion()), 'YXZ').y
    const f = place(x, z, angle, y)
    f.art(0, .015, 0, width * .135, .275, art.letter, -half)
    const cx = width * .038, cz = .066
    f.disc(cx, .035, cz, .066, .006, '#741326')
    f.hoop(cx, .038, cz, .056, '#bf4a31', 0, half)
    for (const [w, d] of [[.011, .04], [.04, .011]]) f.box(cx, .038, cz, w, .006, d, '#cc5738')
    for (const s of sides) f.box(cx + s * .013, .017, cz + .04, .016, .004, .047, crimson, 0)
  }
  // Переплёт верхнего тома и корешки обеих книг вращаются вместе с ними.
  const books = papers.children.filter(child => child instanceof THREE.Group && child.scale.x === .7)
  for (const [i, book] of books.entries()) {
    const { x, y, z } = book.getWorldPosition(new THREE.Vector3())
    const f = place(x, z, book.rotation.y + table.rotation.y, y)
    if (i === books.length - 1) f.art(0, .0645, 0, .251, .309, art.binding, -half)
    for (const t of sides) for (let j = 0; j < 4; j++) f.box(0, .016 + j * .01, t * .147, .237, .002, .003, j % 2 ? '#a98152' : linen)
    f.box(.133, .032, 0, .008, .041, .118, gilt)
    f.box(.138, .032, 0, .005, .029, .104, walnut)
    for (let j = -2; j <= 2; j++) f.box(.142, .032, j * .015, .005, .019, .005, gilt)
  }
}

function chair(f: Frame, color: string, shade: THREE.Material) {
  const { box, ball, solid } = f
  solid(0, -.01, .367, .373, .823)
  f.art(0, .004, 0, .741, .695, shade, -half)
  for (const s of sides) {
    box(s * .154, .143, .143, .042, .286, .043, walnut)
    box(s * .154, .393, -.154, .045, .786, .046, walnut)
    for (const t of sides) {
      box(s * .154, .071, t * .143, .049, .021, .055, gilt)
      f.art(s * .154, .005, t * .143, .175, .157, shade, -half)
    }
    box(s * .154, .14, 0, .032, .03, .301, oak)
    box(s * .154, .777, -.154, .053, .025, .053, gilt)
    ball(s * .154, .807, -.154, .052, .063, .052, bronze)
    box(s * .154, .43, -.022, .042, .036, .291, oak)
    box(s * .154, .359, .093, .032, .135, .034, walnut)
  }
  box(0, .273, 0, .365, .059, .351, oak)
  box(0, .302, 0, .352, .014, .34, gilt)
  box(0, .314, 0, .346, .053, .333, color)
  ball(0, .331, 0, .352, .047, .336, color)
  box(0, .579, -.156, .287, .32, .045, walnut)
  box(0, .735, -.155, .326, .035, .063, bronze)
  box(0, .578, -.156, .247, .262, .057, gilt)
  box(0, .578, -.156, .233, .244, .065, color)
  for (const angle of [0, Math.PI / 4]) box(0, .59, -.156, .058, .058, .084, gilt, angle)
  for (const s of sides) for (const t of sides) box(s * .099, .578 + t * .104, -.156, .019, .019, .073, bronze, Math.PI / 4)
}

function quill({ box, disc, ball, bell }: Frame) {
  disc(0, .005, 0, .118, .01, bronze)
  ball(0, .042, 0, .094, .087, .094, '#131b31')
  bell(0, .087, 0, .058, .028, gilt)
  disc(0, .103, 0, .045, .006, ebony)
  box(-.037, .162, 0, .006, .198, .005, linen, .525)
  ball(-.087, .254, 0, .046, .194, .015, linen, .525)
  box(-.085, .248, .008, .004, .18, .002, bronze, .525)
}

function chalice({ disc, bell, ball }: Frame) {
  disc(0, .006, 0, .077, .012, gilt)
  disc(0, .045, 0, .015, .078, bronze)
  ball(0, .047, 0, .031, .032, .031, gilt)
  bell(0, .101, 0, .092, .066, gilt)
  disc(0, .134, 0, .081, .004, '#681933')
}

function rolls({ disc }: Frame, n: number) {
  for (let i = 0; i < n; i++) {
    const x = (i - (n - 1) / 2) * .064
    disc(x, .033, 0, .061, .259 + .025 * i, linen, 0, half)
    disc(x, .033, -.018, .065, .035, crimson, 0, half)
    disc(x, .033, .13 + .0125 * i, .034, .005, bronze, 0, half)
  }
}

function astrolabe({ hoop, disc, ball, bell }: Frame) {
  disc(0, .012, 0, .206, .024, walnut)
  bell(0, .042, 0, .155, .048, gilt, Math.PI)
  disc(0, .16, 0, .018, .255, gilt)
  hoop(0, .241, 0, .372, bronze)
  hoop(0, .241, 0, .324, gilt, .31, .75)
  hoop(0, .241, 0, .357, gilt, -.15, 1.64)
  hoop(0, .241, 0, .28, gilt, .541, -.85)
  ball(0, .241, 0, .143, .143, .143, sea)
  ball(0, .422, 0, .035, .035, .035, gilt)
}

function flower({ box, ball }: Frame) {
  box(0, 0, 0, .006, .004, .179, '#455729')
  ball(-.018, .003, .021, .041, .005, .017, '#5d7430')
  for (let i = 0; i < 7; i++) {
    const a = i * Math.PI * 2 / 7
    ball(.024 * Math.sin(a), .005, -.081 + .024 * Math.cos(a), .035, .009, .036, i % 2 ? '#4d79bf' : '#344c9e')
  }
  ball(0, .009, -.081, .028, .009, .028, gilt)
}

function ship({ box, ball }: Frame) {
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
  flower(place(19.909, 8.011, -.34, east + .071))
  quill(place(19.734, 7.758, -.34, east))
  rolls(place(20.292, 8.163, .29, east), 3)
  chair(place(20, 7.23, 0, .019), navy, art.shade)

  const west = prop('council-table').bounds.max.y
  const chart = place(3.964, 8.087, .113, west)
  chart.art(0, .006, 0, .832, .549, art.chart, -half)
  for (const s of sides) for (const t of sides) chart.disc(s * .38, .013, t * .241, .027, .015, bronze)
  astrolabe(place(3.638, 7.611, .18, west))
  chalice(place(4.524, 8.244, 0, west))
  rolls(place(3.659, 8.513, 1.41, west), 2)
  for (const s of sides) chair(place(4, 8 + s * 1.016, s > 0 ? Math.PI : 0, .019), sea, art.shade)
  chair(place(2.917, 8, 1.62, .019), sea, art.shade)

  const surface = prop('war-table').object.userData.surfaceHeight
  correspondence(place, prop('war-table').object, art)
  const boardTop = place(12, 8.5, 0, surface)
  // Кожаная вставка заполняет просвет до точки опоры surface-top в GLB.
  boardTop.box(0, -.007, 0, .781, .014, 2.507, walnut)
  for (const s of sides) {
    boardTop.box(s * .376, .0005, 0, .006, .002, 2.48, gilt)
    boardTop.box(0, .0005, s * 1.231, .754, .002, .006, gilt)
    boardTop.box(s * .418, -.048, 0, .024, .012, 2.606, gilt)
    boardTop.box(0, -.048, s * 1.321, .813, .012, .023, gilt)
    boardTop.box(0, -.092, s * 1.275, .689, .047, .057, walnut)
    boardTop.box(0, -.201, s * 1.136, .631, .116, .062, walnut)
    boardTop.box(0, -.245, s * 1.136, .605, .018, .073, gilt)
    boardTop.box(s * .299, -.401, 0, .063, .056, 2.246, oak)
    for (let i = -3; i <= 3; i++) boardTop.box(i * .067, -.192, s * 1.169, .035, .035, .016, gilt, Math.PI / 4)
    for (const t of sides) {
      boardTop.box(s * .299, -.432, t * 1.135, .127, .022, .127, bronze)
      boardTop.box(s * .299, -.146, t * 1.135, .143, .054, .143, oak)
      boardTop.art(s * .299, .022 - surface, t * 1.135, .412, .412, art.shade, -half)
    }
  }
  quill(place(12.253, 9.612, .47, surface))
  chalice(place(11.756, 7.342, 0, surface))
  rolls(place(12.154, 7.327, .88, surface), 2)
  for (const [x, z, angle] of [[11.331, 9.177, 1.51], [11.373, 7.926, 1.57], [12.613, 7.641, -1.65]]) {
    chair(place(x, z, angle, .019), crimson, art.shade)
  }
  finish()
  return entries
}
