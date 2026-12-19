import {northernTrees,northernMid,northernFar} from './northern-trees'
import { meadowWind } from './vegetation-wind'
import * as THREE from 'three'
import { foliageView, softenFoliage } from './vegetation-view'
import { worldLoader } from './world-loader'

// Источники и лицензии — models/environment/manifest.json и styles/stylized/manifest.json.
const props = '/assets/styles/stylized/props/'
const nature = '/assets/models/environment/releases/5f884daa35bf2ebe49f61f75/quaternius-nature/'
const kenney = '/assets/models/environment/kenney/'
const models = {
  ...northernTrees,
  snag: nature + 'dead_tree_4', twisted: nature + 'dead_tree_2',
  bush: nature + 'bush_common', shrub: nature + 'bush_common_flowers',
  fern: new URL('./northern-meadow/fern.glb',import.meta.url).href,
  grass: new URL('./northern-meadow/grass.glb',import.meta.url).href,
  flower: new URL('./northern-meadow/flower.glb',import.meta.url).href,
  blossom: new URL('./northern-meadow/blossom.glb',import.meta.url).href,
  clover: props + 'extra_clover_patch', reeds: props + 'detail_reed_cluster',
  stone: kenney + 'rock_large_a',
  crag: kenney + 'rock_tall_a', gravel: kenney + 'rock_small_b',
}
export type Species = keyof typeof models
export type Plant = {
  x: number, y: number, z: number, height: number, width: number,
  angle: number, species: Species, color: THREE.Color, rank: number,
}

// Один общий набор инстансов на примитив GLB. Буферы растут только при
// переходе в более густые заросли, геометрия и материалы остаются исходными.
const alternate: Partial<Record<Species,Species>>={oak:'oakB',crown:'crownB',pine:'pineB'}
const simplified=northernFar
const woody=new Set(['oak','crown','pine','oakB','crownB','pineB'])
function variant(p:Plant):Species {
  const second=alternate[p.species]
  return second&&Math.sin(p.x*19.72+p.z*8.15)>0 ? second : p.species
}

// У некоторых пород (включая сухостой) нет средней модели. Не теряем
// дерево при смене масштаба, а берём исходный GLB той же породы.
export function queuePlant<T extends {queue:Plant[]}>(p:Plant,level:Map<Species,T>,full:Map<Species,T>,key=variant(p)) {
  const batch=level.get(key)??full.get(key)??full.get(p.species)
  if(!batch)throw new Error('Отсутствует исходная модель растения '+p.species)
  batch.queue.push(p)
}

