/**
 * Чистые правила клиентской сессии: без React, сети и хранилищ.
 *
 * Вынесены из `src/useGameSession.ts`, чтобы проверяться напрямую
 * (`test/game-session-state.test.mjs`), а не через транспиляцию хука. Самое
 * рискованное здесь — слияние авторитетного состояния с локальным: ошибка в
 * нём молча откатывает экран к устаревшему снимку.
 */

const clock = () => new Intl.DateTimeFormat('ru', { hour: '2-digit', minute: '2-digit' }).format(new Date())

/**
 * Двухфазная ли это команда — та, у которой первая фаза возвращает карточку
 * броска, а не результат.
 *
 * Список закрыт и обязан совпадать с серверным (`server/game-orchestrator.mjs`:
 * `parleyCheckCard`, `guardEscapeCheckCard`, `tavernDiceCheckCard`,
 * `beastTamingCheckCard`, `shrinePrayerCheckCard`). Отдельная
 * функция здесь стоит вместо трёх сравнений по месту потому, что забыть одно из
 * них уже удалось: карточка приходит с сервера, клиент её не показывает, и ход
 * зависает без единой ошибки в консоли.
 *
 * `OperateSceneObject` двухфазна **не целиком**, а ровно одним глаголом: кость
 * бросает только молитва. Осмотр, взлом и поджог решаются серверным броском в
 * тот же запрос, и просить у них карточку значило бы вешать ход на кубик,
 * которого сервер не объявит.
 */
export function twoPhaseCheckCommandFor(command) {
  if (command.command_type === 'ResolveGuardEncounter' && (command.resolution === 'explain' || (command.case_key && command.resolution !== 'escape'))) return null
  switch (command.command_type) {
    case 'ProposeParley':
    case 'ResolveGuardEncounter':
    case 'AnswerTavernDiceRound':
    case 'CalmBeast':
      return command
    case 'OperateSceneObject':
      return command.intent === 'pray' ? command : null
    default:
      return null
  }
}

export const NARRATION_PREVIEW_TEXT_MAX_BYTES = 12 * 1024
export const NARRATION_PREVIEW_EVENT_MAX_BYTES = 16 * 1024
const NARRATION_PREVIEW_PHASES = new Set(['start', 'streaming', 'complete', 'replaced', 'aborted'])

/** Кадр `narration` живого потока. Бросает на битом JSON — как и прежде. */
export function parseNarrationPreview(value) {
  if (new TextEncoder().encode(value).byteLength > NARRATION_PREVIEW_EVENT_MAX_BYTES) return null
  const payload = JSON.parse(value)
  const messageId = typeof payload.message_id === 'string' ? payload.message_id : ''
  const text = typeof payload.text === 'string' ? payload.text : ''
  const phase = typeof payload.phase === 'string' ? payload.phase : null
  if (!/^[A-Za-z0-9._:-]{1,120}$/u.test(messageId) || !phase || !NARRATION_PREVIEW_PHASES.has(phase)) return null
  if (new TextEncoder().encode(text).byteLength > NARRATION_PREVIEW_TEXT_MAX_BYTES) return null
  return {
    messageId,
    text,
    phase,
    replayed: payload.replayed === true,
  }
}

/**
 * Предложение действия, которое переживает пришедший снимок: только той же
 * кампании и только если оно ещё отправляется или предложено ровно для этой
 * версии состояния.
 */
export function pendingActionForSnapshot(current, incoming) {
  const pending = current.sessionCode === incoming.sessionCode ? current.pendingAction : null
  return pending?.status === 'submitting' || pending?.proposal.state_version === incoming.state_version ? pending : null
}

/** Счётчик версии комнаты только растёт; мусор и отрицательные значения его не двигают. */
export function latestRoomVersion(current, candidate) {
  const version = Number(candidate)
  return Number.isSafeInteger(version) && version >= 0 ? Math.max(current, version) : current
}

/** Выдачу боевых карточек определяет сама комната ещё до загрузки справочника. */
export function usesServerCatalog(state) {
  return state.ruleset_id === 'dnd_5e_2014' && state.catalog_policy_id != null
}

// В другую комнату или редакцию переводит полный снимок при переключении.
// Повтор уже принятой команды может прийти позже нового снимка с сервера.
function staleProjectionResponse(current, incoming, resultVersion) {
  // Поздний повтор не должен вернуть личное свидетельство из прежней
  // проекции, в том числе в комнатах без каталога PHB.
  const catalog = usesServerCatalog(current) || usesServerCatalog(incoming)
  if (!catalog && !current.dialogue_evidence && !incoming.dialogue_evidence &&
      !current.worldResidentPauses && !incoming.worldResidentPauses) return false
  const version = incoming.state_version ?? resultVersion
  if (Number.isSafeInteger(version) && version < current.state_version) return true
  if (incoming.sessionCode != null && incoming.sessionCode !== current.sessionCode) return true
  if (!catalog) return false
  return (incoming.ruleset_id != null && incoming.ruleset_id !== current.ruleset_id)
    || (incoming.ruleset_version != null && current.ruleset_version != null && incoming.ruleset_version !== current.ruleset_version)
    || (Object.hasOwn(incoming, 'catalog_policy_id') && incoming.catalog_policy_id !== current.catalog_policy_id)
}

