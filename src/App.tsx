import { AdviceInbox } from './DialogueAdvice'
import { WitnessDialogue } from './WitnessDialogue'
import { labRoomCode, showTitleMenu } from './entry-route'
import { TitleMenu } from './TitleMenu'
import { TitleInvitation } from './TitleInvitation'
import {worldCampActive} from './open-world-combat'
import { hudMeasurements } from './world-combat-measures'
import { OpenWorldParty } from './OpenWorldParty'
import { acceptsFieldKey, fieldSection } from './world-shortcuts'
import { roadAtlasAvailable, venueNames, worldAvailable, worldJustice, worldMapMode, worldVote } from './open-world-party'
import { GuardInquiryPanel } from './GuardInquiryPanel'
import { startTransition, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  BookOpen, ChevronDown, Copy, Crown,
  Dices, Flame, Footprints, History, Menu,
  Pause, Play, Plus, RotateCcw,
  ScrollText, Settings, Shield, Sparkles, Swords, Users, X,
  Check, WifiOff,
  Heart, HeartCrack,
  LockKeyhole, LockOpen, LogOut, ShieldCheck, RefreshCw,
  Skull, Globe2, ShieldAlert,
  Map as MapIcon,
} from 'lucide-react'
import type { Account, AiHealth, BattleEvent, CampaignAiSettings, CampaignAiSettingsResponse, CharacterCreationCatalog, CombatReactionWindow, GameMechanics, GameState, PendingCheck, Player } from './types'
import { getAiHealth, getCharacterCreationCatalog } from './ai-client'
import { inviteLink, isLocalHost, isLoopback, publicOriginFrom } from './invite-link'
import {
  ErrorToasts, HeroFaceInitials, UI_SCALE_DEFAULT, UI_SCALE_MAX, UI_SCALE_MIN,
  REPUTATION_TIER_LABELS, damageTypeLabel,
  hasHeroPortrait, heroFaceMode, heroFaceStyle, useDialogEscape,
  ABILITY_LABELS, SKILL_LABELS, hudWeaponHint,
} from './app-shared'
import { FateDialog } from './FateDialog'
import { CrownHearing, DefeatNotice } from './CrownHearing'
import { GameHeroPortrait } from './GameHeroPortrait'
import { ActionRefusal, useActionAnchor, useRefusalPlacement } from './ActionRefusal'
import { combatTurnActive, currentTurnActorId, currentTurnActorIds } from './game-session-state.mjs'
import { notebookKey } from './journal-workspace'
import { AdminView, CampaignModal, ChatPanel, JournalView, SettingsView } from './AppViews'
import { ThrowConsent } from './ThrowConsent'
import { CombatTurnClock, DungeonMap, heroStatusFor, heroStatusSummary, type HeroStatus } from './DungeonMap'
import { TileTooltip, useBoardFrame, useTileTooltip } from './hud-parts'
import { ConditionMark, PartyQuestHud } from './dungeon-map-parts'
import { lazyScreen } from './lazy-screen'
import { usesServerCatalog } from './hero-combat-catalog'
import { TableTextControls } from './TableTextControls'
import { TEXT_SCALE_DEFAULT, loadTableTextScale, saveTableTextScale, type TableTextZone } from './table-text-scale'
import { resetCustomImage, uploadCustomImage, type CustomImageTarget } from './custom-images'
import { astohanPilotBuildCatalog, astohanPilotTargetLevel } from './astohan-pilot-builds'
import { DiceTray } from './DiceTray'
import { DiceRollScene, type DiceRollResult } from './DiceRollScene'
import { useGameSession, type CommandOutcome, type ConnectionState } from './useGameSession'
import { awaitsDecisionContinuation, continuesOnwardRoute, isAdventureContinuation, isDirectorPartyDecision, isEncounterRequest } from './director-continuation.mjs'
import { atmosphereScreenAttenuation, atmosphereScreenFor } from './atmosphere-screen.mjs'
import { createScreenMusic, type ScreenMusicPlayer } from './screen-music'
import { createCombatAudio, type CombatAudio } from './combat-audio'
import { useAstohanPrologue } from './AstohanPrologue'
import { TableLobby, TableRequests } from './GameTable'
import { readiedStatus } from './ready-action'
import { AudioMixControls, AudioMixerIntro, type AudioMixPatch } from './AudioMixer'
import { actionAudioKeyForElement, turnStartAudioKey } from './action-audio'
import { normalizeVoiceMode, shouldAutoSpeak, type NarrationVoiceMode } from './narration-tts.mjs'
import { canReadInChronicle, cancelNarration, chosenVoice, hasPausedVoice, observeVoices, useVoicePlayback, type LocalVoice } from './narration-speech'
import { reactionSlotChoices } from './tactical-ui'
import { MapImportModal } from './MapImportModal'
import { usePouches } from './InventoryPouches'
import { SaleMarksProvider } from './SaleMarksProvider'
import { MerchantScreen } from './MerchantView'
import { merchantVisit } from './merchant-conversation'
import { CombatIcon } from './CombatIcon'
import { RibbonGlyph } from './RibbonGlyph'
import { dieMesh, drawDie } from './dice-geometry'
import './action-moments.css'
import {
  systemPrefersReducedMotion,
} from './spell-effects'
import { PartyPage } from './PartyPage'
import { MobileTabBar, type MobilePane } from './MobileTabBar'
import { LeaveLocationPicker, SceneTransitionBanner, sceneTransitionNotice, type SceneTransitionNotice } from './SceneTransitionOverlay'
import { heroExperience } from './hero-experience'
import './hero-hud.css'
import './turn-ribbon.css'
import './item-rarity.css'
import { combatBeatsView } from './CombatBeats'
import { useCombatChronicleLinks } from './useCombatChronicle'
import { shouldAutoOpenCampaignModal } from './desktop-ui.mjs'
import { resolveSceneTheme, sceneIllustrationForTheme, type SceneArt } from './scene-art'
import {
  ATMOSPHERE_MOOD_LABELS,
  createAtmosphereAudio,
  loadAtmosphereSettings,
  normalizeAtmosphereMood,
  normalizeAtmosphereSettings,
  saveAtmosphereSettings,
  shouldShowAudioMixerIntro,
  type AtmosphereAudio,
} from './atmosphere-audio'
import {
  confirmedLevelUps,
  playerRoleLabel,
  narratorAvailabilityMessage,
  levelUpSeenKey,
  type ConfirmedLevelUp,
} from './player-experience'

const CharacterCreationWizard = lazyScreen(() => import('./CharacterCreationWizard').then(module => module.CharacterCreationWizard))
const CharacterEditor = lazyScreen(() => import('./InventoryViews').then(module => module.CharacterEditor))
const InventoryView = lazyScreen(() => import('./InventoryViews').then(module => module.InventoryView))
const CombatLabView = lazyScreen(() => import('./CombatLabView').then(module => module.CombatLabView))
const WorldMapView = lazyScreen(() => import('./WorldMapView').then(module => module.WorldMapView))

/** Пустой журнал боя одной ссылкой: иначе `?? []` давал бы новый массив на каждый рендер. */
const NO_BATTLE_LOG: BattleEvent[] = []

// Торговли здесь нет намеренно: она открывается модальным окном поверх комнаты,
// а не отдельным разделом. Второго пути к ней быть не должно.
type View = 'room' | 'world-map' | 'tasks' | 'journal' | 'events' | 'characters' | 'inventory' | 'settings' | 'admin' | 'combat-lab'

/** Слава приходит с сервера ступенями, а не числом: показываем то же словом. */
const UI_SCALE_KEY = 'skazanie-ui-scale-v3'
const SCENIC_BACKDROP_KEY = 'skazanie-scenic-backdrop-v1'
// Свет и тени доски — настройка устройства, как и фон локации: за одним столом
// у кого-то экран поярче, у кого-то потемнее, и общий выбор навязывать нечем.
const BOARD_LIGHTING_KEY = 'skazanie-board-lighting-v1'
const COMBAT_ANIMATIONS_KEY = 'skazanie-combat-animations-v1'
// Озвучка — настройка устройства, а не кампании: за одним столом кто-то слушает,
// кто-то читает, и навязывать общий выбор нельзя.
const NARRATION_VOICE_KEY = 'skazanie-narration-voice-v1'
// Подсказки новичкам — тоже настройка устройства: опытный игрок выключает их
// себе, не забирая у соседа.
const ACTION_HINTS_KEY = 'skazanie-action-hints-v1'
const PUBLIC_ORIGIN_KEY = 'skazanie-public-origin-v1'
const DEFAULT_DOCUMENT_TITLE = 'Сказание'

function loadUiScale() {
  const saved = Number(window.localStorage.getItem(UI_SCALE_KEY))
  return Number.isFinite(saved) && saved >= UI_SCALE_MIN && saved <= UI_SCALE_MAX ? saved : UI_SCALE_DEFAULT
}


function loadScenicBackdrop() {
  return window.localStorage.getItem(SCENIC_BACKDROP_KEY) !== 'false'
}

/** Свет доски включён, пока его не выключили: умолчание — прежняя картинка. */
function loadBoardLighting() {
  return window.localStorage.getItem(BOARD_LIGHTING_KEY) !== 'false'
}

// Ставки приходят серверными ключами: показывать игроку `athletics · medium`
// нельзя, а переводить их на сервере значит смешивать механику с подачей.
function PlayerCard({ player, selected, turn, accessible, typing, deathSaves, status, onClick }: { player: Player; selected: boolean; turn: boolean; accessible: boolean; typing: boolean; deathSaves?: { successes: number; failures: number; stable: boolean }; status?: HeroStatus; onClick: () => void }) {
  // Герой на 0 ОЗ выглядел точно как здоровый: движок помечал его `unconscious`
  // и вёл спасброски от смерти, а в списке отряда об этом не было ни слова.
  const downed = player.hp <= 0
  const dead = status?.conditions.some((condition) => condition.id === 'dead') ?? false
  const downedLabel = dead ? 'Погиб' : deathSaves?.stable ? 'Стабилизирован' : 'Без сознания'
  return (
    <button className={`player-card ${selected ? 'active' : ''} ${accessible ? '' : 'locked'} ${downed ? 'downed' : ''}`} onClick={onClick} disabled={!accessible} title={accessible ? `${player.character}: ${player.online ? 'в сети' : 'не в сети'}${typing ? ', формулирует намерение' : ''}` : `${player.character}: этот герой закреплён за другим игроком`}>
      <GameHeroPortrait as="div" player={player} className="avatar portrait-avatar" style={{ '--avatar': player.color } as React.CSSProperties}>
        {/* Портрет карточкой, как в макете стола: урон заливает его снизу, ОЗ —
            числом на нижней кромке. Вне стола эти слои скрыты стилями. */}
        <i className="portrait-damage" aria-hidden="true" style={{ height: `${Math.round((1 - Math.max(0, Math.min(1, player.hp / Math.max(1, player.maxHp)))) * 100)}%` }} />
        <b className="portrait-hp" aria-hidden="true">{Math.max(0, player.hp)}/{player.maxHp}{status && status.temporaryHp > 0 ? ` +${status.temporaryHp}` : ''}</b>
        <span className={`presence ${player.online ? 'online' : ''}`} aria-label={player.online ? 'В сети' : 'Не в сети'} />
      </GameHeroPortrait>
      <div className="player-meta">
        <div className="player-name-row"><strong>{player.character}</strong>{turn && <Crown size={12} />}{!accessible && <LockKeyhole size={11} />}</div>
        <span>{playerRoleLabel(player)}{typing ? ' · печатает…' : ''}</span>
        {/* Временные хиты — голубой хвост поверх полосы и «+N» в числе: они
            уходят первыми и не лечатся, поэтому цвет свой, а не продолжение
            красного. Точки под полосой — состояния и концентрация словами в
            подсказке: у соратника их достаточно заметить, решения по словам
            принимает только владелец героя в своей полоске жизни. */}
        <div className="hp-line"><i style={{ width: `${Math.max(0, player.hp) / Math.max(1, player.maxHp) * 100}%` }} />{status && status.temporaryHp > 0 && <i className="temp" style={{ left: `${Math.min(100, Math.max(0, player.hp) / Math.max(1, player.maxHp) * 100)}%`, width: `${Math.min(100, status.temporaryHp / Math.max(1, player.maxHp) * 100)}%` }} />}<small>{player.hp}/{player.maxHp}{status && status.temporaryHp > 0 && <em>+{status.temporaryHp}</em>} ОЗ</small></div>
        {status && (status.concentration || status.conditions.length > 0) && <div className="player-status-dots" title={heroStatusSummary(status)} aria-label={heroStatusSummary(status)}>
          {status.concentration && <span className="party-condition concentration"><ConditionMark id="concentration" label="Концентрация" /></span>}
          {status.conditions.map((condition) => <span key={condition.instanceKey} className={`party-condition ${condition.status === 'marker' ? 'marker' : 'condition'}`}><ConditionMark id={condition.id} label={condition.statusLabel} /></span>)}
        </div>}
        {downed && <div className="downed-line" title={deathSaves ? `Спасброски от смерти: ${deathSaves.successes} успеха, ${deathSaves.failures} провала` : undefined}>
          <HeartCrack size={11} /><span>{downedLabel}</span>
          {deathSaves && !deathSaves.stable && !dead && <em>{deathSaves.successes}✓ · {deathSaves.failures}✕</em>}
        </div>}
      </div>
      {/* Щит и число — один блок. Раньше число висело абсолютом от края карточки,
          а щит стоял в колонке сетки: их центры совпадали только на одном
          сочетании шрифта и размера иконки и разъезжались при любом другом. */}
      <span className="armor-badge"><Shield className="armor-icon" size={15} /><b className="armor-value">{player.armor}</b></span>
    </button>
  )
}

type SidebarLifecycleAction = 'pause' | 'resume' | 'complete' | 'chain_arcs' | 'conclude_after_arc'
type SidebarPacing = { phase: string; label: string; tension: number; title: string }
type SidebarProgression = { milestonesSinceLevel: number; milestonesPerLevel: number; levelUpAvailable: boolean }
type SidebarReputation = { label: string; known: boolean }

/** Верхнее меню. На телефоне те же разделы открываются по кнопке. */
function Sidebar({
  isAdmin, collapsed, onCollapse, view, onNavigate, showWorldMap,
  canManageLifecycle, lifecycleStatus, lifecycleBusy, onChangeLifecycle,
  masterMenuOpen, masterMenuRef, campaignControlBusy, arcChainEnabled, persistentCampaign, onToggleMasterMenu,
  onRunCampaignControl, onImportMap, accountName, activeHeroName, onLogout, onOpenCampaigns,
}: {
  showWorldMap: boolean
  isAdmin: boolean; collapsed: boolean; onCollapse: (collapsed: boolean) => void; view: View; onNavigate: (view: View) => void
  canManageLifecycle: boolean; lifecycleStatus: string; lifecycleBusy: boolean; onChangeLifecycle: (action: SidebarLifecycleAction) => void
  masterMenuOpen: boolean; masterMenuRef: React.RefObject<HTMLDivElement | null>
  campaignControlBusy: boolean; arcChainEnabled: boolean; persistentCampaign: boolean; onToggleMasterMenu: () => void
  onRunCampaignControl: (action: 'rewind_turn' | 'replay_scene') => void
  onImportMap: () => void
  accountName: string; activeHeroName: string; onLogout: () => void; onOpenCampaigns: () => void
}) {
  const menuRef = useRef<HTMLElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (collapsed) return
    const dismiss = (event: Event) => {
      if (event.target instanceof Node && !menuRef.current?.contains(event.target)) onCollapse(true)
    }
    const desktop = window.matchMedia('(min-width: 761px)')
    const close = () => onCollapse(true)
    document.addEventListener('pointerdown', dismiss)
    document.addEventListener('focusin', dismiss)
    desktop.addEventListener('change', close)
    return () => {
      document.removeEventListener('pointerdown', dismiss)
      document.removeEventListener('focusin', dismiss)
      desktop.removeEventListener('change', close)
    }
  }, [collapsed, onCollapse])
  const activeSection = view === 'journal' || view === 'events' ? 'tasks' : view
  const item = (target: View, label: string, title: string, icon: React.ReactNode) => <button
    type="button"
    className={`rail-item ${activeSection === target ? 'active' : ''}`}
    aria-current={activeSection === target ? 'page' : undefined}
    aria-label={title}
    title={title}
    onClick={() => onNavigate(target)}
  >{icon}<span>{label}</span></button>
  return (
    <nav ref={menuRef} className={`app-rail ${collapsed ? 'collapsed' : ''}`} aria-label="Разделы"
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || collapsed || masterMenuOpen) return
        onCollapse(true)
        triggerRef.current?.focus()
      }}>
      <button type="button" className="rail-logo" onClick={() => { onCollapse(true); onOpenCampaigns() }} aria-haspopup="dialog">
        <span className="rail-logo-mark" aria-hidden="true"><Dices size={22} /></span>
        <span className="rail-logo-title"><span>Сказание</span><strong>Кампании <ChevronDown size={15} aria-hidden="true" /></strong></span>
      </button>
      <button ref={triggerRef} type="button" className="mobile-menu icon-button" onClick={() => onCollapse(!collapsed)}
        aria-label={collapsed ? 'Открыть меню' : 'Закрыть меню'} aria-controls="table-sections" aria-expanded={!collapsed}>
        {collapsed ? <Menu size={21} /> : <X size={21} />}
      </button>
      <div id="table-sections" className="rail-navs">
        <div className="rail-sections">
          {item('room', 'Игра', 'Игровая комната', <MapSymbol />)}
          {showWorldMap && item('world-map', 'Мир', 'Глобальная карта', <Globe2 size={22} strokeWidth={1.6} />)}
          {item('tasks', 'Задачи', 'Задачи', <ScrollText size={22} strokeWidth={1.6} />)}
          {item('characters', 'Отряд', 'Персонажи', <Users size={22} strokeWidth={1.6} />)}
          {item('inventory', 'Вещи', 'Инвентарь', <BackpackIcon />)}
        </div>
        {isAdmin && item('admin', 'Админ', 'Управление миром', <ShieldCheck size={22} strokeWidth={1.6} />)}
        {isAdmin && item('combat-lab', 'Автобой', 'Автобой, разбор и эффекты', <Swords size={22} strokeWidth={1.6} />)}
        {canManageLifecycle && ['active', 'paused'].includes(lifecycleStatus) && <div className="master-menu rail-master-menu" ref={masterMenuRef}>
          <button type="button" className={`rail-item master-menu-button ${masterMenuOpen ? 'open' : ''}`} aria-haspopup="menu" aria-expanded={masterMenuOpen} onClick={onToggleMasterMenu} title="Инструменты мастера"><Crown size={22} strokeWidth={1.6} /><span>Мастер</span></button>
          {masterMenuOpen && <div className="master-menu-list" role="menu" aria-label="Инструменты мастера">
            <small>Ход</small>
            {canManageLifecycle && ['active', 'paused'].includes(lifecycleStatus) && <button className="game-action is-compact" type="button" role="menuitem" onClick={() => { onToggleMasterMenu(); onRunCampaignControl('rewind_turn') }} disabled={campaignControlBusy || lifecycleBusy} title="Вернуть состояние к началу последней серверной команды"><RotateCcw size={15} />Откатить ход</button>}
            {canManageLifecycle && ['active', 'paused'].includes(lifecycleStatus) && <button className="game-action is-compact" type="button" role="menuitem" onClick={() => { onToggleMasterMenu(); onRunCampaignControl('replay_scene') }} disabled={campaignControlBusy || lifecycleBusy} title="Вернуть состояние к началу текущей сцены"><History size={15} />Переиграть сцену</button>}
            <small>Инструменты</small>
            <button className="game-action is-compact" type="button" role="menuitem" onClick={() => { onToggleMasterMenu(); onImportMap() }} disabled={lifecycleBusy} title="Образцы, импорт TaleSpire и изменение сцены"><MapIcon size={15} />Карты и изображения</button>
            <small>Кампания</small>
            {!persistentCampaign && (arcChainEnabled
              ? <button className="game-action is-compact" type="button" role="menuitem" onClick={() => { onToggleMasterMenu(); onChangeLifecycle('conclude_after_arc') }} disabled={lifecycleBusy} title="Развязка текущей арки закончит кампанию эпилогом">Закончить на этой арке</button>
              : <button className="game-action is-compact" type="button" role="menuitem" onClick={() => { onToggleMasterMenu(); onChangeLifecycle('chain_arcs') }} disabled={lifecycleBusy} title="Развязка арки откроет следующую теми же героями: снаряжение, слава и незакрытые нити переезжают">Играть дальше арками</button>)}
            <button type="button" role="menuitem" className="danger game-action is-danger is-compact" onClick={() => { onToggleMasterMenu(); if (window.confirm('Завершить кампанию и создать эпилог? Это действие необратимо.')) onChangeLifecycle('complete') }} disabled={lifecycleBusy}>Завершить кампанию</button>
          </div>}
        </div>}
        <button type="button" className="rail-item rail-account" onClick={onLogout} title={`${accountName} · ${activeHeroName}. Выйти из аккаунта`} aria-label={`Выйти из аккаунта ${accountName}`}><LogOut size={20} strokeWidth={1.6} /><span>Выйти</span></button>
      </div>
      {item('settings', 'Настройки', 'Настройки', <Settings size={22} strokeWidth={1.6} />)}
    </nav>
  )
}

/**
 * Отряд поверх поля, как в прототипе: портрет, имя и полоса ОЗ. Карточка
 * выбирает героя, от чьего имени действует игрок, — так же, как прежний
 * список в боковой панели.
 */
function PartyOverlay({ players, selectedPlayerId, turnPlayerId, accessibleHeroIds, typingActorIds, deathSavesByHero, statusByHero, onSelect }: {
  players: Player[]; selectedPlayerId: string; turnPlayerId: string; accessibleHeroIds: string[]; typingActorIds: string[]
  deathSavesByHero?: Record<string, { successes: number; failures: number; stable: boolean }>
  statusByHero?: Record<string, HeroStatus>
  onSelect: (id: string) => void
}) {
  const fallen = players.filter((player) => player.hp <= 0).length
  return <section className="party-overlay" aria-label={`Отряд: ${players.filter((player) => player.online).length} в сети${fallen ? `, ${fallen} пали` : ''}`}>
    {players.map((player) => <PlayerCard key={player.id} player={player} selected={player.id === selectedPlayerId} turn={player.id === turnPlayerId} accessible={accessibleHeroIds.includes(player.id)} typing={typingActorIds.includes(player.id)} deathSaves={deathSavesByHero?.[player.id]} status={statusByHero?.[player.id]} onClick={() => onSelect(player.id)} />)}
  </section>
}

/**
 * Правая часть шапки комнаты: режим сцены, темп и слава, кампания, связь,
 * пауза и приглашение. Раньше всё это жило в широкой боковой панели.
 */
