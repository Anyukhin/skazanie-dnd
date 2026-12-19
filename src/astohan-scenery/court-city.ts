// Нижний город у столичной галереи. Координаты в клетках галереи, северные фасады
// обращены к балюстраде. Все поверхности уходят в общую сетку гавани.
type Point = [number, number, number]
type Quad = (a: Point, b: Point, c: Point, d: Point, color: string) => void
type Drum = (x: number, z: number, y: number, h: number, low: number, top: number, tint: string) => void

export function city(quad: Quad, drum: Drum, random: () => number, sea: number) {
  const cream = '#ead3ac', trim = '#634231', shadow = '#293342', copper = '#437175'
  const roofs = ['#9b5039', '#b95e3d', '#a44832', '#774139', '#53707b', '#4b5e70', '#9d4c36']
  const walls = ['#dfc99e', '#e4b481', '#b9c9b5', '#efd9ab', '#cb8f69', '#e0cab1']
  function panel(x: number, y: number, z: number, width: number, height: number, color: string) {
    const a = x - width / 2, b = x + width / 2
    quad([a, y, z], [b, y, z], [b, y + height, z], [a, y + height, z], color)
  }
  function block(x: number, y: number, z: number, width: number, h: number, depth: number, top: string, front = top, side = front) {
    const l = x - width / 2, r = l + width, a = z - depth / 2, b = a + depth, t = y + h
    panel(x, y, a, width, h, front)
    for (const u of [l, r]) quad([u, y, a], [u, y, b], [u, t, b], [u, t, a], side)
    quad([l, t, a], [r, t, a], [r, t, b], [l, t, b], top)
  }
  function house(x: number, base: number, z: number, w: number, h: number, depth: number, close: boolean) {
    const plaster = walls[Math.floor(random() * walls.length)]
    const tile = roofs[Math.floor(random() * roofs.length)]
    const top = base + h, peak = top + w * (.32 + .26 * random()), span = w * .535
    const front = z - depth / 2, a = front - .091, b = z + depth / 2 + .09
    block(x, base, z, w, h, depth, plaster, plaster, '#957264')
    const horizontal = random() > .52
    if (horizontal) {
      quad([x - span, top, a], [x + span, top, a], [x + span, peak, z], [x - span, peak, z], tile)
      quad([x - span, top, b], [x + span, top, b], [x + span, peak, z], [x - span, peak, z], '#6c3930')
      block(x, peak, z, w * 1.074, .063, .113, '#ae7152')
      for (const t of [-1, 1]) {
        const u = x + t * w / 2
        quad([u, top, a], [u, top, b], [u, peak, z], [u, peak, z], '#855d4d')
      }
      if (close) for (let j = 1; j < 5; j++) {
        const v = a + (z - a) * j / 5
        block(x, top + (peak - top) * j / 5, v, w * 1.071, .024, .023, '#794437')
      }
    } else {
      for (const t of [-1, 1]) {
        const u = x + t * span
        quad([u, top, a], [u, top, b], [x, peak, b], [x, peak, a], t > 0 ? tile : '#63383a')
        quad([u, top, a], [x, top, a], [x, peak, a], [x, peak, a], plaster)
        quad([u, top, a - .019], [x, peak, a - .019], [x, peak - .106, a - .019], [u, top - .095, a - .019], trim)
      }
      panel(x, top, a - .013, .089, peak - top, trim)
      panel(x, top + .09, a - .015, .27, .293, shadow)
      block(x, peak, z, .103, .05, b - a, '#be8060')
    }
    const cx = x + .24 * w, cz = z + .185 * depth
    block(cx, top, cz, .202, peak - top + .312, .244, trim, '#b48f74', '#82594d')
    block(cx, peak + .312, cz, .268, .086, .291, '#e1c49b', '#a37559')
    panel(x, top - .11, front - .017, w + .073, .128, trim)
    for (let row = 0; row < Math.floor(h / 1.18); row++) {
      const y = top - .93 - 1.18 * row
      panel(x, y - .23, front - .025, w, .096, trim)
      for (let i = -1; i <= 1; i++) {
        const u = x + i * w * .31
        panel(u, y, front - .029, .34, .57, trim)
        panel(u, y + .048, front - .035, .249, .481, random() < .18 ? '#ffd588' : shadow)
        if (close) panel(u, y - .021, front - .044, .415, .072, '#ead3ad')
      }
    }
    if (close) for (const t of [-1, 1]) {
      panel(x + t * (w / 2 - .068), base, front - .043, .084, h, trim)
      panel(x + t * .158 * w, base, front - .044, .067, h, trim)
    }
    // Угловые дома обращены окнами и к каналу. Переплеты и ставни
    // находятся на той же сетке, что крыши и тени вдоль переулков.
    const u = x + (x < 12 ? 1 : -1) * (w / 2 + .02)
    for (let j = 0; j < Math.floor(h / 1.35); j++) {
      const y = top - 1.043 - 1.35 * j
      for (const t of [-1, 1]) {
        const v = z + t * depth * .233
        quad([u, y, v - .222], [u, y, v + .222], [u, y + .661, v + .222], [u, y + .661, v - .222], shadow)
        if (close) block(u, y - .055, v, .134, .066, .584, cream, trim)
      }
    }
  }

  // Две набережные и канал. Противоположный берег отнесён дальше,
  // оставляя просвет для парусов.
  const quay = sea + .62
  function tree(x: number, z: number, height: number, gold: boolean) {
    const r = .203 * height
    block(x - r * .476, quay + .012, z, 2.45 * r, .01, 1.53 * r, '#735f4a')
    block(x, quay, z, .114, height * .64, .117, trim)
    drum(x, z, quay + height * .382, height * .283, r * .447, r, gold ? '#874a24' : '#355741')
    drum(x, z, quay + height * .665, height * .25, r, .87 * r, gold ? '#e29539' : '#708744')
    drum(x, z, quay + height * .915, height * .219, .87 * r, 0, gold ? '#f3bd50' : '#94af56')
  }
  for (const side of [-1, 1]) {
    const x = 12 + side * 19.9
    block(x, sea - .1, 43.1, 34, .72, 23.8, '#b39573', '#76645b', '#7b6760')
    for (const [z, d] of [[34.98, 7.56], [47.705, 14.59]]) {
      block(12 + side * 2.935, quay, z, .155, .179, d, cream)
    }
    for (let row = 0; row < 6; row++) {
      const z = 34.55 + row * 3.405, base = quay + (5 - row) * .135
      block(x + side * 1.3, quay, z, 32, base - quay + .115, 3.38, '#b69b7f', '#776358')
      for (let col = 0; col < 10; col++) {
        if (col === 1 && row === 2 || row === 3 && col === 0 || col === 3 && row === 4) continue
        const u = 12 + side * (5.715 + col * 3.06 + random() * .481)
        const v = z + (random() - .5) * .771
        block(u - .314, base + .113, v - .165, 2.727, .011, 2.804, '#83695a')
        house(u, base + .105, v, 1.996 + random() * .574, 1.79 + random() * 1.955, 2.23 + random() * .37, row < 4)
      }
    }
    for (let i = 0; i < 21; i++) {
      const z = 33.35 + i * 1.01
      if (Math.abs(z - 39.57) < 1) continue
      block(12 + side * 2.839, sea, z, .172, .992, .144, cream, trim)
      if (i % 3 === 1) {
        const x = 12 + side * 3.632
        tree(x, z, 1.97 + .88 * random(), (side + i) % 4 === 0)
      }
      if (i % 4 === 0) {
        const x = 12 + side * 3.204
        block(x, quay, z, .071, 1.78, .074, trim)
        block(x, quay + 1.78, z, .176, .284, .166, cream, '#ffcb63')
        block(x, quay + 2.064, z, .249, .067, .224, shadow)
      }
    }
  }
  for (let i = 0; i < 29; i++) {
    const x = -30 + 3 * i
    const z = 64.5 + 2.16 * Math.cos(i * .811)
    block(x, sea, z, 3.005, .937, 6.26, '#91816c', '#786464')
    if (i % 6) house(x, sea + .936, z, 2.35, 2.63 + random() * 2.533, 2.516, false)
    if (i % 4 !== 1) tree(x + 1.31, z - 2.143, 1.785 + random() * 1.419, i % 3 === 0)
  }
  function tower(x: number, z: number, top: number, r: number, color: string) {
    drum(x, z, quay, top - quay, r, r * .916, '#d6c498')
    for (const y of [top - 1.744, top - .17]) drum(x, z, y, .155, r * 1.13, r * 1.131, '#9d7354')
    for (let i = -1; i <= 1; i++) {
      const u = x + r * i * .592, v = z - r * (i ? .737 : .965)
      panel(u, top - 1.39, v, .255 * r, .99, shadow)
    }
    drum(x, z, top, .496, r * 1.27, r * .84, color)
    drum(x, z, top + .496, 2.249 * r, r * .839, .03, color)
    const peak = top + .425 + r * 2.249
    drum(x, z, peak, .91, .048, .037, '#a77643')
    panel(x + .462, peak + .422, z, .917, .371, '#b23125')
  }
  tower(20.815, 41.36, .991, 1.153, '#36586a')
  tower(3.13, 41.36, 1.11, 1.035, '#88352a')
  for (const side of [-1, 1]) tower(12 + side * 5.85, 44.72, -.281, .771, copper)
  tower(25.413, 48.21, 2.91, 1.163, copper)
  tower(-1.85, 48.21, 2.41, .995, '#497383')
  // Свод арки и настил встречаются с набережной на обоих берегах.
  // В центральном пролёте проходит лодка со сложенной мачтой.
  const axis = 39.57
  for (let i = -16; i < 16; i++) {
    const u = i * .242, v = u + .242
    const underside = (d: number) => sea + 2.373 * Math.sqrt(Math.max(0, 1 - (d / 2.42) ** 2))
    const deck = (d: number) => quay + .016 + 2.187 * (1 - (d / 3.872) ** 2)
    const l = 12 + u, r = 12 + v, a = axis - .731, b = axis + .731
    const h = deck(u), k = deck(v), p = underside(u), q = underside(v)
    quad([l, h, a], [r, k, a], [r, k, b], [l, h, b], '#ceac81')
    quad([l, p, a], [r, q, a], [r, q, b], [l, p, b], '#523728')
    for (const z of [a, b]) {
      quad([l, p, z], [r, q, z], [r, k, z], [l, h, z], '#ab815c')
      quad([l, h, z], [r, k, z], [r, k + .319, z], [l, h + .319, z], cream)
      if (Math.abs(i) < 12) quad([l, p, z - .012], [r, q, z - .012], [r, q + .251, z - .012], [l, p + .251, z - .012], i % 2 ? '#eecca2' : '#d8b381')
      if (i % 4 === 0) block(l, h, z, .156, .474, .149, cream, '#9e7557')
    }
  }
  for (const z of [46.79, 53.9]) for (const t of [-1, 1]) {
    block(12 + t * 2.36, quay, z, 1.63, .102, 1.326, '#936340')
    for (const u of [-1, 1]) block(12 + t * 1.644, sea, z + u * .636, .124, 1.172, .125, '#714230')
  }
}
