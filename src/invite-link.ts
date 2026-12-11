/**
 * Ссылка-приглашение. Ведущий обычно открывает игру у себя по `localhost`, а
 * друзья входят через туннель: ссылка от адреса страницы ведущего вела бы их
 * на их собственный компьютер. Для локального адреса окно приглашения просит
 * адрес, по которому игру видят друзья, и строит ссылку от него.
 */

/** Адрес, который открывается только на этой машине или в домашней сети. */
export function isLocalHost(hostname: string) {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '')
  if (host === 'localhost' || host.endsWith('.localhost') || host === '::1' || host === '0.0.0.0') return true
  const parts = host.split('.').map(Number)
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return false
  const [a, b] = parts
  return a === 127 || a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31) || (a === 169 && b === 254)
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
