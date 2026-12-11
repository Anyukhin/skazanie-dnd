import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Flag, Maximize, Minus, Plus } from 'lucide-react'
import type { WorldMapLocation, WorldMapRoute, WorldMapState } from './types'
import { PlaceSeal, WorldPaper, Miniature } from './WorldMapArt'
import { randomFor, roadPoints } from './world-map-landscape'
import { mapLabels } from './world-map-labels'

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

function routePath(route: WorldMapRoute, byId: Map<string, WorldMapLocation>) {
  const from = byId.get(route.from)
  const to = byId.get(route.to)
  if (!from || !to) return ''
  const random = randomFor(route.id)
  // Декоративный изгиб дороги не меняет точки остановок или длину пути.
  const dx = to.x - from.x
  const dy = to.y - from.y
  const bend = (random() < .5 ? 1 : -1) * (.08 + random() * .1)
  const point = (t: number, offset: number) => `${from.x + dx * t - dy * offset} ${from.y + dy * t + dx * offset}`
  return `M ${from.x} ${from.y} C ${point(.33, bend)} ${point(.67, -bend)} ${to.x} ${to.y}`
}

type Point = { x: number; y: number }

type CanvasProps = {
  map: WorldMapState
  campaign: string
  byId: Map<string, WorldMapLocation>
  routes: WorldMapRoute[]
  routeIds: Set<string>
  current: WorldMapLocation | null
  selected: WorldMapLocation | null
  pan: Point | null
  setPan: (point: Point | null) => void
  onSelect: (id: string) => void
}

