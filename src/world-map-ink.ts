import type { WorldMapLocation, WorldMapRegion } from './types'
import { clamp, isHighland, isPort, randomFor, relief, type Landscape } from './world-map-landscape'

type Brush = CanvasRenderingContext2D
type Random = () => number
const ink = '#3d3125'
const ivory = '#fff1cb'

function path(c: Brush, d: string, fill = '', stroke = ink, weight = .85) {
  const shape = new Path2D(d)
  if (fill) { c.fillStyle = fill; c.fill(shape) }
  if (stroke) { c.lineWidth = weight; c.strokeStyle = stroke; c.stroke(shape) }
}

function oval(c: Brush, x: number, y: number, w: number, h: number, fill: string) {
  c.beginPath()
  c.ellipse(x, y, w, h, 0, 0, 2 * Math.PI)
  c.fillStyle = fill
  c.fill()
}

function tree(c: Brush, random: Random, pine: boolean) {
  const dark = random() < .5 ? '#233d32' : '#364532'
  const light = ['#758857', '#96a264', '#687c49', '#a8a968'][Math.floor(random() * 4)]
  oval(c, 2, 0, 6, 1.5, '#39442548')
  path(c, 'M0 0L-.3 -5M-1 0h3', '', dark, 1.15)
  if (pine) {
    path(c, 'M0-17L-3.2-10-2-10.6-4.3-7-2.4-7.5-6-2.5Q-3-3-1-2L2-2.5 5.5-2 2-7 4-6.5 1-11 2.6-10Z', light, dark)
    path(c, 'M0-15L1-10 3-7 1-7.5 4.8-2.6 0-2-2-3-1-5 0-4-1-7 0-6Z', dark, '')
    path(c, 'M-2-10l1-2M-3-7l2-2M-4-4l2-2', '', '#decc8d', .55)
  } else {
    path(c, 'M-1-2Q-4-1-5-4Q-8-6-5-9Q-6-13-3-13Q0-17 3-13Q6-13 5-10Q8-8 6-5Q5-1 1-2Z', light, dark)
    path(c, 'M-4-4Q-2-3-2-6Q1-5 1-8Q4-8 3-12Q6-10 5-9Q8-7 5-5Q6-2 1-2L0-1Z', dark, '')
    path(c, 'M-3-10q0-2 2-2M-5-8q0-1 1-1M-1-8l1-1', '', '#e5d79a', .8)
  }
}

// У каждого пика свой острый гребень, две грани, снеговая шапка и осыпь.
function summit(c: Brush, random: Random, snow: boolean) {
  const lean = random() * 14 - 7
  const ridge = `L${lean} -52L${lean + 5} -43 10 -39 13 -31 17 -30 20 -22 27 -17 31 -10 43 -3`
  const left = 'M-43-1L-30-10-23-21-19-22-12-34-9-33'
  path(c, left + ridge + 'Q7 7-43-1Z', '#d2b37d', '')
  path(c, left + ridge, '', '#4b4032', 1.35)
  path(c, `M${lean}-51L-2-39 1-36-5-28-3-26-10-11-3-18 2-17 10-10 16-10 23-5 40-3 31-10 27-17 20-22 17-30 13-31 10-39 ${lean + 5}-43Z`, '#6b6656', '')
  path(c, `M${lean}-51L1-39-5-30-5-24-11-16-18-9-23-8-31-5-24-11-19-19-13-23-11-31-8-31Z`, '#f4ddaa', '')
  path(c, `M${lean}-51L${lean + 5}-43 10-39 13-31 17-30 20-22 13-26 6-35 6-29 1-36-4-30-3-35-9-32-14-28-8-36Z`, snow ? '#fff7dc' : '#e6cc98', '')
  path(c, `M${lean}-51L${lean + 4}-43 8-39 12-32 6-36 4-35Z`, '#968b78', '')
  path(c, 'M-7-33l-4 9-5 4-6 10-6 3M-5-27l-3 6-3 3-4 7M-2-25l-5 10 5-5 1 4M-20-20l-7 12M-34-4l6-3M29-8l10 4', '', '#64523e')
  for (let i = 0; i < 13; i++) {
    const x = 1 + random() * 20
    const y = -29 + x * .87 + random() * 6
    path(c, `M${x} ${y}l${3 + random() * 6} ${4 + random() * 6}`, '', i % 4 ? '#423c35' : '#ead4a6', .66)
  }
  path(c, 'M-24-2l8-5 6-1 3-4M-15-3l7-1 3-3 8-1 5 3 6 1M-42 2l12-3M-9 0l6-2 6 1M23-2l12 2M29 2l10 1M-17 2l-5 1', '', '#72583a')
}

