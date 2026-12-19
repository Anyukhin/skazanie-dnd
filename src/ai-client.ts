import type { AiHealth, AiTurnResult, CatalogPolicy, CharacterCreationCatalog, DiceRollEvent, GameState, PendingCheck, PlayerRequestKind, RollResult, RulesetProfileDescriptor } from './types'

const MEMORY_TRANSPORT_HEADER = 'X-Memory-Transport'
export const MEMORY_TRANSPORT_VERSION = 'v2'

export function memoryTransportRequestInit(init: RequestInit = {}): RequestInit {
  const headers = new Headers(init.headers)
  headers.set(MEMORY_TRANSPORT_HEADER, MEMORY_TRANSPORT_VERSION)
  return { ...init, headers }
}

type SharedDiceRollResponse = {
  roll: DiceRollEvent
  version: number
  state: GameState
}

export class RequestTimeoutError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'RequestTimeoutError'
  }
}

export class ApiRequestError extends Error {
  readonly status: number
  readonly code?: string

  constructor(message: string, status: number, code?: string) {
    super(message)
    this.name = 'ApiRequestError'
    this.status = status
    this.code = code
  }
}

export function isStateVersionConflictError(error: unknown): error is ApiRequestError {
  return error instanceof ApiRequestError && error.code === 'STATE_VERSION_CONFLICT'
}

/**
 * Ответ хода пришёл с кодом 200, но без полей, которые клиент обязан прочесть.
 * HTTP-статуса у ошибки нет намеренно: для `isTacticalCommandUnknown` это
 * неизвестный исход, как оборванный JSON, — запись восстановления (REC-01)
 * остаётся, и повтор той же заявки уйдёт с прежним ключом.
 */
