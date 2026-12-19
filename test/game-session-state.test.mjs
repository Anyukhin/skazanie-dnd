import assert from 'node:assert/strict'
import test from 'node:test'

import {
  activeInitiativeIndex,
  combatTurnActive,
  currentTurnActorId,
  currentTurnActorIds,
  latestRoomVersion,
  mergeAuthoritativeState,
  mergeTacticalCommandState,
  parseNarrationPreview,
  pendingActionForSnapshot,
  twoPhaseCheckCommandFor,
} from '../src/game-session-state.mjs'

/**
 * Чистые правила клиентской сессии (`src/game-session-state.mjs`) напрямую,
 * без транспиляции хука. Слияния — самое рискованное: ошибка в них молча
 * откатывает экран к устаревшему снимку или теряет локальное представление.
 */

function hero(id, extra = {}) {
  return {
    id, character: `Герой ${id}`, hp: 10, maxHp: 10, x: 1, y: 1,
    abilities: { str: 10 }, currency: { gp: 1 }, inventory: [], portrait: '', portraitPosition: '',
    ...extra,
  }
}

function gameState(extra = {}) {
  return {
    sessionCode: 'A',
    campaign: 'Кампания',
    players: [hero('hero')],
    enemies: [],
    actors: [],
    merchants: [],
    messages: [],
    activePlayerId: 'hero',
    pendingCheck: null,
    pendingAction: null,
    agentInteraction: null,
    isNarrating: false,
    engine_mode: 'enforce',
    state_version: 1,
    scene: { title: 'Старая сцена', cells: [] },
    mechanics: {},
    ...extra,
  }
}

test('снятый портрет при ответе команды снова использует кадр спрайта', () => {
  const local = gameState({ players: [hero('hero', { portrait: '/api/campaigns/A/custom-images/abc', portraitPosition: 'center', portraitCustom: true })] })
  const remote = gameState({ players: [hero('hero', { portrait: '/assets/party-portraits.png', portraitPosition: '0% 50%' })] })
  const [player] = mergeTacticalCommandState(local, remote, {}, 'reset').players
  assert.equal(player.portrait, '/assets/party-portraits.png')
  assert.equal(player.portraitPosition, '0% 50%')
  assert.equal(player.portraitCustom, undefined)
})

const combatAt = (index, initiative = [{ actor_id: 'hero' }, { actor_id: 'goblin' }]) => ({
  combat: { active: true, active_index: index, initiative },
})

test('latestRoomVersion: счётчик только растёт, мусор его не двигает', () => {
  assert.equal(latestRoomVersion(5, 7), 7)
  assert.equal(latestRoomVersion(5, '9'), 9)
  assert.equal(latestRoomVersion(7, 5), 7, 'устаревший снимок не откатывает версию')
  assert.equal(latestRoomVersion(5, 5), 5)
  for (const junk of [undefined, null, 'abc', -1, 1.5, Number.NaN, Number.MAX_SAFE_INTEGER + 2]) {
    assert.equal(latestRoomVersion(5, junk), 5, String(junk))
  }
  assert.equal(latestRoomVersion(0, 0), 0)
})

test('ход: в бою — участник инициативы, вне боя и без очереди — выбранный герой', () => {
  assert.equal(currentTurnActorId(gameState()), 'hero')
  assert.equal(currentTurnActorId(gameState({ mechanics: combatAt(1) })), 'goblin')
  assert.equal(currentTurnActorId(gameState({ mechanics: combatAt('junk') })), 'hero', 'мусорный индекс — начало очереди')
  assert.equal(currentTurnActorId(gameState({ mechanics: combatAt(-3) })), 'hero')
  assert.equal(currentTurnActorId(gameState({ mechanics: combatAt(9) })), 'hero', 'индекс за очередью — выбранный герой')
  assert.equal(currentTurnActorId(gameState({ mechanics: combatAt(1, []) })), 'hero', 'бой без очереди — ещё не бой')
  assert.equal(currentTurnActorId(gameState({ mechanics: { combat: { active: false, active_index: 1, initiative: [{ actor_id: 'x' }, { actor_id: 'y' }] } } })), 'hero')

  assert.equal(combatTurnActive(gameState()), false)
  assert.equal(combatTurnActive(gameState({ mechanics: combatAt(0) })), true)
  assert.equal(combatTurnActive(gameState({ mechanics: combatAt(0, []) })), false)
  assert.equal(activeInitiativeIndex({ active_index: 2 }), 2)
  assert.equal(activeInitiativeIndex({ active_index: -1 }), 0)
  assert.equal(activeInitiativeIndex(undefined), 0)
})

