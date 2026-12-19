import type { Plant } from './vegetation-models'
import { Frustum, Matrix4, Sphere, Vector3, type PerspectiveCamera } from 'three'

// Оцениваем размер по высоте дерева и расстоянию до камеры. При смене
// масштаба сохраняем уже загруженную крону ещё на 12% дистанции.
export function treeDetail(){
  const active=new Set<Plant>()
  const detailed=new Set<Plant>()
  const pool:{plant:Plant;cost:number;close:boolean}[]=[]
  const frustum=new Frustum(),clip=new Matrix4(),bounds=new Sphere()
  let useView=false
  return {
    begin(camera?:PerspectiveCamera){
      useView=!!camera
      if(camera)frustum.setFromProjectionMatrix(clip.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse))
    },
    add(p:Plant,eye:Vector3,quality:number){
      const offset=eye.y-p.y-p.height*.52
      const d2=(p.x-eye.x)**2+(p.z-eye.z)**2+offset**2
      const reach=(94+Math.min(p.height,15)*12+p.rank*16)*quality*(active.has(p)?1.12:1)
      if(d2>reach*reach)return false
      // За кадром оставляем запас для теней, поворота камеры и движения между обновлениями.
      if(useView && d2>45**2){
        bounds.center.set(p.x,p.y+p.height*.5,p.z)
        bounds.radius=16+p.height+Math.sqrt(d2)*.12
        if(!frustum.intersectsSphere(bounds))return false
      }
      const near=(40+Math.min(p.height,15)*2.3)*quality*(detailed.has(p)?1.16:1)
      pool.push({plant:p,cost:d2/(reach*reach),close:d2<=near*near})
      return true
    },
    flush(quality:number,full:(p:Plant)=>void,distant:(p:Plant)=>void,mid=full){
      // Среди тысяч деревьев в лесу детализируем самые крупные в кадре.
      const budget=Math.round(380*quality*quality)
      const limit=Math.round(75*quality)
      if(pool.length>limit)pool.sort((a,b)=>a.cost-b.cost)
      active.clear()
      detailed.clear()
      for(let i=0;i<pool.length;i++){
        const p=pool[i].plant
        if(i>=budget){distant(p);continue}
        active.add(p)
        if(pool[i].close&&detailed.size<limit){detailed.add(p);full(p)}
        else mid(p)
      }
      pool.length=0
    },
  }
}
