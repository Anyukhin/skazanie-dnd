import * as T from 'three'
import { createActorModel, loadActorModelManifest, resolveModelProfile, type ActorModel, type ActorPose } from '../../src/actor-models'
import { publicShapeModelKey, summonModelKey } from '../../src/astohan-actor-figures'
import { get, type Card } from './types'

const canvas = get<HTMLCanvasElement>('model')
const pose = get<HTMLSelectElement>('pose')
const phase = get<HTMLInputElement>('phase')
const message = get('message')
const shadow = get('shadow')
const group = new T.Group()
const camera = new T.OrthographicCamera(-1, 1, 1, -1, .01, 200)
const scene = new T.Scene()
scene.add(group, new T.HemisphereLight('#fff1dc', '#c4b8c2', 1.48))
function light(color: string, power: number, x: number, y: number, z: number) {
  const key = new T.DirectionalLight(color, power)
  key.position.set(x, y, z)
  scene.add(key)
}
light('#fff0dd', 2.32, -3, 4, 3.8)
light('#ffcd88', 3.45, 1.7, 2.1, -3.2)
light('#bdd9ff', 1.32, 3, 1, 2.5)
light('#d7e8ff', 1.86, -3, 1, -2.5)

let renderer: T.WebGLRenderer | undefined
let actor: ActorModel | undefined
let request: AbortController | undefined
let yaw = 0, pitch = 0, zoom = 1, dx = 0, dy = 0, initialAngle = 0, elevation = 0
let points: number[] = []
let frame = 0
let playing = 0
const clamp = T.MathUtils.clamp
const phases: Record<string, number> = { idle: 12, walk: 25, attack: 54, hit: 47, death: 100 }
const degrees = Math.PI / 180

// Считаем габариты после деформации скелета и только по видимым частям.
// На повороте проецируем сохранённые вершины, не пересчитывая скелет.
function sample() {
  if (!actor) return
  group.rotation.y = 0
  actor.setPose(pose.value as ActorPose, phase.valueAsNumber / 100)
  actor.update(.001)
  group.updateMatrixWorld(true)
  points = []
  const v = new T.Vector3()
  actor.traverseVisible(mesh => {
    if (!(mesh instanceof T.Mesh) || mesh.material.visible === false) return
    const count = mesh.geometry.getAttribute('position').count
    for (let i = 0; i < count; i++) {
      mesh.getVertexPosition(i, v).applyMatrix4(mesh.matrixWorld)
      points.push(v.x, v.y, v.z)
    }
  })
  if (!points.length) throw Error('Нет видимой геометрии')
  draw()
}

function draw() {
  const w = canvas.clientWidth, h = canvas.clientHeight
  if (!renderer || !actor || !w || !h) return
  if (renderer.getContext().isContextLost()) return
  const r = group.rotation.y = yaw * degrees
  const c = Math.cos(r), s = Math.sin(r), cy = Math.cos(pitch), sy = Math.sin(pitch)
  let left = Infinity, bottom = Infinity, right = -Infinity, top = -Infinity
  for (let i = 0; i < points.length; i += 3) {
    const x = points[i] * c + points[i + 2] * s
    const y = points[i + 1] * cy - (-points[i] * s + points[i + 2] * c) * sy
    left = Math.min(left, x)
    right = Math.max(right, x)
    bottom = Math.min(bottom, y)
    top = Math.max(top, y)
  }
  const scale = .94 * zoom * Math.min(w / (right - left), h / (top - bottom))
  const x = (left + right) / 2 - dx / scale
  const y = (bottom + top) / 2 + dy / scale
  camera.position.set(0, sy * 30, cy * 30)
  camera.lookAt(0, 0, 0)
  camera.left = x - w / (2 * scale)
  camera.right = x + w / (2 * scale)
  camera.top = y + h / (2 * scale)
  camera.bottom = y - h / (2 * scale)
  camera.updateProjectionMatrix()
  const ratio = renderer.getPixelRatio()
  if (canvas.width !== Math.floor(w * ratio) || canvas.height !== Math.floor(h * ratio)) renderer.setSize(w, h, false)
  renderer.render(scene, camera)
  shadow.style.top = h / 2 + (y - bottom) * scale - 3 + 'px'
  shadow.style.left = w / 2 + dx + 'px'
  shadow.style.width = (right - left) * scale * .94 + 'px'
  get('zoom').textContent = Number(zoom.toFixed(2)).toLocaleString('ru') + '×'
  get('angle').textContent = Math.round((yaw % 360 + 360) % 360) + '°'
  canvas.dataset.frames = String(++frame)
}

function reset() {
  stop()
  yaw = initialAngle
  pitch = elevation
  zoom = 1
  dx = dy = 0
  pose.value = 'idle'
  phase.value = String(phases.idle)
  sample()
}

export function release() {
  stop()
  request?.abort()
  actor?.removeFromParent()
  actor?.dispose()
  actor = undefined
  points = []
  canvas.dataset.ready = 'false'
  canvas.style.visibility = shadow.style.visibility = 'hidden'
}

