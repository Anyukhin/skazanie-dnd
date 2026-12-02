/**
 * Образцовые 3D-эффекты заклинаний — приём «Огненного шара»: вложенные
 * светящиеся слои, свет из пула доски и остаток на клетках. Каждое заклинание
 * отличается формой и движением, а не цветом значка:
 *
 * - «Молния» — ломаный разряд во всю длину линии с ветвями в пол и искрами,
 *   ползущими по клеткам после удара;
 * - «Огненные ладони» — веер языков пламени из рук и тлеющие клетки;
 * - «Конус холода» — дуги морозного фронта и ледяные шипы, вырастающие за ним;
 * - «Лечение ран» — свет течёт из ладони в цель и поднимается по спирали;
 * - «Волшебная стрела» — три стрелы кружат у руки, уходят по очереди веером
 *   и бьют одна за другой.
 *
 * Область и цели — только из такта (клетки сервера, исходы целей). Туман войны:
 * скрытая точка или клетка эффект не рисует, частично скрытая область отдаётся
 * прежнему пути отрисовки (`null`).
 *
 * Бюджет: все повторяющиеся детали — `InstancedMesh` (одна отрисовка на слой),
 * своих шейдеров нет, света — не больше двух источников из пула доски.
 */

import * as THREE from 'three'
import { effectLightRig, visiblePath, visualPoint } from './board3d-spell-effects'
import { terrainHeightAt } from './board3d-terrain'
import { cellAt, revealedAt } from './tactical-map-client'
import { projectileEndpoints, projectileVolley, spellBurstCells, spellIdFromEffect, targetOutcomeIsConfirmed, type SpellEffectDetail } from './spell-effects'
import type { ActorFootprint, TacticalMap } from './types'
import type { BoardPoint, CombatAnimationCue, SpellAnimationCue } from './combat-animation'

type Actor = BoardPoint & { id: string; footprint?: ActorFootprint }
type Effect = { group: THREE.Group; update: (progress: number) => void; dispose: () => void }
type BurstCue = Extract<SpellAnimationCue, { kind: 'burst' }>
type ProjectileCue = Extract<SpellAnimationCue, { kind: 'projectile' }>
type ChannelCue = Extract<SpellAnimationCue, { kind: 'channel' }>

/** Заклинания с образцовым эффектом и вид такта, который он понимает. */
export const SHOWCASE_SPELLS: Readonly<Record<string, SpellAnimationCue['kind']>> = Object.freeze({
  'lightning-bolt': 'burst',
  'burning-hands': 'burst',
  'cone-of-cold': 'burst',
  'cure-wounds': 'channel',
  'magic-missile': 'projectile',
})

const clamp01 = (value: number) => Math.max(0, Math.min(1, Number(value) || 0))
const smoothstep = (from: number, to: number, value: number) => {
  const t = clamp01((value - from) / Math.max(1e-6, to - from))
  return t * t * (3 - 2 * t)
}
const easeOutCubic = (value: number) => 1 - (1 - clamp01(value)) ** 3
const easeOutBack = (value: number) => {
  const t = clamp01(value) - 1
  return 1 + t * t * (2.7 * t + 1.7)
}
/** Детерминированный шум: рисунок один и тот же при повторе реплики. */
const noise = (seed: number) => {
  const value = Math.sin(seed * 12.9898 + 78.233) * 43758.5453
  return value - Math.floor(value)
}
const signed = (seed: number) => noise(seed) * 2 - 1

const UP = new THREE.Vector3(0, 1, 0)
const matrix = new THREE.Matrix4()
const quaternion = new THREE.Quaternion()
const identity = new THREE.Quaternion()
const scaleVector = new THREE.Vector3()
const direction = new THREE.Vector3()
const tint = new THREE.Color()
const pointA = new THREE.Vector3()
const pointB = new THREE.Vector3()
const pointC = new THREE.Vector3()
const HIDDEN = new THREE.Matrix4().makeScale(0, 0, 0)

function glow(color: THREE.ColorRepresentation, strength: number) {
  return new THREE.Color(color).multiplyScalar(strength)
}

function additive(color: THREE.ColorRepresentation, opacity: number, extra: THREE.MeshBasicMaterialParameters = {}) {
  return new THREE.MeshBasicMaterial({ color, transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false, ...extra })
}

function resources() {
  const geometries = new Set<THREE.BufferGeometry>()
  const materials = new Set<THREE.Material>()
  return {
    track: <T extends THREE.BufferGeometry>(geometry: T) => { geometries.add(geometry); return geometry },
    material: <T extends THREE.Material>(value: T) => { materials.add(value); return value },
    dispose(group: THREE.Group) {
      group.removeFromParent()
      geometries.forEach((geometry) => geometry.dispose())
      materials.forEach((entry) => entry.dispose())
    },
  }
}

/** Слой одинаковых деталей одной отрисовкой. Яркость — цветом экземпляра. */
function batch(group: THREE.Group, geometry: THREE.BufferGeometry, material: THREE.Material, count: number) {
  const mesh = new THREE.InstancedMesh(geometry, material, Math.max(1, count))
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
  for (let index = 0; index < mesh.count; index += 1) {
    mesh.setMatrixAt(index, HIDDEN)
    mesh.setColorAt(index, tint.setScalar(1))
  }
  group.add(mesh)
  return {
    mesh,
    /** Деталь в точке: масштаб по осям, яркость 0…1. */
    place(index: number, position: THREE.Vector3, sx: number, sy = sx, sz = sx, brightness = 1, rotation: THREE.Quaternion = identity) {
      if (index >= mesh.count) return
      mesh.setMatrixAt(index, matrix.compose(position, rotation, scaleVector.set(sx, sy, sz)))
      mesh.setColorAt(index, tint.setScalar(clamp01(brightness)))
    },
    /** Деталь с основанием в `from`, вытянутая до `to` (геометрия растёт вдоль +Y от нуля). */
    stretch(index: number, from: THREE.Vector3, to: THREE.Vector3, radius: number, brightness = 1) {
      if (index >= mesh.count) return
      direction.subVectors(to, from)
      const length = direction.length()
      if (length < 1e-4 || brightness <= .004) { mesh.setMatrixAt(index, HIDDEN); return }
      quaternion.setFromUnitVectors(UP, direction.multiplyScalar(1 / length))
      mesh.setMatrixAt(index, matrix.compose(from, quaternion, scaleVector.set(radius, length, radius)))
      mesh.setColorAt(index, tint.setScalar(clamp01(brightness)))
    },
    hide(index: number) {
      if (index < mesh.count) mesh.setMatrixAt(index, HIDDEN)
    },
    hideAll() {
      for (let index = 0; index < mesh.count; index += 1) mesh.setMatrixAt(index, HIDDEN)
    },
    commit() {
      mesh.instanceMatrix.needsUpdate = true
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
    },
  }
}

/** Цилиндр единичной длины с основанием в нуле: звено разряда, след, струя. */
function rodGeometry(radius: number, segments: number) {
  const geometry = new THREE.CylinderGeometry(radius, radius, 1, segments, 1, true)
  geometry.translate(0, .5, 0)
  return geometry
}

/** Мягкое пятно на полу: яркая середина, чёрный край (аддитивно — прозрачный). */
function softDiscGeometry(segments: number) {
  const geometry = new THREE.CircleGeometry(1, segments)
  geometry.rotateX(-Math.PI / 2)
  const positions = geometry.getAttribute('position') as THREE.BufferAttribute
  const colors = new Float32Array(positions.count * 3)
  for (let index = 0; index < positions.count; index += 1) {
    const level = (1 - clamp01(Math.hypot(positions.getX(index), positions.getZ(index)))) ** 1.6
    colors[index * 3] = colors[index * 3 + 1] = colors[index * 3 + 2] = level
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3))
  return geometry
}

