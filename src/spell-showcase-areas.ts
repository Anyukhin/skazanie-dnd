/**
 * Образцовые 3D-эффекты: площадные заклинания и ауры.
 * Приём и правила — `src/spell-showcase-kit.ts`, образцы — `src/spell-showcase-3d.ts`.
 *
 * Область здесь — одно явление, а не значок на клетку: волна, купол, столб,
 * стена или россыпь с разбросом по клеткам. Середина прозрачна, яркое — край,
 * пол и контур, поэтому фигурки внутри области остаются видны.
 *
 * - «Волна грома» — три выгнутые стенки сжатого воздуха катятся от рук через
 *   куб, поднимая пыль с пола;
 * - «Дребезги» — звонкая сфера сжимается и лопается: осколки разлетаются и
 *   ложатся на пол, по полу бегут трещины.
 *
 * Клетки области — только `openCells` (клетки сервера, туман отдаёт эффект
 * прежнему пути), цели — `cue.targetIds`; цель с исходом «промах» или
 * «перехвачено» не отмечается.
 */

import * as THREE from 'three'
import { effectLightRig, visualPoint } from './board3d-spell-effects'
import { terrainHeightAt } from './board3d-terrain'
import { cellAt } from './tactical-map-client'
import { actorPresentationCenter, actorPresentationSize } from './tactical-ui'
import {
  clamp01, smoothstep, easeOutCubic, noise, signed, pointA, pointB, pointC, glow, additive, resources, batch, rodGeometry, softDiscGeometry, flameGeometry, columnGeometry,
  actorFor, visible, detailOf, byDetail, openCells, spread,
  type Actor, type Effect, type BurstCue, type ShowcaseTable,
} from './spell-showcase-kit'
import type { TacticalMap } from './types'
import type { BoardPoint, SpellAnimationCue } from './combat-animation'

type AuraCue = Extract<SpellAnimationCue, { kind: 'aura' }>

// ---------------------------------------------------------------------------
// Общие детали пачки
// ---------------------------------------------------------------------------

const FORWARD_Z = new THREE.Vector3(0, 0, 1)
const UP_AXIS = new THREE.Vector3(0, 1, 0)
const pointD = new THREE.Vector3()
const pointE = new THREE.Vector3()
const turn = new THREE.Quaternion()

/** Когда фронт, идущий по `1 − (1 − t)^1,7`, проходит долю пути `fraction`. */
const frontInverse = (fraction: number) => 1 - (1 - clamp01(fraction)) ** (1 / 1.7)

type Area = {
  cells: BoardPoint[]
  /** Середина области на полу. */
  center: THREE.Vector3
  /** Радиус области в клетках: до дальнего края самой дальней клетки. */
  radius: number
  /** Точки пола в середине каждой клетки. */
  floor: THREE.Vector3[]
}

/**
 * Область такта: клетки сервера (`openCells`), середина и радиус. Скрытая
 * клетка — `null`. Эффект кладёт клетки в `group.userData.area.cells`, чтобы
 * проверки сверяли нарисованное с площадью сервера.
 */
function areaOf(cue: BurstCue, actors: readonly Actor[], map: TacticalMap): Area | null {
  const cells = openCells(map, cue, actors)
  if (!cells) return null
  let sumX = 0, sumZ = 0
  for (const cell of cells) { sumX += cell.x + .5; sumZ += cell.y + .5 }
  const cx = sumX / cells.length, cz = sumZ / cells.length
  const radius = cells.reduce((maximum, cell) => Math.max(maximum, Math.hypot(cell.x + .5 - cx, cell.y + .5 - cz) + .5), .5)
  const floor = cells.map((cell) => new THREE.Vector3(cell.x + .5, terrainHeightAt(map, cell.x, cell.y) + .03, cell.y + .5))
  return { cells, center: new THREE.Vector3(cx, terrainHeightAt(map, cx, cz), cz), radius, floor }
}

type AreaTarget = { feet: THREE.Vector3; chest: THREE.Vector3; seed: number }

/**
 * Существа области: видимые цели такта. Исход «промах» или «перехвачено»
 * значит, что заклинание их не взяло, — такие цели не отмечаются.
 */
function areaTargets(cue: BurstCue, actors: readonly Actor[], map: TacticalMap): AreaTarget[] {
  return cue.targetIds.flatMap((id, index) => {
    const actor = actorFor(actors, id)
    const outcome = cue.targetOutcomes?.[id]
    if (!actor || !visible(map, actor) || outcome === 'miss' || outcome === 'blocked') return []
    return [{ feet: visualPoint(map, actor, actor, .02), chest: visualPoint(map, actor, actor, .8), seed: noise(index * 4.7 + 1.3) }]
  })
}

/**
 * Тень: вычитающее смешение — затемняет то, что за ней, на цвет × вершинный
 * цвет × непрозрачность. Мягкое пятно с таким материалом — тёмное облако или
 * сумрак без чёрного края.
 */
function shade(color: THREE.ColorRepresentation, opacity: number) {
  return new THREE.MeshBasicMaterial({ color, transparent: true, opacity, blending: THREE.SubtractiveBlending, premultipliedAlpha: true, depthWrite: false, vertexColors: true })
}

/** Плоское кольцо на полу: светится середина полосы, края гаснут. */
function bandGeometry(width: number, segments: number) {
  const geometry = new THREE.RingGeometry(Math.max(.001, 1 - width), 1, segments, 2)
  geometry.rotateX(-Math.PI / 2)
  const positions = geometry.getAttribute('position') as THREE.BufferAttribute
  const colors = new Float32Array(positions.count * 3)
  for (let index = 0; index < positions.count; index += 1) {
    const r = Math.hypot(positions.getX(index), positions.getZ(index))
    const across = clamp01(1 - Math.abs((r - (1 - width / 2)) / (width / 2)))
    colors[index * 3] = colors[index * 3 + 1] = colors[index * 3 + 2] = across ** 1.4
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3))
  return geometry
}

/**
 * Оболочка: сфера (или полусфера) с ярким краем и прозрачной серединой — при
 * взгляде сверху фигурки внутри видны.
 */
function shellGeometry(segments: number, hemisphere: boolean, power = 2.2) {
  const geometry = new THREE.SphereGeometry(1, segments, Math.max(4, Math.floor(segments / 2)), 0, Math.PI * 2, 0, hemisphere ? Math.PI / 2 : Math.PI)
  const normals = geometry.getAttribute('normal') as THREE.BufferAttribute
  const colors = new Float32Array(normals.count * 3)
  for (let index = 0; index < normals.count; index += 1) {
    const level = .04 + .96 * (1 - Math.abs(normals.getY(index))) ** power
    colors[index * 3] = colors[index * 3 + 1] = colors[index * 3 + 2] = level
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3))
  return geometry
}

/**
 * Стенка: полотно шириной 1 (x от −½ до ½) и высотой 1 (y от 0), выгнутое
 * вперёд по +Z на `bulge`. Гаснет к верху и к краям.
 */
function wallGeometry(columns: number, rows: number, bulge: number) {
  const geometry = new THREE.PlaneGeometry(1, 1, columns, rows)
  geometry.translate(0, .5, 0)
  const positions = geometry.getAttribute('position') as THREE.BufferAttribute
  const colors = new Float32Array(positions.count * 3)
  for (let index = 0; index < positions.count; index += 1) {
    const x = positions.getX(index), y = positions.getY(index)
    positions.setZ(index, bulge * (1 - (2 * x) ** 2))
    // Яркие низ и гребень, прозрачная середина: стенку видно как полотно, а не пятно.
    const level = Math.max((1 - y) ** 2.2, .75 * Math.exp(-(((y - .86) / .1) ** 2)), .16) * (1 - (2 * x) ** 4)
    colors[index * 3] = colors[index * 3 + 1] = colors[index * 3 + 2] = level
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3))
  geometry.computeVertexNormals()
  return geometry
}

/** Полоса на полу вдоль X (ширина 1) глубиной 1 по Z: яркая середина, гаснет к краям. */
function stripGeometry(columns: number) {
  const geometry = new THREE.PlaneGeometry(1, 1, columns, 2)
  geometry.rotateX(-Math.PI / 2)
  const positions = geometry.getAttribute('position') as THREE.BufferAttribute
  const colors = new Float32Array(positions.count * 3)
  for (let index = 0; index < positions.count; index += 1) {
    const x = positions.getX(index), z = positions.getZ(index)
    const level = (1 - Math.abs(2 * z)) * (1 - (2 * x) ** 4)
    colors[index * 3] = colors[index * 3 + 1] = colors[index * 3 + 2] = level
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3))
  return geometry
}

/**
 * Луч сверху: открытый цилиндр высотой 1 с мягким нижним краем (свет не
 * обрезан в воздухе, пока спускается) и затуханием кверху.
 */
function beamGeometry(segments: number) {
  const geometry = new THREE.CylinderGeometry(1, 1, 1, segments, 12, true)
  geometry.translate(0, .5, 0)
  const positions = geometry.getAttribute('position') as THREE.BufferAttribute
  const colors = new Float32Array(positions.count * 3)
  for (let index = 0; index < positions.count; index += 1) {
    const y = clamp01(positions.getY(index))
    const level = smoothstep(0, .14, y) * (1 - y) ** 2.4
    colors[index * 3] = colors[index * 3 + 1] = colors[index * 3 + 2] = level
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3))
  return geometry
}

/** Осколок: вытянутый октаэдр с основанием в нуле вдоль +Y. */
function shardGeometry() {
  const geometry = new THREE.OctahedronGeometry(1, 0)
  geometry.translate(0, 1, 0)
  geometry.scale(1, .5, 1)
  return geometry
}

// ---------------------------------------------------------------------------
// Волна грома
// ---------------------------------------------------------------------------

