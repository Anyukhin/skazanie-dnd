import * as THREE from 'three'
import { material, part, type Resources } from './board3d-prop-resources'
import { cellAt, revealedAt } from './tactical-map-client'
import type { TacticalMap } from './types'

const gold = '#e8b960'
const midnight = '#172d50'
const carmine = '#8b2336'

/** Один мотив на ковре, шёлке и витражах галереи — корона над морем. */
function medallion(pen: CanvasRenderingContext2D, x: number, y: number, radius: number) {
  pen.save()
  pen.translate(x, y)
  pen.scale(radius / 100, radius / 100)
  pen.strokeStyle = gold
  pen.lineWidth = 2
  for (let i = 0; i < 16; i++) {
    pen.rotate(Math.PI / 8)
    pen.beginPath()
    pen.moveTo(-14, -65)
    pen.quadraticCurveTo(0, -74, 0, i % 2 ? -101 : -86)
    pen.quadraticCurveTo(0, -74, 14, -65)
    pen.stroke()
  }
  for (const r of [69, 64, 59]) {
    pen.beginPath()
    pen.arc(0, 0, r, 0, Math.PI * 2)
    pen.fillStyle = midnight
    pen.fill()
    pen.stroke()
  }
  pen.fillStyle = gold
  pen.beginPath()
  pen.moveTo(-32, 4)
  for (const [px, py] of [[-43, -30], [-17, -11], [0, -42], [17, -11], [43, -30], [32, 4]]) pen.lineTo(px, py)
  pen.fill()
  pen.fillRect(-32, 8, 64, 5)
  pen.lineWidth = 4
  for (const row of [22, 32]) {
    pen.beginPath()
    pen.moveTo(-35, row)
    pen.bezierCurveTo(-15, row - 12, 12, row + 12, 35, row)
    pen.stroke()
  }
  pen.restore()
}

function textile(owned: Resources, kind: 'tapestry' | 'glass' | 'rug') {
  const key = 'gallery-' + kind
  const cached = owned.materialPool.get(key)
  if (cached) return cached
  const canvas = typeof document === 'undefined' ? null : document.createElement('canvas')
  const pen = canvas?.getContext('2d')
  const rug = kind === 'rug', glass = kind === 'glass'
  if (!canvas || !pen) return material(owned, key, glass ? midnight : carmine)
  const w = canvas.width = rug ? 768 : 384, h = canvas.height = rug ? 896 : 768
  pen.fillStyle = glass ? '#214875' : carmine
  pen.fillRect(0, 0, w, h)
  // Ромбическая раскладка свинцовой оплётки или тканого дамаста.
  for (let row = 0; row <= h / 32; row++) for (let col = row % 2; col <= w / 32; col += 2) {
    const x = col * 32, y = row * 32
    pen.beginPath()
    pen.moveTo(x, y - 32)
    pen.lineTo(x + 32, y)
    pen.lineTo(x, y + 32)
    pen.lineTo(x - 32, y)
    pen.closePath()
    pen.fillStyle = glass ? ['#6cadd0', '#577da6', '#335685', '#386694'][(row * 3 + col) % 4] : '#961f39'
    pen.fill()
    pen.strokeStyle = glass ? '#152b42' : '#69152e'
    pen.lineWidth = glass ? 5 : 1
    pen.stroke()
    pen.fillStyle = glass ? '#fac869' : '#bf5f51'
    pen.fillRect(x - 3, y - 3, 6, 6)
  }
  for (const [inset, stroke] of [[6, 8], [16, 2], [38, 36], [23, 3], [53, 3], [62, 2]]) {
    pen.strokeStyle = stroke === 36 ? midnight : gold
    pen.lineWidth = stroke
    pen.strokeRect(inset, inset, w - inset * 2, h - inset * 2)
  }
  for (const side of [0, 1]) {
    for (let x = 38; x <= w - 38; x += 32) medallion(pen, x, side ? 38 : h - 38, 15)
    for (let y = 70; y <= h - 70; y += 32) medallion(pen, side ? 38 : w - 38, y, 15)
  }
  if (rug) {
    for (const x of [137, w - 137]) for (const y of [137, h - 137]) medallion(pen, x, y, 59)
    medallion(pen, w / 2, 194, 114)
    medallion(pen, w / 2, h - 194, 114)
    pen.fillStyle = '#290d226b'
    pen.fillRect(0, 0, w, h)
    pen.fillStyle = '#ffefc822'
    for (let y = 0; y < h; y += 3) pen.fillRect(0, y, w, 1)
  } else {
    medallion(pen, w / 2, h * .4, 154)
    for (const x of [110, 192, 274]) medallion(pen, x, h * .76, 43)
  }
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.anisotropy = 4
  owned.textures.add(texture)
  return material(owned, key, '#ffffff', { map: texture, roughness: .88,
    // У плитки стиля есть смещение глубины на целый пиксель. На общем
    // плане оно больше толщины ткани. Повторяем смещение напольных декалей.
    ...(rug ? { polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -4 } : {}),
    ...(glass ? { emissive: '#caeaff', emissiveMap: texture, emissiveIntensity: 2.3 } : {}) })
}

