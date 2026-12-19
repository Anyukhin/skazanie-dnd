import { Mesh, type Group } from 'three'
import type { Building } from './buildings'

// Название читается с площади, рельеф — вдоль стены с обеих сторон улицы.
// Кронштейн крепится к обвязке сбоку от входа и уходит вместе с фасадом.
export function mountTradeSign(kit: Group, b: Building, wall: Mesh) {
  if (b.placeId !== 'astohan-mittlayd') return
  const emblem = b.kind === 'tavern' ? 'Hostel' : b.kind === 'hall' ? 'Guild'
    : b.kind === 'forge' ? 'Foundry' : b.model === 'Mill' ? 'Mill'
    : b.kind === 'shop' ? 'Market' : null
  if (!emblem) return
  const source = kit.getObjectByName('Trade_' + emblem)
  if (!(source instanceof Mesh)) throw new Error('В комплекте вывесок нет модели ' + emblem)
  const sign = source.clone()
  // На фасадах с маркизами используем свободный простенок между окнами
  // постоялого двора или угловую стойку мучной лавки.
  const x = emblem === 'Hostel' ? -4 : emblem === 'Market' ? b.width / 2 - .23 : 1.95
  sign.position.set(x, 2.98, b.depth / 2 + 1.24)
  sign.rotation.y = Math.PI / 2
  sign.castShadow = sign.receiveShadow = true
  sign.updateMatrix()
  sign.matrixAutoUpdate = false
  wall.add(sign)
}
