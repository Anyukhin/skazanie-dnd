import {buildings,inside,type Building} from './buildings'
import {places,type Place} from './world'
import {detour,type P} from './navigation'
import {harborAt} from './harbor'
import {stormbergPaving} from './terrain-paving'
import {docks,haulDocks} from './ferry-trip'

const city=places.find(p=>p.id==='astohan-stormberg')!
const addresses=buildings.filter(b=>b.placeId===city.id)
export const haulGoal:Place={id:'mittlayd-haul',name:'Грузовая пристань Митглайда',x:haulDocks.upstream.x,z:haulDocks.upstream.z,radius:2,
  summary:'От площади идите к реке, потом налево вдоль берега. У грузовой пристани берут рожь для Низовой пристани за поворотом реки. За накладной зайдите к Герду на мельницу.'}
export const lowerWharf:Place={id:'mittlayd-lower-wharf',name:'Низовая пристань',x:haulDocks.downstream.x,z:haulDocks.downstream.z,radius:2,
  summary:'У сходней проверяют накладные и принимают груз. Здесь же лодка до Митглайда.'}
export const portageGoal:Place={id:'mittlayd-portage',name:'Волок',x:haulDocks.portage.x,z:haulDocks.portage.z,radius:2,
  summary:'От Низовой пристани идите вдоль реки мимо моста. За ним ждёт вторая лодка до Ивового Брода.'}
export const willowPier:Place={id:'willow-pier',name:'Причал Ивового Брода',x:haulDocks.willow.x,z:haulDocks.willow.z,radius:2,
  summary:'От амбара идите на юго-восток к воде. Лодка вернёт вас к волоку.'}
export const receiverGoal:Place={id:'willow-receiver',name:'Стол Ренаты',x:618,z:986.5,radius:2,
  summary:'От причала поднимайтесь к Хлебному амбару. Рената принимает мешки за столом перед входом.'}
export const scalesGoal:Place={id:'willow-scales',name:'Весы у Весовой',x:606.5,z:990,radius:2,
  summary:'От амбара идите на запад. Весы стоят на улице у Весовой.'}
export const ferryGoal:Place={id:'mittlayd-ferry',name:'Южный причал переправы',x:docks.south.x,z:docks.south.z,radius:2,
  summary:'Идите от площади на север, к реке. На нашем берегу ищите причал Ларса. Подойдите к настилу и позовите паромщика.'}
export const portGoal:Place={id:'stormberg-harbour',name:'Торговая гавань',x:1202,z:186,radius:2,
  summary:'Идите через рыбные ряды к морю. Спуститесь на настил и сверните налево. На втором широком причале видны мачты обоих кораблей.'}
export const citadelGoal:Place={id:'stormberg-citadel',name:'Цитадель портовой стражи',x:1004,z:128,radius:2,
  summary:'Идите через суконный рынок к западным воротам. У башни поверните на север, затем по Каменной слободе налево. На холм ведёт мощёный подъём к арке.'}
