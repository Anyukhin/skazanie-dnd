import * as THREE from 'three'
import { paving, workshop, type Workshop } from './court-masonry'
import { addHarbour } from './court-harbour'

type Block = (xMin: number, zMin: number, xMax: number, zMax: number, height: number) => void
const oak = '#6e412b', timber = '#45292a', brass = '#dda94e', iron = '#342e39'
const chalk = '#e0cfac', slate = '#3a5466', red = '#ab4736'
const stone = ['#b2a292', '#978c85', '#bcaa94', '#9f9081', '#ada196']

function lantern(w: Workshop, x: number, y: number, z: number) {
  w.light(x, y, z, .16, .26, .16, '#ffdc88')
  for (const s of [-1, 1]) {
    w.box(x, y + s * .14, z, .22, .04, .22, iron)
    for (const t of [-1, 1]) w.box(x + s * .08, y, z + t * .08, .02, .26, .02, iron)
  }
  w.cone(x, y + .22, z, .17, .15, .17, iron)
  w.ball(x, y + .29, z, .045, .045, .045, brass)
}

function flowers(w: Workshop, x: number, y: number, z: number, length: number, color: string) {
  w.box(x, y, z, length, .17, .26, oak)
  w.box(x, y + .08, z, length + .05, .035, .29, timber)
  for (let i = 0; i < length * 18; i++) {
    const u = x + w.random() * length - length / 2, h = y + .11 + w.random() * .1
    w.ball(u, h, z + .08, .09, .11, .13, i % 2 ? '#718438' : '#40593a', w.random())
    w.ball(u, h + .07, z + .15, .05, .05, .05, i % 4 ? color : '#fff1c1')
  }
}

function windowBay(w: Workshop, x: number, y: number, z: number, shutters: string, garden: boolean) {
  w.box(x, y, z, .98, 1.16, .1, timber)
  w.box(x, y, z + .055, .81, 1.01, .02, '#273745')
  for (const s of [-1, 1]) {
    for (let i = -1; i <= 1; i++) {
      w.box(x + s * .194, y + i * .319, z + .074, .342, .282, .024,
        garden && i <= 0 ? '#e5a159' : ['#435463', '#607581', '#8198a0'][i + 1])
    }
    const a = x + s * .65
    for (const j of [-1, 0, 1]) w.box(a + j * .097, y, z + .05, .09, 1, .07, shutters)
    for (const t of [-1, 1]) w.box(a, y + .34 * t, z + .09, .31, .064, .035, timber)
  }
  w.box(x, y - .59, z + .02, 1.14, .09, .35, chalk)
  w.box(x, y + .58, z + .03, 1.12, .09, .27, oak)
  if (garden) flowers(w, x, y - .47, z + .22, .94, '#eb6674')
}

