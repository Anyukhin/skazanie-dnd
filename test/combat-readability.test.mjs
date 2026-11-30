import assert from 'node:assert/strict'
import test from 'node:test'

import { compileClientModules } from './kit/client-ts.mjs'

const { modules: [readability] } = await compileClientModules(['src/combat-readability.ts'])
const BASE = '__base-attack__'

const longsword = { id: 'longsword', type: 'weapon', equipped: true, combat: { kind: 'melee' } }
const shield = { id: 'shield', type: 'armor', equipped: true }
const crossbow = { id: 'crossbow', type: 'weapon', equipped: false, combat: { kind: 'ranged' } }
const dagger = { id: 'dagger', type: 'weapon', equipped: true, equipped_slot: 'off_hand', combat: { kind: 'melee' } }
const grenade = { id: 'grenade', type: 'consumable', equipped: false, combat: { kind: 'thrown-area' } }

test('щелчок по врагу по умолчанию бьёт оружием главной руки', () => {
  const pick = (items) => readability.defaultWeaponSelectionId(items, BASE)
  assert.equal(pick([crossbow, shield, longsword]), 'longsword')
  // Вторая рука — только если главной нет; кинжал не перебивает меч.
  assert.equal(pick([dagger, longsword]), 'longsword')
  assert.equal(pick([dagger, crossbow]), 'dagger')
  // Без надетого оружия — первое оружие из сумки, как и раньше.
  assert.equal(pick([grenade, crossbow]), 'crossbow')
  // Безоружный герой и монах без оружия бьют базовой атакой; граната не бывает выбором по умолчанию.
  assert.equal(pick([]), BASE)
  assert.equal(pick([grenade]), BASE)
})

test('выбор оружия идёт за вещами, пришедшими после места героя, и не сбрасывает явный выбор', () => {
  const step = (memory, selectedId, items) => readability.nextWeaponSelection(memory, {
    actorId: 'hero-1', selectedId, defaultId: readability.defaultWeaponSelectionId(items, BASE),
    availableIds: items.map((item) => item.id), base: BASE,
  })
  // Место героя создано пустым: базовая атака.
  let state = step(null, BASE, [])
  assert.equal(state.selectedId, BASE)
  // Готовый лист в уже открытой вкладке: меч появился — выбор на мече без перезагрузки.
  state = step(state.memory, state.selectedId, [crossbow, longsword])
  assert.equal(state.selectedId, 'longsword')
  // Игрок сам выбрал арбалет: смена вещей вокруг не возвращает меч.
  state = step({ ...state.memory, explicit: true }, 'crossbow', [crossbow, longsword, dagger])
  assert.equal(state.selectedId, 'crossbow')
  // Явная «Базовая атака» тоже остаётся.
  assert.equal(step({ ...state.memory, explicit: true }, BASE, [crossbow, longsword]).selectedId, BASE)
  // Выбранная вещь пропала (продана) — назад к главной руке.
  assert.equal(step({ ...state.memory, explicit: true }, 'crossbow', [longsword]).selectedId, 'longsword')
})

test('смена оружия главной руки в «Вещах» переносит выбор, если игрок бил прежним', () => {
  const axe = { id: 'axe', type: 'weapon', equipped: true, combat: { kind: 'melee' } }
  const sheathed = { ...longsword, equipped: false }
  const memory = { actorId: 'hero-1', explicit: true, defaultId: 'longsword' }
  const next = readability.nextWeaponSelection(memory, {
    actorId: 'hero-1', selectedId: 'longsword', defaultId: readability.defaultWeaponSelectionId([sheathed, axe], BASE),
    availableIds: ['longsword', 'axe'], base: BASE,
  })
  assert.equal(next.selectedId, 'axe')
  // Другой герой (ход сменился) — свой выбор по умолчанию, явный выбор забыт.
  const other = readability.nextWeaponSelection(next.memory, { actorId: 'hero-2', selectedId: 'axe', defaultId: BASE, availableIds: [], base: BASE })
  assert.deepEqual(other, { selectedId: BASE, memory: { actorId: 'hero-2', explicit: false, defaultId: BASE } })
})

const heroAttack = {
  id: 'attack-resolved:hero:1', type: 'attack', actorId: 'hero-1', actorKind: 'player', targetId: 'ogre-1',
  roll: { die: 14, modifier: 8, total: 22, difficulty: 16, hit: true }, rollMode: 'normal', rollDice: [14],
  advantageReasons: [], disadvantageReasons: [], damage: 13, damageType: 'slashing', attackKind: 'melee', itemName: 'Длинный меч',
}

