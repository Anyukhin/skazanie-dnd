import { useLayoutEffect, useMemo } from 'react'
import { memoryTransportRequestInit } from './ai-client'
import { residentVisible, type ResidentScene } from './resident-conversation'
import { onAssignment } from './resident-route'
import { actorFootprintSize } from './tactical-ui'
import type { BoardAnimationActor } from './TacticalBoard'
import type { TacticalMap } from './types'

// Беседы видны до двенадцати клеток. Одиночные строки готовим заранее,
// но показываем при подходе героя на три клетки.
function neighbors(map: TacticalMap, actors: BoardAnimationActor[], actorId: string) {
  const hero = actors.find(a => a.kind === 'hero' && a.id === actorId && !a.defeated)
  if (!hero) return []
  const distance = (a: BoardAnimationActor) => Math.hypot(a.x - hero.x, a.y - hero.y)
  return actors.filter(a => a.kind === 'neutral' && a.activity && !onAssignment(a) && !a.defeated && actorFootprintSize(a) === 1
    && distance(a) <= 12 && residentVisible(map, a, hero)).sort((a, b) => distance(a) - distance(b))
}

export function createResidentLines(room: string, actorId: string) {
  const ready = new Map<string, string>()
  let visible = new Map<string, string>()
  let pending: { controller: AbortController; ids: Set<string> } | undefined
  let meeting: { controller: AbortController; ids: string[] } | undefined
  let sceneRetryAt = 0
  let exchange: { controller: AbortController; ids: string[] } | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let retryAt = 0
  let failures = 0

  function schedule() {
    if (timer !== undefined || pending || !visible.size || ready.size === visible.size) return
    timer = setTimeout(prepare, Math.max(1000, retryAt - Date.now()))
  }

  async function prepare() {
    timer = undefined
    // При уменьшенном движении и до первого кадра слой не произносит реплик.
    const active = document.querySelector('.board3d-resident-line[data-enabled="true"]')
    if (document.hidden || !active || document.querySelector('dialog[open], [role="dialog"][aria-modal="true"], [role="menu"], .neutral-token-menu, .board3d-view[open]')) {
      retryAt = Date.now() + 5000
      return schedule()
    }
    const ids = new Set([...visible.keys()].filter(id => !ready.has(id)).slice(0, 4))
    if (!ids.size) return
    const controller = new AbortController()
    pending = { controller, ids }
    let delay = 0
    let received = false
    try {
      const response = await fetch(`/api/rooms/${encodeURIComponent(room)}/ambient`, memoryTransportRequestInit({
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ actor_id: actorId, npc_ids: [...ids] }),
        // 180 с на холодный запуск, 90 с на генерацию и 15 с на передачу.
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(285_000)]),
      }))
      if (!response.ok) return
      const data = await response.json()
      if (controller.signal.aborted || !Array.isArray(data?.lines)) return
      if (Number.isFinite(data.retry_after_ms)) delay = data.retry_after_ms
      for (const line of data.lines) {
        if (!ids.has(line?.npc_id) || typeof line.text !== 'string' || !line.text.trim()) continue
        ready.set(line.npc_id, line.text.trim())
        received = true
      }
    } catch {
      // Сеть и модель необязательны. Местные строки доступны сразу.
    } finally {
      if (!controller.signal.aborted) {
        pending = undefined
        // Занятая очередь сама назначает короткую паузу. При сбое сети
        // увеличиваем задержку, пока не придёт ответ с указанием сервера.
        failures = received || delay > 0 ? 0 : Math.min(failures + 1, 4)
        retryAt = Date.now() + (delay > 0 ? Math.max(10_000, delay) : 20_000 * 2 ** failures)
        schedule()
      }
    }
  }

  // Парный ответ приходит целиком. Он не должен ждать загрузки модели
  // для одиночных фраз или попадать в их запас по отдельности.
  async function pair(first: string, second: string): Promise<[string, string] | undefined> {
    const ids = [first, second]
    if (exchange || first === second || !ids.every(id => visible.has(id))) return
    const controller = new AbortController()
    exchange = { controller, ids }
    try {
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(5000)])
      const response = await fetch(`/api/rooms/${encodeURIComponent(room)}/ambient`, memoryTransportRequestInit({
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ actor_id: actorId, npc_ids: ids, pair: true }), signal,
      }))
      if (!response.ok) return
      const { lines } = await response.json()
      if (signal.aborted || !Array.isArray(lines) || lines.length !== 2 ||
        !lines.every((line, i) => line?.npc_id === ids[i] && typeof line.text === 'string' && line.text.trim())) return
      return [lines[0].text.trim(), lines[1].text.trim()]
    } catch {
      // Прежний сервер или обрыв сети — продолжаем с одиночными репликами.
      return
    } finally {
      if (exchange?.controller === controller) exchange = undefined
    }
  }

  // Сервер отбирает только открытые обоим свидетелям события. Текст
  // из старого кадра нельзя показывать после возвращения на ту же карту.
  async function scene(ids: string[], cancel: AbortSignal): Promise<ResidentScene | undefined> {
    if (meeting || cancel.aborted || Date.now() < sceneRetryAt || ids.length < 2 || ids.length > 12 || !ids.every(id => visible.has(id))) return
    const controller = new AbortController()
    meeting = { controller, ids }
    const signal = AbortSignal.any([cancel, controller.signal, AbortSignal.timeout(5000)])
    try {
      const response = await fetch(`/api/rooms/${encodeURIComponent(room)}/ambient`, memoryTransportRequestInit({
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ actor_id: actorId, npc_ids: ids, social_scene: true }), signal,
      }))
      if (!response.ok) return
      const body = await response.json()
      if (signal.aborted) return
      if (Number.isFinite(body?.retry_after_ms) && body.retry_after_ms > 5000) {
        sceneRetryAt = Date.now() + Math.min(body.retry_after_ms, 60_000)
      }
      const data = body?.scene
      if (!data || !ids.includes(data.from) || !ids.includes(data.to) || data.from === data.to
        || !visible.has(data.from) || !visible.has(data.to) || typeof data.key !== 'string' || !/^[0-9a-f]{24}$/.test(data.key)
        || !['support', 'respect', 'dispute', 'greeting'].includes(data.kind)
        || !Array.isArray(data.lines) || data.lines.length !== 2
        || !data.lines.every((line: unknown) => typeof line === 'string' && line.trim() && line.length <= 160)) return
      return { key: data.key, from: data.from, to: data.to, kind: data.kind, lines: data.lines }
    } catch {
      return
    } finally {
      if (meeting?.controller === controller) meeting = undefined
    }
  }

  function update(map: TacticalMap | null, actors: BoardAnimationActor[]) {
    const next = new Map((map ? neighbors(map, actors, actorId) : []).map(a => [a.id, a.activity!.kind + ':' + a.activity!.text]))
    for (const [id, kind] of visible) {
      if (next.get(id) === kind) continue
      ready.delete(id)
      // Даже если житель снова выйдет из тумана до ответа, старая строка уже не годится.
      pending?.ids.delete(id)
      if (meeting?.ids.includes(id)) {
        meeting.controller.abort()
        meeting = undefined
      }
      if (exchange?.ids.includes(id)) {
        exchange.controller.abort()
        exchange = undefined
      }
    }
    visible = next
    if (pending && !pending.ids.size) {
      pending.controller.abort()
      pending = undefined
      retryAt = Date.now() + 20_000
    }
    if (!visible.size) {
      clearTimeout(timer)
      timer = undefined
    }
    schedule()
  }

  function take(id: string) {
    const text = ready.get(id)
    if (ready.delete(id)) schedule()
    return text
  }

  return { take, pair, scene, update, stop: () => update(null, []) }
}

export function useResidentLines(room: string, actorId: string, map: TacticalMap | null,
  actors: BoardAnimationActor[], enabled: boolean) {
  const lines = useMemo(() => enabled && room && actorId ? createResidentLines(room, actorId) : undefined,
    [room, actorId, map?.locationId, map?.levelIndex, map?.seed, enabled])
  useLayoutEffect(() => lines?.stop, [lines])
  useLayoutEffect(() => {
    if (!lines) return
    const update = () => lines.update(document.hidden ? null : map, actors)
    update()
    document.addEventListener('visibilitychange', update)
    return () => document.removeEventListener('visibilitychange', update)
  }, [lines, map, actors])
  return lines
}
