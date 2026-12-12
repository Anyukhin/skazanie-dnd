import * as THREE from 'three'
import { workshop, sides, oval, cut, hoop, lock, line, type Piece, type Row, gold, brass, hide, umber, iron, steel, bone, dark, tau } from './astohan-outlaw-cut'
import { portrait } from './astohan-outlaw-portraits'

type Boots = 'bands' | 'rider' | 'mail' | 'fur' | 'spats' | 'low' | 'plates'
type Garment = 'jerkin' | 'doublet' | 'vest' | 'brigandine' | 'cuirass' | 'pelt' | 'tunic' | 'robe'
type Hair = 'shag' | 'plume' | 'bald' | 'hood' | 'knot' | 'helm' | 'crest' | 'cowl' | 'veil' | 'cap' | 'locks' | 'thief' | 'mitre' | 'turban' | 'tricorn' | 'sallet' | 'gladius'
type Beard = '' | 'fork' | 'chops' | 'chin' | 'braid' | 'moustache'
type Style = {
  head: Hair, beard: Beard, hair: string, skin: string, jaw: number, width: number, garment: Garment,
  cloth: string, trim: string, sleeve: string, pants: string, bag: number, boots: Boots, leather: string
}

function style(head: Hair, beard: Beard, hair: string, skin: string, jaw: number, width: number, garment: Garment,
  cloth: string, trim: string, sleeve: string, pants: string, bag: number, boots: Boots, leather: string): Style {
  return { head, beard, hair, skin, jaw, width, garment, cloth, trim, sleeve, pants, bag, boots, leather }
}

const styles = {
  'srd-bandit': style('shag', '', '#38221c', '#ffe6d2', .84, .89, 'jerkin', '#246464', '#cb5030', '#c3ae80', '#514134', .87, 'bands', '#56382b'),
  'srd-bandit-captain': style('plume', 'fork', '#312328', '#daac84', 1.03, 1, 'doublet', '#612651', gold, '#942e53', '#33283e', 1.08, 'rider', '#30212a'),
  'tough-boss': style('bald', 'chops', '#211b1b', '#c59880', 1.24, 1.19, 'vest', '#432d28', brass, '#966048', '#354054', 1.23, 'plates', '#322427'),
  bandit: style('hood', 'chin', '#8e4a29', '#ffe4d5', .96, .94, 'tunic', '#55613a', '#a8a565', '#7c603e', '#565139', 1.04, 'spats', '#74452b'),
  'bandit-captain': style('knot', 'fork', '#231d22', '#ce9875', .97, 1.04, 'brigandine', '#333038', '#d2a05c', '#862c30', '#442528', .94, 'rider', '#55322b'),
  veteran: style('helm', 'moustache', '#bbb5a9', '#f4cfc5', 1.09, 1, 'cuirass', '#567084', '#a8c0c3', '#324969', '#29343a', .9, 'mail', iron),
  berserker: style('crest', 'braid', '#a84921', '#ffe3cf', 1.15, 1.11, 'pelt', '#805336', bone, '#cc8761', '#322c26', 1, 'fur', '#603d28'),
  guard: style('helm', '', '#62311d', '#ffedca', .91, .94, 'brigandine', '#4c6263', brass, '#778847', '#433932', .92, 'spats', umber),
  cultist: style('veil', '', '#41252a', '#f8cec5', .85, .92, 'robe', '#432639', '#c9553c', '#512536', '#2f2027', .82, 'low', dark),
  'cult-fanatic': style('cowl', 'chin', '#311c19', '#cc927a', 1.04, 1.07, 'robe', '#84252e', bone, '#351b29', '#4c2025', .93, 'plates', '#46202a'),
  acolyte: style('locks', '', '#b8783b', '#fcddce', .88, .91, 'robe', '#a4b9b2', '#d2a35a', '#778488', '#706c60', .89, 'low', '#816049'),
  mage: style('turban', 'braid', '#cdc6bb', '#c08964', .94, .94, 'robe', '#363a72', gold, '#6d629b', '#392e4e', .81, 'rider', '#34283e'),
  commoner: style('cap', 'chin', '#784a32', '#e8b993', .99, .98, 'tunic', '#896847', '#8e7847', '#b79568', '#6b5c45', 1.03, 'low', '#493121'),
  scout: style('cap', '', '#c96a36', '#fce6d5', .86, .92, 'jerkin', '#746544', '#545e33', '#575337', '#393e33', .82, 'rider', '#573926'),
  spy: style('thief', 'chin', '#26222a', '#ad765b', .89, .9, 'tunic', '#272438', '#787789', '#3a3447', '#28262b', .84, 'bands', '#28212e'),
  'warrior-veteran': style('locks', 'fork', '#938376', '#dba383', 1.04, 1.06, 'brigandine', '#5d4031', steel, '#33424b', '#302e28', 1.12, 'plates', '#442f23'),
  'guard-captain': style('sallet', 'moustache', '#472420', '#f0d7b6', 1, 1.03, 'cuirass', '#315657', gold, '#203b41', '#264043', .92, 'rider', '#3d2926'),
  knight: style('sallet', '', '#a28355', '#eed7b8', 1.12, 1.1, 'cuirass', '#899db1', '#e8ce88', '#512335', '#474655', .96, 'mail', steel),
  gladiator: style('gladius', 'chops', '#63341d', '#ca8860', 1.21, 1.15, 'vest', '#80362b', gold, '#975734', '#643731', .85, 'spats', hide),
  tough: style('knot', '', '#604735', '#e4bd8e', 1.22, 1.14, 'vest', '#465035', iron, '#b27d59', '#43332b', 1.16, 'spats', umber),
  pirate: style('tricorn', 'moustache', '#9c4a2d', '#f1b881', .97, .97, 'doublet', '#214451', brass, '#b29468', '#503932', 1.13, 'plates', '#583726'),
  'priest-acolyte': style('hood', '', '#603f27', '#a97d66', .97, .94, 'robe', '#87663b', bone, '#c6a575', '#594239', .9, 'bands', '#53301c'),
  priest: style('mitre', 'fork', '#dfd9c7', '#f3bb93', 1.08, 1.02, 'robe', '#dad0aa', '#d49a3b', '#a3312c', '#77654a', .9, 'rider', '#6a3d2c'),
}