function createThunderwave(cue: BurstCue, actors: readonly Actor[], map: TacticalMap): Effect | null {
  const caster = actorFor(actors, cue.actorId)
  const origin = cue.origin ?? caster
  const area = areaOf(cue, actors, map)
  if (!origin || !area || !visible(map, origin)) return null
  const hands = visualPoint(map, origin, caster, .95)
  const forward = new THREE.Vector3(area.center.x - hands.x, 0, area.center.z - hands.z)
  if (forward.lengthSq() < 1e-4) return null
  forward.normalize()
  const side = new THREE.Vector3(-forward.z, 0, forward.x)
  // Куб по осям сетки: проекция клетки на направление — её середина ± полуширина.
  const reachHalf = .5 * (Math.abs(forward.x) + Math.abs(forward.z))
  let near = Infinity, far = -Infinity, width = .5
  for (const cell of area.cells) {
    const dx = cell.x + .5 - hands.x, dz = cell.y + .5 - hands.z
    const along = dx * forward.x + dz * forward.z
    near = Math.min(near, along - reachHalf)
    far = Math.max(far, along + reachHalf)
    width = Math.max(width, Math.abs(dx * side.x + dz * side.z) + reachHalf)
  }
  near = Math.max(.2, near)
  const ground = area.center.y
  const detail = detailOf(cue)
  const { track, material, dispose } = resources()
  const group = new THREE.Group()
  group.userData.area = { cells: area.cells.map((cell) => [cell.x, cell.y]) }
  const lights = effectLightRig(group, detail)

  const fronts = byDetail(detail, 3, 2, 2)
  const wallMaterial = material(additive(glow('#c9d3ff', 1.4), .62, { vertexColors: true, side: THREE.DoubleSide }))
  const edgeMaterial = material(additive(glow('#eef1ff', 2.2), .85))
  const ringMaterial = material(additive(glow('#dfe5ff', 1.5), .6))
  const stripMaterial = material(additive(glow('#a9b8ff', 1.3), .6, { vertexColors: true }))
  const dustMaterial = material(additive(glow('#cdb690', 1.25), .72, { vertexColors: true }))
  const grainMaterial = material(additive(glow('#e2d1ae', 1.3), .9))
  const flashMaterial = material(additive(glow('#e9ecff', 2), .85))
  const walls = batch(group, track(wallGeometry(byDetail(detail, 14, 10, 6), 8, .35)), wallMaterial, fronts)
  // Гребень фронта: тонкий яркий стержень по низу стенки — читается сверху.
  const crest = batch(group, track(rodGeometry(1, 5)), edgeMaterial, fronts * 4)
  const strips = batch(group, track(stripGeometry(byDetail(detail, 10, 8, 4))), stripMaterial, fronts)
  const dustCells = spread(area.floor, byDetail(detail, 18, 12, 6))
  // Пыль — два слоя на клетку: пятно на полу и облачко над ним.
  const puffs = batch(group, track(softDiscGeometry(byDetail(detail, 12, 9, 7))), dustMaterial, dustCells.length * 2)
  const grains = batch(group, track(new THREE.SphereGeometry(1, 5, 4)), grainMaterial, byDetail(detail, 34, 18, 6))
  const ringGeometry = track(new THREE.TorusGeometry(1, .03, 5, byDetail(detail, 28, 18, 12)))
  const ring = new THREE.Mesh(ringGeometry, ringMaterial)
  ring.position.copy(hands).addScaledVector(forward, .3)
  ring.quaternion.setFromUnitVectors(FORWARD_Z, forward)
  const flash = new THREE.Mesh(track(new THREE.SphereGeometry(1, byDetail(detail, 12, 9, 7), 6)), flashMaterial)
  flash.position.copy(hands).addScaledVector(forward, .25)
  group.add(ring, flash)
  const yaw = new THREE.Quaternion().setFromUnitVectors(FORWARD_Z, forward)
  const crestLeft = new THREE.Vector3(), crestRight = new THREE.Vector3()
  const dust = dustCells.map((cell, index) => ({
    cell,
    along: (cell.x - hands.x) * forward.x + (cell.z - hands.z) * forward.z,
    jitter: new THREE.Vector3(signed(index * 3.1) * .38, 0, signed(index * 5.7) * .38),
    scale: .65 + .7 * noise(index * 8.9 + 2),
  }))
  const grainSeeds = Array.from({ length: grains.mesh.count }, (_, index) => {
    const cell = area.floor[Math.floor(noise(index * 2.3 + .4) * area.floor.length)]
    return {
      cell,
      along: (cell.x - hands.x) * forward.x + (cell.z - hands.z) * forward.z,
      dx: signed(index * 4.1) * .4, dz: signed(index * 6.3) * .4, lift: .3 + noise(index * 1.9) * .55,
    }
  })
  const span = Math.max(.5, far - near)
  // Где фронт в момент `progress`: доля пути и сама дистанция от рук.
  const frontAt = (index: number, progress: number) => clamp01((progress - .08 - index * .1) / .62)
  const lightPoint = new THREE.Vector3()

  return {
    group,
    update(progressValue) {
      const progress = clamp01(progressValue)
      lights.clear()
      group.visible = progress > 0 && progress < 1
      // Хлопок у рук: воздух сжимается и бьёт вперёд кольцом.
      const clap = smoothstep(0, .08, progress) * (1 - smoothstep(.1, .22, progress))
      flash.scale.setScalar(Math.max(.001, .1 + .22 * clap))
      flashMaterial.opacity = .85 * clap
      flash.visible = clap > .02
      const burst = clamp01((progress - .05) / .2)
      ring.scale.setScalar(Math.max(.001, .12 + .45 * easeOutCubic(burst)))
      ringMaterial.opacity = .6 * (1 - burst)
      ring.visible = burst > 0 && burst < 1
      let lead = 0
      let leadDistance = near
      for (let index = 0; index < fronts; index += 1) {
        const t = frontAt(index, progress)
        const fade = smoothstep(0, .1, t) * (1 - smoothstep(.7, 1, t)) * (1 - index * .16)
        // Дошедший до края фронт оставляет на полу дрожащую полосу до конца эффекта.
        const echo = smoothstep(.7, 1, t) * (1 - smoothstep(.88, 1, progress)) * .5 * (1 - index * .25)
        if (fade <= .01) {
          walls.hide(index); for (let rod = 0; rod < 4; rod += 1) crest.hide(index * 4 + rod)
          if (echo > .01) {
            pointB.copy(hands).addScaledVector(forward, far + .1 - index * .3).setY(ground + .03)
            strips.place(index, pointB, 2 * width, 1, .7 + .2 * Math.sin(progress * 60 + index), echo, yaw)
          } else strips.hide(index)
          continue
        }
        const distance = near - .25 + (span + .25) * (1 - (1 - t) ** 1.7)
        const across = 2 * width * (.72 + .28 * t)
        const height = (1.15 - .3 * t) * (1 - index * .12)
        pointA.copy(hands).addScaledVector(forward, distance).setY(ground + .02)
        walls.place(index, pointA, across, height, 1, fade, yaw)
        crestLeft.copy(pointA).addScaledVector(side, -across * .46).addScaledVector(forward, .35 * .2).setY(ground + .07)
        crestRight.copy(pointA).addScaledVector(side, across * .46).addScaledVector(forward, .35 * .2).setY(ground + .07)
        pointB.copy(pointA).addScaledVector(forward, .35).setY(ground + .07)
        // Гребень — дуга из двух звеньев: края стенки и её выгнутая середина.
        crest.stretch(index * 4, crestLeft, pointB, .026, fade)
        crest.stretch(index * 4 + 1, pointB, crestRight, .026, fade)
        // Верхний гребень на высоте стенки: видно, что фронт — полотно, а не черта.
        const top = height * .86
        crestLeft.y += top; crestRight.y += top; pointB.y += top
        crest.stretch(index * 4 + 2, crestLeft, pointB, .018, fade * .8)
        crest.stretch(index * 4 + 3, pointB, crestRight, .018, fade * .8)
        strips.place(index, pointB.setY(ground + .03), across, 1, .9, fade, yaw)
        if (fade > lead) { lead = fade; leadDistance = distance }
      }
      walls.commit(); crest.commit(); strips.commit()
      // Пыль: клетка взметается, когда через неё проходит первый фронт, и медленно оседает.
      const settle = 1 - smoothstep(.86, 1, progress)
      const firstFront = near - .25 + (span + .25) * (1 - (1 - frontAt(0, progress)) ** 1.7)
      dust.forEach((entry, index) => {
        const hit = clamp01((firstFront - entry.along + .3) / .6)
        if (hit <= 0 || settle <= .02) { puffs.hide(index * 2); puffs.hide(index * 2 + 1); return }
        const passed = .08 + .62 * frontInverse(clamp01((entry.along - near + .25) / (span + .25)))
        const age = clamp01((progress - passed) / .5)
        pointA.copy(entry.cell).add(entry.jitter).addScaledVector(forward, .45 * easeOutCubic(age))
        const size = (.4 + .45 * easeOutCubic(age)) * entry.scale
        puffs.place(index * 2, pointA, size, 1, size, hit * (1 - .3 * age) * settle * .85)
        // Облачко поднимается, расплывается и к концу оседает обратно.
        pointA.y += .1 + .38 * Math.sin(Math.PI * Math.min(1, age * 1.4)) * (1 - .4 * age)
        puffs.place(index * 2 + 1, pointA, size * .8, 1, size * .8, hit * (1 - .4 * age) * settle * .6)
      })
      grainSeeds.forEach((grain, index) => {
        const born = .08 + .62 * frontInverse(clamp01((grain.along - near + .25) / (span + .25))) + noise(index * 7.7) * .05
        const age = clamp01((progress - born) / .45)
        if (age <= 0 || age >= 1) { grains.hide(index); return }
        const rise = Math.sin(Math.PI * Math.min(1, age * 1.6)) * grain.lift * (1 - age * .5)
        pointA.copy(grain.cell).addScaledVector(forward, .6 * easeOutCubic(age)).add(pointC.set(grain.dx * age, rise + .04, grain.dz * age))
        grains.place(index, pointA, .022 * (1 - .4 * age), undefined, undefined, (1 - age) ** .7)
      })
      puffs.commit(); grains.commit()
      if (lead > .04) lights.add(lightPoint.copy(hands).addScaledVector(forward, leadDistance).setY(ground + .8), '#c3ccff', 1.9 * lead, width * 2 + 2)
      if (clap > .05 || burst < .6) lights.add(hands, '#dfe4ff', 2.2 * Math.max(clap, .6 * (1 - burst)), 3)
    },
    dispose() { dispose(group) },
  }
}

// ---------------------------------------------------------------------------
// Дребезги
// ---------------------------------------------------------------------------

function createShatter(cue: BurstCue, actors: readonly Actor[], map: TacticalMap): Effect | null {
  const area = areaOf(cue, actors, map)
  if (!area || !visible(map, { x: area.center.x, y: area.center.z })) return null
  const detail = detailOf(cue)
  const { track, material, dispose } = resources()
  const group = new THREE.Group()
  group.userData.area = { cells: area.cells.map((cell) => [cell.x, cell.y]) }
  const lights = effectLightRig(group, detail)
  const ground = area.center.y
  const heart = area.center.clone().setY(ground + 1.05)
  const reach = Math.max(1.2, area.radius - .2)

  const shellMaterial = material(additive(glow('#cbb8ff', 1.35), .55, { vertexColors: true }))
  const coreMaterial = material(additive(glow('#f6f0ff', 2.6), .9))
  const waveMaterial = material(additive(glow('#d9ccff', 1.4), .6, { vertexColors: true, side: THREE.DoubleSide }))
  const floorWaveMaterial = material(additive(glow('#bda8ff', 1.5), .8, { vertexColors: true }))
  const crackMaterial = material(additive(glow('#e4d9ff', 2.2), .9))
  const crackHaloMaterial = material(additive(glow('#9d7cff', 1.1), .35))
  const glassMaterial = material(new THREE.MeshStandardMaterial({ color: '#e6deff', emissive: '#7a5fd6', emissiveIntensity: .7, roughness: .18, metalness: 0, flatShading: true, transparent: true, opacity: .9 }))
  const glintMaterial = material(additive(glow('#ffffff', 2.6), 1))
  const segments = byDetail(detail, 22, 16, 10)
  const sphereShell = track(shellGeometry(segments, false, 1.6))
  const sphere = new THREE.Mesh(sphereShell, shellMaterial)
  sphere.position.copy(heart)
  const core = new THREE.Mesh(track(new THREE.SphereGeometry(1, byDetail(detail, 12, 9, 7), 6)), coreMaterial)
  core.position.copy(heart)
  // Звуковая волна: сферическая оболочка после хлопка, яркая по краю.
  const wave = detail === 'minimal' ? null : new THREE.Mesh(sphereShell, waveMaterial)
  if (wave) wave.position.copy(heart)
  const floorWave = new THREE.Mesh(track(bandGeometry(.22, byDetail(detail, 48, 32, 20))), floorWaveMaterial)
  floorWave.position.copy(area.center).setY(ground + .05)
  group.add(sphere, core, floorWave)
  if (wave) group.add(wave)

  // Трещины: зигзаги от середины к краю области, по три-четыре звена.
  const crackCount = byDetail(detail, 9, 7, 5)
  const crackJoints = 4
  const crackPath = Array.from({ length: crackCount }, (_, crack) => {
    const angle = crack / crackCount * Math.PI * 2 + signed(crack * 3.3) * .3
    const length = reach * (.7 + .3 * noise(crack * 5.1))
    return Array.from({ length: crackJoints + 1 }, (_, joint) => {
      const t = joint / crackJoints
      const wobble = joint === 0 ? 0 : signed(crack * 9.7 + joint * 2.3) * .35
      const a = angle + wobble * (1 - t * .5) * .5
      const r = length * t
      const x = area.center.x + Math.cos(a) * r, z = area.center.z + Math.sin(a) * r
      return new THREE.Vector3(x, terrainHeightAt(map, x, z) + .035, z)
    })
  })
  const cracks = batch(group, track(rodGeometry(1, 4)), crackMaterial, crackCount * crackJoints)
  const crackHalo = batch(group, cracks.mesh.geometry, crackHaloMaterial, crackCount * crackJoints)
  // Осколки: разлетаются от сферы и ложатся на пол внутри области.
  const shardCount = byDetail(detail, 30, 18, 8)
  const shards = batch(group, track(shardGeometry()), glassMaterial, shardCount)
  const flight = Array.from({ length: shardCount }, (_, index) => {
    const angle = index * 2.39996 + signed(index * 1.7) * .2
    const distance = reach * (.35 + .62 * noise(index * 4.3))
    const x = area.center.x + Math.cos(angle) * distance, z = area.center.z + Math.sin(angle) * distance
    const land = new THREE.Vector3(x, terrainHeightAt(map, x, z) + .03, z)
    const spin = new THREE.Quaternion().setFromEuler(new THREE.Euler(signed(index) * 3, angle, signed(index * 2.2) * 3))
    // Лежащий осколок — плашмя на полу, повёрнут вдоль полёта.
    const rest = new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.PI / 2, 0, -angle + Math.PI / 2))
    return { land, spin, rest, arc: .45 + noise(index * 2.9) * .9, size: .08 + noise(index * 6.1) * .06, delay: noise(index * 8.3) * .14 }
  })
  const glints = batch(group, track(new THREE.SphereGeometry(1, 5, 4)), glintMaterial, byDetail(detail, 16, 10, 4))
  const pop = .36
  const lightPoint = heart.clone()

  return {
    group,
    update(progressValue) {
      const progress = clamp01(progressValue)
      lights.clear()
      group.visible = progress > 0 && progress < 1
      // Сфера звона: появляется крупной и сжимается, дрожа, до хлопка.
      const gather = smoothstep(0, .12, progress)
      const squeeze = clamp01(progress / pop)
      const tremble = 1 + .06 * Math.sin(progress * 140) * squeeze
      const before = progress < pop
      sphere.scale.setScalar(Math.max(.001, (1.15 - .8 * squeeze ** 1.6) * tremble))
      shellMaterial.opacity = .55 * gather * (before ? 1 : 0)
      sphere.visible = before && gather > .02
      // Хлопок: короткая белая вспышка на месте сферы.
      const after = clamp01((progress - pop) / (1 - pop))
      const bang = Math.exp(-((after / .07) ** 2))
      core.scale.setScalar(Math.max(.001, before ? .1 + .14 * squeeze : .25 + .7 * (1 - bang) * bang + .45 * bang))
      coreMaterial.opacity = before ? .5 + .4 * squeeze : .9 * bang
      core.visible = coreMaterial.opacity > .02
      const swell = easeOutCubic(after / .5)
      if (wave) {
        wave.scale.setScalar(Math.max(.001, .4 + reach * .95 * swell))
        waveMaterial.opacity = .5 * (1 - smoothstep(.1, .55, after)) * (before ? 0 : 1)
        wave.visible = !before && waveMaterial.opacity > .01
      }
      floorWave.scale.setScalar(Math.max(.001, .3 + reach * swell))
      floorWaveMaterial.opacity = .85 * (1 - smoothstep(.2, .6, after))
      floorWave.visible = !before && floorWaveMaterial.opacity > .01
      // Трещины бегут от середины за хлопком и остывают до конца.
      const run = easeOutCubic(after / .3)
      const cool = 1 - smoothstep(.85, 1, progress)
      crackMaterial.opacity = .9 * (.35 + .65 * Math.exp(-after * 3)) * cool
      crackHaloMaterial.opacity = .35 * (.25 + .75 * Math.exp(-after * 3)) * cool
      crackPath.forEach((path, crack) => {
        for (let joint = 0; joint < crackJoints; joint += 1) {
          const slot = crack * crackJoints + joint
          const piece = clamp01(run * crackJoints - joint)
          if (before || piece <= 0) { cracks.hide(slot); crackHalo.hide(slot); continue }
          pointA.lerpVectors(path[joint], path[joint + 1], piece)
          const thin = 1 - joint / crackJoints * .5
          cracks.stretch(slot, path[joint], pointA, .022 * thin, 1)
          crackHalo.stretch(slot, path[joint], pointA, .09 * thin, 1)
        }
      })
      // Осколки летят дугой, падают и лежат, к концу тают.
      const melt = 1 - smoothstep(.88, 1, progress)
      glassMaterial.opacity = .9 * melt
      flight.forEach((shard, index) => {
        const t = clamp01((after - shard.delay) / .42)
        if (before || t <= 0 || melt <= .02) { shards.hide(index); return }
        pointA.lerpVectors(heart, shard.land, easeOutCubic(t))
        pointA.y = heart.y + (shard.land.y - heart.y) * t * t + Math.sin(Math.PI * t) * shard.arc * (1 - t)
        if (t < 1) {
          turn.copy(shard.spin).multiply(quaternionSpin(t * 9 + index))
          shards.place(index, pointA, shard.size, shard.size * 2.4, shard.size, 1, turn)
        } else shards.place(index, pointA, shard.size, shard.size * 2.4, shard.size, 1, shard.rest)
      })
      // Блики: лежащие осколки вспыхивают по одному.
      for (let index = 0; index < glints.mesh.count; index += 1) {
        const shard = flight[(index * 7) % flight.length]
        const beat = Math.floor(progress * 24 + index * 1.7)
        const blink = Math.max(0, Math.sin((progress * 24 + index * 1.7 - beat) * Math.PI))
        const live = after > .5 && melt > .05 && noise(beat * 3.1 + index) > .45
        if (!live) { glints.hide(index); continue }
        pointA.copy(shard.land).setY(shard.land.y + .06)
        glints.place(index, pointA, .035 * blink, undefined, undefined, blink * melt)
      }
      cracks.commit(); crackHalo.commit(); shards.commit(); glints.commit()
      if (before) lights.add(lightPoint, '#c9b6ff', 1.6 * gather * (.6 + .4 * squeeze), 4)
      else {
        lights.add(lightPoint, '#d6c8ff', 3.4 * bang + .9 * Math.exp(-after * 4), reach * 2 + 1.5)
        if (cool > .05 && after > .3) lights.add(pointC.copy(area.center).setY(ground + .5), '#a990ff', .7 * cool * (1 - .5 * after), reach + 2)
      }
    },
    dispose() { dispose(group) },
  }
}

