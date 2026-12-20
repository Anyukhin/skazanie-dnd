import * as THREE from 'three'
import { cut, grain, jewel, sleeve, surface, weave, type Dress, type Fit } from './astohan-court-tailoring'

const TAU = Math.PI * 2, sides = [-1, 1]
const iron = '#606677', steel = '#9b9e9c', polish = '#d1cab5'
const brass = '#c79b61', bronze = '#855431', dark = '#25191a', leather = '#66412d'
const indigo = '#233558', blue = '#385083', green = '#485137', sage = '#788057'

function archiveWeave(ctx: CanvasRenderingContext2D) {
  grain(ctx)
  ctx.fillStyle = '#704e3b'
  ctx.fillRect(229, 0, 54, 256)
  ctx.fillStyle = '#d2ae7a'
  for (const x of [230, 235, 254, 275, 280]) ctx.fillRect(x, 0, 2, 256)
  ctx.fillRect(0, 240, 512, 2)
  ctx.fillRect(0, 246, 512, 2)
  // Две раскрытые страницы книги повторяются по всей длине борта.
  ctx.strokeStyle = '#d4b68b'
  ctx.lineWidth = 1.4
  for (let y = 0; y < 256; y += 14) {
    ctx.stroke(new Path2D('M238 2L244 4L250 2V9L244 11L238 9Z M244 4V11 M261 2L267 4L273 2V9L267 11L261 9Z M267 4V11'))
    ctx.translate(0, 14)
  }
}

