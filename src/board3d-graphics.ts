import * as THREE from 'three'
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js'
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js'
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js'
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js'
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js'
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js'
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import { isFoliageMaterial } from './board3d-cutout'

/**
 * Освещение и постобработка доски. Только представление: модуль не читает
 * карту, правила или события и не влияет на то, что игрок может сделать.
 */

/** Свет сцены. Полусфера слабее солнца, иначе тени тонут в заливке. */
export const BOARD3D_LIGHTING = {
  exposure: 1,
  hemisphere: { sky: '#99c4ff', ground: '#906b5d', intensity: 1.24 },
  sun: { color: '#ffebc4', intensity: 4.25, shadowRadius: 2, normalBias: .014, bias: -.00023 },
  /** Отражения окружения дают металлу и коже GLB-моделей объём. */
  environmentIntensity: .15,
  /** Доля рисунка-подложки при линейном смешивании; на экране равна прежним 34 %. */
  linearArtOverlayOpacity: .14,
  /** Множитель яркости вспышек эффектов: эффект задаёт 0..6, доска переводит в канделы. */
  effectLightScale: 3,
} as const

/**
 * Вспышка света, которую эффект просит у доски через `group.userData.lights`.
 * Координаты мировые (клетка — 1), `distance` — радиус действия в клетках.
 */
export type BoardEffectLight = { x: number; y: number; z: number; color: string; intensity: number; distance: number }

/**
 * Небольшая контактная тень под подошвой. У всех участников одна сетка
 * с плавным спадом альфы. Она уже кольца выбора и остаётся внутри его
 * габаритов, поэтому не меняет область щелчка по фигурке.
 */
export function createFigureContacts() {
  const shape = new THREE.RingGeometry(0, .33, 24, 5).rotateX(-Math.PI / 2)
  const points = shape.attributes.position
  const color = new THREE.BufferAttribute(new Float32Array(points.count * 4), 4)
  for (let i = 0; i < color.count; i++) {
    const r = Math.hypot(points.getX(i), points.getZ(i))
    color.setXYZW(i, 1, 1, 1, .6 * (1 - THREE.MathUtils.smoothstep(r, .085, .33)))
  }
  shape.setAttribute('color', color)
  const material = new THREE.MeshBasicMaterial({
    color: '#110d19', vertexColors: true, transparent: true, depthWrite: false,
    polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -4,
  })
  const grounded = new WeakMap<THREE.Object3D, boolean>()
  return {
    create(side: number) {
      const shade = new THREE.Mesh(shape, material)
      shade.name = 'figure-contact'
      shade.position.y = .032
      shade.scale.set(side, 1, side * .76)
      shade.renderOrder = 5
      shade.raycast = () => {}
      return shade
    },
    visible(model: THREE.Object3D & { profile: string }, kind: string, conditions?: readonly { id: string }[]) {
      if (!model.visible || kind === 'summon' || model.profile === 'ghost-maid'
        || conditions?.some(({ id }) => ['invisible', 'magic-flight', 'fly', 'flying', 'levitate', 'levitating'].includes(id))) return false
      if (!grounded.has(model)) {
        let floating = false
        model.traverse(part => { if (part.userData.floating === true) floating = true })
        grounded.set(model, !floating)
      }
      return grounded.get(model) === true
    },
    dispose() { shape.dispose(); material.dispose() },
  }
}

