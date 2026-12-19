import type { AiHealth, BattleEvent, GameEvent, GameState, ReputationTier, SceneNpcProjection, SceneNpcStance } from './types'

/** Не выдаём резервное описание подтверждённых событий за работающего ИИ-ведущего. */
export function narratorAvailabilityMessage(health: AiHealth | null, selectedModel?: string) {
  if (!health) return null
  if (!health.configured) return 'ИИ-ведущий не настроен. Действия сохраняются, но новые разговоры и история ограничены.'
  const routes = [...new Set([selectedModel || health.model, ...(health.fallbackModels ?? [])].filter(Boolean))]
  const unavailable = routes.length > 0 && routes.every((model) => {
    const status = health.models?.find((entry) => entry.model === model)
    return status && status.state !== 'ready' && status.failures > 0 && Boolean(status.last_error_code)
  })
  return unavailable ? 'ИИ-ведущий временно недоступен. Действия сохраняются; вместо творческих ответов используется резервное описание.' : null
}

/** Подпись класса всегда показывает текущий серверный уровень, даже у старого листа. */
export function playerRoleLabel(player: { role: string; level: number; classLevels?: import('./types').Player['classLevels']; classHistory?: string[] }) {
  if (player.classLevels) {
    const labels: Record<string, string> = { barbarian: 'Варвар', bard: 'Бард', cleric: 'Жрец', druid: 'Друид',
      fighter: 'Воин', monk: 'Монах', paladin: 'Паладин', ranger: 'Следопыт', rogue: 'Плут', sorcerer: 'Чародей', warlock: 'Колдун', wizard: 'Волшебник' }
    const levels: Record<string, number | undefined> = player.classLevels
    const classes = [...new Set([...(player.classHistory ?? []), ...Object.keys(levels)])].filter(key => labels[key] && levels[key])
    if (classes.length > 1) return classes.map(key => labels[key] + ' ' + levels[key]).join(' / ') + ' · ур. ' + player.level
  }
  const role = String(player.role ?? '').replace(/\s*·?\s*ур(?:\.|овень)?\s*\d+\s*$/iu, '').trim()
  return `${role || 'Герой'} · ур. ${player.level}`
}

/**
 * Публичное следствие уже публичной ступени славы.
 *
 * Сырой score остаётся на сервере. Клиенту достаточно именованной ступени,
 * чтобы честно объяснить применяемую сервером таблицу без восстановления
 * скрытого числа репутации.
 */
const REPUTATION_IMPACT: Record<ReputationTier, { pricePercent: number; socialDcShift: number }> = {
  reviled: { pricePercent: 10, socialDcShift: 3 },
  distrusted: { pricePercent: 5, socialDcShift: 2 },
  unknown: { pricePercent: 0, socialDcShift: 0 },
  respected: { pricePercent: -5, socialDcShift: -1 },
  honoured: { pricePercent: -10, socialDcShift: -2 },
}

export function reputationImpactForTier(tier: ReputationTier) {
  return REPUTATION_IMPACT[tier]
}

export function factionDisplayName(id: string) {
  const words = String(id || '')
    .replace(/^faction:/u, '')
    .replace(/[-_:]+/gu, ' ')
    .trim()
  return words ? words[0].toLocaleUpperCase('ru-RU') + words.slice(1) : 'Неизвестная фракция'
}

const KNOWN_NPC_STANCES = new Set<SceneNpcStance>(['neutral', 'friendly', 'wary', 'hostile', 'panicked'])

export function visibleNpcStance(value: string): SceneNpcStance {
  return KNOWN_NPC_STANCES.has(value as SceneNpcStance) ? value as SceneNpcStance : 'neutral'
}

export function sceneNpcsAt(
  sceneNpcs: readonly SceneNpcProjection[],
  locationId: string,
  bounds: { columns: number; rows: number },
  occupiedIds: ReadonlySet<string>,
) {
  return sceneNpcs.filter((npc) => (
    npc.location_id === locationId
    && Number.isSafeInteger(npc.x) && Number.isSafeInteger(npc.y)
    && npc.x >= 0 && npc.x < bounds.columns && npc.y >= 0 && npc.y < bounds.rows
    && !occupiedIds.has(npc.id)
  ))
}

export function canonicalLocationKey(value: unknown) {
  return String(value ?? '').normalize('NFKC').replace(/\s+/gu, ' ').trim().slice(0, 180).toLocaleLowerCase('ru')
}

export function locationsMatch(left: unknown, right: unknown) {
  const leftObject = left && typeof left === 'object' ? left as { location_id?: unknown; location?: unknown } : null
  const rightObject = right && typeof right === 'object' ? right as { location_id?: unknown; location?: unknown } : null
  const leftId = String(leftObject?.location_id ?? '').trim()
  const rightId = String(rightObject?.location_id ?? '').trim()
  if (leftId && rightId) return leftId === rightId
  return canonicalLocationKey(leftObject?.location ?? left) === canonicalLocationKey(rightObject?.location ?? right)
}

