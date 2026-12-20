import { type Resources } from './board3d-prop-resources'
import { SCENERY_KIT, type SceneryKind } from './scenery-kit/catalog'
import { assemble, type Recipe } from './scenery-kit/workshop'
import * as interior from './scenery-kit/interior'
import * as market from './scenery-kit/market'
import * as journey from './scenery-kit/journey'
import * as wilds from './scenery-kit/wilds'
import * as decor from './scenery-kit/decor'

export { SCENERY_KIT, type SceneryKind, type SceneryAnchor, type SceneryGroup } from './scenery-kit/catalog'

const recipes: Record<SceneryKind, Recipe> = { ...interior, ...market, ...journey, ...wilds, ...decor }

/** Одна группа на экземпляр. Независимые трансформации, общие геометрия и материалы. */
export function createScenery(pool: Resources, kind: SceneryKind, variant = 0) {
  const count = SCENERY_KIT[kind].variants
  const index = Number.isFinite(variant) ? Math.abs(Math.trunc(variant)) % count : 0
  const group = assemble(pool, 'scenery/' + kind + '/' + index, recipes[kind], index === 1)
  group.userData.sceneryKind = kind
  group.userData.sceneryVariant = index
  if (kind === 'writingDesk') group.userData.surfaceHeight = .54
  return group
}

/** Только для отдельного пула декора. Общий пул доски освобождает его владелец. */
export function disposeScenery(pool: Resources) {
  for (const texture of pool.textures) texture.dispose()
  for (const mat of pool.materials) mat.dispose()
  for (const mesh of pool.geometries) mesh.dispose()
  pool.textures.clear()
  pool.materials.clear()
  pool.geometries.clear()
  pool.geometryPool.clear()
  pool.materialPool.clear()
}
