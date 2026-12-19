import type { Group } from 'three'
import type { Prop } from './interiors-layout'
import type { CityErrand } from '../../src/types'
import type { partyLink } from './party-link'

// Пробный помол в мастерской. Зерно принадлежит мельнице, инвентарь героя
// и заказы отряда здесь не меняются.
export function millDrive() {
  let turns = 0, progress = 0
  let phase: 'idle' | 'running' | 'paused' | 'ready' = 'idle'
  const percent = () => Math.floor(progress * 100) + '%'
  return {
    get action() {
      if (phase === 'idle') return 'Подать зерно'
      if (phase === 'ready') return 'Повторить помол · Мука готова'
      return (phase === 'running' ? 'Остановить' : 'Продолжить') + ' · Помол ' + percent()
    },
    feed(mode?: 'toggle') {
      if (phase === 'running') {
        if (mode !== 'toggle') return 'Жернов ещё мелет. Смолото ' + percent() + '.'
        phase = 'paused'
        return 'Жернов остановлен. Смолото ' + percent() + '.'
      }
      if (phase === 'paused') {
        phase = 'running'
        return 'Жернов снова вращается. Смолото ' + percent() + '.'
      }
      phase = 'running'
      progress = 0
      return 'Зерно пошло. Следите за меркой под жёлобом.'
    },
    advance(dt: number, gust: number) {
      const wind = dt * (.35 + .25 * gust)
      // Муфта отключает только бегун. Лопасти по-прежнему ловят ветер.
      if (phase === 'running') {
        turns += Math.min(wind, (1 - progress) * 2.8)
        progress = Math.min(1, progress + wind / 2.8)
        if (progress === 1) phase = 'ready'
      }
      return { wind, angle: -turns * 6, progress, phase }
    },
  }
}

const drive = millDrive()
export const startMilling = drive.feed
export const breadOrder = 'mill-bread'
type MillLink = Pick<ReturnType<typeof partyLink>, 'errands' | 'advance'>

function grindChoice(order?: CityErrand) {
  if (order && !order.done && order.resident_id) return order.choices.find(c => c.id === 'grind')
}

export function stoneAction(link: MillLink) {
  const order = link.errands()[breadOrder]
  return grindChoice(order)?.label ?? ('Проба · ' + drive.action)
}

export async function useMill(link: MillLink) {
  const order = link.errands()[breadOrder]
  const choice = grindChoice(order)
  if (choice) {
    const reply = await link.advance(breadOrder, order.resident_id, choice.id)
    startMilling()
    return reply
  }
  const result = startMilling('toggle')
  return 'Пробный помол. ' + result + (order && !order.done ? ' ' + order.hint : '')
}

export function breadHint(order: CityErrand) {
  const goods = order.goods
  const cargo = goods?.grain ? 'Зерно' : goods?.flour ? 'Мука' : goods?.bread ? 'Хлеб' : ''
  return (cargo ? cargo + ' у отряда. ' : '') + order.hint
}
const x = -2.4, z = -2.23

export function furnishMill(props: Prop[]) {
  const stone = props.find(p => p.key === 'detail_millstone')!
  stone.x = x
  stone.z = z
  stone.info = { mill: true, name: 'Жернов', get action() { return drive.action }, text: 'В бороздках набилась мука. На камне остался отпечаток детской ладони.' }
  const bin = props.find(p => p.key === 'detail_flour_bin')!
  bin.info = { name: 'Мучной ларь', action: 'Осмотреть', text: 'На мерке вырезаны два скрещённых весла. Под крышкой записка Герда. «Зерно для переправы берите у меня. Как смелете, несите муку Феме в „Жернова и вёсла“».' }
  props.push(
    { key:'sk_bread_loaf', x:1.55, z:.46, y:1, w:.48, h:.19, d:.25, turn:0 },
    { key:'book_5', x:2.86, z:.54, y:1, w:.32, h:.08, d:.42, turn:1,
      info:{ name:'Накладная Хольта', action:'Читать', text:'Для «Жерновов и вёсел» смолоть рожь мелко. Мешки перевязать синим шнуром, чтобы на пристани не спутали с пшеницей.' } },
  )
}

function mountMill(model: Group) {
  model.position.set(x, 0, z)
  model.scale.setScalar(.97)
  const part = (name: string) => model.getObjectByName(name)!
  const runner = part('MillRunner'), flour = part('MillFlour'), grain = part('MillGrain')
  const fall = part('MillFall'), stream = part('MillStream')
  const heap = part('MillHeap')
  return ({ angle, progress, phase }: ReturnType<typeof drive.advance>, near: boolean) => {
    model.visible = near
    if (near) {
      runner.rotation.y = angle
      grain.visible = phase !== 'idle' && progress < .85
      fall.visible = grain.visible && phase === 'running'
      grain.position.y = -.28 * progress
      grain.scale.x = grain.scale.z = 1 - .52 * progress
      fall.position.y = -.095 * (progress * 54 % 1)
      stream.visible = phase === 'running' && progress > .085
      stream.position.y = -.045 * (progress * 63 % 1)
      flour.visible = progress > .085
      heap.visible = flour.visible && phase !== 'ready'
      flour.scale.y = .12 + .88 * progress
    }
  }
}

// Загружаем крупный план по пути к мельнице. Для дальних видов хватает
// лопастей. Скорость бегуна и время помола зависят от того же порыва.
export function millMechanism(root: Group, load: () => Promise<Group>) {
  let pending = false, draw: ReturnType<typeof mountMill> | undefined
  return (dt: number, gust: number, distanceSquared: number) => {
    if (!pending && distanceSquared < 25 ** 2) {
      pending = true
      void load().then(model => {
        model.visible = false
        draw = mountMill(model)
        root.add(model)
      }).catch(console.error)
    }
    const frame = drive.advance(dt, gust)
    draw?.(frame, distanceSquared < 14 ** 2)
    return frame.wind
  }
}
