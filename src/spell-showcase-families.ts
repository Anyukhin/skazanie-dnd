/**
 * Семейные 3D-эффекты заклинаний (этап Г3) — приём «Огненного шара» для всех
 * заклинаний каталога без авторского эффекта: аддитивные светящиеся слои
 * (ядро, тело, ореол), свет из пула доски, частицы стихии и остаток на полу.
 *
 * Семейство = форма × стихия (`src/spell-families.ts`). Форма задаёт
 * геометрию и движение — у каждой своё:
 *
 * - снаряд — сгусток с хвостом по дуге (огонь и кислота навесом, холод и сила
 *   прямо, молния ломано, некротика и психика волной), всплеск и пятно на полу;
 * - луч — прямой жгут до цели, по нему бегут бусины витка, кольцо удара;
 *   цепь ветвится от первой цели;
 * - конус — веер на полу, дуга фронта бежит от рук, частицы брызгами;
 * - линия — копьё бежит по клеткам, за ним витки и остаток по всей линии;
 * - взрыв — частицы стягиваются к центру, вспышка, купол и ударная волна,
 *   россыпь по клеткам;
 * - столб — луч падает сверху в цилиндр, кольцо по полу;
 * - поле — частицы оседают сверху, контур загорается, второе кольцо
 *   стягивается к середине (без взрыва);
 * - аура — полоса расходится от носителя, частицы кружат по краю;
 * - касание — разряд из ладони, стихия обвивает цель;
 * - удар по цели — росчерки сходятся к цели сверху, вспышка у груди;
 * - исцеление — кольцо поднимается по телу в венец, свет оседает дождём;
 * - оберег — шесть граней щита поднимаются и смыкаются вокруг;
 * - усиление — три витка обвивают тело снизу вверх и сходятся у руки;
 * - ослабление — кольца-оковы опускаются и стягиваются к ногам, тень под целью;
 * - очарование — нить от заклинателя, наклонный венец и «восьмёрка» у головы;
 * - страх — тёмные шипы выбрасываются из цели и дрожат, тень расползается;
 * - призыв — круг со спицами на полу, столб частиц поднимается и вспыхивает;
 * - телепорт — частицы стягиваются в точку ухода, нить, кольцо прибытия;
 * - знак — круг с засечками вращается у груди, складывается и уходит вверх.
 *
 * Стихия даёт цвет, форму частиц и их движение: огонь поднимается языками,
 * холод падает гранями, молния скачет, гром расходится кольцами, кислота
 * капает, яд стелется, некротика втягивается, излучение вспыхивает лучиками,
 * сила кружит гранями, психика вьётся, физический урон разлетается обломками
 * (камень, клинки, вода, ветер, рой).
 *
 * Правила те же, что у авторских эффектов (`spell-showcase-kit.ts`): клетки и
 * цели — только из такта; скрытая точка — `null`, частично скрытая область —
 * `null` (прежний путь); повторяющиеся детали — `batch`; свет — не больше двух
 * источников; `update` не выделяет память. Середина прозрачна, яркое — край:
 * фигурки не закрываются, непрозрачных плиток нет.
 */

import * as THREE from 'three'
import { beamPoints, effectLightRig, lineSegments, visiblePath, visualPoint } from './board3d-spell-effects'
import { terrainHeightAt } from './board3d-terrain'
import { actorPresentationCenter, actorPresentationSize } from './tactical-ui'
import { cellAt, revealedAt } from './tactical-map-client'
import { projectileEndpoints, projectileVolley, spellChannelTargetIds, spellIdFromEffect } from './spell-effects'
import { familyBeat, spellFamilyOf, type ElementMotion, type SpellFamily, type SpellForm } from './spell-families'
import { motifLayer, type MotifAnchor } from './spell-showcase-motifs'
import { gestureTrails } from './spell-gesture-trails'
import { sculptureFor, sculptureLayer } from './spell-sculptures'
import { radiance } from './spell-showcase-radiance'
import { crystalLayer } from './spell-showcase-crystal'
import { mistTraceVisible } from './spell-mist'
import {
  clamp01, smoothstep, easeOutCubic, noise, signed, pointA, pointB, pointC, glow, additive, resources, batch,
  rodGeometry, softDiscGeometry, fanGeometry, flameGeometry, columnGeometry, actorFor, visible, detailOf, byDetail,
  openCells, spread, UP,
  type Actor, type Effect, type BurstCue, type ProjectileCue, type ChannelCue,
} from './spell-showcase-kit'
import type { TacticalMap } from './types'
import type { BoardPoint, CombatAnimationCue, SpellAnimationCue } from './combat-animation'

type BeamCue = Extract<SpellAnimationCue, { kind: 'beam' }>
type AuraCue = Extract<SpellAnimationCue, { kind: 'aura' }>

// Свои временные значения кадра: update() не выделяет память.
const pointD = new THREE.Vector3()
const pointE = new THREE.Vector3()
const lightA = new THREE.Vector3()
const turn = new THREE.Quaternion()
const tilt = new THREE.Quaternion()
const euler = new THREE.Euler()
const FLAT = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2)
const TAU = Math.PI * 2

// ---------------------------------------------------------------------------
// Геометрии семейства
// ---------------------------------------------------------------------------

/** Плоское кольцо на полу: светится середина полосы, края гаснут. */
function bandGeometry(width: number, segments: number) {
  const geometry = new THREE.RingGeometry(Math.max(.001, 1 - width), 1, segments, 2)
  geometry.rotateX(-Math.PI / 2)
  const positions = geometry.getAttribute('position') as THREE.BufferAttribute
  const colors = new Float32Array(positions.count * 3)
  for (let index = 0; index < positions.count; index += 1) {
    const r = Math.hypot(positions.getX(index), positions.getZ(index))
    const level = clamp01(1 - Math.abs((r - (1 - width / 2)) / (width / 2))) ** 1.4
    colors[index * 3] = colors[index * 3 + 1] = colors[index * 3 + 2] = level
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3))
  return geometry
}

/** Купол с ярким краем и прозрачной макушкой: сверху фигурки внутри видны. */
function shellGeometry(segments: number) {
  const geometry = new THREE.SphereGeometry(1, segments, Math.max(4, Math.floor(segments / 2)), 0, TAU, 0, Math.PI / 2)
  const normals = geometry.getAttribute('normal') as THREE.BufferAttribute
  const colors = new Float32Array(normals.count * 3)
  for (let index = 0; index < normals.count; index += 1) {
    const level = .03 + .97 * (1 - Math.abs(normals.getY(index))) ** 2.4
    colors[index * 3] = colors[index * 3 + 1] = colors[index * 3 + 2] = level
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3))
  return geometry
}

/** Столб сверху: яркий у пола, мягко гаснет к верху; высота 1. */
function shaftGeometry(segments: number) {
  const geometry = new THREE.CylinderGeometry(1, 1, 1, segments, 8, true)
  geometry.translate(0, .5, 0)
  const positions = geometry.getAttribute('position') as THREE.BufferAttribute
  const colors = new Float32Array(positions.count * 3)
  for (let index = 0; index < positions.count; index += 1) {
    const y = clamp01(positions.getY(index))
    const level = smoothstep(0, .06, y) * (1 - y) ** 1.7
    colors[index * 3] = colors[index * 3 + 1] = colors[index * 3 + 2] = level
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3))
  return geometry
}

/** Грань щита: шестиугольная рамка в плоскости XY. */
function plateGeometry() {
  return new THREE.RingGeometry(.72, 1, 6, 1)
}

/** Частица стихии — своя форма у каждой стихии и материала. */
function moteGeometry(family: SpellFamily, detail: string) {
  const fine = detail === 'full'
  if (family.matter === 'stone') return new THREE.DodecahedronGeometry(1, 0)
  if (family.matter === 'vine') return new THREE.OctahedronGeometry(1, 0).scale(.7, 1.65, .25)
  if (family.matter === 'shadow') return new THREE.ConeGeometry(.7, 2.2, 5)
  if (family.matter === 'blade') {
    const geometry = new THREE.OctahedronGeometry(1, 0)
    geometry.scale(.22, 1.6, .5)
    return geometry
  }
  if (family.matter === 'wind') return rodGeometry(1, 4).translate(0, -.5, 0).scale(.25, 2.2, .25)
  if (family.matter === 'water') return new THREE.SphereGeometry(1, fine ? 7 : 5, 4).scale(.8, 1.4, .8)
  switch (family.element) {
    case 'fire': return flameGeometry(fine ? 6 : 5)
    case 'cold': return new THREE.OctahedronGeometry(1, 0).scale(.5, 1.5, .5)
    case 'lightning': return rodGeometry(1, 4).translate(0, -.5, 0).scale(.18, 2.6, .18)
    case 'thunder': return new THREE.TorusGeometry(1, .16, 4, fine ? 12 : 8)
    case 'acid': return new THREE.SphereGeometry(1, fine ? 7 : 5, 4).scale(.75, 1.35, .75)
    case 'poison': return new THREE.IcosahedronGeometry(1, 0)
    case 'radiant': return new THREE.OctahedronGeometry(1, 0).scale(.32, 1.8, .32)
    case 'force': return new THREE.OctahedronGeometry(1, 0).scale(1, 1.25, .3)
    case 'psychic': return new THREE.TorusGeometry(1, .22, 4, fine ? 10 : 7)
    default: return new THREE.SphereGeometry(1, fine ? 7 : 5, 4)
  }
}

/** Размер частицы стихии: дым крупнее, искра молнии тоньше. */
function moteSize(family: SpellFamily) {
  if (family.matter === 'swarm') return .022
  if (family.matter === 'wind') return .05
  if (family.element === 'poison') return .09
  if (family.element === 'thunder' || family.element === 'psychic') return .07
  if (family.element === 'fire') return .085
  return .045
}

// ---------------------------------------------------------------------------
// Движение частиц стихии
// ---------------------------------------------------------------------------

/**
 * Точка частицы стихии на её жизни `age` (0…1) вокруг `anchor`; возвращает
 * множитель размера. `spread` — радиус разлёта в клетках.
 */
function moteAt(motion: ElementMotion, anchor: THREE.Vector3, age: number, seed: number, spreadRadius: number, out: THREE.Vector3) {
  const angle = seed * TAU
  const reach = spreadRadius * (.3 + .7 * noise(seed * 3.17 + .4))
  const c = Math.cos(angle), s = Math.sin(angle)
  switch (motion) {
    case 'rise': {
      const sway = Math.sin(age * 8 + seed * 11) * .06
      out.set(anchor.x + c * reach * .7 + sway, anchor.y + age * 1.05, anchor.z + s * reach * .7 - sway)
      return 1 - .65 * age
    }
    case 'fall': {
      out.set(anchor.x + c * reach, anchor.y + (1 - age) * 1.15 + .02, anchor.z + s * reach)
      return 1 - .25 * age
    }
    case 'jitter': {
      const step = Math.floor(age * 9)
      out.set(anchor.x + signed(seed * 7.1 + step) * reach, anchor.y + .08 + noise(seed * 5.3 + step) * .85, anchor.z + signed(seed * 11.7 + step) * reach)
      return step % 2 ? .55 : 1
    }
    case 'ripple': {
      const radius = reach * (.25 + age)
      out.set(anchor.x + c * radius, anchor.y + .05 + .25 * Math.sin(Math.PI * age), anchor.z + s * radius)
      return .6 + age
    }
    case 'drip': {
      out.set(anchor.x + c * reach * .6, anchor.y + .85 * (1 - age * age), anchor.z + s * reach * .6)
      return 1
    }
    case 'drift': {
      const radius = reach * (.35 + .65 * age)
      out.set(anchor.x + c * radius, anchor.y + .12 + .32 * age, anchor.z + s * radius)
      return .9 + .8 * age
    }
    case 'pull': {
      const radius = (spreadRadius + .25) * (1 - age)
      const a = angle + age * 3.2
      out.set(anchor.x + Math.cos(a) * radius, anchor.y + .55 * (1 - age) + .1, anchor.z + Math.sin(a) * radius)
      return .5 + .6 * age
    }
    case 'glint': {
      const radius = reach * easeOutCubic(age)
      out.set(anchor.x + c * radius, anchor.y + .15 + .7 * noise(seed * 9.1) + .25 * age, anchor.z + s * radius)
      return Math.sin(Math.PI * age) ** .5 * 1.3
    }
    case 'facet': {
      const a = angle + age * 4.2
      out.set(anchor.x + Math.cos(a) * reach * .9, anchor.y + .2 + .45 * noise(seed * 4.3) + .2 * age, anchor.z + Math.sin(a) * reach * .9)
      return 1
    }
    case 'spiral': {
      const a = angle + age * 8.5
      const radius = .18 + reach * .6 * (1 - .5 * age)
      out.set(anchor.x + Math.cos(a) * radius, anchor.y + .1 + age * .95, anchor.z + Math.sin(a) * radius)
      return 1 - .4 * age
    }
    case 'scatter': {
      const radius = reach * 1.25 * age
      const height = Math.max(0, .95 * age - 1.05 * age * age) * (1 + noise(seed * 2.3))
      out.set(anchor.x + c * radius, anchor.y + .03 + height, anchor.z + s * radius)
      return 1
    }
    default: {
      out.set(anchor.x + c * reach + Math.sin(age * 5 + seed * 7) * .05, anchor.y + .1 + .6 * age, anchor.z + s * reach)
      return 1 - .5 * age
    }
  }
}

// ---------------------------------------------------------------------------
// Общая основа семейного эффекта
// ---------------------------------------------------------------------------

type Rig = ReturnType<typeof rigFor>

function rigFor(cue: SpellAnimationCue, family: SpellFamily, map: TacticalMap) {
  const detail = detailOf(cue)
  const { track, material, dispose } = resources()
  const group = new THREE.Group()
  const lights = effectLightRig(group, detail)
  const { palette } = family
  // Пересвет — частая ошибка: тело около 1,3, ядро ярче, ореол слабее.
  const mats = {
    core: material(additive(glow(palette.core, 1.7), .85)),
    body: material(additive(glow(palette.body, 1.35), .55)),
    bodyColors: material(additive(glow(palette.body, 1.3), .55, { vertexColors: true, side: THREE.DoubleSide })),
    halo: material(additive(glow(palette.halo, 1.15), .42)),
    floor: material(additive(glow(palette.residue, 1.25), .7, { vertexColors: true })),
    mote: material(additive(glow(palette.body, 2), .95)),
    line: material(additive(glow(palette.body, 1.8), .85)),
  }
  const geo = {
    sphere: track(new THREE.SphereGeometry(1, byDetail(detail, 12, 9, 7), byDetail(detail, 8, 6, 5))),
    rod: track(rodGeometry(1, byDetail(detail, 6, 5, 4))),
    disc: track(softDiscGeometry(byDetail(detail, 16, 12, 8))),
    torus: track(new THREE.TorusGeometry(1, .045, 5, byDetail(detail, 28, 20, 14))),
    mote: track(moteGeometry(family, detail)),
  }
  // Каждой частице — свой постоянный поворот (создаются один раз, не в кадре).
  const orientations = Array.from({ length: 64 }, (_, index) => new THREE.Quaternion().setFromEuler(new THREE.Euler(signed(index * 3.1) * 1.2, noise(index * 1.7) * TAU, signed(index * 5.3) * 1.2)))
  group.userData.family = family.key
  group.userData.form = family.form
  return { map, cue, family, detail, track, material, dispose, group, lights, mats, geo, orientations, size: moteSize(family) }
}

/** Слой частиц стихии: место, размер и яркость считает `moteAt`. */
function motesLayer(rig: Rig, count: number) {
  const layer = batch(rig.group, rig.geo.mote, rig.mats.mote, count)
  const { family, orientations, size } = rig
  const vertical = family.element === 'acid' || family.matter === 'water' || family.element === 'fire'
  return {
    layer,
    /** Частица `slot` на жизни `age` вокруг `anchor`; вне жизни — скрыта. */
    emit(slot: number, anchor: THREE.Vector3, age: number, seed: number, spreadRadius: number, level: number, scale = 1) {
      if (age <= 0 || age >= 1 || level <= .01) { layer.hide(slot); return }
      const grow = moteAt(family.motion, anchor, age, seed, spreadRadius, pointE)
      const fade = Math.sin(Math.PI * age) ** .6 * level
      const r = size * scale * grow
      if (family.motion === 'facet' || family.motion === 'jitter' || family.motion === 'fall' || family.motion === 'scatter' || family.motion === 'glint') {
        turn.setFromAxisAngle(UP, age * 5 + seed * 9).multiply(orientations[slot % orientations.length])
        layer.place(slot, pointE, r, r, r, fade, turn)
      } else if (vertical) layer.place(slot, pointE, r, r, r, fade)
      else layer.place(slot, pointE, r, r, r, fade, orientations[slot % orientations.length])
    },
    hide: (slot: number) => layer.hide(slot),
    commit: () => layer.commit(),
    count: layer.mesh.count,
  }
}