/**
 * Сектор на полу с вершиной в нуле вдоль +X: радиус 1, полуугол `half`.
 * Вершинный цвет гаснет к дуге и к краям сектора.
 */
function fanGeometry(half: number, rings: number, slices: number) {
  const positions: number[] = []
  const colors: number[] = []
  const indices: number[] = []
  for (let ring = 0; ring <= rings; ring += 1) for (let slice = 0; slice <= slices; slice += 1) {
    const radius = ring / rings
    const across = slice / slices * 2 - 1
    const angle = across * half
    positions.push(Math.cos(angle) * radius, 0, Math.sin(angle) * radius)
    const level = (1 - radius) ** .8 * (1 - across * across) ** .7 * (radius < .04 ? .4 : 1)
    colors.push(level, level, level)
  }
  const row = slices + 1
  for (let ring = 0; ring < rings; ring += 1) for (let slice = 0; slice < slices; slice += 1) {
    const a = ring * row + slice
    indices.push(a, a + row, a + 1, a + 1, a + row, a + row + 1)
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3))
  geometry.setIndex(indices)
  return geometry
}

/** Язык пламени: капля вдоль +Y от нуля до единицы, горячее основание, гаснущий кончик. */
function flameGeometry(segments: number) {
  const profile: THREE.Vector2[] = []
  const steps = 9
  for (let index = 0; index <= steps; index += 1) {
    const y = index / steps
    profile.push(new THREE.Vector2(Math.max(.001, Math.sin(Math.PI * y ** .62) * (1 - .35 * y)), y))
  }
  const geometry = new THREE.LatheGeometry(profile, segments)
  const positions = geometry.getAttribute('position') as THREE.BufferAttribute
  const colors = new Float32Array(positions.count * 3)
  for (let index = 0; index < positions.count; index += 1) {
    const level = .05 + .95 * (1 - smoothstep(.5, 1, clamp01(positions.getY(index))))
    colors[index * 3] = colors[index * 3 + 1] = colors[index * 3 + 2] = level
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3))
  return geometry
}

/** Столб света с основанием в нуле, гаснущий к верху. */
function columnGeometry(radiusBottom: number, radiusTop: number, height: number, segments: number) {
  const geometry = new THREE.CylinderGeometry(radiusTop, radiusBottom, height, segments, 4, true)
  geometry.translate(0, height / 2, 0)
  const positions = geometry.getAttribute('position') as THREE.BufferAttribute
  const colors = new Float32Array(positions.count * 3)
  for (let index = 0; index < positions.count; index += 1) {
    const level = (1 - clamp01(positions.getY(index) / height)) ** 1.5
    colors[index * 3] = colors[index * 3 + 1] = colors[index * 3 + 2] = level
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3))
  return geometry
}

function actorFor(actors: readonly Actor[], id: string | undefined) {
  return id ? actors.find((actor) => actor.id === id) ?? null : null
}

function visible(map: TacticalMap, point: BoardPoint | null | undefined) {
  return Boolean(point && revealedAt(map, Math.floor(point.x), Math.floor(point.y)))
}

function detailOf(cue: SpellAnimationCue): SpellEffectDetail {
  return cue.detail ?? 'full'
}

const byDetail = (detail: SpellEffectDetail, full: number, reduced: number, minimal: number) => detail === 'full' ? full : detail === 'reduced' ? reduced : minimal

/** Клетки области: все существующие видны — иначе объём отдаётся прежнему пути. */
function openCells(map: TacticalMap, cue: BurstCue, actors: readonly Actor[]) {
  const present = spellBurstCells(map, cue, actors, { includeHidden: true })
    .filter((point) => Boolean(cellAt(map, Math.floor(point.x), Math.floor(point.y))))
  if (!present.length || present.some((point) => !revealedAt(map, Math.floor(point.x), Math.floor(point.y)))) return null
  return present
}

function spread<T>(items: readonly T[], maximum: number) {
  if (items.length <= maximum) return [...items]
  return Array.from({ length: maximum }, (_, index) => items[Math.floor(index * items.length / maximum)])
}

/** Подтверждённые цели такта с точкой груди: вспышка попадания только по известному исходу. */
function confirmedTargets(cue: SpellAnimationCue & { targetIds: string[] }, actors: readonly Actor[], map: TacticalMap) {
  return cue.targetIds.flatMap((id) => {
    const actor = actorFor(actors, id)
    return actor && visible(map, actor) && targetOutcomeIsConfirmed(cue, id) ? [visualPoint(map, actor, actor, .8)] : []
  })
}

// ---------------------------------------------------------------------------
// Молния
// ---------------------------------------------------------------------------

