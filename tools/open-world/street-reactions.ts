import {toWorld} from './world-space'
import {fieldContact, fieldDurationMs, fieldStrikeDelay} from '../../src/field-effects'
import type {BattleEvent, WorldSpellPoint} from '../../src/types'

type Point = WorldSpellPoint
export type StreetImpact = {
  phase:(eventId:string)=>number|undefined
  damage:(hits:(Point & {amount:number})[])=>void
}
type Resident = {id:string; hp:number; maxHp:number; dead:boolean; position:Point}
export type Bystander = Point & {id:string; guard:boolean; patrol?:boolean}
type Reaction = {
  watch?:Point; until?:number; followUp?:string; delay?:number; patrol?:boolean
  start:number; origin:Point; dx:number; dz:number; hurt:boolean; guard:boolean; cry?:string
}

const calmAfter=25
const ease=(t:number)=>t<=0?0:t>=1?1:t*t*(3-2*t)
function metres(a:Point,b:Point) {
  const [x,z]=toWorld(a.x,a.z),[u,v]=toWorld(b.x,b.z)
  return Math.hypot(u-x,v-z)
}

// Это короткая видимая реакция прохожих. Кто опознал нападавшего и даст
// показания, решает сервер. Никаких списков свидетелей в сцену не передаём.
export function streetReactions(
  nearby:(center:Point)=>Bystander[],
  clear:(from:Point,to:Point,retreat:boolean)=>boolean,
) {
  const known=new Set<string>()
  const pending=new Map<string,BattleEvent>()
  let playback:StreetImpact|undefined
  const missing=new Set<string>()
  let initialized=false
  let injured=new Map<string,Point>()
  let fallen=new Map<string,Point>()
  let active=new Set<string>()
  const reactions=new Map<string,Reaction>()
  const alarms=new Map<string,{center:Point;until:number}>()
  let battle:Point|undefined
  let clock=0
  let nextLook=0
  // Мимо места нападения продолжают идти патрули. Новые прохожие
  // замечают опасность, но не становятся свидетелями прошедшего удара.
  function lookAround(now:number) {
    if(now<nextLook||(!battle&&!alarms.size))return
    nextLook=now+.8
    const recent=Array.from(alarms.values()).at(-1)
    const site=battle??recent?.center
    const until=battle?now+calmAfter:recent?.until
    if(!site)return
    for(const p of nearby(site)) {
      if(!p.patrol||reactions.has(p.id)||hidden(p.id)||fallen.has(p.id)||injured.has(p.id))continue
      if(p.floor!==site.floor||metres(site,p)>10||!clear(site,p,false))continue
      reactions.set(p.id,{start:now,origin:p,dx:0,dz:0,hurt:false,guard:p.guard,watch:site,patrol:true,until})
    }
  }
  function quiet(point:Point) {
    const near=(center:Point)=>point.floor===center.floor&&metres(point,center)<=18&&clear(center,point,false)
    if(battle&&near(battle))return true
    for(const {center,until} of alarms.values())if(clock<until&&near(center))return true
    return false
  }
  function sync(residents:Resident[]|undefined, events:BattleEvent[], fighters:string[], now:number, reduced=false, combat?:Point, impact?:StreetImpact, unavailable:string[]=[]) {
    playback=impact
    // Новая проекция может скрыть одного или всех пострадавших до прилёта.
    for(const id of pending.keys()){
      const current=events.find(e=>e.id===id)
      if(current?.worldHits?.length)pending.set(id,current)
      else pending.delete(id)
    }
    clock=now
    if(battle&&!combat)alarms.set('battle',{center:battle,until:now+calmAfter})
    battle=combat
    for(const r of residents??[])if(r.dead&&!fallen.has(r.id)&&!missing.has(r.id)) {
      reactions.delete(r.id)
      alarms.set(r.id,{center:r.position,until:now+calmAfter})
    }
    active=new Set(fighters)
    // Проекция может меняться при уходе из локации. Не храним скрытые
    // позиции в кэше и не воспроизводим старый бой при первом подключении.
    for(const id of fallen.keys())missing.add(id)
    // После полного лечения запись о ране может исчезнуть из проекции.
    // Отсутствие такой записи само по себе не означает смерть.
    for(const id of injured.keys())if(!residents?.some(r=>r.id===id&&r.hp<r.maxHp))reactions.delete(id)
    for(const resident of residents??[])missing.delete(resident.id)
    // Вне обзора остаётся только известный факт отсутствия. При освобождении
    // сервер снова показывает жителя в worldResidents, в том числе при полных ОЗ.
    for(const id of unavailable)missing.add(id)
    for(const id of missing)reactions.delete(id)
    injured=new Map(residents?.filter(r=>!r.dead&&r.hp<r.maxHp).map(r=>[r.id,r.position]))
    fallen=new Map(residents?.filter(r=>r.dead).map(r=>[r.id,r.position]))
    const initial=!initialized
    initialized=true
    for(const entry of events) {
      if(known.has(entry.id))continue
      known.add(entry.id)
      if(initial||entry.countered||entry.blocked||('noEffectReason' in entry&&entry.noEffectReason))continue
      const spell=entry.spellId
      if(!entry.worldWeapon&&!entry.worldCast){
        if(entry.type!=='spell'||!entry.worldHits?.length||!spell||!['fireball','shatter','circle-of-death'].includes(spell))continue
        if(impact){pending.set(entry.id,entry);continue}
      }
      const start=now+(spell ? (reduced?180:fieldDurationMs(spell))*fieldContact(spell)/1000
        : fieldStrikeDelay(entry.attackKind,reduced))
      react(entry,start)
    }
  }

  function react(entry:BattleEvent,start:number,impact?:StreetImpact){
    const hits=entry.worldHits??[]
    const center=entry.worldTo??hits[0]?.position
    if(!center)return
    const spell=entry.spellId
    impact?.damage(hits.filter(h=>h.damage>0&&!missing.has(h.residentId))
      .map(h=>({...h.position,amount:h.damage})))
    alarms.set(entry.id,{center,until:start+calmAfter})
    const struck=new Set<string>()
    for(const hit of hits) {
      if(!(hit.damage>0)||missing.has(hit.residentId))continue
      struck.add(hit.residentId)
      reactions.set(hit.residentId,{start,origin:hit.position,dx:0,dz:0,hurt:true,guard:false,
        cry:hit.dead?undefined:'На помощь!'})
    }
    const distance=(p:Point)=>metres(center,p)
    const witnesses=nearby(center).filter(p=>p.floor===center.floor && distance(p)<=13 &&
      !missing.has(p.id)&&!fallen.has(p.id)&&!struck.has(p.id)&&!active.has(p.id)&&clear(center,p,false))
      .sort((a,b)=>distance(a)-distance(b))
    let civilians=0,guards=0
    for(const p of witnesses) {
      if(p.guard?guards>=2:civilians>=5)continue
      const reach=(p.guard ? -.6 : 1.55)/Math.max(.1,distance(p))
      let dx=0,dz=0
      // Патруль идёт по серверным часам. Реагируем поворотом и наклоном,
      // не отрывая ноги от маршрута даже на время полёта снаряда.
      if(!p.patrol)for(const k of [1,.6,.3]) {
        const x=(p.x-center.x)*reach*k,z=(p.z-center.z)*reach*k
        if(clear(p,{x:p.x+x,z:p.z+z,floor:p.floor},true)){dx=x;dz=z;break}
      }
      const cry=p.guard ? (++guards===1?'Стой! Оружие на землю!':undefined)
        : (++civilians===1 ? spell==='fireball'?'Огонь! Бегите!':'Стража! Сюда!' : undefined)
      const followUp=p.guard ? guards===1?'Отойдите! Дайте пройти!':undefined
        : civilians===1 ? struck.size?'Лекаря! Кто-нибудь, зовите лекаря!':'Назад! Не подходите!'
        : civilians===2 ? 'Сюда, за мной! Скорее!' : undefined
      reactions.set(p.id,{start:start+.1+distance(p)*.025,origin:p,dx,dz,hurt:false,guard:p.guard,cry,
        patrol:p.patrol,watch:center,followUp,delay:p.guard?10:civilians===1?5:15})
    }
  }

  function pose(id:string,now:number) {
    if(missing.has(id))return
    const body=fallen.get(id),reaction=reactions.get(id)
    const wound=injured.get(id)
    if(!reaction&&!body&&!wound)return
    const waiting=body&&pending.size>0&&Array.from(pending.values()).some(e=>e.worldHits?.some(h=>h.residentId===id&&h.dead))
    const age=waiting?-1:reaction?now-reaction.start:Infinity
    const origin=body??wound??reaction!.origin
    const step=ease(age/.85)*ease((6-age)/1.8)
    const remaining=(reaction?.until??((reaction?.start??0)+calmAfter))-now
    const alert=!!reaction?.watch&&age>=0&&remaining>0
    const delay=reaction?.delay??Infinity
    const cry=age>=0&&age<3.1?reaction?.cry:age>=delay&&age<delay+3?reaction?.followUp:undefined
    const fall=body?Math.min(1,Math.max(0,(age-.1)/.54)):0
    const recoil=reaction?.hurt && age>0 && age<.4 ? .27*Math.sin(age*Math.PI/.4):0
    const dx=reaction?.dx??0,dz=reaction?.dz??0
    return {
      x:origin.x+dx*step,z:origin.z+dz*step,
      watch:alert?reaction.watch:undefined,patrol:reaction?.patrol,
      // Вздрагивание и короткие взгляды в сторону опасности затихают постепенно.
      tension:alert?ease(age/.26)*ease(remaining/6)*(.35+.65*Math.cos(age*1.1)**4):0,
      yaw:step>0&&(dx||dz) ? Math.atan2(dx,dz)+(reaction?.guard?0:Math.PI) : undefined,
      pitch:-recoil-Math.PI/2*fall*fall,lift:.18*fall,
      walking:!!(dx||dz)&&step>0&&step<1,
      cry:body?undefined:cry,
      dead:!!body,still:fall===1,
    }
  }
  function expire(now:number) {
    clock=now
    // Боевой такт уже содержит звук и взрыв. Используем его фазу даже
    // после паузы или задержки в очереди, не создавая второй эффект.
    for(const [id,entry] of pending){
      const phase=playback?.phase(id)
      if(phase!==undefined&&phase<fieldContact(entry.spellId!))continue
      pending.delete(id)
      if(!globalThis.document?.hidden)react(entry,now,playback)
    }
    for(const [id,r] of alarms)if(now>=r.until)alarms.delete(id)
    for(const [id,r] of reactions)if(now>=(r.until??r.start+(r.watch?calmAfter:6)))reactions.delete(id)
    lookAround(now)
  }
  const hidden=(id:string)=>active.has(id)||missing.has(id)
  return {sync,pose,expire,quiet,injury:(id:string)=>injured.get(id),hidden,
    unavailable(id:string) {
      const r=reactions.get(id)
      return hidden(id)||fallen.has(id)||!!r&&(r.hurt||!!r.dx||!!r.dz)&&clock-r.start<6
    }}
}
