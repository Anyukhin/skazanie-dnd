import { places } from '../tools/open-world/world'
import type {Bank, HaulBank} from '../tools/open-world/ferry-trip'
import type { CityJobAction, GameState, Player } from './types'
import type { ActorModelInput } from './actor-models'
import { publicShapeModelKey } from './astohan-actor-figures'
import { guardInquiryFor, personalCase } from './guard-inquiry'

export const worldChannel = 'skazanie:stormberg'
const region = new Map(places.map(place => [place.id, place]))
type Point = { x: number; z: number; jump?:true; floor?:1 }
export type StreetWeapon = {
  key: string
  name: string
  armed: boolean
  itemId?: string
  attackMode?: 'ranged' | 'melee' | 'two-handed'
  attackAbility?: 'str' | 'dex'
}

export type WorldAction =
  | { type:'residentAttack'; seq:number; residentId:string; weapon:StreetWeapon }
  | { type:'chest'; seq:number; containerId:string }
  | { type:'residentPocket'; seq:number; residentId:string }
  | { type:'residentEffect'; seq:number; residentId:string; choiceId:string }
  | { type:'residentCast'; seq:number; residentId:string; spellId:string; slotLevel:number; spellOption?:string; memory?:import('./types').MemoryEdit }
  | { type:'turn'; seq:number; action:'start'|'end'|'stop' }
  | { type:'road'; seq:number; roadId:string; roadAction:string }
  | { type:'job'; seq:number; jobId:string; jobAction:CityJobAction }
  | { type:'ferry'; from:Bank|HaulBank; seq:number }
  | { type:'water'; seq:number }
  | { type:'entry'; seq:number; residentId:string; reason:'map'|'duty'|'leave' }
  | { type: 'errand'; seq: number; errandId: string; residentId: string; choiceId: string }
  | { type: 'move'; seq: number; path: Point[] }
  | { type: 'shop'; seq: number; npcId: string }

export type WorldVenue = 'prison' | 'court' | 'inquiry'
export const venueNames: Record<WorldVenue, string> = {
  prison: 'Городская тюрьма', court: 'Городской суд', inquiry: 'Штормберг · Опрос стражи',
}

// Дело до отъезда разыгрывается в столице. Старые сохранения без места
// заключения сохраняют прежнюю сцену, даже если карта имеет тот же ID.
export function worldJustice(state: GameState, player: Player) {
  if (state.scene.location_id !== 'astohan-stormberg' || (state.scene.level?.index ?? 0) !== 0
    || state.awaiting_departure?.includes(player.id) || player.characterSetupRequired
    || state.mechanics?.combat?.active || state.law?.encounter || state.pendingAction) return
  const trial = state.mechanics?.crown_trial
  if (trial?.venue && trial.survivors.includes(player.id)
    && (trial.status === 'held' || trial.status === 'caught' || state.agentInteraction?.crownTrial)) {
    return { venue: trial.venue, crown: true as const }
  }
  const card = personalCase(state, player.id)
  if (!card || (state.pendingCheck && !(state.pendingCheck.playerId === player.id
    && state.pendingCheck.command?.command_type === 'ResolveGuardEncounter'
    && state.pendingCheck.command.resolution === 'escape' && state.pendingCheck.command.case_key === card.key))) return
  if (card.phase === 'custody' && card.venue === 'prison') {
    return { venue: card.venue, card, crown: false as const }
  }
  if (card.phase !== 'inquiry' || state.guard_inquiry?.key !== card.key) return
  const visible = (state.scene_npcs ?? []).filter(n => n.location_id === state.scene.location_id
    && state.scene.cells?.some(cell => cell.revealed && cell.x === n.x && cell.y === n.y))
  const inquiry = guardInquiryFor(state.guard_inquiry, player.id, visible)
  if (!inquiry) return
  return { venue: card.venue === 'court' ? 'court' as const : 'inquiry' as const, card, inquiry, crown: false as const }
}

export function worldSurface(state: GameState) {
  return region.has(state.scene.location_id ?? '') && (state.scene.level?.index ?? 0) === 0
}

