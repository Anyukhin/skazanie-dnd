import { useLayoutEffect, useRef, useState } from 'react'
import { Volume2, VolumeX } from 'lucide-react'
import { loadAtmosphereSettings } from './atmosphere-audio'
import './opening-sigil.css'

export function OpeningSigil() {
  const dialog = useRef<HTMLDialogElement>(null)
  const film = useRef<HTMLVideoElement>(null)
  const [finished, setFinished] = useState(false)
  const [volume] = useState(() => loadAtmosphereSettings().ambientVolume)
  const [audible, setAudible] = useState(false)
  const finish = () => setFinished(true)

  useLayoutEffect(() => {
    const modal = dialog.current
    const video = film.current
    if (!modal || !video) return
    if (!modal.showModal) return finish()
    modal.showModal()
    let active = true
    const motion = matchMedia('(prefers-reduced-motion: reduce)')
    motion.addEventListener('change', finish)
    window.addEventListener('pagehide', finish)
    // На загрузку даём три секунды. Независимый предел на случай,
    // если декодер завис посреди 11-секундного ролика.
    const startup = window.setTimeout(finish, 3000)
    const limit = window.setTimeout(finish, 15000)
    video.muted = true
    video.play().then(() => clearTimeout(startup), () => { if (active) finish() })
    return () => {
      active = false
      clearTimeout(startup)
      clearTimeout(limit)
      motion.removeEventListener('change', finish)
      window.removeEventListener('pagehide', finish)
      video.pause()
      modal.close()
    }
  }, [finished])

  if (finished) return null
  const toggleSound = () => {
    const video = film.current
    if (!video) return
    // Явное включение действует лишь до конца ролика, микшер игры сохраняет свой режим.
    video.volume = volume
    video.muted = !video.muted
    setAudible(!video.muted)
  }
  const label = !volume ? 'Громкость музыки в настройках равна нулю'
    : audible ? 'Выключить звук заставки' : 'Включить звук заставки'
  return <dialog ref={dialog} className="opening-sigil" aria-label="Сказание. Печать Саргата"
    data-sound="none" onCancel={finish} onPointerDown={(event) => event.stopPropagation()}
    onKeyDown={(event) => event.stopPropagation()}>
    <video ref={film} src="/assets/opening-sigil.mp4" playsInline muted disablePictureInPicture
      onTimeUpdate={({ currentTarget }) => currentTarget.classList.toggle('show-title', currentTarget.currentTime >= 4)}
      aria-label="Золотой дракон на бордовой печати старинной книги" onEnded={finish} onError={finish} />
    <div className="opening-sigil-actions">
      <button type="button" className="game-action is-next" onClick={finish}>Пропустить</button>
      <button type="button" className="game-action is-icon" disabled={!volume} onClick={toggleSound} title={label} aria-label={label}>
        {audible ? <Volume2 aria-hidden="true" /> : <VolumeX aria-hidden="true" />}
      </button>
    </div>
  </dialog>
}
