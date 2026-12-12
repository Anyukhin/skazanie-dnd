import { Group } from 'three'
import type { ActorPose } from './actor-models'
import { addAstohanJoint, registerAstohanRig } from './astohan-figure-rig'
import { sculpture, edge, horn, ivory, jade, joint, shade, shell, tip, weatherSurface, type Sculpture } from './astohan-creature-sculpt'

const sides = [-1, 1]

function carapace(body: Group, { loft, oval, spine }: Sculpture) {
  loft(body, [
    [0, .51, -.18, .16, .15, joint], [0, .68, -.2, .37, .33, shade],
    [0, .96, -.2, .33, .29, joint], [0, 1.36, -.16, .43, .38, shade],
    [0, 1.68, -.09, .54, .42, shell], [0, 1.88, 0, .44, .36, joint],
  ], 20)
  // Налегающие щитки расходятся к плечам и образуют горб над затылком.
  for (let i = 0; i < 5; i++) {
    const y = .68 + i * .285, z = -.29 + i * .025
    const w = [.38, .40, .49, .585, .56][i]
    const d = [.34, .35, .43, .49, .48][i]
    loft(body, [
      [0, y - .112, z - .052, w * .73, d * .91, joint],
      [0, y - .086, z - .061, w * .97, d * 1.05, shade],
      [0, y - .061, z - .057, w * 1.025, d * 1.05, edge],
      [0, y - .027, z - .042, w * 1.035, d * 1.05, jade],
      [0, y + .011, z - .031, w * 1.01, d * 1.02, shell],
      [0, y + .065, z - .028, w, d * 1.01, shell],
      [0, y + .21, z + .0, w * .96, d * .925, shade],
      [0, y + .35, z + .059, w * .72, d * .69, joint],
    ], 24, .20, [1, 0, 0], [0, 1, 0])
    const back = z - d * 1.18
    spine(body, [0, y + .056, back + .04], [0, y + .128, back - .094], [0, y + .25, back - .204], .108, jade)
    for (const s of sides) {
      spine(body, [s*w*.73, y + .09, z - d*.5], [s*w*.95, y + .1, z - d*.77],
        [s*w*1.14, y + .13, z - d], .076, shell, edge)
    }
  }
  for (let row = 0; row < 5; row++) {
    const y = .72 + row * .197, z = .065 + row * .066
    const w = .205 + row * .046
    loft(body, [
      [0, y - .09, z, w * .32, .058, tip], [0, y - .05, z + .025, w * .72, .085, horn],
      [0, y + .045, z, w, .102, '#986449'], [0, y + .18, z - .055, w * .8, .08, '#573f3c'],
    ], 16, 0, [1, 0, 0], [0, 1, 0])
  }
  for (const s of sides) {
    for (let i = 0; i < 4; i++) {
      const x = s * (.25 + i * .042), y = .83 + i * .17
      const part = oval(body, [x, y, .028 + i * .055], [.07, .19, .088], shell)
      part.rotation.z = -s * .58
    }
  }
}

