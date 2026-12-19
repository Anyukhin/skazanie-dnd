import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Check, LockKeyhole, Search, Sparkles, X } from 'lucide-react'
import { CLASS_COPY } from '../character-creation/copy'
import { subclassDescriptions } from '../subclass-descriptions'
import { canonicalHeroId, heroEmblem } from './emblems'
import { branchFeatures, type BranchFeature, type BranchReference } from './reference'
import './crest.css'
import './hero-forge.css'

type Option = { id: string; name: string; description?: ReactNode; renderFacts?: () => ReactNode; disabled?: boolean }
type PickerProps = {
  options: readonly Option[]
  value?: string
  onChange?: (id: string) => void
  locked?: boolean
}
type BookProps = Omit<PickerProps, 'onChange'> & BranchReference & {
  classNameRu?: string
  level?: number
  onShowLevels?: () => void
  onChange?: (name: string) => void
}

export function HeroEmblem({ id }: { id: string }) {
  // Для справочника 2024 не приписываем ветви рисунок одноимённого подкласса 2014.
  const icon = heroEmblem(id.startsWith('2024-') ? id.split('-')[1] : id)
  if (!icon) return <Sparkles aria-hidden="true" size={24} />
  return <span aria-hidden="true" className={`hf-etch-mark hf-etch-${icon.classId} hf-etch-${icon.isClass ? 'main' : 'branch'}`}>
    <img alt="" src={icon.src} />
  </span>
}

function Details({ option, book }: { option: Option; book?: BookProps }) {
  const copy = book ? subclassDescriptions[canonicalHeroId(option.id)] : CLASS_COPY[option.id]?.description
  return <div className="hf-detail">
    <strong>{option.name}</strong>
    <div>{option.description ?? copy}</div>
    {book && <small>{option.id.startsWith('2024-')
      ? 'Только справка. Особые механики этого подкласса 2024 пока не исполняются.'
      : 'Описание по книге. В таблице уровней отмечено, какие умения работают в игре.'}</small>}
  </div>
}

function FeatureRows({ features }: { features: BranchFeature[][] }) {
  const levels = [...new Set(features.flat().map(item => item.level))].sort((a, b) => a - b)
  if (!levels.length) return null
  return <table className="hf-features" aria-label="Умения подклассов по уровням">
    <tbody>{levels.map(level => <tr key={level}>
      <th scope="row">{level}</th>
      {features.map((group, i) => {
        const entries = group.filter(item => item.level === level)
        return <td key={i}>{entries.length ? entries.map(item => <details key={item.name + item.description}>
          <summary>{item.name}</summary><p>{item.description}</p>
        </details>) : '—'}</td>
      })}
    </tr>)}</tbody>
  </table>
}

function matches(option: Option, query: string) {
  const normalize = (s: string) => s.trim().toLocaleLowerCase('ru').replaceAll('ё', 'е')
  return normalize(option.name).includes(normalize(query))
}

