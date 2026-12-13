import { useLayoutEffect, useMemo } from 'react'
import { memoryTransportRequestInit } from './ai-client'
import { mistTraceVisible } from './spell-mist'
import { actorFootprintSize } from './tactical-ui'
import type { BoardAnimationActor } from './TacticalBoard'
import type { TacticalMap } from './types'

// Доска произносит строку в трёх клетках. Дальше только готовим запас,
// причём ровно для тех жителей, которых герой уже видит без стен и тумана.
function neighbors(map: TacticalMap, actors: BoardAnimationActor[], actorId: string) {
  const hero = actors.find(a => a.kind === 'hero' && a.id === actorId && !a.defeated)
  if (!hero) return []
  const distance = (a: BoardAnimationActor) => Math.hypot(a.x - hero.x, a.y - hero.y)
  return actors.filter(a => a.kind === 'neutral' && a.activity && !a.defeated && actorFootprintSize(a) === 1
    && distance(a) <= 12 && mistTraceVisible(map, a, hero)).sort((a, b) => distance(a) - distance(b))
}

export function createResidentLines(room: string, actorId: string) {
  const ready = new Map<string, string>()
  let visible = new Map<string, string>()
  let pending: { controller: AbortController; ids: Set<string> } | undefined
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

  function update(map: TacticalMap | null, actors: BoardAnimationActor[]) {
    const next = new Map((map ? neighbors(map, actors, actorId) : []).map(a => [a.id, a.activity!.kind + ':' + a.activity!.text]))
    for (const [id, kind] of visible) {
      if (next.get(id) === kind) continue
      ready.delete(id)
      // Даже если житель снова выйдет из тумана до ответа, старая строка уже не годится.
      pending?.ids.delete(id)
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

  return { take, update, stop: () => update(null, []) }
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
  return lines?.take
}
