import { fordId } from './willow-ground'
import type { Building } from './buildings'

// У двухэтажных домов надстройка входит в крышу. Геометрия проёма и
// расположение окон первого этажа совпадают с одноэтажным домом той же ширины.
export function facadeName(b: Building) {
  const original = b.model + 'Wall0'
  const river = b.placeId === 'astohan-mittlayd'
  if (b.placeId === fordId) {
    if (b.kind === 'hall') return 'HallGuildWall0'
    if (b.kind === 'shop') return 'TileClothWall0'
    return b.model.startsWith('Tile') ? 'TileTimberWall0' : 'OakGardenWall0'
  }
  if (!river && b.placeId !== 'astohan-stormberg') return original
  const base = b.model.replace(/High$/, '')
  if (river && b.kind === 'house') {
    return base + (b.model.endsWith('High') ? 'TimberWall0' : base === 'Oak' ? 'GardenWall0' : 'Wall0')
  }
  if (base === 'Inn') return 'InnHostelWall0'
  if (base === 'Hall') {
    return base + (b.kind === 'tavern' ? 'HostelWall0' : 'GuildWall0')
  }
  if (base !== 'Oak' && base !== 'Tile') return original
  if (b.kind === 'forge') return base + 'FoundryWall0'
  if (b.kind === 'shop') {
    const dye = /сукон|красиль|цирюль|хлеб|свеч|кожевн/i.test(b.name) ? 'Cloth' : 'Market'
    return base + dye + 'Wall0'
  }
  // Разные цвета дерева и штукатурки на соседних участках, без случайности при входе.
  const variant = Math.abs(Math.floor(b.x / 7) + Math.floor(b.z / 9)) % 3
  return variant === 0 ? original : base + (variant === 1 ? 'GardenWall0' : 'TimberWall0')
}