function createLightningBolt(cue: BurstCue, actors: readonly Actor[], map: TacticalMap): Effect | null {
  if (cue.shape !== 'line') return null
  const caster = actorFor(actors, cue.actorId)
  const origin = cue.origin ?? caster
  const cells = openCells(map, cue, actors)
  if (!origin || !cells || !visible(map, origin)) return null
  const reach = (point: BoardPoint) => Math.max(Math.abs(point.x - origin.x), Math.abs(point.y - origin.y))
  const line = [...cells].sort((left, right) => reach(left) - reach(right))
  const last = line[line.length - 1]
  const detail = detailOf(cue)
  const { track, material, dispose } = resources()
  const group = new THREE.Group()
  const lights = effectLightRig(group, detail)

  const from = visualPoint(map, origin, caster, 1.02)
  const to = new THREE.Vector3(last.x + .5, terrainHeightAt(map, last.x, last.y) + .72, last.y + .5)
  const along = new THREE.Vector3().subVectors(to, from)
  const length = along.length()
  if (length < .5) return null
  along.multiplyScalar(1 / length)
  const side = new THREE.Vector3(along.z, 0, -along.x).normalize()
  // Разряд выходит на клетку дальше конца линии и гаснет там — он не упирается в воздух.
  const tail = to.clone().addScaledVector(along, .45)

  const joints = byDetail(detail, 11, 8, 5)
  const forks = byDetail(detail, 5, 3, 0)
  const rerolls = byDetail(detail, 11, 8, 5)
  const coreMaterial = material(additive(glow('#f1fbff', 3.6), 1))
  const haloMaterial = material(additive(glow('#3f9bff', 1.25), .42))
  const forkMaterial = material(additive(glow('#bfe9ff', 2.4), .9))
  const groundMaterial = material(additive(glow('#7fc6ff', 1.5), .8, { vertexColors: true }))
  const sparkMaterial = material(additive(glow('#eafcff', 3), 1))
  const flashMaterial = material(additive(glow('#dff6ff', 2.6), .9))
  const rod = track(rodGeometry(1, 6))
  const core = batch(group, rod, coreMaterial, joints)
  const halo = batch(group, rod, haloMaterial, joints)
  const twin = detail === 'full' ? batch(group, rod, forkMaterial, joints) : null
  const forkRods = batch(group, rod, forkMaterial, Math.max(1, forks * 2))
  // Для тестов и отладки: куда дошёл разряд (середина последней клетки линии).
  group.userData.reach = [last.x + .5, last.y + .5]
  const scorch = batch(group, track(softDiscGeometry(byDetail(detail, 14, 10, 8))), groundMaterial, line.length + forks)
  const crawl = batch(group, rod, forkMaterial, byDetail(detail, 6, 4, 2))
  const sparks = batch(group, track(new THREE.SphereGeometry(1, 6, 4)), sparkMaterial, byDetail(detail, 14, 8, 4))
  const hand = new THREE.Mesh(track(new THREE.SphereGeometry(1, byDetail(detail, 12, 9, 7), 6)), flashMaterial)
  hand.position.copy(from)
  group.add(hand)
  const hits = confirmedTargets(cue, actors, map).map((point) => {
    const mesh = new THREE.Mesh(hand.geometry, flashMaterial)
    mesh.position.copy(point)
    group.add(mesh)
    return mesh
  })

  const path = Array.from({ length: joints + 1 }, () => new THREE.Vector3())
  const twinPath = Array.from({ length: joints + 1 }, () => new THREE.Vector3())
  const forkEnds = Array.from({ length: forks }, () => ({ anchor: 1, elbow: new THREE.Vector3(), end: new THREE.Vector3() }))
  const groundAt = line.map((cell) => new THREE.Vector3(cell.x + .5, terrainHeightAt(map, cell.x, cell.y) + .04, cell.y + .5))
  const amplitude = Math.min(.42, .16 + length * .028)
  let bucket = -1
  const roll = (next: number) => {
    bucket = next
    for (let index = 0; index <= joints; index += 1) {
      const t = index / joints
      path[index].lerpVectors(from, tail, t)
      twinPath[index].copy(path[index])
      if (index === 0 || index === joints) continue
      const taper = Math.sin(Math.PI * t) ** .35
      path[index].addScaledVector(side, signed(index * 7.13 + next * 13.7) * amplitude * taper)
      path[index].y += signed(index * 3.91 + next * 5.3) * amplitude * .7 * taper
      twinPath[index].addScaledVector(side, signed(index * 4.4 + next * 9.2 + 3) * amplitude * 1.5 * taper)
      twinPath[index].y += signed(index * 8.2 + next * 2.9 + 7) * amplitude * taper
    }
    forkEnds.forEach((fork, index) => {
      fork.anchor = 1 + Math.floor(noise(index * 9.1 + next * 2.3) * (joints - 1))
      const start = path[fork.anchor]
      const sign = (index + next) % 2 ? -1 : 1
      const out = .45 + noise(index * 5.7 + next * 4.1) * .75
      fork.end.copy(start).addScaledVector(side, sign * out).addScaledVector(along, .2 + noise(index + next * 1.3) * .5)
      fork.end.y = terrainHeightAt(map, Math.floor(fork.end.x), Math.floor(fork.end.z)) + .04
      fork.elbow.lerpVectors(start, fork.end, .55).addScaledVector(side, sign * .14)
      fork.elbow.y += .12
    })
  }

  return {
    group,
    update(progressValue) {
      const progress = clamp01(progressValue)
      lights.clear()
      group.visible = progress > 0 && progress < 1
      // Замах: шар разряда в руке. Удар: линия целиком за два кадра. Затем
      // разряд держится, перерисовываясь, и в конце бьёт повторно.
      const charge = smoothstep(0, .13, progress) * (1 - smoothstep(.16, .3, progress))
      const reveal = clamp01((progress - .13) / .07)
      const hold = 1 - smoothstep(.74, .86, progress)
      const restrike = Math.exp(-(((progress - .68) / .06) ** 2))
      const next = Math.min(rerolls - 1, Math.floor(clamp01((progress - .13) / .73) * rerolls))
      if (next !== bucket) roll(next)
      const flicker = .62 + .38 * noise(next * 3.31 + 1)
      const strength = reveal > 0 ? Math.max(restrike, flicker * (.45 + .55 * Math.exp(-(progress - .2) * 6))) * hold : 0

      hand.scale.setScalar(Math.max(.001, .1 + .16 * charge + .12 * strength))
      flashMaterial.opacity = .9 * Math.max(charge, strength)
      hand.visible = flashMaterial.opacity > .02
      coreMaterial.opacity = strength
      haloMaterial.opacity = .42 * strength
      forkMaterial.opacity = .9 * Math.max(strength, 1 - smoothstep(.86, 1, progress))
      for (let index = 0; index < joints; index += 1) {
        const piece = clamp01(reveal * joints - index)
        if (piece <= 0 || strength <= .02) { core.hide(index); halo.hide(index); twin?.hide(index); continue }
        pointA.lerpVectors(path[index], path[index + 1], piece)
        core.stretch(index, path[index], pointA, .034)
        halo.stretch(index, path[index], pointA, .14)
        // Второй, тонкий разряд рядом: линия читается толстым жгутом, а не проволокой.
        if (twin) twin.stretch(index, twinPath[index], pointB.lerpVectors(twinPath[index], twinPath[index + 1], piece), .014, (index + next) % 3 ? .7 : 0)
      }
      forkEnds.forEach((fork, index) => {
        const live = reveal >= 1 && strength > .08 && (index + next) % 3 !== 0
        if (!live) { forkRods.hide(index * 2); forkRods.hide(index * 2 + 1); scorch.hide(line.length + index); return }
        forkRods.stretch(index * 2, path[fork.anchor], fork.elbow, .017, strength)
        forkRods.stretch(index * 2 + 1, fork.elbow, fork.end, .013, strength)
        scorch.place(line.length + index, fork.end, .3 * strength, 1, .3 * strength, strength)
      })
      // След на клетках: вспыхивает под разрядом и остывает до конца эффекта.
      const cooling = 1 - smoothstep(.88, 1, progress)
      groundAt.forEach((point, index) => {
        const reached = clamp01(reveal * line.length - index)
        const shimmer = .55 + .45 * noise(index * 2.7 + next * 1.9)
        const level = reached * cooling * Math.max(.34, strength) * shimmer
        if (level <= .02) scorch.hide(index)
        else scorch.place(index, point, .46 + .1 * shimmer, 1, .46 + .1 * shimmer, level)
      })
      // Остаток: короткие дуги перескакивают между соседними клетками, искры гаснут.
      const residue = smoothstep(.74, .82, progress) * (1 - smoothstep(.94, 1, progress))
      const hop = Math.floor(progress * 46)
      for (let index = 0; index < crawl.mesh.count; index += 1) {
        const cell = Math.floor(noise(index * 6.1 + hop * 1.7) * Math.max(1, groundAt.length - 1))
        const live = residue > .05 && groundAt.length > 1 && noise(index * 3.3 + hop) > .35
        if (!live) { crawl.hide(index); continue }
        pointA.copy(groundAt[cell]).addScaledVector(side, signed(index + hop) * .28)
        pointB.copy(groundAt[cell + 1]).addScaledVector(side, signed(index * 2 + hop) * .28)
        pointA.y += .05; pointB.y += .16 + noise(index + hop * 3) * .22
        crawl.stretch(index, pointA, pointB, .012, residue)
      }
      for (let index = 0; index < sparks.mesh.count; index += 1) {
        const cell = groundAt[Math.floor(noise(index * 4.9) * groundAt.length)]
        const born = .16 + noise(index * 2.1) * .62
        const age = clamp01((progress - born) / .2)
        if (age <= 0 || age >= 1) { sparks.hide(index); continue }
        pointA.copy(cell).addScaledVector(side, signed(index * 1.3) * .4 * age)
        pointA.y += .1 + Math.sin(Math.PI * age) * (.35 + noise(index) * .4)
        sparks.place(index, pointA, .028 * (1 - age * .6), undefined, undefined, 1 - age)
      }
      hits.forEach((mesh, index) => {
        const pulse = Math.max(Math.exp(-(((progress - .24) / .07) ** 2)), restrike) * hold
        mesh.scale.setScalar(Math.max(.001, .16 + .3 * pulse + .03 * Math.sin(progress * 80 + index)))
        mesh.visible = pulse > .04 && reveal >= 1
      })
      core.commit(); halo.commit(); twin?.commit(); forkRods.commit(); scorch.commit(); crawl.commit(); sparks.commit()
      if (strength > .03) {
        lights.add(pointA.lerpVectors(from, to, .5 + .3 * signed(next)), '#a8dcff', 3.4 * strength, Math.max(3.5, length * .6))
        lights.add(from, '#a8dcff', 1.4 * strength, 3)
      } else if (charge > .05) lights.add(from, '#a8dcff', 2.2 * charge, 3)
      else if (residue > .05) lights.add(groundAt[Math.floor(groundAt.length / 2)], '#7fc6ff', .9 * residue, 4)
    },
    dispose() { dispose(group) },
  }
}

