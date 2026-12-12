// Личный результат прорицания пересчитывается в проекции владельца.
// Наблюдатель с уже открытым потоком не получает ни сводку, ни её текст.
import assert from 'node:assert/strict'
import test from 'node:test'

import { materializeCatalogItem, sceneInteractionDefinition, tacticalMap } from './kit/fixtures.mjs'
import { addPlayer, createCampaign, expectStatus, sendCommand, setupAdmin, startTestServer } from './kit/http.mjs'
import { readJournal } from './kit/journal.mjs'
import { runnerTimeout } from './shared-runner-timeout.mjs'

const code = 'DIVINATION-PHB'
const caster = 'mira'
const ally = 'boren'
const spells = ['detect-magic', 'detect-poison-and-disease', 'detect-evil-and-good', 'find-traps']
const slots = (state, level = 1) => state.mechanics.resources[caster][`spell_slots_${level}`].current
const cast = (spell_id) => ({ command_type: 'CastSpell', spell_id, actor_id: caster })
const read = async (client) => {
  const body = expectStatus(await client.get(`/api/rooms/${code}`))
  return body.state ?? body
}

async function setup(t, scene = null, { role = 'cleric', known = spells, inventory = [], level = 3 } = {}) {
  const server = await startTestServer(t, { storagePrefix: 'skazanie-divination-' })
  const { client: admin } = await setupAdmin(server)
  const pouch = await materializeCatalogItem('srd_5_2_1:component-pouch', { id: 'mira-pouch', quantity: 1 })
  const ring = await materializeCatalogItem('srd_5_2_1:ring-of-protection', { id: 'boren-ring', quantity: 1 })
  const hero = { level: 3, hp: 18, maxHp: 18, armor: 12, speed: 30, proficiency: 2, abilities: { str: 10, dex: 12, con: 12, int: 12, wis: 16, cha: 10 } }
  const players = [
    { ...hero, id: caster, name: 'Мира', character: 'Мира', characterClass: role, level, knownSpellIds: known, preparedSpellIds: known, inventory: [pouch, ...inventory], x: 1, y: 1 },
    { ...hero, id: ally, name: 'Борен', character: 'Борен', characterClass: 'fighter', inventory: [ring], x: 2, y: 1 },
  ]
  const state = {
    sessionCode: code, campaign: 'Библиотека', partyName: 'Искатели', partyMemberIds: [caster, ally], activePlayerId: caster,
    ruleset_id: 'dnd_5e_2014', ruleset_version: '2014.1.0', engine_mode: 'enforce', players, messages: [],
    enemies: [],
    scene: { title: 'Библиотека', location: 'library', turn: 1, cells: Array.from({ length: 36 }, (_, i) => ({ x: i % 12, y: Math.floor(i / 12), type: 'floor', revealed: true })), ...scene },
    mechanics: {
      resources: { [caster]: { spell_slots_1: { current: 4, max: 4 }, spell_slots_2: { current: 2, max: 2 }, ...(level >= 5 ? { spell_slots_3: { current: 2, max: 2 } } : {}) } },
      conditions: { [ally]: [{ id: 'poisoned', duration: null }] },
    },
  }
  await createCampaign(admin, { code, state })
  const mira = (await addPlayer(server, admin, code, { heroIds: [caster] })).client
  const boren = (await addPlayer(server, admin, code, { heroIds: [ally] })).client
  const say = async (action, key) => expectStatus(await mira.post('/api/narrate', { campaign_id: code, actor_id: caster, action, idempotency_key: key }))
  return { server, admin, mira, boren, say }
}

