import catalog from '../data/dndsu-spells-0-6.json'
import mechanics from '../data/dndsu-spell-mechanics-overrides.json'
import type { SpellEffectFamily } from './spell-effects'

export type SpellLookPoint = readonly [number, number]

export type SpellLookStroke = {
  points: readonly SpellLookPoint[]
  closed?: boolean
  fill?: boolean
  accent?: boolean
  width?: number
}

type SpellLookChannel = 'touch' | 'blessing' | 'curse' | 'summon' | 'travel' | 'divination' | 'focus'
type SpellLookDelivery = 'ripple' | 'touch' | 'collapse' | 'trail' | 'rift' | 'veil' | 'descend' | 'bolt'

type SpellLookMotion = {
  start: number
  impact: number
  settle: number
  turn: number
  lift: number
}

export type SpellLook = {
  key: string
  primary?: string
  accent?: string
  strokes: readonly SpellLookStroke[]
  residue: readonly SpellLookStroke[]
  motion: SpellLookMotion
  peak: number
  channel?: SpellLookChannel
  delivery?: SpellLookDelivery
  // Диаметр в клетках до ограничения областью и видимостью.
  span?: number
  native?: true
}

const line = (...points: SpellLookPoint[]): SpellLookStroke => ({ points })
const bright = (...points: SpellLookPoint[]): SpellLookStroke => ({ points, accent: true })
const outline = (...points: SpellLookPoint[]): SpellLookStroke => ({ points, closed: true })
const solid = (...points: SpellLookPoint[]): SpellLookStroke => ({ points, closed: true, fill: true })

function arc(radius: number, start: number, end: number, x = 0, y = 0, squash = 1): SpellLookStroke {
  return line(...Array.from({ length: 9 }, (_, index): SpellLookPoint => {
    const angle = (start + (end - start) * index / 8) * Math.PI / 180
    return [x + radius * Math.cos(angle), y + radius * squash * Math.sin(angle)]
  }))
}

function seal(sides: number, radius: number, x = 0, y = 0, tilt = -90): SpellLookStroke {
  return outline(...Array.from({ length: sides }, (_, index): SpellLookPoint => {
    const angle = (tilt + 360 * index / sides) * Math.PI / 180
    return [x + radius * Math.cos(angle), y + radius * Math.sin(angle)]
  }))
}

function glint(x: number, y: number, size: number): SpellLookStroke {
  return {
    ...outline([x, y - size], [x + size * .28, y - size * .28], [x + size, y],
      [x + size * .28, y + size * .28], [x, y + size], [x - size * .28, y + size * .28],
      [x - size, y], [x - size * .28, y - size * .28]),
    accent: true,
  }
}

function motion(start: number, impact: number, settle: number, turn: number, lift: number): SpellLookMotion {
  return { start, impact, settle, turn, lift }
}

// Последовательности описывают сборку знака, вспышку и оседание.
const motions = {
  arc: motion(.56, 1.08, .8, .51, .27),
  bloom: motion(.44, 1.18, 1.11, .14, .23),
  break: motion(.79, 1.14, 1.34, -.19, -.14),
  descend: motion(.52, 1.07, .89, .06, -.33),
  drift: motion(.78, 1.02, 1.16, .22, .36),
  flash: motion(.39, 1.26, 1.02, -.07, .03),
  focus: motion(1.12, .82, .98, .03, .01),
  fold: motion(.91, 1.09, .42, -.54, -.22),
  grip: motion(1.30, .96, .83, -.14, -.15),
  orbit: motion(.65, 1.13, .97, .92, .13),
  pulse: motion(.56, 1.19, 1.43, .04, .02),
  rise: motion(.49, 1.04, .9, -.18, .49),
  stamp: motion(.85, 1.11, .95, .02, .02),
  travel: motion(.44, 1.10, .74, .35, .34),
  weave: motion(.64, 1.06, 1.14, -.32, .08),
}

function look(
  key: string, movement: keyof typeof motions, peak: number,
  strokes: readonly SpellLookStroke[], residue: readonly SpellLookStroke[], colors?: readonly [string, string],
  staging?: Pick<SpellLook, 'delivery' | 'span' | 'native'>,
): SpellLook {
  const [primary, accent] = colors ?? []
  return {
    key, motion: motions[movement], peak, primary, accent,
    // Широкий силуэт и самостоятельный след рассчитаны на рабочую камеру.
    strokes: strokes.map((stroke, index) => ({ ...stroke, width: stroke.width ?? (index === 0 ? .16 : .11) })),
    residue: residue.map((stroke, index) => ({ ...stroke, width: stroke.width ?? (index === 0 ? .18 : .12) })),
    span: 1.65, ...staging,
  }
}

