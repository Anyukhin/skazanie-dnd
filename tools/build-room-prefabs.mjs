#!/usr/bin/env node
// @ts-check
/**
 * Источник каталога заготовок комнат `data/room-prefabs-v1.json`.
 *
 * Заготовка — комната, придуманная целиком (формат и правила —
 * `docs/room-prefabs.md`). Здесь они записаны кодом: ряды коек и гарнитуры
 * у стола удобнее собирать циклом, чем выписывать клетками. Сборщик пишет
 * каталог компактно — предмет на строку — так дифф заготовки читается.
 * Проверяет каталог сервер (`sk-props` `room_prefabs`, `skazanie-server
 * check-content`), здесь — только запись.
 *
 *   node tools/build-room-prefabs.mjs            # записать каталог
 *   node tools/build-room-prefabs.mjs --check    # код 1, если файл отстал от источника
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const target = fileURLToPath(new URL('../data/room-prefabs-v1.json', import.meta.url))

/** Предмет заготовки: ассет, левая верхняя клетка следа и поля `rot`, `on`, `wall`, `id`, `loose`. */
const P = (asset, x, y, extra = {}) => ({ asset, at: [x, y], ...extra })

/** @type {Array<Record<string, any>>} */
const prefabs = [
  { id: 'bedroom-master-hearth', role: 'bedroom', uses: ['manor'], label: 'Хозяйская спальня с камином', size: [6, 5], floor: 'parquet',
    stretch: { x: { at: 4, max: 2 }, y: { at: 2, max: 2 } },
    props: [
      P('night_table', 0, 0, { id: 'nt-left' }), P('double_bed', 1, 0), P('night_table', 3, 0, { id: 'nt-right' }),
      P('wardrobe', 5, 0, { rot: 90 }), P('rug_round', 2, 2), P('chest', 0, 3, { rot: 270 }),
      P('fireplace', 2, 4, { rot: 180 }), P('armchair', 4, 4, { rot: 90 }),
      P('candle', 0, 0, { on: 'nt-left' }), P('single_book', 3, 0, { on: 'nt-right' }),
    ] },
  { id: 'bedroom-plain', role: 'bedroom', label: 'Простая спальня', size: [4, 4],
    stretch: { x: { at: 3, max: 2 }, y: { at: 2, max: 2 } },
    props: [
      P('bed', 0, 0), P('night_table', 2, 0, { id: 'nt' }), P('washbasin', 0, 3, { rot: 270 }),
      P('chest', 3, 3, { rot: 180 }), P('rug_blue', 1, 2), P('candle', 2, 0, { on: 'nt' }),
    ] },
  { id: 'guest-plain', role: 'guest', uses: ['tavern', 'manor'], label: 'Гостевая комната', size: [4, 4], floor: 'planks-dark',
    stretch: { x: { at: 3, max: 2 }, y: { at: 2, max: 2 } },
    props: [
      P('bed', 0, 0), P('night_table', 2, 0, { id: 'nt' }), P('coat_rack', 3, 0),
      P('chest', 3, 3, { rot: 180 }), P('straw_mat', 1, 2), P('candle', 2, 0, { on: 'nt' }), P('washbasin', 0, 3, { rot: 270 }),
    ] },
  { id: 'study-desk-window', role: 'study', uses: ['manor', 'dwelling'], label: 'Кабинет: стол у окна', size: [5, 5], floor: 'parquet', exterior: ['n'],
    stretch: { x: { at: 3, max: 3 }, y: { at: 4, max: 3 } },
    props: [
      P('writing_desk', 1, 0, { id: 'desk' }), P('chair', 1, 1, { rot: 180 }), P('globe', 4, 0),
      P('bookcase_tall', 0, 2, { rot: 270 }), P('bookshelf', 4, 2, { rot: 90 }), P('rug_red_large', 2, 3),
      P('strongbox', 0, 4, { rot: 270 }),
      P('single_book', 1, 0, { on: 'desk' }), P('desk_candlestick', 2, 0, { on: 'desk' }), P('scroll_pile', 2, 0, { on: 'desk' }),
    ] },
  { id: 'library-stacks', role: 'library', uses: ['manor', 'temple'], label: 'Библиотека со стеллажами', size: [6, 6], floor: 'parquet',
    stretch: { x: { at: 4, max: 2 }, y: { at: 2, max: 2 } },
    props: [
      P('bookcase_tall', 0, 0), P('scroll_rack', 2, 0), P('bookcase_tall', 4, 0),
      P('chair', 2, 2), P('table_long', 1, 3, { id: 'table' }), P('chair', 2, 4, { rot: 180 }),
      P('book_lectern', 5, 3), P('bookshelf', 5, 4, { rot: 90 }), P('reading_nook', 0, 5, { rot: 180 }),
      P('book_piles', 1, 3, { on: 'table' }), P('book_row', 2, 3, { on: 'table' }), P('desk_candlestick', 3, 3, { on: 'table' }),
    ] },
  { id: 'kitchen-stove', role: 'kitchen', label: 'Кухня с плитой', size: [5, 4], floor: 'flagstone',
    stretch: { x: { at: 3, max: 3 }, y: { at: 2, max: 2 } },
    props: [
      P('kitchen_stove', 0, 0), P('cauldron', 2, 0), P('firewood_stack', 3, 0), P('pantry_shelf', 4, 0, { rot: 90 }),
      P('table_small', 2, 2, { id: 'work' }), P('barrel', 0, 3, { rot: 270 }), P('sack', 1, 3, { rot: 180 }),
      P('water_barrel', 4, 3, { rot: 90 }),
      P('cutting_board', 2, 2, { on: 'work' }), P('bread_loaf', 2, 2, { on: 'work' }),
    ] },
  { id: 'store-barrels', role: 'store', label: 'Кладовая с бочками', size: [4, 4], floor: 'flagstone',
    stretch: { x: { at: 2, max: 2 }, y: { at: 2, max: 2 } },
    props: [
      P('barrel_stack', 0, 0), P('crate_stack', 2, 0), P('barrel', 3, 1, { rot: 90 }),
      P('pantry_shelf', 0, 2, { rot: 270 }), P('grain_sacks', 2, 3, { rot: 180 }), P('sack', 3, 3, { rot: 180 }),
    ] },
  { id: 'dining-long-table', role: 'dining', uses: ['manor'], label: 'Столовая с длинным столом', size: [8, 5], floor: 'parquet',
    stretch: { y: { at: 4, max: 2 } },
    props: [
      P('fireplace', 0, 1, { rot: 270 }),
      ...[1, 2, 3, 4, 5, 6].map((x) => P('chair', x, 1)),
      P('table_long', 1, 2, { id: 'table-a' }), P('table_long', 4, 2, { id: 'table-b' }),
      ...[1, 2, 3, 4, 5, 6].map((x) => P('chair', x, 3, { rot: 180 })),
      P('dresser', 0, 4, { rot: 180 }),
      P('plate', 1, 2, { on: 'table-a' }), P('desk_candlestick', 2, 2, { on: 'table-a' }), P('jug', 3, 2, { on: 'table-a' }),
      P('plate', 4, 2, { on: 'table-b' }), P('desk_candlestick', 5, 2, { on: 'table-b' }), P('plate', 6, 2, { on: 'table-b' }),
    ] },
  { id: 'hall-grand', role: 'hall', uses: ['manor'], label: 'Парадный зал', size: [8, 7], floor: 'parquet',
    stretch: { x: { at: 6, max: 3 }, y: { at: 5, max: 3 } },
    props: [
      P('candelabra', 0, 0), P('banner', 1, 0, { wall: 'n' }), P('fireplace', 3, 0), P('banner', 6, 0, { wall: 'n' }), P('candelabra', 7, 0),
      P('armchair', 2, 1, { rot: 270 }), P('armchair', 5, 1, { rot: 90 }),
      P('bench', 0, 2, { rot: 270 }), P('bench', 7, 2, { rot: 90 }), P('rug_runner', 3, 3),
      P('armor_stand', 0, 6, { rot: 270 }), P('armor_stand', 7, 6, { rot: 90 }),
    ] },
  { id: 'armory-racks', role: 'armory', uses: ['manor', 'barracks', 'keep'], label: 'Оружейная', size: [5, 4], floor: 'flagstone',
    stretch: { x: { at: 3, max: 3 }, y: { at: 2, max: 2 } },
    props: [
      P('armor_stand', 0, 0), P('armor_stand', 1, 0), P('shield_display', 2, 0, { wall: 'n' }), P('weapon_rack', 3, 0, { wall: 'n' }),
      P('barrel', 4, 1, { rot: 90 }), P('training_dummy', 2, 2),
      P('footlocker', 0, 3, { rot: 180 }), P('crate', 4, 3, { rot: 180 }),
    ] },
  { id: 'servants-bunks', role: 'servants', uses: ['manor', 'tavern'], label: 'Комната слуг', size: [4, 5], floor: 'planks-dark',
    stretch: { x: { at: 2, max: 2 }, y: { at: 2, max: 2 } },
    props: [
      P('bunk_bed', 0, 0), P('footlocker', 3, 0), P('stool', 2, 2), P('table_small', 3, 2, { id: 'table' }),
      P('straw_mat', 1, 2), P('bunk_bed', 0, 4, { rot: 180 }), P('washtub', 3, 4, { rot: 180 }),
      P('candle', 3, 2, { on: 'table' }),
    ] },
  { id: 'salon-fireside', role: 'salon', uses: ['manor'], label: 'Салон у камина', size: [6, 5], floor: 'checker',
    stretch: { x: { at: 5, max: 2 }, y: { at: 3, max: 2 } },
    props: [
      P('candelabra', 0, 0), P('fireplace', 2, 0), P('bench', 0, 1, { rot: 270 }), P('bookshelf', 5, 1, { rot: 90 }),
      P('armchair', 2, 2, { rot: 180 }), P('rug_red_large', 2, 2), P('armchair', 3, 2, { rot: 180 }),
      P('table_round', 2, 3, { id: 'cards' }), P('chair', 1, 4, { rot: 270 }), P('chair', 4, 4, { rot: 90 }),
      P('lute', 2, 3, { on: 'cards' }), P('dice_cup', 3, 4, { on: 'cards' }),
    ] },
  { id: 'barracks-rows', role: 'barracks', uses: ['barracks', 'keep', 'hideout'], label: 'Казарма: два ряда коек', size: [6, 6], floor: 'planks-dark',
    stretch: { y: { at: 3, max: 3 } },
    props: [
      ...[0, 2, 4].flatMap((x) => [P('barracks_bed', x, 0), P('footlocker', x + 1, 0)]),
      P('guard_brazier', 0, 3),
      ...[0, 2, 4].flatMap((x) => [P('barracks_bed', x, 4, { rot: 180 }), P('footlocker', x + 1, 5, { rot: 180 })]),
    ] },
  { id: 'shop-counter', role: 'shop', uses: ['shop'], label: 'Лавка: прилавок и витрины', size: [6, 5], floor: 'planks-dark',
    stretch: { x: { at: 4, max: 2 }, y: { at: 3, max: 2 } },
    props: [
      P('display_shelf', 0, 0), P('arch_shelf', 2, 0), P('display_shelf', 4, 0),
      P('stool', 2, 1), P('shop_counter', 1, 2, { id: 'counter' }), P('pottery_stand', 5, 2, { rot: 90 }),
      P('goods_baskets', 0, 4, { rot: 180 }), P('cloth_bolts', 5, 4, { rot: 180 }),
      P('coin_pile', 1, 2, { on: 'counter' }), P('candle', 3, 2, { on: 'counter' }),
    ] },
  { id: 'smithy-forge', role: 'smithy', uses: ['smithy'], label: 'Кузница: горн и наковальня', size: [6, 5], floor: 'flagstone',
    stretch: { x: { at: 5, max: 2 }, y: { at: 3, max: 2 } },
    props: [
      P('forge', 0, 0), P('coal_pile', 2, 0), P('tool_peg_rack', 3, 0, { wall: 'n' }), P('workbench', 5, 1, { rot: 90 }),
      P('anvil', 2, 2), P('quench_tub', 3, 2),
      P('grindstone', 0, 4), P('lumber_pile', 2, 4, { rot: 180 }), P('barrel', 5, 4, { rot: 180 }),
    ] },
  { id: 'workshop-carpenter', role: 'workshop', label: 'Мастерская плотника', size: [5, 4], floor: 'flagstone',
    stretch: { x: { at: 4, max: 2 }, y: { at: 2, max: 2 } },
    props: [
      P('workbench', 0, 0), P('tool_peg_rack', 2, 0, { wall: 'n' }), P('crate', 4, 0), P('stool', 0, 1, { rot: 180 }),
      P('sawhorse', 1, 2), P('barrel', 0, 3, { rot: 270 }), P('lumber_pile', 1, 3, { rot: 180 }), P('barrel', 4, 3, { rot: 90 }),
    ] },
  { id: 'chapel-small', role: 'chapel', uses: ['manor', 'temple', 'keep'], label: 'Домовая часовня', size: [6, 6], floor: 'mosaic',
    stretch: { y: { at: 5, max: 3 } },
    props: [
      P('temple_banner', 0, 0, { wall: 'n' }), P('candelabra', 1, 0), P('altar', 2, 0, { id: 'altar' }), P('candelabra', 4, 0), P('temple_banner', 5, 0, { wall: 'n' }),
      P('prayer_bench', 0, 2, { rot: 180, loose: true }), P('prayer_bench', 4, 2, { rot: 180, loose: true }), P('rug_runner', 2, 3),
      P('prayer_bench', 0, 4, { rot: 180, loose: true }), P('prayer_bench', 4, 4, { rot: 180, loose: true }),
      P('brazier', 0, 5), P('brazier', 5, 5),
      P('offering_bowl', 2, 0, { on: 'altar' }), P('candle', 3, 0, { on: 'altar' }),
    ] },
  { id: 'cell-prison', role: 'cell', uses: ['keep', 'barracks', 'hideout'], label: 'Камера', size: [3, 3], floor: 'straw',
    stretch: { x: { at: 1, max: 2 }, y: { at: 2, max: 2 } },
    props: [ P('straw_bed', 0, 0), P('cell_bucket', 2, 0), P('manacle_post', 2, 2) ] },
  { id: 'kitchen-oven', role: 'kitchen', uses: ['tavern', 'manor'], label: 'Большая кухня с печью', size: [6, 5], floor: 'flagstone',
    stretch: { x: { at: 4, max: 2 }, y: { at: 3, max: 2 } },
    props: [
      P('bread_oven', 0, 0), P('kitchen_stove', 2, 0), P('pantry_shelf', 4, 0),
      P('cauldron', 0, 2, { rot: 270 }), P('prep_table', 2, 2, { id: 'prep' }), P('washtub', 5, 2, { rot: 90 }),
      P('barrel', 0, 4, { rot: 270 }), P('flour_bin', 1, 4, { rot: 180 }), P('spice_crates', 5, 4, { rot: 180 }),
      P('cutting_board', 2, 2, { on: 'prep' }), P('bowl_stew', 3, 2, { on: 'prep' }), P('cheese_wheel', 3, 2, { on: 'prep' }),
    ] },
  { id: 'bedroom-family', role: 'bedroom', uses: ['dwelling'], label: 'Семейная спальня с колыбелью', size: [5, 4],
    stretch: { x: { at: 3, max: 2 }, y: { at: 2, max: 2 } },
    props: [
      P('double_bed', 0, 0), P('cradle', 2, 0), P('dresser', 3, 0, { id: 'dresser' }), P('hide_rug', 2, 2),
      P('chest', 0, 3, { rot: 270 }), P('coat_rack', 4, 3, { rot: 180 }), P('desk_candlestick', 3, 0, { on: 'dresser' }),
    ] },
  { id: 'store-cellar', role: 'store', uses: ['tavern', 'manor'], label: 'Погреб: бочки и ящики', size: [5, 4], floor: 'flagstone',
    stretch: { x: { at: 4, max: 2 }, y: { at: 2, max: 2 } },
    props: [
      P('barrel_stack', 0, 0), P('barrel_stack', 2, 0), P('keg', 4, 0), P('barrel', 4, 1, { rot: 90 }),
      P('shelf_wall', 4, 2, { rot: 90 }), P('crate_stack', 0, 3, { rot: 180 }), P('sack', 2, 3, { rot: 180 }),
    ] },
  // --- 2026-12-07, подключение к генератору: усадьба, жилой дом, лавка ---------------------------
  { id: 'hall-reception-hearth', role: 'hall', uses: ['manor'], label: 'Приёмный зал: кресла у камина', size: [6, 7], floor: 'parquet',
    stretch: { x: { at: 3, max: 4 }, y: { at: 4, max: 3 } },
    props: [
      P('candelabra', 0, 0), P('fireplace', 1, 0), P('banner', 5, 0, { wall: 'n' }),
      P('bear_pelt', 1, 1), P('armchair', 1, 2, { rot: 180 }), P('armchair', 2, 2, { rot: 180 }),
      P('table_small', 5, 2, { id: 'side' }), P('candle', 5, 2, { on: 'side' }),
      P('bench', 0, 4, { rot: 270 }), P('bench', 5, 4, { rot: 90 }), P('rug_runner', 3, 5),
      P('armor_stand', 0, 6, { rot: 270 }), P('armor_stand', 5, 6, { rot: 90 }), P('chandelier', 3, 3),
    ] },
  { id: 'hall-reception-gallery', role: 'hall', uses: ['manor'], label: 'Приёмный зал с доспехами вдоль стен', size: [7, 8], floor: 'parquet',
    stretch: { x: { at: 4, max: 3 }, y: { at: 4, max: 2 } },
    props: [
      P('candelabra', 1, 0), P('fireplace', 2, 0), P('candelabra', 4, 0),
      P('armchair', 2, 2, { rot: 180 }), P('armchair', 3, 2, { rot: 180 }), P('hide_rug', 2, 1),
      P('armor_stand', 0, 2, { rot: 270 }), P('banner', 0, 3, { wall: 'w' }), P('armor_stand', 6, 2, { rot: 90 }), P('banner', 6, 3, { wall: 'e' }),
      P('armor_stand', 0, 6, { rot: 270 }), P('armor_stand', 6, 6, { rot: 90 }),
      P('rug_runner', 3, 5), P('chandelier', 3, 4),
      P('bench', 0, 7, { rot: 180 }), P('bench', 5, 7, { rot: 180 }),
    ] },
  { id: 'dining-two-tables', role: 'dining', uses: ['manor'], label: 'Столовая: два стола вдоль', size: [5, 8], floor: 'parquet',
    stretch: { x: { at: 4, max: 3 }, y: { at: 7, max: 4 } },
    props: [
      P('candelabra', 0, 0), P('fireplace', 1, 0), P('candelabra', 3, 0),
      ...[1, 2, 3, 4, 5, 6].map((y) => P('chair', 1, y, { rot: 270 })),
      P('table_long', 2, 1, { rot: 90, id: 'table-a' }), P('table_long', 2, 4, { rot: 90, id: 'table-b' }),
      ...[1, 2, 3, 4, 5, 6].map((y) => P('chair', 3, y, { rot: 90 })),
      P('cupboard', 4, 1, { rot: 90 }), P('dresser', 4, 4, { rot: 90, id: 'dresser' }), P('chandelier', 2, 3),
      P('plate', 2, 1, { on: 'table-a' }), P('jug', 2, 2, { on: 'table-a' }), P('plate', 2, 3, { on: 'table-a' }),
      P('plate', 2, 4, { on: 'table-b' }), P('desk_candlestick', 2, 5, { on: 'table-b' }), P('bottle', 2, 6, { on: 'table-b' }),
      P('cutlery_set', 4, 4, { on: 'dresser' }), P('rug_red_large', 2, 7),
    ] },
  { id: 'dining-feast', role: 'dining', uses: ['manor'], label: 'Столовая: пиршественный стол и буфет', size: [7, 6], floor: 'parquet',
    stretch: { x: { at: 5, max: 4 }, y: { at: 5, max: 3 } },
    props: [
      P('cupboard', 0, 0), P('dresser', 1, 0, { id: 'dresser' }), P('banner', 4, 0, { wall: 'n' }), P('candelabra', 6, 0),
      P('chair', 1, 2), P('chair', 2, 2), P('chair', 3, 2),
      P('chair', 0, 3, { rot: 270 }), P('table_long', 1, 3, { id: 'table' }), P('chair', 4, 3, { rot: 90 }),
      P('chair', 1, 4, { rot: 180 }), P('chair', 2, 4, { rot: 180 }), P('chair', 3, 4, { rot: 180 }),
      P('fireplace', 6, 2, { rot: 90 }), P('chandelier', 2, 3),
      P('plate', 1, 3, { on: 'table' }), P('bowl_stew', 2, 3, { on: 'table' }), P('desk_candlestick', 2, 3, { on: 'table' }), P('jug', 3, 3, { on: 'table' }),
      P('cutlery_set', 1, 0, { on: 'dresser' }),
    ] },
  { id: 'library-aisle', role: 'library', uses: ['manor', 'temple'], label: 'Библиотека: проход между шкафами', size: [4, 8], floor: 'parquet',
    stretch: { x: { at: 2, max: 2 }, y: { at: 4, max: 4 } },
    props: [
      P('bookcase_tall', 0, 0, { rot: 270 }), P('candelabra', 1, 0), P('bookshelf', 3, 0, { rot: 90 }),
      P('chair', 1, 3, { rot: 270 }), P('table_small', 2, 3, { id: 'desk' }), P('book_lectern', 3, 3),
      P('scroll_rack', 0, 5, { rot: 270 }), P('globe', 0, 7), P('bookcase_tall', 3, 5, { rot: 90 }), P('rug_round', 2, 6),
      P('book_piles', 2, 3, { on: 'desk' }), P('desk_candlestick', 2, 3, { on: 'desk' }),
    ] },
  { id: 'library-reading', role: 'library', uses: ['manor', 'temple'], label: 'Читальня у камина', size: [6, 5], floor: 'parquet',
    stretch: { x: { at: 3, max: 4 }, y: { at: 3, max: 4 } },
    props: [
      P('bookcase_tall', 0, 0), P('scroll_rack', 4, 0),
      P('armchair', 0, 2, { rot: 90 }), P('table_small', 1, 2, { id: 'side' }), P('reading_nook', 5, 1, { rot: 90 }),
      P('rug_red_large', 2, 2), P('book_lectern', 2, 2),
      P('fireplace', 1, 4, { rot: 180 }), P('bookcase_tall', 4, 4, { rot: 180 }),
      P('single_book', 1, 2, { on: 'side' }), P('desk_candlestick', 1, 2, { on: 'side' }),
    ] },
  { id: 'salon-card-table', role: 'salon', uses: ['manor'], label: 'Гостиная: камин и карточный стол', size: [7, 5], floor: 'checker',
    stretch: { x: { at: 3, max: 3 }, y: { at: 3, max: 2 } },
    props: [
      P('candelabra', 0, 0), P('fireplace', 1, 0), P('bear_pelt', 1, 1),
      P('armchair', 1, 2, { rot: 180 }), P('armchair', 2, 2, { rot: 180 }),
      P('chair', 4, 0), P('bookshelf', 6, 0, { rot: 90 }),
      P('chair', 3, 1, { rot: 270 }), P('table_round', 4, 1, { id: 'cards' }),
      P('chair', 5, 3, { rot: 180 }),
      P('dresser', 0, 4, { rot: 180, id: 'dresser' }), P('standing_mirror', 6, 4, { rot: 90 }), P('rug_red_large', 4, 3),
      P('dice_cup', 4, 1, { on: 'cards' }), P('mug', 5, 2, { on: 'cards' }), P('candle', 4, 2, { on: 'cards' }), P('desk_candlestick', 0, 4, { on: 'dresser' }),
    ] },
  { id: 'salon-music', role: 'salon', uses: ['manor'], label: 'Гостиная с лютней и чайным столом', size: [6, 6], floor: 'checker',
    stretch: { x: { at: 3, max: 3 }, y: { at: 3, max: 2 } },
    props: [
      P('fireplace', 0, 1, { rot: 270 }), P('candelabra', 0, 0), P('armchair', 2, 1, { rot: 90 }), P('armchair', 2, 2, { rot: 90 }), P('bear_pelt', 1, 1),
      P('chair', 4, 0), P('table_round', 4, 1, { id: 'tea' }), P('chair', 3, 1, { rot: 270 }),
      P('cupboard', 0, 5, { rot: 180 }), P('table_small', 4, 5, { id: 'side' }), P('standing_mirror', 5, 3, { rot: 90 }),
      P('rug_round', 3, 4),
      P('jug', 4, 1, { on: 'tea' }), P('mug', 5, 2, { on: 'tea' }), P('lute', 4, 5, { on: 'side' }),
    ] },
  { id: 'study-long', role: 'study', uses: ['manor', 'dwelling'], label: 'Кабинет: стол и шкафы вдоль', size: [7, 4], floor: 'parquet',
    stretch: { x: { at: 4, max: 3 }, y: { at: 2, max: 2 } },
    props: [
      P('candelabra', 0, 0), P('writing_desk', 1, 0, { id: 'desk' }), P('globe', 3, 0), P('bookcase_tall', 4, 0),
      P('chair', 1, 1, { rot: 180 }), P('bookshelf', 6, 2, { rot: 90 }),
      P('strongbox', 0, 3, { rot: 270 }), P('rug_red_large', 2, 2), P('armchair', 4, 3, { rot: 180 }),
      P('desk_candlestick', 1, 0, { on: 'desk' }), P('paper_scatter', 2, 1), P('single_book', 2, 0, { on: 'desk' }), P('scroll_pile', 2, 0, { on: 'desk' }),
    ] },
  { id: 'study-map-table', role: 'study', uses: ['manor', 'keep'], label: 'Кабинет с картой на столе', size: [6, 5], floor: 'parquet',
    stretch: { x: { at: 3, max: 3 }, y: { at: 2, max: 3 } },
    props: [
      P('bookcase_tall', 0, 0, { rot: 270 }), P('candelabra', 1, 0), P('writing_desk', 3, 0, { id: 'desk' }), P('telescope', 5, 0),
      P('chair', 3, 1, { rot: 180 }),
      P('map_table', 1, 2, { id: 'map' }), P('scroll_rack', 5, 2, { rot: 90 }), P('strongbox', 5, 4, { rot: 90 }), P('rug_round', 3, 3),
      P('scroll_pile', 1, 2, { on: 'map' }), P('desk_candlestick', 2, 3, { on: 'map' }), P('single_book', 3, 0, { on: 'desk' }), P('desk_candlestick', 4, 0, { on: 'desk' }),
    ] },
  { id: 'bedroom-canopy', role: 'bedroom', uses: ['manor'], label: 'Хозяйская спальня: кровать, туалетный стол, зеркало', size: [7, 5], floor: 'parquet',
    stretch: { x: { at: 4, max: 3 }, y: { at: 3, max: 2 } },
    props: [
      P('double_bed', 0, 0), P('night_table', 2, 0, { id: 'nt' }), P('candelabra', 3, 0), P('wardrobe', 5, 0),
      P('chest', 0, 2, { rot: 270 }), P('rug_blue', 2, 2), P('armchair', 3, 2),
      P('dresser', 4, 4, { rot: 180, id: 'dresser' }), P('standing_mirror', 6, 4, { rot: 90 }), P('folding_screen', 0, 4),
      P('candle', 2, 0, { on: 'nt' }), P('desk_candlestick', 4, 4, { on: 'dresser' }),
    ] },
  { id: 'bedroom-master-bath', role: 'bedroom', uses: ['manor'], label: 'Хозяйская спальня с ванной за ширмой', size: [6, 6], floor: 'parquet',
    stretch: { x: { at: 3, max: 3 }, y: { at: 4, max: 2 } },
    props: [
      P('night_table', 0, 0, { id: 'nt' }), P('double_bed', 1, 0), P('wardrobe', 4, 0),
      P('chest', 1, 2, { loose: true }), P('bear_pelt', 2, 3), P('candelabra', 5, 2),
      P('bathtub', 4, 5, { rot: 180 }), P('folding_screen', 4, 4), P('washbasin', 0, 5, { rot: 180 }), P('standing_mirror', 0, 4, { rot: 270 }),
      P('candle', 0, 0, { on: 'nt' }),
    ] },
  { id: 'bedroom-wardrobe', role: 'bedroom', label: 'Спальня: кровать, шкаф, умывальник', size: [6, 4],
    stretch: { x: { at: 3, max: 3 }, y: { at: 2, max: 2 } },
    props: [
      P('bed', 0, 0), P('night_table', 2, 0, { id: 'nt' }), P('wardrobe', 4, 0),
      P('rug_round', 2, 2), P('chest', 0, 3, { rot: 180 }), P('washbasin', 5, 3, { rot: 180 }), P('coat_rack', 3, 3, { rot: 180 }),
      P('candle', 2, 0, { on: 'nt' }),
    ] },
  { id: 'bedroom-narrow', role: 'bedroom', label: 'Узкая спальня с сундуком', size: [4, 6],
    stretch: { x: { at: 2, max: 2 }, y: { at: 3, max: 3 } },
    props: [
      P('bed', 0, 0, { rot: 270 }), P('night_table', 0, 2, { rot: 270, id: 'nt' }), P('chest', 3, 0, { rot: 90 }),
      P('rug_blue', 1, 2), P('wardrobe', 3, 4, { rot: 90 }), P('washbasin', 0, 5, { rot: 180 }),
      P('candle', 0, 2, { on: 'nt' }),
    ] },
  { id: 'bedroom-loft', role: 'bedroom', uses: ['dwelling', 'shop', 'smithy', 'mill', 'tavern'], label: 'Спальня с рабочим столиком', size: [5, 4],
    stretch: { x: { at: 3, max: 3 }, y: { at: 2, max: 2 } },
    props: [
      P('bed', 0, 0), P('chest', 2, 0), P('table_small', 4, 1, { id: 'table' }), P('stool', 3, 1, { rot: 270 }),
      P('hide_rug', 1, 2), P('washbasin', 0, 3, { rot: 270 }), P('coat_rack', 4, 3, { rot: 90 }),
      P('candle', 4, 1, { on: 'table' }), P('jug', 4, 1, { on: 'table' }),
    ] },
  { id: 'bedroom-cottage', role: 'bedroom', uses: ['dwelling', 'mill', 'smithy', 'shop'], label: 'Спальня в доме: кровать, колыбель, прялочный угол', size: [5, 5],
    stretch: { x: { at: 2, max: 3 }, y: { at: 3, max: 3 } },
    props: [
      P('bed', 0, 0), P('night_table', 0, 1, { rot: 270, id: 'nt' }), P('wardrobe', 3, 0),
      P('cradle', 2, 2), P('straw_mat', 1, 2), P('chest', 4, 2, { rot: 90 }),
      P('washbasin', 0, 4, { rot: 180 }), P('basket', 4, 4, { rot: 180 }),
      P('candle', 0, 1, { on: 'nt' }),
    ] },
  { id: 'servants-row', role: 'servants', uses: ['manor', 'tavern'], label: 'Людская: койки в ряд и общий стол', size: [8, 4], floor: 'planks-dark',
    stretch: { x: { at: 5, max: 3 }, y: { at: 2, max: 2 } },
    props: [
      P('bunk_bed', 0, 0), P('footlocker', 2, 0), P('bunk_bed', 3, 0), P('washbasin', 7, 0),
      P('straw_mat', 1, 2), P('stool', 5, 2, { rot: 270 }), P('table_small', 6, 2, { id: 'table' }),
      P('washtub', 0, 3, { rot: 180 }), P('chest', 3, 3, { rot: 180 }), P('coat_rack', 7, 3, { rot: 180 }),
      P('candle', 6, 2, { on: 'table' }), P('bread_loaf', 6, 2, { on: 'table' }),
    ] },
  { id: 'servants-hearth', role: 'servants', uses: ['manor', 'tavern'], label: 'Людская у очага', size: [6, 5], floor: 'planks-dark',
    stretch: { x: { at: 3, max: 3 }, y: { at: 2, max: 2 } },
    props: [
      P('bunk_bed', 0, 0, { rot: 270 }), P('footlocker', 0, 2, { rot: 270 }), P('hearth_fire', 2, 0), P('bunk_bed', 4, 0),
      P('stool', 2, 2, { rot: 90 }), P('table_small', 3, 2, { id: 'table' }), P('straw_mat', 4, 2),
      P('bunk_bed', 0, 4, { rot: 180 }), P('washbasin', 5, 4, { rot: 180 }),
      P('candle', 3, 2, { on: 'table' }), P('mug', 3, 2, { on: 'table' }),
    ] },
  { id: 'kitchen-manor-range', role: 'kitchen', uses: ['manor', 'tavern'], label: 'Кухня: плита, котлы, разделочный стол', size: [7, 5], floor: 'flagstone',
    stretch: { x: { at: 4, max: 3 }, y: { at: 3, max: 2 } },
    props: [
      P('kitchen_stove', 0, 0), P('hanging_pots', 2, 0), P('pantry_shelf', 5, 0),
      P('prep_table', 1, 2, { id: 'prep' }), P('butcher_block', 3, 2, { id: 'block' }), P('spice_crates', 6, 2, { rot: 90 }),
      P('water_barrel', 0, 4, { rot: 270 }), P('washtub', 1, 4, { rot: 180 }), P('sack', 4, 4, { rot: 180 }), P('barrel', 6, 4, { rot: 90 }), P('flour_spill', 5, 3),
      P('cutting_board', 1, 2, { on: 'prep' }), P('bread_loaf', 2, 2, { on: 'prep' }), P('pot', 3, 2, { on: 'block' }),
    ] },
  { id: 'kitchen-scullery', role: 'kitchen', uses: ['manor', 'tavern', 'barracks', 'keep'], label: 'Кухня: плита и котёл, стол посередине', size: [5, 5], floor: 'flagstone',
    stretch: { x: { at: 4, max: 4 }, y: { at: 2, max: 3 } },
    props: [
      P('kitchen_stove', 0, 0), P('cauldron', 2, 0), P('cupboard', 4, 0, { rot: 90 }),
      P('table_long', 1, 2, { id: 'table' }), P('stool', 1, 3, { rot: 180 }), P('stool', 3, 3, { rot: 180 }),
      P('barrel', 0, 4, { rot: 270 }), P('firewood_stack', 4, 4, { rot: 90 }),
      P('bowl_stew', 1, 2, { on: 'table' }), P('bread_loaf', 2, 2, { on: 'table' }), P('cutting_board', 3, 2, { on: 'table' }),
    ] },
  { id: 'kitchen-hearth-cottage', role: 'kitchen', uses: ['dwelling', 'shop', 'smithy', 'mill', 'tavern'], label: 'Кухня с очагом и котлом', size: [5, 4], floor: 'flagstone',
    stretch: { x: { at: 3, max: 4 }, y: { at: 2, max: 3 } },
    props: [
      P('firewood_stack', 0, 0), P('fireplace', 1, 0), P('cauldron', 3, 0), P('cupboard', 4, 1, { rot: 90 }),
      P('stool', 1, 2, { rot: 270 }), P('table_small', 2, 2, { id: 'table' }),
      P('barrel', 0, 3, { rot: 270 }), P('sack', 4, 3, { rot: 90 }),
      P('cutting_board', 2, 2, { on: 'table' }), P('bread_loaf', 2, 2, { on: 'table' }),
    ] },
  { id: 'kitchen-hearth-farm', role: 'kitchen', uses: ['dwelling', 'mill', 'smithy', 'shop'], label: 'Хозяйская кухня: очаг, стол, кадки', size: [6, 5], floor: 'flagstone',
    stretch: { x: { at: 4, max: 3 }, y: { at: 3, max: 3 } },
    props: [
      P('fireplace', 0, 1, { rot: 270 }), P('cauldron', 0, 3, { rot: 270 }), P('hanging_pots', 2, 0), P('cupboard', 5, 0, { rot: 90 }),
      P('prep_table', 2, 2, { id: 'prep' }), P('pantry_shelf', 5, 1, { rot: 90 }),
      P('flour_bin', 5, 4, { rot: 90 }), P('water_barrel', 1, 4, { rot: 180 }), P('basket', 3, 4, { rot: 180 }),
      P('bread_loaf', 2, 2, { on: 'prep' }), P('pot', 3, 2, { on: 'prep' }),
    ] },
  { id: 'kitchen-mess', role: 'kitchen', uses: ['barracks', 'keep'], label: 'Кухня-трапезная гарнизона', size: [6, 5], floor: 'flagstone',
    stretch: { x: { at: 4, max: 4 }, y: { at: 2, max: 3 } },
    props: [
      P('kitchen_stove', 0, 0), P('cauldron', 2, 0), P('pantry_shelf', 4, 0),
      P('bench', 1, 2, { loose: true }), P('table_long', 1, 3, { id: 'table' }), P('bench', 1, 4, { rot: 180 }), P('water_barrel', 5, 4, { rot: 90 }),
      P('bowl_stew', 1, 3, { on: 'table' }), P('mug', 2, 3, { on: 'table' }), P('bread_loaf', 3, 3, { on: 'table' }),
    ] },
  { id: 'store-shelves-long', role: 'store', label: 'Кладовая-коридор: стеллажи вдоль стен', size: [7, 3], floor: 'flagstone',
    stretch: { x: { at: 4, max: 4 }, y: { at: 1, max: 2 } },
    props: [
      P('barrel_stack', 0, 0), P('crate_stack', 2, 0), P('shelf_wall', 4, 0), P('sack', 6, 0),
      P('grain_sacks', 0, 2, { rot: 180 }), P('keg', 2, 2, { rot: 180 }), P('crate', 5, 2, { rot: 180 }), P('barrel', 6, 2, { rot: 180 }),
    ] },
  { id: 'store-pantry', role: 'store', label: 'Чулан: полки, мука, бочонки', size: [5, 5], floor: 'flagstone',
    stretch: { x: { at: 2, max: 3 }, y: { at: 2, max: 3 } },
    props: [
      P('pantry_shelf', 0, 0, { rot: 270 }), P('flour_bin', 0, 3, { rot: 270 }), P('sack', 1, 4, { rot: 180 }),
      P('crate_stack', 4, 0, { rot: 90 }), P('basket', 4, 3, { rot: 90 }), P('barrel', 4, 4, { rot: 90 }),
    ] },
  { id: 'store-root-cellar', role: 'store', uses: ['dwelling', 'mill', 'shop', 'smithy'], label: 'Каморка с припасами', size: [4, 3],
    stretch: { x: { at: 2, max: 3 }, y: { at: 1, max: 3 } },
    props: [
      P('barrel', 0, 0), P('sack', 1, 0), P('crate', 3, 0), P('grain_sacks', 0, 2, { rot: 180 }), P('basket', 3, 2, { rot: 180 }),
    ] },
  { id: 'armory-arsenal', role: 'armory', uses: ['manor', 'barracks', 'keep'], label: 'Оружейная: стойки, доспехи, точильный круг', size: [7, 4], floor: 'flagstone',
    stretch: { x: { at: 4, max: 3 }, y: { at: 2, max: 2 } },
    props: [
      P('weapon_rack', 0, 0, { wall: 'n' }), P('shield_display', 2, 0, { wall: 'n' }), P('armor_stand', 3, 0), P('weapon_rack_wall', 4, 0), P('armor_stand', 6, 0),
      P('grindstone', 3, 2), P('training_dummy', 5, 2),
      P('ammo_crates', 0, 3, { rot: 180 }), P('chest', 2, 3, { rot: 180 }), P('strongbox', 6, 3, { rot: 180 }),
    ] },
  { id: 'armory-guard', role: 'armory', uses: ['manor', 'barracks', 'keep'], label: 'Оружейная со столом оружейника', size: [5, 5], floor: 'flagstone',
    stretch: { x: { at: 3, max: 4 }, y: { at: 2, max: 3 } },
    props: [
      P('armor_stand', 0, 0), P('weapon_rack', 1, 0, { wall: 'n' }), P('armor_stand', 4, 0),
      P('table_small', 2, 2, { id: 'bench' }), P('stool', 1, 2, { rot: 270 }), P('shield_display', 4, 2, { wall: 'e' }),
      P('footlocker', 0, 4, { rot: 180 }), P('barrel', 4, 4, { rot: 90 }), P('torch_wall', 0, 2, { wall: 'w' }),
      P('chain_coil', 2, 2, { on: 'bench' }),
    ] },
  { id: 'workshop-joinery', role: 'workshop', label: 'Столярная: верстак, козлы, доски', size: [6, 5], floor: 'flagstone',
    stretch: { x: { at: 4, max: 3 }, y: { at: 2, max: 3 } },
    props: [
      P('workbench', 0, 0, { id: 'bench' }), P('tool_peg_rack', 2, 0, { wall: 'n' }), P('lumber_pile', 4, 0),
      P('stool', 0, 1, { rot: 180 }), P('sawhorse', 2, 2), P('sawdust', 2, 3),
      P('table_long', 0, 4, { id: 'table' }), P('barrel', 5, 4, { rot: 90 }),
      P('rope_coils', 0, 0, { on: 'bench' }), P('candle', 1, 4, { on: 'table' }),
    ] },
  { id: 'workshop-trader', role: 'workshop', uses: ['shop'], label: 'Мастерская лавки: длинный стол и полки', size: [5, 5], floor: 'flagstone',
    stretch: { x: { at: 4, max: 3 }, y: { at: 2, max: 3 } },
    props: [
      P('shelf_wall', 0, 0), P('tool_rack', 2, 0), P('crate', 4, 0),
      P('table_long', 1, 2, { id: 'table' }), P('stool', 1, 3, { rot: 180 }), P('stool', 3, 3, { rot: 180 }),
      P('chest', 0, 4, { rot: 180 }), P('barrel', 4, 4, { rot: 90 }),
      P('candle', 1, 2, { on: 'table' }), P('key_bundle', 2, 2, { on: 'table' }), P('rope_coils', 3, 2, { on: 'table' }),
    ] },
  { id: 'hall-cottage', role: 'hall', uses: ['dwelling'], label: 'Горница: очаг, стол с лавками, сундук', size: [6, 5], floor: 'planks-dark',
    stretch: { x: { at: 3, max: 4 }, y: { at: 2, max: 3 } },
    props: [
      P('firewood_stack', 0, 0), P('fireplace', 1, 0), P('cupboard', 5, 0, { rot: 90 }),
      P('chair', 1, 2), P('table_small', 1, 3, { id: 'table' }), P('chair', 2, 3, { rot: 90 }),
      P('hide_rug', 3, 2), P('chest', 5, 3, { rot: 90 }),
      P('bench', 0, 4, { rot: 180 }), P('lantern_wall', 4, 4, { wall: 's' }),
      P('bread_loaf', 1, 3, { on: 'table' }), P('jug', 1, 3, { on: 'table' }),
    ] },
  { id: 'hall-cottage-hearth', role: 'hall', uses: ['dwelling'], label: 'Горница: кресло у огня, столик и комод', size: [7, 5], floor: 'planks-dark',
    stretch: { x: { at: 4, max: 4 }, y: { at: 4, max: 3 } },
    props: [
      P('fireplace', 0, 1, { rot: 270 }), P('armchair', 1, 1, { rot: 90 }), P('wolf_pelt', 1, 2), P('candelabra', 0, 0),
      P('chair', 4, 1), P('table_small', 4, 2, { id: 'table' }), P('chair', 4, 3, { rot: 180 }), P('dresser', 5, 0),
      P('cupboard', 0, 4, { rot: 180 }), P('chest', 2, 4, { rot: 180 }),
      P('plate', 4, 2, { on: 'table' }), P('bowl_stew', 4, 2, { on: 'table' }), P('candle', 4, 2, { on: 'table' }),
    ] },
  { id: 'hall-cottage-small', role: 'hall', uses: ['dwelling'], label: 'Тесная горница', size: [4, 4], floor: 'planks-dark',
    stretch: { x: { at: 2, max: 4 }, y: { at: 2, max: 4 } },
    props: [
      P('fireplace', 0, 0), P('table_small', 1, 2, { id: 'table' }), P('stool', 0, 2, { rot: 270 }),
      P('chest', 3, 0, { rot: 90 }), P('straw_mat', 2, 2), P('barrel', 3, 3, { rot: 90 }),
      P('candle', 1, 2, { on: 'table' }),
    ] },
  { id: 'shop-wares', role: 'shop', uses: ['shop'], label: 'Лавка: прилавок поперёк, товар у стен', size: [5, 5], floor: 'planks-dark',
    stretch: { x: { at: 3, max: 4 }, y: { at: 3, max: 3 } },
    props: [
      P('display_shelf', 0, 0), P('stool', 2, 0), P('chest', 4, 0, { rot: 90 }),
      P('shop_counter', 0, 1, { id: 'counter' }), P('scales_table', 4, 1),
      P('goods_baskets', 0, 4, { rot: 180 }), P('pottery_stand', 2, 4, { rot: 180 }), P('cloth_bolts', 4, 4, { rot: 180 }), P('lantern_wall', 3, 4, { wall: 's' }),
      P('coin_pile', 0, 1, { on: 'counter' }), P('candle', 2, 1, { on: 'counter' }),
    ] },
  { id: 'shop-general', role: 'shop', uses: ['shop'], label: 'Лавка: витрины и ящики с товаром', size: [7, 5], floor: 'planks-dark',
    stretch: { x: { at: 4, max: 3 }, y: { at: 3, max: 3 } },
    props: [
      P('crate_stack_goods', 0, 0), P('display_shelf', 2, 0), P('vial_display_shelf', 5, 0),
      P('shop_counter', 1, 2, { id: 'counter' }), P('stool', 2, 1), P('spice_crates', 6, 2, { rot: 90 }),
      P('barrel', 0, 4, { rot: 180 }), P('grain_sacks', 1, 4, { rot: 180 }), P('cloth_bolts', 6, 4, { rot: 90 }), P('lantern_wall', 3, 4, { wall: 's' }),
      P('scales_table', 0, 2), P('coin_pouch', 2, 2, { on: 'counter' }), P('candle', 3, 2, { on: 'counter' }),
    ] },
  { id: 'hall-taproom', role: 'hall', uses: ['tavern'], label: 'Общий зал: стойка, очаг, круглый и длинный столы', size: [7, 5], floor: 'planks-dark',
    stretch: { x: { at: 4, max: 4 }, y: { at: 3, max: 4 } },
    props: [
      P('bar_shelf', 0, 0), P('keg', 3, 0), P('fireplace', 4, 0),
      P('bar_counter', 0, 2, { id: 'bar', loose: true }), P('stool', 0, 3, { rot: 180 }), P('stool', 2, 3, { rot: 180 }),
      P('table_round', 5, 3, { id: 'round' }), P('chair', 4, 3, { rot: 270 }), P('chair', 4, 4, { rot: 270 }),
      P('table_long', 0, 4, { id: 'long' }), P('lantern_wall', 6, 2, { wall: 'e' }),
      P('mug', 1, 2, { on: 'bar' }), P('mug', 3, 2, { on: 'bar' }), P('candle', 5, 3, { on: 'round' }), P('mug', 6, 4, { on: 'round' }),
      P('plate', 1, 4, { on: 'long' }), P('candle', 2, 4, { on: 'long' }),
    ] },
  { id: 'hall-common-room', role: 'hall', uses: ['tavern'], label: 'Большой общий зал: стойка у стены, два длинных стола', size: [9, 6], floor: 'planks-dark',
    stretch: { x: { at: 4, max: 4 }, y: { at: 3, max: 4 } },
    props: [
      P('bar_shelf', 0, 0), P('keg', 3, 0), P('fireplace', 6, 0),
      P('bar_counter', 0, 2, { id: 'bar', loose: true }), P('stool', 0, 3, { rot: 180 }), P('stool', 1, 3, { rot: 180 }), P('stool', 3, 3, { rot: 180 }),
      P('table_round', 5, 3, { id: 'round' }), P('chair', 7, 3, { rot: 90 }), P('chair', 7, 4, { rot: 90 }),
      P('table_long', 0, 5, { id: 'long-1' }), P('table_long', 6, 5, { id: 'long-2' }), P('barrel', 8, 2, { rot: 90 }),
      P('lantern_wall', 4, 5, { wall: 's' }), P('chandelier', 4, 3),
      P('mug', 1, 2, { on: 'bar' }), P('plate', 2, 2, { on: 'bar' }), P('candle', 5, 4, { on: 'round' }), P('mug', 6, 3, { on: 'round' }),
      P('plate', 1, 5, { on: 'long-1' }), P('mug', 2, 5, { on: 'long-1' }), P('plate', 7, 5, { on: 'long-2' }), P('candle', 8, 5, { on: 'long-2' }),
    ] },
  { id: 'hall-alehouse', role: 'hall', uses: ['tavern'], label: 'Пивная: стойка поперёк, очаг у дальней стены', size: [7, 6], floor: 'planks-dark',
    stretch: { x: { at: 3, max: 4 }, y: { at: 5, max: 4 } },
    props: [
      P('bar_shelf', 6, 0, { rot: 90 }), P('keg', 6, 3, { rot: 90 }), P('bar_counter', 4, 0, { rot: 90, id: 'bar', loose: true }),
      P('stool', 3, 1, { rot: 270 }), P('stool', 3, 3, { rot: 270 }),
      P('fireplace', 0, 1, { rot: 270 }), P('table_round', 1, 3, { id: 'round' }), P('chair', 0, 4, { rot: 270 }),
      P('table_long', 4, 5, { id: 'long' }), P('lantern_wall', 0, 0, { wall: 'n' }),
      P('mug', 4, 1, { on: 'bar' }), P('mug', 4, 3, { on: 'bar' }), P('candle', 1, 3, { on: 'round' }), P('plate', 2, 4, { on: 'round' }),
      P('plate', 5, 5, { on: 'long' }), P('mug', 6, 5, { on: 'long' }),
    ] },
  { id: 'hall-long-cottage', role: 'hall', uses: ['dwelling'], label: 'Длинная горница: очаг в торце, стол, сундук', size: [9, 4], floor: 'planks-dark',
    stretch: { x: { at: 5, max: 6 }, y: { at: 2, max: 2 } },
    props: [
      P('fireplace', 0, 3, { rot: 180 }), P('firewood_stack', 2, 3, { rot: 180 }),
      P('stool', 1, 2, { rot: 270 }), P('table_small', 2, 2, { id: 'table' }), P('stool', 3, 2, { rot: 90 }), P('dresser', 5, 3, { rot: 180 }),
      P('hide_rug', 6, 1), P('cupboard', 8, 0, { rot: 90 }), P('basket', 7, 3, { rot: 180 }), P('chest', 8, 3, { rot: 90 }),
      P('lantern_wall', 8, 2, { wall: 'e' }),
      P('bread_loaf', 2, 2, { on: 'table' }), P('jug', 2, 2, { on: 'table' }), P('candle', 2, 2, { on: 'table' }),
    ] },
  { id: 'kitchen-hearth-small', role: 'kitchen', uses: ['dwelling', 'shop', 'smithy', 'mill', 'tavern'], label: 'Кухонька: очаг, котёл, столик', size: [4, 4], floor: 'flagstone',
    stretch: { x: { at: 2, max: 3 }, y: { at: 2, max: 3 } },
    props: [
      P('fireplace', 0, 0), P('cauldron', 2, 0),
      P('stool', 0, 2, { rot: 270 }), P('table_small', 1, 2, { id: 'table' }), P('barrel', 3, 3, { rot: 90 }),
      P('cutting_board', 1, 2, { on: 'table' }), P('bread_loaf', 1, 2, { on: 'table' }),
    ] },
  { id: 'kitchen-hearth-long', role: 'kitchen', uses: ['dwelling', 'shop', 'smithy', 'mill', 'tavern'], label: 'Кухня вдоль стены: очаг, разделочный стол', size: [6, 4], floor: 'flagstone',
    stretch: { x: { at: 3, max: 3 }, y: { at: 2, max: 3 } },
    props: [
      P('firewood_stack', 0, 0), P('fireplace', 1, 0), P('cupboard', 5, 0, { rot: 90 }),
      P('prep_table', 1, 2, { id: 'prep' }), P('stool', 3, 2, { rot: 90 }),
      P('barrel', 0, 3, { rot: 270 }), P('sack', 5, 3, { rot: 90 }),
      P('cutting_board', 1, 2, { on: 'prep' }), P('pot', 2, 2, { on: 'prep' }),
    ] },
  { id: 'bedroom-gable', role: 'bedroom', label: 'Спальня под скатом: кровать, шкаф, сундук', size: [5, 5],
    stretch: { x: { at: 3, max: 3 }, y: { at: 3, max: 3 } },
    props: [
      P('bed', 0, 0), P('night_table', 2, 0, { id: 'nt' }), P('wardrobe', 3, 0),
      P('chest', 0, 2, { rot: 270 }), P('rug_blue', 2, 2), P('washbasin', 4, 2, { rot: 90 }),
      P('candle', 2, 0, { on: 'nt' }),
    ] },
  { id: 'bedroom-gable-small', role: 'bedroom', label: 'Каморка: кровать и сундук', size: [4, 4],
    stretch: { x: { at: 2, max: 3 }, y: { at: 2, max: 3 } },
    props: [
      P('bed', 0, 0), P('night_table', 2, 0, { id: 'nt' }),
      P('chest', 0, 2, { rot: 270 }), P('straw_mat', 1, 2), P('washbasin', 3, 2, { rot: 90 }),
      P('candle', 2, 0, { on: 'nt' }),
    ] },
  { id: 'armory-corner', role: 'armory', uses: ['manor', 'keep', 'barracks'], label: 'Оружейная: стойки по стенам, свободный угол', size: [6, 4], floor: 'flagstone',
    stretch: { x: { at: 3, max: 5 }, y: { at: 2, max: 3 } },
    props: [
      P('weapon_rack', 0, 0), P('armor_stand', 2, 0),
      P('shield_rack', 0, 3, { loose: true }), P('chest', 2, 3, { rot: 180 }), P('weapon_rack', 4, 3, { rot: 180 }),
      P('training_dummy', 4, 1),
    ] },
  { id: 'servants-corner', role: 'servants', uses: ['manor', 'keep'], label: 'Людская: две двухъярусные койки и сундучки', size: [6, 4], floor: 'planks-dark',
    stretch: { x: { at: 3, max: 5 }, y: { at: 2, max: 2 } },
    props: [
      P('bunk_bed', 0, 0), P('footlocker', 2, 0),
      P('bunk_bed', 0, 3, { rot: 180 }), P('footlocker', 2, 3, { rot: 180 }),
      P('lantern_wall', 3, 3, { wall: 's' }), P('stool', 4, 3), P('washbasin', 5, 3, { rot: 180 }), P('straw_mat', 4, 1),
    ] },
  { id: 'kitchen-manor-corner', role: 'kitchen', uses: ['manor', 'keep'], label: 'Кухня усадьбы: плита, разделочный стол, полки', size: [6, 4], floor: 'flagstone',
    stretch: { x: { at: 3, max: 5 }, y: { at: 2, max: 3 } },
    props: [
      P('kitchen_stove', 0, 0), P('pantry_shelf', 4, 0),
      P('prep_table', 1, 2, { id: 'prep' }), P('water_barrel', 0, 3, { rot: 270 }), P('barrel', 4, 3, { rot: 180 }),
      P('cutting_board', 1, 2, { on: 'prep' }), P('pot', 2, 2, { on: 'prep' }), P('cheese_wheel', 2, 2, { on: 'prep' }),
    ] },
  { id: 'salon-corner', role: 'salon', uses: ['manor'], label: 'Салон: камин, кресло, круглый стол', size: [6, 4], floor: 'checker',
    stretch: { x: { at: 3, max: 5 }, y: { at: 2, max: 3 } },
    props: [
      P('fireplace', 1, 0), P('armchair', 1, 1, { rot: 180 }), P('rug_red_large', 2, 1),
      P('bookshelf', 0, 3, { rot: 180 }), P('chair', 2, 3, { rot: 270 }), P('table_round', 3, 2, { id: 'round' }), P('chair', 5, 2, { rot: 90 }),
      P('candelabra', 5, 3),
      P('candle', 3, 2, { on: 'round' }), P('dice_cup', 4, 3, { on: 'round' }),
    ] },
  { id: 'store-corner', role: 'store', label: 'Кладовая: бочки и мешки, пустая стена у входа', size: [5, 4], floor: 'flagstone',
    stretch: { x: { at: 3, max: 4 }, y: { at: 2, max: 3 } },
    props: [
      P('barrel', 1, 0), P('barrel', 2, 0), P('pantry_shelf', 3, 0),
      P('crate', 4, 2, { rot: 90 }), P('crate', 4, 3, { rot: 90 }),
      P('sack', 1, 3, { rot: 180 }), P('grain_sacks', 2, 3, { rot: 180 }),
    ] },
  // --- 2026-12-07, постоялый двор: комнаты крыла и задней полосы ------------------------------
  { id: 'hall-taproom-long', role: 'hall', uses: ['tavern'], label: 'Длинный общий зал: стойка, очаг с креслами, столы поперёк', size: [11, 6], floor: 'planks-dark',
    stretch: { x: { at: 4, max: 4 }, y: { at: 3, max: 2 } },
    props: [
      P('bar_shelf', 0, 0, { id: 'shelf' }), P('keg', 3, 0), P('barrel_stack', 4, 0), P('fireplace', 8, 0), P('firewood_stack', 10, 0),
      P('armchair', 8, 1, { rot: 180 }), P('armchair', 9, 1, { rot: 180 }), P('bear_pelt', 7, 1),
      P('bar_counter', 0, 2, { id: 'bar', loose: true }), P('chandelier', 6, 2),
      P('stool', 0, 3, { rot: 180 }), P('stool', 2, 3, { rot: 180 }),
      P('table_long', 5, 3, { rot: 90, id: 'long-1' }), P('table_long', 8, 3, { rot: 90, id: 'long-2' }),
      P('chair', 4, 4, { rot: 270 }), P('chair', 6, 4, { rot: 90 }), P('chair', 7, 4, { rot: 270 }), P('chair', 9, 4, { rot: 90 }),
      P('table_round', 0, 4, { id: 'round' }), P('chair', 2, 5, { rot: 90 }), P('lantern_wall', 10, 3, { wall: 'e' }),
      P('bottle', 1, 0, { on: 'shelf' }), P('mug', 1, 2, { on: 'bar' }), P('coin_pile', 3, 2, { on: 'bar' }), P('candle', 0, 4, { on: 'round' }),
      P('plate', 5, 3, { on: 'long-1' }), P('mug', 5, 4, { on: 'long-1' }), P('bread_loaf', 8, 4, { on: 'long-2' }), P('candle', 8, 5, { on: 'long-2' }),
    ] },
  { id: 'kitchen-inn-narrow', role: 'kitchen', uses: ['tavern'], label: 'Кухня трактира: очаг, котёл, разделочный стол', size: [4, 3], floor: 'flagstone',
    stretch: { x: { at: 3, max: 3 }, y: { at: 1, max: 3 } },
    props: [
      P('fireplace', 0, 0), P('cauldron', 2, 0), P('cupboard', 3, 0),
      P('barrel', 0, 2, { rot: 180 }), P('prep_table', 1, 2, { id: 'prep' }),
      P('cutting_board', 1, 2, { on: 'prep' }), P('bread_loaf', 2, 2, { on: 'prep' }),
    ] },
  { id: 'store-taproom-cellar', role: 'store', uses: ['tavern'], label: 'Пивной погреб: бочонки и бочки', size: [4, 4], floor: 'flagstone',
    stretch: { x: { at: 2, max: 3 }, y: { at: 2, max: 3 } },
    props: [
      P('barrel_stack', 0, 0), P('keg', 2, 0), P('keg', 3, 0), P('barrel', 3, 2, { rot: 90 }),
      P('crate_stack', 0, 3, { rot: 180 }), P('sack', 3, 3, { rot: 180 }),
    ] },
  { id: 'store-ale-corner', role: 'store', uses: ['tavern'], label: 'Пивной погреб: бочонки у стены, бочки в углу', size: [4, 4], floor: 'flagstone',
    stretch: { x: { at: 2, max: 3 }, y: { at: 3, max: 3 } },
    props: [
      P('keg', 0, 0, { rot: 270 }), P('keg', 0, 1, { rot: 270 }), P('barrel', 0, 2, { rot: 270 }),
      P('barrel_stack', 2, 3, { rot: 180 }),
    ] },
  { id: 'bedroom-innkeeper', role: 'bedroom', uses: ['tavern'], label: 'Комната хозяина: кровать, денежный ларец, конторка', size: [4, 4], floor: 'parquet',
    stretch: { x: { at: 2, max: 3 }, y: { at: 2, max: 3 } },
    props: [
      P('bed', 0, 0), P('night_table', 2, 0, { id: 'nt' }), P('strongbox', 3, 0),
      P('chair', 2, 2), P('coat_rack', 0, 3, { rot: 180 }), P('writing_desk', 2, 3, { rot: 180, id: 'desk' }),
      P('candle', 2, 0, { on: 'nt' }), P('coin_pile', 2, 3, { on: 'desk' }), P('key_bundle', 3, 3, { on: 'desk' }),
    ] },
  { id: 'guest-snug', role: 'guest', uses: ['tavern'], label: 'Гостевая каморка: кровать и сундук', size: [3, 3], floor: 'planks-dark',
    stretch: { x: { at: 2, max: 2 }, y: { at: 1, max: 2 } },
    props: [
      P('bed', 0, 0), P('night_table', 2, 0, { id: 'nt' }), P('straw_mat', 0, 2), P('chest', 2, 2, { rot: 180 }),
      P('candle', 2, 0, { on: 'nt' }),
    ] },
  { id: 'guest-washstand', role: 'guest', uses: ['tavern'], label: 'Гостевая: кровать, умывальник, табурет у окна', size: [4, 3], floor: 'planks-dark',
    stretch: { x: { at: 2, max: 2 }, y: { at: 1, max: 2 } },
    props: [
      P('bed', 0, 0), P('night_table', 2, 0, { id: 'nt' }), P('washbasin', 3, 0),
      P('chest', 0, 2, { rot: 180 }), P('stool', 3, 2),
      P('candle', 2, 0, { on: 'nt' }), P('jug', 2, 0, { on: 'nt' }),
    ] },
  { id: 'dormitory-bunks', role: 'dormitory', uses: ['tavern'], label: 'Общая спальня: двухъярусные койки вдоль стены', size: [6, 4], floor: 'planks-dark',
    stretch: { x: { at: 2, max: 4 }, y: { at: 2, max: 2 } },
    props: [
      P('bunk_bed', 0, 0), P('bunk_bed', 2, 0), P('bunk_bed', 4, 0), P('straw_mat', 3, 1),
      P('bunk_bed', 0, 3, { rot: 180 }), P('footlocker', 2, 3, { rot: 180 }), P('lantern_wall', 3, 3, { wall: 's' }), P('washbasin', 5, 3, { rot: 180 }),
    ] },
  { id: 'dormitory-end-wall', role: 'dormitory', uses: ['tavern'], label: 'Общая спальня: койки у торцевой стены, стол посередине', size: [6, 4], floor: 'planks-dark',
    stretch: { x: { at: 1, max: 4 }, y: { at: 2, max: 2 } },
    props: [
      P('bunk_bed', 5, 0, { rot: 90 }), P('bunk_bed', 5, 2, { rot: 90 }), P('footlocker', 4, 3, { rot: 180 }),
      P('straw_mat', 1, 1), P('table_small', 2, 1, { id: 'table' }), P('stool', 2, 2, { rot: 180 }),
      P('candle', 2, 1, { on: 'table' }), P('bread_loaf', 2, 1, { on: 'table' }),
    ] },
  { id: 'dormitory-table', role: 'dormitory', uses: ['tavern'], label: 'Общая спальня: койки и стол со свечой', size: [5, 4], floor: 'planks-dark',
    stretch: { x: { at: 3, max: 4 }, y: { at: 2, max: 2 } },
    props: [
      P('bunk_bed', 0, 0), P('footlocker', 2, 0), P('bunk_bed', 3, 0),
      P('stool', 3, 2, { rot: 90 }), P('table_small', 4, 2, { id: 'table' }),
      P('bunk_bed', 0, 3, { rot: 180 }), P('washbasin', 4, 3, { rot: 180 }),
      P('candle', 4, 2, { on: 'table' }), P('mug', 4, 2, { on: 'table' }),
    ] },
]

