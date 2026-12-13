export type VoiceRole = 'narrator' | 'ares'
export type LocalVoice = { id: string; name: string; gender?: string; device?: SpeechSynthesisVoice }
type CatalogListener = (voices: LocalVoice[]) => void
const listeners = new Set<CatalogListener>()
let library: LocalVoice[] = []
let request: AbortController | undefined
const selections = new Map<VoiceRole, string>()
// При подключении по приглашению на чужом хосте текст остаётся в браузере.
const localServer = () => ['localhost', '127.0.0.1', '[::1]'].includes(window.location?.hostname)

export function localVoice(voices: SpeechSynthesisVoice[], king: boolean) {
  const local = voices.filter(v => v.localService && /^ru(?:[-_]|$)/i.test(v.lang))
  const preferred = king ? /pavel|павел/i : /irina|ирина/i
  return local.find(v => preferred.test(v.name)) ?? local.find(v => v.default) ?? local[0] ?? null
}

const storeKey = (role: VoiceRole) => 'skazanie-voice-' + role + '-v1'
export function savedVoice(role: VoiceRole) {
  try { return localStorage.getItem(storeKey(role)) || selections.get(role) || '' }
  catch { return selections.get(role) || '' }
}

export function selectVoice(role: VoiceRole, id: string) {
  selections.set(role, id)
  try { localStorage.setItem(storeKey(role), id) } catch { /* Выбор остаётся в этой вкладке. */ }
  publish()
}

export function chosenVoice(voices: LocalVoice[], role: VoiceRole) {
  const id = savedVoice(role)
  if (id) return voices.find(v => v.id === id) ?? null
  const device = localVoice(voices.flatMap(v => v.device ? [v.device] : []), role === 'ares')
  return voices.find(v => v.device === device) ?? null
}

function publish() {
  const devices = (window.speechSynthesis?.getVoices() ?? [])
    .filter(v => v.localService && /^ru(?:[-_]|$)/i.test(v.lang))
    .map(device => ({ device, name: device.name, id: 'device:' + (device.voiceURI || device.name) }))
  const all = [...devices, ...library]
  for (const listener of listeners) listener(all)
}

export function refreshVoiceLibrary() {
  if (request || !window.fetch || !localServer()) return
  const current = new AbortController()
  request = current
  const timeout = setTimeout(() => current.abort(), 8000)
  window.fetch('/api/voices', { signal: current.signal, mode: 'same-origin', redirect: 'error' })
    .then(async response => {
      if (!response.ok) return []
      const body = await response.json()
      if (!body.available || !Array.isArray(body.voices)) return []
      return body.voices.filter((v: LocalVoice) => typeof v?.name === 'string' && typeof v.id === 'string' && v.id)
        .map(({ id, name, gender }: LocalVoice) => ({ id: 'bot:' + id, name, gender }))
        .sort((a: LocalVoice, b: LocalVoice) => a.name.localeCompare(b.name, 'ru'))
    })
    .catch(() => [])
    .then(voices => {
      clearTimeout(timeout)
      if (current !== request) return
      request = undefined
      library = voices
      publish()
    })
}

/** Один каталог для хроники, настроек и ролика. При выходе забываем список
 * сервера, сохраняем только явно выбранные идентификаторы. */
export function observeVoices(listener: CatalogListener) {
  const synth = window.speechSynthesis
  listeners.add(listener)
  if (listeners.size === 1) {
    synth?.addEventListener('voiceschanged', publish)
    refreshVoiceLibrary()
  }
  publish()
  return () => {
    listeners.delete(listener)
    if (listeners.size) return
    synth?.removeEventListener('voiceschanged', publish)
    request?.abort()
    request = undefined
    library = []
  }
}

export type Playback = { cancel: () => void; pause: (value: boolean) => void; waveTime: () => number | undefined }
type Hooks = {
  preparing?: (part: number, total: number) => void
  start?: () => void
  boundary?: () => void
  finish?: (error: boolean, reason?: string) => void
}
let speaking: Playback | undefined
export function cancelNarration() { speaking?.cancel() }

/** Одна очередь для системного синтеза и WAV. Отмена действует и пока
 * сервер готовит ответ. Поздний результат не возобновляет проигрывание. */
