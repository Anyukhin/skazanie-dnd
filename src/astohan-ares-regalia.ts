import * as THREE from 'three'
import { jewel, surface, weave, type Dress, type Fit } from './astohan-court-tailoring'

const TAU = Math.PI * 2
const gold = '#efc068', bronze = '#ab7134', shadow = '#35241c'
const steel = '#8d9193', blue = '#203b64', stone = '#2c82c2'

function coronet(head: Dress, trim: THREE.Material) {
  // Низкие зубцы между восемью лилиями, общий обод с подворотом изнутри.
  const band = weave(96, 8, (u, row) => {
    const a = (u - .5) * TAU
    const lobe = Math.max(0, 1 - Math.acos(Math.cos(8 * a)) / 2.45)
    const peak = lobe ** 1.6 * (.059 + .024 * Math.max(0, Math.cos(a)) ** 16)
    const top = 1.804 + peak
    const y = [1.759, top - .003, top, top - .009, 1.802, 1.79, 1.767, 1.762, 1.754][row]
    const rim = [.94, .94, 1.014, 1.014, 1, 1.035, 1, 1.038, 1.012][row] + Math.max(0, y - 1.8) * 1.37
    const color = [bronze, shadow, gold, gold, bronze, gold, bronze, gold, bronze][row]
    return [.098 * rim * Math.sin(a), y, -.014 + .109 * rim * Math.cos(a), new THREE.Color(color)]
  })
  const mounts = Array.from({ length: 16 }, (_, i) => {
    const a = TAU * i / 16, main = i % 2 === 0
    const size = i === 0 ? .022 : main ? .014 : .007
    const gem = (r: number, color: string, offset: number) => jewel(r, color).rotateY(a)
      .translate((.099 + offset) * Math.sin(a), main ? 1.799 : 1.781, -.014 + (.110 + offset) * Math.cos(a))
    return main ? [gem(size * 1.38, gold, .004), gem(size, stone, .013)] : [gem(size, gold, .005)]
  })
  head('crown', trim, band, ...mounts.flat())
}

function chasing(ctx: CanvasRenderingContext2D) {
  ctx.fillStyle = '#ede6da'
  ctx.fillRect(0, 0, 1024, 512)
  ctx.translate(512, 0)
  // Травлёное поле: края светлее впадин, рисунок идёт по скосу самой кирасы.
  const field = ctx.createLinearGradient(-192, 0, 192, 0)
  for (const [stop, color] of [[0, '#9c9078'], [.24, '#4b5360'], [.5, '#656465'], [.76, '#4b5360'], [1, '#9c9078']] as const) {
    field.addColorStop(stop, color)
  }
  ctx.fillStyle = field
  ctx.fill(new Path2D('M-196 0Q0 145 196 0V282L0 216L-196 282Z'))
  ctx.lineJoin = 'round'
  ctx.strokeStyle = '#8b5a2c'
  ctx.lineWidth = 2
  // Герб Валедора, тот же силуэт короны и трёх волн, что на штандарте в зале.
  const crest = new Path2D('M-54 131L-23 151L0 117L23 151L54 131L42 169H-42Z')
  for (const y of [177, 186, 195]) {
    crest.addPath(new Path2D('M-42 0C-12 -7 12 7 42 0L42 5C12 12 -12 -2 -42 5Z'), new DOMMatrix().translate(0, y))
  }
  ctx.fillStyle = '#ffd36e'
  ctx.stroke(crest)
  ctx.fill(crest)
  for (const side of [-1, 1]) {
    ctx.save()
    ctx.scale(side, 1)
    ctx.strokeStyle = '#d7a254'
    ctx.lineWidth = 2.4
    ctx.stroke(new Path2D('M0 104Q65 99 128 41 M0 220Q92 217 113 76 M73 160C65 116 111 121 88 146Q82 152 81 140 M87 132Q75 121 59 129Q71 130 74 138 M68 181Q49 189 54 199Q68 194 68 181'))
    ctx.strokeStyle = '#ceb07b'
    ctx.lineWidth = 1.5
    ctx.stroke(new Path2D('M0 225Q108 216 122 67 M0 106Q65 103 128 46'))
    ctx.stroke(new Path2D('M0 255L132 303 M0 308L132 351 M0 260L132 308 M0 313L132 356'))
    for (let i = 0; i < 13; i++) {
      const a = (i + .5) * 1.5 / 13
      ctx.fillRect(114 * Math.sin(a) - 2, 78 + 152 * Math.cos(a), 4, 4)
    }
    ctx.restore()
  }
}