export async function loadPlants(scene: THREE.Scene, renderer: THREE.WebGLRenderer) {
  const wind = meadowWind()
  let vegetationAA = true
  const softened = new Set<THREE.Material>()
  const anisotropy=Math.min(4,renderer.capabilities.getMaxAnisotropy())
  const small = new Set(['grass', 'flower', 'blossom', 'reeds', 'clover', 'fern'])
  const loader = worldLoader()
  const batches = new Map<Species, ReturnType<typeof batch>>()
  const middle = new Map<Species, ReturnType<typeof batch>>()
  const views = new Map<Species, ReturnType<typeof batch>>()
  // Обычные деревья остаются объёмными вплоть до края карты. Для каждого
  // вида хватает одного общего буфера облегчённых экземпляров.
  async function treeLevel([key,url]:[string,string],far:boolean){
    const {scene:prefab}=await loader.loadAsync(url)
    const target=far?views:middle
    target.set(key as Species,batch(prefab,key as Species,false,far))
  }
  const distantTrees=Promise.all([
    ...Object.entries(simplified).map(pair=>treeLevel(pair,true)),
    ...Object.entries(northernMid).map(pair=>treeLevel(pair,false)),
  ])
  await Promise.all(Object.entries(models).map(async ([key, url]) => {
    const { scene: prefab } = await loader.loadAsync(url.endsWith('.glb') ? url : url + '.glb')
    // На краях маски GLB фильтрация смешивает зелёный с прозрачным чёрным.
    // Компенсируем это до освещения и съёмки всех ракурсов.
    if (!small.has(key)) prefab.traverse(node => {
      if (!(node instanceof THREE.Mesh)) return
      const materials: THREE.Material[] = Array.isArray(node.material) ? node.material : [node.material]
      for (const material of materials) {
        if (!(material instanceof THREE.MeshStandardMaterial) || !material.name.startsWith('Leaves') || !material.map || !material.alphaTest) continue
        material.onBeforeCompile = shader => {
          shader.fragmentShader = shader.fragmentShader.replace('#include <map_fragment>', `
            diffuseColor *= texture2D(map, vMapUv, .65);
            diffuseColor.rgb /= max(diffuseColor.a, .50);
            diffuseColor.rgb = max(diffuseColor.rgb, vec3(.055, .09, .013));
          `)
        }
      }
    })
    if (small.has(key) || ['bush','fern','shrub','snag','twisted'].includes(key)) {
      views.set(key as Species, batch(foliageView(renderer, prefab, !small.has(key)), key as Species, true))
    }
    batches.set(key as Species, batch(prefab, key as Species))
  }))
  await distantTrees
  const transform = new THREE.Object3D()
  const matrix = new THREE.Matrix4()
  function batch(prefab: THREE.Group, key: Species, view = false, far = false) {
    const parts: THREE.Mesh[] = []
    const bounds = new THREE.Box3().setFromObject(prefab)
    prefab.traverse(node => { if (node instanceof THREE.Mesh) parts.push(node) })
    const h = bounds.max.y - bounds.min.y
    if(woody.has(key)||key==='elder')for(const part of parts){
      for(const m of Array.isArray(part.material)?part.material:[part.material]){
        if(m.alphaTest>0)m.shadowSide=THREE.DoubleSide
      }
    }
    if (small.has(key)) {
      for (const part of parts) {
        const materials = Array.isArray(part.material) ? part.material : [part.material]
        if(view&&key==='grass'&&part.material instanceof THREE.MeshBasicMaterial){
          // В отличие от остальных дальних силуэтов, луг принимает тени от крон.
          const card=part.material
          part.material=new THREE.MeshLambertMaterial({map:card.map,side:THREE.DoubleSide,alphaTest:card.alphaTest})
          card.dispose()
          wind.apply(part.material,bounds.min.y,h,true,true)
        }else for (const material of materials)wind.apply(material,bounds.min.y,h,key==='grass',view)
      }
    }
    for (const part of parts) {
      for (const material of Array.isArray(part.material)?part.material:[part.material]) {
        if (!('map' in material) || !(material.map instanceof THREE.Texture) || softened.has(material)) continue
        if (!material.map.isRenderTargetTexture) {
          material.map.anisotropy=anisotropy
          material.map.minFilter=THREE.LinearMipmapLinearFilter
        }
        if (material.alphaTest>0) {
          softenFoliage(material,()=>vegetationAA,!far && (woody.has(key) || key==='elder'))
          softened.add(material)
        }
      }
    }
    const queue: Plant[] = []
    const previous: Plant[] = []
    let meshes: THREE.InstancedMesh[] = []
    function flush() {
      // При повороте камеры переоцениваются деревья. Большинство пакетов
      // травы и камней остаётся прежним, их буферы уже есть на видеокарте.
      let first = 0
      while (first<queue.length && queue[first]===previous[first]) first++
      if (first===queue.length && first===previous.length) {
        queue.length=0
        return
      }
      if (queue.length > (meshes[0]?.instanceMatrix.count ?? 0)) {
        first = 0
        for (const mesh of meshes) { scene.remove(mesh); mesh.dispose() }
        const capacity = THREE.MathUtils.ceilPowerOfTwo(queue.length)
        meshes = parts.map(part => {
          const mesh = new THREE.InstancedMesh(part.geometry, part.material, capacity)
          mesh.name = 'vegetation/' + key + (far?'/far':'')
          mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
          // Инстансы уже отобраны вокруг игрока. Сфера общего пакета охватывает
          // камеру, пересчёт по всем матрицам не помогает отсечь ни одной травинки.
          mesh.frustumCulled = !view && key!=='grass'
          mesh.receiveShadow = true
          mesh.castShadow = !view && !far && (woody.has(key)||['elder','snag','twisted','crag'].includes(key))
          scene.add(mesh)
          return mesh
        })
      }
      for (let index=first;index<queue.length;index++) {
        const p = queue[index]
        previous[index] = p
        const scale = p.height / h
        const y = p.y - bounds.min.y * scale
        if (view) {
          const span = key === 'grass' ? p.width / (bounds.max.x - bounds.min.x) : scale * p.width
          const mesh = meshes[0]
          matrix.makeScale(span,scale,span)
          mesh.setMatrixAt(index,matrix.setPosition(p.x,y,p.z))
          mesh.setColorAt(index, p.color)
          continue
        }
        transform.position.set(p.x, y, p.z)
        transform.rotation.y = p.angle
        const span = scale * p.width
        transform.scale.set(span, scale, span)
        transform.updateMatrix()
        for (let i=0;i<meshes.length;i++) {
          const mesh = meshes[i]
          mesh.setMatrixAt(index, matrix.multiplyMatrices(transform.matrix, parts[i].matrixWorld))
          mesh.setColorAt(index, p.color)
        }
      }
      previous.length = queue.length
      for (const mesh of meshes) {
        mesh.visible = queue.length > 0
        mesh.count = queue.length
        if (!mesh.visible) continue
        if (mesh.frustumCulled) mesh.computeBoundingSphere()
        if (first===mesh.count) continue
        mesh.instanceMatrix.needsUpdate = true
        mesh.instanceColor!.needsUpdate = true
        // Пакет мог не попасть в кадр после предыдущего flush. Не теряем
        // диапазон, ещё не отправленный на GPU.
        const start = Math.min(first, (mesh.instanceMatrix.updateRanges[0]?.start ?? Infinity)/16)
        mesh.instanceMatrix.clearUpdateRanges()
        mesh.instanceMatrix.addUpdateRange(start*16,(mesh.count-start)*16)
        mesh.instanceColor!.clearUpdateRanges()
        mesh.instanceColor!.addUpdateRange(start*3,(mesh.count-start)*3)
      }
      queue.length = 0
    }
    return { queue, flush, parts }
  }
  return {
    grassMap:(views.get('grass')!.parts[0].material as THREE.MeshLambertMaterial).map!,
    animate(x:number,z:number,time:number,radius:number,aa=true,grassRadius=radius,bladeStart=24,bladeEnd=32) {
      vegetationAA=aa
      wind.update(x,z,time,radius,aa,grassRadius,bladeStart,bladeEnd)
    },
    // У ратуши нет части видов цветов и деревьев, поэтому поворот камеры
    // на старте сам по себе не прогревает их шейдеры. Для служебного кадра
    // сохраняем все признаки реального инстанса, включая окраску.
    warmMaterials(draw:()=>void) {
      const samples:THREE.InstancedMesh[] = []
      const white = new THREE.Color()
      try {
        for (const b of [...batches.values(),...middle.values(),...views.values()]) for (const part of b.parts) {
          const sample = new THREE.InstancedMesh(part.geometry,part.material,1)
          sample.frustumCulled = false
          sample.receiveShadow = true
          sample.setColorAt(0,white)
          samples.push(sample)
          scene.add(sample)
        }
        draw()
      } finally {
        for (const sample of samples) {
          sample.removeFromParent()
          sample.dispose()
        }
      }
    },
    add(p: Plant, species = variant(p)) { batches.get(species)!.queue.push(p) },
    mid(p:Plant){queuePlant(p,middle,batches)},
    distant(p: Plant) { queuePlant(p,views,batches,p.species) },
    flush() {
      for (const b of batches.values()) b.flush()
      for (const b of middle.values()) b.flush()
      for (const b of views.values()) b.flush()
    },
  }
}
