import type { WorldMapLocation, WorldMapRegion } from './types'

type Point = { x: number; y: number }
type Box = Point & { width: number; height: number }
type Caption = Box & { text: string; size: number }
type View = Box & { scale: number }

function overlaps(a: Box, b: Box) {
  return Math.abs(a.x - b.x) * 2 < a.width + b.width + 4
    && Math.abs(a.y - b.y) * 2 < a.height + b.height + 4
}

/** Раскладка в экранных пикселях. Координаты самих мест всегда задаёт сервер.
 * В плотных группах приоритет у цели и отряда. Остальные подписи появляются
 * при увеличении, а полные названия остаются в указателе и у каждой метки. */
export function mapLabels(view: View, locations: WorldMapLocation[], regions: WorldMapRegion[], current?: string, selected?: string, priority?: Set<string>, roads?: { points: Point[] }[]) {
  const { scale, width, height } = view
  const screen = (point: Point) => ({ x: (point.x - view.x) * scale, y: (point.y - view.y) * scale })
  const small = width < 600
  const radius = small ? 10 : 14
  const active = (id: string) => id === selected || id === current
  const rank = (id: string) => id === selected ? 0 : id === current ? 1 : 2
  const visible = locations.filter((place) => {
    const { x, y } = screen(place)
    return x >= 0 && x <= width && y >= 0 && y <= height
  }).sort((a, b) => rank(a.id) - rank(b.id))
  const busy: Box[] = visible.map(place => ({ ...screen(place), width: 2 * radius, height: 2 * radius }))
  if (roads && !small) for (const p of visible) {
    if (p.kind !== 'wilds') busy.push({ ...screen({ x: p.x, y: p.y - 33 }), width: 76 * scale, height: 56 * scale })
  }
  const party = visible.find(place => place.id === current)
  if (party) {
    const { x, y } = screen(party)
    busy.push({ x: x + radius, y: y - 2 * radius, width: radius * 2, height: radius * 1.5 })
  }
  const captions = new Map<string, Caption>()
  const areas = new Map<string, Caption>()
  const fits = (box: Box) => box.x - box.width / 2 >= 4 && box.x + box.width / 2 <= width - 4
    && box.y - box.height / 2 >= 4 && box.y + box.height / 2 <= height - 4 && !busy.some(other => overlaps(box, other))
  const caption = (name: string, size: number, limit: number) => {
    const length = Math.max(2, Math.floor((limit - 12) / (.54 * size)))
    const text = name.length <= length ? name : name.slice(0, length - 1) + '…'
    return { text, size, width: Math.ceil(text.length * size * .54) + 12, height: size + 6 }
  }

  for (const place of visible) {
    if (priority && !active(place.id) && !priority.has(place.id)) continue
    const { x, y } = screen(place)
    const label = caption(place.name, (small ? 13 : width > 1100 ? 17 : 15) + Number(active(place.id)), Math.min(roads && active(place.id) ? 320 : 256, width * .54))
    const dx = radius + label.width / 2 + 5
    const dy = radius + label.height / 2 + 5
    const center = Math.max(label.width / 2 + 6, Math.min(width - label.width / 2 - 6, x))
    const candidates = [
      { x: center, y: y + dy }, { x: center, y: y - dy },
      { x: x - dx, y }, { x: x + dx, y },
      // Когда у старта тесно, оставляем название рядом с группой значков.
      ...(roads ? [1, 2, 3].flatMap(n => [
        { x: center, y: y + dy + n * (label.height + 4) },
        { x: center, y: y - dy - n * (label.height + 4) },
      ]) : []),
    ].map(point => ({ ...point, ...label }))
    const box = candidates.find(fits)
    if (!box) continue
    busy.push(box)
    captions.set(place.id, { ...box, x: box.x - x, y: box.y - y })
  }
  if (!small && roads) {
    // Надписи областей не должны пересекать тропы и верхушки построек.
    for (const road of roads) for (const point of road.points) busy.push({ ...screen(point), width: 7, height: 7 })
  }
  if (!small) for (const region of regions) {
    if (locations.some(place => place.name === region.name)) continue
    const label = caption(region.name, width > 1100 ? 19 : 16, 280)
    if (roads) label.width *= 1.28
    const offsets = roads ? [-.47, -.68, -.28, .38, .62, 0] : [-.47]
    const box = offsets.flatMap(dy => (roads ? [0, -.28, .28] : [0]).map(dx => ({
      ...screen({ x: region.x + dx * region.radius, y: region.y + region.radius * dy }), ...label,
    }))).find(fits)
    if (!box) continue
    busy.push(box)
    areas.set(region.id, box)
  }
  return { captions, areas, radius }
}
