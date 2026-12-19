import {
  CylinderGeometry, DirectionalLight, Group, HemisphereLight, Mesh, MeshStandardMaterial, OrthographicCamera,
  PCFShadowMap, PlaneGeometry, Scene, ShadowMaterial, Vector3, WebGLRenderer,
} from 'three'
import { itemVisualForCatalogId } from '../../server/equipment-visuals.mjs'
import catalog from '../../data/hero-appearance-v1.json'
import { createActorModel, type ActorModel, type ActorModelInput } from '../actor-models'
import { ASTOHAN_HERO_FIGURES, astohanHeroClass } from '../astohan-hero-figures'
import type { HeroAppearanceV1, PublicLoadout } from '../types'
import { equipmentParts } from './equipment-parts'
import { mountStyles, styleBase, styleBounds } from './style-model'

export function previewInput(classId: string, species: string, equipmentIds: string[], customization?: HeroAppearanceV1): ActorModelInput {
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
    appearance: { version: 2, profile, equipment: 'unknown', loadout, ...(customization ? { customization } : {}) },
  }
}

// Замеряем в покое один раз. Вращение и перемещение ползунка не требуют
// повторного разбора GLB, скиннинга вершин на CPU и пересборки материалов.
export function measurePreviewModel(model: ActorModel, species?: string) {
  model.setPose('idle', .12)
  model.update(.001)
  model.updateMatrixWorld(true)
  let low = Infinity, high = -Infinity, radius = 0
  let left = Infinity, right = -Infinity, near = Infinity, far = -Infinity
  const p = new Vector3()
  model.traverseVisible(node => {
    // GLTFLoader и сцена могут загрузить разные экземпляры Three.js.
    // Флаг isMesh сохраняется между ними, проверка instanceof — нет.
    const part = node as Mesh
    if (!part.isMesh || !part.geometry.getAttribute('position')) return
    part.castShadow = true
    const count = part.geometry.getAttribute('position').count
    for (let i = 0; i < count; i++) {
      part.getVertexPosition(i, p).applyMatrix4(part.matrixWorld)
      if (!Number.isFinite(p.x) || !Number.isFinite(p.y) || !Number.isFinite(p.z)) continue
      low = Math.min(low, p.y)
      high = Math.max(high, p.y)
      left = Math.min(left, p.x)
      right = Math.max(right, p.x)
      near = Math.min(near, p.z)
      far = Math.max(far, p.z)
      radius = Math.max(radius, Math.hypot(p.x, p.z))
    }
  })
  if (!Number.isFinite(low)) throw new Error('В модели нет видимых вершин')
  const head = model.getObjectByName('Head')
  const beard = model.appearance?.customization?.beard
  const bearded = beard === 'long' || beard === 'braided'
  const face = head ? head.localToWorld(new Vector3(0, bearded ? .037 : .085, .022)) : new Vector3(0, high - .2, 0)
  const headSize = head?.getWorldScale(new Vector3()).y ?? 1
  const center = new Vector3((right+left)/2, 0, (near+far)/2)
  const width = Math.min(radius, Math.hypot(right-left, far-near)/2)
  return { low, high, radius, center, width, face, headSize, bearded, species, steed: model.userData.quadruped }
}

