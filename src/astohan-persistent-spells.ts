import { actorPresentationCenter, actorPresentationSize } from './tactical-ui'
import { revealedAt } from './tactical-map-client'
import type { BoardContext2D, BoardScene } from './board-render'
import type { BoardPoint } from './combat-animation'
import type { PersistentSpellEffect, SpellEffectActor } from './spell-effects'
import type { TacticalMap } from './types'

type MarkSpellId = 'bless' | 'hex' | 'hunter-s-mark'

export type PersistentSpellMark = {
  kind: 'mark'
  id: string
  actorId: string
  spellId: MarkSpellId
}

export type ProjectedSpellConditions = Record<string, readonly ({
  id: string
  spell_id?: string | null
  effect_id?: string | null
  source_actor?: string | null
} | string)[] | undefined>

type Focus = Extract<PersistentSpellEffect, { kind: 'concentration' }>
type MarkLine = readonly [x: number, y: number][]

const MARKS: Record<MarkSpellId, { offset: number; color: string; lines: readonly MarkLine[] }> = {
  bless: {
    offset: -.27,
    color: '#ffe2a0',
    lines: [[[0, -1], [.35, -.34], [1, 0], [.35, .34], [0, 1], [-.35, .34], [-1, 0], [-.35, -.34], [0, -1]]],
  },
  hex: {
    offset: 0,
    color: '#e1b4fb',
    lines: [[[.56, -.94], [-.38, -.73], [-.89, -.18], [-.78, .48], [-.16, .91], [.62, .7], [.06, .35], [-.16, -.11], [.03, -.55], [.56, -.94]]],
  },
  'hunter-s-mark': {
    offset: .27,
    color: '#a5e8af',
    lines: [
      [[-.9, -.33], [-.9, -.85], [-.39, -.85]], [[.9, -.33], [.9, -.85], [.39, -.85]],
      [[-.9, .33], [-.9, .85], [-.39, .85]], [[.9, .33], [.9, .85], [.39, .85]],
      [[-.25, 0], [0, -.24], [.25, 0], [0, .24], [-.25, 0]],
    ],
  },
}

const MARK_CONDITIONS: Readonly<Record<string, MarkSpellId>> = {
  bless: 'bless',
  'bless-d4': 'bless',
  hexed: 'hex',
  'hunters-mark': 'hunter-s-mark',
}

export function persistentSpellEffectsWithConditions(
  effects: readonly PersistentSpellEffect[],
  conditions: ProjectedSpellConditions = {},
): PersistentSpellEffect[] {
  const targets = new Map<string, { actorId: string; sourceId?: string | null }[]>()
  const marks = new Map<string, PersistentSpellMark>()
  for (const [actorId, entries] of Object.entries(conditions)) {
    if (!actorId || !Array.isArray(entries)) continue
    for (const condition of entries) {
      const data = typeof condition === 'string' ? { id: condition } : condition
      if (!data || typeof data.id !== 'string') continue
      const id = data.id.split(':', 1)[0]
      const spellId = data.spell_id && Object.hasOwn(MARKS, data.spell_id)
        ? data.spell_id as MarkSpellId
        : id && Object.hasOwn(MARK_CONDITIONS, id) ? MARK_CONDITIONS[id] : undefined
      if (spellId) {
        const markId = `persistent:mark:${actorId}:${spellId}`
        marks.set(markId, { kind: 'mark', id: markId, actorId, spellId })
      }
      if (!data.effect_id) continue
      let affected = targets.get(data.effect_id)
      if (!affected) {
        affected = []
        targets.set(data.effect_id, affected)
      }
      affected.push({ actorId, sourceId: data.source_actor })
    }
  }
  return [
    ...effects.map((effect) => {
      if (effect.kind !== 'concentration' || !effect.effectId) return effect
      const affected = targets.get(effect.effectId)
      if (!affected) return effect
      const targetIds = new Set(effect.targetIds)
      for (const { actorId: targetId, sourceId } of affected) {
        if (targetId !== effect.actorId && (!sourceId || sourceId === effect.actorId)) targetIds.add(targetId)
      }
      return targetIds.size ? { ...effect, targetIds: [...targetIds] } : effect
    }),
    ...marks.values(),
  ]
}

function gridCellVisible(map: TacticalMap, point: BoardPoint) {
  return revealedAt(map, Math.floor(point.x), Math.floor(point.y))
}

export function persistentSpellVisibleCells(map: TacticalMap, cells: readonly BoardPoint[]) {
  return cells.filter(({ x, y }) => revealedAt(map, x, y))
}

function visibleActor(map: TacticalMap, actors: readonly SpellEffectActor[], id: string) {
  const actor = actors.find((entry) => entry.id === id)
  return actor && gridCellVisible(map, actor.displayCenter ?? actor) ? actor : undefined
}

/** Идём по каждой клетке, которую действительно пересекает отрезок. Редкие
 * пробы вдоль диагонали могут пропустить узкую область тумана. */
