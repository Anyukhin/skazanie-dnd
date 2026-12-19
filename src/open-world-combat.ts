import { visibleGroundItems, type GroundItem } from './ground-items'
import { guardYaw, sightTiles, type SightTile } from './stealth-sight'
import { visibleGuides, type CombatGuides } from './combat-guides'
import { combatAnimationCuesFromBattleLog, combatAnimationCuesFromEvents, type CombatAnimationCue } from './combat-animation'
import type { CombatVisualBatch } from './types'
import type { CombatAudio } from './combat-audio'
import { createContext } from 'react'
import type { ActorModelInput } from './actor-models'
import { summonModelKey } from './astohan-actor-figures'
import { worldCampSite, worldHero, worldHeroModel, worldSurface } from './open-world-party'
import { edgeNeighbor, passableAt, revealedAt, sceneTacticalMap } from './tactical-map-client'
import { actorPresentationSize } from './tactical-ui'
import type { CombatPreview } from './board3d-metric'
import { combatCell, meters, type CombatPoint } from './world-combat-measures'
import type { BattleEvent, Enemy, GameState, Player, TacticalEdge, TacticalMap } from './types'

type Cell = { x: number; y: number }
export type WorldCombatPick = { actorId: string } | { cell: Cell; point?: CombatPoint } | { key: 'Escape' | 'Enter' | ' ' }
export type WorldCombatHud = {
  guides?: CombatGuides
  reachable: Cell[]
  activeId?: string
  selectedId?: string
  selectedCell?: Cell
  selectedPoint?: CombatPoint
  action?: string
  path?: Cell[]
  remainingMeters?: number
  movementMode?: boolean
  pointTarget?: boolean
  casting?: { spellId: string; color?: string }
  preview?: CombatPreview | null
}
export const WorldCombatContext = createContext<{
  map?: TacticalMap | null
  visualBatch?: CombatVisualBatch | null
  combatAudio?: CombatAudio
  animationsEnabled?: boolean
  hud: WorldCombatHud
  onThreatAlt?: (held: boolean) => void
  onPick: (pick: WorldCombatPick) => void
  onInspect?: (actorId: string) => void
  onHover?: (point: CombatPoint | null, actorId?: string) => void
} | null>(null)

export type WorldCombatActor = Cell & {
  id: string
  kind: 'hero' | 'enemy' | 'summon'
  residentId?: string
  actor: ActorModelInput
  alive: boolean
  prone?: boolean
  crouched?: boolean
  sight?: { yaw: number; tiles: SightTile[] }
  altitudeMeters?: number
  point?: CombatPoint
  side: number
  hp?: number
  maxHp?: number
  healthStatus?: Enemy['healthStatus']
}
export type WorldCombatCell = Cell & { reachable: boolean; blocked: boolean }
export type WorldCombat = Omit<WorldCombatHud, 'reachable'> & {
  street?: boolean
  locationId: string
  version: number
  heroId: string
  center: { x: number; z: number; floor?: 1 }
  originCell: Cell
  actors: WorldCombatActor[]
  cells: WorldCombatCell[]
  edges: Pick<TacticalEdge, 'x' | 'y' | 'dir' | 'kind' | 'blocksMove' | 'blocksSight'>[]
  props: (Cell & { kind: string; rotation: number })[]
  droppedItems?: GroundItem[]
  battleLog: BattleEvent[]
  effects?: CombatAnimationCue[]
  animationsEnabled?: boolean
  scouts?: import('./scout-visuals').Scout[]
  impressions?: import('./illusion-visuals').IllusionVisual[]
}

export function worldCampActive(state: GameState) {
  return Boolean(state.mechanics?.combat?.active && (worldSurface(state) || worldCampSite(state)))
}

const point = ({ x, y }: Cell) => ({ x, y })
const key = ({ x, y }: Cell) => `${x},${y}`
const localPoint = ({ x, z }: CombatPoint) => ({ x, z })
const matchesCell = (cell: Cell, position: CombatPoint) =>
  Math.round(position.x / meters(5)) === cell.x && Math.round(position.z / meters(5)) === cell.y

export type CombatOrigin = Pick<WorldCombat, 'center' | 'originCell'>

