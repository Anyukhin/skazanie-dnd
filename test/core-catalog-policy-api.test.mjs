import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import { pilotImportDocument } from './kit/astohan-pilot.mjs'
import { buildCombatLabState, replayEvents, resolveCommand, serverCall } from './kit/fixtures.mjs'
import { addPlayer, createCampaign, expectStatus, registerUser, sendCommand, setupAdmin, startTestServer } from './kit/http.mjs'
import { runnerTimeout } from './shared-runner-timeout.mjs'

const classic = 'dnd_5e_2014'
const modern = 'srd_5_2_1'
const policyId = 'phb-2014-core-v1'
const catalogUrl = `/api/rulesets/${classic}/character-creation`
const strictCatalog = `${catalogUrl}?catalog_policy_id=${policyId}`
const room = async (client, code) => expectStatus(await client.get(`/api/rooms/${code}`)).state
const bootstrap = { rulesetId: classic, worldTemplateId: 'astohan-plains', campaignMode: 'adventure', startLevel: 3, slotCount: 2 }
const visible = state => serverCall('campaignStateForViewer', state, { role: 'player' }, 'hero-1')

test('Базовый каталог различает книгу и класс, прежний каталог не меняется', { timeout: runnerTimeout(90_000) }, async t => {
  const server = await startTestServer(t, { storagePrefix: 'skazanie-core-catalog-' })
  const { client } = await setupAdmin(server)
  const legacy = expectStatus(await client.get(catalogUrl))
  assert.equal(legacy.catalog_policy, undefined)
  const catalog = expectStatus(await client.get(strictCatalog))
  const policy = catalog.catalog_policy
  assert.equal(policy.id, policyId)
  assert.equal(new Set(policy.spell_ids).size, 307)
  assert.equal(new Set(policy.subclass_ids).size, 40)
  assert.equal(policy.feature_ids.length, 38)
  assert.equal(catalog.phb.feats.length, 42)
  assert.ok(policy.class_spell_ids.cleric.includes('revivify'))
  assert.ok(!policy.class_spell_ids.druid.includes('revivify'))
  assert.ok(!policy.class_spell_ids.bard.includes('aid'))
  assert.ok(!policy.spell_ids.includes('silvery-barbs'))
  assert.ok(policy.class_action_ids.includes('fighter-indomitable'))
  assert.ok(!policy.class_action_ids.includes('rogue-tochnoe-pritselivanie'))
  const choices = data => data.classes.find(entry => entry.id === 'fighter').subclasses.map(entry => entry.id)
  assert.equal(choices(catalog).length, 3)
  assert.ok(choices(legacy).length > 3)
  assert.deepEqual(choices(expectStatus(await client.get(catalogUrl))), choices(legacy))
  for (const url of [strictCatalog.replace(classic, modern), strictCatalog.replace(policyId, 'future'), strictCatalog + '&catalog_policy_id=other']) {
    assert.equal(expectStatus(await client.get(url), 400).code, 'CATALOG_POLICY_INVALID')
  }
})

