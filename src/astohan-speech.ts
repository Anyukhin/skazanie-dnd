import { chosenVoice, observeVoices, playVoice, type LocalVoice, type Playback } from './local-voices'

/** Имя голоса хранится отдельно от разрешения произнести реплику.
 * На каждое открытие ролика нужно новое нажатие «Озвучить». */
export function sceneSpeech(button: HTMLButtonElement, king: boolean, onEnabled?: (value: boolean) => void) {
  const role = king ? 'ares' : 'narrator'
  let voice: LocalVoice | null = null, active: Playback | undefined
  let line = '', paused = false, enabled = false, failed = false
  let word = 0, finished = false, started = false, overtime = 0
  function update() {
    onEnabled?.(enabled)
    button.hidden = !voice
    const preparing = active && !started && !voice?.device
    button.textContent = preparing ? 'Отменить подготовку' : enabled ? 'Отключить голос' : failed ? 'Повторить озвучку' : 'Озвучить'
    button.setAttribute('aria-pressed', String(enabled))
    button.title = preparing ? 'Отменить подготовку и продолжить без голоса'
      : enabled ? 'Отключить голос' : failed ? 'Голос недоступен. Попробовать ещё раз' : 'Озвучить на этом устройстве'
  }
  function stop() {
    active?.cancel()
    active = undefined
  }
  function play() {
    if (paused || !enabled || !voice || !line || active) return
    started = failed = finished = false
    word = overtime = 0
    const session = playVoice(voice, [line], role, {
      start: () => { started = true; update() },
      boundary: () => { word = performance.now() },
      finish(error) {
        active = undefined
        finished = true
        if (error || window.document?.hidden) {
          failed = error
          enabled = false
          update()
        }
      },
    })
    if (!finished) active = session
    update()
  }
  const unsubscribe = observeVoices(voices => {
    voice = chosenVoice(voices, role)
    if (!voice) {
      enabled = false
      stop()
    }
    update()
  })
  button.onclick = () => {
    enabled = !enabled
    finished = false
    if (enabled) play()
    else stop()
    update()
  }
  return {
    reset() {
      stop()
      line = ''
      enabled = failed = false
      update()
    },
    // Только по явному запросу ждём загрузки локальной модели. Кнопки
    // пропуска и отключения голоса остаются доступны всё это время.
    hold(deltaMs: number, atEnd = true) {
      if (!active || paused) return false
      if (!started) return !voice?.device
      if (!atEnd) return false
      overtime += deltaMs
      return overtime < (voice?.device ? 3000 : 15000)
    },
    say(text: string) {
      if (line === text) return
      stop()
      line = text
      finished = false
      word = 0
      play()
    },
    pause(value: boolean) {
      if (paused === value) return
      paused = value
      if (active) active.pause(value)
      else if (!finished) play()
    },
    syllable(seconds: number) {
      if (enabled && (finished || !started)) return -1
      return active?.waveTime() ?? (word && active ? (performance.now() - word) / 1000 : seconds)
    },
    dispose() {
      enabled = false
      unsubscribe()
      button.onclick = null
      stop()
    },
  }
}