// ---------------------------------------------------------------------------
// Конусы: общая геометрия области
// ---------------------------------------------------------------------------

type Cone = {
  cells: BoardPoint[]
  apex: THREE.Vector3
  hands: THREE.Vector3
  yaw: number
  half: number
  length: number
  ground: number
  forward: THREE.Vector3
  side: THREE.Vector3
}

function coneOf(cue: BurstCue, actors: readonly Actor[], map: TacticalMap): Cone | null {
  if (cue.shape !== 'cone') return null
  const caster = actorFor(actors, cue.actorId)
  const origin = cue.origin ?? caster
  const cells = openCells(map, cue, actors)
  if (!origin || !cells || !visible(map, origin)) return null
  const hands = visualPoint(map, origin, caster, .84)
  const ground = hands.y - .84
  const apex = new THREE.Vector3(hands.x, ground, hands.z)
  // Направление — к середине клеток области, а не к точке клика: конус сервера
  // уже лёг на сетку.
  let sumX = 0, sumZ = 0
  for (const cell of cells) { sumX += cell.x + .5 - apex.x; sumZ += cell.y + .5 - apex.z }
  if (Math.hypot(sumX, sumZ) < 1e-4) return null
  const yaw = Math.atan2(sumZ, sumX)
  const forward = new THREE.Vector3(Math.cos(yaw), 0, Math.sin(yaw))
  const side = new THREE.Vector3(-forward.z, 0, forward.x)
  let length = 1, half = .3
  for (const cell of cells) {
    const dx = cell.x + .5 - apex.x, dz = cell.y + .5 - apex.z
    const distance = Math.hypot(dx, dz)
    length = Math.max(length, distance + .45)
    if (distance > .9) half = Math.max(half, Math.abs(Math.atan2(dx * side.x + dz * side.z, dx * forward.x + dz * forward.z)) + .12)
  }
  return { cells, apex, hands, yaw, half: Math.min(half, 1.1), length, ground, forward, side }
}

/** Точка конуса: доля длины, доля полуугла (−1…1), высота над полом. */
function conePoint(cone: Cone, radius: number, across: number, height: number, target: THREE.Vector3) {
  const angle = across * cone.half
  return target.copy(cone.apex)
    .addScaledVector(cone.forward, Math.cos(angle) * radius * cone.length)
    .addScaledVector(cone.side, Math.sin(angle) * radius * cone.length)
    .setY(cone.ground + height)
}

// ---------------------------------------------------------------------------
// Огненные ладони
// ---------------------------------------------------------------------------

function createBurningHands(cue: BurstCue, actors: readonly Actor[], map: TacticalMap): Effect | null {
  const cone = coneOf(cue, actors, map)
  if (!cone) return null
  const detail = detailOf(cue)
  const { track, material, dispose } = resources()
  const group = new THREE.Group()
  const lights = effectLightRig(group, detail)
  const tongues = byDetail(detail, 7, 5, 3)
  const flame = track(flameGeometry(byDetail(detail, 10, 8, 6)))
  const outerMaterial = material(additive(glow('#ff5216', 1.05), .5, { vertexColors: true, side: THREE.DoubleSide }))
  const bodyMaterial = material(additive(glow('#ffa23a', 1.05), .42, { vertexColors: true, side: THREE.DoubleSide }))
  const coreMaterial = material(additive(glow('#fff0c4', 1.15), .36, { vertexColors: true, side: THREE.DoubleSide }))
  const sheetMaterial = material(additive(glow('#ff6a20', .8), .4, { vertexColors: true, side: THREE.DoubleSide }))
  const emberMaterial = material(additive(glow('#ffb04a', 2.6), 1))
  const smoulderMaterial = material(additive(glow('#ff5a1a', 1.2), .8, { vertexColors: true }))
  const palmMaterial = material(additive(glow('#ffd890', 1.6), .7))
  const outer = batch(group, flame, outerMaterial, tongues)
  const body = batch(group, flame, bodyMaterial, tongues)
  const core = batch(group, flame, coreMaterial, tongues)
  const sheet = new THREE.Mesh(track(fanGeometry(cone.half, 6, byDetail(detail, 12, 8, 6))), sheetMaterial)
  sheet.position.copy(cone.apex).setY(cone.ground + .05)
  sheet.rotation.y = -cone.yaw
  group.add(sheet)
  const smoulderCells = spread(cone.cells, byDetail(detail, 20, 12, 6))
  const smoulder = batch(group, track(softDiscGeometry(byDetail(detail, 12, 9, 7))), smoulderMaterial, smoulderCells.length)
  const embers = batch(group, track(new THREE.SphereGeometry(1, 6, 4)), emberMaterial, byDetail(detail, 26, 14, 6))
  const palmGeometry = track(new THREE.SphereGeometry(1, byDetail(detail, 10, 8, 6), 6))
  const palms = [-1, 1].map((sign) => {
    const mesh = new THREE.Mesh(palmGeometry, palmMaterial)
    mesh.position.copy(cone.hands).addScaledVector(cone.side, sign * .17).addScaledVector(cone.forward, .22)
    group.add(mesh)
    return mesh
  })
  const lanes = Array.from({ length: tongues }, (_, index) => ({
    across: tongues === 1 ? 0 : (index / (tongues - 1) * 2 - 1) * .88,
    reach: .78 + noise(index * 3.7) * .22,
    lift: .5 + noise(index * 5.3) * .5,
    seed: noise(index * 9.1) * 40,
    hand: index % 2 ? 1 : -1,
  }))
  const lightPoint = new THREE.Vector3()

  return {
    group,
    update(progressValue) {
      const progress = clamp01(progressValue)
      lights.clear()
      group.visible = progress > 0 && progress < 1
      // Ладони разгораются, веер вырывается и ревёт, затем опадает; клетки тлеют.
      const kindle = smoothstep(0, .1, progress) * (1 - smoothstep(.78, .9, progress))
      const surge = easeOutCubic((progress - .1) / .34)
      const roar = 1 - smoothstep(.76, .9, progress)
      const power = surge * roar
      palms.forEach((mesh, index) => {
        mesh.scale.setScalar(Math.max(.001, (.05 + .04 * kindle) * (1 + .18 * Math.sin(progress * 70 + index * 2))))
        mesh.visible = kindle > .03
      })
      palmMaterial.opacity = .7 * kindle
      lanes.forEach((lane, index) => {
        if (power <= .02) { outer.hide(index); body.hide(index); core.hide(index); return }
        const lick = .86 + .14 * Math.sin(progress * 46 + lane.seed) + .1 * signed(Math.floor(progress * 26) + lane.seed)
        const reach = lane.reach * power * lick
        const sway = lane.across + .07 * Math.sin(progress * 31 + lane.seed * 2)
        pointA.copy(cone.hands).addScaledVector(cone.side, lane.hand * .12 + lane.across * .3).addScaledVector(cone.forward, .22 + .12 * (1 - Math.abs(lane.across)))
        conePoint(cone, reach, sway, .28 + .5 * lane.lift * (1 - reach * .35), pointB)
        const width = (.16 + .1 * reach * cone.length * Math.sin(cone.half)) * (.8 + .2 * lick)
        outer.stretch(index, pointA, pointB, width, roar)
        conePoint(cone, reach * .82, sway, .3 + .4 * lane.lift, pointB)
        body.stretch(index, pointA, pointB, width * .62, roar)
        conePoint(cone, reach * .58, sway, .34 + .3 * lane.lift, pointB)
        core.stretch(index, pointA, pointB, width * .34, roar)
      })
      sheet.scale.setScalar(Math.max(.001, cone.length * (.25 + .75 * surge)))
      sheetMaterial.opacity = .5 * power * (.82 + .18 * Math.sin(progress * 52)) + .16 * smoothstep(.76, .84, progress) * (1 - smoothstep(.9, 1, progress))
      sheet.visible = sheetMaterial.opacity > .01
      // Тление: клетка загорается, когда до неё дошёл веер, и остывает до конца.
      const cooling = 1 - smoothstep(.9, 1, progress)
      smoulderCells.forEach((cell, index) => {
        const distance = Math.hypot(cell.x + .5 - cone.apex.x, cell.y + .5 - cone.apex.z) / cone.length
        const lit = smoothstep(distance - .08, distance + .1, surge) * cooling
        if (lit <= .02) { smoulder.hide(index); return }
        const shimmer = .68 + .32 * Math.sin(progress * 38 + index * 2.1)
        pointA.set(cell.x + .5 + signed(index * 2.7) * .22, terrainHeightAt(map, cell.x, cell.y) + .035, cell.y + .5 + signed(index * 5.1) * .22)
        smoulder.place(index, pointA, .3 + .12 * noise(index), 1, .3 + .12 * noise(index), lit * shimmer * (progress > .8 ? .8 : .5))
      })
      // Искры поднимаются из огня и из тлеющих клеток, пока те не погаснут.
      for (let index = 0; index < embers.mesh.count; index += 1) {
        const born = .2 + noise(index * 2.3) * .62
        const age = clamp01((progress - born) / .26)
        if (age <= 0 || age >= 1) { embers.hide(index); continue }
        conePoint(cone, .2 + noise(index * 7.7) * .78, signed(index * 4.1) * .85, .12 + age * (.7 + noise(index) * .8), pointA)
        pointA.addScaledVector(cone.side, Math.sin(age * 6 + index) * .08)
        embers.place(index, pointA, .026 * (1 - age * .5), undefined, undefined, Math.sin(Math.PI * age) ** .6)
      }
      outer.commit(); body.commit(); core.commit(); smoulder.commit(); embers.commit()
      const heat = Math.max(power, .25 * kindle)
      if (heat > .04) lights.add(conePoint(cone, .45 * surge, 0, .7, lightPoint), '#ff8a3a', 2.3 * heat * (.86 + .14 * Math.sin(progress * 60)), cone.length + 1.5)
      else if (cooling > .05 && progress > .76) lights.add(conePoint(cone, .5, 0, .5, lightPoint), '#ff6a2a', .7 * cooling, cone.length + 1)
    },
    dispose() { dispose(group) },
  }
}

