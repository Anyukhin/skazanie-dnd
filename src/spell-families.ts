/**
 * Семейства эффектов заклинаний (этап Г3): общий для 2D и 3D ответ на вопрос
 * «как выглядит заклинание без авторского эффекта».
 *
 * Семейство — пара из **формы** (как заклинание показывается: снаряд, луч,
 * конус, взрыв, столб, касание, лечение, оберег, порча и т. д.) и **стихии**
 * (тип урона, а у заклинаний без урона — школа магии): форма задаёт
 * геометрию и движение, стихия — цвет, материал частиц и остаток на полу.
 * Соседи по форме различаются стихией, соседи по стихии — формой.
 *
 * Форма выводится только из такта (вид, фигура области, тип канала) и
 * каталога (вид механики, цель, состояния, дальность «Касание»), без модели и
 * без случайности: один и тот же такт всегда даёт одно семейство.
 */

import catalogPayload from '../data/dndsu-spells-0-6.json'
import mechanicsOverrides from '../data/dndsu-spell-mechanics-overrides.json'
import { hasAuthoredSpellLook, normalizeMagicSchool, spellEffectPalette, spellIdFromEffect, type MagicSchool, type SpellEffectFamily } from './spell-effects'
import type { SpellAnimationCue } from './combat-animation'
import { spellMotif, type SpellMotif } from './spell-motifs'

/** Форма показа: геометрия и движение эффекта. */
export type SpellForm =
  | 'bolt' // снаряд: сгусток летит к цели и бьёт
  | 'ray' // луч: прямой жгут до цели, по нему бегут витки
  | 'cone' // конус: фронт веером от рук
  | 'line' // линия: копьё света бежит по клеткам
  | 'blast' // взрыв: вспышка в точке, купол и ударная волна
  | 'column' // столб: удар сверху вниз в цилиндр области
  | 'field' // поле: область без взрыва — частицы оседают, контур загорается
  | 'aura' // аура вокруг себя: полоса расходится, частицы кружат
  | 'touch' // касание: разряд из ладони, стихия обвивает цель
  | 'strike' // удар по цели без снаряда: стихия сходится к цели сверху и лопается
  | 'heal' // исцеление: кольцо поднимается по телу, свет оседает дождём
  | 'ward' // оберег: грани щита поднимаются вокруг и смыкаются
  | 'empower' // усиление: три витка обвивают тело снизу вверх
  | 'hex' // ослабление: кольца-оковы опускаются и стягиваются к ногам
  | 'charm' // очарование: наклонный венец кружит у головы, частицы вьются восьмёркой
  | 'fear' // страх: тёмные шипы выбрасываются из цели и вздрагивают
  | 'summon' // призыв: круг на полу, столб частиц поднимается и собирается
  | 'teleport' // телепорт: фигура стягивается в точку, нить, раскрытие на месте прибытия
  | 'glyph' // прорицание и полезное: вращающийся круг знаков у груди

/** Стихия: тип урона или «без урона». Цвет без урона — от школы магии. */
export type SpellElement =
  | 'fire' | 'cold' | 'lightning' | 'thunder' | 'acid' | 'poison'
  | 'necrotic' | 'radiant' | 'force' | 'psychic' | 'physical' | 'none'

/** Как ведут себя частицы стихии: направление и характер движения. */
export type ElementMotion = 'rise' | 'fall' | 'jitter' | 'ripple' | 'drip' | 'drift' | 'pull' | 'glint' | 'facet' | 'spiral' | 'scatter' | 'float'

export type SpellFamilyPalette = {
  /** Ядро: почти белое, ярче единицы в 3D. */
  core: string
  /** Тело: основной цвет стихии. */
  body: string
  /** Ореол и край: насыщенный, темнее тела. */
  halo: string
  /** Остаток на полу. */
  residue: string
}

/** Что видно при физическом воздействии. */
export type SpellMatter = 'stone' | 'blade' | 'water' | 'wind' | 'swarm' | 'vine' | 'shadow'

export type SpellFamily = {
  form: SpellForm
  motif?: SpellMotif
  element: SpellElement
  /** Только у физического урона: чем бьёт (форма частиц и цвет). */
  matter?: SpellMatter
  /** Школа — цвет «без урона» и запасной цвет. */
  school: MagicSchool
  motion: ElementMotion
  palette: SpellFamilyPalette
  /** Ключ для тестов и стенда: `форма:стихия`. */
  key: string
}

