import { useEffect, useMemo, useState } from 'react'
import { createRoot } from 'react-dom/client'
import monsters from '../data/compendia/dnd_5e_2014/monsters.json'
import { availableActorModels, DEFAULT_ACTOR_MODEL_MANIFEST, loadActorModelManifest, type ActorPose } from './actor-models'
import { campaignEnemySpecies } from './astohan-enemy-figures'
import { ASTOHAN_HERO_FIGURES } from './astohan-hero-figures'
import { COMBAT_EFFECTS_ATTACK_ENTRIES, COMBAT_EFFECTS_SPELL_ENTRIES, buildPreviewEvents, previewActors } from './CombatEffectsLab'
import TacticalBoard3D from './TacticalBoard3D'
import type { BoardAnimationActor } from './TacticalBoard'
import { tacticalMapFromCells } from './tactical-map-client'
import type { ActorFootprint } from './types'
import './board3d.css'
import './graphics-lab.css'

const POSES: Record<ActorPose, string> = {
  idle: 'Покой', walk: 'Шаг', attack: 'Удар', 'ranged-attack': 'Выстрел',
  hit: 'Попадание', death: 'Гибель', cast: 'Колдовство', spawn: 'Появление',
}
const PHASES = {
  windup: ['Замах', .06], flight: ['Полёт', .32], impact: ['Удар', .72], aftermath: ['Остаток', .94],
} as const
type Phase = keyof typeof PHASES
type Mode = 'figure' | 'spell' | 'attack'

const NPCS = {
  ares: 'Король Арес', ivara: 'Маршал Ивара Тейн', oren: 'Орен Фаль', mira: 'Мира Венн',
  lomar: 'Ломар', kaelan: 'Каэлан Вердант', sargat: 'Саргат', lars: 'Ларс', toban: 'Тобан',
  gedrik: 'Гедрик Сол', trent: 'Трент', 'ash-traveler': 'Незнакомец в пепельном плаще',
}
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
  const hero = group === 'hero' && Object.hasOwn(ASTOHAN_HERO_FIGURES, key) ? ASTOHAN_HERO_FIGURES[key as keyof typeof ASTOHAN_HERO_FIGURES] : undefined
  const npc = group === 'npc' && Object.hasOwn(NPCS, key) ? NPCS[key as keyof typeof NPCS] : undefined
  const summon = group === 'summon' && Object.hasOwn(SUMMONS, key) ? SUMMONS[key as keyof typeof SUMMONS] : undefined
  const modelKey = group === 'model' ? key : summon ? `astohan-summon-${key}` : undefined
  const label = spec?.[0] ?? stat?.name_ru ?? hero?.label ?? npc ?? summon ?? modelKey
  if (!label) return null
  const size: ActorFootprint['size'] = stat?.size === 'large' ? 2 : stat?.size === 'huge' ? 3 : stat?.size === 'gargantuan' ? 4 : 1
  return {
    id, x: Math.floor((WIDTH - size) / 2), y: Math.floor((HEIGHT - size) / 2), label,
    kind: hero || group === 'model' ? 'hero' : summon ? 'summon' : npc ? 'neutral' : 'enemy',
    archetype: spec?.[1] ?? stat?.creature_type ?? (hero ? key : undefined),
    shapeModelKey: modelKey,
    color: '#bc9260', footprint: { version: 1, size },
  }
}

const benchmarkExtras: BoardAnimationActor[] = [
  [5, 3, 'Волк', 'beast'], [7, 3, 'Гоблин', 'humanoid'], [9, 3, 'Багбир', 'humanoid'], [11, 4, 'Скелет', 'undead'],
  [5, 8, 'Орк', 'humanoid'], [7, 8, 'Хобгоблин', 'humanoid'], [9, 8, 'Гнолл', 'humanoid'], [12, 7, 'Зомби', 'undead'],
].map(([x, y, label, archetype], i) => ({ id: `extra-${i}`, x: Number(x), y: Number(y), label: String(label), archetype: String(archetype), kind: 'enemy', color: '#b8665d' }))

let revision = 0
function readQuery() { return { params: new URLSearchParams(location.search), revision: ++revision } }
function canvas() { return document.querySelector<HTMLCanvasElement>('.board3d-canvas') }
function setQuery(query: string) {
  const url = new URL(location.href)
  url.search = query
  history.replaceState(null, '', url)
  window.dispatchEvent(new PopStateEvent('popstate'))
}

