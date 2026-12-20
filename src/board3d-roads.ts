import * as THREE from 'three'
import { cellAt, edgeBetween, edgeList, MATERIALS, revealedAt } from './tactical-map-client'
import { cellNoise, TILE_JITTER } from './board3d-landscape'
import type { TacticalMap, TacticalProp } from './types'

export const ROAD_ZONE = /(?:^|-)(?:path|street|road|trail|track|lane|ascent|narrows|quay|exit)(?:-|$)/u
const steps = [[0, -1], [1, 0], [0, 1], [-1, 0]] as const

/**
 * На авторском плане Редстоуновки дом плотника разрывает диагональ
 * Митглайдского тракта. Его южная стена глухая, оба входа на западной.
 * Заворачиваем полотно за угол и выводим мощение от пасеки в переулок
 * между трактиром и домом дровосека. Только копия материала для отрисовки:
 * зоны, размещение, проходимость и карта для выбора клетки остаются прежними.
 */
export function paintedGround(map: TacticalMap) {
  if (map.locationId !== 'astohan-redstone' || map.width !== 84 || map.height !== 70) return map
  const material = map.layers.material.slice()
  const blocked = roadObstacles(map)
  const strip = (z: number, x0: number, x1: number, key: 'earth' | 'grass' | 'stone') => {
    for (let x = x0; x <= x1; x++) {
      const cell = cellAt(map, x, z)
      if (!cell?.revealed || !cell.passable || cell.surface !== 'none' || blocked.has(z * map.width + x)) continue
      if (key === 'grass' ? cell.zone !== 'mittlayd-road' : cell.zone !== 'common') continue
      material[z * map.width + x] = MATERIALS.indexOf(key)
    }
  }
  strip(56, 50, 52, 'grass')
  strip(57, 50, 51, 'grass')
  strip(58, 40, 44, 'earth')
  strip(59, 41, 50, 'earth')
  strip(60, 43, 48, 'earth')
  strip(48, 31, 39, 'stone')
  strip(49, 31, 31, 'stone')
  strip(50, 31, 31, 'stone')
  return { ...map, layers: { ...map.layers, material } }
}

/** Мелкий декор прежнего луга прижимаем к видимой обочине. Модель
 * остаётся в том же слое, а предмет и его положение в карте не меняются. */
export function placeRoadsidePlant(map: TacticalMap, prop: TacticalProp, position: THREE.Vector3) {
  if (map.locationId !== 'astohan-redstone' || prop.interactive || prop.blocksMove || prop.blocksSight || prop.mount) return
  if (!['grass_tuft', 'flowers', 'forest_plant'].includes(prop.assetId)) return
  const x = Math.floor(prop.x), z = Math.floor(prop.y)
  const cell = cellAt(map, x, z)
  if (!cell?.revealed || cell.zone !== 'common' || cell.material !== 'earth') return
  for (const [dx, dz] of [[-1, 0], [-1, 1], [0, 1], [0, 2]]) {
    const neighbor = cellAt(map, x + dx, z + dz)
    if (neighbor?.revealed && neighbor.material === 'grass' && neighbor.elevation === cell.elevation && neighbor.surface === 'none') {
      position.x += dx
      position.z += dz
      break
    }
  }
}

export function roadObstacles(map: TacticalMap) {
  const blocked = new Set<number>()
  for (const prop of map.props) {
    if (!prop.blocksMove || prop.mount || ['destroyed', 'broken'].includes(prop.state)) continue
    const x = Math.floor(prop.x), z = Math.floor(prop.y)
    if (!revealedAt(map, x, z)) continue
    if (!prop.footprint.length) blocked.add(z * map.width + x)
    for (const point of prop.footprint) blocked.add(point.y * map.width + point.x)
  }
  return blocked
}

/**
 * Накат от улицы до порога. Биты — выходы из середины клетки по сторонам
 * света. Сама клетка остаётся газоном, как в тактике. В тумане не угадываем
 * ни положение входа, ни продолжение улицы.
 */
