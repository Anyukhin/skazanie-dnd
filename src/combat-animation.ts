import { normalizePublicLoadout } from '../server/equipment-visuals.mjs'
import type { AreaGeometryVersion, BattleEvent, GameEvent, PublicLoadout } from './types'
import { moveDurationMs, moveRoutePoints } from './move-steps'
import { spellMotif, type SpellMotif } from './spell-motifs'
import { spellEffectPalette, spellIdFromEffect, spellVisualProfile, systemPrefersReducedMotion, type MagicSchool, type SpellEffectDetail, type SpellEffectFamily } from './spell-effects'

export type BoardPoint = { x: number; y: number }

export type AttackKind = 'melee' | 'ranged' | 'thrown'
export type AttackEquipment = 'unknown' | 'unarmed' | 'sword' | 'sword-shield' | 'bow' | 'staff' | 'dagger'
export type AttackVisualStyle = 'slash' | 'pierce' | 'bludgeon' | 'unarmed' | 'natural' | 'bow' | 'crossbow' | 'sling' | 'dart' | 'firearm' | 'wand' | 'net' | 'thrown'
export type AttackOutcome = 'hit' | 'miss' | 'critical' | 'blocked'
export type AttackVisualSnapshot = {
  version: 1
  equipment: AttackEquipment
} | {
  version: 2
  equipment: AttackEquipment
  loadout: PublicLoadout
}

const RANGED_WEAPON_MODEL_KEYS = new Set([
  'shortbow', 'longbow', 'light-crossbow', 'hand-crossbow', 'heavy-crossbow',
  'sling', 'blowgun', 'musket', 'pistol',
])

/** Стиль по полному публичному каталогу оружия; attackKind `thrown` имеет приоритет. */
const MODEL_ATTACK_STYLES: Readonly<Record<string, AttackVisualStyle>> = Object.freeze({
  club: 'bludgeon', dagger: 'pierce', greatclub: 'bludgeon', handaxe: 'slash', javelin: 'pierce',
  'light-hammer': 'bludgeon', mace: 'bludgeon', quarterstaff: 'bludgeon', sickle: 'slash', spear: 'pierce',
  dart: 'dart', 'light-crossbow': 'crossbow', shortbow: 'bow', sling: 'sling', battleaxe: 'slash', flail: 'bludgeon',
  glaive: 'slash', greataxe: 'slash', greatsword: 'slash', halberd: 'slash', lance: 'pierce', longsword: 'slash',
  maul: 'bludgeon', morningstar: 'pierce', pike: 'pierce', rapier: 'pierce', scimitar: 'slash', shortsword: 'pierce',
  trident: 'pierce', warhammer: 'bludgeon', 'war-pick': 'pierce', whip: 'slash', blowgun: 'dart',
  'hand-crossbow': 'crossbow', 'heavy-crossbow': 'crossbow', longbow: 'bow', musket: 'firearm', pistol: 'firearm',
  wand: 'wand', net: 'net',
})

function cueUsesRangedModel(cue: Extract<CombatAnimationCue, { kind: 'strike' }>): boolean {
  const modelKey = cue.loadout?.main_hand?.model_key
  return typeof modelKey === 'string' && RANGED_WEAPON_MODEL_KEYS.has(modelKey)
}

/** Доля такта, после которой снаряд достигает цели и можно включать hit pose. */
export function strikeUsesProjectile(cue: Extract<CombatAnimationCue, { kind: 'strike' }>): boolean {
  return cue.attackKind === 'ranged' || cue.attackKind === 'thrown'
    || (cue.attackKind == null && (cue.equipment === 'bow' || cueUsesRangedModel(cue)))
}

export function strikeImpactProgress(cue: Extract<CombatAnimationCue, { kind: 'strike' }>): number {
  return strikeUsesProjectile(cue) ? .72 : .3
}

/**
 * Нормализует движение атакующего так, чтобы его середина (p=.5) совпадала
 * с подтверждённым контактом. Одна шкала нужна 2D/3D и не меняет серверный
 * момент попадания.
 */
export function strikeMotionProgress(cue: Extract<CombatAnimationCue, { kind: 'strike' }>, progress: number): number {
  const value = Math.max(0, Math.min(1, Number(progress) || 0))
  const contact = strikeImpactProgress(cue)
  if (contact <= 0 || contact >= 1) return value
  return value < contact
    ? value / contact * .5
    : .5 + (value - contact) / (1 - contact) * .5
}

/** Доля такта до выпуска стрелы/брошенного оружия; melee выпуска не ждёт. */
export function strikeLaunchProgress(cue: Extract<CombatAnimationCue, { kind: 'strike' }>): number {
  return strikeUsesProjectile(cue) ? .2 : 0
}

type CombatAnimationPresentation = {
  id: string
  durationMs: number
  /** Сложность рисунка снижается вместе с бюджетом пакета или кадра. */
  detail?: SpellEffectDetail
  /** При reduced motion реплика остаётся читаемым статическим акцентом. */
  motion?: 'full' | 'reduced'
}

type PhysicalAnimationCue =
  | {
      kind: 'move'
      actorId: string
      from: BoardPoint
      to: BoardPoint
      path: BoardPoint[]
      forced?: boolean
      sourceActorId?: string
      thrownAlly?: boolean
      jump?: boolean
    }
  | {
      kind: 'strike'
      actorId: string
      targetId: string
      hit: boolean
      amount: number | null
      damageType?: string
      /** Зафиксированный сервером способ атаки; у старых событий отсутствует. */
      attackKind?: AttackKind
      /** Снимок снаряжения на момент удара; не читается из текущего инвентаря. */
      equipment?: AttackEquipment
      /** Полный публичный snapshot v2; v1 cues сохраняют отсутствие поля. */
      loadout?: PublicLoadout
      /** Концы серверной траектории, если она была в событии. */
      from?: BoardPoint
      to?: BoardPoint
      /** Серверный natural/automatic critical; не выводится из урона. */
      critical?: boolean
      /** Удар перехватил подтверждённый сервером блок/двойник. */
      blocked?: boolean
    }
  | {
      kind: 'impact'
      targetId: string
      /** Участник подтверждённого события урона, если присутствует в проекции. */
      sourceActorId?: string
      /** Публичная клетка источника в момент события или центр области. */
      from?: BoardPoint
      /** `from` обозначает центр клетки области, а не anchor актёра. */
      fromIsAreaCenter?: boolean
      amount: number | null
      tone: 'damage' | 'healing' | 'miss'
      damageType?: string
    }
  | {
      kind: 'death'
      targetId: string
    }
  | {
      kind: 'condition'
      targetId: string
      condition: string
      sourceActorId?: string
      resisted?: boolean
      label: string
    }

type SpellAnimationCore = {
  spellId: string
  school: MagicSchool
  /** Фаза презентации нужна только составным авторитетным эффектам. */
  presentationPhase?: 'departure' | 'arrival'
  /** Override палитры для составной сцены; не меняет реальную механику spellId. */
  visualFamily?: SpellEffectFamily
  /** Авторитетный исход spell-attack по target id; отсутствие означает неизвестно. */
  targetOutcomes?: Readonly<Record<string, AttackOutcome>>
}

export type SpellAnimationCue = CombatAnimationPresentation & SpellAnimationCore & (
  | {
      kind: 'projectile'
      actorId: string
      targetIds: string[]
      /** Для «Волшебной стрелы» хранит цель каждого отдельного дротика. */
      projectileTargetIds?: string[]
      from?: BoardPoint
      to?: BoardPoint
      targetGridOrigin?: BoardPoint
      projectileCount: number
      damageType?: string
    }
  | {
      kind: 'burst'
      actorId: string
      targetIds: string[]
      origin?: BoardPoint
      center?: BoardPoint
      cells?: BoardPoint[]
      shape: 'sphere' | 'cylinder' | 'cone' | 'cube' | 'line'
      originMode?: 'self' | 'point'
      sizeFeet: number
      areaSideFeet?: number
      geometryVersion?: AreaGeometryVersion
      gridOrigin?: BoardPoint
      damageType?: string
    }
  | {
      kind: 'beam'
      actorId: string
      targetIds: string[]
      from?: BoardPoint
      points?: BoardPoint[]
      chain: boolean
      damageType?: string
    }
  | {
      kind: 'aura'
      actorId: string
      center?: BoardPoint
      radiusFeet: number
      auraType: 'spell' | 'concentration'
      active: boolean
    }
  | {
      kind: 'channel'
      actorId: string
      targetId?: string
      targetIds?: string[]
      from?: BoardPoint
      position?: BoardPoint
      channelType: 'cast' | 'healing' | 'summon' | 'teleport'
      /** Одна звуковая реплика на все цели массового лечения. */
      audioGroupId?: string
      amount?: number | null
    }
)

export type CombatAnimationCue = CombatAnimationPresentation & PhysicalAnimationCue | SpellAnimationCue

export function attackVisualStyleForModelKey(value: unknown): AttackVisualStyle | undefined {
  const key = String(value ?? '').toLocaleLowerCase('en-US')
  return MODEL_ATTACK_STYLES[key]
}

export type AttackActorVisual = {
  kind?: string
  archetype?: string
  modelKey?: string
  appearance?: { profile?: string }
}

const NATURAL_ATTACK_ARCHETYPES = new Set(['beast', 'wolf', 'bear', 'boar', 'lion', 'tiger', 'hound', 'spider', 'dragon'])

/** Природный удар определяется публичной моделью/архетипом, а не именем NPC. */
export function attackVisualStyleForActor(
  cue: Extract<CombatAnimationCue, { kind: 'strike' }>,
  actor?: AttackActorVisual | null,
): AttackVisualStyle {
  const archetype = String(actor?.archetype ?? '').toLocaleLowerCase('en-US')
  const modelKey = String(actor?.modelKey ?? '').toLocaleLowerCase('en-US')
  const profile = String(actor?.appearance?.profile ?? '').toLocaleLowerCase('en-US')
  const naturalArchetype = NATURAL_ATTACK_ARCHETYPES.has(archetype)
    || /(?:beast|wolf|bear|boar|lion|tiger|hound|spider|snake|rat)/u.test(archetype)
  if (profile === 'beast' || profile === 'dragon' || naturalArchetype || ['wolf', 'beast', 'dragon'].includes(modelKey)) return 'natural'
  return attackVisualStyle(cue)
}

