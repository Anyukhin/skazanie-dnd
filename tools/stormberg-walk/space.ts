import * as THREE from 'three'
import { dressDoors } from './doors'
import { edgeList } from '../../src/tactical-map-client'
import { edgeCenter } from '../../src/board3d-walls'
import type { TacticalMap } from '../../src/types'
import type { createBoard3DScene } from '../../src/board3d-scene'

type Board = ReturnType<typeof createBoard3DScene>
const radius = .19
const clamp = THREE.MathUtils.clamp
export function makeSpace() {
  type Frame = { local: THREE.Matrix4; world: THREE.Matrix4 }
  type Solid = { box: THREE.Box3; frame?: Frame; overhead: boolean }
  const buckets = new Map<number, Solid[]>()
  const moving: Solid[] = []
  const cellKey = (x: number, z: number) => 1024 * Math.floor(x / 8) + Math.floor(z / 8)
  const around = (p: THREE.Vector3) => buckets.get(cellKey(p.x, p.z)) ?? []
  function canStand(x: number, z: number, y: number) {
    const p = new THREE.Vector3(x, y, z)
    for (const { box, frame, overhead } of [...moving, ...around(p)]) {
      if (overhead) continue
      const q = frame ? localPoint.copy(p).applyMatrix4(frame.local) : p
      const dx = q.x - clamp(q.x, box.min.x, box.max.x), dz = q.z - clamp(q.z, box.min.z, box.max.z)
      if (Math.hypot(dx, dz) < radius - 1e-6) return false
    }
    return true
  }
  const localPoint = new THREE.Vector3()
  const localRay = new THREE.Ray()
  function block(x1: number, z1: number, x2: number, z2: number, h: number, y = 0, frame?: Frame, overhead = false) {
    const box = new THREE.Box3(new THREE.Vector3(x1, y, z1), new THREE.Vector3(x2, h, z2))
    const solid = { box, frame, overhead }
    if (frame) moving.push(solid)
    // Запас покрывает максимальное плечо камеры и радиус персонажа.
    else for (let x = Math.floor((x1 - 4.3) / 8); x <= Math.floor((x2 + 4.3) / 8); x++) {
      for (let z = Math.floor((z1 - 4.3) / 8); z <= Math.floor((z2 + 4.3) / 8); z++) {
        const key = x * 1024 + z
        if (!buckets.has(key)) buckets.set(key, [])
        buckets.get(key)!.push(solid)
      }
    }
    return box
  }
  // Диск скользит вдоль грани, включая скругление у торцов. Малые подшаги
  // сохраняют непроходимость тонких стен даже при редких кадрах.
  function move(p: THREE.Vector3, dx: number, dz: number) {
    const steps = Math.ceil(Math.hypot(dx, dz) / .055)
    if (!steps) return
    const solids = [...around(p), ...moving]
    for (let i = 0; i < steps; i++) {
      p.x += dx / steps
      p.z += dz / steps
      for (let pass = 0; pass < 2; pass++) for (const { box: { min, max }, frame, overhead } of solids) {
        const q = frame ? localPoint.copy(p).applyMatrix4(frame.local) : p
        if (overhead || q.x < min.x - radius || q.x > max.x + radius || q.z < min.z - radius || q.z > max.z + radius) continue
        const x = q.x - clamp(q.x, min.x, max.x), z = q.z - clamp(q.z, min.z, max.z)
        const d = Math.hypot(x, z)
        if (d >= radius || !d) continue
        q.x += x * (radius / d - 1)
        q.z += z * (radius / d - 1)
        if (frame) p.copy(q).applyMatrix4(frame.world)
      }
    }
  }
  const ray = new THREE.Ray()
  const padded = new THREE.Box3(), hit = new THREE.Vector3()
  function clearance(origin: THREE.Vector3, direction: THREE.Vector3, limit: number) {
    ray.set(origin, direction)
    for (const { box, frame } of [...around(origin), ...moving]) {
      const probe = frame ? localRay.copy(ray).applyMatrix4(frame.local) : ray
      padded.copy(box).expandByScalar(.085)
      if (probe.intersectBox(padded, hit)) limit = Math.min(limit, hit.distanceTo(probe.origin) - .025)
    }
    return Math.max(.035, limit)
  }
  return { block, move, clearance, canStand }
}
type Block = ReturnType<typeof makeSpace>['block']

