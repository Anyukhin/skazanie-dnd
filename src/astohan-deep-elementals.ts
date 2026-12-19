import { Group } from 'three'
import { addAstohanJoint as pivot, registerAstohanRig } from './astohan-figure-rig'
import { creature, dusk, gold, hand, ivory, sides, type Point } from './astohan-creature-sculpt'

/** Огонь идёт по спирали от белого ядра к тёмному концу каждого языка. */
export function fireElemental() {
  const { root, loft, oval, rock } = creature('fire-elemental', '#ffefaf')
  const core = '#ffdb4a', amber = '#fc740a', scarlet = '#de2a09', ember = '#781c1e'
  const body = pivot(root, 'torso')
  const tongues: { node: Group; phase: number }[] = []
  function flame(parent: Group, base: Point, length: number, radius: number, phase: number) {
    const node = pivot(parent, 'flame-' + tongues.length, base)
    tongues.push({ node, phase })
    const x = Math.sin(phase)*radius, z = Math.cos(phase)*radius
    const fire = loft(node, [
      [0, 0, 0, radius*.45, radius*.45, scarlet],
      [x*.3, length*.21, z*.24, radius, radius, core],
      [x*.84, length*.46, z*.54, radius*.74, radius*.72, amber],
      [x*.55, length*.65, -z*.14, radius*.43, radius*.46, scarlet],
      [-x*.21, length*.81, -z*.73, radius*.26, radius*.22, ember],
      [x*.5, length, -z*1.35, .001, .001, scarlet],
    ], 10, .2, [1, 0, 0], [0, 1, 0])
    fire.material.emissive.set('#5b0d00')
    return node
  }
  loft(body, [[0, 0, 0, .45, .35, ember], [0, .16, 0, .44, .42, amber], [.06, .48, 0, .23, .18, core],
    [0, .89, 0, .37, .31, amber], [0, 1.18, 0, .58, .36, core], [0, 1.39, -.06, .44, .28, scarlet]], 16)
  for (let i = 0; i < 7; i++) {
    const a = i*Math.PI*2/7
    flame(body, [Math.cos(a)*.37, .025, Math.sin(a)*.29], .55 + .41*(i%3), .13, a + .68)
    if (Math.sin(a) < .45) flame(body, [Math.cos(a)*.31, .76, Math.sin(a)*.184], .96 + .19*(i%3), .151, a)
    flame(body, [Math.cos(a)*.405, .008, Math.sin(a)*.349], .33 + .14*(i%3), .107, a*1.72)
  }
  const head = pivot(body, 'head', [0, 1.49, .177])
  flame(head, [0, -.22, -.118], .975, .225, 4)
  rock(head, [0, .006, .125], [.244, .241, .191], '#351b29')
  rock(head, [0, -.121, .225], [.156, .096, .09], '#6b2422')
  rock(head, [0, -.093, .306], [.102, .017, .014], 'eye')
  for (const s of sides) {
    rock(head, [s*.088, .025, .281], [.079, .026, .035], 'eye').rotation.z = .38*s
    rock(head, [s*.103, .091, .278], [.129, .054, .071], ember).rotation.z = .38*s
    flame(head, [s*.177, -.022, .046], .419, .096, s*1.43)
    flame(body, [s*.182, .283, .159], .652, .087, s*1.52)
    flame(body, [s*.298, .079, -.165], .894, .12, s*2.52)
    for (let i = 0; i < 3; i++) {
      rock(body, [s*(.22 - i*.037), 1.22 - i*.132, .289], [.214 - i*.034, .065, .069], ember).rotation.z = .34*s
    }
    const arm = pivot(body, hand(s)+'Arm', [s*.428, 1.275, 0])
    loft(arm, [[0, .11, 0, .156, .161, amber], [s*.153, -.072, 0, .221, .237, core],
      [s*.25, -.284, 0, .122, .138, scarlet], [s*.29, -.456, .175, .191, .162, amber],
      [s*.273, -.485, .349, .144, .17, core]], 12)
    flame(arm, [s*.186, -.14, 0], .547, .154, s*1.3)
    flame(arm, [s*.333, -.474, .158], .523, .129, s*2.7)
    for (let j = -1; j <= 1; j++) {
      const x = s*(.265 + j*.084)
      loft(arm, [[x, -.478, .295, .061, .07, amber], [x, -.482, .466, .054, .055, core],
        [x-s*.041, -.57, .537, .02, .031, scarlet], [x-s*.064, -.655, .492, .001, .001, ember]], 8)
    }
  }
  for (let i = 0; i < 16; i++) {
    const a = i*2.39
    oval(tongues[i].node, [Math.cos(a)*.23, .58+i%4*.221, Math.sin(a)*.25], [.009, .028, .009], 'eye')
  }
  registerAstohanRig(root, () => {
    const arms = sides.map(s => body.getObjectByName('rig-'+hand(s)+'Arm')!)
    return (pose, t) => {
      const wave = t * Math.PI*2, pulse = Math.sin(t*Math.PI)
      const active = pose === 'idle' || pose === 'walk'
      const fire = pose === 'attack' || pose === 'ranged-attack' || pose === 'cast' ? pulse : 0
      const hit = pose === 'hit' ? pulse : 0
      const fall = pose === 'death' || pose === 'unconscious' ? t : pose === 'prone' ? t*.73 : 0
      const flicker = active ? Math.sin(wave) : 0
      body.scale.set(1+.12*fall, 1 + .046*flicker - .86*fall - .16*hit, 1+.08*fire)
      body.rotation.y = .163*flicker - .31*fire + .25*hit
      head.rotation.set(.15*hit-.14*fire, -.27*flicker, .16*hit)
      arms.forEach((arm, i) => arm.rotation.set(-1.22*fire + sides[i]*flicker*.18, 0, sides[i]*(.23*fire - .24*hit)))
      for (const { node, phase } of tongues) {
        const flow = active ? Math.sin(wave*2+phase) : 0
        node.scale.y = 1 + .166*flow + .2*fire - .38*fall
        node.rotation.z = .106*flow + .19*hit
        node.rotation.y = .47*flicker + phase*.31 + fire*.5
      }
    }
  })
  return root
}