// Сюжетная вражда и суд остаются на своих экранах.
export function worldVote(interaction: GameState['agentInteraction'], fighting = false) {
  if (interaction?.type !== 'vote') return null
  const marker = interaction.scenarioHostility
  if (marker?.schemaVersion === 1 && marker.npcId === 'world-assault') return interaction
  return !fighting && interaction.worldTravel ? interaction : null
}

// В сцену уходит только время заявки. Состав целей остаётся на сервере.
export function patrolPauseAt(state: GameState) {
  const vote = worldVote(state.agentInteraction)
  const window = state.mechanics?.combat?.reaction_window
  const stamp = vote?.scenarioHostility ? vote.createdAt
    : window?.trigger === 'spell-consent' ? window.opened_at : undefined
  return typeof stamp === 'number' && Number.isSafeInteger(stamp) && stamp > 0 ? stamp : undefined
}

// Инициатор уже проголосовал. У всех его героев один и тот же голос.
export function worldVoteStatus(vote: NonNullable<GameState['agentInteraction']>, actor: string) {
  const voter = (id: string) => vote.voterByActorId?.[id] ?? id
  const voices = new Map(Object.entries(vote.votes).map(([id, choice]) => [voter(id), choice]))
  const eligible = new Set(vote.eligibleActorIds?.map(voter))
  return {
    selected: voices.get(voter(actor)),
    accepted: [...voices.values()].filter(choice => choice === 'accept').length,
    required: vote.requiredVotes ?? vote.eligibleVoterIds?.length ?? eligible.size,
    canVote: vote.status === 'open' && !!vote.eligibleActorIds?.includes(actor)
      && !vote.abstainedVoterIds?.includes(voter(actor)),
  }
}

export function canAnswerWorldVote(vote: NonNullable<GameState['agentInteraction']>, actor: string, option: string, decisionId: string) {
  if (vote.id !== decisionId || !worldVote(vote) || !vote.options.some(item => item.id === option)) return false
  const {canVote, selected} = worldVoteStatus(vote, actor)
  return canVote && selected !== option
}

// В столице сервер хранит тот же ID сцены, что и у Штормберга.
// Доступ к равнинам определяется личным ответом героя Аресу.
export function roadAtlasAvailable(map: GameState['worldMap']) {
  return !!map && map.width > 0 && map.height > 0 && Array.isArray(map.regions) && Array.isArray(map.routes) && Array.isArray(map.locations)
}

export function visibleCityPlans(map: GameState['worldMap']) {
  if (!map || !roadAtlasAvailable(map)) return []
  return map.locations.filter(l => l.cityOverview && (l.known || l.visited || l.id === map.currentLocationId)).map(l => l.id)
}

export function worldMapMode(state: GameState, player: Player | undefined, ownsHero: boolean) {
  if (player && state.awaiting_departure?.includes(player.id)) return 'hidden'
  if (!worldSurface(state)) return 'classic'
  return player && ownsHero && worldAvailable(state, player) && !state.agentInteraction ? 'overview' : 'hidden'
}

export function worldAvailable(state: GameState, player: Player) {
  const movement = state.mechanics?.movement?.[player.id]
  const trial = state.mechanics?.crown_trial
  return worldSurface(state)
    && trial?.status !== 'held' && trial?.status !== 'caught'
    && !state.awaiting_departure?.includes(player.id)
    && !state.mechanics?.combat?.active && !state.guard_inquiry && !state.law?.encounter
    && (!state.guard_case || (state.guard_case.phase === 'wanted' && !state.guard_case.venue))
    && !state.pendingCheck && !state.pendingAction
    && player.hp > 0 && !player.characterSetupRequired && !movement?.blocked_reason
    && movement?.current_speed !== 0
}

export function worldCampSite(state: GameState) {
  if (!state.mechanics?.combat?.active || !state.scene.location_id?.startsWith('bandit-camp-')) return
  const site = state.city_jobs?.find(job => job.kind === 'bandits' && job.stage === 'investigating' && job.site)?.site
  if (site && Number.isFinite(site.x) && Number.isFinite(site.z)) return site
}