export class MalformedTurnResultError extends Error {
  constructor(message = 'Сервер вернул неполный ответ на ход. Повторите то же действие: если ход уже записан, сервер вернёт его, а не выполнит второй раз.') {
    super(message)
    this.name = 'MalformedTurnResultError'
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

const optionalRecord = (value: unknown) => value == null || isRecord(value)
const optionalArray = (value: unknown) => value == null || Array.isArray(value)
const optionalRecords = (value: unknown) => value == null || (Array.isArray(value) && value.every(isRecord))

/**
 * Аудит PR #131, UI-08/REC-03: проверка результата `/api/narrate` до того, как
 * хук начнёт его читать. Раньше ответ приводился к типу без проверки, и `{}`
 * ронял `finishTurn` на `effects.roll` уже после ответа — ход оставался
 * «в работе», и следующее действие не отправлялось.
 *
 * Проверяются ровно те поля, которые клиент читает без условий. Ход без
 * карточки и манёвра завершается `finishTurn`: ему нужны текст и `effects`.
 * Карточка проверки и манёвр читают только себя. Исправный ответ возвращается
 * тем же объектом, без копий и подстановок.
 */
export function decodeTurnResult(value: unknown): AiTurnResult {
  if (!isRecord(value)) throw new MalformedTurnResultError()
  const { narration, effects, check, action_proposal: proposal, authoritative_state: authoritative } = value
  if (narration != null && typeof narration !== 'string') throw new MalformedTurnResultError()
  if (!optionalRecord(check) || !optionalRecord(proposal) || !optionalRecord(value.clarification)) throw new MalformedTurnResultError()
  if (!optionalArray(value.mechanics)) throw new MalformedTurnResultError()
  if (authoritative != null && (!isRecord(authoritative) || !Array.isArray(authoritative.players))) throw new MalformedTurnResultError()
  if (effects != null && (!isRecord(effects) || !optionalRecords(effects.grantItems) || !optionalRecord(effects.roll))) {
    throw new MalformedTurnResultError()
  }
  const finishesTurn = !check && !proposal
  if (finishesTurn && (typeof narration !== 'string' || !isRecord(effects))) throw new MalformedTurnResultError()
  return value as unknown as AiTurnResult
}

export async function fetchWithTimeout(
  input: RequestInfo | URL,
  init: RequestInit = {},
  timeoutMs = 15_000,
  timeoutMessage = 'Сервер слишком долго не отвечает.',
): Promise<Response> {
  const controller = new AbortController()
  const externalSignal = init.signal
  let timedOut = false
  const relayAbort = () => controller.abort(externalSignal?.reason)
  if (externalSignal?.aborted) relayAbort()
  else externalSignal?.addEventListener('abort', relayAbort, { once: true })
  const timeout = globalThis.setTimeout(() => {
    timedOut = true
    controller.abort()
  }, Math.max(1, timeoutMs))
  try {
    return await fetch(input, memoryTransportRequestInit({ ...init, signal: controller.signal }))
  } catch (error) {
    if (timedOut) throw new RequestTimeoutError(timeoutMessage)
    throw error
  } finally {
    globalThis.clearTimeout(timeout)
    externalSignal?.removeEventListener('abort', relayAbort)
  }
}

export async function getAiHealth(): Promise<AiHealth> {
  const response = await fetchWithTimeout('/api/health', {}, 10_000, 'Сервер рассказчика не ответил вовремя')
  if (!response.ok) throw new Error('Сервер рассказчика недоступен')
  return response.json() as Promise<AiHealth>
}

function hasCatalogPolicy(body: CharacterCreationCatalog, id: CatalogPolicy['id']): boolean {
  const policy = body.catalog_policy
  if (policy?.id !== id || !isRecord(policy.class_spell_ids)) return false
  if (!Array.isArray(body.phb?.feats) || !body.phb.feats.length) return false
  const ids = (list: unknown) => Array.isArray(list) && list.every(entry => typeof entry === 'string' && entry.trim())
  const required = [policy.spell_ids, policy.subclass_ids, policy.feature_ids, policy.class_action_ids]
  // У отдельного класса может не быть магии, у всего набора книг — есть.
  const classSpells = Object.values(policy.class_spell_ids)
  return required.every(list => ids(list) && list.length > 0)
    && classSpells.every(ids) && classSpells.some(list => list.length > 0)
}

export async function getCharacterCreationCatalog(
  rulesetId: RulesetProfileDescriptor['id'],
  catalogPolicyId?: CatalogPolicy['id'],
  signal?: AbortSignal,
): Promise<CharacterCreationCatalog> {
  if (catalogPolicyId !== undefined && (rulesetId !== 'dnd_5e_2014' || catalogPolicyId !== 'phb-2014-core-v1')) {
    throw new Error('Этот набор книг недоступен для текущей редакции.')
  }
  const query = catalogPolicyId ? '?catalog_policy_id=' + encodeURIComponent(catalogPolicyId) : ''
  const response = await fetchWithTimeout(
    `/api/rulesets/${encodeURIComponent(rulesetId)}/character-creation${query}`,
    { signal },
    10_000,
    'Сервер не отдал каталог создания героя вовремя',
  )
  const body = await response.json().catch(() => null) as (CharacterCreationCatalog & { error?: string }) | null
  if (!response.ok || body?.ruleset_id !== rulesetId) throw new Error(body?.error || 'Каталог создания героя недоступен')
  if (catalogPolicyId ? !hasCatalogPolicy(body, catalogPolicyId) : body.catalog_policy !== undefined) {
    throw new Error('Набор книг в каталоге не соответствует кампании. Повторите загрузку.')
  }
  return body
}

export function newIdempotencyKey() {
  if (!globalThis.crypto?.randomUUID) throw new Error('Браузер не поддерживает безопасные ключи запросов')
  return globalThis.crypto.randomUUID()
}

export interface NarrateOptions {
  requestKind?: PlayerRequestKind
  clarificationId?: string
  supersedesCheckId?: string
  supersedesProposalId?: string
  questionCheckId?: string
  questionProposalId?: string
  confirmedProposalId?: string
  npcId?: string
  /** Реплика из окна разговора с `npcId` — только речь собеседнику (`npc_dialogue`). */
  npcDialogue?: boolean
  /**
   * Режим броска, записанный при первой попытке. Повтор после неизвестного
   * исхода отправляет его как был, а не по текущей настройке (аудит PR #131,
   * REC-01). Без значения режим читается из настройки автоброска.
   */
  manualRoll?: boolean
  onNarrationPreview?: (preview: NarrationPreview) => void
}

export type NarrationPreviewPhase = 'start' | 'streaming' | 'complete' | 'replaced' | 'aborted'

export interface NarrationPreview {
  messageId: string
  text: string
  phase: NarrationPreviewPhase
  replayed?: boolean
}

type NarrationPreviewListener = (preview: NarrationPreview) => void
const narrationPreviewListeners = new Map<string, Set<NarrationPreviewListener>>()

function narrationPreviewCampaignId(value: string) {
  return String(value || '').toUpperCase()
}

export function subscribeNarrationPreview(campaignId: string, listener: NarrationPreviewListener) {
  const key = narrationPreviewCampaignId(campaignId)
  const listeners = narrationPreviewListeners.get(key) ?? new Set()
  listeners.add(listener)
  narrationPreviewListeners.set(key, listeners)
  return () => {
    listeners.delete(listener)
    if (!listeners.size) narrationPreviewListeners.delete(key)
  }
}

export function publishNarrationPreview(campaignId: string, preview: NarrationPreview) {
  for (const listener of narrationPreviewListeners.get(narrationPreviewCampaignId(campaignId)) ?? []) {
    listener(preview)
  }
}

/**
 * Единый ключ настройки автоброска. Значение читается в момент запроса:
 * сервер по нему решает, бросать d20 самому или предложить бросок игроку.
 */
export const AUTO_ROLL_STORAGE_KEY = 'skazanie-auto-attack-roll'
export function autoRollEnabled() {
  try { return window.localStorage.getItem(AUTO_ROLL_STORAGE_KEY) === 'true' } catch { return false }
}

async function expectedNarrationMessageId(idempotencyKey: string): Promise<string | null> {
  if (!globalThis.crypto?.subtle) return null
  const digest = await globalThis.crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(idempotencyKey),
  )
  const hex = [...new Uint8Array(digest)]
    .map((value) => value.toString(16).padStart(2, '0'))
    .join('')
  return `narration-${hex.slice(0, 20)}`
}

export async function narrateWithAgent(
  state: GameState,
  action: string,
  _player: string,
  roll?: RollResult,
  idempotencyKey: string = newIdempotencyKey(),
  actorId?: string,
  options: NarrateOptions = {},
): Promise<AiTurnResult> {
  const previewState: { current: NarrationPreview | null } = { current: null }
  const expectedMessageId = options.onNarrationPreview
    ? await expectedNarrationMessageId(idempotencyKey)
    : null
  const unsubscribe = options.onNarrationPreview && expectedMessageId
    ? subscribeNarrationPreview(state.sessionCode, (preview) => {
        if (preview.messageId !== expectedMessageId) return
        previewState.current = preview
        options.onNarrationPreview?.(preview)
      })
    : () => {}
  try {
    const response = await fetchWithTimeout('/api/narrate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action,
        campaign_id: state.sessionCode,
        idempotency_key: idempotencyKey,
        ...(actorId ? { actor_id: actorId } : {}),
        ...(options.npcId ? { npc_id: options.npcId } : {}),
        ...(options.npcId && options.npcDialogue ? { npc_dialogue: true } : {}),
        ...(options.requestKind && options.requestKind !== 'action'
          ? { request_kind: options.requestKind }
          : roll || options.confirmedProposalId || options.clarificationId || options.supersedesCheckId || options.supersedesProposalId || options.npcId ? { request_kind: 'action' } : {}),
        ...(options.clarificationId ? { clarification_id: options.clarificationId } : {}),
        ...(options.supersedesCheckId ? { supersedes_check_id: options.supersedesCheckId } : {}),
        ...(options.supersedesProposalId ? { supersedes_proposal_id: options.supersedesProposalId } : {}),
        ...(options.questionCheckId ? { question_check_id: options.questionCheckId } : {}),
        ...(options.questionProposalId ? { question_proposal_id: options.questionProposalId } : {}),
        ...(options.confirmedProposalId ? { confirmed_proposal_id: options.confirmedProposalId } : {}),
        ...(roll?.roll_id ? { roll: { roll_id: roll.roll_id } } : {}),
        // Ручной режим: сервер не бросает d20 за игрока, а возвращает карточку
        // проверки; ход завершится повторным запросом с roll_id.
        ...((options.manualRoll ?? !autoRollEnabled()) ? { manual_roll: true } : {}),
      }),
    }, 48_000, 'Рассказчик не ответил вовремя. Попробуйте обновить состояние кампании.')
    if (!response.ok) {
      const details = await response.json().catch(() => ({})) as { error?: string; code?: string }
      throw new ApiRequestError(details.error || `Ошибка рассказчика: ${response.status}`, response.status, details.code)
    }
    const result = decodeTurnResult(await response.json())
    if (options.onNarrationPreview && expectedMessageId
      && result.narration_message_id === expectedMessageId) {
      const finalText = String(result.narration ?? '')
      const phase: NarrationPreviewPhase = previewState.current?.text
        && !finalText.startsWith(previewState.current.text)
        ? 'replaced'
        : 'complete'
      const finalPreview: NarrationPreview = {
        messageId: expectedMessageId,
        text: finalText,
        phase,
        replayed: Boolean(result.idempotent_replay),
      }
      if (previewState.current?.phase !== phase || previewState.current?.text !== finalText
        || Boolean(previewState.current?.replayed) !== Boolean(finalPreview.replayed)) {
        options.onNarrationPreview(finalPreview)
      }
    }
    return result
  } finally {
    unsubscribe()
  }
}

