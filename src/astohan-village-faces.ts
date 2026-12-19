import * as T from 'three'
import { bead, cord, panel, paint, sides, tau, wrap, type Tailor, type Villager } from './astohan-village-tailor'

const portraits = {
  marten: { skin: '#bd7e54', hair: '#8e3617', streak: '#ca632b', jaw: .18, gain: [1.12, .98, .87] },
  torren: { skin: '#8d5d3f', hair: '#392e27', streak: '#827163', jaw: .28, gain: [.78, .68, .59] },
  ilara: { skin: '#995d40', hair: '#241a21', streak: '#422830', jaw: -.05, gain: [.92, .68, .59] },
  elva: { skin: '#c88d68', hair: '#4e3b2e', streak: '#987a60', jaw: .06, gain: [1.21, 1.1, 1.05] },
  halvar: { skin: '#9e7052', hair: '#514134', streak: '#937d69', jaw: -.04, gain: [.94, .88, .81] },
  watcher: { skin: '#815238', hair: '#2b211e', streak: '#493b36', jaw: -.09, gain: [.71, .58, .54] },
  lars:   { skin: '#9d6242', hair: '#38211c', streak: '#643423', jaw: .04, gain: [.82, .70, .62] },
  toban:  { skin: '#c48965', hair: '#954d24', streak: '#cf9050', jaw: .20, gain: [1.18, 1, .87] },
  gedrik: { skin: '#aa7356', hair: '#72675e', streak: '#cac0b2', jaw: .23, gain: [1, .93, .88] },
  lomar:  { skin: '#d3ac93', hair: '#15151b', streak: '#292631', jaw: -.08, gain: [1.35, 1.55, 1.86] },
}

// У каждой миниатюры свой экземпляр GLB. Ширину челюсти и цвет щетины
// меняем на самой сетке лица, сохраняя исходные UV, глаза и мимику.
function complexion(root: T.Object3D, style: Villager) {
  const { gain, jaw, hair } = portraits[style]
  const brow = root.getObjectByName('Head_Eyebrows')
  if (brow instanceof T.Mesh) brow.material.color.set(hair)
  const hand = root.getObjectByName('Arms_2') ?? root.getObjectByName('Male_Ranger_Arms_2')
  if (hand instanceof T.Mesh) hand.material.color.setRGB(gain[0], gain[1], gain[2])
  const face = root.getObjectByName('Head_Face')
  if (!(face instanceof T.SkinnedMesh)) return
  const p = face.geometry.getAttribute('position'), colors = new Float32Array(p.count * 3)
  const color = new T.Color(), { smoothstep } = T.MathUtils
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i), side = Math.abs(x)
    const lower = 1 - smoothstep(y, 1.59, 1.68)
    p.setX(i, x * (1 + jaw * lower))
    color.setRGB(gain[0], gain[1], gain[2])
    if (style === 'gedrik' || style === 'lars' || style === 'torren') {
      const beard = 1 - smoothstep(y - side * .56, 1.597, 1.628)
      color.lerp(new T.Color(.26, .26, .25), beard * (style === 'lars' ? .92 : .66))
    }
    if (style === 'toban' && z > .05 && y > 1.662 && y < 1.70) color.multiply(new T.Color(1, .67, .72))
    if (style === 'lomar' && y > 1.667 && y < 1.704 && side > .015 && z > .055) color.multiplyScalar(.74)
    color.toArray(colors, 3 * i)
  }
  face.geometry.setAttribute('color', new T.BufferAttribute(colors, 3))
  if (face.material instanceof T.MeshStandardMaterial) face.material.vertexColors = true
}

