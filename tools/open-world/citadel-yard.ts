import type { Prop } from './interiors-layout'

// Мировые координаты нужны и для экспорта в Rust, и для общих уличных
// инстансов. В середине двора остаются два пересекающихся прохода.
function prop(key:string, x:number, z:number, w:number, h:number, d:number, turn=0, y=0): Prop {
  return {key,x,z,w,h,d,turn,y}
}

const lamp = (x:number,z:number) => prop('sk_lamp_post',x,z,.56,3.22,.6)
const bench = (x:number,z:number,turn=0) => prop('bench',x,z,2.52,.56,.63,turn)
const crate = (x:number,z:number) => prop('crate_wooden',x,z,.98,.98,.98)
const barrel = (x:number,z:number) => prop('barrel',x,z,.88,1.15,.88)
const yard = [
  // У ворот и у крыльца. Посты караула стоят в просветах между фонарями.
  lamp(998.6,133.7),lamp(1009.4,133.7),
  lamp(997.7,122.4),lamp(1010.3,122.4),
  bench(994.8,122.5),bench(1013.2,122.5),
  bench(991.5,134.8,2),bench(1016.5,134.8,2),
  // Обоз у западной стены. Оглобли первой повозки направлены к выезду.
  prop('extra_merchant_wagon',986.2,123.5,4.78,1.98,2.29),
  prop('extra_merchant_wagon',981.9,113.8,4.58,1.88,2.19,-1),
  prop('detail_hay_bales',981.9,123.5,2.46,1.26,1.44,1),
  prop('detail_hay_bales',979.5,114.3,2.63,1.15,1.48,1),
  prop('sk_water_trough',982.2,119,2.62,.94,1.1),
  prop('sk_hitching_post',984.5,119,.78,1.46,.42),
  lamp(980.2,121.3),crate(982,109.8),crate(983.2,109.8),barrel(980.8,109.8),
  // Караульный шатёр и сменная ведомость. Доска развёрнута лицом к проходу.
  prop('extra_command_tent',1021.6,123.7,4.72,3.83,4.72,2),
  prop('detail_notice_board',1016.7,124.4,2.16,2.35,.49,2),
  lamp(1015,124.4),bench(1025.4,123,1),
  prop('extra_command_tent',1024.1,107.8,4.4,3.53,4.4),
  barrel(1024.9,111.2),barrel(1023.8,111.5),crate(1024.9,112.3),
  // Разгрузка и скамья под знамёнами на внутренней стороне южной стены.
  crate(984.2,134.6),crate(985.3,134.6),barrel(985.1,133.4),lamp(987.2,134.7),
  prop('kenney_town_banner_green',988,137.04,.18,2.81,1.53,1,2.04),
  prop('kenney_town_banner_green',1020,137.04,.18,2.81,1.53,1,2.04),
  bench(1021.7,134.7,2),lamp(1024.2,134.7),
]

export const yardObstacles = yard.filter(p=>p.y===0).map(({x,z,w,d,turn})=>({
  x,z,width:turn%2 ? d : w,depth:turn%2 ? w : d,yaw:0,
}))

export function citadelYard(post:{x:number,y:number,z:number},heightAt:(x:number,z:number)=>number): Prop[] {
  return yard.map(p=>({...p,x:p.x-post.x,z:p.z-post.z,y:heightAt(p.x,p.z)-post.y+p.y-.035}))
}
