/* Детали игрового стола по макетам «Игровой стол» и «Редизайн · бой»:
   мини-карта, полоса ячеек заклинаний, выбор круга ячейки, спасброски от
   смерти, подсказка плитки, ручка ширины меню и выбор палитры.

   Каждый элемент показывает только серверное состояние, которое уже пришло в
   проекции, и вызывает только существующие команды: своей механики здесь нет.
   Чего сервер не знает (вдохновение, наборы оружия, варианты реплик), того
   здесь и не рисуется. */
import { createPortal } from 'react-dom'
import { SpellCard, type SpellCardContext } from './SpellCard'
import type { SpellbookSpell } from './SpellDetail'
import { FateDialog } from './FateDialog'
import { TipTerms } from './TipTerms'
import { isTipPinKey, tipPosition } from './hud-tip-model'
import { CompassBezel, RestButton } from './CompassBezel'
import { diameter, minimapTerrain, minimapView, zoomLevels } from './board-minimap'
import { exactAnchor } from './board3d-metric'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { CombatSpell, TacticalMap } from './types'
import { ribbonEffect } from './ribbon-upcast'
import './ribbon-upcast.css'
import './spell-card.css'
import type { BoardAnimationActor } from './TacticalBoard'
import { revealedAt } from './tactical-map-client'
import { Crosshair, Minus, Palette, Plus } from 'lucide-react'
import { applyPalette, loadPalette, PALETTES, type PaletteId } from './ui-palette'

/* ---------------- хранилище настроек зрителя ---------------- */

/** localStorage без исключений: приватный режим или запрет не ломают стол. */
export const viewerStorage = {
  get(key: string): string | null {
    try { return window.localStorage.getItem(key) } catch { return null }
  },
  set(key: string, value: string) {
    try { window.localStorage.setItem(key, value) } catch { /* настройка необязательна */ }
  },
  remove(key: string) {
    try { window.localStorage.removeItem(key) } catch { /* настройка необязательна */ }
  },
}

/** Цвет из токена палитры в виде, понятном canvas. */
function resolveCssColor(probe: HTMLElement | null, expression: string, fallback: string) {
  if (!probe) return fallback
  probe.style.color = ''
  probe.style.color = expression
  const value = getComputedStyle(probe).color
  return value || fallback
}

/** Номер палитры: меняется при смене `data-pal`, чтобы холсты перерисовались. */
export function usePaletteVersion() {
  const [version, setVersion] = useState(0)
  useEffect(() => {
    const observer = new MutationObserver(() => setVersion((value) => value + 1))
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-pal'] })
    return () => observer.disconnect()
  }, [])
  return version
}

/* ---------------- мини-карта ---------------- */

export const MINIMAP_STORAGE_KEY = 'skazanie.board.minimap'

export function useMinimapPreference() {
  const [visible, setVisible] = useState(() => viewerStorage.get(MINIMAP_STORAGE_KEY) !== 'off')
  const toggle = useCallback(() => setVisible((current) => {
    const next = !current
    if (next) viewerStorage.remove(MINIMAP_STORAGE_KEY)
    else viewerStorage.set(MINIMAP_STORAGE_KEY, 'off')
    return next
  }), [])
  return [visible, toggle] as const
}