/**
 * Один источник правды для читаемого рисунка физической атаки. В первую
 * очередь используется frozen loadout из AttackResolved; старые события
 * остаются совместимы с coarse equipment и damage type.
 */
export function attackVisualStyle(cue: Extract<CombatAnimationCue, { kind: 'strike' }>): AttackVisualStyle {
  const modelKey = String(cue.loadout?.main_hand?.model_key ?? '').toLocaleLowerCase('en-US')
  const modelStyle = attackVisualStyleForModelKey(modelKey)
  if (cue.attackKind === 'thrown') return modelStyle === 'net' ? 'net' : 'thrown'
  if (cue.equipment === 'unarmed') return 'unarmed'
  if (modelStyle === 'wand' && cue.attackKind !== 'ranged') return 'bludgeon'
  if (modelStyle && !(cue.attackKind === 'melee' && ['bow', 'crossbow', 'sling', 'dart', 'firearm', 'wand'].includes(modelStyle))) return modelStyle
  if (cue.attackKind === 'melee' && modelStyle && ['bow', 'crossbow', 'sling', 'dart', 'firearm'].includes(modelStyle)) return 'slash'
  if (cue.attackKind === 'ranged' || cue.equipment === 'bow' || RANGED_WEAPON_MODEL_KEYS.has(modelKey)) return 'bow'
  const damageType = String(cue.damageType ?? '').toLocaleLowerCase('en-US')
  if (damageType === 'bludgeoning' || damageType === 'bludgeon') return 'bludgeon'
  if (damageType === 'piercing' || damageType === 'pierce') return 'pierce'
  if (damageType === 'slashing' || damageType === 'slash') return 'slash'
  if (cue.equipment === 'dagger') return 'pierce'
  if (cue.equipment === 'staff') return 'bludgeon'
  return 'slash'
}

/** Outcome берётся только из серверных признаков события. */
export function attackOutcome(cue: Extract<CombatAnimationCue, { kind: 'strike' }>): AttackOutcome {
  if (cue.blocked) return 'blocked'
  if (cue.critical && cue.hit) return 'critical'
  return cue.hit ? 'hit' : 'miss'
}

function attackOutcomeFromPayload(payload: Record<string, unknown>): AttackOutcome {
  const shieldBlocked = payload.shielded_by_reaction === true && payload.hit !== true
  if (payload.mirror_image_intercepted === true || payload.blocked === true || shieldBlocked) return 'blocked'
  if (payload.critical === true && payload.hit === true) return 'critical'
  return payload.hit === true ? 'hit' : 'miss'
}

/** Поза погибшего не опережает анимацию, объясняющую его выбытие. */
export function shouldDeferDefeat(
  actorId: string,
  activeCue: CombatAnimationCue | undefined,
  pendingCues: readonly CombatAnimationCue[],
): boolean {
  if ((activeCue?.kind === 'death' || activeCue?.kind === 'condition') && activeCue.targetId === actorId) return false
  const sequence = activeCue ? [activeCue, ...pendingCues] : pendingCues
  return sequence.some((cue) => (cue.kind === 'move' && cue.actorId === actorId && cue.thrownAlly === false)
    || (cue.kind === 'strike' || cue.kind === 'impact' || cue.kind === 'death' || cue.kind === 'condition') && cue.targetId === actorId)
}

/** Не держим больше старых эффектов, чем игрок ещё способен связать с ходом. */
export const COMBAT_ANIMATION_QUEUE_LIMIT = 20
/**
 * Весь подтверждённый пакет — движение, удар, попадание, состояние — держится
 * в пределах 5 с. Раньше было 1,8 с, и ход врага пролетал так быстро, что
 * замах, удар и падение сливались в одно движение; ориентир — BG3, где каждое
 * действие читается отдельно. Механику темп не трогает: сервер уже всё решил.
 */
export const COMBAT_ANIMATION_BATCH_BUDGET_MS = 5_000

const BASE_DURATIONS = {
  strike: 720,
  impact: 460,
  death: 900,
  condition: 420,
  projectile: 640,
  burst: 700,
  beam: 720,
  aura: 560,
  channel: 620,
} as const

const CONDITION_LABELS: Record<string, string> = {
  unconscious: 'Без сознания',
  incapacitated: 'Недееспособен',
  stunned: 'Ошеломлён',
  paralyzed: 'Паралич',
  restrained: 'Опутан',
  grappled: 'Схвачен',
  prone: 'Лежит',
  poisoned: 'Отравлен',
  blinded: 'Ослеплён',
  frightened: 'Испуган',
  charmed: 'Очарован',
  invisible: 'Невидим',
  hidden: 'Скрыт',
  disengaged: 'Отход',
  dodging: 'Уклонение',
  raging: 'Ярость',
  surrendered: 'Сдаётся',
  fled: 'Бежит',
  // Качественная форма нанесённого яда: ключ вещи из чужого кармана проекция
  // срезает (`publicConditionsFor`, `server/viewer-projection.mjs`), и над
  // клеткой всплывает то, что видно за столом, а не опись инвентаря.
  'weapon-coated': 'Клинок смазан',
}

const point = (value: unknown): BoardPoint | null => {
  if (!value || typeof value !== 'object') return null
  const candidate = value as { x?: unknown; y?: unknown }
  const x = Number(candidate.x)
  const y = Number(candidate.y)
  return Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null
}

const eventId = (event: GameEvent, suffix = '') => {
  const base = String(event.event_id ?? `${event.command_id ?? 'event'}:${event.event_type}:${event.state_version_after ?? ''}`)
  return suffix ? `${base}:${suffix}` : base
}

const targetIdFor = (event: GameEvent) => String(
  event.target_ids?.[0]
  ?? event.payload?.target_id
  ?? event.payload?.actor_id
  ?? '',
)

const commandKey = (event: GameEvent, targetId = targetIdFor(event)) => `${String(event.command_id ?? '')}|${targetId}`

const safeAmount = (value: unknown) => {
  const amount = Number(value)
  return Number.isFinite(amount) ? Math.max(0, amount) : null
}

export type CombatAnimationOptions = {
  reducedMotion?: boolean
}

/**
 * Один и тот же cue может быть упрощён по бюджету очереди ещё до того, как
 * попадёт в 3D-доску. Поэтому reduced motion определяется не только системной
 * настройкой, но и авторитетной меткой самого cue.
 */
export function combatAnimationUsesReducedMotion(cue: CombatAnimationCue) {
  return cue.motion === 'reduced' || systemPrefersReducedMotion()
}

const AREA_SHAPES = new Set(['sphere', 'cylinder', 'cone', 'cube', 'line'])

function areaShape(value: unknown): 'sphere' | 'cylinder' | 'cone' | 'cube' | 'line' | null {
  const shape = String(value ?? '')
  return AREA_SHAPES.has(shape) ? shape as 'sphere' | 'cylinder' | 'cone' | 'cube' | 'line' : null
}

function areaGeometryVersion(value: unknown): AreaGeometryVersion | undefined {
  return value === 'legacy-grid-v1' || value === 'circle-grid-v2' ? value : undefined
}

function points(value: unknown) {
  return Array.isArray(value)
    ? value.map(point).filter((entry): entry is BoardPoint => Boolean(entry))
    : []
}

type SpellCastGeometry = {
  from?: BoardPoint
  to?: BoardPoint
  center?: BoardPoint
  cells: BoardPoint[]
  points: BoardPoint[]
  shape?: 'sphere' | 'cylinder' | 'cone' | 'cube' | 'line'
  originMode?: 'self' | 'point'
  radiusFeet?: number
  areaSideFeet?: number
  geometryVersion?: AreaGeometryVersion
  gridOrigin?: BoardPoint
}

/**
 * Геометрия приходит плоскими полями в подтверждённом событии. Старые события
 * ничего из этого не содержат и остаются валидными.
 */
function spellCastGeometry(payload: Record<string, unknown>): SpellCastGeometry {
  const from = point(payload.from) ?? point(payload.origin)
  const to = point(payload.to) ?? point(payload.center)
  const center = point(payload.center) ?? point(payload.to)
  const cells = points(payload.cells)
  const areaPoints = points(payload.points)
  const shape = areaShape(payload.area_shape) ?? undefined
  const originMode = payload.area_origin === 'self' || payload.area_origin === 'point'
    ? payload.area_origin
    : undefined
  const geometryVersion = areaGeometryVersion(payload.area_geometry_version)
  const gridOrigin = point(payload.area_grid_origin)
  const radius = Number(payload.radius_feet)
  const areaSideFeet = Number(payload.area_side_feet)
  return {
    ...(from ? { from } : {}),
    ...(to ? { to } : {}),
    ...(center ? { center } : {}),
    cells,
    points: areaPoints,
    ...(shape ? { shape } : {}),
    ...(originMode ? { originMode } : {}),
    ...(geometryVersion ? { geometryVersion } : {}),
    ...(gridOrigin ? { gridOrigin } : {}),
    ...(Number.isFinite(radius) && radius > 0 ? { radiusFeet: radius } : {}),
    ...(Number.isFinite(areaSideFeet) && areaSideFeet > 0 ? { areaSideFeet } : {}),
  }
}

function uniqueIds(value: unknown) {
  return Array.isArray(value)
    ? [...new Set(value.map(String).filter(Boolean))]
    : []
}

const ATTACK_KINDS = new Set<AttackKind>(['melee', 'ranged', 'thrown'])
const ATTACK_EQUIPMENT = new Set<AttackEquipment>(['unknown', 'unarmed', 'sword', 'sword-shield', 'bow', 'staff', 'dagger'])

function attackKind(value: unknown): AttackKind | undefined {
  const kind = String(value)
  return ATTACK_KINDS.has(kind as AttackKind) ? kind as AttackKind : undefined
}

function attackEquipment(value: unknown): AttackEquipment | undefined {
  const equipment = String(value)
  return ATTACK_EQUIPMENT.has(equipment as AttackEquipment) ? equipment as AttackEquipment : undefined
}

