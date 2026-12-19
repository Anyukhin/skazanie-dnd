import type {CityErrand} from '../../src/types'
import type {HaulBank} from './ferry-trip'
import type {partyLink} from './party-link'
import type {Interaction} from './interiors-layout'
import type {Place} from './world'
import {haulGoal,lowerWharf,portageGoal,willowPier,receiverGoal,scalesGoal,localDestination} from './city-guide'

export const landing={upstream:haulGoal,downstream:lowerWharf,portage:portageGoal,willow:willowPier}
export const sailLabel={upstream:'Отправиться на Низовую пристань',downstream:'Вернуться в Митглайд',
  portage:'Отправиться в Ивовый Брод',willow:'Вернуться к волоку'}
const stations={
  receiver:{name:receiverGoal.name,action:'Сверить груз',text:''},
  scales:{name:scalesGoal.name,action:'Проверить вес',text:''},
}
type Stop=HaulBank|keyof typeof stations
const resident={receiver:receiverGoal.id,scales:scalesGoal.id,downstream:lowerWharf.id}
export function stationAt(x:number,z:number,order?:CityErrand){
  if(order?.route!=='willow'||order.done||!order.choices.length)return
  if(order.resident_id===receiverGoal.id&&Math.hypot(x-618,z-985)<=2.6)return stations.receiver
  if(order.resident_id===scalesGoal.id&&Math.hypot(x-605,z-990)<=2.6)return stations.scales
}
export function stationId(target:Interaction){
  if(target===stations.receiver)return 'receiver'
  if(target===stations.scales)return 'scales'
}

export function footGoal(stop:Stop,order?:CityErrand,preview=false):Place|undefined{
  const willow=order?.route==='willow'&&!order.done
  if(stop==='upstream'){
    if(order?.route==='cargo'&&order.stage<5||willow&&order.stage<11)return
    return localDestination(order?.stage===1?'Где Герд?':'Где Йост?','astohan-mittlayd')
  }
  if(stop==='downstream')return preview||willow&&order.stage>=4&&order.stage<=8?portageGoal:undefined
  if(stop==='portage')return lowerWharf
  if(willow&&order.stage===6)return scalesGoal
  if(willow&&(order.stage===5||order.stage===7))return receiverGoal
  if(stop!=='willow')return willowPier
  return preview?receiverGoal:undefined
}

export function haulMenu(stop:Stop,order?:CityErrand,preview=false){
  const willow=order?.route==='willow'
  const booked=order?.route==='cargo'||willow
  const allowed=stop==='downstream'||stop==='willow'||stop==='upstream'&&(preview||booked)
    ||stop==='portage'&&(preview||willow&&order.stage>=4)
  const here=stop==='downstream'||stop==='receiver'||stop==='scales'?resident[stop]:undefined
  const choices=order&&!order.done&&here&&order.resident_id===here?order.choices:[]
  const exchange=choices.find(c=>c.id==='exchange-cargo')
  const trip=allowed?(exchange?'Вернуться без обмена':sailLabel[stop]):undefined
  const goal=footGoal(stop,order,preview)
  const clue=stop==='scales'&&choices.length?order?.hint:undefined
  let text=order?.hint||''
  if(stop==='upstream'&&!allowed&&!order?.route){
    text=order?.stage===1?'За груз отвечает Герд на мельнице. Спросите его о дальнем рейсе.'
      :'По мосту переходят на другой берег. Отсюда везут зерно вниз по реке. Спросите Фему в таверне о последнем помоле, затем договоритесь с Гердом на мельнице.'
  }else if(choices.length&&order){
    text=clue?order.line:[order.line,order.hint].filter(Boolean).join('\n')
  }else if(!text){
    text=stop==='upstream'?'За поворотом реки — Низовая пристань. Дальше до Ивового Брода идут с пересадкой у моста.'
      :stop==='downstream'?portageGoal.summary:stop==='portage'?lowerWharf.summary:willowPier.summary
  }
  const walkFirst=goal&&(stop==='downstream'&&goal===portageGoal||stop==='willow'||stop==='portage'&&(!willow||order.stage>=9))
  return {text,choices,exchange,trip,goal,walkFirst,clue}
}

// Во время открытого меню спутник может принять груз или завершить поручение.
export function openHaulMenu(stop:Stop,link:ReturnType<typeof partyLink>,preview:boolean,
  more:HTMLButtonElement,words:HTMLElement,sail:()=>void,guide:(place:Place)=>void){
  let busy=false,closed=false,message='',previous='',showClue=false
  function draw(){
    if(closed)return
    const order=link.errands()['last-milling']
    const disabled=busy||!link.ready()
    const state=JSON.stringify([order,disabled,message,showClue])
    if(previous===state)return
    previous=state
    const {text,choices,trip,goal,walkFirst,clue}=haulMenu(stop,order,preview)
    words.textContent=[message,text,showClue&&clue].filter(Boolean).join('\n')
    link.stock.replaceChildren()
    more.hidden=true
    function button(label:string,run:()=>void,choice?:string){
      const b=more.hidden?more:document.createElement('button')
      if(b!==more)link.stock.append(b)
      b.hidden=false
      b.textContent=label
      b.disabled=disabled
      b.onclick=run
      if(choice)b.dataset.choice=choice
      else delete b.dataset.choice
    }
    for(const choice of choices)button(choice.label,async()=>{
      if(busy||closed)return
      busy=true
      draw()
      try{
        message=await link.advance('last-milling',order.resident_id,choice.id)
      }catch(error){
        message=error instanceof Error?error.message:'Не удалось подтвердить действие. Проверьте поручение.'
      }finally{
        busy=false
        draw()
      }
    },choice.id)
    if(clue)button(showClue?'Убрать накладную':'Свериться с накладной',()=>{showClue=!showClue;draw()})
    if(trip&&!walkFirst)button(trip,sail)
    if(goal&&!choices.length)button('Показать путь · '+goal.name,()=>guide(goal))
    if(trip&&walkFirst)button(trip,sail)
  }
  draw()
  const unsubscribe=link.subscribe(draw)
  return ()=>{closed=true;unsubscribe();delete more.dataset.choice;link.stock.replaceChildren()}
}
