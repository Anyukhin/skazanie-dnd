import type { Resident } from './interiors-layout'

type Address = { id:string; placeId:string; depth:number; kind?:string }
export type Hours = {open_minute:number; close_minute:number}
const trade:Hours = {open_minute:480,close_minute:1200}
const watch:Hours = {open_minute:360,close_minute:1200}
const relief:Hours = {open_minute:1200,close_minute:360}
const guests:Hours = {open_minute:1080,close_minute:120}

export function onDuty(hours:Hours|undefined,minute:number) {
  if (!hours) return true
  const {open_minute:start,close_minute:end}=hours
  return start<end ? minute>=start && minute<end : minute>=start || minute<end
}

export function shopOpen(b:{kind:string},minuteOfDay:number) {
  return b.kind==='tavern' || onDuty(trade,minuteOfDay)
}

// Вход в штаб, поручения и круглосуточное обслуживание не зависят от смены.
const permanent = new Set([
  'palace-0-resident-8','palace-0-resident-5','tower-5-resident-1',
  'temple-4-resident-1','shop-14-resident-2','tavern-3-resident-2',
])
const posts = new Map([
  ['palace-0-resident-7',['Стражник Эмиль','дозорный','Проверяю, заперты ли двери ратуши. Если ждёшь гонца, стой у фонаря.']],
  ['prison-2-resident-1',['Караульный Сивард','дозорный','Тихо сегодня. За стеной слышно, как надзиратель тасует карты.']],
  ['tower-5-resident-0',['Дозорная Альма','дозорная','До рассвета пропускаем пеших. Телеги ждут у подворья.']],
  ['tower-6-resident-0',['Дозорная Тильда','дозорная','Три фонаря на рейде. Лоцман ещё не спит.']],
])

type Guest = [name:string,role:string,text:string,x:number,z:number,yaw:number,toX?:number,toZ?:number]
const company:Record<string,Guest[]> = {
  'tavern-3':[
    ['Скрипачка Мира','проводница','Струну пока подтягиваю. Начну с той, под которую здесь стучат кружками.',-3.29,1.80,1.38],
    ['Боцман Эгиль','рыбак','Мира обещала сыграть наш походный марш. Надеюсь, половицы выдержат.',-1.20,1.57,-1.8],
    ['Служанка Лисбет','повариха','Две ухи к круглому столу, к камину ещё хлеба. Скажи, если захочешь добавки.',-2.48,-1.17,Math.PI,-1.39,-1.17],
    ['Картограф Реми','мельничный мастер','Весь день сушил карту у огня. Острова теперь в складках, хоть заново рисуй.',2.99,-.27,1.56],
    ['Шкипер Нанна','озёрная рыбачка','Уговорила Реми нанести на карту нашу отмель. Теперь осталось придумать ей имя.',4.88,-.27,-1.56],
    ['Костяшник Оттар','носильщик','У меня костяшки из яблони. Стук звонче, а раскололась всего одна.',2.76,2.74,Math.PI],
  ],
  'tavern-44':[
    ['Возница Освальд','горный проводник','Наконец-то можно вытянуть ноги. Кони едят, очередь за мной.',-3.66,.86,1.48],
    ['Певчая Юна','посыльная','Вечером здесь поют на три голоса. Четвёртый обычно доносится со двора.',-2.12,1.22,-1.7],
    ['Кухарка Эльна','лагерная повариха','Пирог ещё горячий. Сядь поближе, отрежу горбушку.',1.49,-1.68,.7,1.49,.28],
  ],
  'tavern-19':[
    ['Рыбачка Ханна','озёрная рыбачка','Заложила брошь за комнату. Утром сдам улов и выкуплю.',-1.76,-1.27,1.21],
    ['Лоцман Карл','рыбак','Брошь Ханны я ещё с ярмарки помню. Ракушка с жемчужиной.',.12,-1.67,-1.35],
    ['Посыльный Руди','следопыт','Дожидаюсь хозяина синего сундука. Со мной его собака никак не поладит.',3.77,1.34,-1.56,3.77,2.65],
  ],
  'tavern-30':[
    ['Купчиха Эрика','учётчица грузов','За столиком делим дорожные расходы. За постой мне платить, за овёс соседу.',-1.54,2.16,-1.76],
    ['Обозник Маркус','носильщик','Овёс подорожал, а Эрика про лишнюю лошадь забыла.',-2.03,1.03,-.33],
    ['Конюший Берг','горный проводник','Проверю ещё раз, закрыты ли ворота. На дворе гуляет ветер.',1.8,-1.6,-1.4,.15,-1.6],
  ],
}
const late = new Set(['Танцовщица Тора','Уличный музыкант Ян','Певица Сольвейг','Фонарщик Отто','Чистильщица фонарей Ида',
  'Матрос Бьерн','Шкипер Ларс','Гонец Олле','Привратник Арне','Возница','Разносчик Уле','Дозорная Сигне'])
