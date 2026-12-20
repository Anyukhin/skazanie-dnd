import * as THREE from 'three'
import { dressDoors } from './doors'
import { edgeList } from '../../src/tactical-map-client'
import { edgeCenter } from '../../src/board3d-walls'
import type { TacticalMap } from '../../src/types'
import type { createBoard3DScene } from '../../src/board3d-scene'

type Board = ReturnType<typeof createBoard3DScene>
export { makeSpace } from '../../src/astohan-scenery/landing-space'
import type { makeSpace } from '../../src/astohan-scenery/landing-space'
type Block = ReturnType<typeof makeSpace>['block']

export function furnish(map: TacticalMap, board: Board, block: Block, scene: THREE.Scene) {
  // Продолжаем стены выше тактического среза. Колонны строятся в palace.ts.
  const posts: [THREE.Matrix4, THREE.Color][] = []
  const oak = '#53372e', dark = '#342126', gilt = '#cb9652'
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
  // Заполняем открытые полки с обеих сторон.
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
