import * as THREE from 'three'
import { archiveDress, ridingDress } from './astohan-court-attire'
import { courtLegs, tailor, weave, type Fit } from './astohan-court-tailoring'
import { dressAresRegalia } from './astohan-ares-regalia'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'

type CourtStyle = 'ares' | 'ivara' | 'oren' | 'mira'
type Orientation = 'glb' | 'procedural'
type Point = [number, number, number]

const TAU = Math.PI * 2

function surface(color: string, metalness = 0, roughness = .82) {
  return new THREE.MeshStandardMaterial({ color, metalness, roughness })
}

function cloth() {
  return new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: .92 })
}

function anchor(root: THREE.Object3D, ...names: string[]) {
  for (const name of names) {
    const joint = root.getObjectByName(name)
    if (joint) return joint
  }
  return root
}

function tint(root: THREE.Object3D, color: THREE.ColorRepresentation, matches: (object: THREE.Mesh, material: THREE.MeshStandardMaterial) => boolean) {
  root.traverse(node => {
    if (!(node instanceof THREE.Mesh)) return
    for (const material of Array.isArray(node.material) ? node.material : [node.material]) {
      if (material instanceof THREE.MeshStandardMaterial && matches(node, material)) material.color.set(color)
    }
  })
}

function hide(root: THREE.Object3D, ...names: string[]) {
  for (const name of names) {
    const part = root.getObjectByName(name)
    if (part) part.visible = false
  }
}

function addPart(parent: THREE.Object3D, mesh: THREE.Mesh, name: string) {
  mesh.name = 'astohan-npc-' + name
  mesh.castShadow = true
  mesh.receiveShadow = true
  mesh.userData.board3dPickable = false
  parent.add(mesh)
}

function decorate(parent: THREE.Object3D, frame: THREE.Object3D, transform: THREE.Matrix4) {
  const toJoint = parent.matrixWorld.clone().invert().multiply(frame.matrixWorld).multiply(transform)
  return (name: string, material: THREE.Material, ...pieces: THREE.BufferGeometry[]) => {
    let geometry = pieces[0]
    if (pieces.length > 1) {
      const patches = pieces.map(piece => {
        const patch = piece.index ? piece.toNonIndexed() : piece
        patch.deleteAttribute('uv')
        return patch
      })
      geometry = mergeGeometries(patches)!
      new Set([...pieces, ...patches]).forEach(piece => piece.dispose())
    }
    geometry.applyMatrix4(toJoint)
    addPart(parent, new THREE.Mesh(geometry, material), name)
  }
}

type Decorate = ReturnType<typeof decorate>

function ball(position: Point, radii: Point) {
  return new THREE.SphereGeometry(1, 12, 8).scale(...radii).translate(...position)
}

function bar(position: Point, dimensions: Point, roll = 0) {
  return new THREE.BoxGeometry(...dimensions).rotateZ(roll).translate(...position)
}

function path(points: Point[], radius: number, segments = 20) {
  return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points.map(point => new THREE.Vector3(...point))), segments, radius, 6)
}

function ring(position: Point, radius: number, tube: number) {
  return new THREE.TorusGeometry(radius, tube, 6, 16).translate(...position)
}

function hairCap(color: string) {
  const hair = new THREE.Color(color)
  return weave(36, 9, (u, i) => {
    const a = u * TAU, front = Math.cos(a)
    const edge = 1.32 - front * .51 + .13 * Math.sin(a * 3)
    const polar = .012 + i / 9 * edge
    const shape = Math.sin(polar) * (1 + .035 * Math.cos(a * 12))
    return [.105 * shape * Math.sin(a), 1.710 + .128 * Math.cos(polar), -.018 + .125 * shape * front, hair]
  })
}

