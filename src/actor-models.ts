import {
  AnimationAction,
  AnimationClip,
  AnimationMixer,
  type Skeleton,
  Box3,
  BoxGeometry,
  BufferGeometry,
  CatmullRomCurve3,
  Color,
  ConeGeometry,
  CylinderGeometry,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  LoopOnce,
  LoopRepeat,
  Material,
  MathUtils,
  Mesh,
  MeshStandardMaterial,
  Object3D,
  Quaternion,
  SphereGeometry,
  TorusGeometry,
  Vector3,
} from 'three'
import { createHeroCrouch } from './hero-crouch'
import { pointBoneAt } from './bone-direction'
export { pointBoneAt } from './bone-direction'
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js'
import type { ActorAppearance, ActorStature, PublicLoadout } from './types'
import { normalizePublicLoadout } from '../server/equipment-visuals.mjs'
import { buildAncientOak } from './astohan-ancient-oaks'
import { addGhostMaidGlbOverlays, buildGhostMaidModel, ghostMaidIdle } from './ghost-maid-model'
import { applyAstohanNpcFigure, astohanNpcModelKey, astohanNpcStyle } from './astohan-npc-figures'
import { dressResident, residentModelKey } from './resident-wardrobe'
import { dressBlenderCharacter } from './character-wardrobe'
import { dressTradeNpc } from './astohan-story-figures'
import { astohanHeroFigureEntry, decorateAstohanHeroFigure, publicFigureStature } from './astohan-hero-figures'
import { authoredEnemyEntry, buildCampaignEnemy, campaignEnemySlug, dressCampaignEnemy } from './astohan-enemy-figures'
import { sculptRedDragon, shapeFallbackDragon } from './astohan-red-dragons'
import { combatConditionLean, isCombatConditionPose, preparePoseGrounding, type CombatConditionPose, type PoseGrounding } from './astohan-combat-poses'
import { prepareAstohanFigureRig } from './astohan-figure-rig'
import { prepareBlenderFigure } from './blender-figures'
import { prepareAstohanGlb } from './astohan-glb-figures'
import { appearanceChoices, speciesLayer, validAppearance } from './character-creation/appearance'
import { attachSpecies, updateSteed } from './hero-species'
import { customizeHero } from './hero-appearance'
import { heroStrikeClips, heroStrikeStyle } from './hero-strike'
import { buildCampaignSummon, isCampaignSummonKey } from './astohan-summon-figures'
import { buildAshTraveler } from './astohan-ash-traveler'
import { buildAstohanKaelan } from './astohan-kaelan'
import { createEquipmentController, type EquipmentControllerStatus } from './equipment-models'
import type { EquipmentRig } from './equipment-rig'
import {
  clearSharedModelBufferCache,
  loadModelAssetBuffer,
  loadSharedModelBuffer,
  recordModelAssetCacheHit,
  recordModelAssetParse,
  registerCspSafeEmbeddedTextureLoader,
} from './model-assets'

export {
  clearSharedModelBufferCache,
  getModelAssetDiagnostics,
  loadSharedModelBuffer,
  recordModelAssetParse,
  registerCspSafeEmbeddedTextureLoader,
  resetModelAssetDiagnostics,
  validateGlbContainer,
} from './model-assets'
export type { GlbValidation, ModelAssetDiagnostics, SharedModelBufferOptions } from './model-assets'

/**
 * Визуальная модель участника боя. Это слой отображения: `actorId` никогда не
 * используется для принятия решения о допустимости хода.
 */
export type ActorKind = 'hero' | 'enemy' | 'summon' | 'neutral'
/**
 * `spawn` — появление (у скелетов KayKit 1.1 — подъём из земли). Доска его
 * пока не вызывает; у модели без такого клипа поза совпадает с idle.
 */
export type ActorPose = 'idle' | 'walk' | 'attack' | 'ranged-attack' | 'cast' | 'hit' | 'death' | 'spawn' | CombatConditionPose
/** `elder-tree` — внутренний визуальный профиль, не серверный ActorAppearance DTO. */
export type ActorModelProfile = 'warrior' | 'mage' | 'rogue' | 'goblin' | 'skeleton' | 'beast' | 'dragon' | 'elder-tree' | 'ghost-maid'
export type ActorEquipment = ActorAppearance['equipment']

export type ActorModelInput = {
  id: string
  label: string
  kind: ActorKind
  modelKey?: string
  archetype?: string
  /** Публичная раса из карточки героя. */
  species?: string
  /** Локальный акцент игрока из карточки персонажа. */
  color?: string
  /** Разрешённая сервером внешность; при наличии имеет приоритет над fuzzy. */
  appearance?: ActorAppearance
}

export type NormalizedActorModelInput = Omit<ActorModelInput, 'modelKey' | 'archetype' | 'color' | 'appearance'> & {
  modelKey?: string
  archetype?: string
  color?: string
  appearance?: ActorAppearance
}

export type ModelRights = {
  /** Откуда взят GLB или кто создал процедурную модель. */
  source: string
  /** SPDX-идентификатор либо `original`. */
  license: string
  attribution?: string
  notes?: string
}

export type ActorModelManifestEntry = {
  key: string
  name_ru?: string
  profile: ActorModelProfile
  /** Идентификаторы, которым этот вариант назначается без `modelKey`. */
  actorIds?: string[]
  /** Значения `characterClass`, `creature_type` или локального выбора игрока. */
  archetypes?: string[]
  /** Только self-contained GLB под `/assets/models/`; null означает fallback. */
  url?: string | null
  /** Основа без встроенных доспехов для отдельной экипировки v2. */
  equipmentUrl?: string | null
  /** Высота в клетках; отсутствие значения означает 1.4. */
  height?: number
  /** У авторской модели рост может быть уже задан для её категории. */
  nativeStature?: ActorStature
  /**
   * `builtin` — костюм уже вылеплен в модели (KayKit 2.0): слой экипировки v2
   * рисует только вещи в руках и фокус, без доспеха, плаща и украшений поверх
   * костюма. По умолчанию (`layered`) рисуется весь публичный комплект.
   */
  outfit?: 'builtin' | 'layered'
  /**
   * `false` — запись доступна только явным выбором (`modelKey`, меню «Фигурки»,
   * сохранённый выбор игрока), но не автоподбором по профилю и классу. Так
   * прежние стили (KayKit, лысые фигуры Quaternius) продолжают открываться по
   * своим ключам и не возвращаются на доску сами.
   */
  auto?: boolean
  rights: ModelRights
}

export type ActorModelManifest = {
  version: 1
  models: ActorModelManifestEntry[]
}

export type ActorModelChoice = {
  key: string
  label: string
  profile: ActorModelProfile
  source: 'glb' | 'procedural'
  actorIds: string[]
  archetypes: string[]
}

export type ActorModel = Group & {
  actorId: string
  actorLabel: string
  modelKey: string
  profile: ActorModelProfile
  source: 'glb' | 'procedural'
  /** Уточнённая сетка на прежнем процедурном скелете. */
  blenderFigure?: string
  loadBlenderFigure?: (options: ActorModelOptions) => Promise<void>
  /** Высота после нормализации. Нижняя точка модели находится на y = 0. */
  modelHeight: number
  /** Суставы процедурной фигуры обновляются в свободной стойке. */
  animatedIdle?: boolean
  /**
   * Есть ли у фигурки цикл ходьбы (клип GLB или суставы процедурной).
   * `false` — GLB без клипа: доска сама покачивает её на каждом шаге.
   */
  walkCycle?: boolean
  /** Последнее явно установленное снаряжение; у legacy-модели может быть undefined. */
  equipment?: ActorEquipment
  appearance?: ActorAppearance
  /** Завершается после последнего обновления надетых моделей. */
  equipmentReady: Promise<void>
  readonly equipmentStatus: EquipmentControllerStatus
  readonly equipmentError: Error | null
  onEquipmentChange?: () => void
  setAppearance: (appearance: ActorAppearance | undefined) => void
  /** Останавливает анимацию и освобождает геометрию, материалы и текстуры. */
  dispose: () => void
  /** Меняет только видимые аксессуары; undefined возвращает legacy-снаряжение. */
  setEquipment: (equipment: ActorEquipment | undefined) => void
  /** Устанавливает нормализованную позу; для GLB можно передать progress 0..1. */
  setPose: (pose: ActorPose, progress?: number, crawl?: number) => void
  /** Продвигает GLB mixer или свободную стойку процедурной модели. */
  update: (deltaSeconds: number) => void
  /** true — нужен следующий кадр, false — поза завершена, undefined — без изменений. */
  crouch?: (hidden: boolean, dt: number, grounded: boolean) => boolean | undefined
  idle?: (progress?: number) => void
  walk?: (progress?: number) => void
  attack?: (progress?: number) => void
  rangedAttack?: (progress?: number) => void
  cast?: (progress?: number) => void
  hit?: (progress?: number) => void
  death?: (progress?: number) => void
  spawn?: (progress?: number) => void
}

export type ActorModelOptions = {
  /** Отключает подмену сетки на процедурном скелете для сравнения с исходником. */
  blender?: boolean
  manifest?: ActorModelManifest
  /** Алиас `manifest` для компонентов, где каталог уже называется catalog. */
  catalog?: ActorModelManifest
  /** Одноразовый browser override, если не хочется менять входной объект. */
  modelKey?: string
  manifestUrl?: string
  fetcher?: typeof fetch
  signal?: AbortSignal
  timeoutMs?: number
  maxManifestBytes?: number
  maxGlbBytes?: number
  height?: number
  loader?: GLTFLoader
}

const DEFAULT_HEIGHT = 1.4
const DEFAULT_MANIFEST_URL = '/assets/models/manifest.json'
const DEFAULT_MAX_MANIFEST_BYTES = 256 * 1024
const DEFAULT_MAX_GLB_BYTES = 16 * 1024 * 1024
const MODEL_ROOT = '/assets/models/'
const MODEL_KEY_PATTERN = /^[a-z0-9][a-z0-9._-]*$/u
const ACTOR_PROFILES: readonly ActorModelProfile[] = ['warrior', 'mage', 'rogue', 'goblin', 'skeleton', 'beast', 'dragon', 'elder-tree', 'ghost-maid']
const ACTOR_KINDS: readonly ActorKind[] = ['hero', 'enemy', 'summon', 'neutral']
const ACTOR_EQUIPMENT: readonly ActorEquipment[] = ['unknown', 'unarmed', 'sword', 'sword-shield', 'bow', 'staff', 'dagger']

const profileLabels: Record<ActorModelProfile, string> = {
  warrior: 'Воин', mage: 'Волшебник', rogue: 'Плут / следопыт', goblin: 'Гоблин', skeleton: 'Скелет', beast: 'Зверь', dragon: 'Дракон', 'elder-tree': 'Элдрин · древо', 'ghost-maid': 'Призрачная служанка',
}

/** Встроенный каталог позволяет начать бой при недоступном manifest.json. */
export const DEFAULT_ACTOR_MODEL_MANIFEST: ActorModelManifest = {
  version: 1,
  models: ACTOR_PROFILES.map((profile) => ({
    key: profile,
    name_ru: profileLabels[profile],
    profile,
    actorIds: [],
    archetypes: [profile],
    ...(profile === 'ghost-maid' ? { auto: false } : {}),
    url: null,
    height: profile === 'dragon' ? 2.4 : profile === 'goblin' || profile === 'beast' ? 1.18 : profile === 'elder-tree' ? 1.8 : DEFAULT_HEIGHT,
    rights: { source: 'Процедурная модель проекта «Сказание»', license: 'original', attribution: 'Проект «Сказание»' },
  })),
}

const manifestCache = new Map<string, Promise<ActorModelManifest>>()