/** Идёт ли бой с очередью инициативы. Бой без очереди — ещё не бой. */
export function combatTurnActive(state) {
  const combat = state.mechanics?.combat
  return Boolean(combat?.active && combat.initiative?.length)
}

/** Номер текущего хода в очереди инициативы; мусор — начало очереди. */
export function activeInitiativeIndex(combat) {
  return Math.max(0, Number(combat?.active_index) || 0)
}

/**
 * Участники, которым сервер разрешил действовать в текущей фазе. В групповой
 * инициативе это несколько героев, а после завершения одного участника список
 * приходит уже без него. Старые ответы без состава фазы остаются совместимы и
 * показывают только указатель очереди.
 */
export function currentTurnActorIds(state) {
  const combat = state.mechanics?.combat
  if (!combat?.active || !combat.initiative?.length) return state.activePlayerId ? [state.activePlayerId] : []
  const initiativeIds = new Set(combat.initiative.map((entry) => String(entry?.actor_id ?? '')).filter(Boolean))
  const projected = state.turn_phase_actor_ids
  if (Array.isArray(projected) && projected.length) {
    const ids = projected.map(String).filter((id) => initiativeIds.has(id))
    if (ids.length) return ids
  }
  const current = combat.initiative[activeInitiativeIndex(combat)]?.actor_id
  return current == null ? [] : [String(current)]
}

/**
 * Чей ход: участник инициативы в бою, иначе выбранный герой. Единственное
 * место этого правила на клиенте — его читают хук сессии и стол.
 */
export function currentTurnActorId(state) {
  return currentTurnActorIds(state)[0] ?? state.activePlayerId
}

function activePlayerIdForRemote(current, next) {
  const previous = String(current.activePlayerId ?? '')
  const actorIds = currentTurnActorIds(next)
  return actorIds.includes(previous) && next.players?.some((player) => String(player.id) === previous)
    ? previous
    : currentTurnActorId(next)
}

/**
 * Ответ тактической команды поверх локального состояния. Сервер присылает
 * игроков без части представления (портрет, его кадр) — они берутся из
 * локальной копии; реплика повествования добавляется один раз.
 */
export function mergeTacticalCommandState(current, authoritative, result, requestId) {
  if (staleProjectionResponse(current, authoritative, result.state_version)) return current
  // В ответе команды online берётся из журнала. Только снимок комнаты
  // с presence сообщает о подключениях, в том числе о выходе спутника.
  const keepOnline = current.sessionCode && current.sessionCode === authoritative.sessionCode && !authoritative.presence
  const currentPlayers = new Map(current.players.map((player) => [player.id, player]))
  const players = (authoritative.players?.length ? authoritative.players : current.players).map((player) => {
    const fallback = currentPlayers.get(player.id)
    return fallback ? {
      ...fallback,
      ...player,
      ...(keepOnline && typeof fallback.online === 'boolean' ? { online: fallback.online } : {}),
      abilities: { ...fallback.abilities, ...player.abilities },
      currency: { ...fallback.currency, ...player.currency },
      inventory: player.inventory ?? fallback.inventory,
      portrait: player.portrait || fallback.portrait,
      portraitPosition: player.portraitPosition || fallback.portraitPosition,
      // Флаг своего портрета идёт вместе с самим портретом: иначе после
      // «Вернуть прежнюю» спрайт отряда рисовался бы целым кадром.
      portraitCustom: player.portrait ? player.portraitCustom : fallback.portraitCustom,
    } : player
  })
  const messages = authoritative.messages ?? current.messages
  const narrationId = result.narration_message_id || `${result.turn_id || requestId}-tactical-narration`
  const withNarration = result.narration?.trim() && !messages.some((message) => message.id === narrationId)
    ? [...messages, {
      id: narrationId,
      speaker: result.narration_speaker ?? 'system',
      author: result.narration_author ?? (result.narration_speaker === 'narrator' ? 'Рассказчик' : 'Система боя'),
      timestamp: clock(),
      text: result.narration.trim(),
      turnConsumed: false,
    }]
    : messages
  const next = {
    ...current,
    ...authoritative,
    // Вне обзора сервер опускает эти поля целиком.
    worldBystander: authoritative.worldBystander,
    worldResidents: authoritative.worldResidents,
    worldResidentPauses: authoritative.worldResidentPauses,
    worldUnavailableResidents: authoritative.worldUnavailableResidents,
    worldScorches: authoritative.worldScorches,
    memoryChoices: authoritative.memoryChoices,
    scene_dialogues: authoritative.scene_dialogues,
    dialogue_evidence: authoritative.dialogue_evidence,
    engine_mode: authoritative.engine_mode ?? current.engine_mode,
    turn_clock: authoritative.turn_clock ?? null,
    turn_phase_actor_ids: authoritative.turn_phase_actor_ids,
    players,
    enemies: authoritative.enemies ?? current.enemies,
    actors: authoritative.actors ?? current.actors,
    merchants: authoritative.merchants ?? current.merchants,
    messages: withNarration,
    pendingCheck: authoritative.pendingCheck ?? null,
    agentInteraction: authoritative.agentInteraction ?? null,
    guard_inquiry: authoritative.guard_inquiry ?? null,
    guard_case: authoritative.guard_case ?? null,
    awaiting_departure: authoritative.awaiting_departure,
    citadel_access: authoritative.citadel_access,
    city_jobs: authoritative.city_jobs,
    road_events: authoritative.road_events,
    stormberg_errands: authoritative.stormberg_errands,
    isNarrating: false,
  }
  return { ...next, activePlayerId: activePlayerIdForRemote(current, next) }
}

