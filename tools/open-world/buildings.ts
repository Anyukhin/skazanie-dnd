import { toWorld, toAtlas } from './world-space'
import { fordId, fordLots } from './willow-ground'
import { mountTradeSign } from './mittlayd-architecture'
import { millMechanism } from './mittlayd-mill'
import { gustStrength } from './weather'
import { doorInUse } from './resident-schedule'
import { citadelBlocked, placeCitadel, updateCitadel, citadelDoorBlocked } from './citadel'
import {warehouseRooms} from './warehouse-room'
import { citadelRoom } from './citadel-room'
import { Group, Mesh, type Scene, Vector3 } from 'three'
import { worldLoader } from './world-loader'
import { facadeName } from './facades'
import { cityMaterials, finishDoor } from './city-materials'
import { fitJoinery } from './building-joinery'
import { extendBuilding } from './building-storeys'
import { loadBuildingDetails } from './building-details'
import { craneBlocked, placeHarbor } from './harbor'
import { placePiers } from './terrain-crossing'
import { connectTownEntrances } from './terrain-paving'
import { places } from './world'
import { heightAt, roadDistance, waterAt } from './terrain'

const dimensions = {
  OakHigh: [8, 7], TileHigh: [9, 8], HallHigh: [12, 10],
  Oak: [8, 7], Tile: [9, 8], Mill: [8, 8], Inn: [14, 10], Hall: [12, 10],
  Crown: [16, 12], Citadel: [16, 12], Law: [14, 10], Iron: [12, 10], Watch: [8, 8], Abbey: [10, 10],
} as const
type Model = keyof typeof dimensions
type Kind = 'house' | 'tavern' | 'court' | 'prison' | 'palace' | 'tower' | 'temple' | 'shop' | 'forge' | 'hall'
export type Building = {
  id: string; placeId: string; kind: Kind; name: string; model: Model
  x: number; y: number; z: number; yaw: number; width: number; depth: number
}

// Азимут фасада от площади, по часовой стрелке от севера. Если в этом
// направлении идёт тракт, сдвигаем строение вдоль кольца застройки.
type Lot = [Model, Kind, string, number, number]
const districts: Record<string, Lot[]> = {
  redstone: [
    ['Hall','hall','Сельский сход',180,18], ['Tile','forge','Кузня у полей',290,21],
    ['Oak','shop','Лавка травницы',49,19], ['Tile','house','Дом землепашца',231,23],
    ['Oak','house','Дом охотника',118,22], ['Oak','house','Дом пасечника',332,25],
  ],
  'forgotten-cliffs': [
    ['Citadel','palace','Крепость Каэлана Верданта',0,17],
    ['Watch','tower','Башня над обрывом',90,20], ['Iron','hall','Караульня скал',278,19],
  ],
  'quiet-watch-camp': [
    ['Hall','hall','Штаб Тихой Стражи',0,15], ['Oak','house','Дом дозорных',120,16],
    ['Watch','tower','Южный дозор',218,16],
  ],
  'lomar-tower': [['Watch','tower','Башня Ломара',312,15]],
  'ash-watch': [['Iron','hall','Караульная Пепельной заставы',0,14]],
  'mirror-lake': [['Oak','house','Рыбацкий приют',180,12]],
  'smugglers-cave': [['Tile','shop','Скупщик у старой шахты',275,13]],
  'obsidian-pass': [['Watch','tower','Дозор перевала',180,12]],
  'vulkanis-brazier': [['Tile','forge','Горная кузница',80,14]],
  'wild-forest': [['Oak','house','Зимовье лесника',0,10]],
  'eldrin-heart': [['Oak','temple','Обитель хранителей Древа',0,10]],
  'cursed-woods': [['Oak','house','Дом у мёртвой рощи',180,11]],
}