function RoomHeaderBar({
  campaignName, partyName, sessionCode, connectionState, pacing, progression, reputationStanding,
  combatActive, round, canManageLifecycle, lifecycleStatus, lifecycleBusy, onChangeLifecycle, inviteEnabled, onInvite,
  onOpenCampaigns, onOpenLevelUp, location = '',
}: {
  campaignName: string; partyName: string; sessionCode: string; connectionState: ConnectionState
  /** Где отряд: строка статуса хроники начинается с места, как в макете. */
  location?: string
  pacing?: SidebarPacing | null; progression?: SidebarProgression | null; reputationStanding: SidebarReputation[]
  combatActive: boolean; round: number
  canManageLifecycle: boolean; lifecycleStatus: string; lifecycleBusy: boolean; onChangeLifecycle: (action: SidebarLifecycleAction) => void
  inviteEnabled: boolean; onInvite: () => void; onOpenCampaigns: () => void; onOpenLevelUp: () => void
}) {
  return <div className="room-header-bar">
    {location && <span className="room-place" title={location}>{location}</span>}
    {combatActive && <span className="header-chip mode fight"><Swords size={14} />Бой · раунд {round}</span>}
    {pacing && <span className={`header-chip director-status ${pacing.phase}`} title={pacing.title}><Sparkles size={13} />{pacing.label}<b>{pacing.tension}</b></span>}
    {progression && progression.milestonesSinceLevel > 0 && (progression.levelUpAvailable
      ? <button type="button" className="header-chip progression-status earned" onClick={onOpenLevelUp} title="Отряд заслужил уровень. Откройте лист героя, чтобы выбрать умения."><Sparkles size={13} />Уровень готов</button>
      : <span className="header-chip progression-status" title={`Вех до нового уровня: ${progression.milestonesSinceLevel} из ${progression.milestonesPerLevel}`}><Sparkles size={13} />Вехи<b>{progression.milestonesSinceLevel}/{progression.milestonesPerLevel}</b></span>)}
    {reputationStanding.length > 0 && <span className="header-chip reputation-status" title={reputationStanding.map((entry) => entry.label).join('; ')}><Shield size={13} />Слава<b>{reputationStanding.filter((entry) => entry.known).length || '—'}</b></span>}
    <span className="room-header-spacer" />
    <button type="button" className="header-campaign" onClick={onOpenCampaigns} title={`Кампания «${campaignName}», группа «${partyName}», комната ${sessionCode}. Переключить кампанию`}>
      <small>{partyName || 'Отряд'} · {sessionCode}</small><strong>{campaignName}</strong><ChevronDown size={14} />
    </button>
    <ConnectionIndicator status={connectionState} />
    {canManageLifecycle && lifecycleStatus === 'active' && <button type="button" className="header-icon" onClick={() => onChangeLifecycle('pause')} disabled={lifecycleBusy} title="Поставить кампанию на паузу" aria-label="Поставить кампанию на паузу"><Pause size={17} /></button>}
    {canManageLifecycle && lifecycleStatus === 'paused' && <button type="button" className="header-icon" onClick={() => onChangeLifecycle('resume')} disabled={lifecycleBusy} title="Продолжить кампанию" aria-label="Продолжить кампанию"><Play size={17} /></button>}
    {inviteEnabled && <button type="button" className="header-icon" onClick={onInvite} title="Пригласить игрока в комнату" aria-label="Пригласить игрока"><Users size={17} /></button>}
  </div>
}

function MapSymbol() {
  return <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="m3 6 6-3 6 3 6-3v15l-6 3-6-3-6 3V6Z"/><path d="M9 3v15M15 6v15"/></svg>
}

function BackpackIcon() {
  return <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M7 8V6a5 5 0 0 1 10 0v2M5 9h14l1 12H4L5 9Z"/><path d="M8 13h8v5H8z"/></svg>
}

function CampaignPausedNotice({ canManage, busy, onResume }: { canManage: boolean; busy: boolean; onResume: () => void }) {
  return <section className="campaign-paused-notice" role="status" aria-live="polite">
    <LockKeyhole size={24} />
    <span>
      <small>КАМПАНИЯ НА ПАУЗЕ</small>
      <strong>Игровые действия временно остановлены</strong>
      <p>{canManage ? 'Вы можете продолжить кампанию тем же серверным управлением жизненным циклом.' : 'Продолжить игру может владелец кампании.'}</p>
    </span>
    {canManage && <button className="game-action is-primary is-compact" type="button" disabled={busy} onClick={onResume}><LockOpen size={15} />Продолжить</button>}
  </section>
}

function LevelUpScreen({ levelUp, canOpenSheet, onOpenSheet, onClose }: {
  levelUp: ConfirmedLevelUp
  canOpenSheet: boolean
  onOpenSheet: () => void
  onClose: () => void
}) {
  return <div className="level-up-backdrop" role="dialog" aria-modal="true" aria-labelledby="level-up-title">
    <section className="level-up-screen">
      <div className="level-up-rays" aria-hidden="true" />
      <Crown size={52} aria-hidden="true" />
      <small>Подтверждено сервером</small>
      <h1 id="level-up-title">Новый уровень!</h1>
      <p><strong>{levelUp.character}</strong> теперь {levelUp.level}-го уровня.</p>
      <div>
        {canOpenSheet && <button className="game-action is-primary" type="button" onClick={onOpenSheet}><Sparkles size={16} />Открыть лист героя</button>}
        <button type="button" className="quiet game-action" onClick={onClose}>{canOpenSheet ? 'Позже' : 'Продолжить'}</button>
      </div>
    </section>
  </div>
}


function SceneHeader({ title, location, illustration, illustrationKey, locationArtUrl, scenicBackdrop, wantedSigns, worldEntry }: {
  worldEntry?: React.ReactNode
  title: string
  location: string
  illustration: SceneArt
  illustrationKey: string
  /**
   * Иллюстрация текущей локации, подготовленная заранее. Пустая строка —
   * локации без id: спрашивать сервер не о чем.
   */
  locationArtUrl: string
  scenicBackdrop: boolean
  /**
   * Приметы розыска: что мир показывает отряду вместо цифры. Строки приходят
   * готовыми из проекции (`server/law-and-order.mjs`) и растут со ступенью —
   * своей таблицы у клиента нет, потому что самой ступени он не знает.
   */
  wantedSigns: string[]
}) {
  // Готовой картинки у локации может и не быть — это норма, а не ошибка.
  // Поэтому изображение грузится незаметно и проявляется только после
  // `onLoad`: пока его нет, шапка выглядит ровно как раньше.
  const [cachedLocationArt, setCachedLocationArt] = useState('')
  const [loadedLocationArt, setLoadedLocationArt] = useState('')
  useEffect(() => {
    if (!scenicBackdrop || !locationArtUrl) return
    const controller = new AbortController()
    void fetch(`${locationArtUrl}?availability=1`, { cache: 'no-store', signal: controller.signal })
      .then(async response => response.ok ? await response.json() as { available: boolean } : null)
      .then(result => {
        if (!controller.signal.aborted) setCachedLocationArt(result?.available ? locationArtUrl : '')
      })
      .catch(error => {
        if (!controller.signal.aborted) console.warn('Не удалось проверить иллюстрацию локации:', error)
      })
    return () => controller.abort()
  }, [locationArtUrl, scenicBackdrop])
  const sceneName = title.replace(/^Глава\s+\d+\s*[·:–—-]\s*/iu, '').trim() || location
  return (
    <div className={`scene-header ${scenicBackdrop ? 'has-illustration' : ''}`}>
      {scenicBackdrop && <span key={`${illustrationKey}:${illustration.id}`} className="scene-illustration" aria-hidden="true">
        <img src={illustration.url} alt="" decoding="async" />
        {/* Иллюстрация самого места ложится поверх библиотечной подложки в тот
            же кадр: рамка и затемнение у них общие — шапка остаётся одной
            карточкой, а не обрастает вторым блоком. */}
        {locationArtUrl && cachedLocationArt === locationArtUrl && <img
          className={`scene-location-art ${loadedLocationArt === locationArtUrl ? 'ready' : ''}`}
          src={locationArtUrl}
          alt=""
          decoding="async"
          onLoad={() => setLoadedLocationArt(locationArtUrl)}
          onError={() => setLoadedLocationArt('')}
        />}
      </span>}
      <div className="scene-title"><h1>{sceneName}</h1></div>
      {worldEntry}
      {/* Розыск игрок видит миром, а не индикатором: в шапке стоит одна примета,
          остальные — в подсказке. Цифры ступени в проекции нет, и выводить её
          из числа строк клиенту нечем и незачем. */}
      {wantedSigns.length > 0 && <div className="scene-wanted" role="note" aria-label="Приметы розыска" title={wantedSigns.join('\n')}><ShieldAlert size={13} /><span>{wantedSigns[0]}</span></div>}
    </div>
  )
}

function ProposalQuestion({ busy, answer, onAsk }: { busy: boolean; answer: string; onAsk: (text: string) => Promise<CommandOutcome> }) {
  const [question, setQuestion] = useState('')
  const [error, setError] = useState('')
  return <form className="proposal-dialogue" onSubmit={async (event) => {
    event.preventDefault()
    if (busy || !question.trim()) return
    setError('')
    const outcome = await onAsk(question.trim())
    if (outcome.ok) setQuestion('')
    else setError(outcome.error)
  }}>
    <label>Уточнить перед действием<input value={question} onChange={(event) => setQuestion(event.target.value)} disabled={busy} placeholder="Например: что произойдёт при неудаче?" /></label>
    <button className="game-action is-primary is-compact" type="submit" disabled={busy || !question.trim()}>Спросить ведущего</button>
    {(error || answer) && <p role="status">{error || answer}</p>}
  </form>
}

function DiceCheckCard({ check, onRoll, onCancel, busy = false, children }: { check: PendingCheck; onRoll: () => void; onCancel: () => void; busy?: boolean; children?: React.ReactNode }) {
  const rolling = check.status === 'rolling'
  const resolving = check.status === 'resolving'
  // До ответа сервера карточка не показывает выдуманное число: результат
  // принадлежит только `check.result`, а промежуточное вращение живёт в сцене.
  const die = useRef<HTMLCanvasElement>(null)
  const shownValue = check.result?.value
  const needed = check.difficulty - check.modifier
  useEffect(() => {
    const ctx = die.current?.getContext('2d')
    if (!ctx) return
    ctx.clearRect(0, 0, 400, 400)
    drawDie(ctx, dieMesh(20), 0, shownValue ?? null, 20, 200, 178)
  }, [shownValue])
  const swing = check.advantage && !check.disadvantage ? 'преимущество' : check.disadvantage && !check.advantage ? 'помеха' : null
  return (
    <div className={`dice-check moment-check ${check.proposal ? 'has-proposal' : ''} ${rolling ? 'rolling' : ''} ${resolving ? 'resolving' : ''}`}>
      <div className="dice-copy">
        <span>{check.proposal ? 'Предложение ведущего · временное правило' : 'Требуется проверка'}</span>
        <strong>{check.label}</strong>
      </div>
      {check.proposal && <div className="improvisation-proposal">
        <strong>{check.proposal.summary}</strong>
        {check.proposal.approach !== check.proposal.summary && <p>{check.proposal.approach}</p>}
        <dl><div><dt>Цена</dt><dd>{check.proposal.cost}</dd></div>
          <div><dt>Успех</dt><dd>{check.proposal.on_success}</dd></div>
          <div><dt>Провал</dt><dd>{check.proposal.on_failure}</dd></div></dl>
      </div>}
      {/* Арка, как в BG3: сложность наверху, кость посередине — щелчок по ней и
          есть бросок, — под ней модификатор и преимущество. Итог и «Успех» или
          «Провал» приходят только с сервера (`check.result`). */}
      <div className="dice-arch">
        <span className="dice-arch-dc"><small>Сложность</small><b>{check.difficulty}</b></span>
        <span className="dice-arch-rule" aria-hidden="true"><i /></span>
        <button className="d20-button" onClick={onRoll} disabled={busy || check.status !== 'ready'} aria-label={`${check.result ? 'Повторить отправку результата' : check.proposal ? 'Подтвердить и бросить d20' : 'Бросить d20'}: ${check.label}`}>
          <span className="moment-die" aria-hidden="true"><canvas ref={die} width={400} height={400} />
            {shownValue == null && <b>?</b>}</span>
          <span>{rolling ? 'Кость катится…' : resolving ? (check.result ? `${check.result.value} ${check.modifier >= 0 ? '+' : '−'} ${Math.abs(check.modifier)} = ${check.result.total}` : 'Подводим итог…') : check.result ? 'Повторить отправку результата' : check.proposal ? 'Подтвердить и бросить' : 'Бросить к20'}</span>
        </button>
        <span className="dice-arch-terms">
          {!check.result && needed >= 1 && needed <= 20 && <span className="dice-term"><b>{needed}{needed < 20 && '+'}</b><small>нужно на к20</small></span>}
          <span className="dice-term" title="Модификатор проверки, рассчитанный сервером"><b>{check.modifier >= 0 ? '+' : '−'}{Math.abs(check.modifier)}</b><small>модификатор</small></span>
          {swing && <span className={`dice-term swing ${check.advantage ? 'advantage' : 'disadvantage'}`} title={check.advantage ? 'Бросаются две кости, берётся большая' : 'Бросаются две кости, берётся меньшая'}><b>{check.advantage ? '2к20↑' : '2к20↓'}</b><small>{swing}</small></span>}
        </span>
        {check.result && typeof check.result.success === 'boolean' && <span className={`dice-arch-verdict ${check.result.success ? 'success' : 'failure'}`} role="status">
          <b>{check.result.success ? 'Успех' : 'Провал'}</b>
          <small>{check.result.value} {check.modifier >= 0 ? '+' : '−'} {Math.abs(check.modifier)} = {check.result.total}{typeof check.result.difficulty === 'number' ? ` против ${check.result.difficulty}` : ''}</small>
        </span>}
      </div>
      <p>{resolving ? 'Рассказчик учитывает результат и продолжает сцену…' : check.result ? 'Повторная отправка сохранит выпавший результат.' : check.proposal ? 'До подтверждения ход и ресурсы не расходуются. Можно отказаться и описать другой способ.' : 'Нажмите на кость, чтобы пройти проверку.'}</p>
      <div className="dice-check__footer">
        {children}
        <button className="cancel-check cancel-check--dismiss game-action is-compact" onClick={onCancel} disabled={busy || check.status === 'rolling' || (Boolean(check.proposal) && check.status === 'resolving')}>{check.result ? 'Закрыть проверку' : 'Отказаться от действия'}</button>
      </div>
    </div>
  )
}

/**
 * Полоска героя у нижней панели действий: портрет, ОЗ, КД, скорость и две
 * кнопки-иконки. Счётчики действия, бонусного действия, реакции и ячеек
 * заклинаний живут рядом в `DungeonMap` и читают ту же серверную проекцию.
 */
function hudHint(heading: string, body: string) {
  return { tabIndex: 0, 'data-hud-tip': heading, 'data-hud-body': body, 'aria-label': `${heading}. ${body}` }
}

const hudUnits = hudMeasurements(true)

function PlayerHud({ player, progression, hazards = [], combatActive = false, status, readied, onCharacter, onInventory }: { player: Player; progression?: GameMechanics['progression']; hazards?: Array<{ id: string; label?: string; severity?: string; description?: string }>; combatActive?: boolean; status?: HeroStatus; readied?: string; onCharacter: () => void; onInventory: () => void }) {
  const hud = useRef<HTMLElement>(null)
  const { measure, describe } = hudUnits
  const speedLabel = hudUnits.distance(player.speed)
  const tip = useTileTooltip(hud, player.id)
  const progress = heroExperience(player, progression)
  const hazardLabel = hazards.map((hazard) => hazard.label || hazard.id).join(', ')
  const hp = Math.max(0, Number(player.hp) || 0)
  const maxHp = Math.max(1, Number(player.maxHp) || 1)
  const temporaryHp = Math.max(0, status?.temporaryHp ?? 0)
  // Шкала растягивается на временные хиты: полный герой с щитом хитов
  // показывает и полную полосу, и голубой хвост за ней.
  const barScale = Math.max(maxHp, hp + temporaryHp)
  const barPercent = (value: number) => Math.round(Math.max(0, Math.min(1, value / barScale)) * 1000) / 10
  const passivePerception = player.characterSheet?.passive_perception
  const initiative = player.characterSheet?.initiative
  const spellcaster = player.characterSheet?.spellcaster
  const signedNumber = (value: number) => `${value >= 0 ? '+' : '−'}${Math.abs(value)}`
  // Подкласс показываем, только если сервер отдал человеческое название, а не ключ.
  const subclassLabel = player.subclass && /[А-Яа-яЁё]/u.test(player.subclass) ? player.subclass : ''
  const roleLine = [player.species, playerRoleLabel(player), subclassLabel].filter(Boolean).join(' · ')
  const damagePercent = Math.round((1 - Math.max(0, Math.min(1, hp / maxHp))) * 100)
  const equippedWeapons = (player.inventory ?? []).filter((item) => item.equipped && item.type === 'weapon').slice(0, 2)
  return (
    <aside ref={hud} className="player-hud" aria-label={`${player.character}: здоровье ${hp} из ${maxHp}, класс доспеха ${player.armor}, скорость ${speedLabel}`}>
      <div className="hud-identity">
        {/* Портрет как в BG3: полученный урон заливает его снизу, ОЗ — полосой
            внутри круга. КД и уровень вынесены в строку характеристик: значки
            поверх портрета наезжали на ОЗ. */}
        <span className="hud-portrait-frame" {...hudHint(player.character, `${roleLine}. Здоровье ${hp} из ${maxHp}${temporaryHp ? `, временные хиты ${temporaryHp}` : ''}. ${progress.details}`)}>
          <GameHeroPortrait player={player} className={`hud-portrait${hp <= 0 ? ' down' : ''}`} />
          <span className="hud-portrait-damage" style={{ height: `${damagePercent}%` }} aria-hidden="true" />
          <span className={`hud-portrait-hp${hp <= 0 ? ' down' : ''}`} aria-hidden="true">{hp <= 0 ? 'без сознания' : `${hp}${temporaryHp > 0 ? ` +${temporaryHp}` : ''} / ${maxHp}`}</span>
        </span>
        <span><strong title={player.character}>{player.character}</strong><small {...hudHint(roleLine, progress.details)}>{roleLine}</small></span>
      </div>
      <dl className="hud-stats" aria-label="Характеристики героя">
        <div {...hudHint(`Класс доспеха · ${player.armor}`, 'Чтобы попасть по герою, противнику нужно получить в броске атаки не меньше этого значения.')}><dt>КД</dt><dd>{player.armor}</dd></div>
        {initiative != null && <div {...hudHint(`Инициатива · ${signedNumber(initiative)}`, 'Эта поправка к броску к20 определяет очерёдность ходов в начале боя.')}><dt>Иниц.</dt><dd>{signedNumber(initiative)}</dd></div>}
        <div {...hudHint(`Скорость · ${speedLabel}`, 'Столько герой может пройти за ход по обычной местности без рывка.')}><dt>Скор. м</dt><dd>{measure(player.speed)}</dd></div>
        {/* Заклинателю — СЛ и бонус атаки из проекции (та же функция, что у
            CastSpell); остальным — пассивная внимательность. */}
        {spellcaster
          ? <>
              <div {...hudHint(`Сложность спасброска · ${spellcaster.save_dc}`, 'Чтобы успешно защититься от заклинания героя, цели нужно набрать не меньше этого значения в спасброске.')}><dt>СЛ</dt><dd>{spellcaster.save_dc}</dd></div>
              <div {...hudHint(`Атака заклинанием · ${signedNumber(spellcaster.attack_bonus)}`, 'Эта поправка добавляется к броску к20, когда заклинание требует броска атаки.')}><dt>Атака</dt><dd>{signedNumber(spellcaster.attack_bonus)}</dd></div>
            </>
          : passivePerception != null && <div {...hudHint(`Пассивная внимательность · ${passivePerception}`, 'Помогает заметить скрытого противника или важную деталь без отдельного броска.')}><dt>Вним.</dt><dd>{passivePerception}</dd></div>}
      </dl>
      {/* Что герой держит в руках — из серверного инвентаря, без своей логики. */}
      {equippedWeapons.length > 0 && <div className="hud-weapons" role="group" aria-label="Оружие в руках">
        {equippedWeapons.map((item) => <span key={item.id} className="hud-weapon" {...hudHint(item.name, describe(hudWeaponHint(item)))}><CombatIcon id={item.id} kind="weapon" hint={`${item.name} ${item.combat?.kind ?? ''} ${item.combat?.damageType ?? ''}`} size={28} compact /><span>{item.name}</span></span>)}
      </div>}
      {/* Полоса здоровья с хвостом временных хитов: они уходят первыми и
          не лечатся, поэтому цвет у них свой (`--bonus`), а не продолжение красного. */}
      <div className="hud-health" title={`Здоровье: ${hp} из ${maxHp}${status && status.temporaryHp > 0 ? ` · временные хиты ${status.temporaryHp}` : ''}`}>
        <span className="hud-health-bar" role="meter" aria-label="Здоровье" aria-valuemin={0} aria-valuemax={maxHp} aria-valuenow={hp}>
          <i style={{ width: `${barPercent(hp)}%` }} />
          {temporaryHp > 0 && <i className="temp" style={{ left: `${barPercent(hp)}%`, width: `${barPercent(temporaryHp)}%` }} />}
          <b><Heart size={11} aria-hidden="true" />{hp <= 0 ? 'без сознания' : `${hp}${temporaryHp > 0 ? ` + ${temporaryHp}` : ''} / ${maxHp}`}</b>
        </span>
      </div>
      <div className="hud-vitals">
        {progress.xp && <div className="hud-experience" {...hudHint(`Уровень ${player.level}`, progress.details)}>
          <div>{progress.xp}</div>{progress.next}
        </div>}
        {!combatActive && <span title="Скорость" aria-label={`Скорость ${speedLabel}`}><Footprints size={14} /><b>{measure(player.speed)}</b><small>м</small></span>}
        {hazards.length > 0 && <em className="hud-hazard" title={`Активная опасность: ${hazardLabel}`}><Flame size={13} />{hazardLabel}</em>}
      </div>
      <div className="hud-actions">
        <button onClick={onCharacter} data-hud-tip="Лист героя" data-hud-body="Характеристики, история и развитие персонажа." aria-label="Лист героя"><BookOpen size={15} /><span className="hud-action-label">Лист героя</span></button>
        <button onClick={onInventory} {...hudHint(`Инвентарь · ${player.inventory.length}`, 'Посмотрите всё снаряжение героя, наденьте вещи или используйте предметы.')}><BackpackIcon /><span className="hud-action-label">Вещи</span><b>{player.inventory.length}</b></button>
      </div>
      <TileTooltip tip={tip} />
      {/* Вторая строка — словами, потому что по ним принимают решения: держать
          ли концентрацию под ударом, чем лечить отравление. Рисуется только
          когда есть что сказать; пустой строки у здорового героя нет. */}
      {status && (readied || status.concentration || status.conditions.length > 0) && <div className="hud-status" role="group" aria-label="Состояния героя">
        {readied && <span className="hud-chip marker" {...hudHint('Действие подготовлено', readied)}>Подготовлено</span>}
        {status.concentration && <span className="hud-chip concentration" {...hudHint(`Концентрация · ${status.concentration}`, 'При получении урона нужен спасбросок Телосложения, иначе заклинание спадёт.')}><b>К</b>{status.concentration}</span>}
        {status.conditions.map((condition) => <span key={condition.instanceKey} className={`hud-chip ${condition.status}`} {...hudHint(condition.label, `${condition.statusLabel}. ${condition.explanation}${condition.duration ? ` Длительность: ${condition.duration}` : ''}`)}>{condition.label}{condition.duration && <small>· {condition.duration}</small>}</span>)}
      </div>}
    </aside>
  )
}

