// Заклинания вне боя (план Асстохана, 3.3): своё заклинание, названное в
// свободной заявке, творится командой CastSpell по правилам — без проверки
// навыка по глаголу. Заклинание без механики вне боя честно отказывает без
// броска и без траты ячейки; чужое заклинание — прежний ответ.
import assert from 'node:assert/strict'
import test from 'node:test'

import { createCampaignState, materializeCatalogItem } from './kit/fixtures.mjs'
import { addPlayer, createCampaign, expectStatus, sendCommand, setupAdmin, startTestServer } from './kit/http.mjs'
import { readJournal } from './kit/journal.mjs'
import { runnerTimeout } from './shared-runner-timeout.mjs'

const WIZARD = 'mira'
const FIGHTER = 'boren'
const SKILL_CHECK = /Это бросок|Ловкость рук|СЛ \d+/u

const wizard = (known, prepared = [], inventory = []) => ({
  id: WIZARD, character: 'Мира', name: 'Мира', characterClass: 'wizard', level: 3, hp: 18, maxHp: 18, armor: 12,
  abilities: { str: 8, dex: 14, con: 13, int: 16, wis: 12, cha: 10 }, inventory, knownSpellIds: known, preparedSpellIds: prepared,
})
const fighter = { id: FIGHTER, character: 'Борен', name: 'Борен', characterClass: 'fighter', level: 3, hp: 30, maxHp: 30, armor: 16, abilities: { str: 16, cha: 12 }, inventory: [] }

async function setup(t, code, players, { rulesetId = 'dnd_5e_2014', dice } = {}) {
  const server = await startTestServer(t, { dice })
  const { client: admin } = await setupAdmin(server)
  const state = await createCampaignState({ code, worldTemplateId: 'astohan-plains', rulesetId, campaignMode: 'adventure', players })
  // При создании кампании все герои получают полные ОЗ. Ранения задаём после создания.
  for (const hero of players) {
    if (hero.hp < hero.maxHp) state.players.find((player) => player.id === hero.id).hp = hero.hp
  }
  await createCampaign(admin, { code, state })
  const clients = {}
  for (const hero of players) clients[hero.id] = (await addPlayer(server, admin, code, { heroIds: [hero.id] })).client
  const say = async (heroId, action, key) => expectStatus(await clients[heroId].post('/api/narrate', { campaign_id: code, actor_id: heroId, action, idempotency_key: key }))
  const room = async () => { const body = expectStatus(await admin.get(`/api/rooms/${code}`)); return body.state ?? body }
  const post = (heroId, actorId, action, key) => clients[heroId].post('/api/narrate', { campaign_id: code, actor_id: actorId, action, idempotency_key: key })
  return { server, say, room, post, clients }
}

const types = (body) => (body.mechanics ?? []).map((event) => event.event_type)
const conditionsOf = (state, id) => (state.mechanics?.conditions?.[id] ?? []).map((entry) => (typeof entry === 'string' ? entry : entry.condition ?? entry.id))
const slots = (state, id) => Object.fromEntries(Object.entries(state.mechanics?.resources?.[id] ?? {}).filter(([key]) => key.startsWith('spell_slots_')).map(([key, pool]) => [key, pool.current]))

