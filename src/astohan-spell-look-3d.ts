import * as THREE from 'three'
import { astohanSpellLook, astohanSpellLookFrame } from './astohan-spell-design'
import { beamPoints, lineSegments, visiblePath, visualPoint } from './board3d-spell-effects'
import { combatAnimationUsesReducedMotion, type BoardPoint, type SpellAnimationCue } from './combat-animation'
import { projectileEndpoints, projectileVolley, spellBurstCells, spellEffectPalette, spellIdFromEffect, type SpellEffectDetail, type SpellEffectFamily } from './spell-effects'
import { revealedAt } from './tactical-map-client'
import type { ActorFootprint, TacticalMap } from './types'

type Actor = BoardPoint & { id: string; footprint?: ActorFootprint }
type Look = ReturnType<typeof astohanSpellLook>
type Anchor = {
  position: THREE.Vector3
  residue?: THREE.Vector3
  size: number
  pitch: number
  yaw: number
  delay: number
  end?: number
  cell?: boolean
  flight?: { to: THREE.Vector3; arc: number; confirmed: boolean }
}

const clamp01 = (value: number) => THREE.MathUtils.clamp(value, 0, 1)

function revealed(map: TacticalMap, point: BoardPoint | undefined | null): point is BoardPoint {
  return Boolean(point && revealedAt(map, Math.floor(point.x), Math.floor(point.y)))
}

function localAnchor(map: TacticalMap, point: BoardPoint, actor?: Actor, options: Partial<Anchor> = {}): Anchor {
  return {
    position: visualPoint(map, point, actor, .99),
    residue: visualPoint(map, point, actor, .09),
    size: .53, pitch: 1.05, yaw: 0, delay: .08,
    ...options,
  }
}

function routeAnchor(
  cue: SpellAnimationCue,
  from: THREE.Vector3,
  to: THREE.Vector3,
  targetId: string | undefined,
  delay: number,
  arc: number,
): Anchor {
  const outcome = targetId ? cue.targetOutcomes?.[targetId] : undefined
  const confirmed = outcome === 'hit' || outcome === 'critical'
  const tail = from.clone().lerp(to, .4)
  const targetCell = Math.floor(tail.x) === Math.floor(to.x) && Math.floor(tail.z) === Math.floor(to.z)
  return {
    position: from,
    // След в воздухе отмечает траекторию. Знак на цели появляется только по исходу события.
    residue: confirmed ? to : targetCell ? undefined : tail,
    size: .34, pitch: .83, yaw: Math.atan2(from.z - to.z, to.x - from.x), delay,
    flight: { to, arc, confirmed },
  }
}