// ---------------------------------------------------------------------------
// Небесный огонь
// ---------------------------------------------------------------------------

function createFlameStrike(cue: BurstCue, actors: readonly Actor[], map: TacticalMap): Effect | null {
  const area = areaOf(cue, actors, map)
  if (!area || !visible(map, { x: area.center.x, y: area.center.z })) return null
  const detail = detailOf(cue)
  const { track, material, dispose } = resources()
  const group = new THREE.Group()
  group.userData.area = { cells: area.cells.map((cell) => [cell.x, cell.y]) }
  const lights = effectLightRig(group, detail)
  const ground = area.center.y
  const reach = Math.max(1.2, area.radius - .15)
  const sky = 5.2
  const columnRadius = Math.min(1.25, .3 + reach * .32)
  const segments = byDetail(detail, 20, 14, 10)

  const outerMaterial = material(additive(glow('#ff6a1e', 1.3), .55, { vertexColors: true, side: THREE.DoubleSide }))
  const coreMaterial = material(additive(glow('#fff1c4', 1.6), .6, { vertexColors: true, side: THREE.DoubleSide }))
  const crownMaterial = material(additive(glow('#ffe7a6', 1.3), .6, { vertexColors: true }))
  const ringMaterial = material(additive(glow('#ff9a3c', 1.5), .85, { vertexColors: true }))
  const sheetMaterial = material(additive(glow('#ff5a1a', 1), .5, { vertexColors: true }))
  const tongueMaterial = material(additive(glow('#ffa040', 1.1), .5, { vertexColors: true, side: THREE.DoubleSide }))
  const smoulderMaterial = material(additive(glow('#ff5a1a', 1.2), .8, { vertexColors: true }))
  const emberMaterial = material(additive(glow('#ffb04a', 2.6), 1))
  const column = new THREE.Mesh(track(columnGeometry(1, .8, 1, segments)), outerMaterial)
  const core = new THREE.Mesh(track(columnGeometry(1, .7, 1, segments)), coreMaterial)
  // Венец света в небе: из него падает огонь — это не взрыв на земле, а удар сверху.
  const disc = track(softDiscGeometry(byDetail(detail, 20, 14, 10)))
  const crown = new THREE.Mesh(disc, crownMaterial)
  crown.position.copy(area.center).setY(ground + sky)
  const ring = new THREE.Mesh(track(bandGeometry(.3, byDetail(detail, 48, 32, 20))), ringMaterial)
  ring.position.copy(area.center).setY(ground + .05)
  const sheet = new THREE.Mesh(disc, sheetMaterial)
  sheet.position.copy(area.center).setY(ground + .04)
  group.add(column, core, crown, ring, sheet)
  const tongueCount = byDetail(detail, 16, 10, 6)
  const tongues = batch(group, track(flameGeometry(byDetail(detail, 8, 6, 5))), tongueMaterial, tongueCount)
  const smoulderCells = spread(area.floor, byDetail(detail, 22, 14, 6))
  const smoulder = batch(group, disc, smoulderMaterial, smoulderCells.length)
  const embers = batch(group, track(new THREE.SphereGeometry(1, 5, 4)), emberMaterial, byDetail(detail, 30, 16, 6))
  const lanes = Array.from({ length: tongueCount }, (_, index) => ({ angle: index / tongueCount * Math.PI * 2 + signed(index * 2.7) * .18, seed: noise(index * 5.3) * 30, lift: .7 + noise(index * 3.1) * .6 }))
  const scatter = smoulderCells.map((cell, index) => ({
    point: cell.clone().add(pointA.set(signed(index * 2.9) * .28, .005, signed(index * 6.1) * .28)),
    reach: Math.hypot(cell.x - area.center.x, cell.z - area.center.z) / reach,
    size: .3 + .18 * noise(index * 4.4),
  }))
  const strike = .26
  const lightPoint = area.center.clone().setY(ground + 1.2)

  return {
    group,
    update(progressValue) {
      const progress = clamp01(progressValue)
      lights.clear()
      group.visible = progress > 0 && progress < 1
      // Венец разгорается в небе, столб падает из него и бьёт в пол.
      const gather = smoothstep(0, .12, progress) * (1 - smoothstep(.45, .7, progress))
      crown.scale.setScalar(Math.max(.001, columnRadius * (1.2 + .6 * gather)))
      crownMaterial.opacity = .6 * gather
      crown.visible = gather > .02
      const fall = easeOutCubic(clamp01((progress - .06) / (strike - .06)) ** 1.6)
      const after = clamp01((progress - strike) / (1 - strike))
      // После удара столб держится, редеет и уходит вверх.
      const rise = smoothstep(.25, .6, after)
      const bottom = ground + (sky - .2) * (1 - fall) + rise * 3.2
      const top = ground + sky + .3
      const height = Math.max(.001, top - bottom)
      const hold = (1 - smoothstep(.3, .6, after)) * smoothstep(.04, .12, progress)
      const pulse = 1 + .08 * Math.sin(progress * 70)
      column.position.copy(area.center).setY(bottom)
      column.scale.set(columnRadius * pulse * (1 + .25 * Math.exp(-((after / .08) ** 2)) * (after > 0 ? 1 : 0)), height, columnRadius * pulse)
      outerMaterial.opacity = .55 * hold
      column.visible = hold > .02 && height > .05
      core.position.copy(column.position)
      core.scale.set(columnRadius * .42, height, columnRadius * .42)
      coreMaterial.opacity = .6 * hold * (1 - .5 * smoothstep(0, .3, after))
      core.visible = column.visible
      // Удар: кольцо огня расходится по полу до края области.
      const spread01 = easeOutCubic(after / .38)
      const burning = after > 0 ? 1 : 0
      ring.scale.setScalar(Math.max(.001, .4 + (reach - .2) * spread01))
      ringMaterial.opacity = .85 * burning * (1 - smoothstep(.3, .62, after))
      ring.visible = ringMaterial.opacity > .01
      sheet.scale.setScalar(Math.max(.001, .5 + reach * spread01))
      sheetMaterial.opacity = .5 * burning * (Math.exp(-after * 3) + .2 * (1 - smoothstep(.6, 1, after)))
      sheet.visible = sheetMaterial.opacity > .01
      lanes.forEach((lane, index) => {
        const level = burning * (1 - smoothstep(.35, .65, after))
        if (level <= .02) { tongues.hide(index); return }
        const radius = .4 + (reach - .2) * spread01
        pointA.set(area.center.x + Math.cos(lane.angle) * radius, ground + .02, area.center.z + Math.sin(lane.angle) * radius)
        const lick = .8 + .2 * Math.sin(progress * 50 + lane.seed)
        const size = (.16 + .1 * (1 - spread01)) * lick
        tongues.place(index, pointA, size, (.5 + .5 * lane.lift) * lick * (1 - .4 * spread01), size, level)
      })
      // Тление клеток: загораются фронтом кольца, остывают к концу.
      const cooling = 1 - smoothstep(.88, 1, progress)
      scatter.forEach((entry, index) => {
        const lit = smoothstep(entry.reach - .1, entry.reach + .05, spread01) * cooling * burning
        if (lit <= .02) { smoulder.hide(index); return }
        const shimmer = .65 + .35 * Math.sin(progress * 36 + index * 2.3)
        smoulder.place(index, entry.point, entry.size, 1, entry.size, lit * shimmer * .75)
      })
      for (let index = 0; index < embers.mesh.count; index += 1) {
        const born = strike + noise(index * 2.3) * .55
        const age = clamp01((progress - born) / .3)
        if (age <= 0 || age >= 1) { embers.hide(index); continue }
        const entry = scatter[index % scatter.length]
        pointA.copy(entry.point)
        pointA.x += Math.sin(age * 5 + index) * .1
        pointA.y += .1 + age * (.8 + noise(index) * .9)
        embers.place(index, pointA, .026 * (1 - age * .5), undefined, undefined, Math.sin(Math.PI * age) ** .6)
      }
      tongues.commit(); smoulder.commit(); embers.commit()
      if (progress < strike) lights.add(lightPoint.set(area.center.x, Math.max(ground + 1, bottom), area.center.z), '#ffb066', 1.2 + 2.2 * fall, reach * 2 + 1)
      else {
        const peak = Math.exp(-after * 5)
        lights.add(lightPoint.set(area.center.x, ground + 1.2, area.center.z), '#ff8a3a', 1.2 + 2.3 * peak + 1.2 * hold, reach * 2 + 1.5)
        if (cooling > .05 && after > .45) lights.add(pointC.copy(area.center).setY(ground + .5), '#ff6a2a', .7 * cooling, reach + 1.5)
      }
      if (progress >= 1) lights.clear()
    },
    dispose() { dispose(group) },
  }
}

// ---------------------------------------------------------------------------
// Град
// ---------------------------------------------------------------------------

function createIceStorm(cue: BurstCue, actors: readonly Actor[], map: TacticalMap): Effect | null {
  const area = areaOf(cue, actors, map)
  if (!area || !visible(map, { x: area.center.x, y: area.center.z })) return null
  const detail = detailOf(cue)
  const { track, material, dispose } = resources()
  const group = new THREE.Group()
  group.userData.area = { cells: area.cells.map((cell) => [cell.x, cell.y]) }
  const lights = effectLightRig(group, detail)
  const ground = area.center.y
  const sky = 2.8
  const reach = Math.max(1.2, area.radius)

  const cloudMaterial = material(additive(glow('#a8d8ff', .8), .35, { vertexColors: true }))
  const stoneMaterial = material(new THREE.MeshStandardMaterial({ color: '#e8f6ff', emissive: '#5aa6e0', emissiveIntensity: .55, roughness: .25, metalness: 0, flatShading: true, transparent: true, opacity: .95 }))
  const streakMaterial = material(additive(glow('#cfeeff', 1.3), .55))
  const splashMaterial = material(additive(glow('#e6f8ff', 1.6), .85, { vertexColors: true }))
  const frostMaterial = material(additive(glow('#bfeaff', 1.05), .7, { vertexColors: true }))
  const chipMaterial = material(additive(glow('#f4fdff', 2.4), 1))
  const disc = track(softDiscGeometry(byDetail(detail, 16, 12, 8)))
  // Холодная дымка у пола: сверху она смотрелась бы пятном вне доски.
  const cloud = new THREE.Mesh(disc, cloudMaterial)
  cloud.position.copy(area.center).setY(ground + .05)
  group.add(cloud)
  const count = byDetail(detail, 46, 28, 10)
  const stones = batch(group, track(new THREE.IcosahedronGeometry(1, 0)), stoneMaterial, count)
  const streaks = batch(group, track(rodGeometry(1, 4)), streakMaterial, count)
  const splashes = batch(group, track(bandGeometry(.35, byDetail(detail, 16, 12, 8))), splashMaterial, count)
  const frostCells = spread(area.floor, byDetail(detail, 40, 24, 10))
  const frost = batch(group, disc, frostMaterial, frostCells.length)
  const chips = batch(group, track(new THREE.SphereGeometry(1, 4, 3)), chipMaterial, byDetail(detail, 36, 18, 6))
  const slant = new THREE.Vector3(.35, 0, .22)
  const hail = Array.from({ length: count }, (_, index) => {
    const cell = area.floor[Math.floor(noise(index * 3.7 + .2) * area.floor.length)]
    const land = cell.clone().add(pointA.set(signed(index * 5.1) * .4, 0, signed(index * 2.3) * .4))
    return { land, born: .04 + .66 * (index / count) + signed(index * 9.3) * .03, size: .14 + noise(index * 1.9) * .1, spin: noise(index * 4.4) * 6 }
  })
  const fallTime = .11
  const frostAt = frostCells.map((cell, index) => ({
    point: cell.clone().add(pointA.set(signed(index * 3.3) * .3, .004, signed(index * 7.1) * .3)),
    born: .1 + .6 * noise(index * 6.7),
    size: .34 + .2 * noise(index * 2.1),
  }))
  const lightPoint = area.center.clone().setY(ground + 1.4)

  return {
    group,
    update(progressValue) {
      const progress = clamp01(progressValue)
      lights.clear()
      group.visible = progress > 0 && progress < 1
      const overcast = smoothstep(0, .14, progress) * (1 - smoothstep(.72, .95, progress))
      cloud.scale.setScalar(Math.max(.001, reach * (.45 + .4 * overcast)))
      cloudMaterial.opacity = .28 * overcast
      cloud.visible = overcast > .02
      let impacts = 0
      hail.forEach((stone, index) => {
        const t = (progress - stone.born) / fallTime
        if (t <= 0) { stones.hide(index); streaks.hide(index); splashes.hide(index); return }
        if (t < 1) {
          // Градина летит косо сверху, за ней — светлый след.
          pointA.copy(stone.land).addScaledVector(slant, (1 - t) * sky * .4).setY(stone.land.y + .06 + (1 - t * t) * sky)
          stones.place(index, pointA, stone.size, stone.size * 1.15, stone.size, 1, quaternionSpin(stone.spin + t * 6))
          pointB.copy(pointA).addScaledVector(slant, .4 * 1.4).setY(pointA.y + 1.4)
          streaks.stretch(index, pointA, pointB, .045, .8)
          splashes.hide(index)
          return
        }
        // Удар: градина лежит, тает; брызги расходятся кольцом.
        const age = (progress - stone.born - fallTime) / .2
        streaks.hide(index)
        const melt = 1 - smoothstep(.85, 1, progress)
        pointA.copy(stone.land).setY(stone.land.y + stone.size * .5)
        stones.place(index, pointA, stone.size * .85, stone.size * .6, stone.size * .85, melt, quaternionSpin(stone.spin))
        if (age < 1) {
          impacts += 1 - age
          splashes.place(index, pointB.copy(stone.land).setY(stone.land.y + .03), .15 + .55 * easeOutCubic(age), 1, .15 + .55 * easeOutCubic(age), 1 - age)
        } else splashes.hide(index)
      })
      stoneMaterial.opacity = .95 * (1 - smoothstep(.88, 1, progress))
      // Наледь копится на полу и держится до конца.
      const thaw = 1 - smoothstep(.9, 1, progress)
      frostAt.forEach((entry, index) => {
        const grow = smoothstep(entry.born, entry.born + .15, progress) * thaw
        if (grow <= .02) { frost.hide(index); return }
        frost.place(index, entry.point, entry.size * (.6 + .4 * grow), 1, entry.size * (.6 + .4 * grow), grow * .7)
      })
      // Осколки льда отскакивают от пола.
      for (let index = 0; index < chips.mesh.count; index += 1) {
        const stone = hail[(index * 5) % hail.length]
        const age = (progress - stone.born - fallTime) / .16
        if (age <= 0 || age >= 1) { chips.hide(index); continue }
        const angle = index * 2.4 + stone.spin
        pointA.copy(stone.land)
        pointA.x += Math.cos(angle) * .3 * age; pointA.z += Math.sin(angle) * .3 * age
        pointA.y += .04 + Math.sin(Math.PI * age) * .22
        chips.place(index, pointA, .02, undefined, undefined, 1 - age)
      }
      stones.commit(); streaks.commit(); splashes.commit(); frost.commit(); chips.commit()
      const storm = Math.min(1, impacts * .5)
      if (overcast > .05) lights.add(lightPoint, '#a8d8ff', 1 + 1.6 * storm + .6 * overcast, reach * 1.8 + 1)
      if (thaw > .05 && progress > .5) lights.add(pointC.copy(area.center).setY(ground + .4), '#bfeaff', .8 * thaw, reach + 1)
    },
    dispose() { dispose(group) },
  }
}