export type Outlaw = keyof typeof styles
export type Outfit = Style
export const isOutlaw = (key: string): key is Outlaw => Object.hasOwn(styles, key)

function footwear(s: Style, side: number) {
  const { pants, boots, bag, leather } = s
  const high = boots === 'rider' || boots === 'mail'
  const top = high ? 514 : boots === 'low' ? 282 : boots === 'bands' ? 380 + 34 * side : boots === 'fur' ? 420 : 393
  const rim = high ? 85 : 79
  const cuff = boots === 'plates' ? steel : boots === 'mail' ? iron : boots === 'bands' ? '#b29368' : leather
  const shin = boots === 'mail' ? steel : leather
  const parts: Piece[] = []
  const rows: Row[] = [[1016, 69, 97, pants, -31], [933, 92, 116, pants, -32], [835, 101, 109, pants, -37],
    [727, 91, 108, pants, -38], [630, 85, 101, pants, -30], [581, 82, 94, pants, -32]]
  if (!high) rows.push([510, 72, 81, pants, -36], [top + 68, 72, 79, pants, -44])
  rows.push([top + 39, 82, 92, pants, -42], [top + 20, 86, 84, pants, -43], [top - 15, 55, 62, pants, -45])
  parts.push(cut(rows, (a, i, x, y, z) => {
    const fold = Math.cos(9 * a + i * .73) * .047, scale = Math.min(1 + i * .045, bag) + fold
    const stripe = s.garment === 'doublet' && Math.cos(a * 6) > .95
    return [x * scale, y + 9 * Math.sin(i + a * 3), (z + 32) * scale - 32, .89 + fold * 4 + .1 * Math.cos(i * 3), stripe ? '#6d3756' : undefined]
  }, 24))
  parts.push(cut([[top + 3, 54, 58, dark, -43], [top, rim, 92, cuff, -43], [top - 7, rim + 3, 95, cuff, -43],
    [top - 20, rim + 1, 94, cuff, -43], [top - 66, rim + 4, 94, cuff, -48], [top - 70, rim - 7, 81, dark, -48],
    [top - 76, 69, 78, shin, -48], [top * .56, 63, 74, shin, -62], [156, 53, 65, shin, -74],
    [133, 59, 71, shin, -74], [118, 54, 70, shin, -76], [79, 56, 76, shin, -77]],
  (a, i, x, y, z) => [x, y + (i < 6 ? (high ? 30 : 11) * Math.cos(a) + 10 * side * Math.sin(a) : 0), z,
    .82 + .15 * Math.cos(a * 6) + (i === 2 ? .36 : 0)], 24))
  const toe = boots === 'plates' || boots === 'mail'
  parts.push(cut([[128, 48, 62, leather, -74], [97, 56, 84, leather, -59], [73, 63, 123, leather, -21],
    [58, 68, 149, leather, 3], [36, 68, 156, leather, 7], [29, 68, 156, dark, 7], [26, 71, 158, dark, 7],
    [5, 71, 158, dark, 7], [0, 68, 155, dark, 7], [0, 1, 1, dark]],
  (a, i, x, y, z) => [x * (1 + .11 * Math.cos(a)), y, z, 1, i < 5 && toe && z > 34 ? steel : undefined], 20))
  if (boots === 'bands' || boots === 'spats' || boots === 'fur') {
    for (let h = 171, i = 0; h < top - 46; h += 30, i++) {
      const r = (h - 171) * .056 + 64
      parts.push(cut([[h + 8, r + 4, r + 13, cuff], [h, r + 5, r + 14, cuff], [h - 20, r + 1, r + 10, umber]],
        (a, _, x, y, z) => [x, y + (i % 2 ? -17 : 17) * Math.sin(a), z - 71 + (h - 171) * .13], 14))
    }
  }
  if (boots === 'fur') for (let i = 0; i < 13; i++) {
    const a = i * tau / 13, x = 68 * Math.sin(a), z = 84 * Math.cos(a)
    parts.push(lock(i % 2 ? '#99643d' : '#593c29', 37, [x, top + 8, z - 43], [x * 1.5, top - 34, z * 1.38 - 42], [x * 1.27, top - 91 - i % 4 * 13, z * 1.19 - 38]))
  }
  if (high || toe) {
    parts.push(cut([[186, 61, 77, dark, -70], [157, 60, 75, dark, -71]], undefined, 16))
    parts.push(oval(boots === 'mail' ? iron : gold, [side * 51, 174, -32], [11, 18, 19]))
    if (boots === 'mail') parts.push(oval(iron, [0, 545, 45], [80, 95, 57]), oval(steel, [0, 550, 58], [69, 81, 52]))
    else parts.push(hoop(brass, 20, 5, [side * 70, top - 36, 4], side * 1.1))
  }
  return parts.map(part => part.translate(side * 91, 0, 0))
}

