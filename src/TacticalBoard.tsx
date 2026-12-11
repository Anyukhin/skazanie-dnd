import { Component, lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ActorAppearance, ActorFootprint, BattleEvent, CombatVisualBatch, TacticalMap } from './types'
import {
  DEFAULT_BOARD_PALETTE, PROP_ATLAS_MANIFEST, TILE_CELLS, boardPaletteFrom, createTileCache, drawBoardEffects, drawBoardOverlay, drawMapDecorations,
  syncTileCache, terrainKeysFor, visibleTiles,
  type BoardEffectRenderer, type BoardOverlayCell, type BoardPalette, type BoardScene, type BoardTexture,
  type BoardViewport, type PropAtlas, type TerrainTiles, type TileSurface,
  withStyleAssets,
} from './board-render'
import { loadGraphicsStylePack } from './board3d-style-pack'
import {
  COMBAT_ANIMATION_QUEUE_LIMIT,
  combatAnimationCuesFromBattleLog,
  combatAnimationCuesFromEvents,
  attackOutcome, attackVisualStyleForActor, strikeImpactProgress, strikeLaunchProgress, strikeMotionProgress, strikeUsesProjectile,
  type BoardPoint,
  type CombatAnimationCue,
} from './combat-animation'
import {
  createSpellEffectBudgetController,
  createSpellEffectRenderer,
  isSpellAnimationCue,
  persistentSpellLayers,
  systemPrefersReducedMotion,
} from './spell-effects'
import type { PersistentSpellEffect } from './spell-effects'
import { spellActorsForAnimationFrame } from './astohan-spell-frame'
import { spellEffectFrame } from './astohan-combat-motion'
import {
  BOARD_LID_SWING_MS,
  DOOR_SWING_MS,
  ambientFrameWanted,
  drawAmbientEffects,
  hasAmbientMotion,
  type BoardDoorSwing,
  type BoardLidSwing,
} from './board-ambient'
import { doorSwingChanges, lidSwingChanges, propHasLid, stateSnapshot } from './scene-swings'
import { LEGACY_CATALOG_REVISION, loadPropModelCatalog, type PropModelCatalog } from './prop-model-catalog'
import { DETAIL_ASSET_ROOT, DETAIL_PROP_ATLAS_MANIFEST } from './detail-props'
import { actorPresentationCenter, boardCameraKey } from './tactical-ui'
import { cameraFollowAllowed, catchUpDurationMs, followShift, moveRoutePoints, moveStepFrame } from './move-steps'
import { moveDifficultPath, moveReachFill, moveReachOutline, moveRoutePath, type BoardMovePreview } from './move-preview'
import { cellAt, revealedAt } from './tactical-map-client'
import { combatAudioSpatialFromScreen, type CombatAudio } from './combat-audio'
import { stepAudioKeyForCell } from './action-audio'
import { cueActorId, paceCombatCuesPerActor, unseenBattleLogSuffix } from './combat-readability'
import { BoardMiniMap, useMinimapPreference } from './hud-parts'
import { Crosshair, Map as MapIcon } from 'lucide-react'
import './tactical-board.css'
import './board3d.css'

const TacticalBoard3D = lazy(() => import('./TacticalBoard3D'))
const BOARD_VIEW_KEY = 'skazanie-board-view'

class Board3DErrorBoundary extends Component<{ onError: (message: string) => void; children: React.ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  componentDidCatch() { this.props.onError('Не удалось загрузить 3D-режим.') }
  render() { return this.state.failed ? null : this.props.children }
}

/** Режим принадлежит зрителю, а не кампании: оба вида отправляют те же команды. */
export function TacticalBoard(props: TacticalBoardProps) {
  const [view, setView] = useState<'2d' | '3d'>(() => {
    try { return localStorage.getItem(BOARD_VIEW_KEY) === '3d' ? '3d' : '2d' } catch { return '2d' }
  })
  const [error, setError] = useState('')
  const changeView = (next: '2d' | '3d') => {
    setView(next)
    setError('')
    try { localStorage.setItem(BOARD_VIEW_KEY, next) } catch { /* Приватный режим не мешает игре. */ }
  }
  const fallback = useCallback((message: string) => {
    setError(message)
    setView('2d')
    try { localStorage.setItem(BOARD_VIEW_KEY, '2d') } catch { /* Настройка необязательна. */ }
  }, [])
  // Мини-карта и кнопка «К герою» принадлежат зрителю, как и вид: команды
  // они не отправляют, только двигают камеру своего поля.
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
    focusCell(actor.x, actor.y)
  }, [props.autoFocusKey, focusActorReady, focusCell])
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
    <div className="board-view-controls" role="group" aria-label="Вид карты">
      <button type="button" aria-pressed={view === '2d'} onClick={() => changeView('2d')}>2D</button>
      <button type="button" aria-pressed={view === '3d'} onClick={() => changeView('3d')}>3D</button>
    </div>
    {props.map && <div className="board-camera-controls" role="group" aria-label="Камера поля">
      <button type="button" aria-pressed={minimapVisible} onClick={toggleMinimap} aria-label="Мини-карта" title={minimapVisible ? 'Скрыть мини-карту' : 'Показать мини-карту'}><MapIcon size={17} strokeWidth={1.7} /></button>
      {focusActor && <button type="button" onClick={() => focusCell(focusActor.x, focusActor.y)} aria-label="Камера к герою" title={`К герою: ${focusActor.label}`}><Crosshair size={17} strokeWidth={1.7} /></button>}
    </div>}
    {props.map && minimapVisible && <BoardMiniMap map={props.map} actors={props.animationActors ?? []} focusActorId={props.focusActorId} onPick={focusCell} caption={props.minimapCaption} />}
    {error && <p className="board-view-error" role="status">{error} Включён вид 2D.</p>}
    {view === '3d'
      ? <Board3DErrorBoundary onError={fallback}><Suspense fallback={<div className="board3d-loading" role="status">Загрузка 3D-карты…</div>}><TacticalBoard3D {...props} focusRequest={focusRequest} onUnavailable={fallback} /></Suspense></Board3DErrorBoundary>
      : <TacticalBoard2D {...props} focusRequest={focusRequest} />}
  </>
}

/**
 * Тактическая доска. Местность (слои 1–7 плана) живёт на canvas и кэшируется
 * тайлами 16×16 клеток; рисуются только тайлы, попадающие в окно.
 *
 * Фишки и интерактив остаются в DOM поверх холста — это сознательное отступление
 * от §7 плана: на фишках висит вся доступность (`aria-label`, `title`, фокус,
 * клавиатура, вложенные кнопки цели), а самих фишек единицы. При этом DOM-узел
 * получает только активная клетка: занятая фишкой, досягаемая, входящая в
 * маршрут или в область команды. Пустая клетка узла не получает.
 */

/** Предел стороны холста: дальше браузеры отказываются выделять буфер. */
const MAX_CANVAS_SIDE = 8192
/** Reduced motion сохраняет статический акцент, но не растягивает пакет дольше 1,8 с. */
const REDUCED_MOTION_SPELL_CUE_MS = 120

/**
 * Кроссфейд при смене этажа (`docs/multilevel-map-plan.md`, 6.4). Держится
 * ровно столько, сколько идёт CSS-анимация: класс снимается по таймеру, и
 * постоянного rAF-цикла у доски не появляется.
 */
const LEVEL_CROSSFADE_MS = 400

/** Манифест фактур пола, поверхностей и стен. Собирается `pnpm terrain:tiles`. */
const TERRAIN_MANIFEST = '/assets/maps/terrain/terrain-tiles.json'

type TerrainManifest = {
  cellsPerTile: number
  floors: Record<string, string>
  surfaces: Record<string, string>
  walls: Record<string, string>
}

const loadedTextures = new Map<string, BoardTexture>()
const loadedArt = new Map<string, BoardTexture>()
let propAtlas: PropAtlas | null = null
let propAtlasAsked = false
let detailAtlas: PropAtlas | null = null
let detailAtlasAsked = false
type ModelPropAtlas = { catalog: PropModelCatalog; texture: BoardTexture; key: string; url: string; previewTextures: ReadonlyMap<string, BoardTexture> }
const MODEL_ATLAS_CACHE_LIMIT = 12
const modelPropAtlases = new Map<string, ModelPropAtlas>()
const pendingModelPropAtlases = new Map<string, Promise<ModelPropAtlas | null>>()
const modelPropAtlasListeners = new Map<string, Set<() => void>>()
const pendingModelTextures = new Map<string, Promise<BoardTexture | null>>()
let terrainManifest: TerrainManifest | null = null
let terrainAsked = false

function loadImage(url: string, into: Map<string, BoardTexture>, onReady: () => void) {
  if (into.has(url) || typeof Image !== 'function') return
  const image = new Image()
  image.decoding = 'async'
  image.onload = () => {
    if (!image.naturalWidth || !image.naturalHeight) return
    into.set(url, { image, width: image.naturalWidth, height: image.naturalHeight })
    onReady()
  }
  image.src = url
}

/**
 * Фактуры местности: манифест запрашивается один раз, а картинки — только те,
 * что нужны текущей карте. Весь набор весит около четырёх мегабайт, и тянуть
 * лёд с мрамором ради деревянной таверны незачем.
 *
 * Возвращается то, что **уже** загружено; недостающее ставится в очередь и
 * приезжает следующим кадром. Поэтому доска рисуется сразу, а не ждёт сети.
 */
function terrainTilesFor(keys: { floors: string[]; surfaces: string[]; walls: string[] }, onReady: () => void): TerrainTiles | null {
  const manifest = terrainManifest
  if (!manifest) return null
  const slots = [
    ['floors', keys.floors, manifest.floors],
    ['surfaces', keys.surfaces, manifest.surfaces],
    ['walls', keys.walls, manifest.walls],
  ] as const
  const ready = { floors: new Map<string, BoardTexture>(), surfaces: new Map<string, BoardTexture>(), walls: new Map<string, BoardTexture>() }
  let loaded = 0
  for (const [slot, wanted, paths] of slots) {
    for (const key of wanted) {
      const path = paths[key]
      if (!path) continue
      const url = `/assets/${path}`
      const texture = loadedTextures.get(url)
      if (!texture) {
        loadImage(url, loadedTextures, onReady)
        continue
      }
      ready[slot].set(key, texture)
      loaded += 1
    }
  }
  if (!loaded) return null
  return { cellsPerTile: manifest.cellsPerTile, ...ready, key: `tiles:${loaded}` }
}

function loadTerrainManifest(onReady: () => void) {
  if (terrainAsked || typeof fetch !== 'function') return
  terrainAsked = true
  void fetch(TERRAIN_MANIFEST)
    .then((response) => (response.ok ? response.json() : null))
    .then((manifest) => {
      if (!manifest?.cellsPerTile || !manifest?.floors) return
      terrainManifest = manifest
      onReady()
    })
    .catch(() => {})
}

/**
 * Атлас набора детализации — штампы новых предметов (кузня, темница, кухня).
 * Он лежит рядом со своим манифестом и называет картинку по имени файла.
 * Грузится так же один раз и так же молча: без него рисуется вектор двойника.
 */
function loadDetailAtlas(onReady: () => void) {
  if (detailAtlasAsked || typeof fetch !== 'function') return
  detailAtlasAsked = true
  void fetch(DETAIL_PROP_ATLAS_MANIFEST, { cache: 'no-cache' })
    .then((response) => (response.ok ? response.json() : null))
    .then((manifest) => {
      const frames = manifest?.frames
      const image = typeof manifest?.image === 'string' ? manifest.image : ''
      if (!/^[a-z0-9_-]+\.png$/u.test(image) || !frames || !Object.keys(frames).length) return
      const url = `${DETAIL_ASSET_ROOT}${image}`
      loadImage(url, loadedTextures, () => {
        const texture = loadedTextures.get(url)
        if (!texture) return
        detailAtlas = { texture, frames, key: `${url}:${texture.width}x${texture.height}` }
        onReady()
      })
    })
    .catch(() => {})
}

