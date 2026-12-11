import * as THREE from 'three'

import { lightSourcesOf, lightSourceVisibilityFor, type LightSource } from './board-lighting'
import { zoneDarkness } from './board3d-graphics'
import { createTerrainSurfaceGeometry, terrainHeightAt } from './board3d-terrain'
import { themeSolidKind } from './board3d-landscape'
import { indoorLightCells, propDrawingFor, zoneOfCell } from './board-render'
import { cellAt, cellIndex, edgeBetween, passableAt, revealedAt } from './tactical-map-client'
import type { TacticalMap } from './types'

/**
 * Световые пятна на полу 3D-доски: тёплые лужи у огня и дневной свет окон
 * (образцы владельца «убежище в горе» и «школа магии»).
 *
 * Точечных огней в сцене не больше восьми, и пол у остальных огней оставался
 * тёмным, а окна в 3D не светили вовсе. Пятна считаются по тем же данным, что и
 * свет 2D-доски (`lightSourcesOf` и маска видимости источника: стена и закрытая
 * дверь свет держат), рисуются один раз в текстуру карты и лежат над полом
 * прозрачной поверхностью с аддитивным смешиванием — пол светлеет, фактура
 * остаётся. Своих шейдеров и источников света нет; на кадр это одна отрисовка.
 */
export const BOARD3D_LIGHT_POOLS = {
  pixelsPerCell: 16,
  maxSide: 2048,
  lift: .03,
  /**
   * Огонь: цвет, непрозрачность центра днём и в полной тьме, доля радиуса.
   * `builtAlpha` — в постройках и склепах: пол из светлой кладки и досок под
   * полной силой пятна светлел и выцветал, а тёмной породе пещеры она нужна.
   */
  fire: { color: '255,158,74', alpha: [.05, .24] as const, builtAlpha: [.04, .17] as const, reach: .85 },
  /**
   * Окно: центр пятна вдоль луча (клеток), радиус, непрозрачность. Пятно
   * небольшое и насыщенно-тёплое: светлое и широкое пятно с лучом ложилось
   * на дневной интерьер белёсой дымкой — паркет и плитка теряли цвет и
   * контраст. `shaft` — тонкий луч из окна на пол: высота верха в долях
   * стены, полуширина у окна и у пола, длина до пола в клетках,
   * непрозрачность у окна и у пола.
   */
  window: {
    color: '255,178,96',
    pools: [[.6, .78, .17], [1.35, .95, .08]] as ReadonlyArray<readonly [number, number, number]>,
    shaft: { top: .78, nearHalf: .16, farHalf: .22, length: 1.4, alpha: [.08, 0] as const, color: '#ffd29a' },
  },
  /**
   * Высокие окна храма (образец «школа магии»): стена у окна закрывает пол
   * сразу за проёмом, и малое пятно обычного окна на общем плане не видно.
   * У храма от окна в зал ложится длинная полоса света (как косой луч на
   * полу образца): у проёма тёплая и плотная, дальше подкрашена цветом витража
   * — по очереди золотым, розовым и синим — и гаснет к концу. Обычные дома
   * этого не получают: дымка на их дневном полу вернулась бы.
   */
  temple: {
    theme: /temple|church|chapel|cathedral|abbey|monaster|sanctuar|храм|церк|часовн|собор|монаст|святилищ|аббат/iu,
    pools: [[.75, .95, .16]] as ReadonlyArray<readonly [number, number, number]>,
    /**
     * Полоса на полу: длина вдоль луча (клеток), полуширина у окна и в конце,
     * снос конца вбок (солнце светит наискось, у всех окон в одну сторону),
     * непрозрачность у окна и в середине, цвета витража по очереди окон.
     */
    beam: { length: 3.8, nearHalf: .32, farHalf: .8, skew: .55, alpha: [.42, .26] as const, colors: ['255,190,90', '255,112,152', '112,152,255'] as const },
    shaft: { top: .92, nearHalf: .2, farHalf: .36, length: 2.6, alpha: [.13, .015] as const, color: '#ffd9a6' },
  },
} as const

/** Окна этой карты — высокие окна храма. */
export function templeWindows(map: TacticalMap) {
  return BOARD3D_LIGHT_POOLS.temple.theme.test(map.theme ?? '')
}

