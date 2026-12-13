import * as THREE from 'three'
import { gilt, linen, navy, sides } from './palace-atelier'

import { canvas, disk, palacePaint, path, star } from '../../src/astohan-scenery/palace-paint'

export function paint() {
  const { letter, binding, oak, damask, chart, harbour, dusk, shade } = palacePaint()
  const standard = canvas(384, 896, p => {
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
  const aura = new THREE.MeshBasicMaterial({ map: shade.map, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false })
  const rug = canvas(768, 768, p => {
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
  const runner = canvas(512, 896, p => {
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
  // Тот же приоритет глубины, что у ковра галереи поверх рельефных плиток.
  for (const mat of [rug, runner]) {
    mat.polygonOffset = true
    mat.polygonOffsetFactor = -1
    mat.polygonOffsetUnits = -4
  }
  return { letter, binding, oak, damask, standard, aura, shade, rug, runner, chart, harbour, dusk }
}
export type Paint = ReturnType<typeof paint>
