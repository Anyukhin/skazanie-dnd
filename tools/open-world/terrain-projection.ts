import { BufferAttribute, type BufferGeometry } from 'three'
import { depth } from './terrain-grid'
import { toWorld, worldScale } from './world-space'

// UV хранят адрес в атласе высот, дорог и мощения. Позиция задаётся в
// метрах сцены, в том числе за границами игровой карты. Для подземного
// канала действует собственная система координат без раздвижения.
export function projectSurface(geometry:BufferGeometry, world=true) {
  const {position}=geometry.attributes
  const uv=geometry.attributes.uv ?? new BufferAttribute(new Float32Array(position.count*2),2)
  let linear=true
  for(let i=0;i<position.count;i++){
    const x=position.getX(i), z=position.getZ(i)
    uv.setXY(i,x,z)
    if(!world) continue
    const [u,v]=toWorld(x,z)
    position.setX(i,u)
    position.setZ(i,v)
    if(u!==x*worldScale || v!==z*worldScale) linear=false
  }
  geometry.setAttribute('uv',uv)
  return linear
}

// Производные высоты по двум осям сцены. В переходных полосах оси
// атласа наклонены друг к другу, одной поправки масштаба недостаточно.
export function sceneSlope(xx:number,xz:number,zx:number,zz:number,hx:number,hz:number) {
  const det=xx*zz-zx*xz
  return [(hx*zz-hz*xz)/det,(hz*xx-hx*zx)/det] as const
}

// На крутом склоне хорда между двумя узлами в переходной полосе может
// отступить от поверхности на десятки сантиметров. Делим только изогнутые
// рёбра. Решение зависит от концов ребра, поэтому соседние секторы и
// оба смежных треугольника получают одинаковые вершины на общей границе.
export function refineSlopes(geo:BufferGeometry) {
  if(worldScale===1)return
  const p=geo.attributes.position, uv=geo.attributes.uv
  let distorted=false
  for(let i=0;i<p.count;i++){
    if(p.getX(i)!==uv.getX(i)*worldScale || p.getZ(i)!==uv.getY(i)*worldScale){distorted=true;break}
  }
  if(!distorted)return
  const position=Array.from(p.array), atlas=Array.from(uv.array)
  const normal=Array.from(geo.attributes.normal.array), color=Array.from(geo.attributes.color.array)
  let faces=Array.from(geo.index!.array)
  for(let pass=0;pass<3;pass++){
    const cache=new Map<number,number>()
    const count=atlas.length/2, next:number[]=[]
    function split(a:number,b:number) {
      // Вне полосы перехода проекция линейна. Большинство рёбер
      // отбрасываем, не выделяя записи в кэше и не обходя зоны.
      const ax=atlas[2*a],az=atlas[2*a+1],bx=atlas[2*b],bz=atlas[2*b+1]
      const au=position[3*a],av=position[3*a+2],bu=position[3*b],bv=position[3*b+2]
      if(au-ax===bu-bx && av-az===bv-bz ||
        au===ax*worldScale && av===az*worldScale && bu===bx*worldScale && bv===bz*worldScale)return -1
      if(pass===2 && position[3*a+1]<40 && position[3*b+1]<40)return -1
      const key=Math.min(a,b)*count+Math.max(a,b)
      const existing=cache.get(key)
      if(existing!==undefined)return existing
      const x=(ax+bx)/2,z=(az+bz)/2
      const [u,v]=toWorld(x,z)
      const dx=u-(au+bu)/2,dz=v-(av+bv)/2
      // На отсечке у южной рамки нет игровой зоны, оставляем исходный
      // стык со следующим рядом декоративного горизонта.
      const tolerance=position[3*a+1]>40 || position[3*b+1]>40 ? .004 : .012
      if(dx*dx+dz*dz<tolerance*tolerance || z===depth)return -1
      const i=atlas.length/2
      cache.set(key,i)
      atlas.push(x,z)
      position.push(u,(position[3*a+1]+position[3*b+1])/2,v)
      for(let k=0;k<3;k++){
        normal.push((normal[3*a+k]+normal[3*b+k])/2)
        color.push((color[3*a+k]+color[3*b+k])/2)
      }
      return i
    }
    function cut(a:number,b:number,c:number,ab:number,bc:number) {
      next.push(a,ab,c)
      if(bc<0) next.push(ab,b,c)
      else next.push(ab,b,bc,ab,bc,c)
    }
    for(let i=0;i<faces.length;i+=3){
      const a=faces[i],b=faces[i+1],c=faces[i+2]
      const ab=split(a,b),bc=split(b,c),ca=split(c,a)
      if(ab<0 && bc<0 && ca<0) next.push(a,b,c)
      else if(ab>=0 && ca<0) cut(a,b,c,ab,bc)
      else if(bc>=0 && ab<0) cut(b,c,a,bc,ca)
      else if(ca>=0 && bc<0) cut(c,a,b,ca,ab)
      else next.push(a,ab,ca,ab,b,bc,ca,bc,c,ab,bc,ca)
    }
    if(next.length===faces.length)break
    faces=next
  }
  if(position.length===p.array.length)return
  geo.setAttribute('position',new BufferAttribute(new Float32Array(position),3))
  geo.setAttribute('uv',new BufferAttribute(new Float32Array(atlas),2))
  geo.setAttribute('normal',new BufferAttribute(new Float32Array(normal),3))
  geo.setAttribute('color',new BufferAttribute(new Float32Array(color),3))
  geo.setIndex(faces)
}
