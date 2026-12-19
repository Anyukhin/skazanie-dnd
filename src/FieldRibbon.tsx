import { createContext, type MutableRefObject } from 'react'
import { ChevronDown, ChevronUp, Footprints, Hourglass } from 'lucide-react'
import type { CombatAudio } from './combat-audio'
import type { WorldSpellPoint, WorldTurns } from './types'
import type { FieldAim } from './field-casting'
import './field-ribbon.css'

export type FieldControl = 'start' | 'end' | 'stop' | 'jump' | 'interact' | 'chest' | 'overview' | 'rest' | 'inventory' | 'group'
export type FieldInput = (command: FieldControl) => void
export const FieldRibbonContext = createContext<{
  aim: FieldAim | null
  weapon: import('./open-world-party').StreetWeapon | null
  audio?: CombatAudio
  input: MutableRefObject<FieldInput | null>
  picking: boolean
  onPick: (point: WorldSpellPoint) => Promise<boolean>
  onCancel: () => void
  onRest: () => void
  onToggle: () => void
  onObscured: (value: boolean) => void
  hidden: boolean
  restOpen: boolean
} | null>(null)

export function RibbonSwitch({hidden, toggle}: {hidden:boolean; toggle:()=>void}) {
  const title = hidden ? 'Показать ленту' : 'Свернуть ленту'
  return <button type="button" className="ribbon-switch" data-toggle-ribbon="" aria-label={title} title={title}
    aria-expanded={!hidden} aria-controls="hero-ribbon" onClick={toggle}>
    {hidden ? <ChevronUp size={18}/> : <ChevronDown size={18}/>}
  </button>
}

export function FieldTurn({turns,hero,busy,act}: {
  turns?:WorldTurns;hero:string;busy:boolean;act:FieldInput
}) {
  const own = turns?.actor_id === hero
  const title = !turns ? 'По ходам' : own ? 'Конец хода' : 'Ход друга'
  const distance = turns && own ? turns.remaining_m.toLocaleString('ru-RU',{maximumFractionDigits:1}) : ''
  const fraction = turns && own && turns.speed_m>0 ? Math.max(0,Math.min(1,turns.remaining_m/turns.speed_m)) : 0
  return <div className="end-turn-dock field-turn">
    <div className="end-turn-ring">
      <svg viewBox="0 0 120 120" aria-hidden="true">
        <circle className="track" cx="60" cy="60" r="55" pathLength="100" />
        <circle className="fill" cx="60" cy="60" r="55" pathLength="100" strokeDasharray={String(turns?fraction*100:100)+' 100'} />
      </svg>
      <button type="button" className="end-turn-hotbar" disabled={busy || !!turns && !own}
        title={turns ? title : 'Включить пошаговый режим · Shift + Пробел'}
        onClick={()=>act(turns?'end':'start')}><Hourglass size={18}/><span>{title}</span></button>
    </div>
    {turns && <button type="button" className="field-stop" disabled={busy} aria-label="Свободное движение"
      title="Вернуться к свободному движению · Shift + Пробел" onClick={()=>act('stop')}><Footprints size={15}/></button>}
    {turns && <small className="end-turn-move">{distance ? distance+' м' : 'Раунд '+turns.round}</small>}
  </div>
}