type PoolContext = Pick<CanvasRenderingContext2D, 'save' | 'restore' | 'beginPath' | 'rect' | 'clip' | 'fillRect' | 'createRadialGradient'>
  & Partial<Pick<CanvasRenderingContext2D, 'createLinearGradient' | 'moveTo' | 'lineTo' | 'closePath' | 'fill'>>
  & { fillStyle: CanvasRenderingContext2D['fillStyle']; globalCompositeOperation: GlobalCompositeOperation }

/** Косая полоса света храмового окна на полу (в пикселях текстуры пятен). */
function drawTempleBeam(context: PoolContext, startX: number, startY: number, dx: number, dy: number, scale: number, index: number) {
  const { beam } = BOARD3D_LIGHT_POOLS.temple
  if (!context.createLinearGradient || !context.moveTo || !context.lineTo || !context.fill) return false
  // Поперёк луча; снос — всегда к одной стороне света, а не «влево от окна».
  const [px, py] = [Math.abs(dy), Math.abs(dx)]
  const endX = startX + (dx * beam.length + px * beam.skew) * scale
  const endY = startY + (dy * beam.length + py * beam.skew) * scale
  const color = beam.colors[index % beam.colors.length]
  const glow = context.createLinearGradient(startX, startY, endX, endY)
  glow.addColorStop(0, `rgba(255,222,160,${beam.alpha[0]})`)
  glow.addColorStop(.45, `rgba(${color},${beam.alpha[1]})`)
  glow.addColorStop(1, `rgba(${color},0)`)
  context.beginPath()
  context.moveTo(startX + px * beam.nearHalf * scale, startY + py * beam.nearHalf * scale)
  context.lineTo(endX + px * beam.farHalf * scale, endY + py * beam.farHalf * scale)
  context.lineTo(endX - px * beam.farHalf * scale, endY - py * beam.farHalf * scale)
  context.lineTo(startX - px * beam.nearHalf * scale, startY - py * beam.nearHalf * scale)
  context.closePath?.()
  context.fillStyle = glow
  context.fill()
  return true
}

function sourceDarkness(map: TacticalMap, source: LightSource, fallback: number) {
  const zone = zoneOfCell(map, cellAt(map, source.x, source.y))
  return zone ? zoneDarkness(zone) : fallback
}

function clipToVisibility(context: PoolContext, map: TacticalMap, source: LightSource, scale: number) {
  const visibility = lightSourceVisibilityFor(map, source)
  const accepts = indoorLightCells(map, source)
  let any = false
  context.beginPath()
  const reach = Math.ceil(source.radius) + 1
  for (let y = Math.max(0, source.y - reach); y <= Math.min(map.height - 1, source.y + reach); y += 1) {
    for (let x = Math.max(0, source.x - reach); x <= Math.min(map.width - 1, source.x + reach); x += 1) {
      const index = cellIndex(map, x, y)
      if (index < 0 || !visibility[index] || !passableAt(map, x, y) || !revealedAt(map, x, y) || (accepts && !accepts(x, y))) continue
      context.rect(x * scale, y * scale, scale, scale)
      any = true
    }
  }
  if (any) context.clip()
  return any
}

