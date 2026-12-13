import type { BoardAnimationActor, TacticalBoardProps } from './TacticalBoard'
import { mistTraceVisible } from './spell-mist'
import { cellIndex, passableAt, revealedAt, SURFACES } from './tactical-map-client'
import type { TacticalMap } from './types'

export type Neighbor = {
  actor: BoardAnimationActor
  x: number
  y: number
  greeting?: boolean
}
type Ask = NonNullable<TacticalBoardProps['askResidentPair']>
type Pair = [BoardAnimationActor, BoardAnimationActor]
type Exchange = { pair: Pair; start: number; lines?: [string, string]; shown?: boolean }

// Как в серверном in_sight: раскрытая клетка может оставаться непрозрачной.
// Индексируем предметы один раз при смене карты, а не для каждого луча.
const obstacles = new WeakMap<TacticalMap, Set<number>>()
function clear(map: TacticalMap, x: number, y: number) {
  if (!revealedAt(map, x, y)) return false
  const index = cellIndex(map, x, y)
  if (!passableAt(map, x, y) && SURFACES[map.layers.surface[index]] !== 'water') return false
  let blocked = obstacles.get(map)
  if (!blocked) {
    blocked = new Set<number>()
    for (const prop of map.props) if (prop.blocksSight) {
      for (const cell of prop.footprint) blocked.add(cellIndex(map, cell.x, cell.y))
    }
    obstacles.set(map, blocked)
  }
  return !blocked.has(index)
}

export function residentVisible(map: TacticalMap, a: BoardAnimationActor, b: BoardAnimationActor) {
  return mistTraceVisible(map, a, b, clear)
}

function together(map: TacticalMap, a: BoardAnimationActor, b: BoardAnimationActor) {
  return Math.hypot(a.x - b.x, a.y - b.y) <= 3 && residentVisible(map, a, b)
}

// У двух игроков с одинаковым обзором выбор не зависит от того, кто ближе
// к столу, в каком порядке загрузились модели и чей сейчас ход.
function choose(map: TacticalMap, neighbors: Map<string, Neighbor>, window: number): Pair | undefined {
  const ids = [...neighbors.keys()].sort()
  const pairs: Pair[] = []
  for (let i = 0; i < ids.length; ++i) {
    const a = neighbors.get(ids[i])!.actor
    for (let j = i + 1; j < ids.length; ++j) {
      const b = neighbors.get(ids[j])!.actor
      if (together(map, a, b)) pairs.push([a, b])
    }
  }
  if (!pairs.length) return
  const [a, b] = pairs[window % pairs.length]
  return Math.floor(window / pairs.length) % 2 ? [b, a] : [a, b]
}

function samePost(a: BoardAnimationActor, b?: BoardAnimationActor) {
  return a.x === b?.x && a.y === b.y && a.activity?.kind === b.activity?.kind && a.activity?.text === b.activity?.text
}

export function createResidentConversation() {
  let current: Exchange | undefined
  let next = 0
  let turn = 0
  let elapsed = 0

  function reset(changedScene = false) {
    current = undefined
    if (changedScene) next = 0
  }

  function attention(id: string) {
    if (!current?.lines) return
    const index = current.pair.findIndex(actor => actor.id === id)
    if (index >= 0) return { partner: current.pair[1 - index], speaking: index === turn, elapsed }
  }

  function frame(map: TacticalMap, neighbors: Map<string, Neighbor>, ask: Ask, free: boolean) {
    const now = Date.now()
    if (current && (!current.pair.every(a => samePost(a, neighbors.get(a.id)?.actor))
      || !together(map, ...current.pair))) current = undefined
    if (!current && free && now >= next && neighbors.size >= 2) {
      // Два соседних окна по 45 с делят очередь говорящих и кэш модели.
      const pair = choose(map, neighbors, Math.floor(now / 90_000))
      if (!pair) {
        next = now + 1000
        return
      }
      const exchange: Exchange = { pair, start: Math.ceil((now + 1200) / 3000) * 3000 }
      current = exchange
      next = now + 15_000
      void ask(pair[0].id, pair[1].id).then(lines => {
        if (current !== exchange) return
        if (!lines) { current = undefined; return }
        exchange.lines = lines
        exchange.start = Math.max(exchange.start, Date.now())
        next = Math.max(now + 28_000, (Math.floor(now / 45_000) + 1) * 45_000)
      })
    }
    if (!current) return
    // Пока собеседники поворачиваются или выдерживают паузу, место для
    // строки остаётся занято. Одиночная реплика не вклинится между ними.
    // Загрузка большого уровня может остановить кадры уже после HTTP.
    // Не начинаем показ с середины фразы или сразу со второго участника.
    if (current.lines && !current.shown && now >= current.start) {
      current.shown = true
      current.start = now
    }
    const { lines, start, pair } = current
    turn = 0
    elapsed = Math.max(0, now - start) / 1000
    if (!lines || now < start) return {}
    const duration = (text: string) => Math.min(8000, Math.max(3600, 900 + text.length * 69))
    const first = duration(lines[0])
    if (now >= start + first) {
      if (now < start + first + 650) return {}
      turn = 1
      elapsed = (now - start - first - 650) / 1000
      if (elapsed * 1000 >= duration(lines[1])) {
        current = undefined
        return
      }
    }
    return { speaker: neighbors.get(pair[turn].id), text: lines[turn] }
  }
  return { frame, attention, reset }
}
