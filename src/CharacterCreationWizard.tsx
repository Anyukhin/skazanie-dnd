import { ChoiceSymbol, ClassPicker, HeroEmblem, SubclassBook } from './DevelopmentChoices'
import { focusChoice } from './character-creation/focus-choice'
import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Check, Dices, LockKeyhole, Plus, ShieldCheck, X } from 'lucide-react'

import type {
  CharacterAbilityScores,
  CharacterCreationCatalog,
  HeroAppearanceV1,
  MechanicsSupport,
  Player,
} from './types'
import { mechanicsSupportPresentation } from './tactical-ui'
import { classMilestones } from './character-creation/milestones'
import { SKILL_LABELS } from './app-shared'
import { SpellGrid } from './hero-forge/SpellGrid'
import './character-creation.css'
import './character-creation/art.css'
import './character-creation/appearance.css'
import './character-creation/species.css'
import './character-creation/compact-origins.css'
import './character-creation/forge.css'
import { AppearanceEditor } from './character-creation/AppearanceEditor'
import { appearanceChoices, randomAppearance, validAppearance } from './character-creation/appearance'
import { AbilityRolls } from './character-creation/AbilityRolls'
import { CreationArt } from './character-creation/art'
import { HeroPreview } from './character-creation/HeroPreview'
import { ChoiceLabel, EquipmentPicker } from './character-creation/IllustratedChoices'
import { PhbCharacterOptions } from './PhbCharacterOptions'
import type { PhbCharacterOptionsValue } from './PhbCharacterOptions'
import { resolveCharacterCreationFeat } from '../server/character-creation-feats.mjs'
import { validateClassChoices } from '../server/character-creation-class-options.mjs'
import { astohanPilotTargetLevel, type AstohanPilotBuild } from './astohan-pilot-builds'
import { pilotCreationChoicesFor } from './pilot-build-choices.mjs'
import { pilotImportAlreadyStarted } from './pilot-import-state.mjs'
import { PRIMARY_ABILITY } from './random-hero-advancement'
import { SpeciesEmblem } from './character-creation/emblems'
import { CLASS_COPY, FIGHTING_STYLE_COPY, armorProficiencyLabel, skillHintFor, weaponProficiencyLabel } from './character-creation/copy'
import { StatHelp, abilityHints } from './character-creation/StatHelp'
import {
  abilityPreview,
  addStartingPurchase,
  alignBackgroundEquipmentWithTools,
  assignByOrder,
  clearCreationDraft,
  creationChecklist,
  creationDraftKey,
  creationSkillSources,
  chosenSpeciesSkills,
  creationSpeed,
  firstIncompleteStepIndex,
  goldLabel,
  isRolledAssignment,
  magicStepAvailable,
  pointBuySpent as pointBuySpentFor,
  pointBuyStep,
  mergeCreationDraft,
  purchaseShortfallCp,
  readCreationDraft,
  dropDuplicateClassSkills,
  restoredStepId,
  sessionDraftStorage,
  skillBonusPreview,
  splitLoadoutOptions,
  starterItemName,
  startingPurchaseBudget,
  writeCreationDraft,
} from './character-creation-draft.mjs'

/** Ведущая характеристика класса — куда случайный герой кладёт лучшее значение. */
const RANDOM_NAMES = [
  'Ална Верес', 'Борен Тихая Сталь', 'Виден Кром', 'Гелла Ржавый Ключ', 'Дарен Ольховый',
  'Ивета Соль', 'Кирем Двухпалый', 'Лисса Пепел', 'Мирон Заречный', 'Нэда Стужа',
  'Овен Крапива', 'Рута Мельник', 'Сван Долгий Шаг', 'Тайра Уголь', 'Фарн Оникс',
]

const RANDOM_BACKGROUNDS = [
  'солдат', 'учёная', 'странник', 'ремесленник', 'сирота с окраины', 'моряк',
  'послушник храма', 'охотник', 'торговец вразнос', 'бывший вор',
]

const abilityIds = ['str', 'dex', 'con', 'int', 'wis', 'cha'] as const
const abilityLabels: Record<(typeof abilityIds)[number], string> = {
  str: 'Сила',
  dex: 'Ловкость',
  con: 'Телосложение',
  int: 'Интеллект',
  wis: 'Мудрость',
  cha: 'Харизма',
}
/** Принятые сокращения: срез первых трёх букв давал «Муд» вместо «Мдр». */
const abilityShortLabels: Record<(typeof abilityIds)[number], string> = {
  str: 'Сил', dex: 'Лов', con: 'Тел', int: 'Инт', wis: 'Мдр', cha: 'Хар',
}

/* Отдельного шага «Подраса» нет: подраса выбирается на шаге расы (UI-5).
   Черновик, закрытый на прежнем шаге `subrace`, открывается на `race`. */
type CreationStepId = 'class' | 'race' | 'appearance' | 'background' | 'abilities' | 'proficiencies' | 'equipment' | 'magic' | 'identity'
const CREATION_STEP_IDS: readonly CreationStepId[] = ['class', 'race', 'appearance', 'background', 'abilities', 'proficiencies', 'equipment', 'magic', 'identity']
type SpeciesOption = CharacterCreationCatalog['ability_policy']['species_options'][number]
type ProficiencyTab = 'skills' | 'features' | 'tools'
const destination: Record<CreationStepId | ProficiencyTab, string> = {
  class: 'К классу', race: 'К расе', appearance: 'К внешности', background: 'К предыстории',
  abilities: 'К характеристикам', proficiencies: 'К владениям', equipment: 'К снаряжению',
  magic: 'К магии', identity: 'К итогу', skills: 'К навыкам', features: 'К умениям', tools: 'К инструментам и языкам',
}
/** Откуда владение навыком — подпись в строке навыка и в панели. */
const SKILL_SOURCE_LABELS: Record<string, string> = { class: 'класс', species: 'раса', background: 'предыстория', other: 'другое' }
type RaceChoice = { id: string; raceId: string; label: string; option: SpeciesOption; subraces: SpeciesOption[] }

/**
 * `species_options` хранит итоговый выбор вида, а не отдельный каталог рас:
 * дварф и эльф представлены несколькими строками с одним `race_id`. На
 * экране показываем одну карточку расы, а её подрасы — под сеткой на том же
 * шаге. Вариантный человек не имеет `subrace_label`, поэтому
 * остаётся отдельным авторитетным выбором расы, без придуманной подрасы.
 */
function raceChoicesFor(options: SpeciesOption[]): RaceChoice[] {
  const groups = new Map<string, SpeciesOption[]>()
  for (const option of options) {
    const raceId = String(option.race_id ?? option.id)
    const group = groups.get(raceId) ?? []
    group.push(option)
    groups.set(raceId, group)
  }
  return [...groups].flatMap(([raceId, group]) => {
    const subraces = group.filter((option) => Boolean(option.subrace_id && option.subrace_label))
    if (subraces.length > 0) {
      const representative = subraces[0]
      return [{ id: raceId, raceId, label: representative.race_label ?? representative.label, option: representative, subraces }]
    }
    return group.map((option) => ({ id: option.id, raceId, label: option.label, option, subraces: [] }))
  })
}

type CreationDraft = {
  equipmentMode: 'standard' | 'wealth'
  purchases: Array<{ id: string; quantity: number }>
  purchaseId: string
  purchaseQuantity: number
  phb: PhbCharacterOptionsValue
  backgroundEquipmentChoices: Record<string, string[]>
  backgroundReplacementTools: string[]
  customBackground: boolean
  customBackgroundName: string
  customBackgroundSkills: string[]
  customToolCount: number
  customFeatureBackground: string
  customVariant: string
  alignment: string
  ideals: string
  bonds: string
  flaws: string
  abilityMethod: 'standard_array' | 'point_buy' | 'rolled'
  classId: string
  subclass: string
  speciesOptionId: string
  /** Дополнительные +1 вида, например две характеристики полуэльфа. */
  speciesBonusAbilities: string[]
  splitSpeciesBonus: boolean
  speciesChoices: Record<string, string[]>
  customSpecies: string
  background: string
  backgroundId: string
  /** Раскладка прибавок предыстории: `two_one` либо `one_one_one`. */
  backgroundAbilityMode: string
  /** Порядок нажатия задаёт размер прибавки: первая получает больше. */
  backgroundAbilities: string[]
  backgroundTools: string[]
  backgroundLanguages: string[]
  backgroundReplacementSkills: string[]
  starterEquipmentChoices: Record<string, string[]>
  abilities: CharacterAbilityScores
  /** Игрок сам расставлял значения: тогда смена класса их не трогает. */
  abilitiesCustomized?: boolean
  classSkillIds: string[]
  selectedFeatureIds: string[]
  knownSpellIds: string[]
  preparedSpellIds: string[]
  character: string
  appearance: string
  looks: Record<string, HeroAppearanceV1>
  backstory: string
}

const emptyScores = (): CharacterAbilityScores => ({ str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 })
const zeroScores = (): CharacterAbilityScores => ({ str: 0, dex: 0, con: 0, int: 0, wis: 0, cha: 0 })
const defaultChoiceRecord = (groups: Array<{ id: string; count: number; options: Array<{ id: string }> }> = []) => Object.fromEntries(
  groups.map((group) => [group.id, group.options.slice(0, group.count).map((option) => option.id)]),
)

/**
 * Порядок характеристик, в который ложится стандартный массив по умолчанию:
 * ведущая характеристика класса, затем то, без чего класс не выживает. Прежде
 * массив раскладывался по порядку Сил–Лов–Тел–Инт–Мдр–Хар для любого класса,
 * и жрец начинал с Мудростью 10 — новичок этого не заметит до первой молитвы.
 */
const RECOMMENDED_ABILITY_ORDER: Record<string, Array<(typeof abilityIds)[number]>> = {
  barbarian: ['str', 'con', 'dex', 'wis', 'cha', 'int'],
  bard: ['cha', 'dex', 'con', 'wis', 'int', 'str'],
  cleric: ['wis', 'con', 'str', 'dex', 'int', 'cha'],
  druid: ['wis', 'con', 'dex', 'int', 'cha', 'str'],
  fighter: ['str', 'con', 'dex', 'wis', 'int', 'cha'],
  monk: ['dex', 'wis', 'con', 'str', 'int', 'cha'],
  paladin: ['str', 'cha', 'con', 'wis', 'dex', 'int'],
  ranger: ['dex', 'wis', 'con', 'str', 'int', 'cha'],
  rogue: ['dex', 'con', 'wis', 'int', 'cha', 'str'],
  sorcerer: ['cha', 'con', 'dex', 'wis', 'int', 'str'],
  warlock: ['cha', 'con', 'dex', 'wis', 'int', 'str'],
  wizard: ['int', 'con', 'dex', 'wis', 'cha', 'str'],
}

function recommendedStandardArray(classId: string, standardArray: number[]): CharacterAbilityScores {
  const assigned = emptyScores()
  const order = RECOMMENDED_ABILITY_ORDER[classId] ?? abilityIds
  const scores = [...standardArray].sort((left, right) => right - left)
  order.forEach((ability, index) => { assigned[ability] = scores[index] ?? 10 })
  return assigned
}

function initialDraft(catalog: CharacterCreationCatalog): CreationDraft {
  const initialClass = catalog.classes[0]
  const assigned = recommendedStandardArray(initialClass?.id ?? '', catalog.ability_policy.standard_array)
  return {
    abilityMethod: 'standard_array',
    equipmentMode: 'standard', purchases: [], purchaseId: '', purchaseQuantity: 1,
    phb: { schema_version: 1, classChoices: {} },
    backgroundEquipmentChoices: {}, backgroundReplacementTools: [],
    customBackground: false, customBackgroundName: '', customBackgroundSkills: [], customToolCount: 0, customFeatureBackground: '', customVariant: '',
    alignment: '', ideals: '', bonds: '', flaws: '',
    classId: initialClass?.id ?? '',
    subclass: '',
    // Раса заранее не выбрана: пока игрок не выбрал сам, прибавок нет нигде.
    speciesOptionId: '',
    splitSpeciesBonus: false,
    speciesBonusAbilities: [],
    speciesChoices: {},
    customSpecies: '',
    background: '',
    backgroundId: '',
    backgroundAbilityMode: 'two_one',
    backgroundAbilities: [],
    backgroundTools: [],
    backgroundLanguages: [],
    backgroundReplacementSkills: [],
    starterEquipmentChoices: defaultChoiceRecord(initialClass?.starter_equipment?.choice_groups),
    abilities: assigned,
    classSkillIds: [],
    selectedFeatureIds: [],
    knownSpellIds: [],
    preparedSpellIds: [],
    character: '',
    appearance: '',
    looks: {},
    backstory: '',
  }
}

/**
 * Черновик, сохранённый при прошлом закрытии мастера (плейтест 2026-10-04,
 * OB-01). Он сверяется с нынешним каталогом: класс или вид, которых в каталоге
 * больше нет, означают, что черновик собран под другой набор правил, — тогда
 * мастер открывается заново, а не с выбором, который нельзя ни показать, ни
 * отправить. Остальные поля проверит `validateStep` на каждом шаге.
 */
function restoredCreationDraft(
  stored: ReturnType<typeof readCreationDraft>,
  fresh: CreationDraft,
  catalog: CharacterCreationCatalog,
): { draft: CreationDraft; step: CreationStepId; furthestStep: CreationStepId } | null {
  if (!stored) return null
  const draft = mergeCreationDraft(fresh, stored.draft, { abilitiesCustomized: 'boolean' })
  if (!catalog.classes.some((entry) => entry.id === draft.classId)) return null
  if (draft.speciesOptionId && !catalog.ability_policy.species_options.some((entry) => entry.id === draft.speciesOptionId)) return null
  const step = (restoredStepId(stored.step, CREATION_STEP_IDS) ?? 'class') as CreationStepId
  return { draft, step, furthestStep: (restoredStepId(stored.furthestStep, CREATION_STEP_IDS) ?? step) as CreationStepId }
}

/**
 * Русский счёт: 1 заговор, 2 заговора, 5 заговоров. Раньше подсказки склеивали
 * число с одной формой — «Выберите 3 заговоров», — и текст выдавал шаблон.
 */
function plural(count: number, forms: [string, string, string]) {
  const tail = Math.abs(count) % 100
  const last = tail % 10
  if (tail > 10 && tail < 20) return forms[2]
  if (last === 1) return forms[0]
  if (last > 1 && last < 5) return forms[1]
  return forms[2]
}

function abilityModifier(score: number) {
  return Math.floor((score - 10) / 2)
}

function signed(value: number) {
  return value >= 0 ? `+${value}` : String(value)
}

