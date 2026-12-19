import { toWorld } from './world-space'
import { companions, dockAnimals, placeDockLife } from './dock-life'
import { harborDeck, harborPropUrls, harborRack } from './harbor-props'
import {applySurface} from './prop-surface'
import { deckRects, ships, stores, storeWalls, wharf } from './harbor-plan'
export { deckRects } from './harbor-plan'
import { Box3, Group, Mesh, MeshStandardMaterial, Vector3, InstancedMesh, type Object3D } from 'three'
import { worldLoader } from './world-loader'
import { refinedPropUrl } from './city-props'

// Ось восточной улицы, спуск к воде и поперечная часть причала.
// Одинаковые размеры для расстановки секций, опоры ног и проверки шага.
const shore = 1178, foot = 1198, end = 1216, axis = 216
const level = 1, section = 4, reach = 14

export const moorings = [
    [end+3.2,axis-9,1.45,0],[end+3.18,axis-1,1.28,Math.PI],
    [end+3.4,axis+8,1.68,0],[end-3.24,axis-7,1.4,Math.PI],
    [end-3.2,axis+6,1.55,0],[1209.05,212.55,1.4,Math.PI/2],
    [1213.8,163.65,1.72,Math.PI/2],[1221.44,163.43,1.31,-Math.PI/2],
    [1221.75,201.39,1.51,Math.PI/2],[1231.85,194.44,1.3,-Math.PI/2],
  ] as const

export function harborAt(x:number,z:number) {
  return x>=shore && x<=1270 && z>=146 && z<=230 &&
    deckRects.some(r=>Math.abs(x-r.x)<=r.width/2+1e-7 && Math.abs(z-r.z)<=r.depth/2+1e-7)
}

export function deckHeight(x:number,town:number,z=axis) {
  return Math.abs(z-axis)>2 ? level : level + (town-level)*Math.max(0, (foot-x)/(foot-shore))
}

// Под настилом понижаем берег. До домов и до дна за причалом срез не доходит.
export function harborBank(x:number,z:number,h:number,town:number) {
  if (x<=shore || x>foot+4 || Math.abs(z-axis)>10) return h
  const side=Math.max(0,Math.abs(z-axis)-3)/7
  const blend=1-side*side*(3-2*side)
  const cut=deckHeight(x,town)-Math.min(3,(x-shore)*.17)
  return h+Math.min(0,cut-h)*blend
}

export function harborDistance(x:number,z:number) {
  if (x>=1182 && x<=1270 && z>=146 && z<=214.4 && harborAt(x,z)) return 0
  return Math.min(Math.hypot(x-Math.min(end,Math.max(shore-3,x)),z-axis),
    Math.hypot(x-end,Math.max(0,Math.abs(z-axis)-reach)))
}