function objectLike(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function slug(value: string): string {
  return value.trim().toLocaleLowerCase('ru-RU').replace(/[ё]/gu, 'е').replace(/[^\p{L}\p{N}]+/gu, '-')
}

function finitePositive(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : fallback
}

function isProfile(value: unknown): value is ActorModelProfile {
  return typeof value === 'string' && (ACTOR_PROFILES as readonly string[]).includes(value)
}

function isPublicAppearanceProfile(value: unknown): value is ActorAppearance['profile'] {
  return isProfile(value) && value !== 'elder-tree'
}

function isActorKind(value: unknown): value is ActorKind {
  return typeof value === 'string' && (ACTOR_KINDS as readonly string[]).includes(value)
}

function isEquipment(value: unknown): value is ActorEquipment {
  return typeof value === 'string' && (ACTOR_EQUIPMENT as readonly string[]).includes(value)
}

function normalizeAppearance(value: unknown): ActorAppearance | undefined {
  if (!objectLike(value) || (value.version !== 1 && value.version !== 2) || !isPublicAppearanceProfile(value.profile)) return undefined
  const equipment = isEquipment(value.equipment) ? value.equipment : 'unknown'
  const stature = isStature(value.stature) ? value.stature : undefined
  const custom = validAppearance(value.customization) ? { customization: value.customization } : {}
  return value.version === 2
    ? { version: 2, profile: value.profile, equipment, loadout: normalizePublicLoadout(value.loadout), ...(stature ? { stature } : {}), ...custom }
    : { version: 1, profile: value.profile, equipment, ...custom }
}

/**
 * Рост фигурки относительно человека по категории размера D&D. Книга даёт
 * крошечному существу до 2 фт, маленькому 2–4, большому 8–16, огромному
 * 16–32, громадному от 32: доска сжимает верх шкалы, чтобы великан не
 * закрывал поле, но порядок и заметная разница сохраняются.
 */
const STATURE_HEIGHT: Readonly<Record<ActorStature, number>> = Object.freeze({
  tiny: .32, small: .65, medium: 1, large: 1.7, huge: 2.4, gargantuan: 3.2,
})
const STATURE_BY_SIDE: Readonly<Record<number, ActorStature>> = Object.freeze({ 2: 'large', 3: 'huge', 4: 'gargantuan' })
/** Какой размер изображает высота профиля в манифесте: гоблин мал, дракон велик. */
const PROFILE_STATURE: Readonly<Partial<Record<ActorModelProfile, ActorStature>>> = Object.freeze({ goblin: 'small', dragon: 'large' })

function isStature(value: unknown): value is ActorStature {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(STATURE_HEIGHT, value)
}

/**
 * Высота фигурки в клетках. Площадь больше клетки задаёт размер сама (2×2 —
 * большое существо); на одной клетке размер берётся из серверного
 * `appearance.stature` — так полурослик ниже человека, а крыса ниже волка.
 * Высота профиля в манифесте — рост его собственного размера.
 */
export function figureHeightFor(profileHeight: number, profile: ActorModelProfile, side: number, stature?: ActorStature, nativeStature?: ActorStature): number {
  const native = nativeStature ?? PROFILE_STATURE[profile] ?? 'medium'
  const bySide = STATURE_BY_SIDE[Math.round(side)]
  const own = bySide ?? (stature === 'tiny' || stature === 'small' || stature === 'medium' ? stature : native)
  return own === native ? profileHeight : profileHeight * STATURE_HEIGHT[own] / STATURE_HEIGHT[native]
}

function heroLook(input: ActorModelInput, entry: ActorModelManifestEntry) {
  const look = input.appearance?.customization
  if (input.kind === 'hero' && !input.modelKey && /^(?:hero|mage|ranger)-male$/u.test(entry.key) && validAppearance(look)) return look
}

export function actorFigureHeight(input: ActorModelInput, entry: ActorModelManifestEntry, side: number, baseHeight = entry.height ?? DEFAULT_HEIGHT): number {
  // Сантиметры уже учитывают расу. Повторный множитель small уменьшил бы гнома дважды.
  const look = heroLook(input, entry)
  if (look && side === 1) return baseHeight * look.heightCm / 175
  const stature = publicFigureStature({
    kind: input.kind, appearance: input.appearance,
    species: input.modelKey === entry.key ? undefined : input.species,
  })
  return figureHeightFor(baseHeight, entry.profile, side, stature, entry.nativeStature)
}

/** Рост на доске после выбора профиля и открытой зрителю площади. */
export function actorModelHeight(input: ActorModelInput, side: number, manifest: ActorModelManifest): number {
  const entry = resolveModelProfile(input, manifest)
  return actorFigureHeight(input, entry, side, entry.height ?? 1.25)
}

/**
 * Проверяет путь до модели до того, как он попадёт в fetch. Внешние CDN,
 * data-URL и `..` намеренно запрещены: каталог ассетов должен быть локальным.
 */
export function safeModelUrl(value: unknown): string | null {
  const raw = text(value)
  if (!raw || raw.includes('\\') || raw.includes('%') || raw.includes('?') || raw.includes('#') || raw.startsWith('//') || /^[a-z][a-z\d+.-]*:/iu.test(raw)) return null
  const path = raw.startsWith('/') ? raw : `${MODEL_ROOT}${raw}`
  const pieces = path.split('/')
  if (!path.startsWith(MODEL_ROOT) || pieces.includes('..') || !path.toLocaleLowerCase('en-US').endsWith('.glb')) return null
  return path
}

function safeManifestUrl(value: unknown): string | null {
  const raw = text(value)
  if (!raw || raw.includes('\\') || raw.includes('%') || raw.includes('?') || raw.includes('#') || raw.startsWith('//') || /^[a-z][a-z\d+.-]*:/iu.test(raw)) return null
  const path = raw.startsWith('/') ? raw : `${MODEL_ROOT}${raw}`
  if (!path.startsWith(MODEL_ROOT) || path.split('/').includes('..') || !path.toLocaleLowerCase('en-US').endsWith('.json')) return null
  return path
}

function normalizedList(value: unknown): string[] {
  return Array.isArray(value) ? [...new Set(value.map(text).filter(Boolean))] : []
}

/**
 * Валидирует внешний каталог моделей и возвращает копию с нормальными
 * необязательными полями. Ошибка каталога не ломает бой: `createActorModel`
 * перехватывает её и использует встроенные процедурные модели.
 */
export function validateModelManifest(value: unknown): ActorModelManifest {
  if (!objectLike(value) || value.version !== 1 || !Array.isArray(value.models)) throw new Error('Каталог 3D-моделей должен иметь version=1 и массив models')
  const keys = new Set<string>()
  const actorIds = new Set<string>()
  const models = value.models.map((raw, index): ActorModelManifestEntry => {
    if (!objectLike(raw)) throw new Error(`Модель ${index + 1} имеет неверную форму`)
    const key = text(raw.key)
    if (!MODEL_KEY_PATTERN.test(key) || keys.has(key)) throw new Error(`Недопустимый или повторный ключ модели: ${key || index + 1}`)
    if (!isProfile(raw.profile)) throw new Error(`Неизвестный профиль модели: ${text(raw.profile)}`)
    keys.add(key)
    const url = raw.url == null || raw.url === '' ? null : safeModelUrl(raw.url)
    if (raw.url != null && raw.url !== '' && !url) throw new Error(`Модель ${key} должна ссылаться на локальный self-contained .glb`)
    const equipmentUrl = raw.equipmentUrl == null ? undefined : safeModelUrl(raw.equipmentUrl)
    if (raw.equipmentUrl != null && !equipmentUrl) throw new Error(`Основа модели ${key} должна ссылаться на локальный self-contained .glb`)
    const rights = objectLike(raw.rights) ? raw.rights : null
    if (!rights || !text(rights.source) || !text(rights.license)) throw new Error(`У модели ${key} отсутствуют rights.source или rights.license`)
    const ids = normalizedList(raw.actorIds)
    for (const id of ids) {
      if (actorIds.has(id)) throw new Error(`actorId ${id} назначен нескольким моделям`)
      actorIds.add(id)
    }
    const archetypes = normalizedList(raw.archetypes)
    const height = raw.height == null ? undefined : finitePositive(raw.height, 0)
    if (raw.height != null && (!height || height > 8)) throw new Error(`Высота модели ${key} должна быть в диапазоне 0..8`)
    if (raw.outfit != null && raw.outfit !== 'builtin' && raw.outfit !== 'layered') throw new Error(`Неизвестный outfit модели ${key}: ${text(raw.outfit)}`)
    const outfit = raw.outfit === 'builtin' ? 'builtin' as const : undefined
    if (raw.auto != null && typeof raw.auto !== 'boolean') throw new Error(`Поле auto модели ${key} должно быть логическим`)
    return {
      key,
      name_ru: text(raw.name_ru) || profileLabels[raw.profile],
      profile: raw.profile,
      actorIds: ids,
      archetypes,
      url,
      ...(equipmentUrl ? { equipmentUrl } : {}),
      ...(height ? { height } : {}),
      ...(outfit ? { outfit } : {}),
      ...(raw.auto === false ? { auto: false } : {}),
      rights: {
        source: text(rights.source), license: text(rights.license),
        ...(text(rights.attribution) ? { attribution: text(rights.attribution) } : {}),
        ...(text(rights.notes) ? { notes: text(rights.notes) } : {}),
      },
    }
  })
  return { version: 1, models }
}

export function normalizeActorInput(input: ActorModelInput): NormalizedActorModelInput {
  if (!objectLike(input)) throw new Error('Для фигурки нужен объект участника')
  const id = text(input.id)
  if (!id) throw new Error('Для фигурки нужен actor id')
  const appearance = normalizeAppearance(input.appearance)
  return {
    id,
    label: text(input.label) || id,
    kind: isActorKind(input.kind) ? input.kind : 'neutral',
    ...(text(input.modelKey) ? { modelKey: text(input.modelKey) } : {}),
    ...(text(input.archetype) ? { archetype: text(input.archetype) } : {}),
    ...(text(input.species) ? { species: text(input.species) } : {}),
    ...(text(input.color) ? { color: text(input.color) } : {}),
    ...(appearance ? { appearance } : {}),
  }
}

// Дракон — только целым словом и не как добыча: «драконоборец» в роли короля
// Ареса давал ему фигуру красного дракона (обзор карт 2026-10-08). Тот же
// разбор — `namesDragon` в `server/actor-appearance.mjs`.
const DRAGON_WORD = /(?<!\p{L})(?:dragons?|wyrm(?:ling)?s?|drakes?|wyverns?|дракон(?:а|у|ом|е|ы|ов|ам|ами|ах|ица|ицы)?|виверн\p{L}*)(?!\p{L})/iu
const DRAGON_AS_PREY = /(?:dragon[\s-]*(?:slayer|hunter)s?|(?:охотни\p{L}*|убийц\p{L}*|истребител\p{L}*|победител\p{L}*)[\s-]+(?:на[\s-]+)?дракон\p{L}*)/giu

function namesDragon(value: string): boolean {
  return DRAGON_WORD.test(value.replace(DRAGON_AS_PREY, ' '))
}

function profileFromText(value: string): ActorModelProfile | null {
  const token = slug(value)
  if (!token) return null
  if (/(goblin|гоблин|goblinoid|гоблиноид)/u.test(token)) return 'goblin'
  if (/(skeleton|скелет|undead|нежить|zombie|зомби)/u.test(token)) return 'skeleton'
  if (namesDragon(token)) return 'dragon'
  if (/(beast|звер|wolf|волк|bear|медвед|boar|кабан|lion|лев|tiger|тигр|summon)/u.test(token)) return 'beast'
  if (/(mage|wizard|волшеб|маг|sorcer|чарод|warlock|колдун|cleric|жрец|druid|друид)/u.test(token)) return 'mage'
  if (/(rogue|плут|ranger|следопыт|scout|разведчик|thief|вор)/u.test(token)) return 'rogue'
  if (/(warrior|воин|fighter|боец|paladin|паладин|knight|рыцарь|barbarian|варвар)/u.test(token)) return 'warrior'
  return null
}

/**
 * Сюжетные фигурки выбираются по видимым имени и роли. Нейтральный
 * NPC несёт роль «Великое Древо», а боевой снимок сохраняет публичные имя
 * «Элдрин» и тип существа `plant`. Закрытый actor id здесь не участвует.
 */
function visibleActorProfile(actor: NormalizedActorModelInput): ActorModelProfile | null {
  if (actor.kind === 'neutral'
    && slug(actor.label) === 'призрачная-служанка'
    && slug(actor.archetype ?? '') === 'служанка-разрушенной-кухни') return 'ghost-maid'
  if (/(?:^|-)трент(?:-|$)|(?:^|-)trent(?:-|$)/u.test(slug(actor.label))
    && /(?:страж|treant|древн|forest|лес)/u.test(slug(actor.archetype ?? ''))) return 'elder-tree'
  if (!/^(?:элдрин|eldrin)(?:-\d+)?$/u.test(slug(actor.label))) return null
  const role = slug(actor.archetype ?? '')
  if (actor.kind === 'enemy' && role === 'plant') return 'elder-tree'
  return actor.kind === 'neutral' && /^(?:великое-древо|great-tree)(?:-|$)/u.test(role) ? 'elder-tree' : null
}

function fallbackProfile(input: NormalizedActorModelInput): ActorModelProfile {
  // Неизвестный гуманоидный враг — воинская нейтральная форма. Зелёный
  // гоблин допустим только когда это видно из имени/архетипа; иначе модель
  // начинает сообщать игроку расу, которой сервер не объявлял.
  return profileFromText(input.archetype ?? '') ?? profileFromText(input.label) ?? (input.kind === 'summon' ? 'beast' : 'warrior')
}

function refineWithinProfile(entries: ActorModelManifestEntry[], actor: NormalizedActorModelInput): ActorModelManifestEntry | undefined {
  if (entries.length < 2) return undefined
  if (actor.kind === 'hero') {
    // Класс героя виден всем игрокам: первая запись профиля с этим классом.
    const archetype = slug(actor.archetype ?? '')
    return archetype ? entries.find((entry) => entry.archetypes?.some((item) => slug(item) === archetype)) : undefined
  }
  // Для врагов — только отдельные слова показанного имени: «Скелет-маг»,
  // но не «Магистр». Слова первой записи профиля описывают сам профиль
  // («скелет», «воин») и вариант не выбирают: иначе любое имя «Скелет …»
  // уводило бы к случайной поздней записи с тем же общим словом.
  const generic = new Set((entries[0].archetypes ?? []).map(slug))
  const distinctive = new Set(slug(actor.label).split('-').filter((word) => word && !generic.has(word)))
  if (!distinctive.size) return undefined
  return entries.slice(1).find((entry) => entry.archetypes?.some((item) => distinctive.has(slug(item))))
}

/** Возвращает выбранную запись каталога без сетевых запросов. */
export function resolveModelProfile(input: ActorModelInput, manifest: ActorModelManifest = DEFAULT_ACTOR_MODEL_MANIFEST): ActorModelManifestEntry {
  const actor = normalizeActorInput(input)
  const catalog = validateModelManifest(manifest)
  const explicit = actor.modelKey ? catalog.models.find((entry) => entry.key === actor.modelKey) : undefined
  if (explicit) return explicit
  if (!actor.modelKey && (actor.kind === 'neutral' || actor.kind === 'enemy')) {
    const name = slug(actor.label).replace(/-\d+$/u, '')
    if (name === 'каэлан-вердант') return {key:'astohan-mounted-kaelan', profile:'warrior', height:2.05, url:null, rights:{source:'Сказание',license:'original'}}
    if (name === 'незнакомец-в-пепельном-плаще') return {key:'astohan-ash-traveler',profile:'warrior',height:1.43,url:null,rights:{source:'Сказание',license:'original'}}
  }
  if ((actor.kind === 'summon' || actor.kind === 'enemy') && isCampaignSummonKey(actor.modelKey)) {
    return { key: actor.modelKey, profile: 'beast', height: 1.15, url: null, rights: { source: 'Сказание', license: 'original' } }
  }
  const species = authoredEnemyEntry(actor, catalog.models)
  if (species) return species
  const astohanNpcKey = astohanNpcModelKey(actor) ?? residentModelKey(actor)
  if (astohanNpcKey) {
    const astohanNpc = catalog.models.find((entry) => entry.key === astohanNpcKey)
    if (astohanNpc) return astohanNpc
  }
  const astohanHero = astohanHeroFigureEntry(actor, catalog.models)
  if (astohanHero) return astohanHero
  // Дальше — только автоподбор: записи с auto=false открываются лишь по ключу.
  const automatic = catalog.models.filter((entry) => entry.auto !== false)
  const visibleProfile = visibleActorProfile(actor)
  if (visibleProfile) {
    const visibleEntry = catalog.models.find((entry) => entry.key === visibleProfile && entry.profile === visibleProfile)
      ?? automatic.find((entry) => entry.profile === visibleProfile)
      ?? DEFAULT_ACTOR_MODEL_MANIFEST.models.find((entry) => entry.profile === visibleProfile)
    if (visibleEntry) return visibleEntry
  }
  // Серверная внешность уже прошла проверку прав. Она должна предшествовать
  // actorIds/archetype: иначе локальный каталог может раскрыть замаскированный
  // профиль по прежнему идентификатору или классу.
  const serverProfile = actor.appearance?.profile
  if (serverProfile) {
    const sameProfile = automatic.filter((entry) => entry.profile === serverProfile)
    // Внутри профиля, уже разрешённого сервером, выбирается подходящий
    // вариант по публичным данным: класс героя (виден всем игрокам) или
    // показанное на доске имя врага («Скелет-маг»). Профиль при этом не
    // меняется, поэтому замаскированный враг остаётся в своём обобщённом виде.
    const refined = refineWithinProfile(sameProfile, actor)
    if (refined) return refined
    const byServerProfile = sameProfile[0]
    if (byServerProfile) return byServerProfile
    const fallback = DEFAULT_ACTOR_MODEL_MANIFEST.models.find((entry) => entry.profile === serverProfile)
    if (fallback) return fallback
  }
  const byActorId = catalog.models.find((entry) => entry.actorIds?.includes(actor.id))
  if (byActorId) return byActorId
  const requestedArchetype = slug(actor.archetype ?? '')
  // Сначала точное значение из каталога: запись `humanoid` или конкретный
  // класс должна иметь приоритет над fuzzy-профилем из более ранней строки.
  const byExactArchetype = requestedArchetype
    ? automatic.find((entry) => entry.archetypes?.some((item) => slug(item) === requestedArchetype))
    : undefined
  if (byExactArchetype) return byExactArchetype
  const requestedProfile = profileFromText(actor.archetype ?? '')
  const byProfile = requestedProfile ? automatic.find((entry) => entry.profile === requestedProfile) : undefined
  if (byProfile) return byProfile
  const profile = fallbackProfile(actor)
  return automatic.find((entry) => entry.profile === profile) ?? DEFAULT_ACTOR_MODEL_MANIFEST.models.find((entry) => entry.profile === profile)!
}

/** Данные для select/дисклозера в браузере; состояние выбора может жить в localStorage. */
export function availableActorModels(manifest: ActorModelManifest = DEFAULT_ACTOR_MODEL_MANIFEST): ActorModelChoice[] {
  return validateModelManifest(manifest).models.map((entry) => ({
    key: entry.key,
    label: entry.name_ru || profileLabels[entry.profile],
    profile: entry.profile,
    source: entry.url ? 'glb' : 'procedural',
    actorIds: [...(entry.actorIds ?? [])],
    archetypes: [...(entry.archetypes ?? [])],
  }))
}

export async function loadActorModelManifest(options: Pick<ActorModelOptions, 'manifestUrl' | 'fetcher' | 'signal' | 'timeoutMs' | 'maxManifestBytes'> = {}): Promise<ActorModelManifest> {
  const url = safeManifestUrl(options.manifestUrl ?? DEFAULT_MANIFEST_URL)
  if (!url) throw new Error('manifestUrl должен указывать на локальный /assets/models/*.json')
  const fetcher = options.fetcher ?? fetch
  const maxBytes = options.maxManifestBytes ?? DEFAULT_MAX_MANIFEST_BYTES
  const timeoutMs = Math.max(250, Math.min(30_000, options.timeoutMs ?? 5_000))
  const cacheable = !options.fetcher && !options.signal
  let promise = cacheable ? manifestCache.get(url) : undefined
  if (promise) recordModelAssetCacheHit()
  if (!promise) {
    promise = loadModelAssetBuffer(fetcher, url, { signal: options.signal, timeoutMs, maxBytes })
      .then((buffer) => validateModelManifest(JSON.parse(new TextDecoder().decode(buffer))))
    if (cacheable) manifestCache.set(url, promise)
  }
  try { return await promise } catch (error) {
    if (cacheable && manifestCache.get(url) === promise) manifestCache.delete(url)
    throw error
  }
}

async function loadGlbBuffer(url: string, options: ActorModelOptions): Promise<ArrayBuffer> {
  const timeoutMs = Math.max(250, Math.min(30_000, options.timeoutMs ?? 8_000))
  const maxBytes = options.maxGlbBytes ?? DEFAULT_MAX_GLB_BYTES
  const fetcher = options.fetcher ?? (typeof fetch === 'function' ? fetch : undefined)
  const buffer = await loadSharedModelBuffer(url, { signal: options.signal, timeoutMs, maxBytes, fetcher })
  if (options.signal?.aborted) throw options.signal.reason ?? new Error('Загрузка модели отменена')
  return buffer
}

/** Очищает кэш байтов; уже созданные фигурки продолжают владеть своими ресурсами. */
export function clearActorModelCache(url?: string): void {
  if (url) {
    const modelUrl = safeModelUrl(url)
    const manifestUrl = safeManifestUrl(url)
    if (modelUrl) clearSharedModelBufferCache(modelUrl)
    if (manifestUrl) manifestCache.delete(manifestUrl)
  } else {
    clearSharedModelBufferCache()
    manifestCache.clear()
  }
}

function material(hex: string, options: { metalness?: number; roughness?: number; emissive?: string } = {}): MeshStandardMaterial {
  const result = new MeshStandardMaterial({
    color: hex,
    roughness: options.roughness ?? .78,
    metalness: options.metalness ?? .08,
    flatShading: true,
  })
  if (options.emissive) { result.emissive = new Color(options.emissive); result.emissiveIntensity = .45 }
  return result
}

function smoothMaterial(hex: string, options: { metalness?: number; roughness?: number; emissive?: string } = {}): MeshStandardMaterial {
  const result = material(hex, options)
  result.flatShading = false
  result.needsUpdate = true
  return result
}

function maybeColor(value: string | undefined, fallback: string): string {
  if (!value) return fallback
  try { return `#${new Color(value).getHexString()}` } catch { return fallback }
}

function mesh<T extends BufferGeometry>(parent: Object3D, geometry: T, surface: Material, name: string, position?: [number, number, number], rotation?: [number, number, number]): Mesh<T, Material> {
  const result = new Mesh(geometry, surface)
  result.name = name
  result.castShadow = true
  result.receiveShadow = true
  if (position) result.position.set(...position)
  if (rotation) result.rotation.set(...rotation)
  parent.add(result)
  return result
}

function cube(parent: Object3D, name: string, size: [number, number, number], surface: Material, position: [number, number, number], rotation?: [number, number, number]) {
  return mesh(parent, new BoxGeometry(...size), surface, name, position, rotation)
}

function cylinder(parent: Object3D, name: string, radiusTop: number, radiusBottom: number, height: number, surface: Material, position: [number, number, number], rotation?: [number, number, number], segments = 8) {
  return mesh(parent, new CylinderGeometry(radiusTop, radiusBottom, height, segments), surface, name, position, rotation)
}

function cone(parent: Object3D, name: string, radius: number, height: number, surface: Material, position: [number, number, number], rotation?: [number, number, number], segments = 8) {
  return mesh(parent, new ConeGeometry(radius, height, segments), surface, name, position, rotation)
}

function sphere(parent: Object3D, name: string, radius: number, surface: Material, position: [number, number, number], scale?: [number, number, number]) {
  const result = mesh(parent, new SphereGeometry(radius, 10, 6), surface, name, position)
  if (scale) result.scale.set(...scale)
  return result
}

function smoothSphere(parent: Object3D, name: string, radius: number, surface: Material, position: [number, number, number], scale?: [number, number, number]) {
  const result = mesh(parent, new SphereGeometry(radius, 18, 12), surface, name, position)
  if (scale) result.scale.set(...scale)
  return result
}

type Rig = {
  motion: Group
  parts: Map<string, Object3D>
  rest: Map<Object3D, { position: Vector3; rotation: { x: number; y: number; z: number } }>
}

function registerPart(rig: Rig, key: string, part: Object3D): Object3D {
  part.name = `rig-${key}`
  rig.parts.set(key, part)
  rig.rest.set(part, { position: part.position.clone(), rotation: { x: part.rotation.x, y: part.rotation.y, z: part.rotation.z } })
  return part
}

function newRig(root: Group): Rig {
  const motion = new Group()
  motion.name = 'actor-motion'
  root.add(motion)
  return { motion, parts: new Map(), rest: new Map() }
}

function part(rig: Rig, key: string, position: [number, number, number]): Group {
  const result = new Group()
  result.position.set(...position)
  registerPart(rig, key, result)
  rig.motion.add(result)
  return result
}

function resetRig(rig: Rig) {
  rig.motion.position.set(0, 0, 0)
  rig.motion.rotation.set(0, 0, 0)
  for (const [object, rest] of rig.rest) {
    object.position.copy(rest.position)
    object.rotation.set(rest.rotation.x, rest.rotation.y, rest.rotation.z)
  }
}

function mainHandModelKey(appearance: ActorAppearance | undefined): string {
  return appearance?.version === 2 ? String(appearance.loadout.main_hand?.model_key ?? '').toLocaleLowerCase('en-US') : ''
}

type GlbAttackStyle = 'slash' | 'pierce' | 'bludgeon' | 'natural' | 'unarmed'
type GlbRangedStyle = 'bow' | 'crossbow' | 'thrown'

function glbAttackStyle(appearance: ActorAppearance | undefined): GlbAttackStyle {
  const key = mainHandModelKey(appearance)
  if (appearance?.profile === 'beast' || appearance?.profile === 'dragon') return 'natural'
  if (appearance?.equipment === 'unarmed') return 'unarmed'
  if (['club', 'greatclub', 'light-hammer', 'mace', 'quarterstaff', 'flail', 'maul', 'warhammer'].includes(key)
    || appearance?.equipment === 'staff') return 'bludgeon'
  if (['dagger', 'javelin', 'spear', 'lance', 'pike', 'rapier', 'shortsword', 'trident', 'morningstar', 'war-pick'].includes(key)
    || appearance?.equipment === 'dagger') return 'pierce'
  return 'slash'
}

/** Двуручное ближнее оружие: замах двумя руками вместо одноручного клипа. */
const TWO_HANDED_MELEE = new Set(['greatclub', 'glaive', 'greataxe', 'greatsword', 'halberd', 'maul'])

/** Стиль клипа удара по снаряжению; без внешности — образ модели по умолчанию. */
function attackClipStyle(appearance: ActorAppearance | undefined): ActorClipStyle | null {
  if (!appearance) return null
  if (TWO_HANDED_MELEE.has(mainHandModelKey(appearance))) return 'twohanded'
  const style = glbAttackStyle(appearance)
  return style === 'pierce' ? 'stab' : style === 'bludgeon' ? 'chop' : style === 'unarmed' ? 'unarmed' : style === 'slash' ? 'slash' : null
}

function rangedClipStyle(appearance: ActorAppearance | undefined): ActorClipStyle | null {
  if (!appearance) return null
  const style = glbRangedStyle(appearance)
  return style === 'thrown' ? 'throw' : style
}

/** Стиль, который может служить клипом позы по умолчанию (лук, но не арбалет). */
const DEFAULT_CLIP_STYLE: Partial<Record<ActorPose, ActorClipStyle>> = { attack: 'slash', 'ranged-attack': 'bow' }

function glbRangedStyle(appearance: ActorAppearance | undefined): GlbRangedStyle {
  const key = mainHandModelKey(appearance)
  if (key.includes('crossbow')) return 'crossbow'
  if (appearance?.equipment === 'dagger' || ['dagger', 'javelin', 'spear', 'trident', 'lance', 'pike', 'handaxe', 'battleaxe', 'greataxe', 'net'].includes(key)) return 'thrown'
  return 'bow'
}

function attackPoseProgress(progress: number): number {
  const contact = .3
  return progress < contact
    ? progress / contact * .5
    : .5 + (progress - contact) / (1 - contact) * .5
}

function rangedReleaseProgress(progress: number): number {
  const launch = .2
  return progress < launch ? progress / launch : Math.max(0, 1 - (progress - launch) / (1 - launch))
}

function applyProceduralPose(rig: Rig, pose: ActorPose, progress: number, appearance?: ActorAppearance, profile?: ActorModelProfile, crawl = 0): void {
  resetRig(rig)
  const p = MathUtils.clamp(progress, 0, 1)
  const wave = Math.sin(p * Math.PI * 2)
  const leftArm = rig.parts.get('leftArm')
  const rightArm = rig.parts.get('rightArm')
  const leftLeg = rig.parts.get('leftLeg')
  const rightLeg = rig.parts.get('rightLeg')
  const torso = rig.parts.get('torso')
  const head = rig.parts.get('head')
  if (isCombatConditionPose(pose)) {
    const upright = profile !== 'beast' && profile !== 'dragon'
    const [pitch, roll] = combatConditionLean(pose, upright)
    const surrender = pose === 'surrendered', prone = pose === 'prone', unconscious = pose === 'unconscious'
    // Встроенные части смотрят по −Z внутри развёрнутого тела.
    rig.motion.rotation.set(-pitch * p, 0, -roll * p)
    if (head) head.rotation.x += p * (surrender ? -.33 : unconscious ? -.27 : prone ? upright ? .12 : -.36 : .28)
    if (upright) {
      const spread = p * (surrender ? .52 : .28)
      if (leftArm) { leftArm.rotation.x += p * (surrender ? 2.20 : unconscious ? 1.30 : prone ? 2.24 + crawl * .41 : .72); leftArm.rotation.z -= spread }
      if (rightArm) { rightArm.rotation.x += p * (surrender ? 2.20 : unconscious ? .88 : prone ? 1.75 - crawl * .41 : -.56); rightArm.rotation.z += spread }
      if (leftLeg) leftLeg.rotation.x += p * (surrender ? -.57 : unconscious ? .88 : prone ? -.09 - crawl * .24 : -.75)
      if (rightLeg) rightLeg.rotation.x += p * (surrender ? .88 : unconscious ? .53 : prone ? -.18 + crawl * .24 : .85)
    } else {
      const fold = p * (prone ? 1.14 : surrender ? .68 : unconscious ? .57 : .54)
      if (leftArm) { leftArm.rotation.x += fold; leftArm.rotation.z -= p * (prone ? .70 : .16) }
      if (rightArm) { rightArm.rotation.x += fold * (pose === 'fled' ? -1 : 1); rightArm.rotation.z += p * (prone ? .70 : .16) }
      if (leftLeg) leftLeg.rotation.x -= fold
      if (rightLeg) rightLeg.rotation.x -= fold * (pose === 'fled' ? -1 : 1)
    }
  } else if (pose === 'idle') {
    rig.motion.position.y = Math.abs(wave) * .008
    if (torso) torso.position.z -= wave * .009
    if (head) { head.rotation.y += wave * .035; head.rotation.x += wave * .024 }
    if (leftArm) leftArm.rotation.z += wave * .025
    if (rightArm) rightArm.rotation.z -= wave * .025
  } else if (pose === 'walk') {
    const stride = Math.sin(p * Math.PI * 2)
    if (leftLeg) leftLeg.rotation.x = stride * .48
    if (rightLeg) rightLeg.rotation.x = -stride * .48
    if (leftArm) leftArm.rotation.x = -stride * .3
    if (rightArm) rightArm.rotation.x = stride * .3
    rig.motion.position.y = Math.abs(stride) * .025
  } else if (pose === 'attack') {
    const swing = Math.sin(attackPoseProgress(p) * Math.PI)
    const equipment = appearance?.equipment ?? 'unknown'
    if (profile === 'beast' || profile === 'dragon' || appearance?.profile === 'beast' || appearance?.profile === 'dragon') {
      const frontLeft = rig.parts.get('leftArm')
      const frontRight = rig.parts.get('rightArm')
      if (frontLeft) frontLeft.rotation.x = -swing * .72
      if (frontRight) frontRight.rotation.x = swing * .72
      if (head) head.rotation.x = -swing * .16
      rig.motion.position.z = -swing * .06
    } else if (equipment === 'unarmed') {
      if (rightArm) { rightArm.rotation.z = -.72 + swing * 1.22; rightArm.rotation.x = -.14 - swing * .2 }
      if (leftArm) { leftArm.rotation.z = .48 - swing * .72; leftArm.rotation.x = -.08 - swing * .16 }
      if (torso) torso.rotation.y = -.1 + swing * .24
      rig.motion.position.z = -swing * .075
    } else if (equipment === 'dagger') {
      // Короткий клинок читается как выпад, а не как широкий замах мечом.
      if (rightArm) { rightArm.rotation.z = -.64 + swing * .5; rightArm.rotation.x = -.48 - swing * .22 }
      if (leftArm) leftArm.rotation.z = .16 - swing * .1
      if (torso) torso.rotation.y = -.12 + swing * .22
      rig.motion.position.z = -swing * .085
    } else if (equipment === 'staff') {
      // Посох/дробящий удар проходит ниже и тяжелее, с заметным возвратом.
      if (rightArm) { rightArm.rotation.z = -.92 + swing * 1.18; rightArm.rotation.x = .12 + swing * .18 }
      if (leftArm) { leftArm.rotation.z = .3 - swing * .35; leftArm.rotation.x = .08 + swing * .12 }
      if (torso) torso.rotation.y = -.2 + swing * .34
      rig.motion.position.z = -swing * .055
    } else {
      // Меч и неизвестное оружие сохраняют широкий рубящий профиль.
      if (rightArm) rightArm.rotation.z = -1.05 + swing * 1.7
      if (leftArm) leftArm.rotation.z = .18 - swing * .2
      if (torso) torso.rotation.y = -.22 + swing * .42
      rig.motion.position.z = -swing * .045
    }
  } else if (pose === 'ranged-attack') {
    const modelKey = mainHandModelKey(appearance)
    const thrownModel = ['dagger', 'javelin', 'spear', 'trident', 'lance', 'pike', 'handaxe', 'battleaxe', 'greataxe', 'net'].includes(modelKey)
    const thrown = (appearance?.equipment === 'dagger' || thrownModel) && !modelKey.includes('bow') && !modelKey.includes('crossbow')
    const crossbow = modelKey.includes('crossbow')
    // У процедурной фигурки нет отдельного клипа: натяжка лука, постановка
    // арбалета и бросок короткого клинка имеют разные силуэты.
    const draw = rangedReleaseProgress(p)
    if (thrown) {
      if (rightArm) { rightArm.rotation.z = -.74 + draw * 1.1; rightArm.rotation.x = -.15 - draw * .55 }
      if (leftArm) leftArm.rotation.z = .2 - draw * .15
      if (torso) torso.rotation.y = -.16 + draw * .28
      rig.motion.position.z = -draw * .08
    } else if (crossbow) {
      if (leftArm) { leftArm.rotation.z = .22 - draw * .1; leftArm.rotation.x = -.48 - draw * .14 }
      if (rightArm) { rightArm.rotation.z = -.56 + draw * .18; rightArm.rotation.x = -.5 - draw * .12 }
      if (torso) torso.rotation.y = -.03 + draw * .08
    } else {
      if (leftArm) { leftArm.rotation.z = .42 - draw * .18; leftArm.rotation.x = -.55 - draw * .16 }
      if (rightArm) { rightArm.rotation.z = -.42 + draw * .1; rightArm.rotation.x = -.62 - draw * .2 }
      if (torso) torso.rotation.y = -.08 + draw * .1
    }
  } else if (pose === 'cast') {
    const lift = Math.sin(MathUtils.clamp(p, 0, 1) * Math.PI)
    if (leftArm) { leftArm.rotation.z = .7 - lift * .9; leftArm.rotation.x = -.35 }
    if (rightArm) { rightArm.rotation.z = -.7 + lift * .9; rightArm.rotation.x = -.35 }
    if (head) head.rotation.x = -.08
    rig.motion.position.y = lift * .02
  } else if (pose === 'hit') {
    const recoil = Math.sin(MathUtils.clamp(p, 0, 1) * Math.PI)
    rig.motion.rotation.z = recoil * .18
    rig.motion.position.z = recoil * .11
    if (torso) torso.rotation.x = recoil * .1
    if (head) head.rotation.x = recoil * .18
  } else if (pose === 'death') {
    const fall = MathUtils.clamp(p, 0, 1)
    rig.motion.rotation.z = fall * 1.32
    if (leftArm) leftArm.rotation.z = fall * .8
    if (rightArm) rightArm.rotation.z = -fall * .8
  }
}

function base(root: Group, accent: string, neutral = '#665b4d') {
  cylinder(root, 'miniature-base', .29, .34, .05, material(neutral, { metalness: .32, roughness: .58 }), [0, .025, 0], undefined, 24)
  cylinder(root, 'miniature-base-inlay', .205, .205, .008, material(accent, { metalness: .25, roughness: .55 }), [0, .055, 0], undefined, 24)
  mesh(root, new TorusGeometry(.28, .012, 8, 40), material('#b49b73', { metalness: .45, roughness: .5 }), 'miniature-base-rim', [0, .058, 0], [-Math.PI / 2, 0, 0])
}

type Palette = { skin: string; cloth: string; clothDark: string; metal: string; leather: string; wood: string; bone: string; accent: string }

const PALETTES: Record<ActorModelProfile, Palette> = {
  warrior: { skin: '#9a7864', cloth: '#6f3e3d', clothDark: '#292d35', metal: '#77808a', leather: '#46382f', wood: '#594336', bone: '#d2c2a5', accent: '#587ca5' },
  mage: { skin: '#94766d', cloth: '#3f4d6b', clothDark: '#202b42', metal: '#9d8b62', leather: '#4a3a33', wood: '#674b35', bone: '#c4b593', accent: '#7d8ec0' },
  rogue: { skin: '#987967', cloth: '#59614b', clothDark: '#252b2a', metal: '#6f7777', leather: '#5b3f2c', wood: '#5b4233', bone: '#c9b89e', accent: '#72907a' },
  goblin: { skin: '#66764e', cloth: '#76533c', clothDark: '#293a2b', metal: '#81766b', leather: '#4b3529', wood: '#573c2d', bone: '#c9b58e', accent: '#8b7152' },
  skeleton: { skin: '#c9bea1', cloth: '#2d2f36', clothDark: '#16181d', metal: '#666d73', leather: '#4a3629', wood: '#563c2e', bone: '#e1d3b0', accent: '#9c5960' },
  beast: { skin: '#766451', cloth: '#4f443a', clothDark: '#26221f', metal: '#7b766c', leather: '#4b3529', wood: '#533b2d', bone: '#c6b494', accent: '#9c7151' },
  dragon: { skin: '#6e1c14', cloth: '#a5481c', clothDark: '#2a0d0a', metal: '#8a6d4a', leather: '#4b2018', wood: '#533b2d', bone: '#d8c39a', accent: '#e0902e' },
  'elder-tree': { skin: '#6f573f', cloth: '#5b7048', clothDark: '#2d3b28', metal: '#b6934f', leather: '#4b3828', wood: '#68503c', bone: '#c7b27a', accent: '#dfad52' },
  'ghost-maid': { skin: '#d9f8f5', cloth: '#b6e7e7', clothDark: '#527f8b', metal: '#caedf1', leather: '#7faeb6', wood: '#6e9aa3', bone: '#d6ffff', accent: '#75d8e1' },
}

function addSword(parent: Object3D, surface: Material, guard: Material, name = 'sword') {
  const weapon = new Group(); weapon.name = name
  cube(weapon, `${name}-blade`, [.035, .34, .014], surface, [0, .18, 0])
  cube(weapon, `${name}-point`, [.025, .07, .014], surface, [0, .385, 0], [0, 0, Math.PI / 4])
  cube(weapon, `${name}-guard`, [.16, .025, .035], guard, [0, .01, 0])
  cylinder(weapon, `${name}-grip`, .022, .022, .13, guard, [0, -.065, 0], undefined, 6)
  sphere(weapon, `${name}-pommel`, .035, guard, [0, -.145, 0])
  parent.add(weapon)
  return weapon
}

function addShield(parent: Object3D, surface: Material, rim: Material) {
  const shield = new Group(); shield.name = 'shield'
  mesh(shield, new CylinderGeometry(.18, .18, .045, 8), surface, 'shield-face', [0, 0, 0], [Math.PI / 2, 0, 0])
  mesh(shield, new TorusGeometry(.17, .012, 5, 16), rim, 'shield-rim', [0, 0, -.026], [Math.PI / 2, 0, 0])
  sphere(shield, 'shield-boss', .038, rim, [0, 0, -.045])
  parent.add(shield)
  return shield
}

function addStaff(parent: Object3D, wood: Material, crystal: Material) {
  const staff = new Group(); staff.name = 'staff'
  // Хват находится в начале координат, древко идёт от -.55 до +.65.
  // Кристалл остаётся над ладонью, когда сокет направлен вверх по мировой Y.
  cylinder(staff, 'staff-shaft', .018, .026, 1.2, wood, [0, .05, 0], undefined, 7)
  sphere(staff, 'staff-crystal', .065, crystal, [0, .70, 0], [.85, 1.2, .85])
  mesh(staff, new TorusGeometry(.078, .008, 5, 12), crystal, 'staff-ring', [0, .70, 0], [Math.PI / 2, 0, 0])
  parent.add(staff)
  return staff
}

function addBow(parent: Object3D, wood: Material, string: Material) {
  const bow = new Group(); bow.name = 'bow'
  mesh(bow, new TorusGeometry(.22, .014, 5, 18, Math.PI), wood, 'bow-limb', [0, .17, 0], [Math.PI / 2, 0, Math.PI / 2])
  cylinder(bow, 'bow-grip', .018, .018, .11, wood, [0, .01, 0], undefined, 6)
  cylinder(bow, 'bow-string', .006, .006, .42, string, [0, .17, 0], [0, 0, 0], 5)
  parent.add(bow)
  return bow
}

/** Имена комплектов, присутствие которых подтверждено подготовленными KayKit GLB. */
const KAYKIT_EQUIPMENT_NAMES = new Set([
  '1H_Sword_Offhand', '1H_Sword', '2H_Sword',
  'Badge_Shield', 'Rectangle_Shield', 'Round_Shield', 'Spike_Shield',
  'Spellbook', 'Spellbook_open', '1H_Wand', '2H_Staff',
  'Knife_Offhand', 'Knife', '1H_Crossbow', '2H_Crossbow', 'Throwable',
])

function objectByName(root: Group, ...names: string[]): Object3D | undefined {
  for (const name of names) {
    const exact = root.getObjectByName(name)
    if (exact) return exact
  }
  const compact = new Set(names.map((name) => name.replace(/[^a-z\d]/giu, '').toLocaleLowerCase('en-US')))
  let result: Object3D | undefined
  root.traverse((object) => {
    if (!result && compact.has(object.name.replace(/[^a-z\d]/giu, '').toLocaleLowerCase('en-US'))) result = object
  })
  return result
}

type AccessoryController = {
  equipment: ActorEquipment | undefined
  setEquipment: (equipment: ActorEquipment | undefined) => void
  refresh: (prone?: number) => void
  dispose: () => void
}

type AccessoryControllerOptions = {
  root: Group
  palette: Palette
  leftParent?: Object3D
  rightParent?: Object3D
  /** Процедурная фигурка сохраняет старый комплект при отсутствии appearance. */
  legacy?: () => Group[]
  /** Сокеты Quaternius используют forward +Z; KayKit уже задаёт orientation в socket. */
  socketKind?: 'kaykit' | 'quaternius' | 'native' | 'procedural'
  /** Размер рецепта в world units; задаётся только для уже вписанного GLB. */
  worldScale?: number
}

function orientStaffToWorldUp(accessory: Group, parent: Object3D): void {
  const parentRotation = parent.getWorldQuaternion(new Quaternion()).invert()
  const localUp = new Vector3(0, 1, 0).applyQuaternion(parentRotation).normalize()
  accessory.quaternion.setFromUnitVectors(new Vector3(0, 1, 0), localUp)
}

function accessoryTransform(accessory: Group, kind: 'sword' | 'shield' | 'bow' | 'staff' | 'dagger', socketKind: AccessoryControllerOptions['socketKind'], parent?: Object3D): void {
  if (socketKind === 'procedural') {
    const position: Record<typeof kind, [number, number, number]> = {
      sword: [0, -.39, -.02], shield: [0, -.3, -.04], bow: [0, -.28, -.035], staff: [0, -.37, .04], dagger: [0, -.37, -.02],
    }
    accessory.position.set(...position[kind])
    if (kind === 'sword') accessory.rotation.z = -.12
    if (kind === 'bow') accessory.rotation.z = -.26
    if (kind === 'staff') accessory.rotation.z = -.12
    if (kind === 'dagger') accessory.rotation.z = -.12
    return
  }
  if (socketKind === 'native') {
    // Кости Fist у гоблина уже ориентированы под хват. Повторная поправка
    // Quaternius +Z разворачивает опущенный клинок поперёк руки.
    // У моделей без рук `attach` освобождает аксессуар до его показа.
    accessory.position.set(0, 0, 0)
    return
  }
  accessory.position.set(0, socketKind === 'quaternius' ? 0 : .03, 0)
  // Quaternius assembled actors declare +Z as forward. The recipes use +Y as
  // their grip axis, so rotate the local accessory frame once at the socket.
  if (socketKind === 'quaternius') {
    if (kind === 'staff' && parent) {
      // Посох держится вертикально. Исходный поворот сокета следопыта
      // отличается от KayKit: фиксированная поправка оставляла кристалл
      // повёрнутым вбок у ног.
      orientStaffToWorldUp(accessory, parent)
    } else accessory.rotation.x = Math.PI / 2
  }
}

/**
 * Встроенное снаряжение KayKit 2.0 / Skeletons 1.1: статические меши на
 * handslot, подготовленные tools/import-kaykit-models.mjs --v2.
 */
const KAYKIT_GEAR_PREFIX = 'KayKitGear_'

function isKayKitEquipment(object: Object3D): boolean {
  return KAYKIT_EQUIPMENT_NAMES.has(object.name) || object.name.startsWith(KAYKIT_GEAR_PREFIX)
}

function hideKayKitEquipment(root: Group, hidden: Map<Object3D, boolean>, value: boolean): void {
  root.traverse((object) => {
    if (!isKayKitEquipment(object)) return
    if (value) {
      if (!hidden.has(object)) hidden.set(object, object.visible)
      object.visible = false
    } else if (hidden.has(object)) object.visible = hidden.get(object)!
  })
}

function createAccessoryController(options: AccessoryControllerOptions): AccessoryController {
  const active: Group[] = []
  const hidden = new Map<Object3D, boolean>()
  let current: ActorEquipment | undefined
  let initialized = false
  let disposed = false

  const clearActive = () => {
    for (const accessory of active.splice(0)) {
      accessory.removeFromParent()
      disposeObject(accessory)
    }
  }
  const attach = (parent: Object3D | undefined, accessory: Group, kind: 'sword' | 'shield' | 'bow' | 'staff' | 'dagger') => {
    if (!parent) { accessory.removeFromParent(); disposeObject(accessory); return }
    accessoryTransform(accessory, kind, options.socketKind, parent)
    if (options.worldScale && options.worldScale > 0) {
      const parentScale = parent.getWorldScale(new Vector3())
      accessory.scale.set(
        accessory.scale.x * (parentScale.x > 1e-6 ? options.worldScale / parentScale.x : options.worldScale),
        accessory.scale.y * (parentScale.y > 1e-6 ? options.worldScale / parentScale.y : options.worldScale),
        accessory.scale.z * (parentScale.z > 1e-6 ? options.worldScale / parentScale.z : options.worldScale),
      )
    }
    active.push(accessory)
  }
  const addSwordAccessory = (side: 'left' | 'right', name = 'sword', kind: 'sword' | 'dagger' = 'sword') => {
    const parent = side === 'left' ? options.leftParent : options.rightParent
    const sword = addSword(parent ?? options.root, material(options.palette.metal, { metalness: .48, roughness: .52 }), material(options.palette.leather), name)
    if (kind === 'dagger') sword.scale.set(.72, .72, .72)
    attach(parent, sword, kind)
  }
  const addShieldAccessory = () => {
    const parent = options.leftParent
    const shield = addShield(parent ?? options.root, material('#475b66'), material(options.palette.metal, { metalness: .48, roughness: .52 }))
    attach(parent, shield, 'shield')
  }
  const addBowAccessory = () => {
    const parent = options.rightParent
    const bow = addBow(parent ?? options.root, material(options.palette.wood), material('#af9b7a'))
    attach(parent, bow, 'bow')
  }
  const addStaffAccessory = () => {
    const parent = options.leftParent ?? options.rightParent
    const staff = addStaff(parent ?? options.root, material(options.palette.wood), material(options.palette.accent, { emissive: options.palette.accent, roughness: .42 }))
    attach(parent, staff, 'staff')
  }
  const addEquipment = (equipment: ActorEquipment) => {
    if (equipment === 'sword') addSwordAccessory('right')
    else if (equipment === 'sword-shield') { addSwordAccessory('right'); addShieldAccessory() }
    else if (equipment === 'bow') addBowAccessory()
    else if (equipment === 'staff') addStaffAccessory()
    else if (equipment === 'dagger') addSwordAccessory('right', 'dagger', 'dagger')
  }
  const setEquipment = (requested: ActorEquipment | undefined) => {
    if (disposed) return
    const equipment = requested === undefined || isEquipment(requested) ? requested : 'unknown'
    if (initialized && current === equipment) return
    clearActive()
    if (equipment === undefined) {
      hideKayKitEquipment(options.root, hidden, false)
      active.push(...(options.legacy?.() ?? []))
    } else {
      hideKayKitEquipment(options.root, hidden, true)
      addEquipment(equipment)
    }
    current = equipment
    initialized = true
  }
  const rest = new WeakMap<Group, Quaternion>()
  const result: AccessoryController = {
    get equipment() { return current },
    setEquipment,
    refresh: (prone = 0) => {
      if (options.socketKind !== 'quaternius') return
      for (const accessory of active) {
        const parent = accessory.parent
        if (!parent) continue
        if (!rest.has(accessory)) rest.set(accessory, accessory.quaternion.clone())
        accessory.quaternion.copy(rest.get(accessory)!)
        if (accessory.name === 'staff') orientStaffToWorldUp(accessory, parent)
        if (!prone) continue
        // Плашмя вдоль земли. Длинные аксессуары не служат подпоркой всему телу.
        const attitude = parent.getWorldQuaternion(new Quaternion()).invert()
          .multiply(options.root.getWorldQuaternion(new Quaternion()))
        attitude.multiply(new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), Math.PI / 2))
        accessory.quaternion.slerp(attitude, MathUtils.smoothstep(prone, .3, 1))
      }
    },
    dispose: () => {
      if (disposed) return
      disposed = true
      clearActive()
      hideKayKitEquipment(options.root, hidden, false)
      hidden.clear()
    },
  }
  return result
}

