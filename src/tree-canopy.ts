/**
 * Кроны деревьев на 2D-доске (волна «карты по образцам владельца»).
 *
 * Вид модели сверху давал у сосны и ели плоскую яркую «звёздочку», у дуба и
 * берёзы — наклейку без объёма. На нарисованной карте дерево — шапка из клубов
 * листвы: тёмный испод, свет с северо-запада, мягкая тень на земле к
 * юго-востоку; хвойное — ярусы лап, каждый со своей тенью на нижнем. Рисунок
 * выводится из зерна по месту предмета и не дрожит между кадрами. След,
 * проходимость и 3D-модель не меняются — это только рисунок доски.
 */

import type { BoardContext2D } from './board-render'
import { terrainNoise } from './terrain-marks'

export type TreeCanopyKind = 'oak' | 'birch' | 'pine' | 'spruce'

/** Живые деревья, чью крону рисует `paintTreeCanopy`; сухое дерево и пень — прежним рисунком. */
export const TREE_CANOPY_PROPS: Readonly<Record<string, TreeCanopyKind>> = Object.freeze({
  tree_oak: 'oak',
  tree_birch: 'birch',
  tree_pine: 'pine',
  tree_spruce: 'spruce',
})

type CanopyLook = {
  /** Контур и глубокая тень между клубами. */
  ink: string
  /** Испод кроны. */
  deep: string
  mid: string
  light: string
  /** Блик на освещённых листьях. */
  glint: string
  /** Радиус кроны в долях полуразмера рисунка предмета: крона нависает над следом. */
  reach: number
}

type LeafLook = CanopyLook & { ring: number; core: number; clump: number; leaves: number }
type ConiferLook = CanopyLook & { tiers: number; boughs: number; width: number; step: number }

/**
 * Вид пород. Дуб — крупные плотные клубы, берёза — мельче, светлее и желтее;
 * сосна — три яруса редких лап, ель — четыре яруса частых, с синевой.
 * `leaves` — мазков листвы на клуб, `boughs` — лап в ярусе.
 */
export const TREE_CANOPY_LOOKS: { readonly oak: LeafLook; readonly birch: LeafLook; readonly pine: ConiferLook; readonly spruce: ConiferLook } = Object.freeze({
  oak: { ink: '#13200e', deep: '#1f3716', mid: '#3f6a25', light: '#6f9c3a', glint: '#a7c75c', reach: 1.16, ring: 7, core: 3, clump: .36, leaves: 9 },
  birch: { ink: '#1a2a12', deep: '#2f4d1b', mid: '#5d8a2e', light: '#96bd49', glint: '#cfe07c', reach: 1.45, ring: 8, core: 4, clump: .3, leaves: 7 },
  pine: { ink: '#0f1c0d', deep: '#1b3a1e', mid: '#34622b', light: '#5d8f3a', glint: '#a9c96c', reach: 1.1, tiers: 3, boughs: 8, width: 1.8, step: .27 },
  spruce: { ink: '#0c1a12', deep: '#173426', mid: '#2b5b3a', light: '#48814b', glint: '#96c08a', reach: 1.12, tiers: 4, boughs: 10, width: 2, step: .2 },
})

/** Тень кроны на земле: смещение к юго-востоку и размах, в долях радиуса кроны. */
export const TREE_CANOPY_SHADOW = Object.freeze({ dx: .22, dy: .27, reach: 1.1, alpha: .5 })

const TAU = Math.PI * 2

/** Радиус кроны в точках по полуразмерам рисунка предмета. */
export function treeCanopyRadius(kind: TreeCanopyKind, box: { hw: number; hh: number }) {
  return Math.max(1, Math.max(box.hw, box.hh) * TREE_CANOPY_LOOKS[kind].reach)
}

function channels(color: string): [number, number, number] {
  const value = Number.parseInt(color.slice(1), 16)
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255]
}

/** Смесь двух цветов `#rrggbb`; итог — тоже `#rrggbb`, его можно смешивать дальше. */
function mix(from: string, to: string, share: number) {
  const a = channels(from), b = channels(to)
  const t = Math.max(0, Math.min(1, share))
  return `#${a.map((value, index) => Math.round(value + (b[index] - value) * t).toString(16).padStart(2, '0')).join('')}`
}

function withAlpha(color: string, alpha: number) {
  return `rgba(${channels(color).join(',')},${alpha})`
}

