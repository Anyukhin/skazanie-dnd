import * as T from 'three'
import { bead, cord, finish, paint, panel, sides, tau, wrap, type Merchant, type Tailor } from './astohan-village-tailor'

const copper = '#d08248', brass = '#daae65', hide = '#6e3d25', shadow = '#35241c', parchment = '#e0cf9f'
const red = '#903225', wine = '#602034', jade = '#1c5c53', indigo = '#354e6c', spruce = '#414d36'

function binding(at: [number, number, number], size: [number, number, number], color: string) {
  return paint(new T.BoxGeometry(...size).translate(...at), color)
}

function textile(pigment: string, border: string, ornate = false) {
  return finish(.04, ctx => {
    ctx.fillStyle = pigment
    ctx.fillRect(0, 0, 512, 512)
    ctx.fillStyle = border
    for (const x of [234, 239, 272, 277]) ctx.fillRect(x, 0, 1.8, 512)
    for (const y of [481, 489, 503]) ctx.fillRect(0, y, 512, 2)
    if (ornate) {
      ctx.lineWidth = 1.5
      ctx.strokeStyle = border
      for (let x = 0; x < 513; x += 32) {
        ctx.save()
        ctx.translate(x, 482)
        ctx.stroke(new Path2D('M0 0L-16 -23Q0 -32 0 -57Q0 -32 16 -23ZM0 -11Q-14 -23 0 -33Q14 -23 0 -11'))
        ctx.restore()
      }
      for (let y = 0; y < 321; y += 24) {
        ctx.beginPath()
        ctx.ellipse(255, y, 7, 11, 0, 0, tau)
        ctx.stroke()
      }
    }
    ctx.fillStyle = '#21101024'
    for (let i = 0; i < 512; i += 3) ctx.fillRect(0, i, 512, .8)
  })
}