function createProceduralEquipment(rig: Rig, profile: ActorModelProfile, palette: Palette, input: NormalizedActorModelInput): AccessoryController {
  const leftParent = rig.parts.get('leftArm')
  const rightParent = rig.parts.get('rightArm')
  const legacy = () => {
    const added: Group[] = []
    if (profile === 'warrior') {
      const sword = addSword(rightParent ?? rig.motion, material(palette.metal, { metalness: .48, roughness: .52 }), material(palette.leather))
      accessoryTransform(sword, 'sword', 'procedural')
      added.push(sword)
      const shield = addShield(leftParent ?? rig.motion, material('#475b66'), material(palette.metal, { metalness: .48, roughness: .52 }))
      accessoryTransform(shield, 'shield', 'procedural')
      added.push(shield)
    } else if (profile === 'mage') {
      const staff = addStaff(leftParent ?? rig.motion, material(palette.wood), material(palette.accent, { emissive: palette.accent, roughness: .42 }))
      accessoryTransform(staff, 'staff', 'procedural')
      added.push(staff)
    } else if (profile === 'rogue') {
      const bow = addBow(rightParent ?? rig.motion, material(palette.wood), material('#af9b7a'))
      accessoryTransform(bow, 'bow', 'procedural')
      added.push(bow)
      const dagger = addSword(leftParent ?? rig.motion, material(palette.metal, { metalness: .48, roughness: .52 }), material(palette.leather), 'short-blade')
      accessoryTransform(dagger, 'dagger', 'procedural')
      dagger.rotation.z = 0
      added.push(dagger)
    } else if (profile === 'goblin') {
      const cleaver = addSword(rightParent ?? rig.motion, material(palette.metal, { metalness: .48, roughness: .52 }), material(palette.leather), 'rusty-cleaver')
      accessoryTransform(cleaver, 'sword', 'procedural')
      cleaver.rotation.z = -.28
      cleaver.scale.set(1.05, .9, 1)
      added.push(cleaver)
    } else if (profile === 'skeleton') {
      const sword = addSword(rightParent ?? rig.motion, material(palette.metal, { metalness: .48, roughness: .52 }), material(palette.leather))
      accessoryTransform(sword, 'sword', 'procedural')
      added.push(sword)
    }
    return added
  }
  const controller = createAccessoryController({ root: rig.motion.parent as Group, palette, leftParent, rightParent, legacy, socketKind: 'procedural' })
  controller.setEquipment(input.appearance?.equipment)
  return controller
}

