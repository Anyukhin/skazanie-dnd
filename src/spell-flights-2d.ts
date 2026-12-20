import type { BoardPoint } from './combat-animation'
import { clamp01, glint, glowSpot, noise, paintPath, ribbon, smoothstep, type LightBrush, type LightPath } from './spell-light-2d'

const TAU = Math.PI * 2
const cometColors = {
  arcane: ['#892aff', '#dd79ff', '#a8e7ff'],
  frost: ['#2476ff', '#43d3ff', '#befaff'],
  flame: ['#ff2506', '#ff770f', '#ffde65'],
}

/** Нити тянутся по тому же пути, что и голова снаряда. В точке удара хвост догоняет её. */
export function drawComet(
  brush: LightBrush, path: LightPath, flight: number, age: number, seed: number, kind: keyof typeof cometColors,
) {
  const { context, cell, detail } = brush
  const alpha = smoothstep(0, .08, flight) * (1 - smoothstep(.02, .92, age))
  if (alpha < .01) return
  const [halo, body, core] = cometColors[kind]
  const head = path(flight), prior = path(Math.max(0, flight - .015))
  const angle = Math.atan2(head.y - prior.y, head.x - prior.x)
  const length = Math.min(flight, kind === 'frost' ? .56 : .8) * (1 - .75 * age)
  const blade = kind === 'frost' ? Math.min(cell * 1.22, Math.hypot(head.x - path(0).x, head.y - path(0).y) * .79) : 0
  const at = (u: number) => {
    const p = path(flight - length * (1 - u))
    return { x: p.x - blade * u * Math.cos(angle), y: p.y - blade * u * Math.sin(angle) }
  }
  const offset = (u: number, width: number) => {
    const p = at(u)
    return { x: p.x - Math.sin(angle) * width, y: p.y + Math.cos(angle) * width }
  }
  const start = at(0)
  const end = at(1)
  const wash = context.createLinearGradient?.(start.x, start.y, end.x, end.y)
  wash?.addColorStop(0, halo + '00')
  wash?.addColorStop(.45, halo)
  wash?.addColorStop(.88, body)
  wash?.addColorStop(1, core)
  for (const [width, weight] of [[.23, .21], [.119, .39], [.039, .91]]) {
    ribbon(brush, at, u => cell * width * Math.sin(u * 1.83), wash ?? halo, alpha * weight)
  }
  if (detail !== 'minimal') {
    for (const side of [-1, 1]) {
      const sway = (u: number) => Math.sin(2.2 * u + 8 * flight + seed + u * 6) * cell * .18 * Math.sin(Math.PI * u)
      ribbon(brush, u => offset(u, side * sway(u)), u => cell * .019 * Math.sin(Math.PI * u), side > 0 ? core : body, alpha * .76)
    }
    context.beginPath()
    for (let i = 0; i < (detail === 'full' ? 23 : 8); i++) {
      const u = (noise(i * 3.5 + seed) + .55 * flight) % 1
      const p = offset(u, (noise(i * 5 + seed) - .5) * cell * (.87 - .68 * u))
      glint(context, p, cell * (.02 + .084 * noise(i + seed) ** 4) * Math.sin(Math.PI * u), angle, .48)
    }
    paintPath(context, core, alpha * .83)
  }
  if (kind === 'frost') {
    glowSpot(context, at(.91), cell * .81, halo, alpha * .62)
    drawIceBlade({ ...brush, cell: blade }, head, angle, alpha)
    return
  }
  glowSpot(context, head, cell * .84, halo, .84 * alpha)
  const radius = cell * (kind === 'flame' ? .29 : .17)
  glowSpot(context, head, radius * 1.44, body, alpha)
  glowSpot(context, head, radius, core, alpha)
  context.beginPath()
  glint(context, head, radius * 2.34, angle + (kind === 'flame' ? flight * 3 : 0), .69)
  paintPath(context, core, alpha * .92)
  if (kind === 'flame') {
    for (let i = 0; i < 3; i++) {
      const turn = 2 * i + flight * 7
      ribbon(brush, u => ({
        x: head.x + Math.cos(turn + u * 3.5) * radius * (1.36 - .74 * u),
        y: head.y + Math.sin(turn + u * 3.5) * radius * (1.36 - .74 * u),
      }), u => radius * .15 * Math.sin(u * Math.PI), body, alpha)
    }
  }
}

