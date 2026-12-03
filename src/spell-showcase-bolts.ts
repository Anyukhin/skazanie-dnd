/**
 * Образцовые 3D-эффекты: снаряды, лучи и удары по цели.
 * Приём и правила — `src/spell-showcase-kit.ts`, образцы — `src/spell-showcase-3d.ts`.
 * Заклинания пачки: fire-bolt, guiding-bolt, eldritch-blast, scorching-ray, sacred-flame, spiritual-weapon, misty-step, healing-word.
 *
 * Чем различаются (форма и движение, а не цвет):
 * - «Огненный снаряд» — один плотный сгусток по дуге с рваным хвостом языков,
 *   искрами и дымком; на цели пламя взбегает вверх, на полу тлеет точка;
 * - «Направляющий снаряд» — комета света по прямой, звезда удара и сияющая
 *   метка на цели (кольцо и звезда над головой), которая держится до конца.
 *
 * Исход цели — только из такта: попадание по известному исходу, промах
 * проходит мимо, неизвестный исход рисуется сдержанно, без метки и света удара.
 */

import * as THREE from 'three'
import { effectLightRig, visiblePath, visualPoint } from './board3d-spell-effects'
import { terrainHeightAt } from './board3d-terrain'
import { projectileEndpoints } from './spell-effects'
import {
  clamp01, smoothstep, easeOutCubic, noise, signed, pointA, pointB, pointC, glow, additive, resources, batch, rodGeometry, softDiscGeometry, flameGeometry,
  visible, detailOf, byDetail, UP,
  type Actor, type Effect, type ProjectileCue, type ShowcaseTable,
} from './spell-showcase-kit'
import type { TacticalMap } from './types'
import type { SpellAnimationCue } from './combat-animation'

type Outcome = 'hit' | 'miss' | 'unknown'

/** Исход цели из такта: попадание и промах только по известному исходу. */
function outcomeOf(cue: SpellAnimationCue, targetId: string | undefined): Outcome {
  const value = targetId ? cue.targetOutcomes?.[targetId] : undefined
  return value === 'hit' || value === 'critical' ? 'hit' : value === 'miss' || value === 'blocked' ? 'miss' : 'unknown'
}

// Свои временные значения кадра: update() не выделяет память.
const pointD = new THREE.Vector3()
const pointE = new THREE.Vector3()
/** Точки света кадра: отдельно от рабочих, чтобы их не перезаписали циклы деталей. */
const lightA = new THREE.Vector3()
const lightB = new THREE.Vector3()
const spin = new THREE.Quaternion()
const euler = new THREE.Euler()

type Shot = {
  /** Точка груди цели. */
  to: THREE.Vector3
  /** Где снаряд заканчивает путь: грудь цели или пол за ней при промахе. */
  end: THREE.Vector3
  /** Пол под целью (или под точкой падения промаха). */
  floor: THREE.Vector3
  forward: THREE.Vector3
  side: THREE.Vector3
  outcome: Outcome
  index: number
}

/**
 * Снаряды к видимым целям: туман и стены — как у прежнего пути
 * (`createProjectile`). Промах уходит за цель и падает на пол.
 */
function projectileShots(cue: ProjectileCue, actors: readonly Actor[], map: TacticalMap, maximum: number, handHeight: number) {
  const { from: origin, fromActor: source, targets } = projectileEndpoints(cue, actors)
  if (!origin || !visible(map, origin)) return null
  const reachable = targets.filter(({ to, toActor, targetId }) => (!targetId || visible(map, toActor)) && visible(map, to) && visiblePath(map, origin, to))
  if (!reachable.length) return null
  const hand = visualPoint(map, origin, source, handHeight)
  const shots = reachable.slice(0, Math.max(1, maximum)).map(({ to: point, toActor, targetId }, index): Shot => {
    const to = visualPoint(map, point, toActor, .8)
    const outcome = toActor ? outcomeOf(cue, targetId) : 'unknown'
    const flat = new THREE.Vector3(to.x - hand.x, 0, to.z - hand.z)
    const forward = flat.lengthSq() > 1e-8 ? flat.normalize() : new THREE.Vector3(1, 0, 0)
    const side = new THREE.Vector3(forward.z, 0, -forward.x)
    const floor = visualPoint(map, point, toActor, .03)
    let end = to
    if (outcome === 'miss') {
      end = to.clone().addScaledVector(forward, 1.25).addScaledVector(side, index % 2 ? -.4 : .4)
      end.y = terrainHeightAt(map, Math.floor(end.x), Math.floor(end.z)) + .06
      floor.set(end.x, end.y - .03, end.z)
    }
    return { to, end, floor, forward, side, outcome, index }
  })
  return { hand, shots }
}