export function doorApproaches(map: TacticalMap, keys: readonly (string | null)[]) {
  const { width, height } = map
  const result = new Map<number, { mask: number; key: string }>()
  const exterior = new Set(map.zones.filter(zone => zone.kind === 'exterior').map(zone => zone.id))
  const doors = edgeList(map).filter(edge => edge.kind === 'door')
  if (!doors.length || !exterior.size) return result
  const blocked = roadObstacles(map)
  // Общая волна от всех уличных клеток. Не рисуем срезы по диагонали
  // сквозь ограды, через воду и перепады высот.
  const queue: number[] = []
  const back = new Int8Array(width * height).fill(-1)
  const distance = new Uint8Array(width * height)
  const yards = new Uint8Array(width * height)
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i]
    if (!key || blocked.has(i)) continue
    const cell = cellAt(map, i % width, Math.floor(i / width))
    if (!cell?.revealed || !cell.passable || cell.surface !== 'none' || !exterior.has(cell.zone)) continue
    if (key === 'grass') yards[i] = 1
    else if (ROAD_ZONE.test(cell.zone) || cell.zone === 'square' || (cell.zone === 'field' && key === 'earth')) queue.push(i)
  }
  for (let head = 0; head < queue.length; head++) {
    const i = queue[head], x = i % width, z = Math.floor(i / width)
    if (distance[i] >= 16) continue
    for (let dir = 0; dir < steps.length; dir++) {
      const [dx, dz] = steps[dir], next = i + dz * width + dx
      if (x + dx < 0 || x + dx >= width || !yards[next] || back[next] >= 0) continue
      if (map.layers.elevation[i] !== map.layers.elevation[next] || edgeBetween(map, x, z, x + dx, z + dz)?.blocksMove) continue
      back[next] = (dir + 2) % 4
      distance[next] = distance[i] + 1
      queue.push(next)
    }
  }
  for (const edge of doors) {
    const a = cellAt(map, edge.x, edge.y)
    const b = cellAt(map, edge.x + Number(edge.dir === 'e'), edge.y + Number(edge.dir === 's'))
    if (!a?.revealed || !b?.revealed || exterior.has(a.zone) === exterior.has(b.zone)) continue
    const outside = exterior.has(a.zone) ? a : b
    let from = (edge.dir === 'e' ? 1 : 2) + (outside === a ? 0 : 2)
    let i = outside.y * width + outside.x
    const path = []
    while (back[i] >= 0) {
      const dir = back[i], [dx, dz] = steps[dir]
      path.push({ i, mask: (1 << (from % 4)) | (1 << dir) })
      i += dz * width + dx
      from = dir + 2
    }
    for (const { i: at, mask } of path) result.set(at, { mask: mask | (result.get(at)?.mask ?? 0), key: keys[i]! })
  }
  return result
}

/** Расстояние до ломаной из середин рёбер через центр, в долях клетки. */
export function approachDistance(mask: number, x: number, z: number) {
  if ((mask & (z < 0 ? 1 : 4)) && (mask & (x > 0 ? 2 : 8))) return Math.min(Math.abs(x), Math.abs(z))
  if (mask & (z < 0 ? 1 : 4)) return Math.abs(x)
  if (mask & (x > 0 ? 2 : 8)) return Math.abs(z)
  return Math.hypot(x, z)
}

/** У колеи одна ширина и у выезда, и на узкой просёлочной дороге. */
export const WHEEL_OFFSET = .47

/**
 * Поперечные сечения тракта. По короткой стороне улицы находим её ось,
 * сглаживаем соседние сечения, чтобы колея не повторяла ступеньки клеток.
 * На развилке оба направления могут пересекаться. На площади, во дворе и
 * в доме рисунок не появляется, даже когда у них та же фактура грунта.
 */
