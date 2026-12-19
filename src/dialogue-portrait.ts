import * as THREE from 'three'
import { createActorModel, type ActorModel, type ActorModelInput } from './actor-models'
import { kingSpeech, phraseMotion } from './astohan-performance'
import { workshop } from './astohan-scenery/palace-atelier'
import { palacePaint } from './astohan-scenery/palace-paint'
import { wall, picture } from './astohan-scenery/palace-walls'
import { banners, sconce, pillar } from './astohan-scenery/palace-ornaments'
import { createExpression, type DialogueTone } from './dialogue-emotion'

// Задний план отрисовываем только при изменении размера окна.
function council() {
  const hall = new THREE.Scene()
  const paint = palacePaint(), { place, finish } = workshop(hall)
  const banner = banners(paint)
  for (const i of [-2, -1, 0, 1, 2]) {
    const x = 3.2 * i
    const frame = place(x, -3.2)
    wall(frame, 3.2, paint, true)
    if (i === 0) picture(frame, paint.dusk, 1.8, 1.56)
    else banner(frame, 0, .78)
    pillar(place, x - 1.6, -2.6, paint.shade)
    for (const side of [-1, 1]) {
      sconce(frame, side * 1.12, 1.41, paint.aura)
      const glow = new THREE.PointLight(0xff9f40, 1.25, 1.6)
      glow.position.set(x + side * 1.12, 1.62, -2.72)
      hall.add(glow)
    }
  }
  finish()
  hall.add(new THREE.HemisphereLight(0xc3deff, 0xe6a66f, .9))
  return hall
}

function disposeHall(hall: THREE.Scene) {
  const materials = new Set<THREE.MeshStandardMaterial | THREE.MeshBasicMaterial>()
  const geometries = new Set<THREE.BufferGeometry>()
  hall.traverse(node => {
    if (!(node instanceof THREE.InstancedMesh)) return
    materials.add(node.material)
    geometries.add(node.geometry)
    node.dispose()
  })
  for (const texture of new Set([...materials].map(material => material.map))) texture?.dispose()
  for (const geometry of geometries) geometry.dispose()
  for (const material of materials) material.dispose()
}

function portraitScene() {
  const scene = new THREE.Scene()
  scene.add(new THREE.HemisphereLight(0xffebda, 0x997580, .8))
  function light(color: number, power: number, x: number, y: number, z: number) {
    const lamp = new THREE.DirectionalLight(color, power)
    lamp.position.set(x, y, z)
    scene.add(lamp)
  }
  light(0xffdbac, 2.95, -2, 1.45, 2)
  light(0xa6c8ff, .9, 3, 1, .35)
  light(0xffba57, 4, .9, .8, -1.6)
  return scene
}

// Привязка к открытой модели, а не к имени NPC. Высота при загрузке нормирована.
// Замер в стойке покоя сохраняет неподвижную камеру во время кивков и речи.
function framing(model: ActorModel) {
  const head = model.getObjectByName('Head') ?? model.getObjectByName('head') ??
    model.getObjectByName('rig-head') ?? model.getObjectByName('jaw_upper') ??
    model.getObjectByName('rig-floating-visage')
  const face = head?.getWorldPosition(new THREE.Vector3())
  const human = !!head && !!model.getObjectByName('Head_Face')
  const wide = ['dragon', 'beast', 'elder-tree'].includes(model.profile)
  const center = face && face.y > .1 && face.y < 2.2 ? face : new THREE.Vector3(0, wide ? 1 : 1.45, 0)
  if (human) center.y += .085
  return { center, distance: wide ? 3.55 : human ? 2.04 : 2.56, lift: human ? head : undefined }
}

