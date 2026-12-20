import { useEffect, useMemo, useRef, useState } from 'react'
import { Play, RotateCcw, Search, Sparkles, Swords, Volume2, VolumeX } from 'lucide-react'
import catalogPayload from '../data/dndsu-spells-0-6.json'
import mechanicsOverrides from '../data/dndsu-spell-mechanics-overrides.json'
import { attackVisualStyleForModelKey, combatAnimationCuesFromEvents, type AttackKind, type BoardPoint } from './combat-animation'
import type { CombatAudio } from './combat-audio'
import { areaCells, type AreaBounds, type AreaShape } from './area-geometry'
import { modelKeysForEquipmentSlot } from '../server/equipment-visuals.mjs'
import { spellEffectPalette, spellVisualProfile, type SpellEffectFamily, type SpellSoundFamily } from './spell-effects'
import { SPELL_AUDIO_SIGNATURES } from './spell-audio'
import { tacticalMapFromCells } from './tactical-map-client'
import { Board3DStage, type BoardAnimationActor, type BoardCellNode } from './TacticalBoard'
import type { ActorAppearance, CombatSpell, CombatVisualBatch, GameEvent, MapCell } from './types'
import { hudMeasurements } from './world-combat-measures'
import { RibbonGlyph } from './RibbonGlyph'
import './combat-effects-lab.css'
import './combat-lab-review.css'

type CatalogSpell = CombatSpell & {
  school?: string
}

type Support = 'verified' | 'partial' | 'heuristic' | 'ruling-only'

type SpellEntry = {
  type: 'spell'
  spell: CatalogSpell
  support: Support
  soundFamily: SpellSoundFamily
  family: SpellEffectFamily
}

type AttackEntry = {
  type: 'attack'
  id: string
  name: string
  attackKind: AttackKind
  modelKey: string
  equipment: 'unarmed' | 'sword' | 'staff' | 'dagger' | 'bow' | 'unknown'
  damageType?: string
}

type PreviewEntry = SpellEntry | AttackEntry

type PreviewMode = 'spells' | 'attacks'
type SpellFilter = 'all' | 'damage' | 'control' | 'support' | 'utility'

const { distance } = hudMeasurements(true)
const WIDTH = 14
const HEIGHT = 10
export const COMBAT_EFFECTS_PREVIEW_BOUNDS: AreaBounds = Object.freeze({ minX: 1, minY: 1, maxX: WIDTH - 2, maxY: HEIGHT - 2 })
const CASTER: BoardPoint = { x: 3, y: 5 }
const ENEMY: BoardPoint = { x: 9, y: 5 }
const SECOND_ENEMY: BoardPoint = { x: 10, y: 7 }
const ALLY: BoardPoint = { x: 3, y: 7 }
const SUMMON: BoardPoint = { x: 8, y: 5 }

const overrides = (mechanicsOverrides as unknown as { spells?: Record<string, Partial<CatalogSpell> & { mechanicsSupport?: Support }> }).spells ?? {}
const catalog = (catalogPayload as unknown as { spells: CatalogSpell[] }).spells

const SOUND_LABELS: Record<SpellSoundFamily, string> = {
  flame: 'пламя', frost: 'лёд', electric: 'электричество', thunder: 'гром', acid: 'кислота', poison: 'яд',
  necrotic: 'некротика', radiant: 'излучение', force: 'сила', psychic: 'психика', healing: 'лечение', ward: 'защита',
  control: 'контроль', teleport: 'телепорт', summon: 'призыв', illusion: 'иллюзия', divination: 'прорицание',
  light: 'свет', darkness: 'тьма', environment: 'окружение', enchantment: 'очарование', restoration: 'восстановление',
  invisibility: 'невидимость', flight: 'полёт', mobility: 'мобильность', transmutation: 'трансмутация',
  communication: 'связь', earth: 'земля', wind: 'ветер', water: 'вода', swarm: 'рой', weapon: 'оружие',
  silence: 'тишина', utility: 'утилита',
}

/** Фазы своего звука заклинания (`src/spell-audio.ts`) в подписи стенда. */
const SOUND_PHASE_LABELS = { start: 'замах', launch: 'выпуск', contact: 'удар', complete: 'остаток' } as const

