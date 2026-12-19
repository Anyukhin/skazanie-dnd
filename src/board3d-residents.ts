import * as T from 'three'
import type { TacticalBoardProps } from './TacticalBoard'
import type { ActorModel, ActorPose } from './actor-models'
import { councilFacing } from './astohan-council'
import { createResidentMotion } from './resident-motion'
import { createResidentConversation, createResidentMeetings, residentVisible, type Neighbor } from './resident-conversation'
import { createResidentRoutes, onAssignment } from './resident-route'
import { revealedAt } from './tactical-map-client'
import { actorFootprintSize } from './tactical-ui'

type View = { root: T.Group; model: ActorModel; height: number; restPose?: ActorPose; loading?: boolean }
type Screen = (p: T.Vector3) => { x: number; y: number; visible: boolean }

// Бытовые присказки не входят в летопись, не сообщают сведения о мире
// и не подменяют ответы собеседника. Одна строка на всех соседей.
const lines = new Map<string, string[]>([
  ['ares', ['Проходите к столу.', 'Кто видел гонца?', 'Дайте мне карту поближе.']],
  ['ivara', ['Слушаю вас.', 'Пора менять караул.', 'Стража, внимание.']],
  ['mira', ['Можно вас на минуту?', 'Тише, здесь хорошо слышно.', 'Надо успеть засветло.']],
  ['watch', ['Тише на повороте.', 'Погоди. Дай прислушаться…', 'Глаза бы на затылке…']],
  ['craft', ['Бережнее с инструментом.', 'Примерь ещё разок…', 'Вот так. Теперь ровнее.']],
  ['fish', ['Осторожно с леской.', 'Петля в петлю…', 'Ну и узелок.']],
  ['carry', ['Дай локти расправить.', 'Раз… взяли.', 'Покрепче бы ухватиться…']],
  ['cook', ['Есть будешь?', 'Ещё щепотку…', 'М-м. Дать бы настояться.']],
  ['study', ['Дай дочитать строку.', 'Где же остановились…', 'Ещё раз, с начала.']],
  ['tend', ['Бережно, листья мнутся.', 'Корешки отдельно…', 'И этот стебелёк…']],
  ['haunt', ['Слышишь?..', 'Тише…', 'Эхо… эхо…']],
  ['trade', ['Не сбей со счёта.', 'Раз, два… Ещё раз.', 'Проверю по порядку.']],
  ['pray', ['Помолчим немного.', 'Даруй терпение…', 'И ясность ума…']],
  ['idle', ['Слушаю.', 'Хм…', 'Так, на чём же я…']],
])

