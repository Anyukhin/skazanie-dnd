import { useEffect, useRef, useState } from 'react'
import { Square, Volume2 } from 'lucide-react'
import {
  chosenVoice, playVoice, refreshVoiceLibrary, savedVoice, selectVoice,
  type LocalVoice, type Playback, type VoiceRole,
} from './local-voices'
import './voice-settings.css'

const roles = [
  { id: 'narrator', label: 'Рассказчик', example: 'С моря тянуло солью. Над башнями Штормберга поднималось солнце.' },
  { id: 'ares', label: 'Король Арес', example: 'Дорога к заставе открыта. Берегите своих людей.' },
] as const

export function VoiceSettings({ voices }: { voices: LocalVoice[] }) {
  const [query, setQuery] = useState('')
  const [playing, setPlaying] = useState<VoiceRole | null>(null)
  const [error, setError] = useState(false)
  const [preparing, setPreparing] = useState(false)
  const preview = useRef<Playback | null>(null)
  useEffect(() => {
    refreshVoiceLibrary()
    return () => preview.current?.cancel()
  }, [])
  const terms = query.toLowerCase().trim().split(/\s+/)
  const matches = voices.filter(v => {
    const words = [v.name, v.device ? 'устройство' : 'BotChat',
      v.gender?.toLowerCase() === 'male' ? 'мужской' : v.gender?.toLowerCase() === 'female' ? 'женский' : ''].join(' ').toLowerCase()
    return terms.every(term => words.includes(term))
  })
  function listen(role: VoiceRole, example: string, voice: LocalVoice) {
    preview.current?.cancel()
    if (playing === role) return
    setError(false)
    setPlaying(role)
    setPreparing(!voice.device)
    preview.current = playVoice(voice, [example], role, {
      start() { setPreparing(false) },
      finish(failed) {
        setPreparing(false)
        setPlaying(null)
        setError(failed)
      },
    })
  }
  return <section className="voice-settings" aria-label="Голоса">
    <p>Рассказчик читает хронику и пролог. В прологе и на аудиенции голос включается только кнопкой «Озвучить».</p>
    <input type="search" aria-label="Поиск голоса" placeholder="Поиск по имени, источнику или полу"
      value={query} onChange={event => setQuery(event.currentTarget.value)} />
    {roles.map(({ id, label, example }) => {
      const current = chosenVoice(voices, id)
      const selected = savedVoice(id)
      const pinned = current && !matches.includes(current)
      return <div key={id} className="voice-choice">
        <label>{label}
          <select aria-label={'Голос — ' + label} value={current?.id ?? ''} disabled={!voices.length}
            onChange={event => {
              preview.current?.cancel()
              setError(false)
              selectVoice(id, event.currentTarget.value)
            }}>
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
        <button type="button" className="game-action is-compact" data-sound="none"
          aria-label={(playing === id ? 'Стоп' : 'Прослушать') + ' — ' + label}
          disabled={!current && playing !== id}
          onClick={() => current ? listen(id, example, current) : preview.current?.cancel()}>
          {playing === id ? <><Square size={14} />Стоп</> : <><Volume2 size={16} />Прослушать</>}
        </button>
      </div>
    })}
    <small role="status">{preparing ? 'Готовим голос. Первый запуск модели может занять до двух с половиной минут.'
      : error ? 'Не удалось воспроизвести голос. Выберите другой или повторите попытку.'
      : !voices.length ? 'Нет доступных русских голосов.'
      : query.trim() ? matches.length ? 'Найдено голосов — ' + matches.length : 'Совпадений нет. Измените запрос.'
      : voices.some(v => !v.device) ? 'BotChat озвучивает текст на игровом сервере. Голоса устройства работают в браузере.'
      : 'Библиотека BotChat недоступна. Можно выбрать голос устройства.'}</small>
  </section>
}
