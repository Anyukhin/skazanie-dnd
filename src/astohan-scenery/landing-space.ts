import * as THREE from 'three'

const radius = .19
const clamp = THREE.MathUtils.clamp
export function makeSpace(passes = 2) {
  type Frame = { local: THREE.Matrix4; world: THREE.Matrix4 }
  type Solid = { box: THREE.Box3; frame?: Frame; overhead: boolean }
  const buckets = new Map<number, Solid[]>()
  const moving: Solid[] = []
  const cellKey = (x: number, z: number) => 1024 * Math.floor(x / 8) + Math.floor(z / 8)
  const around = (p: THREE.Vector3) => buckets.get(cellKey(p.x, p.z)) ?? []
  const stand = new THREE.Vector3()
  function overlaps(p: THREE.Vector3, solids: Solid[]) {
    for (const { box: { min, max }, frame, overhead } of solids) {
      if (overhead) continue
      const q = frame ? localPoint.copy(p).applyMatrix4(frame.local) : p
      if (q.x < min.x - radius || q.x > max.x + radius || q.z < min.z - radius || q.z > max.z + radius) continue
      const dx = q.x - clamp(q.x, min.x, max.x), dz = q.z - clamp(q.z, min.z, max.z)
      if (dx * dx + dz * dz < (radius - 1e-6) ** 2) return true
    }
    return false
  }
  function canStand(x: number, z: number, y: number) {
    // Поиск старта проверяет тысячи точек. Не копируем списки препятствий.
    stand.set(x, y, z)
    return !overlaps(stand, around(stand)) && !overlaps(stand, moving)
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
      for (let pass = 0; pass < passes; pass++) for (const { box: { min, max }, frame, overhead } of solids) {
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