function cottage(c: Brush, roof: string, tower: boolean, battlement = false) {
  const h = tower ? 16 : 8
  path(c, `M-5 0V-${h}h10V0Z`, '#ffe6ad')
  path(c, `M0 0V-${h}h5V0Z`, '#92704e', '')
  if (battlement) {
    path(c, 'M-5-13L-6-18h3v2h2v-2h2v2h2v-2h3l-1 5Z', '#e3cca0')
  } else if (tower) {
    path(c, 'M-6-15L0-29 6-15Z', roof)
    path(c, 'M0-27L5-15H1Z', '#452e2c', '')
    path(c, 'M-3-18L-1-23', '', '#fad793')
  } else {
    path(c, 'M-6-7l3-6h6l4 6Z', roof)
    path(c, 'M-6-7l3-6 3 6Z', '#f8db93')
  }
  path(c, 'M-3 0v-4h2v4M2-4v-1', '#473828')
  if (tower) path(c, 'M-2-12v3M2-11v2M-4-7h9', '', ink, 1.2)
}

export function hasTown(place: WorldMapLocation) {
  return ['port', 'town', 'city', 'capital', 'fortress', 'village'].includes(place.kind)
}

// Условная панорама поселения. Тот же рисунок появляется в путеводителе.
export function settlement(c: Brush, place: WorldMapLocation, center = false) {
  const random = randomFor(place.name + place.kind)
  const fort = place.kind === 'fortress'
  const port = !center && isPort(place)
  const village = place.kind === 'village'
  const city = place.kind === 'city' || place.kind === 'capital'
  const roof = fort ? '#54626a' : ['#a44228', '#b95b32', '#6b5650'][Math.floor(random() * 3)]
  oval(c, 0, -4, 33, 6, '#48382773')
  path(c, 'M-37-4l8-5 5 1 4-3 7 1 12-6 10 5 7-1 4 2 6-1 12 7-9 4-32 2-24-2Z', '#bda36d', '#644931')
  if (port) {
    path(c, 'M-37-1h28m-33 3h22m32-2h26m-17 3h7', '', '#254c55', 1.3)
    path(c, 'M-33-4v-26M-33-27q-11 10-8 19l8-2ZM-31-22l6 12-6 1Z', ivory)
    path(c, 'M-43-6l3 4h13l6-5Z', '#805033')
  }
  if (village) for (const side of [-1, 1]) {
    c.save()
    c.translate(side * 22, -6)
    c.scale(1.18, 1.18)
    tree(c, random, true)
    c.restore()
  }
  const towers = village ? 0 : city || fort ? 3 : 1
  for (let i = 0; i < towers; i++) {
    c.save()
    c.translate(i ? (i === 1 ? -13 : 13) : -2, i ? -12 : -16)
    const s = .88 + random() * .28 + (i ? 0 : .18)
    c.scale(s, s)
    cottage(c, roof, true, fort && i > 0)
    if (!i && (fort || city)) path(c, 'M0-29v-8l10 2-10 3Z', '#a72622')
    c.restore()
  }
  for (let row = 0; row < 2; row++) {
    const count = village ? 4 : city ? 7 : 5
    for (let i = 0; i < count; i++) {
      const t = i - (count - 1) / 2
      c.save()
      c.translate(t * 9 + random() * 4 - 2, -11 + row * 7 + random() * 2)
      const scale = .68 + random() * .42
      c.scale(scale, scale)
      cottage(c, i % 3 ? roof : '#99502d', false)
      c.restore()
    }
  }
  if (fort || city) {
    path(c, 'M-30-10Q0-5 30-10L29-3Q0 3-29-3Z', '#e6ca94')
    path(c, 'M-25-6l5 1m5 1h4m21-1h7m3-2h4', '', '#896448')
    for (const x of [-27, 0, 27]) {
      c.save()
      c.translate(x, x ? -2 : 0)
      c.scale(.81, .76)
      cottage(c, roof, true, true)
      c.restore()
    }
  }
  path(c, 'M-36 1l8 1M-23 3h13M10 2l16-1M30 0l8-2', '', ink)
}

