import { receivePartyPing } from './party-ping'
import type { LevelClassChoice } from './multiclass'
import { spellTargetFields } from './types'
import { canAnswerWorldVote, worldAvailable, worldVote, type WorldAction } from './open-world-party'
import type {Bank,HaulBank} from '../tools/open-world/ferry-trip'
import { dialogueRoll, type DialogueRoll } from './dialogue-roll'
import { useCallback, useEffect, useRef, useState } from 'react'
import { emptyState } from './data'
import {
  ApiRequestError,
  autoRollEnabled,
  fetchWithTimeout,
  generateItemImage,
  isStateVersionConflictError,
  MEMORY_TRANSPORT_VERSION,
  memoryTransportRequestInit,
  narrateWithAgent,
  newIdempotencyKey,
  publishNarrationPreview,
  rollDice,
  rollSharedDie,
} from './ai-client'
import { playerMessage } from './game-engine'
import {
  currentTurnActorIds,
  currentTurnActorId,
  latestRoomVersion,
  mergeAuthoritativeState,
  mergeTacticalCommandState,
  parseNarrationPreview,
  pendingActionForSnapshot,
  twoPhaseCheckCommandFor,
} from './game-session-state.mjs'
import { withLootTakenRecord } from './loot-panel-rules.mjs'
import { beginMerchantCommand, hasPendingMerchantCommand, merchantCommandRejected, type MerchantCommand } from './merchant-command-recovery'
import { forgetSceneMaps, latestSceneMapHash, resolveSceneMap } from './scene-map-cache'
import { guardCommand, guardLabels, type InquiryAnswer, type InquiryCommand } from './guard-inquiry'
import { canIssueUiTacticalCommand } from './tactical-command-guard.mjs'
import { isAutomaticWorldTravel } from './director-decision.mjs'
import { stagedCommandsForPilotBuild, type AstohanPilotBuild } from './astohan-pilot-builds'
import { nextRandomAdvancementCommand } from './random-hero-advancement'
import {
  clearPendingNarrate,
  clearPendingPartyDecision,
  clearPendingTacticalCommand,
  isTacticalCommandUnknown,
  narrateRecoveryFor,
  narrateRequestAction,
  partyDecisionRecoveryFor,
  partyDecisionRequest,
  pendingNarrateStorageKey,
  pendingPartyDecisionStorageKey,
  pendingTacticalCommandStorageKey,
  readPendingNarrate,
  readPendingPartyDecision,
  readPendingTacticalCommand,
  tacticalCommandRequest,
  tacticalCommandView,
  writePendingNarrate,
  writePendingPartyDecision,
  writePendingTacticalCommand,
} from './tactical-command-recovery.mjs'
import type { NarrateRecovery, PartyDecisionIntent, TacticalCommandRecovery } from './tactical-command-recovery.mjs'
import {
  enqueueRoomSnapshot,
  queuedRoomsForCampaign,
  roomSnapshotAcceptable,
  sameCampaign,
  streamAccessRevocation,
  takeQueuedRoom,
} from './room-stream.mjs'
import type { QueuedRoomSnapshot } from './room-stream.mjs'
import type { ActionClarification, AiTurnResult, CityJobAction, BattleEvent, CatalogPolicy, CombatVisualBatch, DiceRollEvent, EncounterDifficulty, EncounterProposal, EncounterTheme, GameEvent, GameState, GuardResolution, ItemUseOptions, LetterAddresseeKind, LootContainersProjection, Merchant, MerchantView, Message, ParleyOutcome, Player, PlayerRequestKind, ReactionMode, RestCommand, RollResult, SceneObjectIntent, TavernDiceApproach } from './types'

const ACTIVE_CAMPAIGN_KEY = 'skazanie-active-campaign-v2'

export type CaptiveInterrogationSkill = 'persuasion' | 'intimidation'
export type CaptiveAction = 'interrogate' | 'release' | 'hand-over' | 'feed' | 'execute'
/** Что герой делает со зверем. Список закрыт сервером (`server/beast-taming.mjs`). */
export type BeastAction = 'calm' | 'feed' | 'scare'

type TacticalCommand =
  | { command_type: 'ScribeSpellScroll'; actor_id: string; item_id: string; confirmed: true; gold_cost: number; hours: number }
  | { command_type: 'MakeAttack'; actor_id: string; resident_id: string; item_id?: string; attack_mode?: 'melee' | 'ranged' | 'two-handed'; attack_ability?: 'str' | 'dex' }
  | { command_type: 'OpenWorldChest'; actor_id: string; container_id: string }
  | { command_type: 'CastSpell'; actor_id: string; spell_id: string; world_to: import('./types').WorldSpellPoint; slot_level?: number; casting_resource?: string }
  | { command_type: 'AdvanceRoadEvent'; actor_id: string; road_id: string; road_action: string }
  | { command_type: 'AdvanceCityJob'; actor_id: string; job_id: string; job_action: CityJobAction }
  | {command_type:'FillWaterskin';actor_id:string}
  | {command_type:'RequestCitadelEntry';actor_id:string;resident_id:string;reason:'map'|'duty'|'leave'}
  | { command_type:'PickpocketNpc'; actor_id:string; npc_id:string }
  | { command_type:'InteractWithSpell'; actor_id:string; resident_id:string; choice_id:string }
  | { command_type:'AdvanceErrand'; actor_id:string; errand_id:string; resident_id:string; choice_id:string }
  | InquiryCommand
  | { command_type: 'MoveActor'; actor_id: string; world_walk: { version: 1; ferry_from:Bank } | { version: 1; haul_from:HaulBank } | { version: 1; path: Array<{ x: number; z: number; jump?:true; floor?:1 }> } }
  | { command_type: 'StartCombat'; actor_id: string }
  | { command_type: 'AttackNpc'; actor_id: string; npc_id: string }
  | {command_type:'StartWorldTurns'|'EndWorldTurn'|'StopWorldTurns';actor_id:string}
  | { command_type: 'MoveActor'; actor_id: string; to: { x: number; y: number }; combat_point?:{x:number;z:number}; jump?:true; walk?: import('./exploration-walk').WalkRoute }
  | { command_type: 'MakeAttack'; actor_id: string; target_id: string; item_id?: string; attack_mode?: 'melee' | 'ranged' | 'thrown' | 'two-handed'; attack_ability?: 'str' | 'dex'; power_attack?: boolean; great_weapon_bonus?: boolean; sneak_attack?: boolean; zephyr_strike?: boolean; knock_out?: boolean }
  | { command_type: 'MakeAreaAttack'; actor_id: string; item_id: string; combat_point?: import('./world-combat-measures').CombatPoint; to: { x: number; y: number } }
  | { command_type: 'CastSpell'; actor_id: string; spell_id: string; target_id: string; missile_target_ids?: string[]; item_id?: string; spell_option?: string; slot_level?: number; casting_resource?: string; knock_out?: boolean }
  | { command_type: 'CastSpell'; actor_id: string; spell_id: string; twinned?: boolean; target_ids: string[]; beam_target_ids?: string[]; missile_target_ids?: string[]; item_id?: string; spell_option?: string; slot_level?: number; casting_resource?: string; knock_out?: boolean }
  | { command_type: 'CastSpell'; actor_id: string; spell_id: string; combat_point?: import('./world-combat-measures').CombatPoint; to: { x: number; y: number }; door_id?: string; item_id?: string; spell_option?: string; slot_level?: number; casting_resource?: string }
  | { command_type: 'CastSpell'; actor_id: string; spell_id: string; combat_point?: import('./world-combat-measures').CombatPoint; to: { x: number; y: number }; target_ids: string[]; missile_target_ids?: string[]; item_id?: string; spell_option?: string; slot_level?: number; casting_resource?: string; knock_out?: boolean }
  | { command_type: 'UseCombatAction'; actor_id: string; action_id: string; reaction_window_id?: string; combat_point?: import('./world-combat-measures').CombatPoint; to?: { x: number; y: number }; target_id?: string; item_id?: string; beneficiary_id?: string }
  | { command_type: 'ChangeWeapon'; actor_id: string; item_id: string }
  | { command_type: 'OperateDoor'; actor_id: string; door_id: string; intent: 'open' | 'close' | 'force' | 'lockpick'; approach?: 'mage-hand' }
  | { command_type: 'OperateSceneObject'; actor_id: string; prop_id: string; intent: SceneObjectIntent }
  | { command_type: 'ProposeCrownTrial'; actor_id: string; choice: import('./types').CrownChoice; statement: string }
  | { command_type: 'UseLevelTransition'; actor_id: string; prop_id: string }
  | { command_type: 'EndTurn'; actor_id: string; skip_enfeeblement_save?: boolean }
  | { command_type: 'ProposeParley'; actor_id: string; skill: 'persuasion' | 'intimidation' }
  | { command_type: 'SettleParley'; actor_id: string; outcome: ParleyOutcome }
  | { command_type: 'ResolveHeroDeath'; actor_id: string; resolution: 'resurrect' | 'replace'; replacement_name?: string }
  | { command_type: 'EquipItem'; actor_id: string; item_id: string; equipped: boolean; equip_slot?: 'off_hand' }
  | { command_type: 'UseItem'; actor_id: string; item_id: string; target_id?: string; charges_to_spend?: number; to?: { x: number; y: number }; use_mode?: ItemUseOptions['useMode']; weapon_id?: string }
  | { command_type: 'TransferItem'; actor_id: string; item_id: string; recipient_id: string; quantity: number }
  | { command_type: 'ChooseDialogueOption'; actor_id: string; npc_id: string; option_id: string }
  // Шаг на развилке сценария: игрок только предлагает его отряду, исход пишет
  // сервер по решению голосования.
  | { command_type: 'ProposeScenarioLine'; actor_id: string; line_id: string; choice: string }
  // Отметка ведущего: обещание исполнено или нарушено. Отношение NPC сдвигает сервер.
  | { command_type: 'ResolveNpcPromise'; actor_id: string; promise_id: string; status: 'fulfilled' | 'broken' }
  | { command_type: 'AttuneItem'; actor_id: string; item_id: string; attuned: boolean }
  | { command_type: 'ActivateItem'; actor_id: string; item_id: string; activated: boolean }
  | { command_type: 'SetSpellBonusPreference'; actor_id: string; spell_id: 'bless'; enabled: boolean }
  | { command_type: 'SetReactionPreference'; actor_id: string; reaction_id: string; mode: ReactionMode }
  | { command_type: 'InterrogateCaptive'; actor_id: string; captive_id: string; skill: CaptiveInterrogationSkill }
  | { command_type: 'ReleaseCaptive'; actor_id: string; captive_id: string }
  | { command_type: 'HandCaptiveToGuards'; actor_id: string; captive_id: string }
  | { command_type: 'FeedCaptive'; actor_id: string; captive_id: string }
  | { command_type: 'ExecuteCaptive'; actor_id: string; captive_id: string }
  | { command_type: 'CalmBeast'; actor_id: string; beast_id: string }
  | { command_type: 'FeedBeast'; actor_id: string; beast_id: string }
  | { command_type: 'ScareWithBeast'; actor_id: string; beast_id: string }
  | { command_type: 'ResolveGuardEncounter'; actor_id: string; resolution: GuardResolution; skill: 'stealth' | 'athletics' }
  // Обыск: только ключи. Название, вес, цена и механика вещи лежат в самом
  // контейнере — клиент их не называет и назвать не может.
  | { command_type: 'LootContainer'; actor_id: string; container_id: string; lines: Array<{ item_instance_id: string; quantity: number }>; recipient_id?: string }
  | { command_type: 'OpenTavernDiceRound'; actor_id: string; npc_id: string; stake_cp: number }
  | { command_type: 'AnswerTavernDiceRound'; actor_id: string; approach: TavernDiceApproach }
  | { command_type: 'LeaveTavernDiceRound'; actor_id: string }
  | { command_type: 'OrderTavernDrink'; actor_id: string }
  | { command_type: 'SendLetter'; actor_id: string; addressee_kind: LetterAddresseeKind; addressee_id: string; body: string }
  | { command_type: 'ReceiveNpcBlessing'; actor_id: string; npc_id: string }
  | { command_type: 'ImportCharacter'; actor_id: string; document: unknown }
  | { command_type: 'RollCharacterAbilities'; actor_id: string; roll_index: number }
  | { command_type: 'RollCharacterWealth'; actor_id: string; character_class: string }
  | ({ command_type: 'LevelUp'; actor_id: string; expected_level: number } & Partial<LevelClassChoice>)

type CharacterBuildCommand =
  | {
      command_type: 'SetCharacterChoices'
      actor_id: string
      subclass: string
      class_skill_proficiencies: string[]
      selected_feature_ids: string[]
      ability_score_level?: number
      ability_score_increases?: string[]
      ability_score_feat?: { id: string; choices: Record<string, unknown> }
    }
  | {
      command_type: 'SetSpellSelections'
      spell_class?: string
      actor_id: string
      known_spell_ids: string[]
      prepared_spell_ids: string[]
    }

type TacticalCommandResult = {
  authoritative_state?: GameState
  narration?: string
  mechanics?: GameEvent[]
  npc_turns?: CombatVisualBatch['npcTurns']
  room_version?: number
  state_version?: number
  turn_id?: string | null
  narration_message_id?: string | null
  narration_speaker?: 'narrator' | 'system'
  narration_author?: string
  /**
   * Первая фаза ручного броска: сервер объявил проверку и ничего не
   * закоммитил. Приходит только у двухфазных команд доски (парлей).
   */
  check?: { check_id?: string; label: string; modifier: number; difficulty: number; sides: 20; ability?: string | null; skill?: string | null; advantage?: boolean; disadvantage?: boolean } | null
  error?: string
  code?: string
  /**
   * Свежий список добычи в **отказе**: сервер прикладывает его к конфликту
   * версии и к кодам `LOOT_*`, означающим «содержимое под тобой изменилось»
   * (`server/index.mjs`). Приходит только вместе с `error`.
   */
  loot_containers?: LootContainersProjection
  /**
   * Запись летописи об этом же контейнере, приложенная к тому же отказу. Имя
   * успевшего живёт только в летописи, а она доезжает следующим опросом
   * комнаты — то есть уже после того, как свежий список убрал карточку с
   * экрана. Приходит только вместе с `loot_containers`.
   */
  loot_taken?: BattleEvent
}

export type PendingTacticalCommand = {
  campaignId: string
  message: string
  kind: 'tactical' | 'rest'
}

export type CommandOutcome =
  | { ok: true; lootInventory?: Player['inventory']; dialogueRoll?: DialogueRoll; errandReply?: string; spellReply?: string; pocketReply?: string }
  | { ok: false; error: string; conflict?: boolean; uncertain?: boolean }

export type WeaponAttackChoice = {
  attackMode?: 'melee' | 'ranged' | 'thrown' | 'two-handed'
  attackAbility?: 'str' | 'dex'
  powerAttack?: boolean
  greatWeaponBonus?: boolean
  sneakAttack?: boolean
  zephyrStrike?: boolean
  knockOut?: boolean
  note?: string
}

type MerchantCommandResult = {
  authoritative_state?: GameState
  merchant_view?: MerchantView
  idempotent_replay?: boolean
  narration?: string
  narration_message_id?: string
  room_version?: number
  error?: string
  code?: string
}

/**
 * `revoked` — сервер закрыл живой поток кадром `access` (аудит PR #131,
 * LIVE-01/02), а сверка аккаунта и комнаты подтвердила, что доступа нет.
 * Вслепую такой поток не переподключается.
 */
export type ConnectionState = 'connecting' | 'connected' | 'reconnecting' | 'offline' | 'revoked'

type RoomSnapshot = {
  version?: number
  state?: GameState | null
}

type ApiErrorDetails = {
  error?: string
  code?: string
}

export type ShopAssemblyOptions = {
  settlementType: 'village' | 'town' | 'city' | 'outpost' | 'traveling'
  theme: 'general' | 'provisions' | 'arms' | 'healing'
  budgetCp: number
}

export type EncounterAssemblyOptions = {
  difficulty: EncounterDifficulty
  theme: EncounterTheme
}

type MerchantLifecycleCommand =
  | { command_type: 'MoveMerchant'; merchant_id: string; location: string; location_id?: string }
  | { command_type: 'SetMerchantAvailability'; merchant_id: string; available: boolean }

type MerchantLifecycleResult = TacticalCommandResult & {
  shop_proposal?: { merchant: Merchant; proposal_id: string; source: string }
}

type EncounterAssemblyResult = TacticalCommandResult & {
  encounter_proposal?: EncounterProposal
}

let localCommandSequence = 0
const commandId = () => globalThis.crypto?.randomUUID?.() ?? `command-${Date.now()}-${++localCommandSequence}`
const clock = () => new Intl.DateTimeFormat('ru', { hour: '2-digit', minute: '2-digit' }).format(new Date())

function apiRequestError(response: Response, details: ApiErrorDetails | null, fallback: string) {
  return new ApiRequestError(details?.error || fallback, response.status, details?.code)
}

function stateVersionConflictMessage(refreshed: boolean) {
  return refreshed
    ? 'Другой игрок уже изменил состояние кампании. Состояние обновлено — проверьте изменения и повторите действие. Ваш ввод сохранён.'
    : 'Другой игрок уже изменил состояние кампании. Не удалось обновить его автоматически — обновите страницу и повторите действие. Ваш ввод сохранён.'
}

/** Текст отказа решения отряда; при неизвестном исходе — с подсказкой, что повтор безопасен (REC-02). */
function partyDecisionError(error: unknown, fallback: string) {
  const message = error instanceof Error ? error.message : fallback
  return isTacticalCommandUnknown(error) ? `${message} Повторите то же действие: дважды оно не запишется.` : message
}

function stateForPersistence(state: GameState): GameState {
  return { ...state, engine_mode: 'enforce', pendingCheck: null, pendingAction: null, ...(state.isNarrating ? { isNarrating: false } : {}) }
}

/**
 * Достраивает карту сцены из клиентского кэша. `null` означает, что дельта
 * пришла от карты, которой у нас нет: обновление потеряно и нужен полный
 * запрос. Разбор идёт на **каждом** сообщении, даже если само состояние потом
 * отложится в очередь, — иначе цепочка дельт рвётся на первом же пропуске.
 */
function roomWithSceneMap(room: RoomSnapshot): RoomSnapshot | null {
  if (!room.state?.scene) return room
  const scene = resolveSceneMap(room.state.scene)
  if (!scene) return null
  return scene === room.state.scene ? room : { ...room, state: { ...room.state, scene } }
}

function roomUrl(sessionCode: string, mapHash = '') {
  const base = `/api/rooms/${encodeURIComponent(sessionCode)}`
  return mapHash ? `${base}?map_hash=${encodeURIComponent(mapHash)}` : base
}

function transportFetch(input: RequestInfo | URL, init: RequestInit = {}) {
  return fetch(input, memoryTransportRequestInit(init))
}

function loadState(initialCampaignIds?: ReadonlySet<string>): GameState {
  const requested = new URLSearchParams(window.location.search).get('room')?.toUpperCase()
  const inviting = requested && new URLSearchParams(window.location.hash.slice(1)).has('invite')
  const pendingInvite = inviting && initialCampaignIds && !initialCampaignIds.has(requested)
  const selected = pendingInvite ? '' : requested || localStorage.getItem(ACTIVE_CAMPAIGN_KEY)?.toUpperCase()
  // Пока комната не выбрана, показываем пустую оболочку, а не демо-мир.
  if (!selected) return structuredClone(emptyState)
  // Never restore a viewer-specific campaign projection from a cross-account
  // local cache. The authenticated room/SSE endpoints repopulate it.
  return { ...structuredClone(emptyState), sessionCode: selected, campaign: 'Загрузка кампании…' }
}