/** Не больше двух вспышек; мусор из эффекта отбрасывается, а не ломает кадр. */
export function boardEffectLights(value: unknown): BoardEffectLight[] {
  if (!Array.isArray(value)) return []
  const lights: BoardEffectLight[] = []
  for (const item of value) {
    if (lights.length >= 2) break
    const light = item as Partial<BoardEffectLight> | null
    if (!light || typeof light !== 'object') continue
    const { x, y, z, intensity, distance, color } = light
    if (![x, y, z, intensity, distance].every((number) => typeof number === 'number' && Number.isFinite(number))) continue
    if (typeof color !== 'string' || !/^#[0-9a-f]{6}$/iu.test(color) || intensity! <= 0) continue
    lights.push({ x: x!, y: y!, z: z!, color, intensity: Math.min(8, intensity!), distance: Math.max(.5, Math.min(12, distance!)) })
  }
  return lights
}

export function zoneDarkness(zone: { kind: string; lightLevel: string }): number {
  // Под крышей солнца нет: помещение темнее открытого места того же уровня.
  const indoor = zone.kind === 'interior'
  if (zone.lightLevel === 'dark') return indoor ? 1 : .7
  if (zone.lightLevel === 'dim') return indoor ? .85 : .35
  return indoor ? .6 : 0
}

/** Сумрак карты для общего освещения, усреднённый по раскрытым проходимым клеткам. */
export function boardDarkness(map: { width: number; height: number; zones: ReadonlyArray<{ id: string; kind: string; lightLevel: string }> }, cellAt: (x: number, y: number) => { revealed: boolean; passable: boolean; zone: string } | null): number {
  const levels = new Map(map.zones.map(zone => [zone.id, zoneDarkness(zone)]))
  let total = 0, cells = 0
  for (let y = 0; y < map.height; y += 1) for (let x = 0; x < map.width; x += 1) {
    const cell = cellAt(x, y)
    if (!cell?.revealed || !cell.passable) continue
    total += levels.get(cell.zone) ?? 0
    cells += 1
  }
  return cells ? Math.min(1, total / cells) : 0
}

/**
 * Холодный тон подземелья (ориентир — TaleSpire): тени и заливка уходят в
 * сине-бирюзовый, огни остаются тёплыми, и тёплые пятна читаются на холодном
 * фоне. Действует только в сумрачных и тёмных помещениях и подземельях
 * (`dungeonCoolness`), открытая местность и светлая таверна не меняются.
 * `moon` — цвет остатка солнца (лунный ключ), `moonBoost` и `fillBoost` —
 * насколько лунный ключ и заливка сильнее прежних: камень остаётся читаемым,
 * но в холодном свете. `warmth` — тёплый сдвиг цветокоррекции (у дневной
 * доски `BOARD3D_GRADE.warmth`), `backdrop` — фон.
 *
 * Заливка почти вчетверо сильнее прежней (`fillBoost` 0,8 → 2,9), небо и
 * земля заливки светлее (`sky`, `ground`): при прежней пещера на общем плане
 * была чёрной, кроме двух костров, а образец «убежище в горе» показывает всю
 * пещеру в холодном полумраке, где огни — акценты. Ориентир — пол пещеры
 * вдали от огня не темнее тени под деревьями лесной сцены. Фон — тёмно-синий,
 * а не чёрный: скала читается силуэтом на нём. `exposureBoost` — прибавка
 * экспозиции в полном холоде: тёмный камень пещеры без неё оставался чёрным
 * и при сильной заливке.
 *
 * Эти значения — для природной породы (`natural` 1): тёмная скала без них
 * не читалась вовсе. Рукотворное подземелье (`natural` 0: склеп, подвал)
 * получает `built` — пол из светлой кладки читался и раньше, и полная
 * подсветка делала склеп ровно освещённым и розовым (тёплый огонь на синей
 * заливке). Заливка там слабее и нейтральнее, огни сохраняют спад.
 */
export const BOARD3D_DUNGEON_TONE = {
  moon: '#78bcff', sky: '#759edb', ground: '#334769', moonBoost: .6, fillBoost: 2.9, exposureBoost: .6, warmth: -.065,
  built: {
    moon: '#90aad0', sky: '#53769f', ground: '#141b25', moonBoost: .6, fillBoost: 1.5, exposureBoost: .1, warmth: -.12,
    backdrop: ['#141d24', '#05080a'] as [string, string],
  },
  backdrop: ['#1a2635', '#070b12'] as [string, string],
} as const

/**
 * Доля холодного тона: 0 до сумрака 0,6 (светлое помещение, открытая
 * местность), 1 — с 0,85 (сумрачный склеп, тёмная пещера).
 */
export function dungeonCoolness(darkness: number): number {
  return THREE.MathUtils.smoothstep(Math.max(0, Math.min(1, darkness)), .6, .85)
}

/**
 * Свет сцены при данном сумраке: солнце и заливка гаснут, огни берут своё.
 * `natural` — доля природной породы в подземелье (1 — пещера, 0 — склеп):
 * между тонами `BOARD3D_DUNGEON_TONE` и его `built`.
 */
export function lightingForDarkness(darkness: number, natural = 1) {
  const d = Math.max(0, Math.min(1, darkness))
  const cool = dungeonCoolness(d)
  const share = Math.max(0, Math.min(1, natural))
  const { built } = BOARD3D_DUNGEON_TONE
  const mix = (rock: number, masonry: number) => masonry + (rock - masonry) * share
  const color = (rock: string, masonry: string) => `#${new THREE.Color(masonry).lerp(new THREE.Color(rock), share).getHexString()}`
  const tone = {
    moon: color(BOARD3D_DUNGEON_TONE.moon, built.moon),
    sky: color(BOARD3D_DUNGEON_TONE.sky, built.sky),
    ground: color(BOARD3D_DUNGEON_TONE.ground, built.ground),
    moonBoost: mix(BOARD3D_DUNGEON_TONE.moonBoost, built.moonBoost),
    fillBoost: mix(BOARD3D_DUNGEON_TONE.fillBoost, built.fillBoost),
    exposureBoost: mix(BOARD3D_DUNGEON_TONE.exposureBoost, built.exposureBoost),
    warmth: mix(BOARD3D_DUNGEON_TONE.warmth, built.warmth),
  }
  return {
    sun: BOARD3D_LIGHTING.sun.intensity * (1 - .94 * d) * (1 + tone.moonBoost * cool),
    sunColor: new THREE.Color(BOARD3D_LIGHTING.sun.color).lerp(new THREE.Color(tone.moon), 1 - (1 - cool) ** 2).getStyle(),
    hemisphere: BOARD3D_LIGHTING.hemisphere.intensity * (1 - .8 * d) * (1 + tone.fillBoost * cool),
    hemisphereSky: new THREE.Color(BOARD3D_LIGHTING.hemisphere.sky).lerp(new THREE.Color('#689be7'), d).lerp(new THREE.Color(tone.sky), cool).getStyle(),
    hemisphereGround: new THREE.Color(BOARD3D_LIGHTING.hemisphere.ground).lerp(new THREE.Color(tone.ground), cool).getStyle(),
    environment: BOARD3D_LIGHTING.environmentIntensity * (1 - .75 * d),
    exposure: BOARD3D_LIGHTING.exposure * (1 + .12 * d) * (1 + tone.exposureBoost * cool),
    warmth: BOARD3D_GRADE.warmth + (tone.warmth - BOARD3D_GRADE.warmth) * cool,
    cool,
  }
}

/** Фон доски в подземелье остывает вместе со светом; у склепа (`natural` 0) он темнее, чем у пещеры. */
export function dungeonBackdrop(colors: readonly [string, string], cool: number, natural = 1): [string, string] {
  const amount = Math.max(0, Math.min(1, cool))
  const share = Math.max(0, Math.min(1, natural))
  return [0, 1].map((index) => {
    const tone = new THREE.Color(BOARD3D_DUNGEON_TONE.built.backdrop[index]).lerp(new THREE.Color(BOARD3D_DUNGEON_TONE.backdrop[index]), share)
    return new THREE.Color(colors[index]).lerp(tone, amount).getHexString()
  }).map((hex) => `#${hex}`) as [string, string]
}

/**
 * Огонь предмета: жаровня, факел, свеча. Затухание мягче обратного квадрата:
 * при `decay` 2 пол под низким огнём выгорал в белый диск, а в двух клетках
 * уже темнело. С 1.5 яркость в двух-трёх клетках прежняя (множитель `scale`),
 * центр пятна вдвое спокойнее, и фактура пола под огнём видна. Сила следует
 * силе источника из реестра света (`LIGHT_SOURCE_ASSETS`): свеча светит
 * слабее жаровни, а не так же.
 */
export const BOARD3D_FIRE_LIGHT = { decay: 1.5, scale: .63, referenceStrength: 130, minShare: .45, maxShare: 1.15 } as const

export function fireLightFor(profile: { radius: number; strength: number }, darkness: number) {
  const d = Math.max(0, Math.min(1, darkness))
  const share = Math.max(BOARD3D_FIRE_LIGHT.minShare, Math.min(BOARD3D_FIRE_LIGHT.maxShare, profile.strength / BOARD3D_FIRE_LIGHT.referenceStrength))
  return {
    // В сумраке огни сильнее и шире: они — главный свет подземелья.
    // Малый источник стоит в нескольких сантиметрах от столешницы и бумаги.
    intensity: (1.35 + 16 * d) * BOARD3D_FIRE_LIGHT.scale * share * (profile.radius <= 2 ? .55 : 1),
    distance: Math.min(8, profile.radius) * (1 + .7 * d),
    decay: BOARD3D_FIRE_LIGHT.decay,
  }
}

/**
 * Дыхание огня (ориентир — факелы TaleSpire): множитель яркости 0,84–1,16 из
 * трёх несоизмеримых частот. `seed` разводит фазы соседних огней, чтобы они не
 * мигали хором. Чистая функция времени — без случайности и состояния.
 */
export const BOARD3D_FIRE_FLICKER = { amplitude: .16 } as const

export function fireFlicker(seconds: number, seed: number): number {
  const phase = seed * 2.399963
  const wave = .5 * Math.sin(seconds * 7.3 + phase) + .3 * Math.sin(seconds * 13.1 + 1.7 * phase) + .2 * Math.sin(seconds * 23.7 + 2.9 * phase)
  return 1 + BOARD3D_FIRE_FLICKER.amplitude * wave
}

/**
 * Цветокоррекция диорамы: чуть больше насыщенности и контраста, тёплый сдвиг
 * и мягкая виньетка. Работает после тонмаппинга, в цветах экрана.
 */
export const BOARD3D_GRADE = { saturation: 1.08, contrast: 1.12, warmth: .018, vignette: .25 }

const GradeShader = {
  name: 'BoardGradeShader',
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    saturation: { value: BOARD3D_GRADE.saturation },
    contrast: { value: BOARD3D_GRADE.contrast },
    warmth: { value: BOARD3D_GRADE.warmth },
    vignette: { value: BOARD3D_GRADE.vignette },
  },
  vertexShader: `varying vec2 vUv;
void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: `uniform sampler2D tDiffuse; uniform float saturation; uniform float contrast; uniform float warmth; uniform float vignette;
varying vec2 vUv;
void main() {
  vec4 color = texture2D(tDiffuse, vUv);
  float luma = dot(color.rgb, vec3(.2126, .7152, .0722));
  float shadow = 1. - smoothstep(.02, .44, luma);
  float shine = smoothstep(.42, .94, luma);
  vec3 graded = mix(vec3(luma), color.rgb, saturation - .12 * shadow);
  graded *= 1. + (contrast - 1.) * (2. * luma - .73) * (1. - shine);
  graded *= vec3(1. + warmth, 1., 1. - warmth);
  graded += shadow * vec3(.024, .044, .079) + shine * vec3(.028, .009, -.012);
  float edge = smoothstep(.32, .78, distance(vUv, vec2(.5)));
  graded *= 1. - vignette * edge;
  gl_FragColor = vec4(clamp(graded, 0., 1.), color.a);
}`,
}

export type Board3DPostProcessing = {
  /** Мягкое затенение в углах, у стен и под фигурками. */
  ambientOcclusion: boolean
  /** Доля разрешения кадра для затенения: 1 — полное, .5 — вчетверо дешевле. */
  ambientOcclusionScale?: number
  /** Свечение огня и заклинаний поверх яркости кадра. */
  bloom: boolean
  /** Малая глубина резкости «настольной диорамы»: резкая полоса по центру. */
  tiltShift?: boolean
}

/**
 * Tilt-shift: резкая полоса вокруг центра экрана, к верхнему и нижнему краю
 * кадр мягко расплывается, как на макросъёмке миниатюр. Центр — точка, вокруг
 * которой вращается камера, поэтому то, что игрок рассматривает, всегда резко.
 * `band` — полуширина резкой полосы в долях высоты, `falloff` — ширина перехода,
 * `amount` — радиус размытия у края в пикселях кадра высотой 1080.
 */
export const BOARD3D_TILT_SHIFT = { band: .2, falloff: .3, amount: 2.6, wideShare: .25, closeFrom: 1.2, closeTo: 2.4 }

/**
 * Сила размытия по приближению камеры (`zoomOverFit` — зум относительно
 * «вся карта в кадре»). На общем плане размытие съедало двор и края карты:
 * там остаётся четверть (`wideShare`), а к крупному плану (`closeTo`) —
 * полная сила, и диорама снова «макро».
 */
export function tiltShiftStrength(zoomOverFit: number): number {
  const { wideShare, closeFrom, closeTo } = BOARD3D_TILT_SHIFT
  const share = Number.isFinite(zoomOverFit) ? THREE.MathUtils.smoothstep(zoomOverFit, closeFrom, closeTo) : 1
  return wideShare + (1 - wideShare) * share
}

const TiltShiftShader = {
  name: 'BoardTiltShiftShader',
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    step: { value: new THREE.Vector2(1, 0) },
    band: { value: BOARD3D_TILT_SHIFT.band },
    falloff: { value: BOARD3D_TILT_SHIFT.falloff },
  },
  vertexShader: `varying vec2 vUv;
void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: `uniform sampler2D tDiffuse; uniform vec2 step; uniform float band; uniform float falloff;
varying vec2 vUv;
void main() {
  float blur = smoothstep(band, band + falloff, abs(vUv.y - .5));
  if (blur < .02) { gl_FragColor = texture2D(tDiffuse, vUv); return; }
  vec2 offset = step * blur;
  vec4 sum = texture2D(tDiffuse, vUv) * .2270270270;
  sum += (texture2D(tDiffuse, vUv + offset * 1.3846153846) + texture2D(tDiffuse, vUv - offset * 1.3846153846)) * .3162162162;
  sum += (texture2D(tDiffuse, vUv + offset * 3.2307692308) + texture2D(tDiffuse, vUv - offset * 3.2307692308)) * .0702702703;
  gl_FragColor = sum;
}`,
}

