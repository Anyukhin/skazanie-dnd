import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type React from 'react'
import { jobClerk, jobParty, jobPay, jobRank, jobStages } from './city-jobs'
import {
  ArrowUpRight, BookOpen, BrainCircuit, ChevronDown, Dices, Ear, Flame, Globe2, HelpCircle, History, Hourglass,
  Mail, MailOpen, MailX, MapPin, Moon, PawPrint, Plus, RefreshCw, ScrollText, ShieldCheck, Soup, Sparkles,
  Swords, Target, Users, X, Check, SlidersHorizontal, Store, Wifi, WifiOff, Lock, Shield, Bell, BellOff, Gavel,
} from 'lucide-react'

import { confirmInitialMode } from './campaign-start'
import { fetchWithTimeout, subscribeNarrationPreview } from './ai-client'
import { SERVER_WIDTH_KEY } from './dungeon-map-parts'
import { PaletteSettingsCard } from './hud-parts'
import { GameHeroPortrait } from './GameHeroPortrait'
import { playerRoleLabel } from './player-experience'
import {
  ABILITY_LABELS, DIFFICULTY_LABELS, PageHeader, SKILL_LABELS, UI_SCALE_MAX, UI_SCALE_MIN,
  UI_SCALE_DEFAULT, clampUiScale, locationsMatch, useDialogEscape,
} from './app-shared'
import { chronicleFollowAfterScroll, chronicleMatchesFilter, chronicleMessageText, isChronicleNearBottom, recentChronicleMessages, type ChronicleFilter } from './chat-chronicle.mjs'
import './chronicle-reading.css'
import { PreferenceNavigation, ShortcutGuide, type PreferenceSection } from './PreferenceNavigation'
import { WorldGraphicsSettings } from './WorldGraphicsSettings'
import { VoiceAction, VoiceButtons, type VoicePlayer } from './VoiceButtons'
import type { LocalVoice } from './local-voices'
import type { NarrationVoiceMode } from './narration-tts.mjs'
import { campaignClockLabel, localizedQuestClockLabel } from './desktop-ui.mjs'
import { revealedAt, sceneTacticalMap } from './tactical-map-client'
import { journalQuestFocus } from './journal-quests.mjs'
import { isAutomaticWorldTravel } from './director-decision.mjs'
import { journalChapterNumber } from './scene-chapter'
import type { CombatBeatsView } from './CombatBeats'
import { journalMatches } from './journal-workspace'
import { CampaignEvents, JournalNotes, JournalSearch, useNotebook } from './JournalTools'
import { resolveSceneTheme, sceneIllustrationForTheme } from './scene-art'
import type { AtmosphereSettings } from './atmosphere-audio'
import { AudioPreferences, type AudioMixPatch } from './AudioMixer'
import type {
  Account, AgentInteraction, AiHealth, AssetPreparationReport, BeastChronicleCard,
  CampaignAiModelOption, CampaignAiSettings, CampaignAiSettingsResponse,
  CampaignMode, CampaignSummary, EncounterProposal, GameState, LetterChronicleCard, Merchant, Message,
  OffscreenChronicleCard, Player, ReasoningLevelId, RulesetProfileDescriptor, ScenarioChoice,
} from './types'
import { useGameSession, type EncounterAssemblyOptions, type ShopAssemblyOptions } from './useGameSession'

/**
 * Разделы, которые открываются поверх комнаты и ничего не знают о тактической
 * доске: журнал, чат, настройки, администрирование, список кампаний.
 *
 * Вынесены из `App.tsx` по задаче 0 бэклога. Правок поведения в этом файле нет —
 * только адрес кода: раньше `App.tsx` был единственным файлом на весь интерфейс
 * и оставался главным источником конфликтов между потоками работ.
 */

// Список режимов импровизации приходит с сервера вместе с настройками; здесь —
// только запасной вариант на время загрузки, чтобы селектор не оставался пустым.
const IMPROV_MODE_FALLBACK: CampaignAiSettingsResponse['improvModes'] = [
  { id: 'story', label: 'Сюжет', description: 'свобода в сценах, но главная линия в приоритете' },
  { id: 'chaos', label: 'Хаос', description: 'можно всё, мир подстраивается под выбор отряда' },
]

// Уровни рассуждений тоже приходят с сервера; запасной список — только «Авто».
const REASONING_LEVEL_FALLBACK: NonNullable<CampaignAiSettingsResponse['reasoningLevels']> = [
  { id: 'auto', label: 'Авто', description: 'проверенный замером профиль для выбранной модели' },
]

const RULESET_FALLBACK: RulesetProfileDescriptor[] = [
  {
    id: 'dnd_5e_2014', version: '2014.1.0', editionFamily: '5e_2014', label: 'D&D 5e 2014',
    description: 'Правила 2014 года, как в «Книге игрока». Часть механик ещё в работе.', mechanicsStatus: 'partial', availability: 'preview',
    limitations: ['Снаряжение и монстры пока общие с правилами 2024 года.'],
  },
  {
    id: 'srd_5_2_1', version: '5.2.1', editionFamily: '5e_2024', label: 'D&D 2024',
    description: 'Правила 2024 года — поддерживаются лучше всего.', mechanicsStatus: 'partial', availability: 'active',
    limitations: ['Часть классовых умений, заклинаний и существ пока объявляется словами.'],
  },
]

const START_LEVELS = Array.from({ length: 12 }, (_, index) => index + 1)
const campaignDate = new Intl.DateTimeFormat('ru', { dateStyle: 'medium', timeStyle: 'short' })
const seatCount = new Intl.PluralRules('ru')
const campaignStatuses = { setup: 'Подготовка', active: '', paused: 'На паузе', completed: 'Завершена', failed: 'Поражение', archived: 'В архиве' }

function CampaignEntry({ campaign, current, ruleset }: { campaign: CampaignSummary; current: boolean; ruleset?: string }) {
  const party = useRef<HTMLSpanElement>(null)
  const [visible, setVisible] = useState(false)
  useEffect(() => {
    if (!party.current) return
    // Ушедшая за край строка отписывается от очереди рендера портретов.
    const observer = new IntersectionObserver(entries => setVisible(entries[entries.length - 1].isIntersecting))
    observer.observe(party.current)
    return () => observer.disconnect()
  }, [])
  const updated = campaign.updatedAt ? Date.parse(campaign.updatedAt) : NaN
  const status = campaign.lifecycleStatus && campaignStatuses[campaign.lifecycleStatus]
  const form = seatCount.select(campaign.memberCount)
  const seats = `${campaign.memberCount} ${form === 'one' ? 'место' : form === 'few' ? 'места' : 'мест'}`
  return <>
    <span className="campaign-party" ref={party}>
      {campaign.ownHeroes?.length ? campaign.ownHeroes.map(hero => {
        const leveling = hero.characterSetupStage === 'leveling'
        const empty = hero.characterSetupRequired && !leveling
        return <span className="campaign-hero" key={hero.id}>
          {empty || !visible ? <span className="campaign-portrait">{empty && <Plus aria-hidden="true" />}</span>
            : <GameHeroPortrait player={hero} className="campaign-portrait portrait-avatar" />}
          <span>
            <strong>{empty ? 'Герой не создан' : hero.character}</strong>
            {!empty && <small>{hero.level ? playerRoleLabel({ role: hero.role ?? '', level: hero.level }) : hero.role}</small>}
            {leveling && <small>Повышение уровня</small>}
          </span>
        </span>
      }) : <span className="campaign-hero"><span className="campaign-portrait"><ScrollText aria-hidden="true" /></span>
        <strong>{campaign.membershipRole === 'admin' ? 'Администратор' : campaign.partyName}</strong></span>}
    </span>
    <span className="campaign-world">
      <strong>{campaign.name}</strong>
      <small>{[campaign.ownHeroes?.length || campaign.membershipRole === 'admin' ? campaign.partyName : '', seats, ruleset, status].filter(Boolean).join(' · ')}</small>
    </span>
    <span className="campaign-record">
      {current && <strong>Сейчас здесь</strong>}
      {Number.isFinite(updated) && <small>Обновлено {campaignDate.format(updated)}</small>}
      <small>{campaign.code}</small>
    </span>
  </>
}

type WorldTemplatePreview = {
  id: string
  version: string
  name: string
  tagline: string
  description: string
  image: string
  imageAlt?: string
  accent?: string
  focus?: string[]
  recommendedLevels?: string
  world?: { era?: string; genre?: string; tone?: string; themes?: string; startingLocation?: string }
  cities?: string[]
  cityCount?: number
  regionCount?: number
  locationCount?: number
  routeCount?: number
  cityOverviewCount?: number
  historyTeaser?: string
}

