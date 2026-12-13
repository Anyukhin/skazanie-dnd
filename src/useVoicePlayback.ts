import { useEffect, useRef, useState } from 'react'
import { playVoice, type LocalVoice, type Playback, type VoiceRole } from './local-voices'
import { narrationSpeechChunks } from './narration-tts.mjs'

type Status = { id: string; message: string; since?: number; failed?: boolean }

/** Привязываем ожидание и остановку к той реплике, которую выбрал игрок. */
export function useVoicePlayback() {
  const active = useRef<Playback | null>(null)
  const [status, setStatus] = useState<Status>()
  const [seconds, setSeconds] = useState(0)
  useEffect(() => () => active.current?.cancel(), [])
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

  function toggle(id: string, text: string, role: VoiceRole, voice: LocalVoice | null) {
    stop()
    if (status?.id === id && !status.failed) return
    if (!voice) {
      const label = role === 'ares' ? 'Король Арес' : 'Рассказчик'
      setStatus({ id, failed: true, message: 'Выберите голос для роли «' + label + '» в настройках.' })
      return
    }
    active.current = playVoice(voice, narrationSpeechChunks(text), role, {
      preparing(part, total) {
        setSeconds(0)
        const step = total > 1 ? ' · часть ' + part + ' из ' + total : ''
        setStatus({ id, message: 'Готовим голос «' + voice.name + '»' + step, since: performance.now() })
      },
      start() { setStatus({ id, message: 'Читает ' + voice.name }) },
      finish(failed, reason) {
        setStatus(failed ? { id, failed, message: reason || 'Голос недоступен. Выберите другой голос в настройках.' } : undefined)
      },
    })
  }
  return {
    toggle, stop,
    playing: status?.failed ? undefined : status?.id,
    status: status && { ...status, message: status.message + (since === undefined ? '' : ' · ' + seconds + ' с') },
  }
}