async function observeRoom(server, client, signal) {
  const response = await fetch(`${server.baseUrl}/api/campaigns/${code}/stream`, {
    headers: { Cookie: client.cookie, Accept: 'text/event-stream' }, signal,
  })
  assert.equal(response.status, 200)
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
  let buffer = ''
  return async (predicate) => {
    for (;;) {
      const { done, value } = await reader.read()
      assert.equal(done, false, 'поток закрылся до получения комнаты')
      buffer += value
      const blocks = buffer.split(/\r?\n\r?\n/u)
      buffer = blocks.pop()
      for (const block of blocks) {
        if (!/^event: room$/mu.test(block)) continue
        const event = JSON.parse(block.split(/\r?\n/u).filter((line) => line.startsWith('data: ')).map((line) => line.slice(6)).join('\n'))
        if (predicate(event.state ?? event)) return event.state ?? event
      }
    }
  }
}

function assertPrivate(state) {
  assert.equal(state.divination, undefined)
  assert.doesNotMatch(JSON.stringify(state.messages), /divination:|Признаки отравления в клетке/u)
}

test('прорицание 2014 доступно только владельцу и действует полные десять минут после ритуала', { timeout: runnerTimeout(180_000) }, async (t) => {
  const { server, admin, mira, boren, say } = await setup(t)
  const before = await read(mira)
  const abort = new AbortController()
  t.after(() => abort.abort())
  const observe = await observeRoom(server, boren, AbortSignal.any([abort.signal, AbortSignal.timeout(runnerTimeout(90_000))]))
  const poison = cast('detect-poison-and-disease')
  const denied = await sendCommand(boren, code, 'forbidden', poison)
  assert.equal(denied.status, 403)
  assert.equal(slots(await read(mira)), slots(before))
  const words = 'Творю ритуалом Обнаружение болезней и яда'
  const first = await say(words, 'detect-ritual')
  assert.equal(first.mechanics?.find((event) => event.event_type === 'SpellCast')?.payload.ritual, true, first.narration)
  assert.doesNotMatch(first.narration, /Борен|\(2, 1\)/u)
  const mine = await read(mira)
  assert.deepEqual(mine.divination, { spell_id: 'detect-poison-and-disease', signals: [{ kind: 'poisoned', x: 2, y: 1 }] })
  assert.ok(mine.messages.some((message) => message.text.includes('Признаки отравления в клетке')))
  assert.equal(slots(mine), slots(before))
  assert.equal(mine.mechanics.world_time.elapsed_minutes, 10)
  assertPrivate(await read(boren))
  assertPrivate(await observe((room) => room.mechanics?.conditions?.[caster]?.some((effect) => effect.id === 'detect-poison-and-disease')))
  abort.abort()
  const repeat = await say(words, 'detect-ritual')
  assert.equal(repeat.narration, first.narration)
  assert.equal((await read(mira)).mechanics.world_time.elapsed_minutes, 10)
  await server.restart()
  assert.deepEqual((await read(mira)).divination, mine.divination)
  assertPrivate(await read(boren))
  const tick = (amount) => sendCommand(admin, code, `time-${amount}`, { command_type: 'AdvanceTime', actor_id: caster, amount, unit: 'minute' })
  expectStatus(await tick(9))
  assert.deepEqual((await read(mira)).divination, mine.divination)
  expectStatus(await tick(1))
  assert.equal((await read(mira)).divination, undefined)
  const magic = await say('Творю Обнаружение магии', 'magic')
  assert.doesNotMatch(magic.narration, /Борен|Кольцо защиты/u)
  assert.deepEqual((await read(mira)).divination, { spell_id: 'detect-magic', signals: [{ kind: 'magic' }] })
  assertPrivate(await read(boren))
  const panel = cast('detect-evil-and-good')
  expectStatus(await sendCommand(mira, code, 'scan', panel))
  assert.deepEqual((await read(mira)).divination, { spell_id: 'detect-evil-and-good', signals: [] })
  expectStatus(await sendCommand(mira, code, 'scan', panel))
  assert.equal(slots(await read(mira)), slots(before) - 2)
  const conflict = await sendCommand(mira, code, 'scan', poison)
  assert.equal(conflict.status, 409)
  const replay = await readJournal(server, code, { useSnapshots: false })
  const head = await readJournal(server, code)
  assert.deepEqual(replay.state.mechanics.conditions, head.state.mechanics.conditions)
  assert.deepEqual(replay.state.mechanics.resources, head.state.mechanics.resources)
  assert.equal(head.events.filter((event) => event.event_type === 'SpellCast').length, 3)
})