export function CampaignModal({ initialWizard, invitation, state, canCreate, friendsMode, rulesets = RULESET_FALLBACK, onSwitch, onAccountRefresh, onCreateHero, onWizardChange, onClose }: { initialWizard?: boolean; invitation?: React.ReactNode; state: GameState; canCreate: boolean; friendsMode?: boolean; rulesets?: RulesetProfileDescriptor[]; onSwitch: (code: string, room?: { version?: number; state?: GameState | null }) => Promise<void>; onAccountRefresh: () => Promise<Account | null>; onCreateHero: (heroId: string) => void; onWizardChange?: (open: boolean) => void; onClose: () => void }) {
  const [campaigns, setCampaigns] = useState<CampaignSummary[]>([])
  const [query, setQuery] = useState('')
  const search = query.trim().toLocaleLowerCase('ru')
  const matches = !search ? campaigns : campaigns.filter(campaign =>
    [campaign.name, campaign.code, campaign.partyName, ...(campaign.ownHeroes?.flatMap(hero => [hero.character, hero.role]) ?? [])]
      .some(value => value?.toLocaleLowerCase('ru').includes(search)))
  const closeButton = useRef<HTMLButtonElement>(null)
  const [campaignsLoading, setCampaignsLoading] = useState(true)
  const [worldTemplates, setWorldTemplates] = useState<WorldTemplatePreview[]>([])
  const [worldTemplatesLoading, setWorldTemplatesLoading] = useState(true)
  const [worldTemplatesError, setWorldTemplatesError] = useState('')
  const [wizard, setWizard] = useState(Boolean(initialWizard && canCreate))
  const [step, setStep] = useState(1)
  const [name, setName] = useState('')
  const [partyName, setPartyName] = useState('')
  const [code, setCode] = useState('')
  const [world, setWorld] = useState({ preset: '', era: '', genre: '', tone: '', premise: '', themes: '', boundaries: '', magicLevel: '', technologyLevel: '', startingLocation: '', openingSituation: '' })
  const [worldTemplateId, setWorldTemplateId] = useState('')
  // Соло-кампания — полноценный режим. Мест ровно столько, сколько игроков
  // сядет за стол; лишние места иначе висят пустыми и блокируют ход.
  const [slotCount, setSlotCount] = useState(1)
  const [lobby, setLobby] = useState(true)
  const [startLevel, setStartLevel] = useState(1)
  const [campaignMode, setCampaignMode] = useState<CampaignMode>('adventure')
  // Режим импровизации выбирается при старте, но записывается тем же
  // settings-эндпоинтом, что и потом: второго пути записи настроек нет.
  const [improvMode, setImprovMode] = useState<CampaignAiSettings['improvMode']>('story')
  const [rulesetId, setRulesetId] = useState<RulesetProfileDescriptor['id']>('dnd_5e_2014')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  useDialogEscape(onClose)

  const load = async () => {
    setCampaignsLoading(true)
    setError('')
    try {
      const campaignsResponse = await fetchWithTimeout(
        '/api/campaigns?view=picker',
        {},
        15_000,
        'Список кампаний не загрузился вовремя. Сохранённые кампании не удалены.',
      )
      const campaignsBody = await campaignsResponse.json() as { campaigns?: CampaignSummary[]; error?: string }
      if (!campaignsResponse.ok) throw new Error(campaignsBody.error || 'Не удалось загрузить кампании')
      setCampaigns(campaignsBody.campaigns ?? [])
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Ошибка загрузки кампаний')
    } finally {
      setCampaignsLoading(false)
    }
  }
  useEffect(() => {
    const frame = requestAnimationFrame(() => { closeButton.current?.focus(); void load() })
    return () => cancelAnimationFrame(frame)
  }, [])
  useEffect(() => {
    let active = true
    setWorldTemplatesLoading(true)
    fetchWithTimeout('/api/world-templates', {}, 15_000, 'Каталог готовых миров не загрузился вовремя.')
      .then(async (response) => {
        const body = await response.json() as { templates?: WorldTemplatePreview[]; error?: string }
        if (!response.ok) throw new Error(body.error || 'Не удалось загрузить готовые миры')
        if (active) setWorldTemplates(body.templates ?? [])
      })
      .catch((reason) => { if (active) setWorldTemplatesError(reason instanceof Error ? reason.message : 'Не удалось загрузить готовые миры') })
      .finally(() => { if (active) setWorldTemplatesLoading(false) })
    return () => { active = false }
  }, [])
  const selectedRuleset = rulesets.find((profile) => profile.id === rulesetId)
  const selectedWorldTemplate = worldTemplates.find((template) => template.id === worldTemplateId)
  // Авторские миры уже знают рекомендуемый диапазон; берём его нижнюю
  // границу как безопасный старт и оставляем игроку полный выбор 1–12.
  useEffect(() => {
    const recommended = String(selectedWorldTemplate?.recommendedLevels ?? '').match(/\d+/u)?.[0]
    setStartLevel(recommended ? Math.max(1, Math.min(12, Number(recommended))) : 1)
  }, [worldTemplateId, selectedWorldTemplate?.recommendedLevels])
  // Мастер создания мира — отдельный экран для звука. Окно кампаний о звуке
  // ничего не знает и знать не должно: оно только сообщает, открыт ли мастер.
  useEffect(() => {
    onWizardChange?.(wizard)
    return () => onWizardChange?.(false)
  }, [wizard, onWizardChange])

  const validateStep = () => {
    setError('')
    if (step === 1 && code && !/^[A-Z0-9-]{3,24}$/.test(code)) { setError('Введите 3–24 латинские буквы, цифры или дефисы либо оставьте код пустым.'); return false }
    return true
  }

  type CreatedWorld = { code: string; room: { version?: number; state?: GameState | null }; modePending: boolean }
  const [created, setCreated] = useState<CreatedWorld | null>(null)

  async function enterCreated(world: CreatedWorld, skipMode = false) {
    setBusy(true)
    setError('')
    try {
      if (world.modePending && !skipMode && !await confirmInitialMode(world.code, improvMode, fetchWithTimeout)) {
        setCreated(world)
        setError('Мир создан. Не удалось подтвердить режим «Хаос». Повторите настройку или откройте мир и проверьте режим в разделе «Настройки» → «Рассказчик».')
        return
      }
      await onAccountRefresh()
      await onSwitch(world.code, world.room)
      onClose()
      const ownerSlotId = world.room.state?.players.find((hero) => hero.characterSetupRequired)?.id
      if (ownerSlotId && !world.room.state?.partyTable) onCreateHero(ownerSlotId)
    } catch {
      setCreated({ ...world, modePending: false })
      setError('Мир создан, но открыть его не удалось. Повторите вход или выберите мир в списке кампаний.')
    } finally { setBusy(false) }
  }

  const create = async () => {
    if (busy || created || !validateStep()) return
    setBusy(true)
    setError('')
    try {
      const resolvedCode = code || `WORLD-${(globalThis.crypto?.randomUUID?.() ?? Date.now().toString(36)).replace(/-/g, '').slice(0, 8).toUpperCase()}`
      const response = await fetch('/api/campaigns', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: resolvedCode, name: name.trim(), lobby: slotCount > 1 && lobby, bootstrap: { partyName: partyName.trim(), world, worldTemplateId: worldTemplateId || undefined, slotCount, startLevel, rulesetId, campaignMode } }) })
      const body = await response.json() as { version?: number; state?: GameState | null; error?: string }
      if (!response.ok) throw new Error(body.error || 'Не удалось создать кампанию')
      await enterCreated({ code: resolvedCode, room: body, modePending: improvMode !== 'story' })
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Не удалось создать кампанию')
      setBusy(false)
    }
  }

  return (
    <div className="modal-backdrop campaign-page-modal" onMouseDown={onClose}>
      <div className={'modal campaign-modal ' + (wizard ? 'campaign-wizard' : '')} role="dialog" aria-modal="true" aria-labelledby="campaign-modal-title" onMouseDown={(event) => event.stopPropagation()}>
        <button ref={closeButton} className="modal-close" onClick={onClose} aria-label="Закрыть выбор кампании" title="Закрыть"><X size={19} /></button>
        <header className="campaign-modal-header">
          <div className="modal-icon"><ScrollText size={23} /></div>
          <h2 id="campaign-modal-title">{wizard ? 'Создание нового мира' : 'Выберите приключение'}</h2>
          {wizard && <div className="campaign-steps" aria-label="Этапы создания мира">
            {['Мир', 'Герои', 'Пролог'].map((title, index) => <span key={title} aria-current={step === index + 1 ? 'step' : undefined} className={step >= index + 1 ? 'active' : ''}>
              {index + 1} · {title}
            </span>)}
          </div>}
        </header>
        {!wizard ? <>
          {invitation}
          {campaigns.length > 5 && <input type="search" className="campaign-search" aria-label="Поиск кампаний" placeholder="Герой, класс, мир, отряд или код" value={query} onChange={event => setQuery(event.target.value)} />}
          <div className="campaign-list">
            {campaignsLoading && <p className="campaign-empty campaign-loading" role="status"><RefreshCw className="spinning" size={14} />Загружаем кампании…</p>}
            {matches.map((campaign) => <button key={campaign.code} className="campaign-entry" aria-current={campaign.code === state.sessionCode || undefined} onClick={async () => { setBusy(true); setError(''); try { await onSwitch(campaign.code); onClose() } catch (reason) { setError(reason instanceof Error ? reason.message : 'Ошибка переключения') } finally { setBusy(false) } }} disabled={busy}>
              <CampaignEntry campaign={campaign} current={campaign.code === state.sessionCode} ruleset={rulesets.find(entry => entry.id === campaign.rulesetId)?.label} />
            </button>)}
            {!!campaigns.length && !matches.length && <p className="campaign-empty" role="status">Ничего не найдено. Измените запрос.</p>}
            {!campaignsLoading && !campaigns.length && !error && <p className="campaign-empty">Доступных кампаний пока нет.</p>}
            {!campaignsLoading && !!error && <button type="button" className="campaign-retry game-action" onClick={() => void load()} disabled={busy}><RefreshCw size={14} />Повторить загрузку кампаний</button>}
          </div>
          {canCreate && <button className="campaign-start-wizard game-action is-primary" onClick={() => setWizard(true)}><Plus size={15} />Создать кампанию</button>}
        </> : <>
          {step === 1 && <div className="world-creator">
            <section className="world-template-picker" aria-label="Миры">
              <div className="world-template-grid" role="group" aria-label="Основа нового мира">
                <button type="button" className={`world-template-card${worldTemplateId ? '' : ' selected'}`} aria-pressed={!worldTemplateId} onClick={() => setWorldTemplateId('')}>
                  <img src="/assets/scenes/road-01.webp" alt="" />
                  {!worldTemplateId && <Check aria-hidden="true" />}
                  <span className="world-template-card-copy"><strong>Свой мир</strong><small>Задайте сюжет или доверьтесь рассказчику.</small></span>
                </button>
                {worldTemplates.map((template) => <button
                  type="button"
                  key={template.id}
                  className={`world-template-card${worldTemplateId === template.id ? ' selected' : ''}`}
                  aria-pressed={worldTemplateId === template.id}
                  onClick={() => setWorldTemplateId(template.id)}
                  style={{ '--world-template-accent': template.accent || '#b8844f' } as React.CSSProperties}
                >
                  <img src={template.image} alt="" aria-hidden="true" />
                  {worldTemplateId === template.id && <Check aria-hidden="true" />}
                  <span className="world-template-card-copy"><strong>{template.name}</strong><small>{template.tagline}</small></span>
                </button>)}
              </div>
              {worldTemplatesLoading && <p className="world-template-status" role="status"><RefreshCw className="spinning" size={14} />Загружаем четыре авторских мира…</p>}
              {!worldTemplatesLoading && worldTemplatesError && <p className="world-template-status warning">{worldTemplatesError} Свой мир можно создать без каталога.</p>}
            </section>
            <section className="world-settings">
              {selectedWorldTemplate ? <>
                <h3>{selectedWorldTemplate.name}</h3>
                <article className="world-template-preview">
                  <b>{selectedWorldTemplate.description}</b>
                  <small>{[selectedWorldTemplate.world?.era, selectedWorldTemplate.world?.genre, selectedWorldTemplate.recommendedLevels && `уровни ${selectedWorldTemplate.recommendedLevels}`].filter(Boolean).join(' · ')}</small>
                </article>
                <details className="campaign-advanced-fields" key={selectedWorldTemplate.id}>
                  <summary>Подробнее о мире<ChevronDown size={16} /></summary>
                  <article className="world-template-preview">
                    <p>{selectedWorldTemplate.historyTeaser}</p>
                    {selectedWorldTemplate.world?.startingLocation && <span><MapPin size={16} />Начало — {selectedWorldTemplate.world.startingLocation}</span>}
                    {!!selectedWorldTemplate.cities?.length && <small>{selectedWorldTemplate.cities.join(', ')}</small>}
                    <small>{selectedWorldTemplate.locationCount ?? 0} мест · {selectedWorldTemplate.routeCount ?? 0} путей{selectedWorldTemplate.cityOverviewCount ? ' · план города' : ''}</small>
                    <p>Карта, история и первая сцена заданы автором.</p>
                  </article>
                </details>
              </> : <>
                <h3>Замысел <small>по желанию</small></h3>
                <label><span>Какой это мир?</span>
                  <input list="world-preset-options" value={world.preset} onChange={(event) => setWorld({ ...world, preset: event.target.value })} placeholder="Выберите из списка или опишите своими словами" />
                  <datalist id="world-preset-options"><option value="Классическое фэнтези" /><option value="Тёмное фэнтези" /><option value="Далёкое будущее" /><option value="Космическая опера" /><option value="Современная мистика" /><option value="Постапокалипсис" /></datalist>
                </label>
                <div className="field-grid">
                  <label><span>О чём история?</span><textarea value={world.premise} onChange={(event) => setWorld({ ...world, premise: event.target.value })} placeholder="Из королевства исчезают тени…" /></label>
                  <label><span>Первая сцена</span><textarea value={world.openingSituation} onChange={(event) => setWorld({ ...world, openingSituation: event.target.value })} placeholder="На рассвете у городских ворот…" /></label>
                </div>
              </>}
              <details className="campaign-advanced-fields">
                <summary>{selectedWorldTemplate ? 'Границы истории' : 'Детали мира и границы истории'}<ChevronDown size={16} /></summary>
                {!selectedWorldTemplate && <div className="field-grid">
                  {([['era', 'Эпоха'], ['genre', 'Жанр'], ['tone', 'Тон истории'], ['startingLocation', 'Стартовая локация'], ['magicLevel', 'Уровень магии'], ['technologyLevel', 'Уровень технологий']] as const).map(([field, label]) =>
                    <label key={field}><span>{label}</span><input value={world[field]} onChange={(event) => setWorld({ ...world, [field]: event.target.value })} /></label>)}
                  <label><span>Темы и мотивы</span><input value={world.themes} onChange={(event) => setWorld({ ...world, themes: event.target.value })} placeholder="Исследование, политика, выживание…" /></label>
                </div>}
                <label><span>Границы контента</span><input value={world.boundaries} onChange={(event) => setWorld({ ...world, boundaries: event.target.value })} placeholder="Что не должно появляться в истории" /></label>
              </details>
            </section>
            <section className="world-settings">
              <h3>Кампания <small>по желанию</small></h3>
              <div className="field-grid three">
                <label><span>Название кампании</span><input value={name} onChange={(event) => setName(event.target.value)} placeholder="Придумает рассказчик" /></label>
                <label><span>Название группы</span><input value={partyName} onChange={(event) => setPartyName(event.target.value)} placeholder="Новый отряд" /></label>
                <label><span>Код комнаты</span><input value={code} onChange={(event) => setCode(event.target.value.toUpperCase().replace(/[^A-Z0-9-]/g, ''))} placeholder="Создастся автоматически" maxLength={24} /></label>
              </div>
              <div className="ruleset-picker" role="group" aria-label="Правила кампании">
                <span className="ruleset-picker-title"><b>Правила кампании</b><small>После первого игрового события редакцию сменить нельзя.</small></span>
                <div>{rulesets.map((profile) => <button key={profile.id} type="button" className={rulesetId === profile.id ? 'selected' : ''} aria-pressed={rulesetId === profile.id} onClick={() => setRulesetId(profile.id)}>
                  <strong>{profile.label}</strong><em>{profile.availability === 'preview' ? 'В работе' : 'Основная'}</em>
                </button>)}</div>
                {selectedRuleset && <>
                  <small className="secure-note"><Shield size={15} />{selectedRuleset.mechanicsStatus === 'partial' ? 'Некоторые правила пока работают частично.' : selectedRuleset.description}</small>
                  {!!selectedRuleset.limitations.length && <details className="campaign-advanced-fields">
                    <summary>Ограничения редакции<ChevronDown size={16} /></summary>
                    <p>{selectedRuleset.description}</p>
                    {selectedRuleset.limitations.map((limitation) => <p key={limitation}>{limitation}</p>)}
                  </details>}
                </>}
              </div>
            </section>
          </div>}
          {step === 2 && <div className="hero-creator slot-creator">
            <img className="campaign-illustration" src={selectedWorldTemplate?.image || '/assets/scenes/common-camp.webp'} alt="" />
            <section className="world-settings">
              <h3>Сколько игроков за столом?</h3>
              <div className="slot-count-picker" role="group" aria-label="Число мест героев">
                {(friendsMode ? [1, 2, 3, 4, 5, 6] : [1, 2, 3, 4, 5]).map((count) => <button key={count} type="button" className={count === slotCount ? 'selected' : ''} aria-pressed={count === slotCount} onClick={() => setSlotCount(count)}>
                  <strong>{count}</strong><small> {count === 1 ? 'соло' : count >= 5 ? 'игроков' : 'игрока'}</small>
                </button>)}
              </div>
              <p>{slotCount === 1 ? 'Вы играете в одиночку.' : 'Первое место ваше. Остальных игроков пригласите по ссылке.'}</p>
              {slotCount > 1 && <label className="table-choice">
                <span><input type="checkbox" checked={lobby} onChange={event => setLobby(event.target.checked)} /> Собраться в лобби</span>
                <small>{lobby ? 'Начнём, когда все займут места и будут готовы. Герои скрыты до встречи, вещи открываются с разрешения.' : 'Игра начнётся без ожидания. В отряде видны герои, но каждый игрок открывает только свои вещи.'}</small>
              </label>}
              <label><span>Начальный уровень героев</span>
                <select value={startLevel} onChange={(event) => setStartLevel(Number(event.currentTarget.value))}>{START_LEVELS.map((level) => <option key={level} value={level}>{level}-й уровень</option>)}</select>
                <small>{selectedWorldTemplate?.recommendedLevels && `Рекомендуемые уровни ${selectedWorldTemplate.recommendedLevels}. `}Герои начинают с первого уровня и развиваются до выбранного.</small>
              </label>
              <label><span>Режим импровизации</span>
                <select value={improvMode} onChange={(event) => setImprovMode(event.currentTarget.value as CampaignAiSettings['improvMode'])} aria-label="Режим импровизации кампании">
                  {IMPROV_MODE_FALLBACK.map((improv) => <option key={improv.id} value={improv.id}>{improv.label}</option>)}
                </select>
                <small>{improvMode === 'chaos' ? 'Мир подстраивается под выбор отряда.' : 'Рассказчик держит в фокусе главную линию.'} Режим можно сменить в настройках.</small>
              </label>
              <label><span>Формат кампании</span>
                <select value={campaignMode} onChange={(event) => setCampaignMode(event.currentTarget.value as CampaignMode)} aria-label="Формат кампании">
                  <option value="adventure">Приключение</option>
                  <option value="persistent">Постоянный мир</option>
                </select>
                <small>{campaignMode === 'persistent' ? 'После финала можно продолжить игру в том же мире.' : 'Отдельная история с финалом.'}</small>
              </label>
            </section>
          </div>}
          {step === 3 && <div className="campaign-review">
            <img className="campaign-illustration" src={selectedWorldTemplate?.image || '/assets/scenes/road-01.webp'} alt="" />
            <section className="world-settings">
              <h3>{name.trim() || selectedWorldTemplate?.name || 'Ваша кампания'}</h3>
              <dl>
                {partyName.trim() && <div><dt>Отряд</dt><dd>{partyName.trim()}</dd></div>}
                {code && <div><dt>Код комнаты</dt><dd>{code}</dd></div>}
                <div><dt>Мир</dt><dd>{selectedWorldTemplate?.name || [world.preset, world.era, world.genre].filter(Boolean).join(' · ') || 'Свой мир'}</dd></div>
                {selectedWorldTemplate ? <div><dt>Карта</dt><dd>{selectedWorldTemplate.regionCount ?? 0} регионов · {selectedWorldTemplate.locationCount ?? 0} мест · {selectedWorldTemplate.routeCount ?? 0} путей{selectedWorldTemplate.cityOverviewCount ? ' · план города' : ''}</dd></div>
                  : world.premise.trim() && <div><dt>Основа</dt><dd>{world.premise.trim()}</dd></div>}
                <div><dt>Начало</dt><dd>{selectedWorldTemplate ? selectedWorldTemplate.world?.startingLocation || 'По замыслу автора' : world.openingSituation || world.startingLocation || 'Придумает рассказчик'}</dd></div>
                {world.boundaries && <div><dt>Границы</dt><dd>{world.boundaries}</dd></div>}
                <div><dt>Герои</dt><dd>{slotCount === 1 ? 'Соло' : `${slotCount} ${slotCount >= 5 ? 'игроков' : 'игрока'}`} · {startLevel}-й уровень</dd></div>
                {slotCount > 1 && <div><dt>Начало партии</dt><dd>{lobby ? 'Лобби · вещи по разрешению после встречи' : 'Без лобби · каждому свои вещи'}</dd></div>}
                <div><dt>Правила</dt><dd>{selectedRuleset?.label ?? rulesetId}</dd></div>
                <div><dt>Импровизация</dt><dd>{IMPROV_MODE_FALLBACK.find((improv) => improv.id === improvMode)?.label ?? 'Сюжет'}</dd></div>
                <div><dt>Формат</dt><dd>{campaignMode === 'persistent' ? 'Постоянный мир' : 'Приключение'}</dd></div>
              </dl>
              <p>До первого хода каждый игрок должен создать героя и довести его до стартового уровня.</p>
            </section>
          </div>}
          <div className="campaign-wizard-actions">
            {created ? <>
              {created.modePending && <button className="game-action" disabled={busy} onClick={() => void enterCreated(created)}>Повторить настройку</button>}
              <button className="game-action is-primary" disabled={busy} onClick={() => void enterCreated(created, true)}>Открыть созданный мир</button>
            </> : <>
            <button className="game-action is-back" disabled={busy} onClick={() => step === 1 ? setWizard(false) : setStep((current) => current - 1)}>
              {step === 1 ? 'К кампаниям' : step === 2 ? 'К миру' : 'К героям'}
            </button>
            {step < 3 ? <button className="primary game-action is-primary is-next" onClick={() => { if (validateStep()) setStep((current) => current + 1) }}>
              {step === 1 ? 'К героям' : 'К прологу'}
            </button> : <button className="primary game-action is-primary" onClick={() => { void create() }} disabled={busy} aria-busy={busy}>
              <Sparkles size={14} />{busy ? 'Рассказчик создаёт мир…' : 'Создать мир'}
            </button>}
            </>}
          </div>
        </>}
        {error && <div role="alert" className="admin-error">{error}</div>}
      </div>
    </div>
  )
}
export function AgentInteractionCard({ interaction, players, playerId, canContinue, onVote, onAbstain, onRoll, onContinue }: {
  interaction: AgentInteraction
  players: Player[]
  playerId: string
  canContinue: boolean
  onVote: (optionId: string) => void
  onAbstain: () => void
  onRoll: () => void
  onContinue: () => void
}) {
  const voterId = interaction.voterByActorId?.[playerId]
  const resolved = interaction.status === 'resolved'
  const winner = interaction.options.find((option) => option.id === interaction.resolvedOptionId)
  const quorum = interaction.requiredVotes ?? interaction.eligibleVoterIds?.length ?? interaction.eligibleActorIds?.length ?? players.filter((player) => player.online).length
  const activeVoters = interaction.activeVoterIds?.length ?? interaction.eligibleVoterIds?.length ?? interaction.eligibleActorIds?.length ?? players.filter((player) => player.online).length
  const ttlSeconds = Math.max(1, Math.round((interaction.policy?.decisionTtlMs ?? 120_000) / 1_000))
  const eligibleActors = interaction.eligibleActorIds?.length ? interaction.eligibleActorIds : players.map((player) => player.id)
  const participantByVoter = new Map<string, Player>()
  for (const actorId of eligibleActors) {
    const player = players.find((candidate) => candidate.id === actorId)
    if (player) participantByVoter.set(interaction.voterByActorId?.[actorId] ?? actorId, player)
  }
  const votesByVoter = new Map<string, string>()
  for (const [actorId, optionId] of Object.entries(interaction.votes)) {
    const voter = interaction.voterByActorId?.[actorId] ?? actorId
    const hero = players.find(player => player.id === actorId)
    if (hero && participantByVoter.has(voter)) participantByVoter.set(voter, hero)
    votesByVoter.set(voter, optionId)
  }
  const selected = votesByVoter.get(voterId ?? playerId)
  const abstainedVoters = new Set(interaction.abstainedVoterIds ?? [])
  const treaty = Boolean(interaction.scenarioTreaty)
  // Решение о развилке сценария, как договор, исполняет сервер: «Продолжить
  // историю» ему не нужна.
  const serverExecuted = treaty || Boolean(interaction.crownTrial || interaction.levelTransition || interaction.scenarioLine || interaction.scenarioHostility || interaction.questAcceptance || interaction.questAbandonment)
  const unanimous = interaction.policy?.quorumMode === 'unanimous_roster'
  const rosterQuorum = unanimous || interaction.policy?.quorumMode === 'majority_of_roster'
  const canVote = !resolved && (!(treaty || rosterQuorum)
    || interaction.eligibleActorIds?.includes(playerId) && !abstainedVoters.has(voterId ?? playerId))
  return (
    <section className={['agent-interaction', 'agent-interaction--' + interaction.type, resolved ? 'resolved' : '', interaction.type !== 'roll' ? 'chronicle-vote' : ''].join(' ')} aria-label="Групповое решение">
      <div className="agent-interaction__head">
        <span><BrainCircuit size={15} />Решение отряда</span>
        <strong>{interaction.title}</strong>
        <p>{interaction.description}</p>
        {resolved && winner && <b role="status">Решение принято · {winner.label}</b>}
        <small className="agent-interaction__policy">{interaction.crownTrial
          ? 'Срока нет. Нужно согласие всех. Любой игрок может снять предложение, даже если остальные не в сети.'
          : unanimous
          ? `Все игроки должны выбрать один вариант за ${ttlSeconds} с. При разрыве связи голос сохраняется.`
          : treaty
            ? `Для согласия нужно ${quorum} голосов за ${ttlSeconds} с. Без кворума игра продолжится.`
            : rosterQuorum
              ? `Нужно ${quorum} голосов за ${ttlSeconds} с. Голоса сохраняются при переподключении.`
              : `Один голос на аккаунт · активны ${activeVoters} · отключение = воздержание · автоисход через ${ttlSeconds} с`}</small>
      </div>
      {interaction.type === 'roll' ? (
        <button className="agent-roll game-action is-primary" onClick={onRoll} disabled={resolved}>
          <Dices size={22} /><span><b>{resolved ? 'Выпало ' + (interaction.roll?.value ?? '?') : 'Бросить кубик судьбы'}</b><small>Сложность {interaction.difficulty ?? 12} · один бросок на отряд</small></span>
        </button>
      ) : (
        <div className="agent-options">
          {interaction.options.map((option) => {
            const votes = [...votesByVoter.values()].filter(vote => vote === option.id).length
            return <button key={option.id} type="button" aria-pressed={selected === option.id} className={[selected === option.id ? 'selected' : '', winner?.id === option.id ? 'winner' : ''].join(' ')} onClick={() => onVote(option.id)} disabled={!canVote}>
              <span>{option.label}</span>{!(interaction.crownTrial && option.id === 'decline') && <small>{votes} / {quorum} голосов</small>}
            </button>
          })}
        </div>
      )}
      {interaction.type !== 'roll' && <div className="agent-voter-status" aria-label="Состояние участников голосования">
        {[...participantByVoter.entries()].map(([voterId, player]) => {
          const option = interaction.options.find(choice => choice.id === votesByVoter.get(voterId))
          const status = votesByVoter.has(voterId) ? 'voted' : abstainedVoters.has(voterId) ? 'abstained' : player.online ? 'waiting' : 'offline'
          const label = status === 'voted' ? option?.label ?? 'голос учтён' : status === 'abstained' ? 'воздержался' : resolved ? 'без голоса' : status === 'offline' ? 'не в сети' : 'ждём голос'
          return <span key={voterId} className={status}>{player.character}{voterId === (interaction.voterByActorId?.[playerId] ?? playerId) && ' · Вы'}<small>{option && <Check size={14} aria-hidden="true" />}{label}</small></span>
        })}
      </div>}
      {canVote && !interaction.crownTrial && interaction.type !== 'roll' && <button className="agent-abstain game-action is-compact" onClick={onAbstain}>Воздержаться</button>}
      {resolved && !serverExecuted && !isAutomaticWorldTravel(interaction) && <button className="agent-continue game-action is-primary" onClick={onContinue} disabled={!canContinue} title={canContinue ? 'Передать подтверждённое решение Рассказчику' : 'Продолжить может владелец выбранного героя'}><Sparkles size={14} />Продолжить историю: {winner?.label}</button>}
    </section>
  )
}

