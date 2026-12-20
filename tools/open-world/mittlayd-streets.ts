import type { Building } from './buildings'
import type { Prop } from './interiors-layout'
import { heightAt } from './terrain'
import { places } from './world'

const square = places.find(p => p.id === 'astohan-mittlayd')!

// Координаты от центра площади. Оставляем свободными тракт, переулки
// и проход от мельницы вдоль западной стены постоялого двора.
type Tree = [number, number, 'oak' | 'crown', number]
export const millGardens: Tree[] = [
  [-8.25,-11.45,'crown',7.9], [11.95,-11.9,'oak',8.4],
  [-20.3,-4.2,'oak',8.6], [15.1,-3.3,'crown',7.5],
  [-4.25,10.55,'crown',6.9], [8.9,14.4,'oak',7.8],
  [-22.8,-19.4,'crown',7.1], [16.65,-19.5,'crown',6.6],
  [-7.1,-31.6,'oak',8.2], [-14.45,-37.4,'crown',7.7],
  [-26.6,-33.8,'oak',9.4], [-20.9,-44.3,'crown',7.9],
  [30.7,-11.55,'oak',8.2], [34.6,6.8,'crown',7.4],
  [-31.35,3.8,'crown',8.4], [-26.3,25.9,'crown',8.3],
  [-7.3,36.8,'oak',8.8], [5.9,32.7,'crown',6.8], [13.5,23.2,'oak',8.1],
  [-28.2,17.8,'crown',6.4],
]

export function dressMillSquare(buildings: Building[], lots: Prop[][]) {
  const yards = buildings.flatMap((b,i) => b.placeId === square.id ? [{b,props:lots[i]}] : [])
  if (!yards.length) return
  function place(key:string, dx:number, dz:number, w:number, h:number, d:number, turn=0, note?: [string,string]) {
    const x = square.x + dx, z = square.z + dz
    // Держим декор в группе ближайшего дома даже на дальнем краю сада.
    const distance = ({b}:typeof yards[number]) => (x-b.x)**2 + (z-b.z)**2
    const {b,props} = yards.reduce((a,t) => distance(a) < distance(t) ? a : t)
    const c = Math.cos(b.yaw), s = Math.sin(b.yaw)
    props.push({
      key, w, h, d, turn, relocated:true, y:heightAt(x,z)-b.y-.035,
      x:(x-b.x)*c-(z-b.z)*s, z:(x-b.x)*s+(z-b.z)*c,
      info:note && {name:note[0],action:'Осмотреть',text:note[1]},
    })
  }
  const lamp = (x:number,z:number) => place('sk_lamp_post',x,z,.57,2.96,.6)
  const flowers = (x:number,z:number,turn=0) => place('detail_flower_bed',x,z,2.65,.71,1.04,turn)
  const bench = (x:number,z:number,turn=0) => place('bench',x,z,2.38,.54,.58,turn)
  // Общий бортик вокруг ствола. При старом сохранении внутри посадки
  // можно отойти к ближайшему краю, как у переставленных городских скамеек.
  for (const [x,z] of millGardens) place('detail_garden_bed',x,z,1.62,.49,1.55)

  // Место ожидания у колодца, напротив гильдии.
  place('detail_town_well',-2.25,8.35,2.45,3.23,2.12,0,
    ['Колодец лодочников','На вороте мелкие зарубки. Когда река мелеет, перевозчики считают, сколько оборотов уходит на полное ведро.'])
  bench(-2,12.12)
  lamp(-4.6,8.87)
  flowers(4.08,11.88)
  place('detail_fishing_nets',7.25,12.03,2.62,1.96,1.13,0,
    ['Сети гильдии','Вместо грузил на нижнем шнуре висят обкатанные водой черепки. На одном уцелел синий глазок.'])

  // Между лавкой и домом рыбака — двор для перегрузки муки.
  // С торца можно зайти к корзинам, с улицы — подкатить тележку.
  place('kenney_town_fence',-22.6,25.5,.21,1.05,2.96)
  place('kenney_town_fence',-23.6,28.6,.21,1.05,2.96,1)
  place('sk_basket',-16.6,25.55,.84,.59,.78)
  place('sk_basket',-15.35,25.72,.72,.52,.65)
  place('kenney_town_cart_high',-3.1,15.2,1.65,1.37,2.68,1)
  place('detail_flour_bin',-11.65,29.78,1.19,1.22,1.11)
  lamp(-5.65,16.17)

  // Два двора у тракта. Грузы остаются у стены, вид на лопасти открыт.
  bench(-17.6,-3.35,1)
  place('detail_lumber_pile',-24.45,-5.7,2.7,1.18,1.24,1)
  place('sk_water_trough',23.88,-9.76,2.37,1.03,1.15,1)
  lamp(13.02,-3.46)
  place('detail_coal_pile',19.78,9.52,2.4,1.1,1.7)
  place('detail_sawhorse',15.84,8.72,2.1,1.27,1.18,1)
  flowers(13.1,-15.52)
  flowers(-7.7,-8.7,1)

  // Тропа на север между двором и мельницей выходит к парным фонарям.
  place('detail_sign_post_city',-8.55,-18.42,1.38,2.64,.52,0,
    ['Указатель к парому','Под красной стрелкой с рыбой выжжено «К парому — за дом старосты, потом прямо к реке».'])
  lamp(-13.54,-17.07)
  place('detail_hay_bales',-15.56,-18.05,2.64,1.16,1.63)
  place('kenney_town_cart',-7.33,-25.92,2.25,1.67,1.48,1)
  lamp(-8.13,-29.12)
  bench(-8.05,-34.17)
  place('detail_lumber_pile',-17.32,-38.7,3.12,1.14,1.5)
  place('detail_fishing_nets',-22.85,-42.14,2.57,1.98,1.18)
  lamp(-14.76,-45.3)
}
