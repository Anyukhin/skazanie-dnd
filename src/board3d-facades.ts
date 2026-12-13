import * as THREE from 'three'
import type { TacticalEdge, TacticalMap, TacticalZone } from './types'

/** Облик берём из раскрытого помещения. Например, у конюшни и постоялого
 * двора разная кровля, а у кухни и зала одного дома одинаковая отделка. */
export function houseStyle(map: TacticalMap, zone?: TacticalZone) {
  if (!zone || zone.kind !== 'interior' || zone.wall
    || !['astohan-mittlayd', 'astohan-redstone'].includes(map.locationId)) return
  const name = zone.id.split('-')[0]
  const barn = /^(stable|ferry|boathouse|grain|woodcutter|carpenter|shepherd)$/.test(name)
  const masonry = /^(smith|smithy|temple|bakery|baker|smokehouse|salting|mill)$/.test(name)
  const tall = /^(inn|tavern|elder|headman|mill|temple|toll|weigher|lars|carpenter)$/.test(name)
  const workshop = /^(weaver|chandlery|cooper|herbalist|cobbler|net|bakery|tavern|inn|carpenter)$/.test(name)
  const index = [...name].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 0)
  const plaster = ['#fae7bc', '#efc68e', '#e3ead5', '#ffc49e', '#ffe8d8']
  const paints = ['#24615c', '#91352d', '#436478', '#506837', '#973f23']
  const body = barn ? 'planks' : masonry ? 'stone' : 'plaster'
  const tint = barn ? '#dfc6ad' : masonry ? '#ebd7bb' : plaster[index % plaster.length]
  return {
    body, tint, barn, tall, workshop, paint: paints[(index >>> 3) % paints.length],
    height: tall ? 3.78 + (index % 4) * .16 : 2.2 + (index % 4) * .11,
    pitch: barn ? .32 : masonry ? .49 : .4 + (index % 3) * .063,
  }
}

type House = NonNullable<ReturnType<typeof houseStyle>>
type Plan = { minX: number; minY: number; maxX: number; maxY: number; baseY: number }

/** Наружная отделка в одну отрисовку на дом. Местная ось Z обращена на
 * улицу. Проёмы первого этажа всегда остаются сквозными на заданных рёбрах. */