function breastplate(torso: Dress, trim: THREE.Material, fit: Fit | null) {
  // Сечение: высота, полуоси, сдвиг к спине, оттенок и изгиб спереди.
  // Пластины заходят одна за другую. Рёбра и скосы ловят свет при повороте.
  const rows: [number, number, number, number, string, number?][] = [
    [1.628, .054, .05, .007, shadow], [1.585, .088, .086, -.023, blue],
    [1.56, .101, .097, -.022, gold, -.016], [1.548, .110, .107, -.022, bronze, -.014],
    [1.525, .156, .126, -.018, blue, -.027], [1.508, .185, .144, -.015, gold, -.033],
    [1.498, .2, .15, -.012, bronze, -.033], [1.485, .204, .155, -.01, '#dedde1', -.034],
    [1.395, .208, .172, -.008, '#ffffff', -.018], [1.304, .193, .166, -.003, '#e8e4de', .029],
    [1.251, .187, .163, -.002, '#686365', .061], [1.243, .184, .163, -.002, gold, .061],
    [1.236, .181, .159, -.002, bronze, .061], [1.236, .172, .148, -.002, shadow, .061],
    [1.18, .173, .158, -.001, steel, .051], [1.168, .17, .157, -.001, '#524b49', .051],
    [1.166, .166, .148, -.001, shadow, .051], [1.127, .168, .156, -.002, steel, .032],
    [1.119, .163, .145, -.002, shadow, .031], [1.116, .178, .159, -.005, bronze],
    [1.108, .179, .16, -.005, '#603825'], [1.053, .178, .162, -.006, '#42271f'],
    [1.046, .177, .162, -.006, bronze], [1.039, .179, .157, -.006, shadow],
    [1.028, .179, .149, -.006, blue], [.962, .212, .194, .002, '#354b70', -.037],
    [.955, .212, .194, .002, gold, -.037], [.949, .212, .194, .002, blue, -.037],
  ]
  torso('royal-breastplate', surface(.44, .41, chasing), weave(48, fit ? 24 : rows.length - 1, (u, i) => {
    const a = TAU * (u - .5), c = Math.cos(a), s = Math.sin(a)
    const [y, width, depth, z, color, bend = 0] = rows[i]
    const ridge = Math.max(0, c) * (1 - Math.abs(s))
    const fluting = i >= 7 && i < 19 ? .014 * ridge ** 5 + .003 * Math.cos(a * 12) : 0
    const hem = i < 25 ? 0 : .026 + .024 * (1 - Math.cos(a * 6))
    const shade = i >= 7 && i <= 9 ? .69 + .29 * Math.cos(a * 7) ** 2 : 1
    return [(width + .36 * hem) * s, y + bend * ridge - hem, z + (depth + fluting) * c, new THREE.Color(color).multiplyScalar(shade), (1.55 - y - bend * ridge) / .56]
  }))

  if (fit) {
    // Верх баски следует за поясом, боковые фестоны подхватывает шаг.
    const basque = weave(48, 9, (u, i) => {
      const a = TAU * (u - .5), s = Math.sin(a), c = Math.cos(a)
      const v = [0, .23, .42, .61, .8, .83, .91, .94, .98, 1][i]
      const scallop = .5 + .5 * Math.cos(8 * a)
      const color = [shadow, blue, '#2e466c', '#364c70', blue, bronze, blue, gold, gold, shadow][i]
      const y = 1.092 - v * (.175 + .032 * scallop + .024 * Math.max(c, 0) ** 9)
      const width = .15 + .074 * v, depth = .135 + .05 * v
      return [width * s, y, depth * c - .009, new THREE.Color(color).multiplyScalar(.69 + .33 * scallop)]
    })
    fit('royal-basque', trim, basque, (x, y) => {
      const top = THREE.MathUtils.smoothstep(y, .953, 1.052)
      const left = THREE.MathUtils.smoothstep(x, -.118, .118)
      const leg = (1 - top) * (1 - THREE.MathUtils.smoothstep(y, .818, 1))
      return [['spine_02', top], ['pelvis', 1 - top - leg], ['thigh_l', leg * left], ['thigh_r', leg * (1 - left)]]
    })
  }
  const buckle = [jewel(.047, gold).translate(0, 1.084, .161), jewel(.029, bronze).translate(0, 1.084, .18),
    jewel(.018, stone).translate(0, 1.084, .191)]
  for (const side of [-1, 1]) {
    for (const x of [.071, .105, .135]) {
      buckle.push(jewel(.007, gold).translate(side * x, 1.081, .162 * Math.sqrt(1 - (x / .18) ** 2) - .003))
    }
    for (const [r, color, z] of [[.038, bronze, .128], [.032, gold, .14], [.023, blue, .15], [.014, stone, .156]] as const) {
      buckle.push(jewel(r, color).rotateY(side * .48).translate(side * .14, 1.456, z))
    }
  }
  torso('royal-clasp', trim, ...buckle)
}

function brocade(ctx: CanvasRenderingContext2D) {
  ctx.fillStyle = '#294f84'
  ctx.fillRect(0, 0, 1024, 512)
  ctx.strokeStyle = '#c8974c'
  ctx.fillStyle = '#d7ac63'
  for (const x of [3, 26, 31, 993, 998, 1021]) ctx.fillRect(x - 1, 0, 3, 512)
  for (const x of [14, 1010]) {
    for (let y = 0; y <= 512; y += 14) {
      ctx.beginPath()
      ctx.moveTo(x, y - 5)
      ctx.lineTo(x + 7, y)
      ctx.lineTo(x, y + 5)
      ctx.lineTo(x - 7, y)
      ctx.closePath()
      ctx.stroke()
      ctx.fillRect(x - 2, y - 1, 4, 2)
    }
  }
  ctx.fillRect(0, 502, 1024, 3)
  ctx.fillRect(0, 510, 1024, 2)
}

