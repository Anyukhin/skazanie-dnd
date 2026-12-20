import { useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { BookOpen, Check, X } from 'lucide-react'
import { RibbonGlyph } from '../RibbonGlyph'
import { hudMeasurements } from '../world-combat-measures'
import { allCatalogCombatSpells } from '../combat-spells'
import { spellComponentsText, spellDescriptionParagraphs, spellLevelLabel, spellRangeLabel, spellRuntimeDetails, spellUpcastText } from '../SpellDetail'
import descriptions from '../../data/spell-descriptions-ru.json'
import { mechanicsSupportPresentation } from '../tactical-ui'
import type { CombatSpell } from '../types'
import './spell-grid.css'

const { describeDistances } = hudMeasurements(true)

type Spell = Pick<CombatSpell, 'id' | 'name' | 'level' | 'description' | 'castingTime' | 'rangeText' | 'mechanicsSupport' | 'supportNote'>
type Props = {
  spells: Spell[]
  mode: string
  allSpells: Spell[]
  capacity: number
  preparationLimit: number
  resetFilters: () => void
  known: string[]
  prepared: string[]
  rulesetId?: string
  full?: { cantrips: boolean; learned: boolean; prepared: boolean }
  disabled?: boolean
  onToggle: (id: string, prepare: boolean) => void
}

const fullText = descriptions.details as Record<string, string>

function SpellReading({ spell, action, profile, known, prepared, book }: {
  spell: Spell; action: string; profile?: ReturnType<typeof allCatalogCombatSpells>[number]; known: boolean; prepared: boolean; book: boolean
}) {
  const info = { ...profile, ...spell, castingTime: spell.castingTime || profile?.castingTime, rangeText: spell.rangeText || profile?.rangeText }
  const support = mechanicsSupportPresentation(spell.mechanicsSupport, spell.supportNote)
  const upcast = spellUpcastText(info)
  const facts = [
    ['Время', info.castingTime], ['Дальность', spellRangeLabel(info)], ['Длительность', info.duration],
    ['Концентрация', info.concentration == null ? null : info.concentration ? 'Да' : 'Нет'],
    ['Ритуал', info.ritual == null ? null : info.ritual ? 'Да' : 'Нет'],
    ['Компоненты', spellComponentsText(info.components)],
  ]
  return <>
    <div className="hf-spell-title"><RibbonGlyph detailKind={info.kind} damageType={info.damageType} id={spell.id} kind="spell" hint={spell.name} size={48} priority />
      <div><strong>{spell.name}</strong><small>{[spellLevelLabel(spell.level), info.school].filter(Boolean).join(' · ')}</small></div>
    </div>
    <div className="hf-spell-action">{action}</div>
    <dl><div><dt>{spell.level === 0 ? 'Выбран' : book ? 'В книге' : 'Выбрано'}</dt>
      <dd>{known || (!book && prepared) ? 'Да' : 'Нет'}</dd></div>
      {book && spell.level > 0 && <div><dt>Подготовлено</dt><dd>{prepared ? 'Да' : 'Нет'}</dd></div>}</dl>
    <div className={`hf-spell-support support-${support.status}`}><b>{support.shortLabel}{support.blocked && ' · не в бою'}</b> · {describeDistances(support.explanation)}</div>
    <dl>{facts.map(([name, value]) => value && <div key={name}><dt>{name}</dt><dd>{describeDistances(value)}</dd></div>)}</dl>
    {spellDescriptionParagraphs(info, fullText[spell.id]).map((line, i) => <p key={i}>{describeDistances(line)}</p>)}
    {upcast && <p><b>На больших кругах.</b> {describeDistances(upcast)}</p>}
    {!support.blocked && <dl>{spellRuntimeDetails(info).map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{describeDistances(value)}</dd></div>)}</dl>}
  </>
}