test('Метка выдаётся только новому Асстохану 2014, не переносится между редакциями и переживает перезапуск', { timeout: runnerTimeout(180_000) }, async t => {
  const server = await startTestServer(t, { storagePrefix: 'skazanie-core-world-' })
  const { client: admin } = await setupAdmin(server)
  const { client: owner } = await registerUser(server)
  const code = 'CORE-ASTOHAN'
  const created = await createCampaign(owner, { code, bootstrap })
  assert.equal(created.state.catalog_policy_id, policyId)
  const { client: guest } = await addPlayer(server, owner, code, { heroIds: ['hero-slot-2'] })
  assert.equal((await room(guest, code)).catalog_policy_id, policyId)
  const settings = `/api/campaigns/${code}/settings`
  expectStatus(await guest.patch(settings, { rulesetId: modern, idempotency_key: 'guest-switch' }), 403)
  for (const [rulesetId, expected] of [[modern, undefined], [classic, policyId]]) {
    expectStatus(await owner.patch(settings, { rulesetId, idempotency_key: 'switch-' + rulesetId }))
    const state = await room(owner, code)
    assert.equal(state.ruleset_id, rulesetId)
    assert.equal(state.catalog_policy_id, expected)
  }
  const houseRules = { 'house:bg3-opening-strike': false, 'house:bg3-spell-hands': false }
  expectStatus(await owner.patch(settings, { houseRules, idempotency_key: 'disable-bg3' }))
  const clean = await room(owner, code)
  for (const id of Object.keys(houseRules)) assert.ok(!clean.enabled_house_rules.includes(id))
  assert.equal(clean.catalog_policy_id, policyId)

  const catalog = expectStatus(await owner.get(strictCatalog))
  const fighter = JSON.parse(readFileSync(new URL('../data/astohan-pilot-builds-v1.json', import.meta.url), 'utf8')).builds.find(recipe => recipe.class === 'fighter')
  const actor_id = 'hero-slot-1'
  const run = (key, command) => sendCommand(owner, code, key, { actor_id, ...command })
  const document = pilotImportDocument(catalog, fighter, 'Нина')
  expectStatus(await run('import', { command_type: 'ImportCharacter', document }))
  for (const level of [1, 2]) expectStatus(await run('raise-' + level, { command_type: 'LevelUp', expected_level: level }))
  const choices = { command_type: 'SetCharacterChoices', subclass: 'Чемпион', class_skill_proficiencies: fighter.class_skills, selected_feature_ids: fighter.features }
  for (const [key, change] of [['style', { selected_feature_ids: ['fighting-style-blind'] }], ['subclass', { subclass: 'Кавалерист' }]]) {
    assert.equal(expectStatus(await run(key, { ...choices, ...change }), 400).code, 'CHARACTER_CHOICE_NOT_ALLOWED')
  }
  expectStatus(await run('class', choices))
  assert.equal(expectStatus(await run('class', choices)).idempotent_replay, true)
  const before = await room(owner, code)
  assert.equal(before.players[0].subclass, 'Чемпион')
  assert.equal(before.players[0].level, 3)

  for (const [otherCode, options] of [['CORE-2024', { ...bootstrap, rulesetId: modern }], ['CORE-OTHER', { rulesetId: classic, slotCount: 1 }]]) {
    const world = await createCampaign(owner, { code: otherCode, bootstrap: options })
    assert.equal(world.state.catalog_policy_id, undefined)
  }
  const forged = await createCampaign(owner, { code: 'CORE-FORGED', bootstrap: { ...bootstrap, catalog_policy_id: policyId }, status: 400 })
  assert.equal(forged.code, 'RULESET_FIELDS_SERVER_OWNED')
  const old = await lab('rogue')
  old.campaignConcept = { world_template_id: 'astohan-plains' }
  await createCampaign(admin, { code: 'CORE-IMPORT', state: old })
  await server.restart()
  const loaded = await room(owner, code)
  assert.equal(loaded.catalog_policy_id, policyId)
  assert.deepEqual(loaded.players[0].selectedFeatureIds, before.players[0].selectedFeatureIds)
  const loadedOld = await room(admin, 'CORE-IMPORT')
  assert.equal(loadedOld.catalog_policy_id, undefined)
  assert.ok(loadedOld.players[0].combatActions.some(card => card.id === 'steady-aim'))
})

async function lab(classId) {
  return buildCombatLabState({
    mapId: 'forest-clearing',
    party: [{ source: 'class', classId, level: 12, x: 1, y: 4 }],
    enemies: [{ monsterId: 'dnd_5e_2014:monster:zombie', x: 4, y: 4 }],
  })
}

const resolve = (state, command) => resolveCommand({ actor_id: 'hero-1', server_authoritative: true, ...command }, state, {
  fixed: 15, context: { allowedActorIds: ['hero-1'], serverAuthoritativeCombat: true },
})