const city = 'astohan-stormberg-'

// Дописываем новые места в конце списка, чтобы адрес всех прежних NPC сохранился.
export function eveningCast(b:Address,cast:Resident[]):Resident[] {
  if (b.placeId!=='astohan-stormberg') return []
  const lot=b.id.slice(city.length)
  const extra:Resident[]=[]
  cast.forEach((p,i)=>{
    const replacement=posts.get(lot+'-resident-'+i)
    if (!replacement) return
    const [name,role,text]=replacement
    extra.push({...p,role,info:{name,action:'Говорить',text}})
  })
  for (const [name,role,text,x,z,yaw,u,v] of company[lot]??[]) {
    const route:Resident['route']=[[x,z,6,yaw]]
    if (u!==undefined && v!==undefined) route.push([u,v,4,0])
    extra.push({x,z,yaw,role,route,outside:false,info:{name,action:'Говорить',text}})
  }
  return extra
}

export function residentHours(b:Address,p:Resident,i:number):Hours|undefined {
  if (b.placeId!=='astohan-stormberg'||!b.kind) return
  const lot=b.id.slice(city.length), key=lot+'-resident-'+i
  if (p.info.shop) return b.kind==='tavern'?undefined:trade
  if (posts.has(key)) return watch
  if ([...posts.values()].some(([name])=>name===p.info.name)) return relief
  if (company[lot]?.some(([name])=>name===p.info.name)) return guests
  if (!p.outside || permanent.has(key) || !/^(?:house|palace|temple|court|tower|forge|tavern|shop|hall|prison)-/.test(lot)) return
  if (late.has(p.info.name) || /дозорн|караульн/.test(p.role)) return
  const shift = (i*37 + lot.length*17)%90
  return {open_minute:360+shift,close_minute:1050+shift*2}
}

const opened = new Set<string>()
export function doorInUse(id:string) { return opened.has(id) }
export function resetDoors() { opened.clear() }
export function openDoor(id:string) { opened.add(id) }


// Промежуточные точки обхода стен и прилавков на пути от начала
// рабочего маршрута к двери. Ключ — участок и индекс в составе дома.
type Point = [number,number]
const detours:Record<string,Point[]> = {
  'palace-0-4':[[-4.01,18.86],[-3.52,18.37]],
  'palace-0-6':[[-3.58,18.58]],
  'palace-0-9':[[-6.75,9]],
  'palace-0-10':[[-5.5,8.5]],
  'tavern-3-4':[[-4.57,7.58],[-3.1,7.58]],
  'tavern-3-5':[[-1.67,7.06]],
  'tavern-3-6':[[-3.29,3.36]],
  'tavern-3-8':[[-.42,-1.17],[-.42,2.85]],
  'tavern-3-9':[[1.65,-.27]],
  'tavern-3-10':[[4.88,-.96],[1.60,-.96]],
  'tavern-3-11':[[1.70,3.34]],
  'temple-4-3':[[-1.61,9.04]],
  'temple-4-4':[[-1.58,9.03]],
  'shop-8-0':[[1.18,-0.56]],
  'forge-9-0':[[0.68,-0.56]],
  'forge-9-1':[[-1.35,5.56]],
  'shop-13-0':[[1.18,-0.56]],
  'shop-13-1':[[1.53,9.62]],
  'shop-13-3':[[-4.51,6.58],[-1.08,5.6]],
  'shop-14-0':[[0.68,-0.56]],
  'shop-15-0':[[1.18,-0.56]],
  'shop-15-3':[[1.05,9.52]],
  'shop-16-0':[[1.18,-0.56]],
  'house-17-0':[[-1.09,5.73]],
  'tavern-19-5':[[3.77,2.32],[3.28,2.81],[2.79,3.3]],
  'shop-24-0':[[1.18,-0.56]],
  'shop-24-1':[[-1.04,9.62]],
  'shop-24-2':[[-1.08,9.55]],
  'shop-24-3':[[1.01,9.52]],
  'shop-25-0':[[1.18,-0.56]],
  'shop-25-2':[[-1.52,9.52]],
  'shop-25-3':[[-3.51,5.98],[-2.04,5.98]],
  'shop-26-0':[[1.18,-0.56]],
  'shop-26-3':[[1.01,10.01]],
  'shop-27-0':[[1.18,-0.56]],
  'forge-34-0':[[1.18,-0.56]],
  'shop-37-0':[[0.68,-0.56]],
  'shop-37-1':[[5.01,3.65],[4.52,4.14]],
  'shop-37-2':[[4.92,-4.04],[4.92,3.8],[4.43,4.29]],
  'shop-38-0':[[1.18,-0.56]],
  'shop-38-3':[[-5.49,4.15],[-5,4.64],[-0.59,4.64]],
  'shop-38-4':[[-5.49,7.67],[-5,8.65],[-4.51,9.14],[-2.06,9.14]],
  'forge-43-0':[[0.68,-0.56]],
  'shop-45-0':[[1.18,-0.56]],
}

