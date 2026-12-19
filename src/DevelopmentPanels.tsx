import { Fragment, useRef, useState } from 'react'
import { BookOpen, X } from 'lucide-react'
import { ABILITY_SHORT_LABELS } from './app-shared'
import { CombatIcon } from './CombatIcon'
import { ChoiceSymbol, HeroEmblem } from './DevelopmentChoices'
import { LevelTable, type LevelTableProps, levelRows } from './LevelTable'
import type { Player } from './types'
import './development-panels.css'
import './advancement-history.css'

export type DevelopmentFacts = Array<{ label: string; value: string }>

export function DevelopmentList({ facts }: { facts: DevelopmentFacts }) {
  return <dl className="hd-facts">{facts.map(({ label, value }) =>
    <Fragment key={label}><dt>{label}</dt><dd>{value || '—'}</dd></Fragment>)}</dl>
}

export function LevelChanges({ table, label }: { table: LevelTableProps; label: string }) {
  const { player } = table
  const entries = levelRows(table)[player.level - 1]?.entries ?? []
  const [picked, setPicked] = useState('')
  const shown = entries.find(entry => entry.id === picked) ?? entries[0]
  return <section className="hd-changes">
    <div className="hd-heading">
      <HeroEmblem id={player.characterClass ?? ''} />
      <div><h2>{label}</h2><small>{player.level}-й уровень</small></div>
    </div>
    <h3>На этом уровне</h3>
    {entries.map(entry => <button key={entry.id} type="button" aria-pressed={entry === shown} onClick={() => setPicked(entry.id)}>
      {entry.action ? <CombatIcon kind="action" id={entry.id} hint={entry.name} size={34} /> : <ChoiceSymbol {...entry} />}
      <span>{entry.name}<small>{entry.status}</small></span>
    </button>)}
    {shown ? <div className="hd-description" aria-live="polite">
      <h3>{shown.name}</h3>
      <p>{shown.description}</p>{shown.note && <small>{shown.note}</small>}
    </div> : <p>Новых записей в таблице умений нет. Проверьте текущий лист и доступные выборы.</p>}
  </section>
}

export function AdvancementHistory({ table }: { table: LevelTableProps }) {
  const rows = levelRows(table)
  const [picked, setPicked] = useState<number>()
  const current = table.player.level
  const level = picked ?? current
  return <section className="advancement-history" aria-label="Умения по уровням">
    <h2>Умения по уровням</h2>
    {rows.map(row => <div key={row.level}>
      <button type="button" aria-expanded={level === row.level} aria-current={row.level === current ? 'step' : undefined}
        onClick={() => setPicked(level === row.level ? 0 : row.level)}>
        <b>{row.level}</b>
        <span>{row.entries.map(entry => entry.name).join(' · ') || 'Нет новых записей'}
          <small>{row.level === current ? 'Текущий уровень' : row.level < current ? 'Пройден' : 'Впереди'}</small>
        </span>
      </button>
      {level === row.level && row.entries.map(entry => <div className="advancement-entry" key={entry.id}>
        <strong>{entry.name}</strong> · {entry.status}
        <p>{entry.description}</p>{entry.note && <small>{entry.note}</small>}
      </div>)}
    </div>)}
  </section>
}

export function DevelopmentSummary({ table, previous, points, facts, label, onOpen, showFacts, inGame, saved }: {
  inGame?: boolean
  saved?: Player
  table: LevelTableProps; previous?: Player; points: string[]; facts: DevelopmentFacts
  label: string; onOpen: () => void; showFacts: boolean
}) {
  const player = table.player
  const pending = inGame && saved && [
    ['Изучено', saved.knownSpellIds?.length ?? 0, player.knownSpellIds?.length ?? 0],
    ['Подготовлено', saved.preparedSpellIds?.length ?? 0, player.preparedSpellIds?.length ?? 0],
  ].filter(([, before, after]) => before !== after)
  const die = player.characterSheet?.hit_points?.hitDie
  const changes = levelRows(table)[player.level - 1]?.entries ?? []
  return <>
    <div className="hd-heading">
      <HeroEmblem id={player.characterClass ?? ''} />
      <div><h2>{player.character || label}</h2>
      <small>{player.species} · {label} · {previous && <>{previous.level} → </>}{player.level} ур.</small></div>
    </div>
    {pending && pending.length > 0 && <div className="advancement-delta" role="status">
      <strong>Было → станет</strong>
      {pending.map(([name, before, after]) => <div key={name}>{name} {before} → {after}</div>)}
    </div>}
    {inGame && previous && <strong className="advancement-delta">Было → стало</strong>}
    <dl className="hd-vitals">
      <div><dt>Макс. хиты</dt><dd>{previous && previous.maxHp !== player.maxHp && <>{previous.maxHp} → </>}{player.maxHp}</dd></div>
      {die && <div><dt>Кость хитов</dt><dd>к{die}</dd></div>}
      <div><dt>Мастерство</dt><dd>{inGame && previous && previous.proficiency !== player.proficiency && <>+{previous.proficiency} → </>}+{player.proficiency}</dd></div>
    </dl>
    <dl className="hd-scores">{Object.entries(ABILITY_SHORT_LABELS).map(([id, name]) => {
      const current = player.abilities[id as keyof typeof player.abilities]
      const gain = points.filter(point => point === id).length
      return <div key={id}><dt>{name}</dt><dd>{current}{gain > 0 && <em>{inGame ? ' → ' + (current + gain) : '+' + gain}</em>}</dd></div>
    })}</dl>
    {player.subclass && <strong className="hd-path">{player.subclass}</strong>}
    {changes.length > 0 && <div className="hd-milestones"><small>На {player.level}-м уровне</small>
      <p>{changes.filter(entry => entry.id !== 'subclass').map(entry => entry.name).join(' · ') || player.subclass || 'Выбор подкласса'}</p>
    </div>}
    <button className="hf-button hd-table-trigger" type="button" onClick={onOpen}><BookOpen size={16}/>Умения по уровням <span>1–12</span></button>
    <div className="hf-choice-description" />
    {showFacts && <DevelopmentList facts={facts.filter(item => item.label !== 'Класс' && item.label !== 'Уровень' && (!player.subclass || item.value !== player.subclass))} />}
  </>
}

export function DevelopmentTableDialog({ table, onClose }: { table: LevelTableProps; onClose: () => void }) {
  const [query, setQuery] = useState('')
  const ref = useRef<HTMLDialogElement>(null)
  return <dialog className="hd-dialog" aria-label="Умения по уровням" ref={node => {
    ref.current = node
    if (node && !node.open) node.showModal()
  }} onClose={onClose}>
    <header>
      <h2>Умения по уровням</h2>
      <input type="search" placeholder="Поиск умения" aria-label="Поиск в таблице" value={query} onChange={event => setQuery(event.target.value)} />
      <button type="button" className="hf-button" aria-label="Закрыть таблицу" onClick={() => ref.current?.close()}><X size={19} /></button>
    </header>
    <LevelTable {...table} query={query.trim().toLocaleLowerCase('ru')} />
  </dialog>
}
