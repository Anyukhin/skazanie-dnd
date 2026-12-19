import * as T from 'three'
import { bead, cord, finish, paint, panel, sides, tailor, tau, wrap, type Tailor, type Villager } from './astohan-village-tailor'
import { merchantAttire } from './astohan-merchant-figures'
import { cloak } from './astohan-village-cloaks'
import { portrait } from './astohan-village-faces'

const dark = '#342320', hide = '#77452c', brass = '#da9c54', ochre = '#bd7122'
const wool = '#27262a', steel = '#8b9094', teal = '#184046', bronze = '#bd8247', linen = '#d6c6a6'

function grain(ctx: CanvasRenderingContext2D, metal = false) {
  let seed = 42093
  const next = () => (seed = seed * 16807 % 2147483647) / 2147483647
  ctx.fillStyle = '#37211615'
  if (!metal) for (let i = 0; i < 512; i += 3) ctx.fillRect(i, 0, .6, 512)
  for (let i = 0; i < (metal ? 1100 : 7800); i++) {
    const x = next() * 512, y = next() * 512
    ctx.fillStyle = i % 2 ? '#221a1553' : '#f8ead943'
    if (metal) {
      ctx.save()
      ctx.translate(x, y)
      ctx.rotate(next() * 3)
      ctx.fillRect(0, 0, next() ** 3 * 28, .9)
      ctx.restore()
    } else ctx.fillRect(x, y, next() * 3, 1)
  }
}

function buckle(x: number, y: number, z: number, w: number, h: number, tint = brass) {
  return [
    cord([[x - w, y, z], [x - w, y + h, z], [x + w, y + h, z], [x + w, y - h, z],
      [x - w, y - h, z], [x - w, y, z]], .005, tint, .005, 22),
    cord([[x - w, y, z], [x + w * .36, y, z]], .004, tint),
  ]
}

type Sleeve = [x: number, radius: number, color: string][]
function sleeve(side: number, rows: Sleeve, pleat = .002) {
  return panel(24, rows.length - 1, (u, i) => {
    const [x, r, color] = rows[i], a = tau * u
    const fold = Math.cos(8 * a + x * 11), radius = r + pleat * fold
    return [side * x, 1.459 + radius * Math.cos(a), -.068 + radius * Math.sin(a), color, .91 + .14 * fold]
  })
}

function sleeves({ arm, cloth, brass: metal }: Tailor, style: Villager) {
  const mage = style === 'lomar', guard = style === 'gedrik', miller = style === 'toban'
  const color = style === 'marten' ? '#b34324' : style === 'torren' ? '#62472c' : style === 'halvar' ? '#37363c' : style === 'watcher' ? '#534437' : guard ? wool : mage ? teal : miller ? '#677252' : '#99a6a0'
  const edge = guard ? steel : mage ? bronze : miller ? '#424938' : '#284954'
  for (const s of sides) {
    const name = style + (s < 0 ? '-right' : '-left')
    const upper = arm(s, false), lower = arm(s, true)
    upper(name + '-sleeve', cloth, sleeve(s, [
      [.088, .001, color], [.115, .072, color], [.176, .095, color], [.215, miller ? .118 : .098, color],
      [.249, miller ? .115 : .097, color], [.295, .089, color], [.338, .082, color],
      [.354, .083, edge], [.364, .083, color], [.413, .078, color], [.437, .089, color], [.481, .073, edge],
    ], .004))
    lower(name + '-turnback', cloth, sleeve(s, [
      [.381, .004, color], [.4, .078, color], [.452, .089, color], [.474, .081, edge], [.483, .086, color],
      [.492, .085, color], [.501, .082, edge], [.509, .081, color], [.526, .08, color],
      [.531, .074, edge], [.532, .04, edge],
    ], .003))
    if (mage) lower(name + '-elbow', cloth, bead([s * .446, 1.457, -.067], [.089, .095, .094], '#143438'))
    if (guard || mage) {
      upper(name + '-pauldron', guard ? metal : cloth, sleeve(s, guard ? [
        [.093, .001, dark], [.117, .088, steel], [.142, .114, steel], [.197, .127, '#a7a5a0'], [.237, .12, steel],
        [.254, .119, '#c2b9a6'], [.26, .118, '#565659'], [.259, .105, wool],
        [.294, .105, steel], [.306, .105, '#c2b9a6'], [.312, .098, wool],
        [.326, .097, steel], [.339, .098, '#bdb5a8'], [.344, .088, dark],
      ] : [
        [.096, .001, teal], [.113, .087, teal], [.165, .11, teal], [.204, .125, '#2b5052'], [.238, .121, teal],
        [.253, .123, bronze], [.259, .122, dark], [.265, .11, teal],
        [.298, .113, teal], [.308, .114, bronze], [.314, .105, dark],
      ], .001), ...[.192, .231, .282].map((x, i) =>
        bead([s * x, 1.465, i < 2 ? .051 : .036], [.009, .009, .008], bronze)))
    }
    if (guard) lower(s < 0 ? 'gedrik-field-cuff' : 'gedrik-vambrace', metal,
      sleeve(s, [[.509, .081, dark], [.521, .083, bronze], [.53, .082, steel], [.56, .075, '#636367'],
        [.6, .059, steel], [.612, .061, dark], [.617, .061, s < 0 ? brass : steel],
        [.646, .056, s < 0 ? bronze : dark], [.651, .054, brass], [.657, .034, dark]]),
      bead([s * .628, 1.46, -.012], [.021, .023, .008], s < 0 ? brass : steel))
  }
}

