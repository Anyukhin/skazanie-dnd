import * as THREE from 'three'
import { additive, batch, type resources } from './spell-showcase-kit'

type Surface = Pick<ReturnType<typeof resources>, 'track' | 'material'>

/**
 * Рассеянный свет в воздухе без постобработки. Четыре пересекающиеся плоскости
 * с нормалями тетраэдра дают мягкую сердцевину при вращении камеры. Один
 * экземпляр на весь блик, независимо от его размера и угла наблюдения.
 */
export function radiance(group: THREE.Group, surface: Surface, count: number, color: string, opacity = .35, pattern = falloff) {
  const positions: number[] = [], uv: number[] = [], indices: number[] = []
  for (const [x, y, z] of [[1, 1, 1], [-1, -1, 1], [-1, 1, -1], [1, -1, -1]]) {
    const turn = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), new THREE.Vector3(x, y, z).normalize())
    const base = positions.length / 3
    for (const [u, v] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
      const point = new THREE.Vector3(2 * u - 1, 2 * v - 1, 0).applyQuaternion(turn)
      positions.push(point.x, point.y, point.z)
      uv.push(u, v)
    }
    indices.push(base, base + 1, base + 2, base + 2, base + 1, base + 3)
  }
  const geometry = surface.track(new THREE.BufferGeometry())
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
  geometry.setIndex(indices)
  const size = Math.sqrt(pattern.length / 4)
  const map = new THREE.DataTexture(pattern, size, size)
  map.magFilter = map.minFilter = THREE.LinearFilter
  map.needsUpdate = true
  const material = surface.material(additive(color, opacity, { map, side: THREE.DoubleSide, forceSinglePass: true }))
  material.addEventListener('dispose', () => map.dispose())
  return batch(group, geometry, material, count)
}

// Данные общие, сама текстура освобождается вместе с материалом эффекта.
const SIZE = 48
const falloff = new Uint8Array(SIZE * SIZE * 4).fill(255)
for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) {
  const r = Math.hypot(2 * x + 1 - SIZE, 2 * y + 1 - SIZE) / SIZE
  falloff[(y * SIZE + x) * 4 + 3] = Math.round(255 * Math.max(0, 1 - r) ** 2.8)
}
