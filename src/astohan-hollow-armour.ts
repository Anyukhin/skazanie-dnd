import { Group } from 'three'
import { addAstohanJoint as pivot } from './astohan-figure-rig'
import { creature, dusk, gold, hand, ivory, sides } from './astohan-creature-sculpt'

/** Между латами просвечивает тёмная пустота. У шлемоносного ужаса — огненные щели и рваная мантия. */
export function hollowArmour(horror: boolean) {
  const { root, loft, limb, oval, block, rock } = creature(horror ? 'helmed-horror' : 'animated-armor',
    horror ? '#ff4a19' : '#59cfc3', .37, .48)
  const plate = horror ? '#493e53' : '#617c91', dark = horror ? '#292239' : '#28384b'
  const trim = horror ? '#bf6552' : gold, light = horror ? '#8a7486' : '#9eb6be'
  const cloth = horror ? '#88273f' : '#2d586a'
  root.userData.floating = horror
  const body = pivot(root, 'torso', [0, .731, 0])
  loft(body, [[0, -.078, 0, .203, .138, dusk], [0, .164, 0, .157, .125, dark],
    [0, .269, 0, .209, .134, dark], [0, .469, 0, .278, .147, dusk]], 12)
  for (let i = 0; i < 4; i++) {
    const y = -.067 + i*.077, r = .247-i*.022
    loft(body, [[0, y, 0, r, r*.702, trim], [0, y+.014, 0, r, r*.714, light],
      [0, y+.068, 0, r*.89, r*.66, plate], [0, y+.082, 0, r*.871, r*.641, dark]], 12)
  }
  loft(body, [[0, .181, 0, .172, .126, trim], [0, .223, 0, .217, .157, dark],
    [0, .367, .019, .289, .192, plate], [0, .428, .017, .321, .181, light],
    [0, .505, 0, .266, .161, plate], [0, .572, .007, .138, .132, trim]], 12, .09)
  for (let i = -2; i <= 2; i++) {
    const x = i*.086
    const flap = loft(body, [[x, -.257+Math.abs(x)*.63, .139, .009, .013, trim],
      [x, -.181+Math.abs(x)*.34, .163, .057, .018, cloth], [x, .024, .142, .052, .017, dark]], 7)
    flap.rotation.y = Math.sign(x)*.073
  }
  rock(body, [0, .048, .156], [.072, .057, .029], trim)
  rock(body, [0, .381, .22], [.063, .092, .021], trim)
  rock(body, [0, .381, .236], [.027, .046, .014], 'eye')
  const head = pivot(body, 'head', [0, .57, .025])
  loft(head, [[0, 0, 0, .096, .106, dusk], [0, .043, 0, .129, .128, plate],
    [0, .135, 0, .158, .157, dark], [0, .222, 0, .164, .164, plate],
    [0, .288, 0, .117, .123, light], [0, .314, 0, .048, .057, plate]], 14, .065)
  loft(head, [[0, .026, .111, .049, .046, trim], [0, .061, .104, .113, .09, dark],
    [0, .148, .097, .129, .093, plate], [0, .156, .097, .129, .094, trim]], 8)
  for (const s of sides) {
    block(head, [s*.055, .176, .148], [.109, .039, .036], dusk).rotation.z = .172*s
    block(head, [s*.059, .176, .17], [.084, .013, .009], 'eye').rotation.z = .172*s
    limb(head, [0, .203, .188], [s*.155, .226, .049], .019, .016, trim)
    for (let j = 0; j < 3; j++) {
      const x = s*(.023+j*.028)
      block(head, [x, .101, .19-j*.008], [.009, .046-j*.005, .012], dusk)
    }
    if (horror) {
      loft(head, [[s*.093, .16, 0, .062, .071, dark], [s*.209, .249, -.037, .058, .047, trim],
        [s*.247, .371, -.074, .031, .027, plate], [s*.207, .469, -.088, .003, .003, light]], 9)
    }
    for (let j = 0; j < 3; j++) {
      const y = .317 + j*.041
      limb(body, [s*.048, y, .207], [s*(.179+j*.037), y+.065, .141-j*.012], .014, .009, trim)
    }
    const leg = pivot(root, hand(s)+'Leg', [s*.121, .727, 0])
    loft(leg, [[0, -.377, 0, .083, .089, dark], [0, -.311, 0, .094, .092, light],
      [0, -.142, 0, .101, .108, plate], [0, -.054, 0, .119, .122, dark]], 9)
    rock(leg, [0, -.342, .075], [.101, .111, .071], trim)
    rock(leg, [0, -.342, .102], [.086, .091, .065], plate)
    loft(leg, [[0, -.639, .018, .072, .074, dark], [0, -.495, 0, .081, .074, plate],
      [0, -.398, 0, .107, .089, light], [0, -.382, 0, .106, .09, trim]], 10)
    oval(leg, [0, -.653, .06], [.093, .079, .163], dark)
    for (let j = 0; j < 3; j++) rock(leg, [0, -.631-j*.009, .067+j*.062], [.092, .054, .081], j===2 ? trim : plate)
    const arm = pivot(body, hand(s)+'Arm', [s*.284, .444, 0])
    limb(arm, [0, -.327, .008], [0, -.034, 0], .074, .093, dark, plate)
    for (let j = 0; j < 3; j++) {
      const x = s*(.058-j*.023), y = -.111+j*.069, w = .136+.015*j
      loft(arm, [[x, y, 0, w, w*1.04, trim], [x, y+.021, 0, w, w*1.035, light],
        [x, y+.09, 0, w*.83, w*.886, plate], [x, y+.124, 0, w*.43, w*.6, dark]], 10)
    }
    if (horror) for (const j of [-1, 0, 1]) {
      loft(arm, [[s*.096, .086, j*.081, .056, .054, plate], [s*.163, .148, j*.104, .031, .037, trim],
        [s*.214, .244-.049*Math.abs(j), j*.136, .001, .001, ivory]], 6)
    }
    const handJoint = pivot(arm, hand(s)+'Forearm', [0, -.272, .015])
    handJoint.rotation.x = s>0 ? -.8 : -.346
    loft(handJoint, [[0, -.228, 0, .072, .063, trim], [0, -.193, 0, .069, .064, dark],
      [0, -.059, 0, .095, .096, plate], [0, -.039, 0, .103, .096, trim]], 10)
    for (let j = -1; j <= 1; j++) rock(handJoint, [j*.044, -.265, .026], [.037, .068, .059], light)
    const grip = new Group()
    grip.position.set(0, -.258, .047)
    handJoint.add(grip)
    if (s < 0) {
      grip.rotation.set(.95, 0, .241)
      limb(grip, [0, -.117, 0], [0, .143, 0], .024, .023, dusk)
      rock(grip, [0, -.128, 0], [.046, .053, .042], trim)
      block(grip, [0, .104, 0], [.249, .034, .047], trim)
      loft(grip, [[0, .112, 0, .046, .016, dark], [0, .192, 0, .067, .022, light],
        [0, .656, 0, .037, .015, plate], [0, .816, 0, .001, .001, ivory]], 6)
      block(grip, [0, .344, .019], [.011, .417, .004], horror ? 'eye' : trim)
    } else {
      grip.rotation.x = .795
      grip.rotation.y = .368
      loft(grip, [[0, -.326, .074, .014, .024, trim], [0, -.164, .081, .144, .037, trim],
        [0, .134, .081, .197, .039, trim], [0, .218, .068, .156, .036, trim]], 8)
      loft(grip, [[0, -.28, .092, .012, .023, plate], [0, -.15, .108, .131, .03, dark],
        [0, .126, .108, .174, .031, plate], [0, .198, .094, .14, .026, dark]], 8)
      rock(grip, [0, .013, .126], [.077, .105, .042], trim)
      rock(grip, [0, .013, .149], [.041, .064, .034], horror ? 'eye' : cloth)
    }
  }
  if (!horror) loft(head, [[0, .271, .017, .032, .077, trim], [0, .381, -.007, .047, .108, cloth],
    [0, .41, -.16, .036, .064, '#398582'], [0, .313, -.337, .011, .013, cloth]], 10)
  const cloak = pivot(body, 'tail-cloak', [0, .458, -.128])
  for (let j = -3; j <= 3; j++) {
    const x = j*.084
    loft(cloak, [[x*.77, 0, 0, .059, .052, dark], [x, -.232, -.062, .072, .039, cloth],
      [x*1.19, -.57, -.142, .073, .034, cloth], [x*1.28, -.969 + (horror ? .167*Math.cos(j*2.7) : .084*Math.abs(j)), -.163, horror ? .008 : .062, .017, dark]], 8)
  }
  return root
}
