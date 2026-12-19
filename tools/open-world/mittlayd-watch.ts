import type { Building } from './buildings'
import type { Resident } from './interiors-layout'
import { places } from './world'

const town=places.find(p=>p.id==='astohan-mittlayd')!
type Post = {
  name:string; role:'дозорная'|'дозорный'|'караульный'
  path:[number,number,number,number]; facing:number
  lines:[string,string,string,string]
}

// Адрес нужен каталогу. Оба конца обхода привязаны к обочине, независимо от поворота дома.
const posts: Record<string,Post> = {
  'astohan-mittlayd-shop-9': {
    name:'Дозорная Грета', role:'дозорная', path:[-37,13,-33,11.5], facing:-.83,
    lines:[
      'Утренняя смена. С запада идут хлебные подводы. За мукой спроси Клару в лавке у дороги.',
      'Здесь я встречаю обозы с запада. На помол веди к Герду, за мукой на вес загляни к Кларе.',
      'Вон та подвода последняя. За ночлегом иди к Феме в «Жернова и весла».',
      'Услышу скрип колёс за поворотом раньше, чем увижу огни. Если с дороги, у Фемы в таверне тепло.',
    ],
  },
  'astohan-mittlayd-forge-2': {
    name:'Караульный Лейф', role:'караульный', path:[35,-17.2,31,-14.7], facing:2.6,
    lines:[
      'Туман с озера до самого поста дополз. Коли ось залюфтила, покажи её Эрнсту в кузнице.',
      'Я держу северо-восточный въезд. Про перевал расспроси Йоста в «Жерновах и вёслах». Он там и карту оставил.',
      'К вечеру я считаю возвращающиеся телеги. Отстал от своих? Поспрашивай в таверне у Фемы.',
      'С этого поста я вижу оба поворота. Коли заплутал, в таверне у стены лежит книга с рисунком развилки.',
    ],
  },
  'astohan-mittlayd-hall-3': {
    name:'Дозорный Каспар', role:'дозорный', path:[30,22.5,26,19], facing:1.41,
    lines:[
      'С утра смотрю за юго-восточной дорогой. Паромщики отмечают рейсы в гильдии лодочников.',
      'В лагерь Тихой Стражи держись юго-восточного тракта. За грузом к реке? Спроси про грузовую пристань.',
      'Обхожу дорогу перед темнотой. Если ждёшь паром, сверяйся со смотрителем в гильдии.',
      'На ночном обходе слушаю реку. С последнего парома подают знак фонарём у самой воды.',
    ],
  },
}

export function isMittlaydWatch(role:string) {
  return role==='дозорный' || role==='дозорная' || role==='караульный'
}

export function watchGreeting(name:string, part:number) {
  return Object.values(posts).find(post=>post.name===name)?.lines[part]
}

export function addMittlaydWatch(b:Building,cast:Resident[]) {
  const post=posts[b.id]
  if (!post) return
  const c=Math.cos(b.yaw),s=Math.sin(b.yaw)
  const stop=(x:number,z:number,pause:number,yaw:number):NonNullable<Resident['route']>[number]=>{
    const dx=town.x+x-b.x,dz=town.z+z-b.z
    return [dx*c-dz*s,dx*s+dz*c,pause,yaw-b.yaw]
  }
  const [a,d,u,v]=post.path
  const route=[stop(a,d,9,post.facing),stop(u,v,5,post.facing+(a<0 ? 1.24 : -1.24))]
  const [x,z,,yaw]=route[0]
  cast.push({x,z,yaw,route,outside:true,role:post.role,info:{name:post.name,action:'Говорить',text:post.lines[1]}})
}
