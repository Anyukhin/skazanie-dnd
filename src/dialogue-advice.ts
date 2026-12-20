export type AdviceRequest = {
  id: string
  actor_id: string
  helper_id: string
  npc_id: string
  expires_in_ms: number
  option_ids: string[]
  option_id: string | null
}

type Command =
  | { action: 'dialogue' }
  | { action: 'ask'; npc_id: string; helper_id: string }
  | { action: 'suggest'; id: string; option_id: string | null }
  | { action: 'dismiss'; id: string }

export async function coordinate(campaign: string, actor: string, command: Command): Promise<AdviceRequest[]> {
  const response = await fetch('/api/campaigns/' + encodeURIComponent(campaign) + '/presence/coordination', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ actor_id: actor, ...command, request_id: command.action === 'dialogue' ? undefined : crypto.randomUUID() }),
    signal: AbortSignal.timeout(6000),
  })
  if (!response.ok) throw new Error('Совет недоступен')
  const { requests } = await response.json() as { requests: AdviceRequest[] }
  return requests.filter(r => r.expires_in_ms > 0 && (r.helper_id === actor || r.actor_id === actor))
}

export type Answer = { id: string; label: string }
export const streetAnswers = [
  { id: 'world-intro', label: 'Как вас зовут?' },
  { id: 'world-thanks', label: 'Спасибо за помощь.' },
]

// Сервер присылает только идентификаторы. Текст берём из собственной проекции.
export function sharedAnswers(request: AdviceRequest, options: readonly Answer[]) {
  return options.filter(o => request.option_ids.includes(o.id))
    .map(({ id, label }) => ({ id, label }))
}
