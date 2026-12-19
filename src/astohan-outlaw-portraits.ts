import * as THREE from 'three'
import type { Outfit } from './astohan-outlaws'
import { oval, cut, hoop, lock, line, sides, type Piece, gold, brass, iron, steel, bone, dark, tau } from './astohan-outlaw-cut'

// Черты корректируем в исходной позе, сохраняя веса глаз, век и нижней челюсти.
function features(root: THREE.Group, s: Outfit) {
  for (const name of ['traveler_Head_Face', 'traveler_Head_Eyes', 'traveler_Head_Eyebrows', 'Male_Peasant_Arms_2']) {
    const mesh = root.getObjectByName(name)
    if (!(mesh instanceof THREE.SkinnedMesh)) continue
    const arm = name.endsWith('Arms_2')
    const eye = name.endsWith('Eyes')
    const brow = name.endsWith('Eyebrows')
    if (!eye) mesh.material.color.set(brow ? s.hair : s.skin)
    const p = mesh.geometry.getAttribute('position')
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i)
      if (arm) {
        const radius = THREE.MathUtils.smoothstep(Math.abs(x), .572, .682)
        p.setXYZ(i, x, 1.455 + (y - 1.455) * radius, -.065 + (z + .065) * radius)
        continue
      }
      const jaw = 1 - THREE.MathUtils.smoothstep(y, 1.619, 1.714)
      const nose = Math.max(0, z - .084) * Math.max(0, 1 - Math.abs(y - 1.666) * 26)
      const scale = 1 + (s.jaw - 1) * (.44 + .65 * jaw)
      p.setXYZ(i, x * scale, y + (brow ? (s.jaw - 1) * .024 : 0), z + jaw * (s.jaw - 1) * .029 + nose * (1 - s.jaw) * 2)
    }
    p.needsUpdate = true
    if (!arm) mesh.geometry.computeVertexNormals()
    mesh.computeBoundingSphere()
  }
}

function whiskers(s: Outfit, parts: Piece[]) {
  const { hair, beard, jaw } = s
  if (!beard) return
  const long = beard === 'braid' || beard === 'fork'
  for (const d of sides) {
    if (beard !== 'chin') {
      parts.push(lock(hair, beard === 'chops' ? 16 : 12, [0, 1650, 95], [d * 31, 1655, 107], [d * (long ? 75 : 55), long ? 1648 : 1617, 77]))
      parts.push(lock(hair, 9, [0, 1652, 95], [d * 28, 1640, 105], [d * 46, 1624, 79]))
    }
    if (beard === 'moustache') continue
    for (let i = 0; i < 6; i++) {
      const x = (72 - i * 12) * d * jaw, z = 2 + i * 16
      const length = (long ? 108 : 45) + 10 * i
      parts.push(lock(i === 2 && beard === 'fork' ? '#a29381' : hair, 21, [x, 1675 - 10 * i, z],
        [x * .92, 1612 - i * 6, z + 29], [x * .61, 1661 - length, 47 + i * 8]))
    }
  }
  if (beard === 'braid') {
    for (let i = 0; i < 7; i++) parts.push(oval(i === 5 ? gold : hair, [0, 1539 - i * 15, 98 + 10 * i], [26 - i, 26, 22], i % 2 ? .53 : -.5))
  }
}

