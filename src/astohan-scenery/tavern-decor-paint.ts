import * as THREE from 'three'
import type { Frame } from './palace-atelier'

const pi = Math.PI
type Paint = CanvasRenderingContext2D

// Один лист на весь зал. Волокна и потёртости повторяются одинаково при каждом входе.
export function tavernPaint() {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 2048
  const p = canvas.getContext('2d')!
  const map = new THREE.CanvasTexture(canvas)
  map.colorSpace = THREE.SRGBColorSpace
  map.anisotropy = 4
  const surface = new THREE.MeshStandardMaterial({ map, roughness: .8 })
  const timber = new THREE.MeshStandardMaterial({ map, color: '#b0a093', roughness: .85 })
  const lamp = new THREE.MeshBasicMaterial({ map, toneMapped: false, alphaTest: .5 })
  const cloth = new THREE.MeshStandardMaterial({ map, alphaTest: .5, side: THREE.DoubleSide })
  const shade = new THREE.MeshBasicMaterial({ map, transparent: true, depthWrite: false, color: '#1e0e16', opacity: .8 })
  const glow = new THREE.MeshBasicMaterial({ map, transparent: true, depthWrite: false,
    color: '#ffac50', opacity: .51, blending: THREE.AdditiveBlending })
  let seed = 321
  const rand = () => (seed = seed * 16807 % 2147483647) / 2147483647
  function panel(x: number, y: number, w: number, h: number, draw: () => void, material: THREE.Material = surface) {
    p.save()
    p.translate(x, y)
    p.beginPath()
    p.rect(0, 0, w, h)
    p.clip()
    draw()
    p.restore()
    const plane = new THREE.PlaneGeometry()
    const uv = plane.attributes.uv
    for (let i = 0; i < uv.count; i++) {
      uv.setXY(i, (x + 4 + uv.getX(i) * (w - 8)) / 2048, 1 - (y + 4 + (1 - uv.getY(i)) * (h - 8)) / 2048)
    }
    return (f: Frame, x: number, y: number, z: number, w: number, h: number, rx = 0) =>
      f.art(x, y, z, w, h, material, rx, plane)
  }
  function speckle(w: number, h: number, n: number, size = 2) {
    for (let i = 0; i < n; i++) {
      p.fillStyle = i % 2 ? '#f6d39523' : '#1f131329'
      p.fillRect(rand() * w, rand() * h, rand() * size * 2, rand() * size)
    }
  }
  function oak(w: number, h: number, count: number) {
    const row = h / count
    p.fillStyle = '#311e20'
    p.fillRect(0, 0, w, h)
    for (let i = 0; i < count; i++) {
      const top = i * row
      for (let x = -rand() * w / 2; x < w;) {
        const length = (.44 + .55 * rand()) * w
        const knots = [x + length * rand(), x + length * rand()]
        p.save()
        p.beginPath()
        p.rect(x + 1, top + 1, length - 2, row - 2)
        p.clip()
        p.fillStyle = ['#a16a49','#aa7051','#986247','#a87252','#966443','#b17d55'][Math.floor(rand() * 6)]
        p.fillRect(x, top, length, row)
        for (let j = 0; j < 52; j++) {
          const y = rand() * row
          p.strokeStyle = j % 3 === 0 ? '#ffeead35' : '#4a242526'
          p.lineWidth = rand() * 2.4 + .25
          p.beginPath()
          for (let a = x + rand() * 20; a < x + length + 8; a += 7) {
            let b = y + Math.sin(.035 * a + y * .08) * 2 + rand()
            for (const k of knots) b += (y - row * .5) * 1.6 * Math.exp(-(((a-k)/38) ** 2 + ((y - row * .5) / 11) ** 2))
            p.lineTo(a, top + b)
          }
          p.stroke()
        }
        for (const k of knots) {
          p.fillStyle = '#3a191a69'
          p.beginPath()
          p.ellipse(k, top + row / 2, rand() * 11 + 3, 3.2, 0, 0, pi * 2)
          p.fill()
        }
        p.strokeStyle = '#ffc67c7c'
        p.lineWidth = 2
        p.strokeRect(x + 2, top + 2, length - 6, row - 6)
        for (const a of [x + 9, x + length - 9]) for (const b of [.25, .75]) {
          p.fillStyle = '#492c2a'
          p.fillRect(a, top + row * b, 4, 4)
        }
        p.restore()
        x += length
      }
    }
    speckle(w, h, w * 15, 3)
  }
  const deck = panel(0, 0, 1024, 1024, () => oak(1024, 1024, 20), timber)
  const board = panel(1024, 0, 512, 512, () => oak(512, 512, 5))
  const plaster = panel(1536, 0, 512, 512, () => {
    p.fillStyle = '#caa882'
    p.fillRect(0, 0, 512, 512)
    speckle(512, 512, 8500, 4)
    const v = p.createRadialGradient(256, 256, 80, 256, 256, 340)
    v.addColorStop(0, '#431e1600')
    v.addColorStop(1, '#431e16dc')
    p.fillStyle = v
    p.fillRect(0, 0, 512, 512)
  })
  const sign = panel(1024, 512, 1024, 512, () => {
    p.fillStyle = '#16424a'
    p.fillRect(0, 0, 1024, 512)
    p.lineWidth = 8
    p.strokeStyle = '#e5a152'
    p.strokeRect(21, 21, 982, 470)
    p.textAlign = 'center'
    p.fillStyle = '#ebaa55'
    for (let i = -3; i <= 3; i++) {
      p.save()
      p.translate(512 + i * 112, 90)
      p.rotate(pi / 4)
      p.strokeRect(-23, -23, 46, 46)
      p.fillRect(-9, -9, 18, 18)
      p.restore()
    }
    p.font = 'bold 139px Georgia, serif'
    p.lineWidth = 19
    p.strokeStyle = '#111e29'
    p.strokeText('СЕМЬ УЗЛОВ', 512, 327, 916)
    p.fillStyle = '#ffe1a3'
    p.fillText('СЕМЬ УЗЛОВ', 512, 319, 916)
    waves(p, 1024, 417, '#eba850')
    speckle(1024, 512, 9500, 5)
  }, lamp)
  const glass = panel(0, 1024, 512, 1024, () => stainedGlass(p), lamp)
  const carpet = panel(512, 1024, 512, 1024, () => {
    p.fillStyle = '#7d2830'
    p.fillRect(0, 0, 512, 1024)
    for (const offset of [12, 21, 52, 56]) {
      p.strokeStyle = '#dda062'
      p.lineWidth = 4
      p.strokeRect(offset, offset, 512 - 2 * offset, 1024 - 2 * offset)
    }
    for (let i = 0; i < 16; i++) for (const x of [36, 476]) {
      p.save()
      p.translate(x, i * 62 + 47)
      p.rotate(pi / 4)
      p.fillStyle = '#e1a34b'
      p.fillRect(-9, -9, 18, 18)
      p.restore()
    }
    p.translate(256, 512)
    for (let i = 0; i < 16; i++) {
      p.fillStyle = i % 2 ? '#d28c4c' : '#285459'
      p.beginPath()
      p.moveTo(0, -22)
      p.lineTo(i % 2 ? 103 : 168, 0)
      p.lineTo(0, 22)
      p.fill()
      p.rotate(pi / 8)
    }
    p.translate(-256, -512)
    for (let y = 0; y < 1024; y += 3) {
      p.fillStyle = '#22161936'
      p.fillRect(0, y, 512, 1)
    }
    speckle(512, 1024, 14500, 5)
  })
  const fade = panel(1024, 1024, 512, 512, () => {
    const v = p.createRadialGradient(256, 256, 4, 256, 256, 249)
    v.addColorStop(0, '#ffffffff')
    v.addColorStop(.4, '#ffffff86')
    v.addColorStop(1, '#ffffff00')
    p.fillStyle = v
    p.fillRect(0, 0, 512, 512)
  }, shade)
  const halo = panel(1536, 1024, 512, 512, () => p.drawImage(canvas, 1024, 1024, 512, 512, 0, 0, 512, 512), glow)
  function pennant(x: number, color: string) {
    return panel(x, 1536, 256, 512, () => {
      p.fillStyle = color
      p.fill(new Path2D('M0 0 H256 L128 502 Z'))
      p.fillStyle = '#ffc369'
      p.fill(new Path2D('M128 35 L143 122 L214 160 L143 183 L128 325 L113 183 L42 160 L113 122 Z'))
    }, cloth)
  }
  const flags = [pennant(1024, '#af3434'), pennant(1280, '#367476')]
  const paneling = panel(1536, 1536, 512, 512, () => oak(512, 512, 5), timber)
  return { deck, board, plaster, paneling, sign, glass, carpet, fade, halo, flags }
}

