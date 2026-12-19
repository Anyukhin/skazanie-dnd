import { labLink } from './entry-route'
import { useRef, type ReactNode } from 'react'
import './title-menu.css'

export function TitleMenu({ canCreate, canResume, onResume, onStart, onLobby, onLogout, settings }: {
  canCreate: boolean
  canResume: boolean
  onResume: () => void
  onStart: () => void
  onLobby: () => void
  onLogout: () => void
  settings: ReactNode
}) {
  const panel = useRef<HTMLDialogElement>(null)
  return <main className="title-menu">
    <div className="title-scene" aria-hidden="true">
      <img src={new URL('./title-sigil.webp', import.meta.url).href} alt="" />
      <div className="title-motes">{Array.from({ length: 28 }, (_, i) =>
        <i key={i} style={{ left: (i * 37 % 100) + '%', animationDelay: -i * 1.7 + 's', animationDuration: 9 + i % 8 + 's' }} />)}</div>
    </div>
    <section>
      <svg className="title-crest" viewBox="0 0 200 56" fill="none" stroke="currentColor" aria-hidden="true">
        <defs><g id="title-wing">
          <path d="M88 25C73 9 44 24 6 8Q18 20 57 21Q73 21 86 31M81 33Q66 24 29 22Q43 30 63 31L74 35M76 37Q64 33 49 33Q66 44 85 40"/>
          <path d="M82 28Q76 40 95 45Q83 40 87 30" fill="currentColor"/>
        </g></defs>
        <use href="#title-wing"/><use href="#title-wing" transform="translate(200 0) scale(-1 1)"/>
        <path d="M100 3L113 24L100 52L87 24Z M100 12L107 24L100 41L93 24Z M87 24H113M100 3V52"/>
      </svg>
      <h1>Сказание</h1>
      <div className="title-rule" aria-hidden="true">◆</div>
      <nav aria-label="Главное меню">
        {canResume && <button onClick={onResume}>Продолжить</button>}
        {canCreate && <button onClick={onStart}>Начать игру</button>}
        <button onClick={onLobby}>Кампании</button>
        <button onClick={() => panel.current?.showModal()}>Звук и масштаб</button>
        <a href={labLink('')}>Боевой стенд</a>
      </nav>
      <button className="title-exit" onClick={onLogout}>Выйти из аккаунта</button>
    </section>
    <dialog ref={panel} aria-label="Звук и масштаб">
      <h2>Звук и масштаб</h2>
      {settings}
      <button onClick={() => panel.current?.close()}>Назад</button>
    </dialog>
  </main>
}
