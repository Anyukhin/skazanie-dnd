import { useSaleMarks } from './SaleMarksProvider'
import { LevelClassPicker } from './LevelClassPicker'
import { classSheet, classIncreases, improvementLevels, levelClassPlan, setClassSpells, type LevelClassChoice } from './multiclass'
import { Tag as SaleTag } from 'lucide-react'
import { canMark } from './sale-marks'
import { TipTerms } from './TipTerms'
import { ClassEmblem } from './character-creation/emblems'
import { heroResourceLabel, heroStatusSummary, type HeroStatus } from './dungeon-map-parts'
import './personal-sheet.css'
import { hudMeasurements } from './world-combat-measures'
import { AbilityIncreases, ChoiceSymbol, SubclassBook } from './DevelopmentChoices'
import type { LevelTableProps } from './LevelTable'
import { AdvancementHistory, DevelopmentList, DevelopmentSummary, DevelopmentTableDialog, LevelChanges } from './DevelopmentPanels'
import { HeroPreview } from './character-creation/HeroPreview'
import { FIGHTING_STYLE_COPY, skillHintFor } from './character-creation/copy'
import { StatHelp } from './character-creation/StatHelp'
import { focusChoice } from './character-creation/focus-choice'
import { Fragment, Suspense, lazy, useEffect, useMemo, useRef, useState, type ComponentType, type DragEvent, type ReactNode } from 'react'
import {
  Backpack, Badge, Check, Circle, Coins, Download, Gem, ImagePlus, PackageOpen,
  Plus, Save, Search, ShieldHalf, Shirt, Sparkles, Sword, Upload, Wind, X,
} from 'lucide-react'
import { classMilestones } from './character-creation/milestones'
import { ABILITY_LABELS, SKILL_LABELS, ABILITY_SHORT_LABELS, HeroFaceInitials, damageTypeLabel, hasHeroPortrait, heroFaceMode, heroFaceStyle } from './app-shared'
import { DND_CLASS_OPTIONS, playerClassKey, subclassOptionsFor } from './combat-actions'
import { fallbackCombatSpells, spellNameById, spellSelectionRules } from './combat-spells'
import { abilityIncreaseCommand, refreshDevelopmentDraft, classSkillRulesFor, featureChoiceGroupsFor, normalizedSelectedFeatures } from './character-progression'
import { itemImageFor, starterItemPresentationFor } from './item-images'
import { ItemCard, ItemInspection, displayItemText, useItemTooltip } from './ItemCard'
import type { FeatureChoiceGroup } from './character-progression'
import type { ActorAppearance, CatalogPolicy, GameMechanics, InventoryItem, ItemUseOptions, Player } from './types'
import { playerRoleLabel } from './player-experience'
import { heroExperience } from './hero-experience'
import { SpellGrid } from './hero-forge/SpellGrid'
import { mechanicsSupportPresentation } from './tactical-ui'
import { PhbCharacterOptions } from './PhbCharacterOptions'
import { CustomImagePicker } from './CustomImagePicker'
import type { PhbCharacterOptionsCatalog, PhbCharacterOptionsValue } from './phb-character-types'
import { resolveCharacterCreationFeat } from '../server/character-creation-feats.mjs'
import { itemsWithoutModel } from './equipment-missing-models'
import { equipmentChoice, equipSlotOf, matchesEquipmentSlot, russianDice, selectedInventoryItem, weaponGripHint } from './inventory-selection'
import './equipment-preview.css'
import './inventory-doll.css'
import { BestiaryButton } from './FieldBestiary'
import { FIELD_BOOK, type Reader } from './field-bestiary'

// Сцена куклы — единственное место вкладки, которому нужен three. Она грузится
// отдельным чанком, чтобы 3D-библиотека не попадала в первый экран; пока чанк
// идёт (и если он не пришёл), на её месте та же пустая сцена, что у героя без кампании.
function EmptyEquipmentStage() {
  return <div className="paperdoll-stage paperdoll-stage--empty" />
}
type EquipmentStageProps = { player: Player; campaignId?: string; appearance?: ActorAppearance }
const EquipmentStage = lazy<ComponentType<EquipmentStageProps>>(() => import('./EquipmentPreview').then(
  ({ EquipmentStage: Component }) => ({ default: Component }),
  () => ({ default: EmptyEquipmentStage }),
))

// Сокращения характеристик общие с боевой хроникой: словарь один, и лист героя
// с журналом боя не разъезжаются в подписях.
const abilityNames = ABILITY_SHORT_LABELS as Record<keyof Player['abilities'], string>
const itemTypeNames: Record<InventoryItem['type'], string> = { weapon: 'Оружие', armor: 'Доспех', consumable: 'Расходник', tool: 'Инструмент', quest: 'Задание', treasure: 'Сокровище', document: 'Документ', other: 'Прочее' }
type InventoryCategory = 'sale' | 'all' | 'equipped' | InventoryItem['type']
type InventorySort = 'default' | 'name' | 'type' | 'weight' | 'quantity'

const inventoryCategoryOptions: Array<{ id: InventoryCategory; label: string }> = [
  { id: 'all', label: 'Все' },
  { id: 'equipped', label: 'Надето' },
  { id: 'sale', label: 'На продажу' },
  ...Object.entries(itemTypeNames).map(([id, label]) => ({ id: id as InventoryItem['type'], label })),
]
const inventorySortOptions: Array<{ id: InventorySort; label: string }> = [
  { id: 'default', label: 'Порядок получения' },
  { id: 'name', label: 'По названию' },
  { id: 'type', label: 'По категории' },
  { id: 'weight', label: 'По весу' },
  { id: 'quantity', label: 'По количеству' },
]
const equipSlotNames: Record<string, string> = {
  main_hand: 'Главная рука',
  off_hand: 'Вторая рука',
  body: 'Доспех',
  head: 'Голова',
  cloak: 'Плащ',
  brooch: 'Брошь',
  'ring-protection': 'Кольцо',
  'ring-fire-resistance': 'Кольцо',
}

const sheetMeasures = hudMeasurements(true)

function signedScore(value: number) {
  return value >= 0 ? `+${value}` : String(value)
}

function modifier(score: number) {
  return signedScore(Math.floor((score - 10) / 2))
}

function Field({ label, value, onChange, type = 'text', min, max, readOnly = false }: { label: string; value: string | number; onChange: (value: string) => void; type?: string; min?: number; max?: number; readOnly?: boolean }) {
  return <label className={`sheet-field${readOnly ? ' sheet-field--readonly' : ''}`}><span>{label}</span><input type={type} min={min} max={max} value={value} readOnly={readOnly} aria-readonly={readOnly} onChange={(event) => onChange(event.target.value)} /></label>
}

function TextField({ label, value, onChange, rows = 3 }: { label: string; value: string; onChange: (value: string) => void; rows?: number }) {
  return <label className="sheet-field textarea-field"><span>{label}</span><textarea rows={rows} value={value} onChange={(event) => onChange(event.target.value)} /></label>
}

type CharacterDevelopmentStage = 'class' | 'subclass' | 'abilities' | 'choices' | 'spells' | 'result'
type CharacterDevelopmentStageEntry = { id: CharacterDevelopmentStage; title: string; description: string }