export function WorldMapCanvas({ map, campaign, byId, routes, routeIds, current, selected, pan, setPan, onSelect }: CanvasProps) {
  const frame = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(map.width)
  const [zoom, setZoom] = useState(1)
  const [panning, setPanning] = useState(false)
  const drag = useRef<{ pointerId: number; x: number; y: number; viewX: number; viewY: number; inverse: DOMMatrix } | null>(null)
  const suppressClick = useRef(false)
  const [failedImage, setFailedImage] = useState('')
  useLayoutEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      if (entry.contentRect.width > 0) setWidth(entry.contentRect.width)
    })
    observer.observe(frame.current!)
    return () => observer.disconnect()
  }, [])

  // Состояние может быть устаревшим. Разрешаем только версионный WebP
  // из каталога проекта. При ошибке загрузки остаётся рисованная подложка.
  const backgroundImage = safeWorldMapBackgroundUrl(map.backgroundImage)
  const backgroundAlt = backgroundImage ? safeWorldMapBackgroundAlt(map.backgroundAlt) : ''
  const painted = !!backgroundImage && failedImage !== backgroundImage
  const world = useMemo(() => ({
    name: map.name, width: map.width, height: map.height, regions: map.regions, places: [...byId.values()],
    roads: routes.map(route => ({
      kind: route.kind, points: painted ? [] : roadPoints(route, byId.get(route.from)!, byId.get(route.to)!),
    })),
  }), [map, byId, routes, painted])
  const viewWidth = map.width / zoom
  const viewHeight = map.height / zoom
  const focusX = pan?.x ?? selected?.x ?? map.width / 2
  const focusY = pan?.y ?? selected?.y ?? map.height / 2
  const viewX = Math.max(0, Math.min(map.width - viewWidth, focusX - viewWidth / 2))
  const viewY = Math.max(0, Math.min(map.height - viewHeight, focusY - viewHeight / 2))
  const scale = width / viewWidth
  const places = world.places
  // В обзоре на телефоне оставляем названия ближайших остановок. При
  // увеличении подписываем и остальные места, если для них хватает места.
  const priority = width < 500 && zoom === 1 ? new Set(routes
    .filter(item => routeIds.size ? routeIds.has(item.id) : item.from === current?.id || item.to === current?.id)
    .flatMap(item => [item.from, item.to])) : undefined
  const { captions, areas, radius } = mapLabels(
    { x: viewX, y: viewY, width, height: viewHeight * scale, scale }, places, map.regions, current?.id, selected?.id, priority, painted ? undefined : world.roads,
  )
  const reset = () => { setZoom(1); setPan(null) }
  const routePaths = routes.map((item, index) => ({
    ...item, active: routeIds.has(item.id),
    path: painted ? routePath(item, byId) : 'M' + world.roads[index].points.map(p => p.x.toFixed(1) + ' ' + p.y.toFixed(1)).join('L'),
  })).sort((a, b) => Number(a.active) - Number(b.active))

  return <div className={painted ? 'atlas-sheet' : 'atlas-sheet engraved'}>
    <div className="world-map-frame" ref={frame} style={{ aspectRatio: `${map.width} / ${map.height}` }}>
      <svg className={`world-map-canvas${zoom > 1 ? ' pannable' : ''}${panning ? ' panning' : ''}`}
        viewBox={`${viewX} ${viewY} ${viewWidth} ${viewHeight}`} role="group" aria-label={`Глобальная карта кампании ${campaign}`}
        aria-description="Выберите место нажатием, клавишей Enter или пробелом. Увеличенную карту можно перетаскивать."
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
        {painted
          ? <image className="world-map-background" href={backgroundImage} onError={() => setFailedImage(backgroundImage)}
              width={map.width} height={map.height} preserveAspectRatio="xMidYMid slice"
              role={backgroundAlt ? 'img' : undefined} aria-label={backgroundAlt || undefined}/>
          : <WorldPaper world={world}/>}
        <g transform={`translate(${viewX} ${viewY}) scale(${1 / scale})`} aria-hidden="true">
          {[...areas].map(([id, box]) => <text key={id} x={box.x} y={box.y} fontSize={box.size}
            className="world-region-label">{box.text}</text>)}
        </g>
        <g className="world-routes" aria-hidden="true">
          {routePaths.map(item => <g key={item.id} className={item.active ? 'on-path' : undefined}>
            <path className="atlas-road-bed" d={item.path}/>
            <path className={`world-route route-${item.kind}${item.active ? ' selected' : ''}`} d={item.path}/>
          </g>)}
        </g>
        {!painted && places.map(place => place.kind !== 'wilds' && <g key={place.id}
          transform={`translate(${place.x} ${place.y})`} aria-hidden="true" pointerEvents="none">
          <Miniature place={place}/>
        </g>)}
        {!painted && places.map(place => {
          const label = captions.get(place.id)
          if (!label || Math.abs(label.y) <= 40) return null
          return <line key={place.id} x1={place.x} y1={place.y} x2={place.x + label.x / scale}
            y2={place.y + label.y / scale} stroke="#4a311e" vectorEffect="non-scaling-stroke"
            strokeWidth="1.3" pointerEvents="none" aria-hidden="true"/>
        })}
        {places.map(place => {
          const label = captions.get(place.id)
          const here = current?.id === place.id
          const chosen = selected?.id === place.id
          const select = () => onSelect(place.id)
          return <g key={place.id} className={`world-location${chosen ? ' selected' : ''}${here ? ' current' : ''}${place.visited ? ' visited' : ''}`}
            transform={`translate(${place.x} ${place.y}) scale(${1 / scale})`}
            role="button" tabIndex={0} aria-pressed={chosen} aria-current={here ? 'location' : undefined}
            aria-label={`${place.name}${here ? ', здесь находится отряд' : ''}`}
            onClick={select}
            onFocus={event => {
              if (zoom > 1 && event.currentTarget.matches(':focus-visible')) setPan(place)
            }}
            onKeyDown={event => {
              if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); select() }
            }}>
            <title>{place.name}</title>
            {!painted && place.kind !== 'wilds' && <rect fill="transparent" transform={`scale(${scale})`}
              x="-26" y="-33" width="52" height="33"/>}
            <circle className="location-hit" r={radius + 7}/>
            <PlaceSeal kind={place.kind} radius={painted || width < 600 ? radius : 9} current={here} offset={!painted && place.kind !== 'wilds' && width >= 600 ? 31 : 0}/>
            {label && <g transform={`translate(${label.x} ${label.y})`}>
              <rect className="atlas-caption" x={-label.width / 2} y={-label.height / 2} width={label.width} height={label.height} rx="3"/>
              <text className="location-label" fontSize={label.size} textLength={painted ? undefined : label.width - 12} lengthAdjust="spacingAndGlyphs" y=".33em">{label.text}</text>
            </g>}
          </g>
        })}
      </svg>
    </div>

    <div className="world-map-tools" role="group" aria-label="Управление картой">
      <button type="button" aria-label="К отряду" title={current?.name} disabled={!current}
        onClick={() => { if (current) onSelect(current.id) }}><Flag size={17}/>К отряду</button>
      <div className="atlas-zoom">
        <button type="button" aria-label="Отдалить карту" title="Отдалить карту" disabled={zoom <= 1}
          onClick={() => { if (zoom <= 1.5) reset(); else setZoom(zoom - .5) }}><Minus size={18}/></button>
        <output aria-label="Масштаб карты">{Math.round(zoom * 100)}%</output>
        <button type="button" aria-label="Приблизить карту" title="Приблизить карту" disabled={zoom >= 4}
          onClick={() => setZoom(zoom + .5)}><Plus size={18}/></button>
        <button type="button" aria-label="Вся карта" title="Вся карта" disabled={zoom === 1} onClick={reset}><Maximize size={17}/></button>
      </div>
    </div>
    <div className="world-map-legend">
      <span><i className="legend-current"/>Отряд</span><span><i className="legend-visited"/>Посещено</span>
      <span><i className="legend-known"/>Известно</span><span><i className="legend-road"/>Дорога</span>
      <span><i className="legend-route"/>Маршрут</span>
    </div>
  </div>
}
