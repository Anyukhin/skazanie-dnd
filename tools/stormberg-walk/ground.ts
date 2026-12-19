import * as THREE from 'three'
import type { ActorModel } from '../../src/actor-models'

// В галерее пол приподнят только на толщину ковра. Дорожка у входа — декаль.
export function palaceFloor(p: THREE.Vector3): number {
  return p.x >= 9 && p.x <= 15 && p.z >= 4 && p.z <= 11 ? .019 : p.z > 17 ? .001 : 0
}

export function contacts(scene: THREE.Scene, actors: ActorModel[], heightAt = palaceFloor) {
  const shade = document.createElement('canvas')
  shade.width = shade.height = 128
  const ink = shade.getContext('2d')!
  const falloff = ink.createRadialGradient(64, 64, 0, 64, 64, 64)
  falloff.addColorStop(0, '#160b07ff')
  falloff.addColorStop(.52, '#160b0780')
  falloff.addColorStop(1, '#160b0700')
  ink.fillStyle = falloff
  ink.fillRect(0, 0, 128, 128)
  const map = new THREE.CanvasTexture(shade)
  const plane = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2)
  function shadow(w: number, d: number, opacity: number) {
    const mesh = new THREE.Mesh(plane, new THREE.MeshBasicMaterial({
      map, opacity, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -8,
    }))
    mesh.renderOrder = 8
    mesh.scale.set(w, 1, d)
    scene.add(mesh)
    return mesh
  }
  const updaters = actors.map(actor => {
    const ambient = shadow(.87, .73, .5)
    const feet = ['l', 'r'].flatMap(side => {
      const ankle = actor.getObjectByName('foot_' + side), toe = actor.getObjectByName('ball_' + side)
      if (!ankle || !toe) return []
      const contact = shadow(.235, .38, .87)
      const heel = new THREE.Vector3(), tip = new THREE.Vector3()
      return [() => {
        ankle.getWorldPosition(heel)
        toe.getWorldPosition(tip)
        contact.position.lerpVectors(heel, tip, .47)
        contact.position.y = heightAt(contact.position) + .005
        contact.rotation.y = Math.atan2(tip.x - heel.x, tip.z - heel.z)
        const lift = Math.min(tip.y - .012, heel.y - .07) - contact.position.y
        contact.material.opacity = .87 * (1 - THREE.MathUtils.smoothstep(lift, .005, .125))
      }]
    })
    // Калибруем по реальным подошвам в свободной стойке. У костюма
    // придворного сапоги заменяют базовую сетку Feet.
    const point = new THREE.Vector3()
    let floor = Infinity
    actor.updateMatrixWorld(true)
    actor.traverseVisible(mesh => {
      if (!(mesh instanceof THREE.SkinnedMesh) || !/Feet|greave/u.test(mesh.name)) return
      for (let i = 0; i < mesh.geometry.attributes.position.count; i++) {
        mesh.getVertexPosition(i, point).applyMatrix4(mesh.matrixWorld)
        floor = Math.min(floor, point.y - actor.position.y)
      }
    })
    const sole = Number.isFinite(floor) ? floor : 0
    return () => {
      const h = heightAt(actor.position)
      actor.position.y = h - sole - .0005
      ambient.position.copy(actor.position)
      ambient.position.y = h + .005
      for (const project of feet) project()
    }
  })
  return () => { for (const update of updaters) update() }
}