test('плашка броска героя: кость, бонус, итог, КД и урон — ровно из записи боя', () => {
  const plate = readability.battleRollPlate(heroAttack)
  assert.deepEqual(plate.dice, [{ value: 14, kept: true }])
  assert.equal(plate.modifier, 8)
  assert.equal(plate.total, 22)
  assert.deepEqual(plate.against, { label: 'КД', value: 16 })
  assert.deepEqual(plate.outcome, { label: 'попадание', tone: 'hit' })
  assert.deepEqual(plate.damage, { amount: 13, type: 'slashing' })
  assert.equal(plate.mode, null)
})

test('КД нет в записи — нет её и на плашке; у врага без кости остаётся один итог', () => {
  // Проекция игрока снимает difficulty: клиент её не досчитывает.
  const { difficulty: _hidden, ...playerRoll } = heroAttack.roll
  assert.equal(readability.battleRollPlate({ ...heroAttack, roll: playerRoll }).against, null)
  // Удар врага в проекции игрока: только итог и исход, помеха без костей.
  const enemy = readability.battleRollPlate({
    id: 'npc-attack', type: 'attack', actorId: 'bugbear-4', actorKind: 'enemy', targetId: 'hero-1',
    roll: { total: 6, hit: false }, rollMode: 'disadvantage', damage: 0, actionName: 'Метательное копьё',
  })
  assert.deepEqual(enemy.dice, [])
  assert.equal(enemy.modifier, null)
  assert.equal(enemy.total, 6)
  assert.equal(enemy.against, null)
  assert.equal(enemy.mode, 'disadvantage')
  assert.deepEqual(enemy.outcome, { label: 'промах', tone: 'miss' })
  assert.equal(enemy.damage, null)
})

test('преимущество показывает обе кости, взятую — одну, и причину', () => {
  const plate = readability.battleRollPlate({
    ...heroAttack, roll: { ...heroAttack.roll, die: 17 }, rollMode: 'advantage', rollDice: [9, 17],
    advantageReasons: ['безрассудная атака', 'безрассудная атака'],
  })
  assert.deepEqual(plate.dice, [{ value: 9, kept: false }, { value: 17, kept: true }])
  assert.deepEqual(plate.reasons, ['безрассудная атака'])
  // Две равные кости — взятой отмечена одна.
  const equal = readability.battleRollPlate({ ...heroAttack, rollMode: 'advantage', rollDice: [14, 14] })
  assert.deepEqual(equal.dice.map((die) => die.kept), [true, false])
})

test('спасбросок от заклинания — СЛ и исход; ход и служебные записи без плашки', () => {
  const save = readability.battleRollPlate({
    id: 'save', type: 'spell-save', actorId: 'goblin-1', targetId: 'goblin-1', spellName: 'Огненные ладони',
    roll: { die: 5, modifier: 2, total: 7, difficulty: 13, hit: false }, result: 'failure', damage: 9, damageType: 'fire',
  })
  assert.deepEqual(save.against, { label: 'СЛ', value: 13 })
  assert.deepEqual(save.outcome, { label: 'провал', tone: 'failure' })
  assert.deepEqual(save.damage, { amount: 9, type: 'fire' })
  assert.equal(readability.battleRollPlate({ id: 'm', type: 'move', actorId: 'hero-1', distanceFeet: 30 }), null)
  assert.equal(readability.battleRollPlate({ id: 't', type: 'turn-end', actorId: 'hero-1' }), null)
})

test('ход врагов раскладывается по существам по actorId, служебные записи не считаются', () => {
  const log = [
    { id: 'e1', type: 'move', actorId: 'bugbear-3' },
    { id: 'e2', type: 'attack', actorId: 'bugbear-3', targetId: 'hero-1', roll: { total: 14, hit: false } },
    { id: 'e3', type: 'turn-end', actorId: 'bugbear-3' },
    { id: 'e4', type: 'attack', actorId: 'bugbear-4', targetId: 'hero-1', roll: { total: 6, hit: false } },
    { id: 'e5', type: 'turn-end', actorId: 'bugbear-4' },
  ]
  const groups = readability.combatBeatGroups(log)
  assert.deepEqual(groups.map((group) => [group.actorId, group.events.map((event) => event.id)]), [
    ['bugbear-3', ['e1', 'e2']],
    ['bugbear-4', ['e4']],
  ])
})

