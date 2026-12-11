/**
 * Образцовые 3D-эффекты: снаряды, лучи и удары по цели.
 * Приём и правила — `src/spell-showcase-kit.ts`, образцы — `src/spell-showcase-3d.ts`.
 * Заклинания пачки: fire-bolt, guiding-bolt, eldritch-blast, scorching-ray, sacred-flame, spiritual-weapon, misty-step, healing-word.
 *
 * Чем различаются (форма и движение, а не цвет):
 * - «Огненный снаряд» — один плотный сгусток по дуге с рваным хвостом языков,
 *   искрами и дымком; на цели пламя взбегает вверх, на полу тлеет точка;
 * - «Направляющий снаряд» — комета света по прямой, звезда удара и сияющая
 *   метка на цели (кольцо и звезда над головой), которая держится до конца;
 * - «Палящий луч» — три коротких огненных росчерка один за другим, у каждого
 *   своя вспышка и подпалина; такт одной атаки — один росчерк;
 * - «Мистический заряд» — тёмно-фиолетовый витой жгут и кольца отдачи,
 *   уходящие от заклинателя за цель; при промахе колец нет;
 * - «Священное пламя» — столб огня падает сверху до головы и стекает по фигуре
 *   к ногам, остаётся кольцом свечей; удачный спасбросок — столб бьёт рядом;
 * - «Лечащее слово» — кольца-волны летят от губ заклинателя к цели, короткая
 *   тёплая вспышка и рябь по полу, пылинки оседают вниз (у «Лечения ран» —
 *   спирали вверх от касания);
 * - «Туманный шаг» — фигура рассыпается клубами тумана и серебряными искрами,
 *   туман тянется нитью по дуге и собирается в фигуру на месте прибытия;
 * - «Духовное оружие» — булава из светящихся звеньев собирается из спирали
 *   света над местом призыва, делает замах от заклинателя и парит.
 *
 * Исход цели — только из такта: попадание по известному исходу, промах
 * проходит мимо, неизвестный исход рисуется сдержанно, без метки и света удара.
 */

import * as THREE from 'three'
import { spellProjectileTiming } from './astohan-combat-motion'
import { beamPoints, effectLightRig, visiblePath, visualPoint } from './board3d-spell-effects'
import { terrainHeightAt } from './board3d-terrain'
import { projectileEndpoints } from './spell-effects'
import {
  clamp01, smoothstep, easeOutCubic, noise, signed, pointA, pointB, pointC, glow, additive, resources, batch, rodGeometry, softDiscGeometry, flameGeometry, columnGeometry,
  actorFor, visible, detailOf, byDetail, UP,
  type Actor, type ChannelCue, type Effect, type ProjectileCue, type ShowcaseTable,
} from './spell-showcase-kit'
import type { TacticalMap } from './types'
import type { BoardPoint, SpellAnimationCue } from './combat-animation'

type BeamCue = Extract<SpellAnimationCue, { kind: 'beam' }>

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

/** Цель снаряда или луча: точка груди, пол, направление; промах уходит за цель на пол. */
function makeShot(map: TacticalMap, hand: THREE.Vector3, point: BoardPoint, toActor: Actor | null | undefined, outcome: Outcome, index: number): Shot {
  const to = visualPoint(map, point, toActor, .8)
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
  const shots = reachable.slice(0, Math.max(1, maximum)).map(({ to: point, toActor, targetId }, index) => makeShot(map, hand, point, toActor, toActor ? outcomeOf(cue, targetId) : 'unknown', index))
  return { hand, shots }
}

/**
 * Лучи к видимым целям — по тем же точкам, что и прежний путь (`beamPoints`):
 * от заклинателя к каждой цели, без цепочки. Скрытая цель или стена — луча нет.
 */
