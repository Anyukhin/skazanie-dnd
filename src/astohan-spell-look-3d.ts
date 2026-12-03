import * as THREE from 'three'
import { astohanSpellLook, astohanSpellLookFrame, type SpellLook, type SpellLookPoint, type SpellLookStroke } from './astohan-spell-design'
import { beamPoints, lineSegments, visiblePath, visualPoint } from './board3d-spell-effects'
import { combatAnimationUsesReducedMotion, type BoardPoint, type SpellAnimationCue } from './combat-animation'
import { projectileEndpoints, projectileVolley, spellBurstCells, spellEffectPalette, spellIdFromEffect, type SpellEffectDetail, type SpellEffectFamily } from './spell-effects'
import { areaCellsForActor } from './tactical-ui'
import type { AreaGeometry } from './area-geometry'
import { revealedAt } from './tactical-map-client'
import type { ActorFootprint, TacticalMap } from './types'

type Actor = BoardPoint & { id: string; footprint?: ActorFootprint }
type Motion = 'forward' | 'ripple' | 'touch' | 'collapse' | 'trail' | 'rift' | 'veil' | 'descend' | 'bolt'
type Stamp = {
  from: THREE.Vector3
  to?: THREE.Vector3
  pitch: number
  yaw: number
  scale: number
  start: number
  end: number
  cell?: boolean
  flat?: boolean
  inset?: number
  verticalStretch?: number
  motion?: Motion
  linger?: boolean
}
type Staging = { body: Stamp[]; residue: Stamp[] }

const TAU = Math.PI * 2
const UPRIGHT = Math.PI / 2
const clamp = (n: number) => THREE.MathUtils.clamp(n, 0, 1)
const ease = (n: number) => THREE.MathUtils.smoothstep(n, 0, 1)

function revealed(map: TacticalMap, point: BoardPoint | undefined | null): point is BoardPoint {
  return Boolean(point && revealedAt(map, Math.floor(point.x), Math.floor(point.y)))
}

function outcome(cue: SpellAnimationCue, id?: string) {
  return id ? cue.targetOutcomes?.[id] : undefined
}

function reachesTarget(cue: SpellAnimationCue, id?: string) {
  const result = outcome(cue, id)
  return result === 'hit' || result === 'critical'
}

function stamp(from: THREE.Vector3, fields: Partial<Omit<Stamp, 'from'>> = {}): Stamp {
  return { from, pitch: 0, yaw: 0, scale: 1, start: .05, end: .88, ...fields }
}

function residue(from: THREE.Vector3, fields: Partial<Omit<Stamp, 'from'>> = {}): Stamp {
  return stamp(from, { start: .49, end: 1, ...fields })
}

function pathStamp(from: THREE.Vector3, to: THREE.Vector3, fields: Partial<Omit<Stamp, 'from'>> = {}): Stamp {
  const yaw = Math.atan2(to.x - from.x, to.z - from.z)
  return stamp(from, { to, yaw, ...fields })
}

function routeRevealed(map: TacticalMap, from: THREE.Vector3, to: THREE.Vector3) {
  return visiblePath(map, { x: from.x, y: from.z }, { x: to.x, y: to.z })
}

function stageRoute(
  body: Stamp[], traces: Stamp[], cue: SpellAnimationCue, look: SpellLook,
  from: THREE.Vector3, to: THREE.Vector3, id: string | undefined, index: number, minimal: boolean,
) {
  const delayed = Math.min(.18, index * .045)
  const confirmed = reachesTarget(cue, id)
  const differentCell = Math.floor(from.x) !== Math.floor(to.x) || Math.floor(from.z) !== Math.floor(to.z)
  if (!differentCell && !confirmed) return
  const arrival = confirmed ? to : from.clone().lerp(to, .76)
  const bolt = look.delivery === 'bolt'
  const heading = Math.atan2(to.x - from.x, to.z - from.z) - UPRIGHT
  body.push(pathStamp(from, arrival, { start: .11 + delayed, end: .68 + delayed, scale: bolt ? .74 : .52, pitch: bolt ? .26 : .4,
    yaw: heading, motion: bolt ? 'bolt' : 'forward' }))
  if (bolt && !minimal) {
    body.push(pathStamp(from, arrival, { start: .21 + delayed, end: .72 + delayed, scale: .43, pitch: .31, yaw: heading, motion: 'bolt' }))
  }
  if (confirmed) {
    body.push(stamp(to, { start: .53 + delayed, end: .82 + delayed, scale: bolt ? 1.06 : .78, pitch: .74, yaw: heading }))
    traces.push(residue(to, { start: .59 + delayed, scale: bolt ? .98 : .68, pitch: bolt ? UPRIGHT : .5, yaw: heading }))
  } else {
    const tail = from.clone().lerp(to, .36)
    if (Math.floor(tail.x) === Math.floor(to.x) && Math.floor(tail.z) === Math.floor(to.z)) return
    traces.push(residue(tail, { start: .41 + delayed, scale: bolt ? .7 : .5, pitch: .35, yaw: heading, cell: true }))
  }
}

