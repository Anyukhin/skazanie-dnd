/**
 * Настройки звука на этом устройстве: музыка (петля места и музыка мастеров)
 * и эффекты (бой, заклинания, шаги, двери, кости) — у каждого своя громкость
 * и свой «без звука». Вторая версия ключа появилась вместе с разделением
 * (решение владельца 5 декабря 2026): прежний ключ читается один раз как
 * источник перехода, а плашку выбора звука видят все — и новые, и прежние
 * игроки.
 */
export const ATMOSPHERE_SETTINGS_KEY = 'skazanie:atmosphere-audio:v2'
/** Прежний общий ключ: громкость фона и один «без звука» на всё. */
export const LEGACY_ATMOSPHERE_SETTINGS_KEY = 'skazanie:atmosphere-audio:v1'
/** Прежняя отдельная громкость «Звуков боя» (без своего «без звука»). */
export const LEGACY_COMBAT_EFFECTS_VOLUME_KEY = 'skazanie-combat-effects-volume-v1'
/**
 * Прежнее значение по умолчанию той громкости. Клиент записывал его при
 * каждом запуске, поэтому само по себе оно выбором игрока не считается.
 */
const LEGACY_COMBAT_EFFECTS_DEFAULT = 0.72

/**
 * Настроения атмосферы — ровно те места, у которых есть записанная петля в
 * `public/assets/audio/ambience`. Синтезированного фона больше нет: владелец
 * сравнил его с записями и попросил оставить только загруженное. Вместе с ним
 * ушли и отдельные настроения «бой» и «финал» — своей записи у них не было, а
 * гул осцилляторов под них звучал хуже тишины. Бой и финал теперь звучат
 * петлёй места, в котором происходят: место от начала боя не меняется.
 */
export const ATMOSPHERE_MOODS = [
  'building', 'temple', 'crypt', 'cave', 'forest', 'road', 'settlement',
] as const

export type AtmosphereMood = typeof ATMOSPHERE_MOODS[number]

/** Подписи мест для кнопки проверки музыки: «звучит фон: лес». */
export const ATMOSPHERE_MOOD_LABELS: Readonly<Record<AtmosphereMood, string>> = Object.freeze({
  building: 'дом',
  temple: 'храм',
  crypt: 'склеп',
  cave: 'пещера',
  forest: 'лес',
  road: 'дорога',
  settlement: 'поселение',
})

export type AtmosphereSettings = {
  /** Громкость музыки: петля места и музыка экранов мастеров. */
  ambientVolume: number
  /** Музыка выключена. */
  muted: boolean
  /** Громкость эффектов: бой, заклинания, звуки действий. */
  effectsVolume: number
  /** Эффекты выключены. */
  effectsMuted: boolean
  /** Плашка выбора звука закрыта кнопкой «Готово» и больше не показывается. */
  mixerIntroDone: boolean
}

/**
 * По умолчанию музыка молчит, а эффекты звучат тихо: новый игрок слышит удар
 * и шаг, но фон не включается без его выбора. 0.25 — около трети прежней
 * громкости эффектов (0.72), которую слышал тот, кто включал звук.
 */
export const DEFAULT_ATMOSPHERE_SETTINGS: Readonly<AtmosphereSettings> = Object.freeze({
  ambientVolume: 0.28,
  muted: true,
  effectsVolume: 0.25,
  effectsMuted: false,
  mixerIntroDone: false,
})

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>
type AudioContextFactory = () => AudioContext | null

export type AtmosphereAudio = {
  unlock(): Promise<boolean>
  isUnlocked(): boolean
  setMood(mood: AtmosphereMood, fadeSeconds?: number): void
  setWaiting(waiting: boolean): void
  /** Во сколько раз тише звучит фон на текущем экране: 0 — тишина, 1 — игра. */
  setScreenAttenuation(scale: number): void
  /**
   * Временно приглушить петлю под громким боевым звуком: `depth` — доля
   * убираемой громкости (0…0.8), `holdSeconds` — сколько держать. Повторный
   * вызов продлевает и углубляет приглушение, потом фон плавно возвращается.
   */
  duck(depth: number, holdSeconds: number): void
  setAmbientVolume(volume: number): AtmosphereSettings
  setMuted(muted: boolean): AtmosphereSettings
  /**
   * Проверка музыки по кнопке «Проверить»: несколько секунд петли текущего
   * места на выбранной громкости — даже если музыка выключена. Вызывается из
   * жеста, поэтому заодно разблокирует Web Audio. `true` — запись загружена
   * и звучит; `false` — контекст не открылся или запись не загрузилась.
   */
  preview(seconds?: number): Promise<boolean>
  getSettings(): AtmosphereSettings
  dispose(): Promise<void>
}