function beamShots(cue: BeamCue, actors: readonly Actor[], map: TacticalMap, handHeight: number) {
  const [start, ...rest] = beamPoints(cue, actors)
  if (!start?.point || !visible(map, start.point)) return null
  const origin = start.point
  const reachable = rest.filter((entry) => entry.point && (!entry.targetId || visible(map, entry.actor)) && visible(map, entry.point) && visiblePath(map, origin, entry.point))
  if (!reachable.length) return null
  const hand = visualPoint(map, origin, start.actor, handHeight)
  const shots = reachable.map((entry, index) => makeShot(map, hand, entry.point!, entry.actor, entry.actor ? outcomeOf(cue, entry.targetId) : 'unknown', index))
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
    ...spellProjectileTiming('fire-bolt', shot.index),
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
    ...spellProjectileTiming('guiding-bolt', shot.index),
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

// ---------------------------------------------------------------------------
// Палящий луч
// ---------------------------------------------------------------------------

function createScorchingRay(cue: BeamCue, actors: readonly Actor[], map: TacticalMap): Effect | null {
  const found = beamShots(cue, actors, map, 1)
  if (!found) return null
  const { hand, shots } = found
  const detail = detailOf(cue)
  const { track, material, dispose } = resources()
  const group = new THREE.Group()
  const lights = effectLightRig(group, detail)
  // Известный исход — такт разрешённой атаки: по лучу на цель (залп из трёх атак
  // доска проигрывает тремя тактами подряд). Без исходов такт изображает всё
  // заклинание — три луча один за другим.
  const resolved = shots.some((shot) => shot.outcome !== 'unknown')
  const count = Math.min(byDetail(detail, 6, 4, 3), resolved ? shots.length : Math.max(3, shots.length))
  group.userData.rays = count
  const sprayPer = byDetail(detail, 5, 4, 2)
  const emberPer = byDetail(detail, 4, 2, 1)

  const coreMaterial = material(additive(glow('#fff0c8', 2), 1))
  const haloMaterial = material(additive(glow('#ff6a1c', 1.2), .5))
  const trailMaterial = material(additive(glow('#ff7a2a', 1.1), .6))
  const flashMaterial = material(additive(glow('#ffb050', 1.4), .6))
  const sprayMaterial = material(additive(glow('#ffd080', 2.2), .95))
  const scorchMaterial = material(additive(glow('#ff5a1a', 1.3), .8, { vertexColors: true }))
  const emberMaterial = material(additive(glow('#ffb860', 2.4), 1))
  const rod = track(rodGeometry(1, 6))
  const ball = track(new THREE.SphereGeometry(1, byDetail(detail, 12, 9, 7), 7))
  const core = batch(group, rod, coreMaterial, count)
  const halo = batch(group, rod, haloMaterial, count)
  const trail = batch(group, rod, trailMaterial, count * 2)
  const flash = batch(group, ball, flashMaterial, count)
  const spray = batch(group, rod, sprayMaterial, count * sprayPer)
  const scorch = batch(group, track(softDiscGeometry(byDetail(detail, 14, 10, 8))), scorchMaterial, count)
  const embers = batch(group, track(new THREE.SphereGeometry(1, 5, 4)), emberMaterial, count * emberPer)

  // Залп растянут до кадра удара: последний луч бьёт около 0,6 хода эффекта.
  const gap = count > 1 ? Math.min(.2, .4 / (count - 1)) : 0
  const rays = Array.from({ length: count }, (_, index) => {
    const shot = shots[index % shots.length]
    const lane = count === 1 ? 0 : index / (count - 1) * 2 - 1
    const seed = noise(index * 4.7 + 3) * 6.28
    // Каждый луч бьёт в свою точку: соседние вспышки не сливаются в одну.
    const at = shot.outcome === 'miss' ? shot.end.clone() : shot.to.clone().addScaledVector(shot.side, lane * .13).setY(shot.to.y + signed(index * 3.1) * .14)
    const fire = .12 + index * gap
    return {
      shot, at, seed,
      start: hand.clone().addScaledVector(shot.side, lane * .1).addScaledVector(shot.forward, .15),
      bow: (index % 2 ? -1 : 1) * (.12 + .1 * Math.abs(lane)),
      fire,
      arrival: fire + .09,
      // Подпалина — на полу перед целью, у каждого луча своя.
      burn: shot.outcome === 'miss' ? shot.floor.clone() : shot.floor.clone().addScaledVector(shot.forward, -.32 - .1 * noise(index * 2.3)).addScaledVector(shot.side, lane * .28),
    }
  })
  type Ray = typeof rays[number]
  const path = (ray: Ray, t: number, target: THREE.Vector3) => {
    const u = clamp01(t)
    target.lerpVectors(ray.start, ray.at, u).addScaledVector(ray.shot.side, Math.sin(Math.PI * u) * ray.bow)
    return target
  }

  return {
    group,
    update(progressValue) {
      const progress = clamp01(progressValue)
      lights.clear()
      group.visible = progress > 0 && progress < 1
      let headLevel = 0
      let flashLevel = 0
      rays.forEach((ray, index) => {
        const t = (progress - ray.fire) / (ray.arrival - ray.fire)
        // Росчерк: короткий яркий отрезок летит от руки к цели, а не стоит линией.
        if (t > 0 && t < 1.25) {
          const head = Math.min(1, t)
          const tail = clamp01(t - .38)
          path(ray, tail, pointA)
          path(ray, head, pointB)
          const level = t < 1 ? 1 : 1 - (t - 1) / .25
          core.stretch(index, pointA, pointB, .022, level)
          halo.stretch(index, pointA, pointB, .075, level)
          if (level > headLevel) { headLevel = level; lightB.copy(pointB) }
        } else { core.hide(index); halo.hide(index) }
        // Тающий след росчерка — двумя звеньями, чтобы он гнулся по дуге.
        const cool = 1 - clamp01((progress - ray.fire) / .5)
        for (let piece = 0; piece < 2; piece += 1) {
          const slot = index * 2 + piece
          if (t <= 0 || cool <= .02) { trail.hide(slot); continue }
          const reach = Math.min(1, t)
          path(ray, reach * piece / 2, pointA)
          path(ray, reach * (piece + 1) / 2, pointB)
          trail.stretch(slot, pointA, pointB, .016, cool * cool)
        }
        // Удар: вспышка и брызги искр назад к заклинателю.
        const hit = (progress - ray.arrival) / .36
        if (hit > 0 && hit < 1) {
          const burst = Math.exp(-hit * 3.5)
          flash.place(index, ray.at, (ray.shot.outcome === 'miss' ? .18 : .28) * (.6 + .4 * easeOutCubic(hit * 6)), undefined, undefined, burst)
          if (ray.shot.outcome === 'hit' && burst > flashLevel) { flashLevel = burst; lightA.copy(ray.at) }
        } else flash.hide(index)
        for (let k = 0; k < sprayPer; k += 1) {
          const slot = index * sprayPer + k
          const age = hit * 1.4 - k * .05
          if (age <= 0 || age >= 1) { spray.hide(slot); continue }
          const angle = ray.seed + k * 2.4
          pointD.copy(ray.shot.forward).multiplyScalar(-.7).addScaledVector(ray.shot.side, Math.cos(angle)).addScaledVector(UP, .3 + .7 * Math.abs(Math.sin(angle))).normalize()
          pointA.copy(ray.at).addScaledVector(pointD, .05 + .45 * age)
          pointB.copy(ray.at).addScaledVector(pointD, .2 + .8 * age)
          pointA.y -= .25 * age * age; pointB.y -= .35 * age * age
          spray.stretch(slot, pointA, pointB, .02 * (1 - .5 * age), 1 - age)
        }
        // Подпалина: вспыхивает с ударом и остывает до конца.
        const smoulder = smoothstep(ray.arrival, ray.arrival + .05, progress) * (1 - smoothstep(.9, 1, progress))
        if (smoulder > .02) {
          const shimmer = .75 + .25 * Math.sin(progress * 37 + ray.seed * 3)
          const breathe = .26 * (1 + .08 * Math.sin(progress * 23 + ray.seed))
          scorch.place(index, ray.burn, breathe, 1, breathe, smoulder * shimmer * (.55 + .45 * Math.exp(-Math.max(0, hit) * 2)))
        } else scorch.hide(index)
        for (let k = 0; k < emberPer; k += 1) {
          const slot = index * emberPer + k
          // Жар поднимается над подпалиной до самого конца, а не только сразу после удара.
          const born = ray.arrival + .05 + (k + noise(index * 3 + k)) / emberPer * Math.max(.1, .66 - ray.arrival)
          const age = (progress - born) / .3
          if (age <= 0 || age >= 1 || progress > .985) { embers.hide(slot); continue }
          pointA.copy(ray.burn).addScaledVector(ray.shot.side, signed(slot * 2.9) * .12 + Math.sin(age * 6 + slot) * .04)
          pointA.y += .04 + age * (.45 + noise(slot) * .3)
          embers.place(slot, pointA, .017, undefined, undefined, Math.sin(Math.PI * age) ** .6)
        }
      })
      core.commit(); halo.commit(); trail.commit(); flash.commit(); spray.commit(); scorch.commit(); embers.commit()
      if (headLevel > .05) lights.add(lightB, '#ff8a3a', 2.6 * headLevel, 4)
      if (flashLevel > .05) lights.add(lightA, '#ff8a3a', 3 * flashLevel, 4)
      else if (progress < rays[0].fire) lights.add(hand, '#ff8a3a', 1.4 * smoothstep(0, rays[0].fire, progress), 3)
    },
    dispose() { dispose(group) },
  }
}

// ---------------------------------------------------------------------------
// Мистический заряд
// ---------------------------------------------------------------------------

function createEldritchBlast(cue: BeamCue, actors: readonly Actor[], map: TacticalMap): Effect | null {
  const found = beamShots(cue, actors, map, 1)
  if (!found) return null
  const { hand, shots: all } = found
  const detail = detailOf(cue)
  const shots = all.slice(0, byDetail(detail, 6, 4, 3))
  const { track, material, dispose } = resources()
  const group = new THREE.Group()
  const lights = effectLightRig(group, detail)
  const count = shots.length
  group.userData.beams = count
  const strands = byDetail(detail, 3, 2, 2)
  const links = byDetail(detail, 12, 9, 6)
  const motesPer = byDetail(detail, 14, 8, 4)

  const coreMaterial = material(additive(glow('#f2dcff', 1.8), .95))
  const bodyMaterial = material(additive(glow('#8a3cff', 1.2), .5))
  const strandMaterial = material(additive(glow('#c46bff', 1.5), .85))
  const axisMaterial = material(additive(glow('#6a2ad8', 1.2), .45))
  const ringMaterial = material(additive(glow('#d08cff', 1.7), .9))
  const moteMaterial = material(additive(glow('#e2b8ff', 2.2), 1))
  const floorMaterial = material(additive(glow('#7a34e0', 1.2), .6, { vertexColors: true }))
  const ball = track(new THREE.SphereGeometry(1, byDetail(detail, 12, 9, 7), 7))
  const rod = track(rodGeometry(1, 5))
  const core = batch(group, ball, coreMaterial, count)
  const body = batch(group, ball, bodyMaterial, count)
  const rope = batch(group, rod, strandMaterial, count * strands * links)
  const axis = batch(group, rod, axisMaterial, count)
  const rings = batch(group, track(new THREE.TorusGeometry(1, .06, 6, byDetail(detail, 32, 22, 14))), ringMaterial, count * 2)
  const motes = batch(group, track(new THREE.OctahedronGeometry(1, 0)), moteMaterial, count * motesPer)
  const floor = batch(group, track(softDiscGeometry(byDetail(detail, 14, 10, 8))), floorMaterial, count)

  const entries = shots.map((shot) => ({
    ...shot,
    launch: .08 + shot.index * .05,
    arrival: .34 + shot.index * .05,
    seed: noise(shot.index * 6.1 + 4) * 6.28,
    // Промах уходит мимо и дальше за цель; удар — в грудь.
    stop: shot.outcome === 'miss' ? shot.to.clone().addScaledVector(shot.forward, 1.8).addScaledVector(shot.side, shot.index % 2 ? -.45 : .45) : shot.to,
    // Отдача кольца — от заклинателя за цель: кольцо стоит поперёк пути.
    facing: new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), shot.forward),
  }))
  type Entry = typeof entries[number]
  const up = new THREE.Vector3(0, 1, 0)
  /** Точка жгута: доля пути, нить, общий поворот; радиус завихрения сужается к голове. */
  const twist = (entry: Entry, head: THREE.Vector3, s: number, strand: number, turn: number, swell: number, target: THREE.Vector3) => {
    target.lerpVectors(hand, head, s)
    const angle = s * Math.PI * 2 * 2.2 + strand * Math.PI * 2 / strands + turn + entry.seed
    const radius = (.05 + .07 * Math.sin(Math.PI * Math.min(1, s * 1.1))) * swell
    return target.addScaledVector(entry.side, Math.cos(angle) * radius).addScaledVector(up, Math.sin(angle) * radius)
  }

  return {
    group,
    update(progressValue) {
      const progress = clamp01(progressValue)
      lights.clear()
      group.visible = progress > 0 && progress < 1
      let headLevel = 0
      let impact = 0
      entries.forEach((entry, index) => {
        const t = (progress - entry.launch) / (entry.arrival - entry.launch)
        const reach = easeOutCubic(clamp01(t))
        pointE.lerpVectors(hand, entry.stop, reach)
        // Замах: тёмный сгусток в руке, вокруг него кружат искры (из слоя пылинок).
        if (t <= 0) {
          const ready = smoothstep(0, entry.launch, progress)
          pointA.copy(hand).addScaledVector(entry.forward, .15)
          core.place(index, pointA, .05 * ready)
          body.place(index, pointA, .14 * ready, undefined, undefined, ready)
          if (index === 0) { headLevel = .6 * ready; lightB.copy(pointA) }
        } else if (t < 1) {
          core.place(index, pointE, .07 * (1 + .15 * Math.sin(progress * 80)))
          body.place(index, pointE, .17)
          if (index === 0) { headLevel = 1; lightB.copy(pointE) }
        } else { core.hide(index); body.hide(index) }
        // Жгут: нити закручиваются вокруг оси и вращаются; после удара держатся
        // мгновение и расплетаются, расходясь и тая.
        const hold = 1 - smoothstep(entry.arrival + .14, entry.arrival + .34, progress)
        const swell = 1 + 3 * smoothstep(entry.arrival + .12, entry.arrival + .34, progress)
        const turn = progress * 26
        for (let strand = 0; strand < strands; strand += 1) for (let link = 0; link < links; link += 1) {
          const slot = (index * strands + strand) * links + link
          if (t <= 0 || hold <= .02) { rope.hide(slot); continue }
          const s0 = link / links, s1 = (link + 1) / links
          twist(entry, pointE, s0, strand, turn, swell, pointA)
          twist(entry, pointE, s1, strand, turn, swell, pointB)
          // Ближе к руке жгут тусклее: глаз ведёт к голове заряда.
          rope.stretch(slot, pointA, pointB, .016, hold * (.45 + .55 * s1))
        }
        if (t > 0 && hold > .02) axis.stretch(index, hand, pointE, .05, hold * (.6 + .4 * Math.sin(progress * 60) ** 2))
        else axis.hide(index)
        // Удар с отдачей: два кольца срываются с цели и уходят за неё, расширяясь.
        for (let k = 0; k < 2; k += 1) {
          const slot = index * 2 + k
          const age = (progress - entry.arrival - k * .1) / .4
          if (entry.outcome === 'miss' || age <= 0 || age >= 1) { rings.hide(slot); continue }
          const push = easeOutCubic(age)
          pointA.copy(entry.to).addScaledVector(entry.forward, .1 + 1.5 * push * (k ? .8 : 1))
          const radius = (.2 + .62 * push) * (k ? .75 : 1) * (entry.outcome === 'hit' ? 1 : .75)
          rings.place(slot, pointA, radius, radius, radius, (1 - age) ** 1.2, entry.facing)
        }
        const flash = t >= 1 ? Math.exp(-(progress - entry.arrival) * 14) : 0
        if (t >= 1 && entry.outcome !== 'miss' && flash > .05) {
          body.place(index, entry.to, .32 * (entry.outcome === 'hit' ? 1 : .7), undefined, undefined, flash)
          core.place(index, entry.to, .1 * flash + .001)
          if (entry.outcome === 'hit' && flash > impact) { impact = flash; lightA.copy(entry.to) }
        }
        // Остаток: пылинки силы уносит дальше от заклинателя, на полу тает отсвет.
        for (let k = 0; k < motesPer; k += 1) {
          const slot = index * motesPer + k
          const charging = k < 3 && progress < entry.launch
          if (charging) {
            const angle = progress * 30 + k * Math.PI * 2 / 3
            pointA.copy(hand).addScaledVector(entry.forward, .15).addScaledVector(entry.side, Math.cos(angle) * .2).addScaledVector(up, Math.sin(angle) * .2)
            motes.place(slot, pointA, .025, undefined, undefined, smoothstep(0, entry.launch, progress))
            continue
          }
          const born = entry.arrival + .06 + noise(k * 2.7 + index) * .4
          const age = (progress - born) / .32
          if (age <= 0 || age >= 1 || progress > .985) { motes.hide(slot); continue }
          const s = .35 + noise(k * 5.1) * .65
          pointA.lerpVectors(hand, entry.stop, s)
          pointA.addScaledVector(entry.forward, age * (.4 + noise(k) * .5)).addScaledVector(entry.side, signed(k * 1.9) * (.1 + .25 * age))
          pointA.y += signed(k * 3.7) * .12 + age * .3
          motes.place(slot, pointA, .04 * (1 - .4 * age), undefined, undefined, Math.sin(Math.PI * age) ** .5)
        }
        const glowLevel = (entry.outcome === 'miss' ? 0 : 1) * smoothstep(entry.arrival, entry.arrival + .08, progress) * (1 - smoothstep(.86, .99, progress))
        if (glowLevel > .02) floor.place(index, entry.floor, .55 + .25 * smoothstep(entry.arrival, entry.arrival + .5, progress), 1, .55 + .25 * smoothstep(entry.arrival, entry.arrival + .5, progress), glowLevel * (.5 + .5 * Math.exp(-(progress - entry.arrival) * 4)))
        else floor.hide(index)
      })
      core.commit(); body.commit(); rope.commit(); axis.commit(); rings.commit(); motes.commit(); floor.commit()
      if (headLevel > .05) lights.add(lightB, '#a070ff', 2.4 * headLevel, 4)
      if (impact > .05) lights.add(lightA, '#b080ff', 3.2 * impact, 4.5)
    },
    dispose() { dispose(group) },
  }
}

