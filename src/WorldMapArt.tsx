import { memo } from 'react'
import type { WorldMapLocation, WorldMapRegion, WorldMapState } from './types'

export function randomFor(value: string) {
  let state = 2166136261
  for (const char of value) state = Math.imul(state ^ char.charCodeAt(0), 16777619)
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 0x100000000
  }
}

// Миниатюры тушью. Процедурный слой иллюстрирует только открытые регионы,
// без результатов разведки, придуманных дорог и точек интереса.
const washes: Record<WorldMapRegion['biome'], string> = {
  forest: '#5e794d', mountains: '#766a5a', tundra: '#b5c3c0', marsh: '#739583',
  coast: '#54949a', plains: '#c4b260', desert: '#d09542', wastes: '#a16145',
}

function TerrainRegion({ region, name }: { region: WorldMapRegion; name: string }) {
  const { biome, radius, x, y } = region
  const random = randomFor(`${name}:${region.id}:terrain`)
  const ridge = biome === 'mountains' || biome === 'tundra'
  const water = biome === 'coast' || biome === 'marsh'
  const count = biome === 'forest' ? 85 : ridge ? 27 : 45
  const marks = Array.from({ length: count }, () => {
    const angle = random() * Math.PI * 2
    const spread = Math.sqrt(random()) * radius * .9
    return {
      x: Math.cos(angle) * spread,
      y: Math.sin(angle) * spread * (ridge ? .32 : .65) - Math.cos(angle) * spread * .25,
      scale: .58 + random() * .85,
    }
  }).sort((a, b) => a.y - b.y)
  return <g transform={`translate(${x} ${y})`}>
    {marks.map((mark, i) => <ellipse key={i} cx={mark.x} cy={mark.y} rx={radius * .36} ry={radius * .28} fill={washes[biome]} opacity=".058"/>)}
    {marks.map((mark, i) => <use key={i} href={ridge ? '#atlas-peak' : biome === 'forest' ? '#atlas-pine' : water ? '#atlas-wave' : '#atlas-grass'}
      transform={`translate(${mark.x} ${mark.y}) scale(${mark.scale})`}/>)}
  </g>
}

export const WorldPaper = memo(function WorldPaper({ map }: { map: WorldMapState }) {
  return <g aria-hidden="true" strokeLinejoin="round" strokeLinecap="round">
    <defs>
      <radialGradient id="atlas-paper"><stop stopColor="#f4e3b8"/><stop offset="1" stopColor="#d1ad74"/></radialGradient>
      <filter id="atlas-grain"><feTurbulence baseFrequency=".52" numOctaves="3" type="fractalNoise"/><feColorMatrix type="saturate" values="0"/></filter>
      <pattern id="atlas-fibre" patternUnits="userSpaceOnUse" width="160" height="160">
        <rect width="160" height="160" filter="url(#atlas-grain)"/>
      </pattern>
      <g id="atlas-peak" stroke="#62503a">
        <path d="M-25 12-15 4-10-5-7-6 0-19 6-12 9-5 13-2 17 6 24 12" fill="#ead6ad"/>
        <path d="M0-19 0-5-3 1 4-2 8 7 19 10 13-1 8-5 5-12Z" fill="#88765a" stroke="none"/>
        <path d="M-13 5-4-7-7 1-3-3M1-13 7-5M2-8 12 4M6-1 15 8M-10 6-17 10M-22 14l-6 1M-5 9l-3 3" fill="none" strokeWidth=".85"/>
      </g>
      <g id="atlas-pine" stroke="#414733">
        <path d="M0-13-5-4-3-5-8 3-4 2-10 9Q-3 7 0 9T10 9L5 2 8 3 3-4 5-3Z" fill="#819060"/>
        <path d="M0-9 0 13M0 5 5 7M0 1 4 3M0-3 3-1M-4 13h8" fill="none"/>
      </g>
      <path id="atlas-wave" d="M-14 0q4-4 8 0t8 0t8 0m-14 5q4-3 8 0t8 0" fill="none" stroke="#476e73"/>
      <path id="atlas-grass" d="M-8 4h6l-3-5m5 5 1-9m1 9 3-5m0 6h6" fill="none" stroke="#825f39" opacity=".58"/>
    </defs>
    <rect width={map.width} height={map.height} fill="url(#atlas-paper)"/>
    {map.regions.map(region => <TerrainRegion key={region.id} region={region} name={map.name}/>)}
    <rect width={map.width} height={map.height} fill="url(#atlas-fibre)" opacity=".26" style={{ mixBlendMode: 'multiply' }}/>
    <g transform={`translate(${map.width - 64} 64)`} stroke="#634b30" fill="none">
      <circle r="33"/><circle r="30" strokeDasharray="1 3"/><circle r="22"/>
      {[0, 90, 180, 270].map(angle => <g key={angle} transform={`rotate(${angle})`}>
        <path d="M0-38 6-7 20-20 8-2 0 0Z" fill="#654b30"/><path d="M0-38-6-7 0 0Z" fill="#ecdaa6"/>
      </g>)}
      <text y="-41" textAnchor="middle" fill="#634b30" stroke="none">С</text>
    </g>
  </g>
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

export function PlaceSeal({ kind, radius, current }: { kind: WorldMapLocation['kind']; radius: number; current: boolean }) {
  return <g transform={`scale(${radius / 14})`}>
    <circle className="location-ring" r="14"/>
    <circle className="location-rim" r="11.5"/>
    <path d={symbols[kind]} className="location-symbol" fill={kind === 'port' ? 'none' : 'currentColor'}/>
    {current && <g className="party-pin">
      <path d="M0-14V-40" stroke="#3b2411" strokeWidth="3"/>
      <path d="M0-14V-40M0-37C9-42 17-31 31-37L23-28 30-22C17-17 10-29 0-23Z" stroke="#ffdf94" strokeWidth="1.5" fill="#9e221b"/>
      <path d="M10-34 12-31 16-29 12-28 10-25 8-28 5-30 8-31Z" fill="#ffdf94"/>
    </g>}
  </g>
}
