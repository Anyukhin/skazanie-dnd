import { toWorld } from './world-space'
import { refineSlopes, sceneSlope } from './terrain-projection'
import { valleyBank } from './terrain-valley'
import { willowHorizon } from './willow-horizon'
import { fordTerrace } from './willow-ground'
import * as THREE from 'three'
import { harborAt, harborBank, deckHeight, harborDistance } from './harbor'
import { waterPatch, outerSea } from './water'
import { crossingSurface } from './terrain-crossing'
import type { Building } from './buildings'
import { places } from './world'
import { width, depth, roadDistance as trackDistance, tracks, channels } from './terrain-grid'
import { terrainMaterials } from './terrain-materials'
export { roads } from './terrain-grid'
export function roadDistance(x:number,z:number) {
  const d=trackDistance(x,z)
  return x>1160 && x<1285 && z>130 && z<248 ? Math.min(d,harborDistance(x,z)) : d
}

const step = 2
const stride = width/step+1
const ground = new Float32Array(stride*(depth/step+1))
const bridgeLevel = 1.6
const bridgeRadius = 2.8

function fade(t:number) {
  t = Math.min(1,Math.max(0,t))
  return t*t*(3-2*t)
}
function hash(x:number,z:number) {
  let n = Math.imul(x,73856093)^Math.imul(z,19349663)
  n = Math.imul(n^(n>>>16),0x45d9f3b)
  return (n^(n>>>16))/2147483648
}
function noise(x:number,z:number,scale:number) {
  x/=scale
  z/=scale
  const i=Math.floor(x), j=Math.floor(z), a=fade(x-i), b=fade(z-j)
  return (1-b)*((1-a)*hash(i,j)+a*hash(i+1,j))+b*((1-a)*hash(i,j+1)+a*hash(i+1,j+1))
}
function oval(x:number,z:number,rx:number,rz:number) {
  return Math.sqrt((x/rx)**2+(z/rz)**2)
}

// Полосы берега в метрах. Отрицательная глубина оставляет русло под мостом.
function shore(x:number,z:number,channel:number) {
  const edge = 8*noise(x,z,24)+3*noise(x,z,9)
  const sea = (z-0.626*(x-880)+22*Math.sin(x/70)+2*edge)*0.82
  const lake = Math.min(
    (oval(x-1113,z-424,133,67)-1)*84,
    (oval(x-1211,z-444,114,64)-1)*78,
  )+edge
  const islands = Math.min(
    oval(x-1180,z-406,21,15),oval(x-1269,z-451,19,12),
    oval(x-1195,z-109,17,11),oval(x-1227,z-109,8,7),oval(x-1465,z-339,12,10),
  )
  const spring = Math.min(
    (oval(x-206,z-454,29,18)-1)*22,
    (oval(x-701,z-166,25,14)-1)*16,
    (oval(x-733,z-375,26,19)-1)*23,
  )
  return Math.min(channel+edge*.2, spring+edge*0.4, Math.max(Math.min(sea,lake),22-22*islands+edge*0.5))
}

function foothills(x:number,z:number) {
  return fade((1.1-oval(x-271,z-99,479,341))*1.6)
}

// Главные вершины хребта, подошвы и направление длинного ребра.
// Вместо усиления мелкого шума соединяем склоны соседних массивов.
const summits = [
  [58,224,121,168,96,-.54], [147,119,150,194,115,.32],
  [187,221,114,169,96,-.38], [294,78,185,201,138,-.23],
  [400,136,157,175,112,.49], [493,65,161,188,119,.62],
  [609,36,142,163,108,.75], [341,296,105,159,85,-.54],
].map(([x,z,h,w,d,angle])=>({x,z,h,w,d,c:Math.cos(angle),s:Math.sin(angle)}))