export function upperWard(x:number,z:number){
  return x>=974&&x<=1053&&z>=86&&z<202
}
const directions:[RegExp,RegExp,string][]=[
  [/алхим|зель|противояд|травник|аптек|вереск/i,/Алхимическая/,'Ступайте от площади к югу. На первом перекрёстке поверните налево. По левой руке будет вывеска «Вереск».'],
  [/цирюль|парикмах|пострич|брить/i,/Цирюльня/,'У западного края площади ищите «Медный гребень». Вход обращён к площади.'],
  [/кузн|ковал|починить доспех/i,/Городская кузница/,'К юго-западу от ратуши, сразу за домом глашатая. Обойдите кузницу с юга.'],
  [/ночлег|остановиться|переночевать|постоял/i,/Три чайки/,'«Три чайки» у северной окраины, рядом с таможней. До воды оттуда рукой подать.'],
  [/трактир|таверн|пивн|перекус|поесть/i,/Медный якорь/,'«Медный якорь» стоит на восточной стороне площади. Идите на запах жареной рыбы.'],
  [/ратуш|писар|лоцман|городск.*совет/i,/Ратуша/,'На северной стороне площади, прямо под большими часами. Там спросите лоцмана.'],
  [/храм|помол|священ/i,/Храм моряков/,'К востоку от площади, по соседству с «Медным якорем». Ищите бирюзовую крышу.'],
  [/хлеб|пекар/i,/Хлебный ряд/,'По западной улице до суконного рынка. Хлебный ряд слева.'],
  [/рыбн|свеж.*рыб/i,/Рыбный ряд/,'От площади к морю. До дозорной башни слева увидите рыбные ряды.'],
  [/суд(?:а|у|е|ом|\s|\?|$)|судь[еия]/i,/Городской суд/,'Смотрите на часы ратуши. Слева от неё городской суд.'],
]
export function outsideDoor(b:Building,d=2.2):P{
  return [b.x+Math.sin(b.yaw)*(b.depth/2+d),b.z+Math.cos(b.yaw)*(b.depth/2+d)]
}
export function localDestination(line:string,location:string):Place|undefined{
  const directionsAsked=/где|подскажи|покажи|отыскать|найти|пройти|дойти|попасть|дорог[ауеи]|путь|ищу|куда|к кому|добраться|нужен|нужна/iu.test(line)
  if(location==='astohan-willow-ford'&&directionsAsked){
    if(/ренат|при[её]мщ|амбар/iu.test(line))return receiverGoal
    if(/вес[аыоу]|гир[ияе]/iu.test(line))return scalesGoal
    if(/лодк|паром|причал|пристан|волок|митглайд/iu.test(line))return willowPier
  }
  if(location==='astohan-mittlayd'){
    if((directionsAsked||/как (?:мне |нам )?(?:к |на )/iu.test(line))&&/грузов|низов[аоуы]|барж|дальн\S* рейс|ивов\S* брод|волок/iu.test(line))return haulGoal
    if(/переправ|паром|причал|пристан[ьи]|ларс/iu.test(line)
      &&(directionsAsked||/как (?:мне |нам )?(?:к |на |переправиться)/iu.test(line)))return ferryGoal
    if(!directionsAsked)return
    const routes:[RegExp,RegExp,string][]=[
      [/мельниц|мельник|герд|хольт|помол/iu,/Мельница/,'От площади идите на северо-запад, к крыльям мельницы. Герд у жерновов.'],
      [/фем|йост|ночлег|поесть|переночевать|постоял|трактир|таверн/iu,/Жернова/,'«Жернова и весла» на северной стороне площади. Фема за стойкой, Йост у стола справа.'],
      [/гильди|лодочни/iu,/Гильдия/,'Гильдия лодочников на южной стороне площади.'],
      [/мук[ауи]|мучн/iu,/Мучная/,'Мучная лавка к юго-западу от площади, у дороги к мельнику.'],
      [/кузн|эрнст/iu,/Кузница/,'Кузница у переправы к востоку от площади.'],
    ]
    const found=routes.find(([match])=>match.test(line))
    const b=found&&buildings.find(lot=>lot.placeId===location&&found[1].test(lot.name))
    if(!found||!b)return
    const [x,z]=outsideDoor(b)
    return {id:b.id,name:b.name,x,z,radius:2,summary:found[2]}
  }
  if(location!==city.id||!directionsAsked)return
  if(/замок|замк[ауе]|крепост|цитадел|слобод|бастион/iu.test(line))return citadelGoal
  if(/галеон|корабл|парусник|торгов.*порт|больш.*порт|гаван|матрос|моряк/iu.test(line))return portGoal
  const known=directions.find(([pattern])=>pattern.test(line))
  if(known){
    const b=addresses.find(a=>known[1].test(a.name))
    if(!b)return
    const [x,z]=outsideDoor(b)
    return {id:b.id,name:b.name,x,z,radius:2,summary:known[2]}
  }
  if(/пристан|причал|гаван|к порту|порт[ау ]|лодк/iu.test(line)){
    return {id:'stormberg-pier',name:'Рыбная пристань',x:1215,z:216,radius:2,summary:'Встаньте лицом к часам ратуши и поверните направо. Идите между рыбными рядами, мимо башни и вниз по настилу.'}
  }
}