function townhouse(w: Workshop, span: number, eave: number, plaster: string, roof: string, shutters: string, entry?: number) {
  const { box, beam, random } = w
  const side = span / 2
  box(0, eave / 2, -2.05, span, eave, 4.1, plaster)
  box(0, (eave + 2.19) / 2, -.8, span, eave - 2.19, 2.04, plaster)
  for (let row = 0; row < 8; row++) {
    const n = Math.round(span / .57) + (row % 2)
    for (let i = 0; i < n; i++) box((i + .5) * span / n - side, .129 + row * .267, -.032,
      span / n - .009, .257, .15 + random() * .025, stone[Math.floor(random() * stone.length)])
  }
  for (const y of [.12, 2.09, 2.27, eave - .12]) box(0, y, 0, span + .04, .17, y > 2 ? .64 : .21, timber)
  for (const s of [-1, 1]) {
    const a = s * (side - .09)
    box(a, eave / 2, .07, .16, eave, .22, timber)
    box(a, eave / 2 + 1.1, .25, .16, eave - 2.2, .12, timber)
    box(s * side, 2.13, -1.96, .14, .19, 4.3, timber)
    for (const i of [0, 1]) {
      const x = s * (.13 + i * (side - .24))
      beam(x, 1.66, .05, x, 2.08, .31, .1, oak)
      beam(x, eave - .22, .26, x + s * (i ? -.5 : .5), eave - .79, .26, .092, oak)
    }
    windowBay(w, s * side / 2, (eave + 2.21) / 2, .25, shutters, s === 1)
  }
  box(0, eave / 2 + 1.1, .25, .14, eave - 2.2, .14, timber)
  const door = entry ?? -side * .46
  box(door, .88, .068, 1.13, 1.76, .13, timber)
  for (let i = -3; i <= 3; i++) box(door + .133 * i, .811, .15, .124, 1.61, .06, oak)
  for (const y of [.27, 1.3]) box(door, y, .19, .9, .054, .022, iron)
  box(door, .045, .19, 1.27, .09, .45, chalk)
  w.ball(door + .29, .72, .21, .043, .043, .043, brass)
  windowBay(w, side * .41, 1.12, .092, shutters, true)
  box(door - .72, 1.8, .26, .065, .065, .46, iron)
  lantern(w, door - .72, 1.51, .42)
  // Два ската из перекрывающихся рядов черепицы. Конёк слегка
  // выступает за оба фронтона, по торцам идут наклонные балки.
  const pitch = .616, slope = .708
  for (const s of [-1, 1]) {
    for (let i = 0; i < 10; i++) {
      const depth = 2.5 - i * .26, n = Math.ceil(span / .34) + i % 2
      const step = (span + .48) / n
      for (let j = 0; j < n; j++) box((j + .5 - n / 2) * step, eave + 1.75 - depth * slope + random() * .018,
        -2 + s * depth, step - .005, .102, .375, j % 4 ? roof : new THREE.Color(roof).multiplyScalar(.82).getStyle(), 0, 0, s * pitch)
    }
    for (let i = 0; i < 10; i++) box(s * (side - .05), eave + i * .164, -2, .1, .18, 4.18 - i * .41, plaster)
    for (const t of [-1, 1]) beam(s * side, eave + 1.75, -2, s * side, eave - .08, -2 + t * 2.63, .18, timber)
  }
  box(0, eave + 1.78, -2, span + .6, .16, .18, roof)
  box(side * .5, eave + 1.37, -1.42, .48, 1.7, .52, '#968474')
  box(side * .5, eave + 2.2, -1.42, .59, .15, .62, '#63433b')
}

function market(w: Workshop, block: Block) {
  // Прилавок оставляет место продавцу между лотками и стеной дома.
  const { box, beam, ball, round, random } = w
  block(16.02, 20.48, 18.2, 24.12, 2.45)
  for (const z of [20.55, 24.05]) {
    box(16.12, 1.0, z, .09, 2, .09, oak)
    ball(16.12, 2.06, z, .08, .13, .08, brass)
    beam(16.12, 1.53, z, 16.56, 2.06, z, .06, timber)
  }
  box(16.12, 1.94, 22.3, .11, .11, 3.68, timber)
  for (let i = 0; i < 15; i++) {
    const z = 20.55 + .25 * i, tint = i % 2 ? '#f8db98' : '#a12739'
    box(17.06, 2.21, z, 2.29, .052, .251, tint, .215)
    box(15.96, 1.89, z, .04, .18, .251, tint)
    ball(15.96, 1.8, z, .027, .09, .137, tint)
  }
  box(16.29, .32, 22.3, .48, .64, 3.44, timber)
  for (let i = 0; i < 19; i++) box(16.04, .32, 20.68 + i * .18, .04, .61, .17, oak)
  for (const y of [.08, .61]) box(16.27, y, 22.3, .61, .085, 3.53, '#ae7341')
  for (let i = 0; i < 6; i++) {
    const z = 20.91 + .556 * i
    box(16.26, .7, z, .52, .13, .53, '#9a5c35')
    for (let j = 0; j < 16; j++) {
      const x = 16.11 + .106 * (j % 4), h = .788 + .021 * random(), v = z - .166 + Math.floor(j / 4) * .106
      if (i % 3 === 0) {
        if (j % 2) continue
        const hue = i ? '#306158' : '#81324c'
        ball(x, .84, v, .077, .105, .069, hue)
        round(x, .937, v, .033, .101, .033, hue)
        round(x, .98, v, .042, .027, .042, brass)
      } else {
        const fruit = ['', '#ebae35', '#cd3b25', '', '#a6b442', '#563964'][i]
        ball(x, h, v, .056, .054, .055, fruit, j)
        if (j % 3 === 1) ball(x + .012, h + .048, v, .023, .008, .016, '#477732', .55)
      }
    }
  }
  lantern(w, 16.11, 1.45, 20.39)
  lantern(w, 16.11, 1.45, 24.21)
}