function massif(x:number,z:number,wave:number) {
  const fold=noise(x,z,43), spur=noise(x+32,z+11,21)
  const u=x+wave*22+fold*9, v=z+noise(x+75,z,71)*18+spur*3
  let height=0
  for (const p of summits) {
    const dx=u-p.x, dz=v-p.z
    const a=Math.abs(dx*p.c+dz*p.s)/p.w
    const b=Math.abs(dx*p.s-dz*p.c)/p.d
    const slope=Math.max(a+.38*b,b+.51*a)
    height=Math.max(height,p.h*(1-slope))
  }
  const ribs=1-Math.abs(noise(x+v*.48,z*.49,30))
  return 9+height+14*fold+4*spur+18*ribs*ribs
}

function altitude(x:number,z:number,road:number,bank:number) {
  if (bank<=0) return Math.max(-8,bank*0.36)
  const west = foothills(x,z)
  const crest = Math.min(1,west + 0.42*fade((z-490)/260)*fade((x-1290)/245)
    + 0.34*fade((z-703)/180)*fade((600-x)/330))
  const wave = noise(x,z,85)
  const peaks = crest*fade((road-6)/58)*(west>0 ? massif(x,z,wave) : 64+33*wave+14*noise(x,z,34))
  const hills = 8+30*west+5*wave+1.6*noise(x,z,37)+fade(road/17)*noise(x,z,13)
  return Math.min(bank*0.32,2.6)+fade((bank-7)/40)*(hills+peaks)
}

const sites = places.map(p => ({...p,y: p.id==='astohan-mirror-lake' ? 2.8 :
  Math.max(3,altitude(p.x,p.z,0,shore(p.x,p.z,channels[p.z*(width+1)+p.x])))}))
const townHeight=sites.find(p=>p.id==='astohan-stormberg')!.y

// Скальная площадка, две террасы у въезда и выровненные участки слободы.
// Средняя часть подъёма проходит между домами без ступени поперёк пути.
function citadelHill(x:number,z:number,original:number) {
  if (x<960 || x>1058 || z<66 || z>210) return original
  const side=Math.abs(x-1004)
  const slope=Math.min(1,Math.max(0,(174-z)/32))
  const terrace=8*fade((154-z)/12)+4*fade((168-z)/4)
  const bench=fade((side-4)/4)
  const rise=12*slope+(terrace-12*slope)*bench
  const width=32+12*fade((z-148)/18)
  const edge=Math.max(side-width,84-z,z-198)
  const blend=(1-fade(edge/(17-7*fade((z-146)/14))))*fade((original-1.6)/1.4)*fade((x-968)/4)
  return original+(townHeight+rise-original)*blend
}
for (let z=0;z<=depth;z+=step) {
  for (let x=0;x<=width;x+=step) {
    const k=z*(width+1)+x
    const bank=shore(x,z,channels[k])
    let h=altitude(x,z,tracks[k],bank)
    let total=0, sum=0
    for (const p of sites) {
      const r=p.radius+3
      if (Math.abs(x-p.x)>r+31 || Math.abs(z-p.z)>r+31) continue
      const d=Math.sqrt((x-p.x)**2+(z-p.z)**2)-r
      if (d>=31) continue
      const blend=fade(d/(12+19*fade((bank-1)/14)))
      if (blend===0) { h=p.y; total=0; break }
      const weight=(1-blend)/blend
      sum+=weight*p.y
      total+=weight
    }
    ground[(z*stride+x)/step]=citadelHill(x,z,harborBank(x,z,total ? (h+sum)/(1+total) : h,townHeight))
  }
}

