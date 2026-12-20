import * as THREE from 'three'
import { batch, byDetail, clamp01, noise, UP, type resources } from './spell-showcase-kit'
import type { SpellEffectDetail } from './spell-effects'

/** Неправильная огранка. Соседние грани отражают небо, толщу льда и блики. */
function crystalGeometry() {
  const positions: number[] = [], colors: number[] = []
  const facet = new THREE.Color()
  const edge = [0x155cbe, 0x62d7ff, 0xe0ffff, 0x309bcf, 0x223782, 0x8bf8ff, 0x3f84ea]
  const rim = edge.map((_, i) => {
    const angle = 2 * Math.PI * i / edge.length
    return new THREE.Vector3(Math.cos(angle), -.24 + .18 * noise(i), Math.sin(angle))
  })
  const vertex = (v: THREE.Vector3, color: number) => {
    positions.push(v.x, v.y, v.z)
    facet.setHex(color)
    colors.push(facet.r, facet.g, facet.b)
  }
  const tip = new THREE.Vector3(.08, .68, 0), heel = new THREE.Vector3(-.25, -.45, .22)
  for (let i = 0; i < rim.length; i++) {
    const j = (i + 1) % rim.length
    vertex(rim[i], edge[i]); vertex(rim[j], edge[i]); vertex(tip, i % 2 ? 0x96edff : 0xffffff)
    vertex(rim[j], edge[j]); vertex(rim[i], 0xe5ffff); vertex(heel, 0x153994)
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3))
  return geometry
}

export function crystalLayer(
  rig: Pick<ReturnType<typeof resources>, 'track' | 'material'> & { group: THREE.Group; detail: SpellEffectDetail }, count: number,
) {
  const shards = byDetail(rig.detail, 19, 11, 6)
  const layer = batch(rig.group, rig.track(crystalGeometry()), rig.material(new THREE.MeshBasicMaterial({
    vertexColors: true, transparent: true, opacity: .94, side: THREE.DoubleSide, forceSinglePass: true, depthWrite: false,
  })), count * shards)
  layer.mesh.renderOrder = 2
  const position = new THREE.Vector3(), axis = new THREE.Vector3(), rotation = new THREE.Quaternion(), spin = new THREE.Quaternion()
  const seeds = Array.from({ length: shards }, (_, i) => {
    const angle = i * 2.4
    const speed = .52 + .8 * noise(i + 8.3)
    return new THREE.Vector3(Math.cos(angle) * speed, .1 + 1.64 * noise(i * 5), Math.sin(angle) * speed)
  })
  return {
    flight(slot: number, from: THREE.Vector3, to: THREE.Vector3, t: number, size: number) {
      axis.subVectors(to, from).normalize()
      rotation.setFromUnitVectors(UP, axis).multiply(spin.setFromAxisAngle(UP, t * 5))
      layer.place(slot * shards, from, .192 * size, 1.16 * size, .192 * size, 1, rotation)
      for (let i = 1; i < 4; i++) {
        const angle = i * 2.09
        position.set(.16 * Math.cos(angle), -.19, .16 * Math.sin(angle)).multiplyScalar(size).applyQuaternion(rotation).add(from)
        layer.place(slot * shards + i, position, .062 * size, (.38 + i * .06) * size, .062 * size, .89, rotation)
      }
    },
    fracture(slot: number, at: THREE.Vector3, floor: number, t: number, strength: number) {
      for (let i = 0; i < shards; i++) {
        const v = seeds[i]
        const age = clamp01(t - .042 * noise(i + 3))
        const r = (.041 + .078 * noise(i * 9)) * (1 - age ** 2) * strength
        if (r < .002) continue
        position.copy(at).addScaledVector(v, 1 - (1 - age) ** 2)
        position.y = Math.max(floor + r, at.y + v.y * age - 2.8 * age * age)
        axis.copy(v).setY(v.y - 5.6 * age).normalize()
        rotation.setFromUnitVectors(UP, axis).multiply(spin.setFromAxisAngle(UP, age * 8))
        layer.place(slot * shards + i, position, r, r * 5.4, r, 1, rotation)
      }
    },
    clear: layer.hideAll,
    commit: layer.commit,
  }
}