/** Остаток на полу: мягкие пятна с разбросом по точкам. */
function residueLayer(rig: Rig, points: readonly THREE.Vector3[], scale: number) {
  const layer = batch(rig.group, rig.geo.disc, rig.mats.floor, Math.max(1, points.length))
  const seeds = points.map((_, index) => noise(index * 7.31 + 2.1))
  return {
    /** Пятно `index` проявляется к `appear` и гаснет к концу эффекта. */
    update(progress: number, appear: (index: number) => number, level: number) {
      points.forEach((point, index) => {
        const shown = appear(index)
        if (shown <= .01) { layer.hide(index); return }
        const seed = seeds[index]
        pointA.set(point.x + signed(seed * 9) * .18, point.y + .012 + index * .0004, point.z + signed(seed * 13) * .18)
        const r = scale * (.55 + .5 * seed) * (.6 + .4 * easeOutCubic(shown))
        // Тлеет неровно: у каждого пятна свой ритм.
        const flicker = .75 + .25 * Math.sin(progress * 22 + seed * 40)
        layer.place(index, pointA, r, 1, r, shown * level * flicker)
      })
      layer.commit()
    },
  }
}

/** Видимая точка существа: ноги, грудь, макушка, ширина. */
type Body = { feet: THREE.Vector3; chest: THREE.Vector3; head: THREE.Vector3; width: number; seed: number }

function bodyOf(map: TacticalMap, point: BoardPoint, actor: Actor | null | undefined, index: number): Body {
  const feet = visualPoint(map, point, actor, .03)
  const width = actor ? actorPresentationSize(map, actor, point) : 1
  return {
    feet,
    chest: feet.clone().setY(feet.y + .78 * Math.max(1, width * .8)),
    head: feet.clone().setY(feet.y + 1.25 * Math.max(1, width * .8)),
    width,
    seed: noise(index * 4.7 + 1.3),
  }
}

/** Исход цели из такта: промах и перехват — заклинание цель не взяло. */
function missed(cue: SpellAnimationCue, targetId: string | undefined) {
  const outcome = targetId ? cue.targetOutcomes?.[targetId] : undefined
  return outcome === 'miss' || outcome === 'blocked'
}

function confirmed(cue: SpellAnimationCue, targetId: string | undefined) {
  const outcome = targetId ? cue.targetOutcomes?.[targetId] : undefined
  return outcome === 'hit' || outcome === 'critical'
}

/** Цели канала: видимые получатели, иначе сам заклинатель. Скрытая цель — пропуск. */
function channelBodies(cue: ChannelCue, actors: readonly Actor[], map: TacticalMap, maximum: number, includeMisses = false) {
  // Чары в точке без получателя рисуем в этой точке, даже когда заклинатель виден.
  if (!cue.targetIds?.length && !cue.targetId && cue.position) {
    return visible(map, cue.position) ? [{ ...bodyOf(map, cue.position, null, 0), targetId: '' }] : []
  }
  const ids = spellChannelTargetIds(cue)
  const bodies: Array<Body & { targetId: string }> = []
  for (const id of ids) {
    if (bodies.length >= maximum) break
    if (!includeMisses && missed(cue, id)) continue
    const actor = actorFor(actors, id)
    if (!actor || !visible(map, actor)) continue
    bodies.push({ ...bodyOf(map, actor, actor, bodies.length), targetId: id })
  }
  return bodies
}

/** Есть ли у слоя хоть одна нарисованная деталь (скрытая — нулевая матрица). */
function anyDrawn(mesh: THREE.InstancedMesh) {
  const values = mesh.instanceMatrix.array
  for (let index = 0; index < mesh.count; index += 1) {
    const offset = index * 16
    if (values[offset] !== 0 || values[offset + 5] !== 0 || values[offset + 10] !== 0) return true
  }
  return false
}

// Ускорение зависит от пластики мотива. Момент контакта (.4 в familyBeat)
// остаётся общим для света, звука и отдачи фигуры. У летящих снарядов и
// переноса отдельная синхронизация, их временную шкалу здесь не меняем.
const cadence = {
  bloom: -.34, gather: .47, orbit: -.12, rise: .21,
  fall: .52, surge: -.56, pulse: .08, split: -.23,
}
function stagedBeat(family: SpellFamily, beat: number) {
  const motif = family.motif
  if (!motif || family.form === 'bolt' || family.form === 'ray') return beat
  const release = beat > .4
  const span = release ? .6 : .4
  const u = (beat - (release ? .4 : 0)) / span
  const curve = cadence[motif.movement] + (motif.count - 4) * .056
  return beat + span * u * (1 - u) * curve * (release ? .74 : -1)
}

function finish(rig: Rig, anchors: readonly MotifAnchor[], update: (progress: number) => void): Effect {
  const { motif, palette } = rig.family
  const design = sculptureFor(spellIdFromEffect(rig.cue.spellId))
  const quiet = rig.cue.motion === 'reduced'
  let strokes: ((time: number) => void) | undefined
  if (motif && anchors.length) {
    rig.group.userData.spellMotif = design?.shape ?? motif.shape
    strokes = design
      ? sculptureLayer(rig, design, motif, palette.body, anchors, !quiet && rig.detail === 'full')
      : motifLayer(rig, motif, palette.body, anchors, quiet ? 'minimal' : rig.detail)
  }
  // У одиночной скульптуры сохраняем и траекторию исходного мотива.
  // Например, цепи падают на венец, грани призмы расходятся от маски.
  const accents = motif && anchors.length && !quiet && (design?.layout === 'single' || design?.layout === 'crown')
    ? motifLayer(rig, motif, palette.body, anchors, 'minimal') : undefined
  // Траектория и плечи крыльев уже есть в объёме. Второй рисунок на полу
  // удваивал залп и перекрывал ноги получателя надписью школы.
  if (rig.cue.motion !== 'reduced' && (rig.cue.kind === 'projectile' || rig.cue.kind === 'beam'
    || rig.cue.kind === 'channel')) rig.group.userData.astohanPrimary = true
  const gesture = motif && !quiet ? gestureTrails(spellIdFromEffect(rig.cue.spellId), motif, anchors,
    rig.map, rig.group, rig.geo.rod, rig.mats.line, rig.detail) : undefined
  const layers = rig.group.children.filter((child): child is THREE.InstancedMesh => (child as THREE.InstancedMesh).isInstancedMesh === true)
  return {
    group: rig.group,
    update(progressValue) {
      const progress = clamp01(progressValue)
      rig.lights.clear()
      rig.group.visible = progress > 0 && progress < 1
      // Перенос привязан к исчезновению и возврату фигурки на .4 и .6.
      // Повторная растяжка familyBeat уводила след за вернувшегося героя.
      const beat = rig.family.form === 'teleport' ? progress : stagedBeat(rig.family, familyBeat(progress))
      update(beat)
      strokes?.(quiet ? .58 : beat)
      accents?.(beat)
      gesture?.(beat)
      // Пустой слой не рисуется: видимость честная, отрисовка не тратится.
      for (const layer of layers) layer.visible = anyDrawn(layer)
    },
    dispose() { rig.dispose(rig.group) },
  }
}

const hand = (map: TacticalMap, actor: Actor | null | undefined, point: BoardPoint) => visualPoint(map, point, actor, .95)

// ---------------------------------------------------------------------------
// Снаряд

// Высота дуги, ускорение, длина хвоста и радиус сердцевины. У луча холода
// почти прямой след, у брызг — навес и падение, у стрелы — узкое остриё.
// Изменяется только положение внутри такта, пуск и прилёт остаются на месте.
const flights: Readonly<Record<string, readonly [number, number, number, number]>> = {
  'acid-splash': [1.06, 1.26, .23, .115],
  'chill-touch': [-.44, .75, .48, .091],
  'ray-of-frost': [.015, .82, .64, .057],
  'produce-flame': [.71, 1.16, .43, .122],
  'jims-magic-missile': [.32, 1.45, .26, .068],
  'ray-of-sickness': [.08, .68, .54, .071],
  'chaos-bolt': [.18, 1.12, .39, .097],
  'chromatic-orb': [.49, 1.54, .21, .149],
  'melf-s-acid-arrow': [.13, .94, .58, .054],
}
// ---------------------------------------------------------------------------

function createBolt(cue: ProjectileCue, actors: readonly Actor[], map: TacticalMap, family: SpellFamily): Effect | null {
  const { from: origin, fromActor: source, targets } = projectileEndpoints(cue, actors)
  if (!origin || !visible(map, origin)) return null
  // Сначала распределяем залп, затем отбрасываем невидимые траектории.
  // Иначе скрытый снаряд ошибочно доставался бы открытой цели.
  const volley = projectileVolley(cue, targets, byDetail(detailOf(cue), 8, 5, 3))
  const reachable = volley.filter(({ target }) => {
    const shot = targets[target]
    return shot && (!shot.targetId || visible(map, shot.toActor)) && visible(map, shot.to) && visiblePath(map, origin, shot.to)
  })
  if (!reachable.length) return null
  const rig = rigFor(cue, family, map)
  const { detail, group, mats, geo } = rig
  const start = hand(map, source, origin)
  const shots = reachable.map(({ target, lane, lanes }, index) => {
    const { to: point, toActor, targetId } = targets[target]
    const body = bodyOf(map, point, toActor, index)
    const miss = Boolean(toActor) && missed(cue, targetId)
    const flat = new THREE.Vector3(body.chest.x - start.x, 0, body.chest.z - start.z)
    const forward = flat.lengthSq() > 1e-8 ? flat.normalize() : new THREE.Vector3(1, 0, 0)
    const side = new THREE.Vector3(forward.z, 0, -forward.x)
    const end = body.chest.clone()
    const floor = body.feet.clone()
    if (miss) {
      end.lerp(start, .18)
      end.y = terrainHeightAt(map, Math.floor(end.x), Math.floor(end.z)) + .06
      floor.set(end.x, end.y - .03, end.z)
    }
    const launch = .08 + index * .06
    const bend = .24 * (lane - (lanes - 1) / 2)
    return { end, floor, side, lane, bend, miss, hit: !miss && confirmed(cue, targetId), launch, arrival: launch + .27, seed: noise(index * 3.3 + 1) }
  })
  // Траектория по стихии: навес, прямо, ломано или волной.
  const motion = family.motion
  const spell = spellIdFromEffect(cue.spellId)
  const flight = cue.motion === 'reduced' ? undefined : flights[spell]
  const arc = flight ? flight[0] : family.motif?.movement === 'fall' ? .92
    : family.motif?.movement === 'surge' ? .12
      : motion === 'rise' || motion === 'drip' || motion === 'scatter' ? .55 : motion === 'jitter' ? .12 : .2
  const wave = motion === 'pull' || motion === 'spiral' ? .22 : 0
  const pathAt = (shot: typeof shots[number], t: number, out: THREE.Vector3) => {
    if (flight) t = t ** flight[1]
    out.lerpVectors(start, shot.end, t)
    if (flight && spell === 'chaos-bolt') out.y += .32 * Math.sin(3 * TAU * t) * Math.sin(Math.PI * t)
    if (flight && spell === 'ray-of-sickness') out.y += .16 * Math.sin(2 * TAU * t) * Math.sin(Math.PI * t)
    out.addScaledVector(shot.side, shot.bend * Math.sin(Math.PI * t))
    out.y += Math.sin(Math.PI * t) * arc
    if (wave) out.addScaledVector(shot.side, Math.sin(t * TAU * 1.5 + shot.seed * 6) * wave * Math.sin(Math.PI * t))
    if (motion === 'jitter') {
      const step = Math.floor(t * 7)
      out.addScaledVector(shot.side, signed(step * 3.1 + shot.seed * 9) * .14 * Math.sin(Math.PI * t))
      out.y += signed(step * 5.7 + shot.seed) * .08 * Math.sin(Math.PI * t)
    }
    return out
  }
  const tailPieces = byDetail(detail, 7, 5, 3)
  const shedPer = byDetail(detail, 6, 4, 2)
  const burstPer = byDetail(detail, 10, 6, 3)
  const heads = batch(group, geo.sphere, mats.core, shots.length * 2)
  const luminous = cue.motion !== 'reduced'
  const crystal = luminous && spellIdFromEffect(cue.spellId) === 'ice-knife' ? crystalLayer(rig, shots.length) : null
  const halos = luminous ? radiance(group, rig, shots.length, family.palette.halo, .58) : batch(group, geo.sphere, mats.halo, shots.length)
  const wake = luminous ? radiance(group, rig, shots.length * tailPieces, family.palette.body, .21) : null
  const tails = batch(group, geo.rod, mats.body, shots.length * tailPieces)
  const motes = motesLayer(rig, shots.length * (shedPer + burstPer))
  const rings = batch(group, geo.torus, mats.halo, shots.length)
  const residue = residueLayer(rig, shots.map((shot) => shot.floor), .42)
  group.userData.shots = shots.length

  const anchors = crystal ? [] : shots.filter(shot => !shot.miss && !shot.lane).map(shot => ({ feet: shot.floor, delay: shot.arrival, strength: shot.hit ? 1 : .48 }))
  return finish(rig, anchors, (progress) => {
    let lightLevel = 0
    crystal?.clear()
    wake?.hideAll()
    shots.forEach((shot, index) => {
      const t = clamp01((progress - shot.launch) / (shot.arrival - shot.launch))
      const flying = progress >= shot.launch && t < 1
      // Замах: сгусток копится в руке до пуска.
      if (progress < shot.launch) {
        const ready = smoothstep(0, shot.launch, progress)
        heads.place(index, start, .05 * ready)
        halos.place(index, start, (luminous ? .62 : .14) * ready, undefined, undefined, ready * .7)
      } else if (flying) {
        pathAt(shot, t, pointA)
        const fade = shot.miss ? 1 - smoothstep(.8, 1, t) : 1
        if (crystal) {
          heads.hide(index)
          pathAt(shot, Math.min(1, t + .025), pointB)
          crystal.flight(index, pointA, pointB, t, fade * (.4 + .6 * smoothstep(0, .13, t)))
        } else heads.place(index, pointA, (flight?.[3] ?? .085) * fade)
        halos.place(index, pointA, (luminous ? .78 : .22) * fade, undefined, undefined, fade)
        if (fade > lightLevel) { lightLevel = fade; lightA.copy(pointA) }
      } else { heads.hide(index); halos.hide(index) }
      // Хвост: звенья по пройденному пути, сужаются к концу.
      for (let piece = 0; piece < tailPieces; piece += 1) {
        const slot = index * tailPieces + piece
        const span = (flight?.[2] ?? .34) / tailPieces
        const head = t - piece * span
        const trail = flying ? 1 : 1 - clamp01((progress - shot.arrival) / .12)
        if (progress < shot.launch || head <= 0 || trail <= .02) { tails.hide(slot); continue }
        pathAt(shot, clamp01(head), pointB)
        pathAt(shot, clamp01(head - span), pointC)
        tails.stretch(slot, pointC, pointB, .05 * (1 - piece / tailPieces * .7), (1 - piece / tailPieces) ** 1.2 * trail)
        wake?.place(slot, pointB, .52 - .25 * piece / tailPieces, undefined, undefined, (1 - piece / tailPieces) * trail)
      }
      // Хвост роняет частицы стихии.
      for (let grain = 0; grain < shedPer; grain += 1) {
        const slot = index * (shedPer + burstPer) + grain
        const born = shot.launch + (grain + .5) / shedPer * (shot.arrival - shot.launch)
        const age = (progress - born) / .26
        pathAt(shot, clamp01((born - shot.launch) / (shot.arrival - shot.launch)), pointC)
        motes.emit(slot, pointC, age, shot.seed + grain * .17, .12, .8, .7)
      }
      // Удар: вспышка, кольцо, брызги стихии — только по известному попаданию ярко.
      const struck = clamp01((progress - shot.arrival) / .22)
      const flash = progress >= shot.arrival && struck < 1 ? 1 - struck : 0
      const strength = shot.miss ? .35 : shot.hit ? 1 : .6
      if (progress >= shot.arrival && !shot.miss) {
        crystal?.fracture(index, shot.end, shot.floor.y, (progress - shot.arrival) / .56, strength)
        if (luminous && flash > .01) halos.place(index, shot.end, .53 + .46 * struck, undefined, undefined, flash * strength)
      }
      // Вспышка удара — только по известному попаданию; неизвестный исход —
      // сдержанное кольцо без вспышки, промах — брызги на полу за целью.
      if (flash > 0 && shot.hit) heads.place(shots.length + index, shot.end, .12 + .2 * easeOutCubic(struck), undefined, undefined, flash)
      else heads.hide(shots.length + index)
      if (flash > 0 && !shot.miss) {
        pointD.copy(shot.end)
        rings.place(index, pointD, .15 + .55 * easeOutCubic(struck) * strength, undefined, undefined, flash * strength, FLAT)
      } else rings.hide(index)
      for (let grain = 0; grain < burstPer; grain += 1) {
        const slot = index * (shedPer + burstPer) + shedPer + grain
        const age = (progress - shot.arrival - grain * .008) / .45
        motes.emit(slot, shot.miss ? shot.floor : shot.end, age, shot.seed * 7 + grain * .113, shot.miss ? .25 : .45, strength)
      }
      if (shot.hit && flash > lightLevel) { lightLevel = flash; lightA.copy(shot.end) }
      else if (!shot.hit && flash > 0 && progress < shot.arrival + .05 && .5 > lightLevel) { lightLevel = .5; pathAt(shot, .9, lightA) }
    })
    residue.update(progress, (index) => smoothstep(shots[index].arrival, shots[index].arrival + .08, progress) * (1 - smoothstep(.82, 1, progress)), .85)
    heads.commit(); halos.commit(); tails.commit(); motes.commit(); rings.commit()
    crystal?.commit(); wake?.commit()
    if (lightLevel > .05) rig.lights.add(lightA, family.palette.body, 2.6 * lightLevel, 3.5)
    if (progress < shots[0].launch + .05) rig.lights.add(start, family.palette.body, 1.6 * smoothstep(0, .1, progress), 3)
  })
}

