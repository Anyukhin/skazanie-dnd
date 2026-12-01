import catalog from '../data/dndsu-spells-0-6.json'
import mechanics from '../data/dndsu-spell-mechanics-overrides.json'
import type { SpellEffectFamily } from './spell-effects'

export type SpellLookPoint = readonly [number, number]

export type SpellLookStroke = {
  points: readonly SpellLookPoint[]
  closed?: boolean
  accent?: boolean
  width?: number
}

type SpellLookChannel = 'touch' | 'blessing' | 'curse' | 'summon' | 'travel' | 'divination' | 'focus'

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
}

const line = (...points: SpellLookPoint[]): SpellLookStroke => ({ points })
const bright = (...points: SpellLookPoint[]): SpellLookStroke => ({ points, accent: true })
const outline = (...points: SpellLookPoint[]): SpellLookStroke => ({ points, closed: true })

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
): SpellLook {
  const [primary, accent] = colors ?? []
  return { key, motion: motions[movement], peak, strokes, residue, primary, accent }
}

// Первый штрих каждого рисунка читается и при минимальной детализации.
const SIGNATURES: Readonly<Record<string, SpellLook>> = {
  'magic-missile': look('three-darts', 'flash', .28, [
    outline([-.72, .38], [.75, -.25], [.33, .27], [.06, .18]),
    line([-.9, -.03], [.35, -.62], [.14, -.22]),
    line([-.19, .76], [.9, .26], [.66, .64]), glint(.71, -.29, .17),
  ], [line([-.56, .29], [-.18, .14]), line([-.36, .47], [.02, .32]), line([-.13, .59], [.25, .44])]),
  'fire-bolt': look('ember-comet', 'arc', .32, [
    outline([.78, -.14], [.43, -.48], [.06, -.41], [-.22, -.13], [-.87, .02], [-.49, .19], [-.71, .39], [.32, .34], [.62, .21]),
    bright([-.29, .11], [.15, .03], [.42, -.17]), glint(.40, -.15, .19),
  ], [line([-.72, .38], [-.29, .18], [.03, .21]), glint(.48, .10, .12)]),
  'sacred-flame': look('descending-candle', 'descend', .39, [
    outline([0, -.86], [.15, -.47], [.34, -.63], [.57, -.09], [.36, .43], [0, .62], [-.38, .43], [-.51, .06]),
    bright([0, -.53], [0, .41]), arc(.73, 17, 163, 0, .51, .29),
  ], [bright([-.41, .37], [.42, .37]), glint(0, .12, .19)], ['#edbd5d', '#fff6c9']),
  'guiding-bolt': look('eight-ray-star', 'flash', .34, [
    outline([0, -.88], [.12, -.25], [.58, -.58], [.26, -.11], [.88, 0], [.26, .11], [.58, .58], [.12, .25],
      [0, .88], [-.12, .25], [-.58, .58], [-.26, .11], [-.88, 0], [-.26, -.11], [-.58, -.58], [-.12, -.25]),
    seal(8, .33), bright([-.75, .2], [-.31, .1]),
  ], [glint(0, 0, .39), arc(.56, 212, 315)]),
  'healing-word': look('voice-ripples', 'rise', .43, [
    arc(.76, 207, 333, 0, .28),
    arc(.60, 210, 330, 0, .48), arc(.41, 214, 326, 0, .63), glint(0, .49, .14),
  ], [arc(.57, 216, 324, 0, .49), glint(0, .37, .13)]),
  'cure-wounds': look('closing-stitches', 'grip', .37, [
    line([-.85, 0], [-.63, -.19], [-.45, .19], [-.22, -.22], [0, .21], [.22, -.22], [.45, .19], [.63, -.19], [.85, 0]),
    arc(.74, 199, 341, 0, .18, .79), arc(.74, 19, 161, 0, -.18, .79), glint(0, 0, .27),
  ], [bright([-.57, .04], [-.29, .04]), bright([-.13, .04], [.13, .04]), bright([.29, .04], [.57, .04])]),
  bless: look('three-point-diadem', 'bloom', .45, [
    outline([-.76, -.29], [-.36, -.06], [0, -.67], [.36, -.06], [.76, -.29], [.51, .51], [-.51, .51]),
    bright([-.54, .27], [.54, .27]), glint(0, -.08, .22),
  ], [seal(3, .53, 0, .11), glint(0, .12, .17)], ['#dfb861', '#fff0a8']),
  bane: look('sinking-trident', 'descend', .48, [
    line([-.76, -.41], [-.52, .13], [-.24, .27], [0, .73], [.24, .27], [.52, .13], [.76, -.41]),
    bright([0, -.58], [0, .73]), line([-.22, .45], [0, .73], [.22, .45]),
  ], [line([-.49, .04], [0, .53], [.49, .04]), glint(0, .13, .15)], ['#a987cd', '#dbb8f5']),
  shield: look('ward-buckler', 'stamp', .24, [
    outline([-.69, -.54], [0, -.82], [.69, -.54], [.56, .18], [.28, .52], [0, .8], [-.28, .52], [-.56, .18]),
    bright([0, -.55], [0, .53]), line([-.47, -.24], [.47, -.24]),
  ], [line([-.57, -.25], [-.41, .24], [0, .61], [.41, .24], [.57, -.25])]),
  'mage-armor': look('arcane-cuirass', 'weave', .49, [
    outline([-.79, -.32], [-.56, -.66], [-.24, -.76], [0, -.46], [.24, -.76], [.56, -.66], [.79, -.32],
      [.49, -.12], [.56, .66], [0, .81], [-.56, .66], [-.49, -.12]),
    line([-.44, .06], [0, .24], [.44, .06]), bright([-.43, .34], [0, .49], [.43, .34]),
  ], [line([-.44, .07], [0, .26], [.44, .07]), line([-.39, .41], [0, .57], [.39, .41])]),
  thunderwave: look('pressure-front', 'pulse', .30, [
    arc(.81, 198, 342, 0, .39, 1.13),
    arc(.63, 200, 340, 0, .55, 1.08), arc(.40, 208, 332, 0, .65), bright([-.61, .23], [0, .06], [.61, .23]),
  ], [arc(.86, 194, 346, 0, .33, .62)]),
  'burning-hands': look('flame-fan', 'bloom', .30, [
    outline([0, .74], [-.62, .17], [-.86, -.52], [-.48, -.21], [-.53, -.69], [-.16, -.30],
      [0, -.88], [.17, -.30], [.53, -.69], [.48, -.21], [.86, -.52], [.62, .17]),
    bright([-.47, .18], [0, .63], [.47, .18]),
  ], [line([-.57, -.09], [-.38, .18], [-.17, .27]), line([.57, -.09], [.38, .18], [.17, .27])]),
  sleep: look('drowsing-crescent', 'drift', .53, [
    outline([.18, -.76], [-.28, -.72], [-.58, -.41], [-.65, .02], [-.49, .42], [-.15, .62], [.26, .65],
      [.62, .43], [.23, .36], [-.01, .17], [-.17, -.11], [-.13, -.42]),
    glint(.56, -.34, .25), glint(.62, .04, .13),
  ], [line([.18, -.49], [-.16, -.34], [-.29, -.06], [-.22, .19], [.03, .35], [.33, .28])], ['#9dabe1', '#e2e3ff']),
  web: look('radial-web', 'weave', .43, [
    seal(8, .82), seal(8, .54), seal(8, .26),
    bright([-.82, 0], [.82, 0]), line([0, -.82], [0, .82]),
    line([-.58, -.58], [.58, .58]), line([.58, -.58], [-.58, .58]),
  ], [seal(8, .48), line([-.48, 0], [.48, 0]), line([0, -.48], [0, .48])]),
  'hold-person': look('closing-shackles', 'grip', .36, [
    outline([-.87, -.51], [-.24, -.51], [-.24, -.24], [-.61, -.24], [-.61, .24], [-.24, .24], [-.24, .51], [-.87, .51]),
    outline([.87, -.51], [.24, -.51], [.24, -.24], [.61, -.24], [.61, .24], [.24, .24], [.24, .51], [.87, .51]),
    bright([-.29, 0], [-.10, 0], [.10, 0], [.29, 0]),
  ], [seal(4, .23, -.33, .02), seal(4, .23, .33, .02), bright([-.14, .02], [.14, .02])]),
  'spiritual-weapon': look('floating-mace', 'rise', .38, [
    outline([-.11, .72], [.07, -.17], [.27, -.33], [.42, -.67], [.62, -.67], [.72, -.34], [.50, -.06],
      [.31, -.03], [.05, .77]),
    bright([.31, -.45], [.62, -.30]), arc(.66, 12, 169, -.08, .31, .60),
  ], [outline([-.12, .62], [.08, -.15], [.26, -.26], [.19, -.02], [0, .68]), glint(.42, -.22, .18)]),
  'spirit-guardians': look('sentinel-wings', 'orbit', .51, [
    outline([0, .36], [-.24, .10], [-.72, .01], [-.87, -.21], [-.82, -.63], [-.46, -.38], [-.22, -.33],
      [0, -.05], [.22, -.33], [.46, -.38], [.82, -.63], [.87, -.21], [.72, .01], [.24, .10]),
    glint(0, -.39, .19), arc(.74, 18, 162, 0, .36, .55),
  ], [arc(.71, 18, 162, 0, .27, .55), glint(0, .15, .23)]),
  'lightning-bolt': look('forked-discharge', 'flash', .25, [
    { ...line([-.87, .57], [-.13, .07], [-.38, -.15], [.20, -.19], [.06, -.40], [.87, -.62]), width: .09 },
    bright([-.13, .07], [.25, .38], [.38, .16], [.79, .27]),
  ], [line([-.53, .30], [-.04, .03], [-.24, -.13], [.31, -.28])]),
  fireball: look('cinder-sun', 'pulse', .36, [
    seal(12, .55),
    line([-.85, -.19], [-.73, -.11], [-.88, .07]), line([-.2, -.79], [-.09, -.64], [.08, -.88]),
    line([.84, -.31], [.67, -.10], [.86, -.04]), line([.23, .78], [.10, .64], [-.06, .87]),
    glint(0, 0, .29),
  ], [arc(.79, 14, 145), arc(.72, 187, 313), glint(-.28, .21, .13), glint(.37, -.11, .11)]),
  counterspell: look('severed-rune', 'fold', .31, [
    line([-.63, .01], [-.36, -.61], [.28, -.68], [.52, -.47]),
    line([.68, -.20], [.59, .38], [.14, .71], [-.42, .67], [-.58, .42]),
    { ...bright([-.73, .68], [.71, -.70]), width: .089 },
  ], [line([-.65, .53], [-.32, .20]), line([.25, -.22], [.59, -.55])]),
  haste: look('triple-speed-chevron', 'travel', .28, [
    line([-.66, -.65], [.10, 0], [-.66, .65]), line([-.27, -.65], [.49, 0], [-.27, .65]),
    bright([.14, -.65], [.90, 0], [.14, .65]),
  ], [line([-.65, -.23], [-.22, -.23]), line([-.42, .06], [.16, .06]), line([-.20, .32], [.46, .32])]),
  'misty-step': look('mist-gates', 'travel', .44, [
    arc(.76, 94, 272, 0, 0, 1.12),
    arc(.64, -87, 88, .07, 0, 1.09),
    bright([-.49, .10], [.09, .10], [.34, -.12], [.18, -.32]), glint(.39, .4, .12),
  ], [arc(.63, 18, 151, .04, .02, .86), arc(.53, 201, 300, -.11, .01)]),
  'eldritch-blast': look('splintered-meteor', 'break', .29, [
    outline([-.81, .51], [-.56, -.10], [-.12, -.04], [.26, -.46], [.76, -.80], [.61, -.26], [.78, .06], [.19, .24]),
    bright([-.52, .33], [.47, -.26]), seal(3, .23, .49, .46, 46),
  ], [seal(3, .26, -.25, .2, 35), seal(3, .20, .37, -.04, 51)], ['#b77bdc', '#f2b5ff']),
  hex: look('inverted-eye', 'fold', .41, [
    outline([-.80, -.18], [-.44, -.55], [0, -.46], [.44, -.55], [.80, -.18], [.43, .23], [0, .66], [-.43, .23]),
    seal(4, .27, 0, -.11), bright([0, -.32], [0, .15]),
  ], [line([-.51, .04], [0, .46], [.51, .04]), seal(4, .15, 0, -.09)], ['#a571c8', '#e4adf2']),
  'hunter-s-mark': look('split-antlers', 'stamp', .40, [
    line([-.86, -.57], [-.63, -.11], [-.44, .04], [-.45, -.44], [-.34, .14], [0, .54], [.34, .14],
      [.45, -.44], [.44, .04], [.63, -.11], [.86, -.57]),
    bright([0, .35], [0, .77]), seal(4, .23, 0, -.12),
  ], [line([-.57, -.30], [-.37, .21], [0, .54], [.37, .21], [.57, -.30]),
    bright([-.35, -.34], [-.37, .21]), bright([.35, -.34], [.37, .21])], ['#d9b467', '#fff1ac']),
  entangle: look('thorn-vines', 'weave', .51, [
    line([-.74, .65], [-.62, .26], [-.19, .18], [.13, -.12], [.11, -.54], [.48, -.85]),
    line([.74, .67], [.67, .29], [.37, .17], [-.22, .10], [-.41, -.22], [-.37, -.58], [-.68, -.77]),
    bright([-.60, .29], [-.36, .39], [-.29, .19]), line([.39, .17], [.40, -.08], [.52, -.02]),
  ], [line([-.61, .43], [-.39, .18], [0, .11], [.36, -.1]), line([.50, .57], [.36, .27], [.10, .18])], ['#7ca761', '#c9db97']),
  moonbeam: look('moon-columns', 'descend', .55, [
    line([-.65, -.78], [-.40, .53], [0, .77], [.40, .53], [.65, -.78]),
    bright([-.29, -.74], [-.13, .45]), bright([.31, -.74], [.13, .45]), arc(.55, 14, 166, 0, .48, .45),
  ], [arc(.69, 19, 160, 0, .30, .52), arc(.69, 190, 348, 0, .30, .40)], ['#a8c6dc', '#e3f4f7']),
  'faerie-fire': look('wing-sparks', 'bloom', .56, [
    outline([0, .52], [-.50, .25], [-.84, -.29], [-.63, -.63], [-.24, -.40], [0, -.13],
      [.24, -.40], [.63, -.63], [.84, -.29], [.50, .25]),
    glint(-.55, -.16, .18), glint(.50, -.14, .21), glint(0, .18, .16),
  ], [glint(-.44, .12, .18), glint(.43, .12, .16), glint(0, .42, .14)], ['#d29bc2', '#fbe6ab']),
  'scorching-ray': look('three-hot-slashes', 'flash', .31, [
    line([-.86, .03], [.27, -.76], [.42, -.76]), bright([-.79, .46], [.59, -.52], [.76, -.52]),
    line([-.52, .80], [.78, -.11], [.89, -.11]),
  ], [line([-.60, .21], [-.01, -.20]), line([-.20, .41], [.42, -.03]), line([.20, .51], [.67, .18])]),
  shatter: look('broken-glass-rosette', 'break', .35, [
    outline([-.84, .09], [-.53, -.71], [.05, -.52], [.42, -.78], [.81, -.21],
      [.48, .25], [.64, .66], [-.07, .78], [-.30, .42], [-.72, .48]),
    bright([-.53, -.71], [-.12, -.17], [.24, -.27], [.07, .18], [.48, .25]),
    line([-.30, .42], [-.12, -.17], [-.84, .09]),
  ], [outline([-.59, .10], [-.40, -.24], [-.21, .23]), seal(3, .22, .39, -.18, 24), seal(3, .18, .31, .43, 29)]),
  'cone-of-cold': look('glacial-fan', 'bloom', .38, [
    outline([0, .81], [-.84, -.53], [-.57, -.66], [-.29, -.62], [0, -.84],
      [.29, -.62], [.57, -.66], [.84, -.53]),
    line([-.57, -.66], [0, .81], [.57, -.66]), bright([0, -.84], [0, .71]),
  ], [line([-.63, -.42], [-.39, -.18], [-.27, -.35]), line([.63, -.42], [.39, -.18], [.27, -.35])]),
  'wall-of-fire': look('flame-parapet', 'rise', .47, [
    line([-.86, .40], [-.86, -.26], [-.65, -.63], [-.49, -.08], [-.28, -.26], [0, -.80],
      [.19, -.09], [.37, -.29], [.57, -.64], [.69, -.10], [.87, -.26], [.87, .40]),
    bright([-.82, .40], [.82, .40]), line([-.58, .57], [.59, .57]),
  ], [line([-.84, .38], [-.47, .32], [-.13, .44], [.26, .34], [.84, .40]), bright([-.51, .56], [.48, .56])]),
  'ice-storm': look('hailstone-shower', 'break', .46, [
    outline([-.38, -.71], [.16, -.82], [.43, -.41], [.19, .08], [-.34, -.02], [-.55, -.35]),
    seal(5, .29, -.54, .30), seal(6, .31, .44, .41), bright([-.10, .17], [-.22, .67]),
    line([.63, -.44], [.48, -.11]), line([-.73, -.53], [-.79, -.21]),
  ], [seal(5, .25, -.44, .29), seal(6, .22, .35, .40), glint(.05, .21, .13)]),
  banishment: look('pinched-rift', 'fold', .50, [
    outline([0, -.86], [.39, -.54], [.64, -.18], [.44, .22], [0, .85], [-.46, .21], [-.61, -.12], [-.33, -.50]),
    bright([0, -.78], [-.19, -.12], [.19, .20], [0, .76]),
    line([-.83, -.36], [-.62, -.21]), line([.84, .32], [.56, .22]),
  ], [outline([0, -.47], [.16, -.1], [0, .55], [-.14, .08])], ['#ab87ca', '#ead3fb']),
  invisibility: look('dissolving-veil', 'drift', .46, [
    line([-.84, .09], [-.65, -.20], [-.45, -.48], [-.18, -.62], [.08, -.60], [.26, -.37]),
    line([-.53, .34], [-.30, .02], [-.03, -.10], [.19, -.06], [.39, .12]),
    line([.18, .57], [.36, .40], [.59, .51]), glint(.63, -.21, .13), glint(.78, .14, .10),
  ], [line([-.52, .29], [-.25, .11]), line([-.03, .08], [.19, .16]), line([.43, .30], [.58, .39])], ['#90a9bc', '#e0ebf0']),
  darkness: look('eclipsed-disc', 'grip', .54, [
    arc(.78, 40, 320),
    arc(.75, -38, 38, -.20, 0), arc(.52, 108, 252, -.02, .01),
  ], [arc(.72, 70, 286), arc(.52, 118, 237, -.07, 0)], ['#76699f', '#afa0cb']),
  revivify: look('returning-heartbeat', 'rise', .60, [
    line([-.90, .04], [-.51, .04], [-.33, -.19], [-.14, .45], [.09, -.67], [.28, .15], [.42, .04], [.89, .04]),
    arc(.74, 187, 349, 0, .17, 1.05), arc(.72, 14, 163, 0, -.02, .81), glint(.31, -.36, .21),
  ], [bright([-.64, .07], [-.22, .07], [0, -.22], [.22, .07], [.62, .07]), glint(0, -.13, .16)], ['#bdac6d', '#fff3ca']),
  'flame-strike': look('crowned-fire-column', 'descend', .35, [
    outline([-.55, -.75], [-.28, -.47], [0, -.86], [.28, -.47], [.55, -.75], [.43, -.11],
      [.23, .63], [0, .84], [-.24, .59], [-.44, -.10]),
    bright([0, -.57], [-.13, -.10], [.08, .20], [0, .62]), arc(.67, 12, 167, 0, .44, .45),
  ], [arc(.75, 15, 164, 0, .36, .52), glint(0, .20, .24)], ['#dc8e59', '#ffec97']),
  'call-lightning': look('storm-canopy', 'descend', .33, [
    line([-.85, -.21], [-.67, -.51], [-.37, -.45], [-.17, -.70], [.13, -.62],
      [.34, -.71], [.57, -.45], [.78, -.47], [.88, -.18]),
    { ...bright([.11, -.51], [-.21, -.02], [.22, -.09], [-.06, .35], [.36, .25], [.04, .77]), width: .083 },
  ], [line([-.31, .55], [.02, .34], [.37, .56]), line([-.12, .65], [.14, .65])]),
  silence: look('muted-waves', 'fold', .46, [
    arc(.74, 122, 239), arc(.74, -58, 57), arc(.49, 133, 224), arc(.49, -45, 45),
    { ...bright([-.68, .68], [.68, -.68]), width: .083 },
  ], [line([-.39, .40], [.40, -.39]), arc(.56, 144, 221), arc(.56, -38, 36)], ['#8f9ab6', '#c8cce0']),
}

