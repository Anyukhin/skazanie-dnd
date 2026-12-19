import * as THREE from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'

export const mineGalleries = [57.77, 54.23, 50.55]
export const gateHeights = [[52, 2.19], [48, 1.94]]

/** У Жаровни — разбитые ворота культа. У шахты — затяжки над путями. */
export function entranceSupports(hot: boolean, visible: (at: number) => boolean, tier: 'both' | 'posts' | 'lintel' = 'both') {
  const pieces: [THREE.Matrix4, THREE.Color][] = []
  const oak = '#946246', iron = '#514444', gold = '#e5ae58', basalt = '#88767a', rim = '#bf9873'
  function box(x: number, y: number, z: number, w: number, h: number, d: number, color: string, lean = 0) {
    const matrix = hot ? new THREE.Matrix4().makeRotationZ(lean) : new THREE.Matrix4().makeRotationX(lean)
    pieces.push([matrix.scale(new THREE.Vector3(w, h, d)).setPosition(x, y, z), new THREE.Color(color)])
  }
  // Сверху остаются боковые опоры, перекрытие не заслоняет клетки пути.
  const post = tier === 'lintel' ? () => {} : box
  const beam = tier === 'posts' ? () => {} : box
  if (hot) {
    for (const [z, height] of gateHeights) {
      if (!visible(z)) continue
      for (const sign of [-1, 1]) {
        const x = 60.5 + 1.57 * sign
        for (let j = 0; j < 6; j++) {
          const chipped = sign === 1 && z === 52 && j === 3
          post(x + (chipped ? .055 : 0), (j + .5) * height / 6, z, chipped ? .24 : .35, height / 6 - .009, .51, j % 3 ? basalt : rim, .03 * sign)
        }
        for (const y of [.12, height - .105]) {
          post(x, y, z, .44, .175, .62, rim)
          post(x, y, z, .45, .046, .637, gold)
        }
        beam(x - sign * .235, height - .18, z, .88, .18, .34, basalt, -.72 * sign)
      }
      beam(60.5, height + .075, z, 3.66, .22, .47, basalt)
      for (const side of [-1, 1]) {
        for (let j = -5; j <= 5; j++) {
          if ((j === -3 && z === 52) || (j === 2 && z === 48)) continue
          beam(60.5 + j * .301, height + .078, z + side * .246, .22, .09, .026, rim)
        }
        for (let j = 0; j < 3; j++) {
          const d = .38 - .118 * j
          beam(60.5, height + .04, z + side * (.26 + .036 * j), d, d, .072, j === 1 ? iron : gold, Math.PI / 4)
        }
      }
    }
  } else {
    for (const x of mineGalleries) {
      if (!visible(x)) continue
      beam(x, 2.11, 28.5, .235, .24, 3.35, oak)
      for (const s of [-1, 1]) {
        const z = 28.5 + s * 1.436
        post(x, 1, z, .184, 2, .185, oak)
        beam(x, 1.724, z - s * .307, .126, .138, .89, oak, s * .77)
        for (const y of [.16, 1.5, 1.919]) post(x, y, z, .206, .099, .21, iron)
      }
    }
  }
  function finish(rock: () => THREE.Texture | null) {
    if (!pieces.length) return null
    const mesh = new THREE.InstancedMesh(new RoundedBoxGeometry(1, 1, 1, 1, .051), new THREE.MeshStandardMaterial({ map: rock() }), pieces.length)
    pieces.forEach(([matrix, tint], i) => { mesh.setMatrixAt(i, matrix); mesh.setColorAt(i, tint) })
    mesh.receiveShadow = mesh.castShadow = true
    mesh.name = hot ? 'vulkanis-gate' : 'mine-beams'
    return mesh
  }
  return { box, finish }
}
