import type { Building } from './buildings'
import type { Interaction, Prop } from './interiors-layout'

type Rect = {x:number; z:number; rx:number; rz:number}
export type Seat = {x:number; y:number; z:number; yaw:number; width:number; nearby:Rect[]}

// Проекция на длинную ось лавки. Садимся с той стороны, с которой пришли.
// Проход к сиденью и место для ног должны оставаться свободными.
export function nearestSeat(seat:Seat,x:number,z:number) {
  const c=Math.cos(seat.yaw),s=Math.sin(seat.yaw)
  const lateral=(x-seat.x)*c-(z-seat.z)*s
  const front=(x-seat.x)*s+(z-seat.z)*c
  const offset=Math.max(-seat.width/2+.34,Math.min(seat.width/2-.34,lateral))
  const u=seat.x+c*offset,v=seat.z-s*offset
  if(Math.abs(front)<.43 || Math.hypot(u-x,v-z)>1.24) return null
  for(let i=0;i<8;i++){
    const a=u+(x-u)*i/8,b=v+(z-v)*i/8
    if(seat.nearby.some(p=>Math.abs(a-p.x)<p.rx+.21 && Math.abs(b-p.z)<p.rz+.21)) return null
  }
  return {x:u,y:seat.y,z:v,yaw:seat.yaw+(front<0?Math.PI:0)}
}

const craft: Record<string,[string,string]> = {
  detail_bell_frame:['Сигнальный колокол','На балке вырезаны три чёрточки. Рядом почерком звонаря выведено «Лоцман на причале. Оставить проход для лодок».'],
  detail_quench_tub:['Кузнечная кадка','В воде плавают чёрные чешуйки окалины. На ободе от щипцов остались две выемки.'],
  detail_sawhorse:['Столярные козлы','Под поперечиной застрял длинный завиток сосновой стружки. Кто-то вымерял здесь доски по одному лекалу.'],
  detail_fishing_nets:['Сети на просушке','Заплата из красной нити стягивает сразу четыре ячейки. К краю привязаны лёгкие пробковые поплавки.'],
  extra_cargo_sled:['Грузовая волокуша','У полозьев тёмные от смолы носы. Портовые грузчики тянут такие волокуши по мокрым доскам вдвоём.'],
  detail_sail_bundle:['Свёрток парусины','Плотное полотно с обеих сторон перехвачено тросом. На кромке виден вышитый якорь портовой мастерской.'],
  detail_rowboat:['Шлюпка','По левому борту ещё липнет краска. Оба весла привязаны к банкам кожаными ремешками.'],
  detail_scales_table:['Весы','На малой гире выбито клеймо ратуши. Рядом лежит медная пластинка для проверки равновесия чаш.'],
  anvil_log:['Наковальня','На колоде мелом нарисован обод колеса. Рядом подкова с меткой обозного двора.'],
  workbench_drawers:['Верстак мастера','По краю тянется ряд насечек. Каждая десятая отмечена медным гвоздиком.'],
  detail_globe:['Лоцманский глобус','Бечёвкой проложен путь вдоль побережья. У каждого порта на ней завязан узел.'],
}

const continuation:Record<string,string[]> = {
  'Журнал прибытий':[
    'На следующем листе помета лоцмана. «После шторма у старой косы два мелких места. Свежие промеры вклеил в карту на большом столе».',
    'Под записью приписка писаря. «Капитанам перед выходом сверять глубины в ратуше. Чернильницу со стола больше не уносить».',
  ],
  'Протокол слушания':['К решению подшит клочок бумаги. «Дно менял Ганс, обручи подогнал его сосед. Плату за починку разделить поровну».'],
  'Журнал караула':['Вечерняя смена. «Ложку вернули. Теперь кухарь просит разыскать седьмую миску».'],
  'Памятная книга':['Список тех, кто чинил крышу. Вместо последней подписи — отпечаток крошечной ладони и дата следующего лета.'],
  'Книга долгов':['На обороте рыбьей чешуёй приклеена расписка. «Писец обязуется переписать меню, если хозяин вычеркнет из него вчерашнюю уху».'],
  'Таможенная книга':['Внизу листа подшита бирка с потёртым номером. На ней сохранилась только вторая печать.'],
}

export function describeProps(b:Building,props:Prop[],outside:boolean) {
  if(b.placeId!=='astohan-stormberg') return
  const c=Math.cos(b.yaw),s=Math.sin(b.yaw)
  function world(p:Prop) {
    return {x:b.x+c*p.x+s*p.z,z:b.z-s*p.x+c*p.z}
  }
  for(const p of props) {
    if(p.key==='detail_fountain') {
      p.info={name:'Фонтан у ратуши',action:'Набрать воду',fountain:true,
        text:'Из медной трубки бежит холодная питьевая вода. На каменном бортике есть выемка под горлышко бурдюка.'}
    } else if(p.key==='bench' && outside && !p.info) {
      const {x,z}=world(p)
      const nearby:Rect[]=[]
      for(const q of props) {
        if(p===q || q.y>1.3 || Math.hypot(p.x-q.x,p.z-q.z)>5) continue
        const turned=(Math.round(b.yaw*2/Math.PI)+q.turn)%2
        nearby.push({...world(q),rx:(turned?q.d:q.w)/2,rz:(turned?q.w:q.d)/2})
      }
      p.info={name:'Скамья',action:'Присесть',text:'Отсюда хорошо видна улица.',
        seat:{x,y:b.y+p.y+p.h,z,yaw:b.yaw+p.turn*Math.PI/2,width:p.w,nearby}}
    } else if(p.key==='detail_notice_board') {
      if(b.kind==='tavern') {
        p.info={name:'Объявления у входа',action:'Читать',text:'Для постояльцев. Ключи от комнат оставляйте у стойки. В конюшне их уже дважды принимали за чаевые.',
          pages:['От возчиков. «Едем к озеру по южному тракту. Тяжёлые сундуки отдавайте с вечера, утром на телегах места не будет».']}
      } else if(p.info) {
        p.info.action='Читать'
        p.info.pages=outside ? [
          'От портовой стражи. «Кто ищет работы, поднимайтесь через Каменную слободу к замку. У входа в штаб спросите Берна или Ингу».',
          'О воде. «Бурдюки наполняйте у фонтана слева от ратуши. Пустую тару продают в Соляной лавке и у кожевника».',
        ] : ['Распорядок гавани. «Суда с тканями разгружать на северном молу. Полотна сдать на склад у весов, парусину — в ангар по соседству».']
      }
    } else if(!p.info && p.key==='detail_scroll_rack' && b.model==='Crown') {
      p.info=p.x<0 ? {name:'Опись архива',action:'Читать',text:'Карты гавани хранятся по годам. Промеры после зимнего шторма ещё сохнут у окна.'}
        : {name:'Лоцманские записи',action:'Читать',text:'Три коротких удара колокола означают, что лоцман на месте. До его сигнала грузовые лодки ждут у малого мола.'}
    } else if(!p.info && craft[p.key]) {
      const [name,text]=craft[p.key]
      p.info={name,text,action:'Осмотреть'}
    }
    const info:Interaction|undefined=p.info
    if(info?.action==='Читать' && continuation[info.name]) info.pages=continuation[info.name]
  }
}