// Первый штрих каждого рисунка читается и при минимальной детализации.
const SIGNATURES: Readonly<Record<string, SpellLook>> = {
  'magic-missile': look('three-darts', 'flash', .28, [
    solid([-.78, .07], [.74, -.25], [.15, .27], [.12, .12]),
    solid([-.93, -.37], [.35, -.66], [-.19, -.20], [-.22, -.34]),
    { ...solid([-.40, .53], [.86, .29], [.39, .73], [.34, .60]), accent: true },
  ], [line([-.78, -.25], [-.21, -.37], [.11, -.53]), line([-.59, .15], [.02, .02], [.38, -.15]),
    bright([-.39, .58], [.16, .47], [.61, .34])]),
  'fire-bolt': look('ember-comet', 'arc', .32, [
    solid([.84, -.12], [.63, -.41], [.24, -.52], [-.03, -.34], [-.43, -.42], [-.93, -.28], [-.43, -.09],
      [-.68, .14], [-.92, .28], [-.37, .32], [-.67, .47], [.21, .44], [.65, .25]),
    bright([-.29, .11], [.15, .03], [.42, -.17]), glint(.40, -.15, .19),
  ], [line([-.82, .36], [-.49, .31], [-.29, .11], [.02, .17], [.29, -.08]),
    glint(.57, -.14, .19), glint(.21, .41, .13)]),
  'sacred-flame': look('descending-candle', 'descend', .50, [
    solid([-.22, -.91], [.18, -.91], [.12, -.56], [.39, -.42], [.26, .10], [.10, .56], [0, .84],
      [-.25, .48], [-.40, .14], [-.36, -.31], [-.15, -.49]),
    bright([0, -.78], [-.09, -.27], [.11, -.03], [0, .57]),
    solid([-.67, .45], [-.31, .54], [0, .69], [.31, .54], [.67, .45], [.44, .76], [0, .92], [-.44, .76]),
  ], [solid([-.65, .55], [-.32, .53], [0, .70], [.32, .53], [.65, .55], [.38, .77], [0, .92], [-.38, .77]),
    bright([0, .67], [0, -.27])], ['#edbd5d', '#fff6c9'], { delivery: 'descend', span: 1.9 }),
  'guiding-bolt': look('eight-ray-star', 'flash', .34, [
    solid([.46, -.80], [.56, -.30], [.84, -.41], [.72, -.15], [.95, .01], [.67, .14], [.76, .43], [.51, .34],
      [.42, .72], [.31, .33], [.06, .45], [.15, .18], [-.38, .02], [.16, -.11], [.06, -.40], [.32, -.29]),
    { ...bright([-.93, -.22], [-.50, -.22], [-.22, -.13]), width: .13 },
    bright([-.81, .28], [-.42, .25], [-.14, .18]), glint(.46, -.05, .19),
  ], [solid([0, -.59], [.13, -.16], [.58, 0], [.13, .14], [0, .59], [-.13, .14], [-.58, 0], [-.13, -.16]),
    bright([-.70, -.45], [-.39, -.28]), bright([.40, .28], [.68, .47])],
  ['#ead98a', '#fff6c9'], { delivery: 'bolt', span: 1.9 }),
  'healing-word': look('voice-ripples', 'rise', .43, [
    { ...arc(.85, -68, 68, -.21, 0, 1.03), width: .20 },
    { ...arc(.64, -67, 67, -.35, 0, 1.01), accent: true, width: .16 },
    { ...arc(.40, -69, 69, -.52, 0, .96), width: .12 },
    solid([-.86, -.13], [-.72, 0], [-.86, .13], [-.96, 0]),
  ], [{ ...arc(.77, -72, 72, -.23, 0, .84), width: .17 },
    { ...arc(.49, -72, 72, -.25, 0, .84), accent: true, width: .11 }],
  ['#9ac68d', '#fff4ba'], { delivery: 'ripple', span: 1.82 }),
  'cure-wounds': look('closing-stitches', 'grip', .47, [
    // Силуэт раскрытой ладони, вспышка на пальцах и шов на цели.
    solid([-.66, .75], [-.61, .35], [-.79, .12], [-.69, -.04], [-.48, .04], [-.36, -.18],
      [-.21, -.70], [-.06, -.74], [.02, -.64], [-.04, -.24], [.13, -.76], [.29, -.75], [.35, -.61],
      [.22, -.21], [.43, -.57], [.58, -.52], [.59, -.35], [.38, -.05], [.61, -.23], [.76, -.11],
      [.69, .07], [.48, .30], [.29, .57], [.02, .67], [-.05, .86]),
    bright([-.44, .29], [-.20, .08], [.12, .08]), glint(.68, -.62, .25),
  ], [{ ...bright([-.70, .04], [-.46, -.13], [-.24, .10], [0, -.12], [.24, .10], [.46, -.13], [.70, .04]), width: .16 },
    line([-.48, -.28], [-.32, .34]), line([-.07, -.32], [.07, .34]), line([.32, -.28], [.48, .34])],
  ['#9ac68d', '#fff4ba'], { delivery: 'touch', span: 1.8 }),
  bless: look('three-point-diadem', 'bloom', .45, [
    solid([-.89, -.52], [-.45, -.18], [0, -.80], [.45, -.18], [.89, -.52], [.66, .42], [-.66, .42]),
    { ...bright([-.65, .60], [.65, .60]), width: .14 }, glint(0, -.06, .20),
  ], [line([-.71, .20], [-.40, .43], [.40, .43], [.71, .20]),
    glint(-.53, -.05, .16), glint(0, -.26, .26), glint(.53, -.05, .16)], ['#dfb861', '#fff0a8']),
  bane: look('sinking-trident', 'descend', .48, [
    { ...line([-.84, -.51], [-.57, .00], [-.31, .17], [0, .28], [.31, .17], [.57, .00], [.84, -.51]), width: .17 },
    solid([-.19, -.77], [.16, -.77], [.13, .43], [.36, .36], [0, .86], [-.36, .36], [-.13, .43]),
    bright([-.54, -.45], [-.35, -.22]), bright([.54, -.45], [.35, -.22]),
  ], [line([-.64, -.11], [-.40, .13], [-.18, .13], [0, .58], [.18, .13], [.40, .13], [.64, -.11]),
    glint(0, -.23, .17)], ['#a987cd', '#dbb8f5']),
  shield: look('ward-buckler', 'stamp', .24, [
    solid([-.71, -.51], [0, -.86], [.71, -.51], [.61, .15], [.34, .55], [0, .86], [-.34, .55], [-.61, .15]),
    bright([0, -.55], [0, .53]), line([-.47, -.24], [.47, -.24]),
  ], [line([-.69, -.39], [-.51, .19], [0, .72], [.51, .19], [.69, -.39]), seal(4, .22, 0, .03)]),
  'mage-armor': look('arcane-cuirass', 'weave', .49, [
    solid([-.50, -.52], [0, -.29], [.50, -.52], [.34, .05], [.50, .44], [0, .75], [-.50, .44], [-.34, .05]),
    solid([-.91, -.32], [-.83, -.64], [-.56, -.79], [-.46, -.59], [-.58, -.32], [-.77, -.16]),
    solid([.91, -.32], [.83, -.64], [.56, -.79], [.46, -.59], [.58, -.32], [.77, -.16]),
    line([-.36, -.02], [0, .17], [.36, -.02]), bright([-.38, .28], [0, .48], [.38, .28]),
  ], [line([-.54, -.03], [-.21, .14], [.21, .14], [.54, -.03]),
    line([-.46, .33], [-.16, .50], [.16, .50], [.46, .33]), bright([-.24, -.31], [.24, -.31])]),
  thunderwave: look('pressure-front', 'pulse', .30, [
    { ...line([-.92, .37], [-.77, -.21], [-.43, -.63], [0, -.74], [.43, -.63], [.77, -.21], [.92, .37]), width: .22 },
    { ...arc(.65, 200, 340, 0, .48, 1.08), width: .15 },
    { ...bright([-.60, .43], [-.25, .16], [.25, .16], [.60, .43]), width: .13 },
  ], [line([-.84, .20], [-.65, -.12], [-.44, -.10], [-.27, -.38], [0, -.31], [.26, -.46],
    [.41, -.16], [.66, -.17], [.86, .18]), arc(.63, 201, 340, 0, .54, .53)]),
  'burning-hands': look('flame-fan', 'bloom', .30, [
    solid([0, .74], [-.62, .17], [-.86, -.52], [-.48, -.21], [-.53, -.69], [-.16, -.30],
      [0, -.88], [.17, -.30], [.53, -.69], [.48, -.21], [.86, -.52], [.62, .17]),
    bright([-.47, .18], [0, .63], [.47, .18]),
  ], [line([-.57, -.09], [-.38, .18], [-.17, .27]), line([.57, -.09], [.38, .18], [.17, .27])]),
  sleep: look('drowsing-crescent', 'drift', .53, [
    solid([.18, -.76], [-.28, -.72], [-.58, -.41], [-.65, .02], [-.49, .42], [-.15, .62], [.26, .65],
      [.62, .43], [.23, .36], [-.01, .17], [-.17, -.11], [-.13, -.42]),
    glint(.56, -.34, .25), glint(.62, .04, .13),
  ], [line([.18, -.49], [-.16, -.34], [-.29, -.06], [-.22, .19], [.03, .35], [.33, .28])], ['#9dabe1', '#e2e3ff']),
  web: look('radial-web', 'weave', .43, [
    seal(8, .82), seal(8, .54), seal(8, .26),
    bright([-.82, 0], [.82, 0]), line([0, -.82], [0, .82]),
    line([-.58, -.58], [.58, .58]), line([.58, -.58], [-.58, .58]),
  ], [seal(8, .61), line([-.57, -.28], [.56, .33]), line([-.54, .36], [.56, -.31]), bright([0, -.61], [0, .61])]),
  'hold-person': look('closing-shackles', 'grip', .36, [
    solid([-.87, -.51], [-.24, -.51], [-.24, -.24], [-.61, -.24], [-.61, .24], [-.24, .24], [-.24, .51], [-.87, .51]),
    solid([.87, -.51], [.24, -.51], [.24, -.24], [.61, -.24], [.61, .24], [.24, .24], [.24, .51], [.87, .51]),
    bright([-.29, 0], [-.10, 0], [.10, 0], [.29, 0]),
  ], [seal(4, .23, -.33, .02), seal(4, .23, .33, .02), bright([-.14, .02], [.14, .02])]),
  'spiritual-weapon': look('floating-mace', 'rise', .38, [
    solid([-.11, .72], [.07, -.17], [.27, -.33], [.42, -.67], [.62, -.67], [.72, -.34], [.50, -.06],
      [.31, -.03], [.05, .77]),
    bright([.31, -.45], [.62, -.30]), arc(.66, 12, 169, -.08, .31, .60),
  ], [solid([-.23, .69], [.02, -.22], [.31, -.40], [.27, -.02], [.04, .72]), glint(.48, -.31, .25)]),
  'spirit-guardians': look('sentinel-wings', 'orbit', .51, [
    solid([0, .36], [-.24, .10], [-.72, .01], [-.87, -.21], [-.82, -.63], [-.46, -.38], [-.22, -.33],
      [0, -.05], [.22, -.33], [.46, -.38], [.82, -.63], [.87, -.21], [.72, .01], [.24, .10]),
    glint(0, -.39, .19), arc(.74, 18, 162, 0, .36, .55),
  ], [arc(.71, 18, 162, 0, .27, .55), glint(0, .15, .23)]),
  'lightning-bolt': look('forked-discharge', 'flash', .25, [
    { ...line([-.93, .64], [-.24, .21], [-.43, -.09], [.18, -.13], [.04, -.42], [.87, -.68]), width: .20 },
    bright([-.24, .21], [.10, .58], [.30, .30], [.74, .43]),
    line([.18, -.13], [.51, -.08], [.66, -.29], [.88, -.24]),
  ], [line([-.72, .42], [-.06, .10], [-.34, -.15], [.52, -.41]),
    bright([-.06, .10], [.27, .37], [.63, .12])]),
  // На обеих досках остаются штатные полёт, купол, волна и тлеющая область.
  fireball: look('cinder-sun', 'pulse', .36, [
    seal(12, .55),
    line([-.85, -.19], [-.73, -.11], [-.88, .07]), line([-.2, -.79], [-.09, -.64], [.08, -.88]),
    line([.84, -.31], [.67, -.10], [.86, -.04]), line([.23, .78], [.10, .64], [-.06, .87]),
    glint(0, 0, .29),
  ], [arc(.79, 14, 145), arc(.72, 187, 313), glint(-.28, .21, .13), glint(.37, -.11, .11)],
  undefined, { native: true }),
  counterspell: look('severed-rune', 'fold', .35, [
    solid([-.91, -.08], [-.62, -.65], [-.17, -.86], [.45, -.74], [.16, -.50], [-.11, -.63], [-.45, -.44],
      [-.63, -.07], [-.48, .11], [-.75, .31]),
    solid([.87, -.27], [.88, .22], [.57, .66], [.09, .84], [-.48, .64], [-.26, .40], [.04, .56],
      [.41, .39], [.60, .10], [.52, -.04]),
    { ...bright([-.85, .66], [0, -.05], [.82, -.76]), width: .19 },
  ], [solid([-.69, -.12], [-.49, -.56], [-.01, -.77], [.23, -.66], [-.17, -.54], [-.38, -.21]),
    solid([.69, .07], [.44, .58], [.08, .78], [-.24, .65], [.08, .55], [.28, .21]),
    bright([-.42, .19], [-.20, .02]), bright([.19, -.08], [.43, -.25])],
  ['#b184cd', '#f6d9ff'], { delivery: 'collapse', span: 1.86 }),
  haste: look('triple-speed-chevron', 'travel', .28, [
    solid([-.89, -.54], [-.68, -.54], [-.10, 0], [-.68, .54], [-.89, .54], [-.40, 0]),
    solid([-.52, -.69], [-.27, -.69], [.43, 0], [-.27, .69], [-.52, .69], [.09, 0]),
    { ...solid([-.09, -.76], [.24, -.76], [.94, 0], [.24, .76], [-.09, .76], [.53, 0]), accent: true },
  ], [{ ...line([-.79, -.38], [.42, -.38]), width: .15 },
    { ...bright([-.55, -.01], [.88, -.01]), width: .19 }, line([-.93, .35], [.26, .35])],
  ['#95bccf', '#f5f8d5'], { delivery: 'trail', span: 1.98 }),
  'misty-step': look('mist-gates', 'travel', .44, [
    solid([-.34, -.82], [-.71, -.52], [-.86, -.11], [-.71, .31], [-.44, .58], [-.05, .68],
      [-.32, .32], [-.54, .16], [-.63, -.20], [-.56, -.49]),
    { ...arc(.67, -76, 88, .10, 0, 1.11), width: .16 },
    bright([-.49, .10], [.09, .10], [.38, -.12], [.21, -.34]),
  ], [{ ...arc(.75, 10, 165, .04, .01, .69), width: .20 }, arc(.58, 191, 317, -.11, .01),
    bright([.13, -.66], [.35, -.63], [.55, -.48])]),
  'eldritch-blast': look('splintered-meteor', 'break', .29, [
    solid([-.81, .51], [-.56, -.10], [-.20, .04], [.26, -.46], [.84, -.83], [.59, -.19], [.80, .14], [.15, .30]),
    bright([-.52, .33], [-.07, .08], [.28, -.30], [.51, -.47]),
    solid([-.61, -.48], [-.21, -.62], [-.37, -.23]), solid([.22, .47], [.60, .36], [.69, .76]),
  ], [solid([-.74, .29], [-.27, -.54], [-.10, .21]), solid([.13, .65], [.28, .06], [.62, .22]),
    glint(.55, -.47, .18)], ['#b77bdc', '#f2b5ff']),
  hex: look('inverted-eye', 'fold', .41, [
    outline([-.80, -.18], [-.44, -.55], [0, -.46], [.44, -.55], [.80, -.18], [.43, .23], [0, .66], [-.43, .23]),
    { ...solid([0, -.40], [.22, -.13], [0, .29], [-.22, -.13]), accent: true },
    line([-.82, .27], [-.65, .38]), line([.82, .27], [.65, .38]),
  ], [outline([-.63, -.06], [-.39, -.28], [.39, -.28], [.63, -.06], [0, .50]),
    solid([0, -.20], [.12, -.01], [0, .25], [-.12, -.01])], ['#a571c8', '#e4adf2']),
  'hunter-s-mark': look('split-antlers', 'stamp', .40, [
    { ...line([-.86, -.67], [-.68, -.17], [-.45, .04], [-.26, .37], [0, .56], [.26, .37], [.45, .04],
      [.68, -.17], [.86, -.67]), width: .18 },
    bright([-.45, .04], [-.42, -.43], [-.50, -.62]),
    bright([.45, .04], [.42, -.43], [.50, -.62]), line([0, .48], [0, .80]),
  ], [line([-.57, -.30], [-.37, .21], [0, .54], [.37, .21], [.57, -.30]),
    bright([-.29, -.40], [-.37, .21]), bright([.29, -.40], [.37, .21])], ['#d9b467', '#fff1ac']),
  entangle: look('thorn-vines', 'weave', .51, [
    { ...line([-.79, .72], [-.64, .24], [-.20, .21], [.22, -.12], [.16, -.55], [.50, -.85]), width: .18 },
    { ...line([.79, .73], [.70, .33], [.38, .20], [-.22, .10], [-.42, -.23], [-.38, -.61], [-.70, -.78]), width: .16 },
    solid([-.55, .21], [-.59, -.08], [-.39, .07]), solid([.33, .20], [.45, -.06], [.57, -.10]),
    solid([.19, -.21], [.42, -.42], [.56, -.35]),
  ], [line([-.83, .47], [-.54, .17], [-.07, .24], [.42, -.16], [.73, -.16]),
    solid([-.66, .28], [-.48, -.04], [-.34, .11]), solid([.38, -.18], [.59, -.53], [.66, -.40])], ['#7ca761', '#c9db97']),
  moonbeam: look('moon-columns', 'descend', .55, [
    solid([-.58, -.88], [-.32, -.74], [-.23, .46], [0, .65], [-.48, .42]),
    solid([.58, -.88], [.32, -.74], [.23, .46], [0, .65], [.48, .42]),
    { ...arc(.70, 11, 173, 0, .48, .47), accent: true, width: .14 },
  ], [{ ...arc(.79, 16, 164, 0, .32, .49), width: .17 },
    arc(.79, 197, 343, 0, .32, .49), bright([-.23, .32], [.23, .32])], ['#a8c6dc', '#e3f4f7']),
  'faerie-fire': look('wing-sparks', 'bloom', .56, [
    solid([-.14, .20], [-.57, .06], [-.86, -.38], [-.74, -.68], [-.37, -.58], [-.15, -.19]),
    solid([.14, .20], [.57, .06], [.86, -.38], [.74, -.68], [.37, -.58], [.15, -.19]),
    glint(0, .31, .29), glint(-.58, .37, .19), glint(.58, .37, .19),
  ], [glint(-.54, -.06, .29), glint(.47, -.14, .25), glint(0, .49, .20)], ['#d29bc2', '#fbe6ab']),
  'scorching-ray': look('three-hot-slashes', 'flash', .31, [
    { ...line([-.86, .03], [.27, -.76], [.42, -.76]), width: .18 },
    { ...bright([-.79, .46], [.59, -.52], [.76, -.52]), width: .21 },
    { ...line([-.52, .80], [.78, -.11], [.89, -.11]), width: .15 },
  ], [line([-.71, .04], [-.20, -.35]), bright([-.36, .43], [.47, -.14]), line([.13, .66], [.71, .27])]),
  shatter: look('broken-glass-rosette', 'break', .35, [
    solid([-.88, .06], [-.55, -.76], [-.13, -.18], [-.28, .04]),
    solid([.02, -.31], [.48, -.82], [.85, -.25], [.48, .15]),
    solid([.04, .07], [.57, .27], [.66, .72], [-.10, .80], [-.31, .39]),
    bright([-.55, -.62], [-.26, -.23]), bright([.19, .22], [.49, .56]),
  ], [solid([-.83, .13], [-.55, -.30], [-.35, .28]), solid([.16, -.20], [.51, -.61], [.66, -.09]),
    solid([.04, .67], [.51, .37], [.60, .59]), line([-.30, -.28], [-.05, -.66])]),
  'cone-of-cold': look('glacial-fan', 'bloom', .38, [
    solid([0, .81], [-.84, -.53], [-.57, -.66], [-.29, -.62], [0, -.84],
      [.29, -.62], [.57, -.66], [.84, -.53]),
    line([-.57, -.66], [0, .81], [.57, -.66]), bright([0, -.84], [0, .71]),
  ], [outline([0, .61], [-.66, -.43], [0, -.59], [.66, -.43]),
    bright([-.31, -.44], [0, .60], [.31, -.44])]),
  'wall-of-fire': look('flame-parapet', 'rise', .47, [
    solid([-.86, .40], [-.86, -.26], [-.65, -.63], [-.49, -.08], [-.28, -.26], [0, -.80],
      [.19, -.09], [.37, -.29], [.57, -.64], [.69, -.10], [.87, -.26], [.87, .40]),
    bright([-.82, .40], [.82, .40]), line([-.66, .63], [.66, .63]),
  ], [line([-.90, .26], [-.65, .18], [-.25, .31], [0, .20], [.24, .30], [.65, .16], [.89, .27]),
    bright([-.65, .57], [.65, .57]), glint(-.58, .01, .13), glint(.35, .01, .14)]),
  'ice-storm': look('hailstone-shower', 'break', .46, [
    solid([-.38, -.71], [.16, -.82], [.43, -.41], [.19, .08], [-.34, -.02], [-.55, -.35]),
    { ...seal(5, .29, -.54, .30), fill: true }, { ...seal(6, .31, .44, .41), fill: true }, bright([-.10, .17], [-.22, .67]),
    line([.63, -.44], [.48, -.11]), line([-.73, -.53], [-.79, -.21]),
  ], [{ ...seal(5, .34, -.48, .28), fill: true }, { ...seal(6, .30, .44, .29), fill: true },
    seal(4, .24, 0, -.33), bright([-.15, .20], [.15, .20])]),
  banishment: look('pinched-rift', 'fold', .55, [
    solid([0, -.94], [.44, -.60], [.69, -.19], [.53, .26], [0, .91], [-.53, .26], [-.69, -.19], [-.44, -.60]),
    { ...bright([0, -.86], [-.20, -.30], [.15, -.13], [-.13, .20], [.10, .44], [0, .85]), width: .17 },
    line([-.97, -.19], [-.77, -.28], [-.64, -.17]), line([.97, -.19], [.77, -.28], [.64, -.17]),
  ], [solid([0, -.82], [.23, -.37], [.12, .35], [0, .80], [-.13, .35], [-.25, -.38]),
    bright([0, -.72], [-.083, -.28], [.08, .08], [0, .73])],
  ['#866caa', '#ead3fb'], { delivery: 'rift', span: 1.88 }),
  invisibility: look('dissolving-veil', 'drift', .42, [
    solid([-.92, -.41], [-.59, -.64], [-.24, -.63], [.15, -.48], [.51, -.53], [.88, -.75],
      [.67, -.34], [.37, -.20], [.08, -.24], [-.28, -.37], [-.59, -.32], [-.86, -.12]),
    { ...bright([-.86, .10], [-.53, -.07], [-.23, -.02], [.13, .14], [.43, .13], [.64, .02]), width: .15 },
    line([-.67, .52], [-.38, .37], [-.14, .39], [.12, .53], [.34, .53]),
    line([.71, -.12], [.88, -.25]), line([.45, .51], [.61, .44]), glint(.79, .55, .09),
  ], [line([-.88, .14], [-.60, -.03], [-.32, -.02]), bright([-.16, .05], [.20, .19], [.44, .15]),
    line([.59, .08], [.85, -.05]), line([-.55, .48], [-.28, .42]), line([.32, .49], [.53, .40])],
  ['#90a9bc', '#e0ebf0'], { delivery: 'veil', span: 1.86 }),
  darkness: look('eclipsed-disc', 'grip', .54, [
    { ...seal(16, .76), fill: true },
    { ...arc(.81, 72, 277), accent: true, width: .16 },
    arc(.88, -59, 45, -.04, 0),
  ], [arc(.85, 69, 290), { ...arc(.53, 104, 218, -.10, 0), accent: true },
    line([.57, -.44], [.74, -.21]), line([.58, .35], [.66, .48])], ['#352747', '#aea2c6']),
  revivify: look('returning-heartbeat', 'rise', .60, [
    { ...bright([-.92, .04], [-.51, .04], [-.33, -.19], [-.14, .45], [.09, -.67], [.28, .15],
      [.42, .04], [.90, .04]), width: .19 },
    outline([0, -.34], [-.32, -.62], [-.65, -.58], [-.79, -.29], [-.66, .16], [0, .75],
      [.66, .16], [.79, -.29], [.65, -.58], [.32, -.62]),
  ], [bright([-.76, .16], [-.27, .16], [0, -.48], [.21, .17], [.75, .17]), glint(0, -.24, .13)], ['#bdac6d', '#fff3ca']),
  'flame-strike': look('crowned-fire-column', 'descend', .35, [
    solid([-.62, -.73], [-.34, -.48], [0, -.89], [.34, -.48], [.62, -.73], [.49, .22],
      [.63, .71], [.30, .60], [0, .83], [-.30, .60], [-.63, .71], [-.49, .22]),
    bright([0, -.58], [-.16, -.15], [.10, .18], [0, .66]), arc(.73, 12, 167, 0, .44, .45),
  ], [outline([-.66, .34], [-.31, .09], [0, .17], [.31, .09], [.66, .34], [0, .71]),
    glint(0, .22, .25), bright([-.38, .22], [-.47, -.22]), bright([.38, .22], [.47, -.22])], ['#dc8e59', '#ffec97']),
  'call-lightning': look('storm-canopy', 'descend', .33, [
    solid([-.89, -.23], [-.69, -.57], [-.37, -.53], [-.17, -.77], [.13, -.69],
      [.34, -.77], [.59, -.50], [.80, -.54], [.92, -.24], [.64, -.15], [-.70, -.16]),
    { ...bright([.11, -.51], [-.21, -.02], [.22, -.09], [-.06, .35], [.36, .25], [.04, .77]), width: .18 },
  ], [line([-.71, .43], [-.31, .55], [.02, .19], [.37, .56], [.72, .36]),
    bright([-.11, .61], [.23, .64]), line([.06, .08], [.29, -.12])]),
  silence: look('muted-waves', 'fold', .46, [
    arc(.74, 122, 239), arc(.74, -58, 57), arc(.49, 133, 224), arc(.49, -45, 45),
    { ...bright([-.76, .76], [.76, -.76]), width: .20 },
  ], [{ ...bright([-.63, .62], [.65, -.62]), width: .20 },
    arc(.64, 141, 223), arc(.64, -39, 39)], ['#8f9ab6', '#c8cce0']),
}