/** Заклинания пачки: вид такта и создатель эффекта. */
// ---------------------------------------------------------------------------
// Священное пламя
// ---------------------------------------------------------------------------

function createSacredFlame(cue: ChannelCue, actors: readonly Actor[], map: TacticalMap): Effect | null {
  if (cue.channelType !== 'cast') return null
  const targetActor = actorFor(actors, cue.targetId)
  if (cue.targetId && !visible(map, targetActor)) return null
  const point = targetActor ?? cue.position
  if (!point || !visible(map, point)) return null
  const detail = detailOf(cue)
  const { track, material, dispose } = resources()
  const group = new THREE.Group()
  const lights = effectLightRig(group, detail)
  const outcome = targetActor ? outcomeOf(cue, cue.targetId) : 'unknown'
  const feet = visualPoint(map, point, targetActor, .03)
  const caster = actorFor(actors, cue.actorId)
  // Спасбросок удался — столб бьёт рядом, со стороны от заклинателя.
  const away = new THREE.Vector3(caster ? feet.x - (caster.x + .5) : 1, 0, caster ? feet.z - (caster.y + .5) : 0)
  if (away.lengthSq() < 1e-6) away.set(1, 0, 0)
  away.normalize()
  const side = new THREE.Vector3(away.z, 0, -away.x)
  const ground = outcome === 'miss' ? feet.clone().addScaledVector(side, .78).addScaledVector(away, .2) : feet.clone()
  if (outcome === 'miss') ground.y = terrainHeightAt(map, Math.floor(ground.x), Math.floor(ground.z)) + .03
  const onTarget = outcome !== 'miss'
  group.userData.strike = [ground.x, ground.z]
  const top = ground.clone().setY(ground.y + 2.7)
  const head = ground.clone().setY(ground.y + (onTarget ? 1.45 : .1))
  const segments = byDetail(detail, 16, 12, 8)
  const dripCount = onTarget ? byDetail(detail, 9, 6, 3) : 1
  const candleCount = byDetail(detail, 10, 7, 4)
  const moteCount = byDetail(detail, 16, 9, 4)

  const sparkMaterial = material(additive(glow('#fffbe8', 2), 1))
  const glowMaterial = material(additive(glow('#ffcf66', 1.15), .45))
  const rodMaterial = material(additive(glow('#fff3c8', 1.2), .65))
  const columnMaterial = material(additive(glow('#ffd47a', 1.1), .4, { vertexColors: true, side: THREE.DoubleSide }))
  const dripMaterial = material(additive(glow('#ffc964', 1.15), .48, { vertexColors: true, side: THREE.DoubleSide }))
  const candleMaterial = material(additive(glow('#ffc860', 1.3), .62, { vertexColors: true, side: THREE.DoubleSide }))
  const floorMaterial = material(additive(glow('#ffc85a', 1.2), .6, { vertexColors: true }))
  const moteMaterial = material(additive(glow('#fff2c0', 2.2), 1))
  const ball = track(new THREE.SphereGeometry(1, byDetail(detail, 12, 9, 7), 7))
  const flame = track(flameGeometry(byDetail(detail, 9, 7, 6)))
  const sparks = batch(group, ball, sparkMaterial, 2)
  const halos = batch(group, ball, glowMaterial, 2)
  const rod = batch(group, track(rodGeometry(1, 6)), rodMaterial, 1)
  const column = new THREE.Mesh(track(columnGeometry(.34, .2, 1, segments)), columnMaterial)
  group.add(column)
  // Пламя, стекающее по фигуре: светлый край внизу сползает от головы к ногам.
  const sheathMaterial = material(additive(glow('#ffbe55', 1.1), .38, { vertexColors: true, side: THREE.DoubleSide }))
  const sheath = new THREE.Mesh(track(columnGeometry(.3, .24, 1, segments)), sheathMaterial)
  group.add(sheath)
  const drips = batch(group, flame, dripMaterial, dripCount)
  const candles = batch(group, flame, candleMaterial, candleCount)
  const floor = batch(group, track(softDiscGeometry(byDetail(detail, 16, 12, 8))), floorMaterial, 1)
  const motes = batch(group, track(new THREE.OctahedronGeometry(1, 0)), moteMaterial, moteCount)
  const flip = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI)

  return {
    group,
    update(progressValue) {
      const progress = clamp01(progressValue)
      lights.clear()
      group.visible = progress > 0 && progress < 1
      // Над целью собирается звезда, столб огня падает сверху вниз до головы
      // (до пола при промахе), огонь стекает по фигуре и остаётся свечами у ног.
      const gather = smoothstep(0, .1, progress) * (1 - smoothstep(.2, .34, progress))
      const fall = easeOutCubic((progress - .07) / .17)
      const burn = smoothstep(.07, .12, progress) * (1 - smoothstep(.54, .74, progress))
      pointA.lerpVectors(top, onTarget ? head : ground, fall)
      if (gather > .02) {
        sparks.place(0, top, .07 * (.5 + .5 * gather) * (1 + .15 * Math.sin(progress * 70)))
        halos.place(0, top, .24 * gather, undefined, undefined, gather)
      } else { sparks.hide(0); halos.hide(0) }
      // Нижний конец столба — яркая капля огня.
      if (burn > .02 && fall < 1) {
        sparks.place(1, pointA, .06 * burn)
        halos.place(1, pointA, .2 * burn, undefined, undefined, burn)
      } else if (burn > .02) {
        const splash = Math.exp(-(progress - .24) * 9)
        halos.place(1, pointA, (.22 + .2 * (1 - splash)) * burn, undefined, undefined, splash * burn)
        sparks.hide(1)
      } else { sparks.hide(1); halos.hide(1) }
      if (burn > .02) rod.stretch(0, pointA, top, .02 * (1 - .4 * fall * smoothstep(.3, .6, progress)), burn)
      else rod.hide(0)
      const pillar = burn * (1 - .5 * smoothstep(.28, .6, progress))
      // Столб тянется от звезды до нижнего конца огня; ниже головы его не пускает фигура.
      column.position.set(ground.x, pointA.y, ground.z)
      const widen = 1 - .3 * smoothstep(.28, .6, progress)
      column.scale.set(widen, Math.max(.001, top.y - pointA.y), widen)
      columnMaterial.opacity = .4 * pillar
      column.visible = pillar > .02 && fall > .02
      // Чехол пламени: от головы вниз до фронта стекания, потом гаснет сверху.
      const flow = easeOutCubic((progress - .22) / .3)
      const sheathLevel = onTarget ? smoothstep(.2, .26, progress) * (1 - smoothstep(.62, .84, progress)) : 0
      if (sheathLevel > .02) {
        const front = ground.y + 1.4 - 1.36 * flow
        const roof = ground.y + 1.45 - .9 * smoothstep(.55, .84, progress)
        sheath.position.set(ground.x, front, ground.z)
        sheath.scale.set(1 + .15 * flow, Math.max(.02, roof - front), 1 + .15 * flow)
        sheathMaterial.opacity = .38 * sheathLevel
        sheath.visible = roof - front > .03
      } else sheath.visible = false
      // Стекает по фигуре: языки висят остриём вниз и сползают от головы к ногам.
      for (let k = 0; k < dripCount; k += 1) {
        const life = (progress - .2 - k * .03) / .55
        if (!onTarget || life <= 0 || life >= 1) { drips.hide(k); continue }
        const angle = k / dripCount * Math.PI * 2 + k * .7
        const slide = easeOutCubic(life)
        const level = Math.sin(Math.PI * life) ** .6
        const radius = .2 + .06 * noise(k * 2.3) + .06 * slide
        pointB.copy(ground).addScaledVector(side, Math.cos(angle) * radius).addScaledVector(away, Math.sin(angle) * radius)
        pointB.y = ground.y + 1.4 - 1.05 * slide + .1 * noise(k)
        const length = (.4 + .25 * noise(k * 4.1)) * level
        pointC.copy(pointB)
        pointC.y += length
        drips.place(k, pointC, .1, length, .1, level, flip)
      }
      // Свечи у ног: зажигаются, когда огонь стёк, мерцают и гаснут к концу.
      const lit = smoothstep(onTarget ? .36 : .24, onTarget ? .52 : .36, progress) * (1 - smoothstep(.9, .995, progress))
      for (let k = 0; k < candleCount; k += 1) {
        if (lit <= .02) { candles.hide(k); continue }
        const angle = k / candleCount * Math.PI * 2 + .3
        const radius = (onTarget ? .4 : .3) + .05 * noise(k * 1.7)
        pointB.copy(ground).addScaledVector(side, Math.cos(angle) * radius).addScaledVector(away, Math.sin(angle) * radius)
        const flicker = .75 + .25 * Math.sin(progress * 50 + k * 2.6) + .1 * signed(Math.floor(progress * 30) + k)
        pointC.copy(pointB).addScaledVector(side, .03 * Math.sin(progress * 31 + k))
        pointC.y += (.28 + .14 * noise(k * 3.3)) * (.45 + .55 * lit) * flicker
        candles.stretch(k, pointB, pointC, .07, lit)
      }
      const pool = smoothstep(.2, .3, progress) * (1 - smoothstep(.84, .99, progress))
      if (pool > .02) floor.place(0, ground, (onTarget ? .62 : .5) * (1 + .04 * Math.sin(progress * 20)), 1, (onTarget ? .62 : .5) * (1 + .04 * Math.sin(progress * 20)), pool * (.55 + .45 * Math.exp(-Math.max(0, progress - .24) * 5)))
      else floor.hide(0)
      // Искры: собираются к звезде, затем поднимаются от свечей.
      for (let k = 0; k < moteCount; k += 1) {
        const converging = k < Math.ceil(moteCount / 3)
        if (converging) {
          const age = (progress - noise(k * 2.1) * .06) / .18
          if (age <= 0 || age >= 1) { motes.hide(k); continue }
          const angle = k * 2.4
          pointB.copy(top).addScaledVector(side, Math.cos(angle) * .7 * (1 - age)).addScaledVector(away, Math.sin(angle) * .7 * (1 - age))
          pointB.y += .3 * (1 - age)
          motes.place(k, pointB, .025, undefined, undefined, Math.sin(Math.PI * age))
          continue
        }
        const born = .3 + noise(k * 3.7) * .5
        const age = (progress - born) / .34
        if (age <= 0 || age >= 1 || progress > .985) { motes.hide(k); continue }
        const angle = k * 1.9
        const radius = (onTarget ? .4 : .3) * (1 - .3 * age)
        pointB.copy(ground).addScaledVector(side, Math.cos(angle + age) * radius).addScaledVector(away, Math.sin(angle + age) * radius)
        pointB.y += .15 + age * (.9 + noise(k) * .5)
        motes.place(k, pointB, .024 * (1 - .4 * age), undefined, undefined, Math.sin(Math.PI * age) ** .5)
      }
      sparks.commit(); halos.commit(); rod.commit(); drips.commit(); candles.commit(); floor.commit(); motes.commit()
      if (gather > .05) lights.add(top, '#ffe2a0', 2 * gather, 3.5)
      if (burn > .05) lights.add(pointD.copy(ground).setY(ground.y + 1), '#ffd88a', (onTarget ? 3.2 : 2.4) * burn, 4)
      else if (lit > .05) lights.add(pointD.copy(ground).setY(ground.y + .4), '#ffd88a', .9 * lit, 3)
    },
    dispose() { dispose(group) },
  }
}