export function archiveDress(torso: Dress, arms: Dress[], fit: Fit | null) {
  const wool = '#4b3026', hem = '#966a4c', linen = '#dfc9a2'
  const robe = weave(56, 22, (u, i) => {
    const v = i / 22, a = TAU * (u - .5)
    const pleat = Math.cos(13 * a + v * 1.2) + .36 * Math.sin(17 * a - v * 1.3)
    const width = .168 + .115 * v ** .57, depth = .132 + .108 * v
    const fold = .018 * v * pleat
    const shade = .81 + .18 * pleat
    return [(width + fold) * Math.sin(a), 1.055 - v * .893 + .014 * v * pleat,
      (depth + fold) * Math.cos(a) - .034,
      new THREE.Color(i === 22 ? hem : '#53372f').multiplyScalar(shade)]
  })
  const cloth = surface(.01, .93, archiveWeave, 512)
  if (fit) {
    fit('archive-robe', cloth, robe, (x, y) => {
      const left = THREE.MathUtils.smoothstep(x, -.21, .21)
      if (y >= .68) {
        const top = THREE.MathUtils.smoothstep(y, .98, 1.045)
        const leg = 1 - THREE.MathUtils.smoothstep(y, .68, .99)
        return [['spine_02', top], ['pelvis', 1 - top - leg], ['thigh_l', leg * left], ['thigh_r', leg * (1 - left)]]
      }
      const thigh = THREE.MathUtils.smoothstep(y, .406, .68)
      return [['thigh_l', thigh * left], ['thigh_r', thigh * (1 - left)],
        ['calf_l', (1 - thigh) * left], ['calf_r', (1 - thigh) * (1 - left)]]
    })
  } else torso('archive-robe', cloth, robe)
  const tweed = surface(.02, .87, grain, 512)
  torso('archive-doublet', tweed, cut([
    [1.617, .054, .05, dark], [1.571, .087, .083, linen, .016],
    [1.56, .095, .097, hem, .017], [1.534, .11, .11, '#b99972', .048],
    [1.524, .128, .123, linen, .085], [1.51, .171, .132, '#b89e79', .125],
    [1.494, .199, .142, wool, .167], [1.464, .204, .155, hem, .173],
    [1.366, .205, .157, '#523327', .083], [1.2, .168, .141, '#543726'],
    [1.121, .177, .145, '#604437'], [1.067, .179, .15, dark], [1.01, .176, .137, dark],
  ], .004))
  torso('archive-cowl', tweed, weave(48, 12, (u, i) => {
    const v = i / 12, gap = .28 + v * .16, a = gap + (TAU - 2 * gap) * u
    const c = Math.cos(a), wave = Math.sin(v * Math.PI)
    const fold = .012 * Math.cos(12 * a - 2 * v) + .006 * Math.sin(18 * a)
    return [(.079 + v * .267 + .051 * wave + fold) * Math.sin(a),
      1.55 - v * (.205 - .026 * c) + .087 * wave + v * fold, (.077 + .18 * v + .049 * wave + fold) * c - .036,
      new THREE.Color(i === 11 ? hem : wool).multiplyScalar(.92 + fold * 14)]
  }))
  torso('archive-belt', surface(.14, .74), cut([
    [1.102, .178, .154, dark], [1.095, .186, .155, bronze], [1.084, .187, .156, leather],
    [1.034, .19, .161, '#482d21'], [1.028, .192, .163, bronze], [1.021, .19, .158, dark],
  ]))
  torso('archive-straps', surface(.1, .6), ...sides.map(side =>
    weave(4, 18, (u, i) => {
      const v = i / 18, a = side * (1.04 - 2.25 * v)
      return [(.223 - .04 * v) * Math.sin(a) + .024 * (u - .5),
        1.456 - .345 * v - .029 * side * (u - .5),
        (.177 - .026 * v) * Math.cos(a) - .008 + side * .006,
        new THREE.Color(u === 0 || u === 1 ? bronze : leather)]
    })))
  arms.forEach((attach, index) => {
    const side = index < 2 ? 1 : -1, upper = index % 2 === 0
    attach((side > 0 ? 'left-' : 'right-') + (upper ? 'wool-sleeve' : 'linen-cuff'), tweed,
      sleeve(.19, 1.459, -.068, side, upper ? [
        [-.089, .051, wool], [-.045, .101, wool], [.038, .103, hem], [.064, .096, wool],
        [.086, .091, wool], [.101, .093, hem], [.134, .087, wool], [.188, .082, '#654331'],
        [.23, .082, wool], [.265, .079, wool], [.288, .054, wool],
      ] : [
        [.192, .042, wool], [.244, .071, wool], [.258, .09, hem], [.264, .091, leather], [.279, .087, '#60402b'], [.326, .09, wool],
        [.384, .097, '#653f2d'], [.418, .105, hem], [.43, .101, leather], [.431, .06, dark],
        [.435, .062, linen], [.468, .049, '#ae9068'], [.475, .052, linen], [.482, .038, dark],
      ]))
  })
}

