import * as THREE from 'three'
import { bronze, crimson, ebony, gilt, half, linen, navy, oak, sides, walnut, type Frame, type Place } from './palace-atelier'
import type { Entry } from './inspect'
import type { Paint } from './palace-paint'

const silver = '#9bafbf', steel = '#536781', dark = '#27374b'

// Пустые парадные латы. Просветы в сочленениях отделяют наплечники,
// ворот и перчатки от стальной кирасы, на шлеме закрыто забрало.
function armour(f: Frame, cloth: string, shade: THREE.Material) {
  const { box, ball, disc, bell, art } = f
  f.solid(0, 0, .558, .451, 1.53)
  art(0, .024, 0, .825, .645, shade, -half)
  box(0, .056, 0, .554, .112, .448, ebony)
  box(0, .118, 0, .543, .017, .438, gilt)
  box(0, .139, 0, .511, .041, .414, walnut)
  box(0, .066, .228, .276, .061, .016, bronze)
  box(0, .068, .239, .197, .012, .008, gilt)
  box(0, .625, -.106, .069, .941, .069, oak)
  for (const s of sides) {
    const x = .086 * s
    ball(x, .203, .045, .117, .109, .228, steel, 0, 0)
    for (let i = 0; i < 3; i++) box(x, .237 - i * .006, .071 + i * .028, .103, .023, .017, silver)
    bell(x, .356, 0, .124, .225, steel, -.047 * s)
    box(x, .358, .048, .014, .21, .018, silver)
    ball(x, .479, .035, .136, .121, .106, dark)
    box(x, .48, .091, .067, .067, .019, gilt, Math.PI / 4)
    ball(x, .616, 0, .144, .275, .157, steel)
    ball(s * .195, 1.02, 0, .185, .156, .249, steel, -.329 * s)
    for (let i = 0; i < 3; i++) {
      const px = s * (.21 + i * .011), y = .984 - .04 * i
      ball(px, y, 0, .154 - .012 * i, .087, .245 - .028 * i, i === 1 ? bronze : dark, -.25 * s)
      box(px, y, .115 - .014 * i, .084, .013, .013, gilt, -.25 * s)
    }
    bell(s * .22, .825, .018, .095, .167, silver, -s * .063)
    ball(s * .217, .758, .051, .114, .099, .124, dark)
    bell(s * .189, .714, .11, .117, .139, steel, -.37 * s, -.64)
    ball(s * .159, .639, .141, .085, .127, .092, silver)
    for (let i = 0; i < 3; i++) box(s * .16, .635 - i * .023, .184, .067, .009, .011, dark)
  }
  bell(0, .708, 0, .343, .206, cloth, Math.PI)
  for (let i = 0; i < 3; i++) disc(0, .706 + i * .046, 0, .277 - .019 * i, .042, i === 2 ? gilt : steel)
  ball(0, .928, 0, .363, .349, .251, steel)
  for (const s of sides) {
    box(s * .065, .945, .123, .015, .179, .018, gilt, -.656 * s)
    box(s * .042, .912, .122, .011, .114, .015, silver, -.866 * s)
  }
  box(0, .932, .144, .067, .067, .023, bronze, Math.PI / 4)
  box(0, .932, .159, .039, .039, .017, cloth, Math.PI / 4)
  bell(0, 1.066, 0, .23, .102, dark, Math.PI)
  disc(0, 1.099, 0, .165, .023, gilt)
  ball(0, 1.207, 0, .205, .252, .216, steel)
  ball(0, 1.208, .072, .196, .151, .126, dark)
  box(0, 1.232, .134, .145, .023, .016, '#101720')
  box(0, 1.252, .134, .167, .011, .022, gilt)
  for (let i = -3; i <= 3; i++) box(.018 * i, 1.176, .132 - i * i * .001, .01, .057, .013, silver)
  box(0, 1.197, .143, .014, .111, .012, bronze)
  bell(0, 1.33, 0, .08, .069, bronze, Math.PI)
  ball(0, 1.421, -.075, .089, .249, .119, cloth, 0, .816)
  ball(0, 1.438, -.157, .08, .178, .104, cloth, 0, -.411)
}

export function displays(place: Place, paint: Paint) {
  const entries: Entry[] = []
  for (const s of sides) for (const z of [7.174, 9.812]) {
    const x = 12 + s * 4.525, red = (s < 0) === (z < 8)
    armour(place(x, z, -s * half), red ? crimson : navy, paint.shade)
    entries.push({ x, z, label: red ? 'Латы королевской стражи' : 'Латы морского караула',
      text: red ? 'На кирасе выбита восьмилучевая звезда. Красный плюмаж выцвел у самого гребня.' :
        'На позолоте осела соль. На подставке вырезаны три волны и год возвращения флота.',
      prompt: 'Осмотреть доспехи', dismiss: 'Закончить осмотр',
      bounds: new THREE.Box3(new THREE.Vector3(x - .226, 0, z - .28), new THREE.Vector3(x + .226, 1.531, z + .28)) })
  }
  return entries
}

// Фуст одной высоты на всех четырёх опорах. Прежняя нижняя часть
// двух стоек объединена доской в пакет и целиком помещается внутри.
export function column(place: Place, object: THREE.Object3D, bounds: THREE.Box3, shade: THREE.Material) {
  const { x, z } = object.position
  object.visible = false
  const p = place(x, z)
  bounds.min.set(x - .283, 0, z - .283)
  bounds.max.set(x + .283, 3.2, z + .283)
  const stone = '#a59483', pearl = '#d9c4a0'
  p.art(0, .025, 0, 1.108, 1.108, shade, -half)
  p.disc(0, 1.493, 0, .39, 2.466, stone)
  for (const h of [.081, 3.071]) {
    p.box(0, h, 0, .567, .172, .567, stone)
    p.box(0, h + .074, 0, .582, .033, .582, pearl)
  }
  for (const h of [.199, .347, 2.672, 2.924]) {
    p.disc(0, h, 0, .527, .069, walnut)
    p.disc(0, h + .031, 0, .531, .032, gilt)
  }
  p.bell(0, .274, 0, .503, .133, pearl, Math.PI)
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

export function throne(place: Place, object: THREE.Object3D, bounds: THREE.Box3, shade: THREE.Material) {
  object.scale.multiply(new THREE.Vector3(1.38, 1.144, 1.28))
  object.position.y = .071
  bounds.setFromObject(object)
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
