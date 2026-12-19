import * as T from 'three'
import type { Prop } from './interiors-layout'

// По модели из Blender течёт блик. На струе он ускоряется к чаше,
// на поверхности расходится от места, куда падает каждая струя.
function runningWater(mesh:T.InstancedMesh,source:T.MeshStandardMaterial){
  const water=source.clone(),time={value:0}
  water.customProgramCacheKey=()=> 'stormberg-fountain-flow-v1'
  water.onBeforeCompile=shader=>{
    shader.uniforms.flowTime=time
    shader.vertexShader='varying vec3 streamPoint;\n'+shader.vertexShader.replace('#include <begin_vertex>',
      '#include <begin_vertex>\nstreamPoint=position;')
    shader.fragmentShader='varying vec3 streamPoint; uniform float flowTime;\n'+shader.fragmentShader.replace('#include <color_fragment>',`
      #include <color_fragment>
      vec3 p=streamPoint;
      float r=length(p.xz);
      float falling=max(0.,1.78-p.y)+r*.45;
      float current=sin(falling*14.-flowTime*11.);
      vec2 sector=abs(p.xz);
      vec2 folded=vec2(max(sector.x,sector.y),min(sector.x,sector.y));
      float ripple=sin(42.*length(folded-vec2(1.1244,.4657))-flowTime*6.);
      float pool=1.-smoothstep(.46,.51,p.y);
      float glint=mix(current,ripple,pool);
      diffuseColor.rgb*=.94+.14*glint;
      diffuseColor.rgb+=vec3(.19,.31,.32)*smoothstep(.76,1.,glint);
    `)
  }
  mesh.material=water
  mesh.onBeforeRender=()=>{time.value=performance.now()*.001}
}

type Part = { mesh: T.InstancedMesh; local: T.Matrix4 }
type Slot = { matrix: T.Matrix4; sphere: T.Sphere; batch: Batch }
type Batch = {
  key: string; market: boolean; street: boolean; capacity: number
  slots: Slot[]; count: number; dirty: boolean; loading: boolean; parts: Part[]
}

// Для каждого примитива модели остаётся исходный материал, текстуры, обе
// стороны и нормали. Повторы на разных улицах получают только матрицу.
export function propBatches(scene: T.Scene, load: (key:string) => Promise<T.Group>) {
  const batches = new Map<string, Batch>()
  const tmp = new T.Matrix4()
  function prepare(props: Prop[], parent: T.Group, street: boolean): Slot[] {
    parent.updateMatrix()
    // Подвижный жернов собран с приводом мельницы в buildings.ts.
    return props.filter(p => !p.info?.mill).map(p => {
      const market = street && parent.userData.market && /^kenney_town_stall_(green|red)$/u.test(p.key)
      const id = (market ? 'market:' : street ? 'street:' : 'room:') + p.key
      let batch = batches.get(id)
      if (!batch) {
        batch = { key:p.key, market, street, capacity:0, slots:[], count:0, dirty:false, loading:false, parts:[] }
        batches.set(id,batch)
      }
      batch.capacity++
      const matrix = new T.Matrix4().makeRotationY(Math.PI*p.turn/2)
        .scale(new T.Vector3(p.w,p.h,p.d)).setPosition(p.x,p.y,p.z).premultiply(parent.matrix)
      const center = new T.Vector3(0,.5,0).applyMatrix4(matrix)
      return {matrix, sphere:new T.Sphere(center, Math.hypot(p.w,p.h,p.d)/2), batch}
    })
  }
  async function create(batch: Batch) {
    batch.loading = true
    const source = await load(batch.key)
    const item = batch.market ? source.clone() : source
    if (batch.market) {
      // У старой модели тента поднимается только кромка ткани.
      const cloth = item.getObjectByName('cloth')
      if (cloth instanceof T.Mesh) {
        const ridge = new T.Box3().setFromBufferAttribute(cloth.geometry.attributes.position).max.y
        cloth.scale.y = .27
        cloth.position.y += ridge * (1 - cloth.scale.y)
      }
    }
    item.updateMatrixWorld(true)
    item.traverseVisible(n => {
      if (!(n instanceof T.Mesh)) return
      const mesh = new T.InstancedMesh(n.geometry, n.material, batch.capacity)
      if(batch.key==='detail_fountain'&&n.material instanceof T.MeshStandardMaterial&&n.material.name==='Water')
        runningWater(mesh,n.material)
      mesh.name = batch.key
      mesh.receiveShadow = true
      mesh.castShadow = batch.street
      mesh.instanceMatrix.setUsage(T.DynamicDrawUsage)
      mesh.matrixAutoUpdate = false
      mesh.boundingSphere = new T.Sphere()
      batch.parts.push({mesh,local:n.matrixWorld.clone()})
    })
    batch.dirty = true
  }
  function show(slots: Slot[], view?: T.Frustum) {
    for (const slot of slots) {
      const batch = slot.batch
      // Тень от объекта за краем кадра по-прежнему может попасть на мостовую.
      if (view && !view.intersectsSphere(slot.sphere)) continue
      if (!batch.loading) void create(batch).catch(console.error)
      if (batch.slots[batch.count] !== slot) {
        batch.slots[batch.count] = slot
        batch.dirty = true
      }
      batch.count++
    }
  }
  function flush() {
    for (const batch of batches.values()) {
      if (batch.count !== batch.slots.length) {
        batch.slots.length = batch.count
        batch.dirty = true
      }
      if (!batch.dirty) {batch.count = 0; continue}
      for (const {mesh,local} of batch.parts) {
        mesh.count = batch.count
        if (!mesh.count) {mesh.removeFromParent();continue}
        if (!mesh.parent) scene.add(mesh)
        const bounds = mesh.boundingSphere!.makeEmpty()
        for (let i=0;i<mesh.count;i++) {
          const slot = batch.slots[i]
          mesh.setMatrixAt(i,tmp.multiplyMatrices(slot.matrix,local))
          bounds.union(slot.sphere)
        }
        mesh.instanceMatrix.needsUpdate = true
      }
      batch.count = 0
      batch.dirty = false
    }
  }
  // Запрашиваем модели за пределами кадра до поворота камеры.
  function preload(slots:Slot[]) {
    for (const {batch} of slots) if (!batch.loading) void create(batch).catch(console.error)
  }
  // Собираем инстансы заранее, чтобы компиляция материалов не останавливала
  // первый поворот к рынку. Видимые экземпляры по-прежнему отбирает show.
  async function warmup(target:T.Group, lots:Slot[][]) {
    const models = new Set(lots.flat().map(slot=>slot.batch))
    await Promise.all([...models].map(async batch => {
      if (!batch.loading) await create(batch).catch(console.error)
      for (const {mesh} of batch.parts) target.add(mesh)
    }))
  }
  return {prepare,preload,warmup,show,flush}
}
