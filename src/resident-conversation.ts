import type { BoardAnimationActor, TacticalBoardProps } from './TacticalBoard'
import { isMeetingPathClear, planNpcMeeting, sampleNpcMeeting, type MeetingKind } from './npc-meeting-motion'
import { mistTraceVisible } from './spell-mist'
import { cellIndex, passableAt, revealedAt, SURFACES } from './tactical-map-client'
import type { TacticalMap } from './types'

export type Neighbor = {
  actor: BoardAnimationActor
  x: number
  y: number
  greeting?: boolean
  yaw?: number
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
  return { frame, attention, reset, busy: () => !!current }
}

export type ResidentScene = {
  key: string
  from: string
  to: string
  kind: MeetingKind
  lines: [string, string]
}

type Meeting = {
  scene: ResidentScene
  plan: NonNullable<ReturnType<typeof planNpcMeeting>>
  pair: Pair
  started: number
  sample: ReturnType<typeof sampleNpcMeeting>
}

// Траектория существует только на время показа. Снимки сервера и координаты
// для выбора цели остаются прежними, даже когда фигура отошла от поста.
export function createResidentMeetings() {
  let pending: AbortController | undefined
  let response: ResidentScene | undefined
  let active: Meeting | undefined
  let next = 0
  let skip: string | undefined
  let revision: number | undefined
  let dirty = false
  let checkedMap: TacticalMap | undefined
  let checkedActors: BoardAnimationActor[] | undefined
  const played = new Set<string>()

  function pause(changedScene = false) {
    if (changedScene) {
      played.clear()
      skip = undefined
      next = 0
    }
    checkedActors = undefined
    checkedMap = undefined
    pending?.abort()
    pending = undefined
    response = undefined
    active = undefined
  }

  function begin(props: TacticalBoardProps, now: number, quiet: boolean) {
    const { map, animationActors: actors, askResidentScene: ask } = props
    if (props.conditionVersion !== revision) {
      revision = props.conditionVersion
      // Ходьба меняет версию с каждым шагом. Следующее обращение
      // увидит новый поступок, но общий интервал не сокращается.
      dirty = true
      skip = undefined
    }
    if (!map || !actors || !ask || quiet) {
      pause()
      return
    }
    if (active) {
      if (map !== checkedMap || actors !== checkedActors) {
        checkedMap = map
        checkedActors = actors
        if (!active.pair.every(a => samePost(a, actors.find(b => b.id === a.id))) || !isMeetingPathClear(active.plan, map, actors)) {
          pause()
          return
        }
      }
      active.sample = sampleNpcMeeting(active.plan, now - active.started)
      if (active.sample.done) {
        active = undefined
        next = Math.max(next, now + 5)
      }
    }
  }

  function pose(id: string) {
    if (active?.scene.from === id) return active.sample.first
    if (active?.scene.to === id) return active.sample.second
  }

  function frame(props: TacticalBoardProps, neighbors: Map<string, Neighbor>, now: number, busy: boolean) {
    const { map, askResidentScene: ask } = props
    if (!map || !ask) return
    if (active && !active.pair.every(a => samePost(a, neighbors.get(a.id)?.actor))) pause()
    if (response) {
      const scene = response
      response = undefined
      const first = neighbors.get(scene.from), second = neighbors.get(scene.to)
      if (first && second && ((!active && !busy) || scene.kind !== 'greeting') && !played.has(scene.key)
        && !first.actor.seatId && !second.actor.seatId
        && residentVisible(map, first.actor, second.actor)) {
        const plan = planNpcMeeting({
          map, first: { ...first.actor, yaw: first.yaw }, second: { ...second.actor, yaw: second.yaw },
          actors: props.animationActors ?? [],
          kind: scene.kind, lines: scene.lines,
        })
        if (plan) {
          active = { scene, pair: [first.actor, second.actor], plan, started: now, sample: sampleNpcMeeting(plan, 0) }
          played.add(scene.key)
          if (played.size > 64) played.delete(played.values().next().value!)
        }
      }
      if (!active) skip = scene.from
    }
    if ((!active || dirty) && !pending && now >= next && neighbors.size >= 2) {
      dirty = false
      const ids = [...neighbors.values()].filter(n => !n.actor.seatId && n.actor.id !== skip)
        .map(n => n.actor.id).sort().slice(0, 12)
      skip = undefined
      next = now + 5
      if (ids.length >= 2) {
        const controller = new AbortController()
        pending = controller
        void ask(ids, controller.signal).then(result => {
          if (pending === controller && result && ids.includes(result.from) && ids.includes(result.to) && result.from !== result.to) response = result
        }).catch(() => {}).finally(() => {
          if (pending === controller) pending = undefined
        })
      }
    }
    if (active) {
      const { speaker, phase } = active.sample
      return { phase, kind: active.scene.kind, mover: active.pair[active.plan.mover].id,
        speaker: speaker == null ? undefined : neighbors.get(active.pair[speaker].id),
        text: speaker == null ? undefined : active.scene.lines[speaker] }
    }
    return pending ? { phase: 'waiting', text: undefined, speaker: undefined } : undefined
  }

  return { begin, frame, pose, pause }
}