/** Раскрой по открытым клеткам, включая старые карты с неполным обзором. */
function galleryCarpet(map: TacticalMap) {
  const vertices: number[] = [], uv: number[] = []
  for (let z = 4; z < 11; z++) for (let x = 9; x < 15; x++) {
    if (!revealedAt(map, x, z)) continue
    for (const [dx, dz] of [[0, 0], [0, 1], [1, 0], [1, 0], [0, 1], [1, 1]]) {
      vertices.push(x + dx, .019, z + dz)
      uv.push((x + dx - 9) / 6, (11 - z - dz) / 7)
    }
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3))
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
  geometry.computeVertexNormals()
  return geometry
}

function silk() {
  const geometry = new THREE.PlaneGeometry(1, 1, 32, 16)
  const points = geometry.getAttribute('position')
  for (let i = 0; i < points.count; i++) {
    const x = points.getX(i), y = points.getY(i)
    points.setZ(i, .037 * Math.sin(22 * x + y) + .019 * Math.sin(x * 35 - y))
    points.setY(i, y - (.5 - y) * .17 * (1 - 2 * Math.abs(x)))
  }
  geometry.computeVertexNormals()
  return geometry
}

/**
 * Наклонный свет через витражи. Узор берём с самого стекла и слегка
 * размываем его проекцию на пол. Проём и весь след света должны быть
 * в открытой части галереи. Скрытый за дверью зал не участвует.
 */
function stainedGlassLight(owned: Resources, parent: THREE.Group, map: TacticalMap, bays: number[][], darkness: number) {
  const panes = bays.filter(([x, z]) => {
    for (let row = z; row <= z + 4; row++) for (let col = x - 1; col <= Math.min(16, x + 2); col++) {
      const cell = cellAt(map, col, row)
      if (!cell?.revealed || cell.zone !== 'gallery') return false
    }
    return true
  })
  if (!panes.length) return
  const strength = 1 - .78 * THREE.MathUtils.smoothstep(darkness, .6, .9)
  // Рассеянный свет среднего окна достаёт до лиц и карты на столе.
  // Радиус заканчивается перед стенами боковых кабинетов.
  if (panes.some(([x]) => x === 12)) {
    const fill = new THREE.PointLight('#ffe3c3', 7 * strength, 4.85, 1.5)
    fill.name = 'gallery-bounce'
    fill.position.set(12.2, 2.85, 6.65)
    parent.add(fill)
  }
  const glass = owned.materialPool.get('gallery-glass')?.map?.image
  if (typeof HTMLCanvasElement === 'undefined' || !(glass instanceof HTMLCanvasElement)) return
  const canvas = document.createElement('canvas')
  const w = canvas.width = 192, h = canvas.height = 384
  const pen = canvas.getContext('2d')
  if (!pen) return
  pen.filter = 'blur(4px)'
  pen.drawImage(glass, 7, 7, w - 14, h - 14)
  pen.filter = 'none'
  pen.globalCompositeOperation = 'destination-in'
  const fade = pen.createLinearGradient(0, 0, 0, h)
  fade.addColorStop(0, 'transparent')
  fade.addColorStop(.21, '#ffffff94')
  fade.addColorStop(.82, '#ffffff')
  fade.addColorStop(1, 'transparent')
  pen.fillStyle = fade
  pen.fillRect(0, 0, w, h)
  const pattern = new THREE.CanvasTexture(canvas)
  pattern.colorSpace = THREE.SRGBColorSpace
  owned.textures.add(pattern)
  const floor: number[] = [], uv: number[] = [], shafts: number[] = [], colors: number[] = []
  for (const [x, z] of panes) {
    const skew = x === 16 ? .08 : 1.18
    for (const [u, v] of [[0, 0], [0, 1], [1, 0], [1, 0], [0, 1], [1, 1]]) {
      floor.push(x + (u - .5) * 1.78 + skew * (.22 + v * .78), .028, z + 1.18 + v * 3.78)
      uv.push(u, v)
    }
    // Редкие полосы света от переплёта. Поперечный спад убирает
    // жёсткий край ленты, конец луча постепенно растворяется над полом.
    for (let strip = 0; strip < 24; strip++) {
      for (const [du, t] of [[0, 0], [0, 1], [1, 0], [1, 0], [0, 1], [1, 1]]) {
        const u = (strip + du) / 24
        const power = .07 * Math.sin(Math.PI * u) ** 2 * (.68 + .32 * Math.cos(12 * Math.PI * u)) * (1 - t)
        shafts.push(x + (u - .5) * 1.64 + t * skew, 2.84 - 2.8 * t, z + .22 + 4.65 * t)
        colors.push(.4 * power, .66 * power, power)
      }
    }
  }
  const add = (name: string, positions: number[], attr: string, values: number[], options: THREE.MeshBasicMaterialParameters) => {
    const shape = new THREE.BufferGeometry()
    shape.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
    shape.setAttribute(attr, new THREE.Float32BufferAttribute(values, attr === 'uv' ? 2 : 3))
    const light = new THREE.MeshBasicMaterial({
      blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, side: THREE.DoubleSide,
      forceSinglePass: true, toneMapped: false, ...options,
    })
    const mesh = new THREE.Mesh(shape, light)
    mesh.name = name
    mesh.renderOrder = 4
    owned.geometries.add(shape)
    owned.materials.add(light)
    parent.add(mesh)
  }
  add('gallery-refraction', floor, 'uv', uv, { map: pattern, opacity: .32 * strength })
  add('gallery-rays', shafts, 'color', colors, { vertexColors: true, opacity: strength })
}

