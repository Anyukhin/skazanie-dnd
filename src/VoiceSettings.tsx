import { useEffect, useState } from 'react'
import { Volume2 } from 'lucide-react'
import {
  chosenVoice, refreshVoiceLibrary, savedVoice, selectVoice, setVoiceVolume, voiceVolume, type LocalVoice, type VoiceRole,
} from './local-voices'
import type { VoicePlayer } from './VoiceButtons'
import './voice-settings.css'

export const voiceSamples = [
  { id: 'narrator', label: 'Рассказчик', example: 'С моря тянуло солью. Над башнями Штормберга поднималось солнце.' },
  { id: 'ares', label: 'Король Арес', example: 'Дорога к заставе открыта. Берегите своих людей.' },
] as const

export function VoiceVolume() {
  const [volume, setVolume] = useState(voiceVolume)
  return (
    <label className="media-setting-range">
      <span>Громкость озвучки</span><output>{Math.round(volume * 100)}%</output>
      <input type="range" min="0" max="100" step="1" value={Math.round(volume * 100)}
        style={{ '--progress': volume * 100 + '%' } as React.CSSProperties}
        aria-label="Громкость озвучки" aria-valuetext={Math.round(volume * 100) + '%'}
        onChange={event => {
          const value = event.currentTarget.valueAsNumber / 100
          setVolume(value)
          setVoiceVolume(value)
        }} />
    </label>
  )
}

export function VoiceSettings({ voices, player, onListen }: {
  voices: LocalVoice[]
  player: VoicePlayer
  onListen: (id: VoiceRole) => void
}) {
  const [query, setQuery] = useState('')
  const { playing, status, stop } = player
  useEffect(() => { refreshVoiceLibrary() }, [])
  const terms = query.toLowerCase().trim().split(/\s+/)
  const matches = voices.filter(v => {
    const words = [v.name, v.device ? 'устройство' : 'BotChat',
      v.gender?.toLowerCase() === 'male' ? 'мужской' : v.gender?.toLowerCase() === 'female' ? 'женский' : ''].join(' ').toLowerCase()
    return terms.every(term => words.includes(term))
  })
  function choose(role: VoiceRole, id: string) {
    stop()
    selectVoice(role, id)
  }
  return <section className="voice-settings" aria-label="Голоса">
    <p>Король Арес читает свои реплики. Рассказчик читает хронику, пролог и реплики остальных собеседников.</p>
    <input type="search" aria-label="Поиск голоса" placeholder="Поиск по имени, источнику или полу"
      value={query} onChange={event => setQuery(event.currentTarget.value)} />
    {query.trim() && <>
      <small role="status">{matches.length ? 'Найдено голосов — ' + matches.length + '. Выберите, кому назначить голос.' : 'Совпадений нет. Измените запрос.'}</small>
      {!!matches.length && <ul className="voice-results" aria-label="Найденные голоса">
        {matches.map(voice => <li key={voice.id}>
          <span>{voice.name}</span>
          {voiceSamples.map(({ id, label }) => {
            const selected = chosenVoice(voices, id)?.id === voice.id
            return <button type="button" className="game-action is-compact" key={id}
              aria-pressed={selected} aria-label={label + ' — ' + voice.name} data-sound="none"
              onClick={() => choose(id, voice.id)}>{selected && '✓ '}{label}</button>
          })}
        </li>)}
      </ul>}
    </>}
    {voiceSamples.map(({ id, label }) => {
      const current = chosenVoice(voices, id)
      const selected = savedVoice(id)
      const pinned = current && !matches.includes(current)
      return <div key={id} className="voice-choice">
        <label>{label}
          <select aria-label={'Голос — ' + label} value={current?.id ?? ''} disabled={!voices.length}
            onChange={event => choose(id, event.currentTarget.value)}>
            {!current && <option value="" disabled>{selected ? 'Выбранный голос недоступен' : 'Выберите голос'}</option>}
            {pinned && <option value={current.id}>{current.name}</option>}
            {['Устройство', 'BotChat'].map((source, i) => {
              const group = matches.filter(v => i === 0 ? v.device : !v.device)
              return group.length > 0 && <optgroup key={source} label={source}>
                {group.map(v => <option value={v.id} key={v.id}>{v.name}</option>)}
              </optgroup>
            })}
          </select>
        </label>
        {playing === id ? <button type="button" className="game-action is-compact" data-sound="none" onClick={stop}>Остановить</button> :
          <button type="button" className="game-action is-compact" data-sound="none"
            aria-label={'Прослушать — ' + label} disabled={!current}
            onClick={() => onListen(id)}>
            <Volume2 size={16} />Прослушать
          </button>}
        {status?.id === id && <small role="status">{status.message}
          {status.since !== undefined && !current?.device && ' · Первый запуск может занять несколько минут.'}</small>}
      </div>
    })}
    <small role="status">{!voices.length ? 'Нет доступных русских голосов.'
      : voices.some(v => !v.device) ? 'BotChat озвучивает текст на игровом сервере. Голоса устройства работают в браузере.'
      : 'Библиотека BotChat недоступна. Можно выбрать голос устройства.'}</small>
  </section>
}
