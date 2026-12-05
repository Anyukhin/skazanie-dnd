/**
 * Объёмное пламя горящей земли на 3D-доске (этап Г2 плана): языки огня и
 * искры над клетками, которые сервер пометил горящими (`terrain-marks.ts`).
 *
 * Все языки — один `InstancedMesh`, искры — второй: две отрисовки на любое
 * число клеток. Своих шейдеров и источников света нет — пламя светится
 * аддитивным материалом. `update(seconds)` не выделяет память.
 */

import * as THREE from 'three'
import { terrainHeightAt } from './board3d-terrain'
import { terrainNoise } from './terrain-marks'
import type { TacticalMap } from './types'

export type BurningCell = { x: number; y: number; seed: number }

/** Сколько клеток получают пламя: дальше огонь показывает только жар на земле. */
export const BURNING_GROUND_CELL_LIMIT = 96
const TONGUES_PER_CELL = 3
const SPARKS_PER_CELL = 1

/** Язык пламени: капля вдоль +Y от нуля до единицы, горячее основание, гаснущий кончик. */
function flameGeometry() {
  const profile: THREE.Vector2[] = []
  for (let index = 0; index <= 8; index += 1) {
    const y = index / 8
    profile.push(new THREE.Vector2(Math.max(.001, Math.sin(Math.PI * y ** .6) * (1 - .4 * y)), y))
  }
  const geometry = new THREE.LatheGeometry(profile, 7)
  const positions = geometry.getAttribute('position') as THREE.BufferAttribute
  const colors = new Float32Array(positions.count * 3)
  for (let index = 0; index < positions.count; index += 1) {
    const y = Math.max(0, Math.min(1, positions.getY(index)))
    // Основание жёлтое, середина оранжевая, кончик красный и почти прозрачный.
    const fade = 1 - Math.max(0, (y - .45) / .55) ** 1.4
    colors[index * 3] = fade
    colors[index * 3 + 1] = fade * (1 - .62 * y)
    colors[index * 3 + 2] = fade * Math.max(0, .42 - y)
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3))
  return geometry
}

export function createBurningGround3D(cells: ReadonlyArray<BurningCell>, map: TacticalMap) {
  const shown = cells.slice(0, BURNING_GROUND_CELL_LIMIT)
  const group = new THREE.Group()
  group.name = 'burning-ground'
  const flame = flameGeometry()
  const spark = new THREE.SphereGeometry(1, 5, 4)
  const flameMaterial = new THREE.MeshBasicMaterial({
    color: new THREE.Color('#ff9a3c').multiplyScalar(1.25), vertexColors: true, transparent: true, opacity: .62,
    blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
  })
  const sparkMaterial = new THREE.MeshBasicMaterial({
    color: new THREE.Color('#ffc86a').multiplyScalar(2.2), transparent: true, opacity: .95, blending: THREE.AdditiveBlending, depthWrite: false,
  })
  const tongues = new THREE.InstancedMesh(flame, flameMaterial, Math.max(1, shown.length * TONGUES_PER_CELL))
  const sparks = new THREE.InstancedMesh(spark, sparkMaterial, Math.max(1, shown.length * SPARKS_PER_CELL))
  tongues.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
  sparks.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
  tongues.frustumCulled = sparks.frustumCulled = false
  group.add(tongues, sparks)

  const roots = shown.flatMap((cell) => Array.from({ length: TONGUES_PER_CELL }, (_, index) => {
    const seed = cell.seed * 97 + index * 13.7
    return {
      x: cell.x + .5 + (terrainNoise(seed) - .5) * .62,
      z: cell.y + .5 + (terrainNoise(seed + 3.1) - .5) * .62,
      ground: terrainHeightAt(map, cell.x, cell.y) + .03,
      height: .34 + .34 * terrainNoise(seed + 5.9),
      width: .1 + .07 * terrainNoise(seed + 8.3),
      phase: terrainNoise(seed + 1.7) * Math.PI * 2,
      rate: 5.5 + 4 * terrainNoise(seed + 2.9),
    }
  }))
  const motes = shown.map((cell) => ({
    x: cell.x + .5 + (terrainNoise(cell.seed * 41) - .5) * .5,
    z: cell.y + .5 + (terrainNoise(cell.seed * 59) - .5) * .5,
    ground: terrainHeightAt(map, cell.x, cell.y) + .1,
    phase: terrainNoise(cell.seed * 73),
    rate: .45 + .4 * terrainNoise(cell.seed * 83),
  }))
  const matrix = new THREE.Matrix4()
  const position = new THREE.Vector3()
  const scale = new THREE.Vector3()
  const lean = new THREE.Quaternion()
  const euler = new THREE.Euler()

  const update = (seconds: number) => {
    roots.forEach((root, index) => {
      // Язык дышит: высота и наклон гуляют со своей частотой.
      const breath = .72 + .28 * Math.sin(seconds * root.rate + root.phase) + .1 * Math.sin(seconds * root.rate * 2.3 + root.phase * 1.7)
      euler.set(Math.sin(seconds * 2.1 + root.phase) * .16, 0, Math.cos(seconds * 1.7 + root.phase * 1.3) * .16)
      lean.setFromEuler(euler)
      position.set(root.x, root.ground, root.z)
      scale.set(root.width, root.height * breath, root.width)
      tongues.setMatrixAt(index, matrix.compose(position, lean, scale))
    })
    motes.forEach((mote, index) => {
      const life = (seconds * mote.rate + mote.phase) % 1
      position.set(mote.x + Math.sin(life * 9 + mote.phase * 6) * .07, mote.ground + life * .95, mote.z)
      const size = .022 * (1 - life * .7)
      scale.set(size, size, size)
      sparks.setMatrixAt(index, matrix.compose(position, lean.identity(), scale))
    })
    tongues.instanceMatrix.needsUpdate = true
    sparks.instanceMatrix.needsUpdate = true
  }
  update(0)

  return {
    group,
    /** Число клеток с пламенем: для тестов и отладки. */
    cellCount: shown.length,
    update,
    dispose() {
      group.removeFromParent()
      flame.dispose(); spark.dispose(); flameMaterial.dispose(); sparkMaterial.dispose()
      tongues.dispose(); sparks.dispose()
    },
  }
}
