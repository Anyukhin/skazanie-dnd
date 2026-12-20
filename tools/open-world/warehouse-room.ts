import type {Building} from './buildings'
import type {Prop,Resident} from './interiors-layout'
import {stores} from './harbor-plan'

export const warehouseRooms:Building[]=stores.map((s,i)=>({
  id:'astohan-stormberg-warehouse-'+i,placeId:'astohan-stormberg',name:s.name,
  model:'Hall',kind:'hall',x:s.x,z:s.z,y:1.04,yaw:s.yaw,width:12*s.scale,depth:10*s.scale,
}))

export function furnishWarehouse(b:Building):{props:Prop[];cast:Resident[]}{
  const cloth=b===warehouseRooms[0]
  const [x,z]=cloth?[-1.5,.3]:[0,.4]
  const info=cloth?
    {name:'Весовщица Хельга',action:'Говорить',text:'Этот синий шёлк я уже дважды перевесила. Вчера рулон был тяжелее на три фунта. За ночь кто-то снял с него мокрую парусину.'}:
    {name:'Парусный мастер Лейф',action:'Говорить',text:'Видите два шва на полотне? Один мой, другой сына. Завтра поднимем на «Приливе», и сразу станет видно, кто из нас лучше держит иглу.'}
  return {props:[],cast:[{x,z,outside:false,yaw:cloth?1.38:0,role:cloth?'учётчица грузов':'парусный мастер',info}]}
}