function sleeves(s: Style, side: number) {
  const { garment, sleeve, cloth, trim } = s
  const bare = garment === 'pelt' || garment === 'vest'
  const armored = garment === 'cuirass' || garment === 'brigandine'
  const color = bare ? sleeve : armored ? iron : sleeve
  const r = (bare ? 87 : 73) * s.width
  const rows: Row[] = [[-104, 35, 40, color], [-162, r * .81, r * .82, color], [-219, r * 1.13, r * 1.14, color],
    [-273, r, r * 1.1, color], [-320, r * .8, r * .85, color], [-371, r * .84, r * .93, color],
    [-410, r * .72, r * .76, color], [-446, 59, 60, color], [-481, 60, 64, color], [-563, 41, 46, color]]
  const parts = [cut(rows, (a, i, x, y, z) => [x, y, z, .92 + .08 * Math.cos(7 * a + i)])]
  if (!bare) {
    const puff = garment === 'doublet', coat = armored ? steel : puff ? sleeve : cloth
    const radius = (puff ? 116 : armored ? 114 : 101) * s.width
    parts.push(cut([[-122, 49, 56, coat], [-176, radius * .9, radius * .95, coat], [-236, radius, radius, coat],
      [-294, radius, radius, coat], [-307, radius + 1, radius + 2, trim], [-314, radius, radius, trim], [-318, 61, 61, dark]],
    (a, i, x, y, z) => {
      const fold = puff ? .12 * Math.cos(9 * a) : .014 * Math.cos(8 * a)
      return [x * (1 + fold), y + (armored ? 24 * Math.sin(a) : 0), z * (1 + fold), .9 + fold, puff && fold < -.06 && i < 4 ? cloth : undefined]
    }, 36))
    parts.push(cut([[-374, 69, 73, sleeve], [-390, 76, 77, sleeve], [-407, 69, 69, sleeve], [-427, 67, 69, trim], [-430, 59, 60, dark]]))
  }
  const leather = armored ? iron : s.leather
  parts.push(cut([[-482, 54, 59, dark], [-488, 73, 78, trim], [-509, 73, 78, trim], [-515, 69, 72, leather],
    [-580, 59, 59, leather], [-634, 48, 50, leather], [-638, 49, 53, trim], [-648, 48, 53, trim], [-650, 31, 31, dark]], undefined, 16))
  if (garment === 'vest' && side === -1) {
    parts.push(cut([[-149, 67, 67, iron], [-198, 129, 128, iron], [-252, 144, 136, '#65636a'], [-291, 136, 135, iron],
      [-295, 141, 138, brass], [-312, 141, 138, brass], [-318, 113, 109, dark]], undefined, 24))
    for (let i = 0; i < 10; i++) parts.push(oval(gold, [131 * Math.sin(i * tau / 10), -273, 131 * Math.cos(i * tau / 10)], [10, 10, 10]))
  }
  return parts.map(part => part.rotateZ(side * Math.PI / 2).translate(0, 1455, -63))
}

