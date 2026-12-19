import * as THREE from 'three'

type Candidate = { mesh: THREE.Mesh; local: THREE.Matrix4 }
type Bucket = { geometry: THREE.BufferGeometry; material: THREE.Material; candidates: Candidate[]; castShadow: boolean; receiveShadow: boolean; renderOrder: number; frustumCulled: boolean }
type MeshLike = THREE.Mesh & { isMesh?: boolean; isInstancedMesh?: boolean; isSkinnedMesh?: boolean; morphTargetInfluences?: unknown }

function meshOf(object: THREE.Object3D): MeshLike | null {
  const value = object as MeshLike
  return value.isMesh ? value : null
}

function visibleIn(root: THREE.Object3D, object: THREE.Object3D) {
  for (let current: THREE.Object3D | null = object; current && current !== root; current = current.parent) {
    if (!current.visible) return false
  }
  return root.visible
}

function markedAnimated(root: THREE.Object3D, object: THREE.Object3D) {
  for (let current: THREE.Object3D | null = object; current; current = current.parent) {
    if (current.userData?.animated === true || current.userData?.static === false || current.userData?.mixer) return true
    if (current === root) break
  }
  return false
}

function eligible(mesh: THREE.Mesh, root: THREE.Object3D) {
  const value = mesh as MeshLike
  if (!visibleIn(root, mesh) || value.isInstancedMesh || value.isSkinnedMesh || value.morphTargetInfluences) return false
  if (markedAnimated(root, mesh)) return false
  if (Array.isArray(mesh.material) || !mesh.geometry) return false
  const material = mesh.material
  // Вырезанная по альфе листва (клевер, цветы, кусты, деревья) рисуется в
  // непрозрачном проходе — порядок отрисовки ей не важен, её можно объединять.
  // Плоская наклейка пола (`floor-stamp`) прозрачна, но лежит на одной высоте
  // и глубину не пишет: общий экземпляр не меняет того, как она смешивается.
  const cutout = !material.transparent && material.alphaTest > 0
  const floorStamp = mesh.name === 'floor-stamp' && material.transparent && material.depthWrite === false
  if (!floorStamp && (material.transparent || material.opacity < 1)) return false
  if (material.alphaTest > 0 && !cutout) return false
  if (mesh.matrixWorld.determinant() < 0) return false
  return true
}

function drawCalls(root: THREE.Object3D) {
  let count = 0
  root.traverse((object) => { if (meshOf(object) && visibleIn(root, object)) count += 1 })
  return count
}

/**
 * Один и тот же стул встречается по всей карте. Сфера общей партии почти
 * всегда пересекает кадр, даже если в нём осталась одна комната. Видимые
 * экземпляры ставим в начало буфера, сохраняя их взаимный порядок.
 *
 * В проходах света и при выборе предметов доступны все экземпляры. Только
 * на время рисования цвета и нормалей сокращаем число экземпляров.
 */
function clipStaticBatch(batch: THREE.InstancedMesh, candidates: Candidate[], box: THREE.Box3) {
  const matrices = candidates.map(({ local }) => local)
  const bounds = matrices.map(matrix => box.clone().applyMatrix4(matrix).expandByScalar(.001))
  const visible = new Uint8Array(matrices.length).fill(1)
  let count = matrices.length
  batch.onBeforeRender = () => { batch.count = count }
  batch.onAfterRender = () => { batch.count = matrices.length }
  return (frustum: THREE.Frustum) => {
    let changed = false
    count = 0
    for (let i = 0; i < bounds.length; i++) {
      const inside = Number(frustum.intersectsBox(bounds[i]))
      if (inside !== visible[i]) changed = true
      visible[i] = inside
      count += inside
    }
    if (!changed || !count) return
    let front = 0, back = count
    for (let i = 0; i < matrices.length; i++) batch.setMatrixAt(visible[i] ? front++ : back++, matrices[i])
    batch.instanceMatrix.needsUpdate = true
  }
}

export function batchEnvironmentMeshes(group: THREE.Group) {
  group.updateMatrixWorld(true)
  const inverseRoot = new THREE.Matrix4().copy(group.matrixWorld).invert()
  const byGeometry = new Map<THREE.BufferGeometry, Map<THREE.Material, Map<string, Bucket>>>()
  group.traverse((object) => {
    const mesh = meshOf(object)
    if (!mesh || !eligible(mesh, group)) return
    if (!mesh.geometry || Array.isArray(mesh.material)) return
    const key = `${mesh.castShadow ? 1 : 0}:${mesh.receiveShadow ? 1 : 0}:${mesh.renderOrder}:${mesh.frustumCulled ? 1 : 0}`
    let byMaterial = byGeometry.get(mesh.geometry)
    if (!byMaterial) { byMaterial = new Map(); byGeometry.set(mesh.geometry, byMaterial) }
    let byFlags = byMaterial.get(mesh.material)
    if (!byFlags) { byFlags = new Map(); byMaterial.set(mesh.material, byFlags) }
    let bucket = byFlags.get(key)
    if (!bucket) {
      bucket = { geometry: mesh.geometry, material: mesh.material, candidates: [], castShadow: mesh.castShadow, receiveShadow: mesh.receiveShadow, renderOrder: mesh.renderOrder, frustumCulled: mesh.frustumCulled }
      byFlags.set(key, bucket)
    }
    bucket.candidates.push({ mesh, local: new THREE.Matrix4().multiplyMatrices(inverseRoot, mesh.matrixWorld) })
  })

  const originalDrawCalls = drawCalls(group)
  const batches: THREE.InstancedMesh[] = []
  const clips: ReturnType<typeof clipStaticBatch>[] = []
  const frustum = new THREE.Frustum()
  const projection = new THREE.Matrix4()
  const previous = new THREE.Matrix4()
  let batchIndex = 0
  let disposed = false
  for (const byMaterial of byGeometry.values()) for (const byFlags of byMaterial.values()) for (const bucket of byFlags.values()) {
    if (bucket.candidates.length < 2) continue
    const batch = new THREE.InstancedMesh(bucket.geometry, bucket.material, bucket.candidates.length)
    batch.name = `batch:${batchIndex++}`
    batch.castShadow = bucket.castShadow
    batch.receiveShadow = bucket.receiveShadow
    batch.renderOrder = bucket.renderOrder
    batch.frustumCulled = bucket.frustumCulled
    bucket.candidates.forEach((entry, index) => {
      entry.mesh.removeFromParent()
      batch.setMatrixAt(index, entry.local)
    })
    batch.instanceMatrix.needsUpdate = true
    batch.computeBoundingBox()
    batch.computeBoundingSphere()
    if (batch.frustumCulled && !bucket.material.transparent && batch.geometry.boundingBox) {
      clips.push(clipStaticBatch(batch, bucket.candidates, batch.geometry.boundingBox))
    }
    group.add(batch)
    batches.push(batch)
  }

  return {
    batches,
    originalDrawCalls,
    batchedDrawCalls: drawCalls(group),
    updateVisibility(camera: THREE.Camera) {
      if (disposed || !clips.length) return
      camera.updateWorldMatrix(true, false)
      group.updateWorldMatrix(true, false)
      projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).multiply(group.matrixWorld)
      if (previous.equals(projection)) return
      previous.copy(projection)
      frustum.setFromProjectionMatrix(projection)
      for (const clip of clips) clip(frustum)
    },
    dispose() {
      if (disposed) return
      disposed = true
      clips.length = 0
      for (const batch of batches) {
        batch.removeFromParent()
        batch.instanceMatrix.dispose()
        batch.instanceColor?.dispose()
        batch.dispose()
      }
    },
  }
}
