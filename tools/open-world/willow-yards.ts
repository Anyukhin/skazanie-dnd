import type { Building } from './buildings'
import type { Prop } from './interiors-layout'
import { heightAt } from './terrain'
import { fordId } from './willow-ground'

// Ствол внутри кадки. Единственная коллизия у посадки — её бортик,
// поэтому со старой позиции внутри можно выйти в ближайшую сторону.
export const fordTrees = [
  [608.55,980.25,8.5,'crown'], [622.7,988.15,9.3,'oak'],
  [610.3,997.5,7.3,'crown'], [597.65,994.5,8.4,'oak'],
  [597.1,976.9,10.8,'crown'], [614.2,1000.27,6.45,'crown'],
  [609.4,1006.25,9.4,'oak'], [599.7,1009.4,7.7,'crown'],
] as const

export function fordYard(b:Building):Prop[] {
  const props:Prop[]=[]
  if (b.placeId!==fordId) return props
  const c=Math.cos(b.yaw), s=Math.sin(b.yaw)
  function add(key:string,x:number,z:number,w:number,h:number,d:number,turn=0,note?:[string,string]) {
    const u=x-b.x,v=z-b.z
    props.push({key,x:c*u-s*v,z:s*u+c*v,turn:turn-Math.round(2*b.yaw/Math.PI),
      w,h,d,relocated:true,y:heightAt(x,z)-b.y-.035,
      info:note && {name:note[0],action:'Осмотреть',text:note[1]}})
  }
  const lamp=(x:number,z:number)=>add('sk_lamp_post',x,z,.56,2.9,.61)
  const bed=(x:number,z:number,turn=0)=>add('detail_flower_bed',x,z,2.65,.72,1.08,turn)
  const sack=(x:number,z:number,turn=0)=>add('detail_flour_bin',x,z,1.22,1.04,1.09,turn)
  const tub=(x:number,z:number)=>add('barrel',x,z,.84,1.1,.84)
  const plot=(i:number)=>add('detail_garden_bed',fordTrees[i][0],fordTrees[i][1],1.7,.53,1.68)

  if (b.kind==='hall') {
    // За приёмным столом оставляем проход для Ренаты.
    add('map_table',618,985,2.12,1.02,1)
    lamp(619.6,985.04)
    add('extra_merchant_wagon',612.35,984.86,3.54,1.91,1.91,2,
      ['Подвода с плетёными бортами','В щелях между прутьями белеет мука. На дне лежат две пустые рогожи.'])
    sack(611.03,986.62)
    sack(612.47,986.65,1)
    add('detail_hay_bales',621.23,984.57,2.14,1.19,1.6)
    tub(621.71,985.98)
    add('sk_basket',620.59,986.11,.84,.59,.78)
    plot(0)
    plot(1)
    lamp(622.72,991.62)
  } else if (b.kind==='shop') {
    add('detail_scales_table',605,990,2.05,1.36,1.12,1)
    sack(603.59,990.38)
    add('crate_wooden',602.34,990.43,1,1.05,1)
    add('detail_cloth_bolts',606.17,981.98,1.92,1.1,1.03,1)
    lamp(606.37,987.49)
    bed(599.8,990.39)
    plot(4)
  } else if (b.model==='Oak') {
    add('detail_sawhorse',599.53,996.42,2,1.04,1.02)
    add('sk_basket',600.7,995.28,.86,.63,.77)
    add('sk_basket',599.58,995.3,.73,.47,.69)
    add('detail_lumber_pile',604.94,996.59,2.44,1.22,1.12)
    add('bench',607.36,999.26,2.45,.54,.59,1)
    lamp(607.24,996.82)
    bed(607.54,1002.77,1)
    plot(2)
    plot(3)
    plot(7)
  } else {
    add('detail_fishing_nets',620.96,1001.56,2.59,1.93,1.15,2)
    add('extra_rope_coils',622.24,1000.06,1.45,.5,1.1)
    add('detail_rowboat',615.11,996.7,3.76,1.12,1.68,0,
      ['Лодка на просушке','Вместо одной из уключин вбит колышек. На боку мелом записаны длина и ширина новой доски.'])
    tub(614.42,994.95)
    add('detail_lobster_cage',616,994.98,1.34,.9,1.02)
    lamp(619.35,1001.35)
    bed(615.01,1002.06)
    plot(5)
    plot(6)
  }
  return props
}
