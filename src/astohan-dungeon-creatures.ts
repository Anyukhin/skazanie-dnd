import { Group, Mesh, MeshStandardMaterial } from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { addAstohanJoint as pivot, registerAstohanRig } from './astohan-figure-rig'
import { creature, dusk, gold, ivory, leather, sides, steel, weatherSurface } from './astohan-creature-sculpt'

/** Деревянные створки раскрываются вокруг общей петли на задней стенке сундука. */
export function mimic() {
  const { root, block, limb, loft, oval, fang, rock } = creature('mimic', '#ff831a', .63)
  const oak = '#99542c', iron = '#39404c', gum = '#8b2841'
  const body = pivot(root, 'torso')
  const lid = pivot(body, 'jaw', [0, .344, -.313])
  const tongue = pivot(body, 'tongue', [0, .366, 0])
  for (const [part, y, z] of [[body, .178, 0], [lid, .127, .313]] as const) {
    const height = part === body ? .298 : .198
    block(part, [0, y, z], [.913, height, .609], leather)
    for (let j = -3; j <= 3; j++) {
      const x = j*.13
      for (const s of sides) block(part, [x, y, z+s*.308], [.124, height*.98, .032], j%2 ? oak : '#723922')
      if (part === lid) block(part, [x, y+.108, z], [.124, .044, .614], j%2 ? leather : oak)
    }
    for (const s of sides) {
      const x = s*.34
      for (const d of sides) {
        const front = z+d*.339
        block(part, [x, y, front], [.088, height+.023, .044], iron)
        for (const q of sides) rock(part, [x, y+q*height*.301, front+.029*d], [.021, .021, .014], gold)
        block(part, [s*.461, y, z+d*.244], [.027, height, .059], steel)
      }
      block(part, [0, y+s*height*.5, z], [.963, .043, .714], iron)
      block(part, [0, y+s*height*.5+.011, z+.35], [.961, .009, .021], gold)
      block(part, [x, y+height*.5+.008, z], [.089, .052, .692], steel)
    }
    const sign = part === body ? 1 : -1
    const edge = y+sign*height*.5
    block(part, [0, edge+sign*.026, z], [.86, .044, .582], dusk)
    oval(part, [0, edge+sign*.041, z+.247], [.441, .053, .091], gum)
    for (let j = -6; j <= 6; j++) {
      const x = j*.061
      fang(part, x, edge+sign*.039, z+.297, sign*(j%2 ? .152 : .092), .031, Math.sin(j)*.011)
    }
    for (const s of sides) {
      for (let j = 0; j < 5; j++) fang(part, s*.405, edge+sign*.033, z+.193-j*.075, sign*(.103-j*.009), .032)
      const rear = z-.308
      limb(part, [s*.183, y, rear], [s*.319, y, rear], .052, .052, gold, iron)
    }
  }
  for (const s of sides) {
    oval(lid, [s*.18, .132, .639], [.113, .078, .049], dusk)
    oval(lid, [s*.18, .132, .679], [.071, .044, .021], 'eye').rotation.z = .237*s
    oval(lid, [s*.18, .13, .696], [.014, .042, .011], dusk)
    for (let i = 0; i < 2; i++) {
      const z = i ? .179 : -.204
      rock(body, [s*.374, .051, z], [.097, .076, .112], iron)
    }
  }
  rock(lid, [0, .091, .664], [.079, .091, .042], gold)
  block(lid, [0, .091, .699], [.022, .059, .012], dusk)
  loft(tongue, [[0, 0, -.076, .097, .053, gum], [0, .136, .169, .139, .061, '#c23650'],
    [.024, .189, .348, .117, .045, '#e24b61'], [.054, .16, .521, .097, .044, '#ca365d'],
    [.072, .029, .634, .073, .037, gum], [.039, -.117, .63, .044, .024, '#ef6974'],
    [-.026, -.139, .576, .004, .003, gum]], 12)
  lid.rotation.x = -.619
  registerAstohanRig(root, () => {
    weatherSurface(root, .496)
    return (pose, t) => {
      const wave = pose === 'walk' || pose === 'idle' ? Math.sin(t*Math.PI*2) : 0
      const attack = pose === 'attack' || pose === 'ranged-attack' || pose === 'cast' ? Math.sin(t*Math.PI) : 0
      const collapse = pose === 'death' || pose === 'unconscious' || pose === 'prone' ? t : 0
      const hit = pose === 'hit' ? Math.sin(t*Math.PI) : 0
      body.position.y = pose === 'walk' ? .074*Math.abs(wave) : 0
      body.rotation.y = .056*wave + .149*hit
      lid.rotation.x = -.619 - .071*wave - .439*attack + .29*hit + .565*collapse
      tongue.scale.setScalar(1 - .91*collapse - .41*hit)
      tongue.rotation.set(.144*wave - .47*attack, .123*wave, -.218*hit)
    }
  })
  return root
}

