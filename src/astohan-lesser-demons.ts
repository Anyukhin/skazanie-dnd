import { addAstohanJoint as pivot } from './astohan-figure-rig'
import { creature, dusk, gold, hand, ivory, sides } from './astohan-creature-sculpt'

/** Огромная пасть на четырёх конечностях. Верхняя челюсть заслоняет крохотные глаза. */
export function mawDemon() {
  const { root, oval, loft, limb, fang, rock } = creature('maw-demon', '#ff562c', .58)
  const hide = '#7b3246', dark = '#3a2336', gum = '#ba4352'
  const body = pivot(root, 'torso', [0, .557, -.085])
  oval(body, [0, 0, -.033], [.361, .403, .332], dark)
  const head = pivot(body, 'head', [0, .105, 0])
  oval(head, [0, .072, .077], [.384, .249, .339], hide)
  oval(head, [0, -.01, .254], [.367, .115, .291], gum)
  oval(head, [0, -.07, .23], [.332, .121, .267], dusk)
  const jaw = pivot(head, 'jaw', [0, -.122, .036])
  jaw.rotation.x = .143
  oval(jaw, [0, -.132, .189], [.373, .171, .324], hide)
  oval(jaw, [0, -.064, .213], [.354, .118, .316], gum)
  oval(jaw, [0, -.026, .199], [.319, .109, .29], dusk)
  loft(jaw, [[0, 0, .138, .081, .042, '#78244b'], [0, .026, .404, .126, .05, '#e34b6e'],
    [.045, .023, .494, .107, .042, '#bc3058'], [.083, -.059, .577, .083, .042, gum],
    [.118, -.19, .587, .022, .017, '#e96b76']], 10)
  for (let i = -7; i <= 7; i++) {
    const a = i*.201, x = Math.sin(a)*.328, z = Math.cos(a)*.241
    const h = .149 + (i%2 ? .063 : .001)
    fang(head, x, -.023, .267+z, -h, .036, x*.091)
    fang(jaw, x, -.083, .222+z, h*.81, .034, x*.127)
  }
  for (const s of sides) {
    for (let i = 0; i < 3; i++) {
      const x = s*(.127+i*.067)
      rock(head, [x, .143, .326-i*.034], [.062, .069, .071], dark)
      oval(head, [x, .154, .381-i*.037], [.026, .023, .022], 'eye')
      loft(head, [[x, .13, -.064, .091, .076, hide], [x, .287-i*.021, -.109, .059, .054, dark],
        [x*1.126, .392-i*.049, -.228, .002, .003, gold]], 8)
    }
    for (const row of sides) {
      const leg = pivot(body, 'leg-'+hand(s)+(row > 0 ? '-front' : '-rear'), [s*.252, -.098, row*.155])
      const z = row*.207
      limb(leg, [0, 0, 0], [s*.182, .034, z*.63], .118, .083, hide, dark)
      rock(leg, [s*.188, .019, z*.65], [.099, .118, .094], hide)
      limb(leg, [s*.191, .042, z*.64], [s*.155, -.386, z], .078, .049, hide, dark)
      oval(leg, [s*.159, -.378, z], [.096, .062, .087], hide)
      for (let j = -1; j <= 1; j++) fang(leg, s*.159 + j*.054, -.362, z+.061, -.097, .034)
    }
  }
  return root
}