export function worldHeroModel(state: GameState, player: Player): ActorModelInput {
  const shape = state.mechanics?.shapes?.[player.id]?.form
  return {
    id: player.id, kind: 'hero', label: shape?.name ?? player.character,
    species: shape ? undefined : player.species, color: player.color,
    archetype: player.characterClass ?? player.role, modelKey: publicShapeModelKey(shape),
    appearance: state.actor_appearances?.[player.id],
  }
}

export function worldHero(state: GameState, player: Player) {
  const position = state.mechanics?.positions?.[player.id]?.world
  const actor = worldHeroModel(state, player)
  const camp = worldCampSite(state)
  const locationId = camp ? 'astohan-stormberg' : state.scene.location_id!
  const place = region.get(locationId)!
  const origin = state.mechanics?.combat?.active ? state.mechanics.combat.world_origin?.center : undefined
  const point = position?.location_id === locationId ? position
    : state.worldBystander?.location_id === locationId ? state.worldBystander
    : origin && (!origin.location_id || origin.location_id === locationId) ? origin : undefined
  const { x, z } = camp ?? point ?? { x: place.x, z: place.z + (locationId === 'astohan-stormberg' ? 8 : 0) }
  const hidden = state.mechanics?.conditions?.[player.id]?.some(c => c.id === 'hidden')
  return { id: player.id, name: player.character, locationId, x, z, ...(hidden ? { crouched: true } : {}), ...(!camp&&point?.floor===1?{floor:1}:{}), actor, strength:player.abilities?.str??10 }
}

// Первое подключение только запоминает журнал. Ответ команды и SSE часто
// приносят один удар, даже если между ними уже начался боевой ход.
export function newFieldEffects<T extends {eventId: string}>(seen: Set<string>, list: T[]) {
  const fresh = list.filter(effect => {
    if (seen.has(effect.eventId)) return false
    seen.add(effect.eventId)
    return true
  })
  if (seen.size > 512) {
    seen.clear()
    for (const effect of list) seen.add(effect.eventId)
  }
  return fresh
}

export function worldBalance(player: Player) {
  const c = player.currency
  return c ? (c.copper + 10*c.silver + 100*c.gold + 1000*c.platinum) / 100 : 0
}

export function fromWorld(event: MessageEvent, frame: Window | null, origin: string) {
  return Boolean(frame && event.source === frame && event.origin === origin && event.data?.channel === worldChannel)
}