// У запасных рисунков семейства собственный силуэт и собственный след.
const FAMILIES: Readonly<Record<SpellEffectFamily, SpellLook>> = {
  fire: look('family-flame-tongue', 'bloom', .34, [
    solid([0, -.87], [.23, -.38], [.42, -.49], [.70, .14], [.49, .54], [0, .74], [-.50, .53], [-.65, .11],
      [-.44, -.37], [-.22, -.17]),
    bright([-.20, .48], [.17, .16], [.24, .53]),
  ], [linkEmbers(-.50, .29), linkEmbers(.13, .42)]),
  cold: look('family-ice-crystal', 'break', .40, [
    solid([0, -.86], [.42, -.49], [.33, .24], [0, .83], [-.47, .30], [-.42, -.39]),
    bright([0, -.86], [-.05, -.06], [0, .83]), line([-.47, -.43], [-.05, -.06], [.55, -.42]),
  ], [seal(4, .30, -.24, .17), seal(4, .20, .38, .35)]),
  lightning: look('family-thunderbolt', 'flash', .28, [
    solid([.28, -.88], [-.63, .14], [-.15, .10], [-.34, .83], [.58, -.23], [.09, -.17]),
    bright([.52, -.62], [.71, -.34], [.58, -.24]),
  ], [line([.22, -.44], [-.12, .02], [.11, .01], [-.11, .45])]),
  thunder: look('family-shockwave', 'pulse', .35, [
    arc(.86, -78, 79, -.18, 0), arc(.64, -66, 68, -.18, 0), arc(.39, -58, 61, -.18, 0),
  ], [arc(.83, -51, 51, -.16, 0)]),
  acid: look('family-corroding-drip', 'descend', .51, [
    solid([-.21, -.83], [.03, -.35], [.24, -.06], [.19, .29], [-.06, .51], [-.38, .49],
      [-.60, .21], [-.56, -.13]),
    arc(.74, 9, 166, 0, .50, .33), seal(5, .15, .53, .02),
  ], [arc(.80, 13, 174, 0, .47, .28), arc(.53, 192, 344, -.02, .47, .27)]),
  poison: look('family-venom-cloud', 'drift', .47, [
    solid([-.92, .30], [-.76, -.28], [-.39, -.54], [-.08, -.35], [.22, -.56], [.68, -.35],
      [.92, .28], [.70, .66], [.36, .53], [.09, .72], [-.25, .55], [-.61, .68]),
    bright([-.68, .23], [-.22, .08], [.18, .23], [.64, .05]),
  ], [
    solid([-.72, .28], [-.31, .02], [.04, .25], [.38, .07], [.71, .27],
      [.43, .46], [.02, .35], [-.39, .48]),
    arc(.66, 196, 345, 0, .24, .31),
  ], undefined, { span: 1.82 }),
  necrotic: look('family-withering-ribs', 'grip', .43, [
    line([0, -.86], [-.13, -.41], [.13, .12], [-.08, .41], [0, .81]),
    line([-.75, -.49], [-.41, -.43], [-.13, -.41], [.41, -.57], [.72, -.40]),
    line([-.69, .01], [-.38, .17], [.13, .12], [.39, .03], [.69, .24]),
    line([-.57, .52], [-.33, .65], [-.08, .41], [.35, .38], [.59, .53]),
  ], [line([-.43, .30], [-.14, .52], [.16, .44], [.46, .51])]),
  radiant: look('family-radiant-compass', 'flash', .42, [
    glint(0, 0, .86), seal(4, .48), line([-.58, -.58], [-.41, -.41]), line([.58, .58], [.41, .41]),
  ], [glint(0, 0, .35)]),
  force: look('family-force-lozenge', 'stamp', .34, [
    outline([-.83, .02], [-.29, -.69], [.63, -.53], [.86, .01], [.32, .68], [-.61, .57]),
    solid([-.78, -.08], [.34, -.16], [.78, -.05], [.48, .10], [-.61, .17]),
    bright([-.29, -.69], [.32, .68]),
  ], [line([-.61, .18], [-.22, .54], [.36, .54], [.67, .16])]),
  psychic: look('family-thought-splinter', 'break', .46, [
    solid([-.96, -.06], [-.59, -.17], [-.23, -.04], [.02, -.31], [.24, -.06],
      [.75, -.19], [.96, .05], [.52, .18], [.19, .05], [-.03, .32], [-.27, .05], [-.67, .18]),
    bright([-.66, .06], [-.20, .06], [.19, -.08], [.65, -.08]),
    line([-.65, -.23], [-.18, .17], [.20, -.21], [.67, .20]),
  ], [line([-.61, .12], [-.22, -.09], [.17, .13], [.56, -.10]), bright([-.34, .31], [.02, -.22], [.35, .34])]),
  healing: look('family-simple-suture', 'rise', .49, [
    solid([-.21, -.76], [.21, -.76], [.21, -.22], [.76, -.22], [.76, .22], [.21, .22],
      [.21, .76], [-.21, .76], [-.21, .22], [-.76, .22], [-.76, -.22], [-.21, -.22]),
    bright([0, -.53], [0, .53]),
  ], [line([-.31, .08], [.31, .08]), line([0, -.23], [0, .39])]),
  protection: look('family-ward-arch', 'stamp', .32, [
    line([-.76, .71], [-.76, -.20], [-.58, -.59], [-.24, -.80], [.24, -.80], [.58, -.59],
      [.76, -.20], [.76, .71]),
    bright([-.61, .69], [.61, .69]), arc(.56, 196, 346, 0, -.13, .72),
  ], [line([-.57, .42], [-.57, .63], [.57, .63], [.57, .42])]),
  control: look('family-crossed-bars', 'grip', .44, [
    outline([-.72, -.63], [.72, -.63], [.72, .63], [-.72, .63]),
    line([-.31, -.63], [-.31, .63]), line([.31, -.63], [.31, .63]), bright([-.72, .02], [.72, .02]),
  ], [line([-.50, .12], [.50, .12]), line([-.22, -.13], [-.22, .37]), line([.22, -.13], [.22, .37])]),
  teleport: look('family-passage-door', 'travel', .47, [
    outline([-.62, .76], [-.62, -.58], [.20, -.80], [.20, .55]),
    outline([-.20, .57], [-.20, -.54], [.62, -.73], [.62, .74]), bright([-.07, .05], [.39, .05]),
  ], [line([-.58, .61], [-.06, .41], [.60, .61])]),
  summon: look('family-conjuration-sigil', 'rise', .48, [
    seal(6, .85), seal(3, .70), seal(3, .65, 0, 0, 90), glint(0, 0, .20),
  ], [seal(6, .57), seal(3, .36)]),
  earth: look('family-fault-rock', 'stamp', .48, [
    solid([-.91, .62], [-.53, -.45], [-.24, -.17], [.04, -.78], [.56, -.54], [.88, .61]),
    line([-.53, -.45], [-.15, .29], [.36, .10], [.56, -.54]), bright([-.67, .43], [.60, .44]),
  ], [line([-.83, .38], [-.32, .18], [-.12, .39], [.41, .30], [.80, .46])]),
  wind: look('family-wind-funnel', 'orbit', .44, [
    solid([-.82, .74], [-.57, .28], [-.34, -.10], [-.28, -.72], [.28, -.72], [.34, -.10],
      [.57, .28], [.82, .74], [.36, .58], [0, .82], [-.36, .58]),
    bright([-.48, .40], [-.18, .05], [.16, -.28], [.45, -.56]),
    line([-.22, .62], [-.05, .22], [.08, -.18], [.18, -.55]),
  ], [line([-.62, .58], [-.24, .22], [.12, -.10], [.48, -.38]), arc(.58, 198, 345, 0, .13, .52)], undefined, { span: 1.76 }),
  water: look('family-cresting-wave', 'weave', .51, [
    line([-.87, .45], [-.58, .42], [-.42, .11], [-.25, -.24], [.02, -.52], [.41, -.56],
      [.72, -.35], [.32, -.25], [.25, .10], [.50, .37], [.90, .36]),
    bright([-.80, .65], [-.22, .59], [.27, .72], [.81, .60]),
  ], [line([-.76, .42], [-.46, .31], [-.16, .42], [.16, .53], [.49, .40], [.79, .42])]),
  swarm: look('family-winged-swarm', 'orbit', .43, [
    solid([-.69, -.28], [-.85, -.68], [-.46, -.59], [-.32, -.28], [-.16, -.55], [.15, -.65], [.08, -.28], [-.32, -.16]),
    seal(4, .19, .50, -.19), seal(4, .20, -.03, .40), seal(4, .16, .56, .50),
  ], [seal(4, .14, -.38, .15), seal(4, .15, .09, .39), seal(4, .12, .46, .31)]),
  weapon: look('family-crossguard', 'arc', .33, [
    solid([-.51, .50], [.33, -.58], [.69, -.75], [.58, -.31], [-.29, .61]),
    bright([-.63, .25], [-.22, .62]), line([-.47, .43], [-.76, .73]),
  ], [line([-.58, .40], [-.32, .02], [.28, -.36], [.71, -.46])]),
  illusion: look('family-offset-masks', 'weave', .41, [
    outline([-.83, -.38], [.17, -.58], [.27, .26], [-.10, .66], [-.62, .53]),
    outline([-.30, -.29], [.70, -.48], [.81, .36], [.44, .76], [-.06, .66]),
    bright([-.65, -.06], [-.42, -.10]), line([.27, -.03], [.54, -.04]),
  ], [line([-.46, .04], [-.23, .36], [.16, .48]), line([.16, .17], [.34, .44], [.65, .49])]),
  divination: look('family-open-eye', 'orbit', .53, [
    outline([-.86, 0], [-.57, -.35], [0, -.52], [.57, -.35], [.86, 0], [.57, .35], [0, .52], [-.57, .35]),
    seal(10, .29), bright([0, -.24], [0, .24]),
  ], [arc(.57, 20, 160, 0, .02, .6), glint(0, 0, .17)]),
  light: look('family-lantern', 'bloom', .47, [
    solid([-.42, -.39], [.42, -.39], [.58, .29], [.36, .64], [-.36, .64], [-.58, .29]),
    outline([-.28, -.42], [-.18, -.76], [.18, -.76], [.28, -.42]),
    bright([-.34, -.34], [.34, -.34]), glint(0, .10, .26),
  ], [glint(0, .11, .38)]),
  darkness: look('family-shadow-maw', 'grip', .51, [
    arc(.83, 49, 305),
    line([-.45, -.64], [-.38, -.28], [-.14, -.34], [-.12, -.07], [.17, -.35], [.39, -.56]),
    line([-.35, .68], [-.25, .42], [-.05, .57], [.09, .31], [.31, .51]),
  ], [arc(.67, 75, 274), arc(.40, 113, 245)]),
  environment: look('family-landscape-lines', 'weave', .58, [
    line([-.87, .46], [-.54, -.26], [-.28, .03], [.01, -.62], [.23, -.49], [.53, .24], [.83, .21]),
    line([-.81, .54], [-.44, .52], [-.12, .35], [.26, .45], [.47, .66], [.84, .63]),
    bright([-.16, -.23], [.02, -.12], [.22, -.26]),
  ], [line([-.67, .47], [-.43, .42], [-.12, .31], [.24, .37], [.45, .53], [.69, .56])]),
  enchantment: look('family-braided-knot', 'orbit', .45, [
    outline([-.81, .14], [-.65, -.30], [-.28, -.42], [.20, .02], [.54, .32], [.74, .22],
      [.84, -.15], [.64, -.42], [.38, -.42], [-.18, .08], [-.59, .44]),
    bright([-.60, .30], [-.36, .29], [-.13, .09], [.10, -.14]),
  ], [line([-.52, -.04], [-.25, -.14], [.06, .07], [.36, .21], [.54, .15])]),
  restoration: look('family-repaired-shell', 'bloom', .46, [
    outline([0, -.85], [.68, -.45], [.69, .34], [.12, .78], [-.63, .45], [-.73, -.28]),
    bright([-.55, .20], [-.14, -.21], [.05, .04], [.58, -.37]),
    line([-.53, .28], [-.18, .16], [.12, .31], [.57, .05]),
  ], [line([-.46, .19], [-.13, -.10], [.06, .10], [.43, -.19]), glint(.07, .10, .14)]),
  invisibility: look('family-fading-outline', 'drift', .53, [
    line([-.62, .67], [-.78, .15], [-.52, -.45], [-.08, -.73], [.38, -.50]),
    line([-.31, .61], [-.45, .17], [-.26, -.24], [.05, -.41]),
    line([.27, .46], [.51, .26]), line([.53, .01], [.70, -.18]), glint(.63, .53, .13),
  ], [line([-.48, .52], [-.60, .23]), line([-.39, .05], [-.20, -.15]), line([.23, .19], [.34, .04])]),
  flight: look('family-wing-updraft', 'rise', .46, [
    line([-.89, .43], [-.59, -.08], [-.47, -.55], [-.26, -.41], [0, .14], [.27, -.40], [.50, -.57], [.60, -.07], [.89, .43]),
    bright([-.49, .59], [0, .23], [.49, .59]), line([-.30, .76], [0, .55], [.30, .76]),
  ], [line([-.51, .46], [0, .26], [.51, .46])]),
  mobility: look('family-travel-steps', 'travel', .36, [
    solid([-.76, .50], [-.60, .20], [-.31, .13], [-.22, .34], [-.45, .66], [-.69, .71]),
    solid([.02, .04], [.11, -.26], [.43, -.41], [.58, -.30], [.49, -.02], [.24, .16]),
    bright([-.54, -.09], [-.01, -.41], [.54, -.62], [.82, -.57]),
  ], [line([-.54, .57], [-.32, .40]), line([.19, .06], [.40, -.11])]),
  transmutation: look('family-morphing-facets', 'weave', .49, [
    outline([-.85, .50], [-.61, -.49], [-.05, -.41], [.04, .42]),
    seal(3, .67, .16, -.03, -18),
    bright([-.55, .30], [-.15, -.03], [.30, .04], [.70, -.13]),
  ], [outline([-.45, .35], [-.16, -.18], [.35, -.30], [.42, .36])]),
  communication: look('family-echo-glyph', 'rise', .44, [
    line([-.84, .38], [-.55, .38], [-.33, .11], [-.48, -.07], [-.72, -.04]),
    arc(.65, -75, 75, -.31, .05, .72), arc(.82, -72, 72, .02, .05, .88),
  ], [arc(.50, -64, 63, -.15, .12, .82)]),
  utility: look('family-four-corners', 'stamp', .45, [
    line([-.77, -.28], [-.77, -.64], [-.30, -.64]), line([.31, -.64], [.77, -.64], [.77, -.28]),
    line([.77, .28], [.77, .64], [.31, .64]), line([-.30, .64], [-.77, .64], [-.77, .28]), glint(0, 0, .34),
  ], [seal(4, .43, 0, 0, 45)]),
  school: look('family-school-seal', 'orbit', .50, [
    seal(7, .79), line([-.32, .34], [0, -.42], [.37, .35]), bright([-.23, .12], [.27, .12]),
  ], [arc(.45, 10, 168, 0, .06, .65)]),
}