function ferryman({ torso, cloth, brass: metal }: Tailor) {
  const shirt = '#91a5a2', seam = '#31515a'
  torso('lars-shirt', cloth, wrap([
    [1.566, .056, .052, -.026, seam], [1.561, .082, .083, -.026, seam, -.014], [1.542, .093, .091, -.026, seam, -.022], [1.53, .116, .114, -.028, shirt, -.03],
    [1.485, .175, .124, -.033, shirt, -.051], [1.4, .18, .147, -.021, shirt],
    [1.29, .156, .142, -.015, shirt], [1.21, .149, .133, -.011, seam],
    [1.15, .148, .131, -.011, shirt], [1.02, .156, .14, -.013, shirt],
  ], .002))
  const rows = [
    [1.521, .122, .109, -.031, .96], [1.496, .181, .128, -.032, .69],
    [1.414, .195, .166, -.018, .52], [1.31, .178, .166, -.013, .37],
    [1.198, .168, .156, -.009, .19], [1.113, .168, .155, -.01, .15],
    [1.057, .176, .168, -.018, .18], [.978, .21, .181, -.029, .21], [.955, .214, .188, -.03, .28],
  ]
  torso('lars-river-vest', finish(.04, ctx => {
    ctx.fillStyle = '#74422a'
    ctx.fillRect(0, 0, 512, 512)
    ctx.fillStyle = '#43291f'
    for (const x of [0, 499, 253]) ctx.fillRect(x, 0, x === 253 ? 6 : 13, 512)
    ctx.fillStyle = '#bd8352'
    for (const x of [4, 12, 255, 498, 506]) for (let y = 0; y < 512; y += 9) ctx.fillRect(x, y, 1.5, 6)
    ctx.fillRect(0, 498, 512, 4)
    grain(ctx)
  }), panel(48, rows.length - 1, (u, i) => {
    const [y, w, d, z, gap] = rows[i], a = gap + (tau - 2 * gap) * u
    const f = Math.cos(10 * a + i * .32)
    return [(w + .003 * f) * Math.sin(a), y - .034 * Math.max(0, Math.cos(a)) ** 4,
      z + (d + .003 * f) * Math.cos(a), '#fff3de', .89 + .09 * f, (1.537 - y) / .582]
  }))
  torso('lars-sash', cloth, wrap([
    [1.137, .172, .157, -.01, '#65261a'], [1.121, .18, .165, -.01, '#aa3923'],
    [1.105, .179, .164, -.01, '#75271f'], [1.099, .181, .167, -.01, '#ce5936'],
    [1.087, .182, .167, -.01, '#8e3223'], [1.082, .183, .17, -.011, dark],
    [1.043, .184, .175, -.015, hide], [1.036, .192, .184, -.015, dark],
  ], .001), ...[0, 1, 2].flatMap(i => sides.map(s => {
    const x = .075 - i * .013, y = 1.307 - .053 * i
    return cord([[s * x, y, .143], [0, y - .023, .147], [-s * (x - .01), y - .052, .143]], .004, '#d7ae77')
  })))
  torso('lars-fittings', metal, ...buckle(.015, 1.061, .165, .039, .021),
    ...[0, 1, 2, 3].flatMap(i => sides.map(s => bead([s * (.076 - i * .013), 1.307 - .053 * i, .141], [.01, .01, .009], bronze))))
  const coil = Array.from({ length: 113 }, (_, i): [number, number, number] => {
    const a = i * tau / 24, k = i / 112
    return [-.154 + .091 * Math.sin(a) - .029 * k, .94 + .128 * Math.cos(a), .137 + .081 * k + .044 * Math.sin(a)]
  })
  torso('mooring-rope', cloth, cord(coil, .012, '#d5a862', .012, 144),
    cord([coil[112], [-.246, .834, .194], [-.22, .774, .189]], .012, '#c59457'),
    cord([[-.126, 1.112, .094], [-.151, 1.099, .21], [-.161, 1.056, .223],
      [-.163, 1.033, .144], [-.122, 1.052, .096]], .02, dark))
}

