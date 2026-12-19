import type { CaravanRoute } from './caravan-routes'

export const caravanPace=1.38
const pace=caravanPace
const ramp=1.5
const turnTime=9
const rest=11

// Абсолютное время сохраняет фазу рейса при выгрузке с дальней дороги.
// Площадь под трапецией скорости равна длине участка, включая разгон и торможение.
export function caravanMotion(route:CaravanRoute,seconds:number) {
  const end=route.length, middle=route.stops[1].meters
  const half=end/pace+2*ramp+rest+turnTime+6
  const cycle=Math.floor(seconds/(2*half))
  const phase=seconds-cycle*2*half
  const back=phase>=half
  let t=phase%half
  const first=back?end-middle:middle
  const initial=(2*cycle+Number(back))*Math.PI
  function pose(distance:number,speed:number,turn=0) {
    return {meters:back?end-distance:distance,travelled:(2*cycle+Number(back))*end+distance,
      speed,heading:initial+Math.PI*turn,turn}
  }
  function drive(start:number,length:number) {
    const duration=length/pace+ramp
    const left=duration-t
    if(t<ramp)return pose(start+pace*t*t/(2*ramp),pace*t/ramp)
    if(left<ramp)return pose(start+length-pace*left*left/(2*ramp),pace*left/ramp)
    return pose(start+pace*(t-ramp/2),pace)
  }
  if(t<first/pace+ramp)return drive(0,first)
  t-=first/pace+ramp
  if(t<rest)return pose(first,0)
  t-=rest
  if(t<(end-first)/pace+ramp)return drive(first,end-first)
  t-=(end-first)/pace+ramp+3
  const u=Math.max(0,Math.min(1,t/turnTime))
  return pose(end,0,u*u*(3-2*u))
}

// Плоскость опоры по следам левого и правого колёс на обеих осях.
// Поперечный уклон особенно заметен на спуске к Зеркальному озеру.
export function carriagePlane(height:(x:number,z:number)=>number,x:number,z:number,
  yaw:number,span:number,track:number){
  const c=Math.cos(yaw),s=Math.sin(yaw)
  const leftFront=height(x+s*span-c*track,z+c*span+s*track)
  const rightFront=height(x+s*span+c*track,z+c*span-s*track)
  const leftRear=height(x-s*span-c*track,z-c*span+s*track)
  const rightRear=height(x-s*span+c*track,z-c*span-s*track)
  const pitch=-Math.atan2(leftFront+rightFront-leftRear-rightRear,4*span)
  const roll=Math.atan2((rightFront+rightRear-leftFront-leftRear)*Math.cos(pitch),4*track)
  return {pitch,roll,height:(leftFront+rightFront+leftRear+rightRear)/4}
}

// При встрече уступает возница. У героя остаётся свободный проход, а после
// освобождения дороги обоз продолжает с прежнего места без скачка по времени.
export function yieldToWalker(along:number,side:number,previous:number,dt:number){
  const limit=along>0&&Math.abs(side)<1.36
    ?Math.max(0,Math.min(1,(along-2.25)/1.85)):1
  const factor=Math.min(limit,previous+dt*1.35)
  return factor<.04&&limit<.04?0:factor
}
