import { Mesh, type Group } from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import type { Building } from './buildings'
import { upperStorey } from './building-storeys'
import { heightAt } from './terrain'
import { worldLoader } from './world-loader'

type Detail = 'Garden' | 'Pennant' | 'Oriel' | 'Shed' | 'Linen' | 'Drying' | 'Twins' | 'Cowl' | 'Kiln'
type Placement = { name: Detail; x: number; y: number; z: number; yaw: number; scaleY?: number }

// Сид участка не зависит от порядка создания сцены, языка и соседних домов.
export function buildingDetails(b: Building, neighbors: Building[], seed = 12707) {
  const parts: Placement[] = []
  const rise = upperStorey(b)?.rise ?? 0
  const high = b.model.endsWith('High')
  const base = b.model.replace(/High$/, '')
  if (!['Oak', 'Tile', 'Hall', 'Inn'].includes(base)) return parts
  if (!['house', 'shop', 'forge', 'hall', 'tavern'].includes(b.kind)) return parts
  // Признак жилого квартала — хотя бы два дома в радиусе 50 м,
  // включая сам участок, если он жилой.
  // Одинокие зимовья, караульные посты и заброшенные места остаются как были.
  const homes = neighbors.filter(other => other.placeId === b.placeId && other.kind === 'house'
    && Math.hypot(other.x - b.x, other.z - b.z) <= 50)
  if (homes.length < 2) return parts
  for (const char of b.id) seed = Math.imul(seed ^ char.charCodeAt(0), 16777619)
  seed = (seed ^ seed >>> 16) >>> 0
  const a = b.width / 2, d = b.depth / 2
  const side = seed & 1 ? 1 : -1
  const home = b.kind === 'house', forge = b.kind === 'forge'

  // В переулках резервируем глубину выступа и место под карниз
  // или эркер соседнего здания. Все границы заданы в метрах.
  function free(x: number, z: number, halfWidth: number, depth: number, yaw: number) {
    const c = Math.cos(b.yaw), s = Math.sin(b.yaw)
    const u = Math.cos(b.yaw + yaw), v = Math.sin(b.yaw + yaw)
    return !neighbors.some(other => {
      if (b.id === other.id || b.placeId !== other.placeId) return false
      const dx = other.x - (b.x + c*x + s*z), dz = other.z - (b.z - s*x + c*z)
      const angle = other.yaw - b.yaw - yaw
      const w = Math.abs(Math.cos(angle)) / 2, d = Math.abs(Math.sin(angle)) / 2
      const back = dx*v + dz*u
      // На косой улице угол карниза выступает дальше вдоль обеих осей.
      const margin = .7 * (2 * (w + d) - 1)
      return back > 0 && back < depth + margin + w*other.depth + d*other.width &&
        Math.abs(dx*u - dz*v) < halfWidth + margin + w*other.width + d*other.depth
    })
  }

  // Опора на верхний пояс существующей трубы building-kit. У гильдии
  // крыша без трубы и уже есть галерея над входом.
  if (b.model !== 'HallHigh') {
    const top = high ? (base === 'Oak' ? 12.48 : 11) : 5.455 + b.depth * .49
    const cap = forge ? 'Kiln' : (b.kind === 'tavern' || (seed & 2)) ? 'Cowl' : 'Twins'
    parts.push({ name: cap, x: a * (high ? .56 : .55), y: top + rise, z: high ? -d * .37 : -1, yaw: 0 })
  }

  if (high && base !== 'Hall') {
    // Крайний пролёт второго этажа, выше вывески даже с подкосами.
    parts.push({ name: home ? 'Garden' : 'Pennant', x: side * b.width / 3, y: 4.63, z: d, yaw: 0 })
  } else if (!high && b.kind === 'tavern') {
    // У высокого фасада балкон под крайним окном, у низкого — у слухового.
    parts.push({ name: 'Pennant', x: side * a * (rise ? .75 : .49), y: rise ? 4.63 : 4.12, z: d, yaw: 0 })
  } else if (!forge) {
    // На одноэтажных домах выступает окно торцевого фронтона.
    const x = side * a, yaw = side * Math.PI / 2
    if (free(x, 0, 1.35, 3.45, yaw)) {
      const name = seed & 4 ? 'Oriel' : 'Garden'
      // На семиметровом фронтоне скат ниже. Сохраняем отметку пола
      // и убираем края козырька под черепицу, оставляя запас на рельеф плиток.
      const scaleY = name === 'Oriel' && !high && b.depth < 8 ? .9 : 1
      parts.push({ name, x, y: high ? 4.4 : 4.08, z: 0, yaw, scaleY })
    }
  }

  // Дворовые навесы держатся на стене. Ниже них остаётся свободный
  // проход, новых опор на земле или изменений сетки движения нет.
  const yard = home ? (seed & 8 ? 'Drying' : 'Linen') : b.kind === 'shop' ? 'Linen' : 'Shed'
  const x = (seed & 16 ? 1 : -1) * (a - 2.69)
  // На подъёме к крепости склон за домом может подняться на метр.
  // Проверяем просвет под нижней кромкой подкосов по всей ширине.
  const c = Math.cos(b.yaw), s = Math.sin(b.yaw)
  const flat = [-2.25, -1.125, 0, 1.125, 2.25].every(dx => {
    const z = -d - 2.15
    return heightAt(b.x + c*(x+dx) + s*z, b.z + c*z - s*(x+dx)) < b.y + .16
  })
  if (flat && free(x, -d, 2.25, 4.32, Math.PI)) {
    parts.push({ name: yard, x, y: yard === 'Shed' ? 3.27 : 3.49, z: -d, yaw: Math.PI })
  }
  return parts
}

export async function loadBuildingDetails(neighbors: Building[]) {
  const kit = await worldLoader().loadAsync(new URL('./building-details.glb', import.meta.url).href)
  return (b: Building, roof: Mesh) => attachDetails(kit.scene, b, roof, neighbors)
}

// Одна отрисовка на весь комплект дома. Срез и дальность детализации
// наследуются от крыши, координаты для фактуры остаются локальными.
export function attachDetails(kit: Group, b: Building, roof: Mesh, neighbors: Building[], seed?: number) {
  const parts = buildingDetails(b, neighbors, seed)
  if (!parts.length) return
  const geometry = mergeGeometries(parts.map(({ name, x, y, z, yaw, scaleY = 1 }) => {
    const source = kit.getObjectByName('Town_' + name)
    if (!(source instanceof Mesh)) throw new Error('В комплекте пристроек нет модели ' + name)
    return source.geometry.clone().scale(1,scaleY,1).rotateY(yaw).translate(x, y, z)
  }))
  const details = new Mesh(geometry, roof.material)
  details.name = 'Details_' + b.id
  details.castShadow = details.receiveShadow = true
  details.position.y = -roof.position.y
  details.updateMatrix()
  details.matrixAutoUpdate = false
  roof.add(details)
}