function stageLocal(
  body: Stamp[], traces: Stamp[], cue: SpellAnimationCue, look: SpellLook, map: TacticalMap,
  point: BoardPoint, actor: Actor | undefined, source: BoardPoint | undefined, recipientId: string | undefined, detail: SpellEffectDetail,
) {
  const display = (height: number) => visualPoint(map, point, actor, height)
  const air = display(.99)
  const floor = display(.14)
  const direction = source && (source.x !== point.x || source.y !== point.y)
    ? Math.atan2(point.x - source.x, point.y - source.y)
    : -.58
  const move = look.delivery
  const result = outcome(cue, recipientId)
  if ((result === 'miss' || result === 'blocked') && move !== 'descend') return
  if (cue.spellId === 'hex') {
    body.push(stamp(display(1.08), { pitch: .16, yaw: .42, scale: 1.58, start: .08, end: .9, motion: 'collapse' }))
    body.push(stamp(display(.72), { pitch: 1.08, yaw: -.72, scale: 1.22, start: .18, end: .76, motion: 'collapse' }))
    traces.push(residue(display(.28), { pitch: .12, yaw: .3, scale: 1.56, start: .4, motion: 'collapse' }))
    traces.push(residue(floor, { pitch: 0, yaw: -.52, scale: 1.18, start: .46, motion: 'collapse' }))
    return
  }
  if (cue.spellId === 'hunter-s-mark') {
    body.push(stamp(air, { pitch: .68, yaw: -.3, scale: 1.62, start: .06, end: .9 }))
    body.push(stamp(display(.72), { pitch: 1.12, yaw: .2, scale: 1.02, start: .2, end: .78 }))
    traces.push(residue(display(.25), { pitch: .08, yaw: -.22, scale: 1.48, start: .42 }))
    return
  }
  if (cue.spellId === 'silence') {
    body.push(stamp(air, { pitch: .42, yaw: -.8, scale: 1.72, start: .08, end: .9, motion: 'collapse' }))
    body.push(stamp(display(.68), { pitch: 1.16, yaw: .48, scale: 1.22, start: .18, end: .76, motion: 'collapse' }))
    traces.push(residue(floor, { pitch: .06, yaw: .1, scale: 1.66, start: .42, motion: 'collapse' }))
    traces.push(residue(display(.3), { pitch: .8, yaw: -.65, scale: 1.08, start: .48, motion: 'collapse' }))
    return
  }
  if (move === 'ripple') {
    const origin = source && revealed(map, source) ? visualPoint(map, source, undefined, .96) : null
    if (origin && origin.distanceTo(air) > .1 && routeRevealed(map, origin, air)) {
      for (let index = 0; index < (detail === 'minimal' ? 1 : 3); index += 1) {
        body.push(pathStamp(origin, air, { start: .08 + index * .11, end: .66 + index * .085,
          pitch: UPRIGHT, motion: 'ripple', scale: .54 + index * .11 }))
      }
      traces.push(residue(origin.clone().lerp(air, .54), { pitch: UPRIGHT, yaw: direction, scale: .65 }))
    }
    body.push(stamp(air, { start: .38, end: .9, pitch: UPRIGHT, yaw: direction, motion: 'ripple' }))
    traces.push(residue(air, { start: .5, pitch: UPRIGHT, yaw: direction, scale: .91 }))
    return
  }
  if (move === 'touch') {
    body.push(stamp(display(.8), { pitch: 1.06, yaw: -.46, scale: 1.1, motion: 'touch' }))
    traces.push(residue(display(.82), { start: .44, pitch: UPRIGHT, yaw: -.58, scale: .9 }))
    return
  }
  if (move === 'collapse') {
    body.push(stamp(air, { pitch: 1.38, yaw: -.63, scale: 1.12, motion: 'collapse' }))
    // Второй разрез остаётся заметным после схлопывания первой половины руны.
    body.push(stamp(display(1.08), { pitch: .48, yaw: .78, scale: .94, start: .12, end: .76, motion: 'collapse' }))
    traces.push(residue(display(.52), { pitch: .96, yaw: -.8, scale: 1.24, motion: 'collapse', start: .43 }))
    traces.push(residue(display(.26), { pitch: .2, yaw: .36, scale: 1.08, motion: 'collapse', start: .48 }))
    return
  }
  if (move === 'trail') {
    const lateral = new THREE.Vector3(Math.sin(direction), 0, Math.cos(direction))
    const waves = detail === 'minimal' ? 1 : 3
    for (let index = 0; index < waves; index += 1) {
      const tail = air.clone().addScaledVector(lateral, -.4 - index * .22)
      const head = air.clone().addScaledVector(lateral, .54 + index * .22)
      body.push(pathStamp(tail, head, { start: .08 + index * .12, end: .85 + index * .035,
        pitch: .32 + index * .14, yaw: direction - UPRIGHT, scale: .94 - index * .13, motion: 'trail' }))
    }
    body.push(stamp(air, { pitch: .72, yaw: direction, scale: 1.22, start: .16, end: .9, motion: 'trail' }))
    traces.push(residue(floor, { pitch: 0, yaw: direction - UPRIGHT, scale: 1.42, motion: 'trail', start: .4 }))
    traces.push(residue(floor.clone().addScaledVector(lateral, -.48), { pitch: .08, yaw: direction - UPRIGHT, scale: .92, motion: 'trail', start: .46 }))
    return
  }
  if (move === 'rift') {
    if (cue.spellId === 'banishment' && source) {
      const routeStart = visualPoint(map, source, undefined, .58)
      if (routeRevealed(map, routeStart, air)) {
        body.push(pathStamp(routeStart, air, { pitch: .46, yaw: -.58, scale: .72, start: .32, end: .88, motion: 'rift' }))
        traces.push(pathStamp(routeStart, air, { pitch: .18, yaw: .42, scale: .56, start: .5, end: 1.08, motion: 'rift', linger: true }))
        const dx = air.x - routeStart.x
        const dz = air.z - routeStart.z
        const length = Math.max(.001, Math.hypot(dx, dz))
        const lateral = new THREE.Vector3(-dz / length, 0, dx / length)
        for (const offset of [-.26, .26]) {
          const start = routeStart.clone().addScaledVector(lateral, offset)
          const end = air.clone().addScaledVector(lateral, offset)
          body.push(pathStamp(start, end, { pitch: .24, yaw: -.58, scale: .42, start: .38, end: .9, motion: 'rift' }))
          traces.push(pathStamp(start, end, { pitch: .1, yaw: .42, scale: .36, start: .52, end: 1.06, motion: 'rift', linger: true }))
        }
      }
    }
    body.push(stamp(display(1.34), { pitch: UPRIGHT, yaw: -.62, scale: 1.34, end: .93, motion: 'rift' }))
    body.push(stamp(display(1.12), { pitch: .25, yaw: .54, scale: 1.08, start: .12, end: .82, motion: 'rift' }))
    body.push(stamp(display(.92), { pitch: .76, yaw: -.18, scale: .86, start: .2, end: .74, motion: 'rift' }))
    if (cue.spellId === 'banishment') {
      body.push(stamp(display(1.02), { pitch: .94, yaw: -1.1, scale: 1.52, start: .13, end: .88, motion: 'rift' }))
    }
    traces.push(residue(display(.63), { pitch: 1.36, yaw: -.62, scale: 1.48, motion: 'rift', start: .38, linger: true }))
    traces.push(residue(display(.22), { pitch: .2, yaw: .18, scale: 1.56, motion: 'rift', start: .42, linger: true }))
    if (cue.spellId === 'banishment') traces.push(residue(display(.18), { pitch: .1, yaw: -.8, scale: 1.8, motion: 'rift', start: .44, linger: true }))
    traces.push(residue(floor.clone().add(new THREE.Vector3(.6, 0, 0)), { pitch: .08, yaw: .52, scale: 1.18, motion: 'rift', start: .47 }))
    return
  }
  if (move === 'veil') {
    body.push(stamp(display(1.02), { pitch: .94, yaw: .2, scale: 1.13, motion: 'veil' }))
    if (detail !== 'minimal') body.push(stamp(display(.84), { pitch: .4, yaw: -.92, scale: .83, start: .25, end: .72, motion: 'veil' }))
    traces.push(residue(floor, { pitch: .06, yaw: -.26, scale: 1.07 }))
    return
  }
  if (move === 'descend') {
    const confirmed = reachesTarget(cue, recipientId)
    const upper = display(2.68)
    const lower = display(confirmed ? 1.16 : 1.44)
    body.push(pathStamp(upper, lower, { pitch: UPRIGHT, yaw: -.62, scale: 1.05, start: .08, end: .88, motion: 'descend' }))
    if (detail !== 'minimal') body.push(pathStamp(upper, lower, { pitch: UPRIGHT, yaw: -.62 + Math.PI / 2, scale: .83,
      start: .16, end: .82, motion: 'descend' }))
    traces.push(residue(display(confirmed ? .22 : .86), { pitch: confirmed ? 0 : 1.18, yaw: -.3, scale: confirmed ? 1.09 : .77, start: .48 }))
    return
  }

  body.push(stamp(air, { pitch: .96, yaw: -.52 }))
  traces.push(residue(floor, { pitch: 0, yaw: -.3, scale: .95 }))
}