// Для обычной встречи начало отсчёта у всей партии общее, независимо от того,
// кто сейчас ходит и каким героем управляет зритель.
export function worldCombatOrigin(state: GameState, party: Player[]): CombatOrigin | null {
  if (!worldCampActive(state) || state.worldBystander) return null
  const site = worldCampSite(state)
  if (site) {
    const map = sceneTacticalMap(state.scene)
    if (!map) return null
    return { center: localPoint(site), originCell: { x: (map.width - 1) / 2, y: (map.height - 1) / 2 } }
  }
  const saved = state.mechanics?.combat?.world_origin
  if (saved?.version === 1) {
    const center: WorldCombat['center'] = localPoint(saved.center)
    if (saved.center.floor === 1) center.floor = 1
    return { center, originCell: point(saved.originCell) }
  }
  const anchor = party.find(p => state.mechanics?.positions?.[p.id]?.world?.location_id === state.scene.location_id) ?? party[0]
  return anchor ? { center: localPoint(worldHero(state, anchor)), originCell: point(anchor) } : null
}

// В окно прогулки передаются только данные для отрисовки. В частности,
// карточки игроков, варианты команд и результаты бросков остаются у HUD.
export function projectWorldCombat(state: GameState, player: Player, party: Player[], hud: WorldCombatHud,
  origin = worldCombatOrigin(state, party), tacticalMap?: TacticalMap | null, visualBatch?: CombatVisualBatch | null, animationsEnabled?: boolean): WorldCombat | null {
  if (!origin || !worldCampActive(state) || state.worldBystander) return null
  const map = tacticalMap ?? sceneTacticalMap(state.scene)
  if (!map) return null
  const visible = (p: Cell) => revealedAt(map, p.x, p.y)
  const visiblePoint = (p: CombatPoint) => Number.isFinite(p?.x) && Number.isFinite(p?.z) && visible(combatCell(p))
  // При скрытом повороте нельзя соединять оставшиеся концы через туман.
  const visiblePath = (path?: CombatPoint[]) => path?.every(visiblePoint) ? path.map(localPoint) : undefined
  const reachable = new Set(hud.reachable.map(key))
  const cells = state.scene.cells.filter(visible).map(cell => ({
    ...point(cell), reachable: reachable.has(key(cell)),
    blocked: Boolean(cell.movementBlocked || !passableAt(map, cell.x, cell.y)),
  }))
  const threatFloor = hud.guides?.threat && new Set(cells.filter(cell => !cell.blocked).map(key))
  const actors: WorldCombatActor[] = []
  // У дальнего героя может остаться пара координат от прежней сцены.
  // В локальном бою сервер даёт позицию только участникам.
  const local = state.mechanics?.combat?.world_origin?.center.location_id
  const participant = (actor: Cell & { id: string }) =>
    visible(actor) && (!local || !!state.mechanics?.positions?.[actor.id])
  for (const hero of party.filter(participant)) {
    const { id, hp, maxHp } = hero
    actors.push({ ...point(hero), side: actorPresentationSize(map, hero), id, hp, maxHp, alive: hp > 0, kind: 'hero', actor: worldHeroModel(state, hero) })
  }
  for (const enemy of (state.enemies ?? []).filter(visible)) {
    const { id, alive, healthStatus, name, creature_type } = enemy
    actors.push({
      ...point(enemy), side: actorPresentationSize(map, enemy), id, alive, healthStatus, kind: 'enemy',
      ...(enemy.world_resident === true ? { residentId: id } : {}),
      ...(enemy.healthKnown === 'exact' ? { hp: enemy.hp, maxHp: enemy.maxHp } : {}),
      actor: { id, kind: 'enemy', label: name, archetype: creature_type, appearance: state.actor_appearances?.[id] },
    })
  }
  for (const summon of (state.actors ?? []).filter(participant)) {
    const { id, hp, maxHp, alive, name } = summon
    actors.push({
      ...point(summon), side: actorPresentationSize(map, summon), id, hp, maxHp, alive, kind: 'summon',
      actor: { id, kind: 'summon', label: name, modelKey: summonModelKey(summon), appearance: state.actor_appearances?.[id] },
    })
  }
  for (const actor of actors) {
    if (actor.kind === 'hero' && state.mechanics?.conditions?.[actor.id]?.some(c => c.id === 'hidden')) actor.crouched = true
    actor.prone = state.mechanics?.conditions?.[actor.id]?.some(condition => condition.id === 'prone')
    const altitude = (state.mechanics?.positions?.[actor.id] as { altitude_ft?: number } | undefined)?.altitude_ft
    if (altitude && Number.isFinite(altitude)) actor.altitudeMeters = meters(altitude)
    const position = state.mechanics?.positions?.[actor.id]?.combat_point
    if (position && matchesCell(actor, position)) actor.point = localPoint(position)
  }
  const actorIds = new Set(actors.map(actor => actor.id))
  if (actors.some(actor => actor.alive && actor.crouched)) {
    for (const enemy of actors) {
      if (enemy.kind !== 'enemy' || !enemy.alive) continue
      const tiles = sightTiles(map, enemy, state.mechanics?.conditions?.[enemy.id])
      if (tiles.length) enemy.sight = { yaw: guardYaw(map, enemy), tiles }
    }
  }
  const scouts = state.scouts?.filter(o => visible(o) && actorIds.has(o.ownerId))
    .map(({spellId,ownerId,x,y,form,away}) => ({spellId,ownerId,x,y,form,away}))
  const impressions = state.scene.impressions?.filter(item => visible(item.point))
    .map(({id, form, point: cell, combat_point, recognized, label}) => ({
      id, form, point: point(cell), recognized, label,
      combat_point: combat_point && matchesCell(cell, combat_point) ? localPoint(combat_point) : undefined,
    }))
  const effects = publicWorldEffects(visualBatch, state.battleLog ?? [], actorIds, visible)
  const battleLog = (state.battleLog ?? []).slice(-10)
    .filter(event => event.actorId && actorIds.has(event.actorId) && (!event.targetId || actorIds.has(event.targetId)))
    .map(({ id, type, actorId, targetId, attackKind, from, to, path, combatPath, damage, healing, critical, teleport }) => ({
      id, type, actorId, targetId, attackKind, damage, healing, critical, teleport,
      combatPath: visiblePath(combatPath),
      from: from && visible(from) ? point(from) : undefined,
      to: to && visible(to) ? point(to) : undefined, path: path?.filter(visible).map(point),
    }))
  const path = visiblePath(hud.preview?.path)
  return {
    locationId: state.scene.location_id!, version: state.state_version ?? 0, heroId: player.id,
    ...origin, street: !!local,
    guides: visibleGuides(hud.guides, visible, Boolean(hud.preview?.spellId || hud.casting),
      cell => !!threatFloor?.has(key(cell))),
    droppedItems: visibleGroundItems(state.loot_containers?.containers ?? [], state.battleLog ?? [], visualBatch, visible, id => actorIds.has(id)),
    actors, cells, battleLog, effects, animationsEnabled, scouts, impressions,
    edges: Object.values(map.edges).filter(edge => visible(edge) && visible(edgeNeighbor(edge)))
      .map(({ x, y, dir, kind, blocksMove, blocksSight }) => ({ x, y, dir, kind, blocksMove, blocksSight })),
    props: map.props.filter(prop => visible({ x: Math.floor(prop.x), y: Math.floor(prop.y) }) && prop.footprint.every(visible))
      .map(prop => ({ kind: prop.assetId, x: prop.x - 0.5, y: prop.y - 0.5, rotation: prop.rotation })),
    activeId: hud.activeId && actorIds.has(hud.activeId) ? hud.activeId : undefined,
    selectedId: hud.selectedId && actorIds.has(hud.selectedId) ? hud.selectedId : undefined,
    selectedCell: hud.selectedCell && visible(hud.selectedCell) ? point(hud.selectedCell) : undefined,
    selectedPoint: hud.selectedCell && visible(hud.selectedCell) && hud.selectedPoint ? localPoint(hud.selectedPoint) : undefined,
    movementMode: hud.movementMode, pointTarget: hud.pointTarget,
    casting: hud.casting && hud.activeId === player.id && actorIds.has(player.id)
      ? { spellId: hud.casting.spellId, color: hud.casting.color } : undefined,
    preview: hud.preview && visiblePoint(hud.preview.point) && (!hud.preview.spellId || path?.length) ? {
      point: localPoint(hud.preview.point), path: path ?? [],
      ...(path?.length && hud.preview.throwArc ? { throwArc: true } : {}),
      ...(path?.length && hud.preview.spellId ? {
        spellId: hud.preview.spellId, danger: hud.preview.danger,
        note: hud.preview.valid ? undefined : hud.preview.note,
      } : {}),
      shape: hud.preview.shape, directed: hud.preview.directed, widthMeters: hud.preview.widthMeters, color: hud.preview.color,
      valid: hud.preview.valid, radiusMeters: hud.preview.radiusMeters, label: hud.preview.label,
    } : undefined,
    action: hud.action, path: hud.path?.filter(visible).map(point), remainingMeters: hud.remainingMeters,
  }
}

