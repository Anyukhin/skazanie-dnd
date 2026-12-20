import { useEffect, useMemo, useRef, useState } from 'react'
import type { LabFrame } from './CombatLabView'
import { combatLabActionText, combatLabTimeline, labEventSource, labEventText } from './combat-lab-timeline'
import { hudMeasurements } from './world-combat-measures'
import './combat-lab-review.css'

const { describe } = hudMeasurements(true)

export function LabReview({ frames, cursor, seek }: {
  frames: LabFrame[]; cursor: number; seek: (index: number) => void
}) {
  const [tactics, setTactics] = useState(false)
  const log = useRef<HTMLDivElement>(null)
  // Используем только записи из ответа для текущего участника. Номер в
  // массиве может отличаться от идентификатора кадра в серверном журнале.
  const rows = useMemo(() => {
    const timeline = combatLabTimeline(frames)
    return frames.flatMap((frame, position) => {
      const events = frame.events.filter(event => event.text && event.text !== 'CombatRoundTimeMarked'
        && (!tactics || event.id.startsWith('tactic-') || event.text.trimStart().startsWith('Тактика:')))
      if (tactics && !events.length) return []
      const actors = [...frame.actors].sort((a, b) => b.id.length - a.id.length)
      const names = new Map(frame.actors.map((actor, index) => [actor.id,
        frame.actors.some(other => other.name === actor.name && other.id !== actor.id) ? actor.name + ' ' + (index + 1) : actor.name]))
      const lines = events.map(event => {
        const source = labEventSource(frame, event.id)
        // TurnStarted указывает предыдущего бойца в actor_id.
        const id = source?.event_type === 'TurnStarted' ? source.target_ids?.[0] ?? frame.activeActorId
          : source?.event_type === 'DeathSavingThrowRolled' ? source.actor_id ?? event.actorId : event.actorId
        const text = source?.event_type === 'DeathSavingThrowRolled' ? combatLabActionText([source]) : labEventText(source, event.text)
        return { name: id ? names.get(id) ?? 'Участник' : 'Система',
          text: describe(actors.reduce((value, actor) => value.replaceAll(actor.id, names.get(actor.id)!), text.replaceAll(/\bHP\b/g, 'ОЗ'))) }
      })
      const moment = timeline[position]
      const actor = actors.find(item => item.id === moment.actorId)
      return [{ position, round: moment.round || 1, image: actor?.image,
        lines: lines.length ? lines : [{ name: actor?.name, text: describe(combatLabActionText(frame.gameEvents)) || (position ? 'Состояние боя' : 'Расстановка') }] }]
    })
  }, [frames, tactics])
  useEffect(() => {
    const list = log.current
    const row = list?.querySelector<HTMLElement>('[aria-current=step]')
    if (!list || !row) return
    const offset = row.getBoundingClientRect().top - list.getBoundingClientRect().top
    if (offset < 0 || offset + row.offsetHeight > list.clientHeight) list.scrollTop += offset
  }, [cursor, tactics])
  return <aside className="lab-review-log" aria-label="Журнал боя">
    <header><h2>Разбор боя</h2><span>Шаг {cursor + 1} из {frames.length}</span></header>
    <div className="lab-review-filters" role="group" aria-label="Фильтр журнала">
      <button type="button" aria-pressed={!tactics} onClick={() => setTactics(false)}>Все события</button>
      <button type="button" aria-pressed={tactics} onClick={() => setTactics(true)}>Тактики</button>
    </div>
    <div className="lab-review-rows" ref={log}>
      {rows.map(({ position, round, image, lines }) => <button type="button" key={position} aria-current={position === cursor ? 'step' : undefined} onClick={() => seek(position)}>
        {image?.startsWith('/assets/') && <img alt="" src={image} />}
        <span><small>Раунд {round} · Шаг {position + 1}</small>
          {lines.map(({ name, text }, i) => <span key={i}>{name && <b>{name} · </b>}{text}</span>)}
        </span>
      </button>)}
      {!rows.length && <p>В записи пока нет тактик.</p>}
    </div>
    <div className="lab-review-life">{frames[cursor].actors.map(actor => <span key={actor.id} data-side={actor.side}>
      {actor.name}{actor.healthHidden ? actor.hp <= 0 ? ' · выбыл' : '' : <>
        {' · '}{actor.hp}/{actor.maxHp} ОЗ
        <meter aria-label={actor.name} min={0} max={Math.max(1, actor.maxHp)} value={Math.max(0, actor.hp)} />
      </>}
    </span>)}</div>
  </aside>
}
