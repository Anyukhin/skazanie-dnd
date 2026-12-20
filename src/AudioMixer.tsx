import { useEffect, useRef, useState } from 'react'
import { Music, Pause, Play, Swords, Volume2 } from 'lucide-react'
import { ATMOSPHERE_MOOD_LABELS, ATMOSPHERE_MOODS, type AtmosphereSettings } from './atmosphere-audio'
import { VoiceSettings, VoiceVolume, voiceSamples } from './VoiceSettings'
import { useVoicePlayback } from './useVoicePlayback'
import { chosenVoice, type LocalVoice, type VoiceRole } from './local-voices'
import './audio-mixer.css'
import './preferences-media.css'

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
  onPreview?: () => void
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
      <input type="range" min="0" max="100" step="1" value={percent} style={{ '--progress': percent + '%' } as React.CSSProperties} aria-label={`${title}, громкость`} onChange={(event) => onVolume(Number(event.currentTarget.value) / 100)} />
      <output>{percent}%</output>
      {onPreview && <button type="button" className="audio-mix-preview game-action is-compact" aria-busy={status === 'loading'} data-sound="none" disabled={status === 'loading'} onClick={onPreview}><Play size={13} />Проверить</button>}
    </div>
  </div>
}

export function AudioMixControls({ settings, placeLabel, onChange, onPreviewMusic, onPreviewEffects, sharedPlayer }: {
  sharedPlayer?: boolean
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
      onPreview={sharedPlayer ? undefined : previewMusic}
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
      onPreview={sharedPlayer ? undefined : previewEffects}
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

const sources = { music: 'Музыка', effects: 'Эффекты', voice: 'Голос' } as const
type SampleSource = keyof typeof sources

export function AudioPreferences({ voices, ...mix }: Parameters<typeof AudioMixControls>[0] & { voices: LocalVoice[] }) {
  const [source, setSource] = useState<SampleSource>('music')
  const [role, setRole] = useState<VoiceRole>('narrator')
  const [mode, setMode] = useState<PreviewStatus | 'paused'>('idle')
  const recording = useRef<HTMLAudioElement>(null)
  const player = useVoicePlayback()
  const mood = ATMOSPHERE_MOODS.find(key => ATMOSPHERE_MOOD_LABELS[key] === mix.placeLabel.toLowerCase()) ?? 'forest'
  const sample = voiceSamples.find(item => item.id === role)!
  const voice = chosenVoice(voices, role)
  const speech = source === 'voice'
  const music = source === 'music'
  const volume = music ? mix.settings.ambientVolume : mix.settings.effectsVolume
  const scene = speech ? 'settlement-02' : music ? mood + '-01' : 'common-camp'
  const file = music ? '/assets/audio/ambience/' + mood + '.ogg' : '/assets/audio/combat/attack-sword-impact.ogg'
  const active = speech ? !!player.playing : mode !== 'idle' && mode !== 'failed'
  const paused = speech ? player.status?.paused : mode === 'paused'
  const loading = speech ? player.status?.since !== undefined : mode === 'loading'

  useEffect(() => {
    if (recording.current) recording.current.volume = volume
  }, [volume, source, file])

  useEffect(() => {
    const audio = recording.current
    setMode('idle')
    return () => audio?.pause()
  }, [source, file])

  function stop() {
    player.stop()
    if (recording.current) {
      recording.current.pause()
      recording.current.currentTime = 0
    }
    setMode('idle')
  }

  function listen(id: VoiceRole) {
    stop()
    setSource('voice')
    setRole(id)
    const line = voiceSamples.find(item => item.id === id)!
    player.play(id, line.example, id, chosenVoice(voices, id))
  }

  function toggle() {
    if (speech) return active ? player.pauseOrCancel() : listen(role)
    const audio = recording.current
    if (!audio) return
    if (!audio.paused) {
      audio.pause()
      setMode('paused')
      return
    }
    setMode('loading')
    audio.volume = volume
    void audio.play().catch(error => {
      if (recording.current === audio && error.name !== 'AbortError') setMode('failed')
    })
  }

  return <>
    <div className="media-setting-layout">
      <div className="media-setting-scene" style={{ backgroundImage: 'url(/assets/scenes/' + scene + '.webp)' }}>
        {!speech && <audio key={file} ref={recording} preload="none" src={file}
          onPlaying={event => { if (!event.currentTarget.paused) setMode('playing') }}
          onEnded={() => setMode('idle')} onError={() => setMode('failed')} />}
        <div className="media-setting-caption">
          <h3>{speech ? sample.label : music ? 'Фон места · ' + ATMOSPHERE_MOOD_LABELS[mood] : 'Удар меча'}</h3>
          {speech && <p>{sample.example}</p>}
          <div className="media-setting-buttons">
            <button type="button" className="game-action is-primary" data-sound="none"
              disabled={loading || (speech && !voice && !active)} onClick={toggle}>
              {active && !paused ? <Pause size={17} /> : <Play size={17} />}
              {loading ? 'Загрузка…' : paused ? 'Продолжить' : active ? 'Пауза' : 'Прослушать'}
            </button>
            {active && <button type="button" className="game-action" data-sound="none" onClick={stop}>Остановить</button>}
          </div>
          {speech && <small role="status">{player.status?.message || voice?.name || 'Выберите доступный голос ниже.'}</small>}
          {!speech && mode === 'failed' && <small role="status">Не удалось воспроизвести запись.</small>}
        </div>
      </div>
      <div className="media-setting-panel">
        <h3>Что слушать</h3>
        <div className="media-setting-sources" role="group" aria-label="Что слушать">
          {(Object.keys(sources) as SampleSource[]).map(id => <button key={id} type="button" data-sound="none"
            aria-pressed={id === source} onClick={() => { if (id !== source) { stop(); setSource(id) } }}>{sources[id]}</button>)}
        </div>
        {speech && <label>Чья реплика
          <select value={role} onChange={event => { stop(); setRole(event.currentTarget.value as VoiceRole) }}>
            {voiceSamples.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
          </select>
        </label>}
        <AudioMixControls {...mix} sharedPlayer onChange={patch => {
          if ((music && patch.muted) || (source === 'effects' && patch.effectsMuted)) stop()
          mix.onChange(patch)
        }} />
        <VoiceVolume />
        <small>Проверка звучит и при выключенном канале. Громкость системы не меняется.</small>
      </div>
    </div>
    <VoiceSettings voices={voices} player={player} onListen={listen} />
  </>
}