// ---------------------------------------------------------------------------
// Конус холода
// ---------------------------------------------------------------------------

function createConeOfCold(cue: BurstCue, actors: readonly Actor[], map: TacticalMap): Effect | null {
  const cone = coneOf(cue, actors, map)
  if (!cone) return null
  const detail = detailOf(cue)
  const { track, material, dispose } = resources()
  const group = new THREE.Group()
  const lights = effectLightRig(group, detail)
  const fronts = byDetail(detail, 4, 3, 2)
  const arcSegments = byDetail(detail, 26, 18, 12)
  const frontMaterial = material(additive(glow('#e9fbff', 2.4), .9))
  const veilMaterial = material(additive(glow('#7fd6ff', 1.15), .34, { vertexColors: true, side: THREE.DoubleSide }))
  const mistMaterial = material(additive(glow('#9fe2ff', 1), .4, { vertexColors: true, side: THREE.DoubleSide }))
  const shardMaterial = material(new THREE.MeshStandardMaterial({ color: '#cfeaff', emissive: '#4a9fe0', emissiveIntensity: .55, roughness: .22, metalness: 0, flatShading: true, transparent: true, opacity: .92 }))
  const frostMaterial = material(additive(glow('#bfeeff', 1.2), .7, { vertexColors: true }))
  const flakeMaterial = material(additive(glow('#f4fdff', 2.6), 1))
  const breathMaterial = material(additive(glow('#dff8ff', 2.4), .9))
  // Дуга фронта: кусок тора в угле конуса, лежит горизонтально.
  const arc = track(new THREE.TorusGeometry(1, .012, 5, arcSegments, cone.half * 2))
  arc.rotateZ(-cone.half)
  arc.rotateX(Math.PI / 2)
  const rings = Array.from({ length: fronts }, (_, index) => {
    const mesh = new THREE.Mesh(arc, frontMaterial)
    mesh.rotation.y = -cone.yaw
    group.add(mesh)
    return { mesh, delay: index * .07, height: .16 + index * .26 }
  })
  // Завеса: вертикальная стенка фронта, гаснет кверху.
  const veilGeometry = track(new THREE.CylinderGeometry(1, 1, 1, arcSegments, 3, true, Math.PI / 2 - cone.half, cone.half * 2))
  veilGeometry.translate(0, .5, 0)
  {
    const positions = veilGeometry.getAttribute('position') as THREE.BufferAttribute
    const colors = new Float32Array(positions.count * 3)
    for (let index = 0; index < positions.count; index += 1) colors[index * 3] = colors[index * 3 + 1] = colors[index * 3 + 2] = (1 - clamp01(positions.getY(index))) ** 1.4
    veilGeometry.setAttribute('color', new THREE.BufferAttribute(colors, 3))
  }
  const veil = detail === 'minimal' ? null : new THREE.Mesh(veilGeometry, veilMaterial)
  if (veil) { veil.rotation.y = -cone.yaw; group.add(veil) }
  const mist = new THREE.Mesh(track(fanGeometry(cone.half, 6, byDetail(detail, 12, 8, 6))), mistMaterial)
  mist.position.copy(cone.apex).setY(cone.ground + .06)
  mist.rotation.y = -cone.yaw
  group.add(mist)
  // Шип льда: узкая пирамида, яркая у основания, прозрачная к острию.
  const shardGeometry = track(new THREE.ConeGeometry(1, 1, 5, 1))
  shardGeometry.translate(0, .5, 0)
  const shardCells = spread(cone.cells, byDetail(detail, 44, 24, 10))
  const perCell = byDetail(detail, 2, 2, 1)
  const shards = batch(group, shardGeometry, shardMaterial, shardCells.length * perCell)
  const frost = batch(group, track(softDiscGeometry(byDetail(detail, 12, 9, 7))), frostMaterial, shardCells.length)
  const flakes = batch(group, track(new THREE.SphereGeometry(1, 5, 4)), flakeMaterial, byDetail(detail, 30, 16, 6))
  const breath = new THREE.Mesh(track(new THREE.SphereGeometry(1, byDetail(detail, 10, 8, 6), 6)), breathMaterial)
  breath.position.copy(cone.hands).addScaledVector(cone.forward, .26)
  group.add(breath)
  const spikes = shardCells.flatMap((cell, cellIndex) => Array.from({ length: perCell }, (_, copy) => {
    const seed = cellIndex * 3.1 + copy * 17.3
    const base = new THREE.Vector3(cell.x + .5 + signed(seed) * .3, terrainHeightAt(map, cell.x, cell.y) + .02, cell.y + .5 + signed(seed + 4) * .3)
    const distance = Math.hypot(base.x - cone.apex.x, base.z - cone.apex.z) / cone.length
    // Шип наклонён от заклинателя: фронт «положил» лёд по ходу движения.
    const lean = new THREE.Vector3(base.x - cone.apex.x, 0, base.z - cone.apex.z).normalize().multiplyScalar(.2 + noise(seed + 2) * .3)
    const tip = base.clone().add(lean).setY(base.y + (copy ? .34 : .62) + noise(seed + 1) * .5)
    return { base, tip, distance, width: (copy ? .07 : .11) + noise(seed + 3) * .05, seed }
  }))
  const lightPoint = new THREE.Vector3()

  return {
    group,
    update(progressValue) {
      const progress = clamp01(progressValue)
      lights.clear()
      group.visible = progress > 0 && progress < 1
      // Выдох: шар стужи у рук. Фронт: дуги одна за другой катятся до края
      // области. За фронтом из пола вырастают шипы и стоят до конца.
      const inhale = smoothstep(0, .1, progress) * (1 - smoothstep(.12, .3, progress))
      breath.scale.setScalar(Math.max(.001, .08 + .14 * inhale))
      breathMaterial.opacity = .9 * inhale
      breath.visible = inhale > .03
      const sweep = clamp01((progress - .1) / .42)
      let lead = 0
      for (const ring of rings) {
        const local = easeOutCubic(clamp01((progress - .1 - ring.delay) / .42))
        const fade = smoothstep(0, .12, local) * (1 - smoothstep(.72, 1, local))
        ring.mesh.position.copy(cone.apex).setY(cone.ground + ring.height)
        ring.mesh.scale.set(Math.max(.001, cone.length * local), 1 + 6 * (1 - local), Math.max(.001, cone.length * local))
        ring.mesh.visible = fade > .02
        lead = Math.max(lead, fade)
      }
      frontMaterial.opacity = .9 * lead
      const front = easeOutCubic(sweep)
      if (veil) {
        veil.position.copy(cone.apex)
        veil.scale.set(Math.max(.001, cone.length * front), 1.25 * (1 - .4 * front), Math.max(.001, cone.length * front))
        veilMaterial.opacity = .34 * smoothstep(0, .1, sweep) * (1 - smoothstep(.7, 1, sweep))
        veil.visible = veilMaterial.opacity > .01
      }
      const linger = 1 - smoothstep(.9, 1, progress)
      mist.scale.setScalar(Math.max(.001, cone.length * (.2 + .8 * front)))
      mistMaterial.opacity = (.4 * smoothstep(0, .2, sweep) * (1 - .55 * smoothstep(.55, .85, progress))) * linger
      mist.visible = mistMaterial.opacity > .01
      shardMaterial.opacity = .92 * linger
      shardCells.forEach((cell, index) => {
        const distance = Math.hypot(cell.x + .5 - cone.apex.x, cell.y + .5 - cone.apex.z) / cone.length
        const frozen = smoothstep(distance - .04, distance + .08, front) * linger
        if (frozen <= .02) { frost.hide(index); return }
        pointA.set(cell.x + .5, terrainHeightAt(map, cell.x, cell.y) + .03, cell.y + .5)
        frost.place(index, pointA, .5, 1, .5, frozen * .6)
      })
      spikes.forEach((spike, index) => {
        const born = .1 + .42 * (1 - (1 - clamp01(spike.distance)) ** (1 / 3)) + .02
        const grow = easeOutBack(clamp01((progress - born) / .09))
        const melt = 1 - .45 * smoothstep(.84, 1, progress)
        if (progress <= born) { shards.hide(index); return }
        pointB.lerpVectors(spike.base, spike.tip, Math.max(.02, grow * melt))
        shards.stretch(index, spike.base, pointB, spike.width * (1 - .3 * smoothstep(.84, 1, progress)), 1)
      })
      for (let index = 0; index < flakes.mesh.count; index += 1) {
        const born = .12 + noise(index * 2.9) * .5
        const age = clamp01((progress - born) / .34)
        if (age <= 0 || age >= 1) { flakes.hide(index); continue }
        const radius = clamp01(.1 + noise(index * 6.3) * .5 + age * .42)
        conePoint(cone, radius, signed(index * 3.7) * .9, 1.15 - age * (.9 + noise(index) * .2), pointA)
        pointA.addScaledVector(cone.side, Math.sin(age * 9 + index) * .07)
        flakes.place(index, pointA, .022, undefined, undefined, Math.sin(Math.PI * age) ** .5)
      }
      shards.commit(); frost.commit(); flakes.commit()
      const chill = Math.max(lead, .5 * inhale)
      if (chill > .04) lights.add(conePoint(cone, Math.max(.15, front * .8), 0, .8, lightPoint), '#9fe2ff', 2.4 * chill, cone.length + 1.5)
      else if (linger > .05 && progress > .5) lights.add(conePoint(cone, .55, 0, .6, lightPoint), '#9fe2ff', .9 * linger, cone.length + 1)
    },
    dispose() { dispose(group) },
  }
}