export function createResidentLayer(views: ReadonlyMap<string, View>) {
  const people = new Map<string, ReturnType<typeof createResidentMotion>>()
  const top = new T.Vector3()
  const neighbors = new Map<string, Neighbor>()
  const heads: Neighbor[] = []
  const conversation = createResidentConversation()
  const meetings = createResidentMeetings()
  const routes = createResidentRoutes()
  let speech: { id: string; text: string; until: number } | undefined
  let source: TacticalBoardProps['takeResidentLine']
  let next = 0, phrase = 0, speaker = 0
  let sceneKey = ''
  let readyAt: number | undefined
  let blocked = false, checkAt = 0

  function pause(hint: HTMLElement | null) {
    routes.clear()
    meetings.pause()
    conversation.reset()
    readyAt = undefined
    speech = undefined
    if (hint) {
      hint.textContent = ''
      hint.dataset.speaker = ''
      hint.dataset.action = hint.dataset.meeting = hint.dataset.kind = hint.dataset.mover = ''
      hint.dataset.enabled = 'false'
    }
  }

  function remove(id: string, changingActivity = false) {
    if (!changingActivity) routes.remove(id)
    if (meetings.pose(id)) meetings.pause()
    const motion = people.get(id)
    if (!motion) return
    motion.release()
    people.delete(id)
    if (speech?.id === id) { speech = undefined; next = 0 }
  }

  function frame(props: TacticalBoardProps, enabled: boolean, now: number, dt: number,
    screen: Screen, width: number, height: number, hint: HTMLElement | null) {
    const map = props.map
    let visible = false, moving = false
    neighbors.clear()
    heads.length = 0
    const actors = props.animationActors ?? []
    const hero = actors.find(a => a.id === props.focusActorId && a.kind === 'hero' && !a.defeated)
    const listener = hero && views.get(hero.id)
    const key = JSON.stringify([props.campaignId, props.focusActorId, map?.locationId, map?.levelIndex, map?.seed])
    if (key !== sceneKey || source !== props.takeResidentLine) {
      if (key !== sceneKey) routes.clear()
      meetings.pause(key !== sceneKey)
      sceneKey = key
      source = props.takeResidentLine
      speech = undefined
      conversation.reset(true)
      readyAt = undefined
      next = 0
    }
    if (typeof document !== 'undefined' && now >= checkAt) {
      blocked = !!document.querySelector('dialog[open], [role="dialog"][aria-modal="true"], [role="menu"], .neutral-token-menu, .board3d-view[open]')
      checkAt = now + .2
    }
    const quiet = !enabled || props.residentPaused || !map || !hint || !listener?.root.visible || props.talkingNpcId || props.walk?.combat
      || props.walk?.paused || props.suspended || props.passClickThroughAnimation || blocked
      || (typeof document !== 'undefined' && document.hidden)
    const events = new Map<string, NonNullable<ReturnType<typeof routes.update>>>()
    if (!map || !enabled || props.walk?.combat || props.suspended || props.passClickThroughAnimation) routes.clear()
    else for (const actor of actors) {
      if (actor.kind !== 'neutral') continue
      const view = views.get(actor.id)
      if (!actor.activity || actor.defeated || actor.seatId || !view?.root.visible || view.loading || view.restPose !== 'idle'
        || props.talkingNpcId === actor.id || !revealedAt(map, actor.x, actor.y) || actorFootprintSize(actor) !== 1) {
        routes.remove(actor.id)
        continue
      }
      const event = routes.update(map, actor, view.root.rotation.y, now)
      if (event) events.set(actor.id, event)
    }
    const pending = props.pendingGuardArrival
    if (pending && !props.suspended) {
      // Разговор в колонке ждёт фактического прибытия на доске. При входе
      // в готовую сцену или без анимации нечего доигрывать.
      const movingGuard = actors.some(a => a.guardCall?.key === pending.key && events.get(a.id)?.pose)
      if (!movingGuard) pending.onReady(pending.key)
    }
    const busy = events.size > 0
    if (busy) {
      speech = undefined
      conversation.reset()
      next = now + 3
    }
    meetings.begin(props, now, !!quiet || busy)
    let notice: { anchor: Neighbor; text: string; type: string } | undefined
    if (hint && hint.dataset.enabled !== String(!quiet)) hint.dataset.enabled = String(!quiet)
    if (quiet || (speech && speech.until < now)) speech = undefined
    // У группы собеседников очередное слово переходит к следующему видимому соседу.
    const first = speaker
    if (map) for (let i = 0; i < actors.length; i++) {
      const index = (i + first) % actors.length
      const actor = actors[index]
      if (actor.kind !== 'neutral') continue
      const view = views.get(actor.id)
      if (!view) continue
      const { root, model } = view
      let motion = people.get(actor.id)
      const eligible = enabled && !props.passClickThroughAnimation && !!actor.activity
        && !actor.defeated && view.restPose === 'idle' && root.visible && !view.loading
        && actorFootprintSize(actor) === 1 && revealedAt(map, actor.x, actor.y)
      const allowed = eligible && !actor.seatId
      const facing = allowed ? councilFacing(map, actor, false) : undefined
      const court = facing == null ? undefined
        : actor.id === 'astohan-ares' && actor.activity?.kind === 'study' ? 'ares'
        : actor.id === 'astohan-mira' && actor.activity?.kind === 'study' ? 'mira'
        : actor.id === 'astohan-ivara' && actor.activity?.kind === 'watch' ? 'ivara' : undefined
      if (motion && (motion.court !== court || !allowed || motion.model !== model || motion.kind !== actor.activity?.kind)) {
        remove(actor.id, allowed && motion.model === model)
        root.position.x = actor.x + .5
        root.position.z = actor.y + .5
        root.rotation.y = councilFacing(map, actor, false) ?? 0
        motion = undefined
        moving = true
      }
      if (!eligible) continue
      if (allowed && !motion) {
        motion = createResidentMotion(model, actor, facing ?? 0, court)
        people.set(actor.id, motion)
      }
      // Визуальный маршрут один на актёра. Второй, одиночный шаг рига не запускаем.
      motion?.move(actor, now, () => false)
      const event = events.get(actor.id)
      const talking = props.talkingNpcId === actor.id
      const distance = hero ? Math.hypot(hero.x - actor.x, hero.y - actor.y) : Infinity
      const heard = hero && listener?.root.visible && (talking || distance <= 12) && residentVisible(map, actor, hero)
      const nearby = heard && (talking || distance <= 3) ? hero : undefined
      const meeting = meetings.pose(actor.id)
      const call = actor.guardCall
      const partner = call && !event?.pose && actors.find(other => other.id !== actor.id
        && other.guardCall?.key === call.key && other.guardCall.role !== call.role
        && (call.arrived || other.guardCall.arrived) && !events.get(other.id)?.pose
        && views.get(other.id)?.root.visible && residentVisible(map, actor, other))
      const attention = partner ? { partner, speaking: false, elapsed: 0 } : conversation.attention(actor.id)
      const state = motion?.frame(now, dt, nearby, talking, attention, event?.pose ?? meeting)
      if (state) root.rotation.y = state.yaw
      if (state && (state.walking || root.position.x !== state.x + .5 || root.position.z !== state.y + .5)) {
        root.position.x = state.x + .5
        root.position.z = state.y + .5
        moving = true
      }
      top.copy(root.position)
      top.y += view.height * 1.08
      const p = screen(top)
      if (!p.visible || p.x < -32 || p.x > width + 32 || p.y < -height * .5 || p.y > height) continue
      visible = true
      if (quiet || !heard || (state?.walking && !meeting) || p.y < 38 || p.x < 32 || p.x > width - 32) continue
      const neighbor = { actor, yaw: root.rotation.y, x: p.x, y: p.y, greeting: state?.greeting }
      heads.push(neighbor)
      if (event?.text && (!notice || event.type === 'call' || (event.type === 'arrival' && notice.type === 'activity'))) {
        notice = { anchor: neighbor, text: event.text, type: event.type }
      }
      if (!event && !onAssignment(actor)) neighbors.set(actor.id, neighbor)
    }
    // Прогрев геометрии и поворот камеры могут идти дольше самого
    // запроса. Дождёмся устойчивого кадра с жителями перед выбором пары.
    if (quiet || !neighbors.size) {
      // Прерываем обмен, сохраняя срок до следующей беседы.
      conversation.reset()
      meetings.pause()
      readyAt = undefined
    } else readyAt ??= now + .8
    const ready = !busy && readyAt !== undefined && now >= readyAt
    const meeting = ready && props.askResidentScene ? meetings.frame(props, neighbors, now, !!speech || conversation.busy()) : undefined
    const performing = meeting && meeting.phase !== 'waiting'
    if (performing) {
      speech = undefined
      conversation.reset()
    }
    const pair = performing ? meeting : ready && map && props.askResidentPair
      ? conversation.frame(map, neighbors, props.askResidentPair, !meeting && !speech && now >= next) : undefined
    if (pair?.text) next = now + 7
    let anchor = notice?.anchor ?? pair?.speaker
    if (!busy && !pair && (!meeting || speech) && hero && ((!props.askResidentPair && !props.askResidentScene) || ready)) for (const neighbor of neighbors.values()) {
      const { actor } = neighbor
      if (Math.hypot(hero.x - actor.x, hero.y - actor.y) > 3) continue
      const choices = lines.get(people.get(actor.id)?.court ?? actor.activity!.kind)
      if (!speech && choices && now >= next) {
        const text = source?.(actor.id) ?? choices[neighbor.greeting ? 0 : 1 + phrase++ % 2]
        speech = { id: actor.id, text, until: now + Math.min(6, Math.max(2.6, text.length / 16)) }
        speaker = actors.indexOf(actor) + 1
        next = now + 11
      }
      if (speech?.id === actor.id) { anchor = neighbor; break }
    }
    if (!anchor) speech = undefined
    if (hint) {
      const phase = meeting?.phase ?? ''
      if (hint.dataset.meeting !== phase) hint.dataset.meeting = phase
      if (hint.dataset.kind !== (meeting?.kind ?? '')) hint.dataset.kind = meeting?.kind ?? ''
      if (hint.dataset.mover !== (meeting?.mover ?? '')) hint.dataset.mover = meeting?.mover ?? ''
      const action = notice?.type ?? (busy ? 'route' : '')
      if (hint.dataset.action !== action) hint.dataset.action = action
      const line = notice?.text ?? pair?.text ?? speech?.text ?? ''
      const name = notice?.type === 'activity' ? '' : (notice?.anchor ?? pair?.speaker)?.actor.label ?? ''
      if (hint.dataset.speaker !== name) hint.dataset.speaker = name
      if (hint.textContent !== line) hint.textContent = line
      if (anchor) {
        const margin = Math.min(148, width * .45)
        const x = Math.max(margin, Math.min(width - margin, anchor.x))
        // На общем плане над головой говорящего часто стоит другой житель
        // или сам герой. Оставляем видимыми лица и выбор клеток.
        let y = anchor.y
        const clear = (p: { x: number; y: number }) => {
          if (Math.abs(x - p.x) < margin && anchor.y - p.y < 105) y = Math.min(y, p.y)
        }
        // Зовущий и страж временно исключены из фоновых бесед, но их лица остаются на экране.
        for (const other of heads) clear(other)
        if (listener) {
          top.copy(listener.root.position)
          top.y += listener.height * 1.08
          const point = screen(top)
          if (point.visible) clear(point)
        }
        hint.style.left = x + 'px'
        // Верхнюю полосу занимает заголовок текущего задания.
        hint.style.top = Math.max((hint.offsetHeight ?? 0) + 54, y - 8) + 'px'
      }
    }
    return { visible, moving }
  }
  return { frame, remove, pause }
}
