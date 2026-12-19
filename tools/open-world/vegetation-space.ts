import { sceneSlope } from './terrain-projection'
import { toWorld, worldAreaScale } from './world-space'
import type { Plant } from './vegetation-models'

// В атласе остаются прежние стволы и препятствия. В рендер передаём
// отдельные экземпляры, общие для всех уровней детализации и силуэта.
export function worldPlant(p:Plant):Plant {
  const [x,z]=toWorld(p.x,p.z)
  const width=p.species==='crag'||p.species==='stone' ? p.width
    : p.width*Math.min(1.5,Math.sqrt(worldAreaScale(p.x,p.z)))
  return {...p,x,z,width}
}

export function forestCell(source:Plant[]) {
  const plants=source.map(worldPlant)
  let left=Infinity,top=Infinity,right=-Infinity,bottom=-Infinity
  for(const p of plants) {
    left=Math.min(left,p.x);right=Math.max(right,p.x)
    top=Math.min(top,p.z);bottom=Math.max(bottom,p.z)
  }
  return {plants,left,top,right,bottom}
}

export function patchBounds(left:number,top:number,size:number) {
  // На опушке проекция стороны изгибается. Учитываем её вдоль сетки рельефа.
  let x0=Infinity,z0=Infinity,x1=-Infinity,z1=-Infinity
  function include(x:number,z:number) {
    const [u,v]=toWorld(x,z)
    x0=Math.min(x0,u);x1=Math.max(x1,u)
    z0=Math.min(z0,v);z1=Math.max(z1,v)
  }
  for(let i=0;i<size;i+=2) {
    include(left+i,top);include(left+size,top+i)
    include(left+size-i,top+size);include(left,top+size-i)
  }
  return {left:x0,top:z0,right:x1,bottom:z1}
}

export function distanceSquared(box:ReturnType<typeof patchBounds>,x:number,z:number) {
  const dx=Math.max(0,box.left-x,x-box.right), dz=Math.max(0,box.top-z,z-box.bottom)
  return dx*dx+dz*dz
}

// Старые корни остаются на месте. Добавляем только недостающие куртины,
// отдельно в каждом квадрате 2×2, поскольку опушка растягивается неравномерно.
export function extraGrass(left:number,top:number,n:number,random:()=>number) {
  const points:number[]=[]
  let carry=random()
  for(let j=0;j<16;j+=2) for(let i=0;i<16;i+=2) {
    const x=left+i,z=top+j
    carry+=(worldAreaScale(x+1,z+1)-1)*n*n/64
    while(carry>=1) {
      points.push(x+2*random(),z+2*random())
      carry--
    }
  }
  return points
}

// Стебли наклоняются по градиенту в метрах сцены, включая сдвиг осей
// в переходной полосе. Входные векторы описывают два ребра рельефа.
export function slopeAt(a:[number,number],b:[number,number],c:[number,number],dx:number,dz:number) {
  const ux=b[0]-a[0],uz=b[1]-a[1],vx=c[0]-a[0],vz=c[1]-a[1]
  return sceneSlope(ux,uz,vx,vz,dx,dz)
}