test('«Зажигаю заклинанием Свет» творит заговор: свет на герое, без броска и без ячейки', { timeout: runnerTimeout(120_000) }, async (t) => {
  const code = 'SPELL-LIGHT'
  const { server, say, room } = await setup(t, code, [wizard(['light', 'fire-bolt'])])
  const before = await room()
  const action = 'Зажигаю заклинанием Свет на навершии посоха'
  const body = await say(WIZARD, action, 'light-1')
  assert.doesNotMatch(String(body.narration), SKILL_CHECK, body.narration)
  assert.equal(body.check, undefined)
  assert.ok(types(body).includes('SpellCast'), JSON.stringify(types(body)))
  assert.ok(types(body).includes('ConditionAdded'), JSON.stringify(types(body)))
  assert.ok(!types(body).includes('AbilityCheckResolved'))
  assert.ok(!types(body).includes('ResourceSpent'), 'заговор ячейку не тратит')
  assert.match(String(body.narration), /Мира творит «Свет»/u)
  assert.match(String(body.narration), /ярким светом/u)

  const after = await room()
  assert.ok(conditionsOf(after, WIZARD).includes('light'), JSON.stringify(after.mechanics.conditions?.[WIZARD]))
  assert.deepEqual(slots(after, WIZARD), slots(before, WIZARD))

  // Повтор с тем же ключом — тот же ответ без второго события.
  const repeated = await say(WIZARD, action, 'light-1')
  assert.equal(repeated.narration, body.narration)
  assert.equal(repeated.state_version, body.state_version)
  const journal = await readJournal(server, code)
  assert.equal(journal.events.filter((event) => event.event_type === 'SpellCast').length, 1)

  // Replay с нуля сходится с головой журнала, перезапуск свет не теряет.
  const replayed = await readJournal(server, code, { useSnapshots: false })
  assert.deepEqual(replayed.state.mechanics.conditions?.[WIZARD], journal.state.mechanics.conditions?.[WIZARD])
  assert.equal(replayed.state.state_version, journal.state.state_version)
  await server.restart()
  assert.ok(conditionsOf(await room(), WIZARD).includes('light'))
})

test('заклинание без механики вне боя отказывает понятно: без броска и без ячейки', { timeout: runnerTimeout(120_000) }, async (t) => {
  const { say, room } = await setup(t, 'SPELL-NO-MECHANICS', [wizard(['light', 'unseen-servant'], ['unseen-servant'])])
  const before = await room()
  assert.ok(Object.keys(slots(before, WIZARD)).length > 0, 'у волшебника 3-го уровня есть ячейки')
  const body = await say(WIZARD, 'Творю заклинание Невидимый слуга', 'servant-1')
  assert.match(String(body.narration), /У заклинания «Невидимый слуга» пока нет механики вне боя/u)
  assert.match(String(body.narration), /Броска нет, ячейка не потрачена/u)
  assert.deepEqual(body.mechanics, [])
  assert.equal(body.turn_consumed, false)
  const after = await room()
  assert.equal(after.state_version, before.state_version)
  assert.deepEqual(slots(after, WIZARD), slots(before, WIZARD))
})

test('Маскировка ожидает выбора облика и тратит ячейку только после него', { timeout: runnerTimeout(120_000) }, async (t) => {
  const code = 'SPELL-DISGUISE'
  const { say, room, clients } = await setup(t, code, [wizard(['light', 'disguise-self'], ['disguise-self'])])
  const before = await room()
  const body = await say(WIZARD, 'Накладываю на себя Маскировку, чтобы сойти за торговца', 'disguise-1')
  assert.match(String(body.narration), /«Маскировка».*выберите облик для иллюзии/u)
  assert.match(String(body.narration), /Броска нет, ячейка не потрачена/u)
  assert.deepEqual(body.mechanics, [])
  assert.equal(body.turn_consumed, false)
  const waiting = await room()
  assert.equal(waiting.state_version, before.state_version)
  assert.deepEqual(slots(waiting, WIZARD), slots(before, WIZARD))
  const command = { command_type: 'CastSpell', actor_id: WIZARD, spell_id: 'disguise-self', spell_option: 'guard', slot_level: 1 }
  const cast = () => sendCommand(clients[WIZARD], code, 'disguise-guard', command)
  const result = expectStatus(await cast())
  assert.ok(types(result).includes('SpellCast'))
  assert.equal(expectStatus(await cast()).idempotent_replay, true)
  const after = await room()
  assert.ok(conditionsOf(after, WIZARD).includes('disguise-self'))
  assert.equal(slots(after, WIZARD).spell_slots_1, slots(before, WIZARD).spell_slots_1 - 1)
})

