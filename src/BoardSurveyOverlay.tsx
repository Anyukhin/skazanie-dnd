import { useEffect, useRef, useState } from 'react'
import { surveyCell, type BoardSurvey } from './board-survey'
import { PARTY_PING_TTL_MS, sendPartyPing, subscribePartyPings } from './party-ping'
import { revealedAt } from './tactical-map-client'
import type { TacticalMap } from './types'

type Point = { x: number; y: number }

export function useBoardSurvey(map: TacticalMap | null, campaignId: string | undefined, survey?: BoardSurvey) {
  const hovered = useRef<Point | null>(null)
  const held = useRef(false)
  const [point, setPoint] = useState<Point | null>(null)
  const [signal, setSignal] = useState<(Point & { locationId: string }) | null>(null)
  const locationId = survey?.party?.locationId
  const enabled = !!survey
  useEffect(() => {
    if (!enabled) return
    const release = () => { held.current = false; setPoint(null) }
    const down = (event: KeyboardEvent) => {
      if (event.key !== 'Shift' || event.repeat || event.defaultPrevented || event.isComposing
        || document.activeElement?.closest('input, textarea, select, [contenteditable=true], [role=textbox]')
        || document.querySelector('dialog[open], [role=dialog][aria-modal=true]')) return
      held.current = true
      setPoint(hovered.current)
    }
    const up = (event: KeyboardEvent) => { if (!event.shiftKey) release() }
    const abort = new AbortController()
    const options = { signal: abort.signal }
    window.addEventListener('keydown', down, options)
    window.addEventListener('keyup', up, options)
    window.addEventListener('blur', release, options)
    document.addEventListener('visibilitychange', release, options)
    return () => { abort.abort(); release(); hovered.current = null }
  }, [enabled, map?.locationId, map?.levelIndex])

  useEffect(() => {
    setSignal(null)
    if (!campaignId || !locationId) return
    let timer: number | undefined
    const unsubscribe = subscribePartyPings(campaignId, ping => {
      if (ping.space !== 'tactical' || ping.locationId !== locationId) return
      setSignal(ping)
      window.clearTimeout(timer)
      timer = window.setTimeout(() => setSignal(null), PARTY_PING_TTL_MS)
    })
    return () => { unsubscribe(); window.clearTimeout(timer) }
  }, [campaignId, locationId, map?.levelIndex])

  function hover(next: Point | null) {
    hovered.current = next
    if (held.current) setPoint(next)
  }
  function send(target: Point | null) {
    if (!campaignId || !survey?.party || !map || !target || !revealedAt(map, target.x, target.y)) return
    // Отметка приходит по SSE после серверной проверки линии обзора.
    void sendPartyPing(campaignId, survey.party.actorId, {
      space: 'tactical', locationId: survey.party.locationId, x: target.x, y: target.y,
    }).catch(() => { /* Недоступная точка остаётся без сигнала. */ })
  }
  const hint = point && map && survey && surveyCell(map, point, survey)
  const ping = signal && signal.locationId === locationId && map && revealedAt(map, signal.x, signal.y) ? signal : null
  return {
    hover, send, ping,
    hint: hint && <span role="status" style={{ position: 'absolute', top: '12%', left: '50%', transform: 'translateX(-50%)',
      zIndex: 30, pointerEvents: 'none', padding: '6px 12px', border: '1px solid #c29b55', background: '#171410ee',
      color: '#fff0cc', textAlign: 'center', fontSize: 14 }}>{hint}</span>,
  }
}

export function PartyMarker() {
  return <svg width="48" height="48" viewBox="0 0 48 48" role="img" aria-label="Сигнал отряда"
    style={{ display: 'block', overflow: 'visible', filter: 'drop-shadow(0 1px 3px #100b04)' }} fill="none" stroke="#ffdb83" strokeWidth="2.5">
    <ellipse cx="24" cy="33" rx="18" ry="8" />
    <path d="M24 3 32 13 24 28 16 13Z" fill="#60401d" />
    <circle cx="24" cy="13" r="2" fill="#fff1bc" />
  </svg>
}
