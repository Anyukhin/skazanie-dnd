import * as THREE from 'three'
import { pointBoneAt, type ActorModel } from './actor-models'
import type { TacticalBoardProps } from './TacticalBoard'
import { kingId } from './astohan-council'
import { revealedAt } from './tactical-map-client'
import { address } from './astohan-prologue'
import { kingSpeech, phraseMotion } from './astohan-performance'
import { sceneSpeech } from './astohan-speech'

type Figure = { root: THREE.Group; model: ActorModel; ring: THREE.Mesh; height: number; defeated: boolean }
const ease = THREE.MathUtils.smoothstep
const speechMarks = address.map((line, i) => {
  const start = address[i - 1]?.until ?? 0
  return { start, pose: phraseMotion(line.text, line.until - start) }
})

/** Движение поверх позы покоя только на время прохода рендера. */
function perform(king: Figure, t: number, nod: number, draw: () => void) {
  const { root, model } = king
  const head = model.getObjectByName('head') ?? model.getObjectByName('Head') ?? model.getObjectByName('rig-head')
  const chest = model.getObjectByName('spine_02') ?? model.getObjectByName('rig-torso')
  // Арес бережёт раненую правую руку.
  const arm = model.getObjectByName('upperarm_l') ?? model.getObjectByName('rig-leftArm')
  const elbow = model.getObjectByName('lowerarm_l')
  const hand = model.getObjectByName('hand_l')
  const legs = ['thigh_l', 'calf_l', 'thigh_r', 'calf_r'].map(name => model.getObjectByName(name))
  const joints = [root, head, chest, arm, elbow, ...legs].filter((joint): joint is THREE.Object3D => !!joint)
  const rest = joints.map(joint => joint.quaternion.clone())
  const start = root.position.clone()
  try {
    const lookUp = ease(t, .35, 2.4), point = ease(t, 3.6, 4.65) - ease(t, 7.3, 8.7)
    const appeal = ease(t, 14.5, 15.8) - ease(t, 18.1, 19.8)
    const greet = ease(t, .7, 1.8) - ease(t, 2.4, 3.65)
    const pulse = .5 + .5 * Math.sin(t * 3.4)
    const first = ease(t, .43, 1.04), second = ease(t, 1.04, 1.72)
    root.position.x -= .135 * (first + second)
    root.position.z += .07 * (first + second)
    root.position.y += .015 * Math.sin((first + second) * Math.PI)
    root.rotation.y = -.38 - .44 * lookUp + .37 * point + .07 * Math.sin(t * 1.1)
    const turn = (joint: THREE.Object3D, axis: THREE.Vector3, angle: number) => {
      if (joint.parent) axis.applyQuaternion(joint.parent.getWorldQuaternion(new THREE.Quaternion()).invert())
      joint.rotateOnWorldAxis(axis.normalize(), angle)
    }
    if (t > .43 && t < 1.72) {
      for (const [i, leg] of legs.entries()) {
        if (!leg) continue
        const swing = Math.sin((i < 2 ? first : second) * Math.PI)
        const stride = (first - second) * (i < 2 ? -.19 : .19)
        turn(leg, new THREE.Vector3(.6, 0, .8), i % 2 ? swing * .52 : stride - swing * .32)
      }
    }
    if (chest) turn(chest, new THREE.Vector3(1, 0, .6), .09 * (1 - lookUp + point) + .014 * pulse)
    if (head) {
      turn(head, new THREE.Vector3(1, 0, .7), .22 * (1 - lookUp + point) + .016 * Math.sin(t * 3.9) + nod - .2 * lookUp)
      turn(head, new THREE.Vector3(0, 1, 0), .045 * Math.sin(t * 1.3) + .14 * appeal)
    }
    const lift = greet + point + appeal
    if (arm && elbow && hand) {
      const direction = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z).applyQuaternion(root.quaternion)
      pointBoneAt(arm, elbow, direction(.27 + .14 * greet, -.95 + .54 * lift, .14 + .66 * lift))
      pointBoneAt(elbow, hand, direction(.08 + .6 * greet - .17 * point, -.9 + .55 * point + 1.3 * (greet + appeal) + .08 * pulse, .4 + .62 * lift))
    } else if (arm) arm.rotation.x += 1.15 * lift
    draw()
  } finally {
    joints.forEach((joint, i) => joint.quaternion.copy(rest[i]))
    root.position.copy(start)
  }
}