// Разгрузка идёт с двух сторон. У крана и на выходе с трапа оставлен
// проход вдоль всей оси. Эти же прямоугольники получает сервер.
const gear = {
  crane: new URL('../../public/assets/styles/stylized/props/extra_dock_crane.glb',import.meta.url),
  sled: new URL(harborPropUrls.extra_cargo_sled),
  anchor: new URL('../../public/assets/styles/stylized/props/extra_anchor.glb',import.meta.url),
  fabric: new URL(harborPropUrls.detail_cloth_bolts),
  timber: new URL('../../public/assets/styles/stylized/props/detail_lumber_pile.glb',import.meta.url),
  boxes: new URL('../../public/assets/styles/stylized/props/fishing_crates.glb',import.meta.url),
  scales: new URL(refinedPropUrl('detail_scales_table')!),
  barrow: new URL('../../public/assets/styles/stylized/props/kenney_town_cart_high.glb',import.meta.url),
  cart: new URL('../../public/assets/styles/stylized/props/extra_merchant_wagon.glb',import.meta.url),
  post: new URL('../../public/assets/styles/stylized/props/detail_mooring_post.glb',import.meta.url),
  bollard: new URL('../../public/assets/styles/stylized/props/detail_mooring_bollard.glb',import.meta.url),
  winch: new URL('../../public/assets/styles/stylized/props/extra_capstan.glb',import.meta.url),
  roll: new URL(harborPropUrls.detail_sail_bundle),
  cage: new URL('../../public/assets/styles/stylized/props/detail_lobster_cage.glb',import.meta.url),
  net: new URL('../../public/assets/styles/stylized/props/detail_cargo_net.glb',import.meta.url),
  lamp: new URL(refinedPropUrl('sk_lamp_post')!),
  basket: new URL(refinedPropUrl('sk_basket') ?? '../../public/assets/styles/stylized/props/sk_basket.glb',import.meta.url),
  coil: new URL(harborPropUrls.extra_rope_coils),
}
type Gear = keyof typeof gear
function cargo(key:Gear,x:number,z:number,width:number,height:number,depth:number,turn=0) {
  return {key,x,z,width,height,depth,turn}
}
const lantern=(x:number,z:number)=>cargo('lamp',x,z,.56,3.04,.56)
const cleat=(x:number,z:number)=>cargo('bollard',x,z,.77,.71,.77)
const crates=(x:number,z:number)=>cargo('boxes',x,z,1.56,1.72,1.08)
const loads = [
  // Северная гавань. Склад, весы у ворот и навес из рулонов ткани.
  cargo('fabric',1186.9,149.02,1.72,1.86,1.36), cargo('fabric',1188.9,148.94,1.46,1.36,1.11),
  crates(1192.91,149.19), cargo('net',1193.22,151.05,1.67,1.2,1.73),
  cargo('scales',1186.86,152.23,1.81,1.29,.89),
  crates(1183.48,155.71), lantern(1196.44,155.43),
  cargo('cart',1186.28,162.49,4.52,1.89,2.14), cargo('net',1190,162.5,2.12,1.61,1.96),
  cargo('fabric',1192.43,162.54,1.54,1.8,1.39), lantern(1182.92,163.94),
  // Парусный ангар и перевалочная площадка вдоль берега.
  cargo('roll',1193.92,168.94,3.38,1.09,1.07),
  cargo('timber',1193.79,174.78,4.18,1.43,1.45), cargo('coil',1191.79,172.38,1.21,.31,1.28),
  lantern(1198.94,167.88), cargo('barrow',1199.2,175.74,1.54,1.77,2.83),
  cargo('roll',1199.24,182.92,1.17,1.09,3.43,1), crates(1199.37,187.33),
  cargo('timber',1199.15,193.5,1.4,1.26,4.13,1), lantern(1199.06,197.29),
  cargo('sled',1199.25,202.21,1.41,.99,3.35,1), cargo('net',1199.33,207.11,1.51,1.27,1.88),
  lantern(1205.16,211.45), cargo('anchor',1204.89,205.14,1.48,.57,1.65),
  cleat(1205.08,191.96), cargo('winch',1204.84,179.6,1.55,1.26,1.63),
  cargo('coil',1204.97,173.11,1.33,.33,1.67,1), cleat(1205.14,168.46),
  lantern(1205.11,163.81), cargo('boxes',1204.78,151.44,1.41,1.68,1.86,1),
  cargo('net',1199.58,149.03,1.52,1.4,2.48), lantern(1204.79,147.2),
  // Дальний пирс. Средняя полоса для матросов и носильщиков.
  cargo('cart',1210.33,160.93,4.51,1.93,1.79),
  lantern(1208.41,154.84), cargo('sled',1214.8,155.09,3.9,.85,1.59),
  crates(1218.26,155.11), cargo('net',1219.96,160.87,1.91,1.29,1.77),
  cargo('fabric',1222.39,160.92,1.63,1.79,1.33), cleat(1224.36,154.82),
  lantern(1227.27,160.85), cargo('coil',1228.75,155.07,1.69,.31,1.44),
  cargo('winch',1232.38,155.09,1.72,1.21,1.7), crates(1234.45,160.89),
  crates(1236.29,160.89), cargo('net',1238.62,160.85,1.87,1.63,1.68),
  cleat(1240.09,154.89), cargo('roll',1243.24,155.08,3.65,1.28,1.44),
  lantern(1246.48,160.97), cargo('barrow',1249.68,160.92,3.2,1.98,1.73,1),
  cleat(1253.4,154.89), cargo('timber',1255.31,160.94,3.44,1.34,1.66),
  cargo('crane',1266.24,163.31,4.66,5.6,4.56,1), lantern(1268.94,154.98),
  cargo('net',1261.42,163.29,2.58,1.67,2.21), cleat(1261.57,154.82),
  // Ближняя грузовая линия, кабестан и тележки для тюков.
  lantern(1208.23,188.82), cargo('sled',1213.64,188.98,3.96,1.01,1.62),
  cleat(1216.12,182.82), cargo('boxes',1220.28,183.12,1.66,1.92,1.37),
  cargo('fabric',1222.15,183.11,1.52,1.57,1.54), cargo('net',1224.45,183.12,1.82,1.45,1.7),
  lantern(1226.2,189.09), cargo('winch',1229.13,183.14,1.6,1.26,1.71),
  cargo('roll',1231.18,188.95,3.5,1.06,1.26), cargo('coil',1234.35,188.87,1.42,.34,1.41),
  cleat(1235.88,182.89), cargo('barrow',1240.11,188.96,2.83,1.81,1.68,1),
  crates(1244.4,183.09), crates(1246.06,183.16), cleat(1249.46,182.95),
  lantern(1252.72,188.91), cargo('crane',1259.08,191.82,3.68,4.28,3.65,2),
  cargo('anchor',1255.74,192.05,2.2,.61,2.17), lantern(1260.87,183.06),
  // Малый разъезд для шлюпок у рыбной пристани.
  cleat(1208.84,196.59), lantern(1213.75,199.52), cargo('cage',1219.08,196.75,1.96,.79,1.12),
  cleat(1224.22,196.71), cargo('coil',1227.12,199.09,1.52,.27,1.21),
  crates(1232.42,199.12), lantern(1236.7,196.69),
  cargo('post',1198.52,214.48,.46,1.08,.46),
  cargo('lamp',1198.65,217.49,.47,2.52,.47),
  cargo('roll',1200.7,217.27,2.65,.78,.97),
  cargo('coil',1203.04,217.31,1.3,.28,.96),
  cargo('bollard',1203.17,214.5,.71,.67,.71),
  cargo('cage',1208.63,214.68,1.67,.85,.96),
  cargo('basket',1210.11,214.7,.74,.87,.74),
  cargo('post',1211.27,214.46,.47,1.04,.47),
  cargo('net',1212.57,217.23,1.48,1.02,1.25),
  cargo('lamp',1214.59,202.71,.48,2.63,.48),
  cargo('winch',1217.12,204.05,1.41,1.13,1.41),
  cargo('bollard',1214.51,206.86,.69,.66,.69),
  cargo('roll',1214.66,211.76,.91,.7,2.57,1),
  cargo('post',1217.53,211.07,.42,1.01,.42),
  cargo('coil',1217.26,212.38,.88,.25,1.16,1),
  cargo('bollard',1217.49,218.94,.69,.68,.69),
  cargo('net',1214.77,220.46,1.13,1.12,1.51),
  cargo('basket',1214.67,221.83,.81,.94,.81),
  cargo('post',1214.51,224.36,.45,1.05,.45),
  cargo('cage',1217.24,225.18,.88,.84,1.58,1),
  cargo('lamp',1214.49,226.18,.52,2.61,.52),
]