test('поиск ловушек словами и с панели предупреждает только заклинателя и не обезвреживает ловушку', { timeout: runnerTimeout(120_000) }, async (t) => {
  const chest = { id: 'prop-chest', assetId: 'chest', x: 4.5, y: 1.5, footprint: [{ x: 4, y: 1 }], interactive: true }
  const seed = 'container-9'
  const definition = await sceneInteractionDefinition({ mapSeed: seed, props: [chest], propId: chest.id })
  assert.equal(definition.trap?.damage?.type, 'piercing')
  const scene = await tacticalMap({ width: 8, height: 4, locationId: 'library', seed, fill: { passable: true, revealed: true, material: 'stone' } }).prop(chest).build()
  const { server, mira, boren, say } = await setup(t, scene)
  const danger = /ловушк.*колющ/iu
  const peek = (room) => room.messages.filter((entry) => danger.test(entry.text))
  const scan = cast('find-traps')
  const before = await read(mira)
  const panel = expectStatus(await sendCommand(mira, code, 'search-chest', scan))
  const personal = panel.mechanics.find((event) => event.event_type === 'SpellCast')
  assert.equal(personal?.visibility, 'specific_player')
  assert.deepEqual(personal?.payload.trap_sense, { version: 1, danger: 'piercing' })
  assert.doesNotMatch(JSON.stringify(personal.payload.trap_sense), /prop-chest|chest|dc|1d4|footprint/iu)
  expectStatus(await sendCommand(mira, code, 'search-chest', scan))
  assert.equal(peek(await read(mira)).length, 1)
  assert.equal(peek(await read(boren)).length, 0)
  const named = await say('Творю Поиск ловушек', 'search-again')
  assert.match(named.narration, danger)
  assert.doesNotMatch(named.narration, /сундук|prop-chest|клетк|СЛ \d|1к4/iu)
  const after = await read(mira)
  assert.equal(slots(after, 2), slots(before, 2) - 2)
  assert.equal(peek(after).length, 2)
  assert.equal(peek(await read(boren)).length, 0)
  const replay = await readJournal(server, code, { useSnapshots: false })
  assert.equal(replay.events.filter((event) => event.event_type === 'SpellCast').length, 2)
  assert.ok(!replay.state.mechanics.scene_interactions?.[chest.id]?.trap_detected)
  assert.ok(!replay.state.mechanics.scene_interactions?.[chest.id]?.opened)
  await server.restart()
  assert.equal(peek(await read(mira)).length, 2)
  assert.equal(peek(await read(boren)).length, 0)
})

test('опознание с панели показывает собственные чары и отклоняет чужой предмет до расхода', { timeout: runnerTimeout(120_000) }, async (t) => {
  const pearl = await materializeCatalogItem('srd_5_2_1:material-pearl-100gp', { id: 'mira-pearl', quantity: 1 })
  const { mira, boren, say } = await setup(t, null, { role: 'wizard', known: ['identify', 'see-invisibility'], inventory: [pearl] })
  const before = await read(mira)
  const rejected = await sendCommand(mira, code, 'identify-other', { ...cast('identify'), item_id: 'boren-ring' })
  assert.equal(rejected.body.code, 'IDENTIFY_ITEM_REQUIRED')
  const untouched = await read(mira)
  assert.equal(slots(untouched), slots(before))
  assert.equal(untouched.mechanics.world_time.elapsed_minutes, 0)
  expectStatus(await sendCommand(mira, code, 'sight', cast('see-invisibility')))
  const identified = expectStatus(await sendCommand(mira, code, 'my-spells', cast('identify')))
  const report = identified.mechanics.find((event) => event.event_type === 'SpellCast')?.payload.identification
  assert.deepEqual(report, { version: 1, subject: 'caster', spells: ['Видение невидимого'] })
  const repeated = expectStatus(await sendCommand(mira, code, 'my-spells', cast('identify')))
  assert.equal(repeated.idempotent_replay, true)
  const personal = await say('Творю ритуалом Опознание на себе', 'identify-again')
  assert.match(personal.narration, /На вас.*Видение невидимого.*11 минут/u)
  const after = await read(mira)
  assert.equal(after.mechanics.world_time.elapsed_minutes, 12)
  assert.equal(slots(after), slots(before) - 1)
  assert.equal(slots(after, 2), slots(before, 2) - 1)
  assert.equal(after.messages.filter((entry) => entry.text.includes('На вас действуют следующие чары')).length, 2)
  assert.doesNotMatch(JSON.stringify((await read(boren)).messages), /На вас действуют следующие чары/u)
})

