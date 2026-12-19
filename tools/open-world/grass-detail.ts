import { Frustum, Matrix4, Sphere, type PerspectiveCamera } from 'three'

// Один шаг пересчёта кэша не превышает трёх метров. Обе модели должны
// находиться в буферах ещё до начала плавного перехода в вершинном шейдере.
export const grassStep=3
export const bladeBlend=8

export function grassRanges(bladeRange:number, grassRange:number, quality:number) {
  const full=Math.min(bladeRange,grassRange)
  const end=Math.min(full+bladeBlend,grassRange)
  const base=(45+17*Math.sqrt(grassRange/720))*quality
  const radius=Math.min(grassRange,Math.max(Math.min(88,base),end+10))
  return {full,end,radius}
}

export const blades=1, card=2

export function grassDetail() {
  const clip=new Matrix4(), frustum=new Frustum(), bounds=new Sphere()
  let camera:PerspectiveCamera|undefined
  let start2=0,end2=0,hasCards=false
  return {
    begin(view:PerspectiveCamera|undefined,full:number,end:number) {
      camera=view
      start2=(full-grassStep)**2
      end2=(end+grassStep)**2
      hasCards=end>full
      if(view) frustum.setFromProjectionMatrix(clip.multiplyMatrices(view.projectionMatrix,view.matrixWorldInverse))
    },
    select(x:number,y:number,z:number,d2:number) {
      if(camera) {
        bounds.center.set(x,y+.6,z)
        // Пять метров на сдвиг камеры, два на высоту и наклон стеблей.
        // Дополнительный запас покрывает поворот до следующего пересчёта.
        bounds.radius=7.5+.12*bounds.center.distanceTo(camera.position)
        if(!frustum.intersectsSphere(bounds))return 0
      }
      return (d2<=end2 ? blades : 0) | (hasCards && d2>=start2 ? card : 0)
    },
  }
}