/** Палитра фона: тёплый центр под доской и тёмные края, как виньетка стола. */
export function createBoardBackdropTexture(center = '#2a2620', edge = '#0d0c0a', style: import('./board3d-distant-terrain').BoardBackdropStyle = 'classic'): THREE.Texture | null {
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') return null
  try {
    const canvas = document.createElement('canvas')
    canvas.width = 256
    canvas.height = 256
    const context = canvas.getContext('2d')
    if (!context) return null
    const gradient = context.createRadialGradient(128, 118, 12, 128, 128, 182)
    gradient.addColorStop(0, center)
    gradient.addColorStop(.55, new THREE.Color(center).lerp(new THREE.Color(edge), .45).getStyle())
    gradient.addColorStop(1, edge)
    context.fillStyle = gradient
    context.fillRect(0, 0, 256, 256)
    if (style !== 'classic') {
      // Мелкая фактура остаётся видна и вокруг закрытого помещения. На холсте
      // нет обозначений проходов, ориентиров или других игровых сведений.
      const image = context.getImageData(0, 0, 256, 256)
      let seed = 781
      for (let y = 0; y < 256; y++) for (let x = 0; x < 256; x++) {
        seed = (Math.imul(seed,1664525) + 1013904223) >>> 0
        const grain = (seed / 4294967296 - .5) * 5
        const patina = 1.5 * Math.sin(x * .052 + y * .027 + 2 * Math.sin(y * .038))
        const i = 4 * (y * 256 + x)
        for (let channel = 0; channel < 3; channel++) image.data[i + channel] += grain + patina
      }
      context.putImageData(image, 0, 0)
      if (style === 'atlas') {
        context.lineWidth = .65
        for (const [cx,cy,phase] of [[-8,30,.7],[250,207,2.5]]) for (let ring = 0; ring < 12; ring++) {
          const radius = 8 + ring * 7
          context.strokeStyle = ring % 4 ? 'rgba(219,209,169,.07)' : 'rgba(219,209,169,.13)'
          context.beginPath()
          for (let i = 0; i <= 96; i++) {
            const a = i * Math.PI / 48
            const r = radius * (1 + .13*Math.sin(3*a + phase) + .07*Math.sin(5*a + radius*.012))
            const x = cx + r * Math.cos(a), y = cy + r * Math.sin(a) * .76
            if (i) context.lineTo(x,y); else context.moveTo(x,y)
          }
          context.closePath(); context.stroke()
        }
      }
    }
    const texture = new THREE.CanvasTexture(canvas)
    texture.colorSpace = THREE.SRGBColorSpace
    return texture
  } catch {
    return null
  }
}