function locks(style: Villager) {
  const { hair, streak } = portraits[style]
  const long = style === 'lomar' || style === 'ilara', grey = style === 'gedrik' || style === 'torren'
  const head = panel(60, 12, (u, row) => {
    const t = row / 12, a = u * tau, c = Math.cos(a), wave = Math.cos(17 * a + 4 * t)
    const fringe = 1.87 - .94 * c - .09 * c * c + .08 * Math.sin(4 * a) + .05 * wave
    const theta = t * fringe, puff = Math.sin(theta) * (1 + .044 * wave)
    const tilt = grey ? .014 * Math.cos(theta) : 0
    return [.095 * Math.sin(a) * puff + tilt, 1.704 + .128 * Math.cos(theta),
      -.012 + .121 * c * puff, wave > .48 ? streak : hair, 1 - .34 * t]
  })
  const pieces = [head]
  for (const s of sides) {
    for (let i = 0; i < 8; i++) {
      const a = .63 + .32 * i, x = s * .092 * Math.sin(a), z = -.013 + .109 * Math.cos(a)
      const bottom = long ? 1.325 + .075 * Math.cos(4 * a) : 1.677 + .075 * Math.cos(a) + .012 * Math.sin(3 * a)
      if (!long && i < 2) continue
      const lower = long ? [
        [x * 1.1, 1.6, z - .007], [x * 1.37, 1.515, z * 1.73 - .023],
        [x * 1.61 - .008, bottom, z * (style === 'ilara' && z < 0 ? 1.28 : 1.98) - .015],
      ] as const : [[x, bottom, z - .013]] as const
      pieces.push(cord([[s * .012, 1.798, -.016 + z * .48], [x * .81, 1.788, z * .94],
        [x, 1.741, z], ...lower.map(([x, y, z]): [number, number, number] => [x, y, z])],
      long ? .025 : .016, i % 3 === 1 ? streak : hair, .001, long ? 16 : 9))
    }
    if (long) pieces.push(cord([[s * .02, 1.8, .076], [s * .069, 1.757, .075], [s * .079, 1.67, .066],
      [s * .074, 1.584, .091], [s * .115, 1.485, .129], [s * .101, 1.407, .151]], .014, hair, .001, 15))
    if (style === 'toban') {
      pieces.push(cord([[s * .068, 1.695, .024], [s * .067, 1.631, .045], [s * .036, 1.59, .081], [0, 1.571, .087]], .018, hair, .013))
      pieces.push(cord([[0, 1.641, .096], [s * .027, 1.637, .094], [s * .047, 1.622, .079], [s * .062, 1.62, .076]], .011, streak, .002))
    }
  }
  if (grey) {
    for (let i = 0; i < 6; i++) {
      const x = -.063 + i * .018
      pieces.push(cord([[x, 1.776, .053 - Math.abs(x) * .28], [x + .026, 1.813, .068 - Math.abs(x) * .38],
        [x + .024, 1.824, .011], [x, 1.8, -.069]], .015, i % 2 ? hair : streak, .004))
    }
  }
  if (style === 'halvar' || style === 'watcher') {
    for (const s of sides) {
      pieces.push(cord([[s * .005, 1.64, .096], [s * .025, 1.64, .094], [s * .043, 1.633, .077],
        [s * .049, 1.602, .059]], .01, streak, .002))
      if (style === 'watcher') pieces.push(cord([[s * .068, 1.69, .022], [s * .058, 1.63, .046],
        [s * .023, 1.583, .073], [0, 1.519, .087]], .022, hair, .005))
    }
  }
  if (style === 'marten' || style === 'torren') {
    const red = style === 'marten'
    for (const s of sides) {
      pieces.push(cord([[s * .063, 1.682, .022], [s * .065, 1.626, .056], [s * .046, 1.592, .077],
        [s * .014, red ? 1.515 : 1.571, .088]], .024, hair, .01))
      pieces.push(cord([[s * .002, 1.639, .093], [s * .031, 1.632, .095],
        [s * .061, 1.62, .076], [s * .084, red ? 1.638 : 1.596, .072]], .012, streak, .002))
    }
    for (let i = -3; i <= 3; i++) pieces.push(cord([[i * .014, 1.609, .08], [i * .013, 1.578, .09],
      [i * .012, 1.558 + .006 * Math.abs(i) - (red ? .051 : 0), .082]], .016, i % 2 ? hair : streak, .002))
  }
  if (style === 'lars') pieces.push(cord([[0, 1.609, .082], [0, 1.582, .083], [.004, 1.549, .075]], .019, hair, .001))
  if (style === 'toban') pieces.push(bead([0, 1.583, .068], [.049, .038, .034], hair))
  return pieces
}