test('Одинаковые листы в двух режимах не делят возможности, прямой вызов не обходит фильтр', { timeout: runnerTimeout(90_000) }, async () => {
  const actor_id = 'hero-1'
  for (const [classId, action_id] of [['rogue', 'steady-aim'], ['cleric', 'divine-spark'], ['barbarian', 'instinctive-pounce'], ['ranger', 'favored-foe']]) {
    const legacy = await lab(classId)
    Object.assign(legacy.mechanics.combat, {
      active: true, round: 1, active_index: 0,
      initiative: [{ actor_id }, { actor_id: legacy.enemies[0].id }],
      action_economy: { [actor_id]: { action: true, bonus_action: true, reaction: true } },
    })
    const core = { ...legacy, catalog_policy_id: policyId }
    const offers = async state => (await visible(state)).players[0].combatActions.some(card => card.id === action_id)
    assert.ok(await offers(legacy), classId)
    assert.ok(!await offers(core), classId)
    const use = { command_type: 'UseCombatAction', action_id }
    await assert.rejects(resolve(core, use), { code: 'COMBAT_ACTION_NOT_AVAILABLE' })
    if (classId === 'rogue') {
      const old = await resolve(legacy, use)
      assert.deepEqual(await replayEvents(legacy, old.events), old.state)
      assert.equal(old.state.mechanics.combat.action_economy[actor_id].bonus_action, false)
      const normal = await resolve(core, { ...use, action_id: 'cunning-dash' })
      assert.deepEqual(await replayEvents(core, normal.events), normal.state)
      assert.equal(normal.state.catalog_policy_id, policyId)
    }
    if (classId === 'ranger') {
      const view = await visible(core)
      assert.equal(view.mechanics.resources[actor_id].favored_foe, undefined)
      assert.equal(view.players[0].characterSheet.class_resources.maximums.favored_foe, undefined)
    }
  }
})

test('Заклинания PHB из расширенного списка и чужих книг не проходят выбор и применение', { timeout: runnerTimeout(90_000) }, async () => {
  const legacy = await lab('druid')
  const actor = legacy.players[0]
  actor.preparedSpellIds = ['revivify', 'absorb-elements', 'moonbeam']
  const core = { ...legacy, catalog_policy_id: policyId }
  const ids = async state => (await visible(state)).players[0].combatSpells.map(spell => spell.id)
  const base = await ids(core)
  assert.ok(base.includes('moonbeam'))
  const choose = id => ({ command_type: 'SetSpellSelections', known_spell_ids: ['produce-flame'], prepared_spell_ids: [id] })
  const normal = await resolve(core, choose('moonbeam'))
  assert.deepEqual(normal.state.players[0].preparedSpellIds, ['moonbeam'])
  assert.deepEqual(await replayEvents(core, normal.events), normal.state)
  for (const spell_id of ['revivify', 'absorb-elements']) {
    assert.ok((await ids(legacy)).includes(spell_id))
    assert.ok(!base.includes(spell_id))
    const old = await resolve(legacy, choose(spell_id))
    assert.deepEqual(old.state.players[0].preparedSpellIds, [spell_id])
    assert.deepEqual(await replayEvents(legacy, old.events), old.state)
    await assert.rejects(resolve(core, choose(spell_id)), { code: 'SPELL_SELECTION_NOT_ALLOWED' })
    await assert.rejects(resolve(core, { command_type: 'CastSpell', spell_id }), { code: 'SPELL_NOT_AVAILABLE' })
  }
})

test('Ритуальная книга даёт воину право на ритуал вне списка класса без обычного наложения', { timeout: runnerTimeout(90_000) }, async () => {
  const state = await lab('fighter')
  state.catalog_policy_id = policyId
  state.players[0].inventory = []
  state.players[0].creationBenefits = { ritual_book: { source: 'ritual-caster', class_key: 'wizard', ability: 'int', rituals: ['detect-magic'] } }
  const cast = { command_type: 'CastSpell', spell_id: 'detect-magic' }
  await assert.rejects(resolve(state, cast), { code: 'SPELL_NOT_AVAILABLE' })
  const ritual = await resolve(state, { ...cast, as_ritual: true })
  assert.ok(ritual.events.some(event => event.event_type === 'SpellCast' && event.payload.ritual))
  assert.ok(!ritual.events.some(event => event.event_type === 'ResourceSpent'))
  assert.deepEqual(await replayEvents(state, ritual.events), ritual.state)
})