// ---------------------------------------------------------------------------
// Лечащее слово
// ---------------------------------------------------------------------------

function createHealingWord(cue: ChannelCue, actors: readonly Actor[], map: TacticalMap): Effect | null {
  if (cue.channelType !== 'healing') return null
  const targetActor = actorFor(actors, cue.targetId ?? cue.actorId)
  if (cue.targetId && !visible(map, targetActor)) return null
  const target = cue.position ?? targetActor
  if (!target || !visible(map, target)) return null
  const detail = detailOf(cue)
  const { track, material, dispose } = resources()
  const group = new THREE.Group()
  const lights = effectLightRig(group, detail)
  const actor = cue.position ? null : targetActor
  const feet = visualPoint(map, target, actor, .03)
  const chest = feet.clone().setY(feet.y + .95)
  const caster = actorFor(actors, cue.actorId)
  // Слово летит от губ заклинателя; лечение себя или скрытый заклинатель — волны расходятся от цели.
  const spoken = caster && caster.id !== targetActor?.id && visible(map, caster) && visiblePath(map, caster, target)
  const mouth = spoken ? visualPoint(map, caster, caster, 1.25) : null
  group.userData.spoken = Boolean(mouth)
  const waveCount = byDetail(detail, 4, 3, 2)
  const moteCount = byDetail(detail, 18, 10, 4)
  const forward = new THREE.Vector3(1, 0, 0)
  if (mouth) forward.subVectors(chest, mouth).normalize()
  const facing = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), forward)
  const level = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2)

  const waveMaterial = material(additive(glow('#ffe0a0', 1.3), .75))
  const flashMaterial = material(additive(glow('#ffd890', .95), .34))
  const rippleMaterial = material(additive(glow('#c8f5a8', 1.5), .8))
  const moteMaterial = material(additive(glow('#fff1b8', 2.2), 1))
  const floorMaterial = material(additive(glow('#e8d27a', 1.1), .5, { vertexColors: true }))
  const ring = track(new THREE.TorusGeometry(1, .045, 6, byDetail(detail, 36, 26, 16)))
  const waves = batch(group, ring, waveMaterial, waveCount)
  const flash = batch(group, track(new THREE.SphereGeometry(1, byDetail(detail, 12, 9, 7), 7)), flashMaterial, 2)
  const ripples = batch(group, ring, rippleMaterial, 2)
  const motes = batch(group, track(new THREE.OctahedronGeometry(1, 0)), moteMaterial, moteCount)
  const floor = batch(group, track(softDiscGeometry(byDetail(detail, 14, 10, 8))), floorMaterial, 1)
  // Последняя волна доходит к .5 при любой детализации: вспышка видна в кадре удара.
  const travel = .24
  const gap = waveCount > 1 ? (.5 - .05 - travel) / (waveCount - 1) : 0
  const arrival = .5

  return {
    group,
    update(progressValue) {
      const progress = clamp01(progressValue)
      lights.clear()
      group.visible = progress > 0 && progress < 1
      // Волны-кольца слова: от губ к цели, растут в пути и смыкаются на груди.
      let waveLight = 0
      for (let k = 0; k < waveCount; k += 1) {
        const born = .05 + k * gap
        const t = (progress - born) / travel
        if (t <= 0 || t >= 1.2) { waves.hide(k); continue }
        if (mouth) {
          const u = Math.min(1, t)
          pointA.lerpVectors(mouth, chest, u)
          pointA.y += Math.sin(Math.PI * u) * .12
          // У цели кольцо смыкается вокруг груди и гаснет.
          const radius = t < 1 ? .16 + .3 * Math.sin(Math.PI * u * .8) : .34 * (1 - (t - 1) / .2) + .06
          const fade = t < 1 ? Math.min(1, t * 6) : 1 - (t - 1) / .2
          waves.place(k, pointA, radius, radius, radius, fade * (1 - .15 * k), facing)
          if (t < 1) { waveLight = 1; lightB.copy(pointA) }
        } else {
          // Без говорящего волны сходятся к цели снаружи.
          const radius = .95 * (1 - easeOutCubic(Math.min(1, t))) + .3
          pointA.copy(chest).setY(chest.y - .3 + .3 * Math.min(1, t))
          waves.place(k, pointA, radius, radius, radius, Math.min(1, t * 4) * (t < 1 ? 1 : 1 - (t - 1) / .2), level)
        }
      }
      // У губ — короткое тёплое свечение слова.
      const say = mouth ? smoothstep(0, .06, progress) * (1 - smoothstep(.2, .32, progress)) : 0
      if (say > .02 && mouth) flash.place(1, mouth, .05 * say, undefined, undefined, .4 * say)
      else flash.hide(1)
      // Короткая тёплая вспышка на груди цели.
      const bloom = (progress - arrival) / .3
      const flare = smoothstep(0, .12, bloom) * (1 - smoothstep(.55, 1, bloom))
      if (bloom > 0 && bloom < 1) {
        const swell = .45 + .55 * easeOutCubic(Math.min(1, bloom * 3))
        flash.place(0, chest, .23 * swell, .32 * swell, .23 * swell, flare)
      } else flash.hide(0)
      // По полу от ног расходятся две ряби.
      for (let k = 0; k < 2; k += 1) {
        const t = (progress - arrival - .04 - k * .12) / .38
        if (t <= 0 || t >= 1) { ripples.hide(k); continue }
        const radius = .3 + 1.05 * easeOutCubic(t)
        ripples.place(k, pointA.copy(feet).setY(feet.y + .04), radius, radius, radius, (1 - t) ** 2, level)
      }
      // Остаток: тёплые пылинки медленно оседают сверху вокруг цели — не поднимаются,
      // как у «Лечения ран», а опускаются, как отзвук.
      for (let k = 0; k < moteCount; k += 1) {
        const born = arrival - .04 + noise(k * 2.7) * .42
        const age = (progress - born) / .4
        if (age <= 0 || age >= 1 || progress > .985) { motes.hide(k); continue }
        const angle = k * 2.39 + age * .8
        const radius = .3 + .25 * noise(k * 5.3)
        pointA.set(feet.x + Math.cos(angle) * radius, feet.y + 1.7 - age * (1.4 + .2 * noise(k)), feet.z + Math.sin(angle) * radius)
        motes.place(k, pointA, .036 * (1 - .3 * age), undefined, undefined, Math.sin(Math.PI * age) ** .5 * (.7 + .3 * Math.sin(progress * 40 + k)))
      }
      const warm = smoothstep(arrival, arrival + .08, progress) * (1 - smoothstep(.84, .99, progress))
      if (warm > .02) floor.place(0, feet, .55, 1, .55, warm * (.5 + .5 * Math.exp(-Math.max(0, progress - arrival) * 4)))
      else floor.hide(0)
      waves.commit(); flash.commit(); ripples.commit(); motes.commit(); floor.commit()
      if (waveLight > 0) lights.add(lightB, '#ffe2a0', 1.3, 3.5)
      else if (say > .05 && mouth) lights.add(mouth, '#ffe2a0', 1 * say, 3)
      if (bloom > 0 && bloom < 1) lights.add(chest, '#ffe8b0', .6 + 2.4 * flare, 3.5)
      else if (warm > .05) lights.add(chest, '#ffe8b0', .8 * warm, 3)
    },
    dispose() { dispose(group) },
  }
}