// Участки Митглайда от развилки тракта, угол фасада в градусах от +Z к +X.
// Порядок задаёт постоянные ID. У мельницы и двора сохранены исходные
// координаты жителей и рабочего жернова.
const millYaw = -301 * Math.PI / 180
const millTown: [Model, Kind, string, number, number, number][] = [
  ['Inn','tavern','Жернова и весла',0,-19,0],
  ['Mill','shop','Мельница перевозчиков',-23*Math.sin(millYaw),-23*Math.cos(millYaw),-301],
  ['Tile','forge','Кузница у переправы',21,3,193],
  ['HallHigh','hall','Гильдия лодочников',4,23,-80],
  ['OakHigh','house','Дом старосты',-20,-30,94],
  ['TileHigh','house','Дом бондаря',13,-29,4],
  ['Oak','house','Дом паромщика',35,-5.75,14],
  ['Tile','house','Дом рыбака',-18,32,75],
  ['Oak','house','Дом мельника',-32,-10,-12],
  ['OakHigh','shop','Мучная лавка',-20,19.25,84],
]

// Участок задан относительно центра площади. Последнее поле — направление входа.
const facing = { south: 0, north: Math.PI, east: Math.PI/2, west: -Math.PI/2 }
const town: [Model, Kind, string, number, number, keyof typeof facing][] = [
  ['Crown','palace','Ратуша Штормберга',0,-22,'south'],
  ['Law','court','Городской суд',-20,-22,'south'],
  ['Iron','prison','Городская тюрьма',20,-22,'south'],
  ['Hall','tavern','Таверна «Медный якорь»',21,-4,'west'],
  ['Abbey','temple','Храм моряков',21,9,'west'],
  ['Watch','tower','Западная дозорная башня',-68,-10,'south'],
  ['Watch','tower','Восточная дозорная башня',68,10,'north'],
  ['Oak','house','Дом лоцмана',39,-25,'west'],
  ['Tile','shop','Цирюльня «Медный гребень»',-21,-6,'east'],
  ['Oak','forge','Городская кузница',-22,20,'south'],
  ['Hall','hall','Склад парусины',44,-43,'south'],
  ['Tile','house','Дом казначея',-22,-42,'south'],
  ['Oak','house','Дом стражника',22,-42,'south'],
  ['Tile','shop','Портовая лавка',39,-14,'south'],

  // Рыбный рынок и склады вдоль дороги к морю.
  ['Oak','shop','Рыбный ряд',51,-14,'south'],
  ['Tile','shop','Соляная лавка',39,14,'north'],
  ['Tile','shop','Снасти и сети',51,14,'north'],
  ['Oak','house','Дом вязальщицы сетей',51,-25,'east'],
  ['Hall','hall','Таможня',25,-57,'south'],
  ['Inn','tavern','Постоялый двор «Три чайки»',10,-57,'south'],
  ['Oak','house','Дом смотрителя маяка',-10,-57,'south'],
  ['Tile','house','Дом шкипера',39,40,'west'],
  ['Hall','hall','Дом корабельщиков',51,40,'south'],
  ['Oak','house','Дом конопатчика',68,-12,'west'],

  // Суконный ряд, подворье приезжих и северная слобода.
  ['Tile','shop','Суконная лавка',-39,-14,'south'],
  ['Tile','shop','Красильня',-51,-14,'south'],
  ['Tile','shop','Хлебный ряд',-39,14,'north'],
  ['Tile','shop','Свечная лавка',-51,14,'north'],
  ['Oak','house','Дом ткача',-39,-25,'east'],
  ['Oak','house','Дом красильщика',-51,-25,'west'],
  ['Inn','tavern','Подворье «На тракте»',-44,-43,'south'],
  ['Tile','house','Дом переплётчика',-23,-57,'south'],
  ['Oak','house','Дом глашатая',-21,8,'east'],
  ['Oak','house','Дом возчика',-68,10,'north'],

  // Квартал ремесленников к югу от площади.
  ['Tile','forge','Медная мастерская',-41,39,'north'],
  ['Oak','house','Дом медника',-53,39,'north'],
  ['Hall','hall','Гильдия мастеров',-21,41,'north'],
  ['Oak','shop','Лавка кожевника',-9,20,'south'],
  ['Tile','shop','Алхимическая лавка «Вереск»',9,20,'south'],
  ['Oak','house','Дом лекаря',22,21,'south'],
  ['Tile','house','Дом сапожника',-8,41,'east'],
  ['Tile','house','Дом резчика',9,39,'west'],
  ['Oak','house','Дом бочара',22,40,'east'],
  ['Oak','forge','Кузня обозников',-22,63,'north'],
  ['Inn','tavern','Трактир «Первый привал»',-8,64,'east'],
  ['Tile','shop','Дорожные припасы',9,63,'west'],
  ['Oak','house','Дом проводника',23,62,'north'],

  // Каменная слобода. Порядок прежних участков задаёт постоянные ID домов.
  ['Tile','house','Дом каменщика',-114,-43,'south'],
  ['OakHigh','house','Дом звонаря',-86,-43,'south'],
  ['Tile','house','Дом стекольщика',-74,-43,'south'],
  ['Oak','house','Дом фонарщика',-62,-43,'south'],
  ['Oak','house','Дом бондаря стражи',-86,-23,'north'],
  ['TileHigh','house','Дом башмачника',-74,-23,'north'],
  ['Oak','house','Дом пекаря',-64,-23,'north'],
  ['Oak','house','Дом ключницы',-114,-57,'east'],
  ['TileHigh','house','Дом смотрителя ворот',-86,-57,'west'],
]