function attackVisualSnapshot(value: unknown): AttackVisualSnapshot | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const snapshot = value as { version?: unknown; equipment?: unknown; loadout?: unknown }
  if (snapshot.version === 1) return { version: 1, equipment: attackEquipment(snapshot.equipment) ?? 'unknown' }
  if (snapshot.version === 2) {
    return {
      version: 2,
      equipment: attackEquipment(snapshot.equipment) ?? 'unknown',
      loadout: normalizePublicLoadout(snapshot.loadout),
    }
  }
  return null
}

function trajectoryEnds(value: unknown): { from: BoardPoint; to: BoardPoint } | null {
  if (!Array.isArray(value)) return null
  const trajectory = value.map(point)
  if (trajectory.length < 2 || trajectory.some((entry) => !entry)) return null
  return { from: trajectory[0]!, to: trajectory.at(-1)! }
}

type AttackCueFields = Pick<Extract<PhysicalAnimationCue, { kind: 'strike' }>, 'attackKind' | 'equipment' | 'loadout' | 'from' | 'to' | 'critical' | 'blocked'>

function attackCueFieldsFromEvent(payload: Record<string, unknown>): AttackCueFields {
  const visual = attackVisualSnapshot(payload.attack_visual ?? payload.attackVisual)
  const ends = trajectoryEnds(payload.trajectory)
  const shieldBlocked = payload.shielded_by_reaction === true && payload.hit !== true
  return {
    ...(attackKind(payload.attack_kind ?? payload.attackKind) ? { attackKind: attackKind(payload.attack_kind ?? payload.attackKind) } : {}),
    ...(visual ? { equipment: visual.equipment } : {}),
    ...(visual?.version === 2 ? { loadout: visual.loadout } : {}),
    ...(ends ?? {}),
    ...(payload.critical === true ? { critical: true } : {}),
    ...(payload.mirror_image_intercepted === true || payload.blocked === true || shieldBlocked ? { blocked: true } : {}),
  }
}

function attackCueFieldsFromBattleLog(event: BattleEvent): AttackCueFields {
  const value = event as BattleEvent & {
    attackKind?: unknown
    attack_kind?: unknown
    attack_visual?: unknown
    attackEquipment?: unknown
    equipment?: unknown
    trajectory?: unknown
    critical?: unknown
    blocked?: unknown
    shieldedByReaction?: unknown
    shielded_by_reaction?: unknown
    mirrorImageIntercepted?: unknown
    mirror_image_intercepted?: unknown
  }
  const visual = attackVisualSnapshot(value.attackVisual ?? value.attack_visual)
  const ends = trajectoryEnds(value.trajectory)
  const loggedFrom = point(value.from)
  const loggedTo = point(value.to)
  const fallbackEnds = !ends && loggedFrom && loggedTo ? { from: loggedFrom, to: loggedTo } : {}
  const shieldBlocked = (value.shieldedByReaction === true || value.shielded_by_reaction === true)
    && value.roll?.hit !== true
  return {
    ...(attackKind(value.attackKind ?? value.attack_kind) ? { attackKind: attackKind(value.attackKind ?? value.attack_kind) } : {}),
    ...(visual ? { equipment: visual.equipment } : attackEquipment(value.attackEquipment ?? value.equipment) ? { equipment: attackEquipment(value.attackEquipment ?? value.equipment) } : {}),
    ...(visual?.version === 2 ? { loadout: visual.loadout } : {}),
    ...(ends ?? fallbackEnds),
    ...(value.critical === true ? { critical: true } : {}),
    ...(value.blocked === true || value.mirrorImageIntercepted === true || value.mirror_image_intercepted === true || shieldBlocked ? { blocked: true } : {}),
  }
}

function motionFor(options: CombatAnimationOptions) {
  return (options.reducedMotion ?? systemPrefersReducedMotion()) ? 'reduced' as const : 'full' as const
}

function monsterAreaCueFromEvent(event: GameEvent): SpellAnimationCue | null {
  if (event.event_type !== 'LegendaryActionUsed' && event.event_type !== 'CombatActionUsed') return null
  const area = event.payload?.area as { shape?: unknown; from?: BoardPoint; to?: BoardPoint; size_feet?: unknown; damage_type?: unknown; target_ids?: unknown } | undefined
  const actorId = String(event.actor_id ?? '')
  const point = (value: unknown) => {
    const candidate = value as { x?: unknown; y?: unknown } | null
    return candidate && Number.isFinite(Number(candidate.x)) && Number.isFinite(Number(candidate.y)) ? { x: Number(candidate.x), y: Number(candidate.y) } : null
  }
  const from = point(area?.from)
  const to = point(area?.to)
  if (!actorId || !from || !to) return null
  const shape = areaShape(area?.shape) ?? 'sphere'
  const damageType = typeof area?.damage_type === 'string' && area.damage_type ? area.damage_type : undefined
  const profile = spellVisualProfile(MONSTER_AREA_VISUAL_ID, { damageType })
  return {
    id: eventId(event, 'burst'),
    kind: 'burst',
    actorId,
    targetIds: uniqueIds(area?.target_ids),
    origin: from,
    center: to,
    shape,
    originMode: shape === 'sphere' ? 'point' : 'self',
    sizeFeet: Math.max(5, Number(area?.size_feet) || 5),
    damageType,
    spellId: MONSTER_AREA_VISUAL_ID,
    school: profile.school,
    durationMs: MONSTER_AREA_DURATION_MS,
  }
}

/** Условный id эффекта для областей существ: палитру задаёт вид урона. */
const MONSTER_AREA_VISUAL_ID = 'monster-area'
const MONSTER_AREA_DURATION_MS = 1200

// Время до сжатия очереди. Вспышке хватает короткого такта, раскрытию крыльев,
// орбите и подъёму частиц нужны дополнительные кадры. Число целей на темп
// не влияет, поэтому журнал и событие с неполной геометрией идут одинаково.
const SPELL_DURATION_MS = { beam: 1520, projectile: 1560, channel: 1640, aura: 1780, burst: 1820 }
const MOVEMENT_EXTRA_MS: Record<SpellMotif['movement'], number> = {
  pulse: 0, surge: 40, split: 100, fall: 150, gather: 190, bloom: 220, orbit: 260, rise: 300,
}

function spellDurationMs(spellId: string, kind: SpellAnimationCue['kind']) {
  const id = spellIdFromEffect(spellId)
  const motif = spellMotif(id)
  if (!motif) return BASE_DURATIONS[kind]
  // Полёт до центра и расширение купола, веер из нескольких стрел.
  if (id === 'fireball') return 2400
  if (id === 'magic-missile') return 1980
  return Math.min(2400, SPELL_DURATION_MS[kind] + MOVEMENT_EXTRA_MS[motif.movement] + motif.power * 70)
}

function spellCueFromCast(event: GameEvent, confirmedProjectileCount?: number): SpellAnimationCue | null {
  const payload = event.payload ?? {}
  const actorId = String(event.actor_id ?? '')
  const spellId = String(payload.spell_id ?? '')
  if (!actorId || !spellId) return null
  const geometry = spellCastGeometry(payload)
  const profileHints = {
    school: String(payload.school ?? ''),
    kind: String(payload.kind ?? ''),
    // Холодный Огненный щит — лёд, а не пламя: сторона заклинания задаёт материал.
    damageType: spellId === 'fire-shield' && payload.spell_option === 'chill' ? 'cold' : String(payload.damage_type ?? ''),
    radius: geometry.radiusFeet,
    areaSideFeet: geometry.areaSideFeet,
    areaShape: geometry.shape,
    areaOrigin: geometry.originMode,
    concentration: payload.concentration === true,
  }
  const profile = spellVisualProfile(spellId, profileHints)
  const family = spellEffectPalette(spellId, profileHints).family
  const targetIds = uniqueIds(event.target_ids)
  const common = {
    id: eventId(event, profile.kind),
    actorId,
    targetIds,
    spellId,
    school: profile.school,
    // Выбранная стихия («Стихийное оружие», холодный «Огненный щит») меняет
    // материал эффекта; реплика несёт его явно, иначе отрисовка взяла бы
    // стихию из каталога.
    ...(family !== spellEffectPalette(spellId).family ? { visualFamily: family } : {}),
  }
  if (profile.kind === 'projectile') {
    const projectileTargetIds = Array.isArray(payload.missile_target_ids)
      ? payload.missile_target_ids.filter((id): id is string => typeof id === 'string' && id.length > 0)
      : undefined
    return {
      ...common,
      kind: 'projectile',
      ...(projectileTargetIds?.length ? { projectileTargetIds } : {}),
      from: geometry.from,
      to: geometry.to,
      // Сервер кладёт фактическое число снарядов (с учётом ячейки выше) в
      // DamageApplied того же command_id; профиль каталога — только запасной путь.
      projectileCount: confirmedProjectileCount ?? profile.projectileCount ?? Math.max(1, targetIds.length),
      damageType: String(payload.damage_type ?? '') || undefined,
      durationMs: spellDurationMs(spellId, 'projectile'),
    }
  }
  if (profile.kind === 'burst') {
    return {
      ...common,
      kind: 'burst',
      origin: geometry.from,
      center: geometry.center,
      cells: geometry.cells.length ? geometry.cells : undefined,
      shape: profile.areaShape ?? geometry.shape ?? 'sphere',
      originMode: profile.areaOrigin ?? geometry.originMode,
      sizeFeet: profile.sizeFeet ?? Math.max(5, geometry.radiusFeet ?? 5),
      areaSideFeet: profile.areaSideFeet ?? geometry.areaSideFeet,
      geometryVersion: geometry.geometryVersion,
      gridOrigin: geometry.gridOrigin,
      damageType: String(payload.damage_type ?? '') || undefined,
      durationMs: spellDurationMs(spellId, 'burst'),
    }
  }
  if (profile.kind === 'beam') {
    return {
      ...common,
      kind: 'beam',
      from: geometry.from,
      points: geometry.points,
      chain: profile.chain === true,
      damageType: String(payload.damage_type ?? '') || undefined,
      durationMs: spellDurationMs(spellId, 'beam'),
    }
  }
  if (profile.kind === 'aura') {
    return {
      ...common,
      kind: 'aura',
      center: geometry.center,
      radiusFeet: profile.radiusFeet ?? Math.max(5, geometry.radiusFeet ?? 10),
      auraType: 'spell',
      active: true,
      durationMs: spellDurationMs(spellId, 'aura'),
    }
  }
  return {
    ...common,
    kind: 'channel',
    targetId: targetIds[0],
    from: family === 'teleport' ? geometry.from : undefined,
    position: geometry.center,
    channelType: family === 'teleport' ? 'teleport' : 'cast',
    ...(family === 'teleport' ? { presentationPhase: 'arrival' as const } : {}),
    durationMs: spellDurationMs(spellId, 'channel'),
  }
}

