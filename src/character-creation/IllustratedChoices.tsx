import { useId, useRef, useState } from 'react'
import { Check, ChevronDown } from 'lucide-react'
import { CreationArt, heroChoiceHint } from './art'

type ChoiceKind = 'tool' | 'language' | 'equipment'
type Choice = {
  id: string
  label: string
  artId?: string
  summary?: string
  caption?: string
  contents?: string
  price?: string
}

export function ChoiceLabel({ kind, entry, reason }: { kind: ChoiceKind; entry: Choice; reason?: string }) {
  const { id, artId = id, label, summary, contents, price } = entry
  const hint = entry.caption ?? heroChoiceHint(kind, artId, label)
  const detail = summary && summary !== label && !summary.startsWith(label + ' · ') ? summary : ''
  return <>
    <span className="hw-art"><CreationArt kind={kind} id={artId} label={label} /></span>
    <span className="hw-choice-copy">
      <b>{label}</b>
      {price && <strong>{price}</strong>}
      {(detail || hint) && <small>{hint || detail}</small>}
      {contents && contents !== label && <small className="hw-accent">{contents}</small>}
      {reason && <small className="hw-accent">{reason}</small>}
    </span>
  </>
}

/** В длинном списке поиск влияет только на видимость, выбранный id сохраняется. */
export function EquipmentPicker({ title, options, selected, onChoose }: {
  title: string
  options: Choice[]
  selected: string[]
  onChoose: (id: string) => void
}) {
  const [query, setQuery] = useState('')
  const [expanded, setExpanded] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const id = useId()
  const long = options.length > 8
  const current = options.filter((item) => selected.includes(item.id))
  const normalize = (text: string) => text.toLocaleLowerCase('ru').replaceAll('ё', 'е')
  const search = normalize(query.trim())
  const visible = search ? options.filter((item) => normalize(item.label).includes(search)) : options
  const close = () => {
    setExpanded(false)
    setQuery('')
    trigger.current?.focus()
  }

  return <div className="hw-picker" onKeyDown={(event) => {
    if (expanded && event.key === 'ArrowDown' && event.target instanceof HTMLInputElement) {
      event.preventDefault()
      event.currentTarget.querySelector<HTMLButtonElement>('.hw-choice-gallery button')?.focus()
    }
    if (expanded && event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      close()
    }
  }}>
    {long && <button type="button" className="hw-card hw-picker-trigger" ref={trigger}
      aria-expanded={expanded} aria-controls={expanded ? id : undefined} onClick={() => expanded ? close() : setExpanded(true)}>
      {current.map((entry) => <span className="hw-illustrated" key={entry.id}><ChoiceLabel kind="equipment" entry={entry} /></span>)}
      <span>{expanded ? 'Свернуть' : current.length ? 'Сменить' : 'Выбрать'} · {options.length} <ChevronDown size={16} aria-hidden="true" /></span>
    </button>}
    {(!long || expanded) && <div id={id} role="group" aria-label={title} className="hw-choice-gallery">
      {long && <input type="search" autoFocus aria-label={`Поиск · ${title}`} placeholder="Поиск по названию" value={query} onChange={(event) => setQuery(event.target.value)} />}
      {visible.length === 0 && <p role="status">Ничего не найдено. Измените запрос.</p>}
      {visible.map((entry) => options.length === 1 && selected.includes(entry.id)
        ? <span key={entry.id} className="hw-illustrated"><ChoiceLabel kind="equipment" entry={entry} /></span>
        : <button key={entry.id} type="button" className="hw-card hw-illustrated"
          aria-pressed={selected.includes(entry.id)}
          onClick={() => {
            onChoose(entry.id)
            if (long) close()
          }}>
          <ChoiceLabel kind="equipment" entry={entry} />
          {selected.includes(entry.id) && <Check size={18} aria-hidden="true" />}
        </button>)}
    </div>}
  </div>
}
