type Turn = [string, string]
type View = { signals: string[]; focus?: string }
const memoryKey = 'skazanie.walk.mittlayd.luna.v2'

export function createMillChat() {
  const turns = new Map<string, Turn[]>()
  try {
    const saved = JSON.parse(sessionStorage.getItem(memoryKey) ?? '{}')
    for (const [id, pairs] of Object.entries(saved)) {
      if (Array.isArray(pairs)) turns.set(id, pairs.filter(p => Array.isArray(p) && p.length === 2
        && p.every(v => typeof v === 'string')).slice(-4))
    }
  } catch { /* Память останется в текущей прогулке. */ }

  return {
    reset() {
      turns.clear()
      try { sessionStorage.removeItem(memoryKey) } catch { /* Хранилище недоступно. */ }
    },
    async ask(who: string, question: string, last: string, view: View, signal: AbortSignal) {
      const memory = turns.get(who) ?? []
      const response = await fetch('/api/mill-ai', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(22000)]),
        body: JSON.stringify({ who, question, last, history: memory, signals: view.signals, focus: view.focus }),
      })
      if (!response.ok) throw new Error(String(response.status))
      const { text, cost, corrected } = await response.json()
      if (signal.aborted || typeof text !== 'string' || !text.trim() || text.length > 600) throw new Error()
      memory.push([question, text])
      if (memory.length > 4) memory.shift()
      turns.set(who, memory)
      try { sessionStorage.setItem(memoryKey, JSON.stringify(Object.fromEntries(turns))) } catch { /* Только в памяти. */ }
      return { text, cost: typeof cost === 'number' ? cost : null, corrected }
    },
  }
}
