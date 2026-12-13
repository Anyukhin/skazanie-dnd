import * as THREE from 'three'
import { cellExists, revealedAt } from './tactical-map-client'
import { visibleTerrainHeightRange } from './board3d-terrain'
import type { TacticalMap } from './types'

/**
 * Фигурная подставка для комнат без пейзажа. Профиль идёт по внешней
 * кромке уже существующего настила, в том числе под ровной плитой тумана.
 * Уровень дна общий, на него влияют только раскрытые перепады высот.
 */
export function createPlinthGeometry(map: TacticalMap) {
  const base = visibleTerrainHeightRange(map).min - .12
  const profile: Array<[number, number, string]> = [
    [0, base, '#725034'], [.055, base, '#ffcf7e'], [.08, base - .035, '#be8341'],
    [.08, base - .064, '#714023'], [.04, base - .09, '#321f1d'],
    [.04, base - .215, '#664031'], [.09, base - .25, '#d6a35c'],
    [.09, base - .28, '#9a5d31'], [.055, base - .32, '#311f20'],
    [.055, base - .4, '#211922'],
  ]
  const positions: number[] = [], colors: number[] = [], indices: number[] = []
  const color = new THREE.Color()
  for (let z = 0; z < map.height; z++) for (let x = 0; x < map.width; x++) {
    if (!cellExists(map, x, z)) continue
    for (const [dx, dz] of [[1, 0], [0, 1], [-1, 0], [0, -1]]) {
      if (cellExists(map, x + dx, z + dz)) continue
      // Запил на 45°: на внешнем углу оба отрезка удлиняются, на
      // внутреннем укорачиваются. На прямом стыке торец остаётся общим.
      const miter = (sign: number) => {
        const nx = x + sign * dz, nz = z - sign * dx
        if (!cellExists(map, nx, nz)) return 1
        return cellExists(map, nx + dx, nz + dz) ? -1 : 0
      }
      const start = miter(-1), end = miter(1)
      const ring = (out: number, height: number, tint: string) => {
        color.set(tint)
        const cx = x + .5 + dx * (.5 + out), cz = z + .5 + dz * (.5 + out)
        positions.push(cx - dz * (.5 + start * out), height, cz + dx * (.5 + start * out),
          cx + dz * (.5 + end * out), height, cz - dx * (.5 + end * out))
        colors.push(color.r, color.g, color.b, color.r, color.g, color.b)
      }
      const first = positions.length / 3
      // У скрытой клетки нет боковины рельефа. Закрываем просвет до нуля.
      if (!revealedAt(map, x, z)) ring(0, 0, '#4b4142')
      for (const step of profile) ring(...step)
      for (let i = first; i + 3 < positions.length / 3; i += 2) {
        indices.push(i, i + 2, i + 1, i + 1, i + 2, i + 3)
      }
    }
  }
  if (!indices.length) return null
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3))
  geometry.setIndex(indices)
  geometry.computeVertexNormals()
  return geometry
}

/**
 * В закрытом помещении сцена стоит на тёмном столе. Риски лимба и
 * древесные волокна привязаны к доске. Они не читают помещения за стеной.
 */
function drawTable(pen: CanvasRenderingContext2D, width: number, height: number, scale: number) {
  if (typeof pen.createRadialGradient !== 'function') return
  const radius = Math.min(width, height) * .49
  const patina = pen.createRadialGradient(width / 2, height / 2, .5, width / 2, height / 2, radius)
  if (!patina) return
  patina.addColorStop(0, '#46332b')
  patina.addColorStop(.52, '#3a302a')
  patina.addColorStop(1, '#21191900')
  pen.fillStyle = patina
  pen.fillRect(0, 0, width, height)
  pen.save()
  pen.globalCompositeOperation = 'source-atop'
  pen.translate(width / 2, height / 2)
  pen.rotate(-.27)
  for (let i = -radius; i < radius; i += 1.6) {
    pen.lineWidth = Math.abs(i % (scale * 2)) < 1.5 ? 1.25 : .55
    pen.strokeStyle = Math.sin(i * 171) > 0 ? '#e5c59714' : '#100e1654'
    pen.beginPath()
    pen.moveTo(-radius, i)
    const warp = Math.sin(i * .05) * 5 + Math.cos(i * 1.1) * 2
    pen.bezierCurveTo(-radius * .23, i + warp, radius * .4, i - warp, radius, i)
    pen.stroke()
  }
  pen.rotate(.27)
  pen.strokeStyle = '#d9af7148'
  for (const fraction of [.56, .576, .60, .614]) {
    pen.lineWidth = fraction === .56 ? 1.4 : .75
    pen.beginPath()
    pen.arc(0, 0, fraction * radius, 0, 2 * Math.PI)
    pen.stroke()
  }
  pen.beginPath()
  for (let i = 0; i < 180; i++) {
    const angle = Math.PI * i / 90, dx = Math.cos(angle) * radius, dy = Math.sin(angle) * radius
    const tick = i % 15 === 0 ? .66 : i % 5 === 0 ? .625 : .60
    pen.moveTo(dx * .576, dy * .576)
    pen.lineTo(dx * tick, dy * tick)
  }
  pen.stroke()
  pen.restore()
}