/**
 * Повтор «Обессиливания» не выпускает новый SpellCast: сервер записывает
 * CombatActionUsed, затем DamageApplied и HealingApplied. Для доски этого
 * достаточно, но сам луч должен появиться один раз на команду продолжения.
 * Геометрию берём у уже существующего лучевого профиля, а spellId сохраняем
 * настоящим — палитра и звук остаются обессиливанием.
 */
function enervationRepeatCueFromAction(event: GameEvent): SpellAnimationCue | null {
  const payload = event.payload ?? {}
  const actionId = String(payload.action_id ?? '')
  const spellId = String(payload.spell_id ?? '')
  if (actionId !== 'enervation-repeat' && !(spellId === 'enervation' && payload.continuation === true)) return null
  const actorId = String(event.actor_id ?? '')
  const targetIds = uniqueIds(event.target_ids ?? (payload.target_id ? [payload.target_id] : [])).slice(0, 1)
  if (!actorId || !targetIds.length) return null
  const beamProfile = spellVisualProfile('ray-of-enfeeblement', { damageType: 'necrotic' })
  if (beamProfile.kind !== 'beam') return null
  return {
    id: eventId(event, 'enervation-repeat:beam'),
    kind: 'beam',
    actorId,
    targetIds,
    spellId: 'enervation',
    school: beamProfile.school,
    chain: false,
    damageType: 'necrotic',
    durationMs: spellDurationMs('enervation', 'beam'),
  }
}

/**
 * Заклинание-реакция («Щит», «Контрзаклинание», «Адское возмездие») не пишет
 * SpellCast: сервер фиксирует CombatActionUsed с `spell_id`. Реплика строится
 * тем же профилем, что и обычный каст. Защитное заклинание рисуется на самом
 * заклинателе, остальные — от него к тому, на кого направлена реакция.
 */
function reactionSpellCueFromAction(event: GameEvent): SpellAnimationCue | null {
  const payload = event.payload ?? {}
  if (payload.category !== 'spell' || payload.action_type !== 'reaction') return null
  const spellId = String(payload.spell_id ?? '')
  const actorId = String(event.actor_id ?? '')
  if (!spellId || !actorId) return null
  // «Контрзаклинание» тоже из семьи защиты, но его знак отмены летит к
  // прерванному заклинателю.
  const selfCast = spellEffectPalette(spellId).family === 'protection' && spellVisualProfile(spellId).visualVariant !== 'cancellation'
  return spellCueFromCast({
    ...event,
    target_ids: selfCast ? [actorId] : uniqueIds(event.target_ids),
    payload: { spell_id: spellId, ...(payload.damage_type ? { damage_type: payload.damage_type } : {}) },
  })
}

/** Удар из SpellCast рисуется физически только если canonical профиль требует оружие. */
function spellAttackRequiresWeapon(payload: Record<string, unknown>): boolean {
  const spellId = String(payload.spell_id ?? payload.spellId ?? '')
  if (!spellId) return false
  const profile = spellVisualProfile(spellId, {
    kind: String(payload.kind ?? 'attack'),
    damageType: String(payload.damage_type ?? payload.damageType ?? '') || undefined,
  })
  return payload.requires_weapon_attack === true || profile.requiresWeaponAttack === true
}

const MULTI_BEAM_SPELLS = new Set(['eldritch-blast', 'scorching-ray'])

/** Дополнительные лучи движка имеют command_id вида `root:beam:2`. */
function beamCommandRoot(value: unknown) {
  return String(value ?? '').replace(/:beam:\d+$/u, '')
}

function beamSpellIdFromAttack(event: GameEvent) {
  return String(event.payload?.spell_id ?? event.payload?.spellId ?? '')
}

function beamAttackCueFromEvent(event: GameEvent): SpellAnimationCue | null {
  const payload = event.payload ?? {}
  const spellId = beamSpellIdFromAttack(event)
  const actorId = String(event.actor_id ?? '')
  const targetIds = uniqueIds(event.target_ids ?? (payload.target_id ? [payload.target_id] : []))
  if (!actorId || !targetIds.length || !MULTI_BEAM_SPELLS.has(spellId)) return null
  const profile = spellVisualProfile(spellId, {
    kind: String(payload.kind ?? 'attack'),
    damageType: String(payload.damage_type ?? payload.damageType ?? '') || undefined,
  })
  if (profile.kind !== 'beam') return null
  const ends = trajectoryEnds(payload.trajectory)
  const outcome = attackOutcomeFromPayload(payload)
  return {
    id: eventId(event, 'beam'),
    kind: 'beam',
    actorId,
    targetIds,
    ...(ends ? { from: ends.from, points: [ends.to] } : {}),
    spellId,
    school: profile.school,
    chain: false,
    damageType: String(payload.damage_type ?? payload.damageType ?? '') || undefined,
    targetOutcomes: Object.fromEntries(targetIds.map((targetId) => [targetId, outcome])),
    durationMs: spellDurationMs(spellId, 'beam'),
  }
}

function battleLogBeamCommandRoot(event: BattleEvent) {
  const commandId = battleLogCommandId(event)
  const raw = commandId || String(event.id).replace(/^(?:spell-cast|attack-resolved):/u, '')
  return beamCommandRoot(raw)
}

function beamAttackCueFromBattleLog(event: BattleEvent): SpellAnimationCue | null {
  const spellId = String(event.spellId ?? '')
  const actorId = String(event.actorId ?? '')
  const targetIds = uniqueIds(event.targetIds?.length ? event.targetIds : event.targetId ? [event.targetId] : []).slice(0, 1)
  if (!actorId || !targetIds.length || !MULTI_BEAM_SPELLS.has(spellId)) return null
  const profile = spellVisualProfile(spellId, { kind: 'attack', damageType: event.damageType })
  if (profile.kind !== 'beam') return null
  const outcome = attackOutcomeFromPayload({ hit: event.roll?.hit === true, critical: event.critical === true, blocked: event.blocked === true })
  return {
    id: `${event.id}:beam`,
    kind: 'beam',
    actorId,
    targetIds,
    from: event.from,
    points: event.to ? [event.to] : undefined,
    spellId,
    school: profile.school,
    chain: false,
    damageType: event.damageType,
    targetOutcomes: Object.fromEntries(targetIds.map((targetId) => [targetId, outcome])),
    durationMs: spellDurationMs(spellId, 'beam'),
  }
}

/** Thunder Step состоит из портала и подтверждённого громового удара в старой клетке. */
function thunderStepDepartureCue(cue: SpellAnimationCue): SpellAnimationCue | null {
  if (cue.kind !== 'channel' || cue.channelType !== 'teleport' || cue.spellId !== 'thunder-step' || !cue.from) return null
  return {
    id: `${cue.id}:departure-thunder`,
    kind: 'burst',
    actorId: cue.actorId,
    targetIds: [],
    spellId: cue.spellId,
    school: cue.school,
    origin: cue.from,
    center: cue.from,
    shape: 'sphere',
    originMode: 'point',
    sizeFeet: 10,
    presentationPhase: 'departure',
    visualFamily: 'thunder',
    durationMs: 420,
  }
}

function conditionLabel(condition: string) {
  // Свой смазанный клинок проекция не обезличивает — герой знает своё
  // снаряжение, — поэтому в клиент приезжает точная форма
  // `weapon-coated:<item_instance_id>`. Без этой ветки общий гуманизатор писал
  // над клеткой героя «Weapon Coated:hero Item 3»: качественная подпись выше
  // совпадает только с непрозрачной формой противника.
  if (condition.startsWith('weapon-coated:')) return 'Клинок смазан ядом'
  return CONDITION_LABELS[condition]
    ?? condition.split('-').filter(Boolean).map((part) => part.charAt(0).toLocaleUpperCase('ru') + part.slice(1)).join(' ')
}

/**
 * Шаг идёт со скоростью, а не за фиксированное время: длинный путь — дольше,
 * но каждая клетка в нём короче (`moveDurationMs`, `src/move-steps.ts`).
 */
function moveDuration(path: readonly BoardPoint[], from: BoardPoint, to: BoardPoint) {
  return moveDurationMs(moveRoutePoints({ from, to, path }).length - 1)
}

type BattleLogVisualFields = {
  teleport?: boolean
  commandId?: string
  command_id?: string
  area_shape?: string
  area_origin?: 'self' | 'point'
  area_geometry_version?: AreaGeometryVersion
  area_grid_origin?: BoardPoint
}

function battleLogVisual(event: BattleEvent) {
  return event as BattleEvent & BattleLogVisualFields
}

function healingAudioGroup(command: unknown, actor: unknown, spell: unknown) {
  return command && actor && spell
    ? { audioGroupId: JSON.stringify(['healing', command, actor, spell]) }
    : {}
}

function battleLogCommandId(event: BattleEvent) {
  const value = battleLogVisual(event)
  return String(value.commandId ?? value.command_id ?? '')
}

function samePoint(left: BoardPoint | undefined, right: BoardPoint | undefined) {
  return Boolean(left && right && left.x === right.x && left.y === right.y)
}

function battleLogAreaShape(event: BattleEvent) {
  const value = battleLogVisual(event)
  const area = event.area as (BattleEvent['area'] & { shape?: unknown; area_shape?: unknown; originMode?: unknown; area_origin?: unknown }) | undefined
  return areaShape(value.area_shape ?? area?.area_shape ?? area?.shape)
}

function battleLogAreaOrigin(event: BattleEvent) {
  const value = battleLogVisual(event)
  const area = event.area as (BattleEvent['area'] & { originMode?: unknown; area_origin?: unknown }) | undefined
  const origin = value.area_origin ?? area?.area_origin ?? area?.originMode
  return origin === 'self' || origin === 'point' ? origin : undefined
}

function battleLogAreaGeometryVersion(event: BattleEvent) {
  const value = battleLogVisual(event)
  const area = event.area as (BattleEvent['area'] & { geometryVersion?: unknown; geometry_version?: unknown }) | undefined
  return areaGeometryVersion(value.area_geometry_version ?? area?.geometry_version ?? area?.geometryVersion)
}

