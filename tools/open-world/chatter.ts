import { toWorld } from './world-space'
import { Vector3, type Camera } from 'three'
import { mittlaydExchanges } from './mittlayd-life'
import { harborExchanges } from './harbor-life'

type Speaker = { x: number; y: number; z: number; name: string; alarm?: string; exchanges?: Exchange[]; call?: Exchange }
type Exchange = [first: string, second: string, question: string, answer: string]
const exchanges: Exchange[] = [
  ...harborExchanges,
  ['Скрипачка Мира','Боцман Эгиль','Эгиль, сыграть ваш марш?', 'Только медленнее! Вчера я лавку сломал.'],
  ['Боцман Эгиль','Скрипачка Мира','А где твой смычок?', 'Под кружкой. Подними, только не пролей!'],
  ['Шкипер Нанна','Картограф Реми','Реми, отмель уже на карте?', 'Да. Как назовём? Наннин зуб?'],
  ['Служанка Лисбет','Матильда, хозяйка таверны','Матильда, ещё две ухи!', 'Забирай с огня, хлеб на стойке.'],
  ['Певчая Юна','Возница Освальд','Освальд, подхватишь припев?', 'Только дай откашляться с дороги.'],
  ['Рыбачка Ханна','Лоцман Карл','Помнишь мою брошь, Карл?', 'С жемчужиной! Я сам торговался за неё.'],
  ['Обозник Маркус','Купчиха Эрика','А овёс для серой кто оплатит?', 'Я. Ты в прошлый раз за всех платил.'],
  ['Стражник Эмиль','Звонарь Густав','Густав, есть вести с рейда?', 'На каждой мачте горит фонарь. Всё спокойно.'],
  ['Переписчица Лотта','Писец Олаф','Опять клякса на просьбе?','Это остров. Я лоцману карту черчу!'],
  ['Солильщица Эдда','Разносчик Уле','Уле, дно у корзины цело?','Теперь цело. Одну сельдь коту уступил.'],
  ['Привратник Арне','Обозница Мета','Мета, телеги все прошли?','Последняя у башни, ось смазывают.'],
  ['Стекольщик Витт','Певица Сольвейг','Скажи глашатаю, пусть потише!','Сам ему скажи. Я после урока оглохла.'],
  ['Танцовщица Тора','Уличный музыкант Ян','Ян, ещё куплет!','Дай хоть пальцы отогрею.'],
  ['Судомойка Ада','Ложечник Герт','Герт, ты ложку не забирал?','Ту, что у тебя из кармана торчит?'],
  ['Паломник Халль','Цветочница Лина','Белую можно взять?','Держи. У входа есть кувшин с водой.'],
  ['Мастер сетей Свен','Рыбак Кнут','Кнут, пуговица твоя?','А я грешил на прачку!'],
  ['Солеварка Агна','Грузчик Йост','Куда доски делись?','Подними мешок и сама погляди!'],
  ['Белошвейка Эльза','Красильщик Мортен','Мортен, руки вымыл?','Дважды. Давай я лучше издали посмотрю.'],
  ['Мельник Расмус','Пирожница Дагни','Тесто-то поднялось?','Едва крышу не снесло!'],
  ['Свечница Герда','Пасечник Асгер','Ещё воску привезёшь?','Как только пчёлы позволят.'],
  ['Ткач Рагнар','Прядильщица Енна','Пятый клубок нашёлся?','Кот сидит на нём. Попробуй отними.'],
  ['Конюшая Майя','Сеновоз Борк','Сена до ночи хватит?','Хватит, если коза дверь не откроет.'],
  ['Укладчик Вальтер','Мерщица Хильда','Сколько на парус отмерить?','Придержи край, я сама.'],
  ['Кузнец Бо','Угольщица Эва','Эва, всё унесла?','На щеках у тебя ещё горсть осталась.'],
  ['Лудильщик Фриц','Чеканщик Арвид','Краб уже готов?','Восемь ног есть, за клешни берусь.'],
  ['Сапожница Вера','Резчик Ульф','Ты опять за свистульки?','Последняя, честное слово!'],
  ['Каменщик Хельм','Носильщица Ливия','Ливия, тяжело?','Поменяемся корзинами, узнаешь!'],
  ['Стеклодув Альв','Чистильщица фонарей Ида','Ида, как новое стекло?','Вчера дважды головой стукнулась. Чистое!'],
  ['Бочар Бруно','Башмачница Роза','Новую подошву поставишь?','Сначала выкати кадку из дверей.'],
  ['Ключница Ирма','Гонец Олле','Олле, куда спешишь?','К воротам! Там смена скоро.'],
  ['Караульный Торд','Дозорная Хильде','Сколько телег насчитала?','Девять. Десятая пока у поворота.'],
  ['Водонос Нильс', 'Посыльная Инга', 'Инга! «Ласточку» видели?', 'На рейде стоит. Брат твой жив-здоров.'],
  ['Водоноска Фрида', 'Водонос Нильс', 'Нильс, ведро через край льётся!', 'Загляделся. Давай твоё подставлю.'],
  ['Водонос Нильс', 'Водоноска Фрида', 'Кому несёшь, Фрида?', 'Пекарю. Уже вторую печь растопил.'],
  ['Городская дозорная', 'Звонарь Густав', 'Сколько раз бить будешь?', 'Три, как лоцман сойдёт на берег.'],
  ['Звонарь Густав', 'Городская дозорная', 'С причала ещё не махали?', 'Пока белый флаг висит, жди.'],
  ['Бондарь Ганс', 'Глашатай', 'Сосед-то мой уже в зале?', 'И сосед, и бочка. Тебя одного ждём.'],
  ['Юнга', 'Посудомойка Минна', 'Минна, кота не видала?', 'Под скамьёй глянь. Там хвост торчал.'],
  ['Посудомойка Минна', 'Юнга', 'На борт когда возвращаешься?', 'Как кота поймаю. Приказ капитана!'],
  ['Рулевой Эрик', 'Смотрительница храма', 'Веточка розмарина осталась?', 'Держи две. Вторую матери отнесёшь.'],
  ['Угольщик Матс', 'Подмастерье', 'Куда сухой уголь сложить?', 'У двери, Матс. Я сам дальше занесу.'],
  ['Травница', 'Сборщик трав Руф', 'Руф, вереск уже цветёт?', 'На южном склоне. Полную сумку набрал.'],
  ['Ученик Леон', 'Матрос Йорн', 'Бороду покороче, господин?', 'Только концы! А то мать не узнает.'],
  ['Возница', 'Конюх Фальк', 'Гнедая поела?', 'Всё до зёрнышка. Ещё и яблоко стащила.'],
  ['Повариха из «Медного якоря»', 'Рыбачка Лисса', 'Лисса, камбалу оставила?', 'С красной ниткой бери. Твоя!'],
  ['Парусный мастер', 'Ткачиха Берта', 'Холст на заплату найдётся?', 'Бери с края. Тут двойная нить.'],
  ['Приёмщица улова', 'Старик Брин', 'Брин, корзину заберёшь?', 'Дай воде стечь, я пока сеть сверну.'],
  ['Пекарь', 'Садовница Руна', 'Руна, что у тебя в корзине?', 'Сливы. Сегодня пироги печёшь?'],
]