function travelingMerchant({ head, torso, cloth, brass: metal }: Tailor, roadside: boolean) {
  const wool = roadside ? jade : spruce, trim = roadside ? brass : '#92724d'
  const name = roadside ? 'marten' : 'torren'
  torso(name + '-coat', textile(wool, trim, roadside), wrap([
    [1.533, .07, .079, -.021, '#968477'], [1.514, .148, .127, -.027, '#fffff4', -.063],
    [1.469, .191, .146, -.024, '#cac2ac', -.059], [1.384, .203, .172, -.014, '#f2eddb'],
    [1.274, .19, .17, -.01, '#fff5e0'], [1.177, .183, .175, -.009, '#ded8bc'],
    [1.113, .174, .166, -.01, '#ad9f8c'], [.988, .208, .196, -.019, '#e6d3bc'],
    [.86, .243, .205, -.023, '#ffffff'], [roadside ? .766 : .837, .252, .211, -.023, '#d6c5a3'],
  ], .004))
  torso(name + '-belt', cloth, wrap([
    [1.157, .188, .178, -.009, shadow], [1.146, .193, .182, -.009, hide],
    [1.089, .193, .182, -.009, '#55311e'], [1.081, .193, .18, -.009, shadow],
  ]))
  torso(name + '-buttons', metal, ...[1.193, 1.254, 1.315, 1.376].map(y =>
    bead([0, y, .162], [.012, .012, .008], trim)), bead([0, 1.119, .178], [.046, .031, .012], trim))
  if (roadside) {
    head('marten-felt-hat', cloth, wrap([
      [1.905, .004, .004, -.014, red], [1.895, .074, .076, -.01, '#bb5930'],
      [1.852, .106, .11, -.012, red], [1.815, .113, .119, -.012, '#6d281f'],
      [1.806, .115, .121, -.014, brass], [1.799, .117, .123, -.014, jade],
      [1.771, .121, .128, -.014, jade], [1.765, .124, .131, -.014, brass],
      [1.765, .199, .188, -.014, red], [1.76, .203, .193, -.014, brass],
      [1.754, .204, .193, -.014, '#69251b'], [1.758, .084, .088, -.014, red],
    ], .001).rotateZ(.071).translate(.126, .005, 0),
    cord([[.081, 1.787, .082], [.138, 1.863, .074], [.216, 1.904, .022], [.255, 1.921, -.068]], .008, '#dfaa66', .001),
    panel(6, 15, (u, i) => {
      const t = i / 15, width = (u - .5) * .057 * Math.sin(t * Math.PI)
      return [.084 + .172 * t - width * .59, 1.784 + .139 * t + width, .088 - .155 * t ** 2,
        u < .5 ? '#e6ab60' : '#f6d590', i % 2 ? .78 : 1]
    }))
    torso('marten-shoulder-wrap', cloth, wrap([
      [1.555, .069, .073, -.023, red], [1.579, .087, .091, -.026, red, -.015], [1.539, .152, .136, -.024, '#ae4730', -.041],
      [1.534, .241, .175, -.02, red, -.061], [1.481, .301, .219, -.018, '#76291d', -.072],
      [1.469, .305, .22, -.018, brass, -.074],
    ], .006))
    torso('marten-purse', cloth,
      cord([[-.143, 1.456, .09], [-.105, 1.41, .15], [-.082, 1.385, .175], [.048, 1.239, .171], [.136, 1.111, .14]], .018, '#884521'),
      bead([.149, 1.02, .153], [.092, .124, .061], hide),
      bead([.149, 1.057, .18], [.093, .074, .045], '#a96033'),
      bead([.149, 1.019, .222], [.022, .022, .008], brass))
    return
  }
  torso('torren-sheepskin', cloth, panel(92, 9, (u, i) => {
    const a = .24 + (tau - .48) * u, t = i / 9
    const tuft = .008 * Math.cos(a * 31 + 2 * t) + .005 * Math.cos(a * 17)
    const w = .089 + .211 * t + .054 * Math.sin(t * Math.PI) + tuft
    const d = .093 + .138 * t + .035 * Math.sin(t * Math.PI) + tuft
    return [w * Math.sin(a), 1.581 - t * (.172 + .064 * Math.cos(a)) + tuft, -.027 + d * Math.cos(a),
      i > 7 ? '#71503b' : '#a08266', .8 + 22 * tuft]
  }))
  torso('torren-trail-pack', cloth,
    binding([0, 1.253, -.226], [.321, .354, .146], '#563523'),
    binding([0, 1.298, -.293], [.325, .176, .057], '#764528'),
    paint(new T.CylinderGeometry(.076, .076, .461, 18).rotateZ(Math.PI / 2).translate(0, 1.477, -.234), '#847553'),
    ...sides.flatMap(s => [
      cord([[s * .129, 1.39, .142], [s * .114, 1.275, .143], [s * .162, 1.154, .107], [s * .19, 1.1, -.063],
        [s * .143, 1.112, -.216]], .017, hide),
      cord([[s * .103, 1.407, -.313], [s * .103, 1.34, -.332], [s * .103, 1.232, -.334],
        [s * .103, 1.198, -.325], [s * .103, 1.16, -.304], [s * .103, 1.091, -.301]], .014, shadow),
      binding([s * .103, 1.217, -.343], [.039, .035, .012], brass),
      cord([[s * .159, 1.376, -.328], [s * .158, 1.218, -.33], [0, 1.204, -.334]], .004, '#a37743'),
      bead([s * .103, 1.206, -.352], [.009, .009, .005], shadow),
      paint(new T.TorusGeometry(.076, .012, 6, 18).rotateY(Math.PI / 2).translate(s * .109, 1.477, -.234), shadow),
    ]))
}