function battleLogAreaGridOrigin(event: BattleEvent) {
  const value = battleLogVisual(event)
  const area = event.area as (BattleEvent['area'] & { gridOrigin?: unknown; grid_origin?: unknown }) | undefined
  return point(value.area_grid_origin ?? area?.grid_origin ?? area?.gridOrigin) ?? undefined
}

function teleportMoveForBattleLog(
  events: readonly BattleEvent[],
  spellIndex: number,
  spell: BattleEvent,
) {
  const spellVisual = battleLogVisual(spell)
  const commandId = battleLogCommandId(spell)
  const spellTarget = spell.to ?? (spell.area ? { x: spell.area.x, y: spell.area.y } : undefined)
  const candidates = events.filter((candidate, index) => {
    const value = battleLogVisual(candidate)
    if (candidate.type !== 'move' || value.teleport !== true || candidate.actorId !== spell.actorId) return false
    const candidateCommandId = battleLogCommandId(candidate)
    if (commandId && candidateCommandId) return commandId === candidateCommandId
    if (spell.sceneTurn != null && candidate.sceneTurn != null && spell.sceneTurn !== candidate.sceneTurn) return false
    if (spellTarget && candidate.to && !samePoint(candidate.to, spellTarget)) return false
    return Math.abs(index - spellIndex) <= 1 || Boolean(spellTarget)
  })
  return candidates[0]
}

/**
 * Превращает уже отфильтрованную для зрителя механику в визуальные сигналы.
 * Урон объединяется с атакой, чтобы обычный удар не занимал два такта;
 * смерть и состояние остаются короткими отдельными акцентами.
 */