// ---------------------------------------------------------------------------
// Луч
// ---------------------------------------------------------------------------

function createRay(cue: BeamCue, actors: readonly Actor[], map: TacticalMap, family: SpellFamily): Effect | null {
  const points = beamPoints(cue, actors)
  if (!points[0]?.point || !visible(map, points[0].point)) return null
  const segments = lineSegments(points, map, cue.chain, cue.chain && spellIdFromEffect(cue.spellId) === 'chain-lightning')
  if (!segments.length) return null
  const rig = rigFor(cue, family, map)
  const { detail, group, mats, geo } = rig
  const id = cue.motion === 'reduced' ? '' : spellIdFromEffect(cue.spellId)
  const storm = cue.motion !== 'reduced' && family.element === 'lightning'
  const lure = id === 'lightning-lure'
  const thread = id === 'witch-bolt'
  const needle = id === 'disintegrate'
  const siphon = id === 'enervation'
  const joints = storm ? byDetail(detail, 28, 17, 9)
    : family.motion === 'jitter' || family.motion === 'spiral' ? byDetail(detail, 9, 7, 5) : byDetail(detail, 5, 4, 3)
  const beads = byDetail(detail, 12, 8, 4)
  const beams = segments.map((segment, index) => {
    const along = new THREE.Vector3().subVectors(segment.to, segment.from)
    const length = Math.max(.1, along.length())
    along.multiplyScalar(1 / length)
    const side = new THREE.Vector3(along.z, 0, -along.x)
    if (side.lengthSq() < 1e-6) side.set(1, 0, 0)
    side.normalize()
    const lift = new THREE.Vector3().crossVectors(along, side).normalize()
    const facing = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), along)
    const floor = segment.to.clone().setY(terrainHeightAt(map, Math.floor(segment.to.x), Math.floor(segment.to.z)) + .03)
    // Цепь: следующий отрезок зажигается после предыдущего.
    const start = .18 + index * .05
    return { ...segment, along, side, lift, length, facing, floor, start, seed: noise(index * 5.1 + 2), miss: missed(cue, segment.targetId), hit: confirmed(cue, segment.targetId) }
  })
  const body = batch(group, geo.rod, storm ? rig.material(additive('#4e8dff', .74)) : mats.body, beams.length * joints)
  const core = batch(group, geo.rod, mats.core, beams.length * joints)
  const forks = Math.max(1, (family.motif?.count ?? 3) + byDetail(detail, 1, 0, -1))
  const twigs = byDetail(detail, 7, 5, 3)
  const coil = storm ? batch(group, geo.rod, rig.material(additive('#a3eaff', .92)), beams.length * forks * twigs)
    : batch(group, geo.sphere, mats.line, beams.length * beads)
  const mist = cue.motion !== 'reduced' ? radiance(group, rig, beams.length * (joints + 1) + 1,
    storm ? '#354aff' : family.palette.halo, storm ? .31 : .24) : null
  const flashes = batch(group, geo.sphere, mats.core, beams.length + 1)
  const rings = batch(group, geo.torus, mats.halo, beams.length)
  const impactPer = byDetail(detail, 8, 5, 3)
  const motes = motesLayer(rig, beams.length * impactPer)
  const residue = residueLayer(rig, beams.map((beam) => beam.floor), .38)
  const source = beams[0].from
  const pull = spellIdFromEffect(cue.spellId) === 'lightning-lure' || family.motion === 'pull'
  group.userData.segments = beams.map((beam) => [[beam.from.x, beam.from.z], [beam.to.x, beam.to.z]])
  let bucket = -1
  const offsets = new Float32Array(beams.length * (joints + 1) * 2)
  const reroll = (next: number) => {
    bucket = next
    beams.forEach((beam, index) => {
      for (let joint = 0; joint <= joints; joint += 1) {
        const t = joint / joints
        const taper = joint === 0 || joint === joints ? 0 : Math.sin(Math.PI * t) ** .5
        const amplitude = needle ? 0 : family.motion === 'jitter' ? .14 : family.motion === 'spiral' ? .1 : .035
        if (storm) {
          // Длинные изгибы канала держатся между вспышками, мелкие искры
          // меняются независимо. Обе конечные точки остаются на месте.
          const base = (index * (joints + 1) + joint) * 2
          const a = beam.seed * 7 + t * 11
          const swing = Math.min(1, beam.length * .32) * taper * (thread ? .46 : lure ? .64 : 1)
          offsets[base] = swing * (.29 * Math.sin(a) + .13 * Math.sin(2.4 * a) + .15 * signed(joint * 3.9 + next * 1.7))
          offsets[base + 1] = (lure ? -.48 * taper : 0) + swing * (.21 * Math.cos(a * 1.6) + .16 * signed(joint * 7.3 + next * 3.2))
          continue
        }
        offsets[(index * (joints + 1) + joint) * 2] = signed(joint * 7.3 + next * 3.1 + beam.seed * 11) * amplitude * taper
        offsets[(index * (joints + 1) + joint) * 2 + 1] = signed(joint * 4.1 + next * 9.7 + beam.seed * 5) * amplitude * taper
      }
    })
  }
  const jointAt = (index: number, joint: number, out: THREE.Vector3) => {
    const beam = beams[index]
    out.lerpVectors(beam.from, beam.to, joint / joints)
    const offset = (index * (joints + 1) + joint) * 2
    return out.addScaledVector(beam.side, offsets[offset]).addScaledVector(beam.lift, offsets[offset + 1])
  }

  const anchors = storm ? [] : beams.filter(beam => !beam.miss).map(beam => ({ feet: beam.floor, delay: beam.start + .08, strength: beam.hit ? 1 : .48 }))
  return finish(rig, anchors, (progress) => {
    const next = Math.floor(progress * (family.motion === 'jitter' ? 22 : 8))
    if (next !== bucket) reroll(next)
    const charge = smoothstep(0, .14, progress) * (1 - smoothstep(.18, .28, progress))
    mist?.hideAll()
    if (charge > .01) mist?.place(beams.length * (joints + 1), source, .36 + .42 * charge, undefined, undefined, charge)
    if (storm) coil.hideAll()
    flashes.place(beams.length, source, .06 + .1 * charge, undefined, undefined, Math.max(charge, .001))
    if (charge <= .01) flashes.hide(beams.length)
    let lightLevel = 0
    beams.forEach((beam, index) => {
      const reveal = clamp01((progress - beam.start) / .08)
      const hold = needle ? 1 - smoothstep(.43, .6, progress) : 1 - smoothstep(.72, .88, progress)
      const pulse = .75 + .25 * Math.sin(progress * 40 + index)
      const level = reveal * hold * pulse
      for (let joint = 0; joint < joints; joint += 1) {
        const slot = index * joints + joint
        if (level <= .02 || joint / joints > reveal) { body.hide(slot); core.hide(slot); continue }
        jointAt(index, joint, pointA)
        jointAt(index, joint + 1, pointB)
        const width = needle ? .033 : siphon ? .06 + .031 * Math.sin(progress * 29 + joint) : storm ? .051 + .014 * Math.sin(joint * 2 + bucket) : .075
        if (storm) pointB.lerp(pointA, -.065)
        body.stretch(slot, pointA, pointB, width * (beam.miss ? .6 : 1), level)
        core.stretch(slot, pointA, pointB, storm ? .018 : .022, level)
        const r = Math.min(.72, .31 + .95 * beam.length / joints)
        mist?.place(slot, pointA, r, r, r, level)
      }
      // Вторичные ветви растут из изгибов главного канала. До удлинения
      // каждой ветви проверяем клетку: искра останавливается на границе тумана.
      if (storm && level > .02) for (let branch = 0; branch < forks; branch++) {
        const seed = branch * 3.3 + beam.seed * 7 + Math.floor(bucket / 2)
        const base = Math.floor(joints * (.11 + .73 * (branch + .28 * noise(seed)) / forks))
        if (base / joints > reveal) continue
        jointAt(index, base, pointA)
        if (!revealedAt(map, Math.floor(pointA.x), Math.floor(pointA.z))) continue
        const sign = branch % 2 ? -1 : 1
        const reach = Math.min(1, .32 * beam.length) * (.54 + .46 * noise(seed + 2)) / twigs
        for (let n = 0; n < twigs; n++) {
          const slot = (index * forks + branch) * twigs + n
          const jitter = slot * 1.84 + seed
          pointB.copy(pointA)
            .addScaledVector(beam.along, reach * (.81 + .95 * signed(jitter)))
            .addScaledVector(beam.side, reach * sign * (.82 + .77 * signed(jitter + 1)))
            .addScaledVector(beam.lift, reach * (.76 * signed(jitter + 2) + .53 * sign))
          if (!revealedAt(map, Math.floor(pointB.x), Math.floor(pointB.z))) break
          const taper = 1 - n / twigs
          coil.stretch(slot, pointA, pointB, .006 + taper * .011, level * taper)
          pointA.copy(pointB)
        }
      }
      // У остальных лучей бусины бегут по спирали вокруг жгута.
      if (!storm) for (let bead = 0; bead < beads; bead += 1) {
        const slot = index * beads + bead
        const phase = ((progress - beam.start) * 1.8 + bead / beads) % 1
        const t = pull || siphon ? 1 - phase : phase
        if (level <= .05 || progress < beam.start || t > reveal) { coil.hide(slot); continue }
        const angle = t * TAU * 3 + bead
        const coilRadius = needle ? .045 : siphon ? .05 + .23 * t : .12
        pointA.lerpVectors(beam.from, beam.to, t).addScaledVector(beam.side, Math.cos(angle) * coilRadius).addScaledVector(beam.lift, Math.sin(angle) * coilRadius)
        coil.place(slot, pointA, .028, undefined, undefined, level * Math.sin(Math.PI * t))
      }
      const struck = clamp01((progress - beam.start - .08) / .5)
      const strength = beam.miss ? .3 : beam.hit ? 1 : .6
      const flash = struck > 0 && struck < 1 ? (1 - struck) * strength : 0
      if (flash > .01 && !beam.miss) mist?.place(beams.length * joints + index, beam.to, .98, undefined, undefined, flash)
      if (flash > .01 && beam.hit) flashes.place(index, beam.to, .1 + .14 * Math.sin(Math.PI * Math.min(1, struck * 3)), undefined, undefined, flash)
      else flashes.hide(index)
      if (flash > .01 && !beam.miss) rings.place(index, beam.to, .18 + .5 * easeOutCubic(struck) * strength, undefined, undefined, flash, beam.facing)
      else rings.hide(index)
      for (let grain = 0; grain < impactPer; grain += 1) {
        const age = (progress - beam.start - .1 - grain * .03) / .5
        motes.emit(index * impactPer + grain, beam.miss ? beam.floor : beam.to, age, beam.seed * 3 + grain * .131, .35, strength)
      }
      // Свет на цели — только по подтверждённому попаданию, иначе — над серединой луча.
      if (level * strength > lightLevel) { lightLevel = level * strength; if (beam.hit) lightA.copy(beam.to); else lightA.lerpVectors(beam.from, beam.to, .5) }
    })
    residue.update(progress, (index) => smoothstep(beams[index].start + .1, beams[index].start + .25, progress) * (beams[index].miss ? .4 : 1) * (1 - smoothstep(.85, 1, progress)), .8)
    body.commit(); core.commit(); coil.commit(); flashes.commit(); rings.commit(); motes.commit()
    mist?.commit()
    if (lightLevel > .05) rig.lights.add(lightA, family.palette.body, 2.4 * lightLevel, 3.5)
    if (progress < .3) rig.lights.add(source, family.palette.core, 1.4 * smoothstep(0, .12, progress), 3)
  })
}

// ---------------------------------------------------------------------------
// Области: общие данные
// ---------------------------------------------------------------------------

type Area = { cells: BoardPoint[]; center: THREE.Vector3; radius: number; floor: THREE.Vector3[] }

function areaOf(cue: BurstCue, actors: readonly Actor[], map: TacticalMap): Area | null {
  const cells = openCells(map, cue, actors)
  if (!cells) return null
  let sumX = 0, sumZ = 0
  for (const cell of cells) { sumX += cell.x + .5; sumZ += cell.y + .5 }
  const cx = sumX / cells.length, cz = sumZ / cells.length
  const radius = cells.reduce((maximum, cell) => Math.max(maximum, Math.hypot(cell.x + .5 - cx, cell.y + .5 - cz) + .5), .5)
  const floor = cells.map((cell) => new THREE.Vector3(cell.x + .5, terrainHeightAt(map, cell.x, cell.y) + .03, cell.y + .5))
  return { cells, center: new THREE.Vector3(cx, terrainHeightAt(map, Math.floor(cx), Math.floor(cz)) + .03, cz), radius, floor }
}

/** Цели области с исходом «взят»: им достаётся всплеск стихии на теле. */
function areaBodies(cue: BurstCue, actors: readonly Actor[], map: TacticalMap, maximum: number) {
  const result: Body[] = []
  for (const id of cue.targetIds) {
    if (result.length >= maximum) break
    const actor = actorFor(actors, id)
    if (!actor || !visible(map, actor) || missed(cue, id)) continue
    result.push(bodyOf(map, actor, actor, result.length))
  }
  return result
}

// ---------------------------------------------------------------------------
// Взрыв в точке
// ---------------------------------------------------------------------------

