import { useEffect, useMemo, useRef, useState } from 'react'
import { SpellDetail, spellLevelLabel, type SpellbookSpell } from './SpellDetail'
import { RibbonGlyph as CombatIcon } from './RibbonGlyph'
import { canPrepare, changePreparation, type PreparationList, spellbookPage, spellStatus, type BookPage } from './spellbook-pages'
import { ScribeScroll, type ScribeAction } from './ScribeScroll'
import './spellbook.css'
import spellDescriptionCatalog from '../data/spell-descriptions-ru.json'
import { spellSlotAvailabilityFor } from './types'
import { TileTooltip, useTileTooltip, spellSlotPools } from './hud-parts'
import { spellRankSummary } from './spell-ranks'

type ReaderDescriptionCatalog = { details?: Record<string, string> }
const readerDetails = (spellDescriptionCatalog as unknown as ReaderDescriptionCatalog).details ?? {}

export type SpellbookProps = {
  spells: readonly SpellbookSpell[]
  catalogSpells?: readonly SpellbookSpell[]
  hero?: import('./types').Player | null
  ruleset?: string
  onScribeScroll?: ScribeAction
  /**
   * Разведённые счётчики героя: «Заговоры 3 · книга 6 · подготовлено 3 ·
   * список класса 45» (`src/spellbook-summary.mjs`). Без них заголовок
   * называет только длину списка.
   */
  heroSummary?: string
  activeName?: string
  open?: boolean
  initialSpellId?: string | null
  pinnedSpellIds?: readonly string[]
  onClose?: () => void
  resources?: Record<string, { current: number; max: number }>
  preparationMode?: 'prepared' | 'known' | 'spellbook' | null
  knownSpellIds?: readonly string[] | null
  preparationList?: PreparationList
  onManage?: () => void
  onSelect?: (spell: SpellbookSpell, level?: number) => void
  onPin?: (spellId: string) => void
  isPinDisabled?: (spell: SpellbookSpell) => boolean
  isSelectionDisabled?: (spell: SpellbookSpell) => boolean
  noFoeHint?: string
  blockedReasonFor?: (spell: SpellbookSpell) => string | null | undefined
}

const normalized = (value: unknown) => String(value ?? '').trim().toLocaleLowerCase('ru')
const cleanReason = (value: unknown) => String(value ?? '').trim().replace(/[.!?]+$/u, '')