test('серверный состав групповой фазы сужается после хода союзника', () => {
  const grouped = gameState({
    activePlayerId: 'hero-a',
    mechanics: { combat: { active: true, active_index: 0, initiative: [{ actor_id: 'hero-a' }, { actor_id: 'hero-b' }, { actor_id: 'goblin' }] } },
    turn_phase_actor_ids: ['hero-a', 'hero-b'],
  })
  assert.deepEqual(currentTurnActorIds(grouped), ['hero-a', 'hero-b'])
  assert.equal(currentTurnActorId(grouped), 'hero-a')
  const afterHeroA = { ...grouped, activePlayerId: 'hero-a', turn_phase_actor_ids: ['hero-b'] }
  assert.deepEqual(currentTurnActorIds(afterHeroA), ['hero-b'])
  assert.equal(currentTurnActorId(afterHeroA), 'hero-b')
})

test('ответ команды сохраняет выбранного героя в групповой фазе даже без часов хода', () => {
  const current = gameState({
    activePlayerId: 'hero-b',
    players: [{ id: 'hero-a' }, { id: 'hero-b' }],
    mechanics: { combat: { active: true, active_index: 0, initiative: [{ actor_id: 'hero-a' }, { actor_id: 'hero-b' }] } },
    turn_phase_actor_ids: ['hero-a', 'hero-b'],
  })
  const next = mergeTacticalCommandState(current, { ...current, activePlayerId: 'hero-a' }, {}, 'request')
  assert.equal(next.activePlayerId, 'hero-b')
  assert.deepEqual(currentTurnActorIds(next), ['hero-a', 'hero-b'])
})

test('twoPhaseCheckCommandFor: закрытый список, у предмета сцены — только молитва', () => {
  for (const command_type of ['ProposeParley', 'ResolveGuardEncounter', 'AnswerTavernDiceRound', 'CalmBeast']) {
    const command = { command_type, actor_id: 'hero' }
    assert.equal(twoPhaseCheckCommandFor(command), command, command_type)
  }
  const pray = { command_type: 'OperateSceneObject', actor_id: 'hero', prop_id: 'shrine', intent: 'pray' }
  assert.equal(twoPhaseCheckCommandFor(pray), pray)
  assert.equal(twoPhaseCheckCommandFor({ ...pray, intent: 'inspect' }), null)
  for (const command_type of ['MoveActor', 'EndTurn', 'FeedBeast', 'ScareWithBeast', 'SettleParley']) {
    assert.equal(twoPhaseCheckCommandFor({ command_type, actor_id: 'hero' }), null, command_type)
  }
})

test('parseNarrationPreview: принимает кадр потока и отсекает чужое', () => {
  const frame = (payload) => JSON.stringify({ message_id: 'narration-1', text: 'Дверь скрипит', phase: 'streaming', ...payload })
  assert.deepEqual(parseNarrationPreview(frame()), { messageId: 'narration-1', text: 'Дверь скрипит', phase: 'streaming', replayed: false })
  assert.equal(parseNarrationPreview(frame({ replayed: true })).replayed, true)
  assert.equal(parseNarrationPreview(frame({ replayed: 'yes' })).replayed, false)
  assert.equal(parseNarrationPreview(frame({ phase: 'unknown' })), null)
  assert.equal(parseNarrationPreview(frame({ phase: 7 })), null)
  assert.equal(parseNarrationPreview(frame({ message_id: 'bad id with spaces' })), null)
  assert.equal(parseNarrationPreview(frame({ message_id: '' })), null)
  assert.equal(parseNarrationPreview(frame({ text: 'я'.repeat(7000) })), null, 'текст больше 12 КБ')
  assert.equal(parseNarrationPreview(frame({ pad: 'x'.repeat(17 * 1024) })), null, 'кадр больше 16 КБ')
  assert.equal(parseNarrationPreview(frame({ text: 42 })).text, '')
  assert.throws(() => parseNarrationPreview('{not json'), SyntaxError)
})