function stage(cue: SpellAnimationCue, actors: readonly Actor[], map: TacticalMap, detail: SpellEffectDetail, look: SpellLook, family: SpellEffectFamily): Staging {
  const body: Stamp[] = []
  const traces: Stamp[] = []
  const result = { body, residue: traces }
  const limit = detail === 'full' ? 8 : detail === 'reduced' ? 4 : 1
  const publicActors = actors.filter((actor) => revealed(map, actor))
  const actor = (id?: string) => publicActors.find((candidate) => candidate.id === id)
  const caster = actor(cue.actorId)

  if (cue.kind === 'burst') {
    if (!cue.cells?.length && (!revealed(map, cue.origin ?? caster)
      || (cue.center ? !revealed(map, cue.center) : !cue.targetIds.length || cue.targetIds.some((id) => !actor(id))))) return result
    const cells = spellBurstCells(map, cue, actors)
    const focus = revealed(map, cue.center) ? cue.center : cells[Math.floor(cells.length / 2)]
    if (!focus) return result
    const maximum = detail === 'full' ? 512 : detail === 'reduced' ? 256 : 128
    const count = Math.min(cells.length, maximum)
    const wall = cue.spellId === 'wall-of-fire'
    const entangle = cue.spellId === 'entangle'
    const silence = cue.spellId === 'silence'
    const flat = cue.spellId === 'lightning-bolt' || entangle || silence
    const focusRow = Math.floor(focus.y)
    for (let index = 0; index < count; index += 1) {
      const point = cells[Math.floor(index * cells.length / count)]
      const distance = Math.hypot(point.x - focus.x, point.y - focus.y)
      const delay = Math.min(.18, distance * .017)
      const yaw = Math.atan2(point.x - focus.x, point.y - focus.y)
      const pitch = cue.shape === 'line' || cue.shape === 'cylinder' ? .54 : 0
      const cellScale = wall ? 1.54 : flat ? 1.62 : 1.3
      const flatYaw = (entangle && (point.x + point.y) % 2) || (silence && point.y % 2) ? UPRIGHT : 0
      let inset: number | undefined
      if (entangle) inset = .84
      else if (silence && Math.abs(point.y - focusRow) % 3 === 1) inset = .42
      body.push(stamp(visualPoint(map, point, undefined, flat ? .10 : wall ? .62 : .34), {
        cell: true, flat, inset, start: .08 + delay, scale: cellScale,
        pitch: flat ? 0 : pitch, yaw: flat ? flatYaw : yaw,
      }))
      let residueYaw = yaw
      if (wall) residueYaw = .66
      else if (silence) residueYaw = UPRIGHT
      traces.push(residue(visualPoint(map, point, undefined, wall ? .70 : .16), {
        cell: true, flat: silence, start: silence ? .75 : .49 + delay * .5, scale: wall ? 1.38 : flat ? 1.28 : 1.16,
        yaw: residueYaw, pitch: wall ? UPRIGHT : 0, verticalStretch: wall ? 2.1 : undefined,
        linger: wall || silence,
      }))
      // Угли остаются у основания уже после того, как поднялись языки пламени.
      if (wall && count + index < maximum) {
        traces.push(residue(visualPoint(map, point, undefined, .12), {
          cell: true, flat: true, start: .76 + delay * .25, scale: 1.25, linger: true,
        }))
      }
    }
    return result
  }

  if (cue.kind === 'projectile') {
    const { from, fromActor, targets } = projectileEndpoints(cue, publicActors)
    if (!revealed(map, from)) return result
    const start = visualPoint(map, from, fromActor, 1)
    const paths = targets.flatMap(({ to, toActor, targetId }) => {
      if ((targetId && !toActor) || !revealed(map, to) || !visiblePath(map, from, to)) return []
      const end = visualPoint(map, to, toActor, .96)
      return routeRevealed(map, start, end) ? [{ end, targetId }] : []
    })
    if (!paths.length) return result
    const volley = cue.projectileTargetIds?.length ? paths.slice(0, limit)
      : projectileVolley(cue.projectileCount, paths.length, limit).slice(0, limit).map(({ target }) => paths[target])
    volley.forEach(({ end, targetId }, index) => stageRoute(body, traces, cue, look, start, end, targetId, index, detail === 'minimal'))
    return result
  }

  if (cue.kind === 'beam') {
    const points = beamPoints(cue, publicActors).map((entry) => entry.targetId && !entry.actor ? { ...entry, point: undefined } : entry)
    lineSegments(points, map, cue.chain, cue.chain && spellIdFromEffect(cue.spellId) === 'chain-lightning')
      .filter(({ from, to }) => routeRevealed(map, from, to)).slice(0, limit)
      .forEach(({ from, to, targetId }, index) => stageRoute(body, traces, cue, look, from, to, targetId, index, detail === 'minimal'))
    return result
  }

  if (cue.kind === 'aura') {
    const center = cue.center ?? caster
    if (cue.auraType === 'spell' && revealed(map, center)) {
      if (cue.spellId === 'spirit-guardians' && caster) {
        const geometry: AreaGeometry = {
          shape: 'sphere',
          origin: { x: caster.x, y: caster.y },
          originMode: 'point',
          sizeFeet: cue.radiusFeet,
        }
        const cells = areaCellsForActor(geometry, caster, map)
          .filter((cell) => revealed(map, cell))
          .slice(0, detail === 'full' ? 512 : detail === 'reduced' ? 256 : 128)
        for (const cell of cells) {
          body.push(stamp(visualPoint(map, cell, undefined, .13), {
            cell: true, scale: 1.34, pitch: .06, yaw: Math.atan2(cell.x - caster.x, cell.y - caster.y),
          }))
          traces.push(residue(visualPoint(map, cell, undefined, .08), {
            cell: true, start: .44, scale: 1.05, pitch: 0,
            yaw: Math.atan2(cell.x - caster.x, cell.y - caster.y),
          }))
        }
      } else {
        stageLocal(body, traces, cue, look, map, center, cue.center ? undefined : caster, caster, cue.actorId, detail)
      }
    }
    return result
  }

  if (cue.channelType === 'teleport' || family === 'teleport') {
    const carrier = actor(cue.targetId ?? cue.actorId)
    const target = cue.position ?? carrier
    if (!revealed(map, target) || (cue.from && !revealed(map, cue.from))
      || (cue.targetId && cue.targetId !== cue.actorId && !carrier)) return result
    const destination = visualPoint(map, target, cue.position ? undefined : carrier, .92)
    if (cue.from && (cue.from.x !== target.x || cue.from.y !== target.y)) {
      body.push(stamp(visualPoint(map, cue.from, undefined, .92), { pitch: UPRIGHT, yaw: -.53, end: .4, motion: 'rift' }))
      body.push(stamp(destination, { pitch: UPRIGHT, yaw: -.53, start: .54, end: .97, motion: 'veil' }))
    } else body.push(stamp(destination, { pitch: UPRIGHT, yaw: -.53, motion: 'veil' }))
    traces.push(residue(visualPoint(map, target, undefined, .15), { start: cue.from ? .7 : .49 }))
    return result
  }

  const ids = [...new Set(cue.targetIds?.length ? cue.targetIds : [cue.targetId ?? cue.actorId])]
  const primary = cue.targetId ?? ids[0]
  const positionOnly = !cue.targetId && !cue.targetIds?.length
  for (const [index, id] of ids.slice(0, limit).entries()) {
    const target = actor(id)
    const position = (id === primary || index === 0 && !cue.targetId) ? cue.position : undefined
    const point = position ?? target
    if (!revealed(map, point) || (!target && !positionOnly && cue.channelType !== 'summon')) continue
    stageLocal(body, traces, cue, look, map, point, position ? undefined : target, cue.from ?? caster, positionOnly ? undefined : id, detail)
  }
  return result
}