export function roadWear(map: TacticalMap) {
  const { width, height } = map
  const streets = new Uint8Array(width * height)
  const exterior = new Set(map.zones.filter(zone => zone.kind === 'exterior').map(zone => zone.id))
  const resolution = Math.min(20, Math.floor(2048 / Math.max(width, height)))
  if (!resolution || !exterior.size) return null
  const blocked = roadObstacles(map)
  let count = 0
  for (let z = 0; z < height; z++) for (let x = 0; x < width; x++) {
    const cell = cellAt(map, x, z)
    if (!cell?.revealed || !cell.passable || cell.surface !== 'none' || cell.material !== 'earth' || !exterior.has(cell.zone)) continue
    const bend = map.locationId === 'astohan-redstone' && cell.zone === 'common' && x >= 40 && x <= 50 && z >= 58 && z <= 60
    if (!blocked.has(z * width + x) && (ROAD_ZONE.test(cell.zone) || cell.zone === 'field' || bend)) {
      streets[z * width + x] = 1
      count++
    }
  }
  if (!count) return null
  const stride = width * resolution
  const values = new Uint8Array(stride * height * resolution)
  for (const acrossX of [true, false]) {
    const across = acrossX ? width : height, along = acrossX ? height : width
    const street = (u: number, v: number) => u >= 0 && u < across && v >= 0 && v < along && streets[acrossX ? v * width + u : u * width + v]
    for (let v = 0; v < along; v++) for (let start = 0; start < across; start++) {
      if (!street(start, v)) continue
      let end = start + 1
      while (street(end, v)) end++
      const span = end - start, center = (end + start) / 2
      start = end - 1
      if (span < 2 || span > 6) continue
      const mid = Math.floor(center)
      const sample = (row: number) => {
        if (!street(mid, row)) return center
        let a = mid, b = mid + 1
        while (a > mid - 5 && street(a - 1, row)) a--
        while (b < mid + 5 && street(b, row)) b++
        return b - a <= 6 ? (a + b) / 2 : center
      }
      const prev = sample(v - 1), next = sample(v + 1)
      for (let j = 0; j < resolution; j++) {
        const t = (j + .5) / resolution, d = v + t
        const axis = (prev * (1 - t) + center + next * t) * .5 + .058 * Math.sin(d * 1.14) + .019 * Math.sin(d * 2.45)
        const row = v * resolution + j
        for (let i = (end - span) * resolution; i < end * resolution; i++) {
          const away = Math.abs((i + .5) / resolution - axis)
          const rut = Math.abs(away - WHEEL_OFFSET)
          const wear = (1 - THREE.MathUtils.smoothstep(rut, .04, .25)) * (.88 + .12 * Math.sin(2.8 * d + i * .13))
          const index = acrossX ? row * stride + i : i * stride + row
          values[index] = Math.max(values[index], Math.round(wear * 255))
        }
      }
    }
  }
  // В повороте у плотника оба сечения короткие. Заменяем перекрестие
  // плавной четвертью окружности, касательной к осям обеих улиц.
  if (map.locationId === 'astohan-redstone' && width === 84 && height === 70) {
    for (let row = resolution * 56; row < resolution * 61; row++) {
      for (let col = resolution * 40; col < resolution * 56; col++) {
        const x = (col + .5) / resolution, z = (row + .5) / resolution
        if (!streets[Math.floor(z) * width + Math.floor(x)]) continue
        const dist = x >= 44.5 ? z - 59.5 + THREE.MathUtils.smoothstep(x, 48, 54)
          : z <= 56.5 ? 41.5 - x : Math.hypot(x - 44.5, z - 56.5) - 3
        const rut = Math.abs(Math.abs(dist) - WHEEL_OFFSET)
        values[row * stride + col] = Math.round(224 * (1 - THREE.MathUtils.smoothstep(rut, .04, .25)))
      }
    }
  }
  const mask = new THREE.DataTexture(values, stride, height * resolution, THREE.RedFormat)
  mask.name = 'road-wear'
  mask.generateMipmaps = true
  mask.minFilter = THREE.LinearMipmapLinearFilter
  mask.magFilter = THREE.LinearFilter
  mask.needsUpdate = true
  return { mask, streets }
}