function InviteModal({ code, onClose }: { code: string; onClose: () => void }) {
  const [copied, setCopied] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  // Ссылка остаётся на экране: буфер обмена есть не везде. По http с адреса
  // сети `navigator.clipboard` нет вовсе, и прежде кнопка писала «Скопировано»,
  // ничего не скопировав, а созданная ссылка терялась.
  const [token, setToken] = useState('')
  // Другой браузер на том же компьютере открывает текущий адрес игры.
  const local = isLocalHost(location.hostname)
  const [external, setExternal] = useState(false)
  const [publicAddress, setPublicAddress] = useState(() => window.localStorage.getItem(PUBLIC_ORIGIN_KEY) ?? '')
  const publicOrigin = local && external ? publicOriginFrom(publicAddress) : null
  const linkFor = (value: string) => value && (!external || publicOrigin) ? inviteLink(publicOrigin ?? location.origin, code, value) : ''
  const link = linkFor(token)
  const linkRef = useRef<HTMLInputElement>(null)
  useDialogEscape(onClose)
  const copyLink = async (value: string) => {
    try {
      if (!navigator.clipboard || !window.isSecureContext) throw new Error('clipboard unavailable')
      await navigator.clipboard.writeText(value)
      return true
    } catch {
      const input = linkRef.current
      if (!input) return false
      input.focus()
      input.select()
      try { return document.execCommand('copy') } catch { return false }
    }
  }
  const copy = async () => {
    setBusy(true)
    setError('')
    try {
      let value = link
      if (!value) {
        if (publicOrigin) window.localStorage.setItem(PUBLIC_ORIGIN_KEY, publicOrigin)
        const response = await fetch(`/api/campaigns/${encodeURIComponent(code)}/invites`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: '{}',
        })
        const body = await response.json().catch(() => null) as { token?: string; error?: string } | null
        if (!response.ok || !body?.token) throw new Error(body?.error || 'Не удалось создать приглашение')
        value = linkFor(body.token)
        setToken(body.token)
        // Поле со ссылкой появляется этим же рендером; ждём его, чтобы запасное
        // копирование через выделение нашло, что выделять.
        await new Promise((resolve) => requestAnimationFrame(resolve))
      }
      if (await copyLink(value)) {
        setCopied(true)
        setTimeout(() => setCopied(false), 1800)
      } else {
        setError('Браузер не дал скопировать автоматически — выделите ссылку в поле и скопируйте вручную.')
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Не удалось создать приглашение')
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby="invite-modal-title" onMouseDown={(event) => event.stopPropagation()}>
        <button className="modal-close" onClick={onClose} aria-label="Закрыть приглашение" title="Закрыть"><X size={19} /></button>
        <div className="modal-icon"><Users size={23} /></div>
        <span className="eyebrow">ПРИГЛАШЕНИЕ В ОТРЯД</span>
        <h2 id="invite-modal-title">Соберите героев</h2>
        <p>{isLoopback(location.hostname) && !external ? 'Откройте ссылку в другом браузере на этом компьютере. Другу достаточно ввести никнейм.' : 'Поделитесь ссылкой с друзьями. Каждый новый игрок вводит никнейм и занимает свободное место.'}</p>
        <div className="invite-code"><span>{code}</span><button className="game-action is-primary is-compact" onClick={copy} disabled={busy || (external && !publicOrigin)}><Copy size={16} />{busy ? 'Создаём…' : copied ? 'Скопировано' : link ? 'Копировать' : 'Создать и скопировать'}</button></div>
        {local && <details className="invite-address" onToggle={(event) => {
          setExternal(event.currentTarget.open)
          setCopied(false)
          setError('')
        }}>
          <summary>Указать другой адрес игры</summary>
          <label className="invite-public">
            <span>Адрес игры для друзей</span>
            <input value={publicAddress} onChange={(event) => { setPublicAddress(event.target.value); setCopied(false) }} placeholder="https://game.example.org" aria-label="Адрес игры для друзей" spellCheck={false} />
            <small className={publicOrigin ? '' : 'warn'}>{publicOrigin
              ? `Ссылка поведёт на ${publicOrigin}.`
              : 'Введите внешний адрес игры или сверните этот раздел для входа по текущему адресу игры.'}</small>
          </label>
        </details>}
        {link && <input ref={linkRef} className="invite-link" readOnly value={link} aria-label="Ссылка-приглашение" onFocus={(event) => event.currentTarget.select()} />}
        {error && <p className="error-text">{error}</p>}
        <small className="modal-note">Ссылка действует семь дней, пока в отряде есть свободные места.</small>
      </div>
    </div>
  )
}

function ReactionPrompt({ actorName, sourceName, window, clock, busy, beneficiaries, slotLevels = [], onChoose, onDecline }: { actorName: string; sourceName: string; window: CombatReactionWindow; clock?: GameState['turn_clock']; busy: boolean; beneficiaries: Array<{ id: string; name: string }>; slotLevels?: number[]; onChoose: (actionId: string, beneficiaryId?: string, slotLevel?: number) => void; onDecline: () => void }) {
  const falling = window.trigger === 'fall'
  const readied = window.trigger === 'readied'
  const hit = ['attack-hit', 'spell-attack-hit'].includes(window.trigger)
  const protectiveAttack = ['attack-shield-choice', 'attack-protective-choice'].includes(window.trigger)
  const cuttingWords = window.trigger === 'attack-cutting-words-choice'
  const protection = window.trigger === 'attack-protection-choice'
  const magicMissile = ['magic-missile-targeted', 'magic-missile-shield-choice'].includes(window.trigger)
  const enteringReach = window.trigger === 'enemy-entered-reach'
  const opportunity = enteringReach || window.trigger === 'enemy-left-reach'
  const spellCast = window.trigger === 'spell-cast'
  const failedSave = window.trigger === 'failed-saving-throw'
  const savingThrowBonus = window.trigger === 'saving-throw-bonus-choice'
  const savingThrowBonusAfter = savingThrowBonus && window.resistance_phase === 'after-roll'
  const savingThrowBonusText = savingThrowBonusAfter
    ? `${actorName} уже бросил d20: ${window.trigger_roll?.kept ?? '—'} ${(window.trigger_roll?.modifier ?? 0) >= 0 ? '+' : ''}${window.trigger_roll?.modifier ?? 0} = ${window.trigger_roll?.total ?? '—'}. Можно добавить 1к4 к этому результату.`
    : `${actorName} совершает спасбросок. Можно добавить 1к4 сейчас или сначала увидеть бросок.`
  const elementalDamage = window.trigger === 'spell-area-damage'
  const elementalDamageLabel = elementalDamage ? damageTypeLabel(window.damage?.damage_type) : ''
  const failedSaveText = failedSave
    ? `${actorName} проваливает спасбросок: d20 ${window.trigger_roll?.kept ?? '—'} ${(window.trigger_roll?.modifier ?? 0) >= 0 ? '+' : ''}${window.trigger_roll?.modifier ?? 0} = ${window.trigger_roll?.total ?? '—'} против СЛ ${window.trigger_roll?.difficulty ?? '—'}.`
    : ''
  const [beneficiaryId, setBeneficiaryId] = useState(beneficiaries[0]?.id ?? window.actor_id)
  const [chosenSlots, setChosenSlots] = useState<Record<string, number>>({})
  const needsBeneficiary = window.action_options.some((option) => option.requires_beneficiary)
  /* Окно реакции — плашкой над панелью героя, как в макете стола, а не
     модалкой на весь экран: поле остаётся видно, и понятно, что происходит.
     Часы — тот же серверный дедлайн `turn_clock`, по истечении которого
     сервер сам отказывается от реакции. */
  const reactionClock = clock && clock.reaction_window_id === window.id ? clock : null
  const boardFrame = useBoardFrame()
  return <div className="reaction-backdrop hud-react-layer" style={boardFrame ? { left: boardFrame.left, width: boardFrame.width, right: 'auto', bottom: boardFrame.bottom + 12 } : undefined}><section className="reaction-prompt moment-response" role="alertdialog" aria-label={savingThrowBonus ? 'Выбор бонуса спасброска' : 'Выбор реакции'}>
    {reactionClock && <CombatTurnClock clock={reactionClock} actorName={actorName} compact />}
    <header><div><RefreshCw size={21} /><span><small>{savingThrowBonus ? 'БОНУС СПАСБРОСКА' : failedSave ? 'ПРОВАЛЕННЫЙ СПАСБРОСОК' : 'ПРЕРЫВАЮЩАЯ РЕАКЦИЯ'}</small><strong>{savingThrowBonus ? `${actorName}, добавить бонус?` : failedSave ? `${actorName}, использовать особенность?` : `${actorName}, реагировать?`}</strong></span></div><em>{falling ? 'Падение' : readied ? 'Подготовка' : savingThrowBonus ? 'Сопротивление' : failedSave ? 'Спасбросок' : elementalDamage ? elementalDamageLabel || 'Стихийный урон' : spellCast || magicMissile ? 'Заклинание' : opportunity ? 'Движение' : protection ? 'До броска' : cuttingWords ? 'Бросок атаки' : hit || protectiveAttack ? 'Попадание' : 'Промах'}</em></header>
    <p>{falling ? `${sourceName} падает. Потратьте реакцию и ячейку, чтобы смягчить приземление и избежать урона.` : readied ? `${sourceName} выполняет условие подготовки. Ответ стоит одну реакцию.` : savingThrowBonus ? savingThrowBonusText : failedSave ? failedSaveText : elementalDamage ? `${actorName} может защититься от стихийного урона. Последствия будут определены после выбора реакции.` : magicMissile ? `${sourceName} направляет «Волшебную стрелу» на героя. Щит может полностью остановить её урон.` : protectiveAttack ? `${sourceName} попадает по герою. Можно защититься до применения урона.` : cuttingWords ? `${sourceName} бросает атаку по союзнику: ${window.trigger_roll?.total ?? '—'} против КД ${window.trigger_roll?.armor_class ?? '—'}. Острое словцо вычтет кость Вдохновения — удар может сорваться.` : protection ? `${sourceName} атакует союзника рядом с ${actorName}. «Защита» щитом наложит помеху на бросок.` : spellCast ? `${sourceName} начинает накладывать «${window.pending_spell?.name ?? 'заклинание'}»${window.pending_spell?.slot_level ? ` ячейкой ${window.pending_spell.slot_level} уровня` : ''}.` : enteringReach ? `${sourceName} входит в досягаемость древкового оружия. Можно потратить реакцию на провоцированную атаку.` : opportunity ? `${sourceName} покидает досягаемость героя.` : hit ? `${sourceName} попадает по герою${window.damage?.applied_amount ? ` и наносит ${window.damage.applied_amount} урона` : ''}.` : `${sourceName} промахивается в ближнем бою.`} {savingThrowBonus ? 'Выберите, использовать ли бонус сейчас.' : failedSave ? 'Выберите «Несгибаемый» или оставьте исходный провал.' : 'Выберите одну доступную реакцию или продолжите бой без неё.'}</p>
    {needsBeneficiary && <label className="reaction-beneficiary"><span>Преимущество получит</span><select value={beneficiaryId} disabled={busy} onChange={(event) => setBeneficiaryId(event.target.value)}>{beneficiaries.map((beneficiary) => <option key={beneficiary.id} value={beneficiary.id}>{beneficiary.name}</option>)}</select></label>}
    {(hit || protectiveAttack) && window.trigger_roll?.total != null && window.trigger_roll.armor_class != null && <div className="moment-comparison">
      <span>Атака <b>{window.trigger_roll.total}</b></span>
      <span>Класс доспеха <b>{window.trigger_roll.armor_class}</b></span>
    </div>}
    <div className="reaction-options">{window.action_options.map((option) => {
      const slotChoices = reactionSlotChoices(option, slotLevels)
      const chosenSlot = chosenSlots[option.id] ?? option.slot_level
      return <div key={option.id} className="reaction-option">
        <button disabled={busy || (option.requires_beneficiary && !beneficiaryId)} onClick={() => onChoose(option.id, option.requires_beneficiary ? beneficiaryId : undefined, slotChoices.length > 1 && chosenSlot !== option.slot_level ? chosenSlot : undefined)}><i>{option.id.startsWith('cast:')
          ? <RibbonGlyph id={option.id} kind="spell" hint={option.name} size={35} />
          : <CombatIcon id={option.id} kind="reaction" hint={option.name + ' ' + option.description} size={35} />}</i><span><strong>{option.name}</strong><small>{option.description}</small></span>{option.resource && <em>{option.cost ?? 1}</em>}</button>
        {slotChoices.length === 1 && <span className="reaction-slot">{slotChoices[0]}-й круг</span>}
        {slotChoices.length > 1 && <label className="reaction-slot"><span>Ячейка</span><select value={chosenSlot} disabled={busy} onChange={(event) => setChosenSlots((current) => ({ ...current, [option.id]: Number(event.target.value) }))}>{slotChoices.map((level) => <option key={level} value={level}>{level}-й круг</option>)}</select></label>}
      </div>
    })}</div>
    {!savingThrowBonus && <footer><button className={readied ? "game-action is-compact ready-decline" : "game-action is-compact"} disabled={busy} onClick={onDecline}>{busy ? 'Применяем…' : failedSave ? 'Оставить провал' : readied ? 'Пропустить' : 'Не реагировать'}</button><span>{readied ? 'Если пропустите, реакция сохранится. Расходы на подготовку не вернутся.' : failedSave ? 'Несгибаемый не расходует реакцию и восстанавливается после продолжительного отдыха.' : 'Реакция восстановится в начале следующего хода героя. Чтобы отвечать без вопроса, выберите режим «Сразу» на панели героя.'}</span></footer>}
    {savingThrowBonus && <footer><span>Этот выбор не расходует реакцию.</span></footer>}
  </section></div>
}

function DeathScreen({ heroes, fallenNames, partyDefeated, busy, error, onResolve, onClose, onContinueToEpilogue }: {
  heroes: Player[]
  fallenNames: string[]
  partyDefeated: boolean
  busy: boolean
  error: string | null
  onResolve: (heroId: string, resolution: 'resurrect' | 'replace', replacementName?: string) => void
  onClose: () => void
  onContinueToEpilogue: () => void
}) {
  const [replacementNames, setReplacementNames] = useState<Record<string, string>>({})
  const [replacing, setReplacing] = useState<string | null>(null)
  const [invalid, setInvalid] = useState(false)
  const active = heroes.find(hero => hero.id === replacing)
  const cancel = () => {
    if (partyDefeated) return
    setInvalid(false)
    if (active) setReplacing(null)
    else onClose()
  }
  const name = active ? replacementNames[active.id] ?? '' : ''
  return <FateDialog scene="fallen" title={partyDefeated ? 'История завершена' : 'Судьба погибшего героя'} onCancel={cancel}>
    {partyDefeated ? <>
      <h1>Отряд погиб</h1>
      <p>Погибли — {fallenNames.join(', ')}. В живых не осталось ни одного героя. История завершена.</p>
      <footer><button className="game-action is-primary" onClick={onContinueToEpilogue}><BookOpen size={16} />К эпилогу</button></footer>
    </> : active ? <form onSubmit={event => {
      event.preventDefault()
      if (busy) return
      if (name.trim().length < 2) { setInvalid(true); return }
      onResolve(active.id, 'replace', name.trim())
    }}>
      <h1>Новый герой</h1>
      <p>Место героя «{active.character}» займёт новый персонаж. После замены откроется его лист.</p>
      <input autoFocus aria-label="Имя нового героя" aria-invalid={invalid} maxLength={120} disabled={busy}
        placeholder="Имя нового героя" value={name} onChange={event => {
          setInvalid(false)
          setReplacementNames({ ...replacementNames, [active.id]: event.target.value })
        }} />
      {invalid && <p role="alert">Введите не меньше двух символов.</p>}
      <footer>
        <button className="game-action is-primary" disabled={busy}><Check size={16} />Заменить героя</button>
        <button type="button" className="game-action" onClick={cancel} disabled={busy}>Отмена</button>
      </footer>
    </form> : <>
      <h1>{heroes.length > 1 ? 'Герои пали' : 'Герой погиб'}</h1>
      <p>Героя можно вернуть с 1 ОЗ или принять в отряд нового персонажа.</p>
      {heroes.map(hero => <article className="fate-hero" key={hero.id}>
        <div className="fallen-hero-portrait" data-face={heroFaceMode(hero)} style={heroFaceStyle(hero)}>
          {!hasHeroPortrait(hero) && <HeroFaceInitials hero={hero} />}<Skull size={20} />
        </div>
        <div><strong>{hero.character}</strong><small>{playerRoleLabel(hero)}</small></div>
        <button className="game-action is-primary" aria-label={`Воскресить — ${hero.character}`} disabled={busy}
          onClick={() => onResolve(hero.id, 'resurrect')}><Sparkles size={16} />Воскресить</button>
        <button className="game-action" aria-label={`Новый герой вместо «${hero.character}»`} disabled={busy}
          onClick={() => setReplacing(hero.id)}><Users size={16} />Новый герой</button>
      </article>)}
      <footer><button className="fate-quiet" onClick={onClose}>Решить позже</button></footer>
    </>}
    {error && <p role="alert">{error}</p>}
  </FateDialog>
}

function CampaignReader({ children, back }: { children: React.ReactNode; back: () => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    return () => dialog.close()
  }, [])
  return <dialog ref={ref} className="fate-view fate-view-ending" aria-label="Завершённая кампания"
    style={{ flexDirection: 'column', background: 'var(--well)' }}
    onKeyDown={event => event.stopPropagation()} onCancel={event => { event.preventDefault(); back() }}>
    <header style={{ display: 'flex', alignItems: 'center', gap: 16, padding: '8px 16px' }}>
      <button type="button" className="game-action" onClick={back}>К эпилогу</button>
      <span>Только чтение</span>
    </header>
    <Suspense fallback={<p role="status">Открываем карту…</p>}>{children}</Suspense>
  </dialog>
}

function CampaignConclusionScreen({ state, players, reader, heroName, mapAvailable, status, epilogue, busy, canManage, error, onArchive, onChooseCampaign }: {
  state: GameState
  players: Player[]
  reader: string
  heroName: string
  mapAvailable: boolean
  status: 'completed' | 'failed' | 'archived'
  epilogue?: string | null
  busy: boolean
  canManage: boolean
  error: string | null
  onArchive: () => void
  onChooseCampaign: () => void
}) {
  const [page, setPage] = useState<'ending' | 'archive' | 'chronicle' | 'party' | 'map' | 'journal' | 'tasks' | 'events'>('ending')
  const chapters = state.adventure?.history ?? []
  const narration = state.messages.filter(message => message.speaker === 'narrator' && message.text)
  const canArchive = canManage && status !== 'archived'
  const back = () => setPage('ending')
  const failed = status === 'failed'
  const openMap = mapAvailable && state.worldMap ? () => setPage('map') : undefined
  if (page === 'map' && openMap) return <CampaignReader back={back}><WorldMapView state={state} busy /></CampaignReader>
  if (page === 'journal' || page === 'tasks' || page === 'events') return <CampaignReader back={back}>
    <JournalView key={reader} state={state} reader={reader} heroName={heroName} readOnly section={page}
      onSection={setPage} onMap={openMap} onRoom={back} context={null} hints={[]} />
  </CampaignReader>
  return <FateDialog scene="ending" title="Кампания завершена" onCancel={back}>
    {page === 'party' ? <>
      <h1>Отряд</h1>
      <div className="fate-reading" tabIndex={0} aria-label="Герои в конце приключения">
        {players.map(hero => <article key={hero.id}>
          <h2>{hero.character}</h2>
          <p>{hero.role} · Уровень {hero.level} · ОЗ {hero.hp} / {hero.maxHp}</p>
        </article>)}
      </div>
      <footer><button className="game-action" onClick={back}>К эпилогу</button></footer>
    </> : page === 'chronicle' ? <>
      <h1>Летопись</h1>
      <div className="fate-reading" tabIndex={0} aria-label="Главы и рассказ">
        {chapters.map(chapter => <article key={chapter.chapter}><h2>{chapter.title}</h2><p>{chapter.outcome || chapter.location}</p></article>)}
        {narration.map(message => <p key={message.id}>{message.text}</p>)}
      </div>
      <footer><button className="game-action" onClick={back}>К эпилогу</button></footer>
    </> : page === 'archive' && canArchive ? <>
      <h1>Перенести в архив?</h1>
      <p>Сведения об отряде и журнал останутся доступны для чтения.</p>
      <footer>
        <button className="game-action is-primary" disabled={busy} onClick={onArchive}>Архивировать</button>
        <button className="game-action" disabled={busy} onClick={back}>Отмена</button>
      </footer>
    </> : <>
      <h1>{failed ? 'История завершилась поражением' : status === 'archived' ? 'Партия в архиве' : 'Эпилог'}</h1>
      <p>{epilogue || (failed
        ? 'Отряд пал, но его решения и последствия сохранены в летописи кампании.'
        : 'Приключение завершилось, а его события сохранены в летописи кампании.')}</p>
      <footer>
        {(chapters.length > 0 || narration.length > 0) && <button className="game-action is-primary" onClick={() => setPage('chronicle')}><BookOpen size={16} />Читать летопись</button>}
        <button className="game-action" onClick={() => setPage('journal')}>Журнал</button>
        {openMap && <button className="game-action" onClick={openMap}>Карта мира</button>}
        {players.length > 0 && <button className="game-action" onClick={() => setPage('party')}>Отряд</button>}
        {canArchive && <button className="game-action" disabled={busy} onClick={() => setPage('archive')}>В архив</button>}
        <button className="fate-quiet" onClick={onChooseCampaign}>Другие кампании</button>
      </footer>
      <small>Кампания доступна только для чтения.</small>
    </>}
    {error && <p role="alert">{error}</p>}
  </FateDialog>
}

function ConnectionIndicator({ status }: { status: ConnectionState }) {
  const labels: Record<ConnectionState, string> = {
    connecting: 'Подключение…',
    connected: 'Синхронизация включена',
    reconnecting: 'Связь восстанавливается…',
    offline: 'Нет связи с сервером',
    revoked: 'Доступ к кампании закрыт',
  }
  /* Исправная синхронизация — не новость: подпись «синхронизация включена»
     висела в строке постоянно и ничего не сообщала. Показываемся только когда
     связь потеряна или восстанавливается: об этом игрок узнать обязан, иначе
     замерший мир выглядит как поломка игры. */
  if (status === 'connected') return null
  const Icon = WifiOff
  return <div className={`connection-status ${status}`} role="status" aria-live="polite" title={labels[status]}>
    <Icon size={14} />
    <span>{labels[status]}</span>
    {status === 'reconnecting' && <RefreshCw className="spinning" size={12} />}
  </div>
}

type PendingCheckDiceScene = {
  key: string
  modifierSource: string
  label: string
  rolling: boolean
  value: number
  actualResult: DiceRollResult | null
}

function pendingCheckKey(check: Pick<PendingCheck, 'check_id' | 'playerId' | 'action'>) {
  return check.check_id ?? `${check.playerId}:${check.action}`
}