export function dressGallery(owned: Resources, parent: THREE.Group, map: TacticalMap, darkness?: number) {
  if (!map.props.some(prop => prop.id === 'war-table' && !['destroyed', 'broken', 'burned', 'toppled'].includes(prop.state))) return
  const frame = material(owned, 'gallery-oak', '#402a2b')
  const stone = material(owned, 'gallery-marble', '#86766b')
  const brass = material(owned, 'gallery-brass', '#ce984b', { metalness: .46, roughness: .44 })
  const box = () => new THREE.BoxGeometry()
  const size: [number, number, number] = [1, 1, 1]
  part(owned, parent, 'council-carpet', 'council-carpet', () => galleryCarpet(map), textile(owned, 'rug'), size, [0, 0, 0], [0, 0, 0], false)

  const windows = new THREE.Group()
  const bays: number[][] = []
  windows.name = 'gallery-windows'
  for (const [x, z] of [[8, 4], [10, 2], [12, 2], [14, 2], [16, 4]]) {
    if (!revealedAt(map, x - 1, z) || !revealedAt(map, x, z)) continue
    const bay = new THREE.Group()
    bay.name = 'gallery-bay'
    bay.position.set(x, 0, z + .08)
    const banner = x === 10 || x === 14
    if (banner) {
      const side = x < 12 ? -1 : 1
      part(owned, bay, 'reveal', 'gallery-box', box, frame, [.14, 3.2, 2], [side, 1.6, 1])
      for (const y of [.58, 1.72, 3.1]) part(owned, bay, 'fillet', 'gallery-box', box, brass, [.19, .06, 1.86], [side, y, 1])
    }
    part(owned, bay, 'panelling', 'gallery-box', box, frame, [2, 3.2, .14], [0, 1.6, 0])
    for (const y of [.22, .58, 3.1]) {
      part(owned, bay, 'cornice', 'gallery-box', box, stone, [2, .12, .23], [0, y, .06])
      part(owned, bay, 'gilt-edge', 'gallery-box', box, brass, [2, .027, .25], [0, y + .064, .06])
    }
    for (const side of [-1, 1]) {
      part(owned, bay, 'pilaster', 'gallery-box', box, stone, [.13, 3.12, .28], [side * .93, 1.56, .09])
      part(owned, bay, 'gold-leaf', 'gallery-box', box, brass, [.032, 2.4, .04], [side * .92, 1.82, .235])
    }
    if (banner) {
      part(owned, bay, 'standard', 'gallery-silk', silk, textile(owned, 'tapestry'), [1.32, 2, 1], [0, 1.89, .22])
      part(owned, bay, 'crosspiece', 'gallery-box', box, brass, [1.74, .054, .075], [0, 2.9, .21])
    } else {
      bays.push([x, z])
      part(owned, bay, 'lancet', 'gallery-window', () => new THREE.PlaneGeometry(), textile(owned, 'glass'), [1.65, 2.28, 1], [0, 1.84, .09])
      for (const side of [-1, 1]) {
        part(owned, bay, 'mullion', 'gallery-box', box, frame, [.05, 2.29, .13], [side * .46, 1.84, .14])
        part(owned, bay, 'tracery', 'gallery-arch', () => new THREE.TubeGeometry(new THREE.QuadraticBezierCurve3(
          new THREE.Vector3(-.8, 1.7, .15), new THREE.Vector3(-.8, 2.54, .15), new THREE.Vector3(0, 2.96, .15)), 16, .055, 8),
        brass, size, [0, 0, side > 0 ? .3 : 0], [0, side > 0 ? Math.PI : 0, 0])
      }
    }
    windows.add(bay)
  }
  if (darkness != null) stainedGlassLight(owned, parent, map, bays, darkness)
  return windows
}