test('чужое заклинание и герой без магии получают прежний ответ', { timeout: runnerTimeout(120_000) }, async (t) => {
  const { say } = await setup(t, 'SPELL-FOREIGN', [wizard(['light']), fighter])
  const foreign = await say(WIZARD, 'Колдую огненный шар и ищу, куда его метнуть', 'foreign-1')
  assert.match(String(foreign.narration), /Такого заклинания Мира не знает/u)
  const mundane = await say(FIGHTER, 'Читаю заклинание Обнаружение магии и смотрю, есть ли в зале что-то магическое', 'fighter-1')
  assert.match(String(mundane.narration), /Борен не владеет магией/u)
  // «Заклинанием» у воина — тоже не проверка Ловкости рук.
  const staff = await say(FIGHTER, 'Зажигаю заклинанием Свет на навершии посоха', 'fighter-2')
  assert.match(String(staff.narration), /^Борен не владеет магией/u)
  assert.equal(staff.check, undefined)
  assert.deepEqual(staff.mechanics, [])
  // Без слова сотворения «свет» — не заклинание.
  const lamp = await say(WIZARD, 'При свете лампы перечитываю донесения на столе', 'lamp-1')
  assert.ok(!types(lamp).includes('SpellCast'), JSON.stringify(types(lamp)))
})

test('«Указание» на союзника: бонус ждёт его ближайшей проверки, чужой герой не колдует за заклинателя', { timeout: runnerTimeout(120_000) }, async (t) => {
  const cleric = { ...wizard(['guidance', 'light']), characterClass: 'cleric', abilities: { str: 10, dex: 12, con: 13, int: 10, wis: 16, cha: 10 } }
  const { say, room, post } = await setup(t, 'SPELL-GUIDANCE', [cleric, fighter])
  const foreign = await post(FIGHTER, WIZARD, 'Накладываю Указание на Борена', 'guidance-foreign')
  assert.notEqual(foreign.status, 200, 'Борен не творит заклинания Миры')
  const body = await say(WIZARD, 'Накладываю Указание на Борена', 'guidance-1')
  assert.ok(types(body).includes('SpellCast'), JSON.stringify(types(body)))
  assert.match(String(body.narration), /Борен может добавить 1к4 к ближайшей проверке/u)
  assert.ok(conditionsOf(await room(), FIGHTER).includes('guidance-d4'))
  const check = await say(FIGHTER, 'Ищу следы у ворот', 'boren-check')
  assert.ok(types(check).includes('AbilityCheckResolved'), JSON.stringify(types(check)))
  assert.ok((check.mechanics ?? []).some((event) => event.event_type === 'ConditionRemoved' && event.payload?.condition === 'guidance-d4'), 'бонус потрачен на проверку')
  assert.ok(!conditionsOf(await room(), FIGHTER).includes('guidance-d4'))
})