export type Art = ReturnType<typeof tavernPaint>

function waves(p: Paint, w: number, y: number, color: string) {
  p.beginPath()
  p.strokeStyle = color
  p.lineWidth = 8
  for (let x = 0; x < w; x += 128) {
    p.moveTo(x, y)
    p.bezierCurveTo(x + 32, y - 53, x + 96, y + 53, x + 128, y)
  }
  p.stroke()
}

function stainedGlass(p: Paint) {
  p.beginPath()
  p.arc(256, 256, 254, pi, 2 * pi)
  p.lineTo(510, 1024)
  p.lineTo(2, 1024)
  p.clip()
  const sky = p.createLinearGradient(0, 0, 0, 1024)
  for (const [i, color] of ['#1a4a6d','#4eacb4','#fcce77','#ff944e','#386d80'].entries()) sky.addColorStop(i / 4, color)
  p.fillStyle = sky
  p.fillRect(0, 0, 512, 1024)
  p.strokeStyle = '#24304089'
  p.lineWidth = 6
  for (let y = -512; y < 1200; y += 140) for (const d of [1, -1]) {
    p.beginPath()
    p.moveTo(256, y)
    p.lineTo(256 + 264 * d, y + 412)
    p.stroke()
  }
  p.lineWidth = 13
  p.strokeStyle = '#372535'
  p.fillStyle = '#fff1aa'
  p.beginPath()
  p.arc(256, 271, 128, 0, pi * 2)
  p.fill()
  p.stroke()
  for (const [color, path] of [
    ['#aa3b33', 'M42 692 Q245 736 465 668 L375 799 H137 Z'],
    ['#ffe2a2', 'M251 306 Q189 523 83 630 Q169 606 251 646 Z'],
    ['#fff6c1', 'M287 356 Q322 551 448 612 L285 643 Z'],
    ['#bc422b', 'M243 304 L98 346 L243 394 Z'],
  ]) {
    const shape = new Path2D(path)
    p.fillStyle = color
    p.fill(shape)
    p.stroke(shape)
  }
  p.fillStyle = '#382638'
  p.fillRect(251, 268, 29, 446)
  for (let i = 0; i < 9; i++) waves(p, 512, 791 + i * 29, i % 2 ? '#f4bc68' : '#156377')
}