function createBlast(cue: BurstCue, actors: readonly Actor[], map: TacticalMap, family: SpellFamily): Effect | null {
  const area = areaOf(cue, actors, map)
  if (!area) return null
  const rig = rigFor(cue, family, map)
  const { detail, group, mats, geo, track, material } = rig
  // Облако (яд, рой) почти не вспыхивает: оно вспухает и стелется.
  const cloudy = family.motion === 'drift' || family.matter === 'swarm'
  const flashMaterial = material(additive(glow(family.palette.body, 1.6), cloudy ? .35 : .8))
  const flash = new THREE.Mesh(geo.sphere, flashMaterial)
  const shell = new THREE.Mesh(track(shellGeometry(byDetail(detail, 24, 18, 12))), mats.bodyColors)
  const wave = new THREE.Mesh(track(bandGeometry(.22, byDetail(detail, 48, 32, 20))), material(additive(glow(family.palette.halo, 1.4), .8, { vertexColors: true })))
  flash.position.copy(area.center).setY(area.center.y + .55)
  shell.position.copy(area.center)
  wave.position.copy(area.center).setY(area.center.y + .02)
  group.add(flash, shell, wave)
  const gatherCount = byDetail(detail, 14, 9, 5)
  const burstCount = byDetail(detail, 28, 16, 8)
  const motes = motesLayer(rig, gatherCount + burstCount)
  const cells = spread(area.floor, byDetail(detail, 36, 24, 14))
  const residue = residueLayer(rig, cells, .5)
  const bodies = areaBodies(cue, actors, map, 6)
  const bodyPer = byDetail(detail, 4, 3, 1)
  const clings = motesLayer(rig, Math.max(1, bodies.length * bodyPer))
  const burstAnchors = Array.from({ length: burstCount }, (_, index) => cells[index % cells.length])
  const core = area.center.clone().setY(area.center.y + .55)
  group.userData.area = { cells: area.cells }

  return finish(rig, [{ feet: area.center, width: Math.min(3, area.radius), delay: .27 }], (progress) => {
    // Стягивание: частицы стихии собираются к середине — это замах взрыва.
    for (let index = 0; index < gatherCount; index += 1) {
      const age = (progress - .04 - index * .006) / .3
      if (age <= 0 || age >= 1) { motes.hide(index); continue }
      const angle = index / gatherCount * TAU + noise(index) * .6
      const radius = area.radius * (1 - easeOutCubic(age)) * .9
      pointA.set(core.x + Math.cos(angle) * radius, core.y + .3 * (1 - age), core.z + Math.sin(angle) * radius)
      motes.layer.place(index, pointA, rig.size * (.6 + age), undefined, undefined, Math.sin(Math.PI * age) ** .5)
    }
    const bang = smoothstep(.3, .4, progress)
    const flashLevel = Math.exp(-(((progress - .38) / .07) ** 2))
    flash.scale.setScalar(Math.max(.001, .12 + (cloudy ? .2 : .34) * flashLevel + .12 * smoothstep(.04, .32, progress) * (1 - bang)))
    flash.visible = progress < .55
    const grow = easeOutCubic(clamp01((progress - .34) / .22))
    // Облако — низкое и долгое, взрыв — купол, который быстро гаснет.
    const tall = cloudy ? .28 : family.motif?.movement === 'gather' ? .34
      : family.motif?.movement === 'rise' ? .9 : family.motif?.shape === 'rune' ? .21 : .55
    shell.scale.set(Math.max(.001, area.radius * (.25 + .75 * grow)), Math.max(.001, area.radius * tall * (.3 + .7 * grow)), Math.max(.001, area.radius * (.25 + .75 * grow)))
    mats.bodyColors.opacity = (cloudy ? .3 : .5) * bang * (1 - smoothstep(cloudy ? .7 : .55, cloudy ? .9 : .75, progress))
    shell.visible = mats.bodyColors.opacity > .01
    const front = easeOutCubic(clamp01((progress - .36) / .3))
    wave.scale.setScalar(Math.max(.001, area.radius * (.2 + .85 * front)))
    ;(wave.material as THREE.MeshBasicMaterial).opacity = .8 * (front > 0 ? 1 - front * .7 : 0) * (1 - smoothstep(.7, .85, progress))
    wave.visible = front > 0 && progress < .85
    // Разлёт: стихия по клеткам области с разбросом во времени.
    for (let index = 0; index < burstCount; index += 1) {
      const anchor = burstAnchors[index]
      const age = (progress - .38 - noise(index * 2.7) * .18) / .48
      motes.emit(gatherCount + index, anchor, age, noise(index * 1.9 + .3), .45, 1)
    }
    bodies.forEach((body, target) => {
      for (let grain = 0; grain < bodyPer; grain += 1) {
        const age = (progress - .42 - grain * .05) / .4
        clings.emit(target * bodyPer + grain, body.feet, age, body.seed + grain * .21, .25, 1)
      }
    })
    const radiusOf = (index: number) => Math.hypot(cells[index].x - area.center.x, cells[index].z - area.center.z)
    residue.update(progress, (index) => smoothstep(.38, .42, progress - radiusOf(index) / Math.max(1, area.radius) * .2) * (1 - smoothstep(.86, 1, progress)), .85)
    motes.commit(); clings.commit()
    if (progress > .3 && progress < .9) rig.lights.add(core, family.palette.body, 3.2 * Math.max(flashLevel, .35 * bang * (1 - smoothstep(.6, .9, progress))), Math.max(3, area.radius * 2))
    else if (progress <= .3) rig.lights.add(core, family.palette.halo, 1.2 * smoothstep(.05, .3, progress), 3)
  })
}

// ---------------------------------------------------------------------------
// Столб сверху
// ---------------------------------------------------------------------------

function createColumn(cue: BurstCue, actors: readonly Actor[], map: TacticalMap, family: SpellFamily): Effect | null {
  const area = areaOf(cue, actors, map)
  if (!area) return null
  const rig = rigFor(cue, family, map)
  const { detail, group, mats, geo, track, material } = rig
  const shaftGeo = track(shaftGeometry(byDetail(detail, 24, 18, 12)))
  const outer = new THREE.Mesh(shaftGeo, mats.bodyColors)
  const innerMaterial = material(additive(glow(family.palette.core, 1.6), .6, { vertexColors: true, side: THREE.DoubleSide }))
  const inner = new THREE.Mesh(shaftGeo, innerMaterial)
  const wave = new THREE.Mesh(track(bandGeometry(.2, byDetail(detail, 48, 32, 20))), material(additive(glow(family.palette.halo, 1.4), .8, { vertexColors: true })))
  outer.position.copy(area.center)
  inner.position.copy(area.center)
  wave.position.copy(area.center).setY(area.center.y + .02)
  group.add(outer, inner, wave)
  const rainCount = byDetail(detail, 16, 10, 5)
  const afterCount = byDetail(detail, 22, 14, 7)
  const motes = motesLayer(rig, rainCount + afterCount)
  const cells = spread(area.floor, byDetail(detail, 30, 20, 12))
  const residue = residueLayer(rig, cells, .48)
  const radius = Math.max(.6, area.radius * .92)
  const top = family.motif?.shape === 'wave' ? 3.4 : family.motif?.shape === 'star' ? 6.8 : 5.5
  group.userData.area = { cells: area.cells }

  return finish(rig, [{ feet: area.center, width: Math.min(2, area.radius), delay: .23 }], (progress) => {
    // Свет спускается с неба: низ столба догоняет пол к 0,34.
    const fall = easeOutCubic(clamp01((progress - .1) / .24))
    const bottom = top * (1 - fall)
    const height = Math.max(.05, top - bottom)
    const hold = 1 - smoothstep(.62, .84, progress)
    outer.position.y = area.center.y + bottom
    inner.position.y = area.center.y + bottom
    outer.scale.set(radius, height, radius)
    const squeeze = .3 + .25 * Math.exp(-(((progress - .36) / .05) ** 2))
    inner.scale.set(radius * squeeze, height, radius * squeeze)
    mats.bodyColors.opacity = .5 * smoothstep(.1, .18, progress) * hold
    innerMaterial.opacity = .6 * smoothstep(.12, .22, progress) * hold
    outer.visible = inner.visible = progress > .1 && hold > .01
    const front = easeOutCubic(clamp01((progress - .34) / .3))
    wave.scale.setScalar(Math.max(.001, radius * (.6 + .9 * front)))
    ;(wave.material as THREE.MeshBasicMaterial).opacity = .8 * (1 - front) * (front > 0 ? 1 : 0)
    wave.visible = front > 0 && front < 1
    for (let index = 0; index < rainCount; index += 1) {
      const age = (progress - .12 - noise(index * 3.3) * .12) / .26
      if (age <= 0 || age >= 1) { motes.hide(index); continue }
      const angle = noise(index * 7.7) * TAU
      const r = radius * Math.sqrt(noise(index * 1.3))
      pointA.set(area.center.x + Math.cos(angle) * r, area.center.y + top * (1 - age) * .6 + .1, area.center.z + Math.sin(angle) * r)
      motes.layer.place(index, pointA, rig.size, rig.size * 1.8, rig.size, Math.sin(Math.PI * age))
    }
    for (let index = 0; index < afterCount; index += 1) {
      const age = (progress - .36 - noise(index * 5.1) * .22) / .44
      motes.emit(rainCount + index, cells[index % cells.length], age, noise(index * 2.9 + .7), .4, 1)
    }
    residue.update(progress, () => smoothstep(.34, .42, progress) * (1 - smoothstep(.86, 1, progress)), .9)
    motes.commit()
    pointB.copy(area.center).setY(area.center.y + .6)
    rig.lights.add(pointB, family.palette.body, 3.2 * smoothstep(.12, .34, progress) * hold, Math.max(3, radius * 2.5))
  })
}

// ---------------------------------------------------------------------------
// Поле без взрыва
// ---------------------------------------------------------------------------

function createField(cue: BurstCue, actors: readonly Actor[], map: TacticalMap, family: SpellFamily): Effect | null {
  const area = areaOf(cue, actors, map)
  if (!area) return null
  const rig = rigFor(cue, family, map)
  const { detail, group, geo, track, material } = rig
  const bandGeo = track(bandGeometry(.16, byDetail(detail, 56, 36, 22)))
  const edgeMaterial = material(additive(glow(family.palette.body, 1.5), .75, { vertexColors: true }))
  const edge = new THREE.Mesh(bandGeo, edgeMaterial)
  const inwardMaterial = material(additive(glow(family.palette.halo, 1.3), .6, { vertexColors: true }))
  const inward = new THREE.Mesh(bandGeo, inwardMaterial)
  edge.position.copy(area.center).setY(area.center.y + .02)
  inward.position.copy(edge.position)
  group.add(edge, inward)
  const cells = spread(area.floor, byDetail(detail, 36, 24, 14))
  const settleCount = byDetail(detail, 30, 18, 9)
  const motes = motesLayer(rig, settleCount)
  const glints = batch(group, geo.sphere, rig.mats.core, byDetail(detail, 10, 6, 3))
  const residue = residueLayer(rig, cells, .55)
  group.userData.area = { cells: area.cells }

  return finish(rig, [{ feet: area.center, width: Math.min(3, area.radius) }], (progress) => {
    // Контур проявляется по кругу, затем мягко дышит; второе кольцо
    // стягивается от края к середине — область «садится» на пол.
    const draw = smoothstep(.12, .42, progress)
    const fade = 1 - smoothstep(.86, 1, progress)
    edge.scale.setScalar(Math.max(.001, area.radius * (1.06 - .06 * draw)))
    edgeMaterial.opacity = .75 * draw * fade * (.8 + .2 * Math.sin(progress * 18))
    edge.visible = draw > .01 && fade > .01
    const sweep = clamp01((progress - .3) / .45)
    inward.scale.setScalar(Math.max(.001, area.radius * (1 - .85 * easeOutCubic(sweep))))
    inwardMaterial.opacity = .6 * Math.sin(Math.PI * sweep)
    inward.visible = sweep > 0 && sweep < 1
    for (let index = 0; index < settleCount; index += 1) {
      const anchor = cells[index % cells.length]
      const born = .08 + noise(index * 3.9) * .3
      const age = clamp01((progress - born) / .55)
      if (progress < born || age >= 1) { motes.hide(index); continue }
      // Сверху вниз: частица оседает к полу и там парит по движению стихии.
      const settle = easeOutCubic(Math.min(1, age * 1.6))
      moteAt(family.motion, anchor, .15 + .2 * age, noise(index * 1.1), .3, pointA)
      pointA.y = anchor.y + .08 + (1.4 * (1 - settle)) + (pointA.y - anchor.y) * .3
      motes.layer.place(index, pointA, rig.size * (.8 + .4 * noise(index)), undefined, undefined, Math.sin(Math.PI * age) ** .4 * fade, rig.orientations[index % 64])
    }
    for (let index = 0; index < glints.mesh.count; index += 1) {
      const anchor = cells[(index * 7) % cells.length]
      const age = ((progress - .35) * 2.2 + noise(index * 4.1)) % 1
      if (progress < .35 || fade < .02) { glints.hide(index); continue }
      pointA.copy(anchor).setY(anchor.y + .1 + .3 * age)
      glints.place(index, pointA, .03, undefined, undefined, Math.sin(Math.PI * age) * fade)
    }
    residue.update(progress, (index) => smoothstep(.2 + noise(index) * .2, .5, progress) * fade, .75)
    motes.commit(); glints.commit()
    rig.lights.add(area.center, family.palette.body, 1.2 * draw * fade, Math.max(3, area.radius * 2))
  })
}

// ---------------------------------------------------------------------------
// Конус и линия
// ---------------------------------------------------------------------------

function createCone(cue: BurstCue, actors: readonly Actor[], map: TacticalMap, family: SpellFamily): Effect | null {
  const area = areaOf(cue, actors, map)
  const caster = actorFor(actors, cue.actorId)
  const origin = cue.origin ?? caster
  if (!area || !origin || !visible(map, origin)) return null
  const rig = rigFor(cue, family, map)
  const { detail, group, mats, geo, track, material } = rig
  const apex = visualPoint(map, origin, caster, .02)
  const palm = hand(map, caster, origin)
  let dx = 0, dz = 0
  for (const point of area.floor) { dx += point.x - apex.x; dz += point.z - apex.z }
  const heading = Math.atan2(dz, dx)
  let half = .3, reach = 1
  for (const point of area.floor) {
    const distance = Math.hypot(point.x - apex.x, point.z - apex.z)
    reach = Math.max(reach, distance + .5)
    let delta = Math.atan2(point.z - apex.z, point.x - apex.x) - heading
    delta = Math.atan2(Math.sin(delta), Math.cos(delta))
    half = Math.max(half, Math.min(1.2, Math.abs(delta) + .2))
  }
  const fanMaterial = material(additive(glow(family.palette.body, 1.3), .5, { vertexColors: true, side: THREE.DoubleSide }))
  const fan = new THREE.Mesh(track(fanGeometry(half, 8, byDetail(detail, 18, 12, 8))), fanMaterial)
  fan.position.copy(apex).setY(apex.y + .025)
  fan.rotation.y = -heading
  group.add(fan)
  const cards = sculptureFor(spellIdFromEffect(cue.spellId))?.shape === 'card'
  const teeth = family.motif?.count ?? 4
  const jagged = family.motif?.shape === 'shard' || family.motif?.shape === 'fang'
  const arcPieces = jagged ? teeth * 2 : byDetail(detail, 14, 10, 6)
  const front = batch(group, geo.rod, mats.line, arcPieces * 2)
  const sprayCount = byDetail(detail, 30, 18, 9)
  const motes = motesLayer(rig, sprayCount)
  const palmFlash = new THREE.Mesh(geo.sphere, mats.core)
  palmFlash.position.copy(palm)
  group.add(palmFlash)
  const cells = spread(area.floor, byDetail(detail, 32, 20, 12))
  const residue = residueLayer(rig, cells, .45)
  const distances = cells.map((point) => Math.hypot(point.x - apex.x, point.z - apex.z) / reach)
  group.userData.area = { cells: area.cells }
  const arcPoint = (radius: number, across: number, height: number, out: THREE.Vector3) => {
    const angle = heading + across * half
    return out.set(apex.x + Math.cos(angle) * radius, apex.y + height, apex.z + Math.sin(angle) * radius)
  }

  return finish(rig, [{ feet: area.center, delay: .26 }], (progress) => {
    const charge = smoothstep(0, .12, progress) * (1 - smoothstep(.2, .32, progress))
    palmFlash.scale.setScalar(Math.max(.001, .05 + .12 * charge))
    palmFlash.visible = charge > .02
    const advance = clamp01((progress - .16) / .42)
    // Карты вылетают веером с постоянной скоростью, пламя вырывается
    // быстро, призматический свет раскрывается, как затвор.
    const run = cards ? advance
      : family.motif?.shape === 'prism' ? smoothstep(0, 1, advance)
      : family.motif?.shape === 'ember' ? 1 - (1 - advance) ** 5 : easeOutCubic(advance)
    const fade = 1 - smoothstep(.62, .82, progress)
    fan.scale.set(Math.max(.001, reach * run), 1, Math.max(.001, reach * run))
    fanMaterial.opacity = .5 * smoothstep(.16, .22, progress) * fade
    fan.visible = fanMaterial.opacity > .01
    // Дуга фронта: две дуги — у пола и выше, бегут от рук к краю.
    for (let layer = 0; layer < 2; layer += 1) for (let piece = 0; piece < arcPieces; piece += 1) {
      const slot = layer * arcPieces + piece
      if (run <= 0 || fade <= .02) { front.hide(slot); continue }
      // Верхняя кромка поднимается зубцами льда или мягкими языками огня.
      for (let end = 0; end < 2; end++) {
        const u = (piece + end) / arcPieces
        const wave = jagged ? (piece + end) % 2 : .5 + .5 * Math.sin(u * TAU * teeth - progress * 18)
        const height = layer ? .26 + wave * (jagged ? .91 : .51) : .08
        const radius = reach * Math.max(.05, run - layer * (.2 - wave * .16))
        arcPoint(radius, u * 2 - 1, height * run, end ? pointB : pointA)
      }
      front.stretch(slot, pointA, pointB, .035 * (layer ? .7 : 1), fade * (1 - .3 * layer) * (1 - run * .4))
    }
    for (let index = 0; index < sprayCount; index += 1) {
      const born = .16 + noise(index * 2.3) * .28
      const age = (progress - born) / .4
      if (age <= 0 || age >= 1) { motes.hide(index); continue }
      const across = signed(index * 5.7) * .9
      const radius = reach * Math.min(1, (born - .16) / .42 + age * .6)
      arcPoint(radius, across, .1, pointC)
      motes.emit(index, pointC, age, noise(index * 1.7), .25, 1)
    }
    residue.update(progress, (index) => smoothstep(0, .08, run - distances[index]) * (1 - smoothstep(.86, 1, progress)), .8)
    front.commit(); motes.commit()
    arcPoint(reach * Math.max(.1, run) * .7, 0, .4, lightA)
    if (run > 0) rig.lights.add(lightA, family.palette.body, 3 * fade, Math.max(3, reach))
    if (charge > .05) rig.lights.add(palm, family.palette.core, 1.5 * charge, 3)
  })
}