// До первого открытия мастера, редактора 2014 или книги с ограниченным
// набором заклинаний справочник не нужен. При смене источника старый ответ
// исключаем уже в рендере, до очистки эффекта. Даже после перехода A → B → A
// предыдущий запрос A не принадлежит вернувшемуся игроку.
function useCharacterCatalog(state: GameState, creating: boolean, editing: boolean) {
  const campaignId = state.sessionCode
  const rulesetId = state.ruleset_id === 'dnd_5e_2014' ? 'dnd_5e_2014' : 'srd_5_2_1'
  const policyId = usesServerCatalog(state) ? state.catalog_policy_id : undefined
  const source = useMemo(() => ({ campaignId, rulesetId, policyId } as const), [campaignId, rulesetId, policyId])
  const [result, setResult] = useState<{ source: typeof source; catalog?: CharacterCreationCatalog; error?: string } | null>(null)
  const [requested, setRequested] = useState<typeof source | null>(null)
  const [attempt, setAttempt] = useState(0)
  const current = result?.source === source ? result : null
  const catalog = current?.catalog
  const error = current?.error
  const needed = creating || (editing && rulesetId === 'dnd_5e_2014') || requested === source
  const request = () => {
    setRequested(source)
    if (error) setAttempt(previous => previous + 1)
  }
  useEffect(() => {
    setResult(null)
    setRequested(null)
  }, [source])
  useEffect(() => {
    if (!needed || !source.campaignId || catalog) return
    const controller = new AbortController()
    setResult(null)
    void getCharacterCreationCatalog(source.rulesetId, source.policyId, controller.signal)
      .then((value) => {
        if (!controller.signal.aborted) setResult({ source, catalog: value })
      })
      .catch((reason) => {
        if (!controller.signal.aborted) setResult({ source, error: reason instanceof Error ? reason.message : 'Каталог создания героя недоступен' })
      })
    return () => controller.abort()
  }, [attempt, catalog, needed, source])
  return { catalog, error, request, key: JSON.stringify([campaignId, rulesetId, policyId ?? '']) }
}