test('pendingActionForSnapshot: предложение переживает только свой снимок своей кампании', () => {
  const proposal = { id: 'p1', state_version: 4, kind: 'approach_attack', actor_id: 'hero', target_id: 'goblin' }
  const ready = { proposal, action: 'Атакую', playerId: 'hero', status: 'ready', idempotencyKey: 'k' }
  const current = gameState({ pendingAction: ready })
  assert.equal(pendingActionForSnapshot(current, gameState({ state_version: 4 })), ready, 'та же версия')
  assert.equal(pendingActionForSnapshot(current, gameState({ state_version: 5 })), null, 'версия ушла вперёд — предложение устарело')
  assert.equal(pendingActionForSnapshot(current, gameState({ sessionCode: 'B', state_version: 4 })), null, 'чужая кампания')
  const submitting = { ...ready, status: 'submitting' }
  assert.equal(pendingActionForSnapshot(gameState({ pendingAction: submitting }), gameState({ state_version: 9 })), submitting, 'отправляемое не теряется')
  assert.equal(pendingActionForSnapshot(gameState(), gameState({ state_version: 4 })), null)
})

test('mergeAuthoritativeState: без авторитетного состояния — прежний объект', () => {
  const current = gameState()
  assert.equal(mergeAuthoritativeState(current, null), current)
  assert.equal(mergeAuthoritativeState(current, { narration: 'текст' }), current)
})

test('mergeAuthoritativeState: позиции и инвентарь — только по своим событиям, хиты — всегда', () => {
  const current = gameState({ players: [hero('hero', { x: 1, y: 1, inventory: [{ id: 'old' }], portrait: 'local.png' }), hero('local-only')] })
  const server = gameState({
    state_version: 8,
    players: [hero('hero', { hp: 3, x: 5, y: 6, inventory: [{ id: 'new' }] }), hero('server-only')],
    enemies: [{ id: 'goblin', alive: true }],
    messages: [{ id: 'm1' }],
    mechanics: { round: 2 },
    scene: { title: 'Новая сцена', cells: [] },
  })
  const plain = mergeAuthoritativeState(current, { authoritative_state: server, mechanics: [{ event_type: 'DamageApplied' }] })
  const merged = plain.players.find((player) => player.id === 'hero')
  assert.equal(merged.hp, 3)
  assert.deepEqual([merged.x, merged.y], [1, 1], 'без перемещения позиция локальная')
  assert.deepEqual(merged.inventory, [{ id: 'old' }], 'без выдачи предмета инвентарь локальный')
  assert.equal(merged.portrait, 'local.png')
  assert.deepEqual(plain.players.map((player) => player.id), ['hero', 'local-only'], 'состав партии — локальный')
  assert.equal(plain.state_version, 8)
  assert.deepEqual(plain.enemies, server.enemies)
  assert.deepEqual(plain.messages, server.messages)
  assert.deepEqual(plain.mechanics, { round: 2 })
  assert.equal(plain.scene.title, 'Старая сцена', 'сцена меняется только событиями сцены')

  const moved = mergeAuthoritativeState(current, { authoritative_state: server, mechanics: [{ event_type: 'ActorMoved' }, { event_type: 'ItemGranted' }] })
  const movedHero = moved.players.find((player) => player.id === 'hero')
  assert.deepEqual([movedHero.x, movedHero.y], [5, 6])
  assert.deepEqual(movedHero.inventory, [{ id: 'new' }])
})

test('mergeAuthoritativeState: событие сцены забирает сцену целиком, версия — из ответа, если её нет в состоянии', () => {
  const current = gameState({ activePlayerId: 'hero', mapFeedback: [{ id: 'old' }] })
  const server = gameState({ scene: { title: 'Новый этаж', cells: [] }, activePlayerId: 'other', state_version: undefined, mapFeedback: undefined })
  const next = mergeAuthoritativeState(current, { authoritative_state: server, state_version: 12, mechanics: [{ event_type: 'MapLevelChanged' }] })
  assert.equal(next.scene.title, 'Новый этаж')
  assert.equal(next.activePlayerId, 'other')
  assert.deepEqual(next.mapFeedback, [])
  assert.equal(next.state_version, 12)
  assert.equal(next.engine_mode, 'enforce')
})