const MODEL_LABELS: Readonly<Record<string, string>> = {
  club: 'Дубина', dagger: 'Кинжал', greatclub: 'Большая дубина', handaxe: 'Ручной топор', javelin: 'Метательное копьё',
  'light-hammer': 'Лёгкий молот', mace: 'Булава', quarterstaff: 'Боевой посох', sickle: 'Серп', spear: 'Копьё', dart: 'Дротик',
  'light-crossbow': 'Лёгкий арбалет', shortbow: 'Короткий лук', sling: 'Праща', battleaxe: 'Боевой топор', flail: 'Цеп',
  glaive: 'Глефа', greataxe: 'Двуручный топор', greatsword: 'Двуручный меч', halberd: 'Алебарда', lance: 'Копьё всадника',
  longsword: 'Длинный меч', maul: 'Молот', morningstar: 'Моргенштерн', pike: 'Пика', pistol: 'Пистолет', musket: 'Мушкет',
  rapier: 'Рапира', scimitar: 'Скимитар', shortsword: 'Короткий меч', trident: 'Трезубец', warhammer: 'Боевой молот',
  'war-pick': 'Клевец', whip: 'Кнут', blowgun: 'Духовая трубка', 'hand-crossbow': 'Ручной арбалет', 'heavy-crossbow': 'Тяжёлый арбалет',
  longbow: 'Длинный лук', wand: 'Жезл', net: 'Сеть',
}

const STYLE_LABELS: Readonly<Record<string, string>> = {
  slash: 'рубящий', pierce: 'колющий', bludgeon: 'дробящий', unarmed: 'безоружный', natural: 'природный',
  bow: 'лук', crossbow: 'арбалет', sling: 'праща', dart: 'дротик', firearm: 'огнестрельный', wand: 'жезл', net: 'сеть', thrown: 'метательный',
}

const RANGED_MODEL_KEYS = new Set(['blowgun', 'dart', 'hand-crossbow', 'heavy-crossbow', 'light-crossbow', 'longbow', 'musket', 'net', 'pistol', 'shortbow', 'sling', 'wand'])
// Дополнительный такт метания только для оружия с properties: ['thrown'] в
// server/item-catalog.mjs. Каноническая карточка самой модели остаётся melee/ranged.
const THROWN_MODEL_KEYS = ['dagger', 'handaxe', 'javelin', 'light-hammer', 'spear', 'trident', 'dart'] as const
const REACH_MODEL_KEYS = new Set(['glaive', 'halberd', 'lance', 'pike', 'whip'])

function modelAttackKind(modelKey: string): AttackKind {
  if (modelKey === 'net') return 'thrown'
  return RANGED_MODEL_KEYS.has(modelKey) ? 'ranged' : 'melee'
}

function modelEquipment(modelKey: string): AttackEntry['equipment'] {
  if (modelKey === 'longbow' || modelKey === 'shortbow') return 'bow'
  if (modelKey === 'quarterstaff') return 'staff'
  if (modelKey === 'dagger') return 'dagger'
  return modelAttackKind(modelKey) === 'melee' ? 'sword' : 'unknown'
}

function modelDamageType(modelKey: string): string | undefined {
  if (modelKey === 'net') return undefined
  const style = attackVisualStyleForModelKey(modelKey)
  if (style === 'bludgeon' || style === 'sling') return 'bludgeoning'
  if (style === 'slash' || style === 'thrown') return 'slashing'
  return 'piercing'
}

function attackTargetPoint(entry: AttackEntry): BoardPoint {
  if (entry.attackKind !== 'melee') return ENEMY
  return REACH_MODEL_KEYS.has(entry.modelKey) ? { x: 5, y: 5 } : { x: 4, y: 5 }
}

function attackName(modelKey: string) {
  const label = MODEL_LABELS[modelKey]
  if (label) return label
  const style = attackVisualStyleForModelKey(modelKey) ?? 'slash'
  return `Атака ${STYLE_LABELS[style] ?? style} (${modelKey})`
}

const DRAGON_BREATH_ID = 'dragon-breath'

const ATTACKS: AttackEntry[] = [
  ...modelKeysForEquipmentSlot('main_hand').map((modelKey) => ({
    type: 'attack' as const,
    id: modelKey,
    name: attackName(modelKey),
    attackKind: modelAttackKind(modelKey),
    modelKey,
    equipment: modelEquipment(modelKey),
    damageType: modelDamageType(modelKey),
  })),
  ...THROWN_MODEL_KEYS.map((modelKey) => ({
    type: 'attack' as const,
    id: `${modelKey}:thrown`,
    name: `${attackName(modelKey)}: метание`,
    attackKind: 'thrown' as const,
    modelKey,
    equipment: modelEquipment(modelKey),
    damageType: modelDamageType(modelKey),
  })),
  { type: 'attack', id: 'unarmed', name: 'Безоружный удар', attackKind: 'melee', modelKey: 'unarmed', equipment: 'unarmed', damageType: 'bludgeoning' },
  { type: 'attack', id: 'natural', name: 'Природная атака', attackKind: 'melee', modelKey: 'natural', equipment: 'unarmed', damageType: 'slashing' },
  // Область существа: в витрине заклинатель становится драконом и дышит
  // конусом 30 футов в сторону целей — тем же путём, что Саргат в бою.
  { type: 'attack', id: DRAGON_BREATH_ID, name: 'Огненное дыхание дракона', attackKind: 'melee', modelKey: 'natural', equipment: 'unarmed', damageType: 'fire' },
]