function coat(s: Style) {
  const { cloth, trim, width: w, garment } = s
  const open = garment === 'vest' || garment === 'pelt'
  const plate = garment === 'cuirass'
  const long = garment === 'doublet' || garment === 'robe'
  const lengths = { veil: 477, cowl: 613, hood: 543, mitre: 389, turban: 376, locks: 682 }
  const hem = garment === 'robe' && s.head in lengths ? lengths[s.head as keyof typeof lengths]
    : long ? 730 : garment === 'jerkin' ? 925 : garment === 'vest' ? 912 : 866
  const chest = open ? s.sleeve : cloth
  const parts = [
    cut([[1631, 55, 55, '#a27155', -18], [1581, 71, 68, '#925d40', -16], [1503, 95, 98, '#915533', -27]]),
    cut([[1542, 59, 64, chest, -22], [1519, 141, 103, chest, -28], [1470, 193, 145, chest, -25],
      [1401, 202, 163, chest, -24], [1340, 190, 166, chest, -18], [1288, 177, 152, chest, -14],
      [1220, 167, 146, chest, -14], [1130, 159, 139, chest, -19], [1055, 164, 140, chest, -21],
      [1032, 166, 142, cloth, -22], [947, 210, 178, cloth, -30], [hem + 11, 222, 181, cloth, -36],
      [hem + 6, 223, 182, trim, -36], [hem, 223, 182, trim, -36]],
    (a, i, x, y, z) => {
      const fold = (i >= 10 ? (long ? .078 : .035) : plate ? .019 : .012) * Math.cos(a * 12 + i * .1)
      const point = Math.max(0, Math.cos(a)) ** 4
      const lift = i > 10 ? (garment === 'robe' ? 73 : long ? 154 : 7) * point : 0
      const flare = i < 10 ? w : Math.max(w, .98) + (i > 10 && long ? .12 : .04)
      return [x * flare * (1 + fold), y + lift, z * flare * (1 + fold), .95 + 2 * fold - .13 * (i % 2)]
    }, 48),
  ]
  if (open) for (const side of sides) {
    parts.push(oval(chest, [side * 91, 1400, 102], [108, 71, 48], side * .06))
  }
  if (garment === 'vest' || garment === 'doublet') {
    for (const side of sides) parts.push(cut([[1557, 63, 66, trim, -25], [1540, 156, 142, cloth, -25],
      [1499, 230, 174, cloth, -18], [1406, 219, 192, cloth, -16], [1332, 204, 185, cloth, -12],
      [1202, 180, 161, cloth, -13], [1080, 170, 144, cloth, -18]],
    (a, i, x, y, z) => [side * x * w, y, z * w, 1, a < .56 ? trim : i === 0 ? trim : cloth], 25, .48, Math.PI - .479))
  }
  if (s.head === 'knot' && garment === 'brigandine' || s.head === 'sallet' || s.head === 'cowl') {
    const cloak = s.head === 'cowl' ? '#331e28' : s.sleeve
    const length = s.boots === 'mail' ? 510 : 703
    parts.push(cut([[1540, 117, 129, cloak], [1490, 224, 179, cloak], [1301, 243, 220, cloak],
      [1046, 229, 233, cloak], [length + 31, 275, 300, cloak], [length + 20, 278, 301, trim], [length + 15, 278, 301, trim], [length, 278, 301, cloak]],
    (a, i, x, y, z) => [x * w, y - 64 * Math.cos(a), z * w - 60 - (i > 3 ? 60 : 0) + 22 * Math.cos(a * 11), .82 + .25 * Math.cos(a * 11)],
    36, 1.87, tau - 3.74))
  }
  if (s.head === 'gladius' || s.head === 'crest') {
    for (let i = -3; i <= 3; i++) {
      const a = i * .31
      parts.push(cut([[1063, 184, 164, s.leather], [928, 272, 210, s.leather],
        [799 + Math.abs(i) * 28, 284, 228, s.leather], [781 + Math.abs(i) * 28, 284, 228, trim]],
      (angle, _, x, y, z) => [x, y, z - 24, .93 + .15 * Math.cos(20 * angle)], 6, a - .146, .292))
    }
  }
  return parts
}