test('ответ на предложение пути показывает голосование инициатору до перехода', () => {
  const current = gameState()
  const interaction = { id: 'travel', status: 'open', options: [{ id: 'leave', label: 'Путь на заставу' }] }
  const opened = mergeAuthoritativeState(current, {
    authoritative_state: gameState({ agentInteraction: interaction }),
    mechanics: [{ event_type: 'PartyDecisionOpened' }],
  })
  assert.deepEqual(opened.agentInteraction, interaction)
  assert.equal(opened.scene, current.scene)
  assert.equal(mergeAuthoritativeState(opened, { authoritative_state: gameState({ agentInteraction: null }) }).agentInteraction, null)
})

test('ответ свободной реплики обновляет прошлые разговоры и доступные варианты', () => {
  const current = gameState({ social: { conversations: [] }, scene_dialogues: { oren: { options: [] } } })
  const social = { conversations: [{ npc_id: 'oren', npc_reply: 'Орен отвечает героям.' }] }
  const scene_dialogues = { oren: { options: [{ id: 'followup' }] } }
  const next = mergeAuthoritativeState(current, {
    authoritative_state: gameState({ social, scene_dialogues }),
    mechanics: [{ event_type: 'NpcConversationRecorded' }],
  })
  assert.deepEqual(next.social, social)
  assert.deepEqual(next.scene_dialogues, scene_dialogues)
  assert.equal(next.scene, current.scene)
})

test('боевые карточки комнаты PHB обновляются пустыми списками и переживают частичную дельту', () => {
  const profile = { ruleset_id: 'dnd_5e_2014', catalog_policy_id: 'phb-2014-core-v1' }
  const held = { combatActions: [{ id: 'hide' }], combatSpells: [{ id: 'aid', prepared: true }] }
  const start = gameState({ ...profile, players: [hero('hero', held)] })
  const incoming = gameState({ ...profile, state_version: 2, players: [hero('hero', { combatActions: [], combatSpells: [] })] })
  for (const merge of [
    (current, next) => mergeTacticalCommandState(current, next, {}, 'шаг'),
    (current, next) => mergeAuthoritativeState(current, { authoritative_state: next }),
  ]) {
    const partial = merge(start, { players: [{ id: 'hero', hp: 8 }] })
    assert.deepEqual(partial.players[0].combatActions, held.combatActions)
    assert.deepEqual(partial.players[0].combatSpells, held.combatSpells)
    assert.equal(partial.catalog_policy_id, profile.catalog_policy_id)
    assert.equal(partial.ruleset_id, profile.ruleset_id)
    const next = merge(partial, incoming)
    assert.deepEqual(next.players[0].combatActions, [])
    assert.deepEqual(next.players[0].combatSpells, [])
    assert.equal(next.state_version, 2)
  }
})

test('запоздавшая команда или ручной повтор не возвращают прежние права на карточки PHB', () => {
  const profile = { ruleset_id: 'dnd_5e_2014', ruleset_version: '2014.1.0', catalog_policy_id: 'phb-2014-core-v1' }
  const current = gameState({ ...profile, state_version: 7, players: [hero('hero', { combatActions: [], combatSpells: [] })] })
  const changed = gameState({ ...profile, state_version: 8, players: [hero('hero', { combatSpells: [{ id: 'aid' }] })] })
  for (const other of [
    { ...changed, sessionCode: 'B' },
    { ...changed, ruleset_id: 'srd_5_2_1' },
    { ...changed, ruleset_version: '2014.0.9' },
    { ...changed, catalog_policy_id: 'other' },
    { ...changed, state_version: 6 },
  ]) {
    assert.equal(mergeTacticalCommandState(current, other, { idempotent_replay: true }, 'повтор'), current)
    assert.equal(mergeAuthoritativeState(current, { authoritative_state: other }), current)
  }
  const retry = mergeTacticalCommandState(current, changed, { idempotent_replay: true }, 'повтор')
  assert.equal(retry.players[0].combatSpells[0].id, 'aid')
  assert.equal(retry.state_version, 8)
  assert.equal(mergeTacticalCommandState(gameState({ ruleset_id: 'srd_5_2_1' }), changed, {}, 'другая редакция').catalog_policy_id, undefined)
})