type Bounds=Pick<DOMRect,'left'|'right'|'top'|'bottom'>

function occupied() {
  const boxes:Bounds[]=[]
  function collect(root:Document,selector:string,offset?:DOMRect) {
    for(const node of root.querySelectorAll?.(selector)??[]) {
      const r=node.getBoundingClientRect()
      if(!r.width||!r.height)continue
      const x=offset?.left??0,y=offset?.top??0
      boxes.push({left:r.left-x,right:r.right-x,top:r.top-y,bottom:r.bottom-y})
    }
  }
  collect(document,'.pin:not([hidden]),[data-highlight],.world-radar:not([hidden]),.board3d-floating-result')
  // Инициатива и портреты отряда лежат поверх окна прогулки в основной игре.
  const frame=document.defaultView?.frameElement
  if(frame)collect(frame.ownerDocument,'.initiative-ribbon,.world-party-rail,.hero-health,.combat-hotbar',frame.getBoundingClientRect())
  return boxes
}

// Сначала над головой, затем над ближайшим именем или рядом с ним.
// Не переносим фразу к другому концу площади, если места совсем нет.
export function speechPosition(x:number,y:number,w:number,h:number,width:number,height:number,boxes:Bounds[]) {
  const half=w/2,gap=6
  const clamp=(u:number)=>Math.round(Math.max(half+8,Math.min(width-half-8,u)))
  const base=clamp(x),bottom=Math.min(height-8,Math.round(y))
  const xs=new Set([base]),ys=new Set([bottom])
  for(const b of boxes) {
    if(b.bottom<bottom-h-100||b.top>bottom+gap||b.left>base+w+gap||b.right<base-w-gap)continue
    ys.add(Math.floor(b.top-gap))
    xs.add(clamp(Math.floor(b.left-half-gap)))
    xs.add(clamp(Math.ceil(b.right+half+gap)))
  }
  let best: {x:number;y:number}|undefined,score=Infinity
  for(const v of ys)for(const u of xs) {
    if(v<h+6||bottom-v>100||Math.abs(u-x)>half+18||u+half>width-6)continue
    const cost=Math.abs(u-base)+bottom-v
    if(cost>=score||boxes.some(b=>u-half<b.right+gap&&u+half>b.left-gap&&v-h<b.bottom+gap&&v>b.top-gap))continue
    best={x:u,y:v}
    score=cost
  }
  return best
}