function linkEmbers(x: number, y: number): SpellLookStroke {
  return bright([x, y], [x + .19, y - .12], [x + .30, y - .04])
}

const CHANNELS = {
  touch: {
    movement: 'grip', peak: .31,
    stroke: bright([-.62, -.25], [-.37, .14], [0, .36], [.37, .14], [.62, -.25]),
    residue: bright([-.39, 0], [0, .26], [.39, 0]),
  },
  blessing: {
    movement: 'bloom', peak: .47,
    stroke: glint(0, -.16, .62),
    residue: glint(0, -.17, .44),
  },
  curse: {
    movement: 'fold', peak: .41,
    stroke: { ...solid([-.65, -.38], [-.24, -.13], [0, -.34], [.24, -.13], [.65, -.38], [0, .62]), accent: true },
    residue: bright([-.49, -.18], [-.18, .07], [0, .44], [.18, .07], [.49, -.18]),
  },
  summon: {
    movement: 'rise', peak: .53,
    stroke: { ...seal(3, .67), accent: true },
    residue: { ...arc(.65, 0, 310, 0, .24, .52), accent: true },
  },
  travel: {
    movement: 'travel', peak: .37,
    stroke: bright([-.66, -.06], [.66, -.06], [.25, -.43], [.66, -.06], [.25, .32]),
    residue: bright([-.65, .23], [-.20, .23], [.12, -.07], [.61, -.07]),
  },
  divination: {
    movement: 'orbit', peak: .48,
    stroke: { ...outline([-.70, -.03], [-.35, -.39], [0, -.54], [.35, -.39], [.70, -.03],
      [.35, .29], [0, .37], [-.35, .29]), accent: true },
    residue: { ...seal(8, .40), accent: true },
  },
  focus: {
    movement: 'focus',
    peak: .44,
    stroke: { ...solid([-.59, -.34], [0, -.12], [.59, -.34], [.27, 0], [.59, .34], [0, .12],
      [-.59, .34], [-.27, 0]), accent: true },
    residue: { ...seal(4, .33, 0, .05, 45), accent: true },
  },
} as const satisfies Readonly<Record<SpellLookChannel, {
  movement: keyof typeof motions
  peak: number
  stroke: SpellLookStroke
  residue: SpellLookStroke
}>>