// У резервной фигуры вместо лица простой многогранник. Сохраняем
// нахмуренные брови и клин седой бороды даже при недоступном GLB.
function fallbackAres(head: Decorate, torso: Decorate) {
  const ash = surface('#c2c1bb')
  const sides = [-1, 1]
  head('grey-hair', cloth(), hairCap('#b7b1a7').scale(.94, 1, .77))
  head('royal-beard', ash,
    ball([0, 1.624, .058], [.072, .057, .045]),
    ...sides.flatMap(s => [
      ball([s * .063, 1.653, .045], [.022, .051, .027]),
      path([[s * .002, 1.664, .106], [s * .034, 1.662, .101], [s * .061, 1.633, .083]], .01, 7),
      path([[s * .009, 1.721, .1], [s * .044, 1.733, .09], [s * .066, 1.731, .072]], .008, 6),
    ]))
  head('royal-features', surface('#a67759'), ball([0, 1.691, .101], [.013, .028, .016]),
    ...sides.map(s => ball([s * .089, 1.693, 0], [.014, .026, .016])))
  head('royal-eyes', surface('#e5d7c6'), ...sides.map(s => ball([s * .036, 1.707, .092], [.017, .011, .009])))
  head('royal-gaze', surface('#30231f'), ball([0, 1.644, .101], [.023, .004, .005]),
    ...sides.map(s => ball([s * .037, 1.707, .099], [.007, .009, .004])))
  torso('royal-collar', surface('#22324f'), ball([0, 1.579, 0], [.117, .143, .095]))
}

// Геометрия принадлежит текущему экземпляру GLB. У маршала шире челюсть
// и ниже внутренний угол брови, у Миры уже подбородок и выше скулы.
function shapeFace(root: THREE.Object3D, rider: boolean) {
  for (const name of ['Head_Face', 'Head_Eyebrows']) {
    const mesh = root.getObjectByName(name)
    if (!(mesh instanceof THREE.SkinnedMesh)) continue
    const p = mesh.geometry.getAttribute('position')
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i)
      if (name === 'Head_Eyebrows') {
        const tilt = .005 - .14 * Math.abs(x)
        const height = rider ? 1.674 + (y - 1.669) * .78 + tilt : y - .001 - tilt * .71
        p.setXYZ(i, x, height, z + .001)
      } else {
        const jaw = 1 - THREE.MathUtils.smoothstep(y, 1.578, 1.635)
        const cheek = Math.exp(-(((y - 1.624) / .015) ** 2)) * Math.min(1, Math.abs(x) / .043)
        p.setXYZ(i, x * (1 + jaw * (rider ? -.12 : .12)), y - jaw * (rider ? 0 : .005),
          z + (z > .02 ? cheek * (rider ? .003 : .005) : 0))
      }
    }
    // Сохраняем авторские сжатые нормали на швах UV.
    p.needsUpdate = true
    mesh.geometry.computeBoundingBox()
    mesh.geometry.computeBoundingSphere()
  }
}

function fallbackFace(head: Decorate, torso: Decorate, female: boolean) {
  const y = female ? 1.665 : 1.704, sides = [-1, 1]
  head('face-eyes', surface('#eedccb'), ...sides.map(s => ball([s * .035, y, .094], [.017, .011, .009])))
  head('face-gaze', surface('#38241d'), ball([0, y - .054, .09], [.019, .003, .005]),
    ...sides.flatMap(s => [
      ball([s * .036, y, .101], [.007, .009, .004]),
      path([[s * .016, y + .016, .101], [s * .039, y + .024, .093], [s * .059, y + .02, .078]], .005, 5),
    ]))
  head('face-nose', surface('#b57b5c'), ball([0, y - .022, .099], [.012, .023, .013]))
  torso('throat', surface('#653e2c'), ball([0, 1.595, 0], [.084, .126, .06]))
}

