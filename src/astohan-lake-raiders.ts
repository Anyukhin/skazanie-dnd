import { Group } from 'three'
import { addAstohanJoint as pivot } from './astohan-figure-rig'
import { creature, dusk, gold, hand, ivory, leather, sides, steel } from './astohan-creature-sculpt'

/** Обе рептилии опираются на пальцы. У сахуагина — жабры, хребет-плавник и перепончатые лапы. */
export function scaledRaider(fish: boolean) {
  const { root, oval, loft, limb, rock, fang, iris } = creature(fish ? 'sahuagin-warrior' : 'kobold', fish ? '#56efc6' : '#ffba2d')
  const skin = fish ? '#24675e' : '#a44626', dark = fish ? '#153947' : '#67272a'
  const pale = fish ? '#81b78b' : '#e19446', fin = fish ? '#cd7342' : '#762331'
  const body = pivot(root, 'torso', [0, .56, 0])
  const width = fish ? .338 : .203
  loft(body, [[0, -.098, 0, .168, .17, dark], [0, .106, -.015, .155, .136, skin],
    [0, .334, .014, width, .188, skin], [0, .479, .035, width*.91, .158, dark],
    [0, .527, .067, .117, .11, skin]], 14)
  for (let n = 0; n < 5; n++) {
    oval(body, [0, .109+n*.062, .127+n*.013], [.085+n*.013, .052, .037], n%2 ? pale : skin)
    const y = .056+n*.096
    if (fish) loft(body, [[0, y, -.12, .051, .059, dark], [0, y+.059, -.252, .039, .077, fin],
      [0, y+.178, -.306, .003, .005, pale]], 7)
  }
  const tail = pivot(body, 'tail', [0, -.027, -.102])
  loft(tail, [[0, 0, 0, .117, .126, skin], [.014, -.092, -.19, .103, .091, skin],
    [.113, -.188, -.346, .071, .068, dark], [.161, -.146, -.538, .051, .043, skin],
    [.117, -.056, -.65, .006, .008, pale]], 10)
  if (fish) for (const s of sides) {
    loft(tail, [[.16, -.133, -.479, .05, .061, dark], [.143, -.073+s*.065, -.62, .036, .102, fin],
      [.07, -.043+s*.172, -.737, .001, .002, pale]], 8)
  }
  loft(body, [[0, -.13, 0, .224, .198, dark], [0, .018, 0, .205, .19, leather],
    [0, .037, 0, .204, .189, gold], [0, .071, 0, .196, .178, leather]], 13)
  rock(body, [0, .024, .189], [.059, .063, .023], gold)
  limb(body, [-width*.71, .433, .167], [.123, .064, .14], .041, .032, leather)
  for (let n = 0; n < 4; n++) oval(body, [-width*.65+n*.076, .389-n*.067, .204], [.019, .021, .016], gold)
  const head = pivot(body, 'head', [0, .54, .166])
  const snout = fish ? .208 : .339
  oval(head, [0, .077, 0], [.219, .218, .231], skin)
  loft(head, [[0, .056, .038, .209, .147, skin], [0, .036, .136, .188, .096, skin],
    [0, .014, snout, .126, .068, dark], [0, -.011, snout+.033, .096, .043, skin]], 12)
  const jaw = pivot(head, 'jaw', [0, -.039, .02])
  oval(jaw, [0, -.047, snout*.52], [.171, .057, snout*.554], pale)
  oval(jaw, [0, -.012, snout*.55], [.163, .031, snout*.51], dusk)
  for (const s of sides) {
    if (fish) {
      oval(head, [s*.143, .095, .152], [.075, .079, .062], dark)
      oval(head, [s*.148, .1, .181], [.048, .052, .044], 'eye')
      oval(head, [s*.152, .101, .207], [.035, .039, .026], dusk)
      rock(head, [s*.132, .154, .193], [.093, .05, .047], dark).rotation.z = s*.362
      fang(head, s*.104, -.008, .216, -.133, .024, s*.028)
      fang(head, s*.016, -.026, .234, -.064, .019)
    } else iris(head, s*.117, .117, .161, .057)
    limb(head, [s*.046, .148, .191], [s*.207, .203, .054], .027, .048, skin, dark)
    oval(head, [s*.064, .04, snout], [.024, .013, .027], dusk)
    for (let j = 0; j < 3; j++) fang(head, s*(.047+j*.033), -.023, snout - j*.024, j===2 ? -.091 : -.058, .017)
    if (fish) {
      for (let j = 0; j < 4; j++) {
        const y = .179-j*.046
        loft(head, [[s*.151, y, .043, .065, .061, skin], [s*.254, y+.031, -.05, .043, .066, dark],
          [s*(.343-j*.016), y+.093-j*.039, -.182, .005, .006, fin]], 8)
      }
    } else {
      loft(head, [[s*.099, .2, -.044, .079, .079, dark], [s*.172, .3, -.122, .052, .059, gold],
        [s*.182, .394, -.294, .001, .001, ivory]], 10)
      loft(head, [[s*.142, .107, -.048, .042, .079, dark], [s*.249, .15, -.099, .048, .094, fin],
        [s*.369, .198, -.221, .002, .002, pale]], 9)
      oval(head, [s*.232, .113, -.037], [.026, .035, .023], gold)
    }
    const leg = pivot(root, hand(s)+'Leg', [s*.126, .566, 0])
    loft(leg, [[0, .013, 0, .106, .11, dark], [s*.056, -.181, .088, .094, .117, skin],
      [s*.048, -.244, .071, .082, .081, pale], [s*.058, -.359, -.073, .059, .077, skin],
      [s*.06, -.481, -.012, .044, .051, dark]], 10)
    oval(leg, [s*.062, -.489, .061], [.091, .065, .129], skin)
    for (let j = -1; j <= 1; j++) {
      const x = s*.066 + j*.063
      limb(leg, [x, -.473, .061], [x, -.508, .185], .044, .032, skin, pale)
      fang(leg, x, -.497, .189, -.063, .028)
    }
    const arm = pivot(body, hand(s)+'Arm', [s*width*.913, .381, .006])
    oval(arm, [s*.015, -.04, 0], [.103, .139, .127], skin)
    limb(arm, [0, 0, 0], [s*.127, -.261, -.012], .079, .069, dark, skin)
    for (let n = 0; n < (fish ? 3 : 1); n++) {
      const part = rock(arm, [s*(.041+n*.024), .017-n*.051, 0], [.129, .086, .14], n%2 ? gold : fish ? dark : leather)
      part.rotation.z = -s*.371
    }
    const wrist = pivot(arm, hand(s)+'Forearm', [s*.127, -.251, -.012])
    if (fish) {
      for (let j = 0; j < 3; j++) {
        const x = s*(.038 - j*.017)
        const y = -.037-j*.047, z = .039 + j*.041
        loft(wrist, [[x, y, z, .044, .056, dark], [x+s*.065, y+.038, z-.026, .035, .058, fin],
          [x+s*(.117-j*.011), y+.149, z-.085, .003, .005, pale]], 7)
      }
    }
    limb(wrist, [0, 0, 0], [-s*.054, -.184, .185], .079, .056, pale, skin)
    limb(wrist, [-s*.028, -.096, .104], [-s*.051, -.172, .167], .079, .072, leather, gold)
    oval(wrist, [-s*.054, -.189, .208], [.067, .069, .077], skin)
    for (let j = -1; j <= 1; j++) {
      const x = -s*.057+j*.033
      fang(wrist, x, -.192, .249, -.082, .022)
    }
    if (s < 0) {
      const length = fish ? .866 : .484
      const pole = new Group()
      pole.position.set(.047, -.19, .244)
      wrist.add(pole)
      pole.rotation.z = .387
      pole.rotation.x = fish ? .471 : .436
      limb(pole, [.019, fish ? -.41 : -.116, 0], [0, length-.041, 0], .023, .017, leather, gold)
      for (const i of fish ? [-1, 0, 1] : [0]) {
        const x = i*.064
        limb(pole, [0, length-.07, 0], [x, length+.013, .011], .022, .017, gold)
        loft(pole, [[x, length+.001, .011, .022, .019, dark], [x, length+.078, .021, fish ? .028 : .063, .022, steel],
          [x, length+.233-Math.abs(i)*.07, .037, .002, .002, ivory]], 6)
      }
    }
  }
  if (fish) {
    for (let i = 0; i < 5; i++) {
      const z = .084 - i*.059
      loft(head, [[0, .163, z, .043, .064, skin], [0, .306, z-.036, .034, .061, fin],
        [0, .438-i*.025, z-.091, .002, .004, ivory]], 7)
    }
  }
  return root
}

