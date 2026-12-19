import * as THREE from 'three'

import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'

export type Scout = {
  world?: { x: number; z: number; floor: number }
  ownerId: string
  spellId: string
  x: number
  y: number
  form?: string
  away?: boolean
  cells?: { x: number; y: number; open: boolean }[]
}

export function createScoutVisuals(scene: THREE.Scene) {
  const effects = new Map<string, THREE.Group>()
  const flights = new Map<THREE.Group, { target: THREE.Vector3; mixer?: THREE.AnimationMixer; owl?: THREE.Group }>()
  function disposeTree(root: THREE.Object3D) {
    root.traverse(node => {
      if (node instanceof THREE.Mesh) node.geometry.dispose()
      if (node instanceof THREE.Mesh || node instanceof THREE.Sprite) {
        const materials = Array.isArray(node.material) ? node.material : [node.material]
        for (const material of materials) { material.map?.dispose(); material.dispose() }
      }
    })
  }
  function remove(key: string) {
    const group = effects.get(key)
    if (!group) return
    scene.remove(group)
    flights.get(group)?.mixer?.stopAllAction()
    flights.delete(group)
    disposeTree(group)
    effects.delete(key)
  }
  function create(scout: Scout) {
    const group = new THREE.Group()
    const hut = scout.spellId === 'leomund-s-tiny-hut'
    const color = hut ? 0xf6c16c : 0x94f8f2
    const base = new THREE.Mesh(new THREE.RingGeometry(hut ? 1.97 : .28, hut ? 2.03 : .32, 80),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: .8, depthWrite: false, side: THREE.DoubleSide }))
    base.rotation.x = -Math.PI / 2
    base.position.y = .035
    group.add(base)
    if (hut) {
      const dome = new THREE.Mesh(new THREE.SphereGeometry(2, 64, 32, 0, Math.PI * 2, 0, Math.PI / 2),
        new THREE.ShaderMaterial({
          transparent: true, side: THREE.DoubleSide, depthWrite: false,
          vertexShader: `varying vec3 n; varying vec3 v; varying vec3 p;
            void main(){p=position; n=normalMatrix*normal; vec4 q=modelViewMatrix*vec4(position,1.); v=-q.xyz; gl_Position=projectionMatrix*q;}`,
          fragmentShader: `varying vec3 n; varying vec3 v; varying vec3 p;
            void main(){float rim=pow(1.-abs(dot(normalize(n),normalize(v))),3.);
            float filigree=pow(abs(cos(12.*atan(p.z,p.x)+2.*p.y)),100.)*.13;
            gl_FragColor=vec4(1.,.68,.29,.035+.46*rim+filigree);}`,
        }))
      group.add(dome)
    } else {
      const icon = new THREE.TextureLoader().load('/assets/ui/action-icons/' + scout.spellId + '.png')
      icon.colorSpace = THREE.SRGBColorSpace
      const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: icon, transparent: true, depthWrite: false }))
      sprite.scale.setScalar(.78)
      sprite.position.y = .95
      group.add(sprite)
      const flight: { target: THREE.Vector3; mixer?: THREE.AnimationMixer; owl?: THREE.Group } = { target: new THREE.Vector3() }
      flights.set(group, flight)
      if (scout.form === 'owl') void new GLTFLoader().loadAsync('/assets/models/scouts/owl.glb').then(gltf => {
        if (!flights.has(group)) { disposeTree(gltf.scene); return }
        const owl = gltf.scene
        owl.scale.setScalar(1 / 1.524)
        owl.position.y = 1.14
        group.add(owl)
        sprite.visible = false
        flight.owl = owl
        if (gltf.animations[0]) {
          flight.mixer = new THREE.AnimationMixer(owl)
          flight.mixer.clipAction(gltf.animations[0]).play()
        }
      }).catch(() => { /* При недоступной модели остаётся значок заклинания. */ })
    }
    scene.add(group)
    return group
  }
  let elapsed = 0
  return {
    sync(scouts: readonly Scout[], position: (p: Scout) => THREE.Vector3, spacing = 1) {
      const stale = new Set(effects.keys())
      for (const scout of scouts) {
        if (scout.away) continue
        const key = scout.ownerId + '/' + scout.spellId + '/' + (scout.form ?? '')
        stale.delete(key)
        const effect = effects.get(key) ?? create(scout)
        const next = position(scout)
        const flight = flights.get(effect)
        if (!flight || !effects.has(key) || effect.position.distanceTo(next) > 18 * spacing) effect.position.copy(next)
        if (flight && !flight.target.equals(next)) {
          flight.target.copy(next)
          const dx = next.x - effect.position.x, dz = next.z - effect.position.z
          if (dx || dz) effect.rotation.y = Math.atan2(dx, dz)
        }
        effect.scale.setScalar(spacing)
        effects.set(key, effect)
      }
      stale.forEach(remove)
    },
    update(dt: number) {
      elapsed += dt
      for (const group of effects.values()) {
        const flight = flights.get(group)
        if (flight) {
          const distance = group.position.distanceTo(flight.target)
          if (distance > 0) group.position.lerp(flight.target, Math.min(1, dt * 5 * group.scale.x / distance))
          flight.mixer?.update(dt)
          if (flight.owl) flight.owl.position.y = 1.14 + Math.sin(elapsed * 3) * .045
        }
        const marker = group.children[1]
        if (marker instanceof THREE.Sprite) marker.position.y = .95 + Math.sin(elapsed * 2) * .06
      }
    },
    dispose() { for (const key of effects.keys()) remove(key) },
  }
}
