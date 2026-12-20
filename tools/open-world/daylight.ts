// Общий отсчёт с sk-world-time/weather.rs, начало партии в 08:00.
// Автоматический цикл образца не записывает время в партию.
export const nightLight={value:0}, amberLight={value:0}
const modes=['auto','night','morning','day','evening'] as const
const hours={night:0,morning:6.25,day:13,evening:19.5}
const titles={auto:'По часам мира',night:'Ночь',morning:'Рассвет',day:'День',evening:'Закат'}
function smooth(t:number){
  const u=Math.min(1,Math.max(0,t))
  return u*u*(3-2*u)
}
export function sunlight(hour:number){
  const night=1-smooth((hour-5)/2.3)+smooth((hour-19.35)/2.65)
  const amber=(1-night)*(1-smooth((hour-5)/3.2)+smooth((hour-17)/2.5))
  return {night,amber}
}
function approach(param:{value:number},target:number,k:number){
  const next=param.value+(target-param.value)*k
  param.value=Math.abs(target-next)<.001?target:next
}
export function lightingClock(party:boolean, requested:string|null){
  let mode=modes.find(m=>!party&&m===requested)??'auto'
  let first=true,lastHour=-1,goal=sunlight(12)
  return {
    next(){
      mode=modes[(modes.indexOf(mode)+1)%modes.length]
      return mode==='auto'?titles.auto:'Предпросмотр света · '+titles[mode]+' · T — сменить'
    },
    mode:()=>mode,
    hour:()=>lastHour,
    // В партии клавиша T меняет только освещение. Часы и жители общие.
    minuteOfDay:(minutes:number)=>party?(480+Math.floor(minutes))%1440:Math.floor(lastHour*60)%1440,
    advance(dt:number,seconds:number,minutes:number){
      const h=mode!=='auto'?hours[mode]:party?(8+minutes/60)%24:(13+Math.floor(seconds)/60)%24
      if(h!==lastHour){lastHour=h;goal=sunlight(h)}
      const k=first?1:1-Math.exp(-dt*3.6)
      first=false
      approach(nightLight,goal.night,k)
      approach(amberLight,goal.amber,k)
    },
  }
}