export const SPELL_FORMS: readonly SpellForm[] = ['bolt', 'ray', 'cone', 'line', 'blast', 'column', 'field', 'aura', 'touch', 'strike', 'heal', 'ward', 'empower', 'hex', 'charm', 'fear', 'summon', 'teleport', 'glyph']

const ELEMENT_PALETTES: Readonly<Record<Exclude<SpellElement, 'none'>, SpellFamilyPalette>> = {
  fire: { core: '#fff1c4', body: '#ff8a2a', halo: '#ff4a12', residue: '#ff6418' },
  cold: { core: '#f2fbff', body: '#8fd8ff', halo: '#3f8dff', residue: '#a8dcff' },
  lightning: { core: '#f4fdff', body: '#9fd2ff', halo: '#4a7dff', residue: '#8fc4ff' },
  thunder: { core: '#fff8ea', body: '#cdd3ff', halo: '#7f86ff', residue: '#b8bce8' },
  acid: { core: '#f4ffc8', body: '#a6ff3a', halo: '#4fc81e', residue: '#86e830' },
  poison: { core: '#eaffd6', body: '#86d86a', halo: '#3a8a4a', residue: '#64a854' },
  necrotic: { core: '#e6ffe8', body: '#5ad88a', halo: '#3a2a5a', residue: '#3f9a6a' },
  radiant: { core: '#fffbe8', body: '#ffe27a', halo: '#ffb93a', residue: '#ffe9a0' },
  force: { core: '#f2f0ff', body: '#a7a2ff', halo: '#6a5cff', residue: '#b7b0ff' },
  psychic: { core: '#fff0fb', body: '#ff8fe0', halo: '#b04ae8', residue: '#e6a2ff' },
  physical: { core: '#fff6e6', body: '#e0c08e', halo: '#9a7650', residue: '#c8a678' },
}

const SCHOOL_PALETTES: Readonly<Record<MagicSchool, SpellFamilyPalette>> = {
  abjuration: { core: '#f0f8ff', body: '#8ec8ff', halo: '#4a8ae0', residue: '#9cc8f0' },
  conjuration: { core: '#fffbe8', body: '#ffd27a', halo: '#e09a3a', residue: '#ffd890' },
  divination: { core: '#f8fbff', body: '#cfe0ff', halo: '#8aa8e8', residue: '#c8d8ff' },
  enchantment: { core: '#fff0fa', body: '#ff9ad8', halo: '#d05ab0', residue: '#f0a8d8' },
  evocation: { core: '#fffaf0', body: '#ffe0a0', halo: '#ffb060', residue: '#ffe0a8' },
  illusion: { core: '#f6f0ff', body: '#c8a0ff', halo: '#7a5ae0', residue: '#c0a8f0' },
  necromancy: { core: '#ecfff0', body: '#8fe0b0', halo: '#3a5a6a', residue: '#7ab89a' },
  transmutation: { core: '#fbfff0', body: '#d4ff8a', halo: '#8ac04a', residue: '#c8e890' },
}

const MATTER_PALETTES: Readonly<Record<SpellMatter, SpellFamilyPalette>> = {
  stone: ELEMENT_PALETTES.physical,
  blade: { core: '#f6fbff', body: '#c8d4e0', halo: '#6a7a90', residue: '#b0bccc' },
  water: { core: '#eefcff', body: '#7fd8f0', halo: '#2a7ab0', residue: '#88d0e8' },
  wind: { core: '#f8fffc', body: '#cdeee4', halo: '#7aa8a0', residue: '#c0e0d8' },
  swarm: { core: '#fff4d8', body: '#c8a050', halo: '#5a4020', residue: '#a88848' },
  vine: { core: '#f6ffca', body: '#a3cf71', halo: '#478050', residue: '#81994e' },
  shadow: { core: '#e5c4ff', body: '#956db8', halo: '#473162', residue: '#684780' },
}

const MATTER_MOTION: Readonly<Record<SpellMatter, ElementMotion>> = {
  stone: 'scatter', blade: 'facet', water: 'drip', wind: 'spiral', swarm: 'jitter', vine: 'rise', shadow: 'pull',
}

const MATTER_OF_FAMILY: Partial<Record<SpellEffectFamily, SpellMatter>> = {
  earth: 'stone', weapon: 'blade', water: 'water', wind: 'wind', swarm: 'swarm',
}