/**
 * Шаг на развилке сценария, который герой может предложить отряду сейчас
 * («Сломать барьер»). Сервер присылает его, только пока шаг доступен; нажатие
 * открывает решение отряда — сам исход пишет сервер после голосования.
 */
export function ScenarioChoiceCard({ choices, canAct, onChoose }: { choices: ScenarioChoice[]; canAct: boolean; onChoose: (choice: ScenarioChoice) => void }) {
  return (
    <section className="agent-interaction agent-interaction--choice" aria-label="Развилка сюжета">
      <div className="agent-interaction__head">
        <span><BrainCircuit size={15} />Развилка сюжета</span>
        <strong>{choices[0]?.label}</strong>
        <p>{choices[0]?.description}</p>
      </div>
      <div className="agent-options">
        {choices.map((choice) => <button key={choice.id} type="button" onClick={() => onChoose(choice)} disabled={!canAct} title={canAct ? 'Предложить отряду: решают голосованием' : 'Предложить может владелец героя'}>
          <span>{choice.label}</span><small>Решает отряд голосованием</small>
        </button>)}
      </div>
    </section>
  )
}

export function stakesTitle(stakes: NonNullable<Message['stakes']>) {
  const skill = stakes.skill ? SKILL_LABELS[stakes.skill] ?? stakes.skill : ''
  const ability = stakes.ability ? ABILITY_LABELS[stakes.ability] ?? stakes.ability : ''
  const name = skill || ability || 'Проверка'
  const both = skill && ability ? `${skill} (${ability})` : name
  const category = stakes.difficulty_category ? DIFFICULTY_LABELS[stakes.difficulty_category] ?? '' : ''
  return `${both} · СЛ ${stakes.difficulty}${category ? ` · ${category}` : ''}`
}

function ChronicleMessageMeta({ message }: { message: Message }) {
  return <div className="message-meta">
    <strong>{message.author}</strong><time>{message.timestamp}</time>
    {(message.narrationOrigin === 'template' || message.narrationOrigin === 'interrupted') && (
      <span className="message-origin">Ответ без модели</span>
    )}
  </div>
}

/**
 * Врезка «Пока вас не было…» в летописи. Системная карточка, а не реплика: у
 * неё нет автора, которому можно ответить, и нет броска, который можно
 * разобрать, — только то, что мир успел сделать за спиной отряда.
 *
 * Строки приходят готовыми с сервера (`server/offscreen-world.mjs`): их порядок
 * и формулировки одни и те же в летописи стола и в ленте ведущего. Своей сборки
 * у клиента нет намеренно — две копии разошлись бы молча.
 */
export function OffscreenChronicleEntry({ card, timestamp }: { card: OffscreenChronicleCard; timestamp: string }) {
  const hours = Math.max(1, Math.round(card.elapsed_minutes / 60))
  return <article className="message system offscreen-step">
    <div className="offscreen-card">
      <header>
        <Moon size={16} />
        <span><small>Ход мира · день {card.day}</small><strong>{card.title}</strong></span>
        <time>{timestamp}</time>
      </header>
      <ul>{card.lines.map((line, index) => <li key={`${index}-${line}`}>{line}</li>)}</ul>
      <small className="offscreen-elapsed"><Hourglass size={12} />прошло часов: {hours}</small>
    </div>
  </article>
}

/**
 * Конверт в летописи: письмо ушло, дошло, вернулось или на него ответили.
 * Системная карточка, как и врезка хода мира: у неё нет автора, которому можно
 * ответить, — только «от кого», «кому» и то, что написано внутри.
 *
 * Поля приходят готовыми с сервера (`server/courier-letters.mjs`): подписи и
 * порядок одни и те же в летописи стола и в ленте ведущего. Своей сборки у
 * клиента нет намеренно — две копии разошлись бы молча.
 */
export function LetterChronicleEntry({ card, timestamp }: { card: LetterChronicleCard; timestamp: string }) {
  const icon = card.kind === 'answered'
    ? <MailOpen size={16} />
    : card.kind === 'returned' || card.kind === 'unanswered' ? <MailX size={16} /> : <Mail size={16} />
  return <article className={`message system letter-entry letter-${card.kind}`}>
    <div className="letter-card">
      <header>
        {icon}
        <span><small>Почта отряда</small><strong>{card.title}</strong></span>
        <time>{timestamp}</time>
      </header>
      <p className="letter-route">
        <b>от:</b> {card.from || '—'} <b>кому:</b> {card.to || '—'}
      </p>
      <p className="letter-text">{card.text}</p>
    </div>
  </article>
}

/**
 * Ступень приручения в летописи: зверь подпустил, поел с руки или пошёл с
 * отрядом. Системная карточка, как конверт почты: у неё нет автора, которому
 * можно ответить, — только зверь и то, что с ним стало.
 *
 * Подписи приходят готовыми с сервера (`server/beast-taming.mjs`). Своей сборки
 * у клиента нет намеренно: лестница обязана читаться одинаково у стола и у
 * ведущего.
 */
export function BeastChronicleEntry({ card, timestamp }: { card: BeastChronicleCard; timestamp: string }) {
  const icon = card.kind === 'tamed' ? <PawPrint size={16} /> : card.kind === 'fed' ? <Soup size={16} /> : <Ear size={16} />
  return <article className={`message system beast-entry beast-${card.kind}`}>
    <div className="beast-chronicle-card">
      <header>
        {icon}
        <span><small>Зверь и отряд</small><strong>{card.title}</strong></span>
        <time>{timestamp}</time>
      </header>
      <p className="beast-chronicle-who">
        <b>{card.name}</b>{card.diet_label ? ` · ${card.diet_label}` : ''}
      </p>
      <p className="beast-chronicle-text">{card.text}</p>
    </div>
  </article>
}

function ChronicleNarrationPreview({ campaignId, connected, messages, visible }: {
  campaignId: string; connected: boolean; messages: Message[]; visible: boolean
}) {
  const [pending, setPending] = useState(() => new Map<string, string>())
  const canonicalIds = useMemo(() => new Set(messages.map((message) => message.id)), [messages])

  useEffect(() => {
    if (!connected) {
      setPending((current) => current.size ? new Map() : current)
      return
    }
    return subscribeNarrationPreview(campaignId, ({ messageId, phase, text, replayed }) => {
      if (phase === 'start' || (replayed && phase !== 'streaming')) return
      setPending((current) => {
        if (phase === 'aborted' || !text) {
          if (!current.has(messageId)) return current
          const next = new Map(current)
          next.delete(messageId)
          return next
        }
        return current.get(messageId) === text ? current : new Map(current).set(messageId, text)
      })
    })
  }, [campaignId, connected])

  useEffect(() => {
    setPending((current) => {
      if (![...current.keys()].some((id) => canonicalIds.has(id))) return current
      return new Map([...current].filter(([id]) => !canonicalIds.has(id)))
    })
  }, [canonicalIds])

  if (!connected || !visible) return null
  return [...pending].filter(([id]) => !canonicalIds.has(id)).map(([id, text]) => (
    <article className="message narrator" data-narration-preview key={id}>
      <div className="message-body">
        <div className="message-meta"><strong>Рассказчик</strong></div>
        <p aria-live="polite">{chronicleMessageText(text)}</p>
      </div>
    </article>
  ))
}