// ---------------------------------------------------------------------------
// Лечение ран
// ---------------------------------------------------------------------------

function createCureWounds(cue: ChannelCue, actors: readonly Actor[], map: TacticalMap): Effect | null {
  if (cue.channelType !== 'healing') return null
  const caster = actorFor(actors, cue.actorId)
  const targetActor = actorFor(actors, cue.targetId ?? cue.actorId)
  if (cue.targetId && !visible(map, targetActor)) return null
  const target = cue.position ?? targetActor
  if (!target || !visible(map, target)) return null
  const detail = detailOf(cue)
  const { track, material, dispose } = resources()
  const group = new THREE.Group()
  const lights = effectLightRig(group, detail)
  const actor = cue.position ? null : targetActor
  const feet = visualPoint(map, target, actor, .04)
  const chest = feet.clone().setY(feet.y + .82)
  const touching = caster && caster.id !== targetActor?.id && visible(map, caster) && visiblePath(map, caster, target)
  const palm = touching ? visualPoint(map, caster, caster, .95) : null
  if (palm) palm.lerp(chest, .22)
  const segments = byDetail(detail, 22, 16, 10)
  const ringMaterial = material(additive(glow('#9dffc0', 1.9), .9))
  const columnMaterial = material(additive(glow('#bfffd0', 1.1), .5, { vertexColors: true, side: THREE.DoubleSide }))
  const heartMaterial = material(additive(glow('#fff6cf', 2.8), .9))
  const moteMaterial = material(additive(glow('#fff2b8', 2.8), 1))
  const leafMaterial = material(additive(glow('#8dffb4', 2.1), 1))
  const streamMaterial = material(additive(glow('#ffe9a0', 2.2), .8))
  const ring = new THREE.Mesh(track(new THREE.TorusGeometry(1, .022, 6, segments * 2)), ringMaterial)
  ring.rotation.x = -Math.PI / 2
  const pulse = new THREE.Mesh(ring.geometry, ringMaterial)
  pulse.rotation.x = -Math.PI / 2
  const column = new THREE.Mesh(track(columnGeometry(.5, .34, 2, segments)), columnMaterial)
  column.position.copy(feet)
  const heart = new THREE.Mesh(track(new THREE.SphereGeometry(1, byDetail(detail, 12, 9, 7), 6)), heartMaterial)
  heart.position.copy(chest)
  const hand = palm ? new THREE.Mesh(heart.geometry, heartMaterial) : null
  if (hand && palm) hand.position.copy(palm)
  group.add(ring, pulse, column, heart)
  if (hand) group.add(hand)
  const mote = track(new THREE.SphereGeometry(1, 6, 4))
  const strands = byDetail(detail, 2, 2, 1)
  const perStrand = byDetail(detail, 11, 7, 4)
  const spiral = batch(group, mote, moteMaterial, strands * perStrand)
  const leaves = batch(group, mote, leafMaterial, strands * perStrand)
  const stream = batch(group, mote, moteMaterial, palm ? byDetail(detail, 10, 6, 3) : 1)
  const thread = batch(group, track(rodGeometry(1, 5)), streamMaterial, palm ? 6 : 1)
  const flowPoint = (t: number, target3: THREE.Vector3) => {
    target3.lerpVectors(palm ?? chest, chest, t)
    target3.y += Math.sin(Math.PI * t) * .16
    return target3
  }

  return {
    group,
    update(progressValue) {
      const progress = clamp01(progressValue)
      lights.clear()
      group.visible = progress > 0 && progress < 1
      // Ладонь загорается, свет перетекает в цель; у сердца вспышка, от неё по
      // телу вверх идут две спирали, у ног расходится кольцо.
      const gather = smoothstep(0, .1, progress) * (1 - smoothstep(.36, .5, progress))
      const flow = clamp01((progress - .08) / .34)
      const bloom = smoothstep(.34, .5, progress)
      const settle = 1 - smoothstep(.86, 1, progress)
      if (hand) {
        hand.scale.setScalar(Math.max(.001, .06 + .09 * gather))
        hand.visible = gather > .03
      }
      const beat = Math.exp(-(((progress - .56) / .09) ** 2))
      heart.scale.setScalar(Math.max(.001, .07 * bloom + .2 * beat))
      heartMaterial.opacity = .9 * Math.max(gather, beat, .35 * bloom * settle)
      heart.visible = (bloom > .03 || beat > .03) && settle > .02
      if (palm) {
        for (let index = 0; index < stream.mesh.count; index += 1) {
          const t = flow * 1.5 - index / stream.mesh.count * .5
          if (t <= 0 || t >= 1 || flow >= 1) { stream.hide(index); continue }
          flowPoint(t, pointA)
          pointA.y += Math.sin(t * 9 + index * 2.1) * .035
          stream.place(index, pointA, .03 + .018 * Math.sin(Math.PI * t), undefined, undefined, Math.sin(Math.PI * t) ** .5)
        }
        for (let index = 0; index < thread.mesh.count; index += 1) {
          const head = clamp01(flow * 1.25)
          const a = head * index / thread.mesh.count, b = head * (index + 1) / thread.mesh.count
          const live = gather > .03 && head > 0
          if (!live) { thread.hide(index); continue }
          thread.stretch(index, flowPoint(a, pointA), flowPoint(b, pointB), .011, gather * .8)
        }
        streamMaterial.opacity = .8 * gather
      } else {
        stream.hideAll(); thread.hideAll()
      }
      ring.position.copy(feet)
      ring.scale.setScalar(Math.max(.001, .22 + .34 * easeOutCubic(bloom)))
      pulse.position.copy(feet)
      const wave = clamp01((progress - .52) / .3)
      pulse.scale.setScalar(Math.max(.001, .5 + .75 * easeOutCubic(wave)))
      pulse.visible = wave > 0 && wave < 1
      ringMaterial.opacity = .9 * bloom * settle * (pulse.visible ? .55 + .45 * (1 - wave) : 1)
      ring.visible = bloom > .03 && settle > .02
      columnMaterial.opacity = .5 * bloom * (1 - smoothstep(.7, .92, progress))
      column.scale.set(1, .35 + .65 * easeOutCubic(bloom), 1)
      column.visible = columnMaterial.opacity > .01
      for (let strand = 0; strand < strands; strand += 1) for (let index = 0; index < perStrand; index += 1) {
        const slot = strand * perStrand + index
        // Каждая искра проходит путь от пола до макушки и начинает заново, пока свет не уйдёт.
        const life = (progress - .36) * 1.9 - index / perStrand
        const cycle = life - Math.floor(life)
        if (life <= 0 || bloom <= .03 || settle <= .02 || (progress > .8 && life > 1 && cycle < (progress - .8) * 5)) { spiral.hide(slot); leaves.hide(slot); continue }
        const angle = cycle * Math.PI * 3.2 + strand * Math.PI + index * .12
        const radius = .44 - .12 * cycle
        pointA.set(feet.x + Math.cos(angle) * radius, feet.y + .06 + cycle * 1.75, feet.z + Math.sin(angle) * radius)
        const level = Math.sin(Math.PI * cycle) ** .45 * settle
        spiral.place(slot, pointA, .046 * (1 - .4 * cycle), undefined, undefined, level)
        pointB.set(feet.x + Math.cos(angle - .5) * radius, pointA.y - .09, feet.z + Math.sin(angle - .5) * radius)
        leaves.place(slot, pointB, .03, undefined, undefined, level * .8)
      }
      spiral.commit(); leaves.commit(); stream.commit(); thread.commit()
      if (bloom > .04) lights.add(chest, '#c8ffd4', (1.6 * bloom + 2 * beat) * settle, 3.2)
      if (palm && gather > .05) lights.add(palm, '#ffe9a0', 1.5 * gather, 3)
    },
    dispose() { dispose(group) },
  }
}