// ---------------------------------------------------------------------------
// Туманный шаг
// ---------------------------------------------------------------------------

function createMistyStep(cue: ChannelCue, actors: readonly Actor[], map: TacticalMap): Effect | null {
  if (cue.channelType !== 'teleport') return null
  if (cue.from && !visible(map, cue.from)) return null
  const actor = actorFor(actors, cue.actorId)
  const arrivalPoint = cue.position ?? actor
  if (!arrivalPoint || !visible(map, arrivalPoint)) return null
  // Без точки ухода — только сбор тумана на месте прибытия.
  const departurePoint = cue.from ?? null
  const detail = detailOf(cue)
  const { track, material, dispose } = resources()
  const group = new THREE.Group()
  const lights = effectLightRig(group, detail)
  const to = visualPoint(map, arrivalPoint, null, .03)
  const from = departurePoint ? visualPoint(map, departurePoint, null, .03) : null
  group.userData.departs = Boolean(from)
  const forward = new THREE.Vector3(1, 0, 0)
  if (from) {
    forward.subVectors(to, from).setY(0)
    if (forward.lengthSq() < 1e-6) forward.set(1, 0, 0)
    forward.normalize()
  }
  const distance = from ? from.distanceTo(to) : 0
  const lift = .55 + .08 * distance
  const puffCount = byDetail(detail, 10, 7, 4)
  const showThread = departurePoint && visiblePath(map, departurePoint, arrivalPoint)
  const threadPuffs = showThread ? byDetail(detail, 14, 9, 5) : 0
  const segments = showThread ? byDetail(detail, 10, 7, 5) : 0
  const sparkCount = byDetail(detail, 12, 8, 4)
  const level = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2)

  const mistMaterial = material(additive(glow('#aab3d8', .9), .16))
  const mistCoreMaterial = material(additive(glow('#c4cae6', 1), .26))
  const threadMaterial = material(additive(glow('#e6ecff', 1.6), .85))
  const sparkMaterial = material(additive(glow('#f4f6ff', 2.2), 1))
  const flashMaterial = material(additive(glow('#c8d0f6', .9), .34))
  const ringMaterial = material(additive(glow('#c9d2f4', 1.2), .5))
  const floorMaterial = material(additive(glow('#9aa6d4', 1), .45, { vertexColors: true }))
  const ball = track(new THREE.SphereGeometry(1, byDetail(detail, 12, 9, 7), 7))
  // Клуб тумана — два вложенных шара: светлее внутри, мягкий край снаружи.
  const mist = batch(group, ball, mistMaterial, puffCount * 2 + threadPuffs)
  const mistCore = batch(group, ball, mistCoreMaterial, puffCount * 2 + threadPuffs)
  const placeMist = (index: number, at: THREE.Vector3, sx: number, sy: number, sz: number, brightness: number) => {
    mist.place(index, at, sx * 1.35, sy * 1.35, sz * 1.35, brightness)
    mistCore.place(index, at, sx * .6, sy * .6, sz * .6, brightness)
  }
  const hideMist = (index: number) => { mist.hide(index); mistCore.hide(index) }
  const thread = segments ? batch(group, track(rodGeometry(1, 5)), threadMaterial, segments) : null
  const sparks = batch(group, track(new THREE.OctahedronGeometry(1, 0)), sparkMaterial, sparkCount * 2)
  const flashes = batch(group, ball, flashMaterial, 2)
  const rings = batch(group, track(new THREE.TorusGeometry(1, .03, 6, byDetail(detail, 36, 26, 16))), ringMaterial, 2)
  const floor = batch(group, track(softDiscGeometry(byDetail(detail, 14, 10, 8))), floorMaterial, 2)

  /** Точка дуги нити тумана: от груди в точке ухода к груди в точке прибытия. */
  const arc = (u: number, out: THREE.Vector3) => {
    if (!from) return out.copy(to).setY(to.y + .8)
    out.lerpVectors(from, to, u)
    out.y += .8 + Math.sin(Math.PI * u) * lift
    return out
  }
  /** Клуб тумана вокруг фигуры: k-й из puffCount, разлёт spread, подъём rise. */
  const puff = (centre: THREE.Vector3, k: number, spread: number, rise: number, out: THREE.Vector3) => {
    const angle = k * 2.39 + noise(k * 1.3)
    const height = .2 + 1.2 * (k + .5) / puffCount
    return out.set(
      centre.x + Math.cos(angle) * (.16 + spread),
      centre.y + height + rise,
      centre.z + Math.sin(angle) * (.16 + spread),
    )
  }

  return {
    group,
    update(progressValue) {
      const progress = clamp01(progressValue)
      lights.clear()
      group.visible = progress > 0 && progress < 1
      // Уход: фигура рассыпается клубами тумана, они тянутся к цели прыжка.
      for (let k = 0; k < puffCount; k += 1) {
        const index = k
        if (!from) { hideMist(index); continue }
        const t = (progress - .01 - .04 * noise(k * 3.1)) / .42
        if (t > 0 && t < 1) {
          puff(from, k, .55 * easeOutCubic(t), .25 * t, pointA).addScaledVector(forward, .45 * t * t)
          const size = .12 + .22 * t
          placeMist(index, pointA, size, size * 1.15, size, Math.sin(Math.PI * Math.min(1, t * 1.6 + .1)) ** .7)
          continue
        }
        // Остаток: редкие клочья медленно поднимаются над местом ухода.
        const w = (progress - .6 - .05 * noise(k * 2.2)) / .37
        if (k % 2 === 0 && w > 0 && w < 1 && progress < .985) {
          puff(from, k, .45 + .15 * w, .2 + .35 * w, pointA)
          placeMist(index, pointA, .18 + .1 * w, .2 + .1 * w, .18 + .1 * w, .45 * Math.sin(Math.PI * w))
        } else hideMist(index)
      }
      // Прибытие: клубы сходятся из воздуха в фигуру.
      for (let k = 0; k < puffCount; k += 1) {
        const index = puffCount + k
        const start = from ? .42 : .06
        const t = (progress - start - .04 * noise(k * 4.7)) / (from ? .32 : .45)
        if (t > 0 && t < 1) {
          const gather = easeOutCubic(t)
          puff(to, k, .75 * (1 - gather), .35 * (1 - gather), pointA)
          if (from) pointA.addScaledVector(forward, -.4 * (1 - gather))
          const size = .3 - .16 * gather
          placeMist(index, pointA, size, size * 1.15, size, Math.sin(Math.PI * Math.min(1, t * 1.2 + .05)) ** .6)
          continue
        }
        const w = (progress - .76 - .05 * noise(k * 1.9)) / .23
        if (k % 2 === 1 && w > 0 && w < 1 && progress < .985) {
          puff(to, k, .35 + .2 * w, .3 * w, pointA)
          placeMist(index, pointA, .15 + .08 * w, .17 + .08 * w, .15 + .08 * w, .45 * Math.sin(Math.PI * w))
        } else hideMist(index)
      }
      // Нить: клубы бегут по дуге от места ухода к месту прибытия.
      for (let k = 0; k < threadPuffs; k += 1) {
        const index = puffCount * 2 + k
        const u = (progress - .08 - k * .022) / .36
        if (u <= 0 || u >= 1) { hideMist(index); continue }
        arc(u * u * (3 - 2 * u), pointA)
        pointA.y += .08 * signed(k * 7.3)
        pointA.addScaledVector(forward, .05 * signed(k * 3.9))
        const size = .1 + .05 * noise(k * 5.1)
        placeMist(index, pointA, size, size, size, .9 * Math.sin(Math.PI * u) ** .5)
      }
      // Серебряная нить вдоль дуги: голова бежит вперёд, хвост догоняет.
      if (thread) {
        const head = clamp01((progress - .08) / .32)
        const tail = clamp01((progress - .34) / .4)
        for (let s = 0; s < segments; s += 1) {
          const a = Math.max(tail, s / segments)
          const b = Math.min(head, (s + 1) / segments)
          if (b - a < .002) { thread.hide(s); continue }
          thread.stretch(s, arc(a, pointB), arc(b, pointC), .014, .5 + .5 * Math.sin(Math.PI * (a + b) / 2))
        }
      }
      // Искры: разлёт от фигуры при уходе, сбор при прибытии, редкое мерцание в остатке.
      for (let k = 0; k < sparkCount; k += 1) {
        const angle = k * 2.1 + noise(k) * 1.4
        const height = .25 + 1.15 * noise(k * 6.7)
        const out = (progress - .02 - .05 * noise(k * 1.1)) / .3
        if (from && out > 0 && out < 1) {
          const reach = .2 + 1.05 * easeOutCubic(out)
          pointA.set(from.x + Math.cos(angle) * reach, from.y + height + .3 * out, from.z + Math.sin(angle) * reach)
          sparks.place(k, pointA, .035 * (1 - .5 * out), undefined, undefined, 1 - out)
        } else sparks.hide(k)
        const inward = (progress - (from ? .44 : .3) - .06 * noise(k * 2.9)) / .24
        const twinkle = (progress - .8 - .1 * noise(k * 4.4)) / .12
        if (inward > 0 && inward < 1) {
          const reach = .2 + .95 * (1 - easeOutCubic(inward))
          pointA.set(to.x + Math.cos(angle) * reach, to.y + height, to.z + Math.sin(angle) * reach)
          sparks.place(sparkCount + k, pointA, .035, undefined, undefined, .4 + .6 * inward)
        } else if (twinkle > 0 && twinkle < 1 && progress < .985) {
          pointA.set(to.x + Math.cos(angle) * .35, to.y + height + .3 * twinkle, to.z + Math.sin(angle) * .35)
          sparks.place(sparkCount + k, pointA, .028, undefined, undefined, Math.sin(Math.PI * twinkle))
        } else sparks.hide(sparkCount + k)
      }
      // Хлопок на месте ухода и вспышка сбора на месте прибытия.
      const pop = from ? clamp01(progress / .2) : 0
      if (pop > 0 && pop < 1) flashes.place(0, pointA.copy(from!).setY(from!.y + .8), .25 + .2 * pop, .4 + .25 * pop, .25 + .2 * pop, (1 - pop) ** 1.5)
      else flashes.hide(0)
      const land = (progress - (from ? .62 : .5)) / .2
      const landGlow = Math.sin(Math.PI / 2 * Math.min(1, land * 3 + .2)) * (1 - land)
      if (land > 0 && land < 1) flashes.place(1, pointA.copy(to).setY(to.y + .8), .24 - .06 * land, .38 - .08 * land, .24 - .06 * land, landGlow)
      else flashes.hide(1)
      // Кольца по полу: при уходе и при прибытии.
      const ringOut = from ? (progress - .04) / .4 : -1
      if (ringOut > 0 && ringOut < 1) {
        const radius = .3 + .8 * easeOutCubic(ringOut)
        rings.place(0, pointA.copy(from!).setY(from!.y + .04), radius, radius, radius, (1 - ringOut) ** 1.6, level)
      } else rings.hide(0)
      const ringIn = (progress - (from ? .63 : .52)) / .32
      if (ringIn > 0 && ringIn < 1) {
        const radius = .3 + .75 * easeOutCubic(ringIn)
        rings.place(1, pointA.copy(to).setY(to.y + .04), radius, radius, radius, (1 - ringIn) ** 1.6, level)
      } else rings.hide(1)
      const leftBehind = from ? smoothstep(0, .08, progress) * (1 - smoothstep(.75, .98, progress)) : 0
      if (leftBehind > .02) floor.place(0, from!, .55, 1, .55, .7 * leftBehind)
      else floor.hide(0)
      const settled = smoothstep(from ? .5 : .35, from ? .7 : .55, progress) * (1 - smoothstep(.88, .99, progress))
      if (settled > .02) floor.place(1, to, .6, 1, .6, .8 * settled)
      else floor.hide(1)
      mist.commit(); mistCore.commit(); thread?.commit(); sparks.commit(); flashes.commit(); rings.commit(); floor.commit()
      if (pop > 0 && pop < 1) lights.add(lightA.copy(from!).setY(from!.y + .8), '#cfd6ff', 2.6 * (1 - pop), 3.5)
      else if (thread && progress > .08 && progress < .5) lights.add(arc(clamp01((progress - .08) / .32), lightA), '#dfe5ff', 1.4, 3)
      if (land > 0 && land < 1) lights.add(lightB.copy(to).setY(to.y + .8), '#cfd6ff', .6 + 2.2 * landGlow, 3.5)
      else if (settled > .05) lights.add(lightB.copy(to).setY(to.y + .6), '#cfd6ff', .7 * settled, 3)
    },
    dispose() { dispose(group) },
  }
}

