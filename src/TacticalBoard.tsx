import { Component, lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ActorAppearance, ActorFootprint, SceneNpcProjection, BattleEvent, CombatVisualBatch, TacticalMap } from './types'
import type { BoardEffectRenderer, BoardOverlayCell } from './board-render'
import type { BoardPoint } from './combat-animation'
import type { PersistentSpellEffect } from './spell-effects'
import type { BoardMovePreview } from './move-preview'
import type { CombatAudio } from './combat-audio'
import { BoardMiniMap, useMinimapPreference } from './hud-parts'
import { Map as MapIcon } from 'lucide-react'
import './tactical-board.css'
import './board3d.css'
import './astohan-audience.css'
import './board-minimap.css'

class Board3DErrorBoundary extends Component<{ onError: (message: string) => void; children: React.ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  componentDidCatch() { this.props.onError('Не удалось загрузить 3D-режим.') }
  render() { return this.state.failed ? null : this.props.children }
}

/** Лаборатория и игровая карта одинаково восстанавливают поле после потери WebGL. */
export function Board3DStage(props: Omit<React.ComponentProps<typeof import('./TacticalBoard3D').default>, 'onUnavailable' | 'onRetry'>) {
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const TacticalBoard3D = useMemo(() => lazy(() => import('./TacticalBoard3D')), [attempt])
  const retry = useCallback(() => {
    setError('')
    setAttempt(value => value + 1)
  }, [])
  const pending = props.pendingGuardArrival
  // Если WebGL недоступен, серверный опрос в хронике всё равно можно завершить.
  useEffect(() => {
    if (error && pending) pending.onReady(pending.key)
  }, [error, pending])
  const setWalking = props.walk?.setEnabled
  useEffect(() => { if (error) setWalking?.(false) }, [error, setWalking])
  if (error) return <div className="board-view-error" role="alert">
    {error}
    <button className="board3d-recover" type="button" onClick={retry}>Повторить загрузку 3D</button>
  </div>
  return <Board3DErrorBoundary key={attempt} onError={setError}>
    <Suspense fallback={<div className="board3d-loading" role="status">Загрузка 3D-карты…</div>}>
      <TacticalBoard3D {...props} onUnavailable={setError} onRetry={retry} />
    </Suspense>
  </Board3DErrorBoundary>
}

export function TacticalBoard(props: TacticalBoardProps) {
  // Мини-карта двигает только камеру своего поля.
  const [minimapVisible, toggleMinimap] = useMinimapPreference()
  const [focusRequest, setFocusRequest] = useState<BoardFocusRequest | null>(null)
  const focusCell = useCallback((x: number, y: number) => setFocusRequest((current) => ({ x, y, nonce: (current?.nonce ?? 0) + 1 })), [])
  const focusActor = props.focusActorId ? props.animationActors?.find((actor) => actor.id === props.focusActorId) : undefined
  const focusActorRef = useRef(focusActor)
  focusActorRef.current = focusActor
  // Один раз на ключ, но не раньше, чем фишка героя появилась на поле: при
  // открытии комнаты в бою ключ уже стоит, а фишек ещё нет.
  const autoFocusedKey = useRef('')
  const focusActorReady = Boolean(focusActor)
  useEffect(() => {
    const actor = focusActorRef.current
    if (!props.autoFocusKey || !actor || autoFocusedKey.current === props.autoFocusKey) return
    autoFocusedKey.current = props.autoFocusKey
    setFocusRequest((current) => ({ x: actor.x, y: actor.y, nonce: (current?.nonce ?? 0) + 1, turnStart: true }))
  }, [props.autoFocusKey, focusActorReady])
  // Камера идёт за героем, только если он ушёл из кадра: после длинного
  // перехода фишка оказывалась за краем поля, и её искали вручную (плейтест
  // 2026-10-03). Короткий шаг в пределах видимого камеру не дёргает.
  const followKey = focusActor ? `${focusActor.id}@${focusActor.x},${focusActor.y}` : ''
  const followedKey = useRef(followKey)
  useEffect(() => {
    const previous = followedKey.current
    followedKey.current = followKey
    const actor = focusActorRef.current
    if (!actor || !previous || previous === followKey || previous.split('@')[0] !== String(actor.id)) return
    setFocusRequest((current) => ({ x: actor.x, y: actor.y, nonce: (current?.nonce ?? 0) + 1, onlyIfHidden: true }))
  }, [followKey])
  return <>
    {props.map && <div className="board-camera-controls">
      <button type="button" aria-pressed={minimapVisible} onClick={toggleMinimap} aria-label="Мини-карта" title={minimapVisible ? 'Скрыть мини-карту' : 'Показать мини-карту'}><MapIcon size={17} strokeWidth={1.7} /></button>
    </div>}
    {props.map && minimapVisible && <BoardMiniMap
      key={JSON.stringify([props.map.locationId, props.map.levelIndex, props.map.seed])}
      onRequestRest={props.onRequestRest}
      positions={props.freeCombat?.positions} map={props.map} actors={props.animationActors ?? []} focusActorId={props.focusActorId} onPick={focusCell} caption={props.minimapCaption} />}
    <Board3DStage {...props} focusRequest={focusRequest} />
  </>
}