function visibleRoute(map: TacticalMap, from: BoardPoint, to: BoardPoint) {
  if (!gridCellVisible(map, from) || !gridCellVisible(map, to)) return false
  const dx = to.x - from.x
  const dy = to.y - from.y
  const stepX = Math.sign(dx)
  const stepY = Math.sign(dy)
  let x = Math.floor(from.x)
  let y = Math.floor(from.y)
  let nextX = stepX ? (x + Number(stepX > 0) - from.x) / dx : Infinity
  let nextY = stepY ? (y + Number(stepY > 0) - from.y) / dy : Infinity
  while (Math.min(nextX, nextY) < 1) {
    const crossedX = nextX <= nextY
    const crossedY = nextY <= nextX
    if (crossedX) { x += stepX; nextX += 1 / Math.abs(dx) }
    if (crossedY) { y += stepY; nextY += 1 / Math.abs(dy) }
    if (!revealedAt(map, x, y)) return false
  }
  return true
}

export function persistentConcentrationRoutes(
  effect: Focus,
  actors: readonly SpellEffectActor[],
  map: TacticalMap,
) {
  const source = visibleActor(map, actors, effect.actorId)
  if (!source) return []
  const from = source.displayCenter ?? actorPresentationCenter(map, source)
  const endpoints = (effect.targetIds ?? []).flatMap((id) => {
    const target = visibleActor(map, actors, id)
    return target ? [target.displayCenter ?? actorPresentationCenter(map, target)] : []
  })
  const center = effect.center && revealedAt(map, effect.center.x, effect.center.y) ? effect.center : undefined
  // При скрытом центре связь оканчивается на ближайшей открытой клетке
  // опубликованной зоны. Скрытый центр из формы зоны не восстанавливаем.
  const distance = ({ x, y }: BoardPoint) => (x + .5 - from.x) ** 2 + (y + .5 - from.y) ** 2
  const zone = center ?? persistentSpellVisibleCells(map, effect.cells ?? []).reduce<BoardPoint | undefined>((nearest, cell) =>
    !nearest || distance(cell) < distance(nearest) ? cell : nearest, undefined)
  if (zone) endpoints.push({ x: zone.x + .5, y: zone.y + .5 })
  return endpoints
    .filter((to) => (to.x !== from.x || to.y !== from.y) && visibleRoute(map, from, to))
    .map((to) => ({ from, to }))
}

function persistentConcentrationColor(spellId: string | undefined) {
  const mark = spellId === 'hunters-mark' ? 'hunter-s-mark' : spellId
  return mark && Object.hasOwn(MARKS, mark) ? MARKS[mark as MarkSpellId].color : '#ded1a4'
}

function persistentSpellMarkShape(effect: PersistentSpellMark, actors: readonly SpellEffectActor[], map: TacticalMap) {
  const actor = visibleActor(map, actors, effect.actorId)
  if (!actor) return null
  const mark = MARKS[effect.spellId]
  const side = actorPresentationSize(map, actor)
  const center = actor.displayCenter ?? actorPresentationCenter(map, actor)
  const x = center.x + mark.offset * side
  const y = center.y + .36 * side
  const lines = mark.lines.map((line) => line.map(([dx, dy]) => ({ x: x + dx * .12, y: y + dy * .12 })))
  return { color: mark.color, lines }
}

export function drawPersistentSpellMark(
  context: BoardContext2D,
  scene: BoardScene,
  effect: PersistentSpellMark,
  actors: readonly SpellEffectActor[],
) {
  const mark = persistentSpellMarkShape(effect, actors, scene.map)
  if (!mark) return
  const size = scene.cellSize
  context.save()
  context.beginPath()
  for (const [first, ...line] of mark.lines) {
    context.moveTo(first.x * size, first.y * size)
    for (const point of line) context.lineTo(point.x * size, point.y * size)
  }
  context.strokeStyle = '#191922'
  context.lineWidth = Math.max(2.5, size * .085)
  context.stroke()
  context.strokeStyle = mark.color
  context.lineWidth = Math.max(1.2, size * .041)
  context.stroke()
  context.restore()
}

export function drawPersistentConcentrationLinks(
  context: BoardContext2D,
  scene: BoardScene,
  effect: Focus,
  actors: readonly SpellEffectActor[],
) {
  const routes = persistentConcentrationRoutes(effect, actors, scene.map)
  if (!routes.length) return
  const size = scene.cellSize
  context.save()
  context.beginPath()
  for (const { from, to } of routes) {
    context.moveTo(from.x * size, from.y * size)
    context.lineTo(to.x * size, to.y * size)
  }
  context.strokeStyle = '#191922'
  context.lineWidth = Math.max(2, size * .062)
  context.stroke()
  context.setLineDash([size * .17, size * .1])
  context.strokeStyle = persistentConcentrationColor(effect.spellId)
  context.lineWidth = Math.max(1, size * .034)
  context.stroke()
  context.restore()
}
