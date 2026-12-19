import { DirectionalLight, Euler, HemisphereLight, PerspectiveCamera, Quaternion, Scene, Vector3, WebGLRenderer } from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'

const models = new Map<string, ReturnType<typeof loadDie>>()

async function loadDie(name: string) {
  const { scene } = await new GLTFLoader().loadAsync('/assets/models/dice/' + name + '.glb')
  return { scene, faces: faceRotations(scene, name) }
}

export function faceRotations(scene: import('three').Object3D, name: string) {
  const faces = new Map<number, Quaternion>()
  // На маркере из Blender +Z смотрит наружу, +Y указывает верх цифры.
  const tilt = new Quaternion()
  if (name === 'd4') tilt.setFromEuler(new Euler(.06, -.69, .04))
  if (name === 'd6') tilt.setFromEuler(new Euler(.29, -.34, .03))
  scene.traverse(node => {
    const marker = /^Face_(\d+)$/.exec(node.name)
    if (marker) faces.set(Number(marker[1]), node.getWorldQuaternion(new Quaternion()).invert().premultiply(tilt))
  })
  return faces
}

export function percentileFaces(value: number) {
  return [Math.floor(value % 100 / 10) * 10, value % 10]
}

async function instance(name: string) {
  if (!models.has(name)) {
    models.set(name, loadDie(name).catch(error => {
      models.delete(name)
      throw error
    }))
  }
  const { scene, faces } = await models.get(name)!
  return { die: scene.clone(), faces, launch: new Quaternion() }
}

export type DieView = (elapsed: number, value: number | null, reduced: boolean) => boolean

export async function createDieView(canvas: HTMLCanvasElement, sides: number, signal: AbortSignal): Promise<DieView | undefined> {
  if (signal.aborted || ![4, 6, 8, 10, 12, 20, 100].includes(sides)) return
  const pair = sides === 100
  const dice = await Promise.all((pair ? ['d00', 'd0'] : ['d' + sides]).map(instance))
  if (signal.aborted) return
  const context = canvas.getContext('webgl2', { alpha: true, antialias: true })
  if (!context) return
  const renderer = new WebGLRenderer({ canvas, context, alpha: true, antialias: true })
  signal.addEventListener('abort', () => renderer.dispose(), { once: true })
  const scale = Math.min(Math.max(1, canvas.clientWidth * window.devicePixelRatio / 600), 1.75)
  renderer.setSize(600 * scale, 400 * scale, false)
  const camera = new PerspectiveCamera(27, 1.5, .1, 15)
  camera.position.z = 5.2
  const scene = new Scene()
  scene.add(new HemisphereLight(0xfff1de, 0x997995, 1.45))
  for (const { die } of dice) {
    die.scale.setScalar(pair ? .66 : 1)
    scene.add(die)
  }
  function light(color: number, strength: number, x: number, y: number, z: number) {
    const lamp = new DirectionalLight(color, strength)
    lamp.position.set(x, y, z)
    scene.add(lamp)
  }
  light(0xffe6c6, 3.2, -3, 5, 4)
  light(0xc0daff, 2, 4, 1, 2)
  light(0xffb65d, 4, -2, 2, -3)
  const axis = new Vector3(.66, .91, -.32).normalize()
  const vertical = new Vector3(0, 0, 1)
  const turn = new Quaternion()
  let wasRolling = false
  await renderer.compileAsync(scene, camera)
  if (signal.aborted) return

  return (elapsed, value, reduced) => {
    if (context.isContextLost()) return false
    const rolling = value === null
    // При поздней загрузке или восстановлении сразу показываем подтверждённую грань.
    if (rolling) wasRolling = true
    const still = reduced || (!rolling && !wasRolling)
    const t = still ? 1 : Math.min(1, elapsed / (rolling ? 760 : 550))
    for (const [i, { die, launch, faces }] of dice.entries()) {
      const direction = i ? -1 : 1
      if (rolling) {
        const spin = reduced ? .8 : elapsed * .006 + 4 * (1 - (1 - t) ** 2)
        die.quaternion.setFromAxisAngle(axis, direction * spin)
        die.quaternion.multiply(turn.setFromAxisAngle(vertical, reduced ? .4 : elapsed * .002))
        launch.copy(die.quaternion)
      } else {
        const number = pair ? percentileFaces(value)[i] : value
        const face = faces.get(number)
        if (!face) return false
        die.quaternion.copy(launch).slerp(face, 1 - (1 - t) ** 3)
        die.quaternion.premultiply(turn.setFromAxisAngle(axis, direction * Math.sin(4 * Math.PI * t) * (1 - t) ** 2 * .42))
      }
      const phase = t < .6 ? t / .6 : (t - .6) / .4
      const lift = phase * (1 - phase) * (t < .6 ? 1 : .34) * (rolling ? .68 : .36)
      const x = pair ? -direction * .74 : 0
      die.position.set(x - (rolling ? (pair ? .31 : .5) * (1 - t) ** 2 : 0), lift, lift * .35)
    }
    if (!rolling && t === 1) wasRolling = false
    renderer.render(scene, camera)
    return true
  }
}
