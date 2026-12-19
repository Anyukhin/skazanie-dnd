import { Mesh, type Group } from 'three'
import type { Building } from './buildings'

export function upperStorey(b: Building) {
  if (b.placeId !== 'astohan-stormberg') return
  if (b.kind === 'tavern' && b.model === 'Hall') return { kit: 'Anchor', rise: 4 }
  if (b.kind === 'palace' && b.model === 'Crown') return { kit: 'Crown', rise: 4.2 }
}

// Старый потолок и конёк составляют один меш. Поднимаем их вместе,
// не меняя общий комплект остальных домов и не перекрывая лестничный проём.
export function extendBuilding(source: Group, b: Building, walls: Mesh[], roof: Mesh, far: Mesh) {
  const storey = upperStorey(b)
  if (!storey) return
  function mount(parent: Mesh, name: string, offset: number) {
    const part = source.getObjectByName(name)
    if (!(part instanceof Mesh)) throw new Error('В комплекте второго яруса нет модели ' + name)
    const panel = part.clone()
    panel.material = parent.material
    panel.position.y = offset
    // Утапливаем цоколь под нижнюю грань старого дальнего силуэта.
    if (parent === far) panel.scale.set(.998, 1, .998)
    panel.castShadow = parent.castShadow
    panel.receiveShadow = true
    panel.updateMatrix()
    panel.matrixAutoUpdate = false
    parent.add(panel)
  }
  // На срезе каждый верхний простенок уходит вместе с нижней стеной.
  const key = 'Upper_' + storey.kit
  walls.forEach((wall, side) => mount(wall, key + side, 0))
  roof.position.y = storey.rise
  far.position.y += storey.rise
  mount(far, key + 'Plinth', -storey.rise)
}