/**
 * Атлас грузится один раз на всё приложение: он общий для всех карт и весит
 * пару мегабайт. Ошибка запроса не обрабатывается особо — доска остаётся
 * векторной, и это штатный путь, а не поломка.
 */
function loadPropAtlas(onReady: () => void) {
  if (propAtlasAsked || typeof fetch !== 'function') return
  propAtlasAsked = true
  void fetch(PROP_ATLAS_MANIFEST, { cache: 'no-cache' })
    .then((response) => (response.ok ? response.json() : null))
    .then((manifest) => {
      const frames = manifest?.frames
      if (!manifest?.image || !frames || !Object.keys(frames).length) return
      const url = `/assets/${manifest.image}${manifest.imageHash ? `?v=${encodeURIComponent(manifest.imageHash)}` : ''}`
      loadImage(url, loadedTextures, () => {
        const texture = loadedTextures.get(url)
        if (!texture) return
        propAtlas = { texture, frames, key: `${url}:${texture.width}x${texture.height}` }
        onReady()
      })
    })
    .catch(() => {})
}

/** Картинка атласа моделей разделяется между ревизиями, даже если путь совпал. */
/**
 * Атлас стиля весит несколько мегабайт: на медленном канале 15 секунд не
 * хватает, и обрыв по таймауту каждый раз начинал загрузку заново.
 */
const STYLE_ATLAS_TIMEOUT_MS = 120_000

function loadModelTexture(url: string, timeoutMs = 15_000): Promise<BoardTexture | null> {
  const loaded = loadedTextures.get(url)
  if (loaded) return Promise.resolve(loaded)
  const pending = pendingModelTextures.get(url)
  if (pending) return pending
  if (typeof Image !== 'function') return Promise.resolve(null)

  const request = new Promise<BoardTexture | null>((resolve) => {
    const image = new Image()
    image.decoding = 'async'
    const finish = (texture: BoardTexture | null) => {
      clearTimeout(timeout)
      image.onload = null; image.onerror = null
      resolve(texture)
    }
    const timeout = setTimeout(() => { finish(null); image.src = '' }, timeoutMs)
    image.onload = () => {
      if (!image.naturalWidth || !image.naturalHeight) { finish(null); return }
      const texture = { image, width: image.naturalWidth, height: image.naturalHeight }
      loadedTextures.set(url, texture)
      finish(texture)
    }
    image.onerror = () => finish(null)
    image.src = url
  }).catch(() => null)
  const tracked = request.then((texture) => {
    if (pendingModelTextures.get(url) === tracked) pendingModelTextures.delete(url)
    return texture
  })
  pendingModelTextures.set(url, tracked)
  return tracked
}

function notifyModelPropAtlasListeners(revision: string) {
  const listeners = modelPropAtlasListeners.get(revision)
  if (!listeners) return
  modelPropAtlasListeners.delete(revision)
  for (const listener of listeners) listener()
}

/**
 * Preview-атлас привязан к ревизии карты. Неудачная попытка убирается из
 * pending-кэша, поэтому следующая карта или монтирование может повторить её.
 */
function loadPropModelAtlas(revision: string, onReady: () => void): () => void {
  const cached = modelPropAtlases.get(revision)
  if (cached) {
    modelPropAtlases.delete(revision); modelPropAtlases.set(revision, cached)
    onReady(); return () => {}
  }
  let listeners = modelPropAtlasListeners.get(revision)
  if (!listeners) {
    listeners = new Set()
    modelPropAtlasListeners.set(revision, listeners)
  }
  listeners.add(onReady)
  if (pendingModelPropAtlases.has(revision)) return () => listeners?.delete(onReady)

  const pending = Promise.resolve()
    .then(() => loadPropModelCatalog(revision))
    .then((catalog) => {
      if (!catalog?.atlas) return null
      const url = `${catalog.atlas.image}?v=${encodeURIComponent(catalog.atlas.key)}`
      return loadModelTexture(url).then((texture) => texture
        ? { catalog, texture, url, key: `${url}:${texture.width}x${texture.height}`, previewTextures: new Map<string, BoardTexture>() }
        : null)
    })
    .catch(() => null)
  pendingModelPropAtlases.set(revision, pending)
  void pending.then((atlas) => {
    if (pendingModelPropAtlases.get(revision) === pending) pendingModelPropAtlases.delete(revision)
    if (atlas) {
      modelPropAtlases.set(revision, atlas)
      while (modelPropAtlases.size > MODEL_ATLAS_CACHE_LIMIT) {
        const oldest = modelPropAtlases.keys().next().value!
        const removed = modelPropAtlases.get(oldest)!
        modelPropAtlases.delete(oldest)
        if (![...modelPropAtlases.values()].some((value) => value.url === removed.url)) loadedTextures.delete(removed.url)
      }
    }
    notifyModelPropAtlasListeners(revision)
  })
  return () => modelPropAtlasListeners.get(revision)?.delete(onReady)
}

/**
 * Поверхность тайла: `OffscreenCanvas`, если он есть, иначе обычный `<canvas>`
 * вне документа. Наличие проверяется, а не предполагается.
 */
function createTileSurface(size: number): TileSurface {
  const offscreen = (globalThis as { OffscreenCanvas?: new (width: number, height: number) => OffscreenCanvas }).OffscreenCanvas
  if (typeof offscreen === 'function') {
    const canvas = new offscreen(size, size)
    const context = canvas.getContext('2d')
    if (context) return { canvas, context }
  }
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const context = canvas.getContext('2d')
  if (!context) throw new Error('Браузер не выдал 2D-контекст для доски')
  return { canvas, context }
}