function addHumanoidParts(root: Group, profile: ActorModelProfile, palette: Palette, input: NormalizedActorModelInput): Rig {
  const rig = newRig(root)
  const torso = part(rig, 'torso', [0, .69, 0])
  const pelvis = part(rig, 'pelvis', [0, .48, 0])
  const head = part(rig, 'head', [0, 1.12, 0])
  const leftArm = part(rig, 'leftArm', [-.24, .88, 0])
  const rightArm = part(rig, 'rightArm', [.24, .88, 0])
  const leftLeg = part(rig, 'leftLeg', [-.105, .48, 0])
  const rightLeg = part(rig, 'rightLeg', [.105, .48, 0])

  const bodySurface = material(palette.cloth)
  const darkSurface = material(palette.clothDark)
  const skin = material(palette.skin)
  const leather = material(palette.leather)
  const metal = material(palette.metal, { metalness: .48, roughness: .52 })
  const bone = material(palette.bone, { roughness: .86 })

  if (profile === 'mage') {
    mesh(torso, new ConeGeometry(.28, .58, 9), bodySurface, 'mage-robe', [0, 0, 0])
    cylinder(torso, 'mage-belt', .22, .22, .035, leather, [0, -.18, 0], undefined, 12)
  } else {
    cylinder(torso, 'torso-armor', .215, .26, .43, bodySurface, [0, 0, 0], undefined, 8)
    cube(torso, 'torso-panel', [.22, .23, .035], profile === 'warrior' ? metal : darkSurface, [0, .015, -.21])
    cylinder(pelvis, 'belt', .22, .22, .07, leather, [0, 0, 0], undefined, 10)
  }
  cube(pelvis, 'hip-cloth', [.27, .15, .18], darkSurface, [0, -.04, 0])

  for (const [arm, side] of [[leftArm, -1] as const, [rightArm, 1] as const]) {
    cylinder(arm, `${side < 0 ? 'left' : 'right'}-upper-arm`, .052, .064, .22, profile === 'skeleton' ? bone : bodySurface, [0, -.12, 0], undefined, 7)
    sphere(arm, `${side < 0 ? 'left' : 'right'}-shoulder`, .075, profile === 'warrior' ? metal : bodySurface, [0, -.015, 0])
    cylinder(arm, `${side < 0 ? 'left' : 'right'}-forearm`, .042, .052, .19, profile === 'skeleton' ? bone : leather, [0, -.315, 0], undefined, 7)
    sphere(arm, `${side < 0 ? 'left' : 'right'}-hand`, .047, profile === 'skeleton' ? bone : skin, [0, -.42, 0])
  }
  for (const [leg, side] of [[leftLeg, -1] as const, [rightLeg, 1] as const]) {
    cylinder(leg, `${side < 0 ? 'left' : 'right'}-leg`, .065, .075, .32, profile === 'skeleton' ? bone : darkSurface, [0, -.17, 0], undefined, 7)
    cube(leg, `${side < 0 ? 'left' : 'right'}-boot`, [.12, .11, .22], leather, [0, -.36, -.045])
  }
  sphere(head, 'head-shape', .145, profile === 'skeleton' ? bone : skin, [0, 0, 0], profile === 'goblin' ? [1.05, 1.1, .9] : undefined)

  if (profile === 'warrior') {
    cylinder(head, 'helmet', .16, .19, .13, metal, [0, .06, 0], undefined, 10)
    mesh(head, new TorusGeometry(.15, .018, 5, 16), metal, 'helmet-rim', [0, 0, 0])
    cone(head, 'helmet-crest', .035, .14, material(palette.accent), [0, .17, 0], [0, 0, 0])
  } else if (profile === 'mage') {
    mesh(head, new ConeGeometry(.2, .24, 9), bodySurface, 'mage-hood', [0, .08, 0])
    cylinder(head, 'mage-hood-band', .15, .16, .035, leather, [0, -.015, 0], undefined, 10)
    sphere(rightArm, 'spell-focus', .045, material(palette.accent, { emissive: palette.accent, roughness: .35 }), [0, -.42, -.02])
  } else if (profile === 'rogue') {
    mesh(head, new ConeGeometry(.175, .21, 8), darkSurface, 'rogue-hood', [0, .045, .01])
    cube(head, 'rogue-scarf', [.18, .055, .18], material('#6e503a'), [0, -.09, -.03])
    cube(torso, 'quiver', [.07, .22, .07], leather, [-.19, .02, .08], [.2, 0, -.18])
  } else if (profile === 'goblin') {
    const earSurface = skin
    cone(head, 'goblin-ear-left', .065, .2, earSurface, [-.12, .05, 0], [0, 0, -.85], 7)
    cone(head, 'goblin-ear-right', .065, .2, earSurface, [.12, .05, 0], [0, 0, .85], 7)
    sphere(head, 'goblin-nose', .055, skin, [0, -.015, -.135], [1, .8, 1.4])
    pelvis.rotation.x = .12; torso.rotation.x = -.08; head.rotation.x = .06
  } else if (profile === 'skeleton') {
    cube(head, 'skull-jaw', [.16, .075, .14], bone, [0, -.1, -.015])
    sphere(head, 'skull-cap', .14, bone, [0, .035, 0], [1, 1.05, .9])
    sphere(head, 'eye-left', .018, material('#9e5960', { emissive: '#d63f48' }), [-.048, .025, -.13])
    sphere(head, 'eye-right', .018, material('#9e5960', { emissive: '#d63f48' }), [.048, .025, -.13])
    for (const y of [-.08, .02, .12]) mesh(torso, new TorusGeometry(.14 - y * .08, .012, 5, 14), bone, `rib-${y}`, [0, y, -.005], [Math.PI / 2, 0, 0])
    pelvis.rotation.x = -.08
  }

  // Цвет игрока может выделить миниатюру, но не меняет принадлежность actor-а.
  const accent = maybeColor(input.color, palette.accent)
  cylinder(root, 'actor-color-ring', .215, .215, .012, material(accent, { metalness: .2, roughness: .5 }), [0, .064, 0], undefined, 20)
  return rig
}