// ---------------------------------------------------------------------------
// Духовное оружие
// ---------------------------------------------------------------------------

function createSpiritualWeapon(cue: ChannelCue, actors: readonly Actor[], map: TacticalMap): Effect | null {
  if (cue.channelType !== 'summon') return null
  const summon = actorFor(actors, cue.targetId)
  const place = cue.position ?? summon
  if (!place || !visible(map, place)) return null
  const detail = detailOf(cue)
  const { track, material, dispose } = resources()
  const group = new THREE.Group()
  const lights = effectLightRig(group, detail)
  const feet = visualPoint(map, place, null, .03)
  const caster = actorFor(actors, cue.actorId)
  // Замах — от заклинателя вперёд; без него — вдоль доски.
  const forward = new THREE.Vector3(1, 0, 0)
  if (caster && visible(map, caster)) {
    forward.set(feet.x - (caster.x + .5), 0, feet.z - (caster.y + .5))
    if (forward.lengthSq() < 1e-6) forward.set(1, 0, 0)
    forward.normalize()
  }
  const side = new THREE.Vector3().crossVectors(UP, forward).normalize()
  const linkCount = byDetail(detail, 7, 5, 4)
  const flangeCount = byDetail(detail, 6, 6, 4)
  const trailCount = byDetail(detail, 8, 6, 4)
  const moteCount = byDetail(detail, 18, 10, 5)
  const shaft = 1.2
  const linkStep = shaft / linkCount
  const level = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2)
  const twist = new THREE.Quaternion().setFromAxisAngle(UP, Math.PI / 2)
  const align = new THREE.Quaternion()
  const linkTurn = new THREE.Quaternion()
  const axis = new THREE.Vector3()
  const across = new THREE.Vector3()
  const pivot = new THREE.Vector3()
  const grip = new THREE.Vector3()
  const head = new THREE.Vector3()

  const linkMaterial = material(additive(glow('#7fc0ff', 1.35), .85))
  const flangeMaterial = material(additive(glow('#8cc8ff', 1.3), .8))
  const coreMaterial = material(additive(glow('#cfeaff', 1.2), .6))
  const trailMaterial = material(additive(glow('#7cbcff', 1.2), .55))
  const moteMaterial = material(additive(glow('#d4ecff', 2.2), 1))
  const sigilMaterial = material(additive(glow('#86c2ff', 1.3), .65))
  const floorMaterial = material(additive(glow('#6aa8f0', 1), .45, { vertexColors: true }))
  const links = batch(group, track(new THREE.TorusGeometry(1, .22, 6, byDetail(detail, 16, 12, 10))), linkMaterial, linkCount)
  const rod = track(rodGeometry(1, 5))
  const flanges = batch(group, rod, flangeMaterial, flangeCount + 1)
  const cores = batch(group, track(new THREE.SphereGeometry(1, byDetail(detail, 12, 9, 7), 7)), coreMaterial, 3)
  const trail = batch(group, rod, trailMaterial, trailCount)
  const motes = batch(group, track(new THREE.OctahedronGeometry(1, 0)), moteMaterial, moteCount)
  const sigil = batch(group, track(new THREE.TorusGeometry(1, .025, 6, byDetail(detail, 40, 28, 18))), sigilMaterial, 2)
  const floor = batch(group, track(softDiscGeometry(byDetail(detail, 14, 10, 8))), floorMaterial, 1)

  /** Угол оружия от вертикали к «вперёд»: покой, замах назад, удар, возврат. */
  const angleAt = (p: number) => -.35 - .75 * smoothstep(.28, .42, p) + 2.5 * easeOutCubic((p - .42) / .16) - 1.25 * smoothstep(.6, .82, p)
  /** Рукоять и навершие оружия при угле angle (пишет в grip и head). */
  const pose = (p: number, angle: number) => {
    pivot.copy(feet).setY(feet.y + 1.3 + .05 * Math.sin(p * 14))
    axis.copy(UP).multiplyScalar(Math.cos(angle)).addScaledVector(forward, Math.sin(angle))
    grip.copy(pivot).addScaledVector(axis, -.4)
    head.copy(grip).addScaledVector(axis, shaft + .06)
  }

  return {
    group,
    update(progressValue) {
      const progress = clamp01(progressValue)
      lights.clear()
      group.visible = progress > 0 && progress < 1
      const shown = smoothstep(.1, .3, progress) * (1 - smoothstep(.88, .98, progress))
      const angle = angleAt(progress)
      pose(progress, angle)
      align.setFromUnitVectors(UP, axis)
      // Звенья рукояти загораются от рукояти к навершию.
      for (let k = 0; k < linkCount; k += 1) {
        const born = smoothstep(.1 + k * .03, .16 + k * .03, progress) * (1 - smoothstep(.88, .98, progress))
        if (born <= .02) { links.hide(k); continue }
        pointA.copy(grip).addScaledVector(axis, (k + .5) * linkStep)
        linkTurn.copy(align)
        if (k % 2) linkTurn.multiply(twist)
        const size = .9 + .1 * born
        links.place(k, pointA, .08 * size, .12 * size, .08 * size, born, linkTurn)
      }
      // Навершие булавы: шесть рёбер вокруг оси и шип.
      const crown = smoothstep(.26, .36, progress) * (1 - smoothstep(.88, .98, progress))
      for (let k = 0; k < flangeCount; k += 1) {
        if (crown <= .02) { flanges.hide(k); continue }
        const turn = k / flangeCount * Math.PI * 2
        across.copy(side).multiplyScalar(Math.cos(turn)).addScaledVector(pointE.crossVectors(axis, side), Math.sin(turn))
        pointB.copy(head).addScaledVector(axis, -.16).addScaledVector(across, .08 * crown)
        pointC.copy(head).addScaledVector(axis, .06).addScaledVector(across, .22 * crown)
        flanges.stretch(k, pointB, pointC, .042, crown)
      }
      if (crown > .02) flanges.stretch(flangeCount, head, pointB.copy(head).addScaledVector(axis, .3 * crown), .03, crown)
      else flanges.hide(flangeCount)
      if (crown > .02) {
        cores.place(0, head, .07, undefined, undefined, .5 * crown)
        cores.place(1, head, .3, undefined, undefined, .12 * crown)
      } else { cores.hide(0); cores.hide(1) }
      // Вспышка удара в конце замаха.
      const strike = (progress - .52) / .2
      if (strike > 0 && strike < 1) cores.place(2, head, .14 + .14 * strike, undefined, undefined, .45 * Math.sin(Math.PI * strike) * (1 - .4 * strike))
      else cores.hide(2)
      // След замаха: дуга навершия за последние мгновения.
      const sweep = smoothstep(.42, .46, progress) * (1 - smoothstep(.6, .76, progress))
      for (let k = 0; k < trailCount; k += 1) {
        if (sweep <= .02) { trail.hide(k); continue }
        const late = Math.min(progress, .6)
        const a = late - k * .018
        const b = late - (k + 1) * .018
        pose(progress, angleAt(a)); pointB.copy(head)
        pose(progress, angleAt(b)); pointC.copy(head)
        trail.stretch(k, pointB, pointC, .08 * (1 - .6 * k / trailCount), sweep * (1 - k / trailCount))
      }
      pose(progress, angle)
      // Свет собирается в оружие по спирали, в конце уходит вверх.
      for (let k = 0; k < moteCount; k += 1) {
        const share = (k + .5) / moteCount
        const gather = (progress - .02 - .14 * noise(k * 1.7)) / .26
        const rise = (progress - .82 - .08 * noise(k * 3.1)) / .16
        if (gather > 0 && gather < 1) {
          pointB.copy(grip).addScaledVector(axis, shaft * share)
          const swirl = k * 2.4 + gather * 4
          const radius = 1.1 * (1 - easeOutCubic(gather))
          pointA.copy(pointB).addScaledVector(side, Math.cos(swirl) * radius).addScaledVector(forward, Math.sin(swirl) * radius)
          pointA.y += -.5 * (1 - gather)
          motes.place(k, pointA, .03, undefined, undefined, Math.sin(Math.PI * gather) ** .5)
        } else if (rise > 0 && rise < 1 && progress < .985) {
          pointA.copy(grip).addScaledVector(axis, shaft * share).addScaledVector(side, .12 * signed(k * 2.7))
          pointA.y += .6 * rise
          motes.place(k, pointA, .028 * (1 - .4 * rise), undefined, undefined, 1 - rise)
        } else motes.hide(k)
      }
      // Знак на полу под оружием.
      const mark = smoothstep(.04, .24, progress) * (1 - smoothstep(.84, .99, progress))
      for (let k = 0; k < 2; k += 1) {
        if (mark <= .02) { sigil.hide(k); continue }
        const radius = (k ? .38 : .56) * (.8 + .2 * mark)
        spin.setFromAxisAngle(UP, (k ? -1 : 1) * progress * 2).multiply(level)
        sigil.place(k, pointA.copy(feet).setY(feet.y + .03 + .01 * k), radius, radius, radius, mark * (k ? .8 : 1), spin)
      }
      if (mark > .02) floor.place(0, feet, .6, 1, .6, .7 * mark)
      else floor.hide(0)
      links.commit(); flanges.commit(); cores.commit(); trail.commit(); motes.commit(); sigil.commit(); floor.commit()
      if (shown > .05) lights.add(lightA.copy(head), '#8fc8ff', 1.6 * shown, 3.5)
      if (strike > 0 && strike < 1) lights.add(lightB.copy(head), '#cfe8ff', 2.2 * Math.sin(Math.PI * strike), 3)
    },
    dispose() { dispose(group) },
  }
}