/** Карта окружения из нейтральной «комнаты»: без внешних файлов и запросов. */
export function createBoardEnvironment(renderer: THREE.WebGLRenderer): { texture: THREE.Texture; dispose: () => void } | null {
  try {
    const generator = new THREE.PMREMGenerator(renderer)
    const room = new RoomEnvironment()
    const target = generator.fromScene(room, .04)
    room.traverse((object) => {
      const mesh = object as THREE.Mesh
      if (mesh.isMesh) {
        mesh.geometry.dispose()
        for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) material.dispose()
      }
    })
    generator.dispose()
    return { texture: target.texture, dispose: () => target.dispose() }
  } catch {
    return null
  }
}

export type BoardBounds = { minX: number; minZ: number; maxX: number; maxZ: number; minY: number; maxY: number }

/**
 * Камера тени солнца охватывает видимую карту целиком и не больше: на больших
 * картах края больше не остаются без теней, а на маленьких тень резче.
 */
export function fitSunShadow(sun: THREE.DirectionalLight, bounds: BoardBounds): void {
  const centerX = (bounds.minX + bounds.maxX) / 2, centerZ = (bounds.minZ + bounds.maxZ) / 2
  const centerY = (bounds.minY + bounds.maxY) / 2
  const halfDiagonal = Math.hypot(bounds.maxX - bounds.minX, bounds.maxZ - bounds.minZ) / 2 + 2
  const height = Math.max(4, bounds.maxY - bounds.minY + 4)
  sun.target.position.set(centerX, centerY, centerZ)
  const direction = new THREE.Vector3(-1.06, 1, -.82).normalize()
  sun.position.copy(sun.target.position).addScaledVector(direction, halfDiagonal + height + 20)
  const camera = sun.shadow.camera
  camera.left = -halfDiagonal
  camera.right = halfDiagonal
  camera.top = halfDiagonal
  camera.bottom = -halfDiagonal
  camera.near = 1
  camera.far = 2 * (halfDiagonal + height) + 40
  camera.updateProjectionMatrix()
  sun.target.updateMatrixWorld()
  sun.updateMatrixWorld()
}