const catalogById = new Map(catalog.spells.map((spell) => [spell.id, spell]))
const recordedMechanics: Readonly<Record<string, { [field: string]: unknown; kind?: string; target?: string }>> = mechanics.spells
const channelLooks = new WeakMap<SpellLook, Partial<Record<SpellLookChannel, SpellLook>>>()
const explicitChannels: Readonly<Record<string, SpellLookChannel>> = {
  touch: 'touch', blessing: 'blessing', curse: 'curse', summon: 'summon',
  travel: 'travel', teleport: 'travel', divination: 'divination', focus: 'focus',
}
const blessingFamilies = new Set(['healing', 'protection', 'restoration', 'invisibility'])
const curseFamilies = new Set(['control', 'necrotic', 'psychic', 'poison', 'darkness'])

function channelRole(spellId: string, family: string, channelType: string): SpellLookChannel {
  if (Object.hasOwn(explicitChannels, channelType)) return explicitChannels[channelType]
  if (family === 'summon') return 'summon'
  if (family === 'teleport' || family === 'flight' || (family === 'mobility' && spellId !== 'haste')) return 'travel'
  if (family === 'divination') return 'divination'

  const spell = catalogById.get(spellId)
  const override = recordedMechanics[spellId]
  if (spell?.rangeText.toLocaleLowerCase('ru').startsWith('касание')) return 'touch'
  if (channelType === 'healing' || spellId === 'haste' || blessingFamilies.has(family)) return 'blessing'

  const kind = override?.kind ?? spell?.kind
  const target = override?.target ?? spell?.target
  if (kind === 'debuff' || target === 'enemy' || curseFamilies.has(family)) return 'curse'
  if (kind === 'buff') return 'blessing'
  return 'focus'
}

