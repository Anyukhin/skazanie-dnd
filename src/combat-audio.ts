import { attackOutcome, attackVisualStyleForActor, strikeImpactProgress, strikeLaunchProgress, strikeUsesProjectile, type AttackActorVisual, type AttackOutcome, type AttackVisualStyle, type CombatAnimationCue, type SpellAnimationCue } from './combat-animation'
import { spellEffectPalette, spellIdFromEffect, type MagicSchool, type SpellSoundFamily } from './spell-effects'
import { actionAudioFamily, actionAudioKeyCandidates, moveStepAudioPlan, type ActionAudioFamily } from './action-audio'
import type { BoardPoint } from './combat-animation'
import { combatCastGestureShare, spellEffectTime } from './astohan-combat-motion'
import { SPELL_AUDIO_OFFSET_MS, SPELL_AUDIO_TRIM_DB, spellAudioFamilyKindKey, spellAudioMix, spellAudioMotif, spellAudioProfileKey, spellAudioSignature, spellLayerDelayMs, type SpellAudioMix } from './spell-audio'

export type CombatAudioPhase = 'start' | 'launch' | 'contact' | 'complete'

export type CombatAudioSettings = {
  muted: boolean
  effectsVolume: number
}

/**
 * Эффекты по умолчанию звучат тихо (решение владельца 5 декабря 2026): новый
 * игрок слышит удар и шаг, не открывая настроек. Сохранённый выбор игрока
 * живёт в `src/atmosphere-audio.ts` (`effectsVolume`, `effectsMuted`).
 */
export const DEFAULT_COMBAT_AUDIO_SETTINGS: Readonly<CombatAudioSettings> = Object.freeze({
  muted: false,
  effectsVolume: 0.25,
})

export type CombatAudioProfile = {
  key: string
  url: string
  candidates: string[]
  clipIds: string[]
}

export type CombatAudioClip = {
  url: string
  durationMs?: number
  /** Источник записи; у склейки — источник с условием атрибуции, если он есть. */
  sourceId?: string
  /** Все источники склейки нескольких записей (`docs/audio-combat-sources.md`). */
  sourceIds?: readonly string[]
}

export type CombatAudioStructuredManifest = {
  version: 1
  clips: Readonly<Record<string, CombatAudioClip>>
  profiles: Readonly<Record<string, Readonly<Record<string, string | readonly string[]>>>>
  /**
   * Звуки действий вне боевых реплик (`src/action-audio.ts`): ключ → id
   * клипов из того же `clips`. Раздел необязателен; без него действия молчат.
   */
  actions?: Readonly<Record<string, string | readonly string[]>>
}

/** Единственный runtime-контракт записанных боевых клипов. */
export type CombatAudioManifest = CombatAudioStructuredManifest

/**
 * Положение источника звука на экране: панорама -1 (слева) … 1 (справа) и
 * множитель громкости 0…1 для далёкого или ушедшего за кадр события. Это
 * обработка записи, а не синтез: сигнал по-прежнему берётся только из файла.
 */
export type CombatAudioSpatial = {
  pan?: number
  gain?: number
}

export type CombatAudioCueOptions = {
  /** 3D отводит начало такта жесту заклинателя, 2D сразу показывает эффект. */
  castGesture?: boolean
  /** Прослушивание в выборе действия не блокирует подтверждённое событие. */
  preview?: boolean
  /** Публичный снимок actor нужен для профиля natural/beast атаки. */
  actor?: AttackActorVisual | null
  /**
   * Экранное положение исполнителя (`source`: cast/launch) и цели (`target`:
   * contact). Без него звук остаётся по центру и без ослабления.
   */
  spatial?: {
    source?: CombatAudioSpatial | null
    target?: CombatAudioSpatial | null
  } | null
}

/** Просьба приглушить атмосферную петлю на время громкого боевого звука. */
export type CombatAudioDuckRequest = {
  /** Доля, на которую убирается фон: 0 — не трогать, .5 — вдвое тише. */
  depth: number
  holdMs: number
}

export type CombatAudioLoader = (url: string, context: AudioContext) => Promise<AudioBuffer>
export type CombatAudioContextFactory = () => AudioContext | null
export type CombatAudioTimer = ReturnType<typeof setTimeout>

export type CombatAudioSchedule = {
  id: string
  cancel(): void
}

export type CombatAudioActionOptions = {
  /** Положение источника на экране; без него — по центру. */
  spatial?: CombatAudioSpatial | null
  /** Устойчивый seed разброса; без него каждое нажатие звучит чуть иначе. */
  seed?: string
}

export type CombatAudioStepOptions = {
  /** Ключ шага по клетке (`stepAudioKeyForCell`); `null` — клетка молчит. */
  keyAt: (point: BoardPoint) => string | null | undefined
  /** Положение шага на экране в момент звучания, а не планирования. */
  spatialAt?: (point: BoardPoint) => CombatAudioSpatial | null | undefined
  /** Кривая хода доски, чтобы шаг попадал в кадр перехода клетки. */
  easing?: (progress: number) => number
}

export type CombatAudio = {
  unlock(): Promise<boolean>
  isUnlocked(): boolean
  schedule(cue: CombatAnimationCue, options?: CombatAudioCueOptions): CombatAudioSchedule | null
  /**
   * Звук действия (`src/action-audio.ts`) из раздела `actions` манифеста.
   * `false` — тишина: нет записи, звук выключен, вкладка скрыта, контекст не
   * открыт жестом или повтор слишком частый. Исключений не бросает.
   */
  playAction(key: string, options?: CombatAudioActionOptions): Promise<boolean>
  /** Шаги подтверждённого перемещения: по звуку на клетку маршрута. */
  scheduleSteps(cue: CombatAnimationCue, options: CombatAudioStepOptions): CombatAudioSchedule | null
  playCue(cue: CombatAnimationCue, phase?: CombatAudioPhase, options?: CombatAudioCueOptions): Promise<boolean>
  preload(cues: readonly CombatAnimationCue[]): Promise<void>
  cancel(id?: string): void
  setMuted(muted: boolean): CombatAudioSettings
  /**
   * Проверка эффектов по кнопке «Проверить»: одна короткая запись удара на
   * выбранной громкости — даже если эффекты выключены. Вызывается из жеста и
   * заодно разблокирует Web Audio. `true` — запись загружена и запущена.
   */
  preview(): Promise<boolean>
  setVolume(volume: number): CombatAudioSettings
  setEffectsVolume(volume: number): CombatAudioSettings
  setVisible(visible: boolean): void
  getSettings(): CombatAudioSettings
  dispose(): Promise<void>
}

export const COMBAT_AUDIO_MANIFEST_URL = '/assets/audio/combat/manifest.json'
const CACHE_LIMIT = 12
const DEDUPE_LIMIT = 2048
export const COMBAT_AUDIO_VOICE_LIMIT = 8
const PHASE_MIN_WINDOW_MS = 120
const MAX_AUDIO_TAIL_MS = 1_400
const FADE_MIN_MS = 20
const FADE_MAX_MS = 40
/** Обрезанный окном длинный клип (лечение, щит) уходит мягко, а не щелчком. */
const TRUNCATED_FADE_MAX_MS = 260
/** Перехват голоса лимитом полифонии — короткий спад вместо щелчка. */
const STEAL_FADE_S = .015
/** Одна запись звучит не больше чем двумя голосами одновременно. */
export const COMBAT_AUDIO_CLIP_VOICE_LIMIT = 2

/**
 * Уровни фаз относительно попадания, дБ. Все записи пакета приведены к одной
 * громкости (-18 LUFS), поэтому иерархию «замах тише удара, крит громче»
 * задаёт воспроизведение: иначе подготовка заклинания звучит как его взрыв.
 */
export const COMBAT_AUDIO_PHASE_LEVEL_DB: Readonly<Record<string, number>> = Object.freeze({
  cast: -5,
  launch: -3,
  impact: 0,
  critical: 2,
  blocked: -2,
  miss: -4,
  complete: -6,
  step: -8,
  /** Падение без своего профиля звучит записью `death:fall` раздела `actions`. */
  death: -1,
})

/**
 * Уровни звуков действий относительно попадания, дБ, по семейству ключа
 * (`actionAudioFamily`). Записи приводятся к тем же -18 LUFS, что и боевые,
 * поэтому иерархию снова задаёт воспроизведение:
 * - `ui` (-16) — отклик кнопки слышен рядом с речью и не спорит с боем:
 *   щелчок на уровне удара утомляет за десяток нажатий;
 * - `step` (-14) — шаги идут сериями по пять-десять, громче — шум под ногами
 *   заглушает удар, который за ними следует;
 * - `dice` (-9) и `loot` (-9) — событие для всего стола, но не удар;
 * - `chest` (-7), `door` (-6) — скрип и стук предмета мира, чуть тише удара;
 * - `turn` (-5) — «твой ход» должен быть замечен, но не громче попадания;
 * - `death` (-1) — падение тела сопоставимо с ударом, который его вызвал.
 */
export const COMBAT_AUDIO_ACTION_LEVEL_DB: Readonly<Record<ActionAudioFamily, number>> = Object.freeze({
  ui: -16,
  step: -14,
  dice: -9,
  loot: -9,
  chest: -7,
  door: -6,
  turn: -5,
  alarm: -5,
  death: COMBAT_AUDIO_PHASE_LEVEL_DB.death,
})

