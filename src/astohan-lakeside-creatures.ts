import type { Group } from 'three'
import { addAstohanJoint as pivot, registerAstohanRig } from './astohan-figure-rig'
import { creature, dusk, hand, ivory, sides, weatherSurface, type Point } from './astohan-creature-sculpt'

export function hippopotamus() {
  const { root, oval, loft, limb, fang } = creature('hippopotamus', undefined, .58, .015)
  const hide = '#675b65', pale = '#a77775', shade = '#483c4a', skin = '#855e63'
  const body = pivot(root, 'torso', [0, .745, -.118])
  loft(body, [[0, .035, -.957, .11, .13, shade], [0, .071, -.873, .366, .327, hide],
    [0, .08, -.624, .533, .48, hide], [0, .064, -.247, .586, .542, hide],
    [0, .066, .197, .608, .549, hide], [0, .048, .497, .559, .507, hide],
    [0, .041, .705, .462, .405, skin], [0, .047, .799, .38, .36, shade]], 20)
  const tail = pivot(body, 'tail', [0, .184, -.878])
  limb(tail, [0, 0, 0], [.047, -.333, -.122], .054, .026, hide, skin)
  oval(tail, [.061, -.341, -.129], [.059, .091, .037], shade)
  const head = pivot(body, 'head', [0, .033, .638])
  loft(head, [[0, 0, -.133, .284, .331, hide], [0, .033, .037, .428, .405, hide],
    [0, .023, .204, .444, .364, skin], [0, 0, .386, .337, .259, hide],
    [0, -.018, .558, .29, .213, pale]], 18)
  const jaw = pivot(head, 'jaw', [0, -.155, .095])
  jaw.rotation.x = .081
  const legs: {leg: Group; stride: number}[] = []
  oval(jaw, [0, -.133, .348], [.397, .169, .422], skin)
  oval(jaw, [0, -.088, .352], [.36, .141, .419], '#481e32')
  oval(jaw, [0, -.021, .424], [.251, .096, .299], '#c05468')
  for (const s of sides) {
    oval(head, [s*.304, .336, .007], [.106, .158, .076], hide).rotation.z = -s*.533
    oval(head, [s*.321, .374, .063], [.06, .092, .028], pale).rotation.z = -s*.533
    oval(head, [s*.262, .235, .267], [.151, .146, .132], hide)
    oval(head, [s*.294, .263, .359], [.071, .059, .041], dusk)
    oval(head, [s*.299, .268, .39], [.044, .044, .024], '#b57639')
    oval(head, [s*.3, .27, .404], [.032, .036, .019], dusk)
    oval(head, [s*.288, .285, .42], [.011, .013, .008], ivory)
    oval(head, [s*.279, .316, .355], [.103, .052, .073], hide).rotation.z = s*.263
    oval(head, [s*.175, -.024, .572], [.258, .221, .237], pale)
    oval(head, [s*.197, .124, .687], [.103, .091, .093], skin)
    oval(head, [s*.208, .154, .752], [.054, .041, .03], shade).rotation.z = s*.34
    fang(jaw, s*.319, -.126, .612, .307, .067, s*.113)
    fang(head, s*.253, -.149, .632, -.199, .055)
    for (let j = 0; j < 3; j++) {
      const x = s*(.052+j*.072)
      fang(jaw, x, -.064, .707, .12-j*.013, .039)
      oval(head, [s*(.22+j*.054), -.008 - (j%2)*.058, .798-j*.024], [.013, .011, .008], skin)
    }
    for (const row of sides) {
      const leg = pivot(root, 'leg-'+hand(s)+(row > 0 ? '-front' : '-rear'), [s*.324, .669, -.121+row*.513])
      legs.push({ leg, stride: s*row })
      oval(leg, [0, -.041, 0], [.243, .384, .307], hide)
      loft(leg, [[0, -.263, 0, .196, .204, skin], [0, -.345, .017, .179, .172, hide],
        [0, -.46, .015, .147, .147, shade], [0, -.582, .056, .179, .196, hide],
        [0, -.662, .061, .167, .193, skin]], 12, 0, [1, 0, 0], [0, -1, 0])
      for (let i = 0; i < 4; i++) {
        const x = (i-1.5)*.084
        oval(leg, [x, -.608, .219-x*x*3], [.048, .056, .062], '#a18c79')
      }
    }
  }
  registerAstohanRig(root, () => {
    weatherSurface(root, .38)
    return (pose, t) => {
      const fall = pose === 'death' || pose === 'prone' || pose === 'unconscious' ? t : 0
      const pulse = Math.sin(t*Math.PI)
      const wave = pose === 'idle' || pose === 'walk' ? Math.sin(t*2*Math.PI) : 0
      const walk = pose === 'walk' ? wave : 0
      const attack = pose === 'attack' || pose === 'ranged-attack' || pose === 'cast' ? pulse : 0
      const recoil = pose === 'hit' ? pulse : 0
      body.position.y = .745 - .243*fall + .017*wave
      body.rotation.set(-.164*attack + .056*recoil, .029*walk, .041*walk + .051*recoil)
      head.rotation.set(.053*wave - .276*attack + .17*recoil + .12*fall, .093*wave, .077*recoil)
      jaw.rotation.x = .081 + .073*wave + .764*attack + .18*recoil - .076*fall
      tail.rotation.y = .52*wave + .42*attack - .23*recoil
      for (const { leg, stride } of legs) {
        leg.rotation.x = .234*walk*stride
        leg.position.y = .669 + .083*Math.max(0, walk*stride)
        leg.scale.y = 1 - .5*fall
        leg.position.y -= .335*fall
      }
    }
  })
  return root
}