export function ChatPanel({ onOpenJournal, campaignId, connected, messages, isNarrating, interaction, scenarioChoices, players, typingActorIds, currentPlayerId, canAct, combatActive, suggestedActions, sceneKey, onVote, onAbstain, onRollInteraction, onContinueInteraction, onScenarioChoice, onWhy, narration, combatBeatsFor }: {
  campaignId: string; connected: boolean; messages: ReturnType<typeof useGameSession>['state']['messages']; isNarrating: boolean; interaction?: AgentInteraction | null; scenarioChoices?: ScenarioChoice[]; players: Player[]; typingActorIds: string[]; currentPlayerId: string; canAct: boolean; combatActive: boolean; suggestedActions: Array<{ id: string; text: string }>; sceneKey: string; onVote: (optionId: string) => void; onAbstain: () => void; onRollInteraction: () => void; onContinueInteraction: () => void; onScenarioChoice?: (choice: ScenarioChoice) => void; onWhy: () => void; narration?: { player: VoicePlayer; voice: LocalVoice } | null
  onOpenJournal?: () => void
  /** Записи боя под строкой летописи: плашки бросков и строки по существам (`combatBeatsView`). */
  combatBeatsFor?: (messageId: string) => CombatBeatsView | null
}) {
  const endRef = useRef<HTMLDivElement>(null)
  const messagesRef = useRef<HTMLDivElement>(null)
  // Закрытие держится до смены сцены: ключ и есть «та же сцена». Иначе панель
  // возвращалась бы на каждый ответ рассказчика и раздражала бы ровно тех, кто
  // её только что закрыл.
  const [hintsDismissedFor, setHintsDismissedFor] = useState('')
  const hintsKey = `${sceneKey}`
  const visibleHints = hintsDismissedFor === hintsKey ? [] : suggestedActions
  const historyRef = useRef<HTMLDialogElement>(null)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [filter, setFilter] = useState<ChronicleFilter>('all')
  const [followLatest, setFollowLatest] = useState(true)
  const [unreadCount, setUnreadCount] = useState(0)
  const lastScrollTopRef = useRef(0)
  const readingId = narration?.player.playing
  const readingText = readingId ? messages.find(message => message.id === readingId)?.text : undefined
  const bindControl = narration?.player.bindControl
  useEffect(() => readingId ? bindControl?.() : undefined, [readingId, readingText, bindControl])
  const visibleMessages = useMemo(
    // Врезка «Пока вас не было…» и конверт почты приходят системной записью, но
    // читаются как рассказ: под фильтром «Бой» им не место.
    () => {
      if (historyOpen) return messages.filter((message) => chronicleMatchesFilter(message.speaker, filter, Boolean(message.offscreen || message.letter || message.beast)))
      const recent = recentChronicleMessages(messages)
      // Кнопка продолжения остаётся доступной, пока приходят новые записи.
      if (!readingId || recent.some(message => message.id === readingId)) return recent
      return messages.filter(message => message.id === readingId || recent.includes(message))
    },
    [historyOpen, filter, messages, readingId],
  )
  const visibleCountRef = useRef(visibleMessages.length)
  const followLatestRef = useRef(followLatest)
  followLatestRef.current = followLatest
  const landedRef = useRef(false)

  useLayoutEffect(() => {
    if (historyOpen && !historyRef.current?.open) historyRef.current?.showModal()
    landedRef.current = false
    lastScrollTopRef.current = 0
    setFollowLatest(true)
    setUnreadCount(0)
  }, [historyOpen, filter])

  // Эффект ведёт себя как реакция на приход сообщений, поэтому `followLatest`
  // читается, но в зависимости не входит намеренно: сам по себе возврат к низу
  // ленты уже обработан в `handleScroll`, и повторный прыжок там не нужен.
  // Значение при этом свежее — замыкание пересобирается на каждый рендер.
  useEffect(() => {
    const newMessageCount = Math.max(0, visibleMessages.length - visibleCountRef.current)
    const firstBatch = !landedRef.current && visibleMessages.length > 0
    if (firstBatch) landedRef.current = true
    visibleCountRef.current = visibleMessages.length
    if (followLatest) {
      // Плавная прокрутка в скрытой вкладке не идёт вовсе: игрок, ушедший в
      // Discord, возвращался к ленте, застрявшей наверху. Первая загрузка и
      // скрытая вкладка прыгают к низу сразу.
      const viewport = messagesRef.current
      if (viewport && (firstBatch || document.hidden)) {
        viewport.scrollTop = viewport.scrollHeight
        // Первая загрузка: запись длиннее окна (пролог) читают с начала, а не
        // с обрезанной середины — показываем её первую строку.
        const latest = firstBatch ? [...viewport.querySelectorAll<HTMLElement>('article.message')].at(-1) : undefined
        if (latest && latest.offsetHeight > viewport.clientHeight) {
          viewport.scrollTop += latest.getBoundingClientRect().top - viewport.getBoundingClientRect().top
          lastScrollTopRef.current = viewport.scrollTop
        }
      }
      else endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' })
      setUnreadCount(0)
    } else if (newMessageCount > 0) {
      setUnreadCount((count) => count + newMessageCount)
    }
  }, [isNarrating, visibleMessages.length, visibleMessages.at(-1)?.id, historyOpen, filter])

  // Ответ рассказчика приходит потоком: число записей то же, а текст растёт,
  // и лента отставала от него на несколько строк. Пока игрок следит за низом,
  // любое изменение содержимого держит его у последней строки.
  useEffect(() => {
    const viewport = messagesRef.current
    if (!viewport || typeof MutationObserver === 'undefined') return
    const observer = new MutationObserver(() => {
      if (followLatestRef.current && !isChronicleNearBottom(viewport, 4)) viewport.scrollTop = viewport.scrollHeight
    })
    observer.observe(viewport, { childList: true, subtree: true, characterData: true })
    return () => observer.disconnect()
  }, [historyOpen])

  // Вернувшись во вкладку, игрок видит последнюю запись, если он за лентой следил.
  useEffect(() => {
    const onVisible = () => {
      const viewport = messagesRef.current
      if (!document.hidden && viewport && followLatestRef.current) viewport.scrollTop = viewport.scrollHeight
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [])

  function handleScroll() {
    const viewport = messagesRef.current
    if (!viewport) return
    const following = chronicleFollowAfterScroll(viewport, lastScrollTopRef.current, followLatest)
    lastScrollTopRef.current = viewport.scrollTop
    // Прокрученная лента уходит под верхний край плавно: строка, срезанная
    // рамкой пополам, читалась как перекрытие соседним блоком.
    viewport.toggleAttribute('data-scrolled', viewport.scrollTop > 4)
    setFollowLatest(following)
    if (isChronicleNearBottom(viewport)) setUnreadCount(0)
  }

  function scrollToLatest() {
    setFollowLatest(true)
    setUnreadCount(0)
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' })
  }

  const feed = <>
      <div className="messages" ref={messagesRef} onScroll={handleScroll} tabIndex={historyOpen ? 0 : undefined}>
        {historyOpen && filter === 'party' && !visibleMessages.length && <p>В хронике пока нет реплик героев.</p>}
        {visibleMessages.map((message) => message.offscreen ? (
          <OffscreenChronicleEntry key={message.id} card={message.offscreen} timestamp={message.timestamp} />
        ) : message.letter ? (
          <LetterChronicleEntry key={message.id} card={message.letter} timestamp={message.timestamp} />
        ) : message.beast ? (
          <BeastChronicleEntry key={message.id} card={message.beast} timestamp={message.timestamp} />
        ) : (() => {
          // Ход врагов одной строкой сервера раскладывается по существам из
          // записей боя; строка одного деятеля остаётся текстом с плашкой броска.
          // Текст рассказчика (начало боя, критический удар) не заменяется:
          // строки по существам встают под ним.
          const beats = !historyOpen || message.speaker === 'player' ? null : combatBeatsFor?.(message.id) ?? null
          const replacesText = Boolean(beats?.replacesText) && message.speaker === 'system'
          return (
          <article key={message.id} className={`message ${message.speaker}${beats ? ' with-beats' : ''}`}>
            <div className="message-body">
              <ChronicleMessageMeta message={message} />
              {!replacesText && <p>{chronicleMessageText(message.text)}</p>}
              {beats?.node}
              {/* Ставки: что проверялось, против какой СЛ и чем грозил провал.
                  Сервер считал их и раньше, но игрок их не видел. */}
              {message.stakes?.difficulty != null && (
                <div className="turn-stakes">
                  <Target size={13} />
                  <span>
                    <b>{stakesTitle(message.stakes)}</b>
                    {message.stakes.on_failure && <small>при провале: {message.stakes.on_failure}</small>}
                  </span>
                </div>
              )}
              {historyOpen && message.roll && (
                <div className={`roll-result ${message.roll.success ? 'success' : 'failure'}`}>
                  <Dices size={18} /><span><small>{message.roll.label}</small><b>d20: {message.roll.value} <i>+ {message.roll.modifier}</i></b></span><strong>{message.roll.total}</strong>
                  <em>{message.roll.success ? 'Успех' : 'Осложнение'}</em>
                </div>
              )}
              {/* Провенанс правила нажимается. Сырой rule_id в игровом интерфейсе не
                  показываем — сервер отвечает разбором по запросу. */}
              {historyOpen && message.roll && <button className="why-link game-action is-compact" onClick={onWhy} disabled={isNarrating}><HelpCircle size={15} />Почему так?</button>}
              {/* Озвучка ручным нажатием. Кнопки нет вовсе, если игрок выключил
                  озвучку или в системе нет русского голоса. */}
              {message.speaker === 'narrator' && narration && (
                <VoiceButtons {...narration} id={message.id} text={message.text} chronicle />
              )}
            </div>
          </article>
          )
        })())}
        <ChronicleNarrationPreview key={JSON.stringify([campaignId, currentPlayerId])} campaignId={campaignId} connected={connected} messages={messages} visible={!historyOpen || chronicleMatchesFilter('narrator', filter)} />
        {typingActorIds.length > 0 && <div className="typing player-typing"><span /><span /><span /> {typingActorIds.map((actorId) => players.find((player) => player.id === actorId)?.character ?? actorId).join(', ')} формулирует намерение…</div>}
        {isNarrating && <div className="typing"><span /><span /><span /> Рассказчик меняет мир…</div>}
        <div ref={endRef} />
      </div>
      {!followLatest && <button className="chronicle-to-latest" type="button" onClick={scrollToLatest} aria-label="К последним сообщениям"><ChevronDown size={16} />{unreadCount > 0 && <b>{unreadCount}</b>}</button>}
  </>

  return (
    <section className="chat-panel" aria-label="Что происходит в сцене">
      <div className="chat-head">
        <div>
          <span className="chat-head-eyebrow"><BookOpen size={20} aria-hidden="true" />Хроника</span>
          {onOpenJournal && <button className="chat-open-journal" type="button" onClick={onOpenJournal} title="Открыть журнал" aria-label="Открыть журнал"><ArrowUpRight size={19} /></button>}
          <button type="button" className="chronicle-open" aria-haspopup="dialog" onClick={() => { setFilter('all'); setHistoryOpen(true) }}>
            <History size={16} aria-hidden="true" />Вся лента
          </button>
        </div>
      </div>
      {/* Групповое решение остаётся рядом с хроникой. Проверка вынесена на карту:
          она относится к текущему действию и не должна раздувать колонку истории. */}
      <div className="chat-interaction-slot">
        {interaction ? <AgentInteractionCard interaction={interaction} players={players} playerId={currentPlayerId} canContinue={canAct} onVote={onVote} onAbstain={onAbstain} onRoll={onRollInteraction} onContinue={onContinueInteraction} />
          : scenarioChoices?.length && onScenarioChoice ? <ScenarioChoiceCard choices={scenarioChoices} canAct={canAct} onChoose={onScenarioChoice} /> : null}
      </div>
      {/* Подсказки новичку. Закрываются на месте и не возвращаются до смены
          сцены; выключенные настройкой не приходят сюда вовсе. */}
      {visibleHints.length > 0 && (
        <aside className="action-hints" aria-label="Что можно сделать">
          <div className="action-hints-head">
            <span><Sparkles size={14} />Что можно сделать</span>
            <button className="icon-button" type="button" onClick={() => setHintsDismissedFor(hintsKey)} aria-label="Скрыть подсказки"><X size={16} /></button>
          </div>
          <ul>{visibleHints.map((hint) => <li key={hint.id}>{hint.text}</li>)}</ul>
        </aside>
      )}
      {historyOpen ? (
        <dialog ref={historyRef} className="chronicle-history chronicle-reading" aria-label="Вся лента" onClose={() => setHistoryOpen(false)}>
          <header>
            <strong>Хроника</strong>
            {(filter === 'combat' || filter === 'party') && readingId && narration && <VoiceAction player={narration.player} />}
            <button type="button" className="icon-button" aria-label="Закрыть ленту" onClick={() => historyRef.current?.close()}><X size={20} /></button>
          </header>
          <nav className="chronicle-filters" aria-label="Фильтр хроники">
            <button className={filter === 'all' ? 'active' : ''} type="button" onClick={() => setFilter('all')} aria-pressed={filter === 'all'}>Всё</button>
            <button className={filter === 'story' ? 'active' : ''} type="button" onClick={() => setFilter('story')} aria-pressed={filter === 'story'}>Рассказ</button>
            <button className={filter === 'combat' ? 'active' : ''} type="button" onClick={() => setFilter('combat')} aria-pressed={filter === 'combat'}>Бой</button>
            <button className={filter === 'party' ? 'active' : ''} type="button" onClick={() => setFilter('party')} aria-pressed={filter === 'party'}>Отряд</button>
          </nav>
          {feed}
        </dialog>
      ) : feed}
    </section>
  )
}

const normalizeJournalText = (value: unknown) => String(value ?? '')
  .normalize('NFKC')
  .replace(/\s+/gu, ' ')
  .trim()
  .toLocaleLowerCase('ru')

type JournalSection = 'tasks' | 'journal' | 'events'

/** Подсказываем только реплики и предметы, доступные в текущей проекции. */
function councilSteps(state: GameState) {
  if (state.mechanics?.combat?.active || !state.scene.objective?.includes('донесени')) return []
  const map = sceneTacticalMap(state.scene)
  if (map?.locationId !== 'astohan-stormberg') return []
  const steps: string[] = []
  const king = state.scene_npcs?.find((npc) => npc.id === 'astohan-ares' && npc.alive && revealedAt(map, npc.x, npc.y))
  const question = king && state.scene_dialogues?.[king.id]?.options.find((option) => option.id === 'task' && !option.asked)
  if (king && question) steps.push(`Поговорите с Аресом. В диалоге выберите «${question.label}»`)
  const table = map.props.find((prop) => prop.id === 'war-table' && !['toppled', 'burned', 'broken', 'destroyed'].includes(prop.state))
  if (table && revealedAt(map, Math.floor(table.x), Math.floor(table.y))) {
    steps.push('Подойдите к столу с картой в зале совета. В «Своём действии» можно написать «Осматриваю печати на донесениях».')
  }
  return steps
}

export function JournalView({ state, readOnly = false, reader, heroName, section, onSection, onMap, onRoom, hints, context, onAbandonQuest, onAcceptQuest, questBusy = false, canAbandonQuest = false }: {
  state: GameState
  readOnly?: boolean
  reader: string
  heroName: string
  section: JournalSection
  onSection: (section: JournalSection) => void
  onMap?: () => void
  onRoom: () => void
  context: React.ReactNode
  hints: GameState['suggested_actions']
  onAbandonQuest?: (questId: string) => void
  onAcceptQuest?: (questId: string) => void
  questBusy?: boolean
  canAbandonQuest?: boolean
}) {
  const tabs = { tasks: 'Задачи', journal: 'Журнал', events: 'События' } as const
  const steps = section === 'tasks' ? councilSteps(state) : []
  const sceneObjective = normalizeJournalText(state.scene.objective)
  const book = useNotebook(reader)
  const [notes, showNotes] = useState(false)
  const [messageQuery, searchMessages] = useState('')
  const [noteQuery, searchNotes] = useState('')
  const [source, select] = useState('all')
  const [taskQuery, searchTasks] = useState('')
  const [status, filter] = useState('all')
  const messages = section !== 'journal' || notes ? [] : state.messages.filter(m => (source === 'all' || source === m.speaker || (source === 'roll' && m.roll))
    && journalMatches(messageQuery, m.text, m.author, m.timestamp, m.roll?.label))
  const art = useMemo(() => sceneIllustrationForTheme(resolveSceneTheme(state), state.scene.location_id || state.scene.location), [state.scene])
  const completedChapters = state.adventure?.history ?? []
  const currentChapter = state.adventure?.chapter ?? completedChapters.length + 1
  // Память мира сервер уже отфильтровал по видимости и личному знанию героя,
  // но игрок её нигде не видел: квесты, нити и резюме прошлых сцен доезжали
  // до клиента и молча пропадали.
  const showOpen = status !== 'closed'
  const showClosed = status !== 'open'
  const errands = Object.entries(state.stormberg_errands ?? {}).filter(([,e]) => e.stage > 0
    && (e.done ? showClosed : showOpen) && journalMatches(taskQuery, e.title, e.done ? e.last_reply : e.hint))
  const cityJobs = (state.city_jobs ?? []).filter(job => job.stage !== 'offered'
      && (job.stage === 'done' ? showClosed : showOpen) && journalMatches(taskQuery, job.title, job.site?.name, job.hint, job.proof?.name))
    .sort((a,b) => Number(a.stage === 'done') - Number(b.stage === 'done'))
  const visibleQuests = (state.worldMemory?.quests ?? []).filter(q =>
    (['active', 'offered'].includes(q.status ?? '') ? showOpen : showClosed) && journalMatches(taskQuery, q.title, q.summary, ...(q.objectives ?? [])))
  const quests = visibleQuests.filter(q => q.status === 'active')
  const pinned = state.worldMemory?.quests?.find(q => q.status === 'active' && q.id === book.pin)
  // Одна текущая цель вперёд, перенесённые нити прежних глав — после остальных
  // и с пометкой. Только подача: задания не закрываются и не меняются
  // (плейтест 2026-10-04, QP-04).
  const questFocus = journalQuestFocus(state)
  const activeTitle = state.worldMemory?.quests?.find(q => q.id === questFocus.currentId)?.title
    ?? state.worldMemory?.quests?.find(q => q.status === 'active')?.title
  const carriedQuestIds = new Set(questFocus.carriedIds)
  const orderedQuests = [
    ...quests.filter((quest) => quest.id === questFocus.currentId),
    ...quests.filter((quest) => quest.id !== questFocus.currentId && !carriedQuestIds.has(quest.id)),
    ...quests.filter((quest) => carriedQuestIds.has(quest.id)),
  ]
  const currentSummary = normalizeJournalText(orderedQuests.find((quest) => quest.id === questFocus.currentId)?.summary)
  const offers = visibleQuests.filter((quest) => quest.status === 'offered')
  const canChooseStory = state.campaignConcept?.campaign_mode === 'persistent' && !state.campaignConcept.story_quest_id
  const abandonedQuests = visibleQuests.filter((quest) => quest.status === 'abandoned')
  const completedQuests = visibleQuests.filter((quest) => quest.status === 'completed')
  const failedQuests = visibleQuests.filter((quest) => quest.status === 'failed')
  const offices = (state.world_offices ?? []).filter(o => status === 'all' && journalMatches(taskQuery, o.title))
  const npcName = (id: string | null | undefined) => state.social?.npcs?.find((npc) => npc.id === id)?.name || 'Назначенный представитель'
  const questGiver = (quest: NonNullable<NonNullable<GameState['worldMemory']>['quests']>[number]) => quest.responsibility
    ? quest.giver_npc_id ? `Обратиться: ${npcName(quest.giver_npc_id)}` : 'Ожидает назначения нового представителя'
    : ''
  const threads = (state.worldMemory?.threads ?? []).filter((thread) => showOpen && journalMatches(taskQuery, thread.title, thread.summary) && !['closed', 'completed', 'resolved'].includes(thread.status ?? 'active'))
  const noTasks = ![cityJobs, errands, quests, offers, abandonedQuests, completedQuests, failedQuests, threads, offices].some(items => items.length)
  return (
    <section className="section-page campaign-journal-page adventure-journal" data-section={section}>
      <header className="aj-heading" style={{ backgroundImage: 'linear-gradient(90deg, var(--well) 10%, transparent 92%), url(' + art.url + ')' }}>
        <h1>{tabs[section]}</h1><p>{state.scene.location} · {state.scene.title}</p>
      </header>
      <nav className="journal-sections" aria-label="Летопись приключения">
        {(Object.keys(tabs) as JournalSection[]).map((id) => <button key={id} type="button" onClick={() => onSection(id)} aria-current={section === id ? 'page' : undefined}>
          {id === 'tasks' ? <Target size={17} /> : id === 'journal' ? <BookOpen size={17} /> : <History size={17} />}{tabs[id]}
        </button>)}
      </nav>
      {book.error && <p className="aj-warning" role="alert">{book.error}</p>}
      {section === 'tasks' && <aside className="journal-next">
        <JournalSearch value={taskQuery} change={searchTasks} label="Поиск по заданиям" />
        <select aria-label="Состояние заданий" value={status} onChange={event => filter(event.target.value)}>
          <option value="all">Все задания и должности</option><option value="open">Открытые</option><option value="closed">Завершённые и оставленные</option>
        </select>
        {pinned && <div className="aj-tracked"><small>Отслеживается в журнале</small><strong>{pinned.title}</strong>
          {pinned.objectives?.[0] && <p>{pinned.objectives[0]}</p>}
          {!readOnly && <button className="game-action is-compact" onClick={() => book.track(pinned.id)}>Не отслеживать</button>}
        </div>}
        <h2>Цель сцены</h2>
        <p>{state.scene.objective || activeTitle || 'Выберите задание или продолжите исследовать местность.'}</p>
        {steps.length > 0 && <ol>{steps.map((step) => <li key={step}>{step}</li>)}</ol>}
        {!readOnly && onMap && state.worldMap && !state.mechanics?.combat?.active && <p>Чтобы выбрать путь, откройте «Мир». Выберите известное место и посмотрите маршрут отряда.</p>}
        <div className="journal-shortcuts">
          <button type="button" className="game-action is-compact is-primary" onClick={onRoom}>{readOnly ? 'К эпилогу' : 'К сцене'}</button>
          {onMap && state.worldMap && <button type="button" className="game-action is-compact" onClick={onMap}>К карте мира</button>}
        </div>
        {context}
        {Boolean(hints?.length) && <details className="journal-suggestions"><summary>Что ещё можно сделать</summary>
          <ul>{hints?.map((hint) => <li key={hint.id}>{hint.text}</li>)}</ul>
        </details>}
      </aside>}
      {section === 'tasks' && <section className="quest-board" aria-label="Задачи и нити">
        {cityJobs.length > 0 && <div className="quest-column">
          <header><ScrollText size={15}/><strong>Заказы Штормберга</strong><span>{cityJobs.length}</span></header>
          {cityJobs.map(job => <article key={job.id} className="quest-card">
            <small>{jobStages[job.stage]} · Ранг {jobRank(job)} · От {job.level} ур. · {jobPay(job)}</small>
            <h3>{job.title}</h3>
            {job.site && <b>{job.site.name}</b>}
            <p>{job.stage === 'return' ? jobClerk : job.hint}</p>
            {job.proof && <p>Доказательство — {job.proof.name}</p>}
            {job.kind === 'bandits' && job.site && <p>{jobParty}</p>}
          </article>)}
        </div>}
        {errands.length > 0 && <div className="quest-column">
          <header><ScrollText size={15}/><strong>Поручения жителей</strong></header>
          {errands.map(([id,e])=>
            <article key={id} className="quest-card">
              <small>{e.done?'Завершено':'Этап '+(e.stage+1)}</small><h3>{e.title}</h3>
              <p>{e.done?e.last_reply:e.hint}</p>
            </article>)}
        </div>}
        {noTasks && (taskQuery || status !== 'all' ? <div><p>Подходящих заданий нет.</p>
          <button className="game-action is-compact" onClick={() => { searchTasks(''); filter('all') }}>Сбросить поиск</button>
        </div> : <p>Открытых заданий и сюжетных нитей пока нет.</p>)}
        {quests.length > 0 && <div className="quest-column">
          <header><ScrollText size={15} /><strong>Задачи отряда</strong><span>{quests.length}</span></header>
          {orderedQuests.map((quest) => {
            const current = quest.id === questFocus.currentId
            const carried = carriedQuestIds.has(quest.id)
            // Это только представление: серверные цели и часы не меняются.
            // Полная цель уже показана рядом. Одинаковую сводку главы
            // и расследования выводим один раз, сохраняя оба счётчика.
            const titleKey = normalizeJournalText(quest.title)
            const summaryKey = normalizeJournalText(quest.summary)
            const seen = new Set([titleKey, summaryKey, sceneObjective].filter(Boolean))
            const objectives = (quest.objectives ?? []).filter((objective) => {
              const key = normalizeJournalText(objective)
              if (!key || seen.has(key)) return false
              seen.add(key)
              return true
            })
            return <article className={`quest-card${current ? ' current' : ''}${carried ? ' carried' : ''}`} key={quest.id}>
              {current && <small className="quest-tag">Текущая цель</small>}
              {carried && <small className="quest-tag">Незавершённая нить · задание остаётся открытым</small>}
              <b>{current && titleKey === sceneObjective ? state.scene.title : quest.title}</b>
              {quest.summary && summaryKey !== titleKey && (current || summaryKey !== currentSummary) && <p>{quest.summary}</p>}
              {questGiver(quest) && <p>{questGiver(quest)}</p>}
              {objectives.length > 0 && <ul>{objectives.map((objective) => <li key={objective}>{objective}</li>)}</ul>}
              {/* Часы квеста — server-owned счётчик давления, а не украшение:
                  когда он заполнится, ситуация изменится сама. */}
              {quest.clock && quest.clock.max > 0 && <div className="quest-clock" title={localizedQuestClockLabel(quest.clock.label)}>
                <span>{localizedQuestClockLabel(quest.clock.label)}</span>
                <i>{Array.from({ length: Math.min(12, quest.clock.max) }, (_, index) => <u key={index} className={index < quest.clock!.current ? 'filled' : ''} />)}</i>
                <b>{quest.clock.current}/{quest.clock.max}</b>
              </div>}
              {!readOnly && <button type="button" className="game-action is-compact aj-track" aria-pressed={pinned?.id === quest.id}
                onClick={() => book.track(quest.id)}><Target size={15} />{pinned?.id === quest.id ? 'Не отслеживать' : 'Отслеживать'}</button>}
              {!readOnly && onAbandonQuest && quest.visibility !== 'gm_only' && !quest.id.startsWith('quest:chapter:') && <button className="quest-abandon-button game-action is-compact is-danger"
                disabled={!canAbandonQuest || questBusy || Boolean(state.agentInteraction)}
                aria-label={`Предложить отказ от задания «${quest.title}»`}
                onClick={() => onAbandonQuest(quest.id)}>Предложить отказ</button>}
              {!readOnly && onAcceptQuest && canChooseStory && quest.visibility !== 'gm_only' && !quest.id.startsWith('quest:chapter:') && <button className="quest-abandon-button game-action is-compact"
                disabled={!canAbandonQuest || questBusy || Boolean(state.agentInteraction)}
                aria-label={`Выбрать основной историей «${quest.title}»`} onClick={() => onAcceptQuest(quest.id)}>Выбрать основной историей</button>}
            </article>
          })}
        </div>}
        {offers.length > 0 && <div className="quest-column">
          <header><ScrollText size={15} /><strong>Предложенные задания</strong><span>{offers.length}</span></header>
          {offers.map((quest) => <article className="quest-card" key={quest.id}>
            <b>{quest.title}</b>{quest.summary && <p>{quest.summary}</p>}
            {quest.can_accept === false ? <p>Ваш герой сейчас не может принять это задание.</p>
              : questGiver(quest) && <p>{questGiver(quest)}</p>}
            {!readOnly && onAcceptQuest && quest.visibility !== 'gm_only' && <button className="quest-abandon-button game-action is-compact is-primary"
              disabled={quest.can_accept === false || !canAbandonQuest || questBusy || Boolean(state.agentInteraction)}
              aria-label={`Принять задание «${quest.title}»`} onClick={() => onAcceptQuest(quest.id)}>Принять задание</button>}
          </article>)}
        </div>}
        {completedQuests.length > 0 && <div className="quest-column">
          <header><Check size={15} /><strong>Выполненные задания</strong><span>{completedQuests.length}</span></header>
          {completedQuests.map((quest) => <article className="quest-card" key={quest.id}>
            <b>{quest.title}</b>{quest.summary && <p>{quest.summary}</p>}
          </article>)}
        </div>}
        {failedQuests.length > 0 && <div className="quest-column">
          <header><ScrollText size={15} /><strong>Невыполненные задания</strong><span>{failedQuests.length}</span></header>
          {failedQuests.map((quest) => <article className="quest-card" key={quest.id}>
            <b>{quest.title}</b>{quest.summary && <p>{quest.summary}</p>}
          </article>)}
        </div>}
        {offices.length > 0 && <div className="quest-column">
          <header><History size={15} /><strong>Должности мира</strong></header>
          {offices.map((office) => <article className="quest-card" key={office.office_id}>
            <b>{office.title}</b><p>{office.holder_npc_id ? npcName(office.holder_npc_id) : 'Должность свободна'}</p>
          </article>)}
        </div>}
        {abandonedQuests.length > 0 && <div className="quest-column">
          <header><ScrollText size={15} /><strong>Оставленные задания</strong><span>{abandonedQuests.length}</span></header>
          {abandonedQuests.map((quest) => <article className="quest-card" key={quest.id}>
            <b>{quest.title}</b>{quest.summary && <p>{quest.summary}</p>}
          </article>)}
        </div>}
        {threads.length > 0 && <div className="quest-column">
            <header><History size={15} /><strong>Незакрытые нити</strong><span>{threads.length}</span></header>
            {threads.map((thread) => <article className="quest-card thread" key={thread.id}>
              <b>{thread.title}</b>{thread.summary && <p>{thread.summary}</p>}
            </article>)}
        </div>}
      </section>}
      {section === 'events' && <CampaignEvents readOnly={readOnly} state={state} onRoom={onRoom} onMap={onMap} />}
      {section === 'journal' && <>
        <aside className="aj-rail">
          {notes ? <JournalSearch value={noteQuery} change={searchNotes} label="Поиск по дневнику" /> :
            <JournalSearch value={messageQuery} change={searchMessages} label="Поиск по репликам" />}
          {!notes && <select aria-label="Источник записи" value={source} onChange={e => select(e.target.value)}>
            <option value="all">Все реплики</option><option value="narrator">Рассказчик</option><option value="player">Герои</option>
            <option value="system">Служебные записи</option><option value="roll">Броски</option>
          </select>}
          <button type="button" className="game-action is-compact" onClick={() => showNotes(!notes)}>{notes ? 'К репликам' : 'Мой дневник'}</button>
          <h2>Главы</h2>
          {completedChapters.map(chapter => <details key={chapter.chapter + chapter.location}>
            <summary>{journalChapterNumber(chapter.title, chapter.chapter)} {chapter.title}</summary>
            <p>{chapter.location}</p><p>{chapter.objective}</p><p>{chapter.outcome}</p>
          </details>)}
          <strong>{journalChapterNumber(state.scene.title, currentChapter)} {state.scene.title}</strong>
          <p>{state.scene.location}</p>
          <button className="game-action is-compact" onClick={onRoom}>{readOnly ? 'К эпилогу' : 'К сцене'}</button>
        </aside>
        {notes ? <JournalNotes book={book} scene={state.scene} hero={heroName} readOnly={readOnly} query={noteQuery} clear={() => searchNotes('')} /> :
        <div className="journal-feed">
          {!messages.length && <p className="aj-empty">Подходящих реплик нет.</p>}
          {messages.map((message, index) => (
            <article className={`journal-entry ${message.speaker}`} key={message.id}>
              <div className="journal-marker">{message.speaker === 'narrator' ? <Sparkles size={15} /> : index + 1}</div>
              <div><ChronicleMessageMeta message={message} /><p>{message.text}</p>
              {message.roll && <span className={`compact-roll ${message.roll.success ? 'success' : ''}`}><Dices size={14} />{message.roll.label}: <b>{message.roll.total}</b></span>}</div>
            </article>
          ))}
        </div>}
      </>}
    </section>
  )
}

const DEED_SEVERITY_LABELS: Record<string, string> = { grave: 'тяжкий', major: 'заметный', minor: 'мелкий' }

/**
 * Лента ведущего: что мир заметил за отрядом и что об этом уже говорят.
 * Игроку эта секция недоступна по построению — сервер вырезает `world_deeds` и
 * gm_only-слухи из проекции, поэтому у игрока карточка просто пуста.
 *
 * Порядок и подписи видов приходят готовыми: `worldDeedsFeed`
 * (`server/world-deeds.mjs`) отдаёт ленту свежими сверху, с `label` из
 * `DEED_KINDS` и посчитанным `witness_count`. Своей таблицы подписей и своей
 * сортировки здесь нет намеренно — две копии расходились бы молча.
 */
export function WorldDeedsCard({ state }: { state: GameState }) {
  const deeds = useMemo(() => (state.world_deeds?.deeds ?? []).slice(0, 12), [state.world_deeds])
  const npcNames = useMemo(() => new Map((state.worldMemory?.entities ?? []).map((entity) => [entity.id, entity.name])), [state.worldMemory])
  const rumors = useMemo(() => (state.worldMemory?.epistemic_claims ?? [])
    .filter((claim) => claim.kind === 'rumor')
    .slice(-12)
    .reverse(), [state.worldMemory])
  const dark = deeds.filter((deed) => deed.alignment === 'dark').length

  return <div className="admin-card admin-deeds">
    <div className="admin-card-head">
      <span><Ear size={18} /><b>Поступки и слухи</b></span>
      <em>{deeds.length ? `${dark} тёмных из ${deeds.length}` : 'мир пока молчит'}</em>
    </div>
    <p className="admin-hint">Слух рождается не сразу: сначала местная молва, дальше — сутки на каждую локацию по графу мира. Поступок без свидетелей остаётся тайной и не расходится вовсе. Игроки узнают молву только в игре, из уст NPC.</p>
    <div className="deed-feed">
      {deeds.map((deed) => <article key={deed.id} className={deed.alignment}>
        <div>
          <strong>{deed.label || deed.kind}</strong>
          <span>{deed.summary || deed.subject || '—'}</span>
          <small>{campaignClockLabel(deed.at_minutes)} · {deed.location_name || 'место неизвестно'} · {DEED_SEVERITY_LABELS[deed.severity] ?? deed.severity}</small>
        </div>
        <em className={deed.secret ? 'secret' : ''}>
          {deed.secret ? 'Без свидетелей' : `Свидетелей: ${deed.witness_count ?? 0}`}
        </em>
        <small className="deed-spread">
          {deed.secret
            ? 'молве взяться неоткуда'
            : `молва с ${campaignClockLabel(deed.spread_at_minutes ?? deed.at_minutes)}`}
          {deed.reputation_faction_ids?.length ? ` · слава: ${deed.reputation_faction_ids.join(', ')}` : ''}
        </small>
      </article>)}
      {!deeds.length && <div className="deed-empty">Отряд пока не сделал ничего, о чём стоило бы говорить.</div>}
    </div>
    <span className="admin-asset-group">ЧТО УЖЕ ГОВОРЯТ</span>
    <ul className="rumor-list">
      {rumors.map((rumor) => <li key={rumor.id}>
        <b>{npcNames.get(rumor.holder_entity_id) ?? rumor.holder_entity_id}</b>
        <span>{rumor.summary || rumor.claim}</span>
        <em className={rumor.truth_status === 'confirmed' ? 'confirmed' : ''}>{rumor.truth_status === 'confirmed' ? 'Видел сам' : 'Пересказ'}</em>
      </li>)}
      {!rumors.length && <li><em>Слухов о делах отряда пока нет.</em></li>}
    </ul>
  </div>
}

const WANTED_TIER_CLASSES = ['calm', 'noticed', 'hunted', 'wanted']

/** Русские подписи причин снятия. Сами причины закрыты сервером. */
const WANTED_CLEAR_LABELS: Record<string, string> = {
  fine: 'розыск снят вирой',
  surrender: 'розыск снят сдачей',
  amnesty: 'объявлена амнистия',
}

/**
 * Закон и розыск у ведущего. Ступень, очки и реестр преступлений приходят
 * готовыми из проекции (`lawForViewer`, `server/law-and-order.mjs`): своей
 * таблицы порогов и своей сортировки здесь нет — две копии расходились бы молча,
 * а игроку этой карточки не достаётся вовсе, потому что сервер вырезает `law`
 * из публичной проекции и отдаёт вместо него приметы мира.
 */
export function WantedCard({ state }: { state: GameState }) {
  const regions = useMemo(() => state.law?.regions ?? [], [state.law])
  const [busyRegionId, setBusyRegionId] = useState('')
  const [error, setError] = useState('')
  const hunted = regions.filter((region) => region.level > 0)

  const amnesty = async (regionId: string) => {
    setBusyRegionId(regionId)
    setError('')
    try {
      const response = await fetch(`/api/campaigns/${state.sessionCode}/commands`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ command: { command_type: 'ClearWantedLevel', region_id: regionId } }),
      })
      const body = await response.json() as { error?: string }
      if (!response.ok) throw new Error(body.error || 'Не удалось объявить амнистию')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Не удалось объявить амнистию')
    } finally {
      setBusyRegionId('')
    }
  }

  return <div className="admin-card admin-wanted">
    <div className="admin-card-head">
      <span><Gavel size={18} /><b>Закон и розыск</b></span>
      <em>{hunted.length ? `краёв под розыском: ${hunted.length}` : 'закон спокоен'}</em>
    </div>
    <p className="admin-hint">Ступень считает сервер по летописи поступков: преступление со свидетелями добавляет очков по тяжести, сутки без новых — снимают одно. Игрок цифры не видит: ему достаются косые взгляды, плакаты и стража у ворот.</p>
    {error && <p className="admin-error">{error}</p>}
    <div className="wanted-feed">
      {regions.map((region) => <article key={region.region_id} className={`wanted-region tier-${WANTED_TIER_CLASSES[region.level] ?? 'calm'}${region.here ? ' here' : ''}`}>
        <header>
          <strong>{region.region_name || region.region_id}</strong>
          <i className="wanted-tier" aria-label={`Ступень розыска ${region.level}`}>{region.level} · {region.label || '—'}</i>
        </header>
        <small>
          {region.points} оч. · преступлений: {region.crime_count ?? 0}
          {region.next_decay_in_minutes != null ? ` · очко сгорит через ${Math.max(1, Math.round(region.next_decay_in_minutes / 60))} ч` : ''}
          {region.here ? ' · отряд здесь' : ''}
        </small>
        {/* Последнее снятие: край уже прощал отряд, и ведущему это видно строкой,
            а не только записями «прощено» под каждым преступлением. Подпись
            причины приходит с сервера вместе с лентой. */}
        {region.cleared && <small className="wanted-cleared">
          {WANTED_CLEAR_LABELS[region.cleared.reason ?? ''] ?? 'розыск снят'} · {campaignClockLabel(region.cleared.at_minutes ?? 0)}
        </small>}
        <ul>
          {(region.crimes ?? []).slice(0, 5).map((crime) => <li key={crime.id} className={crime.cleared_at_minutes != null ? 'cleared' : ''}>
            <b>{crime.points}</b>
            <span>{crime.summary || crime.kind}</span>
            <em>{crime.cleared_at_minutes != null ? 'прощено' : `${campaignClockLabel(crime.at_minutes ?? 0)} · свидетелей: ${crime.witnesses ?? 0}`}</em>
          </li>)}
        </ul>
        {region.level > 0 && <button className="game-action is-compact"
          type="button"
          disabled={busyRegionId === region.region_id}
          title="Снять розыск в этом краю без виры и сдачи"
          onClick={() => { void amnesty(region.region_id) }}
        >{busyRegionId === region.region_id ? 'Объявляем…' : 'Амнистия'}</button>}
      </article>)}
      {!regions.length && <div className="deed-empty">Закон к отряду вопросов не имеет.</div>}
    </div>
  </div>
}