export function showHero(canvas: HTMLCanvasElement, signal: AbortSignal, snapshotSize?: number, onStage = false) {
  // При отключённом WebGL включаем запасной вид до запуска Three, который
  // иначе пишет ошибку в консоль. Повторный getContext вернёт этот контекст.
  const options = { alpha: true, antialias: true }
  if (!canvas.getContext('webgl2', options)) throw new Error('WebGL недоступен')
  const renderer = new WebGLRenderer({ canvas, ...options })
  if (snapshotSize) renderer.setSize(snapshotSize, snapshotSize, false)
  else renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = PCFShadowMap
  const scene = new Scene()
  scene.add(new HemisphereLight('#fff1dc', '#c4a99e', 1.65))
  const key = new DirectionalLight('#ffe9ca', 2.45)
  key.position.set(-2.8, 4, 3.1)
  key.castShadow = true
  key.shadow.normalBias = .002
  key.shadow.radius = 3
  key.shadow.mapSize.set(1024, 1024)
  Object.assign(key.shadow.camera, { left: -1.7, right: 1.7, top: 2, bottom: -1, near: .1, far: 10 })
  key.shadow.camera.updateProjectionMatrix()
  const rim = new DirectionalLight('#ffda93', 4.5)
  rim.position.set(1.7, 2.2, -3.2)
  const fill = new DirectionalLight('#cbdeff', 1.52)
  fill.position.set(2, 1, 2.5)
  scene.add(key, rim, fill)

  const figure = new Group()
  const camera = new OrthographicCamera(-1, 1, 1, -1, .05, 12)
  const floor = new Mesh(new PlaneGeometry(5, 5), new ShadowMaterial({ opacity: .27 }))
  floor.receiveShadow = true
  floor.rotation.x = -Math.PI / 2
  floor.position.y = onStage ? -.001 : -.058
  const stone = new Mesh(new CylinderGeometry(.418, .452, .054, 80),
    new MeshStandardMaterial({ color: '#3e3936', metalness: .36, roughness: .65 }))
  stone.receiveShadow = true
  stone.castShadow = true
  stone.position.y = -.028
  const band = new Mesh(new CylinderGeometry(.439, .45, .012, 80),
    new MeshStandardMaterial({ color: '#c99557', metalness: .6, roughness: .44 }))
  band.position.y = -.043
  scene.add(figure, floor)
  if (!onStage) scene.add(stone, band)

  let model: ActorModel | undefined, bounds: ReturnType<typeof measurePreviewModel> | undefined
  let styles: { key: string; select: ReturnType<typeof mountStyles> } | undefined
  let height = 175, maximum = 175, portrait = false
  const center = new Vector3()
  function render() {
    if (signal.aborted || !bounds || (!snapshotSize && (!canvas.clientWidth || !canvas.clientHeight))) return
    const aspect = snapshotSize ? 1 : canvas.clientWidth / canvas.clientHeight
    const scale = height / maximum
    figure.scale.setScalar(scale)
    figure.position.y = -bounds.low * scale
    const base = bounds.steed ? 1.65 : 1
    stone.scale.z = band.scale.z = base
    stone.position.z = band.position.z = bounds.steed ? -.25*scale : 0
    stone.rotation.y = band.rotation.y = figure.rotation.y
    stone.position.x = band.position.x = stone.position.z * Math.sin(figure.rotation.y)
    stone.position.z = band.position.z = stone.position.z * Math.cos(figure.rotation.y)
    let half: number
    if (portrait) {
      // Центр крупного плана следует самой голове при повороте корпуса.
      center.copy(bounds.face).applyQuaternion(figure.quaternion).multiplyScalar(scale).add(figure.position)
      half = bounds.headSize * scale * Math.max(bounds.bearded ? .305 : .267, .19/aspect)
      if (bounds.species === 'harengon') {
        center.y += .035 * scale
        half *= 1.16
      }
      if (snapshotSize) {
        // Нижнюю часть медальона закрывают хиты. Чуть поднимаем лицо,
        // оставляя над причёской место для круглой оправы.
        const { species } = bounds
        if (species === 'tiefling' || species === 'dragonborn' || species === 'minotaur' || species === 'harengon') {
          // Кончики рогов должны попасть внутрь круга, в том числе с длинной бородой.
          half *= 1.06
        } else if (model?.appearance?.customization?.hair === 'crest') {
          center.y -= half * .06
        } else {
          center.y -= half * .15
          half *= .91
        }
      }
    } else {
      // Камера рассчитана на максимальный рост выбранной расы. Подставка,
      // плоскость пола и масштаб сантиметра неподвижны при изменении роста.
      const extent = Math.max(1.35, bounds.high - bounds.low)
      half = Math.max(extent*.54 + bounds.radius*.068 + .04, .48/aspect, bounds.width*1.04/aspect)
      center.set(0, extent * (onStage ? .52 : .47), 0)
      if (bounds.steed || bounds.radius > half*aspect) center.x = bounds.center.clone().applyQuaternion(figure.quaternion).x * scale
    }
    camera.position.copy(center).add(new Vector3(0, portrait ? .095 : .59, 4))
    camera.lookAt(center)
    camera.top = half
    camera.bottom = -half
    camera.right = half * aspect
    camera.left = -half * aspect
    camera.updateProjectionMatrix()
    renderer.render(scene, camera)
  }
  async function renderStyle(input: ActorModelInput, feature: 'hair' | 'beard', request: AbortSignal) {
    const appearance = input.appearance
    const look = appearance?.customization
    if (!appearance || !look) throw new Error('Не задан облик')
    const customization = styleBase(look)
    const key = JSON.stringify([input.archetype, input.species, { ...customization, heightCm: undefined }])
    if (styles?.key !== key) {
      const next = await createActorModel({ ...input, appearance: { ...appearance, customization } }, { signal: request, height: 1.3 })
      try {
        await next.equipmentReady
        request.throwIfAborted()
        if (next.source !== 'glb') throw new Error('Нет модели для примерки')
        next.setPose('idle', .12)
        next.update(.001)
        styles = { key, select: mountStyles(next) }
      } catch (error) {
        next.dispose()
        throw error
      }
      model?.removeFromParent()
      model?.dispose()
      model = next
      figure.add(next)
    }
    styles.select(look)
    figure.rotation.y = (feature === 'hair' ? 39 : 15) * Math.PI / 180
    const box = styleBounds(figure, feature)
    box.getCenter(center)
    const size = box.getSize(new Vector3())
    const half = Math.max(size.x, size.y) * .56
    camera.position.copy(center)
    camera.position.z += 4
    camera.lookAt(center)
    camera.top = camera.right = half
    camera.bottom = camera.left = -half
    camera.updateProjectionMatrix()
    // У образцов нет подставки в кадре. Экономим отдельный проход для теней.
    renderer.shadowMap.enabled = false
    renderer.render(scene, camera)
    if (!renderer.getContext().isContextLost()) return canvas.toDataURL()
  }
  const resize = snapshotSize ? null : new ResizeObserver(() => {
    if (!canvas.clientWidth || !canvas.clientHeight || signal.aborted) return
    renderer.setSize(canvas.clientWidth, canvas.clientHeight, false)
    render()
  })
  resize?.observe(canvas)
  signal.addEventListener('abort', () => {
    resize?.disconnect()
    model?.dispose()
    for (const part of [floor, stone, band]) {
      part.geometry.dispose()
      part.material.dispose()
    }
    key.shadow.dispose()
    renderer.dispose()
    if (snapshotSize) renderer.forceContextLoss()
  }, { once: true })
  return {
    async select(input: ActorModelInput, request: AbortSignal, feature?: 'hair' | 'beard') {
      if (snapshotSize && feature) return renderStyle(input, feature, request)
      // Какое бы значение ни стояло на ползунке, GLB всегда одной высоты.
      // На доске рост задаёт actorFigureHeight, здесь — только scale в render.
      const next = await createActorModel(input, { signal: request, height: 1.3 })
      try {
        request.throwIfAborted()
        await next.equipmentReady
        request.throwIfAborted()
        if (next.source !== 'glb' && input.appearance?.customization) throw new Error('Нет модели для примерки')
        bounds = measurePreviewModel(next, input.species)
      } catch (error) {
        next.dispose()
        throw error
      }
      const previous = model
      if (previous) figure.remove(previous)
      model = next
      figure.add(next)
      const id = input.species as keyof typeof catalog.heights
      maximum = input.appearance?.customization ? (catalog.heights[id]?.max ?? catalog.heights.custom.max) : 175
      // Текущие программы шейдеров пригодятся следующей модели того же рига.
      // Снимаем ссылки старых материалов только после первого нового кадра.
      try {
        if (snapshotSize) {
          portrait = true
          height = input.appearance?.customization?.heightCm ?? 175
          figure.rotation.y = 20 * Math.PI / 180
        }
        render()
        if (snapshotSize && !renderer.getContext().isContextLost()) return canvas.toDataURL()
      } finally { previous?.dispose() }
    },
    view(angle: number, close: boolean, heightCm = 175) {
      figure.rotation.y = angle * Math.PI / 180
      portrait = close
      height = heightCm
      render()
    },
  }
}