export function ooze(kind: 'gelatinous-cube' | 'ochre-jelly' | 'black-pudding') {
  const cube = kind === 'gelatinous-cube', black = kind === 'black-pudding'
  const { root, oval, limb, rock, block, loft } = creature(kind, cube ? '#9bedcc' : black ? '#a869d8' : '#ffc76a', .27, .036)
  const main = cube ? '#5ea99e' : black ? '#211e36' : '#bf5f13'
  const edge = cube ? '#a0ebc8' : black ? '#654575' : '#ffba42'
  const body = pivot(root, 'torso')
  const arms: Group[] = []
  if (cube) {
    const membrane = new Mesh(new RoundedBoxGeometry(1.47, 1.456, 1.47, 3, .11), new MeshStandardMaterial({
      color: main, transparent: true, opacity: .46, roughness: .15, metalness: .02, depthWrite: false,
    }))
    membrane.position.y = .729
    body.add(membrane)
    const skull = pivot(body, 'head', [.106, .842, .183])
    skull.rotation.z = .37
    oval(skull, [0, 0, 0], [.189, .181, .159], ivory)
    block(skull, [0, -.117, .091], [.214, .102, .127], ivory)
    for (const s of sides) {
      oval(skull, [s*.079, -.013, .147], [.053, .067, .031], dusk)
      for (let j = 0; j < 3; j++) block(skull, [s*(j*.031+.017), -.175, .134], [.022, .046, .044], ivory)
      const x = s*.291
      limb(body, [x-.151, .543, .12], [x+.132, .322, -.12], .041, .04, ivory)
      oval(body, [x-.151, .543, .12], [.063, .061, .041], ivory)
      oval(body, [x+.132, .322, -.12], [.051, .067, .062], ivory)
      for (const q of sides) {
        const z = q*.694
        limb(body, [s*.694, .091, z], [s*.694, 1.347, z], .014, .009, main, edge)
      }
      limb(body, [s*.656, 1.413, .694], [s*.656, 1.413, -.694], .009, .008, edge)
      limb(body, [.656, 1.413, s*.694], [-.656, 1.413, s*.694], .009, .008, edge)
    }
    block(body, [-.315, .76, -.292], [.071, .914, .041], steel).rotation.z = -.481
    block(body, [-.479, .433, -.298], [.261, .052, .049], gold).rotation.z = -.481
    for (let i = 0; i < 28; i++) {
      const a = i*2.39, r = .021 + i%4*.011
      oval(body, [Math.cos(a)*.602, .082+(i%13)*.101, Math.sin(a)*.589], [r, r, r], i%4 ? edge : 'eye')
    }
    for (let j = 0; j < 12; j++) {
      const a = j*.524
      rock(body, [Math.cos(a)*.371, .149 + .03*Math.sin(5*a), Math.sin(a)*.401], [.047, .026, .065], gold)
    }
  } else {
    loft(body, [[0, 0, 0, .613, .586, main], [0, .063, 0, .694, .623, edge], [0, .167, 0, .577, .494, main],
      [.057, .319, -.061, .396, .375, main], [-.029, .449, -.026, .173, .161, edge]], 21)
    for (let i = 0; i < 14; i++) {
      const a = i*2.399, x = Math.sin(a), z = Math.cos(a)
      oval(body, [x*.524, .101, z*.49], [.143 + i%3*.037, .103, .226], i%2 ? main : edge)
      const r = .071 + .043*(i%3)
      oval(body, [x*.278, .293+i%4*.045, z*.23], [r, r, r], i%3 ? main : edge)
      oval(body, [x*.338, .371+i%4*.043, z*.289], [.023, .017, .021], edge)
    }
    for (let j = 0; j < (black ? 5 : 3); j++) {
      const a = j*2.4, x = Math.sin(a), z = Math.cos(a)
      const arm = pivot(body, 'tendril-'+j, [x*.303, .234, z*.273])
      arms.push(arm)
      const h = .497 + .183*Math.cos(a*1.77)
      loft(arm, [[0, -.092, 0, .164, .153, main], [.163*x, h*.488, .161*z, .117, .105, main],
        [.26*x, h*.827, .243*z, .076, .079, edge], [.236*x, h, .261*z, .048, .057, main],
        [.15*x, h*1.06, .201*z, .014, .012, edge]], 10)
      if (!black) {
        oval(arm, [x*.154, h, z*.231], [.086, .091, .086], edge)
      } else {
        for (const s of sides) {
          loft(arm, [[x*.18, h*.61, z*.212, .058, .047, main],
            [x*.229+s*.083, h*.739, z*.266, .033, .031, edge],
            [x*.202+s*.14, h*.877, z*.246, .002, .003, main]], 7)
        }
      }
    }
  }
  registerAstohanRig(root, () => (pose, t) => {
    const wave = pose === 'walk' || pose === 'idle' ? Math.sin(t*Math.PI*2) : 0
    const fall = pose === 'death' || pose === 'unconscious' || pose === 'prone' ? t : 0
    const hit = pose === 'hit' ? Math.sin(t*Math.PI) : 0
    const attack = pose === 'attack' || pose === 'ranged-attack' || pose === 'cast' ? Math.sin(t*Math.PI) : 0
    body.scale.set(1+.061*wave+.124*fall, 1-.073*wave-.863*fall-.265*hit+.12*attack, 1+.123*attack)
    body.rotation.y = .053*wave+.137*hit-.126*attack
    for (const [i, arm] of arms.entries()) {
      arm.rotation.x = .18*wave * (i%2 ? 1 : -1) + .875*attack - .41*hit
      arm.rotation.z = .32*wave*Math.cos(i)
    }
  })
  return root
}