const SPELL_MATTER: Record<string, SpellMatter> = {
  'spike-growth': 'vine', 'wall-of-thorns': 'vine', 'thorn-whip': 'vine', 'wrath-of-nature': 'vine',
  'evard-s-black-tentacles': 'shadow',
}

const LIFE_PALETTE: SpellFamilyPalette = { core: '#fffbe6', body: '#b8ffcf', halo: '#5ad898', residue: '#c8ffd8' }

const ELEMENT_MOTION: Readonly<Record<SpellElement, ElementMotion>> = {
  fire: 'rise', cold: 'fall', lightning: 'jitter', thunder: 'ripple', acid: 'drip', poison: 'drift',
  necrotic: 'pull', radiant: 'glint', force: 'facet', psychic: 'spiral', physical: 'scatter', none: 'float',
}

const DAMAGE_ELEMENTS: Readonly<Record<string, SpellElement>> = {
  fire: 'fire', cold: 'cold', lightning: 'lightning', thunder: 'thunder', acid: 'acid', poison: 'poison',
  necrotic: 'necrotic', radiant: 'radiant', force: 'force', psychic: 'psychic',
  bludgeoning: 'physical', piercing: 'physical', slashing: 'physical',
}

/** Визуальное семейство палитры → стихия (если в такте и каталоге нет типа урона). */
const VISUAL_FAMILY_ELEMENTS: Partial<Record<SpellEffectFamily, SpellElement>> = {
  fire: 'fire', cold: 'cold', lightning: 'lightning', thunder: 'thunder', acid: 'acid', poison: 'poison',
  necrotic: 'necrotic', radiant: 'radiant', force: 'force', psychic: 'psychic',
  earth: 'physical', weapon: 'physical', water: 'physical', wind: 'physical', swarm: 'physical',
}

type CatalogEntry = {
  id: string
  school?: string
  kind?: string
  target?: string
  rangeText?: string
  attackKind?: string
  damageType?: string | null
  damageTypes?: string[]
  conditions?: string[]
}

const CATALOG = new Map<string, CatalogEntry>()
for (const spell of (catalogPayload as unknown as { spells: CatalogEntry[] }).spells) {
  const override = (mechanicsOverrides as unknown as { spells: Record<string, Partial<CatalogEntry>> }).spells[spell.id]
  CATALOG.set(spell.id, { ...spell, ...(override ?? {}) })
}

const BINDING_CONDITIONS = new Set(['paralyzed', 'restrained', 'stunned', 'slowed', 'speed-zero', 'speed-reduced-10', 'bane-d4', 'blinded', 'deafened', 'enfeebled', 'poisoned', 'exhaustion', 'hexed', 'hunters-mark', 'banished', 'polymorphed', 'resilient-sphere', 'reduced'])
const CHARM_CONDITIONS = new Set(['charmed', 'dancing', 'incapacitated', 'compelled-duel'])
const EMPOWER_FAMILIES = new Set<SpellEffectFamily>(['transmutation', 'mobility', 'flight', 'weapon', 'force', 'light', 'earth', 'wind', 'water', 'swarm', 'fire', 'cold', 'lightning', 'thunder', 'acid', 'radiant', 'necrotic', 'psychic', 'poison'])
const WARD_FAMILIES = new Set<SpellEffectFamily>(['invisibility', 'illusion', 'darkness'])

function elementOf(cue: SpellAnimationCue, spell: CatalogEntry | undefined, visualFamily: SpellEffectFamily): SpellElement {
  // Выбранная в такте стихия («Стихийное оружие», холодный «Огненный щит»)
  // важнее каталога: палитра такта уже её учла.
  if (cue.visualFamily && VISUAL_FAMILY_ELEMENTS[cue.visualFamily]) return VISUAL_FAMILY_ELEMENTS[cue.visualFamily]!
  // Первая запись каталога описывает прокол, а лезвие состоит изо льда.
  if (spell?.id === 'ice-knife') return 'cold'
  const damageTypes = ['damageType' in cue ? cue.damageType : undefined, spell?.damageType, ...(spell?.damageTypes ?? [])]
  for (const value of damageTypes) {
    const element = DAMAGE_ELEMENTS[String(value ?? '').trim().toLowerCase()]
    if (element) return element
  }
  return VISUAL_FAMILY_ELEMENTS[visualFamily] ?? 'none'
}

