import { MathUtils, Mesh, Object3D, SkinnedMesh } from 'three'

export type DialogueTone = 'angry' | 'wary' | 'warm' | 'neutral' | 'sad'

const tones = new Map<string, DialogueTone>([
  ['angry', 'angry'], ['hostile', 'angry'], ['furious', 'angry'],
  ['guarded', 'wary'], ['wary', 'wary'], ['panicked', 'wary'], ['unfriendly', 'wary'],
  ['warm', 'warm'], ['friendly', 'warm'], ['trusted', 'warm'],
  ['sad', 'sad'], ['grieving', 'sad'],
])

// Отношение задаёт сервер. При нейтральном отношении ищем прежде всего
// собственную реакцию говорящего, а не упомянутую им опасность или чужую речь.
function words(text: string) {
  return text.toLowerCase().replaceAll('ё', 'е').replace(/«[^»]*»|“[^”]*”|"[^"]*"/gu, ' ')
    .replace(/[^а-яa-z]+/gu, ' ').trim()
}

export function inferTone(reply: string, playerLine = '', stance = ''): DialogueTone {
  const known = tones.get(stance.trim().toLowerCase())
  if (known) return known
  const line = words(reply)
  const phrases = reply.replace(/«[^»]*»|“[^”]*”|"[^"]*"/gu, ' ').split(/[.!?…;]+/u).map(words)
  if (phrases.some(part => /^(?:я в ярости|я зол|я зла|с меня хватит|как ты смеешь|да как ты смеешь|прочь с глаз|убирайся|пошел вон|пошла вон|вон отсюда|не смей мне угрожать)(?: |$)/u.test(part))) return 'angry'
  if (phrases.some(part => /^(?:мне (?:очень |так )?жаль|мне горько|мне грустно|я скорблю|я потеряла? (?:сына|дочь|друга|семью)|соболезную|мои соболезнования|сердце болит)(?: |$)/u.test(part))) return 'sad'
  if (phrases.some(part => /^(?:я (?:тебе |вам )?не (?:доверяю|верю)|держись подальше|не подходи|не подходите|мне страшно|я боюсь|с чего мне (?:тебе |вам )?верить|кто тебя послал|руки на виду|без глупостей)(?: |$)/u.test(part))) return 'wary'
  if (/^(?:спасибо|благодарю|добро пожаловать|как же я рад[а]?|рад[а]? (?:тебя|вас|видеть|снова)|приятно познакомиться|отличная работа|ты меня выручил[а]?|друг мой)(?: |$)/u.test(line)) return 'warm'
  if (line && /^(?:я (?:тебя |вас )?(?:убью|зарежу)|отдавай (?:золото|кошелек)|руки вверх|кошелек или жизнь)(?: |$)/u.test(words(playerLine))) return 'wary'
  return 'neutral'
}

type Pose = { inner: number; outer: number; smile: number; squint: number; pitch: number; turn: number; tilt: number; lean: number }
const poses: Record<DialogueTone, Pose> = {
  neutral: { inner: 0, outer: 0, smile: 0, squint: 0, pitch: 0, turn: 0, tilt: 0, lean: 0 },
  angry: { inner: -.009, outer: .005, smile: -.48, squint: .3, pitch: .065, turn: -.025, tilt: -.023, lean: .064 },
  wary: { inner: .003, outer: -.003, smile: -.2, squint: .19, pitch: -.04, turn: .125, tilt: .047, lean: -.042 },
  warm: { inner: .003, outer: .005, smile: 1, squint: .14, pitch: -.025, turn: -.036, tilt: -.068, lean: .023 },
  sad: { inner: .009, outer: -.006, smile: -.82, squint: .16, pitch: .133, turn: -.055, tilt: .063, lean: .034 },
}
type Frame = Pose & { blink: number; jaw: number }
type Layer = { apply: (frame: Frame) => void; reset: () => void; dispose?: () => void }

function joint(node: Object3D, pose: (node: Object3D, frame: Frame) => void): Layer {
  const original = node.quaternion.clone()
  return {
    apply(frame) { original.copy(node.quaternion); pose(node, frame) },
    reset() { node.quaternion.copy(original) },
  }
}