export function combatAnimationCuesFromEvents(
  events: readonly GameEvent[],
  options: CombatAnimationOptions = {},
): CombatAnimationCue[] {
  const damageByCommand = new Map<string, GameEvent[]>()
  const consumedDamage = new Set<GameEvent>()
  const spellCastByCommand = new Map<string, GameEvent>()
  const areaCommands = new Set<string>()
  const areaOriginsByCommand = new Map<string, BoardPoint>()
  // У переноса со спутником в одной команде две разные точки прибытия.
  const teleportKey = (event: GameEvent) => JSON.stringify([event.command_id, event.actor_id])
  const teleportMovesByActor = new Map<string, GameEvent>()
  const failedTeleports = new Set<string>()
  const spellTargetOutcomesByCommand = new Map<string, Record<string, AttackOutcome>>()
  const enervationRepeatCommands = new Set<string>()
  const beamAttacksByCommand = new Map<string, GameEvent[]>()
  const hailBurstByCommand = new Map<string, GameEvent[]>()
  const projectileCountByCommand = new Map<string, number>()
  // Урон по спасброску журнал вписывает в строку `spell-save` (её id — id
  // события спасброска). Импульс живого пакета берёт тот же id, чтобы журнал
  // у других игроков и пакет у заклинателя не проигрывали попадание дважды.
  const spellSaveByCommandTarget = new Map<string, GameEvent>()
  const saveImpactAliased = new Set<GameEvent>()
  for (const event of events) {
    if (event.command_id && event.event_type === 'SpellSavingThrowResolved') {
      spellSaveByCommandTarget.set(`${String(event.command_id)}|${targetIdFor(event)}`, event)
    }
    if (event.command_id && event.event_type === 'SpellAreaCreated') {
      const effect = event.payload?.effect && typeof event.payload.effect === 'object'
        ? event.payload.effect as Record<string, unknown>
        : event.payload ?? {}
      const center = point(effect.center)
      if (center) areaOriginsByCommand.set(String(event.command_id), center)
    }
    if (event.command_id && event.event_type === 'SpellCast') {
      const payload = event.payload ?? {}
      const isArea = payload.area_shape != null || payload.area_origin != null
        || payload.radius_feet != null || payload.area_side_feet != null || payload.area_geometry_version != null
      if (isArea) {
        const center = point(payload.center) ?? point(payload.to)
        if (center && !areaOriginsByCommand.has(String(event.command_id))) areaOriginsByCommand.set(String(event.command_id), center)
      }
    }
    const confirmedProjectiles = Math.floor(Number(event.payload?.projectile_count))
    if (event.command_id && Number.isFinite(confirmedProjectiles) && confirmedProjectiles > 0) {
      const commandId = String(event.command_id)
      projectileCountByCommand.set(commandId, Math.max(projectileCountByCommand.get(commandId) ?? 0, confirmedProjectiles))
    }
    if (event.event_type === 'DamageApplied') {
      const key = commandKey(event)
      damageByCommand.set(key, [...(damageByCommand.get(key) ?? []), event])
      if (event.command_id && event.payload?.spell_id === 'magic-missile' && event.payload?.blocked_by_shield === true) {
        const commandId = String(event.command_id)
        const outcomes = spellTargetOutcomesByCommand.get(commandId) ?? {}
        const targetIds = uniqueIds(event.target_ids)
        const fallbackTarget = String(event.payload.target_id ?? '')
        for (const id of (targetIds.length ? targetIds : fallbackTarget ? [fallbackTarget] : [])) outcomes[id] = 'blocked'
        if (Object.keys(outcomes).length) spellTargetOutcomesByCommand.set(commandId, outcomes)
      }
    }
    // Прерванное Контрзаклинанием заклинание пишет SpellCast с `countered`:
    // его эффекта не было, и рисовать его как сработавшее нельзя.
    if (event.event_type === 'SpellCast' && event.command_id && event.payload?.countered !== true && event.payload?.no_effect_reason !== 'magical-barrier') spellCastByCommand.set(String(event.command_id), event)
    if (event.event_type === 'SpellAreaCreated' && event.command_id) areaCommands.add(String(event.command_id))
    if (event.event_type === 'ActorMoved' && event.command_id && event.payload?.teleport === true) {
      teleportMovesByActor.set(teleportKey(event), event)
    }
    if (event.event_type === 'DamageApplied' && event.command_id && event.payload?.trigger === 'teleport-collision') {
      failedTeleports.add(String(event.command_id))
    }
    if (event.event_type === 'AttackResolved' && event.command_id && event.payload?.spell_id) {
      const commandId = String(event.command_id)
      const outcomes = spellTargetOutcomesByCommand.get(commandId) ?? {}
      const targetIds = uniqueIds(event.target_ids)
      const fallbackTarget = String(event.payload.target_id ?? '')
      for (const id of (targetIds.length ? targetIds : fallbackTarget ? [fallbackTarget] : [])) outcomes[id] = attackOutcomeFromPayload(event.payload)
      if (Object.keys(outcomes).length) spellTargetOutcomesByCommand.set(commandId, outcomes)
    }
    if (event.event_type === 'AttackResolved' && event.command_id && event.payload?.spell_id) {
      const spellId = beamSpellIdFromAttack(event)
      if (MULTI_BEAM_SPELLS.has(spellId) && !spellAttackRequiresWeapon(event.payload)) {
        const root = beamCommandRoot(event.command_id)
        beamAttacksByCommand.set(root, [...(beamAttacksByCommand.get(root) ?? []), event])
      }
    }
    if (event.event_type === 'DamageApplied' && event.command_id
      && event.payload?.spell_id === 'hail-of-thorns' && event.payload?.burst === true) {
      const commandId = String(event.command_id)
      hailBurstByCommand.set(commandId, [...(hailBurstByCommand.get(commandId) ?? []), event])
    }
  }

  // Только наличие нескольких подтверждённых атак превращает SpellCast в
  // набор лучей. Один луч сохраняет старый cue-путь и старые replay.
  const multiBeamCommands = new Set<string>()
  for (const [root, attacks] of beamAttacksByCommand) {
    if (attacks.length > 1 || attacks.some((event) => String(event.command_id).includes(':beam:'))) multiBeamCommands.add(root)
  }
  const emittedHailBursts = new Set<string>()
  const shoves = new Map(events.flatMap(event => event.event_type === 'CombatActionUsed'
    && event.command_id && event.payload?.action_id === 'shove' ? [[event.command_id, event] as const] : []))
  const shownShoves = new Set<string>()

  const landings = new Map<string, string>()
  const cues: CombatAnimationCue[] = []
  for (const event of events) {
    const payload = event.payload ?? {}
    const actorId = String(event.actor_id ?? '')
    const targetId = targetIdFor(event)
    // Та же вспышка, что из хроники (`area-attack`), и с тем же id: живой
    // пакет и журнал не проигрывают дыхание дважды.
    const monsterArea = monsterAreaCueFromEvent(event)
    if (monsterArea) {
      cues.push(monsterArea)
      continue
    }
    // Проверка идёт до падения, а запись действия — после. Берём исход
    // только из подтверждённого действия той же команды.
    const shove = event.command_id && shoves.get(event.command_id)
    if (shove && (event.event_type === 'ContestedCheckResolved' || event === shove)
      && !shownShoves.has(eventId(shove)) && shove.actor_id && targetIdFor(shove)) {
      shownShoves.add(eventId(shove))
      const resisted = shove.payload?.success === false
      cues.push({ id: eventId(shove), kind: 'condition', targetId: targetIdFor(shove),
        sourceActorId: shove.actor_id, condition: 'shove', resisted,
        label: resisted ? 'Устоял' : 'Толчок', durationMs: 440 })
    }
    if (event.event_type === 'CombatActionUsed') {
      const cue = enervationRepeatCueFromAction(event)
      if (cue) {
        const commandId = String(event.command_id ?? '')
        if (!commandId || !enervationRepeatCommands.has(commandId)) {
          cues.push(cue)
          if (commandId) enervationRepeatCommands.add(commandId)
        }
        continue
      }
      const reactionCue = event.command_id && spellCastByCommand.has(String(event.command_id)) ? null : reactionSpellCueFromAction(event)
      if (reactionCue) cues.push(reactionCue)
    }
    const auraSourceId = String(payload.aura_of_protection_source ?? '')
    if (auraSourceId) {
      cues.push({
        id: eventId(event, 'aura-of-protection'),
        kind: 'aura',
        actorId: auraSourceId,
        spellId: 'paladin-aura-of-protection',
        school: 'abjuration',
        radiusFeet: 10,
        auraType: 'spell',
        active: true,
        durationMs: BASE_DURATIONS.aura,
      })
    }

    if (event.event_type === 'ActorMoved') {
      if (payload.teleport === true) {
        if (event.command_id && spellCastByCommand.get(String(event.command_id))?.actor_id === actorId) continue
        const from = point(payload.from)
        const to = point(payload.to)
        if (!actorId || !to) continue
        const spellId = String(payload.spell_id ?? 'teleport')
        const profile = spellVisualProfile(spellId, { kind: 'teleport' })
        cues.push({
          id: eventId(event, 'teleport'),
          kind: 'channel',
          actorId,
          targetId: actorId,
          from: from ?? undefined,
          position: to,
          spellId,
          school: profile.school,
          channelType: 'teleport',
          presentationPhase: 'arrival',
          durationMs: spellDurationMs(spellId, 'channel'),
        })
        continue
      }
      const from = point(payload.from)
      const to = point(payload.to)
      if (!actorId || !from || !to) continue
      const path = Array.isArray(payload.path)
        ? payload.path.map(point).filter((step): step is BoardPoint => Boolean(step))
        : []
      const resolvedPath = path.length ? path : [to]
      const thrown = payload.action_id === 'throw-creature' && payload.house_rule_id === 'throw-creature-v1'
      if (thrown && (!payload.target_id || !payload.source_actor_id || typeof payload.ally !== 'boolean')) continue
      if (thrown) landings.set(commandKey(event, String(payload.target_id)), payload.ally ? 'ConditionRemoved' : 'ConditionAdded')
      const forced = thrown || payload.forced_movement === true
      cues.push({
        id: eventId(event),
        kind: 'move',
        actorId: thrown ? String(payload.target_id) : forced && targetId ? targetId : actorId,
        ...(thrown ? { sourceActorId: String(payload.source_actor_id), thrownAlly: payload.ally === true } : {}),
        from,
        to,
        path: resolvedPath,
        ...(forced ? { forced: true } : {}),
        ...(payload.movement_mode === 'long_jump' ? { jump: true } : {}),
        durationMs: payload.movement_mode === 'long_jump' ? 880 : thrown ? 1250 : forced ? Math.max(420, moveDuration(resolvedPath, from, to)) : moveDuration(resolvedPath, from, to),
      })
      continue
    }

    if (event.event_type === 'SpellCast') {
      if (payload.countered === true || payload.no_effect_reason === 'magical-barrier') continue
      if (event.command_id && multiBeamCommands.has(beamCommandRoot(event.command_id))) continue
      const cue = spellCueFromCast(event, event.command_id ? projectileCountByCommand.get(String(event.command_id)) : undefined)
      if (event.command_id && failedTeleports.has(String(event.command_id))) continue
      const teleportMove = event.command_id ? teleportMovesByActor.get(teleportKey(event)) : undefined
      const teleportPayload = teleportMove?.payload ?? {}
      const resolvedCue = cue?.kind === 'channel' && cue.channelType === 'teleport'
        ? {
            ...cue,
            targetId: actorId,
            from: point(teleportPayload.from) ?? cue.from,
            position: point(teleportPayload.to) ?? cue.position,
          }
        : cue
      // Длящаяся область следом несёт точные клетки и центр. Не рисуем её
      // приблизительно по целям, когда в этом же пакете есть точный источник.
      if (resolvedCue && !(resolvedCue.kind === 'burst' && event.command_id && areaCommands.has(String(event.command_id)))) {
        const targetOutcomes = event.command_id ? spellTargetOutcomesByCommand.get(String(event.command_id)) : undefined
        const cueWithOutcomes = targetOutcomes ? { ...resolvedCue, targetOutcomes } : resolvedCue
        const departure = thunderStepDepartureCue(cueWithOutcomes)
        cues.push(cueWithOutcomes)
        if (departure) cues.push(departure)
      }
      continue
    }

    if (event.event_type === 'SpellAreaCreated') {
      const effect = payload.effect && typeof payload.effect === 'object'
        ? payload.effect as Record<string, unknown>
        : payload
      const spellId = String(effect.spell_id ?? spellIdFromEffect(effect.effect_id ?? effect.id))
      const profile = spellVisualProfile(spellId, {
        school: String(effect.school ?? ''),
        damageType: String(effect.damage_type ?? ''),
        areaShape: areaShape(effect.area_shape) ?? undefined,
        radius: Number(effect.radius_feet) || undefined,
        areaSideFeet: Number(effect.area_side_feet) || undefined,
      })
      const center = point(effect.center)
      const exactCells = points(effect.cells)
      const geometryVersion = areaGeometryVersion(effect.geometry_version)
      const gridOrigin = point(effect.grid_origin)
      if (actorId && spellId && (center || exactCells.length)) {
        cues.push({
          id: eventId(event, 'burst'),
          kind: 'burst',
          actorId,
          targetIds: [],
          spellId,
          school: profile.school,
          center: center ?? undefined,
          cells: exactCells.length ? exactCells : undefined,
          shape: profile.areaShape ?? areaShape(effect.area_shape) ?? 'sphere',
          originMode: profile.areaOrigin,
          sizeFeet: profile.sizeFeet ?? Math.max(5, Number(effect.radius_feet) || 5),
          areaSideFeet: profile.areaSideFeet ?? (Number(effect.area_side_feet) || undefined),
          geometryVersion,
          gridOrigin: gridOrigin ?? undefined,
          damageType: String(effect.damage_type ?? '') || undefined,
          durationMs: spellDurationMs(spellId, 'burst'),
        })
      }
      continue
    }

    if (event.event_type === 'ConcentrationStarted' || event.event_type === 'ConcentrationEnded') {
      if (!actorId) continue
      const spellId = spellIdFromEffect(payload.effect_id)
      const profile = spellVisualProfile(spellId)
      cues.push({
        id: eventId(event, 'concentration'),
        kind: 'aura',
        actorId,
        spellId,
        school: profile.school,
        radiusFeet: 0,
        auraType: 'concentration',
        active: event.event_type === 'ConcentrationStarted',
        durationMs: BASE_DURATIONS.aura,
      })
      continue
    }

    if (event.event_type === 'SummonedCreatureCreated') {
      const summon = payload.summon && typeof payload.summon === 'object'
        ? payload.summon as Record<string, unknown>
        : {}
      const summonId = String(summon.id ?? targetId)
      const spellId = String(summon.sourceSpellId ?? summon.source_spell_id ?? '')
      const profile = spellVisualProfile(spellId, { kind: 'summon' })
      const position = point(summon)
      if (!actorId || !summonId) continue
      cues.push({
        id: eventId(event, 'summon'),
        kind: 'channel',
        actorId,
        targetId: summonId,
        position: position ?? undefined,
        spellId,
        school: profile.school,
        channelType: 'summon',
        durationMs: spellDurationMs(spellId, 'channel'),
      })
      continue
    }

    if (event.event_type === 'AttackResolved') {
      if (!actorId || !targetId) continue
      const spellAttack = String(payload.spell_id ?? '')
      if (spellAttack && !spellAttackRequiresWeapon(payload)) {
        const root = beamCommandRoot(event.command_id)
        if (multiBeamCommands.has(root)) {
          const beam = beamAttackCueFromEvent(event)
          if (beam) cues.push(beam)
        }
        if (payload.hit !== true) cues.push({
          id: eventId(event, 'spell-miss'),
          kind: 'impact',
          targetId,
          amount: null,
          tone: 'miss',
          damageType: String(payload.damage_type ?? '') || undefined,
          durationMs: BASE_DURATIONS.impact,
        })
        continue
      }
      const related = damageByCommand.get(commandKey(event, targetId)) ?? []
      related.forEach((damage) => consumedDamage.add(damage))
      const amounts = related.map((damage) => safeAmount(damage.payload?.applied_amount)).filter((amount): amount is number => amount != null)
      const damage = amounts.length ? amounts.reduce((total, amount) => total + amount, 0) : null
      const lastDamage = related.at(-1)
      const hit = payload.hit === true
      cues.push({
        id: eventId(event),
        kind: 'strike',
        actorId,
        targetId,
        hit,
        amount: hit ? damage : 0,
        damageType: String(lastDamage?.payload?.damage_type ?? payload.damage_type ?? '') || undefined,
        ...attackCueFieldsFromEvent(payload),
        durationMs: BASE_DURATIONS.strike,
      })
      if (related.some((damageEvent) => Number(damageEvent.payload?.hp_after) === 0)) {
        cues.push({ id: eventId(event, 'death'), kind: 'death', targetId, durationMs: BASE_DURATIONS.death })
      }
      continue
    }

    if (event.event_type === 'DamageApplied' && event.payload?.spell_id === 'magic-missile' && event.payload?.blocked_by_shield === true) continue
    if (event.event_type === 'DamageApplied' && !consumedDamage.has(event)) {
      if (event.command_id && event.payload?.spell_id === 'hail-of-thorns' && event.payload?.burst === true
        && !emittedHailBursts.has(String(event.command_id))) {
        const burstEvents = hailBurstByCommand.get(String(event.command_id)) ?? [event]
        const targetIds = uniqueIds(burstEvents.flatMap((entry) => entry.target_ids ?? (entry.payload?.target_id ? [entry.payload.target_id] : [])))
        const profile = spellVisualProfile('hail-of-thorns', { damageType: 'piercing', kind: 'area-save' })
        cues.push({
          id: eventId(event, 'hail-of-thorns:burst'),
          kind: 'burst',
          actorId: String(event.actor_id ?? ''),
          targetIds,
          spellId: 'hail-of-thorns',
          school: profile.school,
          shape: 'sphere',
          originMode: 'point',
          sizeFeet: 5,
          damageType: 'piercing',
          durationMs: spellDurationMs('hail-of-thorns', 'burst'),
        })
        emittedHailBursts.add(String(event.command_id))
      }
      if (!targetId) continue
      const amount = safeAmount(payload.applied_amount)
      const areaOrigin = event.command_id ? areaOriginsByCommand.get(String(event.command_id)) : undefined
      const eventOrigin = point(payload.from) ?? point(payload.origin)
      const from = areaOrigin ?? eventOrigin
      const save = event.command_id ? spellSaveByCommandTarget.get(`${String(event.command_id)}|${targetId}`) : undefined
      const saveAlias = save && !saveImpactAliased.has(save) && String(save.payload?.spell_id ?? '') === String(payload.spell_id ?? '')
        ? save
        : undefined
      if (saveAlias) saveImpactAliased.add(saveAlias)
      cues.push({
        id: saveAlias ? eventId(saveAlias, 'save-impact') : eventId(event),
        kind: 'impact',
        targetId,
        ...(actorId ? { sourceActorId: actorId } : {}),
        ...(from ? { from } : {}),
        ...(areaOrigin ? { fromIsAreaCenter: true } : {}),
        amount,
        tone: 'damage',
        damageType: String(payload.damage_type ?? '') || undefined,
        durationMs: BASE_DURATIONS.impact,
      })
      if (Number(payload.hp_after) === 0) cues.push({ id: saveAlias ? eventId(saveAlias, 'save-death') : eventId(event, 'death'), kind: 'death', targetId, durationMs: BASE_DURATIONS.death })
      continue
    }

    if (event.event_type === 'HealingApplied') {
      if (!targetId) continue
      const relatedCast = event.command_id ? spellCastByCommand.get(String(event.command_id)) : undefined
      const spellId = String(payload.spell_id ?? relatedCast?.payload?.spell_id ?? '')
      const profile = spellVisualProfile(spellId, {
        school: String(payload.school ?? relatedCast?.payload?.school ?? ''),
        kind: 'healing',
      })
      cues.push({
        id: eventId(event),
        kind: 'channel',
        actorId: actorId || targetId,
        targetId,
        spellId,
        school: profile.school,
        amount: safeAmount(payload.applied_amount),
        ...healingAudioGroup(event.command_id, actorId, spellId),
        channelType: 'healing',
        durationMs: spellDurationMs(spellId, 'channel'),
      })
      continue
    }

    if (payload.condition === 'prone' && landings.get(commandKey(event)) === event.event_type) {
      landings.delete(commandKey(event))
      continue
    }
    if (event.event_type === 'ConditionRemoved' && payload.condition === 'prone' && targetId) {
      cues.push({ id: eventId(event), kind: 'condition', targetId, condition: 'stand-up', label: 'Подъём', durationMs: 780 })
      continue
    }
    if (event.event_type === 'ConditionAdded') {
      const condition = String(payload.condition ?? '')
      // У Скорохода один сигнал наложения из SpellCast для всего набора целей.
      // Состояние живёт в HUD, отдельный звук на каждый ConditionAdded не нужен.
      if (condition === 'longstrider') continue
      if (!targetId || !condition) continue
      cues.push({
        id: eventId(event),
        kind: 'condition',
        targetId,
        condition,
        label: condition === 'prone' && shove && shove.payload?.success === true && targetIdFor(shove) === targetId
          ? 'Сбит с ног' : condition.startsWith('weapon-coated:') && payload.rider_damage_type === 'fire' ? 'Оружие в огне' : conditionLabel(condition),
        durationMs: condition === 'prone' ? 660 : BASE_DURATIONS.condition,
      })
      continue
    }

    if (event.event_type === 'HeroDied' && targetId) {
      cues.push({ id: eventId(event, 'death'), kind: 'death', targetId, durationMs: BASE_DURATIONS.death })
    }
  }
  return fitCombatAnimationBudget(cues, options)
}

