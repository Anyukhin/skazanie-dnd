import { useCallback, useEffect, useRef, useState } from 'react'
import { playVoice, type LocalVoice, type Playback, type VoiceRole } from './local-voices'
import { narrationSpeechChunks } from './narration-tts.mjs'

type Status = { id: string; message: string; since?: number; failed?: boolean; paused?: boolean }

/** Привязываем ожидание и остановку к той реплике, которую выбрал игрок. */
export function useVoicePlayback() {
  const active = useRef<Playback | null>(null)
  const [status, setStatus] = useState<Status>()
  const [seconds, setSeconds] = useState(0)
  useEffect(() => () => active.current?.cancel(), [])
  // При смене реплики cleanup предыдущей кнопки не должен отменять новую.
  const bindControl = useCallback(() => {
    const session = active.current
    return () => session?.cancel()
  }, [])
  const since = status?.since
  useEffect(() => {
    if (since === undefined) return
    const timer = window.setInterval(() => setSeconds(Math.floor((performance.now() - since) / 1000)), 1000)
    return () => clearInterval(timer)
  }, [since])

  function stop() {
    active.current?.cancel()
    setStatus(undefined)
  }

  function pauseOrCancel() {
    if (!status || status.failed) return
    if (status.since !== undefined) return stop()
    active.current?.pause(!status.paused)
    setStatus(current => current === status ? { ...current, paused: !current.paused } : current)
  }

  function play(id: string, text: string, role: VoiceRole, voice: LocalVoice | null) {
    stop()
    if (!voice) {
      const label = role === 'ares' ? 'Король Арес' : 'Рассказчик'
      setStatus({ id, failed: true, message: 'Выберите голос для роли «' + label + '» в настройках.' })
      return
    }
    // Системный движок может запомнить громкость при начале фразы.
    const parts = narrationSpeechChunks(text, voice.device ? 80 : 220)
    active.current = playVoice(voice, parts, role, {
      preparing(part, total) {
        setSeconds(0)
        const step = total > 1 ? ' · часть ' + part + ' из ' + total : ''
        setStatus({ id, message: 'Готовим голос «' + voice.name + '»' + step, since: performance.now() })
      },
      start() { setStatus({ id, message: 'Читает ' + voice.name }) },
      finish(failed, reason) {
        active.current = null
        setStatus(failed ? { id, failed, message: reason || 'Голос недоступен. Выберите другой голос в настройках.' } : undefined)
      },
    })
  }
  return {
    play, stop, pauseOrCancel, bindControl,
    action: since !== undefined ? 'Отменить' : status?.paused ? 'Продолжить' : 'Стоп',
    playing: status?.failed ? undefined : status?.id,
    status: status && { ...status, message: status.paused ? 'На паузе' : status.message + (since === undefined ? '' : ' · ' + seconds + ' с') },
  }
}