export function BoardMiniMap({ map, actors, focusActorId, onPick, caption, positions, onRequestRest }: {
  onRequestRest?: () => void
  positions?: import('./board3d-metric').FreeCombat['positions']
  map: TacticalMap
  actors: readonly BoardAnimationActor[]
  focusActorId?: string
  onPick: (x: number, y: number) => void
  /** Где отряд — подписью под кругом. */
  caption?: string
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const probeRef = useRef<HTMLSpanElement | null>(null)
  const paletteVersion = usePaletteVersion()
  const [level, setLevel] = useState(1)
  const home = { x: map.width / 2, y: map.height / 2 }
  const [center, setCenter] = useState(home)
  const drag = useRef<{ x: number; y: number; moved: boolean } | null>(null)
  const terrain = useMemo(() => minimapTerrain(map), [map])
  const { scale, offsetX, offsetY, pick } = minimapView(map, level, center)
  const zoom = useCallback((step: number) => {
    setLevel(value => Math.min(zoomLevels.length - 1, Math.max(0, value + step)))
  }, [])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const wheel = (event: WheelEvent) => {
      event.preventDefault()
      event.stopPropagation()
      zoom(-Math.sign(event.deltaY))
    }
    canvas.addEventListener('wheel', wheel, { passive: false })
    return () => canvas.removeEventListener('wheel', wheel)
  }, [zoom])

  const actorSignature = actors.map((actor) => `${actor.id}:${actor.x},${actor.y}:${positions?.[actor.id]?.x},${positions?.[actor.id]?.z}:${actor.kind}:${actor.defeated ? 1 : 0}`).join('|')

  useLayoutEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ratio = Math.min(2, window.devicePixelRatio || 1)
    canvas.width = Math.round(diameter * ratio)
    canvas.height = Math.round(diameter * ratio)
    const context = canvas.getContext('2d')
    if (!context) return
    context.setTransform(ratio, 0, 0, ratio, 0, 0)
    const probe = probeRef.current
    const colors = {
      back: resolveCssColor(probe, 'var(--well)', '#0c0a08'),
      hero: resolveCssColor(probe, 'var(--ally)', '#7fb38a'),
      self: resolveCssColor(probe, 'var(--acc2)', '#e8bf82'),
      enemy: resolveCssColor(probe, 'var(--enemy)', '#d8695c'),
      npc: resolveCssColor(probe, 'var(--npc)', '#7fb3a6'),
    }
    context.fillStyle = colors.back
    context.fillRect(0, 0, diameter, diameter)
    context.save()
    context.translate(offsetX, offsetY)
    context.scale(scale, scale)
    terrain(context, scale)
    context.restore()

    // Своего героя рисуем последним, чтобы кольцо оставалось на виду.
    for (const actor of [...actors].sort((a, b) => Number(a.id === focusActorId) - Number(b.id === focusActorId))) {
      if (actor.defeated || !revealedAt(map, actor.x, actor.y)) continue
      const own = actor.id === focusActorId
      const enemy = actor.kind === 'enemy'
      const point = exactAnchor(positions?.[actor.id], actor)
      const half = (actor.footprint?.size ?? 1) / 2
      const cx = (point ? point.x - .5 : actor.x) + half
      const cy = (point ? point.y - .5 : actor.y) + half
      if (!revealedAt(map, Math.floor(cx), Math.floor(cy))) continue
      const x = offsetX + cx * scale
      const y = offsetY + cy * scale
      const radius = Math.max(3, Math.min(8, half * scale * .8))
      context.save()
      context.translate(x, y)
      context.beginPath()
      if (enemy) {
        context.rotate(Math.PI / 4)
        context.rect(-radius, -radius, 2 * radius, 2 * radius)
      } else {
        context.arc(0, 0, radius, 0, Math.PI * 2)
      }
      context.strokeStyle = '#211009'
      context.lineWidth = 3.5
      context.stroke()
      context.fillStyle = own ? colors.self : enemy ? colors.enemy : actor.kind === 'neutral' ? colors.npc : colors.hero
      context.fill()
      context.strokeStyle = enemy ? '#ffb389' : '#fff8cc'
      context.lineWidth = 1
      context.stroke()
      if (own) {
        context.beginPath()
        context.arc(0, 0, radius + 3, 0, Math.PI * 2)
        context.strokeStyle = '#ffe470'
        context.lineWidth = 2
        context.stroke()
      }
      context.restore()
    }
  }, [map, terrain, actorSignature, focusActorId, paletteVersion, scale, offsetX, offsetY])

  return <div className="board-minimap tactical-compass" role="group" aria-label="Мини-карта">
    <span ref={probeRef} className="board-minimap-probe" aria-hidden="true" />
    <div className="compass-face">
      <canvas ref={canvasRef} role="img"
        aria-label="Мини-карта открытой части локации и участников"
        title="Щелчок — показать место на поле. Перетаскивание — сдвинуть мини-карту"
        onPointerDown={event => {
          if (event.button !== 0 || !event.isPrimary) return
          event.currentTarget.setPointerCapture(event.pointerId)
          drag.current = { x: event.clientX, y: event.clientY, moved: false }
        }}
        onLostPointerCapture={() => { drag.current = null }}
        onPointerMove={event => {
          const last = drag.current
          if (!last || !event.currentTarget.hasPointerCapture(event.pointerId)) return
          const dx = last.x - event.clientX, dy = last.y - event.clientY
          if (!last.moved && Math.hypot(dx, dy) < 3) return
          const k = diameter / event.currentTarget.getBoundingClientRect().width / scale
          drag.current = { x: event.clientX, y: event.clientY, moved: true }
          setCenter(c => ({
            x: Math.max(0, Math.min(map.width, c.x + dx * k)),
            y: Math.max(0, Math.min(map.height, c.y + dy * k)),
          }))
        }}
        onPointerUp={event => {
          if (!drag.current || drag.current.moved || !event.currentTarget.hasPointerCapture(event.pointerId)) return
          const rect = event.currentTarget.getBoundingClientRect()
          const point = pick((event.clientX - rect.left) * diameter / rect.width, (event.clientY - rect.top) * diameter / rect.height)
          if (point) onPick(point.x, point.y)
        }}
      />
      {level !== 1 && <span className="compass-scale">×{zoomLevels[level].toLocaleString('ru-RU')}</span>}
      <CompassBezel />
      <button type="button" className="compass-plus" aria-label="Приблизить" title="Приблизить" disabled={level === zoomLevels.length - 1} onClick={() => zoom(1)}><Plus /></button>
      <button type="button" className="compass-reset" aria-label="Вернуть центр и масштаб" title="Вернуть центр и масштаб" onClick={() => { setLevel(1); setCenter(home) }}><Crosshair /></button>
      <button type="button" className="compass-minus" aria-label="Отдалить" title="Отдалить" disabled={!level} onClick={() => zoom(-1)}><Minus /></button>
    </div>
    {caption && <span className="board-minimap-caption" title={caption}>{caption}</span>}
    {onRequestRest && <RestButton onClick={onRequestRest} />}
  </div>
}