/**
 * Наименьший промежуток между двумя звуками одного семейства, мс. Шаг по
 * клетке у длинного пути идёт раз в ~100 мс, а двойной щелчок — ещё чаще:
 * без порога это пулемёт. Ход и падение не повторяются чаще смысла.
 */
export const COMBAT_AUDIO_ACTION_THROTTLE_MS: Readonly<Record<ActionAudioFamily, number>> = Object.freeze({
  ui: 70,
  step: 90,
  dice: 250,
  loot: 200,
  chest: 200,
  door: 200,
  turn: 1_500,
  alarm: 1_500,
  death: 120,
})

/** Действия не приглушают атмосферу — кроме падения, у него вес удара. */
const ACTION_DUCK_DEPTH: Readonly<Partial<Record<ActionAudioFamily, number>>> = Object.freeze({ death: .3 })
/** Шаг, чей таймер проспал фоновую вкладку дольше этого, уже не звучит. */
const STEP_STALE_MS = 250
/** Подложка крита (`criticalLayer`) — тело удара под основной записью. */
const CRITICAL_LAYER_LEVEL_DB = -5
/** Случайный разброс повтора: ±5 % скорости и ±1.5 дБ громкости. */
export const COMBAT_AUDIO_RATE_SPREAD = .05
export const COMBAT_AUDIO_GAIN_SPREAD_DB = 1.5
/** Крит звучит чуть ниже — тяжелее, но в пределах естественного разброса. */
const CRITICAL_RATE = .97
/** Панорама не уходит в один канал: в наушниках жёсткий край режет слух. */
export const COMBAT_AUDIO_MAX_PAN = .7
const MIN_SPATIAL_GAIN = .5
/** Насколько убирается атмосфера под громкой фазой. */
const DUCK_DEPTH: Readonly<Record<string, number>> = Object.freeze({ impact: .35, critical: .5, blocked: .3, death: ACTION_DUCK_DEPTH.death ?? 0 })

/**
 * Профили намеренно конечны: сотни карт заклинаний делят записанный звук по
 * семейству, виду показа и фазе (`spell:<семья>:<вид>`, затем
 * `spell:<семья>`); свой профиль `spell-id:<id>` есть только у заклинаний со
 * своим образцовым эффектом (`src/spell-audio.ts`). `soundFamily` — общий
 * контракт с визуальным renderer; earth/wind/water/swarm/weapon не сводятся к
 * utility.
 */
export const COMBAT_AUDIO_FAMILIES: readonly SpellSoundFamily[] = [
  'flame', 'frost', 'electric', 'thunder', 'acid', 'poison', 'necrotic',
  'radiant', 'force', 'psychic', 'healing', 'ward', 'control', 'teleport',
  'summon', 'illusion', 'divination', 'light', 'darkness', 'environment',
  'enchantment', 'restoration', 'invisibility', 'flight', 'mobility',
  'transmutation', 'communication', 'earth', 'wind', 'water', 'swarm',
  'weapon', 'utility', 'silence',
] as const

/** Полный union физического renderer; manifest обязан иметь profile для каждого. */
export const COMBAT_AUDIO_ATTACK_STYLES: readonly AttackVisualStyle[] = [
  'slash', 'pierce', 'bludgeon', 'unarmed', 'natural', 'bow', 'crossbow',
  'sling', 'dart', 'firearm', 'wand', 'net', 'thrown',
] as const

export const DEFAULT_COMBAT_AUDIO_MANIFEST: CombatAudioManifest = Object.freeze({ version: 1, clips: {}, profiles: {} })

function clampVolume(value: unknown, fallback: number): number {
  const number = Number(value)
  if (!Number.isFinite(number)) return fallback
  return Math.max(0, Math.min(1, number))
}

export function normalizeCombatAudioSettings(value: unknown): CombatAudioSettings {
  const source = value && typeof value === 'object' && !Array.isArray(value)
    ? value as Partial<CombatAudioSettings>
    : {}
  return {
    muted: source.muted === true,
    effectsVolume: clampVolume(source.effectsVolume, DEFAULT_COMBAT_AUDIO_SETTINGS.effectsVolume),
  }
}

function defaultAudioContextFactory(): AudioContext | null {
  const scope = globalThis as typeof globalThis & { webkitAudioContext?: typeof AudioContext }
  const Constructor = globalThis.AudioContext ?? scope.webkitAudioContext
  return Constructor ? new Constructor() : null
}

function defaultLoader(url: string, context: AudioContext): Promise<AudioBuffer> {
  return fetch(url).then((response) => {
    if (!response.ok) throw new Error(`combat audio ${response.status}`)
    return response.arrayBuffer()
  }).then((encoded) => context.decodeAudioData(encoded))
}

function isSpellCue(cue: CombatAnimationCue): cue is SpellAnimationCue {
  return cue.kind === 'projectile' || cue.kind === 'burst' || cue.kind === 'beam'
    || cue.kind === 'aura' || cue.kind === 'channel'
}

function cueIsHidden(cue: CombatAnimationCue): boolean {
  const candidate = cue as CombatAnimationCue & {
    hidden?: boolean
    visible?: boolean
    visibility?: string
  }
  return candidate.hidden === true || candidate.visible === false
    || candidate.visibility === 'hidden' || candidate.visibility === 'gm_only'
}

/**
 * Заклинание без смысловой семьи (неизвестный id, палитра «по школе») раньше
 * всегда звучало `spell:utility`, а профиль `spell:school` никто не читал.
 * Теперь школа выбирает ближайший записанный материал.
 */
export const COMBAT_AUDIO_SCHOOL_FAMILIES: Readonly<Record<MagicSchool, SpellSoundFamily>> = Object.freeze({
  abjuration: 'ward',
  conjuration: 'summon',
  divination: 'divination',
  enchantment: 'enchantment',
  evocation: 'force',
  illusion: 'illusion',
  necromancy: 'necrotic',
  transmutation: 'transmutation',
})

/**
 * Свой профиль заклинания — только там, где у него свой эффект: тот же вид
 * такта и без подмены стихии (`visualFamily`: выбранная стихия звучит
 * семейством этой стихии, а не материалом образца).
 */
function spellSignatureCandidates(cue: SpellAnimationCue): string[] {
  if (cue.visualFamily || !spellAudioSignature(cue)) return []
  return [spellAudioProfileKey(spellIdFromEffect(cue.spellId))]
}

function spellSoundFamilyCandidates(cue: SpellAnimationCue): string[] {
  const damageType = 'damageType' in cue ? cue.damageType : undefined
  // Пустой вид урона не передаётся: иначе он затирает вид урона из каталога, и
  // звук расходится с картинкой (`chromatic-orb` без выбора звучал кислотой).
  const hints = {
    school: cue.school,
    ...(damageType ? { damageType } : {}),
    ...(cue.visualFamily ? { visualFamily: cue.visualFamily } : {}),
  } as Parameters<typeof spellEffectPalette>[1]
  const palette = spellEffectPalette(cue.spellId, {
    ...hints,
  })
  const own = spellSignatureCandidates(cue)
  // Известная семья не проваливается в соседнюю: вид показа лишь уточняет её,
  // а фаза из `silentPhases` (например, у `silence`) обрывает поиск тишиной.
  if (palette.soundFamily) return [...own, spellAudioFamilyKindKey(palette.soundFamily, cue.kind), `spell:${palette.soundFamily}`]
  const bySchool = COMBAT_AUDIO_SCHOOL_FAMILIES[cue.school]
  return [...own, ...(bySchool ? [`spell:${bySchool}`] : []), 'spell:school', 'spell:utility']
}

function profileCandidates(cue: CombatAnimationCue, actor?: AttackActorVisual | null): string[] {
  if (isSpellCue(cue)) return spellSoundFamilyCandidates(cue)
  if (cue.kind === 'strike') return [`attack:${attackVisualStyleForActor(cue, actor)}`]
  if (cue.kind === 'impact') return [`impact:${cue.tone}`, 'impact']
  if (cue.kind === 'death') return ['death']
  if (cue.kind === 'condition') return cue.condition === 'shove' ? ['attack:unarmed'] : ['condition']
  if (cue.kind === 'move') return ['move']
  return ['combat:unknown']
}

function explicitSpellMiss(cue: SpellAnimationCue): boolean | null {
  const values = Object.values(cue.targetOutcomes ?? {}) as AttackOutcome[]
  if (!values.length) return null
  if (values.some((value) => value === 'hit' || value === 'critical')) return false
  if (values.every((value) => value === 'miss' || value === 'blocked')) return true
  return null
}

function spellHasCritical(cue: SpellAnimationCue): boolean {
  return Object.values(cue.targetOutcomes ?? {}).some((value) => value === 'critical')
}

