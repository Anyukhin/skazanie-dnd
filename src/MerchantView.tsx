import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import {
  ArrowLeft, ArrowLeftRight, CircleAlert, Coins, HandCoins, LoaderCircle, LayoutGrid, List, MapPin, Scale, Minus, Plus,
  PackageOpen, RefreshCw, ScrollText, Search, ShoppingBag, Sparkles, X,
} from 'lucide-react'
import './merchant-counter.css'
import { useSaleMarks } from './SaleMarksProvider'
import { saleLines } from './sale-marks'
import { barterPreview, tradeBalances } from './merchant-preview'
import { itemImageFor, type ItemImageInput } from './item-images'
import type { InventoryItem, Merchant, MerchantQuote, MerchantServiceQuote, MerchantStockItem, MerchantView as MerchantViewModel, Player } from './types'

type MerchantScreenProps = {
  merchant: Merchant
  player: Player
  sceneLocation: string
  stateVersion: number
  view: MerchantViewModel | null
  narration: string | null
  busy: boolean
  error: string | null
  onLoad: (merchantId: string, actorId: string) => void
  onBargain: (merchantId: string, actorId: string) => void
  onBuy: (merchantId: string, actorId: string, stockId: string, quantity: number) => void
  onBarter?: (merchantId: string, actorId: string, offer: Array<{ item_id: string; quantity: number }>, request: Array<{ stock_id: string; quantity: number }>, goldCp: number, expectedPayoutCp?: number) => Promise<boolean>
  onSell: (merchantId: string, actorId: string, itemId: string, quantity: number) => void
  onAppraise: (merchantId: string, actorId: string, itemId: string) => void
  onService: (merchantId: string, actorId: string, serviceId: string) => void
  onClose: () => void
}

type MerchantTab = 'sale' | 'trade' | 'barter' | 'services'
type ItemCategory = 'all' | InventoryItem['type']

const itemCategoryOrder: InventoryItem['type'][] = ['weapon', 'armor', 'consumable', 'tool', 'treasure', 'quest', 'document', 'other']

// Тип предмета приходит английским идентификатором и раньше печатался как есть:
// в русском интерфейсе игрок видел «consumable · potion-healing». Идентификатор
// каталога ему не нужен вовсе, а тип нужен словом.
const itemTypeLabels: Record<string, string> = {
  weapon: 'оружие',
  armor: 'доспех',
  consumable: 'расходник',
  tool: 'инструмент',
  quest: 'сюжетная вещь',
  treasure: 'ценность',
  document: 'бумаги',
  other: 'разное',
}

const itemTypeLabel = (type: string) => itemTypeLabels[type] ?? 'разное'

const serviceKindLabels: Record<MerchantServiceQuote['service']['kind'], string> = {
  appraisal: 'оценка',
  lodging: 'жильё',
  repair: 'ремонт',
  transport: 'перевозка',
  training: 'обучение',
  other: 'услуга',
}

function categoryLabel(category: ItemCategory) {
  if (category === 'all') return 'Все'
  const label = itemTypeLabel(category)
  return `${label.slice(0, 1).toLocaleUpperCase('ru')}${label.slice(1)}`
}

function categoryOptions(items: Array<{ type: InventoryItem['type'] }>) {
  const counts = new Map<InventoryItem['type'], number>()
  for (const item of items) counts.set(item.type, (counts.get(item.type) ?? 0) + 1)
  return [
    { id: 'all' as const, label: 'Все', count: items.length },
    ...itemCategoryOrder
      .filter((type) => counts.has(type))
      .map((type) => ({ id: type, label: categoryLabel(type), count: counts.get(type) ?? 0 })),
  ]
}

function normalizeQuery(value: string) {
  return value.trim().toLocaleLowerCase('ru')
}

function humanPricingExplanation(primary?: string, fallback?: string) {
  const technical = /(?:srd_[a-z0-9_]+|skazanie:economy|merchant[-_]policy[-_:]v\d+)/iu
  const candidate = [primary, fallback].find((value) => {
    const text = value?.trim()
    return Boolean(text && !technical.test(text))
  })
  return candidate?.trim() || 'Цена складывается из базовой стоимости товара, условий лавки и результата торга.'
}

function itemMatchesFilter(item: { name: string; type: InventoryItem['type']; description?: string; properties?: string }, query: string, category: ItemCategory) {
  if (category !== 'all' && item.type !== category) return false
  if (!query) return true
  return `${item.name} ${item.description ?? ''} ${item.properties ?? ''} ${itemTypeLabel(item.type)}`
    .toLocaleLowerCase('ru')
    .includes(query)
}

function MerchantFilters({
  items,
  visibleCount,
  query,
  category,
  onQueryChange,
  onCategoryChange,
  ariaLabel,
}: {
  items: Array<{ type: InventoryItem['type'] }>
  visibleCount: number
  query: string
  category: ItemCategory
  onQueryChange: (value: string) => void
  onCategoryChange: (value: ItemCategory) => void
  ariaLabel: string
}) {
  const options = categoryOptions(items)
  return <div className="merchant-filter-bar">
    <label className="merchant-search">
      <Search size={16} aria-hidden="true" />
      <span className="sr-only">{ariaLabel}</span>
      <input value={query} onChange={(event) => onQueryChange(event.target.value)} placeholder="Найти предмет" aria-label={ariaLabel} />
      {query && <button type="button" className="merchant-search-clear" onClick={() => onQueryChange('')} aria-label="Очистить поиск" title="Очистить поиск"><X size={14} /></button>}
    </label>
    <select value={category} aria-label="Категория предмета" onChange={event => onCategoryChange(event.target.value as ItemCategory)}>
      {options.map(option => <option key={option.id} value={option.id}>{option.label} ({option.count})</option>)}
    </select>
    <span className="merchant-filter-count" aria-live="polite">{visibleCount} из {items.length}</span>
  </div>
}

function MerchantItemArtwork({ item, name }: { item: ItemImageInput & { rarity?: InventoryItem['rarity'] }; name: string }) {
  const image = itemImageFor(item)
  return <span data-rarity={item.rarity} className={`merchant-item-art item-rarity-art${image ? '' : ' neutral'}`} role={image ? undefined : 'img'} aria-label={image ? undefined : `Предмет: ${name}`}>
    {image
      ? <img src={image} alt={name} style={{ objectPosition: item.imagePosition ?? 'center' }} />
      : <PackageOpen size={22} />}
  </span>
}

const coinNumber = new Intl.NumberFormat('ru-RU')
const coinLabels = [
  ['platinum', 'пм'],
  ['gold', 'зм'],
  ['silver', 'см'],
  ['copper', 'мм'],
] as const

/**
 * Цена монетами, а не дробью. Раньше 55 медяков показывались как «5,5 см» —
 * это читается сантиметрами и вдобавок предлагает половину серебряной монеты,
 * которой не существует. Правильно разложить по номиналам: «5 см 5 мм».
 */