const basalt = '#312d37', slate = '#5c5661', quartz = '#9b8780', moss = '#68703a', amber = '#f2ad40'

export function earthElemental() {
  const { root, rock, limb, loft } = creature('earth-elemental', '#ee6d10', .88)
  const torso = pivot(root, 'torso', [0, .646, 0])
  rock(torso, [0, .305, -.044], [.536, .661, .405], basalt)
  for (let i = 0; i < 3; i++) {
    const y = .123 + i*.227
    rock(torso, [0, y, .233], [.29+i*.072, .165, .16], slate).rotation.z = .052 - .096*i
    for (const s of sides) {
      limb(torso, [0, y+.051, .349], [s*.179, y+.111, .348], .019, .008, amber)
      rock(torso, [s*(.22+i*.056), y-.009, .242], [.121, .098, .103], i%2 ? quartz : basalt)
    }
  }
  const head = pivot(torso, 'head', [0, .865, .115])
  rock(head, [0, 0, 0], [.349, .308, .277], slate)
  rock(head, [0, -.122, .133], [.293, .159, .198], basalt)
  rock(head, [0, -.16, .19], [.249, .112, .153], quartz)
  for (const s of sides) {
    rock(head, [s*.125, .016, .21], [.119, .059, .062], dusk).rotation.z = .174*s
    rock(head, [s*.115, .022, .252], [.069, .037, .033], 'eye').rotation.z = .18*s
    limb(head, [s*.171, .029, .257], [s*.246, .061, .206], .013, .003, amber)
    rock(head, [s*.122, .105, .179], [.202, .094, .108], quartz).rotation.z = s*.263
    for (let i = 0; i < 3; i++) {
      const x = s*(.058+i*.085)
      rock(head, [x, .205-.026*i, .016], [.093, .148-.016*i, .135], i%2 ? moss : slate)
      rock(head, [x, -.214+i*.016, .193], [.061, .128-.024*i, .093], slate)
    }
    const leg = pivot(root, hand(s)+'Leg', [s*.245, .642, 0])
    rock(leg, [0, -.19, -.04], [.216, .265, .222], basalt)
    rock(leg, [s*.067, -.347, .053], [.207, .221, .219], slate)
    rock(leg, [s*.052, -.52, .126], [.252, .168, .301], basalt)
    for (let j = -1; j <= 1; j++) rock(leg, [s*.056 + j*.121, -.55, .307], [.081, .101, .141], quartz)
    const arm = pivot(torso, hand(s)+'Arm', [s*.503, .614, 0])
    rock(arm, [s*.114, -.146, .009], [.263, .371, .243], basalt)
    rock(arm, [s*.091, .043, 0], [.311, .255, .315], slate).rotation.z = s*.41
    for (let j = 0; j < 3; j++) {
      const x = s*(j*.099+.018)
      rock(arm, [x, .206-j*.045, .046], [.125, .125, .242], moss)
      loft(arm, [[x, .12-j*.05, -.104, .101, .096, slate], [x+s*.094, .356-j*.065, -.142, .084, .067, quartz],
        [x+s*.13, .455-j*.087, -.177, .002, .003, ivory]], 5)
    }
    const fist = pivot(arm, hand(s)+'Forearm', [s*.237, -.375, .012])
    rock(fist, [0, -.089, .087], [.227, .243, .236], basalt)
    rock(fist, [-s*.044, -.291, .19], [.253, .259, .275], slate)
    for (let j = -1; j <= 1; j++) rock(fist, [j*.127-s*.04, -.406, .292], [.094, .138, .144], quartz)
    rock(fist, [-s*.219, -.293, .325], [.112, .141, .122], basalt)
    for (let j = 0; j < 3; j++) {
      const y = -.103 - j*.085
      rock(fist, [s*.148, y, .21], [.122, .075, .17], j%2 ? quartz : basalt).rotation.z = s*.24
      rock(leg, [s*.138, y-.151, .176], [.114, .074, .1], j%2 ? quartz : basalt)
    }
    for (let j = 0; j < 4; j++) {
      const y = j*.183
      rock(torso, [s*(.171+j*.055), y+.065, -.206], [.189, .194, .226], j%2 ? slate : quartz).rotation.z = -.37*s
    }
  }
  return root
}

