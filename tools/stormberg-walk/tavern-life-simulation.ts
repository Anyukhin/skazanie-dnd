import type { TavernLayout } from './tavern-room'
import { bearing, distance, tavernPaths, type Point } from './tavern-life-path'
import { exchanges, greeting, guests, type Guest } from './tavern-dialogue'

type Spot = Point & { yaw: number }
type Job =
  | { kind: 'walk'; to: Spot }
  | { kind: 'order'; topic: 'order' | 'mail' }
  | { kind: 'chat'; with: Guest; topic: keyof typeof exchanges }
  | { kind: 'idle' | 'drink' | 'serve' | 'clean' | 'sit' | 'stand'; duration: number; mug?: boolean }
type Encounter = { first: Guest; second: Guest; lines: readonly string[]; elapsed: number }
type Diner = Spot & {
  id: Guest; name: string; seat?: Spot; seated: boolean; mug: boolean
  jobs: Job[]; index: number; elapsed: number; heading: number; speed: number
  route: Point[]; retry: number; stride: number; walk: number; drink: number; serve: number
  saying: string; lookAt?: Point; action: Job['kind'] | 'talk' | 'listen' | 'wait'
}

const spot = (x: number, z: number, yaw = 0): Spot => ({ x, z, yaw })
const walk = (to: Spot): Job => ({ kind: 'walk', to })
const idle = (duration: number): Job => ({ kind: 'idle', duration })
const drink: Job = { kind: 'drink', duration: 2.8 }
const serve = (mug: boolean): Job => ({ kind: 'serve', duration: 1.65, mug })
const chat = (withId: Guest, topic: keyof typeof exchanges): Job => ({ kind: 'chat', with: withId, topic })
const beside = (seat: Spot) => spot(seat.x - Math.cos(seat.yaw) * .32, seat.z - Math.sin(seat.yaw) * .32, seat.yaw)
const sit: Job = { kind: 'sit', duration: .85 }
const stand: Job = { kind: 'stand', duration: .85 }
const ease = (n: number) => Math.min(1, Math.max(0, n))
const angle = (n: number) => Math.atan2(Math.sin(n), Math.cos(n))

function customers(layout: Pick<TavernLayout, 'tables'>) {
  const [north, west, east] = layout.tables.map(table => table.seats)
  const bar = (x: number) => spot(x, 6.35, Math.PI)
  function person(id: Guest, at: Spot, speed: number, jobs: Job[], seat?: Spot, mug = true): Diner {
    return {
      id, name: guests[id].name, ...at, heading: at.yaw, speed, jobs, index: 0, elapsed: 0,
      seat, seated: at === seat, mug, route: [], retry: 0, stride: 0, walk: 0, drink: 0, serve: 0,
      action: 'idle', saying: '',
    }
  }
  const clean: Job = { kind: 'clean', duration: 4.2 }
  const delivery = (to: Spot, guest: Guest) => [
    walk(to), chat(guest, 'service'), serve(false), idle(.95), walk(bar(15.15)), idle(1.7), serve(true),
  ]
  return {
    elsa: person('elsa', spot(14, 4.95), .78, [
      clean, walk(spot(15.15, 4.95)), clean, walk(spot(16, 4.95)), idle(2.5), clean, walk(spot(14, 4.95)),
    ], undefined, false),
    tim: person('tim', spot(12.85, 8.6, -1.99), 1.13, [
      ...delivery(spot(9.54, 10.64, -.97), 'fin'),
      ...delivery(spot(9.54, 7.25, -1.84), 'gerd'),
    ], undefined),
    bor: person('bor', bar(14), .89, [
      { kind: 'order', topic: 'order' }, serve(true), walk(beside(east[0])), sit, idle(1.4), drink,
      chat('lea', 'crew'), idle(5), drink, idle(4.5), chat('lea', 'crew'), idle(2),
      stand, walk(bar(14)), serve(false),
    ], east[0], false),
    lea: person('lea', east[2], .84, [
      idle(.9), drink, idle(12), drink, idle(8), drink, idle(9),
      stand, walk(spot(18.14, 13.35, 1.48)), idle(4.5), walk(beside(east[2])), sit,
    ], east[2]),
    fin: person('fin', west[1], .88, [
      idle(.45), chat('ina', 'sail'), idle(3), drink, idle(6), chat('ina', 'sail'), idle(4), drink, idle(7),
    ], west[1]),
    ina: person('ina', west[0], .79, [idle(8), drink, idle(11), drink, idle(3)], west[0]),
    roy: person('roy', north[3], 1.02, [
      drink, stand, walk(bar(16)), serve(false),
      { kind: 'order', topic: 'mail' }, serve(true), walk(spot(10.43, 4.65, Math.PI)), idle(2), drink,
      idle(4), walk(beside(north[3])), sit, idle(1.1), chat('gerd', 'beacon'), idle(3), drink, idle(4),
    ], north[3]),
    gerd: person('gerd', north[2], .68, [idle(4), drink, idle(7), drink, idle(15)], north[2]),
  }
}