/** Полный production-набор оружия плюс две атаки без каталожной модели. */
export const COMBAT_EFFECTS_ATTACK_ENTRIES = ATTACKS

export function previewActors(entry?: PreviewEntry): BoardAnimationActor[] {
  if (entry?.type === 'spell') {
    const { spell, family } = entry
    const actors = PREVIEW_ACTORS
    const cells = family === 'healing' ? [] : previewAreaCells(spell)
    if (cells.length) {
      // Мишень должна попадать в короткий конус, куб или узкую стену.
      // Оставляем геометрию самого заклинания неизменной.
      if (actors.some(actor => actor.kind === 'enemy' && cells.some(cell => cell.x === actor.x && cell.y === actor.y))) return actors
      const nearest = cells.filter(cell => !actors.some(actor => actor.kind === 'hero' && actor.x === cell.x && actor.y === cell.y))
        .sort((a, b) => Math.hypot(a.x - ENEMY.x, a.y - ENEMY.y) - Math.hypot(b.x - ENEMY.x, b.y - ENEMY.y))[0]
      if (!nearest) return actors
      return actors.map(actor => actor.id === 'enemy' ? { ...actor, x: nearest.x, y: nearest.y } : actor)
    }
    if (spell.target === 'self' || family === 'summon' || family === 'teleport') return actors
    const reach = Math.floor(spell.range / 5)
    if (!(reach > 0 && reach < ENEMY.x - CASTER.x) && spell.id !== 'acid-splash') return actors
    return actors.map(actor => {
      if (actor.id === 'enemy-2' && spell.id === 'acid-splash') return { ...actor, x: ENEMY.x, y: ENEMY.y + 1 }
      if (actor.id === 'enemy') return { ...actor, x: CASTER.x + Math.min(reach, ENEMY.x - CASTER.x) }
      if (actor.id === 'ally' && reach === 1) return { ...actor, y: CASTER.y + 1 }
      return actor
    })
  }
  if (entry?.type !== 'attack') return PREVIEW_ACTORS
  const profile = entry.id === DRAGON_BREATH_ID ? 'dragon' : entry.id === 'natural' ? 'beast' : 'mage'
  const appearance = {
    version: 2 as const,
    profile,
    equipment: entry.equipment,
    loadout: { main_hand: { model_key: entry.modelKey } },
  } as ActorAppearance
  const target = attackTargetPoint(entry)
  return PREVIEW_ACTORS.map((actor) => {
    if (actor.id === 'caster') return { ...actor, appearance }
    if (actor.id === 'enemy') return { ...actor, x: target.x, y: target.y }
    return actor
  })
}

/** Страж веры — область с собственной фигурой, без дополнительного зверя. */
export function previewBoardActors(entry?: PreviewEntry) {
  const summon = entry?.type === 'spell' && entry.family === 'summon' && entry.spell.id !== 'guardian-of-faith'
  return previewActors(entry).filter(actor => actor.id !== 'summon' || summon)
}

const PREVIEW_CELLS: MapCell[] = Array.from({ length: WIDTH * HEIGHT }, (_, index) => {
  const x = index % WIDTH
  const y = Math.floor(index / WIDTH)
  const edge = x === 0 || y === 0 || x === WIDTH - 1 || y === HEIGHT - 1
  return { x, y, type: edge ? 'wall' : 'floor', revealed: true, material: y < 3 ? 'stone' : y > 7 ? 'earth' : 'wood', variant: (x + y) % 3 }
})