// ---------------------------------------------------------------------------
// Призыв молнии
// ---------------------------------------------------------------------------

function createCallLightning(cue: BurstCue, actors: readonly Actor[], map: TacticalMap): Effect | null {
  const area = areaOf(cue, actors, map)
  if (!area || !visible(map, { x: area.center.x, y: area.center.z })) return null
  const detail = detailOf(cue)
  const { track, material, dispose } = resources()
  const group = new THREE.Group()
  group.userData.area = { cells: area.cells.map((cell) => [cell.x, cell.y]) }
  const lights = effectLightRig(group, detail)
  const ground = area.center.y
  const sky = 3.1
  const reach = Math.max(1, area.radius)
  const strikes = [.24, .58]

  // Туча — обычное (не световое) смешение: тёмная, она закрывает небо над областью.
  const cloudMaterial = material(shade('#ffffff', .85))
  const flickerMaterial = material(additive(glow('#9fc8ff', 1.1), .5, { vertexColors: true }))
  const coreMaterial = material(additive(glow('#f1fbff', 3.4), 1))
  const haloMaterial = material(additive(glow('#4f9fff', 1.25), .42))
  const forkMaterial = material(additive(glow('#bfe9ff', 2.2), .9))
  const flashMaterial = material(additive(glow('#dff6ff', 2.4), .9))
  const ringMaterial = material(additive(glow('#9fd2ff', 1.6), .8, { vertexColors: true }))
  const scorchMaterial = material(additive(glow('#7fc6ff', 1.3), .75, { vertexColors: true }))
  const puff = track(softDiscGeometry(byDetail(detail, 16, 12, 8)))
  const puffCount = byDetail(detail, 11, 8, 5)
  const cloud = batch(group, puff, cloudMaterial, puffCount)
  const glows = batch(group, puff, flickerMaterial, puffCount)
  const puffs = Array.from({ length: puffCount }, (_, index) => {
    const angle = index * 2.39996
    const r = index === 0 ? 0 : (.35 + .65 * Math.sqrt(index / puffCount)) * (reach + .3)
    return { at: new THREE.Vector3(area.center.x + Math.cos(angle) * r, ground + sky + signed(index * 3.3) * .15, area.center.z + Math.sin(angle) * r), size: .65 + noise(index * 2.2) * .4, seed: noise(index * 7.1) * 6 }
  })
  const joints = byDetail(detail, 10, 8, 5)
  const forks = byDetail(detail, 4, 3, 0)
  const rod = track(rodGeometry(1, 6))
  const core = batch(group, rod, coreMaterial, joints)
  const halo = batch(group, rod, haloMaterial, joints)
  const forkRods = batch(group, rod, forkMaterial, Math.max(1, forks * 2 + byDetail(detail, 6, 4, 2)))
  const crawlStart = forks * 2
  const flash = new THREE.Mesh(track(new THREE.SphereGeometry(1, byDetail(detail, 12, 9, 7), 6)), flashMaterial)
  flash.position.copy(area.center).setY(ground + .25)
  const ring = new THREE.Mesh(track(bandGeometry(.25, byDetail(detail, 40, 28, 18))), ringMaterial)
  ring.position.copy(area.center).setY(ground + .05)
  group.add(flash, ring)
  const scorch = batch(group, track(softDiscGeometry(byDetail(detail, 14, 10, 8))), scorchMaterial, area.floor.length)
  const path = Array.from({ length: joints + 1 }, () => new THREE.Vector3())
  const forkEnds = Array.from({ length: forks }, () => ({ anchor: 1, elbow: new THREE.Vector3(), end: new THREE.Vector3() }))
  const top = area.center.clone().setY(ground + sky - .35)
  const hit = area.center.clone().setY(ground + .03)
  let bucket = -1
  const roll = (next: number) => {
    bucket = next
    for (let index = 0; index <= joints; index += 1) {
      const t = index / joints
      path[index].lerpVectors(top, hit, t)
      if (index === 0 || index === joints) continue
      const swing = Math.sin(Math.PI * t) ** .4 * .38
      path[index].x += signed(index * 7.13 + next * 13.7) * swing
      path[index].z += signed(index * 3.91 + next * 5.3) * swing
    }
    forkEnds.forEach((fork, index) => {
      fork.anchor = 2 + Math.floor(noise(index * 9.1 + next * 2.3) * (joints - 3))
      const start = path[fork.anchor]
      const angle = noise(index * 4.7 + next * 1.9) * Math.PI * 2
      const out = .5 + noise(index * 5.7 + next * 4.1) * .7
      fork.end.set(start.x + Math.cos(angle) * out, start.y - .5 - noise(index + next) * .7, start.z + Math.sin(angle) * out)
      fork.elbow.lerpVectors(start, fork.end, .5)
      fork.elbow.x += Math.cos(angle + 1.4) * .15; fork.elbow.z += Math.sin(angle + 1.4) * .15
    })
  }
  const cellReach = area.floor.map((point) => Math.hypot(point.x - area.center.x, point.z - area.center.z) / reach)

  return {
    group,
    update(progressValue) {
      const progress = clamp01(progressValue)
      lights.clear()
      group.visible = progress > 0 && progress < 1
      // Туча собирается над областью и в конце расходится.
      const gather = smoothstep(0, .16, progress) * (1 - smoothstep(.9, 1, progress))
      // Какой удар сейчас: молния держится ~0,1 хода, перерисовываясь.
      let strength = 0
      let strike = -1
      strikes.forEach((at, index) => {
        const local = (progress - at) / .12
        if (local < 0 || local > 1) return
        const level = (local < .15 ? local / .15 : 1) * (1 - smoothstep(.45, 1, local)) * (.7 + .3 * noise(Math.floor(progress * 90)))
        if (level > strength) { strength = level; strike = index }
      })
      const next = strike < 0 ? -1 : strike * 10 + Math.floor(progress * 40)
      if (strike >= 0 && next !== bucket) roll(next)
      const rumble = gather * (.25 + .75 * Math.max(strength, .5 * noise(Math.floor(progress * 30) * 3.7) * (noise(Math.floor(progress * 30)) > .6 ? 1 : 0)))
      cloudMaterial.opacity = .85 * gather
      flickerMaterial.opacity = .45 * rumble * rumble
      puffs.forEach((entry, index) => {
        if (gather <= .02) { cloud.hide(index); glows.hide(index); return }
        const swell = entry.size * (.55 + .45 * gather) * (1 + .05 * Math.sin(progress * 9 + entry.seed))
        pointA.copy(entry.at)
        pointA.x += Math.sin(progress * 2 + entry.seed) * .12
        cloud.place(index, pointA, swell * 1.5, 1, swell * 1.5)
        pointA.y -= .12
        glows.place(index, pointA, swell * 1.1, 1, swell * 1.1, noise(index * 3 + Math.floor(progress * 26)) > .45 ? 1 : .3)
      })
      cloud.commit(); glows.commit()
      coreMaterial.opacity = strength
      haloMaterial.opacity = .42 * strength
      forkMaterial.opacity = .9
      for (let index = 0; index < joints; index += 1) {
        if (strength <= .02) { core.hide(index); halo.hide(index); continue }
        core.stretch(index, path[index], path[index + 1], .04)
        halo.stretch(index, path[index], path[index + 1], .16)
      }
      forkEnds.forEach((fork, index) => {
        if (strength <= .05 || (index + bucket) % 3 === 0) { forkRods.hide(index * 2); forkRods.hide(index * 2 + 1); return }
        forkRods.stretch(index * 2, path[fork.anchor], fork.elbow, .016, strength)
        forkRods.stretch(index * 2 + 1, fork.elbow, fork.end, .012, strength)
      })
      // Удар в пол: вспышка, кольцо и опалённые клетки, по ним ползут дуги.
      const sinceFirst = clamp01((progress - strikes[0]) / (1 - strikes[0]))
      const sinceLast = Math.max(0, progress - (progress >= strikes[1] ? strikes[1] : strikes[0]))
      const blast = progress >= strikes[0] ? Math.exp(-((sinceLast / .05) ** 2)) : 0
      flash.scale.setScalar(Math.max(.001, .2 + .55 * blast))
      flashMaterial.opacity = .9 * blast
      flash.visible = blast > .02
      const wave = clamp01(sinceLast / .22)
      ring.scale.setScalar(Math.max(.001, .3 + (reach + .2) * easeOutCubic(wave)))
      ringMaterial.opacity = .8 * (1 - wave) ** 1.2 * (progress >= strikes[0] ? 1 : 0)
      ring.visible = ringMaterial.opacity > .01
      const cooling = 1 - smoothstep(.88, 1, progress)
      area.floor.forEach((point, index) => {
        const lit = progress >= strikes[0] ? smoothstep(cellReach[index] - .2, cellReach[index] + .1, easeOutCubic(clamp01(sinceFirst * 6))) * cooling : 0
        if (lit <= .02) { scorch.hide(index); return }
        const shimmer = .55 + .45 * noise(index * 2.7 + Math.floor(progress * 30))
        scorch.place(index, point, .42 * (1 - .4 * cellReach[index]), 1, .42 * (1 - .4 * cellReach[index]), lit * shimmer * (.5 + .5 * blast))
      })
      scorch.commit()
      const residue = progress >= strikes[0] ? smoothstep(0, .05, sinceFirst) * cooling : 0
      const hop = Math.floor(progress * 46)
      for (let index = crawlStart; index < forkRods.mesh.count; index += 1) {
        const from = area.floor[Math.floor(noise(index * 6.1 + hop * 1.7) * area.floor.length)]
        const to = area.floor[Math.floor(noise(index * 2.9 + hop * 3.1) * area.floor.length)]
        if (residue <= .05 || from === to || noise(index * 3.3 + hop) < .35 || strength > .3) { forkRods.hide(index); continue }
        pointA.copy(from); pointA.y += .04
        pointB.lerpVectors(from, to, .6); pointB.y += .12 + noise(index + hop) * .2
        forkRods.stretch(index, pointA, pointB, .011, residue)
      }
      core.commit(); halo.commit(); forkRods.commit()
      if (strength > .03) {
        lights.add(pointA.lerpVectors(top, hit, .7), '#a8dcff', 3.4 * strength, reach * 2 + 2)
        lights.add(top, '#a8dcff', 1.5 * strength, 4)
      } else if (rumble > .1) lights.add(top, '#8fb8ff', 1.4 * rumble, 4)
      if (strength <= .03 && residue > .05) lights.add(pointC.copy(area.center).setY(ground + .5), '#7fc6ff', .9 * residue, reach + 2)
    },
    dispose() { dispose(group) },
  }
}

/** Край области по лучу из середины: последняя точка, ещё лежащая в клетках сервера. */
function areaEdge(area: Area, keys: ReadonlySet<string>, angle: number, inset = .08) {
  const dx = Math.cos(angle), dz = Math.sin(angle)
  let last = 0
  for (let r = .05; r < area.radius + 1; r += .05) {
    if (!keys.has(`${Math.floor(area.center.x + dx * r)},${Math.floor(area.center.z + dz * r)}`)) break
    last = r
  }
  return Math.max(.3, last - inset)
}

function cellKeys(area: Area) {
  return new Set(area.cells.map((cell) => `${cell.x},${cell.y}`))
}

// ---------------------------------------------------------------------------
// Лунный луч
// ---------------------------------------------------------------------------

function createMoonbeam(cue: BurstCue, actors: readonly Actor[], map: TacticalMap): Effect | null {
  const area = areaOf(cue, actors, map)
  if (!area || !visible(map, { x: area.center.x, y: area.center.z })) return null
  const detail = detailOf(cue)
  const { track, material, dispose } = resources()
  const group = new THREE.Group()
  group.userData.area = { cells: area.cells.map((cell) => [cell.x, cell.y]) }
  const lights = effectLightRig(group, detail)
  const ground = area.center.y
  const radius = Math.max(.6, area.radius - .35)
  const tall = 4.6
  const segments = byDetail(detail, 24, 16, 10)

  const beamMaterial = material(additive(glow('#a9c2ff', 1.4), .45, { vertexColors: true, side: THREE.DoubleSide }))
  const innerMaterial = material(additive(glow('#eef3ff', 1.4), .35, { vertexColors: true, side: THREE.DoubleSide }))
  const poolMaterial = material(additive(glow('#c8d8ff', 1), .42, { vertexColors: true }))
  const rimMaterial = material(additive(glow('#dbe6ff', 1.3), .6, { vertexColors: true }))
  const moteMaterial = material(additive(glow('#f4f8ff', 2.4), 1))
  // Столб светлый у пола и тает кверху; второй, узкий — сердцевина луча.
  const beam = new THREE.Mesh(track(beamGeometry(segments)), beamMaterial)
  const inner = new THREE.Mesh(beam.geometry, innerMaterial)
  const pool = new THREE.Mesh(track(softDiscGeometry(segments)), poolMaterial)
  pool.position.copy(area.center).setY(ground + .04)
  const rim = new THREE.Mesh(track(bandGeometry(.12, byDetail(detail, 48, 32, 20))), rimMaterial)
  rim.position.copy(area.center).setY(ground + .05)
  group.add(beam, inner, pool, rim)
  const moteCount = byDetail(detail, 34, 20, 8)
  const motes = batch(group, track(new THREE.SphereGeometry(1, 5, 4)), moteMaterial, moteCount)
  const dust = Array.from({ length: moteCount }, (_, index) => ({
    angle: index * 2.39996, r: Math.sqrt(noise(index * 3.7)) * radius * .9, phase: noise(index * 5.1), speed: .55 + noise(index * 2.3) * .5, size: .02 + noise(index * 7.3) * .025,
  }))
  const lightPoint = area.center.clone().setY(ground + 1.3)

  return {
    group,
    update(progressValue) {
      const progress = clamp01(progressValue)
      lights.clear()
      group.visible = progress > 0 && progress < 1
      // Луч спускается сверху до пола, стоит и в конце уходит вверх.
      const descend = easeOutCubic(clamp01((progress - .02) / .36))
      // В конце луч не уходит вверх, а тает и сужается на месте: без жёсткого среза в воздухе.
      const lift = smoothstep(.84, 1, progress)
      const bottom = ground + (tall - .3) * (1 - descend)
      const height = Math.max(.001, ground + tall - bottom)
      const glowLevel = smoothstep(0, .08, progress) * (1 - lift)
      const breathe = 1 + .04 * Math.sin(progress * 14)
      beam.position.copy(area.center).setY(bottom)
      beam.scale.set(radius * breathe * (1 - .35 * lift), height, radius * breathe * (1 - .35 * lift))
      beamMaterial.opacity = .45 * glowLevel
      beam.visible = glowLevel > .02 && height > .05
      inner.position.copy(beam.position)
      inner.scale.set(radius * .45, height, radius * .45)
      innerMaterial.opacity = .35 * glowLevel * (.8 + .2 * Math.sin(progress * 23))
      inner.visible = beam.visible
      // Пятно и обод света на полу появляются, когда луч достаёт до пола.
      const touch = smoothstep(.28, .42, progress)
      const flare = Math.exp(-(((progress - .4) / .07) ** 2))
      const fade = 1 - smoothstep(.9, 1, progress)
      pool.scale.setScalar(Math.max(.001, radius * (1.05 + .25 * flare)))
      poolMaterial.opacity = .42 * touch * fade * (.85 + .15 * Math.sin(progress * 11))
      pool.visible = poolMaterial.opacity > .01
      rim.scale.setScalar(Math.max(.001, radius * (1 + .35 * flare)))
      rimMaterial.opacity = .6 * touch * fade * (1 - .4 * lift)
      rim.visible = rimMaterial.opacity > .01
      // Пылинки медленно опускаются в столбе и гаснут у пола.
      dust.forEach((mote, index) => {
        const cycle = (progress * mote.speed * 1.6 + mote.phase) % 1
        const y = ground + .05 + (1 - cycle) * 2.6
        if (!beam.visible || y < bottom || fade <= .02) { motes.hide(index); return }
        const angle = mote.angle + progress * 1.2
        pointA.set(area.center.x + Math.cos(angle) * mote.r, y, area.center.z + Math.sin(angle) * mote.r)
        motes.place(index, pointA, mote.size, undefined, undefined, Math.sin(Math.PI * cycle) ** .6 * glowLevel)
      })
      motes.commit()
      if (glowLevel > .04) lights.add(lightPoint, '#c4d4ff', (1.2 + 1.4 * touch + 1.2 * flare) * glowLevel, radius * 2 + 2.5)
    },
    dispose() { dispose(group) },
  }
}