function miller({ torso, cloth, brass: metal }: Tailor) {
  const green = '#697352', seam = '#394731'
  torso('toban-shirt', finish(0, grain), wrap([
    [1.557, .057, .059, -.026, seam], [1.553, .08, .08, -.026, seam, -.022], [1.543, .094, .092, -.025, green, -.032],
    [1.516, .177, .127, -.027, green, -.04], [1.455, .216, .157, -.021, green],
    [1.391, .218, .171, -.018, green], [1.258, .204, .185, -.015, green],
    [1.17, .198, .19, -.011, green], [1.074, .2, .195, -.013, seam],
    [.986, .218, .195, -.022, green], [.937, .228, .205, -.027, seam],
  ], .004))
  const apron = [
    [1.407, .121, .178, .041], [1.343, .125, .179, .04], [1.249, .137, .192, .044],
    [1.17, .161, .198, .062], [1.115, .193, .202, .108], [1.053, .203, .207, .115],
    [.975, .221, .211, .087], [.878, .229, .214, .062], [.787, .236, .213, .058],
    [.702, .238, .209, .044], [.608, .243, .206, .028], [.534, .248, .198, .017],
    [.461, .251, .195, .012], [.431, .249, .193, .007],
  ]
  torso('miller-apron', finish(0, ctx => {
    ctx.fillStyle = '#c9ac80'
    ctx.fillRect(0, 0, 512, 512)
    for (const x of [8, 18, 494, 504]) {
      ctx.fillStyle = '#885536'
      ctx.fillRect(x, 0, 3, 512)
    }
    for (const y of [6, 14, 482, 491, 504]) ctx.fillRect(0, y, 512, 3)
    ctx.fillStyle = '#f9e6c6'
    for (let i = 0; i < 12; i++) {
      const x = 256 + Math.sin(i * 6.93) * 157, y = 274 + Math.cos(i * 5.02) * 155
      const dust = ctx.createRadialGradient(x, y, 0, x, y, 85)
      dust.addColorStop(0, '#fff5e0dc')
      dust.addColorStop(1, '#fff2db00')
      ctx.fillStyle = dust
      ctx.fillRect(x - 85, y - 85, 170, 170)
    }
    ctx.lineWidth = 3
    ctx.strokeStyle = '#8f694c'
    ctx.stroke(new Path2D('M119 216H393L387 286Q249 328 125 285ZM119 223H393M124 230H389'))
    grain(ctx)
  }), panel(32, apron.length - 1, (u, i) => {
    const [y, w, d, bend] = apron[i], x = 2 * u - 1
    const ripple = Math.cos(x * 16 + i * .3) + .42 * Math.sin(x * 29 - .2 * i)
    return [x * w, y + .008 * ripple * (1.4 - y), d - bend * x * x + .008 * ripple,
      '#ffffff', .89 + .095 * ripple, (1.407 - y) / .976]
  }))
  const strap = [
    [1.363, .092, .171], [1.408, .092, .165], [1.463, .1, .132],
    [1.503, .108, .101], [1.522, .116, .068], [1.528, .12, .025], [1.53, .123, -.026],
    [1.528, .122, -.092], [1.494, .108, -.159], [1.411, .065, -.201],
    [1.303, 0, -.213], [1.204, -.059, -.213], [1.097, -.103, -.193],
  ]
  torso('miller-ties', cloth, ...sides.map(s => panel(6, strap.length - 1, (u, i) => {
    const [y, x, z] = strap[i]
    return [s * (x + .038 * (u - .5)), y, z + s * .002, u === 0 || u === 1 ? '#8a623b' : linen]
  })), wrap([[1.123, .21, .223, -.009, '#9d7c58'], [1.115, .211, .225, -.009, linen],
    [1.084, .211, .225, -.009, '#c7ae83'], [1.079, .21, .224, -.009, '#987658']], .001),
  bead([0, 1.107, -.233], [.032, .03, .021], '#a1845f'),
  ...sides.map(s => cord([[0, 1.097, -.24], [s * .023, 1.034, -.236], [s * .067, .943 + .025 * s, -.227]], .016, linen, .01)))
  torso('toban-buttons', metal, ...sides.map(s => bead([s * .092, 1.373, .177], [.012, .012, .007], bronze)))
}

