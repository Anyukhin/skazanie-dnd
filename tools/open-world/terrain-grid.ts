import { CatmullRomCurve3, Vector3 } from 'three'
import { places, links } from './world'
import { bends, rivers, type Point } from './terrain-paths'

export const width = 1600
export const depth = 1024

function smooth(points: Point[]): Point[] {
  const curve = new CatmullRomCurve3(points.map(([x,z]) => new Vector3(x,0,z)))
  return curve.getSpacedPoints(Math.ceil(curve.getLength()/3)).map(p => [p.x,p.z])
}

export const roads = links.map(({from,to}) => {
  const start = places.find(p => p.id === from)!
  const end = places.find(p => p.id === to)!
  const via = bends[from.slice(8) + '/' + to.slice(8)]
  if (!via) throw Error(`Не размечен маршрут ${from} → ${to}`)
  return {from,to,points:smooth([[start.x,start.z],...via,[end.x,end.z]])}
})

// До ближайшего отрезка в коридоре пути. За его пределами достаточно
// приближения по восьми соседям для рассеивания растительности.
const stride = width + 1
function distances(paths: {points: Point[], width: number}[]) {
  const result = new Float32Array(stride * (depth+1)).fill(64)
  for (const {points, width: radius} of paths) {
    for (let i=1; i<points.length; i++) {
      const [x,z] = points[i-1]
      const dx = points[i][0]-x, dz = points[i][1]-z
      const length2 = dx*dx+dz*dz
      const r = radius+10
      const maxX = Math.min(width,x+r), maxZ = Math.min(depth,z+r)
      for (let v=Math.max(0,Math.floor(z-r)); v<=maxZ; v++) {
        for (let u=Math.max(0,Math.floor(x-r)); u<=maxX; u++) {
          const t = Math.max(0,Math.min(1,((u-x)*dx+(v-z)*dz)/length2))
          const d = Math.sqrt((u-x-t*dx)**2 + (v-z-t*dz)**2)-radius
          const index = v*stride+u
          if (d<result[index]) result[index]=d
        }
      }
    }
  }
  for (const dir of [1,-1]) {
    const row = dir*stride
    for (let z=0;z<=depth;z++) {
      let k = dir === 1 ? z*stride : result.length-1-z*stride
      for (let x=0;x<=width;x++,k+=dir) {
        if (result[k] < 5) continue
        if (x) result[k]=Math.min(result[k],result[k-dir]+1)
        if (z) {
          result[k]=Math.min(result[k],result[k-row]+1)
          if (x) result[k]=Math.min(result[k],result[k-row-dir]+Math.SQRT2)
          if (x<width) result[k]=Math.min(result[k],result[k-row+dir]+Math.SQRT2)
        }
      }
    }
  }
  return result
}

export const tracks = distances(roads.map(r => ({points:r.points,width:0})))
export const channels = distances(rivers.map(r => ({points:smooth(r.points),width:r.width})))

export function roadDistance(x:number,z:number) {
  x = Math.min(width,Math.max(0,x))
  z = Math.min(depth,Math.max(0,z))
  const u = Math.min(width-1,Math.floor(x)), v = Math.min(depth-1,Math.floor(z))
  const k = v*stride+u, a=x-u, b=z-v
  return (1-b)*((1-a)*tracks[k]+a*tracks[k+1])+b*((1-a)*tracks[k+stride]+a*tracks[k+stride+1])
}