type AmbientLayer = {
  mood: AtmosphereMood
  gain: GainNode
  sources: AudioScheduledSourceNode[]
}

/**
 * Уровень записи в слое. У записи свой естественный разброс громкости, и на
 * уровне прежнего гула она превращалась в шорох — отсюда запас.
 */
const RECORDED_AMBIENCE_LEVEL = 0.55

/** Приглушение под боевым звуком: глубже 0.8 фон пропадает и «дышит». */
const MAX_DUCK_DEPTH = 0.8
const MAX_DUCK_HOLD_SECONDS = 4
const DUCK_ATTACK_SECONDS = 0.04
const DUCK_RELEASE_SECONDS = 0.35

/** Проверка музыки: сколько звучит фон места и как гаснет после. */
const PREVIEW_SECONDS = 4
const PREVIEW_RELEASE_SECONDS = 0.45

/**
 * Множитель фона в момент `at` для приглушения `depth`, держащегося до
 * `until`. Чистая функция — её проверяет тест без AudioContext.
 */
export function atmosphereDuckScale(depth: number, until: number, at: number): number {
  const value = Number(depth)
  if (!Number.isFinite(value) || value <= 0 || !(Number(until) > Number(at))) return 1
  return 1 - Math.min(MAX_DUCK_DEPTH, value)
}

export function clampAtmosphereVolume(value: unknown, fallback = 0): number {
  const numeric = Number(value)
  if (!Number.isFinite(numeric)) return Math.max(0, Math.min(1, fallback))
  return Math.max(0, Math.min(1, numeric))
}

/**
 * Настройки второй версии. `effectsVolume` снова нужен — это громкость
 * записанных эффектов (`src/combat-audio.ts`); прежде поле отбрасывалось,
 * потому что принадлежало удалённому синтезу. Музыка без явного «включено»
 * молчит, эффекты без явного «выключено» звучат.
 */
export function normalizeAtmosphereSettings(value: unknown): AtmosphereSettings {
  const source = value && typeof value === 'object' && !Array.isArray(value)
    ? value as Partial<AtmosphereSettings>
    : {}
  return {
    ambientVolume: clampAtmosphereVolume(source.ambientVolume, DEFAULT_ATMOSPHERE_SETTINGS.ambientVolume),
    muted: source.muted !== false,
    effectsVolume: clampAtmosphereVolume(source.effectsVolume, DEFAULT_ATMOSPHERE_SETTINGS.effectsVolume),
    effectsMuted: source.effectsMuted === true,
    mixerIntroDone: source.mixerIntroDone === true,
  }
}

/**
 * Переход с общего переключателя. Громкость фона и прежний «без звука»
 * становятся настройками музыки: кто фон не включал, по-прежнему его не
 * слышит. Эффекты получают новое значение по умолчанию (звучат тихо), кроме
 * громкости «Звуков боя», которую игрок сам сдвинул с прежних 0.72. Старое
 * поле `effectsVolume` первой версии — громкость удалённого синтеза — не
 * переносится. Плашку выбора звука прежний игрок увидит один раз, уже с
 * подставленными значениями.
 */
export function migrateLegacyAtmosphereSettings(legacy: unknown, legacyCombatEffectsVolume?: unknown): AtmosphereSettings {
  const source = legacy && typeof legacy === 'object' && !Array.isArray(legacy)
    ? legacy as { ambientVolume?: unknown; muted?: unknown }
    : {}
  const combat = legacyCombatEffectsVolume == null || legacyCombatEffectsVolume === '' ? Number.NaN : Number(legacyCombatEffectsVolume)
  const chosenEffects = Number.isFinite(combat) && Math.abs(combat - LEGACY_COMBAT_EFFECTS_DEFAULT) > 1e-6
  return normalizeAtmosphereSettings({
    ambientVolume: source.ambientVolume,
    muted: source.muted,
    effectsVolume: chosenEffects ? combat : DEFAULT_ATMOSPHERE_SETTINGS.effectsVolume,
    effectsMuted: false,
    mixerIntroDone: false,
  })
}

