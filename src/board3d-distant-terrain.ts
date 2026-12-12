import * as THREE from 'three'
import type { TacticalMap } from './types'
import type { SurroundingsBiome } from './board3d-surroundings'
import { horizonOccupied, horizonRandom, routeClearance, type HorizonPlan } from './board3d-horizon'
import { applyHorizonPaint } from './board3d-horizon-paint'
import { farmSilhouettes, horizonOutcrop } from './board3d-horizon-models'

export type BoardBackdropStyle = 'landscape' | 'atlas' | 'classic'
type Biome = Exclude<SurroundingsBiome, 'indoor'>
type Detail = 'full' | 'reduced' | 'minimal'

// Палитра лугов, тёмных ложбин и освещённых гребней. Цвет задан в sRGB.
const PAINT: Record<Biome, [string, string, number, number]> = {
  meadow: ['#30422e', '#828b52', 5, .47], forest: ['#19382c', '#5b7a49', 6, 1],
  deadwood: ['#312a2e', '#746253', 7, .62], mountain: ['#30454e', '#9eaaa2', 17, .51],
  rock: ['#1a1e2a', '#595666', 12, .57], sea: ['#194151', '#377486', 0, 0],
}

function noise(x: number, z: number) {
  const ix = Math.floor(x), iz = Math.floor(z)
  const u = THREE.MathUtils.smoothstep(x - ix, 0, 1), v = THREE.MathUtils.smoothstep(z - iz, 0, 1)
  const lattice = (a: number, b: number) => {
    let h = Math.imul(a, 374761393) + Math.imul(b, 668265263)
    h = Math.imul(h ^ (h >>> 13), 1274126177)
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296
  }
  return THREE.MathUtils.lerp(THREE.MathUtils.lerp(lattice(ix, iz), lattice(ix + 1, iz), u),
    THREE.MathUtils.lerp(lattice(ix, iz + 1), lattice(ix + 1, iz + 1), u), v)
}

/** Простой силуэт дальней ели. Светлые кончики неровных лап отделены от тени
 * предыдущего яруса; у земли виден ствол. Один меш для всей дальней рощи. */
function spruceGeometry() {
  const positions: number[] = [], colors: number[] = [], indices: number[] = []
  const shade = new THREE.Color('#294b3c'), needle = new THREE.Color('#628364'), wood = new THREE.Color('#665746')
  const add = (x: number, y: number, z: number, color: THREE.Color, light: number) => {
    const i = positions.length / 3
    positions.push(x, y, z); colors.push(color.r * light, color.g * light, color.b * light)
    return i
  }
  for (let i = 0; i < 5; i++) {
    const a = i * 2 * Math.PI / 5
    add(.029 * Math.cos(a), 0, .029 * Math.sin(a), wood, .78)
    add(.023 * Math.cos(a), .42, .023 * Math.sin(a), wood, 1)
    const b = (i + 1) % 5 * 2
    indices.push(i * 2, i * 2 + 1, b, i * 2 + 1, b + 1, b)
  }
  for (let tier = 0; tier < 4; tier++) {
    const y = .20 + .16 * tier, radius = .29 - .047 * tier
    const peak = add(.011 * tier, y + .32 + .023 * tier, -.008 * tier, needle, 1.17)
    const first = positions.length / 3
    for (let i = 0; i < 12; i++) {
      const a = i * Math.PI / 6 + tier * .91 + .14 * Math.sin(i * 5 + tier), tip = i % 2 === 0
      const r = radius * (tip ? 1 + .24 * Math.sin(i * 2 + tier * 4) : .57)
      const light = .89 - .24 * Math.cos(a) - .18 * Math.sin(a)
      add(.01 * tier + r * Math.cos(a), y + (tip ? -.062 * Math.cos(i + tier) : .066), r * Math.sin(a), tip ? needle : shade, light)
      indices.push(peak, first + (i + 1) % 12, first + i)
    }
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3))
  g.setIndex(indices)
  return g
}