// ---------------------------------------------------------------------------
// Огненный снаряд
// ---------------------------------------------------------------------------

function createFireBolt(cue: ProjectileCue, actors: readonly Actor[], map: TacticalMap): Effect | null {
  const detail = detailOf(cue)
  const found = projectileShots(cue, actors, map, byDetail(detail, 4, 3, 2), 1.02)
  if (!found) return null
  const { hand, shots } = found
  const { track, material, dispose } = resources()
  const group = new THREE.Group()
  const lights = effectLightRig(group, detail)
  const count = shots.length
  group.userData.projectiles = count
  const tongues = byDetail(detail, 6, 4, 2)
  const blazePer = byDetail(detail, 11, 6, 3)
  const sparkCount = byDetail(detail, 30, 16, 6)
  const smokeCount = byDetail(detail, 14, 8, 3)

  const coreMaterial = material(additive(glow('#fff1cf', 2.2), .95))
  const bodyMaterial = material(additive(glow('#ff9a3a', 1.3), .55))
  const outerMaterial = material(additive(glow('#ff4a16', 1.05), .3))
  const tongueMaterial = material(additive(glow('#ff7a26', 1.25), .55, { vertexColors: true }))
  const blazeMaterial = material(additive(glow('#ff5a1c', 1.1), .45, { vertexColors: true, side: THREE.DoubleSide }))
  const blazeCoreMaterial = material(additive(glow('#ffc070', 1.15), .4, { vertexColors: true, side: THREE.DoubleSide }))
  const sparkMaterial = material(additive(glow('#ffc068', 2.4), 1))
  const scorchMaterial = material(additive(glow('#ff6a20', 1.4), .85, { vertexColors: true }))
  const smokeMaterial = material(new THREE.MeshBasicMaterial({ color: '#8f857c', transparent: true, opacity: .42, depthWrite: false }))
  const ball = track(new THREE.SphereGeometry(1, byDetail(detail, 12, 9, 7), 7))
  const flame = track(flameGeometry(byDetail(detail, 9, 7, 6)))
  const core = batch(group, ball, coreMaterial, count)
  const body = batch(group, ball, bodyMaterial, count)
  const outer = batch(group, ball, outerMaterial, count)
  const tail = batch(group, flame, tongueMaterial, count * tongues)
  const blaze = batch(group, flame, blazeMaterial, count * blazePer)
  const blazeCore = batch(group, flame, blazeCoreMaterial, count * blazePer)
  const sparks = batch(group, track(new THREE.SphereGeometry(1, 5, 4)), sparkMaterial, sparkCount)
  const smoke = batch(group, track(new THREE.IcosahedronGeometry(1, 1)), smokeMaterial, smokeCount)
  const scorch = batch(group, track(softDiscGeometry(byDetail(detail, 14, 10, 8))), scorchMaterial, count * 2)
  // Тление: несколько низких язычков над точкой на полу.
  const lickPer = byDetail(detail, 3, 2, 1)
  const licks = batch(group, flame, tongueMaterial, count * lickPer)

  const entries = shots.map((shot) => ({
    ...shot,
    launch: .05 + shot.index * .05,
    arrival: .45 + shot.index * .05,
    arc: shot.outcome === 'miss' ? .2 : .34,
    seed: noise(shot.index * 7.3 + 1) * 40,
    // Тлеющая точка — на полу перед целью (со стороны заклинателя), фигурка её не закрывает.
    ember: shot.outcome === 'miss' ? shot.floor.clone() : shot.floor.clone().addScaledVector(shot.forward, -.36).addScaledVector(shot.side, .08),
    // Пламя по цели: попадание — во весь рост, неизвестный исход — сдержанно.
    height: shot.outcome === 'hit' ? 1 : shot.outcome === 'unknown' ? .62 : .35,
  }))
  type Entry = typeof entries[number]
  /** Путь сгустка: ускоряется к цели, лёгкая дуга вверх. */
  const path = (entry: Entry, t: number, target: THREE.Vector3) => {
    const u = clamp01(t)
    const eased = u * (.75 + .25 * u)
    target.lerpVectors(hand, entry.end, eased)
    target.y += Math.sin(Math.PI * eased) * entry.arc
    return target
  }

  return {
    group,
    update(progressValue) {
      const progress = clamp01(progressValue)
      lights.clear()
      group.visible = progress > 0 && progress < 1
      const flickerBucket = Math.floor(progress * 38)
      let flightLight = 0
      let impactLight = 0
      let impactAt: THREE.Vector3 | null = null
      entries.forEach((entry, index) => {
        const t = (progress - entry.launch) / (entry.arrival - entry.launch)
        const flying = t > 0 && t < 1
        // Замах: сгусток набухает в руке.
        const charge = t <= 0 ? smoothstep(0, entry.launch, progress) : 0
        if (charge > .02) {
          pointA.copy(hand).addScaledVector(entry.forward, .18)
          const swell = .4 + .6 * charge
          core.place(index, pointA, .045 * swell)
          body.place(index, pointA, .09 * swell)
          outer.place(index, pointA, .15 * swell, undefined, undefined, charge)
        } else if (flying) {
          path(entry, t, pointA)
          const pulse = 1 + .1 * Math.sin(progress * 70 + entry.seed)
          core.place(index, pointA, .07 * pulse)
          body.place(index, pointA, .12 * pulse)
          outer.place(index, pointA, .2 * pulse)
          flightLight = 1
          lightB.copy(pointA)
        } else { core.hide(index); body.hide(index); outer.hide(index) }
        // Рваный хвост: языки пламени тянутся назад по пути и дёргаются.
        for (let k = 0; k < tongues; k += 1) {
          const slot = index * tongues + k
          if (!flying || t < .04) { tail.hide(slot); continue }
          path(entry, t - k * .016, pointA)
          path(entry, t - .08 - k * .055, pointB)
          const jitter = signed(k * 3.7 + flickerBucket * 1.3 + entry.seed) * (.06 + k * .03)
          pointB.addScaledVector(entry.side, jitter)
          pointB.y += noise(k * 5.1 + flickerBucket * .7) * (.05 + k * .035)
          tail.stretch(slot, pointA, pointB, .11 * (1 - k / tongues * .55), 1 - k / tongues * .5)
        }
        // Удар: пламя взбегает по цели вверх и опадает; промах — всплеск на полу за целью.
        const hit = (progress - entry.arrival) / .42
        for (let k = 0; k < blazePer; k += 1) {
          const slot = index * blazePer + k
          const local = hit - k * .03
          if (local <= 0 || local >= 1) { blaze.hide(slot); blazeCore.hide(slot); continue }
          const rise = easeOutCubic(local / .3) * (1 - smoothstep(.5, 1, local))
          const lick = .8 + .2 * Math.sin(progress * 55 + k * 2.3) + .1 * signed(flickerBucket + k * 3)
          const angle = k / blazePer * Math.PI * 2 + entry.seed
          if (entry.outcome === 'miss') {
            pointA.copy(entry.floor).addScaledVector(entry.side, Math.cos(angle) * .14).addScaledVector(entry.forward, Math.sin(angle) * .14)
            pointB.copy(pointA)
            pointB.y += (.22 + noise(k * 4.1) * .25) * rise * lick
            blaze.stretch(slot, pointA, pointB, .08, rise * .8)
            blazeCore.stretch(slot, pointA, pointC.lerpVectors(pointA, pointB, .6), .04, rise * .8)
            continue
          }
          // Языки стоят кольцом вокруг фигуры: середина остаётся открытой.
          // Каждый язык взбегает вверх и чуть внутрь — к оси фигуры, как пламя по одежде.
          const ring = .27 + .06 * noise(k * 1.3)
          pointA.copy(entry.floor).addScaledVector(entry.side, Math.cos(angle) * ring).addScaledVector(entry.forward, Math.sin(angle) * ring)
          pointA.y += .06 + (noise(k * 2.9) * .45 + .3 * local) * entry.height
          const length = (.5 + noise(k * 4.1) * .55) * rise * lick * entry.height
          pointB.copy(pointA).addScaledVector(entry.side, -Math.cos(angle) * .12 * rise).addScaledVector(entry.forward, -Math.sin(angle) * .12 * rise)
          pointB.y += length
          const width = (.075 + .035 * noise(k)) * (.75 + .25 * entry.height)
          const level = rise * (.6 + .4 * entry.height)
          blaze.stretch(slot, pointA, pointB, width, level)
          // Горячая сердцевина языка: короче и уже, даёт градиент без шейдера.
          blazeCore.stretch(slot, pointA, pointC.lerpVectors(pointA, pointB, .62), width * .45, level)
        }
        const flare = hit > 0 ? Math.exp(-hit * 6) : 0
        if (hit > 0 && flare > .05 && !flying) {
          // Вспышка у груди (у пола при промахе) — тот же сгусток, разлетевшийся и гаснущий.
          pointA.copy(entry.outcome === 'miss' ? entry.floor : entry.to).addScaledVector(entry.forward, entry.outcome === 'miss' ? 0 : -.15)
          if (entry.outcome === 'miss') pointA.y += .1
          const size = entry.outcome === 'hit' ? .3 : .2
          outer.place(index, pointA, size * (.6 + .4 * easeOutCubic(hit * 6)), undefined, undefined, flare)
          body.place(index, pointA, size * .5, undefined, undefined, flare)
          if (entry.outcome === 'hit' && flare > impactLight) { impactLight = flare; impactAt = lightA.copy(pointA) }
        }
        // Тлеющая точка на полу: вспыхивает при ударе и медленно остывает.
        const smoulder = smoothstep(entry.arrival, entry.arrival + .06, progress) * (1 - smoothstep(.92, 1, progress))
        if (smoulder > .02) {
          const shimmer = .7 + .3 * Math.sin(progress * 41 + entry.seed) * Math.sin(progress * 17)
          scorch.place(index * 2, entry.ember, .46, 1, .46, smoulder * (.5 + .4 * Math.exp(-Math.max(0, hit) * 3)) * shimmer)
          scorch.place(index * 2 + 1, pointA.copy(entry.ember).setY(entry.ember.y + .01), .14, 1, .14, smoulder * (.7 + .3 * shimmer))
          if (entry.outcome === 'hit' && impactLight < .3 * smoulder) { impactLight = Math.max(impactLight, .3 * smoulder); impactAt = lightA.copy(entry.ember).setY(entry.ember.y + .35) }
        } else { scorch.hide(index * 2); scorch.hide(index * 2 + 1) }
        for (let k = 0; k < lickPer; k += 1) {
          const slot = index * lickPer + k
          const level = smoulder * smoothstep(entry.arrival + .1, entry.arrival + .2, progress)
          if (level <= .03) { licks.hide(slot); continue }
          const angle = entry.seed + k * 2.1
          pointA.copy(entry.ember).addScaledVector(entry.side, Math.cos(angle) * .08).addScaledVector(entry.forward, Math.sin(angle) * .08)
          const sway = Math.sin(progress * 47 + k * 1.7)
          pointB.copy(pointA).addScaledVector(entry.side, .04 * sway)
          pointB.y += (.16 + .08 * noise(k + flickerBucket * .37)) * level * (.8 + .2 * sway)
          licks.stretch(slot, pointA, pointB, .05, level)
        }
      })
      // Искры: треть сыплется из хвоста в полёте, треть брызжет при ударе,
      // треть медленно поднимается над тлеющей точкой до конца.
      const lead = entries[0]
      const third = Math.floor(sparkCount / 3)
      for (let index = 0; index < sparkCount; index += 1) {
        const entry = entries[index % entries.length]
        if (index < third) {
          const born = entry.launch + (entry.arrival - entry.launch) * ((index + .5) / third)
          const age = (progress - born) / .2
          if (age <= 0 || age >= 1) { sparks.hide(index); continue }
          path(entry, (born - entry.launch) / (entry.arrival - entry.launch), pointA)
          pointA.addScaledVector(entry.side, signed(index * 2.3) * .2 * age)
          pointA.y += .1 * age - .45 * age * age
          sparks.place(index, pointA, .022 * (1 - .5 * age), undefined, undefined, 1 - age)
        } else if (index < third * 2) {
          const age = (progress - entry.arrival - noise(index * 1.7) * .05) / .3
          if (age <= 0 || age >= 1) { sparks.hide(index); continue }
          const angle = noise(index * 3.1) * Math.PI * 2
          const speed = .45 + noise(index * 5.3) * .5
          pointA.copy(entry.outcome === 'miss' ? entry.floor : entry.to)
          pointA.addScaledVector(entry.side, Math.cos(angle) * speed * age).addScaledVector(entry.forward, (Math.sin(angle) * .5 - .4) * speed * age)
          pointA.y += (.5 + noise(index) * .4) * age - 1 * age * age
          sparks.place(index, pointA, .024 * (1 - .5 * age), undefined, undefined, Math.sin(Math.PI * age) ** .4)
        } else {
          const born = entry.arrival + .1 + noise(index * 2.7) * .3
          const age = (progress - born) / .32
          if (age <= 0 || age >= 1 || progress > .985) { sparks.hide(index); continue }
          pointA.copy(entry.ember).addScaledVector(entry.side, signed(index * 4.1) * .16 + Math.sin(age * 5 + index) * .05)
          pointA.y += .05 + age * (.5 + noise(index) * .35)
          sparks.place(index, pointA, .018, undefined, undefined, Math.sin(Math.PI * age) ** .6)
        }
      }
      // Дымок: в полёте — за сгустком, после удара — над тлеющей точкой.
      const trailPuffs = Math.ceil(smokeCount / 2)
      for (let index = 0; index < smokeCount; index += 1) {
        const entry = entries[index % entries.length]
        const trailing = index < trailPuffs
        const born = trailing
          ? entry.launch + (entry.arrival - entry.launch) * ((index + .3) / trailPuffs)
          : entry.arrival + .06 + (index - trailPuffs) / Math.max(1, smokeCount - trailPuffs) * .3
        const age = (progress - born) / (trailing ? .3 : .38)
        if (age <= 0 || age >= 1 || progress > .985) { smoke.hide(index); continue }
        if (trailing) path(entry, (born - entry.launch) / (entry.arrival - entry.launch), pointA)
        else pointA.copy(entry.ember).addScaledVector(entry.side, signed(index * 1.9) * .1)
        pointA.y += age * (trailing ? .3 : .85)
        pointA.addScaledVector(entry.side, Math.sin(age * 4 + index) * .07)
        const size = (trailing ? .06 : .08) + age * (trailing ? .1 : .18)
        smoke.place(index, pointA, size * Math.sin(Math.PI * Math.min(1, age * 1.15)) ** .5)
      }
      core.commit(); body.commit(); outer.commit(); tail.commit(); blaze.commit(); blazeCore.commit(); sparks.commit(); smoke.commit(); scorch.commit(); licks.commit()
      if (flightLight > 0) lights.add(lightB, '#ff8a3a', 2.4, 4)
      else if (progress < lead.launch) lights.add(hand, '#ff8a3a', 1.6 * smoothstep(0, lead.launch, progress), 3)
      if (impactAt && impactLight > .03) lights.add(impactAt, '#ff8a3a', 3.2 * impactLight, 4.5)
    },
    dispose() { dispose(group) },
  }
}

