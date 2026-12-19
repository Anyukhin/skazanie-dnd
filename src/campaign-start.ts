import type { CampaignAiSettings } from './types'

// «Сюжет» уже выставлен при создании мира. Лишний PATCH добавил бы в летопись ложную смену режима.
export async function confirmInitialMode(code: string, improvMode: CampaignAiSettings['improvMode'], request: typeof fetch) {
  if (improvMode === 'story') return true
  try {
    const response = await request(`/api/campaigns/${encodeURIComponent(code)}/settings`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ improvMode }),
    })
    return response.ok && (await response.json())?.settings?.improvMode === improvMode
  } catch {
    return false
  }
}
