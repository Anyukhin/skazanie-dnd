import type { Building } from './buildings'
import type { Prop } from './interiors-layout'
import { heightAt } from './terrain'
import { places } from './world'

// Привязка дворов к сетке улиц Штормберга. Ближайший дом отвечает
// за видимость и коллизии двора, в том числе со стороны задней стены.
export function dressYards(buildings: Building[], lots: Prop[][]) {
  const town = places.find(p => p.id === 'astohan-stormberg')!
  const blocks = buildings.flatMap((b,i) => b.placeId === town.id ? [{ b, props: lots[i] }] : [])
  function put(key: string, east: number, south: number, w: number, h: number, d: number, turn = 0, lift = 0, story?: [string,string]) {
    const x = town.x + east, z = town.z + south
    const distance = ({b}: typeof blocks[number]) => (x-b.x)**2 + (z-b.z)**2
    const {b, props} = blocks.reduce((a,b) => distance(a) < distance(b) ? a : b)
    const c = Math.cos(b.yaw), s = Math.sin(b.yaw)
    props.push({ key, w, h, d, x: (x-b.x)*c-(z-b.z)*s, z: (x-b.x)*s+(z-b.z)*c,
      turn: turn - Math.round(b.yaw*2/Math.PI), y: heightAt(x,z)-b.y-.035+lift,
      info: story && { name: story[0], text: story[1], action: 'Осмотреть' } })
  }
  const lamp = (x:number,z:number) => put('sk_lamp_post',x,z,.56,2.95,.59)
  const crate = (x:number,z:number) => put('crate_wooden',x,z,.96,.93,.91)
  const barrel = (x:number,z:number) => put('barrel',x,z,.81,1.08,.81)
  const seat = (x:number,z:number,turn=0) => put('bench',x,z,2.42,.54,.6,turn)
  const tub = (x:number,z:number) => put('detail_washtub',x,z,1.1,.69,1.1)
  const flowers = (x:number,z:number,turn=0) => put('detail_flower_bed',x,z,2.82,.67,1.18,turn)
  const hedge = (x:number,z:number) => put('detail_street_planter',x,z,1.12,1.88,1.12)
  const rail = (x:number,z:number,turn=0) => put('kenney_town_fence',x,z,.21,1.05,2.96,turn)
  const sack = (x:number,z:number) => put('bag',x,z,.73,.92,.72)
  const rope = (x:number,z:number) => put('extra_rope_coils',x,z,1.22,.28,.96)
  const water = (x:number,z:number,turn=0) => put('sk_water_trough',x,z,2.52,.88,1.02,turn)
  const timber = (x:number,z:number,turn=0) => put('detail_lumber_pile',x,z,3.33,1.02,1.32,turn)

  // На прилавки кладём товар. Верх доски у обоих навесов Kenney
  // расположен на отметке 0,295 их высоты.
  const table = .295 * 3.18
  put('detail_lobster_cage',47.42,-6.1,1.23,.57,.79,0,table)
  put('sk_basket',48.75,-6.47,.69,.79,.69,0,table)
  put('bucket_wooden_1',48.86,-5.62,.52,.62,.52,0,table)
  put('detail_cloth_bolts',-48.73,-5.58,1.04,.98,.89,0,table)
  put('extra_scroll_pile',-47.46,-5.73,1.01,.35,.72,0,table)
  put('sk_basket',-42.82,5.48,.72,.72,.72,0,table)
  put('sk_cheese_wheel',-41.38,5.29,.68,.28,.68,0,table)
  put('sk_bread_loaf',-41.37,5.98,.85,.29,.42,0,table)
  put('sk_bread_loaf',-42.28,6.14,.72,.23,.37,0,table)

  // Боковые прилавки стоят поперёк ряда. К проходу вдоль дороги
  // обращены открытые торцы с корзинами и ящиками.
  for (const side of [-1,1]) {
    const fish = side > 0
    const x = side*55.25
    put(fish ? 'kenney_town_stall_red' : 'kenney_town_stall_green', x,5.98,2.54,3.09,3.45,0)
    put(fish ? 'sk_basket' : 'farm_crate_apple',x,5.1,.89,.73,.76,-side,.295*3.09)
    put(fish ? 'extra_rope_coils' : 'farm_crate_carrot',x,6.48,1.22,fish ? .22 : .68,.91,-side,.295*3.09)
    put(fish ? 'detail_fishing_nets' : 'detail_cloth_bolts',side*55.26,-5.84,2.62,1.64,.86,side)
    put(fish ? 'fishing_crates' : 'farm_crate_apple',side*53.75,-5.29,1.23,1.04,1.09)
    barrel(side*53.68,-6.64)
    put(fish ? 'detail_cargo_net' : 'kenney_town_cart_high',side*35.55,5.64,1.65,1.37,2.68)
    crate(side*37.13,5.34)
    lamp(side*57.17,4.76)
    put('kenney_town_stall_bench',side*35.56,-5.71,2.86,1.01,1.05,1)
  }
  sack(-37.04,-6.72)
  put('farm_crate_carrot',-37.15,-5.42,1.03,.76,.92)
  rope(36.98,-6.69)
  put('sk_basket',37.09,-5.44,.88,.93,.87)

  // Площадь и выход к храму. Между скамьями и фонтаном ходят водоносы.
  for (const s of [-1,1]) {
    flowers(s*8.9,7.44,1)
    seat(s*7.72,7.43,1)
    lamp(s*8.86,5.28)
    hedge(s*8.86,9.85)
  }
  put('sk_roadside_shrine',10.32,12.65,1.46,2.37,1.12,-1,0,
    ['Морской обет','Под крышей висят три медных кольца. На каждом выбито имя лодки.'])
  flowers(14.55,14.9,1)
  put('detail_washtub',-15.58,-3.36,1.27,.77,1.16)
  put('sk_broom',-16.14,-4.38,.29,1.55,.29)
  hedge(-12.26,4.5)
  seat(-12.36,7.07,1)
  lamp(-12.34,9.13)

  // Пекарский двор и грядки за суконными рядами.
  put('detail_bread_oven',-39.7,21.04,3.09,2.18,2.94,0,0,
    ['Общая печь','На кирпиче углём начерчена очередь домов. Первым сегодня печёт пекарь, последним — сапожник.'])
  put('detail_flour_bin',-42.13,20.55,1.19,1.22,1.11)
  sack(-42.45,21.74)
  put('detail_lumber_pile',-36.63,20.44,2.23,.72,1.02)
  put('detail_town_well',-47.11,25.39,2.5,2.59,2.48)
  put('bucket_wooden_1',-45.33,25.53,.61,.66,.61)
  rail(-55.77,21.53)
  rail(-55.77,24.53)
  rail(-54.12,26.01,1)
  put('detail_chicken_coop',-53.42,20.68,3.13,1.7,1.48)
  put('detail_garden_bed',-53.45,23.44,2.95,.71,1.38)
  put('detail_garden_bed',-49.61,21.25,2.84,.65,1.24)
  put('farm_crate_carrot',-50.24,23.11,1.16,.85,.93)

  // Обозы западного тракта и кузнечная слобода.
  put('extra_merchant_wagon',-67.45,-19.44,4.82,1.98,2.33,1)
  water(-64.09,-18.96,1)
  put('detail_hay_bales',-70.1,-19.21,2.68,1.37,1.46,1)
  put('sk_hitching_post',-64.18,-16.81,.78,1.54,.41)
  put('kenney_town_cart_high',-68.14,18.05,1.93,1.79,3.42)
  put('sk_wagon_wheel',-66.42,17.74,1.22,1.21,.23)
  put('detail_hay_bales',-64.57,16.79,2.64,1.15,1.41)
  put('extra_merchant_wagon',-54.11,-43.05,4.31,1.82,2.24,1)
  water(-54.05,-39.27)
  put('sk_hitching_post',-55.92,-39.28,.67,1.36,.41)
  put('detail_hay_bales',-53.97,-47.17,2.61,1.14,1.58)
  put('detail_millstone',-49.78,46.84,2.44,1.32,2.17)
  put('detail_sawhorse',-43.98,46.11,2.57,1.04,.92)
  timber(-43.8,47.73)
  timber(-38.77,46.72,1)
  put('sk_wagon_wheel',-41.16,46.08,1.28,1.27,.26)
  put('detail_coal_pile',-54.27,45.78,2.72,.92,1.64)
  lamp(-35.04,49.51)
  rail(-36.07,45.08)
  rail(-36.07,48.08)

  // Сад лекаря и сушильный двор у восточного рынка.
  put('detail_garden_bed',20.17,15.67,2.74,.65,1.22)
  put('detail_garden_bed',24.01,15.67,2.73,.73,1.28)
  rail(26.55,14.88)
  put('sk_basket',27.02,17.71,.84,.83,.84)
  put('detail_garden_bed',9.4,14.08,3.17,.77,1.33)
  put('detail_garden_bed',5.75,14.08,2.86,.68,1.29)
  put('detail_fishing_nets',38.36,20.02,3.78,2.13,.77)
  put('detail_fishing_nets',42.42,20.02,3.78,2.13,.77)
  tub(36.75,21.64)
  put('detail_rowboat',41.11,24.22,2.04,1.04,6.18,1,0,
    ['Шлюпка на просушке','На корме под свежей краской проступает прежнее имя — «Ласточка».'])
  put('detail_sawhorse',36.57,24.21,2.2,1.06,.92,1)
  rope(45.44,24.07)
  put('detail_cargo_net',51.28,21.01,2.38,1.26,2)
  put('extra_cargo_sled',52.4,24.51,3.71,.89,1.52)
  barrel(53.28,21.65)
  barrel(53.98,20.63)
  lamp(56.22,25.33)

  // Подступы к пристани, мастерская конопатчика и грузовой двор.
  put('extra_capstan',68.26,-4.3,1.79,1.44,1.79)
  put('extra_anchor',71.1,-4.67,2.04,.52,2.04)
  rope(69.09,-6.18)
  put('fishing_crates',63.2,-4.85,1.77,1.72,1.22)
  barrel(64.96,-4.79)
  put('detail_sail_bundle',73.98,4.79,3.09,1.12,1.42)
  put('extra_rope_coils',73.45,6.39,1.46,.32,1.24)
  lamp(73.13,-4.36)
  put('detail_fish_rack',72.45,-15.58,2.34,1.75,.71,1)
  put('detail_sawhorse',66.98,-18.94,2.68,1.23,.98)
  timber(70.67,-19.12)
  timber(65.81,31.76)
  timber(65.81,33.48)
  put('detail_rowboat',65.29,37.45,2.13,1.08,6.39,1)
  put('detail_sawhorse',65.14,39.76,2.48,.96,1.08)
  put('detail_lumber_pile',55.12,-41.43,4.11,1.32,1.86,1)
  put('extra_cargo_sled',52.33,-41.72,3.98,.94,1.74,1)
  crate(53.55,-37.32)
  barrel(54.95,-37.44)
  put('detail_sail_bundle',43.8,-51.19,3.75,1.19,1.58)
  put('detail_cargo_net',48.02,-51.21,2.34,1.19,2.14)
  rope(40.76,-51.22)

  // Сквер у гильдии и общий двор домов по Южной.
  put('detail_town_well',15.11,47.87,2.99,2.96,2.99)
  put('bucket_wooden_1',17.12,48.51,.64,.59,.65)
  put('detail_washtub',22.16,46.2,1.33,.81,1.33)
  barrel(23.62,46.26)
  barrel(24.53,46.91)
  seat(-20.67,49.37)
  flowers(-20.6,47.81)
  flowers(-24.13,47.81)
  lamp(-17.92,49.45)
  hedge(-25.73,49.16)
  put('sk_water_trough',-13.31,48.64,2.84,.86,1.16)
  rail(-27.9,47.7)
  put('extra_merchant_wagon',-34.68,60.87,4.45,1.88,2.04,1)
  put('detail_hay_bales',-34.47,57.22,2.45,1.25,1.39)
  lamp(5.62,56.59)
  put('kenney_town_cart_high',16.39,64.14,1.81,1.76,3.54)
  crate(16.33,61.32)
  sack(15.17,61.52)
}
