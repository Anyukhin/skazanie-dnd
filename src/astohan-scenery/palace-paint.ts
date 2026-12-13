import * as THREE from 'three'
import { gilt, linen, navy, sides } from './palace-atelier'

type Ink = CanvasRenderingContext2D
export function canvas(width: number, height: number, draw: (p: Ink, random: () => number) => void, luminous = 0) {
  if (typeof document === 'undefined' || typeof Path2D === 'undefined') return new THREE.MeshStandardMaterial()
  const page = document.createElement('canvas')
  page.width = width
  page.height = height
  const p = page.getContext('2d')!
  let seed = 193
  const random = () => (seed = Math.imul(1664525, seed) + 1013904223 >>> 0) / 4294967296
  draw(p, random)
  for (let i = 0; i < width * height / 10; i++) {
    p.fillStyle = i % 2 ? '#f5cb9420' : '#260f2021'
    p.fillRect(random() * width, random() * height, random() * 5, 1)
  }
  const map = new THREE.CanvasTexture(page)
  map.colorSpace = THREE.SRGBColorSpace
  map.anisotropy = 4
  return new THREE.MeshStandardMaterial({ map, roughness: .86, emissive: '#ffffff', emissiveMap: map, emissiveIntensity: luminous })
}

export function disk(p: Ink, x: number, y: number, r: number, color: string) {
  p.fillStyle = color
  p.beginPath()
  p.arc(x, y, r, 0, Math.PI * 2)
  p.fill()
}
export function path(p: Ink, svg: string, color: string, stroke = 0) {
  const shape = new Path2D(svg)
  if (stroke) { p.strokeStyle = color; p.lineWidth = stroke; p.stroke(shape) }
  else { p.fillStyle = color; p.fill(shape) }
}
export function star(p: Ink, x: number, y: number, r: number, color = gilt) {
  p.save()
  p.translate(x, y)
  p.scale(r / 50, r / 50)
  for (let i = 0; i < 8; i++) {
    p.rotate(Math.PI / 4)
    path(p, 'M-8 -7 L0 -50 L8 -7 L0 0 Z', color)
    path(p, 'M0 -50 L8 -7 L0 0 Z', '#5b313772')
  }
  p.restore()
}

// Два вида гавани, снятые с разных берегов. Утром корабль идёт к городу,
// ночью башни освещены, над водой виден только один парус.
function harbour(night: boolean) {
  return canvas(1024, 512, (p, random) => {
    if (night) { p.translate(1024, 0); p.scale(-1, 1) }
    const sky = p.createLinearGradient(0, 0, 0, 512)
    sky.addColorStop(0, night ? '#131631' : '#355167')
    sky.addColorStop(.4, night ? '#3d7095' : '#d98867')
    sky.addColorStop(.66, night ? '#afbbb8' : '#ffe5a7')
    sky.addColorStop(.68, '#5e8090')
    sky.addColorStop(1, '#132539')
    p.fillStyle = sky
    p.fillRect(0, 0, 1024, 512)
    disk(p, 670, night ? 110 : 229, night ? 51 : 89, '#ffe8b0')
    for (let i = 0; i < 320; i++) {
      if (night) disk(p, random() * 1024, random() * 208, random() * 1.8, linen)
      p.fillStyle = night ? '#30436423' : '#ffe3a61e'
      p.fillRect(random() * 1024, random() * 289, 10 + random() * 120, random() * 6)
    }
    for (let i = 0; i < 3; i++) {
      p.beginPath()
      p.moveTo(0, 348)
      for (let x = 0; x <= 1040; x += 16) {
        const y = 228 + i * 36 + Math.sin(x / 113 + i * 4) * 39 + Math.sin(x / 34) * 12 + random() * 15
        p.lineTo(x, Math.min(344, y))
      }
      p.lineTo(1024, 348)
      p.fillStyle = ['#71556b99', '#354557b0', '#263a4d'][i]
      p.fill()
    }
    for (let i = 0; i < 58; i++) {
      const x = random() * 435, w = 12 + random() * 46
      const y = i < 8 ? 102 + random() * 86 : 194 + random() * 107
      p.fillStyle = i < 8 ? '#373143' : '#242939'
      p.fillRect(x, y, w, 349 - y)
      p.fillStyle = night ? '#566376' : '#99513e'
      p.fillRect(x + w * .71, y, .29 * w, 349 - y)
      path(p, `M${x - 3} ${y} l${w / 2 + 3} ${-w * 1.1} l${w / 2 + 3} ${w * 1.1}Z`, '#271e2c')
      p.fillStyle = '#fad086'
      for (let j = 0; j < 5; j++) if (random() < .6) p.fillRect(x + w / 3, y + j * 13 + 8, 3, 6)
    }
    path(p, 'M0 271 Q90 299 143 296 L245 331 L393 339 L495 368 L0 395Z', '#171d2d')
    for (let i = 0; i < 1210; i++) {
      const x = random() * 1024, y = 348 + random() * 168
      p.fillStyle = Math.abs(x - 655) < random() * 125 ? '#ffdb9680' : i % 2 ? '#17263d64' : '#99c0be44'
      p.fillRect(x, y, random() * 42, .65 + random() * 3)
    }
    for (let i = 0; i < (night ? 1 : 3); i++) {
      p.save()
      p.translate([790, 566, 480][i], [431, 389, 381][i])
      const scale = [1, .48, .25][i]
      p.scale(scale, scale)
      path(p, 'M-102 -44 Q0 -22 130 -49 L75 -4 Q12 11 -70 -6 Z', '#211d2b')
      path(p, 'M-85 -33 Q-30 -19 93 -33', gilt, 4)
      for (const x of [-43, 26]) {
        p.translate(x, 0)
        path(p, 'M0 -29V-221 M-46 -175H45 M-45 -117H49', '#201426', 5)
        path(p, 'M0 -221 Q22 -226 49 -211 L0 -206Z', '#971f31')
        path(p, 'M-41 -173Q-66 -149 -36 -127L40 -134Q31 -143 46 -173ZM-44 -116Q-68 -72 -39 -57L37 -66Q26 -78 48 -116Z', night ? '#a99984' : '#e5c38b')
        p.translate(-x, 0)
      }
      path(p, 'M34 -182L129 -56L73 -64Q88 -81 34 -182', linen)
      p.restore()
    }
    for (let i = 0; i < 11; i++) {
      p.save()
      p.translate(380 + random() * 220, 49 + random() * 106)
      path(p, 'M-14 -4Q-4 -5 0 1 Q4 -8 17 -10', '#20233a', 2)
      p.restore()
    }
    const shade = p.createRadialGradient(512, 214, 118, 512, 214, 550)
    shade.addColorStop(0, '#130a1a00')
    shade.addColorStop(1, '#130a1aa8')
    p.fillStyle = shade
    p.fillRect(0, 0, 1024, 512)
  }, .31)
}