function makeHorn() {
  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(.005, .044, -.179), new THREE.Vector3(0, 0, -.044),
    new THREE.Vector3(-.004, 0, .091), new THREE.Vector3(-.035, .043, .193),
  ])
  const segments = 20, sides = 10
  const tube = new THREE.TubeGeometry(curve, segments, 1, sides)
  const vertices = tube.getAttribute('position'), point = new THREE.Vector3()
  const radius = (t: number) => .012 + .066 * t ** 1.9
  for (let i = 0; i <= segments; i++) {
    const t = i / segments, center = curve.getPointAt(t)
    for (let j = 0; j <= sides; j++) {
      const index = i * (sides + 1) + j
      point.fromBufferAttribute(vertices, index).sub(center).multiplyScalar(radius(t)).add(center)
      vertices.setXYZ(index, point.x, point.y, point.z)
    }
  }
  tube.computeVertexNormals()
  const tip = curve.getPointAt(1), axis = curve.getTangentAt(1)
  const rotate = new THREE.Matrix4().makeRotationFromQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), axis))
  const rim = [.08, .33, .63, .82, .9, .99].map(t => {
    const p = curve.getPointAt(t)
    return new THREE.TorusGeometry(radius(t), t > .96 ? .009 : .005, 6, 18)
      .applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), curve.getTangentAt(t)))
      .translate(p.x, p.y, p.z)
  })
  const mouth = new THREE.CircleGeometry(.066, 16).applyMatrix4(rotate)
    .translate(tip.x - .024 * axis.x, tip.y - .024 * axis.y, tip.z - .024 * axis.z)
  return { tube, rim, mouth }
}

function signalHorn(hand: Decorate) {
  const { tube, rim, mouth } = makeHorn()
  const horn = surface('#b89c68', .03, .73), brass = surface('#ad8c54', .39, .43), dark = surface('#3d3425')
  horn.side = THREE.DoubleSide
  dark.side = THREE.DoubleSide
  hand('signal-horn', horn, tube)
  hand('signal-horn-rim', brass, ...rim)
  hand('signal-horn-mouth', dark, mouth)
}

function archivist(head: Decorate, torso: Decorate, procedural: boolean) {
  const wire = surface('#886336', .48, .43)
  for (const side of [-1, 1]) {
    const frame = new THREE.TorusGeometry(.025, .0026, 6, 24).scale(1, .92, 1)
      .rotateY(side * .18).translate(side * .036, 1.699, .102)
    head(side < 0 ? 'spectacles-left' : 'spectacles-right', wire, frame,
      path([[side * .061, 1.699, .097], [side * .075, 1.698, .06], [side * .082, 1.687, .003]], .0024, 7))
  }
  head('spectacles-bridge', wire, path([[-.011, 1.698, .107], [0, 1.704, .111], [.011, 1.698, .107]], .0026, 8))
  if (procedural) {
    head('grey-hair', cloth(), hairCap('#827d79'))
    head('beard', surface('#aaa196'), ball([0, 1.622, .06], [.068, .059, .042]))
  }
  const brass = surface('#c5995a', .36, .51)
  torso('archive-clasp', brass, ring([0, 1.29, .164], .028, .006),
    bar([0, 1.29, .164], [.046, .006, .007], .76), bar([0, 1.064, .148], [.068, .052, .017]))
  torso('archive-seal', surface('#582c23'), bar([0, 1.064, .158], [.05, .035, .006]))
  const keys = [[.074, .993, .154], [.109, .973, .143], [.143, .986, .122]] as const
  torso('archive-key', brass, ring([.108, 1.022, .138], .046, .006),
    ...keys.flatMap(([x, y, z], i) => [
      ring([x, y, z], .019 - .002 * i, .0045),
      bar([x + .006, y - .052, z], [.009, .079, .01], .13),
      bar([x + .016, y - .089, z], [.024, .012, .012]),
      bar([x + .02, y - .077, z], [.015, .005, .012]),
    ]))
}

