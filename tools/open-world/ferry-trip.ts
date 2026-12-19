export const docks={
  south:{x:1046.7,z:670.3,phase:0,side:1},
  north:{x:1017.25,z:602.5,phase:24,side:-1},
} as const
export type Bank=keyof typeof docks
export function bankAt(x:number,z:number){
  return (['south','north'] as const).find(id=>Math.hypot(x-docks[id].x,z-docks[id].z)<=4.5)
}

// Время парома общее для груза, команды и пассажира. Сначала заканчиваем
// погрузку, у другого берега высаживаем пассажира до обмена грузом.
export function ferryTrip(from:Bank,start:number) {
  const to:Bank=from==='south'?'north':'south'
  const departure=start+(docks[from].phase+2.5-start%48+48)%48
  const wait=(departure-start)/4
  const boarding=3, sailing=16
  let elapsed=0
  return (dt:number)=>{
    elapsed+=dt
    const board=Math.max(0,Math.min(1,(elapsed-wait)/boarding))
    const ride=Math.max(0,Math.min(1,(elapsed-wait-boarding)/sailing))
    const exit=Math.max(0,Math.min(1,(elapsed-wait-boarding-sailing)/boarding))
    const time=Math.min(start+elapsed*4,departure)+ride*19
    const stage=elapsed<wait?'waiting':board<1?'boarding':ride<1?'sailing':exit<1?'landing':'done'
    return {stage,time,from,to,board,exit} as const
  }
}

export const haulDocks={
  upstream:{x:1035,z:675,yaw:.34},
  downstream:{x:870,z:752,yaw:.71},
  portage:{x:837,z:794,yaw:1.24},
  willow:{x:631,z:998,yaw:.93-Math.PI},
} as const
export type HaulBank=keyof typeof haulDocks
const destination={upstream:'downstream',downstream:'upstream',portage:'willow',willow:'portage'} as const
export function haulDestination(from:HaulBank):HaulBank{
  return destination[from]
}
export function haulBankAt(x:number,z:number){
  return (['upstream','downstream','portage','willow'] as const).find(id=>Math.hypot(x-haulDocks[id].x,z-haulDocks[id].z)<=4.5)
}