function chart() {
  return canvas(768, 512, (p, random) => {
    p.fillStyle = '#d8b576'
    p.fillRect(0, 0, 768, 512)
    for (let x = 0; x < 820; x += 34) path(p, `M${x} 0v512 M0 ${x}h768`, '#763e3730', 1)
    const land = 'M0 0H415L382 51L303 97L335 130L247 171L258 196L362 209L416 265L353 289L285 277L244 320L116 360L76 512H0Z M768 170L623 237L541 356L477 336L398 402L350 512H768Z'
    path(p, land, '#56746a', 14)
    path(p, land, '#96713d', 5)
    path(p, land, '#c6925a')
    for (let i = 0; i < 110; i++) {
      p.save()
      p.translate(24 + random() * 200, 36 + random() * 243)
      path(p, 'M-7 5L0 -10L9 5M0 -10L-1 0L6 4', '#69482b', 1.5)
      p.restore()
    }
    p.setLineDash([6, 6])
    path(p, 'M359 80Q770 59 493 244 T413 329T196 346', '#1b4578', 5)
    p.setLineDash([])
    for (const x of [15, 23]) { p.strokeStyle = '#7b3d2c'; p.strokeRect(x, x, 768 - 2 * x, 512 - x * 2) }
    disk(p, 658, 397, 79, '#8e4434')
    disk(p, 658, 397, 73, '#ecc988')
    star(p, 658, 397, 94, navy)
  }, .09)
}

function letter() {
  return canvas(512, 384, (p, random) => {
    const hue = p.createLinearGradient(0, 0, 511, 20)
    for (const [at, color] of [[0, '#b48453'], [.05, '#e8ca85'], [.45, '#ffe4ae'], [.5, '#d6ad70'], [.53, '#fde0a4'], [.95, '#eacd90'], [1, '#bb8d58']] as const) hue.addColorStop(at, color)
    p.fillStyle = hue
    p.fillRect(0, 0, 512, 384)
    p.strokeStyle = '#b06d42'
    p.lineWidth = 2
    p.strokeRect(16, 16, 480, 352)
    p.strokeStyle = '#88572f'
    p.strokeRect(21, 21, 470, 342)
    p.fillStyle = '#922b26'
    p.font = 'bold 33px Alegreya, Georgia, serif'
    p.fillText('Королевскому совету', 56, 68)
    star(p, 448, 53, 26, '#912e26')
    for (let row = 0; row < 7; row++) {
      const y = 101 + row * 28
      let x = row === 0 ? 77 : 47
      const end = row === 6 ? 303 : 406 + random() * 45
      p.strokeStyle = '#59352c'
      p.lineWidth = 2.8
      while (x < end) {
        p.beginPath()
        p.moveTo(x, y)
        const n = Math.min(7, 2 + Math.floor(random() * 9))
        for (let i = 0; i < n; i++) {
          p.bezierCurveTo(x + 13, y - 25 * random(), x - 5, y + 10 * random(), x + 8, y)
          x += 8
        }
        p.stroke()
        x += 9 + random() * 7
      }
    }
    path(p, 'M58 326 Q139 252 96 320 Q155 282 130 322 Q166 297 190 325 T287 313 M73 335 L221 325', '#77372c', 4)
  })
}