function tree(w: Workshop, block: Block, x: number, z: number, h: number, autumn: boolean) {
  const { round, beam, ball, random } = w
  block(x - .53, z - .53, x + .53, z + .53, .42)
  block(x - .15, z - .15, x + .15, z + .15, h)
  round(x, .17, z, .57, .34, .57, '#8a7a69')
  round(x, .32, z, .63, .1, .63, chalk)
  round(x, .38, z, .53, .05, .53, '#55402e')
  round(x, h * .33, z, .116, h * .66, .116, timber)
  const colors = autumn ? ['#a54420', '#db6727', '#dd892b', '#edb846'] : ['#2d523e', '#4e773c', '#78943d', '#a4b64d']
  for (let i = 0; i < 9; i++) {
    const u = x + .87 * Math.sin(i * 2.39), v = z + .87 * Math.cos(i * 2.39), y = h * (.55 + .032 * i)
    beam(x, y * .69, z, u, y, v, .09, oak)
    for (let j = 0; j < 13; j++) {
      const r = random() * .64, a = random() * Math.PI * 2, shade = Math.floor(random() * 4)
      const size = .19 + random() * .32
      ball(u + r * Math.cos(a), y + shade * .145, v + r * Math.sin(a), size, .84 * size, size, colors[shade], a, a)
    }
    ball(x + random() - .5, h - random() * .6, z + random() - .5, .61, .56, .64, colors[2 + i % 2], i)
    for (let j = 0; j < 4; j++) ball(x + random() * 3 - 1.5, .005, z + random() * 3 - 1.5, .058, .006, .023, colors[j], 0, i + j)
  }
}

function fountain(w: Workshop, block: Block) {
  const { round, ball, flare, beam } = w
  w.frame(8.65, 23.48)
  block(7.5, 22.33, 9.8, 24.63, .53)
  block(8.23, 23.06, 9.07, 23.9, 1.84)
  round(0, .055, 0, 1.31, .11, 1.31, '#85796c')
  round(0, .24, 0, 1.14, .32, 1.14, '#bda682')
  round(0, .394, 0, 1.2, .108, 1.2, chalk)
  round(0, .45, 0, 1.054, .017, 1.054, '#387f88')
  round(0, .76, 0, .171, .72, .171, chalk)
  flare(0, 1.055, 0, .43, .22, .43, '#a68559')
  round(0, 1.15, 0, .45, .061, .45, chalk)
  round(0, 1.31, 0, .104, .31, .104, '#957040')
  ball(0, 1.61, 0, .192, .249, .192, brass)
  for (let i = 0; i < 8; i++) {
    const x = Math.sin(i * Math.PI / 4), z = Math.cos(i * Math.PI / 4)
    for (let j = 0; j < 7; j++) {
      const r = .432 + .057 * j, h = 1.15 - .0142 * j * j
      beam(r * x, h, r * z, (r + .057) * x, h - .0142 * (2 * j + 1), (r + .057) * z, .022, '#94dde4')
    }
    ball(x * .827, .46, z * .827, .107, .037, .103, '#b3e4dc')
  }
  w.frame()
}

