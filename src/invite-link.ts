/** Оба значения нужны для входа. Код комнаты сам по себе ничего не даёт. */
export function readInvitation(url: URL) {
  const room = url.searchParams.get('room')?.trim().toUpperCase()
  const token = new URLSearchParams(url.hash.slice(1)).get('invite')?.trim()
  return room && token ? { room, token } : null
}

export function readRecovery(url: URL) {
  const fragment = new URLSearchParams(url.hash.slice(1))
  if (!fragment.has('return')) return null
  const room = url.searchParams.get('room')?.trim().toUpperCase() ?? ''
  const token = fragment.get('return') ?? ''
  const valid = /^[A-Z0-9-]{3,24}$/.test(room) && /^[A-Za-z0-9_-]{43}$/.test(token)
    && fragment.size === 1 && url.searchParams.getAll('room').length === 1
  return valid ? { room, token } : { room: '', token: '' }
}

export function recoveryLink(origin: string, code: string, token: string) {
  return `${origin}?room=${encodeURIComponent(code)}#return=${encodeURIComponent(token)}`
}

function ipv4(host: string) {
  const parts = host.split('.').map(Number)
  return parts.length === 4 && parts.every(part => Number.isInteger(part) && part >= 0 && part <= 255) ? parts : []
}

export function isLoopback(hostname: string) {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '')
  return host === 'localhost' || host.endsWith('.localhost') || host === '::1' || ipv4(host)[0] === 127
}

/** Адрес, который открывается только на этой машине или в домашней сети. */
export function isLocalHost(hostname: string) {
  if (isLoopback(hostname) || hostname === '0.0.0.0') return true
  const [a, b] = ipv4(hostname)
  return a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31) || (a === 169 && b === 254)
}

/** Адрес игры для друзей из того, что вставил ведущий: только схема и узел; непригодное — `null`. */
export function publicOriginFrom(text: string): string | null {
  const trimmed = text.trim()
  if (!trimmed) return null
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`)
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null
    if (!url.hostname.includes('.') || isLocalHost(url.hostname)) return null
    return url.origin
  } catch {
    return null
  }
}

/** Секрет приглашения идёт во фрагменте: он не уходит на сервер с запросом страницы. */
export function inviteLink(origin: string, code: string, token: string) {
  return `${origin}?room=${encodeURIComponent(code)}#invite=${encodeURIComponent(token)}`
}