function excludedFromOcclusion(material: THREE.Material) {
  return (material.transparent && !material.depthWrite) || isFoliageMaterial(material)
}

/**
 * GTAO по умолчанию учитывает все сетки. Полупрозрачные слои без записи
 * глубины — подсветка клеток, кольца под фигурками, вспышки заклинаний —
 * не являются поверхностями и не должны отбрасывать «грязь» на соседей.
 * Листва с просветами (`isFoliageMaterial`) тоже скрыта: проход нормалей
 * рисует её карточки сплошными прямоугольниками, и крона затеняла сама себя.
 * Стволы, мебель и стены затенение сохраняют.
 */
class BoardGTAOPass extends GTAOPass {
  moving = false
  private readonly colourCopy = new FullScreenQuad(this.copyMaterial)
  private hiddenOverlays: THREE.Object3D[] = []
  private readonly resolutionScale: number
  private readonly colour: RenderPass
  private readonly colourTarget: THREE.WebGLRenderTarget

  constructor(scene: THREE.Scene, camera: THREE.Camera, width: number, height: number, resolutionScale = 1) {
    super(scene, camera, Math.max(1, Math.round(width * resolutionScale)), Math.max(1, Math.round(height * resolutionScale)))
    this.resolutionScale = resolutionScale
    // Сглаживание нужно на краях моделей. Дальше GTAO читает уже готовый
    // цвет сцены, а полноэкранные фильтры работают с одним отсчётом на пиксель.
    this.colour = new RenderPass(scene, camera)
    this.colourTarget = new THREE.WebGLRenderTarget(width, height, { type: THREE.HalfFloatType, samples: 4, resolveDepthBuffer: false })
  }