export function awakenedTree() {
  const { root, loft, limb, rock, oval } = creature('awakened-tree', '#81c947', .935, 0)
  const bark = '#663f2c', deep = '#39282b', wood = '#986038', leaves = ['#49582b','#769340','#adc459','#557a43']
  const body = pivot(root, 'torso', [0, .558, 0])
  loft(body, [[0, -.251, 0, .413, .367, deep], [.071, .137, 0, .35, .304, wood],
    [-.043, .474, -.041, .423, .351, bark], [0, .843, .022, .381, .327, bark],
    [.071, 1.171, -.047, .239, .25, wood]], 12, .09)
  for (let i = 0; i < 15; i++) {
    const a = i * Math.PI*2/15, x = Math.sin(a), z = Math.cos(a)
    loft(body, [[x*.337, -.206, z*.319, .123, .081, deep], [x*.276+.109, .171, z*.282, .091, .077, i%2 ? wood : bark],
      [x*.347-.043, .478, z*.287-.024, .09, .084, bark], [x*.345, .784, z*.286, .056, .079, wood],
      [x*.274, 1.17, z*.209, .029, .074, deep]], 7)
  }
  const head = pivot(body, 'head', [0, .736, .281])
  oval(head, [0, .016, 0], [.333, .328, .161], bark)
  oval(head, [0, -.122, .138], [.189, .058, .039], deep)
  loft(head, [[0, .173, .148, .06, .058, bark], [0, .018, .197, .049, .072, wood],
    [0, -.062, .233, .071, .053, deep], [0, -.081, .241, .019, .027, bark]], 7)
  for (let i = -3; i <= 3; i++) {
    const x = i*.067
    loft(head, [[x, -.151, .126, .056, .061, wood], [x*.84, -.235, .161, .046, .042, bark],
      [x*.58, -.463 + Math.abs(x), .17, .01, .012, i%2 ? leaves[0] : deep]], 7)
  }
  for (const s of sides) {
    rock(head, [s*.113, .045, .141], [.102, .058, .052], deep).rotation.z = s*.34
    rock(head, [s*.113, .045, .181], [.059, .037, .017], 'eye').rotation.z = s*.34
    limb(head, [0, .107, .158], [s*.272, .184, .079], .059, .044, wood, bark)
    const leg = pivot(root, hand(s)+'Leg', [s*.219, .538, 0])
    limb(leg, [0, .182, 0], [s*.087, -.374, 0], .216, .139, bark, wood)
    for (let i = 0; i < 5; i++) {
      const a = i*1.257, x = Math.sin(a), z = Math.cos(a)
      loft(leg, [[s*.076, -.211, 0, .125, .124, bark], [s*.074+.204*x, -.469, z*.24, .093, .074, wood],
        [s*.083+x*.321, -.487, z*.406, .02, .014, deep]], 8)
    }
    const arm = pivot(body, hand(s)+'Arm', [s*.28, .669, -.031])
    limb(arm, [0, 0, 0], [s*.391, .156, -.092], .191, .123, bark, wood)
    const wrist = pivot(arm, hand(s)+'Forearm', [s*.391, .156, -.092])
    for (let j = 0; j < 5; j++) {
      const x = s*(.331+j*.069)
      rock(arm, [x, .177-j*j*.012, .006], [.117, .096, .129], leaves[j%3])
      limb(arm, [x, .146-j*j*.012, .04], [x-s*.061, -.056-j*.031, .057], .028, .009, leaves[0], leaves[1])
    }
    loft(wrist, [[0, .041, 0, .141, .162, bark], [s*.144, -.185, .091, .111, .126, wood],
      [s*.203, -.41, .148, .169, .126, bark], [s*.179, -.549, .207, .115, .085, wood]], 10)
    for (let j = -1; j <= 1; j++) {
      const x = s*(.174+j*.084)
      loft(wrist, [[x, -.469, .183, .066, .067, bark], [x+s*.047*j, -.716, .247, .055, .061, wood],
        [x-s*.041, -.837 + .073*Math.abs(j), .318, .011, .015, deep]], 7)
    }
    for (let j = 0; j < 5; j++) {
      const at: Point = [s*(j*.151+.045), (j===4 ? 1.22 : 1.53) + Math.sin(j*2.15+s)*.147, Math.cos(j*2.35+s)*.341-.069]
      const fork: Point = [at[0]*.71, at[1]-.265, at[2]*.74]
      limb(body, [s*.137, .752, -.06], fork, .115, .083, bark, wood)
      limb(body, fork, at, .085, .042, wood, bark)
      for (let i = 0; i < 6; i++) {
        const a = i*2.4
        const part = rock(body, [at[0]+Math.sin(a)*.166, at[1]+Math.sin(a*2)*.107, at[2]+Math.cos(a)*.161],
          [.224, .198, .236], leaves[(j+i)%4])
        part.rotation.y = a
      }
    }
  }
  return root
}