export default function GameApp({ account, friendsMode, onAccountRefresh, onLogout }: { account: Account; friendsMode?: boolean; onAccountRefresh: () => Promise<Account | null>; onLogout: () => void }) {
  // Сервер отозвал живой поток (аудит PR #131, LIVE-01/02): один раз сверяем
  // аккаунт. Завершённый вход вернёт `user: null`, и откроется экран входа.
  const gameSession = useGameSession({
    accountId: account.id,
    initialCampaignIds: account.role === 'admin' ? undefined : new Set(account.campaignMemberships?.map(membership => membership.campaignId)),
    onAccessRevoked: onAccountRefresh,
  })
  const { confirmPendingAction, cancelPendingAction } = gameSession
  const { advanceAdventure, directorBusy } = gameSession
  const { pendingTacticalCommand, retryPendingTacticalCommand } = gameSession
  const { state, combatVisualBatch, connectionState, tacticalBusy, tacticalError, merchantBusy, merchantError, directorError, merchantView, merchantNarration, clearTacticalError, submitAction, rollPendingCheck, cancelPendingCheck, rollFreeDie, voteAgentInteraction, abstainAgentInteraction, rollAgentInteraction, continueAgentInteraction, startCombat, attackNpc, startRest, spendHitPointDie, completeRest, movePlayer, attackEnemy, throwAreaItem, castSpell, useCombatAction, setSpellBonusPreference, setReactionPreference, changeWeapon, operateDoor, operateSceneObject, captiveAction, lootContainer, beastAction, resolveGuardEncounter, proposeParley, settleParley, openTavernDiceRound, answerTavernDiceRound, leaveTavernDiceRound, orderTavernDrink, sendLetter, receiveNpcBlessing, useLevelTransition, finishMapTurn, resolveHeroDeath, equipItem, useItem, scribeScroll, transferItem, chooseDialogueOption, proposeScenarioChoice, resolveNpcPromise, attuneItem, activateItem, importCharacter, applyPilotBuild, advanceRandomHero, levelUpCharacter, switchCampaign, loadMerchant, bargainWithMerchant, buyFromMerchant, sellToMerchant, appraiseWithMerchant, purchaseMerchantService, assembleMerchant, assembleEncounter, moveMerchant, setMerchantAvailability, updatePlayer, updateWorld } = gameSession
  const [checkDiceScene, setCheckDiceScene] = useState<PendingCheckDiceScene | null>(null)
  const checkDiceSceneRef = useRef<PendingCheckDiceScene | null>(null)
  const checkDiceTimerRef = useRef<number | null>(null)
  const checkRollInFlightRef = useRef<string | null>(null)
  const [checkRollBusy, setCheckRollBusy] = useState(false)
  const reducedMotion = systemPrefersReducedMotion()
  // Отказ команды — у места действия, если игрок только что нажал на поле.
  const actionAnchor = useActionAnchor()
  const refusalAnchor = useRefusalPlacement(tacticalError, actionAnchor)
  const clearCheckDiceTimer = useCallback(() => {
    if (checkDiceTimerRef.current !== null) window.clearTimeout(checkDiceTimerRef.current)
    checkDiceTimerRef.current = null
  }, [])
  useEffect(() => () => clearCheckDiceTimer(), [clearCheckDiceTimer])
  const closeCheckDiceScene = useCallback(() => {
    clearCheckDiceTimer()
    checkDiceSceneRef.current = null
    setCheckDiceScene(null)
  }, [clearCheckDiceTimer])
  const startPendingCheckRoll = useCallback((check: PendingCheck) => {
    if (check.status !== 'ready') return
    const key = pendingCheckKey(check)
    if (checkRollInFlightRef.current) return
    clearCheckDiceTimer()
    const actualResult = check.result
      ? { value: check.result.value, modifier: check.result.modifier, total: check.result.total }
      : null
    const scene: PendingCheckDiceScene = {
      key,
      label: check.label,
      modifierSource: [check.skill && SKILL_LABELS[check.skill], check.ability && ABILITY_LABELS[check.ability]].filter(Boolean).join(' · ') || check.label,
      rolling: !actualResult,
      value: actualResult?.value ?? check.sides,
      actualResult,
    }
    checkRollInFlightRef.current = key
    checkDiceSceneRef.current = scene
    setCheckDiceScene(scene)
    setCheckRollBusy(true)
    void rollPendingCheck().catch(() => undefined).finally(() => {
      if (checkRollInFlightRef.current !== key) return
      checkRollInFlightRef.current = null
      setCheckRollBusy(false)
    })
  }, [clearCheckDiceTimer, rollPendingCheck])
  useEffect(() => {
    const scene = checkDiceSceneRef.current
    if (!scene) return
    const pending = state.pendingCheck
    if (pending && pendingCheckKey(pending) === scene.key) {
      if (pending.result) {
        const actualResult: DiceRollResult = {
          value: pending.result.value,
          modifier: pending.result.modifier,
          total: pending.result.total,
        }
        if (scene.rolling || scene.actualResult?.value !== actualResult.value || scene.actualResult.total !== actualResult.total) {
          const next = { ...scene, rolling: false, value: actualResult.value, actualResult }
          checkDiceSceneRef.current = next
          setCheckDiceScene(next)
        }
      } else if (pending.status === 'ready' && !checkRollInFlightRef.current && !checkRollBusy) {
        closeCheckDiceScene()
      }
      return
    }
    if (pending) {
      closeCheckDiceScene()
      return
    }
    if (!scene.actualResult) {
      closeCheckDiceScene()
      return
    }
    if (checkDiceTimerRef.current === null) {
      checkDiceTimerRef.current = window.setTimeout(closeCheckDiceScene, 3_200)
    }
  }, [checkRollBusy, closeCheckDiceScene, state.pendingCheck])
  useEffect(() => {
    const pending = state.pendingCheck
    if (!checkRollBusy && checkDiceSceneRef.current?.rolling && (!pending || (pending.status === 'ready' && !pending.result))) closeCheckDiceScene()
  }, [checkRollBusy, closeCheckDiceScene, state.pendingCheck])
  const [sidebarCollapsed, setSidebarCollapsed] = useState(true)
  const [inviteOpen, setInviteOpen] = useState(false)
  // Половина комнаты на телефоне: карта с панелью хода или хроника с вводом.
  // На широком экране не значит ничего — там обе половины видны сразу.
  const [mobilePane, setMobilePane] = useState<MobilePane>('scene')
  const [mapImportOpen, setMapImportOpen] = useState(false)
  // Меню «Мастер» в шапке: закрывается Escape, кликом мимо и после любого выбора.
  const [masterMenuOpen, setMasterMenuOpen] = useState(false)
  const masterMenuRef = useRef<HTMLDivElement>(null)
  useDialogEscape(() => setMasterMenuOpen(false), masterMenuOpen)
  useEffect(() => {
    if (!masterMenuOpen) return
    const onPointerDown = (event: PointerEvent) => {
      if (masterMenuRef.current && event.target instanceof Node && !masterMenuRef.current.contains(event.target)) setMasterMenuOpen(false)
    }
    document.addEventListener('pointerdown', onPointerDown)
    return () => document.removeEventListener('pointerdown', onPointerDown)
  }, [masterMenuOpen])
  const [merchantSelection, setMerchantSelection] = useState<{ id: string; context: string } | null>(null)
  const requestedRoomAtEntry = useRef(new URLSearchParams(window.location.search).get('room')?.toUpperCase() ?? '')
  const [titleOpen, setTitleOpen] = useState(() => showTitleMenu(new URL(location.href)))
  const [labEntry] = useState(() => {
    const url = new URL(location.href)
    return {
      requested: url.searchParams.get('combatLab') === '1' && !url.searchParams.has('room')
        && !url.hash && (account.role === 'admin' || url.searchParams.get('sandbox') === '1'),
      roomCode: labRoomCode(url),
    }
  })
  const [startWizard, setStartWizard] = useState(false)
  const [campaignsOpen, setCampaignsOpen] = useState(() => !titleOpen && !labEntry.requested && shouldAutoOpenCampaignModal({
    heroCount: account.heroIds.length,
    membershipCount: account.campaignMemberships?.length ?? 0,
    requestedRoom: requestedRoomAtEntry.current,
  }))
  const [joinError, setJoinError] = useState<string | null>(null)
  const [settingsRoom, setSettingsRoom] = useState<string | null>(null)
  const [requestedView, setView] = useState<View>(() => labEntry.requested ? 'combat-lab' : 'room')
  const [preferenceSection, setPreferenceSection] = useState<import('./PreferenceNavigation').PreferenceSection>('interface')
  const [aiHealth, setAiHealth] = useState<AiHealth | null>(null)
  const [campaignAi, setCampaignAi] = useState<CampaignAiSettingsResponse | null>(null)
  const [campaignAiBusy, setCampaignAiBusy] = useState(false)
  const [campaignAiError, setCampaignAiError] = useState('')
  const [editingPlayerId, setEditingPlayerId] = useState<string | null>(null)
  const [editorInitialTab, setEditorInitialTab] = useState<'sheet' | 'story' | 'advancement' | 'preparation' | 'spells'>('sheet')
  const [editorRequestLevelUp, setEditorRequestLevelUp] = useState(false)
  const [creatingPlayerId, setCreatingPlayerId] = useState<string | null>(null)
  // Закрытый мастер не должен открываться заново на том же экране: иначе
  // «Закрыть» ничего не значит, а Escape выглядит сломанным.
  const [heroWizardDismissed, setHeroWizardDismissed] = useState(false)
  const [replacementEditorId, setReplacementEditorId] = useState<string | null>(null)
  const [lifecycleBusy, setLifecycleBusy] = useState(false)
  const [campaignControlBusy, setCampaignControlBusy] = useState(false)
  const [lifecycleError, setLifecycleError] = useState<string | null>(null)
  const [openDeathCampaign, setOpenDeathCampaign] = useState<string | null>(null)
  const [reviewedPartyDefeat, setReviewedPartyDefeat] = useState<string | null>(null)
  const [levelUpCelebration, setLevelUpCelebration] = useState<ConfirmedLevelUp | null>(null)
  // Смена сцены объявляется плашкой: сервер менял карту молча, и игрок, нажав
  // «покинуть локацию», не понимал, что уже стоит в другом месте.
  const [sceneNotice, setSceneNotice] = useState<SceneTransitionNotice | null>(null)
  const previousSceneState = useRef<GameState | null>(null)
  const [leavePickerOpen, setLeavePickerOpen] = useState(false)
  const levelUpCursor = useRef({
    sessionCode: state.sessionCode,
    ready: state.campaign !== 'Загрузка кампании…',
    levels: Object.fromEntries(state.players.map((player) => [player.id, player.level])),
  })
  const [uiScale, setUiScale] = useState(loadUiScale)
  const [tableText, setTableText] = useState(loadTableTextScale)
  function changeTableText(zone: TableTextZone, percent: number) {
    const value = saveTableTextScale(zone, percent)
    setTableText((current) => ({ ...current, [zone]: value }))
  }
  // По умолчанию кубик бросает игрок: автоматика включается осознанно.
  const [autoAttackRoll, setAutoAttackRoll] = useState(() => window.localStorage.getItem('skazanie-auto-attack-roll') === 'true')
  const [scenicBackdrop, setScenicBackdrop] = useState(loadScenicBackdrop)
  const [boardLighting, setBoardLighting] = useState(loadBoardLighting)
  const [combatAnimations, setCombatAnimations] = useState(() => window.localStorage.getItem(COMBAT_ANIMATIONS_KEY) !== 'false')
  const [atmosphereSettings, setAtmosphereSettings] = useState(loadAtmosphereSettings)
  const [combatAudio, setCombatAudio] = useState<CombatAudio | null>(null)
  const [voiceMode, setVoiceMode] = useState<NarrationVoiceMode>(() => normalizeVoiceMode(window.localStorage.getItem(NARRATION_VOICE_KEY)))
  // Подсказки по умолчанию включены: их и просили ради новичков за столом.
  // Выключенные не доезжают до панели вовсе, а не прячутся стилем.
  const [actionHintsEnabled, setActionHintsEnabled] = useState(() => window.localStorage.getItem(ACTION_HINTS_KEY) !== 'false')
  const [narrationVoices, setNarrationVoices] = useState<LocalVoice[]>([])
  // Мастер создания мира живёт внутри модального окна кампаний, но звук о нём
  // знать обязан: тема мастерской включается именно там.
  const [worldWizardOpen, setWorldWizardOpen] = useState(false)
  const narrationVoice = useMemo(() => chosenVoice(narrationVoices, 'narrator'), [narrationVoices])
  const narration = useVoicePlayback()
  // Подсказки считает сервер и кладёт в проекцию комнаты; клиент только решает,
  // показывать ли их этому игроку.
  const actionHints = actionHintsEnabled ? (state.suggested_actions ?? []) : []
  const [notificationPermission, setNotificationPermission] = useState<NotificationPermission | 'unsupported'>(() => (
    'Notification' in window ? Notification.permission : 'unsupported'
  ))
  const atmosphereAudioRef = useRef<AtmosphereAudio | null>(null)
  const screenMusicRef = useRef<ScreenMusicPlayer | null>(null)
  const normalDocumentTitle = useRef(document.title || DEFAULT_DOCUMENT_TITLE)
  const latestNarratorMessage = [...state.messages].reverse().find((message) => message.speaker === 'narrator')
  const sceneTheme = useMemo(() => resolveSceneTheme(state), [state.scene])
  const sceneLocationKey = state.scene.location_id ?? state.scene.location
  const sceneIllustration = useMemo(
    () => sceneIllustrationForTheme(sceneTheme, sceneLocationKey),
    [sceneLocationKey, sceneTheme],
  )
  // Иллюстрация локации отдаётся **только из кеша кампании**: во время игры
  // картинки не генерируются, их готовит ведущий заранее. Шапка проверяет
  // наличие картинки в кеше, чтобы запрашивать только подготовленный файл.
  //
  // Старые сцены могут не иметь канонического location_id. Для них запасной
  // источник иллюстрации — текущая точка карты мира.
  const locationArtId = state.scene.location_id ?? state.worldMap?.currentLocationId ?? ''
  const locationArtUrl = locationArtId
    ? `/api/campaigns/${encodeURIComponent(state.sessionCode)}/locations/${encodeURIComponent(locationArtId)}/illustration`
    : ''
  const joinAttempted = useRef(false)
  const isAdmin = account.role === 'admin'
  const partyIdSet = new Set(state.partyMemberIds?.length ? state.partyMemberIds : state.players.map((player) => player.id))
  const partyPlayers = state.players.filter((player) => partyIdSet.has(player.id))
  // Состояния, концентрация и временные хиты каждого героя — один расчёт на
  // снимок, им пользуются и список отряда, и полоска жизни.
  const heroStatusByHero = useMemo(
    () => Object.fromEntries(partyPlayers.map((player) => [player.id, heroStatusFor(state, player.id)])) as Record<string, HeroStatus>,
    [partyPlayers, state.mechanics?.conditions, state.mechanics?.concentration, state.mechanics?.active_effects, state.mechanics?.temporary_hp],
  )
  const deathState = state.mechanics?.death
  const deadHeroIds = new Set(Object.entries(deathState?.heroes ?? {}).filter(([, fate]) => fate.status === 'dead').map(([id]) => id))
  const fallenHeroes = partyPlayers.filter((player) => deadHeroIds.has(player.id))
  const partyDefeated = deathState?.campaign_status === 'party_defeated'
  const currentMembership = account.campaignMemberships?.find((membership) => membership.campaignId === state.sessionCode)
  const lifecycle = state.mechanics?.campaign_lifecycle
  const lifecycleStatus = lifecycle?.status ?? (partyDefeated ? 'failed' : 'active')
  const partyDefeatReviewed = reviewedPartyDefeat === state.sessionCode
  const showConclusion = ['completed', 'failed', 'archived'].includes(lifecycleStatus)
    && (!partyDefeated || partyDefeatReviewed || fallenHeroes.length === 0)
  const pacing = state.autonomy?.pacing
  const pacingLabels = { breather: 'Передышка', development: 'Развитие', escalation: 'Нарастание', climax: 'Кульминация' } as const
  const lastTravel = state.autonomy?.travel_history?.at(-1)
  // Сервер считает заслуженный уровень, но не выдаёт его сам: выбор подкласса
  // и умений остаётся за игроком. Прогресс виден всегда — принцип 3 запрещает
  // молчаливо неактивные кнопки, поэтому «ещё не набрано» показывается прямо.
  const progression = state.mechanics?.progression
  const reputationStanding = state.autonomy?.reputation_standing ?? []
  const canManageLifecycle = isAdmin || currentMembership?.role === 'owner'
  const persistentCampaign = state.campaignConcept?.campaign_mode === 'persistent'
  const arcChainEnabled = !persistentCampaign && state.campaignConcept?.arc_chain === true
  const accessibleHeroIds = isAdmin && !state.partyTable
    ? partyPlayers.map((player) => player.id)
    : (currentMembership?.heroIds ?? account.heroIds).filter((id) => partyIdSet.has(id))
  const resolvableFallenHeroes = fallenHeroes.filter((hero) => accessibleHeroIds.includes(hero.id))
  const trial = state.mechanics?.crown_trial
  const underGuard = trial?.status === 'held' || trial?.status === 'caught'
  const canOpenDeathScreen = !underGuard && !partyDefeated && !showConclusion && resolvableFallenHeroes.length > 0
  const showDeathScreen = partyDefeated
    ? fallenHeroes.length > 0 && !partyDefeatReviewed
    : canOpenDeathScreen && openDeathCampaign === state.sessionCode
  useEffect(() => {
    if (openDeathCampaign !== null && (!canOpenDeathScreen || openDeathCampaign !== state.sessionCode)) setOpenDeathCampaign(null)
  }, [canOpenDeathScreen, openDeathCampaign, state.sessionCode])
  // Управлять админ может любым героем, но «своим» считается только
  // закреплённый за аккаунтом: на этом различии держится мастер создания.
  const ownedHeroIds = (currentMembership?.heroIds ?? account.heroIds ?? []).filter((id) => partyIdSet.has(id))
  // Своя картинка (этап В5): портрет своего героя и картинка своей вещи;
  // ведущему — любые. Решает сервер, здесь только скрываем лишние кнопки.
  const customImagesWritable = lifecycleStatus === 'active'
  const customImageControls = (target: CustomImageTarget) => {
    if (!customImagesWritable || !(canManageLifecycle || ownedHeroIds.includes(target.heroId))) return null
    const apply = async (result: Promise<{ state: GameState; version?: number }>) => {
      const body = await result
      gameSession.applyImageResponse(state.sessionCode, body)
    }
    return {
      upload: (blob: Blob, key: string) => apply(uploadCustomImage(state.sessionCode, target, blob, key)),
      reset: (key: string) => apply(resetCustomImage(state.sessionCode, target, key)),
    }
  }
  const [selectedHeroId, setSelectedHeroId] = useState(accessibleHeroIds[0])
  const activePlayer = partyPlayers.find((player) => player.id === selectedHeroId && accessibleHeroIds.includes(player.id)) ?? partyPlayers.find((player) => accessibleHeroIds.includes(player.id)) ?? partyPlayers[0] ?? state.players[0]
  const pouches = usePouches(account.id, state.sessionCode, activePlayer && ownedHeroIds.includes(activePlayer.id) && !activePlayer.characterSetupRequired ? activePlayer : undefined)
  const detained = state.guard_case?.phase === 'custody' && state.guard_case.actor_id === activePlayer?.id
  const justice = activePlayer ? worldJustice(state, activePlayer) : undefined
  const mapMode = worldMapMode(state, activePlayer, !!activePlayer && ownedHeroIds.includes(activePlayer.id))
  // При смене героя или партии не показываем даже один кадр прежней карты.
  const [routeAtlas,setRouteAtlas]=useState<{key:string;cityId?:string}>()
  const routeKey=JSON.stringify([account?.id,state.sessionCode,activePlayer?.id])
  const atlasHere=routeAtlas?.key===routeKey
  const view = requestedView === 'world-map' && (mapMode === 'hidden' || (mapMode === 'overview' && !atlasHere)) ? 'room' : requestedView
  useEffect(() => {
    if (requestedView !== view) setView(view)
  }, [requestedView, view])
  const visit = !detained && !justice && merchantSelection && view === 'room' && lifecycleStatus === 'active'
    && activePlayer && accessibleHeroIds.includes(activePlayer.id)
    ? merchantVisit(state, activePlayer, merchantSelection.id)
    : null
  const merchantContext = merchantSelection?.context
  const selectedMerchant = visit && visit.context === merchantContext ? visit.merchant : null
  const [cityShop, setCityShop] = useState<string | null>(null)
  const { clearMerchantView } = gameSession
  useEffect(() => {
    if (merchantSelection && !selectedMerchant) setMerchantSelection(null)
    // Поздний ответ сделки всё ещё обновляет комнату, но не остаётся на следующей витрине.
    if (!cityShop && !selectedMerchant && !merchantBusy && (merchantView || merchantError || merchantNarration)) clearMerchantView()
  }, [cityShop, merchantSelection, selectedMerchant, merchantBusy, merchantView, merchantError, merchantNarration, clearMerchantView])
  // Чей ход и идёт ли бой — считаются один раз: их читают и сигнал хода, и стол ниже.
  const turnActorId = currentTurnActorId(state)
  const turnActorIds = currentTurnActorIds(state)
  const combatActive = combatTurnActive(state)
  const chatMessages = useMemo(() => state.messages.map(message => {
    if (message.speaker === 'player') return message
    const text = hudUnits.describeDistances(message.text)
    return text === message.text ? message : { ...message, text }
  }), [state.messages])
  // Записи боя под строками летописи: плашки бросков и ход врагов по существам.
  const combatChronicleLinks = useCombatChronicleLinks(state.sessionCode, state.messages, state.battleLog ?? NO_BATTLE_LOG)
  const combatBeatsFor = (messageId: string) => {
    const eventIds = combatChronicleLinks.get(messageId)
    if (!eventIds?.length) return null
    const wanted = new Set(eventIds)
    return combatBeatsView(state, (state.battleLog ?? []).filter((event) => wanted.has(event.id)))
  }
  const alertActorName = partyPlayers.find((player) => player.id === turnActorId)?.character ?? 'герой'
  const turnAlertCursor = useRef({ sessionCode: state.sessionCode, actorId: turnActorId })

  const changeLifecycle = async (action: 'pause' | 'resume' | 'complete' | 'archive' | 'chain_arcs' | 'conclude_after_arc') => {
    setLifecycleBusy(true)
    setLifecycleError(null)
    try {
      const response = await fetch(`/api/campaigns/${encodeURIComponent(state.sessionCode)}/lifecycle`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, idempotency_key: `${action}:${crypto.randomUUID()}` }),
      })
      const body = await response.json().catch(() => null) as { error?: string; version?: number; state?: GameState } | null
      if (!response.ok || !body?.state) throw new Error(body?.error || 'Не удалось изменить состояние кампании')
      await switchCampaign(state.sessionCode, { version: body.version, state: body.state })
    } catch (reason) {
      setLifecycleError(reason instanceof Error ? reason.message : 'Не удалось изменить состояние кампании')
    } finally {
      setLifecycleBusy(false)
    }
  }

  const runCampaignControl = async (action: 'rewind_turn' | 'replay_scene') => {
    const question = action === 'rewind_turn'
      ? 'Откатить последний ход целиком? Журнал останется неизменным, но состояние вернётся к началу хода.'
      : 'Переиграть текущую сцену с самого начала? Все ходы, находки и последствия внутри неё будут отменены новым событием.'
    if (!window.confirm(question)) return
    setCampaignControlBusy(true)
    setLifecycleError(null)
    try {
      const response = await fetch(`/api/campaigns/${encodeURIComponent(state.sessionCode)}/controls`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, idempotency_key: `${action}:${crypto.randomUUID()}` }),
      })
      const body = await response.json().catch(() => null) as { error?: string; version?: number; state?: GameState } | null
      if (!response.ok || !body?.state) throw new Error(body?.error || 'Не удалось применить инструмент ведущего')
      await switchCampaign(state.sessionCode, { version: body.version, state: body.state })
    } catch (reason) {
      setLifecycleError(reason instanceof Error ? reason.message : 'Не удалось применить инструмент ведущего')
    } finally {
      setCampaignControlBusy(false)
    }
  }

  const updateCampaignAi = useCallback(async (patch: Partial<CampaignAiSettings>) => {
    if (!campaignAi?.canManage || campaignAiBusy) return
    setCampaignAiBusy(true)
    setCampaignAiError('')
    try {
      const response = await fetch(`/api/campaigns/${encodeURIComponent(state.sessionCode)}/settings`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...campaignAi.settings, ...patch }),
      })
      const body = await response.json().catch(() => null) as CampaignAiSettingsResponse | null
      if (!response.ok || !body?.settings) throw new Error(body?.error || 'Не удалось сохранить настройки ИИ кампании')
      setCampaignAi(body)
    } catch (error) {
      setCampaignAiError(error instanceof Error ? error.message : 'Не удалось сохранить настройки ИИ кампании')
    } finally {
      setCampaignAiBusy(false)
    }
  }, [campaignAi, campaignAiBusy, state.sessionCode])

  const updateCampaignRuleset = useCallback(async (rulesetId: 'dnd_5e_2014' | 'srd_5_2_1') => {
    if (!campaignAi?.ruleset.canChange || campaignAiBusy) return
    setCampaignAiBusy(true)
    setCampaignAiError('')
    try {
      const response = await fetch(`/api/campaigns/${encodeURIComponent(state.sessionCode)}/settings`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...campaignAi.settings,
          rulesetId,
          idempotency_key: globalThis.crypto?.randomUUID?.() ?? `ruleset-${Date.now()}`,
        }),
      })
      const body = await response.json().catch(() => null) as CampaignAiSettingsResponse | null
      if (!response.ok || !body?.ruleset) throw new Error(body?.error || 'Не удалось изменить правила кампании')
      setCampaignAi(body)
    } catch (error) {
      setCampaignAiError(error instanceof Error ? error.message : 'Не удалось изменить правила кампании')
    } finally {
      setCampaignAiBusy(false)
    }
  }, [campaignAi, campaignAiBusy, state.sessionCode])

  /* Домашнее правило — механика, а не настройка ИИ: сервер пишет его событием
     в журнал кампании, поэтому запрос несёт ключ идемпотентности. */
  const updateCampaignHouseRule = useCallback(async (houseRuleId: string, enabled: boolean) => {
    if (!campaignAi?.canManage || campaignAiBusy) return
    setCampaignAiBusy(true)
    setCampaignAiError('')
    try {
      const response = await fetch(`/api/campaigns/${encodeURIComponent(state.sessionCode)}/settings`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...campaignAi.settings,
          houseRules: { [houseRuleId]: enabled },
          idempotency_key: globalThis.crypto?.randomUUID?.() ?? `house-rule-${Date.now()}`,
        }),
      })
      const body = await response.json().catch(() => null) as CampaignAiSettingsResponse | null
      if (!response.ok || !body?.ruleset) throw new Error(body?.error || 'Не удалось изменить домашнее правило')
      setCampaignAi(body)
    } catch (error) {
      setCampaignAiError(error instanceof Error ? error.message : 'Не удалось изменить домашнее правило')
    } finally {
      setCampaignAiBusy(false)
    }
  }, [campaignAi, campaignAiBusy, state.sessionCode])

  useEffect(() => {
    if (state.isNarrating || directorBusy) return
    let active = true
    void getAiHealth().then((health) => { if (active) setAiHealth(health) }).catch(() => { if (active) setAiHealth(null) })
    return () => { active = false }
  }, [state.sessionCode, state.isNarrating, directorBusy, campaignAi?.settings.model])
  const { catalog: characterCreationCatalog, error: characterCreationError, request: requestCatalog, key: catalogKey } =
    useCharacterCatalog(state, Boolean(creatingPlayerId), Boolean(editingPlayerId))
  const wizardCatalog = characterCreationCatalog ?? (state.ruleset_id !== 'dnd_5e_2014' ? aiHealth?.characterCreation : undefined)
  useEffect(() => {
    const controller = new AbortController()
    setCampaignAi(null)
    setCampaignAiError('')
    // До выбора кампании кода сессии ещё нет, и запрос уходил на
    // `/api/campaigns//settings` — 404 в консоли на каждой загрузке страницы.
    // Пустой код — это не «кампания без настроек», а «кампании ещё нет»:
    // спрашивать сервер не о чем, и карточка настроек в этот момент не
    // показывается вовсе. Возврат стоит **после** сброса состояния: иначе на
    // выходе из кампании в интерфейсе осталась бы карточка прежней.
    if (view !== 'settings') return () => controller.abort()
    if (!state.sessionCode) return () => controller.abort()
    void fetch(`/api/campaigns/${encodeURIComponent(state.sessionCode)}/settings`, { signal: controller.signal })
      .then(async (response) => {
        const body = await response.json().catch(() => null) as CampaignAiSettingsResponse | null
        if (!response.ok || !body?.settings) throw new Error(body?.error || 'Не удалось загрузить настройки ИИ кампании')
        setCampaignAi(body)
      })
      .catch((error) => {
        if (error instanceof DOMException && error.name === 'AbortError') return
        setCampaignAiError(error instanceof Error ? error.message : 'Не удалось загрузить настройки ИИ кампании')
      })
    return () => controller.abort()
  }, [state.sessionCode, state.state_version, view])
  useEffect(() => {
    const requestedRoom = requestedRoomAtEntry.current
    const roomLoaded = requestedRoom
      && state.sessionCode.toUpperCase() === requestedRoom
      && state.campaign !== 'Загрузка кампании…'
    if (roomLoaded) setCampaignsOpen(false)
  }, [state.campaign, state.sessionCode])
  useEffect(() => {
    const requestedRoom = new URLSearchParams(window.location.search).get('room')?.toUpperCase()
    if (!requestedRoom || joinAttempted.current) return
    if (isAdmin) {
      if (new URLSearchParams(location.hash.slice(1)).has('invite')) history.replaceState(null, '', location.pathname + location.search)
      return
    }
    joinAttempted.current = true
    const existingMembership = account.campaignMemberships?.some((membership) => membership.campaignId === requestedRoom)
    if (existingMembership) {
      history.replaceState(null, '', `${location.pathname}?room=${encodeURIComponent(requestedRoom)}`)
      void switchCampaign(requestedRoom)
        .then(() => setCampaignsOpen(false))
        .catch((error) => setJoinError(error instanceof Error ? error.message : 'Не удалось открыть кампанию'))
      return
    }
    void (async () => {
      try {
        const inviteToken = new URLSearchParams(window.location.hash.replace(/^#/, '')).get('invite')
        if (!inviteToken) throw new Error('Для входа нужна действующая ссылка-приглашение')
        history.replaceState(null, '', `${location.pathname}?room=${encodeURIComponent(requestedRoom)}`)
        const response = await fetch(`/api/campaigns/${encodeURIComponent(requestedRoom)}/join`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ invite_token: inviteToken }),
        })
        const body = await response.json().catch(() => null) as { error?: string; hero_ids?: string[] } | null
        if (!response.ok) throw new Error(body?.error || 'Не удалось присоединиться к кампании')
        await onAccountRefresh()
        await switchCampaign(requestedRoom)
        setCampaignsOpen(false)
        setHeroWizardDismissed(false)
      } catch (error) {
        setJoinError(error instanceof Error ? error.message : 'Не удалось присоединиться к кампании')
      }
    })()
  }, [account.campaignMemberships, isAdmin, onAccountRefresh, switchCampaign])
  useEffect(() => {
    // Мастер открывается сам только для героя, закреплённого за этим аккаунтом.
    // У администратора accessibleHeroIds — весь отряд, и прежнее условие
    // затягивало его в бесконечную цепочку чужих мест без выхода.
    // Во время боя сервер не принимает импорт и повышение уровня.
    if (titleOpen || labEntry.requested || combatActive || state.partyTable && !state.partyTable.met) return
    const pendingHero = partyPlayers.find((hero) => ownedHeroIds.includes(hero.id) && hero.characterSetupRequired)
    if (pendingHero && creatingPlayerId == null && editingPlayerId == null && !heroWizardDismissed) {
      if (pendingHero.characterSetupStage === 'leveling') {
        setEditorInitialTab('advancement')
        setEditorRequestLevelUp(false)
        setEditingPlayerId(pendingHero.id)
      }
      else setCreatingPlayerId(pendingHero.id)
    }
  }, [titleOpen, labEntry, combatActive, creatingPlayerId, editingPlayerId, heroWizardDismissed, ownedHeroIds, partyPlayers, state.partyTable])
  useEffect(() => {
    window.localStorage.setItem(UI_SCALE_KEY, String(uiScale))
    /* Масштаб живёт на корне документа, а не на `.app`: шкала кегля объявлена
       в `:root`, и подстановка `calc(13px * var(--ui-readable-scale))` считается
       там же. Пока переменную ставили на `.app`, при вычислении шкалы её ещё не
       было, и настройка не действовала ни на что. Заодно её видят экраны вне
       `.app` — вход, гибель отряда, модальные окна. */
    document.documentElement.style.setProperty('--ui-readable-scale', String(uiScale / 100))
  }, [uiScale])
  useEffect(() => { window.localStorage.setItem('skazanie-auto-attack-roll', String(autoAttackRoll)) }, [autoAttackRoll])
  useEffect(() => { window.localStorage.setItem(SCENIC_BACKDROP_KEY, String(scenicBackdrop)) }, [scenicBackdrop])
  useEffect(() => { window.localStorage.setItem(BOARD_LIGHTING_KEY, String(boardLighting)) }, [boardLighting])
  useEffect(() => { window.localStorage.setItem(COMBAT_ANIMATIONS_KEY, String(combatAnimations)) }, [combatAnimations])
  useEffect(() => { window.localStorage.setItem(NARRATION_VOICE_KEY, voiceMode) }, [voiceMode])
  useEffect(() => { window.localStorage.setItem(ACTION_HINTS_KEY, String(actionHintsEnabled)) }, [actionHintsEnabled])
  // Список голосов в Chrome приезжает событием, а не первым вызовом. Подписка
  // снимается вместе с компонентом — вместе с ней смолкает и сама озвучка.
  useEffect(() => {
    const stop = observeVoices(setNarrationVoices)
    return () => {
      stop()
      cancelNarration()
    }
  }, [])
  // Автоозвучка читает только завершённый нарратив. Стриминговые куски сюда не
  // попадают: сообщение появляется в ленте уже целым, и голос не заикается.
  const spokenMessageId = useRef<string | null>(null)
  const spokenRoom = useRef('')
  useEffect(() => cancelNarration, [state.sessionCode])
  useEffect(() => {
    if (!latestNarratorMessage) return
    if (spokenRoom.current !== state.sessionCode) {
      // Не зачитываем историю заново при входе или смене партии.
      spokenRoom.current = state.sessionCode
      spokenMessageId.current = latestNarratorMessage.id
      return
    }
    if (spokenMessageId.current === latestNarratorMessage.id) return
    spokenMessageId.current = latestNarratorMessage.id
    // Новая запись не сбрасывает ручную паузу в хронике или диалоге.
    if (!shouldAutoSpeak(latestNarratorMessage, voiceMode) || hasPausedVoice()) return
    if (view !== 'room' || !canReadInChronicle(latestNarratorMessage.id)) return
    if (narrationVoice) narration.play(latestNarratorMessage.id, latestNarratorMessage.text, 'narrator', narrationVoice)
  }, [latestNarratorMessage, voiceMode, narrationVoice, state.sessionCode, view])
  useEffect(() => {
    const restoreTitle = () => {
      if (!document.hidden) document.title = normalDocumentTitle.current
    }
    document.addEventListener('visibilitychange', restoreTitle)
    return () => {
      document.removeEventListener('visibilitychange', restoreTitle)
      document.title = normalDocumentTitle.current
    }
  }, [])
  useEffect(() => {
    // Хранит настройки App (`updateAudioSettings`): у движка фона только
    // музыка, и своя запись затёрла бы выбор эффектов.
    const audio = createAtmosphereAudio({ settings: atmosphereSettings, storage: null })
    atmosphereAudioRef.current = audio
    const removeUnlockListeners = () => {
      window.removeEventListener('pointerdown', unlock)
      window.removeEventListener('keydown', unlock)
    }
    const unlock = () => {
      void audio.unlock().then((unlocked) => {
        if (unlocked) removeUnlockListeners()
      })
    }
    // Браузер разрешает Web Audio только после жеста. Никакого модального
    // приглашения: первое обычное действие за столом мягко включает атмосферу.
    window.addEventListener('pointerdown', unlock)
    window.addEventListener('keydown', unlock)
    return () => {
      removeUnlockListeners()
      if (atmosphereAudioRef.current === audio) atmosphereAudioRef.current = null
      void audio.dispose()
    }
  }, [])
  useEffect(() => {
    // Громкий контакт в бою на миг приглушает атмосферную петлю.
    const audio = createCombatAudio({ volume: atmosphereSettings.effectsVolume, muted: atmosphereSettings.effectsMuted, onDuck: ({ depth, holdMs }) => atmosphereAudioRef.current?.duck(depth, holdMs / 1000) })
    setCombatAudio(audio)
    const unlock = () => { void audio.unlock() }
    window.addEventListener('pointerdown', unlock)
    window.addEventListener('keydown', unlock)
    return () => {
      window.removeEventListener('pointerdown', unlock)
      window.removeEventListener('keydown', unlock)
      void audio.dispose()
    }
  }, [])
  // Эффекты слушают только свои ручки: выключенная музыка их не глушит.
  useEffect(() => {
    if (!combatAudio) return
    if (combatAudio.getSettings().muted !== atmosphereSettings.effectsMuted) combatAudio.setMuted(atmosphereSettings.effectsMuted)
    combatAudio.setVolume(atmosphereSettings.effectsVolume)
  }, [combatAudio, atmosphereSettings.effectsVolume, atmosphereSettings.effectsMuted])
  useEffect(() => {
    const audio = atmosphereAudioRef.current
    if (!audio) return
    const current = audio.getSettings()
    if (current.muted !== atmosphereSettings.muted) audio.setMuted(atmosphereSettings.muted)
    if (current.ambientVolume !== atmosphereSettings.ambientVolume) audio.setAmbientVolume(atmosphereSettings.ambientVolume)
  }, [atmosphereSettings.ambientVolume, atmosphereSettings.muted])
  useEffect(() => { combatAudio?.cancel() }, [combatAudio, view, state.sessionCode])
  useEffect(() => {
    if (!combatAudio) return
    // Отклик кнопок и вкладок — один делегированный слушатель на всё
    // приложение, включая окна в порталах. Перехват (capture), чтобы
    // stopPropagation внутри кнопки не глушил звук. Что звучит, решает
    // `actionAudioKeyForElement`: `data-sound` переопределяет, отключённое молчит.
    const onClick = (event: MouseEvent) => {
      const target = event.target instanceof Element ? event.target : null
      const key = actionAudioKeyForElement(target)
      if (key) void combatAudio.playAction(key)
    }
    document.addEventListener('click', onClick, true)
    return () => document.removeEventListener('click', onClick, true)
  }, [combatAudio])
  const playDiceSettled = useCallback(() => { void combatAudio?.playAction('dice:roll') }, [combatAudio])
  useEffect(() => {
    const cursor = turnAlertCursor.current
    if (cursor.sessionCode !== state.sessionCode) {
      cursor.sessionCode = state.sessionCode
      cursor.actorId = turnActorId
      document.title = normalDocumentTitle.current
      return
    }
    if (cursor.actorId === turnActorId) return
    const previousActorId = cursor.actorId
    cursor.actorId = turnActorId
    // Звук хода — у видимой вкладки; скрытую будят заголовок и уведомление ниже.
    const turnSound = turnStartAudioKey({ previousActorId, actorId: turnActorId, combatActive, controlledActorIds: accessibleHeroIds })
    if (turnSound) void combatAudio?.playAction(turnSound)
    if (!combatActive || !accessibleHeroIds.includes(turnActorId)) {
      if (document.hidden) document.title = normalDocumentTitle.current
      return
    }
    if (!document.hidden) return

    document.title = `⚔ Твой ход — ${alertActorName}`
    if (!('Notification' in window) || Notification.permission !== 'granted') return
    try {
      const notification = new Notification('Твой ход в «Сказании»', {
        body: `${alertActorName} может действовать.`,
        tag: `skazanie-turn:${state.sessionCode}`,
      })
      notification.onclick = () => {
        window.focus()
        notification.close()
      }
      window.setTimeout(() => notification.close(), 12_000)
    } catch {
      // Заголовок и звук остаются корректным fallback даже при сбое API ОС.
    }
  }, [accessibleHeroIds, alertActorName, combatActive, combatAudio, turnActorId, state.sessionCode])
  useEffect(() => {
    atmosphereAudioRef.current?.setMood(normalizeAtmosphereMood(sceneTheme), 1.8)
  }, [sceneTheme])
  // Громкость фона до стола. Тема остаётся прежней — своей музыки у этих
  // экранов пока нет, — но играть её в полный голос, пока игрок выбирает
  // кампанию или лепит героя, неуместно.
  useEffect(() => {
    const screen = atmosphereScreenFor({
      authenticated: true,
      campaignListOpen: titleOpen || campaignsOpen,
      worldWizardOpen,
      heroWizardOpen: Boolean(creatingPlayerId),
    })
    atmosphereAudioRef.current?.setScreenAttenuation(atmosphereScreenAttenuation(screen))
    // Музыка мастеров: файл начинает качаться только сейчас, при заходе, и
    // останавливается при уходе с экрана.
    screenMusicRef.current?.setScreen(screen)
  }, [titleOpen, campaignsOpen, worldWizardOpen, creatingPlayerId])
  useEffect(() => {
    const music = createScreenMusic({ ambientVolume: atmosphereSettings.ambientVolume, muted: atmosphereSettings.muted })
    screenMusicRef.current = music
    return () => {
      if (screenMusicRef.current === music) screenMusicRef.current = null
      music.dispose()
    }
  }, [])
  useEffect(() => {
    screenMusicRef.current?.setSettings({ ambientVolume: atmosphereSettings.ambientVolume, muted: atmosphereSettings.muted })
  }, [atmosphereSettings.ambientVolume, atmosphereSettings.muted])
  useEffect(() => {
    atmosphereAudioRef.current?.setWaiting(state.isNarrating)
  }, [state.isNarrating])
  useEffect(() => {
    // Плашка смены сцены сравнивает два снимка: первая загрузка кампании и
    // смена комнаты — не переход, объявлять там нечего.
    const notice = sceneTransitionNotice(previousSceneState.current, state)
    previousSceneState.current = state
    if (notice) {
      setSceneNotice((current) => current?.key === notice.key ? current : notice)
      setLeavePickerOpen(false)
    }
  }, [state.sessionCode, state.scene.location_id, state.scene.location])
  const combatUnderway = Boolean(state.mechanics?.combat?.active)
  const atCourt = !!activePlayer && state.awaiting_departure?.includes(activePlayer.id) === true
  const travelBlocked = atCourt || detained || !!justice || state.isNarrating
    || directorBusy
    || Boolean(pendingTacticalCommand)
    || Boolean(activePlayer?.characterSetupRequired)
    || tacticalBusy
    || Boolean(state.pendingCheck || state.pendingAction)
    || combatUnderway
    || Boolean(state.law?.encounter)
    || lifecycleStatus !== 'active'
    || partyDefeated
  useEffect(() => {
    // Выбор пути закрывается, когда сервер уже ждёт другое решение или команда
    // ещё выполняется: скрытая отправка второго действия дала бы тихий отказ.
    if (travelBlocked) setLeavePickerOpen(false)
  }, [travelBlocked])
  const closeSceneNotice = useCallback(() => setSceneNotice(null), [])
  useEffect(() => {
    if (!accessibleHeroIds.includes(selectedHeroId)) setSelectedHeroId(accessibleHeroIds[0])
  }, [state.sessionCode, state.partyMemberIds?.join(',')])
  useEffect(() => {
    if (!replacementEditorId || deadHeroIds.has(replacementEditorId)) return
    setOpenDeathCampaign(null)
    setEditingPlayerId(replacementEditorId)
    setReplacementEditorId(null)
  }, [replacementEditorId, state.state_version])
  useEffect(() => {
    const ready = Boolean(state.sessionCode && state.campaign !== 'Загрузка кампании…')
    const levels = Object.fromEntries(state.players.map((player) => [player.id, player.level]))
    const cursor = levelUpCursor.current
    if (cursor.sessionCode !== state.sessionCode || !ready || !cursor.ready) {
      levelUpCursor.current = { sessionCode: state.sessionCode, ready, levels }
      if (cursor.sessionCode !== state.sessionCode) setLevelUpCelebration(null)
      return
    }

    const visibleEvents = (combatVisualBatch?.events ?? []).filter((event) => (
      event.visibility !== 'gm_only' && event.visibility !== 'npc_private'
    ))
    const confirmed = confirmedLevelUps(cursor.levels, state.players, visibleEvents)
    levelUpCursor.current = { sessionCode: state.sessionCode, ready, levels }
    const unseen = confirmed.find((entry) => (
      window.localStorage.getItem(levelUpSeenKey(state.sessionCode, entry.playerId, entry.level)) !== 'true'
    ))
    if (!unseen) return
    // Запоминаем показ при открытии: повторный SSE snapshot и reload не должны
    // превращать одно серверное повышение в несколько празднований.
    window.localStorage.setItem(levelUpSeenKey(state.sessionCode, unseen.playerId, unseen.level), 'true')
    setLevelUpCelebration(unseen)
  }, [combatVisualBatch?.id, state.campaign, state.players, state.sessionCode])

  const [overviewFor, setOverviewFor] = useState<string | null>(null)
  const navigate = (next: View) => {
    if (next === 'world-map' && mapMode !== 'classic') {
      if (mapMode === 'hidden') return
      setOverviewFor(JSON.stringify([account.id, state.sessionCode, activePlayer.id]))
      setClosedWorld(null)
      setMobilePane('scene')
      next = 'room'
    }
    setLeavePickerOpen(false)
    setRouteAtlas(undefined)
    const url = new URL(window.location.href)
    if (next === 'combat-lab') url.searchParams.set('combatLab', '1')
    else {
      url.searchParams.delete('combatLab')
      url.searchParams.delete('sandbox')
      url.searchParams.delete('labRoom')
    }
    window.history.replaceState(null, '', url)
    // Пока загружается новый раздел, текущий остаётся на экране.
    startTransition(() => {
      setSettingsRoom(next === 'settings' && view === 'room' ? state.sessionCode : null)
      setView(next)
    })
    // Шторка разделов на телефоне (≤ 760px, `mockup-pages.css`) закрывается переходом.
    if (window.innerWidth <= 760) setSidebarCollapsed(true)
  }
  // Витрина открывается только из разговора. Перед запросом цен снова сверяем обе позиции.
  // Узкое меню при этом сворачивается — иначе на телефоне оно перекроет окно.
  const openMerchant = (merchantId: string) => {
    if (view !== 'room' || tacticalBusy || merchantBusy || directorBusy || state.isNarrating || !activePlayer
      || !accessibleHeroIds.includes(activePlayer.id) || lifecycleStatus !== 'active') return
    const next = merchantVisit(state, activePlayer, merchantId)
    if (!next) return
    setMerchantSelection({ id: merchantId, context: next.context })
    if (window.innerWidth <= 680) setSidebarCollapsed(true)
  }
  // Единственный писатель настроек звука: движки фона и эффектов получают
  // значения из состояния эффектами выше, а в localStorage пишет только он.
  const updateAudioSettings = useCallback((patch: AudioMixPatch & { mixerIntroDone?: boolean }) => {
    setAtmosphereSettings((current) => saveAtmosphereSettings(normalizeAtmosphereSettings({ ...current, ...patch })))
  }, [])
  const previewMusic = useCallback(() => atmosphereAudioRef.current?.preview() ?? Promise.resolve(false), [])
  const previewEffects = useCallback(() => combatAudio?.preview() ?? Promise.resolve(false), [combatAudio])
  const changeEffectsMuted = (effectsMuted: boolean) => updateAudioSettings({ effectsMuted })
  const audioPlaceLabel = ATMOSPHERE_MOOD_LABELS[normalizeAtmosphereMood(sceneTheme)]
  const requestTurnNotifications = async () => {
    if (!('Notification' in window)) {
      setNotificationPermission('unsupported')
      return
    }
    if (Notification.permission !== 'default') {
      setNotificationPermission(Notification.permission)
      return
    }
    try {
      setNotificationPermission(await Notification.requestPermission())
    } catch {
      setNotificationPermission(Notification.permission)
    }
  }
  const updateTypingPresence = useCallback((actorId: string, typing: boolean) => {
    if (!state.sessionCode || !actorId) return
    void fetch(`/api/campaigns/${encodeURIComponent(state.sessionCode)}/presence/typing`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ actor_id: actorId, typing }),
    }).catch(() => undefined)
  }, [state.sessionCode])
  const waitingTable = state.partyTable && !state.partyTable.met ? state.partyTable : null
  const prologue = useAstohanPrologue(state, account.id,
    (!state.partyTable || (waitingTable?.started && !waitingTable.members[waitingTable.me ?? -1]?.arrived))
    && !titleOpen && view !== 'combat-lab' && (waitingTable || view === 'room') && lifecycleStatus === 'active' && !combatActive && connectionState !== 'revoked'
    && !campaignsOpen && !creatingPlayerId && !editingPlayerId && !state.pendingCheck && !state.pendingAction
    && !state.agentInteraction && activePlayer && ownedHeroIds.includes(activePlayer.id) ? activePlayer.id : undefined)
  const [worldSession, setWorldSession] = useState<string | null>(null)
  const [closedWorld, setClosedWorld] = useState<string | null>(null)
  const campCombat = !atCourt && worldCampActive(state)
  const worldKey = !titleOpen && !atCourt && activePlayer && ownedHeroIds.includes(activePlayer.id) && (campCombat || justice || worldAvailable(state, activePlayer))
    && view === 'room' && lifecycleStatus === 'active' && connectionState === 'connected'
    && !waitingTable && !prologue && (!underGuard || justice?.crown) && !partyDefeated && !deadHeroIds.has(activePlayer.id)
    && (campCombat || worldSession || !pendingTacticalCommand || justice) && (campCombat || !state.agentInteraction || worldVote(state.agentInteraction) || (justice?.crown && state.agentInteraction.crownTrial))
    && !campaignsOpen && !creatingPlayerId && !editingPlayerId
    ? JSON.stringify([account.id, state.sessionCode, activePlayer.id]) : null
  const worldOpen = Boolean(worldKey && (campCombat || justice || !leavePickerOpen && (closedWorld !== worldKey || worldSession === worldKey)))
  const worldAssaultVote = Boolean(worldOpen && !justice?.venue && worldVote(state.agentInteraction, campCombat)?.scenarioHostility)
  const venue = justice?.venue
  const roaming = Boolean(worldOpen && !campCombat && !venue && !cityShop && !state.agentInteraction)
  // Когда фокус у 3D-документа, он пересылает разрешённые клавиши через OpenWorldParty.
  // На основной странице Tab остаётся обычной навигацией, если фокус уже на элементе управления.
  useEffect(() => {
    if (titleOpen || !state.sessionCode || !['room','characters','inventory','tasks'].includes(view)) return
    const handle = (event: KeyboardEvent) => {
      if (!acceptsFieldKey(event) || event.ctrlKey || event.shiftKey || event.metaKey ||
        document.querySelector('dialog[open]:not(.open-world-party),[role="dialog"][aria-modal="true"],[role="alertdialog"],.hud-tip-guide-panel')) return
      if (event.code === 'Tab' && event.target instanceof Element && event.target.closest('button,a,summary,[role="button"],input,select,[role="tab"]')) return
      const section = fieldSection(event.code)
      if (view === 'room' && event.code === 'KeyM' && !worldOpen && mapMode !== 'hidden') {
        event.preventDefault()
        navigate('world-map')
        return
      }
      if (!section || section === 'spells' || section === 'reactions' || worldOpen) return
      event.preventDefault()
      navigate(view === section ? 'room' : section)
    }
    window.addEventListener('keydown',handle)
    return () => window.removeEventListener('keydown',handle)
  }, [titleOpen,view,worldOpen,mapMode,state.sessionCode,activePlayer?.id])
  useEffect(() => { setCityShop(null) }, [worldOpen, worldKey, venue])
  // Открываем город, только когда сервер принял ответ именно этого героя.
  const [leavingCourt, setLeavingCourt] = useState<string | null>(null)
  useEffect(() => {
    if (worldOpen && worldKey) {
      setWorldSession(worldKey)
      setOverviewFor(null)
      setLeavingCourt(null)
    } else if (!worldOpen) setWorldSession(null)
  }, [worldOpen, leavingCourt, worldKey, venue, campCombat, overviewFor])
  useEffect(() => { setLeavingCourt(null) }, [account.id, state.sessionCode, activePlayer?.id])
  if (labEntry.requested && view === 'combat-lab') {
    return <div className="app no-campaign"><main className="game-main">
      <button className="combat-lab-back" onClick={() => location.assign('/')}>Главное меню</button>
      <CombatLabView nonAdmin={!isAdmin} guest={Boolean(account.guest)} roomCode={labEntry.roomCode}
        combatAudio={combatAudio ?? undefined} soundMuted={atmosphereSettings.effectsMuted}
        onSoundMutedChange={changeEffectsMuted} />
    </main></div>
  }
  if (titleOpen) {
    const enter = () => {
      const url = new URL(location.href)
      url.searchParams.delete('menu')
      url.searchParams.delete('setup')
      if (!url.searchParams.has('room') && state.sessionCode) url.searchParams.set('room', state.sessionCode)
      history.replaceState(null, '', url)
      setTitleOpen(false)
    }
    const choose = (create: boolean) => {
      setStartWizard(create)
      setCampaignsOpen(true)
    }
    if (campaignsOpen) return <div className="app no-campaign">
      <CampaignModal initialWizard={startWizard} invitation={!isAdmin && <TitleInvitation />}
        friendsMode={friendsMode} state={state} canCreate={!account.guest} rulesets={aiHealth?.installedRulesets}
        onSwitch={async (code, room) => { await switchCampaign(code, room); enter() }}
        onAccountRefresh={onAccountRefresh} onCreateHero={setCreatingPlayerId}
        onWizardChange={setWorldWizardOpen} onClose={() => setCampaignsOpen(false)} />
    </div>
    return <TitleMenu canCreate={!account.guest}
      canResume={Boolean(state.sessionCode && activePlayer && (isAdmin || accessibleHeroIds.length) && connectionState === 'connected')}
      onResume={enter} onStart={() => choose(true)} onLobby={() => choose(false)} onLogout={onLogout}
      settings={<>
        <AudioMixControls settings={atmosphereSettings} placeLabel={audioPlaceLabel} onChange={updateAudioSettings}
          onPreviewMusic={previewMusic} onPreviewEffects={previewEffects} />
        <label>Масштаб интерфейса · {uiScale} %
          <input type="range" min={UI_SCALE_MIN} max={UI_SCALE_MAX} step={5} value={uiScale}
            onChange={event => setUiScale(Number(event.target.value))} />
        </label>
      </>} />
  }
  if (prologue) return prologue

  // Без выбранной кампании игровую комнату рисовать нечем: раньше её место
  // занимал демо-мир, и новый аккаунт попадал в чужую историю. Проверка стоит
  // после всех хуков и до первого обращения к activePlayer.
  if (!state.sessionCode || !activePlayer) {
    if (isAdmin && view === 'combat-lab') return <div className="app no-campaign"><main className="game-main"><button className="combat-lab-back" onClick={() => navigate('room')}>Вернуться к кампаниям</button><CombatLabView combatAudio={combatAudio ?? undefined} soundMuted={atmosphereSettings.effectsMuted} onSoundMutedChange={changeEffectsMuted} /></main></div>
    const loadingCampaign = state.campaign === 'Загрузка кампании…' && connectionState !== 'offline' && connectionState !== 'revoked' && !joinError
    return (
      <div className="app no-campaign">
        <main className="game-main">
          <div className="campaign-empty-screen" aria-busy={loadingCampaign}>
            <ScrollText size={40} />
            <h1>{loadingCampaign ? 'Загружаем кампанию…' : joinError ? 'Не удалось занять место героя' : 'Кампания ещё не выбрана'}</h1>
            <p>{loadingCampaign ? 'Восстанавливаем сохранённую сцену и героев.' : joinError || (account.guest ? 'Откройте кампанию, в которую вас пригласили.' : 'Создайте новый мир — рассказчик придумает его и напишет пролог — либо откройте кампанию, в которую вас пригласили.')}</p>
            {joinError && <small className="campaign-join-explanation">Если все герои уже разобраны, попросите владельца создать кампанию с дополнительным местом. Войти без места героя нельзя.</small>}
            <button className="primary game-action is-primary" onClick={() => setCampaignsOpen(true)}><Plus size={16} />Кампании</button>
            {isAdmin && <button className="game-action" onClick={() => { setCampaignsOpen(false); navigate('combat-lab') }}><Swords size={16} />Автобой и эффекты</button>}
            <button className="game-action" onClick={onLogout}>Выйти из аккаунта</button>
          </div>
          {campaignsOpen && <CampaignModal invitation={!isAdmin && <TitleInvitation />} friendsMode={friendsMode} state={state} canCreate={!account.guest} rulesets={aiHealth?.installedRulesets} onSwitch={switchCampaign} onAccountRefresh={onAccountRefresh} onCreateHero={setCreatingPlayerId} onWizardChange={setWorldWizardOpen} onClose={() => setCampaignsOpen(false)} />}
        </main>
      </div>
    )
  }
  if (!isAdmin && currentMembership && accessibleHeroIds.length === 0) {
    return (
      <div className="app no-campaign">
        <main className="game-main">
          <div className="campaign-empty-screen">
            <Users size={40} />
            <h1>Все герои разобраны</h1>
            <p>Вы вошли в кампанию «{state.campaign}», но за вашим аккаунтом не закреплён герой. Игровые действия и скрытые сведения недоступны.</p>
            <button className="primary game-action is-primary" onClick={() => setCampaignsOpen(true)}><ScrollText size={16} />Кампании</button>
            <button className="game-action" onClick={onLogout}>Выйти из аккаунта</button>
          </div>
          {campaignsOpen && <CampaignModal invitation={!isAdmin && <TitleInvitation />} friendsMode={friendsMode} state={state} canCreate={!account.guest} rulesets={aiHealth?.installedRulesets} onSwitch={switchCampaign} onAccountRefresh={onAccountRefresh} onCreateHero={setCreatingPlayerId} onWizardChange={setWorldWizardOpen} onClose={() => setCampaignsOpen(false)} />}
        </main>
      </div>
    )
  }

  const turnPlayer = partyPlayers.find((player) => player.id === turnActorId)
  const turnEnemy = state.enemies?.find((enemy) => enemy.id === turnActorId)
  const turnSummon = state.actors?.find((actor) => actor.id === turnActorId && actor.alive)
  const turnActorName = turnPlayer?.character ?? turnSummon?.name ?? turnEnemy?.name ?? 'участник боя'
  const mapActorId = combatActive
    ? turnActorIds.includes(activePlayer.id) ? activePlayer.id : turnActorId
    : activePlayer.id
  // Формулировка не случайная: её разбирает тот же словарь ухода
  // (`server/party-exit-intent.mjs`), которым сервер решает, открывать ли
  // голосование. Кнопка отправляет ровно то намерение, которое игрок мог бы
  // написать словами, — своего скрытого канала у неё нет, и переход всё равно
  // исполняет сервер по результату голосования.
  const leaveWithoutDestination = () => {
    if (travelBlocked) return
    void submitAction(`Предлагаю покинуть локацию «${state.scene.location || state.scene.title}»`, activePlayer.id)
      .then((outcome) => { if (outcome.ok) {setLeavePickerOpen(false);if(view==='world-map')navigate('room')} })
  }
  const openRoutes = (cityId?:string, full=false) => {
    if (mapMode==='hidden') return
    if (!roadAtlasAvailable(state.worldMap) || (!full && !cityId && window.matchMedia('(max-width:760px)').matches)) {
      if (!travelBlocked) {
        if(worldOpen)setClosedWorld(null)
        setLeavePickerOpen(true)
      }
      return
    }
    setLeavePickerOpen(false)
    if(worldOpen)setClosedWorld(null)
    setRouteAtlas({key:routeKey,cityId})
    setView('world-map')
  }
  // Сначала — куда. Кнопка открывает выбор пункта назначения по карте мира;
  // уйти «куда глаза глядят» по-прежнему можно, но как осознанный выбор, а не
  // как единственный.
  const proposeLeaveLocation = () => {
    if (travelBlocked) return
    if (mapMode!=='hidden' && roadAtlasAvailable(state.worldMap) && !window.matchMedia('(max-width:760px)').matches) openRoutes()
    else setLeavePickerOpen((current) => !current)
  }
  const proposeTravelFromBoard = (action: string) => {
    if (travelBlocked) return
    void submitAction(action, activePlayer.id)
      .then((outcome) => { if (outcome.ok) setLeavePickerOpen(false) })
  }
  const mapHero = partyPlayers.find((player) => player.id === mapActorId)
  const bestiaryReader = ownedHeroIds.includes(activePlayer.id) && !activePlayer.characterSetupRequired
    && connectionState !== 'revoked' && lifecycleStatus === 'active'
    ? { accountId: account.id, campaignId: state.sessionCode, actorId: activePlayer.id, character: activePlayer.character, version: state.state_version ?? 0 }
    : undefined
  const mapSummon = state.actors?.find((actor) => actor.id === mapActorId && actor.alive)

  const canControlHero = Boolean(mapHero && partyIdSet.has(mapActorId) && (isAdmin || accessibleHeroIds.includes(mapActorId)))
  // Лист героя внизу — свой, пока ходит чужой. Прежде второй игрок в чужой ход
  // видел портрет, хиты и движение того, кто ходит (плейтест 2026-10-02), и
  // свой лист мог открыть только дождавшись очереди.
  const hudHero = mapHero && canControlHero ? mapHero : activePlayer
  const summonControllerIds = mapSummon ? [mapSummon.ownerId, mapSummon.controllerId] : []
  const canControlSummon = Boolean(mapSummon && mapSummon.faction === 'party' && (isAdmin || summonControllerIds.some((id) => accessibleHeroIds.includes(id))))
  const canAct = !worldAssaultVote && !underGuard && !tacticalBusy && !directorBusy && !pendingTacticalCommand && !mapHero?.characterSetupRequired && lifecycleStatus === 'active' && !partyDefeated && !deadHeroIds.has(mapActorId) && (canControlHero || canControlSummon)
  const openHeroEditor = (heroId: string, intent: 'sheet' | 'development' | 'levelup' | 'spells' = 'sheet') => {
    if (!accessibleHeroIds.includes(heroId)) return
    if (characterCreationError) requestCatalog()
    const hero = state.players.find((player) => player.id === heroId)
    setHeroWizardDismissed(false)
    if (hero?.characterSetupRequired && hero.characterSetupStage !== 'leveling') setCreatingPlayerId(heroId)
    else {
      const stagedSetup = hero?.characterSetupStage === 'leveling'
      setEditorInitialTab(stagedSetup ? 'advancement' : intent === 'spells' ? 'spells' : intent === 'sheet' ? 'sheet' : 'advancement')
      setEditorRequestLevelUp(!stagedSetup && intent === 'levelup')
      setEditingPlayerId(heroId)
    }
  }
  const reactionWindow = state.mechanics?.combat?.reaction_window ?? null
  const setupTurnHero = combatActive && partyPlayers.find((hero) =>
    hero.characterSetupRequired && hero.characterSetupStage === 'leveling' && ownedHeroIds.includes(hero.id)
    && (reactionWindow ? reactionWindow.actor_id === hero.id : turnActorIds.includes(hero.id)))
  const needsHeroSetup = Boolean(setupTurnHero || (!combatActive && activePlayer.characterSetupRequired))
  const reactionActor = reactionWindow ? [...state.players, ...(state.actors ?? [])].find((actor) => actor.id === reactionWindow.actor_id) : null
  const reactionSource = reactionWindow ? [...state.players, ...(state.actors ?? []), ...(state.enemies ?? [])].find((actor) => actor.id === reactionWindow.source_actor_id) : null
  const reactionBeneficiaries = [...state.players, ...(state.actors ?? []).filter((actor) => actor.faction === 'party')]
    .filter((actor) => ('alive' in actor ? actor.alive !== false : actor.hp > 0))
    .map((actor) => ({ id: actor.id, name: 'character' in actor ? actor.character : actor.name }))
  // Круги, где у отвечающего героя осталась ячейка: из них выбирается усиление.
  const reactionSlotLevels = reactionWindow
    ? Object.entries(state.mechanics?.resources?.[reactionWindow.actor_id] ?? {})
      .map(([resource, pool]) => ({ level: Number(/^spell_slots_(\d)$/u.exec(resource)?.[1] ?? 0), current: Number(pool?.current ?? 0) }))
      .filter((entry) => entry.level > 0 && entry.current > 0)
      .map((entry) => entry.level)
      .sort((left, right) => left - right)
    : []
  const reactionControllerId = reactionActor && 'ownerId' in reactionActor ? String(reactionActor.ownerId ?? reactionActor.controllerId ?? '') : ''
  const reactionActorName = reactionActor && 'character' in reactionActor ? reactionActor.character : reactionActor?.name ?? 'Герой'
  const reactionSourceName = reactionSource && 'character' in reactionSource ? reactionSource.character : reactionSource?.name ?? 'Противник'
  const consent = lifecycleStatus === 'active' && reactionWindow?.trigger === 'spell-consent' ? reactionWindow : null
  const answerConsent = (action: 'accept-spell' | 'decline-reaction' | 'withdraw-spell') => {
    if (!consent) return
    const actor = action === 'withdraw-spell' ? consent.source_actor_id : consent.actor_id
    void useCombatAction(actor, action, undefined, undefined, undefined, undefined, undefined, { reactionWindowId: consent.id })
  }
  const canAnswerReaction = Boolean(!consent && reactionWindow && reactionWindow.trigger !== 'throw-consent' && lifecycleStatus === 'active' && (accessibleHeroIds.includes(reactionWindow.actor_id) || accessibleHeroIds.includes(reactionControllerId)))
  // Реакции в режиме «никогда» в окне не предлагаются: игрок уже ответил на них
  // заранее. Остальные варианты окна остаются как прислал сервер.
  const reactionNeverIds = new Set((reactionActor && 'reactionModes' in reactionActor ? reactionActor.reactionModes ?? [] : [])
    .filter((entry) => entry.mode === 'never').map((entry) => entry.id))
  const promptReactionWindow = reactionWindow && reactionNeverIds.size
    ? { ...reactionWindow, action_options: reactionWindow.action_options.filter((option) => !reactionNeverIds.has(option.id)) }
    : reactionWindow
  const visibleTypingActorIds = (state.presence?.typing_actor_ids ?? []).filter((actorId) => actorId !== activePlayer.id)
  const narratorAvailability = narratorAvailabilityMessage(aiHealth, campaignAi?.settings.model)
  const continueSceneInteraction = (): Promise<CommandOutcome> => {
    if (isDirectorPartyDecision(state.agentInteraction)) {
      return state.agentInteraction?.status === 'resolved'
        ? advanceAdventure('Продолжить подтверждённый переход.', activePlayer.id, state.agentInteraction.id)
        : Promise.resolve({ ok: false, error: 'Голосование ещё не завершено.' })
    }
    return continueAgentInteraction(activePlayer.id)
  }

  const adviceInbox = !combatActive && !reactionWindow && view === 'room' && !campaignsOpen &&
    accessibleHeroIds.includes(activePlayer.id) && partyPlayers.some(p => p.id !== activePlayer.id && p.online) &&
    <AdviceInbox key={JSON.stringify([state.sessionCode, activePlayer.id, state.scene.location_id])}
      campaign={state.sessionCode} actor={activePlayer.id} players={partyPlayers} state={state} />
  const witnessPanel = !combatActive && !reactionWindow && view === 'room' && accessibleHeroIds.includes(activePlayer.id) &&
    (worldOpen || state.mechanics?.witness_panel?.actor_id === activePlayer.id) &&
    <WitnessDialogue key={JSON.stringify([state.sessionCode,activePlayer.id])} hero={activePlayer} cast={worldOpen ? castSpell : undefined}
      watch={state.scene.location_id === 'astohan-ash-watch'} npcs={state.scene_npcs} enabled={canAct}
      panel={state.mechanics?.witness_panel?.actor_id === activePlayer.id ? state.mechanics.witness_panel : undefined}
      ask={(actor, action) => void useCombatAction(actor, action)} />
  const cityCrown = worldOpen && justice?.crown
  const crownPanel = !campaignsOpen && !showDeathScreen && !showConclusion && lifecycleStatus === 'active' && !combatActive && view === 'room' && trial && <CrownHearing
    key={state.sessionCode + trial.encounter_id} trial={trial} players={partyPlayers}
    embedded={cityCrown} inCity={!atCourt && state.scene.location_id === 'astohan-stormberg'}
    actorId={activePlayer.id} ownedHeroIds={ownedHeroIds} interaction={state.agentInteraction}
    busy={tacticalBusy || directorBusy} error={directorError || tacticalError}
    onRetry={pendingTacticalCommand ? retryPendingTacticalCommand : undefined}
    onPropose={gameSession.proposeCrownTrial} onVote={voteAgentInteraction} onAbstain={abstainAgentInteraction}
    onCampaigns={() => setCampaignsOpen(true)} />
  const guardReply = combatVisualBatch?.guardOutcome
  const wanted = state.guard_case?.phase === 'wanted' && state.guard_case.actor_id === activePlayer?.id
    && state.guard_case.guard_id ? state.guard_case : undefined
  const justicePanel = !justice ? wanted && <GuardInquiryPanel key={wanted.key} embedded open
    card={wanted} onClose={() => {}} onToggle={() => {}} busy={!canAct || state.isNarrating || tacticalBusy}
    onAnswer={(key,answer) => gameSession.answerGuardInquiry(activePlayer.id, key, answer)} />
    : justice.crown ? crownPanel : <>
    {pendingTacticalCommand ? <button className="game-action" type="button" disabled={tacticalBusy}
      onClick={() => void retryPendingTacticalCommand()}>Проверить результат предыдущего действия</button>
      : state.pendingCheck ? <DiceCheckCard check={state.pendingCheck} onRoll={() => startPendingCheckRoll(state.pendingCheck!)}
        onCancel={cancelPendingCheck} busy={!canAct || state.isNarrating || checkRollBusy} />
      : <GuardInquiryPanel key={justice.card.key + ':' + justice.venue} embedded open onClose={() => {}} onToggle={() => {}}
        {...justice.inquiry} card={justice.card}
        outcome={guardReply?.actorId === activePlayer.id && guardReply.key === justice.card.key ? guardReply.text : undefined}
        busy={!canAct || state.isNarrating || merchantBusy}
        onAnswer={(key,answer) => gameSession.answerGuardInquiry(activePlayer.id, key, answer)} />}
  </>
  const roomHeaderBar = <RoomHeaderBar
    campaignName={state.campaign}
    location={atCourt ? 'Столица Валедора' : venue ? venueNames[venue] : state.scene.location}
    partyName={state.partyName ?? ''}
    sessionCode={state.sessionCode ?? ''}
    connectionState={connectionState}
    pacing={pacing && pacing.beat > 0 ? {
      phase: pacing.phase,
      label: pacingLabels[pacing.phase],
      tension: pacing.tension,
      title: lastTravel ? `Последний путь: ${lastTravel.from} → ${lastTravel.to}, ${lastTravel.duration_minutes} мин., риск ${lastTravel.risk_score}` : 'Серверный темп автономной кампании',
    } : null}
    progression={progression ? {
      milestonesSinceLevel: progression.milestones_since_level,
      milestonesPerLevel: progression.milestones_per_level,
      levelUpAvailable: progression.level_up_available,
    } : null}
    reputationStanding={reputationStanding.map((entry) => ({
      label: `${entry.faction_id} — ${REPUTATION_TIER_LABELS[entry.tier]}`,
      known: entry.tier !== 'unknown',
    }))}
    combatActive={combatActive}
    round={state.mechanics?.combat?.round ?? 1}
    canManageLifecycle={canManageLifecycle}
    lifecycleStatus={lifecycleStatus}
    lifecycleBusy={lifecycleBusy}
    onChangeLifecycle={(action) => { void changeLifecycle(action) }}
    inviteEnabled={canManageLifecycle && lifecycleStatus === 'active'}
    onInvite={() => setInviteOpen(true)}
    onOpenCampaigns={() => setCampaignsOpen(true)}
    onOpenLevelUp={() => openHeroEditor(ownedHeroIds[0] ?? accessibleHeroIds[0] ?? activePlayer.id, 'levelup')}
  />

  return (
    <SaleMarksProvider user={account.id} campaign={state.sessionCode} hero={ownedHeroIds.includes(activePlayer.id) ? activePlayer : undefined}>
    <div className={`app table-shell mobile-pane-${mobilePane}`} data-hud-text={tableText.hud !== TEXT_SCALE_DEFAULT ? tableText.hud : undefined} style={{
      '--chronicle-text-scale': tableText.chronicle / 100,
      '--hud-text-scale': tableText.hud / 100,
      '--ui-sidebar-width': `${Math.round(256 + Math.max(0, uiScale - 100) * .4)}px`,
      '--ui-hud-width': `${Math.round(246 + Math.max(0, uiScale - 100) * .25)}px`,
    } as React.CSSProperties}>
      {waitingTable ? <TableLobby key={state.sessionCode} state={state} table={waitingTable} account={account}
        onCampaigns={() => setCampaignsOpen(true)} onInvite={() => setInviteOpen(true)} onLogout={onLogout}
        onCreate={() => openHeroEditor(activePlayer.id)} /> : <>
      <Sidebar
        isAdmin={isAdmin}
        collapsed={sidebarCollapsed}
        onCollapse={setSidebarCollapsed}
        view={view}
        onNavigate={navigate}
        showWorldMap={mapMode !== 'hidden'}
        canManageLifecycle={canManageLifecycle}
        lifecycleStatus={lifecycleStatus}
        lifecycleBusy={lifecycleBusy}
        onChangeLifecycle={(action) => { void changeLifecycle(action) }}
        masterMenuOpen={masterMenuOpen}
        masterMenuRef={masterMenuRef}
        campaignControlBusy={campaignControlBusy}
        arcChainEnabled={arcChainEnabled}
        persistentCampaign={persistentCampaign}
        onToggleMasterMenu={() => setMasterMenuOpen((value) => !value)}
        onRunCampaignControl={(action) => { void runCampaignControl(action) }}
        onImportMap={() => setMapImportOpen(true)}
        accountName={account.name}
        activeHeroName={activePlayer.character}
        onLogout={onLogout}
        onOpenCampaigns={() => setCampaignsOpen(true)}
      />
      <main className="game-main">
        {narratorAvailability && <section className="command-recovery-notice" role="status" aria-label="Режим ведущего">
          <p>{narratorAvailability}</p>
          <button className="game-action is-compact" type="button" onClick={() => {
            setPreferenceSection('narrator')
            if (view !== 'settings') navigate('settings')
          }}>Настройки ведущего</button>
        </section>}
        {pendingTacticalCommand && <section className="command-recovery-notice" role="status" aria-label="Результат действия неизвестен">
          <p>Ответ на действие «{pendingTacticalCommand.message}» не получен. Повтор запроса вернёт результат без повторного применения сохранённого действия.</p>
          <button className="game-action is-compact" type="button" disabled={tacticalBusy || directorBusy} onClick={() => { void retryPendingTacticalCommand() }}>{tacticalBusy ? 'Проверяем результат…' : 'Повторить запрос'}</button>
        </section>}
        {view === 'room' && !trial && !combatActive && !partyDefeated && !showConclusion && <DefeatNotice state={state} players={partyPlayers} />}
        {canOpenDeathScreen && <section className="command-recovery-notice" aria-label="Судьба павших">
          <p>{resolvableFallenHeroes.map((hero) => hero.character).join(', ')} · {resolvableFallenHeroes.length === 1 ? 'герой погиб' : 'герои погибли'}</p>
          <button className="game-action is-primary is-compact" type="button" aria-haspopup="dialog" onClick={() => setOpenDeathCampaign(state.sessionCode)}>Судьба героя</button>
        </section>}
        {(view === 'room' || (view === 'settings' && settingsRoom === state.sessionCode)) && <div
          hidden={view !== 'room'} inert={view !== 'room'} style={view !== 'room' ? { display: 'none' } : undefined}
          data-roaming={roaming} className={`game-area ${combatActive ? 'combat-active' : 'exploration-active'} ${state.isNarrating ? 'is-narrating' : ''} ${needsHeroSetup ? 'needs-hero-setup' : ''}`}>
          {setupTurnHero ? <section className="hero-setup-notice" aria-label="Подготовка героя">
            <div><strong>{setupTurnHero.character} · {reactionWindow ? 'Выбор реакции' : 'Ваш ход'}</strong>
              <p>Повышение уровня приостановлено до конца боя. Сделанные выборы сохранятся.</p></div>
            {reactionWindow?.trigger !== 'throw-consent' && <button type="button" className="game-action is-primary is-compact"
              disabled={underGuard || lifecycleStatus !== 'active' || tacticalBusy || directorBusy || Boolean(pendingTacticalCommand)}
              onClick={() => reactionWindow ? void useCombatAction(setupTurnHero.id, 'decline-reaction') : void finishMapTurn(setupTurnHero.id)}>
              {reactionWindow ? 'Не реагировать' : 'Завершить ход'}
            </button>}
          </section> : needsHeroSetup && <section className="hero-setup-notice" aria-label="Подготовка героя">
            <div><strong>{activePlayer.characterSetupStage === 'leveling' ? `Подготовьте героя к ${(state.character_start_level ?? 1)}-му уровню` : 'Создайте героя, чтобы начать приключение'}</strong>
              <p>{activePlayer.characterSetupStage === 'leveling' ? `Сейчас уровень ${activePlayer.level}. Сохранённые выборы останутся при возвращении.` : 'Выберите класс, расу и историю. После подготовки станут доступны игровые действия.'}</p></div>
            <button className="game-action is-primary is-compact" disabled={!accessibleHeroIds.includes(activePlayer.id)} onClick={() => openHeroEditor(activePlayer.id)}>{accessibleHeroIds.includes(activePlayer.id) ? activePlayer.characterSetupStage === 'leveling' ? 'Продолжить подготовку' : 'Создать героя' : 'Ожидаем владельца героя'}</button>
          </section>}
          {lifecycleStatus === 'paused' && <CampaignPausedNotice
            canManage={canManageLifecycle}
            busy={lifecycleBusy}
            onResume={() => { void changeLifecycle('resume') }}
          />}
          {/* Свободный бросок переехал из правой колонки в угол карты: он нужен
              в любой момент, а карточка с подписями занимала место рядом с
              состоянием героя. */}
          <PartyOverlay
            players={partyPlayers}
            selectedPlayerId={activePlayer.id}
            turnPlayerId={turnActorId}
            accessibleHeroIds={accessibleHeroIds}
            typingActorIds={visibleTypingActorIds}
            deathSavesByHero={state.mechanics?.death?.saving_throws}
            statusByHero={heroStatusByHero}
            onSelect={setSelectedHeroId}
          />
          {/* Вне боя свободный бросок — большой кнопкой в панели (`freeRoll`),
              в бою — кнопкой у мини-карты. Один экземпляр за раз: иначе сцена
              чужого броска открылась бы дважды. */}
          {combatActive && <DiceTray key={state.sessionCode} compact latestRoll={state.lastDiceRoll} onRoll={(sides) => rollFreeDie(activePlayer.id, sides)} onRollSettled={playDiceSettled} />}
          <DungeonMap
            suspended={view !== 'room' || worldAssaultVote || (worldOpen && !campCombat && !roaming)}
            roaming={roaming}
            worldCombat={worldOpen && campCombat}
            worldStage={worldOpen && <OpenWorldParty onNavigate={navigate} onRoutes={openRoutes} travelBlocked={travelBlocked || mapMode==='hidden'}
              onTakeChest={(containerId,lines)=>lootContainer(activePlayer.id,containerId,lines)} witnessPanel={<>{witnessPanel}{adviceInbox}</>} scoutCast={castSpell} scoutAction={(actor, action, to) => useCombatAction(actor, action, undefined, undefined, undefined, undefined, undefined, { to })} key={worldKey} state={state} player={activePlayer} party={partyPlayers}
            requestOverview={overviewFor === worldKey && mapMode === 'overview'}
            venue={venue} justice={justicePanel} onCampaigns={() => setCampaignsOpen(true)}
            onVote={voteAgentInteraction} voteError={directorError}
            onAction={gameSession.actInOpenWorld} onDialogueRecorded={gameSession.refreshFullRoom} onClose={() => {setClosedWorld(worldKey);setWorldSession(null)}} onVisit={setCityShop}>
            {!justice && cityShop && <MerchantScreen key={cityShop} merchant={{
              id:cityShop, name:'Лавка Штормберга', location:'Штормберг', available:true, stock:[],
              pricing:{mode:'catalog',catalog_id:'stormberg'},
            }} player={activePlayer} sceneLocation={state.scene.location} stateVersion={state.state_version ?? 0}
              view={merchantView} narration={merchantNarration} busy={merchantBusy} error={merchantError}
              onLoad={loadMerchant} onBargain={bargainWithMerchant} onBuy={buyFromMerchant} onSell={sellToMerchant}
              onBarter={gameSession.barterWithMerchant} onAppraise={appraiseWithMerchant} onService={purchaseMerchantService}
              onClose={() => setCityShop(null)} />}
          </OpenWorldParty>}
            bestiaryReader={bestiaryReader}
            state={state}
            catalogPolicy={characterCreationCatalog?.catalog_policy}
            onRequestCatalog={requestCatalog}
            players={partyPlayers}
            turnActorId={mapActorId}
            typingActorId={activePlayer.id}
            canConverse={!worldOpen && accessibleHeroIds.includes(activePlayer.id)}
            dialogueBusy={tacticalBusy || merchantBusy || directorBusy}
            dialogueDraft={gameSession.dialogueDraft?.actorId === activePlayer.id && gameSession.dialogueDraft.campaignId === state.sessionCode ? gameSession.dialogueDraft : null}
            canAct={view === 'room' && canAct && !state.pendingCheck && !state.pendingAction}
            tacticalBusy={tacticalBusy || directorBusy || Boolean(state.pendingCheck || state.pendingAction)}
            tacticalError={tacticalError}
            autoAttackRoll={autoAttackRoll}
            scenicBackdrop={scenicBackdrop}
            boardLighting={boardLighting}
            combatAnimations={combatAnimations}
            combatAudio={combatAudio ?? undefined}
            visualBatch={combatVisualBatch}
            onStartCombat={() => startCombat(activePlayer.id)}
            onNpcAttack={(npcId) => attackNpc(activePlayer.id, npcId)}
            onMove={movePlayer}
            onAttack={attackEnemy}
            onAreaAttack={throwAreaItem}
            onCastSpell={castSpell}
            onScribeScroll={state.ruleset_id === 'dnd_5e_2014' && !combatActive && !underGuard && accessibleHeroIds.includes(activePlayer.id)
              ? scribeScroll : undefined}
            onPrepareSpells={state.ruleset_id === 'dnd_5e_2014' && !combatActive && !underGuard && !tacticalBusy && accessibleHeroIds.includes(activePlayer.id)
              ? async (heroId, preparedSpellIds) => {
                if (heroId !== activePlayer.id) throw new Error('Сначала выберите своего героя.')
                await updatePlayer(heroId, { preparedSpellIds })
              } : undefined}
            onManageSpells={!combatActive && !underGuard && !tacticalBusy && accessibleHeroIds.includes(activePlayer.id) ? heroId => {
              if (heroId === activePlayer.id && !underGuard && !tacticalBusy) openHeroEditor(heroId,'spells')
            } : undefined}
            onUseCombatAction={useCombatAction}
            onSetSpellBonusPreference={setSpellBonusPreference}
            onSetReactionMode={setReactionPreference}
            onChangeWeapon={changeWeapon}
            onUseItem={useItem}
            onActivateItem={activateItem}
            onOperateDoor={operateDoor}
            onOperateSceneObject={operateSceneObject}
            onUseLevelTransition={useLevelTransition}
            onLeaveLocation={proposeLeaveLocation}
            leaveLocationDisabled={travelBlocked}
            onOpenMerchant={openMerchant}
            merchantOpen={Boolean(selectedMerchant)}
            onFinishTurn={(skipSave) => finishMapTurn(mapActorId, skipSave)}
            onFreeAction={(text, kind) => isAdventureContinuation(text, { requestKind: kind ?? 'action' }) && awaitsDecisionContinuation(state.agentInteraction)
              ? continueSceneInteraction()
              // «Продолжим» на промежуточной точке маршрута — обычная заявка:
              // сервер открывает голосование ухода к следующему пункту, как
              // кнопка «Решение группы» (плейтест 2026-10-04, SE-11).
              : !state.agentInteraction && continuesOnwardRoute(text, state.scene, { requestKind: kind ?? 'action' })
              ? submitAction(text, activePlayer.id, undefined, kind)
              : (isAdventureContinuation(text, { requestKind: kind ?? 'action' })
              || (!combatActive && !(state.enemies ?? []).some((enemy) => enemy.alive !== false)
                && isEncounterRequest(text, { requestKind: kind ?? 'action' })))
              ? advanceAdventure(text, activePlayer.id)
              : submitAction(text, activePlayer.id, undefined, kind)}
            onNpcAction={(text, npcId, options) => submitAction(text, activePlayer.id, npcId, 'action', options?.speech === true)}
            onCaptiveAction={(captiveId, action, skill) => captiveAction(activePlayer.id, captiveId, action, skill)}
            onLootContainer={(containerId, lines, recipientId) => lootContainer(activePlayer.id, containerId, lines, recipientId)}
            onBeastAction={(beastId, action) => beastAction(activePlayer.id, beastId, action)}
            onShowInquiry={() => setMobilePane('chronicle')}
            onGuardInquiry={(key, answer) => gameSession.answerGuardInquiry(activePlayer.id, key, answer)}
            onResolveGuardEncounter={(resolution, skill) => resolveGuardEncounter(activePlayer.id, resolution, skill)}
            onProposeParley={(skill) => proposeParley(activePlayer.id, skill)}
            onSettleParley={(outcome) => settleParley(activePlayer.id, outcome)}
            onOpenTavernDiceRound={(npcId, stakeCp) => openTavernDiceRound(activePlayer.id, npcId, stakeCp)}
            onAnswerTavernDiceRound={(approach) => answerTavernDiceRound(activePlayer.id, approach)}
            onLeaveTavernDiceRound={() => leaveTavernDiceRound(activePlayer.id)}
            onOrderTavernDrink={() => orderTavernDrink(activePlayer.id)}
            onSendLetter={(kind, addresseeId, body) => sendLetter(activePlayer.id, kind, addresseeId, body)}
            onReceiveNpcBlessing={(npcId) => receiveNpcBlessing(activePlayer.id, npcId)}
            onTransferItem={(itemId, npcId, quantity) => transferItem(activePlayer.id, itemId, npcId, quantity)}
            onDialogueOption={async (npcId, optionId) => {
              const result = await chooseDialogueOption(activePlayer.id, npcId, optionId)
              if (result.ok && npcId === 'astohan-ares' && optionId === 'depart') {
                setLeavingCourt(JSON.stringify([account.id, state.sessionCode, activePlayer.id]))
              }
              return result
            }}
            onCamp={(choice) => gameSession.campAction(activePlayer.id, choice)}
            onStartRest={(kind) => startRest(activePlayer.id, kind)}
            onSpendHitPointDie={() => spendHitPointDie(activePlayer.id)}
            onCompleteRest={() => completeRest(activePlayer.id)}
            onTypingChange={updateTypingPresence}
            narrating={state.isNarrating}
            foreignTurn={combatActive && !canControlHero && !canControlSummon ? { turnName: turnActorName, heroName: activePlayer.character } : null}
            onOpenInventory={() => navigate('inventory')}
            playerHud={<PlayerHud player={hudHero} readied={readiedStatus(state.mechanics?.combat, hudHero, ownedHeroIds)} progression={progression} combatActive={combatActive} status={heroStatusByHero[(hudHero).id]} hazards={((state.mechanics as { hazards?: Record<string, Array<{ id: string; label?: string; severity?: string; description?: string }>> } | undefined)?.hazards?.[(hudHero).id] ?? [])} onCharacter={() => openHeroEditor((hudHero).id)} onInventory={() => navigate('inventory')} />}
            statusContent={<><SceneHeader {...state.scene}
            worldEntry={atCourt ? <span className="departure-hint">Обсудите поручение с Аресом</span> : worldKey && <button type="button" className="game-action is-primary is-compact open-world-entry"
              disabled={travelBlocked || merchantBusy || Boolean(visit)} aria-haspopup="dialog"
              onClick={() => setWorldSession(worldKey)}><Footprints size={16} />Открытый мир</button>}
            illustration={sceneIllustration} illustrationKey={sceneLocationKey} locationArtUrl={locationArtUrl} scenicBackdrop={scenicBackdrop} wantedSigns={state.law?.signs ?? []} />{roomHeaderBar}</>}
            chronicleStatus={roomHeaderBar}
            freeRoll={combatActive ? undefined : <DiceTray key={state.sessionCode} panel latestRoll={state.lastDiceRoll} onRoll={(sides) => rollFreeDie(activePlayer.id, sides)} onRollSettled={playDiceSettled} />}
          >
            <ChatPanel onOpenJournal={() => navigate('journal')} campaignId={state.sessionCode} connected={connectionState === 'connected'} messages={chatMessages} isNarrating={state.isNarrating} interaction={worldAssaultVote ? null : state.agentInteraction} scenarioChoices={state.scenario_choices} players={partyPlayers} typingActorIds={visibleTypingActorIds} currentPlayerId={activePlayer.id} canAct={canAct && !detained} combatActive={combatActive} suggestedActions={actionHints} sceneKey={`${state.scene.location}|${state.scene.title}`} onVote={(optionId) => voteAgentInteraction(activePlayer.id, optionId)} onAbstain={() => { void abstainAgentInteraction(activePlayer.id) }} onRollInteraction={() => { void rollAgentInteraction(activePlayer.id) }} onContinueInteraction={() => { void continueSceneInteraction() }} onScenarioChoice={(choice) => { void proposeScenarioChoice(activePlayer.id, choice.line_id, choice.choice) }} onWhy={() => { void submitAction('/why', activePlayer.id) }} narration={narrationVoice && voiceMode !== 'off' ? { player: narration, voice: narrationVoice } : null} combatBeatsFor={combatBeatsFor} />
          </DungeonMap>

        </div>}
        {view === 'world-map' && <WorldMapView key={routeKey} state={state} busy={travelBlocked} initialCity={atlasHere?routeAtlas?.cityId:undefined} onNarratorDecides={leaveWithoutDestination} onTravel={(action) => {
          void submitAction(action, activePlayer.id).then((outcome) => { if (outcome.ok) navigate('room') })
        }} />}
        {(view === 'tasks' || view === 'journal' || view === 'events') && <JournalView state={state}
          key={notebookKey(account.id, state.sessionCode, activePlayer.id)}
          reader={notebookKey(account.id, state.sessionCode, activePlayer.id)} heroName={activePlayer.character}
          questBusy={gameSession.questDecisionBusy}
          section={view} onSection={navigate} onMap={mapMode === 'hidden' ? undefined : () => navigate('world-map')} onRoom={() => navigate('room')}
          hints={actionHints}
          context={<PartyQuestHud state={state} weather={state.weather_by_actor?.[activePlayer.id] ?? state.weather} onResolvePromise={isAdmin ? (heroId, promiseId, status) => { void resolveNpcPromise(heroId, promiseId, status) } : undefined} />}
          canAbandonQuest={canAct && !combatActive}
          onAbandonQuest={(questId) => {
            void gameSession.requestQuestDecision(activePlayer.id, questId, 'abandon').then((opened) => {
              if (opened) navigate('room')
            })
          }}
          onAcceptQuest={(questId) => {
            void gameSession.requestQuestDecision(activePlayer.id, questId, 'accept').then((opened) => {
              if (opened) navigate('room')
            })
          }} />}
        {view === 'characters' && <PartyPage key={state.sessionCode} account={account} state={state} players={partyPlayers} selectedId={activePlayer.id} turnId={turnActorId} combatActive={combatActive} accessibleHeroIds={accessibleHeroIds} ownedHeroIds={ownedHeroIds} statusByHero={heroStatusByHero}
          canInvite={!state.partyTable && canManageLifecycle && lifecycleStatus === 'active'} canAct={canAct}
          onInvite={() => setInviteOpen(true)} onSelect={setSelectedHeroId} onEdit={openHeroEditor}
          onOpenInventory={() => navigate('inventory')} onOpenJournal={() => navigate('tasks')} onOpenRoom={() => navigate('room')}
          onCamp={(choice) => gameSession.campAction(activePlayer.id, choice)}
          onStartRest={(kind) => startRest(activePlayer.id, kind)} />}
        {view === 'inventory' && <InventoryView
          pouches={pouches}
          bestiaryReader={bestiaryReader}
          onCreateHero={accessibleHeroIds.includes(activePlayer.id) ? () => openHeroEditor(activePlayer.id) : undefined}
          onSelectHero={setSelectedHeroId}
          selectableHeroIds={accessibleHeroIds}
          player={activePlayer}
          party={partyPlayers}
          campaignId={state.sessionCode}
          appearance={state.actor_appearances?.[activePlayer.id]}
          enemyTargets={(state.enemies ?? []).filter((candidate) => candidate.alive && (candidate.hp == null || candidate.hp > 0)).map((candidate) => ({ id: candidate.id, label: candidate.name }))}
           combatActive={combatActive}
           combatItemTurnAvailable={canAct && (!combatActive || turnActorIds.includes(activePlayer.id))}
           combatActionAvailable={state.mechanics?.combat?.action_economy?.[activePlayer.id]?.action !== false}
           combatObjectInteractionAvailable={state.mechanics?.combat?.action_economy?.[activePlayer.id]?.object_interaction !== false}
           combatBonusActionAvailable={state.mechanics?.combat?.action_economy?.[activePlayer.id]?.bonus_action !== false}
          busy={tacticalBusy || detained} error={detained ? 'Вы под стражей. Сначала выйдите из камеры.' : tacticalError}
          onEquip={(itemId, equipped, slot) => equipItem(activePlayer.id, itemId, equipped, slot)}
          onUse={(itemId, options) => useItem(activePlayer.id, itemId, options)}
          onTransfer={(itemId, recipientId, quantity) => transferItem(activePlayer.id, itemId, recipientId, quantity)}
          onAttune={(itemId, attuned) => attuneItem(activePlayer.id, itemId, attuned)}
          onActivate={(itemId, activated) => activateItem(activePlayer.id, itemId, activated)}
          itemImageControls={(itemId) => customImageControls({ kind: 'item', heroId: activePlayer.id, itemId })}
        />}
        {view === 'settings' && <SettingsView
          section={preferenceSection} onSection={setPreferenceSection}
          textControls={<TableTextControls scale={tableText} onChange={changeTableText} narration={latestNarratorMessage?.text}
            location={state.scene.location} illustration={scenicBackdrop ? sceneIllustration.url : undefined} />}
          audioPlaceLabel={audioPlaceLabel} onAudioSettingsChange={updateAudioSettings} onPreviewMusic={previewMusic} onPreviewEffects={previewEffects} health={aiHealth} campaignAi={campaignAi} currentRulesetId={state.ruleset_id} campaignAiBusy={campaignAiBusy} campaignAiError={campaignAiError} uiScale={uiScale} autoAttackRoll={autoAttackRoll} scenicBackdrop={scenicBackdrop} boardLighting={boardLighting} combatAnimations={combatAnimations} atmosphereSettings={atmosphereSettings} notificationPermission={notificationPermission} voiceMode={voiceMode} voices={narrationVoices} onVoiceModeChange={mode => { cancelNarration(); setVoiceMode(mode) }} actionHintsEnabled={actionHintsEnabled} onActionHintsEnabledChange={setActionHintsEnabled} onCampaignAiChange={(patch) => { void updateCampaignAi(patch) }} onCampaignRulesetChange={(rulesetId) => { void updateCampaignRuleset(rulesetId) }} onCampaignHouseRuleChange={(houseRuleId, enabled) => { void updateCampaignHouseRule(houseRuleId, enabled) }} onUiScaleChange={setUiScale} onAutoAttackRollChange={setAutoAttackRoll} onScenicBackdropChange={setScenicBackdrop} onBoardLightingChange={setBoardLighting} onCombatAnimationsChange={setCombatAnimations} onRequestNotifications={() => { void requestTurnNotifications() }} />}
        {view === 'admin' && isAdmin && <AdminView account={account} state={state} onUpdateWorld={updateWorld} onAssembleEncounter={assembleEncounter} onAssembleMerchant={assembleMerchant} onMoveMerchant={moveMerchant} onSetMerchantAvailability={setMerchantAvailability} />}
        {view === 'combat-lab' && isAdmin && <CombatLabView combatAudio={combatAudio ?? undefined} soundMuted={atmosphereSettings.effectsMuted} onSoundMutedChange={changeEffectsMuted} />}
      </main>
      <MobileTabBar showWorldMap={mapMode !== 'hidden'} view={view} pane={mobilePane} messageCount={state.messages.length}
        onScene={() => { setMobilePane('scene'); if (view !== 'room') navigate('room') }}
        onChronicle={() => { setMobilePane('chronicle'); if (view !== 'room') navigate('room') }}
        onNavigate={navigate} />
      {/* Рассказчик и требование броска стоят поверх ЛЮБОГО раздела, а не
          только комнаты: игрок, ушедший в инвентарь или журнал, до этого не
          видел ни стрима, ни карточки «Ожидающая проверка» — и узнавал о своём
          броске, только вернувшись на карту. Слой прижат к рабочей области
          (боковое меню слева, в комнате — правая колонка справа), поэтому
          прежние отступы карточек внутри него не изменились. */}
      {checkDiceScene && <DiceRollScene
        key={checkDiceScene.key}
        sides={20}
        value={checkDiceScene.value}
        actualResult={checkDiceScene.actualResult}
        modifierSource={checkDiceScene.modifierSource}
        rolling={checkDiceScene.rolling}
        reducedMotion={reducedMotion}
        title="Проверка"
        playerName={checkDiceScene.label}
        onSettled={playDiceSettled}
        onClose={closeCheckDiceScene}
      />}
      <div className={`scene-overlay-layer ${view === 'room' ? 'beside-server-column' : ''}`}>
        {sceneNotice && <SceneTransitionBanner key={sceneNotice.key} notice={sceneNotice} onClose={closeSceneNotice} />}
        {/* Сначала разрешаем игровой выбор. «Готово» запоминает настройки
            звука на устройстве, временное скрытие плашки их не меняет. */}
        {!state.pendingCheck && !state.pendingAction && !state.agentInteraction && !reactionWindow && !checkDiceScene && !leavePickerOpen
          && view === 'room' && !campaignsOpen && !creatingPlayerId && shouldShowAudioMixerIntro(atmosphereSettings) && <AudioMixerIntro
          settings={atmosphereSettings}
          placeLabel={audioPlaceLabel}
          onChange={updateAudioSettings}
          onPreviewMusic={previewMusic}
          onPreviewEffects={previewEffects}
          onDone={() => updateAudioSettings({ mixerIntroDone: true })}
        />}
        {leavePickerOpen && view === 'room' && !combatActive && <LeaveLocationPicker
          state={state}
          busy={travelBlocked}
          onTravel={proposeTravelFromBoard}
          onNarratorDecides={leaveWithoutDestination}
          onOpenWorldMap={mapMode!=='hidden'&&roadAtlasAvailable(state.worldMap)?()=>openRoutes(undefined,true):undefined}
          onClose={() => setLeavePickerOpen(false)}
        />}
        {state.pendingAction && <details className="pending-check-overlay" aria-label="План боевого манёвра" aria-live="polite" open>
          <summary><Footprints size={15} /><span>План манёвра · {hudUnits.distance(state.pendingAction.proposal.movement_feet)}</span><ChevronDown size={16} /></summary>
          {canAct && state.pendingAction.playerId === activePlayer.id ? <div className="dice-check has-proposal">
            <div className="dice-copy"><span>План манёвра</span><strong>{state.pendingAction.proposal.title}</strong></div>
            <div className="improvisation-proposal">
              <dl><div><dt>Цена</dt><dd>{state.pendingAction.proposal.cost}</dd></div>
                <div><dt>Маршрут</dt><dd>{state.pendingAction.proposal.path.length ? 'Показан на местности' : 'Герой уже в пределах досягаемости'}</dd></div></dl>
              <p>{hudUnits.describe(state.pendingAction.proposal.consequence)}</p>
            </div>
            <button className="d20-button game-action is-primary" onClick={() => { void confirmPendingAction() }} disabled={state.isNarrating || state.pendingAction.status !== 'ready'}>
              <span>{state.pendingAction.status === 'submitting' ? 'Манёвр выполняется…' : 'Подтвердить манёвр'}</span>
            </button>
            <button className="cancel-check game-action is-compact" onClick={cancelPendingAction} disabled={state.isNarrating || state.pendingAction.status !== 'ready'}>Отказаться</button>
            {state.pendingAction.status === 'ready' && <button className="cancel-check game-action is-compact" disabled={state.isNarrating} onClick={gameSession.editPendingProposal}>Изменить способ</button>}
            {state.pendingAction.status === 'ready' && <ProposalQuestion busy={state.isNarrating} answer={gameSession.lastDialogueAnswer} onAsk={(text) => submitAction(text, state.pendingAction!.playerId, undefined, 'question')} />}
          </div> : <div className="turn-wait"><LockKeyhole size={18} /><span>Выберите героя, которому принадлежит это предложение. Подтверждение доступно в его ход.</span></div>}
        </details>}
        {state.pendingCheck && (
          <details key={state.pendingCheck.check_id ?? state.pendingCheck.action} className="pending-check-overlay" open aria-live="polite">
            <summary><Dices size={15} /><span>Ожидающая проверка</span><ChevronDown size={16} /></summary>
            {canAct && state.pendingCheck.playerId === activePlayer.id
              ? <DiceCheckCard check={state.pendingCheck} onRoll={() => startPendingCheckRoll(state.pendingCheck!)} onCancel={cancelPendingCheck} busy={state.isNarrating || checkRollBusy}>
                {state.pendingCheck.status === 'ready' && !state.pendingCheck.result && !state.pendingCheck.command && <button className="cancel-check game-action is-compact" disabled={state.isNarrating} onClick={gameSession.editPendingProposal}>Изменить способ</button>}
                {state.pendingCheck.status === 'ready' && !state.pendingCheck.result && <ProposalQuestion busy={state.isNarrating} answer={gameSession.lastDialogueAnswer} onAsk={(text) => submitAction(text, state.pendingCheck!.playerId, undefined, 'question')} />}
              </DiceCheckCard>
              : <div className="turn-wait"><LockKeyhole size={18} /><span><b>Бросок выполняет владелец героя</b><small>Ожидаем игрока: {turnActorName}</small></span></div>}
          </details>
        )}
      </div>
      {state.partyTable?.met && <TableRequests key={state.sessionCode} code={state.sessionCode} table={state.partyTable} />}
      </>}
      {/* Одна лента на все отказы: раньше их было три в трёх углах, и вторая
          ошибка затирала первую. Тексты не переписываются — очередь только
          показывает их по порядку. */}
      <ErrorToasts sources={[
        { text: directorError },
        { text: characterCreationError },
        { text: joinError },
        { text: lifecycleError },
        { text: refusalAnchor ? null : tacticalError, onDismiss: clearTacticalError },
      ]} />
      <ActionRefusal text={tacticalError} anchor={refusalAnchor} onDismiss={clearTacticalError} />
      {selectedMerchant && <MerchantScreen key={merchantContext + selectedMerchant.id} merchant={selectedMerchant} player={activePlayer} sceneLocation={state.scene.location} stateVersion={state.state_version ?? 0} view={merchantView} narration={merchantNarration} busy={merchantBusy} error={merchantError} onLoad={loadMerchant} onBargain={bargainWithMerchant} onBuy={buyFromMerchant} onSell={sellToMerchant} onBarter={gameSession.barterWithMerchant} onAppraise={appraiseWithMerchant} onService={purchaseMerchantService} onClose={() => setMerchantSelection(null)} />}
      {inviteOpen && <InviteModal code={state.sessionCode} onClose={() => setInviteOpen(false)} />}
      {mapImportOpen && canManageLifecycle && <MapImportModal
        code={state.sessionCode}
        locations={state.worldMap?.locations ?? []}
        currentLocationId={state.scene.location_id ?? state.worldMap?.currentLocationId ?? ''}
        currentLocationName={state.scene.location ?? ''}
        onApplied={({ version, state: next }) => switchCampaign(state.sessionCode, { version, state: next })}
        onClose={() => setMapImportOpen(false)}
      />}
      {campaignsOpen && <CampaignModal invitation={!isAdmin && <TitleInvitation />} friendsMode={friendsMode} state={state} canCreate={!account.guest} rulesets={aiHealth?.installedRulesets} onSwitch={switchCampaign} onAccountRefresh={onAccountRefresh} onCreateHero={setCreatingPlayerId} onWizardChange={setWorldWizardOpen} onClose={() => setCampaignsOpen(false)} />}
      {creatingPlayerId && wizardCatalog && <Suspense fallback={null}><CharacterCreationWizard
        key={`${catalogKey}:${creatingPlayerId}`}
        player={state.players.find((player) => player.id === creatingPlayerId) ?? activePlayer}
        accountName={account.name}
        draftAccountId={account.id}
        catalog={wizardCatalog}
        rulesetId={state.ruleset_id}
        campaignCode={state.sessionCode}
        pilotEnabled={Boolean(
          state.character_start_level === astohanPilotTargetLevel
          && String((state.campaignConcept as { world_template_id?: string } | undefined)?.world_template_id ?? '') === 'astohan-plains'
          && state.players.find((player) => player.id === creatingPlayerId)?.characterSetupRequired === true
          && (state.players.find((player) => player.id === creatingPlayerId)?.level ?? 1) === 1,
        )}
        pilotBuilds={astohanPilotBuildCatalog}
        onApplyPilotBuild={async (build) => {
          // Мастер остаётся открыт до конца пресета: редактор, который
          // открывает импорт стартового уровня, не должен перекрывать прогресс
          // и сообщение об ошибке повторного запуска.
          setEditingPlayerId(null)
          await applyPilotBuild(creatingPlayerId, build)
          // У готового паладина ещё пустой список заклинаний.
          setEditorInitialTab(build.class === 'paladin' ? 'preparation' : 'sheet')
          if (build.class === 'paladin') setEditingPlayerId(creatingPlayerId)
          setEditorRequestLevelUp(false)
        }}
        startLevel={state.character_start_level ?? 1}
        onAdvanceRandomHero={async () => {
          // Как у готового листа: мастер открыт до конца подготовки, редактор
          // развития не перекрывает прогресс и сообщение об отказе сервера.
          setEditingPlayerId(null)
          await advanceRandomHero(creatingPlayerId, state.character_start_level ?? 1, characterCreationCatalog?.catalog_policy)
          setEditorInitialTab('sheet')
          setEditorRequestLevelUp(false)
        }}
        required={Boolean(state.players.find((player) => player.id === creatingPlayerId)?.characterSetupRequired)}
        onClose={() => { setCreatingPlayerId(null); setHeroWizardDismissed(true) }}
        onImport={async (source, options) => {
          await importCharacter(creatingPlayerId, source)
          // При повышенном старте импорт фиксирует только первый уровень;
          // дальше тот же игрок продолжает подготовку в мастере развития.
          if ((state.character_start_level ?? 1) > 1 && !options?.deferDevelopment) {
            setEditorInitialTab('advancement')
            setEditorRequestLevelUp(false)
            setEditingPlayerId(creatingPlayerId)
          }
        }}
        onRollAbilities={(rollIndex) => gameSession.rollCharacterAbilities(creatingPlayerId, rollIndex)}
        onRollWealth={(classId) => gameSession.rollCharacterWealth(creatingPlayerId, classId)}
      /></Suspense>}
      {editingPlayerId && (!usesServerCatalog(state) || characterCreationCatalog) && <Suspense fallback={null}><CharacterEditor
        key={`${catalogKey}:${editingPlayerId}:${editorInitialTab}:${editorRequestLevelUp ? 'levelup' : 'browse'}`}
        player={state.players.find((player) => player.id === editingPlayerId) ?? activePlayer}
        appearance={state.actor_appearances?.[editingPlayerId]}
        status={heroStatusByHero[editingPlayerId]}
        resources={state.mechanics?.resources?.[editingPlayerId]}
        rulesetId={state.ruleset_id}
        progression={progression}
        targetLevel={state.character_start_level}
        combatActive={combatUnderway}
        initialTab={editorInitialTab}
        phbCatalog={characterCreationCatalog?.phb}
        catalogPolicy={characterCreationCatalog?.catalog_policy}
        requestLevelUp={editorRequestLevelUp}
        onClose={() => { setEditingPlayerId(null); setEditorInitialTab('sheet'); setEditorRequestLevelUp(false); setHeroWizardDismissed(true) }}
        onSave={(patch) => updatePlayer(editingPlayerId, patch)}
        onImport={isAdmin || state.players.find((player) => player.id === editingPlayerId)?.characterSetupRequired
          ? (source) => importCharacter(editingPlayerId, source)
          : undefined}
        onLevelUp={choice => {
          const player = state.players.find((candidate) => candidate.id === editingPlayerId)
          return player ? levelUpCharacter(player.id, player.level, choice) : Promise.resolve({ ok: false, error: 'Герой не найден' })
        }}
        portraitControls={customImageControls({ kind: 'hero', heroId: editingPlayerId }) ?? undefined}
      /></Suspense>}
      {lifecycleStatus === 'active' && reactionWindow?.trigger === 'throw-consent' &&
        <ThrowConsent window={reactionWindow} state={state} owners={ownedHeroIds} busy={tacticalBusy}
          send={(actor, action) => useCombatAction(actor, action, undefined, undefined, undefined, undefined, undefined, { reactionWindowId: reactionWindow.id })} />}
      {consent && (ownedHeroIds.includes(consent.actor_id) || ownedHeroIds.includes(consent.source_actor_id)) && (
        <div className="reaction-backdrop hud-react-layer"><section className="reaction-prompt" role="alertdialog" aria-label="Согласие на заклинание">
          <h3>{consent.pending_spell?.name ?? 'Заклинание'}</h3>
          <p>{reactionSourceName} хочет наложить заклинание на героя «{reactionActorName}». Выбор не расходует реакцию.</p>
          <footer>
            {ownedHeroIds.includes(consent.actor_id) && <>
              <button className="game-action" disabled={tacticalBusy} onClick={() => answerConsent('accept-spell')}>Согласиться</button>
              <button className="game-action" disabled={tacticalBusy} onClick={() => answerConsent('decline-reaction')}>Отказаться</button>
            </>}
            {ownedHeroIds.includes(consent.source_actor_id) && <button className="game-action" disabled={tacticalBusy} onClick={() => answerConsent('withdraw-spell')}>Отозвать заклинание</button>}
          </footer>
        </section></div>
      )}
      {reactionWindow && promptReactionWindow && canAnswerReaction && !setupTurnHero && <ReactionPrompt actorName={String(reactionActorName)} sourceName={String(reactionSourceName)} window={promptReactionWindow} clock={state.turn_clock} busy={tacticalBusy} beneficiaries={reactionBeneficiaries} slotLevels={reactionSlotLevels} onChoose={(actionId, beneficiaryId, slotLevel) => useCombatAction(reactionWindow.actor_id, actionId, reactionWindow.source_actor_id, undefined, beneficiaryId, undefined, slotLevel, { reactionWindowId: reactionWindow.id })} onDecline={() => useCombatAction(reactionWindow.actor_id, 'decline-reaction', undefined, undefined, undefined, undefined, undefined, { reactionWindowId: reactionWindow.id })} />}
      {!worldOpen && adviceInbox}
      {!worldOpen && witnessPanel}
      {!cityCrown && crownPanel}
      {!campaignsOpen && showDeathScreen && <DeathScreen heroes={resolvableFallenHeroes} fallenNames={fallenHeroes.map(hero => hero.character)} partyDefeated={partyDefeated} busy={tacticalBusy} error={tacticalError} onResolve={(heroId, resolution, replacementName) => {
        if (resolution === 'replace') setReplacementEditorId(heroId)
        void resolveHeroDeath(heroId, resolution, replacementName)
      }} onClose={() => setOpenDeathCampaign(null)} onContinueToEpilogue={() => setReviewedPartyDefeat(state.sessionCode)} />}
      {!campaignsOpen && showConclusion && <CampaignConclusionScreen key={state.sessionCode} state={state}
        players={partyPlayers} reader={notebookKey(account.id, state.sessionCode, activePlayer.id)}
        heroName={activePlayer.character} mapAvailable={mapMode !== 'hidden'} error={lifecycleError} status={lifecycleStatus as 'completed' | 'failed' | 'archived'} epilogue={lifecycle?.epilogue} busy={lifecycleBusy} canManage={canManageLifecycle} onArchive={() => { void changeLifecycle('archive') }} onChooseCampaign={() => setCampaignsOpen(true)} />}
      {!campaignsOpen && !showDeathScreen && !showConclusion && levelUpCelebration && !(editingPlayerId === levelUpCelebration.playerId) && <LevelUpScreen
        levelUp={levelUpCelebration}
        canOpenSheet={isAdmin || accessibleHeroIds.includes(levelUpCelebration.playerId)}
        onOpenSheet={() => {
          openHeroEditor(levelUpCelebration.playerId, 'development')
          setLevelUpCelebration(null)
        }}
        onClose={() => setLevelUpCelebration(null)}
      />}
    </div>
    </SaleMarksProvider>
  )
}