function ermine(ctx: CanvasRenderingContext2D) {
  ctx.fillStyle = '#eee1c5'
  ctx.fillRect(0, 0, 1024, 512)
  let seed = 193
  const rand = () => (seed = seed * 16807 % 2147483647) / 2147483647
  for (let i = 0; i < 14000; i++) {
    const x = rand() * 1024, y = rand() * 512
    ctx.fillStyle = i % 2 ? '#72563821' : '#fffff942'
    ctx.beginPath()
    ctx.moveTo(x, y)
    ctx.lineTo(x + 3, y)
    ctx.lineTo(x + rand() * 19 - 9, y + 13 + 36 * rand())
    ctx.fill()
  }
  ctx.fillStyle = '#45372d'
  const tuft = new Path2D('M0 0L-5 24L-2 22L2 40L3 25L7 28L5 8Z')
  for (let j = 0; j < 3; j++) {
    for (let x = 26 + 27 * (j % 2); x < 1020; x += 57) {
      ctx.save()
      ctx.translate(x + rand() * 12, 104 + j * 135 + rand() * 39)
      ctx.rotate(rand() * .28 - .14)
      ctx.fill(tuft)
      ctx.restore()
    }
  }
}

function mantle(torso: Dress) {
  torso('mantle-ermine', surface(0, .94, ermine), weave(80, 9, (u, i) => {
    const v = i / 9, a = .66 + (TAU - 1.32) * u, c = Math.cos(a)
    const s = Math.sin(a), front = Math.max(0, c)
    const curl = Math.sin(v * Math.PI), ripple = .006 * Math.cos(38 * a) + .004 * Math.cos(23 * a)
    const spread = v * (.239 - .095 * front) + .025 * curl
    const width = .106 + spread + ripple * v
    const depth = .104 + .15 * v + .018 * curl + ripple * v
    const shade = .62 + .4 * curl + 12 * ripple
    // В передней четверти поднимаем кромку над подвижным рукавом.
    const lift = .092 * Math.exp(-(((a - 1.05) / .34) ** 2))
    return [width * s, 1.586 - v * (.149 + .042 * front - lift) + .049 * curl + ripple * v,
      depth * c - .032, new THREE.Color('#ffffff').multiplyScalar(shade)]
  }))
  torso('cape', surface(0, .91, brocade), weave(64, 20, (u, i) => {
    const v = i / 20, shoulder = 1 - (1 - v) ** 12
    const gap = 1.93 - .58 * Math.min(1, v * 2), a = gap + (TAU - 2 * gap) * u
    const fold = Math.cos(11 * TAU * u + .87 * v) + .35 * Math.cos(17 * TAU * u + 2.6 * v)
    const width = .188 + .167 * shoulder + .123 * v + .025 * fold * shoulder
    const depth = .132 + .071 * shoulder + .15 * v + .023 * fold * shoulder
    const y = 1.55 - 1.235 * v - .033 * shoulder + .05 * v * Math.sin(a) + .02 * fold * v
    return [width * Math.sin(a) + .056 * v ** 2, y, depth * Math.cos(a) - .036 - .154 * v,
      new THREE.Color('#ffffff').multiplyScalar(.71 + .21 * fold)]
  }))
}

export function dressAresRegalia(head: Dress, torso: Dress, arms: Dress[], fit: Fit | null) {
  const trim = surface(.45, .35)
  coronet(head, trim)
  breastplate(torso, trim, fit)
  mantle(torso)
  arms.forEach((attach, index) => {
    const left = index < 2, upper = index % 2 === 0
    const rows: [number, number, string][] = upper ? [
      [.11, .069, blue], [.172, .102, blue], [.21, .093, '#314977'], [.26, .076, '#4567a1'],
      [.307, .073, blue], [.313, .075, gold], [.32, .072, bronze],
      [.327, .069, blue], [.372, .069, '#314977'], [.373, .036, shadow],
    ] : [
      [.512, .075, bronze], [.518, .078, gold], [.526, .076, bronze], [.53, .074, shadow],
      [.537, .071, '#c2b9a2'], [.55, .068, steel], [.554, .07, gold], [.558, .068, bronze],
      [.6, .055, '#c2b9a2'], [.64, .046, '#807d78'], [.643, .048, gold], [.651, .047, bronze], [.655, .03, shadow],
    ]
    const sleeve = weave(24, rows.length - 1, (u, i) => {
      const a = TAU * u, [x, radius, color] = rows[i]
      const flute = Math.cos(8 * a)
      const r = radius + .002 * flute
      return [left ? x : -x, 1.459 + r * Math.cos(a), -.068 + r * Math.sin(a),
        new THREE.Color(color).multiplyScalar(.92 + .16 * flute)]
    })
    attach((left ? 'left' : 'right') + (upper ? '-sleeve' : '-bracer'), trim, sleeve)
  })
}