/** Окно торговли привязано к живой, видимой фишке текущей сцены. */
export function merchantForSceneNpc(state: GameState, npcId: string) {
  if (state.mechanics?.combat?.active) return null
  const npc = state.scene_npcs?.find((candidate) => candidate.id === npcId)
  const locationId = String(state.scene.location_id ?? state.scene.map?.locationId
    ?? state.scene.location ?? state.scene.title).normalize('NFKC').replace(/\s+/gu, ' ').trim().slice(0, 180)
  if (!npc?.alive || npc.location_id !== locationId) return null
  if (!state.scene.cells.some((cell) => cell.revealed && cell.x === npc.x && cell.y === npc.y)) return null
  if (state.social?.npcs?.some((candidate) => candidate.id === npcId && candidate.available === false)) return null
  const merchant = state.merchants?.find((candidate) => candidate.id === npcId && candidate.available && candidate.can_trade !== false)
  if (!merchant) return null
  if ((merchant.location_id || canonicalLocationKey(merchant.location)) && !locationsMatch(merchant, state.scene)) return null
  return merchant
}

export function battleEventParticipantIds(event: BattleEvent): string[] {
  return [...new Set([
    event.actorId,
    event.targetId,
    ...(event.participantIds ?? []),
  ].filter((id): id is string => Boolean(id)))]
}

export type DamageHistoryEntry = {
  id: string
  actorId?: string
  sourceSpell?: { id?: string; name?: string }
  amount: number
  damageType?: string
  round?: number
  sceneTurn?: number
}

/** Только уже записанный party-visible урон; текущие ОЗ или скрытые параметры не выводятся. */
export function recentDamageForTarget(
  battleLog: readonly BattleEvent[],
  targetId: string,
  limit = 4,
): DamageHistoryEntry[] {
  return battleLog
    .filter((event) => event.targetId === targetId && Number(event.damage) > 0)
    .slice(-Math.max(0, limit))
    .reverse()
    .map((event) => ({
      id: event.id,
      // В строке спасброска actorId принадлежит тому, кто бросал. При уроне
      // от длящейся области это также может быть инициатор движения.
      ...(event.type === 'spell-save' || event.type === 'spell-damage'
        ? { sourceSpell: { id: event.spellId, name: event.spellName } }
        : event.actorId ? { actorId: event.actorId } : {}),
      amount: Number(event.damage),
      ...(event.damageType ? { damageType: event.damageType } : {}),
      ...(event.round != null ? { round: event.round } : {}),
      ...(event.sceneTurn != null ? { sceneTurn: event.sceneTurn } : {}),
    }))
}

const NPC_SUMMARY_TYPES = new Set<BattleEvent['type']>([
  'attack', 'area-attack', 'spell', 'spell-save', 'spell-damage',
  'healing', 'action', 'reaction', 'move', 'summon', 'summon-end',
])

/**
 * Возвращает последний непрерывный блок действий врагов после действия партии.
 * Источник — синхронизируемый battleLog, поэтому сводку видят не только в
 * браузере, который отправил команду и получил эфемерный `npc_turns`.
 */
export function latestNpcTurnEvents(battleLog: readonly BattleEvent[], limit = 6): BattleEvent[] {
  const collected: BattleEvent[] = []
  let foundEnemy = false
  for (let index = battleLog.length - 1; index >= 0; index -= 1) {
    const event = battleLog[index]
    if (event.actorKind === 'player' || event.actorKind === 'summon') break
    if (event.type === 'combat-start' || event.type === 'combat-end' || event.type === 'encounter-ended') break
    if (event.actorKind !== 'enemy' || !NPC_SUMMARY_TYPES.has(event.type)) continue
    foundEnemy = true
    collected.push(event)
    if (collected.length >= Math.max(0, limit)) break
  }
  return foundEnemy ? collected.reverse() : []
}

export type LevelSnapshot = { id: string; level: number; character: string; characterSetupStage?: 'leveling' }
export type ConfirmedLevelUp = { playerId: string; character: string; level: number }

/**
 * Находит только подтверждённый рост: либо новый уровень уже появился в
 * server state, либо тот же уровень одновременно объявлен party-visible
 * `CharacterLeveledUp`. Начальная загрузка не считается переходом.
 */
export function confirmedLevelUps(
  previousLevels: Readonly<Record<string, number>>,
  players: readonly LevelSnapshot[],
  events: readonly GameEvent[],
): ConfirmedLevelUp[] {
  const eventLevels = new Map<string, number>()
  const characterCreationActors = new Set<string>()
  for (const event of events) {
    if (event.event_type !== 'CharacterLeveledUp' || !event.actor_id) continue
    // Поэтапное создание уже ведётся в листе героя; праздничная плашка поверх
    // мастера перехватывала следующий выбор и превращала его в тупик.
    if (event.payload?.progression_source === 'character_creation') {
      characterCreationActors.add(event.actor_id)
      continue
    }
    const level = Number(event.payload?.level_after)
    if (Number.isSafeInteger(level) && level > 0) eventLevels.set(event.actor_id, level)
  }

  return players.flatMap((player) => {
    if (player.characterSetupStage === 'leveling' || characterCreationActors.has(player.id)) return []
    const previous = previousLevels[player.id]
    const transitionConfirmed = Number.isSafeInteger(previous) && player.level > previous
    const eventConfirmed = eventLevels.get(player.id) === player.level
    return transitionConfirmed || eventConfirmed
      ? [{ playerId: player.id, character: player.character, level: player.level }]
      : []
  })
}

export function levelUpSeenKey(sessionCode: string, playerId: string, level: number) {
  return `skazanie-level-up-seen-v1:${encodeURIComponent(sessionCode)}:${encodeURIComponent(playerId)}:${level}`
}
