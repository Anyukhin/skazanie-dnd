import {places} from './world'

// Координаты атласа по-прежнему хранятся в журнале и задают рельеф.
// В метрах сцены увеличены только промежутки между площадками.
// city-geometry.mjs сохраняет этот же коэффициент и площадки в stormberg.json.
export const worldScale:number = 1.25
export const worldWidth = 1600 * worldScale
export const worldDepth = 1024 * worldScale

type Point = [number,number]
type Zone = [number,number,number,number,number]
// Границы жёсткой площадки по X и Z, затем ширина перехода наружу.
// У столицы включены все площадки боёв и заказов за южными воротами.
export const worldZones:Zone[] = [
  [910,1270,65,386,65], // Штормберг, порт и Пепельная застава
  [995,1135,586,812,16], // Митглайд, поля и паром
  [820,890,733,809,48], // волок
  [580,650,954,1018,35], // Ивовый Брод
  [658,751,512,560,56], // Дикий лес и Сердце Элдрина
]
const grouped = new Set(['stormberg','ash-watch','mittlayd','wild-forest','eldrin-heart'])
for (const {x,z,radius,id} of places) {
  if (grouped.has(id.slice(8))) continue
  const r=radius+5
  worldZones.push([x-r,x+r,z-r,z+r,id==='astohan-mirror-lake'?16:42])
}

function factor(zone:Zone,x:number,z:number) {
  const dx=Math.max(0,zone[0]-x,x-zone[1]), dz=Math.max(0,zone[2]-z,z-zone[3])
  if(dx>=zone[4]||dz>=zone[4])return worldScale
  if(!dx&&!dz)return 1
  const t=Math.min(1,Math.sqrt(dx*dx+dz*dz)/zone[4])
  return 1+(worldScale-1)*t*t*(3-2*t)
}

export function toWorld(x:number,z:number):Point {
  for(const zone of worldZones) {
    const k=factor(zone,x,z)
    if(k===worldScale)continue
    const cx=(zone[0]+zone[1])/2,cz=(zone[2]+zone[3])/2
    return [cx*worldScale+(x-cx)*k,cz*worldScale+(z-cz)*k]
  }
  return [x*worldScale,z*worldScale]
}

// Вдоль любого луча из центра расстояние строго растёт. Обратный
// переход внутри площадки точен, поиск нужен только на её опушке.
export function toAtlas(x:number,z:number):Point {
  const ax=x/worldScale,az=z/worldScale
  for(const zone of worldZones) {
    if(factor(zone,ax,az)===worldScale)continue
    const cx=(zone[0]+zone[1])/2,cz=(zone[2]+zone[3])/2
    const dx=x-cx*worldScale,dz=z-cz*worldScale
    if(factor(zone,cx+dx,cz+dz)===1)return [cx+dx,cz+dz]
    let low=1/worldScale,high=1
    for(let i=0;i<34;i++) {
      const t=(high+low)/2
      if(t*factor(zone,cx+t*dx,cz+t*dz)<1)low=t
      else high=t
    }
    const t=(high+low)/2
    return [cx+t*dx,cz+t*dz]
  }
  return [ax,az]
}

// Длина отрезка атласа с учётом изгиба в переходной полосе.
// Такое же разбиение у серверного обработчика прогулки.
export function worldDistance(x:number,z:number,u:number,v:number) {
  const span=Math.hypot(u-x,v-z)
  if(!Number.isFinite(span))return Infinity
  const n=Math.max(1,Math.ceil(span*2))
  let [a,b]=toWorld(x,z), length=0
  for(let i=1;i<=n;i++) {
    const [c,d]=toWorld(x+(u-x)*i/n,z+(v-z)*i/n)
    length+=Math.hypot(c-a,d-b)
    a=c;b=d
  }
  return length
}

// Определитель производной для плотности травы. Внутри площадки он равен
// единице, за пределами перехода — квадрату общего коэффициента.
export function worldAreaScale(x:number,z:number) {
  for(const zone of worldZones) {
    const k=factor(zone,x,z)
    if(k===worldScale)continue
    if(k===1)return 1
    const dx=x-Math.max(zone[0],Math.min(zone[1],x))
    const dz=z-Math.max(zone[2],Math.min(zone[3],z))
    const t=Math.hypot(dx,dz)/zone[4]
    const dot=dx*(x-(zone[0]+zone[1])/2)+dz*(z-(zone[2]+zone[3])/2)
    return k*(k+6*(worldScale-1)*(1-t)*dot/(zone[4]*zone[4]))
  }
  return worldScale*worldScale
}
