import type { CityJob } from '../../src/types'
import props from '../../rust/crates/sk-rules/src/geometry/stormberg/job-obstacles.json' with { type: 'json' }

export const jobProps = props
const obstacles = Object.values(props)

// При проверке шага берём ближайшую к центру точку отрезка.
// Если декор появился под героем, разрешаем идти от центра наружу.
export function jobBlocked(jobs: readonly CityJob[], x: number, z: number, previousX?: number, previousZ?: number): boolean {
  for (const { kind, stage, site } of jobs) {
    if (!site || (stage !== 'active' && stage !== 'investigating')) continue
    for (const prop of obstacles) {
      if (kind !== prop.kind || ('stage' in prop && prop.stage !== stage)) continue
      const cx = site.x + prop.x, cz = site.z + prop.z
      if (previousX === undefined || previousZ === undefined) {
        if ((x - cx) ** 2 + (z - cz) ** 2 < prop.radius ** 2) return true
        continue
      }
      const u = previousX - cx, v = previousZ - cz
      const dx = x - previousX, dz = z - previousZ
      const dot = u * dx + v * dz
      if (dot >= 0) continue
      const t = Math.min(1, -dot / (dx * dx + dz * dz))
      if ((u + t * dx) ** 2 + (v + t * dz) ** 2 < prop.radius ** 2) return true
    }
  }
  return false
}