/** Трёхлучевая симметрия. Рот открывается на макушке между тремя глазами. */
export function xorn() {
  const { root, loft, rock, oval, iris, fang, limb } = creature('xorn', '#ffbb39', .83)
  const body = pivot(root, 'torso', [0, .581, 0])
  const rockSkin = '#895642', ridge = '#d08852'
  loft(body, [[0, -.376, 0, .183, .175, dusk], [0, -.247, 0, .411, .411, basalt],
    [0, .033, 0, .557, .554, rockSkin], [0, .377, 0, .5, .5, ridge],
    [0, .539, 0, .462, .462, rockSkin]], 18)
  const maw = pivot(body, 'head-maw', [0, .501, 0])
  oval(maw, [0, .051, 0], [.457, .077, .457], '#551f32')
  oval(maw, [0, .083, 0], [.353, .052, .353], dusk)
  for (let i = 0; i < 18; i++) {
    const a = i*Math.PI/9
    const x = Math.sin(a), z = Math.cos(a)
    rock(maw, [x*.421, .045, z*.421], [.114, .145, .109], i%2 ? ridge : rockSkin)
    loft(maw, [[x*.38, .074, z*.38, .061, .061, gold], [x*.35, .171, z*.35, .042, .042, ivory],
      [x*.269, .235 + i%3*.033, z*.269, .001, .001, ivory]], 7)
  }
  for (let i = 0; i < 3; i++) {
    const a = i*Math.PI*2/3
    const sector = new Group()
    sector.rotation.y = a
    body.add(sector)
    const face = pivot(sector, 'head-'+i, [0, .23, .481])
    iris(face, 0, 0, .012, .134, 'watcher')
    for (let k = -2; k <= 2; k++) {
      rock(face, [k*.053, -.091 + k*k*.011, .032], [.047, .035, .039], ridge)
      rock(sector, [k*.063, -.121 - .017*Math.abs(k), .441], [.058, .086, .071], k%2 ? ridge : rockSkin)
    }
    for (const s of sides) {
      rock(face, [s*.099, .105, .029], [.15, .076, .071], ridge).rotation.z = s*.254
      for (let k = 0; k < 3; k++) {
        rock(sector, [s*(.217+k*.046), -.187+k*.114, .367], [.102, .093, .131], k%2 ? rockSkin : ridge)
      }
    }
    const leg = pivot(sector, 'leg-'+i, [0, -.159, .292])
    limb(leg, [0, 0, 0], [0, -.152, .308], .171, .143, rockSkin, ridge)
    limb(leg, [0, -.152, .281], [0, -.356, .299], .162, .1, basalt, rockSkin)
    rock(leg, [0, -.341, .326], [.154, .118, .188], rockSkin)
    for (let k = -1; k <= 1; k++) fang(leg, k*.069, -.316, .451, -.124, .041)
    const arm = pivot(sector, i === 1 ? 'leftArm' : 'right'+i+'Arm', [.391, .178, .166])
    limb(arm, [0, 0, 0], [.333, -.171, .061], .137, .134, rockSkin, ridge)
    rock(arm, [.302, -.152, .04], [.18, .133, .143], rockSkin)
    limb(arm, [.302, -.152, .04], [.463, .163, .19], .134, .079, basalt, rockSkin)
    rock(arm, [.466, .182, .19], [.13, .147, .105], ridge)
    for (let k = -1; k <= 1; k++) fang(arm, .47+k*.068, .222, .19, .211-Math.abs(k)*.047, .052, -.067)
  }
  return root
}
