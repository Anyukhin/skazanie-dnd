import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import crestUrl from './art/mill-crest.glb?url'
import bannerUrl from './art/mill-banner.glb?url'
import beamUrl from './art/mill-beam.glb?url'

export async function millTimber(scene: THREE.Scene) {
  const loader = new GLTFLoader()
  const [crest, banner, beam] = await Promise.all([crestUrl, bannerUrl, beamUrl].map(url => loader.loadAsync(url)))
  const oak = beam.scene.getObjectByName('Beam_AdzedOak')
  if (!(oak instanceof THREE.Mesh)) throw Error('В экспорте балки отсутствует Beam_AdzedOak')
  const boards: THREE.Matrix4[] = []
  function timber(x: number, y: number, z: number, length: number, yaw = 0, slope = 0) {
    boards.push(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(0, yaw, slope))
      .scale(new THREE.Vector3(length, 1, 1)).setPosition(x, y, z))
  }
  // Карниз у двора на высоте 3,94. Верхний пояс связывает стойки
  // с поперечными балками, нижний закрывает шов тактического среза.
  function wall(x: number, z: number, length: number, yaw: number, posts: number[], window?: number) {
    timber(x, 3.55, z, length, yaw)
    // Прерываем пояс у оконного проёма. Наружная решётка остаётся целой.
    const stretches = window == null ? [[-length / 2, length / 2]]
      : [[-length / 2, window - 1.18], [window + 1.18, length / 2]]
    for (const [a, b] of stretches) {
      const centre = (a + b) / 2
      timber(x + centre * Math.cos(yaw), 1.42, z - centre * Math.sin(yaw), b - a, yaw)
    }
    for (const offset of posts) {
      const px = x + offset * Math.cos(yaw), pz = z - offset * Math.sin(yaw)
      timber(px, 1.94, pz, 3.88, yaw, Math.PI / 2)
      for (const side of [-1, 1]) {
        if (Math.abs(offset + side) > length / 2) continue
        timber(px + side * .43 * Math.cos(yaw), 3.1, pz - side * .43 * Math.sin(yaw), 1.17, yaw, side * .79)
      }
    }
  }
  const half = Math.PI / 2
  wall(64.5, 16.86, 18.72, 0, [-9.28, -6.73, -4.1, -1.6, .64, 5.34, 6.63, 9.28], 7.96)
  wall(64.5, 2.14, 18.72, 0, [-9.28, -6.5, -3.2, .5, 3.5, 6.43, 9.28], -5)
  wall(55.14, 9.5, 14.72, half, [-7.23, -5.95, -3.1, -.05, 3.41, 4.9, 7.23], 2)
  wall(73.86, 9.5, 14.72, half, [-7.23, -5.5, -2.62, .45, 3.5, 7.23], -4)
  for (const x of [64.87, 65.13]) wall(x, 9.5, 14.72, half, [-7.23, -6.05, -1.9, 1.9, 5.14, 7.23])
  for (const z of [4.6, 6.54, 9.55, 12.6, 15.45]) timber(64.5, 3.71, z, 18.75)
  const frame = new THREE.InstancedMesh(oak.geometry, oak.material, boards.length)
  boards.forEach((transform, index) => frame.setMatrixAt(index, transform))
  frame.name = 'mill-timber'
  frame.receiveShadow = true
  scene.add(frame)

  crest.scene.position.set(67.5, 2.74, 16.87)
  crest.scene.rotation.y = Math.PI
  crest.scene.scale.setScalar(1.05)
  scene.add(crest.scene)
  for (const x of [65.92, 69.08]) {
    const cloth = banner.scene.clone()
    cloth.position.set(x, 3.44, 16.87)
    cloth.rotation.y = Math.PI
    cloth.scale.setScalar(.91)
    scene.add(cloth)
  }
}
