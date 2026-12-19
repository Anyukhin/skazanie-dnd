import * as T from 'three'
import { bead, cord, finish, paint, panel, sides, tau, wrap, type Tailor } from './astohan-village-tailor'

const navy = '#2c465c', brass = '#bd9250', smoke = '#665c50', ash = '#352f2d'
const grey = '#787979', steel = '#797474'

function weathered(sentry: boolean, parade = false) {
  return finish(0, ctx => {
    ctx.fillStyle = sentry ? '#303f54' : '#85827b'
    ctx.fillRect(0, 0, 512, 512)
    ctx.fillStyle = sentry ? '#b08749' : '#524d47'
    for (const x of [3, 10, 500, 507]) ctx.fillRect(x, 0, 2, 512)
    if (sentry) {
      // Корона и три волны на спине различимы даже на обгоревшей ткани.
      ctx.fill(new Path2D('M203 113L235 128L256 94L277 128L309 113L297 151H215Z'))
      for (const y of [159, 169, 179]) {
        ctx.save()
        ctx.translate(256, y)
        ctx.fill(new Path2D('M-42 0C-12 -7 12 7 42 0V4C12 -3 -12 11 -42 4Z'))
        ctx.restore()
      }
    }
    let seed = 1343
    const next = () => (seed = seed * 16807 % 2147483647) / 2147483647
    for (let i = 0; i < 5200; i++) {
      ctx.fillStyle = next() < .5 ? '#e5c4a322' : '#160f0c46'
      ctx.fillRect(next() * 512, next() * 512, 1, 1 + next() * 9)
    }
    if (parade) return
    for (let i = 0; i < 70; i++) {
      const x = next() * 512, y = 520 - next() ** 2 * (sentry ? 228 : 98)
      const stain = ctx.createRadialGradient(x, y, 0, x, y, 57)
      stain.addColorStop(0, sentry ? '#201b18cf' : '#3d312367')
      stain.addColorStop(1, '#281e0d00')
      ctx.fillStyle = stain
      ctx.fillRect(x - 57, y - 57, 114, 114)
    }
  })
}

export function watchHelm({ head, brass: metal }: Tailor) {
  head('halvar-kettle-helm', metal, wrap([
    [1.894, .001, .001, -.017, smoke], [1.879, .044, .049, -.017, steel],
    [1.862, .077, .091, -.017, '#a29984'], [1.813, .108, .125, -.017, steel],
    [1.794, .112, .13, -.017, '#535459'], [1.791, .113, .132, -.017, brass],
    [1.77, .116, .132, -.017, smoke], [1.761, .12, .133, -.017, ash],
    [1.756, .171, .175, -.017, steel], [1.75, .175, .178, -.017, brass],
    [1.744, .176, .178, -.017, smoke], [1.744, .083, .087, -.017, ash],
  ]), cord([[0, 1.77, .116], [0, 1.821, .105], [0, 1.868, .06], [0, 1.895, -.017],
    [0, 1.869, -.093], [0, 1.818, -.136], [0, 1.773, -.149]], .007, brass),
  ...Array.from({ length: 14 }, (_, i) =>
    bead([.115 * Math.sin(i * tau / 14), 1.783, -.017 + .131 * Math.cos(i * tau / 14)], [.006, .006, .006], '#cda55d')))
}

function hood({ head, cloth }: Tailor) {
  const shape = [
    [1.89, .004, .012, -.082, 0], [1.859, .093, .113, -.051, 0],
    [1.805, .124, .161, -.019, .19], [1.763, .134, .162, -.016, .53],
    [1.694, .132, .15, -.02, .72], [1.602, .119, .14, -.014, .59],
    [1.554, .144, .16, -.022, .36], [1.519, .191, .183, -.026, .18],
  ]
  head('watcher-hood', cloth, panel(40, shape.length - 1, (u, i) => {
    const [y, w, d, z, gap] = shape[i], a = gap + (tau - 2 * gap) * u
    const ripple = Math.cos(11 * a + i * .29)
    return [(w + .005 * ripple) * Math.sin(a), y + .004 * ripple, z + d * Math.cos(a),
      u === 0 || u === 1 ? '#4f463c' : grey, .85 + .15 * ripple]
  }))
}