export function playVoice(voice: LocalVoice, texts: string[], role: VoiceRole, hooks: Hooks = {}): Playback {
  cancelNarration()
  const controller = new AbortController()
  const synth = window.speechSynthesis
  let context: AudioContext | undefined, source: AudioBufferSourceNode | undefined
  let paused = false, index = 0, startedAt: number | undefined
  const blocked = 'Браузер не разрешил звук. Проверьте разрешения сайта и нажмите ещё раз.'
  let utterance: SpeechSynthesisUtterance | undefined
  let timeout: ReturnType<typeof setTimeout> | undefined
  function release() {
    clearTimeout(timeout)
    if (source) {
      source.onended = null
      if (startedAt !== undefined) source.stop()
      source.disconnect()
      source = undefined
      startedAt = undefined
    }
  }
  function finish(error = false, reason?: string) {
    if (controller.signal.aborted) return
    controller.abort()
    speaking = undefined
    if (utterance) {
      synth.cancel()
      if (paused && synth.paused) synth.resume()
    }
    release()
    if (context) void context.close().catch(() => {})
    hooks.finish?.(error, reason)
  }
  function playWave() {
    if (!source || !context || paused || startedAt !== undefined) return
    startedAt = context.currentTime
    source.start()
    hooks.start?.()
  }
  async function next() {
    if (controller.signal.aborted) return
    release()
    utterance = undefined
    if (index >= texts.length) return finish()
    const text = texts[index++]
    hooks.preparing?.(index, texts.length)
    try {
      if (voice.device) {
        if (!voice.device.localService || !synth) return finish(true)
        const u = new SpeechSynthesisUtterance(text)
        utterance = u
        u.voice = voice.device
        u.lang = voice.device.lang
        u.rate = 1.25
        u.pitch = role === 'ares' ? .88 : 1
        u.volume = .75
        timeout = setTimeout(() => finish(true, 'Голос устройства не отвечает. Выберите другой голос.'), 15_000)
        u.onstart = () => { clearTimeout(timeout); hooks.start?.() }
        u.onboundary = () => hooks.boundary?.()
        u.onend = next
        u.onerror = event => finish(true, event.error === 'not-allowed' ? blocked : 'Голос устройства недоступен. Выберите другой голос.')
        synth.speak(u)
        return
      }
      if (!localServer() || !voice.id.startsWith('bot:') || text.length > 220) return finish(true)
      // Открываем вывод по нажатию, до долгого запроса. CSP игры запрещает
      // blob: для <audio>, поэтому декодируем ответ прямо в памяти.
      if (!context) {
        context = new window.AudioContext()
        const activation = setTimeout(() => finish(true, blocked), 8000)
        controller.signal.addEventListener('abort', () => clearTimeout(activation), { once: true })
        void context.resume().then(() => clearTimeout(activation), () => finish(true, blocked))
      }
      timeout = setTimeout(() => finish(true, 'Сервер не успел подготовить голос. Повторите попытку.'), 160_000)
      const response = await window.fetch('/api/voices/synthesize', {
        method: 'POST', mode: 'same-origin', redirect: 'error', signal: controller.signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ voice: voice.id.slice(4), text }),
      })
      if (!response.ok) return finish(true, response.status === 401 ? 'Войдите в игру заново.'
        : response.status === 400 ? 'Проверьте выбранный голос и длину реплики.'
        : 'Сервер не смог подготовить голос. Повторите попытку или выберите голос устройства.')
      if (!response.headers.get('content-type')?.startsWith('audio/wav')) return finish(true, 'Вместо записи сервер вернул другой формат.')
      const bytes = await response.arrayBuffer()
      if (controller.signal.aborted) return
      const buffer = await context.decodeAudioData(bytes)
      if (controller.signal.aborted) return
      clearTimeout(timeout)
      const gain = context.createGain()
      gain.gain.value = .75
      gain.connect(context.destination)
      source = context.createBufferSource()
      source.buffer = buffer
      source.connect(gain)
      source.onended = next
      playWave()
    } catch (error) {
      finish(true, error instanceof Error && error.name === 'EncodingError'
        ? 'Браузер не смог прочитать запись. Попробуйте другой голос.'
        : 'Не удалось запустить озвучку. Проверьте соединение с игрой и повторите.')
    }
  }
  const session: Playback = {
    cancel: () => finish(),
    waveTime: () => context && startedAt !== undefined ? context.currentTime - startedAt : undefined,
    pause(value) {
      if (controller.signal.aborted || value === paused) return
      paused = value
      if (utterance) {
        if (value) synth.pause()
        else synth.resume()
      } else if (context && startedAt !== undefined) {
        void (value ? context.suspend() : context.resume()).catch(() => finish(true, blocked))
      } else if (!value) playWave()
    },
  }
  speaking = session
  const options = { signal: controller.signal }
  window.addEventListener?.('pagehide', session.cancel, options)
  window.document?.addEventListener('visibilitychange', () => {
    if (window.document.hidden) session.cancel()
  }, options)
  void next()
  return session
}