/** Рисует пятна в контекст размером `map.width × map.height` клеток по `scale` пикселей. */
export function drawLightPools(context: PoolContext, map: TacticalMap, scale: number, darkness = 0): number {
  const { fire, window: daylight, temple } = BOARD3D_LIGHT_POOLS
  const tall = templeWindows(map)
  let windows = 0
  let drawn = 0
  context.globalCompositeOperation = 'lighter'
  for (const source of lightSourcesOf(map)) {
    context.save()
    if (!clipToVisibility(context, map, source, scale)) { context.restore(); continue }
    if (source.warm) {
      const dark = sourceDarkness(map, source, darkness)
      const [low, high] = themeSolidKind(map) === 'rock' ? fire.alpha : fire.builtAlpha
      const alpha = low + (high - low) * dark
      const share = Math.min(1.15, Math.max(.45, source.strength / 130))
      const centerX = (source.x + .5) * scale, centerY = (source.y + .5) * scale
      const reach = source.radius * fire.reach * scale
      const glow = context.createRadialGradient(centerX, centerY, 0, centerX, centerY, reach)
      // Спад мягче обратного квадрата: пятно широкое и гаснет к краю радиуса
      // без кольца и без плоской заливки.
      for (const [stop, share_] of [[0, 1], [.2, .72], [.5, .3], [.8, .08], [1, 0]] as const) {
        glow.addColorStop(stop, `rgba(${fire.color},${alpha * share * share_})`)
      }
      context.fillStyle = glow
      context.fillRect(centerX - reach, centerY - reach, reach * 2, reach * 2)
    } else if (source.inward) {
      const [dx, dy] = source.inward
      const startX = (source.x + .5 - dx * .5) * scale, startY = (source.y + .5 - dy * .5) * scale
      const beam = tall && drawTempleBeam(context, startX, startY, dx, dy, scale, windows)
      windows += 1
      for (const [along, radius, alpha] of beam ? temple.pools : daylight.pools) {
        const color = daylight.color
        const centerX = startX + dx * along * scale, centerY = startY + dy * along * scale
        const glow = context.createRadialGradient(centerX, centerY, 0, centerX, centerY, radius * scale)
        glow.addColorStop(0, `rgba(${color},${alpha})`)
        glow.addColorStop(.45, `rgba(${color},${alpha * .55})`)
        glow.addColorStop(1, `rgba(${color},0)`)
        context.fillStyle = glow
        context.fillRect(centerX - radius * scale, centerY - radius * scale, radius * scale * 2, radius * scale * 2)
      }
    }
    context.restore()
    drawn += 1
  }
  context.globalCompositeOperation = 'source-over'
  return drawn
}

/**
 * Лучи окон: наклонная лента от проёма к пятну на полу, аддитивная и без
 * записи глубины. Цвет вершин несёт непрозрачность — у окна плотнее, к полу
 * гаснет. Геометрия одна на карту; `null`, если окон нет.
 */
export function createWindowShaftGeometry(map: TacticalMap, wallHeight: number): THREE.BufferGeometry | null {
  const shaft = templeWindows(map) ? BOARD3D_LIGHT_POOLS.temple.shaft : BOARD3D_LIGHT_POOLS.window.shaft
  const positions: number[] = []
  const colors: number[] = []
  const tint = new THREE.Color(shaft.color)
  for (const source of lightSourcesOf(map)) {
    if (source.warm || !source.inward || !revealedAt(map, source.x, source.y)) continue
    const [dx, dy] = source.inward
    const [px, pz] = [Math.abs(dy), Math.abs(dx)]
    const wallX = source.x + .5 - dx * .5
    const wallZ = source.y + .5 - dy * .5
    const base = terrainHeightAt(map, source.x, source.y)
    const top = base + wallHeight * shaft.top
    const floorX = wallX + dx * shaft.length
    const floorZ = wallZ + dy * shaft.length
    const quad = [
      [wallX - px * shaft.nearHalf, top, wallZ - pz * shaft.nearHalf, shaft.alpha[0]],
      [wallX + px * shaft.nearHalf, top, wallZ + pz * shaft.nearHalf, shaft.alpha[0]],
      [floorX + px * shaft.farHalf, base + .04, floorZ + pz * shaft.farHalf, shaft.alpha[1]],
      [floorX - px * shaft.farHalf, base + .04, floorZ - pz * shaft.farHalf, shaft.alpha[1]],
    ] as const
    for (const index of [0, 1, 2, 0, 2, 3]) {
      const [x, y, z, alpha] = quad[index]
      positions.push(x, y, z)
      colors.push(tint.r * alpha, tint.g * alpha, tint.b * alpha)
    }
  }
  if (!positions.length) return null
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3))
  return geometry
}

/**
 * Контактные тени 3D-доски — дешёвая подложка под GTAO, которого на общем
 * плане почти не видно: пол темнеет у основания стен и под мебелью. Одна
 * текстура на карту, обычное смешивание чёрным с прозрачностью. `wall` —
 * ширина полосы у стены (клеток) и её плотность, `prop` — запас пятна вокруг
 * следа предмета и плотность в центре, `rock` — полоса у массива скалы.
 * `interior` — ровный сумрак пола помещения по освещённости зоны: без крыши
 * пол был светел, как двор, и дневное пятно окна на светлом полу храма не
 * читалось.
 */