function profilePhaseAliases(cue: CombatAnimationCue, phase: CombatAudioPhase): string[] {
  if (cue.kind === 'condition' && cue.condition === 'shove' && phase === 'contact') return [cue.resisted ? 'blocked' : 'impact']
  if (cue.kind === 'strike' && phase === 'contact') {
    const outcome = attackOutcome(cue)
    return outcome === 'hit' ? ['impact'] : [outcome, 'impact']
  }
  if (isSpellCue(cue) && phase === 'contact' && explicitSpellMiss(cue) === true) {
    return Object.values(cue.targetOutcomes ?? {}).every(value => value === 'blocked') ? ['blocked', 'miss'] : ['miss']
  }
  if (isSpellCue(cue) && phase === 'complete' && explicitSpellMiss(cue)
    && spellAudioSignature(cue)?.steps.some(step => step.phase === phase && step.needsContact)) return []
  if (isSpellCue(cue) && phase === 'contact' && spellHasCritical(cue)) return ['critical', 'impact']
  if (phase === 'start') return ['cast']
  if (phase === 'contact') return ['impact']
  if (phase === 'complete') return ['complete']
  return ['launch']
}

function phaseClipIds(profile: Readonly<Record<string, string | readonly string[]>> | undefined, phase: string): string[] {
  const value = profile?.[phase]
  return Array.isArray(value) ? value.filter((clipId) => typeof clipId === 'string' && clipId) : typeof value === 'string' && value ? [value] : []
}

/** Фаза объявлена намеренной тишиной профиля: дальше по цепочке не искать. */
function phaseIsSilent(profile: Readonly<Record<string, string | readonly string[]>>, phase: string): boolean {
  return phaseClipIds(profile, 'silentPhases').includes(phase)
}

function profileClipIds(
  manifest: CombatAudioManifest,
  keys: readonly string[],
  phases: readonly string[],
): { key: string; clipIds: string[]; soundPhase: string } {
  for (const key of keys) {
    const profile = manifest.profiles[key]
    if (!profile) continue
    for (const phase of phases) {
      const clipIds = phaseClipIds(profile, phase)
      if (clipIds.length) return { key, clipIds, soundPhase: phase }
      if (phaseIsSilent(profile, phase)) return { key, clipIds: [], soundPhase: phase }
    }
  }
  return { key: keys[0] ?? 'combat:unknown', clipIds: [], soundPhase: phases[0] ?? 'impact' }
}

function unique(values: readonly string[]): string[] {
  return [...new Set(values)]
}

/**
 * Записи кнопки «Проверить» у эффектов: удар мечом, «Молния», «Огненный
 * снаряд» — короткие и узнаваемые, из тех же профилей, что звучат в бою.
 * Повторное нажатие берёт следующую, чтобы игрок услышал разные эффекты.
 */
export const COMBAT_AUDIO_PREVIEW_PROFILES: readonly (readonly [string, string])[] = Object.freeze([
  ['attack:slash', 'impact'],
  ['spell-id:lightning-bolt', 'impact'],
  ['spell-id:fire-bolt', 'impact'],
] as const)

/**
 * Клипы проверки по порядку попыток: сначала профиль под номером `attempt`,
 * затем остальные по кругу. Пустой список — в манифесте нет ни одной записи
 * проверки, и кнопка честно сообщит, что звук не загрузился.
 */
export function combatAudioPreviewClipIds(manifest: CombatAudioManifest | null | undefined, attempt = 0): string[] {
  if (!manifest?.profiles || !manifest.clips) return []
  const count = COMBAT_AUDIO_PREVIEW_PROFILES.length
  const start = ((Math.floor(Number(attempt)) || 0) % count + count) % count
  const ids: string[] = []
  for (let offset = 0; offset < count; offset += 1) {
    const [key, phase] = COMBAT_AUDIO_PREVIEW_PROFILES[(start + offset) % count]
    const profile = manifest.profiles[key]
    if (!profile) continue
    for (const clipId of phaseClipIds(profile, phase)) if (clipUrl(manifest, clipId)) ids.push(clipId)
  }
  return unique(ids)
}

function clipUrl(manifest: CombatAudioManifest, clipId: string): string {
  const clip = manifest.clips[clipId]
  if (!clip || typeof clip.url !== 'string') return ''
  const url = clip.url.trim()
  if (!url) return ''
  return url.startsWith('/') || /^https?:\/\//u.test(url) ? url : `/assets/${url.replace(/^assets\//u, '')}`
}

function profileUrls(manifest: CombatAudioManifest, clipIds: readonly string[]): string[] {
  return clipIds.map((clipId) => clipUrl(manifest, clipId)).filter(Boolean)
}

export type CombatAudioResolvedProfile = CombatAudioProfile & {
  /**
   * Задуманный исход фазы (`cast`, `impact`, `critical`, `miss`…). По нему
   * выбирается уровень: крит без своей записи звучит записью попадания, но
   * громче.
   */
  intent: string
  /** Фаза manifest, из которой реально взяты клипы. */
  soundPhase: string
  /** Подложка крита из `criticalLayer` или второй голос заклинания. */
  layerClipIds: string[]
  layerUrls: string[]
  mix?: SpellAudioMix
}

export function combatAudioProfile(
  cue: CombatAnimationCue,
  phase: CombatAudioPhase = 'start',
  manifest: CombatAudioManifest = DEFAULT_COMBAT_AUDIO_MANIFEST,
  options: Pick<CombatAudioCueOptions, 'actor'> = {},
): CombatAudioResolvedProfile {
  const candidates = unique(profileCandidates(cue, options.actor))
  const aliases = profilePhaseAliases(cue, phase)
  let resolved = profileClipIds(manifest, candidates, aliases)
  // Отражение магии звучит закрывающимся оберегом. Если его нет в пакете,
  // остаётся обычный промах. Объявленную тишину профиля не заменяем.
  if (isSpellCue(cue) && aliases[0] === 'blocked' && resolved.soundPhase === 'miss' && resolved.clipIds.length) {
    const ward = profileClipIds(manifest, ['spell:ward'], ['cast'])
    if (profileUrls(manifest, ward.clipIds).length) resolved = ward
  }
  const rise = cue.kind === 'condition' && cue.condition === 'stand-up'
  const prone = cue.kind === 'condition' && cue.condition === 'prone'
  if ((phase === 'contact' && (rise || prone)) || (!resolved.clipIds.length && cue.kind === 'death' && phase === 'start')) {
    // Своего профиля у падения нет: его записывает раздел действий. Звучит
    // тем же путём реплики (дедупликация, отмена, окно), но уровнем падения.
    const action = combatAudioActionClips(manifest, rise ? 'step:earth' : 'death:fall')
    if (action.clipIds.length) {
      const urls = profileUrls(manifest, action.clipIds)
      return {
        key: `action:${action.key}`,
        url: urls[0] ?? '',
        candidates: urls,
        clipIds: action.clipIds,
        intent: rise ? 'step' : 'death',
        soundPhase: 'action',
        layerClipIds: [],
        layerUrls: [],
      }
    }
  }
  const urls = profileUrls(manifest, resolved.clipIds)
  const intent = aliases[0] ?? resolved.soundPhase
  const criticalLayer = intent === 'critical' && resolved.clipIds.length
    ? phaseClipIds(manifest.profiles[resolved.key], 'criticalLayer').filter((clipId) => clipUrl(manifest, clipId))
    : []
  // Крит без собственной записи использует попадание вместе с его тембром
  // и поправкой уровня. Иначе +2 дБ накладывались на необработанный пик.
  const mix = isSpellCue(cue) && resolved.clipIds.length && intent !== 'miss' && intent !== 'blocked' && !criticalLayer.length
    ? spellAudioMix(cue, phase, resolved.clipIds) : undefined
  const layerClipIds = mix && !resolved.clipIds.includes(mix.clip) && clipUrl(manifest, mix.clip) ? [mix.clip] : criticalLayer
  return {
    key: resolved.key,
    url: urls[0] ?? '',
    candidates: urls,
    clipIds: resolved.clipIds,
    intent,
    soundPhase: resolved.soundPhase,
    layerClipIds,
    layerUrls: profileUrls(manifest, layerClipIds),
    mix,
  }
}

/**
 * Записи действия по ключу: первый из ключа и его запасных
 * (`actionAudioKeyCandidates`), у которого в разделе `actions` есть клип с
 * адресом. Нет раздела, ключа или клипа — пустой список, без исключений.
 */
export function combatAudioActionClips(
  manifest: CombatAudioManifest | null | undefined,
  key: string,
): { key: string; clipIds: string[] } {
  const actions = manifest?.actions
  if (!manifest || !actions || typeof actions !== 'object' || Array.isArray(actions)) return { key, clipIds: [] }
  for (const candidate of actionAudioKeyCandidates(key)) {
    const clipIds = phaseClipIds(actions, candidate).filter((clipId) => clipUrl(manifest, clipId))
    if (clipIds.length) return { key: candidate, clipIds }
  }
  return { key, clipIds: [] }
}

/** Линейный уровень действия по семейству ключа; неизвестный ключ — тишина. */
export function combatAudioActionGain(key: string): number {
  const family = actionAudioFamily(key)
  return family ? combatAudioDbToGain(COMBAT_AUDIO_ACTION_LEVEL_DB[family]) : 0
}

/** Линейный множитель громкости из децибел. */
export function combatAudioDbToGain(db: number): number {
  return Number.isFinite(db) ? 10 ** (db / 20) : 1
}

/** Уровень фазы по её задуманному исходу; неизвестный исход — как попадание. */
export function combatAudioPhaseGain(intent: string): number {
  return combatAudioDbToGain(COMBAT_AUDIO_PHASE_LEVEL_DB[intent] ?? 0)
}

/** FNV-1a: дешёвый устойчивый хеш строки для разброса без Math.random. */
function hashString(value: string): number {
  let hash = 0x811c9dc5
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash >>> 0
}