export const BOLT_SHOWCASE: ShowcaseTable = {
  'fire-bolt': { kind: 'projectile', create: (cue, actors, map) => cue.kind === 'projectile' ? createFireBolt(cue, actors, map) : null },
  'guiding-bolt': { kind: 'projectile', create: (cue, actors, map) => cue.kind === 'projectile' ? createGuidingBolt(cue, actors, map) : null },
  'scorching-ray': { kind: 'beam', create: (cue, actors, map) => cue.kind === 'beam' ? createScorchingRay(cue, actors, map) : null },
  'eldritch-blast': { kind: 'beam', create: (cue, actors, map) => cue.kind === 'beam' ? createEldritchBlast(cue, actors, map) : null },
  'sacred-flame': { kind: 'channel', create: (cue, actors, map) => cue.kind === 'channel' ? createSacredFlame(cue, actors, map) : null },
  'healing-word': { kind: 'channel', create: (cue, actors, map) => cue.kind === 'channel' ? createHealingWord(cue, actors, map) : null },
  'misty-step': { kind: 'channel', create: (cue, actors, map) => cue.kind === 'channel' ? createMistyStep(cue, actors, map) : null },
  'spiritual-weapon': { kind: 'channel', create: (cue, actors, map) => cue.kind === 'channel' ? createSpiritualWeapon(cue, actors, map) : null },
}