export type BoardCellNode = {
  x: number
  y: number
  className: string
  interactive: boolean
  aimTarget?: boolean
  ariaLabel?: string
  title?: string
  /** Досюда герою не дойти. Метка рисуется только под указателем — см. ниже. */
  blocked?: boolean
  onActivate?: () => void
  onPointerEnter?: () => void
  onPointerLeave?: () => void
  hotspot?: React.ReactNode
  children?: React.ReactNode
}

/** Подсказка клетки, у которой нет собственного узла: причина недоступности. */
export type BoardCellHint = { title?: string; ariaLabel?: string; blocked?: boolean }

export type BoardAnimationActor = {
  crouched?: boolean
  altitudeFeet?: number
  recentPath?: SceneNpcProjection['recent_path']
  guardCall?: SceneNpcProjection['guard_call']
  seatId?: string
  id: string
  activity?: { kind: string; text: string }
  x: number
  y: number
  label: string
  color?: string
  kind: 'hero' | 'enemy' | 'summon' | 'neutral'
  /** Только внешний вид; не влияет на размеры и правила существа. */
  modelKey?: string
  /** Публичная форма временно перекрывает сохранённый выбор фигурки героя. */
  shapeModelKey?: string
  archetype?: string
  species?: string
  appearance?: ActorAppearance
  /** Серверная квадратная площадь; отсутствие у старых акторов означает 1×1. */
  footprint?: ActorFootprint
  defeated?: boolean
}

type BoardConditionState = Record<string, Array<{ id: string }>>

/**
 * Запрос камеры к клетке. `onlyIfHidden` — мягкий запрос «следовать за
 * героем»: камера сдвигается, только если клетка вышла из кадра.
 */
export type BoardFocusRequest = { x: number; y: number; nonce: number; onlyIfHidden?: boolean; turnStart?: boolean }