function ink(strokes: readonly SpellLookStroke[], primary: string, accent: string, detail: SpellEffectDetail) {
  const vertices: number[] = []
  const colors: number[] = []
  const main = new THREE.Color(primary)
  const highlight = new THREE.Color(accent)
  const outline = main.clone().multiplyScalar(.24)
  let radius = .01
  let planarExtent = .01
  const vertex = (x: number, y: number, z: number, color: THREE.Color) => {
    vertices.push(x, y, z)
    colors.push(color.r, color.g, color.b)
    radius = Math.max(radius, Math.hypot(x, y, z))
    planarExtent = Math.max(planarExtent, Math.abs(x), Math.abs(z))
  }
  const edge = (ax: number, az: number, bx: number, bz: number, width: number, y: number, color: THREE.Color) => {
    const dx = bx - ax, dz = bz - az
    const length = Math.hypot(dx, dz)
    if (length < .00001) return
    const nx = -dz * width / length, nz = dx * width / length
    const ex = dx * width * .4 / length, ez = dz * width * .4 / length
    vertex(ax - ex + nx, y, az - ez + nz, color)
    vertex(ax - ex - nx, y, az - ez - nz, color)
    vertex(bx + ex + nx, y, bz + ez + nz, color)
    vertex(bx + ex + nx, y, bz + ez + nz, color)
    vertex(ax - ex - nx, y, az - ez - nz, color)
    vertex(bx + ex - nx, y, bz + ez - nz, color)
  }
  for (const stroke of strokes) {
    const color = stroke.accent ? highlight : main
    if (stroke.closed && stroke.fill && stroke.points.length > 2) {
      const face = stroke.points.map(([x, z]) => new THREE.Vector2(x, z))
      const fill = color.clone().lerp(outline, stroke.accent ? .14 : .25)
      for (const triangle of THREE.ShapeUtils.triangulateShape(face, [])) {
        for (const index of triangle) vertex(face[index].x, 0, face[index].y, fill)
      }
    }
    const width = Math.max(detail === 'minimal' ? .106 : .088, stroke.width ?? .075) * .5
    const count = stroke.closed ? stroke.points.length : stroke.points.length - 1
    for (let index = 0; index < count; index += 1) {
      const [ax, az] = stroke.points[index]
      const [bx, bz] = stroke.points[(index + 1) % stroke.points.length]
      if (detail !== 'minimal') edge(ax, az, bx, bz, width * 1.47, .018, outline)
      edge(ax, az, bx, bz, width, .025, color)
    }
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3))
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3))
  return { geometry, radius, planarExtent }
}

