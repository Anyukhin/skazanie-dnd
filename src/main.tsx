import { StrictMode, Suspense, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { initialSession, useAuth } from './auth-client'
import { AuthScreen } from './AuthScreen'
import { GuestRecoveryEntry } from './GuestRecoveryEntry'
import { OpeningSigil } from './OpeningSigil'
import { shouldShowOpening } from './opening'
import { LoadFailure } from './lazy-screen'

// Стили экранов идут до общих переопределений. Их порядок не должен
// зависеть от того, какой раздел игрок впервые открыл после входа.
import './audio-mixer.css'
import './merchant-conversation.css'
import './witness-dialogue.css'
import './voice-input.css'
import './tactical-board.css'
import './board3d.css'
import './character-creation.css'
import './custom-image-picker.css'
import './equipment-preview.css'
import './inventory-doll.css'
import './dice-tray.css'
import './combat-effects-lab.css'
import './combat-lab.css'
import './combat-lab-observer.css'
import './map-import.css'
import './city-overview.css'
import './world-map.css'
import './styles.css'
import './inventory.css'
import './merchant.css'
import './campaign-pages.css'
import './world-map-layout.css'
import './table-layout.css'
import './prototype-layout.css'
import './bg3-hud.css'
import './mockup-pages.css'
import './rich-tavern.css'
import './table-menu.css'
import './table-text.css'
import './action-buttons.css'
import './fate.css'
import './guest-recovery.css'

const initial = initialSession()

function App() {
  const auth = useAuth(initial)
  // На повторном входе модуль уже в кэше. Запускаем чтение комнаты сразу
  // после импорта, без минимального времени показа заглушки Suspense.
  const [game, setGame] = useState<typeof import('./App') | null>(null)
  useEffect(() => {
    if (auth.user && !game) void import('./App').then(setGame, () => setGame({ default: LoadFailure }))
  }, [auth.user, game])
  const screen = <AuthScreen friendsMode={auth.friendsMode} loading={auth.loading || Boolean(auth.user)} error={auth.error} setupRequired={auth.setupRequired} onLogin={auth.login} onJoinGuest={auth.joinGuest} onRegister={auth.register} onSetupAdmin={auth.setupAdmin} />
  if (auth.recovery && !auth.loading) return <GuestRecoveryEntry invitation={auth.recovery} signedIn={Boolean(auth.user)}
    onAccept={auth.acceptRecovery} onClose={auth.dismissRecovery} />
  if (!auth.user || !game) return screen
  const GameApp = game.default
  return <Suspense fallback={screen}>
    <GameApp key={auth.user.id} account={auth.user} friendsMode={auth.friendsMode} onAccountRefresh={auth.refresh} onLogout={auth.logout} />
  </Suspense>
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
    {shouldShowOpening() && <OpeningSigil />}
  </StrictMode>,
)