// Русло до расширения затона задаёт последовательность случайных посадок.
// На новом берегу высоты и проходимость берём из итоговой сетки.
const seedGround=ground.slice()
for(let z=950;z<=depth;z+=step)for(let x=574;x<=630;x+=step){
  const k=(z*stride+x)/step
  ground[k]=fordTerrace(x,z,ground[k])
}
const c=Math.cos(.41),s=Math.sin(.41)
for(let z=510;z<=716;z+=step)for(let x=866;x<=1150;x+=step){
  const along=(x-1037)*c-(z-656)*s
  const north=-(x-1037)*s-(z-656)*c
  if(north<=0||north>=94||along<=-140||along>=120)continue
  const road=tracks[z*(width+1)+x]
  const bank=north-valleyBank(along)
  // У дороги и на концах долины оставляем исходный склон. Вода может
  // соединиться с притоком, но никогда не засыпает существующее русло.
  const blend=fade(north/10)*fade((along+140)/25)*fade((120-along)/25)
    *fade((94-north)/23)*fade((road-11)/21)
  const k=(z*stride+x)/step
  const bed=altitude(x,z,road,bank)
  ground[k]+=Math.min(0,bed-ground[k])*blend
}

// Та же диагональ, что у PlaneGeometry. Ноги и основания не зависают над склоном.
function groundAt(x:number,z:number,grid=ground) {
  x=Math.max(0,Math.min(width,x))/step
  z=Math.max(0,Math.min(depth,z))/step
  const i=Math.min(width/step-1,Math.floor(x)),j=Math.min(depth/step-1,Math.floor(z))
  const k=j*stride+i, a=x-i,b=z-j
  return a+b<=1 ? (1-a-b)*grid[k]+a*grid[k+1]+b*grid[k+stride]
    : (a+b-1)*grid[k+stride+1]+(1-a)*grid[k+stride]+(1-b)*grid[k+1]
}
export function plantingHeight(x:number,z:number) {
  return groundAt(x,z,seedGround)
}
export function bridgeAt(x:number,z:number) {
  return harborAt(x,z) || (groundAt(x,z)<bridgeLevel && trackDistance(x,z)<=bridgeRadius)
}
export function heightAt(x:number,z:number) {
  if (harborAt(x,z)) return deckHeight(x,townHeight,z)
  const y=groundAt(x,z)
  return y<bridgeLevel && trackDistance(x,z)<=bridgeRadius ? bridgeLevel : y
}
export function waterAt(x:number,z:number) {
  return !harborAt(x,z) && groundAt(x,z)<=0 && trackDistance(x,z)>bridgeRadius
}

const meadow = new THREE.Color(0x778451), sun = new THREE.Color(0xc0a363)
const forest = new THREE.Color(0x455936), sand = new THREE.Color(0xb7a47a)
const rock = new THREE.Color(0x716c6c), snow = new THREE.Color(0xe4e7df)
const ash = new THREE.Color(0x514849), field = new THREE.Color(0xc5a455)
function paint(color:THREE.Color,x:number,z:number,k:number,steep:number) {
  const y=ground[k], road=tracks[z*(width+1)+x]
  const blot=noise(x,z,26), grain=noise(x,z,7), patch=noise(x,z,64)+0.4*blot
  color.copy(meadow).lerp(sun,fade(0.41+patch+grain*.19))
  color.lerp(forest,fade((1.13-oval(x-702,z-517,317,218))*4+blot*0.4))
  if (x>375 && x<1370 && z>649 && z<890 && road>5 && road<52) {
    const a=x*0.88+z*0.47, b=z*0.88-x*0.47
    const furrow=Math.sin(a*2.7)*0.07
    const crop=hash(Math.floor(a/38),Math.floor(b/28))
    const margin=Math.min(a%38,38-a%38,b%28,28-b%28)
    color.lerp(field,fade(margin/2)*fade(crop+0.65+furrow)*fade((52-road)/8))
  }
  color.lerp(ash,fade((z-622-0.53*x-35*Math.sin(x*0.014)+blot*18)/28)*fade((640-x)/40))
  if(x>566 && x<648 && z>948) {
    // Полоса невытоптанного луга между пепелищем и жилыми дворами.
    const border=Math.hypot((x-609)/40,(z-991)/42)
    color.lerp(meadow,.74*fade((1-border+.09*grain)/.38))
  }
  color.lerp(rock,fade((steep-0.28)*2+(y-28)*0.024+blot*0.3))
  if (y>42) {
    const strata=noise(x+z*.48,z*.51,13)*.17+noise(x+y*1.1,z,24)*.16
    color.multiplyScalar(1+fade((y-42)/24)*strata)
  }
  color.lerp(snow,fade((y-120+blot*24+grain*7)/42-steep*0.53))
  color.lerp(sand,fade((2.3-y+grain*0.6)/1.8))
  return color.multiplyScalar(0.95+grain*0.15+blot*0.15+hash(x,z)*0.053)
}