export function ogreZombie() {
  const { root, oval, loft, limb, fang, rock } = creature('ogre-zombie', '#9cdb67', .86)
  const grey = '#727e71', cadaver = '#53665a', rot = '#4c3038', pallor = '#a29873'
  const body = pivot(root, 'torso', [0, .596, -.084])
  loft(body, [[0, -.127, 0, .291, .252, rot], [0, .086, 0, .43, .387, cadaver],
    [0, .306, .044, .491, .435, grey], [0, .474, .027, .456, .379, grey],
    [0, .68, 0, .548, .337, cadaver], [0, .855, .067, .329, .261, grey]], 16)
  const head = pivot(body, 'head', [0, .714, .337])
  head.rotation.z = .197
  oval(head, [0, .069, 0], [.259, .249, .233], grey)
  oval(head, [0, -.012, .181], [.083, .109, .091], pallor)
  const jaw = pivot(head, 'jaw', [0, -.069, .081])
  jaw.rotation.z = -.174
  oval(jaw, [0, -.076, .04], [.201, .102, .164], cadaver)
  oval(jaw, [0, -.044, .146], [.177, .057, .059], rot)
  oval(body, [.178, .403, .372], [.169, .171, .081], rot).rotation.z = -.361
  for (let j = 0; j < 4; j++) {
    const y = .31+j*.071
    limb(body, [.017, y+.026, .462-j*.014], [.241, y, .453-j*.007], .026, .018, pallor, ivory)
    oval(body, [-.279+j*.081, .336-.043*j, .396+j*.014], [.016, .055, .019], leather).rotation.z = -.4
  }
  for (const s of sides) {
    oval(head, [s*.118, .069, .181], [.083, .059, .041], dusk)
    oval(head, [s*.12, .066, .214], [.041, .026, .018], s < 0 ? 'eye' : rot)
    rock(head, [s*.118, .128, .163], [.134, .066, .051], cadaver).rotation.z = s*.174
    fang(jaw, s*.151, -.096, .161, s < 0 ? .208 : .119, .042, s*.039)
    limb(head, [s*.171, .013, .022], [s*.326, .074, -.071], .09, .008, cadaver)
    const leg = pivot(root, hand(s)+'Leg', [s*.203, .585, -.06])
    limb(leg, [0, 0, 0], [s*.073, -.449, .037], .18, .126, cadaver, grey)
    rock(leg, [s*.061, -.266, .121], [.133, .116, .072], pallor)
    oval(leg, [s*.067, -.477, .112], [.163, .113, .242], grey)
    for (let i = -1; i <= 1; i++) oval(leg, [s*.065+i*.085, -.506, .291], [.061, .061, .096], pallor)
    const arm = pivot(body, hand(s)+'Arm', [s*.473, .577, .046])
    arm.rotation.x = s < 0 ? -.419 : -.098
    oval(arm, [0, -.113, 0], [.199, .254, .205], cadaver)
    limb(arm, [0, 0, 0], [s*.174, -.416, -.065], .151, .109, grey, cadaver)
    const wrist = pivot(arm, hand(s)+'Forearm', [s*.168, -.372, -.049])
    limb(wrist, [0, 0, 0], [-s*.037, -.352, .174], .141, .108, grey, cadaver)
    for (let i = 0; i < 3; i++) {
      const y = -.157-i*.052
      limb(wrist, [0, y, -.5*y], [0, y-.042, -.5*y+.021], .141-i*.008, .135-i*.008, i%2 ? leather : rot)
    }
    oval(wrist, [-s*.05, -.366, .18], [.145, .143, .121], grey)
    for (let i = -1; i <= 1; i++) {
      const x = i*.068-s*.048
      limb(wrist, [x, -.38, .198], [x, -.536 + .032*Math.abs(i), .28], .046, .031, grey, pallor)
    }
  }
  for (let i = 0; i < 15; i++) {
    const a = i*2*Math.PI/15, x = Math.sin(a), z = Math.cos(a)
    loft(body, [[.372*x, .077, .337*z, .101, .076, leather], [.398*x, -.039, .344*z, .096, .081, '#764b33'],
      [.384*x, -.166-(i%3)*.039, .35*z, .062, .043, rot]], 7)
  }
  loft(body, [[0, 0, 0, .461, .419, dusk], [0, .084, 0, .477, .426, leather]], 16)
  rock(body, [0, .037, .428], [.089, .071, .036], '#977f49')
  return root
}