// Переносим только аргументы конкретного действия. Героя, версию состояния
// и ключ повтора выбирает родительская сессия.
export function worldAction(input: Record<string, unknown>, vendors: Array<{id: string; stock: {stock_id: string}[]}>, street?: { weapon: StreetWeapon; residents: ReadonlySet<string> }): WorldAction | null {
  const { seq, path, npcId } = input
  if (typeof seq !== 'number' || !Number.isSafeInteger(seq) || seq < 0) return null
  if (input.type === 'residentAttack') {
    const { residentId, key } = input
    if (!street || key !== street.weapon.key || typeof residentId !== 'string' || !street.residents.has(residentId)) return null
    return { type: 'residentAttack', seq, residentId, weapon: street.weapon }
  }
  if (input.type === 'chest') {
    // Здесь разрешено запросить осмотр. Владельца, положение и содержимое проверяет сервер.
    if (typeof input.containerId !== 'string' || !/^world-chest-[a-z0-9-]{1,110}$/.test(input.containerId)) return null
    return { type:'chest', seq, containerId:input.containerId }
  }
  if (input.type === 'residentPocket') {
    const { residentId } = input
    return typeof residentId === 'string' && residentId.trim() && residentId.length <= 120
      ? { type:'residentPocket', seq, residentId } : null
  }
  if (input.type === 'residentEffect') {
    const { residentId, choiceId } = input
    if (typeof residentId !== 'string' || !residentId.trim() || typeof choiceId !== 'string'
      || !['inspect', 'dismiss', 'end', 'probe', 'focus', 'bell', 'watch'].includes(choiceId)) return null
    return { type: 'residentEffect', seq, residentId, choiceId }
  }
  if (input.type === 'residentCast') {
    const { residentId, spellId, slotLevel, memory } = input
    if (typeof residentId !== 'string' || !residentId.trim() || typeof slotLevel !== 'number'
      || !Number.isInteger(slotLevel) || slotLevel < 1 || slotLevel > 6) return null
    if (spellId === 'detect-thoughts' || spellId === 'disguise-self' || spellId === 'magic-mouth') {
      const option = input.spellOption
      if (typeof option !== 'string' || !option.trim() || option.length > 120) return null
      return { type: 'residentCast', seq, residentId, spellId, slotLevel, spellOption: option }
    }
    if (spellId === 'remove-curse' || spellId === 'greater-restoration') {
      return { type: 'residentCast', seq, residentId, spellId, slotLevel }
    }
    if (spellId !== 'modify-memory' || !memory || typeof memory !== 'object') return null
    const { memory_event_id, memory_mode, memory_text } = memory as Record<string, unknown>
    if (typeof memory_event_id !== 'string' || !memory_event_id.trim() || slotLevel < 5
      || (memory_mode !== 'erase' && memory_mode !== 'alter' && memory_mode !== 'replace' && memory_mode !== 'recall')) return null
    const text = memory_mode === 'alter' || memory_mode === 'replace'
      ? typeof memory_text === 'string' && memory_text.trim() : undefined
    if (text !== undefined && (!text || text.length > 500)) return null
    return { type: 'residentCast', seq, residentId, spellId, slotLevel,
      memory: { memory_event_id, memory_mode, ...(text ? { memory_text: text } : {}) } }
  }
  if (input.type === 'move' && Array.isArray(path) && path.length > 0 && path.length <= 128) {
    const points: Point[] = []
    let jumped=false
    for (const point of path) {
      if (!Number.isFinite(point?.x) || !Number.isFinite(point?.z)) return null
      if(point.floor!==undefined&&point.floor!==1)return null
      if(point.jump!==undefined){
        if(point.floor!==undefined)return null
        if(point.jump!==true||jumped)return null
        jumped=true
        points.push({x:point.x,z:point.z,jump:true})
      }else points.push({ x: point.x, z: point.z, ...(point.floor===1?{floor:1}:{}) })
    }
    return { type: 'move', seq, path: points }
  }
  if(input.type==='ferry'&&(input.from==='south'||input.from==='north'||input.from==='upstream'||input.from==='downstream'||input.from==='portage'||input.from==='willow')){
    return {type:'ferry',seq,from:input.from}
  }
  if(input.type==='water')return {type:'water',seq}
  if(input.type==='turn'){
    const {action}=input
    if(action==='start'||action==='end'||action==='stop')return {type:'turn',seq,action}
  }
  if(input.type==='entry'){
    const {residentId,reason}=input
    if(typeof residentId==='string' && /^astohan-stormberg-citadel-resident-[01]$/.test(residentId) &&
      (reason==='map'||reason==='duty'||reason==='leave'))return {type:'entry',seq,residentId,reason}
  }
  if (input.type === 'road') {
    const { roadId, roadAction } = input
    const id = (v: unknown): v is string => typeof v === 'string' && /^[a-z0-9][a-z0-9_-]{0,127}$/.test(v)
    if (id(roadId) && id(roadAction)) return { type: 'road', seq, roadId, roadAction }
  }
  if (input.type === 'job') {
    const { jobId, jobAction } = input
    if (typeof jobId === 'string' && /^[a-z0-9][a-z0-9_-]{0,127}$/.test(jobId)
      && (jobAction === 'accept' || jobAction === 'inspect' || jobAction === 'complete' || jobAction === 'claim')) {
      return { type: 'job', seq, jobId, jobAction }
    }
  }
  if(input.type==='errand'){
    const {errandId,residentId,choiceId}=input
    const id=(v:unknown):v is string=>typeof v==='string' && /^[a-z0-9][a-z0-9_-]{0,127}$/.test(v)
    if(id(errandId)&&id(residentId)&&id(choiceId))return {type:'errand',seq,errandId,residentId,choiceId}
  }
  if (input.type === 'shop' && typeof npcId === 'string' && vendors.some(v => v.id === npcId)) {
    return { type: 'shop', seq, npcId }
  }
  return null
}