function headAndFeelers(body: Group, { loft, oval, spine }: Sculpture) {
  const head = addAstohanJoint(body, 'head', [0, 1.89, .305])
  oval(head, [0, -.015, .116], [.41, .368, .362], joint)
  loft(head, [
    [0, .1, -.525, .135, .12, shade], [0, .155, -.32, .442, .293, shade],
    [0, .18, -.07, .53, .314, shell], [0, .155, .152, .487, .278, shell],
    [0, .123, .315, .375, .205, jade], [0, .10, .396, .29, .13, edge],
    [0, .062, .426, .21, .075, shade],
  ], 24, .26)
  // Рострум разделяет глазницы, боковые кили уходят назад за затылок.
  loft(head, [
    [0, .457, -.34, .075, .05, shade], [0, .547, -.097, .099, .068, jade],
    [0, .457, .17, .118, .094, jade],
    [0, .27, .362, .088, .078, edge], [0, .097, .502, .068, .06, horn],
    [0, -.095, .55, .003, .003, ivory],
  ], 12, .22)
  const tendrils = []
  const eyes = addAstohanJoint(head, 'eyes')
  for (const s of sides) {
    loft(head, [
      [s*.151, .224, .335, .048, .042, shade], [s*.194, .358, .213, .119, .061, jade],
      [s*.233, .441, -.004, .144, .068, shell], [s*.24, .45, -.171, .134, .066, jade],
      [s*.208, .414, -.336, .099, .044, edge], [s*.19, .467, -.458, .025, .02, horn],
    ], 12, .29, [-1, 0, 0])
    loft(head, [
      [s*.34, .194, .17, .08, .045, shade], [s*.376, .318, .052, .104, .058, shell],
      [s*.397, .325, -.213, .074, .059, jade], [s*.421, .395, -.418, .002, .002, edge],
    ], 12, .22, [-1, 0, 0])
    loft(head, [
      [s*.26, .08, .125, .134, .142, shade], [s*.392, .183, .092, .15, .16, shell],
      [s*.48, .262, -.074, .116, .101, jade], [s*.537, .357, -.304, .062, .061, horn],
      [s*.58, .54, -.564, .004, .004, ivory],
    ], 12, .22)
    spine(head, [s*.38, .035, .05], [s*.57, .146, -.10], [s*.71, .234, -.29], .079)
    // Изогнутая бровь нависает над двумя парами глаз.
    loft(head, [
      [s*.035, .03, .437, .047, .052, shade], [s*.124, .085, .435, .083, .089, edge],
      [s*.296, .156, .349, .102, .084, jade], [s*.405, .199, .232, .101, .083, shell],
      [s*.512, .246, .027, .036, .036, shade],
    ], 12, .09, [0, 1, 0])
    for (const i of [0, 1]) {
      const x = s*(.164 + i*.144), y = -.02 + i*.03, z = .434 - i*.094
      const r = i ? .043 : .087
      const angle = s * (.29 + i*.37)
      const socket = oval(head, [x, y, z], [r*1.49, r*1.06, r*.84], '#081522')
      socket.rotation.set(0, angle, s*.31)
      const eye = oval(eyes, [x+s*r*.18, y, z+r*.49], [r*1.07, r*.574, r*.56], 'eye')
      eye.rotation.copy(socket.rotation)
      if (!i) {
        const pupil = oval(eyes, [x+s*.021, y, z+r], [.012, .043, .012], '#280f13')
        pupil.rotation.y = angle
        oval(eyes, [x+s*.036, y+.018, z+r*.99], [.009, .008, .009], '#fff0bd')
      }
    }
    loft(head, [
      [s*.35, -.015, .115, .121, .119, joint], [s*.327, -.128, .284, .10, .088, shell],
      [s*.29, -.248, .399, .084, .074, jade], [s*.232, -.31, .49, .049, .045, horn],
      [s*.166, -.256, .575, .002, .002, ivory],
    ], 12, .16)
    spine(head, [s*.318, -.084, .21], [s*.42, -.187, .208], [s*.435, -.33, .244], .06)
    for (let i = 0; i < 3; i++) {
      const root = addAstohanJoint(head, `feeler-${s}-${i}`, [s*(.045 + i*.073), -.142, .378 - .059*i])
      const reach = .53 - i*.078 + s*.021
      const spread = .047 + i * .065
      loft(root, [
        [0, 0, 0, .063, .056, tip], [s*.005, -.07, .117, .064, .06, '#832f46'],
        [s*.024, -.169, .182, .055, .05, '#e4876c'], [s*.02, -.23, .182, .05, .047, '#a63e55'],
        [s*spread*.34, -.305, .17, .049, .042, '#ce6363'], [s*spread, -reach, .137, .037, .033, '#9d354f'],
        [s*(spread + .067), -reach-.09, .19, .029, .026, '#ea886d'],
        [s*(spread + .112), -reach-.08, .264, .021, .02, '#c8485a'],
        [s*(spread + .109), -reach-.014, .302, .011, .011, '#ef9977'],
        [s*(spread + .081), -reach+.013, .284, .001, .001, ivory],
      ], 10)
      tendrils.push({ root, s, i })
    }
  }
  return { head, eyes, tendrils }
}


