import { useEffect, useMemo, useRef, useState } from 'react'
import { combatCell, combatCenter, meters, type CombatPoint } from './world-combat-measures'
import { arenaPlacement } from './combat-lab-placement'
import { CombatLabSetupBook } from './CombatLabSetupBook'
import { cellAt, decodeTacticalMap } from './tactical-map-client'
import './combat-lab-studio.css'
import { BookOpen, Check, ChevronLeft, ChevronRight, Plus, Replace, Shuffle, Trash2 } from 'lucide-react'
import type { ActorFootprint, SerializedTacticalMap } from './types'
import { CombatLabBoard } from './CombatLabBoard'
import { labRequest } from './combat-lab-client'
import { MonsterStatBlock, type MonsterCatalogEntry } from './MonsterStatBlock'

export type ArenaMember = { source: 'hero' | 'class'; campaignId?: string; heroId?: string; classId?: string; ownerId?: string; spellIds?: string[]; level: number; x: number; y: number; combat_point?: CombatPoint }
export type ArenaEnemy = { monsterId: string; x: number; y: number; combat_point?: CombatPoint }
export type ArenaConfig = { mapId: string; party: ArenaMember[]; enemies: ArenaEnemy[] }
type Difficulty = 'easy' | 'medium' | 'hard' | 'deadly'
type Assessment = { difficulty: Difficulty | 'trivial'; rawXp: number; adjustedXp: number; multiplier: number; thresholds: Record<Difficulty, number>; partyLevels: number[]; warnings: string[]; requestedDifficulty?: Difficulty; matched?: boolean }
type ArenaMap = { id: string; name: string; description?: string; cells: { x: number; y: number; type: string; difficult?: boolean; passable?: boolean }[]; width: number; height: number; map?: SerializedTacticalMap }
// Миниатюра строится из того же каталога, что и поле. Новые карты не требуют снимков.
function ArenaPlan({ arena }: { arena: ArenaMap }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const ctx = ref.current?.getContext('2d')
    if (!ctx) return
    const map = arena.map && decodeTacticalMap(arena.map)
    const scale = Math.min(232 / arena.width, 138 / arena.height)
    ctx.clearRect(0, 0, 248, 154)
    const colors = { wood: '#ad763e', grass: '#717847', stone: '#b59f81', marble: '#e6d8b8',
      sand: '#cfb783', earth: '#8f6947', metal: '#787774', ice: '#a1bebc' }
    for (const cell of arena.cells) {
      const tile = map && cellAt(map, cell.x, cell.y)
      const water = tile?.surface === 'water' || cell.type === 'water'
      ctx.fillStyle = water ? '#427c7b' : (tile?.passable ?? cell.passable) === false || cell.type === 'wall'
        ? '#443d32' : colors[tile?.material ?? 'stone']
      const x = 124 + (cell.x - arena.width / 2) * scale
      const y = 77 + (cell.y - arena.height / 2) * scale
      ctx.fillRect(x, y, scale - .4, scale - .4)
    }
  }, [arena])
  return <canvas aria-hidden="true" ref={ref} width={248} height={154} />
}

type Catalog = {
  heroes: { id: string; campaignId: string; name: string; className: string; level: number }[]
  classes: { id: string; name: string }[]
  monsters: MonsterCatalogEntry[]
  maps: ArenaMap[]
  encounterThemes?: { id: string; name: string }[]
  limits: { party: number; enemies: number }
}
const DIFFICULTIES = { trivial: 'Ниже лёгкой', easy: 'Лёгкая', medium: 'Средняя', hard: 'Тяжёлая', deadly: 'Смертельная' }
const TIERS: Difficulty[] = ['easy', 'medium', 'hard', 'deadly']
const xp = (value: number) => value.toLocaleString('ru-RU')
const SETUP_KEY = 'skazanie-combat-lab-setup-v1'
function savedConfig(catalog: Catalog, key: string): ArenaConfig | null {
  try {
    const saved = JSON.parse(sessionStorage.getItem(key) ?? 'null') as ArenaConfig | null
    const map = catalog.maps.find((item) => item.id === saved?.mapId)
    if (!saved || !map || !Array.isArray(saved.party) || !Array.isArray(saved.enemies)
      || saved.party.length > catalog.limits.party || saved.enemies.length > catalog.limits.enemies) return null
    if (!saved.party.every((member) => member && (member.spellIds === undefined || (member.source === 'class' && Array.isArray(member.spellIds) && member.spellIds.every(id => typeof id === 'string'))) && Number.isInteger(member.level) && member.level >= 1 && member.level <= 12 && (member.source === 'class'
      ? catalog.classes.some((item) => item.id === member.classId)
      : member.source === 'hero' && catalog.heroes.some((item) => item.id === member.heroId && item.campaignId === member.campaignId)))) return null
    if (!saved.enemies.every((member) => member && catalog.monsters.some((item) => item.id === member.monsterId))) return null
    const placement = arenaPlacement(map, catalog.monsters)
    const actors = [...saved.party, ...saved.enemies]
    for (const [index, actor] of actors.entries()) {
      const taken = actors.slice(0, index)
      if (placement.fits(actor, taken)) continue
      const free = 'monsterId' in actor ? placement.free('enemy', taken, actor.monsterId) : placement.free('party', taken)
      if (!free) return null
      delete actor.combat_point
      Object.assign(actor, free)
    }
    return { ...saved, party: saved.party.map((member) => member.source === 'hero'
      ? { ...member, level: catalog.heroes.find((item) => item.id === member.heroId && item.campaignId === member.campaignId)!.level }
      : member) }
  } catch { return null }
}

