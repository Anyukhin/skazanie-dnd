import { useMemo, useState } from 'react'
import { hudMeasurements, type CombatPoint } from './world-combat-measures'
import { actorFootprintSize } from './tactical-ui'
import { onBoard, SCENE_UNIT_METERS } from './board3d-metric'
import { Maximize2 } from 'lucide-react'
import { TacticalBoard, type BoardCellNode } from './TacticalBoard'
import { decodeTacticalMap, passableAt, tacticalMapFromCells } from './tactical-map-client'
import type { ActorFootprint, GameEvent, MapCell, SerializedTacticalMap } from './types'

export type LabBoardActor = { id: string; name: string; side: 'party' | 'enemy'; hp: number; maxHp: number; healthHidden?: boolean; combat_point?: CombatPoint; x: number; y: number; image?: string; conditions?: string[]; footprint?: ActorFootprint }
export function CombatLabBoard({ map: serialized, cells, actors, activeActorId, onPlace, canPlace, events = [], frameId = '', preview = false, selectedActorId, onSelectActor, animate = true, playFinalLabStep, combatAudio, onAnimationChange }: {
  map?: SerializedTacticalMap; cells: { x: number; y: number; type: string; difficult?: boolean }[]; actors: LabBoardActor[]
  activeActorId?: string | null; canPlace?: (point: CombatPoint) => boolean; onPlace?: (x: number, y: number, point?: CombatPoint) => void; events?: GameEvent[]; frameId?: string; preview?: boolean
  selectedActorId?: string | null; onSelectActor?: (id: string) => void
  combatAudio?: import('./combat-audio').CombatAudio
  playFinalLabStep?: boolean
  animate?: boolean; onAnimationChange?: (playing: boolean) => void
}) {
  const [viewReset, setViewReset] = useState(0)
  const [hover, setHover] = useState<CombatPoint | null>(null)
  const active = actors.find(actor => actor.id === activeActorId)
  const shift = active ? (actorFootprintSize(active) - 1) * SCENE_UNIT_METERS / 2 : 0
  const toAnchor = ({ x, z }: CombatPoint) => ({ x: x - shift, z: z - shift })
  const map = useMemo(() => serialized ? decodeTacticalMap(serialized) : tacticalMapFromCells(cells.map((cell) => ({ ...cell, type: cell.type === 'wall' ? 'wall' : 'floor', revealed: true }) as MapCell)), [serialized, cells])
  const destination = hover && onPlace && active ? toAnchor(hover) : null
  const ground = destination && onBoard(destination)
  const valid = !!map && !!ground && !!destination && passableAt(map, Math.floor(ground.x), Math.floor(ground.y)) && (!canPlace || canPlace(destination))
  const origin = active && {
    x: (active.combat_point?.x ?? active.x * SCENE_UNIT_METERS) + shift,
    z: (active.combat_point?.z ?? active.y * SCENE_UNIT_METERS) + shift,
  }
  const nodes: BoardCellNode[] = cells.flatMap((cell) => {
    const occupants = actors.filter((actor) => actor.x === cell.x && actor.y === cell.y)
    const placeable = map ? passableAt(map, cell.x, cell.y) : !['wall', 'water', 'void'].includes(cell.type)
    if (!onPlace && !occupants.length) return []
    return [{ x: cell.x, y: cell.y, className: 'combat-lab-board-cell', interactive: Boolean(onPlace && placeable || onSelectActor && occupants.length),
      ariaLabel: occupants.length ? occupants.map((actor) => preview || actor.healthHidden ? actor.name : `${actor.name}, ${actor.hp} из ${actor.maxHp} ОЗ`).join('; ') : (placeable ? 'Свободное место' : 'Место недоступно'),
      onActivate: onSelectActor && occupants[0] ? () => onSelectActor(occupants[0].id) : onPlace && placeable ? () => onPlace(cell.x, cell.y) : undefined,
      children: occupants.map((actor) => <span key={actor.id} data-lab-id={actor.id} className={`combat-lab-piece ${actor.side} ${actor.id === activeActorId ? 'selected' : ''} ${actor.id === selectedActorId ? 'inspected' : ''} ${actor.hp <= 0 ? 'fallen' : ''}`} title={preview || actor.healthHidden ? actor.name : `${actor.name}: ${actor.hp}/${actor.maxHp} ОЗ`}>
        {actor.image?.startsWith('/assets/') ? <img src={actor.image} alt="" /> : <b>{actors.indexOf(actor) + 1}</b>}
        {!preview && !actor.healthHidden && <span className="combat-lab-piece-health"><span style={{ width: `${100 * Math.max(0, Math.min(1, actor.hp / Math.max(1, actor.maxHp)))}%` }} /></span>}
      </span>),
    }]
  })
  return <div className="combat-lab-board"><div className="combat-lab-board-controls"><span>Масштаб · Alt + колесо</span><button onClick={() => setViewReset((value) => value + 1)}><Maximize2 size={14} />Вся карта</button></div><div className="combat-lab-board-viewport"><TacticalBoard map={map} columns={map?.width ?? 10} rows={map?.height ?? 5} irregular={false}
    freeCombat={{
      positions: Object.fromEntries(actors.map(actor => [actor.id, actor.combat_point])),
      onActorClick: onSelectActor,
      movingActorId: onPlace ? active?.id : undefined,
      onPointHover: onPlace ? setHover : undefined,
      onPointClick: onPlace ? point => {
        const anchor = toAnchor(point)
        const { x, y } = onBoard(anchor)
        onPlace(Math.floor(x), Math.floor(y), anchor)
      } : undefined,
      preview: hover && origin && destination ? {
        point: hover, path: [origin, hover], valid,
        label: hudMeasurements(true).distance(Math.hypot(hover.x - origin.x, hover.z - origin.z) / .3048),
        note: valid ? active?.name : 'Место недоступно',
      } : null,
    }}
    ariaLabel={onPlace ? 'Расстановка участников на карте' : 'Карта боя'} themeKey="combat-lab" artUrl={null} cells={nodes} overlayCells={[]}
    playFinalLabStep={playFinalLabStep} combatAudio={combatAudio}
    lighting={false} campaignId={preview ? 'combat-lab-setup' : 'combat-lab-playback'} viewResetKey={`${map?.locationId}:${viewReset}`} wheelZoomRequiresAltKey animationsEnabled={!preview && animate} onAnimationChange={onAnimationChange} visualBatch={frameId ? { id: frameId, events, npcTurns: [] } : null}
    focusActorId={selectedActorId ?? activeActorId ?? undefined} onActorActivate={onSelectActor}
    animationActors={actors.map((actor) => ({
      id: actor.id, x: actor.x, y: actor.y, label: actor.name, kind: actor.side === 'party' ? 'hero' : 'enemy', defeated: actor.hp <= 0,
      crouched: actor.side === 'party' && actor.conditions?.includes('hidden') && !actor.conditions.includes('prone'),
      color: actor.side === 'party' ? '#a7c9ac' : '#dc7267', footprint: actor.footprint,
    }))}
  /></div></div>
}