// ---------------------------------------------------------------------------
// Направляющий снаряд
// ---------------------------------------------------------------------------

function createGuidingBolt(cue: ProjectileCue, actors: readonly Actor[], map: TacticalMap): Effect | null {
  const detail = detailOf(cue)
  const found = projectileShots(cue, actors, map, byDetail(detail, 3, 2, 1), 1.05)
  if (!found) return null
  const { hand, shots } = found
  const { track, material, dispose } = resources()
  const group = new THREE.Group()
  const lights = effectLightRig(group, detail)
  const count = shots.length
  group.userData.projectiles = count
  const streakPieces = 3
  const motesPer = byDetail(detail, 12, 8, 4)
  const rayCount = byDetail(detail, 8, 6, 4)

  const coreMaterial = material(additive(glow('#fffbea', 2), 1))
  const haloMaterial = material(additive(glow('#ffd56a', 1), .42))
  const streakMaterial = material(additive(glow('#fff1c0', 1.6), .85))
  const veilMaterial = material(additive(glow('#ffc94a', 1), .26))
  const rayMaterial = material(additive(glow('#fff4cc', 2.2), .95))
  const moteMaterial = material(additive(glow('#fff0b8', 2.4), 1))
  const markMaterial = material(additive(glow('#ffe48a', 1.7), .85))
  const floorMaterial = material(additive(glow('#ffcf5a', 1.2), .55, { vertexColors: true }))
  const ball = track(new THREE.SphereGeometry(1, byDetail(detail, 12, 9, 7), 7))
  const rod = track(rodGeometry(1, 6))
  const core = batch(group, ball, coreMaterial, count)
  const halo = batch(group, ball, haloMaterial, count)
  const streak = batch(group, rod, streakMaterial, count * streakPieces)
  const veil = batch(group, rod, veilMaterial, count * streakPieces)
  const rays = batch(group, rod, rayMaterial, count * rayCount)
  const motes = batch(group, track(new THREE.OctahedronGeometry(1, 0)), moteMaterial, count * motesPer)
  // Метка: кольцо вокруг груди и четырёхлучевая звезда над головой — только по попаданию.
  const marked = shots.filter((shot) => shot.outcome === 'hit')
  const rings = batch(group, track(new THREE.TorusGeometry(1, .028, 5, byDetail(detail, 40, 28, 18))), markMaterial, Math.max(1, marked.length))
  const crosses = batch(group, rod, markMaterial, Math.max(1, marked.length) * 4)
  const floorGlow = batch(group, track(softDiscGeometry(byDetail(detail, 14, 10, 8))), floorMaterial, Math.max(1, marked.length))
  group.userData.marks = marked.length

  const entries = shots.map((shot) => ({
    ...shot,
    launch: .06 + shot.index * .05,
    arrival: .32 + shot.index * .05,
    seed: noise(shot.index * 5.9 + 2) * 6.28,
    mark: marked.indexOf(shot),
    // Промах уходит дальше за цель и гаснет в воздухе, а не в полу.
    far: shot.outcome === 'miss' ? shot.to.clone().addScaledVector(shot.forward, 2.2).addScaledVector(shot.side, shot.index % 2 ? -.5 : .5) : shot.to,
  }))
  type Entry = typeof entries[number]
  const path = (entry: Entry, t: number, target: THREE.Vector3) => {
    const u = clamp01(t)
    target.lerpVectors(hand, entry.far, u)
    target.y += Math.sin(Math.PI * u) * .08
    return target
  }

  return {
    group,
    update(progressValue) {
      const progress = clamp01(progressValue)
      lights.clear()
      group.visible = progress > 0 && progress < 1
      let headLight = 0
      let impact = 0
      let impactAt: THREE.Vector3 | null = null
      let markLight = 0
      entries.forEach((entry, index) => {
        const t = (progress - entry.launch) / (entry.arrival - entry.launch)
        const flying = t > 0 && t < 1
        // Замах: звёздочка в руке.
        if (t <= 0) {
          const ready = smoothstep(0, entry.launch, progress)
          pointA.copy(hand).addScaledVector(entry.forward, .16)
          core.place(index, pointA, .05 * ready)
          halo.place(index, pointA, .14 * ready, undefined, undefined, ready)
          if (index === 0) { headLight = .6 * ready; pointC.copy(pointA) }
        } else if (flying) {
          const fade = entry.outcome === 'miss' ? 1 - smoothstep(.7, 1, t) : 1
          path(entry, t, pointA)
          core.place(index, pointA, .07 * Math.max(.2, fade))
          halo.place(index, pointA, .17, undefined, undefined, fade)
          if (index === 0) { headLight = fade; pointC.copy(pointA) }
        } else { core.hide(index); halo.hide(index) }
        // Хвост кометы: прямая полоса, сужается и гаснет к хвосту; после удара втягивается.
        const tailEnd = clamp01(t) - .5
        const settle = t >= 1 ? 1 - clamp01((progress - entry.arrival) / .1) : 1
        for (let k = 0; k < streakPieces; k += 1) {
          const slot = index * streakPieces + k
          const headT = clamp01(t) - k * .17 * settle
          const tailT = Math.max(Math.max(0, tailEnd), clamp01(t) - (k + 1) * .17 * settle)
          if (t <= 0 || settle <= .02 || headT <= tailT + .005) { streak.hide(slot); veil.hide(slot); continue }
          const level = (1 - k * .32) * settle * (entry.outcome === 'miss' ? 1 - smoothstep(.7, 1, t) : 1)
          path(entry, headT, pointA)
          path(entry, tailT, pointB)
          streak.stretch(slot, pointB, pointA, .026 * (1 - k * .3), level)
          veil.stretch(slot, pointB, pointA, .085 * (1 - k * .25), level)
        }
        // Удар: звезда лучей, раскрывается и поворачивается.
        const hit = (progress - entry.arrival) / .42
        const struck = entry.outcome !== 'miss' && hit > 0 && hit < 1
        const strength = entry.outcome === 'hit' ? 1 : .55
        for (let ray = 0; ray < rayCount; ray += 1) {
          const slot = index * rayCount + ray
          if (!struck) { rays.hide(slot); continue }
          const angle = ray / rayCount * Math.PI * 2 + entry.seed + hit * .8
          const long = ray % 2 ? .55 : 1
          const reach = (.3 + .85 * easeOutCubic(hit)) * long * strength
          pointD.copy(entry.forward).multiplyScalar(-.2)
          pointE.copy(entry.side).multiplyScalar(Math.cos(angle)).addScaledVector(UP, Math.sin(angle)).add(pointD).normalize()
          pointA.copy(entry.to).addScaledVector(pointE, .08 + .3 * hit * reach)
          pointB.copy(entry.to).addScaledVector(pointE, .12 + reach)
          rays.stretch(slot, pointA, pointB, .026 * (1 - .6 * hit) * strength, (1 - hit) ** .7)
        }
        if (struck) {
          const flash = Math.exp(-hit * 5)
          halo.place(index, entry.to, .45 * strength * (.5 + .5 * easeOutCubic(hit * 4)), undefined, undefined, flash)
          core.place(index, entry.to, .12 * strength * flash + .001)
          if (entry.outcome === 'hit' && flash > impact) { impact = flash; impactAt = lightA.copy(entry.to) }
        }
        // Искры: остаются на пройденном пути, мерцают и тают; у цели — дольше.
        for (let k = 0; k < motesPer; k += 1) {
          const slot = index * motesPer + k
          const along = (k + .5) / motesPer
          const nearTarget = k >= motesPer - 3 && entry.outcome !== 'miss'
          const born = entry.launch + (entry.arrival - entry.launch) * (nearTarget ? 1 : along)
          const life = nearTarget ? .62 : .38 + noise(k * 2.1) * .2
          const age = (progress - born) / life
          if (age <= 0 || age >= 1) { motes.hide(slot); continue }
          if (nearTarget) {
            const angle = entry.seed + k * 2.1 + age * 2.4
            pointA.copy(entry.to).addScaledVector(entry.side, Math.cos(angle) * (.2 + .25 * age)).addScaledVector(entry.forward, Math.sin(angle) * (.2 + .25 * age))
            pointA.y += -.2 + .6 * age
          } else {
            path(entry, along * Math.min(1, entry.outcome === 'miss' ? 1 : 1), pointA)
            pointA.addScaledVector(entry.side, signed(k * 3.3 + index) * .12)
            pointA.y += signed(k * 1.7) * .08 + age * .25
          }
          const twinkle = .55 + .45 * Math.sin(progress * 50 + k * 1.9)
          motes.place(slot, pointA, .026 * (1 - .4 * age), undefined, undefined, Math.sin(Math.PI * age) ** .5 * twinkle)
        }
        // Метка: кольцо сходится к груди и держится, звезда парит над головой.
        if (entry.mark >= 0) {
          const appear = smoothstep(entry.arrival + .04, entry.arrival + .3, progress)
          const hold = 1 - smoothstep(.93, .995, progress)
          const level = appear * hold * (.75 + .25 * Math.sin(progress * 18))
          if (level <= .02) { rings.hide(entry.mark); floorGlow.hide(entry.mark); for (let k = 0; k < 4; k += 1) crosses.hide(entry.mark * 4 + k) } else {
            euler.set(1.05 + .2 * Math.sin(progress * 5 + entry.seed), progress * 3, .2)
            spin.setFromEuler(euler)
            const radius = .42 + .7 * (1 - easeOutCubic((progress - entry.arrival - .04) / .32))
            pointA.copy(entry.to).setY(entry.to.y - .05)
            rings.place(entry.mark, pointA, radius, radius, radius, level, spin)
            floorGlow.place(entry.mark, entry.floor, .5, 1, .5, level * .7)
            const top = entry.floor.y + 1.62 + .05 * Math.sin(progress * 9)
            for (let k = 0; k < 4; k += 1) {
              const angle = k * Math.PI / 2 + progress * 4
              const long = .3 * (k % 2 ? .6 : 1) * (.6 + .4 * appear)
              pointA.set(entry.to.x, top, entry.to.z)
              pointB.copy(pointA).addScaledVector(entry.side, Math.cos(angle) * long)
              pointB.y += Math.sin(angle) * long
              crosses.stretch(entry.mark * 4 + k, pointA, pointB, .024, level)
            }
            if (level > markLight) { markLight = level; lightB.copy(entry.to) }
          }
        }
      })
      core.commit(); halo.commit(); streak.commit(); veil.commit(); rays.commit(); motes.commit(); rings.commit(); crosses.commit(); floorGlow.commit()
      if (headLight > .03) lights.add(pointC, '#ffe2a0', 2.4 * headLight, 4)
      if (impactAt && impact > .05) lights.add(impactAt, '#ffe2a0', 3.4 * impact, 4.5)
      else if (markLight > .05) lights.add(lightB, '#ffe2a0', 1.2 * markLight, 3)
    },
    dispose() { dispose(group) },
  }
}

/** Заклинания пачки: вид такта и создатель эффекта. */
export const BOLT_SHOWCASE: ShowcaseTable = {
  'fire-bolt': { kind: 'projectile', create: (cue, actors, map) => cue.kind === 'projectile' ? createFireBolt(cue, actors, map) : null },
  'guiding-bolt': { kind: 'projectile', create: (cue, actors, map) => cue.kind === 'projectile' ? createGuidingBolt(cue, actors, map) : null },
}