  override setSize(width: number, height: number): void {
    this.colourTarget.setSize(width, height)
    super.setSize(Math.max(1, Math.round(width * this.resolutionScale)), Math.max(1, Math.round(height * this.resolutionScale)))
  }

  override dispose(): void {
    this.colourCopy.dispose()
    this.colourTarget.dispose()
    this.colour.dispose()
    // В three r186 эти два материала пропущены в GTAOPass.dispose.
    this.gtaoMaterial.dispose()
    this.blendMaterial.dispose()
    super.dispose()
  }

  override render(renderer: THREE.WebGLRenderer, writeBuffer: THREE.WebGLRenderTarget, _readBuffer: THREE.WebGLRenderTarget, deltaTime: number, maskActive: boolean): void {
    this.colour.render(renderer, writeBuffer, this.colourTarget, deltaTime, maskActive)
    if (this.moving) {
      // Пока камера движется, пропускаем второй проход всей геометрии для
      // затенения стыков. Сглаживание, свет и цвет остаются теми же.
      this.copyMaterial.uniforms.tDiffuse.value = this.colourTarget.texture
      this.copyMaterial.blending = THREE.NoBlending
      renderer.setRenderTarget(writeBuffer)
      this.colourCopy.render(renderer)
      return
    }
    this.scene.traverseVisible((object) => {
      // Спрайт (ореол огня) — картинка, а не поверхность: в проходе нормалей он
      // был бы сплошным квадратом и затенял пол вокруг огня.
      if ((object as THREE.Sprite).isSprite) { this.hiddenOverlays.push(object); return }
      const mesh = object as THREE.Mesh
      if (!mesh.isMesh) return
      const { material } = mesh
      if (Array.isArray(material) ? material.every(excludedFromOcclusion) : excludedFromOcclusion(material)) this.hiddenOverlays.push(mesh)
    })
    for (const object of this.hiddenOverlays) object.visible = false
    // В проходе нормалей меняется только видимость. Матрицы уже посчитаны
    // при рисовании цвета в этом же кадре.
    const autoUpdate = this.scene.matrixWorldAutoUpdate
    this.scene.matrixWorldAutoUpdate = false
    try {
      super.render(renderer, writeBuffer, this.colourTarget, deltaTime, maskActive)
    } finally {
      this.scene.matrixWorldAutoUpdate = autoUpdate
      for (const object of this.hiddenOverlays) object.visible = true
      this.hiddenOverlays.length = 0
    }
  }
}

