import * as THREE from 'three'
import { effectLightRig, visualPoint } from './board3d-spell-effects'
import { mistPhase, mistPixels, mistTraceVisible, sampleMist } from './spell-mist'
import { revealedAt } from './tactical-map-client'
import { actorFor, additive, batch, byDetail, clamp01, detailOf, noise, resources, smoothstep,
  UP, visible, type Actor, type ChannelCue, type Effect } from './spell-showcase-kit'
import { radiance } from './spell-showcase-radiance'
import type { TacticalMap } from './types'

const TAU = Math.PI * 2

/** У витка широкое полупрозрачное полотно и узкий серебряный гребень.
 * К верхнему концу виток сужается, отрываясь от фигуры. */
function spiral(steps: number) {
  const positions: number[] = [], colors: number[] = [], indices: number[] = []
  const bands = [-1, -.36, -.095, 0, .065, .33, .85]
  const power = [0, .06, .33, 1, .52, .12, 0]
  for (let i = 0; i <= steps; i++) {
    const u = i / steps
    const angle = u * TAU * .79
    const fade = Math.sin(Math.PI * u) ** .64
    const r = 1.08 - .49 * Math.sin(Math.PI * u) + .08 * Math.sin(angle * 2)
    for (let j = 0; j < bands.length; j++) {
      const across = bands[j] * fade
      const radius = r + .31 * across
      positions.push(radius * Math.cos(angle), .035 + .92 * u + .19 * across, radius * Math.sin(angle))
      const shine = power[j]
      colors.push(.02 + .63 * shine, .46 + .54 * shine, 1, fade * shine)
      if (i && j) {
        const n = i * bands.length + j, prev = n - bands.length
        indices.push(prev - 1, n - 1, n, prev - 1, n, prev)
      }
    }
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 4))
  geometry.setIndex(indices)
  return geometry
}

/** Вплотную к туману войны вихрь остаётся над открытыми клетками. */
function mistScale(map: TacticalMap, p: THREE.Vector3) {
  let room = 1.7
  for (let z = Math.floor(p.z) - 2; z <= Math.floor(p.z) + 2; z++) {
    for (let x = Math.floor(p.x) - 2; x <= Math.floor(p.x) + 2; x++) {
      if (revealedAt(map, x, z)) continue
      room = Math.min(room, Math.hypot(Math.max(0, x - p.x, p.x - x - 1), Math.max(0, z - p.z, p.z - z - 1)))
    }
  }
  return room / 1.7
}