export function landmark(c: Brush, place: WorldMapLocation) {
  if (place.kind === 'wilds') return
  oval(c, 0, -3, 21, 4, '#58472e77')
  if (/монастыр|собор|храм/iu.test(place.name)) {
    path(c, 'M-29-3L-23-8-20-15-13-15-7-19 18-15 24-8 30-3Z', '#968260')
    path(c, 'M-20-10h39L15-20H-15Z', '#934d3d')
    path(c, 'M-18-10h35v6h-35Z', '#f9dfae')
    c.translate(0, -6)
    c.scale(1.45, 1.45)
    cottage(c, '#5b6969', true)
    path(c, 'M0-29v-7m-2 2h4')
  } else if (place.kind === 'dungeon' && !/башн/iu.test(place.name)) {
    path(c, 'M-24-3L-16-10-11-21-6-20-3-27 4-24 13-20 15-13 21-8 24-2Z', '#a2997b')
    path(c, 'M-10-3L-7-13-2-17 4-17 9-8 10-3Z', '#342b26')
    path(c, 'M-17-7l8-12-1 6 6-9M4-21l8 8M9-20l3 4', '', ivory)
  } else if (place.kind === 'ruin' || /башн/iu.test(place.name)) {
    path(c, 'M-15-3L-14-27-9-31-8-27-4-29-3-17 3-14 3-8 9-9 9-20 13-16 17-17 18-3Z', '#d9bb8d')
    path(c, 'M-8-27l4-1 1 13 5 2v10h-9ZM12-13l4-2v12h-4Z', '#6d5640', '')
    path(c, 'M-12-22v4M-11-8v4M-6-20l3-2M11-10h3M-18-4h3M2-6h4', '', ink, 1.6)
  } else {
    path(c, 'M-16-3l2-7h27l4 7ZM-7-10l3-25 5-5 5 5 2 25Z', '#d5b684')
    path(c, 'M1-39l5 5 2 24h-8Z', '#6c6250')
    path(c, 'M-5-11l2-22M-10-8h8', '', ivory, 1.5)
  }
}

function paintGround(c: Brush, world: Landscape, sample: ReturnType<typeof relief>) {
  const { width, height } = world
  const random = randomFor(world.name + ':paper')
  const sheet = document.createElement('canvas')
  sheet.width = width
  sheet.height = height
  const brush = sheet.getContext('2d')!
  const image = brush.createImageData(width, height)
  const pixels = image.data
  let i = 0
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const { shore, wood, rock, wet, barren, waste, snow, tone } = sample(x, y)
    const grain = (random() - .5) * 21 + tone * 23
    let r, g, b
    if (shore > 0) {
      const shoal = Math.exp(-shore / 35)
      const foam = shore < 2 ? -62 : shore < 5 ? 66
        : (shore < 14 || shore > 20 && shore < 25 || shore > 33 && shore < 37) ? 22 : 0
      r = 62 + 79 * shoal + foam
      g = 120 + 60 * shoal + foam
      b = 131 + 45 * shoal + foam
    } else {
      const trees = clamp(wood * 1.4)
      const shoreLine = shore > -2 ? -66 : shore > -7 ? 16 : 0
      r = 237 - trees * 87 - rock * 57 - wet * 90 - waste * 31 + shoreLine
      g = 211 - trees * 42 - rock * 45 - wet * 27 - barren * 24 - waste * 67 + shoreLine
      b = 148 - trees * 44 - rock * 14 - barren * 49 - waste * 49 + snow * 76 + shoreLine
    }
    pixels[i++] = r + grain
    pixels[i++] = g + grain
    pixels[i++] = b + grain
    pixels[i++] = 255
  }
  brush.putImageData(image, 0, 0)
  c.drawImage(sheet, 0, 0)
}

