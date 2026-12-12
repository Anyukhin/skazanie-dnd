import * as THREE from 'three'
import { horizonRandom, type HorizonPlan } from './board3d-horizon'

type Point = [number, number, number]

/** Неровные пучки базальта либо сухие разветвлённые стволы.
 * Один шаблон на группу, без отдельных моделей на каждый выступ. */
export function horizonOutcrop(dead: boolean) {
  const positions: number[] = [], colors: number[] = [], indices: number[] = []
  const tint = new THREE.Color()
  const stem = (a: Point, b: Point, base: number, tip: number) => {
    const first = positions.length / 3
    const count = dead ? 4 : 7
    for (let i = 0; i < count; i++) {
      const angle = 2 * Math.PI * i / count, nx = Math.cos(angle), nz = Math.sin(angle)
      const light = .81 - .32 * nx - .21 * nz
      positions.push(a[0] + nx * base, a[1], a[2] + nz * base,
        b[0] + nx * tip, b[1] + (dead ? 0 : .065 * Math.sin(2.2 * i)), b[2] + nz * tip)
      tint.set(dead ? '#362725' : '#30343e').multiplyScalar(light)
      colors.push(tint.r, tint.g, tint.b)
      tint.set(dead ? '#846443' : '#87858b').multiplyScalar(light)
      colors.push(tint.r, tint.g, tint.b)
      const j = first + i * 2, k = first + (i + 1) % count * 2
      indices.push(j, j + 1, k, j + 1, k + 1, k)
      if (i > 0 && i < count - 1) indices.push(first + 1, j + 1, k + 1)
    }
  }
  if (dead) {
    stem([0, -.05, 0], [.05, .91, -.018], .063, .019)
    stem([.03, .38, 0], [-.23, .62, -.01], .032, .018)
    stem([-.22, .61, -.01], [-.26, .83, 0], .019, .008)
    stem([.04, .54, 0], [.21, .71, .14], .027, .015)
    stem([.21, .71, .14], [.22, .9, .16], .017, .006)
    stem([.018, .27, 0], [.09, .63, -.25], .03, .008)
  } else {
    stem([0, -.31, 0], [.13, 1, -.02], .43, .14)
    stem([-.21, -.18, .13], [-.17, .57, .21], .33, .18)
    stem([.25, -.22, .17], [.32, .33, .25], .29, .16)
  }
  const shape = new THREE.BufferGeometry()
  shape.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  shape.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3))
  shape.setIndex(indices)
  return shape
}

/**
 * Глухие силуэты за границей поселения. Дома, межевые изгороди и мельницы
 * рисуются одной сеткой с запечённым светом. У них нет игровых идентификаторов,
 * коллизий, источников света и объектов выбора.
 */
