type PatrolStop = [x:number, z:number, pause:number, yaw:number]

// Условия те же, что в geometry/stormberg/residents/patrol.rs. Длины берём
// между округлёнными точками каталога, иначе ошибка периода накопится за сутки.
export function patrol(b:{id:string;x:number;z:number;yaw:number},p:{route?:PatrolStop[]},index:number) {
  const route=p.route
  if (!route || route.length<2) return
  const c=Math.cos(b.yaw),s=Math.sin(b.yaw)
  const world=route.map(([x,z])=>[+(b.x+x*c+z*s).toFixed(4),+(b.z-x*s+z*c).toFixed(4)])
  let offset=0, period=0
  for (const ch of b.id+'-resident-'+index) offset=(Math.imul(offset,31)+ch.charCodeAt(0))>>>0
  const legs=route.map(([x,z,pause,yaw],i)=>{
    const [u,v]=world[i], [a,d]=world[(i+1)%route.length]
    const [nx,nz]=route[(i+1)%route.length]
    const rest=Math.round(pause*1000)
    const walk=Math.round(Math.hypot(u-a,v-d)*1000/1.24)
    period+=rest+walk
    return {x,z,yaw,rest,walk,dx:nx-x,dz:nz-z}
  })
  return {offset,period,legs}
}

const resumeMs = 650
export type PatrolTime = number | { held: number; resumed?: number; fraction: number }

export function patrolClock() {
  let held: number | undefined, resumed: number | undefined
  return {
    sync(stamp: number | undefined, now: number) {
      if (stamp !== undefined) {
        held = stamp
        resumed = undefined
      } else if (held !== undefined) resumed ??= now
    },
    read(now: number): PatrolTime {
      if (held === undefined) return now
      if (resumed === undefined) return {held, fraction:0}
      const fraction = Math.max(0, (now-resumed)/resumeMs)
      if (fraction < 1) return {held,resumed,fraction}
      held = resumed = undefined
      return now
    },
  }
}

export function patrolStep(p:{x:number;z:number;yaw:number},path:NonNullable<ReturnType<typeof patrol>>,time:PatrolTime) {
  let ms = typeof time === 'number' ? time : time.held
  const paused = typeof time !== 'number' && time.resumed === undefined
  if (typeof time !== 'number' && time.resumed !== undefined) {
    // Догоняем текущую фазу по самому маршруту, без рывка сквозь дома.
    // Долгое голосование не должно прокрутить несколько пропущенных кругов.
    const elapsed = time.resumed-time.held
    const delta = elapsed-Math.round(elapsed/path.period)*path.period
    const t = time.fraction
    ms += delta*t*t*(3-2*t)+resumeMs*t
  }
  let t=(Math.floor(ms)+path.offset)%path.period
  for (const leg of path.legs) {
    if (t<leg.rest) {
      p.x=leg.x
      p.z=leg.z
      p.yaw=leg.yaw
      return false
    }
    t-=leg.rest
    if (t<leg.walk) {
      p.x=leg.x+leg.dx*t/leg.walk
      p.z=leg.z+leg.dz*t/leg.walk
      p.yaw=Math.atan2(leg.dx,leg.dz)
      return !paused
    }
    t-=leg.walk
  }
  return false
}

export type ResidentPause={id:string;heldAt:number;expiresAt:number}

// Сервер останавливает только собеседника. После закрытия догоняем его фазу
// по тем же отрезкам, что и при возобновлении общего движения после боя.
export function residentClocks(){
  const active=new Map<string,{clock:ReturnType<typeof patrolClock>;until:number}>()
  return {
    clear(){active.clear()},
    sync(pauses:ResidentPause[]|undefined,now:number){
      const seen=new Set<string>()
      for(const row of pauses??[]){
        if(!row.id||!Number.isSafeInteger(row.heldAt)||!Number.isSafeInteger(row.expiresAt)||row.expiresAt<=now)continue
        const clock=active.get(row.id)?.clock??patrolClock()
        clock.sync(row.heldAt,now)
        active.set(row.id,{clock,until:row.expiresAt})
        seen.add(row.id)
      }
      for(const [id,p] of active)if(!seen.has(id)){
        p.until=Math.min(now,p.until)
        p.clock.sync(undefined,p.until)
        if(typeof p.clock.read(now)==='number')active.delete(id)
      }
    },
    read(id:string,now:PatrolTime):PatrolTime{
      if(typeof now!=='number')return now
      const p=active.get(id)
      if(!p)return now
      if(now>=p.until)p.clock.sync(undefined,p.until)
      const time=p.clock.read(now)
      if(typeof time==='number')active.delete(id)
      return time
    },
  }
}

// При запуске WebGL обработчик fetch может ждать несколько секунд после
// получения ответа. Время сети берём у браузера, без очереди главного потока.
export function clockSample(stamp:number,start:number,end:number,
  timing:Pick<PerformanceResourceTiming,'requestStart'|'responseStart'>|undefined,origin:number){
  if(!Number.isSafeInteger(stamp)||stamp<=0)return
  if(timing&&timing.requestStart>0&&timing.responseStart>=timing.requestStart&&
     origin+timing.requestStart>=start-2&&origin+timing.responseStart<=end+2){
    start=origin+timing.requestStart
    end=origin+timing.responseStart
  }
  if(end<start||end-start>300)return
  return stamp-(start+end)/2
}