const PREVIEW_ACTORS: BoardAnimationActor[] = [
  {
    id: 'caster', x: CASTER.x, y: CASTER.y, label: 'Маг', color: '#d5aa63', kind: 'hero',
    appearance: { version: 2, profile: 'mage', equipment: 'staff', loadout: { main_hand: { model_key: 'quarterstaff' } } },
  },
  {
    id: 'ally', x: ALLY.x, y: ALLY.y, label: 'Союзник', color: '#6fae8a', kind: 'hero',
    appearance: { version: 2, profile: 'mage', equipment: 'staff', loadout: { main_hand: { model_key: 'mace' } } } as ActorAppearance,
  },
  {
    id: 'enemy', x: ENEMY.x, y: ENEMY.y, label: 'Цель', color: '#b8665d', kind: 'enemy',
    appearance: { version: 2, profile: 'goblin', equipment: 'dagger', loadout: { main_hand: { model_key: 'dagger' } } },
  },
  {
    id: 'enemy-2', x: SECOND_ENEMY.x, y: SECOND_ENEMY.y, label: 'Вторая цель', color: '#9e5d58', kind: 'enemy',
    appearance: { version: 2, profile: 'skeleton', equipment: 'sword', loadout: { main_hand: { model_key: 'shortsword' } } },
  },
  {
    id: 'summon', x: SUMMON.x, y: SUMMON.y, label: 'Призванный', color: '#66a883', kind: 'summon',
    appearance: { version: 2, profile: 'beast', equipment: 'unarmed', loadout: {} },
  },
]

function spellHints(spell: CatalogSpell) {
  return {
    school: spell.school,
    kind: spell.kind,
    target: spell.target,
    areaShape: spell.areaShape,
    areaOrigin: spell.areaOrigin,
    radius: spell.radius,
    damageType: spell.damageType,
    damageTypes: spell.damageTypes,
    maxTargets: spell.maxTargets,
    projectileCount: spell.projectileCount,
    beams: (spell as CatalogSpell & { beams?: number }).beams,
  }
}

export function soundFamilyForSpell(spellId: string, spell?: CatalogSpell): SpellSoundFamily {
  const palette = spellEffectPalette(spellId, spell ? spellHints(spell) : {})
  return palette.soundFamily as SpellSoundFamily
}

function supportForSpell(spell: CatalogSpell): Support {
  const value = spell.mechanicsSupport
  return value === 'verified' || value === 'partial' || value === 'heuristic' || value === 'ruling-only'
    ? value
    : overrides[spell.id] ? 'partial' : 'heuristic'
}

const spellEntries: SpellEntry[] = catalog
  .filter((spell) => Number(spell.level) >= 0 && Number(spell.level) <= 6)
  .map((spell) => {
    const override = overrides[spell.id]
    // Витрина показывает редакцию Асстохана. В партии решает проекция сервера.
    const merged = { ...spell, ...override, ...override?.mechanics2014 }
    if (spell.id === 'true-strike') merged.target = 'creature'
    const palette = spellEffectPalette(merged.id, spellHints(merged))
    return { type: 'spell', spell: merged, support: supportForSpell(merged), family: palette.family, soundFamily: soundFamilyForSpell(merged.id, merged) }
  })

export const COMBAT_EFFECTS_SPELL_ENTRIES = spellEntries

const AREA_SHAPE_LABELS: Record<NonNullable<CatalogSpell['areaShape']>, string> = {
  sphere: 'сфера', cylinder: 'цилиндр', cone: 'конус', cube: 'куб', line: 'линия',
}

function previewWalkable(point: BoardPoint) {
  return PREVIEW_CELLS.some((cell) => cell.x === point.x && cell.y === point.y && cell.type !== 'wall')
}

function previewAreaGeometry(spell: CatalogSpell) {
  const profile = spellVisualProfile(spell.id, spellHints(spell))
  if (profile.kind !== 'burst' || !profile.areaShape) return null
  const originMode = spell.areaOrigin ?? (spell.target === 'self' ? 'self' : 'point')
  const origin = CASTER
  const directional = profile.areaShape === 'cone' || profile.areaShape === 'line' || profile.areaShape === 'cube' && originMode === 'self'
  const target = directional || originMode === 'point' ? { x: 8, y: 5 } : origin
  const sizeFeet = Math.max(5, Number(profile.sizeFeet ?? spell.radius ?? 10) || 10)
  return {
    shape: profile.areaShape as AreaShape,
    origin,
    target,
    originMode,
    sizeFeet,
    ...(profile.areaSideFeet ? { sideFeet: profile.areaSideFeet } : {}),
  }
}

function previewAreaCells(spell: CatalogSpell, bounded = true) {
  const geometry = previewAreaGeometry(spell)
  if (!geometry) return []
  const cells = areaCells({
    ...geometry,
    cellFeet: 5,
    bounds: bounded ? COMBAT_EFFECTS_PREVIEW_BOUNDS : undefined,
    isWalkable: bounded ? previewWalkable : undefined,
  })
  return bounded ? cells.filter(previewWalkable) : cells
}