Object.assign(window, { graphicsLab: {
  setQuery,
  ready: () => canvas()?.dataset.labRevision === String(revision) && canvas()?.dataset.labReady === 'true',
  stats: () => {
    const view = canvas()
    return view ? { ...view.dataset, width: String(view.width), height: String(view.height) } : null
  },
} })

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
  const mode: Mode = benchmark || params.has('spell') ? 'spell' : params.has('attack') ? 'attack' : 'figure'
  const selection = benchmark ? 'fireball' : params.get(mode) ?? 'ogre'
  const entry = mode === 'spell' ? spells.get(selection) : mode === 'attack' ? attacks.get(selection) : undefined
  const figure = useMemo(() => mode === 'figure' ? figureFor(selection) : null, [mode, selection])
  const empty = params.get('empty') === '1'
  const pose = configuredOption(POSES, params.get('pose'), 'idle')
  const phase = configuredOption(PHASES, params.get('phase'), 'windup')
  const live = !benchmark && params.get('phase') === 'play'
  const cueProgress = !entry || live ? undefined
    : queryProgress(params.get('at'), PHASES[benchmark ? 'impact' : phase][1])
  const figureProgress = queryProgress(params.get('at'), pose === 'death' ? .98 : .42)
  const outcome = params.get('outcome') ?? 'hit'
  const actors = useMemo(() => {
    if (empty) return []
    if (!entry) return figure ? [figure] : []
    const base = previewActors(entry).filter(actor => actor.id !== 'summon' || (entry.type === 'spell' && entry.family === 'summon'))
    return benchmark ? [...base, ...benchmarkExtras] : base
  }, [entry, empty, figure, benchmark])
  const visualBatch = useMemo(() => {
    if (!entry || empty) return null
    const id = `graphics-lab:${mode}:${selection}:${outcome}:${benchmark}:${live}:${replay}`
    const events = buildPreviewEvents(entry, replay).map(event => ({
      ...event, event_id: `${id}:${event.event_id}`, command_id: id,
      payload: event.event_type === 'AttackResolved' ? {
        ...event.payload, hit: outcome === 'hit' || outcome === 'critical', critical: outcome === 'critical', blocked: outcome === 'blocked',
      } : event.payload,
    }))
    return { id, events, npcTurns: [] }
  }, [entry, empty, benchmark, live, mode, outcome, replay, selection])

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
  const missing = !empty && !entry && !figure ? `В каталоге стенда нет «${selection}».` : ''
  return <main className={`graphics-lab${capture ? ' graphics-lab-capture' : ''}`}>
    {!capture && <form className="graphics-lab-controls" aria-label="Стенд 3D" onSubmit={event => event.preventDefault()}>
      <label>Режим<select value={mode} onChange={event => changeMode(event.target.value as Mode)}>
        <option value="figure">Фигурка</option><option value="spell">Заклинание</option><option value="attack">Атака</option>
      </select></label>
      <label>{mode === 'figure' ? 'Фигурка' : 'Действие'}<select value={selection} onChange={event => change({ [mode]: event.target.value })}>
        {mode === 'figure' ? <>
          <optgroup label="Враги Асстохана">{options(Object.entries(campaignEnemySpecies).map(([id, [label]]) => [id, label]))}</optgroup>
          <optgroup label="Сюжетные лица">{options(Object.entries(NPCS).map(([id, label]) => [`npc:${id}`, label]))}</optgroup>
          <optgroup label="Герои по классу">{options(Object.entries(ASTOHAN_HERO_FIGURES).map(([id, hero]) => [`hero:${id}`, hero.label]))}</optgroup>
          <optgroup label="Призванные существа">{options(Object.entries(SUMMONS).map(([id, label]) => [`summon:${id}`, label]))}</optgroup>
          <optgroup label="Каталог моделей">{options(availableActorModels(manifest).map(model => [`model:${model.key}`, model.label]))}</optgroup>
          <optgroup label="Стат-блоки 2014">{options(monsters.monsters.map(monster => [`stat:${monster.id}`, monster.name_ru]))}</optgroup>
        </> : mode === 'spell' ? options(COMBAT_EFFECTS_SPELL_ENTRIES.map(spell => [spell.spell.id, spell.spell.name]))
          : options(COMBAT_EFFECTS_ATTACK_ENTRIES.map(attack => [attack.id, attack.name]))}
      </select></label>
      {mode === 'figure' ? <label>Поза<select value={pose} onChange={event => change({ pose: event.target.value, at: '' })}>{options(Object.entries(POSES))}</select></label>
        : <label>Фаза<select value={params.get('phase') === 'play' ? 'play' : phase} onChange={event => change({ phase: event.target.value, at: '' })}>
          {options(Object.entries(PHASES).map(([id, [label]]) => [id, label]))}<option value="play">Проигрывание</option>
        </select></label>}
      {mode === 'attack' && <label>Исход<select value={outcome} onChange={event => change({ outcome: event.target.value })}>
        {options([['hit', 'Попадание'], ['miss', 'Промах'], ['critical', 'Крит'], ['blocked', 'Блок']])}
      </select></label>}
      {mode === 'figure' && <label>Кадр<input type="range" min="0" max="0.999" step=".001" value={figureProgress} onChange={event => change({ at: event.target.value })} /></label>}
      {mode !== 'figure' && <button type="button" onClick={() => { setReplay(value => value + 1); change({ phase: 'play', at: '' }) }}>Проиграть</button>}
    </form>}
    <div className="graphics-lab-stage">
      <TacticalBoard3D map={map} columns={WIDTH} rows={HEIGHT} irregular={false} ariaLabel="Ровная арена" themeKey="graphics-lab" artUrl={null}
        cells={[]} overlayCells={[]} animationActors={actors} visualBatch={visualBatch} onUnavailable={setError} campaignId="graphics-lab" viewResetKey={mode === 'figure' ? 'figure' : live ? 'play' : 'action'}
        lab={{ revision, figurePose: figure ? { pose, progress: figureProgress } : undefined, cueProgress, benchmark }} />
      {(error || missing) && <p className="board-view-error" role="alert">{error || missing}</p>}
    </div>
  </main>
}

createRoot(document.getElementById('root')!).render(<GraphicsLab />)