function formatCopper(value?: number) {
  if (!Number.isFinite(value)) return '—'
  const cp = Math.max(0, Math.round(value ?? 0))
  if (cp === 0) return '0 мм'
  const parts: string[] = []
  const gold = Math.floor(cp / 100)
  const silver = Math.floor((cp % 100) / 10)
  const copper = cp % 10
  const number = (amount: number) => coinNumber.format(amount)
  if (gold) parts.push(`${number(gold)} зм`)
  if (silver) parts.push(`${silver} см`)
  if (copper) parts.push(`${copper} мм`)
  return parts.join(' ')
}

function percentage(value?: number) {
  if (!Number.isFinite(value)) return 'без поправки'
  const normalized = Number(value)
  if (normalized === 0) return 'без поправки'
  return `${normalized > 0 ? '+' : ''}${normalized}%`
}

function quoteTotal(quote: MerchantQuote | undefined, quantity: number) {
  if (!quote || !Number.isFinite(quote.unit_price_cp)) return null
  return Math.max(0, Math.round(quote.unit_price_cp)) * Math.max(1, Math.floor(quantity || 1))
}

function QuoteBreakdown({ quote, quantity, direction, soldOut = false }: { quote?: MerchantQuote; quantity: number; direction: 'buy' | 'sell'; soldOut?: boolean }) {
  if (soldOut) return <div className="merchant-no-quote">Товар распродан</div>
  if (!quote || quote.unit_price_cp <= 0) return <div className="merchant-no-quote">Торговец пока не назвал цену</div>
  const breakdown = quote.breakdown
  const total = quoteTotal(quote, quantity)
  return (
    <div className="merchant-quote">
      {breakdown && <details className="merchant-price-details">
        <summary>Как рассчитана цена</summary>
        <div className="merchant-price-flow" aria-label="Расшифровка цены">
        <span><small>{quote.price_provenance === 'server_appraisal_policy' ? 'ОЦЕНКА ТОРГОВЦА' : 'ОБЫЧНАЯ ЦЕНА'}</small><b>{formatCopper(breakdown.catalog_base_unit_cp)}</b></span>
        <i>→</i>
        <span><small>ПОЛИТИКА ТОРГОВЦА</small><b>{percentage(breakdown.merchant_adjustment_percent)}</b></span>
        <i>→</i>
        <span><small>РЕЗУЛЬТАТ ТОРГА</small><b>{percentage(breakdown.bargain_adjustment_percent)}</b></span>
        {Boolean(breakdown.customer_adjustment_percent) && <span><small>Условия для героя</small><b>{percentage(breakdown.customer_adjustment_percent)}</b></span>}
        {breakdown.resale_limit_cp != null && <span><small>Предел выкупа</small><b>{formatCopper(breakdown.resale_limit_cp)}</b></span>}
        {/* Слава показывается только когда она на что-то влияет: у торговца
            без фракций поправка нулевая, и лишний шаг цепочки её бы удлинял
            без смысла. */}
        {Boolean(breakdown.reputation_adjustment_percent) && <>
          <i>→</i>
          <span title="Поправка за славу отряда у фракций этого торговца"><small>СЛАВА ОТРЯДА</small><b>{percentage(breakdown.reputation_adjustment_percent)}</b></span>
        </>}
        {/* Скидка скупщика. Шаг появляется ровно там, где он есть: у честного
            торговца краденое вообще не доходит до котировки, а у скупщика
            цепочка обязана объяснить, почему вещь стоит меньше обычного, —
            иначе разбор цены не сходится, и скидка читается как ошибка. */}
        {Boolean(breakdown.stolen_adjustment_percent) && <>
          <i>→</i>
          <span className="merchant-stolen-step" title="Скупщик берёт чужую вещь дешевле обычного — и не задаёт вопросов"><small>КРАДЕНОЕ</small><b>{percentage(breakdown.stolen_adjustment_percent)}</b></span>
        </>}
        <i>→</i>
        <span className="merchant-final-price"><small>ЦЕНА ЗА 1</small><b>{formatCopper(breakdown.final_unit_price_cp)}</b></span>
        </div>
      </details>}
      <div className="merchant-quote-summary" aria-live="polite">
        <span><small>ЦЕНА ЗА 1</small><strong>{formatCopper(quote.unit_price_cp)}</strong></span>
        <span><small>{direction === 'buy' ? 'К СПИСАНИЮ' : 'К ПОЛУЧЕНИЮ'} · {Math.max(1, quantity)} шт.</small><strong>{formatCopper(total ?? undefined)}</strong></span>
      </div>
    </div>
  )
}

function QuantityPicker({ value, max, disabled, onChange }: { value: number; max: number; disabled: boolean; onChange: (quantity: number) => void }) {
  return <div className="merchant-quantity">
    <button type="button" aria-label="Уменьшить количество" disabled={disabled || value <= 1} onClick={() => onChange(value - 1)}><Minus size={16}/></button>
    <input aria-label="Количество"
      type="number"
      min={1}
      max={Math.max(1, max)}
      value={value}
      disabled={disabled}
      onChange={(event) => onChange(Math.min(Math.max(1, Math.floor(Number(event.target.value) || 1)), Math.max(1, max)))}
    />
    <button type="button" aria-label="Увеличить количество" disabled={disabled || value >= max} onClick={() => onChange(value + 1)}><Plus size={16}/></button>
  </div>
}

/** Оболочка лавки: затемнение, закрытие по Escape и по клику мимо окна. */
function MerchantShell({ onClose, children }: { onClose: () => void; children: ReactNode }) {
  const panel = useRef<HTMLElement>(null)
  // Обработчик держим в ref: onClose приходит новой стрелкой на каждый рендер
  // родителя, и без этого эффект перезапускался бы постоянно, забирая фокус из
  // поля количества прямо во время набора.
  const close = useRef(onClose)
  close.current = onClose

  useEffect(() => {
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const focusSelector = 'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), summary, a[href], [tabindex]:not([tabindex="-1"])'
    let focusFrame = 0
    const focusFirst = () => {
      const root = panel.current
      if (!root) return
      const first = root.querySelector<HTMLElement>(focusSelector)
      const target = first ?? root
      target.focus()
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        if (!event.repeat) close.current()
        return
      }
      if (event.key !== 'Tab') return
      const root = panel.current
      if (!root) return
      const focusable = Array.from(root.querySelectorAll<HTMLElement>(focusSelector)).filter((element) => element.offsetParent !== null)
      if (!focusable.length) {
        event.preventDefault()
        root.focus()
        return
      }
      const first = focusable[0]
      const last = focusable[focusable.length - 1]
      if (!root.contains(document.activeElement)) {
        event.preventDefault()
        first.focus()
      } else if (event.shiftKey && document.activeElement === first) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault()
        first.focus()
      }
    }
    window.addEventListener('keydown', onKey)
    // Фокус переносим в окно один раз при открытии: иначе Tab уводит по кнопкам
    // комнаты под затемнением, а с клавиатуры лавка недостижима.
    focusFrame = window.requestAnimationFrame(focusFirst)
    return () => {
      window.cancelAnimationFrame(focusFrame)
      window.removeEventListener('keydown', onKey)
      if (previousFocus?.isConnected) previousFocus.focus()
    }
  }, [])

  return <div className="merchant-backdrop" onMouseDown={() => close.current()}>
    <section ref={panel} tabIndex={-1} className="merchant-page merchant-modal merchant-counter" role="dialog" aria-modal="true" aria-label="Торговля" onMouseDown={(event) => event.stopPropagation()}>

      {children}
    </section>
  </div>
}