function createLine(cue: BurstCue, actors: readonly Actor[], map: TacticalMap, family: SpellFamily): Effect | null {
  const area = areaOf(cue, actors, map)
  const caster = actorFor(actors, cue.actorId)
  const origin = cue.origin ?? caster
  if (!area || !origin || !visible(map, origin)) return null
  const rig = rigFor(cue, family, map)
  const { detail, group, mats, geo } = rig
  const start = hand(map, caster, origin)
  const reach = (point: THREE.Vector3) => Math.hypot(point.x - start.x, point.z - start.z)
  const line = [...area.floor].sort((left, right) => reach(left) - reach(right))
  const last = line[line.length - 1]
  const end = last.clone().setY(last.y + .62)
  const length = Math.max(.5, start.distanceTo(end))
  const pieces = byDetail(detail, 12, 8, 5)
  const beads = byDetail(detail, 16, 10, 5)
  const body = batch(group, geo.rod, mats.body, pieces)
  const core = batch(group, geo.rod, mats.core, pieces)
  const coil = batch(group, geo.sphere, mats.line, beads)
  const head = new THREE.Mesh(geo.sphere, mats.core)
  const headHalo = new THREE.Mesh(geo.sphere, mats.halo)
  group.add(head, headHalo)
  const cells = spread(line, byDetail(detail, 24, 16, 10))
  const motesPer = byDetail(detail, 2, 1, 1)
  const motes = motesLayer(rig, cells.length * motesPer)
  const residue = residueLayer(rig, cells, .42)
  const side = new THREE.Vector3(end.z - start.z, 0, -(end.x - start.x)).normalize()
  const sculpture = sculptureFor(spellIdFromEffect(cue.spellId))
  // Лёд стелется к земле, свечение вспыхивает сверху, порыв ветра
  // закручивается волной. Визуальный путь по горизонтали не меняется.
  const at = (t: number, out: THREE.Vector3) => {
    out.lerpVectors(start, end, t)
    const arc = Math.sin(Math.PI * t)
    switch (sculpture?.shape) {
      case 'glacier': out.y -= .61 * arc; break
      case 'rays': out.y += 1.53 * arc; break
      case 'current': out.y += .68 * arc * Math.sin(t * TAU * 2); break
      case 'briar': out.y += .39 * arc * Math.abs(Math.sin(t * TAU * 3)); break
    }
    return out
  }
  group.userData.area = { cells: area.cells }
  group.userData.reach = [last.x, last.z]

  const wall = sculpture?.layout === 'wall'
  // Стена может тянуться поперёк взгляда заклинателя. Направление задаёт
  // ряд клеток, а не луч от руки к дальней точке.
  const first = wall ? line.reduce((far, point) => point.distanceToSquared(last) > far.distanceToSquared(last) ? point : far) : start
  const yaw = Math.atan2(first.z - end.z, end.x - first.x)
  const anchors = (wall ? line : spread(line, byDetail(detail, 5, 3, 2)))
    .map(feet => ({ feet, yaw, delay: .14 + .3 * reach(feet) / length }))
  return finish(rig, anchors, (progress) => {
    const run = easeOutCubic(clamp01((progress - .14) / .3))
    const fade = 1 - smoothstep(.66, .86, progress)
    at(run, pointA)
    head.position.copy(pointA)
    head.scale.setScalar(Math.max(.001, .1 * (run < 1 ? 1 : fade)))
    headHalo.position.copy(pointA)
    headHalo.scale.setScalar(Math.max(.001, .26 * (run < 1 ? 1 : fade)))
    head.visible = headHalo.visible = progress > .1 && fade > .02
    for (let piece = 0; piece < pieces; piece += 1) {
      const a = piece / pieces, b = (piece + 1) / pieces
      if (a > run || fade <= .02) { body.hide(piece); core.hide(piece); continue }
      at(a, pointB); at(Math.min(b, run), pointC)
      const level = fade * (.55 + .45 * Math.sin(progress * 30 + piece))
      body.stretch(piece, pointB, pointC, .09, level)
      core.stretch(piece, pointB, pointC, .026, level)
    }
    for (let bead = 0; bead < beads; bead += 1) {
      const t = bead / beads
      if (t > run || fade <= .02) { coil.hide(bead); continue }
      const angle = t * length * 5 - progress * 18
      at(t, pointB).addScaledVector(side, Math.cos(angle) * .16)
      pointB.y += Math.sin(angle) * .16
      coil.place(bead, pointB, .03, undefined, undefined, fade)
    }
    cells.forEach((cell, index) => {
      const passed = reach(cell) / Math.max(.5, reach(last))
      for (let grain = 0; grain < motesPer; grain += 1) {
        const age = (progress - .14 - passed * .3 - grain * .08) / .5
        motes.emit(index * motesPer + grain, cell, age, noise(index * 3.1 + grain), .3, 1)
      }
    })
    residue.update(progress, (index) => smoothstep(0, .06, run - reach(cells[index]) / Math.max(.5, reach(last))) * (1 - smoothstep(.86, 1, progress)), .85)
    body.commit(); core.commit(); coil.commit(); motes.commit()
    if (progress > .1) rig.lights.add(head.position, family.palette.body, 2.8 * fade, 3.5)
  })
}

// ---------------------------------------------------------------------------
// Аура вокруг себя
// ---------------------------------------------------------------------------

function squareHalfVisible(map: TacticalMap, cx: number, cz: number, half: number) {
  let limit = half
  for (let y = Math.floor(cz - half); y < Math.ceil(cz + half); y += 1) for (let x = Math.floor(cx - half); x < Math.ceil(cx + half); x += 1) {
    const cell = cellAt(map, x, y)
    if (!cell || cell.revealed) continue
    const dx = Math.max(0, x - cx, cx - (x + 1)), dy = Math.max(0, y - cz, cz - (y + 1))
    limit = Math.min(limit, Math.max(.35, Math.max(dx, dy)))
  }
  return limit
}

function createAura(cue: AuraCue, actors: readonly Actor[], map: TacticalMap, family: SpellFamily): Effect | null {
  const carrier = actorFor(actors, cue.actorId)
  const anchor = cue.center ?? carrier
  if (!anchor || !visible(map, anchor)) return null
  const rig = rigFor(cue, family, map)
  const { detail, group, mats, geo, track, material } = rig
  const size = carrier ? actorPresentationSize(map, carrier, anchor) : 1
  const middle = carrier ? actorPresentationCenter(map, carrier, anchor) : { x: anchor.x + .5, y: anchor.y + .5 }
  const half = squareHalfVisible(map, middle.x, middle.y, Math.max(.65, Number(cue.radiusFeet) / 5 || 1) + size / 2)
  const feet = visualPoint(map, anchor, carrier, .02)
  const chest = feet.clone().setY(feet.y + .8)
  const band = new THREE.Mesh(track(bandGeometry(.14, byDetail(detail, 56, 36, 22))), material(additive(glow(family.palette.body, 1.5), .75, { vertexColors: true })))
  band.position.copy(feet)
  const wallMaterial = material(additive(glow(family.palette.halo, 1.2), .4, { vertexColors: true, side: THREE.DoubleSide }))
  const wall = new THREE.Mesh(track(columnGeometry(1, 1, 1, byDetail(detail, 32, 24, 16))), wallMaterial)
  wall.position.copy(feet)
  const flash = new THREE.Mesh(geo.sphere, mats.core)
  flash.position.copy(chest)
  group.add(band, wall, flash)
  const orbitCount = byDetail(detail, 24, 16, 8)
  const motes = motesLayer(rig, orbitCount)
  group.userData.radius = half

  return finish(rig, [{ feet, width: size }], (progress) => {
    const burst = Math.exp(-(((progress - .14) / .07) ** 2))
    flash.scale.setScalar(Math.max(.001, .08 + .22 * burst))
    flash.visible = progress < .35
    const open = easeOutCubic(clamp01((progress - .1) / .35))
    const fade = 1 - smoothstep(.8, 1, progress)
    band.scale.setScalar(Math.max(.001, half * (.15 + .85 * open)))
    ;(band.material as THREE.MeshBasicMaterial).opacity = .75 * fade * smoothstep(.1, .16, progress)
    band.visible = progress > .1 && fade > .01
    const crest = family.motif?.shape === 'star' ? 1.5 : .72
    const lift = family.motif?.movement === 'rise' ? smoothstep(.2, .75, progress) : 0
    wall.position.y = feet.y + lift
    wall.scale.set(Math.max(.001, half * open), crest * Math.sin(Math.PI * clamp01((progress - .2) / .7)), Math.max(.001, half * open))
    wallMaterial.opacity = .4 * fade
    wall.visible = progress > .2 && fade > .01
    for (let index = 0; index < orbitCount; index += 1) {
      const age = clamp01((progress - .2) / .75)
      if (progress < .2 || age >= 1) { motes.hide(index); continue }
      const angle = index / orbitCount * TAU + progress * 3.2
      const radius = half * open * (.82 + .1 * Math.sin(index * 2.3))
      pointA.set(feet.x + Math.cos(angle) * radius, feet.y + .15 + ((index * .37 + age * 1.4) % 1) * .8, feet.z + Math.sin(angle) * radius)
      motes.layer.place(index, pointA, rig.size * 1.1, undefined, undefined, Math.sin(Math.PI * age) ** .4, rig.orientations[index % 64])
    }
    motes.commit()
    rig.lights.add(chest, family.palette.body, 2.6 * Math.max(burst, .6 * open * fade), Math.max(3, half * 2))
  })
}

// ---------------------------------------------------------------------------
// Касание и удар по цели
// ---------------------------------------------------------------------------

function createTouch(cue: ChannelCue, actors: readonly Actor[], map: TacticalMap, family: SpellFamily): Effect | null {
  const caster = actorFor(actors, cue.actorId)
  if (!caster || !visible(map, caster)) return null
  const bodies = channelBodies(cue, actors, map, 1, true)
  const target = bodies[0] ?? null
  if (!target && cue.targetId && cue.targetId !== cue.actorId) return null
  const rig = rigFor(cue, family, map)
  const { detail, group, mats, geo } = rig
  const palm = hand(map, caster, caster)
  const goal = target ?? bodyOf(map, caster, caster, 0)
  const miss = Boolean(target) && missed(cue, target!.targetId)
  const strength = miss ? .35 : target && confirmed(cue, target.targetId) ? 1 : .7
  const linkPieces = byDetail(detail, 8, 6, 4)
  const link = batch(group, geo.rod, mats.line, linkPieces)
  const flashes = batch(group, geo.sphere, mats.core, 2)
  const ring = new THREE.Mesh(geo.torus, mats.halo)
  ring.quaternion.copy(FLAT)
  group.add(ring)
  const clingCount = byDetail(detail, 18, 12, 6)
  const motes = motesLayer(rig, clingCount)
  const residue = residueLayer(rig, [goal.feet], .45)
  const side = new THREE.Vector3(goal.chest.z - palm.z, 0, -(goal.chest.x - palm.x))
  if (side.lengthSq() < 1e-6) side.set(1, 0, 0)
  side.normalize()
  const whip = family.motion === 'jitter' ? .1 : .22
  const linkAt = (t: number, out: THREE.Vector3) => {
    out.lerpVectors(palm, goal.chest, t)
    return out.addScaledVector(side, Math.sin(Math.PI * t) * whip * Math.sin(t * 9 + 1)).setY(out.y + Math.sin(Math.PI * t) * .12)
  }

  return finish(rig, miss ? [] : [{ ...goal, delay: .28, strength }], (progress) => {
    const charge = smoothstep(0, .14, progress) * (1 - smoothstep(.3, .42, progress))
    flashes.place(0, palm, .05 + .1 * charge, undefined, undefined, charge)
    if (charge <= .01) flashes.hide(0)
    // Разряд бежит от ладони к цели и гаснет, отдав стихию телу.
    const run = clamp01((progress - .14) / .14)
    const off = 1 - smoothstep(.36, .5, progress)
    for (let piece = 0; piece < linkPieces; piece += 1) {
      const a = piece / linkPieces, b = (piece + 1) / linkPieces
      if (a > run || off <= .02) { link.hide(piece); continue }
      linkAt(a, pointA); linkAt(Math.min(b, run), pointB)
      if (family.motion === 'jitter') pointB.y += signed(piece * 3.3 + Math.floor(progress * 30)) * .06
      link.stretch(piece, pointA, pointB, .03, off * (.6 + .4 * Math.sin(progress * 50 + piece)))
    }
    const contact = Math.exp(-(((progress - .3) / .06) ** 2)) * strength
    flashes.place(1, goal.chest, .08 + .16 * contact, undefined, undefined, contact)
    if (contact <= .01) flashes.hide(1)
    const squeeze = clamp01((progress - .3) / .4)
    ring.position.copy(goal.chest).setY(goal.chest.y - .25 * squeeze)
    ring.scale.setScalar(Math.max(.001, (.6 - .3 * squeeze) * Math.max(1, goal.width * .8)))
    ;(ring.material as THREE.MeshBasicMaterial).opacity = .42 * Math.sin(Math.PI * squeeze) * strength
    ring.visible = squeeze > 0 && squeeze < 1 && !miss
    for (let index = 0; index < clingCount; index += 1) {
      const age = (progress - .3 - index / clingCount * .25) / .45
      motes.emit(index, goal.feet, age, goal.seed + index * .087, .3 * Math.max(1, goal.width * .8), strength)
    }
    residue.update(progress, () => smoothstep(.3, .4, progress) * (1 - smoothstep(.86, 1, progress)) * strength, .9)
    link.commit(); flashes.commit(); motes.commit()
    if (charge > .05) rig.lights.add(palm, family.palette.body, 1.8 * charge, 3)
    if (!miss && progress > .25) rig.lights.add(goal.chest, family.palette.body, 2.8 * Math.max(contact, .4 * strength * (1 - smoothstep(.5, .9, progress))), 3.2)
  })
}