/** Мелкий щебень вдоль обочин. Одна партия на карту, без выбора и коллизий. */
export function roadGravel(map: TacticalMap, streets: Uint8Array) {
  const { width } = map
  const chips: number[] = []
  for (let i = 0; i < streets.length && chips.length < 6 * 1800; i++) {
    if (!streets[i]) continue
    const x = i % width, z = Math.floor(i / width)
    for (const [dx, dz] of steps) {
      const verge = cellAt(map, x + dx, z + dz)
      if (!verge?.revealed || verge.material !== 'grass' || verge.surface !== 'none') continue
      if (cellNoise(x, z, 701) > .67) continue
      const along = cellNoise(x, z, 702) - .5
      for (let j = 0; j < 5; j++) {
        const n = (k: number) => cellNoise(x, z, 703 + j * 7 + k)
        const u = THREE.MathUtils.clamp(along + (n(0) - .5) * .44, -.44, .44)
        const v = .13 + .34 * n(1)
        chips.push(x + .5 + dx * v + dz * u, map.layers.elevation[i] / 5 + TILE_JITTER, z + .5 + dz * v + dx * u, n(2), n(3), n(4))
      }
    }
  }
  if (!chips.length) return null
  const gravel = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1), new THREE.MeshStandardMaterial({ roughness: .97, flatShading: true }), chips.length / 6)
  const matrix = new THREE.Matrix4()
  for (let i = 0; i < chips.length; i += 6) {
    const size = .016 + chips[i + 3] ** 2 * .052
    matrix.makeRotationY(chips[i + 4] * Math.PI)
    matrix.scale(new THREE.Vector3(size, size * .46, size * .72)).setPosition(chips[i], chips[i + 1], chips[i + 2])
    gravel.setMatrixAt(i / 6, matrix)
    gravel.setColorAt(i / 6, new THREE.Color('#655245').lerp(new THREE.Color('#c0a789'), chips[i + 5]))
  }
  gravel.name = 'road-gravel'
  gravel.receiveShadow = true
  gravel.raycast = () => {}
  return gravel
}

/** Две частоты одного материала убирают регулярный повтор крупных камней.
 * Тёмная колея проседает вдоль кромок за счёт изменения нормали. */
export function applyRoadWear(material: THREE.MeshStandardMaterial, mask: THREE.DataTexture, map: TacticalMap, cells: number) {
  const before = material.onBeforeCompile
  const program = material.customProgramCacheKey()
  material.onBeforeCompile = function (shader, renderer) {
    before.call(this, shader, renderer)
    shader.uniforms.uRut = { value: mask }
    shader.uniforms.uRoadScale = { value: new THREE.Vector2(cells / map.width, cells / map.height) }
    shader.fragmentShader = 'uniform sampler2D uRut; uniform vec2 uRoadScale;\n' + shader.fragmentShader
      .replace('#include <color_fragment>', `
        #include <color_fragment>
        float worn = texture2D(uRut, vMapUv * uRoadScale).r;
        vec3 grit = texture2D(map, mat2(2.13, 1.76, -1.76, 2.13) * vMapUv).rgb;
        float grain = clamp(dot(grit, vec3(.24,.68,.08)) * 4.8, .37, 1.65);
        diffuseColor.rgb *= mix(1., grain, .42);
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(.51,.42,.35), worn);
      `)
      .replace('#include <normal_fragment_maps>', `
        #include <normal_fragment_maps>
        vec3 rutDx = dFdx(-vViewPosition), rutDy = dFdy(-vViewPosition);
        vec3 dxN = cross(rutDy, normal), dyN = cross(normal, rutDx);
        float detN = dot(rutDx, dxN);
        vec3 rise = dFdx(worn) * dxN + dFdy(worn) * dyN;
        normal = normalize(normal + sign(detN) * rise * .022 / max(abs(detN), 1.e-8));
      `)
  }
  material.customProgramCacheKey = () => 'road-wear-' + program
}
