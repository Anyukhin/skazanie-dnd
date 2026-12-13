import * as THREE from 'three'
import { bronze, crimson, ebony, gilt, half, linen, oak, sea, sides, walnut, type Frame, type Place } from './palace-atelier'
import type { PalacePaint } from './palace-paint'

export function chair(f: Frame, color: string, shade: THREE.Material) {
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

function correspondence(place: Place, table: THREE.Object3D, art: PalacePaint) {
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

// Засушенный цветок лежит на страницах этого тома, а не на самой столешнице.
function books(place: Place, x: number, surface: number) {
  const { box: cube } = place(0, 0)
  const ink = '#53372e'
  const paper = '#ffe5ae'
  if (x === 20) {
    cube(x, surface + .009, 8, .39, .018, .30, '#762f31')
    for (const s of [-1, 1]) {
      cube(x + s * .092, surface + .039, 8, .178, .046, .278, paper)
      for (let line = 0; line < 10; line++) {
        cube(x + s * .092, surface + .063, 7.904 + line * .021, line % 4 === 3 ? .081 : .13, .002, .005, ink)
      }
    }
    cube(x, surface + .064, 8.08, .014, .003, .225, '#831b32')
  }
  bookStack(place, x + (x === 4 ? .41 : .24), x === 4 ? 7.68 : 7.75, surface)
}

export function bookStack(place: Place, stackX: number, stackZ: number, surface: number, count = 3) {
  const { box: cube } = place(0, 0)
  const spines = ['#6b2632', '#1d5550', '#613831']
  for (let i = 0; i < count; i++) {
    const y = surface + i * .065
    cube(stackX, y + .031, stackZ, .185, .046, .216, '#d7bc8d')
    for (const dy of [.005, .059]) cube(stackX, y + dy, stackZ, .20, .012, .23, spines[i % spines.length])
    cube(stackX - .092, y + .031, stackZ, .016, .06, .23, spines[i % spines.length])
  }
}

export function archiveDesk(place: Place, east: number) {
  books(place, 20, east + .004)
  flower(place(19.909, 8.011, -.34, east + .071))
  quill(place(19.734, 7.758, -.34, east))
  rolls(place(20.292, 8.163, .29, east), 3)
}

export function chartDesk(place: Place, west: number, art: PalacePaint) {
  books(place, 4, west + .004)
  const chart = place(3.964, 8.087, .113, west)
  chart.art(0, .006, 0, .832, .549, art.chart, -half)
  for (const s of sides) for (const t of sides) chart.disc(s * .38, .013, t * .241, .027, .015, bronze)
  astrolabe(place(3.638, 7.611, .18, west))
  chalice(place(4.524, 8.244, 0, west))
  rolls(place(3.659, 8.513, 1.41, west), 2)
}

export function councilDesk(place: Place, table: THREE.Object3D, art: PalacePaint) {
  const surface = table.userData.surfaceHeight
  correspondence(place, table, art)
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
}

export function throne(place: Place, object: THREE.Object3D, bounds: THREE.Box3 | null, shade: THREE.Material) {
  object.scale.multiply(new THREE.Vector3(1.38, 1.144, 1.28))
  object.position.y = .071
  bounds?.setFromObject(object)
  const { box, ball, bell, disc, hoop, art, solid } = place(12, 3)
  solid(0, .008, 1.149, .908, .074)
  box(0, .035, 0, 1.133, .071, .883, walnut)
  box(0, .053, 0, 1.144, .014, .9, gilt)
  art(0, .077, 0, 1.095, .855, shade, -half)
  box(0, .347, .312, .773, .182, .065, crimson)
  for (const s of sides) {
    const x = s * .427
    disc(x, 1.36, -.265, .083, 1.571, walnut)
    for (const h of [.617, .844, 1.49, 1.923, 2.105]) disc(x, h, -.265, .101, .043, gilt)
    bell(x, 2.169, -.265, .119, .163, bronze, Math.PI)
    ball(x, 2.252, -.265, .077, .109, .077, gilt)
    box(s * .224, 2.12, -.238, .074, .546, .075, gilt, s * .945)
    box(s * .223, 2.096, -.176, .042, .532, .042, bronze, s * .945)
    for (let i = 0; i < 4; i++) {
      ball(s * (.09 + .078 * i), 2.242 - i * .057, -.176, .043, .065, .044, linen)
    }
    disc(s * .397, .575, .262, .076, .528, bronze)
    ball(s * .397, .846, .262, .098, .103, .12, gilt)
    for (let i = 0; i < 6; i++) box(s * (.049 + .056 * i), .353, .348, .023, .023, .017, gilt, Math.PI / 4)
  }
  hoop(0, 1.335, -.154, .322, gilt)
  for (let i = 0; i < 4; i++) box(0, 2.295, -.19, .051, .239, .058, gilt, i * Math.PI / 4)
  ball(0, 2.295, -.151, .092, .095, .051, '#307e99')
}