function belt(s: Style) {
  const { width: w, trim, leather } = s
  const wide = s.garment === 'vest' || s.garment === 'pelt'
  const top = wide ? 1166 : 1136
  const parts = [cut([[top, 151, 129, dark, -18], [top - 5, 182, 158, leather, -18], [top - 11, 182, 158, leather, -18],
    [1063, 181, 158, leather, -19], [1059, 181, 157, dark, -19], [1055, 161, 144, dark, -19]],
  (a, _, x, y, z) => [w * x, y + (s.garment === 'jerkin' ? 26 * Math.sin(a) : 0), z * w])]
  const y = (top + 1055) / 2, z = 141 * w
  const scale = wide ? 48 : 34
  parts.push(oval(brass, [0, y, z], [scale * 1.1, scale, 16]), hoop(gold, scale * .8, 4, [0, y, z + 12]), oval(trim, [0, y, z + 14], [15, 17, 7]))
  for (const side of sides) for (let i = 1; i < 8; i++) {
    const a = side * i * .39
    parts.push(oval(brass, [184 * w * Math.sin(a), y, (158 * Math.cos(a) - 19) * w], [7, 8, 7]))
  }
  if (!wide) parts.push(oval(umber, [-151 * w, 1022, 74], [66, 75, 43]), oval(hide, [-151 * w, 1054, 87], [65, 41, 40]), oval(brass, [-151 * w, 1039, 127], [9, 9, 5]))
  return parts
}