// ---------------------------------------------------------------------------
// Усыпление
// ---------------------------------------------------------------------------

function createSleep(cue: BurstCue, actors: readonly Actor[], map: TacticalMap): Effect | null {
  const area = areaOf(cue, actors, map)
  if (!area || !visible(map, { x: area.center.x, y: area.center.z })) return null
  const detail = detailOf(cue)
  const { track, material, dispose } = resources()
  const group = new THREE.Group()
  group.userData.area = { cells: area.cells.map((cell) => [cell.x, cell.y]) }
  const lights = effectLightRig(group, detail)
  const ground = area.center.y
  const reach = Math.max(1.2, area.radius - .3)
  const keys = cellKeys(area)

  const hazeMaterial = material(additive(glow('#c9a2ff', .8), .4, { vertexColors: true }))
  const waveMaterial = material(additive(glow('#e3c8ff', 1.2), .55, { vertexColors: true }))
  const pollenMaterial = material(additive(glow('#f0d8ff', 2), 1))
  const pinkMaterial = material(additive(glow('#ffc4ec', 1.8), 1))
  const dreamMaterial = material(additive(glow('#f6ecff', 2.2), 1))
  const disc = track(softDiscGeometry(byDetail(detail, 20, 14, 10)))
  const haze = new THREE.Mesh(disc, hazeMaterial)
  haze.position.copy(area.center).setY(ground + .05)
  const wave = new THREE.Mesh(track(bandGeometry(.3, byDetail(detail, 48, 32, 20))), waveMaterial)
  wave.position.copy(area.center).setY(ground + .08)
  group.add(haze, wave)
  const grain = track(new THREE.SphereGeometry(1, 5, 4))
  const count = byDetail(detail, 64, 36, 12)
  const pollen = batch(group, grain, pollenMaterial, Math.ceil(count / 2))
  const pink = batch(group, grain, pinkMaterial, Math.floor(count / 2))
  const grains = Array.from({ length: count }, (_, index) => {
    const angle = index * 2.39996 + signed(index * 1.3) * .2
    const target = areaEdge(area, keys, angle, .2) * Math.sqrt(.08 + .92 * noise(index * 4.1))
    return { angle, target, born: .02 + noise(index * 6.6) * .3, lift: .9 + noise(index * 2.2) * .9, swirl: signed(index * 8.1) * 1.4, size: .045 + noise(index * 3.9) * .035 }
  })
  // Над попавшими — по три огонька, всплывают и гаснут по очереди.
  const sleepers = areaTargets(cue, actors, map)
  const dreams = batch(group, grain, dreamMaterial, Math.max(1, sleepers.length * 3))
  const lightPoint = area.center.clone().setY(ground + 1.2)

  const place = (index: number, position: THREE.Vector3, size: number, level: number) => {
    if (index % 2) pink.place(index >> 1, position, size, undefined, undefined, level)
    else pollen.place(index >> 1, position, size, undefined, undefined, level)
  }
  const hide = (index: number) => { if (index % 2) pink.hide(index >> 1); else pollen.hide(index >> 1) }

  return {
    group,
    update(progressValue) {
      const progress = clamp01(progressValue)
      lights.clear()
      group.visible = progress > 0 && progress < 1
      // Облачко пыльцы раскрывается над серединой, расходится и мягко оседает.
      const bloom = easeOutCubic(progress / .55)
      const fade = 1 - smoothstep(.86, 1, progress)
      haze.scale.setScalar(Math.max(.001, reach * (.3 + .75 * bloom)))
      hazeMaterial.opacity = .32 * smoothstep(0, .2, progress) * fade
      haze.visible = hazeMaterial.opacity > .01
      const sweep = clamp01((progress - .08) / .55)
      wave.scale.setScalar(Math.max(.001, .3 + reach * easeOutCubic(sweep)))
      waveMaterial.opacity = .55 * Math.sin(Math.PI * sweep) * fade
      wave.visible = sweep > 0 && sweep < 1
      grains.forEach((entry, index) => {
        const t = clamp01((progress - entry.born) / .55)
        if (t <= 0 || fade <= .02) { hide(index); return }
        // Путь: вверх-наружу из середины, затем вниз по спирали к своей точке на полу.
        const out = easeOutCubic(t)
        const angle = entry.angle + entry.swirl * (1 - out)
        const r = entry.target * out
        const x = area.center.x + Math.cos(angle) * r, z = area.center.z + Math.sin(angle) * r
        const y = ground + .06 + entry.lift * Math.sin(Math.PI * Math.min(1, t * 1.15)) * (1 - t * .6) + (t >= 1 ? 0 : .25 * (1 - t))
        pointA.set(x, y, z)
        const twinkle = t >= 1 ? .45 + .55 * Math.max(0, Math.sin(progress * 30 + index * 1.7)) : 1
        place(index, pointA, entry.size * (t >= 1 ? .8 : 1), twinkle * Math.min(1, t * 4) * fade)
      })
      sleepers.forEach((sleeper, target) => {
        for (let wisp = 0; wisp < 3; wisp += 1) {
          const slot = target * 3 + wisp
          const born = .4 + wisp * .1 + sleeper.seed * .05
          const age = clamp01((progress - born) / .42)
          if (age <= 0 || age >= 1 || fade <= .02) { dreams.hide(slot); continue }
          // Огонёк всплывает над головой зигзагом и плавно гаснет.
          pointA.copy(sleeper.chest)
          pointA.y += .55 + age * .7
          pointA.x += Math.sin(age * 7 + wisp * 2) * .12
          pointA.z += Math.cos(age * 5 + wisp) * .06
          dreams.place(slot, pointA, .055 + .03 * (1 - age), undefined, undefined, Math.sin(Math.PI * age) ** .7 * fade)
        }
      })
      pollen.commit(); pink.commit(); dreams.commit()
      if (progress < 1) lights.add(lightPoint, '#d6b4ff', 1.6 * smoothstep(0, .2, progress) * fade, reach * 2 + 1)
    },
    dispose() { dispose(group) },
  }
}

// ---------------------------------------------------------------------------
// Паутина
// ---------------------------------------------------------------------------

function createWeb(cue: BurstCue, actors: readonly Actor[], map: TacticalMap): Effect | null {
  const area = areaOf(cue, actors, map)
  if (!area || !visible(map, { x: area.center.x, y: area.center.z })) return null
  const detail = detailOf(cue)
  const { track, material, dispose } = resources()
  const group = new THREE.Group()
  group.userData.area = { cells: area.cells.map((cell) => [cell.x, cell.y]) }
  const lights = effectLightRig(group, detail)
  const ground = area.center.y
  const keys = cellKeys(area)
  const spokes = byDetail(detail, 12, 10, 6)
  const loops = byDetail(detail, 4, 3, 2)

  const threadMaterial = material(additive(glow('#f2f2ea', 1.25), .85))
  const sheenMaterial = material(additive(glow('#d8e6ff', 1), .3))
  const dewMaterial = material(additive(glow('#ffffff', 2.4), 1))
  const shadowMaterial = material(shade('#ffffff', .35))
  const flashMaterial = material(additive(glow('#f6f6ff', 1.8), .8))
  // Пелена под сетью чуть темнит пол: белые нити видны и на светлом камне.
  const shadow = new THREE.Mesh(track(softDiscGeometry(byDetail(detail, 20, 14, 10))), shadowMaterial)
  shadow.position.copy(area.center).setY(ground + .03)
  const flash = new THREE.Mesh(track(new THREE.SphereGeometry(1, byDetail(detail, 10, 8, 6), 6)), flashMaterial)
  const hub = area.center.clone().setY(ground + .32)
  flash.position.copy(hub)
  group.add(shadow, flash)
  const rod = track(rodGeometry(1, 4))
  const threads = batch(group, rod, threadMaterial, spokes * 2 + spokes * loops)
  const sheen = detail === 'minimal' ? null : batch(group, rod, sheenMaterial, spokes)
  const dew = batch(group, track(new THREE.SphereGeometry(1, 5, 4)), dewMaterial, byDetail(detail, 24, 14, 6))
  // Луч: от ступицы к краю области. Угловые лучи цепляются выше — как за опоры.
  const rays = Array.from({ length: spokes }, (_, index) => {
    const angle = index / spokes * Math.PI * 2 + .2
    const reach = areaEdge(area, keys, angle)
    const corner = Math.abs(Math.sin(angle * 2)) > .85
    const x = area.center.x + Math.cos(angle) * reach, z = area.center.z + Math.sin(angle) * reach
    const anchor = new THREE.Vector3(x, terrainHeightAt(map, x, z) + (corner ? .62 : .04), z)
    return { anchor, delay: noise(index * 3.1) * .08 }
  })
  /** Точка нити на луче `ray` на доле пути `f`: нить провисает к полу. */
  const along = (ray: number, f: number, target: THREE.Vector3, sag = 1) => {
    target.lerpVectors(hub, rays[ray].anchor, f)
    target.y -= Math.sin(Math.PI * f) * .14 * sag
    return target
  }
  const loopAt = Array.from({ length: loops }, (_, index) => .22 + .72 * (index + 1) / (loops + 1))
  const dewSpots = Array.from({ length: dew.mesh.count }, (_, index) => ({ ray: index % spokes, f: loopAt[index % loops] }))
  const lightPoint = hub.clone().setY(ground + .9)

  return {
    group,
    update(progressValue) {
      const progress = clamp01(progressValue)
      lights.clear()
      group.visible = progress > 0 && progress < 1
      const fade = 1 - smoothstep(.9, 1, progress)
      // Комок нитей в середине лопается, лучи выстреливают к краям.
      const pop = smoothstep(0, .06, progress) * (1 - smoothstep(.08, .2, progress))
      flash.scale.setScalar(Math.max(.001, .08 + .2 * pop))
      flashMaterial.opacity = .8 * pop
      flash.visible = pop > .02
      shadowMaterial.opacity = .35 * smoothstep(.1, .4, progress) * fade
      shadow.scale.setScalar(Math.max(.001, area.radius * .95))
      shadow.visible = shadowMaterial.opacity > .01
      let tension = 0
      rays.forEach((ray, index) => {
        const shoot = easeOutCubic(clamp01((progress - .04 - ray.delay) / .2))
        if (shoot <= 0) { threads.hide(index * 2); threads.hide(index * 2 + 1); return }
        // Пока летит, нить прямая; долетев, она провисает.
        const sag = smoothstep(.85, 1, shoot)
        along(index, .5 * shoot, pointA, sag)
        along(index, shoot, pointB, sag)
        threads.stretch(index * 2, hub, pointA, .014, fade)
        threads.stretch(index * 2 + 1, pointA, pointB, .014, fade)
        tension = Math.max(tension, shoot)
      })
      // Круги сети ткутся от середины наружу.
      for (let loop = 0; loop < loops; loop += 1) {
        const weave = clamp01((progress - .2 - loop * .07) / .14)
        for (let index = 0; index < spokes; index += 1) {
          const slot = spokes * 2 + loop * spokes + index
          const piece = clamp01(weave * spokes - index)
          if (piece <= 0) { threads.hide(slot); continue }
          along(index, loopAt[loop], pointA)
          along((index + 1) % spokes, loopAt[loop], pointB)
          pointB.lerp(pointA, 1 - piece)
          threads.stretch(slot, pointA, pointB, .011, fade)
        }
      }
      threads.commit()
      // Блик бежит по лучам — нити натянуты и липкие.
      if (sheen) {
        const run = (progress * 1.6) % 1
        rays.forEach((ray, index) => {
          if (progress < .3 || fade <= .02) { sheen.hide(index); return }
          along(index, Math.max(0, run - .18), pointA)
          along(index, Math.min(1, run + .02), pointB)
          sheen.stretch(index, pointA, pointB, .05, fade)
        })
        sheen.commit()
      }
      dewSpots.forEach((spot, index) => {
        const born = .32 + loopAt[index % loops] * .2
        if (progress < born || fade <= .02) { dew.hide(index); return }
        along(spot.ray, spot.f, pointA)
        const glint = .35 + .65 * Math.max(0, Math.sin(progress * 18 + index * 2.3))
        dew.place(index, pointA, .022 + .012 * glint, undefined, undefined, glint * fade)
      })
      dew.commit()
      if (pop > .05) lights.add(hub, '#eef0ff', 1.8 * pop, 3)
      else if (tension > .05) lights.add(lightPoint, '#e8ecff', .8 * fade, area.radius * 2 + 1)
    },
    dispose() { dispose(group) },
  }
}