function pincer(body: Group, s: number, { loft, oval, spine }: Sculpture) {
  const name = s < 0 ? 'right' : 'left'
  const arm = addAstohanJoint(body, name + 'Arm', [s*.456, 1.627, -.053])
  arm.scale.x = s
  oval(arm, [.104, -.044, .0], [.232, .229, .225], joint)
  loft(arm, [
    [-.09, -.04, 0, .15, .16, joint], [.036, .01, -.015, .266, .265, shell],
    [.163, -.005, -.04, .304, .28, jade], [.29, -.09, -.076, .248, .224, shell],
    [.33, -.124, -.073, .223, .218, edge], [.335, -.138, -.073, .19, .192, shade],
    [.439, -.317, -.068, .14, .143, joint], [.515, -.407, .02, .159, .143, shell],
  ], 16, .15, [0, 0, 1], [.8, -.6, 0])
  for (let i = 0; i < 3; i++) {
    spine(arm, [.136 + i*.092, .175 - i*.057, -.139], [.23 + i*.104, .28 - i*.089, -.209],
      [.314 + i*.13, .392 - i*.128, -.355], .08 - i*.011, jade)
  }
  const elbow = addAstohanJoint(arm, name + 'Forearm', [.499, -.418, .008])
  oval(elbow, [0, 0, 0], [.147, .15, .149], joint)
  loft(elbow, [
    [.054, -.005, -.097, .08, .11, joint], [.066, -.065, .038, .192, .19, shell],
    [.075, -.091, .164, .2, .19, jade], [.069, -.087, .228, .176, .165, edge],
    [.035, -.067, .263, .135, .127, shade], [.018, -.047, .435, .142, .15, joint],
  ], 16, .16)
  spine(elbow, [.132, -.097, .09], [.215, -.119, -.024], [.244, -.105, -.231], .096)
  const claw = addAstohanJoint(elbow, 'claw-' + name, [.035, -.051, .391])
  claw.scale.setScalar(s < 0 ? 1.085 : .935)
  // Большая дуга неподвижна. Малый палец смыкается к внутренней кромке большой.
  loft(claw, [
    [0, 0, -.125, .1, .097, joint], [0, 0, -.043, .156, .175, shade],
    [0, .013, .04, .199, .232, jade], [0, .02, .104, .22, .252, edge],
    [0, .023, .149, .234, .268, shell], [0, .05, .296, .245, .261, shell],
    [0, .115, .425, .182, .21, jade], [0, .208, .534, .129, .133, shell],
    [0, .25, .663, .092, .105, horn], [0, .233, .822, .055, .074, ivory],
    [0, .181, .913, .034, .043, horn], [0, .078, .986, .002, .002, tip],
  ], 20, .13)
  for (const q of sides) {
    loft(claw, [
      [q*.122, .16, .078, .034, .037, shade], [q*.19, .153, .22, .052, .043, jade],
      [q*.171, .18, .362, .047, .042, edge], [q*.113, .258, .543, .012, .012, horn],
    ], 8)
  }
  for (let i = 0; i < 3; i++) {
    const z = .31 + .127*i
    spine(claw, [0, .28 + i*.008, z], [0, .389 - i*.015, z-.044], [0, .461 - i*.021, z-.14], .071 - i*.01, jade)
  }
  const finger = addAstohanJoint(claw, 'thumb-' + name, [0, -.111, .272])
  loft(finger, [
    [0, .006, -.102, .093, .082, joint], [0, -.002, 0, .154, .135, shade],
    [0, -.07, .139, .144, .118, shell], [0, -.112, .275, .103, .093, jade],
    [0, -.136, .411, .075, .081, horn], [0, -.113, .533, .049, .055, ivory],
    [0, -.056, .604, .031, .043, horn], [0, .011, .642, .001, .001, tip],
  ], 16)
  for (let i = 0; i < 4; i++) {
    const z = .5 + i*.093, r = .044 - .005*i
    const y = [.073, .137, .16, .155][i]
    spine(claw, [0, y, z], [0, y-r, z-.01], [0, y-r*2.35, z-.038], r, horn)
    const low = -.015 - .026*i
    spine(finger, [0, low, z-.32], [0, low+r, z-.336], [0, low+r*2, z-.36], r*.84, horn)
  }
  return { arm, elbow, claw, finger, s }
}

