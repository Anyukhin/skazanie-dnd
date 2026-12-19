import { useState } from 'react'
import { invitationTarget } from './entry-route'

export function TitleInvitation() {
  const [error, setError] = useState('')
  return <form className="title-invitation" onSubmit={event => {
    event.preventDefault()
    const value = String(new FormData(event.currentTarget).get('invitation')).trim()
    const result = invitationTarget(value, location.origin)
    if (result.href !== undefined) location.assign(result.href)
    else setError(result.error)
  }}>
    <input required name="invitation" aria-label="Ссылка-приглашение" placeholder="Ссылка-приглашение" autoComplete="off" spellCheck={false} onChange={() => setError('')} />
    <button className="game-action" type="submit">Войти</button>
    {error && <span role="alert">{error}</span>}
  </form>
}