// ---------------------------------------------------------------------------
// Опутывание
// ---------------------------------------------------------------------------

type Vine = { base: THREE.Vector3; joints: THREE.Vector3[]; born: number; grow: number; width: number; seed: number }

/** Побег: закрученная вверх кривая из `segments` звеньев; `around` — радиус витка вокруг оси. */
function vineOf(base: THREE.Vector3, seed: number, segments: number, height: number, around: number, turns: number, born: number, grow: number, width: number): Vine {
  const start = noise(seed * 3.3) * Math.PI * 2
  const joints = Array.from({ length: segments + 1 }, (_, joint) => {
    const s = joint / segments
    const angle = start + s * turns * Math.PI * 2
    const r = around * (.35 + .65 * Math.sin(Math.PI * Math.min(1, s * 1.3)))
    return new THREE.Vector3(Math.cos(angle) * r, height * s ** .9, Math.sin(angle) * r)
  })
  return { base, joints, born, grow, width, seed }
}

function createEntangle(cue: BurstCue, actors: readonly Actor[], map: TacticalMap): Effect | null {
  const area = areaOf(cue, actors, map)
  if (!area || !visible(map, { x: area.center.x, y: area.center.z })) return null
  const detail = detailOf(cue)
  const { track, material, dispose } = resources()
  const group = new THREE.Group()
  group.userData.area = { cells: area.cells.map((cell) => [cell.x, cell.y]) }
  const lights = effectLightRig(group, detail)
  const ground = area.center.y
  const segments = byDetail(detail, 6, 5, 4)

  // Побеги — настоящие стебли (освещаемый материал), магия — светящиеся споры и пятна.
  const stemMaterial = material(new THREE.MeshStandardMaterial({ color: '#4c7f2a', emissive: '#1f4a10', emissiveIntensity: .55, roughness: .75, metalness: 0, transparent: true, opacity: 1 }))
  const leafMaterial = material(new THREE.MeshStandardMaterial({ color: '#79b83f', emissive: '#2f6a18', emissiveIntensity: .5, roughness: .7, metalness: 0, flatShading: true, transparent: true, opacity: 1, side: THREE.DoubleSide }))
  const mossMaterial = material(additive(glow('#7cd25a', .8), .4, { vertexColors: true }))
  const sporeMaterial = material(additive(glow('#d9ff9a', 2.1), 1))
  const bindMaterial = material(additive(glow('#a6ff7a', 1.4), .7, { vertexColors: true }))
  const fieldCells = spread(area.floor, byDetail(detail, 16, 12, 6))
  const vines: Vine[] = []
  fieldCells.forEach((cell, index) => {
    const copies = byDetail(detail, 3, 2, 1)
    for (let copy = 0; copy < copies; copy += 1) {
      const seed = index * 7.1 + copy * 13.3
      const base = cell.clone().add(pointA.set(signed(seed) * .35, -.01, signed(seed + 2) * .35))
      vines.push(vineOf(base, seed, segments, .55 + noise(seed + 1) * .6, .12 + noise(seed + 3) * .14, .6 + noise(seed + 4) * .7, .04 + noise(seed + 5) * .2, .22 + noise(seed + 6) * .1, .045 + noise(seed + 7) * .02))
    }
  })
  // У попавших — по два побега, обвивающих ноги.
  const bound = areaTargets(cue, actors, map)
  bound.forEach((target, index) => {
    for (let copy = 0; copy < 2; copy += 1) {
      const seed = 101 + index * 5.3 + copy * 2.9
      const base = target.feet.clone().add(pointA.set(copy ? .12 : -.12, -.01, copy ? -.06 : .06))
      vines.push(vineOf(base, seed, segments, .72, .28, 1.6 + copy * .3, .22 + copy * .06, .3, .045))
    }
  })
  const rod = track(rodGeometry(1, 5))
  const stems = batch(group, rod, stemMaterial, vines.length * segments)
  const leafGeometry = track(new THREE.SphereGeometry(1, 5, 3))
  const leaves = batch(group, leafGeometry, leafMaterial, vines.length * 2)
  const moss = batch(group, track(softDiscGeometry(byDetail(detail, 12, 9, 7))), mossMaterial, fieldCells.length)
  const spores = batch(group, track(new THREE.SphereGeometry(1, 5, 4)), sporeMaterial, byDetail(detail, 26, 14, 6))
  const binds = batch(group, track(bandGeometry(.3, byDetail(detail, 24, 16, 12))), bindMaterial, Math.max(1, bound.length))
  const leafTurn = new THREE.Quaternion()
  const lightPoint = area.center.clone().setY(ground + .9)
  const joint = (vine: Vine, index: number, sway: number, target: THREE.Vector3) => {
    const rel = vine.joints[index]
    const s = index / segments
    return target.set(vine.base.x + rel.x + sway * s * s, vine.base.y + rel.y, vine.base.z + rel.z + sway * .6 * s * s)
  }

  return {
    group,
    update(progressValue) {
      const progress = clamp01(progressValue)
      lights.clear()
      group.visible = progress > 0 && progress < 1
      const wilt = smoothstep(.9, 1, progress)
      stemMaterial.opacity = leafMaterial.opacity = 1 - wilt
      vines.forEach((vine, index) => {
        // Рост: побег выходит из пола звено за звеном, с небольшим перехлёстом.
        const grow = clamp01((progress - vine.born) / vine.grow)
        const reach = (grow < 1 ? grow * (1 + .12 * Math.sin(Math.PI * grow)) : 1) * segments
        const sway = .05 * Math.sin(progress * 9 + vine.seed) * Math.min(1, grow * 2)
        for (let piece = 0; piece < segments; piece += 1) {
          const slot = index * segments + piece
          const part = clamp01(reach - piece)
          if (part <= 0 || wilt >= .98) { stems.hide(slot); continue }
          joint(vine, piece, sway, pointA)
          joint(vine, Math.min(segments, piece + 1), sway, pointB)
          pointB.lerp(pointA, 1 - part)
          stems.stretch(slot, pointA, pointB, vine.width * (1 - piece / segments * .7), 1)
        }
        // Два листа: на середине и у кончика, раскрываются за ростом.
        for (let leaf = 0; leaf < 2; leaf += 1) {
          const slot = index * 2 + leaf
          const at = leaf ? segments - 1 : Math.floor(segments / 2)
          const open = clamp01(reach - at - .5)
          if (open <= 0 || wilt >= .98) { leaves.hide(slot); continue }
          joint(vine, at, sway, pointA)
          leafTurn.setFromEuler(spinEuler.set(.5 + leaf * .4, vine.seed + leaf * 2.4, .3))
          const size = .1 * open
          leaves.place(slot, pointA, size, size * .25, size * 1.8, 1, leafTurn)
        }
      })
      stems.commit(); leaves.commit()
      // Пол под побегами зеленеет; споры поднимаются и гаснут.
      const glowLevel = smoothstep(.02, .25, progress) * (1 - smoothstep(.8, 1, progress))
      mossMaterial.opacity = .4 * glowLevel
      fieldCells.forEach((cell, index) => {
        if (glowLevel <= .02) { moss.hide(index); return }
        moss.place(index, cell, .48 + .1 * Math.sin(progress * 7 + index), 1, .48 + .1 * Math.sin(progress * 7 + index), .6 + .4 * noise(index * 3.9))
      })
      for (let index = 0; index < spores.mesh.count; index += 1) {
        const born = .08 + noise(index * 2.7) * .7
        const age = clamp01((progress - born) / .3)
        if (age <= 0 || age >= 1) { spores.hide(index); continue }
        const cell = fieldCells[index % fieldCells.length]
        pointA.copy(cell)
        pointA.x += signed(index * 4.1) * .4 + Math.sin(age * 6 + index) * .06
        pointA.z += signed(index * 6.7) * .4
        pointA.y += .1 + age * (.6 + noise(index) * .5)
        spores.place(index, pointA, .024, undefined, undefined, Math.sin(Math.PI * age) ** .6)
      }
      // Кольцо у ног попавшего: путы затянулись.
      bound.forEach((target, index) => {
        const tight = smoothstep(.3, .5, progress) * (1 - wilt)
        if (tight <= .02) { binds.hide(index); return }
        binds.place(index, pointA.copy(target.feet).setY(target.feet.y + .03), .42 - .08 * tight, 1, .42 - .08 * tight, tight * (.7 + .3 * Math.sin(progress * 20)))
      })
      moss.commit(); spores.commit(); binds.commit()
      if (glowLevel > .04) lights.add(lightPoint, '#9fe07a', 1.3 * glowLevel, area.radius * 2 + 1)
    },
    dispose() { dispose(group) },
  }
}

// ---------------------------------------------------------------------------
// Огонь фей
// ---------------------------------------------------------------------------

function createFaerieFire(cue: BurstCue, actors: readonly Actor[], map: TacticalMap): Effect | null {
  const area = areaOf(cue, actors, map)
  if (!area || !visible(map, { x: area.center.x, y: area.center.z })) return null
  const detail = detailOf(cue)
  const { track, material, dispose } = resources()
  const group = new THREE.Group()
  group.userData.area = { cells: area.cells.map((cell) => [cell.x, cell.y]) }
  const lights = effectLightRig(group, detail)
  const ground = area.center.y
  const keys = cellKeys(area)
  const marked = areaTargets(cue, actors, map)

  const colors = ['#86a8ff', '#c48cff', '#8cffd2']
  const sparkMaterials = colors.map((color) => material(additive(glow(color, 2.2), 1)))
  const outlineMaterial = material(additive(glow('#b7a2ff', 1.3), .55, { vertexColors: true }))
  const floorMaterial = material(additive(glow('#9f8cff', 1), .5, { vertexColors: true }))
  const spark = track(new THREE.OctahedronGeometry(1, 0))
  const perColor = byDetail(detail, 18, 11, 4)
  const sparks = sparkMaterials.map((entry) => batch(group, spark, entry, perColor))
  // Контур цели: светящаяся оболочка, яркая по бокам, — существо «обведено».
  const outlines = batch(group, track(shellGeometry(byDetail(detail, 16, 12, 8), false, 3)), outlineMaterial, Math.max(1, marked.length))
  const pools = batch(group, track(softDiscGeometry(byDetail(detail, 14, 10, 8))), floorMaterial, Math.max(1, marked.length))
  const total = perColor * colors.length
  const motes = Array.from({ length: total }, (_, index) => {
    const angle = index * 2.39996
    const r = areaEdge(area, keys, angle, .15) * Math.sqrt(.1 + .9 * noise(index * 4.3))
    const owner = marked.length ? (index % 3 === 2 ? -1 : index % marked.length) : -1
    return {
      drift: new THREE.Vector3(area.center.x + Math.cos(angle) * r, 0, area.center.z + Math.sin(angle) * r),
      owner,
      // Место на контуре цели: высота и угол обхода.
      height: .08 + noise(index * 6.1) * 1.15,
      spin: noise(index * 7.7) * Math.PI * 2,
      born: noise(index * 2.2) * .12,
      flutter: noise(index * 9.4) * 6,
    }
  })
  const lightPoint = area.center.clone().setY(ground + 1)

  return {
    group,
    update(progressValue) {
      const progress = clamp01(progressValue)
      lights.clear()
      group.visible = progress > 0 && progress < 1
      const fade = 1 - smoothstep(.9, 1, progress)
      motes.forEach((mote, index) => {
        const layer = sparks[index % colors.length]
        const slot = Math.floor(index / colors.length)
        const t = clamp01((progress - mote.born) / .34)
        if (t <= 0 || fade <= .02) { layer.hide(slot); return }
        // Взлёт из середины и россыпь по области — огоньки порхают, опускаясь.
        const scatter = easeOutCubic(t)
        pointA.lerpVectors(pointB.copy(area.center).setY(ground + .9), pointC.copy(mote.drift).setY(ground + .25 + .55 * (1 - scatter) + .35 * Math.sin(Math.PI * scatter)), scatter)
        pointA.x += Math.sin(progress * 14 + mote.flutter) * .08
        pointA.y += Math.sin(progress * 19 + mote.flutter) * .05
        let level = 1
        if (mote.owner >= 0) {
          // Затем огонёк летит к цели и садится на её контур, обходя его.
          const target = marked[mote.owner]
          const settle = easeOutCubic(clamp01((progress - .34 - mote.born * .5) / .24))
          const angle = mote.spin + progress * 2.2
          const radius = .3 * (1 - .25 * Math.abs(mote.height - .6))
          pointB.set(target.feet.x + Math.cos(angle) * radius, target.feet.y + mote.height, target.feet.z + Math.sin(angle) * radius)
          pointA.lerp(pointB, settle)
        } else if (t >= 1) {
          // Свободные огоньки садятся на пол и гаснут.
          const land = smoothstep(.34, .6, progress)
          pointA.y -= (pointA.y - ground - .05) * land
          level = 1 - .7 * land
        }
        const twinkle = .55 + .45 * Math.sin(progress * 26 + mote.flutter * 3)
        layer.place(slot, pointA, .055 * (.8 + .4 * twinkle), .08 * (.8 + .4 * twinkle), .055 * (.8 + .4 * twinkle), level * twinkle * fade, quaternionSpin(progress * 6 + mote.flutter))
      })
      sparks.forEach((layer) => layer.commit())
      const glowOn = smoothstep(.42, .62, progress) * fade
      marked.forEach((target, index) => {
        if (glowOn <= .02) { outlines.hide(index); pools.hide(index); return }
        const pulse = 1 + .05 * Math.sin(progress * 16 + index)
        pointA.copy(target.feet).setY(target.feet.y + .62)
        outlines.place(index, pointA, .36 * pulse, .68 * pulse, .36 * pulse, glowOn)
        pools.place(index, pointB.copy(target.feet).setY(target.feet.y + .03), .55, 1, .55, glowOn * .8)
      })
      outlines.commit(); pools.commit()
      const level = Math.max(smoothstep(0, .1, progress) * (1 - smoothstep(.4, .6, progress)), glowOn * .8)
      if (level > .04) lights.add(marked.length && glowOn > .3 ? pointC.copy(marked[0].chest) : lightPoint, '#b49cff', 1.8 * level, area.radius * 2 + 1)
    },
    dispose() { dispose(group) },
  }
}

// ---------------------------------------------------------------------------
// Тьма
// ---------------------------------------------------------------------------