function solid(points: readonly SpellLookPoint[], accent = false): SpellLookStroke {
  return { points, closed: true, fill: true, accent }
}

function burstCellStrokes(spellId: string): readonly SpellLookStroke[] | undefined {
  if (spellId === 'thunderwave') {
    return [
      solid([[-.48, -.14], [-.38, -.34], [-.18, -.46], [.18, -.46], [.38, -.34], [.48, -.14],
        [.35, -.02], [.18, .04], [-.18, .04], [-.35, -.02]]),
      { points: [[-.43, -.06], [-.22, .13], [.22, .13], [.43, -.06]], accent: true, width: .16 },
    ]
  }
  if (spellId === 'burning-hands') {
    return [
      solid([[-.08, .46], [-.24, .20], [-.43, -.30], [-.30, -.24], [-.25, -.46], [-.08, -.16],
        [0, -.48], [.08, -.16], [.25, -.46], [.30, -.24], [.43, -.30], [.24, .20], [.08, .46]]),
      solid([[-.37, .18], [-.24, .04], [-.13, .18], [-.23, .32]], true),
      solid([[.37, .18], [.24, .04], [.13, .18], [.23, .32]], true),
    ]
  }
  if (spellId === 'lightning-bolt') {
    return [
      solid([[-.49, -.49], [.19, -.49], [.25, -.23], [.49, .01],
        [.49, .49], [-.19, .49], [-.25, .23], [-.49, -.01]]),
      { points: [[-.39, -.34], [-.10, -.08], [.02, -.23], [.25, .03], [.39, -.08]], accent: true, width: .15 },
    ]
  }
  if (spellId === 'entangle') {
    return [
      solid([[-.49, -.49], [.49, -.49], [.49, -.06], [-.06, -.06], [-.06, .49], [-.49, .49]]),
      { points: [[-.43, -.02], [-.25, .12], [-.04, .05], [.15, .23]], accent: true, width: .14 },
      { points: [[.08, -.43], [.22, -.25], [.14, -.04], [.33, .13]], width: .11 },
    ]
  }
  if (spellId === 'silence') {
    return [
      solid([[-.49, -.09], [-.33, -.41], [.16, -.49], [.47, -.30],
        [.49, .10], [.28, .42], [-.11, .49], [-.41, .29]]),
      { points: [[-.39, -.34], [.39, .34]], accent: true, width: .13 },
    ]
  }
  if (spellId === 'wall-of-fire') {
    return [
      solid([[-.46, -.42], [-.33, -.35], [-.24, -.05], [-.11, -.34], [0, -.46], [.12, -.13],
        [.25, -.38], [.46, -.3], [.34, .04], [.45, .42], [.18, .35], [0, .48], [-.18, .35], [-.45, .44], [-.33, .08]]),
      { points: [[-.42, .23], [-.18, .08], [0, .3], [.18, .08], [.42, .24]], accent: true, width: .16 },
    ]
  }
  return undefined
}