function dressMira(head: Decorate, torso: Decorate) {
  const braid = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-.041, 1.611, -.066), new THREE.Vector3(-.087, 1.579, -.052),
    new THREE.Vector3(-.13, 1.587, .077), new THREE.Vector3(-.123, 1.479, .18),
    new THREE.Vector3(-.127, 1.343, .151), new THREE.Vector3(-.129, 1.19, .112),
  ])
  const strands = Array.from({ length: 3 }, (_, strand) => {
    const points = Array.from({ length: 34 }, (_, i): Point => {
      const t = i / 33, p = braid.getPointAt(t), curl = TAU * (t * 6 + strand / 3)
      const thickness = .016 * (1 - .61 * t ** 3)
      return [p.x + thickness * Math.cos(curl), p.y, p.z + thickness * Math.sin(curl)]
    })
    return path(points, strand === 2 ? .016 : .019, 40)
  })
  // Верхний узел следует за головой, сама коса лежит на перевязи.
  head('rider-braid', surface('#39241b'), ball([-.069, 1.637, -.093], [.032, .046, .032]))
  torso('rider-plait', surface('#3b291e'), strands[0], strands[1])
  torso('rider-braid-edge', surface('#593927'), strands[2])
  torso('rider-braid-bind', surface('#a4864f'), ball([-.129, 1.206, .115], [.029, .015, .03]))

  const walnut = surface('#764524', .05, .61), hide = surface('#583423'), brass = surface('#b08d54', .38, .52)
  const bowPoints: Point[] = [
    [-.215, .71, -.339], [-.172, .768, -.339], [-.058, .845, -.306], [.112, 1.14, -.338],
    [.252, 1.437, -.333], [.249, 1.587, -.333], [.28, 1.677, -.334],
  ]
  torso('riding-bow', walnut, path(bowPoints, .015, 32))
  torso('bowstring', surface('#c9b991'), path([bowPoints[0], bowPoints[6]], .0025, 1))
  torso('bow-sling', hide, path([[.11, 1.136, -.183], [.121, 1.134, -.284], [.112, 1.14, -.338]], .036, 4),
    path([[.088, 1.079, -.34], [.112, 1.14, -.338], [.144, 1.209, -.337]], .023, 6),
    path([[-.118, 1.208, -.17], [-.118, 1.208, -.328]], .034, 2),
    path([[-.092, .991, -.36], [-.118, 1.208, -.328], [-.158, 1.396, -.258]], .046, 13))
  const binding = (x: number, y: number, z: number, radius: number, tilt: number) =>
    new THREE.TorusGeometry(radius, .005, 5, 14).rotateX(Math.PI / 2).rotateZ(tilt).translate(x, y, z)
  torso('bow-bindings', brass,
    binding(.087, 1.082, -.34, .024, -.43), binding(.144, 1.207, -.337, .024, -.43),
    binding(-.156, 1.389, -.261, .047, .2), binding(-.098, 1.048, -.356, .046, .1),
    ball([-.092, .991, -.36], [.045, .014, .045]), ball(bowPoints[0], [.016, .023, .017]), ball(bowPoints[6], [.016, .023, .017]))
  torso('rider-dispatch', surface('#c4a878'),
    path([[-.158, 1.39, -.258], [-.182, 1.47, -.223]], .027, 3))
}