export const buildings: Building[] = []
for (const p of places) {
  const local: Building[] = []
  function add(model: Model, kind: Kind, name: string, x: number, z: number, yaw: number) {
    const [width, depth] = dimensions[model]
    const id = p.id + '-' + kind + '-' + local.length
    local.push({id, placeId: p.id, model, name, kind, x, y:heightAt(x,z)+.045, z, width, depth, yaw})
  }
  if (p.id === 'astohan-mittlayd') {
    for (const [model, kind, name, x, z, degrees] of millTown) {
      add(model, kind, name, p.x+x, p.z+z, degrees*Math.PI/180)
    }
  }
  if (p.id === 'astohan-stormberg') {
    for (const [model, kind, name, x, z, side] of town) {
      const high = (kind==='shop' && (x<0 || z>0)) || kind==='hall' || (kind==='house' && (x+z)%3===0)
      const facade = high ? ({Oak:'OakHigh',Tile:'TileHigh',Hall:'HallHigh'} as Partial<Record<Model,Model>>)[model] : undefined
      add(facade??model, kind, name, p.x+x, p.z+z, facing[side])
    }
  }
  for (const [model, kind, name, bearing, distance] of districts[p.id.slice(8)] ?? []) {
    const [width, depth] = dimensions[model]
    const radius = Math.hypot(width, depth) / 2
    for (let i = 0; i < 72; i++) {
      const yaw = -(bearing + Math.ceil(i/2) * (i%2 ? 5 : -5)) * Math.PI / 180
      const x = p.x - distance * Math.sin(yaw), z = p.z - distance * Math.cos(yaw)
      if (roadDistance(x,z) < radius + 3.2 || waterAt(x,z)) continue
      if (local.some(b => Math.hypot(b.x-x,b.z-z) < radius + Math.hypot(b.width,b.depth)/2 + 1.4)) continue
      add(model,kind,name,x,z,yaw)
      break
    }
  }
  buildings.push(...local)
}

for (const [i,[model,kind,name,x,z,yaw]] of fordLots.entries()) {
  const [width,depth] = dimensions[model]
  buildings.push({id:fordId+'-'+kind+'-'+i,placeId:fordId,model,kind,name,x,z,y:heightAt(x,z)+.045,yaw,width,depth})
}

connectTownEntrances(buildings)

function localPoint(b: Building, x: number, z: number) {
  const c = Math.cos(b.yaw), s = Math.sin(b.yaw)
  return {x:(x-b.x)*c-(z-b.z)*s, z:(x-b.x)*s+(z-b.z)*c}
}
function contains(b: Building, x: number, z: number) {
  return Math.abs(x) < b.width/2 && Math.abs(z) < b.depth/2
}

