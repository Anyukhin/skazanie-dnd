import * as THREE from 'three'
import type { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'

export const EQUIPMENT_PREVIEW_HEIGHT = 1.4

export type PreviewCameraControls = Pick<OrbitControls, 'target' | 'saveState' | 'update'>

export type PreviewModelNode = THREE.Object3D & { dispose?: () => void }

export function replacePreviewModel<T extends PreviewModelNode>(
  runtime: { actor: THREE.Group; model?: T },
  next: T,
) {
  if (runtime.model) {
    runtime.actor.remove(runtime.model)
    runtime.model.dispose?.()
  }
  runtime.actor.add(next)
  runtime.model = next
}

/**
 * Подгоняет плоскости камеры и, если нужно, восстанавливает исходный вид.
 * Примерка меняет оболочку и оружие на той же сцене, поэтому смена loadout
 * не должна сбрасывать положение камеры и цель OrbitControls.
 */
export function fitPreviewCamera(
  camera: THREE.PerspectiveCamera,
  controls: PreviewCameraControls,
  center: THREE.Vector3,
  size: THREE.Vector3,
  modelHeight: number | undefined,
  options: { preserveView?: boolean } = {},
) {
  const verticalHalf = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))
  const horizontalHalf = verticalHalf * Math.max(0.2, camera.aspect)
  const width = Math.max(size.x, size.z)
  const frameHeight = (modelHeight ?? EQUIPMENT_PREVIEW_HEIGHT) < EQUIPMENT_PREVIEW_HEIGHT ? EQUIPMENT_PREVIEW_HEIGHT : 0.8
  const distance = Math.max(
    1.2,
    Math.max(Math.max(size.y, frameHeight) / (2 * verticalHalf), width / (2 * horizontalHalf)) * 1.14 + width * 0.5,
  )
  camera.near = 0.05
  camera.far = Math.max(20, distance * 8)
  camera.updateProjectionMatrix()
  if (options.preserveView) return
  camera.position.copy(center).add(new THREE.Vector3(0.52, 0.13, 1).normalize().multiplyScalar(distance))
  controls.target.copy(center)
  controls.saveState()
  controls.update()
}