function shortHair(head: Dress, rider: boolean) {
  const ash = '#aca498', brown = rider ? '#41281f' : '#342e2c'
  const crop = weave(48, 12, (u, i) => {
    const v = i / 12, a = TAU * u, c = Math.cos(a), s = Math.sin(a)
    const edge = 1.54 - .63 * c + .053 * Math.cos(3 * a) + (rider ? .055 : 0)
    const polar = v * edge
    const strand = Math.sin(17 * a - v * 3) + .43 * Math.cos(24 * a + v * 5)
    const volume = (rider ? 1.04 : .99) + .036 * strand
    const sweep = Math.sin(polar) * volume
    const grey = !rider && Math.abs(s) > .84 && c > -.12 && v > .74 && strand > -.35
    return [.101 * s * sweep + (rider ? -.01 : .011) * (1 - v), 1.656 + .146 * Math.cos(polar) * volume,
      -.016 + .125 * c * sweep, new THREE.Color(grey ? ash : brown).multiplyScalar(.77 + .23 * strand)]
  })
  const locks = [crop]
  for (const side of sides) {
    for (let j = 0; j < 12; j++) {
      const free = rider && j === 0
      const color = j % 3 === 1 ? '#554035' : brown
      locks.push(weave(5, 8, (u, i) => {
        const t = i / 8, a = u * TAU, r = (.01 + .006 * Math.sin(t * Math.PI)) * (1 - t ** 4)
        const yaw = (rider ? .17 : -.62) + side * (.01 + t * (1.71 + j * .102) + .15 * Math.sin(j * 7))
        const arc = (rider ? .87 : .725) - .069 * j + t * (.51 + .052 * j) + (free ? .58 : 0) * t ** 3
        const reach = 1.021 + .047 * Math.sin(t * 6 + j * 2.4) + r * Math.cos(a) * 7
        const curl = free ? .012 * Math.sin(t * 6) : 0
        const fibre = arc + .08 * Math.sin(a) + .11 * Math.sin(5 * t + 2.32 * j)
        const silver = !rider && j <= 3 && t > .63 + .071 * Math.sin(j * 16)
        return [.099 * reach * Math.sin(yaw) * Math.sin(fibre) + curl,
          1.655 + .141 * reach * Math.cos(fibre) + .005 * Math.sin(a),
          -.016 + .123 * reach * Math.cos(yaw) * Math.sin(fibre) + (free ? .076 * t : 0),
          new THREE.Color(silver ? ash : color).multiplyScalar(.82 + .28 * Math.sin(a))]
      }))
    }
  }
  head(rider ? 'rider-hair' : 'marshal-hair', surface(.02, .78), ...locks)
}

function marshalEtching(ctx: CanvasRenderingContext2D) {
  grain(ctx)
  ctx.translate(256, 0)
  ctx.lineWidth = 2
  for (const side of sides) {
    ctx.save()
    ctx.scale(side, 1)
    ctx.strokeStyle = '#514c49'
    ctx.stroke(new Path2D('M2 57L2 144 M75 59Q58 84 78 141 M0 133L68 116'))
    ctx.strokeStyle = '#d8b27f'
    ctx.stroke(new Path2D('M4 57L4 142 M72 59Q55 84 75 141 M0 136L70 119'))
    for (let i = 0; i < 6; i++) {
      const x = 68 - 8 * Math.sin(i * .6), y = 68 + 10 * i
      ctx.fillStyle = '#322d2b'
      ctx.fillRect(x, y, 4, 4)
      ctx.fillStyle = '#ffdb95'
      ctx.fillRect(x, y, 3, 3)
    }
    ctx.restore()
  }
}

function mantle(torso: Dress, rider: boolean) {
  const edge = rider ? '#b3946b' : '#b59661', wool = rider ? green : indigo
  const fabric = surface(.02, .93, grain, 512)
  torso(rider ? 'rider-hood' : 'marshal-half-cloak', fabric, weave(48, 16, (u, i) => {
    const v = i / 16, gap = 1.68 + .31 * Math.min(1, v * 3)
    const a = gap + (TAU - 2 * gap) * u
    const fold = Math.sin(9 * u * TAU + v * 2) + .45 * Math.cos(15 * u * TAU - v)
    const shoulder = 1 - (1 - v) ** 9
    const radius = .097 + shoulder * (rider ? .149 : .191) + .043 * v + .011 * fold
    const drop = rider ? .49 : .696
    const color = i === 15 || u < .018 || u > .982 ? edge : wool
    return [radius * Math.sin(a), 1.499 - v * (drop - .11 * Math.sin(a)) + .019 * fold * v,
      (.123 + shoulder * .057 + .043 * v + .012 * fold) * Math.cos(a) - .019 - .124 * v,
      new THREE.Color(color).multiplyScalar(.91 + .23 * fold)]
  }))
  torso('mantle-yoke', fabric, weave(56, 12, (u, i) => {
    const v = i / 12, gap = .46 + .088 * v, a = gap + (TAU - 2 * gap) * u
    const front = Math.max(0, Math.cos(a))
    const fold = .009 * Math.cos(13 * a - v * 3) + .005 * Math.sin(19 * a + v * 4)
    const width = .064 + (.282 - .172 * front) * v + .055 * Math.sin(v * Math.PI)
    const depth = .072 + .147 * v + .052 * Math.sin(v * Math.PI)
    return [width * Math.sin(a) * (rider ? .887 : 1), 1.525 - .129 * v + .091 * Math.sin(Math.PI * v) + fold * v + (rider ? .035 : .062) * Math.sin(a) ** 4 * v - .011 * front,
      (depth + fold) * Math.cos(a) - .025, new THREE.Color(i === 11 ? edge : wool).multiplyScalar(.82 + 17 * fold)]
  }))
}