export function portrait(root: T.Object3D, kit: Tailor, style: Villager) {
  const { head, cloth, brass, torso, procedural } = kit
  const { skin, hair } = portraits[style]
  if (procedural) {
    const face = root.getObjectByName('head-shape')
    if (face instanceof T.Mesh) {
      face.scale.set(.84, .96, .88)
      face.material.color.set(skin)
    }
    head(style + '-features', cloth,
      bead([0, 1.675, .087], [.013, .028, .019], skin),
      bead([0, 1.64, .082], [.022, .004, .006], '#633f38'),
      ...sides.flatMap(s => [
        bead([s * .083, 1.684, -.002], [.013, .025, .017], skin),
        bead([s * .032, 1.7, .082], [.017, .009, .008], '#ece2cf'),
        bead([s * .032, 1.7, .089], [.007, .009, .004], '#261d1b'),
        cord([[s * .014, 1.713, .089], [s * .04, 1.72, .081], [s * .06, 1.716, .066]], .006, hair, .002),
      ]))
  } else complexion(root, style)
  const neck = wrap([
    [1.656, .046, .052, -.02, skin], [1.61, .061, .07, -.017, skin],
    [1.565, .067, .071, -.025, skin], [1.52, .083, .08, -.031, skin],
    [1.45, .113, .102, -.027, skin],
  ], 0, 24)
  if ((style === 'ilara' || style === 'elva') && !procedural) neck.scale(.87, 1, .9).translate(0, -.04, 0)
  torso(style + '-neck', cloth, neck)
  head(style === 'lomar' ? 'lomar-long-hair' : style === 'gedrik' ? 'gedrik-grey-hair' : style + '-hair', cloth, ...locks(style))
  if (style === 'gedrik') torso('gedrik-scar', cloth, ...[0, .007].map(d =>
    cord([[-.06, 1.6 + d, .008], [-.052, 1.584 + d, .019], [-.04, 1.565 + d, .031], [-.022, 1.54 + d, .047],
      [.006, 1.512 + d, .053]], .003, d ? '#c28e72' : '#783e35', .001)))
  if (style === 'lars') {
    head('lars-copper-earring', brass, paint(new T.TorusGeometry(.021, .0043, 7, 24)
      .rotateY(-.74).translate(-.09, 1.639, .002), '#ed9344'), bead([-.086, 1.661, -.002], [.007, .008, .008], '#ffbb62'))
    head('lars-headscarf', cloth, wrap([
      [1.785, .095, .104, -.015, '#782517'], [1.775, .103, .119, -.014, '#ba432b'],
      [1.769, .105, .121, -.014, '#f2ac55'], [1.765, .106, .12, -.014, '#952e23'],
      [1.745, .109, .121, -.014, '#b4492b'], [1.74, .108, .122, -.014, '#62201c'],
    ], .0015).rotateZ(.064).translate(.113, 0, 0),
    bead([.036, 1.746, -.13], [.034, .028, .03], '#8f2e21'),
    cord([[.035, 1.75, -.135], [.084, 1.691, -.138], [.081, 1.616, -.115], [.1, 1.552, -.123]], .019, '#9d372b', .006),
    cord([[.039, 1.754, -.134], [.046, 1.664, -.14], [.067, 1.603, -.125]], .014, '#ba4a2d', .005))
  }
  if (style === 'toban') {
    head('miller-cap', cloth, wrap([
      [1.877, .002, .002, 0, '#d7c7a6'], [1.868, .073, .082, 0, '#ece0c8'],
      [1.835, .117, .123, -.004, '#e8d8ba'], [1.795, .136, .137, -.012, '#ceb995'],
      [1.775, .119, .122, -.013, '#807055'], [1.77, .098, .11, -.012, '#a08c69'],
    ], .004).rotateZ(-.22).translate(-.385, .042, 0),
    wrap([[1.795, .095, .103, -.014, '#8e7859'], [1.781, .11, .117, -.013, '#cdba97'],
      [1.773, .108, .115, -.013, '#ecdcbf'], [1.756, .108, .115, -.013, '#dac5a0'],
      [1.752, .108, .115, -.013, '#997550'], [1.746, .11, .117, -.013, '#ead9bc']], .001))
  }
}