/** Мягкое пятно под кроной или камнем. Матрица задаёт ориентацию склона и размер. */
export function createGroundShadows(matrices: readonly THREE.Matrix4[], opacity: number) {
  const xyz = [0, 0, 0], rgba = [1, 1, 1, .39], indices: number[] = []
  for (let i=0; i<9; i++) {
    const a=i*Math.PI*2/9
    xyz.push(.42*Math.cos(a),0,.33*Math.sin(a)); rgba.push(1,1,1,0)
    indices.push(0,1+(i+1)%9,1+i)
  }
  const g=new THREE.BufferGeometry()
  g.setAttribute('position',new THREE.Float32BufferAttribute(xyz,3))
  g.setAttribute('color',new THREE.Float32BufferAttribute(rgba,4)); g.setIndex(indices)
  const shade = new THREE.InstancedMesh(g, new THREE.MeshBasicMaterial({
    color: '#172c26', vertexColors: true, transparent: true, opacity, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1,
  }), matrices.length)
  matrices.forEach((matrix,i) => shade.setMatrixAt(i,matrix))
  shade.raycast = () => {}
  return shade
}

/** Общий рельеф за периметром. Далеко от карты шаг увеличивается, чтобы
 * не тратить на дальний план столько же треугольников, сколько на передний. */