function disc(context: BoardContext2D, x: number, y: number, radius: number) {
  context.beginPath()
  context.arc(x, y, Math.max(.01, radius), 0, TAU)
  context.fill()
}

/** Мягкая тень кроны на земле; без градиента холста — три диска убывающей плотности. */
function groundShadow(context: BoardContext2D, radius: number, lift: number) {
  const x = radius * TREE_CANOPY_SHADOW.dx * lift, y = radius * TREE_CANOPY_SHADOW.dy * lift
  const reach = radius * TREE_CANOPY_SHADOW.reach
  if (typeof context.createRadialGradient === 'function') {
    const shade = context.createRadialGradient(x, y, reach * .2, x, y, reach)
    shade.addColorStop(0, withAlpha('#070d05', TREE_CANOPY_SHADOW.alpha))
    shade.addColorStop(.7, withAlpha('#070d05', TREE_CANOPY_SHADOW.alpha * .72))
    shade.addColorStop(1, withAlpha('#070d05', 0))
    context.fillStyle = shade
    disc(context, x, y, reach)
    return
  }
  context.fillStyle = '#070d05'
  for (const [share, weight] of [[1, .3], [.86, .34], [.7, .36]] as const) {
    context.globalAlpha = TREE_CANOPY_SHADOW.alpha * weight
    disc(context, x, y, reach * share)
  }
  context.globalAlpha = 1
}

type Clump = { x: number; y: number; r: number }

/**
 * Один клуб листвы: тёмная кромка, испод и свет с северо-запада. `lit` — доля
 * света 0…1: клубы к юго-востоку кроны уходят в испод. Из тех же клубов собран
 * и массив чащи у края карты (`drawThicketEdges`), поэтому отдельное дерево и
 * чаща — одной руки.
 */
export function paintCanopyClump(context: BoardContext2D, x: number, y: number, r: number, kind: 'oak' | 'birch', lit: number, rim = 0) {
  const look = TREE_CANOPY_LOOKS[kind]
  const share = Math.max(0, Math.min(1, lit))
  if (rim > 0) {
    context.fillStyle = look.ink
    disc(context, x, y, r + rim)
    context.fillStyle = look.deep
    disc(context, x, y, r)
  }
  const crest = mix(look.mid, look.light, .25 + .75 * share)
  const body = mix(look.deep, look.mid, .4 + .6 * share)
  if (typeof context.createRadialGradient === 'function') {
    const glow = context.createRadialGradient(x - r * .3, y - r * .34, r * .06, x, y, r)
    glow.addColorStop(0, crest)
    glow.addColorStop(.58, body)
    glow.addColorStop(1, withAlpha(look.deep, 0))
    context.fillStyle = glow
    disc(context, x, y, r)
    return
  }
  context.fillStyle = body
  context.globalAlpha = .7
  disc(context, x - r * .1, y - r * .12, r * .78)
  context.globalAlpha = 1
}

/** Клубы лиственной кроны: кольцо по краю, ядро и макушка. Ни один не выходит за радиус кроны. */
export function leafCanopyClumps(kind: 'oak' | 'birch', radius: number, seed: number): Clump[] {
  const look = TREE_CANOPY_LOOKS[kind]
  const n = (salt: number) => terrainNoise(seed * 97.3 + salt)
  const turn = n(1) * TAU
  const clumps: Clump[] = []
  for (let index = 0; index < look.ring; index += 1) {
    const angle = turn + ((index + (n(10 + index) - .5) * .6) / look.ring) * TAU
    const along = radius * (.46 + .16 * n(30 + index))
    const r = Math.min(radius - along, radius * (look.clump + .1 * n(50 + index)))
    clumps.push({ x: Math.cos(angle) * along, y: Math.sin(angle) * along, r })
  }
  for (let index = 0; index < look.core; index += 1) {
    const angle = turn * 1.7 + ((index + (n(70 + index) - .5) * .5) / look.core) * TAU
    const along = radius * (.16 + .1 * n(80 + index))
    clumps.push({ x: Math.cos(angle) * along, y: Math.sin(angle) * along, r: radius * (look.clump + .05) })
  }
  // Макушка смещена к свету: самый светлый клуб лежит не в центре.
  clumps.push({ x: -radius * .06, y: -radius * .08, r: radius * look.clump * .92 })
  return clumps
}