export function violetFungus() {
  const { root, loft, oval, limb } = creature('violet-fungus', '#ef87ff', .61)
  const body = pivot(root, 'torso', [0, .137, 0])
  const violet = '#762f75', pale = '#ddaac1', shade = '#462145'
  loft(body, [[0, -.09, 0, .246, .215, shade], [.032, .167, 0, .207, .18, violet],
    [-.043, .419, 0, .155, .164, pale], [0, .695, 0, .219, .23, shade]], 12)
  const cap = pivot(body, 'head', [0, .633, 0])
  loft(cap, [[0, -.051, 0, .159, .143, shade], [0, .029, 0, .442, .455, pale],
    [0, -.018, 0, .493, .488, violet], [0, .097, 0, .465, .471, '#c35aa4'],
    [-.034, .236, 0, .372, .382, violet], [-.057, .319, 0, .195, .226, '#a35da1'],
    [-.047, .359, 0, .047, .084, pale]], 20, .06, [1, 0, 0], [0, 1, 0])
  for (let i = 0; i < 20; i++) {
    const a = i*Math.PI/10, x = Math.sin(a), z = Math.cos(a)
    limb(cap, [x*.174, -.089, z*.174], [x*.456, -.003, z*.456], .027, .012, shade, pale)
    const r = i%2 ? .376 : .444
    oval(cap, [r*x-.019, i%2 ? .209 : .121, r*z], [.039, .035, .043], i%3 ? pale : 'eye')
    if (i%2) limb(body, [x*.114, .057, z*.112], [x*.339, -.139, z*.35], .073, .021, violet, shade)
    if (i%5) continue
    const stem = pivot(body, 'tendril-'+i, [x*.164, .355, z*.164])
    loft(stem, [[0, 0, 0, .084, .075, shade], [x*.143, .075, z*.143, .067, .055, violet],
      [x*.313, -.037, z*.313, .054, .047, '#bf5394'], [x*.423, -.232, z*.423, .038, .034, violet],
      [x*.361, -.333, z*.361, .022, .02, pale], [x*.279, -.279, z*.278, .004, .003, shade]], 9)
  }
  return root
}