/** Показывать ли плашку выбора звука при входе в комнату кампании. */
export function shouldShowAudioMixerIntro(settings: Pick<AtmosphereSettings, 'mixerIntroDone'>): boolean {
  return settings.mixerIntroDone !== true
}

function defaultStorage(): StorageLike | null {
  try {
    return typeof globalThis.localStorage === 'object' ? globalThis.localStorage : null
  } catch {
    return null
  }
}

const parseStored = (raw: string | null): unknown => {
  if (!raw) return null
  try { return JSON.parse(raw) } catch { return null }
}

export function loadAtmosphereSettings(storage: StorageLike | null = defaultStorage()): AtmosphereSettings {
  if (!storage) return { ...DEFAULT_ATMOSPHERE_SETTINGS }
  try {
    const current = parseStored(storage.getItem(ATMOSPHERE_SETTINGS_KEY))
    if (current) return normalizeAtmosphereSettings(current)
    const legacy = parseStored(storage.getItem(LEGACY_ATMOSPHERE_SETTINGS_KEY))
    const legacyCombat = storage.getItem(LEGACY_COMBAT_EFFECTS_VOLUME_KEY)
    if (legacy || legacyCombat != null) return migrateLegacyAtmosphereSettings(legacy, legacyCombat)
    return { ...DEFAULT_ATMOSPHERE_SETTINGS }
  } catch {
    return { ...DEFAULT_ATMOSPHERE_SETTINGS }
  }
}

export function saveAtmosphereSettings(
  settings: AtmosphereSettings,
  storage: StorageLike | null = defaultStorage(),
): AtmosphereSettings {
  const normalized = normalizeAtmosphereSettings(settings)
  try {
    storage?.setItem(ATMOSPHERE_SETTINGS_KEY, JSON.stringify(normalized))
  } catch {
    // Private mode and exhausted storage must not break the game.
  }
  return normalized
}

/**
 * Тема сцены → место с записью. Флагов боя и финала здесь больше нет: бой не
 * переносит отряд в другое место, и звучать он обязан тем же лесом или склепом.
 */
export function normalizeAtmosphereMood(value: unknown): AtmosphereMood {
  const normalized = String(value ?? '').trim().toLowerCase()
  if ((ATMOSPHERE_MOODS as readonly string[]).includes(normalized)) return normalized as AtmosphereMood
  if (/temple|altar|shrine|храм|свят|алтар/ui.test(normalized)) return 'temple'
  if (/crypt|grave|tomb|склеп|могил|кладбищ/ui.test(normalized)) return 'crypt'
  if (/cave|cavern|подзем|пещер|шахт/ui.test(normalized)) return 'cave'
  if (/forest|wood|лес|роща|чащ/ui.test(normalized)) return 'forest'
  if (/road|trail|дорог|тракт|путь/ui.test(normalized)) return 'road'
  if (/settlement|village|town|city|тавер|деревн|город|поселен/ui.test(normalized)) return 'settlement'
  return 'building'
}

function browserAudioContextFactory(): AudioContext | null {
  const scope = globalThis as typeof globalThis & {
    webkitAudioContext?: typeof AudioContext
  }
  const Constructor = globalThis.AudioContext ?? scope.webkitAudioContext
  return Constructor ? new Constructor() : null
}