function hairdo(s: Outfit, parts: Piece[]) {
  const { hair, head } = s
  if (head === 'helm' || head === 'sallet' || head === 'gladius' || head === 'veil') return
  if (head === 'bald') {
    parts.push(line('#9d6a53', 2, [-22, 1756, 70], [-45, 1720, 78], [-69, 1671, 50]))
    for (const d of sides) parts.push(hoop(gold, 17, 4, [d * 98, 1641, -3], d * .88))
    return
  }
  if (head === 'crest') {
    for (let i = 0; i < 12; i++) {
      const a = i * .215 - .8
      parts.push(lock(i % 3 ? hair : '#c16d34', 41, [0, 1705 + 65 * Math.cos(a), -99 * Math.sin(a)],
        [0, 1710 + 181 * Math.cos(a), -155 * Math.sin(a)], [0, 1710 + 189 * Math.cos(a + .28), -193 * Math.sin(a + .28)], .93))
    }
    for (const d of sides) for (let i = 0; i < 2; i++) {
      parts.push(line('#2f5765', 4, [d * (36 + i * 9), 1685, 80 - i * 5], [d * (58 + i * 7), 1652 + i * 9, 60 - i * 4]))
    }
    return
  }
  parts.push(cut([[1819, 1, 1, hair], [1799, 69, 76, hair], [1760, 88, 106, hair], [1711, 87, 107, hair], [1647, 78, 89, hair]],
    (a, i, x, y, z) => [x, y + Math.max(0, Math.cos(a)) ** 1.8 * (i === 4 ? 94 : i === 3 ? 31 : 0), z - 14,
      .76 + .24 * Math.cos(a * 12)]))
  for (let i = 0; i < 18; i++) {
    const a = i * tau / 18, x = Math.sin(a), z = Math.cos(a)
    const front = Math.max(0, z)
    const shag = head === 'shag', short = ['cap', 'plume', 'tricorn', 'mitre', 'turban', 'thief'].includes(head)
    const radius = short ? 84 : 107
    parts.push(lock(i % 4 ? hair : new THREE.Color(hair).multiplyScalar(1.43).getStyle(), shag ? 32 : short ? 17 : 26,
      [33 * x, 1802, 38 * z - 14], [(short ? 94 : 114) * x + (short ? 0 : 17), 1794 + 8 * Math.cos(i * 4), (short ? 107 : 130) * z - 16],
      [radius * x - (shag ? 42 * z : 0), 1634 + (shag ? 61 : 103) * front + 31 * Math.cos(a * 7), 108 * z - 21]))
  }
  if (head === 'knot') {
    parts.push(oval(hair, [0, 1833, -78], [67, 65, 69]), hoop(gold, 60, 6, [0, 0, 0]).rotateX(1.3).translate(0, 1802, -69))
  }
  if (head === 'shag') {
    parts.push(hoop(gold, 15, 3, [-85, 1646, 0], -.38))
    parts.push(cut([[1676, 79, 120, '#ce5234'], [1664, 86, 124, '#b93c26'], [1640, 85, 112, '#7b261c'],
      [1636, 89, 113, '#b84126'], [1618, 84, 106, '#a03728'], [1609, 77, 103, '#74281e'], [1605, 85, 105, '#bb442a'],
      [1587, 77, 97, '#942c21'], [1533, 83, 87, '#782115']],
    (a, i, x, y, z) => [x, y + (i % 3 * 5 + 11) * Math.sin(a) - i * 6 * (1 - Math.cos(a)), z - 2]))
  }
}

