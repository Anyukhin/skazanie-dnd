import type { BoardContext2D, BoardScene } from './board-render'
import type { BoardPoint, SpellAnimationCue } from './combat-animation'
import { clipLight, glint, glowSpot, noise, paintPath, ribbon, type LightBrush } from './spell-light-2d'
import { mistPhase, mistPixels, mistTraceVisible, sampleMist } from './spell-mist'
import { pointCenter, targetOutcomeIsMiss, visiblePoint, type SpellEffectActor } from './spell-effects'

const TAU = Math.PI * 2
let fog: HTMLCanvasElement | undefined

/** Поле плотности у клубов одинаковое на обеих досках. На 2D держим один
 * холст на все кадры, без чтения пикселей с игровой карты. */
function mistSprite() {
  if (fog || typeof document === 'undefined') return fog
  const pixels = mistPixels()
  const tile = document.createElement('canvas')
  tile.width = tile.height = Math.sqrt(pixels.length / 4)
  const ctx = tile.getContext('2d')
  if (ctx) {
    const image = ctx.createImageData(tile.width, tile.height)
    image.data.set(pixels)
    ctx.putImageData(image, 0, 0)
    fog = tile
  }
  return fog
}

function puff(context: BoardContext2D, at: BoardPoint, radius: number, angle: number, strength: number) {
  const sprite = mistSprite()
  if (!sprite) return glowSpot(context, at, radius, '#7bcaff', strength)
  context.save()
  context.translate(at.x, at.y)
  context.rotate(angle)
  context.globalAlpha = strength
  context.drawImage(sprite, 0, 0, sprite.width, sprite.height, -radius, -.71 * radius, 2 * radius, 1.42 * radius)
  context.restore()
}

export function drawMistyStep2D(
  brush: LightBrush & { scene: BoardScene; phase: number; still: boolean },
  cue: Extract<SpellAnimationCue, { kind: 'channel' }>, actors: readonly SpellEffectActor[],
) {
  const { context, scene, cell, detail, still } = brush
  const actor = actors.find(a => a.id === cue.actorId)
  const target = cue.position ?? actor
  if (!visiblePoint(scene, target) || (cue.from && !visiblePoint(scene, cue.from)) || targetOutcomeIsMiss(cue, cue.targetId)) return
  const from = cue.from && !still ? pointCenter(cue.from, cell, scene, actor) : null
  const to = pointCenter(target, cell, scene, actor)
  const t = still ? .73 : brush.phase
  if (t <= 0 || t >= 1) return
  const count = detail === 'full' ? 16 : detail === 'reduced' ? 11 : 6
  const phase = mistPhase()
  const whirl = (center: BoardPoint, arrival: boolean) => {
    const { strength, flash, twist, radius, scatter } = sampleMist(phase, t, arrival, !!from)
    if (strength < .006) return
    const point = (a: number, r: number) => ({
      x: center.x + cell * Math.cos(a) * r,
      y: center.y + cell * Math.sin(a) * r,
    })
    context.globalCompositeOperation = 'source-over'
    glowSpot(context, center, cell * 1.25, '#092340', .75 * strength)
    context.globalCompositeOperation = 'lighter'
    glowSpot(context, center, cell * (1.17 - .32 * flash), '#338eef', .57 * strength)
    for (let k = 0; k < count; k++) {
      const angle = k * 2.4 + twist * (.61 + .41 * noise(k * 3.1))
      const at = point(angle, radius * (.61 + .57 * noise(k + 3)))
      puff(context, at, cell * (.37 + .31 * noise(k * 7.5)), angle + t * 1.4, strength * (.18 + .12 * flash) * 16 / count)
    }
    // Завиток с серебристым гребнем и полупрозрачным краем. Начало
    // и конец заходят под туман, середина указывает направление вращения.
    for (let k = 0; k < (detail === 'minimal' ? 2 : 3); k++) {
      const at = (u: number) => point(twist + k * TAU / 3 + u * 3.6,
        (.23 + .66 * radius + .14 * scatter) * (1.25 - .62 * u) + .043 * Math.sin(6 * u))
      const width = (u: number) => cell * Math.sin(Math.PI * u) ** .74
      ribbon(brush, at, u => width(u) * .084, '#468cc6', strength * .48)
      ribbon(brush, at, u => width(u) * .017, '#ccfcff', strength * .88)
    }
    context.beginPath()
    for (let k = 0; k < count * 2; k++) {
      const angle = twist * .62 + k * 2.4
      const at = point(angle, radius + .52 * noise(13 * k))
      glint(context, at, cell * (.019 + noise(k) ** 4 * .081) * strength, angle + 1.57)
    }
    paintPath(context, '#ddfaff', strength)
  }
  context.save()
  clipLight(brush, from ?? to, to, 1.95)
  if (from) whirl(from, false)
  whirl(to, true)
  if (from && cue.from && t > .4 && t < .6 && mistTraceVisible(scene.map, cue.from, target)) {
    const angle = Math.atan2(to.y - from.y, to.x - from.x)
    const wave = (t - .4) / .2
    context.beginPath()
    for (let i = 0; i < count; i++) {
      const u = (i + .12 + noise(i) * .76) / count
      const age = (wave - .56 * u) / .44
      if (age <= 0 || age >= 1) continue
      const drift = cell * Math.sin(u * TAU * 2 + age) * .12
      const x = from.x + (to.x - from.x) * u - Math.sin(angle) * drift
      const y = from.y + (to.y - from.y) * u + Math.cos(angle) * drift
      glint(context, { x, y }, cell * .1 * Math.sin(age * Math.PI), angle, .28)
    }
    paintPath(context, '#a6ebff', .81)
  }
  context.restore()
}
