import assert from 'node:assert/strict'
import test from 'node:test'
import { experienceForLevel } from './kit/fixtures.mjs'
import { addPlayer, createCampaign, expectStatus, sendCommand, setupAdmin, startTestServer } from './kit/http.mjs'
import { readJournal } from './kit/journal.mjs'
import { runnerTimeout } from './shared-runner-timeout.mjs'

test('Волшебник получает уровень варвара в партии, сохраняет книгу и не открывает её соседу', {
  timeout: runnerTimeout(150_000),
}, async t => {
  const server = await startTestServer(t)
  const { client: admin } = await setupAdmin(server)
  const code = 'MULTI-PARTY'
  const known = ['light', 'sleep', 'shield', 'burning-hands', 'mage-armor', 'charm-person', 'thunderwave']
  const base = { level: 1, proficiency: 2, hp: 8, maxHp: 8, inventory: [], speed: 30, x: 1, y: 1,
    abilities: { str: 13, dex: 14, con: 14, int: 16, wis: 10, cha: 10 } }
  await createCampaign(admin, { code, state: {
    sessionCode: code, partyMemberIds: ['mage', 'ally'], activePlayerId: 'mage',
    ruleset_id: 'dnd_5e_2014', ruleset_version: '2014.1.0', engine_mode: 'enforce',
    players: [
      { ...base, id: 'mage', character: 'Ива', characterClass: 'wizard', experience: await experienceForLevel(2),
        classSkillProficiencies: ['arcana', 'history'], knownSpellIds: known, preparedSpellIds: ['sleep'] },
      { ...base, id: 'ally', character: 'Лён', characterClass: 'fighter', x: 2 },
    ], enemies: [], scene: { title: 'Двор', location: 'Двор', turn: 1,
      cells: Array.from({ length: 16 }, (_, i) => ({ x: i % 4, y: Math.floor(i / 4), type: 'floor', revealed: true })) },
    mechanics: { resources: { mage: { spell_slots_1: { current: 1, max: 2 } } } },
  } })
  const { client: owner } = await addPlayer(server, admin, code, { heroIds: ['mage'] })
  const { client: peer } = await addPlayer(server, admin, code, { heroIds: ['ally'] })
  const hero = state => state.players.find(player => player.id === 'mage')
  const view = async client => hero(expectStatus(await client.get('/api/rooms/' + code)).state)
  const command = { command_type: 'LevelUp', actor_id: 'mage', expected_level: 1, class_id: 'barbarian' }
  const send = (client, key, change = {}) => sendCommand(client, code, key, { ...command, ...change })
  expectStatus(await send(peer, 'foreign'), 403)
  assert.equal((await send(owner, 'low-wis', { class_id: 'druid' })).body?.code, 'MULTICLASS_PREREQUISITE')
  assert.equal((await view(owner)).level, 1)
  const result = expectStatus(await send(owner, 'advance'))
  assert.equal(result.authoritative_state.mechanics.resources.mage.rage.max, 2)
  assert.equal(result.authoritative_state.mechanics.resources.mage.spell_slots_1.current, 1)
  assert.equal(expectStatus(await send(owner, 'advance')).idempotent_replay, true)
  assert.equal(expectStatus(await send(owner, 'advance', { class_id: 'wizard' }), 409).code, 'IDEMPOTENCY_CONFLICT')

  const checkHero = mage => {
    assert.equal(mage.characterClass, 'wizard')
    assert.deepEqual(mage.classLevels, { wizard: 1, barbarian: 1 })
    assert.deepEqual(mage.classHistory, ['wizard', 'barbarian'])
    assert.equal(mage.level, 2)
    assert.equal(mage.maxHp, 17)
    assert.equal(mage.armor, 14)
    assert.deepEqual(mage.classSpells.wizard.preparedSpellIds, ['sleep'])
    assert.deepEqual(mage.classSpells.wizard.knownSpellIds, known)
  }
  checkHero(hero(result.authoritative_state))
  for (const restart of [false, true]) {
    if (restart) await server.restart()
    checkHero(await view(owner))
    const publicHero = await view(peer)
    assert.equal(publicHero.level, 2)
    for (const key of ['classSpells', 'knownSpellIds', 'preparedSpellIds', 'combatSpells']) {
      assert.equal(publicHero[key], undefined, key)
    }
  }
  assert.equal(expectStatus(await send(owner, 'advance')).idempotent_replay, true)
  checkHero(hero((await readJournal(server, code, { useSnapshots: false })).state))
})
