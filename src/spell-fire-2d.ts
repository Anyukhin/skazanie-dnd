import type { BoardPoint } from './combat-animation'
import { glint, glowSpot, noise, paintPath, ribbon, smoothstep, type LightBrush } from './spell-light-2d'

const TAU = Math.PI * 2

/** Огненный фронт идёт от точки взрыва. Маску области задаёт вызывающая сторона. */
export function drawFireWave(brush: LightBrush, center: BoardPoint, radius: number, t: number) {
  const { context, cell, detail } = brush
  const spread = 1 - (1 - t) ** 4
  const size = cell * .25 + spread * radius * .92
  const heat = 1 - smoothstep(.34, .98, t)
  const flare = 1 - smoothstep(.13, .85, t)
  const polar = (angle: number, r: number) => ({
    x: center.x + Math.cos(angle) * r,
    y: center.y + Math.sin(angle) * r,
  })
  const count = detail === 'minimal' ? 8 : detail === 'reduced' ? 15 : 25
  context.globalCompositeOperation = 'lighter'
  glowSpot(context, center, size * 1.43, '#ff3004', heat * .65)
  // Прерывистая волна давления опережает пламя и растворяется первой.
  for (let i = 0; i < 7; i++) {
    const start = i / 7 * TAU + t * .6
    ribbon(brush, u => polar(start + u * .94, size * (1.052 + .04 * Math.sin(start * 3 + u * 4))),
      u => Math.sin(Math.PI * u) * cell * .033, '#ff9a41', flare * .89)
  }
  for (let i = 0; i < count; i++) {
    const phase = i / count * TAU + .21 * noise(i) + t * .58
    const front = size * (.69 + noise(i * 3) * .28)
    const length = (.31 + .45 * noise(i * 5)) * TAU
    const curl = .09 + .08 * noise(i * 9)
    const at = (u: number) => {
      const angle = phase + length * (.64 * u - .34 * u * u)
      const r = front * (.37 + .64 * u + curl * Math.sin(8 * u + 7 * t + i) * Math.sin(Math.PI * u))
      return polar(angle, r)
    }
    const p = at(.74)
    const width = size * (.024 + .067 * noise(i * 7))
    glowSpot(context, p, size * .45, '#fa2804', heat * .42)
    ribbon(brush, at, u => width * Math.sin(Math.PI * u) ** .72, '#f83b04', heat * .35)
    if (i % 3 || detail !== 'minimal') {
      ribbon(brush, at, u => width * .19 * Math.sin(Math.PI * u) ** 1.5, '#ff8b38', heat * .72)
    }
  }
  // Неровный вихрь у основания распадается на короткие раскалённые отсветы.
  for (let i = 0; i < Math.ceil(count * .56); i++) {
    const angle = i * 2.4 + t * 1.5
    const reach = size * (.35 + .28 * noise(i * 1.4))
    const p = polar(angle, reach * .68)
    glowSpot(context, p, size * .34, '#ff6307', heat * .31)
    ribbon(brush, u => polar(angle - .72 + 1.18 * u, reach * (.32 + .75 * u + .08 * Math.cos(9 * u + i + t * 4))),
      u => size * .021 * Math.sin(Math.PI * u), '#ff952b', heat * .71)
  }
  glowSpot(context, center, size * .51, '#ffa019', .94 * heat)
  glowSpot(context, center, size * .32, '#ffeba6', .97 * flare)
  context.beginPath()
  glint(context, center, size * .42, -.12 + .22 * t, .45)
  paintPath(context, '#fff3ba', flare * .34)
  if (detail === 'minimal') return
  // Искры уходят по касательной и дольше держатся на краю.
  context.beginPath()
  for (let i = 0; i < count * 5; i++) {
    const angle = i * 2.4 + t * noise(i * 13)
    const arc = size * (.18 + 1.03 * noise(i * 9))
    const p = polar(angle, arc)
    p.y -= t * t * cell * noise(i * 2)
    glint(context, p, cell * (.023 + noise(i * 8) ** 3 * .15), angle + .55, .19)
  }
  paintPath(context, '#ffbf52', 1 - smoothstep(.59, 1, t))
}