/* ---------------- привязка к полю ---------------- */

/**
 * Рамка поля на экране — для плашек, которые стоят над полем, а живут в
 * корне приложения (окно реакции). Без поля (другой раздел) — `null`, и
 * плашка встаёт по центру экрана.
 */
export function useBoardFrame() {
  const [frame, setFrame] = useState<{ left: number; width: number; bottom: number } | null>(null)
  useLayoutEffect(() => {
    const stage = document.querySelector<HTMLElement>('.map-stage')
    if (!stage) { setFrame(null); return }
    const measure = () => {
      const rect = stage.getBoundingClientRect()
      setFrame(rect.width > 0 ? { left: rect.left, width: rect.width, bottom: Math.max(0, window.innerHeight - rect.bottom) } : null)
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(stage)
    window.addEventListener('resize', measure)
    return () => { observer.disconnect(); window.removeEventListener('resize', measure) }
  }, [])
  return frame
}

/* ---------------- ячейки заклинаний ---------------- */

export const SPELL_LEVEL_ROMANS = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX']

export type SpellSlotPool = { level: number; current: number; max: number }

/** Ячейки по кругам из серверных запасов `spell_slots_N` (и ячейки договора). */
export function spellSlotPools(resources: Readonly<Record<string, { current?: number; max?: number } | undefined>>) {
  const levels: SpellSlotPool[] = []
  for (let level = 1; level <= 9; level += 1) {
    const pool = resources[`spell_slots_${level}`]
    const max = Math.max(0, Number(pool?.max ?? 0))
    if (max > 0) levels.push({ level, current: Math.max(0, Number(pool?.current ?? 0)), max })
  }
  const pactPool = resources.pact_slots
  const pact = pactPool && Number(pactPool.max ?? 0) > 0
    ? { current: Math.max(0, Number(pactPool.current ?? 0)), max: Math.max(0, Number(pactPool.max ?? 0)) }
    : null
  return { levels, pact }
}

/**
 * Полоса ячеек над плитками, как в макете заклинателя: круг, камни и остаток.
 * Щелчок по кругу оставляет в колоде заклинаний только заклинания, которые
 * этим кругом можно сотворить, — это экранная выборка, ресурс не тратится.
 */
export function SpellSlotBar({ resources, filterLevel, spendLevel = null, pactLevel, spendPact, concentration, onToggleLevel }: {
  resources: Readonly<Record<string, { current?: number; max?: number } | undefined>>
  filterLevel: number | null
  spendLevel?: number | null
  pactLevel?: number | null
  spendPact?: boolean
  concentration?: string | null
  onToggleLevel: (level: number) => void
}) {
  const { levels, pact } = spellSlotPools(resources)
  if (!levels.length && !pact) return null
  const pactRoman = pactLevel && SPELL_LEVEL_ROMANS[pactLevel - 1]
  const pactText = pact && `Ячейки договора${pactRoman ? ' ' + pactRoman + ' круга' : ''}: ${pact.current} из ${pact.max}`
  return <div className="hud-slotbar ribbon-gems" role="group" aria-label="Ячейки заклинаний">
    {levels.map((pool) => {
      const roman = SPELL_LEVEL_ROMANS[pool.level - 1]
      const pressed = filterLevel === pool.level
      const label = `Ячейки ${roman} круга: ${pool.current} из ${pool.max}`
      return <button key={pool.level} type="button" className="hud-slot" aria-pressed={pressed}
        onClick={() => onToggleLevel(pool.level)}
        title={`${label}. ${pressed ? 'Показать все заклинания' : 'Показать заклинания этого круга'}`}
        aria-label={label}>
        {roman}<SlotGems pool={pool} spend={!spendPact && spendLevel === pool.level} />
      </button>
    })}
    {pact && pactText && <span className="hud-slot pact" role="img" tabIndex={0}
      title={`${pactText}. Восстанавливаются после короткого отдыха`} aria-label={pactText}>
      {pactRoman || 'Договор'}<SlotGems pool={pact} spend={spendPact} />
    </span>}
    {concentration && <span className="hud-slot concentration" title={`Концентрация: ${concentration}. Урон требует спасброска Телосложения`}>◎ {concentration}</span>}
  </div>
}

function SlotGems({ pool, spend }: { pool: Pick<SpellSlotPool, 'max' | 'current'>; spend?: boolean }) {
  return <span className="slot-gems" aria-hidden="true">
    {Array.from({ length: pool.max }, (_, index) =>
      <i key={index} className={index >= pool.current ? 'off' : spend && index === pool.current - 1 ? 'spend' : ''} />)}
  </span>
}

/* Выбор меняет только подготовленную команду. Списание произойдёт при подтверждении. */
export function UpcastPopover({ spell, spellName, baseLevel, pools, selectedLevel, anchor, onPick, onClose }: {
  spell: CombatSpell
  spellName: string
  baseLevel: number
  pools: readonly SpellSlotPool[]
  selectedLevel: number | null
  anchor: HTMLElement | DOMRect
  onPick: (level: number) => void
  onClose: () => void
}) {
  const ref = useRef<HTMLDivElement | null>(null)
  const usable = pools.filter(pool => pool.level >= baseLevel && pool.current > 0)
  useLayoutEffect(() => {
    const panel = ref.current
    if (!panel || !usable.length) { onClose(); return }
    const position = () => {
      const rect = anchor instanceof HTMLElement ? anchor.getBoundingClientRect() : anchor
      const point = { left: rect.left + rect.width / 2, top: rect.top, bottom: rect.bottom }
      const { left, top } = tipPosition(point, panel.offsetWidth, panel.offsetHeight, window.innerWidth, window.innerHeight)
      panel.style.left = left + 'px'
      panel.style.top = top + 'px'
    }
    position()
    const observer = new ResizeObserver(position)
    observer.observe(panel)
    const buttons = [...panel.querySelectorAll('button')]
    const active = buttons.find(button => button.getAttribute('aria-pressed') === 'true') ?? buttons[0]
    active?.focus({ preventScroll: true })
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        onClose()
        if (anchor instanceof HTMLElement) anchor.focus({ preventScroll: true })
        return
      }
      const index = buttons.indexOf(document.activeElement as HTMLButtonElement)
      if (index < 0 || !['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
      event.preventDefault()
      event.stopPropagation()
      const delta = event.key === 'ArrowUp' || event.key === 'ArrowLeft' ? -1 : 1
      buttons[event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : (index + delta + buttons.length) % buttons.length].focus()
    }
    const outside = (event: Event) => { if (!panel.contains(event.target as Node)) onClose() }
    const listeners = new AbortController()
    const options = { capture: true, signal: listeners.signal }
    window.addEventListener('keydown', onKey, options)
    window.addEventListener('pointerdown', outside, options)
    window.addEventListener('focusin', outside, options)
    window.addEventListener('resize', position, options)
    window.addEventListener('scroll', position, options)
    return () => { observer.disconnect(); listeners.abort() }
  }, [anchor, onClose, usable.length])
  return <div ref={ref} className="hud-upcast ribbon-circles" role="dialog" aria-label={`Круг ячейки: ${spellName}`}>
    <h3>{spellName}</h3>
    <div className="hud-upcast-list">
      {usable.map(pool => {
        const roman = SPELL_LEVEL_ROMANS[pool.level - 1]
        const effect = ribbonEffect(spell, pool.level) || (pool.level === baseLevel ? 'Базовый эффект' : 'Без усиления')
        const count = `Ячейки ${roman} круга: ${pool.current} из ${pool.max}`
        return <button key={pool.level} type="button" title={count} aria-label={`${count}. ${effect}`}
          aria-pressed={selectedLevel === pool.level} onClick={() => onPick(pool.level)}>
          <b>{roman}</b><span>{effect}</span><SlotGems pool={pool} />
        </button>
      })}
    </div>
  </div>
}

/* ---------------- спасброски от смерти ---------------- */

/**
 * Самоцветы спасбросков, как `.ds` макета. Бросает их сервер сам в начале хода
 * героя (`DeathSavingThrowRolled`), поэтому кнопки броска здесь нет: панель
 * только показывает счёт и говорит, чего ждать.
 */
export function DeathSavesPanel({ name, successes, failures, stable, dead, rolling }: { name: string; successes: number; failures: number; stable: boolean; dead: boolean; rolling: boolean }) {
  const row = (count: number, tone: 'ok' | 'no', label: string) => <div className={`hud-ds-row ${tone}`} role="img" aria-label={`${label}: ${Math.min(3, count)} из 3`}>
    <span>{label}</span>{[0, 1, 2].map((index) => <i key={index} className={index < count ? 'on' : ''} aria-hidden="true" />)}
  </div>
  const [open, setOpen] = useState(false)
  const status = dead ? 'Смерть' : stable ? 'Состояние стабильно' : 'Без сознания'
  const note = dead ? 'Спасброски от смерти завершены.' : stable
    ? 'Герой без сознания. Лечение поможет встать.'
    : rolling ? 'В начале хода спасбросок от смерти выполняется автоматически. Три успеха дают стабильность, три провала означают смерть.'
    : 'Герой не может действовать. Попросите союзника о помощи.'
  const score = !dead && !stable && rolling && <div className="hud-ds-score">
    {row(successes, 'ok', 'Успехи')}
    {row(failures, 'no', 'Провалы')}
  </div>
  return <>
    <section className="hud-death-saves" role="status" aria-label={`Спасброски от смерти: ${name}`}>
      <button className="hud-ds-title fate-detail" aria-haspopup="dialog" onClick={() => setOpen(true)}>
        {name} · 0 ОЗ · {status}
      </button>
      {score}
      <p className="hud-ds-note">{note}</p>
    </section>
    {open && <FateDialog scene="down" title="Спасброски от смерти" onCancel={() => setOpen(false)}>
      <div role="status"><h1>{name}</h1><p>{status} · 0 ОЗ</p>{score}<p>{note}</p></div>
      <footer><button className="game-action is-primary" onClick={() => setOpen(false)}>К бою</button></footer>
    </FateDialog>}
  </>
}

/* ---------------- подсказка плитки действия ---------------- */

type TileTip = {
  tile: HTMLElement; title: string; cost: string; costKind: string; body: string; meta: string
  pinned: boolean; close: () => void
}

const pinnedTip = '.hud-tip-guide-panel[role="dialog"]'
const tipSource = '.action-tile, [data-hud-tip]'

/** Текст берём только с видимой игроку плитки. Пока подсказка открыта,
 * временно убираем title, чтобы браузер не показывал вторую. */
export function useTileTooltip(containerRef: React.RefObject<HTMLElement | null>, scope = '') {
  const [tip, setTip] = useState<TileTip | null>(null)
  useLayoutEffect(() => {
    const container = containerRef.current
    if (!container) return
    let current: TileTip | null = null
    let savedTitle = ''
    const observer = new MutationObserver((records) => {
      const tile = current?.tile
      if (!tile) return
      if (!tile.getClientRects().length || !container.contains(tile) || records.some(({ target }) => tile.contains(target))) release()
    })
    const release = () => {
      if (!current) return
      observer.disconnect()
      if (savedTitle && !current.tile.hasAttribute('title')) current.tile.setAttribute('title', savedTitle)
      savedTitle = ''
      current = null
      setTip(null)
    }
    const show = (event: Event) => {
      if (event instanceof PointerEvent && event.pointerType === 'touch') return
      const tile = event.target instanceof Element && event.target.closest<HTMLElement>(tipSource)
      if (!tile || !container.contains(tile) || current?.tile === tile || document.querySelector(pinnedTip)) return
      release()
      const title = tile.getAttribute('title') ?? ''
      if (!title && !tile.dataset.hudTip) return
      window.dispatchEvent(new Event('hud-tip-open'))
      savedTitle = title
      tile.removeAttribute('title')
      const name = tile.querySelector('strong')?.textContent?.trim() ?? ''
      const costElement = tile.querySelector('.action-cost')
      const cost = costElement?.textContent?.trim() ?? ''
      const costKind = [...(costElement?.classList ?? [])].find((name) => name !== 'action-cost') ?? ''
      const meta = tile.querySelector('small')?.textContent?.trim() ?? ''
      const body = name && title.startsWith(name) ? title.slice(name.length).replace(/^\s*[—:-]\s*/, '') : title
      const close = () => {
        tile.focus({ preventScroll: true })
        release()
      }
      current = { tile, title: tile.dataset.hudTip || name || title, cost, costKind, body: tile.dataset.hudBody ?? body, meta, pinned: false, close }
      setTip(current)
      observer.observe(container, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden'] })
      observer.observe(tile, { attributes: true, attributeFilter: ['title', 'data-hud-tip', 'data-hud-body'], subtree: true, characterData: true, childList: true })
    }
    const out = (event: PointerEvent | FocusEvent) => {
      if (!current || current.pinned || !(event.target instanceof Node) || !current.tile.contains(event.target)) return
      if (event.relatedTarget instanceof Node && current.tile.contains(event.relatedTarget)) return
      release()
    }
    const pin = (event: Event) => {
      if (!current) return
      event.preventDefault()
      event.stopImmediatePropagation()
      current = { ...current, pinned: true }
      setTip(current)
    }
    const context = (event: MouseEvent) => {
      show(event)
      if (event.target instanceof Node && current?.tile.contains(event.target)) pin(event)
    }
    const key = (event: KeyboardEvent) => {
      if (!current) return
      const editing = event.target instanceof Element && Boolean(event.target.closest('input, textarea, select, [contenteditable], [role="textbox"], [role="combobox"], .chat'))
      if (!current.pinned && isTipPinKey(event, editing)) return pin(event)
      if (event.key !== 'Escape' || editing || event.defaultPrevented || event.isComposing) return
      if (current.pinned) {
        event.preventDefault()
        event.stopImmediatePropagation()
        current.close()
      } else release()
    }
    const outside = (event: Event) => {
      if (event instanceof MouseEvent && event.button === 2) return
      if (event.target instanceof Element && event.target.closest(pinnedTip)) return
      if (event.type !== 'focusin' || current?.pinned) release()
    }
    const listeners = new AbortController()
    const { signal } = listeners
    container.addEventListener('pointerover', show, { signal })
    container.addEventListener('pointerout', out, { signal })
    container.addEventListener('focusin', show, { signal })
    container.addEventListener('focusout', out, { signal })
    container.addEventListener('contextmenu', context, { signal })
    window.addEventListener('hud-tip-open', release, { signal })
    window.addEventListener('keydown', key, { capture: true, signal })
    window.addEventListener('pointerdown', outside, { capture: true, signal })
    window.addEventListener('focusin', outside, { capture: true, signal })
    window.addEventListener('click', outside, { capture: true, signal })
    window.addEventListener('blur', release, { signal })
    return () => {
      listeners.abort()
      release()
    }
  }, [containerRef, scope])
  return tip
}

export function TileTooltip({ tip, spells, projected, hero, ruleset }: SpellCardContext & {
  tip: TileTip | null
  spells?: readonly SpellbookSpell[]
  projected?: readonly SpellbookSpell[]
}) {
  const id = tip?.tile.dataset.spellId
  const spell = id && (projected?.find(entry => entry.id === id) ?? spells?.find(entry => entry.id === id))
  const ref = useRef<HTMLDivElement | null>(null)
  useLayoutEffect(() => {
    const panel = ref.current
    if (!panel || !tip) return
    const position = () => {
      const rect = tip.tile.getBoundingClientRect()
      const anchor = { left: rect.left + rect.width / 2, top: rect.top, bottom: rect.bottom }
      const { left, top } = tipPosition(anchor, panel.offsetWidth, panel.offsetHeight, window.innerWidth, window.innerHeight)
      const beside = spell && tip.tile.closest('.spellbook-catalog-list')
      const right = rect.right + panel.offsetWidth + 18 <= window.innerWidth
      const fitsLeft = rect.left - panel.offsetWidth >= 18
      panel.style.left = (beside && right ? rect.right + 10 : beside && fitsLeft ? rect.left - panel.offsetWidth - 10 : left) + 'px'
      panel.style.top = (beside && (right || fitsLeft)
        ? Math.max(8, Math.min(window.innerHeight - panel.offsetHeight - 8, rect.top - 20)) : top) + 'px'
    }
    position()
    if (tip.pinned) panel.querySelector('button')?.focus({ preventScroll: true })
    const observer = new ResizeObserver(position)
    observer.observe(panel)
    window.addEventListener('resize', position)
    window.addEventListener('scroll', position, true)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', position)
      window.removeEventListener('scroll', position, true)
    }
  }, [tip, spell])
  if (!tip) return null
  if (spell) {
    const { spellLevel, spellNotice, spellStock } = tip.tile.dataset
    return createPortal(<div ref={ref} className="hud-tip hud-tip-guide-panel spell-reading-tip"
      role={tip.pinned ? 'dialog' : 'tooltip'} aria-label={spell.name}>
      <div className="spell-reading-pin">
        {tip.pinned ? <><button className="hud-tip-guide-close" type="button" onClick={tip.close} aria-label="Закрыть подсказку">×</button>Закреплено · Esc</> : 'T или ПКМ · закрепить'}
      </div>
      <SpellCard spell={spell} hero={hero} ruleset={ruleset} slotLevel={Number(spellLevel) || undefined}
        notice={spellNotice} stock={spellStock} expanded={tip.pinned} />
      {tip.pinned && <TipTerms text={[tip.title, tip.meta, tip.body, tip.cost].join(' ')} costKind={tip.costKind} />}
    </div>, document.body)
  }
  return <div ref={ref} className="hud-tip hud-tip-guide-panel" role={tip.pinned ? 'dialog' : 'tooltip'} aria-label={tip.title}>
    {tip.pinned && <button className="hud-tip-guide-close" type="button" onClick={tip.close} aria-label="Закрыть подсказку">×</button>}
    <div className="hud-tip-head"><h3>{tip.title}</h3>{tip.cost && <span className={`hud-tip-cost ${tip.costKind}`}><i aria-hidden="true" />{tip.cost}</span>}</div>
    {tip.meta && <p className="hud-tip-meta">{tip.meta}</p>}
    {tip.body && <p>{tip.body}</p>}
    {tip.pinned
      ? <TipTerms text={[tip.title, tip.meta, tip.body, tip.cost].join(' ')} costKind={tip.costKind} />
      : <p className="hud-tip-guide-key">T или ПКМ · закрепить</p>}
  </div>
}

/* ---------------- сетка плиток ---------------- */

/**
 * Сколько колонок плиток помещается в лоток: плитки идут строками, как в
 * макете (2 ряда), а свободные места до края показываются пустыми гнёздами.
 * Если плиток больше, чем помещается, лоток прокручивается вбок, как раньше.
 */
export function useFitColumns(ref: React.RefObject<HTMLElement | null>, fallback = 7) {
  const [columns, setColumns] = useState(fallback)
  useLayoutEffect(() => {
    const element = ref.current
    if (!element) return
    const measure = () => {
      const style = getComputedStyle(element)
      const sample = element.querySelector<HTMLElement>('.action-tile, .action-tile-empty')
      const slot = sample?.getBoundingClientRect().width || 64
      const gap = parseFloat(style.columnGap) || 4
      const width = element.clientWidth
      if (width > 0) setColumns(Math.max(1, Math.floor((width + gap) / (slot + gap))))
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [ref])
  return columns
}

/* ---------------- ручка ширины меню ---------------- */

export const RAIL_WIDTH_KEY = 'skazanie.ui.rail-width'
const RAIL_LIMITS = [64, 260] as const
const RAIL_WIDE_FROM = 150

function applyRailWidth(width: number | null) {
  const root = document.documentElement
  if (width == null) {
    root.style.removeProperty('--ui-rail-width')
    delete root.dataset.rail
    return
  }
  root.style.setProperty('--ui-rail-width', `${width}px`)
  if (width >= RAIL_WIDE_FROM) root.dataset.rail = 'wide'
  else delete root.dataset.rail
}

/** Сброс ширины меню и хроники — кнопка в настройках и двойной щелчок по ручкам. */
export function resetColumnWidths(serverWidthKey: string) {
  viewerStorage.remove(RAIL_WIDTH_KEY)
  viewerStorage.remove(serverWidthKey)
  applyRailWidth(null)
  document.documentElement.style.removeProperty('--ui-server-column')
  window.dispatchEvent(new CustomEvent('skazanie:columns-reset'))
}

/**
 * Ручка у правого края меню разделов (`.grip` макета). Ширина 64–260 px;
 * от 150 px подписи пунктов встают в строку рядом со значком. Значение
 * переживает перезагрузку, двойной щелчок или Enter возвращают обычную.
 */
export function RailGrip() {
  const [width, setWidth] = useState<number | null>(() => {
    const saved = Number(viewerStorage.get(RAIL_WIDTH_KEY))
    return Number.isFinite(saved) && saved >= RAIL_LIMITS[0] ? Math.min(RAIL_LIMITS[1], saved) : null
  })
  const [dragging, setDragging] = useState(false)
  useEffect(() => { applyRailWidth(width) }, [width])
  useEffect(() => {
    const reset = () => setWidth(null)
    window.addEventListener('skazanie:columns-reset', reset)
    return () => window.removeEventListener('skazanie:columns-reset', reset)
  }, [])
  const clamp = (value: number) => Math.round(Math.min(RAIL_LIMITS[1], Math.max(RAIL_LIMITS[0], value)))
  const commit = (value: number | null) => {
    setWidth(value)
    if (value == null) viewerStorage.remove(RAIL_WIDTH_KEY)
    else viewerStorage.set(RAIL_WIDTH_KEY, String(value))
  }
  const current = () => (document.querySelector('.app-rail') as HTMLElement | null)?.getBoundingClientRect().width ?? 84
  const start = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return
    event.preventDefault()
    const handle = event.currentTarget
    handle.setPointerCapture(event.pointerId)
    setDragging(true)
    document.body.classList.add('is-resizing-columns')
    const left = (document.querySelector('.app-rail') as HTMLElement | null)?.getBoundingClientRect().left ?? 0
    let last: number | null = null
    const move = (moveEvent: PointerEvent) => { last = clamp(moveEvent.clientX - left); setWidth(last) }
    const stop = () => {
      handle.removeEventListener('pointermove', move)
      handle.removeEventListener('pointerup', stop)
      handle.removeEventListener('pointercancel', stop)
      setDragging(false)
      document.body.classList.remove('is-resizing-columns')
      if (last != null) commit(last)
    }
    handle.addEventListener('pointermove', move)
    handle.addEventListener('pointerup', stop)
    handle.addEventListener('pointercancel', stop)
  }
  const key = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const step = event.shiftKey ? 48 : 16
    let next: number | null = null
    if (event.key === 'ArrowLeft') next = clamp(current() - step)
    else if (event.key === 'ArrowRight') next = clamp(current() + step)
    else if (event.key === 'Home') next = RAIL_LIMITS[0]
    else if (event.key === 'End') next = RAIL_LIMITS[1]
    else if (event.key === 'Enter') { event.preventDefault(); commit(null); return }
    if (next != null) { event.preventDefault(); commit(next) }
  }
  return <div
    className={`column-grip rail-grip${dragging ? ' on' : ''}`}
    role="separator"
    aria-orientation="vertical"
    aria-label="Ширина меню разделов"
    aria-valuemin={RAIL_LIMITS[0]}
    aria-valuemax={RAIL_LIMITS[1]}
    aria-valuenow={width ?? 84}
    tabIndex={0}
    title="Потяните, чтобы изменить ширину. Двойной щелчок — вернуть обычную"
    onPointerDown={start}
    onDoubleClick={() => commit(null)}
    onKeyDown={key}
  ><i aria-hidden="true" /></div>
}

/* ---------------- палитры в настройках ---------------- */

/** Карточка настроек «Палитра и колонки»: свой выбор, своё хранилище. */
export function PaletteSettingsCard({ serverWidthKey }: { serverWidthKey: string }) {
  const [palette, setPalette] = useState<PaletteId>(() => loadPalette())
  const [resetDone, setResetDone] = useState(false)
  return <div className="settings-card settings-palette-card">
    <div className="settings-card-title"><Palette size={20} /><span><b>Палитра и колонки</b><small>Только в этом браузере</small></span></div>
    <PalettePicker
      value={palette}
      onChange={(id) => setPalette(applyPalette(id))}
      onResetColumns={() => { resetColumnWidths(serverWidthKey); setResetDone(true); window.setTimeout(() => setResetDone(false), 1800) }}
    />
    {resetDone && <p className="palette-reset-note" role="status">Ширина хроники сброшена.</p>}
  </div>
}

export function PalettePicker({ value, onChange, onResetColumns }: { value: PaletteId; onChange: (id: PaletteId) => void; onResetColumns: () => void }) {
  return <div className="palette-picker">
    <div className="palette-grid" role="radiogroup" aria-label="Палитра интерфейса">
      {PALETTES.map((palette) => {
        const [bg, raise, acc, text, hp] = palette.preview
        return <button
          key={palette.id}
          type="button"
          role="radio"
          aria-checked={palette.id === value}
          className="palette-card"
          onClick={() => onChange(palette.id)}
        >
          <span className="palette-preview" style={{ background: bg }} aria-hidden="true">
            <span className="palette-preview-title" style={{ background: raise, color: text }}>Причал в тумане</span>
            <span className="palette-preview-row">
              <span style={{ width: '38%', height: 6, background: hp }} />
              <span style={{ width: 15, height: 15, background: raise, boxShadow: `inset 0 0 0 1.5px ${acc}` }} />
              <span style={{ width: 15, height: 15, background: raise }} />
              <span style={{ marginLeft: 'auto', width: 30, height: 13, background: acc }} />
            </span>
            <span className="palette-preview-line" style={{ background: text }} />
          </span>
          <b>{palette.name}</b>
          <small>{palette.description}</small>
        </button>
      })}
    </div>
    <div className="palette-actions">
      <small>Палитра меняет цвета интерфейса в этом браузере. Чтобы изменить ширину хроники, потяните за её левый край.</small>
      <button type="button" className="game-action is-compact" onClick={onResetColumns}>Сбросить ширину хроники</button>
    </div>
  </div>
}
