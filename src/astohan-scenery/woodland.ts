import * as THREE from 'three'
import { cellNoise } from '../board3d-landscape'
import type { Resources } from '../board3d-prop-resources'
import type { TacticalProp } from '../types'

const species = new Set(['tree_oak', 'tree_birch', 'tree_spruce', 'tree_pine', 'tree_dead'])
const groundcover = new Set(['grass_tuft', 'flowers', 'forest_plant', 'fern', 'bush', 'shrub'])
const hues = [
  new THREE.Color(1.09, .97, .77), new THREE.Color(.78, .96, 1.09), new THREE.Color(.96, 1.08, .73),
]

/** Общие оттенки для целых партий. Геометрия, карта цвета и материал
 * загруженного образца остаются нетронутыми. */
export function woodlandVariation(owned: Resources) {
  const tones = new WeakMap<THREE.Material, THREE.Material[]>()
  function tint(source: THREE.Material, variant: number) {
    if (!(source instanceof THREE.MeshStandardMaterial)) return source
    const variants = tones.get(source) ?? []
    if (!variants[variant]) {
      const copy = source.clone()
      copy.color.multiply(hues[variant])
      variants[variant] = copy
      owned.materials.add(copy)
      tones.set(source, variants)
    }
    return variants[variant]
  }
  return (prop: TacticalProp, group: THREE.Group) => {
    if (!prop.id.startsWith('astohan-') || prop.state || group.userData.storyArtifact) return
    const tree = species.has(prop.assetId)
    if (!tree && !groundcover.has(prop.assetId)) return
    const n = (salt: number) => cellNoise(prop.x, prop.y, salt)
    group.rotation.y += n(55) * Math.PI * 2
    if (!tree) {
      if (prop.assetId === 'grass_tuft') group.scale.multiply(new THREE.Vector3(.84, .29 + n(66) * .22, .84))
      else group.scale.multiplyScalar(.62 + n(76) * .34)
      return
    }
    const deciduous = prop.assetId === 'tree_oak' || prop.assetId === 'tree_birch'
    const young = n(37), wide = n(41)
    const spread = .77 + wide * .24
    const tall = deciduous ? .74 + young * .35 : .79 + young * .34
    group.scale.multiply(new THREE.Vector3(spread, tall, spread * (.9 + n(53) * .12)))
    // В тени чащи больше сизой хвои, в саду — светло-зелёной листвы.
    const cool = !deciduous || prop.id.startsWith('astohan-wild-forest:')
    const shade = n(57) < .57 ? cool ? 1 : 2 : 0
    group.traverse(object => {
      if (object instanceof THREE.Mesh && !Array.isArray(object.material)) object.material = tint(object.material, shade)
    })
  }
}