/**
 * Ответ `/api/narrate` поверх локального состояния. Берётся не всё: позиции —
 * только после перемещения или смены сцены, инвентарь — только после выдачи
 * предмета, сцена целиком — только после событий, которые её меняют.
 */
export function mergeAuthoritativeState(current, result) {
  const authoritative = result?.authoritative_state
  if (!authoritative || staleProjectionResponse(current, authoritative, result.state_version)) return current
  const strict = usesServerCatalog(current)
  const room = strict ? { ...current, ...authoritative } : authoritative
  const eventTypes = new Set((result.mechanics ?? []).map((event) => event.event_type))
  const byId = new Map(authoritative.players.map((player) => [player.id, player]))
  const players = current.players.map((player) => {
    const server = byId.get(player.id)
    if (!server) return player
    return {
      ...player,
      hp: server.hp,
      // Пропуск поля в частичном ответе сохраняет прежний выбор. Пустой
      // массив означает, что сервер отозвал все карточки этого вида.
      ...(strict && Object.hasOwn(server, 'combatActions') ? { combatActions: server.combatActions } : {}),
      ...(strict && Object.hasOwn(server, 'combatSpells') ? { combatSpells: server.combatSpells } : {}),
      ...(eventTypes.has('ItemGranted') ? { inventory: server.inventory } : {}),
      ...(eventTypes.has('ActorMoved') || eventTypes.has('SceneAdvanced') || eventTypes.has('MapLevelChanged') ? { x: server.x, y: server.y } : {}),
    }
  })
  // Смена этажа меняет карту, партию и предметы разом — сцену берём целиком.
  const sceneChanged = ['SceneAdvanced', 'AreaRevealed', 'ObjectiveUpdated', 'EntitySpawned', 'MapLevelChanged'].some((type) => eventTypes.has(type))
  return {
    ...current,
    players,
    enemies: authoritative.enemies ?? current.enemies,
    merchants: authoritative.merchants ?? current.merchants,
    mechanics: room.mechanics,
    worldBystander: authoritative.worldBystander,
    worldResidents: authoritative.worldResidents,
    worldResidentPauses: authoritative.worldResidentPauses,
    worldUnavailableResidents: authoritative.worldUnavailableResidents,
    worldScorches: authoritative.worldScorches,
    turn_clock: authoritative.turn_clock ?? null,
    turn_phase_actor_ids: authoritative.turn_phase_actor_ids,
    messages: authoritative.messages ?? current.messages,
    // Голосование и разговор меняются на той же карте. Ответ заявки уже
    // увеличил версию комнаты, и кадр потока той же версии заменой не станет.
    agentInteraction: authoritative.agentInteraction ?? null,
    guard_inquiry: authoritative.guard_inquiry ?? null,
    guard_case: authoritative.guard_case ?? null,
    awaiting_departure: authoritative.awaiting_departure,
    citadel_access: authoritative.citadel_access,
    city_jobs: authoritative.city_jobs,
    road_events: authoritative.road_events,
    stormberg_errands: authoritative.stormberg_errands,
    memoryChoices: authoritative.memoryChoices,
    social: authoritative.social,
    scene_npcs: authoritative.scene_npcs,
    law: authoritative.law,
    scene_dialogues: authoritative.scene_dialogues,
    dialogue_evidence: authoritative.dialogue_evidence,
    engine_mode: authoritative.engine_mode ?? result.engine_mode ?? current.engine_mode,
    state_version: authoritative.state_version ?? result.state_version ?? (strict ? current.state_version : undefined),
    ruleset_id: room.ruleset_id,
    ruleset_version: room.ruleset_version,
    enabled_rule_packs: room.enabled_rule_packs,
    enabled_house_rules: room.enabled_house_rules,
    ruleset_locked_at: room.ruleset_locked_at,
    ...(sceneChanged ? {
      scene: authoritative.scene,
      adventure: authoritative.adventure,
      worldMap: authoritative.worldMap,
      entities: authoritative.entities,
      activePlayerId: authoritative.activePlayerId ?? current.activePlayerId,
      tacticalTurn: authoritative.tacticalTurn,
      mapFeedback: authoritative.mapFeedback ?? [],
    } : {}),
    ...(eventTypes.has('RulingRecorded') ? { rulings: authoritative.rulings } : {}),
  }
}