function guildMerchant({ head, torso, arm, cloth, brass: metal, procedural }: Tailor, guild: boolean) {
  const velvet = guild ? wine : indigo, trim = guild ? copper : parchment, name = guild ? 'ilara' : 'elva'
  const glow = '#fff4df'
  torso(name + '-gown', textile(velvet, trim, guild), wrap([
    [1.551, .047, .052, -.024, glow], [1.548, .074, .079, -.024, glow, -.004], [1.518, .078, .08, -.026, glow, -.027],
    [1.479, .125, .115, -.026, glow, -.062], [1.426, .167, .138, -.02, glow, -.056],
    [1.342, .166, .16, -.01, glow], [1.272, .156, .155, -.005, '#dfd5d6'],
    [1.19, .134, .126, -.006, glow], [1.119, .13, .119, -.008, '#d4c7b9'],
    [1.047, .173, .158, -.014, glow], [.969, .215, .194, -.018, glow],
    [.867, .236, .212, -.024, glow], [.715, .252, .22, -.023, glow],
    [.595, .265, .232, -.023, glow], [.491, .29, .256, -.029, glow],
    [guild ? .295 : .448, .305, .271, -.042, glow], [guild ? .183 : .395, .329, .288, -.055, glow],
  ], .005))
  torso(name + '-girdle', cloth, wrap([
    [1.196, .146, .142, -.006, trim], [1.188, .146, .143, -.006, shadow],
    [1.145, .143, .136, -.007, hide], [1.113, .145, .136, -.007, shadow],
    [1.106, .149, .14, -.007, trim],
  ]))
  for (const s of sides) {
    const prefix = name + (s > 0 ? '-left' : '-right')
    const drape = (rows: [number, number, string][]) => panel(24, rows.length - 1, (u, i) => {
      const [x, r, color] = rows[i], wave = Math.sin(8 * tau * u + x * 7), size = r + .003 * wave
      return [s * (x + (procedural ? .041 : 0)), (procedural ? 1.459 : 1.425) + size * Math.cos(tau * u),
        (procedural ? -.068 : -.054) + size * Math.sin(tau * u), color, .86 + .15 * wave]
    })
    arm(s, false)(prefix + '-sleeve', cloth, drape([
      [.064, .002, shadow], [.107, .073, velvet], [.155, .099, velvet], [.198, .104, velvet],
      [.216, .1, trim], [.222, .098, velvet], [.273, .075, velvet], [.282, .074, trim],
      [.29, .065, shadow], [.342, .063, velvet], [.394, .068, velvet], [.427, .053, velvet],
    ]))
    arm(s, true)(prefix + '-cuff', cloth, drape([
      [.345, .046, velvet], [.39, .073, velvet], [.456, .075, velvet], [.507, .073, velvet],
      [.519, .069, trim], [.523, .064, velvet], [.538, .057, trim], [.571, .052, guild ? copper : shadow],
      [.582, .064, trim], [.597, .058, shadow], [.607, .042, shadow],
    ]))
  }
  if (guild) {
    head('ilara-copper-circlet', metal, wrap([
      [1.788, .109, .114, -.014, '#7b3923', -.009], [1.784, .117, .123, -.014, copper, -.019],
      [1.773, .117, .126, -.014, brass, -.031], [1.768, .115, .127, -.014, '#914a2d', -.033],
    ]), bead([0, 1.751, .107], [.021, .026, .012], copper), bead([0, 1.751, .117], [.015, .021, .009], '#50ae97'),
    ...sides.map(s => paint(new T.TorusGeometry(.024, .005, 6, 16).rotateY(s * .42).translate(s * .097, 1.642, .046), copper)))
    torso('ilara-guild-chain', metal, ...sides.flatMap(s =>
      Array.from({ length: 10 }, (_, i) => {
        const t = i / 9
        return bead([s * .124 * (1 - t), 1.467 - .153 * Math.sin(t * 1.52), .052 + .108 * Math.sin(t * 1.57)], [.012, .011, .009], copper)
      })), paint(new T.TorusGeometry(.031, .006, 6, 18).translate(0, 1.292, .167), brass),
    bead([0, 1.292, .165], [.027, .031, .015], '#389582'))
    return
  }
  head('elva-chignon', cloth, bead([0, 1.751, -.127], [.079, .067, .055], '#564336'),
    ...sides.map(s => cord([[s * .066, 1.716, -.066], [s * .059, 1.78, -.132], [0, 1.796, -.171]], .013, '#917158')),
    cord([[-.098, 1.694, -.129], [.093, 1.81, -.144]], .006, brass))
  head('elva-spectacles', metal, ...sides.map(s => paint(new T.TorusGeometry(.029, .0036, 6, 20)
    .rotateY(s * .22).translate(s * .039, 1.69, .092), brass)),
  cord([[-.011, 1.692, .102], [0, 1.701, .107], [.011, 1.692, .102]], .003, brass))
  torso('elva-ledger', cloth, binding([.121, 1.025, .147], [.134, .175, .058], parchment),
    binding([.121, 1.025, .18], [.144, .184, .013], '#7a3826'),
    binding([.056, 1.025, .152], [.023, .184, .074], '#54281b'),
    cord([[.102, 1.16, .084], [.112, 1.145, .148], [.121, 1.11, .185], [.121, 1.053, .187]], .013, hide),
    binding([.121, 1.003, .188], [.082, .006, .004], brass),
    binding([.121, .969, .188], [.082, .006, .004], brass),
    bead([.121, 1.064, .196], [.009, .009, .005], brass))
  torso('elva-keys', metal, paint(new T.TorusGeometry(.031, .005, 6, 18).translate(-.077, 1.129, .129), brass),
    ...[0, 1, 2].flatMap(i => {
      const x = -.102 + i * .023, y = 1.005 + i * .019
      return [cord([[x, 1.113, .13], [x, 1.067, .161], [x, y, .196]], .005, brass),
        binding([x + .007, y, .196], [.018, .013, .011], brass)]
    }))
}

export function merchantAttire(kit: Tailor, style: Merchant) {
  if (style === 'marten' || style === 'torren') travelingMerchant(kit, style === 'marten')
  else guildMerchant(kit, style === 'ilara')
}