function tailFan(hips: Group, { loft, spine }: Sculpture) {
  const tail = addAstohanJoint(hips, 'tail', [0, -.094, -.17])
  const curve = [[0, 0, .31], [-.086, -.196, .282], [-.112, -.385, .233], [-.1, -.542, .18]]
  for (const [y, z, w] of curve) {
    loft(tail, [
      [0, y+.034, z+.112, w*.88, w*.73, joint], [0, y, z, w, w*.78, shell],
      [0, y-.014, z-.096, w*.93, w*.70, jade], [0, y-.008, z-.129, w*.96, w*.69, edge],
      [0, y-.014, z-.154, w*.82, w*.56, shade],
    ], 16, .18, [-1, 0, 0])
  }
  const fan = addAstohanJoint(tail, 'tail-fan', [0, -.12, -.632])
  for (const s of [-1, 0, 1]) {
    loft(fan, [
      [s*.05, 0, 0, .089, .071, shade], [s*.131, .061, -.14, .13, .055, shell],
      [s*.218, .143, -.258, .135, .046, jade], [s*.29, .21, -.332, .075, .026, edge],
      [s*.382, .275, -.414, .005, .006, horn],
    ], 12, .43, [-1, 0, 0])
    spine(fan, [s*.092, .07, -.096], [s*.22, .201, -.261], [s*.373, .286, -.41], .033, jade, horn)
  }
  return { tail, fan }
}


const hipHeight = .78, hipZ = -.195, thighLength = .59, shinLength = .765

function leg(root: Group, s: number, row: number, { loft, oval, spine }: Sculpture) {
  const name = (s < 0 ? 'right' : 'left') + (row < 0 ? '-rear' : '-front')
  const hip = addAstohanJoint(root, 'leg-' + name)
  hip.scale.x = s
  const thigh = addAstohanJoint(hip, 'thigh-' + name)
  loft(thigh, [
    [-.064, 0, 0, .143, .143, joint], [.12, 0, 0, .162, .146, shade],
    [.23, 0, 0, .134, .117, joint], [.261, 0, 0, .178, .173, jade],
    [.337, .012, 0, .18, .16, shell], [.534, 0, 0, .136, .137, shade],
    [thighLength, 0, 0, .106, .11, joint],
  ], 12, .17, [0, 0, -1])
  const knee = addAstohanJoint(thigh, 'knee-' + name, [thighLength, 0, 0])
  oval(knee, [0, 0, 0], [.117, .11, .13], joint)
  loft(knee, [
    [.042, .154, 0, .028, .038, horn], [.027, .055, 0, .121, .121, jade],
    [.018, -.067, 0, .15, .137, shell], [.011, -.207, 0, .131, .117, jade],
    [.01, -.243, 0, .118, .11, edge], [.008, -.266, 0, .104, .096, shade],
    [0, -.54, 0, .067, .058, shell], [0, -.65, 0, .083, .076, jade],
    [0, -shinLength, 0, .057, .059, joint],
  ], 12, .13)
  spine(knee, [.07, .006, 0], [.152, .144, 0], [.209, .291, 0], .079)
  spine(knee, [.091, -.28, 0], [.165, -.233, 0], [.219, -.119, 0], .052)
  const foot = addAstohanJoint(knee, 'foot-' + name, [0, -shinLength, 0])
  oval(foot, [.021, -.034, 0], [.132, .089, .117], shade)
  for (const q of sides) {
    loft(foot, [
      [-.042, -.046, q*.043, .063, .056, joint], [.061, -.036, q*.056, .064, .074, shell],
      [.149, -.046, q*.087, .054, .05, horn], [.226, -.133, q*.108, .002, .002, ivory],
    ], 8, .14, [0, 0, -1])
  }
  // Двухзвенная нога тянется до точки опоры. Стопа не повторяет наклон голени.
  return (height: number, shift: number, cycle: number, collapse: number) => {
    const stride = cycle * s * row
    const lift = .115 * Math.max(0, stride)
    const x = .44 + collapse*.12, z = row * .511 + shift
    const reach = Math.hypot(x, z), drop = height - .134 - lift
    const length = Math.hypot(reach, drop)
    const cos = (length * length + thighLength**2 - shinLength**2) / (2 * length * thighLength)
    const a = Math.acos(Math.max(-1, Math.min(1, cos))) - Math.atan2(drop, reach)
    const b = Math.atan2(reach - thighLength * Math.cos(a), drop + thighLength * Math.sin(a))
    hip.position.set(s*.214, height, hipZ + row*.194)
    hip.rotation.y = -s * Math.atan2(z, x)
    thigh.rotation.z = a
    knee.rotation.z = b - a
    foot.rotation.z = -b
  }
}

