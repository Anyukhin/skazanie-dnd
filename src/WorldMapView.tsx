import { useMapLabels } from './map-labels'
import { useLayoutEffect, useRef, useState } from 'react'
import { Castle, Check, Clock3, Compass, Map as MapIcon, MapPin, Minus, Mountain, Navigation, Plus, Route, ScrollText, Trees } from 'lucide-react'
import type { GameState, WorldMapLocation, WorldMapRoute } from './types'
import { ARRIVAL_WARNING, KIND_LABELS, ROUTE_LABELS, currentWorldLocation, neighboringDestinations, routeDanger, shortestRoute, travelProposalText } from './world-travel'
import { CityOverviewView } from './CityOverviewView'
import { paintWorld } from './world-map-ink'
import { roadPoints, type Landscape } from './world-map-landscape'
import './world-map.css'
import { mapMatch } from './map-search'
import './map-search.css'

const WORLD_MAP_BACKGROUND_URL_RE = /^\/assets\/maps\/world\/skazanie\/[a-z0-9-]+-v[1-9][0-9]*\.webp$/u

function safeWorldMapBackgroundUrl(value: unknown) {
  const candidate = typeof value === 'string' ? value.trim() : ''
  return WORLD_MAP_BACKGROUND_URL_RE.test(candidate) ? candidate : ''
}

function safeWorldMapBackgroundAlt(value: unknown) {
  return typeof value === 'string'
    ? value.replace(/[\u0000-\u001f\u007f]/gu, ' ').replace(/\s+/gu, ' ').trim().slice(0, 240)
    : ''
}

function seedNumber(value: string) {
  let result = 2166136261
  for (const char of value) result = Math.imul(result ^ char.charCodeAt(0), 16777619)
  return result >>> 0
}

function randomFor(value: string) {
  let state = seedNumber(value) || 1
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 0x100000000
  }
}

function routePath(route: WorldMapRoute, byId: Map<string, WorldMapLocation>) {
  const from = byId.get(route.from)
  const to = byId.get(route.to)
  if (!from || !to) return ''
  const random = randomFor(route.id)
  const mx = (from.x + to.x) / 2 + (random() - .5) * 54
  const my = (from.y + to.y) / 2 + (random() - .5) * 42
  return `M ${from.x} ${from.y} Q ${mx} ${my} ${to.x} ${to.y}`
}

function Terrain({ state, landscape }: { state: GameState; landscape: Landscape | null }) {
  const map = state.worldMap!
  const canvas = useRef<HTMLCanvasElement>(null)
  const drawn = useRef('')
  useLayoutEffect(() => {
    if (!landscape) { drawn.current = ''; return }
    const brush = canvas.current?.getContext('2d')
    if (!brush) return
    // Масштаб, выбранное место и новые реплики не меняют географию.
    const { name, width, height, regions, places, roads } = landscape
    const drawing = JSON.stringify([name, width, height, regions, places.map(p => [p.x, p.y, p.name, p.kind]), roads])
    if (drawing === drawn.current) return
    brush.setTransform(2, 0, 0, 2, 0, 0)
    paintWorld(brush, landscape)
    drawn.current = drawing
  }, [landscape])
  return <g className="world-terrain" aria-hidden="true">
    {landscape && <foreignObject width={map.width} height={map.height} pointerEvents="none">
      <canvas ref={canvas} width={map.width * 2} height={map.height * 2}
        style={{ display: 'block', width: '100%', height: '100%' }}/>
    </foreignObject>}
    {map.regions.map((region) => <text key={`${region.id}-label`} className="world-region-label" x={region.x} y={region.y - region.radius * .47}>{region.name}</text>)}
  </g>
}