function createStrike(cue: ChannelCue, actors: readonly Actor[], map: TacticalMap, family: SpellFamily): Effect | null {
  const bodies = channelBodies(cue, actors, map, 4, true)
  if (!bodies.length) return null
  const rig = rigFor(cue, family, map)
  const { detail, group, mats, geo, track, material } = rig
  const streaks = byDetail(detail, 6, 4, 3)
  const rods = batch(group, geo.rod, mats.line, bodies.length * streaks)
  const tips = batch(group, geo.sphere, mats.core, bodies.length * (streaks + 1))
  const bands = batch(group, track(bandGeometry(.25, byDetail(detail, 40, 28, 18))), material(additive(glow(family.palette.halo, 1.4), .8, { vertexColors: true })), bodies.length)
  const burstPer = byDetail(detail, 12, 8, 4)
  const motes = motesLayer(rig, bodies.length * burstPer)
  const residue = residueLayer(rig, bodies.map((body) => body.feet), .45)
  const states = bodies.map((body, index) => {
    const miss = missed(cue, body.targetId)
    // Промах (удачный спасбросок): стихия сходится рядом, а не в цель.
    const point = miss ? body.chest.clone().add(new THREE.Vector3(.55, -.5, .3)) : body.chest
    return { body, point, miss, strength: miss ? .35 : confirmed(cue, body.targetId) ? 1 : .75, delay: index * .05 }
  })

  const anchors = states.filter(state => !state.miss).map(state => ({ ...state.body, delay: .31 + state.delay, strength: state.strength }))
  return finish(rig, anchors, (progress) => {
    let lightLevel = 0
    states.forEach((state, target) => {
      const { body, point } = state
      const t = clamp01((progress - .068 - state.delay) / .312)
      for (let streak = 0; streak < streaks; streak += 1) {
        const slot = target * streaks + streak
        if (t <= 0 || t >= 1) { rods.hide(slot); tips.hide(slot); continue }
        // Росчерки разгоняются к удару. При раннем торможении они сливались
        // за фигурой задолго до вспышки.
        const angle = streak / streaks * TAU + body.seed * 3 + t * 1.4
        const radius = 1.25 * (1 - t * t)
        pointA.set(point.x + Math.cos(angle) * radius, point.y + 2.2 * (1 - t * t) + .05, point.z + Math.sin(angle) * radius)
        const lag = Math.max(0, t - .18)
        const radiusB = 1.25 * (1 - lag * lag)
        pointB.set(point.x + Math.cos(angle - .25) * radiusB, point.y + 2.2 * (1 - lag * lag) + .05, point.z + Math.sin(angle - .25) * radiusB)
        rods.stretch(slot, pointB, pointA, .041, .9)
        tips.place(slot, pointA, .045, undefined, undefined, 1)
      }
      const bang = clamp01((progress - .38 - state.delay) / .3)
      const flash = bang > 0 && bang < 1 ? (1 - bang) * state.strength : 0
      const tip = bodies.length * streaks + target
      if (flash > .01) tips.place(tip, point, .07 + .13 * easeOutCubic(bang), undefined, undefined, flash)
      else tips.hide(tip)
      const wave = clamp01((progress - .4 - state.delay) / .35)
      if (wave > 0 && wave < 1 && !state.miss) bands.place(target, body.feet, .3 + .9 * easeOutCubic(wave), 1, .3 + .9 * easeOutCubic(wave), (1 - wave) * state.strength)
      else bands.hide(target)
      for (let grain = 0; grain < burstPer; grain += 1) {
        const age = (progress - .38 - state.delay - grain * .012) / .45
        motes.emit(target * burstPer + grain, state.miss ? point : body.feet, age, body.seed * 5 + grain * .09, .35 * Math.max(1, body.width * .8), state.strength)
      }
      if (!state.miss && flash > lightLevel) { lightLevel = flash; lightA.copy(point) }
    })
    residue.update(progress, (index) => smoothstep(.4, .5, progress) * states[index].strength * (1 - smoothstep(.86, 1, progress)), .85)
    rods.commit(); tips.commit(); bands.commit(); motes.commit()
    if (lightLevel > .05) rig.lights.add(lightA, family.palette.body, 3 * lightLevel, 3.5)
    else if (!states[0].miss && progress > .08 && progress < .5) rig.lights.add(states[0].point, family.palette.halo, 1.5 * smoothstep(.1, .38, progress), 3)
  })
}

// ---------------------------------------------------------------------------
// Воздействия на союзника: исцеление, оберег, усиление
// ---------------------------------------------------------------------------

function createHeal(cue: ChannelCue, actors: readonly Actor[], map: TacticalMap, family: SpellFamily): Effect | null {
  const bodies = channelBodies(cue, actors, map, 6)
  if (!bodies.length) return null
  const rig = rigFor(cue, family, map)
  const { detail, group, mats, geo, track, material } = rig
  const rings = batch(group, geo.torus, mats.line, bodies.length * 2)
  const columns = batch(group, track(columnGeometry(.48, .3, 1.9, byDetail(detail, 20, 14, 10))), material(additive(glow(family.palette.body, 1.1), .45, { vertexColors: true, side: THREE.DoubleSide })), bodies.length)
  const rainPer = byDetail(detail, 12, 8, 4)
  const rain = batch(group, geo.sphere, mats.mote, bodies.length * rainPer)
  const hearts = batch(group, geo.sphere, mats.core, bodies.length)
  const residue = residueLayer(rig, bodies.map((body) => body.feet), .5)

  return finish(rig, bodies, (progress) => {
    const fade = 1 - smoothstep(.84, 1, progress)
    bodies.forEach((body, target) => {
      const delay = target * .04
      // Кольцо поднимается от ног к макушке и раскрывается венцом.
      const lift = easeOutCubic(clamp01((progress - .14 - delay) / .4))
      const scale = Math.max(1, body.width * .8)
      if (lift > 0) {
        pointA.copy(body.feet).setY(body.feet.y + .05 + lift * (body.head.y - body.feet.y + .1))
        rings.place(target * 2, pointA, (.42 + .1 * lift) * scale, (.42 + .1 * lift) * scale, (.42 + .1 * lift) * scale, fade * (.6 + .4 * (1 - lift * .5)), FLAT)
        const echo = Math.max(0, lift - .25)
        pointB.copy(body.feet).setY(body.feet.y + .05 + echo * (body.head.y - body.feet.y))
        rings.place(target * 2 + 1, pointB, .5 * scale, .5 * scale, .5 * scale, fade * .45 * (lift > .25 ? 1 : 0), FLAT)
      } else { rings.hide(target * 2); rings.hide(target * 2 + 1) }
      const glowLevel = smoothstep(.2, .4, progress - delay) * (1 - smoothstep(.62, .9, progress))
      if (glowLevel > .01) columns.place(target, body.feet, scale, .5 + .5 * lift, scale, glowLevel)
      else columns.hide(target)
      // Свет оседает сверху мягким дождём — у «Лечения ран» спирали идут вверх.
      for (let drop = 0; drop < rainPer; drop += 1) {
        const slot = target * rainPer + drop
        const born = .3 + delay + noise(drop * 3.7 + target) * .3
        const age = (progress - born) / .4
        if (age <= 0 || age >= 1) { rain.hide(slot); continue }
        const angle = noise(drop * 5.1 + target * 2) * TAU
        const radius = .1 + .38 * noise(drop * 2.3 + 1) * scale
        pointC.set(body.feet.x + Math.cos(angle) * radius, body.head.y + .5 - age * (body.head.y - body.feet.y + .4), body.feet.z + Math.sin(angle) * radius)
        rain.place(slot, pointC, .03, .05, .03, Math.sin(Math.PI * age) ** .6 * fade)
      }
      const beat = Math.exp(-(((progress - .48 - delay) / .08) ** 2))
      if (beat > .02) hearts.place(target, body.chest, .08 + .14 * beat, undefined, undefined, beat)
      else hearts.hide(target)
    })
    residue.update(progress, () => smoothstep(.35, .5, progress) * fade, .7)
    rings.commit(); columns.commit(); rain.commit(); hearts.commit()
    rig.lights.add(bodies[0].chest, family.palette.body, 2.6 * smoothstep(.15, .45, progress) * fade, 3.2)
    if (bodies.length > 1) rig.lights.add(bodies[bodies.length - 1].chest, family.palette.body, 1.8 * smoothstep(.2, .5, progress) * fade, 3)
  })
}

function createWard(cue: ChannelCue, actors: readonly Actor[], map: TacticalMap, family: SpellFamily): Effect | null {
  const bodies = channelBodies(cue, actors, map, 6)
  if (!bodies.length) return null
  const rig = rigFor(cue, family, map)
  const { detail, group, mats, geo, track, material } = rig
  // Иллюзия растворяет фигуру высокими полупрозрачными бликами.
  const illusion = family.school === 'illusion' || family.motif?.shape === 'veil'
  const sides = illusion ? 3 : byDetail(detail, 6, 6, 4)
  const plateGeo = track(plateGeometry())
  const frames = batch(group, plateGeo, mats.line, bodies.length * sides)
  const fills = batch(group, track(new THREE.CircleGeometry(.72, 6)), material(additive(glow(family.palette.halo, 1), .16, { side: THREE.DoubleSide })), bodies.length * sides)
  const bands = batch(group, track(bandGeometry(.18, byDetail(detail, 40, 28, 18))), material(additive(glow(family.palette.body, 1.4), .75, { vertexColors: true })), bodies.length)
  const glintPer = byDetail(detail, 8, 5, 2)
  const motes = motesLayer(rig, bodies.length * glintPer)

  return finish(rig, bodies, (progress) => {
    const fade = 1 - smoothstep(.82, 1, progress)
    bodies.forEach((body, target) => {
      const delay = target * .04
      const scale = Math.max(1, body.width * .8)
      // Грани поднимаются из пола, наклоняются внутрь и смыкаются щитом.
      const rise = easeOutCubic(clamp01((progress - .1 - delay) / .32))
      const lock = Math.exp(-(((progress - .46 - delay) / .06) ** 2))
      const hold = 1 - smoothstep(.6, .85, progress)
      for (let side = 0; side < sides; side += 1) {
        const slot = target * sides + side
        if (rise <= 0 || hold <= .01) { frames.hide(slot); fills.hide(slot); continue }
        const angle = side / sides * TAU + body.seed + (illusion ? progress * 5 : (1 - rise) * 1.2)
        const radius = (illusion ? .35 + .47 * rise : .55 + .25 * (1 - rise)) * scale
        pointA.set(body.feet.x + Math.cos(angle) * radius, body.feet.y + .1 + rise * .62 * scale, body.feet.z + Math.sin(angle) * radius)
        euler.set(-.35 * rise, -angle + Math.PI / 2, 0, 'YXZ')
        tilt.setFromEuler(euler)
        const plate = .3 * scale * (.6 + .4 * rise)
        const height = plate * (illusion ? 2.36 : 1.15)
        frames.place(slot, pointA, plate, height, plate, hold * (illusion ? .23 : .6 + .4 * lock), tilt)
        fills.place(slot, pointA, plate, height, plate, hold * (.35 + .65 * lock), tilt)
      }
      const settle = smoothstep(.4, .6, progress - delay)
      if (settle > .01 && fade > .01) bands.place(target, body.feet, .62 * scale, 1, .62 * scale, settle * fade * (.7 + .3 * lock))
      else bands.hide(target)
      for (let grain = 0; grain < glintPer; grain += 1) {
        const age = (progress - .44 - delay - grain * .03) / .4
        motes.emit(target * glintPer + grain, body.feet, age, body.seed * 3 + grain * .17, .55 * scale, fade)
      }
    })
    frames.commit(); fills.commit(); bands.commit(); motes.commit()
    const lock = Math.exp(-(((progress - .46) / .08) ** 2))
    rig.lights.add(bodies[0].chest, family.palette.body, (1.4 * smoothstep(.1, .4, progress) + 1.6 * lock) * fade, 3.2)
  })
}

function createEmpower(cue: ChannelCue, actors: readonly Actor[], map: TacticalMap, family: SpellFamily): Effect | null {
  const bodies = channelBodies(cue, actors, map, 6)
  if (!bodies.length) return null
  const rig = rigFor(cue, family, map)
  const { detail, group, mats, geo, track, material } = rig
  const movement = family.motif?.movement
  const wings = family.motif?.shape === 'wing' && cue.motion !== 'reduced'
  const strands = movement === 'split' || family.motif?.shape === 'wing' ? 2 : 3
  const per = byDetail(detail, 10, 7, 4)
  const beads = batch(group, geo.sphere, mats.line, bodies.length * strands * per)
  const ribbons = batch(group, geo.rod, mats.body, bodies.length * strands * per)
  const cores = batch(group, geo.sphere, mats.core, bodies.length)
  const bands = batch(group, track(bandGeometry(wings ? .13 : .3, byDetail(detail, 36, 24, 16))), material(additive(glow(wings ? '#54d8ca' : family.palette.halo, 1.3), .7, { vertexColors: true })), bodies.length)
  const afterPer = byDetail(detail, 8, 5, 2)
  const motes = motesLayer(rig, bodies.length * afterPer)
  const helix = (body: Body, strand: number, t: number, wind: number, out: THREE.Vector3) => {
    const scale = Math.max(1, body.width * .8)
    const sweep = movement === 'rise' || movement === 'fall' ? .48 : movement === 'orbit' ? 2 : 1.08
    const angle = strand / strands * TAU + t * TAU * sweep + wind
    const radius = scale * (movement === 'gather' ? .84 - .7 * t
      : movement === 'bloom' || movement === 'split' ? .14 + .6 * t : .42 - .3 * t)
    const lift = movement === 'fall' ? 1 - t : t
    return out.set(body.feet.x + Math.cos(angle) * radius, body.feet.y + .05 + lift * (body.chest.y - body.feet.y + .25), body.feet.z + Math.sin(angle) * radius)
  }

  return finish(rig, bodies, (progress) => {
    const fade = 1 - smoothstep(.84, 1, progress)
    bodies.forEach((body, target) => {
      const delay = target * .04
      // Направление завитков совпадает с жестом заклинания.
      const climb = clamp01((progress - .1 - delay) / .4)
      const wind = progress * 4
      for (let strand = 0; strand < strands; strand += 1) for (let bead = 0; bead < per; bead += 1) {
        const slot = (target * strands + strand) * per + bead
        const t = bead / per
        const live = climb - t * .6
        const vanish = smoothstep(.55, .72, progress - delay)
        if (live <= 0 || vanish >= 1) { beads.hide(slot); ribbons.hide(slot); continue }
        const reach = Math.min(1, live / .4 + t)
        helix(body, strand, t * reach, wind, pointA)
        helix(body, strand, Math.min(1, (t + 1 / per) * reach), wind, pointB)
        const level = (1 - vanish) * (.5 + .5 * t)
        beads.place(slot, pointA, wings ? .015 : .03, undefined, undefined, level)
        ribbons.stretch(slot, pointA, pointB, .014, level * .9)
      }
      const peak = Math.exp(-(((progress - .5 - delay) / .07) ** 2))
      pointC.copy(body.chest).setY(movement === 'fall' ? body.feet.y + .09 : body.chest.y + .25)
      if (peak > .02) cores.place(target, pointC, .07 + .15 * peak, undefined, undefined, peak)
      else cores.hide(target)
      const wave = clamp01((progress - .1 - delay) / .5)
      if (wave > 0 && wave < 1) bands.place(target, body.feet, (.3 + .4 * easeOutCubic(wave)) * Math.max(1, body.width * .8), 1, (.3 + .4 * easeOutCubic(wave)) * Math.max(1, body.width * .8), Math.sin(Math.PI * wave) * fade)
      else bands.hide(target)
      for (let grain = 0; grain < afterPer; grain += 1) {
        const age = (progress - .5 - delay - grain * .04) / .42
        motes.emit(target * afterPer + grain, body.feet, age, body.seed * 2 + grain * .13, .3, fade)
      }
    })
    beads.commit(); ribbons.commit(); cores.commit(); bands.commit(); motes.commit()
    pointD.copy(bodies[0].chest).setY(bodies[0].chest.y + .2)
    rig.lights.add(pointD, wings ? '#55dcc9' : family.palette.body, (1.2 * smoothstep(.1, .45, progress) + 1.8 * Math.exp(-(((progress - .5) / .08) ** 2))) * fade * (wings ? .46 : 1), 3.2)
  })
}