function buildHumanoid(input: NormalizedActorModelInput, profile: ActorModelProfile): { root: Group; rig: Rig } {
  const root = new Group()
  root.name = `procedural-${profile}-${input.id}`
  const palette = PALETTES[profile]
  const accent = maybeColor(input.color, input.kind === 'enemy' ? '#a5524a' : input.kind === 'summon' ? '#4c8d85' : input.kind === 'neutral' ? '#82786a' : palette.accent)
  base(root, accent)
  const rig = addHumanoidParts(root, profile, palette, input)
  return { root, rig }
}

function buildBeast(input: NormalizedActorModelInput): { root: Group; rig: Rig } {
  const root = new Group(); root.name = `procedural-beast-${input.id}`
  const palette = PALETTES.beast
  const accent = maybeColor(input.color, input.kind === 'enemy' ? '#a5524a' : '#4c8d85')
  base(root, accent)
  const rig = newRig(root)
  const body = part(rig, 'torso', [0, .48, 0])
  const head = part(rig, 'head', [0, .67, -.3])
  const frontLeft = part(rig, 'leftArm', [-.15, .43, -.2])
  const frontRight = part(rig, 'rightArm', [.15, .43, -.2])
  const backLeft = part(rig, 'leftLeg', [-.15, .43, .2])
  const backRight = part(rig, 'rightLeg', [.15, .43, .2])
  const fur = material(palette.skin)
  const darkFur = material(palette.clothDark)
  const nose = material('#3b3029')
  sphere(body, 'beast-body', .25, fur, [0, 0, 0], [1.35, .82, 1.75])
  sphere(body, 'beast-chest', .2, material('#8d775f'), [0, .02, -.21], [1.15, .95, .8])
  sphere(head, 'beast-head', .2, fur, [0, .02, 0], [1.1, .95, 1.2])
  sphere(head, 'beast-muzzle', .105, material('#8b735b'), [0, -.03, -.19], [1, .8, 1.3])
  sphere(head, 'beast-nose', .045, nose, [0, -.015, -.29])
  cone(head, 'beast-ear-left', .08, .17, darkFur, [-.13, .18, -.01], [0, 0, -.25])
  cone(head, 'beast-ear-right', .08, .17, darkFur, [.13, .18, -.01], [0, 0, .25])
  for (const [leg, side, z] of [[frontLeft, -1, -.2] as const, [frontRight, 1, -.2] as const, [backLeft, -1, .2] as const, [backRight, 1, .2] as const]) {
    cylinder(leg, `beast-leg-${side}-${z}`, .055, .07, .31, fur, [0, -.18, 0], undefined, 7)
    sphere(leg, `beast-paw-${side}-${z}`, .075, darkFur, [0, -.35, -.025], [1, .5, 1.25])
  }
  const tail = part(rig, 'tail', [0, .5, .24])
  cylinder(tail, 'beast-tail', .065, .035, .4, fur, [0, .17, 0], [Math.PI / 2, 0, 0], 8)
  tail.rotation.x = -.45
  sphere(head, 'beast-eye-left', .018, material('#8a6a43', { emissive: '#5b3824' }), [-.08, .06, -.18])
  sphere(head, 'beast-eye-right', .018, material('#8a6a43', { emissive: '#5b3824' }), [.08, .06, -.18])
  cylinder(root, 'actor-color-ring', .215, .215, .012, material(accent, { metalness: .2, roughness: .5 }), [0, .064, 0], undefined, 20)
  return { root, rig }
}

type DragonSection = [x: number, y: number, z: number, halfWidth: number, halfDepth: number]

/** Эллиптические сечения вдоль позвоночника, конечности или рога. Общие вершины
 * соседних колец дают плавный переход нормалей в изгибе. */
function dragonLoft(parent: Object3D, name: string, surface: Material, sections: DragonSection[], sides = 20) {
  const spine = new CatmullRomCurve3(sections.map(([x, y, z]) => new Vector3(x, y, z)))
  const rows = 4 * (sections.length - 1)
  const vertices: number[] = []
  const indices: number[] = []
  for (let row = 0; row <= rows; row += 1) {
    const t = row / rows
    const at = spine.getPoint(t), tangent = spine.getTangent(t)
    const side = new Vector3(1, 0, 0).addScaledVector(tangent, -tangent.x).normalize()
    const up = new Vector3().crossVectors(tangent, side)
    const segment = Math.min(sections.length - 2, Math.floor(row / 4))
    const fraction = row / 4 - segment
    const width = MathUtils.lerp(sections[segment][3], sections[segment + 1][3], fraction)
    const depth = MathUtils.lerp(sections[segment][4], sections[segment + 1][4], fraction)
    for (let col = 0; col < sides; col += 1) {
      const angle = 2 * Math.PI * col / sides
      const p = at.clone().addScaledVector(side, width * Math.cos(angle)).addScaledVector(up, depth * Math.sin(angle))
      vertices.push(p.x, p.y, p.z)
      if (row === rows) continue
      const a = row * sides + col, b = row * sides + (col + 1) % sides
      indices.push(a, b, a + sides, b, b + sides, a + sides)
    }
  }
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute(vertices, 3))
  geometry.setIndex(indices)
  geometry.computeVertexNormals()
  return mesh(parent, geometry, surface, name)
}

/** Перепонка между двумя пальцами крыла. Лучи сходятся в одной вершине
 * запястья, а свободный край слегка провисает между кончиками костей. */
function dragonWingMembrane(wrist: Vector3, firstTip: Vector3, secondTip: Vector3, side: number) {
  const radialSteps = 10, across = 8
  const vertices = wrist.toArray()
  const indices: number[] = []
  for (let row = 1; row <= radialSteps; row += 1) {
    const radius = row / radialSteps
    const rowStart = vertices.length / 3
    for (let col = 0; col <= across; col += 1) {
      const fraction = col / across, scallop = Math.sin(fraction * Math.PI)
      const point = wrist.clone().lerp(firstTip.clone().lerp(secondTip, fraction), radius)
      point.x += side * .043 * Math.sin(radius * Math.PI) * scallop
      point.y += .058 * radius * radius * scallop
      vertices.push(point.x, point.y, point.z)
      if (col === 0) continue
      const left = rowStart + col - 1, right = left + 1
      if (row === 1) indices.push(0, right, left)
      else {
        const innerLeft = left - across - 1
        indices.push(innerLeft, innerLeft + 1, left, innerLeft + 1, right, left)
      }
    }
  }
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute(vertices, 3))
  geometry.setIndex(indices)
  geometry.computeVertexNormals()
  return geometry
}

/** Уточнение по видимому имени не затрагивает ручной выбор и маскировку. */
function visibleRedDragon(input: NormalizedActorModelInput) {
  if (input.modelKey || (input.kind !== 'neutral' && input.kind !== 'enemy')) return null
  if (astohanNpcStyle(input) === 'sargat') return 'sargat'
  const variant = campaignEnemySlug(input)
  return variant === 'young-red-dragon' || variant === 'red-dragon-wyrmling' ? variant : null
}

/** Резервная миниатюра дракона, когда файл модели недоступен. */
function buildDragon(input: NormalizedActorModelInput): { root: Group; rig: Rig } {
  const root = new Group()
  root.name = `procedural-dragon-${input.id}`
  const palette = PALETTES.dragon
  const plinth = new Group()
  plinth.scale.set(2.15, 1, 2.15)
  root.add(plinth)
  base(plinth, maybeColor(input.color, palette.accent))
  const rig = newRig(root)
  const body = part(rig, 'torso', [0, .68, .06])
  const neck = part(rig, 'neck', [0, .79, -.25])
  const head = part(rig, 'head', [0, 1.32, -.55])
  const tail = part(rig, 'tail', [0, .66, .48])
  const scute = smoothMaterial('#963c2c', { roughness: .72 })
  const scale = smoothMaterial(palette.skin, { roughness: .76 })
  const belly = smoothMaterial('#ad7048', { roughness: .81 })
  const web = smoothMaterial('#883526', { roughness: .87 })
  web.side = DoubleSide
  const dark = smoothMaterial('#372322'), horn = smoothMaterial('#c2a379')
  const eye = smoothMaterial('#ffc74b', { emissive: '#b85708' })

  dragonLoft(body, 'dragon-body', scale, [
    [0,.14,-.51,.03,.035], [0,.025,-.39,.28,.28], [0,.015,-.19,.39,.37],
    [0,.025,.08,.35,.32], [0,.01,.32,.32,.28], [0,-.005,.5,.19,.18], [0,-.02,.67,.075,.08],
  ])
  dragonLoft(neck, 'dragon-neck', scale, [
    [0,-.15,.14,.24,.22], [0,.03,-.03,.235,.24], [0,.22,-.13,.19,.18],
    [0,.40,-.17,.145,.14], [0,.52,-.29,.14,.13], [0,.55,-.39,.09,.08],
  ])
  for (let i = 0; i < 5; i += 1) {
    const f = i / 4
    smoothSphere(neck, 'throat-plate-' + i, .11, belly, [0,.075 + f * .32,-.245 - f * .045], [1.6 - .55*f,.55,.36])
  }
  dragonLoft(head, 'dragon-skull', scute, [
    [0,.075,.21,.055,.055], [0,.065,.10,.19,.135], [0,.05,-.015,.212,.14],
    [0,.025,-.14,.145,.10], [0,-.005,-.30,.105,.063], [0,-.01,-.40,.09,.055], [0,-.008,-.438,.05,.038],
  ])
  dragonLoft(head, 'dragon-lower-jaw', dark, [
    [0,-.055,.07,.11,.07], [0,-.101,-.095,.145,.045], [0,-.103,-.24,.104,.029],
    [0,-.099,-.365,.074,.023], [0,-.08,-.412,.035,.015],
  ])
  for (const s of [-1,1]) {
    const side = s === -1 ? 'left' : 'right'
    smoothSphere(head, 'dragon-eye-' + side, .043, eye, [s*.177,.085,-.073], [.8,.72,1.1])
    smoothSphere(head, 'dragon-pupil-' + side, .028, dark, [s*.202,.085,-.084], [.35,.85,.23])
    dragonLoft(head, 'dragon-brow-' + side, scale, [
      [s*.122,.091,-.172,.012,.010], [s*.175,.132,-.079,.044,.04], [s*.19,.142,.015,.045,.045], [s*.207,.151,.078,.017,.018],
    ], 12)
    smoothSphere(head, 'nostril-' + side, .021, dark, [s*.067,.032,-.398], [.77,.4,1])
    dragonLoft(head, 'dragon-horn-' + side, horn, [
      [s*.123,.14,.05,.068,.062], [s*.155,.215,.09,.061,.055], [s*.19,.267,.18,.048,.04],
      [s*.21,.295,.275,.029,.023], [s*.225,.36,.352,.004,.004],
    ], 14)
    dragonLoft(head, 'cheek-spur-' + side, horn, [
      [s*.162,.04,.057,.048,.04], [s*.216,.052,.13,.037,.029], [s*.286,.088,.238,.004,.004],
    ], 12)
    for (const z of [-.17,-.29]) cone(head,'dragon-fang-'+side+'-'+z,.018,.064,horn,[s*(z===-.17?.116:.083),-.067,z],[Math.PI,0,0],12)
  }

  for (const s of [-1,1]) {
    for (const front of [true,false]) {
      const legName = (s < 0 ? 'left' : 'right') + (front ? 'Arm' : 'Leg')
      const leg = part(rig, legName, [s * (front ? .28 : .265), .69, front ? -.26 : .34])
      const bend = front ? .10 : -.14
      dragonLoft(leg, legName + '-haunch', scale, [
        [0,.07,0,.125,.15], [s*.06,-.035,.01,.13,.15], [s*.105,-.22,bend,.098,.10],
        [s*.115,-.32,bend+.018,.072,.078], [s*.085,-.43,-bend*.62,.06,.07],
        [s*.085,-.55,-bend*.45,.044,.047], [s*.09,-.605,-.026,.047,.046],
      ])
      const toeY = -.605
      smoothSphere(leg,front?'dragon-claw-'+s:'dragon-hind-paw-'+s,.076,dark,[s*.09,toeY,-.06],[1.08,.47,1.6])
      for (const digit of [-1,0,1]) {
        const x = s*.09 + digit*.044
        dragonLoft(leg,legName+'-talon-'+digit,horn,[
          [x,toeY-.002,-.105,.022,.020], [x+digit*.013,toeY-.006,-.15,.017,.018],
          [x+digit*.021,toeY-.020,-.194,.003,.003],
        ],10)
      }
    }
    const wing = new Group()
    wing.name = `dragon-wing-${s}`
    wing.position.set(s * .26, .12, -.15)
    body.add(wing)
    const wrist = new Vector3(s*.29,.64,.005)
    const elbow = new Vector3(s*.17,.26,.25)
    const fingers = [new Vector3(s*.37,.41,.98),new Vector3(s*.41,.12,.86),new Vector3(s*.33,-.045,.62),new Vector3(s*.23,-.09,.30),elbow]
    const section = (p: Vector3, radius: number): DragonSection => [p.x, p.y, p.z, radius, radius]
    dragonLoft(wing, 'dragon-wing-arm-' + s, scale, [[0, 0, 0, .091, .081], section(elbow, .073), section(wrist, .053)], 14)
    for (let i = 0; i < fingers.length - 1; i += 1) {
      const tip = fingers[i]
      const membrane = dragonWingMembrane(wrist, tip, fingers[i + 1], s)
      mesh(wing, membrane, web, i === 0 ? `dragon-wing-membrane-${s}` : `wing-web-${s}-${i}`)
      const mid = wrist.clone().lerp(tip, .55)
      dragonLoft(wing, `wing-finger-${s}-${i}`, scute, [section(wrist, .03), section(mid, .022), section(tip, .004)], 10)
    }
  }
  dragonLoft(tail,'dragon-tail',scale,[
    [0,0,-.12,.192,.158], [0,-.02,.15,.168,.138], [.055,-.065,.41,.126,.105],
    [.159,-.13,.64,.089,.08], [.29,-.195,.85,.057,.053], [.39,-.18,1.04,.032,.034], [.43,-.12,1.19,.017,.019],
  ])
  dragonLoft(tail,'dragon-tail-spade',scute,[[.426,-.13,1.16,.018,.02],[.434,-.102,1.21,.045,.019],[.435,-.05,1.338,.002,.002]],12)
  for (const [i,z] of [-.23,-.025,.18,.36].entries()) {
    const h = .29 - Math.abs(z-.04)*.18
    dragonLoft(body,'dragon-dorsal-spine-'+i,horn,[[0,h-.015,z,.044,.062],[0,h+.075,z+.025,.032,.045],[0,h+.16,z+.065,.003,.004]],12)
  }
  const variant = visibleRedDragon(input)
  if (variant) shapeFallbackDragon(root, variant)
  return { root, rig }
}