export async function rollDice(check: Pick<PendingCheck, 'check_id' | 'playerId'>, campaignId: string): Promise<RollResult> {
  // Аудит PR #131, SEC-01: механическая кость выдаётся только под карточку
  // проверки. Без `check_id` сервер ответит отказом, поэтому запрос не уходит
  // вовсе; подпись, модификатор и СЛ сервер берёт из карточки, а не отсюда.
  if (!check.check_id) throw new Error('Карточка проверки устарела. Объявите действие заново.')
  const response = await fetch('/api/roll', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ checkId: check.check_id, playerId: check.playerId, campaignId }),
  })
  if (!response.ok) {
    const details = await response.json().catch(() => ({})) as { error?: string; code?: string }
    throw new ApiRequestError(details.error || 'Кость укатилась со стола', response.status, details.code)
  }
  return response.json() as Promise<RollResult>
}

export async function rollSharedDie(sessionCode: string, playerId: string, sides = 20): Promise<SharedDiceRollResponse> {
  const response = await fetch(`/api/rooms/${encodeURIComponent(sessionCode)}/dice`, memoryTransportRequestInit({
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ playerId, sides }),
  }))
  if (!response.ok) {
    const details = await response.json().catch(() => ({})) as { error?: string; code?: string }
    throw new ApiRequestError(details.error || 'Кость укатилась со стола', response.status, details.code)
  }
  return response.json() as Promise<SharedDiceRollResponse>
}

export async function generateItemImage(prompt: string, landscape = false): Promise<{ url: string; model: string; cost?: number }> {
  const response = await fetch('/api/items/generate-image', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ prompt, aspectRatio: landscape ? '16:9' : '1:1' }),
  })
  if (!response.ok) {
    const details = await response.json().catch(() => ({})) as { error?: string }
    throw new Error(details.error || 'Не удалось создать изображение предмета')
  }
  return response.json() as Promise<{ url: string; model: string; cost?: number }>
}