export function quarter(x:number,z:number){
  const u=x-city.x,v=z-city.z
  if(harborAt(x,z))return z>=214?'Рыбная пристань':x<1199?'Таможенные склады':z<168?'Северный мол':z<191?'Торговая гавань':'Малая набережная'
  if(upperWard(x,z))return z<142?'Крепостной двор':z<=172&&x<1020?'Замковый подъём':'Каменная слобода'
  if(Math.hypot(u,v)>city.radius)return
  if(Math.abs(u)<16&&Math.abs(v)<15)return 'Ратушная площадь'
  if(v< -34)return 'Северная слобода'
  if(v>49)return 'Южный тракт'
  if(v>16)return 'Квартал ремесленников'
  if(u>29)return 'Рыбные ряды'
  if(u< -29)return 'Суконный рынок'
  if(v< -12)return 'Судебный двор'
}

// Отдельно проходим порог, затем ищем путь с приоритетом улиц.
// Герой не пройдёт насквозь чужой дом ради сокращения пути.
export function cityPath(start:P,target:Place,blocked:(x:number,z:number)=>boolean):P[]|null{
  const b=inside(...start),end:P=[target.x,target.z]
  const door=b?outsideDoor(b,1.35):start
  const exit=b?detour(start,door,blocked):[]
  if(!exit)return null
  const limit=(x:number,z:number)=>blocked(x,z)||!!inside(x,z)
  // При пересечении южной стены подходим к воротам по центру тракта.
  // Иначе длинный диагональный участок цепляет створки домов по краям.
  if((door[1]<270&&end[1]>296)||(end[1]<270&&door[1]>296)){
    const gate:P[]=[[1104,266],[1104,297]]
    if(door[1]>end[1])gate.reverse()
    const path=[...exit]
    let from=door
    for(const to of [...gate,end]){
      const leg=detour(from,to,limit)
      if(!leg)return null
      path.push(...leg)
      from=to
    }
    return path
  }
  if(target.id===citadelGoal.id||upperWard(...door)){
    const spine:P[]=[[1045,216],[1045,183],[1004,183],[1004,128]]
    const up=target.id===citadelGoal.id
    const ix=door[1]<173&&door[0]<1020?3:door[0]<1024?2:1
    const steps:P[]=up?(upperWard(...door)?spine.slice(ix):spine):[...spine.slice(0,ix).reverse(),end]
    const path=[...exit]
    let from=door
    for(const to of steps){
      if(Math.hypot(to[0]-from[0],to[1]-from[1])<.25)continue
      const leg=detour(from,to,limit)
      if(!leg)return null
      path.push(...leg);from=to
    }
    return path
  }
  const street=(x:number,z:number)=>limit(x,z)||(!harborAt(x,z)&&stormbergPaving(x-city.x,z-city.z)<-.4)
  // Входим на наклонный трап с торца. Боковая кромка над берегом
  // проходима только вдоль досок, особенно на последнем метре спуска.
  if((harborAt(...end)&&door[0]<1198)||(harborAt(...door)&&end[0]<1178)){
    const steps:P[]=[door]
    if(end[0]<1178){
      if(door[0]>1202||door[1]<214)steps.push([1202,216])
      steps.push([1176,216])
    }else{
      if(door[0]<1178)steps.push([1176,216])
      steps.push([1202,216])
    }
    steps.push(end)
    const path=[...exit]
    for(let i=1;i<steps.length;i++){
      const leg=detour(steps[i-1],steps[i],limit)
      if(!leg)return null
      path.push(...leg)
    }
    return path
  }
  const road=!street(...door)&&!street(...end)?detour(door,end,street):null
  const route=road??detour(door,end,limit)
  if(!route)return null
  const points=[...exit,...route]
  if(!points.length)return null
  return points
}