/** Мягкая тень под нижним ободом. Контур формирует только маска настила. */
export function plinthShadow(map: TacticalMap) {
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') return null
  const margin = Math.max(12, Math.max(map.width, map.height))
  const width = map.width + margin * 2, height = map.height + margin * 2
  const scale = Math.min(20, 768 / Math.max(width, height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.ceil(width * scale)
  canvas.height = Math.ceil(height * scale)
  const pen = canvas.getContext('2d')
  if (!pen) return null
  drawTable(pen, canvas.width, canvas.height, scale)
  pen.fillStyle = '#000'
  pen.beginPath()
  for (let z = 0; z < map.height; z++) for (let x = 0; x < map.width; x++) {
    if (cellExists(map, x, z)) pen.rect((x + margin) * scale, (z + margin) * scale, scale, scale)
  }
  pen.shadowColor = '#000'
  pen.shadowOffsetX = .18 * scale
  pen.shadowOffsetY = .16 * scale
  pen.shadowBlur = .78 * scale
  pen.fill()
  pen.shadowBlur = .22 * scale
  pen.fill()
  const geometry = new THREE.PlaneGeometry(width, height).rotateX(-Math.PI / 2)
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  const material = new THREE.MeshBasicMaterial({ map: texture, transparent: true, opacity: .8, depthWrite: false })
  const shadow = new THREE.Mesh(geometry, material)
  shadow.name = 'board-plinth-shadow'
  shadow.raycast = () => {}
  shadow.position.set(map.width / 2, visibleTerrainHeightRange(map).min - .525, map.height / 2)
  return { shadow, geometry, material, texture }
}

const VEIL_SIZE = 128
let veil: Uint8Array | undefined
let haze: Uint8Array | undefined

function veilPixels(size: number, outside = false) {
  const pixels = new Uint8Array(size * size * 4)
  let seed = 173
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 4294967296
  }
  const field = new Float32Array(size * size)
  for (const frequency of [4, 8, 16, 32, 64]) {
    const values = Float32Array.from({ length: frequency ** 2 }, random)
    const value = (x: number, y: number) => values[(y % frequency) * frequency + (x % frequency)]
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const u = x * frequency / size, v = y * frequency / size
      const i = Math.floor(u), j = Math.floor(v)
      const dx = THREE.MathUtils.smoothstep(u - i, 0, 1), dy = THREE.MathUtils.smoothstep(v - j, 0, 1)
      const row = (n: number) => THREE.MathUtils.lerp(value(i, n), value(i + 1, n), dx)
      field[y * size + x] += (THREE.MathUtils.lerp(row(j), row(j + 1), dy) - .5) * 2 / Math.sqrt(frequency)
    }
  }
  for (let i = 0; i < field.length; i++) {
    const cloud = THREE.MathUtils.smoothstep(field[i], -.48, .72)
    const grain = 3 * random()
    // Снаружи крупные матовые клубы, без синей ряби, похожей на воду.
    pixels[i * 4] = (outside ? 52 + cloud * 12 : 17 + cloud * 26) + grain
    pixels[i * 4 + 1] = (outside ? 53 + cloud * 12 : 18 + cloud * 26) + grain
    pixels[i * 4 + 2] = (outside ? 46 + cloud * 13 : 21 + cloud * 29) + grain
    pixels[i * 4 + 3] = 255
  }
  return pixels
}

/**
 * Бесшовный дымчатый узор. Фактура общая для любых карт, хранит только
 * цвет, не зависит от высот, предметов, дверей или освещения за ними.
 */
export function fogVeilTexture(outside = false) {
  const pixels = outside ? haze ??= veilPixels(VEIL_SIZE, true) : veil ??= veilPixels(VEIL_SIZE)
  const texture = new THREE.DataTexture(pixels, VEIL_SIZE, VEIL_SIZE)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping
  texture.generateMipmaps = true
  texture.minFilter = THREE.LinearMipmapLinearFilter
  texture.magFilter = THREE.LinearFilter
  texture.needsUpdate = true
  return texture
}
