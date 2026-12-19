import type { Building } from './buildings'
import type { Interaction, Prop, Resident } from './interiors-layout'

// Вход с площади (0, 5). Справа пишут в книгу и ужинают, слева сдают
// мокрые снасти и ночуют. Центр свободен от двери до стойки Фемы.
export function mittlaydInn(b: Building, props: Prop[], cast: Resident[]) {
  function place(key: string, x: number, z: number, w: number, h: number, d: number, y = 0, turn = 0, info?: Interaction) {
    props.push({ key, x, z, w, h, d, y, turn, info, relocated: y === 0 })
  }
  const inspect = (name: string, text: string) => ({ name, action: 'Осмотреть', text })
  const read = (name: string, text: string, ...pages: string[]) => ({ name, action: 'Читать', text, pages })

  // Сохраняем адреса жителей в каталоге и доступ к торговле.
  cast.push({
    x: -1.35, z: -3.31, yaw: 0, outside: false, role: 'кухарка постоялого двора',
    info: { name: 'Фема', action: 'Говорить', shop: b.id, text: 'К перевалу собрался? Загляни в книгу у стены, Йост там дорогу записал.' },
  }, {
    x: 3.35, z: .72, yaw: Math.PI / 2, outside: false, role: 'рыбак',
    info: { name: 'Йост', action: 'Говорить', text: 'Три весла на ольхе сам привязал. В половодье развилку и с лодки видно.' },
  })

  const bar = .98
  place('sk_bar_shelf', -1.35, -4.13, 3.32, 2.12, .5)
  place('barrel_apples', -3.51, -3.92, .8, 1, .8)
  place('sk_table_royal', -1.35, -2.27, 3.8, bar, .95)
  place('sk_cutting_board', -2.85, -2.48, .74, .05, .46, bar)
  place('sk_bread_loaf', -2.95, -2.48, .53, .2, .29, bar + .05)
  place('sk_cheese_wheel', -2.06, -2.36, .44, .17, .4, bar)
  place('sk_jug', -1.08, -2.45, .34, .43, .32, bar)
  place('mug', -1.52, -2.05, .22, .21, .18, bar)
  place('mug', -1.22, -2.06, .22, .21, .18, bar, 1)
  place('extra_coin_pouch', -.48, -2.44, .25, .15, .22, bar)
  place('mug', .12, -2.33, .22, .21, .18, bar, 2)
  place('sk_fireplace', 1.99, -3.93, 2.12, 2.22, .9, 0, 0,
    inspect('Очаг', 'В золе у самого края отпечатались две маленькие подошвы. Между ними кто-то прутиком нарисовал рыбу.'))
  place('sk_hearth_fire', 1.99, -3.75, .84, .59, .56, .07)
  place('detail_writing_desk', 4.81, -3.8, 2.48, .82, 1.08)
  place('book_5', 4.81, -3.62, .5, .1, .58, .82, 0,
    read('Книга постояльцев', 'На перевал. От моста идти вверх по реке. У ольхи с тремя вёслами свернуть направо и держаться гребня. Йост.',
      'Под рисунком ольхи другая рука вывела мелко. «Фема, дошли засветло. Старший всю дорогу спрашивал, на чём же теперь плавает Йост».'))
  place('candle_stick_triple', 4.01, -3.9, .45, .46, .18, .82)
  place('book_stack_2', 5.57, -3.83, .51, .29, .42, .82)
  place('stool', 5.7, -2.72, .46, .48, .46)

  // Общий стол на четверых. У каждой миски своя ложка с правой стороны.
  const table = .79
  place('sk_table_royal', -3.3, 1.29, 2.84, table, 1.33, 0, 0,
    inspect('Стол перевозчиков', 'На краю стола вырезаны четыре лодки. У каждой на носу своя зарубка. Пятая пока без дна.'))
  for (const sign of [-1, 1]) {
    place('bench', -3.3, 1.29 + sign * 1.07, 2.58, .48, .47, 0, sign > 0 ? 2 : 0)
    for (const x of [-4.06, -2.54]) {
      const z = 1.29 + sign * .38
      place('sk_bowl_stew', x, z, .36, .14, .36, table)
      place('table_spoon', x + sign * .26, z, .06, .026, .28, table, sign > 0 ? 0 : 2)
      place('mug', x - sign * .34, z, .21, .22, .18, table, sign)
    }
  }
  place('sk_jug', -3.28, 1.04, .32, .39, .3, table)
  place('sk_bread_loaf', -3.31, 1.53, .45, .18, .23, table)

  place('sk_table_round', 4.72, .72, 1.72, table, 1.72, 0, 0,
    inspect('Ужин Йоста', 'У миски лежит горка перечных зёрен. Одно за другим они скатываются в щель между досками.'))
  place('sk_bowl_stew', 4.32, .76, .36, .14, .36, table)
  place('table_spoon', 4.32, 1.06, .06, .026, .28, table, 1)
  place('mug', 4.4, .38, .22, .22, .18, table)
  place('table_plate', 5.04, .84, .45, .045, .45, table)
  place('sk_bread_loaf', 5.04, .84, .35, .15, .19, table + .045, 1)
  place('candle_stick_triple', 4.97, .3, .39, .39, .18, table)
  place('stool', 5.9, .72, .46, .48, .46)

  place('sk_bunk_bed', -5.59, -3.13, 1.46, 1.92, 2.36, 0, 0,
    inspect('Койки за ширмой', 'На нижней койке одеяло свёрнуто валиком под спину. На перекладине сушится одинокий чулок с протёртой пяткой.'))
  place('detail_folding_screen', -4.43, -3.19, 2.32, 1.88, .41, 0, 1)
  place('sk_washbasin', -5.95, -1.2, .86, .86, .84)
  place('detail_fishing_nets', -5.94, 1.32, 1.95, 1.77, .77, 0, 1,
    inspect('Сети на просушке', 'В рваную ячею вплетена полоска синего полотна. Рядом тянется целый ряд таких же синих заплат.'))
  place('extra_rope_coils', -5.73, 3.26, 1.05, .41, .98)
  place('chest_wood', -4.15, 3.88, 1.41, .77, .85)
  place('extra_scroll_pile', -4.15, 3.88, .58, .13, .39, .77, 0,
    read('Заказ с пристани', 'Фема, заверни хлеб вдвое. Вчера у меня в лодке по щиколотку воды было. Ларс.',
      'На обороте мучнистый след пальца и приписка. «Ларс, верни мне обе скатерти!»'))
  place('detail_coat_rack', 5.47, 3.8, 1.5, 1.91, .86)
  place('detail_notice_board', 3.07, 4.07, 2.23, 1.95, .5, 0, 2,
    read('Записки у двери', 'Кто идёт на первый паром, оставьте у Фемы имя. Будить будем по одному. Вчера встали все, кроме возчика.',
      'Пропал синий платок. Кто найдёт, отдайте хозяйке. Краешек обмётан белым.'))
}
