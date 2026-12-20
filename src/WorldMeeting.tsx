import { useEffect, useRef, useState } from 'react'
import { MapPin } from 'lucide-react'
import { answers, citySignal, meetingPlaces, meetingSnapshot, type CityAction } from './party-meeting'
import type { Player } from './types'

type Props = {
  campaign:string
  player:Player
  party:Player[]
  location?:string
  onMeeting:(id:string,walk:boolean)=>void
  blocked:boolean
  dismissBreak:()=>void
}

export function WorldMeeting({campaign,player,party,location='',onMeeting,blocked,dismissBreak}:Props) {
  const places = meetingPlaces[location]
  const available = !!places && party.some(p=>p.id!==player.id)
  const [building,setBuilding] = useState(Object.keys(places??{})[0])
  const [list,setList] = useState<ReturnType<typeof meetingSnapshot>>([])
  const [now,setNow] = useState(()=>performance.now())
  const [open,setOpen] = useState(false)
  const [busy,setBusy] = useState(false)
  const [error,setError] = useState('')
  const pending = useRef<AbortController | null>(null)
  const seen = useRef(new Set<string>())
  const actor = player.id
  async function signal(action:CityAction) {
    const poll = action.action==='city'
    if (poll && pending.current) return
    pending.current?.abort()
    const request = new AbortController()
    pending.current = request
    if (!poll) { setBusy(true);setError('') }
    try {
      const result = await citySignal(campaign,actor,action,request.signal)
      if (request.signal.aborted) return
      const time = performance.now()
      const current = meetingSnapshot(result,location,time)
      if (current.some(i=>i.actor_id!==actor && !i.answers[actor] && !seen.current.has(i.id))) setOpen(true)
      seen.current = new Set(current.map(i=>i.id))
      setList(current)
      setNow(time)
      setError('')
    } catch {
      if (!request.signal.aborted) setError(poll?'Нет связи с отрядом':'Не удалось отправить. Попробуйте ещё раз.')
    } finally {
      if (pending.current===request) { pending.current=null;setBusy(false) }
    }
  }
  useEffect(()=>{
    if (!available) return
    const refresh = ()=>{ if (!document.hidden) void signal({action:'city'}) }
    refresh()
    const timer = window.setInterval(refresh,3000)
    document.addEventListener('visibilitychange',refresh)
    return ()=>{
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange',refresh)
      pending.current?.abort()
      pending.current=null
    }
  },[available,campaign,actor,location])
  useEffect(()=>{
    if (!list.length) return
    const timer = window.setInterval(()=>setNow(performance.now()),1000)
    return ()=>window.clearInterval(timer)
  },[list.length])
  if (!available) return null
  const current = list.filter(i=>i.expires>now)
  const expanded = open && !blocked
  const close = ()=>setOpen(false)
  return <>
    <button type="button" aria-label="Место встречи" title="Место встречи" aria-expanded={expanded}
      onClick={()=>{dismissBreak();setOpen(!expanded)}}>
      <MapPin size={15}/>{current.length || 'Сбор'}
    </button>
    {expanded && <section className="world-meeting party-letter" aria-label="Сбор отряда"
      onKeyDown={e=>{if(e.key==='Escape'){e.preventDefault();e.stopPropagation();close()}}}>
      <button type="button" className="letter-close" aria-label="Свернуть приглашения" onClick={close}>×</button>
      <strong>Место встречи</strong>
      {current.map(i=>{
        const mine=i.actor_id===actor
        const host=party.find(p=>p.id===i.actor_id)
        const answer=i.answers[actor]
        return <article key={i.id}>
          <span>{mine?'Вы зовёте отряд':(host?.character??'Спутник')+' зовёт вас'} · {Math.ceil((i.expires-now)/1000)} с</span>
          <strong>{places[i.building_id]} · у входа</strong>
          {mine ? <>
            {party.filter(p=>p.id!==actor).map(p=><span key={p.id}>{p.character} · {answers[i.answers[p.id]]??'Ждём ответа'}</span>)}
            <button type="button" disabled={busy} onClick={()=>signal({action:'cancel',id:i.id})}>Отменить сбор</button>
          </> : <>
            {answer && <span>Ваш ответ · {answers[answer]}</span>}
            <div>{(['coming','later'] as const).map(a=><button type="button" key={a} disabled={busy||a===answer}
              onClick={()=>signal({action:'reply',id:i.id,answer:a})}>{answers[a]}</button>)}</div>
          </>}
          {(mine||answer==='coming') && <div>
            <button type="button" onClick={()=>{close();onMeeting(i.building_id,false)}}>Показать</button>
            <button type="button" onClick={()=>{close();onMeeting(i.building_id,true)}}>Идти к входу</button>
          </div>}
        </article>
      })}
      {!current.some(i=>i.actor_id===actor) && <>
        <select aria-label="Место встречи" value={building} onChange={e=>setBuilding(e.target.value)}>
          {Object.entries(places).map(([id,name])=><option key={id} value={id}>{name}</option>)}
        </select>
        <button type="button" disabled={busy} onClick={()=>signal({action:'invite',building_id:building})}>Позвать отряд</button>
      </>}
      <small>Каждый сам решает, когда идти.</small>
      {error && <span role="alert">{error}</span>}
    </section>}
  </>
}