test('Ответ хода без присутствия сохраняет подключения комнаты, включая повтор после выхода', () => {
  const presence = ids => ({ transport: 'sse', online_hero_ids: ids, connected_users: ids.length, connected_heroes: ids.length })
  const current = gameState({
    players: [hero('mirta', { online: true }), hero('runa', { online: true })],
    presence: presence(['mirta', 'runa']),
  })
  const move = gameState({
    players: [hero('mirta', { online: false, x: 4 }), hero('runa', { online: false }), hero('new', { online: true })],
  })
  const online = state => state.players.map(player => player.online)
  const moved = mergeTacticalCommandState(current, move, {}, 'шаг')
  assert.deepEqual(online(moved), [true, true, true])
  assert.equal(moved.players[0].x, 4)
  assert.deepEqual(moved.presence, current.presence)

  const room = gameState({
    players: [hero('mirta', { online: true }), hero('runa', { online: false }), hero('new', { online: true })],
    presence: presence(['mirta', 'new']),
  })
  const left = mergeTacticalCommandState(moved, room, {}, 'полный снимок')
  assert.deepEqual(online(left), [true, false, true])
  assert.deepEqual(left.presence, room.presence)
  const old = { ...move, players: current.players }
  const replay = mergeTacticalCommandState(left, old, { idempotent_replay: true }, 'шаг')
  assert.deepEqual(online(replay), [true, false])
  assert.deepEqual(online(mergeTacticalCommandState(current, { ...move, sessionCode: 'B' }, {}, 'другая комната')), [false, false, true])
})

test('mergeTacticalCommandState: игроки сервера поверх локального представления', () => {
  const current = gameState({
    players: [hero('hero', { abilities: { str: 10, dex: 14 }, currency: { gp: 1, sp: 5 }, portrait: 'local.png', portraitPosition: 'top' })],
  })
  const authoritative = gameState({
    state_version: 3,
    players: [{ id: 'hero', hp: 4, abilities: { str: 12 }, currency: { gp: 2 } }, { id: 'newcomer', hp: 7 }],
  })
  const next = mergeTacticalCommandState(current, authoritative, {}, 'req-1')
  const merged = next.players.find((player) => player.id === 'hero')
  assert.equal(merged.hp, 4)
  assert.deepEqual(merged.abilities, { str: 12, dex: 14 })
  assert.deepEqual(merged.currency, { gp: 2, sp: 5 })
  assert.equal(merged.portrait, 'local.png', 'портрет сервер не присылает')
  assert.equal(merged.portraitPosition, 'top')
  assert.deepEqual(merged.inventory, [], 'инвентарь без серверного берётся локальный')
  assert.deepEqual(next.players.find((player) => player.id === 'newcomer'), { id: 'newcomer', hp: 7 })
  assert.equal(next.state_version, 3)
  assert.equal(next.isNarrating, false)
  assert.equal(next.pendingCheck, null)

  const emptyParty = mergeTacticalCommandState(current, gameState({ players: [] }), {}, 'req-2')
  assert.deepEqual(emptyParty.players.map((player) => player.id), ['hero'], 'пустой список сервера не стирает партию')
})