test('«Тишина» ритуалом вне боя и свет с панели занимают выбранные клетки до истечения срока', { timeout: runnerTimeout(120_000) }, async (t) => {
  const { mira, admin, say } = await setup(t, null, { level: 5, known: ['silence', 'daylight', 'detect-magic'] })
  const before = await read(mira)
  const silence = await say('Творю ритуалом Тишину здесь', 'ritual-silence')
  assert.equal(silence.mechanics?.find((event) => event.event_type === 'SpellCast')?.payload.ritual, true, silence.narration)
  assert.equal(slots(await read(mira), 2), slots(before, 2))
  const blocked = await sendCommand(mira, code, 'silent-cast', cast('detect-magic'))
  assert.equal(blocked.body.code, 'SPELL_VERBAL_COMPONENT_BLOCKED')
  assert.equal(slots(await read(mira)), slots(before))
  const time = (amount) => sendCommand(admin, code, `advance-${amount}`, { command_type: 'AdvanceTime', actor_id: caster, amount, unit: 'minute' })
  expectStatus(await time(10))
  expectStatus(await sendCommand(mira, code, 'day', { ...cast('daylight'), to: { x: 5, y: 1 } }))
  const lit = await read(mira)
  const sun = lit.mechanics.active_effects.find((area) => area.spell_id === 'daylight')
  assert.deepEqual(sun?.center, { x: 5, y: 1 })
  assert.equal(sun?.radius_feet, 60)
  assert.equal(slots(lit, 3), slots(before, 3) - 1)
  expectStatus(await time(60))
  assert.ok(!(await read(mira)).mechanics.active_effects.some((area) => area.spell_id === 'daylight'))
})

test('друид указывает собственный посох в заявке с названием «Дубинки» в кавычках и без них', { timeout: runnerTimeout(120_000) }, async (t) => {
  const staff = await materializeCatalogItem('srd_5_2_1:quarterstaff', { id: 'my-staff', equipped: true, quantity: 1 })
  const { say, mira, server } = await setup(t, null, { role: 'druid', known: ['shillelagh'], inventory: [staff] })
  const before = await read(mira)
  const missing = await say('Творю «Дубинка»', 'staff-absent')
  assert.equal(missing.spell_refusal?.code, 'SPELL_DETAIL_REQUIRED', missing.narration)
  assert.deepEqual(missing.mechanics, [])
  const question = await say('Творю «Дубинка» на свой боевой посох?', 'staff-question')
  assert.ok(!question.mechanics.some((event) => event.event_type === 'SpellCast'), question.narration)
  const phrases = ['Творю Дубинка на боевой посох', 'Творю заклинание «Дубинка» на свой боевой посох']
  for (const [index, phrase] of phrases.entries()) {
    const body = await say(phrase, `staff-${index}`)
    const spell = body.mechanics.find((event) => event.event_type === 'SpellCast')
    assert.equal(spell?.payload?.spell_id, 'shillelagh', body.narration)
    assert.equal(spell.payload.item_id, staff.id)
    assert.equal((await say(phrase, `staff-${index}`)).state_version, body.state_version)
  }
  assert.equal(slots(await read(mira)), slots(before))
  const replay = await readJournal(server, code, { useSnapshots: false })
  assert.equal(replay.events.filter((event) => event.event_type === 'SpellCast').length, 2)
})