function previewAreaMeta(spell: CatalogSpell) {
  const geometry = previewAreaGeometry(spell)
  if (!geometry) return null
  const full = previewAreaCells(spell, false)
  const bounded = areaCells({ ...geometry, cellFeet: 5, bounds: COMBAT_EFFECTS_PREVIEW_BOUNDS })
  const clipped = full.some((point) => (
    point.x < COMBAT_EFFECTS_PREVIEW_BOUNDS.minX || point.x > COMBAT_EFFECTS_PREVIEW_BOUNDS.maxX
    || point.y < COMBAT_EFFECTS_PREVIEW_BOUNDS.minY || point.y > COMBAT_EFFECTS_PREVIEW_BOUNDS.maxY
  )) || previewAreaCells(spell).length < bounded.length
  return { shape: AREA_SHAPE_LABELS[geometry.shape], sizeFeet: geometry.sizeFeet, clipped }
}

function targetIdsForSpell(spell: CatalogSpell, profile: ReturnType<typeof spellVisualProfile>, cells: BoardPoint[], actors: BoardAnimationActor[]) {
  // Показываем базовый круг. Цель «на себя» и союзник рядом с аурой
  // не означают, что заклинание наложено на двух героев.
  if (profile.family === 'healing') return (spell.maxTargets ?? 1) > 1 ? ['ally', 'caster'] : ['ally']
  if (profile.kind === 'burst' && cells.length) {
    return actors.filter(actor => actor.kind === 'enemy' && cells.some(cell => cell.x === actor.x && cell.y === actor.y)).map(actor => actor.id)
  }
  if (spell.target === 'self' || profile.kind === 'aura') return ['caster']
  if (spell.id === 'true-strike') return ['enemy']
  const multiple = (spell.maxTargets ?? 1) > 1
  if (spell.target === 'ally' || spell.kind === 'healing' || spell.kind === 'buff' || spell.id === 'fly' || spell.id === 'feather-fall') return multiple ? ['ally', 'caster'] : ['ally']
  return multiple ? ['enemy', 'enemy-2'] : ['enemy']
}

export function buildPreviewEvents(entry: PreviewEntry, replay: number): GameEvent[] {
  if (entry.type === 'attack' && entry.id === DRAGON_BREATH_ID) {
    return [{
      event_id: `effects-lab:${entry.id}:${replay}`,
      command_id: `effects-lab:${entry.id}:${replay}`,
      event_type: 'LegendaryActionUsed',
      actor_id: 'caster',
      target_ids: ['caster'],
      payload: {
        action_id: 'fire-breath',
        name: 'Огненное дыхание',
        area: { shape: 'cone', from: CASTER, to: ENEMY, size_feet: 30, damage_type: 'fire', target_ids: ['enemy'] },
      },
    }]
  }
  if (entry.type === 'attack') {
    const target = attackTargetPoint(entry)
    return [{
      event_id: `effects-lab:${entry.id}:${replay}`,
      command_id: `effects-lab:${entry.id}:${replay}`,
      event_type: 'AttackResolved',
      actor_id: 'caster',
      target_ids: ['enemy'],
      payload: {
        hit: true,
        damage_type: entry.damageType,
        attack_kind: entry.attackKind,
        attack_visual: {
          version: 2,
          equipment: entry.equipment,
          loadout: { main_hand: { model_key: entry.modelKey } },
        },
        trajectory: [CASTER, target],
      },
    }]
  }

  const spell = entry.spell
  const profile = spellVisualProfile(spell.id, spellHints(spell))
  const family = entry.family
  const areaGeometry = profile.kind === 'burst' ? previewAreaGeometry(spell) : null
  const originMode = areaGeometry?.originMode ?? spell.areaOrigin ?? (spell.target === 'self' ? 'self' : 'point')
  const center = areaGeometry?.target ?? { x: 8, y: 5 }
  const sizeFeet = areaGeometry?.sizeFeet ?? Math.max(5, Number(profile.sizeFeet ?? spell.radius ?? 10) || 10)
  const cells = areaGeometry ? previewAreaCells(spell) : []
  const actors = previewActors(entry)
  const targetIds = targetIdsForSpell(spell, profile, cells, actors)
  const targetActor = actors.find((actor) => actor.id === targetIds[0])
  const targetPoint = targetActor ? { x: targetActor.x, y: targetActor.y } : ENEMY
  const targetCenter = areaGeometry?.target ?? targetPoint
  const commandId = `effects-lab:${spell.id}:${replay}`

  if (family === 'healing') return targetIds.map((targetId, index) => ({
    event_id: index === 0 ? commandId : `${commandId}:${index}`,
    command_id: commandId,
    event_type: 'HealingApplied',
    actor_id: 'caster',
    target_ids: [targetId],
    payload: { spell_id: spell.id, applied_amount: 8, hp_after: 24, hp_before: 16 },
  }))
  if (spell.id === 'guardian-of-faith') return [{
    event_id: commandId,
    command_id: commandId,
    event_type: 'SpellAreaCreated',
    actor_id: 'caster',
    target_ids: [],
    payload: { effect: { spell_id: spell.id, center, area_shape: spell.areaShape, radius_feet: sizeFeet } },
  }]
  if (family === 'summon') return [{
    event_id: commandId,
    command_id: commandId,
    event_type: 'SummonedCreatureCreated',
    actor_id: 'caster',
    target_ids: ['summon'],
    payload: { summon: { id: 'summon', sourceSpellId: spell.id, x: SUMMON.x, y: SUMMON.y } },
  }]
  if (family === 'teleport') return [{
    event_id: commandId,
    command_id: commandId,
    event_type: 'ActorMoved',
    actor_id: 'caster',
    target_ids: ['caster'],
    payload: { teleport: true, spell_id: spell.id, from: CASTER, to: { x: 8, y: 5 } },
  }]

  return [{
    event_id: commandId,
    command_id: commandId,
    event_type: 'SpellCast',
    actor_id: 'caster',
    target_ids: targetIds,
    payload: {
      spell_id: spell.id,
      kind: spell.kind,
      school: spell.school,
      damage_type: spell.damageType ?? spell.damageTypes?.[0],
      from: CASTER,
      to: profile.kind === 'burst' ? center : targetCenter,
      center: profile.kind === 'burst' ? center : targetCenter,
      points: profile.kind === 'beam' ? actors.filter(actor => targetIds.includes(actor.id)).map(({ x, y }) => ({ x, y })) : undefined,
      cells: cells.length ? cells : undefined,
      area_shape: areaGeometry?.shape ?? profile.areaShape,
      area_origin: originMode,
      radius_feet: sizeFeet,
      concentration: spell.concentration === true,
    },
  }]
}