function LocationMarker({ location, selected, current, onSelect }: { location: WorldMapLocation; selected: boolean; current: boolean; onSelect: () => void }) {
  const major = ['capital', 'city', 'fortress'].includes(location.kind)
  return <g
    className={`world-location ${major ? 'major' : ''} ${selected ? 'selected' : ''} ${current ? 'current' : ''} ${location.visited ? 'visited' : ''}`}
    transform={`translate(${location.x} ${location.y})`}
    role="button"
    tabIndex={0}
    aria-label={`${location.name}${current ? ', здесь находится отряд' : ''}`}
    aria-current={current ? 'location' : undefined}
    aria-pressed={selected}
    onClick={onSelect}
    onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onSelect() } }}
  >
    <circle className="location-hit" r="26" />
    {location.kind === 'capital' || location.kind === 'city' ? <><circle className="location-ring" r={major ? 8 : 6}/><circle className="location-core" r={major ? 3.2 : 2.6}/></>
      : location.kind === 'fortress' ? <path className="location-symbol" d="M-8 7V-6h4v4h3v-4h4v4h3v-4h4V7Z" />
        : location.kind === 'ruin' || location.kind === 'dungeon' ? <path className="location-symbol" d="M-7 7 0-8 7 7Zm4-2h6" />
          : location.kind === 'port' ? <path className="location-symbol" d="M0-8v14m-6-9h12M-8 3q8 9 16 0" />
            : <><circle className="location-ring" r="5"/><circle className="location-core" r="2"/></>}
    {current && <g className="party-pin" transform="translate(0 -18)"><path d="M0 10C-9-1-7-9 0-9S9-1 0 10Z"/><circle cy="-3" r="2.5"/></g>}
    <text className="location-label" y={current ? 28 : 20}>{location.name}</text>
  </g>
}