function createDarkness(cue: BurstCue, actors: readonly Actor[], map: TacticalMap): Effect | null {
  const area = areaOf(cue, actors, map)
  if (!area || !visible(map, { x: area.center.x, y: area.center.z })) return null
  const detail = detailOf(cue)
  const { track, material, dispose } = resources()
  const group = new THREE.Group()
  group.userData.area = { cells: area.cells.map((cell) => [cell.x, cell.y]) }
  const lights = effectLightRig(group, detail)
  const ground = area.center.y
  const keys = cellKeys(area)
  const reach = Math.max(1, area.radius - .3)

  // Тьма — вычитающее смешение: гасит пол и фигурки под оболочкой, но край мягкий.
  const shellMaterial = material(shade('#ffffff', .55))
  const poolMaterial = material(shade('#ffffff', .45))
  const smokeMaterial = material(shade('#ffffff', .6))
  const rimMaterial = material(additive(glow('#8f7cff', 1), .25, { vertexColors: true }))
  const wispMaterial = material(additive(glow('#b9a8ff', 1.4), .7))
  const segments = byDetail(detail, 24, 16, 10)
  // Оболочка темнее к краю (там, где взгляд идёт по касательной), середина — сумрак.
  const shell = new THREE.Mesh(track(darkShellGeometry(segments)), shellMaterial)
  shell.position.copy(area.center).setY(ground)
  const disc = track(softDiscGeometry(byDetail(detail, 18, 14, 10)))
  const pool = new THREE.Mesh(disc, poolMaterial)
  pool.position.copy(area.center).setY(ground + .03)
  const rim = new THREE.Mesh(track(bandGeometry(.1, byDetail(detail, 56, 36, 20))), rimMaterial)
  rim.position.copy(area.center).setY(ground + .05)
  group.add(shell, pool, rim)
  // Клубы по краю: слои тёмного дыма на разной высоте, медленно ворочаются.
  const puffCount = byDetail(detail, 30, 18, 8)
  const smoke = batch(group, disc, smokeMaterial, puffCount)
  const puffs = Array.from({ length: puffCount }, (_, index) => {
    const angle = index / puffCount * Math.PI * 2 + signed(index * 3.1) * .15
    return { angle, edge: areaEdge(area, keys, angle, .1), height: .1 + noise(index * 4.7) * 1.5, size: .75 + noise(index * 2.3) * .6, seed: noise(index * 7.9) * 6 }
  })
  const wisps = batch(group, track(rodGeometry(1, 4)), wispMaterial, byDetail(detail, 14, 8, 4))

  return {
    group,
    update(progressValue) {
      const progress = clamp01(progressValue)
      lights.clear()
      group.visible = progress > 0 && progress < 1
      // Тьма вытекает из точки и заполняет сферу; к концу такта она остаётся густой.
      const spread01 = easeOutCubic(clamp01((progress - .02) / .4))
      const fade = 1 - smoothstep(.9, 1, progress)
      const radius = Math.max(.05, reach * (.15 + .85 * spread01))
      shell.scale.set(radius, radius * .8, radius)
      shellMaterial.opacity = .55 * smoothstep(0, .12, progress) * fade
      shell.visible = shellMaterial.opacity > .01
      pool.scale.setScalar(Math.max(.001, radius * 1.15))
      poolMaterial.opacity = .45 * smoothstep(0, .12, progress) * fade
      pool.visible = poolMaterial.opacity > .01
      rim.scale.setScalar(Math.max(.001, radius + .15))
      rimMaterial.opacity = .25 * smoothstep(.1, .3, progress) * fade * (.8 + .2 * Math.sin(progress * 9))
      rim.visible = rimMaterial.opacity > .01
      puffs.forEach((puff, index) => {
        const out = clamp01(spread01 * 1.1 - .05)
        if (out <= .02 || fade <= .02) { smoke.hide(index); return }
        const churn = Math.sin(progress * 5 + puff.seed)
        const angle = puff.angle + progress * .5 * (index % 2 ? 1 : -1)
        const r = puff.edge * out * (.92 + .06 * churn)
        pointA.set(area.center.x + Math.cos(angle) * r, ground + puff.height * out * (.9 + .1 * churn), area.center.z + Math.sin(angle) * r)
        const size = puff.size * (.7 + .3 * out) * (1 + .12 * churn)
        smoke.place(index, pointA, size, 1, size, .85)
      })
      smoke.commit()
      // Лиловые нити втягиваются с края внутрь: свет уходит в тьму.
      for (let index = 0; index < wisps.mesh.count; index += 1) {
        const born = .15 + noise(index * 3.7) * .7
        const age = clamp01((progress - born) / .25)
        if (age <= 0 || age >= 1 || fade <= .02) { wisps.hide(index); continue }
        const angle = index * 2.39996 + progress * .7
        const edge = areaEdge(area, keys, angle, .2) * spread01
        const height = .2 + noise(index * 5.5) * .9
        pointA.set(area.center.x + Math.cos(angle) * edge * (1 - .55 * age), ground + height, area.center.z + Math.sin(angle) * edge * (1 - .55 * age))
        pointB.set(area.center.x + Math.cos(angle + .15) * edge * (1 - .55 * age + .25), ground + height + .05, area.center.z + Math.sin(angle + .15) * edge * (1 - .55 * age + .25))
        wisps.stretch(index, pointA, pointB, .012, Math.sin(Math.PI * age))
      }
      wisps.commit()
      // Светиться тьме нечем: только холодный отблеск края, и тот слабый.
      if (rimMaterial.opacity > .05) lights.add(pointC.copy(area.center).setY(ground + .3), '#7a68ff', .6 * fade, reach * 2 + 1)
    },
    dispose() { dispose(group) },
  }
}

// ---------------------------------------------------------------------------
// Тишина
// ---------------------------------------------------------------------------

function createSilence(cue: BurstCue, actors: readonly Actor[], map: TacticalMap): Effect | null {
  const area = areaOf(cue, actors, map)
  if (!area || !visible(map, { x: area.center.x, y: area.center.z })) return null
  const detail = detailOf(cue)
  const { track, material, dispose } = resources()
  const group = new THREE.Group()
  group.userData.area = { cells: area.cells.map((cell) => [cell.x, cell.y]) }
  const lights = effectLightRig(group, detail)
  const ground = area.center.y
  const reach = Math.max(1, area.radius - .35)
  const tall = Math.min(2.4, reach * .62)
  const segments = byDetail(detail, 32, 22, 14)

  const domeMaterial = material(additive(glow('#b9c8de', .9), .35, { vertexColors: true, side: THREE.DoubleSide }))
  const rippleMaterial = material(additive(glow('#dbe5f2', 1.3), .7))
  const floorRippleMaterial = material(additive(glow('#c3d0e2', 1.1), .55, { vertexColors: true }))
  const hushMaterial = material(shade('#ffffff', .22))
  const dropMaterial = material(additive(glow('#eef3fa', 1.8), .85))
  const dome = new THREE.Mesh(track(shellGeometry(segments, true, 3)), domeMaterial)
  dome.position.copy(area.center).setY(ground)
  // Внутри звук «выключен»: пол под куполом чуть приглушён, без искр.
  const hush = new THREE.Mesh(track(softDiscGeometry(segments)), hushMaterial)
  hush.position.copy(area.center).setY(ground + .03)
  const drop = new THREE.Mesh(track(new THREE.SphereGeometry(1, byDetail(detail, 10, 8, 6), 6)), dropMaterial)
  group.add(dome, hush, drop)
  // Круги по куполу: тонкое кольцо скользит от макушки к полу и гаснет, как круг по воде.
  const ringGeometry = track(new THREE.TorusGeometry(1, .006, 4, segments * 2))
  ringGeometry.rotateX(Math.PI / 2)
  const rippleCount = byDetail(detail, 4, 3, 2)
  const ripples = batch(group, ringGeometry, rippleMaterial, rippleCount)
  const floorRipples = batch(group, track(bandGeometry(.12, segments * 2)), floorRippleMaterial, rippleCount)
  const top = area.center.clone().setY(ground + tall)

  return {
    group,
    update(progressValue) {
      const progress = clamp01(progressValue)
      lights.clear()
      group.visible = progress > 0 && progress < 1
      // Капля падает в макушку — купол раскрывается от неё вниз и вширь.
      const fall = clamp01(progress / .14)
      drop.position.copy(top).setY(ground + tall + 1.6 * (1 - fall * fall))
      drop.scale.setScalar(Math.max(.001, .07 * (1 - smoothstep(.12, .18, progress))))
      dropMaterial.opacity = .85 * smoothstep(0, .05, progress)
      drop.visible = progress < .18
      const open = easeOutCubic(clamp01((progress - .12) / .34))
      const fade = 1 - smoothstep(.9, 1, progress)
      dome.scale.set(Math.max(.001, reach * (.2 + .8 * open)), Math.max(.001, tall * (.3 + .7 * open)), Math.max(.001, reach * (.2 + .8 * open)))
      domeMaterial.opacity = .35 * smoothstep(.12, .25, progress) * fade
      dome.visible = domeMaterial.opacity > .01
      hush.scale.setScalar(Math.max(.001, reach * (.2 + .9 * open)))
      hushMaterial.opacity = .22 * smoothstep(.15, .4, progress) * fade
      hush.visible = hushMaterial.opacity > .01
      for (let index = 0; index < rippleCount; index += 1) {
        // Круги идут один за другим; первый — сразу за каплей, затем реже и слабее.
        const start = .13 + index * .17
        const t = clamp01((progress - start) / .4)
        if (t <= 0 || t >= 1 || fade <= .02) { ripples.hide(index); floorRipples.hide(index); continue }
        const theta = t * Math.PI / 2
        const r = reach * Math.sin(theta) * Math.max(.2, open)
        const y = tall * Math.cos(theta) * Math.max(.3, open)
        const level = Math.sin(Math.PI * t) ** .8 * (1 - index * .15) * fade
        ripples.place(index, pointA.copy(area.center).setY(ground + y), Math.max(.001, r), 1, Math.max(.001, r), level)
        // На полу — свой круг, догоняющий купол.
        const spread01 = easeOutCubic(t)
        floorRipples.place(index, pointB.copy(area.center).setY(ground + .05), Math.max(.001, reach * spread01), 1, Math.max(.001, reach * spread01), level * .8)
      }
      ripples.commit(); floorRipples.commit()
      if (domeMaterial.opacity > .03) lights.add(top, '#c9d6ea', 1.1 * fade * (.6 + .4 * open), reach * 2 + 1)
    },
    dispose() { dispose(group) },
  }
}

// ---------------------------------------------------------------------------
// Огненная стена
// ---------------------------------------------------------------------------

function createWallOfFire(cue: BurstCue, actors: readonly Actor[], map: TacticalMap): Effect | null {
  const area = areaOf(cue, actors, map)
  if (!area) return null
  const caster = actorFor(actors, cue.actorId)
  const origin = cue.origin ?? caster
  const detail = detailOf(cue)
  const { track, material, dispose } = resources()
  const group = new THREE.Group()
  group.userData.area = { cells: area.cells.map((cell) => [cell.x, cell.y]) }
  const lights = effectLightRig(group, detail)
  // Клетки стены по порядку вдоль самой длинной оси; середина — точка, откуда стена вспыхивает.
  const spanX = Math.max(...area.cells.map((cell) => cell.x)) - Math.min(...area.cells.map((cell) => cell.x))
  const spanZ = Math.max(...area.cells.map((cell) => cell.y)) - Math.min(...area.cells.map((cell) => cell.y))
  const order = area.floor.map((point, index) => ({ point, index, key: spanX >= spanZ ? point.x + point.z * .01 : point.z + point.x * .01 })).sort((left, right) => left.key - right.key)
  const line = order.map((entry) => entry.point)
  const along = new THREE.Vector3(spanX >= spanZ ? 1 : 0, 0, spanX >= spanZ ? 0 : 1)
  // Жар — по ту сторону стены, что дальше от заклинателя (её выбирают «от себя»).
  const across = new THREE.Vector3(-along.z, 0, along.x)
  if (origin && (origin.x + .5 - area.center.x) * across.x + (origin.y + .5 - area.center.z) * across.z > 0) across.multiplyScalar(-1)
  const perCell = byDetail(detail, 3, 2, 1)
  const flame = track(flameGeometry(byDetail(detail, 9, 7, 5)))
  const outerMaterial = material(additive(glow('#ff4a14', 1.05), .5, { vertexColors: true, side: THREE.DoubleSide }))
  const bodyMaterial = material(additive(glow('#ff9a36', 1.05), .42, { vertexColors: true, side: THREE.DoubleSide }))
  const coreMaterial = material(additive(glow('#fff0c0', 1.1), .34, { vertexColors: true, side: THREE.DoubleSide }))
  const baseMaterial = material(additive(glow('#ff6a1e', 1.3), .75, { vertexColors: true }))
  const heatMaterial = material(additive(glow('#ff5a1a', .9), .4, { vertexColors: true }))
  const emberMaterial = material(additive(glow('#ffb04a', 2.6), 1))
  const tongueCount = line.length * perCell
  const outer = batch(group, flame, outerMaterial, tongueCount)
  const body = batch(group, flame, bodyMaterial, tongueCount)
  const core = batch(group, flame, coreMaterial, tongueCount)
  const disc = track(softDiscGeometry(byDetail(detail, 14, 10, 8)))
  const base = batch(group, disc, baseMaterial, line.length)
  const heat = batch(group, disc, heatMaterial, line.length)
  // Полотно огня по клеткам: языки стоят на сплошной завесе, а не бусинами.
  const curtainMaterial = material(additive(glow('#ff6a22', 1.2), .5, { vertexColors: true, side: THREE.DoubleSide }))
  const curtain = batch(group, track(wallGeometry(4, 6, 0)), curtainMaterial, line.length)
  const curtainTurn = new THREE.Quaternion().setFromUnitVectors(FORWARD_Z, across)
  const embers = batch(group, track(new THREE.SphereGeometry(1, 5, 4)), emberMaterial, byDetail(detail, 36, 20, 8))
  const middle = (line.length - 1) / 2
  const tongues = Array.from({ length: tongueCount }, (_, index) => {
    const cell = Math.floor(index / perCell)
    const copy = index % perCell
    const offset = perCell === 1 ? 0 : (copy / (perCell - 1) - .5) * .62
    const seed = noise(index * 3.7) * 40
    return {
      cell,
      foot: line[cell].clone().addScaledVector(along, offset + signed(index * 5.3) * .08).addScaledVector(across, signed(index * 2.1) * .12),
      height: 1.25 + noise(index * 7.1) * .75,
      width: .15 + noise(index * 4.4) * .06,
      delay: Math.abs(cell - middle) / Math.max(1, line.length) * .36 + noise(index * 9.2) * .04,
      seed,
    }
  })
  const lean = new THREE.Vector3()
  const lightA = new THREE.Vector3(), lightB = new THREE.Vector3()
  lightA.copy(line[Math.floor(line.length * .25)]).setY(line[0].y + 1)
  lightB.copy(line[Math.min(line.length - 1, Math.floor(line.length * .75))]).setY(line[0].y + 1)

  return {
    group,
    update(progressValue) {
      const progress = clamp01(progressValue)
      lights.clear()
      group.visible = progress > 0 && progress < 1
      // Стена вспыхивает от середины к концам, ревёт и к концу такта оседает до ровного горения.
      const fade = 1 - smoothstep(.9, 1, progress)
      tongues.forEach((tongue, index) => {
        const rise = easeOutCubic(clamp01((progress - .04 - tongue.delay) / .2))
        if (rise <= .02 || fade <= .02) { outer.hide(index); body.hide(index); core.hide(index); return }
        const roar = 1 + .35 * Math.exp(-(((progress - .1 - tongue.delay - .18) / .1) ** 2))
        const settle = 1 - .25 * smoothstep(.6, .9, progress)
        const lick = .85 + .15 * Math.sin(progress * 44 + tongue.seed) + .08 * signed(Math.floor(progress * 24) + tongue.seed)
        const height = tongue.height * rise * roar * settle * lick
        // Языки клонятся в сторону жара.
        lean.copy(across).multiplyScalar(.12 * height + .05 * Math.sin(progress * 17 + tongue.seed))
        pointA.copy(tongue.foot)
        pointB.copy(tongue.foot).add(lean).setY(tongue.foot.y + height)
        outer.stretch(index, pointA, pointB, tongue.width * (.9 + .1 * lick), fade)
        pointB.copy(tongue.foot).addScaledVector(lean, .8).setY(tongue.foot.y + height * .78)
        body.stretch(index, pointA, pointB, tongue.width * .62, fade)
        pointB.copy(tongue.foot).addScaledVector(lean, .6).setY(tongue.foot.y + height * .52)
        core.stretch(index, pointA, pointB, tongue.width * .36, fade)
      })
      line.forEach((point, index) => {
        const lit = smoothstep(0, .15, progress - .04 - Math.abs(index - middle) / Math.max(1, line.length) * .36) * fade
        if (lit <= .02) { base.hide(index); heat.hide(index); curtain.hide(index); return }
        const shimmer = .8 + .2 * Math.sin(progress * 30 + index * 1.7)
        base.place(index, point, .55, 1, .55, lit * shimmer)
        const sheet = (.95 + .25 * Math.sin(progress * 23 + index * 2.9)) * (1 - .25 * smoothstep(.6, .9, progress))
        curtain.place(index, pointA.copy(point).setY(point.y - .01), 1.25, sheet * lit, 1, lit * shimmer, curtainTurn)
        // Жар растекается по полу на ту сторону.
        pointA.copy(point).addScaledVector(across, .9 + .15 * Math.sin(progress * 8 + index)).setY(point.y + .01)
        heat.place(index, pointA, .8, 1, .8, lit * .8)
      })
      for (let index = 0; index < embers.mesh.count; index += 1) {
        const born = .12 + noise(index * 2.3) * .72
        const age = clamp01((progress - born) / .28)
        if (age <= 0 || age >= 1) { embers.hide(index); continue }
        const point = line[index % line.length]
        pointA.copy(point).addScaledVector(across, .15 + age * .55).addScaledVector(along, signed(index * 4.1) * .4)
        pointA.y += .5 + age * (1.1 + noise(index) * .7)
        embers.place(index, pointA, .026 * (1 - .5 * age), undefined, undefined, Math.sin(Math.PI * age) ** .6)
      }
      outer.commit(); body.commit(); core.commit(); base.commit(); heat.commit(); curtain.commit(); embers.commit()
      const heatLevel = smoothstep(.05, .3, progress) * fade * (.86 + .14 * Math.sin(progress * 60))
      if (heatLevel > .04) {
        lights.add(lightA, '#ff8a3a', 2.4 * heatLevel, 4.5)
        lights.add(lightB, '#ff7a2a', 2.2 * heatLevel, 4.5)
      }
    },
    dispose() { dispose(group) },
  }
}