function actorNode(actor: BoardAnimationActor): BoardCellNode {
  return {
    x: actor.x,
    y: actor.y,
    className: 'combat-effects-lab-actor-cell',
    interactive: false,
    ariaLabel: actor.label,
    title: actor.label,
    children: <span className={`combat-effects-lab-token ${actor.kind}`}><b>{actor.label.slice(0, 1)}</b></span>,
  }
}

function spellCategory(spell: CatalogSpell, family: SpellEffectFamily): SpellFilter {
  if (spell.kind === 'healing' || spell.kind === 'buff' || spell.kind === 'summon' || family === 'protection' || family === 'restoration') return 'support'
  if (spell.kind === 'debuff' || family === 'control') return 'control'
  if (spell.kind === 'damage' || spell.kind === 'area-damage' || spell.kind === 'attack' || String(spell.kind) === 'area-save') return 'damage'
  if (spell.kind === 'utility' || spell.kind === 'teleport') return 'utility'
  return 'all'
}

function supportLabel(support: Support) {
  if (support === 'verified') return 'Исполняется сервером'
  if (support === 'partial') return 'Частичная поддержка'
  if (support === 'ruling-only') return 'Показ без применения в кампании. Требуется решение ведущего'
  return 'Просмотр эффекта, применение в кампании недоступно'
}

function previewId(entry: PreviewEntry | undefined) {
  return entry?.type === 'spell' ? entry.spell.id : entry?.id ?? ''
}

export type CombatEffectsLabProps = {
  combatAudio?: CombatAudio
  soundMuted?: boolean
  onSoundMutedChange?: (muted: boolean) => void
}

function spellCaption(spell: CatalogSpell) {
  return [spell.level ? spell.level + ' круг' : 'Заговор', spell.school].filter(Boolean).join(' · ')
}

function searchText(text: string) {
  return text.toLocaleLowerCase('ru').replaceAll('ё', 'е').trim()
}

export function matchesEffect(entry: PreviewEntry, query: string) {
  const title = entry.type === 'spell'
    ? [entry.spell.name, entry.spell.englishName, entry.spell.school].join(' ')
    : entry.name
  return searchText(previewId(entry) + ' ' + title).includes(searchText(query))
}

export function CombatSpellPreview({ spellId, revision }: { spellId: string; revision: number }) {
  const entry = spellEntries.find(item => item.spell.id === spellId)
  return entry ? <EffectBoard current={entry} replay={revision} /> : <p>Нет показа для этого заклинания</p>
}