function headgear(s: Outfit, parts: Piece[]) {
  const { head, cloth, trim } = s
  if (head === 'plume') {
    const felt = '#2c1e35'
    const hat = cut([[172, 2, 2, felt], [178, 78, 90, felt], [162, 108, 121, felt], [90, 116, 130, felt],
      [88, 119, 133, gold], [83, 121, 135, '#a83d42'], [54, 126, 137, '#9c2c48'], [50, 126, 137, brass],
      [45, 177, 174, felt], [48, 254, 211, felt], [49, 262, 214, gold], [42, 263, 215, brass], [37, 254, 211, dark], [39, 73, 78, felt]],
    (a, i, x, y, z) => [x, y + (i > 8 && i < 13 ? 73 * Math.sin(a) ** 2 + 34 * Math.sin(a) : 0), z, .91 + .14 * Math.sin(4 * a)], 48)
    parts.push(hat.rotateZ(.105).translate(0, 1699, -20))
    for (let i = 0; i < 2; i++) {
      const color = i ? bone : '#307f84'
      parts.push(lock(color, 36, [114, 1804, 67], [181, 1982 - i * 59, 10 + i * 40], [303, 1952 - i * 75, -125 + i * 70], .26))
      parts.push(line(brass, 2, [113, 1797, 74], [174, 1900 - i * 35, 29 + i * 35], [299, 1952 - i * 75, -122 + i * 70]))
    }
    parts.push(oval(gold, [108, 1804, 78], [30, 30, 19]), oval('#238989', [108, 1804, 91], [18, 18, 13]))
  }
  if (head === 'cap' || head === 'thief' || head === 'tricorn') {
    const color = head === 'thief' ? dark : s.garment === 'tunic' ? s.leather : cloth
    parts.push(cut([[1850, 3, 5, color], [1841, 81, 89, color], [1806, 124, 141, color],
      [1770, 117, 129, color], [1765, 116, 128, trim], [1741, 112, 121, trim], [1739, 94, 103, color]],
    (a, i, x, y, z) => [x - Math.max(0, 4 - i) * 11, y + x * .084, z - 18, .86 + .15 * Math.cos(a * 12)]))
    if (head === 'tricorn') {
      parts.push(cut([[1741, 98, 102, dark], [1744, 192, 213, cloth], [1750, 202, 220, brass], [1756, 202, 220, gold]],
        (a, i, x, y, z) => [x, y + (i ? 84 * (.5 + .5 * Math.cos(a * 3)) : 0), z - 18], 48))
      parts.push(oval(dark, [-35, 1696, 78], [25, 20, 10]), line(dark, 4, [-84, 1721, 11], [-40, 1701, 84], [65, 1756, 65]))
    } else if (s.garment === 'jerkin') {
      parts.push(lock('#97854e', 20, [88, 1763, 58], [149, 1872, 1], [91, 1907, -119]))
    }
    if (head === 'thief') {
      for (const d of sides) parts.push(hoop(dark, 20, 8, [d * 33, 1698, 79], d * .26).scale(1, .84, 1).translate(0, 272, 0))
    }
  }
  if (head === 'mitre' || head === 'turban') {
    if (head === 'mitre') {
      parts.push(cut([[1958, 1, 63, gold], [1898, 84, 103, cloth], [1836, 121, 127, cloth], [1775, 107, 124, cloth],
        [1767, 111, 128, trim], [1749, 111, 128, trim]], (a, _, x, y, z) => [x, y, z - 23, 1, Math.abs(x) < 14 ? trim : undefined]))
    } else {
      for (let i = 0; i < 5; i++) parts.push(oval(i % 2 ? s.sleeve : cloth, [0, 1774 + i * 19, -11], [129 - i * 6, 49, 141 - i * 6], i % 2 ? .26 : -.26))
    }
    parts.push(oval(gold, [0, 1786, 116], [22, 31, 16]), oval('#407d92', [0, 1786, 123], [15, 23, 13]))
  }
  if (head === 'hood' || head === 'cowl' || head === 'veil') {
    parts.push(cut([[1870, 5, 4, cloth, -70], [1848, 81, 102, cloth, -35], [1815, 113, 138, cloth, -8],
      [1770, 128, 152, cloth], [1703, 138, 158, cloth], [1614, 129, 154, cloth, -3], [1538, 143, 139, cloth, -17]],
      (a, i, x, y, z) => [x, y, z, .86 + .1 * Math.cos(7 * a), Math.cos(a) > .67 ? trim : undefined], 32, .75, tau - 1.5))
    parts.push(cut([[1870, 5, 4, cloth, -70], [1848, 81, 102, cloth, -35], [1815, 113, 138, cloth, -8],
      [1770, 128, 152, cloth], [1764, 129, 153, trim]], undefined, 12, -.75, 1.5))
    if (head === 'veil') {
      parts.push(cut([[1681, 93, 122, dark], [1640, 104, 119, dark], [1570, 68, 96, dark]],
        (a, _, x, y, z) => [x, y - 54 * Math.cos(a), z, .89 + .12 * Math.cos(a * 9)]).translate(0, 48, 0))
    }
    if (head === 'cowl') for (const d of sides) {
      parts.push(lock(bone, 33, [d * 116, 1741, -3], [d * 235, 1826, 4], [d * 155, 1937, 60]))
    }
  }
  if (head === 'helm' || head === 'sallet' || head === 'gladius') {
    const shell = head === 'gladius' ? brass : iron
    parts.push(cut([[1860, 4, 4, shell], [1845, 56, 76, steel], [1809, 98, 111, shell], [1752, 114, 128, shell],
      [1748, 121, 135, steel], [1726, 122, 136, steel], [1725, 107, 120, iron]], undefined, 24).translate(0, 0, -16))
    for (const side of sides) parts.push(oval(iron, [side * 89, 1678, 3], [28, 80, 68], -side * .085),
      oval(brass, [side * 98, 1704, 55], [11, 12, 12]))
    if (s.garment === 'brigandine') parts.push(cut([[1771, 107, 119, iron], [1747, 171, 183, steel], [1741, 174, 184, iron]]).translate(0, 0, -16))
    if (head === 'gladius') {
      // Высокий поперечный гребень аренного шлема.
      for (let i = -7; i <= 7; i++) {
        const a = i * .165
        parts.push(lock(i % 2 ? '#9c3122' : '#bf522e', 26, [80 * Math.sin(a), 1756 + 91 * Math.cos(a), -15],
          [160 * Math.sin(a), 1751 + 146 * Math.cos(a), -14], [196 * Math.sin(a), 1773 + 193 * Math.cos(a), -15], .9))
      }
      parts.push(cut([[1761, 115, 134, shell], [1732, 146, 174, gold], [1725, 147, 175, brass]]).translate(0, 0, -16))
    } else if (head === 'sallet') {
      for (let i = 0; i < 8; i++) {
        parts.push(lock(s.sleeve, 32, [0, 1836, 42 - i * 19], [0, 1944, 41 - i * 32], [0, 1927 - i * 7, 80 - i * 48], .93))
      }
      if (s.boots === 'mail') {
        parts.push(cut([[1689, 98, 128, dark], [1677, 108, 144, shell], [1630, 104, 131, shell], [1581, 77, 104, steel]],
          (a, _, x, y, z) => [x, y, z, .95, Math.cos(a) > .67 && Math.cos(28 * a) > .55 ? dark : undefined], 48, -1.7, 3.4))
      }
    }
  }
}

export function portrait(root: THREE.Group, s: Outfit) {
  features(root, s)
  const parts: Piece[] = []
  hairdo(s, parts)
  whiskers(s, parts)
  headgear(s, parts)
  return parts
}
