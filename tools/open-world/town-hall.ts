import type { Group, Vector3 } from 'three'
import { worldLoader } from './world-loader'

// Верхний ярус снимается вместе с крышей, когда камера поднята над залом.
export async function attachTownHall(root: Group) {
  const { scene } = await worldLoader().loadAsync(new URL('./town-hall/hall.glb', import.meta.url).href)
  root.add(scene)
  scene.visible = false
  // GLTFLoader убирает точки из имён Blender при привязке объектов.
  const part = (name: string) => scene.children.find(child => child.name.startsWith('Hall' + name))
  const upper = part('Ceiling')
  const gallery = part('Gallery')
  const seal = part('Seal')
  const eye = root.position.clone()
  return (visible: boolean, camera?: Vector3) => {
    scene.visible = visible
    if (!visible || !camera) return
    root.worldToLocal(eye.copy(camera))
    if (upper) upper.visible = eye.y < 4.1
    if (gallery) gallery.visible = eye.y < 4.6
    if (seal) seal.visible = eye.z > -5.2
  }
}