function binding() {
  return canvas(384, 512, (p, random) => {
    p.fillStyle = '#692228'
    p.fillRect(0, 0, 384, 512)
    for (let i = 0; i < 9500; i++) {
      p.fillStyle = i % 2 ? '#f4895e1f' : '#2c12222c'
      p.fillRect(random() * 384, random() * 512, 4, 3)
    }
    for (const n of [9, 15, 32, 38]) {
      p.strokeStyle = gilt
      p.lineWidth = n === 15 ? 6 : 2
      p.strokeRect(n, n, 384 - 2 * n, 512 - 2 * n)
    }
    for (const x of [57, 327]) for (const y of [59, 453]) star(p, x, y, 34)
    disk(p, 192, 229, 98, gilt)
    disk(p, 192, 229, 90, navy)
    star(p, 192, 229, 83)
    p.fillStyle = linen
    p.textAlign = 'center'
    p.font = 'bold 31px Alegreya, Georgia, serif'
    p.fillText('ШТОРМБЕРГ', 192, 385)
  })
}

function oak() {
  return canvas(384, 384, (p, random) => {
    p.fillStyle = '#47262a'
    p.fillRect(0, 0, 384, 384)
    for (const i of [11, 14, 33, 38, 42, 44]) {
      p.fillStyle = i < 14 || i === 38 ? '#824d34' : i < 38 || i === 42 ? '#2f1720' : '#5e3528'
      p.fillRect(i, i, 384 - 2 * i, 384 - 2 * i)
    }
    for (let i = 0; i < 1050; i++) {
      const x = random() * 384, y = random() * 384
      p.strokeStyle = i % 2 ? '#f6bc7912' : '#1809131d'
      p.beginPath()
      p.moveTo(x, y)
      p.bezierCurveTo(x + 2, y + 71, x - 12, y + 103, x, y + random() * 314)
      p.stroke()
    }
    for (const x of [58, 326]) for (const y of [58, 326]) star(p, x, y, 14, '#a2653b')
  })
}

function damask() {
  return canvas(256, 512, p => {
    p.fillStyle = '#465354'
    p.fillRect(0, 0, 256, 512)
    for (let i = 0; i <= 4; i++) for (let j = 0; j <= 8; j++) {
      if ((i + j) % 2) continue
      p.save()
      p.translate(64 * i, 64 * j)
      for (const sign of sides) {
        p.scale(sign, 1)
        path(p, 'M0 -64 Q13 -21 64 0 Q13 22 0 64 M0 -32 Q24 -12 0 5 M0 12Q30 -24 27 4 Q10 0 0 26', '#968157', 1.7)
      }
      p.restore()
    }
  })
}

export function glowMap() {
  if (typeof document === 'undefined' || typeof Path2D === 'undefined') return null
  const glow = document.createElement('canvas')
  glow.width = glow.height = 96
  const pen = glow.getContext('2d')!
  const light = pen.createRadialGradient(48, 48, 0, 48, 48, 48)
  light.addColorStop(0, '#ffbe6cdd')
  light.addColorStop(.25, '#ff893067')
  light.addColorStop(1, '#ff7a0c00')
  pen.fillStyle = light
  pen.fillRect(0, 0, 96, 96)
  return new THREE.CanvasTexture(glow)
}