function unitFromHash(hash: number): number {
  // Перемешивание битов разводит соседние seed, отличающиеся одной цифрой.
  let value = hash ^ (hash >>> 16)
  value = Math.imul(value, 0x45d9f3b) >>> 0
  value ^= value >>> 16
  return (value >>> 0) / 0x1_0000_0000
}

export type CombatAudioVariation = {
  playbackRate: number
  gainDb: number
  gain: number
}

/**
 * Разброс одного проигрывания: серия ударов одним клипом не должна звучать
 * пулемётом. Значение выводится из seed (id реплики, фаза, клип), поэтому
 * повтор той же реплики звучит так же, а соседние удары — по-разному. Сдвиг
 * скорости воспроизведения — обработка записи, а не синтез.
 */
export function combatAudioVariation(seed: string, intent = 'impact'): CombatAudioVariation {
  const hash = hashString(String(seed))
  const rateUnit = unitFromHash(hash)
  const gainUnit = unitFromHash(hashString(`${seed}#gain`))
  const spreadRate = 1 + (rateUnit * 2 - 1) * COMBAT_AUDIO_RATE_SPREAD
  const playbackRate = Math.round(spreadRate * (intent === 'critical' ? CRITICAL_RATE : 1) * 10_000) / 10_000
  const gainDb = Math.round((gainUnit * 2 - 1) * COMBAT_AUDIO_GAIN_SPREAD_DB * 100) / 100
  return { playbackRate, gainDb, gain: combatAudioDbToGain(gainDb) }
}

/**
 * Порядок вариантов фазы: стартовый клип выбирается по seed и не совпадает с
 * только что звучавшим, остальные остаются запасными на случай ошибки загрузки.
 */
export function combatAudioClipOrder<T>(variants: readonly T[], seed: string, previous?: T): T[] {
  if (variants.length <= 1) return [...variants]
  let start = hashString(String(seed)) % variants.length
  if (previous !== undefined && variants[start] === previous) start = (start + 1) % variants.length
  return [...variants.slice(start), ...variants.slice(0, start)]
}

/** Горизонталь экрана → панорама с ограничением, чтобы звук не уходил в одно ухо. */
export function combatAudioStereoPan(screenX: number, viewportWidth: number): number {
  const width = Number(viewportWidth)
  const x = Number(screenX)
  if (!Number.isFinite(width) || width <= 0 || !Number.isFinite(x)) return 0
  const normalized = Math.max(0, Math.min(1, x / width)) * 2 - 1
  return Math.round(normalized * COMBAT_AUDIO_MAX_PAN * 1000) / 1000
}

/**
 * Экранная точка события → панорама и ослабление: центр кадра звучит полностью,
 * край — на ~2 дБ тише, событие за кадром — вдвое тише, но не молчит.
 */
export function combatAudioSpatialFromScreen(point: {
  x: number
  y: number
  width: number
  height: number
  visible?: boolean
}): Required<CombatAudioSpatial> {
  const width = Number(point.width)
  const height = Number(point.height)
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return { pan: 0, gain: 1 }
  const x = Number(point.x)
  const y = Number(point.y)
  if (!Number.isFinite(x) || !Number.isFinite(y)) return { pan: 0, gain: 1 }
  const pan = combatAudioStereoPan(x, width)
  const offscreen = point.visible === false || x < 0 || y < 0 || x > width || y > height
  if (offscreen) return { pan, gain: MIN_SPATIAL_GAIN }
  const nx = x / width * 2 - 1
  const ny = y / height * 2 - 1
  const distance = Math.min(1, Math.hypot(nx, ny) / Math.SQRT2)
  return { pan, gain: Math.round((1 - distance * .2) * 1000) / 1000 }
}

/** cast/launch звучат у исполнителя, contact — у цели (или у исполнителя, если цели нет). */
export function combatAudioPhaseSpatial(
  phase: CombatAudioPhase,
  spatial: CombatAudioCueOptions['spatial'],
): Required<CombatAudioSpatial> {
  const chosen = phase === 'contact' || phase === 'complete'
    ? spatial?.target ?? spatial?.source
    : spatial?.source ?? spatial?.target
  const pan = Number(chosen?.pan)
  const gain = Number(chosen?.gain)
  return {
    pan: Number.isFinite(pan) ? Math.max(-1, Math.min(1, pan)) : 0,
    gain: Number.isFinite(gain) ? Math.max(MIN_SPATIAL_GAIN, Math.min(1, gain)) : 1,
  }
}

/** Длина спада в конце голоса: обрезанный окном длинный клип уходит мягче. */
export function combatAudioFadeMs(playableMs: number, truncated: boolean): number {
  const playable = Math.max(1, Number(playableMs) || 0)
  if (truncated) return Math.min(TRUNCATED_FADE_MAX_MS, Math.max(FADE_MIN_MS, playable * .3))
  return Math.min(FADE_MAX_MS, Math.max(FADE_MIN_MS, playable * .18))
}

/** Насколько приглушить атмосферу под фазой; 0 — не трогать. */
export function combatAudioDuckDepth(intent: string): number {
  return DUCK_DEPTH[intent] ?? 0
}

export type CombatAudioPlanEntry = {
  cueId: string
  phase: CombatAudioPhase
  atMs: number
  windowMs: number
  profileKey: string
  clipIds: string[]
  urls: string[]
  layerClipIds: string[]
  layerUrls: string[]
  /** Задуманный исход фазы — по нему выбирается уровень. */
  intent: string
  /** Линейный уровень фазы относительно попадания. */
  level: number
  /**
   * Фаза не звучит, потому что следующая фаза стартует в тот же момент тем же
   * клипом: у снаряда cast и launch при t=0 иначе дают одну запись дважды.
   */
  duplicateOf?: CombatAudioPhase
}

function sameClipIds(left: readonly string[], right: readonly string[]): boolean {
  return left.length > 0 && left.length === right.length && left.every((clipId, index) => clipId === right[index])
}

function phaseLevel(profile: CombatAudioResolvedProfile, clipId: string): number {
  // Одна и та же резкая атака звука у двух вариантов попадания.
  const trim = profile.key.startsWith('spell:') ? SPELL_AUDIO_TRIM_DB[clipId] ?? 0
    : clipId === 'attack-thrust-impact' || clipId === 'attack-throw-impact' ? -2 : 0
  return combatAudioPhaseGain(profile.intent) * combatAudioDbToGain((profile.mix?.mainDb ?? 0) + trim)
}

/**
 * Фаза, которую поглощает следующая: тот же момент и те же клипы. Две копии
 * одной записи с разницей в миллисекунды звучат «фланжером» и громче вдвое.
 */
export function combatAudioDuplicatePhase(
  cue: CombatAnimationCue,
  phase: CombatAudioPhase,
  manifest: CombatAudioManifest,
  options: Pick<CombatAudioCueOptions, 'actor'> = {},
): CombatAudioPhase | undefined {
  const plan = phasePlan(cue)
  const index = plan.findIndex((entry) => entry.phase === phase)
  const current = plan[index]
  const next = plan[index + 1]
  if (!current || !next || next.progress !== current.progress) return undefined
  const currentClips = combatAudioProfile(cue, current.phase, manifest, options).clipIds
  const nextClips = combatAudioProfile(cue, next.phase, manifest, options).clipIds
  return sameClipIds(currentClips, nextClips) ? next.phase : undefined
}

/** План, которым пользуется runtime и которым можно проверить покрытие manifest. */
export function resolveCombatAudioPlan(
  cue: CombatAnimationCue,
  manifest: CombatAudioManifest,
  options: Pick<CombatAudioCueOptions, 'actor' | 'castGesture'> = {},
): CombatAudioPlanEntry[] {
  const plan = phasePlan(cue, options.castGesture)
  return plan.map(({ phase, progress }, index) => {
    const profile = combatAudioProfile(cue, phase, manifest, options)
    const duplicateOf = combatAudioDuplicatePhase(cue, phase, manifest, options)
    return {
      cueId: cue.id,
      phase,
      atMs: scheduleDelay(cue, progress),
      windowMs: phaseWindowMs(cue, index, plan),
      profileKey: profile.key,
      clipIds: profile.clipIds,
      urls: profile.candidates,
      layerClipIds: profile.layerClipIds,
      layerUrls: profile.layerUrls,
      intent: profile.intent,
      level: phaseLevel(profile, profile.clipIds[0]),
      ...(duplicateOf ? { duplicateOf } : {}),
    }
  })
}

type PhasePlanEntry = {
  phase: CombatAudioPhase
  progress: number
  /**
   * Доля такта, до которой звучит подготовка или полёт образцового эффекта:
   * до удара, а без удара — полным хвостом. Без поля окно — до следующей фазы.
   */
  holdUntil?: number
}

function phasePlan(cue: CombatAnimationCue, castGesture = false): PhasePlanEntry[] {
  const plan = effectPhasePlan(cue)
  if (!isSpellCue(cue)) return plan
  const gesture = castGesture ? combatCastGestureShare(cue) : 0
  // Сбор силы слышен с начала жеста. Выпуск, попадание, остаток и границы
  // их окон сдвигаются вместе с картинкой, без удлинения самого такта.
  const at = (progress: number) => progress === 0 || !Number.isFinite(progress)
    ? progress : gesture + (1 - gesture) * spellEffectTime(cue, progress)
  return plan.map(({ phase, progress, holdUntil }) => ({
    phase, progress: at(progress), holdUntil: holdUntil === undefined ? undefined : at(holdUntil),
  }))
}