export function useGameSession(options: {
  accountId?: string
  /** Членство для решения, требуется ли вступление по ссылке-приглашению. */
  initialCampaignIds?: ReadonlySet<string>
  /**
   * Сервер отозвал живой поток (аудит PR #131, LIVE-01/02). Обычно это
   * обновление аккаунта через `/api/auth/me`: завершённый вход вернёт экран
   * входа, а хук после этого один раз сверит доступ к комнате.
   */
  onAccessRevoked?: (reason: string) => unknown
} = {}) {
  const accountId = String(options.accountId ?? '').trim()
  const onAccessRevokedRef = useRef(options.onAccessRevoked)
  onAccessRevokedRef.current = options.onAccessRevoked
  const [state, setState] = useState<GameState>(() => loadState(options.initialCampaignIds))
  const [connectionState, setConnectionState] = useState<ConnectionState>('connecting')
  const [lastDialogueAnswer, setLastDialogueAnswer] = useState('')
  const [pendingClarification, setPendingClarification] = useState<ActionClarification | null>(null)
  const [dialogueDraft, setDialogueDraft] = useState<{ id: number; text: string; kind: PlayerRequestKind; actorId: string; campaignId: string } | null>(null)
  const editingProposal = useRef<{ campaignId: string; actorId: string; checkId?: string; proposalId?: string; check?: GameState['pendingCheck'] } | null>(null)
  useEffect(() => {
    setPendingClarification(null)
    setDialogueDraft(null)
    setLastDialogueAnswer('')
    editingProposal.current = null
  }, [state.sessionCode])
  const [tacticalBusy, setTacticalBusy] = useState(false)
  const [tacticalError, setTacticalError] = useState<string | null>(null)
  // Стабильная ссылка: стол передаёт её дальше, и новая стрелка на каждой
  // перерисовке ломала бы сравнение пропсов у потребителей.
  const clearTacticalError = useCallback(() => setTacticalError(null), [])
  const [merchantBusy, setMerchantBusy] = useState(false)
  const [merchantError, setMerchantError] = useState<string | null>(null)
  const [directorBusy, setDirectorBusy] = useState(false)
  const [directorError, setDirectorError] = useState<string | null>(null)
  const [pendingTacticalCommand, setPendingTacticalCommand] = useState<PendingTacticalCommand | null>(null)
  const [combatVisualBatch, setCombatVisualBatch] = useState<CombatVisualBatch | null>(null)
  const [merchantView, setMerchantView] = useState<MerchantView | null>(null)
  const [merchantNarration, setMerchantNarration] = useState<string | null>(null)
  const stateRef = useRef(state)
  const accountScopeRef = useRef(accountId)
  accountScopeRef.current = accountId
  const tacticalRecoveryByCampaign = useRef<Map<string, TacticalCommandRecovery>>(new Map())
  const roomVersion = useRef(0)
  const openingRoom = useRef<{ accountId: string; campaignId: string; request: Promise<void> } | null>(null)
  // Отзыв и восстановление доступа меняют ссылку. Снимок прежнего входа
  // устарел даже при том же номере комнаты и той же учётной записи.
  const roomAccess = useRef({ revoked: false })
  const [rejoined, setRejoined] = useState(0)
  const busy = useRef(false)
  const directorBusyRef = useRef(false)
  const directorPendingRequestRef = useRef<{ accountId: string; campaignId: string; actorId: string; playerAction: string; interactionId?: string; key: string } | null>(null)
  const tacticalBusyRef = useRef(false)
  const tacticalRequestEpoch = useRef(0)
  const merchantBusyRef = useRef(false)
  const merchantEpoch = useRef(0)
  const clearMerchantView = useCallback(() => {
    setMerchantError(null)
    setMerchantView(null)
    setMerchantNarration(null)
  }, [])
  // При выходе GameApp размонтируется. Поздний ответ не должен записать
  // старую кампанию поверх уже открытой под другим аккаунтом.
  useEffect(() => () => { merchantEpoch.current += 1 }, [])
  const freeRollBusy = useRef(false)
  const questRequestBusy = useRef(false)
  const pendingQuestRequest = useRef<{ campaignId: string; playerId: string; questId: string; action: 'accept' | 'abandon'; key: string } | null>(null)
  const [questDecisionBusy, setQuestDecisionBusy] = useState(false)
  const fullRoomRequest = useRef<{ campaignId: string; request: Promise<boolean> } | null>(null)
  const actionEpoch = useRef(0)
  // Вторая фаза ручного броска для команд доски. `rollPendingCheck` объявлен
  // раньше `executeTacticalCommand`, и прямая зависимость читалась бы до
  // инициализации константы; ссылка проставляется сразу после объявления.
  const tacticalCommandRef = useRef<
    ((command: TacticalCommand, message: string, dice?: { manualRoll?: boolean; roll?: RollResult; idempotencyKey?: string }) => Promise<CommandOutcome>) | null
  >(null)
  const queuedRooms = useRef<QueuedRoomSnapshot<GameState>[]>([])
  const recoveryStorage = () => {
    try { return window.sessionStorage } catch { return null }
  }
  const pendingRecoveryForCampaign = useCallback((campaignId: string) => {
    const id = String(campaignId ?? '').toUpperCase()
    if (!id) return null
    const cached = tacticalRecoveryByCampaign.current.get(id)
    if (cached) return cached
    const key = pendingTacticalCommandStorageKey(accountId, id)
    const restored = readPendingTacticalCommand(recoveryStorage(), key)
    if (!restored || restored.campaignId !== id) return null
    tacticalRecoveryByCampaign.current.set(id, restored)
    return restored
  }, [accountId])
  const rememberPendingTacticalCommand = useCallback((pending: TacticalCommandRecovery, visible = true) => {
    const normalized = { ...pending, campaignId: String(pending.campaignId).toUpperCase() }
    const key = pendingTacticalCommandStorageKey(accountId, normalized.campaignId)
    writePendingTacticalCommand(recoveryStorage(), key, normalized)
    // Поздний ответ прежнего аккаунта сохраняется только под его ключом.
    if (accountScopeRef.current !== accountId) return
    tacticalRecoveryByCampaign.current.set(normalized.campaignId, normalized)
    if (visible && stateRef.current.sessionCode === normalized.campaignId) setPendingTacticalCommand(tacticalCommandView(normalized))
  }, [accountId])
  const forgetPendingTacticalCommand = useCallback((campaignId: string, requestId?: string) => {
    const id = String(campaignId ?? '').toUpperCase()
    const key = pendingTacticalCommandStorageKey(accountId, id)
    const sameAccount = accountScopeRef.current === accountId
    const pending = sameAccount ? tacticalRecoveryByCampaign.current.get(id) : readPendingTacticalCommand(recoveryStorage(), key)
    if (!pending || (requestId && pending.requestId !== requestId)) return
    clearPendingTacticalCommand(recoveryStorage(), key)
    if (!sameAccount) return
    tacticalRecoveryByCampaign.current.delete(id)
    if (stateRef.current.sessionCode === id) setPendingTacticalCommand(null)
  }, [accountId])
  useEffect(() => {
    accountScopeRef.current = accountId
    tacticalRecoveryByCampaign.current.clear()
    setPendingTacticalCommand(null)
    return () => { accountScopeRef.current = '' }
  }, [accountId])
  useEffect(() => {
    setPendingTacticalCommand(tacticalCommandView(pendingRecoveryForCampaign(state.sessionCode)))
  }, [pendingRecoveryForCampaign, state.sessionCode])
  const persistLocal = useCallback((next: GameState) => {
    localStorage.setItem(ACTIVE_CAMPAIGN_KEY, next.sessionCode)
  }, [])

  const applyRemote = useCallback((next: GameState, campaignChange = false): boolean => {
    if (!campaignChange && roomAccess.current.revoked) return false
    // Аудит PR #131, REC-04: сменить кампанию на экране может только
    // `switchCampaign`. Любой другой снимок или ответ чужой кампании —
    // поздний хвост прежней — отбрасывается, а не перекрывает текущую.
    if (!campaignChange && stateRef.current.sessionCode && !sameCampaign(stateRef.current.sessionCode, next.sessionCode)) return false
    // Ответы команд и бросков приходят с картой целиком: разбор здесь только
    // запоминает её в кэше, чтобы следующая дельта было к чему приложить.
    const scene = next.scene ? resolveSceneMap(next.scene) : null
    const recovered = stateForPersistence(scene && scene !== next.scene ? { ...next, scene } : next)
    // Карточка проверки принадлежит этому игроку. Серверный снимок комнаты
    // её не содержит, а рассылать её соседнему игроку нельзя.
    const keepsCampaign = stateRef.current.sessionCode === recovered.sessionCode
    const pendingAction = pendingActionForSnapshot(stateRef.current, recovered)
    if (keepsCampaign && stateRef.current.pendingAction && !pendingAction) setTacticalError('Обстановка изменилась. Отправьте заявку заново, чтобы согласовать маршрут.')
    const local = {
      ...recovered,
      // В групповой фазе снимок канонически указывает на первого участника,
      // но соседний клиент должен сохранить выбранного им союзника, если тот
      // ещё не завершил свою фазу.
      activePlayerId: keepsCampaign && currentTurnActorIds(recovered).includes(String(stateRef.current.activePlayerId ?? ''))
        ? stateRef.current.activePlayerId
        : currentTurnActorId(recovered),
      pendingCheck: keepsCampaign ? stateRef.current.pendingCheck : null,
      pendingAction,
    }
    stateRef.current = local
    setState(local)
    persistLocal(recovered)
    return true
  }, [persistLocal])

  /**
   * Снимок комнаты из потока, опроса или полного перезапроса. `sourceCampaignId`
   * — кампания, для которой его запросили. Аудит PR #131, REC-04: сначала
   * кампания, потом версия — номер чужого журнала не сдвигает счётчик текущей.
   */
  const applyRoomSnapshot = useCallback((room: RoomSnapshot, sourceCampaignId: string) => {
    if (!room.state || roomAccess.current.revoked) return
    if (!roomSnapshotAcceptable(stateRef.current.sessionCode, sourceCampaignId, room.state)) return
    roomVersion.current = latestRoomVersion(roomVersion.current, room.version)
    applyRemote(room.state)
  }, [applyRemote])

  /**
   * Ответ запроса, отправленного для `campaignId`. Аудит PR #131, REC-04:
   * поздний ответ прежней кампании не сдвигает счётчик версии текущей и не
   * подменяет её экран.
   */
  const applyCampaignResponse = useCallback((campaignId: string, version: unknown, next: GameState) => {
    if (!sameCampaign(stateRef.current.sessionCode, campaignId)) return false
    roomVersion.current = latestRoomVersion(roomVersion.current, version)
    return applyRemote(next)
  }, [applyRemote])

  /**
   * Карта сцены не собралась из кэша — значит обновление потеряно. Единственный
   * правильный ответ: запросить комнату целиком и получить карту без дельты.
   */
  const refreshFullRoom = useCallback((force = false): Promise<boolean> => {
    // Запрос помнит свою кампанию: ответ, пришедший после смены кампании, к
    // новой не применяется, а запрос новой не ждёт чужой (аудит PR #131, REC-04).
    const campaignId = stateRef.current.sessionCode
    const access = roomAccess.current
    if (access.revoked) return Promise.resolve(false)
    if (fullRoomRequest.current?.campaignId === campaignId) return fullRoomRequest.current.request
    const request = (async () => {
      try {
        const response = await transportFetch(roomUrl(campaignId))
        if (!response.ok) return false
        const received = await response.json() as RoomSnapshot & { version?: number }
        if (access !== roomAccess.current || !sameCampaign(stateRef.current.sessionCode, campaignId)) return false
        const room = roomWithSceneMap(received)
        if (!room?.state) return false
        if (force || Number(room.version) > roomVersion.current) applyRoomSnapshot(room, campaignId)
        return true
      } catch (error) {
        console.warn('Не удалось перезапросить состояние кампании целиком:', error)
        return false
      }
    })()
    const entry = { campaignId, request }
    fullRoomRequest.current = entry
    void request.finally(() => {
      if (fullRoomRequest.current === entry) fullRoomRequest.current = null
    })
    return request
  }, [applyRoomSnapshot])

  const normalizeCommandError = useCallback(async (error: unknown): Promise<Error> => {
    if (!isStateVersionConflictError(error)) {
      return error instanceof Error ? error : new Error('Сервер отклонил действие')
    }
    const refreshed = await refreshFullRoom(true)
    return new ApiRequestError(stateVersionConflictMessage(refreshed), error.status, error.code)
  }, [refreshFullRoom])

  const responseCommandError = useCallback(async (
    response: Response,
    details: ApiErrorDetails | null,
    fallback: string,
  ) => normalizeCommandError(apiRequestError(response, details, fallback)), [normalizeCommandError])

  // Аудит PR #131, REC-04: запись очереди помнит кампанию, из потока которой
  // пришла, а выбор отложенного снимка сначала отсекает чужие кампании и только
  // потом сравнивает номера (`src/room-stream.mjs`).
  const queueRoomSnapshot = useCallback((room: RoomSnapshot, sourceCampaignId: string) => {
    queuedRooms.current = enqueueRoomSnapshot(queuedRooms.current, sourceCampaignId, room)
  }, [])

  const flushQueuedRooms = useCallback(() => {
    if (busy.current || tacticalBusyRef.current || merchantBusyRef.current || directorBusyRef.current) return
    const latest = takeQueuedRoom(queuedRooms.current, stateRef.current.sessionCode, roomVersion.current)
    queuedRooms.current = []
    if (latest) applyRoomSnapshot(latest, latest.campaignId)
  }, [applyRoomSnapshot])

  const persistRemote = useCallback((_next: GameState) => {
    // Room JSON is a server-owned read model. Gameplay and shared state are
    // persisted only by typed campaign endpoints and their event commits.
  }, [])

  // Каждая вкладка получает только собственную проекцию по SSE и HTTP.
  // Общий канал вкладок переживает смену входа и не проверяет членство.
  useEffect(() => {
    if (!state.sessionCode) {
      setConnectionState('offline')
      return
    }
    if (!('EventSource' in window)) {
      setConnectionState('offline')
      return
    }
    const campaignId = state.sessionCode
    let active = true
    let source: EventSource | null = null
    let retryTimer: number | null = null
    let retryDelay = 1_000
    let retryScheduled = false
    let revoked = false
    const receive = (event: MessageEvent<string>) => {
      try {
        // Аудит PR #131, REC-04: кадр потока прежней кампании, долетевший уже
        // после переключения, не трогает ни экран, ни кэш карт, ни очередь.
        if (!active || revoked || !sameCampaign(stateRef.current.sessionCode, campaignId)) return
        const received = JSON.parse(event.data) as RoomSnapshot
        if (!received.state) return
        const room = roomWithSceneMap(received)
        if (!room) {
          void refreshFullRoom()
          return
        }
        if (busy.current || tacticalBusyRef.current || merchantBusyRef.current || directorBusyRef.current) {
          queueRoomSnapshot(room, campaignId)
          return
        }
        applyRoomSnapshot(room, campaignId)
      } catch (error) {
        console.warn('Realtime-событие комнаты отклонено:', error)
      }
    }
    const receivePing = (event: MessageEvent<string>) => {
      if (active && !revoked && sameCampaign(stateRef.current.sessionCode, campaignId)) receivePartyPing(campaignId, event.data)
    }
    const receivePresence = (event: MessageEvent<string>) => {
      try {
        if (!active || revoked || !sameCampaign(stateRef.current.sessionCode, campaignId)) return
        const payload = JSON.parse(event.data) as { typing_actor_ids?: string[] }
        const typingActorIds = Array.isArray(payload.typing_actor_ids) ? payload.typing_actor_ids.map(String) : []
        setState((current) => {
          const next = {
            ...current,
            presence: {
              transport: 'sse' as const,
              connected_users: current.presence?.connected_users ?? 0,
              connected_heroes: current.presence?.connected_heroes ?? 0,
              online_hero_ids: current.presence?.online_hero_ids ?? [],
              typing_actor_ids: typingActorIds,
            },
          }
          stateRef.current = next
          return next
        })
      } catch (error) {
        console.warn('Realtime-событие присутствия отклонено:', error)
      }
    }
    const receiveNarration = (event: MessageEvent<string>) => {
      try {
        if (!active || revoked || !sameCampaign(stateRef.current.sessionCode, campaignId)) return
        const preview = parseNarrationPreview(event.data)
        if (!preview) return
        // Предпросмотр уходит слушателям `ai-client`, а не в состояние хука:
        // прежнее состояние никто не читал, а каждый кадр потока
        // перерисовывал весь стол.
        publishNarrationPreview(state.sessionCode, preview)
      } catch (error) {
        console.warn('Потоковое повествование отклонено:', error)
      }
    }
    const closeSource = () => {
      if (!source) return
      source.removeEventListener('room', receive as EventListener)
      source.removeEventListener('party.ping', receivePing as EventListener)
      source.removeEventListener('presence', receivePresence as EventListener)
      source.removeEventListener('narration.start', receiveNarration as EventListener)
      source.removeEventListener('narration.chunk', receiveNarration as EventListener)
      source.removeEventListener('narration.complete', receiveNarration as EventListener)
      source.removeEventListener('access', receiveAccess as EventListener)
      source.close()
      source = null
    }
    // Комната могла быть удалена или в адресе просто опечатка. Без этой
    // проверки клиент вечно переподключался к 404 и держал статус
    // «Связь восстанавливается…».
    let opened = false
    let failedConnects = 0
    const stopIfRoomMissing = async (finalState: ConnectionState = 'offline') => {
      const access = roomAccess.current
      try {
        const response = await transportFetch(`/api/rooms/${encodeURIComponent(state.sessionCode)}`)
        const room = await response.json().catch(() => null) as { state?: unknown } | null
        if (response.ok && room?.state) return false
      } catch {
        if (finalState !== 'revoked') return false
      }
      if (!active || roomAccess.current !== access || !sameCampaign(stateRef.current.sessionCode, campaignId)) return true
      active = false
      closeSource()
      if (finalState === 'revoked') {
        const closed = { ...structuredClone(emptyState), sessionCode: campaignId, campaign: 'Доступ к кампании закрыт' }
        stateRef.current = closed
        setState(closed)
        forgetSceneMaps()
        setLastDialogueAnswer('')
        setDialogueDraft(null)
        setPendingClarification(null)
        setCombatVisualBatch(null)
      }
      setConnectionState(finalState)
      return true
    }
    // Аудит PR #131, LIVE-01/02: кадр `access` с отзывом окончателен для этого
    // потока. Раньше сервер закрывал поток, клиент видел обрыв и бесконечно
    // переподключался с паузой до 30 с, каждый раз упираясь в 401/403. Теперь
    // поток закрывается сразу (иначе браузер сам переподключится по `retry:`),
    // аккаунт сверяется один раз через `onAccessRevoked` — завершённый вход
    // возвращает экран входа, — и один раз проверяется доступ к комнате. Доступ
    // подтвердился (сервер, например, не смог сверить права из-за временной
    // ошибки) — переподключение уже не вслепую; нет — поток остаётся закрытым,
    // а игрок видит, что доступ к кампании закрыт.
    function receiveAccess(event: MessageEvent<string>) {
      const revocation = streamAccessRevocation(event.data)
      if (!active || !revocation || revoked || !sameCampaign(stateRef.current.sessionCode, campaignId)) return
      revoked = true
      const denied = { revoked: true }
      roomAccess.current = denied
      // Поздние ответы команд и отложенные снимки содержат прежнюю проекцию.
      // Отбрасываем их до сверки прав, даже при повторном входе тем же героем.
      openingRoom.current = null
      fullRoomRequest.current = null
      queuedRooms.current = []
      actionEpoch.current += 1
      tacticalRequestEpoch.current += 1
      merchantEpoch.current += 1
      busy.current = tacticalBusyRef.current = merchantBusyRef.current = false
      setTacticalBusy(false)
      setMerchantBusy(false)
      clearMerchantView()
      closeSource()
      if (retryTimer !== null) window.clearTimeout(retryTimer)
      retryTimer = null
      retryScheduled = false
      setConnectionState('reconnecting')
      void (async () => {
        try { await onAccessRevokedRef.current?.(revocation.reason) } catch { /* сверка аккаунта не решает судьбу потока */ }
        if (!active || roomAccess.current !== denied) return
        if (await stopIfRoomMissing('revoked')) return
        if (!active || roomAccess.current !== denied) return
        roomAccess.current = { revoked: false }
        revoked = false
        opened = false
        failedConnects = 0
        retryDelay = 1_000
        connect()
      })()
    }
    const scheduleReconnect = () => {
      if (!active || retryScheduled || revoked) return
      if (!opened && ++failedConnects >= 2) { void stopIfRoomMissing().then((stopped) => { if (!stopped) failedConnects = 0 }) }
      retryScheduled = true
      setConnectionState('reconnecting')
      closeSource()
      retryTimer = window.setTimeout(() => {
        retryScheduled = false
        retryTimer = null
        connect()
      }, retryDelay)
      retryDelay = Math.min(30_000, retryDelay * 2)
    }
    function connect() {
      if (!active) return
      setConnectionState('connecting')
      const nextSource = new EventSource(`/api/campaigns/${encodeURIComponent(state.sessionCode)}/stream?memory_transport=${MEMORY_TRANSPORT_VERSION}`)
      source = nextSource
      nextSource.addEventListener('room', receive as EventListener)
      nextSource.addEventListener('party.ping', receivePing as EventListener)
      nextSource.addEventListener('presence', receivePresence as EventListener)
      nextSource.addEventListener('narration.start', receiveNarration as EventListener)
      nextSource.addEventListener('narration.chunk', receiveNarration as EventListener)
      nextSource.addEventListener('narration.complete', receiveNarration as EventListener)
      nextSource.addEventListener('access', receiveAccess as EventListener)
      nextSource.onopen = () => {
        if (!active || revoked || nextSource !== source) return
        retryDelay = 1_000
        opened = true
        failedConnects = 0
        setConnectionState('connected')
        flushQueuedRooms()
      }
      nextSource.onerror = scheduleReconnect
    }
    connect()
    return () => {
      active = false
      if (retryTimer !== null) window.clearTimeout(retryTimer)
      closeSource()
    }
  }, [applyRoomSnapshot, clearMerchantView, flushQueuedRooms, queueRoomSnapshot, refreshFullRoom, rejoined, state.sessionCode])

  // Пакет анимации принадлежит одной кампании. При смене комнаты это состояние
  // представления сбрасывается, чтобы не проиграть последний ход чужого стола.
  useEffect(() => { setCombatVisualBatch(null) }, [state.sessionCode])

  useEffect(() => {
    if (!busy.current && !tacticalBusy && !merchantBusy && !directorBusy) flushQueuedRooms()
  }, [directorBusy, flushQueuedRooms, merchantBusy, state.isNarrating, tacticalBusy])

  useEffect(() => {
    // Пока кампания не выбрана, опрашивать нечего: запрос уходил на
    // `/api/rooms/` и раз в 15 секунд писал в консоль «Комната недоступна».
    if (!state.sessionCode) return
    const campaignId = state.sessionCode
    let active = true
    const sync = async (opening = false): Promise<void> => {
      const access = roomAccess.current
      if (access.revoked) return
      try {
        // Сервер узнаёт, какая карта уже есть, и молчит о ней, если она не
        // менялась. При входе у нового зрителя своей карты ещё нет.
        const response = opening
          ? await fetchWithTimeout(roomUrl(campaignId), {}, 20_000, 'Кампания не загрузилась вовремя. Попробуйте ещё раз.')
          : await transportFetch(roomUrl(campaignId, latestSceneMapHash()))
        if (!response.ok && !opening) return
        const received = await response.json() as RoomSnapshot & { version: number; error?: string }
        // Аудит PR #131, REC-04: кампания проверяется до сравнения версий.
        if (!active || roomAccess.current !== access || accountScopeRef.current !== accountId || !sameCampaign(stateRef.current.sessionCode, campaignId)) return
        if (opening && openingRoom.current?.request !== first) return
        if (opening && (!response.ok || !received?.state)) throw new Error(received?.error || 'Кампания не найдена')
        const resolved = roomWithSceneMap(received)
        if (!resolved) { void refreshFullRoom(); return }
        const room = resolved as RoomSnapshot & { version: number }
        // Пустую комнату больше не засеваем демо-миром: выдуманный отряд
        // уезжал на сервер и подменял «кампаний пока нет».
        if (room.state && (room.version > roomVersion.current || (opening && !roomVersion.current && !stateRef.current.players.length))) {
          if (busy.current || tacticalBusyRef.current || merchantBusyRef.current || directorBusyRef.current) {
            queueRoomSnapshot(room, campaignId)
          } else {
            applyRoomSnapshot(room, campaignId)
          }
        }
      } catch (error) {
        if (opening) throw error
        console.warn('Комната временно недоступна:', error)
      }
    }
    // При входе по ссылке App также вызывает switchCampaign. Оба ждут один
    // снимок, а применять его можно только здесь, с учётом уже пришедшего SSE.
    const opening = stateRef.current.campaign === 'Загрузка кампании…' && !stateRef.current.players.length
    if (opening) forgetSceneMaps()
    const first = sync(opening)
    const release = () => { if (openingRoom.current?.request === first) openingRoom.current = null }
    if (opening) {
      openingRoom.current = { accountId, campaignId, request: first }
      void first.then(release, release)
    }
    const timer = window.setInterval(sync, 15_000)
    return () => { active = false; release(); window.clearInterval(timer) }
  }, [accountId, applyRemote, applyRoomSnapshot, flushQueuedRooms, persistRemote, queueRoomSnapshot, refreshFullRoom, state.sessionCode])

  const commit = useCallback((next: GameState) => {
    stateRef.current = next
    setState(next)
    const shared = stateForPersistence(next)
    persistLocal(shared)
    persistRemote(next)
  }, [persistLocal, persistRemote])

  const mutate = useCallback((recipe: (current: GameState) => GameState) => {
    const current = stateRef.current
    const next = recipe(current)
    if (next === current) return
    stateRef.current = next
    setState(next)
    const shared = stateForPersistence(next)
    persistLocal(shared)
    persistRemote(next)
  }, [persistLocal, persistRemote])

  const finishTurn = useCallback((current: GameState, action: string, aiResult: AiTurnResult, roll?: RollResult): GameState => {
    const base = mergeAuthoritativeState(current, aiResult)
    const consumesTurn = aiResult.turn_consumed !== false
    // Служебные команды (`/why`) сервер подписывает «Разбор правил», а не
    // Рассказчиком. Оптимистичная копия обязана совпадать с серверной записью
    // и по автору, и по id — иначе после опроса комнаты текст задваивается.
    const metaCommand = /^\s*\//u.test(action)
    const narratorMessage: Message = {
      id: aiResult.narration_message_id ?? `${Date.now()}-agent`,
      speaker: metaCommand ? 'system' : 'narrator',
      author: metaCommand ? 'Разбор правил' : 'Рассказчик',
      timestamp: new Intl.DateTimeFormat('ru', { hour: '2-digit', minute: '2-digit' }).format(new Date()),
      text: aiResult.narration, roll: aiResult.effects.roll ?? roll, turnConsumed: metaCommand ? undefined : consumesTurn,
      ...(aiResult.narration_origin ? { narrationOrigin: aiResult.narration_origin } : {}),
      // Ставки приходили в ответе, но нигде не показывались: игрок узнавал СЛ
      // и цену провала только из объяснения `/why`, если додумывался спросить.
      ...(aiResult.stakes ? { stakes: aiResult.stakes } : {}),
    }
    const narrationPersisted = Boolean(aiResult?.narration_message_id)
      && base.messages.some((message) => message.id === aiResult?.narration_message_id)
    return {
      ...base,
      state_version: aiResult?.state_version ?? base.state_version,
      isNarrating: false,
      pendingCheck: null,
      pendingAction: null,
      activePlayerId: base.activePlayerId,
      messages: narrationPersisted || !aiResult.narration.trim() ? base.messages : [...base.messages, narratorMessage],
    }
  }, [])

  // `npcDialogue` — реплика из окна разговора с `npcId`: сервер читает её только
  // как речь собеседнику, без проверки навыка и иного маршрута действия.
  const submitAction = useCallback(async (text: string, actorId?: string, npcId?: string, requestKind: PlayerRequestKind = 'action', npcDialogue = false): Promise<CommandOutcome> => {
    const conversationOnly = requestKind !== 'action'
    if (!text.trim() || busy.current || tacticalBusyRef.current || merchantBusyRef.current || directorBusyRef.current || state.isNarrating || (!conversationOnly && (state.pendingCheck || state.pendingAction))) {
      return { ok: false, error: 'Сейчас нельзя отправить это действие.' }
    }
    busy.current = true
    setTacticalError(null)
    const epoch = ++actionEpoch.current
    // Аудит PR #131, UI-08/REC-03: блокировка хода снимается при любом выходе.
    // Раньше исключение уже после ответа (неполный результат ронял `finishTurn`)
    // оставляло `busy` и `isNarrating` включёнными, и тот же экземпляр хука
    // отказывал во всех следующих действиях до перезагрузки страницы.
    try {
      const player = state.players.find((item) => item.id === (actorId || state.activePlayerId)) ?? state.players[0]
      const continuation = !npcId && pendingClarification?.actor_id === player.id && pendingClarification.campaign_id === state.sessionCode ? pendingClarification : null
      const edited = !conversationOnly && editingProposal.current?.actorId === player.id && editingProposal.current.campaignId === state.sessionCode ? editingProposal.current : null
      // Служебные команды (`/why`) сервер в летопись не пишет — локальный пузырь
      // игрока прожил бы ровно до следующего опроса комнаты и исчезал на глазах.
      const metaCommand = /^\s*\//u.test(text.trim())
      const pending: GameState = {
        ...state,
        isNarrating: true,
        messages: metaCommand ? state.messages : [...state.messages, playerMessage(player.character, text.trim())],
      }
      commit(pending)

      let aiResult: AiTurnResult | null = null
      let authoritativeError: Error | null = null
      let uncertain = false
      // Аудит PR #131, REC-01: ключ свободного действия переживает неизвестный
      // исход. Запись ставится до отправки и лежит в sessionStorage под аккаунтом
      // и кампанией, поэтому переживает и перезагрузку вкладки. Та же заявка
      // уходит с прежним ключом, и сервер вернёт уже записанный ход вместо второй
      // проверки с новым броском; другая заявка получает новый ключ. Снимается
      // запись только известным исходом — ответом или авторитетным отказом 4xx.
      const question = requestKind === 'question'
      const intent = {
        campaignId: state.sessionCode, actorId: player.id, action: text.trim(), requestKind, npcId,
        npcDialogue: Boolean(npcId) && npcDialogue && requestKind === 'action',
        clarificationId: continuation?.id, supersedesCheckId: edited?.checkId, supersedesProposalId: edited?.proposalId,
        questionCheckId: question ? state.pendingCheck?.check_id : undefined,
        questionProposalId: question ? state.pendingAction?.proposal.id : undefined,
      }
      const narrateStorage = recoveryStorage()
      const narrateStorageKey = pendingNarrateStorageKey(accountId, state.sessionCode)
      let narrateRecovery: NarrateRecovery | null = null
      try {
        narrateRecovery = narrateRecoveryFor(readPendingNarrate(narrateStorage, narrateStorageKey), intent, {
          newKey: newIdempotencyKey, manualRoll: !autoRollEnabled(),
        })
        writePendingNarrate(narrateStorage, narrateStorageKey, narrateRecovery)
        aiResult = await narrateWithAgent(
          pending,
          narrateRequestAction(text.trim(), narrateRecovery),
          player.character,
          undefined,
          narrateRecovery?.requestId,
          player.id,
          // Признак окна — из записи: повтор старой записи уходит прежним телом.
          { npcId, npcDialogue: narrateRecovery ? narrateRecovery.npcDialogue === true : intent.npcDialogue, requestKind, clarificationId: intent.clarificationId,
            supersedesCheckId: intent.supersedesCheckId, supersedesProposalId: intent.supersedesProposalId,
            questionCheckId: intent.questionCheckId, questionProposalId: intent.questionProposalId,
            manualRoll: narrateRecovery?.manualRoll },
        )
        if (narrateRecovery) clearPendingNarrate(narrateStorage, narrateStorageKey, narrateRecovery.requestId)
      } catch (error) {
        console.warn('AI fallback:', error instanceof Error ? error.message : error)
        uncertain = isTacticalCommandUnknown(error)
        if (narrateRecovery && !uncertain) clearPendingNarrate(narrateStorage, narrateStorageKey, narrateRecovery.requestId)
        authoritativeError = await normalizeCommandError(error)
      }
      if (epoch !== actionEpoch.current) {
        return { ok: false, error: 'Действие было отменено.' }
      }
      if (authoritativeError) {
        if (edited && authoritativeError instanceof ApiRequestError) {
          if (authoritativeError.code === 'CHECK_ALREADY_ROLLED' && edited.check) {
            // Ответ на выдачу кости мог потеряться. Возвращаем исходную карточку,
            // чтобы повтор получил ту же кость, а не оставлял игрока без выхода.
            mutate((current) => ({ ...current, pendingCheck: edited.check ?? null }))
            editingProposal.current = null
            setDialogueDraft(null)
          } else if (['CHECK_NOT_FOUND', 'PROPOSAL_NOT_FOUND', 'PROPOSAL_STALE', 'STATE_VERSION_CONFLICT'].includes(authoritativeError.code ?? '')) {
            editingProposal.current = null
          }
        }
        if (authoritativeError instanceof ApiRequestError && authoritativeError.code?.startsWith('CLARIFICATION_')) {
          setPendingClarification(null)
          if (continuation) setDialogueDraft({ id: Date.now(), text: `${continuation.action}. ${text.trim()}`, kind: 'action', actorId: player.id, campaignId: state.sessionCode })
        }
        const message = authoritativeError.message
        const conflict = isStateVersionConflictError(authoritativeError)
        if (conflict) setTacticalError(message)
        mutate((current) => ({
          ...current,
          isNarrating: false,
          messages: [...current.messages, {
            id: `${Date.now()}-server-rejection`, speaker: 'system', author: 'Правила игры',
            timestamp: new Intl.DateTimeFormat('ru', { hour: '2-digit', minute: '2-digit' }).format(new Date()),
            text: message,
            turnConsumed: false,
          }],
        }))
        busy.current = false
        return { ok: false, error: message, ...(conflict ? { conflict: true } : {}), ...(uncertain ? { uncertain: true } : {}) }
      }
      if (aiResult?.room_version) roomVersion.current = latestRoomVersion(roomVersion.current, aiResult.room_version)
      if (aiResult?.mechanics?.length) {
        setCombatVisualBatch({
          id: `narrate:${aiResult.turn_id ?? aiResult.state_version ?? Date.now()}`,
          events: aiResult.mechanics,
          npcTurns: [],
        })
      }

      const conversationResult = conversationOnly || aiResult?.request_kind === 'question' || aiResult?.request_kind === 'discussion'
      if (conversationResult && aiResult?.clarification) setPendingClarification(aiResult.clarification)
      if (!conversationResult) {
        setPendingClarification(aiResult?.clarification ?? null)
        setDialogueDraft(null)
        setLastDialogueAnswer('')
        if (edited) editingProposal.current = null
      }
      const resolvedAction = aiResult?.resolved_action ?? text.trim()
      if (aiResult?.action_proposal) {
        const proposal = aiResult.action_proposal
        mutate((current) => ({ ...current, isNarrating: false, pendingAction: {
          proposal, action: resolvedAction, playerId: player.id, status: 'ready', idempotencyKey: commandId(),
        } }))
        busy.current = false
        return { ok: true }
      }
      const check = aiResult?.check ?? null
      if (check) {
        mutate((current) => ({
          ...current,
          isNarrating: false,
          pendingCheck: { ...check, action: resolvedAction, playerId: player.id, status: 'ready' },
          messages: check.proposal ? current.messages : [...current.messages, {
            id: `${Date.now()}-check`, speaker: 'narrator', author: 'Рассказчик',
            timestamp: new Intl.DateTimeFormat('ru', { hour: '2-digit', minute: '2-digit' }).format(new Date()),
            text: aiResult?.narration || `Это рискованное действие. Проверим, насколько удачно оно получится: брось d20 на «${check.label}».`,
          }],
        }))
        busy.current = false
        return { ok: true }
      }

      if (conversationResult) {
        setLastDialogueAnswer(aiResult!.narration)
        mutate((current) => ({ ...finishTurn(current, text, aiResult!), pendingCheck: current.pendingCheck, pendingAction: current.pendingAction }))
      } else {
        setLastDialogueAnswer('')
        mutate((current) => finishTurn(current, text, aiResult!))
      }
      busy.current = false

      for (const item of aiResult?.effects.grantItems ?? []) {
        if (!item.imagePrompt) continue
        const landscape = item.type === 'document' && /карт|map|схем|план/i.test(`${item.name} ${item.description}`)
        void generateItemImage(item.imagePrompt, landscape).then((generated) => {
          mutate((current) => ({
            ...current,
            players: current.players.map((owner) => owner.id === item.ownerId ? {
              ...owner,
              inventory: owner.inventory.map((existing) => existing.id === item.id ? { ...existing, image: generated.url, imageStatus: 'ready' } : existing),
            } : owner),
          }))
        }).catch(() => {
          mutate((current) => ({
            ...current,
            players: current.players.map((owner) => owner.id === item.ownerId ? {
              ...owner,
              inventory: owner.inventory.map((existing) => existing.id === item.id ? { ...existing, imageStatus: 'failed' } : existing),
            } : owner),
          }))
        })
      }
      return npcDialogue && npcId
        ? { ok: true, dialogueRoll: dialogueRoll(aiResult?.mechanics, player.id, npcId) }
        : { ok: true }
    } catch (error) {
      if (epoch !== actionEpoch.current) return { ok: false, error: 'Действие было отменено.' }
      console.warn('Ход не удалось показать:', error instanceof Error ? error.message : error)
      const message = 'Ход не удалось завершить на экране. Состояние кампании обновится при синхронизации — проверьте итог, прежде чем повторять действие.'
      mutate((current) => ({
        ...current,
        isNarrating: false,
        messages: [...current.messages, {
          id: `${Date.now()}-client-turn-error`, speaker: 'system', author: 'Правила игры',
          timestamp: clock(), text: message, turnConsumed: false,
        }],
      }))
      return { ok: false, error: message }
    } finally {
      if (epoch === actionEpoch.current) busy.current = false
    }
  }, [accountId, commit, finishTurn, mutate, normalizeCommandError, pendingClarification, state])

  const confirmPendingAction = useCallback(async () => {
    const pending = stateRef.current.pendingAction
    if (!pending || pending.status !== 'ready' || busy.current) return
    busy.current = true
    const epoch = ++actionEpoch.current
    mutate((current) => ({ ...current, isNarrating: true, pendingAction: { ...pending, status: 'submitting' } }))
    try {
      const current = stateRef.current
      const hero = current.players.find((player) => player.id === pending.playerId)
      const result = await narrateWithAgent(current, pending.action, hero?.character ?? '', undefined,
        pending.idempotencyKey, pending.playerId, { confirmedProposalId: pending.proposal.id })
      if (epoch !== actionEpoch.current) return
      if (result.room_version) roomVersion.current = latestRoomVersion(roomVersion.current, result.room_version)
      if (result.mechanics?.length) setCombatVisualBatch({ id: `maneuver:${result.turn_id}`, events: result.mechanics, npcTurns: [] })
      setPendingClarification(result.clarification ?? null)
      mutate((latest) => finishTurn(latest, pending.action, result))
    } catch (error) {
      if (epoch !== actionEpoch.current) return
      const normalized = await normalizeCommandError(error)
      const conflict = isStateVersionConflictError(normalized)
      mutate((current) => ({ ...current, isNarrating: false, pendingAction: conflict ? null : { ...pending, status: 'ready' },
        messages: [...current.messages, { id: `${Date.now()}-maneuver-error`, speaker: 'system', author: 'Правила игры', timestamp: clock(),
          text: conflict ? `Обстановка изменилась. Согласуйте манёвр заново: «${pending.action}».` : normalized.message, turnConsumed: false }],
      }))
    } finally { if (epoch === actionEpoch.current) busy.current = false }
  }, [finishTurn, mutate, normalizeCommandError])

  const cancelPendingAction = useCallback(() => {
    if (stateRef.current.pendingAction?.status !== 'ready') return
    mutate((current) => ({ ...current, pendingAction: null }))
  }, [mutate])

  const editPendingProposal = useCallback(() => {
    const current = stateRef.current
    const check = current.pendingCheck
    const action = current.pendingAction
    if (busy.current || (check && (check.status !== 'ready' || check.result || check.command)) || (action && action.status !== 'ready')) return
    if (!check && !action) return
    const actorId = (check ?? action)!.playerId
    const text = (check ?? action)!.action
    editingProposal.current = { campaignId: current.sessionCode, actorId, checkId: check?.check_id, proposalId: action?.proposal.id, check }
    setPendingClarification(null)
    setLastDialogueAnswer('')
    setDialogueDraft({ id: Date.now(), text, kind: 'action', actorId, campaignId: current.sessionCode })
    mutate((latest) => ({ ...latest, pendingCheck: null, pendingAction: null }))
  }, [mutate])

  const cancelDialogue = useCallback(async () => {
    const pending = pendingClarification
    if (!pending || busy.current) return
    busy.current = true
    const cancelEpoch = actionEpoch.current
    const campaignId = pending.campaign_id
    try {
      const signal = typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(10_000) : undefined
      const response = await transportFetch(`/api/campaigns/${encodeURIComponent(campaignId)}/dialogue?actor_id=${encodeURIComponent(pending.actor_id)}`, {
        method: 'DELETE', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ clarification_id: pending.id }),
        ...(signal ? { signal } : {}),
      })
      if (!response.ok) throw new Error('Сервер не подтвердил отмену уточнения.')
      // Пока DELETE выполнялся, другая кампания могла установить новую карточку.
      // Снимаем только ту карточку, для которой был отправлен запрос.
      setPendingClarification((current) => current?.id === pending.id && current.campaign_id === campaignId ? null : current)
      setDialogueDraft((current) => current?.campaignId === campaignId ? null : current)
    } catch (error) {
      if (stateRef.current.sessionCode === campaignId) {
        setLastDialogueAnswer(error instanceof Error ? error.message : 'Не удалось отменить уточнение. Повторите попытку.')
      }
    } finally {
      if (actionEpoch.current === cancelEpoch) busy.current = false
    }
  }, [pendingClarification])

  const rollPendingCheck = useCallback(async () => {
    const check = state.pendingCheck
    if (!check || check.status !== 'ready' || busy.current) return
    busy.current = true
    const epoch = ++actionEpoch.current
    const requestAccountId = accountScopeRef.current
    const requestIsCurrent = () => epoch === actionEpoch.current
      && accountScopeRef.current === requestAccountId
      && stateRef.current.sessionCode === state.sessionCode
    const resolutionKey = check.resolutionKey ?? commandId()
    mutate((current) => current.pendingCheck ? { ...current, pendingCheck: { ...current.pendingCheck, resolutionKey, status: check.result ? 'resolving' : 'rolling' } } : current)

    let result: RollResult
    try {
      const [rolled] = await Promise.all([
        // Повтор после сетевой ошибки отправляет тот же бросок и тот же ключ.
        // Новая кость позволила бы переиграть уже подтверждённую попытку.
        check.result ??
        rollDice(check, state.sessionCode),
        new Promise((resolve) => window.setTimeout(resolve, 1250)),
      ])
      result = rolled
    } catch (error) {
      if (!requestIsCurrent()) return
      mutate((current) => current.pendingCheck ? {
        ...current,
        pendingCheck: { ...current.pendingCheck, status: 'ready' },
        isNarrating: false,
        messages: [...current.messages, {
          id: `${Date.now()}-roll-error`, speaker: 'system', author: 'Сервер кубиков',
          timestamp: clock(),
          text: error instanceof Error ? error.message : 'Серверный бросок временно недоступен.',
          turnConsumed: false,
        }],
      } : current)
      busy.current = false
      return
    }
    if (!requestIsCurrent()) return

    mutate((current) => current.pendingCheck ? {
      ...current,
      isNarrating: true,
      pendingCheck: { ...current.pendingCheck, status: 'resolving', result },
    } : current)

    // Вторая фаза команды доски: та же команда с серверным `roll_id`, а не
    // пересборка свободного действия. Иначе парлей уходил бы в разбор текста и
    // терял уже объявленную СЛ.
    //
    // Команд здесь четыре (`twoPhaseCheckCommandFor`), и текст отказа общий: он
    // достаётся не только парлею, но и побегу от стражи, ответному броску за
    // костями и уговору зверя.
    if (check.command) {
      const outcome = await tacticalCommandRef.current?.(check.command, check.action, { roll: result, idempotencyKey: resolutionKey })
        ?? { ok: false as const, error: 'Команда доски сейчас недоступна' }
      if (!requestIsCurrent()) return
      mutate((current) => ({
        ...current,
        isNarrating: false,
        pendingCheck: outcome.ok ? null : { ...check, resolutionKey, result, status: 'ready' },
      }))
      busy.current = false
      return
    }

    const player = state.players.find((item) => item.id === check.playerId) ?? state.players[0]
    let aiResult: AiTurnResult | null = null
    try {
      aiResult = await narrateWithAgent(state, check.action, player.character, result, resolutionKey, player.id, { clarificationId: check.clarification_id })
    } catch (error) {
      if (!requestIsCurrent()) return
      const normalized = await normalizeCommandError(error)
      if (!requestIsCurrent()) return
      const conflict = isStateVersionConflictError(normalized)
      if (conflict) setTacticalError(normalized.message)
      mutate((current) => ({
        ...current,
        isNarrating: false,
        // Полный refresh при конфликте заменяет оптимистическое состояние.
        // Возвращаем исходную проверку, чтобы повтор не требовал заново вводить действие.
        pendingCheck: conflict || (normalized instanceof ApiRequestError && normalized.code === 'ROLL_CONTEXT_MISMATCH') ? null : { ...check, resolutionKey, result, status: 'ready' },
        messages: [...current.messages, {
          id: `${Date.now()}-resolution-error`, speaker: 'system', author: 'Правила игры',
          timestamp: clock(),
          text: check.proposal && conflict ? `Обстановка изменилась. Согласуйте попытку заново: «${check.action}».` : normalized.message,
          turnConsumed: false,
        }],
      }))
      busy.current = false
      return
    }
    if (!requestIsCurrent()) return
    // Аудит PR #131, UI-08/REC-03: исключение при показе результата не держит
    // ход «в работе». Карточка возвращается с той же костью и тем же ключом —
    // повтор получит уже записанный исход, а не новую проверку.
    try {
      if (aiResult?.room_version) roomVersion.current = latestRoomVersion(roomVersion.current, aiResult.room_version)
      if (aiResult?.mechanics?.length) {
        setCombatVisualBatch({
          id: `check:${aiResult.turn_id ?? aiResult.state_version ?? Date.now()}`,
          events: aiResult.mechanics,
          npcTurns: [],
        })
      }
      setPendingClarification(aiResult?.clarification ?? null)
      mutate((current) => finishTurn(current, check.action, aiResult!, result))
    } catch (error) {
      console.warn('Итог проверки не удалось показать:', error instanceof Error ? error.message : error)
      mutate((current) => ({ ...current, isNarrating: false, pendingCheck: { ...check, resolutionKey, result, status: 'ready' } }))
      return
    } finally {
      busy.current = false
    }

    for (const item of aiResult?.effects.grantItems ?? []) {
      if (!item.imagePrompt) continue
      const landscape = item.type === 'document' && /карт|map|схем|план/i.test(`${item.name} ${item.description}`)
      void generateItemImage(item.imagePrompt, landscape).then((generated) => mutate((current) => ({
        ...current,
        players: current.players.map((owner) => owner.id === item.ownerId ? { ...owner, inventory: owner.inventory.map((existing) => existing.id === item.id ? { ...existing, image: generated.url, imageStatus: 'ready' } : existing) } : owner),
      }))).catch(() => mutate((current) => ({
        ...current,
        players: current.players.map((owner) => owner.id === item.ownerId ? { ...owner, inventory: owner.inventory.map((existing) => existing.id === item.id ? { ...existing, imageStatus: 'failed' } : existing) } : owner),
      })))
    }
  }, [finishTurn, mutate, normalizeCommandError, state])

  const cancelPendingCheck = useCallback(() => {
    actionEpoch.current += 1
    busy.current = false
    mutate((current) => ({
      ...current,
      pendingCheck: null,
      isNarrating: false,
      messages: [...current.messages, {
        id: `${Date.now()}-cancel-check`, speaker: 'system', author: 'Система',
        timestamp: new Intl.DateTimeFormat('ru', { hour: '2-digit', minute: '2-digit' }).format(new Date()),
        text: current.pendingCheck?.result ? 'Карточка закрыта. Уже отправленный результат может быть учтён сервером; обновление комнаты покажет итог.' : 'Игрок отказался от предложения. Действие не выполнено.',
      }],
    }))
  }, [mutate])

  const rollFreeDie = useCallback(async (playerId: string, sides = 20): Promise<DiceRollEvent> => {
    if (freeRollBusy.current) throw new Error('Предыдущий бросок ещё не завершён')
    freeRollBusy.current = true
    try {
      // This endpoint rolls and updates the room in one server-side operation.
      // Unlike a skill check, it does not touch messages, the active hero or turn.
      const campaignId = state.sessionCode
      const room = await rollSharedDie(campaignId, playerId, sides)
      applyCampaignResponse(campaignId, room.version, room.state)
      return room.roll
    } finally {
      freeRollBusy.current = false
    }
  }, [applyCampaignResponse, state.sessionCode])

  const requestQuestDecision = useCallback(async (playerId: string, questId: string, action: 'accept' | 'abandon'): Promise<boolean> => {
    if (questRequestBusy.current) return false
    questRequestBusy.current = true
    setQuestDecisionBusy(true)
    setDirectorError(null)
    const campaignId = stateRef.current.sessionCode
    const pending = pendingQuestRequest.current
    if (!pending || pending.campaignId !== campaignId || pending.playerId !== playerId || pending.questId !== questId || pending.action !== action) {
      pendingQuestRequest.current = { campaignId, playerId, questId, action, key: commandId() }
    }
    const key = pendingQuestRequest.current!.key
    try {
      const response = await fetchWithTimeout(`/api/campaigns/${encodeURIComponent(campaignId)}/quests/${action}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ actor_id: playerId, quest_id: questId, idempotency_key: key }),
      })
      const result = await response.json() as { version?: number; state?: GameState; error?: string; code?: string }
      if (!response.ok) {
        if (response.status < 500) pendingQuestRequest.current = null
        throw await responseCommandError(response, result, 'Не удалось предложить решение по заданию')
      }
      if (!result.state) throw new Error('Сервер не вернул состояние решения')
      pendingQuestRequest.current = null
      if (stateRef.current.sessionCode !== campaignId) return false
      roomVersion.current = latestRoomVersion(roomVersion.current, result.version)
      applyRemote(result.state)
      return true
    } catch (error) {
      // При потере ответа повтор использует тот же ключ и читает прежний commit.
      if (stateRef.current.sessionCode === campaignId) setDirectorError(error instanceof Error ? error.message : 'Не удалось предложить решение по заданию')
      return false
    } finally {
      questRequestBusy.current = false
      setQuestDecisionBusy(false)
    }
  }, [applyRemote, responseCommandError])

  /**
   * Голос, отказ от голоса и общий бросок отряда (аудит PR #131, REC-02).
   * Ключ и тело берутся из записи восстановления под аккаунтом и кампанией:
   * повтор той же операции после неизвестного исхода уходит с прежним ключом,
   * и сервер вернёт записанный commit — без второго `PartyVoteCast` и без
   * отказа 409 после уже выпавшей кости. Другая операция получает новый ключ.
   * Запись снимается принятым ответом или авторитетным отказом 4xx.
   */
  const sendPartyDecision = useCallback(async <T extends { version?: number; state?: GameState; error?: string; code?: string }>(
    intent: PartyDecisionIntent,
    failure: string,
    complete: (result: T) => boolean,
    incomplete: string,
  ): Promise<T> => {
    const storage = recoveryStorage()
    const key = pendingPartyDecisionStorageKey(accountId, intent.campaignId)
    const recovery = partyDecisionRecoveryFor(readPendingPartyDecision(storage, key), intent, { newKey: commandId })
    const request = partyDecisionRequest(recovery)
    if (!recovery || !request) throw new Error(failure)
    writePendingPartyDecision(storage, key, recovery)
    try {
      const response = await transportFetch(request.path, request.init)
      const result = await response.json().catch(() => null) as T | null
      if (!response.ok) throw await responseCommandError(response, result, failure)
      if (!result || !complete(result)) throw new Error(incomplete)
      clearPendingPartyDecision(storage, key, recovery.requestId)
      return result
    } catch (error) {
      if (!isTacticalCommandUnknown(error)) clearPendingPartyDecision(storage, key, recovery.requestId)
      throw error
    }
  }, [accountId, responseCommandError])

  const pendingWorldVote = useRef<string | null>(null)
  const voteAgentInteraction = useCallback(async (playerId: string, optionId: string, decisionId?: string) => {
    const current = stateRef.current
    const interaction = current.agentInteraction
    if (!interaction || interaction.status !== 'open' || interaction.type === 'roll'
      || !interaction.options.some((option) => option.id === optionId)) return
    if (decisionId !== undefined) {
      if (pendingWorldVote.current === decisionId || !canAnswerWorldVote(interaction, playerId, optionId, decisionId)) return
      pendingWorldVote.current = decisionId
    }
    setDirectorError(null)
    const campaignId = current.sessionCode
    try {
      const result = await sendPartyDecision<{ version?: number; state?: GameState; error?: string; code?: string }>(
        { campaignId, interactionId: interaction.id, actorId: playerId, operation: 'vote', optionId },
        'Не удалось записать голос', (value) => Boolean(value.state), 'Сервер не вернул состояние после голосования',
      )
      applyCampaignResponse(campaignId, result.version, result.state!)
    } catch (error) {
      if (sameCampaign(stateRef.current.sessionCode, campaignId)) setDirectorError(partyDecisionError(error, 'Не удалось записать голос'))
    } finally {
      if (pendingWorldVote.current === decisionId) pendingWorldVote.current = null
    }
  }, [applyCampaignResponse, sendPartyDecision])

  const abstainAgentInteraction = useCallback(async (playerId: string) => {
    const current = stateRef.current
    const interaction = current.agentInteraction
    if (!interaction || interaction.status !== 'open' || interaction.type === 'roll') return
    setDirectorError(null)
    const campaignId = current.sessionCode
    try {
      const result = await sendPartyDecision<{ version?: number; state?: GameState; error?: string; code?: string }>(
        { campaignId, interactionId: interaction.id, actorId: playerId, operation: 'abstain' },
        'Не удалось воздержаться', (value) => Boolean(value.state), 'Сервер не вернул состояние после отказа от голоса',
      )
      applyCampaignResponse(campaignId, result.version, result.state!)
    } catch (error) {
      if (sameCampaign(stateRef.current.sessionCode, campaignId)) setDirectorError(partyDecisionError(error, 'Не удалось воздержаться'))
    }
  }, [applyCampaignResponse, sendPartyDecision])

  const rollAgentInteraction = useCallback(async (playerId: string): Promise<DiceRollEvent> => {
    const current = stateRef.current
    const interaction = current.agentInteraction
    if (!interaction || interaction.type !== 'roll' || interaction.status !== 'open') throw new Error('Общий бросок сейчас не требуется')
    const campaignId = current.sessionCode
    try {
      const result = await sendPartyDecision<{ version?: number; state?: GameState; roll?: DiceRollEvent; error?: string; code?: string }>(
        { campaignId, interactionId: interaction.id, actorId: playerId, operation: 'roll' },
        'Не удалось выполнить общий бросок', (value) => Boolean(value.state && value.roll), 'Сервер не вернул результат общего броска',
      )
      applyCampaignResponse(campaignId, result.version, result.state!)
      return result.roll!
    } catch (error) {
      if (sameCampaign(stateRef.current.sessionCode, campaignId)) setDirectorError(partyDecisionError(error, 'Не удалось выполнить общий бросок'))
      throw error
    }
  }, [applyCampaignResponse, sendPartyDecision])

  const continueAgentInteraction = useCallback(async (playerId?: string): Promise<CommandOutcome> => {
    const interaction = state.agentInteraction
    const idle: CommandOutcome = { ok: false, error: 'Нет принятого решения, которое можно продолжить.' }
    if (!interaction || interaction.status !== 'resolved') return idle
    // Типизированное решение исполняет сервер и восстанавливает при reconnect.
    if (interaction.questAbandonment || interaction.questAcceptance || interaction.scenarioTreaty || interaction.levelTransition || interaction.scenarioLine || interaction.scenarioHostility || isAutomaticWorldTravel(interaction)) return idle
    const winner = interaction.options.find((option) => option.id === interaction.resolvedOptionId)
    if (!winner) return idle
    return submitAction(`[РЕШЕНИЕ ГРУППЫ] ${winner.label}`, playerId)
  }, [state.agentInteraction, submitAction])

  // Возвращает исход, а не только пишет его в tacticalError: вызывающему коду
  // (мастеру создания персонажа) нужно отличить отказ сервера от успеха, иначе
  // он закрывает себя и теряет черновик при 400.
  const executeTacticalCommand = useCallback(async (
    command: TacticalCommand,
    message: string,
    /**
     * Двухфазный ручной бросок. `manualRoll` просит сервер объявить проверку
     * вместо того, чтобы бросить за игрока; `roll` приносит уже сделанный
     * серверный бросок во второй фазе. Обычные команды доски обходятся без них.
     */
    dice: { manualRoll?: boolean; roll?: RollResult; idempotencyKey?: string } = {},
    options: { allowUncertainRetry?: boolean; playerNote?: string } = {},
  ): Promise<CommandOutcome> => {
    if (tacticalBusyRef.current) return { ok: false, error: 'Предыдущая команда ещё выполняется.' }
    const current = stateRef.current
    if (!options.allowUncertainRetry && worldVote(current.agentInteraction)?.scenarioHostility) {
      return { ok:false, error:'Дождитесь решения отряда о нападении.' }
    }
    const existingPending = pendingRecoveryForCampaign(current.sessionCode)
    if (existingPending && !options.allowUncertainRetry) {
      return { ok: false, error: 'Предыдущее действие ещё не подтверждено. Повторите именно его.', uncertain: true }
    }
    if (options.allowUncertainRetry && (!existingPending || existingPending.requestId !== dice.idempotencyKey)) {
      return { ok: false, error: 'Не найдено действие для безопасного повтора.', uncertain: true }
    }
    const combatActorId = currentTurnActorId(current)
    if (!options.allowUncertainRetry && !canIssueUiTacticalCommand(current.mechanics?.combat, command, combatActorId, currentTurnActorIds(current))) {
      setTacticalError('Сейчас ход другого участника боя.')
      return { ok: false, error: 'Сейчас ход другого участника боя.' }
    }

    const requestId = dice.idempotencyKey ?? commandId()
    const requestEpoch = ++tacticalRequestEpoch.current
    const requestAccountId = accountScopeRef.current
    const requestIsCurrent = () => tacticalRequestEpoch.current === requestEpoch
      && accountScopeRef.current === requestAccountId
      && stateRef.current.sessionCode === current.sessionCode
    const pending: TacticalCommandRecovery = {
      campaignId: current.sessionCode,
      requestId,
      kind: 'tactical',
      command: structuredClone(command) as Record<string, unknown>,
      message,
      manualRoll: dice.manualRoll === true,
      ...(dice.roll?.roll_id ? { rollId: dice.roll.roll_id } : {}),
      ...(options.playerNote?.trim() ? { playerNote: options.playerNote.trim() } : {}),
    }
    const request = tacticalCommandRequest(pending)
    rememberPendingTacticalCommand(pending, false)
    tacticalBusyRef.current = true
    setTacticalBusy(true)
    setTacticalError(null)
    try {
      const response = await fetchWithTimeout(`/api/campaigns/${encodeURIComponent(current.sessionCode)}/commands`, request.init, 25_000, 'Сервер слишком долго обрабатывает действие. Не повторяйте его сразу: результат мог сохраниться и появиться после синхронизации.')
      const result = await response.json().catch(() => null) as TacticalCommandResult | null
      if (!response.ok) {
        if (!requestIsCurrent()) {
          const staleError = apiRequestError(response, result, `Сервер отклонил команду (${response.status})`)
          if (isTacticalCommandUnknown(staleError)) rememberPendingTacticalCommand(pending, false)
          else forgetPendingTacticalCommand(current.sessionCode, requestId)
          return { ok: false, error: 'Кампания сменилась до ответа команды.' }
        }
        // Гонка за один кинжал: первый его забрал, второму сервер отказал и
        // приложил к отказу свежий список добычи. Без этой ветки карточка
        // проигравшего показывала бы уже взятую вещь до следующего опроса
        // комнаты — и он бил бы в ту же стену. Проекция серверная, браузер её
        // не пересобирает: подставляется ровно то, что пришло.
        //
        // Тем же кадром встаёт и запись летописи: список объясняет, что тела
        // больше нет, а **кто** успел — только она. Летопись сама доедет
        // следующим опросом, но к тому времени свежий список уже перепишет
        // «то, что было», и подпись «уже забрал такой-то» заводить будет не по
        // чему (`vanishedLootFrom`, `src/loot-panel-rules.mjs`).
        const staleLoot = result?.loot_containers
        if (staleLoot) mutate((state) => ({
          ...state,
          loot_containers: staleLoot,
          battleLog: withLootTakenRecord(state.battleLog, result?.loot_taken),
        }))
        throw await responseCommandError(response, result, `Сервер отклонил команду (${response.status})`)
      }

      // Карточка проверки вместо результата: сервер ничего не закоммитил и
      // ждёт второй фазы с собственным `roll_id`. Кубик остаётся за игроком.
      //
      // Развилка идёт по списку двухфазных команд, а не по одной из них. До
      // ревью здесь стояло `command.command_type === 'ProposeParley'`, и обе
      // остальные карточки — побег от стражи и ответный бросок за костями —
      // приходили с сервера и молча пропадали: `result.check` отбрасывался,
      // ниже начинался разбор `authoritative_state`, которого у неоткоммиченной
      // первой фазы нет, и ход было нечем доиграть. С выключенным автобросом
      // (значение по умолчанию) это ровно рабочий путь, а не редкий случай.
      const twoPhase = twoPhaseCheckCommandFor(command)
      if (result?.check && twoPhase) {
        if (!requestIsCurrent()) {
          forgetPendingTacticalCommand(current.sessionCode, requestId)
          return { ok: false, error: 'Кампания сменилась до ответа команды.' }
        }
        forgetPendingTacticalCommand(current.sessionCode, requestId)
        mutate((state) => ({
          ...state,
          pendingCheck: {
            ...result.check!,
            action: message,
            playerId: twoPhase.actor_id,
            status: 'ready',
            command: twoPhase,
          },
        }))
        return { ok: true }
      }

      let authoritative = result?.authoritative_state
      let version = result?.room_version
      if (!authoritative) {
        const roomResponse = await fetchWithTimeout(
          `/api/rooms/${encodeURIComponent(current.sessionCode)}`,
          {},
          15_000,
          'Сервер не успел вернуть итоговое состояние кампании. Оно обновится при следующей синхронизации.',
        )
        const room = await roomResponse.json().catch(() => null) as { version?: number; state?: GameState | null; error?: string } | null
        if (!roomResponse.ok || !room?.state) throw new Error(room?.error || 'Сервер не вернул итоговое состояние боя')
        if (!requestIsCurrent()) {
          forgetPendingTacticalCommand(current.sessionCode, requestId)
          return { ok: false, error: 'Кампания сменилась до ответа команды.' }
        }
        authoritative = room.state
        version = room.version ?? version
      }
      if (!requestIsCurrent()) {
        forgetPendingTacticalCommand(current.sessionCode, requestId)
        return { ok: false, error: 'Кампания сменилась до ответа команды.' }
      }
      if (version != null) roomVersion.current = latestRoomVersion(roomVersion.current, version)
      if (result?.mechanics?.length || result?.npc_turns?.length) {
        const personal = authoritative.guard_case
        const guardOutcome = personal && result.narration?.trim() && personal.actor_id === command.actor_id
          && result.mechanics?.some(e => e.event_type === 'PersonalJusticeResolved' || e.event_type === 'GuardInquiryResolved')
          ? { actorId: personal.actor_id, key: personal.key, text: result.narration.trim() } : undefined
        setCombatVisualBatch({
          id: `${requestId}:${result.state_version ?? version ?? 'committed'}`,
          guardOutcome,
          events: result.mechanics ?? [],
          npcTurns: result.npc_turns ?? [],
        })
      }
      applyRemote(mergeTacticalCommandState(stateRef.current, authoritative, result ?? {}, requestId))
      forgetPendingTacticalCommand(current.sessionCode, requestId)
      if (command.command_type === 'LootContainer' && !command.recipient_id) {
        return { ok: true, lootInventory: authoritative.players.find(hero => hero.id === command.actor_id)?.inventory }
      }
      if (command.command_type === 'ScribeSpellScroll') {
        const check = result?.mechanics?.find(event => event.event_type === 'SpellScrollScribed')?.payload
        const spellReply = check
          ? `Магия · ${check.total} против Сл ${check.dc}. ${check.success ? 'Успех! Заклинание записано. Откройте «Подготовку», чтобы выбрать его.' : 'Провал. Записать заклинание не удалось.'} Свиток уничтожен. Потрачено ${check.gold_cost} зм и ${check.hours} ч.`
          : 'Проверьте итог в книге и летописи.'
        return { ok: true, spellReply }
      }
      if (command.command_type === 'PickpocketNpc') {
        const noticed = result?.mechanics?.some(e => e.event_type === 'NpcPickpocketNoticed')
        const picked = result?.mechanics?.some(e => e.event_type === 'NpcPocketPicked')
        return {ok:true, pocketReply:noticed ? 'Кражу заметили. Вас разыскивает стража.'
          : picked ? 'Кража удалась. Добыча у вас.' : undefined}
      }
      if (command.command_type === 'CastSpell') return { ok: true, spellReply: result?.narration?.trim() || 'Заклинание сотворено.' }
      if (command.command_type === 'AdvanceErrand') {
        return {ok:true,errandReply:authoritative.stormberg_errands?.[command.errand_id]?.last_reply}
      }
      return command.command_type === 'ChooseDialogueOption'
        ? { ok: true, dialogueRoll: dialogueRoll(result?.mechanics, command.actor_id, command.npc_id) }
        : { ok: true }
    } catch (error) {
      const uncertain = isTacticalCommandUnknown(error)
      const text = uncertain && command.command_type === 'MoveActor' && error instanceof TypeError
        ? 'Нет ответа на запрос перемещения.'
        : error instanceof Error ? error.message : 'Не удалось выполнить команду на сервере'
      if (uncertain) rememberPendingTacticalCommand(pending)
      else forgetPendingTacticalCommand(current.sessionCode, requestId)
      if (!requestIsCurrent()) return { ok: false, error: 'Кампания сменилась до ответа команды.' }
      setTacticalError(text)
      return { ok: false, error: text, ...(isStateVersionConflictError(error) ? { conflict: true } : {}), ...(uncertain ? { uncertain: true } : {}) }
    } finally {
      if (tacticalRequestEpoch.current === requestEpoch) {
        tacticalBusyRef.current = false
        setTacticalBusy(false)
      }
    }
  }, [applyRemote, forgetPendingTacticalCommand, mutate, pendingRecoveryForCampaign, rememberPendingTacticalCommand, responseCommandError])
  tacticalCommandRef.current = executeTacticalCommand

  const executeRestCommand = useCallback(async (
    command: RestCommand,
    message: string,
    options: { idempotencyKey?: string; allowUncertainRetry?: boolean } = {},
  ): Promise<CommandOutcome> => {
    if (tacticalBusyRef.current) return { ok: false, error: 'Предыдущая команда ещё выполняется.' }
    const current = stateRef.current
    const existingPending = pendingRecoveryForCampaign(current.sessionCode)
    if (existingPending && !options.allowUncertainRetry) {
      return { ok: false, error: 'Предыдущее действие ещё не подтверждено. Повторите именно его.', uncertain: true }
    }
    if (options.allowUncertainRetry && (!existingPending || existingPending.requestId !== options.idempotencyKey || existingPending.kind !== 'rest')) {
      return { ok: false, error: 'Не найдено действие для безопасного повтора.', uncertain: true }
    }
    const requestId = options.idempotencyKey ?? commandId()
    const requestEpoch = ++tacticalRequestEpoch.current
    const requestAccountId = accountScopeRef.current
    const requestIsCurrent = () => tacticalRequestEpoch.current === requestEpoch
      && accountScopeRef.current === requestAccountId
      && stateRef.current.sessionCode === current.sessionCode
    const commandToSend = options.allowUncertainRetry
      ? structuredClone(command)
      : structuredClone({ ...command, expected_state_version: current.state_version ?? 0 })
    const pending: TacticalCommandRecovery = {
      campaignId: current.sessionCode,
      requestId,
      kind: 'rest',
      command: commandToSend as Record<string, unknown>,
      message,
    }
    const request = tacticalCommandRequest(pending)
    rememberPendingTacticalCommand(pending, false)
    tacticalBusyRef.current = true
    setTacticalBusy(true)
    setTacticalError(null)
    try {
      const response = await fetchWithTimeout(`/api/campaigns/${encodeURIComponent(current.sessionCode)}/commands`, request.init, 25_000, 'Сервер не успел завершить отдых. Не повторяйте команду: результат мог сохраниться.')
      const result = await response.json().catch(() => null) as TacticalCommandResult | null
      if (!response.ok) {
        if (!requestIsCurrent()) {
          const staleError = apiRequestError(response, result, `Сервер отклонил команду отдыха (${response.status})`)
          if (isTacticalCommandUnknown(staleError)) rememberPendingTacticalCommand(pending, false)
          else forgetPendingTacticalCommand(current.sessionCode, requestId)
          return { ok: false, error: 'Кампания сменилась до ответа команды.' }
        }
        throw await responseCommandError(response, result, `Сервер отклонил команду отдыха (${response.status})`)
      }
      if (!result?.authoritative_state) throw new Error(result?.error || 'Сервер не вернул состояние после команды отдыха')
      if (!requestIsCurrent()) {
        forgetPendingTacticalCommand(current.sessionCode, requestId)
        return { ok: false, error: 'Кампания сменилась до ответа команды.' }
      }
      if (result.room_version != null) roomVersion.current = latestRoomVersion(roomVersion.current, result.room_version)
      applyRemote(mergeTacticalCommandState(stateRef.current, result.authoritative_state, result, requestId))
      forgetPendingTacticalCommand(current.sessionCode, requestId)
      return { ok: true }
    } catch (error) {
      const text = error instanceof Error ? error.message : 'Не удалось выполнить команду отдыха'
      const uncertain = isTacticalCommandUnknown(error)
      if (uncertain) rememberPendingTacticalCommand(pending)
      else forgetPendingTacticalCommand(current.sessionCode, requestId)
      if (!requestIsCurrent()) return { ok: false, error: 'Кампания сменилась до ответа команды.' }
      setTacticalError(text)
      return { ok: false, error: text, ...(isStateVersionConflictError(error) ? { conflict: true } : {}), ...(uncertain ? { uncertain: true } : {}) }
    } finally {
      if (tacticalRequestEpoch.current === requestEpoch) {
        tacticalBusyRef.current = false
        setTacticalBusy(false)
      }
    }
  }, [applyRemote, forgetPendingTacticalCommand, pendingRecoveryForCampaign, rememberPendingTacticalCommand, responseCommandError])

  const retryPendingTacticalCommand = useCallback((): Promise<CommandOutcome> => {
    const pending = pendingRecoveryForCampaign(stateRef.current.sessionCode)
    if (!pending) return Promise.resolve({ ok: false, error: 'Нет действия, ожидающего подтверждения.', uncertain: true })
    if (pending.kind === 'rest') {
      return executeRestCommand(
        pending.command as unknown as RestCommand,
        pending.message,
        { idempotencyKey: pending.requestId, allowUncertainRetry: true },
      )
    }
    return executeTacticalCommand(
      pending.command as unknown as TacticalCommand,
      pending.message,
      {
        manualRoll: pending.manualRoll,
        ...(pending.rollId ? { roll: { roll_id: pending.rollId } as RollResult } : {}),
        idempotencyKey: pending.requestId,
      },
      { allowUncertainRetry: true, playerNote: pending.playerNote },
    )
  }, [executeRestCommand, executeTacticalCommand, pendingRecoveryForCampaign])

  const executeCharacterBuild = useCallback(async (commands: CharacterBuildCommand[]) => {
    const current = stateRef.current
    const requestId = commandId()
    const requestEpoch = tacticalRequestEpoch.current
    const requestAccountId = accountScopeRef.current
    const requestIsCurrent = () => tacticalRequestEpoch.current === requestEpoch
      && accountScopeRef.current === requestAccountId
      && stateRef.current.sessionCode === current.sessionCode
    setTacticalError(null)
    try {
      const response = await transportFetch(`/api/campaigns/${encodeURIComponent(current.sessionCode)}/commands`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Idempotency-Key': requestId },
        body: JSON.stringify({
          commands: commands.map((command) => ({
            ...command,
            expected_state_version: current.state_version ?? 0,
          })),
          message: 'Обновление развития персонажа',
        }),
      })
      const result = await response.json().catch(() => null) as TacticalCommandResult | null
      if (!response.ok) {
        if (!requestIsCurrent()) return
        throw await responseCommandError(response, result, `Сервер отклонил изменение персонажа (${response.status})`)
      }
      if (!result?.authoritative_state) throw new Error('Сервер не вернул состояние после изменения персонажа')
      if (!requestIsCurrent()) return
      if (result.room_version != null) roomVersion.current = latestRoomVersion(roomVersion.current, result.room_version)
      applyRemote(mergeTacticalCommandState(stateRef.current, result.authoritative_state, result, requestId))
    } catch (error) {
      if (!requestIsCurrent()) return
      setTacticalError(error instanceof Error ? error.message : 'Не удалось сохранить развитие персонажа')
      throw error
    }
  }, [applyRemote, responseCommandError])

  const selectPlayer = useCallback((playerId: string) => commit({ ...state, activePlayerId: playerId }), [commit, state])

  const startCombat = useCallback((playerId: string) => {
    return executeTacticalCommand({ command_type: 'StartCombat', actor_id: playerId }, 'Начать бой')
  }, [executeTacticalCommand])

  const attackNpc = useCallback((playerId: string, npcId: string) => {
    return executeTacticalCommand({ command_type: 'AttackNpc', actor_id: playerId, npc_id: npcId }, 'Напасть на NPC')
  }, [executeTacticalCommand])

  const campAction = useCallback((playerId: string, choice: import('./types').CampChoice) => {
    return executeRestCommand({ ...choice, command_type: 'CampAction', actor_id: playerId }, 'У костра')
  }, [executeRestCommand])

  const startRest = useCallback((playerId: string, kind: 'short' | 'long') => {
    return executeRestCommand({ command_type: 'StartRest', actor_id: playerId, kind }, kind === 'long' ? 'Устроить долгий отдых' : 'Начать короткий отдых')
  }, [executeRestCommand])

  const spendHitPointDie = useCallback((playerId: string) => {
    return executeRestCommand({ command_type: 'SpendHitPointDie', actor_id: playerId }, 'Потратить одну кость хитов')
  }, [executeRestCommand])

  const completeRest = useCallback((playerId: string) => {
    return executeRestCommand({ command_type: 'CompleteRest', actor_id: playerId }, 'Завершить короткий отдых')
  }, [executeRestCommand])

  const actInOpenWorld = useCallback((campaign: string, actorId: string, action: WorldAction): Promise<CommandOutcome> => {
    const current = stateRef.current
    const hero = current.players.find(player => player.id === actorId)
    if (current.sessionCode !== campaign || !hero || current.agentInteraction || !worldAvailable(current, hero)) {
      return Promise.resolve({ ok: false, error: 'Обстановка изменилась. Вернитесь к карте отряда.' })
    }
    if (action.type === 'chest') {
      const known = current.world_chests?.find(c => c.id === action.containerId)
      // Показ уже доступного игроку содержимого не создаёт вторую порцию добычи.
      if (known?.items) return Promise.resolve({ok:true})
      return executeTacticalCommand({
        command_type:'OpenWorldChest', actor_id:actorId, container_id:action.containerId,
      },'Открыть сундук')
    }
    if (action.type === 'residentAttack') {
      const { itemId, attackMode, attackAbility } = action.weapon
      return executeTacticalCommand({
        command_type: 'MakeAttack', actor_id: actorId, resident_id: action.residentId,
        ...(itemId && { item_id: itemId, attack_mode: attackMode, attack_ability: attackAbility }),
      }, 'Атаковать жителя')
    }
    if (action.type === 'residentPocket') return executeTacticalCommand({
      command_type: 'PickpocketNpc', actor_id: actorId, npc_id: action.residentId,
    }, 'Обчистить карман')
    if (action.type === 'residentEffect') return executeTacticalCommand({
      command_type: 'InteractWithSpell', actor_id: actorId, resident_id: action.residentId, choice_id: action.choiceId,
    }, 'Использовать действующие чары')
    if (action.type === 'residentCast') return executeTacticalCommand({
      command_type: 'CastSpell', actor_id: actorId, spell_id: action.spellId,
      ...spellTargetFields({ targetIds: [action.residentId], memory: action.memory }), slot_level: action.slotLevel,
      ...(action.spellId === 'greater-restoration' ? { spell_option: 'charmed' }
        : action.spellOption ? { spell_option: action.spellOption } : {}),
    }, 'Сотворить заклинание в разговоре')
    if(action.type==='turn')return executeTacticalCommand({
      command_type:action.action==='start'?'StartWorldTurns':action.action==='end'?'EndWorldTurn':'StopWorldTurns',actor_id:actorId,
    },'Пошаговый режим')
    if(action.type==='ferry'){
      const {from}=action
      if(from!=='south'&&from!=='north')return executeTacticalCommand({
        command_type:'MoveActor',actor_id:actorId,world_walk:{version:1,haul_from:from},
      },{upstream:'Отправиться на Низовую пристань',downstream:'Вернуться на грузовую пристань Митглайда',
        portage:'Отправиться в Ивовый Брод',willow:'Вернуться к волоку'}[from])
      return executeTacticalCommand({
        command_type:'MoveActor',actor_id:actorId,world_walk:{version:1,ferry_from:from},
      },'Переправиться на пароме')
    }
    if(action.type==='water')return executeTacticalCommand({
      command_type:'FillWaterskin',actor_id:actorId,
    },'Наполнить бурдюк')
    if(action.type==='entry')return executeTacticalCommand({
      command_type:'RequestCitadelEntry',actor_id:actorId,resident_id:action.residentId,reason:action.reason,
    },'Разговор с караулом')
    if (action.type === 'road') {
      const event = current.road_events?.find(e => e.id === action.roadId && e.stage !== 'done')
      const choice = event?.choices.find(c => c.id === action.roadAction)
      if (!event || !choice) return Promise.resolve({ ok: false, error: 'Обстановка на дороге изменилась. Проверьте доступные действия.' })
      return executeTacticalCommand({
        command_type: 'AdvanceRoadEvent', actor_id: actorId, road_id: event.id, road_action: choice.id,
      }, choice.label)
    }
    if (action.type === 'job') {
      const job = current.city_jobs?.find(j => j.id === action.jobId)
      if (!job || job.action !== action.jobAction || hero.level < job.level) {
        return Promise.resolve({ ok: false, error: 'Действие недоступно. Проверьте уровень героя и этап заказа.' })
      }
      return executeTacticalCommand({
        command_type: 'AdvanceCityJob', actor_id: actorId, job_id: job.id, job_action: action.jobAction,
      }, job.action_label || job.title)
    }
    if(action.type==='errand'){
      const step=current.stormberg_errands?.[action.errandId]
      if(!step||step.done||step.resident_id!==action.residentId||!step.choices.some(c=>c.id===action.choiceId)){
        return Promise.resolve({ok:false,error:'Отряд уже изменил ход поручения. Сверьтесь с задачами.'})
      }
      return executeTacticalCommand({command_type:'AdvanceErrand',actor_id:actorId,errand_id:action.errandId,
        resident_id:action.residentId,choice_id:action.choiceId},'Поручение жителя')
    }
    if (action.type !== 'move') return Promise.resolve({ok:false, error:'Откройте торговую лавку.'})
    return executeTacticalCommand({
      command_type: 'MoveActor', actor_id: actorId, world_walk: { version: 1, path: action.path },
    }, 'Пройти по Асстохану')
  }, [executeTacticalCommand])

  const movePlayer = useCallback((playerId: string, x: number, y: number, walk?: import('./exploration-walk').WalkRoute, worldPoint?:{x:number;z:number}, jump?:true) => {
    return executeTacticalCommand({ command_type: 'MoveActor', actor_id: playerId, to: { x, y }, ...(worldPoint ? {combat_point:worldPoint} : {}), ...(walk ? { walk } : {}), ...(jump ? { jump } : {}) },
      jump ? 'Прыгнуть в выбранную точку' : worldPoint ? 'Переместить героя в выбранную точку' : walk ? 'Пройти по карте' : `Переместить героя на клетку ${x}, ${y}`)
  }, [executeTacticalCommand])

  /* Слова игрока едут вместе с командой: подтверждение теперь одно на всё —
     кнопка «Отправить», и приписка к действию доходит тем же запросом, а не
     отдельной репликой после. Отдельным полем `player_note`: сервер пишет её
     репликой героя перед строкой хода и не вклеивает в результат — промах не
     должен читаться попаданием (плейтест 2026-10-10). */
  const attackEnemy = useCallback((playerId: string, enemyId: string, itemId?: string, choice: WeaponAttackChoice = {}) => {
    const { attackMode, attackAbility, sneakAttack = false, knockOut = false, note } = choice
    const base = knockOut ? 'Нокаутировать выбранную цель' : 'Атаковать выбранную цель'
    return executeTacticalCommand({
      command_type: 'MakeAttack', actor_id: playerId, target_id: enemyId,
      ...(itemId ? { item_id: itemId } : {}),
      ...(itemId && attackMode ? { attack_mode: attackMode } : {}),
      ...(itemId && attackAbility ? { attack_ability: attackAbility } : {}),
      ...(choice.zephyrStrike ? { zephyr_strike: true } : {}),
      ...(itemId && choice.powerAttack ? { power_attack: true } : {}),
      ...(itemId && choice.greatWeaponBonus ? { great_weapon_bonus: true } : {}),
      ...(itemId && sneakAttack ? { sneak_attack: true } : {}),
      ...(knockOut ? { knock_out: true } : {}),
    } as TacticalCommand, base, {}, { playerNote: note })
  }, [executeTacticalCommand])

  const throwAreaItem = useCallback((playerId: string, itemId: string, x: number, y: number, note?: string, combatPoint?: import('./world-combat-measures').CombatPoint) => {
    const base = `Бросить предмет в клетку ${x}, ${y}`
    return executeTacticalCommand({ command_type: 'MakeAreaAttack', actor_id: playerId, item_id: itemId, to: { x, y }, ...(combatPoint ? { combat_point: combatPoint } : {}) }, base, {}, { playerNote: note })
  }, [executeTacticalCommand])

  const castSpell = useCallback((actorId: string, spellId: string, target: { twinned?: boolean; memory?: import('./types').MemoryEdit } & ({ worldTo: import('./types').WorldSpellPoint } | { targetId: string } | { targetIds: string[] } | { x: number; y: number } | { x: number; y: number; targetIds: string[] }) & { combatPoint?: import('./world-combat-measures').CombatPoint; doorId?: string; beamTargetIds?: string[]; missileTargetIds?: string[]; itemId?: string; spellOption?: string; slotLevel?: number; castingResource?: string; zephyrStrike?: boolean; knockOut?: boolean; note?: string }) => {
    const slotLevel = {
      ...(target.zephyrStrike ? { zephyr_strike: true } : {}),
      ...(Number.isSafeInteger(target.slotLevel) && Number(target.slotLevel) > 0 ? { slot_level: Number(target.slotLevel) } : {}),
      ...(target.castingResource ? { casting_resource: target.castingResource } : {}),
    }
    const command: TacticalCommand = 'worldTo' in target
      ? { command_type: 'CastSpell', actor_id: actorId, spell_id: spellId, world_to: target.worldTo, ...slotLevel }
      : 'targetId' in target
      ? { command_type: 'CastSpell', actor_id: actorId, spell_id: spellId, target_id: target.targetId, ...(target.missileTargetIds ? { missile_target_ids: target.missileTargetIds } : {}), ...(target.itemId ? { item_id: target.itemId } : {}), ...slotLevel, ...(target.spellOption ? { spell_option: target.spellOption } : {}), ...(target.knockOut ? { knock_out: true } : {}) }
      : 'x' in target && 'targetIds' in target
        ? { command_type: 'CastSpell', actor_id: actorId, spell_id: spellId, to: { x: target.x, y: target.y }, target_ids: [...new Set(target.targetIds)], ...(target.combatPoint ? { combat_point: target.combatPoint } : {}), ...(target.missileTargetIds ? { missile_target_ids: target.missileTargetIds } : {}), ...(target.itemId ? { item_id: target.itemId } : {}), ...slotLevel, ...(target.spellOption ? { spell_option: target.spellOption } : {}), ...(target.knockOut ? { knock_out: true } : {}) }
      : 'targetIds' in target
        ? { command_type: 'CastSpell', actor_id: actorId, spell_id: spellId, ...spellTargetFields(target), ...(target.itemId ? { item_id: target.itemId } : {}), ...slotLevel, ...(target.spellOption ? { spell_option: target.spellOption } : {}), ...(target.knockOut ? { knock_out: true } : {}) }
        : { command_type: 'CastSpell', actor_id: actorId, spell_id: spellId, to: { x: target.x, y: target.y }, ...(target.combatPoint ? { combat_point: target.combatPoint } : {}), ...(target.doorId ? { door_id: target.doorId } : {}), ...(target.itemId ? { item_id: target.itemId } : {}), ...slotLevel, ...(target.spellOption ? { spell_option: target.spellOption } : {}) }
    return executeTacticalCommand(command, 'Сотворить выбранное заклинание', {}, { playerNote: target.note })
  }, [executeTacticalCommand])

  const changeWeapon = useCallback((playerId: string, itemId: string) => {
    return executeTacticalCommand({ command_type: 'ChangeWeapon', actor_id: playerId, item_id: itemId }, 'Сменить оружие')
  }, [executeTacticalCommand])

  const operateDoor = useCallback((playerId: string, doorId: string, intent: 'open' | 'close' | 'force' | 'lockpick', approach?: 'mage-hand') => {
    // «Взломать» и «Выломать» — разные ярлыки, потому что это разные действия:
    // после отмычки дверь цела, после плеча от неё остаются щепки.
    const label = intent === 'lockpick'
      ? 'Взломать замок двери'
      : intent === 'force' ? 'Выломать дверь' : intent === 'close' ? 'Закрыть дверь' : 'Открыть дверь'
    return executeTacticalCommand({ command_type: 'OperateDoor', actor_id: playerId, door_id: doorId, intent, ...(approach ? { approach } : {}) }, approach ? `Волшебная рука · ${label}` : label)
  }, [executeTacticalCommand])

  const operateSceneObject = useCallback((actorId: string, propId: string, intent: SceneObjectIntent) => {
    const label: Record<SceneObjectIntent, string> = {
      strike: 'Ударить по предмету',
      sit: 'Сесть за стол',
      stand: 'Встать из-за стола',
      inspect: 'Осмотреть объект сцены',
      open: 'Открыть объект сцены',
      lockpick: 'Взломать замок объекта сцены',
      take: 'Взять объект сцены',
      use: 'Использовать объект сцены',
      topple: 'Опрокинуть объект сцены',
      ignite: 'Поджечь объект сцены',
      pray: 'Помолиться у святыни',
    }
    return executeTacticalCommand({
      command_type: 'OperateSceneObject',
      actor_id: actorId,
      prop_id: propId,
      intent,
    }, label[intent],
    // Двухфазный ручной кубик просит только молитва: остальные глаголы пропса
    // сервер решает своим броском в тот же запрос, и карточки для них нет.
    intent === 'pray' ? { manualRoll: !autoRollEnabled() } : undefined)
  }, [executeTacticalCommand])

  /* Переговоры посреди боя. Клиент называет только подход: кто отвечает за
     сторону противника, какая СЛ и на что она вообще пойдёт — считает сервер.
     Бросок Харизмы двухфазный, если игрок не включил автобросок: первая фаза
     возвращает карточку, вторая приходит из `rollPendingCheck`. */
  const proposeParley = useCallback((actorId: string, skill: 'persuasion' | 'intimidation' = 'persuasion') => {
    return executeTacticalCommand(
      { command_type: 'ProposeParley', actor_id: actorId, skill },
      skill === 'intimidation' ? 'Потребовать сложить оружие' : 'Предложить переговоры',
      { manualRoll: !autoRollEnabled() },
    )
  }, [executeTacticalCommand])

  const settleParley = useCallback((actorId: string, outcome: ParleyOutcome) => {
    const labels: Record<ParleyOutcome, string> = {
      withdraw: 'Отпустить противника с миром',
      tribute: 'Отпустить противника, забрав добычу',
      surrender: 'Принять сдачу противника',
      resume: 'Прервать переговоры и продолжить бой',
    }
    return executeTacticalCommand({ command_type: 'SettleParley', actor_id: actorId, outcome }, labels[outcome])
  }, [executeTacticalCommand])

  const answerGuardInquiry = useCallback(async (actorId: string, key: string, answer: InquiryAnswer): Promise<CommandOutcome> => {
    const command = guardCommand(stateRef.current, actorId, key, answer)
    if (!command) return { ok: false, error: 'Условия изменились. Проверьте сумму и доступные действия.' }
    return executeTacticalCommand(command, guardLabels[answer.resolution],
      answer.resolution === 'escape' ? { manualRoll: !autoRollEnabled() } : undefined)
  }, [executeTacticalCommand])

  /* Ответ страже. Клиент называет исход и, для побега, подход: размер виры, СЛ
     проверки и состав стражи объявил сервер и пересчитает их сам. Побег —
     групповая проверка, и двухфазный ручной кубик здесь есть у того, кто побег
     объявил; за остальных героев бросает сервер. */
  const resolveGuardEncounter = useCallback((
    actorId: string,
    resolution: GuardResolution,
    skill: 'stealth' | 'athletics' = 'stealth',
  ) => {
    const labels: Record<GuardResolution, string> = {
      fine: 'Заплатить виру страже',
      surrender: 'Сдаться страже',
      fight: 'Принять бой со стражей',
      flee: skill === 'athletics' ? 'Прорваться мимо стражи' : 'Уйти от стражи тихо',
    }
    return executeTacticalCommand(
      { command_type: 'ResolveGuardEncounter', actor_id: actorId, resolution, skill },
      labels[resolution],
      resolution === 'flee' ? { manualRoll: !autoRollEnabled() } : undefined,
    )
  }, [executeTacticalCommand])

  /* Кости за столом. Раунд разложен на две команды, потому что бросок соперника
     обязан лечь на стол первым: только после него у ручного кубика героя
     появляется объявленная СЛ. Ставку клиент выбирает из серверного набора, а
     подход к ответу — из серверного списка. */
  const openTavernDiceRound = useCallback((actorId: string, npcId: string, stakeCp: number) => {
    return executeTacticalCommand(
      { command_type: 'OpenTavernDiceRound', actor_id: actorId, npc_id: npcId, stake_cp: stakeCp },
      'Сыграть в кости',
    )
  }, [executeTacticalCommand])

  const answerTavernDiceRound = useCallback((actorId: string, approach: TavernDiceApproach = 'fair') => {
    const labels: Record<TavernDiceApproach, string> = {
      fair: 'Ответить на бросок честно',
      cheat: 'Подкрутить кость',
      watch: 'Бросить и следить за чужими руками',
    }
    return executeTacticalCommand(
      { command_type: 'AnswerTavernDiceRound', actor_id: actorId, approach },
      labels[approach],
      { manualRoll: !autoRollEnabled() },
    )
  }, [executeTacticalCommand])

  /* Встать из-за стола. Броска нет и ставка не двигается — её до расчёта никто
     не трогал; команда существует потому, что ответить герой может не всегда:
     соперника мог обыграть дочиста товарищ по отряду, а свои деньги — уйти
     другой командой. */
  const leaveTavernDiceRound = useCallback((actorId: string) => {
    return executeTacticalCommand({ command_type: 'LeaveTavernDiceRound', actor_id: actorId }, 'Встать из-за стола')
  }, [executeTacticalCommand])

  const orderTavernDrink = useCallback((actorId: string) => {
    return executeTacticalCommand({ command_type: 'OrderTavernDrink', actor_id: actorId }, 'Заказать выпивку')
  }, [executeTacticalCommand])

  /* Письмо. Клиент называет только адресата и текст: дальность, плату курьеру,
     срок доставки и тон ответа считает сервер, а полировку ответа моделью он
     же и запечатывает — черновик из браузера был бы ответом NPC, написанным
     игроком, поэтому такого поля в команде нет. */
  const sendLetter = useCallback((actorId: string, addresseeKind: LetterAddresseeKind, addresseeId: string, body: string) => {
    return executeTacticalCommand(
      { command_type: 'SendLetter', actor_id: actorId, addressee_kind: addresseeKind, addressee_id: addresseeId, body },
      'Написать письмо',
    )
  }, [executeTacticalCommand])

  /* Треба у служителя. Клиент называет только жреца: размер пожертвования, срок
     благословения и суточный предел объявляет сервер. Броска здесь нет — за него
     и платят. */
  const receiveNpcBlessing = useCallback((actorId: string, npcId: string) => {
    return executeTacticalCommand(
      { command_type: 'ReceiveNpcBlessing', actor_id: actorId, npc_id: npcId },
      'Попросить благословение',
    )
  }, [executeTacticalCommand])

  /* Судьба пленного. Клиент называет только пленного и, для допроса, подход;
     СЛ, исход броска, награду и последствия считает сервер. */
  const captiveAction = useCallback((
    actorId: string,
    captiveId: string,
    action: CaptiveAction,
    skill: CaptiveInterrogationSkill = 'intimidation',
  ) => {
    if (action === 'interrogate') {
      return executeTacticalCommand({
        command_type: 'InterrogateCaptive', actor_id: actorId, captive_id: captiveId, skill,
      }, skill === 'persuasion' ? 'Разговорить пленного убеждением' : 'Допросить пленного с нажимом')
    }
    if (action === 'release') {
      return executeTacticalCommand({ command_type: 'ReleaseCaptive', actor_id: actorId, captive_id: captiveId }, 'Отпустить пленного')
    }
    if (action === 'hand-over') {
      return executeTacticalCommand({ command_type: 'HandCaptiveToGuards', actor_id: actorId, captive_id: captiveId }, 'Сдать пленного страже')
    }
    if (action === 'feed') {
      return executeTacticalCommand({ command_type: 'FeedCaptive', actor_id: actorId, captive_id: captiveId }, 'Накормить пленного')
    }
    return executeTacticalCommand({ command_type: 'ExecuteCaptive', actor_id: actorId, captive_id: captiveId }, 'Убить пленного')
  }, [executeTacticalCommand])

  /* Обыск контейнера. Клиент называет только контейнер, ключи экземпляров и
     количества: имя, вес, цена и механика вещи лежат в самом контейнере, и
     читает их сервер. Набор уезжает одной командой — «всё или ничего» это не
     про интерфейс, а про правило: частично взятого набора не бывает. */
  const lootContainer = useCallback((
    actorId: string,
    containerId: string,
    lines: Array<{ item_instance_id: string; quantity: number }>,
    recipientId?: string,
  ) => {
    return executeTacticalCommand({
      command_type: 'LootContainer',
      actor_id: actorId,
      container_id: containerId,
      lines,
      ...(recipientId && recipientId !== actorId ? { recipient_id: recipientId } : {}),
    }, 'Обыскать добычу')
  }, [executeTacticalCommand])

  /* Зверь. Клиент называет только зверя: навык проверки один и объявлен
     сервером, СЛ считает политика приручения, а паёк для кормления сервер
     находит в рюкзаке сам. Уговор идёт двухфазным ручным броском — тем же
     путём, что парлей и побег от стражи. */
  const beastAction = useCallback((actorId: string, beastId: string, action: BeastAction) => {
    if (action === 'feed') {
      return executeTacticalCommand({ command_type: 'FeedBeast', actor_id: actorId, beast_id: beastId }, 'Накормить зверя с руки')
    }
    if (action === 'scare') {
      return executeTacticalCommand({ command_type: 'ScareWithBeast', actor_id: actorId, beast_id: beastId }, 'Отогнать угрозу зверем')
    }
    // Уговор двухфазный, если игрок не включил автобросок: первая фаза
    // возвращает карточку с объявленной СЛ, вторая приходит из
    // `rollPendingCheck` — тем же путём, что парлей и побег от стражи.
    return executeTacticalCommand(
      { command_type: 'CalmBeast', actor_id: actorId, beast_id: beastId },
      'Успокоить зверя',
      { manualRoll: !autoRollEnabled() },
    )
  }, [executeTacticalCommand])

  /* Переход между этажами — та же лёгкая команда, что и остальные действия у
     карты: сервер решает, дошёл ли герой до лестницы и не идёт ли бой, и
     отказывает кодами `TRANSITION_*` / `LEVEL_*`. Клиент только называет
     предмет. */
  const proposeCrownTrial = useCallback((actorId: string, choice: import('./types').CrownChoice, statement: string) => {
    return executeTacticalCommand({ command_type: 'ProposeCrownTrial', actor_id: actorId, choice, statement }, 'Предложить отряду решение в караульной')
  }, [executeTacticalCommand])

  const useLevelTransition = useCallback((actorId: string, propId: string) => {
    return executeTacticalCommand({ command_type: 'UseLevelTransition', actor_id: actorId, prop_id: propId }, 'Перейти на другой этаж')
  }, [executeTacticalCommand])

  const useCombatAction = useCallback((actorId: string, actionId: string, targetId?: string, itemId?: string, beneficiaryId?: string, note?: string, slotLevel?: number, options?: { reactionWindowId?: string, combatPoint?: import('./world-combat-measures').CombatPoint, to?: { x: number; y: number }, shoveMode?: 'push', fontMode?: 'create' | 'convert', formId?: string, wakeSpellId?: 'sleep' | 'hypnotic-pattern', readiedTrigger?: 'enemy-approaches' | 'enemy-casts-spell', readiedSpellId?: string }) => {
    return executeTacticalCommand({
      command_type: 'UseCombatAction', actor_id: actorId, action_id: actionId,
      ...(options?.reactionWindowId ? { reaction_window_id: options.reactionWindowId } : {}),
      ...(options?.to ? { to: options.to } : {}),
      ...(options?.combatPoint ? { combat_point: options.combatPoint } : {}),
      ...(targetId ? { target_id: targetId } : {}),
      ...(itemId ? { item_id: itemId } : {}),
      ...(beneficiaryId ? { beneficiary_id: beneficiaryId } : {}),
      ...(slotLevel ? { slot_level: slotLevel } : {}),
      ...(options?.shoveMode ? { shove_mode: options.shoveMode } : {}),
      ...(options?.fontMode ? { font_mode: options.fontMode } : {}),
      ...(options?.formId ? { form_id: options.formId } : {}),
      ...(options?.wakeSpellId ? { wake_spell_id: options.wakeSpellId } : {}),
      ...(options?.readiedTrigger ? { readied_trigger: options.readiedTrigger } : {}),
      ...(options?.readiedSpellId ? { readied_spell_id: options.readiedSpellId } : {}),
    }, 'Использовать выбранное боевое действие', {}, { playerNote: note })
  }, [executeTacticalCommand])

  const finishMapTurn = useCallback((actorId?: string, skipEnfeeblementSave = false) => {
    const current = stateRef.current
    return executeTacticalCommand({
      command_type: 'EndTurn', actor_id: actorId ?? currentTurnActorId(current),
      ...(skipEnfeeblementSave ? { skip_enfeeblement_save: true } : {}),
    }, 'Завершить ход')
  }, [executeTacticalCommand])

  const resolveHeroDeath = useCallback((playerId: string, resolution: 'resurrect' | 'replace', replacementName?: string) => {
    return executeTacticalCommand({
      command_type: 'ResolveHeroDeath',
      actor_id: playerId,
      resolution,
      ...(resolution === 'replace' ? { replacement_name: String(replacementName ?? '').trim() } : {}),
    }, resolution === 'resurrect' ? 'Воскресить погибшего героя' : 'Заменить погибшего героя новым')
  }, [executeTacticalCommand])

  const equipItem = useCallback((playerId: string, itemId: string, equipped: boolean, slot?: 'off_hand') => {
    return executeTacticalCommand({ command_type: 'EquipItem', actor_id: playerId, item_id: itemId, equipped, ...(slot ? { equip_slot: slot } : {}) }, slot ? 'Взять во вторую руку' : equipped ? 'Экипировать предмет' : 'Снять предмет')
  }, [executeTacticalCommand])

  const scribeScroll = useCallback(async (actor_id: string, item_id: string, gold_cost: number, hours: number) => {
    const result = await executeTacticalCommand({ command_type: 'ScribeSpellScroll', actor_id, item_id, confirmed: true, gold_cost, hours }, 'Переписать в книгу')
    if (!result.ok) throw new Error(result.error)
    return result.spellReply ?? 'Проверьте итог в книге и летописи.'
  }, [executeTacticalCommand])

  const useItem = useCallback((playerId: string, itemId: string, options: ItemUseOptions = {}) => {
    return executeTacticalCommand({
      command_type: 'UseItem',
      actor_id: playerId,
      item_id: itemId,
      ...(options.targetId ? { target_id: options.targetId } : {}),
      ...(options.chargesToSpend == null ? {} : { charges_to_spend: options.chargesToSpend }),
      ...(options.to ? { to: options.to } : {}),
      ...(options.useMode ? { use_mode: options.useMode } : {}),
      ...(options.weaponId ? { weapon_id: options.weaponId } : {}),
    }, 'Использовать предмет')
  }, [executeTacticalCommand])

  const transferItem = useCallback((playerId: string, itemId: string, recipientId: string, quantity = 1) => {
    return executeTacticalCommand({ command_type: 'TransferItem', actor_id: playerId, item_id: itemId, recipient_id: recipientId, quantity }, 'Передать предмет союзнику')
  }, [executeTacticalCommand])

  // Вариант авторского разговора: ответ, СЛ и раскрытие решает сервер по
  // данным диалога; клиент отправляет только героя, собеседника и вариант.
  const chooseDialogueOption = useCallback((playerId: string, npcId: string, optionId: string) => {
    return executeTacticalCommand({ command_type: 'ChooseDialogueOption', actor_id: playerId, npc_id: npcId, option_id: optionId }, 'Ответ в разговоре')
  }, [executeTacticalCommand])

  // Предложить отряду шаг на развилке («Сломать барьер»): место, просьбу мага
  // и судьбу линии проверяет сервер, решение — голосованием отряда.
  const proposeScenarioChoice = useCallback((playerId: string, lineId: string, choice: string) => {
    return executeTacticalCommand({ command_type: 'ProposeScenarioLine', actor_id: playerId, line_id: lineId, choice }, 'Предложить отряду решение')
  }, [executeTacticalCommand])

  // Только ведущий: итог обещания. Игроку сервер ответит отказом.
  const resolveNpcPromise = useCallback((heroId: string, promiseId: string, status: 'fulfilled' | 'broken') => {
    return executeTacticalCommand({ command_type: 'ResolveNpcPromise', actor_id: heroId, promise_id: promiseId, status }, status === 'fulfilled' ? 'Обещание исполнено' : 'Обещание нарушено')
  }, [executeTacticalCommand])

  const attuneItem = useCallback((playerId: string, itemId: string, attuned: boolean) => {
    return executeTacticalCommand({ command_type: 'AttuneItem', actor_id: playerId, item_id: itemId, attuned }, attuned ? 'Настроиться на предмет' : 'Разорвать настройку')
  }, [executeTacticalCommand])

  const activateItem = useCallback((playerId: string, itemId: string, activated: boolean) => {
    void executeTacticalCommand({ command_type: 'ActivateItem', actor_id: playerId, item_id: itemId, activated }, activated ? 'Зажечь магический клинок' : 'Погасить магический клинок')
  }, [executeTacticalCommand])

  const importCharacter = useCallback(async (playerId: string, source: string) => {
    let document: unknown
    try {
      document = JSON.parse(source)
    } catch {
      const error = new Error('Файл персонажа должен содержать корректный JSON.')
      setTacticalError(error.message)
      throw error
    }
    const outcome = await executeTacticalCommand({ command_type: 'ImportCharacter', actor_id: playerId, document }, 'Импортировать версионированный лист персонажа')
    if (!outcome.ok) throw new Error(outcome.error || 'Сервер отклонил создание персонажа.')
  }, [executeTacticalCommand])

  const rollCharacterAbilities = useCallback(async (playerId: string, rollIndex: number) => {
    const outcome = await executeTacticalCommand({ command_type: 'RollCharacterAbilities', actor_id: playerId, roll_index: rollIndex }, `Бросить характеристику ${rollIndex + 1} из 6: 4к6`)
    if (!outcome.ok) throw new Error(outcome.error || 'Не удалось получить серверные броски.')
  }, [executeTacticalCommand])
  const rollCharacterWealth = useCallback(async (playerId: string, classId: string) => {
    const outcome = await executeTacticalCommand({ command_type: 'RollCharacterWealth', actor_id: playerId, character_class: classId }, 'Определить стартовое богатство героя')
    if (!outcome.ok) throw new Error(outcome.error || 'Не удалось определить стартовое богатство.')
  }, [executeTacticalCommand])

  const levelUpCharacter = useCallback((playerId: string, expectedLevel: number, choice?: LevelClassChoice) => {
    return executeTacticalCommand({ ...choice, command_type: 'LevelUp', actor_id: playerId, expected_level: expectedLevel }, 'Повысить уровень персонажа')
  }, [executeTacticalCommand])

  // Между шагами подготовки мог смениться игрок или кампания. В новой комнате
  // слот с тем же id относится уже к другому герою.
  const setupRoom = useCallback(() => {
    const current = stateRef.current
    if (accountScopeRef.current !== accountId || current.sessionCode !== state.sessionCode
      || current.ruleset_id !== state.ruleset_id || current.catalog_policy_id !== state.catalog_policy_id) {
      throw new Error('Комната или правила изменились. Откройте создание героя заново.')
    }
    return current
  }, [accountId, state.sessionCode, state.ruleset_id, state.catalog_policy_id])

  const applyPilotBuild = useCallback(async (playerId: string, build: AstohanPilotBuild) => {
    const commands = stagedCommandsForPilotBuild(build, playerId)
    let stageLevel = 1
    for (const command of commands) {
      const player = setupRoom().players.find((candidate) => candidate.id === playerId)
      if (!player) throw new Error('Герой не найден в кампании.')
      const currentLevel = player.level ?? 1
      if (command.command_type === 'LevelUp') {
        const expectedLevel = Number(command.expected_level)
        if (expectedLevel < currentLevel) {
          stageLevel = expectedLevel + 1
          continue
        }
        const outcome = await levelUpCharacter(playerId, expectedLevel)
        if (!outcome.ok) throw new Error(outcome.error || 'Не удалось повысить уровень героя.')
        stageLevel = expectedLevel + 1
        continue
      }
      // SetCharacterChoices после LevelUp относится к только что достигнутому
      // уровню. Уже пройденные этапы можно пропустить при повторе после
      // сетевого сбоя или частичного отказа сервера.
      if (stageLevel < currentLevel) continue
      await executeCharacterBuild([command as unknown as CharacterBuildCommand])
    }
  }, [executeCharacterBuild, levelUpCharacter, setupRoom])

  /**
   * Случайный герой в кампании с повышенным стартом: выборы каждого уровня
   * делает `nextRandomAdvancementCommand` по свежему листу, а проверяет и
   * применяет сервер — тем же путём, что ручную подготовку в редакторе.
   * Повтор после сбоя продолжает с того уровня, где подготовка остановилась.
   */
  const advanceRandomHero = useCallback(async (playerId: string, targetLevel: number, catalogPolicy?: CatalogPolicy) => {
    for (let step = 0; step < 80; step += 1) {
      const current = setupRoom()
      if (current.catalog_policy_id !== catalogPolicy?.id) throw new Error('Обновите каталог создания героя для этой кампании.')
      const player = current.players.find((candidate) => candidate.id === playerId)
      if (!player) throw new Error('Герой не найден в кампании.')
      const command = nextRandomAdvancementCommand(player, targetLevel, current.ruleset_id ?? 'srd_5_2_1', undefined, catalogPolicy)
      if (!command) return
      if (command.command_type === 'LevelUp') {
        const outcome = await levelUpCharacter(playerId, command.expected_level)
        if (!outcome.ok) throw new Error(outcome.error || 'Не удалось повысить уровень героя.')
        continue
      }
      await executeCharacterBuild([command])
    }
    throw new Error('Подготовка героя не сошлась: откройте развитие героя и завершите выбор вручную.')
  }, [executeCharacterBuild, levelUpCharacter, setupRoom])

  const setSpellBonusPreference = useCallback((playerId: string, enabled: boolean) => {
    return executeTacticalCommand({ command_type: 'SetSpellBonusPreference', actor_id: playerId, spell_id: 'bless', enabled }, enabled ? 'Использовать бонус Благословения' : 'Не использовать бонус Благословения')
  }, [executeTacticalCommand])

  const setReactionPreference = useCallback((playerId: string, reactionId: string, mode: ReactionMode, reactionName = 'реакции') => {
    const label = mode === 'auto' ? 'сразу' : mode === 'never' ? 'никогда' : 'спрашивать'
    return executeTacticalCommand({ command_type: 'SetReactionPreference', actor_id: playerId, reaction_id: reactionId, mode }, `Режим «${reactionName}»: ${label}`)
  }, [executeTacticalCommand])

  const switchCampaign = useCallback(async (code: string, prefetched?: { version?: number; state?: GameState | null }) => {
    const normalized = code.toUpperCase()
    const access = roomAccess.current
    const acceptAccess = () => {
      if (access.revoked && sameCampaign(stateRef.current.sessionCode, normalized)) setRejoined((current) => current + 1)
      roomAccess.current = { revoked: false }
    }
    const opening = openingRoom.current
    if (!prefetched?.state && opening?.campaignId === normalized && opening.accountId === accountScopeRef.current
      && !roomVersion.current && !stateRef.current.players.length) return opening.request
    openingRoom.current = null
    actionEpoch.current += 1
    busy.current = false
    tacticalRequestEpoch.current += 1
    merchantEpoch.current += 1
    tacticalBusyRef.current = false
    setTacticalBusy(false)
    merchantBusyRef.current = false
    setMerchantBusy(false)
    setTacticalError(null)
    clearMerchantView()
    // Карты прежней кампании к новой сцене отношения не имеют: дельта от них не
    // применима, и хранить их значит рисковать наложением чужой карты.
    forgetSceneMaps()
    // Аудит PR #131, REC-04: отложенные снимки прежней кампании уходят вместе с
    // её ожидающими ответами. Раньше очередь переживала переключение, и снимок
    // A с большим номером версии побеждал только что загруженную B. Очередь
    // чистится и перед применением B: пока она загружалась, хвост A мог успеть.
    queuedRooms.current = queuedRoomsForCampaign(queuedRooms.current, normalized)
    if (prefetched?.state) {
      acceptAccess()
      roomVersion.current = prefetched.version ?? 0
      applyRemote(prefetched.state, true)
      const url = new URL(window.location.href)
      url.searchParams.set('room', normalized)
      window.history.replaceState(null, '', url)
      return
    }
    const response = await fetchWithTimeout(
      '/api/rooms/' + encodeURIComponent(normalized),
      {},
      20_000,
      'Кампания не загрузилась вовремя. Попробуйте ещё раз.',
    )
    const room = await response.json() as { version?: number; state?: GameState | null; error?: string }
    if (roomAccess.current !== access && sameCampaign(stateRef.current.sessionCode, normalized)) return
    if (!response.ok || !room.state) throw new Error(room.error || 'Кампания не найдена')
    acceptAccess()
    queuedRooms.current = queuedRoomsForCampaign(queuedRooms.current, normalized)
    roomVersion.current = room.version ?? 0
    applyRemote(room.state, true)
    const url = new URL(window.location.href)
    url.searchParams.set('room', normalized)
    window.history.replaceState(null, '', url)
  }, [applyRemote, clearMerchantView])

  const loadMerchant = useCallback(async (merchantId: string, actorId: string) => {
    if (merchantBusyRef.current) return
    const current = stateRef.current
    const epoch = merchantEpoch.current
    const isCurrent = () => epoch === merchantEpoch.current && current.sessionCode === stateRef.current.sessionCode && accountScopeRef.current === accountId
    merchantBusyRef.current = true
    setMerchantBusy(true)
    setMerchantError(null)
    setMerchantNarration(null)
    try {
      const response = await transportFetch(`/api/campaigns/${encodeURIComponent(current.sessionCode)}/merchants/${encodeURIComponent(merchantId)}?actor_id=${encodeURIComponent(actorId)}`)
      const result = await response.json().catch(() => null) as MerchantCommandResult | MerchantView | null
      const pending = await hasPendingMerchantCommand(window, accountId, current.sessionCode, merchantId, actorId)
      if (!isCurrent()) return
      const wrapped = result && 'merchant_view' in result ? result as MerchantCommandResult : null
      const view = wrapped?.merchant_view ?? (result && 'merchant' in result ? result as MerchantView : null)
      if (!response.ok) throw new Error(wrapped?.error || `Не удалось получить цены торговца (${response.status})`)
      if (!view) throw new Error('Сервер не вернул витрину и котировки торговца')
      if (wrapped?.room_version != null) roomVersion.current = latestRoomVersion(roomVersion.current, wrapped.room_version)
      if (wrapped?.authoritative_state) {
        applyRemote(mergeTacticalCommandState(stateRef.current, wrapped.authoritative_state, {}, commandId()))
      }
      setMerchantView(view)
      if (pending) setMerchantNarration('Ответ на сделку не получен. Проверьте летопись или повторите то же действие с тем же количеством.')
    } catch (error) {
      if (!isCurrent()) return
      setMerchantView(null)
      setMerchantError(error instanceof Error ? error.message : 'Торговец временно недоступен')
    } finally {
      if (epoch === merchantEpoch.current) {
        merchantBusyRef.current = false
        setMerchantBusy(false)
      }
    }
  }, [accountId, applyRemote])

  const executeMerchantCommand = useCallback(async (merchantId: string, command: MerchantCommand) => {
    if (merchantBusyRef.current) return
    const current = stateRef.current
    const epoch = merchantEpoch.current
    const expectedStateVersion = Number(merchantView?.expected_state_version ?? merchantView?.state_version)
    if (merchantView?.merchant.id !== merchantId || merchantView.actor_id !== command.actor_id || !Number.isInteger(expectedStateVersion) || expectedStateVersion < 0) {
      setMerchantError('Сначала обновите серверные котировки для выбранного героя.')
      return
    }
    const isCurrent = () => epoch === merchantEpoch.current && current.sessionCode === stateRef.current.sessionCode && accountScopeRef.current === accountId
    let uncertain = false
    merchantBusyRef.current = true
    setMerchantBusy(true)
    setMerchantError(null)
    setMerchantNarration(null)
    try {
      const pending = await beginMerchantCommand(window, {
        accountId, campaignId: current.sessionCode, merchantId, command,
      }, expectedStateVersion, commandId)
      if (!isCurrent()) return
      uncertain = true
      const response = await transportFetch(`/api/campaigns/${encodeURIComponent(current.sessionCode)}/merchants/${encodeURIComponent(merchantId)}/commands`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idempotency_key: pending.requestId, command: { ...command, expected_state_version: pending.expectedStateVersion } }),
      })
      const result = await response.json().catch(() => null) as MerchantCommandResult | null
      if (!isCurrent()) return
      if (!response.ok) {
        if (merchantCommandRejected(response.status, result?.code, pending.retry)) {
          await pending.finish()
          uncertain = false
        }
        if (!isCurrent()) return
        throw await responseCommandError(response, result, `Торговец отклонил действие (${response.status})`)
      }
      if (!result?.authoritative_state) throw new Error('Сервер не вернул итоговое состояние сделки')
      if (!result.merchant_view) throw new Error('Сервер не вернул обновлённые котировки торговца')
      if (result.room_version != null) roomVersion.current = latestRoomVersion(roomVersion.current, result.room_version)
      applyRemote(mergeTacticalCommandState(stateRef.current, result.authoritative_state, result, pending.requestId))
      setMerchantView(result.merchant_view)
      const narration = result.narration?.trim() || ''
      setMerchantNarration(result.idempotent_replay ? `Сделка уже учтена. ${narration}`.trim() : narration || null)
      await pending.finish()
      return true
    } catch (error) {
      if (!isCurrent()) return
      const message = error instanceof Error ? error.message : 'Не удалось выполнить торговую операцию'
      setMerchantError(uncertain ? `${message} Обновите витрину и повторите то же действие, чтобы узнать итог сделки.` : message)
    } finally {
      if (epoch === merchantEpoch.current) {
        merchantBusyRef.current = false
        setMerchantBusy(false)
      }
    }
  }, [accountId, applyRemote, merchantView, responseCommandError])

  const bargainWithMerchant = useCallback((merchantId: string, actorId: string) => executeMerchantCommand(merchantId, {
    command_type: 'BargainWithMerchant', actor_id: actorId,
  }), [executeMerchantCommand])

  const buyFromMerchant = useCallback((merchantId: string, actorId: string, stockId: string, quantity: number) => executeMerchantCommand(merchantId, {
    command_type: 'BuyItem', actor_id: actorId, stock_id: stockId, quantity: Math.max(1, Math.floor(quantity)),
  }), [executeMerchantCommand])

  const barterWithMerchant = useCallback(async (merchantId: string, actorId: string,
    offer: Array<{item_id: string; quantity: number}>, request: Array<{stock_id: string; quantity: number}>, goldCp: number, expectedPayoutCp?: number
  ) => (await executeMerchantCommand(merchantId, {
    command_type: 'BarterItems', actor_id: actorId, offer, request, gold_cp: goldCp,
    ...(expectedPayoutCp == null ? {} : { expected_payout_cp: expectedPayoutCp }),
  })) === true, [executeMerchantCommand])

  const sellToMerchant = useCallback((merchantId: string, actorId: string, itemId: string, quantity: number) => executeMerchantCommand(merchantId, {
    command_type: 'SellItem', actor_id: actorId, item_id: itemId, quantity: Math.max(1, Math.floor(quantity)),
  }), [executeMerchantCommand])

  const appraiseWithMerchant = useCallback((merchantId: string, actorId: string, itemId: string) => executeMerchantCommand(merchantId, {
    command_type: 'AppraiseItem', actor_id: actorId, item_id: itemId,
  }), [executeMerchantCommand])

  const purchaseMerchantService = useCallback((merchantId: string, actorId: string, serviceId: string) => executeMerchantCommand(merchantId, {
    command_type: 'PurchaseMerchantService', actor_id: actorId, service_id: serviceId,
  }), [executeMerchantCommand])

  const executeMerchantLifecycleCommand = useCallback(async (command: MerchantLifecycleCommand) => {
    const current = stateRef.current
    const requestId = commandId()
    const response = await transportFetch(`/api/campaigns/${encodeURIComponent(current.sessionCode)}/merchants/commands`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Idempotency-Key': requestId },
      body: JSON.stringify({ command: { ...command, expected_state_version: current.state_version ?? 0 } }),
    })
    const result = await response.json().catch(() => null) as MerchantLifecycleResult | null
    if (!response.ok) throw await responseCommandError(response, result, `Сервер отклонил изменение торговца (${response.status})`)
    if (!result?.authoritative_state) throw new Error('Сервер не вернул состояние после изменения торговца')
    if (result.room_version != null) roomVersion.current = latestRoomVersion(roomVersion.current, result.room_version)
    applyRemote(mergeTacticalCommandState(stateRef.current, result.authoritative_state, {}, requestId))
  }, [applyRemote, responseCommandError])

  const assembleMerchant = useCallback(async ({ settlementType, theme, budgetCp }: ShopAssemblyOptions) => {
    const current = stateRef.current
    const requestId = commandId()
    const response = await transportFetch(`/api/campaigns/${encodeURIComponent(current.sessionCode)}/merchants/assemble`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Idempotency-Key': requestId },
      body: JSON.stringify({
        expected_state_version: current.state_version ?? 0,
        settlement_type: settlementType,
        theme,
        budget_cp: Math.max(100, Math.min(1_000_000, Math.floor(budgetCp))),
        seed: requestId,
      }),
    })
    const result = await response.json().catch(() => null) as MerchantLifecycleResult | null
    if (!response.ok) throw await responseCommandError(response, result, `ShopAssembler отклонил запрос (${response.status})`)
    if (!result?.authoritative_state || !result.shop_proposal?.merchant) throw new Error('Сервер не вернул созданного торговца')
    if (result.room_version != null) roomVersion.current = latestRoomVersion(roomVersion.current, result.room_version)
    applyRemote(mergeTacticalCommandState(stateRef.current, result.authoritative_state, {}, requestId))
    return result.shop_proposal.merchant
  }, [applyRemote, responseCommandError])

  const assembleEncounter = useCallback(async ({ difficulty, theme }: EncounterAssemblyOptions) => {
    const current = stateRef.current
    if (current.mechanics?.combat?.active) throw new Error('Нельзя собирать новое столкновение, пока текущий бой не завершён.')
    const requestId = commandId()
    const response = await transportFetch(`/api/campaigns/${encodeURIComponent(current.sessionCode)}/encounters/assemble`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Idempotency-Key': requestId },
      body: JSON.stringify({
        expected_state_version: current.state_version ?? 0,
        difficulty,
        theme,
        seed: requestId,
      }),
    })
    const result = await response.json().catch(() => null) as EncounterAssemblyResult | null
    if (!response.ok) throw await responseCommandError(response, result, `Столкновение не собрано (${response.status})`)
    if (!result?.authoritative_state || !result.encounter_proposal) throw new Error('Сервер не вернул собранное столкновение')
    if (result.room_version != null) roomVersion.current = latestRoomVersion(roomVersion.current, result.room_version)
    applyRemote(mergeTacticalCommandState(stateRef.current, result.authoritative_state, result, requestId))
    return result.encounter_proposal
  }, [applyRemote, responseCommandError])

  const moveMerchant = useCallback((merchantId: string, location: string, locationId?: string) => executeMerchantLifecycleCommand({
    command_type: 'MoveMerchant', merchant_id: merchantId, location, ...(locationId ? { location_id: locationId } : {}),
  }), [executeMerchantLifecycleCommand])

  const setMerchantAvailability = useCallback((merchantId: string, available: boolean) => executeMerchantLifecycleCommand({
    command_type: 'SetMerchantAvailability', merchant_id: merchantId, available,
  }), [executeMerchantLifecycleCommand])

  const advanceAdventure = useCallback(async (
    playerAction = 'Продолжить приключение',
    playerId?: string,
    interactionId?: string,
  ): Promise<CommandOutcome> => {
    const current = stateRef.current
    if (directorBusyRef.current || busy.current || tacticalBusyRef.current || merchantBusyRef.current
      || current.pendingCheck || current.pendingAction || pendingRecoveryForCampaign(current.sessionCode)) {
      return { ok: false, error: 'Сначала завершите текущее действие.' }
    }
    const actorId = playerId ?? current.activePlayerId
    const previous = directorPendingRequestRef.current
    const pending = previous?.campaignId === current.sessionCode && previous.accountId === accountId
      && previous.actorId === actorId && previous.interactionId === interactionId
      ? previous
      : { accountId, campaignId: current.sessionCode, actorId, playerAction, interactionId, key: commandId() }
    directorPendingRequestRef.current = pending
    const access = roomAccess.current
    const belongsToCurrentSession = () => stateRef.current.sessionCode === pending.campaignId
      && accountScopeRef.current === pending.accountId && roomAccess.current === access && !access.revoked
    directorBusyRef.current = true
    setDirectorBusy(true)
    setDirectorError(null)
    try {
      const response = await fetchWithTimeout(`/api/campaigns/${encodeURIComponent(pending.campaignId)}/autonomy/advance`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Idempotency-Key': pending.key },
        body: JSON.stringify({
          idempotency_key: pending.key, player_action: pending.playerAction, actor_id: pending.actorId,
          ...(pending.interactionId ? { interaction_id: pending.interactionId } : {}),
        }),
      }, 25_000, 'Ответ ведущего задержался. Повторите просьбу: сохранённый шаг не выполнится второй раз.')
      const result = await response.json().catch(() => null) as { state?: GameState; state_version?: number; intent?: { type?: string }; error?: string; code?: string } | null
      if (!response.ok) throw new ApiRequestError(result?.error || 'Ведущий не смог продолжить приключение', response.status, result?.code)
      if (!result?.state) throw new Error('Сервер не вернул результат продолжения истории')
      if (directorPendingRequestRef.current === pending) directorPendingRequestRef.current = null
      if (belongsToCurrentSession()) applyRemote(result.state)
      return { ok: true }
    } catch (error) {
      if (!isTacticalCommandUnknown(error) && directorPendingRequestRef.current === pending) directorPendingRequestRef.current = null
      const message = error instanceof Error ? error.message : 'Ведущий временно недоступен'
      if (belongsToCurrentSession()) setDirectorError(message)
      return { ok: false, error: message }
    } finally {
      directorBusyRef.current = false
      setDirectorBusy(false)
    }
  }, [accountId, applyRemote, pendingRecoveryForCampaign])

  const updatePlayer = useCallback(async (playerId: string, patch: Partial<Player>) => {
    const current = stateRef.current
    const player = current.players.find((candidate) => candidate.id === playerId)
    if (!player) return
    const commands: CharacterBuildCommand[] = []
    const abilityScoreEntry = Object.entries(patch.abilityScoreIncreases ?? {})
      .find(([level, choices]) => JSON.stringify(player.abilityScoreIncreases?.[level] ?? null) !== JSON.stringify(choices))
    const featEntry = Object.entries(patch.levelFeats ?? {}).find(([level, feat]) => JSON.stringify(player.levelFeats?.[level] ?? null) !== JSON.stringify(feat))
    if (patch.subclass !== undefined || patch.classSkillProficiencies !== undefined || patch.selectedFeatureIds !== undefined || abilityScoreEntry || featEntry) {
      commands.push({
        command_type: 'SetCharacterChoices',
        actor_id: playerId,
        subclass: String(patch.subclass ?? player.subclass ?? ''),
        class_skill_proficiencies: patch.classSkillProficiencies ?? player.classSkillProficiencies ?? [],
        selected_feature_ids: patch.selectedFeatureIds ?? player.selectedFeatureIds ?? [],
        ...(abilityScoreEntry ? {
          ability_score_level: Number(abilityScoreEntry[0]),
          ability_score_increases: abilityScoreEntry[1],
        } : {}),
        ...(featEntry ? { ability_score_level: Number(featEntry[0]), ability_score_feat: { id: featEntry[1].id, choices: featEntry[1].choices } } : {}),
      })
    }
    for (const [key, spells] of Object.entries(patch.classSpells ?? {})) {
      if (!spells || key === player.characterClass || JSON.stringify(spells) === JSON.stringify(player.classSpells?.[key as keyof typeof patch.classSpells])) continue
      commands.push({ command_type: 'SetSpellSelections', actor_id: playerId, spell_class: key,
        known_spell_ids: spells.knownSpellIds, prepared_spell_ids: spells.preparedSpellIds })
    }
    if ((patch.knownSpellIds !== undefined || patch.preparedSpellIds !== undefined) && (!player.classLevels ||
      JSON.stringify([patch.knownSpellIds, patch.preparedSpellIds]) !== JSON.stringify([player.knownSpellIds, player.preparedSpellIds]))) {
      commands.push({
        command_type: 'SetSpellSelections',
        actor_id: playerId,
        known_spell_ids: patch.knownSpellIds ?? player.knownSpellIds ?? [],
        prepared_spell_ids: patch.preparedSpellIds ?? player.preparedSpellIds ?? [],
      })
    }
    if (commands.length) await executeCharacterBuild(commands)
    const mechanical = new Set<keyof Player>([
      'classLevels', 'classHistory', 'classFeatures', 'classSubclasses', 'classSpells',
      'subclassProgressionVersion', 'subclassSpellSwapLevel', 'bardSecrets', 'scribedSpellIds',
      'subclass', 'classSkillProficiencies', 'selectedFeatureIds', 'knownSpellIds', 'preparedSpellIds', 'abilityScoreIncreases', 'levelFeats',
      'role', 'characterClass', 'level', 'experience', 'hp', 'maxHp', 'armor', 'speed', 'proficiency', 'abilities', 'currency',
      'inventory', 'combatActions', 'combatSpells',
      'x', 'y',
      // Портрет ведёт сервер (свой портрет этапа В5 — маршрут custom-images):
      // черновик листа со старым портретом не должен его перекрывать.
      'portrait', 'portraitPosition', 'portraitCustom',
    ])
    const presentation = Object.fromEntries(
      Object.entries(patch).filter(([key]) => !mechanical.has(key as keyof Player)),
    ) as Partial<Player>
    if (Object.keys(presentation).length) {
      mutate((latest) => ({
        ...latest,
        players: latest.players.map((candidate) => candidate.id === playerId ? { ...candidate, ...presentation } : candidate),
      }))
    }
  }, [executeCharacterBuild, mutate])

  const updateWorld = useCallback((patch: { campaign?: string; partyName?: string; partyMemberIds?: string[]; scene?: Partial<GameState['scene']> }) => mutate((current) => {
    const partyMemberIds = patch.partyMemberIds?.length ? [...new Set(patch.partyMemberIds)] : current.partyMemberIds ?? current.players.map((player) => player.id)
    return {
      ...current,
      campaign: patch.campaign ?? current.campaign,
      partyName: patch.partyName ?? current.partyName,
      partyMemberIds,
      activePlayerId: partyMemberIds.includes(current.activePlayerId) ? current.activePlayerId : partyMemberIds[0] ?? current.activePlayerId,
      tacticalTurn: partyMemberIds.includes(current.activePlayerId) ? current.tacticalTurn : undefined,
      scene: { ...current.scene, ...patch.scene },
    }
  }), [mutate])

  useEffect(() => {
    const campaignId = state.sessionCode
    const actorId = state.activePlayerId
    if (!campaignId || !actorId || state.partyTable?.met === false) return
    let cancelled = false
    void transportFetch(`/api/campaigns/${encodeURIComponent(campaignId)}/dialogue`)
      .then(async response => response.ok ? await response.json() as {
        clarification?: ActionClarification | null
        actor_id?: string
        check?: (NonNullable<AiTurnResult['check']> & { action: string }) | null
      } : null)
      .then(saved => {
        if (cancelled || !saved || stateRef.current.sessionCode !== campaignId || busy.current) return
        if (saved.clarification) setPendingClarification(saved.clarification)
        if (saved.check) mutate(current => current.pendingCheck || current.pendingAction ? current : {
          ...current, pendingCheck: { ...saved.check!, playerId: saved.actor_id ?? actorId, status: 'ready' },
        })
      }).catch(() => {})
    return () => { cancelled = true }
  }, [state.sessionCode, state.activePlayerId, state.partyTable?.met, mutate])

  return {
    state,
    lastDialogueAnswer,
    pendingClarification,
    dialogueDraft,
    editPendingProposal,
    cancelDialogue,
    connectionState,
    tacticalBusy,
    tacticalError,
    pendingTacticalCommand,
    retryPendingTacticalCommand,
    merchantBusy,
    merchantError,
    directorBusy,
    directorError,
    combatVisualBatch,
    merchantView,
    merchantNarration,
    clearMerchantView,
    clearTacticalError,
    submitAction,
    confirmPendingAction,
    cancelPendingAction,
    rollPendingCheck,
    cancelPendingCheck,
    rollFreeDie,
    voteAgentInteraction,
    requestQuestDecision,
    questDecisionBusy,
    abstainAgentInteraction,
    rollAgentInteraction,
    continueAgentInteraction,
    selectPlayer,
    startCombat,
    attackNpc,
    campAction,
    startRest,
    spendHitPointDie,
    completeRest,
    movePlayer,
    actInOpenWorld, refreshFullRoom,
    attackEnemy,
    throwAreaItem,
    castSpell,
    useCombatAction,
    setSpellBonusPreference,
    setReactionPreference,
    changeWeapon,
    operateDoor,
    operateSceneObject,
    captiveAction,
    lootContainer,
    beastAction,
    resolveGuardEncounter,
    answerGuardInquiry,
    openTavernDiceRound,
    answerTavernDiceRound,
    leaveTavernDiceRound,
    orderTavernDrink,
    sendLetter,
    receiveNpcBlessing,
    proposeParley,
    settleParley,
    proposeCrownTrial,
    useLevelTransition,
    finishMapTurn,
    resolveHeroDeath,
    equipItem,
    useItem,
    scribeScroll,
    transferItem,
    chooseDialogueOption,
    proposeScenarioChoice,
    resolveNpcPromise,
    attuneItem,
    activateItem,
    importCharacter,
    rollCharacterAbilities,
    rollCharacterWealth,
    levelUpCharacter,
    applyPilotBuild,
    advanceRandomHero,
    switchCampaign,
    applyImageResponse: (campaignId: string, result: { state: GameState; version?: number }) => {
      // Снимок картинки, как и кадр SSE, ждёт ответа уже начатой команды.
      // Иначе запоздалая передача вещи может затереть более свежий рисунок.
      if (!sameCampaign(stateRef.current.sessionCode, campaignId)) return
      queueRoomSnapshot(result, campaignId)
      flushQueuedRooms()
    },
    loadMerchant,
    bargainWithMerchant,
    buyFromMerchant,
    barterWithMerchant,
    sellToMerchant,
    appraiseWithMerchant,
    purchaseMerchantService,
    assembleMerchant,
    assembleEncounter,
    moveMerchant,
    setMerchantAvailability,
    advanceAdventure,
    updatePlayer,
    updateWorld,
  }
}