export function mountPortrait(canvas: HTMLCanvasElement, back: HTMLCanvasElement, actor: ActorModelInput, location: string) {
  const controller = new AbortController()
  const { signal } = controller
  const scene = portraitScene()
  const camera = new THREE.PerspectiveCamera(26, 1, .05, 25)
  const mobile = matchMedia('(max-width: 700px)')
  const reduced = matchMedia('(prefers-reduced-motion: reduce)')
  let renderer: THREE.WebGLRenderer | undefined
  let hall: THREE.Scene | undefined
  let model: ActorModel | undefined
  let expression: ReturnType<typeof createExpression> | undefined
  let animation = 0, dirty = true, resized = true
  let tone: DialogueTone = 'neutral'
  let duration = 0, start = 0, motion = phraseMotion('', 0)
  const observer = new ResizeObserver(() => { resized = true })
  reduced.addEventListener('change', () => { dirty = true }, { signal })

  function dispose() {
    if (signal.aborted) return
    controller.abort()
    cancelAnimationFrame(animation)
    observer.disconnect()
    expression?.dispose()
    model?.dispose()
    if (hall) disposeHall(hall)
    renderer?.clear()
    renderer?.dispose()
    back.width = 0
    delete canvas.dataset.portrait
  }

  // Даже при отказе WebGL игрок должен иметь возможность закончить разговор.
  function unavailable() {
    if (signal.aborted) return
    dispose()
    canvas.dataset.portrait = 'unavailable'
  }

  function speak(text: string, nextTone: DialogueTone) {
    if (signal.aborted) return
    tone = nextTone
    duration = text.length / 14
    motion = phraseMotion(text, duration)
    start = performance.now() / 1000
    dirty = true
  }

  function resize(view: THREE.WebGLRenderer, frame: ReturnType<typeof framing>) {
    const w = canvas.clientWidth, h = canvas.clientHeight
    if (!w || !h) return false
    const ratio = Math.min(1.75, devicePixelRatio, 2200 / Math.max(w, h))
    view.setSize(Math.round(w * ratio), Math.round(h * ratio), false)
    camera.clearViewOffset()
    camera.aspect = w / h
    if (hall) {
      camera.position.set(0, 1.55, 3.85)
      camera.lookAt(0, 1.53, 0)
      camera.updateProjectionMatrix()
      view.render(hall, camera)
      back.width = w
      back.height = h
      back.getContext('2d')?.drawImage(canvas, 0, 0, w, h)
    }
    const { center, distance } = frame
    const d = distance * Math.max(1, .6 / camera.aspect)
    camera.position.set(center.x, center.y + .025, center.z + d)
    camera.lookAt(center.x, center.y - d * (mobile.matches ? .058 : .031), center.z)
    return true
  }

  async function load() {
    const options = { alpha: true, antialias: true }
    if (!canvas.getContext('webgl2', options)) return unavailable()
    const view = new THREE.WebGLRenderer({ canvas, ...options })
    renderer = view
    canvas.addEventListener('webglcontextlost', unavailable, { signal })
    const actorModel = await createActorModel(actor, { height: 1.86, signal })
    if (signal.aborted) return actorModel.dispose()
    model = actorModel
    model.setPose('idle')
    model.update(.001)
    scene.add(model)
    if (location === 'astohan-stormberg' || /зал совета|дворец ареса/iu.test(location) || model.userData.astohanNpcStyle === 'ares') {
      hall = council()
    }
    const frame = framing(model)
    const mood = createExpression(model)
    expression = mood
    const speech = kingSpeech(model)
    const axis = new THREE.Vector3(), parent = new THREE.Quaternion()
    const rest = new THREE.Quaternion()
    let last = 0, offset = 0
    if (duration) start = performance.now() / 1000
    observer.observe(canvas)
    function render(now: number) {
      if (signal.aborted) return
      animation = requestAnimationFrame(render)
      const t = now / 1000, dt = Math.min(.12, t - last)
      const target = mobile.matches ? 0 : canvas.dataset.history === 'true' ? .02 : .20
      const still = reduced.matches
      if (!resized && !dirty && (dt < 1 / 36 || still && target === offset)) return
      try {
        if (resized && !resize(view, frame)) return
        resized = false
        dirty = false
        offset = !last || still ? target : THREE.MathUtils.lerp(offset, target, 1 - Math.exp(-dt * 8))
        last = t
        camera.setViewOffset(canvas.width, canvas.height, canvas.width * offset, 0, canvas.width, canvas.height)
        actorModel.update(still ? 0 : dt)
        actorModel.rotation.y = offset * (frame.lift ? .78 : .28)
        const elapsed = Math.max(0, t - start)
        const { jaw, nod } = motion(elapsed)
        speech?.(elapsed, still ? 0 : jaw)
        const head = frame.lift
        if (head?.parent) {
          rest.copy(head.quaternion)
          axis.set(1, 0, 0).applyQuaternion(head.parent.getWorldQuaternion(parent).invert())
          head.rotateOnWorldAxis(axis, -.195 + (still ? 0 : nod))
        }
        mood.update(dt, tone, still ? 0 : jaw, still)
        view.render(scene, camera)
        mood.reset()
        if (head) head.quaternion.copy(rest)
        if (canvas.dataset.portrait !== 'ready') canvas.dataset.portrait = 'ready'
      } catch {
        unavailable()
      }
    }
    render(performance.now())
  }

  canvas.dataset.portrait = 'loading'
  void load().catch(unavailable)
  return { speak, dispose }
}
