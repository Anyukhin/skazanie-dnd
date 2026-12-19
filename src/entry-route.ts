import { inviteLink, readInvitation } from './invite-link'

/** Адресная ссылка открывает нужный экран без промежуточного меню. */
export function showTitleMenu(url: URL) {
  return url.pathname === '/' && !url.hash
    && [...url.searchParams].every(([key, value]) => key === 'setup' || (key === 'menu' && value === '1'))
}

/** Не смешиваем приглашение в кампанию, восстановление и вход в отдельный бой. */
export function labRoomCode(url: URL) {
  const params = url.searchParams
  if (url.pathname !== '/' || url.hash || params.has('room') || params.get('combatLab') !== '1'
    || params.get('sandbox') !== '1' || params.getAll('labRoom').length !== 1) return
  const code = params.get('labRoom') ?? ''
  return /^[a-fA-F0-9]{10}$/.test(code) ? code.toUpperCase() : undefined
}

export function labLink(code: string) {
  return '/?combatLab=1&sandbox=1' + (code ? '&labRoom=' + encodeURIComponent(code) : '')
}

/** Из вставленного адреса берём только тип приглашения и его параметры. */
export function invitationTarget(value: string, origin: string) {
  const url = URL.canParse(value) ? new URL(value) : null
  if (url && url.origin !== origin) return { error: 'Ссылка ведёт на другой сайт. Проверьте адрес у ведущего.' }
  if (url) {
    const lab = labRoomCode(url)
    if (lab) return { href: labLink(lab) }
    const invite = readInvitation(url)
    if (invite && new URLSearchParams(url.hash.slice(1)).size === 1) {
      return { href: inviteLink(origin, invite.room, invite.token) }
    }
  }
  return { error: 'Вставьте полную ссылку-приглашение.' }
}