// ---------------------------------------------------------------------------
// Волшебная стрела
// ---------------------------------------------------------------------------

function createMagicMissile(cue: ProjectileCue, actors: readonly Actor[], map: TacticalMap): Effect | null {
  const { from: origin, fromActor: source, targets } = projectileEndpoints(cue, actors)
  if (!origin || !visible(map, origin)) return null
  const reachable = targets.filter(({ to, toActor, targetId }) => (!targetId || visible(map, toActor)) && visible(map, to) && visiblePath(map, origin, to))
  if (!reachable.length) return null
  const detail = detailOf(cue)
  const { track, material, dispose } = resources()
  const group = new THREE.Group()
  const lights = effectLightRig(group, detail)
  const hand = visualPoint(map, origin, source, 1.18)
  const volley = projectileVolley(cue.projectileCount, reachable.length, byDetail(detail, 8, 5, 3))
  const count = volley.length
  group.userData.projectiles = count
  const tailPieces = byDetail(detail, 9, 6, 3)
  const coreMaterial = material(additive(glow('#f4f1ff', 3.4), 1))
  const haloMaterial = material(additive(glow('#8f8cff', 1.5), .6))
  const tailMaterial = material(additive(glow('#a9a4ff', 1.9), .9))
  const burstMaterial = material(additive(glow('#d9d4ff', 2.6), .95))
  const ringMaterial = material(additive(glow('#b4aeff', 2), .9))
  const dustMaterial = material(additive(glow('#e6e2ff', 2.6), 1))
  const dartGeometry = track(new THREE.OctahedronGeometry(1, 0))
  dartGeometry.translate(0, .5, 0)
  const darts = batch(group, dartGeometry, coreMaterial, count)
  const halos = batch(group, track(new THREE.SphereGeometry(1, byDetail(detail, 10, 8, 6), 6)), haloMaterial, count)
  const tails = batch(group, track(rodGeometry(1, 5)), tailMaterial, count * tailPieces)
  const rays = batch(group, track(rodGeometry(1, 4)), burstMaterial, count * 4)
  const dust = batch(group, halos.mesh.geometry, dustMaterial, count * byDetail(detail, 5, 3, 1))
  const ringGeometry = track(new THREE.TorusGeometry(1, .05, 5, byDetail(detail, 22, 14, 10)))
  const entries = volley.map(({ target }, index) => {
    const endpoint = reachable[target]
    const to = visualPoint(map, endpoint.to, endpoint.toActor, .78)
    const outcome = endpoint.targetId ? cue.targetOutcomes?.[endpoint.targetId] : undefined
    const miss = outcome === 'miss' || outcome === 'blocked'
    const confirmed = !!endpoint.toActor && targetOutcomeIsConfirmed(cue, endpoint.targetId)
    const flat = new THREE.Vector3(to.x - hand.x, 0, to.z - hand.z)
    const forward = flat.lengthSq() > 1e-8 ? flat.clone().normalize() : new THREE.Vector3(1, 0, 0)
    const side = new THREE.Vector3(forward.z, 0, -forward.x)
    const lane = count === 1 ? 0 : index / (count - 1) * 2 - 1
    // Промах проходит мимо цели и гаснет за ней.
    const end = miss ? to.clone().addScaledVector(forward, 1.1).addScaledVector(side, (index % 2 ? -1 : 1) * .5) : to
    const ring = new THREE.Mesh(ringGeometry, ringMaterial)
    ring.position.copy(to)
    ring.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), forward)
    ring.visible = false
    group.add(ring)
    return {
      to, end, forward, side, lane, miss, confirmed, ring,
      launch: .04 + index * (.2 / Math.max(1, count)),
      arrival: .46 + index * (.26 / Math.max(1, count)),
      bow: .9 * lane * Math.min(1.4, flat.length() * .22) + (count === 1 ? .3 : 0),
      arc: .35 + .28 * Math.abs(lane) + .18 * noise(index * 3.3),
      seed: noise(index * 7.7) * 6.28,
    }
  })
  type Entry = typeof entries[number]
  const orbit = (entry: Entry, index: number, progress: number, target: THREE.Vector3) => {
    const angle = progress * 26 + index * Math.PI * 2 / count
    return target.set(hand.x + Math.cos(angle) * .24, hand.y + .1 + Math.sin(angle * 1.7) * .05, hand.z + Math.sin(angle) * .24)
  }
  const flight = (entry: Entry, index: number, t: number, target: THREE.Vector3) => {
    const eased = t * (.62 + .38 * t)
    orbit(entry, index, entry.launch, target).lerp(entry.end, eased)
    const swell = Math.sin(Math.PI * t)
    target.y += swell * entry.arc
    target.addScaledVector(entry.side, swell * entry.bow + Math.sin(t * Math.PI * 3 + entry.seed) * .09 * swell)
    return target
  }
  const dustPer = dust.mesh.count / count

  return {
    group,
    update(progressValue) {
      const progress = clamp01(progressValue)
      lights.clear()
      group.visible = progress > 0 && progress < 1
      let lightAt: THREE.Vector3 | null = null
      let lightLevel = 0
      entries.forEach((entry, index) => {
        const waiting = progress < entry.launch
        const t = clamp01((progress - entry.launch) / (entry.arrival - entry.launch))
        const flying = !waiting && t < 1
        // До пуска стрела кружит у поднятой руки, разгораясь.
        if (waiting) {
          const ready = smoothstep(0, .06, progress)
          orbit(entry, index, progress, pointA)
          halos.place(index, pointA, .07 * ready)
          darts.place(index, pointA, .032 * ready, .09 * ready, .032 * ready)
          if (ready > lightLevel * .6) { lightLevel = Math.max(lightLevel, .5 * ready); lightAt = pointC.copy(hand) }
        } else if (flying) {
          const fade = entry.miss ? 1 - smoothstep(.75, 1, t) : 1
          flight(entry, index, t, pointA)
          flight(entry, index, Math.min(1, t + .03), pointB)
          darts.stretch(index, pointA, pointB.sub(pointA).normalize().multiplyScalar(.36).add(pointA), .07, fade)
          halos.place(index, pointA, .15 * fade, undefined, undefined, fade)
          if (fade > lightLevel) { lightLevel = fade; lightAt = pointC.copy(pointA) }
        } else { darts.hide(index); halos.hide(index) }
        // След: звенья по пройденному пути, сужаются и гаснут к хвосту.
        for (let piece = 0; piece < tailPieces; piece += 1) {
          const slot = index * tailPieces + piece
          const span = .42 / tailPieces
          const head = t - piece * span
          const trailFade = flying ? 1 : 1 - clamp01((progress - entry.arrival) / .2)
          if (waiting || head <= 0 || trailFade <= .02) { tails.hide(slot); continue }
          const level = (1 - piece / tailPieces) ** 1.3 * trailFade * (entry.miss ? 1 - smoothstep(.75, 1, t) : 1)
          flight(entry, index, clamp01(head), pointA)
          flight(entry, index, clamp01(head - span), pointB)
          tails.stretch(slot, pointB, pointA, .045 * (1 - piece / tailPieces * .75), level)
        }
        // Попадание: звезда из четырёх лучей и кольцо навстречу удару — только по известному исходу.
        const hit = clamp01((progress - entry.arrival) / .2)
        const struck = !waiting && t >= 1 && !entry.miss && hit < 1
        for (let ray = 0; ray < 4; ray += 1) {
          const slot = index * 4 + ray
          if (!struck) { rays.hide(slot); continue }
          const angle = ray * Math.PI / 2 + entry.seed
          pointB.copy(entry.to).addScaledVector(entry.side, Math.cos(angle) * (.2 + .5 * easeOutCubic(hit))).setY(entry.to.y + Math.sin(angle) * (.2 + .5 * easeOutCubic(hit)))
          pointA.copy(entry.to).lerp(pointB, .25 + .5 * hit)
          rays.stretch(slot, pointA, pointB, (entry.confirmed ? .03 : .018) * (1 - hit), 1 - hit)
        }
        entry.ring.scale.setScalar(Math.max(.001, (entry.confirmed ? 1 : .55) * (.12 + .42 * easeOutCubic(hit))))
        entry.ring.visible = struck && hit > 0
        if (struck && entry.confirmed && 1 - hit > lightLevel) { lightLevel = 1 - hit; lightAt = pointC.copy(entry.to) }
        // Остаток: пыль чар медленно поднимается над местом удара.
        for (let grain = 0; grain < dustPer; grain += 1) {
          const slot = index * dustPer + grain
          const age = clamp01((progress - entry.arrival - grain * .012) / .5)
          if (waiting || entry.miss || age <= 0 || age >= 1) { dust.hide(slot); continue }
          const angle = entry.seed + grain * 2.4
          pointA.copy(entry.to).addScaledVector(entry.side, Math.cos(angle) * (.12 + .3 * age)).addScaledVector(entry.forward, Math.sin(angle) * (.12 + .3 * age))
          pointA.y += -.1 + age * .5
          dust.place(slot, pointA, .034 * (1 - .5 * age), undefined, undefined, Math.sin(Math.PI * age) ** .5 * (entry.confirmed ? 1 : .5))
        }
      })
      const lastArrival = entries[entries.length - 1].arrival
      ringMaterial.opacity = .9 * (1 - smoothstep(lastArrival + .08, lastArrival + .22, progress))
      darts.commit(); halos.commit(); tails.commit(); rays.commit(); dust.commit()
      if (lightAt) lights.add(lightAt, '#9aa0ff', 2.2 * lightLevel, 3.5)
    },
    dispose() { dispose(group) },
  }
}

/** Образцовый эффект заклинания или `null`, если такт ему не подходит. */
export function createShowcaseSpellEffect3D(cue: CombatAnimationCue, actors: readonly Actor[], map: TacticalMap): Effect | null {
  if (!('spellId' in cue)) return null
  const spellId = spellIdFromEffect(cue.spellId)
  if (SHOWCASE_SPELLS[spellId] !== cue.kind) return null
  const effect = cue.kind === 'burst'
    ? spellId === 'lightning-bolt' ? createLightningBolt(cue, actors, map)
      : spellId === 'burning-hands' ? createBurningHands(cue, actors, map)
        : spellId === 'cone-of-cold' ? createConeOfCold(cue, actors, map) : null
    : cue.kind === 'channel' ? createCureWounds(cue, actors, map)
      : cue.kind === 'projectile' ? createMagicMissile(cue, actors, map) : null
  if (effect) effect.group.userData.showcase = spellId
  return effect
}