function commander({ torso, brass: metal, cloth }: Tailor) {
  torso('steel-cuirass', finish(.49, ctx => {
    ctx.fillStyle = '#725e49'
    for (const x of [180, 328]) ctx.fillRect(x, 0, 5, 258)
    ctx.fillStyle = '#464548'
    for (const x of [186, 325]) ctx.fillRect(x, 0, 2, 247)
    grain(ctx, true)
  }), wrap([
    [1.546, .063, .065, -.024, wool], [1.545, .079, .083, -.025, wool], [1.525, .091, .093, -.028, wool, -.01], [1.514, .122, .109, -.029, wool, -.026],
    [1.512, .158, .133, -.021, '#b4aa9c', -.045], [1.503, .18, .144, -.02, '#605b55', -.047],
    [1.494, .189, .152, -.019, '#b9b5b1', -.05], [1.488, .194, .153, -.018, '#5b5855', -.051],
    [1.39, .214, .174, -.012, '#aaa8a1', -.02], [1.301, .204, .174, -.006, steel, .008],
    [1.244, .184, .165, -.006, '#5f6267', .035], [1.235, .185, .166, -.006, '#b6b3ae', .034],
    [1.228, .177, .158, -.006, wool, .034], [1.183, .175, .159, -.006, steel, .024],
    [1.178, .176, .158, -.006, '#aaa391', .022], [1.173, .167, .15, -.006, wool, .02],
    [1.13, .169, .157, -.006, steel, .019], [1.122, .169, .159, -.006, '#c2b9ae', .014],
    [1.113, .172, .156, -.007, wool], [1.106, .179, .168, -.007, dark],
    [1.047, .186, .171, -.01, '#60361f'], [1.041, .185, .169, -.011, dark],
    [1.034, .185, .171, -.012, wool], [.975, .218, .194, -.024, '#51443c'],
    [.92, .23, .203, -.024, wool, -.035], [.91, .23, .205, -.024, '#845b36', -.035],
  ]))
  torso('gedrik-rivets', metal, ...buckle(.012, 1.075, .168, .04, .028),
    paint(new T.TorusGeometry(.035, .006, 6, 24).rotateY(-.49).translate(-.103, 1.456, .151), bronze),
    bead([-.103, 1.456, .149], [.035, .036, .015], '#49382e'),
    bead([-.105, 1.456, .162], [.02, .021, .009], brass),
    ...sides.flatMap(s => [
      bead([s * .143, 1.457, .091], [.013, .013, .01], '#cbb68f'),
      ...[1.235, 1.181, 1.132, 1.074].map(y => bead([s * .121, y, .115], [.008, .008, .008], bronze)),
    ]))
  // Непрерывная перевязь проходит через плечо и уходит под ремень у правого бока.
  const sash = [
    [.101, 1.067, .105], [.097, 1.112, .137], [.111, 1.15, .138], [.067, 1.215, .168], [.019, 1.29, .185],
    [-.043, 1.37, .178], [-.086, 1.436, .154], [-.135, 1.478, .141],
    [-.162, 1.507, .082], [-.17, 1.519, .016], [-.173, 1.521, -.063],
    [-.177, 1.511, -.129], [-.141, 1.495, -.179], [-.076, 1.415, -.211],
    [.006, 1.31, -.201], [.097, 1.173, -.163], [.092, 1.112, -.152], [.1, 1.073, -.112],
  ]
  torso('gedrik-ochre-sash', cloth, panel(16, sash.length - 1, (u, i) => {
    const [x, y, z] = sash[i], t = (2 * u - 1) * (i === 0 || i === sash.length - 1 ? .35 : 1)
    const fold = Math.cos(7 * t + .26 * i), r = .006 * fold, back = i > 10
    return [x + t * .054, y + (i > 7 && i < 12 ? r - .01 * t * t : t * .031),
      z + (back ? -1 : 1) * (r - x * t * .27 - t * t * .004), Math.abs(t) === .875 ? '#e5aa50' : ochre, .86 + .21 * fold]
  }))
}