function moveFocus(event: KeyboardEvent<HTMLButtonElement>) {
  const grid = event.currentTarget.parentElement
  if (!grid) return
  const columns = getComputedStyle(grid).gridTemplateColumns.split(' ').length
  const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -columns, ArrowDown: columns }[event.key]
  if (!step) return
  event.preventDefault()
  const buttons = Array.from(grid.querySelectorAll('button'))
  buttons[buttons.indexOf(event.currentTarget) + step]?.focus()
}

export function SpellGrid({ spells, allSpells, capacity, preparationLimit, resetFilters, mode, known, prepared, full, disabled, onToggle, rulesetId }: Props) {
  const profiles = useMemo(() => new Map(allCatalogCombatSpells([], rulesetId).map(item => [item.id, item])), [rulesetId])
  const [bookPreparation, setBookPreparation] = useState(false)
  const [focus, setFocus] = useState('')
  const [sheet, setSheet] = useState('')
  const [slot, setSlot] = useState<HTMLElement | null>(null)
  const root = useRef<HTMLDivElement>(null)
  const dialog = useRef<HTMLDialogElement>(null)
  const touch = useRef(false)
  const book = mode === 'spellbook'
  const preparing = book && bookPreparation
  const visible = preparing ? spells.filter(spell => spell.level > 0 && known.includes(spell.id)) : spells
  const picked = allSpells.filter(spell => preparing ? spell.level > 0 && prepared.includes(spell.id)
    : (mode === 'prepared' && spell.level > 0 ? prepared : known).includes(spell.id))
  const current = [...visible, ...picked].find(item => item.id === (sheet || focus)) ?? visible[0]
  const free = Math.max(0, (preparing ? preparationLimit : capacity) - picked.length)
  useLayoutEffect(() => {
    setSlot(root.current?.closest('.hero-forge')?.querySelector<HTMLElement>('.hf-summary') ?? null)
  }, [])
  useLayoutEffect(() => {
    if (slot && focus) slot.scrollTop = 0
  }, [slot, focus])
  useLayoutEffect(() => {
    const node = dialog.current
    if (sheet && node) node.showModal()
    return () => node?.close()
  }, [sheet])

  function choice(spell: Spell) {
    const prepare = spell.level > 0 && (mode === 'prepared' || preparing)
    const selected = (prepare ? prepared : known).includes(spell.id)
    const limited = !selected && (prepare ? full?.prepared : spell.level === 0 ? full?.cantrips : full?.learned)
    if (limited) {
      const action = prepare ? 'Сначала снимите подготовку'
        : spell.level === 0 ? 'Уберите другой заговор'
          : book ? 'Освободите место в книге' : 'Уберите другое заклинание'
      return { selected, action, prepare, limited }
    }
    const action = prepare ? selected ? 'Снять подготовку' : 'Подготовить'
      : book && spell.level > 0 ? selected ? 'Убрать из книги' : 'В книгу'
        : selected ? 'Убрать' : 'Изучить'
    return { selected, action, prepare, limited }
  }
  function activate(spell: Spell) {
    setFocus(spell.id)
    if (touch.current || matchMedia('(max-width:900px)').matches) setSheet(spell.id)
    else if (!disabled) {
      const option = choice(spell)
      if (!option.limited) onToggle(spell.id, option.prepare)
    }
  }
  const action = current && choice(current)
  const reading = current && <SpellReading spell={current} profile={profiles.get(current.id)}
    known={known.includes(current.id)} prepared={prepared.includes(current.id)} book={book} action={disabled ? 'В бою выбор заблокирован' : action.action} />

  return <div ref={root} className="hf-spells">
    {book && <div className="hf-spell-modes" role="group" aria-label="Режим выбора заклинаний">
      <button type="button" aria-pressed={!preparing} onClick={() => setBookPreparation(false)}>Изучение и книга</button>
      <button type="button" aria-pressed={preparing} onClick={() => { resetFilters(); setFocus(''); setBookPreparation(true) }}>Подготовка</button>
    </div>}
    <div className="hf-spell-slots" aria-label="Выбранные заклинания">
      {picked.map(spell => {
        const { blocked } = mechanicsSupportPresentation(spell.mechanicsSupport, spell.supportNote)
        const label = `${choice(spell).action}: ${spell.name}${blocked ? ' · не в бою' : ''}`
        return <button key={spell.id} type="button" aria-label={label} title={label} aria-disabled={disabled}
          onMouseEnter={() => setFocus(spell.id)} onFocus={() => setFocus(spell.id)}
          onPointerDown={event => { touch.current = event.pointerType !== 'mouse' }}
          onKeyDown={() => { touch.current = false }} onClick={() => activate(spell)}>
          <RibbonGlyph kind="spell" id={spell.id} detailKind={profiles.get(spell.id)?.kind} damageType={profiles.get(spell.id)?.damageType} hint={spell.name} size={31} />
          {blocked && <b aria-hidden="true">!</b>}
        </button>
      })}
      {Array.from({ length: free }, (_, index) => <span key={index} aria-hidden="true">+</span>)}
    </div>
    <div className="hf-spell-key">
      {book && <span><BookOpen size={14} /> В книге</span>}
      <span><Check size={14} /> {mode === 'known' ? 'Изучено' : 'Изучено или подготовлено'}</span>
      <span><b>!</b> Ограничение</span>
    </div>
    {current && <div className="hf-spell-now" aria-live="polite">
      <strong>{current.name}</strong> <span>{disabled ? 'В бою' : action.action}</span>
    </div>}
    <div className="hf-spell-grid">
      {visible.map(spell => {
        const { selected, action, limited } = choice(spell)
        const memorized = prepared.includes(spell.id)
        const learned = known.includes(spell.id)
        const support = mechanicsSupportPresentation(spell.mechanicsSupport, spell.supportNote)
        const inBook = book && spell.level > 0 && learned
        const label = `${action}: ${spell.name}, ${spellLevelLabel(spell.level)}, ${support.label}${support.blocked ? ' · не в бою' : ''}`
        return <button key={spell.id} type="button" className="hf-spell-tile" data-spell={spell.id}
          aria-label={label} title={label}
          aria-pressed={selected} aria-disabled={disabled || limited} data-current={spell.id === current?.id}
          data-marked={memorized || learned}
          onMouseEnter={() => setFocus(spell.id)} onFocus={() => setFocus(spell.id)}
          onPointerDown={event => { touch.current = event.pointerType !== 'mouse' }}
          onKeyDown={event => { touch.current = false; moveFocus(event) }}
          onClick={() => activate(spell)}>
          <RibbonGlyph kind="spell" id={spell.id} detailKind={profiles.get(spell.id)?.kind} damageType={profiles.get(spell.id)?.damageType} hint={spell.name} size={40} />
          {(memorized || learned) && <i aria-hidden="true">{inBook && !memorized ? <BookOpen size={13} /> : <Check size={14} />}</i>}
          {(support.blocked || support.caveat) && <b aria-hidden="true">!</b>}
        </button>
      })}
    </div>
    {preparing && !visible.length && <p className="hf-note">{known.some(id => allSpells.some(spell => spell.id === id && spell.level > 0))
      ? <>Фильтр скрыл заклинания из книги. <button type="button" className="hf-link" onClick={resetFilters}>Сбросить фильтры</button></>
      : 'Сначала добавьте заклинания в книгу в режиме изучения.'}</p>}
    {slot && reading && !sheet && createPortal(<div className="hf-spell-reader">{reading}</div>, slot)}
    {sheet && current && <dialog className="hf-spell-sheet" ref={dialog} aria-label={current.name}
      onCancel={() => setSheet('')} onKeyDown={event => { if (event.key === 'Escape') event.stopPropagation() }}>
      <div className="hf-spell-sheet-content">{reading}</div>
      <div className="hf-spell-buttons">
        <button type="button" className="hf-button" onClick={() => setSheet('')}><X size={15} />Закрыть</button>
        {!disabled && !action.limited && <button type="button" className="hf-button is-primary" onClick={() => {
          onToggle(current.id, action.prepare)
          setSheet('')
        }}>{action.action}</button>}
      </div>
    </dialog>}
  </div>
}
