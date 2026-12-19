import type { Building } from './buildings'
import type { Interaction, Prop, Resident } from './interiors-layout'

// Координаты внутри зала. Вход с запада находится у (0, 5), лестница
// занимает левую стену до x = -3.73. Нижний проход к ней идёт вдоль z = 4.
export function copperAnchor(b:Building, props:Prop[], cast:Resident[]) {
  const inspect=(name:string,text:string):Interaction=>({name,text,action:'Осмотреть'})
  const read=(name:string,text:string):Interaction=>({name,text,action:'Читать'})
  function place(key:string,x:number,z:number,w:number,h:number,d:number,turn=0,y=0,info?:Interaction) {
    // Старое сохранение могло оставить героя в точке новой мебели.
    props.push({key,x,z,w,h,d,turn,y,info,...(y===0 ? {relocated:true} : {})})
  }
  const ceiling=3.75
  function wall(x:number,z:number,length:number,turn=0,y=0) {
    place('copper_wall',x,z,length,ceiling-y,.16,turn,y)
  }
  // Дверь кухни от x=1.50 до 2.80. Створка кладовой от z=-3.25 до -2.13.
  // Над обоими проёмами перемычка, проходимость определяет сама дверь.
  wall(1.10,-3.04,3.54,1)
  wall(1.34,-1.35,.32)
  wall(2.15,-1.35,1.30,0,2.25)
  wall(4.30,-1.35,3)
  wall(3.98,-4.03,1.56,1)
  wall(3.98,-2.69,1.12,1,2.25)
  wall(3.98,-1.78,.70,1)

  // За стойкой по правую руку от хозяйки остаётся проход шириной 87 см.
  const top=1.03
  place('copper_bar',-1.65,-2.27,3.60,top,.96)
  place('copper_backbar',-1.65,-4.43,3.66,2.30,.52)
  place('sk_cutting_board',-2.85,-2.24,.63,.055,.40,0,top)
  place('sk_cheese_wheel',-2.86,-2.24,.37,.15,.32,0,top+.055)
  place('sk_jug',-2.19,-2.37,.30,.40,.28,0,top)
  place('mug',-1.84,-2.08,.21,.21,.17,0,top)
  place('mug',-1.56,-2.12,.21,.21,.17,1,top)
  place('extra_coin_pouch',-1.01,-2.44,.24,.14,.19,0,top)
  place('book_5',-.56,-2.16,.39,.085,.46,0,top,read('Книга долгов',
    'Портовый писец задолжал за семь обедов. Восьмой зачёркнут. Рядом другим почерком выведено «Сегодня он мыл посуду».'))
  place('candle_stick_triple',-.17,-2.46,.36,.38,.16,0,top)
  place('sk_broom',.87,-3.69,.25,1.31,.21)
  place('barrel',.55,-4.27,.64,.91,.64)
  place('bottle_1',.55,-4.27,.15,.32,.15,0,.91)

  // После поворота двери к левой стене прямой путь к плите и в кладовую свободен.
  place('detail_kitchen_stove',1.91,-4.15,1.30,1.48,1.04,0,0,inspect('Плита Матильды',
    'В медном котле тихо булькает уха. Черпак висит на гвозде, чтобы за ним не тянуться через огонь.'))
  place('sk_table_royal',3.24,-4.21,1.18,.88,.86)
  place('sk_cutting_board',3.06,-4.18,.55,.055,.37,0,.88)
  place('sk_bread_loaf',3.07,-4.18,.41,.17,.24,0,.935)
  place('sk_washbasin',3.57,-4.28,.39,.21,.37,0,.88)
  place('sk_basket',3.46,-1.84,.59,.42,.53)
  place('shelf_small_bottles',4.90,-4.49,1.41,1.98,.49)
  place('barrel_apples',5.31,-3.80,.69,.85,.67,0,0,inspect('Северные яблоки',
    'К яблокам привязана бирка с ценой за бочку. На обороте Матильда записала, сколько из них выходит пирогов.'))
  place('crate_wooden',5.36,-1.85,.61,.49,.59)
  place('farm_crate_carrot',5.36,-1.85,.51,.31,.48,0,.49)
  place('sk_basket',4.56,-1.77,.56,.45,.49)

  function supper(x:number,z:number,fish:boolean) {
    const y=.78
    place('sk_table_round',x,z,1.4,y,1.4,0,0,inspect(fish?'Уха с причала':'Ужин музыкантов',
      fish?'На краю миски блестит серебряная чешуйка. Уху сдобрили укропом и щепотью крупной соли.':
        'Ломоть хлеба придерживает свёрнутый лист нот. На полях углём нарисована чайка.'))
    place('sk_bowl_stew',x-.32,z+.12,.34,.13,.34,0,y)
    place('table_spoon',x-.08,z+.23,.06,.025,.27,0,y)
    place('table_plate',x+.27,z-.14,.39,.045,.39,0,y)
    place('sk_bread_loaf',x+.28,z-.14,.34,.14,.19,1,y+.045)
    place('mug',x+.3,z+.29,.20,.205,.17,1,y)
    place('candle_stick_triple',x-.21,z-.36,.36,.34,.17,0,y)
  }
  supper(-2.27,1.57,false)
  supper(3.17,1.56,true)
  place('stool',-2.27,.49,.46,.47,.46)
  place('stool',-2.27,2.67,.46,.47,.46)
  place('stool',4.30,1.56,.46,.47,.46)
  place('sk_table_small',3.95,-.22,.86,.77,.86)
  place('sk_dice_cup',4.13,-.25,.25,.26,.23,0,.77,inspect('Игральные кости',
    'На одной из костей вместо единицы выжжен маленький якорь.'))
  place('mug',3.75,-.10,.19,.20,.16,0,.77)
  place('copper_hearth',5.23,1.75,2.05,2.46,.98,-1)
  place('sk_lute',5.31,3.12,.46,1.12,.24,-1,0,inspect('Лютня у камина',
    'На грифе привязана красная лента. «Играй, если умеешь. Если не умеешь, спой».'))
  place('detail_coat_rack',4.35,4.27,1.58,1.88,.74,2)
  place('detail_notice_board',2.24,4.55,1.72,1.66,.25,2)
  for (const x of [-1.62,3.05]) place('copper_chandelier',x,1.12,1.15,.68,1.15,0,ceiling-.68)

  // Первые два места в каталоге сохраняют прежние роли, координаты и ID.
  cast.push({
    x:-1.35,z:-3.31,yaw:0,outside:false,role:'кухарка постоялого двора',
    info:{name:'Матильда, хозяйка таверны',action:'Говорить',shop:b.id,
      text:'Садитесь у огня. Всё, что осталось от обеда, в котле. Хлеб берите сами.'},
  },{
    x:2.35,z:.72,yaw:-1,outside:false,role:'рыбак',
    info:{name:'Постоялец',action:'Говорить',text:'С моря сегодня тянет туманом. Пожалуй, пережду до утра.'},
  })
}