function shapedResidue(id: string, original: readonly SpellLookStroke[]): readonly SpellLookStroke[] {
  if (id === 'wall-of-fire') {
    return [
      solid([[-.49, .43], [-.49, -.42], [-.36, -.49], [-.17, -.42], [.04, -.49],
        [.28, -.43], [.49, -.49], [.49, .43], [.15, .48], [-.20, .44]], true),
      { points: [[-.40, .21], [-.15, .03], [.10, .13], [.32, -.15]], width: .14 },
    ]
  }
  if (id === 'silence') {
    return [
      solid([[-.49, -.41], [.49, -.41], [.49, -.07], [-.49, -.13]]),
      solid([[-.49, .10], [.49, .18], [.49, .42], [-.49, .42]]),
      { points: [[-.42, -.24], [.42, -.20]], accent: true, width: .09 },
    ]
  }
  if (id === 'banishment') {
    return [
      solid([[-.72, -.65], [-.12, -.72], [.70, -.42], [.55, .43], [.18, .69],
        [-.61, .52], [-.75, .10]]),
      ...original,
    ]
  }
  return original
}

function fogScale(map: TacticalMap, point: THREE.Vector3, radius: number, withinCell?: boolean) {
  const x = Math.floor(point.x), z = Math.floor(point.z)
  if (!revealedAt(map, x, z)) return 0
  const edge = Math.min(point.x - x, x + 1 - point.x, point.z - z, z + 1 - point.z)
  const local = Math.min(1, Math.max(0, edge - .015) / radius)
  if (withinCell) return local
  let fit = 1
  for (let row = Math.floor(point.z - radius); row <= Math.floor(point.z + radius); row += 1) {
    for (let col = Math.floor(point.x - radius); col <= Math.floor(point.x + radius); col += 1) {
      if (revealedAt(map, col, row)) continue
      const dx = Math.max(0, col - point.x, point.x - col - 1)
      const dz = Math.max(0, row - point.z, point.z - row - 1)
      fit = Math.min(fit, Math.max(0, Math.hypot(dx, dz) - .015) / radius)
    }
  }
  return fit
}