/**
 * Конвейер кадра. Без постобработки — обычный `renderer.render`. С ней —
 * EffectComposer со сглаживанием сцены: RenderPass → GTAO → Bloom → OutputPass, где
 * последний делает тонмаппинг и перевод в sRGB. UI-слой (прицел) рисуется
 * отдельной сценой поверх готового кадра, чтобы его цвета не тонмапились.
 */
export function createBoardRenderPipeline(renderer: THREE.WebGLRenderer, scene: THREE.Scene, uiScene: THREE.Scene, camera: THREE.Camera) {
  // Карты теней строятся из положения света. Поворот и зум камеры их не
  // меняют. Three сбрасывает needsUpdate сразу после первого прохода сцены,
  // поэтому проход нормалей GTAO не рисует те же тени во второй раз.
  renderer.shadowMap.autoUpdate = false
  renderer.shadowMap.needsUpdate = true
  let composer: EffectComposer | null = null
  let gtao: BoardGTAOPass | null = null
  let bloom: UnrealBloomPass | null = null
  let tiltPasses: ShaderPass[] = []
  let settings: Board3DPostProcessing = { ambientOcclusion: false, bloom: false }
  let width = 1, height = 1
  let clipBox: THREE.Box3 | null = null
  let gradePass: ShaderPass | null = null
  let warmth: number = BOARD3D_GRADE.warmth
  let tiltStrength = 1

  const disposeComposer = () => {
    if (!composer) return
    bloom?.materialHighPassFilter.dispose()
    for (const pass of composer.passes) pass.dispose()
    composer.dispose()
    composer = null
    gtao = null
    bloom = null
    gradePass = null
    tiltPasses = []
  }

  /** Шаг размытия в текселях: радиус у края растёт с высотой кадра. */
  const updateTiltShift = () => {
    if (!tiltPasses.length) return
    const pixelRatio = renderer.getPixelRatio()
    const radius = BOARD3D_TILT_SHIFT.amount * tiltStrength * Math.max(.5, height * pixelRatio / 1080)
    tiltPasses[0].uniforms.step.value.set(radius / (width * pixelRatio), 0)
    tiltPasses[1].uniforms.step.value.set(0, radius / (height * pixelRatio))
  }

  const build = () => {
    disposeComposer()
    if (!settings.ambientOcclusion && !settings.bloom && !settings.tiltShift) return
    const pixelRatio = renderer.getPixelRatio()
    const target = new THREE.WebGLRenderTarget(width * pixelRatio, height * pixelRatio, {
      type: THREE.HalfFloatType, samples: settings.ambientOcclusion ? 0 : 4, depthBuffer: !settings.ambientOcclusion,
    })
    composer = new EffectComposer(renderer, target)
    composer.setPixelRatio(pixelRatio)
    composer.setSize(width, height)
    if (settings.ambientOcclusion) {
      const scale = Math.min(1, Math.max(.25, settings.ambientOcclusionScale ?? 1))
      gtao = new BoardGTAOPass(scene, camera, width * pixelRatio, height * pixelRatio, scale)
      // Радиус в мировых единицах: клетка — 1. Затенение держится у стыков
      // стен, мебели и ног и не расползается по всему полу. На уменьшенном
      // разрешении выборок вдвое меньше: шум сглаживает тот же фильтр.
      const samples = scale < 1 ? 8 : 16
      gtao.updateGtaoMaterial({ radius: .42, distanceExponent: 1.4, thickness: 1.2, scale: 1, samples })
      gtao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 6, rings: 2, samples })
      gtao.blendIntensity = .85
      if (clipBox) gtao.setSceneClipBox(clipBox)
      composer.addPass(gtao)
    } else composer.addPass(new RenderPass(scene, camera))
    if (settings.bloom) {
      // Порог выше яркости освещённого пола: светятся огонь, вспышки и
      // аддитивные эффекты заклинаний, а не светлые камни.
      bloom = new UnrealBloomPass(new THREE.Vector2(width * pixelRatio / 2, height * pixelRatio / 2), .4, .45, .95)
      composer.addPass(bloom)
    }
    composer.addPass(new OutputPass())
    if (settings.tiltShift) {
      tiltPasses = [new ShaderPass(TiltShiftShader), new ShaderPass(TiltShiftShader)]
      for (const pass of tiltPasses) composer.addPass(pass)
      updateTiltShift()
    }
    gradePass = new ShaderPass(GradeShader)
    gradePass.uniforms.warmth.value = warmth
    composer.addPass(gradePass)
  }

  return {
    setCamera(next: THREE.Camera) {
      if (camera === next) return
      camera = next
      // GTAO запоминает тип проекции в шейдере при создании прохода.
      build()
    },
    configure(next: Board3DPostProcessing) {
      const same = next.ambientOcclusion === settings.ambientOcclusion && next.bloom === settings.bloom
        && (next.ambientOcclusionScale ?? 1) === (settings.ambientOcclusionScale ?? 1) && Boolean(next.tiltShift) === Boolean(settings.tiltShift)
      if (same && (composer || (!next.ambientOcclusion && !next.bloom && !next.tiltShift))) return
      settings = { ...next }
      build()
    },
    setSize(nextWidth: number, nextHeight: number) {
      width = Math.max(1, nextWidth)
      height = Math.max(1, nextHeight)
      if (!composer) return
      composer.setPixelRatio(renderer.getPixelRatio())
      composer.setSize(width, height)
      updateTiltShift()
    },
    invalidateShadows() { renderer.shadowMap.needsUpdate = true },
    setSceneBounds(bounds: BoardBounds) {
      clipBox = new THREE.Box3(new THREE.Vector3(bounds.minX - 1, bounds.minY - 1, bounds.minZ - 1), new THREE.Vector3(bounds.maxX + 1, bounds.maxY + 3, bounds.maxZ + 1))
      gtao?.setSceneClipBox(clipBox)
    },
    get active() { return Boolean(composer) },
    /** Тёплый сдвиг цветокоррекции: в подземелье тень холодная (`lightingForDarkness`). */
    setWarmth(value: number) {
      warmth = Number.isFinite(value) ? value : BOARD3D_GRADE.warmth
      if (gradePass) gradePass.uniforms.warmth.value = warmth
    },
    /** Сила размытия tilt-shift, 0–1 (`tiltShiftStrength`). */
    setTiltShiftStrength(value: number) {
      const next = Math.max(0, Math.min(1, Number.isFinite(value) ? value : 1))
      if (Math.abs(next - tiltStrength) < .01) return
      tiltStrength = next
      updateTiltShift()
    },
    render(moving = false) {
      renderer.info.reset()
      if (gtao) gtao.moving = moving
      if (composer) composer.render()
      else renderer.render(scene, camera)
      if (uiScene.children.length) {
        const autoClear = renderer.autoClear
        renderer.autoClear = false
        renderer.clearDepth()
        renderer.render(uiScene, camera)
        renderer.autoClear = autoClear
      }
    },
    dispose() { disposeComposer() },
  }
}