export function CombatLabSetup({ disabled, onChange, onFootprints, sandbox = false, shared }: {
  shared?: {
    config: ArenaConfig
    onChange: (config: ArenaConfig) => void
    members: { id: string; name: string }[]
    me: string
    hostId?: string
  }
  sandbox?: boolean
  disabled: boolean; onChange?: (config: ArenaConfig | null) => void
  onFootprints?: (sizes: Map<string, ActorFootprint>) => void
}) {
  const key = sandbox ? SETUP_KEY + '-sandbox' : SETUP_KEY
  const isShared = !!shared
  const apiBase = isShared ? '/api/combat-lab' : '/api/admin/combat-lab'
  const [editing, setEditing] = useState<{ index: number; actor: ArenaMember } | null>(null)
  const [catalog, setCatalog] = useState<Catalog | null>(null)
  const [localConfig, setLocalConfig] = useState<ArenaConfig>({ mapId: '', party: [], enemies: [] })
  // При опросе комнаты состав может приходить заново без изменений.
  const snapshot = shared && JSON.stringify(shared.config)
  const sharedConfig = useMemo(() => snapshot ? JSON.parse(snapshot) as ArenaConfig : null, [snapshot])
  const config = sharedConfig ?? localConfig
  const setConfig = shared?.onChange ?? setLocalConfig
  const [pane, setPane] = useState<'maps' | 'party' | 'enemies' | 'difficulty'>(shared ? 'party' : 'maps')
  const inspector = useRef<HTMLDivElement>(null)
  useEffect(() => { inspector.current?.scrollTo(0, 0) }, [pane])
  useEffect(() => {
    const list = inspector.current
    if (!list || pane !== 'maps') return
    const active = list.querySelector<HTMLButtonElement>('.lab-studio-maps [aria-pressed=true]')
    if (!active) return
    const top = active.getBoundingClientRect().top - list.getBoundingClientRect().top
    if (top < 0 || top + active.offsetHeight > list.clientHeight) {
      list.scrollTop += top - (list.clientHeight - active.offsetHeight) / 2
    }
  }, [pane, config.mapId, catalog])
  const [heroChoice, setHeroChoice] = useState('')
  const [classChoice, setClassChoice] = useState(sandbox ? 'wizard' : 'fighter')
  const [level, setLevel] = useState(5)
  const [monsterChoice, setMonsterChoice] = useState('')
  const [quantity, setQuantity] = useState(1)
  const [search, setSearch] = useState('')
  const [selection, setSelected] = useState<string | null>(null)
  const selected = selection && (selection.startsWith('party-') ? config.party : config.enemies)[Number(selection.slice(6))] ? selection : null
  const [error, setError] = useState('')
  const [catalogAttempt, setCatalogAttempt] = useState(0)
  const [difficulty, setDifficulty] = useState<Difficulty>('medium')
  const [theme, setTheme] = useState('generic')
  const [assessment, setAssessment] = useState<Assessment | null>(null)
  const [assessmentError, setAssessmentError] = useState('')
  const [assessing, setAssessing] = useState(false)
  const [generating, setGenerating] = useState(false)
  const [generationNotice, setGenerationNotice] = useState<{ config: ArenaConfig; text: string } | null>(null)
  const selectionSeed = useRef(1)
  const generationRequest = useRef<AbortController | null>(null)
  const locked = disabled || generating
  const editingChanged = editing && JSON.stringify(editing.actor) !== JSON.stringify(config.party[editing.index])
  useEffect(() => {
    if (!editingChanged) return
    setEditing(null)
    setError('Другой игрок изменил героя. Откройте книгу заново, чтобы увидеть новый выбор.')
  }, [editingChanged])
  useEffect(() => {
    if (!snapshot) return
    generationRequest.current?.abort()
    setGenerating(false)
  }, [snapshot])
  useEffect(() => () => generationRequest.current?.abort(), [])
  useEffect(() => {
    const abort = new AbortController()
    setError('')
    void labRequest<Catalog>(apiBase + '/catalog', { signal: abort.signal }).then((body) => {
      if (abort.signal.aborted) return
      setCatalog(body)
      const goblin = sandbox && body.monsters.find(monster => monster.id === 'dnd_5e_2014:monster:goblin')
      setMonsterChoice((goblin && goblin.id) || body.monsters[0]?.id || '')
      if (!isShared) setLocalConfig(savedConfig(body, key) ?? { mapId: (sandbox && body.maps.find(item => item.id === 'salt-wharf')?.id) || body.maps[0]?.id || '', party: [], enemies: [] })
    }).catch((reason: Error) => { if (!abort.signal.aborted) setError(reason.message) })
    return () => abort.abort()
  }, [catalogAttempt, key, sandbox, apiBase, isShared])
  useEffect(() => {
    if (isShared || !catalog || !config.mapId) return
    try { sessionStorage.setItem(key, JSON.stringify(config)) } catch { /* закрытое хранилище не мешает настройке */ }
  }, [catalog, config, key, isShared])
  useEffect(() => { if (!isShared) onChange?.(!generating && config.party.length && config.enemies.length && config.mapId ? config : null) }, [config, generating, onChange, isShared])
  useEffect(() => {
    setAssessment(null); setAssessmentError('')
    if (!config.party.length) { setAssessing(false); return }
    const abort = new AbortController()
    setAssessing(true)
    const timer = setTimeout(() => {
      void labRequest<{ assessment: Assessment }>(apiBase + '/encounter/assess', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ config }), signal: abort.signal,
      }).then((body) => { if (!abort.signal.aborted) setAssessment(body.assessment) })
        .catch((reason: Error) => { if (!abort.signal.aborted) setAssessmentError(reason.message) })
        .finally(() => { if (!abort.signal.aborted) setAssessing(false) })
    }, 200)
    return () => { clearTimeout(timer); abort.abort() }
  }, [config, apiBase])
  const map = catalog?.maps.find((item) => item.id === config.mapId)
  const placement = useMemo(() => arenaPlacement(map, catalog?.monsters), [map, catalog])
  useEffect(() => {
    if (catalog) onFootprints?.(new Map(catalog.monsters.map(monster => [monster.name, placement.footprint(monster.id)!])))
  }, [catalog, placement, onFootprints])
  const labelParty = (member: ArenaMember) => member.source === 'hero'
    ? catalog?.heroes.find((hero) => hero.id === member.heroId && hero.campaignId === member.campaignId)?.name ?? 'Герой'
    : catalog?.classes.find((item) => item.id === member.classId)?.name ?? 'Герой'
  const addHero = (source: 'hero' | 'class') => {
    if (locked || !catalog || config.party.length >= catalog.limits.party) return
    const position = placement.free('party', [...config.party, ...config.enemies])
    if (!position) return setError('На карте не осталось свободного места')
    const hero = catalog.heroes.find((item) => item.campaignId + '/' + item.id === heroChoice)
    if (source === 'hero' && (!hero || config.party.some((item) => item.heroId === hero.id && item.campaignId === hero.campaignId))) return
    if (source === 'class' && (!Number.isInteger(level) || level < 1 || level > 12)) return
    const member: ArenaMember = source === 'hero' && hero ? { source, campaignId: hero.campaignId, heroId: hero.id, level: hero.level, ...position }
      : { source, classId: classChoice, level, ...position, ...(shared && { ownerId: shared.me }) }
    setSelected('party-' + config.party.length)
    setConfig({ ...config, party: [...config.party, member] }); setError('')
  }
  const addStandardParty = () => {
    if (locked || config.party.length || !Number.isInteger(level) || level < 1 || level > 12) return
    const party: ArenaMember[] = []
    for (const classId of ['fighter', 'rogue', 'cleric', 'wizard']) {
      const position = placement.free('party', [...party, ...config.enemies])
      if (!position) return setError('На карте не осталось свободного места')
      party.push({ source: 'class', classId, level, ...position, ...(shared && { ownerId: shared.me }) })
    }
    setConfig({ ...config, party }); setError('')
  }
  const addEnemies = () => {
    if (locked || !catalog || !monsterChoice) return
    if (!Number.isSafeInteger(quantity) || quantity < 1 || config.enemies.length + quantity > catalog.limits.enemies) return setError('Превышен допустимый состав противников')
    const enemies = [...config.enemies]
    for (let i = 0; i < quantity; i++) {
      const position = placement.free('enemy', [...config.party, ...enemies], monsterChoice)
      if (!position) return setError('На карте не осталось свободного места')
      enemies.push({ monsterId: monsterChoice, ...position })
    }
    setSelected('enemy-' + config.enemies.length); setConfig({ ...config, enemies }); setError('')
  }
  const enemyIndex = selected?.startsWith('enemy-') ? Number(selected.slice(6)) : -1
  const selectedEnemy = config.enemies[enemyIndex]
  const selectedActor = selectedEnemy ?? (selected ? config.party[Number(selected.slice(6))] : undefined)
  const replaceEnemy = () => {
    if (locked || !selectedEnemy || !monsterChoice) return
    const taken = [...config.party, ...config.enemies.filter(enemy => enemy !== selectedEnemy)]
    const replacement = { ...selectedEnemy, monsterId: monsterChoice }
    const position = placement.fits(replacement, taken) ? replacement : placement.free('enemy', taken, monsterChoice)
    if (!position) return setError('На карте нет места для этого существа.')
    setConfig({ ...config, enemies: config.enemies.map((enemy, index) => index === enemyIndex ? { ...position, monsterId: monsterChoice } : enemy) })
    setError('')
  }
  const cycleMap = (step: number) => {
    if (!catalog?.maps.length) return
    const index = catalog.maps.findIndex(item => item.id === config.mapId)
    changeMap(catalog.maps[(index + step + catalog.maps.length) % catalog.maps.length].id)
  }
  const changeMap = (mapId: string) => {
    const next = catalog?.maps.find((item) => item.id === mapId)
    if (locked || !next) return
    const nextPlacement = arenaPlacement(next, catalog?.monsters)
    const placed: Array<ArenaMember | ArenaEnemy> = []
    const relocate = <T extends ArenaMember | ArenaEnemy>(actor: T, side: 'party' | 'enemy') => {
      const position = nextPlacement.free(side, placed, 'monsterId' in actor ? actor.monsterId : undefined)
      if (!position) throw new Error('На этой карте недостаточно места для состава')
      const result = { ...actor, ...position, combat_point: undefined }
      placed.push(result)
      return result
    }
    try {
      setConfig({ mapId, party: config.party.map((actor) => relocate(actor, 'party')), enemies: config.enemies.map((actor) => relocate(actor, 'enemy')) })
      setError(''); setSelected(null)
    } catch (reason) { setError((reason as Error).message) }
  }
  const generate = async () => {
    if (locked || !config.party.length) return
    const abort = new AbortController(); generationRequest.current = abort
    setGenerating(true); setError('')
    try {
      const result = await labRequest<{ config: ArenaConfig; assessment: Assessment }>(apiBase + '/encounter/generate', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ config, difficulty, theme, seed: selectionSeed.current++ }), signal: abort.signal,
      })
      if (!abort.signal.aborted) {
        setConfig(result.config); setSelected(null)
        setGenerationNotice(result.assessment.matched === false ? { config: result.config, text: `В выбранном наборе нет точного совпадения. Подобрана опасность: ${DIFFICULTIES[result.assessment.difficulty].toLocaleLowerCase('ru')}.` } : null)
      }
    } catch (reason) { if (!abort.signal.aborted) setError((reason as Error).message) }
    finally { if (!abort.signal.aborted) setGenerating(false) }
  }
  const selectedPoint = selectedActor && (selectedActor.combat_point ?? combatCenter(selectedActor))
  const others = [...config.party, ...config.enemies].filter(actor => actor !== selectedActor)
  const canPlace = (point: CombatPoint) => placement.fits({
    ...combatCell(point), combat_point: point, monsterId: selectedEnemy?.monsterId,
  }, others)
  const place = (x: number, y: number, combat_point?: CombatPoint) => {
    if (locked || !selected || !map) return
    if (!canPlace(combat_point ?? combatCenter({ x, y }))) return setError('Выберите свободное место в пределах карты. Боец не должен задевать препятствия и других участников.')
    if (combat_point) ({ x, y } = combatCell(combat_point))
    const [side, rawIndex] = selected.split('-'); const index = Number(rawIndex)
    if (side === 'party') setConfig({ ...config, party: config.party.map((actor, i) => i === index ? { ...actor, x, y, combat_point } : actor) })
    else setConfig({ ...config, enemies: config.enemies.map((actor, i) => i === index ? { ...actor, x, y, combat_point } : actor) })
    setError('')
  }
  const filteredMonsters = (catalog?.monsters ?? []).filter((item) => item.name.toLocaleLowerCase('ru').includes(search.trim().toLocaleLowerCase('ru')))
  const monster = filteredMonsters.find((item) => item.id === monsterChoice)
  const chosenMonsters = (catalog?.monsters ?? []).filter((item) => config.enemies.some((enemy) => enemy.monsterId === item.id))
  const levelValid = Number.isInteger(level) && level >= 1 && level <= 12
  return <div className="combat-lab-setup lab-studio">
    {error && <p role="alert" className="combat-lab-error">{error}</p>}
    {!catalog ? <p>{error ? <button onClick={() => setCatalogAttempt((value) => value + 1)}>Повторить загрузку каталога</button> : 'Загрузка героев, бестиария и карт…'}</p> : <div className="combat-lab-workspace">
      {(sandbox || shared) && editing && !editingChanged && <CombatLabSetupBook member={editing.actor} classes={catalog.classes} apiBase={apiBase} locked={locked}
        onClose={() => setEditing(null)} onSave={hero => {
          setConfig({ ...config, party: config.party.map((actor, index) => index === editing.index ? hero : actor) })
          setSelected('party-' + editing.index); setEditing(null); setError('')
        }} />}
      <div className="lab-studio-panel">
        <nav aria-label="Настройка арены">
          {([['maps', 'Арена'], ['party', 'Отряд'], ['enemies', 'Противники'], ['difficulty', 'Опасность']] as const).map(([id, name]) =>
            <button type="button" key={id} aria-pressed={pane === id} onClick={() => setPane(id)}>{name}</button>)}
        </nav>
        <div ref={inspector} className="combat-lab-rosters">
          {pane === 'maps' && <div className="lab-studio-maps">
            <h2>Поле боя</h2>
            {catalog.maps.map(item => <button key={item.id} disabled={locked} aria-pressed={item.id === config.mapId}
              onClick={() => { if (item.id !== config.mapId) changeMap(item.id) }}>
              <ArenaPlan arena={item} />
              <span>{item.name}<small>{meters(item.width * 5).toLocaleString('ru-RU', { maximumFractionDigits: 1 })} × {meters(item.height * 5).toLocaleString('ru-RU', { maximumFractionDigits: 1 })} м</small></span>
              {item.id === config.mapId && <Check size={18} />}
            </button>)}
            <p className="combat-lab-note">При смене карты бойцы займут стартовые позиции.</p>
          </div>}
          {sandbox && (pane === 'party' || pane === 'enemies') && <div className="lab-roster-reset">
            <span>{!config.party.length ? 'Добавьте героя' : !config.enemies.length ? 'Добавьте противника' : 'Выберите бойца и место'}</span>
            <button disabled={locked || !(config.party.length || config.enemies.length)} onClick={() => {
              setConfig({ mapId: config.mapId, party: [], enemies: [] })
              setSelected(null); setSearch(''); setQuantity(1); setError(''); setHeroChoice('')
            }}>Очистить поле</button>
          </div>}
          <fieldset hidden={pane !== 'party'} disabled={locked}><legend>Отряд <span>{config.party.length} / {catalog.limits.party}</span></legend>
            <div className="combat-lab-inline"><label>Учебный герой<select value={classChoice} onChange={(event) => setClassChoice(event.target.value)}>{catalog.classes.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
              <label>Уровень<input type="number" min="1" max="12" value={level} onChange={(event) => setLevel(Number(event.target.value))} /></label></div>
            <div className="combat-lab-inline-actions"><button onClick={() => addHero('class')} disabled={!levelValid || config.party.length >= catalog.limits.party}><Plus size={16} />Добавить героя</button>
              {!config.party.length && <button onClick={addStandardParty} disabled={!levelValid}>Собрать четырёх</button>}</div>
            {!config.party.length && <p className="combat-lab-note">Воин, плут, жрец и волшебник выбранного уровня.</p>}
            {sandbox && <p className="combat-lab-note">Учебный комплект зависит от класса.</p>}
            {!shared && <details className="combat-lab-import"><summary>Копировать героя со снаряжением</summary>
              {catalog.heroes.length ? <><label>Герой из кампании<select value={heroChoice} onChange={(event) => setHeroChoice(event.target.value)}><option value="">Выберите героя</option>{catalog.heroes.map((hero) => <option key={hero.campaignId + '/' + hero.id} value={hero.campaignId + '/' + hero.id} disabled={config.party.some((member) => member.heroId === hero.id && member.campaignId === hero.campaignId)}>{hero.name}, {hero.className}, ур. {hero.level} ({hero.campaignId})</option>)}</select></label><button onClick={() => addHero('hero')} disabled={!heroChoice || config.party.length >= catalog.limits.party || config.party.some((member) => member.campaignId + '/' + member.heroId === heroChoice)}>Копировать героя</button><p className="combat-lab-note">Копия начинает с полными ОЗ. Уровень, снаряжение и выбор заклинаний сохраняются.</p></> : <p className="combat-lab-note">В кампаниях редакции 2014 пока нет доступных героев.</p>}
            </details>}
            <ul className="combat-lab-placement-list">{config.party.map((actor, index) => <li key={'party-' + index}><button aria-pressed={selected === 'party-' + index} onClick={() => setSelected('party-' + index)}>{actor.classId && <img src={`/assets/ui/class-icons/${actor.classId}.webp`} alt="" />}<span>{index + 1}. {labelParty(actor)}</span><span className="combat-lab-note">Ур. {actor.level}</span></button>
              {(sandbox || shared) && actor.source === 'class' && <button className="lab-book-open" onClick={() => setEditing({ index, actor })}
                aria-label={'Класс, уровень и заклинания героя ' + (index + 1)} title="Класс, уровень и заклинания">
                <BookOpen size={18}/> {actor.spellIds?.length}
              </button>}
              <button aria-label={'Убрать героя ' + (index + 1)} onClick={() => { setConfig({ ...config, party: config.party.filter((_, i) => i !== index) }); setSelected(null) }}><Trash2 size={16} /></button>
              {shared && <label className="lab-hero-owner">Управляет
                <select aria-label={'Кто управляет героем ' + (index + 1)} value={actor.ownerId || shared.hostId || ''}
                  onChange={event => setConfig({ ...config, party: config.party.map((other, i) =>
                    i === index ? { ...other, ownerId: event.target.value } : other) })}>
                  {shared.members.map(player => <option key={player.id} value={player.id}>{player.name}{player.id === shared.me ? ' (вы)' : ''}</option>)}
                </select>
              </label>}
            </li>)}</ul>
            {sandbox && config.party.some(hero => hero.source === 'class') && <p className="combat-lab-note">Книга рядом с героем открывает выбор класса, уровня и заклинаний.</p>}
          </fieldset>
          <fieldset hidden={pane !== 'enemies'} disabled={locked}><legend>Противники <span>{config.enemies.length} / {catalog.limits.enemies}</span></legend>
            {!config.enemies.length && <p className="combat-lab-note">Подберите стычку для отряда или добавьте врагов из бестиария.</p>}
            <ul className="combat-lab-placement-list">{config.enemies.map((actor, index) => {
              const entry = catalog.monsters.find((item) => item.id === actor.monsterId)
              return <li key={'enemy-' + index}><button aria-pressed={selected === 'enemy-' + index} onClick={() => setSelected('enemy-' + index)}>{entry?.image?.startsWith('/assets/') && <img src={entry.image} alt="" />}<span>{config.party.length + index + 1}. {entry?.name}</span><span className="combat-lab-note">ПО {entry?.cr}</span></button><button aria-label={'Убрать противника ' + (index + 1)} onClick={() => { setConfig({ ...config, enemies: config.enemies.filter((_, i) => i !== index) }); setSelected(null) }}><Trash2 size={16} /></button></li>
            })}</ul>
            {chosenMonsters.length > 0 && <details><summary>Способности и ограничения противников</summary>{chosenMonsters.map((item) => <div key={item.id}><a href={item.sourceUrl} target="_blank" rel="noreferrer">{item.name}</a><p className="combat-lab-note">{Array.isArray(item.limitations) ? item.limitations.join(' ') : item.limitations || 'Боевые действия статблока поддержаны.'}</p></div>)}</details>}
            <details className="combat-lab-bestiary" open><summary>Выбрать противника · {catalog.monsters.length} существ</summary>
              <label>Поиск в бестиарии<input type="search" value={search} onChange={(event) => { const value = event.target.value; setSearch(value); const match = catalog.monsters.find((item) => item.name.toLocaleLowerCase('ru').includes(value.trim().toLocaleLowerCase('ru'))); setMonsterChoice(match?.id ?? '') }} placeholder="Название существа" /></label>
              <label>Существо<select value={monster?.id ?? ''} onChange={(event) => setMonsterChoice(event.target.value)} disabled={!filteredMonsters.length}>{!filteredMonsters.length && <option value="">Ничего не найдено</option>}{filteredMonsters.map((item) => <option key={item.id} value={item.id}>{item.name} — ПО {item.cr}</option>)}</select></label>
              {monster && <div className="combat-lab-monster-detail">{(monster.images?.[0] ?? monster.image) && <img src={monster.images?.[0] ?? monster.image} alt={monster.name} />}<div><strong>{monster.name}</strong><p>ПО {monster.cr}, {monster.hp} ОЗ{monster.ac ? ', КД ' + monster.ac : ''}</p><a href={monster.sourceUrl} target="_blank" rel="noreferrer">Статблок на dnd.su</a></div></div>}
              {monster?.statBlock && <details className="combat-lab-statblock-details"><summary>Характеристики и умения</summary><MonsterStatBlock monster={monster} /></details>}
              <div className="combat-lab-inline"><label>Количество<input type="number" min="1" max={Math.max(1, catalog.limits.enemies - config.enemies.length)} value={quantity} onChange={(event) => setQuantity(Number(event.target.value))} /></label><button onClick={addEnemies} disabled={!monster || !Number.isInteger(quantity) || quantity < 1 || config.enemies.length + quantity > catalog.limits.enemies}><Plus size={16} />Добавить</button></div>
              {selectedEnemy && <button className="lab-replace" type="button" disabled={!monster || selectedEnemy.monsterId === monster.id} onClick={replaceEnemy}>
                <Replace size={16} />Заменить противника №{config.party.length + enemyIndex + 1}
              </button>}
              {monster?.limitations && <p className="combat-lab-note">{Array.isArray(monster.limitations) ? monster.limitations.join(' ') : monster.limitations}</p>}
            </details>
          </fieldset>
          <fieldset hidden={pane !== 'difficulty'} disabled={locked} className="combat-lab-encounter"><legend>Опасность стычки</legend>
            {catalog.encounterThemes && <label className="combat-lab-theme">Противники для подбора<select value={theme} onChange={(event) => setTheme(event.target.value)}>{catalog.encounterThemes.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>}
            <div className="combat-lab-inline"><label>Желаемая опасность<select value={difficulty} onChange={(event) => setDifficulty(event.target.value as Difficulty)}>{TIERS.map((item) => <option key={item} value={item}>{DIFFICULTIES[item]}</option>)}</select></label><button className="combat-lab-primary" onClick={() => void generate()} disabled={!config.party.length}><Shuffle size={16} />{generating ? 'Подбираю…' : config.enemies.length ? 'Подобрать другой состав' : 'Подобрать стычку'}</button></div>
            <p className="combat-lab-note">Подбор заменяет противников; отряд и карта сохраняются.</p>
            {generationNotice?.config === config && <p className="combat-lab-warning" role="status">{generationNotice.text}</p>}
            <div aria-live="polite" className="combat-lab-assessment">
              {!config.party.length ? <p>Добавьте героев для расчёта.</p> : assessing ? <p>Расчёт опасности…</p> : assessment && <>
                <p className={'combat-lab-danger ' + assessment.difficulty}><strong>{config.enemies.length ? DIFFICULTIES[assessment.difficulty] : 'Противники не выбраны'}</strong>{config.enemies.length > 0 && <span>{xp(assessment.adjustedXp)} скорректированного опыта</span>}</p>
                <dl className="combat-lab-thresholds">{TIERS.map((item) => <div key={item}><dt>{DIFFICULTIES[item]}</dt><dd>{xp(assessment.thresholds[item])}</dd></div>)}</dl>
                {config.enemies.length > 0 && <p className="combat-lab-note">Опыт существ {xp(assessment.rawXp)} × {assessment.multiplier} за численность. Множитель влияет на оценку, а не на награду.</p>}
                {assessment.warnings.map((warning, i) => <p key={i} className="combat-lab-warning">{warning}</p>)}
              </>}
              {assessmentError && <p className="combat-lab-error" role="alert">{assessmentError}</p>}
            </div>
            <p className="combat-lab-note">Оценка D&D 2014 по уровням и опыту. Снаряжение, тактика, рельеф и частичная поддержка способностей могут изменить исход.</p>
          </fieldset>
        </div>
        <div className="lab-studio-footer">
          <span>Отряд {config.party.length} · Враги {config.enemies.length}
            {assessment && config.enemies.length > 0 && <small>Опасность · {DIFFICULTIES[assessment.difficulty].toLocaleLowerCase('ru')}</small>}
          </span>
          {pane === 'maps' ? <button className="combat-lab-primary" onClick={() => setPane('party')}>Собрать отряд</button>
            : pane === 'party' ? <button onClick={() => setPane('enemies')}>К противникам</button>
            : pane === 'enemies' ? <button onClick={() => setPane('difficulty')}>Подбор стычки</button>
            : <button onClick={() => setPane('enemies')}>К противникам</button>}
        </div>
      </div>
      <div className="combat-lab-field">
        <div className="lab-map-choice">
          <button type="button" disabled={locked} aria-label="Предыдущая карта" onClick={() => cycleMap(-1)}><ChevronLeft size={18} /></button>
          <select aria-label="Карта" disabled={locked} value={config.mapId} onChange={(event) => changeMap(event.target.value)}>{catalog.maps.map((item) => <option key={item.id} value={item.id}>{item.name} — {meters(item.width * 5).toLocaleString('ru-RU', { maximumFractionDigits: 2 })} × {meters(item.height * 5).toLocaleString('ru-RU', { maximumFractionDigits: 2 })} м</option>)}</select>
          <button type="button" disabled={locked} aria-label="Следующая карта" onClick={() => cycleMap(1)}><ChevronRight size={18} /></button>
        </div>
        {sandbox && map && selected && selectedPoint && <div className="lab-place-hint">
          <span role="status">{selectedEnemy
            ? catalog.monsters.find(item => item.id === selectedEnemy.monsterId)?.name
            : labelParty(config.party[Number(selected.slice(6))])} — выберите место на карте.</span>
          <form key={[selected, selectedPoint.x, selectedPoint.z, config.mapId].join('/')} onSubmit={event => {
            event.preventDefault()
            const data = new FormData(event.currentTarget)
            const point = { x: Number(data.get('x')), z: Number(data.get('z')) }
            const anchor = combatCell(point)
            place(anchor.x, anchor.y, point)
          }}>
            <label>X, м<input name="x" type="number" disabled={locked} required step="any" defaultValue={Number(selectedPoint.x.toFixed(4))} /></label>
            <label>Z, м<input name="z" type="number" disabled={locked} required step="any" defaultValue={Number(selectedPoint.z.toFixed(4))} /></label>
            <button type="submit" disabled={locked}>Поставить</button>
          </form>
        </div>}
        {map?.description && <p className="combat-lab-note">{map.description}</p>}
        {sandbox && map?.id === 'salt-wharf' && <p className="combat-lab-note">
          Со стражником или бандитом появится сигнальная рында. Успейте перерезать верёвку до второго раунда.
        </p>}
        {map && <CombatLabBoard preview map={map.map} cells={map.cells} actors={[
          ...config.party.map((actor, i) => ({ ...actor, id: 'party-' + i, name: labelParty(actor), image: actor.classId ? '/assets/ui/class-icons/' + actor.classId + '.webp' : undefined, side: 'party' as const, hp: 1, maxHp: 1 })),
          ...config.enemies.map((actor, i) => {
            const entry = catalog.monsters.find(item => item.id === actor.monsterId)
            return { ...actor, id: 'enemy-' + i, name: entry?.name ?? 'Противник', image: entry?.image,
              footprint: placement.footprint(actor.monsterId), side: 'enemy' as const, hp: 1, maxHp: 1 }
          }),
        ]} activeActorId={selected} canPlace={canPlace} onSelectActor={locked ? undefined : id => {
          setSelected(id)
          setPane(id.startsWith('party-') ? 'party' : 'enemies')
        }} onPlace={locked ? undefined : place} />}
        {(!sandbox || !selected) && <p className="combat-lab-note">Выберите бойца на карте или в списке, затем укажите свободное место.</p>}

      </div>
    </div>}
  </div>
}