const catalog = {
  schema: 'skazanie:room-prefabs/v1',
  description: 'Заготовки комнат: обстановка по клеткам, которую генератор подбирает под готовую комнату. Источник — tools/build-room-prefabs.mjs, формат и правила — docs/room-prefabs.md.',
  roles: ['hall', 'salon', 'dining', 'study', 'library', 'bedroom', 'guest', 'servants', 'dormitory', 'kitchen', 'store', 'armory', 'workshop', 'barracks', 'corridor', 'chapel', 'cell', 'shop', 'smithy'],
  uses: ['dwelling', 'tavern', 'shop', 'manor', 'smithy', 'barracks', 'mill', 'temple', 'keep', 'hideout'],
  prefabs,
}

// Компактная запись: предмет — одна строка.
const lines = ['{', `  "schema": ${JSON.stringify(catalog.schema)},`, `  "description": ${JSON.stringify(catalog.description)},`, `  "roles": ${JSON.stringify(catalog.roles)},`, `  "uses": ${JSON.stringify(catalog.uses)},`, '  "prefabs": [']
prefabs.forEach((prefab, index) => {
  const { props, ...head } = prefab
  const headText = Object.entries(head).map(([key, value]) => `${JSON.stringify(key)}: ${JSON.stringify(value)}`).join(', ')
  lines.push(`    { ${headText},`, '      "props": [')
  props.forEach((prop, at) => lines.push(`        ${JSON.stringify(prop)}${at + 1 < props.length ? ',' : ''}`))
  lines.push('      ] }' + (index + 1 < prefabs.length ? ',' : ''))
})
lines.push('  ]', '}', '')
const text = lines.join('\n')

const ids = new Set()
for (const prefab of prefabs) {
  if (ids.has(prefab.id)) throw new Error(`заготовка ${prefab.id} повторяется`)
  ids.add(prefab.id)
}

if (process.argv.includes('--check')) {
  const current = readFileSync(target, 'utf8').replace(/\r\n/g, '\n')
  if (current !== text) {
    console.error('data/room-prefabs-v1.json отстал от tools/build-room-prefabs.mjs: запусти без --check')
    process.exit(1)
  }
  console.log(`каталог совпадает: ${prefabs.length} заготовок`)
} else {
  writeFileSync(target, text)
  const roles = {}
  for (const prefab of prefabs) roles[prefab.role] = (roles[prefab.role] ?? 0) + 1
  console.log(`${prefabs.length} заготовок:`, Object.entries(roles).map(([role, count]) => `${role} ${count}`).join(', '))
}