// ---------------------------------------------------------------------------
// Духовные стражи
// ---------------------------------------------------------------------------

/** Квадратная полоса на полу (чебышёвская аура): полуширина 1, светится середина полосы. */
function squareBandGeometry(width: number) {
  const geometry = new THREE.RingGeometry((1 - width) * Math.SQRT2, Math.SQRT2, 4, 2, Math.PI / 4)
  geometry.rotateX(-Math.PI / 2)
  const positions = geometry.getAttribute('position') as THREE.BufferAttribute
  const colors = new Float32Array(positions.count * 3)
  // Вершины идут кольцами изнутри наружу: светится среднее кольцо.
  for (let index = 0; index < positions.count; index += 1) {
    const level = Math.floor(index / 5) === 1 ? 1 : 0
    colors[index * 3] = colors[index * 3 + 1] = colors[index * 3 + 2] = level
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3))
  return geometry
}

function createSpiritGuardians(cue: AuraCue, actors: readonly Actor[], map: TacticalMap): Effect | null {
  const caster = actorFor(actors, cue.actorId)
  const anchor = cue.center ?? caster
  if (!anchor || !visible(map, anchor)) return null
  const size = caster ? actorPresentationSize(map, caster, anchor) : 1
  const middle = caster ? actorPresentationCenter(map, caster, anchor) : { x: anchor.x + .5, y: anchor.y + .5 }
  const half = Math.max(.65, Number(cue.radiusFeet) / 5 || 1) + size / 2
  // Частично скрытая аура остаётся прежнему пути: стражи не летают по туману.
  for (let y = Math.floor(middle.y - half); y < Math.ceil(middle.y + half); y += 1) {
    for (let x = Math.floor(middle.x - half); x < Math.ceil(middle.x + half); x += 1) {
      const cell = cellAt(map, x, y)
      if (cell && !cell.revealed) return null
    }
  }
  const detail = detailOf(cue)
  const { track, material, dispose } = resources()
  const group = new THREE.Group()
  const lights = effectLightRig(group, detail)
  const ground = caster ? visualPoint(map, anchor, caster, 0).y : terrainHeightAt(map, anchor.x, anchor.y)
  // Граница ауры для проверок: квадрат по Чебышёву вокруг центра площади, на высоте модели.
  group.userData.area = { center: [middle.x, middle.y], halfWidth: half, height: ground }
  const center = new THREE.Vector3(middle.x, ground, middle.y)
  const orbit = Math.max(.9, half * .72)
  const count = byDetail(detail, 6, 4, 3)
  const trailPieces = byDetail(detail, 6, 4, 2)

  const bodyMaterial = material(additive(glow('#ffe9b8', 1.1), .5, { vertexColors: true, side: THREE.DoubleSide }))
  const headMaterial = material(additive(glow('#fff6dc', 2), .85))
  const wingMaterial = material(additive(glow('#ffd88a', 1.3), .55, { vertexColors: true, side: THREE.DoubleSide }))
  const trailMaterial = material(additive(glow('#ffd27a', 1.4), .6))
  const borderMaterial = material(additive(glow('#ffd98f', 1.2), .55, { vertexColors: true }))
  const floorMaterial = material(additive(glow('#ffcf7a', .7), .2, { vertexColors: true }))
  const flame = track(flameGeometry(byDetail(detail, 8, 6, 5)))
  // Тело — язык пламени остриём вниз: развевающийся призрачный плащ.
  const bodies = batch(group, flame, bodyMaterial, count)
  const heads = batch(group, track(new THREE.SphereGeometry(1, byDetail(detail, 10, 8, 6), 6)), headMaterial, count)
  const wings = batch(group, flame, wingMaterial, count * 2)
  const trails = batch(group, track(rodGeometry(1, 4)), trailMaterial, count * trailPieces)
  const border = new THREE.Mesh(track(squareBandGeometry(.06)), borderMaterial)
  border.position.copy(center).setY(ground + .05)
  border.scale.setScalar(half)
  const floor = new THREE.Mesh(track(softDiscGeometry(byDetail(detail, 20, 14, 10))), floorMaterial)
  floor.position.copy(center).setY(ground + .03)
  floor.scale.setScalar(half * 1.2)
  group.add(border, floor)
  const spirits = Array.from({ length: count }, (_, index) => ({ phase: index / count * Math.PI * 2, height: .75 + noise(index * 3.1) * .35, bob: noise(index * 5.7) * 6 }))
  const tilt = new THREE.Quaternion()
  const wingTurn = new THREE.Quaternion()
  const heading = new THREE.Vector3()
  const chest = center.clone().setY(ground + 1.1)
  const spin = 2.6

  /** Где страж в момент `t`: выходит спиралью из носителя и кружит по орбите. */
  const position = (spirit: typeof spirits[number], t: number, target: THREE.Vector3) => {
    const out = easeOutCubic(clamp01((t - .02) / .34))
    const angle = spirit.phase + t * spin * Math.PI * 2 * .5 + (1 - out) * 1.5
    const r = orbit * (.15 + .85 * out)
    return target.set(center.x + Math.cos(angle) * r, ground + (.4 + (spirit.height - .4) * out) + .08 * Math.sin(t * 12 + spirit.bob), center.z + Math.sin(angle) * r)
  }

  return {
    group,
    update(progressValue) {
      const progress = clamp01(progressValue)
      lights.clear()
      group.visible = progress > 0 && progress < 1
      const appear = smoothstep(0, .12, progress)
      const fade = cue.active === false ? 1 - progress : 1 - smoothstep(.88, 1, progress)
      const level = appear * fade
      spirits.forEach((spirit, index) => {
        if (level <= .02) {
          bodies.hide(index); heads.hide(index); wings.hide(index * 2); wings.hide(index * 2 + 1)
          for (let piece = 0; piece < trailPieces; piece += 1) trails.hide(index * trailPieces + piece)
          return
        }
        position(spirit, progress, pointA)
        position(spirit, Math.max(0, progress - .015), pointB)
        heading.subVectors(pointA, pointB).setY(0)
        if (heading.lengthSq() < 1e-8) heading.set(1, 0, 0)
        heading.normalize()
        // Плащ свисает вниз и назад, против хода.
        pointC.copy(pointA).addScaledVector(heading, -.38).setY(pointA.y - .8)
        bodies.stretch(index, pointA, pointC, .24, level)
        // Голова и два крыла-языка, раскинутые в стороны.
        heads.place(index, pointD.copy(pointA).setY(pointA.y + .12), .11, .13, .11, level)
        for (let side = 0; side < 2; side += 1) {
          const sign = side ? 1 : -1
          pointE.set(-heading.z * sign, .35, heading.x * sign).normalize()
          tilt.setFromUnitVectors(UP_AXIS, pointE)
          const flap = .8 + .2 * Math.sin(progress * 30 + spirit.bob + side)
          wingTurn.copy(tilt)
          wings.place(index * 2 + side, pointD.copy(pointA).setY(pointA.y - .02), .12, .5 * flap, .06, level * .9, wingTurn)
        }
        // След: несколько звеньев по пройденной дуге.
        for (let piece = 0; piece < trailPieces; piece += 1) {
          const slot = index * trailPieces + piece
          position(spirit, Math.max(0, progress - .02 * piece), pointB)
          position(spirit, Math.max(0, progress - .02 * (piece + 1)), pointC)
          pointB.y -= .1; pointC.y -= .1
          trails.stretch(slot, pointC, pointB, .045 * (1 - piece / trailPieces), level * (1 - piece / trailPieces) ** 1.2)
        }
      })
      bodies.commit(); heads.commit(); wings.commit(); trails.commit()
      // Граница ауры на полу: проступает, когда стражи вышли на орбиту.
      const edge = smoothstep(.15, .4, progress) * fade
      borderMaterial.opacity = .55 * edge * (.85 + .15 * Math.sin(progress * 12))
      border.visible = borderMaterial.opacity > .01
      floorMaterial.opacity = .2 * edge
      floor.visible = floorMaterial.opacity > .01
      if (level > .04) lights.add(chest, '#ffe2a6', 1.8 * level, half * 2 + 1)
      if (progress >= 1) lights.clear()
    },
    dispose() { dispose(group) },
  }
}

/** Купол тьмы: полусфера, темнее к краю, с прозрачным сумраком сверху. */
function darkShellGeometry(segments: number) {
  const geometry = new THREE.SphereGeometry(1, segments, Math.max(4, Math.floor(segments / 2)), 0, Math.PI * 2, 0, Math.PI / 2)
  const normals = geometry.getAttribute('normal') as THREE.BufferAttribute
  const colors = new Float32Array(normals.count * 3)
  for (let index = 0; index < normals.count; index += 1) {
    const level = .35 + .65 * (1 - Math.abs(normals.getY(index))) ** 1.5
    colors[index * 3] = colors[index * 3 + 1] = colors[index * 3 + 2] = level
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3))
  return geometry
}

const spinEuler = new THREE.Euler()
const spinQuaternion = new THREE.Quaternion()
/** Вращение осколка в полёте без выделения памяти. */
function quaternionSpin(angle: number) {
  return spinQuaternion.setFromEuler(spinEuler.set(angle, angle * .7, 0))
}

export const AREA_SHOWCASE: ShowcaseTable = {
  thunderwave: { kind: 'burst', create: (cue, actors, map) => cue.kind === 'burst' ? createThunderwave(cue, actors, map) : null },
  shatter: { kind: 'burst', create: (cue, actors, map) => cue.kind === 'burst' ? createShatter(cue, actors, map) : null },
  'flame-strike': { kind: 'burst', create: (cue, actors, map) => cue.kind === 'burst' ? createFlameStrike(cue, actors, map) : null },
  'ice-storm': { kind: 'burst', create: (cue, actors, map) => cue.kind === 'burst' ? createIceStorm(cue, actors, map) : null },
  'call-lightning': { kind: 'burst', create: (cue, actors, map) => cue.kind === 'burst' ? createCallLightning(cue, actors, map) : null },
  moonbeam: { kind: 'burst', create: (cue, actors, map) => cue.kind === 'burst' ? createMoonbeam(cue, actors, map) : null },
  sleep: { kind: 'burst', create: (cue, actors, map) => cue.kind === 'burst' ? createSleep(cue, actors, map) : null },
  web: { kind: 'burst', create: (cue, actors, map) => cue.kind === 'burst' ? createWeb(cue, actors, map) : null },
  entangle: { kind: 'burst', create: (cue, actors, map) => cue.kind === 'burst' ? createEntangle(cue, actors, map) : null },
  'faerie-fire': { kind: 'burst', create: (cue, actors, map) => cue.kind === 'burst' ? createFaerieFire(cue, actors, map) : null },
  darkness: { kind: 'burst', create: (cue, actors, map) => cue.kind === 'burst' ? createDarkness(cue, actors, map) : null },
  silence: { kind: 'burst', create: (cue, actors, map) => cue.kind === 'burst' ? createSilence(cue, actors, map) : null },
  'wall-of-fire': { kind: 'burst', create: (cue, actors, map) => cue.kind === 'burst' ? createWallOfFire(cue, actors, map) : null },
  'spirit-guardians': { kind: 'aura', create: (cue, actors, map) => cue.kind === 'aura' ? createSpiritGuardians(cue, actors, map) : null },
}