export function furnish(map: TacticalMap, board: Board, block: Block, scene: THREE.Scene) {
  // Продолжаем стены выше тактического среза и доводим колонны до потолка.
  const posts: [THREE.Matrix4, THREE.Color][] = []
  const oak = '#53372e', dark = '#342126', gilt = '#cb9652', stone = '#a08b77'
  function cube(x: number, y: number, z: number, w: number, h: number, d: number, color: string) {
    posts.push([new THREE.Matrix4().makeScale(w, h, d).setPosition(x, y, z), new THREE.Color(color)])
  }
  const ceiling = 3.2
  for (const edge of edgeList(map)) {
    const { x, z } = edgeCenter(edge)
    const horizontal = edge.dir === 's'
    const along = (offset: number, y: number, width: number, height: number, depth: number, color: string) => {
      if (horizontal) cube(x + offset, y, z, width, height, depth, color)
      else cube(x, y, z + offset, depth, height, width, color)
    }
    function solid(a: number, b: number, bottom = 0) {
      if (horizontal) block(x + a, z - .12, x + b, z + .12, ceiling, bottom, undefined, bottom > 0)
      else block(x - .12, z + a, x + .12, z + b, ceiling, bottom, undefined, bottom > 0)
    }
    const outside = z === 17 && x > 11 && x < 13
    const door = edge.kind === 'door'
    const base = outside ? 2 : door ? (horizontal ? 1.83 : 1.61) : 1.36
    along(0, (base + ceiling) / 2, 1, ceiling - base, .16, '#837065')
    along(0, base + .035, 1, .10, .235, oak)
    along(0, base + .10, 1, .025, .24, gilt)
    along(0, 3.08, 1, .19, .26, dark)
    along(0, 2.965, 1, .035, .29, gilt)
    if (outside) {
      solid(-.5, .5, base)
      const side = x < 12 ? -.5 : .5
      along(side, 1, .18, 2, .4, dark)
      along(side, 1, .055, 2, .42, gilt)
    } else if (door) {
      solid(-.5, .5, base)
      // В центре сдвоенного прохода нет ни косяка, ни невидимой преграды.
      for (const s of horizontal ? [x < 12 ? -1 : 1] : [-1, 1]) {
        along(s * .46, base / 2, .12, base, .26, oak)
        along(s * .46, base / 2, .028, base, .28, gilt)
        along(s * .46, base - .05, .17, .08, .31, gilt)
        solid(s < 0 ? -.5 : .4, s < 0 ? -.4 : .5)
      }
    } else {
      solid(-.5, .5)
      along(-.48, 2.21, .08, 1.56, .215, oak)
      along(0, 2.75, 1, .052, .20, oak)
    }
  }
  block(9, 2, 15, 2.34, ceiling)
  for (const x of [7, 15]) block(x, 4, x + 2, 4.34, ceiling)
  // Реальные габариты предметов позволяют огибать узкие канделябры и стол.
  for (const { propId, bounds: { min, max } } of board.getPropPickTargets()) {
    const pillar = propId.startsWith('gallery-pillar')
    const pad = pillar ? Math.max(0, .25 - (max.x - min.x) / 2) : 0
    block(min.x - pad, min.z - pad, max.x + pad, max.z + pad, pillar ? ceiling : max.y)
    if (!pillar) continue
    const x = (min.x + max.x) / 2, z = (min.z + max.z) / 2
    const span = clamp(max.x - min.x, .19, .40)
    cube(x, (max.y + ceiling) / 2, z, span, ceiling - max.y, span, stone)
    cube(x, (max.y + ceiling) / 2, z, span * .24, ceiling - max.y, span + .012, oak)
    for (const y of [max.y, ceiling - .27]) {
      cube(x, y, z, .56, .10, .56, oak)
      cube(x, y + .065, z, .59, .035, .59, gilt)
    }
    cube(x, ceiling - .12, z, .7, .19, .7, oak)
  }
  for (const [x, z, width, depth] of [[12, 3, 6, 2], [12, 9, 10, 10], [4, 8, 6, 6], [20, 8, 6, 6], [12, 15.5, 6, 3]]) {
    cube(x, ceiling + .1, z, width + .02, .2, depth, '#694c3b')
    block(x - width / 2, z - depth / 2, x + width / 2, z + depth / 2, ceiling + .2, ceiling - .18, undefined, true)
    for (let i = .5; i < depth; i += 2) {
      cube(x, ceiling - .065, z - depth / 2 + i, width, .13, .22, dark)
      cube(x, ceiling - .14, z - depth / 2 + i, width, .02, .08, gilt)
    }
    for (let i = 1; i < width; i += 2) cube(x - width / 2 + i, ceiling - .045, z, .13, .09, depth, oak)
  }
  // Заполняем открытые полки с обеих сторон и кладём раскрытый том
  // точно на поверхность восточного стола.
  const spines = ['#6b2632', '#1d5550', '#613831', '#293958', '#853e2d', '#2c4144']
  for (const x of [4, 20]) {
    for (let row = 0; row < 3; row++) for (let column = 0; column < 10; column++) {
      const key = row * 13 + column + x
      const h = .105 + (key * 5 % 7) * .009
      const spine = x - .26 + column * .058
      const y = .37 + row * .187
      cube(spine, y + h / 2, 5.57, .054, h, .11, spines[key % spines.length])
      cube(spine, y + h * .72, 5.628, .044, .009, .008, gilt)
    }
    const desk = board.getPropPickTargets().find(t => t.propId === (x === 4 ? 'council-table' : 'archive-desk'))!
    const surface = desk.bounds.max.y + .004
    const paper = '#ffe5ae'
    if (x === 20) {
      cube(x, surface + .009, 8, .39, .018, .30, '#762f31')
      for (const s of [-1, 1]) {
        cube(x + s * .092, surface + .039, 8, .178, .046, .278, paper)
        for (let line = 0; line < 10; line++) {
          cube(x + s * .092, surface + .063, 7.904 + line * .021, line % 4 === 3 ? .081 : .13, .002, .005, oak)
        }
      }
      cube(x, surface + .064, 8.08, .014, .003, .225, '#831b32')
    }
    for (let i = 0; i < 3; i++) {
      const stackX = x + (x === 4 ? .41 : .24), stackZ = x === 4 ? 7.68 : 7.75, y = surface + i * .065
      cube(stackX, y + .031, stackZ, .185, .046, .216, '#d7bc8d')
      for (const dy of [.005, .059]) cube(stackX, y + dy, stackZ, .20, .012, .23, spines[i])
      cube(stackX - .092, y + .031, stackZ, .016, .06, .23, spines[i])
    }
    // Книжные шкафы у стен повторяют рисунок тёмной рамы галереи.
    for (const center of [x - 1.53, x + 1.53]) {
      block(center - .75, 5.09, center + .75, 5.51, 2.45)
      cube(center, 1.17, 5.19, 1.48, 2.34, .18, dark)
      for (const s of [-1, 1]) {
        cube(center + s * .70, 1.21, 5.31, .092, 2.42, .42, oak)
        cube(center + s * .70, 1.23, 5.525, .021, 2.3, .018, gilt)
      }
      for (let row = 0; row < 8; row++) {
        const y = .18 + row * .308
        cube(center, y, 5.328, 1.46, .05, .37, oak)
        if (row === 7) break
        for (let col = 0; col < 16; col++) {
          const seed = row * 113 + col * 53 + Math.round(center * 35)
          const bx = center - .602 + col * .08
          const height = .158 + (seed % 11) * .008
          if (seed % 17 === 0) continue
          cube(bx, y + .025 + height / 2, 5.37, .075, height, .19, spines[seed % 6])
          cube(bx, y + .025 + height * .78, 5.47, .061, .016, .014, gilt)
        }
      }
      cube(center, 2.41, 5.315, 1.54, .088, .45, oak)
      cube(center, 2.36, 5.318, 1.51, .025, .445, gilt)
    }
  }
  const trim = new THREE.InstancedMesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial(), posts.length)
  posts.forEach(([matrix, tint], i) => { trim.setMatrixAt(i, matrix); trim.setColorAt(i, tint) })
  trim.receiveShadow = true
  scene.add(trim)
  return dressDoors(board, map, block)
}
