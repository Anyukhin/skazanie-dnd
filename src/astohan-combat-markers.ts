import * as THREE from 'three'
import conditionEffects from '../rust/data/condition-effects.json'
import { conditionIconAssetId, conditionPresentation } from './tactical-ui'

type ProjectedCondition = string | { id: string }

const BADGE_PIXELS = 64
const BADGE_SIZE = .36
const VISIBLE_CONDITIONS = 3
// Для двух длинных подписей резервируем по три ячейки вместо одной.
const BADGE_SLOTS = VISIBLE_CONDITIONS + 1 + 4
const badgeWidth = (id: string) => id === 'unconscious' || id === 'prone' ? 3 : 1
const PRIORITY = ['concentration', 'stunned', 'poisoned', 'dead', 'unconscious', 'paralyzed', 'petrified', 'incapacitated']
const COLORS: Readonly<Record<string, string>> = {
  concentration: '#85e3ff',
  stunned: '#ffcc69',
  poisoned: '#b5ed78',
}
const SHORT_LABELS: Readonly<Record<string, string>> = {
  dead: '×',
  unconscious: 'Без сознания',
  deafened: 'ГЛ',
  exhaustion: 'ИС',
  hasted: 'СК',
  slowed: 'ЗМ',
  shielded: 'ЩТ',
  surprised: '!?',
}

function projectedMarkerIds(conditions: readonly ProjectedCondition[], concentrated: boolean) {
  const ids = new Set<string>()
  if (concentrated) ids.add('concentration')
  for (const condition of conditions) {
    const rawId = typeof condition === 'string' ? condition : condition?.id
    if (typeof rawId !== 'string') continue
    const normalized = rawId.trim().toLowerCase()
    const id = normalized.startsWith('weapon-coated:') ? 'weapon-coated' : normalized
    if (id === 'concentration') continue
    if (Object.hasOwn(conditionEffects, id) || (!id.includes(':') && conditionIconAssetId(id))) ids.add(id)
  }
  const first = PRIORITY.filter((id) => ids.delete(id))
  return [...first, ...[...ids].sort()]
}

function badgeText(id: string) {
  const exhaustion = /^exhaustion:([1-6])$/u.exec(id)
  if (exhaustion) return 'И' + exhaustion[1]
  if (id === 'prone') return conditionPresentation(id).label
  if (Object.hasOwn(SHORT_LABELS, id)) return SHORT_LABELS[id]
  const word = /\p{Script=Cyrillic}+/u.exec(conditionPresentation(id).label)?.[0]
  return word?.slice(0, 2).toUpperCase() ?? '◆'
}

function drawBadge(context: CanvasRenderingContext2D, index: number, id: string, extra = 0) {
  const accent = COLORS[id] ?? '#e7ddc3'
  context.save()
  context.translate(index * BADGE_PIXELS, 0)
  context.beginPath()
  const width = badgeWidth(id) * BADGE_PIXELS
  context.roundRect(3, 3, width - 6, 58, 11)
  context.fillStyle = '#12151f'
  context.fill()
  context.strokeStyle = accent
  context.lineWidth = 3
  context.stroke()

  context.beginPath()
  context.fillStyle = accent
  switch (id) {
    case 'stunned':
      // Искры над головой.
      for (const [x, y, radius] of [[24, 36, 14], [43, 23, 9]]) {
        context.moveTo(x, y - radius)
        context.lineTo(x + 4, y - 4)
        context.lineTo(x + radius, y)
        context.lineTo(x + 4, y + 4)
        context.lineTo(x, y + radius)
        context.lineTo(x - 4, y + 4)
        context.lineTo(x - radius, y)
        context.lineTo(x - 4, y - 4)
        context.closePath()
      }
      context.fill()
      break
    case 'poisoned':
      // Капля яда с пузырьком внутри.
      context.moveTo(32, 12)
      context.bezierCurveTo(27, 22, 18, 30, 18, 38)
      context.bezierCurveTo(18, 55, 46, 55, 46, 38)
      context.bezierCurveTo(46, 30, 37, 22, 32, 12)
      context.fill()
      context.beginPath()
      context.arc(28, 39, 4, 0, Math.PI * 2)
      context.fillStyle = '#23301c'
      context.fill()
      break
    case 'concentration':
      // Зрачок в миндалевидной рамке.
      context.moveTo(11, 32)
      context.quadraticCurveTo(32, 9, 53, 32)
      context.quadraticCurveTo(32, 55, 11, 32)
      context.closePath()
      context.lineWidth = 4
      context.stroke()
      context.beginPath()
      context.arc(32, 32, 7, 0, Math.PI * 2)
      context.fill()
      break
    default:
      context.font = badgeWidth(id) > 1 ? '600 23px system-ui' : '700 31px system-ui'
      context.textAlign = 'center'
      context.textBaseline = 'middle'
      context.fillText(extra > 0 ? '+' + extra : badgeText(id), width / 2, 32, width - 15)
  }
  context.restore()
}

export function createCombatMarker() {
  const material = new THREE.SpriteMaterial({ depthWrite: false, toneMapped: false, transparent: true })
  const object = new THREE.Sprite(material)
  object.visible = false
  let drawing: { context: CanvasRenderingContext2D; texture: THREE.CanvasTexture } | undefined
  let key = ''
  let disposed = false

  return {
    object,
    update(conditions: readonly ProjectedCondition[] = [], concentrated = false, height = 1) {
      if (disposed) return
      object.position.y = height
      const ids = projectedMarkerIds(conditions, concentrated)
      const nextKey = ids.join('|')
      if (key === nextKey) return
      if (ids.length === 0) {
        key = nextKey
        object.visible = false
        return
      }
      if (!drawing) {
        const canvas = document.createElement('canvas')
        canvas.width = BADGE_PIXELS * BADGE_SLOTS
        canvas.height = BADGE_PIXELS
        const context = canvas.getContext('2d')
        if (!context) return
        const texture = new THREE.CanvasTexture(canvas)
        texture.colorSpace = THREE.SRGBColorSpace
        texture.minFilter = THREE.LinearFilter
        texture.generateMipmaps = false
        drawing = { context, texture }
        material.map = texture
        material.needsUpdate = true
      }

      key = nextKey
      const shown = ids.slice(0, VISIBLE_CONDITIONS)
      const extra = ids.length - shown.length
      let count = 0
      const { context, texture } = drawing
      context.clearRect(0, 0, context.canvas.width, context.canvas.height)
      for (const id of shown) {
        drawBadge(context, count, id)
        count += badgeWidth(id)
      }
      if (extra > 0) drawBadge(context, count++, '', extra)
      texture.repeat.x = count / BADGE_SLOTS
      texture.needsUpdate = true
      object.scale.set(count * BADGE_SIZE, BADGE_SIZE, 1)
      object.visible = true
    },
    dispose() {
      if (disposed) return
      disposed = true
      drawing?.texture.dispose()
      drawing = undefined
      material.map = null
      material.dispose()
      object.removeFromParent()
      object.visible = false
    },
  }
}