// У запасных рисунков семейства собственный силуэт и собственный след.
const FAMILIES: Readonly<Record<SpellEffectFamily, SpellLook>> = {
  fire: look('family-flame-tongue', 'bloom', .34, [
    outline([0, -.87], [.23, -.38], [.42, -.49], [.70, .14], [.49, .54], [0, .74], [-.50, .53], [-.65, .11],
      [-.44, -.37], [-.22, -.17]),
    bright([-.20, .48], [.17, .16], [.24, .53]),
  ], [linkEmbers(-.50, .29), linkEmbers(.13, .42)]),
  cold: look('family-ice-crystal', 'break', .40, [
    outline([0, -.86], [.55, -.42], [.46, .33], [0, .83], [-.49, .26], [-.47, -.43]),
    bright([0, -.86], [-.05, -.06], [0, .83]), line([-.47, -.43], [-.05, -.06], [.55, -.42]),
  ], [seal(4, .30, -.24, .17), seal(4, .20, .38, .35)]),
  lightning: look('family-thunderbolt', 'flash', .28, [
    outline([.28, -.88], [-.63, .14], [-.15, .10], [-.34, .83], [.58, -.23], [.09, -.17]),
    bright([.52, -.62], [.71, -.34], [.58, -.24]),
  ], [line([.22, -.44], [-.12, .02], [.11, .01], [-.11, .45])]),
  thunder: look('family-shockwave', 'pulse', .35, [
    arc(.86, -78, 79, -.18, 0), arc(.64, -66, 68, -.18, 0), arc(.39, -58, 61, -.18, 0),
  ], [arc(.83, -51, 51, -.16, 0)]),
  acid: look('family-corroding-drip', 'descend', .51, [
    outline([-.21, -.83], [.03, -.35], [.24, -.06], [.19, .29], [-.06, .51], [-.38, .49],
      [-.60, .21], [-.56, -.13]),
    arc(.74, 9, 166, 0, .50, .33), seal(5, .15, .53, .02),
  ], [arc(.80, 13, 174, 0, .47, .28), arc(.53, 192, 344, -.02, .47, .27)]),
  poison: look('family-venom-bubbles', 'drift', .48, [
    seal(9, .43, -.34, .05), seal(8, .33, .31, -.35), seal(7, .23, .38, .42),
    bright([-.60, .17], [-.28, .34], [.05, .24]),
  ], [seal(6, .21, -.22, .42), seal(6, .14, .30, .12)]),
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
    line([-.83, .02], [.86, .01]), bright([-.29, -.69], [.32, .68]),
  ], [line([-.61, .18], [-.22, .54], [.36, .54], [.67, .16])]),
  psychic: look('family-thought-splinter', 'break', .46, [
    outline([-.82, .14], [-.49, -.60], [.18, -.76], [.77, -.38], [.62, .20], [.22, .58], [-.46, .41]),
    bright([-.48, -.09], [-.22, -.39], [-.07, .15], [.35, -.39], [.49, .03]),
  ], [seal(3, .24, -.23, .12, 39), seal(3, .17, .35, -.19, 57)]),
  healing: look('family-simple-suture', 'rise', .49, [
    outline([-.21, -.76], [.21, -.76], [.21, -.22], [.76, -.22], [.76, .22], [.21, .22],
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
    outline([-.91, .62], [-.53, -.45], [-.24, -.17], [.04, -.78], [.56, -.54], [.88, .61]),
    line([-.53, -.45], [-.15, .29], [.36, .10], [.56, -.54]), bright([-.67, .43], [.60, .44]),
  ], [line([-.83, .38], [-.32, .18], [-.12, .39], [.41, .30], [.80, .46])]),
  wind: look('family-wind-curl', 'orbit', .50, [
    arc(.86, 57, 318, 0, 0, .62),
    arc(.61, 39, 318, 0, .09, .60), arc(.35, 45, 312, 0, .12, .63),
  ], [arc(.72, 151, 319, 0, .11, .54)]),
  water: look('family-cresting-wave', 'weave', .51, [
    line([-.87, .45], [-.58, .42], [-.42, .11], [-.25, -.24], [.02, -.52], [.41, -.56],
      [.72, -.35], [.32, -.25], [.25, .10], [.50, .37], [.90, .36]),
    bright([-.80, .65], [-.22, .59], [.27, .72], [.81, .60]),
  ], [line([-.76, .42], [-.46, .31], [-.16, .42], [.16, .53], [.49, .40], [.79, .42])]),
  swarm: look('family-winged-swarm', 'orbit', .43, [
    outline([-.69, -.28], [-.85, -.68], [-.46, -.59], [-.32, -.28], [-.16, -.55], [.15, -.65], [.08, -.28], [-.32, -.16]),
    seal(4, .19, .50, -.19), seal(4, .20, -.03, .40), seal(4, .16, .56, .50),
  ], [seal(4, .14, -.38, .15), seal(4, .15, .09, .39), seal(4, .12, .46, .31)]),
  weapon: look('family-crossguard', 'arc', .33, [
    outline([-.51, .50], [.33, -.58], [.69, -.75], [.58, -.31], [-.29, .61]),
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
    outline([0, -.77], [.48, -.42], [.54, .28], [.31, .64], [-.31, .64], [-.54, .28], [-.48, -.42]),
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
    outline([-.76, .50], [-.60, .20], [-.31, .13], [-.22, .34], [-.45, .66], [-.69, .71]),
    outline([.02, .04], [.11, -.26], [.43, -.41], [.58, -.30], [.49, -.02], [.24, .16]),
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
  touch: { movement: 'grip', peak: .31, stroke: bright([-.26, 0], [0, .14], [.26, 0]) },
  blessing: { movement: 'bloom', peak: .47, stroke: glint(0, 0, .24) },
  curse: { movement: 'fold', peak: .41, stroke: bright([-.26, -.17], [0, .20], [.26, -.17]) },
  summon: { movement: 'rise', peak: .53, stroke: seal(3, .28) },
  travel: { movement: 'travel', peak: .37, stroke: bright([-.26, -.03], [.22, -.03], [.07, -.20]) },
  divination: { movement: 'orbit', peak: .48, stroke: seal(8, .22) },
  focus: {
    movement: 'focus',
    peak: .44,
    stroke: { ...outline([-.29, -.18], [0, -.07], [.29, -.18], [.15, 0], [.29, .18], [0, .07],
      [-.29, .18], [-.15, 0]), accent: true },
  },
} as const satisfies Readonly<Record<SpellLookChannel, {
  movement: keyof typeof motions
  peak: number
  stroke: SpellLookStroke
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
        strokes: [base.strokes[0], variant.stroke, ...base.strokes.slice(1)],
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

  const appearance = ease(phase / (peak * .48))
  const disappearance = ease((phase - peak) / (1 - peak))
  const residueStart = .31 + peak * .5
  const residueIn = ease((phase - residueStart) / .19)
  const residueOut = 1 - ease((phase - .82) / .18)

  return {
    scale: 1 + (movingScale - 1) * amplitude,
    rotation: motion.turn * (gather * .69 + settle * .31) * amplitude,
    rise: motion.lift * (gather * .53 + settle * .47) * amplitude,
    opacity: appearance * (1 - disappearance) * (reduced ? .79 : .94),
    residueOpacity: residueIn * residueOut * (detail === 'minimal' ? .48 : .65),
  }
}