export async function show(card: Card) {
  release()
  const { signal } = request = new AbortController()
  canvas.dataset.id = card.id
  canvas.setAttribute('aria-label', 'Модель — ' + card.name)
  message.textContent = 'Загружаем фигурку…'
  try {
    if (!renderer) {
      renderer = new T.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: true })
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
    }
    const input = { ...card.actor }
    if (card.formId) input.modelKey = publicShapeModelKey({ id: card.formId, name: card.name })
    else if (input.kind === 'summon') input.modelKey = summonModelKey({ sourceSpellId: card.sourceSpellId, name: card.name })
    const manifest = await loadActorModelManifest()
    const profile = resolveModelProfile(input, manifest)
    const next = await createActorModel(input, { manifest, signal })
    try {
      await next.equipmentReady
      if (next.equipmentError) throw next.equipmentError
      if (profile.url && next.source !== 'glb') throw Error('Не удалось загрузить исходную сетку')
      if (signal.aborted) { next.dispose(); return }
    } catch (error) { next.dispose(); throw error }
    actor = next
    group.add(actor)
    const angled = ['beast', 'dragon'].includes(actor.profile) || card.id === 'chuul'
    initialAngle = ['astohan-kaelan', 'astohan-sargat'].includes(card.id) ? -35
      : card.id === 'chuul' ? 26 : angled ? 34 : -12
    elevation = angled ? .23 : .12
    reset()
    canvas.dataset.key = actor.modelKey
    canvas.dataset.source = actor.blenderFigure ? 'glb' : actor.source
    canvas.dataset.ready = 'true'
    canvas.style.visibility = shadow.style.visibility = ''
    message.textContent = ''
    get('model-info').textContent = (canvas.dataset.source === 'glb' ? 'Сетка GLB' : 'Процедурная фигура') + ' · ' + actor.modelKey
  } catch (error) {
    if (signal.aborted) return
    release()
    message.textContent = 'Модель не открылась. Проверьте WebGL и обновите страницу.'
    console.error(card.id, error)
  }
}

function magnify(factor: number, x = 0, y = 0) {
  const old = zoom
  zoom = clamp(zoom * factor, 1, 5)
  dx = zoom === 1 ? 0 : (dx - x) * zoom / old + x
  dy = zoom === 1 ? 0 : (dy - y) * zoom / old + y
  draw()
}
const play = get('play')
function stop() {
  cancelAnimationFrame(playing)
  playing = 0
  play.textContent = '▶'
  play.title = 'Воспроизвести позу'
  play.setAttribute('aria-label', play.title)
}
play.onclick = () => {
  if (playing) { stop(); sample(); return }
  if (!actor || document.hidden) return
  const duration = pose.value === 'idle' ? 3200 : pose.value === 'walk' ? 1100 : 1550
  const start = performance.now() - duration * phase.valueAsNumber / 100
  let last = 0
  // Держим один кадр камеры на весь цикл. Перецентровка по каждому
  // взмаху руки заставляла фигуру прыгать даже в свободной стойке.
  const bounds = new T.Box3()
  for (const t of [0, .23, .42, .6, .8, 1]) {
    actor.setPose(pose.value as ActorPose, t)
    actor.update(.001)
    group.rotation.y = 0
    group.updateMatrixWorld(true)
    bounds.expandByObject(actor, true)
  }
  points = []
  for (const x of [bounds.min.x,bounds.max.x]) for (const y of [bounds.min.y,bounds.max.y]) {
    for (const z of [bounds.min.z,bounds.max.z]) points.push(x,y,z)
  }
  play.textContent = 'Ⅱ'
  play.title = 'Пауза'
  play.setAttribute('aria-label', play.title)
  function tick(now: number) {
    if (!actor || document.hidden) { stop(); return }
    if (now - last >= 1000 / 35) {
      last = now
      const t = ((now - start) / duration) % 1
      phase.valueAsNumber = t * 100
      actor.setPose(pose.value as ActorPose, t)
      actor.update(.001)
      draw()
    }
    playing = requestAnimationFrame(tick)
  }
  playing = requestAnimationFrame(tick)
}
document.addEventListener('visibilitychange', () => { if (document.hidden) stop() })
get('reset').onclick = reset
get('left').onclick = () => { yaw -= 25; draw() }
get('right').onclick = () => { yaw += 25; draw() }
get('minus').onclick = () => magnify(.8)
get('plus').onclick = () => magnify(1.25)
pose.onchange = () => { stop(); phase.value = String(phases[pose.value]); sample() }
phase.oninput = () => { stop(); sample() }
canvas.onwheel = e => {
  e.preventDefault()
  const rect = canvas.getBoundingClientRect()
  magnify(e.deltaY < 0 ? 1.12 : 1 / 1.12, e.clientX - rect.left - rect.width / 2, e.clientY - rect.top - rect.height / 2)
}
let drag: { id: number; x: number; y: number } | undefined
canvas.onpointerdown = e => {
  canvas.setPointerCapture(e.pointerId)
  drag = { id: e.pointerId, x: e.clientX, y: e.clientY }
}
canvas.onpointermove = e => {
  if (drag?.id !== e.pointerId || !drag) return
  const x = e.clientX - drag.x, y = e.clientY - drag.y
  drag.x = e.clientX
  drag.y = e.clientY
  if (zoom > 1 && !e.shiftKey) {
    dx = clamp(dx + x, -zoom * canvas.clientWidth / 2, zoom * canvas.clientWidth / 2)
    dy = clamp(dy + y, -zoom * canvas.clientHeight / 2, zoom * canvas.clientHeight / 2)
  } else {
    yaw += x * .58
    pitch = clamp(pitch + y * .005, -.55, 1.44)
  }
  draw()
}
canvas.onlostpointercapture = () => { drag = undefined }
canvas.ondblclick = reset
canvas.addEventListener('webglcontextlost', () => { message.textContent = 'Восстанавливаем WebGL…' })
canvas.addEventListener('webglcontextrestored', () => { draw(); message.textContent = '' })
new ResizeObserver(draw).observe(canvas)
