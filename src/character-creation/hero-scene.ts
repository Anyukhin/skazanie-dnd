import {
  DirectionalLight, Group, HemisphereLight, Mesh, MeshStandardMaterial, OrthographicCamera, PlaneGeometry, Scene,
  ShadowMaterial, SkinnedMesh, Vector3, WebGLRenderer,
} from 'three'
import { itemVisualForCatalogId } from '../../server/equipment-visuals.mjs'
import { createActorModel, type ActorModelInput } from '../actor-models'
import { ASTOHAN_HERO_FIGURES, astohanHeroClass } from '../astohan-hero-figures'
import type { PublicLoadout } from '../types'
import { equipmentParts } from './equipment-parts'

export function previewInput(classId: string, species: string, equipmentIds: string[]): ActorModelInput {
  const archetype = astohanHeroClass({ kind: 'hero', archetype: classId }) ?? 'fighter'
  const { profile } = ASTOHAN_HERO_FIGURES[archetype]
  if (profile !== 'warrior' && profile !== 'mage' && profile !== 'rogue') throw new Error('Нет подходящей фигуры героя')
  const loadout: PublicLoadout = {}
  // Сначала идут основные вещи. Запасной предмет не должен вытеснить их из рук.
  for (const id of equipmentIds.flatMap(equipmentParts)) {
    const visual = itemVisualForCatalogId(`srd_5_2_1:${id}`)
    if (visual && !loadout[visual.slot]) loadout[visual.slot] = { model_key: visual.model_key }
  }
  return {
    id: 'hero-preview', kind: 'hero', label: 'Герой', species, archetype,
    appearance: { version: 2, profile, equipment: 'unknown', loadout },
  }
}

// У Quaternius борода — отдельная сетка, привязанная к голове. Оставляем
// усы и линию щёк на месте, нижний край опускаем поверх ворота. Меняется
// только разобранный экземпляр мастера. Для других ригов оставляем их облик.
function dwarfFigure(figure: Group) {
  figure.scale.set(1.11, .88, 1.08)
  const beard = figure.getObjectByName('Hair_Beard')
  const head = figure.getObjectByName('Head')
  if (!(beard instanceof SkinnedMesh) || !head) return
  head.scale.set(1.14, 1.23, 1.14)
  beard.geometry.computeBoundingBox()
  const bounds = beard.geometry.boundingBox!
  const length = bounds.max.y - bounds.min.y
  if (!(length > 0)) return
  const position = beard.geometry.getAttribute('position')
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i), y = position.getY(i), z = position.getZ(i)
    const tip = Math.max(0, (bounds.max.y - y) / length - .61) / .39
    const fall = Math.sin(tip * Math.PI * .5)
    position.setXYZ(i, x * (1 + .65 * fall), y - length * fall * .9, z + length * Math.sqrt(fall) * .76)
  }
  position.needsUpdate = true
  beard.geometry.computeBoundingBox()
  beard.computeBoundingSphere()
  if (beard.material instanceof MeshStandardMaterial) beard.material.color.setRGB(.47, .14, .046)
}