/** Классы записей ленты: тон подсказывает, насколько плохи новости. */
const OFFSCREEN_ENTRY_CLASSES: Record<string, string> = {
  quest_expired: 'lost',
  quest_deadline: 'urgent',
  faction_move: 'enemy',
  quest_clock: 'clock',
  rumor_spread: 'rumor',
}

/**
 * Ходы мира у ведущего. Лента приходит готовой из проекции
 * (`offscreenWorldFeed`, `server/offscreen-world.mjs`): порядок, подписи видов и
 * номер игрового дня считаются на сервере рядом с самой политикой, как у ленты
 * розыска. Своей таблицы подписей карточка не держит.
 */
export function OffscreenWorldCard({ state }: { state: GameState }) {
  const steps = useMemo(() => (state.offscreen_world?.steps ?? []).slice(0, 12), [state.offscreen_world])
  const losses = steps.reduce((count, step) => count + step.entries.filter((entry) => entry.kind === 'quest_expired').length, 0)

  return <div className="admin-card admin-offscreen">
    <div className="admin-card-head">
      <span><Moon size={18} /><b>Пока вас не было</b></span>
      <em>{steps.length ? `ходов мира: ${steps.length}${losses ? ` · провалено: ${losses}` : ''}` : 'мир ещё не ходил'}</em>
    </div>
    <p className="admin-hint">Мир ходит на существенном скачке времени — от восьми часов — и не чаще раза в игровые сутки: два привала подряд не считаются за две беды. Часы задания мир доводит до последнего деления, но развязку оставляет столу; заполненные часы протухают через сутки, если исход так и не назвали.</p>
    <div className="offscreen-feed">
      {steps.map((step) => <article key={step.id}>
        {/* Заголовок — минута кампании тем же счётом, что у ленты поступков и
            розыска. Номер игрового дня в карточке ведущего не дублируется: у
            неба свой счёт суток (от рассвета), и две цифры рядом расходились бы
            каждую ночь. Столу в летописи достаётся именно небесный день. */}
        <header>
          <strong>{campaignClockLabel(step.at_minutes)}</strong>
          <small>прошло часов: {Math.max(1, Math.round(step.elapsed_minutes / 60))}</small>
        </header>
        <ul>
          {step.entries.map((entry, index) => <li key={`${step.id}-${index}`} className={OFFSCREEN_ENTRY_CLASSES[entry.kind] ?? ''}>
            <em>{entry.label ?? entry.kind}</em>
            <span>{entry.summary}</span>
          </li>)}
        </ul>
      </article>)}
      {!steps.length && <div className="deed-empty">Отряд ещё не оставлял мир без присмотра надолго.</div>}
    </div>
  </div>
}

