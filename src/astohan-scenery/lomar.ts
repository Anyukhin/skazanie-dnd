import * as THREE from 'three'
import { makeSpace } from './landing-space'

const cx = 30.5, cz = 24.5
const floors = [0, 4.65, 8.74]
const rooms = [null, 'Второй ярус · Круговая галерея', 'Третий ярус · Обсерватория']
const stairs = [
  [{ x: 32.25, z: 29.5, to: 1, label: 'В галерею' }],
  [{ x: cx, z: 28.7, to: 0, label: 'В прихожую' }, { x: cx, z: 20.3, to: 2, label: 'В обсерваторию' }],
  [{ x: cx, z: 21, to: 1, label: 'В галерею' }],
]
const landing = [
  { x: 30.56, z: 29.5, yaw: Math.PI },
  { x: 29.3, z: 27.2, yaw: .18 },
  { x: 29.4, z: 22.35, yaw: Math.PI - .24 },
]
const radii = [0, 5.79, 4.68]
const bronze = '#be8742', gold = '#edbe65', iron = '#323343', oak = '#603e2b'
const chalk = '#d7c19a', rock = '#8b807a', slate = '#304457', copper = '#286363'
const tau = Math.PI * 2

/** Демо собирает всю башню, тактическая доска — только открытый ярус. */
export function createLomarTower(scene: THREE.Scene, ground: ReturnType<typeof makeSpace>, single?: 1 | 2) {
  // В острых углах между мебелью и наклонным ограждением нужны дополнительные
  // итерации, чтобы позу после шага можно было точно восстановить по заметке.
  const spaces = [ground, makeSpace(8), makeSpace(8)]
  let level = 0
  const root = new THREE.Group()
  root.name = 'lomar-tower'
  scene.add(root)
  const matrices: THREE.Matrix4[] = [], colors: THREE.Color[] = []
  const frame = new THREE.Matrix4()
  function face(angle: number, x = cx, z = cz) {
    frame.makeRotationY(angle).setPosition(x, 0, z)
  }
  function box(x: number, y: number, z: number, w: number, h: number, d: number, tint: string, angle = 0) {
    matrices.push(new THREE.Matrix4().makeRotationZ(angle).scale(new THREE.Vector3(w, h, d)).setPosition(x, y, z).premultiply(frame))
    colors.push(new THREE.Color(tint))
  }
  function mesh(shape: THREE.BufferGeometry, color: string, y: number) {
    const m = new THREE.Mesh(shape, new THREE.MeshStandardMaterial({ color, roughness: .8 }))
    m.position.set(cx, y, cz)
    m.castShadow = m.receiveShadow = true
    root.add(m)
    return m
  }
  function drum(y: number, h: number, r: number, tint: string, top = r) {
    return mesh(new THREE.CylinderGeometry(top, r, h, 32), tint, y + h / 2)
  }
  function ring(y: number, radius: number, width: number, tint: string) {
    const m = mesh(new THREE.TorusGeometry(radius, width, 6, 48), tint, y)
    m.rotation.x = Math.PI / 2
    return m
  }

  if (!single) {
    // Каменная опора начинается в скате над лабораторией. Швы в соседних
    // рядах смещены на полблока. Край не выступает в прихожую и во двор.
    drum(2.42, 2.19, 5.63, '#504b4d')
    for (let j = 0; j < 6; j++) for (let i = 0; i < 32; i++) {
      face(tau * (i + .5 * (j % 2)) / 32)
      box(0, 2.54 + j * .354, 5.61, 1.109, .342, .216, ['#ab9881', '#877c74', '#a28f78', '#95877c'][(i + 3 * j) % 4])
    }
  }
  for (const n of [1, 2]) {
    if (single && n !== single) continue
    const y = floors[n], r = radii[n], h = n === 1 ? floors[2] - y : 3.11
    const { block } = spaces[n]
    drum(y - .52, .31, r - .34, rock, r + .38)
    if (n === 2) {
      drum(y - .626, .376, radii[1] + .23, rock, radii[1] + .34)
      drum(y - .388, .065, radii[1] + .353, bronze)
      drum(y - .258, .16, radii[1] + .35, slate, r + .397)
    }
    drum(y - .235, .208, r + .4, slate)
    drum(y - .22, .051, r + .457, bronze)
    drum(y - .084, .084, r + .277, n === 1 ? '#644631' : '#ad9c84')
    if (n === 1) {
      face(0)
      for (let j = -20; j <= 20; j++) {
        const z = j * .268, length = Math.sqrt((r - .13) ** 2 - z * z) * 2
        box(0, y - .011, z, length, .027, .262, ['#94623f', '#996947', '#855e42'][Math.abs(j) % 3])
      }
      drum(y + .004, .005, 2.74, '#6d2634')
      for (const size of [2.4, 2.5, 2.69]) ring(y + .009, size, .017, bronze)
    } else {
      ring(y + .004, r - 1.06, .026, bronze)
      ring(y + .005, r - 1.19, .019, iron)
    }
    block(cx - r, cz - r, cx + r, cz + r, y, y - .2, undefined, true)
    block(cx - r, cz - r, cx + r, cz + r, y + h, y + h - .45, undefined, true)
    // Шестнадцатигранник. Каждый пролёт перекрыт клинчатой аркой,
    // через настоящий проём видны нижняя кровля, дорога и опушка.
    const count = 16, half = r * Math.tan(Math.PI / count)
    for (let i = 0; i < count; i++) {
      face(i * tau / count)
      const local = frame.clone().invert()
      block(-half - .13, r - .19, half + .13, r + .23, y + h, y, { local, world: frame.clone() })
      box(0, y + .181, r, half * 2, .362, .364, rock)
      box(0, y + .393, r, half * 2 + .073, .082, .432, chalk)
      box(0, y + .681, r, half * 2, .054, .081, bronze)
      for (let j = -2; j <= 2; j++) box(j * half * .32, y + .541, r, .032, .229, .048, iron)
      box(half, y + (h - .46) / 2, r, .342, h - .46, .451, chalk)
      box(half, y + (h - .46) / 2, r + .236, .09, h - .46, .07, slate)
      for (const a of [.13, .52, h - 1.28, h - .54]) {
        box(half, y + a, r, .492, .161, .557, rock)
        box(half, y + a + .082, r, .507, .041, .57, bronze)
      }
      box(0, y + h - .442, r, half * 2, .841, .32, '#938171')
      box(0, y + h - .65, r / 2, .14, .14, r, oak)
      if (n === 1 && i % 4 === 0) {
        box(0, y + 1.99, r, half * 2 - .24, 3.26, .234, '#7b736b')
        for (const s of [-1, 1]) {
          box(0, y + 2.084, r + s * .129, 1.01, 2.31, .035, copper)
          box(0, y + 2.224, r + s * .158, .489, .489, .044, bronze, Math.PI / 4)
          box(0, y + 2.224, r + s * .181, .326, .326, .023, slate, Math.PI / 4)
        }
      }
      const arch = half - .148
      for (let j = -5; j <= 5; j++) {
        const a = j * Math.PI / 11
        box(Math.sin(a) * arch, y + h - 1.39 + Math.cos(a) * arch, r,
          arch * .313, j === 0 ? .349 : .239, .443, j === 0 ? bronze : chalk, -a)
      }
      for (const s of [-1, 1]) {
        box(s * (half - .304), y + h - 1.02, r, .332, .54, .359, rock)
        box(s * (half - .384), y + h - .882, r, .503, .315, .34, rock)
      }
      // Лучи розы ветров, врезанные в пол.
      if (n === 2) box(0, y + .004, 2.04, i % 2 ? .043 : .102, .009, i % 2 ? 1.45 : 2.18, i % 2 ? iron : bronze)
      else box(0, y + .012, 2.067, .263, .013, .263, bronze, 0)
    }
    if (n === 2) {
      block(cx - 1.04, cz - 1.04, cx + 1.04, cz + 1.04, y + 2.43, y)
      drum(y + .013, .164, 1.247, slate)
      drum(y + .178, .059, 1.153, bronze)
      drum(y + .236, .451, .726, rock, .511)
      drum(y + .687, .092, .814, gold)
      const globe = mesh(new THREE.IcosahedronGeometry(.51, 3), '#315474', y + 1.489)
      globe.material.metalness = .36
      for (let i = 0; i < 4; i++) {
        const m = ring(y + 1.489, .642 + .064 * i, .034, i % 2 ? gold : bronze)
        m.rotation.set(i * .54, .47 + i * .73, .22)
      }
      for (let j = -2; j <= 2; j++) {
        ring(y + 1.489 + j * .183, Math.sqrt(.511 ** 2 - (j * .183) ** 2), .008, gold)
      }
    } else {
      // Стол для чтения в центре галереи. Слева стопка книг, справа
      // свечи на подставке и раскрытый фолиант на кожаной подложке.
      block(cx - 1.14, cz - .63, cx + 1.14, cz + .63, y + 1.17, y)
      face(0)
      for (const s of [-1, 1]) for (const t of [-1, 1]) {
        box(s * .93, y + .273, t * .432, .127, .546, .127, oak)
        box(s * .93, y + .065, t * .432, .163, .09, .163, bronze)
      }
      box(0, y + .565, 0, 2.28, .103, 1.26, oak)
      box(0, y + .593, 0, 2.288, .018, 1.268, bronze)
      box(0, y + .63, .231, .88, .024, .572, copper)
      for (const s of [-1, 1]) {
        box(.2 * s, y + .674, .231, .397, .066, .479, '#ead5ae', -.082 * s)
        for (let j = 0; j < 11; j++) {
          box(.2 * s, y + .708, .054 + j * .035, j % 4 ? .292 : .194, .003, .008, oak, -.082 * s)
        }
      }
      for (let j = 0; j < 5; j++) {
        face(j % 2 ? -.15 : .22, cx - .732, cz - .135)
        box(0, y + .66 + j * .081, 0, .404, .08, .516, [slate, copper, '#8e3f2a'][j % 3])
        box(0, y + .66 + j * .081, .012, .378, .047, .504, chalk)
      }
      face(0)
      box(.754, y + .644, -.096, .433, .056, .253, bronze)
      for (let j = -1; j <= 1; j++) {
        const h = .232 + .083 * (j + 1)
        box(.754 + j * .14, y + .672 + h / 2, -.096, .078, h, .078, '#ebd5ad')
        box(.754 + j * .14, y + .692 + h, -.096, .009, .04, .009, iron)
      }
    }
    // Книжные секции на галерее занимают только два боковых пролёта.
    if (n === 1) for (const s of [-1, 1]) {
      face(s * Math.PI / 2)
      block(-1.04, r - .607, 1.04, r - .238, y + 1.87, y, { world: frame.clone(), local: frame.clone().invert() })
      box(0, y + .932, r - .261, 2.08, 1.864, .105, oak)
      for (const t of [-1, 1]) box(t, y + .938, r - .427, .1, 1.876, .346, oak)
      for (let j = 0; j <= 5; j++) {
        box(0, y + .101 + j * .351, r - .416, 2.132, .066, .389, oak)
        if (j === 5) continue
        for (let k = -9; k <= 9; k++) {
          const key = k + 9 + j * 7
          const size = .199 + (key * 7 % 13) * .006
          box(k * .099, y + .134 + j * .351 + size / 2, r - .454, .09, size, .216,
            [copper, '#79332d', slate, '#975838', '#54532a'][key % 5])
          box(k * .099, y + .18 + j * .351, r - .565, .086, .013, .01, bronze)
        }
      }
    }
  }

  // Направление лестницы видно по ступеням и перилам у каждой площадки.
  for (const [n, points] of stairs.entries()) for (const { x, z, to } of points) {
    if (single && n !== single) continue
    const y = floors[n], up = to > n, r = n ? .661 : .595
    // У верхнего люка до парапета остаётся меньше диаметра героя.
    const back = n === 2 ? cz - radii[n] : z - r
    const shaft = up ? (n ? 3.64 : 2.2) : .746
    spaces[n].block(x - r, back, x + r, z + r, y + shaft, y)
    face(0, x, z)
    box(0, y + .033, 0, r * 2, .066, r * 2, iron)
    box(0, y + shaft / 2, 0, .156, shaft, .156, bronze)
    if (up) for (let i = 0; i < (n ? 31 : 17); i++) {
      face(i * .37 - Math.PI / 2, x, z)
      const h = y + .113 + i * .116
      box(0, h, r * .52, .235, .093, r, i % 2 ? oak : '#89624a')
      box(0, h + .26, r, .028, .52, .031, iron)
      box(0, h + .554, r, .301, .061, .082, bronze, .445)
    }
    else for (let i = 0; i < 11; i++) {
      face(i * .39 - Math.PI / 2, x, z)
      box(0, y + .323, r, .047, .646, .047, iron)
      box(0, y + .651, r, .283, .067, .092, bronze)
      box(0, y + .076, r * .52, .24, .083, r, oak)
    }
  }

  if (!single) {
    // Многоскатный колпак с медными обручами и навершием.
    drum(11.57, .284, 5.22, rock, 5.45)
    drum(11.83, .123, 5.46, bronze)
    for (let i = 0; i < 7; i++) {
      const r = 5.63 - .713 * i
      drum(11.936 + i * .584, .637, r, i % 2 ? '#264e55' : copper, r - .859)
    }
    drum(16.014, 1.64, .639, slate, .039)
    ring(16.017, .604, .084, bronze)
    mesh(new THREE.SphereGeometry(.24, 16, 8), gold, 17.564)
    ring(18.047, .379, .056, gold).rotation.x = 0
    drum(17.767, 1.078, .052, bronze, .009)
    // Приметы входа в башню видны издалека и не сужают проход.
    face(0, cx, 35)
    for (const s of [-1, 1]) {
      box(s * .676, .924, .144, .247, 1.848, .24, chalk)
      for (const y of [.103, 1.467, 1.833]) box(s * .676, y, .151, .316, .141, .272, slate)
      box(s * 1.437, 1.319, .14, .44, 1.408, .092, copper)
      for (const t of [-1, 1]) box(s * 1.437 + t * .167, 1.315, .194, .021, 1.39, .027, bronze)
      box(s * 1.437, 1.426, .192, .197, .197, .042, gold, .785)
    }
    box(0, 1.917, .154, 1.938, .212, .384, rock)
    box(0, 2.053, .154, 2.09, .085, .442, bronze)
  }
  const details = new THREE.InstancedMesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial(), matrices.length)
  matrices.forEach((m, i) => { details.setMatrixAt(i, m); details.setColorAt(i, colors[i]) })
  details.castShadow = details.receiveShadow = true
  root.add(details)

  if (single) root.position.y = -floors[single]

  function near(p: THREE.Vector3) {
    if (!level && p.x >= 33) return
    return stairs[level].find(s => Math.hypot(s.x - p.x, s.z - p.z) < 1.59)
  }
  function travel(p: THREE.Vector3) {
    const point = near(p)
    if (!point) return
    const next = point.to === 1 && level === 2 ? { x: cx, z: 21.95, yaw: Math.PI } : landing[point.to]
    if (!spaces[point.to].canStand(next.x, next.z, floors[point.to])) return
    level = point.to
    p.set(next.x, floors[level], next.z)
    return next
  }
  return {
    near, travel, stairs: () => stairs[level], space: () => spaces[level], level: () => level,
    height: () => level ? floors[level] : null, room: () => rooms[level],
    restore(next = 0) {
      if (!Number.isInteger(next) || next < 0 || next >= floors.length) return false
      level = next
      return true
    },
    free: (x: number, z: number) => Math.hypot(x - cx, z - cz) < radii[level] && spaces[level].canStand(x, z, floors[level]),
  }
}
