import { cellAt, passableAt, revealedAt, sightEdgeBlocked } from './tactical-map-client'
import type { TacticalMap } from './types'

type Point = { x: number; y: number }
export type BoardSurvey = {
  observers: readonly (Point & { name: string })[]
  party?: { actorId: string; locationId: string }
}

// Только геометрия открытой части карты. Чувства существа и обнаружение героя
// определяет сервер. Не продолжаем луч через неизвестную клетку.
function openRay(map: TacticalMap, from: Point, to: Point, blockers: Set<number>) {
  if (!revealedAt(map, from.x, from.y)) return false
  const dx = to.x - from.x, dy = to.y - from.y
  const steps = Math.max(Math.abs(dx), Math.abs(dy))
  let previous = from
  for (let i = 1; i <= steps; i++) {
    const x = Math.round(from.x + dx * i / steps)
    const y = Math.round(from.y + dy * i / steps)
    if (!revealedAt(map, x, y) || !passableAt(map, x, y) || blockers.has(y * map.width + x)) return false
    if (previous.x !== x && previous.y !== y && (!revealedAt(map, previous.x, y) || !revealedAt(map, x, previous.y))) return false
    if (sightEdgeBlocked(map, previous, { x, y }) || sightEdgeBlocked(map, { x, y }, previous)) return false
    previous = { x, y }
  }
  return true
}

export function surveyCell(map: TacticalMap, point: Point, survey: BoardSurvey) {
  const cell = cellAt(map, point.x, point.y)
  if (!cell?.revealed) return ''
  const level = map.zones.find(zone => zone.id === cell.zone)?.lightLevel
  const light = level === 'bright' ? 'Яркий свет' : level === 'dim' ? 'Тусклый свет' : level === 'dark' ? 'Темнота' : ''
  const blockers = new Set<number>()
  for (const prop of map.props) {
    if (prop.blocksSight) for (const p of prop.footprint) blockers.add(p.y * map.width + p.x)
  }
  const names = survey.observers.filter(enemy => openRay(map, enemy, point, blockers)).map(enemy => enemy.name)
  const sight = names.length ? 'Прямая линия обзора — ' + names.slice(0, 3).join(', ') + (names.length > 3 ? ' и ещё ' + (names.length - 3) : '') : ''
  return [light, sight].filter(Boolean).join(' · ')
}