function EffectBoard({ current, replay, combatAudio }: { current: PreviewEntry; replay: number; combatAudio?: CombatAudio }) {
  const map = useMemo(() => tacticalMapFromCells(PREVIEW_CELLS), [])
  const boardActors = useMemo(() => previewBoardActors(current), [current])
  const cells = useMemo(() => boardActors.map(actorNode), [boardActors])
  const events = useMemo(() => current ? buildPreviewEvents(current, replay) : [], [current, replay])
  // В режиме стенда доска ждёт загрузки фигур и проигрывает первый пакет.
  // В обычной партии первый пакет — история, которую нельзя повторять при входе.
  const batch = useMemo<CombatVisualBatch | null>(() => current ? {
    id: `effects-lab:${current.type}:${previewId(current)}:${replay}`, events, npcTurns: [],
  } : null, [current, replay, events])
  return map && <Board3DStage lab={{ revision: replay }} map={map} campaignId="combat-effects-lab" columns={WIDTH} rows={HEIGHT} irregular={false} ariaLabel="Карта галереи боевых эффектов" themeKey="combat-lab" artUrl={null} cells={cells} overlayCells={[]} lighting={false} viewResetKey={`${current?.type}:${previewId(current)}`} animationsEnabled visualBatch={batch} animationActors={boardActors} wheelZoomRequiresAltKey combatAudio={combatAudio} />
}

