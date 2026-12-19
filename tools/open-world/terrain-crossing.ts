import { projectSurface } from './terrain-projection'
import { toWorld } from './world-space'
import * as THREE from 'three'
import { tracks, width, roads, channels } from './terrain-grid'

// Настил повторяет изолинию дороги, включая слияния маршрутов. Закрываем
// вертикальный срез на обоих краях, оставляя под пролётом открытое русло.
export function crossingSurface(x0:number,z0:number,w:number,level:number,radius:number,
  groundAt:(x:number,z:number)=>number) {
  type Corner = { x:number, z:number, d:number }
  const vertices:number[] = []
  function corner(x:number,z:number):Corner {
    return {x,z,d:tracks[z*(width+1)+x]-radius}
  }
  function slice(a:Corner,b:Corner,c:Corner) {
    const face:Corner[] = []
    const rim:Corner[] = []
    let previous=c
    for (const point of [a,b,c]) {
      if ((point.d<0)!==(previous.d<0)) {
        const t=previous.d/(previous.d-point.d)
        const cut={x:previous.x+t*(point.x-previous.x), z:previous.z+t*(point.z-previous.z), d:0}
        face.push(cut)
        rim.push(cut)
      }
      if (point.d<0) face.push(point)
      previous=point
    }
    for (let i=2;i<face.length;i++) {
      const o=face[0], u=face[i-1], v=face[i]
      vertices.push(o.x,level,o.z, u.x,level,u.z, v.x,level,v.z)
    }
    if (rim.length===2) {
      const [u,v]=rim, base=level-.62
      vertices.push(u.x,level,u.z, u.x,base,u.z, v.x,level,v.z,
        v.x,level,v.z, u.x,base,u.z, v.x,base,v.z)
    }
  }
  for (let z=z0;z<z0+128;z++) for (let x=x0;x<x0+w;x++) {
    if (tracks[z*(width+1)+x]>radius+1.5 || groundAt(x,z)>level+1.5) continue
    const a=corner(x,z), b=corner(x,z+1), c=corner(x+1,z+1), d=corner(x+1,z)
    slice(a,b,d)
    slice(b,c,d)
  }
  const geometry=new THREE.BufferGeometry()
  geometry.setAttribute('position',new THREE.Float32BufferAttribute(vertices,3))
  projectSurface(geometry)
  geometry.computeVertexNormals()
  return geometry
}


// Опоры из общего комплекта Blender. На общих участках двух дорог
// второй комплект не требуется. Шаг выборки оси дороги около трёх метров.
export function placePiers(scene:THREE.Object3D, template:THREE.Object3D) {
  const anchors:THREE.Vector3[]=[]
  for (const {points} of roads) {
    for (let i=1;i<points.length-1;i++) {
      const [x,z]=points[i]
      if (channels[Math.round(z)*(width+1)+Math.round(x)]>1) continue
      const center=new THREE.Vector3(x,0,z)
      if (anchors.some(p=>p.distanceToSquared(center)<8*8)) continue
      anchors.push(center)
      const [a,b]=points[i-1], [c,d]=points[i+1]
      const pier=template.clone()
      const [px,pz]=toWorld(x,z), [ax,az]=toWorld(a,b), [cx,cz]=toWorld(c,d)
      pier.position.set(px,0,pz)
      // Заглубляем поперечину, чтобы она не мерцала в одной плоскости с настилом.
      pier.position.y-=.12
      pier.castShadow=pier.receiveShadow=true
      pier.rotateY(Math.atan2(cx-ax,cz-az))
      scene.add(pier)
    }
  }
}