/** Общий рисунок для обеих досок. Дальность и область продолжают приходить из события. */
export function astohanSpellLook(spellId: string, family: string, channelType?: string): SpellLook {
  const id = spellId.trim().toLowerCase()
  const signature = Object.hasOwn(SIGNATURES, id) ? SIGNATURES[id] : undefined
  const base = signature ?? (Object.hasOwn(FAMILIES, family) ? FAMILIES[family as SpellEffectFamily] : FAMILIES.school)
  const channel = channelType ? channelRole(id, family, channelType) : undefined
  if (!channel) return base

  // Готовый рисунок переиспользуется во всех кадрах и у всех целей.
  let variants = channelLooks.get(base)
  if (!variants) {
    variants = {}
    channelLooks.set(base, variants)
  }
  const variant = CHANNELS[channel]
  return variants[channel] ??= signature
    ? { ...signature, channel }
    : {
        ...base,
        key: base.key + ':' + channel,
        channel,
        strokes: [base.strokes[0], { ...variant.stroke, width: .13 }, ...base.strokes.slice(1)],
        residue: [{ ...variant.residue, width: .16 }, ...base.residue],
        motion: motions[variant.movement],
        peak: variant.peak,
      }
}

function unit(value: number) {
  return Math.min(1, Math.max(0, value))
}