export const dockCargo = [...loads,...storeWalls]

// Доски, сваи и повторяющиеся предметы объединяем по исходному мешу.
// Общая матрица отдельного причала не пересчитывается на каждом кадре.
function batch(source:Group) {
  source.updateMatrixWorld(true)
  const batches=new Map<string,Mesh[]>()
  source.traverse(part=>{
    if (!(part instanceof Mesh)) return
    const key=part.geometry.uuid
    const group=batches.get(key)
    if(group) group.push(part)
    else batches.set(key,[part])
  })
  const result=new Group()
  for(const parts of batches.values()) {
    const first=parts[0]
    const mesh=new InstancedMesh(first.geometry,first.material,parts.length)
    parts.forEach((p,i)=>mesh.setMatrixAt(i,p.matrixWorld))
    result.add(mesh)
  }
  return result
}

export async function placeHarbor(scene:Object3D, pier:Object3D, town:number, part:(name:string)=>Mesh) {
  const loader=worldLoader()
  const [boards,animals,boat,rack,dawn,tide]=await Promise.all([
    loader.loadAsync(harborDeck),
    loader.loadAsync(dockAnimals),
    loader.loadAsync(harborPropUrls.detail_rowboat),
    loader.loadAsync(harborRack),
    loader.loadAsync(new URL('./city-props/merchant-dawn.glb',import.meta.url).href),
    loader.loadAsync(new URL('./city-props/merchant-tide.glb',import.meta.url).href),
  ])
  const port=new Group()
  port.name='Порт Штормберга'
  const floor=new Group(), supplies=new Group()
  const fleet=ships.map(({model,x,z,yaw})=>{
    const vessel=model==='dawn' ? dawn.scene : tide.scene
    vessel.position.set(x,0,z)
    vessel.rotation.y=yaw
    port.add(vessel)
    return {vessel,yaw}
  })
  const depots=stores.map(({x,z,yaw,scale,name})=>{
    const root=new Group()
    const walls=[0,1,2,3].map(i=>part('HallWall'+i))
    const roof=part('HallRoof')
    root.add(part('HallBase'),...walls,roof)
    // Настенные полки занимают только пространство над грузом, проход к весам свободен.
    const shelves = new Group()
    for (const u of [-2.7,2.7]) {
      const cabinet = rack.scene.clone()
      cabinet.position.set(u,2.32,-4.41)
      shelves.add(cabinet)
    }
    root.add(shelves)
    root.name=name
    // Пол Hall проходит на 7,5 см ниже локального нуля модели.
    root.position.set(x,level+.008+.075*scale,z)
    root.rotation.y=yaw
    root.scale.setScalar(scale)
    port.add(root)
    return {root,walls,roof,shelves,x,z,scale,c:Math.cos(yaw),s:Math.sin(yaw)}
  })
  const tools = new Map<Gear,Group>()
  await Promise.all((Object.keys(gear) as Gear[]).map(async key=>{
    const {scene:source}=await loader.loadAsync(gear[key].href)
    source.traverse(n=>{
      if(n instanceof Mesh)for(const m of Array.isArray(n.material)?n.material:[n.material])applySurface(m)
    })
    const box=new Box3().setFromObject(source)
    const center=box.getCenter(new Vector3()), size=box.getSize(new Vector3())
    source.position.sub(center.setY(box.min.y))
    const normalized=new Group()
    normalized.add(source)
    normalized.scale.set(1/size.x,1/size.y,1/size.z)
    tools.set(key,normalized)
  }))
  function unload({key,x,z,width,height,depth,turn}: ReturnType<typeof cargo>, parent:Object3D, y:number) {
    const item=tools.get(key)!.clone()
    item.position.set(x,y,z)
    item.rotation.y=turn*Math.PI/2
    item.scale.multiply(new Vector3(turn ? depth : width,height,turn ? width : depth))
    parent.add(item)
  }
  for(const item of loads) {
    const inStore=depots.some(b=>Math.abs((item.x-b.x)*b.c-(item.z-b.z)*b.s)<6*b.scale &&
      Math.abs((item.x-b.x)*b.s+(item.z-b.z)*b.c)<5*b.scale)
    const shared=item.key==='coil' && companions.some(p=>p.x===item.x && p.z===item.z)
    const load=shared ? {...item,x:item.x-item.width*.26,width:item.width*.45,depth:item.depth*.64} : item
    unload(load,supplies,level+(inStore ? .008 : -.018))
  }

  let sectionIndex=0
  function span(x:number,z:number,cross:boolean,length=section) {
    const top=deckHeight(x,town,z)
    const pitch=cross || z!==axis ? 0 : Math.atan((deckHeight(x+2,town)-deckHeight(x-2,town))/section)
    const deck=boards.scene.clone()
    // Лицевая сторона секции совпадает с опорой ног, включая наклонный спуск.
    deck.scale.x=length/(section*Math.cos(pitch))
    deck.position.set(x,top,z)
    deck.rotation.set(0,cross ? Math.PI/2 : 0,pitch)
    if (Math.sin(++sectionIndex*32.58)>0) deck.rotateY(Math.PI)
    floor.add(deck)
    if(length<section) return
    const support=pier.clone()
    support.rotation.y=cross ? 0 : Math.PI/2
    support.scale.set(.65,Math.max(1,(top+1)/3),1)
    support.position.set(x,top-.34-1.6*support.scale.y,z)
    floor.add(support)
  }
  for(let x=shore+2;x<end-2;x+=section) span(x,axis,false)
  for(let z=axis-reach+2;z<axis+reach;z+=section) span(end,z,true)
  for(const {x,z,cross} of wharf) span(x,z,cross)
  // Короткий переход соединяет рыбацкий причал с разгрузочным рядом.
  span(end,201,true,2)
  const goods=batch(supplies)
  port.add(batch(floor),goods)
  // Средняя и кормовая банки находятся на одной высоте над килем.
  const freight = [
    cargo('net',0,0,.73,.47,.42),
    cargo('basket',0,-.95,.41,.53,.41),
    cargo('roll',0,0,.86,.32,.34),
    cargo('coil',0,-.95,.67,.19,.41),
    cargo('cage',0,0,.81,.39,.39),
    cargo('basket',0,-.95,.41,.52,.41),
  ]
  const skiffs:Group[]=[]
  let boatIndex=0
  for (const [x,z,size,yaw] of moorings) {
    const hull=boat.scene.clone()
    // Нижняя грань внутреннего настила выше ватерлинии даже на гребне качки.
    hull.position.set(x,-.17*size,z)
    hull.scale.setScalar(size)
    hull.rotation.y=yaw
    const shade=[0xfff5dc,0xcde3ed,0xe8c5a5,0xfffcf4,0xc5e2c8,0xffdfc5][boatIndex%6]
    hull.traverse(part=>{
      if (!(part instanceof Mesh) || !(part.material instanceof MeshStandardMaterial) || part.material.name!=='HarborOak') return
      part.material=part.material.clone()
      part.material.color.setHex(shade)
    })
    unload(freight[boatIndex++%freight.length],hull,.519)
    skiffs.push(hull)
    port.add(hull)
  }
  unload(cargo('crane',end,axis+reach-1.6,2.8,2.6,2.8),port,level)
  port.traverse(part=>{ if(part instanceof Mesh) part.castShadow=part.receiveShadow=true })
  // Все крепления, настилы и ящики сохраняют локальные матрицы.
  // Дочерние части судов наследуют покачивание подвижного корпуса.
  // Береговые сооружения, грузы и суда собраны в координатах атласа.
  // Вся акватория лежит на одной жёсткой площадке с городом.
  const [portX,portZ]=toWorld(1226,184)
  port.position.set(portX-1226,0,portZ-184)
  const floating=new Set<Object3D>([...skiffs,...fleet.map(f=>f.vessel)])
  port.traverse(part=>{
    if(!floating.has(part)){
      part.updateMatrix()
      part.matrixAutoUpdate=false
    }
  })
  const moving=new Group()
  const updateLife=placeDockLife(moving,animals,{dawn:dawn.scene,tide:tide.scene})
  moving.traverse(p=>{if(p instanceof Mesh)p.castShadow=p.receiveShadow=true})
  port.add(moving)
  scene.add(port)
  return (x:number,z:number,camera?:Vector3,overview=false)=>{
    const [wx,wz]=toWorld(x,z)
    const distance=Math.hypot(wx-portX,wz-portZ)
    port.visible=overview || distance<620
    if(!port.visible) return
    goods.visible=!overview && distance<245
    const time=performance.now()/1000
    updateLife(time,distance,overview)
    for(const [i,hull] of skiffs.entries()){
      const [, ,size,yaw]=moorings[i]
      hull.rotation.set(.012*Math.sin(time*.96+i),yaw,.021*Math.sin(time*.78+i*3),'YXZ')
      hull.position.y=-.17*size+.035*Math.sin(time*1.13+i*2)
    }
    for(const [i,{vessel,yaw}] of fleet.entries()) {
      // Лёгкая качка на швартовах. Входа на палубу нет.
      vessel.rotation.set(.009*Math.sin(time*.72+i*3),yaw,.003*Math.sin(time*.59+i*2),'YXZ')
      vessel.position.y=.045*Math.sin(time*.84+i*2)
    }
    for(const b of depots) {
      const u=(x-b.x)*b.c-(z-b.z)*b.s, v=(x-b.x)*b.s+(z-b.z)*b.c
      const inside=Math.abs(u)<6*b.scale && Math.abs(v)<5*b.scale
      const entering=Math.abs(u)<1.33 && v>0 && v<5*b.scale+.62
      const cut=!overview && (inside || entering)
      b.roof.visible=!cut || !!camera && camera.y<level+3.45*b.scale
      b.roof.castShadow=!cut
      const a=camera ? (camera.x-b.x)*b.c-(camera.z-b.z)*b.s : 0
      const d=camera ? (camera.x-b.x)*b.s+(camera.z-b.z)*b.c : 0
      b.walls[0].visible=!(cut && d>4.6*b.scale)
      b.walls[1].visible=!(cut && a>5.6*b.scale)
      b.walls[2].visible=!(cut && d< -4.6*b.scale)
      b.shelves.visible=b.walls[2].visible && !overview && distance<145
      b.walls[3].visible=!(cut && a< -5.6*b.scale)
    }
  }
}

export function craneBlocked(x:number,z:number,radius:number) {
  if (x<1180 || x>1271 || z<145 || z>231) return false
  if (Math.abs(x-end)<1.4+radius && Math.abs(z-(axis+reach-1.6))<1.4+radius) return true
  return dockCargo.some(p=>{
    const dx=Math.abs(x-p.x)-p.width/2,dz=Math.abs(z-p.z)-p.depth/2
    return dx<=radius && dz<=radius && Math.max(0,dx)**2+Math.max(0,dz)**2<=radius**2
  })
}