/** Чууль из Озера Двух Отражений. Нулевое направление атаки — вперёд по +Z. */
export function buildChuul() {
  const root = new Group()
  root.name = 'chuul'
  const sculpt = sculpture()
  const hips = addAstohanJoint(root, 'hips', [0, hipHeight, hipZ])
  const torso = addAstohanJoint(hips, 'torso')
  const body = new Group()
  body.position.set(0, -hipHeight, -hipZ)
  torso.add(body)
  carapace(body, sculpt)
  const { head, eyes, tendrils } = headAndFeelers(body, sculpt)
  const claws = sides.map(s => pincer(body, s, sculpt))
  const { tail, fan } = tailFan(hips, sculpt)
  const legs = sides.flatMap(s => sides.map(row => ({ s, row, place: leg(root, s, row, sculpt) })))

  function applyPose(pose: ActorPose, progress: number) {
    const t = Math.max(0, Math.min(1, progress))
    const phase = t * Math.PI * 2, pulse = Math.sin(t * Math.PI), ease = t*t*(3 - 2*t)
    const idle = pose === 'idle', walk = pose === 'walk'
    const wave = idle || walk ? Math.sin(phase) : 0
    const step = walk ? Math.cos(phase) : 0
    const hit = pose === 'hit' ? pulse : 0
    const casting = pose === 'cast' ? pulse : 0
    const attack = pose === 'attack' || pose === 'ranged-attack'
    const lunge = attack ? pulse * Math.sin((t-.23)*Math.PI*1.52) : 0
    const snap = attack ? Math.max(0, Math.min(1, (t-.465)*9, (1-t)*4)) : 0
    const fall = pose === 'death' || pose === 'unconscious' ? ease : 0
    const prone = pose === 'prone' ? ease : 0
    const fold = pose === 'surrendered' ? ease : pose === 'spawn' ? 1 - ease : 0
    const flee = pose === 'fled' ? ease : 0
    const down = fall + .79*prone + .43*fold
    const height = hipHeight - .39*down + (idle ? .019*wave : .032*step*step) - .064*hit
    hips.position.y = height
    eyes.position.z = -.091*fall - .023*hit
    torso.rotation.set(.029*wave + .139*lunge - .195*hit + .575*down + .23*flee - .09*casting,
      .037*wave - .109*lunge + .124*hit, .04*step + .104*hit - .056*fall)
    head.rotation.set(.036*wave - .12*lunge + .189*hit - .08*casting + .24*down, .074*wave + .13*lunge, -.071*hit)
    for (const { s, row, place } of legs) place(height, -.124 * step * s * row, walk ? wave : 0, down)
    for (const { s, arm, elbow, claw, finger } of claws) {
      const sway = idle ? Math.sin(phase+s*.76) : 0
      const strike = lunge * (s < 0 ? 1 : .45)
      arm.rotation.set(-.83*strike + s*step*.158 + .056*sway + .27*hit, -.05*strike + .39*down, -.031*s + .22*hit + .23*casting - .1*down)
      elbow.rotation.x = .55*strike - .079*s*step - .14*hit - .25*down
      claw.rotation.set(-.23 + s*.109 + .109*strike - .047*sway + .11*hit + .135*down,
        -.47 - .275*strike - .46*down, -.55 + s*.147 - .086*sway + .23*strike - .32*down, 'YXZ')
      finger.rotation.x = .106*sway + .057*step*s + (attack ? .19*pulse - .535*snap : .13*casting - .24*hit - .365*down)
    }
    for (const { root: feeler, i, s } of tendrils) {
      const curl = idle || walk ? Math.sin(phase - i*.83 + s*.64) : 0
      feeler.rotation.set(.189*curl - (.41 - i*.061)*lunge - .38*casting + .26*hit - .78*down,
        .119*curl, s*(.143*curl + .19*casting + .35*down))
    }
    tail.rotation.set(.043*wave + .116*hit - .14*lunge + .16*down, .137*wave - .17*hit, .046*step)
    fan.rotation.set(.11*wave + .18*lunge - .56*down, .161*step, .154*wave)
  }
  // До первого кадра клиент измеряет рост и центрирует основание по геометрии.
  applyPose('idle', 0)
  registerAstohanRig(root, () => {
    weatherSurface(root)
    return applyPose
  })
  return root
}
