import * as THREE from 'three'

export const oak = '#6f4130', walnut = '#402221', ebony = '#251824'
export const gilt = '#cb964e', bronze = '#905432', linen = '#f6dfac', navy = '#193550'
export const crimson = '#862435', sea = '#23525a', sides = [-1, 1]
export const half = Math.PI / 2
export type Block = (xMin: number, zMin: number, xMax: number, zMax: number, height: number) => void

// Единичные детали собираем в пакеты по форме и материалу. Орнамент на
// плоскости использует отдельную текстуру, объёмный декор — цвет экземпляра.
export function workshop(scene: THREE.Object3D, block?: Block) {
  const box = new THREE.BoxGeometry(), panel = new THREE.PlaneGeometry()
  const drum = new THREE.CylinderGeometry(.5, .5, 1, 12)
  const flare = new THREE.CylinderGeometry(.5, .245, 1, 10)
  const bead = new THREE.SphereGeometry(.5, 8, 6)
  const ring = new THREE.TorusGeometry(.476, .024, 5, 28)
  const plain = new THREE.MeshStandardMaterial({ roughness: .68, metalness: .08 })
  const warm = new THREE.MeshBasicMaterial({ toneMapped: false })
  const batches = new Map<THREE.Material, Map<THREE.BufferGeometry, [THREE.Matrix4, THREE.Color][]>>()
  function place(x0: number, z0: number, yaw = 0, y0 = 0, scaleX = 1) {
    const basis = new THREE.Matrix4().makeRotationY(yaw).setPosition(x0, y0, z0)
    if (scaleX !== 1) basis.scale(new THREE.Vector3(scaleX, 1, 1))
    function add(shape: THREE.BufferGeometry, x: number, y: number, z: number,
      w: number, h: number, d: number, color: string, rz = 0, rx = 0, mat: THREE.Material = plain) {
      if (!batches.has(mat)) batches.set(mat, new Map())
      const batch = batches.get(mat)!
      if (!batch.has(shape)) batch.set(shape, [])
      const matrix = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx, 0, rz))
      matrix.scale(new THREE.Vector3(w, h, d)).setPosition(x, y, z).premultiply(basis)
      batch.get(shape)!.push([matrix, new THREE.Color(color)])
    }
    function solid(x: number, z: number, width: number, depth: number, height: number) {
      const area = new THREE.Box3(new THREE.Vector3(x - width / 2, 0, z - depth / 2),
        new THREE.Vector3(x + width / 2, height, z + depth / 2)).applyMatrix4(basis)
      block?.(area.min.x, area.min.z, area.max.x, area.max.z, area.max.y)
    }
    return {
      solid,
      box: (x: number, y: number, z: number, w: number, h: number, d: number, color: string, rz = 0, rx = 0) =>
        add(box, x, y, z, w, h, d, color, rz, rx),
      disc: (x: number, y: number, z: number, diameter: number, h: number, color: string, rz = 0, rx = 0) =>
        add(drum, x, y, z, diameter, h, diameter, color, rz, rx),
      bell: (x: number, y: number, z: number, diameter: number, h: number, color: string, rz = 0, rx = 0) =>
        add(flare, x, y, z, diameter, h, diameter, color, rz, rx),
      ball: (x: number, y: number, z: number, w: number, h: number, d: number, color: string, rz = 0, rx = 0, lit = false) =>
        add(bead, x, y, z, w, h, d, color, rz, rx, lit ? warm : plain),
      hoop: (x: number, y: number, z: number, diameter: number, color: string, rz = 0, rx = 0) =>
        add(ring, x, y, z, diameter, diameter, diameter, color, rz, rx),
      art: (x: number, y: number, z: number, width: number, height: number, mat: THREE.Material,
        rx = 0, shape: THREE.BufferGeometry = panel) =>
        add(shape, x, y, z, width, height, 1, '#ffffff', 0, rx, mat),
    }
  }
  function finish() {
    const group = new THREE.Group()
    group.name = 'stormberg-palace'
    for (const [material, batch] of batches) for (const [geometry, parts] of batch) {
      const mesh = new THREE.InstancedMesh(geometry, material, parts.length)
      parts.forEach(([matrix, tint], i) => { mesh.setMatrixAt(i, matrix); mesh.setColorAt(i, tint) })
      mesh.receiveShadow = !material.transparent
      group.add(mesh)
    }
    scene.add(group)
    return group
  }
  return { place, finish }
}
export type Place = ReturnType<typeof workshop>['place']
export type Frame = ReturnType<Place>
