import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { loadSharedModelBuffer, recordModelAssetParse, registerCspSafeEmbeddedTextureLoader } from './model-assets'
import { disposePropModelAssets } from './prop-model-assets'
import type { Scene } from './types'

export type IllusionVisual = Pick<NonNullable<Scene['impressions']>[number],
  'id' | 'form' | 'label' | 'point' | 'combat_point' | 'recognized'>

const forms = {
  chest: ['/assets/models/environment/quaternius/chest_wood.glb', .72],
  barrel: ['/assets/models/environment/quaternius/barrel.glb', .69],
  knight: ['/assets/models/kaykit/knight.glb', 1.18],
} as const

// Значок звука остаётся резервной подписью, если файл образа недоступен.
function label(item: IllusionVisual) {
  const canvas = document.createElement('canvas')
  canvas.width = 512
  canvas.height = 96
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = '#171717d9'
  ctx.beginPath()
  ctx.roundRect(2, 2, 508, 92, 18)
  ctx.fill()
  ctx.font = 'bold 43px Georgia, serif'
  ctx.fillStyle = '#f4deb2'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(item.label, 256, 48, 480)
  const map = new THREE.CanvasTexture(canvas)
  map.colorSpace = THREE.SRGBColorSpace
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map, transparent: true, opacity: item.recognized ? .52 : 1, depthWrite: false }))
  sprite.scale.set(1.46, .274, 1)
  sprite.position.y = .8
  return sprite
}

type Instance = {
  root: THREE.Group
  fallback: THREE.Sprite
  request: AbortController
  mixer?: THREE.AnimationMixer
}

export function createIllusionVisuals(scene: THREE.Scene) {
  const instances = new Map<string, Instance>()
  const loader = new GLTFLoader()
  registerCspSafeEmbeddedTextureLoader(loader)

  async function load(item: IllusionVisual, instance: Instance) {
    if (item.form === 'footsteps' || item.form === 'bell') return
    const [url, extent] = forms[item.form]
    const signal = instance.request.signal
    const buffer = await loadSharedModelBuffer(url, { signal, timeoutMs: 15_000, maxBytes: 2_000_000 })
    if (signal.aborted) return
    recordModelAssetParse()
    const { scene: model, animations } = await loader.parseAsync(buffer, '')
    if (signal.aborted) {
      disposePropModelAssets(new Map([[item.id, model]]))
      return
    }
    const box = new THREE.Box3().setFromObject(model)
    const size = box.getSize(new THREE.Vector3())
    const center = box.getCenter(new THREE.Vector3())
    const scale = extent / Math.max(size.x, size.y, size.z, .001)
    model.scale.multiplyScalar(scale)
    model.position.set(-center.x * scale, -box.min.y * scale, -center.z * scale)
    model.traverse(node => {
      node.raycast = () => {}
      if (!(node instanceof THREE.Mesh) || !item.recognized) return
      for (const mat of Array.isArray(node.material) ? node.material : [node.material]) {
        mat.transparent = true
        mat.opacity = .31
        mat.depthWrite = false
        if (mat.color) mat.color.lerp(new THREE.Color(0x9be5df), .5)
      }
    })
    const clip = animations.find(a => a.name === 'idle')
    if (clip) {
      instance.mixer = new THREE.AnimationMixer(model)
      instance.mixer.clipAction(clip).play()
    }
    instance.root.add(model)
    instance.fallback.visible = false
  }

  function remove(key: string) {
    const instance = instances.get(key)
    if (!instance) return
    instances.delete(key)
    instance.request.abort()
    instance.mixer?.stopAllAction()
    instance.fallback.material.map?.dispose()
    instance.fallback.material.dispose()
    scene.remove(instance.root)
    disposePropModelAssets(new Map([[key, instance.root]]))
  }

  let elapsed = 0
  return {
    sync(items: readonly IllusionVisual[], position: (p: { x: number; y: number; point?: { x: number; z: number } }) => THREE.Vector3, spacing = 1) {
      const stale = new Set(instances.keys())
      for (const item of items) {
        const key = [item.id, item.form, item.recognized].join('/')
        stale.delete(key)
        let instance = instances.get(key)
        if (!instance) {
          const root = new THREE.Group()
          const fallback = label(item)
          fallback.raycast = () => {}
          root.add(fallback)
          scene.add(root)
          instance = { root, fallback, request: new AbortController() }
          instances.set(key, instance)
          void load(item, instance).catch(() => { /* Оставляем подпись. */ })
        }
        instance.root.position.copy(position({ ...item.point, point: item.combat_point }))
        instance.root.scale.setScalar(spacing)
      }
      stale.forEach(remove)
    },
    update(dt: number) {
      elapsed += dt
      for (const { mixer, fallback } of instances.values()) {
        mixer?.update(dt)
        if (fallback.visible) fallback.position.y = .8 + .045 * Math.sin(elapsed * 3)
      }
    },
    dispose() { for (const key of instances.keys()) remove(key) },
  }
}