export function createAtmosphereAudio(options: {
  settings?: AtmosphereSettings
  storage?: StorageLike | null
  audioContextFactory?: AudioContextFactory
} = {}): AtmosphereAudio {
  const storage = options.storage === undefined ? defaultStorage() : options.storage
  const factory = options.audioContextFactory ?? browserAudioContextFactory
  let settings = normalizeAtmosphereSettings(options.settings ?? loadAtmosphereSettings(storage))
  let context: AudioContext | null = null
  let ambientBus: GainNode | null = null
  let currentLayer: AmbientLayer | null = null
  let desiredMood: AtmosphereMood = 'building'
  let waiting = false
  // Во сколько раз тише играет фон на текущем экране. Единица — игровая
  // комната; до неё звук приглушён, потому что игрок ещё читает и печатает.
  let screenAttenuation = 1
  // Приглушение под боевым звуком: глубина и момент AudioContext, до которого
  // оно держится. Это множитель поверх громкости игрока, как и экран.
  let duckDepth = 0
  let duckUntil = 0
  // Проверка музыки: до этого момента AudioContext выключенная музыка звучит
  // на выбранной громкости, потом шина плавно возвращается к тишине.
  let previewUntil = 0
  let disposed = false
  const activeSources = new Set<AudioScheduledSourceNode>()

  const remember = () => {
    settings = saveAtmosphereSettings(settings, storage)
    return { ...settings }
  }

  const track = <T extends AudioScheduledSourceNode>(source: T): T => {
    activeSources.add(source)
    source.addEventListener('ended', () => activeSources.delete(source), { once: true })
    return source
  }

  const updateBus = (at = context?.currentTime ?? 0, glideSeconds = 0.025) => {
    if (!ambientBus) return
    // Приглушение экрана — множитель поверх пользовательской громкости, а не
    // её замена: настройка звука остаётся единственным местом, где игрок
    // задаёт уровень, а экран лишь решает, во сколько раз тише сейчас уместно.
    const previewing = settings.muted && previewUntil > at
    const ambient = settings.muted && !previewing ? 0 : settings.ambientVolume * (waiting ? 0.62 : 1) * screenAttenuation
    ambientBus.gain.cancelScheduledValues(at)
    const duckScale = atmosphereDuckScale(duckDepth, duckUntil, at)
    if (duckScale < 1) {
      ambientBus.gain.setTargetAtTime(ambient * duckScale, at, Math.min(glideSeconds, DUCK_ATTACK_SECONDS))
      ambientBus.gain.setTargetAtTime(ambient, duckUntil, DUCK_RELEASE_SECONDS)
    } else {
      ambientBus.gain.setTargetAtTime(ambient, at, glideSeconds)
    }
    // Конец проверки при выключенной музыке: фон гаснет сам, без вызова.
    if (previewing) ambientBus.gain.setTargetAtTime(0, previewUntil, PREVIEW_RELEASE_SECONDS)
  }

  /**
   * Записанные петли грузятся лениво, при первом запросе места. Пока файл
   * летит по сети, продолжает звучать прежнее место — не тишина и не синтез:
   * смена петли происходит уже готовым кроссфейдом, когда буфер раскодирован
   * и настроение к тому моменту не сменилось. Неудача загрузки запоминается,
   * чтобы не долбить сервер на каждой смене сцены; место без записи молчит.
   */
  const ambienceBuffers = new Map<AtmosphereMood, AudioBuffer>()
  const ambienceFailed = new Set<AtmosphereMood>()
  const ambienceLoading = new Map<AtmosphereMood, Promise<AudioBuffer | null>>()

  const loadAmbience = (mood: AtmosphereMood): Promise<AudioBuffer | null> => {
    const ready = ambienceBuffers.get(mood)
    if (ready) return Promise.resolve(ready)
    if (!context || disposed || ambienceFailed.has(mood)) return Promise.resolve(null)
    const pending = ambienceLoading.get(mood)
    if (pending) return pending
    const audioContext = context
    const request = (async () => {
      try {
        const response = await fetch(`/assets/audio/ambience/${mood}.ogg`)
        if (!response.ok) throw new Error(`ambience ${mood}: ${response.status}`)
        const encoded = await response.arrayBuffer()
        const decoded = await audioContext.decodeAudioData(encoded)
        if (disposed) return null
        ambienceBuffers.set(mood, decoded)
        // Настроение могло смениться, пока файл летел: запускаем только то,
        // что должно играть прямо сейчас.
        if (desiredMood === mood) startAmbientLayer(mood, 1.2)
        return decoded
      } catch {
        ambienceFailed.add(mood)
        return null
      } finally {
        ambienceLoading.delete(mood)
      }
    })()
    ambienceLoading.set(mood, request)
    return request
  }

  const startAmbientLayer = (mood: AtmosphereMood, fadeSeconds: number) => {
    if (!context || !ambientBus || disposed) return
    if (currentLayer?.mood === mood) return
    const recorded = ambienceBuffers.get(mood)
    if (!recorded) {
      void loadAmbience(mood)
      return
    }
    const now = context.currentTime
    const duration = Math.max(0.05, Math.min(8, fadeSeconds))
    const layerGain = context.createGain()
    layerGain.gain.setValueAtTime(0, now)
    layerGain.gain.linearRampToValueAtTime(1, now + duration)
    layerGain.connect(ambientBus)

    const player = track(context.createBufferSource())
    const gain = context.createGain()
    player.buffer = recorded
    player.loop = true
    gain.gain.setValueAtTime(RECORDED_AMBIENCE_LEVEL, now)
    player.connect(gain).connect(layerGain)
    player.start(now)

    const previous = currentLayer
    currentLayer = { mood, gain: layerGain, sources: [player] }
    if (previous) {
      previous.gain.gain.cancelScheduledValues(now)
      previous.gain.gain.setValueAtTime(previous.gain.gain.value, now)
      previous.gain.gain.linearRampToValueAtTime(0, now + duration)
      for (const source of previous.sources) {
        try { source.stop(now + duration + 0.05) } catch {}
      }
    }
  }

  const unlock = async (): Promise<boolean> => {
    if (disposed) return false
    if (!context) {
      try {
        context = factory()
      } catch {
        return false
      }
      if (!context) return false
      ambientBus = context.createGain()
      ambientBus.connect(context.destination)
      updateBus(context.currentTime)
    }
    try {
      if (context.state !== 'running' && context.state !== 'closed') await context.resume()
    } catch {
      return false
    }
    if (!currentLayer) startAmbientLayer(desiredMood, 0.25)
    return context.state === 'running'
  }

  return {
    unlock,
    async preview(seconds = PREVIEW_SECONDS) {
      if (!(await unlock()) || !context) return false
      const mood = desiredMood
      const recorded = await loadAmbience(mood)
      if (!recorded || disposed || !context || !ambientBus) return false
      // Петля уже могла звучать беззвучно (музыка выключена) — тогда новый
      // слой не нужен; иначе она стартует из готового буфера.
      if (desiredMood === mood) startAmbientLayer(mood, 0.25)
      if (currentLayer?.mood !== mood) return false
      const now = context.currentTime
      const hold = Number.isFinite(Number(seconds)) ? Math.max(1, Math.min(10, Number(seconds))) : PREVIEW_SECONDS
      previewUntil = now + hold
      updateBus(now, 0.12)
      return true
    },
    isUnlocked() {
      return context?.state === 'running'
    },
    setMood(mood, fadeSeconds = 1.4) {
      if (disposed || !(ATMOSPHERE_MOODS as readonly string[]).includes(mood)) return
      if (desiredMood === mood && currentLayer?.mood === mood) return
      desiredMood = mood
      if (context) startAmbientLayer(mood, fadeSeconds)
    },
    setWaiting(value) {
      const next = value === true
      if (waiting === next) return
      waiting = next
      updateBus(context?.currentTime ?? 0, 0.45)
    },
    setScreenAttenuation(value) {
      const next = Math.max(0, Math.min(1, Number(value)))
      if (!Number.isFinite(next) || screenAttenuation === next) return
      screenAttenuation = next
      // Плавно: резкий обрыв фона на открытии окна кампаний слышен как сбой.
      updateBus(context?.currentTime ?? 0, 0.35)
    },
    duck(depth, holdSeconds) {
      if (disposed || !context || !ambientBus || settings.muted) return
      const nextDepth = Math.max(0, Math.min(MAX_DUCK_DEPTH, Number(depth)))
      const hold = Math.max(0, Math.min(MAX_DUCK_HOLD_SECONDS, Number(holdSeconds)))
      if (!Number.isFinite(nextDepth) || !Number.isFinite(hold) || nextDepth <= 0 || hold <= 0) return
      const now = context.currentTime
      // Истёкшее приглушение не наследуется: новая глубина считается с нуля.
      if (duckUntil <= now) duckDepth = 0
      duckDepth = Math.max(duckDepth, nextDepth)
      duckUntil = Math.max(duckUntil, now + hold)
      updateBus(now, DUCK_ATTACK_SECONDS)
    },
    setAmbientVolume(volume) {
      settings = { ...settings, ambientVolume: clampAtmosphereVolume(volume, settings.ambientVolume) }
      updateBus()
      return remember()
    },
    setMuted(muted) {
      settings = { ...settings, muted: muted === true }
      // «Без звука» действует сразу, в том числе посреди проверки.
      previewUntil = 0
      updateBus()
      return remember()
    },
    getSettings() {
      return { ...settings }
    },
    async dispose() {
      if (disposed) return
      disposed = true
      const now = context?.currentTime ?? 0
      for (const source of activeSources) {
        try { source.stop(now) } catch {}
      }
      activeSources.clear()
      currentLayer = null
      ambientBus?.disconnect()
      ambientBus = null
      if (context && context.state !== 'closed') {
        try { await context.close() } catch {}
      }
      context = null
    },
  }
}
