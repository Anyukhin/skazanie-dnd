import * as T from 'three'
import { toAtlas, toWorld } from './world-space'
import { heightAt } from './terrain'
import { floorHeight } from './inn-floor'
import type { WorldSpellPoint } from '../../src/types'

type Street = {
  observers(x:number,z:number): (WorldSpellPoint & {yaw:number; patrol:boolean})[]
  clearLine(from:WorldSpellPoint,to:WorldSpellPoint,retreat:boolean):boolean
}

// Только уже видимые жители. В рельеф укладываются короткие полосы,
// каждый луч обрывается у первой непрозрачной преграды.
export function createStreetSight(scene:T.Scene) {
  const mesh = new T.Mesh(new T.BufferGeometry(),new T.MeshBasicMaterial({
    transparent:true, opacity:.32, vertexColors:true, depthWrite:false, side:T.DoubleSide, toneMapped:false,
  }))
  mesh.name='Обзор жителей'
  mesh.visible=false
  scene.add(mesh)
  let next=0
  return (now:number,enabled:boolean,street:Street,x:number,z:number,night:boolean) => {
    if(!enabled){ mesh.visible=false; next=0; return }
    if(now<next)return
    next=now+150
    const vertices:number[]=[], colors:number[]=[]
    const red=new T.Color(0xe64924), amber=new T.Color(0xe69247)
    const range=night?6.096:12.192
    for(const eye of street.observers(x,z)) {
      const [cx,cz]=toWorld(eye.x,eye.z)
      const reach=eye.patrol?range:Math.min(range,2.8)
      const rays=24, bands=Math.ceil(reach/.75)
      let previous:number[][]=[]
      for(let i=0;i<=rays;i++){
        const yaw=eye.yaw+(i/rays-.5)*Math.PI/2
        const dx=Math.sin(yaw), dz=Math.cos(yaw)
        function clear(distance:number){
          const [u,v]=toAtlas(cx+dx*distance,cz+dz*distance)
          return street.clearLine(eye,{x:u,z:v,floor:eye.floor},false)
        }
        let length=reach
        if(!clear(length)){
          let lo=0, hi=reach
          for(let k=0;k<6;k++){
            const mid=(lo+hi)/2
            if(clear(mid))lo=mid
            else hi=mid
          }
          length=lo
        }
        const ray:number[][]=[]
        for(let j=0;j<=bands;j++){
          const d=Math.min(length,j*reach/bands)
          const u=cx+dx*d,v=cz+dz*d
          const [a,b]=toAtlas(u,v)
          ray.push([u,heightAt(a,b)+floorHeight(a,b,eye.floor)+.105,v])
          if(!i||!j)continue
          const color=j*reach/bands<=1.55?red:amber
          for(const p of [previous[j-1],ray[j-1],ray[j],previous[j-1],ray[j],previous[j]]) {
            vertices.push(...p)
            colors.push(color.r,color.g,color.b)
          }
        }
        previous=ray
      }
    }
    mesh.geometry.dispose()
    mesh.geometry=new T.BufferGeometry()
    mesh.geometry.setAttribute('position',new T.Float32BufferAttribute(vertices,3))
    mesh.geometry.setAttribute('color',new T.Float32BufferAttribute(colors,3))
    mesh.visible=vertices.length>0
  }
}