export function inside(x: number, z: number) {
  if(x>1180&&x<1200&&z<180)for(const b of warehouseRooms){
    const p=localPoint(b,x,z)
    if(contains(b,p.x,p.z))return b
  }
  if(Math.abs(x-citadelRoom.x)<citadelRoom.width/2 && Math.abs(z-citadelRoom.z)<citadelRoom.depth/2)return citadelRoom
  return buildings.find(b => {
    if (Math.abs(x-b.x)>11 || Math.abs(z-b.z)>11) return false
    const p = localPoint(b,x,z)
    return contains(b,p.x,p.z)
  })
}

const capital = places.find(p => p.id==='astohan-stormberg')!
const gate = {x:capital.x,z:capital.z-41}

export function blocked(x: number, z: number, radius = .32) {
  if (citadelBlocked(x,z,radius) || craneBlocked(x,z,radius)) return true
  const gx = Math.abs(x-gate.x), gz = Math.abs(z-gate.z)
  if (gx>=3-radius && gx<=14+radius && gz<=1.36+radius) return true
  if ((gx-14)**2 + gz**2 <= (2.9+radius)**2) return true
  return buildings.some(b => {
    if (Math.abs(x-b.x)>11+radius || Math.abs(z-b.z)>11+radius) return false
    const p = localPoint(b,x,z)
    const u = Math.abs(p.x), v = p.z, w = b.width/2, d = b.depth/2
    if (u>w+.28+radius || Math.abs(v)>d+.28+radius) return false
    if (u>=w-.46-radius || v<=-d+.46+radius) return true
    return v>=d-.46-radius && u>=1-radius
  })
}