function effectPhasePlan(cue: CombatAnimationCue): PhasePlanEntry[] {
  if (cue.kind === 'condition') {
    if (cue.condition === 'shove') return [{ phase: 'contact', progress: .38 }]
    if (cue.condition === 'prone') return [{ phase: 'contact', progress: .72 }]
    if (cue.condition === 'stand-up') return [{ phase: 'contact', progress: .48 }]
  }
  const signature = isSpellCue(cue) ? spellAudioSignature(cue) : null
  if (signature) {
    const missed = isSpellCue(cue) && explicitSpellMiss(cue)
    return signature.steps.filter(step => !missed || !step.needsContact).map(({ phase, progress }) => {
      if (phase === 'contact' || phase === 'complete') return { phase, progress }
      const contact = signature.steps.find((step) => step.phase === 'contact' && step.progress > progress)
      return { phase, progress, holdUntil: contact ? contact.progress : Number.POSITIVE_INFINITY }
    })
  }
  if (cue.kind === 'strike') {
    const plan: Array<{ phase: CombatAudioPhase; progress: number }> = [{ phase: 'start', progress: 0 }]
    if (strikeUsesProjectile(cue)) {
      plan.push({ phase: 'launch', progress: strikeLaunchProgress(cue) })
    }
    plan.push({ phase: 'contact', progress: strikeImpactProgress(cue) })
    return plan
  }
  // Первое прибытие у семейных эффектов. Обратная шкала familyBeat:
  // .08 и .35 у снаряда, .26 у луча, .52 у портала с точкой ухода.
  if (isSpellCue(cue) && spellAudioMotif(cue)) {
    if (cue.kind === 'projectile') return [
      { phase: 'start', progress: 0, holdUntil: .625 },
      { phase: 'launch', progress: .134 },
      { phase: 'contact', progress: .625 },
    ]
    if (cue.kind === 'beam') return [{ phase: 'start', progress: 0 }, { phase: 'contact', progress: .453 }]
    if (cue.kind === 'channel' || cue.kind === 'aura') {
      const portal = cue.kind === 'channel' && cue.channelType === 'teleport' && cue.from
      return [{ phase: 'start', progress: 0 }, { phase: 'contact', progress: portal ? .784 : .72 }]
    }
  }
  if (cue.kind === 'projectile') return [
    { phase: 'start', progress: 0 },
    { phase: 'launch', progress: 0 },
    { phase: 'contact', progress: .72 },
  ]
  if (cue.kind === 'burst') return [
    { phase: 'start', progress: 0 },
    { phase: 'contact', progress: cue.spellId === 'fireball' ? .56 : .72 },
  ]
  if (cue.kind === 'beam') return [{ phase: 'start', progress: 0 }, { phase: 'contact', progress: .72 }]
  if (cue.kind === 'channel' && cue.channelType === 'teleport') {
    return [{ phase: 'start', progress: 0 }, { phase: 'contact', progress: .6 }]
  }
  return [{ phase: 'start', progress: 0 }]
}

function phaseWindowMs(
  cue: CombatAnimationCue,
  index: number,
  plan: readonly PhasePlanEntry[],
): number {
  const current = plan[index]
  // Оберег даёт короткий отклик, не заглушая ответную реакцию.
  if (current?.phase === 'contact' && isSpellCue(cue) && profilePhaseAliases(cue, current.phase)[0] === 'blocked') return 520
  if (!current || current.phase === 'contact' || current.phase === 'complete') return MAX_AUDIO_TAIL_MS
  const durationMs = Math.max(1, Number(cue.durationMs) || 0)
  if (current.holdUntil !== undefined) {
    // Подготовка образца звучит под полётом до удара: замах и выпуск — слои
    // одного движения. Короткое окно не обрывает запись раньше 120 мс.
    const holdMs = (current.holdUntil - current.progress) * durationMs
    return Math.max(PHASE_MIN_WINDOW_MS, Math.min(MAX_AUDIO_TAIL_MS, holdMs))
  }
  const next = plan[index + 1]
  if (!next) return MAX_AUDIO_TAIL_MS
  const deltaMs = (next.progress - current.progress) * durationMs
  // У Projectile cast и launch одна точка t=0. Оставляем короткий хвост cast,
  // а окно полёта отдаём launch, чтобы cast не звучал поверх попадания.
  if (deltaMs <= 0) return PHASE_MIN_WINDOW_MS
  // У протяжённого заклинания вторая запись вступает после жеста и тянется
  // до раскрытия. Ограничение для хвоста удара здесь оборвало бы её раньше.
  if (current.phase === 'start' && isSpellCue(cue)) return Math.max(1, deltaMs)
  return Math.max(1, Math.min(MAX_AUDIO_TAIL_MS, deltaMs))
}

function scheduleDelay(cue: CombatAnimationCue, progress: number): number {
  return Math.max(0, Number(cue.durationMs) || 0) * Math.max(0, Math.min(1, progress))
}

function gainSet(gain: GainNode, value: number, at: number): void {
  try {
    gain.gain.cancelScheduledValues(at)
    gain.gain.setValueAtTime(value, at)
  } catch {
    gain.gain.value = value
  }
}

function monotonicNowMs(): number {
  return typeof globalThis.performance?.now === 'function' ? globalThis.performance.now() : Date.now()
}

function configureMasterCompressor(compressor: DynamicsCompressorNode): void {
  // Запас по громкости для одновременных записанных голосов; меняется только
  // master bus, исходные файлы и их высота/скорость не меняются.
  // Крит со слоем и попадание поверх хвоста каста складываются выше 0 dBFS:
  // мягкое колено держит обычный удар нетронутым, а сумму — без клиппинга.
  compressor.threshold.value = -12
  compressor.knee.value = 12
  compressor.ratio.value = 6
  compressor.attack.value = .003
  compressor.release.value = .2
}

function scheduleVoiceEnvelope(
  gain: GainNode,
  source: AudioBufferSourceNode,
  now: number,
  durationMs: number,
  peak = 1,
  truncated = false,
  offsetMs = 0,
  attackMs = 0,
): void {
  const playableMs = Math.max(1, durationMs)
  const fadeMs = combatAudioFadeMs(playableMs, truncated)
  const fadeAt = now + Math.max(0, playableMs - fadeMs) / 1000
  const stopAt = now + playableMs / 1000
  gain.gain.cancelScheduledValues(now)
  if (attackMs > 0) {
    gain.gain.setValueAtTime(0, now)
    gain.gain.linearRampToValueAtTime(peak, Math.min(fadeAt, now + attackMs / 1000))
  } else gain.gain.setValueAtTime(peak, now)
  gain.gain.setValueAtTime(peak, fadeAt)
  gain.gain.linearRampToValueAtTime(0, stopAt)
  source.start(now, offsetMs / 1000)
  source.stop(stopAt)
}

function setPlaybackRate(source: AudioBufferSourceNode, rate: number): number {
  const param = (source as AudioBufferSourceNode & { playbackRate?: AudioParam }).playbackRate
  if (!param || !Number.isFinite(rate) || rate <= 0) return 1
  try {
    param.value = rate
    return rate
  } catch {
    return 1
  }
}