test('записи боя привязываются к строке летописи того же обновления и никогда — к чужой', () => {
  const step = (cursor, messages, log) => readability.advanceCombatChronicle(cursor, messages, log)
  const opening = [{ id: 'opening-1', speaker: 'narrator' }]
  const history = [{ id: 'old-attack', type: 'attack' }]
  // История при загрузке не привязывается.
  let state = step(null, opening, history)
  assert.deepEqual(state.links, [])
  // Удар героя: одна новая строка combat-… и одна запись — привязка.
  const attackLine = { id: 'combat-a', speaker: 'system' }
  let log = [...history, { id: 'hero-attack', type: 'attack' }]
  state = step(state.cursor, [...opening, attackLine], log)
  assert.deepEqual(state.links, [{ messageId: 'combat-a', eventIds: ['hero-attack'] }])
  // Повтор того же кадра ничего не добавляет.
  assert.deepEqual(step(state.cursor, [...opening, attackLine], log).links, [])
  // Ход врагов: turn-end не привязывается, ход и удары — да.
  const enemyLine = { id: 'combat-b', speaker: 'system' }
  log = [...log, { id: 'turn-end-hero', type: 'turn-end' }, { id: 'bb-move', type: 'move' }, { id: 'bb-attack', type: 'attack' }]
  state = step(state.cursor, [...opening, attackLine, enemyLine], log)
  assert.deepEqual(state.links, [{ messageId: 'combat-b', eventIds: ['bb-move', 'bb-attack'] }])
  // Критический удар: системная строка хода и реплика рассказчика разом — берётся системная.
  const critLines = [...opening, attackLine, enemyLine, { id: 'combat-c', speaker: 'narrator', timestamp: '19:00' }, { id: 'combat-c-log', speaker: 'system', timestamp: '19:00' }]
  log = [...log, { id: 'crit', type: 'attack' }]
  const crit = step(state.cursor, critLines, log)
  assert.deepEqual(crit.links, [{ messageId: 'combat-c-log', eventIds: ['crit'] }])
  // Кадры схлопнулись: две новые системные строки — привязки нет вовсе.
  log = [...log, { id: 'x1', type: 'attack' }, { id: 'x2', type: 'attack' }]
  const merged = step(crit.cursor, [...critLines, { id: 'combat-d', speaker: 'system' }, { id: 'combat-e', speaker: 'system' }], log)
  assert.deepEqual(merged.links, [])
  assert.deepEqual(merged.cursor.pending, [])
})

test('запись без своей строки ждёт одно обновление и сгорает, а не уходит под чужую строку', () => {
  const step = (cursor, messages, log) => readability.advanceCombatChronicle(cursor, messages, log)
  let state = step(null, [], [])
  state = step(state.cursor, [], [{ id: 'early', type: 'attack' }])
  assert.deepEqual(state.cursor.pending, ['early'])
  // Строка пришла следующим кадром — забирает ожидавшее.
  const caught = step(state.cursor, [{ id: 'combat-late', speaker: 'system' }], [{ id: 'early', type: 'attack' }])
  assert.deepEqual(caught.links, [{ messageId: 'combat-late', eventIds: ['early'] }])
  // Две волны записей без строки — первая сгорает.
  state = step(state.cursor, [], [{ id: 'early', type: 'attack' }, { id: 'second', type: 'move' }])
  state = step(state.cursor, [], [{ id: 'early', type: 'attack' }, { id: 'second', type: 'move' }, { id: 'third', type: 'move' }])
  assert.deepEqual(state.cursor.pending, ['third'])
})

test('ход врага на поле сжимается до ~1,2 с, свой ход героя и порядок реплик — нет', () => {
  const cues = [
    { id: 'hero-move', kind: 'move', actorId: 'hero-1', durationMs: 2000 },
    { id: 'b3-move', kind: 'move', actorId: 'bugbear-3', durationMs: 1700 },
    { id: 'b3-strike', kind: 'strike', actorId: 'bugbear-3', durationMs: 720 },
    { id: 'b3-impact', kind: 'impact', targetId: 'hero-1', durationMs: 460 },
    { id: 'b4-strike', kind: 'strike', actorId: 'bugbear-4', durationMs: 720 },
  ]
  const paced = readability.paceCombatCuesPerActor(cues, (actorId) => actorId !== 'hero-1')
  assert.deepEqual(paced.map((cue) => cue.id), cues.map((cue) => cue.id))
  assert.equal(paced[0].durationMs, 2000)
  const bugbear3 = paced.slice(1, 4).reduce((sum, cue) => sum + cue.durationMs, 0)
  assert.ok(bugbear3 <= readability.COMBAT_TURN_SHOW_LIMIT_MS + 3, `ход багбира 3 — ${bugbear3} мс`)
  assert.ok(paced[3].durationMs >= 90, 'вспышка урона остаётся читаемой')
  // Короткий ход не растягивается.
  assert.equal(paced[4].durationMs, 720)
  // Реплики без деятеля в начале очереди не трогаются.
  assert.deepEqual(readability.paceCombatCuesPerActor([{ kind: 'death', targetId: 'x', durationMs: 900 }], () => true).map((cue) => cue.durationMs), [900])
})

