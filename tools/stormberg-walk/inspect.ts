import * as THREE from 'three'
import { containerLidOf, poseContainer } from '../../src/board3d-props'
import type { createBoard3DScene } from '../../src/board3d-scene'

type Board = ReturnType<typeof createBoard3DScene>
export type Entry = {
  x: number; z: number; label: string; text: string
  propId?: string; bounds?: THREE.Box3; prompt?: string; dismiss?: string
}
const objects: Record<string, [string, string, string, string?]> = {
  'war-table': ['Осмотреть стол совета', 'Стол совета', 'На донесении ещё мягкий воск. Кто-то передвинул красную башню на карте. На прежнем месте осталась вмятина.'],
  'throne': ['Осмотреть трон', 'Трон Ареса', 'Над спинкой вырезана звезда. На правом подлокотнике дерево отполировано ладонью до блеска.'],
  'council-table': ['Рассмотреть карту', 'Карта на столе', 'Синяя линия петляет между холмами. По краям листа ещё видны следы от булавок.'],
  'archive-desk': ['Прочесть книгу', 'Архив Сломанного Клыка', 'Между страницами засох синий цветок. Под ним запись от руки. «Нашёл у южных ворот в день первого снега».', 'Закрыть книгу'],
  'east-chest': ['Заглянуть в сундук', 'Сундук в архиве', 'На внутренней стороне крышки выцарапаны три буквы. Рядом проступает тёмный отпечаток старой печати.', 'Закрыть сундук'],
  'west-books': ['Осмотреть полку', 'Записи совета', 'На каждом корешке указан год. В самом тонком томе всего одна запись.'],
  'east-books': ['Осмотреть полку', 'Судовые книги', 'Здесь хранят имена вернувшихся в гавань. На последней странице ещё не высохли чернила.'],
}
const light = ['Осмотреть канделябр', 'Канделябр', 'В углублении у основания застыла капля воска. С огоньков тянет мёдом.']

const labels: Record<string, string> = {
  alchemy_cauldron:'Алхимический котёл', alchemy_table:'Алхимический стол', altar:'Алтарь', ammo_crates:'Ящики припасов',
  anchor:'Якорь', anvil:'Наковальня', arcane_lectern:'Кафедра чародея', arch_shelf:'Арочный стеллаж', archery_target:'Мишень',
  armchair:'Кресло', armor_stand:'Стойка для доспехов', bar_counter:'Стойка трактира', bar_shelf:'Полка с напитками',
  barrel:'Бочка', barrel_stack:'Бочки', bed:'Кровать', bench:'Скамья', book_lectern:'Пюпитр', bookcase_tall:'Книжный шкаф',
  bookshelf:'Книжная полка', boulder:'Валун', boulder_split:'Расколотый валун', bread_oven:'Хлебная печь',
  broken_obelisk:'Разбитый обелиск', bunk_bed:'Двухъярусная кровать', butcher_block:'Колодка мясника', camp_dummy:'Манекен',
  candelabra:'Канделябр', candle_desk:'Стол со свечами', candle_rack:'Стойка для свечей', capstan:'Кабестан',
  cargo_net:'Грузовая сеть', cargo_sled:'Сани', cart:'Телега', chest:'Сундук', chicken_coop:'Курятник', cloth_bolts:'Рулоны ткани',
  coat_rack:'Вешалка', command_tent:'Шатёр командования', cradle:'Колыбель', crate:'Ящик', crate_stack:'Ящики',
  crate_stack_goods:'Ящики с товаром', crystal_cluster:'Кристаллы', crystal_orb:'Хрустальный шар', cupboard:'Шкаф',
  display_shelf:'Витрина', dock_crane:'Причальный кран', double_bed:'Двуспальная кровать', dresser:'Комод',
  fence_gate:'Калитка', fireplace:'Камин', firewood_stack:'Поленница', fish_rack:'Сушилка для рыбы',
  fishing_crates:'Ящики рыбака', flour_bin:'Ларь с мукой', font_basin:'Купель', footlocker:'Походный сундук',
  forge:'Горн', fruit_cart:'Тележка с фруктами', giant_fungus:'Гигантский гриб', globe:'Глобус', goods_baskets:'Корзины с товаром',
  grain_sacks:'Мешки зерна', grindstone:'Точило', guard_brazier:'Жаровня', hay_bales:'Тюки сена', haystack:'Стог',
  holy_pool:'Священный источник', idol:'Идол', incense_burner:'Курильница', iron_cage:'Железная клетка', jailer_desk:'Стол смотрителя',
  keg:'Бочонок', kitchen_stove:'Печь', lobster_cage:'Ловушка для омаров', lumber_pile:'Штабель брёвен', magic_mirror:'Волшебное зеркало',
  manacle_post:'Столб с оковами', mantlet:'Щит', map_table:'Стол с картами', market_awning:'Рыночный навес', market_stall:'Прилавок',
  millstone:'Жёрнов', mine_cart:'Вагонетка', mooring_bollard:'Кнехт', mooring_post:'Причальная тумба', mossy_rock:'Замшелый камень',
  nomad_tent:'Шатёр', notice_board:'Доска объявлений', obsidian_monolith:'Обсидиановый монолит', offering_table:'Стол подношений',
  pantry_shelf:'Полка кладовой', pillar:'Колонна', potion_cabinet:'Шкаф с зельями', pottery_stand:'Гончарная лавка',
  prep_table:'Кухонный стол', punt:'Плоскодонка', quench_tub:'Купель кузнеца', rain_barrel:'Дождевая бочка',
  reading_nook:'Место для чтения', reliquary:'Реликварий', roadside_shrine:'Придорожное святилище', rock_cluster:'Камни',
  rotten_log:'Трухлявое бревно', rowboat:'Лодка', royal_throne:'Трон', sarcophagus:'Саркофаг', sawhorse:'Козлы',
  scales_table:'Стол с весами', scarecrow:'Пугало', scout_tent:'Палатка разведчика', scroll_rack:'Стеллаж со свитками',
  shield_rack:'Стойка для щитов', shop_counter:'Прилавок', spice_crates:'Ящики с пряностями', spiked_beam_barrier:'Заграждение',
  stalagmite:'Сталагмит', standing_mirror:'Зеркало', statue:'Статуя', statue_plinth:'Пьедестал', stocks:'Колодки',
  street_planter:'Цветочница', strongbox:'Ларец', swamp_totem:'Болотный тотем', table_long:'Длинный стол',
  table_round:'Круглый стол', table_royal:'Королевский стол', table_small:'Столик', telescope:'Телескоп',
  temple_lectern:'Кафедра', tool_rack:'Стойка для инструментов', torture_rack:'Дыба', town_well:'Колодец',
  training_dummy:'Манекен', tree_birch:'Берёза', tree_dead:'Сухое дерево', tree_oak:'Дуб', tree_pine:'Сосна', tree_spruce:'Ель',
  war_table:'Стол совета', wardrobe:'Платяной шкаф', washtub:'Лохань', water_barrel:'Бочка воды', water_trough:'Поилка',
  water_wheel:'Водяное колесо', well:'Колодец', woodpile:'Поленница', workbench:'Верстак', writing_desk:'Письменный стол',
}

