import { useEffect, useState } from 'react'
import { readInvitation } from './invite-link'
import { invitationTarget, labRoomCode } from './entry-route'
import { Dices, KeyRound, Mail, ShieldCheck, Sparkles, UserRound } from 'lucide-react'

export function AuthScreen({ friendsMode, loading, error, setupRequired, onLogin, onJoinGuest, onRegister, onSetupAdmin }: {
  friendsMode: boolean | undefined
  loading: boolean
  error: string
  setupRequired: boolean
  onLogin: (email: string, password: string) => Promise<void>
  onJoinGuest: (nickname: string) => Promise<void>
  onRegister: (name: string, email: string, password: string) => Promise<void>
  onSetupAdmin: (name: string, email: string, password: string, setupToken: string) => Promise<void>
}) {
  const url = new URL(location.href)
  const labInvite = Boolean(friendsMode && labRoomCode(url))
  const invited = labInvite || ((friendsMode || !setupRequired) && Boolean(readInvitation(url)))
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

  if (friendsMode === undefined) {
    return <main className="auth-screen">
      <section className="auth-card">
        <div>
          <p role="alert">{error}</p>
          <button className="auth-submit game-action is-primary" onClick={() => location.reload()}>Проверить сеанс</button>
        </div>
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
    <main className={invited || friendsMode ? "auth-screen auth-invited" : "auth-screen"}>
      <div className="auth-ambient auth-ambient-one" /><div className="auth-ambient auth-ambient-two" />
      <section className="auth-story">
        <div className="auth-logo"><i><Dices size={25} /></i><span>СКАЗАНИЕ</span></div>
        <div><span className="auth-eyebrow"><Sparkles size={13} />СОВМЕСТНОЕ ПРИКЛЮЧЕНИЕ</span><h1>У каждого героя<br />есть свой игрок.</h1><p>{labInvite ? 'Выберите никнейм, чтобы присоединиться к друзьям на боевом стенде.' : invited ? 'Вас ждёт отряд. Выберите никнейм, а затем создайте героя и присоединяйтесь к друзьям.' : friendsMode ? 'Получите приглашение от администратора или откройте свою кампанию на компьютере владельца.' : 'Войдите в аккаунт, чтобы продолжить историю именно своим персонажем — с его листом, инвентарём и решениями.'}</p></div>
        <small><ShieldCheck size={14} />{labInvite ? 'Это отдельный бой. Ваш герой в кампании не изменится.' : invited || friendsMode ? 'Чтобы вернуться к герою, откройте игру в этом же браузере.' : 'Пароль хранится только в виде защищённого хеша. Игровая сессия привязана к вашему браузеру.'}</small>
      </section>
      <section className="auth-card">
        {!friendsMode && !invited && mode !== 'setup' && <div className="auth-tabs"><button className={mode === 'login' ? 'active' : ''} onClick={() => setMode('login')}>Войти</button><button className={mode === 'register' ? 'active' : ''} onClick={() => setMode('register')}>Создать аккаунт</button></div>}
        {friendsMode && !invited ? <FriendsEntry /> :
          invited && (friendsMode || !useAccount) ? <GuestForm labInvite={labInvite} onJoin={onJoinGuest} onUseAccount={friendsMode ? undefined : () => setUseAccount(true)} /> :
          <form onSubmit={submit}>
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

function GuestForm({ onJoin, onUseAccount, labInvite }: {
  labInvite: boolean
  onJoin: (nickname: string) => Promise<void>
  onUseAccount?: () => void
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
    <h2>{labInvite ? 'Боевой стенд' : 'Приглашение в отряд'}</h2>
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
    {onUseAccount && <button className="auth-switch" type="button" disabled={busy} onClick={onUseAccount}>Войти в свой аккаунт</button>}
  </form>
}

function FriendsEntry() {
  const [admin, setAdmin] = useState(false)
  const [error, setError] = useState('')
  const open = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const value = String(new FormData(event.currentTarget).get('invitation')).trim()
    const result = invitationTarget(value, location.origin)
    if (result.href !== undefined) location.assign(result.href)
    else setError(result.error)
  }
  return <form onSubmit={open}>
    <div className="auth-tabs">
      <button type="button" className={!admin ? 'active' : ''} aria-pressed={!admin} onClick={() => setAdmin(false)}>Игрок</button>
      <button type="button" className={admin ? 'active' : ''} aria-pressed={admin} onClick={() => setAdmin(true)}>Администратор</button>
    </div>
    {admin ? <>
      <h2>Вход владельца</h2>
      <p>Откройте на рабочем столе ярлык «Сказание — друзья». Для гостей скопируйте приглашение внутри игры.</p>
    </> : <>
      <h2>Войти в отряд</h2>
      <p>Откройте ссылку из сообщения администратора или вставьте её сюда.</p>
      <label>
        <span>Ссылка-приглашение</span>
        <div><KeyRound size={16} /><input type="text" name="invitation" aria-label="Ссылка-приглашение" autoComplete="off" spellCheck={false}
          placeholder="Вставьте ссылку" onChange={() => setError('')} /></div>
      </label>
      {error && <div role="alert" className="auth-error">{error}</div>}
      <button className="auth-submit game-action is-primary">Открыть приглашение</button>
    </>}
  </form>
}