export function lesserDemon(dretch: boolean) {
  const { root, oval, limb, rock, fang, loft, iris } = creature(dretch ? 'dretch' : 'lesser-demon', dretch ? '#eda03c' : '#ccf841')
  const hide = dretch ? '#738752' : '#9d3542', dark = dretch ? '#3d493e' : '#501e36'
  const skin = dretch ? '#b9a875' : '#d0654b'
  const body = pivot(root, 'torso', [0, .384, 0])
  const width = dretch ? .303 : .187
  oval(body, [0, .164, -.041], [width, dretch ? .301 : .271, width*.92], hide)
  oval(body, [0, .089, .061], [width*.89, .213, width*.86], skin)
  const head = pivot(body, 'head', [0, dretch ? .317 : .411, .124])
  oval(head, [0, .024, 0], [.21, .178, .207], hide)
  const jaw = pivot(head, 'jaw', [0, -.063, .056])
  oval(jaw, [0, -.042, .049], [.176, .081, .143], skin)
  oval(jaw, [0, -.011, .137], [.143, .046, .066], dusk)
  for (const s of sides) {
    if (dretch) {
      oval(head, [s*.072, .047, .159], [.061, .044, .049], dark)
      oval(head, [s*.073, .042, .198], [.026, .016, .017], 'eye')
      oval(head, [s*.022, .001, .218], [.043, .033, .026], skin)
      oval(head, [s*.023, .004, .24], [.014, .009, .008], dusk)
      for (let i = 0; i < 5; i++) {
        const x = s*(.052+i*.033)
        loft(head, [[x, .101-i*.008, .015, .062, .069, dark], [x*1.151, .191-i*.015, -.049, .041, .047, '#302938'],
          [x*1.32, .24-i*.015, -.198, .001, .002, dusk]], 8)
      }
      for (let i = 0; i < 8; i++) {
        const r = .019+(i%3)*.008
        const x = .116 + .067*Math.sin(i*1.72)
        oval(body, [s*x, .02+i*.019, .313 - 2.09*x*x], [r, r, r], i%2 ? hide : '#bea14c')
      }
    } else {
      iris(head, s*.089, .054, .189, .05, 'infernal')
      loft(head, [[s*.112, .094, -.037, .082, .084, dark], [s*.188, .191, -.052, .057, .046, gold],
        [s*.193, .268, -.125, .036, .031, '#7a443b'], [s*.126, .342, -.086, .002, .001, ivory]], 9)
      const wing = pivot(body, 'wing-'+hand(s), [s*.118, .336, -.109])
      for (let j = 0; j < 5; j++) {
        const x = s*(.128+j*.073), y = -.212+j*.084, z = -.197-j*.019
        loft(wing, [[s*.134, .252, -.144, .044, .05, dark], [x*.88, .156, z*.861, .089, .027, '#6d243c'],
          [x, y+.075, z, .074, .019, '#a23551'], [x, y, z, .004, .003, dark]], 7)
        limb(wing, [s*.134, .252, -.144], [x, y, z], .019, .008, dark)
      }
      limb(wing, [0, 0, 0], [s*.134, .252, -.144], .033, .029, skin, dark)
      fang(wing, s*.134, .243, -.144, .106, .029, s*.039)
    }
    loft(head, [[s*.164, .036, 0, .059, .058, hide], [s*.241, .048, -.023, .054, .066, skin],
      [s*.319, dretch ? -.027 : .156, -.093, .003, .002, dark]], 8)
    limb(head, [s*.004, .076, .182], [s*.166, .13, .097], .028, .041, dark, hide)
    fang(jaw, s*.113, -.066, .184, dretch ? .145 : .089, .028, s*.012)
    fang(head, s*.051, -.043, .213, -.078, .017)
    const leg = pivot(root, hand(s)+'Leg', [s*width*.543, .373, 0])
    limb(leg, [0, 0, 0], [s*.071, -.152, .05], .114, .078, hide, skin)
    limb(leg, [s*.071, -.152, .05], [s*.071, -.319, -.017], .082, .042, hide, dark)
    oval(leg, [s*.067, -.311, .034], [.091, .061, .123], dark)
    const arm = pivot(body, hand(s)+'Arm', [s*width*.83, .273, 0])
    limb(arm, [0, 0, 0], [s*.149, -.198, -.053], .089, .071, hide, dark)
    rock(arm, [s*.018, -.028, 0], [.121, .132, .121], hide)
    const wrist = pivot(arm, hand(s)+'Forearm', [s*.146, -.183, -.045])
    limb(wrist, [0, 0, 0], [-s*.003, -.211, .171], .089, .069, hide, skin)
    oval(wrist, [0, -.219, .173], [.103, .091, .106], dark)
    for (let i = -1; i <= 1; i++) {
      const x = i*.056
      fang(wrist, x, -.222, .231, -.164+.042*Math.abs(i), .033, -s*.035)
      fang(leg, x+s*.067, -.277, .116, -.098, .032)
    }
  }
  if (!dretch) {
    const tail = pivot(body, 'tail', [0, .034, -.158])
    loft(tail, [[0, 0, 0, .053, .059, hide], [.121, -.054, -.196, .044, .037, dark],
      [.213, .047, -.333, .023, .021, hide], [.291, .177, -.246, .016, .013, dark]], 8)
    rock(tail, [.29, .181, -.24], [.061, .076, .038], skin)
  }
  return root
}