export function createDistantTerrain(map: Pick<TacticalMap, 'width' | 'height' | 'seed' | 'surroundings'>,
  biome: Biome, style: Exclude<BoardBackdropStyle, 'classic'>, detail: Detail, margin: number, drop: number,
  plan: HorizonPlan, paint: THREE.Texture | null,
  groundDetail?: { texture: THREE.Texture; cells: number }) {
  const { width, height } = map
  const atlas = style === 'atlas'
  const step = atlas ? (detail === 'minimal' ? 3.8 : 1.65) : detail === 'minimal' ? 5 : detail === 'reduced' ? 3 : 2
  const near = margin + 55, far = 138
  const xSteps = Math.min(256, Math.ceil((width + 2 * near) / step)), zSteps = Math.min(256, Math.ceil((height + 2 * near) / step))
  const count = 2 * (xSteps + zSteps), rings = Math.ceil(near / step) + 10
  const positions: number[] = [], colors: number[] = [], contours: number[] = [], indices: number[] = [], groves: number[] = []
  const palette = Object.fromEntries(Object.entries(PAINT).map(([k, [lo, hi, relief, wood]]) =>
    [k, { lo: new THREE.Color(lo), hi: new THREE.Color(hi), relief, wood }])) as Record<Biome, { lo: THREE.Color; hi: THREE.Color; relief: number; wood: number }>
  const { seed, sides } = plan
  const side = (dir: 'w' | 'e' | 'n' | 's') => palette[sides[dir]]
  const sx = seed & 1023, sz = (seed >>> 12) & 1023
  const color = new THREE.Color(), high = new THREE.Color()
  const haze = new THREE.Color(atlas ? '#8c8c78' : biome === 'rock' ? '#272632' : biome === 'deadwood' ? '#695658' : '#86a4a8')
  const paper = new THREE.Color('#bbac8d'), inkWash = new THREE.Color('#7c8878'), seaWash = new THREE.Color('#698b93')
  function surface(x: number, z: number, distance: number, write: boolean) {
    const dx = Math.max(-x, x - width, 0), dz = Math.max(-z, z - height, 0)
    const blend = THREE.MathUtils.smoothstep(dz / (dx + dz), .08, .92)
    const westEast = side(x < 0 ? 'w' : 'e'), northSouth = side(z < 0 ? 'n' : 's')
    const relief = THREE.MathUtils.lerp(westEast.relief, northSouth.relief, blend)
    const ridge = 1 - Math.abs(2 * noise((x + sx) * .045 + .65 * noise(z * .1, sx), (z + sz) * .083) - 1)
    const broad = noise((x + sx) * .044, (z + sz) * .033)
    const fine = noise((x + sx) * .16, (z + sz) * .14)
    const form = .62 * broad + .32 * ridge * ridge + .13 * fine
    const ascent = biome === 'rock' ? THREE.MathUtils.smoothstep(distance, 5, 18)
      : THREE.MathUtils.smoothstep(distance, margin - 2, margin + 10)
    const crest = (form + .07 * (fine - .5)) * relief + .38 * Math.sin(.13 * x + .09 * z)
    const land = Math.min(1, relief / 2)
    const contour = form * (4 + relief) + .75 * noise(x * .14 + sx, z * .12)
    // У воды долина опускается к зеркалу реки, за её истоком поднимаются
    // дальние гряды. Склоны не зависят от положения камеры или масштаба.
    let valley = 1
    for (const route of plan.routes) {
      if (route.kind === 'water') valley = Math.min(valley, THREE.MathUtils.smoothstep(routeClearance(route, x, z), .8, 7))
    }
    const outer = THREE.MathUtils.smoothstep(distance, 48, 101)
    const ridgeHeight = (2 + 11 * form * form + 5 * ridge) * outer
    // Угол самой низкой камеры ограничивает высоту гребня перед доской.
    const rise = Math.min(distance * .20, ascent * (crest - 1.3 + ridgeHeight) * land * valley)
    const y = -drop - .12 + (atlas ? -.08 : rise)
    if (!write) return y
    positions.push(x, y, z); contours.push(contour, land)
    const woods = THREE.MathUtils.lerp(westEast.wood, northSouth.wood, blend)
      * THREE.MathUtils.smoothstep(noise(x * .105 + sx, z * .085 + sz) + broad * .24, .43, .79)
      * THREE.MathUtils.smoothstep(distance, margin - 6, margin + 2) * (1 - THREE.MathUtils.smoothstep(distance, 57, 82))
    groves.push(woods)
    if (atlas) {
      color.copy(inkWash).lerp(paper, .30 + .60 * form).lerp(seaWash, 1 - land)
    } else {
      color.copy(westEast.lo).lerp(northSouth.lo, blend)
      high.copy(westEast.hi).lerp(northSouth.hi, blend)
      color.lerp(high, THREE.MathUtils.clamp(.02 + form * .93 - woods * .28, 0, 1))
    }
    color.lerp(haze, .8 * THREE.MathUtils.smoothstep(distance, margin, far - 28))
    colors.push(color.r, color.g, color.b, 1 - THREE.MathUtils.smoothstep(distance, far - 36, far - 17 * broad))
    return y
  }
  const vertex = (x: number, z: number, d: number) => surface(x, z, d, true)
  for (let ring = 0; ring <= rings; ring++) {
    const t = ring / rings
    const d = 1 + (far - 1) * (.58 * t + .42 * t * t * t)
    for (let i = 0; i < xSteps; i++) vertex(-d + (width + 2 * d) * i / xSteps, -d, d)
    for (let i = 0; i < zSteps; i++) vertex(width + d, -d + (height + 2 * d) * i / zSteps, d)
    for (let i = 0; i < xSteps; i++) vertex(width + d - (width + 2 * d) * i / xSteps, height + d, d)
    for (let i = 0; i < zSteps; i++) vertex(-d, height + d - (height + 2 * d) * i / zSteps, d)
    if (ring === rings) continue
    for (let i = 0; i < count; i++) {
      const a = ring * count + i, b = ring * count + (i + 1) % count
      indices.push(a, b, a + count, b, b + count, a + count)
    }
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 4))
  geometry.setAttribute('landform', new THREE.Float32BufferAttribute(contours, 2))
  geometry.setIndex(indices); geometry.computeVertexNormals()
  // Светотень дальних склонов запечена в цвет. Тёплый свет над миниатюрами
  // тогда не окрашивает в жёлтый воздушную дымку и бумагу атласа.
  if (!atlas) {
    const shade = geometry.getAttribute('color'), normal = geometry.getAttribute('normal')
    const sun = new THREE.Vector3(-1.06, 1, -.82).normalize(), n = new THREE.Vector3()
    for (let i = 0; i < shade.count; i++) {
      const light = .73 + .45 * n.fromBufferAttribute(normal, i).dot(sun)
      shade.setXYZ(i, shade.getX(i) * light, shade.getY(i) * light, shade.getZ(i) * light)
    }
  }
  const material = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: !atlas, alphaTest: .005 })
  if (!atlas && groundDetail) {
    material.onBeforeCompile = shader => {
      shader.uniforms.fringeGrain = { value: groundDetail.texture }
      shader.uniforms.fringeTile = { value: 1 / Math.max(1, groundDetail.cells) }
      shader.vertexShader = 'attribute vec2 landform; varying vec3 vFringe;\n' + shader.vertexShader
      shader.vertexShader = shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvFringe = vec3(position.xz,landform.y);')
      shader.fragmentShader = 'varying vec3 vFringe; uniform sampler2D fringeGrain; uniform float fringeTile;\n' + shader.fragmentShader
      shader.fragmentShader = shader.fragmentShader.replace('#include <color_fragment>', `
        #include <color_fragment>
        vec2 uv = vFringe.xy * fringeTile * .76;
        vec3 weights = vec3(.2126,.7152,.0722);
        float mean = max(.025,dot(texture2D(fringeGrain,vec2(.5),10.).rgb,weights));
        float brushed = dot(texture2D(fringeGrain,uv).rgb,weights)/mean;
        float wash = dot(texture2D(fringeGrain,uv*.21+vec2(.37,.16)).rgb,weights)/mean;
        float detail = mix(.62,1.33,clamp((.64*brushed+.36*wash)-.48,0.,1.));
        diffuseColor.rgb *= mix(1., detail, vFringe.z);
      `)
    }
  }
  if (atlas) {
    material.onBeforeCompile = shader => {
      shader.vertexShader = 'attribute vec2 landform; varying vec2 vLandform; varying vec2 vPaper;\n' + shader.vertexShader
      shader.vertexShader = shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvLandform = landform; vPaper = position.xz;')
      shader.fragmentShader = 'varying vec2 vLandform; varying vec2 vPaper;\n' + shader.fragmentShader
      shader.fragmentShader = shader.fragmentShader.replace('#include <color_fragment>', `
        #include <color_fragment>
        float h = vLandform.x * 1.18 + .12*sin(vPaper.x*.44+sin(vPaper.y*.42));
        float width = max(.022, fwidth(h));
        float line = 1. - smoothstep(width * .20, width * 1.12, abs(fract(h + .5) - .5));
        float major = 1. - smoothstep(width * .20, width * .92, abs(fract(h / 4. + .5) - .5) * 4.);
        float grain = fract(sin(dot(floor(vPaper * 11.), vec2(37.31, 41.87))) * 1946.32);
        diffuseColor.rgb *= 1. + .043 * (grain - .5);
        diffuseColor.rgb *= 1. - (.19 * line + .22 * major) * smoothstep(0.,.8,vLandform.y) * (1.-smoothstep(.38,.95,width));
      `)
    }
  }
  if (paint) applyHorizonPaint(material, geometry, paint, width, height)
  const mesh = new THREE.Mesh(geometry, material)
  mesh.name = atlas ? 'surroundings-atlas' : 'surroundings-hills'
  mesh.renderOrder = -3
  mesh.raycast = () => {}
  if (!atlas) {
    const farms = farmSilhouettes(plan, (x, z) => {
      const d = Math.max(-x, x - width, -z, z - height)
      return d < margin - 2 ? -drop : surface(x, z, d, false)
    }, detail === 'minimal')
    if (farms) mesh.add(farms)
    // Семена группируются на склонах. Барицентрическая посадка сохраняет
    // контакт с землёй даже при грубой сетке на экономном качестве.
    const groups = new Map<string, { matrices: THREE.Matrix4[]; tints: THREE.Color[] }>()
    const shadows: THREE.Matrix4[] = []
    const object = new THREE.Object3D(), a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3()
    const up = new THREE.Vector3(0,1,0), normal = new THREE.Vector3(), edge = new THREE.Vector3()
    const position = geometry.getAttribute('position'), mistTint = new THREE.Color(.87, .97, 1.08)
    const firs = ['#9cae89', '#738d7b', '#a7b45e', '#81a494', '#bac88a', '#8ba965']
    const random = horizonRandom(seed)
    const budget = detail === 'minimal' ? 260 : detail === 'reduced' ? 1500 : 2400
    const samples = budget * 7
    for (let i = 0; i < samples && shadows.length < budget; i++) {
      const face = 3 * Math.floor(random() * (indices.length / 3))
      const ia = indices[face], ib = indices[face + 1], ic = indices[face + 2]
      if (random() > (groves[ia] + groves[ib] + groves[ic]) / 3) continue
      a.fromBufferAttribute(position, ia); b.fromBufferAttribute(position, ib); c.fromBufferAttribute(position, ic)
      const u = Math.sqrt(random()), v = random()
      object.position.copy(a).multiplyScalar(1 - u).addScaledVector(b, u * (1 - v)).addScaledVector(c, u * v)
      const { x, z } = object.position
      if (horizonOccupied(plan, x, z, .92)) continue
      const distance = Math.max(-x, x - width, -z, z - height)
      const slope = distance === -x ? sides.w : distance === x - width ? sides.e : distance === -z ? sides.n : sides.s
      if (slope === 'sea') continue
      const crag = slope === 'rock' || (slope === 'mountain' && random() < .61)
      const key = crag ? 'outcrops' : slope === 'deadwood' ? 'snags' : 'groves'
      const group = groups.get(key) ?? { matrices: [], tints: [] }
      groups.set(key, group)
      const size = 1.05 + random() * (crag ? 5.2 : 4.12)
      const rise = crag ? size * (.38 + random() * .67) : size
      const spread = size * (.63 + random() * .58)
      object.scale.set(spread, Math.min(rise, distance * .225 - object.position.y), spread * .94)
      // Нормаль предыдущей контактной тени не должна наклонять дерево.
      object.rotation.set(0, random() * Math.PI * 2, 0)
      object.updateMatrix(); group.matrices.push(object.matrix.clone())
      const fog = THREE.MathUtils.smoothstep(distance, margin, 78)
      const tone = crag ? new THREE.Color(slope === 'rock' ? '#9195ae' : '#c8c0b9')
        : key === 'snags' ? new THREE.Color('#968374') : new THREE.Color(firs[ia % firs.length])
      group.tints.push(tone.lerp(mistTint, fog).multiplyScalar(.72 + random() * .44))
      normal.crossVectors(b.sub(a), edge.subVectors(c,a)).normalize()
      object.quaternion.setFromUnitVectors(up, normal)
      object.position.addScaledVector(normal,.027)
      object.updateMatrix(); shadows.push(object.matrix.clone())
    }
    for (const [key, { matrices, tints }] of groups) {
      const shape = key === 'groves' ? spruceGeometry() : horizonOutcrop(key === 'snags')
      const forest = new THREE.InstancedMesh(shape, new THREE.MeshBasicMaterial({vertexColors:true,side:THREE.DoubleSide}), matrices.length)
      forest.name = 'surroundings-distant-' + key
      for (let i=0; i<matrices.length; i++) { forest.setMatrixAt(i, matrices[i]); forest.setColorAt(i, tints[i]) }
      forest.renderOrder = -2; forest.raycast = () => {}
      mesh.add(forest)
    }
    if (shadows.length && detail !== 'minimal') {
      const shade = createGroundShadows(shadows, 1)
      shade.name = 'surroundings-grove-shade'; shade.renderOrder = -2
      mesh.add(shade)
    }
  }
  return mesh
}