function effectAnchors(cue: SpellAnimationCue, actors: readonly Actor[], map: TacticalMap, detail: SpellEffectDetail, family: SpellEffectFamily): Anchor[] {
  const maximum = detail === 'full' ? 8 : detail === 'reduced' ? 4 : 1
  const publicActors = actors.filter((actor) => revealed(map, actor))
  const publicActor = (id: string | undefined) => publicActors.find((actor) => actor.id === id)
  if (cue.kind === 'projectile') {
    const { from, fromActor, targets } = projectileEndpoints(cue, publicActors)
    if (!revealed(map, from)) return []
    const entries = targets.filter(({ to, toActor, targetId }) => (!targetId || toActor)
      && revealed(map, to) && visiblePath(map, from, to))
    if (!entries.length) return []
    const start = visualPoint(map, from, fromActor, .97)
    const volley = cue.projectileTargetIds?.length ? entries.slice(0, maximum)
      : projectileVolley(cue.projectileCount, entries.length, maximum).slice(0, maximum).map(({ target }) => entries[target])
    return volley.map(({ to, toActor, targetId }, index) => routeAnchor(
      cue, start, visualPoint(map, to, toActor, .86), targetId, .08 + index * .033, .18 + .04 * (index % 3),
    ))
  }

  if (cue.kind === 'beam') {
    const points = beamPoints(cue, publicActors).map((entry) => entry.targetId && !entry.actor ? { ...entry, point: undefined } : entry)
    return lineSegments(points, map, cue.chain, cue.chain && cue.spellId === 'chain-lightning')
      .slice(0, maximum)
      .map(({ from, to, targetId }, index) => routeAnchor(cue, from, to, targetId, .08 + index * .07, .04))
  }

  if (cue.kind === 'burst') {
    if (!cue.cells?.length && (
      !revealed(map, cue.origin ?? publicActor(cue.actorId))
      || (cue.center ? !revealed(map, cue.center) : !cue.targetIds.length || cue.targetIds.some((id) => !publicActor(id)))
    )) return []
    const cells = spellBurstCells(map, cue, actors)
    const center = revealed(map, cue.center) ? cue.center : cells[Math.floor(cells.length / 2)]
    if (!center) return []
    const nearestFirst = [...cells].sort((a, b) => Math.hypot(a.x - center.x, a.y - center.y) - Math.hypot(b.x - center.x, b.y - center.y))
    const count = Math.min(nearestFirst.length, detail === 'full' ? 12 : detail === 'reduced' ? 6 : 1)
    return Array.from({ length: count }, (_, index) => {
      const point = nearestFirst[Math.floor(index * nearestFirst.length / count)]
      return localAnchor(map, point, undefined, {
        position: visualPoint(map, point, null, .28),
        size: index === 0 ? .55 : .4,
        pitch: cue.shape === 'line' || cue.shape === 'cylinder' ? .66 : 0,
        delay: .13 + index / count * .15,
        cell: true,
      })
    })
  }

  const actor = publicActor(cue.actorId)
  if (cue.kind === 'aura') {
    const point = cue.center ?? actor
    return cue.auraType === 'spell' && revealed(map, point)
      ? [localAnchor(map, point, cue.center ? undefined : actor, { pitch: .48 })]
      : []
  }

  if (cue.channelType === 'teleport' || family === 'teleport') {
    if (cue.from && !revealed(map, cue.from)) return []
    if (cue.targetId && cue.targetId !== cue.actorId && !publicActor(cue.targetId)) return []
    const targetActor = publicActor(cue.targetId ?? cue.actorId)
    const target = cue.position ?? targetActor
    if (!revealed(map, target)) return []
    const arrival = localAnchor(map, target, cue.position ? undefined : targetActor, { delay: cue.from ? .54 : .08 })
    // Два локальных портала. Промежуток между ними остаётся пустым.
    if (!cue.from || (cue.from.x === target.x && cue.from.y === target.y) || detail === 'minimal') return [arrival]
    return [localAnchor(map, cue.from, undefined, { end: .4 }), arrival]
  }

  if (cue.position && !cue.targetId && !cue.targetIds?.length) {
    return revealed(map, cue.position) ? [localAnchor(map, cue.position)] : []
  }
  const primaryTargetId = cue.targetId ?? cue.targetIds?.[0] ?? cue.actorId
  const ids = new Set(cue.targetIds?.length ? cue.targetIds : [primaryTargetId])
  return [...ids].flatMap((id) => {
    const actor = publicActor(id)
    const outcome = cue.targetOutcomes?.[id]
    if (!actor || outcome === 'miss' || outcome === 'blocked') return []
    const position = id === primaryTargetId ? cue.position : undefined
    const point = position ?? actor
    return revealed(map, point) ? [localAnchor(map, point, position ? undefined : actor)] : []
  }).slice(0, maximum)
}

function strokeGeometry(strokes: Look['strokes'], primary: string, accent: string, detail: SpellEffectDetail) {
  const positions: number[] = []
  const colors: number[] = []
  const primaryColor = new THREE.Color(primary)
  const accentColor = new THREE.Color(accent)
  for (const stroke of strokes) {
    const points = stroke.points
    const edges = stroke.closed ? points.length : points.length - 1
    const color = stroke.accent ? accentColor : primaryColor
    const half = Math.max(detail === 'minimal' ? .085 : .066, stroke.width ?? .055) / 2
    for (let index = 0; index < edges; index += 1) {
      const [ax, az] = points[index]
      const [bx, bz] = points[(index + 1) % points.length]
      const dx = bx - ax
      const dz = bz - az
      const length = Math.hypot(dx, dz)
      if (length < 1e-6) continue
      const nx = -dz / length * half
      const nz = dx / length * half
      // Концы немного перекрываются на сгибах. Ленты остаются читаемы издалека.
      const ex = dx / length * half * .4
      const ez = dz / length * half * .4
      positions.push(
        ax - ex + nx, 0, az - ez + nz, ax - ex - nx, 0, az - ez - nz, bx + ex + nx, 0, bz + ez + nz,
        bx + ex + nx, 0, bz + ez + nz, ax - ex - nx, 0, az - ez - nz, bx + ex - nx, 0, bz + ez - nz,
      )
      for (let vertex = 0; vertex < 6; vertex += 1) colors.push(color.r, color.g, color.b)
    }
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3))
  // Центр вычисленной Three.js сферы может быть сдвинут относительно якоря.
  // Безопасный радиус нужен именно от локального нуля, в том числе при вращении.
  let radius = 0
  for (let index = 0; index < positions.length; index += 3) radius = Math.max(radius, Math.hypot(positions[index], positions[index + 2]))
  return { geometry, radius: Math.max(.01, radius) }
}

