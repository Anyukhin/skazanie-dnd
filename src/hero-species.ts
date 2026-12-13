import { Color, Group, Mesh, MeshStandardMaterial, Vector3 } from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import catalog from '../data/hero-appearance-v1.json'
import type { ActorModelOptions } from './actor-models'
import { speciesLayer } from './character-creation/appearance'
import { loadSharedModelBuffer, recordModelAssetParse } from './model-assets'
import type { HeroAppearanceV1 } from './types'

const strides = new WeakMap<Group, () => void>()
export function updateSteed(root: Group) { strides.get(root)?.() }

function mountSteed(root: Group, motion: Group, layer: Group) {
  const feet = ['foot_l', 'foot_r'].map(name => root.getObjectByName(name))
  const legs = ['ForeL', 'ForeR', 'RearR', 'RearL'].map(socket => {
    const mesh = layer.children.find(part => part.userData.socket === socket)
    if (!(mesh instanceof Mesh)) throw Error('Нет конечности ' + socket)
    return mesh
  })
  // Одна диагональная пара на каждую стопу исходного клипа. Ось поворота
  // под лопаткой, у задней пары на уровне крупа.
  for (const leg of legs) {
    const rear = leg.userData.socket.startsWith('Rear')
    leg.geometry.computeBoundingBox()
    const z = rear ? leg.geometry.boundingBox!.getCenter(new Vector3()).z : 0
    leg.geometry.translate(0, -.81, -z)
    leg.position.set(0, .81, z)
  }
  root.userData.quadruped = true
  const p = new Vector3()
  strides.set(root, () => {
    feet.forEach((foot, i) => {
      if (!foot) return
      motion.worldToLocal(foot.getWorldPosition(p))
      for (const index of [i, i+2]) {
        const leg = legs[index]
        leg.rotation.x = Math.max(-.55, Math.min(.55, -p.z * .85))
        // Подъём не поднимает плечо сквозь спину. При опоре нижний край
        // копыта остаётся у земли и при наклоне конечности.
        const lift = Math.max(0, Math.min(.16, p.y - .14))
        const angle = leg.rotation.x
        leg.scale.y = (.81 - lift - .075*Math.abs(Math.sin(angle))) / (.81*Math.cos(angle))
      }
    })
  })
}

export async function attachSpecies(root: Group, motion: Group, species: string, look: HeroAppearanceV1,
  options: ActorModelOptions, dispose: (group: Group) => void) {
  const id = speciesLayer(species)
  const head = root.getObjectByName('Head')
  if (!id || !head || options.blender === false) return
  const { signal, fetcher, maxGlbBytes, timeoutMs = 8000 } = options
  let layer: Group | undefined
  try {
    const buffer = await loadSharedModelBuffer(`/assets/models/hero-species/${id}.glb`,
      { signal, fetcher, timeoutMs, maxBytes: Math.min(maxGlbBytes ?? Infinity, 512 * 1024) })
    signal?.throwIfAborted()
    recordModelAssetParse()
    layer = (await new GLTFLoader().parseAsync(buffer, '')).scene
    signal?.throwIfAborted()
    const colors = [null, new Color(catalog.colors.skinTone[look.skinTone]),
      new Color(catalog.colors.hairColor[look.hairColor]), new Color(catalog.colors.eyeColor[look.eyeColor])]
    for (const mesh of layer.children) {
      if (!(mesh instanceof Mesh) || !(mesh.material instanceof MeshStandardMaterial)) throw Error('Нет сетки облика')
      const { color, _palette } = mesh.geometry.attributes
      for (let i = 0; i < color.count; i++) {
        const tone = colors[_palette.getX(i)]
        if (!tone) continue
        const shade = _palette.getY(i) ** 2.2
        color.setXYZ(i, tone.r*shade, tone.g*shade, tone.b*shade)
      }
      mesh.geometry.deleteAttribute('_palette')
      mesh.geometry.computeVertexNormals()
      mesh.material.metalness = id === 'warforged' || id === 'autognome' ? .52 : 0
      mesh.material.roughness = id === 'plasmoid' ? .21 : .76
      mesh.castShadow = mesh.receiveShadow = true
      mesh.name = 'species-' + mesh.userData.socket
    }
    const steed = id === 'centaur' || id === 'bariaur'
    const replace = layer.children.some(mesh => mesh.userData.replace)
    if (steed) mountSteed(root, motion, layer)
    root.traverse(mesh => {
      if (replace && /^(Head_(Face|Eyes|Eyebrows)|Hair_|hero-hair|hero-beard)/.test(mesh.name)) mesh.visible = false
      if (steed && /^(Male_Ranger_)?(Legs|Feet|Feet_Boots)$/.test(mesh.name)) mesh.visible = false
    })
    for (const mesh of [...layer.children]) {
      if (mesh.userData.socket === 'Head') {
        if (replace) {
          mesh.scale.x = { angular: .92, broad: 1.12, oval: 1, round: 1.07 }[look.face]
          mesh.scale.y = look.face === 'round' ? .93 : 1
        }
        head.add(mesh)
      } else motion.add(mesh)
    }
    root.userData.heroSpecies = id
    root.updateMatrixWorld(true)
  } catch {
    // Без слоя остаётся рабочая основа с исходными сокетами и одеждой.
    signal?.throwIfAborted()
  } finally {
    if (layer) dispose(layer)
  }
}
