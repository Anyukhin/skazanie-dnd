import { useEffect, useRef, useState } from 'react'
import { Music, Play, Swords, Volume2 } from 'lucide-react'
import type { AtmosphereSettings } from './atmosphere-audio'
import './audio-mixer.css'

/**
 * Две ручки звука — музыка и эффекты — с кнопкой «Проверить» у каждой.
 * Одна и та же разметка стоит в плашке первого входа в комнату и в
 * настройках: игрок видит там ровно то, что выбирал при входе.
 *
 * Компонент ничего не играет сам: проверку исполняют `atmosphere-audio`
 * (несколько секунд петли места) и `combat-audio` (одна запись удара или
 * заклинания). Нажатие — жест пользователя, им же браузер разблокирует Web
 * Audio. Озвучку рассказчика (речь браузера) эти ручки не трогают.
 */
export type AudioMixPatch = Partial<Pick<AtmosphereSettings, 'ambientVolume' | 'muted' | 'effectsVolume' | 'effectsMuted'>>

type PreviewStatus = 'idle' | 'loading' | 'playing' | 'failed'

const PREVIEW_STATUS_MS = 4_000

function usePreview(run: () => Promise<boolean>) {
  const [status, setStatus] = useState<PreviewStatus>('idle')
  const timer = useRef<number | null>(null)
  const alive = useRef(true)
  useEffect(() => () => {
    alive.current = false
    if (timer.current != null) window.clearTimeout(timer.current)
  }, [])
  const start = () => {
    if (timer.current != null) window.clearTimeout(timer.current)
    setStatus('loading')
    void run().catch(() => false).then((ok) => {
      if (!alive.current) return
      setStatus(ok ? 'playing' : 'failed')
      timer.current = window.setTimeout(() => { if (alive.current) setStatus('idle') }, PREVIEW_STATUS_MS)
    })
  }
  return [status, start] as const
}

function AudioChannel({ id, icon, title, description, volume, muted, previewLabel, status, onVolume, onMuted, onPreview }: {
  id: string
  icon: React.ReactNode
  title: string
  description: string
  volume: number
  muted: boolean
  previewLabel: string
  status: PreviewStatus
  onVolume: (value: number) => void
  onMuted: (muted: boolean) => void
  onPreview: () => void
}) {
  const percent = Math.round(volume * 100)
  // Итог проверки встаёт на место подписи канала: плашка не растёт и не
  // прыгает, а игрок видит ответ рядом с кнопкой, которую нажал.
  const statusText = status === 'loading' ? 'Загружаем запись…'
    : status === 'playing' ? previewLabel
      : status === 'failed' ? 'Запись не загрузилась' : ''
  return <div className={`audio-mix-channel${muted ? ' muted' : ''}`} data-channel={id} role="group" aria-label={title}>
    <div className="audio-mix-head">
      <span className="audio-mix-icon" aria-hidden="true">{icon}</span>
      <span className="audio-mix-name"><b>{title}</b>{statusText
        ? <small className={`audio-mix-status ${status}`} role="status" title={statusText}>{statusText}</small>
        : <small>{description}</small>}</span>
      <button type="button" className="audio-mix-switch" role="switch" aria-checked={!muted} aria-label={`${title}: ${muted ? 'выключено' : 'включено'}`} data-sound="none" onClick={() => onMuted(!muted)}>
        <span>{muted ? 'Выкл.' : 'Вкл.'}</span><i className={muted ? '' : 'on'}><u /></i>
      </button>
    </div>
    <div className="audio-mix-controls">
      <input type="range" min="0" max="100" step="1" value={percent} aria-label={`${title}, громкость`} onChange={(event) => onVolume(Number(event.currentTarget.value) / 100)} />
      <output>{percent}%</output>
      <button type="button" className="audio-mix-preview game-action is-compact" aria-busy={status === 'loading'} data-sound="none" disabled={status === 'loading'} onClick={onPreview}><Play size={13} />Проверить</button>
    </div>
  </div>
}

export function AudioMixControls({ settings, placeLabel, onChange, onPreviewMusic, onPreviewEffects }: {
  settings: AtmosphereSettings
  /** Место, чей фон прозвучит при проверке музыки: «лес», «храм». */
  placeLabel: string
  onChange: (patch: AudioMixPatch) => void
  onPreviewMusic: () => Promise<boolean>
  onPreviewEffects: () => Promise<boolean>
}) {
  const [musicStatus, previewMusic] = usePreview(onPreviewMusic)
  const [effectsStatus, previewEffects] = usePreview(onPreviewEffects)
  return <div className="audio-mix-controls-group">
    <AudioChannel
      id="music"
      icon={<Music size={16} />}
      title="Музыка"
      description="Фон места и музыка мастеров"
      volume={settings.ambientVolume}
      muted={settings.muted}
      previewLabel={settings.muted ? `Звучит фон: ${placeLabel} · потом снова тишина` : `Звучит фон: ${placeLabel}`}
      status={musicStatus}
      onVolume={(ambientVolume) => onChange({ ambientVolume })}
      onMuted={(muted) => onChange({ muted })}
      onPreview={previewMusic}
    />
    <AudioChannel
      id="effects"
      icon={<Swords size={16} />}
      title="Эффекты"
      description="Удары, заклинания, шаги, двери, кости"
      volume={settings.effectsVolume}
      muted={settings.effectsMuted}
      previewLabel={settings.effectsMuted ? 'Звучит эффект · в игре выключены' : 'Звучит эффект'}
      status={effectsStatus}
      onVolume={(effectsVolume) => onChange({ effectsVolume })}
      onMuted={(effectsMuted) => onChange({ effectsMuted })}
      onPreview={previewEffects}
    />
  </div>
}

/**
 * Плашка при первом входе в комнату кампании. Не модальное окно: стол под
 * ней живёт, а сама она стоит у края карты, пока игрок не нажмёт «Готово».
 */
export function AudioMixerIntro({ onDone, ...controls }: Parameters<typeof AudioMixControls>[0] & { onDone: () => void }) {
  return <section className="audio-mixer-intro" aria-label="Звук за столом">
    <header>
      <Volume2 size={18} />
      <span><small>Перед игрой</small><strong>Звук за столом</strong></span>
    </header>
    <p>Музыка и эффекты включаются раздельно. Нажмите «Проверить» и подберите громкость — потом её можно сменить в настройках.</p>
    <AudioMixControls {...controls} />
    <footer><button type="button" className="audio-mixer-done game-action is-primary" data-sound="confirm" onClick={onDone}>Готово</button></footer>
  </section>
}
