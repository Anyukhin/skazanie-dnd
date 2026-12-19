import * as THREE from 'three'

export const clamp01 = (value: number) => Math.max(0, Math.min(1, Number(value) || 0))
export const smoothstep = (from: number, to: number, value: number) => {
  const t = clamp01((value - from) / Math.max(1e-6, to - from))
  return t * t * (3 - 2 * t)
}

/** Детерминированный шум: рисунок один и тот же при повторе реплики. */
export const noise = (seed: number) => {
  const value = Math.sin(seed * 12.9898 + 78.233) * 43758.5453
  return value - Math.floor(value)
}

export const UP = new THREE.Vector3(0, 1, 0)
export const matrix = new THREE.Matrix4()
export const quaternion = new THREE.Quaternion()
export const identity = new THREE.Quaternion()
export const scaleVector = new THREE.Vector3()
export const direction = new THREE.Vector3()
export const tint = new THREE.Color()
export const HIDDEN = new THREE.Matrix4().makeScale(0, 0, 0)

export function glow(color: THREE.ColorRepresentation, strength: number) {
  return new THREE.Color(color).multiplyScalar(strength)
}

export function additive(color: THREE.ColorRepresentation, opacity: number, extra: THREE.MeshBasicMaterialParameters = {}) {
  return new THREE.MeshBasicMaterial({ color, transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false, ...extra })
}

export function resources() {
  const geometries = new Set<THREE.BufferGeometry>()
  const materials = new Set<THREE.Material>()
  return {
    track: <T extends THREE.BufferGeometry>(geometry: T) => { geometries.add(geometry); return geometry },
    material: <T extends THREE.Material>(value: T) => { materials.add(value); return value },
    dispose(group: THREE.Group) {
      group.removeFromParent()
      // Матрицы и цвета экземпляров принадлежат самому InstancedMesh.
      group.traverse((child) => { if (child instanceof THREE.InstancedMesh) child.dispose() })
      geometries.forEach((geometry) => geometry.dispose())
      materials.forEach((entry) => entry.dispose())
    },
  }
}

/** Слой одинаковых деталей одной отрисовкой. Яркость — цветом экземпляра. */
export function batch(group: THREE.Group, geometry: THREE.BufferGeometry, material: THREE.Material, count: number) {
  const mesh = new THREE.InstancedMesh(geometry, material, Math.max(1, count))
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
  for (let index = 0; index < mesh.count; index += 1) {
    mesh.setMatrixAt(index, HIDDEN)
    mesh.setColorAt(index, tint.setScalar(1))
  }
  group.add(mesh)
  return {
    mesh,
    /** Деталь в точке: масштаб по осям, яркость 0…1. */
    place(index: number, position: THREE.Vector3, sx: number, sy = sx, sz = sx, brightness = 1, rotation: THREE.Quaternion = identity) {
      if (index >= mesh.count) return
      mesh.setMatrixAt(index, matrix.compose(position, rotation, scaleVector.set(sx, sy, sz)))
      mesh.setColorAt(index, tint.setScalar(clamp01(brightness)))
    },
    /** Деталь с основанием в `from`, вытянутая до `to` (геометрия растёт вдоль +Y от нуля). */
    stretch(index: number, from: THREE.Vector3, to: THREE.Vector3, radius: number, brightness = 1) {
      if (index >= mesh.count) return
      direction.subVectors(to, from)
      const length = direction.length()
      if (length < 1e-4 || brightness <= .004) { mesh.setMatrixAt(index, HIDDEN); return }
      quaternion.setFromUnitVectors(UP, direction.multiplyScalar(1 / length))
      mesh.setMatrixAt(index, matrix.compose(from, quaternion, scaleVector.set(radius, length, radius)))
      mesh.setColorAt(index, tint.setScalar(clamp01(brightness)))
    },
    hide(index: number) {
      if (index < mesh.count) mesh.setMatrixAt(index, HIDDEN)
    },
    hideAll() {
      for (let index = 0; index < mesh.count; index += 1) mesh.setMatrixAt(index, HIDDEN)
    },
    commit() {
      mesh.instanceMatrix.needsUpdate = true
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
    },
  }
}

/** Язык пламени: капля вдоль +Y от нуля до единицы, горячее основание, гаснущий кончик. */
export function flameGeometry(segments: number) {
  const profile: THREE.Vector2[] = []
  const steps = 9
  for (let index = 0; index <= steps; index += 1) {
    const y = index / steps
    profile.push(new THREE.Vector2(Math.max(.001, Math.sin(Math.PI * y ** .62) * (1 - .35 * y)), y))
  }
  const geometry = new THREE.LatheGeometry(profile, segments)
  const positions = geometry.getAttribute('position') as THREE.BufferAttribute
  const colors = new Float32Array(positions.count * 3)
  for (let index = 0; index < positions.count; index += 1) {
    const level = .05 + .95 * (1 - smoothstep(.5, 1, clamp01(positions.getY(index))))
    colors[index * 3] = colors[index * 3 + 1] = colors[index * 3 + 2] = level
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3))
  return geometry
}
