import { memo, useLayoutEffect, useRef } from 'react'
import type { WorldMapLocation, WorldMapRegion } from './types'
import { hasTown, landmark, paintTown, paintWorld, settlement } from './world-map-ink'
import type { Landscape } from './world-map-landscape'

// В подложку попадает уже отфильтрованная сеть. Фон рисуется один раз
// в координатах мира, поверх него остаются интерактивные элементы SVG.
export const WorldPaper = memo(function WorldPaper({ world }: { world: Landscape }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const drawn = useRef('')
  useLayoutEffect(() => {
    const brush = canvas.current?.getContext('2d')
    if (!brush) return
    // Новая проекция после реплики в чате часто содержит ту же географию.
    const { name, width, height, regions, places, roads } = world
    const drawing = JSON.stringify([name, width, height, regions, places.map(p => [p.x, p.y, p.name, p.kind]), roads])
    if (drawing === drawn.current) return
    brush.setTransform(2, 0, 0, 2, 0, 0)
    paintWorld(brush, world)
    drawn.current = drawing
  }, [world])
  return <g aria-hidden="true" pointerEvents="none" strokeLinejoin="round" strokeLinecap="round">
    <foreignObject width={world.width} height={world.height}>
      <canvas ref={canvas} width={world.width * 2} height={world.height * 2}
        style={{ display: 'block', width: '100%', height: '100%' }} />
    </foreignObject>
    <g transform={`translate(${world.width - 64} 64)`} stroke="#634b30" fill="none">
      <circle r="33" fill="#eed8a0" fillOpacity=".87"/><circle r="30" strokeDasharray="1 3"/><circle r="22"/>
      {[0, 90, 180, 270].map(angle => <g key={angle} transform={`rotate(${angle})`}>
        <path d="M0-38 6-7 20-20 8-2 0 0Z" fill="#654b30"/><path d="M0-38-6-7 0 0Z" fill="#ecdaa6"/>
      </g>)}
      <text y="-41" textAnchor="middle" fill="#634b30" stroke="#f8e8bc" strokeWidth="3" paintOrder="stroke">С</text>
    </g>
  </g>
})

// Ставим рисунок над дорогами, чтобы тракт заканчивался у городских ворот.
export const Miniature = memo(function Miniature({ place }: { place: WorldMapLocation }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  useLayoutEffect(() => {
    const brush = canvas.current?.getContext('2d')
    if (!brush) return
    brush.setTransform(3, 0, 0, 3, 144, 210)
    brush.clearRect(-48, -70, 96, 78)
    if (hasTown(place)) settlement(brush, place)
    else landmark(brush, place)
  }, [place])
  return <foreignObject x="-48" y="-75" width="96" height="78" pointerEvents="none" aria-hidden="true">
    <canvas ref={canvas} width="288" height="234" style={{ display: 'block', width: '100%', height: '100%' }}/>
  </foreignObject>
})

// Силуэты на печатях остаются различимы поверх авторской живописи.
const symbols: Record<WorldMapLocation['kind'], string> = {
  capital: 'M-8-5-4-1 0-7 4-1 8-5 6 4H-6ZM-6 6H6',
  city: 'M-7 6V-1H-3V-5L0-8 3-5V-1H7V6H2V2H-2V6Z',
  fortress: 'M-7 6V-6H-4V-3H-2V-6H2V-3H4V-6H7V6H2V2H-2V6Z',
  town: 'M-8 0 0-7 8 0H6V6H1V1H-2V6H-6V0Z',
  village: 'M-8 0 0-7 8 0H6V6H1V1H-2V6H-6V0Z',
  wilds: 'M0-8-5-1H-3L-7 5H-1V8H1V5H7L3-1H5Z',
  port: 'M0-4V7M-5-2H5M-7 2Q-4 7 0 7Q5 7 7 2M0-4A2 2 0 1 1 .01-4',
  ruin: 'M-7 6V-7L-3-5V-2H0V-4H3V0H6V6H2V2H-2V6Z',
  dungeon: 'M-8 6-6-2 0-7 6-3 8 6H4L3 0 0-2-3 0-4 6Z',
  landmark: 'M0-8 2-2 7 0 2 2 0 8-2 2-7 0-2-2Z',
}

export function PlaceSeal({ kind, radius, current, offset = 0 }: { kind: WorldMapLocation['kind']; radius: number; current: boolean; offset?: number }) {
  return <g transform={`scale(${radius / 14})`}>
    <circle className="location-ring" r="14"/>
    <circle className="location-rim" r="11.5"/>
    <path d={symbols[kind]} className="location-symbol" fill={kind === 'port' ? 'none' : 'currentColor'}/>
    {current && <g className="party-pin" transform={offset ? `translate(${offset} -2) scale(1.45)` : undefined}>
      <path d="M0-14V-40" stroke="#3b2411" strokeWidth="3"/>
      <path d="M0-14V-40M0-37C9-42 17-31 31-37L23-28 30-22C17-17 10-29 0-23Z" stroke="#ffdf94" strokeWidth="1.5" fill="#9e221b"/>
      <path d="M10-34 12-31 16-29 12-28 10-25 8-28 5-30 8-31Z" fill="#ffdf94"/>
    </g>}
  </g>
}

export const TownView = memo(function TownView({ place, biome }: { place: WorldMapLocation; biome?: WorldMapRegion['biome'] }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  useLayoutEffect(() => {
    const brush = canvas.current?.getContext('2d')
    if (!brush) return
    brush.setTransform(2, 0, 0, 2, 0, 0)
    paintTown(brush, place, biome ?? 'plains')
  }, [place, biome])
  if (!hasTown(place)) return null
  return <canvas className="town-view" ref={canvas} width="720" height="380" role="img"
    aria-label={`Панорама «${place.name}». Условный рисунок поселения`}/>
})