export function farmSilhouettes(plan: HorizonPlan, level: (x: number, z: number) => number, minimal: boolean) {
  const vertices: number[] = [], colors: number[] = [], indices: number[] = []
  const tint = new THREE.Color()
  const haze = new THREE.Color('#879996')
  for (const plot of plan.plots) {
    const { x, z, width, depth, yaw, use } = plot
    const random = horizonRandom(plot.seed)
    const y = level(x, z)
    const turn = use === 'crop' ? yaw : use === 'mill' ? -.53 : yaw * 2 + (random() > .5 ? 1.57 : 0)
    const cos = Math.cos(turn), sin = Math.sin(turn)
    const local = (u: number, v: number, h: number): Point => [x + cos * u - sin * v, y + h, z + sin * u + cos * v]
    const quad = (a: Point, b: Point, c: Point, d: Point, color: string, light = 1) => {
      const i = vertices.length / 3
      vertices.push(...a, ...b, ...c, ...d)
      tint.set(color).multiplyScalar(light).lerp(haze, .08)
      for (let k = 0; k < 4; k++) colors.push(tint.r, tint.g, tint.b)
      indices.push(i, i + 1, i + 2, i, i + 2, i + 3)
    }
    const box = (u: number, v: number, h: number, w: number, d: number, height: number, color: string) => {
      const ring = (t: number) => [local(u - w / 2, v - d / 2, t), local(u + w / 2, v - d / 2, t),
        local(u + w / 2, v + d / 2, t), local(u - w / 2, v + d / 2, t)]
      const top = ring(h + height), bottom = ring(h)
      quad(top[0], top[1], top[2], top[3], color, 1.13)
      for (let i = 0; i < 4; i++) {
        const j = (i + 1) % 4
        quad(bottom[i], bottom[j], top[j], top[i], color, [1.01, .49, .63, 1.15][i])
      }
    }
    if (use === 'crop') {
      if (minimal || random() > .38) continue
      // Редкие жерди вдоль межи опираются на местный уклон.
      const rail = -depth * .42
      let previous: Point | null = null
      for (let k = 0; k <= 6; k++) {
        const u = (k / 6 - .5) * width * .84
        const base = local(u, rail, 0)
        base[1] = level(base[0], base[2])
        box(u, rail, base[1] - y - .12, .09, .09, .66, '#674833')
        if (previous) {
          const lift = ([a, b, c]: Point, dh: number): Point => [a, b + dh, c]
          quad(lift(previous, .26), lift(previous, .38), lift(base, .38), lift(base, .26), '#6f5434')
        }
        previous = base
      }
      continue
    }
    const tile = ['#834331', '#673c30', '#70513a', '#595044'][Math.floor(random() * 4)]
    const cottage = (u: number, v: number, w: number, d: number, h: number) => {
      const cream = random() > .43 ? '#b4956f' : '#90694c', wood = '#473124', pitch = d * .39
      const center = local(u, v, 0)
      const foot = level(center[0], center[2]) - y
      box(u, v, foot - 1.35, w, d, h + 1.35, cream)
      const eave = foot + h
      for (const sign of [-1, 1]) {
        const a = u - w * .55, b = u + w * .55, e = v + sign * d * .56
        const rows = minimal ? 1 : 7
        const edge = (i: number, x: number) => local(x, e + (v - e) * i / rows, eave - .09 + (pitch + .09) * i / rows)
        for (let i = 0; i < rows; i++) {
          quad(edge(i, a), edge(i, b), edge(i + 1, b), edge(i + 1, a), tile, (sign > 0 ? .67 : 1.25) * (.8 + random() * .32))
        }
        const end = u + sign * w * .5
        const peak = local(end, v, eave + pitch)
        quad(local(end, v - d / 2, eave), local(end, v + d / 2, eave), peak, peak, wood)
        if (!minimal) {
          box(u, v + sign * d * .5, foot - .9, w, .08, 1.24, '#645444')
          box(u + sign * w * .5, v, foot - .9, .08, d, 1.24, '#645444')
          box(u + sign * w * .5, v, foot + .6, .09, .6, .72, wood)
          box(u + sign * w * .5, v, foot + .69, .10, .45, .53, '#ffc978')
          for (const k of [-.47, 0, .47]) box(u + w * k, v + sign * d * .5, foot, .11, .13, h, wood)
          box(u + w * .2, v + sign * d * .5, foot, .52, .09, h * .75, wood)
          box(u - w * .23, v + sign * d * .5, foot + .63, .57, .09, .63, wood)
          box(u - w * .23, v + sign * d * .5, foot + .7, .39, .105, .46, '#ffb653')
          box(u, v + sign * d * .55, eave - .15, w * 1.10, .12, .12, wood)
        }
      }
      box(u + .31 * w, v + .12 * d, eave, .35, .37, pitch + .43, '#87766b')
      box(u, v, eave + pitch - .028, w * 1.13, .12, .12, wood)
    }
    if (use === 'farm') {
      cottage(.05 * width, 0, 3.65 + random(), 2.85 + random() * .75, 1.7 + random() * .57)
      if (!minimal && width > 9) cottage(-.33 * width, depth * .18, 2.45, 2.35, 1.3)
      continue
    }
    // Коническая башня, высокий колпак и четыре полотняных крыла.
    const top = 4.7, peak = local(0, 0, 6.46)
    for (let i = 0; i < 10; i++) {
      const a = i * Math.PI / 5, b = (i + 1) * Math.PI / 5
      const point = (r: number, t: number, h: number) => local(Math.cos(t) * r, Math.sin(t) * r, h)
      const light = .81 - .34 * Math.cos(a - .29)
      quad(point(1.7, a, -1.6), point(1.7, b, -1.6), point(.96, b, top), point(.96, a, top), '#c9b698', light)
      quad(point(1.4, a, top), point(1.4, b, top), peak, peak, tile, light)
      if (!minimal) {
        quad(point(1.73, a, -1), point(1.73, b, -1), point(1.5, b, .63), point(1.5, a, .63), '#695948', light)
        quad(point(1.45, a, 2.14), point(1.45, b, 2.14), point(1.43, b, 2.34), point(1.43, a, 2.34), '#614532', light)
        quad(point(1.18, a, 4.54), point(1.18, b, 4.54), point(1.18, b, 4.75), point(1.18, a, 4.75), '#483934', light)
        if (i % 2) quad(point(1.25, a + .17, 3.08), point(1.25, b - .17, 3.08), point(1.19, b - .17, 3.72), point(1.19, a + .17, 3.72), '#554026', light)
      }
    }
    box(0, 1.45, -.25, .6, .15, 1.6, '#624334')
    for (let i = 0; i < 4; i++) {
      const a = .62 + i * Math.PI / 2
      const sail = (r: number, width: number) => local(r * Math.cos(a) + width * Math.sin(a), 1.63, top + r * Math.sin(a) - width * Math.cos(a))
      quad(sail(0, -.057), sail(3.43, -.057), sail(3.43, .057), sail(0, .057), '#5a3a2a')
      quad(sail(.82, .05), sail(3.3, .05), sail(3.3, .66), sail(.82, .48), '#ebd6a5')
      if (!minimal) for (let j = 0; j < 5; j++) {
        const r = 1.02 + j * .51, tip = .50 + j * .04
        const rib = (distance: number, across: number) => local(distance * Math.cos(a) + across * Math.sin(a), 1.645, top + distance * Math.sin(a) - across * Math.cos(a))
        quad(rib(r, 0), rib(r, tip), rib(r + .03, tip), rib(r + .03, 0), '#806142')
      }
    }
    box(0, 1.68, top - .19, .38, .32, .38, '#56372d')
  }
  if (!indices.length) return null
  const mesh = new THREE.BufferGeometry()
  mesh.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3))
  mesh.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3))
  mesh.setIndex(indices)
  const farms = new THREE.Mesh(mesh, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide }))
  farms.name = 'surroundings-farms'
  farms.raycast = () => {}
  return farms
}
