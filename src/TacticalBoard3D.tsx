import { createAlarmBell } from './alarmBell'
import { guardYaw, paintSight, sightTiles } from './stealth-sight'
import { markGuides, paintGuides, visibleGuides } from './combat-guides'
import { PartyMarker, useBoardSurvey } from './BoardSurveyOverlay'
import { Maximize } from 'lucide-react'
import { createCombatFloatingResults } from './combat-floating-result'
import { Children, Fragment, isValidElement, useEffect, useRef, useState, type ReactNode } from 'react'
import * as THREE from 'three'
import { createBoardSpellAim } from './board3d-spell-aim'
import { attachTelekinesis } from './board3d-telekinesis'
import { canPickFigure, exactAnchor, metricStep, onBoard, paintCombatPath, SCENE_UNIT_METERS, toCombatPoint } from './board3d-metric'
import type { CombatPoint } from './world-combat-measures'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import type { BoardAnimationActor, TacticalBoardProps } from './TacticalBoard'
import { actorFootprintSize, actorPresentationCenter, actorPresentationSize, boardCameraKey } from './tactical-ui'
import { cellAt, passableAt, revealedAt } from './tactical-map-client'
import { DEFAULT_BOARD_PALETTE, boardPaletteFrom, drawBoardEffects, drawBoardOverlay, visiblePropsOnBoard, type BoardScene } from './board-render'
import { moveDifficultPath, moveReachFill, moveReachOutline, moveRoutePath } from './move-preview'
import { createBoardSwings } from './board3d-swings'
import { cameraFollowAllowed, catchUpDurationMs, moveRoutePoints, moveStepFrame, walkerNearFrameEdge } from './move-steps'
import { visibleGroundItems } from './ground-items'
import { createGroundItems } from './ground-item-visuals'
import { createThrowAim, jumpFrame, throwFrame } from './throw-motion'
import { COMBAT_ANIMATION_BATCH_BUDGET_MS, COMBAT_ANIMATION_QUEUE_LIMIT, combatAnimationCuesFromBattleLog, combatAnimationCuesFromEvents, combatAnimationUsesReducedMotion, fitCombatAnimationBudget, shouldDeferDefeat, attackOutcome, strikeImpactProgress, strikeUsesProjectile, type CombatAnimationCue, type SpellAnimationCue } from './combat-animation'
import { combatFocusActor, createFigurePlacement, crawlStroke, figureHitDistance, onFloor, proneFrame, strikeFrame, withProjectedFalls } from './board3d-combat'
import { createIllusionVisuals } from './illusion-visuals'
import { createScoutVisuals } from './scout-visuals'
import { createSpellEffectRenderer, isSpellAnimationCue, persistentSpellLayers, systemPrefersReducedMotion, type SpellEffectActor, type SpellEffectRenderInput } from './spell-effects'
import { createCombatEffect3D } from './board3d-effects'
import { combatRestPose } from './astohan-combat-poses'
import { createAudience } from './astohan-audience'
import { createResidentLayer } from './board3d-residents'
import { councilFacing, councilSeats, councilTable } from './astohan-council'
import { sitAtCouncil } from './resident-motion'
import { combatCastFrame, combatDodgeReaction, combatHitReaction, teleportFigureFrame } from './astohan-combat-motion'
import { createCombatMarker } from './astohan-combat-markers'
import { createPersistentSpellEffect3D, createSpellEffect3D } from './board3d-spell-effects'
import { createBurningGround3D } from './board3d-terrain-marks'
import { BOARD3D_WALL_HEIGHT, createBoard3DScene, nearestPropPickTarget } from './board3d-scene'
import { combatAudioSpatialFromScreen } from './combat-audio'
import { stepAudioKeyForCell } from './action-audio'
import type { Board3DRoofMode } from './board3d-roofs'
import { boardCameraFitZoom, shouldInitialFitBoardCamera } from './board3d-camera'
import { createBoardWalk, keyboardCaptured } from './board3d-walk'
import { walkPosition, walkKey, WALK_SPEED } from './exploration-walk'
import { createTerrainSurfaceGeometry, terrainHeightAt, visibleTerrainHeightRange } from './board3d-terrain'
import { actorFigureHeight, createActorModel, createProceduralActorModel, getModelAssetDiagnostics, loadActorModelManifest, availableActorModels, resolveModelProfile, DEFAULT_ACTOR_MODEL_MANIFEST, type ActorModel, type ActorModelManifest, type ActorPose } from './actor-models'
import { LEGACY_CATALOG_REVISION } from './prop-model-catalog'
import { createPropTemplateCache } from './prop-model-assets'
import { mapSignaturesFor } from './board3d-scene-signature'
import { BOARD3D_QUALITY, board3DQuality, cueForQuality, type Board3DQuality } from './board3d-quality'
import type { BoardBackdropStyle } from './board3d-distant-terrain'
import { BOARD3D_LIGHTING, boardDarkness, lightingForDarkness, boardEffectLights, createBoardBackdropTexture, createBoardEnvironment, createBoardRenderPipeline, createFigureContacts, dungeonBackdrop, fitSunShadow, tiltShiftStrength } from './board3d-graphics'
import { surroundingsBackdrop } from './board3d-surroundings'
import { themeSolidKind } from './board3d-landscape'
import type { TacticalMap } from './types'
import type { PersistentSpellEffect } from './spell-effects'
import { paceCombatCuesPerActor, unseenBattleLogSuffix } from './combat-readability'

type Props = TacticalBoardProps & {
  onUnavailable: (message: string) => void
  onRetry?: () => void
  /** Управление кадром отдельного стенда. У игровой доски этого параметра нет. */
  lab?: {
    revision: number
    figurePose?: { pose: ActorPose; progress: number }
    cueProgress?: number
    benchmark?: boolean
    continuous?: boolean
    effectOff?: boolean
    viewOffset?: { x: number; y: number; width: number; height: number }
    projectedPoses?: boolean
    activeActorId?: string
  }
}
function isLiveArena(props: Props) {
  return !props.lab && props.themeKey === 'combat-lab' && !!props.freeCombat && props.viewResetKey === undefined
}

type CameraState = { position: THREE.Vector3; target: THREE.Vector3; zoom: number; fitZoom?: number }
const cameras = new Map<string, CameraState>()
const FPS_STORAGE_KEY = 'skazanie-3d-fps'
const QUALITY_STORAGE_KEY = 'skazanie-3d-quality'
/** Медиана кадра дольше этого (меньше ~24 кадров) — повод снизить качество. */
const AUTO_QUALITY_FRAME_MS = 42
const ROOF_STORAGE_KEY = 'skazanie-3d-roofs'
const BACKDROP_STORAGE_KEY = 'skazanie-3d-backdrop'

function roofModeValue(value: unknown): Board3DRoofMode {
  // По умолчанию — без крыши, как в наборных диорамах: каркас среза
  // перечёркивал зал балками. Выбранный игроком режим сохраняется.
  return value === 'full' || value === 'cutaway' ? value : 'hidden'
}

function backdropStyleValue(value: unknown): BoardBackdropStyle {
  return value === 'atlas' || value === 'classic' ? value : 'landscape'
}

function hasBoardContent(children: ReactNode): boolean {
  if (children == null) return false
  return Children.toArray(children).some((child) => isValidElement<{ children?: ReactNode }>(child) && child.type === Fragment
    ? hasBoardContent(child.props.children)
    : child !== '')
}

type TargetPreviewCell = { x: number; y: number; className: string }

/** Только временная область прицеливания; дальность и постоянные эффекты сюда не попадают. */
export function targetPreviewCells(cells: readonly TargetPreviewCell[]) {
  return cells.filter((cell) => {
    const classes = cell.className.split(/\s+/u)
    return classes.includes('blast-area') && classes.includes('spell-preview-cell')
  })
}

type NameplateRect = { left: number; right: number; top: number; bottom: number; priority: number }

/** Сохраняет место важных подписей и разводит соседние по вертикали. */
export function nameplateShifts(rects: readonly NameplateRect[], height: number) {
  const gap = 3
  const placed: NameplateRect[] = []
  const shifts = rects.map(() => 0)
  for (const { rect, index } of rects.map((rect, index) => ({ rect, index })).sort((a, b) => b.rect.priority - a.rect.priority)) {
    const neighbours = placed.filter((other) => other.left < rect.right + gap && rect.left < other.right + gap)
    const shift = [0, ...neighbours.flatMap((other) => [other.top - gap - rect.bottom, other.bottom + gap - rect.top])]
      .sort((a, b) => Math.abs(a) - Math.abs(b))
      .find((dy) => (dy === 0 || (rect.top + dy >= 0 && rect.bottom + dy <= height))
        && neighbours.every((other) => rect.bottom + dy + gap <= other.top || other.bottom + gap <= rect.top + dy)) ?? 0
    shifts[index] = shift
    placed.push({ ...rect, top: rect.top + shift, bottom: rect.bottom + shift })
  }
  return shifts
}

type Runtime = {
  leaveWalk: () => void
  replayAudience: () => void
  sync: () => void
  refresh: () => void
  skip: () => void
  reset: () => void
  turn: (angle: number) => void
  zoom: (factor: number) => void
  /** Сдвинуть камеру так, чтобы клетка оказалась в центре (мини-карта). С
   *  `onlyIfHidden` — только если клетка ушла из кадра (камера за героем). */
  focus: (x: number, y: number, onlyIfHidden?: boolean, turnStart?: boolean) => void
}

function readModels(key: string): Record<string, string> {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? '{}')
    return value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).filter(([id, model]) => id.length < 200 && typeof model === 'string' && model.length < 120)) as Record<string, string>
      : {}
  } catch { return {} }
}

/**
 * Поза исполнителя реплики. `null` — реплика не двигает фигурку: промах
 * заклинанием, лечение и объявленное состояние («Ярость», «Уклонение») не
 * должны выглядеть как вздрагивание от удара.
 */
// На основной доске статическую фигуру ставит подтверждённая область.
export function usesProjectedFigure(cue: CombatAnimationCue, effects: TacticalBoardProps['persistentSpellEffects']) {
  if (cue.kind !== 'burst' || cue.spellId !== 'guardian-of-faith' || !cue.center) return false
  const { x, y } = cue.center
  return Boolean(effects?.some(effect => effect.kind === 'area' && effect.spellId === cue.spellId
    && effect.center?.x === x && effect.center.y === y))
}

export function poseForCue(cue: CombatAnimationCue, fallen: ActorPose = 'death'): ActorPose | null {
  if (cue.kind === 'move') return 'walk'
  if (cue.kind === 'strike') return strikeUsesProjectile(cue) ? 'ranged-attack' : 'attack'
  if (cue.kind === 'death') return fallen
  if (cue.kind === 'impact') return cue.tone === 'damage' ? 'hit' : null
  if (cue.kind === 'condition') {
    if (cue.condition === 'dead') return 'death'
    if (cue.condition === 'unconscious') return 'unconscious'
    if (cue.condition === 'surrendered') return 'surrendered'
    if (cue.condition === 'fled') return 'fled'
    if (cue.condition === 'prone') return 'prone'
    return null
  }
  return isSpellAnimationCue(cue) && combatCastFrame(cue, 0).poseProgress != null ? 'cast' : null
}

/** При сниженном движении у заклинания остаётся один объёмный кадр без вспышки. */
export function shouldCreateSpellEffect3D(animationsEnabled: boolean | undefined, reducedMotion: boolean, projectedFigure: boolean, spell = false) {
  return animationsEnabled !== false && (!reducedMotion || spell) && !projectedFigure
}

/** Половой слой остаётся общим с 2D: reduced или отсутствие native держит подпись. */
export function spellFloorRenderInput(
  cue: SpellAnimationCue,
  progress: number,
  actors: readonly SpellEffectActor[],
  reducedMotion: boolean,
  hasNative: boolean,
): SpellEffectRenderInput & { signature?: boolean } {
  return {
    cue,
    progress,
    actors,
    reducedMotion,
    detail: cue.detail ?? 'full',
    signature: reducedMotion || !hasNative,
  }
}

/** Damage never lifts a figure which is already in a resting combat pose. */
export function shouldApplyHitPose(restPose: ActorPose | undefined) {
  return restPose === 'idle'
}

export function suppressBoardCueVisuals(
  active: { visualsSuppressed?: boolean },
  animationsEnabled: boolean | undefined,
  clear: () => void,
) {
  if (active.visualsSuppressed) return true
  if (animationsEnabled !== false) return false
  active.visualsSuppressed = true
  clear()
  return true
}

export function impactOriginForCue(
  cue: Extract<CombatAnimationCue, { kind: 'impact' }>,
  map: TacticalMap | null | undefined,
  source: BoardAnimationActor | undefined,
  sourceVisible: boolean,
) {
  if (!cue.from || !map || !revealedAt(map, Math.floor(cue.from.x), Math.floor(cue.from.y))) return undefined
  if (cue.fromIsAreaCenter) return { x: cue.from.x + .5, y: cue.from.y + .5 }
  if (source && sourceVisible) return actorPresentationCenter(map, source, cue.from)
  return { x: cue.from.x + .5, y: cue.from.y + .5 }
}

export function shouldContinueBoard3DAnimation(input: {
  fpsEnabled: boolean
  active: boolean
  pending: number
  cameraGoal: boolean
  shakeUntil: number
  now: number
  labBenchmark: boolean
}) {
  return input.fpsEnabled || input.active || input.pending > 0 || input.cameraGoal
    || input.shakeUntil > input.now || input.labBenchmark
}

type MoveCue = Extract<CombatAnimationCue, { kind: 'move' }>

/**
 * Маршрут анимации шага. Сервер кладёт конечную клетку последней в `path`, а
 * стартовую не кладёт; повтор `to` давал пустой последний отрезок, и фигурка
 * приходила раньше и стояла в позе ходьбы. Соседние дубли схлопываются.
 */
export function moveRoute(cue: Pick<MoveCue, 'from' | 'to' | 'path'>): Array<{ x: number; y: number }> {
  return moveRoutePoints(cue)
}

/** Шагов цикла ходьбы на клетку: клип не растягивается на весь путь. */
const WALK_CYCLES_PER_CELL = .5

/**
 * Клетка, в которой фигурка должна стоять, пока её ход ещё в очереди. Снимок
 * уже знает конечную позицию, но показывать её до анимации нельзя: фигурка
 * сначала стояла бы у цели, а потом «отпрыгивала» к старту и шла заново.
 */
export function queuedStartCell(actorId: string, cues: readonly (CombatAnimationCue | undefined)[]): { x: number; y: number } | null {
  for (const cue of cues) {
    if (!cue || !('actorId' in cue) || cue.actorId !== actorId) continue
    if (cue.kind === 'move') return cue.from
    if (cue.kind === 'channel' && cue.channelType === 'teleport' && cue.from) return cue.from
  }
  return null
}

function shortestAngle(from: number, to: number): number {
  return Math.atan2(Math.sin(to - from), Math.cos(to - from))
}

/** Для атаки берётся экипировка на момент события, затем возвращается текущая. */
function applyStrikeAppearance(model: ActorModel, cue: Extract<CombatAnimationCue, { kind: 'strike' }>): void {
  if (cue.loadout !== undefined) model.setAppearance({
    version: 2,
    profile: model.profile === 'elder-tree' || model.profile === 'ghost-maid' ? 'beast' : model.profile,
    equipment: cue.equipment ?? 'unknown',
    loadout: cue.loadout,
  })
  else if (cue.equipment !== undefined) model.setEquipment(cue.equipment)
}

function cueActsOnActor(cue: CombatAnimationCue | undefined, actorId: string): boolean {
  if (!cue) return false
  if ('actorId' in cue && cue.actorId === actorId) return true
  if ((cue.kind === 'condition' || cue.kind === 'move') && cue.sourceActorId === actorId) return true
  return (cue.kind === 'death' || cue.kind === 'condition' || cue.kind === 'impact' || cue.kind === 'strike'
    || (cue.kind === 'channel' && cue.channelType === 'summon')) && cue.targetId === actorId
}

/** Подошва стоит на верхней раскрытой клетке занимаемой площади. */
function actorGround(map: TacticalMap | null | undefined, actor: BoardAnimationActor, anchor: { x: number; y: number } = actor): number {
  const side = actorPresentationSize(map, actor, anchor)
  let height = terrainHeightAt(map ?? null, anchor.x, anchor.y)
  for (let y = 0; y < side; y++) for (let x = 0; x < side; x++) {
    height = Math.max(height, terrainHeightAt(map ?? null, anchor.x + x, anchor.y + y))
  }
  return height + (actor.altitudeFeet ?? 0) / 5
}