export function paintWorld(c: Brush, world: Landscape) {
  const sample = relief(world)
  const { name, width, height } = world
  const random = randomFor(name + ':etching')
  c.lineCap = c.lineJoin = 'round'
  paintGround(c, world, sample)
  for (let i = 0; i < width * height / 255; i++) {
    const x = random() * width, y = random() * height
    const { shore, wet, tone, rock, wood, barren, clear } = sample(x, y)
    c.save()
    c.translate(x, y)
    const size = .55 + random() * .8
    c.scale(size, size)
    if (shore > 9 && random() < .61) {
      path(c, 'M-6 0q3-3 6 0t6 0m-9 3h4', '', random() > .5 ? '#ecf6d05c' : '#24536470', .72)
    } else if (clear < .45 && shore < -2) {
      if (wet > .38 && random() < .33) path(c, 'M-8 0h6l-3-4m4 3v-6m1 6 2-4m-1 5h8m-14 2h8', '', '#355746ae', .8)
      else if (barren > .3 || tone < -.5 || rock > .25 && random() > .68) {
        path(c, 'M-14 1Q0-7 8-2l9 2M-1-2l-5 4m9-4-4 4m7-3-3 3', '', '#7c592e5a', .72)
      } else if (wood < .41) path(c, 'M-3 0h2l-2-2M0 0l1-3M2 0h3', '', '#6c573378', .7)
    }
    c.restore()
  }
  const marks: { x: number; y: number; size: number; peak: boolean }[] = []
  for (let y = 0; y < height; y += 6) for (let x = 0; x < width; x += 7) {
    const px = x + random() * 7, py = y + random() * 6
    const m = sample(px, py)
    if (m.shore > -2 || m.clear > .32 || m.wood < .39 || random() > m.wood * 1.22) continue
    marks.push({ x: px, y: py, size: .44 + random() * .55 + m.wood * .28, peak: false })
  }
  const ridges = [
    ...world.regions.filter(r => r.biome === 'mountains' || r.biome === 'tundra'),
    ...world.places.filter(p => isHighland(p.name)).map(p => ({ x: p.x, y: p.y, radius: 95 })),
  ]
  for (const region of ridges) {
    const direction = random() > .5 ? 1 : -1
    const r = region.radius
    for (let i = 0; i < r * .63; i++) {
      const d = (random() * 2 - 1) * r * 1.23
      const offset = (random() + random() - 1) * r * .58
      const x = region.x + d
      const y = region.y + offset + direction * (d * .48 + 28 * Math.sin(d / 48))
      if (x < 0 || y < 0 || x >= width || y >= height) continue
      const m = sample(x, y)
      if (m.shore > -8 || m.clear > .26 || sample(x, Math.max(0, y - 25)).clear > .54) continue
      const size = .26 + (.5 + random() * .78) * clamp(1 - Math.abs(offset) / (r * .55))
      marks.push({ x, y, size, peak: true })
    }
  }
  marks.sort((a, b) => a.y - b.y)
  for (const mark of marks) {
    c.save()
    c.translate(mark.x, mark.y)
    c.scale(mark.size * (.8 + random() * .42), mark.size)
    if (mark.peak) summit(c, random, mark.size > .81)
    else tree(c, random, random() < .58 + Math.cos(mark.x / 47) * .32)
    c.restore()
  }
}