// У Quaternius нет отдельных костей век и губ. Ограничиваем деформацию
// двумя проверенными топологиями и работаем в метрах до скиннинга.
function faceLayers(root: Object3D, layers: Layer[]) {
  const face = root.getObjectByName('Head_Face')
  const brows = root.getObjectByName('Head_Eyebrows')
  const eyes = root.getObjectByName('Head_Eyes')
  if (!(face instanceof SkinnedMesh && brows instanceof SkinnedMesh && eyes instanceof SkinnedMesh)) return
  const count = face.geometry.attributes.position.count
  const female = count === 1479
  if ((!female && count !== 1368) || brows.geometry.attributes.position.count !== (female ? 912 : 646)
    || eyes.geometry.attributes.position.count !== 556) return

  const eyeY = female ? 1.656 : 1.699
  const lipY = female ? 1.584 : 1.623
  const hasSpeech = 'modelKey' in root && root.modelKey === 'hero-male' && !!root.getObjectByName('Hair_Beard')
  for (const mesh of [face, brows, eyes]) {
    const source = mesh.geometry
    const copy = source.clone()
    mesh.geometry = copy
    const p = copy.getAttribute('position')
    const edits: Array<{ index: number; original: number; offset: (f: Frame) => number }> = []
    for (let index = 0; index < p.count; index++) {
      const x = p.getX(index), a = Math.abs(x), y = p.getY(index), z = p.getZ(index)
      const add = (offset: (f: Frame) => number) => edits.push({ index, original: y, offset })
      const side = MathUtils.smoothstep(a, .01, .061)
      if (mesh === brows) {
        add(f => MathUtils.lerp(f.inner, f.outer, side) + (x > 0 ? Math.max(f.turn, 0) * .056 : 0))
      } else if (mesh === eyes) {
        add(f => (eyeY - y) * Math.max(f.squint, f.blink * .95))
      } else if (z > .048 && a < .068) {
        const lid = Math.exp(-(((a - .034) / .021) ** 2 + ((y - eyeY) / .018) ** 2))
        const corner = Math.exp(-(((a - .024) / .014) ** 2 + ((y - lipY) / .014) ** 2))
        const jaw = hasSpeech ? 0 : (1 - MathUtils.smoothstep(y, lipY - .009, lipY + .002)) * (1 - MathUtils.smoothstep(a, .018, .06))
        if (lid + corner + jaw > .01) add(f =>
          (eyeY - y) * lid * Math.max(f.squint, f.blink) + .008 * corner * f.smile - .007 * jaw * f.jaw)
      }
    }
    layers.push({
      apply(f) {
        for (const e of edits) {
          e.original = p.getY(e.index)
          p.setY(e.index, e.original + e.offset(f))
        }
        p.needsUpdate = true
      },
      reset() {
        for (const e of edits) p.setY(e.index, e.original)
        p.needsUpdate = true
      },
      dispose() { mesh.geometry = source; copy.dispose() },
    })
  }
}

// Имена морфов ARKit и распространённых экспортов VRM.
function morph(name: string): ((f: Frame) => number) | undefined {
  switch (name.toLowerCase().replace(/[^a-z]/gu, '').replace(/(?:left|right)$/u, '')) {
    case 'mouthsmile': case 'happy': case 'joy': return f => Math.max(0, f.smile) * .68
    case 'mouthfrown': case 'sad': case 'sorrow': return f => Math.max(0, -f.smile) * .65
    case 'browdown': case 'angry': return f => Math.max(0, -f.inner * 80)
    case 'browinnerup': return f => Math.max(0, f.inner * 72)
    case 'browouterup': return f => Math.max(0, f.outer * 70)
    case 'eyeblink': case 'blink': return f => f.blink
    case 'eyesquint': return f => f.squint
    case 'jawopen': case 'visemeaa': return f => f.jaw * .45
  }
}

/** Создаётся до привязки kingSpeech. Перед обновлением микшера — reset(),
 * после базовой позы и речи — update(). Время в секундах. */
export function createExpression(root: Object3D) {
  const layers: Layer[] = []
  const head = root.getObjectByName('Head') ?? root.getObjectByName('head') ?? root.getObjectByName('rig-head')
  const chest = root.getObjectByName('spine_02') ?? root.getObjectByName('rig-torso') ?? root.getObjectByName('chest')
  if (head) layers.push(joint(head, (node, f) => {
    node.rotateX(f.pitch); node.rotateY(f.turn); node.rotateZ(f.tilt)
  }))
  if (chest || !head) layers.push(joint(chest ?? root, (node, f) => {
    node.rotateX(f.lean); node.rotateZ(f.tilt * .25)
  }))
  faceLayers(root, layers)
  root.traverse(node => {
    if (!(node instanceof Mesh)) return
    const values = node.morphTargetInfluences
    if (!values || !node.morphTargetDictionary) return
    for (const [name, index] of Object.entries(node.morphTargetDictionary)) {
      const weight = morph(name)
      if (!weight || index >= values.length) continue
      let original = values[index]
      layers.push({
        apply(f) { original = values[index]; values[index] = Math.max(original, weight(f)) },
        reset() { values[index] = original },
      })
    }
  })
  const frame: Frame = { ...poses.neutral, blink: 0, jaw: 0 }
  const axes = Object.keys(poses.neutral) as Array<keyof Pose>
  let time = 0, applied = false
  function reset() {
    if (!applied) return
    for (const layer of layers) layer.reset()
    applied = false
  }
  function update(dt: number, tone: DialogueTone = 'neutral', speaking: boolean | number = false, reducedMotion = false) {
    reset()
    const delta = MathUtils.clamp(dt, 0, .1)
    if (!reducedMotion) time += delta
    for (const key of axes) frame[key] = reducedMotion ? poses[tone][key] : MathUtils.damp(frame[key], poses[tone][key], 9, delta)
    const phase = (time + .16 * Math.sin(time * 1.7)) % 3.8
    frame.blink = reducedMotion ? 0 : 1 - MathUtils.smoothstep(Math.abs(phase - 2.45), .012, .094)
    frame.jaw = reducedMotion ? 0 : MathUtils.clamp(Number(speaking), 0, 1) * (.58 + .28 * Math.sin(time * 27) + .14 * Math.sin(time * 16))
    for (const layer of layers) layer.apply(frame)
    applied = true
  }
  return { update, reset, dispose() { reset(); for (const layer of layers) layer.dispose?.() } }
}