export const BOARD3D_CONTACT_SHADOWS = {
  interior: { bright: .03, dim: .1, dark: .18 } as Readonly<Record<string, number>>,
  wall: { reach: .42, alpha: .42 },
  rock: { reach: .5, alpha: .38 },
  prop: { grow: .18, alpha: .4 },
} as const

type ShadeContext = Pick<CanvasRenderingContext2D, 'save' | 'restore' | 'beginPath' | 'rect' | 'clip' | 'fillRect' | 'createLinearGradient' | 'createRadialGradient' | 'translate' | 'scale' | 'arc' | 'fill'>
  & { fillStyle: CanvasRenderingContext2D['fillStyle'] }

const VEGETATION_EDGE = new Set<string>(['grass', 'foliage', 'plants', 'moss'])

/** Рисует контактные тени в контекст карты по `scale` пикселей на клетку; число пятен и полос. */
export function drawContactShadows(context: ShadeContext, map: TacticalMap, scale: number): number {
  const { interior, wall, rock, prop } = BOARD3D_CONTACT_SHADOWS
  let drawn = 0
  const floorAt = (x: number, y: number) => passableAt(map, x, y) && revealedAt(map, x, y)
  for (let y = 0; y < map.height; y += 1) {
    for (let x = 0; x < map.width; x += 1) {
      const zone = floorAt(x, y) ? zoneOfCell(map, cellAt(map, x, y)) : undefined
      if (zone?.kind !== 'interior') continue
      context.fillStyle = `rgba(0,0,0,${interior[zone.lightLevel ?? 'dim'] ?? interior.dim})`
      context.fillRect(x * scale, y * scale, scale, scale)
      drawn += 1
    }
  }
  // Полоса прижата к стороне `(dx, dy)` клетки: там стена или скала.
  const band = (x: number, y: number, dx: number, dy: number, reach: number, alpha: number) => {
    const left = x * scale, top = y * scale, size = scale, depth = reach * scale
    const [x0, y0, x1, y1] = dx > 0 ? [left + size, 0, left + size - depth, 0] : dx < 0 ? [left, 0, left + depth, 0]
      : dy > 0 ? [0, top + size, 0, top + size - depth] : [0, top, 0, top + depth]
    const gradient = context.createLinearGradient(x0, y0, x1, y1)
    gradient.addColorStop(0, `rgba(0,0,0,${alpha})`)
    gradient.addColorStop(.4, `rgba(0,0,0,${alpha * .45})`)
    gradient.addColorStop(1, 'rgba(0,0,0,0)')
    context.fillStyle = gradient
    if (dx > 0) context.fillRect(left + size - depth, top, depth, size)
    else if (dx < 0) context.fillRect(left, top, depth, size)
    else if (dy > 0) context.fillRect(left, top + size - depth, size, depth)
    else context.fillRect(left, top, size, depth)
    drawn += 1
  }
  for (let y = 0; y < map.height; y += 1) {
    for (let x = 0; x < map.width; x += 1) {
      if (!floorAt(x, y)) continue
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        const kind = edgeBetween(map, x, y, x + dx, y + dy)?.kind
        if (kind === 'wall') { band(x, y, dx, dy, wall.reach, wall.alpha); continue }
        const other = cellAt(map, x + dx, y + dy)
        // Скала, а не край карты из травы и чащи: там полоса легла бы чёрной рамкой.
        if (other && !other.passable && other.surface === 'none' && !VEGETATION_EDGE.has(other.material) && revealedAt(map, x + dx, y + dy)) band(x, y, dx, dy, rock.reach, rock.alpha)
      }
    }
  }
  for (const item of map.props) {
    if (!item.footprint.length || item.mount?.kind === 'wall') continue
    if (!item.footprint.some((point) => revealedAt(map, point.x, point.y))) continue
    const drawing = propDrawingFor(item.assetId)
    if (drawing.flat || /rug|carpet|ковёр|ковер|decal|stain|blood|puddle/u.test(item.assetId)) continue
    const xs = item.footprint.map((point) => point.x), ys = item.footprint.map((point) => point.y)
    const minX = Math.min(...xs), maxX = Math.max(...xs) + 1, minY = Math.min(...ys), maxY = Math.max(...ys) + 1
    const centerX = (minX + maxX) / 2 * scale, centerY = (minY + maxY) / 2 * scale
    const radiusX = ((maxX - minX) / 2 * .78 + prop.grow) * scale, radiusY = ((maxY - minY) / 2 * .78 + prop.grow) * scale
    context.save()
    context.translate(centerX, centerY)
    context.scale(1, radiusY / radiusX)
    const blob = context.createRadialGradient(0, 0, 0, 0, 0, radiusX)
    blob.addColorStop(0, `rgba(0,0,0,${prop.alpha})`)
    blob.addColorStop(.6, `rgba(0,0,0,${prop.alpha * .6})`)
    blob.addColorStop(1, 'rgba(0,0,0,0)')
    context.fillStyle = blob
    context.beginPath()
    context.arc(0, 0, radiusX, 0, Math.PI * 2)
    context.fill()
    context.restore()
    drawn += 1
  }
  return drawn
}