import './campaign-desk.css'

const deskSections = { encounter: 'Встреча', shop: 'Лавка', access: 'Доступ', world: 'Мир и отряд', assets: 'Изображения', history: 'События мира' }
const deskDifficulty = { easy: 'Лёгкая', medium: 'Средняя', hard: 'Тяжёлая', deadly: 'Смертельная · превосходящая сила' }
const deskEnemies = { generic: 'Любые подходящие', undead: 'Нежить', beasts: 'Звери', goblinoids: 'Гоблиноиды', raiders: 'Налётчики' }
const deskSettlements = { village: 'Деревня', town: 'Городок', city: 'Большой город', outpost: 'Застава', traveling: 'Странствующая лавка' }
const deskGoods = { general: 'Общие товары', provisions: 'Припасы', arms: 'Оружие и защита', healing: 'Лечение' }

export function AdminView({ account, state, onUpdateWorld, onAssembleEncounter, onAssembleMerchant, onMoveMerchant, onSetMerchantAvailability }:{ account: Account; state: GameState; onUpdateWorld: (patch: { campaign?: string; partyName?: string; partyMemberIds?: string[]; scene?: Partial<GameState['scene']> }) => void; onAssembleEncounter: (options: EncounterAssemblyOptions) => Promise<EncounterProposal>; onAssembleMerchant: (options: ShopAssemblyOptions) => Promise<Merchant>; onMoveMerchant: (merchantId: string, location: string, locationId?: string) => Promise<void>; onSetMerchantAvailability: (merchantId: string, available: boolean) => Promise<void> }) {
  const [section, setSection] = useState('encounter')
  const [userId, setUserId] = useState('')
  const [users, setUsers] = useState<Account[]>([])
  const [error, setError] = useState('')
  const [shopBusy, setShopBusy] = useState(false)
  const [shopError, setShopError] = useState('')
  const [shopMessage, setShopMessage] = useState('')
  const [shopSettlement, setShopSettlement] = useState<ShopAssemblyOptions['settlementType']>('town')
  const [shopTheme, setShopTheme] = useState<ShopAssemblyOptions['theme']>('general')
  const [shopBudgetGold, setShopBudgetGold] = useState(200)
  const [encounterDifficulty, setEncounterDifficulty] = useState<EncounterAssemblyOptions['difficulty']>('medium')
  const [encounterTheme, setEncounterTheme] = useState<EncounterAssemblyOptions['theme']>('generic')
  const [encounterBusy, setEncounterBusy] = useState(false)
  const [encounterError, setEncounterError] = useState('')
  const [encounterProposal, setEncounterProposal] = useState<EncounterProposal | null>(null)
  const [campaign, setCampaign] = useState(state.campaign)
  const [partyName, setPartyName] = useState(state.partyName ?? 'Отряд героев')
  const [partyMemberIds, setPartyMemberIds] = useState(state.partyMemberIds?.length ? state.partyMemberIds : state.players.map((player) => player.id))
  const [scene, setScene] = useState({ title: state.scene.title, location: state.scene.location, mood: state.scene.mood, objective: state.scene.objective })
  // Подготовка ассетов: список пробелов и запуск генерации заранее. Во время
  // игры картинки не генерируются — это решение владельца, а не ограничение UI.
  const [assets, setAssets] = useState<AssetPreparationReport | null>(null)
  const [assetSelection, setAssetSelection] = useState<string[]>([])
  const [locationSelection, setLocationSelection] = useState<string[]>([])
  const [assetBusy, setAssetBusy] = useState(false)
  const [assetError, setAssetError] = useState('')
  const [assetMessage, setAssetMessage] = useState('')

  const loadAssets = async () => {
    setAssetError('')
    const response = await fetch(`/api/campaigns/${state.sessionCode}/asset-preparation`)
    const body = await response.json() as AssetPreparationReport & { error?: string }
    if (!response.ok) throw new Error(body.error || 'Не удалось получить список ассетов')
    setAssets(body)
    setAssetSelection([])
    setLocationSelection([])
  }

  const prepareAssets = async (npcIds: string[], locationIds: string[], regenerate: boolean) => {
    if (!npcIds.length && !locationIds.length) { setAssetError('Не выбрано ни одной позиции'); return }
    setAssetBusy(true)
    setAssetError('')
    setAssetMessage('')
    try {
      const response = await fetch(`/api/campaigns/${state.sessionCode}/asset-preparation`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ npc_ids: npcIds, location_ids: locationIds, regenerate }),
      })
      const body = await response.json() as { prepared?: Array<{ id: string; status: string; error?: string }>; error?: string }
      if (!response.ok) throw new Error(body.error || 'Не удалось подготовить ассеты')
      const ready = (body.prepared ?? []).filter((entry) => entry.status === 'ready').length
      const failed = (body.prepared ?? []).filter((entry) => entry.status !== 'ready')
      setAssetMessage(`Готово: ${ready}${failed.length ? `; не удалось: ${failed.map((entry) => entry.id).join(', ')}` : ''}`)
      await loadAssets()
    } catch (cause) {
      setAssetError(cause instanceof Error ? cause.message : 'Не удалось подготовить ассеты')
    } finally {
      setAssetBusy(false)
    }
  }

  const loadUsers = async () => {
    const response = await fetch('/api/admin/users')
    const body = await response.json() as { users?: Account[]; error?: string }
    if (!response.ok) throw new Error(body.error || 'Не удалось загрузить игроков')
    setUsers(body.users ?? [])
  }

  useEffect(() => { loadUsers().catch((reason) => setError(reason instanceof Error ? reason.message : 'Ошибка')) }, [])
  useEffect(() => {
    setCampaign(state.campaign)
    setPartyName(state.partyName ?? 'Отряд героев')
    setPartyMemberIds(state.partyMemberIds?.length ? state.partyMemberIds : state.players.map((player) => player.id))
    setScene({ title: state.scene.title, location: state.scene.location, mood: state.scene.mood, objective: state.scene.objective })
    setEncounterProposal(null)
    setEncounterError('')
  }, [state.sessionCode])

  const updateAccess = async (user: Account, patch: Partial<Pick<Account, 'heroIds' | 'role'>>) => {
    setError('')
    const response = await fetch(`/api/admin/users/${user.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch) })
    const body = await response.json() as { user?: Account; error?: string }
    if (!response.ok || !body.user) { setError(body.error || 'Не удалось изменить доступ'); return }
    setUsers((current) => current.map((item) => item.id === body.user!.id ? body.user! : item))
  }

  const saveWorld = () => {
    if (!partyMemberIds.length) { setError('В группе должен остаться хотя бы один герой.'); return }
    setError('')
    onUpdateWorld({ campaign, partyName, partyMemberIds, scene })
  }

  const runShopAction = async (action: () => Promise<void>, success: string) => {
    setShopBusy(true)
    setShopError('')
    setShopMessage('')
    try {
      await action()
      setShopMessage(success)
    } catch (reason) {
      setShopError(reason instanceof Error ? reason.message : 'Не удалось изменить торговца')
    } finally {
      setShopBusy(false)
    }
  }

  const assembleCurrentShop = async () => {
    setShopBusy(true)
    setShopError('')
    setShopMessage('')
    try {
      const merchant = await onAssembleMerchant({
        settlementType: shopSettlement,
        theme: shopTheme,
        budgetCp: budget * 100,
      })
      setShopMessage(`Сервер создал лавку «${merchant.name}» в текущей сцене.`)
    } catch (reason) {
      setShopError(reason instanceof Error ? reason.message : 'Не удалось создать лавку')
    } finally {
      setShopBusy(false)
    }
  }

  const assembleCurrentEncounter = async () => {
    setEncounterBusy(true)
    setEncounterError('')
    setEncounterProposal(null)
    try {
      setEncounterProposal(await onAssembleEncounter({ difficulty: encounterDifficulty, theme: encounterTheme }))
    } catch (reason) {
      setEncounterError(reason instanceof Error ? reason.message : 'Не удалось собрать столкновение')
    } finally {
      setEncounterBusy(false)
    }
  }

  const combatActive = Boolean(state.mechanics?.combat?.active)

  const selected = users.find(user => user.id === userId) ?? users[0]
  const members = state.players.filter(hero => !state.partyMemberIds?.length || state.partyMemberIds.includes(hero.id))
  const art = sceneIllustrationForTheme(resolveSceneTheme({ scene: { ...state.scene, cells: state.scene.cells ?? [] } }), state.scene.location_id || state.scene.location)
  const localShops = state.merchants?.filter(m => locationsMatch(m, state.scene)).length ?? 0
  const budget = Math.max(1, Math.min(10_000, Math.floor(shopBudgetGold || 1)))
  const preview = section === 'encounter' || section === 'shop' || section === 'access' || section === 'world'
  const membershipCampaign = users.some(user => user.campaignMemberships?.some(m => m.campaignId === state.sessionCode))
  const membership = selected?.campaignMemberships?.find(m => m.campaignId === state.sessionCode)
  const ownedHeroIds = membershipCampaign ? membership?.heroIds ?? [] : selected?.heroIds ?? []
  const heroes = state.players.filter(hero => selected?.role === 'admin' || ownedHeroIds.includes(hero.id))
  const party = members.map(hero => hero.character).join(', ') || 'Нет активных героев'
  return (
    <section className="section-page admin-page campaign-desk">
      <PageHeader eyebrow="ПОЛНЫЙ ДОСТУП" title="Управление кампанией" description={state.campaign} />
      {error && <div className="admin-error">{error}</div>}
      <nav className="desk-switch" aria-label="Инструмент ведущего">
        {Object.entries(deskSections).map(([id, label]) => <button key={id} aria-pressed={section === id} onClick={() => setSection(id)}>{label}</button>)}
      </nav>
      <div className={preview ? 'desk-pair' : 'desk-stack'}>
        {preview && <aside className="desk-picture" style={{ backgroundImage: 'url(' + art.url + ')' }}>
          <div className="desk-caption" aria-live="polite">
            <h3>{section === 'access' ? selected?.name ?? 'Игроки и герои' : state.scene.title || state.scene.location}</h3>
            {section === 'encounter' && <>
              <p>{deskEnemies[encounterTheme]} · {deskDifficulty[encounterDifficulty]}</p>
              <small>В отряде · {party}</small>
            </>}
            {section === 'shop' && <>
              <p>{deskSettlements[shopSettlement]} · {deskGoods[shopTheme]} · {budget} зм</p>
              <small>Лавок в этом месте · {localShops} → {localShops + 1}</small>
            </>}
            {section === 'access' && selected && <>
              <p>{selected.role === 'admin' ? 'Администратор' : selected.guest ? 'Гость' : 'Игрок'}{membership?.role === 'owner' && ' · Владелец кампании'}</p>
              <small>{heroes.map(hero => hero.character).join(', ') || 'Нет закреплённых героев'}</small>
            </>}
            {section === 'world' && <>
              <p>{state.scene.location} · {state.scene.mood}</p>
              <small>{state.scene.objective}</small>
              <small>{state.partyName} · {party}</small>
            </>}
          </div>
        </aside>}
        {section === 'access' && <>
        <div className="admin-card admin-users"><div className="admin-card-head"><span><Users size={18} /><b>Игроки и герои</b></span><button className="game-action is-compact" onClick={() => loadUsers().catch(() => undefined)}><RefreshCw size={14} />Обновить</button></div>
          {/* В кампании с приглашениями героя закрепляет членство, а глобальный
              `heroIds` сервер для неё не читает (`campaignHeroIds`). Флажки по
              нему показывали, что у пригласившегося игрока нет даже своего героя,
              и правили поле, которое ни на что не влияет (плейтест 2026-10-07). */}
          <label className="desk-choice">Участник
            <select value={selected?.id ?? ''} disabled={!users.length} onChange={event => setUserId(event.target.value)}>
              {users.map(user => <option key={user.id} value={user.id}>{user.name}</option>)}
            </select>
          </label>
          {membershipCampaign && <p>Героя в этой кампании закрепляет приглашение.</p>}
          <div className="admin-user-list">{selected && <article key={selected.id} className="admin-user">
            <div>
              <strong>{selected.name}</strong>
              {!selected.guest && <small>{selected.email}</small>}
              <em>{selected.guest ? 'ГОСТЬ' : selected.role === 'admin' ? 'АДМИНИСТРАТОР' : 'ИГРОК'}</em>
            </div>
            <div className="admin-hero-access">{state.players.map(hero => <label key={hero.id}>
              <input type="checkbox" checked={selected.role === 'admin' || ownedHeroIds.includes(hero.id)}
                disabled={selected.guest || selected.role === 'admin' || membershipCampaign}
                onChange={event => {
                  const grant = event.target.checked
                  if (!window.confirm((grant ? 'Открыть' : 'Закрыть') + ' доступ к герою «' + hero.character + '» для ' + selected.name + '?')) return
                  void updateAccess(selected, { heroIds: grant ? [...selected.heroIds, hero.id] : selected.heroIds.filter(id => id !== hero.id) })
                }} />
              <span>{hero.character}</span>
            </label>)}</div>
            {!selected.guest && selected.id !== account.id && <button className="role-button game-action is-compact" onClick={() => {
              const role = selected.role === 'admin' ? 'player' : 'admin'
              if (window.confirm('Изменить роль пользователя «' + selected.name + '» во всех кампаниях?')) void updateAccess(selected, { role })
            }}>{selected.role === 'admin' ? 'Сделать игроком' : 'Сделать администратором'}</button>}
          </article>}</div>
        </div>
        </>}
        {section === 'world' && <>
        <div className="admin-card admin-world"><div className="admin-card-head"><span><Sparkles size={18} /><b>Состояние мира</b></span></div>
          <div className="engine-mode-field"><span>Игровая механика</span><strong>Единый авторитетный движок</strong><small>Движение, атаки, кубики, урон, магия и обычная тактика врагов рассчитываются сервером без AI. Агент включается только при создании кампании и новой области, а также в переломных моментах боя: смерть, бегство или сдача.</small></div>
          <label><span>Кампания</span><input value={campaign} onChange={(event) => setCampaign(event.target.value)} /></label>
          <label><span>Название группы</span><input value={partyName} onChange={(event) => setPartyName(event.target.value)} /></label>
          <div className="party-editor">
            <span>СОСТАВ ГРУППЫ</span>
            <p>Герои в резерве сохраняют лист и инвентарь, но не появляются на карте и не получают ход.</p>
            {state.players.map((hero) => {
              const included = partyMemberIds.includes(hero.id)
              return <button key={hero.id} className={included ? 'included' : ''} onClick={() => setPartyMemberIds((current) => included ? current.filter((id) => id !== hero.id) : [...current, hero.id])}>
                <span><b>{hero.character}</b><small>{hero.name} · скорость {hero.speed} фт</small></span>
                <em>{included ? 'УЧАСТВУЕТ' : 'РЕЗЕРВ'}</em>
              </button>
            })}
          </div>
          <label><span>Название сцены</span><input value={scene.title} onChange={(event) => setScene({ ...scene, title: event.target.value })} /></label>
          <label><span>Локация</span><input value={scene.location} onChange={(event) => setScene({ ...scene, location: event.target.value })} /></label>
          <label><span>Настроение</span><input value={scene.mood} onChange={(event) => setScene({ ...scene, mood: event.target.value })} /></label>
          <label><span>Текущая цель</span><textarea value={scene.objective} onChange={(event) => setScene({ ...scene, objective: event.target.value })} /></label>
          <button className="admin-save game-action is-primary" onClick={saveWorld}><Check size={15} />Сохранить мир</button>
          <p>Листы и инвентари всех героев доступны администратору через разделы «Персонажи» и «Инвентарь».</p>
        </div>
        </>}
        {section === 'encounter' && <>
        <div className="admin-card admin-encounters">
          <div className="admin-card-head"><span><Swords size={18} /><b>Собрать столкновение</b></span><em>{combatActive ? 'БОЙ ИДЁТ' : 'ГОТОВ К СБОРКЕ'}</em></div>
          <p>Сервер подберёт существ по бюджету опыта, разместит их на карте и запустит инициативу. Состав столкновения нельзя подменить из браузера.</p>
          {combatActive && <div className="encounter-admin-warning"><Swords size={15} />Завершите текущее столкновение, прежде чем собирать новое.</div>}
          {encounterError && <div className="admin-error">{encounterError}</div>}
          {encounterProposal && <div className="encounter-admin-success"><Check size={15} /><span><b>Столкновение собрано</b><small>{encounterProposal.enemies?.length ?? 0} противников{encounterProposal.xp_spent != null ? ` · ${encounterProposal.xp_spent}${encounterProposal.xp_budget != null ? ` / ${encounterProposal.xp_budget}` : ''} XP` : ''}</small></span></div>}
          <div className="encounter-assembler-controls">
            <label><span>Сложность для группы</span><select value={encounterDifficulty} disabled={encounterBusy || combatActive} onChange={(event) => setEncounterDifficulty(event.target.value as EncounterAssemblyOptions['difficulty'])}>{Object.entries(deskDifficulty).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>
            <label><span>Тема противников</span><select value={encounterTheme} disabled={encounterBusy || combatActive} onChange={(event) => setEncounterTheme(event.target.value as EncounterAssemblyOptions['theme'])}>{Object.entries(deskEnemies).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>
            <button className="game-action is-primary" onClick={() => { if (window.confirm('Начать бой в «' + state.scene.location + '»? ' + deskEnemies[encounterTheme] + ' · ' + deskDifficulty[encounterDifficulty])) void assembleCurrentEncounter() }} disabled={encounterBusy || combatActive}>{encounterBusy ? <RefreshCw className="spinning" size={15} /> : <Swords size={15} />}{encounterBusy ? 'Собираем столкновение…' : 'Собрать столкновение'}</button>
          </div>
          {encounterProposal?.enemies?.length ? <div className="encounter-proposal-list">{encounterProposal.enemies.map((enemy) => <span key={enemy.id}><b>{enemy.name}</b><small>Параметры рассчитываются сервером и скрыты от игроков</small></span>)}</div> : null}
        </div>
        </>}
        {section === 'assets' && <>
        <div className="admin-card admin-assets">
          <div className="admin-card-head">
            <span><Sparkles size={18} /><b>Подготовка ассетов</b></span>
            <em>{assets ? (assets.runtime_image_generation ? 'В ИГРЕ ВКЛЮЧЕНА' : 'В ИГРЕ ВЫКЛЮЧЕНА') : '—'}</em>
            <button className="game-action is-compact" onClick={() => { loadAssets().catch((cause) => setAssetError(cause instanceof Error ? cause.message : 'Ошибка')) }}><RefreshCw size={14} />Обновить</button>
          </div>
          <p className="admin-hint">Картинки готовятся заранее: во время игры генерация выключена, чтобы не тратить бюджет вечера посреди хода. Подготовка работает независимо от этого флага.</p>
          {assets && !assets.generator_configured && <p className="admin-error">Генератор изображений не настроен: подготовка недоступна.</p>}
          {assets && (
            <>
              <span className="admin-asset-group">ПОРТРЕТЫ NPC</span>
              <ul className="admin-asset-list">
                {assets.npc_portraits.map((npc) => (
                  <li key={npc.id}>
                    <label>
                      <input
                        type="checkbox"
                        checked={assetSelection.includes(npc.id)}
                        onChange={(event) => setAssetSelection((current) => (
                          event.currentTarget.checked ? [...current, npc.id] : current.filter((id) => id !== npc.id)
                        ))}
                      />
                      <span>{npc.name}{npc.role ? ` · ${npc.role}` : ''}</span>
                    </label>
                    {npc.has_portrait
                      ? <>
                        <img src={`/api/campaigns/${state.sessionCode}/npcs/${encodeURIComponent(npc.id)}/portrait`} alt="" width={40} height={40} />
                        <button className="game-action is-compact" disabled={assetBusy} onClick={() => { void prepareAssets([npc.id], [], true) }}>Перегенерировать</button>
                      </>
                      : <em>нет портрета</em>}
                  </li>
                ))}
                {!assets.npc_portraits.length && <li><em>Значимых NPC в кампании пока нет.</em></li>}
              </ul>
              <span className="admin-asset-group">ИЛЛЮСТРАЦИИ ЛОКАЦИЙ</span>
              <ul className="admin-asset-list">
                {assets.location_illustrations.map((location) => (
                  <li key={location.id}>
                    <label>
                      <input
                        type="checkbox"
                        checked={locationSelection.includes(location.id)}
                        onChange={(event) => setLocationSelection((current) => (
                          event.currentTarget.checked ? [...current, location.id] : current.filter((id) => id !== location.id)
                        ))}
                      />
                      <span>{location.name}{location.kind ? ` · ${location.kind}` : ''}</span>
                    </label>
                    {location.has_illustration
                      ? <>
                        <img src={`/api/campaigns/${state.sessionCode}/locations/${encodeURIComponent(location.id)}/illustration`} alt="" width={64} height={36} />
                        <button className="game-action is-compact" disabled={assetBusy} onClick={() => { void prepareAssets([], [location.id], true) }}>Перегенерировать</button>
                      </>
                      : <em>нет иллюстрации</em>}
                  </li>
                ))}
                {!assets.location_illustrations.length && <li><em>Известных локаций в кампании пока нет.</em></li>}
              </ul>
              <div className="admin-actions">
                <button className="game-action is-primary" disabled={assetBusy || !(assetSelection.length + locationSelection.length)} onClick={() => { void prepareAssets(assetSelection, locationSelection, false) }}>
                  Сгенерировать выбранные ({assetSelection.length + locationSelection.length})
                </button>
                <small>Не больше {assets.maximum_batch} за один запуск — общим счётом на портреты и локации.</small>
              </div>
              {assets.items_without_illustration.length > 0 && (
                <p className="admin-hint">Предметы без иллюстрации ({assets.items_without_illustration.length}): {assets.items_without_illustration.slice(0, 8).map((item) => item.name).join(', ')}. {assets.items_note}</p>
              )}
            </>
          )}
          {assetMessage && <p className="admin-hint">{assetMessage}</p>}
          {assetError && <p className="admin-error">{assetError}</p>}
        </div>
        </>}
        {section === 'history' && <>
        <WorldDeedsCard state={state} />
        <WantedCard state={state} />
        <OffscreenWorldCard state={state} />
        </>}
        {section === 'shop' && <>
        <div className="admin-card admin-merchants">
          <div className="admin-card-head"><span><Store size={18} /><b>Торговцы</b></span><em>{state.merchants?.length ?? 0} в кампании</em></div>
          <p>После подтверждения сервер создаст лавку и подберёт товары из каталога в пределах бюджета.</p>
          {shopError && <div className="admin-error">{shopError}</div>}
          {shopMessage && <div className="shop-admin-success"><Check size={14} />{shopMessage}</div>}
          <div className="shop-assembler-controls">
            <label><span>Тип поселения</span><select value={shopSettlement} disabled={shopBusy} onChange={(event) => setShopSettlement(event.target.value as ShopAssemblyOptions['settlementType'])}>{Object.entries(deskSettlements).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>
            <label><span>Профиль лавки</span><select value={shopTheme} disabled={shopBusy} onChange={(event) => setShopTheme(event.target.value as ShopAssemblyOptions['theme'])}>{Object.entries(deskGoods).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>
            <label><span>Бюджет склада, зм</span><input type="number" min="1" max="10000" value={shopBudgetGold} disabled={shopBusy} onChange={(event) => setShopBudgetGold(Number(event.target.value) || 1)} /></label>
            <input type="range" min="1" max="10000" aria-label="Бюджет лавки в золотых" disabled={shopBusy} value={budget} onChange={event => setShopBudgetGold(Number(event.target.value))} />
            <button className="game-action is-primary" onClick={() => { if (window.confirm('Создать лавку в «' + state.scene.location + '»? ' + deskGoods[shopTheme] + ' · ' + budget + ' зм')) void assembleCurrentShop() }} disabled={shopBusy}>{shopBusy ? <RefreshCw className="spinning" size={15} /> : <Sparkles size={15} />}{shopBusy ? 'Собираем лавку…' : 'Собрать лавку для текущей сцены'}</button>
          </div>
          <div className="shop-admin-list">
            {(state.merchants ?? []).map((merchant) => <article key={merchant.id}>
              <div><strong>{merchant.name}</strong><span>{merchant.title || 'Торговец'} · {merchant.stock.length} позиций</span><small>{merchant.location || 'Локация не задана'}</small></div>
              <em className={merchant.available ? 'available' : ''}>{merchant.available ? 'ОТКРЫТ' : 'ЗАКРЫТ'}</em>
              <div className="shop-admin-actions">
                <button className="game-action is-compact" disabled={shopBusy || locationsMatch(merchant, state.scene)} onClick={() => { void runShopAction(() => onMoveMerchant(merchant.id, state.scene.location, state.scene.location_id), `${merchant.name} перемещён в «${state.scene.location}».`) }}>Переместить сюда</button>
                <button className="game-action is-compact" disabled={shopBusy} onClick={() => { void runShopAction(() => onSetMerchantAvailability(merchant.id, !merchant.available), merchant.available ? `${merchant.name} закрывает торговлю.` : `${merchant.name} снова доступен.`) }}>{merchant.available ? 'Закрыть' : 'Открыть'}</button>
              </div>
            </article>)}
            {!state.merchants?.length && <div className="shop-admin-empty">В кампании ещё нет торговцев. Создайте первого для «{state.scene.location}».</div>}
          </div>
        </div>
        </>}
      </div>
    </section>
  )
}

export function ToggleRow({ icon, title, description, value, onChange }: { icon: React.ReactNode; title: string; description: string; value: boolean; onChange: () => void }) {
  return <button className="setting-row" onClick={onChange} aria-pressed={value}><span className="setting-icon">{icon}</span><span><b>{title}</b><small>{description}</small></span><i className={value ? 'on' : ''}><u /></i></button>
}

export function SettingsView({ section, onSection, textControls, health, campaignAi, currentRulesetId, campaignAiBusy, campaignAiError, uiScale, autoAttackRoll, scenicBackdrop, boardLighting, combatAnimations, atmosphereSettings, audioPlaceLabel, onAudioSettingsChange, onPreviewMusic, onPreviewEffects, notificationPermission, voiceMode, voices, actionHintsEnabled, onCampaignAiChange, onCampaignRulesetChange, onCampaignHouseRuleChange, onUiScaleChange, onAutoAttackRollChange, onScenicBackdropChange, onBoardLightingChange, onCombatAnimationsChange, onRequestNotifications, onVoiceModeChange, onActionHintsEnabledChange }: {
  section: PreferenceSection
  onSection: (section: PreferenceSection) => void
  health: AiHealth | null
  campaignAi: CampaignAiSettingsResponse | null
  currentRulesetId?: string | null
  campaignAiBusy: boolean
  campaignAiError: string
  textControls: React.ReactNode
  uiScale: number
  autoAttackRoll: boolean
  scenicBackdrop: boolean
  boardLighting: boolean
  combatAnimations: boolean
  atmosphereSettings: AtmosphereSettings
  audioPlaceLabel: string
  onAudioSettingsChange: (patch: AudioMixPatch) => void
  onPreviewMusic: () => Promise<boolean>
  onPreviewEffects: () => Promise<boolean>
  notificationPermission: NotificationPermission | 'unsupported'
  voiceMode: NarrationVoiceMode
  voices: LocalVoice[]
  actionHintsEnabled: boolean
  onCampaignAiChange: (patch: Partial<CampaignAiSettings>) => void
  onCampaignRulesetChange: (rulesetId: RulesetProfileDescriptor['id']) => void
  onCampaignHouseRuleChange: (houseRuleId: string, enabled: boolean) => void
  onUiScaleChange: (value: number) => void
  onAutoAttackRollChange: (value: boolean) => void
  onScenicBackdropChange: (value: boolean) => void
  onBoardLightingChange: (value: boolean) => void
  onCombatAnimationsChange: (value: boolean) => void
  onRequestNotifications: () => void
  onVoiceModeChange: (value: NarrationVoiceMode) => void
  onActionHintsEnabledChange: (value: boolean) => void
}) {
  const [scaleInput, setScaleInput] = useState(String(uiScale))
  const page = useRef<HTMLElement>(null)
  useLayoutEffect(() => { if (page.current) page.current.scrollTop = 0 }, [section])

  useEffect(() => setScaleInput(String(uiScale)), [uiScale])

  const commitScaleInput = () => {
    const raw = scaleInput.replace('%', '').trim()
    const parsed = Number(raw)
    const value = raw && Number.isFinite(parsed) ? clampUiScale(parsed) : uiScale
    setScaleInput(String(value))
    if (value !== uiScale) onUiScaleChange(value)
  }

  const rulesetId = campaignAi?.ruleset.current.id ?? currentRulesetId ?? health?.rulesetId ?? 'srd_5_2_1'
  const availableRulesets = campaignAi?.ruleset.available ?? health?.installedRulesets ?? RULESET_FALLBACK
  const rulesetOptions = availableRulesets.some((profile) => profile.id === rulesetId)
    ? availableRulesets
    : [...availableRulesets, ...RULESET_FALLBACK.filter((profile) => profile.id === rulesetId)]
  const currentRuleset = campaignAi?.ruleset.current ?? rulesetOptions.find((profile) => profile.id === rulesetId)
  const selectedModelId = campaignAi?.settings.model ?? health?.model ?? ''
  // Старый сервер присылает только ID моделей — тогда показываем их как есть.
  const modelOptions: CampaignAiModelOption[] = campaignAi?.modelOptions
    ?? (campaignAi?.availableModels ?? [health?.model].filter((value): value is string => Boolean(value)))
      .map((id) => ({ id, label: id, description: '', reasoningLevels: ['auto'], recommended: false }))
  const selectedModelOption = modelOptions.find((option) => option.id === selectedModelId)
  const allReasoningLevels = campaignAi?.reasoningLevels ?? REASONING_LEVEL_FALLBACK
  const reasoningOptions = allReasoningLevels.filter((level) => (selectedModelOption?.reasoningLevels ?? ['auto']).includes(level.id))
  const selectedReasoning = allReasoningLevels.find((level) => level.id === (campaignAi?.settings.reasoningLevel ?? 'auto'))


  return (
    <section ref={page} className="section-page settings-page campaign-settings-page preferences-page" aria-label="Настройки">
      <div className="preferences-shell">
        <PreferenceNavigation section={section} onSelect={onSection} />
        <div className="preferences-work" data-section={section} hidden={section !== 'interface' && section !== 'narrator'}>
          {textControls}
        <div className="preferences-fields ai-card" hidden={section !== 'narrator'}>
          <div className="settings-card-title"><BrainCircuit size={20} /><b>Рассказчик</b><em className={health?.configured ? 'connected' : ''}>{health?.configured ? <Wifi size={14} /> : <WifiOff size={14} />}{health?.configured ? 'Подключён' : 'Недоступен'}</em></div>
          {!campaignAi?.canManage && campaignAi && <p className="secure-note"><Lock size={14} />Менять настройки рассказчика может владелец кампании или администратор.</p>}
          {campaignAiError && <p className="admin-error" role="alert">{campaignAiError}</p>}
          <label className="ui-scale-setting ruleset-setting">
            <span><b>Правила кампании</b><small>{campaignAi?.ruleset.locked ? 'Редакция зафиксирована после первого игрового события' : 'До первого игрового события владелец может изменить редакцию'}</small></span>
            <select
              value={rulesetId}
              disabled={!campaignAi?.ruleset.canChange || campaignAiBusy}
              onChange={(event) => onCampaignRulesetChange(event.currentTarget.value as RulesetProfileDescriptor['id'])}
              aria-label="Правила кампании"
            >
              {rulesetOptions.map((profile) => <option key={profile.id} value={profile.id}>{profile.label} · {profile.mechanicsStatus === 'partial' ? 'частичное покрытие' : profile.mechanicsStatus}</option>)}
            </select>
            {currentRuleset?.availability === 'preview' && <small className="secure-note"><Shield size={13} />Редакция 2014 в работе: часть механик пока не поддерживается. Сменить редакцию можно только до первого хода.</small>}
          </label>
          <details className="preferences-scale">
          <summary>Модель и рассуждения <output>{selectedModelOption?.label ?? selectedModelId}</output></summary>
          <label className="ui-scale-setting">
            <span><b>Модель для группы</b><small>{selectedModelOption?.description || 'Выбранная модель применяется к новым ответам этой кампании'}</small></span>
            <select
              value={selectedModelId}
              disabled={!campaignAi?.canManage || campaignAiBusy}
              onChange={(event) => {
                const nextModel = event.currentTarget.value
                const nextOption = modelOptions.find((option) => option.id === nextModel)
                const level = campaignAi?.settings.reasoningLevel ?? 'auto'
                // Уровень, который новая модель не принимает, сбрасывается на «Авто»
                // вместе со сменой модели, а не ломает сохранение.
                onCampaignAiChange({ model: nextModel, reasoningLevel: nextOption?.reasoningLevels.includes(level) ? level : 'auto' })
              }}
              aria-label="Модель ИИ для группы"
            >
              {modelOptions.map((option) => <option key={option.id} value={option.id}>{option.label}{option.recommended ? ' · рекомендуется' : ''}</option>)}
            </select>
          </label>
          <label className="ui-scale-setting">
            <span><b>Рассуждения модели</b><small>{selectedReasoning ? `${selectedReasoning.label} — ${selectedReasoning.description}` : 'Сколько модель думает перед ответом'}</small></span>
            <select
              value={campaignAi?.settings.reasoningLevel ?? 'auto'}
              disabled={!campaignAi?.canManage || campaignAiBusy || reasoningOptions.length < 2}
              onChange={(event) => onCampaignAiChange({ reasoningLevel: event.currentTarget.value as ReasoningLevelId })}
              aria-label="Уровень рассуждений модели"
            >
              {reasoningOptions.map((level) => <option key={level.id} value={level.id}>{level.label}</option>)}
            </select>
            {reasoningOptions.length < 2 && campaignAi && <small className="secure-note">У этой модели один проверенный профиль рассуждений.</small>}
          </label>
          </details>
          <label className="ui-scale-setting">
            <span><b>Стиль рассказчика</b><small>Меняется со следующей реплики. Записи в хронике останутся прежними.</small></span>
            <select
              value={campaignAi?.settings.narratorStyle ?? 'neutral'}
              disabled={!campaignAi?.canManage || campaignAiBusy}
              onChange={(event) => onCampaignAiChange({ narratorStyle: event.currentTarget.value as CampaignAiSettings['narratorStyle'] })}
              aria-label="Стиль рассказчика"
            >
              {(campaignAi?.narratorStyles ?? [{ id: 'neutral' as const, label: 'Нейтральный' }]).map((style) => <option key={style.id} value={style.id}>{style.label}</option>)}
            </select>
          </label>
          <label className="ui-scale-setting">
            <span><b>Режим импровизации</b><small>Насколько сильно Режиссёр перестраивает историю под незапланированные действия отряда</small></span>
            <select
              value={campaignAi?.settings.improvMode ?? 'story'}
              disabled={!campaignAi?.canManage || campaignAiBusy}
              onChange={(event) => onCampaignAiChange({ improvMode: event.currentTarget.value as CampaignAiSettings['improvMode'] })}
              aria-label="Режим импровизации кампании"
            >
              {(campaignAi?.improvModes ?? IMPROV_MODE_FALLBACK).map((improv) => <option key={improv.id} value={improv.id}>{improv.label} — {improv.description}</option>)}
            </select>
            {campaignAi && (
              <small className="architect-usage-note">
                Локаций сегодня: {campaignAi.architectGenerationsToday}
                {campaignAi.architectGenerationsToday >= campaignAi.architectAlertThreshold
                  ? ' — расход токенов выше обычного. Ограничения нет.'
                  : ''}
              </small>
            )}
          </label>
          {/* Домашние правила — отступления от редакции, видимые столу. Их
              итог пишется событиями в момент команды, поэтому переключение не
              меняет уже сыгранного; посреди боя сервер его отклонит. */}
          {!!campaignAi?.ruleset.houseRules?.length && <fieldset className="preferences-house" disabled={!campaignAi.canManage || campaignAiBusy}>
          <legend>Домашние правила</legend>
          {campaignAi.ruleset.houseRules.map((rule) => <ToggleRow
            key={rule.id}
            icon={<Swords size={17} />}
            title={`Домашнее правило: ${rule.label}`}
            description={rule.description}
            value={rule.enabled}
            onChange={() => { if (campaignAi?.canManage && !campaignAiBusy) onCampaignHouseRuleChange(rule.id, !rule.enabled) }}
          />)}
          </fieldset>}
          <details className="settings-diagnostics"><summary><ShieldCheck size={15} />Диагностика подключения <ChevronDown size={14} /></summary>
            <div className="provider-info"><span>ПРОВАЙДЕР<strong>{health?.provider ?? 'RouterAI'}</strong></span><span>МОДЕЛЬ<strong>{health?.model ?? 'Проверка подключения…'}</strong></span><span>МЕХАНИКА<strong>Единый серверный движок</strong></span><span>RULESET<strong>{currentRuleset?.label ?? health?.rulesetId ?? 'не выбран'}</strong></span></div>
            <div className="tools-list"><small>ДОСТУПНЫЕ ИНСТРУМЕНТЫ</small><div>{(health?.tools ?? ['roll_check', 'reveal_area', 'update_objective', 'spawn_entity', 'grant_item']).map((tool) => <span key={tool}><Check size={11} />{tool}</span>)}</div></div>
            <p className="secure-note"><Shield size={14} />Секреты остаются на сервере и не передаются в браузер.</p>
          </details>
        </div>
        <div className="preferences-fields preferences-local" hidden={section !== 'interface'}>
          <details className="preferences-scale">
          <summary>Масштаб интерфейса <output>{uiScale}%</output></summary>
          <div className="ui-scale-setting">
            <span><b>Общий размер</b><small>Меняет текст, значки и панели вместе.</small></span>
            <div className="ui-scale-value">
              <input value={scaleInput} inputMode="numeric" aria-label="Масштаб интерфейса в процентах" onChange={(event) => setScaleInput(event.currentTarget.value)} onBlur={commitScaleInput} onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur() }} />
              <span>%</span>
            </div>
            <input className="ui-scale-range" type="range" min={UI_SCALE_MIN} max={UI_SCALE_MAX} step="5" value={uiScale} onInput={(event) => onUiScaleChange(Number(event.currentTarget.value))} aria-label="Размер текста и иконок" />
            <button type="button" className="game-action is-compact" onClick={() => onUiScaleChange(UI_SCALE_DEFAULT)}
              aria-label="Вернуть стандартный масштаб интерфейса">Вернуть {UI_SCALE_DEFAULT}%</button>
            <span className="ui-scale-marks"><i>{UI_SCALE_MIN}%</i><i>100%</i><i>125%</i><i>{UI_SCALE_MAX}%</i></span>
          </div>
          </details>
          <ToggleRow icon={<Sparkles size={17} />} title="Подсказки вне боя" description="Доступные действия над хроникой." value={actionHintsEnabled} onChange={() => onActionHintsEnabledChange(!actionHintsEnabled)} />
          <ToggleRow icon={<Globe2 size={17} />} title="Фон локации" description="Иллюстрация текущего места." value={scenicBackdrop} onChange={() => onScenicBackdropChange(!scenicBackdrop)} />
          {/* Свет доски — только картинка. Формулировка обещает ровно это: туман
              войны и правила видимости считает сервер, и тумблер их не трогает.
              Иначе игрок решил бы, что выключил себе темноту в подземелье. */}
          <ToggleRow icon={<Flame size={17} />} title="Освещение и тени доски" description="Свет от огня и тени. Видимость и туман войны не меняются." value={boardLighting} onChange={() => onBoardLightingChange(!boardLighting)} />
        </div>
        </div>
        {section === 'graphics' && <div className="preferences-graphics">
          <WorldGraphicsSettings compare />
        </div>}
        {section === 'audio' && <div className="preferences-audio">
          <AudioPreferences voices={voices} settings={atmosphereSettings} placeLabel={audioPlaceLabel} onChange={onAudioSettingsChange} onPreviewMusic={onPreviewMusic} onPreviewEffects={onPreviewEffects} />
          {voices.length > 0 && (
            <label className="ui-scale-setting">
              <span><b>Озвучка рассказчика</b><small>Когда читать новые сообщения хроники</small></span>
              <select value={voiceMode} onChange={(event) => onVoiceModeChange(event.currentTarget.value as NarrationVoiceMode)} aria-label="Озвучка рассказчика">
                <option value="off">Выключена</option>
                <option value="button">Кнопкой у сообщения</option>
                <option value="auto">Автоматически</option>
              </select>
            </label>
          )}
            <button
              className={`notification-permission game-action ${notificationPermission}`}
              disabled={notificationPermission === 'unsupported' || notificationPermission === 'denied'}
              onClick={onRequestNotifications}
            >
              {notificationPermission === 'granted' ? <Bell size={17} /> : <BellOff size={17} />}
              <span>
                <b>Системный сигнал своего хода</b>
                <small>{notificationPermission === 'granted'
                  ? 'Разрешён; при свёрнутой вкладке появится уведомление'
                  : notificationPermission === 'denied'
                    ? 'Запрещён в браузере; заголовок и звук продолжат работать'
                    : notificationPermission === 'unsupported'
                      ? 'Браузер не поддерживает Notification API; заголовок и звук продолжат работать'
                      : 'Нажмите, чтобы запросить разрешение браузера'}</small>
              </span>
            </button>
        </div>}
        <div hidden={section !== 'controls'}>
          <ShortcutGuide />
        </div>
        <div hidden={section !== 'play'} className="preferences-fields preferences-play">
          <div className="settings-card-title"><SlidersHorizontal size={20} /><b>За игровым столом</b></div>
          <ToggleRow icon={<Dices size={17} />} title="Автобросок кубика" description="Выключено — игра предлагает бросок: проверки ждут вашего d20, атака по клику требует подтверждения. Включено — сервер бросает сразу" value={autoAttackRoll} onChange={() => onAutoAttackRollChange(!autoAttackRoll)} />
          <ToggleRow icon={<Swords size={17} />} title="Боевые анимации" description="Движение, удары и состояния проигрываются поверх доски; клик пропускает текущую очередь" value={combatAnimations} onChange={() => onCombatAnimationsChange(!combatAnimations)} />
        </div>
        <div hidden={section !== 'palette'}>
          <PaletteSettingsCard serverWidthKey={SERVER_WIDTH_KEY} />
        </div>
      </div>
    </section>
  )
}