/** Только представление. Обработчики клеток и целей принадлежат общему DungeonMap. */
export default function TacticalBoard3D(props: Props) {
  const host = useRef<HTMLDivElement>(null)
  const tools = useBoardSurvey(props.map, props.campaignId, props.suspended ? undefined : props.survey)
  const surveyTools = useRef(tools)
  surveyTools.current = tools
  const marker = useRef<HTMLSpanElement>(null)
  const aimCursor = useRef<HTMLSpanElement>(null)
  const targetHintElement = useRef<HTMLSpanElement>(null)
  const moveLabelElement = useRef<HTMLSpanElement>(null)
  const moveRiskElement = useRef<HTMLSpanElement>(null)
  const runtime = useRef<Runtime | null>(null)
  const latest = useRef(props)
  latest.current = props
  const modelStorageKey = `skazanie-3d-models:${props.campaignId ?? ''}`
  const [models, setModels] = useState(() => readModels(modelStorageKey))
  const [catalog, setCatalog] = useState<ActorModelManifest>(DEFAULT_ACTOR_MODEL_MANIFEST)
  const [quality, setQuality] = useState<Board3DQuality>(() => {
    if (props.lab) return 'balanced'
    try { return board3DQuality(localStorage.getItem(QUALITY_STORAGE_KEY)) } catch { return 'balanced' }
  })
  const [roofMode, setRoofMode] = useState<Board3DRoofMode>(() => {
    try { return roofModeValue(localStorage.getItem(ROOF_STORAGE_KEY)) } catch { return 'hidden' }
  })
  const [backdropStyle, setBackdropStyle] = useState<BoardBackdropStyle>(() => {
    try { return backdropStyleValue(localStorage.getItem(BACKDROP_STORAGE_KEY)) } catch { return 'landscape' }
  })
  // Автоснижение качества: только пока игрок сам его не выбирал. Большая
  // нарисованная карта на «Обычном» тяжела для встроенной видеокарты
  // (Митглайд 84×70: ~12 кадров на Iris Xe против ~56 на «Экономном»).
  const autoQuality = useRef((() => { try { return !props.lab && localStorage.getItem(QUALITY_STORAGE_KEY) === null } catch { return false } })())
  const [qualityNote, setQualityNote] = useState('')
  const lowerQuality = useRef<(next: Board3DQuality) => void>(() => {})
  lowerQuality.current = (next) => {
    setQuality(next)
    setQualityNote(`Качество снижено до «${BOARD3D_QUALITY[next].label}»: кадров мало. Можно вернуть в меню качества.`)
  }
  const settings = useRef({ models, catalog, quality, roofMode, backdropStyle })
  settings.current = { models, catalog, quality, roofMode, backdropStyle }
  const [playing, setPlaying] = useState(false)
  const [modelActor, setModelActor] = useState('')
  const [modelWarning, setModelWarning] = useState('')
  const [showFps, setShowFps] = useState(() => {
    try { return localStorage.getItem(FPS_STORAGE_KEY) === 'true' } catch { return false }
  })
  const fpsOutput = useRef<HTMLOutputElement>(null)
  const residentLine = useRef<HTMLSpanElement>(null)
  const fpsEnabled = useRef(showFps)
  fpsEnabled.current = showFps
  const cameraKey = boardCameraKey(props.map?.locationId, props.levelIndex ?? 0, props.campaignId ?? '')
  const actors = (props.animationActors ?? []).filter((actor) =>
    (props.lab || actor.kind !== 'hero') && props.map && revealedAt(props.map, actor.x, actor.y))
  const discoverable = props.map && props.walk && !props.walk.combat && props.onPropActivate
    ? visiblePropsOnBoard(props.map).filter(prop => prop.interactive || props.archiveAvailable && prop.id === 'east-books') : []
  const selectedModelActor = actors.some((actor) => actor.id === modelActor) ? modelActor : actors[0]?.id ?? ''

  useEffect(() => { setModels(readModels(modelStorageKey)) }, [modelStorageKey])
  useEffect(() => {
    runtime.current?.refresh()
    if (!showFps || !fpsOutput.current) return
    const value = host.current?.querySelector<HTMLCanvasElement>('.board3d-canvas')?.dataset.fps
    fpsOutput.current.textContent = value ? `${Math.round(Number(value))} FPS` : '— FPS'
  }, [showFps])
  useEffect(() => {
    let disposed = false
    void loadActorModelManifest()
      .catch((error) => {
        // Тяжёлая первая сборка карты может задержать ответ на запрос каталога.
        // Повторяем один раз, пока доска ещё открыта.
        if (disposed) throw error
        return loadActorModelManifest()
      })
      .then((value) => { if (!disposed) setCatalog(value) })
      .catch(() => {
        if (!disposed) setModelWarning('Каталог моделей недоступен. Используются встроенные фигурки.')
      })
    return () => { disposed = true }
  }, [])

  useEffect(() => {
    if (!host.current || !latest.current.map) return
    const element = host.current
    const sceneAbort = new AbortController()
    let disposed = false
    let frameId = 0
    let previousTime = 0
    let labelsDirty = true
    let measuredFrames = 0, measuredSince = performance.now(), measuredRenderMs = 0
    let renderedFrames = 0
    let renderSamples: number[] = [], frameSamples: number[] = []
    let renderer: THREE.WebGLRenderer
    try {
      const canvas = document.createElement('canvas')
      canvas.className = 'board3d-canvas'
      const context = canvas.getContext('webgl2', { antialias: true, alpha: false, powerPreference: 'high-performance' })
      if (!context) {
        latest.current.onUnavailable('Браузер не смог включить 3D-графику. Для карты нужен WebGL 2. Проверьте аппаратное ускорение в браузере или откройте игру в браузере с поддержкой WebGL 2.')
        return
      }
      renderer = new THREE.WebGLRenderer({ canvas, context })
    } catch {
      latest.current.onUnavailable('Браузер не смог включить 3D-графику.')
      return
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, BOARD3D_QUALITY[settings.current.quality].maxDpr))
    renderer.shadowMap.enabled = true
    renderer.shadowMap.type = THREE.PCFShadowMap
    renderer.toneMapping = THREE.ACESFilmicToneMapping
    renderer.toneMappingExposure = BOARD3D_LIGHTING.exposure
    // Постобработка вызывает render несколько раз за кадр; счётчики draw calls
    // сбрасывает конвейер в начале кадра, а не каждый проход.
    renderer.info.autoReset = false
    const gl = renderer.getContext()
    const debugRenderer = gl.getExtension('WEBGL_debug_renderer_info')
    renderer.domElement.dataset.gpu = String(gl.getParameter(debugRenderer?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER))
    renderer.domElement.tabIndex = 0
    renderer.domElement.setAttribute('aria-label', 'Поле боя 3D. Стрелки выбирают место, Enter подтверждает.')
    renderer.domElement.setAttribute('aria-description', 'Плюс и минус меняют масштаб. Shift со стрелками влево и вправо поворачивает камеру. Home показывает всю карту, End возвращает к герою.')
    element.prepend(renderer.domElement)
    const scene = new THREE.Scene()
    const illusionVisuals = createIllusionVisuals(scene)
    const scoutVisuals = createScoutVisuals(scene)
    const persistentSpellVisuals = new Map<string, { signature: string; effect: ReturnType<typeof createPersistentSpellEffect3D> }>()
    let persistentVisualMap: TacticalMap | null = null
    // Горящая земля (следы стихий): пламя пересобирается, когда меняется набор клеток.
    let burningGround: ReturnType<typeof createBurningGround3D> | null = null
    let burningGroundKey = ''
    const syncBurningGround = (map: TacticalMap) => {
      const cells = latest.current.burningGround ?? []
      const key = cells.length ? map.locationId + ':' + cells.map((cell) => cell.x + ',' + cell.y).join(';') : ''
      if (key === burningGroundKey) return
      burningGroundKey = key
      burningGround?.dispose()
      burningGround = cells.length ? createBurningGround3D(cells, map) : null
      if (burningGround) scene.add(burningGround.group)
    }
    let backdrop = createBoardBackdropTexture()
    let backdropKey = ''
    scene.background = backdrop ?? new THREE.Color('#191914')
    const environment = createBoardEnvironment(renderer)
    if (environment) {
      scene.environment = environment.texture
      scene.environmentIntensity = BOARD3D_LIGHTING.environmentIntensity
    }
    // Прицел — интерфейс поверх кадра: отдельная сцена не проходит через
    // тонмаппинг и постобработку.
    const uiScene = new THREE.Scene()
    const camera = new THREE.OrthographicCamera(-8, 8, 6, -6, .1, 500)
    const controls = new OrbitControls(camera, renderer.domElement)
    controls.mouseButtons.LEFT = THREE.MOUSE.PAN
    controls.mouseButtons.RIGHT = THREE.MOUSE.ROTATE
    controls.touches.ONE = THREE.TOUCH.PAN
    controls.touches.TWO = THREE.TOUCH.DOLLY_ROTATE
    controls.minPolarAngle = .22
    controls.maxPolarAngle = 1.16
    controls.minZoom = .05
    controls.maxZoom = 5
    /** Зум «вся карта в кадре» (`reset`): от него считается сила tilt-shift. */
    let fitZoom = 1
    controls.screenSpacePanning = false
    controls.enableDamping = false
    const saved = cameras.get(cameraKey)
    let initialCameraFit = Boolean(saved)
    const hemisphere = new THREE.HemisphereLight(BOARD3D_LIGHTING.hemisphere.sky, BOARD3D_LIGHTING.hemisphere.ground, BOARD3D_LIGHTING.hemisphere.intensity)
    const sun = new THREE.DirectionalLight(BOARD3D_LIGHTING.sun.color, BOARD3D_LIGHTING.sun.intensity)
    sun.position.set(-8, 18, 8)
    sun.castShadow = true
    sun.shadow.mapSize.set(2048, 2048)
    sun.shadow.camera.left = sun.shadow.camera.bottom = -22
    sun.shadow.camera.right = sun.shadow.camera.top = 22
    sun.shadow.camera.far = 90
    sun.shadow.normalBias = BOARD3D_LIGHTING.sun.normalBias
    sun.shadow.bias = BOARD3D_LIGHTING.sun.bias
    // В r186 PCF-тень мягкая по радиусу выборки (диск Фогеля).
    sun.shadow.radius = BOARD3D_LIGHTING.sun.shadowRadius
    scene.add(hemisphere, sun, sun.target)
    const pipeline = createBoardRenderPipeline(renderer, scene, uiScene, camera)
    let synced = latest.current
    const walk = createBoardWalk(renderer.domElement, () => latest.current.suspended ? undefined : latest.current.walk,
      () => synced !== latest.current || (latest.current.animationsEnabled !== false && Boolean(active || pending.length)), invalidate, cameraMoving)
    let viewCamera: THREE.Camera = camera

    const syncPersistentSpellVisuals = (map: TacticalMap) => {
      const projected = latest.current.persistentSpellEffects ?? []
      if (persistentVisualMap !== map) {
        for (const entry of persistentSpellVisuals.values()) entry.effect?.dispose()
        persistentSpellVisuals.clear()
        persistentVisualMap = map
      }
      const desired = new Map(projected
        .filter((effect) => {
          if (effect.kind !== 'area' || effect.spellId !== 'guardian-of-faith') return false
          const anchor = effect.center ?? effect.cells?.[0]
          return anchor && revealedAt(map, anchor.x, anchor.y)
        })
        .map((effect) => [effect.id, effect]))
      for (const [id, entry] of persistentSpellVisuals) {
        if (desired.has(id)) continue
        entry.effect?.dispose()
        persistentSpellVisuals.delete(id)
      }
      for (const [id, effect] of desired) {
        const signature = JSON.stringify(effect)
        const existing = persistentSpellVisuals.get(id)
        if (existing?.signature === signature && existing.effect) continue
        existing?.effect?.dispose()
        const visual = createPersistentSpellEffect3D(effect as PersistentSpellEffect, effectActors(), map)
        if (visual) {
          visual.update(.5)
          scene.add(visual.group)
        }
        persistentSpellVisuals.set(id, { signature, effect: visual })
      }
    }
    // Пул огней для вспышек эффектов живёт в сцене всегда: число источников
    // постоянно, и первая вспышка не пересобирает шейдеры всех материалов.
    const effectLights = [0, 1].map((index) => {
      const light = new THREE.PointLight('#ffffff', 0, 6, 2)
      light.name = `effect-light-${index}`
      light.castShadow = false
      scene.add(light)
      return light
    })
    const applyEffectLights = (group?: THREE.Object3D | null) => {
      const wanted = latest.current.lighting === false || BOARD3D_QUALITY[settings.current.quality].detail === 'minimal'
        ? [] : boardEffectLights(group?.userData.lights)
      effectLights.forEach((light, index) => {
        const next = wanted[index]
        if (!next) { light.intensity = 0; return }
        light.position.set(next.x, next.y, next.z)
        light.color.set(next.color)
        light.intensity = next.intensity * BOARD3D_LIGHTING.effectLightScale
        light.distance = next.distance
      })
    }
    const contacts = createFigureContacts()
    type ActorView = {
      contact: THREE.Mesh
      placement: ReturnType<typeof createFigurePlacement>
      root: THREE.Group; model: ActorModel; key: string; defeated: boolean; height: number;
      ring: THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial>; abort: AbortController; loading?: boolean; loadError?: string;
      altitude?: number
      climb?: { from: number; to: number; floor: number; start: number; duration: number; falling: boolean }
      plumb?: THREE.Line<THREE.BufferGeometry, THREE.LineBasicMaterial>
      walkTarget?: THREE.Vector3
      stand?: () => void
      stride?: number
      crouched?: boolean
      restPose?: ActorPose; activeTurn?: boolean; reactionX?: number; reactionZ?: number;
      marker?: { value: ReturnType<typeof createCombatMarker>; anchor: THREE.Group }
    }
    // Тающая крона над фигурками (`board3d-see-through`).
    const crownTarget = new THREE.Vector3()
    const crownTargets: Array<{ x: number; y: number; z: number; radius?: number }> = []
    const actorViews = new Map<string, ActorView>()
    const residents = createResidentLayer(actorViews)
    let residentTimer = 0
    let residentTick = false
    const audience = createAudience(renderer, scene, actorViews, invalidate)
    function labActorsReady() {
      return settings.current.catalog !== DEFAULT_ACTOR_MODEL_MANIFEST
        && [...actorViews.values()].every(({ loading, model }) => !loading && model.equipmentStatus !== 'loading')
    }
    let terrain: ReturnType<typeof createBoard3DScene> | null = null
    let retiredTerrain: ReturnType<typeof createBoard3DScene> | null = null
    let viewOffsetKey = ''
    let terrainSignature = ''
    let terrainStyle = ''
    let lastMap: TacticalMap | null = null
    // created/disposed — логические экземпляры карты, overlay и actor-view;
    // объём GPU читается отдельно через renderer.info.memory.
    const propTemplates = createPropTemplateCache()
    const floorSources = new Map<string, THREE.Texture['source']>()
    const diagnostics = { rebuilds: 0, rebuildReason: 'none', syncReason: 'none', prepMs: 0, created: 0, disposed: 0, referenceSame: 0, contentChanged: 0 }
    const publishModelDiagnostics = () => {
      const model = getModelAssetDiagnostics()
      renderer.domElement.dataset.modelFetches = String(model.fetches)
      renderer.domElement.dataset.modelCacheHits = String(model.cacheHits)
      renderer.domElement.dataset.modelParses = String(model.parses)
      renderer.domElement.dataset.modelCachedBytes = String(model.cachedBytes)
      renderer.domElement.dataset.modelEntries = String(model.entries)
      renderer.domElement.dataset.modelPending = String(model.pending)
    }
    const publishDiagnostics = (catalogRevision: string) => {
      renderer.domElement.dataset.rebuilds = String(diagnostics.rebuilds)
      renderer.domElement.dataset.rebuildReason = diagnostics.rebuildReason
      renderer.domElement.dataset.syncReason = diagnostics.syncReason
      renderer.domElement.dataset.prepMs = diagnostics.prepMs.toFixed(2)
      renderer.domElement.dataset.created = String(diagnostics.created)
      renderer.domElement.dataset.disposed = String(diagnostics.disposed)
      renderer.domElement.dataset.referenceSame = String(diagnostics.referenceSame)
      renderer.domElement.dataset.contentChanged = String(diagnostics.contentChanged)
      renderer.domElement.dataset.catalogRevision = catalogRevision
      renderer.domElement.dataset.locationId = latest.current.map?.locationId ?? ''
      publishModelDiagnostics()
    }
    let palette = DEFAULT_BOARD_PALETTE
    const trackedShadowTextures = new WeakSet<THREE.Texture>()
    function trackPointShadowDisposal() {
      for (const light of terrain?.group.getObjectByName('local-lights')?.children ?? []) {
        if (!(light instanceof THREE.PointLight)) continue
        const texture = light.shadow.map?.depthTexture
        if (!texture || !('isCubeDepthTexture' in texture) || trackedShadowTextures.has(texture)) continue
        const properties = renderer.properties.get(texture) as { __webglTexture?: WebGLTexture; __cacheKey?: string }
        // Three r186 создаёт CubeDepthTexture вне общего кэша WebGLTextures,
        // но dispose удаляет только записи этого кэша. Замыкаем освобождение
        // именно этого дескриптора; обычные текстуры остаются владельцу Three.
        if (!properties.__webglTexture || properties.__cacheKey !== undefined) continue
        const handle = properties.__webglTexture
        const release = () => {
          gl.deleteTexture(handle)
          texture.removeEventListener('dispose', release)
          trackedShadowTextures.delete(texture)
        }
        trackedShadowTextures.add(texture)
        texture.addEventListener('dispose', release)
      }
    }
    let pending: CombatAnimationCue[] = []
    let lastAnimateAt = 0
    // Камера боя, как в BG3: плавно подъезжает к тому, кто действует, если он
    // ушёл из середины экрана, и вздрагивает на крите, тяжёлом ударе и смерти.
    // Ручное управление не отбирается: цель сбрасывается, как только игрок
    // сам двигает камеру.
    let cameraGoal: THREE.Vector3 | null = null
    // Когда игрок последний раз сам вёл камеру и ведёт ли сейчас: показ хода
    // после этого её не трогает (`cameraFollowAllowed`).
    let lastUserCameraAt: number | null = null
    let userCameraActive = false
    const swings = createBoardSwings()
    const swingsEnabled = () => !document.hidden && !latest.current.lab && latest.current.animationsEnabled !== false && !systemPrefersReducedMotion()
    let shakeUntil = 0
    let shakeStrength = 0
    const SHAKE_MS = 280
    const inArenaView = (point: THREE.Vector3) => isLiveArena(latest.current) && Math.abs(point.x) < .9 && Math.abs(point.y) < .8
    const arenaInFrame = () => latest.current.themeKey === 'combat-lab' && camera.zoom <= fitZoom
    const followCue = (cue: CombatAnimationCue) => {
      if (arenaInFrame() || !cameraFollowAllowed(performance.now(), lastUserCameraAt, userCameraActive)) return
      const focusId = isLiveArena(latest.current) && cue.kind === 'impact' ? cue.targetId : combatFocusActor(cue)
      const view = actorViews.get(focusId)
      const actor = latest.current.animationActors?.find(item => item.id === focusId)
      const map = latest.current.map
      if (!actor || !view?.root.visible || !map || !revealedAt(map, Math.floor(view.root.position.x), Math.floor(view.root.position.z))) return
      const point = new THREE.Vector3(view.root.position.x, controls.target.y, view.root.position.z)
      const onScreen = point.clone().project(camera)
      // Замах читается у исполнителя. Цифры урона и падение переводят
      // камеру к цели только тогда, когда иначе их не видно.
      const enemyAction = actor.kind === 'enemy' && 'actorId' in cue
      if (inArenaView(onScreen) || !walkerNearFrameEdge(onScreen, enemyAction ? .15 : .55)) return
      cameraGoal = point
    }
    const shakeFor = (cue: CombatAnimationCue, now: number) => {
      const actor = 'targetId' in cue && cue.targetId ? (latest.current.animationActors ?? []).find((entry) => entry.id === cue.targetId) : null
      const maxHp = Math.max(1, Number((actor as { maxHp?: number } | null)?.maxHp) || 0)
      const amount = 'amount' in cue && typeof cue.amount === 'number' ? cue.amount : 0
      const heavy = amount >= Math.max(12, maxHp * .25)
      const strength = cue.kind === 'death' ? .06 : cue.kind === 'strike' && cue.hit && cue.critical ? .09 : (cue.kind === 'strike' || cue.kind === 'impact') && heavy ? .05 : 0
      if (strength > 0) { shakeStrength = strength; shakeUntil = now + SHAKE_MS }
    }
    let active: {
      cue: CombatAnimationCue
      started: number
      effect: ReturnType<typeof createCombatEffect3D> | null
      visualsSuppressed?: boolean
    } | null = null
    function currentVisualCue() {
      return latest.current.animationsEnabled === false || active?.visualsSuppressed ? undefined : active?.cue
    }
    const playOpening = latest.current.lab || latest.current.playFinalLabStep
    let knownBatch = playOpening ? undefined : latest.current.visualBatch?.id
    const seen = new Set(combatAnimationCuesFromBattleLog(latest.current.battleLog ?? []).map((cue) => cue.id))
    if (!playOpening) {
      for (const cue of combatAnimationCuesFromEvents(latest.current.visualBatch?.events ?? [])) seen.add(cue.id)
    }
    const seenBattleEvents = new Set((latest.current.battleLog ?? []).map((event) => event.id))
    const raycaster = new THREE.Raycaster()
    const groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0)
    const cursor = new THREE.Vector2()
    let hoverKey = ''
    const groundItems = createGroundItems(scene, SCENE_UNIT_METERS, invalidateScene)
    const throwAim = createThrowAim(scene, SCENE_UNIT_METERS, renderer.domElement)
    const motionPaths = new Map<string, CombatPoint[]>()
    function effectActors() {
      const current = latest.current
      const actors = current.animationActors ?? []
      const positions = current.freeCombat?.positions
      return positions ? actors.map(actor => ({ ...actor, combatPoint: positions[actor.id] })) : actors
    }
    function sceneCenter(actor: BoardAnimationActor, anchor = { x: actor.x, y: actor.y }, start?: CombatPoint) {
      const current = latest.current
      const exact = exactAnchor(start ?? current.freeCombat?.positions?.[actor.id], anchor)
      if (!exact) return actorPresentationCenter(current.map, actor, anchor)
      const offset = (actorPresentationSize(current.map, actor, anchor) - 1) / 2
      return { x: exact.x + offset, y: exact.y + offset }
    }
    let metricCursor: CombatPoint | null = null
    let metricActor: string | undefined
    let keyboardCell = { x: 0, y: 0 }
    const floating = createCombatFloatingResults(element)

    const makeLayer = (height: number, options: { depthTest?: boolean; renderOrder?: number } = {}) => {
      const canvas = document.createElement('canvas')
      const texture = new THREE.CanvasTexture(canvas)
      texture.colorSpace = THREE.SRGBColorSpace
      texture.minFilter = THREE.LinearFilter
      texture.generateMipmaps = false
      const material = new THREE.MeshBasicMaterial({
        map: texture,
        transparent: true,
        depthWrite: false,
        depthTest: options.depthTest ?? true,
        side: options.depthTest === false ? THREE.DoubleSide : THREE.FrontSide,
        polygonOffset: options.depthTest !== false,
        polygonOffsetFactor: -1,
      })
      const mesh = new THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>(new THREE.BufferGeometry(), material)
      mesh.position.y = height
      mesh.renderOrder = options.renderOrder ?? 0
      scene.add(mesh)
      diagnostics.created += 1
      return { canvas, texture, mesh, geometryKey: '', dispose() { texture.dispose(); material.dispose(); mesh.geometry.dispose() } }
    }
    const bell = createAlarmBell(scene, SCENE_UNIT_METERS, invalidateScene)
    const overlay = makeLayer(.022)
    const spell = makeLayer(.038)
    let spellAim: ReturnType<typeof createBoardSpellAim> | undefined
    // Прицел — UI-слой: он должен быть виден вокруг и поверх реквизита, а
    // обычный overlay сохраняет проверку глубины для дальности и зон местности.
    const targetPreviewGroup = new THREE.Group()
    targetPreviewGroup.renderOrder = 12
    uiScene.add(targetPreviewGroup)
    let targetPreviewFillGeometry: THREE.PlaneGeometry | null = null
    let targetPreviewFillMaterial: THREE.MeshBasicMaterial | null = null
    let targetPreviewEdgeGeometry: THREE.BufferGeometry | null = null
    let targetPreviewEdgeMaterial: THREE.MeshBasicMaterial | null = null
    let targetPreviewOutlineGeometry: THREE.BufferGeometry | null = null
    let targetPreviewOutlineMaterial: THREE.LineBasicMaterial | null = null
    const clearTargetPreview = () => {
      targetPreviewGroup.clear()
      targetPreviewFillGeometry?.dispose(); targetPreviewFillGeometry = null
      targetPreviewFillMaterial?.dispose(); targetPreviewFillMaterial = null
      targetPreviewEdgeGeometry?.dispose(); targetPreviewEdgeGeometry = null
      targetPreviewEdgeMaterial?.dispose(); targetPreviewEdgeMaterial = null
      targetPreviewOutlineGeometry?.dispose(); targetPreviewOutlineGeometry = null
      targetPreviewOutlineMaterial?.dispose(); targetPreviewOutlineMaterial = null
    }
    const disposeActorView = (id: string, view: ActorView) => {
      residents.remove(id)
      view.abort.abort()
      view.marker?.value.dispose()
      view.marker?.anchor.removeFromParent()
      view.plumb?.geometry.dispose(); view.plumb?.material.dispose()
      view.model.dispose(); view.ring.geometry.dispose(); view.ring.material.dispose(); scene.remove(view.root); actorViews.delete(id)
      diagnostics.disposed += 1
    }
    const projected = new THREE.Vector3()
    const projectedNext = new THREE.Vector3()
    const pointOnScreen = (point: THREE.Vector3, width = element.clientWidth, height = element.clientHeight) => {
      projected.copy(point).project(viewCamera)
      return { x: (projected.x + 1) * width / 2, y: (1 - projected.y) * height / 2, visible: projected.z >= -1 && projected.z <= 1 }
    }
    let highlights = false
    let hoveredProp = ''
    function revealInteractions(show: boolean) {
      if (show === highlights) return
      highlights = show
      // В бою Alt раскрывает только имена бойцов, без подсказок взаимодействия.
      element.toggleAttribute('data-highlight', show && !latest.current.freeCombat)
      element.toggleAttribute('data-combat-names', show && Boolean(latest.current.freeCombat))
      labelsDirty = true
      invalidate()
    }
    const hotkeys = { signal: sceneAbort.signal }
    let previousAngle: THREE.Vector3 | undefined
    window.addEventListener('keydown', event => {
      const current = latest.current
      if (event.code !== 'KeyO' || event.repeat || event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey
        || event.metaKey || event.shiftKey || current.suspended || current.lab || current.walk?.enabled || keyboardCaptured()) return
      event.preventDefault()
      cameraGoal = null
      if (previousAngle) {
        controls.minPolarAngle = .22
        camera.position.copy(controls.target).add(previousAngle)
        previousAngle = undefined
      } else {
        previousAngle = camera.position.clone().sub(controls.target)
        controls.minPolarAngle = .001
        const overhead = new THREE.Spherical().setFromVector3(previousAngle)
        overhead.phi = controls.minPolarAngle
        camera.position.setFromSpherical(overhead).add(controls.target)
      }
      controls.update()
      invalidate()
    }, hotkeys)
    window.addEventListener('keydown', e => {
      const current = latest.current
      if (current.suspended || e.key !== 'Alt' || e.ctrlKey || e.metaKey || e.isComposing || e.defaultPrevented
        || (!current.freeCombat && (!current.walk || current.walk.combat)) || keyboardCaptured()) return
      e.preventDefault()
      revealInteractions(true)
    }, hotkeys)
    window.addEventListener('keyup', e => { if (e.key === 'Alt') revealInteractions(false) }, hotkeys)
    window.addEventListener('blur', () => revealInteractions(false), hotkeys)
    document.addEventListener('visibilitychange', () => revealInteractions(false), hotkeys)
    document.addEventListener('focusin', () => { if (highlights && keyboardCaptured()) revealInteractions(false) }, hotkeys)
    function drawLabels() {
      const current = latest.current
      // Размер окна читается до записи стилей: чередование чтения/записи на
      // сотнях клеток заставляло браузер пересчитывать layout для каждой клетки.
      const width = element.clientWidth, height = element.clientHeight
      bell.project(element, viewCamera, width, height, Boolean(current.guides?.alarmPassive || current.freeCombat?.pointTarget), () => {
        latest.current.onPropActivate?.('alarm-rope')
      })
      const ping = surveyTools.current.ping
      if (marker.current && ping) {
        const world = new THREE.Vector3(ping.x + .5, terrainHeightAt(current.map, ping.x, ping.y), ping.y + .5)
        const screen = pointOnScreen(world, width, height)
        marker.current.hidden = !screen.visible
        marker.current.style.transform = `translate(${screen.x - 24}px, ${screen.y - 33}px)`
      }
      const actorsByCell = new Map<string, BoardAnimationActor>()
      for (const actor of current.animationActors ?? []) {
        const key = `${actor.x},${actor.y}`
        if (!actorsByCell.has(key) || actorsByCell.get(key)?.defeated) actorsByCell.set(key, actor)
      }
      for (const node of element.querySelectorAll<HTMLElement>('[data-board3d-cell]')) {
        const [x, y] = (node.dataset.board3dCell ?? '').split(',').map(Number)
        const actor = actorsByCell.get(`${x},${y}`)
        const actorView = actor ? actorViews.get(actor.id) : undefined
        const position = actorView?.root.position
        if (actorView) { node.dataset.modelSource = actorView.model.blenderFigure ? 'glb' : actorView.model.source; node.dataset.modelKey = actorView.model.modelKey }
        else { delete node.dataset.modelSource; delete node.dataset.modelKey }
        const world = position?.clone() ?? new THREE.Vector3(x + .5, terrainHeightAt(current.map, x, y), y + .5)
        const screen = pointOnScreen(world, width, height)
        const right = viewCamera === camera ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3().setFromMatrixColumn(viewCamera.matrixWorld, 0)
        projectedNext.copy(world).add(right).project(viewCamera)
        const size = THREE.MathUtils.clamp(Math.hypot((projectedNext.x + 1) * width / 2 - screen.x, (1 - projectedNext.y) * height / 2 - screen.y), 14, 150)
        node.style.left = `${screen.x}px`
        node.style.top = `${screen.y}px`
        node.style.width = `${size}px`
        node.style.height = `${size}px`
        node.style.setProperty('--cell', `${size}px`)
        node.style.visibility = screen.visible && actorView?.root.visible !== false ? 'visible' : 'hidden'
        // Соседние дверные зоны могут перекрываться после проекции. Горячая
        // дверь должна выиграть hit-test у дальней, иначе клик по открываемой
        // двери попадает в безопасную подсказку соседней.
        const reachableDoor = node.querySelector('.door-hotspot:not(.door-hotspot--out-of-reach)')
        const npcMenu = node.querySelector<HTMLElement>('.neutral-token-menu, .scene-object-menu')
        node.style.zIndex = String(npcMenu ? 10000 : 20 + Math.round(screen.y) + (reachableDoor ? 100 : 0))
        if (npcMenu) {
          // У края поля меню раскрывается к центру. На низкой доске все
          // команды остаются доступны за счёт прокрутки внутри меню.
          const half = Math.min(164, width / 2 - 8)
          const side = screen.x < width / 2 ? 1 : -1
          const center = THREE.MathUtils.clamp(screen.x + side * (half + 28), half + 8, width - half - 8)
          npcMenu.style.left = `${center - screen.x + size / 2}px`
          npcMenu.style.top = `${height / 2 - screen.y + size / 2}px`
        }
        // Дверь лежит на ребре, а не в центре клетки. В перспективе и после
        // поворота камеры это ребро больше не совпадает с «восточной» или
        // «южной» стороной экранного квадрата, поэтому хит-зона считается по
        // двум спроецированным концам дверного проёма.
        for (const hotspot of node.querySelectorAll<HTMLButtonElement>('.door-hotspot')) {
          const edge = hotspot.dataset.doorEdge
          if (edge !== 'e' && edge !== 's' && edge !== 'w' && edge !== 'n') continue
          const vertical = edge === 'e' || edge === 'w'
          const edgeX = edge === 'e' ? x + 1 : x
          const edgeY = edge === 's' ? y + 1 : y
          const otherX = edge === 'e' ? x + 1 : edge === 'w' ? x - 1 : x
          const otherY = edge === 's' ? y + 1 : edge === 'n' ? y - 1 : y
          const terrainY = Math.max(
            terrainHeightAt(current.map, x, y),
            terrainHeightAt(current.map, otherX, otherY),
          ) + .08
          const projectDoorPoint = (fraction: number, heightOffset = 0) => pointOnScreen(
            vertical
              ? new THREE.Vector3(edgeX, terrainY + heightOffset, y + fraction)
              : new THREE.Vector3(x + fraction, terrainY + heightOffset, edgeY),
            width,
            height,
          )
          const points = [.22, .78].flatMap((fraction) => [
            projectDoorPoint(fraction),
            projectDoorPoint(fraction, BOARD3D_WALL_HEIGHT),
          ])
          const padding = Math.max(5, Math.min(12, size * .12))
          const minX = Math.min(...points.map((point) => point.x))
          const maxX = Math.max(...points.map((point) => point.x))
          const minY = Math.min(...points.map((point) => point.y))
          const maxY = Math.max(...points.map((point) => point.y))
          const hitWidth = Math.max(18, Math.min(size * 1.5, maxX - minX + padding * 2))
          const hitHeight = Math.max(18, Math.min(size * 1.5, maxY - minY + padding * 2))
          const centreX = (minX + maxX) / 2
          const centreY = (minY + maxY) / 2
          hotspot.style.left = `${centreX - screen.x + size / 2 - hitWidth / 2}px`
          hotspot.style.top = `${centreY - screen.y + size / 2 - hitHeight / 2}px`
          hotspot.style.right = 'auto'
          hotspot.style.bottom = 'auto'
          hotspot.style.width = `${hitWidth}px`
          hotspot.style.height = `${hitHeight}px`
        }
      }
      // Для выбора, наведения и подписи используется один и тот же объём,
      // в том числе у длинных столов и предметов на подставке.
      const pins = element.querySelectorAll<HTMLElement>('[data-prop-pin]')
      if (pins.length) {
        const showProps = highlights && !current.freeCombat
        const targets = new Map(showProps || hoveredProp || latest.current.archiveAvailable ? terrain?.getPropPickTargets().map(target => [target.propId, target]) : [])
        const center = new THREE.Vector3()
        for (const pin of pins) {
          const id = pin.dataset.propPin!
          const target = targets.get(id)
          const focused = hoveredProp === id
          pin.classList.toggle('is-hovered', focused)
          if (!showProps) pin.style.removeProperty('--nameplate-shift')
          if (!target || (!showProps && !focused && !(id === 'east-books' && latest.current.archiveAvailable))) { pin.hidden = true; continue }
          target.bounds.getCenter(center)
          center.y = target.bounds.max.y + .08
          const screen = pointOnScreen(center, width, height)
          pin.hidden = !screen.visible || screen.x < 0 || screen.x > width || screen.y < 0 || screen.y > height
          pin.style.left = `${THREE.MathUtils.clamp(screen.x, 78, width - 78)}px`
          pin.style.top = `${Math.max(28, screen.y)}px`
        }
      }
      const buttonsByActor = new Map([...element.querySelectorAll<HTMLElement>('[data-actor-id], [data-lab-id]')].map((node) => [node.dataset.actorId ?? node.dataset.labId, node]))
      const nameplates = [...buttonsByActor.values()].flatMap((button) => {
        if (!(highlights && (current.freeCombat || button.querySelector('.neutral-nameplate'))) && !button.matches('.active-turn, .selected, .initiative-focus, .journal-linked, .label-open, .command-selected, .pointer-hover, :hover, :focus-visible')
          || button.closest<HTMLElement>('[data-board3d-cell]')?.style.visibility === 'hidden') return []
        const label = button.querySelector<HTMLElement>(':scope > :is(.token-label, .enemy-nameplate, .neutral-nameplate)')
        if (!label) return []
        const priority = button.matches('.command-selected, :focus-visible') ? 2 : Number(button.matches('.active-turn, .selected'))
        return [{ label, priority }]
      })
      if (highlights) {
        for (const label of pins) if (!label.hidden) nameplates.push({ label, priority: label.dataset.passage ? 2 : 0 })
        for (const label of element.querySelectorAll<HTMLElement>('.board3d-door-pin')) {
          if (label.closest<HTMLElement>('[data-board3d-cell]')?.style.visibility !== 'hidden') nameplates.push({ label, priority: 0 })
        }
      }
      if (nameplates.length === 1) nameplates[0].label.style.removeProperty('--nameplate-shift')
      if (nameplates.length > 1) {
        const boardTop = element.getBoundingClientRect().top
        const rects = nameplates.map(({ label, priority }) => {
          const { left, right, top, bottom } = label.getBoundingClientRect()
          const offset = boardTop + (Number.parseFloat(label.style.getPropertyValue('--nameplate-shift')) || 0)
          return { left, right, top: top - offset, bottom: bottom - offset, priority }
        })
        nameplateShifts(rects, height).forEach((shift, index) => {
          nameplates[index].label.style.setProperty('--nameplate-shift', `${shift}px`)
        })
      }
      for (const [id, view] of actorViews) {
        const button = buttonsByActor.get(id)
        const cell = button?.closest<HTMLElement>('[data-board3d-cell]')
        const spellColor = cell?.classList.contains('spell-affected-ally') ? '#ffd277'
          : cell?.classList.contains('spell-affected-enemy') ? '#ff867a'
            : cell?.classList.contains('spell-affected-neutral') ? '#e3d9bb' : null
        view.activeTurn = !view.defeated && (current.lab?.activeActorId === id
          || (current.passClickThroughAnimation === true && button?.classList.contains('active-turn') === true))
        const selected = view.activeTurn || button?.classList.contains('active-turn') || button?.classList.contains('selected')
        view.ring.visible = !current.walk?.enabled
        view.ring.material.color.set(button?.classList.contains('inspected') ? '#fff1cf' : selected ? '#f2d489' : spellColor ?? current.animationActors?.find((actor) => actor.id === id)?.color ?? '#9cafb0')
        view.ring.material.opacity = spellColor && !selected ? .96 : .85
        if (!view.activeTurn) view.ring.scale.setScalar(1)
      }
      const hint = current.freeCombat?.preview ? undefined : current.targetHint
      if (hint && targetHintElement.current) {
        const offset = hint.anchor === 'grid-intersection' ? 0 : .5
        const screen = pointOnScreen(new THREE.Vector3(hint.point.x + offset, terrainHeightAt(current.map, hint.point.x, hint.point.y), hint.point.y + offset), width, height)
        targetHintElement.current.style.left = `${Math.max(112, Math.min(width - 112, screen.x))}px`
        targetHintElement.current.style.top = `${Math.min(height - 32, screen.y + 22)}px`
        targetHintElement.current.style.visibility = screen.visible ? 'visible' : 'hidden'
      }
      // Итог хода — справа от цели, у правого края окна — слева; метка атаки
      // по возможности — на шаге, который уводит из досягаемости врага.
      const movePreview = current.freeCombat ? undefined : current.movePreview
      const end = movePreview?.path[movePreview.path.length - 1]
      const metric = current.freeCombat?.preview
      const moveEnd = metric ? onBoard(metric.point) : end && { x: end.x + .5, y: end.y + .5 }
      if (moveLabelElement.current && moveEnd) {
        const screen = pointOnScreen(new THREE.Vector3(moveEnd.x, terrainHeightAt(current.map, Math.floor(moveEnd.x), Math.floor(moveEnd.y)), moveEnd.y), width, height)
        const flip = screen.x > width - 190
        moveLabelElement.current.classList.toggle('flip', flip)
        moveLabelElement.current.style.left = `${screen.x + (flip ? -24 : 24)}px`
        moveLabelElement.current.style.top = `${screen.y}px`
        moveLabelElement.current.style.visibility = screen.visible ? 'visible' : 'hidden'
      }
      if (moveRiskElement.current && movePreview?.risk) {
        const risk = movePreview.risk
        const screen = pointOnScreen(new THREE.Vector3(risk.x + .5, terrainHeightAt(current.map, Math.round(risk.x), Math.round(risk.y)), risk.y + .5), width, height)
        moveRiskElement.current.style.left = `${screen.x}px`
        moveRiskElement.current.style.top = `${screen.y}px`
        moveRiskElement.current.style.visibility = screen.visible ? 'visible' : 'hidden'
      }
      labelsDirty = false
    }
    function boardScene({ canvas, texture }: ReturnType<typeof makeLayer>): BoardScene | null {
      const map = latest.current.map
      if (!map) return null
      const size = Math.max(4, Math.min(48, Math.floor(2048 / Math.max(map.width, map.height))))
      if (canvas.width !== map.width * size || canvas.height !== map.height * size) {
        // WebGL не меняет размер уже выделенной текстуры вслед за холстом.
        // При смене габаритов карты выделяем её заново.
        texture.dispose()
        canvas.width = map.width * size
        canvas.height = map.height * size
        texture.needsUpdate = true
      }
      return { map, cellSize: size, palette }
    }
    function clipVisible(context: CanvasRenderingContext2D, board: BoardScene) {
      context.beginPath()
      for (let y = 0; y < board.map.height; y++) for (let x = 0; x < board.map.width; x++) {
        if (revealedAt(board.map, x, y)) context.rect(x * board.cellSize, y * board.cellSize, board.cellSize, board.cellSize)
      }
      context.clip()
    }
    function paintOverlay() {
      const current = latest.current
      const board = boardScene(overlay), context = overlay.canvas.getContext('2d')
      if (!board || !context) return
      const size = board.cellSize
      context.clearRect(0, 0, overlay.canvas.width, overlay.canvas.height)
      context.save()
      clipVisible(context, board)
      if (current.animationActors?.some(a => a.crouched && !a.defeated)) {
        for (const actor of current.animationActors) {
          if (actor.kind !== 'enemy' || actor.defeated) continue
          paintSight(context, size, sightTiles(board.map, actor, current.conditions?.[actor.id]))
        }
      }
      if (!current.walk?.enabled && !current.freeCombat) drawBoardOverlay(context, board, current.overlayCells)
      const presentedActors = presentedSpellActors(board.map)
      for (const renderer of current.effectRenderers ?? []) {
        if (current.fieldSpellPreview && renderer === current.fieldSpellRenderer) continue
        const layers = persistentSpellLayers(renderer)
        if (!layers) renderer(context, board)
        else {
          layers.areas(context, board)
          if (!active || active.visualsSuppressed || current.animationsEnabled === false) {
            layers.actors(context, board, presentedActors)
          }
        }
      }
      const guides = visibleGuides(current.guides, ({ x, y }) => revealedAt(board.map, x, y),
        Boolean(current.fieldSpellPreview || current.freeCombat?.preview?.spellId),
        ({ x, y }) => passableAt(board.map, x, y))
      const anchor = guides?.alarm?.[0] && onBoard(guides.alarm[0])
      bell.sync(anchor && new THREE.Vector3(anchor.x, terrainHeightAt(board.map, anchor.x, anchor.y), anchor.y), guides?.alarmStatus)
      markGuides(renderer.domElement, guides)
      if (current.freeCombat) {
        const preview = current.freeCombat.preview
        if (preview && !preview.spellId) paintCombatPath(context, size, preview)
        if (guides) paintGuides(context, size, guides)
        context.restore()
        overlay.texture.needsUpdate = true
        labelsDirty = true
        return
      }
      for (const actor of current.walk?.enabled ? [] : current.animationActors ?? []) {
        const side = actorPresentationSize(current.map, actor)
        if (side <= 1) continue
        context.strokeStyle = actor.color ?? '#c6b889'
        context.lineWidth = 1.5
        context.strokeRect(actor.x * size + 2, actor.y * size + 2, side * size - 4, side * size - 4)
      }
      const movePreview = current.movePreview
      for (const node of current.walk?.enabled ? [] : current.cells) {
        const classes = node.className.split(' ')
        const spellPreview = classes.includes('spell-preview-cell')
        if (spellPreview) continue
        const blast = classes.includes('blast-area') && !spellPreview
        const route = classes.some((entry) => /^(move-path|route|pending-move|move-selected)/.test(entry))
        const reachable = classes.includes('reachable') || classes.includes('move-reachable')
        const hover = hoverKey === `${node.x},${node.y}`
        // Цель хода и опасный выход из ближнего боя показывает нить маршрута
        // с меткой; заливка клетки поверх неё только путала бы.
        const selected = classes.some((entry) => ['command-center', 'scene-object-selected', 'loot-focused', ...(movePreview ? [] : ['move-target'])].includes(entry))
        const danger = !movePreview && classes.includes('opportunity-risk') && (hover || route)
        if (!blast && !route && !reachable && !hover && !selected) continue
        context.fillStyle = blast || danger ? 'rgba(226,98,36,.48)' : route || selected ? 'rgba(228,191,100,.5)' : hover ? 'rgba(250,223,159,.3)' : 'rgba(194,169,103,.12)'
        context.fillRect(node.x * size + 1, node.y * size + 1, size - 2, size - 2)
        context.strokeStyle = blast || danger ? '#f6a05b' : '#e2c584'
        context.lineWidth = hover || route || selected ? 2 : 1
        context.strokeRect(node.x * size + 1, node.y * size + 1, size - 2, size - 2)
      }
      if (movePreview) {
        // Та же геометрия, что у двумерной доски: строка пути в долях клетки,
        // холст масштабируется до клетки текстуры. У нити тёмная кромка
        // и светлая сердцевина, граница доступного хода остаётся слабее.
        context.save()
        context.scale(size, size)
        context.lineCap = 'round'
        context.lineJoin = 'round'
        const fill = moveReachFill(movePreview)
        if (fill) { context.fillStyle = 'rgba(232,189,106,.065)'; context.fill(new Path2D(fill)) }
        const outline = moveReachOutline(movePreview)
        if (outline) {
          const edge = new Path2D(outline)
          context.strokeStyle = 'rgba(10,7,4,.45)'; context.lineWidth = .076; context.stroke(edge)
          context.strokeStyle = 'rgba(255,215,143,.85)'; context.lineWidth = .038; context.stroke(edge)
        }
        const routePath = moveRoutePath(movePreview)
        if (routePath) {
          const thread = new Path2D(routePath)
          context.strokeStyle = 'rgba(32,16,5,.72)'; context.lineWidth = .145; context.stroke(thread)
          context.strokeStyle = '#c28b3c'; context.lineWidth = .098; context.stroke(thread)
          context.strokeStyle = '#fff1be'; context.lineWidth = .05; context.stroke(thread)
          const difficult = moveDifficultPath(movePreview)
          if (difficult) {
            context.setLineDash([.05, .19])
            context.strokeStyle = '#24170a'; context.lineWidth = .105; context.stroke(new Path2D(difficult))
            context.setLineDash([])
          }
        }
        const end = movePreview.path[movePreview.path.length - 1]
        if (end) {
          context.beginPath()
          context.arc(end.x + .5, end.y + .5, .25, 0, Math.PI * 2)
          context.fillStyle = 'rgba(232,189,106,.18)'; context.fill()
          context.strokeStyle = '#ffdf93'; context.lineWidth = .05; context.stroke()
        }
        context.restore()
      }
      // Метки хода стоят над картой экранными элементами: их место
      // пересчитывается вместе с остальными подписями.
      labelsDirty = true
      const blocked = current.trajectory?.blockedCell
      if (blocked) renderer.domElement.dataset.fireBlockedCell = `${blocked.x},${blocked.y}`
      else delete renderer.domElement.dataset.fireBlockedCell
      if (current.trajectory && !current.fieldSpellPreview) {
        const path = current.trajectory
        const color = path.blockedCell ? '#ef987d' : '#f8db98'
        context.lineWidth = size * .15
        context.strokeStyle = '#271812'
        context.beginPath()
        context.moveTo(path.x1 / 100 * overlay.canvas.width, path.y1 / 100 * overlay.canvas.height)
        context.lineTo(path.x2 / 100 * overlay.canvas.width, path.y2 / 100 * overlay.canvas.height)
        context.stroke()
        context.setLineDash([size * .27, size * .13])
        context.strokeStyle = color
        context.lineWidth = size * .09
        context.stroke()
        context.setLineDash([])
        if (path.blockedCell) {
          const { x, y } = path.blockedCell
          context.fillStyle = 'rgba(239, 112, 94, .28)'
          context.fillRect(x * size, y * size, size, size)
          context.strokeRect(x * size + 1, y * size + 1, size - 2, size - 2)
        }
      }
      if (guides) paintGuides(context, size, guides)
      context.restore()
      overlay.texture.needsUpdate = true
    }
    function paintTargetPreview() {
      const current = latest.current
      const map = current.map
      if (!map || current.freeCombat || current.fieldSpellPreview) {
        clearTargetPreview()
        renderer.domElement.dataset.previewCellCount = '0'
        return
      }
      const cells = targetPreviewCells(current.cells).filter((cell) => revealedAt(map, cell.x, cell.y))
      renderer.domElement.dataset.previewCellCount = String(cells.length)
      clearTargetPreview()
      if (!cells.length) {
        renderer.domElement.dataset.previewGeometryVertexCount = '0'
        return
      }
      const occupied = new Set(cells.map((cell) => `${cell.x},${cell.y}`))
      const color = current.targetHint?.tone === 'blocked' ? '#ed7771' : current.targetPreviewColor ?? '#f09a4d'
      const edgeColor = new THREE.Color(color).offsetHSL(0, 0, .2)
      targetPreviewFillGeometry = new THREE.PlaneGeometry(1, 1)
      targetPreviewFillGeometry.rotateX(-Math.PI / 2)
      targetPreviewFillMaterial = new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity: .32,
        depthTest: false,
        depthWrite: false,
        side: THREE.DoubleSide,
        toneMapped: false,
      })
      for (const cell of cells) {
        const fill = new THREE.Mesh(targetPreviewFillGeometry, targetPreviewFillMaterial)
        fill.position.set(cell.x + .5, terrainHeightAt(map, cell.x, cell.y) + .06, cell.y + .5)
        fill.renderOrder = 1000
        targetPreviewGroup.add(fill)
      }
      const positions: number[] = [], edgePositions: number[] = [], edgeIndices: number[] = []
      let edgeVertex = 0
      const addEdge = (x1: number, z1: number, x2: number, z2: number, y: number) => {
        positions.push(x1, y, z1, x2, y, z2)
        const width = .12
        const length = Math.max(.001, Math.hypot(x2 - x1, z2 - z1))
        const nx = -(z2 - z1) / length * width / 2, nz = (x2 - x1) / length * width / 2
        edgePositions.push(x1 + nx, y, z1 + nz, x2 + nx, y, z2 + nz, x2 - nx, y, z2 - nz, x1 - nx, y, z1 - nz)
        edgeIndices.push(edgeVertex, edgeVertex + 1, edgeVertex + 2, edgeVertex, edgeVertex + 2, edgeVertex + 3)
        edgeVertex += 4
      }
      for (const cell of cells) {
        const y = terrainHeightAt(map, cell.x, cell.y) + .085
        if (!occupied.has(`${cell.x},${cell.y - 1}`)) addEdge(cell.x, cell.y, cell.x + 1, cell.y, y)
        if (!occupied.has(`${cell.x + 1},${cell.y}`)) addEdge(cell.x + 1, cell.y, cell.x + 1, cell.y + 1, y)
        if (!occupied.has(`${cell.x},${cell.y + 1}`)) addEdge(cell.x + 1, cell.y + 1, cell.x, cell.y + 1, y)
        if (!occupied.has(`${cell.x - 1},${cell.y}`)) addEdge(cell.x, cell.y + 1, cell.x, cell.y, y)
      }
      targetPreviewEdgeGeometry = new THREE.BufferGeometry()
      targetPreviewEdgeGeometry.setAttribute('position', new THREE.Float32BufferAttribute(edgePositions, 3))
      targetPreviewEdgeGeometry.setIndex(edgeIndices)
      targetPreviewEdgeMaterial = new THREE.MeshBasicMaterial({ color: '#271b20', transparent: true, opacity: .9, depthTest: false, depthWrite: false, side: THREE.DoubleSide, toneMapped: false })
      const edgeMesh = new THREE.Mesh(targetPreviewEdgeGeometry, targetPreviewEdgeMaterial)
      edgeMesh.renderOrder = 1000
      targetPreviewGroup.add(edgeMesh)
      targetPreviewOutlineGeometry = new THREE.BufferGeometry()
      targetPreviewOutlineGeometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
      targetPreviewOutlineMaterial = new THREE.LineBasicMaterial({ color: edgeColor, transparent: true, opacity: 1, depthTest: false, depthWrite: false, toneMapped: false })
      const outline = new THREE.LineSegments(targetPreviewOutlineGeometry, targetPreviewOutlineMaterial)
      outline.renderOrder = 1001
      targetPreviewGroup.add(outline)
      renderer.domElement.dataset.previewGeometryVertexCount = String(positions.length / 3)
    }
    function invalidate() {
      if (!disposed && !frameId && !document.hidden && !latest.current.suspended) frameId = requestAnimationFrame(render)
    }
    /** Изменилась геометрия, освещение или видимость объектов, отбрасывающих тень. */
    function invalidateScene() {
      pipeline.invalidateShadows()
      invalidate()
    }
    /** Ставит фигурку в покое: в клетку снимка или в старт ещё не показанного хода. */
    function placeActor(actor: BoardAnimationActor, view: ActorView) {
      const map = latest.current.map
      const queued = latest.current.animationsEnabled === false ? null : queuedStartCell(actor.id, [currentVisualCue(), ...pending])
      const anchor = queued ? { ...actor, ...queued } : actor
      const queuedMove = queued && [currentVisualCue(), ...pending].find(cue =>
        cue?.kind === 'move' && cue.actorId === actor.id && cue.from === queued)
      const center = sceneCenter(actor, anchor, queuedMove ? motionPaths.get(queuedMove.id)?.[0] : undefined)
      // Начало ещё не показанного шага может находиться за границей тумана.
      view.root.visible = !queued || Boolean(map && revealedAt(map, queued.x, queued.y)
        && actorPresentationSize(map, actor, queued) === actorFootprintSize(actor))
      const point = !queued && !latest.current.freeCombat && actor.kind === 'hero' ? walkPosition(latest.current.walk, actor) : undefined
      const position = view.root.position
      const ground = actorGround(map, actor, anchor)
      const local = latest.current.walk?.enabled && latest.current.walk.hero?.id === actor.id
      if (point && !local && map && view.restPose === 'idle' && !actor.defeated
        && revealedAt(map, Math.floor(position.x), Math.floor(position.z))
        && Math.hypot(position.x - point.x, position.z - point.y) < 1.6) {
        view.walkTarget = new THREE.Vector3(point.x, ground, point.y)
      } else {
        view.walkTarget = undefined
        if (!local) view.stride = undefined
        position.set(point?.x ?? center.x, ground, point?.y ?? center.y)
      }
      view.root.scale.setScalar(1)
      view.placement.body.rotation.set(0, 0, 0)
      view.reactionX = 0; view.reactionZ = 0
      view.root.rotation.x = 0; view.root.rotation.z = 0
      if (map && actor.kind === 'enemy' && latest.current.animationActors?.some(a => a.crouched && !a.defeated)) {
        view.root.rotation.y = guardYaw(map, actor)
      } else if (!latest.current.passClickThroughAnimation && !(latest.current.walk?.enabled && latest.current.walk.hero?.id === actor.id)) {
        const facing = councilFacing(map, actor, !!latest.current.royalAudience)
        if (facing != null) view.root.rotation.y = facing
      }
    }
    function projectedPose(actor: BoardAnimationActor) {
      return combatRestPose(actor, latest.current.conditions?.[actor.id])
    }
    function fallingPose(actor: BoardAnimationActor | undefined): ActorPose {
      if (!actor) return 'death'
      const pose = projectedPose(actor)
      return pose === 'idle' || pose === 'prone' ? actor.kind === 'hero' ? 'unconscious' : 'death' : pose
    }
    function settleActor(actor: BoardAnimationActor, view: ActorView, force = false) {
      const current = latest.current
      const projected = projectedPose(actor)
      const waiting = current.animationsEnabled !== false
        && projected !== 'idle'
        && !onFloor(view.restPose)
        && shouldDeferDefeat(actor.id, currentVisualCue(), pending)
      const awaitingRise = current.animationsEnabled !== false && projected === 'idle'
        && [currentVisualCue(), ...pending].some(cue => cue?.kind === 'condition'
          && cue.targetId === actor.id && cue.condition === 'stand-up')
      const pose = awaitingRise ? 'prone' : waiting ? 'idle' : projected
      const seat = actor.seatId && pose === 'idle' && councilTable(current.map)
        ? councilSeats.find(s => s.id === actor.seatId && s.x === actor.x && s.y === actor.y)
        : undefined
      if (seat) {
        view.walkTarget = undefined
        view.root.position.set(seat.seatX, 0, seat.seatZ)
        view.root.rotation.y = seat.yaw
      }
      if (!force && view.restPose === pose && Boolean(seat) === Boolean(view.stand)) return
      view.stand?.()
      view.stand = undefined
      view.restPose = pose
      // Доска засыпает сразу после последнего такта. Если начать здесь
      // кроссфейд, на экране останется последний шаг до следующего кадра.
      view.placement.setPose(view.model, pose, pose === 'idle' ? 0 : 1)
      if (pose === 'idle' && !waiting) view.model.setPose('idle')
      view.model.update(.001)
      if (seat) view.stand = sitAtCouncil(view.model)
    }
    function restoreActors() {
      delete renderer.domElement.dataset.jumpPhase
      delete renderer.domElement.dataset.throwPhase
      labelsDirty = true
      for (const actor of latest.current.animationActors ?? []) {
        const view = actorViews.get(actor.id)
        if (!view) continue
        placeActor(actor, view)
        view.model.setAppearance(actor.appearance)
        settleActor(actor, view, true)
      }
    }
    function presentedSpellActors(map: TacticalMap): readonly SpellEffectActor[] {
      return (latest.current.animationActors ?? []).flatMap((actor) => {
        const view = actorViews.get(actor.id)
        if (!view?.root.visible || !revealedAt(map, Math.floor(actor.x), Math.floor(actor.y))) return []
        return [{ ...actor, displayCenter: { x: view.root.position.x, y: view.root.position.z } }]
      })
    }
    function applyReaction(view: ActorView, { x, y, lean }: ReturnType<typeof combatHitReaction>) {
      view.root.position.x += x - (view.reactionX ?? 0)
      view.root.position.z += y - (view.reactionZ ?? 0)
      view.reactionX = x; view.reactionZ = y
      const length = Math.hypot(x, y), yaw = view.root.rotation.y
      const leanScale = length > 0 ? lean / length : 0
      view.root.rotation.x = (x * Math.sin(yaw) + y * Math.cos(yaw)) * leanScale
      view.root.rotation.z = -(x * Math.cos(yaw) - y * Math.sin(yaw)) * leanScale
      labelsDirty = true
    }
    function quickLabResults() {
      return latest.current.themeKey === 'combat-lab' && latest.current.animationsEnabled === false
    }
    function skip(keepResults = false) {
      cameraGoal = null
      shakeUntil = 0
      latest.current.combatAudio?.cancel()
      pending = []
      active?.effect?.dispose()
      active = null
      clearCuePresentation(keepResults)
      restoreActors()
      paintOverlay()
      setPlaying(false)
      invalidateScene()
    }
    function clearCuePresentation(keepResults: boolean) {
      applyEffectLights(null)
      spell.canvas.getContext('2d')?.clearRect(0, 0, spell.canvas.width, spell.canvas.height)
      spell.texture.needsUpdate = true
      if (!keepResults) floating.clear()
    }
    function hideActiveCueVisuals() {
      active?.effect?.dispose()
      if (active) active.effect = null
      shakeUntil = 0
      clearCuePresentation(quickLabResults())
      restoreActors()
      paintOverlay()
    }
    /** Свой герой идёт сразу за клавишами. Второй участник видит путь
     * между подтверждёнными точками без повторной клеточной анимации. */
    function gait(view: ActorView, actor: BoardAnimationActor, heading: number, travel: number, delta: number, motion: boolean) {
      view.root.rotation.y += shortestAngle(view.root.rotation.y, heading) * (motion ? 1 - Math.exp(-delta * 18) : 1)
      if (motion) {
        view.placement.setPose(view.model, 'walk', travel * WALK_CYCLES_PER_CELL % 1)
        view.model.update(delta)
      }
      if (Math.floor(travel + .5) > Math.floor((view.stride ?? 0) + .5)) {
        const key = stepAudioKeyForCell(cellAt(latest.current.map!, actor.x, actor.y))
        if (key) void latest.current.combatAudio?.playAction(key)
      }
      view.stride = travel
      labelsDirty = true
      pipeline.invalidateShadows()
    }
    function finishGait(view: ActorView, actor: BoardAnimationActor) {
      if (view.stride === undefined) return
      view.stride = undefined
      settleActor(actor, view, true)
      pipeline.invalidateShadows()
    }
    function remoteWalk(delta: number, motion: boolean) {
      const current = latest.current
      for (const [id, view] of actorViews) {
        const target = view.walkTarget
        if (!target) continue
        const actor = current.animationActors?.find(item => item.id === id)
        if (!actor || current.walk?.combat || cueActsOnActor(currentVisualCue(), id)) {
          view.walkTarget = undefined
          view.stride = undefined
          continue
        }
        const { position } = view.root
        const remaining = position.distanceTo(target)
        if (!motion || remaining < .005) {
          position.copy(target)
          view.walkTarget = undefined
          finishGait(view, actor)
        } else {
          const d = Math.min(remaining, delta * Math.max(WALK_SPEED, remaining * 4))
          const angle = Math.atan2(target.x - position.x, target.z - position.z)
          position.lerp(target, d / remaining)
          gait(view, actor, angle, (view.stride ?? 0) + d, delta, motion)
          invalidate()
        }
      }
    }
    function animate(now: number) {
      const current = latest.current
      const fixedProgress = current.lab?.cueProgress
      if (!active && pending.length && current.map) {
        if (current.lab && !labActorsReady()) return
        const queued = pending.shift()!
        // Хвост очереди (автоход нескольких врагов) догоняет игру ускорением.
        const backlogMs = pending.reduce((sum, entry) => sum + Math.max(0, entry.durationMs), 0)
        const budget = current.passClickThroughAnimation ? COMBAT_ANIMATION_BATCH_BUDGET_MS : undefined
        const cue = cueForQuality(current.lab ? queued : { ...queued, durationMs: catchUpDurationMs(queued.durationMs, backlogMs, budget) } as CombatAnimationCue, settings.current.quality)
        const cueReducedMotion = combatAnimationUsesReducedMotion(cue)
        const audioActor = cue.kind === 'strike'
          ? current.animationActors?.find((actor) => actor.id === cue.actorId)
          : undefined
        // Стерео по месту на экране: подготовка и выпуск звучат у исполнителя,
        // контакт — у цели; событие за кадром тише.
        const width = element.clientWidth, height = element.clientHeight
        const spatialFor = (id?: string) => {
          const root = id ? actorViews.get(id)?.root : undefined
          return root ? combatAudioSpatialFromScreen({ ...pointOnScreen(root.position, width, height), width, height }) : undefined
        }
        const sourceId = 'actorId' in cue ? cue.actorId : undefined
        const targetId = 'targetId' in cue && cue.targetId ? cue.targetId : 'targetIds' in cue ? cue.targetIds?.[0] : undefined
        const audioCue = { ...cue, durationMs: cueReducedMotion ? Math.max(120, cue.durationMs) : cue.durationMs }
        current.combatAudio?.schedule(
          audioCue,
          {
            ...(audioActor ? { actor: audioActor } : {}),
            castGesture: !cueReducedMotion && current.animationsEnabled !== false,
            spatial: { source: spatialFor(sourceId), target: spatialFor(targetId) },
          },
        )
        const stepMap = current.map
        if (audioCue.kind === 'move' && !audioCue.jump && !audioCue.forced && actorViews.get(audioCue.actorId)?.restPose !== 'prone' && stepMap) {
          // Учитываем уже показанную часть шага. Панорама следует за фигуркой,
          // поверхность берём из подтверждённой клетки.
          current.combatAudio?.scheduleSteps(audioCue, {
            keyAt: (point) => stepAudioKeyForCell(cellAt(stepMap, point.x, point.y)),
            spatialAt: () => spatialFor(audioCue.actorId),
          })
        }
        active = {
          cue,
          started: now,
          effect: !shouldCreateSpellEffect3D(current.animationsEnabled, cueReducedMotion, usesProjectedFigure(cue, current.persistentSpellEffects), isSpellAnimationCue(cue)) ? null : createSpellEffect3D(cue, effectActors(), current.map)
            ?? createCombatEffect3D(cue, effectActors(), current.map),
        }
        if (active.effect) scene.add(active.effect.group)
        paintOverlay()
        const actorId = 'actorId' in cue ? cue.actorId : 'targetId' in cue ? cue.targetId : ''
        const model = actorViews.get(actorId)?.model
        if (current.animationsEnabled !== false && cue.kind === 'strike' && model) applyStrikeAppearance(model, cue)
        if (current.animationsEnabled !== false && !cueReducedMotion && fixedProgress == null) {
          followCue(cue)
          shakeFor(cue, now)
        }
        lastAnimateAt = now
      }
      if (!active) return
      const { cue } = active
      const reduced = combatAnimationUsesReducedMotion(cue)
      // Первый кадр после раскрытия тумана иногда тратит весь шаг на
      // подготовку геометрии. Ограничиваем потерю времени одним кадром.
      if (!reduced && current.walk?.enabled && cue.kind === 'move' && cue.actorId === current.walk.hero?.id) {
        active.started += Math.max(0, now - lastAnimateAt - 60)
      }
      const progress = fixedProgress ?? Math.min(1, (now - active.started) / (reduced ? 120 : Math.max(1, cue.durationMs)))
      if (suppressBoardCueVisuals(active, current.animationsEnabled, hideActiveCueVisuals)) {
        // Звуковой такт доигрывает. Следующая реплика снова проверит настройку.
        if (progress >= 1) {
          active = null
          restoreActors()
          paintOverlay()
          if (!pending.length) setPlaying(false)
        }
        return
      }
      const spellFrame = isSpellAnimationCue(cue) ? combatCastFrame(cue, progress, reduced) : null
      const effectProgress = spellFrame ? spellFrame.effectProgress : progress
      const visualPhase = effectProgress ?? 0
      const turnStep = fixedProgress == null ? 1 - Math.exp(-Math.max(0, now - lastAnimateAt) / 55) : 1
      lastAnimateAt = now
      // Поворот догоняет направление по кратчайшей дуге: на углах маршрута
      // фигурка разворачивается за пару кадров, а не рывком.
      const face = (root: THREE.Object3D, yaw: number) => { root.rotation.y += shortestAngle(root.rotation.y, yaw) * turnStep }
      const actorAt = (id: string) => current.animationActors?.find((actor) => actor.id === id)
      const view = 'actorId' in cue ? actorViews.get(cue.actorId) : null
      let walkPhase: number | null = null
      let crawl = 0
      const swing = cue.kind === 'strike' && !strikeUsesProjectile(cue)
        ? strikeFrame(progress, !!cue.critical, cue.hit, cue.id) : null
      const throwing = cue.kind === 'move' && (cue.thrownAlly != null || cue.jump === true)
      if (!reduced && throwing && view && current.map) {
        const source = cue.jump ? view : actorViews.get(cue.sourceActorId ?? '')
        const actor = actorAt(cue.actorId)
        const map = current.map
        if (actor && source?.root.visible && revealedAt(map, cue.from.x, cue.from.y) && revealedAt(map, cue.to.x, cue.to.y)) {
          const exact = motionPaths.get(cue.id)
          const anchor = (cell: { x: number; y: number }, point?: CombatPoint) => {
            const center = sceneCenter(actor, cell, point)
            return new THREE.Vector3(center.x, actorGround(map, actor, cell), center.y)
          }
          const from = anchor(cue.from, exact?.[0]), end = anchor(cue.to, exact?.at(-1))
          const flight = cue.jump ? jumpFrame(from, end, progress, SCENE_UNIT_METERS)
            : throwFrame(from, source.root.position, end, progress, !!cue.thrownAlly, SCENE_UNIT_METERS)
          view.root.position.copy(flight.point)
          view.root.visible = revealedAt(map, Math.floor(flight.point.x), Math.floor(flight.point.z))
          const key = cue.jump ? 'jumpPhase' : 'throwPhase'
          if (view.root.visible) renderer.domElement.dataset[key] = flight.phase
          else delete renderer.domElement.dataset[key]
          view.root.rotation.y = flight.yaw
          view.placement.setPose(view.model, flight.pose, flight.frame)
          view.placement.body.rotation.z = flight.roll
          if ('pitch' in flight) view.placement.body.rotation.x = flight.pitch
          else {
            face(source.root, flight.yaw)
            source.placement.setPose(source.model, 'cast', flight.reach)
            source.placement.body.rotation.x = -.16 * flight.reach
          }
        }
      } else if (!reduced && cue.kind === 'move' && view && current.map) {
        const exactPath = motionPaths.get(cue.id)
        const moving = cue.forced ? 1 - (1 - progress) ** 2.4 : progress
        const precise = exactPath && metricStep(exactPath, moving)
        const route = moveRoute(cue)
        if (route.length < 2) route.push(route[0])
        // Клетка за клеткой по маршруту сервера, с толчком шага внутри клетки;
        // шаг звука стоит на середине перехода (`moveStepFrame`).
        const step = moveStepFrame(route, moving)
        if (!cue.forced && view.restPose === 'prone') crawl = crawlStroke((precise ?? step).travel, progress)
        walkPhase = (precise ?? step).travel * WALK_CYCLES_PER_CELL % 1
        const from = route[step.segment], to = route[step.segment + 1] ?? from
        const { x, y } = precise ? { x: precise.x - .5, y: precise.y - .5 } : step
        const along = Math.abs(to.x - from.x) + Math.abs(to.y - from.y) > 0
          ? Math.min(1, Math.hypot(x - from.x, y - from.y) / Math.hypot(to.x - from.x, to.y - from.y)) : 1
        const actor = actorAt(cue.actorId)
        const anchor = { x: Math.round(x), y: Math.round(y) }
        const side = actor ? actorPresentationSize(current.map, actor, anchor) : 1
        view.root.visible = revealedAt(current.map, anchor.x, anchor.y)
          && (!actor || side === actorFootprintSize(actor))
        const offset = side / 2
        const center = { x: x + offset, y: y + offset }
        const fromHeight = actor ? actorGround(current.map, actor, { ...actor, ...from }) : terrainHeightAt(current.map, from.x, from.y)
        const toHeight = actor ? actorGround(current.map, actor, { ...actor, ...to }) : terrainHeightAt(current.map, to.x, to.y)
        // Фигурка без клипа ходьбы приподнимается на каждом шаге — иначе она
        // скользила бы в стойке.
        const bob = view.restPose === 'prone' ? 0 : cue.forced ? .17 * Math.sin(Math.PI * moving)
          : view.model.walkCycle === false ? (precise ?? step).lift * .045 : 0
        const floor = precise && actor
          ? actorGround(current.map, actor, anchor)
          : fromHeight + (toHeight - fromHeight) * along
        view.root.position.set(center.x, floor + bob, center.y)
        const heading = (precise ?? step).heading
        if (heading != null && !cue.forced) face(view.root, heading)
        // Камера ведёт идущего, когда он подходит к краю кадра, но не спорит с
        // игроком, который сам двигает камеру.
        if (view.root.visible && !arenaInFrame() && !current.walk?.enabled && fixedProgress == null && current.animationsEnabled !== false
          && cameraFollowAllowed(now, lastUserCameraAt, userCameraActive)) {
          const ahead = new THREE.Vector3(view.root.position.x, controls.target.y, view.root.position.z)
          if (actor?.kind === 'enemy' && current.passClickThroughAnimation && !isLiveArena(latest.current)) {
            cameraGoal = ahead
          } else if (revealedAt(current.map, cue.to.x, cue.to.y) && walkerNearFrameEdge(ahead.clone().project(camera))) {
            const end = actor ? sceneCenter(actor, cue.to) : { x: cue.to.x + .5, y: cue.to.y + .5 }
            cameraGoal = new THREE.Vector3((ahead.x + end.x) / 2, controls.target.y, (ahead.z + end.y) / 2)
          }
        }
      } else if (cue.kind === 'channel' && cue.channelType === 'teleport' && view && current.map) {
        const { position } = teleportFigureFrame(cue, visualPhase, reduced)
        const visible = Boolean(position && revealedAt(current.map, position.x, position.y))
        if (view.root.visible !== visible) labelsDirty = true
        view.root.visible = visible
        if (position) {
          const actor = actorAt(cue.actorId)
          const center = actor ? sceneCenter(actor, position) : { x: position.x + .5, y: position.y + .5 }
          view.root.position.set(center.x, actor ? actorGround(current.map, actor, position) : terrainHeightAt(current.map, position.x, position.y), center.y)
        }
      } else if (!reduced && cue.kind === 'strike' && view) {
        const from = cue.from ?? actorAt(cue.actorId), to = cue.to ?? actorAt(cue.targetId)
        if (from && to) {
          const actor = actorAt(cue.actorId), target = actorAt(cue.targetId)
          const sourceCenter = actor ? sceneCenter(actor, from) : { x: from.x + .5, y: from.y + .5 }
          const targetCenter = target ? sceneCenter(target, to) : { x: to.x + .5, y: to.y + .5 }
          const dx = targetCenter.x - sourceCenter.x, dy = targetCenter.y - sourceCenter.y
          const length = Math.max(1, Math.hypot(dx, dy))
          const lunge = onFloor(view.restPose) ? 0 : swing?.lunge ?? 0
          if (swing && !onFloor(view.restPose)) view.placement.body.rotation.set(swing.lean, swing.twist, 0)
          view.root.visible = Boolean(current.map && revealedAt(current.map, from.x, from.y))
            && (!actor || actorPresentationSize(current.map, actor, from) === actorFootprintSize(actor))
          view.root.position.set(sourceCenter.x + dx / length * lunge, actor ? actorGround(current.map, actor, { ...actor, ...from }) : terrainHeightAt(current.map, from.x, from.y), sourceCenter.y + dy / length * lunge)
          if (dx || dy) face(view.root, Math.atan2(dx, dy))
        }
      }
      const pose = throwing ? null : poseForCue(cue, cue.kind === 'death' ? fallingPose(actorAt(cue.targetId)) : undefined)
      const animatedId = 'actorId' in cue ? cue.actorId : 'targetId' in cue ? cue.targetId : ''
      const animated = actorViews.get(animatedId)
      if (!reduced && animated && cue.kind === 'condition' && cue.condition === 'stand-up') {
        if (animated.restPose === 'prone') animated.placement.setPose(animated.model, 'prone', proneFrame(progress, true))
      } else if (!reduced && animated && animated.restPose === 'prone' && !throwing && (cue.kind === 'move' || cue.kind === 'strike')) {
        const reach = cue.kind === 'strike' ? Math.sin(Math.PI * progress) : crawl
        animated.placement.setPose(animated.model, 'prone', 1, reach)
      } else if (!reduced && pose && animated && cue.kind !== 'impact' && !(onFloor(pose) && onFloor(animated.restPose))) {
        const frame = pose === 'cast' ? spellFrame?.poseProgress ?? 1 : pose === 'prone' ? proneFrame(progress)
          : swing?.phase ?? walkPhase ?? progress
        if (cue.kind === 'move' && cue.forced) animated.placement.setPose(animated.model, 'hit', progress)
        else animated.placement.setPose(animated.model, pose, frame)
      }
      if (!reduced && cue.kind === 'condition' && cue.condition === 'shove' && cue.sourceActorId && animated?.root.visible) {
        const source = actorViews.get(cue.sourceActorId)
        if (source?.root.visible && !onFloor(source.restPose)) {
          const a = source.root.position, b = animated.root.position
          face(source.root, Math.atan2(b.x - a.x, b.z - a.z))
          const push = THREE.MathUtils.smoothstep(progress, 0, .38) * (1 - THREE.MathUtils.smoothstep(progress, .46, 1))
          source.placement.setPose(source.model, 'attack', .3 * push)
          source.placement.body.position.z = .24 * push
          source.placement.body.rotation.x = .18 * push
          if (!onFloor(animated.restPose) && progress >= .38) {
            const recoil = (progress - .38) / .62
            animated.placement.setPose(animated.model, 'hit', recoil * (cue.resisted ? .45 : 1))
          }
        }
      }
      if (!reduced && cue.kind === 'channel' && cue.channelType === 'summon' && cue.targetId && cue.targetId !== cue.actorId) {
        const figure = actorViews.get(cue.targetId)
        if (figure) {
          figure.root.visible = effectProgress != null
          if (effectProgress != null) {
            figure.root.scale.setScalar(.72 + .28 * THREE.MathUtils.smoothstep(effectProgress, 0, .52))
            figure.model.setPose('spawn', effectProgress)
          }
        }
      }
      const contact = cue.kind === 'strike' ? strikeImpactProgress(cue) : 0
      const result = cue.kind === 'strike' ? attackOutcome(cue) : null
      if (!reduced && ((cue.kind === 'strike' && (result === 'hit' || result === 'critical') && progress >= contact)
        || (cue.kind === 'impact' && cue.tone === 'damage'))) {
        const target = actorAt(cue.targetId)
        const figure = actorViews.get(cue.targetId)
        if (target && figure?.root.visible) {
          const sourceId = cue.kind === 'strike' ? cue.actorId : cue.sourceActorId
          const source = sourceId ? actorAt(sourceId) : undefined
          const sourceAnchor = cue.kind === 'strike' ? cue.from ?? source : cue.from
          const from = cue.kind === 'impact'
            ? impactOriginForCue(cue, current.map, source, Boolean(source && actorViews.get(source.id)?.root.visible))
            : source && sourceAnchor && actorViews.get(source.id)?.root.visible
              && current.map && revealedAt(current.map, sourceAnchor.x, sourceAnchor.y)
              ? sceneCenter(source, sourceAnchor) : undefined
          const to = { x: figure.root.position.x - (figure.reactionX ?? 0), y: figure.root.position.z - (figure.reactionZ ?? 0) }
          const recoil = Math.min(1, (progress - contact) / (1 - contact))
          if (shouldApplyHitPose(figure.restPose)) {
            figure.placement.setPose(figure.model, 'hit', recoil)
            applyReaction(figure, combatHitReaction(from, to, recoil, result === 'critical'))
          }
        }
      }
      // Промах читается уклонением, как в BG3: цель к моменту удара шагает вбок
      // от линии атаки и чуть назад, а к концу такта возвращается на место.
      // Сторона зависит от события и воспроизводится при повторном просмотре.
      // Перехват щитом — не уклонение: там цель стоит и принимает удар.
      if (!reduced && cue.kind === 'strike' && result === 'miss') {
        const targetView = actorViews.get(cue.targetId)
        const target = actorAt(cue.targetId), source = actorAt(cue.actorId)
        const from = cue.from ?? source, to = cue.to ?? target
        if (targetView && target && source && actorViews.get(source.id)?.root.visible
          && targetView.restPose === 'idle' && from && to) {
          const sourceCenter = sceneCenter(source, from)
          const targetCenter = sceneCenter(target, to)
          const side = [...cue.id].reduce((sum, char) => sum + char.charCodeAt(0), 0) % 2 ? 1 : -1
          applyReaction(targetView, combatDodgeReaction(sourceCenter, targetCenter, progress, contact, side))
        }
      }
      if (active.effect) {
        active.effect.group.visible = effectProgress != null && current.lab?.effectOff !== true
        if (effectProgress != null) active.effect.update(reduced && spellFrame ? .78 : effectProgress)
        if (current.lab?.effectOff === true) active.effect.group.visible = false
      }
      applyEffectLights(reduced || current.lab?.effectOff === true ? null : active.effect?.group.visible ? active.effect.group : null)
      // Обычный шаг без магии не меняет пустую текстуру размером со всю карту.
      const drawEffects = cue.kind !== 'move' || current.effectRenderers?.some(renderer => persistentSpellLayers(renderer))
      const board = drawEffects ? boardScene(spell) : null, context = board ? spell.canvas.getContext('2d') : null
      if (board && context) {
        context.clearRect(0, 0, spell.canvas.width, spell.canvas.height)
        const primaryVolume = active.effect?.group.userData.astohanPrimary === true
        const authoredFloor = primaryVolume
          && active.effect?.group.userData.ownsAreaSurface !== true
          && (cue.kind === 'burst' || (cue.kind === 'aura' && cue.auraType === 'spell'))
        if (current.lab?.effectOff !== true && effectProgress != null && isSpellAnimationCue(cue)
          && !(reduced && active.effect) && (!primaryVolume || authoredFloor)) drawBoardEffects(context, board, [createSpellEffectRenderer(
          spellFloorRenderInput(cue, effectProgress, current.animationActors ?? [], reduced, active.effect != null && !authoredFloor),
        )])
        if (current.lab?.effectOff !== true) {
          const actors = current.map ? presentedSpellActors(current.map) : []
          for (const renderer of current.effectRenderers ?? []) persistentSpellLayers(renderer)?.actors(context, board, actors)
        }
        spell.texture.needsUpdate = true
      }
      floating.show(cue, progress, effectProgress, reduced, now, fixedProgress != null)
      if (progress >= 1 && fixedProgress == null) {
        active.effect?.dispose()
        active = null
        applyEffectLights(null)
        restoreActors()
        paintOverlay()
        context?.clearRect(0, 0, spell.canvas.width, spell.canvas.height)
        if (context) spell.texture.needsUpdate = true
        if (!pending.length) setPlaying(false)
      }
    }
    // На ходу переиспользуем буферы. После последнего движения возвращаем
    // полное разрешение и затенение даже у доски, которая обычно засыпает.
    let settleTimer = 0
    function cameraMoving() {
      clearTimeout(settleTimer)
      settleTimer = window.setTimeout(() => {
        settleTimer = 0
        invalidate()
      }, 120)
    }
    let bufferWidth = 0, bufferHeight = 0
    function render(now: number) {
      frameId = 0
      if (disposed || document.hidden || latest.current.suspended) return
      // React уже получил координаты, но sync ещё не поставил их маршрут
      // в очередь. Его invalidate вызовет кадр с согласованным снимком.
      if (latest.current.walk?.enabled && synced !== latest.current) return
      const frameStarted = performance.now()
      try {
        const delta = Math.min(.05, (now - previousTime) / 1000 || 0)
        illusionVisuals.update(delta)
        scoutVisuals.update(delta)
        const motionAllowed = latest.current.animationsEnabled !== false
          && !(active ? combatAnimationUsesReducedMotion(active.cue) : systemPrefersReducedMotion())
        const lab = latest.current.lab
        const width = element.clientWidth, height = element.clientHeight
        if (!width || !height) return
        // Запись width/height очищает WebGL. Между ней и отрисовкой
        // браузер не должен успеть показать пустой холст.
        if (!settleTimer && (bufferWidth !== width || bufferHeight !== height)) {
          const ratio = Math.min(window.devicePixelRatio || 1, BOARD3D_QUALITY[settings.current.quality].maxDpr)
          renderer.setDrawingBufferSize(width, height, ratio)
          renderer.domElement.dataset.pixelRatio = String(ratio)
          pipeline.setSize(width, height)
          bufferWidth = width
          bufferHeight = height
        }
        syncViewOffset()
        // Проверяем до animate и swings.update, чтобы и в последнем кадре
        // тень дошла до конечного положения фигурки, двери или крышки.
        if (active || pending.length || swings.playing || lab?.figurePose) pipeline.invalidateShadows()
        if (lab && !active && !lab.projectedPoses) {
          const { pose, progress } = lab.figurePose ?? { pose: 'idle', progress: 0 }
          for (const actor of actorViews.values()) actor.placement.setPose(actor.model, pose, progress)
        }
        animate(now)
        if (floating.visible) floating.draw(now, width, height, id => {
          const { map, animationActors } = latest.current
          const actor = animationActors?.find(item => item.id === id)
          const view = actorViews.get(id)
          if (!map || !actor || !view?.root.visible || !revealedAt(map, actor.x, actor.y)) return
          const at = view.root.position.clone()
          at.y += view.model.modelHeight + .55
          const screen = pointOnScreen(at, width, height)
          if (screen.y < 0 && pointOnScreen(view.root.position, width, height).y >= 0) screen.y = 0
          if (screen.visible) return screen
        }, lab?.cueProgress != null)
        // Земная проекция остаётся на поверхности. Высоту подставляем после
        // горизонтального шага, чтобы обе анимации могли идти одновременно.
        for (const view of actorViews.values()) {
          const climb = view.climb
          if (!climb) continue
          const t = motionAllowed ? THREE.MathUtils.clamp((now - climb.start) / climb.duration, 0, 1) : 1
          const progress = climb.falling ? t * t : t * t * (3 - 2 * t)
          const height = THREE.MathUtils.lerp(climb.from, climb.to, progress)
          view.root.position.y = climb.floor + height
          view.ring.position.y = .045 - height
          if (view.plumb) {
            view.plumb.scale.y = height
            view.plumb.visible = height > .02
          }
          labelsDirty = true
          pipeline.invalidateShadows()
          if (t >= 1) view.climb = undefined
          else invalidate()
        }
        remoteWalk(delta, motionAllowed)
        if (motionAllowed && (active || pending.length)) terrain?.animate(now)
        if (motionAllowed) burningGround?.update(now / 1000)
        if (motionAllowed && active && !active.visualsSuppressed) {
          const cue = currentVisualCue()
          for (const [id, actor] of actorViews) {
            if (cue && (
              (cue.kind === 'move' && cue.sourceActorId === id) || ('actorId' in cue && cue.actorId === id) || ('targetId' in cue && cue.targetId === id)
              || ('targetIds' in cue && cue.targetIds?.includes(id))
            )) actor.model.update(delta)
          }
        }
        // Интервал фонового таймера не должен снижать автокачество доски.
        if (!residentTick && previousTime && now - previousTime < 250) frameSamples.push(now - previousTime)
        residentTick = false
        previousTime = now
        if (terrain && swings.playing) {
          swings.update(terrain.group, now, swingsEnabled())
          if (highlights || hoveredProp) labelsDirty = true
        }
        const walking = latest.current.walk
        const walker = walking?.enabled && walking.hero ? actorViews.get(walking.hero.id) : undefined
        const map = latest.current.map
        const nextCamera = walker && map ? walk.camera : camera
        if (viewCamera !== nextCamera) {
          walk.clear()
          if (walker) walker.root.rotation.y = Math.PI
          cameraGoal = null
          userCameraActive = false
          viewCamera = nextCamera
          controls.enabled = viewCamera === camera
          pipeline.setCamera(viewCamera)
          labelsDirty = true
        }
        let closeUp = false
        if (walker && map) {
          cameraGoal = null
          closeUp = !walk.update(map, walker.root.position, walker.stand ? walker.height * .8 : walker.height, width / height, now, delta, motionAllowed, Boolean(walker.stand))
          const actor = latest.current.animationActors?.find(item => item.id === walking?.hero?.id)
          if (actor && !active && !pending.length) {
            if (!walker.stand && walk.frame?.moving && projectedPose(actor) === 'idle') {
              gait(walker, actor, walk.frame.heading, walk.frame.travel, delta, motionAllowed)
            } else finishGait(walker, actor)
          }
          labelsDirty = true
        }
        if (cameraGoal) {
          // Плавный подъезд: каждый кадр — доля оставшегося пути.
          const step = new THREE.Vector3(cameraGoal.x - controls.target.x, 0, cameraGoal.z - controls.target.z)
          if (step.lengthSq() < .0004) cameraGoal = null
          else {
            step.multiplyScalar(1 - Math.exp(-delta * 5))
            controls.target.add(step)
            camera.position.add(step)
            labelsDirty = true
          }
        }
        controls.update()
        for (const view of actorViews.values()) {
          const moving = view.model.crouch?.(!!view.crouched, motionAllowed ? delta : 1,
            !view.altitude && !view.climb && !view.stand)
          if (moving != null) pipeline.invalidateShadows()
          if (moving) invalidate()
        }
        const life = residents.frame(latest.current, motionAllowed && !lab && !systemPrefersReducedMotion()
          && (walker != null || !audience.reserved(latest.current)),
          now / 1000, delta, pointOnScreen, width, height, residentLine.current)
        if (life.moving) {
          pipeline.invalidateShadows()
          labelsDirty = true
        }
        if (labelsDirty || active?.cue.kind === 'move' || active?.cue.kind === 'strike') drawLabels()
        const shaking = shakeUntil > now
        const shake = shaking
          ? new THREE.Vector3(Math.sin(now * .09) , Math.sin(now * .13 + 1.3) * .6, Math.cos(now * .11)).multiplyScalar(shakeStrength * ((shakeUntil - now) / SHAKE_MS))
          : null
        if (shake) camera.position.add(shake)
        if (terrain) {
          // За плечом освобождаем обзор только своего героя, иначе стены
          // перед другими участниками становятся прозрачными издалека.
          crownTargets.length = 0
          for (const view of actorViews.values()) {
            if (view.defeated || !view.root.visible || (walker && view !== walker)) continue
            view.root.getWorldPosition(crownTarget)
            crownTargets.push({ x: crownTarget.x, y: crownTarget.y + view.height * .55, z: crownTarget.z, radius: walker ? .72 : undefined })
          }
          terrain.setSeeThroughTargets(crownTargets)
          terrain.updatePropVisibility(viewCamera)
        }
        for (const view of actorViews.values()) {
          if (view.activeTurn) {
            const pulse = motionAllowed && !lab && active
              ? .05 * (1 + Math.sin(now / 270)) : .05
            view.ring.scale.setScalar(1.08 + pulse)
            view.ring.material.opacity = .92 + pulse * .7
          }
          if (view.marker) {
            const low = onFloor(view.restPose)
            const { anchor, value } = view.marker
            anchor.visible = view.root.visible && value.object.visible && (!view.defeated || low || view.restPose !== 'idle')
            if (anchor.visible) {
              anchor.position.copy(view.root.position)
              anchor.scale.setScalar(low ? .65 : 1)
              if (low) anchor.position.y += (view.placement.floorHeight ?? .45) + .18 - value.object.position.y * .65
            }
          }
        }
        pipeline.setTiltShiftStrength(walker ? 0 : tiltShiftStrength(camera.zoom / fitZoom))
        if (groundItems.update(now, motionAllowed, id => {
          const view = actorViews.get(id)
          return view?.restPose === 'idle' && !view.walkTarget && !view.stand && !cueActsOnActor(currentVisualCue(), id)
        })) {
          renderer.domElement.dataset.itemFlight = 'true'
          invalidateScene()
        } else delete renderer.domElement.dataset.itemFlight
        if (spellAim?.tick(now / 1000, delta)) invalidate()
        const staging = !walker && latest.current.royalAudience && motionAllowed && !active && !pending.length && terrain
        if (!staging) audience.stop()
        if (!staging || !audience.play(now, latest.current, staging.propsReady && labActorsReady(), staging.updatePropVisibility, overlay.mesh)) {
          // При упоре в стену камера внутри головы. Скрываем модель на
          // время кадра, не меняя видимость самого участника в проекции.
          const visible = walker?.model.visible
          if (walker && closeUp) walker.model.visible = false
          pipeline.render(Boolean(settleTimer || (walker && (walk.frame?.moving || active?.cue.kind === 'move'))))
          if (walker && closeUp) walker.model.visible = Boolean(visible)
        }
        // Пламя живёт само: пока земля горит, доска не засыпает.
        if (burningGround && motionAllowed) invalidate()
        if (lab) {
          const data = renderer.domElement.dataset
          data.labRevision = String(lab.revision)
          data.labReady = String(labActorsReady() && (!pending.length || active != null)
            && (lab.cueProgress == null || active != null))
          data.labActors = String(actorViews.size)
          data.labCue = active?.cue.kind ?? ''
          data.labEffects = String(active?.effect != null)
          data.labEffectVisible = String(active?.effect?.group.visible === true)
          data.labEffectOff = String(lab.effectOff === true)
          data.labMarkers = String([...actorViews.values()].filter(view => view.marker?.anchor.visible).length)
          data.labErrors = [...actorViews.values()].flatMap(({ loadError, model }) => [loadError, model.equipmentError?.message]).filter(Boolean).join('\n')
          data.drawCalls = String(renderer.info.render.calls)
          data.triangles = String(renderer.info.render.triangles)
        }
        if (shake) camera.position.sub(shake)
        trackPointShadowDisposal()
        renderedFrames += 1
        renderer.domElement.dataset.frames = String(renderedFrames)
        measuredFrames += 1
        const renderMs = performance.now() - frameStarted
        measuredRenderMs += renderMs
        renderSamples.push(renderMs)
        if (renderSamples.length > 240) renderSamples.shift()
        if (frameSamples.length > 240) frameSamples.shift()
        if (now - measuredSince >= 1000) {
          // Диагностика остаётся в DOM-атрибутах, не загромождая игровой экран.
          renderer.domElement.dataset.fps = (measuredFrames * 1000 / (now - measuredSince)).toFixed(1)
          if (fpsOutput.current) fpsOutput.current.textContent = `${Math.round(measuredFrames * 1000 / (now - measuredSince))} FPS`
          renderer.domElement.dataset.renderMs = (measuredRenderMs / measuredFrames).toFixed(1)
          const percentile = (values: number[]) => values.length ? [...values].sort((a, b) => a - b)[Math.floor((values.length - 1) * .95)].toFixed(2) : ''
          renderer.domElement.dataset.renderP95Ms = percentile(renderSamples)
          renderer.domElement.dataset.frameP95Ms = percentile(frameSamples)
          renderer.domElement.dataset.drawCalls = String(renderer.info.render.calls)
          renderer.domElement.dataset.triangles = String(renderer.info.render.triangles)
          renderer.domElement.dataset.memoryGeometries = String(renderer.info.memory.geometries)
          renderer.domElement.dataset.memoryTextures = String(renderer.info.memory.textures)
          renderer.domElement.dataset.queueLength = String(pending.length + (active ? 1 : 0))
           renderer.domElement.dataset.idle = shouldContinueBoard3DAnimation({
             fpsEnabled: fpsEnabled.current,
             active: active != null || life.visible,
             pending: pending.length,
             cameraGoal: cameraGoal != null || swings.playing,
             shakeUntil,
             now,
             labBenchmark: Boolean(lab?.benchmark && lab?.continuous !== false),
           }) ? 'active' : 'sleep'
          publishModelDiagnostics()
          // Медиана интервала между кадрами непрерывной отрисовки (анимация,
          // камера): простой без движения сюда не попадает и за тормоза не идёт.
          if (autoQuality.current && frameSamples.length >= 30) {
            const median = [...frameSamples].sort((a, b) => a - b)[Math.floor(frameSamples.length / 2)]
            const current = settings.current.quality
            const next: Board3DQuality | null = current === 'high' ? 'balanced' : current === 'balanced' ? 'low' : null
            if (median > AUTO_QUALITY_FRAME_MS && next) {
              lowerQuality.current(next)
              frameSamples.length = 0
              renderer.domElement.dataset.autoQuality = next
            }
          }
          measuredFrames = 0; measuredRenderMs = 0; measuredSince = now
        }
        if (shouldContinueBoard3DAnimation({
          fpsEnabled: fpsEnabled.current,
          active: active != null || floating.visible || life.moving,
          pending: pending.length,
          cameraGoal: cameraGoal != null || swings.playing,
          shakeUntil,
          now,
          labBenchmark: Boolean(lab?.benchmark && lab?.continuous !== false),
        })) invalidate()
        else if (life.visible && !residentTimer) {
          // Отдельный ритм мирной сцены, без постоянного цикла на пустой карте.
          residentTimer = window.setTimeout(() => {
            residentTimer = 0
            if (!frameId) { residentTick = true; invalidate() }
          }, 38)
        }
      } catch {
        latest.current.onUnavailable('Не удалось отрисовать 3D-карту.')
      } finally {
        spellAim?.restore()
        groundItems.restore()
        if (retiredTerrain) {
          retiredTerrain.dispose()
          retiredTerrain = null
          diagnostics.disposed += 1
        }
      }
    }
    function reset(opening = false) {
      previousAngle = undefined
      controls.minPolarAngle = .22
      const map = latest.current.map
      if (!map) return
      const points: Array<{ x: number; y: number }> = []
      for (let y = 0; y < map.height; y++) for (let x = 0; x < map.width; x++) if (revealedAt(map, x, y)) points.push({ x, y })
      if (!points.length) points.push({ x: 0, y: 0 })
      const minX = Math.min(...points.map((point) => point.x)), maxX = Math.max(...points.map((point) => point.x))
      const minY = Math.min(...points.map((point) => point.y)), maxY = Math.max(...points.map((point) => point.y))
      const heights = visibleTerrainHeightRange(map)
      controls.target.set((minX + maxX + 1) / 2, (heights.min + heights.max) / 2, (minY + maxY + 1) / 2)
      const distance = Math.max(maxX - minX + 1, maxY - minY + 1, heights.max - heights.min + 2) * 2 + 30
      const arena = latest.current.themeKey === 'combat-lab' && !latest.current.lab
      const furnished = map.generator?.id === 'combat-lab-library' && map.props.some(prop => prop.blocksMove)
      const liveArena = isLiveArena(latest.current)
      if (liveArena) cameraGoal = null
      const direction = liveArena ? new THREE.Vector3(3, 11, 16)
        : furnished ? new THREE.Vector3(5, 14, 15) : new THREE.Vector3(arena ? 2 : 10, 17, 13)
      camera.position.copy(controls.target).add(direction.normalize().multiplyScalar(distance))
      camera.far = Math.max(500, distance * 4)
      camera.updateProjectionMatrix()
      controls.update()
      camera.zoom = latest.current.lab?.figurePose ? 1
        : boardCameraFitZoom(camera, { minX, minY, maxX, maxY }, element.clientWidth, element.clientHeight, heights, arena ? 54 : undefined)
      // Крыши складов и колоннады выходят за пределы игровой сетки.
      if (furnished && !latest.current.lab?.figurePose) camera.zoom *= .9
      fitZoom = camera.zoom
      if (liveArena && opening) {
        // На старте вписываем бойцов. Home оставляет в кадре весь открытый рельеф.
        const fighters = (latest.current.animationActors ?? []).filter(actor => revealedAt(map, actor.x, actor.y))
        if (fighters.length) {
          const bounds = fighters.map(actor => {
            const center = sceneCenter(actor)
            const radius = actorPresentationSize(map, actor) / 2
            return { minX: center.x - radius, maxX: center.x + radius - 1, minY: center.y - radius, maxY: center.y + radius - 1 }
          })
          const area = {
            minX: Math.min(...bounds.map(b => b.minX)), maxX: Math.max(...bounds.map(b => b.maxX)),
            minY: Math.min(...bounds.map(b => b.minY)), maxY: Math.max(...bounds.map(b => b.maxY)),
          }
          const limit = boardCameraFitZoom(camera, area, element.clientWidth, element.clientHeight, heights, 140)
          camera.zoom = Math.max(fitZoom, Math.min(fitZoom * 2, limit * .9))
        }
      }
      camera.updateProjectionMatrix()
      controls.update()
      invalidate()
    }
    let lastCatalog = settings.current.catalog
    let lastQuality = ''
    let lastBackdropStyle: BoardBackdropStyle | '' = ''
    function sync() {
      const current = latest.current, map = current.map
      carry?.sync()
      if (!map || disposed) return
      if (current.suspended) {
        groundItems.clear()
        if (!synced.suspended) {
          walk.clear()
          leave()
          revealInteractions(false)
          residents.pause(residentLine.current)
          audience.stop()
          skip()
          if (frameId) cancelAnimationFrame(frameId)
          frameId = 0
        }
        // Сервер продолжает партию. На возврате сразу показываем её текущее
        // состояние без воспроизведения пропущенных анимаций и звуков.
        knownBatch = current.visualBatch?.id
        unseenBattleLogSuffix(current.battleLog ?? [], seenBattleEvents)
        synced = current
        return
      }
      if (synced.suspended) {
        previousTime = 0
        measuredSince = performance.now()
        resize()
      }
      synced = current
      if (aimCursor.current) aimCursor.current.hidden = !current.cells.some(cell => cell.aimTarget && `${cell.x},${cell.y}` === hoverKey)
      if (!current.walk || current.walk.combat) revealInteractions(false)
      labelsDirty = true
      const qualityKey = settings.current.quality, profile = BOARD3D_QUALITY[qualityKey]
      const qualityChanged = lastQuality !== qualityKey
      if (qualityChanged) {
        // Карта теней пересоздаётся под новый размер при следующем кадре.
        sun.shadow.mapSize.set(profile.shadowSize, profile.shadowSize)
        sun.shadow.dispose(); sun.shadow.map = null; sun.shadow.mapPass = null
        pipeline.configure({ ambientOcclusion: profile.ambientOcclusion, ambientOcclusionScale: profile.ambientOcclusionScale, bloom: profile.bloom, tiltShift: profile.tiltShift })
        lastQuality = qualityKey
        measuredFrames = 0; measuredRenderMs = 0; measuredSince = performance.now()
        renderSamples = []; frameSamples = []; previousTime = 0
        renderer.domElement.dataset.quality = qualityKey
        bufferWidth = 0
        resize()
      }
      renderer.shadowMap.enabled = current.lighting !== false && profile.shadows
      const nighttime = current.lighting !== false && current.nighttime === true
      const style = `${Boolean(current.walk?.enabled)}:${current.lighting}:${nighttime}:${current.artUrl}:${current.artMode}:${current.themeKey}:${profile.pointLightShadows}:${pipeline.active}:${profile.detail}:${profile.floorRelief}:${profile.grassStyle}`
      const signatures = mapSignaturesFor(map)
      const referenceSame = lastMap === map
      const contentChanged = Boolean(terrainSignature && terrainSignature !== signatures.staticKey)
      if (referenceSame) diagnostics.referenceSame += 1
      if (contentChanged) diagnostics.contentChanged += 1
      lastMap = map
      const mapChanged = terrainSignature !== signatures.staticKey
      // Дверь и сундук сравниваются до пересборки: подвижной створке нужен
      // свой узел в новой сцене.
      if (mapChanged) swings.observe(map, swingsEnabled())
      const styleChanged = terrainStyle !== style
      const backdropChanged = lastBackdropStyle !== settings.current.backdropStyle
      // Смена качества эффекта не требует пересборки неподвижного окружения.
      // Свежая проекция также обновляет маску уже начатого действия.
      if (active && (mapChanged || styleChanged || qualityChanged)) {
        active.effect?.dispose()
        active.cue = cueForQuality(active.cue, qualityKey)
        active.effect = active.visualsSuppressed || !shouldCreateSpellEffect3D(current.animationsEnabled, combatAnimationUsesReducedMotion(active.cue), usesProjectedFigure(active.cue, current.persistentSpellEffects), isSpellAnimationCue(active.cue)) ? null : createSpellEffect3D(active.cue, effectActors(), map)
          ?? createCombatEffect3D(active.cue, effectActors(), map)
        if (active.effect) scene.add(active.effect.group)
      }
      if (mapChanged || styleChanged || backdropChanged) {
        const preparedAt = performance.now()
        // Сумрак карты: в подземелье солнце гаснет, огни берут своё.
        const terrainDarkness = current.lighting === false ? 0 : boardDarkness(map, (x, y) => cellAt(map, x, y))
        const darkness = nighttime ? terrainDarkness + (1 - terrainDarkness) * .46 : terrainDarkness
        // Природная порода темнее кладки: пещере нужна подсветка, склепу — нет.
        const solid = themeSolidKind(map)
        const natural = solid === 'rock' ? 1 : solid === 'mixed' ? .5 : 0
        const ambience = lightingForDarkness(darkness, natural)
        if (mapChanged || styleChanged) {
          const css = getComputedStyle(element)
          palette = boardPaletteFrom((name) => css.getPropertyValue(name))
          sun.intensity = ambience.sun
          // В подземелье остаток солнца — холодный лунный ключ, заливка
          // сине-бирюзовая, а огни тёплые: пятна огня читаются на холодной тени.
          sun.color.set(ambience.sunColor)
          hemisphere.intensity = ambience.hemisphere
          hemisphere.color.set(ambience.hemisphereSky)
          hemisphere.groundColor.set(ambience.hemisphereGround)
          scene.environmentIntensity = ambience.environment
          renderer.toneMappingExposure = ambience.exposure
          pipeline.setWarmth(ambience.warmth)
          renderer.domElement.dataset.coolness = ambience.cool.toFixed(2)
          renderer.domElement.dataset.darkness = darkness.toFixed(2)
          renderer.domElement.dataset.sunIntensity = sun.intensity.toFixed(2)
        } else {
          terrain?.setBackdropStyle(settings.current.backdropStyle)
        }
        // Фон — в тон окрестностям места: лес, луг, горы или толща камня.
        const [backdropCenter, backdropEdge] = dungeonBackdrop(surroundingsBackdrop(map, settings.current.backdropStyle), ambience.cool, natural)
        const nextBackdropKey = `${settings.current.backdropStyle}:${backdropCenter}:${backdropEdge}`
        if (backdropKey !== nextBackdropKey) {
          const next = createBoardBackdropTexture(backdropCenter, backdropEdge, settings.current.backdropStyle)
          if (next) {
            backdrop?.dispose()
            backdrop = next
            scene.background = next
            backdropKey = nextBackdropKey
          }
        }
        if (mapChanged || styleChanged) {
          // Новая сцена берёт ссылку на общий набор местности до освобождения
          // старой. В кадре остаётся лишь геометрия свежей проекции.
          const previous = terrain
          terrain = createBoard3DScene(map, { propTemplates, floorSources, showGrid: false, liveDoors: swings.liveDoors, fallingProps: swings.fallingProps, palette, lighting: current.lighting, pointLightShadows: profile.pointLightShadows, roofMode: settings.current.roofMode, backdropStyle: settings.current.backdropStyle, artUrl: current.artUrl, artMode: current.artMode, artOverlayOpacity: pipeline.active ? BOARD3D_LIGHTING.linearArtOverlayOpacity : undefined, landscapeDetail: profile.detail, darkness, floorParallax: profile.detail !== 'minimal', floorRelief: profile.floorRelief, grassStyle: profile.grassStyle, onReady: invalidateScene })
          if (previous) {
            previous.group.removeFromParent()
            // Three освобождает шейдер вместе с последним материалом. Сохраняем
            // его до первого кадра новой карты, не рисуя старую геометрию.
            if (!retiredTerrain && !document.hidden) retiredTerrain = previous
            else { previous.dispose(); diagnostics.disposed += 1 }
          }
          diagnostics.created += 1
          diagnostics.rebuilds += 1
          diagnostics.rebuildReason = !terrainSignature ? 'initial' : mapChanged ? 'content-changed' : 'style-changed'
          diagnostics.syncReason = !terrainSignature ? 'initial' : mapChanged ? 'content-changed' : 'style-changed'
          diagnostics.prepMs = performance.now() - preparedAt
          scene.add(terrain.group)
          if (mapChanged) {
            const heights = visibleTerrainHeightRange(map)
            const bounds = { minX: 0, minZ: 0, maxX: map.width, maxZ: map.height, minY: heights.min, maxY: heights.max + 2 }
            fitSunShadow(sun, bounds)
            pipeline.setSceneBounds(bounds)
          }
          terrainSignature = signatures.staticKey; terrainStyle = style
        }
        lastBackdropStyle = settings.current.backdropStyle
      } else diagnostics.syncReason = referenceSame ? 'reference-same' : 'content-same'
      terrain?.setRoofMode(settings.current.roofMode)
      sun.castShadow = current.lighting !== false && profile.shadows
      const catalogChanged = lastCatalog !== settings.current.catalog
      lastCatalog = settings.current.catalog
      const visibleActors = (current.animationActors ?? []).filter((actor) => revealedAt(map, actor.x, actor.y))
      for (const [id, view] of actorViews) if (!visibleActors.some((actor) => actor.id === id) || catalogChanged) {
        disposeActorView(id, view)
      }
      syncPersistentSpellVisuals(map)
      illusionVisuals.sync((current.impressions ?? []).filter(i => revealedAt(map, i.point.x, i.point.y)), p => {
        const at = exactAnchor(p.point, p)
        return new THREE.Vector3(at?.x ?? p.x + .5, terrainHeightAt(map, p.x, p.y), at?.y ?? p.y + .5)
      })
      scoutVisuals.sync(latest.current.scouts ?? [], p => new THREE.Vector3(p.x + .5, terrainHeightAt(map, p.x, p.y), p.y + .5))
      syncBurningGround(map)
      const concentrated = new Set((current.persistentSpellEffects ?? []).flatMap(effect => effect.kind === 'concentration' ? [effect.actorId] : []))
      for (const actor of visibleActors) {
        // В партии старый локальный выбор не должен скрывать внешность героя или превращение.
        const override = current.lab || actor.kind !== 'hero' ? settings.current.models[actor.id] : undefined
        const modelKey = actor.shapeModelKey ?? override ?? actor.modelKey
        const side = actorPresentationSize(map, actor)
        const stature = actor.appearance?.version === 2 ? actor.appearance.stature ?? '' : ''
        const customization = modelKey ? '' : JSON.stringify(actor.appearance?.customization ?? null)
        const key = `${modelKey}:${actor.shapeModelKey ?? ''}:${actor.appearance?.version ?? ''}:${actor.appearance?.profile ?? ''}:${stature}:${customization}:${actor.species ?? ''}:${actor.archetype}:${actor.kind}:${actor.label}:${actor.color}:${side}:${!!current.freeCombat}`
        let view = actorViews.get(actor.id)
        if (view && view.key !== key) {
          disposeActorView(actor.id, view); view = undefined
        }
        if (!view) {
          const input = { ...actor, modelKey }
          const entry = resolveModelProfile(input, settings.current.catalog)
          // У публичной формы свой рост. Внешность героя остаётся входом для экипировки.
          const height = actorFigureHeight(actor.shapeModelKey ? { ...input, appearance: undefined } : input, entry, side, entry.height ?? 1.25)
          const model = createProceduralActorModel(input, settings.current.catalog, height)
          const cue = currentVisualCue()
          if (cue?.kind === 'strike' && cue.actorId === actor.id) applyStrikeAppearance(model, cue)
          const root = new THREE.Group()
          root.rotation.order = 'YXZ'
          const placement = createFigurePlacement(root, side, !!current.freeCombat)
          placement.body.add(model)
          const equipmentChanged = () => {
            placement.invalidate()
            const view = actorViews.get(actor.id)
            if (view && onFloor(view.restPose) && !cueActsOnActor(currentVisualCue(), actor.id)) {
              placement.setPose(view.model, view.restPose!, 1)
            }
            invalidateScene()
          }
          model.onEquipmentChange = equipmentChanged
          const ring = new THREE.Mesh(new THREE.RingGeometry(.405 * side - .068, .405 * side, 40), new THREE.MeshBasicMaterial({ color: actor.color ?? '#e2bb72', transparent: true, opacity: .90, side: THREE.DoubleSide }))
          ring.rotation.x = -Math.PI / 2; ring.position.y = .045
          // Тень наследует видимость и движение фигуры, включая исчезновение
          // при телепортации. В аудиенции кольца временно скрыты отдельно.
          const contact = contacts.create(side)
          root.add(ring, contact); scene.add(root)
          view = { root, placement, model, ring, contact, key, defeated: Boolean(actor.defeated), height, abort: new AbortController() }; actorViews.set(actor.id, view)
          diagnostics.created += 1
          if (entry.url) {
            const expected = view
            expected.loading = true
            void createActorModel(input, { manifest: settings.current.catalog, height, signal: AbortSignal.any([sceneAbort.signal, view.abort.signal]) }).then((loaded) => {
              diagnostics.created += 1
              if (disposed || actorViews.get(actor.id) !== expected) { loaded.dispose(); diagnostics.disposed += 1; return }
              residents.remove(actor.id)
              expected.stand?.(); expected.stand = undefined
              placement.body.remove(expected.model); expected.model.dispose(); diagnostics.disposed += 1
              expected.model = loaded; placement.body.add(loaded)
              loaded.onEquipmentChange = equipmentChanged
              labelsDirty = true
              const currentActor = latest.current.animationActors?.find((item) => item.id === actor.id) ?? actor
              expected.contact.visible = renderer.shadowMap.enabled && contacts.visible(loaded, currentActor.kind, latest.current.conditions?.[actor.id])
              const cue = currentVisualCue()
              const acting = cueActsOnActor(cue, actor.id)
              if (cue?.kind === 'strike' && cue.actorId === actor.id) applyStrikeAppearance(loaded, cue)
              else loaded.setAppearance(currentActor.appearance)
              // Следующий кадр применит фазу текущего такта к загруженной модели.
              settleActor(currentActor, expected, true)
              if (cue && acting && !combatAnimationUsesReducedMotion(cue)) loaded.update(.001)
              if (loaded.source !== 'glb') {
                expected.loadError = `Модель «${entry.name_ru ?? entry.key}» недоступна.`
                setModelWarning(`${expected.loadError} Используется встроенная фигурка.`)
              }
              invalidateScene()
            }).catch(() => { /* Отмена при уходе с карты не является ошибкой игрока. */ }).finally(() => {
              expected.loading = false
              if (latest.current.lab) invalidate()
            })
          } else if (model.loadBlenderFigure && settings.current.catalog !== DEFAULT_ACTOR_MODEL_MANIFEST) {
            // Сначала дождёмся публичного профиля. При смене стартового
            // каталога доска заново создаёт все виды и отменяет их запросы.
            const expected = view
            expected.loading = true
            const signal = AbortSignal.any([sceneAbort.signal, view.abort.signal])
            void model.loadBlenderFigure({ signal }).then(() => {
              if (!signal.aborted && model.blenderFigure) { labelsDirty = true; equipmentChanged() }
            }).catch(() => { /* Уход с карты отменяет загрузку. */ }).finally(() => {
              expected.loading = false
              if (latest.current.lab) invalidate()
            })
          }
        }
        view.crouched = actor.crouched
        const altitude = (actor.altitudeFeet ?? 0) / 5
        if (view.altitude !== altitude && (altitude || view.altitude)) {
          if (!view.plumb) {
            const geometry = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(0, -1, 0)])
            view.plumb = new THREE.Line(geometry, new THREE.LineBasicMaterial({ color: 0xffdfa1, transparent: true, opacity: .8 }))
            view.plumb.raycast = () => {}
            view.root.add(view.plumb)
          }
          const floor = actorGround(map, actor) - altitude
          const falling = current.visualBatch?.events.some(e => e.event_type === 'ActorMoved'
            && e.target_ids?.includes(actor.id) && e.payload?.trigger === 'fall') ?? false
          view.climb = view.altitude == null ? undefined : {
            from: Math.max(0, view.root.position.y - floor), to: altitude, floor, start: performance.now(), falling,
            duration: falling ? 460 : altitude === 0 && view.altitude > 1 ? 1250 : 400,
          }
          view.plumb.visible = altitude > 0
          view.plumb.scale.y = altitude
          view.ring.position.y = .045 - altitude
        }
        view.altitude = altitude
        const cue = currentVisualCue()
        if (!(cue?.kind === 'strike' && cue.actorId === actor.id)) view.model.setAppearance(actor.appearance)
        view.defeated = Boolean(actor.defeated)
        const conditions = current.conditions?.[actor.id]
        view.contact.visible = renderer.shadowMap.enabled && contacts.visible(view.model, actor.kind, conditions)
        const focus = concentrated.has(actor.id)
        if (conditions?.length || focus) {
          if (!view.marker) {
            const value = createCombatMarker()
            const anchor = new THREE.Group()
            anchor.add(value.object)
            view.marker = { value, anchor }
            // Метка следует за фигурой отдельно от её Box3 выбора.
          }
          const pose = projectedPose(actor)
          const low = pose === 'prone' || pose === 'unconscious' || pose === 'death'
          view.marker.value.update(conditions, focus, low ? .38 + view.height * .18 : view.height + .2)
          const { anchor, value } = view.marker
          if (value.object.visible && !anchor.parent) uiScene.add(anchor)
          if (!value.object.visible) anchor.removeFromParent()
        } else if (view.marker) {
          view.marker.value.dispose()
          view.marker.anchor.removeFromParent()
          view.marker = undefined
        }
      }
      for (const layer of [overlay, spell]) {
        if (layer.geometryKey !== signatures.geometryKey) {
          // И слой эффектов должен иметь размер карты до первой анимации.
          boardScene(layer)
          layer.mesh.geometry.dispose()
          diagnostics.disposed += 1
          layer.mesh.geometry = createTerrainSurfaceGeometry(map)
          layer.geometryKey = signatures.geometryKey
          diagnostics.created += 1
        }
      }
      const fresh: CombatAnimationCue[] = []
      // Зритель может перемотать запись назад. Одни и те же события при
      // повторном просмотре снова проигрываются, а игра по-прежнему их помнит.
      if (current.campaignId === 'combat-lab-playback' && current.visualBatch?.id !== knownBatch) seen.clear()
      if (current.lab && current.visualBatch?.id !== knownBatch) {
        skip()
        seen.clear()
        for (const view of actorViews.values()) view.root.rotation.y = 0
        knownBatch = undefined
      }
      if (current.visualBatch && current.visualBatch.id !== knownBatch) {
        knownBatch = current.visualBatch.id
        for (const event of current.visualBatch.events) {
          const points = event.payload?.combat_path
          if (event.event_type !== 'ActorMoved' || !Array.isArray(points) || points.length < 2
              || !points.every(p => Number.isFinite(p?.x) && Number.isFinite(p?.z))) continue
          const key = String(event.event_id ?? `${event.command_id ?? 'event'}:${event.event_type}:${event.state_version_after ?? ''}`)
          motionPaths.set(key, points)
          if (motionPaths.size > 256) motionPaths.delete(motionPaths.keys().next().value!)
        }
        fresh.push(...combatAnimationCuesFromEvents(current.visualBatch.events.filter(event => event.event_type !== 'ActorMoved' || event.payload?.walk_version !== 1)))
      }
      // Бюджет пакета — только на новые записи журнала, как и в 2D.
      const newEntries = unseenBattleLogSuffix(current.battleLog ?? [], seenBattleEvents)
      for (const entry of newEntries) {
        const path = entry.combatPath
        if (path && path.length > 1 && path.every(p => Number.isFinite(p?.x) && Number.isFinite(p?.z))) {
          motionPaths.set(String(entry.id), path)
          if (motionPaths.size > 256) motionPaths.delete(motionPaths.keys().next().value!)
        }
      }
      fresh.push(...combatAnimationCuesFromBattleLog(newEntries))
      // Если пришла только проекция комнаты, переход виден по смене позы.
      // При первом подключении и смене модели сразу ставим конечный кадр.
      if (!current.lab && !catalogChanged) for (const actor of visibleActors) {
        const before = actorViews.get(actor.id)?.restPose, after = projectedPose(actor)
        if (!((before === 'idle' && after === 'prone') || (before === 'prone' && after === 'idle'))) continue
        const condition = after === 'prone' ? 'prone' : 'stand-up'
        if ([currentVisualCue(), ...pending, ...fresh].some(c => c?.kind === 'move' && c.actorId === actor.id && c.thrownAlly != null)) continue
        if ([currentVisualCue(), ...pending, ...fresh].some(c => c?.kind === 'condition' && c.targetId === actor.id && c.condition === condition)) continue
        fresh.push({ id: `stance:${actor.id}:${condition}:${performance.now()}`, kind: 'condition', targetId: actor.id,
          condition, durationMs: after === 'prone' ? 660 : 780, label: after === 'prone' ? 'Лежит' : 'Подъём' })
      }
      const unseen = fresh.filter((cue) => { if (seen.has(cue.id)) return false; seen.add(cue.id); return true })
      if (seen.size > 1500) { const recent = [...seen].slice(-750); seen.clear(); recent.forEach((id) => seen.add(id)) }
      // Быстрый просмотр стенда пропускает позы и эффекты. Показываем
      // результат сразу по новому событию, не задерживая следующий ход.
      const quick = !document.hidden && quickLabResults()
      if (quick && unseen.length) {
        const now = performance.now()
        for (const cue of unseen) if (cue.kind !== 'condition') floating.show(cue, 1, 1, true, now)
      }
      if (document.hidden || (current.animationsEnabled === false && (!current.combatAudio || current.combatAudio.getSettings().muted))) skip(quick)
      else if (unseen.length) {
        const fallen = new Set(visibleActors.filter(actor => {
          const previous = actorViews.get(actor.id)?.restPose
          const next = projectedPose(actor)
          return previous != null && !onFloor(previous) && (next === 'unconscious' || next === 'death')
            && !shouldDeferDefeat(actor.id, currentVisualCue(), pending)
        }).map(actor => actor.id))
        const npc = (id: string) => visibleActors.some(actor => actor.id === id && actor.kind !== 'hero')
        // Даём прочесть замах и исход. Бюджет на всю группу врагов сохраняется.
        const cues = withProjectedFalls(unseen, fallen).map(cue => cue.kind === 'strike' && npc(cue.actorId) && !combatAnimationUsesReducedMotion(cue)
          ? { ...cue, durationMs: Math.round(cue.durationMs * 1.25) } : cue)
        const paced = fitCombatAnimationBudget(paceCombatCuesPerActor(cues, npc, 2200))
        pending = [...pending, ...paced].slice(-COMBAT_ANIMATION_QUEUE_LIMIT)
        setPlaying(true)
      }
      // Позиции ставятся после постановки новых реплик: фигурка, чей ход ещё
      // в очереди, ждёт на старте, а не в конечной клетке снимка.
      for (const actor of visibleActors) {
        const view = actorViews.get(actor.id)
        const animating = cueActsOnActor(currentVisualCue(), actor.id)
        if (actor.seatId || !actor.activity || animating || current.passClickThroughAnimation || projectedPose(actor) !== 'idle') residents.remove(actor.id)
        if (view && !animating) {
          placeActor(actor, view)
          settleActor(actor, view)
        }
      }
      const drops = visibleGroundItems(current.droppedItems ?? [], current.battleLog ?? [], current.visualBatch,
        cell => revealedAt(map, cell.x, cell.y), id => !!actorViews.get(id)?.root.visible)
      groundItems.sync(drops, item => {
        const p = item.point ? onBoard(item.point) : { x: item.x + .5, y: item.y + .5 }
        return new THREE.Vector3(p.x, terrainHeightAt(map, item.x, item.y), p.y)
      }, current.animationsEnabled === false || document.hidden || systemPrefersReducedMotion()
        ? undefined : id => actorViews.get(id)?.root)
      const preview = current.freeCombat?.preview ?? current.fieldSpellPreview
      if (preview?.throwArc && preview.path.length) {
        const aim = (point: CombatPoint) => {
          const { x, y } = onBoard(point)
          return new THREE.Vector3(x, terrainHeightAt(map, Math.floor(x), Math.floor(y)), y)
        }
        throwAim(aim(preview.path[0]), aim(preview.point), preview.valid)
      } else throwAim()
      if (preview?.spellId && !spellAim) {
        spellAim = createBoardSpellAim()
        scene.add(spellAim.ground, spellAim.arc, spellAim.hand)
      }
      if (spellAim) {
        const hero = preview?.spellId && !active && !pending.length && !current.lab && !current.walk?.enabled
          && visibleActors.find(actor => actor.id === current.focusActorId && actor.kind === 'hero' && !actor.defeated)
        const view = hero ? actorViews.get(hero.id) : undefined
        spellAim.update(map, preview, actorViews.values(), current.animationsEnabled === false || systemPrefersReducedMotion(),
          current.fieldSpellCells, view?.restPose === 'idle' && !view.stand ? view : undefined)
      }
      paintOverlay()
      paintTargetPreview()
      publishDiagnostics(map.catalogRevision ?? LEGACY_CATALOG_REVISION)
      invalidateScene()
    }
    function resize() {
      if (latest.current.suspended || !element.clientWidth || !element.clientHeight) return
      labelsDirty = true
      const width = Math.max(1, element.clientWidth), height = Math.max(1, element.clientHeight)
      if (bufferWidth && (bufferWidth !== width || bufferHeight !== height)) cameraMoving()
      const aspect = width / height
      camera.left = -7 * aspect; camera.right = 7 * aspect; camera.top = 7; camera.bottom = -7
      camera.updateProjectionMatrix()
      if (latest.current.map && shouldInitialFitBoardCamera(width, height, initialCameraFit, Boolean(saved))) {
        // Первый ResizeObserver часто приходит после создания canvas. Только
        // переход из нулевого layout в настоящий выполняет fit; дальнейшие
        // изменения размера сохраняют панораму и zoom игрока.
        initialCameraFit = true
        reset(true)
      }
      invalidate()
    }
    function syncViewOffset() {
      const view = latest.current.lab?.viewOffset
      const width = Math.max(1, element.clientWidth), height = Math.max(1, element.clientHeight)
      const key = view ? `${width}:${height}:${view.x}:${view.y}:${view.width}:${view.height}` : `${width}:${height}:none`
      if (key === viewOffsetKey) return
      viewOffsetKey = key
      if (view) camera.setViewOffset(width, height, view.x, view.y, view.width, view.height)
      else camera.clearViewOffset()
      camera.updateProjectionMatrix()
    }
    const observer = new ResizeObserver(resize)
    observer.observe(element)
    const pointerRay = (event: PointerEvent | MouseEvent) => {
      const rect = renderer.domElement.getBoundingClientRect()
      cursor.set((event.clientX - rect.left) / rect.width * 2 - 1, -(event.clientY - rect.top) / rect.height * 2 + 1)
      raycaster.setFromCamera(cursor, viewCamera)
      return raycaster.ray
    }
    const pointerCell = (event: PointerEvent | MouseEvent) => {
      pointerRay(event)
      const ground = terrain?.group.getObjectByName('ground-plane')
      if (ground) ground.updateWorldMatrix(true, false)
      const point = (ground ? raycaster.intersectObject(ground, false)[0]?.point : null)
        ?? raycaster.ray.intersectPlane(groundPlane, new THREE.Vector3())
      if (!point || !latest.current.map) return null
      const cell = { x: Math.floor(point.x), y: Math.floor(point.z), point: toCombatPoint(point.x, point.z) }
      // В исследовании общий обработчик может разрешить шаг в ещё не
      // раскрытую клетку. Туман ограничивает рисунок, а не подменяет команду.
      return cellAt(latest.current.map, cell.x, cell.y) ? cell : null
    }
    const actorAtPointer = () => {
      const map = latest.current.map
      if (!map) return null
      let selected: { id: string; distance: number; defeated: boolean } | null = null
      for (const [id, view] of actorViews) {
        const actor = latest.current.animationActors?.find((candidate) => candidate.id === id)
        if (!actor || !canPickFigure(latest.current.freeCombat, id) || !view.root.visible || !revealedAt(map, actor.x, actor.y)) continue
        const side = actorPresentationSize(map, actor)
        const defeated = view.defeated || view.restPose === 'death' || view.restPose === 'unconscious'
        if (defeated && actor.kind !== 'hero' && !latest.current.onActorActivate) continue
        const distance = figureHitDistance(raycaster.ray, view.root.position, side, view.height, onFloor(view.restPose))
        if (distance == null) continue
        if (!selected || (selected.defeated !== defeated ? !defeated : distance < selected.distance)) {
          selected = { id, distance, defeated }
        }
      }
      return selected?.id ?? null
    }
    const propAtPointer = () => nearestPropPickTarget(raycaster.ray, terrain?.getPropPickTargets() ?? [])?.propId ?? null
    const carry = attachTelekinesis(renderer.domElement, {
      action: () => latest.current.onCarryObject,
      map: () => latest.current.map,
      cell: pointerCell,
      target: () => nearestPropPickTarget(raycaster.ray, terrain?.getPropPickTargets() ?? []),
      redraw: invalidate,
    })
    const activateActor = (actorId: string) => {
      if (latest.current.freeCombat?.onActorClick) {
        latest.current.freeCombat.onActorClick(actorId)
        return
      }
      const node = [...element.querySelectorAll<HTMLElement>('[data-actor-id]')]
        .find((candidate) => candidate.dataset.actorId === actorId)
      if (node) { node.click(); return }
      latest.current.onActorActivate?.(actorId)
    }
    function hover(x: number, y: number) {
      const key = `${x},${y}`
      if (key === hoverKey) return
      const cells = latest.current.cells
      if (aimCursor.current) aimCursor.current.hidden = !cells.some(cell => cell.aimTarget && cell.x === x && cell.y === y)
      if (!latest.current.freeCombat) cells.find((node) => `${node.x},${node.y}` === hoverKey)?.onPointerLeave?.()
      surveyTools.current.hover(x >= 0 && y >= 0 ? { x, y } : null)
      hoverKey = key
      if (!latest.current.freeCombat) latest.current.onCellHover?.(x >= 0 && y >= 0 ? { x, y } : null)
      const node = cells.find((entry) => entry.x === x && entry.y === y)
      if (!latest.current.freeCombat) node?.onPointerEnter?.()
      renderer.domElement.title = latest.current.freeCombat ? '' : node?.title ?? latest.current.cellHints?.get(key)?.title ?? ''
      renderer.domElement.setAttribute('aria-label', node?.ariaLabel ?? latest.current.cellHints?.get(key)?.ariaLabel ?? 'Поле боя 3D. Стрелки выбирают место, Enter подтверждает.')
      paintOverlay(); invalidate()
    }
    /* Жетон фигурки в 3D указателя не ловит (его выбирает объём модели),
       поэтому подпись с именем и подсказка жетона («цель в 20 фт: дальность
       5 фт») при наведении не появлялись. Наведённый жетон помечается классом,
       а его подсказка переходит холсту. */
    let hoveredToken: HTMLElement | null = null
    const markHoveredActor = (actorId: string | null) => {
      latest.current.onFigureHover?.(actorId)
      const next = actorId
        ? [...element.querySelectorAll<HTMLElement>('[data-actor-id]')].find((candidate) => candidate.dataset.actorId === actorId) ?? null
        : null
      if (hoveredToken && hoveredToken !== next) {
        hoveredToken.classList.remove('pointer-hover')
        if (!next) {
          const node = latest.current.cells.find((entry) => `${entry.x},${entry.y}` === hoverKey)
          renderer.domElement.title = latest.current.freeCombat ? '' : node?.title ?? latest.current.cellHints?.get(hoverKey)?.title ?? ''
        }
      }
      hoveredToken = next
      if (!next) return
      // React при перерисовке возвращает жетону свой набор классов — метку ставим заново.
      next.classList.add('pointer-hover')
      if (next.title) renderer.domElement.title = next.title
    }
    let down: { x: number; y: number; button: number; moved: boolean } | null = null
    const markHoveredProp = (id: string) => {
      if (hoveredProp === id) return
      hoveredProp = id
      renderer.domElement.style.cursor = id ? 'pointer' : ''
      labelsDirty = true
      invalidate()
    }
    const pointerDown = (event: PointerEvent) => { down = { x: event.clientX, y: event.clientY, button: event.button, moved: false } }
    const pointerMove = (event: PointerEvent) => {
      const cursor = aimCursor.current
      if (cursor) {
        const canvas = renderer.domElement
        const rect = canvas.getBoundingClientRect()
        const x = (event.clientX - rect.left) * canvas.clientWidth / rect.width
        const y = (event.clientY - rect.top) * canvas.clientHeight / rect.height
        cursor.style.transform = `translate(${x + (x + 50 < canvas.clientWidth ? 14 : -48)}px, ${y + (y + 50 < canvas.clientHeight ? 14 : -48)}px)`
      }
      if (down && Math.hypot(event.clientX - down.x, event.clientY - down.y) > 4) down.moved = true
      // После поворота правой кнопкой браузер не посылает click.
      // Учитываем перетаскивание только пока кнопка действительно зажата.
      if (down?.moved && event.buttons) { leave(); return }
      if (!event.buttons) down = null
      pointerRay(event)
      const actorId = actorAtPointer()
      const current = latest.current
      const free = current.freeCombat
      const ground = free ? pointerCell(event) : undefined
      if (free?.onPointHover) {
        const actor = actorId && !free.pointTarget ? actorViews.get(actorId) : undefined
        metricCursor = actor ? toCombatPoint(actor.root.position.x, actor.root.position.z) : ground?.point ?? null
        metricActor = free.pointTarget ? undefined : actorId ?? undefined
        free.onPointHover(metricCursor, metricActor)
      }
      const propId = !actorId && !free?.pointTarget && current.onPropActivate && !current.walk?.combat ? propAtPointer() : null
      markHoveredProp(propId ?? '')
      if (propId) {
        hover(-1, -1)
        markHoveredActor(null)
        const label = [...element.querySelectorAll<HTMLElement>('[data-prop-id]')].find(node => node.dataset.propId === propId)
        if (label) renderer.domElement.title = label.title
        return
      }
      if (actorId) {
        const actor = latest.current.animationActors?.find((candidate) => candidate.id === actorId)
        if (actor) { hover(actor.x, actor.y); markHoveredActor(actorId); return }
      }
      const cell = ground === undefined ? pointerCell(event) : ground
      hover(cell?.x ?? -1, cell?.y ?? -1)
      markHoveredActor(null)
    }
    const click = (event: MouseEvent) => {
      if (latest.current.onCarryObject) return
      if (down?.moved || (down && down.button !== 0)) { down = null; return }
      down = null
      if (active && latest.current.animationsEnabled !== false) {
        pointerRay(event)
        const before = actorAtPointer()
        skip()
        // В бою не теряем щелчок по цели, если после пропуска под указателем
        // остаётся та же фигура. Подменять её подошедшим соседом нельзя.
        if (!latest.current.passClickThroughAnimation) return
        pointerRay(event)
        if (actorAtPointer() !== before || (!before && propAtPointer())) return
      }
      pointerRay(event)
      const actorId = actorAtPointer()
      const free = latest.current.freeCombat
      if (free && !free.pointTarget && !latest.current.guides?.alarmPassive && bell.hit(raycaster.ray) && latest.current.onPropActivate) {
        latest.current.onPropActivate('alarm-rope')
        return
      }
      if (actorId && !free?.pointTarget) { activateActor(actorId); return }
      const propId = propAtPointer()
      if (propId && !free?.pointTarget && latest.current.onPropActivate) { latest.current.onPropActivate(propId); return }
      const cell = pointerCell(event)
      if (cell && free?.onPointClick) { free.onPointClick(cell.point); return }
      latest.current.onBackgroundActivate?.()
      if (cell) latest.current.cells.find((node) => node.x === cell.x && node.y === cell.y && node.interactive)?.onActivate?.()
    }
    const keyDown = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return
      if (latest.current.walk?.enabled && !latest.current.freeCombat) {
        if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') return
        if (event.key === 'Home') { event.preventDefault(); walk.reset(); return }
      }
      const direction = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0
      if (event.key === '+' || event.key === '=' || event.key === '-' || (direction && event.shiftKey) || event.key === 'Home' || event.key === 'End') {
        event.preventDefault()
        event.stopPropagation()
        cameraGoal = null
        lastUserCameraAt = performance.now()
        if (event.key === 'Home') reset()
        else if (event.key === 'End') {
          const hero = latest.current.animationActors?.find((actor) => actor.id === latest.current.focusActorId)
          if (hero) runtime.current?.focus(hero.x, hero.y)
        } else if (direction) runtime.current?.turn(direction * Math.PI / 4)
        else runtime.current?.zoom(event.key === '-' ? .8 : 1.25)
        return
      }
      const directions: Record<string, [number, number]> = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] }
      if (directions[event.key]) {
        event.preventDefault()
        const [x, y] = directions[event.key]
        const map = latest.current.map
        const free = latest.current.freeCombat
        if (free && map) {
          const focus = latest.current.animationActors?.find(actor => actor.id === latest.current.focusActorId)
          const base = metricCursor ? onBoard(metricCursor) : focus ? sceneCenter(focus) : { x: keyboardCell.x + .5, y: keyboardCell.y + .5 }
          const next = toCombatPoint(base.x, base.y)
          next.x += x * .25
          next.z += y * .25
          const location = onBoard(next)
          const cx = Math.floor(location.x), cy = Math.floor(location.y)
          if (cellAt(map, cx, cy)) {
            metricCursor = next
            metricActor = free.pointTarget ? undefined : latest.current.animationActors?.find(actor => {
              const view = actorViews.get(actor.id)
              if (!canPickFigure(free, actor.id) || !view?.root.visible || actor.defeated || !revealedAt(map, actor.x, actor.y)) return false
              const center = view.root.position
              return Math.hypot(location.x - center.x, location.y - center.z) <= actorPresentationSize(map, actor) * .35
            })?.id
            hover(cx, cy)
            markHoveredActor(metricActor ?? null)
            free.onPointHover?.(next, metricActor)
          }
          return
        }
        keyboardCell = { x: THREE.MathUtils.clamp(keyboardCell.x + x, 0, (map?.width ?? 1) - 1), y: THREE.MathUtils.clamp(keyboardCell.y + y, 0, (map?.height ?? 1) - 1) }
        if (map && cellAt(map, keyboardCell.x, keyboardCell.y)) {
          hover(keyboardCell.x, keyboardCell.y)
        }
        else hover(-1, -1)
      } else if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault()
        event.stopPropagation()
        if (event.repeat) return
        if (event.key === 'Enter' && latest.current.onConfirmAiming) {
          latest.current.onConfirmAiming()
          return
        }
        const node = latest.current.cells.find((entry) => `${entry.x},${entry.y}` === hoverKey && entry.interactive)
        const [x, y] = hoverKey.split(',').map(Number)
        const actor = latest.current.animationActors?.find((candidate) => {
          const size = actorPresentationSize(latest.current.map, candidate)
          return !candidate.defeated && x >= candidate.x && x < candidate.x + size && y >= candidate.y && y < candidate.y + size
        })
        if (active && latest.current.animationsEnabled !== false) skip()
        else if (metricCursor && latest.current.freeCombat) {
          if (metricActor && canPickFigure(latest.current.freeCombat, metricActor) && actorViews.get(metricActor)?.root.visible) activateActor(metricActor)
          else latest.current.freeCombat.onPointClick?.(metricCursor)
        }
        else if (actor && latest.current.map && revealedAt(latest.current.map, x, y)) activateActor(actor.id)
        else if (latest.current.freeCombat?.onPointClick && x >= 0 && y >= 0) latest.current.freeCombat.onPointClick(toCombatPoint(x + .5, y + .5))
        else node?.onActivate?.()
      } else if (event.key === 'Escape') skip()
    }
    const leave = () => { metricActor = undefined; metricCursor = null; latest.current.freeCombat?.onPointHover?.(null); hover(-1, -1); markHoveredActor(null); markHoveredProp('') }
    const contextMenu = (event: Event) => {
      event.preventDefault()
      if (event instanceof MouseEvent && event.altKey && latest.current.survey?.party) {
        if (!down?.moved) surveyTools.current.send(pointerCell(event))
        return
      }
      if (!down?.moved && !latest.current.onCancelAiming && event instanceof MouseEvent) {
        pointerRay(event)
        const id = actorAtPointer()
        if (id && latest.current.onInspectEnemy?.(id)) return
      }
      if (!down?.moved) latest.current.onCancelAiming?.()
    }
    const wheelGuard = (event: WheelEvent) => { controls.enableZoom = !latest.current.wheelZoomRequiresAltKey || event.altKey }
    const visibility = () => {
      if (latest.current.suspended) return
      if (document.hidden) { audience.stop(); residents.pause(residentLine.current) }
      measuredFrames = 0; measuredRenderMs = 0; measuredSince = performance.now()
      if (terrain && document.hidden) swings.update(terrain.group, performance.now(), false)
      skip(); sync()
    }
    const contextLost = (event: Event) => { event.preventDefault(); latest.current.onUnavailable('Соединение с 3D-графикой потеряно.') }
    renderer.domElement.addEventListener('pointerdown', pointerDown)
    renderer.domElement.addEventListener('pointermove', pointerMove)
    renderer.domElement.addEventListener('pointerleave', leave)
    renderer.domElement.addEventListener('pointercancel', () => { down = null; leave() })
    renderer.domElement.addEventListener('click', click)
    renderer.domElement.addEventListener('keydown', keyDown)
    renderer.domElement.addEventListener('contextmenu', contextMenu)
    renderer.domElement.addEventListener('wheel', wheelGuard, { capture: true, passive: true })
    renderer.domElement.addEventListener('webglcontextlost', contextLost)
    document.addEventListener('visibilitychange', visibility)
    const cameraChanged = () => {
      if (userCameraActive) { lastUserCameraAt = performance.now(); cameraMoving() }
      labelsDirty = true
      invalidate()
    }
    controls.addEventListener('change', cameraChanged)
    // Игрок взял камеру сам — подъезд к действию больше не тянет её обратно.
    controls.addEventListener('start', () => { cameraGoal = null; userCameraActive = true })
    controls.addEventListener('end', () => { userCameraActive = false })
    runtime.current = { sync, refresh: invalidate, skip, reset,
      leaveWalk: walk.leave,
      replayAudience: audience.replay,
      turn(angle) {
        if (latest.current.walk?.enabled) return walk.turn(angle)
        camera.position.sub(controls.target).applyAxisAngle(new THREE.Vector3(0, 1, 0), angle).add(controls.target); controls.update(); invalidate()
      },
      zoom(factor) {
        if (latest.current.walk?.enabled) return walk.changeZoom(factor)
        labelsDirty = true; camera.zoom = THREE.MathUtils.clamp(camera.zoom * factor, controls.minZoom, controls.maxZoom); camera.updateProjectionMatrix(); invalidate()
      },
      focus(x, y, onlyIfHidden, turnStart) {
        const current = latest.current
        const actor = current.freeCombat && current.animationActors?.find(a => a.id === current.focusActorId && a.x === x && a.y === y)
        if (actor) {
          const center = sceneCenter(actor)
          x = center.x - .5
          y = center.y - .5
        }
        if (turnStart && inArenaView(new THREE.Vector3(x + .5, controls.target.y, y + .5).project(camera))) return
        if (onlyIfHidden) {
          const onScreen = new THREE.Vector3(x + .5, controls.target.y, y + .5).project(camera)
          if (Math.abs(onScreen.x) < .6 && Math.abs(onScreen.y) < .6) return
        }
        if (turnStart || onlyIfHidden) {
          if (!cameraFollowAllowed(performance.now(), lastUserCameraAt, userCameraActive)) return
          if (latest.current.passClickThroughAnimation && latest.current.animationsEnabled !== false && !systemPrefersReducedMotion()) {
            if (!active && !pending.length) cameraGoal = new THREE.Vector3(x + .5, controls.target.y, y + .5)
            invalidate()
            return
          }
        } else {
          lastUserCameraAt = performance.now()
        }
        cameraGoal = null
        const shift = new THREE.Vector3(x + .5 - controls.target.x, 0, y + .5 - controls.target.z); controls.target.add(shift); camera.position.add(shift); controls.update(); labelsDirty = true; invalidate() },
    }
    resize()
    if (saved) { camera.position.copy(saved.position); camera.zoom = saved.zoom; fitZoom = saved.fitZoom ?? saved.zoom; controls.target.copy(saved.target); camera.updateProjectionMatrix(); controls.update() }
    const first = latest.current.animationActors?.find((actor) => latest.current.map && revealedAt(latest.current.map, actor.x, actor.y))
    if (first) keyboardCell = { x: first.x, y: first.y }
    try { sync() } catch { latest.current.onUnavailable('Не удалось подготовить 3D-карту.') }
    return () => {
      disposed = true
      sceneAbort.abort()
      audience.stop()
      clearTimeout(settleTimer)
      if (frameId) cancelAnimationFrame(frameId)
      window.clearTimeout(residentTimer)
      if (initialCameraFit) cameras.set(cameraKey, { position: previousAngle ? controls.target.clone().add(previousAngle) : camera.position.clone(), target: controls.target.clone(), zoom: camera.zoom, fitZoom })
      else cameras.delete(cameraKey)
      if (cameras.size > 100) cameras.delete(cameras.keys().next().value!)
      runtime.current = null
      latest.current.combatAudio?.cancel()
      carry.dispose()
      observer.disconnect(); controls.dispose(); walk.dispose()
      residents.pause(residentLine.current)
      document.removeEventListener('visibilitychange', visibility)
      renderer.domElement.removeEventListener('webglcontextlost', contextLost)
      active?.effect?.dispose()
      for (const entry of persistentSpellVisuals.values()) entry.effect?.dispose()
      illusionVisuals.dispose()
      scoutVisuals.dispose()
      burningGround?.dispose()
      persistentSpellVisuals.clear()
      if (terrain) { terrain.dispose(); diagnostics.disposed += 1 }
      retiredTerrain?.dispose()
      propTemplates.dispose()
      floorSources.clear()
      for (const [id, view] of actorViews) disposeActorView(id, view)
      contacts.dispose()
      clearTargetPreview()
      diagnostics.disposed += 2
      bell.dispose()
      groundItems.clear()
      throwAim()
      spellAim?.dispose()
      overlay.dispose(); spell.dispose(); sun.shadow.dispose()
      pipeline.dispose(); environment?.dispose(); backdrop?.dispose()
      renderer.dispose(); renderer.forceContextLoss(); renderer.domElement.remove(); floating.clear()
    }
  }, [cameraKey, props.onUnavailable])

  useEffect(() => { runtime.current?.sync() }, [props, models, catalog, quality, roofMode, backdropStyle, tools.ping])
  useEffect(() => { if (props.viewResetKey !== undefined) runtime.current?.reset() }, [props.viewResetKey])
  useEffect(() => { if (props.focusRequest) runtime.current?.focus(props.focusRequest.x, props.focusRequest.y, props.focusRequest.onlyIfHidden, props.focusRequest.turnStart) }, [props.focusRequest])
  // Любая клавиша или щелчок вне доски сразу дают конечное состояние показа;
  // событие не гасится. Щелчок по самой доске пропускает показ, как и раньше.
  const showing = props.animationsEnabled !== false && playing
  useEffect(() => {
    props.onAnimationChange?.(showing)
    return () => { if (showing) props.onAnimationChange?.(false) }
  }, [showing, props.onAnimationChange])
  useEffect(() => {
    if (!showing) return
    const onKey = (event: KeyboardEvent) => {
      if (latest.current.walk?.enabled && walkKey(event)) return
      if (event.key === 'Shift' || event.key === 'Control' || event.key === 'Alt' || event.key === 'Meta') return
      runtime.current?.skip()
    }
    const onPointer = (event: PointerEvent) => {
      if (host.current?.contains(event.target as Node)) return
      runtime.current?.skip()
    }
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('pointerdown', onPointer, true)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('pointerdown', onPointer, true)
    }
  }, [showing])
  const chooseModel = (value: string) => {
    if (!selectedModelActor) return
    const next = { ...models }
    if (value) next[selectedModelActor] = value; else delete next[selectedModelActor]
    setModels(next)
    try { localStorage.setItem(modelStorageKey, JSON.stringify(next)) } catch { /* Выбор работает и без сохранения. */ }
  }
  return <div className="board3d" ref={host} data-animation-playing={props.animationsEnabled !== false && playing} role="group" aria-label="Тактическая карта 3D" onContextMenu={(event) => {
    if (props.onCancelAiming && !(event.target as HTMLElement).closest('canvas')) { event.preventDefault(); props.onCancelAiming() }
  }} onClickCapture={(event) => {
    if (props.passClickThroughAnimation && event.detail === 0 && (event.target as HTMLElement).closest('[data-actor-id]')) return
    if (props.animationsEnabled !== false && playing && (event.target as HTMLElement).closest('.board3d-labels')) { event.preventDefault(); event.stopPropagation(); runtime.current?.skip() }
  }}>
    {tools.hint}
    {tools.ping && <span ref={marker} hidden style={{ position: 'absolute', top: 0, left: 0, zIndex: 30, pointerEvents: 'none' }}><PartyMarker /></span>}
    {props.aimingIcon && <span ref={aimCursor} className="board3d-aim-cursor" aria-hidden="true" hidden>{props.aimingIcon}</span>}
    {props.aimingControls && <div className="board3d-aim-controls">{props.aimingControls}</div>}
    {props.walk?.enabled && !props.walk.paused && <span className="board3d-walk-hint">
      {props.walk.hint ? <>E · {props.walk.hint}</> : 'WASD · обзор мышью или ← →'} · Alt — подсказки
    </span>}
    <div className="board3d-tools">
      {qualityNote && <span className="board3d-quality-note" role="status">{qualityNote}</span>}
      {isLiveArena(props) && <button type="button" className="lab-overview"
        title="Вся карта (Home) · Вид сверху и обратно (O)" aria-label="Вся карта" onClick={() => runtime.current?.reset()}><Maximize size={17} /></button>}
      <details className="board3d-view" onKeyDown={(event) => {
        if (event.key !== 'Escape' || !event.currentTarget.open) return
        event.stopPropagation()
        event.currentTarget.open = false
        event.currentTarget.querySelector('summary')?.focus()
      }}>
        <summary className="game-action is-compact">Вид</summary>
        <div>
          {props.walk && !props.walk.surfaceView && <label>Движение<select aria-label="Движение героя" disabled={props.walk.combat || !props.walk.hero}
            value={props.walk.enabled ? 'walk' : 'cells'} onChange={event => {
              if (event.target.value === 'cells' && runtime.current) runtime.current.leaveWalk()
              else props.walk?.setEnabled(event.target.value === 'walk')
              event.currentTarget.closest('details')?.removeAttribute('open')
              host.current?.querySelector('canvas')?.focus({ preventScroll: true })
            }}>
            <option value="cells">Указателем</option>
            <option value="walk">За плечом · WASD</option>
          </select></label>}
          {props.walk && !props.walk.combat && <p>Удерживайте Alt, чтобы увидеть предметы, собеседников и выходы. Нажмите на подпись для выбора.</p>}
          {props.walk?.combat && <p>В свой ход укажите место на земле. Камера свободна.</p>}
          {props.royalAudience && !props.walk?.enabled && props.animationsEnabled !== false && !systemPrefersReducedMotion() && <button className="game-action is-compact" type="button" onClick={event => {
            event.currentTarget.blur()
            event.currentTarget.closest('details')?.removeAttribute('open')
            runtime.current?.replayAudience()
          }}>Повторить аудиенцию</button>}
          <label>Качество<select className="board3d-quality" aria-label="Качество 3D" title="Качество 3D" value={quality} onChange={(event) => {
            const next = board3DQuality(event.target.value)
            // Выбор игрока сильнее автоснижения: дальше качество не трогаем.
            autoQuality.current = false
            setQualityNote('')
            setQuality(next)
            try { localStorage.setItem(QUALITY_STORAGE_KEY, next) } catch { /* Профиль работает без сохранения. */ }
          }}>{Object.entries(BOARD3D_QUALITY).map(([key, profile]) => <option key={key} value={key}>{profile.label}</option>)}</select></label>
          <label>Крыша<select className="board3d-roof-mode" aria-label="Крыша" title="Отображение крыши и сводов" value={roofMode} onChange={(event) => {
            const next = roofModeValue(event.target.value)
            setRoofMode(next)
            try { localStorage.setItem(ROOF_STORAGE_KEY, next) } catch { /* Режим работает без сохранения. */ }
          }}>
            <option value="cutaway">Срез крыши</option>
            <option value="full">Полная крыша</option>
            <option value="hidden">Без крыши</option>
          </select></label>
          <label>Задний план<select className="board3d-backdrop" aria-label="Фон 3D" title="Вид заднего плана 3D" value={backdropStyle} onChange={(event) => {
            const next = backdropStyleValue(event.target.value)
            setBackdropStyle(next)
            try { localStorage.setItem(BACKDROP_STORAGE_KEY, next) } catch { /* Режим работает без сохранения. */ }
          }}>
            <option value="landscape">Пейзаж</option>
            <option value="atlas">Атлас</option>
            <option value="classic">Классический</option>
          </select></label>
          <button type="button" className="game-action is-compact" aria-label="Показывать FPS" aria-pressed={showFps} onClick={() => {
            const value = !showFps
            setShowFps(value)
            try { localStorage.setItem(FPS_STORAGE_KEY, String(value)) } catch { /* Счётчик работает без сохранения. */ }
          }}>{showFps ? 'Скрыть частоту кадров' : 'Показать частоту кадров'}</button>
          {actors.length > 0 && <details className="board3d-models">
            <summary>Фигурки</summary>
            <div>
              <label>Участник<select aria-label="Участник для выбора фигурки" value={selectedModelActor} onChange={(event) => setModelActor(event.target.value)} disabled={!actors.length}>{actors.map((actor) => <option key={actor.id} value={actor.id}>{actor.label}</option>)}</select></label>
              <label>Модель<select aria-label="Модель фигурки" value={models[selectedModelActor] ?? ''} onChange={(event) => chooseModel(event.target.value)} disabled={!actors.length}><option value="">По персонажу</option>{availableActorModels(catalog).map((option) => <option key={option.key} value={option.key}>{option.label}</option>)}</select></label>
              <p>Внешний вид сохраняется в этом браузере.</p>
              {modelWarning && <p role="status">{modelWarning}</p>}
            </div>
          </details>}
          {props.walk?.enabled ? <p>WASD или ЦФЫВ — идти. Потяните мышью для обзора или поверните камеру стрелками ← →. Колесо меняет расстояние. E или У — поговорить, открыть дверь или выбрать предмет.</p> : <>
          <p>Перетаскивание сдвигает карту, правая кнопка поворачивает. {props.wheelZoomRequiresAltKey ? 'Alt + колесо меняют' : 'Колесо меняет'} масштаб. На сенсорном экране поворачивайте и масштабируйте двумя пальцами.</p>
          {props.survey && <p>{!props.walk?.enabled && 'O — вид сверху и обратно. '}Удерживайте Shift над клеткой, чтобы проверить свет и линии обзора по карте.{props.survey.party && ' Alt + правая кнопка — сигнал отряду.'}</p>}
          <p>На поле клавиши + и − меняют масштаб, Shift + ← и → поворачивают камеру. Home показывает всю карту{props.focusActorId ? ', End возвращает к герою' : ''}.</p>
          </>}
          {!props.lab && props.onRetry && <button type="button" className="board3d-recover" onClick={props.onRetry}>Перезагрузить 3D-карту</button>}
        </div>
      </details>
    </div>
    {showFps && <output className="board3d-fps" ref={fpsOutput} aria-label="Частота кадров" aria-live="off" title="Частота отрисовки 3D-карты">— FPS</output>}
    <span ref={residentLine} className="board3d-resident-line" />
    <div className="board3d-labels">
      {discoverable.map(prop => {
        const reports = props.map?.locationId === 'astohan-stormberg' && prop.id === 'war-table' && prop.assetId === 'table_royal'
          && !['toppled', 'burned', 'broken', 'destroyed'].includes(prop.state)
        const label = prop.id === 'east-books' && props.archiveAvailable ? 'Библиотека · читать' : prop.transition?.label ? `Выход · ${prop.transition.label}` : reports ? 'Стол с донесениями' : prop.label || 'Осмотреть предмет'
        return <button key={prop.id} hidden type="button" className="board3d-prop-pin" data-prop-pin={prop.id}
          data-passage={prop.transition ? 'true' : undefined} title={label}
          onClick={() => props.onPropActivate?.(prop.id)}>{label}</button>
      })}
      {props.cells.filter((node) => props.map && revealedAt(props.map, node.x, node.y) && (node.hotspot || hasBoardContent(node.children))).map((node) => <div key={`${node.x},${node.y}`} data-board3d-cell={`${node.x},${node.y}`} className={`board3d-cell ${node.className}`} title={node.title}>
        {node.interactive && <button type="button" className="board3d-cell-action" tabIndex={-1} aria-label={node.ariaLabel} onClick={node.onActivate} />}
        {node.children}
        {node.hotspot && <div className="board3d-hotspot">{node.hotspot}</div>}
      </div>)}
    </div>
    {props.freeCombat?.preview && <span ref={moveLabelElement} className="move-preview-label" aria-hidden="true" style={{ visibility: 'hidden' }}>
      <strong>{props.freeCombat.preview.label}</strong>
      {props.freeCombat.preview.note && <small className={props.freeCombat.preview.valid ? '' : 'risk'}>{props.freeCombat.preview.note}</small>}
    </span>}
    {!props.freeCombat?.preview && props.targetHint && <span ref={targetHintElement} className={`board-target-hint ${props.targetHint.tone}`} role="status">{props.targetHint.text}</span>}
    {!props.freeCombat && props.movePreview?.risk && <span ref={moveRiskElement} className="move-risk-mark" aria-hidden="true" style={{ visibility: 'hidden' }}>!</span>}
    {!props.freeCombat && props.movePreview?.label && props.movePreview.path.length > 0 && <span ref={moveLabelElement} className="move-preview-label" aria-hidden="true" style={{ visibility: 'hidden' }}>
      <strong>{props.movePreview.label.main}</strong>
      {props.movePreview.label.sub && <small>{props.movePreview.label.sub}</small>}
      {props.movePreview.label.note && <small>{props.movePreview.label.note}</small>}
      {props.movePreview.label.risk && <small className="risk">{props.movePreview.label.risk}</small>}
      {props.movePreview.label.fire && <small className="risk">{props.movePreview.label.fire}</small>}
    </span>}
    {props.animationsEnabled !== false && playing && !props.walk?.enabled && props.lab?.cueProgress == null && <button type="button" className="board3d-skip" onClick={() => runtime.current?.skip()}>Пропустить анимацию</button>}
  </div>
}
