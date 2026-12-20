import * as THREE from 'three'

export function gateLeaf(parent: THREE.Group, width: number, height: number) {
  const pivot = new THREE.Group()
  pivot.userData.walkOwned = true
  const leaf = new THREE.Group()
  pivot.add(leaf)
  parent.add(pivot)
  const boxes: [THREE.Matrix4, THREE.Color][] = []
  function box(x: number, y: number, z: number, w: number, h: number, d: number, color: string, a = 0) {
    const m = new THREE.Matrix4().makeRotationZ(a).scale(new THREE.Vector3(w, h, d)).setPosition(x, y, z)
    boxes.push([m, new THREE.Color(color)])
  }
  const oak = '#452322', iron = '#27242c', gilt = '#cb9652'
  box(width / 2, height / 2, 0, width, height, .079, oak)
  for (let i = 0; i < 9; i++) box((i + .5) * width / 9, height / 2, 0, width / 9 - .005, height, .087,
    ['#632f22', '#743b29', '#693528'][i % 3])
  for (const x of [.051, width - .051]) box(x, height / 2, 0, .084, height, .108, oak)
  for (const y of [.086, .34, 1.05, 1.65, 1.889]) {
    box(width / 2, y, 0, width, .081, .127, iron)
    for (let i = 0; i < 5; i++) box(.064 + i * .19, y, 0, .025, .025, .138, gilt, Math.PI / 4)
  }
  for (const s of [-1, 1]) {
    box(width / 2, 1.345, s * .054, .327, .327, .034, gilt, Math.PI / 4)
    box(width / 2, 1.345, s * .074, .267, .267, .019, '#163455', Math.PI / 4)
    for (let i = 0; i < 4; i++) box(width / 2, 1.345, s * .089, .054, .217, .018, gilt, i * Math.PI / 4)
    box(width - .171, .832, s * .062, .117, .143, .051, iron, Math.PI / 4)
    for (let i = 0; i < 12; i++) {
      const a = i * Math.PI / 6
      box(width - .171 + .079 * Math.cos(a), .763 + .079 * Math.sin(a), s * .098, .022, .047, .026, gilt, a)
    }
  }
  const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial({ roughness: .64 }), boxes.length)
  boxes.forEach(([frame, color], i) => { mesh.setMatrixAt(i, frame); mesh.setColorAt(i, color) })
  mesh.receiveShadow = mesh.castShadow = true
  leaf.add(mesh)
  return { pivot, leaf }
}