export function Spellbook({ hero, ruleset, onScribeScroll, spells, resources = {}, preparationMode, knownSpellIds, preparationList, onManage, catalogSpells = spells, heroSummary, activeName = 'Герой', open = true, initialSpellId, pinnedSpellIds = [], onClose, onSelect, onPin, isPinDisabled, isSelectionDisabled, noFoeHint, blockedReasonFor }: SpellbookProps) {
  const [preparation, setPreparation] = useState<'all' | 'ready' | 'unprepared'>('all')
  const [rank, setRank] = useState<{ id: string; level: number }>()
  const slots = spellSlotPools(resources)
  const [query, setQuery] = useState('')
  const [level, setLevel] = useState<number | 'all'>('all')
  const [scope, setScope] = useState<BookPage>('hero')
  const [selectedId, setSelectedId] = useState<string | null>(initialSpellId ?? spells[0]?.id ?? null)
  const dialogRef = useRef<HTMLElement>(null)
  useEffect(() => { if (open) dialogRef.current?.focus({ preventScroll: true }) }, [open])
  const detailPanelRef = useRef<HTMLDivElement>(null)
  const pinned = useMemo(() => new Set(pinnedSpellIds), [pinnedSpellIds])
  const [saving, setSaving] = useState(false)
  const [replaceId, setReplaceId] = useState<string>()
  const replacePanel = useRef<HTMLDivElement>(null)
  useEffect(() => { if (replaceId) replacePanel.current?.focus() }, [replaceId])
  const [feedback, setFeedback] = useState('')
  const eligible = (spell: SpellbookSpell) => !!preparationList && canPrepare(spell, preparationList, preparationMode, knownSpellIds)
  const visibleSpells = useMemo(() => spellbookPage(scope === 'catalog' ? catalogSpells : spells,
    scope, preparationMode, knownSpellIds, pinned).filter(spell => scope !== 'prepare' || eligible(spell)),
  [catalogSpells, spells, scope, preparationMode, knownSpellIds, pinned, preparationList])
  const listRef = useRef<HTMLDivElement>(null)
  const tip = useTileTooltip(listRef, [open, scope, level, preparation, query, hero?.id].join('|'))
  const [notice, setNotice] = useState('')
  const jumpToDetail = useRef(false)
  const levels = useMemo(() => [...new Set(visibleSpells.map((spell) => spell.level).filter((entry) => Number.isFinite(entry)))].sort((a, b) => a - b), [visibleSpells])
  const filtered = useMemo(() => {
    const needle = normalized(query)
    return visibleSpells.filter((spell) => {
      if (scope === 'class' && preparation !== 'all') {
        if (!spell.level || spell.innateSpell || (spell.prepared !== false) !== (preparation === 'ready')) return false
        if (preparationMode === 'spellbook' && knownSpellIds && !knownSpellIds.includes(spell.id)) return false
      }
      if (level !== 'all' && spell.level !== level) return false
      if (!needle) return true
      return normalized(`${spell.name} ${spell.englishName ?? ''} ${spell.school ?? ''} ${spell.description ?? ''} ${readerDetails[spell.id] ?? ''}`).includes(needle)
    })
  }, [level, query, visibleSpells, scope, preparation, preparationMode, knownSpellIds])
  const selected = filtered.find((spell) => spell.id === selectedId) ?? filtered[0] ?? null
  const heroSpell = spells.find(spell => spell.id === selected?.id)
  const availability = spellSlotAvailabilityFor(heroSpell, resources)
  const chosen = rank && rank.id === selected?.id && availability.levels.includes(rank.level) ? rank.level : availability.levels[0]
  const isSelectedBlocked = selected && blockedReasonFor?.(selected)
  const selectedVisibleId = selected?.id ?? null
  const switchScope = (next: BookPage) => { setScope(next); setLevel('all'); setPreparation('all'); setNotice(''); setReplaceId(undefined); setFeedback('') }
  useEffect(() => {
    if (!preparationList && scope === 'prepare') setScope('hero')
  }, [scope, preparationList])
  const replacement = spells.find(spell => spell.id === replaceId && eligible(spell) && !preparationList?.ids.includes(spell.id))
  const prepare = async (spell: SpellbookSpell, replace?: string) => {
    if (!preparationList || saving || !eligible(spell)) return
    const next = changePreparation(preparationList, spell.id, replace)
    setFeedback('')
    if (!next) { setReplaceId(spell.id); return }
    setSaving(true)
    try {
      await preparationList.save(next)
      setReplaceId(undefined)
      setFeedback((next.includes(spell.id) ? 'Подготовлено' : 'Снято с подготовки') + ' · ' + spell.name)
    } catch (error) {
      setFeedback(error instanceof Error ? error.message : 'Не удалось сохранить подготовку.')
    } finally { setSaving(false) }
  }
  const togglePin = (spell: SpellbookSpell) => {
    const removing = pinned.has(spell.id)
    const displaced = !removing && pinnedSpellIds.length >= 24 && spells.find(entry => entry.id === pinnedSpellIds[0])
    if (removing && scope === 'pinned' && level !== 'all' && filtered.length === 1) setLevel('all')
    onPin?.(spell.id)
    setNotice(removing ? 'Снято с панели · ' + spell.name : 'На панели · ' + spell.name + (displaced ? ' вместо «' + displaced.name + '»' : ''))
  }
  useEffect(() => { listRef.current?.scrollTo({ top: 0 }) }, [scope, query, level, preparation])

  useEffect(() => {
    if (selectedVisibleId !== selectedId) setSelectedId(selectedVisibleId)
  }, [selectedVisibleId, selectedId])
  useEffect(() => {
    detailPanelRef.current?.scrollTo({ top: 0 })
    if (jumpToDetail.current) {
      detailPanelRef.current?.focus()
      jumpToDetail.current = false
    }
  }, [selectedVisibleId])

  if (!open) return null
  return <section ref={dialogRef} tabIndex={-1} className="spellbook-catalog" role="dialog" aria-modal="true" aria-label={`Книга заклинаний: ${activeName}`} onPointerDown={(event) => event.stopPropagation()}>
    <header className="spellbook-catalog-header">
      {/* Плейтест 2026-10-04, OB-02 / MG-02: «45 в списке» читалось как сорок
          пять заклинаний героя. Список класса — не владение героя, поэтому
          заголовок разводит заговоры, книгу, подготовленные и сам список. */}
      <div><h1>Книга заклинаний</h1><p>{scope !== 'catalog' ? `${activeName} · ${heroSummary || `${spells.length} в списке`}` : `Весь каталог · ${catalogSpells.length} карточек`}</p></div>
      {onManage && <button className="game-action is-compact" type="button" onClick={onManage}>{preparationList ? 'Развитие героя' : preparationMode === 'known' ? 'Изучение заклинаний' : 'Подготовить заклинания'}</button>}
      {onClose && <button className="game-action is-compact" type="button" onClick={onClose} aria-label="Закрыть книгу заклинаний">Закрыть</button>}
    </header>
    <div className="spellbook-catalog-tools">
      <label><span>Поиск</span><input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Название, школа или описание" /></label>
      <nav aria-label="Область каталога">
        <button type="button" aria-pressed={scope === 'hero'} onClick={() => switchScope('hero')}>Мои заклинания</button>
        {preparationList && <button type="button" aria-pressed={scope === 'prepare'} onClick={() => switchScope('prepare')}>Подготовка {preparationList.ids.length}/{preparationList.limit}</button>}
        {onScribeScroll && hero?.characterClass === 'wizard' && <ScribeScroll hero={hero} spells={catalogSpells} submit={onScribeScroll} />}
        {onPin && <button type="button" aria-pressed={scope === 'pinned'} onClick={() => switchScope('pinned')}>Закреплённые</button>}
        <button type="button" aria-pressed={scope === 'class'} onClick={() => switchScope('class')}>Список класса</button>
        <button type="button" aria-pressed={scope === 'catalog'} onClick={() => switchScope('catalog')}>Весь каталог</button>
      </nav>
      {scope === 'class' && preparationMode && <nav aria-label="Подготовка">
        {(['all', 'ready', 'unprepared'] as const).map((value, index) => <button key={value} type="button"
          className={preparation === value ? 'active' : ''} aria-pressed={preparation === value} onClick={() => setPreparation(value)}>
          {(preparationMode === 'known' ? ['Весь список', 'Известны', 'Не изучены'] : ['Весь список', 'Подготовлены', 'Не подготовлены'])[index]}
        </button>)}
      </nav>}
      <nav aria-label="Фильтр по кругу">
        <button type="button" aria-pressed={level === 'all'} className={level === 'all' ? 'active' : ''} onClick={() => setLevel('all')}>Все</button>
        {levels.map((entry) => <button type="button" key={entry} aria-pressed={level === entry} className={level === entry ? 'active' : ''} onClick={() => setLevel(entry)}>{entry === 0 ? 'Заговоры' : entry}</button>)}
      </nav>
      <span aria-live="polite">Показано {filtered.length} из {visibleSpells.length}</span>
      {(saving || feedback) && <p className="spellbook-feedback" role="status">{saving ? 'Сохраняем подготовку…' : feedback}</p>}
      {replacement && preparationList && <div ref={replacePanel} tabIndex={-1} className="spellbook-replace" role="group" aria-label="Замена заклинания">
        <strong>Что заменить на «{replacement.name}»?</strong>
        <button type="button" disabled={saving} onClick={() => setReplaceId(undefined)}>Отмена</button>
        {spells.filter(spell => preparationList.ids.includes(spell.id) && eligible(spell)).map(spell =>
          <button type="button" key={spell.id} disabled={saving} onClick={() => void prepare(replacement, spell.id)}>{spell.name}</button>)}
      </div>}
    </div>
    <div className="spellbook-catalog-body">
      <div ref={listRef} className="spellbook-catalog-list" aria-label="Список заклинаний">
        {scope === 'prepare' ? <p className="spellbook-note">Вне боя можно менять подготовку без отдыха и расхода ячеек. Изменения сохраняются сразу.</p> : onPin && <p className="spellbook-note" role="status">{notice || 'Закрепление добавляет ярлык на панель. Выбрать заклинание можно прямо из книги.'}</p>}
        {levels.map(circle => {
          const entries = filtered.filter(spell => spell.level === circle)
          if (!entries.length) return null
          return <section className="spellbook-circle" key={circle}>
            <h2>{circle ? circle + ' круг' : 'Заговоры'} <small>{entries.length}</small></h2>
            {entries.map(spell => {
              const active = selected?.id === spell.id
              const isPinned = pinned.has(spell.id)
              const canPin = isPinned || !isPinDisabled?.(spell)
              const blockedReason = cleanReason(blockedReasonFor?.(spell) ?? (spell.componentAvailability?.available === false ? spell.componentAvailability.reason : null))
              const noFoe = !!noFoeHint && blockedReason === cleanReason(noFoeHint)
              const readOnly = spell.mechanicsSupport === 'heuristic' || spell.mechanicsSupport === 'ruling-only'
              const status = scope === 'catalog' ? spell.school : spellStatus(spell, preparationMode, knownSpellIds)
              const showPreparation = scope !== 'catalog' && eligible(spell)
              const prepared = preparationList?.ids.includes(spell.id)
              const action = prepared ? 'Снять' : preparationList && preparationList.ids.length >= preparationList.limit ? 'Заменить…' : 'Подготовить'
              const pinLabel = isPinned ? 'Снять с панели' : 'Закрепить на панели'
              return <article key={spell.id} className={`spellbook-card${showPreparation ? ' can-prepare' : ''}${active ? ' active' : ''}${blockedReason && !noFoe ? ' blocked' : ''}`}>
                <button type="button" className="spellbook-card-main" aria-expanded={active}
                  data-spell-id={spell.id} data-hud-tip={spell.name} data-spell-notice={blockedReason}
                  data-spell-level={active ? chosen : undefined}
                  onClick={event => {
                    if (event.detail === 0 && active) detailPanelRef.current?.focus()
                    else {
                      jumpToDetail.current = event.detail === 0
                      setSelectedId(spell.id)
                    }
                  }}
                  title={[spell.name, spellLevelLabel(spell.level), spell.school, blockedReason || spell.castingTime].filter(Boolean).join(' · ')}>
                  <CombatIcon id={spell.id} kind="spell" detailKind={spell.kind ?? undefined} damageType={spell.damageType ?? undefined}
                    hint={spell.name} size={44} priority={active} />
                  <span><strong>{spell.name}</strong><small>{status}</small>
                    {blockedReason && spell.prepared !== false && <em title={blockedReason} className={noFoe ? 'contextual' : undefined}>
                      {noFoe ? 'Рядом нет противника' : readOnly ? 'Открыто для чтения' : blockedReason}
                    </em>}
                  </span>
                </button>
                {onPin && canPin && <button type="button" className="spellbook-card-pin" onClick={() => togglePin(spell)}
                  title={pinLabel} aria-label={pinLabel + ' · ' + spell.name} aria-pressed={isPinned}>{isPinned ? '★' : '☆'}</button>}
                {showPreparation && <button className="spellbook-prepare" type="button" disabled={saving || !!replacement}
                  aria-pressed={prepared} aria-label={(prepared ? 'Снять с подготовки' : 'Подготовить') + ' · ' + spell.name}
                  onClick={() => void prepare(spell)}>{action}</button>}
              </article>
            })}
          </section>
        })}
        {!filtered.length && <p className="spellbook-empty">{!visibleSpells.length && scope !== 'catalog'
          ? <>{scope === 'pinned' ? 'Пока ничего не закреплено.' : 'Список пуст.'} <button type="button" className="game-action" onClick={() => switchScope('class')}>Список класса</button></>
          : <>По этому запросу заклинаний нет. <button className="game-action" type="button" onClick={() => { setLevel('all'); setQuery(''); setPreparation('all') }}>Сбросить поиск</button></>}</p>}
      </div>
      <div className="spellbook-catalog-detail" ref={detailPanelRef} tabIndex={-1} role="region" aria-label={selected?.name ?? 'Описание'}>
        {(slots.levels.length > 0 || slots.pact) && <div className="spellbook-pools" aria-label="Остаток ячеек">
          {slots.levels.map(pool => <span key={pool.level}>{pool.level} круг <b>{pool.current}/{pool.max}</b></span>)}
          {slots.pact && <span>Договор <b>{slots.pact.current}/{slots.pact.max}</b></span>}
        </div>}
        {selected ? <SpellDetail key={selected.id} spell={heroSpell ?? selected} hero={hero} ruleset={ruleset} slotLevel={chosen} details={readerDetails[selected.id]} selectLabel={chosen ? `Выбрать · ${chosen} круг` : undefined}
          onSelect={onSelect && (spell => onSelect(spell, chosen))} selectionDisabled={saving || !availability.ready || (isSelectionDisabled?.(selected) ?? false)} blockedReason={isSelectedBlocked}>
          {heroSpell && heroSpell.prepared !== false && availability.levels.length > 0 && <div className="spellbook-ranks" role="group" aria-label="Круг ячейки">
            {availability.levels.map(level => <button key={level} type="button" aria-pressed={level === chosen}
              onClick={() => setRank({ id: selected.id, level })}>
              <strong>{level} круг · осталось {resources['spell_slots_' + level].current}</strong>
              {spellRankSummary(heroSpell, level)}
            </button>)}
          </div>}
          {heroSpell && !availability.ready && <p role="status">Нет доступного ресурса для этого заклинания.</p>}
        </SpellDetail> : <p className="spellbook-empty">В каталоге нет карточек.</p>}
      </div>
    </div>
    <TileTooltip tip={tip} spells={visibleSpells} projected={spells} hero={hero} ruleset={ruleset} />
  </section>
}