/**
 * Габарит тела без встроенного снаряжения KayKit 2.0: в позе покоя (T-pose)
 * двуручный топор или лук торчат из ладони вниз и вбок, и рост фигурки иначе
 * зависел бы от оружия. У моделей без таких узлов результат прежний.
 */
function bodyBounds(root: Group): Box3 {
  let hasGear = false
  root.traverse((object) => { if (object.name.startsWith(KAYKIT_GEAR_PREFIX)) hasGear = true })
  if (!hasGear) return new Box3().setFromObject(root)
  const result = new Box3()
  const visit = (object: Object3D) => {
    if (object.name.startsWith(KAYKIT_GEAR_PREFIX)) return
    if ((object as Mesh).isMesh) result.union(new Box3().setFromObject(object))
    else for (const child of object.children) visit(child)
  }
  visit(root)
  return result
}

function fitToHeight(root: Group, targetHeight: number, centerHorizontal = true, precise = false): number {
  root.updateMatrixWorld(true)
  const bounds = precise ? new Box3().setFromObject(root, true) : bodyBounds(root)
  const currentHeight = bounds.max.y - bounds.min.y
  if (!Number.isFinite(currentHeight) || currentHeight <= .0001) throw new Error('У модели нет положительной высоты')
  const factor = targetHeight / currentHeight
  root.scale.setScalar(factor)
  // У процедурной миниатюры центр всей AABB совпадает с основанием. У GLB
  // оружие, плащ или посох могут быть асимметричны: сохраняем origin rig-а,
  // иначе feet/pelvis съезжают с центра тактической клетки.
  if (centerHorizontal) {
    root.position.x -= ((bounds.min.x + bounds.max.x) / 2) * factor
    root.position.z -= ((bounds.min.z + bounds.max.z) / 2) * factor
  }
  root.position.y -= bounds.min.y * factor
  root.updateMatrixWorld(true)
  return targetHeight
}

const DWARF_SPECIES = /(?:^|[^\p{L}])(?:дварф|dwarf)(?=$|[^\p{L}])/iu
type DwarfProportionState = {
  parts: Array<{ node: Object3D; scale: Vector3 }>
  arms: Array<{ node: Object3D; x: number }>
}
const DWARF_PROPORTION_STATES = new WeakMap<Object3D, DwarfProportionState>()

/**
 * Расширяет только костяной силуэт автоматического дварфа. Масштаб корня
 * остаётся равномерным, а оружие и кисти следуют за смещёнными плечами.
 */
function applyDwarfHeroProportions(root: Group, input: NormalizedActorModelInput, entry: ActorModelManifestEntry, rig?: Rig) {
  if ((!rig && input.appearance?.customization) || input.kind !== 'hero' || input.modelKey || !['warrior', 'mage', 'rogue'].includes(entry.profile)
    || !DWARF_SPECIES.test(input.species ?? '')) return
  const torso = objectByName(root, 'rig-torso', 'spine_03', 'spine_02', 'chest')
  const pelvis = objectByName(root, 'rig-pelvis', 'pelvis', 'hips')
  const left = objectByName(root, 'rig-leftArm', 'upperarm_l', 'upperarm.l')
  const right = objectByName(root, 'rig-rightArm', 'upperarm_r', 'upperarm.r')
  let state = DWARF_PROPORTION_STATES.get(root)
  if (!state) {
    state = {
      parts: [torso, pelvis].filter((node): node is Object3D => Boolean(node)).map(node => ({ node, scale: node.scale.clone() })),
      arms: [left, right].filter((node): node is Object3D => Boolean(node)).map(node => ({ node, x: node.position.x })),
    }
    DWARF_PROPORTION_STATES.set(root, state)
  }
  for (const { node, scale } of state.parts) {
    node.scale.set(scale.x * 1.10, scale.y, scale.z * 1.04)
  }
  for (const { node, x } of state.arms) {
    node.position.x = x * 1.14
    rig?.rest.get(node)?.position.copy(node.position)
  }
  root.updateMatrixWorld(true)
}

/**
 * Варианты позы в подготовленных KayKit 2.0 GLB: `Attack_<стиль>`,
 * `Ranged_<стиль>`, `Run`. Стиль выбирается по снаряжению на момент удара;
 * клип без стиля — образ модели по умолчанию.
 */
const STYLED_CLIP = /^(attack|ranged)[_-](slash|stab|chop|twohanded|unarmed|bow|crossbow|throw)$/iu
export type ActorClipStyle = 'slash' | 'stab' | 'chop' | 'twohanded' | 'unarmed' | 'bow' | 'crossbow' | 'throw' | 'run'

/** Поза и стиль клипа по имени; экспортируется для тестов каталога. */
export function actorClipInfo(name: string): { pose: ActorPose; style: ActorClipStyle | null } | null {
  const styled = STYLED_CLIP.exec(name.trim())
  if (styled) {
    return { pose: styled[1].toLocaleLowerCase('en-US') === 'attack' ? 'attack' : 'ranged-attack', style: styled[2].toLocaleLowerCase('en-US') as ActorClipStyle }
  }
  const pose = clipPose({ name } as AnimationClip)
  if (!pose) return null
  return { pose, style: pose === 'walk' && /^run$/iu.test(name.trim()) ? 'run' : null }
}

function clipPose(clip: AnimationClip): ActorPose | null {
  const name = slug(clip.name)
  const styled = STYLED_CLIP.exec(clip.name.trim())
  if (styled) return styled[1].toLocaleLowerCase('en-US') === 'attack' ? 'attack' : 'ranged-attack'
  // Появление: «Spawn» KayKit и `Skeleton_Spawn` Quaternius.
  if (name.includes('spawn') || name.includes('awaken') || name.includes('resurrect')) return 'spawn'
  // `Idle_HitReact*` — настоящая реакция Quaternius на попадание. Проверяем её до
  // общего idle-маркера, иначе wolf никогда не получает pose `hit`.
  if (name.includes('hit') || name.includes('hurt') || name.includes('damage') || name.includes('react')) return 'hit'
  if (name.includes('idle') || name.includes('stand') || name.includes('rest')) return 'idle'
  // Полёт дракона Quaternius (`Fast_Flying`) — его единственное перемещение.
  if (name.includes('walk') || name.includes('run') || name.includes('move') || name.includes('flying')) return 'walk'
  if (name.includes('cast') || name.includes('spell') || name.includes('magic')) return 'cast'
  // Bow/Archery/Arrow должны победить общий Attack matcher, но generic
  // Shoot нельзя считать луком: Pistol_Shoot и crossbow-клипы для этого
  // контракта не подходят. `ranged` принимаем только без огнестрельного
  // маркера и сохраняем canonical ranged-attack.
  const firearm = name.includes('pistol') || name.includes('rifle') || name.includes('gun') || name.includes('crossbow')
  if (!firearm && (name.includes('bow') || name.includes('archery') || name.includes('arrow') || name.includes('ranged'))) return 'ranged-attack'
  // `Headbutt`, `Bite`, `Claw` — естественные атаки чудовищ без клипа Attack.
  if (name.includes('attack') || name.includes('strike') || name.includes('slash')
    || name.includes('headbutt') || name.includes('bite') || name.includes('claw')) return 'attack'
  if (name.includes('death') || name.includes('die') || name.includes('dead')) return 'death'
  return null
}

type AimBoneRest = { bone: Object3D; rotation: { x: number; y: number; z: number } }
type GlbPoseOverlay = {
  apply: (progress?: number, style?: string, options?: { weaponSide?: 'left' | 'right' }) => void
  reset: () => void
  available: boolean
}

/** Направление в кадре тела фигурки: +X — её левая рука, +Y — вверх, +Z — вперёд. */
type BodyDirection = readonly [number, number, number]

function lerpDirection(from: BodyDirection, to: BodyDirection, share: number): BodyDirection {
  return [from[0] + (to[0] - from[0]) * share, from[1] + (to[1] - from[1]) * share, from[2] + (to[2] - from[2]) * share]
}

/**
 * Поза выстрела и броска для GLB без собственного клипа (герои Quaternius).
 *
 * Прежде к позе покоя рига добавлялись малые повороты, а покой у рига — это
 * T-поза: на доске стрелок разводил руки в стороны. Теперь руки ставятся по
 * направлениям в кадре тела: лучник вытягивает руку с луком вперёд и тянет
 * тетиву к щеке, арбалетчик держит ложе у груди, метатель заносит руку.
 */
function createGlbAimPose(root: Group): GlbPoseOverlay {
  const find = (...names: string[]) => objectByName(root, ...names)
  const arms = {
    left: { upper: find('upperarm.l', 'upperarm_l'), lower: find('lowerarm.l', 'lowerarm_l'), hand: find('hand.l', 'hand_l', 'wrist.l') },
    right: { upper: find('upperarm.r', 'upperarm_r'), lower: find('lowerarm.r', 'lowerarm_r'), hand: find('hand.r', 'hand_r', 'wrist.r') },
  }
  const chest = find('chest', 'spine_03', 'spine_02')
  const rest: AimBoneRest[] = [arms.left.upper, arms.right.upper, arms.left.lower, arms.right.lower, chest]
    .filter((bone): bone is Object3D => Boolean(bone))
    .map((bone) => ({ bone, rotation: { x: bone.rotation.x, y: bone.rotation.y, z: bone.rotation.z } }))
  // Направленная поза нужна настоящим суставам: у рига без кистей (или со
  // слипшимися костями) остаются прежние малые поправки к позе покоя.
  const jointed = (arm: { upper?: Object3D; lower?: Object3D; hand?: Object3D }) => Boolean(arm.upper && arm.lower && arm.hand
    && arm.upper.getWorldPosition(new Vector3()).distanceTo(arm.lower.getWorldPosition(new Vector3())) > 1e-4
    && arm.lower.getWorldPosition(new Vector3()).distanceTo(arm.hand.getWorldPosition(new Vector3())) > 1e-4)
  root.updateMatrixWorld(true)
  const complete = jointed(arms.left) && jointed(arms.right)
  const leftUpper = arms.left.upper; const rightUpper = arms.right.upper
  const leftLower = arms.left.lower; const rightLower = arms.right.lower
  const legacy = (style: string, draw: number) => {
    if (style === 'thrown') {
      if (rightUpper) rightUpper.rotation.set(rightUpper.rotation.x - .12 - draw * .5, rightUpper.rotation.y, rightUpper.rotation.z - .38 + draw * 1.05)
      if (leftUpper) leftUpper.rotation.set(leftUpper.rotation.x - .08 - draw * .12, leftUpper.rotation.y, leftUpper.rotation.z + .2 - draw * .12)
      if (rightLower) rightLower.rotation.x -= .12 + draw * .35
    } else if (style === 'crossbow') {
      if (leftUpper) leftUpper.rotation.set(leftUpper.rotation.x - .3 - draw * .1, leftUpper.rotation.y, leftUpper.rotation.z + .2 - draw * .08)
      if (rightUpper) rightUpper.rotation.set(rightUpper.rotation.x - .35 - draw * .08, rightUpper.rotation.y, rightUpper.rotation.z - .28 + draw * .06)
      if (leftLower) leftLower.rotation.x -= .18 + draw * .12
      if (rightLower) rightLower.rotation.x -= .16 + draw * .1
    } else {
      if (leftUpper) leftUpper.rotation.set(leftUpper.rotation.x - .28 - draw * .12, leftUpper.rotation.y, leftUpper.rotation.z + .3 - draw * .08)
      if (rightUpper) rightUpper.rotation.set(rightUpper.rotation.x - .34 - draw * .1, rightUpper.rotation.y, rightUpper.rotation.z - .32 + draw * .08)
      if (leftLower) leftLower.rotation.x -= .22 + draw * .15
      if (rightLower) rightLower.rotation.x -= .18 + draw * .12
    }
  }
  let applied = false
  const reset = () => {
    if (!applied) return
    for (const item of rest) item.bone.rotation.set(item.rotation.x, item.rotation.y, item.rotation.z)
    applied = false
  }
  const pose = (side: 'left' | 'right', upper: BodyDirection, lower: BodyDirection, body: Quaternion) => {
    const arm = arms[side]
    if (!arm.upper || !arm.lower || !arm.hand) return
    // Направления заданы для левой руки; правая — зеркально по X.
    const mirror = side === 'left' ? 1 : -1
    pointBoneAt(arm.upper, arm.lower, new Vector3(upper[0] * mirror, upper[1], upper[2]).applyQuaternion(body))
    pointBoneAt(arm.lower, arm.hand, new Vector3(lower[0] * mirror, lower[1], lower[2]).applyQuaternion(body))
  }
  const apply = (progress?: number, style: string = 'bow', options: { weaponSide?: 'left' | 'right' } = {}) => {
    if (!rest.length) return
    reset()
    const p = progress == null ? 0 : MathUtils.clamp(progress, 0, 1)
    const draw = progress == null ? 1 : rangedReleaseProgress(p)
    if (!complete) { legacy(style, draw); applied = true; return }
    const body = root.getWorldQuaternion(new Quaternion())
    const weapon = options.weaponSide ?? 'right'
    const other = weapon === 'right' ? 'left' : 'right'
    if (style === 'thrown') {
      pose(weapon, lerpDirection([0.25, 0.75, -0.6], [0.05, 0.35, 0.95], 1 - draw), lerpDirection([0.1, 0.95, -0.3], [0, 0.2, 1], 1 - draw), body)
      // Свободная рука (часто со щитом) опущена перед телом, а не разведена в T-позу.
      pose(other, [0.25, -0.8, 0.5], [0, -0.25, 1], body)
    } else if (style === 'crossbow') {
      // Ложе у груди: локоть опущен, предплечье вперёд; вторая рука — под ложем.
      pose(weapon, [0.18, -0.6, 0.78], [-0.12, 0.08, 1], body)
      pose(other, [0.2, -0.45, 0.86], [-0.25, 0.12, 1], body)
    } else {
      // Рука с луком вытянута к цели, вторая тянет тетиву к щеке и отпускает.
      pose(weapon, [0.12, 0.04, 1], [0.08, 0.04, 1], body)
      pose(other, lerpDirection([0.02, -0.05, 1], [0.45, 0.12, 0.88], draw), lerpDirection([0.05, 0, 1], [-0.78, 0.35, 0.1], draw), body)
    }
    applied = true
  }
  return { apply, reset, available: rest.length > 0 }
}

/** Безопасный fallback для GLB без собственного attack/strike клипа. */
function createGlbAttackPose(root: Group): GlbPoseOverlay {
  const find = (...names: string[]) => objectByName(root, ...names)
  const leftUpper = find('upperarm.l', 'upperarm_l')
  const rightUpper = find('upperarm.r', 'upperarm_r')
  const leftLower = find('lowerarm.l', 'lowerarm_l')
  const rightLower = find('lowerarm.r', 'lowerarm_r')
  const chest = find('chest', 'spine_03', 'spine_02')
  const rest: AimBoneRest[] = [leftUpper, rightUpper, leftLower, rightLower, chest]
    .filter((bone): bone is Object3D => Boolean(bone))
    .map((bone) => ({ bone, rotation: { x: bone.rotation.x, y: bone.rotation.y, z: bone.rotation.z } }))
  let applied = false
  const reset = () => {
    if (!applied) return
    for (const item of rest) item.bone.rotation.set(item.rotation.x, item.rotation.y, item.rotation.z)
    applied = false
  }
  const apply = (progress?: number, style = 'slash') => {
    if (!rest.length) return
    reset()
    const p = MathUtils.clamp(progress == null ? 0 : progress, 0, 1)
    const motion = attackPoseProgress(p)
    const swing = Math.sin(motion * Math.PI)
    if (style === 'natural') {
      if (rightUpper) rightUpper.rotation.x -= swing * .5
      if (leftUpper) leftUpper.rotation.x += swing * .45
      if (rightLower) rightLower.rotation.x -= swing * .2
      if (chest) chest.rotation.y += swing * .12
    } else if (style === 'unarmed') {
      if (rightUpper) rightUpper.rotation.z += -.18 + swing * 1.05
      if (leftUpper) leftUpper.rotation.z += .22 - swing * .65
      if (rightLower) rightLower.rotation.x -= swing * .16
    } else if (style === 'pierce') {
      if (rightUpper) { rightUpper.rotation.z += -.1 + swing * .35; rightUpper.rotation.x -= swing * .45 }
      if (rightLower) rightLower.rotation.x -= swing * .22
      if (chest) chest.rotation.y += swing * .18
    } else if (style === 'bludgeon') {
      if (rightUpper) { rightUpper.rotation.z += -.42 + swing * 1.15; rightUpper.rotation.x += swing * .12 }
      if (leftUpper) leftUpper.rotation.z += .12 - swing * .25
      if (chest) chest.rotation.y += swing * .28
    } else {
      if (rightUpper) rightUpper.rotation.z += -.65 + swing * 1.55
      if (leftUpper) leftUpper.rotation.z += .12 - swing * .16
      if (chest) chest.rotation.y += -.08 + swing * .38
    }
    applied = true
  }
  return { apply, reset, available: rest.length > 0 }
}

