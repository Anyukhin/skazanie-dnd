import * as THREE from 'three'
import { bronze, ebony, gilt, half, oak, sides, walnut, type Place } from './palace-atelier'
import { helm } from './tavern-decor-hall'
import type { Art } from './tavern-decor-paint'

export function hearth(scene: THREE.Scene, place: Place, art: Art) {
  const x = 10.15
  const f = place(x, 3)
  const { box, ball, disc } = f
  const stones = ['#907764', '#796560', '#a18669', '#77635a', '#b69b79', '#9e8367', '#806862']
  box(0, 1.77, .135, 2.92, 3.64, .236, '#382027')
  box(0, .079, .474, 3.28, .158, .938, '#584240')
  for (let i = 0; i < 7; i++) box((i - 3) * .453, .138, .54, .441, .104, .788, stones[i])
  for (const s of sides) {
    for (let i = 0; i < 6; i++) box(s * 1.213, .272 + i * .203, .409, .559 + .015 * (i % 3), .196, .736, stones[i])
    box(s * 1.213, 1.11, .466, .63, .096, .714, '#c6986a')
  }
  for (let j = 0; j < 10; j++) for (let i = -2; i <= 2; i++) {
    const w = .523 - .044 * Math.min(j, 5)
    box(i * w, 1.54 + j * .235, .36, w - .009, .228, .407, stones[(j * 5 + i + 2) % 7])
  }
  for (let i = -6; i <= 6; i++) {
    const a = i * .176
    box(.987 * Math.sin(a), .811 + .613 * Math.cos(a), .601 + Math.abs(i) * .004, .195, .31, .397, i ? stones[Math.abs(i)] : '#d4a976', -a * .714)
  }
  box(0, 1.613, .516, 3.247, .122, .719, walnut)
  box(0, 1.689, .516, 3.309, .037, .736, bronze)
  box(0, 2.158, .613, 2.748, .907, .131, oak)
  art.sign(f, 0, 2.159, .683, 2.654, .81)
  for (const s of sides) {
    box(1.331 * s, 2.16, .683, .047, .875, .055, gilt)
    box(0, 2.16 + s * .421, .683, 2.751, .042, .055, gilt)
    for (let j = 0; j < 3; j++) {
      const px = s * (.539 + j * .114)
      disc(px, .367, .685, .028, .374, ebony)
      ball(px, .55, .685, .057, .057, .057, bronze)
    }
  }
  helm(f, 0, 3.052, .593, .668)
  for (const y of [.29, .41]) box(0, y, .711, 1.68, .029, .054, ebony)
  for (let i = -2; i <= 2; i++) {
    disc(i * .262, .274, .513, .178, .437, walnut, 0, half)
    disc(i * .262, .274, .739, .144, .012, '#7b3923', 0, half)
    ball(i * .242, .318, .651, .264, .11, .195, '#f27128', 0, 0, true)
  }
  art.halo(f, 0, .719, .832, 2.821, 2.199)
  art.halo(f, 0, .598, .85, 1.833, 1.037)
  art.fade(f, 0, .004, .415, 5.098, 2.403, -half)
  // Языки разной высоты наклоняются от сквозняка, искры гаснут перед сводом.
  const flame = new THREE.LatheGeometry([
    new THREE.Vector2(0, -.5), new THREE.Vector2(.47, -.362), new THREE.Vector2(.5, -.177),
    new THREE.Vector2(.355, .014), new THREE.Vector2(.132, .222), new THREE.Vector2(0, .51),
  ], 7)
  const points = flame.attributes.position
  for (let i = 0; i < points.count; i++) {
    const y = points.getY(i)
    points.setX(i, points.getX(i) + Math.sin(y * 8) * (y + .5) * .281)
  }
  const tongues = new THREE.InstancedMesh(flame,
    new THREE.MeshBasicMaterial({ toneMapped: false }), 51)
  for (let i = 0; i < tongues.count; i++) {
    tongues.setColorAt(i, new THREE.Color(['#ff4516', '#ff9b23', '#ffe794'][i % 3]))
  }
  tongues.frustumCulled = false
  scene.add(tongues)
  function light(x: number, y: number, z: number, color: string, strength: number, range: number) {
    const lamp = new THREE.PointLight(color, strength, range, 1.72)
    lamp.position.set(x, y, z)
    scene.add(lamp)
    return lamp
  }
  const fire = light(x, .726, 4.019, '#ff782b', 6, 6)
  light(15.195, 1.898, 5.544, '#ffbc73', 6, 6)
  for (const dx of [8.4, 15.6]) light(dx, 2.279, 9.051, '#ffce8c', 6.6, 7.7)
  const matrix = new THREE.Matrix4()
  const scale = new THREE.Vector3()
  let t = 0
  function step(dt: number) {
    t += dt
    fire.intensity = 4.07 + .55 * Math.cos(t * 11) + .29 * Math.sin(t * 19)
    for (let i = 0; i < 13; i++) {
      const dx = (i - 6) * .101
      const h = .42 - dx * dx * .624 + Math.sin(t * 9 + i * 4) * .146 + Math.cos(t * 6.2 + i * 2.8) * .137
      for (let k = 0; k < 3; k++) {
        const w = .243 - k * .062, height = Math.max(.18, .21 + h) * (1 - k * .264)
        matrix.makeRotationZ(Math.sin(t * 7 + i) * .41).scale(scale.set(w, height, w))
          .setPosition(x + dx, .261 + height * .482, 3.466 + k * .099 + Math.cos(i * 5) * .041)
        tongues.setMatrixAt(i * 3 + k, matrix)
      }
    }
    for (let i = 39; i < tongues.count; i++) {
      const phase = (t * .98 + i * .319) % 1, r = .029 * (1 - phase)
      matrix.makeScale(r, r * 2, r).setPosition(x + .574 * Math.sin(i * 1.33 + phase * .663), .473 + phase * .731, 3.713)
      tongues.setMatrixAt(i, matrix)
    }
    tongues.instanceMatrix.needsUpdate = true
  }
  step(0)
  return step
}