export function CharacterCreationWizard({
  player,
  accountName,
  draftAccountId,
  catalog,
  rulesetId,
  campaignCode,
  pilotEnabled = false,
  pilotBuilds = [],
  onApplyPilotBuild,
  startLevel = 1,
  onAdvanceRandomHero,
  required = false,
  onClose,
  onImport,
  onRollAbilities,
  onRollWealth,
}: {
  player: Player
  accountName: string
  draftAccountId: string
  catalog: CharacterCreationCatalog
  rulesetId?: string
  /** Код кампании — часть ключа черновика: без него черновик не сохраняется. */
  campaignCode?: string
  pilotEnabled?: boolean
  pilotBuilds?: AstohanPilotBuild[]
  onApplyPilotBuild?: (build: AstohanPilotBuild) => Promise<void>
  /** Стартовый уровень кампании: случайный герой доводится до него. */
  startLevel?: number
  /** Случайные выборы уровней 2…startLevel через серверные команды подготовки. */
  onAdvanceRandomHero?: () => Promise<void>
  required?: boolean
  onClose: () => void
  onImport: (source: string, options?: { deferDevelopment?: boolean }) => Promise<void>
  onRollAbilities?: (rollIndex: number) => Promise<void>
  onRollWealth?: (classId: string) => Promise<void>
}) {
  /* Плейтест 2026-10-04, OB-01: мастер обещал «можно закрыть и вернуться
     позже», а черновик жил только в state компонента — второй Escape или
     крестик стирали вручную собранного героя. Теперь черновик лежит в
     хранилище вкладки под ключом «кампания + аккаунт + место + редакция + книги» и
     восстанавливается при следующем открытии того же места. */
  const draftKey = creationDraftKey({ campaignCode, accountId: draftAccountId, playerId: player.id, rulesetId: rulesetId ?? catalog.ruleset_id, catalogPolicyId: catalog.catalog_policy?.id })
  const [draftStorage] = useState(() => sessionDraftStorage())
  const freshDraft = (): CreationDraft => {
    const initial = initialDraft(catalog)
    const savedRoll = player.characterCreationRolls?.abilities
    const completedRoll = savedRoll?.scores.length === abilityIds.length
    return savedRoll ? { ...initial, abilityMethod: 'rolled', abilities: completedRoll ? Object.fromEntries(abilityIds.map((id, index) => [id, savedRoll.scores[index]])) as CharacterAbilityScores : zeroScores() } : initial
  }
  const [pristineDraft] = useState(() => JSON.stringify(freshDraft()))
  const [restored] = useState(() => restoredCreationDraft(readCreationDraft(draftStorage, draftKey), freshDraft(), catalog))
  const [step, setStep] = useState<CreationStepId>(restored?.step ?? 'class')
  const [showBranches, setShowBranches] = useState(false)
  const [portrait, setPortrait] = useState(false)
  const mainRef = useRef<HTMLElement>(null)
  const [furthestStep, setFurthestStep] = useState<CreationStepId>(restored?.furthestStep ?? 'class')
  const [draft, setDraft] = useState<CreationDraft>(() => restored?.draft ?? freshDraft())
  const [selectedPilotBuild, setSelectedPilotBuild] = useState<AstohanPilotBuild | null>(null)
  /* Внешний плейтест Асстохана (2026-12-04): «Случайный герой» собирал только
     первый уровень, и в кампании 7-го уровня герой оставался на 1-м. Теперь
     после импорта он доводится до стартового уровня случайными выборами —
     пока игрок не начал собирать класс руками. */
  const [randomAdvancement, setRandomAdvancement] = useState(false)
  const advancesRandomly = !selectedPilotBuild && randomAdvancement && startLevel > 1 && Boolean(onAdvanceRandomHero)
  // Нетронутый мастер черновиком не считается: запись стирается, и следующее
  // открытие начинается с чистого листа, как и раньше.
  useEffect(() => {
    if (!draftKey) return
    if (step === 'class' && furthestStep === 'class' && JSON.stringify(draft) === pristineDraft) clearCreationDraft(draftStorage, draftKey)
    else writeCreationDraft(draftStorage, draftKey, { draft, step, furthestStep })
  }, [draft, draftKey, draftStorage, furthestStep, pristineDraft, step])
  const draftPersists = Boolean(draftKey && draftStorage)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  // `hero-slot-3` — внутренний идентификатор, игроку он ничего не говорит.
  const slotLabel = /^hero-slot-(\d+)$/.test(player.id)
    ? `№ ${player.id.replace('hero-slot-', '')}`
    : player.character || player.id
  useEffect(() => {
    // Escape в поле ввода снимает фокус, а не закрывает весь мастер.
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || busy) return
      const target = event.target
      if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement) {
        target.blur()
        return
      }
      onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [busy, onClose])
  const [spellSearch, setSpellSearch] = useState('')
  const [spellFilter, setSpellFilter] = useState('combat')
  const [profTab, setProfTab] = useState<ProficiencyTab>('skills')
  const [firstWeapon, setFirstWeapon] = useState('')
  const classOption = catalog.classes.find((entry) => entry.id === draft.classId) ?? catalog.classes[0]
  const speciesOption = catalog.ability_policy.species_options.find((entry) => entry.id === draft.speciesOptionId)
  // Записанные варианты ранней редакции по-прежнему открываются из черновика.
  const currentSpecies = useMemo(() => catalog.ability_policy.species_options.filter(
    (option) => option.id !== 'custom' && !catalog.ability_policy.legacy_species_ids?.includes(option.id),
  ), [catalog])
  const raceChoices = useMemo(() => raceChoicesFor(currentSpecies), [currentSpecies])
  const [raceQuery, setRaceQuery] = useState('')
  const raceTerm = raceQuery.toLocaleLowerCase('ru').replaceAll('ё', 'е').trim()
  const speciesBook = (option: SpeciesOption) => option.source_book ?? (catalog.ruleset_id === 'dnd_5e_2014' ? 'Player’s Handbook 2014' : '')
  const matchingRaces = raceChoices.filter(({ label, option, subraces }) =>
    [label, option.label, option.id, speciesBook(option), ...subraces.map((subrace) => subrace.label)]
      .some((value) => value?.toLocaleLowerCase('ru').replaceAll('ё', 'е').includes(raceTerm)))
  const selectedRaceId = String(speciesOption?.race_id ?? speciesOption?.id ?? '')
  // Старый сервер не принимает новый формат. Его каталог оставляет прежний маршрут мастера.
  const appearanceEnabled = catalog.appearanceVersion === 1
  const looks = useMemo(() => appearanceEnabled ? appearanceChoices(draft.speciesOptionId) : undefined,
    [appearanceEnabled, draft.speciesOptionId])
  const savedLook = draft.looks[draft.speciesOptionId]
  const look = looks && (validAppearance(savedLook, looks) ? savedLook : looks.presets[0].look)
  const selectedRaceChoice = raceChoices.find((choice) => choice.subraces.length > 0
    ? choice.raceId === selectedRaceId
    : choice.option.id === speciesOption?.id)
  const subraceOptions = selectedRaceChoice?.subraces ?? []
  // Подраса выбирается сама (первая), а панель подрас стоит под сеткой рас и
  // при 1280×720 уходит за край: после щелчка по расе её прокручиваем в вид.
  const subracesRef = useRef<HTMLElement>(null)
  const [subraceReveal, setSubraceReveal] = useState(0)
  useEffect(() => {
    if (!subraceReveal) return
    const reduced = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
    subracesRef.current?.scrollIntoView({ block: 'nearest', behavior: reduced ? 'auto' : 'smooth' })
  }, [subraceReveal])
  const abilityRoll = player.characterCreationRolls?.abilities
  const abilityRollCount = abilityRoll?.scores.length ?? 0
  const abilityRollComplete = abilityRollCount === abilityIds.length
  const wealthRoll = player.characterCreationRolls?.wealth
  /* Богатство бросается один раз и за конкретный класс. После смены класса
     кнопки броска уже нет, а мастер требовал «бросок выбранного класса» —
     тупик без подсказки. Теперь он называет оба выхода. */
  const wealthRollForOtherClass = Boolean(wealthRoll && wealthRoll.class_id !== draft.classId)
  const wealthRollClassLabel = catalog.classes.find((entry) => entry.id === wealthRoll?.class_id)?.label ?? wealthRoll?.class_id ?? ''
  const wealthRollMismatchMessage = `Стартовое богатство уже брошено за класс «${wealthRollClassLabel}», повторно его не бросают. Верните этот класс или возьмите наборы класса и предыстории.`
  /* Плейтест 2026-10-04, стартовое богатство: при остатке 85 зм кираса за
     400 зм ложилась в корзину, и мастер писал «осталось -315 зм», будто покупка
     состоялась. Покупка сверх остатка теперь не добавляется, а кнопка называет
     точную нехватку. Серверный `PURCHASES_OVER_BUDGET` и `validateStep` ниже
     остаются последней защитой. */
  const purchaseBudget = startingPurchaseBudget({ budgetGp: wealthRoll?.total_gp, purchases: draft.purchases, items: catalog.starting_wealth?.items ?? [] })
  const purchaseTotal = purchaseBudget.spentCp
  const purchaseCandidatePriceCp = catalog.starting_wealth?.items.find((entry) => entry.id === draft.purchaseId)?.price_cp ?? 0
  const purchaseShortfall = draft.purchaseId ? purchaseShortfallCp({ remainingCp: purchaseBudget.remainingCp, priceCp: purchaseCandidatePriceCp, quantity: draft.purchaseQuantity }) : 0
  const abilityValues = draft.abilityMethod === 'rolled' ? abilityRoll?.scores ?? [] : catalog.ability_policy.standard_array
  const abilityChoices = draft.abilityMethod === 'point_buy' ? [8, 9, 10, 11, 12, 13, 14, 15] : [...new Set(abilityValues)].sort((a, b) => b - a)
  const pointBuyCosts = catalog.point_buy?.costs ?? {}
  const pointBuyBudget = catalog.point_buy?.budget ?? 27
  const pointBuySpent = pointBuySpentFor(draft.abilities, pointBuyCosts)
  const pointBuyRemaining = pointBuyBudget - pointBuySpent
  useEffect(() => {
    if (draft.abilityMethod === 'rolled' && abilityRoll?.scores.length === abilityIds.length) {
      // Уже расставленные значения этого броска не трогаем: эффект срабатывает
      // и при открытии мастера, и восстановленная из черновика расстановка
      // прежде сбрасывалась в порядок бросков.
      setDraft((current) => isRolledAssignment(current.abilities, abilityRoll.scores)
        ? current
        : { ...current, abilities: Object.fromEntries(abilityIds.map((id, index) => [id, abilityRoll.scores[index]])) as CharacterAbilityScores })
    }
  }, [draft.abilityMethod, abilityRoll?.id, abilityRoll?.scores.length])
  const skillRule = classOption?.class_skills
  const featureGroups = classOption?.feature_choice_groups ?? []
  const spellRules = classOption?.spell_selection
  // В PHB можно вписать в лист и справочное заклинание. Мастер отдельно
  // отмечает, какие карточки доступны для применения в бою.
  const selectable = (spell: { mechanics_support?: MechanicsSupport | null }) => Boolean(catalog.phb) || !mechanicsSupportPresentation(spell.mechanics_support ?? undefined).blocked
  const magicSubclass = catalog.phb?.classes.find((entry) => entry.id === draft.classId)?.subclass_options?.find((entry) => entry.label === draft.subclass || entry.id === draft.subclass)
  const genieSpell = magicSubclass?.genie_spells?.[String(draft.phb.classChoices.genie_kind)]
  const expandedSpells = [...(magicSubclass?.expanded_spell_list?.[1] ?? []), ...(genieSpell ? [genieSpell] : [])]
  const canonicalSpellId = (id: string) => id === 'tashas_hideous_laughter' ? 'tasha-s-hideous-laughter' : id.replaceAll('_', '-')
  const domainSpellIds = (magicSubclass?.domain_spells?.[1] ?? []).map(canonicalSpellId)
  const domainCantrip = magicSubclass?.id === 'light' ? 'light'
    : magicSubclass?.id === 'nature' ? canonicalSpellId(String(draft.phb.classChoices.nature_cantrip ?? '')) : ''
  const cantrips = spellRules?.spells.filter((spell) => spell.level === 0 && spell.id !== domainCantrip && selectable(spell)) ?? []
  const leveledSpells = [...(spellRules?.spells.filter((spell) => spell.level === 1 && !domainSpellIds.includes(spell.id) && selectable(spell)) ?? []),
    ...(catalog.phb?.spells ?? []).filter((spell) => expandedSpells.map(canonicalSpellId).includes(spell.id) && !spellRules?.spells.some((base) => base.id === spell.id)).map((spell) => ({
      id: spell.id, name: spell.name ?? spell.id, level: spell.level, description: String(spell.description ?? ''), casting_time: String(spell.casting_time ?? ''), range_text: String(spell.range_text ?? ''), mechanics_support: spell.mechanics_support as MechanicsSupport,
    })),
  ]
  // Поиск по названию и описанию: у полного класса список 1 круга уходит за
  // экран, и найти нужное заклинание глазами было нельзя. Фильтр действует
  // только на показ — лимиты и счётчики выше считаются по полному списку,
  // иначе запрос молча менял бы условие «выберите 3 заговора». Уже выбранные
  // карточки остаются видимыми при любом запросе.
  const spellQuery = spellSearch.trim().toLocaleLowerCase('ru')
  const matchesQuery = (spell: { id: string; name: string; description?: string }) => !spellQuery
    || draft.preparedSpellIds.includes(spell.id)
    || draft.knownSpellIds.includes(spell.id)
    || `${spell.name} ${spell.description ?? ''}`.toLocaleLowerCase('ru').includes(spellQuery)
  // Смена домена, покровителя или дара может сделать прежний выбор
  // недоступным. Остальные решения сохраняем, в том числе в черновике.
  useEffect(() => {
    if (!catalog.phb || !['cleric', 'warlock'].includes(draft.classId)) return
    const available = new Set([...cantrips, ...leveledSpells].map((spell) => spell.id))
    setDraft((current) => {
      if (current.classId !== draft.classId || current.subclass !== draft.subclass || current.phb !== draft.phb) return current
      const knownSpellIds = current.knownSpellIds.filter((id) => available.has(id))
      const preparedSpellIds = current.preparedSpellIds.filter((id) => available.has(id))
      return knownSpellIds.length === current.knownSpellIds.length && preparedSpellIds.length === current.preparedSpellIds.length
        ? current : { ...current, knownSpellIds, preparedSpellIds }
    })
  }, [catalog, draft.classId, draft.subclass, draft.phb])
  const visibleCantrips = cantrips.filter(matchesQuery)
  const visibleLeveledSpells = leveledSpells.filter(matchesQuery)
  const selectedCantrips = cantrips.filter((spell) => draft.knownSpellIds.includes(spell.id)).length
  const selectedKnownSpells = leveledSpells.filter((spell) => draft.knownSpellIds.includes(spell.id)).length
  const selectedSpecies = speciesOption?.id === 'custom' ? draft.customSpecies.trim() : speciesOption?.label ?? ''
  const cantripLimit = Math.min(spellRules?.cantrips ?? 0, cantrips.length)
  const knownLimit = Math.min(spellRules?.spellsKnown ?? 0, leveledSpells.length)
  const bookLimit = Math.min(spellRules?.spellbookMinimum ?? 0, leveledSpells.length)

  /* §4.4 UI-5: шаг магии есть, только если классу на 1 уровне есть что
     выбрать. Паладин и следопыт приходят с нулевым spell_selection. В
     навигации пропущенный шаг виден прочерком, «Дальше» и «Назад» его минуют. */
  const magicAvailable = magicStepAvailable({ cantripLimit, leveledSpellCount: leveledSpells.length })
  const milestones = classMilestones(draft.classId, classOption?.subclass_level, catalog.ruleset_id)
  const skippedMagic = selectedPilotBuild ? selectedPilotBuild.class === 'paladin' ? 'после создания' : 'в готовом листе нет' : milestones.magic
  const allSteps = useMemo<Array<{ id: CreationStepId; title: string; description: string }>>(() => {
    const base = [
      { id: 'class' as const, title: 'Класс', description: 'Двенадцать классов на выбор' },
      { id: 'race' as const, title: 'Раса', description: 'Основной вид героя' },
      ...(appearanceEnabled ? [{ id: 'appearance' as const, title: 'Внешность', description: 'Облик и рост' }] : []),
      { id: 'background' as const, title: 'Предыстория', description: 'Опыт до приключения' },
      { id: 'abilities' as const, title: 'Характеристики', description: draft.abilityMethod === 'rolled' ? `Броски 4к6 · ${abilityRollCount}/6` : draft.abilityMethod === 'point_buy' ? 'Покупка за 27 очков' : 'Стандартный массив' },
      { id: 'proficiencies' as const, title: 'Владения', description: 'Навыки и расовые выборы' },
      { id: 'equipment' as const, title: 'Снаряжение', description: 'Стартовый комплект' },
      { id: 'magic' as const, title: 'Магия', description: 'Заговоры и 1 круг' },
      { id: 'identity' as const, title: 'Итог', description: 'Имя и проверка' },
    ]
    return base
  }, [abilityRollCount, draft.abilityMethod, appearanceEnabled])
  const steps = useMemo(() => magicAvailable ? allSteps : allSteps.filter((entry) => entry.id !== 'magic'), [allSteps, magicAvailable])
  const currentStep = step === 'appearance' && !look ? 'race' : step
  useEffect(() => {
    if (currentStep !== 'class') setShowBranches(false)
    const main = mainRef.current
    main?.scrollTo({ top: 0 })
    main?.parentElement?.scrollTo({ top: 0 })
    main?.parentElement?.querySelector('.hw-aside')?.scrollTo({ top: 0 })
    main?.closest('.hero-wizard')?.querySelector('.hw-step.current')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [currentStep, profTab, showBranches])
  // Вкладка владений — состояние экрана, не черновика: на шаг входят с навыков.
  useEffect(() => { setProfTab('skills') }, [currentStep])
  const currentStepIndex = Math.max(0, steps.findIndex((entry) => entry.id === currentStep))
  // Дальний шаг «магия» у класса без магии — значит, пройдено и снаряжение.
  const furthestAvailable = furthestStep === 'appearance' && !look ? 'race' : furthestStep
  const furthestStepIndex = Math.max(0, steps.findIndex((entry) => entry.id === (furthestAvailable === 'magic' && !magicAvailable ? 'identity' : furthestAvailable)))
  useEffect(() => { if (step === 'appearance' && !look) setStep('race') }, [step, look])
  useEffect(() => { if (step === 'magic' && !magicAvailable) setStep('identity') }, [step, magicAvailable])

  const patch = <K extends keyof CreationDraft>(key: K, value: CreationDraft[K]) => {
    setDraft((current) => ({ ...current, [key]: value }))
    setError('')
  }

  const applyPilotBuild = (recipe: AstohanPilotBuild) => {
    const species = catalog.ability_policy.species_options.find((entry) => entry.id === recipe.species)
    const background = catalog.backgrounds?.options.find((entry) => entry.id === recipe.background)
    const backgroundEquipment = catalog.starter_equipment?.backgrounds?.find((entry) => entry.background_id === recipe.background)
    const classEntry = catalog.classes.find((entry) => entry.id === recipe.class)
    const pilotChoices = pilotCreationChoicesFor(catalog, recipe)
    const recipeStarter = recipe.starter_equipment as unknown as Record<string, string>
    const starterEquipmentChoices = Object.fromEntries((classEntry?.starter_equipment?.choice_groups ?? []).map((group) => [group.id, [recipeStarter[group.id]].filter(Boolean)]))
    const backgroundEquipmentChoices = defaultChoiceRecord(backgroundEquipment?.choice_groups)
    setDraft((current) => ({
      ...current,
      abilityMethod: 'standard_array',
      equipmentMode: 'standard',
      purchases: [],
      classId: recipe.class,
      subclass: '',
      speciesOptionId: recipe.species,
      speciesBonusAbilities: [],
      speciesChoices: defaultChoiceRecord(species?.choice_groups),
      background: background?.name ?? '',
      backgroundId: recipe.background,
      backgroundAbilityMode: catalog.backgrounds?.ability_modes?.[0]?.id ?? 'none',
      backgroundAbilities: [],
      backgroundTools: pilotChoices.backgroundTools,
      backgroundLanguages: pilotChoices.backgroundLanguages,
      backgroundReplacementSkills: pilotChoices.backgroundReplacementSkills,
      backgroundEquipmentChoices,
      backgroundReplacementTools: pilotChoices.backgroundReplacementTools,
      abilities: recommendedStandardArray(recipe.class, catalog.ability_policy.standard_array),
      classSkillIds: [...recipe.class_skills],
      selectedFeatureIds: recipe.class === 'fighter' ? [...recipe.features] : [],
      starterEquipmentChoices,
      knownSpellIds: [],
      preparedSpellIds: [],
      phb: { schema_version: 1, classChoices: pilotChoices.classChoices },
      character: /^Место героя \d+$/u.test(String(current.character ?? '').trim()) ? '' : current.character || '',
    }))
    setSelectedPilotBuild(recipe)
    setRandomAdvancement(false)
    setStep('identity')
    setFurthestStep('identity')
    setError('')
  }

  const backgroundOptions = catalog.backgrounds?.options ?? []
  const abilityModes = catalog.backgrounds?.ability_modes ?? []
  const bonusSource = catalog.ability_policy.bonus_source
  const baseBackground = backgroundOptions.find((option) => option.id === draft.backgroundId) ?? null
  const selectedBackground = baseBackground && draft.customBackground ? {
    ...baseBackground, name: draft.customBackgroundName || 'Своя предыстория', skillProficiencies: draft.customBackgroundSkills,
    toolProficiencies: [], toolChoice: { group: 'custom', count: draft.customToolCount, options: catalog.backgrounds?.customization?.tool_options ?? [] },
    languageChoiceCount: 2 - draft.customToolCount,
    feature: backgroundOptions.find((entry) => entry.id === draft.customFeatureBackground)?.feature,
  } : baseBackground
  const speciesBonusProfile = catalog.ability_policy.origin_bonus_profiles.find((profile) => profile.id === speciesOption?.bonus_profile_id)
  const speciesChoiceGroups = speciesOption?.choice_groups ?? []
  const speciesLanguages = new Set([
    ...(speciesOption?.languages ?? []),
    ...speciesChoiceGroups.filter((group) => group.kind === 'language').flatMap((group) => draft.speciesChoices[group.id] ?? []),
  ])
  const allSkills = [...new Map(catalog.classes.flatMap((entry) => entry.class_skills?.options ?? []).map((skill) => [skill.id, skill])).values()]
  const speciesFixedSkills = Array.isArray(speciesOption?.mechanics?.skill_proficiencies) ? speciesOption.mechanics.skill_proficiencies.map(String) : []
  const grantedSkills = [
    ...draft.classSkillIds, ...speciesFixedSkills,
    ...chosenSpeciesSkills(speciesChoiceGroups, draft.speciesChoices),
    ...(selectedBackground?.skillProficiencies ?? []),
    ...(Array.isArray(draft.phb.classChoices.knowledge_skills) ? draft.phb.classChoices.knowledge_skills.map(String) : []),
    ...(draft.phb.classChoices.nature_skill ? [String(draft.phb.classChoices.nature_skill)] : []),
    ...(draft.phb.feat?.id === 'skilled' && Array.isArray(draft.phb.feat.choices.skills) ? draft.phb.feat.choices.skills.map(String) : []),
  ].map((id) => id.replaceAll('-', '_'))
  const knownSkills = new Set(grantedSkills)
  const replacementCount = catalog.ruleset_id === 'dnd_5e_2014' ? grantedSkills.length - knownSkills.size : 0
  const replacementSkills = draft.backgroundReplacementSkills.filter((id) => !knownSkills.has(id)).slice(0, replacementCount)
  const duplicateBackgroundLanguage = draft.backgroundLanguages.some((id) => speciesLanguages.has(id))
  const phbClass = catalog.phb?.classes.find((entry) => entry.id === draft.classId)
  const arrayStrings = (value: unknown): string[] => Array.isArray(value) ? value.map(String) : []
  const toolKey = (id: string) => ({ dragonchess_set: 'dragonchess', three_dragon_ante_set: 'three_dragon_ante', playing_card_set: 'playing_cards', land_vehicles: 'vehicles_land', water_vehicles: 'vehicles_water' } as Record<string, string>)[id] ?? id
  const grantedTools = [
    ...arrayStrings(speciesOption?.mechanics?.tool_proficiencies),
    ...speciesChoiceGroups.filter((group) => group.kind === 'tool').flatMap((group) => draft.speciesChoices[group.id] ?? []),
    ...(selectedBackground?.toolProficiencies ?? []).map((entry) => entry.id), ...draft.backgroundTools,
    ...(phbClass?.tool_proficiencies ?? []), ...arrayStrings(draft.phb.classChoices.instruments),
    ...(draft.phb.classChoices.tool_or_instrument && typeof draft.phb.classChoices.tool_or_instrument === 'object' ? [String((draft.phb.classChoices.tool_or_instrument as { id: string }).id)] : []),
    ...(draft.phb.feat?.id === 'skilled' ? arrayStrings(draft.phb.feat.choices.tools) : []),
  ].map(toolKey)
  const knownTools = new Set(grantedTools)
  const replacementToolCount = catalog.phb ? grantedTools.length - knownTools.size : 0
  const replacementTools = draft.backgroundReplacementTools.filter((id) => !knownTools.has(id)).slice(0, replacementToolCount)
  const speciesChoicesReady = speciesChoiceGroups.every((group) => (draft.speciesChoices[group.id] ?? []).length === group.count)
  const speciesSplit = speciesBonusProfile?.alternate_bonuses
  const speciesAmounts = speciesSplit && (draft.splitSpeciesBonus ? speciesSplit : speciesBonusProfile.bonuses)
  const speciesChoiceCount = speciesAmounts?.length ?? speciesBonusProfile?.choice_count ?? 0
  const speciesChoiceAmount = (index: number) => speciesAmounts?.[index] ?? speciesBonusProfile?.choice_amount ?? 0
  const speciesChoiceOptions = abilityIds.filter((ability) => !(speciesBonusProfile?.excluded_choices ?? []).includes(ability))
  const originIncreases = abilityModes.find((mode) => mode.id === draft.backgroundAbilityMode)?.increases ?? []
  const originBonusReady = bonusSource === 'species'
    ? Boolean(speciesOption && speciesBonusProfile) && draft.speciesBonusAbilities.length === speciesChoiceCount
    : Boolean(selectedBackground) && draft.backgroundAbilities.length === originIncreases.length
  const toolChoiceCount = selectedBackground?.toolChoice?.count ?? 0
  const languageChoiceCount = selectedBackground?.languageChoiceCount ?? 0
  const backgroundChoicesReady = Boolean(selectedBackground)
    && draft.backgroundTools.length === toolChoiceCount
    && draft.backgroundLanguages.length === languageChoiceCount
  const starterProfile = classOption?.starter_equipment ?? null
  const starterGroups = starterProfile?.choice_groups ?? []
  const starterChoicesReady = starterGroups.every((group) => (draft.starterEquipmentChoices[group.id] ?? []).length === group.count)
  const skillNameFor = (id: string) => SKILL_LABELS[String(id)] ?? String(id)
  const originBonuses = zeroScores()
  if (bonusSource === 'species') {
    for (const ability of abilityIds) originBonuses[ability] = speciesBonusProfile?.fixed_bonuses?.[ability] ?? 0
    draft.speciesBonusAbilities.forEach((ability, index) => {
      originBonuses[ability as keyof CharacterAbilityScores] += speciesChoiceAmount(index)
    })
  } else {
    draft.backgroundAbilities.forEach((ability, index) => {
      originBonuses[ability as keyof CharacterAbilityScores] = originIncreases[index] ?? 0
    })
  }
  const preFeatAbilities = Object.fromEntries(abilityIds.map((ability) => [ability, Math.max(1, draft.abilities[ability] + originBonuses[ability])])) as CharacterAbilityScores
  const phbSubclass = phbClass?.subclass_options?.find((entry) => entry.id === draft.subclass || entry.label === draft.subclass || entry.aliases?.includes(draft.subclass))
  const originLanguages = [...speciesLanguages, ...draft.backgroundLanguages]
  const enemy = draft.phb.classChoices.favored_enemy as { language?: string } | undefined
  const featContext = {
    abilities: preFeatAbilities, armor: [...(phbClass?.armor_proficiencies ?? []), ...(phbSubclass?.additional_armor_proficiencies ?? [])],
    weapons: [...(phbClass?.weapon_proficiencies ?? []), ...(phbSubclass?.additional_weapon_proficiencies ?? [])],
    skills: [...knownSkills, ...replacementSkills], tools: [...knownTools, ...replacementTools], languages: [...originLanguages, ...arrayStrings(draft.phb.classChoices.knowledge_languages), ...(enemy?.language ? [enemy.language] : [])],
    canCastSpells: ['bard', 'cleric', 'druid', 'sorcerer', 'warlock', 'wizard'].includes(draft.classId),
  }
  const featPreview = speciesOption?.id === 'human-variant' && draft.phb.feat ? resolveCharacterCreationFeat(draft.phb.feat.id, draft.phb.feat.choices, featContext) : null
  const featBonuses = featPreview?.ok ? featPreview.benefits?.ability_increases ?? {} : {}
  const originBonusFor = (ability: string) => (originBonuses[ability as keyof CharacterAbilityScores] ?? 0) + (featBonuses[ability] ?? 0)
  const castingAbility = spellRules?.spellcastingAbility
  // Итог с прибавками происхождения и черты, не выше 20 — как в документе импорта.
  const finalAbilities = Object.fromEntries(abilityIds.map((ability) => [ability, draft.abilities[ability] ? Math.min(20, draft.abilities[ability] + originBonusFor(ability)) : 0])) as CharacterAbilityScores
  /** Характеристики, на которые класс опирается: подсвечиваются на шаге. */
  const classKeyAbilities = (RECOMMENDED_ABILITY_ORDER[draft.classId] ?? []).slice(0, 2)
  const preparedLimit = Math.min(leveledSpells.length, castingAbility && (spellRules.mode === 'prepared' || spellRules.mode === 'spellbook')
    ? Math.max(1, 1 + abilityModifier(draft.abilities[castingAbility] + originBonusFor(castingAbility))) : 0)
  const styleIds: Record<string, string> = { 'fighting-style-defense': 'defense', 'fighting-style-dueling': 'dueling', 'fighting-style-great-weapon': 'great_weapon_fighting', 'fighting-style-protection': 'protection', 'fighting-style-two-weapon': 'two_weapon_fighting', 'fighting-style-archery': 'archery' }
  const classPreview = catalog.phb ? validateClassChoices(draft.classId, {
    ...draft.phb.classChoices, skills: draft.classSkillIds, ...(draft.subclass ? { subclass: draft.subclass } : {}),
    ...(draft.classId === 'fighter' ? { fighting_style: styleIds[draft.selectedFeatureIds[0]] } : {}),
  }, { known_languages: originLanguages, skill_proficiencies: [...knownSkills, ...replacementSkills], tool_proficiencies: [...knownTools, ...replacementTools] }) : null
  /* Прибавки к хитам и инициативе — те же, что видит лист после импорта:
     вид (дварф холмов), черта (Крепкий, Бдительный) и выбор класса (родословная
     драконьей крови). Сверка — тест «бонусы навыков … совпадают с листом». */
  const featSavingThrows: string[] = featPreview?.ok ? featPreview.benefits?.saving_throw_proficiencies ?? [] : []
  const hitPointBonus = Number(speciesOption?.mechanics?.extra_hit_points_per_level ?? 0)
    + Number(featPreview?.ok ? featPreview.benefits?.hit_point_maximum_bonus_per_level ?? 0 : 0)
    + Number(classPreview?.ok ? classPreview.benefits?.max_hit_points_bonus_per_class_level ?? 0 : 0)
  const initiativeBonus = Number(featPreview?.ok ? featPreview.benefits?.initiative_bonus ?? 0 : 0)
  const levelOnePreview = abilityPreview({
    abilities: finalAbilities, hitDie: classOption?.hit_die ?? null, savingThrows: [...new Set([...(classOption?.saving_throws ?? []), ...featSavingThrows])],
    hitPointBonus, initiativeBonus,
    spellcastingAbility: castingAbility ?? null, primaryAbility: PRIMARY_ABILITY[draft.classId] ?? null,
  })
  /* Бонусы навыков и пассивное восприятие — по тем же источникам, что лист
     после импорта (сверка — тест «бонусы навыков … совпадают с листом»). */
  const skillSources = creationSkillSources({
    classSkillIds: draft.classSkillIds, species: speciesOption ?? null, speciesChoices: draft.speciesChoices,
    backgroundSkillIds: selectedBackground?.skillProficiencies ?? [], replacementSkillIds: replacementSkills,
    classChoices: draft.phb.classChoices, feat: speciesOption?.id === 'human-variant' ? draft.phb.feat ?? null : null,
  })
  const skillPreview = skillBonusPreview({
    abilities: finalAbilities, skills: allSkills, sources: skillSources,
    expertise: classPreview?.ok ? classPreview.benefits?.expertise ?? [] : [],
    passivePerceptionBonus: featPreview?.ok ? featPreview.benefits?.passive_skill_bonuses?.perception ?? 0 : 0,
  })

  /**
   * §4.3 UI-5: навык класса, который уже дают раса или предыстория, выбор не
   * тратит. Снимается только здесь, в обработчиках смены расы, её выборов и
   * предыстории, — не эффектом и не при восстановлении черновика.
   */
  const stripRepeatedClassSkills = (next: CreationDraft): CreationDraft => {
    const species = catalog.ability_policy.species_options.find((entry) => entry.id === next.speciesOptionId)
    const background = backgroundOptions.find((entry) => entry.id === next.backgroundId)
    const granted = [
      ...arrayStrings(species?.mechanics?.skill_proficiencies),
      ...chosenSpeciesSkills(species?.choice_groups, next.speciesChoices),
      ...(next.customBackground ? next.customBackgroundSkills : background?.skillProficiencies ?? []),
    ]
    const classSkillIds = dropDuplicateClassSkills(next.classSkillIds, granted)
    return classSkillIds.length === next.classSkillIds.length ? next : { ...next, classSkillIds }
  }

  const selectSpecies = (option: SpeciesOption) => {
    if (option.id === draft.speciesOptionId) return
    const profile = profileFor(option)
    const excluded = new Set(profile?.excluded_choices ?? [])
    const choices = abilityIds.filter((ability) => !excluded.has(ability)).slice(0, profile?.choice_count ?? 0)
    setDraft((current) => stripRepeatedClassSkills({
      ...current,
      speciesOptionId: option.id,
      splitSpeciesBonus: false,
      phb: option.id === 'human-variant'
        ? { schema_version: 1, classChoices: current.phb.classChoices, ...(current.phb.feat ? { feat: current.phb.feat } : {}) }
        : { schema_version: 1, classChoices: current.phb.classChoices },
      customSpecies: '',
      speciesBonusAbilities: choices,
      speciesChoices: defaultChoiceRecord(option.choice_groups),
      backgroundLanguages: current.backgroundLanguages.filter((id) => !(option.languages ?? []).includes(id)),
      backgroundReplacementSkills: [],
    }))
    setError('')
  }

  const selectRaceChoice = (choice: RaceChoice) => {
    const selectedSubrace = choice.subraces.find((option) => option.id === draft.speciesOptionId)
    selectSpecies(selectedSubrace ?? choice.option)
    if (choice.subraces.length > 0) setSubraceReveal((count) => count + 1)
  }

  const backgroundEquipmentGroupsOf = (backgroundId: string | undefined) => catalog.starter_equipment?.backgrounds?.find((entry) => entry.background_id === backgroundId)?.choice_groups

  const selectBackground = (option: (typeof backgroundOptions)[number]) => {
    const defaultTools = (option.toolChoice?.options ?? []).slice(0, option.toolChoice?.count ?? 0).map((entry) => entry.id)
    const equipmentGroups = backgroundEquipmentGroupsOf(option.id)
    setDraft((current) => stripRepeatedClassSkills({
      ...current,
      backgroundId: option.id,
      customBackground: false,
      backgroundEquipmentChoices: alignBackgroundEquipmentWithTools(equipmentGroups, defaultChoiceRecord(equipmentGroups), [], defaultTools),
      background: option.name,
      // Раскладка по умолчанию — +2 первой из предложенных и +1 второй; её
      // можно переставить, но валидный выбор есть сразу.
      backgroundAbilityMode: 'two_one',
      backgroundAbilities: option.abilityOptions.slice(0, 2),
      backgroundTools: defaultTools,
      backgroundLanguages: (catalog.backgrounds?.language_options ?? []).filter((entry) => !speciesLanguages.has(entry.id)).slice(0, option.languageChoiceCount ?? 0).map((entry) => entry.id),
      backgroundReplacementSkills: [],
    }))
    setError('')
  }

  const setAbilityMode = (mode: string) => {
    const size = abilityModes.find((entry) => entry.id === mode)?.increases.length ?? 2
    setDraft((current) => ({
      ...current,
      backgroundAbilityMode: mode,
      backgroundAbilities: current.backgroundAbilities.slice(0, size),
    }))
    setError('')
  }

  /** Порядок нажатия задаёт, какая характеристика получит большую прибавку. */
  const toggleOriginAbility = (ability: string) => {
    setDraft((current) => {
      const size = abilityModes.find((entry) => entry.id === current.backgroundAbilityMode)?.increases.length ?? 2
      const already = current.backgroundAbilities.includes(ability)
      const next = already
        ? current.backgroundAbilities.filter((entry) => entry !== ability)
        : [...current.backgroundAbilities, ability].slice(-size)
      return { ...current, backgroundAbilities: next }
    })
    setError('')
  }

  const toggleSpeciesAbility = (ability: string) => {
    setDraft((current) => {
      const already = current.speciesBonusAbilities.includes(ability)
      const next = already
        ? current.speciesBonusAbilities.filter((entry) => entry !== ability)
        : [...current.speciesBonusAbilities, ability].slice(-speciesChoiceCount)
      return { ...current, speciesBonusAbilities: next }
    })
    setError('')
  }

  const toggleBackgroundChoice = (field: 'backgroundTools' | 'backgroundLanguages', id: string, maximum: number) => {
    setDraft((current) => {
      const selected = current[field]
      const next = selected.includes(id) ? selected.filter((entry) => entry !== id) : [...selected, id].slice(-maximum)
      if (field !== 'backgroundTools') return { ...current, [field]: next }
      const backgroundEquipmentChoices = alignBackgroundEquipmentWithTools(backgroundEquipmentGroupsOf(current.backgroundId), current.backgroundEquipmentChoices, selected, next)
      return { ...current, backgroundTools: next, backgroundEquipmentChoices }
    })
    setError('')
  }

  const toggleCatalogChoice = (
    field: 'speciesChoices' | 'starterEquipmentChoices',
    groupId: string,
    id: string,
    maximum: number,
  ) => {
    setDraft((current) => {
      const selected = current[field][groupId] ?? []
      const next = selected.includes(id)
        ? selected.filter((entry) => entry !== id)
        : [...selected, id].slice(-maximum)
      const updated = { ...current, [field]: { ...current[field], [groupId]: next } }
      return field === 'speciesChoices' ? stripRepeatedClassSkills(updated) : updated
    })
    setError('')
  }

  /**
   * Готовый герой одним нажатием. Собирается по тем же правилам каталога, что
   * и ручной путь: число классовых навыков, полнота групп умений и лимиты
   * заговоров и заклинаний берутся из `catalog`, поэтому результат проходит
   * `validateStep` на каждом шаге и его можно отправлять сразу.
   */
  const rollRandomHero = () => {
    const pick = <T,>(list: readonly T[]): T | undefined => (list.length ? list[Math.floor(Math.random() * list.length)] : undefined)
    const pickMany = <T,>(list: readonly T[], count: number): T[] => {
      const pool = [...list]
      const taken: T[] = []
      while (taken.length < count && pool.length) taken.push(pool.splice(Math.floor(Math.random() * pool.length), 1)[0])
      return taken
    }
    const rolledBackground = pick(backgroundOptions)
    const entry = pick(catalog.classes)
    if (!entry) return
    // Авторский вид требует ручного названия — случайному герою он не подходит.
    const species = pick(currentSpecies)
      ?? catalog.ability_policy.species_options[0]
    const rolledChoices = appearanceEnabled && species && appearanceChoices(species.id)
    const rolledLook = rolledChoices && randomAppearance(rolledChoices)
    const rolledSpeciesProfile = catalog.ability_policy.origin_bonus_profiles.find((profile) => profile.id === species?.bonus_profile_id)
    const rolledSpeciesAbilities = pickMany(
      abilityIds.filter((ability) => !(rolledSpeciesProfile?.excluded_choices ?? []).includes(ability)),
      rolledSpeciesProfile?.choice_count ?? 0,
    )
    // Лучшее значение уходит в ведущую характеристику класса, второе — в
    // Телосложение: случайная раскладка регулярно давала мага с Силой 15.
    const primary = PRIMARY_ABILITY[entry.id] ?? 'str'
    const rest = pickMany(abilityIds.filter((ability) => ability !== primary && ability !== 'con'), 4)
    const order = [primary, 'con' as const, ...rest]
    const scores = [...catalog.ability_policy.standard_array].sort((left, right) => right - left)
    const abilities = { ...draft.abilities }
    order.forEach((ability, index) => { abilities[ability] = scores[index] ?? scores[scores.length - 1] })

    // §4.3: навык, который уже дают раса или предыстория, классовый выбор не тратит.
    const rolledSpeciesChoices = defaultChoiceRecord(species?.choice_groups)
    const rolledElsewhere = new Set([
      ...arrayStrings(species?.mechanics?.skill_proficiencies),
      ...chosenSpeciesSkills(species?.choice_groups, rolledSpeciesChoices),
      ...(rolledBackground?.skillProficiencies ?? []),
    ].map((id) => id.replaceAll('-', '_')))
    const rolledSkills = pickMany((entry.class_skills?.options ?? []).filter((skill) => !rolledElsewhere.has(skill.id.replaceAll('-', '_'))), entry.class_skills?.choice_count ?? 0)
    const rolledFeatures = (entry.feature_choice_groups ?? [])
      .flatMap((group) => pickMany(group.options, group.choiceCount))
    const rolledSubclass = entry.subclass_level === 1 ? (entry.id === 'cleric' ? 'Домен жизни' : entry.subclasses[0]?.name ?? '') : ''
    const rolledClassChoices: Record<string, unknown> = entry.id === 'bard' ? { instruments: ['lute', 'drum', 'flute'] }
      : entry.id === 'monk' ? { tool_or_instrument: { kind: 'artisan_tool', id: 'smiths_tools' } }
        : entry.id === 'rogue' ? { expertise: rolledSkills.slice(0, 2).map((skill) => skill.id) }
          : entry.id === 'ranger' ? { favored_enemy: { type: 'undead', language: null }, natural_explorer: 'forest' }
            : entry.id === 'sorcerer' ? { draconic_ancestry: 'red' } : {}
    const rolledBackgroundTools = pickMany(rolledBackground?.toolChoice?.options ?? [], rolledBackground?.toolChoice?.count ?? 0).map((tool) => tool.id)
    const rolledTools = [
      ...(catalog.phb?.classes.find((klass) => klass.id === entry.id)?.tool_proficiencies ?? []),
      ...arrayStrings(rolledClassChoices.instruments), ...(entry.id === 'monk' ? ['smiths_tools'] : []),
      ...arrayStrings(species?.mechanics?.tool_proficiencies), ...(species?.choice_groups ?? []).filter((group) => group.kind === 'tool').flatMap((group) => rolledSpeciesChoices[group.id] ?? []),
      ...(rolledBackground?.toolProficiencies ?? []).map((tool) => tool.id), ...rolledBackgroundTools,
    ].map(toolKey)
    const rolledToolSet = new Set(rolledTools)
    const rolledLanguages = new Set([...(species?.languages ?? []), ...(species?.choice_groups ?? []).filter((group) => group.kind === 'language').flatMap((group) => rolledSpeciesChoices[group.id] ?? [])])
    const rolledGrantedSkills = [
      ...rolledSkills.map((skill) => skill.id),
      ...(Array.isArray(species?.mechanics?.skill_proficiencies) ? species.mechanics.skill_proficiencies.map(String) : []),
      ...chosenSpeciesSkills(species?.choice_groups, rolledSpeciesChoices),
      ...(rolledBackground?.skillProficiencies ?? []),
    ].map((id) => id.replaceAll('-', '_'))
    const rolledKnownSkills = new Set(rolledGrantedSkills)
    const rolledSpells = entry.spell_selection
      ? (() => {
          const domain = catalog.phb?.classes.find((option) => option.id === entry.id)?.subclass_options?.find((option) => option.label === rolledSubclass)
          const granted = new Set((domain?.domain_spells?.[1] ?? []).map(canonicalSpellId))
          const usable = entry.spell_selection.spells.filter((spell) => selectable(spell) && !granted.has(spell.id))
          const zero = usable.filter((spell) => spell.level === 0)
          const first = usable.filter((spell) => spell.level === 1)
          // Три доступных воззвания усиливают «Мистический заряд». Только
          // для случайной прокачки резервируем один заговор под их условие.
          const blast = catalog.phb && entry.id === 'warlock' && startLevel >= 2
            ? zero.find((spell) => spell.id === 'eldritch-blast') : undefined
          const count = Math.min(entry.spell_selection.cantrips ?? 0, zero.length)
          const known = [
            ...(blast && count > 0 ? [blast, ...pickMany(zero.filter((spell) => spell !== blast), count - 1)] : pickMany(zero, count)),
            ...pickMany(first, Math.min(
              entry.spell_selection.mode === 'spellbook'
                ? entry.spell_selection.spellbookMinimum ?? 0
                : entry.spell_selection.mode === 'known'
                  ? entry.spell_selection.spellsKnown ?? 0
                  : entry.spell_selection.preparedLimit ?? 0,
              first.length,
            )),
          ]
          const prepared = entry.spell_selection.mode === 'prepared'
            ? known.filter((spell) => spell.level === 1).map((spell) => spell.id)
            : []
          return { knownSpellIds: known.filter((spell) => spell.level === 0 || entry.spell_selection?.mode !== 'prepared').map((spell) => spell.id), preparedSpellIds: prepared }
        })()
      : { knownSpellIds: [], preparedSpellIds: [] }

    setDraft((current) => ({
      ...current,
      classId: entry.id,
      abilityMethod: 'standard_array',
      subclass: rolledSubclass,
      phb: { schema_version: 1, classChoices: rolledClassChoices, ...(species?.id === 'human-variant' ? { feat: { id: 'tough', choices: {} } } : {}) },
      equipmentMode: 'standard', purchases: [], customBackground: false,
      backgroundEquipmentChoices: alignBackgroundEquipmentWithTools(
        backgroundEquipmentGroupsOf(rolledBackground?.id),
        defaultChoiceRecord(backgroundEquipmentGroupsOf(rolledBackground?.id)),
        [],
        rolledBackgroundTools,
      ),
      backgroundReplacementTools: (catalog.phb?.tools ?? []).filter((tool) => !rolledToolSet.has(tool.id)).slice(0, rolledTools.length - rolledToolSet.size).map((tool) => tool.id),
      speciesOptionId: species?.id ?? current.speciesOptionId,
      ...(species && rolledLook ? { looks: { ...current.looks, [species.id]: rolledLook } } : {}),
      speciesBonusAbilities: rolledSpeciesAbilities,
      splitSpeciesBonus: false,
      speciesChoices: rolledSpeciesChoices,
      backgroundReplacementSkills: catalog.ruleset_id === 'dnd_5e_2014'
        ? pickMany(allSkills.filter((skill) => !rolledKnownSkills.has(skill.id)), rolledGrantedSkills.length - rolledKnownSkills.size).map((skill) => skill.id)
        : [],
      customSpecies: '',
      ...(rolledBackground ? {
        backgroundId: rolledBackground.id,
        background: rolledBackground.name,
        backgroundAbilityMode: abilityModes[0]?.id ?? 'none',
        backgroundAbilities: rolledBackground.abilityOptions.slice(0, abilityModes[0]?.increases.length ?? 0),
        backgroundTools: rolledBackgroundTools,
        backgroundLanguages: pickMany((catalog.backgrounds?.language_options ?? []).filter((language) => !rolledLanguages.has(language.id)), rolledBackground.languageChoiceCount ?? 0).map((language) => language.id),
      } : { background: pick(RANDOM_BACKGROUNDS) ?? 'странник' }),
      abilities,
      starterEquipmentChoices: defaultChoiceRecord(entry.starter_equipment?.choice_groups),
      classSkillIds: rolledSkills.map((skill) => skill.id),
      selectedFeatureIds: rolledFeatures.map((option) => option.id),
      ...rolledSpells,
      character: pick(RANDOM_NAMES) ?? 'Безымянный герой',
    }))
    // Все шаги уже заполнены: открываем их в навигации и ведём к «Личности»,
    // где имя и кнопка создания, — прежде приходилось девять раз жать «Дальше».
    setStep('identity')
    setFurthestStep('identity')
    // Случайный герой заменяет готовый лист целиком, а выборы уровней после
    // первого тоже делает случайно (`advancesRandomly`).
    setSelectedPilotBuild(null)
    setRandomAdvancement(true)
    setError('')
  }

  const selectClass = (classId: string) => {
    // Класс, выбранный руками, отменяет готовый лист: иначе при создании к
    // герою применились бы подкласс, стиль боя и навыки прежнего рецепта.
    setSelectedPilotBuild(null)
    setRandomAdvancement(false)
    setDraft((current) => ({
      ...current,
      classId,
      ...(current.abilityMethod === 'standard_array' && !current.abilitiesCustomized
        ? { abilities: recommendedStandardArray(classId, catalog.ability_policy.standard_array) }
        : {}),
      phb: { ...current.phb, classChoices: {} },
      subclass: '',
      classSkillIds: [],
      selectedFeatureIds: [],
      knownSpellIds: [],
      preparedSpellIds: [],
      starterEquipmentChoices: defaultChoiceRecord(catalog.classes.find((entry) => entry.id === classId)?.starter_equipment?.choice_groups),
    }))
    setError('')
  }

  /** Шаг кнопок −/+ покупки за очки; недоступный шаг объясняет причину. */
  const stepAbility = (ability: keyof CharacterAbilityScores, delta: 1 | -1) => {
    // Причина отказа — по снимку для подписи; сам шаг и бюджет проверяются
    // заново от текущего черновика, чтобы два щелчка подряд не превысили 27.
    const step = pointBuyStep({ scores: draft.abilities, ability, delta, costs: pointBuyCosts, budget: pointBuyBudget })
    if (!step.ok) return setError(step.reason)
    setError('')
    setDraft((current) => {
      const fresh = pointBuyStep({ scores: current.abilities, ability, delta, costs: pointBuyCosts, budget: pointBuyBudget })
      return fresh.ok ? { ...current, abilitiesCustomized: true, abilities: { ...current.abilities, [ability]: fresh.score } } : current
    })
  }

  const assignAbility = (ability: keyof CharacterAbilityScores, score: number) => {
    if (draft.abilityMethod === 'rolled' && !abilityRollComplete) return
    setError('')
    setDraft((current) => {
      if (current.abilityMethod !== 'point_buy' && score !== 0) {
        if (!abilityValues.includes(score)) return current
        const holders = abilityIds.filter((candidate) => candidate !== ability && current.abilities[candidate] === score)
        // Занятое значение меняется местами с тем, у кого оно стоит: прежде
        // обмен требовал трёх шагов через «Не выбрано».
        if (holders.length >= abilityValues.filter((value) => value === score).length) {
          const holder = holders[0]
          return {
            ...current,
            abilitiesCustomized: true,
            abilities: { ...current.abilities, [ability]: score, [holder]: current.abilities[ability] },
          }
        }
      }
      return { ...current, abilitiesCustomized: true, abilities: { ...current.abilities, [ability]: score } }
    })
  }

  const toggleBounded = (values: string[], id: string, maximum: number) => {
    if (values.includes(id)) return values.filter((value) => value !== id)
    return values.length < maximum ? [...values, id] : values
  }

  /* Быстрые переключатели считают выбор от текущего черновика (setDraft с
     функцией): два щелчка в одном тике оба доходят до состояния. Снимок
     draft из замыкания нужен только для подписи отказа. */
  const toggleSkill = (id: string) => {
    if (!skillRule) return
    const limit = skillRule.choice_count
    if (toggleBounded(draft.classSkillIds, id, limit) === draft.classSkillIds) setError(`Можно выбрать ${limit} ${plural(limit, ['навык', 'навыка', 'навыков'])}.`)
    else setError('')
    setDraft((current) => {
      const next = toggleBounded(current.classSkillIds, id, limit)
      return next === current.classSkillIds ? current : { ...current, classSkillIds: next }
    })
  }

  const toggleFeature = (group: (typeof featureGroups)[number], id: string) => {
    const groupIds = new Set(group.options.map((option) => option.id))
    const pick = (ids: string[]) => {
      const selected = ids.filter((value) => groupIds.has(value))
      const next = toggleBounded(selected, id, group.choiceCount)
      return next === selected ? null : [...ids.filter((value) => !groupIds.has(value)), ...next]
    }
    if (!pick(draft.selectedFeatureIds)) setError(`${group.name}: можно выбрать ${group.choiceCount}.`)
    else setError('')
    setDraft((current) => {
      const next = pick(current.selectedFeatureIds)
      return next ? { ...current, selectedFeatureIds: next } : current
    })
  }

  const toggleSpell = (id: string, prepare = false) => {
    if (!spellRules) return
    // Ищем среди показанного: расширенный список покровителя колдуна приходит
    // из каталога PHB, а не из списка класса, и прежде щелчок по «Приказу»
    // или «Огненным ладоням» молча ничего не делал.
    const spell = [...cantrips, ...leveledSpells].find((entry) => entry.id === id)
    if (!spell) return
    if (prepare) {
      if (toggleBounded(draft.preparedSpellIds, id, preparedLimit) === draft.preparedSpellIds) setError(`Можно подготовить не больше ${preparedLimit} заклинаний.`)
      else setError('')
      setDraft((current) => {
        const next = toggleBounded(current.preparedSpellIds, id, preparedLimit)
        return next === current.preparedSpellIds ? current : { ...current, preparedSpellIds: next }
      })
      return
    }
    const category = spell.level === 0 ? cantrips : leveledSpells
    const maximum = spell.level === 0
      ? cantripLimit
      : spellRules.mode === 'known'
        ? knownLimit
        : spellRules.mode === 'spellbook'
          ? bookLimit
          : 0
    const categoryIds = new Set(category.map((entry) => entry.id))
    const pick = (ids: string[]) => {
      const selected = ids.filter((value) => categoryIds.has(value))
      const next = toggleBounded(selected, id, maximum)
      return next === selected ? null : { known: [...ids.filter((value) => !categoryIds.has(value)), ...next], dropped: !next.includes(id) }
    }
    if (!pick(draft.knownSpellIds)) setError(`Больше ${maximum} выбрать нельзя.`)
    else setError('')
    setDraft((current) => {
      const result = pick(current.knownSpellIds)
      if (!result) return current
      // Убранное из книги или списка уходит и из подготовленных.
      return { ...current, knownSpellIds: result.known, preparedSpellIds: result.dropped ? current.preparedSpellIds.filter((value) => value !== id) : current.preparedSpellIds }
    })
  }

  /**
   * Проверка одного шага. Прежде она смотрела только на текущий шаг, и перед
   * созданием героя тоже: можно было вернуться к классу, сменить его и
   * перепрыгнуть к «Личности» — сброшенные навыки и заклинания ловил уже
   * сервер, и его ответ появлялся без указания шага.
   */
  const validateStepFor = (currentStep: CreationStepId) => {
    const stepIndex = steps.findIndex((entry) => entry.id === currentStep)
    const abilitiesStepIndex = steps.findIndex((entry) => entry.id === 'abilities')
    const abilitiesReached = stepIndex >= abilitiesStepIndex
    if (abilitiesReached && draft.abilityMethod === 'point_buy' && (pointBuySpent > pointBuyBudget || abilityIds.some((id) => draft.abilities[id] < 8 || draft.abilities[id] > 15))) return 'Покупка характеристик: значения 8–15, не более 27 очков.'
    if (abilitiesReached && draft.abilityMethod === 'rolled' && !abilityRollComplete) return `Сделайте все шесть бросков 4к6 (${abilityRollCount}/6).`
    if (abilitiesReached && draft.abilityMethod !== 'point_buy' && [...abilityIds.map((ability) => draft.abilities[ability])].sort((a, b) => a - b).join(',') !== [...abilityValues].sort((a, b) => a - b).join(',')) return 'Распределите все шесть полученных значений характеристик.'
    if (!classOption) return 'Выберите поддерживаемый класс.'
    if (currentStep === 'race' && !speciesOption) return 'Выберите расу.'
    if (currentStep === 'race' && !selectedSpecies) return 'Назовите авторский вид.'
    // Прибавки вида (редакция 2014) отмечаются на шаге вида, прибавки
    // предыстории (2024) — на шаге предыстории. Прежде шаг вида требовал и
    // прибавки предыстории, которую выбрать на нём нельзя: в кампании 2024
    // ручное создание героя вставало на втором шаге (боевой плейтест 2026-10-03).
    if (bonusSource === 'species' && currentStep === 'race' && !originBonusReady) {
      return `Отметьте ${speciesChoiceCount} ${plural(speciesChoiceCount, ['характеристику', 'характеристики', 'характеристик'])} для прибавок вида.`
    }
    if (currentStep === 'background' && !draft.backgroundId) return 'Выберите предысторию.'
    if (bonusSource === 'background' && currentStep === 'background' && !originBonusReady) {
      return `Отметьте ${originIncreases.length} ${plural(originIncreases.length, ['характеристику', 'характеристики', 'характеристик'])} для прибавок предыстории.`
    }
    if (currentStep === 'background' && !backgroundChoicesReady) return 'Завершите выбор языков и инструментов предыстории.'
    if (currentStep === 'background' && draft.customBackground && (draft.customBackgroundSkills.length !== 2 || !draft.customFeatureBackground)) return 'Для своей предыстории выберите два навыка и особенность.'
    if ((currentStep === 'background' || currentStep === 'proficiencies') && duplicateBackgroundLanguage) return 'Язык предыстории уже известен от расы. Вернитесь к предыстории и выберите другой.'
    if (currentStep === 'proficiencies' && replacementSkills.length !== replacementCount) return `Выберите ${replacementCount} новых навыков взамен повторяющихся владений.`
    if (currentStep === 'proficiencies' && classOption?.subclass_level === 1 && !draft.subclass) return 'Выберите подкласс первого уровня.'
    if (currentStep === 'proficiencies' && skillRule && draft.classSkillIds.length !== skillRule.choice_count) return `Выберите ${skillRule.choice_count} ${plural(skillRule.choice_count, ['классовый навык', 'классовых навыка', 'классовых навыков'])}.`
    if (currentStep === 'proficiencies' && !speciesChoicesReady) return 'Завершите расовые выборы.'
    if (currentStep === 'proficiencies' && magicSubclass?.genie_spells && !genieSpell) return 'Выберите вид гения.'
    if (currentStep === 'proficiencies' && catalog.phb && classPreview && !classPreview.ok) return classPreview.errors?.join('; ') ?? 'Завершите классовые выборы PHB.'
    if (currentStep === 'proficiencies' && speciesOption?.id === 'human-variant' && !featPreview?.ok) return featPreview?.reason ?? 'Выберите черту вариантного человека.'
    if (currentStep === 'proficiencies' && replacementTools.length !== replacementToolCount) return `Выберите замены инструментальных владений: ${replacementToolCount}.`
    if (currentStep === 'proficiencies') {
      const incomplete = featureGroups.find((group) => group.options.filter((option) => draft.selectedFeatureIds.includes(option.id)).length !== group.choiceCount)
      if (incomplete) return `${incomplete.name}: выберите ${incomplete.choiceCount}.`
    }
    if (currentStep === 'equipment' && draft.equipmentMode === 'standard' && !starterChoicesReady) return 'Выберите стартовое снаряжение.'
    if (currentStep === 'equipment' && draft.equipmentMode === 'wealth' && wealthRollForOtherClass) return wealthRollMismatchMessage
    if (currentStep === 'equipment' && draft.equipmentMode === 'wealth' && (!wealthRoll || purchaseTotal > wealthRoll.total_gp * 100)) return 'Получите бросок стартового богатства и уложитесь в бюджет покупок.'
    if (currentStep === 'magic' && spellRules) {
      if (selectedCantrips !== cantripLimit) return `Выберите ${cantripLimit} ${plural(cantripLimit, ['заговор', 'заговора', 'заговоров'])}.`
      if (spellRules.mode === 'known' && selectedKnownSpells !== knownLimit) return `Выберите ${knownLimit} ${plural(knownLimit, ['заклинание', 'заклинания', 'заклинаний'])} 1 круга.`
      if (spellRules.mode === 'spellbook' && selectedKnownSpells !== bookLimit) return `Добавьте ${bookLimit} ${plural(bookLimit, ['заклинание', 'заклинания', 'заклинаний'])} в книгу.`
    }
    if (currentStep === 'identity' && !draft.character.trim()) return 'Назовите персонажа.'
    return ''
  }
  const validateStep = () => validateStepFor(currentStep)
  /** Первый шаг с незавершённым выбором — до него навигация ставит галочки. */
  const firstIncompleteIndex = firstIncompleteStepIndex(steps.map((entry) => entry.id), (stepId) => validateStepFor(stepId as CreationStepId))
  /** Итоговый шаг: каждый шаг с отметкой и тем, чего на нём не хватает. */
  const checklist = currentStep === 'identity' ? creationChecklist(steps, (stepId) => validateStepFor(stepId as CreationStepId)) : []
  const missingCount = checklist.filter((item) => !item.done).length
  // Навыки итога — те же числа, что на шаге владений (skillBonusPreview,
  // сверено с листом): с экспертизой и всеми источниками владения.
  const reviewSkills = allSkills
    .filter((skill) => skillPreview.skills[skill.id]?.proficient)
    .map((skill) => `${skill.name} ${signed(skillPreview.skills[skill.id].total)}`)
  /** Первый незавершённый шаг на итоге: к нему ведёт главная кнопка вместо «Создать». */
  const blockingStep = currentStep === 'identity' ? steps[firstIncompleteIndex] : undefined
  const blockingOtherStep = blockingStep && blockingStep.id !== 'identity' ? blockingStep : undefined
  // Заклинания итога: известные (заговоры, книга) и подготовленные — у жреца
  // и друида 1 круг только подготавливается.
  const reviewSpells = [...cantrips, ...leveledSpells].filter((spell) => draft.knownSpellIds.includes(spell.id) || draft.preparedSpellIds.includes(spell.id)).map((spell) => spell.name)
  /** Покупки на стартовое богатство — подписи для панели снаряжения и итога. */
  const purchaseLabels = draft.purchases.map((item) => `${catalog.starting_wealth?.items.find((entry) => entry.id === item.id)?.name ?? item.id}${item.quantity > 1 ? ` ×${item.quantity}` : ''}`)

  const next = () => {
    const message = validateStep()
    if (message) {
      if (currentStep === 'proficiencies') {
        const tab = profTabs.find(entry => entry.id === missingProficiencyTab)
        if (tab) setProfTab(tab.id)
        focusChoice(mainRef, '#hw-prof-panel [data-missing=true], #hw-prof-panel .phb-character-options')
        return setError(tab ? `«${tab.label}» — ${message}` : message)
      }
      focusChoice(mainRef, '[data-missing=true]')
      return setError(message)
    }
    setError('')
    setStep((current) => {
      const index = steps.findIndex((entry) => entry.id === current)
      const nextEntry = steps[Math.min(steps.length - 1, index + 1)]
      if (!nextEntry) return current
      setFurthestStep((furthest) => steps.findIndex((entry) => entry.id === furthest) >= steps.findIndex((entry) => entry.id === nextEntry.id) ? furthest : nextEntry.id)
      return nextEntry.id
    })
  }

  const submit = async () => {
    const incomplete = steps[firstIncompleteIndex]
    if (incomplete) {
      setStep(incomplete.id)
      return setError(`${incomplete.title}: ${validateStepFor(incomplete.id)}`)
    }
    if (!classOption || !speciesOption) return
    // Итог обязан равняться стандартному массиву плюс server-owned прибавки:
    // в 2014 они принадлежат виду, в 2024 — предыстории.
    const profileId = bonusSource === 'species'
      ? speciesOption.bonus_profile_id ?? ''
      : selectedBackground ? draft.backgroundAbilityMode : 'none'
    const originBonusProfile = catalog.ability_policy.origin_bonus_profiles.find((profile) => profile.id === profileId)
      ?? catalog.ability_policy.origin_bonus_profiles[0]
    const finalAbilities = { ...draft.abilities }
    for (const ability of abilityIds) {
      finalAbilities[ability] = Math.min(20, draft.abilities[ability] + originBonusFor(ability))
    }
    const document = {
      schema: catalog.import_schema,
      schema_version: catalog.import_schema_version,
      character: {
        character: draft.character.trim(),
        name: accountName,
        role: `${classOption.label} · ур. 1`,
        characterClass: classOption.id,
        species: selectedSpecies,
        ...(catalog.phb ? { phbCreation: { ...draft.phb, backgroundEquipmentChoices: draft.backgroundEquipmentChoices, equipmentMode: draft.equipmentMode,
          ...(draft.equipmentMode === 'wealth' ? { wealthRollId: wealthRoll?.id, purchases: draft.purchases } : {}),
        } } : {}),
        background: draft.background.trim(),
        speciesChoices: draft.speciesChoices,
        starterEquipmentChoices: draft.starterEquipmentChoices,
      ...(draft.backgroundId ? {
        backgroundId: draft.backgroundId,
        ...(bonusSource === 'background' ? { backgroundAbilityChoice: { mode: draft.backgroundAbilityMode, abilities: draft.backgroundAbilities } } : {}),
        backgroundChoices: { tools: draft.backgroundTools, languages: draft.backgroundLanguages, replacementSkills, ...(catalog.phb ? { replacementTools } : {}),
          ...(draft.customBackground ? { customization: { name: draft.customBackgroundName, skills: draft.customBackgroundSkills, toolCount: draft.customToolCount, featureBackgroundId: draft.customFeatureBackground, ...(draft.customVariant ? { variant: draft.customVariant } : {}) } } : {}),
        },
      } : {}),
        traits: draft.appearance.trim(),
        ...(look ? { appearanceV1: look } : {}),
        alignment: draft.alignment, ideals: draft.ideals, bonds: draft.bonds, flaws: draft.flaws,
        backstory: draft.backstory.trim(),
        notes: '',
        level: 1,
        experience: 0,
        abilities: finalAbilities,
        abilityGeneration: {
          policyId: catalog.ability_policy.policy_id,
          policyVersion: catalog.ability_policy.policy_version,
          method: draft.abilityMethod,
          ...(draft.abilityMethod === 'rolled' ? { rollId: abilityRoll?.id } : {}),
          baseScores: draft.abilities,
          originBonusProfileId: originBonusProfile.id,
          originBonuses,
          speciesOptionId: speciesOption.id,
        },
        baseSpeed: speciesOption.base_speed,
        hitPointIncreases: [],
        classSkillProficiencies: draft.classSkillIds,
        ...(draft.subclass ? { subclass: draft.subclass } : {}),
        selectedFeatureIds: draft.selectedFeatureIds,
        knownSpellIds: draft.knownSpellIds,
        preparedSpellIds: draft.preparedSpellIds,
      },
    }
    setBusy(true)
    setError('')
    try {
      const importedPilot = selectedPilotBuild ? pilotImportAlreadyStarted(player, selectedPilotBuild) : false
      const resumePilot = Boolean(selectedPilotBuild && importedPilot)
      // Повтор после отказа на середине подготовки не импортирует героя заново.
      const resumeRandom = advancesRandomly && player.characterSetupStage === 'leveling'
      if (!resumePilot && !resumeRandom) {
        if (selectedPilotBuild || advancesRandomly) await onImport(JSON.stringify(document), { deferDevelopment: true })
        else await onImport(JSON.stringify(document))
      }
      if (advancesRandomly && onAdvanceRandomHero) {
        await onAdvanceRandomHero()
        clearCreationDraft(draftStorage, draftKey)
        onClose()
        return
      }
      if (!selectedPilotBuild || !onApplyPilotBuild) {
        clearCreationDraft(draftStorage, draftKey)
        onClose()
        return
      }
      if (selectedPilotBuild && onApplyPilotBuild) await onApplyPilotBuild(selectedPilotBuild)
      // Герой создан — черновик своё отслужил и к следующему открытию этого
      // места переходить не должен. При отказе сервера он остаётся.
      clearCreationDraft(draftStorage, draftKey)
      onClose()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Не удалось создать персонажа.')
    } finally {
      setBusy(false)
    }
  }

  type BonusProfile = (typeof catalog.ability_policy.origin_bonus_profiles)[number]
  const profileFor = (option: SpeciesOption) => catalog.ability_policy.origin_bonus_profiles.find((profile) => profile.id === option.bonus_profile_id)
  /** Прибавки профиля метками: «+2 Лов», «+1 к 2 на выбор». */
  const bonusTags = (profile: BonusProfile | undefined) => {
    if (!profile) return []
    if (profile.alternate_bonuses) return ['+2 и +1 или три по +1']
    const tags = abilityIds.filter((ability) => Number(profile.fixed_bonuses?.[ability] ?? 0) > 0)
      .map((ability) => `+${profile.fixed_bonuses?.[ability]} ${abilityShortLabels[ability]}`)
    if ((profile.choice_count ?? 0) > 0) tags.push(`+${profile.choice_amount ?? 0} к ${profile.choice_count} на выбор`)
    return tags
  }
  /** Наименьшая прибавка к характеристике среди подрас — общая часть расы. */
  const sharedBonus = (choice: RaceChoice, ability: (typeof abilityIds)[number]) =>
    Math.min(...choice.subraces.map((option) => Number(profileFor(option)?.fixed_bonuses?.[ability] ?? 0)))
  /** На карточке подрасы — то, что она добавляет к общей прибавке расы. */
  const subraceBonusLabel = (choice: RaceChoice, option: SpeciesOption) => abilityIds
    .map((ability) => [ability, Number(profileFor(option)?.fixed_bonuses?.[ability] ?? 0) - sharedBonus(choice, ability)] as const)
    .filter(([, bonus]) => bonus > 0)
    .map(([ability, bonus]) => `+${bonus} ${abilityLabels[ability]}`).join(', ')
  const languageName = (id: string) => catalog.backgrounds?.language_options.find((entry) => entry.id === id)?.name
    ?? catalog.phb?.languages.find((entry) => entry.id === id)?.name
    ?? catalog.phb?.languages.find((entry) => entry.id === id)?.label
    ?? ({ common: 'Общий', leonin: 'Леонинский', quori: 'Квори', loxodon: 'Локсодонский', vedalken: 'Ведалкенский', aquan: 'Акван', grung: 'Грунгский' } as Record<string, string>)[id] ?? id

  // Предпросмотр не затрагивает черновик. На сенсорном экране касание
  // сразу выбирает вариант, поэтому промежуточный текст не нужен.
  type OriginPreview = { race: RaceChoice } | { species: SpeciesOption } | { background: (typeof backgroundOptions)[number] }
  const [originPreview, setOriginPreview] = useState<OriginPreview>()
  useEffect(() => { setOriginPreview(undefined) }, [currentStep, raceQuery])
  const originEvents = (value: OriginPreview) => ({
    onPointerEnter: (event: { pointerType: string }) => {
      if (event.pointerType === 'mouse') setOriginPreview(value)
    },
    onPointerLeave: () => setOriginPreview(undefined),
    onFocus: () => setOriginPreview(value),
    onBlur: () => setOriginPreview(undefined),
  })

  const originScroll = useRef(0)
  const originDetailsRef = useRef<HTMLButtonElement>(null)
  const originOptionsRef = useRef<HTMLButtonElement>(null)
  const originJump = (toDetails: boolean) => <button
    type="button" className="hw-origin-jump"
    ref={toDetails ? originOptionsRef : originDetailsRef}
    onClick={() => {
      const body = mainRef.current?.parentElement
      if (!body) return
      setOriginPreview(undefined)
      if (toDetails) {
        originScroll.current = body.scrollTop
        originDetailsRef.current?.scrollIntoView({ block: 'start' })
        originDetailsRef.current?.focus({ preventScroll: true })
      } else {
        body.scrollTop = originScroll.current
        originOptionsRef.current?.focus({ preventScroll: true })
      }
    }}
  >{toDetails ? 'Подробности' : 'К выбору'}</button>

  /** Раса: портрет, прибавки, таблица, особенности и выбор прибавок. */
  const renderRaceAside = (): ReactNode => {
    const race = originPreview && 'race' in originPreview ? originPreview.race : undefined
    const inspecting = originPreview && 'species' in originPreview ? originPreview.species
      : race && race.id !== selectedRaceChoice?.id ? race.option : undefined
    const option = inspecting ?? speciesOption
    const previewing = option?.id !== speciesOption?.id
    const group = previewing && race?.subraces.length ? race : undefined
    if (!option) return <>
      <span className="hw-kicker">РАСА</span>
      <p className="hw-caption">{bonusSource === 'species' ? 'Выберите расу, чтобы увидеть прибавки, скорость и особенности.' : 'Выберите вид, чтобы увидеть скорость и особенности. Прибавки к характеристикам даёт предыстория.'}</p>
    </>
    const tags = bonusSource === 'species' ? bonusTags(profileFor(option)) : []
    const languages = option.languages ?? []
    const extraLanguages = option.language_choice_count ?? option.choice_groups?.find((group) => group.kind === 'language')?.count ?? 0
    const size = previewing ? option.size : draft.speciesChoices.size?.[0] ?? option.size
    return <>
      {originJump(false)}
      <span className="hw-kicker">{previewing ? 'ПРОСМОТР РАСЫ' : 'ВЫБРАНА РАСА'}</span>
      <div className="hw-aside-hero">
        <SpeciesEmblem speciesId={option.id === 'elf-drow' || option.id === 'human-variant' ? option.id : option.race_id ?? option.id} label={option.label} />
        <div>
          <b className="hw-aside-title">{previewing ? option.label : selectedSpecies || option.label}</b>
          {tags.length > 0 && <span className="hw-tags">{tags.map((tag) => <span key={tag} className="hw-tag accent">{tag}</span>)}</span>}
        </div>
      </div>
      {option.id === 'custom' && <label className="hw-field"><span>Название авторского вида</span><input value={draft.customSpecies} onChange={(event) => patch('customSpecies', event.target.value)} maxLength={120} /></label>}
      <dl className="hw-facts">
        {group && <><dt>Подрасы</dt><dd>{group.subraces.map(entry => entry.subrace_label).join(', ')}</dd></>}
        <dt>Скорость</dt><dd>{option.base_speed} фт.</dd>
        {size && <><dt>Размер</dt><dd>{size === 'small' ? 'Маленький' : 'Средний'}</dd></>}
        {(languages.length > 0 || extraLanguages > 0) && <><dt>Языки</dt><dd>{[...languages.map(languageName), ...(extraLanguages > 0 ? [`ещё ${extraLanguages} на выбор`] : [])].join(', ')}</dd></>}
      </dl>
      {!previewing && speciesChoiceGroups.filter((group) => group.kind === 'size').map(renderSpeciesChoiceGroup)}
      {!previewing && bonusSource === 'species' && speciesChoiceCount > 0 && <div className="hw-block">
        <b className="hw-block-title">Прибавки на выбор <span className="hw-count" aria-live="polite">{draft.speciesBonusAbilities.length} из {speciesChoiceCount}</span></b>
        {speciesSplit && <div className="hw-filters" role="group" aria-label="Распределение расовых прибавок">
          {[false, true].map((split) => <button key={String(split)} className="hw-chip" type="button"
            aria-pressed={draft.splitSpeciesBonus === split}
            onClick={() => setDraft((current) => ({ ...current, splitSpeciesBonus: split,
              speciesBonusAbilities: current.speciesBonusAbilities.slice(0, split ? 3 : 2) }))}>
            {split ? '+1, +1 и +1' : '+2 и +1'}
          </button>)}
        </div>}
        {speciesSplit && !draft.splitSpeciesBonus && <p className="hw-caption">Первая отмеченная характеристика получает +2, вторая +1.</p>}
        <div className="hw-ability-picks">
          {speciesChoiceOptions.map((ability) => <button
            key={ability}
            type="button"
            className="hw-card"
            aria-pressed={draft.speciesBonusAbilities.includes(ability)}
            onClick={() => toggleSpeciesAbility(ability)}
          ><span>{abilityLabels[ability]}</span><b>{draft.speciesBonusAbilities.includes(ability) ? `+${speciesChoiceAmount(draft.speciesBonusAbilities.indexOf(ability))}` : '—'}</b></button>)}
        </div>
      </div>}
      {(option.trait_summaries?.length ?? 0) > 0 && <div className="hw-block">
        <b className="hw-block-title">Особенности по книге</b>
        <ul className="hw-traits">{option.trait_summaries?.map((trait) => <li key={trait}>{trait}</li>)}</ul>
      </div>}
      {speciesBook(option) && <p className="hw-caption">{speciesBook(option)}</p>}
      {option.source_book && <p className="hw-caption">Поддержка частичная. Игра учитывает скорость и доступные выборы. Описанные особые действия и магия вида пока недоступны.</p>}
      {(!option.source_book || bonusSource !== 'species') && <p className="hw-caption">{bonusSource === 'species'
        ? 'Особенности записываются в лист; исполнит ли их игра сама, зависит от конкретной механики.'
        : 'Прибавки к характеристикам в этой редакции даёт предыстория.'}</p>}
    </>
  }

  /** «Своя предыстория» PHB 2014: навыки и особенность на выбор, вещи — от основы. */
  const toggleCustomBackground = (enabled: boolean) => {
    if (!baseBackground) return
    setDraft((current) => stripRepeatedClassSkills({ ...current, customBackground: enabled,
      customBackgroundName: current.customBackgroundName || 'Своя предыстория', customBackgroundSkills: [...baseBackground.skillProficiencies],
      customFeatureBackground: baseBackground.id, customToolCount: 0, customVariant: '',
      backgroundTools: enabled ? [] : (baseBackground.toolChoice?.options ?? []).slice(0, baseBackground.toolChoice?.count ?? 0).map((entry) => entry.id),
      backgroundLanguages: (catalog.backgrounds?.language_options ?? []).filter((entry) => !speciesLanguages.has(entry.id)).slice(0, enabled ? 2 : baseBackground.languageChoiceCount ?? 0).map((entry) => entry.id),
    }))
    setError('')
  }

  /** Предыстория: суть, таблица того, что она даёт, особенность и повтор с классом. */
  const renderBackgroundAside = (): ReactNode => {
    const inspected = originPreview && 'background' in originPreview ? originPreview.background : undefined
    const previewing = Boolean(inspected && inspected.id !== draft.backgroundId)
    const background = previewing ? inspected : selectedBackground
    if (!background) return <>
      <span className="hw-kicker">ПРЕДЫСТОРИЯ</span>
      <p className="hw-caption">Выберите предысторию — здесь появится, что она даёт герою.</p>
    </>
    const toolNames = [
      ...(background.toolProficiencies ?? []).map((entry) => entry.name),
      ...(previewing
        ? background.toolChoice?.count ? [`${background.toolChoice.count} на выбор`] : []
        : (background.toolChoice?.options ?? []).filter((entry) => draft.backgroundTools.includes(entry.id)).map((entry) => entry.name)),
    ]
    const languageNames = previewing
      ? background.languageChoiceCount ? [`${background.languageChoiceCount} на выбор`] : []
      : draft.backgroundLanguages.map(languageName)
    const classSkillNames = new Map((classOption?.class_skills?.options ?? []).map((skill) => [skill.id.replaceAll('-', '_'), skill.name]))
    const repeats = background.skillProficiencies.map((id) => classSkillNames.get(id.replaceAll('-', '_'))).filter((name): name is string => Boolean(name))
    const gold = background.equipment?.gold ?? 0
    return <>
      {originJump(false)}
      <span className="hw-kicker">{previewing ? 'ПРОСМОТР ПРЕДЫСТОРИИ' : 'ВЫБРАНА ПРЕДЫСТОРИЯ'}</span>
      <b className="hw-aside-title">{background.name}</b>
      {background.summary && <p className="hw-lead">{background.summary}</p>}
      <dl className="hw-facts">
        <dt>Навыки</dt><dd>{background.skillProficiencies.map((id) => skillNameFor(id)).join(', ') || '—'}</dd>
        {toolNames.length > 0 && <><dt>Инструменты</dt><dd>{toolNames.join(', ')}</dd></>}
        {languageNames.length > 0 && <><dt>Языки</dt><dd>{languageNames.join(', ')}</dd></>}
        {bonusSource === 'background' && <><dt>Характеристики</dt><dd>{background.abilityOptions.map((ability) => abilityShortLabels[ability as keyof typeof abilityShortLabels] ?? ability).join(', ')}</dd></>}
        {background.equipment?.summary && <><dt>Вещи</dt><dd>{background.equipment.summary}</dd></>}
        {gold > 0 && <><dt>Деньги</dt><dd>{gold} зм</dd></>}
      </dl>
      {background.feature && <div className="hw-note">
        <b>{background.feature.name}{!catalog.backgrounds?.background_features_supported && <span className="hw-tag attention">словами</span>}</b>
        <span>{catalog.backgrounds?.background_features_supported
          ? 'Особенность предыстории исполняется игрой.'
          : 'Особенность записывается в лист и отыгрывается словами: игра её помнит, но сама не применяет.'}</span>
      </div>}
      {background.originFeat && <div className="hw-note">
        <b>Черта «{background.originFeat.name}»{!catalog.backgrounds?.origin_feats_supported && <span className="hw-tag attention">словами</span>}</b>
        <span>{catalog.backgrounds?.origin_feats_supported
          ? 'Черта происхождения исполняется игрой.'
          : 'Черта записывается в лист, но игра её пока не применяет.'}</span>
      </div>}
      {repeats.length > 0 && classOption && <div className="hw-note info">
        <b>Повтор с классом</b>
        <span>{repeats.join(', ')} есть и в списке класса «{classOption.label}». На шаге навыков {repeats.length > 1 ? 'они будут отмечены как уже взятые' : 'навык будет отмечен как уже взятый'} — выберете другие.</span>
      </div>}
    </>
  }

  const abilityMethodTabs = ([['standard_array', 'Стандартный массив'], ['point_buy', `Покупка за ${pointBuyBudget} очков`], ['rolled', 'Броски 4к6']] as const)
    .filter(([method]) => (catalog.ability_methods ?? ['standard_array']).includes(method))

  const setAbilityMethod = (method: CreationDraft['abilityMethod']) => {
    // Возврат к стандартному массиву раскладывает его под класс, как
    // при первом открытии, а не по порядку Сил–Лов–Тел.
    setDraft((current) => ({ ...current, abilityMethod: method, abilitiesCustomized: false, abilities: method === 'standard_array'
      ? recommendedStandardArray(current.classId, catalog.ability_policy.standard_array)
      : Object.fromEntries(abilityIds.map((id, index) => [id, method === 'point_buy' ? 8 : abilityRollComplete ? abilityRoll?.scores[index] ?? 0 : 0])) as CharacterAbilityScores }))
    setError('')
  }

  /** Значения, которые совет класса раскладывает: массив (он же стоит ровно 27 очков) или свои броски. */
  const adviceValues = draft.abilityMethod === 'rolled'
    ? abilityRollComplete ? abilityRoll?.scores ?? [] : []
    : catalog.ability_policy.standard_array
  const adviceOrder = RECOMMENDED_ABILITY_ORDER[draft.classId] ?? []
  const applyClassAdvice = () => {
    if (!adviceOrder.length || adviceValues.length < abilityIds.length) return
    setDraft((current) => ({ ...current, abilitiesCustomized: false, abilities: assignByOrder(adviceOrder, adviceValues) as CharacterAbilityScores }))
    setError('')
  }

  /** Характеристики: что получится на 1 уровне — только числа, сверенные с листом. */
  const renderAbilitiesAside = (): ReactNode => {
    const conModifier = abilityModifier(finalAbilities.con || 10)
    return <>
      <span className="hw-kicker">ЧТО ПОЛУЧИТСЯ НА 1 УРОВНЕ</span>
      <dl className="hw-facts hw-preview">
        {levelOnePreview.hitPoints != null && <><dt>Хиты</dt><dd><b>{levelOnePreview.hitPoints}</b><small>к{classOption?.hit_die} + Тел {signed(conModifier)}{hitPointBonus ? ` + ${hitPointBonus}` : ''}</small></dd></>}
        <dt>Инициатива</dt><dd><b>{signed(levelOnePreview.initiative)}</b><small>от Ловкости{initiativeBonus ? ` + ${initiativeBonus} черта` : ''}</small></dd>
      </dl>
      {levelOnePreview.savingThrows.length > 0 && <div className="hw-block">
        <b className="hw-block-title">Спасброски: {classOption?.label}</b>
        <span className="hw-preview-saves">{levelOnePreview.savingThrows.map((save) => `${abilityShortLabels[save.ability as keyof typeof abilityShortLabels]} ${signed(save.bonus)}`).join(' · ')}</span>
      </div>}
      <p className="hw-caption">Предварительные значения. После выбора снаряжения в листе появятся атаки и класс доспеха.</p>
    </>
  }

  /* Владения разбиты на вкладки: навыки, умения класса, инструменты и языки.
     Вкладка показывается, только если на ней есть что выбрать. */
  const speciesSkillGroups = speciesChoiceGroups.filter((group) => group.kind === 'skill')
  const speciesOtherGroups = speciesChoiceGroups.filter((group) => group.kind !== 'skill' && group.kind !== 'size')
  const groupReady = (group: (typeof speciesChoiceGroups)[number]) => (draft.speciesChoices[group.id] ?? []).length === group.count
  const featuresChosen = featureGroups.reduce((sum, group) => sum + group.options.filter((option) => draft.selectedFeatureIds.includes(option.id)).length, 0)
  const featuresTotal = featureGroups.reduce((sum, group) => sum + group.choiceCount, 0)
  /* Есть ли что выбрать в PhbCharacterOptions: те же ветки, что у него самого —
     инструменты барда и монаха, враг и местность следопыта, мастерство плута,
     выборы подкласса 1 уровня и черта вариантного человека. */
  const phbHasChoices = Boolean(catalog.phb) && (speciesOption?.id === 'human-variant'
    || ['bard', 'monk', 'ranger', 'rogue'].includes(draft.classId) || classOption?.subclass_level === 1)
  // Проверка PHB смотрит и навыки: пока они не добраны, вкладку умений не винить.
  const classChoicesReady = (!magicSubclass?.genie_spells || Boolean(genieSpell))
    && ((classPreview?.ok ?? true) || (skillRule ? draft.classSkillIds.length !== skillRule.choice_count : false))
  const profTabs: Array<{ id: ProficiencyTab; label: string; counter: string; ready: boolean }> = [
    {
      id: 'skills', label: 'Навыки',
      counter: `${draft.classSkillIds.length} из ${skillRule?.choice_count ?? 0}`,
      ready: (!skillRule || draft.classSkillIds.length === skillRule.choice_count) && replacementSkills.length === replacementCount && speciesSkillGroups.every(groupReady),
    },
    ...(classOption?.subclass_level === 1 || featureGroups.length > 0 || phbHasChoices ? [{
      id: 'features' as const, label: featureGroups.length === 1 ? featureGroups[0].name : 'Умения класса',
      counter: featuresTotal > 0 ? `${featuresChosen} из ${featuresTotal}` : classChoicesReady && (classOption?.subclass_level !== 1 || draft.subclass) ? 'готово' : 'выбрать',
      ready: featuresChosen === featuresTotal && (classOption?.subclass_level !== 1 || Boolean(draft.subclass)) && classChoicesReady && (speciesOption?.id !== 'human-variant' || Boolean(featPreview?.ok)),
    }] : []),
    ...(speciesOtherGroups.length > 0 || replacementToolCount > 0 ? [{
      id: 'tools' as const, label: 'Инструменты и языки',
      counter: speciesOtherGroups.every(groupReady) && replacementTools.length === replacementToolCount ? 'готово' : 'выбрать',
      ready: speciesOtherGroups.every(groupReady) && replacementTools.length === replacementToolCount,
    }] : []),
  ]
  // Совпадает с порядком проверки владений в validateStepFor.
  const missingProficiencyTab: ProficiencyTab = replacementSkills.length !== replacementCount ? 'skills'
    : classOption?.subclass_level === 1 && !draft.subclass ? 'features'
    : (skillRule && draft.classSkillIds.length !== skillRule.choice_count) || !speciesSkillGroups.every(groupReady) ? 'skills'
    : !speciesOtherGroups.every(groupReady) ? 'tools'
    : !classChoicesReady || (speciesOption?.id === 'human-variant' && !featPreview?.ok) ? 'features'
    : replacementToolCount !== replacementTools.length ? 'tools' : 'features'
  const activeProfTab: ProficiencyTab = profTabs.some((tab) => tab.id === profTab) ? profTab : 'skills'
  const activeProfTabIndex = Math.max(0, profTabs.findIndex((tab) => tab.id === activeProfTab))
  const nextProfTab = currentStep === 'proficiencies' ? profTabs[activeProfTabIndex + 1] : undefined
  const previousProfTab = currentStep === 'proficiencies' && activeProfTabIndex > 0 ? profTabs[activeProfTabIndex - 1] : undefined

  /** Выбор группы вида (навыки полуэльфа, языки, родословная): кнопки aria-pressed. */
  const renderSpeciesChoiceGroup = (group: (typeof speciesChoiceGroups)[number]) => <section key={group.id} className="hw-panel" data-missing={!groupReady(group)} aria-label={group.label}>
    <header><b>{group.label}</b><span aria-live="polite">{(draft.speciesChoices[group.id] ?? []).length} из {group.count}</span></header>
    <div className={group.kind === 'tool' || group.kind === 'language' ? 'hw-choice-gallery' : group.options.some((option) => option.damage_type) ? 'hw-choice-grid' : 'hw-filters'}>{group.options.map((option) => {
      const selected = (draft.speciesChoices[group.id] ?? []).includes(option.id)
      const kind = group.kind === 'tool' || group.kind === 'language' ? group.kind : undefined
      const known = kind === 'language' && !selected && ((speciesOption?.languages ?? []).includes(option.id) || draft.backgroundLanguages.includes(option.id))
      const detail = option.damage_type ? `${option.shape === 'line' ? 'Линия' : 'Конус'} · ${option.distance_feet} фт. · ${option.damage_type}` : ''
      return <button
        key={option.id}
        type="button"
        className={kind ? 'hw-card hw-illustrated' : detail ? 'hw-card' : 'hw-chip'}
        aria-pressed={selected}
        disabled={known}
        onClick={() => {
          if (!selected || group.count > 1) toggleCatalogChoice('speciesChoices', group.id, option.id, group.count)
        }}
      >{kind ? <ChoiceLabel kind={kind} entry={option} reason={known ? 'Уже известен' : undefined} /> : detail ? <><b>{option.label}</b><small>{detail}</small></> : option.label}</button>
    })}</div>
  </section>

  const skillsFull = draft.classSkillIds.length >= (skillRule?.choice_count ?? 0)
  const automaticSkills = allSkills.filter((skill) => !draft.classSkillIds.includes(skill.id)
    && skillPreview.skills[skill.id]?.sources.some((source) => source !== 'class'))
  const classSkills = allSkills.filter((skill) => !automaticSkills.includes(skill) && skillRule?.options.some((entry) => entry.id === skill.id))
  const otherSkills = allSkills.filter((skill) => !classSkills.includes(skill) && !automaticSkills.includes(skill))
  const renderSkill = (skill: (typeof allSkills)[number]) => {
    const bonus = skillPreview.skills[skill.id]
    const chosen = draft.classSkillIds.includes(skill.id)
    const granted = automaticSkills.includes(skill)
    const canChoose = classSkills.includes(skill)
    const blocked = !canChoose || (!chosen && skillsFull)
    const reason = granted ? bonus.sources.map((source) => source === 'species' ? speciesOption?.label : source === 'background' ? selectedBackground?.name : SKILL_SOURCE_LABELS[source]).join(', ')
      : !canChoose ? 'Вне класса' : chosen ? 'Выбрано' : skillsFull ? 'Лимит' : ''
    return <StatHelp key={skill.id} className="compact-skill" label={skill.name} hint={skillHintFor(skill.id)}>
      <button key={skill.id} type="button" className="hw-card hw-skill-card"
        aria-pressed={chosen || granted} disabled={blocked}
        onClick={() => toggleSkill(skill.id)}>
        <span className="hw-art"><CreationArt kind="skill" id={skill.id} label={skill.name} /></span>
        <span className="hw-choice-copy">
          <b>{skill.name} <strong>{bonus ? signed(bonus.total) : '—'}</strong></b>
          <small className="hw-accent">{abilityShortLabels[skill.ability]}{bonus?.expertise && ' · мастерство'}{reason && ` · ${reason}`}</small>
        </span>
        {blocked ? <LockKeyhole size={15} aria-hidden="true" /> : chosen ? <Check size={20} aria-hidden="true" /> : <Plus size={18} aria-hidden="true" />}
      </button>
    </StatHelp>
  }

  /** Владения: навыки по источникам с бонусами, пассивное восприятие, что осталось. */
  const renderProficienciesAside = (): ReactNode => {
    const proficient = allSkills.filter((skill) => skillPreview.skills[skill.id]?.proficient)
    const bySource = (source: string) => proficient.filter((skill) => skillPreview.skills[skill.id]?.sources[0] === source)
      .map((skill) => `${skill.name} ${signed(skillPreview.skills[skill.id].total)}`)
    const rows: Array<[string, string[]]> = [
      [`Класс · ${draft.classSkillIds.length} из ${skillRule?.choice_count ?? 0}`, bySource('class')],
      [`Раса · ${speciesOption?.label ?? 'не выбрана'}`, bySource('species')],
      [`Предыстория · ${selectedBackground?.name ?? 'не выбрана'}`, bySource('background')],
      ['Другое', bySource('other')],
    ]
    const left = profTabs.filter((tab) => !tab.ready)
    return <>
      <span className="hw-kicker">ВЛАДЕНИЯ ГЕРОЯ · {proficient.length} {plural(proficient.length, ['НАВЫК', 'НАВЫКА', 'НАВЫКОВ'])}</span>
      <dl className="hw-facts hw-sources">
        {rows.filter(([, names], index) => index <= 2 || names.length > 0).map(([label, names], index) => <Fragment key={label}><dt>{label}</dt><dd>{names.join(', ') || (index === 1 && !speciesSkillGroups.length ? 'Не даёт навыков' : '—')}</dd></Fragment>)}
      </dl>
      <dl className="hw-facts hw-preview">
        <dt>Пассивное восприятие</dt><dd><b>{skillPreview.passivePerception}</b></dd>
      </dl>
      <div className="hw-block">
        <b className="hw-block-title">Осталось на этом шаге</b>
        {left.length
          ? <ul className="hw-list-box">{left.map((tab) => <li key={tab.id}><span>{tab.label}</span><b>{tab.counter}</b></li>)}</ul>
          : <p className="hw-caption">Всё выбрано.</p>}
      </div>
      <p className="hw-caption">Рядом с навыком указан итоговый бонус проверки. Бонус мастерства {signed(levelOnePreview.proficiency)} уже учтён для выбранных навыков.</p>
    </>
  }

  type EquipmentGroup = { id: string; label: string; count: number; options: Array<{ id: string; label: string; summary?: string; items?: Array<{ name?: string; quantity?: number; catalog_id?: string }>; narrative_items?: Array<{ name?: string; quantity?: number; type?: string }> }> }
  // Название — своё или из каталога покупок по catalog_id; вещь без названия
  // даёт пустую строку, и списки её отбрасывают (filter(Boolean)).
  const itemLabel = (item: { name?: string; quantity?: number; catalog_id?: string }) => {
    const name = starterItemName(item, catalog.starting_wealth?.items ?? [])
    return name ? `${name}${(item.quantity ?? 1) > 1 ? ` ×${item.quantity}` : ''}` : ''
  }
  const fixedItems = (items: Array<{ name?: string; quantity?: number; catalog_id?: string }>) =>
    items.flatMap((item) => {
      const label = itemLabel(item)
      return label ? [{ id: item.catalog_id || label, label }] : []
    })
  const starterFixedItems = fixedItems([...(starterProfile?.fixed_items ?? []), ...(starterProfile?.fixed_narrative_items ?? [])])
  const starterFixedLabels = starterFixedItems.map((item) => item.label)
  const previewSpeed = creationSpeed({
    base: speciesOption?.base_speed ?? 0,
    strength: finalAbilities.str,
    bonus: Number(featPreview?.ok ? featPreview.benefits?.speed_bonus ?? 0 : 0),
    ignorePenalty: speciesOption?.mechanics?.ignore_armor_speed_penalty === true,
    items: draft.equipmentMode === 'wealth' ? [] : [
      ...(starterProfile?.fixed_items ?? []),
      ...starterGroups.flatMap(group => group.options.flatMap(option =>
        draft.starterEquipmentChoices[group.id]?.includes(option.id) ? option.items ?? [] : [])),
    ],
  })
  const backgroundStarter = catalog.starter_equipment?.backgrounds?.find((entry) => entry.background_id === draft.backgroundId)
  const backgroundEquipmentGroups: EquipmentGroup[] = backgroundStarter?.choice_groups ?? []
  const chosenBackgroundItems = backgroundEquipmentGroups.flatMap((group) => group.options.filter((option) => (draft.backgroundEquipmentChoices[group.id] ?? []).includes(option.id)).map((option) => option.label))
  const backgroundFixedItems = fixedItems([...(backgroundStarter?.fixed_items ?? []), ...(backgroundStarter?.fixed_narrative_items ?? [])])
  const backgroundFixed = backgroundFixedItems.map((item) => item.label)
  /** Снаряжение на итоге — те же строки, что в панели шага снаряжения. */
  const reviewKit = draft.equipmentMode === 'wealth' ? purchaseLabels : [
    ...starterFixedLabels,
    ...starterGroups.flatMap((group) => group.options.filter((option) => (draft.starterEquipmentChoices[group.id] ?? []).includes(option.id)).map((option) => option.label)),
    ...(backgroundFixed.length + chosenBackgroundItems.length > 0 ? [...backgroundFixed, ...chosenBackgroundItems] : selectedBackground?.equipment?.summary ? [selectedBackground.equipment.summary] : []),
    ...((selectedBackground?.equipment?.gold ?? 0) > 0 ? [`${selectedBackground?.equipment?.gold} зм`] : []),
  ]

  /** Выбор варианта группы: при одном варианте из группы — замена, иначе — переключение. */
  const chooseEquipment = (field: 'starterEquipmentChoices' | 'backgroundEquipmentChoices', group: EquipmentGroup, id: string) => {
    setDraft((current) => {
      const selected = current[field][group.id] ?? []
      const next = group.count === 1 ? [id] : selected.includes(id) ? selected.filter((entry) => entry !== id) : [...selected, id].slice(-group.count)
      return { ...current, [field]: { ...current[field], [group.id]: next } }
    })
    setError('')
  }

  /* Длинная группа «оружие и щит или два оружия» — в два шага: сначала вид
     комплекта, потом какое оружие. Оба шага сводятся к тому же id варианта
     каталога, документ импорта не меняется. */
  const renderLoadoutPicker = (group: EquipmentGroup, field: 'starterEquipmentChoices' | 'backgroundEquipmentChoices', split: NonNullable<ReturnType<typeof splitLoadoutOptions>>) => {
    const selectedId = draft[field][group.id]?.[0] ?? ''
    const selectedPair = split.pair.find((entry) => entry.optionId === selectedId)
    const mode = selectedPair || !split.shield.length ? 'pair' : 'shield'
    const setMode = (next: 'shield' | 'pair') => {
      setFirstWeapon('')
      const pool = next === 'shield' ? split.shield.map((entry) => entry.optionId) : split.pair.map((entry) => entry.optionId)
      if (!pool.includes(selectedId) && pool[0]) chooseEquipment(field, group, pool[0])
    }
    const firstWeapons = [...new Map(split.pair.flatMap((entry) => entry.weapons).map((weapon) => [weapon.id, weapon])).values()]
    const pairFirst = selectedPair?.weapons.find((weapon) => weapon.id === firstWeapon)?.id ?? selectedPair?.weapons[0].id ?? firstWeapons[0]?.id ?? ''
    const partners = split.pair.filter((entry) => entry.weapons.some((weapon) => weapon.id === pairFirst))
      .map((entry) => ({ optionId: entry.optionId, weapon: entry.weapons[0].id === pairFirst ? entry.weapons[1] : entry.weapons[0] }))
    return <>
      <div className="hw-choice-grid" role="radiogroup" aria-label={`${group.label}: вид комплекта`}>
        {split.shield.length > 0 && <button type="button" role="radio" className="hw-card hw-illustrated" aria-checked={mode === 'shield'} onClick={() => setMode('shield')}>
          <ChoiceLabel kind="equipment" entry={{ id: 'shield', label: 'Оружие и щит', summary: 'Щит повышает класс доспеха.' }} />
        </button>}
        {split.pair.length > 0 && <button type="button" role="radio" className="hw-card hw-illustrated" aria-checked={mode === 'pair'} onClick={() => setMode('pair')}>
          <ChoiceLabel kind="equipment" entry={{ id: 'two-shortswords', label: 'Два оружия', caption: 'Два предмета без щита.' }} />
        </button>}
      </div>
      {mode === 'shield'
        ? <EquipmentPicker title="Оружие со щитом" selected={[selectedId]}
            options={split.shield.map(({ optionId, weapon }) => ({ id: optionId, label: weapon.name, artId: weapon.id }))}
            onChoose={(id) => chooseEquipment(field, group, id)} />
        : <>
          <b className="hw-block-title">Первое оружие</b>
          <EquipmentPicker title="Первое оружие" selected={[pairFirst]}
            options={firstWeapons.map((weapon) => ({ id: weapon.id, label: weapon.name }))}
            onChoose={(id) => {
              const option = split.pair.find((entry) => entry.weapons.some((weapon) => weapon.id === id))
              if (option) {
                setFirstWeapon(id)
                chooseEquipment(field, group, option.optionId)
              }
            }} />
          <b className="hw-block-title">Второе оружие</b>
          <EquipmentPicker title="Второе оружие" selected={[selectedId]}
            options={partners.map(({ optionId, weapon }) => ({ id: optionId, label: weapon.name, artId: weapon.id }))}
            onChoose={(id) => { setFirstWeapon(pairFirst); chooseEquipment(field, group, id) }} />
        </>}
    </>
  }

  /** Группа снаряжения: номер, счётчик и карточки вариантов; длинная — двухшаговым выбором. */
  const renderEquipmentGroup = (group: EquipmentGroup, number: number, field: 'starterEquipmentChoices' | 'backgroundEquipmentChoices') => {
    const selected = draft[field][group.id] ?? []
    const split = group.options.length > 6 && group.count === 1 ? splitLoadoutOptions(group.options) : null
    return <section key={`${field}-${group.id}`} className="hw-panel" aria-label={group.label}>
      <header><b>{number} · {group.label}{field === 'backgroundEquipmentChoices' ? ' · предыстория' : ''}</b><span aria-live="polite">{group.options.length === 1 ? 'всегда в наборе' : `выбрано ${selected.length} из ${group.count}`}</span></header>
      {split ? renderLoadoutPicker(group, field, split)
        : <EquipmentPicker title={group.label} selected={selected}
            options={group.options.map((option) => ({
              ...option,
              artId: option.items?.length === 1 ? option.items[0].catalog_id : option.id,
              contents: [...(option.items ?? []).map(itemLabel), ...(option.narrative_items ?? []).map(itemLabel)].filter(Boolean).join(' · '),
            }))}
            onChoose={(id) => chooseEquipment(field, group, id)} />}
    </section>
  }

  /** Снаряжение: только вещи и деньги. КД, атаки и вес посчитает лист при создании. */
  const renderEquipmentAside = (): ReactNode => {
    const chosenClassItems = starterGroups.flatMap((group) => group.options.filter((option) => (draft.starterEquipmentChoices[group.id] ?? []).includes(option.id)).map((option) => option.label))
    const gold = selectedBackground?.equipment?.gold ?? 0
    return <>
      <span className="hw-kicker">ГЕРОЙ В ЭТОМ СНАРЯЖЕНИИ</span>
      {draft.equipmentMode === 'wealth'
        ? <dl className="hw-facts">
          <dt>Покупки</dt><dd>{purchaseLabels.join(', ') || '—'}</dd>
          <dt>Деньги</dt><dd>{wealthRoll && !wealthRollForOtherClass ? `осталось ${goldLabel(purchaseBudget.remainingCp ?? 0)}` : 'после броска'}</dd>
        </dl>
        : <dl className="hw-facts">
          <dt>От класса</dt><dd>{[...starterFixedLabels, ...chosenClassItems].join(', ') || (starterProfile ? '—' : 'набор определит сервер')}</dd>
          {(backgroundFixed.length > 0 || chosenBackgroundItems.length > 0 || selectedBackground?.equipment?.summary) && <><dt>От предыстории</dt><dd>{[...backgroundFixed, ...chosenBackgroundItems].join(', ') || selectedBackground?.equipment?.summary}</dd></>}
          {gold > 0 && <><dt>Деньги</dt><dd>{gold} зм</dd></>}
        </dl>}
      <p className="hw-caption">Класс доспеха, атаки и вес посчитает лист при создании — они зависят от того, что герой наденет.</p>
    </>
  }

  /* Магия: поиск и фильтр действуют только на показ — лимиты и счётчики
     считаются по полному списку. «Исполняются в бою» — карточки, которые
     движок не блокирует (mechanicsSupportPresentation). */
  type SpellEntry = (typeof cantrips)[number]
  const spellFilterOptions: Array<[string, string]> = [
    ['all', 'Все'],
    ...(cantrips.length > 0 && leveledSpells.length > 0 ? [['cantrip', 'Заговоры'], ['level1', '1 круг']] as Array<[string, string]> : []),
    ['combat', 'Исполняются в бою'],
  ]
  const shownSpells = [...visibleCantrips, ...visibleLeveledSpells].filter((spell) => {
    if (spellFilter === 'cantrip') return spell.level === 0
    if (spellFilter === 'level1') return spell.level === 1
    if (spellFilter === 'combat') return !mechanicsSupportPresentation(spell.mechanics_support).blocked || draft.knownSpellIds.includes(spell.id) || draft.preparedSpellIds.includes(spell.id)
    return true
  })

  const spellChoice = (spell: SpellEntry) => ({
    id: spell.id, name: spell.name, level: spell.level, castingTime: spell.casting_time,
    rangeText: spell.range_text, mechanicsSupport: spell.mechanics_support, description: spell.description,
  })
  const renderSpellPool = (title: string, chosen: SpellEntry[], limit: number, prepared = false) =>
    <span className={chosen.length < limit && !prepared ? 'missing' : ''}>
      {title} <b aria-live="polite">{chosen.length}/{limit}</b>
    </span>

  /** Главные характеристики класса: из каталога PHB, иначе ведущая из подсказок мастера. */
  const primaryAbilitiesFor = (classId: string): Array<(typeof abilityIds)[number]> => {
    const fromCatalog = catalog.phb?.classes.find((entry) => entry.id === classId)?.primary_abilities
    const listed = Array.isArray(fromCatalog) ? fromCatalog.map(String).filter((id): id is (typeof abilityIds)[number] => (abilityIds as readonly string[]).includes(id)) : []
    return listed.length ? listed : PRIMARY_ABILITY[classId] ? [PRIMARY_ABILITY[classId]] : []
  }

  /** Класс: описание, таблица и то, что из каталога предстоит выбрать дальше. */
  const renderClassAside = (classOption: CharacterCreationCatalog["classes"][number]): ReactNode => {
    if (!classOption) return null
    const milestones = classMilestones(classOption.id, classOption.subclass_level, catalog.ruleset_id)
    const phbClass = catalog.phb?.classes.find(entry => entry.id === classOption.id)
    const copy = CLASS_COPY[classOption.id]
    const primary = primaryAbilitiesFor(classOption.id)
    const rules = classOption.spell_selection
    const firstCircle = rules?.spells.filter((spell) => spell.level === 1).length ?? 0
    const upcoming: Array<[string, string]> = [
      ...(classOption.class_skills ? [[`Навыки класса`, `${classOption.class_skills.choice_count} из ${classOption.class_skills.options.length}`] as [string, string]] : []),
      [milestones.title, milestones.choice],
      ...(milestones.magic ? [['Магия', milestones.magic] as [string, string]] : []),
      ...classOption.feature_choice_groups.map((group) => [group.name, `${group.choiceCount} из ${group.options.length}`] as [string, string]),
      ...(rules && rules.cantrips > 0 ? [['Заговоры', String(rules.cantrips)] as [string, string]] : []),
      ...(rules && firstCircle > 0 && rules.mode === 'known' && rules.spellsKnown > 0 ? [['Заклинания 1 круга', String(rules.spellsKnown)] as [string, string]] : []),
      ...(rules && firstCircle > 0 && rules.mode === 'spellbook' && rules.spellbookMinimum > 0 ? [['Книга заклинаний', String(rules.spellbookMinimum)] as [string, string]] : []),
      ...(rules && firstCircle > 0 && rules.mode === 'prepared' ? [['Подготовка заклинаний', 'каждый день'] as [string, string]] : []),
    ]
    return <>
      <dl className="hw-facts">
        {classOption.hit_die && <><dt>Хиты</dt><dd>к{classOption.hit_die} · на 1 уровне {classOption.hit_die} + Тел</dd></>}
        {primary.length > 0 && <><dt>Главная</dt><dd>{primary.map((ability) => abilityLabels[ability]).join(' или ')}</dd></>}
        {(classOption.saving_throws?.length ?? 0) > 0 && <><dt>Спасброски</dt><dd>{classOption.saving_throws?.map((ability) => abilityLabels[ability]).join(', ')}</dd></>}
        {phbClass && <><dt>Доспехи</dt><dd>{armorProficiencyLabel(phbClass.armor_proficiencies)}</dd></>}
        {phbClass && <><dt>Оружие</dt><dd>{weaponProficiencyLabel(phbClass.weapon_proficiencies)}</dd></>}
      </dl>
      {upcoming.length > 0 && <div className="hw-block">
        <b className="hw-block-title">Что выберете дальше</b>
        <ul className="hw-list-box">{upcoming.map(([label, value]) => <li key={label}><span>{label}</span><b>{value}</b></li>)}</ul>
      </div>}
      {milestones.difference && <p className="hw-caption">{milestones.difference}</p>}
      {copy && <div className="hw-note good"><b>Подойдёт, если</b><span>{copy.fit}</span></div>}
    </>
  }

  /* Итог: каждый шаг с отметкой и тем, чего на нём не хватает, с переходом.
     Шаг магии, выпавший из потока, остаётся строкой с прочерком. */
  const renderReviewAside = (): ReactNode => <>
    <section className={`creation-review-checklist${missingCount ? '' : ' ready'}`} aria-label="Перед созданием">
      <header><span>Перед созданием</span><b role="status">{missingCount ? `${plural(missingCount, ['остался', 'осталось', 'осталось'])} ${missingCount} ${plural(missingCount, ['шаг', 'шага', 'шагов'])}` : 'всё готово'}</b></header>
      <ul>{allSteps.map((entry) => {
        const item = checklist.find((candidate) => candidate.id === entry.id)
        if (!item) return <li key={entry.id} className="skipped"><i aria-hidden="true">–</i><span><b>{entry.title}</b><small>{skippedMagic || 'нет на 1 уровне'}</small></span></li>
        return <li key={item.id} className={item.done ? 'done' : 'missing'}>
          <i aria-hidden="true">{item.done ? <Check size={12} /> : '!'}</i>
          <span><b>{item.title}</b>{!item.done && <small>{item.message}</small>}</span>
          {!item.done && item.id !== 'identity' && <button type="button" className="game-action is-compact" aria-label={`Перейти к шагу «${item.title}»`} onClick={() => { setError(''); setStep(item.id as CreationStepId) }}>Перейти</button>}
        </li>
      })}</ul>
    </section>
    <p className="hw-caption">После создания героя развивают повышением уровня.</p>
  </>

  const renderAside = (): ReactNode => currentStep === 'class' ? (showBranches && classOption ? renderClassAside(classOption) : null) : currentStep === 'race' ? renderRaceAside() : currentStep === 'background' ? renderBackgroundAside() : currentStep === 'abilities' ? renderAbilitiesAside() : currentStep === 'proficiencies' ? renderProficienciesAside() : currentStep === 'equipment' ? renderEquipmentAside() : currentStep === 'magic' ? null : currentStep === 'identity' ? renderReviewAside() : <>
    <h3 className="hw-aside-title">{selectedSpecies}</h3>
    <dl className="hw-facts">
      {look && <><dt>Рост</dt><dd>{look.heightCm} см</dd></>}
      {speciesOption && <><dt>Скорость</dt><dd>{previewSpeed} фт.</dd></>}
    </dl>
    <p className="hw-caption">Для поворота потяните модель в сторону или используйте стрелки на клавиатуре.</p>
  </>

  const rulesetLabel = catalog.ruleset_id === 'dnd_5e_2014' ? 'D&D 5E 2014' : 'D&D 2024'
  const currentIssue = validateStep()
  const previousStep = steps[currentStepIndex - 1]
  const previousTarget = previousProfTab ?? previousStep
  const nextTarget = nextProfTab ?? steps[currentStepIndex + 1]
  /** Под названием шага в колонке — уже сделанный выбор или то, что предстоит. */
  const stepSummary = (id: CreationStepId, reached: boolean): string => {
    if (id === 'class') return classOption?.label ?? 'не выбран'
    if (id === 'race') return selectedSpecies || 'не выбрана'
    if (id === 'appearance' && reached && look) return `${look.heightCm} см`
    if (id === 'background') return selectedBackground?.name ?? 'не выбрана'
    if (id === 'abilities') return reached && abilityIds.every((ability) => draft.abilities[ability])
      ? abilityIds.filter((ability) => classKeyAbilities.includes(ability) || ability === 'con').slice(0, 3).map((ability) => `${abilityShortLabels[ability]} ${finalAbilities[ability]}`).join(' · ')
      : 'не распределены'
    if (id === 'magic' && reached && draft.knownSpellIds.length > 0) return `выбрано ${draft.knownSpellIds.length}`
    if (id === 'identity') return draft.character.trim() || 'имя и проверка'
    return steps.find((entry) => entry.id === id)?.description ?? ''
  }

  // До выбора расы показываем класс на нейтральной модели. Этот облик
  // не попадает в черновик, прибавки, сводку или команду импорта.
  const previewLook = look ?? (!draft.speciesOptionId ? appearanceChoices('human')?.presets[0].look : undefined)
  const preview = {
    classId: draft.classId, speciesId: draft.speciesOptionId || 'human', raceId: selectedRaceId, name: draft.character,
    equipmentIds: draft.equipmentMode === 'wealth' ? draft.purchases.map((item) => item.id) : [
      ...starterGroups.flatMap((group) => group.options.filter((option) => draft.starterEquipmentChoices[group.id]?.includes(option.id))
        .flatMap((option) => option.items?.length ? option.items.map((item) => item.catalog_id ?? option.id) : [option.id])),
      ...(starterProfile?.fixed_items ?? []).flatMap((item) => item.catalog_id ? [item.catalog_id] : []),
    ],
  }
  return (
    <div className="character-creation-backdrop creation-forge-backdrop">
      <section className="hero-wizard hero-forge creation-forge" role="dialog" aria-modal="true" aria-labelledby="character-creation-title">
        <header className="hw-header hf-header">
          <div className="creation-brand">
            <h2 id="character-creation-title"><span className="visually-hidden">Создание персонажа · </span>Сказание</h2>
            <small>{rulesetLabel} · Место {slotLabel}</small>
          </div>
          <nav className="hw-steps" aria-label="Шаги создания персонажа">
          {allSteps.map((entry) => {
            const index = steps.findIndex((flow) => flow.id === entry.id)
            if (index < 0) return <button type="button" key={entry.id} className="hw-step skipped" disabled title={skippedMagic || 'На 1 уровне у этого класса нет выбора заклинаний'}>
              <i aria-hidden="true">–</i>
              <span><b>{entry.title}</b><small>{skippedMagic || 'нет на 1 уровне'}</small></span>
            </button>
            // Галочка — только у шагов до первого незавершённого: после смены
            // класса сброшенные навыки и заклинания не прячутся за «готово».
            const verified = firstIncompleteIndex < 0 || index < firstIncompleteIndex
            const attention = index === firstIncompleteIndex && index < furthestStepIndex && entry.id !== currentStep
            const done = index < furthestStepIndex && verified
            const state = entry.id === currentStep ? 'current' : attention ? 'attention' : done ? 'done' : 'ahead'
            return <button type="button" key={entry.id} className={`hw-step ${state}`} aria-label={entry.title} aria-current={entry.id === currentStep ? 'step' : undefined} title={attention ? validateStepFor(entry.id) : stepSummary(entry.id, index <= furthestStepIndex)} disabled={index > furthestStepIndex} onClick={() => { setError(''); setStep(entry.id) }}>
              <i aria-hidden="true">{attention ? '!' : done ? <Check size={13} /> : index > furthestStepIndex ? <LockKeyhole size={12} /> : index + 1}</i>
              <span><b>{entry.title}</b><small>{attention ? 'нужно внимание' : stepSummary(entry.id, index <= furthestStepIndex)}</small></span>
            </button>
          })}
          </nav>
          <button type="button" className="game-action is-icon" onClick={onClose} aria-label="Закрыть мастер" title="Закрыть"><X size={18} /></button>
        </header>
        <div className="hf-body" data-step={currentStep}>
        <main ref={mainRef} className="hw-main hf-options">
          {currentStep === 'class' && <>
            {!showBranches && <div className="creation-class-heading">
              <h3 className="hf-section-title">Класс героя</h3>
              {pilotEnabled && pilotBuilds.length > 0 && player.characterSetupRequired && <details className="creation-presets" open={Boolean(selectedPilotBuild)}>
                <summary>Готовый герой</summary>
                <section className="hw-pilots" aria-label="Готовые листы первой партии">
                  <header><b>Готовый лист для первой партии</b><span>Асстохан · {astohanPilotTargetLevel}-й уровень · только проверенные действия</span></header>
                  <div>{pilotBuilds.map((recipe) => <button
                    key={recipe.id}
                    type="button"
                    className="hw-card"
                    aria-pressed={selectedPilotBuild?.id === recipe.id}
                    onClick={() => applyPilotBuild(recipe)}
                  ><strong>{recipe.label}</strong><small>{recipe.exposed_actions.length} проверенных действий · {recipe.class === 'paladin' ? 'подготовка после создания' : 'без заклинаний'}</small></button>)}</div>
                </section>
              </details>}
            </div>}
            {classOption && showBranches ? <SubclassBook classId={draft.classId} classNameRu={classOption.label} level={classOption.subclass_level}
                player={player} policy={catalog.catalog_policy} rulesetId={catalog.ruleset_id}
                options={classOption.subclasses} value={draft.subclass} locked />
              : <ClassPicker options={catalog.classes.map(entry => ({
                id: entry.id, name: entry.label, description: CLASS_COPY[entry.id]?.description, renderFacts: () => renderClassAside(entry),
              }))} value={draft.classId} onChange={selectClass} />}
          </>}
          {currentStep === 'race' && <>
            <div className="hw-main-head hw-origin-heading">
              <h3>Раса</h3>
              {speciesOption && originJump(true)}
              <input type="search" value={raceQuery} aria-label="Поиск по расе, подрасе или книге" placeholder="Раса, подраса или книга" onChange={(event) => setRaceQuery(event.target.value)} />
            </div>
            {!matchingRaces.length && <p role="status" className="hw-caption">Совпадений нет. Попробуйте другое название или очистите поиск.</p>}
            <div className="hw-race-grid" role="radiogroup" aria-label="Выбор расы">
              {matchingRaces.map((choice) => {
                const selected = selectedRaceChoice?.id === choice.id
                return <button
                  key={choice.id}
                  type="button"
                  role="radio"
                  className="hw-card hw-race-card"
                  aria-checked={selected}
                  {...originEvents({ race: choice })}
                  onClick={() => selectRaceChoice(choice)}
                >
                  <SpeciesEmblem speciesId={choice.id === 'human-variant' ? choice.id : choice.raceId} label={choice.label} />
                  <b>{choice.label}</b>
                </button>
              })}
            </div>
            {selectedRaceChoice && subraceOptions.length > 0 && <section ref={subracesRef} className="hw-subraces" aria-label={`Подраса: ${selectedRaceChoice.label}`}>
              <header><b>Подраса: {selectedRaceChoice.label}</b><span>у каждой свои особенности</span></header>
              <div role="radiogroup" aria-label="Выбор подрасы">
                {subraceOptions.map((entry) => {
                  const extra = bonusSource === 'species' ? subraceBonusLabel(selectedRaceChoice, entry) : ''
                  const chosen = draft.speciesOptionId === entry.id
                  return <button
                    key={entry.id}
                    type="button"
                    role="radio"
                    className="hw-card"
                    aria-checked={chosen}
                    {...originEvents({ species: entry })}
                    onClick={() => selectSpecies(entry)}
                  >
                    {/* Подраса подставляется сама — подпись говорит, какая из них выбрана. */}
                    <b>{entry.subrace_label ?? entry.label}{chosen && <>{' '}<span className="hw-tag accent">выбрана</span></>}</b>
                    {extra && <small className="hw-accent">{extra}</small>}
                    {entry.trait_summaries?.[0] && <small>{entry.trait_summaries[0]}</small>}
                  </button>
                })}
              </div>
            </section>}
          </>}
          {currentStep === 'appearance' && looks && look && <AppearanceEditor
            choices={looks} value={look} preview={preview} portrait={portrait} setPortrait={setPortrait}
            onChange={(nextLook) => patch('looks', { ...draft.looks, [draft.speciesOptionId]: nextLook })} />}
          {currentStep === 'background' && <>
            <div className="hw-main-head hw-origin-heading"><h3>Предыстория</h3>{selectedBackground && originJump(true)}</div>
            <div className="hw-bg-grid" role="radiogroup" aria-label="Выбор предыстории">
              {backgroundOptions.map((option) => {
                const chosen = draft.backgroundId === option.id
                return <button
                  key={option.id}
                  type="button"
                  role="radio"
                  className="hw-card hw-bg-card"
                  aria-checked={chosen}
                  {...originEvents({ background: option })}
                  onClick={() => selectBackground(option)}
                >
                  <span className="hw-art"><CreationArt kind="background" id={option.id} label={option.name} /></span>
                  <b>{option.name}</b>
                </button>
              })}
            </div>
            {catalog.phb && <button
              type="button"
              className="hw-card hw-bg-custom"
              aria-pressed={draft.customBackground}
              disabled={!baseBackground}
              onClick={() => toggleCustomBackground(!draft.customBackground)}
            >
              <span className="hw-art"><CreationArt kind="background" id="custom" label="Своя предыстория" /></span>
              <b>Своя предыстория</b>
              <small>{baseBackground
                ? `Два любых навыка и особенность от любой готовой; вещи — от «${baseBackground.name}».`
                : 'Сначала выберите готовую предысторию — от неё останутся вещи.'}</small>
            </button>}
            {draft.customBackground && baseBackground && <section className="hw-panel" aria-label="Своя предыстория">
              <label className="hw-field"><span>Название предыстории</span><input value={draft.customBackgroundName} onChange={(event) => patch('customBackgroundName', event.target.value)} /></label>
              <div className="hw-block">
                <b className="hw-block-title">Два навыка предыстории <span className="hw-count" aria-live="polite">{draft.customBackgroundSkills.length} из 2</span></b>
                <div className="hw-filters" role="group" aria-label="Навыки своей предыстории">{allSkills.map((skill) => <button
                  key={skill.id}
                  type="button"
                  className="hw-chip"
                  aria-pressed={draft.customBackgroundSkills.includes(skill.id)}
                  onClick={() => setDraft((current) => stripRepeatedClassSkills({ ...current, customBackgroundSkills: toggleBounded(current.customBackgroundSkills, skill.id, 2) }))}
                >{skill.name}</button>)}</div>
              </div>
              <div className="hw-field-row">
                <label className="hw-field"><span>Инструменты и языки</span><select value={draft.customToolCount} onChange={(event) => {
                  const count = Number(event.target.value)
                  setDraft((current) => ({ ...current, customToolCount: count,
                    backgroundTools: (catalog.backgrounds?.customization?.tool_options ?? []).slice(0, count).map((entry) => entry.id),
                    backgroundLanguages: (catalog.backgrounds?.language_options ?? []).filter((entry) => !speciesLanguages.has(entry.id)).slice(0, 2 - count).map((entry) => entry.id),
                  }))
                }}><option value={0}>Два языка</option><option value={1}>Один язык и один инструмент</option><option value={2}>Два инструмента</option></select></label>
                <label className="hw-field"><span>Особенность предыстории</span><select value={draft.customFeatureBackground} onChange={(event) => { patch('customFeatureBackground', event.target.value); patch('customVariant', '') }}>
                  {backgroundOptions.map((entry) => <option key={entry.id} value={entry.id}>{entry.feature?.name ?? entry.name}</option>)}
                </select></label>
                <label className="hw-field"><span>Вариант предыстории</span><select value={draft.customVariant} onChange={(event) => patch('customVariant', event.target.value)}><option value="">Основной вариант</option>
                  {catalog.backgrounds?.customization?.variants.filter((entry) => entry.backgroundId === draft.customFeatureBackground).map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
                </select></label>
              </div>
            </section>}
            {selectedBackground && bonusSource === 'background' && <section className="hw-panel" aria-label="Прибавки предыстории">
              <header><b>Прибавки к характеристикам</b><span aria-live="polite">{originBonusReady ? 'готово' : 'выберите раскладку'}</span></header>
              {abilityModes.length > 1 && <div className="hw-filters" role="group" aria-label="Раскладка прибавок">
                {abilityModes.map((mode) => <button
                  key={mode.id}
                  type="button"
                  className="hw-chip"
                  aria-pressed={draft.backgroundAbilityMode === mode.id}
                  onClick={() => setAbilityMode(mode.id)}
                >{mode.label}</button>)}
              </div>}
              <div className="hw-ability-picks">
                {selectedBackground.abilityOptions.map((ability) => {
                  const index = draft.backgroundAbilities.indexOf(ability)
                  return <button
                    key={ability}
                    type="button"
                    className="hw-card"
                    aria-pressed={index >= 0}
                    onClick={() => toggleOriginAbility(ability)}
                  >
                    <span>{abilityLabels[ability as keyof typeof abilityLabels]}</span>
                    <b>{index >= 0 ? `+${originIncreases[index] ?? 1}` : '—'}</b>
                  </button>
                })}
              </div>
              <p className="hw-caption">Порядок нажатия задаёт, какая характеристика получит большую прибавку.</p>
            </section>}
            {selectedBackground && toolChoiceCount > 0 && <section className="hw-panel" aria-label="Инструменты предыстории">
              <header><b>{selectedBackground.name}: инструменты</b><span aria-live="polite">выбрано {draft.backgroundTools.length} из {toolChoiceCount}</span></header>
              <div className="hw-choice-gallery">
                {(selectedBackground.toolChoice?.options ?? []).map((entry) => <button
                  key={entry.id}
                  type="button"
                  className="hw-card hw-illustrated"
                  aria-pressed={draft.backgroundTools.includes(entry.id)}
                  onClick={() => toggleBackgroundChoice('backgroundTools', entry.id, toolChoiceCount)}
                ><ChoiceLabel kind="tool" entry={{ id: entry.id, label: entry.name }} /></button>)}
              </div>
            </section>}
            {selectedBackground && languageChoiceCount > 0 && <section className="hw-panel" aria-label="Языки предыстории">
              <header><b>{selectedBackground.name}: языки</b><span aria-live="polite">выбрано {draft.backgroundLanguages.length} из {languageChoiceCount}</span></header>
              <div className="hw-choice-gallery">
                {(catalog.backgrounds?.language_options ?? []).map((entry) => {
                  const known = speciesLanguages.has(entry.id) && !draft.backgroundLanguages.includes(entry.id)
                  return <button
                    key={entry.id}
                    type="button"
                    className="hw-card hw-illustrated"
                    aria-pressed={draft.backgroundLanguages.includes(entry.id)}
                    disabled={known}
                    aria-label={known ? `${entry.name}: уже известен от расы` : undefined}
                    onClick={() => toggleBackgroundChoice('backgroundLanguages', entry.id, languageChoiceCount)}
                  ><ChoiceLabel kind="language" entry={{ id: entry.id, label: entry.name }} reason={known ? 'Уже известен от расы' : undefined} /></button>
                })}
              </div>
            </section>}
          </>}
          {currentStep === 'abilities' && <>
            <div className="hw-main-head">
              <h3>Характеристики</h3>
              {abilityMethodTabs.length > 1 && <div className="hw-tabs" role="tablist" aria-label="Способ определения характеристик">
                {abilityMethodTabs.map(([method, label]) => <button
                  key={method}
                  type="button"
                  role="tab"
                  className="hw-tab"
                  aria-selected={draft.abilityMethod === method}
                  onClick={() => setAbilityMethod(method)}
                >{label}</button>)}
              </div>}
            </div>
            {adviceOrder.length > 0 && <div className="hw-advice">
              <span>Главные · <b>{adviceOrder.slice(0, 2).map((ability) => abilityShortLabels[ability]).join(', ')}</b></span>
              <button type="button" className="game-action" disabled={adviceValues.length < abilityIds.length} onClick={applyClassAdvice}>Расставить по совету</button>
            </div>}
            {draft.abilityMethod === 'rolled' && <>
              {abilityRollCount < abilityIds.length && <button type="button" className="game-action is-primary hw-roll-button" aria-busy={busy} disabled={busy || !onRollAbilities} onClick={async () => {
                setBusy(true); setError('')
                try { await onRollAbilities?.(abilityRollCount) } catch (error) { setError(error instanceof Error ? error.message : 'Ошибка броска') } finally { setBusy(false) }
              }}>Бросить 4к6 · {abilityRollCount + 1} из 6</button>}
              {abilityRollComplete ? <details className="compact-rolls">
                <summary>Броски · {abilityRoll?.scores.join(' · ')}</summary>
                <AbilityRolls result={abilityRoll} />
              </details> : <AbilityRolls result={abilityRoll} />}
            </>}
            {/* Покупка за очки — кнопками −/+ и полосой бюджета: прежде значение
                выбиралось списком, и о перерасходе мастер говорил только у «Дальше». */}
            {draft.abilityMethod === 'point_buy' ? <section className="creation-point-budget" aria-label="Бюджет покупки">
              <div><small>Осталось очков</small><strong className={pointBuyRemaining === 0 ? 'spent-all' : ''} aria-live="polite">{pointBuyRemaining}<span> из {pointBuyBudget}</span></strong></div>
              <div className="creation-point-cells" role="img" aria-label={`Потрачено ${pointBuySpent} из ${pointBuyBudget} очков`}>
                {Array.from({ length: pointBuyBudget }, (_, index) => <i key={index} className={index < pointBuySpent ? 'spent' : ''} />)}
              </div>
              <p>До 13 — по 1 очку, за 14 и 15 — по 2.</p>
            </section>
              : <p className="hw-method-note">{draft.abilityMethod === 'rolled' && !abilityRollComplete ? `Сначала сделайте все шесть бросков (${abilityRollCount}/6).` : 'Занятые значения меняются местами.'}</p>}
            <div className="hw-ability-grid">{abilityIds.map((ability) => {
              const base = draft.abilities[ability]
              const bonus = originBonusFor(ability)
              const total = finalAbilities[ability]
              const key = classKeyAbilities.includes(ability)
              const up = pointBuyStep({ scores: draft.abilities, ability, delta: 1, costs: pointBuyCosts, budget: pointBuyBudget })
              const down = pointBuyStep({ scores: draft.abilities, ability, delta: -1, costs: pointBuyCosts, budget: pointBuyBudget })
              const info = [abilityHints[ability], key && 'Главная характеристика класса.', base && `Базовое значение — ${base}.`,
                bonus > 0 && `Прибавка ${bonusSource === 'species' ? 'расы' : 'предыстории'} +${bonus}.`,
                draft.abilityMethod === 'point_buy' && (up.ok ? `Следующая ступень стоит ${up.cost} очк.` : up.reason)].filter(Boolean).join(' ')
              return <StatHelp key={ability} className="compact-ability" label={abilityLabels[ability]} hint={info}>
                <section className={`hw-ability-card${key ? ' key' : ''}`} aria-label={abilityLabels[ability]}>
                  <header><span className="hw-art"><CreationArt kind="ability" id={ability} label={abilityLabels[ability]} /></span><b>{abilityLabels[ability]}</b></header>
                  <div className="hw-ability-body">
                    <div className="hw-ability-total"><strong>{total || '—'}</strong><span>{total ? signed(abilityModifier(total)) : ''}</span></div>
                    {draft.abilityMethod === 'point_buy'
                      ? <div className="hw-stepper">
                        <button type="button" aria-label={`Уменьшить: ${abilityLabels[ability]}`} title={down.ok ? undefined : down.reason} disabled={!down.ok} onClick={() => stepAbility(ability, -1)}>−</button>
                        <output aria-label={`${abilityLabels[ability]}, база`}>{base}</output>
                        <button type="button" aria-label={`Увеличить: ${abilityLabels[ability]}`} title={up.ok ? undefined : up.reason} disabled={!up.ok} onClick={() => stepAbility(ability, 1)}>+</button>
                      </div>
                      : <select aria-label={`${abilityLabels[ability]}: значение`} disabled={draft.abilityMethod === 'rolled' && !abilityRollComplete} value={base} onChange={(event) => assignAbility(ability, Number(event.target.value))}><option value={0}>Не выбрано</option>{abilityChoices.map((score) => <option key={score} value={score}>{score}</option>)}</select>}
                  </div>
                  <p className="hw-caption">{!base ? 'Без значения' : `База ${base}${bonus > 0 ? ` + ${bonus} ${bonusSource === 'species' ? 'раса' : 'предыстория'}` : ''}`}</p>
                </section>
              </StatHelp>
            })}</div>
          </>}
          {currentStep === 'proficiencies' && <div className="hw-proficiencies">
            {profTabs.length > 1 && <div className="hw-tabs hw-tabs-wide" role="tablist" aria-label="Разделы владений"
              onKeyDown={(event) => {
                const direction = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0
                if (!direction && event.key !== 'Home' && event.key !== 'End') return
                event.preventDefault()
                const index = direction ? (activeProfTabIndex + direction + profTabs.length) % profTabs.length : event.key === 'Home' ? 0 : profTabs.length - 1
                setProfTab(profTabs[index].id)
                event.currentTarget.querySelectorAll('button')[index]?.focus()
              }}>
              {profTabs.map((tab) => <button
                key={tab.id}
                type="button"
                role="tab"
                id={`hw-prof-tab-${tab.id}`}
                aria-controls="hw-prof-panel"
                className="hw-tab"
                aria-selected={activeProfTab === tab.id}
                tabIndex={activeProfTab === tab.id ? 0 : -1}
                onClick={() => { setError(''); setProfTab(tab.id) }}
              >{tab.label}<small aria-live="polite" className={tab.ready ? 'ready' : ''}>{tab.counter}</small></button>)}
            </div>}
            <div id="hw-prof-panel" role={profTabs.length > 1 ? 'tabpanel' : undefined} aria-labelledby={profTabs.length > 1 ? `hw-prof-tab-${activeProfTab}` : undefined} className="hw-prof-panel">
            {activeProfTab === 'skills' && <>
              {speciesSkillGroups.map(renderSpeciesChoiceGroup)}
              <section className="hw-skill-table" data-missing={!!skillRule && draft.classSkillIds.length !== skillRule.choice_count} aria-label="Классовые навыки">
                <header className="hw-skill-legend">
                  <b>Классовые навыки <span className="hw-count" aria-live="polite">{draft.classSkillIds.length} из {skillRule?.choice_count ?? 0}</span></b>
                  <span>{skillsFull ? 'Чтобы изменить выбор, снимите отметку.' : 'Выберите навыки класса.'}</span>
                </header>
                <div className="hw-skill-grid">{classSkills.map(renderSkill)}</div>
                {automaticSkills.length > 0 && <>
                  <h4>Уже есть · {automaticSkills.length} <small>не занимают выбор класса</small></h4>
                  <div className="hw-skill-grid">{automaticSkills.map(renderSkill)}</div>
                </>}
                {otherSkills.length > 0 && <details>
                  <summary>Остальные навыки вне выбора класса ({otherSkills.length})</summary>
                  <div className="hw-skill-grid">{otherSkills.map(renderSkill)}</div>
                </details>}
              </section>
              {replacementCount > 0 && <section className="hw-panel" data-missing={replacementSkills.length !== replacementCount} aria-label="Замена повторяющихся навыков">
                <header><b>Замена повторяющихся навыков</b><span aria-live="polite">{replacementSkills.length} из {replacementCount}</span></header>
                <p className="hw-caption">Раса и предыстория дают одинаковое владение. Выберите другой навык взамен каждого повтора.</p>
                <div className="hw-filters compact-replacements">{allSkills.filter((skill) => !knownSkills.has(skill.id)).map((skill) => <button
                  key={skill.id} type="button" className="hw-chip" aria-pressed={replacementSkills.includes(skill.id)}
                  onClick={() => patch('backgroundReplacementSkills', toggleBounded(replacementSkills, skill.id, replacementCount))}
                >{skill.name}</button>)}</div>
              </section>}
            </>}
            {activeProfTab === 'features' && <>
              {classOption?.subclass_level === 1 && <section className="hw-panel" data-missing={!draft.subclass} aria-label="Подкласс первого уровня">
                <header><b>{milestones.title} первого уровня</b><span aria-live="polite">{draft.subclass ? 'выбран' : 'выберите один'}</span></header>
                <SubclassBook classId={draft.classId} classNameRu={classOption.label} level={1}
                  player={player} policy={catalog.catalog_policy} rulesetId={catalog.ruleset_id} options={classOption.subclasses} value={draft.subclass} onChange={name => patch('subclass', name)} />
                <p className="hw-caption">Выбор сохраняется в листе. Автоматическое исполнение особенностей подкласса пока частичное.</p>
              </section>}
              {featureGroups.map((group) => <section key={group.id} className="hw-panel" data-missing={group.options.filter(option => draft.selectedFeatureIds.includes(option.id)).length !== group.choiceCount} aria-label={group.name}>
                <header><b>{group.name}</b><span aria-live="polite">{group.options.filter((option) => draft.selectedFeatureIds.includes(option.id)).length} из {group.choiceCount}</span></header>
                <div className="hw-choice-grid">{group.options.map((option) => <button
                  key={option.id} type="button" className="hw-card" aria-pressed={draft.selectedFeatureIds.includes(option.id)}
                  aria-label={FIGHTING_STYLE_COPY[option.id] ? `${option.name}: ${FIGHTING_STYLE_COPY[option.id]}` : option.name}
                  onClick={() => toggleFeature(group, option.id)}
                ><ChoiceSymbol {...option} /><b>{option.name}</b>{FIGHTING_STYLE_COPY[option.id] && <small>{FIGHTING_STYLE_COPY[option.id]}</small>}</button>)}</div>
              </section>)}
              {/* Классовые выборы PHB идут после навыков: мастерство плута
                  выбирается из уже взятых владений, а прежде стояло выше них. */}
              {catalog.phb && phbHasChoices && <PhbCharacterOptions catalog={catalog.phb} classId={draft.classId} subclass={draft.subclass}
                abilities={preFeatAbilities} featContext={featContext} knownLanguageIds={originLanguages} knownSkillIds={[...knownSkills, ...replacementSkills]} knownToolIds={[...knownTools, ...replacementTools]}
                variantHuman={speciesOption?.id === 'human-variant'} value={draft.phb} onChange={(value) => patch('phb', value)} onUpdate={(update) => { setDraft((current) => ({ ...current, phb: update(current.phb) })); setError('') }} />}
            </>}
            {activeProfTab === 'tools' && <>
              {speciesOtherGroups.map(renderSpeciesChoiceGroup)}
              {replacementToolCount > 0 && <section className="hw-panel" data-missing={replacementTools.length !== replacementToolCount} aria-label="Замена повторяющихся инструментов">
                <header><b>Замена повторяющихся инструментов</b><span aria-live="polite">{replacementTools.length} из {replacementToolCount}</span></header>
                <div className="hw-choice-gallery">{catalog.phb?.tools.filter((tool) => !knownTools.has(tool.id)).map((tool) => <button
                  key={tool.id} type="button" className="hw-card hw-illustrated" aria-pressed={replacementTools.includes(tool.id)}
                  onClick={() => patch('backgroundReplacementTools', toggleBounded(replacementTools, tool.id, replacementToolCount))}
                ><ChoiceLabel kind="tool" entry={{ id: tool.id, label: tool.label ?? tool.name ?? tool.id }} /></button>)}</div>
              </section>}
            </>}
            </div>
          </div>}
          {currentStep === 'equipment' && <div className="hw-equipment">
            <div className="hw-main-head">
              <h3>Снаряжение</h3>
              {catalog.phb && <div className="hw-tabs" role="tablist" aria-label="Способ получить снаряжение">
                <button type="button" role="tab" className="hw-tab" aria-selected={draft.equipmentMode === 'standard'} onClick={() => patch('equipmentMode', 'standard')}>Наборы класса</button>
                <button type="button" role="tab" className="hw-tab" aria-selected={draft.equipmentMode === 'wealth'} onClick={() => patch('equipmentMode', 'wealth')}>Золото и покупки</button>
              </div>}
            </div>
            {draft.equipmentMode === 'wealth' && <section className="hw-panel hw-wealth" aria-label="Стартовое богатство">
              <p className="hw-caption">Этот вариант заменяет вещи и деньги класса и предыстории. Купленные предметы можно надеть в инвентаре после создания.</p>
              {!wealthRoll ? <button type="button" className="game-action is-primary" aria-busy={busy} disabled={busy || !onRollWealth} onClick={async () => { setBusy(true); setError(''); try { await onRollWealth?.(draft.classId) } catch (error) { setError(error instanceof Error ? error.message : 'Ошибка броска') } finally { setBusy(false) } }}>Бросить стартовое богатство</button>
                : wealthRollForOtherClass
                  ? <p className="creation-purchase-warning" role="alert">{wealthRollMismatchMessage} <button type="button" className="game-action" onClick={() => patch('equipmentMode', 'standard')}>Взять наборы класса и предыстории</button></p>
                : purchaseBudget.overBudgetCp > 0
                  // Корзина дороже бюджета (например, собрана до броска): такой
                  // черновик дальше не пройдёт, и об этом сказано сразу, с суммой.
                  ? <p className="creation-purchase-warning" role="alert">Получено {wealthRoll.total_gp} зм · потрачено {goldLabel(purchaseTotal)} · корзина дороже бюджета на {goldLabel(purchaseBudget.overBudgetCp)}. Уберите покупки, чтобы идти дальше.</p>
                  : <p className="hw-wealth-budget" aria-live="polite">Получено {wealthRoll.total_gp} зм · потрачено {goldLabel(purchaseTotal)} · осталось {goldLabel(purchaseBudget.remainingCp ?? 0)}</p>}
              <EquipmentPicker title="Предмет" selected={[draft.purchaseId]} onChoose={(id) => patch('purchaseId', id)}
                options={(catalog.starting_wealth?.items ?? []).map((item) => ({ id: item.id, label: item.name, price: goldLabel(item.price_cp) }))} />
              <div className="hw-field-row">
                <label className="hw-field hw-field-narrow"><span>Количество</span><input type="number" min={1} max={1000} value={draft.purchaseQuantity} onChange={(event) => patch('purchaseQuantity', Number(event.target.value))} /></label>
                <button type="button" className="game-action hw-field-button" disabled={!draft.purchaseId || !Number.isInteger(draft.purchaseQuantity) || draft.purchaseQuantity < 1 || purchaseShortfall > 0} aria-describedby={purchaseShortfall > 0 ? 'creation-purchase-shortfall' : undefined} onClick={() => { if (purchaseShortfall > 0) return; setDraft((current) => ({ ...current, purchases: addStartingPurchase(current.purchases, current.purchaseId, current.purchaseQuantity) })); setError('') }}>Добавить покупку</button>
              </div>
              {purchaseShortfall > 0 && <p id="creation-purchase-shortfall" className="creation-purchase-warning" role="status">Не хватает {goldLabel(purchaseShortfall)}: покупка стоит {goldLabel(purchaseCandidatePriceCp * draft.purchaseQuantity)}, в остатке {goldLabel(Math.max(0, purchaseBudget.remainingCp ?? 0))}.</p>}
              {draft.purchases.length > 0 && <ul className="hw-list-box">{draft.purchases.map((item, index) => <li key={index}>
                <span className="hw-illustrated"><ChoiceLabel kind="equipment" entry={{
                  id: item.id, label: `${catalog.starting_wealth?.items.find((entry) => entry.id === item.id)?.name ?? item.id} ×${item.quantity}`,
                }} /></span>
                <button type="button" className="game-action is-compact" onClick={() => { setDraft((current) => ({ ...current, purchases: current.purchases.filter((_, at) => at !== index) })); setError('') }}>Убрать</button>
              </li>)}</ul>}
            </section>}
            {draft.equipmentMode === 'standard' && (!starterProfile ? <div className="hw-note"><b>Набор определит сервер</b><span>Для этой редакции нет отдельных вариантов снаряжения.</span></div> : <>
              {(starterFixedLabels.length > 0 || starterGroups.some((group) => group.options.length === 1)) && <section className="hw-panel" aria-label="Всегда в наборе">
                <header><b>Всегда в наборе</b><span>закреплено классом</span></header>
                <div className="hw-choice-gallery">
                  {starterFixedItems.map((entry, index) =>
                    <span className="hw-illustrated" key={index}><ChoiceLabel kind="equipment" entry={entry} /></span>)}
                  {starterGroups.filter((group) => group.options.length === 1).map((group) =>
                    <span className="hw-illustrated" key={group.id}><ChoiceLabel kind="equipment" entry={group.options[0]} /></span>)}
                </div>
                {starterProfile.summary && <p className="hw-caption">{starterProfile.summary}</p>}
              </section>}
              {starterGroups.filter((group) => group.options.length > 1).map((group, index) => renderEquipmentGroup(group, index + 1, 'starterEquipmentChoices'))}
            </>)}
            {draft.equipmentMode === 'standard' && backgroundFixed.length > 0 && <section className="hw-panel" aria-label="Вещи предыстории">
              <header><b>Вещи предыстории</b><span>{selectedBackground?.name}</span></header>
              <div className="hw-choice-gallery">{backgroundFixedItems.map((entry, index) =>
                <span className="hw-illustrated" key={index}><ChoiceLabel kind="equipment" entry={entry} /></span>)}</div>
            </section>}
            {draft.equipmentMode === 'standard' && backgroundEquipmentGroups.map((group, index) => renderEquipmentGroup(group, starterGroups.filter((entry) => entry.options.length > 1).length + index + 1, 'backgroundEquipmentChoices'))}
          </div>}
          {currentStep === 'magic' && <div className="hw-magic">
            {!spellRules ? <div className="hw-note"><b>На 1 уровне у этого класса нет выбора заклинаний</b><span>Доступ к магии на следующих уровнях зависит от класса и подкласса.</span></div> : <>
              <div className="hf-spell-counts">
                {cantripLimit > 0 && renderSpellPool('Заговоры', cantrips.filter((spell) => draft.knownSpellIds.includes(spell.id)), cantripLimit)}
                {spellRules.mode === 'known' && knownLimit > 0 && renderSpellPool('Заклинания 1 круга', leveledSpells.filter((spell) => draft.knownSpellIds.includes(spell.id)), knownLimit)}
                {spellRules.mode === 'spellbook' && bookLimit > 0 && renderSpellPool('Книга заклинаний', leveledSpells.filter((spell) => draft.knownSpellIds.includes(spell.id)), bookLimit)}
                {(spellRules.mode === 'prepared' || spellRules.mode === 'spellbook') && preparedLimit > 0 && renderSpellPool('Подготовлено', leveledSpells.filter((spell) => draft.preparedSpellIds.includes(spell.id)), preparedLimit, true)}
              </div>
              {domainSpellIds.length > 0 && <p className="hw-caption">
                {domainSpellIds.map((id) => catalog.phb?.spells.find((spell) => spell.id === id)?.name ?? id).join(', ')} — заклинания домена. Они всегда подготовлены и не занимают места.
                {domainCantrip && <> Заговор «{catalog.phb?.spells.find((spell) => spell.id === domainCantrip)?.name ?? domainCantrip}» вы получаете дополнительно.</>}
              </p>}
              <div className="hw-spell-tools">
                <label className="hw-field hw-spell-search">
                  <span className="visually-hidden">Поиск заклинания</span>
                  <input
                    type="search"
                    value={spellSearch}
                    onChange={(event) => setSpellSearch(event.target.value)}
                    placeholder="Название или эффект…"
                    aria-label="Поиск заклинания по названию или эффекту"
                  />
                </label>
                <div className="hw-filters" role="group" aria-label="Фильтр заклинаний">
                  {spellFilterOptions.map(([id, label]) => <button key={id} type="button" className="hw-chip" aria-pressed={spellFilter === id} onClick={() => setSpellFilter(id)}>{label}</button>)}
                </div>
              </div>
              <SpellGrid mode={spellRules.mode} known={draft.knownSpellIds} prepared={draft.preparedSpellIds}
                rulesetId={catalog.ruleset_id} onToggle={toggleSpell}
                full={{
                  cantrips: selectedCantrips >= cantripLimit,
                  learned: selectedKnownSpells >= (spellRules.mode === 'spellbook' ? bookLimit : knownLimit),
                  prepared: draft.preparedSpellIds.length >= preparedLimit,
                }}
                spells={shownSpells.map(spellChoice)} allSpells={[...cantrips, ...leveledSpells].map(spellChoice)}
                resetFilters={() => { setSpellFilter('all'); setSpellSearch('') }} preparationLimit={preparedLimit}
                capacity={cantripLimit + (spellRules.mode === 'known' ? knownLimit : spellRules.mode === 'spellbook' ? bookLimit : preparedLimit)} />
              <p className="hw-caption" aria-live="polite">Показано {shownSpells.length} из {cantrips.length + leveledSpells.length}. Поиск сохраняет выбранные заклинания.</p>
            </>}
          </div>}
          {currentStep === 'identity' && <div className="hw-review">
            {/* Имя — первым полем: на нём автофокус, и без него герой не создаётся.
                Список «перед созданием» — в правой панели (renderReviewAside). */}
            <div className="hw-review-form">
              <label className="hw-field creation-identity-name"><span>Имя героя</span><input aria-label="Имя героя" value={draft.character} onChange={(event) => patch('character', event.target.value)} maxLength={120} placeholder="Как героя зовут за столом" autoFocus /></label>
              <label className="hw-field"><span>Мировоззрение · необязательно</span><select value={draft.alignment} onChange={(event) => patch('alignment', event.target.value)}><option value="">Не определено</option>{['Законопослушный добрый', 'Нейтральный добрый', 'Хаотичный добрый', 'Законопослушный нейтральный', 'Истинно нейтральный', 'Хаотичный нейтральный', 'Законопослушный злой', 'Нейтральный злой', 'Хаотичный злой'].map((value) => <option key={value}>{value}</option>)}</select></label>
              <label className="hw-field"><span>Предыстория и личный мотив</span><textarea aria-label="Предыстория и личный мотив" value={draft.backstory} onChange={(event) => patch('backstory', event.target.value)} maxLength={8000} rows={4} placeholder="Чего хочет герой: долг, месть, поиски…" /></label>
              <label className="hw-field"><span>Внешность и характер</span><textarea aria-label="Внешность и характер" value={draft.appearance} onChange={(event) => patch('appearance', event.target.value)} maxLength={2000} rows={3} placeholder="Пара черт, по которым героя узнают за столом" /></label>
              <details className="hw-review-more" open={Boolean(draft.ideals || draft.bonds || draft.flaws) || undefined}>
                <summary>Идеал, привязанность, слабость</summary>
                <label className="hw-field"><span>Идеал</span><textarea value={draft.ideals} onChange={(event) => patch('ideals', event.target.value)} maxLength={2000} rows={2} /></label>
                <label className="hw-field"><span>Привязанность</span><textarea value={draft.bonds} onChange={(event) => patch('bonds', event.target.value)} maxLength={2000} rows={2} /></label>
                <label className="hw-field"><span>Слабость</span><textarea value={draft.flaws} onChange={(event) => patch('flaws', event.target.value)} maxLength={2000} rows={2} /></label>
              </details>
            </div>
            <section className="creation-review-sheet" aria-label="Лист героя">
              <header>
                <b>{draft.character.trim() || 'Безымянный герой'}</b>
                <span>{[selectedPilotBuild
                  ? `${classOption?.label ?? ''} · ${astohanPilotTargetLevel}-й уровень · ${selectedPilotBuild.subclass}`
                  : advancesRandomly
                    ? `${classOption?.label ?? ''} · ${startLevel}-й уровень · случайное развитие`
                    : `${classOption?.label ?? ''} 1 уровня${draft.subclass ? ` (${draft.subclass})` : ''}`,
                selectedSpecies, look && `${look.heightCm} см`, selectedBackground?.name].filter(Boolean).join(' · ')}</span>
                {look && <button type="button" className="game-action is-compact look-edit" onClick={() => setStep('appearance')}>Изменить внешность</button>}
              </header>
              {!selectedPilotBuild && <dl className="creation-review-vitals">
                {levelOnePreview.hitPoints != null && <div><dt>Хиты</dt><dd>{levelOnePreview.hitPoints}</dd><small>к{classOption?.hit_die} + Тел{hitPointBonus ? ` + ${hitPointBonus}` : ''}</small></div>}
                <div><dt>Инициатива</dt><dd>{signed(levelOnePreview.initiative)}</dd><small>{initiativeBonus ? 'Ловкость и черта' : 'Ловкость'}</small></div>
                {speciesOption?.base_speed && <div><dt>Скорость</dt><dd>{previewSpeed}</dd><small>футов</small></div>}
                <div><dt>Мастерство</dt><dd>{signed(levelOnePreview.proficiency)}</dd><small>1 уровень</small></div>
              </dl>}
              {!selectedPilotBuild && <div className="creation-review-scores">{abilityIds.map((ability) => <div key={ability}><span>{abilityShortLabels[ability]}</span><b>{finalAbilities[ability] || '—'}</b><small>{finalAbilities[ability] ? signed(abilityModifier(finalAbilities[ability])) : ''}</small></div>)}</div>}
              <dl className="creation-review-lists">
                {!selectedPilotBuild && levelOnePreview.savingThrows.length > 0 && <div><dt>Спасброски</dt><dd>{levelOnePreview.savingThrows.map((save) => `${abilityShortLabels[save.ability as (typeof abilityIds)[number]] ?? save.ability} ${signed(save.bonus)}`).join(' · ')}</dd></div>}
                {!selectedPilotBuild && <div><dt>Навыки</dt><dd>{reviewSkills.join(' · ') || '—'}{reviewSkills.length > 0 && ` · пассивное восприятие ${skillPreview.passivePerception}`}</dd></div>}
                <div><dt>Снаряжение</dt><dd>{reviewKit.join(', ') || 'набор определит сервер'}</dd></div>
                {reviewSpells.length > 0 && <div><dt>Заклинания</dt><dd>{reviewSpells.join(', ')}</dd></div>}
              </dl>
              <p><ShieldCheck size={14} />{selectedPilotBuild
                ? 'Итоговые характеристики и бонусы появятся в листе героя после создания.'
                : advancesRandomly
                ? `Здесь — первый уровень. Подкласс, улучшения и заклинания уровней 2–${startLevel} выберутся случайно, а проверит и посчитает их сервер.`
                : 'Предварительно — лист при создании пересчитает сервер: хиты, КД, атаки и бонусы.'}</p>
            </section>
          </div>}
        </main>
        <section className="hf-stage" aria-label="Модель героя">
          <HeroPreview {...preview} customization={previewLook} portrait={currentStep === 'appearance' && portrait} controls />
        </section>
        <aside className="hf-summary hw-aside" aria-label="Подробности шага">
          <section className="creation-live" aria-label="Сводка героя">
            <header>
              <HeroEmblem id={draft.classId} />
              <div><h3>{draft.character.trim() || classOption?.label}</h3>
                <span>{[draft.character.trim() && classOption?.label, selectedSpecies, selectedPilotBuild ? `${astohanPilotTargetLevel} ур.` : '1 ур.'].filter(Boolean).join(' · ')}</span>
              </div>
            </header>
            {!selectedPilotBuild && <>
              <dl className="creation-live-vitals">
                <div><dt>Хиты</dt><dd>{draft.abilities.con ? levelOnePreview.hitPoints ?? '—' : '—'}</dd></div>
                <div><dt>Кость хитов</dt><dd>{classOption?.hit_die ? `к${classOption.hit_die}` : '—'}</dd></div>
                <div><dt>Мастерство</dt><dd>{signed(levelOnePreview.proficiency)}</dd></div>
              </dl>
              <dl className="creation-live-scores">{abilityIds.map(ability => <div key={ability}>
                <dt>{abilityShortLabels[ability]}</dt><dd>{draft.abilities[ability] ? finalAbilities[ability] : '—'}</dd>
              </div>)}</dl>
            </>}
            <div><span>{milestones.title}</span><b>{selectedPilotBuild?.subclass || draft.subclass || milestones.choice}</b></div>
            {selectedBackground && <div><span>Предыстория</span><b>{selectedBackground.name}</b></div>}
          </section>
          <section className="creation-details">
            <div className="hf-choice-description" />
            {renderAside()}
          </section>
        </aside>
        </div>
        <footer className="hw-footer hf-footer">
          <div className={`hw-footer-note${error ? ' error' : ''}`} role={error ? 'alert' : undefined}>
            {/* Обещание «вернуться позже» даётся, только когда черновику есть
                где лежать (плейтест 2026-10-04, OB-01). */}
            {error || (blockingStep
              ? blockingOtherStep ? `Не хватает на шаге «${blockingOtherStep.title}»: ${validateStepFor(blockingOtherStep.id)}` : validateStepFor('identity')
              : currentIssue || (draftPersists
                ? 'Черновик сохраняется в этой вкладке.'
                : required ? 'Если закрыть мастер, черновик не сохранится.' : ''))}
          </div>
          {currentStep === 'class' && Boolean(classOption?.subclasses.length) &&
            <button type="button" className="hf-button creation-browse" onClick={() => setShowBranches(!showBranches)}>
              {showBranches ? 'К выбору класса' : 'Обзор подклассов'}
            </button>}
          <div className="hw-footer-actions">
            {/* Готовый герой одним нажатием: заполняет все шаги валидными
                значениями, дальше их можно править вручную. */}
            {currentStep !== 'appearance' && <button
              className="game-action hw-random"
              disabled={busy}
              title="Заполнить все шаги случайным, но корректным героем"
              type="button"
              onClick={rollRandomHero}
              aria-label="Случайный герой"
            ><Dices aria-hidden="true" size={18} /><span>Случайный герой</span></button>}
            {previousTarget && previousTarget.id !== blockingOtherStep?.id && <button type="button" className="game-action is-back" disabled={busy} onClick={() => {
              setError('')
              if (previousProfTab) setProfTab(previousProfTab.id)
              else setStep(previousStep.id)
            }}>{destination[previousTarget.id]}</button>}
            {nextTarget
              ? <button type="button" className="game-action is-primary is-next" disabled={busy} onClick={() => {
                if (!nextProfTab) return next()
                setError('')
                setProfTab(nextProfTab.id)
              }}>{destination[nextTarget.id]}</button>
              : <>
                {/* §4.5: пока выбор не завершён, «Создать» недоступна, а главная
                    кнопка ведёт к первому незавершённому шагу. */}
                {blockingOtherStep && <button type="button" className="game-action is-primary is-back hw-revisit" disabled={busy}
                  onClick={() => { setError(''); setStep(blockingOtherStep.id) }}>{destination[blockingOtherStep.id]}</button>}
                <button type="button" className={`game-action hw-submit${blockingOtherStep ? '' : ' is-primary'}`}
                  aria-busy={busy} disabled={busy || Boolean(blockingStep)} onClick={() => { void submit() }}>
                  <ShieldCheck size={16} aria-hidden="true" />{busy ? (selectedPilotBuild || advancesRandomly ? 'Готовим лист…' : 'Создаём героя…') : 'Создать героя'}
                </button>
              </>}
          </div>
        </footer>
      </section>
    </div>
  )
}
