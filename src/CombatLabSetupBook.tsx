import { useEffect, useRef, useState } from 'react'
import { Check, RotateCcw, X } from 'lucide-react'
import { hudMeasurements } from './world-combat-measures'
import { CombatSpellPreview } from './CombatEffectsLab'
import { RibbonGlyph } from './RibbonGlyph'
import type { ArenaMember } from './CombatLabSetup'
import { labRequest } from './combat-lab-client'

type Spell = {
  id: string; name: string; level: number; school?: string; range?: number
  mechanicsSupport: 'verified' | 'partial'; supportNote?: string
}
type Book = {
  spells: Record<string, Spell>
  levels: Record<string, {
    ids: string[]; defaults: string[]
    rules: { mode: string; cantrips: number; spellsKnown: number; preparedLimit: number; maximumSpellLevel: number }
  }>
}
const { distance, describe } = hudMeasurements(true)
const matches = (text: string) => text.trim().toLocaleLowerCase('ru').replaceAll('ё', 'е')
const tier = (level: number) => level === 0 ? 'Заговор' : level + ' круг'

export function CombatLabSetupBook({ member, classes, onClose, onSave, apiBase, locked }: {
  apiBase: string
  locked: boolean
  member: ArenaMember
  classes: { id: string; name: string }[]
  onClose: () => void
  onSave: (actor: ArenaMember) => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [book, setBook] = useState<Book>()
  const [error, setError] = useState('')
  const [classId, setClassId] = useState(member.classId!)
  const [level, setLevel] = useState(member.level)
  const [custom, setCustom] = useState(member.spellIds)
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState('')
  const [focusId, setFocusId] = useState('')
  const [revision, replay] = useState(0)
  useEffect(() => {
    const node = dialog.current!
    node.showModal()
    const abort = new AbortController()
    void labRequest<Book>(apiBase + '/spells', { signal: abort.signal })
      .then(data => { if (!abort.signal.aborted) setBook(data) })
      .catch((reason: Error) => { if (!abort.signal.aborted) setError(reason.message) })
    return () => { abort.abort(); node.close() }
  }, [apiBase])

  const profile = book?.levels[classId + '-' + level]
  const rules = profile?.rules
  const allowed = profile?.ids ?? []
  const selected = (custom ?? profile?.defaults ?? []).filter(id => allowed.includes(id))
  const cantrips = selected.filter(id => book?.spells[id].level === 0).length
  const count = selected.length - cantrips
  const limit = rules?.mode === 'known' ? rules.spellsKnown : rules?.preparedLimit ?? 0
  const visible = allowed.map(id => book!.spells[id])
    .filter(card => (filter === '' || (filter === 'chosen' ? selected.includes(card.id) : String(card.level) === filter))
      && matches(card.name + ' ' + (card.school ?? '')).includes(matches(search)))
    .sort((a, b) => a.level - b.level || a.name.localeCompare(b.name, 'ru'))
  const hint = visible.find(item => item.id === focusId) ?? visible[0]
  const picked = hint && selected.includes(hint.id)
  const full = hint && !picked && (hint.level === 0 ? cantrips >= (rules?.cantrips ?? 0) : count >= limit)
  function clearFilters() {
    setFocusId(''); setSearch(''); setFilter('')
  }
  function changeProfile(id: string, value: number) {
    setClassId(id); setLevel(value); setCustom(undefined); clearFilters()
  }
  return <dialog ref={dialog} className="lab-setup-book lab-studio-book" aria-label="Учебный герой" onCancel={onClose}>
    <div className="lab-book-top">
      <img src={'/assets/ui/class-icons/' + classId + '.webp'} alt="" />
      <label>Класс<select value={classId} onChange={event => changeProfile(event.target.value, level)}>
        {classes.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select></label>
      <label>Уровень<select value={level} onChange={event => changeProfile(classId, Number(event.target.value))}>
        {Array.from({ length: 12 }, (_, i) => <option key={i}>{i + 1}</option>)}
      </select></label>
      <button aria-label="Отменить изменения" onClick={onClose}><X size={18}/></button>
    </div>
    {!book ? <p role="status">{error || 'Загрузка заклинаний…'}</p> : !rules || !allowed.length
      ? <p>У учебного героя этого класса и уровня нет доступных заклинаний.</p> : <>
      <div className="lab-studio-library">
        {hint ? <div className="lab-studio-preview">
          <div className="lab-studio-spell">
            <div><h2>{hint.name}</h2><span>{tier(hint.level)} · {hint.school}
              {typeof hint.range === 'number' && hint.range > 0 && ' · ' + distance(hint.range)}</span></div>
            <button type="button" onClick={() => replay(value => value + 1)}><RotateCcw size={16}/>Повторить</button>
          </div>
          <div className="lab-studio-stage"><CombatSpellPreview spellId={hint.id} revision={revision}/></div>
          <div className="lab-studio-spell">
            <p className="lab-book-hint" role="status">{full ? 'Лимит исчерпан. Снимите одно из выбранных заклинаний.'
              : hint.mechanicsSupport === 'partial' ? describe(hint.supportNote || 'Реализована часть эффектов.')
                : 'При смене класса или уровня восстановится стандартный набор.'}</p>
            <button type="button" className="combat-lab-primary" disabled={full || locked}
              onClick={() => setCustom(picked ? selected.filter(id => id !== hint.id) : [...selected, hint.id])}>
              {picked ? 'Убрать' : 'Выбрать'}
            </button>
          </div>
        </div> : <p className="lab-studio-empty">Заклинания не найдены.</p>}
        <div className="lab-studio-spells">
          <div className="lab-book-tools">
            <label>Заклинания<input type="search" value={search} onChange={event => setSearch(event.target.value)} placeholder="Название или школа" /></label>
            <label>Показать<select value={filter} onChange={event => setFilter(event.target.value)}>
              <option value="">Все ({allowed.length})</option><option value="chosen">Выбранные ({selected.length})</option>
              {Array.from({ length: rules.maximumSpellLevel + 1 }, (_, i) => allowed.some(id => book.spells[id].level === i) &&
                <option key={i} value={i}>{i ? tier(i) : 'Заговоры'}</option>)}
            </select></label>
          </div>
          <div className="lab-book-count" role="status">
            <span>Заговоры {cantrips} / {rules.cantrips}</span>
            <span>{rules.mode === 'known' ? 'Известно' : 'Подготовлено'} {count} / {limit}</span>
          </div>
          <div className="lab-book-grid" key={classId + level + filter + search}>
            {!visible.length && <button onClick={clearFilters}>Сбросить фильтры</button>}
            {visible.map(card => {
              const active = selected.includes(card.id)
              return <button key={card.id} aria-pressed={card.id === hint?.id}
                onClick={() => setFocusId(card.id)}>
                <RibbonGlyph kind="spell" id={card.id} hint={card.name} size={34} compact />
                <span>{card.name}<small>{tier(card.level)}{card.mechanicsSupport === 'partial' && ' · частично'}</small></span>
                {active && <Check size={16} aria-label="В наборе" />}
              </button>
            })}
          </div>
        </div>
      </div>
    </>}
    <div className="lab-book-bottom">
      {!!allowed.length && <><button onClick={() => { setCustom(undefined); clearFilters() }}>По умолчанию</button>
        <button onClick={() => { setCustom([]); clearFilters() }}>Снять все</button></>}
      <button className="combat-lab-primary" disabled={!book || locked} onClick={() => onSave({
        ...member, classId, level, spellIds: custom && profile ? selected : undefined,
      })}>Применить</button>
    </div>
  </dialog>
}
