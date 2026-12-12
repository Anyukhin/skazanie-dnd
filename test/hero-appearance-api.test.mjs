import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import { pilotImportDocument } from './kit/astohan-pilot.mjs'
import { normalizeCampaignState } from './kit/fixtures.mjs'
import { addPlayer, createCampaign, expectStatus, registerUser, sendCommand, setupAdmin, startTestServer } from './kit/http.mjs'
import { readJournal } from './kit/journal.mjs'
import { runnerTimeout } from './shared-runner-timeout.mjs'

const first = 'hero-slot-1'
const second = 'hero-slot-2'
const look = {
  version: 1, heightCm: 145, build: 'slim', face: 'angular', hair: 'braid',
  beard: 'none', skinTone: 'bronze', hairColor: 'copper', eyeColor: 'grey',
}
const other = { ...look, heightCm: 205, face: 'round', build: 'sturdy', hair: 'bald', beard: 'braided' }
const room = async (client, code) => expectStatus(await client.get(`/api/rooms/${code}`)).state
const hero = (state, id) => state.players.find(player => player.id === id)

function assertLook(state, id, expected) {
  assert.deepEqual(hero(state, id).appearanceV1, expected)
  assert.deepEqual(state.actor_appearances[id].customization, expected)
}

test('Два героя Асстохана сохраняют свою внешность после смены брони, повышения и перезапуска', { timeout: runnerTimeout(120_000) }, async t => {
  const server = await startTestServer(t, { storagePrefix: 'skazanie-appearance-' })
  const { client: admin } = await setupAdmin(server)
  const { client: owner } = await registerUser(server)
  const code = 'LOOK-2014'
  const bootstrap = { rulesetId: 'dnd_5e_2014', worldTemplateId: 'astohan-plains', campaignMode: 'adventure', startLevel: 2, slotCount: 2 }
  const { state } = await createCampaign(owner, { code, bootstrap })
  const { client: guest } = await addPlayer(server, owner, code, { heroIds: [second] })
  const picker = '/api/campaigns?view=picker'
  const ownHeroes = async client => expectStatus(await client.get(picker)).campaigns.find(card => card.code === code).ownHeroes
  assert.deepEqual(await ownHeroes(owner), [{ id: first, characterSetupRequired: true }])
  assert.deepEqual(await ownHeroes(guest), [{ id: second, characterSetupRequired: true }])
  assert.equal(expectStatus(await owner.get('/api/campaigns')).campaigns[0].ownHeroes, undefined)
  const url = '/api/rulesets/dnd_5e_2014/character-creation'
  assert.equal(expectStatus(await owner.get(url)).appearanceVersion, 1)
  assert.equal(state.catalog_policy_id, 'phb-2014-core-v1')
  const catalog = expectStatus(await owner.get(`${url}?catalog_policy_id=${state.catalog_policy_id}`))
  assert.equal(catalog.appearanceVersion, 1)
  const recipes = JSON.parse(readFileSync(new URL('../data/astohan-pilot-builds-v1.json', import.meta.url), 'utf8'))
  const fighter = recipes.builds.find(recipe => recipe.class === 'fighter')
  const create = (client, id, key, appearance) => {
    const document = pilotImportDocument(catalog, fighter, id === first ? 'Элла' : 'Бран')
    document.character.appearanceV1 = appearance
    return sendCommand(client, code, key, { command_type: 'ImportCharacter', actor_id: id, document })
  }
  assert.equal(expectStatus(await create(guest, first, 'wrong-owner', other), 403).code, 'ACTOR_FORBIDDEN')
  const created = expectStatus(await create(owner, first, 'first-look', look))
  assertLook(created.authoritative_state, first, look)
  assert.equal(expectStatus(await create(owner, first, 'first-look', look)).idempotent_replay, true)
  assert.equal(expectStatus(await create(owner, first, 'first-look', other), 409).code, 'IDEMPOTENCY_CONFLICT')
  const both = expectStatus(await create(guest, second, 'second-look', other)).authoritative_state
  assert.deepEqual(await ownHeroes(admin), [])
  for (const [client, id, appearance] of [[owner, first, look], [guest, second, other]]) {
    const cards = await ownHeroes(client)
    assert.deepEqual(cards.map(card => card.id), [id])
    assert.deepEqual(cards[0].appearanceV1, appearance)
    assert.equal(cards[0].character, hero(both, id).character)
    assert.equal(cards[0].characterClass, 'fighter')
    assert.equal(cards[0].level, 1)
    assert.equal(cards[0].characterSetupStage, 'leveling')
    assert.ok(!('inventory' in cards[0]) && !('abilities' in cards[0]))
  }
  for (const key of ['abilities', 'hp', 'armor', 'speed', 'proficiency', 'footprint']) {
    assert.deepEqual(hero(both, first)[key], hero(both, second)[key], key)
  }
  for (const [client, id] of [[owner, first], [guest, second]]) {
    const visible = await room(client, code)
    assertLook(visible, first, look)
    assertLook(visible, second, other)
    const raised = expectStatus(await sendCommand(client, code, 'raise-' + id, { command_type: 'LevelUp', actor_id: id, expected_level: 1 }))
    assert.equal(hero(raised.authoritative_state, id).level, 2)
  }
  assert.equal(expectStatus(await create(owner, first, 'replace', other), 400).code, 'CHARACTER_ALREADY_CREATED')
  const armor = hero(both, first).inventory.find(item => item.catalog_id === 'srd_5_2_1:chain-mail' && item.equipped)
  assert.ok(armor)
  const unequipped = expectStatus(await sendCommand(owner, code, 'armor', { command_type: 'EquipItem', actor_id: first, item_id: armor.id, equipped: false }))
  assertLook(unequipped.authoritative_state, first, look)
  assert.ok(hero(unequipped.authoritative_state, first).armor < hero(both, first).armor)
  await server.restart()
  for (const client of [owner, guest]) {
    const restored = await room(client, code)
    assertLook(restored, first, look)
    assertLook(restored, second, other)
    assert.equal(hero(restored, first).level, 2)
  }
  assert.equal(expectStatus(await create(owner, first, 'first-look', look)).idempotent_replay, true)
  assert.equal((await ownHeroes(owner))[0].level, 2)
  assert.equal((await ownHeroes(owner))[0].characterSetupRequired, undefined)
  const cookie = guest.cookie
  expectStatus(await guest.post('/api/auth/logout', {}))
  expectStatus(await guest.get(picker, { cookie }), 401)
  const journal = await readJournal(server, code, { useSnapshots: false })
  const imports = journal.events.filter(event => event.event_type === 'CharacterImported')
  assert.deepEqual(imports.map(event => event.payload.patch.appearanceV1), [look, other])
  const normalized = await normalizeCampaignState(journal.state)
  for (const [id, expected] of [[first, look], [second, other]]) {
    assert.deepEqual(hero(journal.state, id).appearanceV1, expected)
    assert.deepEqual(hero(normalized, id).appearanceV1, expected)
  }
})