export function WorldMapView({ state, busy, onTravel, onNarratorDecides, initialCity }: {
  state: GameState
  busy: boolean
  onTravel?: (action: string) => void
  onNarratorDecides?: () => void
  initialCity?: string
}) {
  const map = state.worldMap
  const labels = useMapLabels()
  const [selectedId, setSelectedId] = useState(() => initialCity || map?.currentLocationId || '')
  const [query, setQuery] = useState('')
  const [zoom, setZoom] = useState(1)
  const [pan, setPan] = useState<{ x: number; y: number } | null>(null)
  const [panning, setPanning] = useState(false)
  const drag = useRef<{ pointerId: number; x: number; y: number; viewX: number; viewY: number; inverse: DOMMatrix } | null>(null)
  const suppressClick = useRef(false)
  const [cityLocationId, setCityLocationId] = useState(initialCity ?? '')
  if (!map) return <section className="world-map-empty"><Compass size={40}/><h1>Карта мира составляется</h1><p>Хранитель мира ещё связывает места этой кампании с географией.</p></section>

  const cityLocation = map.locations.find((location) => location.id === cityLocationId && (location.known || location.visited || location.id === map.currentLocationId) && location.cityOverview)
  if (cityLocation) return <CityOverviewView key={cityLocation.id} campaignName={state.campaign} location={cityLocation} onBack={() => setCityLocationId('')}/>

  // Даже проекция сервера не является причиной разрешать произвольный href в
  // SVG: состояние клиента может быть устаревшим или собранным старым кодом.
  // Фон — только versioned WebP из каталога проекта; без него остаётся
  // процедурный рисунок открытых земель.
  const backgroundImage = safeWorldMapBackgroundUrl(map.backgroundImage)
  const backgroundAlt = backgroundImage ? safeWorldMapBackgroundAlt(map.backgroundAlt) : ''
  const current = currentWorldLocation(state)
  const knownLocations = map.locations.filter((location) => location.known || location.visited || location.id === current?.id)
  const byId = new Map(knownLocations.map((location) => [location.id, location]))
  const selected = byId.get(selectedId) ?? current
  // Рисунок, выбор пути и счётчик видят только известные переходы.
  const routes = map.routes.filter((item) => item.discovered && byId.has(item.from) && byId.has(item.to))
  const landscape = backgroundImage ? null : {
    name: map.name, width: map.width, height: map.height, regions: map.regions, places: knownLocations,
    roads: routes.map(item => ({
      kind: item.kind, points: roadPoints(item, byId.get(item.from)!, byId.get(item.to)!),
    })),
  }
  const route = shortestRoute(current?.id ?? '', selected?.id ?? '', routes)
  const routeIds = new Set(route.routes.map((item) => item.id))
  const routeNames = route.locationIds.map((id) => byId.get(id)?.name).filter(Boolean) as string[]
  const nextStop = route.locationIds.length > 2 ? byId.get(route.locationIds[1]) : selected
  // The server turns graph distance into campaign minutes together with route
  // kind, biome and danger. The preview therefore shows the number of map
  // transitions, which is useful to the player without inventing a second
  // client-side duration policy.
  const transitionCount = route.routes.length
  const highestDanger = routeDanger(route.routes)
  const selectedRegion = map.regions.find((region) => region.id === selected?.regionId)
  const currentRegion = map.regions.find((region) => region.id === current?.regionId)
  // Отряд первым, дальше посещённые, затем известные по карте — по имени внутри группы.
  const placeRank = (location: WorldMapLocation) => location.id === current?.id ? 0 : location.visited ? 1 : 2
  const placeList = [...knownLocations].sort((left, right) => placeRank(left) - placeRank(right) || left.name.localeCompare(right.name, 'ru'))
  const regionName = (id: string) => map.regions.find((region) => region.id === id)?.name ?? 'Неизведанный регион'
  const results = placeList.filter(p => mapMatch(query, p.name, KIND_LABELS[p.kind], regionName(p.regionId)))
  const searching = Boolean(query.trim())
  const viewWidth = map.width / zoom
  const viewHeight = map.height / zoom
  const focusX = pan?.x ?? selected?.x ?? map.width / 2
  const focusY = pan?.y ?? selected?.y ?? map.height / 2
  const viewX = Math.max(0, Math.min(map.width - viewWidth, focusX - viewWidth / 2))
  const viewY = Math.max(0, Math.min(map.height - viewHeight, focusY - viewHeight / 2))
  const combatActive = state.mechanics?.combat?.active === true
  const travelBlocked = busy || combatActive || !current
  const neighbors = onTravel && onNarratorDecides ? neighboringDestinations(state) : []

  // Формат строки — договор с сервером, а не проза (`travelProposalText`,
  // `src/world-travel.ts`): `detectPartyExitRequest` читает маркер и берёт из
  // кавычек первое место как исходное, а второе как пункт назначения. Пока
  // договора не было, кнопка отправляла текст, который не подходил ни под один
  // шаблон ухода: голосование не открывалось, решения группы не появлялось, а
  // без него сервер отказывается менять сцену — кнопка не работала вовсе.
  // Сторож на обе стороны — `test/party-exit-intent.test.mjs`.
  const proposeTravel = () => {
    if (!onTravel || !selected || !current || selected.id === current.id || !route.locationIds.length || travelBlocked) return
    onTravel(travelProposalText(current, selected, routeNames))
  }

  return <section className="world-map-page">
    <header className="world-map-header">
      <div>{current && <span className="world-map-eyebrow">{currentRegion ? `${currentRegion.name} · ` : ''}отряд в «{current.name}»</span>}<h1>{map.name}</h1><details className="world-map-intro"><summary>Об этом мире</summary><p>{state.campaignConcept?.worldSummary ?? 'Известные земли, дороги и места этой истории.'}</p></details></div>
      <div className="world-map-stats"><span><MapPin size={14}/>{knownLocations.length} мест</span><span><Route size={14}/>{routes.length} путей</span>{state.weather?.indicator && <span title={state.weather.weather_summary}><Clock3 size={14}/>{state.weather.indicator}</span>}</div>
    </header>

    <div className="world-map-layout">
      <div className="world-map-frame" style={{ aspectRatio: `${map.width} / ${map.height}`, minHeight: 0, alignSelf: 'start' }}>
        <svg ref={labels} className={`world-map-canvas${zoom > 1 ? ' pannable' : ''}${panning ? ' panning' : ''}`} style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }} viewBox={`${viewX} ${viewY} ${viewWidth} ${viewHeight}`} role="img" aria-label={`Глобальная карта кампании ${state.campaign}`}
          aria-description="Увеличенную карту можно перетаскивать левой кнопкой мыши. Клик по месту выбирает его."
          onPointerDown={(event) => {
            if (!event.isPrimary || event.button !== 0) return
            suppressClick.current = false
            const matrix = event.currentTarget.getScreenCTM()
            if (zoom <= 1 || !matrix) return
            drag.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, viewX, viewY, inverse: matrix.inverse() }
          }}
          onPointerMove={(event) => {
            const start = drag.current
            if (!start || event.pointerId !== start.pointerId) return
            if (!(event.buttons & 1)) { drag.current = null; setPanning(false); return }
            // Небольшое движение руки остаётся кликом по метке.
            if (!suppressClick.current && Math.hypot(event.clientX - start.x, event.clientY - start.y) < 4) return
            event.preventDefault()
            event.currentTarget.setPointerCapture(event.pointerId)
            suppressClick.current = true
            setPanning(true)
            const from = new DOMPoint(start.x, start.y).matrixTransform(start.inverse)
            const to = new DOMPoint(event.clientX, event.clientY).matrixTransform(start.inverse)
            const x = Math.max(0, Math.min(map.width - viewWidth, start.viewX + from.x - to.x))
            const y = Math.max(0, Math.min(map.height - viewHeight, start.viewY + from.y - to.y))
            setPan({ x: x + viewWidth / 2, y: y + viewHeight / 2 })
          }}
          onPointerUp={(event) => {
            if (drag.current?.pointerId !== event.pointerId) return
            drag.current = null
            setPanning(false)
            if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
          }}
          onPointerCancel={() => { drag.current = null; setPanning(false) }}
          onLostPointerCapture={() => { drag.current = null; setPanning(false) }}
          onClickCapture={(event) => {
            if (suppressClick.current && event.detail !== 0) { event.preventDefault(); event.stopPropagation() }
          }}
        >
          <defs>
            <filter id="paper-grain"><feTurbulence baseFrequency=".72" numOctaves="3" seed={seedNumber(map.name) % 97}/><feColorMatrix values="0 0 0 0 .25 0 0 0 0 .2 0 0 0 0 .12 0 0 0 .15 0"/><feBlend in="SourceGraphic" mode="multiply"/></filter>
            <pattern id="map-dots" width="22" height="22" patternUnits="userSpaceOnUse"><circle cx="2" cy="3" r=".7"/><circle cx="14" cy="12" r=".5"/></pattern>
          </defs>
          {backgroundImage
            ? <>
                <image
                  className="world-map-background"
                  href={backgroundImage}
                  style={{ opacity: .94, filter: 'saturate(.94) contrast(.98) brightness(1.02)' }}
                  x="0"
                  y="0"
                  width={map.width}
                  height={map.height}
                  preserveAspectRatio="xMidYMid slice"
                  role={backgroundAlt ? 'img' : undefined}
                  aria-label={backgroundAlt || undefined}
                />
                <rect className="world-map-background-veil" width={map.width} height={map.height} style={{ opacity: .1 }}/>
              </>
            : <rect className="world-paper" width={map.width} height={map.height}/>}
          <rect className="world-paper-dots" width={map.width} height={map.height} fill="url(#map-dots)"/>
          <Terrain state={state} landscape={landscape}/>
          <g className="world-routes">
            {routes.map((item, index) => <path key={item.id} className={`world-route route-${item.kind} danger-${item.danger} ${routeIds.has(item.id) ? 'selected' : ''}`} d={landscape
              ? 'M' + landscape.roads[index].points.map(p => p.x.toFixed(1) + ' ' + p.y.toFixed(1)).join('L')
              : routePath(item, byId)}/>)}
          </g>
          <g className="world-locations">
            {(searching ? results : knownLocations).map((location) => <LocationMarker key={location.id} location={location} selected={selected?.id === location.id} current={current?.id === location.id} onSelect={() => { setSelectedId(location.id); setPan(null); setQuery('') }}/>) }
          </g>
          {!backgroundImage && <g className="compass-rose" transform={`translate(${viewX + viewWidth - 55 / zoom} ${viewY + 58 / zoom}) scale(${1 / zoom})`} aria-hidden="true"><circle r="28"/><path d="M0-25 5-5 0 0-5-5ZM25 0 5 5 0 0 5-5ZM0 25-5 5 0 0 5 5ZM-25 0-5-5 0 0-5 5Z"/><text y="-34">С</text></g>}
        </svg>
        <div className="world-map-tools">
          <button onClick={() => setZoom((value) => Math.min(1.8, value + .2))} disabled={zoom >= 1.8} aria-label="Приблизить карту"><Plus size={17}/></button>
          <button onClick={() => setZoom((value) => Math.max(1, value - .2))} disabled={zoom <= 1} aria-label="Отдалить карту"><Minus size={17}/></button>
        </div>
        <div className="world-map-legend"><span><i className="legend-current"/>Отряд</span><span><i className="legend-visited"/>Посещено</span><span><i className="legend-known"/>Известно</span><span><i className="legend-road"/>Дорога</span><span><i className="legend-route"/>Маршрут</span></div>
      </div>

      <aside className="world-map-aside" aria-label="Места карты">
      <div className="map-find">
        <input type="search" aria-label="Поиск по карте" placeholder="Место, тип или регион" value={query} onChange={event => setQuery(event.target.value)} />
      </div>
      {!searching && <section className="world-map-inspector world-map-location-inspector" aria-label="Выбранное место">
        {!current && <p className="route-missing" role="status">Текущая точка отряда не совпадает с картой мира. Переход временно недоступен — обновите кампанию или обратитесь к мастеру.</p>}
        {selected && <>
          <div className="location-kind"><span>{selected.kind === 'fortress' ? <Castle size={18}/> : selected.kind === 'wilds' ? <Trees size={18}/> : selected.kind === 'ruin' || selected.kind === 'dungeon' ? <Mountain size={18}/> : <MapPin size={18}/>}</span><small>{KIND_LABELS[selected.kind]}</small></div>
          <h2>{selected.name}</h2>
          <p className="region-name">{selectedRegion?.name ?? 'Неизведанный регион'}</p>
          <p className="location-summary">{selected.summary || 'Об этом месте пока известно немного.'}</p>
          <div className="location-status">{selected.visited ? <span className="visited"><Check size={13}/>Посещено</span> : <span>Известно по карте</span>}{selected.id === current?.id && <b><Navigation size={13}/>Здесь отряд</b>}</div>
          {selected.cityOverview && <button type="button" className="city-overview-open game-action is-primary is-next is-compact" onClick={() => setCityLocationId(selected.id)}><MapIcon size={16}/>Открыть план города · {selected.cityOverview.districts.length} районов</button>}
          {selected.id !== current?.id && <div className="route-card">
            <header><Route size={16}/><strong>Выбранный путь</strong></header>
            {route.locationIds.length ? <>
              <div className="route-chain">{routeNames.map((name, index) => <span key={`${name}-${index}`}>{name}{index < routeNames.length - 1 && <i>→</i>}</span>)}</div>
              <dl><div><dt><Clock3 size={13}/>Путь</dt><dd>{transitionCount} {transitionCount === 1 ? 'переход' : transitionCount < 5 ? 'перехода' : 'переходов'}</dd></div><div><dt>Опасность в пути</dt><dd className={`danger-${highestDanger}`}>{highestDanger}</dd></div></dl>
              {onTravel && <>{!combatActive && <p className="travel-warning">{ARRIVAL_WARNING}</p>}
              <button className="travel-button game-action is-primary" disabled={travelBlocked} onClick={proposeTravel}><Navigation size={16}/>{combatActive
                ? 'Сначала завершите бой'
                : busy
                  ? 'Сначала завершите текущее действие'
                  : route.routes.length > 1 && nextStop
                    ? `Начать путь через «${nextStop.name}»`
                    : 'Предложить отряду этот путь'}</button>
              <small className="travel-note">{combatActive
                ? 'Во время боя глобальное перемещение недоступно.'
                : route.routes.length > 1 && nextStop
                  ? `Дальний путь проходит поэтапно: следующая локальная сцена откроется в точке «${nextStop.name}».`
                : 'Группа решает вместе. Если вы один, путь начнётся сразу.'}</small></>}
            </> : <p className="route-missing">Из текущего места ещё не открыт путь к этой точке.</p>}
          </div>}
          {selected.history && <details className="location-history"><summary>История места</summary><p>{selected.history}</p></details>}
          {!!selected.storyHooks?.length && <details className="location-hooks"><summary>Сюжетные зацепки</summary><ul>{selected.storyHooks.map((hook, index) => <li key={`${selected.id}-hook-${index}`}>{hook}</li>)}</ul></details>}
        </>}
        {onTravel && onNarratorDecides && <div className="world-road-choices">
            {!!neighbors.length && <label>Ближайшие дороги
              <select value={neighbors.some(d=>d.location.id===selected?.id)?selected?.id:''} onChange={event=>{
                setSelectedId(event.target.value || current?.id || '')
                setPan(null)
              }}>
                <option value="">Выберите место</option>
                {neighbors.map(({location,danger})=><option key={location.id} value={location.id}>{location.name} · опасность {danger}</option>)}
              </select>
            </label>}
            <button type="button" className="game-action is-compact" disabled={busy || combatActive} onClick={onNarratorDecides}>
              Пусть решит Рассказчик
            </button>
        </div>}
      </section>}
      {/* Список повторяет метки карты словами: те же известные места из
          проекции, тот же выбор. Слухов о местах без точки на карте проекция не
          отдаёт — поэтому и строки «слухи» здесь нет. */}
      <section className="world-map-places" aria-labelledby="world-map-places-title">
        <h3 id="world-map-places-title">Известные места</h3>
        {!results.length && <p role="status">Мест не найдено. Измените запрос.</p>}
        <ul>{results.map((location) => {
          const isCurrent = location.id === current?.id
          const isSelected = location.id === selected?.id
          return <li key={location.id}><button type="button" className={`${isCurrent ? 'current' : ''} ${isSelected ? 'selected' : ''} ${location.visited ? 'visited' : ''}`} aria-pressed={isSelected} onClick={() => { setSelectedId(location.id); setPan(null); setQuery('') }}>
            <i className="place-marker" aria-hidden="true" />
            <span><strong>{location.name}</strong><small>{regionName(location.regionId)}</small></span>
            <em>{isCurrent ? 'отряд здесь' : isSelected ? 'выбрано' : location.visited ? 'посещено' : 'известно'}</em>
          </button></li>
        })}</ul>
        <details className="world-lore">
          <summary><ScrollText size={15}/>Летопись мира</summary>
          <p>{state.campaignConcept?.worldHistory ?? state.campaignConcept?.worldSummary ?? 'Летопись будет дополняться по мере развития кампании.'}</p>
        </details>
        <div className="route-legend">
          <strong>Условные обозначения</strong>
          {Object.entries(ROUTE_LABELS).map(([kind, label]) => <span key={kind}><i className={`route-sample ${kind}`}/>{label}</span>)}
        </div>
      </section>
      </aside>
    </div>
  </section>
}
