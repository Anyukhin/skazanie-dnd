import * as T from 'three'
import {noise} from '../../src/spell-particles'
export {castingPose,charge,palm} from '../../src/spell-hand'
import {meters} from '../../src/world-combat-measures'
import {toAtlas,toWorld} from './world-space'
import {heightAt,waterAt} from './terrain'
import {blocked,innRoom,isStair} from './inn-floor'

export type Scorch={id:string,x:number,z:number,floor:number,radiusFeet:number}

// Сетка повторяет рельеф. Вырезаем треугольники над водой, проёмом лестницы и за краем перекрытия.
export function scorchSurface(mark:Scorch,inside:(x:number,z:number)=>boolean){
  const {x,z,floor,radiusFeet}=mark
  if(![x,z,radiusFeet].every(Number.isFinite)||radiusFeet<=0||radiusFeet>60||
    (floor!==0&&floor!==1)||waterAt(x,z)||(floor===1&&blocked(x,z,1,0)))return
  const [u,v]=toWorld(x,z),size=meters(radiusFeet)*2.22
  const grid=new T.PlaneGeometry(size,size,48,48).rotateX(-Math.PI/2)
  grid.rotateY(noise(u+v)*Math.PI*2)
  const points=grid.attributes.position,index=grid.index!,indices:number[]=[]
  const valid=new Uint8Array(points.count)
  for(let i=0;i<points.count;i++){
    const [a,b]=toAtlas(u+points.getX(i),v+points.getZ(i))
    if(Math.hypot(points.getX(i),points.getZ(i))>meters(radiusFeet)||waterAt(a,b)||isStair(a,b)||(floor&&blocked(a,b,1,0)))continue
    valid[i]=1
    points.setY(i,(floor?innRoom.y:heightAt(a,b)+(inside(a,b)?.065:0))+.015)
  }
  for(let i=0;i<index.count;i+=3){
    const a=index.getX(i),b=index.getX(i+1),c=index.getX(i+2)
    if(valid[a]&&valid[b]&&valid[c])indices.push(a,b,c)
  }
  if(!indices.length){grid.dispose();return}
  grid.setIndex(indices)
  return grid
}

export function createScorches(scene:T.Scene,inside:(x:number,z:number)=>boolean){
  const loader=new T.TextureLoader()
  function layer(name:string,hot:boolean){
    const map=loader.load('/assets/effects/fireball-'+name+'.png')
    map.colorSpace=T.SRGBColorSpace
    map.anisotropy=4
    return new T.MeshBasicMaterial({map,color:hot?new T.Color(3.2,6,2):new T.Color(.72,.67,.64),transparent:true,depthWrite:false,polygonOffset:true,
      polygonOffsetFactor:-1,polygonOffsetUnits:-1,blending:hot?T.AdditiveBlending:T.NormalBlending})
  }
  let soot:T.MeshBasicMaterial|undefined,embers:T.MeshBasicMaterial|undefined
  const marks=new Map<string,{mesh:T.Mesh,heat?:T.Mesh<T.BufferGeometry,T.MeshBasicMaterial>,age:number,floor:number}>()
  function remove(id:string){
    const old=marks.get(id)
    if(!old)return
    old.mesh.removeFromParent()
    old.mesh.geometry.dispose()
    old.heat?.material.dispose()
    marks.delete(id)
  }
  function add(mark:Scorch,hot=true){
    if(marks.has(mark.id))return
    const geometry=scorchSurface(mark,inside)
    if(!geometry)return
    const mesh=new T.Mesh(geometry,soot??=layer('soot',false))
    const [u,v]=toWorld(mark.x,mark.z)
    mesh.position.set(u,0,v)
    mesh.name='field-scorch/'+mark.id
    mesh.renderOrder=1
    const heat=hot?new T.Mesh(geometry,(embers??=layer('embers',true)).clone()):undefined
    if(heat){heat.renderOrder=2;mesh.add(heat)}
    scene.add(mesh)
    marks.set(mark.id,{mesh,heat,age:0,floor:mark.floor})
    if(marks.size>50)remove(marks.keys().next().value!)
  }
  function restore(list:readonly Scorch[]){
    const ids=new Set(list.map(m=>m.id))
    for(const id of marks.keys())if(!ids.has(id))remove(id)
    for(const mark of list.slice(-50))add(mark,false)
  }
  function update(dt:number,floor:number){
    let visible=0
    for(const m of marks.values()){
      m.mesh.visible=m.floor===floor
      if(m.mesh.visible)visible++
      if(!m.heat)continue
      m.age+=dt
      m.heat.material.opacity=(1-T.MathUtils.smoothstep(m.age,1.3,12))*(.91+.08*Math.sin(m.age*5.7))
      if(m.age>=12){m.heat.removeFromParent();m.heat.material.dispose();m.heat=undefined}
    }
    return visible
  }
  return {add,restore,update}
}
