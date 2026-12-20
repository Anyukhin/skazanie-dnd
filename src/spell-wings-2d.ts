import type { BoardPoint } from './combat-animation'
import { glint, glowSpot, noise, paintPath, ribbon, smoothstep, type LightBrush } from './spell-light-2d'

// Маховые перья веером от запястья к плечу. Последние два загибаются к фишке.
const tips = [
  [2.12, -1.42], [2.06, -1.02], [1.97, -.66], [1.86, -.34], [1.68, -.04],
  [1.46, .22], [1.22, .45], [.96, .61], [.70, .69],
]

/** Взмах начинается в плече. Длинные кончики запаздывают и расходятся по дуге. */
export function drawFlightWings(brush: LightBrush, center: BoardPoint, t: number) {
  const { context, cell, detail } = brush
  const alpha = smoothstep(.015, .225, t) * (1 - smoothstep(.68, 1, t))
  if (alpha < .01) return
  const open = smoothstep(.03, .365, t)
  const lift = smoothstep(.035, .79, t)
  const beat = Math.sin((t - .16) * Math.PI * 4)
  const full = detail === 'full'
  const minimal = detail === 'minimal'
  const size = cell * (.47 + open * .53)
  for (const side of [-1, 1]) {
    const point = (x: number, y: number) => ({
      x: center.x + side * (.33 * cell + (x - .33) * size),
      y: center.y + cell * (.27 - .39 * lift) + size * y,
    })
    const shoulder = point(.33, .09)
    const wrist = point(.83, -.28 - .19 * open - .08 * beat)
    glowSpot(context, wrist, size * 1.05, '#00dfad', .32 * alpha)
    glowSpot(context, shoulder, size * .63, '#91ffc1', .4 * alpha)
    const feather = (index: number, covert: boolean) => {
      const [x, y] = tips[index]
      const f = index / (tips.length - 1)
      const spread = smoothstep(.02 + .09 * (1 - f), .33 + .055 * (1 - f), t)
      const wave = Math.sin((t - .21 + .07 * f) * Math.PI * 4)
      const tip = point(
        .48 + (x - .48) * (.36 + .64 * spread) * (covert ? .59 : 1),
        (.84 * (1 - spread) + y * spread - .19 * wave * (1 - f)) * (covert ? .61 : 1) - (covert ? .1 : 0),
      )
      const start = point(.38 + (1 - f) * (covert ? .19 : .46), .09 - (1 - f) * (.34 + .14 * open + .07 * beat))
      const dx = tip.x - start.x, dy = tip.y - start.y
      const length = Math.max(1, Math.hypot(dx, dy))
      const nx = -side * dy / length, ny = side * dx / length
      const width = size * (covert ? .099 : .137) * (.73 + .27 * spread)
      const quill = (u: number, v: number) => {
        const bend = size * (.18 - f * .34) * Math.sin(Math.PI * u) * (covert ? .5 : 1) + width * v
        return { x: start.x + dx * u + nx * bend, y: start.y + dy * u + ny * bend }
      }
      context.beginPath()
      context.moveTo(start.x, start.y)
      for (const edge of [-1, 1]) {
        for (let j = 1; j <= 16; j++) {
          const u = edge < 0 ? j / 16 : 1 - j / 16
          const v = edge * (edge < 0 ? .67 : 1.06) * Math.sin(Math.PI * Math.pow(u, .76)) ** .78
          const p = quill(u, v)
          context.lineTo(p.x, p.y)
          if (full && !covert && edge > 0 && (j === 5 || j === 8)) {
            const cut = quill(u - .1, v * .55)
            context.lineTo(cut.x, cut.y)
          }
        }
      }
      context.closePath()
      const wash = context.createLinearGradient?.(start.x, start.y, tip.x, tip.y)
      wash?.addColorStop(0, '#05434d')
      wash?.addColorStop(.46, covert ? '#469258' : '#02755c')
      wash?.addColorStop(.82, covert ? '#edd857' : '#3acb98')
      wash?.addColorStop(1, '#fff2af')
      paintPath(context, wash ?? '#30dca7', alpha * (covert ? .39 : .67))
      paintPath(context, covert ? '#ffd770' : '#78f6df', alpha * .51, size * .011)
      if (!minimal) {
        context.beginPath()
        for (let j = 0; j <= 12; j++) {
          const p = quill(j / 12, -.18 * Math.sin(j * Math.PI / 12))
          if (j) context.lineTo(p.x, p.y)
          else context.moveTo(p.x, p.y)
        }
        paintPath(context, covert ? '#ffcc51' : '#cdffed', alpha * (covert ? .51 : .68), size * .009)
      }
    }
    for (let i = tips.length - 1; i >= 0; i--) feather(i, false)
    if (!minimal) for (let i = 7; i >= 1; i--) feather(i, true)
    // Свет по верхней кромке плеча и тонкая струя воздуха под маховыми.
    ribbon(brush, u => point(.32 + .83 * u, .04 - (.55 + .07 * beat) * Math.sin(u * 1.6) - .14 * Math.sin(u * 3.2)),
      u => size * .032 * Math.sin(Math.PI * u), '#ffc758', alpha * .89 * open)
    if (!minimal) {
      ribbon(brush, u => point(.21 + 1.68 * u, .7 + .23 * Math.sin(u * 4 + t * 3) - .54 * u ** 3),
        u => size * .012 * Math.sin(Math.PI * u), '#69f8c7', alpha * .54 * open)
      context.beginPath()
      for (let i = 0; i < (full ? 19 : 9); i++) {
        const age = (noise(i * 3) + t * 1.13) % 1
        const at = point(.47 + noise(i + 11) * 1.57 + .11 * Math.sin(8 * age), 1.1 - age * 2.45)
        glint(context, at, size * (.023 + noise(i * 7) ** 4 * .069) * Math.sin(Math.PI * age), -1.35)
      }
      paintPath(context, '#ffe89b', alpha * .94)
    }
  }
  context.beginPath()
  context.arc(center.x, center.y, cell * (.46 + .08 * (1 - open)), 0, Math.PI * 2)
  paintPath(context, '#17d898', alpha * .36, cell * .064)
  paintPath(context, '#ffde8a', alpha * .9, cell * .018)
}