function Compare({ options, first, book, close }: {
  options: readonly Option[]; first: Option; book?: BookProps; close: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [query, setQuery] = useState('')
  const [other, setOther] = useState('')
  const candidates = options.filter(option => option.id !== first.id)
  const second = candidates.find(option => option.id === other) ?? candidates[0]
  useLayoutEffect(() => {
    const node = dialog.current
    node?.showModal()
    return () => node?.close()
  }, [])
  if (!second) return null
  const compared = [first, second]
  const found = candidates.filter(option => matches(option, query))
  return <dialog className="hf-compare" ref={dialog} onCancel={close} aria-label="Сравнить варианты"
    onKeyDown={event => { if (event.key === 'Escape') event.stopPropagation() }}>
    <div className="hf-compare-top">
      <strong>Сравнение</strong>
      <button type="button" className="hf-button" onClick={close}><X size={17} /> К герою</button>
    </div>
    <div className="hf-compare-layout">
      <div className="hf-compare-index">
        <Filter query={query} setQuery={setQuery} />
        {found.map(option => <button key={option.id} type="button" aria-pressed={option === second}
          onClick={() => setOther(option.id)}><HeroEmblem id={option.id} /><span>{option.name}</span></button>)}
        {!found.length && <p>Совпадений нет.</p>}
      </div>
      <div className="hf-compare-read" aria-live="polite">
        <div className="hf-pair">{compared.map(option => <div key={option.id}>
          <HeroEmblem id={option.id} /><Details option={option} book={book} />
        </div>)}</div>
        {book && <FeatureRows features={compared.map(option => branchFeatures(option, book))} />}
      </div>
    </div>
  </dialog>
}

function Filter({ query, setQuery }: { query: string; setQuery: (query: string) => void }) {
  return <label className="hf-filter"><Search size={16} aria-hidden="true" />
    <input type="search" value={query} placeholder="Поиск" aria-label="Поиск по названию"
      onChange={event => setQuery(event.target.value)}
      onKeyDown={event => { if (event.key === 'Enter') event.preventDefault() }} />
  </label>
}

function Picker({ options, value, onChange, locked, book }: PickerProps & { book?: BookProps }) {
  const [query, setQuery] = useState('')
  const [preview, setPreview] = useState('')
  const [reading, setReading] = useState(false)
  const [comparing, setComparing] = useState(false)
  const [slot, setSlot] = useState<HTMLElement | null>(null)
  const index = useRef<HTMLDivElement>(null)
  const selected = options.find(item => item.id === value)
  const shown = options.find(item => item.id === preview) ?? selected ?? options[0]
  const readOnly = locked || !onChange
  const filtered = options.filter(option => matches(option, query))
  useLayoutEffect(() => {
    setSlot(index.current?.closest('.hero-forge')?.querySelector<HTMLElement>('.hf-choice-description') ?? null)
  }, [book?.classId, options.length])
  useLayoutEffect(() => {
    const list = index.current
    const active = list?.querySelector<HTMLButtonElement>('button[aria-current="true"]')
    if (!active || !list) return
    const bounds = list.getBoundingClientRect()
    const item = active.getBoundingClientRect()
    if (item.top < bounds.top) list.scrollTop -= bounds.top - item.top
    else if (item.bottom > bounds.bottom) list.scrollTop += item.bottom - bounds.bottom
  }, [shown?.id, query, slot])
  if (!shown) return null
  const features = book ? branchFeatures(shown, book) : []
  const detail = <><div className="hf-reading choice-reading" aria-live="polite">
    <Details option={shown} book={book} />
    {features.length > 0 && <details className="hf-progress" key={shown.id}>
      <summary>Вехи подкласса до 12-го уровня</summary><FeatureRows features={[features]} />
    </details>}
    {book?.onShowLevels && shown === selected &&
      <button type="button" className="hf-button" onClick={book.onShowLevels}>Умения по уровням</button>}
  </div>{shown.renderFacts?.()}</>
  return <div className={`choice-book hf-picker ${book ? 'hf-branches' : 'hf-classes'}`}>
    {book?.classId && <div className="hf-banner"><HeroEmblem id={book.classId} />
      <div><strong>{book.classNameRu ?? 'Подкласс'}</strong>
        {book.level && <small>Подкласс с {book.level}-го уровня</small>}</div>
    </div>}
    <div className="hf-tools">
      <Filter query={query} setQuery={setQuery} />
      {options.length > 1 && <button className="hf-link" type="button" onClick={() => setComparing(true)}>Сравнить</button>}
      {!readOnly && <button className="hf-link" type="button" aria-pressed={reading}
        onClick={() => { setReading(!reading); setPreview('') }}>{reading ? 'К выбору' : 'Обзор'}</button>}
    </div>
    {(readOnly || reading) && <small className="hf-note">Только просмотр. {selected ? 'Выбрано — ' + selected.name + '.' : 'Выбор не изменится.'}</small>}
    <div ref={index} className="choice-index hf-index">
      {filtered.map(option => <button key={option.id} type="button" aria-pressed={option === selected}
        aria-current={option === shown} onClick={() => {
          if (reading || readOnly || option.disabled) setPreview(option.id)
          else {
            setPreview('')
            if (option !== selected) onChange?.(option.id)
          }
        }}>
        <HeroEmblem id={option.id} /><span className="hf-name">{option.name}</span>
        {option.disabled ? <LockKeyhole size={15} aria-label="Недоступно" /> :
          option === selected && <Check size={16} aria-label="Выбрано" />}
      </button>)}
      {!filtered.length && <p>Совпадений нет. Измените запрос.</p>}
    </div>
    {slot ? createPortal(detail, slot) : detail}
    {comparing && options.length > 1 && <Compare options={options} first={shown} book={book} close={() => setComparing(false)} />}
  </div>
}

export function ClassPicker(props: PickerProps) {
  return <Picker {...props} />
}

export function SubclassBook(props: BookProps) {
  const { options, value, onChange, locked } = props
  return <Picker key={props.classId} options={options} value={options.find(entry => entry.name === value)?.id}
    locked={locked} book={props} onChange={onChange && (id => {
      const entry = options.find(option => option.id === id)
      if (entry && !entry.disabled && !locked) onChange(entry.name)
    })} />
}
