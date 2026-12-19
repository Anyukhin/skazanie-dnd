import { registerHooks } from 'node:module'
import assert from 'node:assert/strict'
import test from 'node:test'

registerHooks({resolve(s,c,next){
  if (s.endsWith('.json')) return {...next(s,c),importAttributes:{type:'json'}}
  if (s.startsWith('.') && !/\.[cm]?[jt]s$/.test(s)) s+='.ts'
  return next(s,c)
}})
import { Scene, Texture, ShaderMaterial, PerspectiveCamera, Group } from 'three'
const { toWorld, toAtlas }=await import('./world-space.ts')
const { buildTerrain, heightAt, bridgeAt, roadDistance }=await import('./terrain.ts')
const { waterPatch }=await import('./water.ts')
const { placePiers }=await import('./terrain-crossing.ts')
const { distantMeadow }=await import('./distant-meadow.ts')

test('Рельеф, мосты и вода сохраняют адреса атласа. У Брода берег продолжается без шва',()=>{
  const scene=new Scene()
  const update=buildTerrain(scene)
  const edge=new Map()
  let land=0, water=0, deck=0, joined=0
  scene.traverse(mesh=>{
    if(!mesh.isMesh) return
    const {position:p,uv,normal,color}=mesh.geometry.attributes
    const sea=mesh.material.isShaderMaterial
    if(sea) water++
    else if(color) land++
    else deck++
    for(let i=0;i<p.count;i++){
      const x=uv.getX(i),z=uv.getY(i)
      if(i%71===0 || z===1024){
        const [u,v]=toWorld(x,z)
        assert(Math.abs(u-p.getX(i))<.001 && Math.abs(v-p.getZ(i))<.001)
      }
      if(!color) continue
      assert(normal.getY(i)>0)
      if(z===1024 && x>=256 && x<=1024){
        const point=[p.getX(i),p.getY(i),p.getZ(i),normal.getX(i),normal.getY(i),normal.getZ(i)]
        if(mesh.parent===scene) edge.set(x,point)
        else {assert.deepEqual(point,edge.get(x)); joined++}
      }
    }
    if(!color)return
    const index=mesh.geometry.index.array
    for(let i=0;i<index.length;i+=3){
      const a=index[i],b=index[i+1],c=index[i+2]
      const cross=(p.getZ(b)-p.getZ(a))*(p.getX(c)-p.getX(a))-(p.getX(b)-p.getX(a))*(p.getZ(c)-p.getZ(a))
      assert(cross>0)
      // Проверяем опору между вершинами, в том числе на крутой опушке
      // около (289,129), где исходный шаг давал расхождение больше 20 см.
      if(mesh.parent!==scene || (i%177 && (uv.getX(a)<282 || uv.getX(a)>295 || uv.getY(a)<124 || uv.getY(a)>138)))continue
      const y=(p.getY(a)+p.getY(b)+p.getY(c))/3
      if(y<2)continue
      const x=(p.getX(a)+p.getX(b)+p.getX(c))/3,z=(p.getZ(a)+p.getZ(b)+p.getZ(c))/3
      const [u,v]=toAtlas(x,z)
      if(bridgeAt(u,v))continue // Высота шага здесь задана настилом поверх земли.
      assert(Math.abs(heightAt(u,v)-y)<.03,'Отклонение высоты в '+u+','+v)
    }
  })
  assert(land>0&&water>0&&deck>0&&joined>=385)
  const beyond=scene.children.find(o=>o.isGroup)
  update(1,true)
  assert(!beyond.visible)
  update(2,false)
  assert(beyond.visible)
})

test('Дальняя вода повторяет изгиб берега, а локальный канал остаётся в координатах подземелья',()=>{
  const mat=new ShaderMaterial({uniforms:{uHorizon:{value:300}}})
  const cam=new PerspectiveCamera()
  cam.position.set(0,2000,0)
  const patch=waterPatch(mat,608,1024,56,128,()=>-1)
  patch.onBeforeRender(null,null,cam)
  const {position,uv}=patch.geometry.attributes
  const [u,v]=toWorld(608,1024)
  if(u!==608||v!==1024) assert(patch.geometry.drawRange.count>6)
  assert(Math.abs(position.getX(0)-u)<.001 && Math.abs(position.getZ(0)-v)<.001)
  assert.equal(uv.getY(0),1024)
  const canal=waterPatch(mat,-3.4,-16,4,8,undefined,.4)
  canal.geometry.computeBoundingBox()
  assert(Math.abs(canal.geometry.boundingBox.min.x+3.4)<.001)
  assert.equal(canal.geometry.boundingBox.max.z,-8)
})

test('Опоры мостов совпадают с дорогами, дальние куртины стоят на своих склонах',()=>{
  const piers=new Scene()
  placePiers(piers,new Group())
  assert(piers.children.length>0)
  for(const p of piers.children)assert(roadDistance(...toAtlas(p.position.x,p.position.z))<.5)
  const scene=new Scene(), meadow=distantMeadow(scene,new Texture())
  for(let n=0;n<40;n++)meadow(1010,707,n,false,45,190,1,false)
  let seen=0
  for(const m of scene.children){
    assert.deepEqual(m.material.uniforms.walker.value.toArray(),toWorld(1010,707))
    const {origin,shape}=m.geometry.attributes
    for(let i=0;i<m.geometry.instanceCount;i++)if(origin.getW(i)>0){
      const [x,z]=toAtlas(origin.getX(i),origin.getZ(i))
      assert(Math.abs(heightAt(x,z)-origin.getY(i))<.002)
      assert(Number.isFinite(shape.getX(i)+shape.getY(i)))
      seen++
    }
  }
  assert(seen>0)
})