export function houseFacade(rect: Plan, edges: TacticalEdge[], house: House, height: number,
  ridgeAlongX: boolean, rise: number, overhang: number, geometry: THREE.BoxGeometry, material: THREE.Material) {
  const transforms: THREE.Matrix4[] = [], colors: THREE.Color[] = []
  const beam = '#492c23', oak = '#825133', lime = '#e6cc98', iron = '#342d2a'
  const { paint, tall, barn, workshop } = house
  const frame = new THREE.Matrix4()
  function box(x: number, y: number, z: number, w: number, h: number, d: number, color: string, angle = 0, tilt = 0) {
    const m = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(tilt, 0, angle))
    m.scale(new THREE.Vector3(w, h, d)).setPosition(x, y, z)
    transforms.push(m.premultiply(frame))
    colors.push(new THREE.Color(color))
  }
  function windowAt(x: number, y: number, glazing: boolean, shutters: boolean) {
    if (glazing) {
      box(x, y, .1, .61, .93, .052, '#272629')
      for (const s of [-1, 1]) for (const t of [-1, 1]) {
        box(x + s * .138, y + t * .222, .132, .235, .398, .026, t > 0 ? '#ebb576' : '#96633f')
      }
    }
    for (const s of [-1, 1]) {
      box(x + .325 * s, y, .122, .078, 1.03, .116, beam)
      if (!shutters) continue
      box(x + s * .515, y, .12, .268, .9, .063, paint)
      for (const t of [-1, 1]) box(x + s * .515, y + t * .32, .16, .264, .049, .03, oak)
      box(x + s * .515, y, .158, .62, .041, .025, oak, s * 1.23)
    }
    box(x, y - .513, .164, .874, .086, .24, oak)
    box(x, y + .519, .14, .843, .094, .164, beam)
    box(x, y + .536, .229, .755, .024, .012, lime)
  }
  const width = rect.maxX + 1 - rect.minX, depth = rect.maxY + 1 - rect.minY
  const cx = rect.minX + width / 2, cz = rect.minY + depth / 2
  for (const horizontal of [true, false]) for (const sign of [-1, 1]) {
    const span = horizontal ? width : depth, half = span / 2
    const x = horizontal ? cx : cx + sign * width / 2
    const z = horizontal ? cz + sign * depth / 2 : cz
    frame.makeRotationY(horizontal ? sign > 0 ? 0 : Math.PI : sign * Math.PI / 2).setPosition(x, rect.baseY, z)
    const face = edges.filter(e => horizontal ? e.dir === 's' && e.y + 1 === z : e.dir === 'e' && e.x + 1 === x)
    if (face.length !== span) continue
    const at = (e: TacticalEdge) => sign * (horizontal ? e.x + .5 - cx : cz - e.y - .5)
    const openings = face.filter(e => e.kind !== 'wall')
    box(0, height - .129, .105, span + .19, .145, .175, beam)
    box(0, 1.44, .117, span, .137, .084, beam)
    box(0, 1.513, .124, span, .029, .104, oak)
    for (const edge of face) {
      const u = at(edge)
      if (edge.kind === 'door') {
        for (const s of [-1, 1]) box(u + s * .471, .733, .118, .096, 1.46, .106, beam)
        box(u, 1.54, .168, 1.156, .123, .246, oak)
        box(u, .039, .179, 1.075, .067, .28, '#a08c74')
        const stripes = workshop ? 9 : 5
        for (let j = 0; j < stripes; j++) {
          const color = workshop ? j % 2 ? lime : paint : oak
          const a = u + (j - (stripes - 1) / 2) * .234
          box(a, 1.87, .457, .234, .067, .842, color, 0, .344)
          box(a, 1.675, .846, .232, .135, .045, color)
        }
        for (const s of [-1, 1]) box(u + s * .506, 1.591, .444, .073, .082, .713, beam, 0, -.346)
      } else {
        box(u, .119, .108, .996, .23, .102, ['#756354', '#857363', '#96806c'][Math.abs(Math.floor(u)) % 3])
        if (edge.kind === 'window') windowAt(u, .756, false,
          Math.abs(u) < half - .66 && !openings.some(e => e !== edge && Math.abs(at(e) - u) <= 1))
      }
    }
    const bays = Math.max(2, Math.round(span / 2.36)), bay = span / bays
    for (let i = 0; i <= bays; i++) {
      const u = -half + i * bay
      const base = !i || i === bays || openings.every(e => Math.abs(at(e) - u) > .71) ? 0 : 1.5
      box(u, (height + base - .09) / 2, .114, .128, height - .09 - base, .129, beam)
      if (!i) continue
      const mid = u - bay / 2
      if (tall) windowAt(mid, (height + 1.44) / 2, true, !barn)
      for (const s of [-1, 1]) {
        box(mid + s * (bay / 2 - .247), height - .397, .103, .64, .084, .083, beam, s * .779)
      }
    }
    if (horizontal === ridgeAlongX) continue
    for (const s of [-1, 1]) {
      const run = half + overhang
      box(s * run / 2, height + rise / 2 - .042, overhang + .023, Math.hypot(run, rise) + .09,
        .128, .113, beam, -s * Math.atan2(rise, run))
    }
    box(0, height + rise * .49, overhang + .02, .112, rise, .097, beam)
    box(0, height + .478, overhang + .082, .634, .633, .06, beam)
    for (let j = -2; j <= 2; j++) box(0, height + .48 + j * .103, overhang + .127, .542, .065, .072, paint, 0, .34)
  }
  // Низ трубы проходит под скат. У сараев и складов нет печного отопления.
  if (!barn) {
    const span = (ridgeAlongX ? depth : width) / 2 + overhang
    const run = (ridgeAlongX ? width : depth) * .246
    frame.makeRotationY(ridgeAlongX ? 0 : Math.PI / 2).setPosition(cx, rect.baseY, cz)
    const y = height + rise * .74
    box(run, y + .292, span * .26, .461, 1.127, .435, '#9d6247')
    for (const h of [.636, .813]) box(run, y + h, span * .26, .54, .082, .52, '#c18a65')
    box(run, y + .867, span * .26, .345, .022, .324, iron)
  }
  const mesh = new THREE.InstancedMesh(geometry, material, transforms.length)
  mesh.name = 'house-facade:' + rect.minX + ',' + rect.minY
  transforms.forEach((m, i) => { mesh.setMatrixAt(i, m); mesh.setColorAt(i, colors[i]) })
  mesh.castShadow = mesh.receiveShadow = true
  return mesh
}