export function cloak(kit: Tailor, sentry: boolean) {
  const { torso, cloth } = kit
  const shade = sentry ? navy : '#5e4035'
  if (sentry) watchHelm(kit)
  else hood(kit)
  torso(sentry ? 'halvar-gambeson' : 'watcher-coat', cloth, wrap([
    [1.495, .074, .076, -.021, sentry ? ash : grey], [1.516, .152, .131, -.027, shade],
    [1.444, .189, .155, -.021, shade], [1.37, .177, .146, -.014, shade],
    [1.253, .159, .143, -.009, shade], [1.153, .158, .144, -.008, shade],
    [1.145, .163, .15, -.008, ash], [1.098, .165, .151, -.008, smoke],
    [1.087, .162, .149, -.008, ash], [1.04, .18, .169, -.012, shade],
    [.943, .222, .187, -.022, shade], [.811, .243, .193, -.026, shade],
    [.773, .246, .196, -.027, sentry ? brass : smoke], [.765, .247, .198, -.027, ash],
  ], .004))
  mantle(kit,sentry)
  insignia(kit,sentry)
}

export function mantle({ torso }: Tailor, sentry: boolean, parade = false) {
  torso(sentry ? 'halvar-burnt-cloak' : 'watcher-faded-cloak', weathered(sentry || parade, parade), panel(60, 22, (u, i) => {
    const v = i / 22, spread = 1 - (1 - v) ** 14, gap = sentry ? .32 + 1.42 * spread : .11 + 1.77 * spread
    const a = gap + (tau - 2 * gap) * u + (sentry ? -.06 : .11) * spread
    const fold = Math.cos(11 * a + 1.2 * v) + .43 * Math.cos(16 * a - v)
    const w = .094 + .27 * spread + v * .057 + .019 * fold * spread
    const d = .096 + .118 * spread + v * .112 + .017 * fold * spread
    const torn = sentry ? .063 * Math.sin(42 * a) + .066 * Math.cos(27 * a) + .208 * Math.exp(-(((u - .29) / .16) ** 2)) : .024 * fold
    return [w * Math.sin(a), 1.571 - v * (sentry ? 1.05 : 1.206) - .025 * spread + torn * v ** 11,
      -.025 + d * Math.cos(a) - (sentry ? .166 : .163) * v - (sentry ? 0 : .074 * spread), '#faf6f0', .81 + .18 * fold]
  }))
}

export function insignia({torso,cloth,brass:metal}:Tailor,sentry:boolean) {
  torso(sentry ? 'halvar-collar' : 'watcher-cowl', cloth, wrap([
    [1.564, .069, .069, -.022, ash, -.018], [1.58, .094, .104, -.021, ash, -.047], [1.56, .139, .134, -.019, sentry ? navy : grey, -.069],
    [1.531, .224, .176, -.018, sentry ? smoke : grey, -.077], [1.505, .27, .188, -.019, sentry ? ash : smoke, -.09],
    [1.487, .302, .207, -.018, sentry ? navy : grey, -.103], [1.47, .304, .213, -.018, sentry ? brass : ash, -.107],
  ], .005))
  if (sentry) {
    torso('halvar-badge', metal, paint(new T.TorusGeometry(.04, .006, 6, 20).translate(0, 1.417, .182), brass),
      bead([0, 1.417, .18], [.038, .038, .012], smoke),
      ...sides.map(s => cord([[0, 1.397, .191], [s * .018, 1.411, .19], [s * .019, 1.428, .189]], .005, brass)),
      ...[1.204, 1.266, 1.328].map(y => bead([0, y, .137], [.011, .011, .008], brass)))
  } else {
    torso('watcher-bone-toggle', cloth, ...sides.map(s =>
      cord([[s * .085, 1.411, .166], [s * .034, 1.394, .182], [0, 1.415, .185]], .007, ash)),
    cord([[-.017, 1.38, .194], [0, 1.411, .185], [.021, 1.443, .168]], .011, '#c6a677', .006))
  }
}