function frame(camera: THREE.PerspectiveCamera, king: Figure, t: number) {
  const { x, y, z } = king.root.position
  const h = king.height, portrait = camera.aspect < 1
  const wide = ease(t, 0, 4), close = ease(t, 8.9, 20)
  if (t < 3.8) {
    camera.position.set(x - 6.3 + wide, y + 4.6 - .75 * wide, z + 7.3 - wide)
    camera.lookAt(x - 1.8, y + .49, z + 2.45)
    camera.fov = portrait ? 62 : 39
  } else if (t < 9) {
    const pan = ease(t, 3.8, 9)
    camera.position.set(x - 2.6 - .85 * pan, y + 2.45 - .64 * pan, z + 4.5 - 1.4 * pan)
    camera.lookAt(x - .95, y + .7, z + 1.57 - .64 * pan)
    camera.fov = portrait ? 55 : 36
  } else {
    camera.position.set(x - 2.04 + .57 * close, y + h * .89, z + 2.01 - .25 * close)
    camera.lookAt(x - .27, y + h * .76, z + .14)
    camera.fov = portrait ? 43 : 29
  }
  camera.updateProjectionMatrix()
  camera.updateMatrixWorld()
}

const seen = new Set<string>()

/** Кинокамера использует текущую сцену и тот же WebGL-контекст. Камера
 * игрока, её цель, а также очередь событий и управление ходами не меняются. */