// Одна реплика на экране. Ответ следует над головой второго собеседника.
export function createChatter() {
  const subtitle = document.createElement('div')
  subtitle.hidden = true
  Object.assign(subtitle.style, {
    position: 'fixed', left: '0', top: '0', pointerEvents: 'none',
    width: 'max-content', maxWidth: 'min(265px, 72vw)', textAlign: 'center',
    font: '500 clamp(15px, 1.1vw, 18px)/1.2 book, Georgia, serif',
    color: '#fff5db', textShadow: '0 1px 3px #100b05', padding: '4px 11px 6px',
    background: 'linear-gradient(90deg, transparent, #191109bc 7%, #191109bc 93%, transparent)',
  })
  document.body.append(subtitle)
  const point = new Vector3()
  let time = 0, start = 0, next = 0
  const inn=mittlaydExchanges(780,undefined)
  let current: Exchange | undefined
  const cooldown = new Map<Exchange, number>()

  return function update(dt: number, camera: Camera, speakers: Speaker[]) {
    time += dt
    if(subtitle.dataset?.streetAlarm)delete subtitle.dataset.streetAlarm
    if (!speakers.length) {
      current = undefined
      subtitle.hidden = true
      return
    }
    const visible = new Map<string, Speaker>()
    let alarm: Speaker | undefined
    for (const speaker of speakers) {
      const [x,z]=toWorld(speaker.x,speaker.z)
      const p={...speaker,x,z}
      point.set(p.x, p.y + .15, p.z).project(camera)
      if (point.z < -1 || point.z > 1 || Math.abs(point.x) > .94 || point.y > (p.alarm ? .79 : .65) || point.y < (p.alarm ? -.69 : -.55)) continue
      if (p.alarm && !alarm) alarm=p
      // У двух носильщиков одно имя. Оставляем того, кто окликнул героя рядом.
      if (!visible.get(p.name)?.call) visible.set(p.name, p)
    }
    if (alarm) {
      current=undefined
      next=time+1.8
      show(alarm,alarm.alarm!,1)
      return
    }
    const local=visible.get('Фема')?.exchanges ?? inn
    const duration=(pair:Exchange)=>pair[0]===pair[1] ? 3.25 : 6.8
    if (current && (time-start>=duration(current) || !visible.has(current[0]) || !visible.has(current[1])
      || (!exchanges.includes(current) && !local.includes(current) && visible.get(current[0])?.call!==current))) {
      current = undefined
      next = time + 1.8
    }
    if (!current && time >= next) {
      let best = Infinity
      for (const p of visible.values()) {
        if (!p.call || (cooldown.get(p.call) ?? 0)>time) continue
        const distance=point.set(p.x,p.y,p.z).distanceToSquared(camera.position)
        if (distance<best) { best=distance; current=p.call }
      }
      for (const pair of (visible.has('Фема') ? [...local,...exchanges] : exchanges)) {
        if ((cooldown.get(pair) ?? 0) > time) continue
        const a = visible.get(pair[0]), b = visible.get(pair[1])
        if (!a || !b || Math.hypot(a.x - b.x, a.z - b.z) > (local.includes(pair) ? 6.3 : 5.6)) continue
        const distance = point.set(a.x, a.y, a.z).distanceToSquared(camera.position)
        if (distance < best) { best = distance; current = pair }
      }
      if (current) {
        start = time
        cooldown.set(current, time + 48)
      }
    }
    if (!current) { subtitle.hidden = true; return }
    const elapsed = time - start
    const reply = elapsed >= 3.25
    const line = current[reply ? 3 : 2]
    const speaker = visible.get(current[reply ? 1 : 0])!
    show(speaker,line,Math.min(1, (reply ? elapsed - 3.25 : elapsed) * 5, ((reply ? 6.8 : 3.25) - elapsed) * 5))

    function show(speaker:Speaker,line:string,opacity:number) {
      point.set(speaker.x, speaker.y + .15, speaker.z).project(camera)
      if (subtitle.textContent !== line) subtitle.textContent = line
      subtitle.hidden = false
      const pos=speechPosition((point.x+1)*innerWidth/2,(1-point.y)*innerHeight/2,
        subtitle.offsetWidth,subtitle.offsetHeight??28,innerWidth,innerHeight,occupied())
      if(!pos){subtitle.hidden=true;return}
      if(speaker.alarm)subtitle.dataset.streetAlarm=speaker.name
      subtitle.style.transform = `translate(${pos.x}px,${pos.y}px) translate(-50%,-100%)`
      subtitle.style.opacity = String(opacity)
    }
  }
}
