import { useEffect, useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import monsters from '../data/compendia/dnd_5e_2014/monsters.json'
import { availableActorModels, DEFAULT_ACTOR_MODEL_MANIFEST, loadActorModelManifest, type ActorPose } from './actor-models'
import { campaignEnemySpecies } from './astohan-enemy-figures'
import { ASTOHAN_HERO_FIGURES } from './astohan-hero-figures'
import { COMBAT_EFFECTS_ATTACK_ENTRIES, COMBAT_EFFECTS_SPELL_ENTRIES, buildPreviewEvents, previewActors } from './CombatEffectsLab'
import { DEFAULT_BOARD_PALETTE, TILE_CELLS, drawBoardEffects, drawTerrainTile, visibleTiles, type BoardEffectRenderer, type BoardScene } from './board-render'
import { combatAnimationCuesFromEvents, combatAnimationUsesReducedMotion } from './combat-animation'
import { spellEffectFrame, teleportFigureFrame } from './astohan-combat-motion'
import { createSpellEffectRenderer, isSpellAnimationCue, persistentSpellEffectsFromProjection, spellBurstCells } from './spell-effects'
import { actorPresentationCenter, areaCellsForActor } from './tactical-ui'
import TacticalBoard3D from './TacticalBoard3D'
import type { BoardAnimationActor } from './TacticalBoard'
import { tacticalMapFromCells } from './tactical-map-client'
import type { ActorAppearance, ActorFootprint, GameEvent } from './types'
import './board3d.css'
import './graphics-lab.css'

const POSES: Record<ActorPose, string> = {
  idle: 'Покой', walk: 'Шаг', attack: 'Удар', 'ranged-attack': 'Выстрел',
  hit: 'Попадание', death: 'Гибель', cast: 'Колдовство', spawn: 'Появление',
  unconscious: 'Без сознания', surrendered: 'Сдался', fled: 'Сбежал', prone: 'Сбит с ног',
}
const RESTING_POSES = new Set<ActorPose>(['death', 'unconscious', 'surrendered', 'fled', 'prone'])
const PHASES = {
  windup: ['Замах', .06], flight: ['Полёт', .32], impact: ['Удар', .72], aftermath: ['Остаток', .94],
} as const
type Mode = 'figure' | 'spell' | 'attack'

const NPCS = {
  ares: ['Король Арес', 'король Валедора и прославленный драконоборец', 1],
  ivara: ['Маршал Ивара Тейн', 'командующая гарнизоном Штормберга', 1],
  oren: ['Орен Фаль', 'хранитель Архива Сломанного Клыка', 1],
  mira: ['Мира Венн', 'посланница Редстоуновки', 1],
  lomar: ['Ломар', 'чародей и исследователь бессмертия', 1],
  kaelan: ['Каэлан Вердант', 'Дуннахан Замка Забытых Скал', 1],
  sargat: ['Саргат', 'молодой красный дракон и наследник Вулканиса', 2],
  lars: ['Ларс', 'перевозчик Митглайда', 1],
  toban: ['Тобан', 'мельник Редстоуновки', 1],
  gedrik: ['Гедрик Сол', 'комендант лагеря Тихой Стражи', 1],
  trent: ['Трент', 'страж Дикого леса', 1],
  'ash-traveler': ['Незнакомец в пепельном плаще', 'путник', 1],
} as const
const HERO_SPECIES = { human: 'человек', halfling: 'полурослик', gnome: 'гном', dwarf: 'дварф' } as const
const SUMMONS = {
  'spiritual-weapon': 'Божественное оружие', beast: 'Зверь', animal: 'Животное', fey: 'Фея',
  'lesser-demon': 'Малый демон', shadowspawn: 'Порождение тени', undead: 'Нежить',
  woodland: 'Лесное существо', 'faithful-hound': 'Верная гончая', aberration: 'Аберрация',
  construct: 'Конструкт', elemental: 'Элементаль', 'greater-demon': 'Великий демон',
}

const WIDTH = 17, HEIGHT = 11
const map = tacticalMapFromCells(Array.from({ length: WIDTH * HEIGHT }, (_, index) => ({
  x: index % WIDTH, y: Math.floor(index / WIDTH), type: 'floor', material: 'stone', revealed: true,
})))!
const statBlocks = new Map(monsters.monsters.map(monster => [monster.id, monster]))
const statBlocksBySlug = new Map(monsters.monsters.map(monster => [monster.id.split(':').at(-1), monster]))
const spells = new Map(COMBAT_EFFECTS_SPELL_ENTRIES.map(entry => [entry.spell.id, entry]))
const attacks = new Map(COMBAT_EFFECTS_ATTACK_ENTRIES.map(entry => [entry.id, entry]))

type CombatScene = {
  label: string
  attack?: string
  spell?: string
  outcome?: 'hit' | 'miss' | 'blocked' | 'critical'
  event?: GameEvent
  condition?: string
  defeated?: boolean
  active?: boolean
  statuses?: boolean
  subjects?: string[]
}

const COMBAT_SCENES: Record<string, CombatScene> = {
  idle: { label: 'Покой' },
  'active-turn': { label: 'Ход бойца', active: true },
  dead: { label: 'Мёртв', condition: 'dead', defeated: true },
  unconscious: { label: 'Без сознания', condition: 'unconscious', defeated: true },
  surrendered: { label: 'Сдался', condition: 'surrendered', defeated: true },
  fled: { label: 'Сбежал', condition: 'fled', defeated: true },
  prone: { label: 'Сбит с ног', condition: 'prone' },
  statuses: { label: 'Состояния и концентрация', statuses: true },
  move: { label: 'Перемещение', event: {
    event_type: 'ActorMoved', actor_id: 'fighter',
    payload: { from: { x: 7, y: 5 }, to: { x: 9, y: 5 }, path: [{ x: 8, y: 5 }, { x: 9, y: 5 }] },
  } },
  damage: { label: 'Получение урона', event: {
    event_type: 'DamageApplied', actor_id: 'caster', target_ids: ['fighter'], payload: { applied_amount: 7, hp_after: 11 },
  } },
  death: { label: 'Гибель', condition: 'dead', defeated: true, event: { event_type: 'HeroDied', target_ids: ['fighter'] } },
  'strike-hit': { label: 'Удар · попадание', attack: 'longsword', outcome: 'hit' },
  'strike-miss': { label: 'Удар · промах', attack: 'longsword', outcome: 'miss' },
  'strike-block': { label: 'Удар · блок', attack: 'longsword', outcome: 'blocked' },
  'strike-critical': { label: 'Удар · критическое попадание', attack: 'longsword', outcome: 'critical' },
  projectile: { label: 'Выстрел из лука', attack: 'longbow' },
  thrown: { label: 'Метание копья', attack: 'javelin:thrown' },
  'cast-projectile': { label: 'Волшебная стрела', spell: 'magic-missile', subjects: ['caster', 'enemy'] },
  'cast-burst': { label: 'Огненный шар', spell: 'fireball', subjects: ['caster', 'enemy', 'enemy-2'] },
  'cast-beam': { label: 'Молния', spell: 'lightning-bolt', subjects: ['caster', 'enemy', 'enemy-2'] },
  'cast-ray': { label: 'Ведьмин снаряд', spell: 'witch-bolt', subjects: ['caster', 'enemy'] },
  'cast-aura': { label: 'Духовные стражи', spell: 'spirit-guardians', subjects: ['caster', 'ally'] },
  healing: { label: 'Лечащее слово', spell: 'healing-word', subjects: ['caster', 'ally'] },
  summon: { label: 'Божественное оружие', spell: 'spiritual-weapon', subjects: ['caster', 'summon'] },
}

const conditionPreview = {
  fighter: [{ id: 'stunned' }, { id: 'poisoned' }],
  caster: [{ id: 'bless' }],
}
const persistentPreview = persistentSpellEffectsFromProjection([{
  id: 'lab-web', spell_id: 'web', source_actor: 'caster', area_shape: 'cube', radius_feet: 10,
  center: { x: 9, y: 6 }, cells: [{ x: 9, y: 6 }, { x: 9, y: 7 }, { x: 10, y: 6 }, { x: 10, y: 7 }],
}], { caster: { effect_id: 'lab-web' } })

function configuredOption<T extends Record<string, unknown>>(options: T, candidate: string | null, fallback: keyof T) {
  return candidate && Object.hasOwn(options, candidate) ? candidate as keyof T : fallback
}

function queryProgress(value: string | null, fallback: number) {
  return value?.trim() && Number.isFinite(Number(value)) ? Math.max(0, Math.min(.999, Number(value))) : fallback
}

function figureFor(id: string): BoardAnimationActor | null {
  const separator = id.indexOf(':')
  const group = separator < 0 ? '' : id.slice(0, separator), key = id.slice(separator + 1)
  const spec = Object.hasOwn(campaignEnemySpecies, id) ? campaignEnemySpecies[id] : undefined
  const stat = group === 'stat' ? statBlocks.get(key) : statBlocksBySlug.get(id)
  const [heroClass, heroSpecies] = group === 'hero' ? key.split(':') : []
  const hero = heroClass && Object.hasOwn(ASTOHAN_HERO_FIGURES, heroClass)
    ? ASTOHAN_HERO_FIGURES[heroClass as keyof typeof ASTOHAN_HERO_FIGURES] : undefined
  const species = hero && heroSpecies && Object.hasOwn(HERO_SPECIES, heroSpecies) ? heroSpecies as keyof typeof HERO_SPECIES : undefined
  const npc = group === 'npc' && Object.hasOwn(NPCS, key) ? NPCS[key as keyof typeof NPCS] : undefined
  const summon = group === 'summon' && Object.hasOwn(SUMMONS, key) ? SUMMONS[key as keyof typeof SUMMONS] : undefined
  const modelKey = group === 'model' ? key : summon ? `astohan-summon-${key}` : undefined
  const label = spec?.[0] ?? stat?.name_ru ?? hero?.label ?? npc?.[0] ?? summon ?? modelKey
  if (!label) return null
  const size: ActorFootprint['size'] = npc?.[2] ?? (stat?.size === 'large' ? 2 : stat?.size === 'huge' ? 3 : stat?.size === 'gargantuan' ? 4 : 1)
  const kind: BoardAnimationActor['kind'] = hero || group === 'model' ? 'hero' : summon ? 'summon' : npc ? 'neutral' : 'enemy'
  const appearance: ActorAppearance | undefined = hero && (species === 'halfling' || species === 'gnome') ? {
    version: 2, profile: hero.profile === 'mage' ? 'mage' : hero.profile === 'rogue' ? 'rogue' : 'warrior',
    equipment: 'unknown', loadout: {}, stature: 'small',
  } : undefined
  const actor = {
    id, x: Math.floor((WIDTH - size) / 2), y: Math.floor((HEIGHT - size) / 2), label,
    kind, species, appearance,
    archetype: spec?.[1] ?? stat?.creature_type ?? npc?.[1] ?? (hero ? heroClass : undefined),
    shapeModelKey: modelKey,
    color: '#bc9260', footprint: { version: 1 as const, size },
  }
  return actor
}

const benchmarkExtras: BoardAnimationActor[] = [
  [5, 3, 'Волк', 'beast'], [7, 3, 'Гоблин', 'humanoid'], [9, 3, 'Багбир', 'humanoid'], [11, 4, 'Скелет', 'undead'],
  [5, 8, 'Орк', 'humanoid'], [7, 8, 'Хобгоблин', 'humanoid'], [9, 8, 'Гнолл', 'humanoid'], [12, 7, 'Зомби', 'undead'],
].map(([x, y, label, archetype], i) => ({ id: `extra-${i}`, x: Number(x), y: Number(y), label: String(label), archetype: String(archetype), kind: 'enemy', color: '#b8665d' }))

let revision = 0
function readQuery() { return { params: new URLSearchParams(location.search), revision: ++revision } }
function canvas() { return document.querySelector<HTMLCanvasElement>('.board3d-canvas, .graphics-lab-canvas-2d') }
function setQuery(query: string) {
  const url = new URL(location.href)
  url.search = query
  history.replaceState(null, '', url)
  window.dispatchEvent(new PopStateEvent('popstate'))
}

Object.assign(window, { graphicsLab: {
  setQuery,
  ready: () => {
    const view = canvas()
    if (new URLSearchParams(location.search).get('benchmark') === 'idle') {
      return Number(view?.dataset.frames) > 0 && !document.querySelector('.board-view-error')
    }
    return view?.dataset.labRevision === String(revision) && view?.dataset.labReady === 'true'
  },
  stats: () => {
    const view = canvas()
    return view ? { ...view.closest<HTMLElement>('main')?.dataset, ...view.dataset, width: String(view.width), height: String(view.height) } : null
  },
} })

const labCellSize = 74
const lab2DScene: BoardScene = { map, palette: DEFAULT_BOARD_PALETTE, cellSize: labCellSize, lighting: false }

function drawLabActor(context: CanvasRenderingContext2D, actor: BoardAnimationActor) {
  const center = actorPresentationCenter(map, actor)
  const x = center.x * labCellSize
  const y = center.y * labCellSize
  context.beginPath()
  context.arc(x, y, labCellSize * .19, 0, Math.PI * 2)
  context.fillStyle = actor.color ?? '#d6a55a'
  context.fill()
  context.strokeStyle = '#f7ead8'
  context.lineWidth = 2
  context.stroke()
  context.font = '600 14px system-ui'
  context.textAlign = 'center'
  context.strokeStyle = '#242119'
  context.lineWidth = 4
  context.strokeText(actor.label, x, y + 47)
  context.fillStyle = '#f7ead8'
  context.fillText(actor.label, x, y + 47)
}

type ViewOffset = { x: number; y: number; width: number; height: number }

function queryViewOffset(value: string | null): ViewOffset | undefined {
  if (!value) return undefined
  const parts = value.split(',').map(Number)
  if (parts.length !== 4 || parts.some(part => !Number.isFinite(part))) return undefined
  const [x, y, width, height] = parts
  if (width <= 0 || height <= 0) return undefined
  return { x, y, width, height }
}

function GraphicsLab2D({ actors, events, progress, revision, effectOff, viewOffset, areaReference }: {
  actors: BoardAnimationActor[]
  events: GameEvent[] | undefined
  progress: number | undefined
  revision: number
  effectOff: boolean
  viewOffset?: ViewOffset
  areaReference?: BoardEffectRenderer[]
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const cues = useMemo(() => combatAnimationCuesFromEvents(events ?? []).filter(isSpellAnimationCue), [events])
  useEffect(() => {
    const canvas = canvasRef.current
    const context = canvas?.getContext('2d')
    if (!canvas || !context) return
    const terrain = document.createElement('canvas')
    const floor = terrain.getContext('2d')
    if (!floor) return
    const mapWidth = WIDTH * labCellSize
    const mapHeight = HEIGHT * labCellSize
    const tileSize = TILE_CELLS * labCellSize
    const tiles = visibleTiles(map, { x: 0, y: 0, width: WIDTH, height: HEIGHT })
    let currentCue = cues[0]
    let currentProgress = progress ?? 0
    const teleport = cues.find(cue => cue.kind === 'channel' && cue.channelType === 'teleport')

    const placeBoard = (surface: CanvasRenderingContext2D) => {
      surface.setTransform(1, 0, 0, 1, 0, 0)
      if (viewOffset) {
        surface.scale(canvas.width / viewOffset.width, canvas.height / viewOffset.height)
        surface.translate(-viewOffset.x, -viewOffset.y)
      }
      const fit = Math.min(1, canvas.width * .96 / mapWidth, canvas.height / mapHeight)
      surface.translate((canvas.width - fit * mapWidth) / 2, (canvas.height - fit * mapHeight) / 2)
      surface.scale(fit, fit)
    }

    const paint = () => {
      context.setTransform(1, 0, 0, 1, 0, 0)
      context.clearRect(0, 0, canvas.width, canvas.height)
      context.drawImage(terrain, 0, 0)
      const channel = currentCue?.kind === 'channel' && currentCue.channelType === 'teleport' ? currentCue : null
      const effectTime = channel ? spellEffectFrame(channel, currentProgress) : currentProgress
      if (currentCue && !effectOff) {
        placeBoard(context)
        drawBoardEffects(context, lab2DScene, [createSpellEffectRenderer({
          cue: currentCue, progress: effectTime, actors, reducedMotion: combatAnimationUsesReducedMotion(currentCue),
        })])
      }
      if (teleport?.kind === 'channel') {
        const actor = actors.find(a => a.id === teleport.actorId)
        const { position, alpha } = teleportFigureFrame(teleport, channel ? effectTime : 1, combatAnimationUsesReducedMotion(teleport))
        if (actor && position && alpha > 0) {
          placeBoard(context)
          context.save()
          context.globalAlpha = alpha
          drawLabActor(context, { ...actor, ...position })
          context.restore()
        }
      }
      canvas.dataset.labRenderer = '2d'
      canvas.dataset.labRevision = String(revision)
      canvas.dataset.labActors = String(actors.length)
      canvas.dataset.labCue = currentCue?.kind ?? ''
      canvas.dataset.labEffects = String(Boolean(currentCue))
      canvas.dataset.labEffectOff = String(effectOff)
      canvas.dataset.labReady = 'true'
    }

    const resize = () => {
      const width = canvas.clientWidth
      const height = canvas.clientHeight
      if (!width || !height) return
      terrain.width = canvas.width = width
      terrain.height = canvas.height = height
      placeBoard(floor)
      for (const tile of tiles) {
        floor.save()
        floor.translate(tile.tileX * tileSize, tile.tileY * tileSize)
        floor.beginPath()
        floor.rect(0, 0, tileSize, tileSize)
        floor.clip()
        drawTerrainTile(floor, lab2DScene, tile)
        floor.restore()
      }
      if (areaReference) drawBoardEffects(floor, lab2DScene, areaReference)
      for (const actor of actors) if (actor.id !== teleport?.actorId) drawLabActor(floor, actor)
      paint()
    }
    resize()
    const observer = new ResizeObserver(resize)
    observer.observe(canvas)
    let nextFrame = 0
    if (progress == null && currentCue) {
      let cueIndex = 0
      let startedAt = performance.now()
      const animate = (now: number) => {
        currentCue = cues[cueIndex]
        if (!currentCue) {
          paint()
          return
        }
        const duration = Math.max(combatAnimationUsesReducedMotion(currentCue) ? 120 : 1, currentCue.durationMs)
        currentProgress = Math.max(0, Math.min(1, (now - startedAt) / duration))
        paint()
        if (currentProgress >= 1) {
          cueIndex += 1
          startedAt = now
        }
        nextFrame = requestAnimationFrame(animate)
      }
      nextFrame = requestAnimationFrame(animate)
    }
    return () => { observer.disconnect(); cancelAnimationFrame(nextFrame) }
  }, [actors, cues, progress, revision, effectOff, viewOffset, areaReference])

  return <canvas ref={canvasRef} className="graphics-lab-canvas-2d" aria-label="Арена проверки заклинаний"
    style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }} />
}
function GraphicsLab() {
  const [{ params, revision }, setLocation] = useState(readQuery)
  const [replay, setReplay] = useState(0)
  const [error, setError] = useState('')
  const [manifest, setManifest] = useState(DEFAULT_ACTOR_MODEL_MANIFEST)
  useEffect(() => {
    const abort = new AbortController()
    void loadActorModelManifest({ signal: abort.signal }).then(setManifest).catch(() => {
      if (!abort.signal.aborted) setError('Каталог фигурок недоступен.')
    })
    const update = () => setLocation(readQuery())
    window.addEventListener('popstate', update)
    return () => { abort.abort(); window.removeEventListener('popstate', update) }
  }, [])

  const capture = params.get('capture') === '1'
  const benchmark = params.get('benchmark') === '1'
  const idleBenchmark = params.get('benchmark') === 'idle'
  const benchmarkArena = benchmark || idleBenchmark
  const mode: Mode = benchmarkArena || params.has('spell') ? 'spell' : params.has('attack') ? 'attack' : 'figure'
  const selection = benchmarkArena ? 'fireball' : params.get(mode) ?? 'ogre'
  const sceneId = mode === 'figure' && selection.startsWith('combat:') ? selection.slice('combat:'.length) : ''
  const scene = Object.hasOwn(COMBAT_SCENES, sceneId) ? COMBAT_SCENES[sceneId] : undefined
  const entry = scene?.spell ? spells.get(scene.spell) : scene?.attack ? attacks.get(scene.attack)
    : mode === 'spell' ? spells.get(selection) : mode === 'attack' ? attacks.get(selection) : undefined
  const canUse2D = !benchmarkArena && (mode === 'spell' || Boolean(scene?.spell))
  const renderer2D = canUse2D && params.get('renderer') === '2d'
  const effectOff = capture && params.get('effectOff') === '1'
  const viewOffset = useMemo(() => capture ? queryViewOffset(params.get('viewOffset')) : undefined, [capture, params])
  const figure = useMemo(() => mode === 'figure' && !scene ? figureFor(selection) : null, [mode, scene, selection])
  const empty = params.get('empty') === '1'
  const pose = configuredOption(POSES, params.get('pose'), 'idle')
  const hasAction = !idleBenchmark && Boolean(entry || scene?.event)
  // Скрипт съёмки фигур передаёт фазу как pose и всегда добавляет at=0.42.
  const phaseValue = params.get('phase') ?? (scene ? params.get('pose') : null)
  const phase = configuredOption(PHASES, phaseValue, scene ? 'impact' : 'windup')
  const live = !benchmark && hasAction && phaseValue === 'play'
  const sceneFrame = entry?.type === 'attack' && entry.attackKind === 'melee' && phase === 'impact' ? .48 : PHASES[phase][1]
  const cueProgress = !hasAction || live ? undefined
    : scene ? queryProgress(capture ? null : params.get('at'), sceneFrame)
      : queryProgress(params.get('at'), PHASES[benchmark ? 'impact' : phase][1])
  const figureProgress = queryProgress(params.get('at'), RESTING_POSES.has(pose) ? .98 : .42)
  const outcome = scene?.outcome ?? params.get('outcome') ?? 'hit'
  const confirmedSpellHit = capture && entry?.type === 'spell' && entry.spell.id === 'guiding-bolt' && params.get('spellHit') === '1'
  const actors = useMemo(() => {
    if (empty) return []
    if (!entry) {
      if (!scene) return figure ? [figure] : []
      const fighter = { ...figureFor('hero:fighter')!, id: 'fighter', defeated: scene.defeated, x: sceneId === 'move' ? 9 : 8 }
      return scene.statuses ? [fighter, { ...previewActors()[0], x: 7, y: 5 }] : [fighter]
    }
    const base = previewActors(entry).filter(actor => actor.id !== 'summon' || (entry.type === 'spell' && entry.family === 'summon'))
    if (scene) return base.filter(actor => (scene.subjects ?? ['caster', 'enemy']).includes(actor.id))
    return benchmarkArena ? [...base, ...benchmarkExtras] : base
  }, [entry, empty, figure, benchmarkArena, scene, sceneId])
  const conditions = useMemo(() => scene?.statuses ? conditionPreview
    : scene?.condition ? { fighter: [{ id: scene.condition }] } : undefined, [scene])
  const focusRequest = useMemo(() => scene && actors.length ? {
    x: actors.reduce((sum, actor) => sum + actor.x, 0) / actors.length,
    y: actors.reduce((sum, actor) => sum + actor.y, 0) / actors.length,
    nonce: revision,
  } : undefined, [scene, actors, revision])
  const visualBatch = useMemo(() => {
    if (empty || idleBenchmark) return null
    const preview = entry ? buildPreviewEvents(entry, replay) : scene?.event ? [scene.event] : []
    if (!preview.length) return null
    const id = `graphics-lab:${mode}:${selection}:${outcome}:${benchmark}:${live}:${replay}${confirmedSpellHit ? ':hit' : ''}`
    const events = preview.map((event, index) => ({
      ...event, event_id: `${id}:${event.event_id ?? index}`, command_id: id,
      payload: event.event_type === 'AttackResolved' ? {
        ...event.payload, hit: outcome === 'hit' || outcome === 'critical', critical: outcome === 'critical', blocked: outcome === 'blocked',
      } : event.payload,
    }))
    if (confirmedSpellHit) {
      const cast = events.find(event => event.event_type === 'SpellCast')
      if (cast?.target_ids?.length) events.push({
        event_id: id + ':spell-hit', command_id: id, event_type: 'AttackResolved',
        actor_id: cast.actor_id, target_ids: cast.target_ids,
        payload: { spell_id: 'guiding-bolt', hit: true, damage_type: 'radiant' },
      })
    }
    if (scene?.attack && (outcome === 'hit' || outcome === 'critical')) events.push({
      event_id: `${id}:damage`, command_id: id, event_type: 'DamageApplied',
      actor_id: 'caster', target_ids: ['enemy'], payload: { applied_amount: outcome === 'critical' ? 16 : 8, hp_after: 2 },
    })
    return { id, events, npcTurns: [] }
  }, [entry, empty, idleBenchmark, benchmark, live, mode, outcome, replay, scene, selection, confirmedSpellHit])

  const evidenceCells = useMemo(() => {
    if (!capture || !visualBatch || entry?.type !== 'spell') return []
    const cue = combatAnimationCuesFromEvents(visualBatch.events).find(isSpellAnimationCue)
    if (cue?.kind === 'burst') return spellBurstCells(map, cue, actors)
    if (cue?.kind !== 'aura' || cue.auraType !== 'spell' || cue.radiusFeet <= 0) return []
    const carrier = actors.find(actor => actor.id === cue.actorId)
    if (!carrier) return []
    const center = cue.center ?? carrier
    return areaCellsForActor({
      shape: 'sphere', origin: center, target: center, originMode: 'self',
      sizeFeet: cue.radiusFeet, bounds: { minX: 0, minY: 0, maxX: WIDTH - 1, maxY: HEIGHT - 1 },
    }, carrier, map)
  }, [actors, capture, entry, visualBatch])
  const evidenceArea = effectOff && params.get('evidenceArea') === '1'
  const areaReference = useMemo<BoardEffectRenderer[] | undefined>(() => {
    if (!evidenceArea || !evidenceCells.length) return undefined
    return [(context, { cellSize }) => {
      context.fillStyle = '#ff00ff'
      for (const { x, y } of evidenceCells) context.fillRect(x * cellSize, y * cellSize, cellSize, cellSize)
    }]
  }, [evidenceArea, evidenceCells])
  function change(changes: Record<string, string>) {
    const next = new URLSearchParams(params)
    for (const [name, value] of Object.entries(changes)) {
      if (value) next.set(name, value)
      else next.delete(name)
    }
    setQuery(next.toString())
  }
  function changeMode(next: Mode) {
    setQuery(new URLSearchParams({ [next]: next === 'spell' ? 'fireball' : next === 'attack' ? 'longsword' : 'ogre' }).toString())
  }

  const options = (entries: readonly (readonly [string, string])[]) => entries.map(([id, label]) => <option value={id} key={id}>{label}</option>)
  const missing = !empty && !entry && !figure && !scene ? `В каталоге стенда нет «${selection}».` : ''
  return <main className={`graphics-lab${capture ? ' graphics-lab-capture' : ''}`}
    data-lab-family={entry?.type === 'spell' ? entry.family : undefined} data-lab-area-cell-count={evidenceCells.length} data-lab-arena-actors={actors.length}>
    {!capture && <form className="graphics-lab-controls" aria-label="Графический стенд" onSubmit={event => event.preventDefault()}>
      <label>Режим<select value={mode} onChange={event => changeMode(event.target.value as Mode)}>
        <option value="figure">Фигурка</option><option value="spell">Заклинание</option><option value="attack">Атака</option>
      </select></label>
      <label>{mode === 'figure' ? 'Фигурка' : 'Действие'}<select value={selection} onChange={event => change({ [mode]: event.target.value })}>
        {mode === 'figure' ? <>
          <optgroup label="Боевые сценарии">{options(Object.entries(COMBAT_SCENES).map(([id, item]) => [`combat:${id}`, item.label]))}</optgroup>
          <optgroup label="Враги Асстохана">{options(Object.entries(campaignEnemySpecies).map(([id, [label]]) => [id, label]))}</optgroup>
          <optgroup label="Сюжетные лица">{options(Object.entries(NPCS).map(([id, [label]]) => [`npc:${id}`, label]))}</optgroup>
          <optgroup label="Герои по классу">{options(Object.entries(ASTOHAN_HERO_FIGURES).map(([id, hero]) => [`hero:${id}`, hero.label]))}</optgroup>
          <optgroup label="Жрец по расе">{options(Object.entries(HERO_SPECIES).map(([id, label]) => [`hero:cleric:${id}`, `Жрец · ${label}`]))}</optgroup>
          <optgroup label="Призванные существа">{options(Object.entries(SUMMONS).map(([id, label]) => [`summon:${id}`, label]))}</optgroup>
          <optgroup label="Каталог моделей">{options(availableActorModels(manifest).map(model => [`model:${model.key}`, model.label]))}</optgroup>
          <optgroup label="Стат-блоки 2014">{options(monsters.monsters.map(monster => [`stat:${monster.id}`, monster.name_ru]))}</optgroup>
        </> : mode === 'spell' ? options(COMBAT_EFFECTS_SPELL_ENTRIES.map(spell => [spell.spell.id, spell.spell.name]))
          : options(COMBAT_EFFECTS_ATTACK_ENTRIES.map(attack => [attack.id, attack.name]))}
      </select></label>
      {canUse2D && <label>Вид<select value={renderer2D ? '2d' : '3d'} onChange={event => change({ renderer: event.target.value })}>
        <option value="3d">3D</option><option value="2d">2D</option>
      </select></label>}
      {figure && <label>Поза<select value={pose} onChange={event => change({ pose: event.target.value, at: '' })}>{options(Object.entries(POSES))}</select></label>}
      {hasAction && <label>Фаза<select value={live ? 'play' : phase} onChange={event => change({ phase: event.target.value, at: '' })}>
          {options(Object.entries(PHASES).map(([id, [label]]) => [id, label]))}<option value="play">Проигрывание</option>
        </select></label>}
      {mode === 'attack' && <label>Исход<select value={outcome} onChange={event => change({ outcome: event.target.value })}>
        {options([['hit', 'Попадание'], ['miss', 'Промах'], ['critical', 'Крит'], ['blocked', 'Блок']])}
      </select></label>}
      {figure && <label>Кадр<input type="range" min="0" max="0.999" step=".001" value={figureProgress} onChange={event => change({ at: event.target.value })} /></label>}
      {hasAction && <button type="button" onClick={() => { setReplay(value => value + 1); change({ phase: 'play', at: '' }) }}>Проиграть</button>}
    </form>}
    <div className="graphics-lab-stage">
      {renderer2D ? <GraphicsLab2D actors={actors} events={visualBatch?.events} progress={cueProgress} revision={revision} effectOff={effectOff} viewOffset={viewOffset} areaReference={areaReference} />
        : <TacticalBoard3D map={map} columns={WIDTH} rows={HEIGHT} irregular={false} ariaLabel="Ровная арена" themeKey="graphics-lab" artUrl={null}
        cells={[]} overlayCells={[]} animationActors={actors} conditions={conditions} conditionVersion={revision}
        persistentSpellEffects={scene?.statuses ? persistentPreview : undefined} effectRenderers={areaReference} focusRequest={focusRequest}
        visualBatch={visualBatch} onUnavailable={setError} campaignId="graphics-lab" viewResetKey={!hasAction ? 'figure' : live ? 'play' : 'action'}
        lab={idleBenchmark ? undefined : { revision, figurePose: figure ? { pose, progress: figureProgress } : undefined, cueProgress, benchmark, effectOff, viewOffset,
          projectedPoses: Boolean(scene), activeActorId: scene?.active ? 'fighter' : undefined }} />}
      {((!renderer2D && error) || missing) && <p className="board-view-error" role="alert">{(!renderer2D && error) || missing}</p>}
    </div>
  </main>
}

createRoot(document.getElementById('root')!).render(<GraphicsLab />)