function cuffs(arms: Dress[], rider: boolean) {
  const cloth = rider ? '#7c6751' : indigo, trim = surface(.24, .61)
  arms.forEach((attach, index) => {
    const upper = index % 2 === 0, side = index < 2 ? 1 : -1
    const name = side > 0 ? 'left-' : 'right-'
    if (upper) {
      const coat = iron, top = rider ? '#916a47' : steel, edge = rider ? '#b6976c' : polish
      if (rider) {
        attach(name + 'pauldron', trim, sleeve(.15, 1.425, -.055, side, [
          [-.075, .041, dark], [-.015, .078, green], [.066, .085, leather], [.1, .083, top],
          [.107, .083, edge], [.113, .078, dark], [.142, .074, cloth], [.16, .075, leather],
          [.176, .074, bronze], [.181, .063, cloth], [.205, .056, cloth],
        ]))
        return
      }
      attach(name + 'pauldron', trim, sleeve(.15, 1.425, -.055, side, [
        [-.084, .048, cloth], [-.043, .084, coat], [.009, .095, top], [.06, .098, top],
        [.077, .105, coat], [.082, .108, edge], [.089, .107, bronze], [.089, .088, dark],
        [.093, .096, coat], [.124, .094, top], [.128, .096, edge], [.134, .092, bronze],
        [.134, .078, dark], [.142, .083, coat], [.163, .082, top], [.167, .084, edge],
        [.171, .078, dark], [.179, .073, cloth], [.208, .068, cloth], [.21, .046, dark],
      ]))
    } else {
      attach(name + 'vambrace', trim, sleeve(.4, 1.425, -.055, side, [
        [.014, .042, cloth], [.039, .069, cloth], [.064, .068, cloth], [.079, .071, bronze],
        [.086, .071, brass], [.091, .065, dark], [.104, .069, leather], [.174, .052, leather],
        [.18, .061, bronze], [.19, .063, brass], [.205, .062, bronze], [.217, .054, dark], [.22, .034, dark],
      ]))
    }
  })
}

function belt(torso: Dress, fit: Fit | null, rider: boolean) {
  const material = surface(.18, .69)
  const coat = cut([
    [1.124, .143, .143, dark], [1.093, .148, .14, bronze], [1.086, .149, .14, leather],
    [1.045, .16, .15, dark], [1.038, .163, .15, bronze], [1.036, .165, .144, dark],
    [.993, .183, .157, rider ? leather : iron, .02], [.953, .204, .174, rider ? dark : steel, .028],
    [.949, .204, .174, brass, .028], [.94, .202, .174, dark, .028],
  ])
  if (fit) {
    fit('coat-belt', material, coat, (x, y) => {
      const top = THREE.MathUtils.smoothstep(y, .953, 1.04)
      const left = THREE.MathUtils.smoothstep(x, -.096, .096)
      const leg = (1 - top) * (1 - THREE.MathUtils.smoothstep(y, .852, 1.018))
      return [['spine_02', top], ['pelvis', 1 - top - leg], ['thigh_l', leg * left], ['thigh_r', leg * (1 - left)]]
    })
  } else torso('coat-belt', material, coat)
  const clasps = [jewel(.038, brass).translate(0, 1.064, .136), jewel(.025, dark).translate(0, 1.064, .148)]
  for (const side of sides) for (const x of [.06, .092, .119]) {
    clasps.push(jewel(.006, brass).translate(side * x, 1.067, .145 * Math.sqrt(1 - (x / .155) ** 2) - .022))
  }
  torso('belt-studs', material, ...clasps)
}