export function thresholdPath(b:Address,p:Resident,i:number):Point[] {
  const via=detours[b.id.slice(city.length)+'-'+i]??[]
  const side=p.outside?1:-1
  return [[p.x,p.z],...via,[0,b.depth/2+side],[0,b.depth/2-.95*side]]
}

export function routine(b:Address,p:Resident,i:number) {
  const hours=residentHours(b,p,i)
  if (!hours) return
  const path=thresholdPath(b,p,i)
  return {hours,path,index:i,initialYaw:p.yaw,initialPhase:0,present:false,hidden:true,travel:undefined as
    {points:Point[];at:number;delay:number;arriving:boolean}|undefined}
}

export type Scheduled = Resident & {shift?:ReturnType<typeof routine>;phase:number}

// Возвращаемся к началу по той же ломаной. Углы улиц нельзя срезать.
function backtrack(p:Resident):Point[] {
  const stops=p.route
  if (!stops || stops.length<3) return []
  for (let i=0;i<stops.length;i++) {
    const [x,z]=stops[i], [u,v]=stops[(i+1)%stops.length]
    if (Math.hypot(x-p.x,z-p.z)+Math.hypot(u-p.x,v-p.z)>Math.hypot(x-u,z-v)+.001) continue
    return i===stops.length-1 ? [] : stops.slice(1,i+1).reverse().map(([x,z])=>[x,z])
  }
  return []
}

export function changeShift(p:Scheduled,minute:number,animate:boolean) {
  const shift=p.shift
  if (!shift) return
  const arriving=onDuty(shift.hours,minute)
  if (shift.present===arriving) return
  shift.present=arriving
  if (!animate) {
    shift.hidden=!arriving
    shift.travel=undefined
    p.x=shift.path[0][0]
    p.z=shift.path[0][1]
    p.yaw=shift.initialYaw
    return
  }
  // Повторная смена времени на середине пути разворачивает человека там,
  // где он стоит, даже если вечер ещё не успел закончиться.
  if (shift.travel) {
    const {points,at}=shift.travel
    shift.travel={points:points.slice().reverse(),at:points.length-at,arriving,delay:0}
    return
  }
  const points=arriving ? shift.path.slice().reverse() : [[p.x,p.z] as Point,...backtrack(p),...shift.path]
  shift.initialPhase=arriving ? 0 : p.phase
  if (arriving) [p.x,p.z]=points[0]
  const delay=arriving ? .25+shift.index%6*.86 : shift.index%5*.38
  shift.travel={points,at:1,delay,arriving}
}

export function commute(p:Scheduled,b:Address,dt:number) {
  const shift=p.shift, travel=shift?.travel
  if (!shift || !travel) return false
  if (travel.delay>0) {
    travel.delay-=dt
    if (travel.arriving && travel.delay<.32) openDoor(b.id)
    return false
  }
  shift.hidden=false
  if (Math.hypot(p.x,p.z-b.depth/2)<2.1) openDoor(b.id)
  let step=dt*1.52
  while (travel.at<travel.points.length) {
    const [x,z]=travel.points[travel.at]
    const dx=x-p.x,dz=z-p.z,length=Math.hypot(dx,dz)
    if (length>step) {
      p.x+=dx*step/length
      p.z+=dz*step/length
      p.yaw=Math.atan2(dx,dz)
      p.phase+=dt
      return true
    }
    p.x=x
    p.z=z
    step-=length
    travel.at++
  }
  shift.hidden=!travel.arriving
  shift.travel=undefined
  if (travel.arriving) {
    p.phase=shift.initialPhase
    p.yaw=shift.initialYaw
  }
  return false
}

export function available(p:Scheduled) {
  return !p.shift || p.shift.present && !p.shift.travel
}