export async function showHero(canvas: HTMLCanvasElement, classId: string, species: string, equipmentIds: string[], signal: AbortSignal) {
  const renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true })
  signal.addEventListener('abort', () => renderer.dispose(), { once: true })
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
  renderer.shadowMap.enabled = true
  const scene = new Scene()
  scene.add(new HemisphereLight('#fff0d6', '#b08a80', 1.65))
  const key = new DirectionalLight('#ffe5c7', 3.2)
  key.position.set(-2.8, 4, 3.1)
  key.castShadow = true
  key.shadow.normalBias = .008
  Object.assign(key.shadow.camera, { left: -1.7, right: 1.7, top: 2, bottom: -1, near: .1, far: 10 })
  key.shadow.camera.updateProjectionMatrix()
  const rim = new DirectionalLight('#ffda93', 4.5)
  rim.position.set(1.7, 2.2, -3.2)
  const fill = new DirectionalLight('#aecfff', 1.05)
  fill.position.set(2, 1, 1.5)
  scene.add(key, rim, fill)

  const model = await createActorModel(previewInput(classId, species, equipmentIds), { signal })
  if (signal.aborted) { model.dispose(); signal.throwIfAborted() }
  signal.addEventListener('abort', () => model.dispose(), { once: true })
  await model.equipmentReady
  signal.throwIfAborted()
  model.setPose('idle', .12)
  model.update(.001)
  const figure = new Group()
  figure.add(model)
  scene.add(figure)
  // Общие для класса риги сохраняют одежду и анимацию с доски. Для миниатюры
  // подчёркиваем силуэт расы, даже когда из-за автокадрирования рост не виден.
  if (/^dwarf\b/u.test(species)) dwarfFigure(figure)
  if (/^(gnome|halfling)\b/u.test(species)) figure.scale.set(1, .84, 1)
  if (/^(half-orc|dragonborn)\b/u.test(species)) figure.scale.set(1.1, 1, 1.08)
  if (/^elf\b/u.test(species)) figure.scale.set(.94, 1, .98)
  figure.updateMatrixWorld(true)
  // Радиус вокруг оси поворота учитывает выступающие вбок предметы.
  // Замеряем один раз в выбранной позе, масштаб при вращении не скачет.
  let low = Infinity, high = -Infinity, radius = 0
  let left = Infinity, right = -Infinity, near = Infinity, far = -Infinity
  const point = new Vector3()
  figure.traverseVisible((part) => {
    if (!(part instanceof Mesh)) return
    part.castShadow = true
    const count = part.geometry.getAttribute('position').count
    for (let i = 0; i < count; i++) {
      part.getVertexPosition(i, point).applyMatrix4(part.matrixWorld)
      low = Math.min(low, point.y)
      high = Math.max(high, point.y)
      left = Math.min(left, point.x)
      right = Math.max(right, point.x)
      near = Math.min(near, point.z)
      far = Math.max(far, point.z)
      radius = Math.max(radius, Math.hypot(point.x, point.z))
    }
  })
  const mid = (low + high) / 2
  const floor = new Mesh(new PlaneGeometry(5, 5), new ShadowMaterial({ opacity: .27 }))
  floor.receiveShadow = true
  floor.rotation.x = -Math.PI / 2
  floor.position.y = low - .001
  scene.add(floor)
  const camera = new OrthographicCamera(-1, 1, 1, -1, .05, 12)
  camera.position.set(0, mid + .38, 4)
  camera.lookAt(0, mid, 0)
  // Неподвижная стойка и поворот по запросу. В том числе при reduced motion
  // здесь нет автоматической анимации, инерции и фонового цикла отрисовки.
  function render() {
    if (signal.aborted || !canvas.clientWidth || !canvas.clientHeight) return
    const aspect = canvas.clientWidth / canvas.clientHeight
    const centerX = (right + left) / 2, centerZ = (near + far) / 2
    const horizontal = Math.min(radius, Math.hypot(right - left, far - near) / 2)
    const half = Math.max((high - low) * .52 + radius * .095, horizontal * 1.04 / aspect)
    // Смещаем кадр в сторону длинного предмета, только если он выходит за край.
    const extra = Math.max(0, radius - half * aspect)
    const offset = extra === 0 ? 0 : centerX * Math.cos(figure.rotation.y) + centerZ * Math.sin(figure.rotation.y)
    camera.top = half
    camera.bottom = -half
    camera.right = offset + half * aspect
    camera.left = offset - half * aspect
    camera.updateProjectionMatrix()
    renderer.render(scene, camera)
  }
  const resize = new ResizeObserver(() => {
    if (!canvas.clientWidth || !canvas.clientHeight || signal.aborted) return
    renderer.setSize(canvas.clientWidth, canvas.clientHeight, false)
    render()
  })
  resize.observe(canvas)
  signal.addEventListener('abort', () => {
    resize.disconnect()
    floor.geometry.dispose()
    floor.material.dispose()
    key.shadow.dispose()
  }, { once: true })
  return (angle: number) => {
    figure.rotation.y = angle * Math.PI / 180
    render()
  }
}
