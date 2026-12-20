import * as T from 'three'
import type { ActorModel } from '../../src/actor-models'

// В G на рост человека приходится около 15 пикселей. Из одетой игровой
// модели берём силуэт, цвет ткани и четыре опорных кадра её же шага.
const frames = 4

function bake(actor: ActorModel, walking: boolean) {
  actor.setPose('idle',0)
  actor.updateMatrixWorld(true)
  const inverse = actor.matrixWorld.clone().invert()
  const point = new T.Vector3(), color = new T.Color()
  const positions: number[] = [], colors: number[] = [], indices: number[] = []
  const parts: { mesh:T.Mesh, vertices:number[] }[] = []
  actor.traverseVisible(mesh => {
    if (!(mesh instanceof T.Mesh) || /^(embroidery-|Head_Eyes|Head_Eyebrows)/.test(mesh.name)) return
    const g = mesh.geometry, attr = g.getAttribute('color')
    const matrix = new T.Matrix4().multiplyMatrices(inverse,mesh.matrixWorld)
    // Объединяем близкие вершины внутри одной детали, не сшивая одежду с телом.
    const cells = new Map<number,number>(), vertices:number[] = []
    const remap = new Uint32Array(g.getAttribute('position').count)
    for (let i=0;i<remap.length;i++) {
      mesh.getVertexPosition(i,point).applyMatrix4(matrix)
      const key = Math.round(point.x*16) + 128*Math.round(point.y*16) + 16384*Math.round(point.z*16)
      const found = cells.get(key)
      if (found !== undefined) { remap[i] = found; continue }
      const vertex = positions.length/3
      remap[i] = vertex
      cells.set(key,vertex)
      vertices.push(i)
      positions.push(point.x,point.y,point.z)
      // На базовой GLB кожа и обувь окрашены текстурой, на костюме — вершинами.
      if (attr && !mesh.name.startsWith('Head_')) color.fromBufferAttribute(attr,i)
      else color.set(mesh.name.startsWith('Head_') || mesh.name.startsWith('Arms') ? '#ce9573' : '#49372e')
      colors.push(color.r,color.g,color.b)
    }
    parts.push({mesh,vertices})
    const count = g.index?.count ?? remap.length
    for (let i=0;i<count;i+=3) {
      const a=remap[g.index?.getX(i) ?? i], b=remap[g.index?.getX(i+1) ?? i+1], c=remap[g.index?.getX(i+2) ?? i+2]
      if (a!==b && a!==c && b!==c) indices.push(a,b,c)
    }
  })
  const geometry = new T.BufferGeometry()
  geometry.setAttribute('position',new T.Float32BufferAttribute(positions,3))
  geometry.setAttribute('color',new T.Float32BufferAttribute(colors,3))
  geometry.setIndex(indices)
  geometry.computeVertexNormals()
  geometry.morphAttributes.position = Array.from({length:frames},(_,frame)=>{
    actor.setPose('walk',frame/frames)
    actor.updateMatrixWorld(true)
    const pose = new Float32Array(positions.length)
    let offset = 0
    for (const {mesh,vertices} of parts) {
      const matrix = new T.Matrix4().multiplyMatrices(inverse,mesh.matrixWorld)
      for (const i of vertices) {
        mesh.getVertexPosition(i,point).applyMatrix4(matrix).toArray(pose,offset)
        offset += 3
      }
    }
    return new T.BufferAttribute(pose,3)
  })
  actor.setPose(walking ? 'walk' : 'idle')
  return geometry
}

export function crowdLod(scene:T.Scene, capacity:number) {
  const batches = new Map<string,T.InstancedMesh>()
  const material = new T.MeshStandardMaterial({vertexColors:true,roughness:.9,side:T.DoubleSide})
  const matrix = new T.Matrix4(), pose = new T.Mesh()
  const weights = pose.morphTargetInfluences = new Array<number>(frames).fill(0)

  return {
    begin() {
      for (const batch of batches.values()) batch.count = 0
    },
    prepare(key:string, actor:ActorModel) {
      if (batches.has(key)) return
      const batch = new T.InstancedMesh(bake(actor,false),material,capacity)
      batch.frustumCulled = false
      batch.receiveShadow = true
      batch.setMorphAt(0,pose)
      batch.count = 0
      batches.set(key,batch)
      scene.add(batch)
    },
    show(key:string, walking:boolean, phase:number, x:number,y:number,z:number,yaw:number) {
      const batch = batches.get(key)
      if (!batch) return false
      const i = batch.count++
      batch.setMatrixAt(i,matrix.makeRotationY(yaw).setPosition(x,y,z))
      weights.fill(0)
      if (walking) {
        const step = (phase % 1) * frames, from = Math.floor(step)
        weights[from] = 1 - (step-from)
        weights[(from+1)%frames] = step-from
      }
      batch.setMorphAt(i,pose)
      return true
    },
    flush() {
      for (const batch of batches.values()) {
        batch.visible = batch.count > 0
        if (!batch.visible) continue
        batch.instanceMatrix.needsUpdate = true
        batch.morphTexture!.needsUpdate = true
      }
    },
  }
}