export type BoardCellNode = {
  x: number
  y: number
  className: string
  interactive: boolean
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
  id: string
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
export type BoardFocusRequest = { x: number; y: number; nonce: number; onlyIfHidden?: boolean }

/** Клетка в кадре с запасом в пятую часть поля от каждого края. */
function cellInsideView(view: DOMRect, x: number, y: number) {
  const marginX = view.width * .2
  const marginY = view.height * .2
  return x >= view.left + marginX && x <= view.right - marginX && y >= view.top + marginY && y <= view.bottom - marginY
}

/**
 * Камера доски, пережившая размонтирование.
 *
 * Масштаб и панорама жили в состоянии компонента, а компонент умирает при уходе
 * в любой другой раздел: игрок наводил вид на нужный угол карты, заглядывал в
 * журнал — и возвращался к сброшенным 100% в исходной точке. Ключ — локация:
 * при переходе в новое место камера обязана сброситься, а при возврате из
 * раздела в ту же сцену — нет.
 *
 * Память намеренно только на время сессии: переживать перезагрузку страницы
 * камере незачем, а `sessionStorage` пришлось бы ещё и разбирать при чтении.
 *
 * Ключ составной: локация плюс этаж (`boardCameraKey`). Партия ходит по
 * лестнице внутри одной локации, и без номера этажа подвал наследовал бы
 * камеру зала — вид уезжал бы в пустоту за краем меньшей карты.
 */
const cameraByLocation = new Map<string, { zoom: number; pan: { x: number; y: number } }>()
/** Места, чью камеру уже навели на открытую часть карты: второй раз не трогаем. */
const framedCameras = new Set<string>()

export type TacticalBoardProps = {
  map: TacticalMap | null
  /** Подпись под мини-картой: где сейчас отряд. */
  minimapCaption?: string
  campaignId?: string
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
  /** Снимок постоянных областей для 3D-слоя, синхронный с 2D проекцией. */
  persistentSpellEffects?: readonly PersistentSpellEffect[]
  /** Клетки, где сейчас горит земля (следы стихий): объёмное пламя 3D-доски. */
  burningGround?: readonly { x: number; y: number; seed: number }[]
  decoration?: React.ReactNode
  battleLog?: BattleEvent[]
  visualBatch?: CombatVisualBatch | null
  animationActors?: BoardAnimationActor[]
  animationsEnabled?: boolean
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
  /** Наведение на пустую клетку без отдельного DOM-узла, в обоих видах карты. */
  onCellHover?: (point: BoardPoint | null) => void
  onCancelAiming?: () => void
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
   * досягаемости в бою и итог у цели. Оба вида карты рисуют его по одной
   * геометрии (`src/move-preview.ts`).
   */
  movePreview?: BoardMovePreview | null
}

/**
 * Нить маршрута и контур досягаемости на двумерной доске. Слой лежит между
 * холстом карты и клетками с фишками: путь проходит под фигурками, а не
 * поверх них. Толщина задана в долях клетки — при масштабе нить ведёт себя
 * как сама карта.
 */
function MovePreviewLayer({ preview, columns, rows }: { preview: BoardMovePreview; columns: number; rows: number }) {
  const fill = moveReachFill(preview)
  const outline = moveReachOutline(preview)
  const route = moveRoutePath(preview)
  const difficult = moveDifficultPath(preview)
  const end = preview.path[preview.path.length - 1]
  return (
    <svg className="move-preview" viewBox={`0 0 ${columns} ${rows}`} preserveAspectRatio="none" aria-hidden="true">
      {fill && <path className="move-reach-fill" d={fill} />}
      {outline && <path className="move-reach-shadow" d={outline} />}
      {outline && <path className="move-reach-edge" d={outline} />}
      {route && <path className="move-route-shadow" d={route} />}
      {route && <path className="move-route" d={route} />}
      {difficult && <path className="move-route-difficult" d={difficult} />}
      {end && <rect className="move-route-end" x={end.x + .08} y={end.y + .08} width={.84} height={.84} rx={.06} />}
    </svg>
  )
}

/** Итог у цели и метка атаки по возможности: текст, поэтому HTML поверх доски, а не холст. */
function MovePreviewMarks({ preview, columns }: { preview: BoardMovePreview; columns: number }) {
  const end = preview.path[preview.path.length - 1]
  const label = preview.label
  // У правого края плашка встаёт слева от цели, иначе её обрезала бы рамка.
  const flip = end ? end.x > columns - 5 : false
  return (
    <>
      {preview.risk && <span
        className="move-risk-mark"
        aria-hidden="true"
        style={{ left: `calc(var(--cell) * ${preview.risk.x + .5})`, top: `calc(var(--cell) * ${preview.risk.y + .5})` }}
      >!</span>}
      {end && label && <span
        className={`move-preview-label${flip ? ' flip' : ''}`}
        aria-hidden="true"
        style={{ left: `calc(var(--cell) * ${flip ? end.x : end.x + 1})`, top: `calc(var(--cell) * ${end.y + .5})` }}
      >
        <strong>{label.main}</strong>
        {label.sub && <small>{label.sub}</small>}
        {label.note && <small>{label.note}</small>}
        {label.risk && <small className="risk">{label.risk}</small>}
        {label.fire && <small className="risk">{label.fire}</small>}
      </span>}
    </>
  )
}

function TacticalBoard2D({
  map, columns, rows, irregular, ariaLabel, themeKey, artUrl, cells, cellHints, overlayCells, decoration,
  effectRenderers, battleLog, visualBatch, animationActors, animationsEnabled, combatAudio, conditions, conditionVersion, onBackgroundActivate, onCellHover, onCancelAiming, targetHint, movePreview,
  levelIndex = 0, lighting = true, nighttime = false, campaignId = '', artMode = 'backdrop', viewResetKey, wheelZoomRequiresAltKey = false, focusRequest, focusActorId, passClickThroughAnimation = false,
}: TacticalBoardProps) {
  const cameraKey = boardCameraKey(map?.locationId, levelIndex, campaignId)
  const [zoom, setZoom] = useState(() => cameraByLocation.get(cameraKey)?.zoom ?? 1)
  const [hoverCell, setHoverCell] = useState<{ x: number; y: number } | null>(null)
  const [pan, setPan] = useState(() => cameraByLocation.get(cameraKey)?.pan ?? { x: 0, y: 0 })
  const lastCameraKey = useRef(cameraKey)
  const [dragging, setDragging] = useState(false)
  const [cellPixels, setCellPixels] = useState(0)
  const [assetsVersion, setAssetsVersion] = useState(0)
  useEffect(() => {
    if (lastCameraKey.current === cameraKey) cameraByLocation.set(cameraKey, { zoom, pan })
  }, [cameraKey, zoom, pan])
  useEffect(() => {
    // Локация сменилась под живым компонентом — берём её камеру, а не чужую.
    if (lastCameraKey.current === cameraKey) return
    lastCameraKey.current = cameraKey
    const saved = cameraByLocation.get(cameraKey)
    setZoom(saved?.zoom ?? 1)
    setPan(saved?.pan ?? { x: 0, y: 0 })
  }, [cameraKey])
  useEffect(() => {
    if (viewResetKey === undefined) return
    setZoom(1); setPan({ x: 0, y: 0 })
  }, [viewResetKey])

  /*
   * Кроссфейд этажа сделан CSS-анимацией самой рамки доски, а не снимком
   * холста поверх нового (вариант из 6.4 плана). Причина в том, что вместе с
   * этажом меняется размер карты: снимок пришлось бы держать на отдельном
   * холсте своей геометрии, тянуть его через смену `columns`/`rows` и следить,
   * чтобы он лёг раньше первой отрисовки нового пола. CSS-анимация не знает
   * ни о карте, ни о тайловом кэше, живёт ровно 400 мс и не заводит rAF-цикла
   * — а видно то же самое: старый пол растворяется, новый приходит со сдвигом
   * по вертикали.
   */
  const [levelShift, setLevelShift] = useState<'up' | 'down' | null>(null)
  const lastLevelIndex = useRef(levelIndex)
  useEffect(() => {
    if (lastLevelIndex.current === levelIndex) return
    const direction: 'up' | 'down' = levelIndex > lastLevelIndex.current ? 'up' : 'down'
    lastLevelIndex.current = levelIndex
    setLevelShift(direction)
    const timer = setTimeout(() => setLevelShift(null), LEVEL_CROSSFADE_MS)
    return () => clearTimeout(timer)
  }, [levelIndex])

  const frameRef = useRef<HTMLDivElement | null>(null)
  const cellsRef = useRef<HTMLDivElement | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const effectsCanvasRef = useRef<HTMLCanvasElement | null>(null)
  const cacheRef = useRef(createTileCache())
  const paletteRef = useRef<BoardPalette>(DEFAULT_BOARD_PALETTE)
  const drag = useRef<{ pointerId: number; startX: number; startY: number; startPanX: number; startPanY: number; moved: boolean } | null>(null)
  const suppressClick = useRef(false)
  const hovered = useRef<string | null>(null)
  const animationActorsRef = useRef(animationActors ?? [])
  animationActorsRef.current = animationActors ?? []
  const effectRenderersRef = useRef(effectRenderers)
  effectRenderersRef.current = effectRenderers
  const spellEffectBudgetRef = useRef<ReturnType<typeof createSpellEffectBudgetController> | null>(null)
  if (!spellEffectBudgetRef.current) spellEffectBudgetRef.current = createSpellEffectBudgetController()
  const latestBattleLogRef = useRef(battleLog ?? [])
  latestBattleLogRef.current = battleLog ?? []
  const latestVisualBatchRef = useRef(visualBatch ?? null)
  latestVisualBatchRef.current = visualBatch ?? null
  const conditionEntries = Object.entries(conditions ?? {}).flatMap(([actorId, actorConditions]) => (
    actorConditions.map((condition) => `${actorId}|${String(condition.id)}`)
  )).sort()
  const conditionKey = conditionEntries.join(',')
  const latestConditionKeysRef = useRef(new Set(conditionEntries))
  latestConditionKeysRef.current = new Set(conditionEntries)
  const previousConditionKeys = useRef(new Set(conditionEntries))
  const initialBattleCues = useRef(combatAnimationCuesFromBattleLog(battleLog ?? []))
  const seenAnimationIds = useRef(new Set(initialBattleCues.current.map((cue) => cue.id)))
  const seenBattleEventIds = useRef(new Set((battleLog ?? []).map((event) => event.id)))
  const processedVisualBatches = useRef(new Set(visualBatch ? [visualBatch.id] : []))
  const [animationQueue, setAnimationQueue] = useState<CombatAnimationCue[]>([])
  const [activeAnimation, setActiveAnimation] = useState<CombatAnimationCue | null>(null)
  const activeAnimationRef = useRef<CombatAnimationCue | null>(null)
  activeAnimationRef.current = activeAnimation

  useEffect(() => {
    const notify = () => setAssetsVersion((value) => value + 1)
    loadPropAtlas(notify)
    loadDetailAtlas(notify)
    loadTerrainManifest(notify)
  }, [])
  const modelCatalogRevision = map?.catalogRevision ?? LEGACY_CATALOG_REVISION
  // Открытая доска держит собственную ссылку: вытеснение из LRU не меняет её
  // рисунок, а уход с доски освобождает последнего потребителя старого атласа.
  const [modelAtlasState, setModelAtlasState] = useState(() => ({
    revision: modelCatalogRevision, atlas: modelPropAtlases.get(modelCatalogRevision) ?? null,
  }))
  const modelPropAtlas = modelAtlasState.revision === modelCatalogRevision
    ? modelAtlasState.atlas : modelPropAtlases.get(modelCatalogRevision) ?? null
  useEffect(() => {
    const notify = () => {
      setModelAtlasState({ revision: modelCatalogRevision, atlas: modelPropAtlases.get(modelCatalogRevision) ?? null })
      setAssetsVersion((value) => value + 1)
    }
    return loadPropModelAtlas(modelCatalogRevision, notify)
  }, [modelCatalogRevision])
  // Атлас стиля один на ревизию каталога: каталог строится из всего пакета,
  // поэтому раскрытие новых предметов не сбрасывает атлас и не перерисовывает
  // все тайлы заново.
  const [styleModelAtlasState, setStyleModelAtlasState] = useState<{ revision: string; atlas: ModelPropAtlas | null }>({ revision: modelCatalogRevision, atlas: null })
  const styleModelPropAtlas = styleModelAtlasState.revision === modelCatalogRevision ? styleModelAtlasState.atlas : null
  useEffect(() => {
    let cancelled = false
    void Promise.all([loadGraphicsStylePack(), loadPropModelCatalog(modelCatalogRevision)]).then(async ([pack, catalog]) => {
      if (cancelled || !pack?.atlas || !catalog) return null
      const url = `${pack.atlas.image}?v=${encodeURIComponent(pack.atlas.key)}`
      const texture = await loadModelTexture(url, STYLE_ATLAS_TIMEOUT_MS)
      if (cancelled || !texture) return null
      const styledCatalog = withStyleAssets(catalog, pack, Object.keys(pack.props))
      const previewUrls = [...new Set(styledCatalog.models.flatMap((entry) => entry.preview?.image ? [entry.preview.image] : []))]
      const previewTextures = new Map<string, BoardTexture>()
      await Promise.all(previewUrls.map(async (previewUrl) => {
        const previewTexture = await loadModelTexture(`${previewUrl}?v=${encodeURIComponent(pack.revision)}`, STYLE_ATLAS_TIMEOUT_MS)
        if (previewTexture) previewTextures.set(previewUrl, previewTexture)
      }))
      return {
        catalog: styledCatalog,
        texture,
        url,
        key: `style:${pack.revision}:${pack.atlas.key}:${previewUrls.join('|')}`,
        previewTextures,
      }
    }).then((atlas) => {
      if (!cancelled && atlas) {
        setStyleModelAtlasState({ revision: modelCatalogRevision, atlas })
        setAssetsVersion((value) => value + 1)
      }
    }).catch(() => {})
    return () => { cancelled = true }
  }, [modelCatalogRevision])
  useEffect(() => {
    if (artUrl) loadImage(artUrl, loadedArt, () => setAssetsVersion((value) => value + 1))
  }, [artUrl])

  // Размер клетки задаётся темой в CSS (`--cell` с контейнерными единицами),
  // поэтому в пикселях он только измеряется: холст обязан совпасть с сеткой.
  useEffect(() => {
    const frame = frameRef.current
    if (!frame) return
    const measure = () => setCellPixels(frame.clientWidth / Math.max(1, columns))
    measure()
    if (typeof ResizeObserver !== 'function') return
    const observer = new ResizeObserver(measure)
    observer.observe(frame)
    return () => observer.disconnect()
  }, [columns, rows])

  useEffect(() => {
    const frame = frameRef.current
    if (!frame || typeof getComputedStyle !== 'function') return
    const style = getComputedStyle(frame)
    paletteRef.current = boardPaletteFrom((name) => style.getPropertyValue(name))
    setAssetsVersion((value) => value + 1)
  }, [themeKey])

  // Какие фактуры нужны этой карте: пересчитывается только при смене карты,
  // обход всех клеток на каждый кадр был бы напрасной работой.
  const terrainKeys = useMemo(
    () => (map ? terrainKeysFor(map) : { floors: [], surfaces: [], walls: [] }),
    [map?.terrainHash],
  )
  const terrain = useMemo(
    () => terrainTilesFor(terrainKeys, () => setAssetsVersion((value) => value + 1)),
    [terrainKeys, assetsVersion],
  )

  const boardScene = useCallback((cellSize: number): BoardScene | null => {
    if (!map) return null
    return {
      map,
      palette: paletteRef.current,
      cellSize,
      terrain,
      art: artUrl ? loadedArt.get(artUrl) ?? null : null,
      artKey: artUrl ?? '',
      artMode,
      propAtlas,
      detailAtlas,
      modelPropAtlas,
      styleModelPropAtlas,
      lighting,
    }
  }, [map, terrain, artUrl, artMode, lighting, modelPropAtlas, styleModelPropAtlas])

  /**
   * Видимое окно в координатах клеток. Холст лежит внутри трансформированного
   * полотна, поэтому окно считается по фактическим экранным прямоугольникам, а
   * не по панораме и зуму. Его спрашивают оба потребителя — отрисовка тайлов и
   * живой слой эффектов, — и второй копии этой арифметики быть не должно.
   */
  const viewportInCells = useCallback((): BoardViewport => {
    const frame = frameRef.current
    const fallback = { x: 0, y: 0, width: columns, height: rows }
    if (!frame) return fallback
    const frameRect = frame.getBoundingClientRect()
    const stage = frame.closest('.map-stage') ?? frame.parentElement
    const stageRect = stage?.getBoundingClientRect()
    const screenCell = frameRect.width / Math.max(1, columns)
    if (!stageRect || screenCell <= 0) return fallback
    return {
      x: (stageRect.left - frameRect.left) / screenCell,
      y: (stageRect.top - frameRect.top) / screenCell,
      width: stageRect.width / screenCell,
      height: stageRect.height / screenCell,
    }
  }, [columns, rows])

  const paint = useCallback(() => {
    const canvas = canvasRef.current
    const frame = frameRef.current
    if (!canvas || !frame || !map || cellPixels <= 0) return
    const context = canvas.getContext('2d')
    if (!context) return
    const ratio = typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1
    const sideLimit = Math.floor(MAX_CANVAS_SIDE / Math.max(1, Math.max(columns, rows)))
    const cellSize = Math.max(2, Math.min(sideLimit, Math.round(cellPixels * zoom * ratio)))
    if (canvas.width !== columns * cellSize || canvas.height !== rows * cellSize) {
      canvas.width = columns * cellSize
      canvas.height = rows * cellSize
    }
    const baseScene = boardScene(cellSize)
    if (!baseScene) return
    const scene = { ...baseScene, screenCellSize: cellPixels * zoom }

    const tiles = visibleTiles(map, viewportInCells())
    const { entries } = syncTileCache(cacheRef.current, scene, tiles, createTileSurface)
    context.clearRect(0, 0, canvas.width, canvas.height)
    for (const entry of entries) {
      context.drawImage(
        entry.surface.canvas as CanvasImageSource,
        entry.tileX * TILE_CELLS * cellSize,
        entry.tileY * TILE_CELLS * cellSize,
      )
    }
    drawBoardOverlay(context, scene, overlayCells)
    const activeVisuals = animationsEnabled !== false && activeAnimation
    drawBoardEffects(context, scene, activeVisuals
      ? (effectRenderers ?? []).map((renderer) => persistentSpellLayers(renderer)?.areas ?? renderer)
      : effectRenderers ?? [])
    drawMapDecorations(context, scene)
  }, [map, columns, rows, cellPixels, zoom, overlayCells, effectRenderers, assetsVersion, boardScene, viewportInCells, activeAnimation, animationsEnabled])

  useEffect(() => { paint() }, [paint, pan.x, pan.y])

  const clearEffectsCanvas = useCallback(() => {
    const canvas = effectsCanvasRef.current
    const context = canvas?.getContext('2d')
    if (canvas && context) context.clearRect(0, 0, canvas.width, canvas.height)
  }, [])

  const skipAnimations = useCallback(() => {
    combatAudio?.cancel()
    setAnimationQueue([])
    setActiveAnimation(null)
    clearEffectsCanvas()
  }, [clearEffectsCanvas, combatAudio])
  // Выключение визуального движения не является командой «пропустить»:
  // подтверждённый звук должен доиграть, а очередь — пройти без рисунка.
  const stopVisualAnimation = useCallback(() => {
    setActiveAnimation(null)
    clearEffectsCanvas()
  }, [clearEffectsCanvas])
  useEffect(() => () => { combatAudio?.cancel() }, [combatAudio])

  const enqueueAnimations = useCallback((incoming: readonly CombatAnimationCue[]) => {
    const fresh: CombatAnimationCue[] = []
    for (const cue of incoming) {
      if (seenAnimationIds.current.has(cue.id)) continue
      seenAnimationIds.current.add(cue.id)
      fresh.push(cue)
    }
    // Помечаем события даже при выключенных эффектах и в фоновой вкладке:
    // после возврата уже подтверждённые ходы не должны проигрываться заново.
    if (!fresh.length || (typeof document !== 'undefined' && document.hidden)) return
    if (animationsEnabled === false && (!combatAudio || combatAudio.getSettings().muted)) return
    // Ход врага или NPC на поле — не дольше ~1,2 с; свой ход героя не сжимается.
    const paced = paceCombatCuesPerActor(fresh, (actorId) => animationActorsRef.current.find((actor) => actor.id === actorId)?.kind !== 'hero')
    setAnimationQueue((current) => [...current, ...paced].slice(-COMBAT_ANIMATION_QUEUE_LIMIT))
  }, [animationsEnabled, combatAudio])

  // Любая клавиша или щелчок вне доски сразу дают конечное состояние показа.
  // Событие не гасится: ввод идёт своим путём. Щелчок по самой доске ловит
  // onClickCapture ниже, как и раньше.
  const animationShowing = animationsEnabled !== false && activeAnimation !== null
  useEffect(() => {
    if (!animationShowing || typeof window === 'undefined') return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Shift' || event.key === 'Control' || event.key === 'Alt' || event.key === 'Meta') return
      skipAnimations()
    }
    const onPointer = (event: PointerEvent) => {
      if (frameRef.current?.parentElement?.contains(event.target as Node)) return
      skipAnimations()
    }
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('pointerdown', onPointer, true)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('pointerdown', onPointer, true)
    }
  }, [animationShowing, skipAnimations])

  const battleLogKey = (battleLog ?? []).map((event) => `${event.id}:${event.damage ?? ''}:${event.hpAfter ?? ''}`).join('|')
  useEffect(() => {
    if (visualBatch && !processedVisualBatches.current.has(visualBatch.id)) {
      processedVisualBatches.current.add(visualBatch.id)
      enqueueAnimations(combatAnimationCuesFromEvents(visualBatch.events))
    }
    enqueueAnimations(combatAnimationCuesFromBattleLog(unseenBattleLogSuffix(battleLog ?? [], seenBattleEventIds.current)))
  }, [battleLogKey, enqueueAnimations, visualBatch?.id])

  useEffect(() => {
    const next = new Set(conditionEntries)
    const includedByLiveBatch = new Set((visualBatch?.events ?? [])
      .filter((event) => event.event_type === 'ConditionAdded')
      .map((event) => `${String(event.target_ids?.[0] ?? event.payload?.target_id ?? event.payload?.actor_id ?? '')}|${String(event.payload?.condition ?? '')}`))
    const projectedEvents = conditionEntries.flatMap((entry) => {
      if (previousConditionKeys.current.has(entry) || includedByLiveBatch.has(entry)) return []
      const [actorId, condition] = entry.split('|')
      // Внутренние маркеры ресурсов содержат двоеточие или явный префикс
      // потраченного действия. Это учёт механики, а не видимое состояние.
      if (!actorId || !condition || condition === 'longstrider' || condition.includes(':') || condition.startsWith('monster-action-used')) return []
      return [{
        event_id: `projected-condition:${conditionVersion ?? 0}:${actorId}:${condition}`,
        event_type: 'ConditionAdded',
        actor_id: actorId,
        target_ids: [actorId],
        payload: { target_id: actorId, condition },
      }]
    })
    previousConditionKeys.current = next
    enqueueAnimations(combatAnimationCuesFromEvents(projectedEvents))
  }, [conditionKey, conditionVersion, enqueueAnimations, visualBatch?.id])

  useEffect(() => {
    if (animationsEnabled !== false) return
    stopVisualAnimation()
  }, [animationsEnabled, stopVisualAnimation])

  useEffect(() => {
    if (typeof document === 'undefined') return
    const dropBufferedVisuals = () => {
      skipAnimations()
      const batch = latestVisualBatchRef.current
      if (batch) {
        processedVisualBatches.current.add(batch.id)
        for (const cue of combatAnimationCuesFromEvents(batch.events)) seenAnimationIds.current.add(cue.id)
      }
      for (const cue of combatAnimationCuesFromBattleLog(latestBattleLogRef.current)) seenAnimationIds.current.add(cue.id)
      unseenBattleLogSuffix(latestBattleLogRef.current, seenBattleEventIds.current)
      previousConditionKeys.current = new Set(latestConditionKeysRef.current)
    }
    const onVisibilityChange = () => {
      // Сбрасываем на обоих переходах: при скрытии сразу отменяем RAF, а при
      // возврате продвигаем отметку просмотренного через заторможенный рендер.
      dropBufferedVisuals()
    }
    document.addEventListener('visibilitychange', onVisibilityChange)
    return () => document.removeEventListener('visibilitychange', onVisibilityChange)
  }, [skipAnimations])

  /*
   * Камера за идущим: если маршрут уходит за край поля, поле плавно
   * переезжает, чтобы путь был виден. Игрок, который только что сам тянул
   * или приближал карту, камеру сохраняет (`cameraFollowAllowed`).
   */
  const lastUserPanAt = useRef<number | null>(null)
  const followWalker = (route: readonly BoardPoint[]) => {
    if (!cameraFollowAllowed(performance.now(), lastUserPanAt.current, drag.current != null)) return
    const frame = frameRef.current
    const scroll = frame?.closest('.map-scroll') as HTMLElement | null | undefined
    const viewport = scroll?.parentElement
    if (!frame || !scroll || !viewport) return
    const rect = frame.getBoundingClientRect()
    const view = viewport.getBoundingClientRect()
    if (!rect.width || !rect.height) return
    const points = route.map((point) => ({
      x: rect.left + (point.x + .5) * rect.width / Math.max(1, columns),
      y: rect.top + (point.y + .5) * rect.height / Math.max(1, rows),
    }))
    const shift = followShift(view, points)
    if (!shift) return
    // Переезд дольше обычного перехода поля: камера ведёт, а не прыгает.
    scroll.style.transition = 'transform .45s cubic-bezier(.25,.6,.35,1)'
    window.setTimeout(() => { scroll.style.transition = '' }, 480)
    setPan((current) => ({ x: current.x + shift.dx, y: current.y + shift.dy }))
  }

  useEffect(() => {
    if (activeAnimation || !animationQueue.length) return
    const [queued, ...rest] = animationQueue
    // Автоход нескольких врагов не копится очередью: длинный хвост догоняет
    // игру ускорением следующей реплики, звук получает ту же длительность.
    const backlogMs = rest.reduce((sum, cue) => sum + Math.max(0, cue.durationMs), 0)
    const next = { ...queued, durationMs: catchUpDurationMs(queued.durationMs, backlogMs) } as CombatAnimationCue
    const audioActor = next.kind === 'strike'
      ? animationActorsRef.current.find((actor) => actor.id === next.actorId)
      : undefined
    const audioCue = { ...next, durationMs: next.motion === 'reduced' ? Math.max(120, next.durationMs) : next.durationMs }
    combatAudio?.schedule(audioCue, audioActor ? { actor: audioActor } : undefined)
    if (audioCue.kind === 'move' && map) {
      // Шаг — на каждую клетку маршрута, материалом клетки, куда ступают.
      // Время клетки ровное, как у рисунка хода ниже (`moveStepFrame`):
      // середина перехода — момент шага. Панорама — по месту клетки в окне.
      combatAudio?.scheduleSteps(audioCue, {
        keyAt: (point) => stepAudioKeyForCell(cellAt(map, point.x, point.y)),
        spatialAt: (point) => {
          const rect = canvasRef.current?.getBoundingClientRect()
          if (!rect || !rect.width || !rect.height || typeof window === 'undefined') return null
          return combatAudioSpatialFromScreen({
            x: rect.left + (point.x + .5) / Math.max(1, columns) * rect.width,
            y: rect.top + (point.y + .5) / Math.max(1, rows) * rect.height,
            width: window.innerWidth,
            height: window.innerHeight,
          })
        },
      })
    }
    if (next.kind === 'move' && next.motion !== 'reduced' && animationsEnabled !== false) followWalker(moveRoutePoints(next))
    setAnimationQueue(rest)
    setActiveAnimation(next)
  }, [activeAnimation, animationQueue, combatAudio, map, columns, rows])

  const actorAt = (id: string) => animationActorsRef.current.find((actor) => actor.id === id)

  const prepareEffectsContext = useCallback(() => {
    const base = canvasRef.current
    const canvas = effectsCanvasRef.current
    if (!base || !canvas || !base.width || !base.height) return null
    if (canvas.width !== base.width || canvas.height !== base.height) {
      canvas.width = base.width
      canvas.height = base.height
    }
    const context = canvas.getContext('2d')
    if (!context) return null
    const cellSize = base.width / Math.max(1, columns)
    const scene = boardScene(cellSize)
    if (!scene) return null
    return {
      canvas,
      context,
      cellSize,
      scene,
    }
  }, [boardScene, columns])

  const screenPoint = (position: BoardPoint, cellSize: number, actorId?: string) => {
    const actor = actorId ? actorAt(actorId) : undefined
    const center = actor && map
      ? actorPresentationCenter(map, actor, position)
      : { x: position.x + .5, y: position.y + .5 }
    return { x: center.x * cellSize, y: center.y * cellSize }
  }

  const animationColor = (cue: CombatAnimationCue) => {
    if (cue.kind === 'impact') {
      if (cue.tone === 'healing') return '#8ad09a'
      if (cue.tone === 'miss') return '#d7cec2'
      const type = String(cue.damageType ?? '').toLocaleLowerCase('ru')
      if (/cold|холод/u.test(type)) return '#8bc9dd'
      if (/poison|acid|яд|кисл/u.test(type)) return '#9fc878'
      if (/radiant|излуч/u.test(type)) return '#f3d47e'
      if (/necrotic|некрот/u.test(type)) return '#b28ac5'
      return '#ef8b78'
    }
    return '#ef8b78'
  }

  const drawActor = (context: CanvasRenderingContext2D, position: BoardPoint, cellSize: number, actorId: string, alpha = 1) => {
    const actor = actorAt(actorId)
    const center = screenPoint(position, cellSize, actorId)
    const radius = Math.max(7, cellSize * .29)
    const color = actor?.color || (actor?.kind === 'enemy' ? '#bd6256' : actor?.kind === 'summon' ? '#70a78b' : actor?.kind === 'neutral' ? '#9d8f72' : '#d6a55a')
    context.save()
    context.globalAlpha = alpha
    context.beginPath()
    context.arc(center.x, center.y, radius, 0, Math.PI * 2)
    context.fillStyle = color
    context.shadowBlur = radius * .8
    context.shadowColor = color
    context.fill()
    context.shadowBlur = 0
    context.lineWidth = Math.max(2, cellSize * .045)
    context.strokeStyle = '#f7ead8'
    context.stroke()
    const initials = String(actor?.label ?? '').trim().split(/\s+/u).slice(0, 2).map((word) => word[0]).join('').toLocaleUpperCase('ru')
    if (initials) {
      context.fillStyle = '#17120e'
      context.font = `800 ${Math.max(10, Math.round(cellSize * .2))}px 'Alegreya Sans', sans-serif`
      context.textAlign = 'center'
      context.textBaseline = 'middle'
      context.fillText(initials, center.x, center.y + 1)
    }
    context.restore()
    return center
  }

  /** Кто сейчас действует: кольцо вокруг шайбы и имя над ней, пока идёт его показ. */
  const drawActingMark = (context: CanvasRenderingContext2D, center: BoardPoint, cellSize: number, actorId: string) => {
    const actor = actorAt(actorId)
    const ring = actor?.kind === 'enemy' ? '#ff8f7a' : actor?.kind === 'hero' ? '#f3cf86' : '#d9d0b8'
    const radius = Math.max(9, cellSize * .4)
    context.save()
    context.beginPath()
    context.arc(center.x, center.y, radius, 0, Math.PI * 2)
    context.lineWidth = Math.max(2, cellSize * .06)
    context.strokeStyle = ring
    context.shadowBlur = cellSize * .25
    context.shadowColor = ring
    context.stroke()
    context.shadowBlur = 0
    const label = String(actor?.label ?? '').trim()
    if (label) {
      context.font = `800 ${Math.max(12, Math.round(cellSize * .27))}px 'Alegreya Sans', sans-serif`
      context.textAlign = 'center'
      context.textBaseline = 'bottom'
      const y = center.y - radius - Math.max(3, cellSize * .06)
      context.lineWidth = Math.max(3, cellSize * .07)
      context.strokeStyle = 'rgba(18, 12, 9, .95)'
      context.strokeText(label, center.x, y)
      context.fillStyle = ring
      context.fillText(label, center.x, y)
    }
    context.restore()
  }

  /** Путь шага: пунктир по клеткам маршрута и отметка конечной клетки. */
  const drawRouteTrail = (context: CanvasRenderingContext2D, route: readonly BoardPoint[], cellSize: number, actorId: string, revealed: (point: BoardPoint) => boolean) => {
    const points = route.filter(revealed)
    if (points.length < 2) return
    const actor = actorAt(actorId)
    const color = actor?.kind === 'enemy' ? 'rgba(255, 143, 122, .75)' : 'rgba(243, 207, 134, .75)'
    context.save()
    context.beginPath()
    points.forEach((point, index) => {
      const at = { x: (point.x + .5) * cellSize, y: (point.y + .5) * cellSize }
      if (index === 0) context.moveTo(at.x, at.y)
      else context.lineTo(at.x, at.y)
    })
    context.setLineDash([cellSize * .16, cellSize * .12])
    context.lineWidth = Math.max(2, cellSize * .07)
    context.lineCap = 'round'
    context.strokeStyle = color
    context.stroke()
    context.setLineDash([])
    const last = points[points.length - 1]
    context.beginPath()
    context.arc((last.x + .5) * cellSize, (last.y + .5) * cellSize, cellSize * .2, 0, Math.PI * 2)
    context.stroke()
    context.restore()
  }

  const drawFloatingText = (
    context: CanvasRenderingContext2D,
    position: BoardPoint,
    cellSize: number,
    text: string,
    color: string,
    progress: number,
    actorId?: string,
  ) => {
    const center = screenPoint(position, cellSize, actorId)
    context.save()
    context.globalAlpha = Math.min(1, progress * 5) * Math.max(0, 1 - Math.max(0, progress - .72) / .28)
    context.fillStyle = color
    context.strokeStyle = 'rgba(18, 12, 9, .95)'
    context.lineWidth = Math.max(3, cellSize * .07)
    context.font = `900 ${Math.max(13, Math.round(cellSize * .27))}px 'Alegreya Sans', sans-serif`
    context.textAlign = 'center'
    context.textBaseline = 'middle'
    const y = center.y - cellSize * (.25 + progress * .48)
    context.strokeText(text, center.x, y)
    context.fillText(text, center.x, y)
    context.restore()
  }

  useEffect(() => {
    if (!activeAnimation) {
      clearEffectsCanvas()
      return
    }
    let frameHandle = 0
    let cancelled = false
    const startedAt = performance.now()
    let previousFrameAt = startedAt
    const ghostIds = animationsEnabled !== false && (activeAnimation.kind === 'move' || activeAnimation.kind === 'strike' || (activeAnimation.kind === 'channel' && activeAnimation.channelType === 'teleport'))
      ? [activeAnimation.actorId]
      : []
    const ghosted = [...(frameRef.current?.querySelectorAll<HTMLElement>('[data-actor-id]') ?? [])]
      .filter((element) => ghostIds.includes(String(element.dataset.actorId)))
    ghosted.forEach((element) => element.classList.add('animation-ghosted'))
    // Заклинание и прочие реплики, где фигурка стоит на месте: её жетон подсвечен.
    const actingId = animationsEnabled !== false ? cueActorId(activeAnimation) : null
    const acting = actingId && !ghostIds.includes(actingId)
      ? [...(frameRef.current?.querySelectorAll<HTMLElement>('[data-actor-id]') ?? [])].filter((element) => element.dataset.actorId === actingId)
      : []
    acting.forEach((element) => element.classList.add('animation-acting'))

    const frame = (now: number) => {
      if (cancelled) return
      const prepared = prepareEffectsContext()
      if (!prepared) {
        setActiveAnimation(null)
        return
      }
      const { canvas, context, cellSize, scene } = prepared
      const spellCue = isSpellAnimationCue(activeAnimation)
      const durationMs = spellCue && activeAnimation.motion === 'reduced'
        ? Math.max(REDUCED_MOTION_SPELL_CUE_MS, activeAnimation.durationMs)
        : activeAnimation.motion === 'reduced' ? Math.max(120, activeAnimation.durationMs) : Math.max(1, activeAnimation.durationMs)
      const progress = Math.max(0, Math.min(1, (now - startedAt) / durationMs))
      const eased = 1 - Math.pow(1 - progress, 3)
      const frameDurationMs = Math.max(0, now - previousFrameAt)
      previousFrameAt = now
      context.clearRect(0, 0, canvas.width, canvas.height)

      if (animationsEnabled === false) {
        if (progress >= 1) setActiveAnimation(null)
        else frameHandle = requestAnimationFrame(frame)
        return
      }

      const drawnCenters = new Map<string, BoardPoint>()
      const drawFrameActor = (position: BoardPoint, actorId: string, alpha = 1) => {
        const center = drawActor(context, position, cellSize, actorId, alpha)
        if (alpha > 0) drawnCenters.set(actorId, { x: center.x / cellSize, y: center.y / cellSize })
        return center
      }

      if (spellCue) {
        const budget = spellEffectBudgetRef.current
        const phase = spellEffectFrame(activeAnimation, progress)
        drawBoardEffects(context, scene, [
          createSpellEffectRenderer({
            cue: activeAnimation,
            progress: phase,
            actors: animationActorsRef.current,
            detail: budget?.detail ?? activeAnimation.detail,
            frameDurationMs,
            reducedMotion: activeAnimation.motion === 'reduced',
          }),
        ])
        budget?.recordFrame(frameDurationMs)
        if (activeAnimation.kind === 'channel' && activeAnimation.channelType === 'teleport') {
          const reduced = activeAnimation.motion === 'reduced'
          const position = reduced || phase >= .6 ? activeAnimation.position : activeAnimation.from
          if (position && (reduced || phase < .4 || phase >= .6) && revealedAt(scene.map, position.x, position.y)) {
            const alpha = reduced ? 1 : phase < .4 ? 1 - phase / .4 : (phase - .6) / .4
            drawFrameActor(position, activeAnimation.actorId, alpha)
          }
        }
      } else if (activeAnimation.kind === 'move') {
        // Клетка за клеткой по подтверждённому маршруту, с толчком и подъёмом
        // шага (`moveStepFrame`); при «уменьшить движение» фишка сразу на месте.
        const route = moveRoutePoints(activeAnimation)
        const step = activeAnimation.motion === 'reduced'
          ? moveStepFrame(route, 1)
          : moveStepFrame(route, progress)
        const position = { x: step.x, y: step.y }
        drawRouteTrail(context, route, cellSize, activeAnimation.actorId, (point) => revealedAt(scene.map, point.x, point.y))
        if (revealedAt(scene.map, Math.round(position.x), Math.round(position.y))) {
          const lift = step.lift * .07
          if (lift > 0) {
            // Тень остаётся на полу, фишка приподнимается: шаг, а не скольжение.
            const ground = screenPoint(position, cellSize, activeAnimation.actorId)
            context.save()
            context.globalAlpha = .28 * step.lift
            context.fillStyle = '#0d0907'
            context.beginPath()
            context.ellipse(ground.x, ground.y + cellSize * .2, cellSize * .26, cellSize * .09, 0, 0, Math.PI * 2)
            context.fill()
            context.restore()
          }
          const center = drawFrameActor({ x: position.x, y: position.y - lift }, activeAnimation.actorId)
          drawActingMark(context, center, cellSize, activeAnimation.actorId)
        }
      } else if (activeAnimation.kind === 'strike') {
        const actor = actorAt(activeAnimation.actorId)
        const target = actorAt(activeAnimation.targetId)
          const from = activeAnimation.from ?? actor
          const to = activeAnimation.to ?? target
          if (from && to) {
          const reduced = activeAnimation.motion === 'reduced'
          const phase = reduced ? .84 : progress
            const style = attackVisualStyleForActor(activeAnimation, actor)
            const weapon = activeAnimation.loadout?.main_hand?.model_key ?? ''
            const netAttack = String(style) === 'net' || weapon === 'net'
            const outcome = attackOutcome(activeAnimation)
          const projectile = strikeUsesProjectile(activeAnimation)
          const impact = strikeImpactProgress(activeAnimation)
          const launch = strikeLaunchProgress(activeAnimation)
          const dx = to.x - from.x
          const dy = to.y - from.y
          const length = Math.max(1, Math.hypot(dx, dy))
          const motion = strikeMotionProgress(activeAnimation, phase)
          const lunge = reduced || projectile ? 0 : Math.sin(motion * Math.PI) * (style === 'pierce' ? .4 : .25)
          const source = screenPoint(from, cellSize, activeAnimation.actorId)
          const end = screenPoint(to, cellSize, activeAnimation.targetId)
          const color = outcome === 'critical' ? '#ffd277' : outcome === 'blocked' ? '#a8c6df' : outcome === 'miss' ? '#d7cec2' : '#efad82'
          context.save()
          context.beginPath()
          for (let y = 0; y < scene.map.height; y++) for (let x = 0; x < scene.map.width; x++) {
            if (revealedAt(scene.map, x, y)) context.rect(x * cellSize, y * cellSize, cellSize, cellSize)
          }
          context.clip()
          const actingCenter = drawFrameActor({ x: from.x + dx / length * lunge, y: from.y + dy / length * lunge }, activeAnimation.actorId)
          drawActingMark(context, actingCenter, cellSize, activeAnimation.actorId)
          const angle = Math.atan2(end.y - source.y, end.x - source.x)
          if (projectile && !reduced && phase >= launch && phase < impact) {
            const travel = (phase - launch) / (impact - launch)
            const miss = outcome === 'miss' ? cellSize * .4 * travel : 0
            context.save()
            context.translate(source.x + (end.x - source.x) * travel - Math.sin(angle) * miss,
              source.y + (end.y - source.y) * travel + Math.cos(angle) * miss - ((style === 'thrown' || netAttack) ? Math.sin(travel * Math.PI) * cellSize * .35 : 0))
            context.rotate(angle + ((style === 'thrown' || netAttack) ? travel * Math.PI * 4 : 0))
            context.strokeStyle = '#e3d6bd'
            context.fillStyle = '#c7d6da'
            context.lineWidth = Math.max(2, cellSize * .045)
            if (netAttack) {
              context.strokeStyle = '#e7d8b9'
              context.beginPath()
              context.arc(0, 0, cellSize * .12, 0, Math.PI * 2)
              context.moveTo(-cellSize * .12, 0); context.lineTo(cellSize * .12, 0)
              context.moveTo(0, -cellSize * .12); context.lineTo(0, cellSize * .12)
              context.stroke()
            } else if (style === 'sling' || style === 'firearm' || style === 'wand') {
              context.fillStyle = style === 'wand' ? '#d9c6ff' : style === 'sling' ? '#c5b398' : '#f5d28e'
              context.beginPath(); context.arc(0, 0, cellSize * (style === 'wand' ? .11 : .065), 0, Math.PI * 2); context.fill()
              context.globalAlpha = .55
              context.beginPath(); context.moveTo(-cellSize * .32, 0); context.lineTo(-cellSize * .1, 0); context.stroke()
            } else {
              const shaft = style === 'crossbow' || style === 'dart' ? .17 : style === 'thrown' && /javelin|spear|trident/u.test(weapon) ? .42 : .28
              context.beginPath(); context.moveTo(-cellSize * shaft, 0); context.lineTo(cellSize * .2, 0); context.stroke()
              if (style === 'thrown' && weapon.includes('axe')) context.fillRect(cellSize * .08, -cellSize * .16, cellSize * .18, cellSize * .24)
              else { context.beginPath(); context.moveTo(cellSize * .3, 0); context.lineTo(cellSize * .12, -cellSize * .075); context.lineTo(cellSize * .12, cellSize * .075); context.closePath(); context.fill() }
            }
            if (style === 'bow' || style === 'crossbow') {
              context.beginPath(); context.moveTo(-cellSize * .22, 0); context.lineTo(-cellSize * .31, -cellSize * .06); context.moveTo(-cellSize * .22, 0); context.lineTo(-cellSize * .31, cellSize * .06); context.stroke()
            }
            context.restore()
          } else if (!projectile && !reduced) {
            context.save()
            context.translate(end.x, end.y)
            context.rotate(angle)
            context.globalAlpha = Math.sin(motion * Math.PI) * .8
            context.strokeStyle = color
            context.lineWidth = cellSize * (style === 'bludgeon' || style === 'unarmed' ? .1 : .055)
            context.beginPath()
            if (style === 'slash') context.arc(0, 0, cellSize * .42, -Math.PI * .85, -Math.PI * .85 + motion * Math.PI * 1.4)
            else if (style === 'pierce') { context.moveTo(-cellSize * .65, 0); context.lineTo(cellSize * (motion - .5), 0) }
            else if (style === 'natural') {
              for (const offset of [-.12, 0, .12]) { context.moveTo(-cellSize * .28, cellSize * (offset - .13)); context.lineTo(cellSize * .15, cellSize * (offset + .13)) }
            } else context.arc(-cellSize * .18, 0, cellSize * (style === 'unarmed' ? .13 : .23), 0, Math.PI * 2)
            context.stroke()
            context.restore()
          }
          if (phase >= impact) {
            const hitPhase = (phase - impact) / (1 - impact)
            if (outcome !== 'miss') {
              context.strokeStyle = color
              context.lineWidth = Math.max(2, cellSize * .045)
              context.globalAlpha = 1 - hitPhase
              context.beginPath()
              const rays = outcome === 'critical' ? 8 : 4
              for (let index = 0; index < rays; index++) {
                const angle = index * Math.PI * 2 / rays + .3
                context.moveTo(end.x + Math.cos(angle) * cellSize * .2, end.y + Math.sin(angle) * cellSize * .2)
                context.lineTo(end.x + Math.cos(angle) * cellSize * (.36 + hitPhase * .25), end.y + Math.sin(angle) * cellSize * (.36 + hitPhase * .25))
              }
              context.stroke()
              context.globalAlpha = 1
            }
            // Сеть — короткий подтверждённый акцент попадания. Это не
            // состояние restrained: рисунок живёт только в strike cue и
            // исчезает вместе с его hit window.
            if (netAttack && (outcome === 'hit' || outcome === 'critical')) {
              const spread = cellSize * (.28 + Math.min(1, hitPhase) * .42)
              context.save()
              context.translate(end.x, end.y)
              context.globalAlpha = Math.max(0, 1 - hitPhase) * .82
              context.strokeStyle = '#e7d8b9'
              context.lineWidth = Math.max(1.5, cellSize * .035)
              context.beginPath()
              for (let row = -2; row <= 2; row += 1) {
                const offset = row * spread / 2
                context.moveTo(-spread, offset)
                context.lineTo(spread, offset)
                context.moveTo(offset, -spread)
                context.lineTo(offset, spread)
              }
              context.stroke()
              context.restore()
            }
            const label = outcome === 'blocked' ? 'ПЕРЕХВАЧЕНО' : outcome === 'miss' ? 'МИМО'
              : `${outcome === 'critical' ? 'КРИТ! ' : ''}${activeAnimation.amount != null && activeAnimation.amount > 0 ? `−${activeAnimation.amount}` : 'ПОПАДАНИЕ'}`
            drawFloatingText(context, to, cellSize, label, color, Math.max(.12, hitPhase), activeAnimation.targetId)
          }
          context.restore()
        }
      } else if (activeAnimation.kind === 'impact') {
        const target = actorAt(activeAnimation.targetId)
        if (target && revealedAt(scene.map, target.x, target.y)) {
          const color = animationColor(activeAnimation)
          const center = screenPoint(target, cellSize, activeAnimation.targetId)
          context.save()
          context.globalAlpha = Math.max(0, 1 - progress)
          context.beginPath()
          context.arc(center.x, center.y, cellSize * (.22 + eased * .48), 0, Math.PI * 2)
          context.fillStyle = `${color}33`
          context.fill()
          context.lineWidth = Math.max(2, cellSize * .06)
          context.strokeStyle = color
          context.stroke()
          context.restore()
          const label = activeAnimation.tone === 'healing'
            ? `+${activeAnimation.amount ?? 0}`
            : activeAnimation.tone === 'miss' ? 'МИМО' : `−${activeAnimation.amount ?? 0}`
          drawFloatingText(context, target, cellSize, label, color, progress, activeAnimation.targetId)
        }
      } else if (activeAnimation.kind === 'death') {
        const target = actorAt(activeAnimation.targetId)
        if (target && revealedAt(scene.map, target.x, target.y)) {
          const alpha = Math.max(0, 1 - eased)
          const center = drawFrameActor(target, activeAnimation.targetId, alpha)
          context.save()
          context.globalAlpha = Math.min(1, progress * 3) * alpha
          context.strokeStyle = '#d9c2b2'
          context.lineWidth = Math.max(3, cellSize * .065)
          const radius = cellSize * .22
          context.beginPath()
          context.moveTo(center.x - radius, center.y - radius)
          context.lineTo(center.x + radius, center.y + radius)
          context.moveTo(center.x + radius, center.y - radius)
          context.lineTo(center.x - radius, center.y + radius)
          context.stroke()
          context.restore()
          drawFloatingText(context, target, cellSize, 'ВЫБЫЛ', '#e2c6ba', progress, activeAnimation.targetId)
        }
      } else if (activeAnimation.kind === 'condition') {
        const target = actorAt(activeAnimation.targetId)
        if (target && revealedAt(scene.map, target.x, target.y)) {
          const center = screenPoint(target, cellSize, activeAnimation.targetId)
          context.save()
          context.globalAlpha = Math.max(0, 1 - Math.max(0, progress - .65) / .35)
          context.beginPath()
          context.arc(center.x, center.y, cellSize * (.28 + Math.sin(progress * Math.PI) * .12), 0, Math.PI * 2)
          context.setLineDash([Math.max(4, cellSize * .1), Math.max(3, cellSize * .07)])
          context.lineWidth = Math.max(2, cellSize * .055)
          context.strokeStyle = '#c49bde'
          context.shadowBlur = cellSize * .24
          context.shadowColor = '#9e71bd'
          context.stroke()
          context.restore()
          drawFloatingText(context, target, cellSize, activeAnimation.label.toLocaleUpperCase('ru'), '#d8b9e8', progress, activeAnimation.targetId)
        }
      }

      const layers = (effectRenderersRef.current ?? []).flatMap((renderer) => persistentSpellLayers(renderer) ?? [])
      if (layers.length) {
        const presentedActors = spellActorsForAnimationFrame(animationActorsRef.current, ghostIds, drawnCenters)
        for (const layer of layers) layer.actors(context, scene, presentedActors)
      }

      if (progress >= 1) {
        context.clearRect(0, 0, canvas.width, canvas.height)
        setActiveAnimation(null)
        return
      }
      frameHandle = requestAnimationFrame(frame)
    }
    frameHandle = requestAnimationFrame(frame)
    return () => {
      cancelled = true
      cancelAnimationFrame(frameHandle)
      ghosted.forEach((element) => element.classList.remove('animation-ghosted'))
      acting.forEach((element) => element.classList.remove('animation-acting'))
    }
  }, [activeAnimation, clearEffectsCanvas, prepareEffectsContext])

  /*
   * Живой слой доски (`docs/multilevel-map-plan.md`, 7.3): мерцание огня,
   * блики воды и поворот створки. Он делит холст эффектов с боевой анимацией и
   * потому **не заводит второго цикла**: пока идёт боевой пакет, канвасом
   * владеет он один, а живой слой спит. Иначе два `requestAnimationFrame`
   * чистили бы один и тот же буфер по очереди и гасили друг друга.
   */
  const doorSwingsRef = useRef<BoardDoorSwing[]>([])
  const [ambientTick, setAmbientTick] = useState(0)
  const lidSwingsRef = useRef<BoardLidSwing[]>([])
  const doorStateSignature = (map?.doors ?? []).map((door) => `${door.id}:${door.state}`).join(',')
    + '|' + (map?.props ?? []).filter(propHasLid).map((prop) => `${prop.id}:${prop.state}`).join(',')
  const previousDoorStates = useRef<Map<string, string> | null>(null)
  const previousLidStates = useRef<Map<string, string> | null>(null)
  useEffect(() => {
    // Створка и крышка двигаются по смене проекции сервера: так их видит
    // каждый игрок, а не только тот, кто нажал (`src/scene-swings.ts`).
    const doors = doorSwingChanges(previousDoorStates.current, map?.doors)
    const lids = lidSwingChanges(previousLidStates.current, map?.props)
    previousDoorStates.current = stateSnapshot(map?.doors)
    previousLidStates.current = stateSnapshot((map?.props ?? []).filter(propHasLid))
    if (!doors.length && !lids.length) return
    // Отсчёт начинает первый кадр живого слоя: если холст сейчас занят
    // боевой анимацией, створка повернётся сразу после неё, а не пропадёт.
    const startedAt = Number.NaN
    doorSwingsRef.current = [
      ...doorSwingsRef.current,
      ...doors.map((change) => ({ doorId: change.id, state: change.to, startedAt } as BoardDoorSwing)),
    ]
    lidSwingsRef.current = [
      ...lidSwingsRef.current,
      ...lids.map((change) => ({ propId: change.id, state: change.to, startedAt })),
    ]
    // Тик будит цикл: сама смена состояния двери на видимость огня и воды не
    // влияет, и без него створка осталась бы неанимированной на тихой карте.
    setAmbientTick((value) => value + 1)
  }, [doorStateSignature, map])

  useEffect(() => {
    // Канвас занят боевой анимацией — живой слой ждёт своей очереди и холст за
    // собой не чистит: боевой цикл чистит его сам на каждом кадре.
    if (activeAnimation) return
    if (!map || cellPixels <= 0) return
    if (animationsEnabled === false || systemPrefersReducedMotion()) {
      doorSwingsRef.current = []
      lidSwingsRef.current = []
      clearEffectsCanvas()
      return
    }
    if (!hasAmbientMotion(map, viewportInCells()) && !doorSwingsRef.current.length && !lidSwingsRef.current.length) {
      clearEffectsCanvas()
      return
    }

    let frameHandle = 0
    let cancelled = false
    const frame = (now: number) => {
      if (cancelled) return
      const prepared = prepareEffectsContext()
      if (!prepared) return
      const started = <T extends { startedAt: number }>(swing: T) => Number.isNaN(swing.startedAt) ? { ...swing, startedAt: now } : swing
      doorSwingsRef.current = doorSwingsRef.current.map(started).filter((swing) => now - swing.startedAt < DOOR_SWING_MS)
      lidSwingsRef.current = lidSwingsRef.current.map(started).filter((swing) => now - swing.startedAt < BOARD_LID_SWING_MS)
      const options = { timeMs: now, view: viewportInCells(), doorSwings: doorSwingsRef.current, lidSwings: lidSwingsRef.current }
      prepared.context.clearRect(0, 0, prepared.canvas.width, prepared.canvas.height)
      drawAmbientEffects(prepared.context, prepared.scene, options)
      // Движение кончилось — цикл засыпает, а не крутится вхолостую.
      if (!ambientFrameWanted(map, options)) {
        clearEffectsCanvas()
        return
      }
      frameHandle = requestAnimationFrame(frame)
    }
    frameHandle = requestAnimationFrame(frame)
    // Перезапуск от панорамы и зума холст не чистит: ближайший же кадр чистит
    // его сам, а лишний `clearRect` дал бы мигание прямо во время
    // перетаскивания карты.
    return () => {
      cancelled = true
      cancelAnimationFrame(frameHandle)
    }
  }, [
    map, cellPixels, zoom, pan.x, pan.y, activeAnimation, animationsEnabled, ambientTick,
    prepareEffectsContext, viewportInCells, clearEffectsCanvas,
  ])

  const cellFromPoint = useCallback((clientX: number, clientY: number) => {
    // Рамка толщиной 5 px на крупной карте шире половины клетки.
    // Её край не входит в сетку ни при наведении, ни при подтверждении хода.
    const rect = cellsRef.current?.getBoundingClientRect()
    if (!rect) return null
    if (!rect.width || !rect.height) return null
    const x = Math.floor((clientX - rect.left) / (rect.width / Math.max(1, columns)))
    const y = Math.floor((clientY - rect.top) / (rect.height / Math.max(1, rows)))
    if (x < 0 || y < 0 || x >= columns || y >= rows) return null
    return { x, y }
  }, [columns, rows])

  // Мини-карта просит поставить клетку в центр поля. Сдвиг считается по
  // текущему положению рамки на экране: перенос в translate() идёт в
  // экранных пикселях, поэтому масштаб в расчёт не входит.
  const centreAfterZoom = useRef<(() => void) | null>(null)
  useEffect(() => {
    const centre = centreAfterZoom.current
    centreAfterZoom.current = null
    if (!centre) return
    // У `.map-scroll` переход transform .15s: рамка, прочитанная сразу после
    // смены масштаба, — промежуточная, и герой оказывался за краем поля.
    const timer = window.setTimeout(centre, 200)
    return () => window.clearTimeout(timer)
  }, [zoom])
  // Запрос исполняется один раз, но не раньше, чем поле измерило клетку: при
  // открытии комнаты в бою он приходит до первой раскладки.
  const handledFocusNonce = useRef(0)
  const cellMeasured = cellPixels > 0
  useEffect(() => {
    if (!focusRequest || !cellMeasured || handledFocusNonce.current === focusRequest.nonce) return
    handledFocusNonce.current = focusRequest.nonce
    const centre = () => {
      const frame = frameRef.current
      const scroll = frame?.closest('.map-scroll')
      const viewport = scroll?.parentElement
      if (!frame || !scroll || !viewport) return
      // Рамка читается по конечному положению, а не по середине анимации:
      // у `.map-scroll` переход transform, и в фоновой вкладке он не доигрывает,
      // поэтому автонаведение в начале боя ставило героя за край поля.
      const scrollElement = scroll as HTMLElement
      const transition = scrollElement.style.transition
      scrollElement.style.transition = 'none'
      const rect = frame.getBoundingClientRect()
      scrollElement.style.transition = transition
      const view = viewport.getBoundingClientRect()
      if (!rect.width || !rect.height || !view.width || !view.height) return
      const cellX = rect.left + (focusRequest.x + .5) * rect.width / Math.max(1, columns)
      const cellY = rect.top + (focusRequest.y + .5) * rect.height / Math.max(1, rows)
      if (focusRequest.onlyIfHidden && cellInsideView(view, cellX, cellY)) return
      const dx = view.left + view.width / 2 - cellX
      const dy = view.top + view.height / 2 - cellY
      setPan((current) => ({ x: Math.round(current.x + dx), y: Math.round(current.y + dy) }))
    }
    // Поселение целиком влезает в поле клетками по 10–11 px: «к герою» только
    // сдвигало камеру, и фишку всё равно было не разглядеть. Мелкую клетку
    // кнопка сначала приближает до различимой, потом ставит героя в центр.
    const readableCell = 30
    if (!focusRequest.onlyIfHidden && cellPixels > 0 && cellPixels * zoom < readableCell - 2) {
      // Центрировать можно только по новой раскладке: сдвиг считается по
      // рамке на экране, а она меняется вместе с масштабом.
      centreAfterZoom.current = centre
      setZoom(Math.min(Math.max(3, 48 / Math.max(6, cellPixels)), Number((readableCell / cellPixels).toFixed(2))))
      return
    }
    centre()
  }, [focusRequest, cellMeasured])

  /* Первое открытие места: карта целиком часто втрое шире открытой комнаты, а
     верх поля занят шапкой сцены — комната оказывалась мелкой и наполовину под
     шапкой. Камера один раз наводится на открытые клетки в свободной части
     поля; дальше ею управляет игрок, и её положение помнится по месту. */
  const revealedLayer = map?.layers.revealed
  useEffect(() => {
    if (!map || !cellMeasured || framedCameras.has(cameraKey)) return
    let minX = Infinity; let minY = Infinity; let maxX = -Infinity; let maxY = -Infinity
    for (let y = 0; y < rows; y += 1) for (let x = 0; x < columns; x += 1) {
      if (!revealedAt(map, x, y)) continue
      if (x < minX) minX = x
      if (x > maxX) maxX = x
      if (y < minY) minY = y
      if (y > maxY) maxY = y
    }
    if (maxX < minX) return
    const frame = frameRef.current
    const scroll = frame?.closest('.map-scroll') as HTMLElement | null | undefined
    const viewport = scroll?.parentElement
    if (!frame || !scroll || !viewport) return
    const view = viewport.getBoundingClientRect()
    // При переезде ResizeObserver ещё может хранить размер клетки прежней карты.
    const cell = frame.clientWidth / columns
    if (!view.width || !view.height || !cell) return
    framedCameras.add(cameraKey)
    // Над полем висит шапка сцены, а в бою — лента инициативы.
    const covered = [...document.querySelectorAll('.status-bar .scene-header, .status-bar .initiative-ribbon')]
      .map((overlay) => overlay.getBoundingClientRect())
      .filter((box) => box.width > 0 && box.right > view.left && box.left < view.right)
      .reduce((edge, box) => Math.max(edge, box.bottom - view.top), 0)
    // На ноутбуке даже свёрнутая шапка может занимать две трети поля.
    const top = Math.min(covered, Math.max(0, view.height - 96))
    const freeHeight = view.height - top
    const wide = (maxX - minX + 1) * cell
    const tall = (maxY - minY + 1) * cell
    const fitted = Math.min(view.width * .94 / wide, freeHeight * .94 / tall)
    // Карту, которой не хватает десятой доли поля, не мельчим: край уйдёт за
    // рамку, зато клетки останутся крупными. Пределы — те же, что у колеса.
    const hero = animationActorsRef.current.find(actor => actor.id === focusActorId)
    // Если весь открытый участок помещается лишь в обзорном масштабе,
    // показываем окрестности героя. Общий план остаётся на отдельной кнопке.
    const closeUp = hero && fitted * cell < 24
    const nextZoom = Number(Math.max(fitted < .88 ? .65 : 1, Math.min(Math.max(3, 48 / Math.max(6, cell)), closeUp ? 24 / cell : fitted)).toFixed(2))
    const centre = () => {
      const transition = scroll.style.transition
      scroll.style.transition = 'none'
      const rect = (cellsRef.current ?? frame).getBoundingClientRect()
      scroll.style.transition = transition
      if (!rect.width || !rect.height) return
      const midX = rect.left + (closeUp ? hero.x + .5 : (minX + maxX + 1) / 2) * rect.width / columns
      const midY = rect.top + (closeUp ? hero.y + .5 : (minY + maxY + 1) / 2) * rect.height / rows
      const dx = view.left + view.width / 2 - midX
      const dy = view.top + top + freeHeight / 2 - midY
      if (Math.abs(dx) < 2 && Math.abs(dy) < 2) return
      setPan((current) => ({ x: Math.round(current.x + dx), y: Math.round(current.y + dy) }))
    }
    if (Math.abs(nextZoom - zoom) >= .02) {
      centreAfterZoom.current = centre
      setZoom(nextZoom)
    } else centre()
  }, [cameraKey, cellMeasured, revealedLayer])

  const activeByKey = useMemo(() => {
    const index = new Map<string, BoardCellNode>()
    for (const node of cells) index.set(`${node.x},${node.y}`, node)
    return index
  }, [cells])

  const startPan = (event: React.PointerEvent<HTMLDivElement>) => {
    // Клик и перетаскивание различаются порогом смещения, а не местом нажатия:
    // с клетки можно и уйти в ход (отпустили на месте — сработает click), и
    // повести карту (сдвинулись дальше 3 px — click подавляется suppressClick).
    // Прочие кнопки — фишки, двери, меню — перетаскивание не начинают: у них
    // нажатие значит действие, а не захват карты.
    const control = (event.target as HTMLElement).closest('button')
    if (event.button !== 0 || (control && !control.classList.contains('board-cell'))) return
    drag.current = { pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, startPanX: pan.x, startPanY: pan.y, moved: false }
    event.currentTarget.setPointerCapture(event.pointerId)
    setDragging(true)
  }
  const movePan = (event: React.PointerEvent<HTMLDivElement>) => {
    const position = cellFromPoint(event.clientX, event.clientY)
    const key = position ? `${position.x},${position.y}` : null
    if (key !== hovered.current) {
      hovered.current = key
      setHoverCell(position)
      onCellHover?.(position)
    }
    if (!drag.current || drag.current.pointerId !== event.pointerId) return
    event.preventDefault()
    const deltaX = event.clientX - drag.current.startX
    const deltaY = event.clientY - drag.current.startY
    if (Math.hypot(deltaX, deltaY) > 3) { drag.current.moved = true; lastUserPanAt.current = performance.now() }
    setPan({ x: drag.current.startPanX + deltaX, y: drag.current.startPanY + deltaY })
  }
  const stopPan = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!drag.current || drag.current.pointerId !== event.pointerId) return
    suppressClick.current = drag.current.moved
    if (drag.current.moved) window.setTimeout(() => { suppressClick.current = false }, 0)
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
    drag.current = null
    setDragging(false)
  }
  const zoomWithWheel = (event: React.WheelEvent<HTMLDivElement>) => {
    if (event.ctrlKey || (wheelZoomRequiresAltKey && !event.altKey)) return
    event.preventDefault()
    const direction = Math.sign(event.deltaY)
    if (!direction) return
    lastUserPanAt.current = performance.now()
    // Даже карта 96×64 должна приближаться до различимых клеток и фишек.
    const maximumZoom = Math.max(3, 48 / Math.max(6, cellPixels))
    setZoom((value) => Math.max(.65, Math.min(maximumZoom, Number((value - direction * .12).toFixed(2)))))
  }
  const leaveBoard = () => {
    if (hovered.current === null) return
    hovered.current = null
    setHoverCell(null)
    onCellHover?.(null)
  }

  // Узел-щуп существует только под указателем и только там, где подсказка есть,
  // а собственного узла у клетки нет.
  const hoverKey = hoverCell ? `${hoverCell.x},${hoverCell.y}` : ''
  // Точная высота — только под курсором: доска показывает рельеф линиями,
  // а число нужно, когда игрок прицеливается или прикидывает подъём.
  const hoverTerrain = hoverCell && map ? cellAt(map, hoverCell.x, hoverCell.y) : null
  const hoverElevation = hoverTerrain?.revealed && hoverTerrain.elevation !== 0 ? hoverTerrain.elevation : null
  const hoverHint = hoverCell && !activeByKey.has(hoverKey) ? cellHints?.get(hoverKey) : undefined
  /*
   * «Сюда не дойти» рисуется ровно на одной клетке — той, что под указателем.
   * Раньше это был сплошной слой холста по всем недостижимым клеткам, и карта
   * скрывалась под ковром красных крестов. Признак приходит с клеткой, а
   * выбирает клетку наведение, которое и так живёт внутри доски: поднимать его
   * в состояние экрана нельзя — каждое движение мыши пересобирало бы весь
   * боевой слой.
   */
  const blockedHoverKey = hoverCell && (hoverHint?.blocked || activeByKey.get(hoverKey)?.blocked) ? hoverKey : ''

  /** Клавиатура: стрелки ведут фокус по активным клеткам, а не по всем. */
  const moveFocus = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const deltas: Record<string, [number, number]> = {
      ArrowRight: [1, 0], ArrowLeft: [-1, 0], ArrowDown: [0, 1], ArrowUp: [0, -1],
    }
    const delta = deltas[event.key]
    if (!delta) return
    const focused = (document.activeElement as HTMLElement | null)?.closest('.board-cell') as HTMLElement | null
    const origin = focused?.dataset.cell?.split(',').map(Number)
    const from = origin && origin.length === 2 && Number.isFinite(origin[0])
      ? { x: origin[0], y: origin[1] }
      : cells[0] ? { x: cells[0].x - delta[0], y: cells[0].y - delta[1] } : null
    if (!from) return
    const forward = cells.filter((node) => (
      node.interactive
      && (delta[0] ? Math.sign(node.x - from.x) === delta[0] : node.x === from.x)
      && (delta[1] ? Math.sign(node.y - from.y) === delta[1] : node.y === from.y)
    ))
    const next = forward.sort((left, right) => (
      (Math.abs(left.x - from.x) + Math.abs(left.y - from.y)) - (Math.abs(right.x - from.x) + Math.abs(right.y - from.y))
    ))[0]
    if (!next) return
    event.preventDefault()
    const element = frameRef.current?.querySelector<HTMLElement>(`.board-cell[data-cell="${next.x},${next.y}"]`)
    element?.focus()
  }

  return (
    <div
      className={'map-scroll tactical-scroll ' + (dragging ? 'dragging' : '')}
      data-overview={cellPixels * zoom < 24 ? 'true' : undefined}
      data-compact-cells={cellPixels * zoom < 38 ? 'true' : undefined}
      data-catalog-revision={modelCatalogRevision}
      data-model-atlas-ready={modelPropAtlas ? 'true' : 'false'}
      data-style-model-atlas-ready={styleModelPropAtlas ? 'true' : 'false'}
      style={{
        transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
        '--counter-scale': 1 / zoom,
      } as React.CSSProperties}
      onPointerDown={startPan}
      onPointerMove={movePan}
      onPointerUp={stopPan}
      onPointerCancel={stopPan}
      onPointerLeave={leaveBoard}
      onContextMenu={onCancelAiming ? (event) => { event.preventDefault(); onCancelAiming() } : undefined}
      onWheel={zoomWithWheel}
      onDoubleClick={() => { setPan({ x: 0, y: 0 }); setZoom(1) }}
      onKeyDown={moveFocus}
      onClickCapture={(event) => {
        if (animationsEnabled !== false && activeAnimationRef.current) {
          skipAnimations()
          const emptyCell = passClickThroughAnimation
            && !(event.target as HTMLElement).closest('button:not(.board-cell), [role="button"], .map-token')
          if (!emptyCell) {
            event.preventDefault()
            event.stopPropagation()
            return
          }
        }
        if (suppressClick.current) {
          // Конец перетаскивания. Одного `return` мало: флаг уже сброшен, и
          // bubble-обработчик ниже принял бы этот же click за ход в клетку,
          // над которой отпустили кнопку.
          suppressClick.current = false
          event.preventDefault()
          event.stopPropagation()
          return
        }
        if (!(event.target as HTMLElement).closest('.map-token, .neutral-token-menu, .scene-object-hotspot, .scene-object-menu')) onBackgroundActivate?.()
      }}
      onClick={(event) => {
        // Клик по холсту переводится в координату клетки арифметикой, а не
        // поиском DOM-узла: пустая клетка узла не имеет.
        if (suppressClick.current || (event.target as HTMLElement).closest('button')) return
        const position = cellFromPoint(event.clientX, event.clientY)
        if (!position) return
        activeByKey.get(`${position.x},${position.y}`)?.onActivate?.()
      }}
      role="group"
      aria-label={ariaLabel}
    >
      <div
        ref={frameRef}
        data-sound="none"
        className={`board-frame ${irregular ? 'irregular' : ''} ${levelShift ? `level-change-${levelShift}` : ''}`}
        data-animation-playing={animationsEnabled !== false && Boolean(activeAnimation || animationQueue.length)}
        style={{ '--board-columns': columns, '--board-rows': rows, width: `calc(var(--cell) * ${columns})`, height: `calc(var(--cell) * ${rows})` } as React.CSSProperties}
      >
        <canvas ref={canvasRef} className={lighting && nighttime ? 'board-canvas night' : 'board-canvas'} aria-hidden="true" />
        {decoration}
        {movePreview && <MovePreviewLayer preview={movePreview} columns={columns} rows={rows} />}
        <div
          ref={cellsRef}
          className="board-cells"
          style={{
            gridTemplateColumns: `repeat(${columns}, var(--cell))`,
            gridTemplateRows: `repeat(${rows}, var(--cell))`,
          }}
        >
          {cells.map((node) => {
            const CellElement: 'button' | 'div' = node.interactive ? 'button' : 'div'
            const blockedNow = blockedHoverKey !== '' && blockedHoverKey === `${node.x},${node.y}`
            return (
              <CellElement
                key={`${node.x}-${node.y}`}
                type={node.interactive ? 'button' : undefined}
                className={`board-cell ${node.interactive ? 'interactive' : ''} ${blockedNow ? 'move-unavailable' : ''} ${node.className}`}
                style={{ gridColumn: node.x + 1, gridRow: node.y + 1 }}
                data-cell={`${node.x},${node.y}`}
                aria-label={node.ariaLabel}
                title={node.title}
                onPointerEnter={node.onPointerEnter}
                onPointerLeave={node.onPointerLeave}
                onFocus={node.onPointerEnter}
                onBlur={node.onPointerLeave}
                onClick={(event) => {
                  if (!node.interactive) return
                  event.stopPropagation()
                  // Клик после перетаскивания карты — это конец жеста, а не ход.
                  if (suppressClick.current) return
                  node.onActivate?.()
                }}
                onKeyDown={(event) => {
                  if (!node.interactive || (event.key !== 'Enter' && event.key !== ' ')) return
                  event.preventDefault()
                  event.stopPropagation()
                  if (!event.repeat) node.onActivate?.()
                }}
              >
                {blockedNow && <i className="cell-block-mark" aria-hidden="true" />}
                {node.children}
              </CellElement>
            )
          })}
          {hoverCell && hoverElevation !== null && (
            <div
              key={`elevation-${hoverKey}`}
              className="cell-elevation-tip"
              style={{ gridColumn: hoverCell.x + 1, gridRow: hoverCell.y + 1 }}
              aria-hidden="true"
            >
              <span>{hoverElevation > 0 ? '▲' : '▼'}</span>{hoverElevation > 0 ? '+' : '−'}{Math.abs(hoverElevation)} фт
            </div>
          )}
          {hoverCell && hoverHint && (
            <div
              key={`hint-${hoverKey}`}
              className={`board-cell hover-probe ${hoverHint.blocked ? 'move-unavailable' : ''}`}
              style={{ gridColumn: hoverCell.x + 1, gridRow: hoverCell.y + 1 }}
              data-cell={hoverKey}
              aria-label={hoverHint.ariaLabel}
              title={hoverHint.title}
            >
              {hoverHint.blocked && <i className="cell-block-mark" aria-hidden="true" />}
            </div>
          )}
        </div>
        <div
          className="board-hotspots"
          style={{
            gridTemplateColumns: `repeat(${columns}, var(--cell))`,
            gridTemplateRows: `repeat(${rows}, var(--cell))`,
          }}
        >
          {cells.filter((node) => node.hotspot).map((node) => (
            <div
              key={`hotspot-${node.x}-${node.y}`}
              className="board-hotspot-cell"
              style={{ gridColumn: node.x + 1, gridRow: node.y + 1 }}
            >
              {node.hotspot}
            </div>
          ))}
        </div>
        <canvas ref={effectsCanvasRef} className="board-effects-canvas" aria-hidden="true" />
        {movePreview && <MovePreviewMarks preview={movePreview} columns={columns} />}
        {targetHint && <span className={`board-target-hint ${targetHint.tone}`} role="status" style={{
          // Текстовый прицел не должен уезжать за край доски, когда центр
          // области выбран у первой или последней клетки. Ширина подсказки
          // ограничена 220px в tactical-board.css, поэтому оставляем по 110px
          // запаса с каждой стороны и сохраняем центр в обычном случае.
          left: `clamp(110px, calc(var(--cell) * ${targetHint.point.x + (targetHint.anchor === 'grid-intersection' ? 0 : .5)}), calc(100% - 110px))`,
          top: `calc(var(--cell) * ${targetHint.point.y + (targetHint.anchor === 'grid-intersection' ? 0 : 1)})`,
        }}>{targetHint.text}</span>}
        {animationsEnabled !== false && activeAnimation && (
          <button
            type="button"
            className="board-animation-skip"
            onClick={(event) => { event.stopPropagation(); skipAnimations() }}
            aria-label="Пропустить боевые анимации"
          >
            Пропустить
          </button>
        )}
      </div>
    </div>
  )
}
