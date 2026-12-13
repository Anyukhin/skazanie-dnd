import { useEffect, useState } from 'react'
import { readInvitation } from './invite-link'
import { Dices, KeyRound, Mail, ShieldCheck, Sparkles, UserRound } from 'lucide-react'

export function AuthScreen({ loading, error, setupRequired, onLogin, onJoinGuest, onRegister, onSetupAdmin }: {
  loading: boolean
  error: string
  setupRequired: boolean
  onLogin: (email: string, password: string) => Promise<void>
  onJoinGuest: (nickname: string) => Promise<void>
  onRegister: (name: string, email: string, password: string) => Promise<void>
  onSetupAdmin: (name: string, email: string, password: string, setupToken: string) => Promise<void>
}) {
  const invited = !setupRequired && Boolean(readInvitation(new URL(location.href)))
  const [mode, setMode] = useState<'login' | 'register' | 'setup'>(setupRequired ? 'setup' : 'login')
  const [useAccount, setUseAccount] = useState(false)
  const [busy, setBusy] = useState(false)
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [setupToken, setSetupToken] = useState(() => new URLSearchParams(location.search).get('setup') ?? '')

  useEffect(() => { if (setupRequired) setMode('setup') }, [setupRequired])

  if (loading) {
    return <main className="auth-screen" aria-busy="true" aria-live="polite">
      <section className="auth-card">
        <p>Восстанавливаем игровую сессию…</p>
      </section>
    </main>
  }

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    setBusy(true)
    try {
      if (mode === 'login') await onLogin(email, password)
      else if (mode === 'register') await onRegister(name, email, password)
      else await onSetupAdmin(name, email, password, setupToken)
    } catch { /* Ошибка уже показана над формой. */ }
    finally { setBusy(false) }
  }

  return (
    <main className={invited ? "auth-screen auth-invited" : "auth-screen"}>
      <div className="auth-ambient auth-ambient-one" /><div className="auth-ambient auth-ambient-two" />
      <section className="auth-story">
        <div className="auth-logo"><i><Dices size={25} /></i><span>СКАЗАНИЕ</span></div>
        <div><span className="auth-eyebrow"><Sparkles size={13} />СОВМЕСТНОЕ ПРИКЛЮЧЕНИЕ</span><h1>У каждого героя<br />есть свой игрок.</h1><p>{invited ? 'Вас ждёт отряд. Выберите никнейм, а затем создайте героя и присоединяйтесь к друзьям.' : 'Войдите в аккаунт, чтобы продолжить историю именно своим персонажем — с его листом, инвентарём и решениями.'}</p></div>
        <small><ShieldCheck size={14} />{invited ? 'Чтобы вернуться к герою, откройте игру в этом же браузере.' : 'Пароль хранится только в виде защищённого хеша. Игровая сессия привязана к вашему браузеру.'}</small>
      </section>
      <section className="auth-card">
        {!invited && mode !== 'setup' && <div className="auth-tabs"><button className={mode === 'login' ? 'active' : ''} onClick={() => setMode('login')}>Войти</button><button className={mode === 'register' ? 'active' : ''} onClick={() => setMode('register')}>Создать аккаунт</button></div>}
        {invited && !useAccount ? <GuestForm onJoin={onJoinGuest} onUseAccount={() => setUseAccount(true)} /> : <form onSubmit={submit}>
          <span className="auth-form-eyebrow">{mode === 'login' ? 'ВОЗВРАЩЕНИЕ В КАМПАНИЮ' : mode === 'register' ? 'НОВЫЙ УЧАСТНИК' : 'ПЕРВОНАЧАЛЬНАЯ НАСТРОЙКА'}</span>
          <h2>{mode === 'login' ? 'С возвращением' : mode === 'register' ? 'Присоединиться к отряду' : 'Создать администратора'}</h2>
          <p>{mode === 'login' ? 'Ваши герои уже ждут продолжения.' : mode === 'register' ? 'После регистрации вы сможете создать кампанию и своего героя или войти по приглашению владельца.' : 'Это единственная учётная запись с полным доступом к миру, героям и игрокам.'}</p>
          {mode !== 'login' && <label><span>Имя</span><div><UserRound size={16} /><input value={name} onChange={(event) => setName(event.target.value)} required placeholder="Как к вам обращаться" /></div></label>}
          <label><span>Электронная почта</span><div><Mail size={16} /><input type="email" value={email} onChange={(event) => setEmail(event.target.value)} required placeholder="player@example.com" autoComplete="email" /></div></label>
          <label><span>Пароль</span><div><KeyRound size={16} /><input type="password" value={password} onChange={(event) => setPassword(event.target.value)} required minLength={10} placeholder="Минимум 10 символов" autoComplete={mode === 'login' ? 'current-password' : 'new-password'} /></div></label>
          {mode === 'setup' && <label><span>Код первоначальной настройки</span><div><ShieldCheck size={16} /><input value={setupToken} onChange={(event) => setSetupToken(event.target.value)} required placeholder="Код автоматически добавлен лаунчером" autoComplete="off" /></div><small>Код находится в `ADMIN_SETUP_TOKEN` файла `.env` и нужен только один раз.</small></label>}
          {error && <div className="auth-error">{error}</div>}
          <button className="auth-submit game-action is-primary" aria-busy={busy || loading} disabled={busy || loading}>{busy || loading ? 'Подождите…' : mode === 'login' ? 'Войти в игру' : mode === 'register' ? 'Создать аккаунт' : 'Создать администратора'}</button>
          {invited && <button className="auth-switch" type="button" disabled={busy} onClick={() => setUseAccount(false)}>Войти по никнейму</button>}
        </form>}
      </section>
    </main>
  )
}

function GuestForm({ onJoin, onUseAccount }: {
  onJoin: (nickname: string) => Promise<void>
  onUseAccount: () => void
}) {
  const [nickname, setNickname] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (busy) return
    if (!nickname.trim()) {
      setError('Введите никнейм.')
      return
    }
    setBusy(true)
    setError('')
    try {
      await onJoin(nickname)
    } catch (reason) {
      setError(reason instanceof Error && !(reason instanceof TypeError)
        ? reason.message : 'Не удалось связаться с игрой. Попробуйте ещё раз.')
    } finally {
      setBusy(false)
    }
  }

  return <form onSubmit={submit} noValidate>
    <h2>Приглашение в отряд</h2>
    <p>Под этим именем вас увидят другие игроки.</p>
    <label>
      <span>Никнейм</span>
      <div>
        <UserRound size={16} />
        <input autoFocus required autoComplete="nickname" maxLength={60} value={nickname}
          placeholder="Как к вам обращаться" readOnly={busy}
          onChange={(event) => { setNickname(event.target.value); setError('') }} />
      </div>
    </label>
    {error && <div role="alert" className="auth-error">{error}</div>}
    <button className="auth-submit game-action is-primary" aria-busy={busy} disabled={busy}>{busy ? 'Входим…' : 'Войти в игру'}</button>
    <button className="auth-switch" type="button" disabled={busy} onClick={onUseAccount}>Войти в свой аккаунт</button>
  </form>
}
