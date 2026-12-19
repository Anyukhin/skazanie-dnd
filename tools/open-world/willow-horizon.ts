import { projectSurface } from './terrain-projection'
import { BufferAttribute, Mesh, PlaneGeometry, type Material, type Group, type ShaderMaterial } from 'three'
import { waterPatch } from './water'
import { depth } from './terrain-grid'

// Продолжение только видимой сетки за южной границей. Первая строка
// повторяет каждый узел берега, дальнейшие разрежаются за дымкой.
// Атлас, высота шага, навигация и положение русла на карте остаются прежними.
export function willowHorizon(group:Group,land:Material,water:ShaderMaterial,
  height:(x:number,z:number)=>number, noise:(x:number,z:number,scale:number)=>number, edgeData:Float32Array) {
  function bank(x:number,z:number) {
    const d=z-depth, edge=height(x,depth)
    const high=Math.min(1,Math.max(0,edge/7))
    return edge+high*(1-Math.exp(-d/28))*(8+9*noise(x,z,38)+3*noise(x,z,14))
  }
  for (let left=256;left<1024;left+=128) {
    const geo=new PlaneGeometry(128,64,64,32)
    const p=geo.attributes.position
    const colors=new BufferAttribute(new Float32Array(p.count*3),3)
    for (let i=0;i<p.count;i++) {
      const row=32-p.getY(i)
      const x=left+64+p.getX(i), z=depth+row+.38*row*row
      const y=bank(x,z)
      p.setXYZ(i,x,y,z)
      const shade=.76+.23*noise(x,z,15)+.09*noise(x,z,4)
      const hill=Math.min(1,Math.max(0,(y-1.6)/5))
      const k=x*3
      const t=1-Math.exp((depth-z)/22)
      colors.setXYZ(i,edgeData[k]*(1-t)+(.46-.31*hill)*shade*t,
        edgeData[k+1]*(1-t)+(.35-.18*hill)*shade*t,edgeData[k+2]*(1-t)+(.18-.12*hill)*shade*t)
    }
    geo.setAttribute('color',colors)
    projectSurface(geo)
    geo.computeVertexNormals()
    for(let i=0;i<65;i++) {
      const k=geo.attributes.uv.getX(i)*3+3
      geo.attributes.normal.setXYZ(i,edgeData[k],edgeData[k+1],edgeData[k+2])
    }
    group.add(new Mesh(geo,land))
  }
  group.add(waterPatch(water,608,depth,56,448,bank))
}