// ---------------------------------------------------------------------------
// Воздействия на врага: ослабление, очарование, страх
// ---------------------------------------------------------------------------

/** Тень на полу: вычитающее смешение темнит пол без чёрного края. */
function shade(color: THREE.ColorRepresentation, opacity: number) {
  return new THREE.MeshBasicMaterial({ color, transparent: true, opacity, blending: THREE.SubtractiveBlending, premultipliedAlpha: true, depthWrite: false, vertexColors: true })
}

function createHex(cue: ChannelCue, actors: readonly Actor[], map: TacticalMap, family: SpellFamily): Effect | null {
  const bodies = channelBodies(cue, actors, map, 6)
  if (!bodies.length) return null
  const rig = rigFor(cue, family, map)
  const { detail, group, mats, geo, material } = rig
  const ringsPer = 3
  const rings = batch(group, geo.torus, mats.line, bodies.length * ringsPer)
  const shades = batch(group, geo.disc, material(shade('#5a4a6a', .55)), bodies.length)
  // Знак над головой — вращающееся кольцо-печать, а не светящийся шар.
  const marks = batch(group, geo.torus, mats.line, bodies.length)
  const dripPer = byDetail(detail, 8, 5, 2)
  const drips = batch(group, geo.sphere, mats.halo, bodies.length * dripPer)
  const bands = batch(group, rig.geo.disc, mats.floor, bodies.length)

  return finish(rig, bodies, (progress) => {
    const fade = 1 - smoothstep(.84, 1, progress)
    bodies.forEach((body, target) => {
      const delay = target * .05
      const scale = Math.max(1, body.width * .8)
      // Знак вспыхивает над головой, затем три кольца опускаются оковами.
      const mark = Math.exp(-(((progress - .16 - delay) / .07) ** 2))
      pointA.copy(body.head).setY(body.head.y + .3)
      turn.setFromAxisAngle(UP, progress * 9).multiply(FLAT)
      if (mark > .02) marks.place(target, pointA, (.12 + .16 * mark) * scale, undefined, undefined, mark, turn)
      else marks.hide(target)
      for (let ring = 0; ring < ringsPer; ring += 1) {
        const slot = target * ringsPer + ring
        const t = clamp01((progress - .18 - delay - ring * .07) / .38)
        if (t <= 0 || fade <= .01) { rings.hide(slot); continue }
        const drop = easeOutCubic(t)
        // Сверху вниз и сужаясь: от макушки к щиколоткам, нижнее кольцо — у ног.
        const rest = .12 + ring * .22
        pointB.copy(body.feet).setY(body.head.y + .45 - drop * (body.head.y + .45 - body.feet.y - rest))
        const radius = (.62 - .3 * drop) * scale
        turn.setFromAxisAngle(UP, progress * (ring % 2 ? -3 : 3)).multiply(FLAT)
        rings.place(slot, pointB, radius, radius, radius * (1 + .25 * (1 - drop)), fade * (.55 + .45 * drop), turn)
      }
      const dark = smoothstep(.3, .55, progress - delay) * fade
      if (dark > .01) shades.place(target, body.feet, .7 * scale, 1, .7 * scale, dark)
      else shades.hide(target)
      if (dark > .01) bands.place(target, body.feet, .5 * scale, 1, .5 * scale, dark * .6)
      else bands.hide(target)
      for (let drip = 0; drip < dripPer; drip += 1) {
        const slot = target * dripPer + drip
        const age = ((progress - .35 - delay) * 1.6 + noise(drip * 3.3 + target)) % 1
        if (progress < .35 + delay || fade <= .02) { drips.hide(slot); continue }
        const angle = noise(drip * 7.1) * TAU
        pointC.set(body.feet.x + Math.cos(angle) * .3 * scale, body.chest.y - age * (body.chest.y - body.feet.y), body.feet.z + Math.sin(angle) * .3 * scale)
        drips.place(slot, pointC, .022, .05, .022, Math.sin(Math.PI * age) * fade)
      }
    })
    rings.commit(); shades.commit(); marks.commit(); drips.commit(); bands.commit()
    rig.lights.add(bodies[0].chest, family.palette.body, 2 * smoothstep(.15, .45, progress) * fade, 3)
  })
}

function createCharm(cue: ChannelCue, actors: readonly Actor[], map: TacticalMap, family: SpellFamily): Effect | null {
  const bodies = channelBodies(cue, actors, map, 6)
  if (!bodies.length) return null
  const caster = actorFor(actors, cue.actorId)
  const rig = rigFor(cue, family, map)
  const { detail, group, mats, geo } = rig
  const source = caster && visible(map, caster) ? hand(map, caster, caster) : null
  const threads = bodies.map((body) => source && caster && caster.id !== body.targetId && visiblePath(map, caster, { x: Math.floor(body.feet.x), y: Math.floor(body.feet.z) }) ? source : null)
  const threadBeads = byDetail(detail, 12, 8, 5)
  const beads = batch(group, geo.sphere, mats.line, bodies.length * threadBeads)
  const memory = spellIdFromEffect(cue.spellId) === 'modify-memory'
  const control = spellIdFromEffect(cue.spellId) === 'dominate-person'
  const strands = memory ? 2 : 1
  const threadsMesh = batch(group, geo.rod, mats.line, bodies.length * threadBeads * strands)
  // Две нити воспоминания расплетаются и вновь смыкаются. При подчинении
  // звенья натягиваются по прямой, а у остальных чар нить идёт волной.
  const trace = (from: THREE.Vector3, to: THREE.Vector3, u: number, time: number, strand: number, out: THREE.Vector3) => {
    out.lerpVectors(from, to, u)
    const phase = u * TAU * (memory ? 1.5 : 1) - time * 14 + strand * Math.PI
    const radius = (memory ? .32 : control ? .035 : .16) * Math.sin(Math.PI * u)
    const dx = to.x - from.x, dz = to.z - from.z
    const across = radius * Math.cos(phase) / (Math.hypot(dx, dz) || 1)
    out.x += dz * across
    out.z -= dx * across
    out.y += radius * Math.sin(phase)
  }
  const halos = batch(group, geo.torus, mats.line, bodies.length * 2)
  const loopPer = byDetail(detail, 14, 10, 6)
  const loops = batch(group, geo.sphere, mats.mote, bodies.length * loopPer)
  const glows = batch(group, geo.sphere, mats.halo, bodies.length)

  return finish(rig, bodies.map(body => ({ ...body, delay: .25 })), (progress) => {
    const fade = 1 - smoothstep(.84, 1, progress)
    bodies.forEach((body, target) => {
      const from = threads[target]
      // Волнистая нить тянется от руки к голове цели.
      for (let bead = 0; bead < threadBeads; bead += 1) {
        const slot = target * threadBeads + bead
        const t = bead / threadBeads
        const run = clamp01((progress - .06) / .26)
        const gone = smoothstep(.38, .5, progress)
        if (!from || t > run || gone >= 1) {
          beads.hide(slot)
          for (let i = 0; i < strands; i++) threadsMesh.hide(slot * strands + i)
          continue
        }
        for (let i = 0; i < strands; i++) {
          trace(from, body.head, t, progress, i, pointA)
          trace(from, body.head, Math.min(run, t + 1 / threadBeads), progress, i, pointB)
          threadsMesh.stretch(slot * strands + i, pointA, pointB, control ? .034 : .022, (1 - gone) * (.46 + .4 * t))
        }
        beads.place(slot, pointA, control ? .078 : .049, undefined, undefined, (1 - gone) * (.5 + .5 * t))
      }
      // Наклонный венец кружит у головы, второй — встречно.
      const crown = smoothstep(caster?.id === body.targetId ? .035 : .28, .42, progress) * fade
      for (let ring = 0; ring < 2; ring += 1) {
        const slot = target * 2 + ring
        if (crown <= .01) { halos.hide(slot); continue }
        euler.set(-Math.PI / 2 + (ring ? -.45 : .45) * Math.cos(progress * 6 + ring), progress * (ring ? -4 : 4), 0, 'YXZ')
        tilt.setFromEuler(euler)
        pointB.copy(body.head).setY(body.head.y + .06 + ring * .08)
        const radius = (.3 + .06 * ring) * Math.max(1, body.width * .7)
        halos.place(slot, pointB, radius, radius, radius, crown * (ring ? .6 : 1), tilt)
      }
      // «Восьмёрка» частиц вокруг головы, медленно стягивается.
      for (let mote = 0; mote < loopPer; mote += 1) {
        const slot = target * loopPer + mote
        if (crown <= .01) { loops.hide(slot); continue }
        const phase = mote / loopPer * TAU + progress * 7
        const squeeze = 1 - .35 * smoothstep(.4, .9, progress)
        const scale = .42 * squeeze * Math.max(1, body.width * .7)
        const denominator = 1 + Math.sin(phase) ** 2
        pointC.set(body.head.x + scale * Math.cos(phase) / denominator, body.head.y + .1 + scale * .6 * Math.sin(phase) * Math.cos(phase) / denominator, body.head.z + scale * .5 * Math.sin(phase * 2) / denominator)
        loops.place(slot, pointC, .028, undefined, undefined, crown * (.5 + .5 * Math.sin(phase * 3)))
      }
      const pulse = Math.exp(-(((progress - .36) / .07) ** 2))
      if (pulse > .02) glows.place(target, body.head, .1 + .22 * pulse, undefined, undefined, pulse * .8)
      else glows.hide(target)
    })
    threadsMesh.commit(); beads.commit(); halos.commit(); loops.commit(); glows.commit()
    rig.lights.add(bodies[0].head, family.palette.body, 2.2 * smoothstep(.25, .45, progress) * fade, 3)
    if (source && progress < .4) rig.lights.add(source, family.palette.core, 1.2 * smoothstep(0, .1, progress), 3)
  })
}

function createFear(cue: ChannelCue, actors: readonly Actor[], map: TacticalMap, family: SpellFamily): Effect | null {
  const bodies = channelBodies(cue, actors, map, 6)
  if (!bodies.length) return null
  const rig = rigFor(cue, family, map)
  const { detail, group, mats, geo, track, material } = rig
  const spikesPer = byDetail(detail, 9, 7, 5)
  const spikeGeo = track(new THREE.ConeGeometry(1, 1, 5, 1, true).translate(0, .5, 0))
  const spikes = batch(group, spikeGeo, mats.halo, bodies.length * spikesPer)
  const edges = batch(group, geo.rod, mats.line, bodies.length * spikesPer)
  const shades = batch(group, geo.disc, material(shade('#6a5a7a', .6)), bodies.length)
  const pulses = batch(group, track(bandGeometry(.22, byDetail(detail, 36, 24, 16))), material(additive(glow(family.palette.body, 1.4), .7, { vertexColors: true })), bodies.length)
  const fleePer = byDetail(detail, 8, 5, 2)
  const flee = batch(group, geo.sphere, mats.mote, bodies.length * fleePer)

  return finish(rig, bodies, (progress) => {
    const fade = 1 - smoothstep(.84, 1, progress)
    bodies.forEach((body, target) => {
      const scale = Math.max(1, body.width * .8)
      // Шипы выбрасываются из груди наружу и дрожат, затем втягиваются.
      const thrust = easeOutCubic(clamp01((progress - .2) / .14))
      // Шипы не уходят совсем: дрожащий остаток держит страх до конца такта.
      const retract = smoothstep(.6, .82, progress) * .5
      const reach = thrust * (1 - retract) * fade
      for (let spike = 0; spike < spikesPer; spike += 1) {
        const slot = target * spikesPer + spike
        if (reach <= .02) { spikes.hide(slot); edges.hide(slot); continue }
        const angle = spike / spikesPer * TAU + body.seed * 4
        const quiver = 1 + .12 * Math.sin(progress * 70 + spike * 2.1)
        const length = (.55 + .3 * noise(spike * 3.7 + target)) * reach * quiver * scale
        pointA.copy(body.chest).setY(body.chest.y + signed(spike * 1.9) * .25)
        pointB.set(pointA.x + Math.cos(angle) * length, pointA.y + signed(spike * 5.3) * .25 * length, pointA.z + Math.sin(angle) * length)
        pointC.subVectors(pointB, pointA).normalize()
        turn.setFromUnitVectors(UP, pointC)
        spikes.place(slot, pointA, .07 * scale, length, .07 * scale, .9 * (1 - retract) * fade, turn)
        edges.stretch(slot, pointA, pointB, .012, (1 - retract) * fade)
      }
      // Тень под целью начинает расползаться ещё до удара.
      const dark = smoothstep(.04, .45, progress) * fade
      if (dark > .01) shades.place(target, body.feet, (.5 + .6 * dark) * scale, 1, (.5 + .6 * dark) * scale, dark)
      else shades.hide(target)
      // Два удара сердца: кольцо у ног сжимается рывками.
      const beat = Math.max(Math.exp(-(((progress - .32) / .04) ** 2)), Math.exp(-(((progress - .5) / .04) ** 2)))
      if (beat > .02) pulses.place(target, body.feet, (.75 - .25 * beat) * scale, 1, (.75 - .25 * beat) * scale, beat)
      else pulses.hide(target)
      for (let grain = 0; grain < fleePer; grain += 1) {
        const slot = target * fleePer + grain
        const age = (progress - .3 - grain * .04) / .45
        if (age <= 0 || age >= 1) { flee.hide(slot); continue }
        const angle = noise(grain * 4.4 + target) * TAU
        const radius = (.3 + 1.1 * easeOutCubic(age)) * scale
        pointC.set(body.feet.x + Math.cos(angle) * radius, body.chest.y + .3 * age, body.feet.z + Math.sin(angle) * radius)
        flee.place(slot, pointC, .03, undefined, undefined, Math.sin(Math.PI * age) * fade)
      }
    })
    spikes.commit(); edges.commit(); shades.commit(); pulses.commit(); flee.commit()
    rig.lights.add(bodies[0].chest, family.palette.halo, 2.2 * smoothstep(.2, .34, progress) * (1 - smoothstep(.6, .85, progress)), 3)
  })
}

// ---------------------------------------------------------------------------
// Призыв, телепорт, знак
// ---------------------------------------------------------------------------