export function inspection(board: Board, palace = true) {
  const targets = board.getPropPickTargets()
  const lids = new Map<string, { hinge: THREE.Object3D; openness: number }>()
  const entries = targets.flatMap(({ propId, bounds, object }): Entry[] => {
    if (object.userData.modelSource === 'scenery-kit') return []
    const asset = String(object.userData.assetId)
    const hinge = containerLidOf(object)
    if (hinge) lids.set(propId, { hinge, openness: 0 })
    if (!palace) {
      const label = labels[asset]
      if (!label || bounds.isEmpty()) return []
      const { x, z } = bounds.getCenter(new THREE.Vector3())
      const size = bounds.getSize(new THREE.Vector3())
      const tree = asset.startsWith('tree_')
      const area = tree ? new THREE.Box3(new THREE.Vector3(x - .32, bounds.min.y, z - .32), new THREE.Vector3(x + .32, bounds.max.y, z + .32)) : bounds
      const meters = (n: number) => (n * 1.524).toFixed(2).replace('.', ',')
      const text = 'Размер модели ' + meters(size.x) + ' × ' + meters(size.z) + ' м. Высота ' + meters(size.y) + ' м.'
      return [{ propId, x, z, label, text, bounds: area, prompt: (hinge ? 'Открыть · ' : 'Осмотреть · ') + label, dismiss: hinge ? 'Закрыть' : 'Закончить осмотр' }]
    }
    const item = palace ? (propId.startsWith('gallery-light') ? light : objects[propId]) : undefined
    if (!item) return []
    const [prompt, label, text, dismiss = 'Закончить осмотр'] = item
    const { x, z } = bounds.getCenter(new THREE.Vector3())
    return [{ x, z, label, text, prompt, dismiss, bounds, propId }]
  })
  if (palace) for (const [x, z, dusk] of [[7.2, 6, 1], [16.8, 6, 0], [7.2, 11.5, 0], [16.8, 11.5, 1]]) {
    entries.push({
      x, z, bounds: new THREE.Box3(new THREE.Vector3(x, 0, z - .9), new THREE.Vector3(x, 2, z + .9)),
      label: dusk ? 'Порт на закате' : 'Ночная гавань', prompt: 'Рассмотреть картину', dismiss: 'Закончить осмотр',
      text: dusk ? 'В окнах крепости уже горит свет. Последнее солнце лежит на парусах.' : 'На воде дрожат отражения фонарей. Под рамой виднеется узкая полоска позолоты.',
    })
  }
  return {
    entries,
    update(item: Entry | undefined, dt: number) {
      for (const [id, lid] of lids) {
        const next = THREE.MathUtils.clamp(lid.openness + (item?.propId === id ? 1 : -1) * dt * 2.2, 0, 1)
        if (next !== lid.openness) poseContainer(lid.hinge, THREE.MathUtils.smoothstep(next, 0, 1))
        lid.openness = next
      }
    },
    get openness() { return lids.get('east-chest')?.openness ?? 0 },
  }
}

export function approach(item: { x: number; z: number; bounds?: THREE.Box3 }, p: THREE.Vector3) {
  const box = item.bounds
  const dx = (box ? THREE.MathUtils.clamp(p.x, box.min.x, box.max.x) : item.x) - p.x
  const dz = (box ? THREE.MathUtils.clamp(p.z, box.min.z, box.max.z) : item.z) - p.z
  return Math.hypot(dx, dz)
}