test('SRD 5.2.1 отклоняет подмену параметров внешности и воспроизводит старый импорт без неё', { timeout: runnerTimeout(90_000) }, async t => {
  const server = await startTestServer(t, { storagePrefix: 'skazanie-appearance-legacy-' })
  await setupAdmin(server)
  const { client: owner } = await registerUser(server)
  const code = 'LOOK-2024'
  await createCampaign(owner, { code, bootstrap: { rulesetId: 'srd_5_2_1', slotCount: 2 } })
  const { client: guest } = await addPlayer(server, owner, code, { heroIds: [second] })
  assert.equal(expectStatus(await owner.get('/api/health')).characterCreation.appearanceVersion, 1)
  assert.equal(expectStatus(await owner.get('/api/rulesets/srd_5_2_1/character-creation')).appearanceVersion, 1)
  const abilities = { str: 15, dex: 14, con: 13, int: 12, wis: 10, cha: 8 }
  const character = {
    character: 'Мира', characterClass: 'fighter', species: 'Человек', level: 1, experience: 0, abilities, baseSpeed: 30,
    abilityGeneration: {
      policyId: 'skazanie.character-abilities.standard-array', policyVersion: 1, method: 'standard_array', baseScores: abilities,
      originBonusProfileId: 'none', originBonuses: { str: 0, dex: 0, con: 0, int: 0, wis: 0, cha: 0 }, speciesOptionId: 'human',
    },
    classSkillProficiencies: ['athletics', 'perception'], selectedFeatureIds: ['fighting-style-defense'],
  }
  const create = (client, id, key, fields) => sendCommand(client, code, key, {
    command_type: 'ImportCharacter', actor_id: id, document: { schema: 'skazanie.character', schema_version: 1, character: fields },
  })
  const invalid = [
    { version: 2 }, { heightCm: 144 }, { heightCm: 206 }, { heightCm: 172.5 }, { heightCm: '175' },
    { face: 'unknown' }, { hair: '../hair.glb' }, { beard: undefined }, { skinTone: '#ffffff' },
    { eyeColor: '<svg>' }, { hairColor: ['brown'] }, { build: 'large' }, { armor: 40 },
  ].map(change => ({ ...look, ...change }))
  invalid.push(null, [], 'custom')
  for (const [i, appearanceV1] of invalid.entries()) {
    const failure = expectStatus(await create(owner, first, 'reject-' + i, { ...character, appearanceV1 }), 400)
    assert.equal(failure.code, 'IMPORT_APPEARANCE_INVALID')
  }
  assert.equal(hero(await room(owner, code), first).characterSetupRequired, true)
  const legacy = expectStatus(await create(owner, first, 'old', character)).authoritative_state
  assertLook(legacy, first, undefined)
  const next = expectStatus(await create(guest, second, 'new', { ...character, character: 'Эрин', appearanceV1: look })).authoritative_state
  assertLook(next, second, look)
  await server.restart()
  assertLook(await room(guest, code), first, undefined)
  assertLook(await room(owner, code), second, look)
  const replay = await readJournal(server, code, { useSnapshots: false })
  const imports = replay.events.filter(event => event.event_type === 'CharacterImported')
  assert.equal(imports.length, 2)
  assert.ok(!Object.hasOwn(imports[0].payload.patch, 'appearanceV1'))
  assert.ok(!Object.hasOwn(hero(replay.state, first), 'appearanceV1'))
  assert.deepEqual(hero(replay.state, second).appearanceV1, look)
})
