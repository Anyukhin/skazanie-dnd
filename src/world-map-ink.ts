import type { WorldMapLocation } from './types'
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

function hasTown(place: WorldMapLocation) {
  return ['port', 'town', 'city', 'capital', 'fortress', 'village'].includes(place.kind)
}

// Миниатюра поселения на карте.
function settlement(c: Brush, place: WorldMapLocation) {
  const random = randomFor(place.name + place.kind)
  const fort = place.kind === 'fortress'
  const port = isPort(place)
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

function landmark(c: Brush, place: WorldMapLocation) {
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
  for (const place of world.places) {
    c.save()
    c.translate(place.x, place.y - 6)
    if (hasTown(place)) settlement(c, place)
    else landmark(c, place)
    c.restore()
  }
}