export function CombatEffectsLab({ combatAudio, soundMuted: soundMutedProp, onSoundMutedChange }: CombatEffectsLabProps = {}) {
  const stageRef = useRef<HTMLDivElement>(null)
  const [mode, setMode] = useState<PreviewMode>('spells')
  const [query, setQuery] = useState('')
  const [level, setLevel] = useState('all')
  const [category, setCategory] = useState<SpellFilter>('all')
  const [selectedId, setSelectedId] = useState('fireball')
  const [replay, setReplay] = useState(0)
  const [localSoundMuted, setLocalSoundMuted] = useState(false)
  const soundMuted = soundMutedProp ?? localSoundMuted

  const entries = useMemo<PreviewEntry[]>(() => mode === 'spells' ? spellEntries : ATTACKS, [mode])
  const filteredEntries = useMemo(() => {
    return entries.filter((entry) => {
      if (!matchesEffect(entry, query)) return false
      if (entry.type === 'attack') return true
      if (level !== 'all' && entry.spell.level !== Number(level)) return false
      return category === 'all' || spellCategory(entry.spell, entry.family) === category
    })
  }, [entries, query, level, category])
  const current = filteredEntries.find(entry => previewId(entry) === selectedId) ?? filteredEntries[0]
    ?? entries.find(entry => previewId(entry) === selectedId) ?? entries[0]
  const listRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const list = listRef.current
    const row = list?.querySelector<HTMLElement>('[aria-selected=true]')
    if (!list || !row) return
    const offset = row.getBoundingClientRect().top - list.getBoundingClientRect().top
    if (offset < 0 || offset + row.offsetHeight > list.clientHeight) list.scrollTop += offset - (list.clientHeight - row.offsetHeight) / 2
  }, [current, filteredEntries])
  const cueCount = useMemo(() => combatAnimationCuesFromEvents(buildPreviewEvents(current, 0)).length, [current])
  const soundFamily = current?.type === 'spell' ? current.soundFamily : null
  const ownSound = current?.type === 'spell' ? SPELL_AUDIO_SIGNATURES[current.spell.id] : undefined
  const areaMeta = useMemo(() => current?.type === 'spell' ? previewAreaMeta(current.spell) : null, [current])

  const hasPlayed = replay > 0 && selectedId === previewId(current)

  function play(id = previewId(current)) {
    stageRef.current?.scrollIntoView({ block: 'nearest', behavior: 'instant' })
    // Новый номер позволяет повторить ту же карточку с тем же набором событий.
    setReplay(value => value + 1)
    setSelectedId(id)
    if (!soundMuted) void combatAudio?.unlock()
  }

  const countLabel = mode === 'spells' ? `${filteredEntries.length} из ${spellEntries.length} заклинаний` : `${filteredEntries.length} вариантов атаки`
  const support = current?.type === 'spell' ? `${spellCaption(current.spell)} · ${supportLabel(current.support)}` : 'Физическая атака по учебной цели'

  return <section className="combat-effects-lab lab-review-effects" aria-labelledby="combat-effects-lab-title">
    <h2 id="combat-effects-lab-title" className="sr-only">Галерея боевых эффектов</h2>
    <div className="combat-effects-lab-layout">
      <aside className="combat-effects-lab-catalog" aria-label="Каталог эффектов">
        <div className="combat-effects-lab-mode-tabs" role="tablist" aria-label="Тип эффекта">
          <button type="button" role="tab" aria-selected={mode === 'spells'} onClick={() => { setMode('spells'); setReplay(0); setQuery(''); setSelectedId('fireball'); setCategory('all'); setLevel('all') }}><Sparkles size={15} />Заклинания</button>
          <button type="button" role="tab" aria-selected={mode === 'attacks'} onClick={() => { setMode('attacks'); setReplay(0); setQuery(''); setSelectedId(ATTACKS[0].id); setCategory('all'); setLevel('all') }}><Swords size={15} />Атаки</button>
        </div>
        <label className="combat-effects-lab-search"><Search size={16} /><span className="sr-only">Поиск</span><input value={query} onChange={(event) => setQuery(event.target.value)} type="search" placeholder={mode === 'spells' ? 'Название, школа или код' : 'Название или код'} /></label>
        {mode === 'spells' && <div className="combat-effects-lab-filters">
          <label>Круг<select value={level} onChange={(event) => setLevel(event.target.value)}><option value="all">Все круги</option>{[0, 1, 2, 3, 4, 5, 6].map((value) => <option value={value} key={value}>{value === 0 ? 'Заговоры' : `${value} круг`}</option>)}</select></label>
          <label>Категория<select value={category} onChange={(event) => setCategory(event.target.value as SpellFilter)}><option value="all">Все</option><option value="damage">Урон</option><option value="control">Контроль</option><option value="support">Поддержка</option><option value="utility">Утилита</option></select></label>
        </div>}
        <div ref={listRef} className="combat-effects-lab-list" role="listbox" aria-label={mode === 'spells' ? 'Заклинания' : 'Типы атаки'}>
          {filteredEntries.map((entry) => {
            const id = entry.type === 'spell' ? entry.spell.id : entry.id
            const active = current?.type === entry.type && id === (current.type === 'spell' ? current.spell.id : current.id)
            return <button type="button" role="option" aria-selected={active} className={active ? 'selected' : ''} key={id} onClick={() => play(id)}>
              {entry.type === 'spell' ? <RibbonGlyph kind="spell" id={id} detailKind={entry.spell.kind} damageType={entry.spell.damageType} size={40} /> : <Swords size={28} />}
              <span className="combat-effects-lab-list-main">
                <strong>{entry.type === 'spell' ? entry.spell.name : entry.name}</strong>
                {entry.type === 'spell' && <small>{spellCaption(entry.spell)}</small>}
              </span>
            </button>
          })}
          {!filteredEntries.length && <div className="combat-effects-lab-empty">Ничего не найдено.
            <button type="button" onClick={() => { setQuery(''); setLevel('all'); setCategory('all') }}>Сбросить фильтры</button></div>}
        </div>
        <span className="lab-review-count" role="status">{countLabel}</span>
      </aside>

      <div className="combat-effects-lab-stage" ref={stageRef}>
        <div className="combat-effects-lab-stage-head">
          <div><h3>{current?.type === 'spell' ? current.spell.name : current?.name}</h3><p>{support}</p></div>
          <div className="combat-effects-lab-stage-actions">
            <button type="button" className="combat-effects-lab-play" onClick={() => play()} disabled={!current}>{hasPlayed ? <RotateCcw size={16} /> : <Play size={16} />}{hasPlayed ? 'Повторить' : 'Воспроизвести'}</button>
            <button type="button" className={`combat-effects-lab-sound ${soundMuted ? 'muted' : ''}`} aria-pressed={!soundMuted} onClick={() => (onSoundMutedChange ? onSoundMutedChange(!soundMuted) : setLocalSoundMuted((value) => !value))} title={soundMuted ? 'Включить звук эффекта' : 'Выключить звук эффекта'}>{soundMuted ? <VolumeX size={16} /> : <Volume2 size={16} />}</button>
          </div>
        </div>
        <div className="combat-effects-lab-board-shell">
          <EffectBoard current={current} replay={replay} combatAudio={hasPlayed && !soundMuted ? combatAudio : undefined} />
        </div>
        <footer className="combat-effects-lab-stage-meta">
          {areaMeta && <span>Область действия · {areaMeta.shape}, {distance(areaMeta.sizeFeet)}{areaMeta.clipped ? ' · видна часть области' : ''}</span>}
          <span>{ownSound ? `Звук · ${ownSound.steps.map((step) => SOUND_PHASE_LABELS[step.phase]).join(', ')}` : soundFamily ? `Звук · ${SOUND_LABELS[soundFamily]} после нажатия` : 'Звук · профиль физической атаки после нажатия'}</span>
          <span>Эффектов · {cueCount}</span>
        </footer>
      </div>
    </div>
  </section>
}