export function createAudience(renderer: THREE.WebGLRenderer, scene: THREE.Scene, figures: Map<string, Figure>, invalidate: () => void) {
  const camera = new THREE.PerspectiveCamera(36, 1, .05, 45)
  const canvas = renderer.domElement
  const host = canvas.parentElement!
  const dialog = document.createElement('dialog')
  dialog.className = 'royal-audience'
  dialog.setAttribute('aria-label', 'Пролог · аудиенция в столице Валедора')
  const captions = document.createElement('div')
  const speaker = document.createElement('strong')
  speaker.textContent = 'Король Арес · столица Валедора'
  const line = document.createElement('p')
  line.setAttribute('aria-live', 'polite')
  captions.append(speaker, line)
  const actions = document.createElement('footer')
  const skip = document.createElement('button')
  skip.className = 'game-action is-compact'
  skip.type = 'button'
  skip.textContent = 'Пропустить'
  skip.title = 'Пропустить сцену (Esc)'
  const pause = skip.cloneNode() as HTMLButtonElement
  const voice = skip.cloneNode() as HTMLButtonElement
  pause.title = 'Приостановить или продолжить сцену'
  actions.append(voice, pause, skip)
  dialog.append(captions, actions)
  let elapsed = 0, previous = 0, currentKey = '', delay = 0, replay = false, skipRequested = false
  let waiting: AbortController | null = null
  let modalCheck = 0, paused = false, readingAloud = false
  function updatePause() {
    pause.textContent = paused ? 'Продолжить' : readingAloud ? 'Стоп' : 'Пауза'
  }
  let speech: ReturnType<typeof sceneSpeech> | undefined
  let performer: ActorModel | undefined, mouth: ReturnType<typeof kingSpeech>
  pause.onclick = () => {
    paused = !paused
    speech?.pause(paused)
    updatePause()
    previous = performance.now()
    invalidate()
  }
  function cancelWait() {
    waiting?.abort()
    waiting = null
    window.clearTimeout(delay)
    window.clearTimeout(modalCheck)
  }
  function stop() {
    cancelWait()
    if (!currentKey) return
    speech?.dispose()
    speech = undefined
    mouth?.(-1)
    mouth = performer = undefined
    currentKey = ''
    host.prepend(canvas)
    canvas.inert = false
    dialog.close()
    dialog.remove()
    renderer.setSize(Math.max(1, host.clientWidth), Math.max(1, host.clientHeight), false)
    renderer.shadowMap.needsUpdate = true
    invalidate()
  }
  // Перенос холста и восстановление буфера — в одном кадре с отрисовкой доски.
  const requestSkip = () => { skipRequested = true; invalidate() }
  skip.onclick = requestSkip
  dialog.oncancel = e => { e.preventDefault(); requestSkip() }
  dialog.onkeydown = e => e.stopPropagation()
  function reserved(props: TacticalBoardProps) {
    if (!props.royalAudience) return false
    if (currentKey || replay) return true
    const key = 'skazanie-audience:' + props.campaignId + ':' + props.focusActorId
    if (seen.has(key)) return false
    try { if (localStorage.getItem(key)) { seen.add(key); return false } } catch { /* Приватный режим. */ }
    return true
  }
  function play(now: number, props: TacticalBoardProps, ready: boolean, updateVisibility: (camera: THREE.Camera) => void, overlay: THREE.Mesh) {
    const key = 'skazanie-audience:' + props.campaignId + ':' + props.focusActorId
    const king = figures.get(kingId)
    if (!props.royalAudience || !king || king.defeated || !king.root.visible || !figures.has(props.focusActorId ?? '')
      || !props.map || !revealedAt(props.map, 12, 8) || (currentKey && (currentKey !== key || skipRequested))) {
      stop()
      return false
    }
    if (!currentKey) {
      if (!reserved(props)) return false
      // Загрузчики фигур и реквизита сами будят доску. Таймер нельзя считать
      // готовностью — на холодном старте стол менялся прямо в первом плане.
      if (!ready || document.querySelector('.hero-wizard, [aria-modal="true"], dialog[open]')) {
        // Если игрок уже взял управление или загрузка затянулась, сцену
        // по-прежнему можно вызвать через «Вид», но сама она не прервёт игру.
        if (!waiting) {
          waiting = new AbortController()
          const defer = () => { seen.add(key); replay = false; cancelWait(); invalidate() }
          const options = { signal: waiting.signal, capture: true }
          host.addEventListener('pointerdown', defer, options)
          host.addEventListener('keydown', defer, options)
          host.addEventListener('wheel', defer, options)
          delay = window.setTimeout(defer, 18000)
        }
        if (ready) {
          window.clearTimeout(modalCheck)
          modalCheck = window.setTimeout(invalidate, 250)
        }
        return false
      }
      cancelWait()
      seen.add(key)
      replay = false
      skipRequested = false
      try { localStorage.setItem(key, '1') } catch { /* Достаточно отметки в этой вкладке. */ }
      currentKey = key
      paused = false
      speech = sceneSpeech(voice, true, value => {
        readingAloud = value
        updatePause()
      })
      line.textContent = ''
      elapsed = 0
      previous = now
      canvas.inert = true
      dialog.prepend(canvas)
      document.body.append(dialog)
      dialog.showModal()
      skip.focus()
    }
    // При первой компиляции шейдеров браузер иногда пропускает несколько
    // секунд. Первая реплика должна оставаться читаемой и в этом случае.
    const delta = THREE.MathUtils.clamp(now - previous, 0, 150)
    const current = address.find(item => elapsed < item.until * 1000)
    // Пока готовится запись, сохраняем время для жестов и мимики этой реплики.
    const atEnd = !current || elapsed + delta >= current.until * 1000
    if (!paused && !speech?.hold(delta, atEnd)) elapsed += delta
    previous = now
    const t = elapsed / 1000
    const caption = address.find(item => t < item.until)
    if (!caption) { stop(); return false }
    if (line.textContent !== caption.text) {
      line.textContent = caption.text
      speech?.say(caption.text)
    }
    if (performer !== king.model) {
      mouth?.(-1)
      performer = king.model
      mouth = kingSpeech(performer)
    }
    const marks = speechMarks[address.indexOf(caption)]
    const local = t - marks.start
    const gesture = marks.pose(local)
    if (!paused) mouth?.(speech?.syllable(local) ?? local, gesture.jaw)
    const width = dialog.clientWidth, height = dialog.clientHeight
    camera.aspect = width / Math.max(1, height)
    if (canvas.width !== Math.floor(width * renderer.getPixelRatio()) || canvas.height !== Math.floor(height * renderer.getPixelRatio())) {
      renderer.setSize(width, height, false)
    }
    frame(camera, king, t)
    updateVisibility(camera)
    const hidden = [overlay, scene.getObjectByName('roofs'), ...Array.from(figures.values(), v => v.ring)]
      .filter((mesh): mesh is THREE.Object3D => !!mesh?.visible)
    hidden.forEach(mesh => { mesh.visible = false })
    try {
      perform(king, t, gesture.nod, () => {
        renderer.info.reset()
        renderer.shadowMap.needsUpdate = true
        renderer.render(scene, camera)
      })
    } finally {
      hidden.forEach(mesh => { mesh.visible = true })
    }
    if (!paused) invalidate()
    return true
  }
  return { play, stop, reserved, replay() { replay = true; invalidate() } }
}
