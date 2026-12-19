export const PARTY_PING_TTL_MS = 3000

export type PartyPing =
  | { space: 'world'; x: number; z: number; floor: 0 | 1 }
  | { space: 'tactical'; x: number; y: number; locationId: string }

type Listener = (ping: PartyPing) => void
const subscriptions = new Map<string, Set<Listener>>()

export function subscribePartyPings(campaignId: string, listener: Listener) {
  const key = campaignId.toUpperCase()
  const listeners = subscriptions.get(key) ?? new Set<Listener>()
  subscriptions.set(key, listeners)
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
    if (!listeners.size) subscriptions.delete(key)
  }
}

export function receivePartyPing(campaignId: string, data: string) {
  let ping: PartyPing
  try { ping = JSON.parse(data) } catch { return }
  if (!ping || !Number.isFinite(ping.x)) return
  if (ping.space === 'world') {
    if (!Number.isFinite(ping.z) || (ping.floor !== 0 && ping.floor !== 1)) return
  } else if (ping.space !== 'tactical' || !Number.isInteger(ping.x) || !Number.isInteger(ping.y)
    || typeof ping.locationId !== 'string' || !ping.locationId) return
  subscriptions.get(campaignId.toUpperCase())?.forEach(listener => listener(ping))
}

export async function sendPartyPing(campaignId: string, actorId: string, ping: PartyPing): Promise<void> {
  const response = await fetch(`/api/campaigns/${encodeURIComponent(campaignId)}/presence/ping`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ actor_id: actorId, ping }),
    signal: AbortSignal.timeout(PARTY_PING_TTL_MS),
  })
  if (!response.ok) throw new Error(response.status === 429 ? 'Подождите перед следующим сигналом' : 'Здесь нельзя поставить отметку')
}