function paintLeafCanopy(context: BoardContext2D, radius: number, seed: number, kind: 'oak' | 'birch', detail: boolean) {
  const look = TREE_CANOPY_LOOKS[kind]
  const n = (salt: number) => terrainNoise(seed * 97.3 + salt)
  const clumps = leafCanopyClumps(kind, radius, seed)
  const rim = Math.max(1, radius * .026)
  // Контур и испод: объединение клубов даёт неровный край кроны.
  context.fillStyle = look.ink
  for (const clump of clumps) disc(context, clump.x, clump.y, clump.r + rim)
  context.fillStyle = look.deep
  for (const clump of clumps) disc(context, clump.x, clump.y, clump.r)
  // Клубы: дальние от света — первыми, кольцо раньше ядра, макушка последней.
  const ringCount = look.ring
  const order = [
    ...clumps.slice(0, ringCount).sort((left, right) => (right.x + right.y) - (left.x + left.y)),
    ...clumps.slice(ringCount),
  ]
  // Освещённость клуба: северо-западные светлее, юго-восточные уходят в испод.
  for (const clump of order) paintCanopyClump(context, clump.x, clump.y, clump.r, kind, .5 - (clump.x + clump.y) / (radius * 1.5))
  if (!detail) return
  // Листва: мелкие мазки по клубам — светлые на стороне света, тёмные в тени.
  // Россыпь по всей кроне читалась горошком, а не листьями.
  clumps.forEach((clump, at) => {
    for (let index = 0; index < look.leaves; index += 1) {
      const salt = at * 53 + index * 7
      const sunny = index % 3 !== 2
      // Свет с северо-запада: светлые мазки — веером вокруг этого направления.
      const angle = (sunny ? -Math.PI * .75 : Math.PI * .25) + (n(200 + salt) - .5) * Math.PI * 1.1
      const along = clump.r * (.2 + .62 * n(300 + salt))
      const x = clump.x + Math.cos(angle) * along, y = clump.y + Math.sin(angle) * along
      const size = radius * (.016 + .02 * n(500 + salt))
      const turn = n(600 + salt) * TAU
      context.fillStyle = sunny ? mix(look.light, look.glint, n(400 + salt)) : look.ink
      context.globalAlpha = sunny ? .3 + .3 * n(700 + salt) : .22 + .2 * n(700 + salt)
      disc(context, x, y, size)
      disc(context, x + Math.cos(turn) * size * 1.1, y + Math.sin(turn) * size * 1.1, size * .8)
      disc(context, x + Math.cos(turn + 2.2) * size, y + Math.sin(turn + 2.2) * size, size * .7)
    }
  })
  context.globalAlpha = 1
}

type Bough = { angle: number; length: number; width: number }

/** Лапы одного яруса хвойного: неровный веер, длина и поворот — из зерна. */
export function coniferTierBoughs(kind: 'pine' | 'spruce', radius: number, seed: number, tier: number): Bough[] {
  const look = TREE_CANOPY_LOOKS[kind]
  const n = (salt: number) => terrainNoise(seed * 97.3 + salt)
  const r = radius * (1 - tier * look.step)
  const turn = n(1) * TAU + tier * (Math.PI / look.boughs) + (n(20 + tier) - .5) * .4
  return Array.from({ length: look.boughs }, (_, index) => ({
    angle: turn + ((index + (n(40 + tier * 31 + index) - .5) * .45) / look.boughs) * TAU,
    length: r * (.8 + .2 * n(60 + tier * 31 + index)),
    width: r * Math.sin(Math.PI / look.boughs) * look.width * (.85 + .3 * n(80 + tier * 31 + index)),
  }))
}