export function createMistyStep(cue: ChannelCue, actors: readonly Actor[], map: TacticalMap): Effect | null {
  if (cue.channelType !== 'teleport') return null
  const actor = actorFor(actors, cue.actorId)
  const destination = cue.position ?? actor
  if (!destination || !visible(map, destination) || (cue.from && !visible(map, cue.from))) return null
  const detail = detailOf(cue)
  const still = cue.motion === 'reduced'
  const from = cue.from && !still ? visualPoint(map, cue.from, actor, .04) : null
  const to = visualPoint(map, destination, actor, .04)
  const across = !!from && !!cue.from && from.distanceToSquared(to) > .25 && mistTraceVisible(map, cue.from, destination)
  const group = new THREE.Group()
  group.userData.departs = !!from
  group.userData.astohanPrimary = !still
  const lights = effectLightRig(group, detail)
  const rig = resources()
  const volume = byDetail(detail, 16, 11, 6)
  const grains = byDetail(detail, 27, 16, 8)
  const drift = across ? byDetail(detail, 38, 22, 10) : 0
  const clouds = radiance(group, rig, volume * 2, '#9ccaff', byDetail(detail, .124, .165, .22), mistPixels())
  const halo = radiance(group, rig, 2, '#47adff', .39)
  // Рассеянный свет на камне лежит в плоскости пола. Объёмный ореол
  // при пересечении с полом оставлял в центре резкий диагональный срез.
  const pool = rig.track(new THREE.RingGeometry(0, 1, byDetail(detail, 28, 20, 12), 6).rotateX(-Math.PI / 2))
  const points = pool.attributes.position
  const colors = new Float32Array(points.count * 4).fill(1)
  for (let i = 0; i < points.count; i++) {
    colors[4 * i + 3] = 1 - smoothstep(.08, 1, Math.hypot(points.getX(i), points.getZ(i)))
  }
  pool.setAttribute('color', new THREE.BufferAttribute(colors, 4))
  const floor = batch(group, pool, rig.material(additive('#479cff', .52, { vertexColors: true })), 2)
  const silk = batch(group, rig.track(spiral(byDetail(detail, 42, 30, 18))), rig.material(additive('#e6ffff', .91, {
    vertexColors: true, side: THREE.DoubleSide, forceSinglePass: true,
  })), 6)
  const sparks = batch(group, rig.track(new THREE.OctahedronGeometry()),
    rig.material(additive('#cefbff', .95)), grains * 2 + drift)
  const seeds = Array.from({ length: Math.max(grains, drift) }, (_, k) => ({
    angle: k * 2.4 + noise(k * 3.9) * .54, size: noise(k * 4.7), speed: noise(k * 6.7), lift: noise(k * 2.2),
  }))
  const phase = mistPhase(), at = new THREE.Vector3(), turn = new THREE.Quaternion()
  const forward = new THREE.Vector3()
  if (across && from) forward.subVectors(to, from).setY(0).normalize()
  const sourceScale = from ? mistScale(map, from) : 1
  const targetScale = mistScale(map, to)
  const side = (origin: THREE.Vector3, index: number, t: number, scale: number) => {
    const arrival = index === 1
    const { strength, flash, twist, radius, height, scatter } = sampleMist(phase, t, arrival, !!from)
    if (strength < .006) return
    // У ног вихрь широкий, у груди собирается в плотную колонну.
    // Выходящий поток ещё немного закручивается после появления героя.
    const pale = strength * strength
    for (let k = 0; k < volume; k++) {
      const s = seeds[k]
      const h = (k + .5) / volume
      const spin = s.angle + twist * (.72 + .26 * s.speed) - h * 2.1
      const spread = radius * (.53 + .44 * s.speed) * scale
      at.set(origin.x + Math.cos(spin) * spread, origin.y + .08 + height * h, origin.z + Math.sin(spin) * spread)
      at.addScaledVector(forward, scale * (arrival ? -.25 * (1 - smoothstep(.44, .6, t)) : .32 * scatter))
      const r = (.43 + .26 * s.size + .16 * flash) * (.66 + .34 * strength)
      turn.setFromAxisAngle(UP, spin + t * 1.6)
      clouds.place(index * volume + k, at, r * scale, r * (.52 + .56 * h), r * scale, pale * (.46 + .5 * s.lift), turn)
    }
    const shine = strength * (.37 + .48 * flash)
    floor.place(index, origin, 1.02 * scale, 1, 1.02 * scale, shine)
    at.copy(origin).setY(origin.y + .38 * height + .07)
    halo.place(index, at, .84 * scale, .45 + .62 * flash, .84 * scale, flash * .52)
    if (!still) lights.add(at, '#73d9ff', (.82 * strength + 1.68 * flash) * scale, 3.3)
    for (let k = 0; k < 3; k++) {
      const foot = k === 2
      const span = (foot ? .78 + .31 * scatter : radius * (1.24 - .29 * k)) * scale
      turn.setFromAxisAngle(UP, twist + k * 3.06 + (foot ? t * 4 : 0))
      silk.place(index * 3 + k, origin, span, foot ? .08 : height * (.98 - .26 * k), span, pale * (foot ? .62 : .9), turn)
    }
    for (let k = 0; k < grains; k++) {
      const s = seeds[k]
      const a = s.angle + twist * .63
      const reach = (radius + .5 * s.speed) * scale
      const size = (.007 + .019 * s.size) * strength * (.72 + .28 * Math.sin(t * 34 + a))
      at.set(origin.x + Math.cos(a) * reach, origin.y + .06 + (height + .48) * s.lift, origin.z + Math.sin(a) * reach)
      sparks.place(index * grains + k, at, size, size * (1.4 + 2.1 * flash), size, pale)
    }
  }
  return {
    group,
    update(progress) {
      const t = still ? .73 : clamp01(progress)
      lights.clear()
      group.visible = t > 0 && t < 1
      clouds.hideAll(); halo.hideAll(); floor.hideAll(); silk.hideAll(); sparks.hideAll()
      if (from) side(from, 0, t, sourceScale)
      side(to, 1, t, targetScale)
      // Краткий след направления только между исчезновением и возвращением.
      // Каждая искра вспыхивает на своём месте, фигура по пути не движется.
      if (from && across && t > .4 && t < .6) {
        const wave = (t - .4) / .2
        turn.setFromUnitVectors(UP, forward)
        for (let k = 0; k < drift; k++) {
          const s = seeds[k]
          const u = (k + .04 + .92 * s.speed) / drift
          const age = clamp01((wave - .56 * u) / .44)
          if (age <= 0 || age >= 1) continue
          at.lerpVectors(from, to, u)
          at.y += .53 + .39 * Math.sin(Math.PI * u) + .3 * s.lift + .16 * Math.sin(u * TAU * 2 + age) - .1 * age
          if (!revealedAt(map, Math.floor(at.x), Math.floor(at.z))) continue
          const size = (.02 + .021 * s.size) * Math.sin(age * Math.PI)
          sparks.place(grains * 2 + k, at, size, size * (1.7 + 4 * s.speed), size, .94, turn)
        }
      }
      clouds.commit(); halo.commit(); floor.commit(); silk.commit(); sparks.commit()
    },
    dispose() { rig.dispose(group) },
  }
}