test('целевое лечение словами различает имя, вопрос и отсутствующего адресата до списания ячейки', { timeout: runnerTimeout(120_000) }, async (t) => {
  const code = 'SPELL-HEAL-WORDS'
  const cleric = {
    id: 'mira', character: 'Мира', name: 'Мира', characterClass: 'cleric', level: 3, hp: 4, maxHp: 20, armor: 12,
    abilities: { str: 10, dex: 12, con: 13, int: 10, wis: 16, cha: 10 }, inventory: [],
    knownSpellIds: ['sacred-flame'], preparedSpellIds: ['healing-word', 'cure-wounds'],
  }
  const dice = { format: 'skazanie.test-dice/1', rules: [{ value: 2 }] }
  const { server, say, post, room } = await setup(t, code, [cleric, { ...fighter, hp: 3 }], { dice })
  const hp = (state, id) => state.players.find((player) => player.id === id).hp
  const before = await room()
  const phrase = 'Творю Лечение ран на Борена'
  assert.equal((await post(FIGHTER, cleric.id, phrase, 'foreign-heal')).status, 403)
  const cast = await say(cleric.id, phrase, 'heal-boren')
  assert.deepEqual(cast.mechanics.find((event) => event.event_type === 'SpellCast')?.target_ids, [FIGHTER], cast.narration)
  const again = await say(cleric.id, phrase, 'heal-boren')
  assert.equal(again.idempotent_replay, true)
  const conflict = await post(cleric.id, cleric.id, 'Творю Лечение ран на себя', 'heal-boren')
  assert.equal(conflict.status, 409)
  assert.equal(conflict.body.code, 'IDEMPOTENCY_CONFLICT')
  const after = await room()
  assert.equal(hp(after, FIGHTER), hp(before, FIGHTER) + 5)
  assert.equal(hp(after, cleric.id), hp(before, cleric.id))
  assert.equal(slots(after, cleric.id).spell_slots_1, slots(before, cleric.id).spell_slots_1 - 1)

  const missing = [
    'Творю заклинание Лечение ран на Вальтера', 'Творю Лечащее слово на Boren', 'Творю Лечение ран',
    'Творю Лечение ран на себя и Борена', 'Творю «Лечение ран» на Вальтера',
    'Творю Священное пламя', 'Творю Священное пламя на Вальтера',
  ]
  for (const [index, action] of missing.entries()) {
    const refused = await say(cleric.id, action, `absent-${index}`)
    assert.equal(refused.spell_refusal?.code, 'SPELL_DETAIL_REQUIRED', action)
    assert.deepEqual(refused.mechanics, [], action)
    assert.equal(refused.turn_consumed, false, action)
    assert.equal(refused.state_version, after.state_version, action)
  }
  for (const [index, action] of ['Творю Лечение ран на Борена?', 'Творю заклинание Лечение ран на Борена?', 'Творю зло', 'Лечу'].entries()) {
    const other = await say(cleric.id, action, `other-${index}`)
    assert.ok(!types(other).includes('SpellCast'), action)
  }
  const unchanged = await room()
  assert.deepEqual(slots(unchanged, cleric.id), slots(after, cleric.id))
  assert.equal(hp(unchanged, cleric.id), hp(after, cleric.id))
  assert.equal(hp(unchanged, FIGHTER), hp(after, FIGHTER))

  const self = await say(cleric.id, 'Творю «Лечащее слово» на себя', 'heal-self')
  assert.deepEqual(self.mechanics.find((event) => event.event_type === 'SpellCast')?.target_ids, [cleric.id])
  const replay = await readJournal(server, code, { useSnapshots: false })
  assert.equal(replay.events.filter((event) => event.event_type === 'SpellCast').length, 2)
  assert.equal(hp(replay.state, cleric.id), hp(before, cleric.id) + 5)
  assert.equal(hp(replay.state, FIGHTER), hp(after, FIGHTER))
  assert.equal(slots(replay.state, cleric.id).spell_slots_1, slots(before, cleric.id).spell_slots_1 - 2)
  await server.restart()
  assert.equal((await say(cleric.id, phrase, 'heal-boren')).idempotent_replay, true)
  assert.deepEqual(slots(await room(), cleric.id), slots(replay.state, cleric.id))
})

test('SRD 5.2.1 сохраняет разбор заявки и лечение союзника через явное «заклинание»', { timeout: runnerTimeout(120_000) }, async (t) => {
  const cleric = { ...wizard([], ['cure-wounds']), characterClass: 'cleric' }
  const { say, room } = await setup(t, 'SPELL-HEAL-SRD', [cleric, { ...fighter, hp: 3 }], { rulesetId: 'srd_5_2_1' })
  const before = slots(await room(), cleric.id)
  const free = await say(cleric.id, 'Творю Лечение ран на Борена', 'free-heal')
  assert.ok(!types(free).includes('SpellCast'))
  assert.deepEqual(slots(await room(), cleric.id), before)
  const cast = await say(cleric.id, 'Творю заклинание Лечение ран на Борена', 'cast-heal')
  assert.deepEqual(cast.mechanics.find((event) => event.event_type === 'HealingApplied')?.target_ids, [FIGHTER], cast.narration)
  assert.equal(slots(await room(), cleric.id).spell_slots_1, before.spell_slots_1 - 1)
})