export function buildTerrain(scene:THREE.Scene,buildings:Building[] = []) {
  const {land,water,deck,update}=terrainMaterials(ground,stride,buildings)
  const c=new THREE.Color()
  const bankEdge=new Float32Array(stride*6)
  const east=new Float32Array(ground.length), south=new Float32Array(ground.length)
  for(let z=0;z<=depth;z+=step) for(let x=0;x<=width;x+=step) {
    const k=(z*stride+x)/step
    const [u,v]=toWorld(x,z)
    east[k]=u
    south[k]=v
  }
  // Небольшие сектора позволяют отсекать всё за камерой. Нормали берём
  // из общей сетки, чтобы свет на границах секторов не прерывался.
  for (let z0=0;z0<depth;z0+=128) for (let x0=0;x0<width;x0+=128) {
    const w=Math.min(128,width-x0)
    const geo=new THREE.PlaneGeometry(w,128,w/step,128/step)
    const {position,normal,uv}=geo.attributes
    const colors=new THREE.BufferAttribute(new Float32Array(position.count*3),3)
    let wet=false, crossing=false
    for (let n=0;n<position.count;n++) {
      const x=x0+w/2+position.getX(n), z=z0+64-position.getY(n)
      const k=(z*stride+x)/step, y=ground[k]
      const a=x ? k-1:k, b=x<width ? k+1:k, u=z ? k-stride:k, v=z<depth ? k+stride:k
      const hx=ground[b]-ground[a], hz=ground[v]-ground[u]
      const [dx,dz]=sceneSlope(east[b]-east[a],south[b]-south[a],east[v]-east[u],south[v]-south[u],-hx,-hz)
      const len=Math.sqrt(1+dx*dx+dz*dz)
      position.setXYZ(n,east[k],y,south[k])
      uv.setXY(n,x,z)
      normal.setXYZ(n,dx/len,1/len,dz/len)
      paint(c,x,z,k,Math.sqrt(hx*hx+hz*hz)/(2*step))
      colors.setXYZ(n,c.r,c.g,c.b)
      if(z===depth)bankEdge.set([c.r,c.g,c.b,dx/len,1/len,dz/len],(x/step)*6)
      if (y<=0) wet=true
      if (y<bridgeLevel+1 && trackDistance(x,z)<6) crossing=true
    }
    geo.setAttribute('color',colors)
    refineSlopes(geo)
    const mesh=new THREE.Mesh(geo,land)
    mesh.receiveShadow=true
    scene.add(mesh)
    if (wet) scene.add(waterPatch(water,x0,z0,w,128,groundAt))
    if (crossing) {
      const geometry=crossingSurface(x0,z0,w,bridgeLevel,bridgeRadius,groundAt)
      if (geometry.attributes.position.count) {
        const span=new THREE.Mesh(geometry,deck)
        span.receiveShadow=true
        span.castShadow=true
        scene.add(span)
      }
    }
  }
  const beyond=outerSea(water)
  willowHorizon(beyond,land,water,groundAt,noise,bankEdge)
  scene.add(beyond)
  return (time:number,atlas=false,rangeMeters=480)=>{
    beyond.visible=!atlas
    water.uniforms.uHorizon.value=THREE.MathUtils.clamp(rangeMeters*1.5,180,720)
    update(time)
  }
}