export function createCombatAudio(options: {
  settings?: Partial<CombatAudioSettings>
  /** Короткая форма для App: volume — громкость боевых записей. */
  volume?: number
  muted?: boolean
  manifest?: CombatAudioManifest
  audioContextFactory?: CombatAudioContextFactory
  loader?: CombatAudioLoader
  preloadLimit?: number
  manifestUrl?: string
  isVisible?: () => boolean
  isCueAudible?: (cue: CombatAnimationCue) => boolean
  setTimeout?: (handler: () => void, delayMs: number) => CombatAudioTimer
  clearTimeout?: (handle: CombatAudioTimer) => void
  /**
   * Громкая фаза (попадание, крит, блок) действительно зазвучала: владелец
   * атмосферы может на это время приглушить петлю. Не вызывается в mute.
   */
  onDuck?: (request: CombatAudioDuckRequest) => void
  /** Часы порога частоты действий; в тестах — управляемые. */
  now?: () => number
} = {}): CombatAudio {
  let settings = normalizeCombatAudioSettings({
    ...options.settings,
    ...(options.volume === undefined ? {} : { effectsVolume: options.volume }),
    ...(options.muted === undefined ? {} : { muted: options.muted }),
  })
  let manifest = options.manifest
  let manifestLoading: Promise<CombatAudioManifest | null> | null = null
  const manifestUrl = options.manifestUrl ?? COMBAT_AUDIO_MANIFEST_URL
  const factory = options.audioContextFactory ?? defaultAudioContextFactory
  const loader = options.loader ?? defaultLoader
  const preloadLimit = Math.max(1, Math.min(32, Math.floor(options.preloadLimit ?? CACHE_LIMIT)))
  const scheduleTimer = options.setTimeout ?? ((handler, delayMs) => globalThis.setTimeout(handler, delayMs))
  const clearScheduleTimer = options.clearTimeout ?? ((handle) => globalThis.clearTimeout(handle))
  const externalVisibility = options.isVisible ?? (() => globalThis.document?.visibilityState !== 'hidden')
  const cueAudible = options.isCueAudible ?? ((cue) => !cueIsHidden(cue))

  let context: AudioContext | null = null
  let effectsBus: GainNode | null = null
  let masterCompressor: DynamicsCompressorNode | null = null
  /** Проверка выключенных эффектов: шина открыта до этого момента AudioContext. */
  let previewOpenUntil = 0
  let disposed = false
  let visible = true
  let scheduleSequence = 0
  const scheduled = new Map<string, { cueId: string; timers: Set<CombatAudioTimer>; pending: number; cancelled: boolean }>()
  const playedKeys = new Set<string>()
  const pendingKeys = new Set<string>()
  // События отдельных получателей могут прийти разными пакетами.
  const audioId = (cue: CombatAnimationCue) => cue.kind === 'channel' ? cue.audioGroupId ?? cue.id : cue.id
  let previewGroup: { group: string; first: string } | undefined
  const seenCueIds = new Set<string>()
  const scheduledCueIds = new Set<string>()
  const cancelledCueIds = new Set<string>()
  const directCueIds = new Set<string>()
  /**
   * `action` — голос звука действия. Его не снимает `cancel()` пропуска
   * анимации или смены раздела: щелчок кнопки «Карта» иначе обрывался бы
   * переходом, который сам и вызвал. Снимают mute, скрытие вкладки и dispose.
   */
  type ActiveVoice = { cueId: string; url: string; gain: GainNode; nodes: AudioNode[]; action: boolean }
  const active = new Map<AudioBufferSourceNode, ActiveVoice>()
  /** Последний звучавший вариант фазы профиля — следующий удар возьмёт другой. */
  const lastClipByProfile = new Map<string, string>()
  /** Когда последний раз звучало семейство действий — порог частоты. */
  const lastActionAt = new Map<ActionAudioFamily, number>()
  const actionNow = options.now ?? monotonicNowMs
  let actionSequence = 0
  const buffers = new Map<string, AudioBuffer>()
  const loading = new Map<string, Promise<AudioBuffer | null>>()
  const failed = new Set<string>()
  const bufferOrder: string[] = []

  const loadManifest = async (): Promise<CombatAudioManifest | null> => {
    if (manifest) return manifest
    if (!manifestLoading) {
      manifestLoading = fetch(manifestUrl).then(async (response) => {
        if (!response.ok) throw new Error(`combat audio manifest ${response.status}`)
        const candidate = await response.json() as Partial<CombatAudioManifest>
        if (candidate.version !== 1 || !candidate.clips || !candidate.profiles) throw new Error('invalid combat audio manifest')
        manifest = candidate as CombatAudioManifest
        return manifest
      }).catch(() => null)
    }
    return manifestLoading
  }

  const isAudible = (cue: CombatAnimationCue) => !disposed && visible && externalVisibility() && !settings.muted && cueAudible(cue)

  const setBusVolume = () => {
    if (!effectsBus || !context) return
    const now = context.currentTime
    // Ползунок, сдвинутый во время проверки выключенных эффектов, слышен сразу.
    const previewing = settings.muted && previewOpenUntil > now
    gainSet(effectsBus, settings.muted && !previewing ? 0 : settings.effectsVolume, now)
    if (previewing) effectsBus.gain.setValueAtTime(0, previewOpenUntil)
  }

  // Старый журнал может вернуть тот же event_id без идентификатора команды.
  const knownAudioId = (set: Set<string>, cue: CombatAnimationCue) => set.has(cue.id) || set.has(audioId(cue))
  const rememberAudioId = (set: Set<string>, cue: CombatAnimationCue) => {
    remember(set, cue.id)
    if (cue.kind === 'channel' && cue.audioGroupId) remember(set, cue.audioGroupId)
  }

  const remember = (set: Set<string>, value: string) => {
    set.add(value)
    while (set.size > DEDUPE_LIMIT) {
      const oldest = set.values().next().value
      if (typeof oldest !== 'string') break
      set.delete(oldest)
    }
  }

  const forgetOldBuffers = () => {
    while (bufferOrder.length > preloadLimit) {
      const oldest = bufferOrder.shift()
      if (oldest) buffers.delete(oldest)
    }
  }

  const load = (url: string): Promise<AudioBuffer | null> => {
    if (!context || disposed || failed.has(url)) return Promise.resolve(null)
    const cached = buffers.get(url)
    if (cached) return Promise.resolve(cached)
    const pending = loading.get(url)
    if (pending) return pending
    const request = loader(url, context).then((buffer) => {
      if (disposed) return null
      buffers.set(url, buffer)
      const oldIndex = bufferOrder.indexOf(url)
      if (oldIndex >= 0) bufferOrder.splice(oldIndex, 1)
      bufferOrder.push(url)
      forgetOldBuffers()
      return buffer
    }).catch(() => {
      failed.add(url)
      return null
    }).finally(() => {
      loading.delete(url)
    })
    loading.set(url, request)
    return request
  }

  const loadProfile = async (profile: CombatAudioProfile): Promise<AudioBuffer | null> => {
    for (const url of profile.candidates) {
      const buffer = await load(url)
      if (buffer) return buffer
    }
    return null
  }

  type PlaybackTiming = { dueAt: number; windowMs: number }
  type ClipChoice = { clipId: string; url: string }
  type LoadedClip = { choice: ClipChoice; buffer: AudioBuffer }

  const loadFirst = async (choices: readonly ClipChoice[]): Promise<LoadedClip | null> => {
    for (const choice of choices) {
      const buffer = await load(choice.url)
      if (buffer) return { choice, buffer }
    }
    return null
  }

  const disconnectVoice = (source: AudioBufferSourceNode, nodes: readonly AudioNode[]) => {
    try { source.disconnect() } catch {}
    for (const node of nodes) {
      try { node.disconnect() } catch {}
    }
  }

  /** Лимит полифонии снимает старый голос коротким спадом, а не щелчком. */
  const releaseVoice = (source: AudioBufferSourceNode, voice: ActiveVoice) => {
    const at = context?.currentTime ?? 0
    try {
      voice.gain.gain.cancelScheduledValues(at)
      voice.gain.gain.setValueAtTime(voice.gain.gain.value, at)
      voice.gain.gain.linearRampToValueAtTime(0, at + STEAL_FADE_S)
    } catch {}
    try { source.stop(at + STEAL_FADE_S) } catch {}
    active.delete(source)
  }

  const makeRoomFor = (url: string) => {
    const sameClip = [...active].filter(([, voice]) => voice.url === url)
    const excess = sameClip.length - (COMBAT_AUDIO_CLIP_VOICE_LIMIT - 1)
    for (const [source, voice] of sameClip.slice(0, Math.max(0, excess))) releaseVoice(source, voice)
    while (active.size >= COMBAT_AUDIO_VOICE_LIMIT) {
      const oldest = active.entries().next().value
      if (!oldest) break
      releaseVoice(oldest[0], oldest[1])
    }
  }

  const startVoice = (
    cueId: string,
    loaded: LoadedClip,
    seed: string,
    intent: string,
    level: number,
    pan: number,
    windowMs: number,
    now: number,
    action = false,
    attackMs = 0,
    panTo = pan,
  ): { playableMs: number } | null => {
    if (!context || !effectsBus) return null
    const variation = combatAudioVariation(seed, intent)
    const source = context.createBufferSource()
    source.buffer = loaded.buffer
    const rate = setPlaybackRate(source, variation.playbackRate)
    // Скорость меняет и длительность записи: окно фазы считает уже её.
    const durationMs = Number(loaded.buffer.duration) * 1000
    const trim = SPELL_AUDIO_OFFSET_MS[loaded.choice.clipId] ?? 0
    const offsetMs = durationMs > trim + 80 ? trim : 0
    const bufferDurationMs = (durationMs - offsetMs) / rate
    const naturalMs = Number.isFinite(bufferDurationMs) && bufferDurationMs > 0 ? bufferDurationMs : windowMs
    const playableMs = Math.min(windowMs, naturalMs)
    if (playableMs <= 0) return null
    makeRoomFor(loaded.choice.url)
    const gain = context.createGain()
    const nodes: AudioNode[] = [gain]
    source.connect(gain)
    let output: AudioNode = gain
    if (Math.max(Math.abs(pan), Math.abs(panTo)) >= .01 && typeof context.createStereoPanner === 'function') {
      try {
        const panner = context.createStereoPanner()
        panner.pan.value = pan
        if (panTo !== pan) {
          panner.pan.setValueAtTime(pan, now)
          panner.pan.linearRampToValueAtTime(panTo, now + playableMs / 1000)
        }
        gain.connect(panner)
        nodes.push(panner)
        output = panner
      } catch {
        output = gain
      }
    }
    output.connect(masterCompressor ?? effectsBus)
    active.set(source, { cueId, url: loaded.choice.url, gain, nodes, action })
    source.addEventListener('ended', () => {
      active.delete(source)
      disconnectVoice(source, nodes)
    }, { once: true })
    try {
      // effectsVolume применяется один раз на effectsBus. Gain голоса — уровень
      // фазы, разброс повтора и ослабление расстояния поверх огибающей.
      scheduleVoiceEnvelope(gain, source, now, playableMs, Math.max(0, level * variation.gain), naturalMs > windowMs + 1,
        offsetMs, Math.max(attackMs, offsetMs ? 8 : 0))
      return { playableMs }
    } catch {
      active.delete(source)
      disconnectVoice(source, nodes)
      return null
    }
  }

  const playLoaded = async (
    cue: CombatAnimationCue,
    phase: CombatAudioPhase,
    dedupeKey: string,
    cueOptions: CombatAudioCueOptions = {},
    allowed: () => boolean = () => true,
    timing?: PlaybackTiming,
  ): Promise<boolean> => {
    if (!allowed() || !isAudible(cue) || !context || !effectsBus) return false
    const runtimeManifest = await loadManifest()
    if (!allowed() || !runtimeManifest) return false
    // Запланированный cast снаряда с тем же клипом, что и launch в ту же
    // миллисекунду, уступает launch: одна запись не звучит дважды.
    if (timing && combatAudioDuplicatePhase(cue, phase, runtimeManifest, cueOptions)) return false
    const profile = combatAudioProfile(cue, phase, runtimeManifest, cueOptions)
    const variantKey = `${profile.key}:${profile.soundPhase}`
    const choices = profile.clipIds
      .map((clipId) => ({ clipId, url: clipUrl(runtimeManifest, clipId) }))
      .filter((choice) => choice.url)
    const previous = choices.find((choice) => choice.clipId === lastClipByProfile.get(variantKey))
    const ordered = combatAudioClipOrder(choices, `${cue.id}:${phase}`, previous)
    const layerChoices = profile.layerClipIds
      .map((clipId) => ({ clipId, url: clipUrl(runtimeManifest, clipId) }))
      .filter((choice) => choice.url)
    // Медленная загрузка дополнительного голоса не задерживает саму фазу.
    // Подложка физического крита, как прежде, стартует точно вместе с ударом.
    const layerRequest = layerChoices.length ? loadFirst(layerChoices) : null
    const primary = await loadFirst(ordered)
    const criticalLayer = !profile.mix && layerRequest ? await layerRequest : null
    if (!allowed() || !isAudible(cue) || !context || !effectsBus || !primary) return false
    const remainingWindowMs = timing
      ? timing.dueAt + timing.windowMs - monotonicNowMs()
      : MAX_AUDIO_TAIL_MS
    if (remainingWindowMs <= 0) return false
    const spatial = combatAudioPhaseSpatial(phase, cueOptions.spatial)
    const now = context.currentTime
    const mix = profile.mix
    const mainGain = phaseLevel(profile, primary.choice.clipId)
    // Звук летит по той же видимой траектории. Без положения одной из
    // сторон вычисленная панорама обеих фаз совпадает.
    const panTo = cue.kind === 'projectile' && phase === 'launch'
      ? combatAudioPhaseSpatial('contact', cueOptions.spatial).pan : spatial.pan
    const started = startVoice(
      cue.id, primary, `${cue.id}:${phase}:${primary.choice.clipId}`, profile.intent,
      mainGain * spatial.gain, spatial.pan, remainingWindowMs, now, false, 0, panTo,
    )
    if (!started) return false
    lastClipByProfile.set(variantKey, primary.choice.clipId)
    remember(playedKeys, dedupeKey)
    const duckDepth = mix?.soft ? 0 : combatAudioDuckDepth(profile.intent)
    if (duckDepth > 0 && options.onDuck) {
      try { options.onDuck({ depth: duckDepth, holdMs: started.playableMs }) } catch {}
    }
    const layer = mix && layerRequest ? await layerRequest : criticalLayer
    if (layer && layer.choice.url !== primary.choice.url && allowed() && isAudible(cue) && context) {
      const lateMs = (context.currentTime - now) * 1000
      // Опоздавший акцент воспринимается как второе попадание. Не проигрываем
      // его после смены фазы, скрытия вкладки или отмены анимации.
      const delayMs = mix
        ? spellLayerDelayMs(mix, phase, started.playableMs, layer.buffer.duration * 1000, remainingWindowMs)
        : 0
      if (mix && lateMs > delayMs + 30) return true
      const layerAtMs = Math.max(delayMs, lateMs)
      startVoice(
        cue.id, layer, `${cue.id}:${phase}:layer:${layer.choice.clipId}`, profile.intent,
        combatAudioDbToGain(mix?.layerDb ?? CRITICAL_LAYER_LEVEL_DB) * spatial.gain, spatial.pan,
        mix ? Math.min(mix.tailMs, remainingWindowMs - layerAtMs) : started.playableMs,
        now + layerAtMs / 1000, false, mix?.attackMs,
      )
    }
    return true
  }

  const play = async (
    cue: CombatAnimationCue,
    phase: CombatAudioPhase,
    options: CombatAudioCueOptions = {},
    dedupe = true,
    allowed: () => boolean = () => true,
    timing?: PlaybackTiming,
  ) => {
    if (!isAudible(cue)) return false
    const key = `${audioId(cue)}:${phase}`
    if (dedupe && !options.preview && (knownAudioId(scheduledCueIds, cue) || cancelledCueIds.has(cue.id) || playedKeys.has(key) || pendingKeys.has(key))) return false
    if (dedupe && !options.preview) {
      // Dedupe ограничен последними 2048 подтверждёнными cue: этого хватает
      // для SSE/battle-log окна и не оставляет память расти всю сессию.
      rememberAudioId(seenCueIds, cue)
      pendingKeys.add(key)
    }
    try {
      return await playLoaded(cue, phase, key, options, allowed, timing)
    } finally {
      pendingKeys.delete(key)
    }
  }

  const cancel = (id?: string) => {
    const cueIds = new Set<string>()
    if (id) cueIds.add(id)
    else for (const cueId of directCueIds) cueIds.add(cueId)
    for (const [scheduleId, entry] of scheduled) {
      if (id && scheduleId !== id && entry.cueId !== id) continue
      cueIds.add(entry.cueId)
      entry.cancelled = true
      entry.timers.forEach((timer) => clearScheduleTimer(timer))
      scheduled.delete(scheduleId)
    }
    for (const [source, { cueId, action }] of active) {
      if (action) continue
      if (id && cueId !== id && !cueIds.has(cueId)) continue
      cueIds.add(cueId)
      try { source.stop(context?.currentTime ?? 0) } catch {}
      active.delete(source)
    }
    for (const cueId of cueIds) remember(cancelledCueIds, cueId)
  }

  const stopActionVoices = () => {
    for (const [source, voice] of active) {
      if (!voice.action) continue
      try { source.stop(context?.currentTime ?? 0) } catch {}
      active.delete(source)
    }
  }

  const setVisibleState = (value: boolean) => {
    visible = value === true
    // Скрытие снимает и отложенные реплики, и звучащие действия.
    if (!visible) cancel()
    if (!visible) stopActionVoices()
  }

  const actionAudible = () => !disposed && visible && externalVisibility() && !settings.muted
    && Boolean(context && effectsBus && context.state === 'running')

  /**
   * Одно звучание действия. Порог частоты занимается до загрузки манифеста и
   * декодирования: очередь из десяти шагов, пришедшая разом, не проскочит его,
   * пока первая запись ещё грузится.
   */
  const playActionNow = async (
    key: string,
    actionOptions: CombatAudioActionOptions = {},
    allowed: () => boolean = () => true,
  ): Promise<boolean> => {
    try {
      const family = actionAudioFamily(key)
      if (!family || !actionAudible() || !allowed()) return false
      const now = actionNow()
      const last = lastActionAt.get(family)
      if (last !== undefined && now - last < COMBAT_AUDIO_ACTION_THROTTLE_MS[family]) return false
      lastActionAt.set(family, now)
      const runtimeManifest = await loadManifest()
      if (!runtimeManifest || !allowed() || !actionAudible()) return false
      const resolved = combatAudioActionClips(runtimeManifest, key)
      if (!resolved.clipIds.length) return false
      const variantKey = `action:${resolved.key}`
      const seed = actionOptions.seed ?? `${key}#${++actionSequence}`
      const choices = resolved.clipIds.map((clipId) => ({ clipId, url: clipUrl(runtimeManifest, clipId) }))
      const previous = choices.find((choice) => choice.clipId === lastClipByProfile.get(variantKey))
      const loaded = await loadFirst(combatAudioClipOrder(choices, seed, previous))
      if (!loaded || !allowed() || !actionAudible() || !context) return false
      const spatial = combatAudioPhaseSpatial('start', { source: actionOptions.spatial ?? null })
      const started = startVoice(
        `action:${family}`, loaded, `${seed}:${loaded.choice.clipId}`, 'action',
        combatAudioActionGain(key) * spatial.gain, spatial.pan, MAX_AUDIO_TAIL_MS, context.currentTime, true,
      )
      if (!started) return false
      lastClipByProfile.set(variantKey, loaded.choice.clipId)
      const duckDepth = ACTION_DUCK_DEPTH[family] ?? 0
      if (duckDepth > 0 && options.onDuck) {
        try { options.onDuck({ depth: duckDepth, holdMs: started.playableMs }) } catch {}
      }
      return true
    } catch {
      return false
    }
  }

  const visibilityListener = () => {
    const state = (globalThis.document as Document | undefined)?.visibilityState
    setVisibleState(state !== 'hidden')
  }
  const documentObject = globalThis.document
  documentObject?.addEventListener('visibilitychange', visibilityListener)

  const unlock = async (): Promise<boolean> => {
    if (disposed) return false
    if (!context) {
      try { context = factory() } catch { return false }
      if (!context) return false
      effectsBus = context.createGain()
      // Ползунок меняет уже сведённый звук. Иначе автоматическая компенсация
      // компрессора частично отменяет снижение громкости игроком.
      effectsBus.connect(context.destination)
      if (typeof context.createDynamicsCompressor === 'function') {
        try {
          masterCompressor = context.createDynamicsCompressor()
          configureMasterCompressor(masterCompressor)
          masterCompressor.connect(effectsBus)
        } catch {
          masterCompressor = null
        }
      }
      setBusVolume()
    }
    try {
      if (context.state !== 'running' && context.state !== 'closed') await context.resume()
    } catch {
      return false
    }
    // Manifest грузится после жеста; старт боя не ждёт сеть, а его фазовые
    // timers дождутся того же promise внутри playLoaded.
    void loadManifest()
    return context.state === 'running'
  }

  let previewAttempt = 0

  return {
    unlock,
    async preview() {
      try {
        if (!(await unlock())) return false
        const runtimeManifest = await loadManifest()
        if (!runtimeManifest || disposed || !context || !effectsBus) return false
        const choices = combatAudioPreviewClipIds(runtimeManifest, previewAttempt)
          .map((clipId) => ({ clipId, url: clipUrl(runtimeManifest, clipId) }))
        previewAttempt += 1
        const loaded = await loadFirst(choices)
        if (!loaded || disposed || !context || !effectsBus) return false
        const now = context.currentTime
        const started = startVoice(
          'audio-preview', loaded, `preview:${loaded.choice.clipId}`, 'impact',
          combatAudioPhaseGain('impact'), 0, MAX_AUDIO_TAIL_MS, now, true,
        )
        if (!started) return false
        if (settings.muted) {
          // Выключенные эффекты звучат только эту запись: шина открывается на
          // выбранную громкость и сама закрывается после её конца.
          previewOpenUntil = now + started.playableMs / 1000 + .05
          gainSet(effectsBus, settings.effectsVolume, now)
          effectsBus.gain.setValueAtTime(0, previewOpenUntil)
        }
        return true
      } catch {
        return false
      }
    },
    isUnlocked() {
      return Boolean(context && context.state !== 'closed' && context.state !== 'suspended')
    },
    schedule(cue, cueOptions = {}) {
      if (!isAudible(cue) || !this.isUnlocked()) return null
      // Два источника одной записи (battle event и последующая battle log) —
      // одна реплика. preview имеет отдельный namespace и не блокирует событие.
      if (!cueOptions.preview && knownAudioId(seenCueIds, cue)) return null
      if (cueOptions.preview && cue.kind === 'channel' && cue.audioGroupId) {
        // Повтор просмотра с первой цели заново запускает всю реплику.
        if (previewGroup?.group === cue.audioGroupId && previewGroup.first !== cue.id) return null
        previewGroup = { group: cue.audioGroupId, first: cue.id }
      }
      if (!cueOptions.preview) {
        rememberAudioId(seenCueIds, cue)
        rememberAudioId(scheduledCueIds, cue)
      }
      const id = `combat-audio-${++scheduleSequence}`
      const entry = { cueId: cue.id, timers: new Set<CombatAudioTimer>(), pending: 0, cancelled: false }
      const startedAt = monotonicNowMs()
      scheduled.set(id, entry)
      const plan = phasePlan(cue, cueOptions.castGesture)
      // Начинаем загружать записи следующих фаз вместе с подготовкой:
      // к моменту контакта обе дорожки обычно уже декодированы.
      if (isSpellCue(cue)) void this.preload([cue])
      for (const [index, { phase, progress }] of plan.entries()) {
        const delayMs = scheduleDelay(cue, progress)
        const windowMs = phaseWindowMs(cue, index, plan)
        const dueAt = startedAt + delayMs
        const timer = scheduleTimer(() => {
          entry.timers.delete(timer)
          if (entry.cancelled || !scheduled.has(id)) return
          // Таймер фоновой/заторможенной вкладки не должен воскресить старый
          // cast после того, как визуальный контакт уже произошёл.
          if (monotonicNowMs() > dueAt + windowMs) {
            if (!entry.timers.size && !entry.pending) scheduled.delete(id)
            return
          }
          entry.pending += 1
          void play(cue, phase, cueOptions, false, () => !entry.cancelled, { dueAt, windowMs }).finally(() => {
            entry.pending -= 1
            if (!entry.timers.size && !entry.pending) scheduled.delete(id)
          })
        }, delayMs)
        entry.timers.add(timer)
      }
      return {
        id,
        cancel: () => cancel(id),
      }
    },
    playAction(key, actionOptions = {}) {
      if (!this.isUnlocked()) return Promise.resolve(false)
      return playActionNow(key, actionOptions)
    },
    scheduleSteps(cue, stepOptions) {
      if (cue.kind !== 'move' || !this.isUnlocked() || !actionAudible() || !isAudible(cue)) return null
      // Событие и следующая за ним запись журнала — одно перемещение.
      const dedupeKey = `steps:${cue.id}`
      if (seenCueIds.has(dedupeKey)) return null
      let plan: ReturnType<typeof moveStepAudioPlan>
      try {
        plan = moveStepAudioPlan(cue, stepOptions.keyAt, { easing: stepOptions.easing })
      } catch {
        return null
      }
      remember(seenCueIds, dedupeKey)
      if (!plan.length) return null
      const id = `combat-audio-${++scheduleSequence}`
      const entry = { cueId: cue.id, timers: new Set<CombatAudioTimer>(), pending: 0, cancelled: false }
      const startedAt = monotonicNowMs()
      scheduled.set(id, entry)
      const settle = () => {
        if (!entry.timers.size && !entry.pending) scheduled.delete(id)
      }
      for (const step of plan) {
        const timer = scheduleTimer(() => {
          entry.timers.delete(timer)
          if (entry.cancelled || !scheduled.has(id)) return
          if (monotonicNowMs() > startedAt + step.atMs + STEP_STALE_MS) {
            settle()
            return
          }
          let spatial: CombatAudioSpatial | null | undefined
          try { spatial = stepOptions.spatialAt?.(step.point) } catch { spatial = null }
          entry.pending += 1
          void playActionNow(step.key, { spatial, seed: `${cue.id}:step:${step.index}` }, () => !entry.cancelled).finally(() => {
            entry.pending -= 1
            settle()
          })
        }, step.atMs)
        entry.timers.add(timer)
      }
      return { id, cancel: () => cancel(id) }
    },
    playCue(cue, phase, cueOptions = {}) {
      if (phase === undefined) return Promise.resolve(Boolean(this.schedule(cue, cueOptions)))
      if (!this.isUnlocked()) return Promise.resolve(false)
      if (!cueOptions.preview) remember(directCueIds, cue.id)
      return play(cue, phase, cueOptions, true, () => cueOptions.preview || !cancelledCueIds.has(cue.id))
    },
    async preload(cues) {
      if (!this.isUnlocked() || disposed) return
      const runtimeManifest = await loadManifest()
      if (!runtimeManifest) return
      const profiles = new Map<string, CombatAudioProfile>()
      for (const cue of cues) {
        if (!isAudible(cue)) continue
        for (const { phase } of phasePlan(cue)) {
          const profile = combatAudioProfile(cue, phase, runtimeManifest)
          if (profile.candidates.length) profiles.set(`${profile.key}:${profile.soundPhase}`, profile)
          for (const url of profile.layerUrls) {
            profiles.set(url, { key: profile.key, url, candidates: [url], clipIds: profile.layerClipIds })
          }
        }
      }
      await Promise.all([...profiles.values()].slice(0, preloadLimit).map((profile) => loadProfile(profile).then(() => undefined)))
    },
    cancel,
    setMuted(muted) {
      settings = { ...settings, muted: muted === true }
      // «Без звука» действует сразу, в том числе посреди проверки.
      previewOpenUntil = 0
      setBusVolume()
      if (settings.muted) cancel()
      if (settings.muted) stopActionVoices()
      return { ...settings }
    },
    setEffectsVolume(volume) {
      settings = { ...settings, effectsVolume: clampVolume(volume, settings.effectsVolume) }
      setBusVolume()
      return { ...settings }
    },
    setVolume(volume) {
      settings = { ...settings, effectsVolume: clampVolume(volume, settings.effectsVolume) }
      setBusVolume()
      return { ...settings }
    },
    setVisible(value) {
      setVisibleState(value)
    },
    getSettings() {
      return { ...settings }
    },
    async dispose() {
      if (disposed) return
      disposed = true
      cancel()
      documentObject?.removeEventListener('visibilitychange', visibilityListener)
      effectsBus?.disconnect()
      effectsBus = null
      masterCompressor?.disconnect()
      masterCompressor = null
      if (context && context.state !== 'closed') {
        try { await context.close() } catch {}
      }
      context = null
      stopActionVoices()
      lastActionAt.clear()
      buffers.clear()
      loading.clear()
      failed.clear()
      bufferOrder.length = 0
      playedKeys.clear()
      seenCueIds.clear()
      scheduledCueIds.clear()
      cancelledCueIds.clear()
      directCueIds.clear()
    },
  }
}