// Выбор устаревает при новом ходе, даже если id врага или координаты совпали.
export function worldCombatPick(input: Record<string, unknown>, combat: WorldCombat): WorldCombatPick | null {
  if (input.locationId !== combat.locationId || input.version !== combat.version) return null
  const { actorId, cell, key } = input
  if (key === 'Escape' || key === 'Enter' || key === ' ') return { key }
  if (typeof actorId === 'string' && combat.actors.some(actor => actor.id === actorId)) return { actorId }
  if (cell && typeof cell === 'object' && 'x' in cell && 'y' in cell) {
    const match = combat.cells.find(p => p.x === cell.x && p.y === cell.y)
    if (match) {
      const world = input.point
      if (world && typeof world === 'object' && 'x' in world && 'z' in world
        && typeof world.x === 'number' && typeof world.z === 'number'
        && matchesCell(match, { x: world.x, z: world.z })) {
        return { cell: point(match), point: { x: world.x, z: world.z } }
      }
      if (world === undefined) return { cell: point(match) }
    }
  }
  return null
}

// В iframe отправляем только готовые реплики. Отклоняем весь такт, если он
// выдаёт скрытого участника, а не превращаем скрытый промах в видимый успех.
export function publicWorldEffects(batch: CombatVisualBatch | null | undefined, log: BattleEvent[],
  actors: Set<string>, visible: (p: Cell) => boolean): CombatAnimationCue[] {
  // Первый удар уже показывает прогулка в координатах мира. Остальные
  // команды того же пакета (например, ответ стражника) остаются в бою.
  const source = batch?.events ?? []
  const field = source.filter(event => event.payload?.world_cast === true || event.payload?.world_weapon === true)
  const commands = new Set(field.flatMap(event => event.command_id ? [event.command_id] : []))
  const ids = new Set<string>()
  const events = combatAnimationCuesFromEvents(source.filter(event => {
    if (!field.includes(event) && !(event.command_id && commands.has(event.command_id))) return true
    if (event.event_id) ids.add(event.event_id)
    return false
  }))
  const journal = combatAnimationCuesFromBattleLog(log.slice(-32).filter(entry => !entry.worldCast && !entry.worldWeapon && !ids.has(entry.id)))
  const seen = new Set<string>()
  const result: CombatAnimationCue[] = []
  for (const cue of [...events, ...journal]) {
    if (seen.has(cue.id)) continue
    seen.add(cue.id)
    if ('actorId' in cue && !actors.has(cue.actorId)) continue
    if ('sourceActorId' in cue && cue.sourceActorId && !actors.has(cue.sourceActorId)) continue
    if ('targetId' in cue && cue.targetId && !actors.has(cue.targetId)) continue
    if ('targetIds' in cue && cue.targetIds?.some(id => !actors.has(id))) continue
    if ('projectileTargetIds' in cue && cue.projectileTargetIds?.some(id => !actors.has(id))) continue
    if ('targetOutcomes' in cue && Object.keys(cue.targetOutcomes ?? {}).some(id => !actors.has(id))) continue
    const coordinates = ['from', 'to', 'origin', 'center', 'position', 'targetGridOrigin', 'gridOrigin'] as const
    if (coordinates.some(key => {
      const cell = (cue as Partial<Record<typeof key, Cell>>)[key]
      return cell && !visible(cell)
    })) continue
    if (cue.kind === 'move' && !cue.path.every(visible)) continue
    if (cue.kind === 'beam' && cue.points && !cue.points.every(visible)) continue
    if (cue.kind === 'burst' && cue.cells?.some(cell => !visible(cell))) continue
    result.push(cue)
  }
  return result
}