function sorcerer({ torso, cloth, brass: metal }: Tailor) {
  const black = '#141a21', inlay = '#427370'
  torso('lomar-jerkin', finish(.04, ctx => {
    ctx.fillStyle = '#29232b'
    ctx.lineWidth = 2
    ctx.strokeStyle = '#bc8d53'
    for (const s of [-1, 1]) {
      ctx.save()
      ctx.translate(256, 0)
      ctx.scale(s, 1)
      const strap = new Path2D('M-65 61L-49 57L72 366H53Z')
      ctx.stroke(strap)
      ctx.fill(strap)
      ctx.restore()
    }
    grain(ctx)
  }), wrap([
    [1.598, .075, .074, -.021, bronze, -.033], [1.591, .084, .088, -.026, teal, -.037],
    [1.551, .096, .105, -.026, teal, -.057], [1.527, .146, .12, -.023, bronze, -.075],
    [1.489, .181, .144, -.021, '#555968', -.067], [1.382, .181, .152, -.013, '#48505a'],
    [1.273, .168, .148, -.012, '#55505a'], [1.161, .159, .143, -.009, black],
    [1.155, .164, .148, -.009, bronze], [1.145, .168, .154, -.01, dark],
    [1.064, .176, .16, -.013, hide], [1.053, .176, .161, -.013, bronze],
    [.965, .215, .196, -.014, black], [.823, .232, .203, -.019, '#242b34'],
    [.692, .253, .218, -.02, black], [.551, .274, .213, -.016, '#1b2730'],
    [.495, .269, .226, -.014, bronze], [.482, .269, .226, -.014, black],
  ], .002))
  const rows = [
    [1.588, .102, .107, -.028, .57], [1.552, .135, .12, -.027, .61],
    [1.513, .195, .148, -.024, .67], [1.453, .219, .169, -.018, .78],
    [1.38, .214, .178, -.012, .69], [1.264, .187, .17, -.011, .56],
    [1.157, .182, .17, -.011, .54], [1.057, .195, .179, -.012, .56],
    [.968, .231, .217, -.013, .53], [.844, .271, .24, -.019, .56],
    [.732, .296, .258, -.021, .62], [.604, .316, .277, -.027, .74],
    [.476, .345, .293, -.059, .9], [.34, .374, .318, -.089, 1.02],
    [.233, .394, .333, -.107, 1.17], [.198, .409, .337, -.116, 1.22],
  ]
  torso('lomar-bronze-robe', finish(.1, ctx => {
    ctx.fillStyle = teal
    ctx.fillRect(0, 0, 512, 512)
    ctx.strokeStyle = '#7a995f'
    ctx.lineWidth = 1.2
    ctx.fillStyle = '#cd9755'
    for (const x of [1, 19, 23, 488, 492, 510]) ctx.fillRect(x, 0, 1.4, 512)
    for (const y of [497, 504]) ctx.fillRect(0, y, 512, 2)
    for (const x of [10, 502]) for (let y = 0; y < 512; y += 16) {
      ctx.beginPath()
      ctx.moveTo(x, y - 9)
      ctx.lineTo(x + 6, y)
      ctx.lineTo(x, y + 9)
      ctx.lineTo(x - 6, y)
      ctx.closePath()
      ctx.stroke()
      ctx.fillRect(x - 1, y - 2, 2, 4)
    }
    ctx.strokeStyle = '#bd8b4e'
    ctx.stroke(new Path2D('M256 33L294 111L256 195L218 111ZM256 62L280 111L256 164L232 111ZM256 24V214M215 111H297'))
    for (const r of [12, 16, 33]) {
      ctx.beginPath()
      ctx.arc(256, 111, r, 0, tau)
      ctx.stroke()
    }
    grain(ctx)
  }), panel(64, rows.length - 1, (u, i) => {
    const [y, w, d, z, gap] = rows[i], a = gap + (tau - 2 * gap) * u
    const wave = Math.cos(12 * a + y * 4) + .29 * Math.sin(17 * a - y * 2)
    const fold = wave * (.004 + .014 * Math.max(0, 1 - y))
    return [(w + fold) * Math.sin(a), y + Math.max(0, .66 - y) * (.041 * wave - .067 * Math.cos(a)),
      z + (d + fold) * Math.cos(a), '#ffffff', .84 + .19 * wave, (1.588 - y) / 1.39]
  }))
  torso('lomar-collar', cloth, ...sides.map(s => panel(8, 4, (u, i) => {
    const [x, y, z, w] = [[.05, 1.565, .083, .038], [.081, 1.504, .128, .061],
      [.107, 1.446, .148, .071], [.099, 1.355, .158, .041], [.084, 1.233, .154, .002]][i]
    return [s * (x + w * u), y - .028 * u, z - .047 * u, u === 0 || u === 1 ? bronze : inlay]
  })))
  torso('lomar-focus', metal, ...buckle(0, 1.108, .152, .05, .033, bronze),
    ...sides.map(s => cord([[0, 1.382, .157], [s * .033, 1.43, .14], [s * .04, 1.472, .121], [s * .02, 1.487, .1]], .006, bronze, .002)),
    paint(new T.TorusGeometry(.026, .004, 6, 20).translate(0, 1.449, .149), brass),
    bead([0, 1.45, .15], [.018, .019, .016], '#66b6bb'))
}