type LimbDirections = readonly [BodyDirection, BodyDirection]
const CONDITION_LIMBS: Record<Exclude<CombatConditionPose, 'fled'>, { arm: LimbDirections; leg: LimbDirections }> = {
  surrendered: { arm: [[.75, .26, .18], [.08, .96, .15]], leg: [[.15, -.82, .48], [.03, -.89, -.44]] },
  prone: { arm: [[.62, .37, .34], [.04, .96, .13]], leg: [[.08, -.97, .06], [.04, -.99, .05]] },
  unconscious: { arm: [[.26, -.05, .72], [-.28, .55, .55]], leg: [[.12, -.62, .76], [.03, -.52, -.84]] },
}

/** Статический кадр по суставам модели, если у GLB нет клипа состояния. */
function createGlbConditionPose(motion: Group, equipmentRig: EquipmentRig) {
  const limb = (...roles: string[]) => roles.map(role => {
    const name = equipmentRig.diagnostics.aliases[role]
    return name ? equipmentRig.root.getObjectByName(name) : undefined
  })
  const limbs = (['left', 'right'] as const).map(side => ({
    arm: limb(`upper-arm-${side}`, `forearm-${side}`, `hand-${side}`),
    leg: limb(`thigh-${side}`, `shin-${side}`, `foot-${side}`),
    mirror: side === 'left' ? 1 : -1,
  }))
  const upright = limbs.some(({ arm }) => arm.every(Boolean))
  const spiderLegs = motion.getObjectByName('Thorax') ? ['Front', 'MidFront', 'MidBack', 'Back'].flatMap((leg, index) =>
    (['L', 'R'] as const).map(side => ({
      parts: [...['', '2', '3'].map(joint => `${leg}Leg${joint}${side}`), `${leg}Leg3${side}_end`]
        .map(name => motion.getObjectByName(name)),
      mirror: side === 'L' ? 1 : -1,
      forward: (1.5 - index) / 1.5,
    }))).filter(({ parts }) => parts.every(Boolean)) : []
  const joints = [
    ...limbs.flatMap(({ arm, leg }) => [...arm.slice(0, 2), ...leg.slice(0, 2)]),
    ...spiderLegs.flatMap(({ parts }) => parts.slice(0, 3)),
  ]
    .filter((joint): joint is Object3D => Boolean(joint))
    .map(joint => ({ joint, rotation: joint.quaternion.clone() }))
  const ground = preparePoseGrounding(motion)
  const body = new Quaternion()
  const direction = new Vector3()
  const boneWorld = new Vector3()
  const jointWorld = new Vector3()
  let priming = false
  const snapshot = () => ({
    position: motion.position.clone(),
    rotation: motion.rotation.clone(),
    scale: motion.scale.clone(),
    joints: joints.map(({ joint }) => joint.quaternion.clone()),
  })
  const restoreSnapshot = (state: ReturnType<typeof snapshot>) => {
    motion.position.copy(state.position)
    motion.rotation.copy(state.rotation)
    motion.scale.copy(state.scale)
    joints.forEach(({ joint }, index) => joint.quaternion.copy(state.joints[index]))
  }
  return {
    reset() {
      motion.position.set(0, 0, 0)
      motion.rotation.set(0, 0, 0)
      motion.scale.set(1, 1, 1)
      for (const { joint, rotation } of joints) joint.quaternion.copy(rotation)
    },
    apply(pose: CombatConditionPose | 'death', progress: number, crawl = 0) {
      const [pitch, roll] = pose === 'death' ? [-.16, -1.45] : combatConditionLean(pose, upright)
      if (pose !== 'fled' && pose !== 'death') {
        const pointLimb = (parts: (Object3D | undefined)[], directions: readonly BodyDirection[], mirror: number) => {
          for (const [i, [x, y, z]] of directions.entries()) {
            const bone = parts[i], joint = parts[i + 1]
            if (!bone || !joint) continue
            bone.updateWorldMatrix(true, true)
            const current = joint.getWorldPosition(jointWorld).sub(bone.getWorldPosition(boneWorld)).normalize()
            direction.set(x * mirror, y, z).normalize().applyQuaternion(body).lerp(current, 1 - progress)
            pointBoneAt(bone, joint, direction)
          }
        }
        motion.getWorldQuaternion(body)
        const recipe = CONDITION_LIMBS[pose]
        for (const { arm, leg, mirror } of limbs) {
          if (pose === 'prone' && upright) {
            // До опоры на предплечья сгибаем колени. При ползании тяга руки
            // совпадает с выносом противоположного колена.
            const brace = Math.sin(progress * Math.PI)
            const reach = crawl * mirror
            pointLimb(arm, [[.62 - reach * .29, .37 + reach * .49 - brace * .62, .17 + brace * .63],
              [.04 + reach * .29, .96 - brace * .81, .10 + brace * 1.14]], mirror)
            pointLimb(leg, [[.1 + Math.max(0, -reach) * .44, -.97, .06 + brace * 1.52],
              [.04, -.99, .05 - brace * 1.7 - Math.max(0, -reach) * .48]], mirror)
          } else {
            pointLimb(arm, recipe.arm, mirror)
            pointLimb(leg, recipe.leg, mirror)
          }
        }
        // Паук поджимает лапы: на боку с прямыми лапами он стоял бы на их кончиках.
        for (const { parts, mirror, forward } of spiderLegs) {
          if (pose === 'unconscious') pointLimb(parts, [[.68, -.1, forward * .42], [-.86, -.12, forward * .24], [-.84, -.1, forward * .1]], mirror)
          if (pose === 'prone') pointLimb(parts, [[.95, -.19, forward * .42], [.91, -.22, forward * .26], [.86, -.24, forward * .22]], mirror)
        }
        // У зверя нет рук: пониженная стойка и наклон обозначают, что он прижался к земле.
        if (!upright && (pose === 'prone' || pose === 'surrendered')) motion.scale.y = 1 - progress * (pose === 'prone' ? .38 : .18)
      }
      const spiderOnFloor = spiderLegs.length && (pose === 'unconscious' || pose === 'prone')
      if (spiderOnFloor && pose === 'unconscious') motion.scale.y = 1 - .36 * progress
      motion.rotation.set((spiderOnFloor ? .05 : pitch) * progress, 0, (spiderOnFloor ? pose === 'prone' ? 0 : .08 : roll) * progress)
      if (!priming) {
        const key = `${pose}:condition`
        ground.prime(key, () => {
          const before = snapshot()
          priming = true
          try { this.apply(pose, 1) } finally { priming = false }
          return () => restoreSnapshot(before)
        })
        ground.apply(key, progress)
      }
    },
  }
}

function disposeMaterial(surface: Material, materials: Set<Material>, textures: Set<{ dispose: () => void }>, images: Set<{ close: () => void }>) {
  if (materials.has(surface)) return
  materials.add(surface)
  for (const value of Object.values(surface)) {
    if (value && typeof value === 'object' && 'isTexture' in value && typeof (value as { dispose?: unknown }).dispose === 'function') {
      textures.add(value as { dispose: () => void })
      const image = (value as { image?: unknown }).image
      if (image && typeof image === 'object' && typeof (image as { close?: unknown }).close === 'function') images.add(image as { close: () => void })
    }
  }
  surface.dispose()
}

function disposeObject(root: Group) {
  const geometries = new Set<BufferGeometry>()
  const materials = new Set<Material>()
  const skeletons = new Set<Skeleton>()
  const textures = new Set<{ dispose: () => void }>()
  const images = new Set<{ close: () => void }>()
  root.traverse((object) => {
    const candidate = object as Mesh<BufferGeometry, Material>
    if (candidate.geometry && !geometries.has(candidate.geometry)) { geometries.add(candidate.geometry); candidate.geometry.dispose() }
    const surfaces = Array.isArray(candidate.material) ? candidate.material : candidate.material ? [candidate.material] : []
    surfaces.forEach((surface) => disposeMaterial(surface, materials, textures, images))
    const skinned = object as Mesh<BufferGeometry, Material> & { isSkinnedMesh?: boolean; skeleton?: Skeleton }
    if (skinned.isSkinnedMesh && skinned.skeleton) skeletons.add(skinned.skeleton)
  })
  skeletons.forEach((skeleton) => skeleton.dispose())
  images.forEach((image) => image.close())
  textures.forEach((texture) => texture.dispose())
  root.clear()
}

function enableActorShadows(root: Group): void {
  root.traverse((object) => {
    const renderable = object as Mesh
    if (renderable.isMesh) {
      renderable.castShadow = true
      renderable.receiveShadow = true
    }
  })
}

function addProceduralMethods(model: ActorModel, rig: Rig, authoredPose?: (pose: ActorPose, progress: number, crawl?: number) => void) {
  let idleCycle = 0
  let playingIdle = false
  let lastPose: ActorPose | undefined
  let lastFrame: number | undefined
  let lastCrawl = 0
  let groundPose: PoseGrounding | undefined
  let priming = false
  model.animatedIdle = Boolean(authoredPose || rig.parts.has('head') || rig.parts.has('torso'))
  const apply = authoredPose ?? ((pose, progress, crawl = 0) => {
    const grounded = pose === 'death' || isCombatConditionPose(pose)
    if (grounded && !groundPose) {
      resetRig(rig)
      groundPose = preparePoseGrounding(rig.motion)
    }
    applyProceduralPose(rig, pose, progress, model.appearance, model.profile, crawl)
    if (grounded && groundPose && !priming) {
      groundPose.prime(pose, () => {
        priming = true
        try { apply(pose, 1) } finally { priming = false }
        return () => { priming = true; try { apply(pose, progress) } finally { priming = false } }
      })
      groundPose.apply(pose, progress)
    }
  })
  const setPose = (pose: ActorPose, progress?: number, crawl = 0) => {
    const condition = isCombatConditionPose(pose)
    const nextIdle = Boolean(model.animatedIdle && pose === 'idle' && progress == null)
    const frame = progress ?? (condition ? 1 : 0)
    if (playingIdle && nextIdle) return
    if ((condition || pose === 'death') && lastPose === pose && lastFrame === frame && lastCrawl === crawl) return
    playingIdle = nextIdle
    idleCycle = 0
    lastPose = pose
    lastFrame = frame
    lastCrawl = crawl
    apply(pose, frame, crawl)
  }
  model.setPose = setPose
  const refresh = model.update
  model.update = (deltaSeconds) => {
    if (playingIdle && Number.isFinite(deltaSeconds) && deltaSeconds > 0) {
      idleCycle = (idleCycle + Math.min(deltaSeconds, .25) / 2.8) % 1
      apply('idle', idleCycle)
    }
    refresh(deltaSeconds)
  }
  model.idle = (progress = 0) => setPose('idle', progress - Math.floor(progress))
  model.walk = (progress = 0) => setPose('walk', progress - Math.floor(progress))
  model.walkCycle = true
  model.attack = (progress = 0) => setPose('attack', progress)
  model.rangedAttack = (progress = 0) => setPose('ranged-attack', progress)
  model.cast = (progress = 0) => setPose('cast', progress)
  model.hit = (progress = 0) => setPose('hit', progress)
  model.death = (progress = 0) => setPose('death', progress)
  if (model.animatedIdle) setPose('idle')
}

/** Слоты, которые остаются видимыми поверх вылепленного костюма модели. */
const HELD_LOADOUT_SLOTS = ['main_hand', 'off_hand', 'focus'] as const

function visibleLoadout(loadout: PublicLoadout, entry: ActorModelManifestEntry): PublicLoadout {
  if (entry.profile === 'beast' || entry.profile === 'dragon' || entry.profile === 'elder-tree') return {}
  if (entry.outfit !== 'builtin') return loadout
  // Вылепленный костюм KayKit целиком: поверх него — только вещи в руках.
  const sculpted = /\/kaykit\//u.test(entry.url ?? '')
  return Object.fromEntries(Object.entries(loadout).filter(([slot]) => (HELD_LOADOUT_SLOTS as readonly string[]).includes(slot)
    || (!sculpted && (slot === 'cloak' || slot === 'body')))) as PublicLoadout
}

function decorateModel(root: Group, input: NormalizedActorModelInput, entry: ActorModelManifestEntry, source: 'glb' | 'procedural', targetHeight: number, glbMotion?: Group, mixer?: AnimationMixer, actions?: Map<ActorPose, AnimationAction>, equipmentController?: AccessoryController, aimPose?: GlbPoseOverlay, attackPose?: GlbPoseOverlay, loadoutController?: ReturnType<typeof createEquipmentController>, styledActions?: Map<string, AnimationAction>): ActorModel {
  const model = root as ActorModel
  model.actorId = input.id
  model.actorLabel = input.label
  model.modelKey = entry.key
  model.profile = entry.profile
  model.source = source
  model.modelHeight = targetHeight
  model.equipment = equipmentController?.equipment
  model.equipmentReady = Promise.resolve()
  let disposed = false
  let activeAction: AnimationAction | null = null
  let conditionOverlay: ReturnType<typeof createGlbConditionPose> | undefined
  let appliedCondition: { pose: ActorPose; frame: number; crawl: number } | undefined
  const wardrobe = loadoutController ?? createEquipmentController(root, {
    height: targetHeight, profile: entry.profile, onChange: () => model.onEquipmentChange?.(),
  })
  Object.defineProperties(model, {
    equipmentStatus: { get: () => wardrobe.status },
    equipmentError: { get: () => wardrobe.error },
  })
  const plate = heroLook(input, entry) ? root.getObjectByName('fighter-shoulder') : undefined
  model.setAppearance = (value: ActorAppearance | undefined) => {
    if (disposed) return
    const appearance = normalizeAppearance(value)
    model.appearance = appearance
    // У надетого доспеха свой наплечник поверх базовой одежды.
    if (plate) plate.visible = !(appearance?.version === 2 && appearance.loadout.body)
    model.equipment = appearance?.equipment
    equipmentController?.setEquipment(appearance?.version === 2 ? 'unarmed' : appearance?.equipment)
    model.equipmentReady = wardrobe.setLoadout(appearance?.version === 2 ? visibleLoadout(appearance.loadout, entry) : {})
  }
  model.setEquipment = (equipment: ActorEquipment | undefined) => {
    const appearanceProfile = entry.profile === 'elder-tree' || entry.profile === 'ghost-maid' ? 'beast' : entry.profile
    model.setAppearance(equipment === undefined ? undefined : { version: 1, profile: appearanceProfile, equipment })
  }
  const releaseAim = () => {
    aimPose?.reset()
    wardrobe.rig.orientHeld('left', null)
    wardrobe.rig.orientHeld('right', null)
  }
  const setGlbPoseInternal = (pose: ActorPose, progress?: number, crawl = 0) => {
    if (disposed) return
    const style = pose === 'attack' ? attackClipStyle(model.appearance) : pose === 'ranged-attack' ? rangedClipStyle(model.appearance) : null
    const heroAction = pose === 'attack' && style ? styledActions?.get(`attack:${heroStrikeStyle(style, mainHandModelKey(model.appearance))}`) : undefined
    const requestedAction = heroAction ?? (style ? styledActions?.get(`${pose}:${style}`) : undefined) ?? actions?.get(pose)
    const condition = isCombatConditionPose(pose)
    if (glbMotion && (condition || (pose === 'death' && !requestedAction))) {
      const frame = MathUtils.clamp(progress ?? (condition ? 1 : 0), 0, 1)
      if (appliedCondition?.pose === pose && appliedCondition.frame === frame && appliedCondition.crawl === crawl) return
      releaseAim()
      attackPose?.reset()
      conditionOverlay?.reset()
      mixer?.stopAllAction()
      activeAction = null
      const sample = (action: AnimationAction | undefined, time: number) => {
        activeAction?.stop()
        activeAction = action ?? null
        if (action) {
          action.reset().play()
          action.paused = true
          action.time = time * action.getClip().duration
          mixer?.update(0)
        }
      }
      const idle = actions?.get('idle')
      sample(idle, 0)
      conditionOverlay ??= createGlbConditionPose(glbMotion, wardrobe.rig)
      const run = pose === 'fled' ? styledActions?.get('walk:run') ?? actions?.get('walk') : undefined
      if (run) sample(run, .18)
      conditionOverlay.apply(pose, frame, crawl)
      appliedCondition = { pose, frame, crawl }
      equipmentController?.refresh(pose === 'prone' ? frame : 0)
      if (pose === 'prone' && frame > .3) {
        const attitude = root.getWorldQuaternion(new Quaternion())
        attitude.multiply(new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), Math.PI / 2 * MathUtils.smoothstep(frame, .3, 1)))
        for (const side of ['left', 'right'] as const) wardrobe.rig.orientHeld(side, attitude)
      }
      return
    }
    if (appliedCondition) {
      equipmentController?.refresh()
      conditionOverlay?.reset()
      activeAction?.stop()
      activeAction = null
      appliedCondition = undefined
    }
    const aimFallback = pose === 'ranged-attack' && Boolean(aimPose?.available)
    const attackFallback = pose === 'attack' && Boolean(attackPose?.available)
    const action = requestedAction ?? (aimFallback || attackFallback ? undefined : actions?.get('idle'))
    if (!action) {
      activeAction?.stop()
      activeAction = null
      if (aimFallback) {
        attackPose?.reset()
        const style = glbRangedStyle(model.appearance)
        // Лук или арбалет — в той руке, где он висит: у KayKit лук в левой.
        const weaponSide = /bow/u.test(wardrobe.rig.heldKind('left') ?? '') ? 'left' : 'right'
        aimPose?.apply(progress, style, { weaponSide })
        // В позе выстрела лук стоит вертикально, а арбалет смотрит на цель,
        // как бы ни повернулась кисть: иначе оружие уходило вбок вместе с ней.
        const body = root.getWorldQuaternion(new Quaternion())
        if (style !== 'thrown') wardrobe.rig.orientHeld(weaponSide, body)
        // Щит во второй руке держит лицо наружу, как в стойке, куда бы ни ушла кисть.
        const shieldSide = weaponSide === 'left' ? 'right' : 'left'
        if (/shield/u.test(wardrobe.rig.heldKind(shieldSide) ?? '')) {
          wardrobe.rig.orientHeld(shieldSide, body.clone().multiply(new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), shieldSide === 'left' ? .5 : -.5)))
        }
      } else if (attackFallback) {
        releaseAim()
        attackPose?.apply(progress, glbAttackStyle(model.appearance))
      } else {
        releaseAim()
        attackPose?.reset()
      }
      return
    }
    releaseAim()
    attackPose?.reset()
    const targetTime = progress == null ? undefined : MathUtils.clamp(progress, 0, 1) * action.getClip().duration
    if (targetTime != null && activeAction === action && action.paused && Math.abs(action.time - targetTime) < 1e-8) return
    if (activeAction !== action) {
      const previous = activeAction
      // Смерть и появление проигрываются один раз и остаются в конечной позе.
      const once = (pose === 'death' || pose === 'spawn') && requestedAction === action
      action.clampWhenFinished = once
      action.reset().setLoop(once ? LoopOnce : LoopRepeat, once ? 1 : Infinity)
      // Возврат к свободной позе (стойка, ходьба) — плавно, за 0,18 с, а не
      // рывком: замах перетекает в стойку, как в BG3. Такт боя, который
      // прокручивается по прогрессу, начинается сразу — ему важна точность кадра.
      if (previous && progress == null) {
        previous.paused = false
        action.setEffectiveWeight(1).play()
        previous.crossFadeTo(action, .18, false)
      } else {
        previous?.stop()
        action.play()
      }
      activeAction = action
    }
    if (progress != null) {
      action.paused = true
      action.time = targetTime!
      mixer?.update(0)
      equipmentController?.refresh()
    } else action.paused = false
  }
  const crouch = source === 'glb' && input.kind === 'hero' ? createHeroCrouch(root) : undefined
  let upright = true
  if (crouch) model.crouch = (hidden, dt, grounded) => {
    const moving = crouch.update(hidden, dt, grounded && upright)
    if (moving != null) wardrobe.rig.refresh()
    return moving
  }
  const setGlbPose = (pose: ActorPose, progress?: number, crawl = 0) => {
    crouch?.restore()
    upright = pose === 'idle' || pose === 'walk'
    setGlbPoseInternal(pose, progress, crawl)
    applyDwarfHeroProportions(root, input, entry)
    updateSteed(root)
    wardrobe.rig.refresh()
  }
  model.setPose = source === 'glb' ? setGlbPose : model.setPose
  model.update = (deltaSeconds: number) => {
    crouch?.restore()
    if (!disposed && !appliedCondition && mixer && Number.isFinite(deltaSeconds) && deltaSeconds > 0) mixer.update(Math.min(deltaSeconds, .25))
    equipmentController?.refresh(appliedCondition?.pose === 'prone' ? appliedCondition.frame : 0)
    if (source === 'glb') applyDwarfHeroProportions(root, input, entry)
    updateSteed(root)
    wardrobe.rig.refresh()
  }
  if (source === 'glb') for (const pose of ACTOR_POSES) {
    if (pose === 'ranged-attack') model.rangedAttack = (progress?: number) => setGlbPose(pose, progress)
    else model[pose] = (progress?: number) => setGlbPose(pose, progress)
  }
  model.dispose = () => {
    if (disposed) return
    disposed = true
    model.loadBlenderFigure = undefined
    conditionOverlay?.reset()
    mixer?.stopAllAction()
    mixer?.uncacheRoot(root)
    wardrobe.dispose()
    equipmentController?.dispose()
    releaseAim()
    attackPose?.reset()
    disposeObject(root)
  }
  model.setAppearance(input.appearance)
  return model
}