/** Резервный путь для снимков комнаты/SSE с видимым боевым журналом. */
export function combatAnimationCuesFromBattleLog(
  events: readonly BattleEvent[],
  options: CombatAnimationOptions = {},
): CombatAnimationCue[] {
  const cues: CombatAnimationCue[] = []
  const teleportMoveIds = new Set<string>()
  const teleportMoveBySpell = new Map<BattleEvent, BattleEvent>()
  const spellTargetOutcomesByKey = new Map<string, Record<string, AttackOutcome>>()
  const beamAttacksByCommand = new Map<string, BattleEvent[]>()
  for (let index = 0; index < events.length; index += 1) {
    const event = events[index]
    if (event.spellId === 'magic-missile' && event.targetId && event.blocked === true) {
      const key = battleLogCommandId(event) || `${String(event.actorId)}:${String(event.spellId)}`
      const outcomes = spellTargetOutcomesByKey.get(key) ?? {}
      outcomes[String(event.targetId)] = 'blocked'
      spellTargetOutcomesByKey.set(key, outcomes)
    }
    if (event.type === 'attack' && event.spellId && event.targetId && event.roll) {
      const key = battleLogCommandId(event) || `${String(event.actorId)}:${String(event.spellId)}`
      const outcomes = spellTargetOutcomesByKey.get(key) ?? {}
      outcomes[String(event.targetId)] = attackOutcomeFromPayload({
        hit: event.roll.hit,
        critical: event.critical === true,
        blocked: (event as BattleEvent & { blocked?: boolean }).blocked === true,
      })
      spellTargetOutcomesByKey.set(key, outcomes)
      if (MULTI_BEAM_SPELLS.has(String(event.spellId))) {
        const beamKey = battleLogBeamCommandRoot(event)
        beamAttacksByCommand.set(beamKey, [...(beamAttacksByCommand.get(beamKey) ?? []), event])
      }
    }
    if (event.type !== 'spell' || !event.actorId || !event.spellId) continue
    const profile = spellVisualProfile(event.spellId, { damageType: event.damageType })
    const family = spellEffectPalette(event.spellId, { damageType: event.damageType }).family
    if (family !== 'teleport') continue
    const move = teleportMoveForBattleLog(events, index, event)
    if (move) {
      teleportMoveBySpell.set(event, move)
      teleportMoveIds.add(String(move.id))
    }
  }
  const multiBeamBattleCommands = new Set<string>()
  for (const [root, attacks] of beamAttacksByCommand) if (attacks.length > 1) multiBeamBattleCommands.add(root)
  // Центр области последнего заклинания каждого заклинателя: импульс
  // спасброска летит из него, как в живом пакете (`SpellCast`).
  const spellAreaCenterByCaster = new Map<string, BoardPoint>()

  for (const event of events) {
    if (event.auraSourceId) {
      cues.push({
        id: `${event.id}:aura-of-protection`,
        kind: 'aura',
        actorId: event.auraSourceId,
        spellId: 'paladin-aura-of-protection',
        school: 'abjuration',
        radiusFeet: 10,
        auraType: 'spell',
        active: true,
        durationMs: BASE_DURATIONS.aura,
      })
    }
    if (event.type === 'action' && event.actionId === 'shove' && event.actorId && event.targetId) {
      cues.push({ id: String(event.id), kind: 'condition', targetId: event.targetId, sourceActorId: event.actorId,
        condition: 'shove', label: 'Толчок', durationMs: 440 })
    }
    if (event.type === 'move' && event.actorId && event.from && event.to) {
      if (battleLogVisual(event).teleport === true && teleportMoveIds.has(String(event.id))) continue
      if (battleLogVisual(event).teleport === true) {
        const profile = spellVisualProfile('teleport', { kind: 'teleport' })
        cues.push({
          id: `${event.id}:teleport`,
          kind: 'channel',
          actorId: event.actorId,
          targetId: event.actorId,
          from: event.from,
          position: event.to,
          channelType: 'teleport',
          spellId: 'teleport',
          school: profile.school,
          presentationPhase: 'arrival',
          durationMs: BASE_DURATIONS.channel,
        })
        continue
      }
      const thrown = event.actionId === 'throw-creature'
      if (thrown && (!event.sourceActorId || typeof event.ally !== 'boolean')) continue
      const path = event.path?.length ? event.path : [event.to]
      cues.push({
        id: String(event.id),
        kind: 'move',
        actorId: event.actorId,
        from: event.from,
        to: event.to,
        path,
        ...(thrown ? { forced: true, sourceActorId: event.sourceActorId, thrownAlly: event.ally } : {}),
        ...(event.movementMode === 'long_jump' ? { jump: true } : {}),
        durationMs: event.movementMode === 'long_jump' ? 880 : thrown ? 1250 : moveDuration(path, event.from, event.to),
      })
      continue
    }
    // Дыхание дракона и другие области существ: сервер пишет источник и
    // направление, доска рисует ту же вспышку, что у заклинаний, цветом урона.
    if (event.type === 'area-attack' && event.actorId && event.from && event.area) {
      const shape = battleLogAreaShape(event) ?? 'sphere'
      const profile = spellVisualProfile(MONSTER_AREA_VISUAL_ID, { damageType: event.damageType })
      cues.push({
        id: `${event.id}:burst`,
        kind: 'burst',
        actorId: event.actorId,
        targetIds: uniqueIds(event.targetIds ?? []),
        origin: event.from,
        center: { x: event.area.x, y: event.area.y },
        shape,
        originMode: shape === 'sphere' ? 'point' : 'self',
        sizeFeet: event.area.radiusFeet ?? 5,
        damageType: event.damageType,
        spellId: MONSTER_AREA_VISUAL_ID,
        school: profile.school,
        durationMs: MONSTER_AREA_DURATION_MS,
      })
      continue
    }
    if (event.type === 'spell' && event.actorId && event.spellId) {
      if ((event as BattleEvent & { noEffectReason?: string }).noEffectReason === 'magical-barrier') continue
      const casterKey = `${event.actorId}|${event.spellId}`
      if (event.area) spellAreaCenterByCaster.set(casterKey, { x: event.area.x, y: event.area.y })
      else spellAreaCenterByCaster.delete(casterKey)
      const profile = spellVisualProfile(event.spellId, { damageType: event.damageType })
      const family = spellEffectPalette(event.spellId, { damageType: event.damageType }).family
      if (profile.kind === 'beam' && multiBeamBattleCommands.has(battleLogBeamCommandRoot(event))) continue
      const targetIds = event.targetId ? [event.targetId] : []
      // В журнале несколько адресатов может быть и у одного массового заклинания.
      const recipients = uniqueIds(event.targetIds?.length ? event.targetIds : targetIds)
      const targetOutcomes = spellTargetOutcomesByKey.get(battleLogCommandId(event) || `${String(event.actorId)}:${String(event.spellId)}`)
      const spellOutcomeFields = targetOutcomes ? { targetOutcomes } : {}
      if (profile.kind === 'projectile') {
        cues.push({
          id: `${event.id}:projectile`,
          kind: 'projectile',
          actorId: event.actorId,
          targetIds: recipients,
          from: event.from,
          to: event.to,
          projectileCount: profile.projectileCount ?? Math.max(1, recipients.length),
          damageType: event.damageType,
          spellId: event.spellId,
          school: profile.school,
          ...spellOutcomeFields,
          durationMs: spellDurationMs(event.spellId, 'projectile'),
        })
      } else if (profile.kind === 'burst') {
        cues.push({
          id: `${event.id}:burst`,
          kind: 'burst',
          actorId: event.actorId,
          targetIds,
          origin: event.from,
          center: event.area ? { x: event.area.x, y: event.area.y } : event.to,
          shape: battleLogAreaShape(event) ?? profile.areaShape ?? 'sphere',
          originMode: battleLogAreaOrigin(event) ?? profile.areaOrigin,
          sizeFeet: event.area?.radiusFeet ?? profile.sizeFeet ?? 5,
          geometryVersion: battleLogAreaGeometryVersion(event),
          gridOrigin: battleLogAreaGridOrigin(event),
          damageType: event.damageType,
          spellId: event.spellId,
          school: profile.school,
          ...spellOutcomeFields,
          durationMs: spellDurationMs(event.spellId, 'burst'),
        })
      } else if (profile.kind === 'beam') {
        cues.push({
          id: `${event.id}:beam`,
          kind: 'beam',
          actorId: event.actorId,
          targetIds,
          from: event.from,
          points: event.to ? [event.to] : undefined,
          chain: profile.chain === true,
          damageType: event.damageType,
          spellId: event.spellId,
          school: profile.school,
          ...spellOutcomeFields,
          durationMs: spellDurationMs(event.spellId, 'beam'),
        })
      } else if (profile.kind === 'aura') {
        cues.push({
          id: `${event.id}:aura`,
          kind: 'aura',
          actorId: event.actorId,
          radiusFeet: profile.radiusFeet ?? 10,
          auraType: 'spell',
          active: true,
          spellId: event.spellId,
          school: profile.school,
          ...spellOutcomeFields,
          durationMs: spellDurationMs(event.spellId, 'aura'),
        })
      } else {
        const teleport = family === 'teleport'
        const teleportMove = teleportMoveBySpell.get(event)
        const channel: SpellAnimationCue = {
          id: `${event.id}:channel`,
          kind: 'channel',
          actorId: event.actorId,
          targetId: event.targetId,
          ...(Array.isArray(event.targetIds) ? { targetIds: uniqueIds(event.targetIds) } : {}),
          from: teleportMove?.from ?? (teleport ? event.from : undefined),
          position: teleportMove?.to ?? event.to,
          channelType: teleport ? 'teleport' : 'cast',
          ...(teleport ? { presentationPhase: 'arrival' as const } : {}),
          spellId: event.spellId,
          school: profile.school,
          ...spellOutcomeFields,
          durationMs: spellDurationMs(event.spellId, 'channel'),
        }
        const departure = thunderStepDepartureCue(channel)
        cues.push(channel)
        if (departure) cues.push(departure)
      }
      continue
    }
    if (event.type === 'attack' && event.actorId && event.targetId && event.roll) {
      if (event.spellId && !spellAttackRequiresWeapon({ spell_id: event.spellId, kind: 'attack', damage_type: event.damageType })) {
        if (MULTI_BEAM_SPELLS.has(event.spellId) && multiBeamBattleCommands.has(battleLogBeamCommandRoot(event))) {
          const beam = beamAttackCueFromBattleLog(event)
          if (beam) cues.push(beam)
        }
        if (!event.roll.hit) cues.push({
          id: `${event.id}:spell-miss`,
          kind: 'impact',
          targetId: event.targetId,
          amount: null,
          tone: 'miss',
          damageType: event.damageType,
          durationMs: BASE_DURATIONS.impact,
        })
        continue
      }
      cues.push({
        id: String(event.id),
        kind: 'strike',
        actorId: event.actorId,
        targetId: event.targetId,
        hit: event.roll.hit,
        amount: event.roll.hit ? safeAmount(event.damage) : 0,
        damageType: event.damageType,
        ...attackCueFieldsFromBattleLog(event),
        durationMs: BASE_DURATIONS.strike,
      })
      if (event.hpAfter === 0) cues.push({ id: `${event.id}:death`, kind: 'death', targetId: event.targetId, durationMs: BASE_DURATIONS.death })
      continue
    }
    // Урон заклинания со спасброском журнал пишет в саму строку `spell-save`,
    // отдельной `spell-damage` нет: без этого импульса второй игрок видел
    // вспышку «Молнии», но не попадание и не падение цели (вечер вдвоём,
    // 2026-12-05). Id совпадает с живым пакетом заклинателя.
    if (event.type === 'spell-save' && event.targetId && event.damage != null) {
      const areaCenter = event.actorId && event.spellId ? spellAreaCenterByCaster.get(`${event.actorId}|${event.spellId}`) : undefined
      cues.push({
        id: `${event.id}:save-impact`,
        kind: 'impact',
        targetId: event.targetId,
        ...(event.actorId ? { sourceActorId: event.actorId } : {}),
        ...(areaCenter ? { from: areaCenter, fromIsAreaCenter: true } : {}),
        amount: safeAmount(event.damage),
        tone: 'damage',
        damageType: event.damageType,
        durationMs: BASE_DURATIONS.impact,
      })
      if (event.hpAfter === 0) cues.push({ id: `${event.id}:save-death`, kind: 'death', targetId: event.targetId, durationMs: BASE_DURATIONS.death })
      continue
    }
    if (event.type === 'spell-damage' && event.spellId === 'magic-missile' && event.blocked === true) continue
    if (event.type === 'spell-damage' && event.targetId) {
      const from = event.area ? { x: event.area.x, y: event.area.y } : event.from
      cues.push({
        id: String(event.id),
        kind: 'impact',
        targetId: event.targetId,
        ...(event.actorId ? { sourceActorId: event.actorId } : {}),
        ...(from ? { from } : {}),
        ...(event.area ? { fromIsAreaCenter: true } : {}),
        amount: safeAmount(event.damage),
        tone: 'damage',
        damageType: event.damageType,
        durationMs: BASE_DURATIONS.impact,
      })
      if (event.hpAfter === 0) cues.push({ id: `${event.id}:death`, kind: 'death', targetId: event.targetId, durationMs: BASE_DURATIONS.death })
      continue
    }
    if (event.type === 'healing' && event.targetId) {
      const profile = spellVisualProfile(event.spellId ?? '', { kind: 'healing' })
      cues.push({
        id: String(event.id),
        kind: 'channel',
        actorId: event.actorId ?? event.targetId,
        targetId: event.targetId,
        spellId: event.spellId ?? '',
        school: profile.school,
        amount: safeAmount(event.healing),
        ...healingAudioGroup(battleLogCommandId(event), event.actorId, event.spellId),
        channelType: 'healing',
        durationMs: spellDurationMs(event.spellId ?? '', 'channel'),
      })
      continue
    }
    if (event.type === 'summon' && event.targetId) {
      const profile = spellVisualProfile(event.spellId ?? '', { kind: 'summon' })
      cues.push({
        id: `${event.id}:summon`,
        kind: 'channel',
        actorId: event.actorId ?? event.targetId,
        targetId: event.targetId,
        position: event.to,
        spellId: event.spellId ?? '',
        school: profile.school,
        channelType: 'summon',
        durationMs: spellDurationMs(event.spellId ?? '', 'channel'),
      })
      continue
    }
    if (event.type === 'concentration-end' && event.actorId) {
      const profile = spellVisualProfile(event.spellId ?? '')
      cues.push({
        id: `${event.id}:concentration`,
        kind: 'aura',
        actorId: event.actorId,
        spellId: event.spellId ?? '',
        school: profile.school,
        radiusFeet: 0,
        auraType: 'concentration',
        active: false,
        durationMs: BASE_DURATIONS.aura,
      })
    }
  }
  return fitCombatAnimationBudget(cues, options)
}