export function simulateTavern(room: Pick<TavernLayout, 'tables' | 'blocked'>, memory: Partial<Record<Guest, number>> = {}) {
  const paths = tavernPaths(room)
  const cast = customers(room)
  const people = Object.values(cast)
  const counts: Partial<Record<keyof typeof exchanges, number>> = {}
  const voices: Encounter[] = []
  let current: Diner | undefined
  let response = '', answered = false, elapsed = 0

  function advance(p: Diner) {
    p.index = (p.index + 1) % p.jobs.length
    p.elapsed = 0
    p.retry = 0
    p.route = []
  }

  function move(p: Diner, to: Spot, dt: number, hero: Point) {
    const others: Point[] = people.filter(other => other !== p)
    others.push(hero)
    if (!p.route.length && p.retry <= 0) {
      const own = p.seat && (distance(to, p.seat) < .64 || distance(p, p.seat) < .64) ? p.seat : undefined
      p.route = paths(p, to, others, own)
      p.retry = .44
    }
    const step = p.route[0]
    p.retry -= dt
    p.action = 'wait'
    if (!step) return
    const length = distance(p, step)
    const stride = Math.min(length, p.speed * dt)
    const t = length > 0 ? stride / length : 1
    const next = { x: p.x + (step.x - p.x) * t, z: p.z + (step.z - p.z) * t }
    if (others.some(other => distance(other, next) < .54 && distance(other, next) < distance(other, p))) {
      p.route = []
      return
    }
    if (length > .001) p.heading = bearing(p, step)
    if (p.seat && distance(to, p.seat) < .64 && distance(next, to) < .38) p.heading = to.yaw
    p.x = next.x
    p.z = next.z
    p.stride += stride
    p.action = 'walk'
    if (t === 1) {
      p.route.shift()
      if (!p.route.length) {
        p.heading = to.yaw
        advance(p)
      }
    }
  }

  function exchange(first: Diner, second: Diner, topic: keyof typeof exchanges) {
    const n = counts[topic] ?? 0
    const variants = exchanges[topic]
    const [a, b] = topic === 'service' ? [second, first] : [first, second]
    voices.push({ first: a.id, second: b.id, lines: variants[n % variants.length], elapsed: 0 })
    counts[topic] = n + 1
    advance(first)
  }

  const busy = (p: Diner) => p === current || voices.some(v => v.first === p.id || v.second === p.id)
  function work(p: Diner, dt: number, hero: Point) {
    const job = p.jobs[p.index]
    p.elapsed += dt
    p.action = job.kind
    if (job.kind === 'walk') return move(p, job.to, dt, hero)
    if (job.kind === 'order') {
      // Кружку можно получить, только когда хозяйка подошла к заказчику.
      if (voices.length < 2 && !busy(cast.elsa) && Math.abs(cast.elsa.x - p.x) < .59) {
        cast.elsa.heading = 0
        exchange(p, cast.elsa, job.topic)
      }
      return
    }
    if (job.kind === 'chat') {
      const peer = cast[job.with]
      if (!busy(peer) && peer.seated && !peer.drink && voices.length < 2 && distance(p, peer) < 2.35) {
        exchange(p, peer, job.topic)
      } else if (p.elapsed > 6) advance(p)
      return
    }
    if ((job.kind === 'sit' || job.kind === 'stand') && p.seat) {
      p.seated = job.kind === 'sit'
      const side = beside(p.seat)
      const t = ease(p.elapsed / job.duration)
      const f = p.seated ? t : 1 - t
      const x = side.x + (p.seat.x - side.x) * f
      const z = side.z + (p.seat.z - side.z) * f
      if (distance({ x, z }, hero) < .47 && distance({ x, z }, hero) < distance(p, hero)) {
        p.elapsed -= dt
        return
      }
      p.x = x
      p.z = z
    }
    const fade = Math.min(p.elapsed, job.duration - p.elapsed)
    if (job.kind === 'drink') p.drink = ease(fade / .85)
    if (job.kind === 'serve' || job.kind === 'clean') {
      p.serve = ease(fade / .6)
      if (job.mug !== undefined && p.elapsed >= job.duration * .5) p.mug = job.mug
    }
    if (p.elapsed >= job.duration) advance(p)
  }

  function tick(dt: number, hero: Point) {
    elapsed += dt
    for (let i = voices.length - 1; i >= 0; i--) {
      const voice = voices[i]
      voice.elapsed += dt
      if (voice.elapsed >= 6.8) voices.splice(i, 1)
    }
    for (const p of people) {
      p.saying = ''
      p.lookAt = undefined
      if (busy(p)) {
        p.drink = Math.max(0, p.drink - dt * 2)
        p.serve = Math.max(0, p.serve - dt * 2)
      } else {
        p.drink = p.serve = 0
        work(p, dt, hero)
      }
    }
    for (const v of voices) {
      const a = cast[v.first], b = cast[v.second]
      const [speaker, listener] = v.elapsed < 3.35 ? [a, b] : [b, a]
      speaker.lookAt = listener
      listener.lookAt = speaker
      speaker.action = 'talk'
      listener.action = 'listen'
      speaker.saying = v.lines[Number(speaker === b)]
    }
    if (current) {
      current.lookAt = hero
      current.action = 'talk'
    }
    for (const p of people) {
      if (p.action === 'idle' && distance(p, hero) < 1.18) p.lookAt = hero
      const target = p.lookAt ? bearing(p, p.lookAt) : p.heading
      // Сидя поворачивает голову и плечи. Руки с кружкой остаются у столешницы.
      if ((p.seated || p.action === 'stand') && p.seat) p.yaw = p.seat.yaw
      else p.yaw += angle(target - p.yaw) * (1 - Math.exp(-dt * 9))
      p.walk = ease(p.walk + dt * (p.action === 'walk' ? 5 : -6))
    }
  }

  function talk(id: Guest) {
    current = cast[id]
    // После беседы не возвращаем кружку рывком к самому рту.
    if (current.action === 'drink' || current.action === 'clean') current.elapsed = 0
    for (let i = voices.length - 1; i >= 0; i--) {
      if (voices[i].first === id || voices[i].second === id) voices.splice(i, 1)
    }
    answered = false
    response = greeting(id, memory)
  }
  function choose(index: number) {
    if (!current || answered || (index !== 0 && index !== 1)) return
    memory[current.id] = index
    response = guests[current.id].choices[index][1]
    answered = true
  }
  function conversation() {
    if (!current) return null
    const { choices, name, role } = guests[current.id]
    return { name, role, text: response, choices: answered ? [] : choices.map(choice => choice[0]) }
  }
  function snapshot() {
    return {
      elapsed, talking: current?.id ?? null,
      people: people.map(({ id, name, x, z, yaw, action, seated, mug, saying }) =>
        ({ id, name, x, z, yaw, action, seated, mug, saying, choice: memory[id] ?? null })),
    }
  }
  return {
    people, tick, talk, choose, conversation, snapshot,
    get elapsed() { return elapsed },
    get current() { return current },
    close() { current = undefined },
  }
}