function paintConiferCanopy(context: BoardContext2D, radius: number, seed: number, kind: 'pine' | 'spruce', detail: boolean) {
  const look = TREE_CANOPY_LOOKS[kind]
  // Лапа — вытянутый лист: узкая у ствола, широкая в первой трети, острая к концу.
  const trace = (item: Bough, ox: number, oy: number, scale: number) => {
    const ax = Math.cos(item.angle), ay = Math.sin(item.angle)
    const point = (along: number, side: number): [number, number] => [
      ox + (ax * along * item.length - ay * side * item.width) * scale,
      oy + (ay * along * item.length + ax * side * item.width) * scale,
    ]
    const outline: Array<[number, number]> = [
      point(.04, .1), point(.22, .46), point(.4, .5), point(.62, .36), point(.84, .16), point(1, 0),
      point(.84, -.16), point(.62, -.36), point(.4, -.5), point(.22, -.46), point(.04, -.1),
    ]
    outline.forEach(([x, y], index) => { if (index) context.lineTo(x, y); else context.moveTo(x, y) })
    context.closePath()
  }
  const bough = (item: Bough, ox: number, oy: number, scale: number) => {
    context.beginPath()
    trace(item, ox, oy, scale)
    context.fill()
  }
  for (let tier = 0; tier < look.tiers; tier += 1) {
    const boughs = coniferTierBoughs(kind, radius, seed, tier)
    const r = radius * (1 - tier * look.step)
    const height = look.tiers > 1 ? tier / (look.tiers - 1) : 1
    // Нижний ярус обведён контуром; верхние бросают тень на нижний — отсюда высота.
    // Тень яруса — один контур на все лапы: внахлёст она не чернеет.
    context.fillStyle = look.ink
    context.globalAlpha = tier ? .55 : 1
    const drop = tier ? r * .13 : 0
    context.beginPath()
    for (const item of boughs) trace(item, drop * .8, drop, tier ? 1 : 1.05)
    context.fill()
    context.globalAlpha = 1
    // Тело яруса у ствола сплошное: между лапами не просвечивает нижняя тень.
    context.fillStyle = mix(look.deep, look.mid, .15 + .55 * height)
    disc(context, 0, 0, r * .46)
    // Лапы к свету светлее, к юго-востоку — в тени; верхние ярусы светлее нижних.
    const ordered = [...boughs].sort((left, right) => (Math.cos(right.angle) + Math.sin(right.angle)) - (Math.cos(left.angle) + Math.sin(left.angle)))
    for (const item of ordered) {
      const lit = Math.max(0, Math.min(1, .5 - (Math.cos(item.angle) + Math.sin(item.angle)) * .36))
      context.fillStyle = mix(mix(look.deep, look.mid, .1 + .5 * height), mix(look.mid, look.light, .65 * height), lit)
      bough(item, 0, 0, 1)
      // Конец лапы светлее: молодая хвоя.
      context.fillStyle = mix(look.mid, look.light, .4 + .6 * lit)
      context.globalAlpha = .2 + .35 * lit * (.4 + .6 * height)
      const ax = Math.cos(item.angle), ay = Math.sin(item.angle)
      bough({ ...item, length: item.length * .42, width: item.width * .6 }, ax * item.length * .56, ay * item.length * .56, 1)
      context.globalAlpha = 1
    }
    if (!detail) continue
    // Хребет лапы: тёмная черта от ствола к концу.
    context.lineCap = 'round'
    context.strokeStyle = look.ink
    context.globalAlpha = .32
    context.lineWidth = Math.max(1, radius * .016)
    context.beginPath()
    for (const item of boughs) {
      const ax = Math.cos(item.angle), ay = Math.sin(item.angle)
      context.moveTo(ax * item.length * .34, ay * item.length * .34)
      context.lineTo(ax * item.length * .82, ay * item.length * .82)
    }
    context.stroke()
    context.globalAlpha = 1
  }
  // Верхушка — светлая точка, смещённая к свету.
  context.fillStyle = look.light
  disc(context, -radius * .02, -radius * .03, radius * .09)
  context.fillStyle = look.glint
  context.globalAlpha = .8
  disc(context, -radius * .04, -radius * .05, radius * .045)
  context.globalAlpha = 1
}

/**
 * Крона дерева вокруг начала координат, радиусом `radius` точек. Контекст не
 * должен быть повёрнут: свет у доски один, с северо-запада. `detail` — мелкая
 * листва и хребты лап; на общем плане их не видно, и они не рисуются.
 */
export function paintTreeCanopy(context: BoardContext2D, radius: number, seed: number, kind: TreeCanopyKind, detail = true) {
  // Хвойное выше лиственного: его тень на земле уходит дальше.
  groundShadow(context, radius, kind === 'pine' || kind === 'spruce' ? 1.25 : 1)
  if (kind === 'oak' || kind === 'birch') paintLeafCanopy(context, radius, seed, kind, detail)
  else paintConiferCanopy(context, radius, seed, kind, detail)
}