test('«Обнаружение магии» и «Опознание» отвечают по снаряжению; ячейка тратится один раз', { timeout: runnerTimeout(120_000) }, async (t) => {
  const ring = await materializeCatalogItem('srd_5_2_1:ring-of-protection', { id: 'mira-ring', quantity: 1 })
  const pouch = await materializeCatalogItem('srd_5_2_1:component-pouch', { id: 'mira-pouch', quantity: 1 })
  const code = 'SPELL-DETECT'
  const { server, say, room } = await setup(t, code, [wizard(['light', 'detect-magic', 'identify'], ['detect-magic', 'identify'], [ring, pouch]), fighter])
  const before = slots(await room(), WIZARD)
  const detect = await say(WIZARD, 'Читаю заклинание Обнаружение магии и смотрю, есть ли в зале что-то магическое', 'detect-1')
  assert.ok(types(detect).includes('SpellCast'), `${detect.narration} ${JSON.stringify(types(detect))}`)
  assert.match(String(detect.narration), /В 30 футах чувствуется магия: Мира: Кольцо защиты/u)
  assert.equal(types(detect).filter((type) => type === 'ResourceSpent').length, 1)
  const repeated = await say(WIZARD, 'Читаю заклинание Обнаружение магии и смотрю, есть ли в зале что-то магическое', 'detect-1')
  assert.equal(repeated.narration, detect.narration)
  const afterDetect = slots(await room(), WIZARD)
  assert.equal(afterDetect.spell_slots_1, before.spell_slots_1 - 1, 'повтор ячейку не тратит')
  assert.ok(conditionsOf(await room(), WIZARD).includes('detect-magic'))

  const unnamed = await say(WIZARD, 'Творю Опознание', 'identify-unnamed')
  assert.match(String(unnamed.narration), /Какую вещь опознаёт Мира\? Назовите её: .*Кольцо защиты/u)
  assert.deepEqual(unnamed.mechanics, [])
  // D&D 2014: жемчужину на 100 зм сервер как компонент не распознаёт — отказ без расхода.
  const identify = await say(WIZARD, 'Творю Опознание над кольцом защиты', 'identify-1')
  assert.match(String(identify.narration), /«Опознание» сейчас не сотворить: нужен материальный компонент: жемчужина/u)
  assert.deepEqual(identify.mechanics, [])
  assert.deepEqual(slots(await room(), WIZARD), afterDetect)
  const replayed = await readJournal(server, code, { useSnapshots: false })
  const head = await readJournal(server, code)
  assert.deepEqual(replayed.state.mechanics.conditions, head.state.mechanics.conditions)
  assert.deepEqual(replayed.state.mechanics.resources, head.state.mechanics.resources)
})

test('«Волшебная рука», «Фокусы» и «Понимание языков» творятся вне боя и переживают replay', { timeout: runnerTimeout(120_000) }, async (t) => {
  const code = 'SPELL-UTILITY'
  const { server, say, room } = await setup(t, code, [wizard(['mage-hand', 'prestidigitation', 'comprehend-languages'], ['comprehend-languages'])])
  const hand = await say(WIZARD, 'Колдую Волшебную руку и тянусь ею к кружке на полке', 'hand-1')
  assert.ok(types(hand).includes('SpellCast'), `${hand.narration}`)
  assert.match(String(hand.narration), /призрачная рука/u)
  assert.doesNotMatch(String(hand.narration), SKILL_CHECK)
  const tricks = await say(WIZARD, 'Творю Фокусы и чищу плащ от дорожной пыли', 'tricks-1')
  assert.deepEqual(types(tricks).filter((type) => type !== 'ActionDeclared'), ['SpellCast'])
  const tongues = await say(WIZARD, 'Читаю заклинание Понимание языков над старой надписью', 'tongues-1')
  assert.ok(types(tongues).includes('ResourceSpent'), 'заклинание 1-го круга тратит ячейку: ритуал не исполняется')
  const state = await room()
  for (const condition of ['mage-hand', 'comprehend-languages']) assert.ok(conditionsOf(state, WIZARD).includes(condition), condition)
  const replayed = await readJournal(server, code, { useSnapshots: false })
  assert.deepEqual(replayed.state.mechanics.conditions?.[WIZARD], (await readJournal(server, code)).state.mechanics.conditions?.[WIZARD])
})