export function usesPrimaryAstohanSpellLook3D(cue: SpellAnimationCue, family: SpellEffectFamily) {
  return Boolean(astohanSpellLook(spellIdFromEffect(cue.spellId), family, cue.kind === 'channel' ? cue.channelType : undefined).delivery)
}

/** Рисунок, траектория и след из подтверждённого события. */
export function createAstohanSpellLook3D(cue: SpellAnimationCue, actors: readonly Actor[], map: TacticalMap, detail: SpellEffectDetail, family: SpellEffectFamily) {
  const id = spellIdFromEffect(cue.spellId)
  const look = astohanSpellLook(id, family, cue.kind === 'channel' ? cue.channelType : undefined)
  if (id === 'fireball' || look.native) return null
  const stages = stage(cue, actors, map, detail, look, family)
  if (!stages.body.length && !stages.residue.length) return null
  const palette = spellEffectPalette(cue.spellId, { school: cue.school, visualFamily: family })
  const primary = look.primary ?? palette.primary
  const accent = look.accent ?? palette.secondary
  const group = new THREE.Group()
  if (id === 'silence' && cue.kind === 'burst') group.userData.ownsAreaSurface = true
  group.visible = false
  const pose = new THREE.Object3D()
  const still = combatAnimationUsesReducedMotion(cue)
  let painted = false
  const span = look.span ?? 1.56
  const batch = (strokes: readonly SpellLookStroke[], stamps: Stamp[], isResidue: boolean) => {
    if (!stamps.length || !strokes.length) return null
    const bodyColor = id === 'lightning-bolt' && !isResidue ? '#39425e' : primary
    const front = isResidue && id === 'wall-of-fire' ? '#fff0bf' : accent
    const { geometry, radius, planarExtent } = ink(strokes, id === 'silence' ? '#353c50' : bodyColor, front, detail)
    const material = new THREE.MeshBasicMaterial({
      vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true, toneMapped: false,
    })
    const mesh = new THREE.InstancedMesh(geometry, material, stamps.length)
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
    mesh.frustumCulled = false
    mesh.count = 0
    mesh.visible = false
    mesh.renderOrder = isResidue ? 2 : 3
    group.add(mesh)
    return { geometry, radius, planarExtent, material, mesh, stamps, isResidue }
  }
  const burstStrokes = cue.kind === 'burst' ? burstCellStrokes(id) : undefined
  const riftStrokes = id === 'banishment' ? [
    solid([[-.71, -.77], [.56, -.72], [.88, -.33], [.72, .47], [.24, .79], [-.59, .76], [-.88, .29], [-.82, -.40]]),
    ...look.strokes,
  ] : look.strokes
  const layers = [
    batch(burstStrokes ?? riftStrokes, stages.body, false),
    batch(shapedResidue(id, look.residue), stages.residue, true),
  ]
  return {
    group,
    update(progressValue: number) {
      if (still && painted) return
      painted = true
      const progress = still ? .66 : clamp(progressValue)
      const frame = astohanSpellLookFrame(look, progress, detail, still)
      let visible = false
      for (const layer of layers) {
        if (!layer) continue
        const { mesh, material, radius, planarExtent, isResidue } = layer
        let count = 0
        const baseOpacity = isResidue
          ? .94 * ease((progress - .44) / .14) * (1 - ease((progress - .85) / .15))
          : Math.max(frame.opacity, .77 * ease(progress / .16) * (1 - ease((progress - .7) / .25)))
        const lingerOpacity = (id === 'wall-of-fire' ? 1 : .78) * (1 - ease((progress - .98) / .02))
        for (const value of layer.stamps) {
          const opacity = isResidue && value.linger ? lingerOpacity : baseOpacity
          if (progress <= value.start || progress >= value.end || opacity < .015) continue
          const t = clamp((progress - value.start) / (value.end - value.start))
          const phase = still ? .7 : t
          const motion = value.motion
          const glide = motion === 'trail' || motion === 'ripple' ? phase : ease(phase)
          pose.position.copy(value.from)
          if (value.to) pose.position.lerp(value.to, glide)
          let sx = 1, sy = 1, sz = 1
          let pitch = value.pitch, yaw = value.yaw
          if (!still) {
            if (motion === 'forward' || motion === 'bolt') pose.position.y += Math.sin(Math.PI * phase) * .39
            if (motion === 'bolt') { sx = 1.55; sz = .67 }
            if (motion === 'ripple') { sx = .66 + phase * .58; sz = sx }
            if (motion === 'touch') { sx = 1.2 - phase * .35; sz = .73 + phase * .42 }
            if (motion === 'collapse') { sx = 1.14 - ease(phase) * .44; yaw -= phase * .64 }
            if (motion === 'trail') {
              sx = 1.36
              sz = .81
              pitch -= Math.sin(Math.PI * phase) * .22
            }
            if (motion === 'rift') { sx = 1.05 - ease(phase) * .34; sz = 1.46 }
            if (motion === 'veil') { pitch += phase * -.46; yaw += phase * .55; pose.position.y += phase * .6 }
            if (motion === 'descend') { sx = .74 + phase * .16; sz = 1.5 - phase * .3 }
          } else if (motion === 'rift' || motion === 'descend') sz = 1.32
          sz *= value.verticalStretch ?? 1
          const intro = still ? 1 : Math.min(1, .35 + ease(t / .22) * .65)
          const size = (span * .5 / radius) * value.scale * intro * (isResidue ? 1 : Math.max(.74, frame.scale))
          if (!isResidue && !value.cell && !motion) pose.position.y += frame.rise * .54
          if (!isResidue && !motion && !value.flat) yaw += frame.rotation * .53
          // У стоячей плоскости большая часть длины уходит вверх, а не за край клетки.
          const extent = value.flat ? size * planarExtent
            : size * radius * Math.max(sx, Math.hypot(Math.cos(pitch) * sz, Math.sin(pitch) * sy))
          const fit = fogScale(map, pose.position, extent, value.cell) * (value.inset ?? 1)
          if (fit < .035) continue
          pose.rotation.set(pitch, yaw % TAU, 0, 'YXZ')
          pose.scale.set(size * sx * fit, size * sy * fit, size * sz * fit)
          pose.updateMatrix()
          mesh.setMatrixAt(count++, pose.matrix)
        }
        material.opacity = isResidue && layer.stamps.some((stamp) => stamp.linger)
          ? Math.max(baseOpacity, lingerOpacity) : baseOpacity
        mesh.count = count
        mesh.visible = count > 0
        if (count) mesh.instanceMatrix.needsUpdate = true
        visible ||= count > 0
      }
      group.visible = visible
    },
    dispose() {
      group.removeFromParent()
      for (const layer of layers) {
        layer?.mesh.dispose()
        layer?.geometry.dispose()
        layer?.material.dispose()
      }
    },
  }
}