function CharacterDevelopmentWizard({
  draft,
  panel,
  stages,
  stage,
  onStageChange,
  stagedSetup,
  levelUpRequested,
  completed = false,
  review,
  targetLevel,
  saving,
  valid,
  notice,
  hint,
  missing,
  onFinish,
  onClose,
  children,
  summary,
}: {
  draft: Player
  panel: {
    table: LevelTableProps
    label: string
    points: string[]
    previous?: Player
    saved?: Player
    appearance?: ActorAppearance
    open: boolean
    setOpen: (open: boolean) => void
  }
  stages: CharacterDevelopmentStageEntry[]
  stage: CharacterDevelopmentStage
  onStageChange: (stage: CharacterDevelopmentStage) => void
  stagedSetup: boolean
  levelUpRequested: boolean
  completed?: boolean
  /** Итоговая подготовка последнего уровня: сохранить выбор или пропустить. */
  review?: string
  targetLevel: number
  saving: boolean
  valid: boolean
  notice: string
  hint: string
  missing?: { stage: CharacterDevelopmentStage; selector: string }
  onFinish: (advance: boolean) => void | Promise<unknown>
  onClose: () => void
  children: ReactNode
  summary: Array<{ label: string; value: string }>
}) {
  const currentIndex = Math.max(0, stages.findIndex((entry) => entry.id === stage))
  const last = currentIndex >= stages.length - 1
  const mainRef = useRef<HTMLElement>(null)
  const [confirmSkip, setConfirmSkip] = useState(false)
  const emptyReview = Boolean(review && !draft.preparedSpellIds?.length)
  const close = () => {
    if (emptyReview && !confirmSkip) setConfirmSkip(true)
    else onClose()
  }
  useEffect(() => { setConfirmSkip(false) }, [draft.preparedSpellIds, stage])
  useEffect(() => { mainRef.current?.scrollTo(0, 0); mainRef.current?.parentElement?.scrollTo(0, 0) }, [draft.level, stage])
  const [attempt, setAttempt] = useState(0)
  const finish = (advance: boolean) => {
    if (!valid && missing) {
      onStageChange(missing.stage)
      setAttempt(count => count + 1)
      focusChoice(mainRef, missing.selector)
      return
    }
    void onFinish(advance)
  }
  const message = completed ? 'Все обязательные выборы сохранены. Герой готов к приключению.' : notice || (valid
    ? review ? review : stagedSetup ? draft.level >= targetLevel ? `Выбор уровня ${draft.level} готов. Можно завершить подготовку.` : `Выбор уровня ${draft.level} готов. Следующий шаг — уровень ${draft.level + 1}.`
      : levelUpRequested ? 'Проверьте выборы и подтвердите повышение уровня.' : 'Изменения можно сохранить сейчас или применить при повышении уровня.'
    : hint)

  const inGame = !stagedSetup && !completed && !review
  const species = draft.abilityGeneration?.speciesOptionId ?? draft.species
  const nav = useRef<HTMLElement>(null)
  useEffect(() => {
    nav.current?.querySelector('[aria-current=step]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [stage])
  const preview = <div className="hf-stage">
          <HeroPreview controls classId={draft.characterClass ?? ''} speciesId={species} raceId={species} name={draft.character}
            appearance={panel.appearance} customization={panel.appearance?.customization ?? draft.appearanceV1}
            equipmentIds={draft.inventory.filter(item => item.equipped && item.catalog_id).map(item => item.catalog_id!)} />
        </div>
  return <div className="character-creation-backdrop hd-backdrop">
    <section className="hero-wizard hero-forge character-development-wizard hd-wizard" role="dialog" aria-modal="true" aria-labelledby="character-development-title">
      <header className="hf-header">
        <h1 id="character-development-title">{completed ? 'Герой готов' : review ? 'Подготовка заклинаний' : 'Развитие героя'}</h1>
        {!completed && <nav ref={nav} className="hd-steps" aria-label="Шаги развития героя">
          {stages.map((entry, index) => <button
            key={entry.id} type="button" disabled={saving} title={entry.description} aria-label={entry.title}
            data-missing={entry.id === missing?.stage} className={entry.id === stage ? 'current' : index < currentIndex ? 'done' : ''}
            aria-current={entry.id === stage ? 'step' : undefined} onClick={() => onStageChange(entry.id)}
          ><i>{entry.id === missing?.stage ? '!' : index < currentIndex ? <Check size={12} /> : index + 1}</i>{entry.title}</button>)}
        </nav>}
        <div className="hd-close">
          <span>{draft.level}{stagedSetup ? ` из ${targetLevel}` : ' ур.'}</span>
          <button type="button" className="hf-button" onClick={close} disabled={saving} aria-label="Закрыть развитие" title="Закрыть"><X size={18} /></button>
        </div>
      </header>
      <div className="hf-body" data-advancement={inGame || undefined}>
        {inGame && <AdvancementHistory key={panel.label} table={panel.table} />}
        <main className="hf-options" ref={mainRef} inert={saving} aria-busy={saving}>{children}</main>
        {!inGame && preview}
        <aside className="hf-summary" aria-label="Итог развития">
          {inGame && <div className="advancement-portrait">{preview}</div>}
          <DevelopmentSummary inGame={inGame} saved={panel.saved} table={panel.table} label={panel.label} previous={panel.previous} points={panel.points}
            facts={summary} onOpen={() => panel.setOpen(true)} showFacts={stage !== 'subclass' && stage !== 'result' && !completed} />
        </aside>
      </div>
      <footer className="hf-footer">
        {!completed && <button className="hf-button is-back" type="button" disabled={saving || currentIndex === 0} onClick={() => onStageChange(stages[currentIndex - 1]?.id ?? stage)}>Назад</button>}
        <div key={attempt} className={`hd-note${notice || !valid || confirmSkip ? ' error' : ''}`} role={notice || !valid || confirmSkip ? 'alert' : 'status'}>{confirmSkip ? 'Вы не подготовили заклинания. В бою выбрать их уже не получится. Продолжить без подготовки?' : message}</div>
        {completed ? <span className="hd-actions"><button type="button" className="primary hf-button is-primary is-next" onClick={onClose}>К приключению</button></span> : <span className="hd-actions">
          {last ? review ? <>
            <button className="hf-button" type="button" disabled={saving} onClick={close}>{confirmSkip ? 'Продолжить без подготовки' : 'Пропустить'}</button>
            <button type="button" className="primary hf-button is-primary" disabled={saving || emptyReview} onClick={() => finish(false)}><Check size={15} />Сохранить выбор</button>
          </> : <>
            {!stagedSetup && !levelUpRequested && <button className="hf-button" type="button" disabled={saving} onClick={() => finish(false)}>Сохранить выборы</button>}
            {!stagedSetup && !levelUpRequested && <button type="button" className="primary hf-button is-primary" disabled={saving} onClick={() => finish(true)}><Sparkles size={15} />Повысить уровень</button>}
            {(stagedSetup || levelUpRequested) && <button type="button" className="primary hf-button is-primary" disabled={saving} onClick={() => finish(true)}><Sparkles size={15} />{stagedSetup ? draft.level >= targetLevel ? 'Завершить подготовку' : 'Сохранить и продолжить' : 'Подтвердить повышение'}</button>}
          </> : <button type="button" className="primary hf-button is-primary is-next" disabled={saving} onClick={() => onStageChange(stages[currentIndex + 1]?.id ?? stage)}>{stages[currentIndex + 1]?.id === 'spells' ? 'К магии' : stages[currentIndex + 1]?.id === 'result' ? 'К итогу' : 'Дальше'}</button>}
        </span>}
      </footer>
      {panel.open && <DevelopmentTableDialog table={panel.table} onClose={() => panel.setOpen(false)} />}
    </section>
  </div>
}

/** Свой портрет героя (этап В5): есть только у того, кому сервер его разрешит. */
export type CustomImageControls = { upload: (blob: Blob, key: string) => Promise<void>; reset: (key: string) => Promise<void> }

export function CharacterEditor({ player, status, resources, appearance, combatActive = false, progression, rulesetId, phbCatalog, catalogPolicy, targetLevel = player.level, initialTab = 'sheet', requestLevelUp = false, onClose, onSave, onImport, onLevelUp, portraitControls }: { player: Player; status?: HeroStatus; resources?: NonNullable<GameMechanics['resources']>[string]; appearance?: ActorAppearance; progression?: GameMechanics['progression']; rulesetId?: string; phbCatalog?: PhbCharacterOptionsCatalog; catalogPolicy?: CatalogPolicy; targetLevel?: number; combatActive?: boolean; initialTab?: 'sheet' | 'story' | 'advancement' | 'preparation' | 'spells'; requestLevelUp?: boolean; onClose: () => void; onSave: (patch: Partial<Player>) => void | Promise<void>; onImport?: (source: string) => Promise<void>; onLevelUp: (choice?: LevelClassChoice) => void | Promise<{ ok?: boolean; error?: string } | void>; portraitControls?: CustomImageControls }) {
  const [draft, setDraft] = useState<Player>(() => structuredClone(player))
  const [levelChoice, setLevelChoice] = useState<LevelClassChoice>()
  const [spellClass, setSpellClass] = useState<Player['characterClass']>()
  const [historyClass, setHistoryClass] = useState<Player['characterClass']>()
  const [tab, setTab] = useState<'sheet' | 'story' | 'advancement'>(() => player.characterSetupStage === 'leveling' || initialTab === 'preparation' || initialTab === 'spells' ? 'advancement' : initialTab)
  const [notice, setNotice] = useState('')
  const [saving, setSaving] = useState(false)
  const startedAsSetup = useRef(player.characterSetupStage === 'leveling' || initialTab === 'preparation')
  const [developmentStage, setDevelopmentStage] = useState<CharacterDevelopmentStage>(initialTab === 'spells' ? 'spells' : 'class')
  const [levelUpRequested, setLevelUpRequested] = useState(player.characterSetupStage === 'leveling' || requestLevelUp)
  const [developmentSearch, setDevelopmentSearch] = useState('')
  const [tableOpen, setTableOpen] = useState(false)
  const [previousLevel, setPreviousLevel] = useState<Player>()
  const latest = useRef(player)
  const [spellLevelFilter, setSpellLevelFilter] = useState<number | 'all' | 'combat'>('combat')
  const [portraitPreview, setPortraitPreview] = useState<string | null>(null)
  const importInput = useRef<HTMLInputElement>(null)

  useEffect(() => {
    const previous = latest.current
    latest.current = player
    const changedLevel = previous.level !== player.level || previous.id !== player.id
    if (changedLevel) {
      setLevelChoice(undefined)
      setSpellClass(undefined)
      setHistoryClass(player.classHistory?.at(-1))
      setPreviousLevel(previous.id === player.id && previous.level + 1 === player.level ? previous : undefined)
      setTableOpen(false)
    }
    const leveling = player.characterSetupStage === 'leveling'
    setDraft(current => leveling ? refreshDevelopmentDraft(previous, player, current) : structuredClone(player))
    if (leveling) {
      setTab('advancement')
      setLevelUpRequested(true)
    }
    if (changedLevel || previous.characterSetupStage !== player.characterSetupStage) setDevelopmentStage('class')
  }, [player])
  const patch = <K extends keyof Player>(key: K, value: Player[K]) => setDraft((current) => ({ ...current, [key]: value }))
  const classKey = playerClassKey(draft)
  const primary = classSheet(draft)
  const nextChoice = rulesetId === 'dnd_5e_2014' && !player.characterSetupRequired && !player.characterSetupStage && player.level < 12 && classKey
    ? levelChoice ?? { class_id: classKey } : undefined
  const plan = nextChoice && levelClassPlan(draft, nextChoice, catalogPolicy)
  const classes = DND_CLASS_OPTIONS.filter(entry => draft.classLevels?.[entry.key])
  const casters = classes.filter(entry => {
    const rules = spellSelectionRules(classSheet(draft, entry.key), rulesetId)
    return rules?.maximumSpellLevel || rules?.cantrips
  })
  const spellKey = casters.find(entry => entry.key === (spellClass ?? classKey))?.key ?? casters[0]?.key ?? classKey
  const spellSheet = classSheet(draft, spellKey)
  const classOption = DND_CLASS_OPTIONS.find((entry) => entry.key === classKey)
  const subclassLevel = draft.subclassCatalogVersion === 'phb-2024-v1' ? 3 : classOption?.subclassLevel
  const milestones = classMilestones(classKey ?? '', subclassLevel, rulesetId)
  const fixedSubclass = rulesetId === 'dnd_5e_2014' && subclassLevel === 1
    && Boolean(player.phbCreation?.classChoices?.subclass && player.subclass)
  const subclasses = subclassOptionsFor(draft, catalogPolicy).filter((entry) => !fixedSubclass || entry.name === player.subclass)
  const subclassUnlocked = Boolean(subclassLevel && primary.level >= subclassLevel)
  const selection = spellSelectionRules(spellSheet, rulesetId)
  const spellRules = selection?.maximumSpellLevel || selection?.cantrips ? selection : null
  const spellbookMaximum = spellRules?.spellbookMinimum ?? 0
  const classSkillRules = classSkillRulesFor(draft)
  const skillGrants = [
    { label: 'Раса', ids: draft.speciesSkillProficiencies ?? [] },
    { label: 'Предыстория', ids: draft.backgroundSkillProficiencies ?? [] },
    { label: 'Другие владения', ids: draft.creationSkillProficiencies ?? [] },
  ]
  const grantedSkills = skillGrants.flatMap(({ ids }) => ids.map((id) => id.replaceAll('-', '_')))
  const selectedClassSkills = draft.classSkillProficiencies ?? []
  const featureChoiceGroups = featureChoiceGroupsFor(primary, catalogPolicy)
  const selectedFeatureIds = draft.selectedFeatureIds ?? []
  const developmentSpells = fallbackCombatSpells(spellSheet, rulesetId, catalogPolicy)
  const knownSpellIds = spellSheet.knownSpellIds ?? []
  const preparedSpellIds = spellSheet.preparedSpellIds ?? []
  const availableSpellIds = new Set(developmentSpells.map((spell) => spell.id))
  const unavailableSpellIds = [...new Set([...knownSpellIds, ...preparedSpellIds])].filter((id) => !availableSpellIds.has(id))
  const knownCantrips = developmentSpells.filter((spell) => spell.level === 0 && knownSpellIds.includes(spell.id)).length
  const knownLeveled = developmentSpells.filter((spell) => spell.level > 0 && knownSpellIds.includes(spell.id)).length
  const preparedLeveled = developmentSpells.filter((spell) => spell.level > 0 && preparedSpellIds.includes(spell.id)).length
  const developmentQuery = developmentSearch.trim().toLocaleLowerCase('ru')
  const filteredClassSkills = (classSkillRules?.options ?? []).filter((skill) => !developmentQuery || `${skill.name} ${skill.ability}`.toLocaleLowerCase('ru').includes(developmentQuery))
  const filteredFeatureChoiceGroups = featureChoiceGroups.map((group) => ({
    ...group,
    options: group.options.filter((option) => !developmentQuery || `${group.name} ${option.name}`.toLocaleLowerCase('ru').includes(developmentQuery)),
  })).filter((group) => group.options.length > 0)
  const filteredDevelopmentSpells = developmentSpells.filter((spell) => {
    if (spellLevelFilter === 'combat' && mechanicsSupportPresentation(spell.mechanicsSupport).blocked &&
        !knownSpellIds.includes(spell.id) && !preparedSpellIds.includes(spell.id)) return false
    if (typeof spellLevelFilter === 'number' && spell.level !== spellLevelFilter) return false
    return !developmentQuery || `${spell.name} ${spell.englishName ?? ''} ${spell.description ?? ''}`.toLocaleLowerCase('ru').includes(developmentQuery)
  })
  const skillsValid = !Object.hasOwn(draft, 'classSkillProficiencies') || !classSkillRules || selectedClassSkills.length === classSkillRules.choiceCount
  const featureChoicesRequired = Object.hasOwn(draft, 'selectedFeatureIds') || draft.level > player.level
  const featureChoicesValid = !featureChoicesRequired || featureChoiceGroups.every((group) => group.options.filter((option) => selectedFeatureIds.includes(option.id)).length === group.choiceCount)
  const subclassValid = !subclassUnlocked || (catalogPolicy ? subclasses.some((option) => option.name === draft.subclass) : Boolean(draft.subclass))
  const abilityScoreChoiceLevels = improvementLevels(draft)
  const stagedSetup = player.characterSetupStage === 'leveling'
  // Сервер закрывает поэтапное создание сразу после повышения до стартового
  // уровня: подготовка заклинаний не обязательна, и мастер прыгал на «Герой
  // готов», не показав новые круги (боевой плейтест 2026-10-03). Последний
  // уровень открывается шагом магии, пока у заклинателя есть свободные места.
  // Счёт идёт по сохранённому листу, а не по черновику, чтобы шаг не исчезал,
  // пока игрок отмечает заклинания.
  const savedPreparedLeveled = developmentSpells.filter((spell) => spell.level > 0 && (player.preparedSpellIds ?? []).includes(spell.id)).length
  const finalPreparationReview = startedAsSetup.current && !player.characterSetupRequired && player.level >= targetLevel
    && Boolean(spellRules && spellRules.mode !== 'known' && savedPreparedLeveled < spellRules.preparedLimit)
  useEffect(() => { if (finalPreparationReview) setDevelopmentStage('spells') }, [finalPreparationReview, player.level])
  const setupTargetLevel = Math.max(draft.level, Math.min(12, Number(targetLevel) || draft.level))
  const stagedAbilityScoreLevel = abilityScoreChoiceLevels.find((level) => level <= draft.level && !draft.abilityScoreIncreases?.[String(level)] && !draft.levelFeats?.[String(level)]) ?? null
  const [points, setPoints] = useState<string[]>([])
  const abilityScoreChoice = abilityIncreaseCommand(points)
  const [improvementMode, setImprovementMode] = useState<'abilities' | 'feat'>('abilities')
  const [featChoice, setFeatChoice] = useState<PhbCharacterOptionsValue>({ schema_version: 1, classChoices: {} })
  useEffect(() => { setImprovementMode('abilities'); setFeatChoice({ schema_version: 1, classChoices: {} }) }, [stagedAbilityScoreLevel])
  const initialFeat = player.phbCreation?.feat
  const takenFeats = [...(initialFeat ? [initialFeat] : []), ...Object.values(player.levelFeats ?? {})]
  const featContext = {
    allowCappedAbilityIncrease: true,
    abilities: player.abilities,
    feats: takenFeats.map((feat) => feat.id),
    existingFeatChoices: Object.fromEntries([...new Set(takenFeats.map((feat) => feat.id))].map((id) => [id, takenFeats.filter((feat) => feat.id === id).map((feat) => feat.choices)])),
    canCastSpells: Boolean(spellRules || player.creationSpellGrants?.length),
    armor: player.creationBenefits?.armor_proficiencies ?? phbCatalog?.classes.find((entry) => entry.id === classKey)?.armor_proficiencies ?? [],
    weapons: player.creationBenefits?.weapon_proficiencies ?? [],
    skills: [...(player.classSkillProficiencies ?? []), ...(player.creationSkillProficiencies ?? [])],
    tools: player.creationBenefits?.tool_proficiencies ?? [],
    languages: player.creationBenefits?.languages ?? [],
  }
  const featResult = improvementMode === 'feat' && featChoice.feat ? resolveCharacterCreationFeat(featChoice.feat.id, featChoice.feat.choices, featContext) : null
  useEffect(() => { setPoints([]) }, [stagedAbilityScoreLevel])
  const abilityScoreChoicesValid = stagedAbilityScoreLevel == null || (improvementMode === 'feat' ? featResult?.ok === true : points.length === 2)
  const abilityScoreChoiceSaved = stagedAbilityScoreLevel == null
    || JSON.stringify(player.abilityScoreIncreases?.[String(stagedAbilityScoreLevel)] ?? []) === JSON.stringify(abilityScoreChoice)
  const subclassSpellHint = spellRules?.schools && spellKey === 'rogue' && !knownSpellIds.includes('mage-hand')
    ? 'Изучите обязательный заговор «Волшебная рука».'
    : spellRules?.schools && developmentSpells.filter((spell) => spell.level > 0 && knownSpellIds.includes(spell.id)
      && !spellRules.schools?.includes(spell.school ?? '')).length > (spellRules.unrestricted ?? 0)
      ? `Школы подкласса — ${spellRules.schools.join(' и ')}. Можно выбрать заклинаний других школ — ${spellRules.unrestricted}.` : ''
  const stagedSpellsComplete = (!stagedSetup && !spellRules?.schools && !spellRules?.secrets) || !spellRules || (!subclassSpellHint && knownCantrips === spellRules.cantrips
    && (spellRules.mode !== 'known' || knownLeveled === spellRules.spellsKnown)
    && (spellRules.mode !== 'spellbook' || knownLeveled >= spellRules.spellbookMinimum)
    && preparedLeveled <= spellRules.preparedLimit)
  const developmentValid = unavailableSpellIds.length === 0 && subclassValid && skillsValid && featureChoicesValid && stagedSpellsComplete && (!spellRules || (knownCantrips <= spellRules.cantrips
    && (spellRules.mode !== 'known' || knownLeveled <= spellRules.spellsKnown)
    && (spellRules.mode !== 'spellbook' || knownLeveled <= spellbookMaximum)
    && preparedLeveled <= spellRules.preparedLimit)) && abilityScoreChoicesValid
  const developmentHint = unavailableSpellIds.length > 0
    ? `Уберите недоступные заклинания: ${unavailableSpellIds.map((id) => spellNameById(id) ?? id).join(', ')}.`
    : spellRules?.mode === 'spellbook' && knownLeveled > spellbookMaximum
      ? `В книге ${knownLeveled} заклинаний, на этом уровне разрешено ${spellbookMaximum}. Уберите лишние заклинания.`
    : !subclassValid && subclassUnlocked
    ? 'Выберите подкласс, чтобы открыть выборы этого уровня.'
    : !skillsValid ? 'Завершите выбор классовых навыков.'
      : !featureChoicesValid ? 'Завершите выбор классовых умений.'
        : !abilityScoreChoicesValid ? improvementMode === 'feat' ? featResult?.reason || 'Выберите черту этого уровня.'
          : points.length === 1 ? 'Распределите оставшееся очко характеристик.' : 'Выберите прибавку +2 или две прибавки +1 к характеристикам.'
          : !stagedSpellsComplete ? subclassSpellHint || (spellRules?.secrets?.pending.length
            ? `Тайны магии: выберите по два заклинания любого класса до ${[...new Set(spellRules.secrets.pending)].join('-го и ')}-го круга. Можно взять заговор.`
            : 'Выберите все обязательные заговоры и заклинания этого уровня.')
            : 'Исправьте превышенные лимиты заклинаний.'
  const missing: { stage: CharacterDevelopmentStage; selector: string } | undefined = developmentValid ? undefined
    : unavailableSpellIds.length || (spellRules?.mode === 'spellbook' && knownLeveled > spellbookMaximum) ? { stage: 'spells', selector: '.spell-development' }
    : !subclassValid ? { stage: 'subclass', selector: '.choice-book' }
    : !skillsValid ? { stage: 'choices', selector: '.skill-development' }
    : !featureChoicesValid ? { stage: 'choices', selector: '.feature-choice-groups section:has(.invalid)' }
    : !abilityScoreChoicesValid ? { stage: 'abilities', selector: improvementMode !== 'feat' ? '.increase-picker'
      : featChoice.feat ? '.choice-reading .creation-form' : '.choice-book' }
    : { stage: 'spells', selector: '.spell-development' }
  const developmentStages = useMemo<CharacterDevelopmentStageEntry[]>(() => [
    { id: 'class', title: 'Герой', description: classOption?.label ?? 'Текущий класс' },
    ...(subclassUnlocked ? [{ id: 'subclass' as const, title: milestones.title, description: draft.subclass || 'Выбор подкласса' }] : []),
    ...(stagedAbilityScoreLevel != null ? [{ id: 'abilities' as const, title: 'Характеристики', description: `${stagedAbilityScoreLevel} уровень · улучшение` }] : []),
    { id: 'choices' as const, title: 'Умения', description: classSkillRules ? `Навыки ${selectedClassSkills.length}/${classSkillRules.choiceCount}` : 'Навыки и особенности' },
    ...(spellRules ? [{ id: 'spells' as const, title: 'Магия', description: spellRules.mode === 'known' ? 'Известные заклинания' : 'Подготовка' }] : []),
    ...(!finalPreparationReview ? [{ id: 'result' as const, title: 'Итог', description: 'Проверка и сохранение' }] : []),
  ], [finalPreparationReview, classOption?.label, classSkillRules, draft.subclass, milestones.title, selectedClassSkills.length, spellRules, stagedAbilityScoreLevel, subclassUnlocked])
  useEffect(() => {
    if (!developmentStages.some((entry) => entry.id === developmentStage)) setDevelopmentStage(developmentStages[0]?.id ?? 'class')
  }, [developmentStage, developmentStages])

  useEffect(() => {
    if (!subclassUnlocked && draft.subclass) setDraft((current) => ({ ...current, subclass: undefined }))
  }, [draft.subclass, subclassUnlocked])

  useEffect(() => {
    setDevelopmentSearch('')
    setSpellLevelFilter('combat')
    setNotice('')
  }, [developmentStage, draft.level])

  const toggleSpellId = (key: 'knownSpellIds' | 'preparedSpellIds', spellId: string, maximum: number, categoryIds: string[]) => {
    const current = spellSheet[key] ?? []
    const selected = current.includes(spellId)
    if (!selected && categoryIds.length >= maximum) {
      setNotice(`Достигнут лимит по правилам класса: ${maximum}. Сначала снимите другой выбор.`)
      return
    }
    setDraft(value => setClassSpells(value, spellKey, { [key]: selected ? current.filter((id) => id !== spellId) : [...current, spellId] }))
    setNotice('')
  }

  const toggleDevelopmentSpell = (spellId: string, prepare = false) => {
    if (!spellRules) return
    const spell = developmentSpells.find((entry) => entry.id === spellId)
    if (!spell) return
    if (spell.level === 0) {
      toggleSpellId('knownSpellIds', spellId, spellRules.secrets?.maximumCantrips ?? spellRules.cantrips, developmentSpells.filter((entry) => entry.level === 0 && knownSpellIds.includes(entry.id)).map((entry) => entry.id))
      return
    }
    if (spellRules.mode === 'known') {
      toggleSpellId('knownSpellIds', spellId, spellRules.spellsKnown, developmentSpells.filter((entry) => entry.level > 0 && knownSpellIds.includes(entry.id)).map((entry) => entry.id))
      return
    }
    if (spellRules.mode === 'spellbook' && !prepare) {
      if (draft.scribedSpellIds?.includes(spellId)) {
        setNotice('Переписанное со свитка заклинание остаётся в книге.')
        return
      }
      const maximum = spellbookMaximum
      toggleSpellId('knownSpellIds', spellId, maximum, developmentSpells.filter((entry) => entry.level > 0 && knownSpellIds.includes(entry.id)).map((entry) => entry.id))
      if (knownSpellIds.includes(spellId)) setDraft(value => setClassSpells(value, spellKey, { preparedSpellIds: preparedSpellIds.filter((id) => id !== spellId) }))
      return
    }
    if (spellRules.mode === 'spellbook' && !knownSpellIds.includes(spellId)) {
      setNotice('Сначала добавьте заклинание в книгу волшебника.')
      return
    }
    toggleSpellId('preparedSpellIds', spellId, spellRules.preparedLimit, developmentSpells.filter((entry) => entry.level > 0 && preparedSpellIds.includes(entry.id)).map((entry) => entry.id))
  }

  const toggleClassSkill = (skillId: string) => {
    if (!classSkillRules) return
    const selected = selectedClassSkills.includes(skillId)
    if (!selected && selectedClassSkills.length >= classSkillRules.choiceCount) {
      setNotice(`Класс ${classOption?.label ?? ''} позволяет выбрать ${classSkillRules.choiceCount} навыка. Сначала снимите другой выбор.`)
      return
    }
    patch('classSkillProficiencies', selected ? selectedClassSkills.filter((id) => id !== skillId) : [...selectedClassSkills, skillId])
    setNotice('')
  }

  const toggleFeatureChoice = (group: FeatureChoiceGroup & { choiceCount: number }, optionId: string) => {
    const current = draft.selectedFeatureIds ?? []
    const groupIds = new Set(group.options.map((option) => option.id))
    const chosenInGroup = current.filter((id) => groupIds.has(id))
    const selected = chosenInGroup.includes(optionId)
    if (!selected && chosenInGroup.length >= group.choiceCount) {
      setNotice(`${group.name}: можно выбрать ${group.choiceCount}. Сначала снимите другой выбор.`)
      return
    }
    patch('selectedFeatureIds', selected ? current.filter((id) => id !== optionId) : [...current, optionId])
    setNotice('')
  }

  // Портрет — живой, из состояния сервера, а не из черновика листа: свой
  // портрет ставится сразу маршрутом, без «Сохранить персонажа».
  const face = portraitPreview
    ? { ...draft, portrait: portraitPreview, portraitCustom: true }
    : { ...draft, portrait: player.portrait, portraitPosition: player.portraitPosition, portraitCustom: player.portraitCustom }

  const importSheet = async (file?: File) => {
    if (!file) return
    try {
      if (!onImport) return
      await onImport(await file.text())
      setNotice('Документ отправлен на серверную проверку и импорт.')
    } catch (error) {
      setNotice(error instanceof Error ? `Не удалось импортировать: ${error.message}` : 'Не удалось импортировать JSON.')
    }
  }

  const exportSheet = () => {
    const source = draft as unknown as Record<string, unknown>
    const fields = ['character', 'name', 'role', 'characterClass', 'subclass', 'species', 'background', 'alignment', 'traits', 'ideals', 'bonds', 'flaws', 'backstory', 'notes', 'level', 'experience', 'abilities', 'abilityGeneration', 'baseSpeed', 'hitPointIncreases', 'classSkillProficiencies', 'selectedFeatureIds', 'knownSpellIds', 'preparedSpellIds', 'backgroundId', 'backgroundAbilityChoice', 'backgroundChoices', 'speciesChoices', 'starterEquipmentChoices', 'phbCreation']
    const character = Object.fromEntries(fields.filter((key) => source[key] !== undefined).map((key) => [key, source[key]]))
    character.baseSpeed ??= draft.speed
    const blob = new Blob([JSON.stringify({ schema: 'skazanie.character', schema_version: 1, character }, null, 2)], { type: 'application/json' })
    const anchor = document.createElement('a')
    anchor.href = URL.createObjectURL(blob)
    anchor.download = `${draft.character || 'character'}-skazanie.json`
    anchor.click()
    URL.revokeObjectURL(anchor.href)
  }

  const saveCharacter = async (advance = false) => {
    if (saving) return { ok: false, error: 'Сохранение уже выполняется' }
    if (advance && plan?.error) {
      setDevelopmentStage('class')
      setNotice(plan.error)
      return { ok: false, error: plan.error }
    }
    if (!developmentValid) {
      setTab('advancement')
      setNotice(developmentHint)
      return { ok: false, error: developmentHint }
    }
    const sanitized = {
      ...draft,
      selectedFeatureIds: normalizedSelectedFeatures(primary, catalogPolicy),
      ...(stagedAbilityScoreLevel != null ? improvementMode === 'feat' && featChoice.feat
        ? { levelFeats: { ...(draft.levelFeats ?? {}), [String(stagedAbilityScoreLevel)]: featChoice.feat } }
        : { abilityScoreIncreases: { ...(draft.abilityScoreIncreases ?? {}), [String(stagedAbilityScoreLevel)]: abilityScoreChoice } } : {}),
    }
    setSaving(true)
    setNotice('')
    try {
      await Promise.resolve(onSave(sanitized))
      const shouldAdvance = advance && (!stagedSetup || draft.level < setupTargetLevel)
      if (shouldAdvance) {
        const command = draft.classLevels || nextChoice?.class_id !== classKey ? plan?.command : undefined
        const result = await Promise.resolve(onLevelUp(command))
        if (result && result.ok === false) throw new Error(result.error || 'Не удалось перейти к следующему уровню')
        if (!stagedSetup) {
          setLevelUpRequested(false)
          setDevelopmentStage('class')
        }
        return result ?? { ok: true }
      }
      if (!stagedSetup) onClose()
      return { ok: true }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Не удалось сохранить выбор'
      setNotice(message)
      return { ok: false, error: message }
    } finally {
      setSaving(false)
    }
  }

  const preparedNames = developmentSpells.filter((spell) => preparedSpellIds.includes(spell.id)).map((spell) => spell.name).join(', ')
  const developmentSummary = [
    ...(takenFeats.length > 0 ? [{ label: 'Черты', value: takenFeats.map((feat) => phbCatalog?.feats.find((entry) => entry.id === feat.id)?.name ?? feat.id).join(', ') }] : []),
    ...(improvementMode === 'feat' && featChoice.feat ? [{ label: 'Выбрана черта', value: phbCatalog?.feats.find((entry) => entry.id === featChoice.feat?.id)?.name ?? featChoice.feat.id }] : []),
    { label: 'Класс', value: draft.classLevels ? playerRoleLabel(draft) : classOption?.label ?? '' },
    ...(plan ? [{ label: 'При повышении', value: [plan.option.label + ' ' + plan.current.level + ' → ' + plan.next.level,
      nextChoice?.multiclass_subclass, plan.skills.find(skill => skill.id === nextChoice?.multiclass_skill)?.name,
      ...plan.groups.flatMap(group => group.options.filter(item => plan.selected.includes(item.id)).map(item => item.name)),
    ].filter(Boolean).join(' · ') }] : []),
    ...(casters.length ? [{ label: 'Магия класса', value: casters.find(entry => entry.key === spellKey)?.label ?? '' }] : []),
    { label: 'Уровень', value: stagedSetup ? `${draft.level} из ${setupTargetLevel}` : `${draft.level}` },
    { label: milestones.title, value: draft.subclass || (subclassUnlocked ? 'нужно выбрать' : milestones.choice) },
    { label: 'Навыки класса', value: classSkillRules ? `${selectedClassSkills.length}/${classSkillRules.choiceCount}` : 'не требуется' },
    ...skillGrants.filter(({ ids }) => ids.length).map(({ label, ids }) => ({
      label, value: ids.map((id) => SKILL_LABELS[id.replaceAll('-', '_')] ?? id).join(', '),
    })),
    ...(spellRules?.cantrips ? [{ label: 'Заговоры', value: `${knownCantrips} из ${spellRules.cantrips}` }] : []),
    ...(spellRules ? [spellRules.mode === 'known' ? { label: 'Известно', value: `${knownLeveled} из ${spellRules.spellsKnown}` }
      : { label: 'Подготовлено', value: `${preparedLeveled} из ${spellRules.preparedLimit}` }] : []),
    ...(preparedLeveled ? [{ label: 'Заклинания', value: preparedNames }] : []),
  ]
  const viewedClass = classes.find(entry => entry.key === historyClass) ?? classOption
  const panel = {
    table: { player: classSheet(draft, viewedClass?.key), policy: catalogPolicy, rulesetId, catalog: phbCatalog,
      increases: classIncreases(viewedClass?.key), subclassLevel: viewedClass === classOption ? subclassLevel : viewedClass?.subclassLevel },
    label: viewedClass?.label ?? draft.role, appearance, previous: previousLevel && classSheet(previousLevel, viewedClass?.key), saved: classSheet(player, viewedClass?.key),
    points: improvementMode === 'abilities' ? points : [], open: tableOpen, setOpen: setTableOpen,
  }
  const developmentContent = <div className="development-stage-content">
    {developmentStage === 'class' && <section className="advancement-block development-stage-intro">
      {plan && nextChoice && <LevelClassPicker player={draft} plan={plan} choice={nextChoice} catalog={phbCatalog} policy={catalogPolicy}
        onChange={choice => { setLevelChoice(choice); setNotice('') }} />}
      {classes.length > 1 && <nav className="advancement-level-filter" aria-label="Полученные уровни классов">
        {classes.map(entry => <button key={entry.key} type="button" className={entry === viewedClass ? 'active' : ''} aria-pressed={entry === viewedClass}
          onClick={() => setHistoryClass(entry.key)}>{entry.label} {draft.classLevels?.[entry.key]}</button>)}
      </nav>}
      <LevelChanges key={panel.label + draft.level} table={panel.table} label={panel.label} />
      {viewedClass === classOption && milestones.magic && <p>Магия {milestones.magic}. {classKey === 'paladin' ? 'У паладина нет классовых заговоров. На шаге «Магия» подготовьте заклинания до боя.' : 'На шаге «Магия» выберите известные заклинания.'}</p>}
      {viewedClass === classOption && milestones.difference && <p>{milestones.difference}</p>}
    </section>}
    {developmentStage === 'subclass' && <section className="advancement-block development-stage-panel">
      <SubclassBook options={subclasses} value={draft.subclass}
        classId={classKey ?? ''} classNameRu={classOption?.label ?? draft.role} level={subclassLevel} locked={fixedSubclass}
        player={primary} policy={catalogPolicy} rulesetId={rulesetId} onChange={nextSubclass => {
        setDraft((current) => {
          const next = { ...current, subclass: nextSubclass }
          return { ...next, selectedFeatureIds: normalizedSelectedFeatures(classSheet(next), catalogPolicy) }
        })
      }} />
    </section>}
    {developmentStage === 'abilities' && <section className="advancement-block ability-score-development">
      <header><div><Sparkles size={17} /><span><strong>Развитие · {stagedAbilityScoreLevel} уровень</strong><small>Улучшение характеристик{rulesetId === 'dnd_5e_2014' ? ' или черта PHB 2014' : ''}</small></span></div><b className={!abilityScoreChoicesValid ? 'invalid' : ''}>{improvementMode === 'feat' ? featResult?.ok ? 'готово' : featChoice.feat ? 'уточните выбор' : 'выберите черту' : points.length < 2 ? `Осталось очков — ${2 - points.length}` : abilityScoreChoice.length === 2 ? '+1 и +1' : '+2'}</b></header>
      {rulesetId === 'dnd_5e_2014' && phbCatalog && <div className="development-improvement-mode" role="group" aria-label="Способ улучшения героя"><button type="button" aria-pressed={improvementMode === 'abilities'} onClick={() => setImprovementMode('abilities')}>Повысить характеристики</button><button type="button" aria-pressed={improvementMode === 'feat'} onClick={() => setImprovementMode('feat')}>Выбрать черту</button></div>}
      {improvementMode === 'feat' && phbCatalog ? <div className="development-feat-choice"><PhbCharacterOptions catalog={phbCatalog} classId={classKey ?? ''} subclass={draft.subclass} abilities={player.abilities} knownSkillIds={featContext.skills} knownToolIds={Array.isArray(featContext.tools) ? featContext.tools as string[] : []} variantHuman={false} featOnly featContext={featContext} value={featChoice} onChange={setFeatChoice} /></div> : <AbilityIncreases scores={draft.abilities} choice={points} onChange={setPoints} />}
    </section>}
    {developmentStage === 'choices' && <>
      <label className="advancement-search"><Search size={16} /><input value={developmentSearch} onChange={(event) => setDevelopmentSearch(event.target.value)} placeholder="Поиск навыка или умения…" /></label>
      <section className="advancement-block skill-development">
        <header><div><Check size={17} /><span><strong>Владение навыками</strong><small>Выберите {classSkillRules?.choiceCount ?? 0} из {classSkillRules?.options.length ?? 0}. Владения из других источников учитываются отдельно.</small></span></div>{classSkillRules && <b className={selectedClassSkills.length !== classSkillRules.choiceCount ? 'invalid' : ''}>{selectedClassSkills.length}/{classSkillRules.choiceCount}</b>}</header>
        {classSkillRules ? <div className="class-skill-list">{filteredClassSkills.map((skill) => {
          const selected = selectedClassSkills.includes(skill.id)
          return <StatHelp key={skill.id} className="compact-skill" label={skill.name} hint={skillHintFor(skill.id)}>
            <button type="button" aria-pressed={selected} disabled={!selected && grantedSkills.includes(skill.id)} className={selected ? 'selected' : ''} onClick={() => toggleClassSkill(skill.id)}><i>{selected ? <Check size={14} /> : <Plus size={14} />}</i><span><strong>{skill.name}</strong><small>{abilityNames[skill.ability]}{grantedSkills.includes(skill.id) && ' · уже есть'}</small></span></button>
          </StatHelp>
        })}</div> : <p className="advancement-empty">Для этого класса нет отдельного выбора навыков.</p>}
      </section>
      {featureChoiceGroups.length > 0 && <section className="advancement-block feature-choice-development">
        <header><div><Sparkles size={17} /><span><strong>Выбор классовых умений</strong><small>Новые варианты появляются на нужном уровне</small></span></div><b className={!featureChoicesValid ? 'invalid' : ''}>{featureChoiceGroups.reduce((sum, group) => sum + group.options.filter((option) => selectedFeatureIds.includes(option.id)).length, 0)}/{featureChoiceGroups.reduce((sum, group) => sum + group.choiceCount, 0)}</b></header>
        <div className="feature-choice-groups">{filteredFeatureChoiceGroups.map((group) => {
          const chosen = group.options.filter((option) => selectedFeatureIds.includes(option.id)).length
          return <section key={group.id}><header><span><strong>{group.name}</strong><small>Открыто на {group.unlockLevel} уровне</small></span><b className={chosen !== group.choiceCount ? 'invalid' : ''}>{chosen}/{group.choiceCount}</b></header><div>{group.options.map((option) => {
            const selected = selectedFeatureIds.includes(option.id)
            return <button key={option.id} className={selected ? 'selected' : ''} onClick={() => toggleFeatureChoice(group, option.id)}><i>{selected ? <Check size={14} /> : <ChoiceSymbol {...option} />}</i><span><strong>{option.name}</strong>{rulesetId === 'dnd_5e_2014' && FIGHTING_STYLE_COPY[option.id] && <small>{FIGHTING_STYLE_COPY[option.id]}</small>}{option.minimumLevel && <small>с {option.minimumLevel} уровня</small>}</span></button>
          })}</div></section>
        })}</div>
      </section>}
    </>}
    {developmentStage === 'result' && <section className="hd-result">
      <h2>Итог развития</h2>
      <DevelopmentList facts={developmentSummary} />
      {panel.points.length > 0 && <p>Прибавки к характеристикам — {abilityScoreChoice.map(id => abilityNames[id as keyof typeof abilityNames] + (abilityScoreChoice.length === 1 && points.length === 2 ? ' +2' : ' +1')).join(', ')}</p>}
      {featureChoiceGroups.map(group => <p key={group.id}>{group.name} — {group.options.filter(option => selectedFeatureIds.includes(option.id)).map(option => option.name).join(', ') || 'не выбрано'}</p>)}
      <h3>Снаряжение</h3>
      <p>{draft.inventory.filter(item => item.equipped).map(item => item.name).join(', ') || 'Ничего не надето'}</p>
    </section>}
    {developmentStage === 'spells' && <section className="advancement-block spell-development">
      {casters.length > 0 && <nav className="advancement-level-filter" aria-label="Заклинания по классам">
        {casters.map(entry => <button key={entry.key} type="button" className={entry.key === spellKey ? 'active' : ''} aria-pressed={entry.key === spellKey}
          onClick={() => { setSpellClass(entry.key); setHistoryClass(entry.key); setDevelopmentSearch(''); setSpellLevelFilter('combat'); setNotice('') }}>
          {entry.label} {draft.classLevels?.[entry.key]}</button>)}
      </nav>}
      <header><div><Sparkles size={17} /><span><strong>Заклинания</strong><small>{spellRules ? spellRules.mode === 'known' ? 'Известные заклинания' : spellRules.mode === 'spellbook' ? 'Книга и подготовка' : 'Подготовьте заклинания до боя' : 'Этот класс не использует заклинания'}</small></span></div>{spellRules && <b>до {spellRules.maximumSpellLevel} круга</b>}</header>
      {unavailableSpellIds.length > 0 && <div className="development-unavailable-spells" role="alert"><p>Эти заклинания недоступны для текущего класса, уровня или набора правил. Уберите их из выбора, чтобы продолжить.</p>{unavailableSpellIds.map((id) => <button className="game-action is-compact" key={id} type="button" onClick={() => {
        setDraft(current => setClassSpells(current, spellKey, { knownSpellIds: knownSpellIds.filter(spellId => spellId !== id), preparedSpellIds: preparedSpellIds.filter(spellId => spellId !== id) }))
        setNotice('')
      }}><X size={14} />Убрать «{spellNameById(id) ?? id}»</button>)}</div>}
      {spellRules ? <>
        {combatActive ? <p className="preparation-guide">Во время боя менять выбор заклинаний нельзя. Вернитесь после боя.</p>
          : spellRules.preparedLimit > 0 && <p className="preparation-guide">
            {spellRules.mode === 'spellbook' ? 'Сначала добавьте заклинания в книгу, затем подготовьте нужные.' : 'Подготовьте заклинания до боя.'}
            {' '}Ячейки тратятся при сотворении.
          </p>}
        <label className="advancement-search"><Search size={16} /><input type="search" aria-label="Поиск заклинаний" value={developmentSearch} onChange={(event) => setDevelopmentSearch(event.target.value)} placeholder="Название или описание заклинания…" /></label>
        <div className="spell-choice-counters">
          {spellRules.cantrips > 0 && <span className={knownCantrips > spellRules.cantrips ? 'invalid' : ''}>Заговоры <b>{knownCantrips}/{spellRules.cantrips}</b></span>}
          {spellRules.mode === 'known' && <span className={knownLeveled > spellRules.spellsKnown ? 'invalid' : ''}>Известно <b>{knownLeveled}/{spellRules.spellsKnown}</b></span>}
          {spellRules.mode === 'spellbook' && <span className={knownLeveled > spellbookMaximum ? 'invalid' : ''}>В книге <b>{knownLeveled}/{spellbookMaximum}</b></span>}
          {(spellRules.mode === 'prepared' || spellRules.mode === 'spellbook') && <span className={preparedLeveled > spellRules.preparedLimit ? 'invalid' : ''}>Подготовлено <b>{preparedLeveled}/{spellRules.preparedLimit}</b></span>}
        </div>
        <nav className="advancement-level-filter"><button className={spellLevelFilter === 'combat' ? 'active' : ''} onClick={() => setSpellLevelFilter('combat')}>Исполняются в бою</button><button className={spellLevelFilter === 'all' ? 'active' : ''} onClick={() => setSpellLevelFilter('all')}>Все</button>{[...new Set(developmentSpells.map((spell) => spell.level))].sort((a, b) => a - b).map((level) => <button key={level} className={spellLevelFilter === level ? 'active' : ''} onClick={() => setSpellLevelFilter(level)}>{level === 0 ? 'Заговоры' : level}</button>)}</nav>
        {filteredDevelopmentSpells.length === 0 && <p className="advancement-empty" role="status">Заклинания не найдены. Измените запрос или выбранный круг.</p>}
        <SpellGrid spells={filteredDevelopmentSpells} allSpells={developmentSpells} rulesetId={rulesetId} mode={spellRules.mode}
          resetFilters={() => { setSpellLevelFilter('all'); setDevelopmentSearch('') }} preparationLimit={spellRules.preparedLimit}
          capacity={spellRules.cantrips + (spellRules.mode === 'known' ? spellRules.spellsKnown : spellRules.mode === 'spellbook' ? spellbookMaximum : spellRules.preparedLimit)}
          known={knownSpellIds} prepared={preparedSpellIds} disabled={combatActive} onToggle={toggleDevelopmentSpell} />
      </> : <p className="advancement-empty">Заклинания появятся здесь автоматически, если выбран класс-заклинатель.</p>}
    </section>}
  </div>

  if (finalPreparationReview) return <CharacterDevelopmentWizard
    panel={panel}
    draft={draft}
    stages={developmentStages}
    stage={developmentStage}
    onStageChange={stage => { setDevelopmentStage(stage); setNotice(''); setDevelopmentSearch('') }}
    stagedSetup={false}
    levelUpRequested={false}
    review={`Уровень ${player.level}: подготовлено ${preparedLeveled} из ${spellRules?.preparedLimit ?? 0}. Сохраните выбор до боя. Позже его можно изменить в листе героя.`}
    targetLevel={setupTargetLevel}
    saving={saving}
    valid={developmentValid}
    notice={notice}
    hint={developmentHint}
    missing={missing}
    onFinish={saveCharacter}
    onClose={onClose}
    summary={developmentSummary}
  >{developmentContent}</CharacterDevelopmentWizard>

  if (startedAsSetup.current && !player.characterSetupRequired && player.level >= targetLevel) return <CharacterDevelopmentWizard
    panel={panel}
    draft={draft}
    stages={developmentStages}
    stage={developmentStage}
    onStageChange={stage => { setDevelopmentStage(stage); setNotice(''); setDevelopmentSearch('') }}
    stagedSetup={false}
    levelUpRequested={false}
    completed
    targetLevel={setupTargetLevel}
    saving={false}
    valid
    notice=""
    hint=""
    onFinish={onClose}
    onClose={onClose}
    summary={developmentSummary}
  >
    <section className="advancement-block development-stage-intro character-development-complete">
      <header><div><Sparkles size={20} /><span><strong>Герой готов к приключению</strong><small>{playerRoleLabel(player)}</small></span></div><b>{player.level} уровень</b></header>
      <p>Все обязательные выборы сохранены. Здоровье: {player.hp} из {player.maxHp}. Можно присоединяться к отряду.</p>
      <DevelopmentList facts={developmentSummary} />
    </section>
  </CharacterDevelopmentWizard>

  if (tab === 'advancement') return <CharacterDevelopmentWizard
    panel={panel}
    draft={draft}
    stages={developmentStages}
    stage={developmentStage}
    onStageChange={stage => { setDevelopmentStage(stage); setNotice(''); setDevelopmentSearch('') }}
    stagedSetup={stagedSetup}
    levelUpRequested={levelUpRequested}
    targetLevel={setupTargetLevel}
    saving={saving}
    valid={developmentValid}
    notice={notice}
    hint={developmentHint}
    missing={missing}
    onFinish={saveCharacter}
    onClose={onClose}
    summary={developmentSummary}
  >{developmentContent}</CharacterDevelopmentWizard>

  return (
    <div className="sheet-overlay" onMouseDown={onClose}>
      <section className={`character-editor${tab === 'sheet' ? ' personal-sheet' : ''}`} role="dialog" aria-modal="true" aria-label={`Лист персонажа: ${draft.character}`} onMouseDown={(event) => event.stopPropagation()}>
        <header className="editor-head">
          <div className="editor-avatar-column">
            <div className="editor-avatar" data-face={heroFaceMode(face)} style={heroFaceStyle(face)}>
              {!hasHeroPortrait(face) && <HeroFaceInitials hero={face} />}
              {tab === 'sheet' && classKey && <ClassEmblem classId={classKey} />}
            </div>
            {portraitControls && <CustomImagePicker compact label="Загрузить портрет" hasCustom={Boolean(player.portraitCustom)} onPreview={setPortraitPreview} onUpload={portraitControls.upload} onReset={portraitControls.reset} />}
          </div>
          <div><span>ЛИСТ ПЕРСОНАЖА</span><h2>{draft.character}</h2><p>{playerRoleLabel(draft)}</p>
            <p className="sheet-experience">{heroExperience(player, progression).details}</p>
          </div>
          <div className="editor-actions">
            <input ref={importInput} hidden type="file" accept="application/json,.json" onChange={(event) => importSheet(event.target.files?.[0])} />
            {/* Готового героя лист целиком заменяет только ведущий: игроку сервер откажет. */}
            {onImport && <button className="game-action is-compact" onClick={() => importInput.current?.click()} disabled={saving}><Upload size={15} />Импорт Skazanie JSON</button>}
            <button className="game-action is-compact" onClick={exportSheet}><Download size={15} />Экспорт</button>
            <button className="game-action is-icon close-editor" onClick={onClose} disabled={saving} aria-label="Закрыть лист персонажа"><X size={20} /></button>
          </div>
        </header>
        <nav className="editor-tabs"><button disabled={saving} className={tab === 'sheet' ? 'active' : ''} onClick={() => setTab('sheet')}>Основной лист</button><button disabled={saving} className={tab === 'story' ? 'active' : ''} onClick={() => setTab('story')}>История и особенности</button><button disabled={saving} className={String(tab) === 'advancement' ? 'active' : ''} onClick={() => setTab('advancement')}><Sparkles size={14} />Развитие</button>{!stagedSetup && <button onClick={() => { setLevelUpRequested(true); setDevelopmentStage('class'); setTab('advancement') }} disabled={saving || !developmentValid || !abilityScoreChoiceSaved}><Sparkles size={14} />Повысить уровень</button>}<span><Backpack size={14} />{draft.inventory.length} предметов</span></nav>
        <div className="editor-content">
          {tab === 'sheet' ? <>
            <section className="personal-identity">
              <h3>О герое</h3>
              <div className="sheet-section identity-grid">
                <Field label="Имя персонажа" value={draft.character} onChange={(value) => patch('character', value)} />
                <Field label="Имя игрока" value={draft.name} onChange={(value) => patch('name', value)} />
                <label className="sheet-field sheet-field--readonly"><span>Класс</span><select value={classKey ?? ''} disabled onChange={(event) => {
                  const next = DND_CLASS_OPTIONS.find((entry) => entry.key === event.target.value)
                  setDraft((current) => ({
                    ...current,
                    characterClass: next?.key,
                    role: next ? `${next.label} · ур. ${current.level}` : current.role,
                    subclass: undefined,
                    selectedFeatureIds: [],
                    classSkillProficiencies: [],
                    knownSpellIds: [],
                    preparedSpellIds: [],
                  }))
                }}><option value="">Выберите класс</option>{DND_CLASS_OPTIONS.map((entry) => <option key={entry.key} value={entry.key}>{entry.label}</option>)}</select></label>
                <label className="sheet-field"><span>{milestones.title}{classOption ? ` · с ${subclassLevel} ур.` : ''}</span><select value={draft.subclass ?? ''} disabled={!subclassUnlocked || fixedSubclass} onChange={(event) => {
                  const nextSubclass = event.target.value || undefined
                  setDraft((current) => {
                    const next = { ...current, subclass: nextSubclass }
                    return { ...next, selectedFeatureIds: normalizedSelectedFeatures(classSheet(next), catalogPolicy) }
                  })
                }}><option value="">{subclassUnlocked ? 'Выберите подкласс' : 'Ещё не открыт'}</option>{subclasses.map((entry) => <option key={entry.id} value={entry.name}>{entry.name}</option>)}</select></label>
                <Field label="Раса / вид" value={draft.species} onChange={(value) => patch('species', value)} />
                <Field label="Предыстория" value={draft.background} onChange={(value) => patch('background', value)} />
                <Field label="Мировоззрение" value={draft.alignment} onChange={(value) => patch('alignment', value)} />
              </div>
            </section>
            <section className="personal-abilities">
              <h3>Характеристики</h3>
              <table className="personal-scores">
                <thead><tr><th>Название</th><th>Знач.</th><th>Мод.</th><th>Спасбросок</th></tr></thead>
                <tbody>{(Object.keys(abilityNames) as Array<keyof Player['abilities']>).map(key => {
                  const save = draft.characterSheet?.saving_throws?.[key]
                  return <tr key={key}>
                    <th scope="row">{ABILITY_LABELS[key]}</th>
                    <td>{draft.abilities[key]}</td><td>{modifier(draft.abilities[key])}</td>
                    <td>{save ? signedScore(save.total) : '—'}</td>
                  </tr>
                })}</tbody>
              </table>
              <h3>Владение навыками</h3>
              <p>{draft.characterSheet?.skills
                ? Object.entries(draft.characterSheet.skills).filter(([, skill]) => skill.proficient || skill.expertise)
                  .map(([id, skill]) => `${SKILL_LABELS[id] ?? id} ${signedScore(skill.total)}`).join(' · ') || 'Нет владений'
                : [...new Set([...grantedSkills, ...selectedClassSkills].map(id => SKILL_LABELS[id.replaceAll('-', '_')]).filter(Boolean))].join(', ') || 'Нет данных о владении навыками'}</p>
              {draft.characterSheet?.passive_perception != null && <p>Пассивная внимательность · {draft.characterSheet.passive_perception}</p>}
              <div className="currency-editor"><span><Coins size={16} />Монеты</span>{(['copper', 'silver', 'gold', 'platinum'] as const).map((key) => <Field key={key} label={{ copper: 'Медь', silver: 'Серебро', gold: 'Золото', platinum: 'Платина' }[key]} type="number" min={0} value={draft.currency[key]} readOnly onChange={(value) => patch('currency', { ...draft.currency, [key]: Number(value) })} />)}</div>
            </section>
            <section className="personal-condition">
              <h3>Состояние</h3>
              {status && <p>{heroStatusSummary(status) || 'Нет активных состояний'}</p>}
              <div className="sheet-section combat-grid">
                <p className="sheet-section-note">Боевые параметры рассчитаны правилами игры.</p>
                <Field label="Уровень" type="number" min={1} max={12} value={draft.level} readOnly onChange={(value) => {
                  const level = Math.max(1, Math.min(12, Number(value) || 1))
                  setDraft((current) => ({ ...current, level, role: classOption ? `${classOption.label} · ур. ${level}` : current.role }))
                }} />
                <Field label="Опыт" type="number" min={0} value={draft.experience} readOnly onChange={(value) => patch('experience', Number(value))} />
                <Field label="Текущие хиты" type="number" min={0} value={draft.hp} readOnly onChange={(value) => patch('hp', Number(value))} />
                <Field label="Максимум хитов" type="number" min={1} value={draft.maxHp} readOnly onChange={(value) => patch('maxHp', Number(value))} />
                <Field label="Класс доспеха" type="number" min={0} value={draft.armor} readOnly onChange={(value) => patch('armor', Number(value))} />
                <label className="sheet-field sheet-field--readonly"><span>Скорость</span><input readOnly title={draft.speed + ' фт'} value={sheetMeasures.distance(draft.speed)} /></label>
                <Field label="Бонус мастерства" type="number" min={0} value={draft.proficiency} readOnly onChange={(value) => patch('proficiency', Number(value))} />
              </div>
              {draft.characterSheet?.initiative != null && <p>Инициатива · {draft.characterSheet.initiative >= 0 ? '+' : ''}{draft.characterSheet.initiative}</p>}
              {draft.characterSheet?.spellcaster && <p>Атака заклинанием · {draft.characterSheet.spellcaster.attack_bonus >= 0 ? '+' : ''}{draft.characterSheet.spellcaster.attack_bonus} · Сл {draft.characterSheet.spellcaster.save_dc}</p>}
              {Object.entries(resources ?? {}).filter(([, pool]) => pool.max > 0).map(([id, pool]) =>
                <p key={id}>{heroResourceLabel(id)} · {pool.current} / {pool.max}</p>)}
              {spellRules && spellRules.preparedLimit > 0 && <section className="sheet-preparation">
                <div><b>Подготовлено {preparedLeveled} из {spellRules.preparedLimit}</b>
                  <p>{preparedLeveled ? preparedNames : 'Выберите заклинания до начала боя.'}</p>
                </div>
                {combatActive ? <span>Подготовку можно изменить после боя.</span>
                  : <button type="button" disabled={saving} className="game-action is-compact" onClick={() => { setDevelopmentStage('spells'); setTab('advancement') }}>Подготовить заклинания</button>}
              </section>}
              {draft.combatActions?.filter(action => action.category === 'class').map(action => <details key={action.id}>
                <summary>{action.name}</summary>
                <p>{sheetMeasures.describeDistances(action.description)} {action.supportNote}</p>
              </details>)}
            </section>
          </> : tab === 'story' ? <div className="story-editor-grid">
            {player.creationBenefits && <section className="advancement-block">
              <h3>Создание по PHB 2014</h3>
              <p>Инструменты: {Array.isArray(player.creationBenefits.tool_proficiency_labels) ? player.creationBenefits.tool_proficiency_labels.join(', ') || 'нет' : 'нет'}</p>
              <p>Языки: {Array.isArray(player.creationBenefits.language_labels) ? player.creationBenefits.language_labels.join(', ') : ''}</p>
              {Array.isArray(player.creationBenefits.owned_assets) && player.creationBenefits.owned_assets.length > 0 && <p>Имущество вне рюкзака: {player.creationBenefits.owned_assets.map((asset) => String((asset as { name: string }).name)).join(', ')}.</p>}
              {Array.isArray(player.creationBenefits.domain_spell_names) && player.creationBenefits.domain_spell_names.length > 0 && <p>Всегда подготовленные заклинания домена: {player.creationBenefits.domain_spell_names.join(', ')}</p>}
              {player.creationBenefits.feat != null && <p>Черта: {String((player.creationBenefits.feat as { name?: string }).name ?? '')}. Игровые эффекты черт поддержаны частично.</p>}
              {((player.creationBenefits.class as { features?: Array<{ id: string; name: string; summary: string }> })?.features ?? []).map((feature) => <p key={feature.id}><strong>{feature.name}.</strong> {feature.summary}</p>)}
            </section>}
            <TextField label="Предыстория" value={draft.backstory} onChange={(value) => patch('backstory', value)} rows={7} />
            <TextField label="Черты характера" value={draft.traits} onChange={(value) => patch('traits', value)} />
            <TextField label="Идеалы" value={draft.ideals} onChange={(value) => patch('ideals', value)} />
            <TextField label="Привязанности" value={draft.bonds} onChange={(value) => patch('bonds', value)} />
            <TextField label="Слабости" value={draft.flaws} onChange={(value) => patch('flaws', value)} />
            <TextField label="Умения и особенности" value={draft.features} onChange={(value) => patch('features', value)} rows={6} />
            <TextField label="Заметки" value={draft.notes} onChange={(value) => patch('notes', value)} rows={5} />
          </div> : developmentContent}
        </div>
        <footer className="editor-footer"><p>{notice || (developmentValid ? stagedSetup ? `Уровень ${draft.level} из ${setupTargetLevel}: выбор готов.` : 'Изменения сохранятся в этой кампании.' : developmentHint)}</p><button className="game-action is-primary" onClick={() => { void saveCharacter() }} disabled={saving}><Save size={16} />{saving ? 'Сохраняем…' : stagedSetup ? (draft.level >= setupTargetLevel ? 'Завершить подготовку' : `Сохранить выбор и перейти к уровню ${draft.level + 1}`) : 'Сохранить персонажа'}</button></footer>
      </section>
    </div>
  )
}

import { fittingAppearance } from './inventory-fitting'
import './inventory-workbench.css'
import { PouchBar, type usePouches } from './InventoryPouches'

function ItemImage({ item, zoom = 1 }: { item: InventoryItem; zoom?: number }) {
  const image = itemImageFor(item)
  const position = item.imagePosition ?? (!item.image ? starterItemPresentationFor(item)?.imagePosition : undefined)
  if (!image) return <div className="item-image-placeholder" role="img" aria-label={`Предмет: ${item.name}`}><PackageOpen size={27} /></div>
  if (item.imageCustom) return <img src={image} alt={item.name} style={{ objectFit: 'contain', objectPosition: 'center', transform: `scale(${zoom})` }} />
  if (image.includes('item-atlas')) return <div className="item-atlas-crop" role="img" aria-label={item.name} style={{ backgroundImage: `url(${image})`, backgroundPosition: position ?? '0% 0%', transform: `scale(${zoom})` }} />
  return <img src={image} alt={item.name} style={{ objectPosition: position ?? 'center', transform: `scale(${zoom})` }} />
}

type DollSlotId = 'neck' | 'cloak' | 'body' | 'brooch' | 'ring-1' | 'ring-2' | 'main_hand' | 'off_hand'

/**
 * Места куклы героя. Слот вещи приходит с сервера (`capabilities.equip_slot`,
 * каталог); кукла только раскладывает надетое по местам на теле. Колец два:
 * у сервера это разные слоты по виду кольца, а у героя — две руки.
 */
const DOLL_SLOTS: Array<{ id: DollSlotId; label: string; accepts: (slot: string) => boolean; icon: ReactNode }> = [
  { id: 'neck', label: 'Шея', accepts: (slot) => slot === 'focus' || slot.startsWith('neck'), icon: <Gem size={22} strokeWidth={1.4} /> },
  { id: 'cloak', label: 'Плащ', accepts: (slot) => slot === 'cloak', icon: <Wind size={22} strokeWidth={1.4} /> },
  { id: 'body', label: 'Доспех', accepts: (slot) => slot === 'body', icon: <Shirt size={22} strokeWidth={1.4} /> },
  { id: 'brooch', label: 'Брошь', accepts: (slot) => slot === 'brooch', icon: <Badge size={22} strokeWidth={1.4} /> },
  { id: 'ring-1', label: 'Кольцо', accepts: (slot) => slot.startsWith('ring'), icon: <Circle size={20} strokeWidth={1.4} /> },
  { id: 'ring-2', label: 'Кольцо', accepts: (slot) => slot.startsWith('ring'), icon: <Circle size={20} strokeWidth={1.4} /> },
  { id: 'main_hand', label: 'Главная рука', accepts: (slot) => slot === 'main_hand', icon: <Sword size={26} strokeWidth={1.3} /> },
  { id: 'off_hand', label: 'Вторая рука', accepts: (slot) => slot === 'off_hand', icon: <ShieldHalf size={26} strokeWidth={1.3} /> },
]
const DOLL_LEFT: DollSlotId[] = ['neck', 'cloak', 'body']
/** Тип данных перетаскивания: вещь героя по её id. */
const ITEM_DRAG_TYPE = 'application/x-skazanie-item'
const DOLL_RIGHT: DollSlotId[] = ['brooch', 'ring-1', 'ring-2']

function rarityClass(item: InventoryItem): string {
  return item.rarity ? `rarity-edge-${item.rarity.replace(' ', '-')}` : ''
}

function weaponLine(item: InventoryItem): string {
  const combat = item.combat
  if (!combat) return ''
  // Модификатор удара — только из серверной сводки: число считает движок тем
  // же путём, что и атаку, а без сводки (чужой герой) кукла его не угадывает.
  const summary = item.attack_summary
  if (summary) {
    const sign = summary.attack_modifier >= 0 ? '+' : ''
    const kind = (damageTypeLabel(summary.damage_type) || summary.damage_type).toLocaleLowerCase('ru')
    const range = summary.kind === 'ranged' ? ` · ${summary.normal_range_feet}/${summary.range_feet} фт.` : ''
    return `Атака ${sign}${summary.attack_modifier} · ${russianDice(summary.damage_expression)} ${kind}${range}`
  }
  const ability = combat.ability ? abilityNames[combat.ability] : ''
  const range = combat.kind === 'melee' ? '' : ` · ${combat.normalRange}/${combat.longRange ?? combat.normalRange} фт.`
  return `${russianDice(combat.damage)} ${damageTypeLabel(combat.damageType) || combat.damageType}${ability ? ` · ${ability}` : ''}${range}`
}

function InventoryComparison({ worn, item }: { worn: InventoryItem; item: InventoryItem }) {
  const weapons = Boolean(worn.combat && item.combat)
  const rows: Array<[string, (value: InventoryItem) => string]> = []
  if (weapons) {
    rows.push(['Базовый урон', value => russianDice(value.combat!.damage)])
    rows.push(['Тип урона', value => damageTypeLabel(value.combat!.damageType) || value.combat!.damageType])
  } else if (worn.properties || item.properties) {
    rows.push(['Свойства', value => value.properties || '—'])
  }
  rows.push(['Вес за шт.', value => value.weight.toLocaleString('ru') + ' фнт.'])
  return <table className="inv-comparison" aria-label="Сравнение с надетой вещью">
    <thead><tr><th scope="col">Сравнение</th><th scope="col">{worn.name}</th><th scope="col">{item.name}</th></tr></thead>
    <tbody>{rows.map(([label, format]) => <tr key={label}><th scope="row">{label}</th><td>{format(worn)}</td><td>{format(item)}</td></tr>)}</tbody>
  </table>
}

export function InventoryView({
  pouches,
  bestiaryReader,
  player,
  party,
  enemyTargets = [],
  combatActive = false,
  combatItemTurnAvailable = false,
  combatActionAvailable = true,
  combatObjectInteractionAvailable = true,
  combatBonusActionAvailable = true,
  busy = false,
  error,
  onEquip,
  onUse,
  onTransfer,
  onAttune,
  onActivate,
  onCreateHero,
  onSelectHero,
  selectableHeroIds,
  campaignId = '',
  appearance,
  itemImageControls,
}: {
  player: Player
  party: Player[]
  enemyTargets?: Array<{ id: string; label: string }>
  combatActive?: boolean
  combatItemTurnAvailable?: boolean
  combatActionAvailable?: boolean
  combatObjectInteractionAvailable?: boolean
  combatBonusActionAvailable?: boolean
  busy?: boolean
  error?: string | null
  onEquip: (itemId: string, equipped: boolean, slot?: 'off_hand') => void
  onUse: (itemId: string, options?: ItemUseOptions) => void
  onTransfer: (itemId: string, recipientId: string, quantity: number) => void
  onAttune: (itemId: string, attuned: boolean) => void
  onActivate: (itemId: string, activated: boolean) => void
  onCreateHero?: () => void
  /** Переключение героя во вкладке: только герои, к которым у зрителя есть доступ. */
  onSelectHero?: (heroId: string) => void
  selectableHeroIds?: string[]
  bestiaryReader?: Reader
  campaignId?: string
  appearance?: ActorAppearance
  /** Своя картинка вещи (этап В5): владелец вещи или ведущий; иначе кнопок нет. */
  pouches?: ReturnType<typeof usePouches>
  itemImageControls?: (itemId: string) => CustomImageControls | null
}) {
  const [query, setQuery] = useState('')
  const [itemPreview, setItemPreview] = useState<{ itemId: string; url: string } | null>(null)
  const sale = useSaleMarks()
  const [category, setCategory] = useState<InventoryCategory>('all')
  const [sort, setSort] = useState<InventorySort>('default')
  const [slotFilter, setSlotFilter] = useState<DollSlotId | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [dragItemId, setDragItemId] = useState<string | null>(null)
  const [dropTarget, setDropTarget] = useState<DollSlotId | 'bag' | null>(null)
  const bagRef = useRef<HTMLElement>(null)
  const equipmentRef = useRef<HTMLElement>(null)
  const detailRef = useRef<HTMLElement>(null)
  const [inspect, setInspect] = useState(false)
  const [fitting, setFitting] = useState(false)
  const inspectItem = (item: InventoryItem) => { setInspect(true); choose(item.id, false) }
  const itemTip = useItemTooltip(player, inspectItem)
  const [revealTick, setRevealTick] = useState(0)
  const choose = (itemId: string, preview = true) => {
    setSelectedId(itemId)
    const narrow = window.matchMedia?.('(max-width: 980px)').matches
    setFitting(preview && !narrow)
    if (narrow) setInspect(true)
    setRevealTick(value => value + 1)
  }
  const reveal = (element: HTMLElement | null, block: ScrollLogicalPosition) => {
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    element?.focus({ preventScroll: true })
    element?.scrollIntoView({ block, behavior: reduced ? 'auto' : 'smooth' })
  }
  useEffect(() => {
    if (!revealTick || !detailRef.current) return
    detailRef.current.scrollTop = 0
    if (window.matchMedia?.('(max-width: 980px)').matches) {
      detailRef.current.focus({ preventScroll: true })
      reveal(detailRef.current.closest<HTMLElement>('.inv-layout'), 'start')
    }
    else reveal(detailRef.current, 'nearest')
  }, [revealTick])
  const recipients = useMemo(() => party.filter((candidate) => candidate.id !== player.id), [party, player.id])
  const [recipientId, setRecipientId] = useState(recipients[0]?.id ?? '')
  const [transferQuantities, setTransferQuantities] = useState<Record<string, number>>({})
  const [useTargets, setUseTargets] = useState<Record<string, string>>({})
  const [chargeSpends, setChargeSpends] = useState<Record<string, number>>({})
  const [useModes, setUseModes] = useState<Record<string, 'target' | 'spill'>>({})
  const [pointTargets, setPointTargets] = useState<Record<string, { x: number; y: number }>>({})
  const [weaponTargets, setWeaponTargets] = useState<Record<string, string>>({})
  const useTargetOptions = [player, ...party.filter((candidate) => candidate.id !== player.id)]
  const usableWeapons = player.inventory.filter((item) => item.type === 'weapon' && item.quantity > 0)
  const totalWeight = useMemo(() => player.inventory.reduce((sum, item) => sum + item.weight * item.quantity, 0), [player.inventory])
  const totalQuantity = useMemo(() => player.inventory.reduce((sum, item) => sum + Math.max(0, item.quantity), 0), [player.inventory])
  const equippedCount = useMemo(() => player.inventory.filter((item) => item.equipped).length, [player.inventory])
  const attunedCount = useMemo(() => player.inventory.filter((item) => item.attuned_to === player.id).length, [player.inventory, player.id])
  const attunementLimit = player.inventoryLoad?.attunement_limit ?? 3
  const inventoryCapacity = player.inventoryLoad?.capacity ?? Math.max(0, player.abilities.str * 15)
  const inventoryOverloaded = player.inventoryLoad?.encumbered ?? totalWeight > inventoryCapacity
  const loadShare = inventoryCapacity > 0 ? Math.min(1, totalWeight / inventoryCapacity) : 0
  const normalizedQuery = query.trim().toLocaleLowerCase('ru').replaceAll('ё', 'е')
  const missingModels = useMemo(() => itemsWithoutModel(player, appearance), [appearance, player])

  // Раскладка надетого по местам куклы. Что не нашло места (вещь сюжета со
  // своим слотом), остаётся строкой «Ещё надето», а не пропадает.
  const { doll, extraWorn } = useMemo(() => {
    const assigned = new Map<DollSlotId, InventoryItem>()
    const extra: InventoryItem[] = []
    for (const item of player.inventory.filter((entry) => entry.equipped)) {
      const slot = equipSlotOf(item)
      const place = DOLL_SLOTS.find((entry) => entry.accepts(slot) && !assigned.has(entry.id))
      if (place) assigned.set(place.id, item)
      else extra.push(item)
    }
    return { doll: assigned, extraWorn: extra }
  }, [player.inventory])
  const mainWeapon = doll.get('main_hand')
  const offHandBlocked = !doll.get('off_hand') && mainWeapon?.combat?.twoHanded === true

  const [pouchId, setPouchId] = useState('')
  const pouch = pouches?.bags.find(bag => bag.id === pouchId)
  const contents = useMemo(() => pouch ? player.inventory.filter(item => pouch.items.includes(item.id)) : player.inventory, [pouch, player.inventory])
  const categoryCountFor = (value: InventoryCategory) => value === 'all'
    ? contents.length
    : contents.filter(item => value === 'sale' ? !!sale?.marks[item.id] : value === 'equipped' ? item.equipped : item.type === value).length
  const visibleCategories = inventoryCategoryOptions.filter(({ id }) => id === 'all' || id === category || categoryCountFor(id) > 0)
  const slotSpec = slotFilter ? DOLL_SLOTS.find((entry) => entry.id === slotFilter) : undefined
  const items = useMemo(() => {
    const filtered = contents.filter((item) => {
      const matchesQuery = !normalizedQuery || item.name.toLocaleLowerCase('ru').replaceAll('ё', 'е').includes(normalizedQuery)
      const matchesCategory = category === 'all'
        || category === 'sale' && !!sale?.marks[item.id]
        || category === 'equipped' && item.equipped
        || item.type === category
      const matchesSlot = !slotSpec || matchesEquipmentSlot(item, slotSpec)
      return matchesQuery && matchesCategory && matchesSlot
    })
    if (sort === 'default') return filtered
    return [...filtered].sort((left, right) => {
      if (sort === 'name') return left.name.localeCompare(right.name, 'ru')
      if (sort === 'type') return itemTypeNames[left.type].localeCompare(itemTypeNames[right.type], 'ru') || left.name.localeCompare(right.name, 'ru')
      if (sort === 'weight') return (right.weight * right.quantity) - (left.weight * left.quantity) || left.name.localeCompare(right.name, 'ru')
      return right.quantity - left.quantity || left.name.localeCompare(right.name, 'ru')
    })
  }, [category, normalizedQuery, contents, slotSpec, sort, sale])
  const selected = selectedInventoryItem(items, selectedId)
  const inspecting = inspect && Boolean(selected)
  const secondHand = slotFilter === 'off_hand'
  const comparisonSlot = selected && !selected.equipped && selected.capabilities?.equippable
    ? secondHand && selected.capabilities.off_hand ? 'off_hand' : equipSlotOf(selected)
    : ''
  const worn = comparisonSlot ? player.inventory.find(entry => entry.equipped && equipSlotOf(entry) === comparisonSlot) : undefined
  const fittingModel = useMemo(() => campaignId && selected
    ? fittingAppearance(appearance, selected, player.inventory, secondHand)
    : undefined, [appearance, campaignId, player.inventory, secondHand, selected])
  const tryingOn = Boolean(fittingModel && fitting && selected?.id === selectedId)
  const returnToBag = () => {
    setInspect(false)
    requestAnimationFrame(() => {
      reveal(bagRef.current?.querySelector<HTMLElement>('.inv-tile.is-selected') ?? bagRef.current, 'nearest')
      itemTip.close()
    })
  }
  useEffect(() => {
    if (!selected || selected.id !== selectedId) setInspect(false)
    if (!selected || selected.id !== selectedId || selected.equipped) setFitting(false)
  }, [selected?.id, selected?.equipped, selectedId])
  const activeRecipientId = recipients.some((candidate) => candidate.id === recipientId) ? recipientId : recipients[0]?.id ?? ''
  const recipientKey = recipients.map((candidate) => candidate.id).join('|')
  useEffect(() => {
    if (!recipients.some((candidate) => candidate.id === recipientId)) setRecipientId(recipients[0]?.id ?? '')
  }, [player.id, recipientId, recipientKey, recipients])
  useEffect(() => {
    setPouchId(''); setSelectedId(null); setSlotFilter(null); setQuery(''); setCategory('all')
    setInspect(false); setFitting(false); setItemPreview(null)
  }, [player.id])
  const setupRequired = player.characterSetupRequired === true
  const filtersActive = Boolean(query) || category !== 'all' || sort !== 'default' || slotFilter !== null
  const emptyInventoryMessage = setupRequired && player.characterSetupStage === 'leveling'
    ? { title: 'Завершите подготовку героя', text: 'После выбора стартовых уровней здесь появятся вещи.', action: 'Продолжить подготовку' }
    : setupRequired
    ? { title: 'Герой ещё не создан', text: 'Сначала завершите создание героя — после этого здесь появятся его вещи.', action: 'Создать героя' }
    : pouch && !contents.length
      ? { title: 'Мешочек пуст', text: 'Откройте «Вся сумка» и перетащите вещь на подпись мешочка.', action: null }
    : filtersActive && player.inventory.length
      ? { title: 'Ничего не найдено', text: slotSpec?.id === 'off_hand' ? 'Здесь доступны щиты и подходящее для второй руки оружие ближнего боя. Хват двумя руками выбирают при атаке.' : slotSpec ? `В сумке нет вещей для места «${slotSpec.label}».` : 'Попробуйте изменить запрос или сбросить фильтры.', action: null }
      : { title: 'Сумка пуста', text: 'Предметы появятся здесь, когда герой найдёт или получит их в приключении.', action: null }
  const heroChoices = party.filter((candidate) => !selectableHeroIds || selectableHeroIds.includes(candidate.id))

  const enemyTargetFor = (itemId: string) => {
    const choice = useTargets[itemId]
    return enemyTargets.some((candidate) => candidate.id === choice) ? choice : enemyTargets[0]?.id
  }
  const chargesToSpendFor = (item: InventoryItem) => {
    const use = item.capabilities?.use
    const minimum = use?.min_charges_to_spend
    const maximum = use?.max_charges_to_spend
    if (minimum == null || maximum == null) return undefined
    const availableMaximum = Math.min(maximum, item.capabilities?.charges?.current ?? 0)
    if (availableMaximum < minimum) return minimum
    const preferred = chargeSpends[item.id] ?? use?.default_charges_to_spend ?? minimum
    return Math.max(minimum, Math.min(availableMaximum, preferred))
  }
  const useModeFor = (item: InventoryItem) => useModes[item.id] ?? 'target'
  const pointTargetFor = (item: InventoryItem) => pointTargets[item.id] ?? { x: player.x, y: player.y }
  const partyTargetFor = (item: InventoryItem) => {
    const choice = useTargets[item.id]
    return useTargetOptions.some((candidate) => candidate.id === choice) ? choice : player.id
  }
  const weaponTargetFor = (item: InventoryItem) => {
    const choice = weaponTargets[item.id]
    return usableWeapons.some((weapon) => weapon.id === choice)
      ? choice
      : usableWeapons.find((weapon) => weapon.equipped)?.id ?? usableWeapons[0]?.id
  }
  const useOptionsFor = (item: InventoryItem): ItemUseOptions => {
    const use = item.capabilities?.use
    const mode = useModeFor(item)
    const targetsCreature = ['enemy', 'creature'].includes(use?.target ?? '')
    const usesPoint = use?.point_target === true && (use.kind === 'spill_zone' || mode === 'spill')
    return {
      targetId: targetsCreature && !usesPoint
        ? enemyTargetFor(item.id)
        : use?.target === 'party'
          ? partyTargetFor(item)
          : player.id,
      chargesToSpend: chargesToSpendFor(item),
      ...(usesPoint ? { to: pointTargetFor(item) } : {}),
      ...(mode === 'spill' ? { useMode: 'spill' } : {}),
      ...(use?.requires_weapon ? { weaponId: weaponTargetFor(item) } : {}),
    }
  }
  const useDisabledReasonFor = (item: InventoryItem) => {
    const use = item.capabilities?.use
    if (!use) return 'Для этого предмета нет доступного действия.'
    if (item.capabilities && item.capabilities.use?.combat_only && !combatActive) return 'Использовать можно только в бою.'
    if (combatActive && !combatItemTurnAvailable) return 'Использовать предмет можно только в свой ход.'
    if (combatActive && use.action_type === 'action' && !combatActionAvailable) return 'Действие уже потрачено.'
    if (combatActive && use.action_type === 'bonus_action' && !combatBonusActionAvailable) return 'Бонусное действие уже потрачено.'
    if (combatActive && use.kind === 'ration') return 'Паёк нельзя использовать во время боя.'
    if (item.capabilities && item.capabilities.use?.requires_equipped && !item.equipped) return 'Сначала экипируйте предмет.'
    if (['enemy', 'creature'].includes(use.target ?? '') && useModeFor(item) !== 'spill' && enemyTargets.length === 0) return 'Подходящей цели рядом нет.'
    if (use.requires_weapon && !weaponTargetFor(item)) return 'Выберите оружие для этого действия.'
    if (item.capabilities?.charges && item.capabilities.charges.current < (chargesToSpendFor(item) ?? use.charges_per_use ?? 0)) return 'Недостаточно зарядов.'
    return ''
  }
  const equipDisabledReasonFor = (item: InventoryItem) => {
    if (!combatActive) return ''
    const combatEquipAllowed = item.capabilities?.combat_equip === true
      || (!item.catalog_id && item.type === 'weapon' && Boolean(item.combat))
    if (!combatEquipAllowed) return 'В бою сейчас можно убрать или достать только оружие, ручной фокус или инструмент-фокус.'
    if (!combatItemTurnAvailable) return 'Убрать или достать предмет можно только в свой ход.'
    if (!combatObjectInteractionAvailable && !combatActionAvailable) return 'Взаимодействие с предметом и действие на этом ходу уже потрачены.'
    return ''
  }
  const equipCostHintFor = (item: InventoryItem) => {
    if (!combatActive) return ''
    const combatEquipAllowed = item.capabilities?.combat_equip === true
      || (!item.catalog_id && item.type === 'weapon' && Boolean(item.combat))
    if (!combatEquipAllowed) return 'Этот предмет можно сменить только вне боя.'
    return combatObjectInteractionAvailable
      ? 'Первое взаимодействие с предметом в этом ходу — бесплатно.'
      : 'Первое взаимодействие уже использовано: операция требует действия.'
  }
  const activationDisabledReasonFor = (item: InventoryItem) => {
    const activation = item.capabilities?.activation
    if (!activation) return 'Для этого предмета нет доступной активации.'
    if (activation.requires_equipped && !item.equipped) return 'Сначала экипируйте предмет.'
    if (activation.requires_attunement && item.attuned_to !== player.id) return 'Сначала настройтесь на предмет.'
    if (combatActive && !combatItemTurnAvailable) return 'Активировать предмет можно только в свой ход.'
    if (combatActive && !combatBonusActionAvailable) return 'Бонусное действие уже потрачено.'
    return ''
  }
  const attunementDisabledReasonFor = (item: InventoryItem) => {
    if (combatActive) return 'Настройка на предмет выполняется вне боя.'
    if (item.attuned_to && item.attuned_to !== player.id) return 'Предмет уже настроен на другого героя.'
    if (!item.attuned_to && attunedCount >= attunementLimit) return `Достигнут лимит настроенных предметов (${attunementLimit}).`
    return ''
  }
  const transferDisabledReasonFor = (item: InventoryItem) => {
    if (!recipients.length) return 'В отряде нет другого героя.'
    if (!activeRecipientId) return 'Выберите получателя.'
    if (combatActive) return 'Передача предметов во время боя недоступна.'
    if (item.equipped) return 'Сначала снимите предмет.'
    if (item.attuned_to) return 'Сначала разорвите настройку с предметом.'
    return ''
  }
  const transferQuantityFor = (item: InventoryItem) => Math.max(1, Math.min(Math.max(1, item.quantity), Math.floor(transferQuantities[item.id] ?? 1)))
  const setTransferQuantityFor = (item: InventoryItem, value: number) => {
    const maximum = Math.max(1, item.quantity)
    const next = Number.isFinite(value) ? Math.floor(value) : 1
    setTransferQuantities((current) => ({ ...current, [item.id]: Math.max(1, Math.min(maximum, next)) }))
  }

  const showAll = () => {
    setPouchId('')
    setQuery('')
    setCategory('all')
    setSlotFilter(null)
  }
  const pickSlot = (slot: DollSlotId) => {
    setPouchId('')
    const worn = doll.get(slot)
    setQuery('')
    setCategory('all')
    // У занятого места показываем и саму вещь, и варианты замены.
    setSlotFilter(slotFilter === slot || (worn && !worn.capabilities?.equippable) ? null : slot)
    if (worn) { choose(worn.id); return }
    setSelectedId(null)
    setInspect(false)
    requestAnimationFrame(() => reveal(bagRef.current, 'start'))
  }
  const slotNote = (item: InventoryItem) => {
    if (missingModels.has(item.id)) return { text: 'на фигуре не видно', tone: 'warn' }
    if (item.capabilities?.requires_attunement && item.attuned_to !== player.id) return { text: 'нужна настройка', tone: 'warn' }
    if (item.combat) return { text: weaponLine(item), tone: 'weapon' }
    if (item.attuned_to === player.id) return { text: 'настроено', tone: 'good' }
    if (item.rarity !== 'обычный') return { text: item.rarity, tone: '' }
    // Подпись не повторяет название места: «Доспех — доспех» ничего не говорит.
    return equipSlotOf(item) === 'off_hand' && item.type === 'armor' ? { text: 'щит', tone: '' } : null
  }
  // Перетаскивание — короткий путь к тем же командам, что и кнопки карточки:
  // сервер решает, можно ли надеть, а кукла только не предлагает заведомо
  // чужое место и в бою подчиняется тем же причинам отказа, что «Надеть».
  const dragItem = dragItemId ? player.inventory.find((item) => item.id === dragItemId) ?? null : null
  const dragBlockedReason = dragItem ? equipDisabledReasonFor(dragItem) : ''
  const dropChoice = (slot: DollSlotId) => {
    const spec = DOLL_SLOTS.find((entry) => entry.id === slot)
    if (!dragItem || dragItem.equipped || !spec || busy || dragBlockedReason || !matchesEquipmentSlot(dragItem, spec)) return null
    const choice = equipmentChoice(dragItem, player.inventory, combatActive, slot === 'off_hand')
    return !choice.blocked ? choice : null
  }
  const canDropOn = (slot: DollSlotId) => Boolean(dropChoice(slot))
  const canDropInBag = Boolean(dragItem?.equipped && dragItem.capabilities?.equippable && !busy && !dragBlockedReason)
  const startDrag = (event: DragEvent<HTMLElement>, item: InventoryItem) => {
    if (busy || (!item.capabilities?.equippable && !pouches?.bags.length)) { event.preventDefault(); return }
    event.dataTransfer.setData(ITEM_DRAG_TYPE, item.id)
    event.dataTransfer.setData('text/plain', item.name)
    event.dataTransfer.effectAllowed = 'move'
    setDragItemId(item.id)
  }
  const endDrag = () => { setDragItemId(null); setDropTarget(null) }
  const draggedId = (event: DragEvent<HTMLElement>) => dragItemId ?? (event.dataTransfer.getData(ITEM_DRAG_TYPE) || null)
  const dropOnSlot = (event: DragEvent<HTMLElement>, slot: DollSlotId) => {
    event.preventDefault()
    const itemId = draggedId(event)
    const choice = dropChoice(slot)
    endDrag()
    if (itemId && choice) { onEquip(itemId, true, choice.slot); showAll(); choose(itemId) }
  }
  const dropInBag = (event: DragEvent<HTMLElement>) => {
    event.preventDefault()
    const itemId = draggedId(event)
    const allowed = canDropInBag
    endDrag()
    if (itemId && allowed) { onEquip(itemId, false); showAll(); choose(itemId) }
  }
  const renderSlot = (id: DollSlotId) => {
    const spec = DOLL_SLOTS.find((entry) => entry.id === id)!
    const item = doll.get(id)
    const hand = id === 'main_hand' || id === 'off_hand'
    const blocked = id === 'off_hand' && offHandBlocked
    const note = item ? slotNote(item) : null
    const active = item ? selected?.id === item.id : slotFilter === id
    const droppable = canDropOn(id)
    return <button
      type="button"
      key={id}
      className={`doll-slot doll-slot--${hand ? 'hand' : 'body'}${item ? ` is-filled ${rarityClass(item)}` : ' is-empty'}${active ? ' is-active' : ''}${droppable ? ' can-drop' : ''}${dropTarget === id ? ' is-drop-target' : ''}`}
      aria-pressed={active}
      aria-description={item?.rarity}
      aria-label={item ? `${spec.label}: ${item.name}` : `${spec.label}: пусто${blocked ? ', занято двуручным оружием' : ''}`}
      title={item?.combat ? `${item.name} · ${weaponLine(item)}. ${weaponGripHint(item, player.inventory)}` : undefined}
      onClick={() => pickSlot(id)}
      draggable={Boolean(item?.capabilities?.equippable) && !busy}
      onDragStart={item ? (event) => startDrag(event, item) : undefined}
      onDragEnd={endDrag}
      onDragOver={(event) => { if (!droppable) return; event.preventDefault(); event.dataTransfer.dropEffect = 'move'; if (dropTarget !== id) setDropTarget(id) }}
      onDragLeave={() => setDropTarget((current) => current === id ? null : current)}
      onDrop={(event) => dropOnSlot(event, id)}
    >
      <span className="doll-slot-tile item-rarity-art" data-rarity={item?.rarity}>{item ? <ItemImage item={item} /> : spec.icon}</span>
      <span className="doll-slot-text">
        <small>{spec.label}</small>
        <b>{item ? item.name : blocked ? 'занята' : 'пусто'}</b>
        {note ? <em className={note.tone ? `is-${note.tone}` : undefined}>{note.text}</em> : blocked ? <em>двуручное оружие</em> : null}
      </span>
    </button>
  }

  const renderEquipActions = (item: InventoryItem) => {
    const reason = equipDisabledReasonFor(item)
    const canChooseHand = !item.equipped && item.capabilities?.off_hand
    const choices = canChooseHand && !slotFilter ? [false, true] : [slotFilter === 'off_hand' && !item.equipped]
    return choices.map((secondHand, index) => {
      const { slot, blocked, replaces } = equipmentChoice(item, player.inventory, combatActive, secondHand)
      const label = item.equipped ? 'Снять' : slot ? 'Во вторую руку' : canChooseHand ? 'В главную руку' : 'Надеть'
      const cost = !combatActive || reason || blocked ? '' : combatObjectInteractionAvailable ? ' · бесплатно' : ' · действие'
      return <div key={label} className="inv-equip-action">
        <button type="button" className={`game-action is-compact${!item.equipped && index === 0 ? ' item-action-main is-primary' : ''}`}
          disabled={busy || Boolean(reason || blocked)} title={reason || blocked || equipCostHintFor(item) || undefined}
          onClick={() => onEquip(item.id, !item.equipped, slot)}>{label}{cost}</button>
        {!reason && (blocked || replaces) && <small className="item-use-hint">{blocked || `Вместо ${replaces}`}</small>}
      </div>
    })
  }
  const renderDetail = (item: InventoryItem) => {
    const { description, properties, catalogDescription, focus, limitation } = displayItemText(item)
    const grip = weaponGripHint(item, player.inventory)
    const slot = equipSlotOf(item)
    const equipSlot = equipSlotNames[comparisonSlot || slot] ?? DOLL_SLOTS.find((place) => place.accepts(slot))?.label
    const activated = item.capabilities?.activated ?? item.activated === true
    const scroll = item.capabilities?.use?.kind === 'spell_scroll'
    const useDisabledReason = item.capabilities?.usable && !scroll ? useDisabledReasonFor(item) : ''
    const activationDisabledReason = item.capabilities?.activatable ? activationDisabledReasonFor(item) : ''
    const attunementDisabledReason = item.capabilities?.requires_attunement ? attunementDisabledReasonFor(item) : ''
    const transferDisabledReason = transferDisabledReasonFor(item)
    const imageControls = itemImageControls?.(item.id) ?? null
    const shownItem = itemPreview?.itemId === item.id ? { ...item, image: itemPreview.url, imageCustom: true } : item
    return <article key={item.id} tabIndex={-1} ref={detailRef} className={`inv-detail ${rarityClass(item)}`} aria-label={`Вещь: ${item.name}`}>
      <div className="inv-inspect-tools">
        {inspecting ? <button type="button" className="game-action is-back is-compact" onClick={returnToBag}><Backpack size={16}/>К сумке</button>
          : <button type="button" className="game-action is-compact" onClick={() => inspectItem(item)}><Search size={16}/>Осмотреть</button>}
        {fittingModel && <button type="button" className="game-action is-compact" aria-pressed={tryingOn} onClick={() => {
          setSelectedId(item.id); setFitting(!tryingOn)
        }}>{tryingOn ? 'Отменить примерку' : 'Примерить'}</button>}
      </div>
      <ItemCard item={shownItem} player={player} mark={item.origin === 'stolen' && <i className="item-stolen-mark" title="Краденое. Это видите только вы и ведущий: за столом о находке никто не знает, пока вы не скажете сами.">КРАДЕНОЕ</i>} />
      <div className="inv-detail-body">
        {item.id.startsWith('armory:') && <p className="inv-grip">Выдано в королевской оружейной Валедора.</p>}
        {sale && canMark(item) && <button type="button" className="game-action is-compact" aria-pressed={!!sale.marks[item.id]}
          onClick={() => sale.toggle(item)}>
          {sale.marks[item.id] ? 'Снять метку «На продажу» · ×' + sale.marks[item.id].quantity : 'На продажу'}
        </button>}
        {missingModels.has(item.id) && <p className="inv-detail-description">Предмет надет, но на фигуре его не видно.</p>}
        {worn && <InventoryComparison worn={worn} item={item} />}
        <dl className="inv-detail-facts">
          <div><dt>в сумке</dt><dd>×{item.quantity}</dd></div>
          {!!item.water_filled && <div><dt>с питьевой водой</dt><dd>×{item.water_filled}</dd></div>}
          {item.quantity > 1 && item.weight > 0 && Number.isFinite(item.weight) && <div><dt>общий вес</dt><dd>{(item.weight * item.quantity).toLocaleString('ru')} фнт.</dd></div>}
          {equipSlot && <div><dt>{item.equipped ? 'место' : 'куда надеть'}</dt><dd>{equipSlot}</dd></div>}
        </dl>
        {item.capabilities?.equippable && <div className="inv-fitting-actions">
          {renderEquipActions(item)}
          {combatActive && <small className="item-use-hint" role="status">{equipDisabledReasonFor(item) || equipCostHintFor(item)}</small>}
        </div>}
        <TipTerms text={[description, focus, properties, grip, item.capabilities?.charges && 'заряды'].filter(Boolean).join(' ')} />
        {grip && <p className="inv-grip">{grip}</p>}
        {!!item.contents?.length && <section className="inv-contents">
          <h4>Состав набора</h4>
          <ul>{item.contents.map((entry, index) => <li key={index}>{entry.name} <b>×{entry.quantity}</b>{!!entry.water_filled && ` · с водой ×${entry.water_filled}`}</li>)}</ul>
          <p>Содержимое учитывается вместе с набором. Выбрать отдельную вещь из него нельзя.</p>
        </section>}
        {item.equipped && <div className="item-state-list"><span className="active">Надето</span></div>}
        {catalogDescription && <details className="item-mechanics-limitation">
          <summary>Описание из каталога</summary>
          <p>{catalogDescription}</p>
        </details>}
        {item.capabilities?.mechanics_status && item.capabilities.mechanics_status !== 'verified' && limitation && <details className="item-mechanics-limitation">
          <summary><strong>{item.capabilities.mechanics_status === 'ruling-only' ? 'Требует решения ведущего' : 'Есть ограничение'}</strong><span>Подробнее</span></summary>
          <p>{limitation}</p>
        </details>}
      </div>
      <div className="inv-detail-actions item-actions">
        {item.id === FIELD_BOOK && item.quantity > 0 && bestiaryReader?.actorId === player.id && <BestiaryButton reader={bestiaryReader} />}
        {item.capabilities?.usable && item.capabilities.use?.use_modes && <label className="item-use-target">
          <span>Режим</span>
          <select value={useModeFor(item)} disabled={busy} aria-label={`Режим использования: ${item.name}`} onChange={(event) => setUseModes((current) => ({ ...current, [item.id]: event.target.value as 'target' | 'spill' }))}>
            <option value="target">Бросить в цель</option>
            <option value="spill">Разлить на клетку</option>
          </select>
        </label>}
        {item.capabilities?.usable && !scroll && ['party', 'enemy', 'creature'].includes(item.capabilities.use?.target ?? '')
          && !(item.capabilities.use?.point_target && useModeFor(item) === 'spill') && <label className="item-use-target">
          <span>Цель</span>
          <select value={['enemy', 'creature'].includes(item.capabilities.use?.target ?? '') ? enemyTargetFor(item.id) ?? '' : partyTargetFor(item)} disabled={busy} aria-label={`Цель использования: ${item.name}`} onChange={(event) => setUseTargets((current) => ({ ...current, [item.id]: event.target.value }))}>
            {(['enemy', 'creature'].includes(item.capabilities.use?.target ?? '') ? enemyTargets : useTargetOptions.map((candidate) => ({ id: candidate.id, label: candidate.id === player.id ? `${candidate.character} (сам)` : candidate.character }))).map((candidate) => <option key={candidate.id} value={candidate.id}>{candidate.label}</option>)}
          </select>
        </label>}
        {item.capabilities?.usable && item.capabilities.use?.point_target
          && (item.capabilities.use.kind === 'spill_zone' || useModeFor(item) === 'spill') && <fieldset className="item-point-target">
          <legend>Клетка</legend>
          <label><span>X</span><input type="number" value={pointTargetFor(item).x} disabled={busy} aria-label={`Координата X: ${item.name}`} onChange={(event) => setPointTargets((current) => ({ ...current, [item.id]: { ...pointTargetFor(item), x: Number(event.target.value) } }))} /></label>
          <label><span>Y</span><input type="number" value={pointTargetFor(item).y} disabled={busy} aria-label={`Координата Y: ${item.name}`} onChange={(event) => setPointTargets((current) => ({ ...current, [item.id]: { ...pointTargetFor(item), y: Number(event.target.value) } }))} /></label>
        </fieldset>}
        {item.capabilities?.usable && item.capabilities.use?.requires_weapon && <label className="item-use-target">
          <span>Оружие</span>
          <select value={weaponTargetFor(item) ?? ''} disabled={busy || usableWeapons.length === 0} aria-label={`Оружие для покрытия: ${item.name}`} onChange={(event) => setWeaponTargets((current) => ({ ...current, [item.id]: event.target.value }))}>
            {usableWeapons.map((weapon) => <option key={weapon.id} value={weapon.id}>{weapon.name}{weapon.equipped ? ' · в руках' : ''}</option>)}
          </select>
        </label>}
        {item.capabilities?.usable && item.capabilities.use?.min_charges_to_spend != null && item.capabilities.use.max_charges_to_spend != null && <label className="item-charge-spend">
          <span>Заряды</span>
          <select value={chargesToSpendFor(item)} disabled={busy} aria-label={`Заряды для использования: ${item.name}`} onChange={(event) => setChargeSpends((current) => ({ ...current, [item.id]: Number(event.target.value) }))}>
            {Array.from(
              { length: Math.max(0, Math.min(item.capabilities.use.max_charges_to_spend, item.capabilities.charges?.current ?? 0) - item.capabilities.use.min_charges_to_spend + 1) },
              (_, index) => item.capabilities!.use!.min_charges_to_spend! + index,
            ).map((charges) => <option key={charges} value={charges}>{charges}</option>)}
          </select>
        </label>}
        {item.capabilities?.usable && scroll && <small className="item-use-hint">Выберите свиток в разделе «Вещи» на ленте действий.</small>}
        {item.capabilities?.usable && !scroll && <button className="item-action-main game-action is-primary is-compact" disabled={busy || Boolean(useDisabledReason)} title={useDisabledReason || undefined} onClick={() => onUse(item.id, useOptionsFor(item))}>
          Использовать · {item.capabilities.use?.action_type === 'bonus_action' ? 'бонус' : item.capabilities.use?.action_type === 'action' ? 'действие' : 'вне боя'}
        </button>}
        {item.capabilities?.usable && useDisabledReason && <small className="item-use-hint" role="status">{useDisabledReason}</small>}
        {item.capabilities?.activatable && <button className={`game-action is-compact${activated ? ' item-action-main is-primary' : ''}`} disabled={busy || Boolean(activationDisabledReason)} title={activationDisabledReason || undefined} onClick={() => onActivate(item.id, !activated)}>
          {activated ? 'Погасить' : 'Зажечь'}{combatActive ? ' · бонус' : ''}
        </button>}
        {item.capabilities?.activatable && activationDisabledReason && <small className="item-use-hint" role="status">{activationDisabledReason}</small>}
        {item.capabilities?.requires_attunement && <button className="game-action is-compact" disabled={busy || Boolean(attunementDisabledReason)} title={attunementDisabledReason || undefined} onClick={() => onAttune(item.id, item.attuned_to !== player.id)}>{item.attuned_to === player.id ? 'Разорвать настройку' : 'Настроиться'}</button>}
        {item.capabilities?.requires_attunement && attunementDisabledReason && <small className="item-use-hint" role="status">{attunementDisabledReason}</small>}
        {item.id !== FIELD_BOOK && recipients.length > 0 && <div className="item-transfer">
          <label className="item-transfer-recipient"><span>Кому</span><select value={activeRecipientId} disabled={busy || Boolean(transferDisabledReason)} aria-label="Получатель передачи" onChange={(event) => setRecipientId(event.target.value)}>{recipients.map((candidate) => <option key={candidate.id} value={candidate.id}>{candidate.character}</option>)}</select></label>
          <label><span>Сколько</span><input type="number" min={1} max={Math.max(1, item.quantity)} step={1} value={transferQuantityFor(item)} disabled={busy || Boolean(transferDisabledReason)} aria-label={`Количество для передачи: ${item.name}`} onChange={(event) => setTransferQuantityFor(item, Number(event.target.value))} /></label>
          <button className="game-action is-compact" disabled={busy || Boolean(transferDisabledReason)} title={transferDisabledReason || undefined} onClick={() => onTransfer(item.id, activeRecipientId, transferQuantityFor(item))}>Передать</button>
          {transferDisabledReason && <small className="item-use-hint" role="status">{transferDisabledReason}</small>}
        </div>}
        {imageControls && <CustomImagePicker key={`${campaignId}:${player.id}:${item.id}`} label="Загрузить картинку" hasCustom={Boolean(item.imageCustom)} onPreview={(url) => setItemPreview(url ? { itemId: item.id, url } : null)} onUpload={imageControls.upload} onReset={imageControls.reset} />}
      </div>
    </article>
  }

  return <section className={`section-page inventory-page inventory-page--doll inv-workbench${inspecting ? ' is-inspecting' : ''}`}
    onKeyDown={event => {
      if (inspecting && event.key === 'Escape' && !event.defaultPrevented && !(event.target as Element).closest('select, input, dialog, [role="dialog"]')) {
        event.stopPropagation()
        returnToBag()
      }
    }}>
    <header className="inv-head">
      <div><h1>{inspecting ? 'Осмотр вещи' : 'Снаряжение'}</h1><p>{playerRoleLabel(player)}</p></div>
      {onSelectHero && heroChoices.length > 1 && <nav className="inv-heroes" aria-label="Чьи вещи показать">
        {heroChoices.map((hero) => <button type="button" key={hero.id} className={hero.id === player.id ? 'active' : ''} aria-pressed={hero.id === player.id} onClick={() => onSelectHero(hero.id)}>
          <span className="inv-hero-face" data-face={heroFaceMode(hero)} style={heroFaceStyle(hero)}>{!hasHeroPortrait(hero) && <HeroFaceInitials hero={hero} />}</span>{hero.character}
        </button>)}
      </nav>}
    </header>
    {error && <p className="item-error" role="alert">{error}</p>}
    {setupRequired ? <div className="empty-inventory empty-inventory--setup"><Backpack size={31} /><h3>{emptyInventoryMessage.title}</h3><p>{emptyInventoryMessage.text}</p>{onCreateHero && <button className="game-action is-primary" type="button" onClick={onCreateHero}><Sparkles size={15} />{emptyInventoryMessage.action}</button>}</div> : <div className="inv-layout">
      <section ref={bagRef} tabIndex={-1} className="inv-panel inv-bag" aria-label="Сумка">
        <header className="inv-panel-head">
          <h2>Сумка</h2>
          <div className={`inv-load${inventoryOverloaded ? ' is-over' : ''}`} title={`${totalWeight.toFixed(1)} из ${inventoryCapacity} фнт.`}>
            <span>{totalWeight.toFixed(1)} / {inventoryCapacity} фнт.</span><i aria-hidden="true"><b style={{ width: `${Math.round(loadShare * 100)}%` }} /></i>
          </div>
          <span className="inv-coins"><Coins size={15} />{player.currency.gold} зм · {player.currency.silver} см · {player.currency.copper} мм{player.currency.platinum ? ` · ${player.currency.platinum} пм` : ''}</span>
        </header>
        {pouches && <PouchBar key={pouches.key} organizer={pouches} active={pouch} selected={selected}
          drag={dragItem} endDrag={endDrag} open={id => { showAll(); setPouchId(id) }} />}
        <div className="inv-bag-tools">
          <nav className="inventory-categories" aria-label="Категории инвентаря">
            {visibleCategories.map(({ id, label }) => <button type="button" key={id} className={category === id && !slotFilter ? 'active' : ''} aria-pressed={category === id && !slotFilter} onClick={() => { setCategory(id); setSlotFilter(null) }}><span>{label}</span><b>{categoryCountFor(id)}</b></button>)}
            {slotSpec && <button type="button" className="active inv-slot-filter" aria-pressed="true" onClick={() => setSlotFilter(null)}><span>Для места: {slotSpec.label}</span><X size={13} /></button>}
          </nav>
          <label className="inventory-search"><Search size={15} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Найти в сумке…" aria-label="Поиск по инвентарю" /></label>
          <label className="inventory-sort"><select value={sort} aria-label="Сортировка инвентаря" disabled={busy} onChange={(event) => setSort(event.target.value as InventorySort)}>{inventorySortOptions.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}</select></label>
          {filtersActive && <button type="button" className="inventory-clear game-action is-compact" onClick={() => { showAll(); setSort('default') }}><X size={14} />Сбросить</button>}
        </div>
        <p className="inventory-result-count" aria-live="polite">{items.length === player.inventory.length ? `Всего предметов — ${totalQuantity}. Галочкой отмечено надетое.` : `Показано ${items.length} из ${player.inventory.length} стопок`}</p>
        {items.length ? <div className={`inv-grid${dropTarget === 'bag' ? ' is-drop-target' : ''}`} role="list" onDragOver={(event) => { if (!canDropInBag) return; event.preventDefault(); event.dataTransfer.dropEffect = 'move'; if (dropTarget !== 'bag') setDropTarget('bag') }} onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropTarget((current) => current === 'bag' ? null : current) }} onDrop={dropInBag}>{items.map((item) => <div role="listitem" key={item.id}><button
          type="button"
          className={`inv-tile ${rarityClass(item)}${selected?.id === item.id ? ' is-selected' : ''}`}
          aria-pressed={selected?.id === item.id}
          aria-description={item.rarity}
          aria-label={`${item.name}${item.quantity > 1 ? `, ${item.quantity} шт.` : ''}${item.equipped ? ', надето' : sale?.marks[item.id] ? ', на продажу' : ''}`}
          {...itemTip.bind(item)}
          onClick={() => choose(item.id)}
          draggable={Boolean(item.capabilities?.equippable || pouches?.bags.length) && !busy}
          onDragStart={(event) => startDrag(event, item)}
          onDragEnd={endDrag}
        >
          <span className="inv-tile-art item-rarity-art" data-rarity={item.rarity}><ItemImage item={item} />
            {sale?.marks[item.id] && <i className="inv-tile-worn" aria-hidden="true" title="На продажу"><SaleTag size={12}/></i>}
            {item.equipped && <i className="inv-tile-worn" aria-hidden="true"><Check size={12} strokeWidth={3} /></i>}
            {item.quantity > 1 && <i className="inv-tile-qty" aria-hidden="true">×{item.quantity}</i>}
            {item.origin === 'stolen' && <i className="inv-tile-stolen" aria-hidden="true" title="Краденое" />}
          </span>
          <span className="inv-tile-name">{item.name}</span>
        </button></div>)}</div> : <div className="empty-inventory"><Backpack size={31} /><h3>{emptyInventoryMessage.title}</h3><p>{emptyInventoryMessage.text}</p></div>}
        <button type="button" className="inv-jump game-action is-back" onClick={() => reveal(equipmentRef.current, 'start')}><Shirt size={17} />К снаряжению</button>
      </section>
      {inspecting && selected && !tryingOn
        ? <ItemInspection key={'inspection-' + selected.id} item={itemPreview?.itemId === selected.id ? { ...selected, image: itemPreview.url, imageCustom: true } : selected} />
        : <section ref={equipmentRef} tabIndex={-1} className="inv-panel inv-equipment" aria-label="Снаряжение">
        <header className="inv-panel-head"><h2>{player.character}</h2><span className={dragItem && dragBlockedReason ? 'inv-drag-hint is-blocked' : dragItem ? 'inv-drag-hint' : undefined} role={dragItem ? 'status' : undefined}>{dragItem ? dragBlockedReason || (DOLL_SLOTS.some((slot) => canDropOn(slot.id)) ? 'Отпустите на подсвеченном месте' : dragItem.equipped ? 'Отпустите в сумке, чтобы снять' : 'Эту вещь на куклу не надеть') : tryingOn ? 'Примерка · показатели без изменений' : equippedCount ? `надето ${equippedCount}` : 'ничего не надето'}</span></header>
        <button type="button" className="inv-jump game-action is-primary is-next" onClick={returnToBag}><Backpack size={17} />К сумке</button>
        <div className={`doll${dragItem ? ' is-dragging' : ''}`}>
          <div className="doll-figure">{campaignId ? <Suspense fallback={<EmptyEquipmentStage />}><EquipmentStage player={player} campaignId={campaignId} appearance={tryingOn ? fittingModel : appearance} /></Suspense> : <EmptyEquipmentStage />}</div>
          <div className="doll-column doll-column--left">{DOLL_LEFT.map(renderSlot)}</div>
          <div className="doll-column doll-column--right">{DOLL_RIGHT.map(renderSlot)}</div>
          <div className="doll-hands">{renderSlot('main_hand')}{renderSlot('off_hand')}</div>
        </div>
        {extraWorn.length > 0 && <p className="doll-extra">Ещё надето: {extraWorn.map((item, index) => <button type="button" key={item.id} onClick={() => { showAll(); choose(item.id) }}>{item.name}{index < extraWorn.length - 1 ? ',' : ''}</button>)}</p>}
        <dl className="inv-stats">
          <div><dt>Класс доспеха</dt><dd>{player.armor}</dd><span>{doll.get('body')?.name ?? 'без доспеха'}</span></div>
          <div><dt>Хиты</dt><dd>{player.hp}<small> / {player.maxHp}</small></dd><span>{player.hp >= player.maxHp ? 'здоров' : 'ранен'}</span></div>
          <div><dt>Скорость</dt><dd>{player.speed}</dd><span>футов</span></div>
          <div><dt>Настройка</dt><dd>{attunedCount}<small> / {attunementLimit}</small></dd><span>{player.inventory.some((item) => item.equipped && item.capabilities?.requires_attunement && item.attuned_to !== player.id) ? 'вещь ждёт настройки' : 'предметов'}</span></div>
          <div className={inventoryOverloaded ? 'is-over' : ''}><dt>Нагрузка</dt><dd>{Math.round(loadShare * 100)}%</dd><span>{inventoryOverloaded ? 'перегруз' : `${totalWeight.toFixed(1)} из ${inventoryCapacity} фнт.`}</span></div>
        </dl>
      </section>}
      {selected && renderDetail(selected)}
      {itemTip.tooltip}
    </div>}
  </section>
}
