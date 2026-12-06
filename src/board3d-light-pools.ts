import * as THREE from 'three'

import { lightSourcesOf, lightSourceVisibilityFor, type LightSource } from './board-lighting'
import { zoneDarkness } from './board3d-graphics'
import { createTerrainSurfaceGeometry } from './board3d-terrain'
import { indoorLightCells, zoneOfCell } from './board-render'
import { cellAt, cellIndex, passableAt, revealedAt } from './tactical-map-client'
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
  /** Огонь: цвет, непрозрачность центра днём и в полной тьме, доля радиуса. */
  fire: { color: '255,158,74', alpha: [.05, .24] as const, reach: .85 },
  /** Окно: центр пятна вдоль луча (клеток), радиус, непрозрачность. */
  window: { color: '255,232,196', pools: [[.5, 1, .1], [1.25, 1.2, .065], [2, 1, .03]] as ReadonlyArray<readonly [number, number, number]> },
} as const

type PoolContext = Pick<CanvasRenderingContext2D, 'save' | 'restore' | 'beginPath' | 'rect' | 'clip' | 'fillRect' | 'createRadialGradient'>
  & { fillStyle: CanvasRenderingContext2D['fillStyle']; globalCompositeOperation: GlobalCompositeOperation }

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
  const { fire, window: daylight } = BOARD3D_LIGHT_POOLS
  let drawn = 0
  context.globalCompositeOperation = 'lighter'
  for (const source of lightSourcesOf(map)) {
    context.save()
    if (!clipToVisibility(context, map, source, scale)) { context.restore(); continue }
    if (source.warm) {
      const dark = sourceDarkness(map, source, darkness)
      const alpha = fire.alpha[0] + (fire.alpha[1] - fire.alpha[0]) * dark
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
      for (const [along, radius, alpha] of daylight.pools) {
        const centerX = startX + dx * along * scale, centerY = startY + dy * along * scale
        const glow = context.createRadialGradient(centerX, centerY, 0, centerX, centerY, radius * scale)
        glow.addColorStop(0, `rgba(${daylight.color},${alpha})`)
        glow.addColorStop(.45, `rgba(${daylight.color},${alpha * .55})`)
        glow.addColorStop(1, `rgba(${daylight.color},0)`)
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

/** Поверхность световых пятен карты или `null`, если светить нечему. */
export function createLightPools3D(map: TacticalMap, { darkness = 0 }: { darkness?: number } = {}) {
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
