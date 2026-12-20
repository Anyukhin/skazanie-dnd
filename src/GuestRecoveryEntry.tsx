import { useEffect, useRef, useState } from 'react'
import { LockKeyhole } from 'lucide-react'

type Preview = { name: string; number: number; expiresAt: number }

export function GuestRecoveryEntry({ invitation, signedIn, onAccept, onClose }: {
  invitation: { room: string; token: string }
  signedIn: boolean
  onAccept: () => Promise<void>
  onClose: () => void
}) {
  const { room, token } = invitation
  const [preview, setPreview] = useState<Preview | null>(null)
  const [error, setError] = useState(signedIn
    ? 'Здесь уже вошли в игру. Чтобы вернуть гостя, откройте ссылку в другом профиле браузера.'
    : !token ? 'Откройте полную ссылку от хозяина кампании.' : '')
  const [busy, setBusy] = useState(false)
  const pending = useRef<Promise<Preview> | null>(null)
  useEffect(() => {
    if (!token || signedIn) return
    let mounted = true
    pending.current ??= fetch(`/api/campaigns/${encodeURIComponent(room)}/guest-recovery/preview`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token }),
    }).then(async response => {
      const body = await response.json()
      if (!response.ok) throw new Error(body.error)
      return body
    })
    pending.current.then(info => { if (mounted) setPreview(info) }, reason => {
      if (mounted) setError(reason instanceof TypeError ? 'Связь прервалась. Откройте ссылку ещё раз.' : reason.message)
    })
    return () => { mounted = false }
  }, [room, token, signedIn])

  const accept = async () => {
    if (busy) return
    setBusy(true)
    try { await onAccept() }
    catch (reason) {
      setError(reason instanceof Error && !(reason instanceof TypeError) ? reason.message : 'Связь прервалась. Откройте игру заново.')
      setBusy(false)
    }
  }

  return <main className="guest-return-page">
    <h1>Возвращение за стол</h1>
    <section className="guest-return-panel">
      <aside><LockKeyhole size={60} aria-hidden="true" />
        <strong>{error ? 'Вход закрыт' : preview ? `Место №${preview.number}` : 'Проверяем ссылку'}</strong>
        {preview && !error && <span>{room}</span>}
      </aside>
      <article>
        <h2>Гостевой вход</h2>
        {error ? <p role="alert">{error}</p> : preview ? <>
          <p>Хозяин приглашает вас вернуться в игру под именем <strong>{preview.name}</strong>.</p>
          <p>После входа прежняя сессия завершится. Ссылка действует один раз до {new Date(preview.expiresAt).toLocaleTimeString('ru', { timeStyle: 'short' })}.</p>
        </> : <p role="status">Проверяем приглашение…</p>}
        <div className="guest-return-actions">
          {preview && !error && <button className="game-action is-primary" onClick={accept} disabled={busy}>{busy ? 'Входим…' : 'Принять приглашение'}</button>}
          <button className="game-action" onClick={onClose} disabled={busy}>{signedIn ? 'Продолжить игру' : 'К обычному входу'}</button>
        </div>
      </article>
    </section>
  </main>
}