export function MerchantScreen(props: MerchantScreenProps) {
  return <MerchantCounter key={JSON.stringify([props.sceneLocation, props.merchant.id, props.player.id])} {...props} />
}

type Amounts = Record<string, number>

const layoutPreference = 'skazanie.merchant.layout'

function savedGrid() {
  try { return localStorage.getItem(layoutPreference) === 'grid' }
  catch { return false }
}

type EntryProps = {
  receipt?: boolean
  onSelect?: () => void
  active: boolean
  forecast: ReactNode
  grid: boolean
  item: InventoryItem | MerchantStockItem
  available: number
  price?: number
  state: string
  selected: number
  unavailable: boolean
  summary: ReactNode
  breakdown: ReactNode
  actions: ReactNode
  refusal: string
}

function MerchantEntry({ receipt, onSelect, active, forecast, grid, item, available, price, state, selected, unavailable, summary, breakdown, actions, refusal }: EntryProps) {
  const [mode, setMode] = useState<'closed' | 'peek' | 'selected'>('closed')
  const trigger = useRef<HTMLButtonElement>(null)
  const card = useRef<HTMLDivElement>(null)
  const hint = useId()
  const pinned = !onSelect && mode === 'selected'
  const visible = !receipt && grid && mode !== 'closed'
  const priced = price != null && price > 0
  const cost = priced ? formatCopper(price) : '—'
  const dismiss = () => {
    trigger.current?.focus({ preventScroll: true })
    setMode('closed')
  }

  useLayoutEffect(() => {
    if (!visible || !trigger.current || !card.current) return
    const button = trigger.current
    const list = button.closest('.merchant-grid')
    const popup = card.current
    // Координаты окна, чтобы прокрутка прилавка не обрезала подсказку.
    function position() {
      const r = button.getBoundingClientRect()
      const w = popup.offsetWidth, h = popup.offsetHeight
      const rightFits = r.right + 18 + w <= innerWidth
      const beside = rightFits || r.left >= w + 18
      const left = rightFits ? r.right + 10 : beside ? r.left - w - 10 : (innerWidth-w)/2
      const top = beside ? r.top + (r.height-h)/2 : r.top > h+18 ? r.top-h-10 : r.bottom+10
      popup.style.left = Math.max(8, Math.min(innerWidth-w-8, left)) + 'px'
      popup.style.top = Math.max(8, Math.min(innerHeight-h-8, top)) + 'px'
    }
    function outside(e: Event) {
      if (e.target instanceof Node && !button.contains(e.target) && !popup.contains(e.target)) setMode('closed')
    }
    function scroll(e: Event) {
      if (e.target instanceof Node && popup.contains(e.target)) return
      const bounds = list?.getBoundingClientRect()
      const r = button.getBoundingClientRect()
      if (bounds && (r.bottom < bounds.top || r.top > bounds.bottom)) setMode('closed')
      else position()
    }
    function escape(e: KeyboardEvent) {
      if (e.key !== 'Escape') return
      e.preventDefault()
      e.stopPropagation()
      dismiss()
    }
    position()
    const observer = new ResizeObserver(position)
    observer.observe(popup)
    window.addEventListener('keydown', escape, true)
    window.addEventListener('pointerdown', outside, true)
    window.addEventListener('focusin', outside, true)
    window.addEventListener('scroll', scroll, true)
    window.addEventListener('resize', position)
    return () => {
      observer.disconnect()
      window.removeEventListener('keydown', escape, true)
      window.removeEventListener('pointerdown', outside, true)
      window.removeEventListener('focusin', outside, true)
      window.removeEventListener('scroll', scroll, true)
      window.removeEventListener('resize', position)
    }
  }, [visible])

  const description = <>
    <h3>{item.name}</h3>
    <small>{[categoryLabel(item.type), item.rarity, item.weight != null && item.weight.toLocaleString('ru') + ' фнт.', available + ' шт.'].filter(Boolean).join(' · ')}</small>
    {item.description && <p>{item.description}</p>}
    {item.properties && item.properties !== item.description && <p>{item.properties}</p>}
    {'charges' in item && item.charges && <p>Заряды {item.charges.current} из {item.charges.max}</p>}
    {'contents' in item && !!item.contents?.length && <p>Внутри — {item.contents.map(row => row.name + ' × ' + row.quantity).join(', ')}</p>}
    <strong>{state}</strong>
    {refusal && <p className="merchant-refusal">{refusal}</p>}
  </>
  if (receipt) return <>
    <MerchantItemArtwork item={item} name={item.name} />
    {description}
    <div className="merchant-receipt-total">
      {breakdown}
      {forecast}
      {actions}
    </div>
  </>
  if (!grid && onSelect) return <button type="button" className="merchant-row" aria-pressed={active} onClick={onSelect}>
    {summary}
  </button>
  if (!grid) return <article className="merchant-item" data-chosen={!!selected}>
    <details>
      <summary>{summary}</summary>
      <p>{categoryLabel(item.type)} {item.rarity} · {item.description || item.properties || 'Описание отсутствует'}</p>
      {breakdown}
    </details>
    {refusal && <p className="merchant-refusal">{refusal}</p>}
    {actions}
  </article>

  function peek() {
    if (!pinned && !trigger.current?.closest('.merchant-modal')?.querySelector('.merchant-slot[aria-expanded=true]')) setMode('peek')
  }
  return <article className="merchant-cell" data-chosen={active || !!selected}>
    <button className="merchant-slot" data-id={'stock_id' in item ? item.stock_id : item.id} ref={trigger} type="button" aria-expanded={onSelect ? undefined : pinned} aria-haspopup={onSelect ? undefined : 'dialog'} aria-pressed={onSelect ? active : undefined}
      aria-description={item.rarity}
      aria-label={[item.name, available + ' шт.', cost, state, selected ? 'В обмене ' + selected : ''].filter(Boolean).join(', ')}
      aria-describedby={visible && !pinned ? hint : undefined}
      onPointerEnter={e => { if (e.pointerType === 'mouse') peek() }}
      onPointerLeave={() => { if (!pinned) setMode('closed') }}
      onKeyDown={event => {
        const row = event.currentTarget.closest('.merchant-grid')
        if (!row || !['ArrowRight','ArrowLeft','ArrowUp','ArrowDown','Home','End'].includes(event.key)) return
        const slots = Array.from(row.querySelectorAll<HTMLButtonElement>('.merchant-slot'))
        const index = slots.indexOf(event.currentTarget)
        const columns = getComputedStyle(row).gridTemplateColumns.split(' ').length
        const target = { ArrowRight:index+1, ArrowLeft:index-1, ArrowUp:index-columns,
          ArrowDown:index+columns, Home:0, End:slots.length-1 }[event.key]
        event.preventDefault()
        if (target != null) slots[target]?.focus()
      }}
      onFocus={e => { if (e.currentTarget.matches(':focus-visible')) peek() }}
      onClick={() => { setMode(onSelect || pinned ? 'closed' : 'selected'); onSelect?.() }}>
      <MerchantItemArtwork item={item} name={item.name} />
      <span className="merchant-count">×{available}</span>
      {selected > 0 ? <span className="merchant-mark">✓ {selected}</span> : unavailable && <CircleAlert className="merchant-locked" size={16} />}
      <b>{cost.replace(/ (зм|см|мм)/gu, '\u00a0$1')}</b>
    </button>
    {visible && <div ref={card} className="merchant-inspect" role={pinned ? 'dialog' : 'tooltip'} aria-label={pinned ? item.name : undefined} id={hint}>
      {pinned && <button className="merchant-dismiss" type="button" aria-label="Закрыть сведения" onClick={dismiss}><X size={17}/></button>}
      {description}
      {pinned ? <>
        {breakdown}
        {actions}
      </> : <p>{priced && <>За единицу · {cost}<br/></>}{onSelect ? "Выбрать предмет" : "Нажмите, чтобы открыть действия"}</p>}
    </div>}
  </article>
}

