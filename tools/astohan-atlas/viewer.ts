import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { createBoard3DScene } from '../../src/board3d-scene'
import { boardCameraFitZoom } from '../../src/board3d-camera'
import { visibleTerrainHeightRange } from '../../src/board3d-terrain'
import { cellAt, decodeTacticalMap } from '../../src/tactical-map-client'
import { themeSolidKind } from '../../src/board3d-landscape'
import { surroundingsBackdrop } from '../../src/board3d-surroundings'
import { BOARD3D_QUALITY } from '../../src/board3d-quality'
import {
  BOARD3D_LIGHTING, boardDarkness, createBoardBackdropTexture, createBoardEnvironment,
  createBoardRenderPipeline, dungeonBackdrop, fitSunShadow, lightingForDarkness,
} from '../../src/board3d-graphics'

// В атласе меняется только окружение. Камера, освещение и контекст WebGL общие.
export function createViewer(canvas: HTMLCanvasElement, status: HTMLElement) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' })
  const profile = BOARD3D_QUALITY.balanced
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, profile.maxDpr))
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = THREE.PCFShadowMap
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  renderer.info.autoReset = false

  const scene = new THREE.Scene()
  const environment = createBoardEnvironment(renderer)
  if (environment) scene.environment = environment.texture
  const sky = new THREE.HemisphereLight()
  const sun = new THREE.DirectionalLight()
  sun.castShadow = true
  sun.shadow.mapSize.setScalar(profile.shadowSize)
  const { normalBias, bias, shadowRadius } = BOARD3D_LIGHTING.sun
  Object.assign(sun.shadow, { normalBias, bias, radius: shadowRadius })
  scene.add(sky, sun, sun.target)

  const camera = new THREE.OrthographicCamera(-7, 7, 7, -7, .1, 1000)
  const controls = new OrbitControls(camera, canvas)
  controls.mouseButtons.LEFT = THREE.MOUSE.PAN
  controls.mouseButtons.RIGHT = THREE.MOUSE.ROTATE
  controls.touches.ONE = THREE.TOUCH.PAN
  controls.touches.TWO = THREE.TOUCH.DOLLY_ROTATE
  controls.screenSpacePanning = false
  controls.minPolarAngle = .015
  controls.maxPolarAngle = 1.33
  controls.minZoom = .04
  controls.maxZoom = 5
  controls.zoomToCursor = true
  const pipeline = createBoardRenderPipeline(renderer, scene, new THREE.Scene(), camera)
  pipeline.configure({ ambientOcclusion: true, ambientOcclusionScale: .5, bloom: true, tiltShift: false })
  let terrain: ReturnType<typeof createBoard3DScene> | undefined
  let backdrop: THREE.Texture | null = null
  let frame = 0
  let previewTimer = 0
  let preview = false
  let fitted = true
  let fit = () => {}
  function draw() {
    frame = 0
    if (!terrain || (!terrain.propsReady && !preview)) return
    camera.updateMatrixWorld()
    terrain.updatePropVisibility(camera)
    pipeline.render()
    canvas.dataset.ready = String(terrain.propsReady)
    canvas.dataset.frames = String(Number(canvas.dataset.frames || 0) + 1)
    if (terrain.propsReady) {
      clearTimeout(previewTimer)
      status.textContent = ''
    }
  }
  function schedule() {
    if (!frame) frame = requestAnimationFrame(draw)
  }
  function changed() {
    pipeline.invalidateShadows()
    schedule()
  }
  controls.addEventListener('change', schedule)
  controls.addEventListener('start', () => { fitted = false })
  const observer = new ResizeObserver(resize)
  observer.observe(canvas)
  function resize() {
    const { clientWidth: width, clientHeight: height } = canvas
    if (!width || !height) return
    renderer.setSize(width, height, false)
    pipeline.setSize(width, height)
    camera.right = 7 * width / height
    camera.left = -camera.right
    camera.updateProjectionMatrix()
    if (fitted) fit()
    schedule()
  }
  resize()

  function show(raw: unknown) {
    terrain?.dispose()
    terrain = undefined
    backdrop?.dispose()
    scene.background = backdrop = null
    const map = decodeTacticalMap(raw)
    if (!map) throw Error('Клиент не смог прочитать эту карту.')
    map.layers.revealed.set(map.layers.present)
    const heights = visibleTerrainHeightRange(map)
    const bounds = { minX: 0, minZ: 0, maxX: map.width, maxZ: map.height, minY: heights.min, maxY: heights.max + 2 }
    const darkness = boardDarkness(map, (x, y) => cellAt(map, x, y))
    const solid = themeSolidKind(map)
    const natural = solid === 'rock' ? 1 : solid === 'mixed' ? .5 : 0
    const light = lightingForDarkness(darkness, natural)
    sun.color.set(light.sunColor)
    sun.intensity = light.sun
    sky.color.set(light.hemisphereSky)
    sky.groundColor.set(light.hemisphereGround)
    sky.intensity = light.hemisphere
    scene.environmentIntensity = light.environment
    renderer.toneMappingExposure = light.exposure
    pipeline.setWarmth(light.warmth)
    fitSunShadow(sun, bounds)
    pipeline.setSceneBounds(bounds)
    const colors = dungeonBackdrop(surroundingsBackdrop(map), light.cool, natural)
    scene.background = backdrop = createBoardBackdropTexture(...colors, 'landscape')
    terrain = createBoard3DScene(map, {
      lighting: true, roofMode: 'hidden', backdropStyle: 'landscape', darkness,
      pointLightShadows: false, landscapeDetail: profile.detail, floorRelief: profile.floorRelief,
      grassStyle: profile.grassStyle, onReady: changed,
    })
    scene.add(terrain.group)
    // На холодной загрузке не рисуем тяжёлую сцену заново для каждой текстуры.
    clearTimeout(previewTimer)
    preview = false
    previewTimer = window.setTimeout(() => { preview = true; schedule() }, 500)
    fit = () => {
      const { minX, maxX, minY, maxY } = map.bounds
      controls.target.set((minX + maxX + 1) / 2, (heights.min + heights.max) / 2, (minY + maxY + 1) / 2)
      camera.position.copy(controls.target).add(new THREE.Vector3(5, 15, 14).normalize().multiplyScalar(260))
      controls.update()
      // Панели вынесены за границы холста. Оставляем по 25 пикселей вместо
      // запаса под игровые элементы в верхней и нижней частях доски.
      camera.zoom = boardCameraFitZoom(camera, map.bounds, canvas.clientWidth, canvas.clientHeight * 3, heights)
      camera.updateProjectionMatrix()
      controls.update()
      fitted = true
      schedule()
    }
    fit()
    canvas.dataset.locationId = map.locationId
    canvas.dataset.frames = '0'
    changed()
  }
  return {
    show,
    reset: () => fit(),
    turn(direction: number) {
      fitted = false
      camera.position.sub(controls.target).applyAxisAngle(new THREE.Vector3(0, 1, 0), direction * Math.PI / 8).add(controls.target)
      controls.update()
    },
    zoom(factor: number) {
      fitted = false
      camera.zoom = THREE.MathUtils.clamp(camera.zoom * factor, controls.minZoom, controls.maxZoom)
      camera.updateProjectionMatrix()
      controls.update()
      schedule()
    },
    dispose() {
      clearTimeout(previewTimer)
      cancelAnimationFrame(frame)
      observer.disconnect()
      controls.dispose()
      terrain?.dispose()
      backdrop?.dispose()
      environment?.dispose()
      sun.shadow.dispose()
      pipeline.dispose()
      renderer.dispose()
    },
  }
}