/** Подложка контактных теней или `null`, если тенить нечего. */
export function createContactShadows3D(map: TacticalMap) {
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') return null
  const { pixelsPerCell, maxSide } = BOARD3D_LIGHT_POOLS
  const scale = Math.max(4, Math.min(pixelsPerCell, Math.floor(maxSide / Math.max(map.width, map.height))))
  const canvas = document.createElement('canvas')
  canvas.width = map.width * scale
  canvas.height = map.height * scale
  const context = canvas.getContext('2d')
  if (!context || !drawContactShadows(context, map, scale)) return null
  const texture = new THREE.CanvasTexture(canvas)
  texture.generateMipmaps = true
  texture.minFilter = THREE.LinearMipmapLinearFilter
  const geometry = createTerrainSurfaceGeometry(map, BOARD3D_LIGHT_POOLS.lift * .5)
  const material = new THREE.MeshBasicMaterial({
    map: texture, transparent: true, depthWrite: false, toneMapped: false,
    polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
  })
  const mesh = new THREE.Mesh(geometry, material)
  mesh.name = 'contact-shadows'
  mesh.renderOrder = 2
  return {
    mesh,
    dispose() {
      mesh.removeFromParent()
      geometry.dispose()
      material.dispose()
      texture.dispose()
    },
  }
}

/** Поверхность световых пятен карты или `null`, если светить нечему. */
export function createLightPools3D(map: TacticalMap, { darkness = 0, wallHeight = 0 }: { darkness?: number; wallHeight?: number } = {}) {
  if (typeof document === 'undefined' || !lightSourcesOf(map).length) return null
  const { pixelsPerCell, maxSide, lift } = BOARD3D_LIGHT_POOLS
  const scale = Math.max(4, Math.min(pixelsPerCell, Math.floor(maxSide / Math.max(map.width, map.height))))
  const canvas = document.createElement('canvas')
  canvas.width = map.width * scale
  canvas.height = map.height * scale
  const context = canvas.getContext('2d')
  if (!context) return null
  if (!drawLightPools(context, map, scale, darkness)) return null
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.generateMipmaps = true
  texture.minFilter = THREE.LinearMipmapLinearFilter
  const geometry = createTerrainSurfaceGeometry(map, lift)
  const material = new THREE.MeshBasicMaterial({
    map: texture, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
  })
  const mesh = new THREE.Mesh(geometry, material)
  mesh.name = 'light-pools'
  mesh.renderOrder = 3
  mesh.receiveShadow = false
  mesh.castShadow = false
  // Лучи окон — дочерний узел поверхности: добавляются и уходят вместе с ней.
  const shaftGeometry = wallHeight > 0 ? createWindowShaftGeometry(map, wallHeight) : null
  const shaftMaterial = shaftGeometry ? new THREE.MeshBasicMaterial({
    vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false, side: THREE.DoubleSide,
  }) : null
  if (shaftGeometry && shaftMaterial) {
    const shafts = new THREE.Mesh(shaftGeometry, shaftMaterial)
    shafts.name = 'window-shafts'
    shafts.renderOrder = 4
    mesh.add(shafts)
  }
  return {
    mesh,
    dispose() {
      mesh.removeFromParent()
      geometry.dispose()
      material.dispose()
      texture.dispose()
      shaftGeometry?.dispose()
      shaftMaterial?.dispose()
    },
  }
}
