import * as THREE from 'three'
import { cellExists, revealedAt } from '../tactical-map-client'
import type { TacticalMap } from '../types'
import { addCourt } from './court'
import { createLomarTower } from './lomar'
import { makeSpace } from './landing-space'
import { buildTavern } from './tavern-room'
import { gateLeaf } from './outer-gate'
import { workshop } from './palace-atelier'
import { palacePaint } from './palace-paint'
import { portalFrame, wall } from './palace-walls'

// Координаты исходных сцен прогулки. На сервере каждый план начинается
// с (0, 0), высоту отсчитываем от пола текущего яруса.
const layouts = new Map([
  ['astohan-landing:south-court:v1', { x: 6, z: 17, width: 13, height: 13, kind: 'court' }],
  ['astohan-landing:seven-knots:v1', { x: 5, z: 3, width: 14, height: 12, kind: 'hall' }],
  ['astohan-landing:lomar-gallery:v1', { x: 25, z: 19, width: 11, height: 11, kind: 'gallery' }],
  ['astohan-landing:lomar-observatory:v1', { x: 26, z: 20, width: 9, height: 9, kind: 'dome' }],
])

type Landing = ReturnType<typeof build>
// В пределах одной доски сохраняем дорогие холсты и геометрию при каждом
// открытии тумана. Две вкладки или доски не делят маску видимости.
const active = new WeakMap<object, Landing>()

function build(map: TacticalMap, x: number, z: number, kind: string) {
  const scene = new THREE.Scene()
  let fire: ((dt: number) => void) | undefined
  if (kind === 'court') {
    addCourt(scene, () => {})
    // В демо к северной стене примыкает вся галерея. Здесь видна
    // только обращённая к порту сторона её закрытых ворот.
    const gate = new THREE.Group()
    const { place, finish } = workshop(gate)
    const paint = palacePaint()
    for (const sign of [-1, 1]) {
      wall(place(sign * 2, 0), 2, paint)
      const { pivot } = gateLeaf(gate, 1, 2.05)
      pivot.position.set(sign, 0, .11)
      if (sign > 0) pivot.rotation.y = Math.PI
    }
    portalFrame(place(0, 0), paint, 2.05)
    finish()
    gate.position.set(12, 0, 16.97)
    scene.add(gate)
  }
  else if (kind === 'hall') fire = buildTavern(scene, () => {}).step
  else createLomarTower(scene, makeSpace(), kind === 'gallery' ? 1 : 2)
  const group = new THREE.Group()
  group.name = map.tilesetId
  group.add(...scene.children)
  group.position.set(-x, .012, -z)

  const { width, height } = map
  const cells = new Uint8Array(width * height)
  const mask = new THREE.DataTexture(cells, width, height, THREE.RedFormat)
  mask.unpackAlignment = 1
  const overhead = { value: 1 }
  const materials = new Set<THREE.Material>()
  const geometries = new Set<THREE.BufferGeometry>()
  const textures = new Set<THREE.Texture>([mask])
  const lamps: THREE.PointLight[] = []
  const panorama: THREE.Object3D[] = []
  group.traverse(object => {
    if (object instanceof THREE.PointLight) lamps.push(object)
    if (!(object instanceof THREE.Mesh)) return
    geometries.add(object.geometry)
    for (const mat of Array.isArray(object.material) ? object.material : [object.material]) {
      if (materials.has(mat)) continue
      materials.add(mat)
      for (const texture of Object.values(mat)) if (texture instanceof THREE.Texture) textures.add(texture)
      // Небо и панорама за краем поля не содержат игровых объектов.
      if (object.name === 'stormberg-lower-city' || mat.fog === false) {
        panorama.push(object)
        continue
      }
      // Локальные декорации собраны пакетами. Маска в мировых координатах
      // отсекает скрытые части одного пакета, включая мебель и ступени.
      mat.customProgramCacheKey = () => 'astohan-landing-v1'
      mat.onBeforeCompile = (shader: THREE.WebGLProgramParametersWithUniforms) => {
        shader.uniforms.landingSize = { value: new THREE.Vector2(width, height) }
        shader.uniforms.landingMask = { value: mask }
        shader.uniforms.landingOverhead = overhead
        shader.vertexShader = 'varying vec3 landingPoint;\n' + shader.vertexShader.replace('#include <project_vertex>', `
          #include <project_vertex>
          vec4 landingVertex = vec4(transformed, 1.);
          #ifdef USE_INSTANCING
            landingVertex = instanceMatrix * landingVertex;
          #endif
          landingPoint = (modelMatrix * landingVertex).xyz;
        `)
        shader.fragmentShader = `
          varying vec3 landingPoint;
          uniform vec2 landingSize;
          uniform sampler2D landingMask;
          uniform float landingOverhead;
        ` + shader.fragmentShader.replace('#include <clipping_planes_fragment>', `
          #include <clipping_planes_fragment>
          if (landingOverhead > .5 && landingPoint.y > 2.15) discard;
          vec2 uvCell = landingPoint.xz / landingSize;
          if (all(greaterThanEqual(uvCell, vec2(0.))) && all(lessThan(uvCell, vec2(1.)))
              && texture2D(landingMask, uvCell).r < .5) discard;
        `)
      }
    }
  })
  let last = 0
  return {
    group,
    reveal(next: TacticalMap) {
      for (let i = 0; i < cells.length; i++) {
        const col = i % width, row = Math.floor(i / width)
        cells[i] = !cellExists(next, col, row) || revealedAt(next, col, row) ? 255 : 0
      }
      mask.needsUpdate = true
      for (const lamp of lamps) lamp.visible = revealedAt(next, Math.floor(lamp.position.x - x), Math.floor(lamp.position.z - z))
    },
    update(camera: THREE.Camera) {
      const plan = camera instanceof THREE.OrthographicCamera
      overhead.value = plan && kind !== 'court' ? 1 : 0
      for (const object of panorama) object.visible = !plan
    },
    animated: Boolean(fire),
    animate(ms: number) {
      fire?.(Math.min(.1, Math.max(0, (ms - last) / 1000)))
      last = ms
    },
    dispose() {
      group.removeFromParent()
      group.traverse(object => { if (object instanceof THREE.InstancedMesh) object.dispose() })
      for (const item of [...textures, ...geometries, ...materials]) item.dispose()
    },
  }
}

export function mountLanding(parent: THREE.Group, map: TacticalMap, owner: object = parent) {
  const plan = layouts.get(map.tilesetId)
  if (typeof document === 'undefined' || !plan || plan.width !== map.width || plan.height !== map.height) return
  const cached = active.get(owner)
  const layer = cached?.group.name === map.tilesetId ? cached : build(map, plan.x, plan.z, plan.kind)
  active.set(owner, layer)
  layer.reveal(map)
  parent.add(layer.group)
  return {
    ...layer,
    dispose() {
      if (layer.group.parent !== parent) return
      if (active.get(owner) === layer) active.delete(owner)
      layer.dispose()
    },
  }
}