function MerchantCounter({ merchant, player, sceneLocation, stateVersion, view, narration, busy, error, onLoad, onBargain, onBuy, onBarter, onSell, onAppraise, onService, onClose }: MerchantScreenProps) {
  const [grid, setGrid] = useState(savedGrid)
  function changeLayout(next: boolean) {
    setGrid(next)
    try { localStorage.setItem(layoutPreference, next ? 'grid' : 'list') }
    catch { /* В приватном окне выбор действует до закрытия лавки. */ }
  }
  const sale = useSaleMarks()
  const [draft, setDraft] = useState<Amounts>({})
  const [tab, setTab] = useState<MerchantTab>('trade')
  const [side, setSide] = useState<'sell' | 'buy' | 'receipt'>('buy')
  const [selection, setSelection] = useState<{ direction: 'sell' | 'buy'; id: string }>()
  const receiptPanel = useRef<HTMLElement>(null)
  function selectItem(direction: 'sell' | 'buy', id: string) {
    setSelection({ direction, id })
    setSide('receipt')
    requestAnimationFrame(() => {
      receiptPanel.current?.scrollTo(0, 0)
      receiptPanel.current?.focus({ preventScroll: true })
    })
  }
  const [offer, setOffer] = useState<Amounts>({})
  const [request, setRequest] = useState<Amounts>({})
  const [gold, setGold] = useState(0)
  const [pending, setPending] = useState(false)
  const [refused, setRefused] = useState(false)
  const barter = tab === 'barter'
  const [buyQuery, setBuyQuery] = useState('')
  const [buyCategory, setBuyCategory] = useState<ItemCategory>('all')
  const [sellQuery, setSellQuery] = useState('')
  const [sellCategory, setSellCategory] = useState<ItemCategory>('all')
  const [buyQuantities, setBuyQuantities] = useState<Record<string, number>>({})
  const [sellQuantities, setSellQuantities] = useState<Record<string, number>>({})
  const lastAutoLoadKey = useRef('')


  const quotedVersion = Number(view?.expected_state_version ?? view?.state_version)
  const viewMatchesContext = view?.merchant.id === merchant.id
    && view.actor_id === player.id
    && Number.isInteger(quotedVersion)
    && quotedVersion >= stateVersion
  const serverView = viewMatchesContext ? view : null
  const shownMerchant = serverView?.merchant ?? merchant

  useEffect(() => {
    const autoLoadKey = `${sceneLocation}\0${stateVersion}\0${merchant.id}\0${player.id}`
    // Ответ сделки уже содержит свежую витрину: повторный GET стёр бы её реплику.
    if (lastAutoLoadKey.current && viewMatchesContext) {
      lastAutoLoadKey.current = autoLoadKey
      return
    }
    // Даже совпадающая с контекстом старая котировка обновляется один раз при
    // открытии: рядом с ней мог сохраниться уже неактуальный merchantError.
    if (!busy && lastAutoLoadKey.current !== autoLoadKey) {
      lastAutoLoadKey.current = autoLoadKey
      onLoad(merchant.id, player.id)
    }
  }, [busy, merchant.id, onLoad, player.id, sceneLocation, stateVersion, viewMatchesContext])

  const currency = serverView?.balance ?? player.currency
  const balanceCp = serverView?.balance_cp ?? currency.copper + currency.silver * 10 + currency.gold * 100 + currency.platinum * 1000
  const merchantPurseCp = serverView?.merchant_purse_cp ?? shownMerchant.purse_cp
  const stock = shownMerchant.stock
  const inventory = player.inventory
  const serviceQuotes = serverView?.service_quotes ?? []
  const buyQuoteById = useMemo(() => new Map((serverView?.buy_quotes ?? []).map((quote) => [quote.stock_id, quote])), [serverView?.buy_quotes])
  const sellQuoteById = useMemo(() => new Map((serverView?.sell_quotes ?? []).map((quote) => [quote.item_id, quote])), [serverView?.sell_quotes])
  const visibleStock = useMemo(() => stock.filter((item) => itemMatchesFilter(item, normalizeQuery(buyQuery), buyCategory)), [buyCategory, buyQuery, stock])
  const visibleInventory = useMemo(() => inventory.filter((item) => itemMatchesFilter(item, normalizeQuery(sellQuery), sellCategory)), [inventory, sellCategory, sellQuery])
  const controlsDisabled = busy || pending || Boolean(error) || shownMerchant.available !== true || !serverView
  const bargainAttempted = Boolean(serverView?.bargain?.attempted)
  const pricingExplanation = humanPricingExplanation(serverView?.pricing_explanation, shownMerchant.pricing.description)
  const serviceCount = serverView ? serviceQuotes.length : shownMerchant.services?.length ?? 0
  const emptyFiltered = (kind: 'buy' | 'sell') => <div className="merchant-filter-empty">
    <Search size={23} />
    <b>Ничего не найдено</b>
    <span>{kind === 'buy' ? 'Измените запрос или выберите другую категорию.' : 'Измените запрос или категорию инвентаря.'}</span>
    <button className="game-action is-compact" type="button" onClick={() => kind === 'buy' ? (setBuyQuery(''), setBuyCategory('all')) : (setSellQuery(''), setSellCategory('all'))}>Сбросить фильтры</button>
  </div>

  const renderService = (quote: MerchantServiceQuote) => {
    const refusal = !quote.available ? (quote.unavailable_reason || 'Услуга сейчас недоступна') : !quote.can_afford ? 'Недостаточно монет' : ''
    return <article className="merchant-item merchant-service-item" key={`service:${quote.service_id}`}>
      <div className="merchant-item-title">
        <div className="merchant-item-art neutral" role="img" aria-label={`Услуга: ${quote.service.name}`}><ScrollText size={21} /></div>
        <span>
          <small>Услуга · {serviceKindLabels[quote.service.kind]}</small>
          <h3>{quote.service.name}</h3>
          <p>{quote.service.description || `Продолжительность: ${quote.service.duration_minutes} мин.`}</p>
        </span>
        <em className={`merchant-item-state ${refusal ? 'warning' : 'available'}`}>{refusal || `${quote.service.duration_minutes} мин.`}</em>
      </div>
      <div className="merchant-quote">
        <div className="merchant-transaction-total" aria-live="polite"><span>К СПИСАНИЮ</span><b><strong>{formatCopper(quote.price_cp)}</strong></b></div>
      </div>
      <div className="merchant-item-actions">
        <span>{refusal && <em className="merchant-refusal">{refusal}</em>}</span>
        {/* Запрет обязан объясняться причиной, а не молчаливо неактивной
            кнопкой: сервер присылает её вместе с котировкой. */}
        <button
          className="game-action is-primary is-compact"
          type="button"
          onClick={() => onService(shownMerchant.id, player.id, quote.service_id)}
          disabled={controlsDisabled || !quote.available || !quote.can_afford}
          title={refusal || undefined}
        >
          <ScrollText size={15} />{!quote.available ? 'Отказано' : !quote.can_afford ? 'Недостаточно монет' : `Заказать · ${formatCopper(quote.price_cp)}`}
        </button>
      </div>
    </article>
  }


  const customer = serverView?.customer
  const discounts = (bps: number) => (bps / 100).toLocaleString('ru', { maximumFractionDigits: 2 }) + '%'
  // В обмене деньги нужны только на разницу. max_quantity учитывает
  // кошелёк при прямой покупке, поэтому здесь проверяем физический остаток.
  const selections = (direction: 'sell' | 'buy') => {
    const selling = direction === 'sell'
    return Object.entries(selling ? offer : request).map(([id, quantity]) => {
      const item = selling ? inventory.find(row => row.id === id) : stock.find(row => row.stock_id === id)
      const quote = (selling ? sellQuoteById : buyQuoteById).get(id)
      const available = Math.min(999, item?.quantity ?? 0, quote?.available_quantity ?? Infinity)
      const valid = !!quote && !!item && quantity <= available && quantity > 0 && !quote.appraisal_required
        && Number.isFinite(quote.unit_price_cp) && quote.unit_price_cp > 0 && !quote.unavailable_reason
        && (selling ? quote.can_sell !== false && !('equipped' in item && item.equipped) : quote.can_buy !== false)
      return { id, quantity, item, valid, cost: quoteTotal(quote, quantity) ?? 0 }
    })
  }
  const offered = selections('sell'), requested = selections('buy')
  const { offeredCp, requestedCp, change, difference, both, invalid, problem } =
    barterPreview(offered, requested, balanceCp, merchantPurseCp, gold)

  function forecast(delta: number | null) {
    if (delta == null) return null
    const { wallet, till } = tradeBalances(balanceCp, merchantPurseCp, delta)
    return <div className="merchant-forecast" aria-live="polite">
      <div>Кошелёк после сделки <b>{wallet < 0 ? 'Не хватает ' + formatCopper(-wallet) : formatCopper(wallet)}</b></div>
      {till != null && <div>Касса после сделки <b>{till < 0 ? 'Не хватает ' + formatCopper(-till) : formatCopper(till)}</b></div>}
    </div>
  }
  const warning = problem ? {
    invalid: 'Состав или цена изменились. Проверьте выбранные вещи.',
    incomplete: 'Выберите вещи с обеих сторон.',
    wallet: 'У вас недостаточно монет.',
    till: 'В кассе не хватает монет для сдачи.',
    short: 'До равного обмена не хватает ' + formatCopper(difference - gold) + '.',
    excess: 'Уберите лишние монеты или уравняйте предложение.',
  }[problem] : ''
  function adjust(direction: 'sell' | 'buy', id: string, quantity: number) {
    const set = direction === 'sell' ? setOffer : setRequest
    set(values => {
      const next = { ...values }
      if (quantity > 0) next[id] = quantity
      else delete next[id]
      return next
    })
    setGold(0)
    setRefused(false)
  }
  function reset() {
    setOffer({})
    setRequest({})
    setGold(0)
    setRefused(false)
  }
  async function submit() {
    if (!onBarter || controlsDisabled || problem) return
    setPending(true)
    try {
      const ok = await onBarter(merchant.id, player.id,
        offered.map(({ id, quantity }) => ({ item_id: id, quantity })),
        requested.map(({ id, quantity }) => ({ stock_id: id, quantity })), gold)
      if (ok) reset()
      else setRefused(true)
    } catch {
      setRefused(true)
    } finally {
      setPending(false)
    }
  }

  function exchangeLine(direction: 'sell' | 'buy', id: string, available: number, disabled: boolean) {
    const entries = direction === 'sell' ? offer : request
    const quantity = entries[id] ?? 0
    const limit = Math.min(available,999)
    const full = !quantity && Object.keys(entries).length >= 32
    return <div className="merchant-stepper">
      {quantity > 0 && <>
        <button type="button" aria-label="Убрать одну вещь" disabled={pending} onClick={() => adjust(direction,id,quantity-1)}><Minus size={15}/></button>
        <input aria-label="Количество для обмена" type="number" min={0} max={limit} value={quantity} disabled={pending}
          onChange={event => adjust(direction,id,Math.min(limit, Math.max(0, Math.floor(Number(event.target.value)))))} />
      </>}
      <button type="button" disabled={controlsDisabled || disabled || full || quantity >= limit}
        onClick={() => adjust(direction,id,quantity+1)} aria-label="Добавить к обмену" title={full ? 'До 32 разных предметов' : 'Добавить к обмену'}>
        <Plus size={16} />{quantity === 0 && (full ? 'Лимит' : 'В обмен')}
      </button>
    </div>
  }
  function tray(direction: 'sell' | 'buy') {
    const selling = direction === 'sell'
    const rows = selling ? offered : requested
    return <section className="merchant-tray">
      <h3>{selling ? 'Отдаёте' : 'Получаете'} <b>{formatCopper(selling ? offeredCp : requestedCp)}</b></h3>
      {!rows.length && <p>{selling ? 'Добавьте вещь из сумки.' : 'Добавьте товар с прилавка.'}</p>}
      {rows.map(({ id, quantity, item, valid, cost }) => <button key={id} type="button" disabled={pending}
        aria-label={'Убрать из обмена «' + (item?.name ?? 'Недоступный предмет') + '»'} onClick={() => adjust(direction,id,0)}>
        {item && <MerchantItemArtwork item={item} name={item.name} />}
        <span>{item?.name ?? 'Предмет недоступен'} × {quantity}</span>
        <b>{valid ? formatCopper(cost) : 'Недоступно'}</b><X size={14} />
      </button>)}
    </section>
  }
  const swap = <aside className="merchant-exchange" data-active={side === 'receipt'} aria-label="Предложение обмена">
    <h2><ArrowLeftRight size={22}/> Условия обмена</h2>
    <div className="merchant-trays">{tray('buy')}{tray('sell')}</div>
    <div className="merchant-settle">
      {both && difference > 0 && <label>Доплата, мм
        <input type="number" min={0} max={balanceCp} disabled={pending} value={gold}
          onChange={event => { setRefused(false); setGold(Math.min(balanceCp, Math.max(0, Math.floor(Number(event.target.value))))) }} />
      </label>}
      <strong><Scale size={19}/>{!both ? 'Обмен' : change ? 'Сдача ' + formatCopper(change) : difference ? 'Доплатить ' + formatCopper(difference) : 'Равный обмен'}</strong>
      {both && !invalid && forecast(difference - change)}
      <span role="status">{refused && !error ? 'Торговец не принял предложение.' : warning}</span>
      {both && difference > 0 && <button type="button" disabled={controlsDisabled || gold === difference || difference > balanceCp || invalid} onClick={() => {setGold(difference); setRefused(false)}}>Внести точную сумму</button>}
      <button className="merchant-commit" type="button" disabled={controlsDisabled || !!problem} onClick={submit}>Предложить обмен</button>
      <button type="button" disabled={pending || (!offered.length && !requested.length)} onClick={reset}>Очистить</button>
    </div>
  </aside>

  const marked = sale ? saleLines(inventory, sale.marks, sellQuoteById, player.id) : []
  const markedCount = Object.keys(sale?.marks ?? {}).length
  const lines = marked.flatMap(({ item, limit, unit }) => {
    const quantity = Math.min(draft[item.id] ?? 0, limit)
    return quantity > 0 ? [{ item, limit, unit, quantity }] : []
  })
  const totalSale = lines.reduce((sum, line) => sum + line.quantity * line.unit, 0)
  const insufficient = totalSale > (merchantPurseCp ?? Infinity)
  const proposeButton = useRef<HTMLButtonElement>(null)
  function cancelSale() {
    if (pending) return
    setTab('trade')
    setRefused(false)
    requestAnimationFrame(() => proposeButton.current?.focus())
  }
  function startSale() {
    setDraft(Object.fromEntries(marked.map(({ item, limit }) => [item.id, limit])))
    setTab('sale')
    setRefused(false)
  }
  async function submitSale() {
    if (!onBarter || controlsDisabled || !lines.length || insufficient) return
    setPending(true)
    try {
      const ok = await onBarter(merchant.id, player.id,
        lines.map(({ item, quantity }) => ({ item_id: item.id, quantity })), [], 0, totalSale)
      if (ok) setTab('trade')
      setRefused(!ok)
    } catch {
      setRefused(true)
    } finally { setPending(false) }
  }
  const saleDraft = <section className="merchant-services merchant-sale" aria-label="Продажа отмеченного">
    <h2>Торговля → Продажа отмеченного</h2>
    <p>Черновик предложения · {shownMerchant.name}. Выбрано {lines.length} из {markedCount} отмеченных стопок. До 32 позиций за сделку.</p>
    {markedCount > marked.length && <p>Остальные метки сохранятся. Проверьте оценку вещей и условия лавки.</p>}
    {lines.map(({ item, limit, unit, quantity }) => {
      function changeQuantity(value: number) {
        setDraft(old => ({ ...old, [item.id]: Math.max(0, Math.min(limit, Math.floor(value))) }))
        setRefused(false)
      }
      return <article key={item.id} className="merchant-sale-line">
        <MerchantItemArtwork item={item} name={item.name} />
        <div><h3>{item.name}</h3><small>{formatCopper(unit)} за шт. · доступно {limit}</small></div>
        <div className="merchant-stepper">
          <button type="button" disabled={pending || quantity === 1} aria-label={'Уменьшить · ' + item.name} onClick={() => changeQuantity(quantity - 1)}><Minus size={15}/></button>
          <input type="number" min={1} max={limit} value={quantity} disabled={pending} aria-label={'Продать · ' + item.name}
            onChange={event => changeQuantity(Math.max(1, Number(event.target.value)))}/>
          <button type="button" disabled={pending || quantity >= limit} aria-label={'Увеличить · ' + item.name} onClick={() => changeQuantity(quantity + 1)}><Plus size={15}/></button>
        </div>
        <b>{formatCopper(unit * quantity)}</b>
        <button type="button" disabled={pending} aria-label={'Убрать из предложения · ' + item.name} onClick={() => changeQuantity(0)}><X size={16}/></button>
      </article>
    })}
    <div className="merchant-settle">
      <strong>Вы получите {formatCopper(totalSale)}</strong>
      {forecast(-totalSale)}
      <span role="status">{insufficient ? 'В кассе не хватает монет. Уменьшите предложение.'
        : !lines.length ? 'В предложении нет доступных вещей.' : refused && !error ? 'Торговец не принял предложение.' : ''}</span>
      <button type="button" className="merchant-commit" disabled={controlsDisabled || !lines.length || insufficient} onClick={submitSale}>Продать отмеченное</button>
      <button type="button" disabled={pending} onClick={cancelSale} title="Вернуться к торговле без продажи (Esc)">Отменить предложение</button>
    </div>
  </section>

  const selectedDirection = selection?.direction ?? (stock.length ? 'buy' : 'sell')
  const selectedId = selection?.id ?? stock[0]?.stock_id ?? inventory[0]?.id
  const selectedStock = selectedDirection === 'buy' && stock.find(item => item.stock_id === selectedId)
  const selectedItem = selectedDirection === 'sell' && inventory.find(item => item.id === selectedId)
  function buyEntry(item: MerchantStockItem, receipt = false) {
    const quote = buyQuoteById.get(item.stock_id)
    const stockAvailable = Math.max(0, quote?.available_quantity ?? item.quantity)
    const purchaseMax = Math.max(0, Math.min(stockAvailable, quote?.max_quantity ?? stockAvailable))
    const quantity = barter ? request[item.stock_id] ?? 1 : Math.min(buyQuantities[item.stock_id] ?? 1, Math.max(1, purchaseMax))
    const tradeRefusal = quote?.can_buy === false ? (quote.unavailable_reason || 'Торговец отказывает отряду') : ''
    const soldOut = stockAvailable < 1
    const stateLabel = soldOut ? 'Нет в наличии' : tradeRefusal ? 'Отказано' : !quote ? 'Нет котировки' : quote.can_afford === false || purchaseMax < 1 ? 'Недостаточно монет' : `${stockAvailable} в наличии`

    const status = barter && quote && !tradeRefusal && !soldOut ? stockAvailable + ' в наличии' : stateLabel
    const buyDisabled = controlsDisabled || !quote || purchaseMax < 1 || quote.can_afford === false || quote.can_buy === false
    const active = selectedDirection === 'buy' && selectedId === item.stock_id
    const total = quoteTotal(quote, quantity)
    return <MerchantEntry receipt={receipt} active={active}
      onSelect={barter ? undefined : () => selectItem('buy', item.stock_id)}
      forecast={receipt && forecast(soldOut || tradeRefusal || total == null ? null : total)} key={item.stock_id} grid={grid} item={item}
      available={stockAvailable} selected={barter ? request[item.stock_id] ?? 0 : 0}
      state={status} refusal={tradeRefusal}
      price={soldOut ? undefined : quote?.unit_price_cp}
      unavailable={soldOut || !quote || !!tradeRefusal || (!barter && quote.can_afford === false)}
      summary={<>
          <MerchantItemArtwork item={item} name={item.name} />
          <span><h3>{item.name}</h3><small>{status}</small></span>
          <b>{soldOut ? 'Нет в наличии' : !quote ? 'Нет котировки' : formatCopper(quote.unit_price_cp)}</b>
         </>}
      breakdown={<QuoteBreakdown quote={quote} quantity={quantity} direction="buy" soldOut={soldOut} />}
      actions={<div className="merchant-item-actions">
        {barter ? exchangeLine('buy',item.stock_id,Math.min(stockAvailable,item.quantity), !quote || !!tradeRefusal || soldOut) : <>
          <QuantityPicker value={quantity} max={purchaseMax} disabled={buyDisabled} onChange={(next) => setBuyQuantities((values) => ({ ...values, [item.stock_id]: next }))} />
          <button className="game-action is-primary is-compact" type="button" onClick={() => onBuy(shownMerchant.id, player.id, item.stock_id, quantity)} disabled={buyDisabled} title={tradeRefusal || undefined}><ShoppingBag size={15} />{soldOut ? 'Нет в наличии' : !quote ? 'Нет котировки' : tradeRefusal ? 'Отказано' : quote.can_afford === false || purchaseMax < 1 ? 'Недостаточно монет' : `Купить · ${formatCopper(total ?? undefined)}`}</button>
        </>}
      </div>}
    />
  }
  function sellEntry(item: InventoryItem, receipt = false) {
    const quote = sellQuoteById.get(item.id)
    const maximumCandidates = [item.quantity, quote?.available_quantity, quote?.max_quantity].filter((value): value is number => Number.isFinite(value))
    const maximum = Math.max(0, maximumCandidates.length ? Math.min(...maximumCandidates) : 0)
    const quantity = barter ? offer[item.id] ?? 1 : Math.max(1, Math.min(sellQuantities[item.id] ?? 1, Math.max(1, maximum)))
    const canSell = quote?.can_sell !== false
    const appraisalRequired = quote?.appraisal_required === true
    const canAppraise = appraisalRequired && quote?.can_appraise === true
    const merchantCanAfford = quote?.can_afford !== false
    const sellRefusal = quote?.unavailable_reason || quote?.reason || ''
    const stateLabel = !quote ? 'Нет котировки' : appraisalRequired ? 'Нужна оценка' : sellRefusal || !canSell ? 'Не принимает' : !merchantCanAfford ? 'У торговца нет монет' : `${maximum} доступно`

    const status = item.equipped ? 'Надето' : barter && canSell && quote && !appraisalRequired ? item.quantity + ' в инвентаре' : stateLabel
    const sellDisabled = controlsDisabled || !quote || !!item.equipped || !!sellRefusal || !canSell || !merchantCanAfford || maximum < 1
    const active = selectedDirection === 'sell' && selectedId === item.id
    const total = quoteTotal(quote, quantity)
    return <MerchantEntry receipt={receipt} active={active}
      onSelect={barter ? undefined : () => selectItem('sell', item.id)}
      forecast={receipt && forecast(appraisalRequired || !canSell || item.equipped || total == null ? null : -total)} key={item.id} grid={grid} item={item}
      available={item.quantity} selected={barter ? offer[item.id] ?? 0 : 0}
      state={status} refusal={sellRefusal}
      price={appraisalRequired || !canSell ? undefined : quote?.unit_price_cp}
      unavailable={item.equipped || !quote || appraisalRequired || !canSell || (!barter && !merchantCanAfford)}
      summary={<>
          <MerchantItemArtwork item={item} name={item.name} />
          <span><h3>{item.name}</h3><small>{status}</small></span>
          <b>{appraisalRequired || !canSell || !quote ? '—' : formatCopper(quote.unit_price_cp)}</b>
         </>}
      breakdown={appraisalRequired ? null : <QuoteBreakdown quote={quote} quantity={quantity} direction="sell" />}
      actions={<div className="merchant-item-actions">
        {canAppraise ? <button type="button" onClick={() => onAppraise(shownMerchant.id, player.id, item.id)} disabled={controlsDisabled}><Search size={15} />Оценить</button>
          : appraisalRequired ? <span>Оценка сейчас недоступна</span>
          : barter ? exchangeLine('sell',item.id,Math.min(item.quantity,quote?.available_quantity ?? Infinity),!quote || !canSell || !!item.equipped)
          : <>
            <QuantityPicker value={quantity} max={maximum} disabled={sellDisabled} onChange={(next) => setSellQuantities((values) => ({ ...values, [item.id]: next }))} />
            <button className="game-action is-primary is-compact" type="button" onClick={() => onSell(shownMerchant.id, player.id, item.id, quantity)} disabled={sellDisabled} title={canSell ? undefined : (sellRefusal || undefined)}><HandCoins size={15} />{!quote ? 'Нет котировки' : sellRefusal ? 'Отказано' : !merchantCanAfford ? 'У торговца нет монет' : canSell && maximum > 0 ? `Продать · ${formatCopper(total ?? undefined)}` : 'Не покупает'}</button>
          </>}
      </div>}
    />
  }

  const receipt = <aside className="merchant-receipt" ref={receiptPanel} tabIndex={-1}
    aria-label="Условия сделки" data-active={side === 'receipt'}>
    {selectedStock ? buyEntry(selectedStock, true) : selectedItem ? sellEntry(selectedItem, true)
      : <p>Выберите товар с прилавка или вещь из сумки.</p>}
  </aside>

  const buyPanel = <section className="merchant-buy-panel merchant-side" data-active={side === 'buy'} aria-label="Прилавок">
    <div className="merchant-party">
      <div className="merchant-avatar">{shownMerchant.portrait ? <img src={shownMerchant.portrait} alt="" /> : <span>{shownMerchant.initials ?? shownMerchant.name.slice(0, 2).toLocaleUpperCase('ru')}</span>}</div>
      <div><h2>{shownMerchant.name}</h2><small>{shownMerchant.title || 'Торговец'}</small></div>
      <div className="merchant-balance"><small>Касса</small><b><Coins size={16}/>{formatCopper(merchantPurseCp)}</b></div>
    </div>
    <MerchantFilters items={stock} visibleCount={visibleStock.length} query={buyQuery} category={buyCategory} onQueryChange={setBuyQuery} onCategoryChange={setBuyCategory} ariaLabel="Поиск товаров для покупки" />
    <div className={grid ? "merchant-items merchant-grid" : "merchant-items"}>
      {!stock.length ? <p>Прилавок пуст</p> : !visibleStock.length ? emptyFiltered('buy') : visibleStock.map(item => buyEntry(item))}
    </div>
  </section>
  const sellPanel = <section className="merchant-sell-panel merchant-side" data-active={side === 'sell'} aria-label="Инвентарь героя">
    <div className="merchant-party">
      <div className="merchant-avatar">{player.portrait ? <img src={player.portrait} style={{objectPosition:player.portraitPosition}} alt=""/> : player.initials || player.character.slice(0,2)}</div>
      <div><h2>{player.character}</h2><small>Ваш инвентарь</small></div>
      <div className="merchant-balance"><small>Кошелёк</small><b><Coins size={16}/>{formatCopper(balanceCp)}</b>
        <small>{coinLabels.filter(([coin]) => currency[coin] > 0).map(([coin, label]) => currency[coin] + ' ' + label).join(' · ')}</small>
      </div>
    </div>
    <MerchantFilters items={inventory} visibleCount={visibleInventory.length} query={sellQuery} category={sellCategory} onQueryChange={setSellQuery} onCategoryChange={setSellCategory} ariaLabel="Поиск предметов в инвентаре" />
    <div className={grid ? "merchant-items merchant-grid" : "merchant-items"}>
      {!inventory.length ? <p>В инвентаре пока нет предметов</p> : !visibleInventory.length ? emptyFiltered('sell') : visibleInventory.map(item => sellEntry(item))}
    </div>
  </section>

  return <MerchantShell onClose={tab === 'sale' ? cancelSale : onClose}>
    <header className="merchant-top">
      <div className="merchant-location"><button type="button" onClick={onClose}><ArrowLeft size={17}/>К разговору</button>
        <span><MapPin size={16}/> {sceneLocation}</span></div>
      <nav className="merchant-tabs" aria-label="Торговые операции">
        <button type="button" id="merchant-trade-tab" aria-pressed={tab === 'trade' || tab === 'sale'} onClick={tab === 'sale' ? cancelSale : () => setTab('trade')}><ShoppingBag size={18}/> Торговля</button>
        {onBarter && <button type="button" id="merchant-barter-tab" aria-pressed={barter} onClick={() => setTab('barter')}><ArrowLeftRight size={18}/> Обмен</button>}
        {serviceCount > 0 && <button type="button" id="merchant-services-tab" aria-pressed={tab === 'services'} onClick={() => setTab('services')}><ScrollText size={18}/> Услуги <span>· {serviceCount}</span></button>}
      </nav>
      <div className="merchant-tools">
        {tab !== 'services' && tab !== 'sale' && <div className="merchant-layout-switch" role="group" aria-label="Вид инвентарей">
          <button type="button" data-mode="list" aria-label="Список" title="Список" aria-pressed={!grid} onClick={() => changeLayout(false)}><List size={18}/></button>
          <button type="button" data-mode="grid" aria-label="Сетка" title="Сетка" aria-pressed={grid} onClick={() => changeLayout(true)}><LayoutGrid size={18}/></button>
        </div>}
        <button type="button" title="Обновить котировки" aria-label="Обновить котировки" disabled={busy || pending || !shownMerchant.available} onClick={() => onLoad(merchant.id,player.id)}><RefreshCw size={17}/></button>
        <button type="button" className="merchant-close" aria-label="Закрыть лавку" title={tab === 'sale' ? 'Закрыть лавку' : 'Закрыть лавку (Escape)'} onClick={onClose}><X size={21}/></button>
      </div>
    </header>
    <div className="merchant-address">
      <blockquote>{narration || shownMerchant.greeting || shownMerchant.description || shownMerchant.name}</blockquote>
      {onBarter && markedCount > 0 && tab !== 'sale' && <button type="button" disabled={controlsDisabled}
        ref={proposeButton} onClick={startSale}>Предложить отмеченное</button>}
      <button className="merchant-bargain" type="button" disabled={controlsDisabled || bargainAttempted} onClick={() => onBargain(merchant.id,player.id)}>
        {busy ? <LoaderCircle size={16}/> : <Sparkles size={16}/>}
        {bargainAttempted ? (serverView?.bargain?.success ? 'Торг удался' : 'Торг не удался') : 'Поторговаться'}
      </button>
    </div>
    <div className="merchant-conditions">
      {customer && <div className="merchant-customer">
        <strong>{customer.discount_bps < 0 ? 'Наценка' : 'Скидка'} {discounts(Math.abs(customer.discount_bps))}</strong>
        <span>Харизма {customer.charisma_modifier >= 0 ? '+' : ''}{customer.charisma_modifier} <b>{discounts(customer.charisma_discount_bps)}</b></span>
        <span>Отношение {customer.relationship} <b>{discounts(customer.relationship_discount_bps)}</b></span>
        <span>Покупок {customer.purchases} <b>{discounts(customer.loyalty_discount_bps)}</b></span>
      </div>}
      <details className="merchant-policy">
        <summary>Как формируется цена</summary>
        <div>
          <strong>{shownMerchant.name}</strong>
          {shownMerchant.description && <p>{shownMerchant.description}</p>}
          <p>{pricingExplanation}</p>
          {customer && <p>Каждый положительный пункт модификатора Харизмы даёт 1% скидки. Каждые 20 очков отношения меняют скидку на 1%. Каждые три покупки добавляют ещё 1%. Предел каждого вклада — 5%.</p>}
          {serverView?.bargain?.message && <p>{serverView.bargain.message}</p>}
        </div>
      </details>
    </div>
    {!shownMerchant.available && <div className="merchant-error" role="status"><CircleAlert size={17}/>Торговец сейчас недоступен</div>}
    {error && <div className="merchant-error" role="alert"><CircleAlert size={16}/><span>{error}</span><button type="button" onClick={() => onLoad(merchant.id,player.id)} disabled={busy || !shownMerchant.available}>Повторить</button></div>}
    {!serverView && busy ? <p className="merchant-loading" role="status">Уточняем цены для героя…</p>
      : tab === 'sale' ? saleDraft
      : tab === 'services' && serviceCount > 0 ? <section className="merchant-services" aria-label="Услуги">
        <h2>{shownMerchant.name}</h2><p>Кошелёк · {formatCopper(balanceCp)}</p>
        {serviceQuotes.length ? serviceQuotes.map(renderService) : <p>В этой сцене торговец не предлагает услуг.</p>}
      </section> : <>
        <nav className="merchant-mobile" aria-label="Сторона прилавка">
          <button type="button" aria-pressed={side === 'sell'} onClick={() => setSide('sell')}>Сумка</button>
          <button type="button" aria-pressed={side === 'buy'} onClick={() => setSide('buy')}>Прилавок</button>
          <button type="button" aria-pressed={side === 'receipt'} onClick={() => setSide('receipt')}>Итог{barter && both ? ' · ' + formatCopper(difference || change) : ''}</button>
        </nav>
        <main className={barter ? 'merchant-layout exchanging' : 'merchant-layout'}>
          {buyPanel}
          {barter ? swap : receipt}
          {sellPanel}
        </main>
      </>}
  </MerchantShell>
}