// Вид сотворения отличается от вторичного эффекта или от условий, от которых
// заклинание защищает. Пример — страх в списке иммунитетов оберега.
const CHANNEL_FORMS: Record<string, SpellForm> = {
  'fizban-s-platinum-shield': 'ward', 'protection-from-evil-and-good': 'ward',
  'armor-of-agathys': 'ward', barkskin: 'ward', 'leomund-s-tiny-hut': 'ward', 'fire-shield': 'ward',
  'warding-wind': 'ward', 'death-ward': 'ward', 'protection-from-energy': 'ward',
  'flame-blade': 'empower', 'shadow-blade': 'empower', 'banishing-smite': 'empower',
  'staggering-smite': 'empower', 'wrathful-smite': 'empower', 'meld-into-stone': 'empower',
  'alter-self': 'empower', 'motivational-speech': 'empower', 'heroes-feast': 'empower',
  'elemental-bane': 'hex', earthbind: 'hex', 'planar-binding': 'hex', 'soul-cage': 'hex',
  confusion: 'hex', 'enemies-abound': 'hex', 'grasping-vine': 'hex', telekinesis: 'hex',
  'phantasmal-force': 'charm', friends: 'charm', 'animal-friendship': 'charm', 'beast-bond': 'charm',
  'incite-greed': 'charm', catnap: 'charm', geas: 'charm', dream: 'charm',
  'arcane-eye': 'glyph', 'contact-other-plane': 'glyph', scrying: 'glyph', knock: 'glyph',
  'zone-of-truth': 'glyph', 'distort-value': 'glyph', 'jims-glowing-coin': 'glyph', mending: 'glyph',
  'vampiric-touch': 'touch', 'steel-wind-strike': 'strike', 'bigby-s-hand': 'strike',
}

function channelForm(cue: Extract<SpellAnimationCue, { kind: 'channel' }>, spell: CatalogEntry | undefined, visualFamily: SpellEffectFamily, element: SpellElement, school: MagicSchool): SpellForm {
  if (cue.channelType === 'teleport' || visualFamily === 'teleport') return 'teleport'
  if (cue.channelType === 'healing') return 'heal'
  if (spell && CHANNEL_FORMS[spell.id]) return CHANNEL_FORMS[spell.id]
  if (cue.channelType === 'summon' || visualFamily === 'summon') return 'summon'
  if (visualFamily === 'healing' || visualFamily === 'restoration') return 'heal'
  const kind = String(spell?.kind ?? '')
  const target = String(spell?.target ?? '')
  const conditions = spell?.conditions ?? []
  const damaging = element !== 'none' && (kind === 'attack' || kind === 'save' || kind === 'damage')
  const touching = String(spell?.rangeText ?? '').toLocaleLowerCase('ru').startsWith('касание') || spell?.attackKind === 'melee'
  if (kind === 'attack' && touching) return 'touch'
  if (conditions.includes('frightened') && kind !== 'buff') return 'fear'
  if (damaging) return touching ? 'touch' : 'strike'
  const hostile = target === 'enemy' || kind === 'debuff'
  if (hostile && school === 'enchantment' && (conditions.some((id) => CHARM_CONDITIONS.has(id)) || !conditions.some((id) => BINDING_CONDITIONS.has(id)))) return 'charm'
  if (hostile && (kind === 'debuff' || kind === 'save' || kind === 'buff' || kind === 'attack' || conditions.some((id) => BINDING_CONDITIONS.has(id)))) return 'hex'
  if (hostile && school === 'divination') return 'hex'
  if (WARD_FAMILIES.has(visualFamily)) return 'ward'
  // Защита — оберег у ограждения и иллюзии, у остальных школ это усиление
  // («Благословение», «Героизм», «Подмога» — сила, а не щит).
  if (visualFamily === 'protection') return school === 'abjuration' || school === 'illusion' ? 'ward' : 'empower'
  if (element !== 'none' || EMPOWER_FAMILIES.has(visualFamily)) return 'empower'
  if (visualFamily === 'control' || visualFamily === 'enchantment') return hostile ? 'hex' : 'ward'
  return 'glyph'
}

function burstForm(cue: Extract<SpellAnimationCue, { kind: 'burst' }>, spell: CatalogEntry | undefined, element: SpellElement): SpellForm {
  if (cue.shape === 'cone') return 'cone'
  if (cue.shape === 'line') return 'line'
  if (cue.shape === 'cylinder') return 'column'
  const kind = String(spell?.kind ?? '')
  const damaging = element !== 'none' && (kind === 'area-save' || kind === 'area-damage' || kind === 'save' || kind === 'damage' || kind === 'attack' || !spell)
  return damaging ? 'blast' : 'field'
}