// Панорама в путеводителе — иллюстрация известного поселения.
// Кварталы не имеют имён или интерактивных целей.
export function paintTown(c: Brush, place: WorldMapLocation, biome: WorldMapRegion['biome']) {
  const port = isPort(place)
  const village = place.kind === 'village'
  const fort = place.kind === 'fortress'
  const random = randomFor(place.name + ':view')
  const cx = port ? 143 : 180, cy = 105
  const region = { id: place.regionId, name: place.name, x: 30, y: 27, radius: 105, biome }
  paintWorld(c, {
    name: place.name, width: 360, height: 190,
    places: [], roads: [],
    regions: biome === 'coast' || biome === 'marsh' ? [] : [region],
  })
  if (port) {
    const shore = 'M283 0L295 5 282 10 291 27 271 32 279 39 273 46 278 71 256 84 268 88 258 104 271 132 262 142 288 160 282 171 309 190H360V0Z'
    const sea = c.createLinearGradient(255, 0, 360, 0)
    sea.addColorStop(0, '#9ac2b2')
    sea.addColorStop(1, '#447984')
    c.fillStyle = sea
    c.fill(new Path2D(shore))
    path(c, shore, '', '#695435', 1.5)
    for (let i = 0; i < 80; i++) {
      const x = 297 + random() * 65, y = random() * 190
      path(c, `M${x} ${y}q2-2 5 0t6 0`, '', i % 3 ? '#d2e7cbab' : '#2d576088', .6)
    }
    for (const y of [65, 92, 111, 121]) {
      path(c, `M248 ${y}h${36 + random() * 30}`, '', ink, 5)
      path(c, `M248 ${y - 1}h38`, '', '#d7ad6c', 2)
    }
    for (const [x, y] of [[295, 101], [333, 49], [305, 155]]) {
      c.save()
      c.translate(x, y)
      path(c, 'M-14-4l6 6h15l8-6Z', '#824f30')
      path(c, 'M-2-4v-25M-3-25Q-12-19-11-6l8-1ZM0-23Q9-19 10-7H0Z', ivory)
      path(c, 'M-2-29l8 2-8 2Z', '#ac3622')
      c.restore()
    }
  }
  const walled = fort || place.kind === 'capital' || place.kind === 'city'
  const rx = port ? 106 : village ? 88 : 124
  const ring = Array.from({ length: 16 }, (_, i) => {
    const angle = Math.PI * i / 8
    return { x: cx + (rx + random() * 16) * Math.cos(angle), y: cy + (57 + random() * 13) * Math.sin(angle) }
  })
  const stone = 'M' + ring.map(p => p.x + ' ' + p.y).join('L') + 'Z'
  path(c, stone, village ? '#bdba72cf' : '#cdac6d', '#937448', 1)
  c.save()
  c.clip(new Path2D(stone))
  for (let i = 0; i < 160; i++) {
    const x = cx + (random() - .5) * 2.2 * rx, y = cy + (random() - .5) * 137
    oval(c, x, y, random() * 14, random() * 5, i % 2 ? '#8552222c' : '#f8e5a84c')
  }
  const angle = random() * 1.5
  const street = (d: string, width: number) => {
    path(c, d, '', '#885d3aa8', width + 1.4)
    path(c, d, '', '#f8df9c', width)
  }
  for (let i = 0; i < 4; i++) {
    const a = angle + i * Math.PI / 2
    const x = Math.cos(a) * rx, y = Math.sin(a) * 57
    street(`M${cx} ${cy}q${x * .65 + random() * 28 - 14} ${y * .65 + random() * 14 - 7} ${x * 1.35} ${y * 1.35}`, 5)
  }
  const road = ring.map(p => (cx + (p.x - cx) * .63) + ' ' + (cy + (p.y - cy) * .63))
  street('M' + road.join('L') + 'Z', 3.2)
  oval(c, cx, cy, 36, 16, '#ebcc8d')
  c.restore()
  if (walled) {
    path(c, stone, '', '#5e4935', 9)
    path(c, stone, '', '#e7cc9d', 5)
    for (const { x, y } of ring) {
      c.save()
      c.translate(x, y + 3)
      c.scale(.75, .75)
      cottage(c, '#7b4630', true, true)
      c.restore()
    }
  }
  const roofs = ['#a95035', '#cd7640', '#6c6555', '#953c2d']
  const rows = []
  for (let layer = 1; layer <= 4; layer++) {
    const total = (village ? 6 : 12) * layer
    for (let i = 0; i < total; i++) {
      const a = i * Math.PI * 2 / total + angle
      if (Math.abs(Math.sin((a - angle) * 2)) < .17 || random() < .08) continue
      const x = cx + (layer * rx * .212 + random() * 8) * Math.cos(a) + random() * 7 - 3
      const y = cy + (layer * 12.5 + random() * 5) * Math.sin(a) + random() * 4 - 2
      if (Math.abs(x - cx) > 24 || Math.abs(y - cy) > 13) rows.push({ x, y, central: false })
    }
  }
  rows.push({ x: cx, y: cy + 6, central: true })
  rows.sort((a, b) => a.y - b.y)
  for (const row of rows) {
    c.save()
    c.translate(row.x, row.y)
    const size = row.central ? .98 : .72 + random() * .42
    c.scale(size, size)
    if (row.central) settlement(c, place, true)
    else if (random() < (village ? .35 : .13)) tree(c, random, random() > .5)
    else cottage(c, roofs[Math.floor(random() * 4)], random() > .95)
    c.restore()
  }
}