function ease(value: number) {
  const t = unit(value)
  return t * t * (3 - 2 * t)
}

/** Локальный ход эффекта от появления знака до угасания следа. Подъём положителен. */
export function astohanSpellLookFrame(
  look: SpellLook, progress: number, detail: 'full' | 'reduced' | 'minimal', reduced = false,
): { scale: number; rotation: number; rise: number; opacity: number; residueOpacity: number } {
  const phase = unit(Number.isFinite(progress) ? progress : 0)
  const { motion, peak } = look
  const gather = ease(phase / peak)
  const settle = ease((phase - peak) / (1 - peak))
  const movingScale = motion.start + (motion.impact - motion.start) * gather + (motion.settle - motion.impact) * settle
  const amplitude = reduced ? 0 : detail === 'minimal' ? .28 : detail === 'reduced' ? .64 : 1

  const appearance = ease(phase / Math.min(.17, peak * .48))
  const bodyEnd = Math.max(.55, peak)
  const disappearance = ease((phase - bodyEnd) / (.92 - bodyEnd))
  const residueStart = .26 + peak * .42
  const residueIn = ease((phase - residueStart) / .19)
  const residueOut = 1 - ease((phase - .94) / .06)

  return {
    scale: 1 + (movingScale - 1) * amplitude,
    rotation: motion.turn * (gather * .69 + settle * .31) * amplitude,
    rise: motion.lift * (gather * .53 + settle * .47) * amplitude,
    opacity: appearance * (1 - disappearance) * (reduced ? .79 : .94),
    residueOpacity: residueIn * residueOut * (detail === 'minimal' ? .51 : .76),
  }
}