function safeScale(map: TacticalMap, point: THREE.Vector3, size: number, radius: number, withinCell?: boolean) {
  const x = Math.floor(point.x)
  const z = Math.floor(point.z)
  if (!revealedAt(map, x, z)) return 0
  const clearance = Math.min(point.x - x, x + 1 - point.x, point.z - z, z + 1 - point.z)
  const cellScale = Math.min(size, Math.max(0, clearance - .03) / radius)
  if (withinCell) return cellScale
  const extent = size * radius
  for (let row = Math.floor(point.z - extent); row <= Math.floor(point.z + extent); row += 1) {
    for (let column = Math.floor(point.x - extent); column <= Math.floor(point.x + extent); column += 1) {
      if (revealedAt(map, column, row)) continue
      return cellScale
    }
  }
  return size
}

/** Краткая форма заклинания поверх штатной геометрии и исходов боя. */
export function createAstohanSpellLook3D(cue: SpellAnimationCue, actors: readonly Actor[], map: TacticalMap, detail: SpellEffectDetail, family: SpellEffectFamily) {
  // Шар уже имеет отдельный полёт, купол, волну и тлеющий след.
  if (cue.kind === 'burst' && spellIdFromEffect(cue.spellId) === 'fireball') return null
  const look = astohanSpellLook(cue.spellId, family, cue.kind === 'channel' ? cue.channelType : undefined)
  const anchors = effectAnchors(cue, actors, map, detail, family)
  if (!anchors.length) return null
  const palette = spellEffectPalette(cue.spellId, { school: cue.school, visualFamily: family })
  const primary = look.primary ?? palette.primary
  const accent = look.accent ?? palette.secondary
  const group = new THREE.Group()
  const pose = new THREE.Object3D()
  const still = combatAnimationUsesReducedMotion(cue)
  let painted = false

  const batch = (strokes: Look['strokes']) => {
    const { geometry, radius } = strokeGeometry(strokes, primary, accent, detail)
    const material = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false,
      side: THREE.DoubleSide, forceSinglePass: true, toneMapped: false })
    const mesh = new THREE.InstancedMesh(geometry, material, anchors.length)
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
    mesh.frustumCulled = false
    mesh.count = 0
    mesh.visible = false
    group.add(mesh)
    return { mesh, material, geometry, radius }
  }
  const body = batch(look.strokes)
  const trace = look.residue?.length && detail !== 'minimal' ? batch(look.residue) : null

  return {
    group,
    update(progressValue: number) {
      if (still && painted) return
      painted = true
      const progress = still ? .66 : clamp01(progressValue)
      const frame = astohanSpellLookFrame(look, progress, detail, still)
      let bodies = 0
      let traces = 0
      for (const anchor of anchors) {
        const age = progress - anchor.delay
        const flight = anchor.flight
        const travel = still ? .53 : clamp01(age / .61)
        const emergence = still ? 1 : clamp01(age / .12)
        if (frame.opacity > .01 && emergence > 0 && progress < (anchor.end ?? 1) && (!flight || travel < .99)) {
          pose.position.copy(anchor.position)
          if (flight) {
            pose.position.lerp(flight.to, THREE.MathUtils.smoothstep(travel, 0, 1) * .84)
            if (!still) pose.position.y += Math.sin(Math.PI * travel) * flight.arc
          }
          const size = anchor.size * frame.scale * emergence * (flight && !still ? clamp01((1 - travel) / .22) : 1)
          const scale = safeScale(map, pose.position, size, body.radius, anchor.cell)
          if (scale > .015) {
            pose.position.y += anchor.cell ? Math.max(-.08, frame.rise * .56) : frame.rise
            pose.rotation.set(anchor.pitch, anchor.yaw + frame.rotation, 0, 'YXZ')
            pose.scale.setScalar(scale)
            pose.updateMatrix()
            body.mesh.setMatrixAt(bodies++, pose.matrix)
          }
        }
        if (trace && anchor.residue && frame.residueOpacity > .01 && age > (flight?.confirmed ? .61 : .27)
          && progress < (anchor.end ?? 1)) {
          const keepCell = anchor.cell || Boolean(flight && !flight.confirmed)
          const scale = safeScale(map, anchor.residue, anchor.size * .81, trace.radius, keepCell)
          if (scale > .015) {
            pose.position.copy(anchor.residue)
            pose.rotation.set(flight ? .35 : 0, anchor.yaw, 0)
            pose.scale.setScalar(scale)
            pose.updateMatrix()
            trace.mesh.setMatrixAt(traces++, pose.matrix)
          }
        }
      }
      body.material.opacity = frame.opacity
      body.mesh.count = bodies
      body.mesh.visible = bodies > 0
      if (bodies) body.mesh.instanceMatrix.needsUpdate = true
      if (trace) {
        trace.material.opacity = frame.residueOpacity
        trace.mesh.count = traces
        trace.mesh.visible = traces > 0
        if (traces) trace.mesh.instanceMatrix.needsUpdate = true
      }
      group.visible = bodies + traces > 0
    },
    dispose() {
      group.removeFromParent()
      for (const layer of trace ? [body, trace] : [body]) {
        layer.mesh.dispose()
        layer.geometry.dispose()
        layer.material.dispose()
      }
    },
  }
}