export function dressCourtNpc(root: THREE.Object3D, style: CourtStyle, orientation: Orientation): void {
  const procedural = orientation === 'procedural'
  const female = style === 'ivara' || style === 'mira'
  const frame = procedural ? root.getObjectByName('procedural-body') ?? root : root
  root.updateWorldMatrix(true, true)
  // Костюмы размечены на исходной модели лицом к +Z. Пересчёт в матрицу
  // кости сохраняет посадку при анимации и учитывает разворот встроенного тела.
  const headFrame = procedural ? new THREE.Matrix4().makeScale(-1.54, 1.22, -1.43)
    .setPosition(0, 1.12 - (female ? 1.665 : 1.704) * 1.22, 0) : new THREE.Matrix4()
  const torsoFrame = procedural ? new THREE.Matrix4().makeScale(-1.18, .59, -1.81).setPosition(0, .025, 0) : new THREE.Matrix4()
  const head = decorate(anchor(root, 'Head', 'head', 'rig-head'), frame, headFrame)
  const torso = decorate(anchor(root, 'spine_02', 'rig-torso'), frame, torsoFrame)
  hide(root, 'helmet', 'helmet-rim', 'helmet-crest', 'mage-hood', 'mage-hood-band', 'rogue-hood', 'Male_Ranger_Head_Hood')
  if (female) hide(root, 'Hair_Long', 'Hair_SimpleParted', 'Hair_Beard')

  if (procedural) {
    hide(root, 'torso-panel', 'torso-armor', 'hip-cloth', 'belt')
    if (style !== 'ares') fallbackFace(head, torso, female)
  } else if (female) shapeFace(root, style === 'mira')

  const body = root.getObjectByName('Body')
  const fit = body instanceof THREE.SkinnedMesh && !procedural
    ? tailor(body, (mesh, name) => addPart(root, mesh, name)) : null
  // Снимаем базовую рубаху только вместе с установкой рукавов на обе руки.
  const joints = ['upperarm_l', 'lowerarm_l', 'upperarm_r', 'lowerarm_r'].map(name => root.getObjectByName(name))
  const arms: Decorate[] = []
  if (!procedural && joints.every(joint => !!joint)) {
    hide(root, 'Body')
    for (const joint of joints) arms.push(decorate(joint, frame, torsoFrame))
  }
  if (style !== 'oren') {
    if (fit) {
      hide(root, 'Legs', 'Feet')
      courtLegs(fit, style)
    } else if (procedural) {
      // У встроенной фигуры нога цельная, без отдельной голени и стопы.
      const legFrame = new THREE.Matrix4().makeScale(-1.06, .48, -.98).setPosition(0, .068, -.029)
      const rigid: Fit = (name, material, geometry) => {
        const joint = anchor(root, name.startsWith('left-') ? 'rig-leftLeg' : 'rig-rightLeg')
        decorate(joint, frame, legFrame)(name, material, geometry)
      }
      hide(root, 'left-leg', 'left-boot', 'right-leg', 'right-boot')
      courtLegs(rigid, style)
    }
  }
  if (female) ridingDress(head, torso, arms, fit, style === 'mira')
  switch (style) {
    case 'ares': {
      if (procedural) {
        fallbackAres(head, torso)
        tint(root, '#294572', mesh => mesh.name.endsWith('-upper-arm'))
      }
      tint(root, new THREE.Color(1.23, 1.27, 1.3), (_mesh, material) => material.name.startsWith('MI_Hair'))
      dressAresRegalia(head, torso, arms, fit)
      break
    }
    case 'ivara': {
      tint(root, '#7e8a99', (mesh, material) => material.name === 'MI_Peasant' || /^(?:torso-armor|hip-cloth)$/u.test(mesh.name))
      const handFrame = procedural
        ? new THREE.Matrix4().makeRotationY(Math.PI).scale(new THREE.Vector3(.79, .79, .79)).setPosition(.24, .455, -.035)
        : new THREE.Matrix4().makeRotationX(-.38).setPosition(-.74, 1.392, -.053)
      const hand = decorate(anchor(root, 'hand_r', 'rig-rightArm'), frame, handFrame)
      signalHorn(hand)
      break
    }
    case 'oren':
      tint(root, '#575164', (mesh, material) => material.name === 'MI_Peasant' || /^(?:left|right)-(?:upper-arm|leg)$/u.test(mesh.name))
      tint(root, new THREE.Color(1.11, 1.08, 1.045), (_mesh, material) => material.name.startsWith('MI_Hair'))
      if (fit) hide(root, 'Legs')
      archiveDress(torso, arms, fit)
      archivist(head, torso, procedural)
      break
    case 'mira':
      tint(root, '#fbdac0', mesh => mesh.name === 'Head_Face' || mesh.name === 'head-shape')
      tint(root, '#849073', (mesh, material) => material.name === 'MI_Peasant' || /^(?:torso-armor|hip-cloth)$/u.test(mesh.name))
      dressMira(head, torso)
      break
  }
}