test('mergeTacticalCommandState: реплика добавляется один раз, ход берётся из инициативы', () => {
  const current = gameState({ isNarrating: true })
  const authoritative = gameState({ messages: [{ id: 'm0', text: 'раньше' }], mechanics: combatAt(1), activePlayerId: 'hero' })
  const result = { narration: '  Гоблин падает.  ', narration_message_id: 'narr-1', narration_speaker: 'narrator' }
  const next = mergeTacticalCommandState(current, authoritative, result, 'req')
  assert.equal(next.messages.length, 2)
  assert.deepEqual(
    { id: next.messages[1].id, speaker: next.messages[1].speaker, author: next.messages[1].author, text: next.messages[1].text, turnConsumed: next.messages[1].turnConsumed },
    { id: 'narr-1', speaker: 'narrator', author: 'Рассказчик', text: 'Гоблин падает.', turnConsumed: false },
  )
  assert.equal(next.activePlayerId, 'goblin', 'активный — тот, чей ход в инициативе')
  assert.equal(next.isNarrating, false)

  // Повтор того же ответа (снимок уже содержит реплику) её не удваивает.
  const replay = mergeTacticalCommandState(next, { ...authoritative, messages: next.messages }, result, 'req')
  assert.equal(replay.messages.length, 2)

  // Без id реплики ключ строится из хода или запроса; системная — от «Системы боя».
  const system = mergeTacticalCommandState(current, gameState(), { narration: 'Промах.', turn_id: 'turn-7' }, 'req-9')
  assert.equal(system.messages.at(-1).id, 'turn-7-tactical-narration')
  assert.equal(system.messages.at(-1).author, 'Система боя')
  const byRequest = mergeTacticalCommandState(current, gameState(), { narration: 'Промах.' }, 'req-9')
  assert.equal(byRequest.messages.at(-1).id, 'req-9-tactical-narration')
  const blank = mergeTacticalCommandState(current, gameState(), { narration: '   ' }, 'req-9')
  assert.equal(blank.messages.length, 0, 'пустая реплика не добавляется')
})

test('mergeTacticalCommandState: устаревшие поля сервера не держат локальную карточку и часы хода', () => {
  const current = gameState({ pendingCheck: { check_id: 'c' }, turn_clock: { deadline: 1 }, agentInteraction: { id: 'vote' }, engine_mode: 'enforce' })
  const authoritative = { ...gameState(), pendingCheck: undefined, turn_clock: undefined, agentInteraction: undefined, engine_mode: undefined, enemies: undefined }
  const next = mergeTacticalCommandState({ ...current, enemies: [{ id: 'local' }] }, authoritative, {}, 'r')
  assert.equal(next.pendingCheck, null)
  assert.equal(next.turn_clock, null)
  assert.equal(next.agentInteraction, null)
  assert.equal(next.engine_mode, 'enforce', 'режим движка без серверного остаётся локальным')
  assert.deepEqual(next.enemies, [{ id: 'local' }], 'отсутствующий список врагов не стирает локальный')
})

for (const [source, merge] of [
  ['реплика', (current, next) => mergeAuthoritativeState(current, { authoritative_state: next })],
  ['команда', (current, next) => mergeTacticalCommandState(current, next, {}, 'вопрос')],
]) {
  test(`Остановка собеседника — ${source} заменяет видимый список, пропуск снимает паузу`, () => {
    const held = gameState({ state_version: 2, worldResidentPauses: [{ id: 'guest', heldAt: 7000, expiresAt: 82000 }] })
    const seen = merge(gameState(), held)
    assert.deepEqual(seen.worldResidentPauses, held.worldResidentPauses)
    const next = gameState({ state_version: 3, worldResidentPauses: [{ id: 'other', heldAt: 9000, expiresAt: 84000 }] })
    assert.deepEqual(merge(seen, next).worldResidentPauses, next.worldResidentPauses)
    const removed = merge(seen, gameState({ state_version: 4 }))
    assert.equal(removed.worldResidentPauses, undefined)
    assert.equal(merge(removed, held).worldResidentPauses, undefined)
  })
  test(`Личные свидетельства — ${source} заменяет записи и убирает чужую улику вместе с ответами`, () => {
    const evidence = [{ id: 'page', topic: 'Журнал', text: 'Из журнала вырвана страница.' }]
    const scene_dialogues = { gedrik: { options: [{ id: 'question', evidence_ids: ['page'] }] } }
    const heard = gameState({ state_version: 2, dialogue_evidence: evidence, scene_dialogues })
    const known = merge(gameState(), heard)
    assert.deepEqual(known.dialogue_evidence, evidence)
    assert.deepEqual(known.scene_dialogues, scene_dialogues)
    const other = merge(known, gameState({ state_version: 3, activePlayerId: 'other', players: [hero('other')] }))
    assert.equal(other.dialogue_evidence, undefined)
    assert.equal(other.scene_dialogues, undefined)
    assert.equal(merge(other, heard).dialogue_evidence, undefined)
  })
}
