import { clockSample, patrolClock, residentClocks } from './resident-patrol'
import type {BattleEvent,GameState,CityErrand,CityJob,CityJobAction,RoadEvent,WorldTurns} from '../../src/types'
import type {FollowBreak,FollowFrame} from './group-follow'
import type {FieldAim} from '../../src/field-casting'
import type {FieldEffect} from '../../src/field-effects'
import type {WorldSpellPoint} from '../../src/types'
import type {WorldCombat, WorldCombatPick} from '../../src/open-world-combat'
import type { createPartyActors } from './party-actors'
import type {Bank,HaulBank} from './ferry-trip'
import {buildings} from './buildings'
import {worldDistance} from './world-space'
import {shopOpen} from './resident-schedule'
import shops from '../../data/stormberg-shops.json'

type Point={x:number,z:number,jump?:true,floor?:1}
const channel='skazanie:stormberg'
export const inParty=window.parent!==window&&new URLSearchParams(location.search).get('party')==='1'
export function partyLink(actors:ReturnType<typeof createPartyActors>,restore:(x:number,z:number,transition?:boolean,floor?:0|1)=>void,notify:(message:string)=>void){
  const stock=document.createElement('div')
  stock.id='stock'
  document.getElementById('read')!.append(stock)
  const send=(data:object)=>window.parent.postMessage({channel,...data},location.origin)
  let session:{campaign:string,actor:string}|undefined
  let members:FollowFrame['heroes']=[]
  let currentLocation:string|undefined
  let overlay=false
  let followListener:(id?:string,catching?:boolean)=>void=()=>{}
  let clockOffset=0
  const patrols=patrolClock()
  const conversations=residentClocks()
  const serverNow=()=>Date.now()+clockOffset
  async function syncClock(retry=true){
    const start=Date.now()
    try {
      const response=await fetch('/api/health',{method:'HEAD',cache:'no-store'})
      const stamp=Number(response.headers.get('x-server-time-ms'))
      if(!response.ok||!stamp)return
      const timing=performance.getEntriesByName(response.url,'resource').at(-1) as PerformanceResourceTiming|undefined
      const sample=clockSample(stamp,start,Date.now(),timing,performance.timeOrigin)
      if(sample!==undefined)clockOffset=sample
      else if(retry)setTimeout(()=>void syncClock(false),300)
    }catch{ /* Без сети сохраняем последнюю поправку. */ }
  }
  let controls:{
    endTalk:()=>void
    street:(residents:GameState['worldResidents'],events:BattleEvent[],combat:WorldCombat|null,unavailable?:string[])=>void
    marks:(marks:NonNullable<GameState['worldScorches']>)=>void
    weapon:(value:Pick<import('../../src/open-world-party').StreetWeapon,'key'|'armed'|'name'>|null)=>void
    aim:(aim:FieldAim|null)=>void
    act:(command:string)=>void
    chestLid:(id?:string)=>void
    effect:(effect:FieldEffect)=>void
    meeting:(id:string,walk:boolean)=>void
    ping:(point:WorldSpellPoint)=>void
  }|undefined
  let ribbon=false
  let cityPlans=new Set<string>()
  let initialized=false,closing=false,seq=0,locked=false,venue:string|null=null
  let combat:WorldCombat|null=null, turns:WorldTurns|null=null
  let submitted=0
  // Подтверждение команды и новая проекция приходят независимо. До списания
  // сервером учитываем и отправленный путь, и продолжение из очереди.
  function remaining(){
    if(!turns)return Infinity
    return turns.actor_id===session?.actor ? Math.max(0,turns.remaining_m-submitted-distance) : 0
  }
  function pickCombat(pick:WorldCombatPick){
    if(combat)send({type:'combatPick',locationId:combat.locationId,version:combat.version,...pick})
  }
  const listeners=new Set<()=>void>()
  let strength=14,minutes=0,weather='clear'
  let droppedItems:import('../../src/ground-items').GroundItem[]=[]
  let scouts:import('../../src/scout-visuals').Scout[]=[]
  let magic:import('../../src/resident-magic').ResidentMagic|undefined
  let admitted=false
  let roads:RoadEvent[]=[]
  let jobs:CityJob[]=[], heroLevel=1
  let errands:Record<string,CityErrand>={}
  function forResident(id:string){
    return Object.entries(errands).find(([,e])=>!e.done&&e.resident_id===id)
  }
  let pending:{seq:number;arrival?:(hero:Point)=>void;answer?:(reply:string)=>void;reject?:(error:Error)=>void}|undefined
  let queue:Point[]=[],distance=0,last=0,origin:Point={x:0,z:0},shop:string|undefined
  const note=document.createElement('p')
  note.setAttribute('role','status')
  function display(id?:string){
    shop=id
    stock.replaceChildren()
    const vendor=shops.vendors.find(v=>v.id===id)
    if(!vendor)return
    const building=buildings.find(b=>b.id===vendor.id)
    if(inParty&&building&&!shopOpen(building,(480+minutes)%1440)){
      note.textContent='Лавка закрыта. Приходите с 08:00 до 20:00.'
      stock.append(note)
      return
    }
    if(inParty){
      const button=document.createElement('button')
      button.disabled=!!pending||!!queue.length||closing||locked
      button.textContent='Торговать'
      button.onclick=()=>{
        if(pending||queue.length||closing||locked)return
        pending={seq:++seq}
        send({type:'shop',seq,npcId:id})
        display(id)
      }
      stock.append(button)
    }
    note.textContent=!inParty?'Купить и обменять вещи можно в партии.':pending||queue.length?'Ожидаем подтверждения…':''
    stock.append(note)
  }
  function flush(){
    if(!inParty||pending||!initialized||locked)return
    if(!queue.length){if(closing)send({type:'close'});return}
    pending={seq:++seq}
    send({type:'move',path:queue,seq})
    if(turns)submitted+=distance
    queue=[];distance=0
  }
  async function waitForWalk(){
      if(pending||queue.length)await new Promise<void>((resolve,reject)=>{
        const timeout=setTimeout(()=>{
          listeners.delete(check)
          reject(new Error('Ожидаем подтверждения движения. Попробуйте снова.'))
        },12000)
        function check(){
          flush()
          if(pending||queue.length)return
          clearTimeout(timeout)
          listeners.delete(check)
          resolve()
        }
        listeners.add(check)
        check()
      })
  }
  if(inParty){
    void syncClock()
    document.addEventListener('visibilitychange',()=>{if(!document.hidden)void syncClock()})
    window.addEventListener('keydown',e=>{
      if(!combat||e.ctrlKey||e.altKey||e.metaKey||e.repeat||e.defaultPrevented)return
      if(e.key==='Escape'||e.key==='Enter'||e.key===' '){
        e.preventDefault()
        pickCombat({key:e.key})
      }
    })
    window.addEventListener('message',e=>{
      if(e.origin!==location.origin||e.source!==window.parent||e.data?.channel!==channel)return
      const {type,hero,heroes}=e.data
      if(type==='ribbonSize'&&Number.isFinite(e.data.height)){
        document.documentElement.style.setProperty('--field-ribbon-h', Math.max(0, Math.min(innerHeight,e.data.height))+'px')
        return
      }
      if(initialized&&type==='chestLid'){
        controls?.chestLid(typeof e.data.id==='string'&&!locked?e.data.id:undefined)
        return
      }
      if(initialized&&type==='fieldAim'){
        controls?.aim(locked||closing||overlay ? null : e.data.aim)
        controls?.weapon(locked||closing||overlay ? null : e.data.weapon)
        return
      }
      if(initialized&&type==='scorches'){controls?.marks(e.data.marks);return}
      if(initialized&&!closing&&type==='fieldEffect'){controls?.effect(e.data.effect);return}
      if(initialized&&!locked&&!closing){
        if(type==='fieldControl'&&!overlay){controls?.act(e.data.command);return}
        if(type==='meeting'&&!overlay&&!turns&&typeof e.data.id==='string'){controls?.meeting(e.data.id,e.data.walk===true);return}
        if(type==='ping'){controls?.ping(e.data.ping);return}
      }
      if(type==='follow'&&initialized&&!closing&&!locked&&!overlay){
        if(e.data.target==null||typeof e.data.target==='string')followListener(e.data.target,e.data.catching===true)
        return
      }
      if(type==='flush'&&!locked){controls?.endTalk();closing=true;flush();return}
      if(type==='state'&&hero){
        const changedScene=!!session&&(session.actor!==hero.id||session.campaign!==e.data.campaign||currentLocation!==hero.locationId)
        currentLocation=hero.locationId
        if(changedScene||e.data.combat||e.data.locked)controls?.endTalk()
        if(changedScene||e.data.combat)conversations.clear()
        if(!e.data.combat)conversations.sync(e.data.worldResidentPauses,serverNow())
        patrols.sync(e.data.patrolPauseAt,serverNow())
        weather=typeof e.data.weather==='string'?e.data.weather:'clear'
        session={campaign:e.data.campaign,actor:hero.id}
        const time=/^([01]\d|2[0-3]):([0-5]\d)$/.exec(e.data.clock)
        if(time)minutes=(Number(time[1])*60+Number(time[2])+1440-480)%1440
        else if(Number.isFinite(e.data.elapsedMinutes))minutes=Math.max(0,e.data.elapsedMinutes)
        strength=Number.isFinite(hero.strength)?Math.max(1,Math.min(30,hero.strength)):10
        droppedItems=Array.isArray(e.data.droppedItems)?e.data.droppedItems:[]
        scouts=Array.isArray(e.data.scouts)?e.data.scouts:[]
        magic=e.data.magic
        members=Array.isArray(heroes)?heroes:[]
        overlay=e.data.overlay===true
        ribbon=e.data.ribbon===true
        cityPlans=new Set(Array.isArray(e.data.cityPlans)?e.data.cityPlans:[])
        document.body.classList.toggle('has-game-ribbon',ribbon)
        admitted=e.data.admitted===true
        actors.sync(hero,heroes??[])
        roads=Array.isArray(e.data.roads)?e.data.roads:[]
        jobs=Array.isArray(e.data.jobs)?e.data.jobs:[]
        heroLevel=Number.isSafeInteger(e.data.heroLevel)?e.data.heroLevel:1
        errands=e.data.errands??{}
        const change=changedScene||locked!==!!e.data.locked||venue!==(e.data.venue??null)||combat?.locationId!==e.data.combat?.locationId
        const turnChange=turns?.actor_id!==e.data.turns?.actor_id||turns?.round!==e.data.turns?.round
        if(change||turnChange)submitted=0
        else if(turns){
          const before=turns.speed_m-turns.remaining_m
          const after=e.data.turns.speed_m-e.data.turns.remaining_m
          submitted=Math.max(0,submitted-Math.max(0,after-before))
        }
        combat=e.data.combat??null
        turns=e.data.turns??null
        locked=!!e.data.locked;venue=e.data.venue??null
        if(change){
          pending?.reject?.(new Error('Обстановка изменилась.'))
          pending=undefined;closing=false;shop=undefined
        }
        if(change||turnChange){queue=[];distance=0}
        if(turnChange&&pending?.arrival)pending.reject?.(new Error('Изменился порядок ходов.'))
        if(!change&&!turnChange)pending?.arrival?.(hero)
        if(change||turnChange||!initialized||(!pending&&!queue.length&&(origin.floor!==hero.floor||Math.hypot(origin.x-hero.x,origin.z-hero.z)>.02))){
          origin={x:hero.x,z:hero.z,floor:hero.floor}
          restore(hero.x,hero.z,change,hero.floor??0)
        }
        controls?.street(e.data.residents,e.data.streetEvents??[],combat,e.data.unavailableResidents)
        initialized=true
        for(const listener of listeners)listener()
        if(shop)display(shop)
        return
      }
      if(!pending||e.data.seq!==pending.seq||!['error','ack'].includes(type))return
      const task=pending
      if(type==='error'||!task.arrival)pending=undefined
      if(type==='ack')task.answer?.(e.data.reply??'Задание обновлено.')
      else task.reject?.(new Error(e.data.message))
      if(type==='error'){
        queue=[];distance=0;submitted=0
        if(hero){origin={x:hero.x,z:hero.z,floor:hero.floor};restore(hero.x,hero.z,false,hero.floor??0)}
        if(!task.reject)notify(e.data.message)
      }
      if(shop){
        display(shop)
        if(type==='error')note.textContent=e.data.message
      }
      if(closing||shop||distance>=7)flush()
      for(const listener of listeners)listener()
    })
    send({type:'ready'})
  }
  return {
    stock,forResident,
    heroes:()=>members,
    ribbon:()=>ribbon,
    cityPlan(id:string){return cityPlans.has(id)&&!locked&&!closing&&!overlay},
    openCity(id:string){if(cityPlans.has(id)&&!locked&&!closing&&!overlay)send({type:'cityPlan',id})},
    onField(listener:NonNullable<typeof controls>){controls=listener},
    fieldCue(id:string, eventId:string){send({type:'fieldCue',id,eventId})},
    mark(point:WorldSpellPoint){send({type:'groundPing',point})},
    serverTime:()=>patrols.read(serverNow()),
    residentTime:conversations.read,serverNow,waitForWalk,syncClock,
    residentAttack(key:string,residentId:string){
      if(initialized&&!locked&&!closing&&!overlay&&!pending&&!queue.length)send({type:'residentAttack',key,residentId,seq:++seq})
    },
    fieldCancel(key:string){send({type:'fieldCancel',key})},
    fieldPick(key:string,point:WorldSpellPoint){send({type:'fieldPick',key,point})},
    fieldOverlay(active:boolean,overview:boolean){send({type:'fieldOverlay',active,overview})},
    flushWalk:flush,
    overlay:()=>overlay||closing,
    onFollow(listener:(id?:string,catching?:boolean)=>void){followListener=listener},
    followChanged(target?:string,interruption?:FollowBreak,catching=false){if(inParty)send({type:'following',target,interruption,catching})},
    shortcut(code:string,shift=false){
      if(initialized&&inParty&&!closing&&!overlay)send({type:'shortcut',code,shift})
    },
    get draining(){return closing},
    combat:()=>combat,
    pickCombat,
    threatAlt(held:boolean){
      if(combat&&initialized&&inParty&&(!held||!closing&&!overlay))
        send({type:'combatThreatAlt',held,locationId:combat.locationId,version:combat.version})
    },
    inspectCombat(pick?:WorldCombatPick){
      if(combat&&pick&&'actorId' in pick)send({type:'combatInspect',locationId:combat.locationId,version:combat.version,actorId:pick.actorId})
    },
    hoverCombat(pick?:WorldCombatPick){
      if(combat)send({type:'combatHover',locationId:combat.locationId,version:combat.version,...pick})
    },
    startCue(id:string){
      if(combat)send({type:'combatCue',locationId:combat.locationId,id})
    },
    turns:()=>turns,
    remaining,
    turnAction(action:'start'|'end'|'stop'){
      return new Promise<void>((resolve,reject)=>{
        if(!inParty||!initialized||locked||closing||pending||queue.length){
          flush()
          reject(new Error('Дождитесь подтверждения движения.'))
          return
        }
        pending={seq:++seq,answer:()=>resolve(),reject}
        send({type:'turn',seq,action})
      })
    },
    async openChest(containerId:string) {
      const approach=origin
      await waitForWalk()
      if(!inParty||!initialized||locked||closing||overlay||pending||queue.length||origin!==approach)throw new Error('Подойдите к сундуку и попробуйте ещё раз.')
      await new Promise<void>((resolve,reject)=>{
        pending={seq:++seq,answer:()=>resolve(),reject}
        send({type:'chest',seq,containerId})
      })
    },
    async crossRiver(from:Bank|HaulBank,destination:Point){
      if(!inParty)return
      if(turns)throw new Error('Для переправы завершите пошаговый режим.')
      // Последние шаги у причала должны попасть на сервер до заявки на рейс.
      const approach=origin
      await waitForWalk()
      if(origin!==approach||!initialized||locked||closing||turns||pending||queue.length)throw new Error('Переправа сейчас недоступна.')
      await new Promise<void>((resolve,reject)=>{
        const ticket=++seq
        // Подтверждение и координаты приходят в любом порядке. Пока нет обоих,
        // оставляем героя на берегу и не применяем промежуточную проекцию.
        let acknowledged=false,arrival:Point|undefined
        function complete(error?:Error){
          if(!error&&(!acknowledged||!arrival))return
          clearTimeout(timeout)
          pending=undefined
          if(error)reject(error)
          else {origin=arrival!;resolve()}
          if(closing)flush()
        }
        const timeout=setTimeout(()=>{
          complete(new Error('Нет подтверждения переправы. Обновляем положение героя.'))
          send({type:'ready'})
        },20000)
        const arrived=(hero:Point)=>{
          if(Math.hypot(hero.x-destination.x,hero.z-destination.z)>.02)return
          arrival={x:hero.x,z:hero.z}
          complete()
        }
        pending={seq:ticket,arrival:arrived,answer:()=>{acknowledged=true;complete()},reject:complete}
        send({type:'ferry',seq:ticket,from})
      })
    },
    fillWater(){
      return new Promise<void>((resolve,reject)=>{
        if(!inParty){resolve();return}
        if(pending||queue.length||!initialized||locked||closing){reject(new Error('Дождитесь окончания движения.'));return}
        pending={seq:++seq,answer:()=>resolve(),reject}
        send({type:'water',seq})
      })
    },
    admitted:()=>admitted,
    entry(residentId:string,reason:'map'|'duty'|'leave'){
      return new Promise<void>((resolve,reject)=>{
        if(pending||queue.length||locked||closing){reject(new Error('Дождитесь окончания движения.'));return}
        if(!inParty){
          admitted=reason!=='leave'
          for(const listener of listeners)listener()
          resolve()
          return
        }
        pending={seq:++seq,answer:()=>resolve(),reject}
        send({type:'entry',seq,residentId,reason})
      })
    },
    subscribe(fn:()=>void){listeners.add(fn);return ()=>{listeners.delete(fn)}},
    roads:()=>roads,
    advanceRoad(roadId:string,roadAction:string){
      return new Promise<void>((resolve,reject)=>{
        if(!inParty||!initialized||locked||closing||pending||queue.length){
          reject(new Error('Дождитесь подтверждения подхода.'))
          return
        }
        pending={seq:++seq,answer:()=>resolve(),reject}
        send({type:'road',seq,roadId,roadAction})
      })
    },
    jobs:()=>jobs,
    heroLevel:()=>heroLevel,
    advanceJob(jobId:string,jobAction:CityJobAction){
      return new Promise<void>((resolve,reject)=>{
        if(!inParty||!initialized||locked||closing||pending||queue.length){
          reject(new Error('Дождитесь подтверждения подхода и попробуйте ещё раз.'))
          return
        }
        pending={seq:++seq,answer:()=>resolve(),reject}
        send({type:'job',seq,jobId,jobAction})
      })
    },
    errands:()=>errands,
    advance(errandId:string,residentId:string,choiceId:string){
      return new Promise<string>((answer,reject)=>{
        if(pending||queue.length||!initialized||locked||closing){reject(new Error('Дождитесь подтверждения предыдущего действия.'));return}
        pending={seq:++seq,answer,reject}
        send({type:'errand',seq,errandId,residentId,choiceId})
      })
    },
    dialogueRecorded:()=>send({type:'dialogueRecorded'}),
    droppedItems:()=>droppedItems,
    scouts:()=>scouts,
    magic:()=>magic,
    residentPocket(residentId:string){
      return new Promise<string>((answer,reject)=>{
        if(pending||queue.length||!initialized||locked||closing){reject(new Error('Дождитесь подтверждения предыдущего действия.'));return}
        pending={seq:++seq,answer,reject}
        send({type:'residentPocket',seq,residentId})
      })
    },
    residentEffect(residentId:string,choiceId:string){
      return new Promise<string>((answer,reject)=>{
        if(pending||queue.length||!initialized||locked||closing){reject(new Error('Дождитесь подтверждения предыдущего действия.'));return}
        pending={seq:++seq,answer,reject}
        send({type:'residentEffect',seq,residentId,choiceId})
      })
    },
    residentCast(residentId:string,choice:import('../../src/resident-magic').ResidentCast){
      return new Promise<string>((answer,reject)=>{
        if(pending||queue.length||!initialized||locked||closing){reject(new Error('Дождитесь подтверждения предыдущего действия.'));return}
        pending={seq:++seq,answer,reject}
        send({type:'residentCast',seq,residentId,...choice})
      })
    },
    session:()=>session,
    ready:()=>!pending&&!queue.length,
    minutes:()=>minutes,
    weather:()=>weather,
    jumpRange:()=>Math.min(strength*.1524,remaining()),
    canJump:()=>!inParty||initialized&&!locked&&!closing&&!overlay&&remaining()>.1&&!queue.some(p=>p.jump)&&distance+Math.min(strength*.1524,remaining())<=11.95&&queue.length<127,
    step(x:number,z:number,jump=false,floor:0|1=0){
      if(!inParty||!initialized||locked||closing||remaining()<=0)return
      distance+=worldDistance(origin.x,origin.z,x,z)
      last=performance.now()
      const changed=(origin.floor??0)!==floor
      origin=floor===1?{x,z,floor:1}:{x,z};queue.push(jump?{x,z,jump:true}:origin)
      if(changed||jump||distance>=7||queue.length>=96)flush()
    },
    locked:()=>locked,
    venue:()=>venue,
    canWalk:()=>!inParty||initialized&&!locked&&!closing&&!overlay&&remaining()>1e-6&&distance<11&&queue.length<127,
    tick(){if(queue.length&&performance.now()-last>180)flush()},
    display(id?:string){flush();display(id)},
  }
}