const ACTOR_POSES = ['idle', 'walk', 'attack', 'ranged-attack', 'cast', 'hit', 'death', 'spawn'] as const

function parseGltf(loader: GLTFLoader, buffer: ArrayBuffer): Promise<GLTF> {
  return new Promise((resolve, reject) => loader.parse(buffer, MODEL_ROOT, resolve, reject))
}

function dressNpc(root: Group, input: NormalizedActorModelInput, entry: ActorModelManifestEntry, source: 'glb' | 'procedural') {
  if (input.modelKey || applyAstohanNpcFigure(root, input, source)) return
  // Костюм подходит только штатной человеческой основе. Ручной выбор,
  // авторский силуэт и прочие серверные профили остаются как есть.
  if (input.kind !== 'neutral' || entry.profile !== 'warrior') return
  if (entry.key !== 'hero-male' && entry.key !== 'hero-female' && !(source === 'procedural' && entry.key === 'warrior')) return
  if (dressResident(root, input, source === 'procedural')) return
  dressTradeNpc(root, input.archetype ?? '', source)
}

async function createGlbModel(input: NormalizedActorModelInput, entry: ActorModelManifestEntry, options: ActorModelOptions, targetHeight: number): Promise<ActorModel> {
  const buffer = await loadGlbBuffer(input.appearance?.version === 2 && entry.equipmentUrl ? entry.equipmentUrl : entry.url!, options)
  const loader = options.loader ?? new GLTFLoader()
  registerCspSafeEmbeddedTextureLoader(loader)
  recordModelAssetParse()
  const gltf = await parseGltf(loader, buffer)
  const root = new Group()
  root.name = `glb-${entry.key}-${input.id}`
  const motion = new Group()
  motion.name = 'actor-motion'
  motion.add(gltf.scene)
  root.add(motion)
  // Всё, что создано после разбора, освобождается при любой ошибке ниже:
  // иначе геометрии, материалы и текстуры брошенной сцены остались бы в памяти.
  let equipmentController: AccessoryController | undefined
  let loadoutController: ReturnType<typeof createEquipmentController> | undefined
  let mixer: AnimationMixer | undefined
  let model: ActorModel | undefined
  try {
    const clips = entry.profile === 'ghost-maid' ? ghostMaidIdle(root, gltf.animations ?? [])
      : prepareAstohanGlb(root, gltf.animations ?? [], entry.key)
    const variant = entry.profile === 'dragon' && visibleRedDragon(input)
    if (variant) sculptRedDragon(root, variant)
    let strikes: Map<string, AnimationClip> | undefined
    enableActorShadows(root)
    if (entry.profile === 'ghost-maid') addGhostMaidGlbOverlays(root)
    decorateAstohanHeroFigure(root, input)
    fitToHeight(root, targetHeight, false, false)
    const defaultSpecies = input.kind === 'hero' && !input.modelKey && /^(?:hero|mage|ranger)-male$/u.test(entry.key)
      ? speciesLayer(input.species ?? '') : undefined
    const look = heroLook(input, entry) ?? (defaultSpecies ? appearanceChoices(defaultSpecies)?.presets[0].look : undefined)
    if (look) customizeHero(root, input.species ?? '', look)
    dressCampaignEnemy(root, input)
    dressNpc(root, input, entry, 'glb')
    await dressBlenderCharacter(root, input, entry, options, disposeObject)
    if (look) await attachSpecies(root, motion, input.species ?? '', look, options, disposeObject)
    // Запрос может быть отменён уже после parse callback. Не отдаём компоненту
    // частично готовую сцену и сразу освобождаем поздно пришедший результат.
    if (options.signal?.aborted) {
      throw options.signal.reason ?? new Error('Загрузка модели отменена')
    }
    const kaykitLeft = objectByName(root, 'handslot.l', 'handslotl')
    const kaykitRight = objectByName(root, 'handslot.r', 'handslotr')
    const quaterniusLeft = objectByName(root, 'hand_l', 'Fist.L', 'FistL')
    const quaterniusRight = objectByName(root, 'hand_r', 'Fist.R', 'FistR')
    const socketKind = kaykitLeft || kaykitRight ? 'kaykit' : entry.profile === 'goblin' || entry.profile === 'skeleton' ? 'native' : quaterniusLeft || quaterniusRight ? 'quaternius' : 'native'
    const idleClip = clips.find((clip) => clipPose(clip) === 'idle')
    const calibrationMixer = idleClip ? new AnimationMixer(root) : undefined
    const calibrationAction = calibrationMixer && idleClip ? calibrationMixer.clipAction(idleClip).reset().setLoop(LoopOnce, 1).play() : undefined
    if (calibrationMixer && calibrationAction) {
      // Сокеты калибруются по видимой стойке ожидания. Временный mixer полностью
      // останавливается до создания рабочего, поэтому калибровка не смешивается
      // с анимациями атаки и заклинания.
      calibrationAction.paused = true
      calibrationAction.time = 0
      calibrationMixer.update(0)
      root.updateMatrixWorld(true)
    }
    equipmentController = createAccessoryController({
      root, palette: PALETTES[entry.profile],
      leftParent: kaykitLeft ?? quaterniusLeft, rightParent: kaykitRight ?? quaterniusRight, socketKind,
      worldScale: targetHeight / DEFAULT_HEIGHT,
    })
    try {
      equipmentController.setEquipment(input.appearance?.version === 2 ? 'unarmed' : input.appearance?.equipment)
      loadoutController = createEquipmentController(root, {
        height: targetHeight, profile: entry.profile, fetcher: options.fetcher, signal: options.signal,
        equipmentBase: input.kind === 'hero' && options.blender !== false ? entry.equipmentUrl ?? entry.url : undefined,
        onChange: () => (root as ActorModel).onEquipmentChange?.(),
      })
      if (idleClip && input.kind === 'hero' && entry.url?.includes('/quaternius/heroes-')) {
        strikes = heroStrikeClips(root, loadoutController.rig, idleClip, targetHeight)
      }
    } finally {
      calibrationAction?.stop()
      calibrationMixer?.uncacheRoot(root)
    }
    mixer = clips.length ? new AnimationMixer(root) : undefined
    const actions = mixer ? new Map<ActorPose, AnimationAction>() : undefined
    const styledActions = mixer ? new Map<string, AnimationAction>() : undefined
    if (mixer && actions && styledActions) {
      if (strikes) for (const [style, clip] of strikes) styledActions.set(style, mixer.clipAction(clip))
      const infos = clips.map((clip) => ({ clip, info: actorClipInfo(clip.name) }))
      for (const { clip, info } of infos) {
        if (!info) continue
        if (info.style) {
          const key = `${info.pose}:${info.style}`
          if (!styledActions.has(key)) styledActions.set(key, mixer.clipAction(clip))
        } else if (!actions.has(info.pose)) actions.set(info.pose, mixer.clipAction(clip))
      }
      // Без клипа «по умолчанию» поза берёт безопасный вариант: рубящий удар,
      // выстрел из лука. Арбалет и бросок не подменяют лук.
      for (const [pose, style] of Object.entries(DEFAULT_CLIP_STYLE) as Array<[ActorPose, ActorClipStyle]>) {
        const fallback = styledActions.get(`${pose}:${style}`)
        if (!actions.has(pose) && fallback) actions.set(pose, fallback)
      }
    }
    const aimPose = createGlbAimPose(root)
    const attackPose = createGlbAttackPose(root)
    model = decorateModel(root, input, entry, 'glb', targetHeight, motion, mixer, actions, equipmentController, aimPose, attackPose, loadoutController, styledActions)
    // Без клипа ходьбы доска покачивает фигурку сама (`walkCycle`).
    model.walkCycle = Boolean(actions?.has('walk'))
    if (calibrationAction) { model.setPose('idle', 0); model.update(.001) }
    applyDwarfHeroProportions(root, input, entry)
    return model
  } catch (error) {
    if (model) model.dispose()
    else {
      mixer?.stopAllAction()
      mixer?.uncacheRoot(root)
      loadoutController?.dispose()
      equipmentController?.dispose()
      disposeObject(root)
    }
    throw error
  }
}

/** Создаёт фигурку синхронно; удобно для первого кадра и fallback без сети. */
export function createProceduralActorModel(input: ActorModelInput, manifest: ActorModelManifest = DEFAULT_ACTOR_MODEL_MANIFEST, height?: number): ActorModel {
  const normalized = normalizeActorInput(input)
  const entry = resolveModelProfile(normalized, manifest)
  const targetHeight = finitePositive(height, entry.height ?? DEFAULT_HEIGHT)
  const creature = entry.key === 'astohan-mounted-kaelan' ? buildAstohanKaelan(new Group())
    : entry.key === 'astohan-ash-traveler' ? buildAshTraveler()
    : entry.profile === 'elder-tree' ? buildAncientOak(astohanNpcStyle(normalized) === 'trent')
    : isCampaignSummonKey(entry.key) ? buildCampaignSummon(entry.key) : buildCampaignEnemy(entry.key)
  if (creature) {
    const root = new Group()
    const rig = newRig(root)
    rig.motion.add(creature)
    const authoredEnemy = entry.key.startsWith('astohan-figure-') || isCampaignSummonKey(entry.key)
    const authored = authoredEnemy || entry.key === 'astohan-mounted-kaelan' || entry.key === 'astohan-ash-traveler' || entry.profile === 'elder-tree'
    fitToHeight(root, targetHeight, true, authored)
    const authoredPose = authored ? prepareAstohanFigureRig(rig.motion, creature) : undefined
    enableActorShadows(root)
    const model = decorateModel(root, normalized, entry, 'procedural', targetHeight)
    if (authoredPose && !entry.url) {
      const id = entry.profile === 'elder-tree' ? (astohanNpcStyle(normalized) === 'trent' ? 'trent' : 'eldrin')
        : entry.key.replace(/^astohan-(?:figure-)?/u, '')
      prepareBlenderFigure(model, creature, id, disposeObject)
    }
    addProceduralMethods(model, rig, authoredPose)
    return model
  }
  const built = entry.profile === 'ghost-maid' ? buildGhostMaidModel(normalized)
    : entry.profile === 'dragon' ? buildDragon(normalized) : entry.profile === 'beast' ? buildBeast(normalized) : buildHumanoid(normalized, entry.profile)
  // Встроенная фигурка собрана лицом в −Z, а доска, GLB-модели и слой
  // экипировки считают перёд по +Z. Разворачивается только тело: корень
  // остаётся без поворота, и плащ одежды ложится на спину, а не на грудь.
  const body = new Group()
  body.name = 'procedural-body'
  body.rotation.y = Math.PI
  body.add(...built.root.children)
  decorateAstohanHeroFigure(body, normalized)
  built.root.add(body)
  const equipmentController = createProceduralEquipment(built.rig, entry.profile, PALETTES[entry.profile], normalized)
  fitToHeight(built.root, targetHeight, true, false)
  applyDwarfHeroProportions(built.root, normalized, entry, built.rig)
  dressNpc(built.root, normalized, entry, 'procedural')
  dressCampaignEnemy(built.root, normalized)
  const model = decorateModel(built.root, normalized, entry, 'procedural', targetHeight, undefined, undefined, undefined, equipmentController)
  addProceduralMethods(model, built.rig)
  return model
}

/**
 * Загружает self-contained GLB из каталога. Любая ошибка загрузки/парсинга
 * откатывается к выразительной процедурной миниатюре; отмена запроса уважает
 * AbortSignal и не маскируется fallback-ом.
 */
export async function createActorModel(input: ActorModelInput, options: ActorModelOptions = {}): Promise<ActorModel> {
  if (options.signal?.aborted) throw options.signal.reason ?? new Error('Загрузка модели отменена')
  const normalized = normalizeActorInput(options.modelKey && !input.modelKey ? { ...input, modelKey: options.modelKey } : input)
  const providedManifest = options.manifest ?? options.catalog
  let manifest = DEFAULT_ACTOR_MODEL_MANIFEST
  if (providedManifest) {
    try { manifest = validateModelManifest(providedManifest) } catch {
      // Испорченный browser override не должен ломать сам бой.
    }
  }
  if (!providedManifest) {
    try { manifest = await loadActorModelManifest(options) } catch (error) {
      if (options.signal?.aborted) throw error
    }
  }
  const entry = resolveModelProfile(normalized, manifest)
  const targetHeight = finitePositive(options.height, entry.height ?? DEFAULT_HEIGHT)
  if (entry.url) {
    try { return await createGlbModel(normalized, entry, options, targetHeight) } catch (error) {
      if (options.signal?.aborted) throw error
    }
  }
  const model = createProceduralActorModel(normalized, manifest, targetHeight)
  try {
    if (options.blender !== false && model.loadBlenderFigure) await model.loadBlenderFigure(options)
    return model
  } catch (error) {
    model.dispose()
    throw error
  }
}