function standard() {
  return canvas(384, 896, p => {
    p.fillStyle = navy
    p.fillRect(0, 0, 384, 896)
    for (const n of [6, 18, 38, 44]) { p.lineWidth = n === 18 ? 9 : 3; p.strokeStyle = gilt; p.strokeRect(n, n, 384 - n * 2, 896 - n * 2) }
    for (let y = 100; y < 880; y += 86) for (const x of [72, 312]) star(p, x, y, 18)
    star(p, 192, 193, 81)
    path(p, 'M71 314 Q156 326 192 286 Q234 326 313 314 Q305 509 192 564 Q78 509 71 314Z', gilt)
    path(p, 'M82 326 Q156 338 192 302 Q234 338 302 326 Q294 490 192 549 Q90 490 82 326Z', '#842338')
    path(p, 'M112 360 L164 391 L192 341 L220 391 L272 360 L252 424 H132Z M132 431 H252V442H132Z', linen)
    for (let i = 0; i < 3; i++) path(p, `M139 ${459 + i * 18} q25 -14 54 0t54 0`, linen, 5)
    for (let i = 0; i < 4; i++) path(p, `M65 ${614 + i * 27} Q90 ${665 + i * 27} 192 ${678 + i * 27} Q294 ${665 + i * 27} 319 ${614 + i * 27}`, gilt, 5)
    star(p, 192, 820, 23)
  }, .09)
}

function rug() {
  const mat = canvas(768, 768, p => {
    p.fillStyle = '#15454b'
    p.fillRect(0, 0, 768, 768)
    for (const [inset, width] of [[5, 6], [14, 2], [40, 35], [21, 3], [59, 2], [69, 3], [75, 1]]) {
      p.strokeStyle = width === 35 ? navy : gilt
      p.lineWidth = width
      p.strokeRect(inset, inset, 768 - 2 * inset, 768 - 2 * inset)
    }
    for (const x of [40, 728]) for (let y = 40; y <= 728; y += 43) {
      star(p, x, y, 15)
      star(p, y, x, 15)
    }
    for (const x of [157, 611]) for (const y of [157, 611]) {
      disk(p, x, y, 50, navy)
      star(p, x, y, 57)
    }
    for (let y = 0; y < 768; y += 2) { p.fillStyle = '#240a2060'; p.fillRect(0, y, 768, 1) }
  })
  mat.polygonOffset = true
  mat.polygonOffsetFactor = -1
  mat.polygonOffsetUnits = -4
  return mat
}

function runner() {
  const mat = canvas(512, 896, p => {
    p.fillStyle = '#77192e'
    p.fillRect(0, 0, 512, 896)
    for (let j = 0; j < 17; j++) for (let i = 0; i < 10; i++) {
      p.fillStyle = '#9b3541'
      p.fillRect(22 + i * 52, 28 + j * 52, 4, 4)
    }
    for (const n of [6, 13, 35, 57, 64]) {
      p.lineWidth = n === 35 ? 36 : 3
      p.strokeStyle = n === 35 ? navy : gilt
      p.strokeRect(n, n, 512 - n * 2, 896 - n * 2)
    }
    for (let y = 35; y <= 861; y += 41.3) for (const x of [35, 477]) star(p, x, y, 15)
    for (let x = 75; x < 475; x += 40) for (const y of [35, 861]) star(p, x, y, 15)
    for (const y of [202, 448, 694]) {
      const r = y === 448 ? 105 : 63
      star(p, 256, y, r * 1.41)
      disk(p, 256, y, r, gilt)
      disk(p, 256, y, r * .939, navy)
      star(p, 256, y, r * .82)
    }
    p.fillStyle = '#270f2852'
    for (let y = 0; y < 896; y += 3) p.fillRect(0, y, 512, 1)
  })
  mat.polygonOffset = true
  mat.polygonOffsetFactor = -1
  mat.polygonOffsetUnits = -4
  return mat
}

// Рисуем только фактуры открытых стен и столов. Два яруса делят одну палитру.
export function palacePaint() {
  const materials = new Map<string, THREE.MeshStandardMaterial>()
  function use(key: string, draw: () => THREE.MeshStandardMaterial) {
    if (!materials.has(key)) materials.set(key, draw())
    return materials.get(key)!
  }
  let aura: THREE.MeshBasicMaterial | undefined
  let shade: THREE.MeshBasicMaterial | undefined
  return {
    get standard() { return use('standard', standard) },
    get runner() { return use('runner', runner) },
    get rug() { return use('rug', rug) },
    get aura() {
      return aura ??= new THREE.MeshBasicMaterial({ map: this.shade.map, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false })
    },
    get letter() { return use('letter', letter) },
    get binding() { return use('binding', binding) },
    get oak() { return use('oak', oak) },
    get damask() { return use('damask', damask) },
    get chart() { return use('chart', chart) },
    get harbour() { return use('harbour', () => harbour(false)) },
    get dusk() { return use('dusk', () => harbour(true)) },
    get shade() {
      return shade ??= new THREE.MeshBasicMaterial({ map: glowMap(), color: '#1b0916', opacity: .83, transparent: true, depthWrite: false })
    },
  }
}
export type PalacePaint = ReturnType<typeof palacePaint>