export function dressVillager(root: T.Object3D, style: Villager, procedural: boolean, face: Villager = style) {
  const female = face === 'elva' || face === 'ilara'
  const kit = tailor(root, procedural, female)
  root.traverse(node => {
    if (!(node instanceof T.Mesh)) return
    if (/^(Body|Arms_1|Male_Ranger_Body.*|Male_Ranger_Head_Hood|Hair_.*|mage-.*|helmet.*|spell-focus|rogue-.*|quiver|torso-.*|belt|(?:right|left)-(?:shoulder|upper-arm))$/u.test(node.name)) node.visible = false
  })
  portrait(root, kit, face)
  if (style !== 'elva' && style !== 'ilara') sleeves(kit, style)
  footwear(root, kit, style)
  if (style === 'marten' || style === 'torren' || style === 'elva' || style === 'ilara') return merchantAttire(kit, style)
  if (style === 'halvar' || style === 'watcher') return cloak(kit, style === 'halvar')
  const dress = { lars: ferryman, toban: miller, gedrik: commander, lomar: sorcerer }
  dress[style](kit)
}

// Посадка на голени оставляет шарнир стопы свободным. Ботинки и штаны
// Quaternius используют общую текстуру, меняем оттенки независимо.
function footwear(root: T.Object3D, { shin, cloth, brass: metal }: Tailor, style: Villager) {
  const [pants, boots] = {
    marten: ['#d3a579', '#d2ab89'], torren: ['#82957f', '#97744d'], elva: ['#77849d', '#6a5142'], ilara: ['#874659', '#512f31'],
    lars: ['#9abbce', '#a16b4b'], toban: ['#fae2b1', '#cab693'], gedrik: ['#b2b6bf', '#777988'],
    lomar: ['#97aaba', '#7a8388'], halvar: ['#b3c2ec', '#a09c91'], watcher: ['#bd956c', '#716a63'],
  }[style]
  for (const [name, tint] of [['Legs', pants], ['Feet', boots], ['Male_Ranger_Feet_Boots', boots]]) {
    const part = root.getObjectByName(name)
    if (!(part instanceof T.SkinnedMesh) || !(part.material instanceof T.MeshStandardMaterial)) continue
    part.material = part.material.clone()
    part.material.color.set(tint)
    if (name === 'Legs') {
      if (style === 'ilara' || style === 'elva') part.visible = false
      part.material.color.multiplyScalar(style === 'toban' ? 3.2 : style === 'halvar' ? 2.8 : 1.4)
      // Под жёсткой кромкой поножей штаны заправлены в сапоги.
      if (style === 'gedrik' || style === 'halvar' || style === 'torren') {
        const pos = part.geometry.getAttribute('position')
        for (let i = 0; i < pos.count; i++) {
          const x = pos.getX(i), z = pos.getZ(i), center = Math.sign(x) * .091
          const tuck = .63 + .37 * T.MathUtils.smoothstep(pos.getY(i), .479, .552)
          pos.setX(i, center + (x - center) * tuck)
          pos.setZ(i, -.05 + (z + .05) * tuck)
        }
      }
    }
  }
  if (style === 'lomar' || style === 'elva' || style === 'ilara') return
  const guard = style === 'gedrik', sentry = style === 'halvar' || style === 'torren'
  for (const s of sides) {
    const x = s * .091
    const name = style + (s < 0 ? '-right' : '-left')
    const attach = shin(s)
    if (guard || sentry) {
      const field = guard ? steel : style === 'torren' ? '#36281e' : '#5a4232'
      attach(name + '-greave', guard ? metal : cloth, wrap([
        [.456, .064, .071, -.055, dark, .041], [.47, .089, .111, -.055, dark, .043], [.461, .092, .116, -.055, bronze, .044],
        [.452, .094, .117, -.055, field, .044], [.376, .09, .118, -.058, field, .023],
        [.345, .089, .113, -.059, dark, .021], [.338, .082, .112, -.059, bronze, .021],
        [.302, .07, .09, -.059, field, .025], [.191, .059, .081, -.063, field, .007],
        [.175, .058, .08, -.066, dark], [.161, .063, .082, -.066, bronze],
        [.15, .061, .082, -.066, dark], [.152, .04, .058, -.066, dark],
      ], .001, 24).translate(x, 0, 0),
      cord([[x, .496, .061], [x, .399, .06], [x, .312, .043], [x, .176, .015]], .006, guard ? '#bcbabb' : hide))
    } else {
      const sailor = style === 'lars'
      const band = sailor ? '#9a492d' : style === 'toban' ? '#bca27b' : style === 'marten' ? '#743827' : '#71695c'
      const count = sailor ? 3 : style === 'toban' ? 5 : style === 'marten' ? 2 : 4
      attach(name + '-leggings', cloth, ...Array.from({ length: count }, (_, i) => {
        const y = .323 - i * .027, r = .061 - .002 * i
        return wrap([[y - .004, r - .02, r, -.062, dark], [y, r, r + .015, -.062, dark], [y - .006, r + .002, r + .022, -.062, band],
          [y - .029, r, r + .02, -.062, band], [y - .034, r, r + .019, -.062, hide], [y - .032, r - .014, r, -.062, dark]], 0, 20)
          .translate(x, 0, 0)
      }))
    }
  }
}