function createSummon(cue: ChannelCue, actors: readonly Actor[], map: TacticalMap, family: SpellFamily): Effect | null {
  const caster = actorFor(actors, cue.actorId)
  const targetId = cue.targetId ?? cue.targetIds?.[0]
  const targetActor = actorFor(actors, targetId)
  if (!cue.position && targetId && (!targetActor || missed(cue, targetId))) return null
  const point = cue.position ?? targetActor ?? caster
  if (!point || !visible(map, point)) return null
  const rig = rigFor(cue, family, map)
  const { detail, group, mats, geo, track, material } = rig
  const body = bodyOf(map, point, cue.position ? null : targetActor ?? caster, 0)
  const scale = Math.max(1, body.width * .8)
  const circle = new THREE.Mesh(track(bandGeometry(.12, byDetail(detail, 56, 36, 22))), material(additive(glow(family.palette.body, 1.5), .8, { vertexColors: true })))
  circle.position.copy(body.feet)
  const inner = new THREE.Mesh(geo.torus, mats.line)
  inner.quaternion.copy(FLAT)
  inner.position.copy(body.feet).setY(body.feet.y + .03)
  const spokesCount = family.motif ? Math.max(3, family.motif.count) : byDetail(detail, 8, 6, 4)
  const spokes = batch(group, geo.rod, mats.line, spokesCount)
  const columnMaterial = material(additive(glow(family.palette.body, 1.1), .45, { vertexColors: true, side: THREE.DoubleSide }))
  const column = new THREE.Mesh(track(columnGeometry(.55, .25, 2.1, byDetail(detail, 22, 16, 10))), columnMaterial)
  column.position.copy(body.feet)
  const flash = new THREE.Mesh(geo.sphere, mats.core)
  flash.position.copy(body.chest).setY(body.chest.y + .3)
  group.add(circle, inner, column, flash)
  const riseCount = byDetail(detail, 24, 16, 8)
  const motes = motesLayer(rig, riseCount)
  group.userData.position = [body.feet.x, body.feet.z]

  const width = Math.max(body.width, family.motif?.shape === 'wing' ? 1 : 1.62)
  return finish(rig, [{ feet: body.feet, width, delay: .14 }], (progress) => {
    const fade = 1 - smoothstep(.82, 1, progress)
    // Круг чертится и вращается, спицы вырастают от середины к краю.
    const draw = easeOutCubic(clamp01((progress - .06) / .3))
    circle.scale.setScalar(Math.max(.001, .75 * scale * (.4 + .6 * draw)))
    ;(circle.material as THREE.MeshBasicMaterial).opacity = .8 * draw * fade
    circle.visible = draw > .01 && fade > .01
    inner.scale.setScalar(Math.max(.001, .45 * scale * draw))
    inner.rotation.z = progress * 5
    inner.visible = draw > .01 && fade > .01
    for (let spoke = 0; spoke < spokesCount; spoke += 1) {
      if (draw <= .01 || fade <= .01) { spokes.hide(spoke); continue }
      const angle = spoke / spokesCount * TAU - progress * 2.4
      pointA.set(body.feet.x + Math.cos(angle) * .2 * scale, body.feet.y + .03, body.feet.z + Math.sin(angle) * .2 * scale)
      pointB.set(body.feet.x + Math.cos(angle) * .75 * scale * draw, body.feet.y + .03, body.feet.z + Math.sin(angle) * .75 * scale * draw)
      spokes.stretch(spoke, pointA, pointB, .014, fade)
    }
    const raise = smoothstep(.3, .5, progress) * (1 - smoothstep(.66, .86, progress))
    column.scale.set(scale, .2 + .8 * easeOutCubic(clamp01((progress - .3) / .3)), scale)
    columnMaterial.opacity = .45 * raise
    column.visible = raise > .01
    for (let index = 0; index < riseCount; index += 1) {
      const age = (progress - .28 - index / riseCount * .3) / .38
      if (age <= 0 || age >= 1) { motes.hide(index); continue }
      const angle = index * 2.4 + age * (family.motif?.movement === 'orbit' ? 10 : 4)
      const radius = (family.motif?.movement === 'bloom' ? .18 + .55 * age : .7 - .5 * age) * scale
      pointC.set(body.feet.x + Math.cos(angle) * radius, body.feet.y + .05 + age * 1.6 * scale, body.feet.z + Math.sin(angle) * radius)
      motes.layer.place(index, pointC, rig.size, undefined, undefined, Math.sin(Math.PI * age) ** .5, rig.orientations[index % 64])
    }
    const burst = Math.exp(-(((progress - .64) / .06) ** 2))
    flash.scale.setScalar(Math.max(.001, .076 + .126 * burst))
    flash.visible = burst > .02
    motes.commit(); spokes.commit()
    rig.lights.add(flash.position, family.palette.body, (1.4 * draw + 2 * burst) * fade, 3.5)
  })
}

function createTeleport(cue: ChannelCue, actors: readonly Actor[], map: TacticalMap, family: SpellFamily): Effect | null {
  const caster = actorFor(actors, cue.actorId)
  const arrival = cue.position ?? caster
  if (!arrival || !visible(map, arrival)) return null
  if (cue.from && !visible(map, cue.from)) return null
  const rig = rigFor(cue, family, map)
  const { detail, group, mats, geo } = rig
  const there = bodyOf(map, arrival, cue.position ? null : caster, 0)
  const here = cue.from && (cue.from.x !== arrival.x || cue.from.y !== arrival.y) ? bodyOf(map, cue.from, null, 1) : null
  const showThread = cue.from && here && mistTraceVisible(map, cue.from, arrival)
  const gatherCount = byDetail(detail, 16, 10, 6)
  const threadCount = byDetail(detail, 14, 9, 5)
  const openCount = byDetail(detail, 16, 10, 6)
  const motes = batch(group, geo.sphere, mats.mote, gatherCount + threadCount + openCount)
  const portals = batch(group, geo.torus, mats.line, 2)
  const vortex = cue.motion === 'reduced' ? null : radiance(group, rig, 2, family.palette.halo, .46)
  const flashes = batch(group, geo.sphere, mats.core, 2)
  const residue = residueLayer(rig, here ? [here.feet, there.feet] : [there.feet], .45)
  const arcAt = (t: number, out: THREE.Vector3) => {
    out.lerpVectors(here!.chest, there.chest, t)
    out.y += Math.sin(Math.PI * t) * .9
    return out
  }
  const facing = new THREE.Quaternion()
  // Плоскость немного откинута назад, чтобы обод читался и при взгляде сверху.
  facing.setFromEuler(euler.set(-.46, -.39, 0, 'YXZ'))

  return finish(rig, [{ ...there, delay: here ? .51 : .3 }], (progress) => {
    const origin = here ?? there
    // Уход: частицы стягиваются к груди, кольцо сжимается.
    for (let index = 0; index < gatherCount; index += 1) {
      const age = (progress - .03 - index * .006) / .34
      if (age <= 0 || age >= 1) { motes.hide(index); continue }
      const angle = index / gatherCount * TAU + age * 4
      const radius = .65 * (1 - easeOutCubic(age))
      pointA.set(origin.chest.x + Math.cos(angle) * radius, origin.feet.y + .1 + (origin.chest.y - origin.feet.y) * (noise(index * 1.3) * (1 - age) + age), origin.chest.z + Math.sin(angle) * radius)
      motes.place(index, pointA, .03, undefined, undefined, Math.sin(Math.PI * age) ** .5)
    }
    const shrink = clamp01((progress - .03) / .41)
    const collapse = smoothstep(.49, 1, shrink)
    if (here && shrink > 0 && shrink < 1) portals.place(0, origin.chest, .53 * (1 - collapse) + .05, .84 - .2 * collapse, .5, Math.sin(Math.PI * shrink), facing)
    else portals.hide(0)
    const pop = here ? Math.exp(-(((progress - .4) / .056) ** 2)) : 0
    if (here && shrink > 0 && progress < .58) vortex?.place(0, origin.chest, 1.12 - collapse * .48, 1.4, .94,
      smoothstep(.03, .29, progress) * (1 - smoothstep(.4, .58, progress)))
    else vortex?.hide(0)
    if (pop > .02) flashes.place(0, origin.chest, .06 + .14 * pop, undefined, undefined, pop)
    else flashes.hide(0)
    // Нить: искры по дуге от точки ухода к точке прибытия.
    for (let index = 0; index < threadCount; index += 1) {
      const slot = gatherCount + index
      const t = (index + .5) / threadCount
      const life = ((progress - .4) / .2 - t * .6) / .4
      if (!showThread || life <= 0 || life >= 1) { motes.hide(slot); continue }
      arcAt(t, pointB)
      pointB.y += .14 * Math.sin(index * 2.4 + life)
      motes.place(slot, pointB, .031 * Math.sin(life * Math.PI), undefined, undefined, .9)
    }
    // Прибытие: кольцо раскрывается, частицы разлетаются наружу.
    const open = clamp01((progress - (here ? .49 : .12)) / (here ? .43 : .8))
    if (open > 0 && open < 1) {
      portals.place(1, there.chest, .1 + .5 * easeOutCubic(open), .34 + .55 * easeOutCubic(open), .5, Math.sin(Math.PI * open), facing)
      vortex?.place(1, there.chest, .4 + .72 * easeOutCubic(open), 1.46, .96, Math.sin(Math.PI * open))
    } else { portals.hide(1); vortex?.hide(1) }
    // Акцент в момент звука получения, после раскрытия прохода.
    const land = Math.exp(-(((progress - (here ? .784 : .72)) / .055) ** 2))
    if (land > .02) flashes.place(1, there.chest, .08 + .18 * land, undefined, undefined, land)
    else flashes.hide(1)
    for (let index = 0; index < openCount; index += 1) {
      const slot = gatherCount + threadCount + index
      const age = (progress - (here ? .56 : .33) - index * .006) / .34
      if (age <= 0 || age >= 1) { motes.hide(slot); continue }
      const angle = index / openCount * TAU
      const radius = .15 + .6 * easeOutCubic(age)
      pointC.set(there.chest.x + Math.cos(angle) * radius, there.feet.y + .1 + (there.chest.y - there.feet.y) * (1 - age * .6), there.chest.z + Math.sin(angle) * radius)
      motes.place(slot, pointC, .03, undefined, undefined, Math.sin(Math.PI * age) ** .5)
    }
    residue.update(progress, (index) => here && index === 0
      ? smoothstep(.2, .32, progress) * (1 - smoothstep(.43, .69, progress))
      : smoothstep(here ? .5 : .32, here ? .6 : .42, progress) * (1 - smoothstep(.84, 1, progress)), .7)
    motes.commit(); portals.commit(); flashes.commit(); vortex?.commit()
    if (here && progress < .5) rig.lights.add(origin.chest, family.palette.body, 2 * Math.max(pop, .5 * smoothstep(.05, .3, progress) * (1 - collapse)), 3)
    if (open > 0) rig.lights.add(there.chest, family.palette.body, 2.6 * Math.max(land, .4 * (1 - open)), 3)
  })
}

function createGlyph(cue: ChannelCue, actors: readonly Actor[], map: TacticalMap, family: SpellFamily): Effect | null {
  const bodies = channelBodies(cue, actors, map, 3)
  if (!bodies.length) return null
  const rig = rigFor(cue, family, map)
  const { detail, group, mats, geo } = rig
  const ticksPer = family.motif ? 2 * family.motif.count : byDetail(detail, 12, 8, 6)
  const watch = family.motif?.shape === 'eye'
  const circles = batch(group, geo.torus, mats.line, bodies.length * 2)
  const ticks = batch(group, geo.rod, mats.body, bodies.length * ticksPer)
  const eyes = batch(group, geo.sphere, mats.core, bodies.length)
  const glintPer = byDetail(detail, 8, 5, 2)
  const motes = motesLayer(rig, bodies.length * glintPer)

  return finish(rig, bodies, (progress) => {
    bodies.forEach((body, target) => {
      const scale = Math.max(1, body.width * .8)
      // Круг чертится у груди, крутится, вспыхивает «глазом», складывается и уходит вверх.
      const draw = easeOutCubic(clamp01((progress - .08) / .3))
      const fold = smoothstep(.6, .97, progress)
      const height = (watch ? body.head.y + .14 : body.chest.y + .1) + .6 * fold
      const pitch = watch ? 1.04 : .5 + fold * .9
      const yaw = watch ? Math.sin(progress * TAU) * .78 : progress * 3
      euler.set(-Math.PI / 2 + pitch, yaw, 0, 'YXZ')
      tilt.setFromEuler(euler)
      pointA.copy(body.chest).setY(height)
      const radius = .58 * scale * draw * (1 - .6 * fold)
      if (draw > .01 && fold < 1) {
        circles.place(target * 2, pointA, radius, watch ? radius * .55 : radius, radius, 1 - fold, tilt)
        euler.set(-Math.PI / 2 + pitch, watch ? yaw : -progress * 5, 0, 'YXZ')
        turn.setFromEuler(euler)
        circles.place(target * 2 + 1, pointA, radius * .6, radius * .6, radius * .6, (1 - fold) * .8, turn)
      } else { circles.hide(target * 2); circles.hide(target * 2 + 1) }
      for (let tick = 0; tick < ticksPer; tick += 1) {
        const slot = target * ticksPer + tick
        if (draw <= .01 || fold >= 1 || tick / ticksPer > draw) { ticks.hide(slot); continue }
        const angle = tick / ticksPer * TAU
        const z = Math.sin(angle) * radius * (watch ? .55 : 1)
        pointB.set(Math.cos(angle) * radius * 1.05, 0, z * 1.05).applyQuaternion(turn.setFromEuler(euler.set(pitch, yaw, 0, 'YXZ'))).add(pointA)
        pointC.set(Math.cos(angle) * radius * 1.22, 0, z * 1.22).applyQuaternion(turn).add(pointA)
        ticks.stretch(slot, pointB, pointC, .012, 1 - fold)
      }
      const eye = Math.exp(-(((progress - .46) / .07) ** 2))
      if (eye > .02) eyes.place(target, pointA, .05 + .12 * eye, .05 + .07 * eye, .05 + .12 * eye, eye)
      else eyes.hide(target)
      for (let grain = 0; grain < glintPer; grain += 1) {
        const age = (progress - .45 - grain * .03) / .52
        motes.emit(target * glintPer + grain, body.feet, age, body.seed * 3 + grain * .19, .4 * scale, 1)
      }
    })
    circles.commit(); ticks.commit(); eyes.commit(); motes.commit()
    pointD.copy(bodies[0].chest)
    rig.lights.add(pointD, family.palette.body, (1.2 * smoothstep(.08, .38, progress) + 1.6 * Math.exp(-(((progress - .46) / .08) ** 2))) * (1 - smoothstep(.7, .95, progress)), 3)
  })
}

// ---------------------------------------------------------------------------
// Реестр форм
// ---------------------------------------------------------------------------

type Creator = (cue: SpellAnimationCue, actors: readonly Actor[], map: TacticalMap, family: SpellFamily) => Effect | null

const FORM_CREATORS: Readonly<Record<SpellForm, Creator>> = {
  bolt: (cue, actors, map, family) => cue.kind === 'projectile' ? createBolt(cue, actors, map, family) : null,
  ray: (cue, actors, map, family) => cue.kind === 'beam' ? createRay(cue, actors, map, family) : null,
  cone: (cue, actors, map, family) => cue.kind === 'burst' ? createCone(cue, actors, map, family) : null,
  line: (cue, actors, map, family) => cue.kind === 'burst' ? createLine(cue, actors, map, family) : null,
  blast: (cue, actors, map, family) => cue.kind === 'burst' ? createBlast(cue, actors, map, family) : null,
  column: (cue, actors, map, family) => cue.kind === 'burst' ? createColumn(cue, actors, map, family) : null,
  field: (cue, actors, map, family) => cue.kind === 'burst' ? createField(cue, actors, map, family) : null,
  aura: (cue, actors, map, family) => cue.kind === 'aura' ? createAura(cue, actors, map, family) : null,
  touch: (cue, actors, map, family) => cue.kind === 'channel' ? createTouch(cue, actors, map, family) : null,
  strike: (cue, actors, map, family) => cue.kind === 'channel' ? createStrike(cue, actors, map, family) : null,
  heal: (cue, actors, map, family) => cue.kind === 'channel' ? createHeal(cue, actors, map, family) : null,
  ward: (cue, actors, map, family) => cue.kind === 'channel' ? createWard(cue, actors, map, family) : null,
  empower: (cue, actors, map, family) => cue.kind === 'channel' ? createEmpower(cue, actors, map, family) : null,
  hex: (cue, actors, map, family) => cue.kind === 'channel' ? createHex(cue, actors, map, family) : null,
  charm: (cue, actors, map, family) => cue.kind === 'channel' ? createCharm(cue, actors, map, family) : null,
  fear: (cue, actors, map, family) => cue.kind === 'channel' ? createFear(cue, actors, map, family) : null,
  summon: (cue, actors, map, family) => cue.kind === 'channel' ? createSummon(cue, actors, map, family) : null,
  teleport: (cue, actors, map, family) => cue.kind === 'channel' ? createTeleport(cue, actors, map, family) : null,
  glyph: (cue, actors, map, family) => cue.kind === 'channel' ? createGlyph(cue, actors, map, family) : null,
}

/**
 * Семейный эффект заклинания или `null`: у такта нет семейства (знак
 * концентрации) или точка скрыта туманом — тогда работает прежний путь.
 */
export function createFamilySpellEffect3D(cue: CombatAnimationCue, actors: readonly Actor[], map: TacticalMap): Effect | null {
  if (!('spellId' in cue)) return null
  const family = spellFamilyOf(cue)
  if (!family) return null
  return FORM_CREATORS[family.form](cue, actors, map, family)
}