function drawIceBlade(brush: LightBrush, tip: BoardPoint, angle: number, alpha: number) {
  const { context, cell } = brush
  const facet = (color: string, light: number, ...vertices: [number, number][]) => {
    context.beginPath()
    for (const [index, [x, y]] of vertices.entries()) {
      if (index) context.lineTo(x * cell, y * cell)
      else context.moveTo(x * cell, y * cell)
    }
    context.closePath()
    paintPath(context, color, light * alpha)
  }
  context.save()
  context.translate(tip.x, tip.y)
  context.rotate(angle)
  facet('#0660eb', .81, [0, 0], [-.81, .176], [-1.17, 0], [-.87, -.164])
  facet('#66ebff', .83, [0, 0], [-.8, -.035], [-.87, -.164])
  facet('#24c9ee', .77, [-.8, -.035], [-1.17, 0], [-.81, .176])
  facet('#d7ffff', .81, [0, 0], [-.8, -.014], [-1.17, 0], [-.8, -.052])
  facet('#63c3ff', .74, [-.84, 0], [-1.32, -.31], [-1.17, -.06], [-1.48, 0], [-1.17, .06], [-1.32, .31])
  facet('#b6fbff', .86, [-1.02, 0], [-1.32, -.31], [-1.12, 0], [-1.32, .31])
  context.beginPath()
  glint(context, { x: -.84 * cell, y: -.143 * cell }, cell * .18, -.95)
  glint(context, { x: -.022 * cell, y: 0 }, cell * .098, .29)
  paintPath(context, '#ffffff', alpha)
  context.restore()
}

/** Осколки расходятся с разной скоростью и оседают под собственным весом. */
export function drawShatteredIce(brush: LightBrush, center: BoardPoint, age: number, hit: boolean) {
  if (age < 0 || age >= 1) return
  const { context, cell, detail } = brush
  const alpha = (hit ? 1 : .77) * (1 - smoothstep(.45, 1, age))
  const count = detail === 'full' ? 17 : detail === 'reduced' ? 11 : 7
  const spread = 1 - (1 - age) ** 3
  glowSpot(context, center, cell * (1.45 - .5 * age), '#148dfe', .65 * alpha)
  for (let face = 0; face < 2; face++) {
    context.beginPath()
    for (let i = 0; i < count; i++) {
      const angle = (i + .56 * noise(i)) * TAU / count
      const along = cell * (.28 + spread * (.27 + noise(i * 7) * .85))
      const size = cell * (.05 + .3 * noise(i * 2)) * (1 - age * .45)
      const x = center.x + Math.cos(angle) * along, y = center.y + Math.sin(angle) * along + .39 * cell * age * age
      const turn = angle + (noise(i * 5) - .5) * age * 4
      const dx = Math.cos(turn) * size, dy = Math.sin(turn) * size
      const side = face ? .25 : -.32
      context.moveTo(x - dx * .52, y - dy * .52)
      context.lineTo(x + dy * side, y - dx * side)
      context.lineTo(x + dx, y + dy)
      context.closePath()
    }
    paintPath(context, face ? '#b7ffff' : '#3095ff', alpha)
  }
}

export function drawMissile(
  brush: LightBrush, at: LightPath, flight: number, phase: number, arrival: number, index: number, confirmed: boolean,
) {
  const { context, cell } = brush
  const age = clamp01((phase - arrival) / (1 - arrival))
  context.globalCompositeOperation = 'lighter'
  drawComet(brush, at, flight, age, index * 3, 'arcane')
  if (age <= 0 || !confirmed) return
  const center = at(1)
  const alpha = 1 - smoothstep(.09, 1, age)
  glowSpot(context, center, cell * (1 + age * .41), '#a241fa', alpha * .71)
  context.beginPath()
  for (let i = 0; i < 12; i++) {
    const turn = i * 2.4 + index
    const radius = cell * (.18 + .85 * (1 - (1 - age) ** 3)) * (.5 + .74 * noise(i + 4))
    glint(context, { x: center.x + Math.cos(turn) * radius, y: center.y + Math.sin(turn) * radius }, cell * (.12 - .1 * age), turn, .4)
  }
  paintPath(context, '#e8a4ff', alpha)
}