test('«Опознание» без требований к компонентам называет свойства вещи и тратит ячейку', { timeout: runnerTimeout(120_000) }, async (t) => {
  const ring = await materializeCatalogItem('srd_5_2_1:ring-of-protection', { id: 'mira-ring', quantity: 1 })
  const code = 'SPELL-IDENTIFY'
  const { server, say, room } = await setup(t, code, [wizard(['identify'], ['identify'], [ring])], { rulesetId: 'srd_5_2_1' })
  const before = slots(await room(), WIZARD)
  const body = await say(WIZARD, 'Творю Опознание над кольцом защиты', 'identify-1')
  assert.ok(types(body).includes('SpellCast'), `${body.narration} ${JSON.stringify(types(body))}`)
  assert.match(String(body.narration), /«Кольцо защиты» — магическая вещь: редкость — редкий, нужна настройка/u)
  assert.match(String(body.narration), /Потрачена ячейка заклинаний/u)
  assert.equal(slots(await room(), WIZARD).spell_slots_1, before.spell_slots_1 - 1)
  const repeated = await say(WIZARD, 'Творю Опознание над кольцом защиты', 'identify-1')
  assert.equal(repeated.narration, body.narration)
  assert.equal(slots(await room(), WIZARD).spell_slots_1, before.spell_slots_1 - 1)
  const replayed = await readJournal(server, code, { useSnapshots: false })
  assert.deepEqual(replayed.state.mechanics.resources, (await readJournal(server, code)).state.mechanics.resources)
})

test('своё заклинание и нападение в одной фразе: ни одно не перехватывает другое молча', { timeout: runnerTimeout(120_000) }, async (t) => {
  const { say, room } = await setup(t, 'SPELL-ASSAULT', [wizard(['light']), fighter])
  const before = await room()
  const both = await say(WIZARD, 'Колдую Свет и бью архивиста Орена Фаля по лицу', 'both-1')
  assert.deepEqual(types(both), [], 'ни сотворения, ни нападения')
  assert.equal(both.spell_refusal?.code, 'SPELL_AND_ASSAULT', JSON.stringify(both.spell_refusal))
  assert.match(String(both.narration), /«Свет», и нападение — что сначала/u)
  assert.equal(both.turn_consumed, false)
  assert.equal((await room()).state_version, before.state_version)

  // Воин без заклинаний, «бью … заклинанием»: нападение словами не перехватывается ответом «не владеет магией».
  const fighterBlow = await say(FIGHTER, 'Бью Ларса заклинанием по голове', 'fighter-blow-1')
  assert.doesNotMatch(String(fighterBlow.narration), /не владеет магией/u)
  assert.match(String(fighterBlow.narration), /Ларс/u)

  // Без заклинания та же фраза — нападение словами, а не ответ про магию.
  const blow = await say(WIZARD, 'Бью архивиста Орена Фаля по лицу', 'blow-1')
  assert.equal(blow.spell_refusal, undefined)
  assert.ok(!types(blow).includes('SpellCast'))
  assert.ok(types(blow).some((type) => /NpcAssaulted|CombatStarted/u.test(type)), `${types(blow)} ${blow.narration}`)
})