/**
 * Заклинания с особой формой прежнего пути, которую семейство не подменяет:
 * «Страж веры» (неподвижная фигура стража) и смысловые варианты
 * (`visualVariant`: три разных следа движения, колокол «Похоронного звона»,
 * осколок мысли, кнут, рой, призрачная рука, отмена магии и т. д.).
 * Варианты сорока авторских заклинаний идут в семейство: их прежний вид —
 * плоские штампы, отвергнутые владельцем.
 */
export function spellHasSpecialForm(spellIdValue: unknown) {
  const spellId = spellIdFromEffect(spellIdValue)
  if (spellId === 'guardian-of-faith') return true
  return Boolean(spellEffectPalette(spellId).visualVariant) && !hasAuthoredSpellLook(spellId)
}

/**
 * Семейство заклинания по такту. `null` — у заклинания свой путь, который
 * семейство не подменяет: постоянный знак концентрации и особые формы
 * (`spellHasSpecialForm`).
 */
const CANCELLATION = new Set(['counterspell', 'dispel-magic'])
const QUIET_FORMS = new Set<SpellForm>(['summon', 'heal', 'ward', 'empower', 'hex', 'charm', 'fear', 'teleport', 'glyph', 'field'])

export function spellFamilyOf(cue: SpellAnimationCue): SpellFamily | null {
  if (cue.kind === 'aura' && cue.auraType === 'concentration') return null
  const spellId = spellIdFromEffect(cue.spellId)
  if (spellHasSpecialForm(spellId)) return null
  const spell = CATALOG.get(spellId)
  const palette = spellEffectPalette(spellId, {
    school: cue.school,
    ...('damageType' in cue && cue.damageType ? { damageType: cue.damageType } : {}),
    ...(cue.visualFamily ? { visualFamily: cue.visualFamily } : {}),
    ...(cue.kind === 'channel' && cue.channelType === 'healing' ? { kind: 'healing' } : {}),
  })
  const school = spell?.school ? normalizeMagicSchool(spell.school) : normalizeMagicSchool(cue.school)
  const damage = elementOf(cue, spell, palette.family)
  const form: SpellForm = CANCELLATION.has(spellId) ? 'glyph'
    : cue.kind === 'projectile' ? 'bolt'
    : cue.kind === 'beam' ? 'ray'
      : cue.kind === 'aura' ? 'aura'
        : cue.kind === 'burst' ? burstForm(cue, spell, damage)
          : channelForm(cue, spell, palette.family, damage, school)
  // Удар призванного зверя или оружия — не стихия самого заклинания: у форм
  // без урона физический материал не показывается, цвет берётся от школы.
  const matterHint = SPELL_MATTER[spellId] ?? MATTER_OF_FAMILY[palette.family]
  const element = damage === 'physical' && QUIET_FORMS.has(form) && (form === 'summon' || !matterHint) ? 'none' : damage
  const life = form === 'heal' || (palette.family === 'healing' && element === 'none')
  const matter = element === 'physical' ? matterHint ?? 'stone' : undefined
  const colors = life ? LIFE_PALETTE : matter ? MATTER_PALETTES[matter] : element === 'none' ? SCHOOL_PALETTES[school] : ELEMENT_PALETTES[element]
  return {
    form, element, ...(matter ? { matter } : {}), school, motif: spellMotif(spellId),
    motion: matter ? MATTER_MOTION[matter] : ELEMENT_MOTION[element],
    palette: colors, key: form + ':' + (matter ?? element),
  }
}

// Такт семейства (общий для 2D и 3D): подготовка и полёт занимают первые семь десятых доли,
// удар приходится на неё (как у авторских эффектов и кадра «удар» стенда),
// след держится до последних процентов и гаснет в самом конце.
const BEATS: readonly (readonly [number, number])[] = [[0, 0], [.3, .18], [.72, .4], [.92, .78], [1, 1]]
export function familyBeat(progress: number) {
  for (let index = 1; index < BEATS.length; index += 1) {
    const [p1, t1] = BEATS[index]
    if (progress <= p1) {
      const [p0, t0] = BEATS[index - 1]
      return t0 + (t1 - t0) * (progress - p0) / (p1 - p0)
    }
  }
  return 1
}