export function addCourt(scene: THREE.Scene, block: Block): void {
  let seed = 498
  const random = () => (seed = Math.imul(seed, 1664525) + 1013904223 >>> 0) / 4294967296
  const group = new THREE.Group()
  group.name = 'stormberg-court'
  scene.add(group)
  const shade = paving(group, random)
  const w = workshop(group, random)
  const { box, round, cone } = w
  function house(s: number, x: number, from: number, to: number, eave: number, plaster: string, roof: string, shutters: string, entry?: number) {
    w.frame(x, (from + to) / 2, s * Math.PI / 2)
    townhouse(w, to - from, eave, plaster, roof, shutters, entry)
    shade(x, (from + to) / 2, 1.28, (to - from) * .75)
    block(s > 0 ? x - 4.1 : x - .24, from, s > 0 ? x + .24 : x + 4.1, to, eave)
  }
  // Конёк выступает на 0,30 клетки. Даже с ним между первой крышей и
  // выступающей кладкой (z=17,12) остаётся 0,55 клетки открытого неба.
  house(1, 5.87, 17.97, 21.51, 4.8, '#ebbf88', red, '#2b645a', -.485)
  house(1, 4.54, 21.51, 26.55, 4.18, '#e1d7bc', slate, '#8e3b2a')
  house(1, 5.34, 26.55, 31.52, 4.6, '#dba876', red, '#31656b')
  house(-1, 18.16, 17.97, 21.16, 4.28, '#d9bb8f', red, '#31656b')
  house(-1, 18.16, 21.16, 24.36, 4.84, '#efca92', slate, '#91382e')
  house(-1, 19.34, 24.36, 28.41, 4.34, '#d6ddd0', '#774130', '#426b5f')
  house(-1, 18.58, 28.41, 32.97, 4.7, '#daa16c', slate, '#81412f')
  w.frame()
  // На севере крылья замка примыкают к тамбуру. Между x=9 и x=15
  // проход, стены и коллизии даёт сама карта галереи.
  for (const s of [-1, 1]) {
    const x = 12 + s * 5.6
    // Калитки замыкают переулки по бокам замка. За ними сохраняется
    // видимый просвет между фронтонами домов и крепостной стеной.
    const side = s < 0 ? 5.64 : 18.37
    block(side - .093, 17.065, side + .093, 17.99, 1.94)
    for (let j = 0; j < 8; j++) box(side, .927, 17.115 + j * .117, .11, 1.851, .111, j % 3 ? oak : timber)
    for (const h of [.26, 1.49, 1.87]) box(side, h, 17.536, .171, .095, .939, iron)
    for (const z of [17.151, 17.91]) box(side, .963, z, .215, 1.926, .149, timber)
    block(x - 2.6, 16.35, x + 2.6, 17.12, 5)
    box(x, 2.29, 16.65, 5.2, 4.58, .69, '#a28c78')
    for (let i = 0; i < 16; i++) {
      const n = 7 + i % 2, d = 5.2 / n
      for (let j = 0; j < n; j++) box(x + (j - (n - 1) / 2) * d, .139 + .28 * i, 17,
        d - .01, .265, .17, stone[Math.floor(random() * stone.length)])
    }
    for (let j = -3; j <= 3; j++) box(x + j * .74, 4.74, 16.83, .39, .38, .56, chalk)
    const a = 12 + s * 4.08
    round(a, 2.8, 16.55, 1, 5.6, 1, '#a89888')
    block(a - .91, 16.1, a + .91, 17.54, 6)
    for (const h of [.31, 2.8, 5.38, 5.6]) round(a, h, 16.55, 1.066, .17, 1.066, chalk)
    cone(a, 6.72, 16.55, 1.25, 2.39, 1.25, slate)
    round(a, 7.98, 16.55, .028, 1.17, .028, brass)
    box(a + .45, 8.29, 16.55, .9, .39, .025, red)
    for (const y of [1.73, 4.07]) box(a, y, 17.536, .13, .78, .034, iron)
  }
  box(12, 3.52, 16.55, 6.6, .35, 1.11, '#9e8671')
  for (let j = -4; j <= 4; j++) box(12 + .73 * j, 3.87, 16.71, .38, .37, .7, chalk)
  // Короной и волнами повторяем мотив витражей галереи.
  for (const x of [10.47, 13.53]) {
    lantern(w, x, 1.8, 17.28)
    box(x, 2.1, 17.19, .053, .059, .32, iron)
  }
  for (const x of [9.97, 14.03]) {
    box(x, 2.06, 17.15, .55, 1.68, .06, '#941e33')
    box(x, 2.87, 17.18, .72, .052, .09, brass)
    for (const s of [-1, 1]) {
      box(x + s * .23, 2.06, 17.19, .018, 1.67, .025, brass)
      w.beam(x, 1.32, 17.21, x + s * .24, 1.47, 17.21, .03, brass)
    }
    box(x, 2.18, 17.2, .219, .219, .023, brass, Math.PI / 4)
    box(x, 2.18, 17.22, .14, .14, .023, '#293e58', Math.PI / 4)
  }
  round(12, 2.55, 17.14, .42, .11, .42, brass, 0, 0, Math.PI / 2)
  round(12, 2.55, 17.2, .381, .036, .381, '#27344b', 0, 0, Math.PI / 2)
  for (const s of [-1, 1]) {
    w.beam(12, 2.73, 17.24, 12 + s * .089, 2.56, 17.24, .063, brass)
    w.beam(12 + s * .09, 2.56, 17.24, 12 + s * .224, 2.67, 17.24, .063, brass)
    w.beam(12 + s * .16, 2.49, 17.24, 12 + s * .224, 2.67, 17.24, .052, brass)
  }
  box(12, 2.5, 17.24, .344, .103, .052, brass)
  for (const y of [2.4, 2.34]) box(12, y, 17.24, .328, .023, .044, brass)

  block(3, 30.7, 21, 31.2, .593)
  box(12, .195, 30.97, 15, .39, .46, '#968579')
  for (let i = 0; i < 21; i++) {
    box(5 + i * .7, .517, 30.97, .693, .13, .55, i % 3 ? chalk : '#cbbd9d')
    box(5 + i * .7, .427, 30.97, .693, .058, .52, '#a79173')
  }
  for (let i = 0; i < 20; i++) {
    box(5.35 + i * .7, .202, 30.94, .68, .404, .48, stone[i % stone.length])
    if (i % 4 !== 1) continue
    const x = 5.35 + i * .7 + (i === 9 ? 1.77 : 0)
    box(x, .425, 30.87, .419, .85, .58, '#a79787')
    box(x, .861, 30.87, .478, .104, .641, chalk)
    box(x, .765, 30.87, .464, .057, .601, '#bea984')
    block(x - .24, 30.56, x + .24, 31.17, .918)
  }
  market(w, block)
  tree(w, block, 6.55, 25.69, 3.91, true)
  tree(w, block, 16.31, 28.12, 4.42, false)
  tree(w, block, 7.7, 18.37, 3.64, false)
  fountain(w, block)
  for (const [x, z] of [[9.86, 20.01], [14.5, 27.1], [7, 29.8]]) {
    round(x, 1.07, z, .044, 2.14, .044, iron)
    round(x, .19, z, .121, .38, .121, iron)
    for (const h of [.33, 1.65, 2.01]) round(x, h, z, .075, .063, .075, brass)
    lantern(w, x, 2.2, z)
    block(x - .11, z - .11, x + .11, z + .11, 2.46)
    shade(x, z, .34, .34)
  }
  shade(12, 30.95, 10, .63)
  shade(12, 16.9, 8.6, .9)
  shade(8.65, 23.48, 1.78, 1.78)
  shade(16.25, 22.3, .9, 2.43)
  for (const [x, z] of [[6.55, 25.69], [16.31, 28.12], [7.7, 18.37]]) shade(x, z, .97, .97)
  // Запас припасов у лавки.
  for (const [x, z] of [[17.1, 24.62], [17.71, 24.76], [17.59, 25.35], [6.36, 21.24]]) {
    round(x, .35, z, .267, .7, .267, oak)
    for (const y of [.072, .34, .634]) round(x, y, z, .281, .046, .281, iron)
    round(x, .708, z, .24, .017, .24, '#bc8752')
    shade(x, z, .55, .55)
    block(x - .26, z - .26, x + .26, z + .26, .72)
  }
  w.finish()
  addHarbour(scene, group, random)
}
