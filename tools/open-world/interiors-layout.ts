import { willowRoom } from './willow-rooms'
import { mittlaydRoom } from './mittlayd-rooms'
import { addMittlaydWatch } from './mittlayd-watch'
import { mittlaydLife } from './mittlayd-life'
import { furnishMill } from './mittlayd-mill'
import { mittlaydInn } from './mittlayd-inn'
import { copperAnchor } from './copper-anchor'
import { enrichHall } from './town-hall-layout'
import { describeProps, type Seat } from './city-interactions'
import { portInterior } from './stormberg-interiors'
import {counterHeight,counterTop} from './bar-height'
import type { Building } from './buildings'

export type Interaction = { chestId?:string; mill?: true; fountain?:true; seat?:Seat; pages?:string[]; name: string; action: string; text: string; shop?: string; speaker?: { id: string; role: string; outfit?: string; building: string; location: string; outside: boolean } }
type Spot = { x: number; z: number; info?: Interaction }
export type Prop = Spot & { key: string; w: number; h: number; d: number; y: number; turn: number; relocated?: boolean }
export type Resident = Spot & { role: string; info: Interaction; outside: boolean; yaw: number; route?: [number, number, number, number][] }

export function furnish(b: Building) {
  if (b.placeId==='astohan-willow-ford') return willowRoom(b)
  const props: Prop[] = [], cast: Resident[] = []
  const wall = b.width / 2 - .6, end = b.depth / 2 - .6
  const side = wall - 1, back = -end + .65
  const inspect = (name: string, text: string) => ({ name, action: 'Осмотреть', text })
  function add(key: string, x: number, z: number, w: number, h: number, d: number, info?: Interaction, turn = 0, y = 0) {
    props.push({ key, x, z, w, h, d, info, turn, y })
  }
  function speak(name: string, role: string, text: string, x: number, z: number, yaw = 0, outside = false, route?: Resident['route']) {
    cast.push({ role, x, z, yaw, outside, route, info: { name, action: 'Говорить', text } })
  }
  function merchant(name: string, role: string, text: string, x = side - .25, z = .48, bar = false) {
    const counter = (port || (mill && b.model !== 'Mill')) && (b.kind === 'shop' || b.kind === 'forge') ? 'sk_table_royal' : 'detail_shop_counter'
    add(bar ? 'sk_bar_counter' : counter, x, z, bar ? 3.8 : 2.26, bar ? counterHeight : 1, .95)
    cast.push({ role, x, z: z - 1.04, yaw: 0, outside: false, info: { name, action: 'Говорить', text, shop: b.id } })
  }
  function desk(x: number, z: number, name: string, text: string) {
    add('detail_writing_desk', x, z, 2.2, .82, 1)
    add('book_5', x, z + .26, .33, .09, .43, { name, action: 'Читать', text }, 0, .82)
    add('candle_stick_triple', x - .72, z - .12, .43, .48, .16, undefined, 0, .82)
    add('book_stack_2', x + .7, z, .47, .32, .39, undefined, 0, .82)
  }
  function meal(x: number, z: number) {
    add('sk_table_round', x, z, 1.55, .78, 1.55, inspect('Ужин', 'В похлёбке плавают кольца лука. От ломтя ещё поднимается пар.'))
    add('sk_bowl_stew', x, z + .37, .36, .14, .36, undefined, 0, .78)
    add('sk_bread_loaf', x - .32, z - .15, .41, .18, .24, undefined, 0, .78)
    add('mug', x + .4, z, .21, .22, .18, undefined, 0, .78)
    for (const sign of [-1, 1]) add('stool', x, z + sign * 1.1, .49, .53, .49)
  }
  function benches() {
    for (const sign of [-1, 1]) {
      for (let z = .15; z < end - .4; z += 1.55) add('bench', sign * (wall / 2 + .75), z, Math.min(3, wall - 2), .5, .52)
    }
  }

  const port = b.placeId.endsWith('stormberg')
  const mill = b.placeId.endsWith('mittlayd')
  const cliffs = b.placeId.endsWith('forgotten-cliffs')
  const anchor=b.id==='astohan-stormberg-tavern-3'
  if (anchor) copperAnchor(b,props,cast)
  else if (mill && b.kind === 'tavern') mittlaydInn(b, props, cast)
  else if (mill && b.kind === 'hall') {
    mittlaydRoom(b, props)
    speak('Смотритель', 'следопыт', 'На рассвете солнце на миг освещает самую первую строчку в книге.', side, back + .3, -.65)
  } else if (mill && b.kind === 'house') mittlaydRoom(b, props)
  else if (b.kind === 'palace' && cliffs) {
    add('sk_royal_throne', 0, back, 1.24, 2.42, 1, inspect('Пустой трон', 'На сиденье лежит ровный слой пыли. На камне перед троном — свежие следы босых ног.'))
    for (const sign of [-1, 1]) {
      add('detail_armor_stand', sign * 2.55, back, 1.25, 2.2, 1)
      add('detail_scroll_rack', sign * side, 0, 3.2, 2.15, .55, undefined, sign)
      add('sk_brazier', sign * 3.25, end - 1, .95, 1.53, .95)
    }
    desk(side - .4, back, 'Записка без подписи', 'После полуночи не оборачивайся на шаги. Даже если услышишь собственное имя.')
    add('detail_globe', -side, back + .3, 1.56, 1.94, 1.56)
  } else if (b.kind === 'palace') {
    add('map_table', 0, back + 1.35, 3.25, 1.04, 1.78, inspect('Карта отмелей', 'На вашей карте у входа в гавань чистая вода. Здесь поверх старых промеров наклеена узкая полоска бумаги с надписью «Песчаная коса».'))
    add('detail_globe', -side, back + .25, 1.45, 1.8, 1.45)
    desk(side - .5, back, 'Журнал прибытий', 'На рассвете вошли две рыбацкие лодки. Следующая строка пуста. На полях нарисован колокол и рядом три коротких штриха.')
    for (const sign of [-1, 1]) {
      add('detail_scroll_rack', sign * side, 0, 3.2, 2.15, .55, undefined, sign)
      add('bench', sign * 3.35, end - 1.25, 3, .54, .58, undefined, 2)
    }
    add('detail_notice_board', -side, end - 1.45, 2.18, 1.96, .55, { name: 'Объявление', action: 'Читать', text: 'Три удара в колокол — лоцман на причале. Лодочникам до его прихода держать фарватер свободным.' }, 1)
    add('detail_coat_rack', side, end - 1, 1.37, 1.84, .83)
    speak('Лоцман', 'рыбак', 'Впервые в Штормберге? Дайте взглянуть на карту. Видите, где я палец держу? Зимой сюда намыло целую косу.', -2.35, back + 1.35, 1.57)
    speak('Портовый писарь', 'писарь', 'Я записываю приход судов. Как звалась ваша посудина? С берега в тумане и носа не разглядеть.', side - .5, back + 1.35, Math.PI)
    speak('Архивистка', 'учётчица грузов', 'За старыми промерами? Придётся подождать. Вчера у нас протекла крыша, теперь сушу свитки по одному.', -side + 1, 0, -1.57, false,
      [[-side + 1, 0, 4, -1.57], [-2.4, 0, 2, Math.PI]])
  } else if (b.kind === 'court') {
    benches()
    add('sk_table_royal', 0, back + 1.25, 3.8, .97, 1.06, inspect('Судейский стол', 'На кромке засохли капли алого воска. В одной остался отпечаток печати.'))
    add('detail_scales_table', -side, back, 1.15, 1.24, 1)
    desk(side - .25, back, 'Протокол слушания', 'Дело двух бондарей. Каждый признал своим клеймо на днище бочки. Вызвали подмастерья. Тот показал, что бочку чинили оба.')
    speak('Судья', 'судья', 'Скамьи пока свободны. Как позовут свидетелей, в зале прошу тишины.', 0, back)
    speak('Секретарь суда', 'учётчица грузов', 'Протокол уже переписан начисто. Чернила ещё сырые, берегите рукав.', side - 1.6, back + 1.5, -.8)
  } else if (b.kind === 'prison') {
    for (const x of [-side, -side + 2.25, side]) {
      add('detail_prison_cage', x, back + .45, 1.89, 2.45, 1.9, inspect('Камера', 'За решёткой на камне кто-то нацарапал кораблик. Парус подкрашен кирпичной крошкой.'))
      add('detail_straw_bed', x, back + .45, 1.34, .23, .86)
    }
    add('detail_wall_chains', -wall + .22, .36, 1.52, 1.45, .32, undefined, 1, .62)
    add('detail_jailer_desk', -side, end - 1, 1.68, 1.07, 1.12, inspect('Стол караула', 'Между бумагами зажат обломок грифеля. На листе трижды выведено одно и то же имя.'))
    desk(side - .24, end - 1, 'Журнал караула', 'Смена принята на рассвете. Получено шесть мисок и семь ложек. Лишнюю ложку велено вернуть на кухню.')
    speak('Надзиратель', 'дозорный', 'Коли принёс передачу, оставь у стола. Миску потом забери, с ними у нас вечная путаница.', -2.3, 1, 1)
  } else if (port && b.model === 'Inn' && !b.name.includes('привал')) {
    const road = b.name.includes('тракте')
    desk(-side + .22, back, 'Книга постояльцев', road ? 'Две комнаты для возчиков. В счёт платы принята починка колеса.' : 'Комната у лестницы занята. В комнату с видом на гавань просили подать завтрак до рассвета.')
    add('sk_fireplace', 0, back, 2.2, 2, .85)
    add('sk_bunk_bed', side, back + .68, 1.53, 1.91, 2.36)
    add('detail_folding_screen', side - 1.6, back + .65, 2.5, 1.95, .48, undefined, 1)
    add('sk_washbasin', side, end - 1, 1.2, 1, .95)
    add('detail_coat_rack', -side, end - 1, 1.4, 1.86, .8)
    meal(2.35, 1.58)
    merchant(road ? 'Бруно, хозяин подворья' : 'Лотта, хозяйка двора', 'трактирщик',
      road ? 'Лошадей под крышу, возы во двор, а сами за стол. Сколько вас кормить?' : 'Тише, голубчики. Наверху спит ночная смена. Что подать к столу?',
      -side + 1.5, .15)
    speak(road ? 'Конюх' : 'Горничная', road ? 'возчик' : 'кухарка постоялого двора',
      road ? 'Вам с дороги? Ноги у огня обсушите. Возчики ещё во дворе, до ужина время есть.' : 'У самой лестницы всю ночь топают. Хотите выспаться — берите койку у окна.',
      -side + .22, back + 1.2, Math.PI, false, [[-side + .22, back + 1.2, 4, Math.PI], [-1.25, back + 1.2, 3, 2.48]])
  } else if (b.kind === 'tavern') {
    const roadside = b.name.includes('привал')
    add('sk_bar_shelf', -1.35, -end + .25, 3.15, 1.88, .43)
    add('mug', -2.95, back + 1.48, .21, .22, .18, undefined, 0, counterTop)
    desk(side - .45, back, roadside ? 'Счёт за обед' : 'Книга долгов', roadside ? 'Пять мисок похлёбки, хлеб и кувшин кваса. Отдельной строкой записан овёс для лошадей.' : 'За ужин портового писца поручился капитан. Долг погашен свежей рыбой. Внизу крупно «В следующий раз брать монетой».')
    meal(-side, .85)
    meal(side - .55, .85)
    add('sk_fireplace', 1.75, back, 1.94, 1.93, .78)
    add('barrel_apples', -side, back, .89, 1.1, .89)
    merchant(roadside ? 'Элла, трактирщица' : 'Матильда, хозяйка таверны', 'кухарка постоялого двора', roadside ? 'Садитесь у огня. Всё, что осталось от обеда, в котле. Хлеб берите сами.' : 'Рыбу нынче подаём и к завтраку, и к ужину. Всё благодаря нашему писцу.', -1.35, back + 1.48, true)
    speak(roadside ? 'Возчик' : 'Постоялец', roadside ? 'возчик' : 'рыбак', roadside ? 'Как смеркнётся, ворота запрут. Хочешь выехать до утра — собирайся сейчас.' : 'С моря сегодня тянет туманом. Пожалуй, пережду до утра.', side - 2.05, .72, -1)
  } else if (port && b.kind === 'hall') {
    const customs = b.name === 'Таможня'
    const cargo = b.name === 'Склад парусины'
    const dock = b.name === 'Дом корабельщиков'
    desk(-side + .15, back, customs ? 'Таможенная книга' : cargo ? 'Опись рулонов' : dock ? 'Чертёж стапеля' : 'Запись учеников',
      customs ? 'Три бочки сельди пропущены без пошлины в счёт пропитания городской стражи.' :
      cargo ? 'Семь рулонов подняли с мокрого пола. Кромки помечены синей нитью.' :
      dock ? 'Поверх чертежа плотник обвёл ладонь. Ею размечено расстояние между креплениями.' :
      'В графе поручителей рядом с именами мастеров стоят отпечатки испачканных сажей пальцев.')
    add(customs ? 'detail_scales_table' : cargo ? 'detail_cloth_bolts' : dock ? 'detail_sawhorse' : 'workbench_drawers', side - .3, back + .3, 2.15, 1.24, 1.32)
    for (const sign of [-1, 1]) {
      add(customs ? 'crate_wooden' : cargo ? 'detail_sail_bundle' : dock ? 'detail_lumber_pile' : 'bench', sign * (side - .6), end - 1.2, 2.38, customs ? 1.25 : .66, 1.23)
    }
    speak(customs ? 'Таможенница' : cargo ? 'Кладовщица' : dock ? 'Корабельный плотник' : 'Мастер гильдии',
      customs || cargo ? 'учётчица грузов' : 'мастер по ремонту',
      customs ? 'Товар везёте? Личные вещи можете не развязывать.' : cargo ? 'Руки сухие? Подержите край, пока я перевязываю рулон.' :
      dock ? 'Стапель удлиняем. Впервые у нас будут строить двухмачтовое судно.' : 'Хочешь в ученики? Сначала найди мастера, который за тебя поручится.',
      side - .3, back + 1.65, Math.PI, false, [[side - .3, back + 1.65, 4, Math.PI], [side - .3, end - 2.55, 3, 0]])
  } else if (b.kind === 'temple' || b.kind === 'hall') {
    const temple = b.kind === 'temple'
    if (wall >= 4) benches()
    add(temple ? 'sk_altar' : 'sk_table_royal', 0, back, 2.25, .92, .91, inspect(temple ? 'Алтарь' : 'Стол совета', 'В щель между досками просыпались сухие лепестки. Пахнет полынью.'))
    add('book_stand', -side, back + 1, .62, 1.42, .62, { action: 'Читать', name: 'Памятная книга', text: 'В год большой воды здесь давали кров всем, кто потерял дом. С тех пор в конце каждого лета мы чиним крышу сообща.' })
    speak('Смотритель', 'следопыт', 'На рассвете солнце на миг освещает самую первую строчку в книге.', side, back + .3, -.65)
  } else if (b.kind === 'shop' && b.model === 'Mill') {
    add('detail_millstone', -side, back + .52, 1.8, 1.3, 1.8, inspect('Жернов', 'В бороздках набилась мука. На камне остался отпечаток детской ладони.'))
    add('detail_flour_bin', -side, end - 1, 1.52, 1.15, 1.4)
    desk(side - .25, back, 'Помольная книга', 'С верхнего берега пришло двенадцать мешков ржи, с нижнего — три мешка пшеницы. Муку для постоялого двора отложить отдельно.')
    merchant('Герд, мельник', 'мастер по ремонту', 'Слышишь, как стучит? Сын уверяет, что по стуку угадает, чьё зерно мелем.')
    if (mill) furnishMill(props)
  } else if (b.kind === 'tower' && b.placeId.endsWith('lomar-tower')) {
    add('detail_globe', -side, back + .32, 1.35, 1.54, 1.35)
    desk(side - .25, back, 'Дневник наблюдений', 'Четвёртая ночь. Луна над лесом взошла вовремя. Её отражение в чаше опоздало на семь ударов сердца.')
    add('detail_telescope', -side, end - 1, 1.45, 1.6, 1.6, inspect('Подзорная труба', 'На оправе объектива процарапаны фазы луны.'))
    add('bookcase_2', side, end - .56, 1.58, 2.24, .45, undefined, 2)
    speak('Ломар', 'чародей', 'Семь ударов сердца. Сегодня попробую ещё раз, с другой чашей.', side - .4, .15, -1)
  } else if (b.kind === 'tower') {
    add('detail_telescope', -side, back + .45, 1.45, 1.6, 1.6, inspect('Подзорная труба', 'Латунь потемнела от частых прикосновений. На линзе засохла капля дождя.'))
    add('sk_bunk_bed', side, -end + 1.27, 1.53, 1.91, 2.36)
    add('detail_coat_rack', side, end - 1, 1.37, 1.84, .83)
    add('chest_wood', -side, end - 1, 1.22, .8, .8, inspect('Сундук смены', 'На крышке мелом начерчена сетка для игры. В одной из клеток лежит медная пуговица.'))
  } else if (port && (b.kind === 'shop' || b.kind === 'forge')) {
    const trades: Record<string, [string, string, string, string, string, string, string]> = {
      'Рыбный ряд': ['detail_fish_rack', 'detail_lobster_cage', 'Янна, рыбачка', 'озёрная рыбачка', 'Копчёная рыба', 'С утра привезли камбалу. Снимать с крючков буду, как остынет.', 'У хвостов рыбы видны следы бечёвки. Пахнет ольховым дымом.'],
      'Соляная лавка': ['detail_flour_bin', 'barrel', 'Хальв, солевар', 'носильщик', 'Ларь с солью', 'Мелкую соль берут на кухню, крупную — в порт. Только не смешивай ковши.', 'На слое крупной соли остался оттиск мерной кружки.'],
      'Снасти и сети': ['detail_fishing_nets', 'extra_rope_coils', 'Тиль, сетевяз', 'рыбак', 'Рыболовная сеть', 'Видишь, как меняется размер ячеи? Это ловушка для креветок.', 'Широкие ячейки постепенно сужаются до размера монеты.'],
      'Суконная лавка': ['detail_cloth_bolts', 'detail_sail_bundle', 'Дагна, ткачиха', 'торговка', 'Рулоны сукна', 'Потрогай кромку. Дождь эту шерсть не промочит.', 'В кромку вплетены образцы нитей всех цветов.'],
      'Красильня': ['detail_alchemy_cauldron', 'detail_washtub', 'Альбин, красильщик', 'мастер по ремонту', 'Чан с краской', 'Сегодня крашу в синий. Вчерашний заказ узнаешь по моим рукам.', 'На стенках чана одна над другой застыли полосы краски.'],
      'Хлебный ряд': ['detail_bread_oven', 'detail_flour_bin', 'Отто, пекарь', 'мельник', 'Хлебная печь', 'Нижний ряд уже готов. Дай только вынуть, пока корка не сгорела.', 'На горячих кирпичах побелела просыпанная мука.'],
      'Свечная лавка': ['detail_candle_desk', 'sk_basket', 'Мирта, свечница', 'торговка', 'Восковые свечи', 'Толстые делаю для маяка. Одной хватает от сумерек до зари.', 'Свечи попарно свисают с перекладины на общем фитиле.'],
      'Лавка кожевника': ['detail_folding_screen', 'detail_washtub', 'Куно, кожевник', 'мастер по ремонту', 'Рама для сушки', 'Для сапог бери мягкую кожу. Та, что на раме, пойдёт на упряжь.', 'Вдоль края рамы тянутся дырочки от шнуровки.'],
      'Алхимическая лавка «Вереск»': ['detail_potion_cabinet', 'detail_alchemy_cauldron', 'Теодор, алхимик', 'алхимик', 'Шкаф со склянками', 'Крышки, прошу вас, не трогайте. Этот состав я перегонял девять раз. На десятый запахло бы капустой.', 'На каждой склянке своя метка. Горлышки залиты цветным воском.'],
      'Цирюльня «Медный гребень»': ['detail_standing_mirror', 'sk_washbasin', 'Бастиан, цирюльник', 'цирюльник', 'Зеркало', 'Голову чуть влево… Вот так! Виски уберём, а эту прядь оставим. С ней у вас вид настоящего капитана.', 'У нижнего края на серебре остались мелкие брызги мыла.'],
      'Медная мастерская': ['detail_forge', 'detail_quench_tub', 'Франц, медник', 'мастер по ремонту', 'Горн медника', 'Весь день латаю днища котлов. К вечеру принесу хозяевам на кухню.', 'В золе поблёскивают застывшие медные капли.'],
      'Городская кузница': ['detail_forge', 'detail_coal_pile', 'Рагнар, кузнец', 'деревенский кузнец', 'Горн кузнеца', 'Порт заказал целый ящик скоб. Сына за углём уже дважды посылал.', 'Среди углей ещё мерцают красные искры.'],
      'Кузня обозников': ['detail_forge', 'detail_quench_tub', 'Свенд, коваль', 'деревенский кузнец', 'Кузнечный горн', 'Оставляй лошадей у входа. Пока обедать будешь, успею подковать обеих.', 'На краю горна мелом помечены четыре размера подков.'],
      'Дорожные припасы': ['detail_flour_bin', 'farm_crate_apple', 'Веста, лавочница', 'торговка', 'Ларь с крупой', 'На перевал? Сухари в дороге растрясёт в крошку, лучше бери крупу.', 'В крупе торчит деревянный совок с длинной ручкой.'],
      'Портовая лавка': ['detail_sail_bundle', 'extra_rope_coils', 'Ларс, судовой поставщик', 'торговец', 'Парусина', 'На карте ищешь лавку? Мы сюда переехали весной. Старую у самой воды затопило.', 'На самом краю полотна тёмной нитью вышит якорь.'],
    }
    const [stock, supply, name, role, label, text, detail] = trades[b.name] ?? trades['Портовая лавка']
    const forge = b.kind === 'forge'
    if (role === 'алхимик') add(stock, side, back, 1.74, 2.08, .68, inspect(label, detail), 2)
    else add(stock, -side, back + .25, 1.8, forge ? 1.85 : 1.46, 1.48, inspect(label, detail))
    add(supply, -side, end - .95, 1.44, 1, 1.38)
    if (forge) add('anvil_log', -side, 0, .94, 1, .92)
    if (role === 'цирюльник') {
      add('detail_armchair', -side, -.12, 1, 1.18, 1, undefined, 2)
      add('detail_folding_screen', side, back, 1.85, 1.87, .4)
    }
    if (role === 'алхимик') add('extra_alchemy_table', -side, back + .25, 1.96, 1.33, 1.19, undefined, 2)
    merchant(name, role, text)
  } else if (b.kind === 'shop' && mill) {
    mittlaydRoom(b, props)
    merchant('Клара, весовщица', 'учётчица грузов', 'За ржаной мукой приходи к закату. Мельник сегодня начал с пшеницы.')
  } else if (mill && b.kind === 'forge') {
    mittlaydRoom(b, props)
    merchant('Эрнст, кузнец', 'деревенский кузнец', 'К переправе спешишь? До следующего парома я тебе и петли выкую, и сдачу отсчитаю.')
  } else if (b.kind === 'shop' || b.kind === 'forge') {
    if (b.kind === 'forge') {
      add('detail_forge', -side, back + .4, 1.82, 1.87, 1.8, inspect('Горн', 'Среди углей ещё мерцают красные искры.'))
      add('anvil_log', -side, 0, .94, 1, .92)
      add('detail_quench_tub', -side, end - .85, 1.22, 1.05, 1.18)
      if (b.placeId.endsWith('redstone')) merchant('Хельга, кузнец', 'деревенский кузнец', 'Заходи, пока обед. Как косцы с поля вернутся, за звоном слова не расслышишь.')
      else merchant('Вальд, кузнец', 'деревенский кузнец', 'Слышишь, как поёт? Горная руда. Эту ноту я и во сне узнаю.')
    } else if (b.placeId.endsWith('smugglers-cave')) {
      add('chest_wood', -side, back, 1.4, .9, .88, inspect('Сундук', 'С крышки соскоблили клеймо таможни.'))
      add('detail_scales_table', -side, end - .85, 1.3, 1.26, 1)
      merchant('Каспар, скупщик', 'торговец', 'Давай условимся, друг. Я не спрашиваю, откуда товар. Ты не спрашиваешь, куда он уйдёт.')
    } else {
      add('detail_potion_cabinet', -side, back + .4, 1.82, 1.87, 1.32, inspect('Шкаф', 'На каждой склянке своя метка. Горлышки залиты цветным воском.'), 2)
      add('sk_basket', -side, end - .85, 1, .8, 1)
      merchant('Эльза, травница', 'травница', 'Синим воском запечатываю мяту. Понюхай, даже сквозь пробку пробивается.')
    }
  } else {
    add('bed_twin1', -side, -end + 1.23, 1.6, .81, 2.24, inspect('Постель', 'Одеяло тщательно подоткнуто. Из-под подушки выглядывает уголок письма.'))
    if (port) {
      const room: Record<string, [string, string, string]> = {
        'Дом лоцмана': ['detail_globe', 'Глобус', 'Морские пути обведены красной тушью. Один обрывается у самого берега.'],
        'Дом казначея': ['detail_scales_table', 'Весы', 'На медной чашке поблёскивает серебряная пыль.'],
        'Дом стражника': ['detail_coat_rack', 'Вешалка', 'Под крючками на полу ещё не высохла лужица.'],
        'Дом вязальщицы сетей': ['detail_fishing_nets', 'Сети', 'Порванные ячейки стянуты яркой нитью.'],
        'Дом смотрителя маяка': ['detail_candle_desk', 'Свечи', 'На воске прочерчены деления по часам ночной вахты.'],
        'Дом шкипера': ['detail_telescope', 'Подзорная труба', 'На оправе въелась соль. Линза чистая.'],
        'Дом конопатчика': ['extra_rope_coils', 'Пенька', 'От волокон тянет сосновой смолой.'],
        'Дом ткача': ['detail_cloth_bolts', 'Ткань', 'В узор по кромке вплетены крошечные чайки.'],
        'Дом красильщика': ['detail_washtub', 'Лохань', 'Вода в лохани синяя до черноты.'],
        'Дом переплётчика': ['bookcase_2', 'Книжный шкаф', 'На соседних полках стоят одни и те же книги в разных переплётах.'],
        'Дом глашатая': ['book_stand', 'Пюпитр', 'Над трудными именами заботливо расставлены ударения.'],
        'Дом возчика': ['sk_wagon_wheel', 'Колесо', 'На ободе засохла красная глина.'],
        'Дом медника': ['detail_kitchen_stove', 'Плита', 'Медные бока плиты начищены до зеркального блеска.'],
        'Дом лекаря': ['detail_potion_cabinet', 'Шкаф', 'На ящиках нарисованы листья и корешки.'],
        'Дом сапожника': ['workbench_drawers', 'Верстак', 'На доске обведён контур крошечной ступни.'],
        'Дом резчика': ['detail_sawhorse', 'Козлы', 'В щелях застряли завитки стружки. Пахнет можжевельником.'],
        'Дом бочара': ['barrel', 'Бочка', 'Вода налита до краёв. Под бочкой сухо.'],
        'Дом проводника': ['map_table', 'Карта', 'На изгибе тропы у ручья отмечена стоянка.'],
      }
      const [key, name, text] = room[b.name] ?? ['bookcase_2', 'Шкаф', 'На полке пылится стопка морских карт.']
      const tall = /rack|cabinet|bookcase|nets|coat/.test(key)
      add(key, side, back + .17, 1.6, tall ? 1.96 : 1.18, 1.2, inspect(name, text), key === 'detail_potion_cabinet' ? 2 : 0)
      if (/лекаря|писца|ткача|резчика|бочара/.test(b.name)) {
        speak('Хозяин дома', b.name.includes('писца') ? 'писарь' : b.name.includes('лекаря') ? 'лекарь' : 'мастер по ремонту',
          'А вы к кому? Если ищете мастерскую, поглядите на вывески у дороги. Здесь семья живёт.', -side + 1.52, -.65, -1.57)
      }
    } else add('bookcase_2', side, back, 1.65, 2.31, .49)
    add('chest_wood', -side, end - .72, 1.22, .8, .8, inspect('Сундук', 'Старый замок начищен до блеска. На крышке следы кошачьих лап.'))
    meal(side - .04, end - 1.55)
  }
  if (!port && b.kind !== 'house' && !cliffs && !b.placeId.endsWith('lomar-tower')) {
    const street: Record<string, [string, string, string]> = {
      court: ['Глашатай', 'дозорный', 'Бондари здесь? Сейчас будут оглашать решение по их делу.'],
      prison: ['Караульная', 'дозорная', 'Передачи принимает надзиратель. Сразу за дверью, по левую руку.'],
      tower: ['Дозорный', 'дозорный', 'За время смены успеваю выучить каждую выбоину на дороге.'],
      shop: ['Носильщик', 'носильщик', 'Спина уже гудит. Хорошо, осталось всего два тюка.'],
      forge: ['Водонос', 'водонос', 'Чуть помедлишь — и опять зовут. Кузнецу на день бочки воды мало.'],
      tavern: ['Рыбачка', 'озёрная рыбачка', mill ? 'Ищи Йоста за столом. Он сюда каждый вечер заходит.' : 'Хозяйка сегодня даже даром рыбу не взяла. Говорит, девать некуда.'],
      temple: ['Садовница', 'садовница', 'Колени болят от прополки, зато как пахнут травы у входа!'],
    }
    const [name, role, text] = street[b.kind] ?? ['Посыльная', 'посыльная', 'Отдохну минутку, и снова в путь. С утра уже две пары подошв истёрла.']
    speak(name, role, text, 2.1, b.depth / 2 + 1.55, -.95, true, [[2.1, b.depth / 2 + 1.55, 2, -.95], [3.5, b.depth / 2 + 1.55, 3, .95]])
  }
  if (port && !anchor) portInterior(b, props, cast.length > 0)
  enrichHall(b, props)
  describeProps(b,props,false)
  if (mill) {
    mittlaydLife(b, props)
    addMittlaydWatch(b, cast)
  }
  return { props, cast }
}
