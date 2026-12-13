import * as THREE from 'three'
import { city } from './court-city'

// Дальний план и блики на воде собраны в одну сетку. Гавань остаётся
// за парапетом и не участвует в расчёте теней или движения.
export function addHarbour(scene: THREE.Scene, group: THREE.Group, random: () => number) {
  scene.fog = new THREE.Fog('#c5d6e0', 13, 61)
  const dome = new THREE.SphereGeometry(63, 32, 32)
  const skyColors = []
  for (let i = 0; i < dome.attributes.position.count; i++) {
    const t = THREE.MathUtils.clamp(dome.attributes.position.getY(i) / 30, 0, 1)
    skyColors.push(...new THREE.Color('#f6e8cd').lerp(new THREE.Color('#64acdc'), Math.sqrt(t)).toArray())
  }
  dome.setAttribute('color', new THREE.Float32BufferAttribute(skyColors, 3))
  const sky = new THREE.Mesh(dome, new THREE.MeshBasicMaterial({ side: THREE.BackSide, vertexColors: true, fog: false, toneMapped: false }))
  sky.position.set(12, 0, 19)
  group.add(sky)
  const points: number[] = [], colors: number[] = [], uv: number[] = []
  const grain = document.createElement('canvas')
  grain.width = grain.height = 512
  const ink = grain.getContext('2d')!
  ink.fillStyle = '#ece9e6'
  ink.fillRect(0, 0, 512, 512)
  for (let j = 0; j < 20; j++) for (let i = 0; i < 13; i++) {
    const x = (i - j % 2 * .5) * 40, y = j * 13
    ink.fillStyle = ['#d9d4cf', '#ffffff', '#eeece9', '#cbc7c4'][(i + 3 * j + i * j) % 4]
    ink.fillRect(x, y, 39, 12)
    ink.fillStyle = '#5c4d48'
    ink.fillRect(x, y + 11, 40, 2)
  }
  for (let i = 0; i < 18500; i++) {
    ink.fillStyle = i % 2 ? '#412f2826' : '#ffffff43'
    ink.fillRect(random() * 512, random() * 512, random() * 11, random() * 3)
  }
  const texture = new THREE.CanvasTexture(grain)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.anisotropy = 4
  let town = false
  const tile = new Set(['#9b5039', '#b95e3d', '#a44832', '#774139', '#53707b', '#4b5e70', '#9d4c36', '#63383a'])
  type Point = [number, number, number]
  function triangle(a: Point, b: Point, c: Point, color: string) {
    points.push(...a, ...b, ...c)
    const tint = new THREE.Color(color)
    for (const [x, y, z] of [a, b, c]) {
      const shade = town ? THREE.MathUtils.clamp((y + 6.29) * .214, .34, 1.12) : 1
      colors.push(tint.r * shade, tint.g * shade, tint.b * (.123 + .877 * shade))
      uv.push(((x * .137 + z * .041) % 1 + 1) % 1, .07 + ((y + .13 * z) % 2 + 2) % 2 * .175)
    }
  }
  const project = ([x, y, z]: Point): Point => [12 + (x - 12) * .847, y * .758, 35.4 + (z - 31) * .884]
  function quad(a: Point, b: Point, c: Point, d: Point, color: string) {
    const roof = town && tile.has(color)
    const single = c === d
    if (town) {
      a = project(a); b = project(b); c = project(c); d = project(d)
    }
    triangle(a, b, c, color)
    if (roof) uv.splice(-6, 6, .01, .527, .99, .527, .99, .998)
    if (single) return
    triangle(a, c, d, color)
    if (roof) uv.splice(-6, 6, .01, .527, .99, .998, .01, .998)
  }
  const sea = -5.46 * .758
  quad([-48, sea, 30], [72, sea, 30], [72, sea, 78], [-48, sea, 78], '#316f83')
  for (let i = 0; i < 1920; i++) {
    const x = i % 2 ? random() * 45 - 10 : 9.5 + random() * 5, z = 31 + random() * 31, width = random() ** 2 * .683
    triangle([x, sea + .01, z], [x + width, sea + .01, z], [x + width * .55, sea + .01, z + .08], ['#4796a5', '#71b5bc', '#d2e8da', '#2d6c84'][i % 4])
  }
  // Две цепи скал. У ближней седловина открывает вид на дальнюю,
  // у дальней вершины и снежная кромка имеют свой силуэт.
  function ridge(z: number, height: number, colors: string[]) {
    let edge: Point[] = []
    for (let i = -72; i <= 72; i++) {
      const x = 12 + i * .72
      const peak = height * (1.03 + Math.sin(x * .37 + z) * .19 + Math.sin(x * .77) * .09
        - .46 * Math.exp(-((x - 11) ** 2) / 45) + random() * .1)
      const next: Point[] = [
        [x, peak, z],
        [x + random() * .56, peak * (.77 + random() * .14), z - 1],
        [x + random() * .85, peak * (.37 + random() * .18), z - 3],
        [x + random() * .55, sea, z - 6 - random() * 1.5],
      ]
      if (edge.length) for (let j = 0; j < 3; j++) {
        const color = new THREE.Color(colors[j]).multiplyScalar(.78 + random() * .22)
        triangle(edge[j], next[j], edge[j + 1], color.getStyle())
        triangle(edge[j + 1], next[j], next[j + 1], color.multiplyScalar(.94).getStyle())
      }
      edge = next
    }
  }
  ridge(78, 11.57, ['#f2f6f7', '#799aae', '#6b8090'])
  ridge(73, 4.64, ['#517782', '#42657a', '#2d5164'])
  function drum(x: number, z: number, y: number, h: number, low: number, top: number, tint: string) {
    const point = (a: number, r: number, height: number): Point => [x + Math.sin(a) * r, height, z + Math.cos(a) * r]
    for (let i = 0; i < 12; i++) {
      const a = i * Math.PI / 6, b = (i + 1) * Math.PI / 6
      const color = new THREE.Color(tint).multiplyScalar(.73 - .27 * Math.sin(a)).getStyle()
      quad(point(a, low, y), point(b, low, y), point(b, top, y + h), point(a, top, y + h), color)
    }
  }
  town = true
  city(quad, drum, random, -5.46)
  town = false
  drum(23.1, 58.6, sea, 6.18, .807, .448, '#f2e8ce')
  drum(23.1, 58.6, 1.03, .483, .539, .509, '#af3c2b')
  drum(23.1, 58.6, 2.04, .138, .62, .62, '#413e46')
  drum(23.1, 58.6, 2.178, .481, .384, .384, '#ffc86b')
  drum(23.1, 58.6, 2.657, .661, .571, 0, '#87352a')
  for (const [x, z, scale] of [[12.07, 53.1, 1.021], [11.34, 46, .469], [18, 58, 1.198]]) {
    const at = (u: number, v: number, d = 0): Point => [x + u * scale, sea + v * scale, z + (d + u * .31) * scale]
    const hull = (i: number, side: number, rail: boolean) => at(i * .317, rail ? .431 + .013 * i * i : .003, side * (.455 - i * i * .017) * (rail ? 1 : .77))
    for (const s of [-1, 1]) for (let j = -5; j < 5; j++) {
      quad(hull(j, s, false), hull(j + 1, s, false), hull(j + 1, s, true), hull(j, s, true), j % 2 ? '#513936' : '#62382c')
      quad(hull(j, s, true), hull(j + 1, s, true), hull(j + 1, 0, true), hull(j, 0, true), '#ac793e')
    }
    for (const u of [-.657, .416]) {
      const h = u > 0 ? 3.926 : 3.34
      quad(at(u - .025, .436), at(u + .025, .436), at(u + .025, h), at(u - .025, h), '#492d22')
      triangle(at(u, h), at(u, h - .266), at(u - .68, h - .115), '#cb3132')
      for (let j = 0; j < 3; j++) {
        const w = .517 - j * .055, bottom = .923 + (h - 1.27) * j / 3, top = bottom + (h - 1.39) / 3
        const sail = (i: number, y: number) => at(u + (i / 3 - 1) * w, y, -.21 + .013 * (i - 3) ** 2)
        for (let i = 0; i < 6; i++) quad(sail(i, bottom), sail(i + 1, bottom), sail(i + 1, top), sail(i, top), ['#c5a17b', '#ecd8aa', '#fff1c5', '#fde2a5', '#efd197', '#cea771'][i])
        quad(at(u - w, top), at(u + w, top), at(u + w, top + .048), at(u - w, top + .048), '#56322b')
      }
    }
    triangle(at(.551, 3.131), at(1.555, .916), at(1.002, 1.034), '#ffe5ae')
  }
  for (let i = 0; i < 7; i++) {
    const x = 6 + random() * 12, y = 3.28 + random() * 2.5, z = 40 + random() * 9
    for (const s of [-1, 1]) triangle([x, y, z], [x + .09 * s, y + .14, z], [x + .34 * s, y + .16, z], '#37495a')
  }
  const vista = new THREE.BufferGeometry()
  vista.setAttribute('position', new THREE.Float32BufferAttribute(points, 3))
  vista.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3))
  vista.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
  const panorama = new THREE.Mesh(vista, new THREE.MeshBasicMaterial({ map: texture, vertexColors: true, side: THREE.DoubleSide, toneMapped: false }))
  panorama.name = 'stormberg-lower-city'
  group.add(panorama)
}
