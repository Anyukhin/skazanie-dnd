import { useLayoutEffect, useRef, useState } from 'react'
import type { Player } from './types'
import type { Scout } from './scout-visuals'
import type { CommandOutcome } from './useGameSession'
import './scout-panel.css'
import './action-moments.css'
import { hudMeasurements } from './world-combat-measures'

const { distance } = hudMeasurements(true)
type Cell = { x: number; y: number }
export type ScoutCast = (actor: string, spell: string, target: { targetId: string } | (Cell & { spellOption?: string })) => Promise<CommandOutcome>
export type ScoutAction = (actor: string, action: string, to?: Cell) => Promise<CommandOutcome>
const names: Record<string, string> = { 'arcane-eye': 'Магический глаз', 'find-familiar': 'Фамильяр', 'leomund-s-tiny-hut': 'Леомундова хижина' }
export const familiarForms: Record<string, string> = { owl: 'Сова', cat: 'Кошка' }

function ScoutGrid({ size, children }: { size: number; children: React.ReactNode }) {
  const [zoom, setZoom] = useState(false)
  const viewport = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const node = viewport.current
    if (!node) return
    node.scrollLeft = (node.scrollWidth - node.clientWidth) / 2
    node.scrollTop = (node.scrollHeight - node.clientHeight) / 2
  }, [zoom, size])
  return <>
    <div className="moment-grid-tools">
      <span>◆ Центр · ✦ Герой</span>
      <button type="button" aria-pressed={zoom} onClick={() => setZoom(!zoom)}>{zoom ? 'Вся сетка' : 'Увеличить'}</button>
    </div>
    <div className="moment-grid-window" ref={viewport}>
      <div className="scout-grid" style={{ gridTemplateColumns: 'repeat(' + size + ', 1fr)', minWidth: zoom ? size * 35 : 0 }}>
        {children}
      </div>
    </div>
  </>
}