export type TacticalBoardProps = {
  impressions?: import('./illusion-visuals').IllusionVisual[]
  scouts?: import('./scout-visuals').Scout[]
  guides?: import('./combat-guides').CombatGuides
  droppedItems?: readonly import('./types').LootContainerCard[]
  freeCombat?: import('./board3d-metric').FreeCombat
  fieldSpellPreview?: import('./board3d-metric').CombatPreview | null
  fieldSpellRenderer?: BoardEffectRenderer
  fieldSpellCells?: ReadonlySet<string>
  suspended?: boolean
  aimingIcon?: React.ReactNode
  aimingControls?: React.ReactNode
  archiveAvailable?: boolean
  map: TacticalMap | null
  walk?: import('./exploration-walk').ExplorationWalk
  /** Подпись под мини-картой: где сейчас отряд. */
  minimapCaption?: string
  onRequestRest?: () => void
  royalAudience?: boolean
  campaignId?: string
  survey?: import('./board-survey').BoardSurvey
  columns: number
  rows: number
  irregular: boolean
  ariaLabel: string
  /** Ключ темы: при его смене палитра перечитывается из CSS. */
  themeKey: string
  artUrl: string | null
  artMode?: 'backdrop' | 'map'
  cells: BoardCellNode[]
  /**
   * Подсказки клеток без узла. Наведение обслуживается внутри доски: если бы
   * клетка под указателем поднималась в состояние экрана, каждое движение мыши
   * пересобирало бы весь боевой слой.
   */
  cellHints?: Map<string, BoardCellHint>
  overlayCells: BoardOverlayCell[]
  /** Один упорядоченный конвейер для всех canvas-эффектов над подсветкой команд. */
  effectRenderers?: readonly BoardEffectRenderer[]
  /** Снимок постоянных областей для 3D-слоя. */
  persistentSpellEffects?: readonly PersistentSpellEffect[]
  /** Клетки, где сейчас горит земля (следы стихий): объёмное пламя 3D-доски. */
  burningGround?: readonly { x: number; y: number; seed: number }[]
  decoration?: React.ReactNode
  battleLog?: BattleEvent[]
  visualBatch?: CombatVisualBatch | null
  /** Последний шаг арены пришёл вместе с переключением на доску записи. */
  playFinalLabStep?: boolean
  animationActors?: BoardAnimationActor[]
  takeResidentLine?: (npcId: string) => string | undefined
  askResidentScene?: (ids: string[], signal: AbortSignal) => Promise<import('./resident-conversation').ResidentScene | undefined>
  residentPaused?: boolean
  pendingGuardArrival?: { key: string; onReady: (key: string) => void }
  askResidentPair?: (first: string, second: string) => Promise<[string, string] | undefined>
  talkingNpcId?: string | null
  animationsEnabled?: boolean
  onAnimationChange?: (playing: boolean) => void
  combatAudio?: CombatAudio
  conditions?: BoardConditionState
  conditionVersion?: number
  onBackgroundActivate?: () => void
  /** Выбор видимого интерактивного предмета из 3D или DOM-слоя. */
  onPropActivate?: (propId: string) => void
  /** Запасной обработчик для 3D-выбора участника без отдельной команды. */
  onActorActivate?: (actorId: string) => void
  /** Активный этаж локации: своя камера и кроссфейд при смене. */
  levelIndex?: number
  /**
   * Рисовать ли запечённый свет источников. Настройка зрителя из раздела
   * «Настройки»: гаснет только декоративный слой, туман войны и механика
   * остаются как были.
   */
  lighting?: boolean
  nighttime?: boolean
  /** Внешняя кнопка «Вся карта»; обычная карта сохраняет камеру без этого ключа. */
  viewResetKey?: string | number
  /** Просьба мини-карты поставить клетку в центр поля; `nonce` различает повторные клики. */
  focusRequest?: BoardFocusRequest | null
  /**
   * Щелчок по пустой клетке во время анимации не только пропускает её, но и
   * доходит до клетки. Только для боя: там ход в клетку всё равно ждёт
   * подтверждения, а вне боя щелчок сразу повёл бы отряд. Плейтест 2026-10-03:
   * после хода врага первый щелчок уходил на пропуск, и перемещение просило
   * третьего. По фишке щелчок по-прежнему только пропускает — она ещё в пути.
   */
  passClickThroughAnimation?: boolean
  /** Герой зрителя: его фишка выделена на мини-карте, к нему ведёт кнопка «К герою». */
  focusActorId?: string
  /**
   * Смена ключа сама наводит камеру на героя зрителя — как кнопка «К герою».
   * Пустой ключ ничего не делает. Им пользуются начало боя и начало своего
   * хода: на карте поселения клетка мелкая, и игрок искал свою фишку.
   */
  autoFocusKey?: string
  /** В прокручиваемом стенде колесо страницы не должно случайно увеличивать карту. */
  wheelZoomRequiresAltKey?: boolean
  trajectory?: { x1: number; y1: number; x2: number; y2: number; blockedCell?: BoardPoint | null } | null
  /** Наведение на пустую клетку без отдельного DOM-узла. */
  onCellHover?: (point: BoardPoint | null) => void
  onCarryObject?: import('./board3d-telekinesis').CarryObject
  onCancelAiming?: () => void
  onInspectEnemy?: (id: string) => boolean
  onFigureHover?: (id: string | null) => void
  /** Enter подтверждает уже собранный список целей; пробел продолжает выбор. */
  onConfirmAiming?: () => void
  /** Короткое предупреждение возле прицела, без перекрывающего карту меню. */
  targetHint?: {
    point: BoardPoint
    text: string
    tone: 'warning' | 'blocked'
    anchor?: 'cell-center' | 'grid-intersection'
  }
  /** Цвет временной области прицеливания в объёмном режиме. */
  targetPreviewColor?: string
  /**
   * Предпросмотр хода: нить маршрута до клетки под курсором, контур
   * досягаемости в бою и итог у цели (`src/move-preview.ts`).
   */
  movePreview?: BoardMovePreview | null
}