/**
 * Большая команда может включать дополнительные эффекты и реакции. Сжимаем
 * только визуальные такты, никогда не механику, чтобы очередь оставалась краткой.
 */
export function fitCombatAnimationBudget(
  cues: readonly CombatAnimationCue[],
  options: CombatAnimationOptions = {},
): CombatAnimationCue[] {
  // Очередь всё равно хранит не больше этого числа. Сжимаем именно тот пакет,
  // который будет показан, чтобы отброшенный хвост не отнимал его бюджет.
  const visible = cues.length > COMBAT_ANIMATION_QUEUE_LIMIT
    ? cues.slice(-COMBAT_ANIMATION_QUEUE_LIMIT)
    : [...cues]
  const motion = motionFor(options)
  if (motion === 'reduced') {
    return visible.map((cue) => ({
      ...cue,
      durationMs: 1,
      detail: 'minimal',
      motion,
    }))
  }

  const total = visible.reduce((sum, cue) => sum + Math.max(0, cue.durationMs), 0)
  if (total <= COMBAT_ANIMATION_BATCH_BUDGET_MS || total <= 0) {
    return visible.map((cue) => ({ ...cue, detail: cue.detail ?? 'full', motion }))
  }

  const scale = COMBAT_ANIMATION_BATCH_BUDGET_MS / total
  const detail: SpellEffectDetail = scale < .48 ? 'minimal' : 'reduced'
  const fitted = visible.map((cue) => ({
    ...cue,
    durationMs: Math.max(90, Math.round(cue.durationMs * scale)),
    detail,
    motion,
  }))
  // Округление и нижняя граница могут дать несколько лишних миллисекунд.
  // Забираем их с конца по одной, не опуская читаемый акцент ниже 90 мс.
  let overflow = fitted.reduce((sum, cue) => sum + cue.durationMs, 0) - COMBAT_ANIMATION_BATCH_BUDGET_MS
  for (let index = fitted.length - 1; index >= 0 && overflow > 0; index -= 1) {
    const available = Math.max(0, fitted[index].durationMs - 90)
    const correction = Math.min(available, overflow)
    fitted[index] = { ...fitted[index], durationMs: fitted[index].durationMs - correction }
    overflow -= correction
  }
  return fitted
}