export async function createBuildings(scene: Scene) {
  const [{scene: kit}, decorate, {scene: storeys}, {scene: tradeSigns}, {scene: crownFloor}] = await Promise.all([
    worldLoader().loadAsync(new URL('./building-kit.glb',import.meta.url).href), loadBuildingDetails(buildings),
    worldLoader().loadAsync(new URL('./building-storeys.glb',import.meta.url).href),
    worldLoader().loadAsync(new URL('./mittlayd-architecture.glb',import.meta.url).href),
    worldLoader().loadAsync(new URL('./town-hall/crown-floor.glb',import.meta.url).href),
  ])
  kit.traverse(node => {
    if (node instanceof Mesh) {
      const name = node.name.replace(/^Realm_/, '')
      fitJoinery(name, node.geometry)
      if (name === 'Leaf') finishDoor(node)
    }
  })
  function part(name: string) {
    const source = (name === 'CrownBase' ? crownFloor : kit).getObjectByName('Realm_'+name)
    if (!(source instanceof Mesh)) throw new Error('В комплекте архитектуры нет модели ' + name)
    const mesh = source.clone()
    mesh.castShadow = mesh.receiveShadow = true
    return mesh
  }
  await placeCitadel(scene, heightAt)
  const pier=part('BridgePier')
  placePiers(scene,pier)
  const updateHarbor=await placeHarbor(scene,pier,heightAt(capital.x,capital.z),part)
  const wall = part('Gate')
  const [gateX,gateZ]=toWorld(gate.x,gate.z)
  wall.position.set(gateX,heightAt(gate.x,gate.z),gateZ)
  scene.add(wall)
  const finish = cityMaterials()
  const instances = buildings.map(b => {
    const root = new Group()
    root.name = b.name
    const [wx,wz]=toWorld(b.x,b.z)
    root.position.set(wx,b.y,wz)
    root.rotation.y = b.yaw
    scene.add(root)
    function add(name: string) {
      const mesh = part(name)
      root.add(mesh)
      return mesh
    }
    const far = part(b.model+'Far')
    far.position.copy(root.position)
    far.rotation.copy(root.rotation)
    far.castShadow = false
    scene.add(far)
    const base = add(b.model+'Base')
    const walls = [0,1,2,3].map(i=>add(i === 0 ? facadeName(b) : b.model+'Wall'+i))
    const roof = add(b.model+'Roof')
    finish(b,[base,...walls,roof])
    extendBuilding(storeys, b, walls, roof, far)
    decorate(b, roof)
    mountTradeSign(tradeSigns, b, walls[0])
    const door = add('Leaf')
    door.position.set(-1,0,b.depth/2-.16)
    const sails = b.model==='Mill' ? add('Sails') : null
    sails?.position.set(0,10,5.3)
    const mill = sails && b.placeId === 'astohan-mittlayd' ? millMechanism(root, async () =>
      (await worldLoader().loadAsync(new URL('./city-props/mittlayd-mill.glb', import.meta.url).href)).scene
    ) : null
    // Срез меняет видимость, а трансформации стен и крыши постоянны.
    // Дверь и лопасти остаются под управлением анимации.
    for(const fixed of [root,far,base,...walls,roof]){
      fixed.updateMatrix()
      fixed.matrixAutoUpdate=false
    }
    return {root, b, far, walls, roof, door, sails, mill}
  })
  // Движущаяся створка ограничивает текущий шаг. Планировщик ведёт к
  // проёму по статическим стенам, даже пока створка ещё закрыта.
  function doorBlocked(x: number, z: number, radius = .31) {
    if(citadelDoorBlocked(x,z,radius))return true
    return instances.some(({b,door}) => {
      if (Math.abs(x-b.x)>9+radius || Math.abs(z-b.z)>9+radius) return false
      const p = localPoint(b,x,z)
      const u = p.x-door.position.x, v = p.z-door.position.z
      const c = Math.cos(door.rotation.y), s = Math.sin(door.rotation.y)
      const along = Math.abs(u*c-v*s-1)-1
      const across = Math.abs(u*s+v*c)-.12
      return Math.max(0,along)**2 + Math.max(0,across)**2 < radius**2
    })
  }
  const atlasEye = new Vector3()
  function update(x: number, z: number, dt: number, camera?: Vector3, overview = false, detailRange=1, drawDistance=530, admitted=false, waitingAt?:string) {
    const [wx,wz]=toWorld(x,z)
    if (camera) {
      const [cx,cz]=toAtlas(camera.x,camera.z)
      atlasEye.set(cx,camera.y,cz)
    }
    updateCitadel(x,z,dt,admitted && waitingAt!==citadelRoom.id,camera && atlasEye)
    updateHarbor(x,z,camera && atlasEye,overview)
    for (const {root,b,roof,door,sails,mill,far,walls} of instances) {
      const dist = (wx-root.position.x)**2 + (wz-root.position.z)**2
      root.visible = !overview && dist < Math.min(drawDistance+15,105*detailRange)**2
      far.visible = !root.visible && (overview || dist < (drawDistance+15)**2)
      if (!root.visible) continue
      if (sails) sails.rotation.z += mill ? mill(dt, gustStrength.value, dist) : dt*.35
      const p = localPoint(b,x,z)
      const distanceToDoor = p.z-b.depth/2
      const near = waitingAt!==b.id && Math.abs(p.x)<2.65 && distanceToDoor<4.2 && distanceToDoor> -2.3
      door.rotation.y += ((near || doorInUse(b.id) ? -Math.PI/2 : 0)-door.rotation.y)*(1-Math.exp(-12*dt))
      const cut = contains(b,p.x,p.z) || (near && p.z<b.depth/2+.5)
      const eye = camera && localPoint(b,atlasEye.x,atlasEye.z)
      // При низком ракурсе камера видит изнанку крыши и потолок.
      // Снимаем перекрытие только когда оно может заслонить героя.
      const below = camera && camera.y < b.y+roof.position.y+3.66
      const eyeInside = eye && contains(b,eye.x,eye.z)
      roof.visible = !!below || (!cut && !(eyeInside && camera && camera.y<b.y+roof.position.y+14))
      roof.castShadow = !cut
      // Оставляем дальние стены комнаты, снимаем только преграды перед камерой.
      walls[0].visible = !(cut && eye && eye.z>b.depth/2-.5)
      walls[1].visible = !(cut && eye && eye.x>b.width/2-.5)
      walls[2].visible = !(cut && eye && eye.z<.5-b.depth/2)
      walls[3].visible = !(cut && eye && eye.x<.5-b.width/2)
      door.visible = walls[0].visible
      if (sails) sails.visible = roof.visible
    }
  }
  return {update,blocked,doorBlocked,inside}
}
