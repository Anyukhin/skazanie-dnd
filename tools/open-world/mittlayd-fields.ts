import { toWorld } from './world-space'
import { Color, InstancedMesh, Mesh, Object3D, type Scene } from 'three'
import { docks } from './ferry-trip'
import { heightAt } from './terrain'
import { worldLoader } from './world-loader'

// Ось проходит между фонарями, мимо телеги и дома старосты.
// Это пешеходная тропа. Междугородние тракты задают ещё и высоту мостов,
// поэтому полоса к причалу в их сетку не входит.
export const ferryPath = [
  [docks.south.x, docks.south.z], [1046.4,674], [1044.1,680], [1043.6,683.5],
  [1045.1,688.5], [1050.2,695], [1052.1,705], [1053.76,713],
  [1053.76,724], [1053.1,731], [1052.74,738], [1052.74,746], [1054,753],
] as const

// Центр и размеры каждой нивы. Межа остаётся свободна с обеих сторон.
const plots = [
  {x:1041,z:699.6,w:12,d:10.2},
  {x:1067,z:704,w:18,d:12},
]

function pathDistance(x:number,z:number,limit=4) {
  let nearest=limit*limit
  for(let i=1;i<ferryPath.length;i++) {
    const [a,b]=ferryPath[i-1], [c,d]=ferryPath[i]
    if(z<b-limit || z>d+limit) continue
    const u=c-a, v=d-b
    const t=Math.max(0,Math.min(1,((x-a)*u+(z-b)*v)/(u*u+v*v)))
    nearest=Math.min(nearest,(x-a-u*t)**2+(z-b-v*t)**2)
  }
  return Math.sqrt(nearest)
}

function cropDistance(x:number,z:number) {
  let gap=Infinity
  for(const p of plots) gap=Math.min(gap,Math.max(Math.abs(x-p.x)-p.w/2,Math.abs(z-p.z)-p.d/2))
  return gap
}

export function farmClearing(x:number,z:number,margin:number) {
  if(x<1032-margin || x>1079+margin || z<667-margin || z>756+margin) return false
  if(cropDistance(x,z)<margin) return true
  // Дальняя трава рисуется широкими полосами с центром за пределами тропы.
  const radius=1.56+margin
  return pathDistance(x,z,Math.max(4,radius+1))<radius
}

// Два канала общей маски. Сэмплируем её на настоящей поверхности земли,
// без наложенных плоскостей на склоне и шва на границе с мощением.
export function farmAtlas() {
  const width=192, height=384
  const pixels=new Uint8Array(width*height*2)
  for(let j=0;j<height;j++) for(let i=0;i<width;i++) {
    const x=1032+(i+.5)/4, z=664+(j+.5)/4, k=(j*width+i)*2
    pixels[k]=Math.round(255*pathDistance(x,z)/4)
    pixels[k+1]=Math.round(255*Math.max(0,Math.min(1,.5-cropDistance(x,z))))
  }
  return {pixels,width,height}
}

export async function placeMittlaydFields(scene:Scene) {
  const asset=await worldLoader().loadAsync(new URL('./city-props/mittlayd-wheat.glb',import.meta.url).href)
  const clump=asset.scene.getObjectByName('WheatClump')
  if(!(clump instanceof Mesh)) throw new Error('В модели пшеницы отсутствует пучок колосьев')
  const transform=new Object3D(), tint=new Color()
  let seed=81253
  const rand=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296)
  const beds=plots.map(({x,z,w,d})=>{
    const rows=Math.round(w/.6), count=Math.round(d/.6)
    const bed=new InstancedMesh(clump.geometry,clump.material,rows*count)
    bed.name='Нива Митглайда'
    bed.receiveShadow=true
    for(let i=0;i<rows;i++) for(let j=0;j<count;j++) {
      const a=x-w/2+(i+.5)*w/rows+.08*(rand()-.5)
      const b=z-d/2+(j+.5)*d/count+.18*(rand()-.5)
      const [px,pz]=toWorld(a,b)
      transform.position.set(px,heightAt(a,b),pz)
      transform.rotation.y=rand()*Math.PI*2
      transform.scale.set(1,.87+.19*rand()+.065*Math.sin(a*1.7+b*.56),1)
      transform.updateMatrix()
      bed.setMatrixAt(i*count+j,transform.matrix)
      bed.setColorAt(i*count+j,tint.setRGB(1,.82+.18*rand(),.72+.25*rand()))
    }
    bed.computeBoundingSphere()
    scene.add(bed)
    return bed
  })
  return (x:number,z:number)=>{
    const [u,v]=toWorld(x,z)
    for(const bed of beds){
      const {center}=bed.boundingSphere!
      bed.visible=(u-center.x)**2+(v-center.z)**2<145**2
    }
  }
}