export function ScoutPanel({ scouts, hero, act, disabled, cast, terrain }: { scouts?: Scout[]; hero: Player; act: ScoutAction; disabled: boolean; cast?: ScoutCast; terrain?: readonly (Cell & { revealed?: boolean; type: string })[] }) {
  const [selected, select] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [form, setForm] = useState('owl')
  const mine = scouts?.filter(s => s.ownerId === hero.id) ?? []
  const spells = cast ? (hero.combatSpells ?? []).filter(spell => Object.hasOwn(names, spell.id)
    && spell.prepared !== false && (spell.mechanicsSupport === 'verified' || spell.mechanicsSupport === 'partial')) : []
  if (!mine.length && !spells.length) return null
  const casting = spells.find(s => selected === 'cast-' + s.id)
  const place = async (target: Parameters<ScoutCast>[2]) => {
    if (!casting || !cast || disabled || busy) return
    setBusy(true)
    try {
      const result = await cast(hero.id, casting.id, target)
      if (result.ok) { select(casting.id); setError('') }
      else setError(result.error)
    } finally { setBusy(false) }
  }
  const scout = mine.find(s => s.spellId === selected)
  const eye = selected === 'arcane-eye'
  const center = scout?.away ? hero : scout
  const size = scout?.form === 'owl' && !scout.away ? 12 : 6
  const send = async (id: string, to?: Cell) => {
    setBusy(true)
    try {
      const result = await act(hero.id, id, to)
      setError(result.ok ? '' : result.error)
    } finally { setBusy(false) }
  }
  return <aside className="scout-panel" data-moment-open={!!selected} aria-label="Разведка и укрытие">
    {spells.length > 0 && <button type="button" aria-expanded={selected.startsWith('cast-')}
      onClick={() => { select(selected.startsWith('cast-') ? '' : 'cast-menu'); setError('') }}>Разведка и укрытие</button>}
    {selected.startsWith('cast-') && <section>
      {spells.map(spell => <button key={spell.id} type="button" onClick={() => { select('cast-' + spell.id); setError('') }}>
        <img width={25} height={25} alt="" src={'/assets/ui/action-icons/' + spell.id + '.png'} />{spell.name}
      </button>)}
      {casting && <>
        <p>{casting.supportNote}</p>
        {casting.id === 'find-familiar' && <>
          <p>Потребуются благовония на 10 зм и час времени.</p>
          {Object.entries(familiarForms).map(([id, label]) => <button type="button" key={id} aria-pressed={form === id} onClick={() => setForm(id)}>{label}</button>)}
        </>}
        {casting.id === 'leomund-s-tiny-hut'
          ? <button type="button" disabled={disabled || busy} onClick={() => void place({ targetId: hero.id })}>Поставить хижину</button>
          : <><p>Выберите место на карте вокруг героя.</p>
            <ScoutGrid size={13} key={casting.id}>
              {Array.from({ length: 169 }, (_, index) => {
                const dx = index % 13 - 6, dy = Math.floor(index / 13) - 6
                const x = hero.x + dx, y = hero.y + dy
                const pet = casting.id === 'find-familiar'
                const open = Math.hypot(dx, dy) <= (pet ? 2 : 6) && (!pet || dx !== 0 || dy !== 0)
                  && terrain?.some(c => c.x === x && c.y === y && c.revealed && c.type === 'floor')
                return <button key={index} type="button" aria-label={'Сотворить в точке ' + x + ', ' + y} data-open={open}
                  disabled={disabled || busy || !open} onClick={() => void place({ x, y, ...(pet ? { spellOption: form } : {}) })}>{dx || dy ? '' : '◆'}</button>
              })}
            </ScoutGrid></>}
        {error && <p role="alert">{error}</p>}
      </>}
    </section>}
    {mine.map(item => <button key={item.spellId} type="button" aria-expanded={selected === item.spellId}
      onClick={() => { select(selected === item.spellId ? '' : item.spellId); setError('') }}>
      <img width={27} height={27} alt="" src={'/assets/ui/action-icons/' + item.spellId + '.png'} />
      {familiarForms[item.form ?? ''] ?? names[item.spellId]}
    </button>)}
    {scout && center && <section>
      {selected === 'leomund-s-tiny-hut' ? <p>Радиус {distance(10)}. Если покинете хижину, купол исчезнет.</p> : <>
        <p>{scout.away ? 'Верните духа в свободную точку рядом с героем.' : scout.cells ? 'Выберите точку движения. Один шаг — ' + distance(5) + '.' : 'Укажите направление или посмотрите глазами фамильяра.'}</p>
        <ScoutGrid size={2 * size + 1} key={scout.spellId}>
          {Array.from({ length: (size * 2 + 1) ** 2 }, (_, index) => {
            const dx = index % (size * 2 + 1) - size
            const dy = Math.floor(index / (size * 2 + 1)) - size
            const x = center.x + dx, y = center.y + dy
            const cell = scout.cells?.find(p => p.x === x && p.y === y)
            const origin = dx === 0 && dy === 0
            return <button type="button" key={index} data-open={cell?.open} aria-label={'Точка ' + x + ', ' + y}
              disabled={busy || disabled || origin || cell?.open === false}
              onClick={() => void send(scout.away ? 'recall-familiar' : eye ? 'move-arcane-eye' : 'move-familiar', { x, y })}>
              {origin ? '◆' : x === hero.x && y === hero.y ? '✦' : ''}
            </button>
          })}
        </ScoutGrid>
        {!eye && !scout.away && <>
          <button type="button" disabled={busy || disabled} onClick={() => void send('see-familiar')}>Смотреть глазами фамильяра</button>
          <button type="button" disabled={busy || disabled} onClick={() => void send('dismiss-familiar')}>Отпустить духа</button>
        </>}
        {error && <p role="alert">{error}</p>}
      </>}
      <button type="button" onClick={() => select('')}>К герою</button>
    </section>}
  </aside>
}