export function ridingDress(head: Dress, torso: Dress, arms: Dress[], fit: Fit | null, rider: boolean) {
  shortHair(head, rider)
  mantle(torso, rider)
  cuffs(arms, rider)
  belt(torso, fit, rider)
  if (rider) {
    torso('riding-kit', surface(.03, .79, grain, 512), cut([
      [1.587, .05, .051, dark], [1.55, .077, .079, sage, .012], [1.543, .094, .098, green, .018],
      [1.51, .109, .112, sage, .046], [1.497, .135, .12, '#2e3727', .06],
      [1.49, .151, .126, sage, .07], [1.469, .184, .137, green, .094],
      [1.454, .19, .145, '#313826', .103], [1.443, .188, .147, '#977c54', .105],
      [1.407, .173, .154, leather, .085], [1.332, .166, .18, '#825838', .034],
      [1.255, .143, .154, leather], [1.169, .125, .135, '#543725'], [1.068, .14, .129, dark],
    ], .003))
  } else {
    torso('steel-cuirass', surface(.49, .43, marshalEtching, 512), cut([
      [1.598, .049, .052, dark], [1.556, .083, .076, brass, .016],
      [1.548, .084, .079, indigo, .017], [1.498, .105, .094, blue, .038],
      [1.487, .141, .115, dark, .046], [1.476, .164, .127, polish, .057],
      [1.469, .18, .135, iron, .058], [1.436, .188, .145, steel, .041],
      [1.365, .184, .175, '#b2b1ad'], [1.305, .168, .17, steel, -.015],
      [1.25, .156, .156, iron, -.044], [1.243, .155, .155, polish, -.044],
      [1.239, .146, .143, dark, -.044], [1.224, .148, .153, steel, -.045],
      [1.188, .142, .148, iron, -.045], [1.182, .144, .149, bronze, -.045],
      [1.177, .134, .139, dark, -.045], [1.163, .139, .144, steel, -.035],
      [1.128, .139, .141, iron, -.034], [1.119, .138, .14, polish, -.033],
      [1.115, .129, .132, dark, -.033], [1.055, .139, .133, iron],
    ]))
  }
  const harness = surface(.16, .69)
  const band = (direction: number) => weave(6, 20, (u, i) => {
    const v = i / 20
    const a = direction * (rider ? 1.28 - 2.71 * v : 1.26 - 2.75 * v)
    const radius = rider ? .193 - .049 * v : .187
    const x = (radius + (direction > 0 ? .006 : 0)) * Math.sin(a) + (u - .5) * .022 * Math.cos(a)
    const y = (rider ? 1.42 - .223 * v : 1.47 - .078 * v) - (u - .5) * .034 * direction
    const z = rider ? .179 + .02 * Math.sin(Math.PI * (v + .08)) - .031 * v ** 3 : .151 + .021 * v
    const edge = u === 0 || u === 1
    return [x, y, z * Math.cos(a) - .021 + (direction > 0 ? .005 : -.004) - Math.sin(a) * (u - .5) * .022,
      new THREE.Color(edge ? bronze : i % 2 ? '#5d3925' : leather)]
  })
  torso('crossbelt', harness, band(1), ...(rider ? [band(-1)] : []))
  const y = rider ? 1.359 : 1.438
  torso('mantle-clasp', surface(.49, .41), ...[.029, .023, .017, .011].map((r, i) =>
    jewel(r, [dark, brass, iron, polish][i]).rotateY(.47).translate(.077, y, (rider ? .157 : .148) + .009 * i)))
}