test('очередь строится по новой части журнала: давние удары не съедают бюджет хода врага', async () => {
  const { modules: [anim] } = await compileClientModules(['src/combat-animation.ts'])
  const strike = (id, actorId, targetId) => ({ id, type: 'attack', actorId, targetId, roll: { total: 12, hit: false }, damage: 0, attackKind: 'melee' })
  const history = Array.from({ length: 18 }, (_, index) => strike(`old-${index}`, `hero-${index % 2}`, 'ogre-1'))
  const seen = new Set()
  assert.equal(readability.unseenBattleLogSuffix(history, seen).length, 18)
  assert.deepEqual(readability.unseenBattleLogSuffix(history, seen), [])
  const log = [...history, strike('new-1', 'ogre-1', 'hero-0'), strike('new-2', 'ogre-2', 'hero-1')]
  const fresh = readability.unseenBattleLogSuffix(log, seen)
  assert.deepEqual(fresh.map((event) => event.id), ['new-1', 'new-2'])
  // По всему журналу бюджет пакета делится на двадцать ударов, по новой части — на два.
  const whole = anim.combatAnimationCuesFromBattleLog(log).filter((cue) => cue.id.startsWith('new-'))
  const suffix = anim.combatAnimationCuesFromBattleLog(fresh)
  assert.ok(whole.every((cue) => cue.durationMs < 400), JSON.stringify(whole.map((cue) => cue.durationMs)))
  assert.ok(suffix.every((cue) => cue.durationMs >= 600), JSON.stringify(suffix.map((cue) => cue.durationMs)))
})

test('короткая подпись врага сохраняет номер и не длиннее восьми знаков', () => {
  const short = readability.shortEnemyLabel
  assert.equal(short('Багбир 1'), 'Багбир 1')
  assert.equal(short('Гоблин-лучник 2'), 'Гоблин 2')
  assert.equal(short('Огромный паук 12'), 'Огро. 12')
  assert.equal(short('Капитан стражи'), 'Капитан')
  assert.equal(short('Скелет'), 'Скелет')
  for (const name of ['Гоблин-лучник 2', 'Огромный паук 12', 'Капитан стражи', 'Культист Тёмного пламени 3']) {
    assert.ok(short(name).length <= 8, `${name} → ${short(name)}`)
  }
})

test('устаревший снимок между кадрами не даёт привязать записи боя второй раз', () => {
  const step = (cursor, messages, log) => readability.advanceCombatChronicle(cursor, messages, log)
  const opening = { id: 'opening', speaker: 'narrator' }
  const start = { id: 'combat-start', speaker: 'narrator' }
  const enemyLog = [{ id: 'b1-move', type: 'move' }, { id: 'b1-attack', type: 'attack' }]
  let state = step(null, [opening], [])
  state = step(state.cursor, [opening, start], enemyLog)
  assert.deepEqual(state.links, [{ messageId: 'combat-start', eventIds: ['b1-move', 'b1-attack'] }])
  // Ответ команды пришёл позже живого кадра и несёт прежний журнал.
  state = step(state.cursor, [opening], [])
  // Удар героя: к его строке — только его запись.
  const hit = { id: 'combat-hit', speaker: 'system' }
  state = step(state.cursor, [opening, start, hit], [...enemyLog, { id: 'hero-attack', type: 'attack' }])
  assert.deepEqual(state.links, [{ messageId: 'combat-hit', eventIds: ['hero-attack'] }])
})

test('после загрузки две строки разных ходов разом не привязываются', () => {
  const step = (cursor, messages, log) => readability.advanceCombatChronicle(cursor, messages, log)
  const opening = { id: 'opening', speaker: 'narrator', timestamp: '18:50' }
  let state = step(null, [opening], [])
  // Начало боя (рассказчик) и удар героя минутой позже пришли одним кадром.
  const lines = [opening, { id: 'combat-start', speaker: 'narrator', timestamp: '18:57' }, { id: 'combat-hit', speaker: 'system', timestamp: '18:58' }]
  state = step(state.cursor, lines, [{ id: 'b1-attack', type: 'attack' }, { id: 'hero-attack', type: 'attack' }])
  assert.deepEqual(state.links, [])
  assert.deepEqual(state.cursor.pending, [])
})

test('в тесной клетке от подписи врага остаётся номер', () => {
  assert.equal(readability.shortEnemyLabel('Багбир 3', 3), '3')
  assert.equal(readability.shortEnemyLabel('Гоблин-лучник 12', 3), '12')
  assert.equal(readability.shortEnemyLabel('Огр', 3), 'Огр')
  assert.equal(readability.shortEnemyLabel('Капитан стражи', 3), 'Кап')
})