function insignia(s: Style) {
  const { garment, cloth, trim, width: w } = s
  const parts: Piece[] = []
  if (garment === 'vest') {
    for (let i = -5; i <= 5; i++) {
      const a = i * .136
      parts.push(hoop(gold, 17, 5, [189 * Math.sin(a), 1536 - 200 * Math.cos(a), 217 * Math.cos(a) - 21], a + (i % 2) * 1.1))
    }
    for (const d of sides) parts.push(oval(gold, [d * 122, 1387, 164], [27, 27, 22]), oval(iron, [d * 122, 1387, 179], [15, 15, 12]))
    parts.push(oval(brass, [0, 1293, 194], [36, 44, 13]), hoop(gold, 30, 5, [0, 1293, 207]))
  } else if (garment === 'doublet') {
    for (let i = 0; i < 4; i++) {
      const r = 83 - i * 9, h = 1530 - i * 47
      parts.push(cut([[h, r * .44, 24, '#947358'], [h - 25, r * .84, 40, '#f2e6c6'], [h - 74, r, 55, bone], [h - 78, r, 56, '#fff1cb']],
        (a, j, x, y, z) => [x, y + j * 7 * Math.abs(Math.sin(a)), z + 94 + i * 17 + 10 * Math.cos(10 * a), 1 + .26 * Math.cos(10 * a)], 40))
      for (const side of sides) {
        const y = 1316 - i * 45, x = 103 - i * 4, z = 158 - i * 7
        parts.push(line(brass, 4, [side * x, y, z - 10], [side * 51, y - 10, z - 6], [0, y - 8, z]))
        parts.push(oval(gold, [side * x, y, z - 10], [11, 11, 12]))
      }
    }
    parts.push(oval(gold, [0, 1473, 168], [26, 32, 13]), oval('#278885', [0, 1473, 177], [19, 24, 12]))
  } else if (garment === 'jerkin' || garment === 'tunic') {
    const scarf = garment === 'jerkin' ? trim : cloth
    parts.push(cut([[1586, 81, 96, scarf], [1564, 121, 113, scarf], [1543, 153, 135, scarf], [1534, 145, 130, dark],
      [1525, 168, 144, scarf], [1501, 179, 146, scarf], [1486, 164, 147, scarf]],
    (a, i, x, y, z) => [x, y - Math.max(0, Math.cos(a)) ** 3 * (i * 13 + 19) + Math.sin(a) * (i % 2 ? 17 : 7), z - 17, .85 + i % 2 * .3]))
    for (const front of sides) parts.push(cut([[1517, 12, 9, umber], [1437, 12, 12, hide], [1345, 12, 12, hide],
      [1242, 12, 12, hide], [1137, 12, 10, umber], [1100, 9, 8, umber]],
    (_, i, x, y, z) => [x * 2.8 + [89, 59, 0, -59, -99, -107][i], y, z + (front * [75, 154, 168, 146, 113, 81][i] - 18) * w], 12))
    parts.push(hoop(brass, 24, 5, [0, 1352, 150 * w + 16]))
  } else if (garment === 'robe') {
    parts.push(cut([[1583, 83, 87, trim], [1578, 92, 94, cloth], [1523, 173, 129, cloth], [1473, 252, 168, cloth],
      [1454, 260, 182, trim], [1434, 267, 185, trim], [1431, 267, 185, dark]],
      (a, i, x, y, z) => [x * w, y - i * 18 * Math.max(0, Math.cos(a)) ** 4, z * w - 24, .93 + .14 * Math.cos(a * 12)]))
    for (const side of sides) {
      parts.push(cut([[1510, 183, 142, trim], [1360, 214, 188, trim], [1255, 194, 169, trim], [1127, 180, 161, trim]],
        (a, _, x, y, z) => [side * x * w, y, z * w - 18, 1, a < .29 || a > .49 ? brass : trim], 8, .26, .26))
    }
  } else if (garment === 'pelt') {
    parts.push(oval(umber, [-153, 1510, -30], [141, 100, 177]))
    for (let i = 0; i < 22; i++) {
      const a = i * tau / 22, x = Math.sin(a), z = Math.cos(a)
      parts.push(lock([hide, umber, '#b78251'][i % 3], 61, [-153 + x * 68, 1557, z * 74 - 17],
        [-141 + x * 164, 1508, z * 232 - 19], [-141 + x * 151, 1354 - i % 4 * 27, z * 194 - 32]))
    }
    for (let i = -4; i <= 4; i++) parts.push(lock(bone, 16, [i * 20, 1452 + 4 * i ** 2, 183 - i * i * 4],
      [i * 23, 1404 + 4 * i ** 2, 190 - i * i * 3], [i * 24, 1350 + 5 * i ** 2, 181 - i * i * 2]))
  } else {
    for (let i = 0; i < 5; i++) {
      const width = (197 - i * 6) * w, depth = (174 - i * 5) * w, y = 1410 - i * 54
      parts.push(cut([[y, width - 10, depth - 10, iron], [y - 43, width + 6, depth + 2, cloth],
        [y - 46, width + 6, depth + 4, trim], [y - 50, width + 6, depth + 4, trim], [y - 55, width - 10, depth - 7, dark]],
      (a, _, x, h, z) => [x, h - 27 * Math.cos(a) ** 4, z - 16]))
      if (garment === 'brigandine') for (let j = 0; j < 14; j++) {
        const a = j * tau / 14
        parts.push(oval(brass, [width * Math.sin(a), y - 30 - 27 * Math.cos(a) ** 4, depth * Math.cos(a) - 16], [7, 7, 7]))
      }
    }
    parts.push(cut([[1561, 87, 91, trim], [1551, 94, 98, iron], [1523, 117, 121, cloth], [1477, 212, 181, cloth], [1470, 213, 183, trim]],
      (a, i, x, y, z) => [x, y - i * 18 * Math.cos(a) ** 4, z - 25]))
  }
  return parts
}

/** Сохраняем кисти, глаза и клипы Путника. Все слои одежды кроятся на его скелете. */
export function dressOutlaw(root: THREE.Group, key: Outlaw) {
  const body = root.getObjectByName('Male_Peasant_Body')
  if (!(body instanceof THREE.SkinnedMesh)) return false
  const s = styles[key]
  for (const name of ['Body', 'Arms_1', 'Legs', 'Feet']) {
    const part = root.getObjectByName('Male_Peasant_' + name)
    if (part) part.visible = false
  }
  const fit = workshop(body)
  fit.head(portrait(root, s))
  fit.chest('coat', coat(s))
  fit.chest('belt', belt(s), true)
  if (s.garment === 'vest') fit.clasp(insignia(s))
  else fit.chest('insignia', insignia(s), s.garment === 'cuirass')
  if (s.garment === 'robe') {
    const z = 167 * s.width
    fit.clasp([hoop(gold, 38, 6, [0, 1405, z]), oval(dark, [0, 1405, z - 4], [37, 37, 9]),
      oval(s.trim, [0, 1405, z + 4], [13, 28, 8])])
  }
  for (const side of sides) fit.leg(footwear(s, side), side)
  fit.sleeves(sides.flatMap(side => sleeves(s, side)))
  return true
}
