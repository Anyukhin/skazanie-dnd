import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import { pilotImportDocument } from './kit/astohan-pilot.mjs'
import { buildCombatLabState, replayEvents, resolveCommand, serverBatch, serverCall } from './kit/fixtures.mjs'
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
  assert.equal(new Set(policy.subclass_ids).size, 114)
  assert.equal(policy.feature_ids.length, 38)
  assert.equal(catalog.phb.feats.length, 42)
  assert.ok(policy.class_spell_ids.cleric.includes('revivify'))
  assert.ok(!policy.class_spell_ids.druid.includes('revivify'))
  assert.ok(!policy.class_spell_ids.bard.includes('aid'))
  assert.ok(!policy.spell_ids.includes('silvery-barbs'))
  assert.ok(policy.class_action_ids.includes('fighter-indomitable'))
  assert.ok(!policy.class_action_ids.includes('rogue-tochnoe-pritselivanie'))
  const choices = data => data.classes.find(entry => entry.id === 'fighter').subclasses.map(entry => entry.id)
  assert.equal(choices(catalog).length, 10)
  assert.deepEqual(choices(catalog), choices(legacy))
  for (const [id, count] of Object.entries({ cleric: 14, sorcerer: 8, warlock: 9, monk: 10 })) {
    assert.equal(catalog.classes.find(entry => entry.id === id).subclasses.length, count)
  }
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
  const baseScores = { str: 10, dex: 12, con: 13, int: 8, wis: 15, cha: 14 }
  const cleric = { schema: catalog.import_schema, schema_version: catalog.import_schema_version, character: {
    character: 'Зоя', characterClass: 'cleric', subclass: 'Домен кузни', species: 'Человек', background: 'Прислужник', backgroundId: 'acolyte',
    phbCreation: { schema_version: 1, classChoices: { subclass: 'Домен кузни' } }, level: 1, experience: 0,
    abilities: Object.fromEntries(Object.entries(baseScores).map(([id, value]) => [id, value + 1])),
    abilityGeneration: { policyId: catalog.ability_policy.policy_id, policyVersion: catalog.ability_policy.policy_version,
      method: 'standard_array', baseScores, originBonusProfileId: 'human',
      originBonuses: { str: 1, dex: 1, con: 1, int: 1, wis: 1, cha: 1 }, speciesOptionId: 'human' },
    speciesChoices: { 'extra-language': ['dwarvish'] }, backgroundChoices: { tools: [], languages: ['elvish', 'draconic'] },
    starterEquipmentChoices: { armor: ['scale-mail'], weapon: ['mace'], 'ranged-or-simple': ['javelin'], pack: ['priests-pack'] },
    baseSpeed: 30, hitPointIncreases: [], classSkillProficiencies: ['medicine', 'history'],
    selectedFeatureIds: [], knownSpellIds: ['light', 'mending', 'guidance'], preparedSpellIds: ['healing-word'],
  } }
  expectStatus(await sendCommand(guest, code, 'forge', { actor_id: 'hero-slot-2', command_type: 'ImportCharacter', document: cleric }))
  const forge = (await room(guest, code)).players.find(hero => hero.id === 'hero-slot-2')
  assert.equal(forge.subclass, 'Домен кузни')
  assert.deepEqual(forge.preparedSpellIds, ['healing-word'])
  const fighter = JSON.parse(readFileSync(new URL('../data/astohan-pilot-builds-v1.json', import.meta.url), 'utf8')).builds.find(recipe => recipe.class === 'fighter')
  const actor_id = 'hero-slot-1'
  const run = (key, command) => sendCommand(owner, code, key, { actor_id, ...command })
  const document = pilotImportDocument(catalog, fighter, 'Нина')
  expectStatus(await run('import', { command_type: 'ImportCharacter', document }))
  for (const level of [1, 2]) expectStatus(await run('raise-' + level, { command_type: 'LevelUp', expected_level: level }))
  const choices = { command_type: 'SetCharacterChoices', subclass: 'Кавалерист', class_skill_proficiencies: fighter.class_skills, selected_feature_ids: fighter.features }
  for (const [key, change] of [['style', { selected_feature_ids: ['fighting-style-blind'] }], ['subclass', { subclass: 'Путь милосердия' }]]) {
    assert.equal(expectStatus(await run(key, { ...choices, ...change }), 400).code, 'CHARACTER_CHOICE_NOT_ALLOWED')
  }
  expectStatus(await run('class', choices))
  assert.equal(expectStatus(await run('class', choices)).idempotent_replay, true)
  const before = await room(owner, code)
  assert.equal(before.players[0].subclass, 'Кавалерист')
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
  assert.equal(loaded.players[0].subclass, before.players[0].subclass)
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

test('Путь милосердия в Асстохане сохраняется до 12 уровня и не открывает чужие умения', { timeout: runnerTimeout(180_000) }, async t => {
  const server = await startTestServer(t, { storagePrefix: 'skazanie-core-monk-' })
  await setupAdmin(server)
  const { client } = await registerUser(server)
  const code = 'CORE-MONK'
  await createCampaign(client, { code, bootstrap: { ...bootstrap, startLevel: 12, slotCount: 1 } })
  const catalog = expectStatus(await client.get(strictCatalog))
  const monk = JSON.parse(readFileSync(new URL('../data/astohan-pilot-builds-v1.json', import.meta.url), 'utf8')).builds.find(recipe => recipe.class === 'monk')
  const actor_id = 'hero-slot-1'
  const run = (key, command) => sendCommand(client, code, key, { actor_id, ...command })
  expectStatus(await run('import', { command_type: 'ImportCharacter', document: pilotImportDocument(catalog, monk, 'Ли') }))
  const choices = { command_type: 'SetCharacterChoices', subclass: 'Путь милосердия', class_skill_proficiencies: monk.class_skills, selected_feature_ids: [] }
  for (let level = 2; level <= 12; level++) {
    expectStatus(await run('raise-' + level, { command_type: 'LevelUp', expected_level: level - 1 }))
    if (level === 2) assert.equal(expectStatus(await run('early', choices), 400).code, 'CHARACTER_CHOICE_NOT_ALLOWED')
    if (level === 3) {
      expectStatus(await run('path', choices))
      assert.equal(expectStatus(await run('path', choices)).idempotent_replay, true)
    }
    if ([4, 8, 12].includes(level)) expectStatus(await run('asi-' + level, {
      ...choices, ability_score_level: level, ability_score_increases: [{ 4: 'dex', 8: 'wis', 12: 'int' }[level]],
    }))
  }
  await server.restart()
  const hero = (await room(client, code)).players[0]
  assert.equal(hero.level, 12)
  assert.equal(hero.subclass, choices.subclass)
  assert.equal(hero.characterSetupRequired, false)
  const paths = hero.combatActions.filter(card => card.id.startsWith('monk-put-'))
  // Все четыре особенности пути помечены free. Они доступны в справке,
  // но не создают отдельных боевых кнопок и не выдают чужие действия.
  assert.ok(catalog.catalog_policy.class_action_ids.includes('monk-put-miloserdiya-shkval-istseleniya-i-povrezhdeniya'))
  assert.deepEqual(paths, [])
  assert.ok(!hero.combatActions.some(card => card.id === 'quickened-healing'))
})

test('У нового героя 2024 выбор на третьем уровне не подключает одноимённый подкласс 2014', { timeout: runnerTimeout(120_000) }, async t => {
  const server = await startTestServer(t, { storagePrefix: 'skazanie-modern-subclass-' })
  await setupAdmin(server)
  const { client } = await registerUser(server)
  const code = 'MODERN-MONK'
  await createCampaign(client, { code, bootstrap: { rulesetId: modern, startLevel: 3, slotCount: 1 } })
  const catalog = expectStatus(await client.get(catalogUrl.replace(classic, modern)))
  const monk = catalog.classes.find(entry => entry.id === 'monk')
  assert.equal(monk.subclass_level, 3)
  assert.equal(monk.subclasses.length, 5)
  assert.ok(catalog.classes.every(entry => entry.subclass_level === 3))
  const run = (key, command) => sendCommand(client, code, key, { actor_id: 'hero-slot-1', ...command })
  const baseScores = { str: 10, dex: 15, con: 13, int: 12, wis: 14, cha: 8 }
  const document = { schema: catalog.import_schema, schema_version: catalog.import_schema_version, character: {
    character: 'Ли', characterClass: 'monk', species: 'Человек', level: 1, experience: 0, abilities: baseScores,
    abilityGeneration: {
      policyId: catalog.ability_policy.policy_id, policyVersion: catalog.ability_policy.policy_version,
      method: 'standard_array', baseScores, originBonusProfileId: 'none',
      originBonuses: { str: 0, dex: 0, con: 0, int: 0, wis: 0, cha: 0 }, speciesOptionId: 'human',
    },
    baseSpeed: 30, hitPointIncreases: [], classSkillProficiencies: ['acrobatics', 'stealth'],
    selectedFeatureIds: [], knownSpellIds: [], preparedSpellIds: [],
  } }
  expectStatus(await run('new', { command_type: 'ImportCharacter', document }))
  const hero = async () => (await room(client, code)).players[0]
  assert.equal((await hero()).subclassCatalogVersion, 'phb-2024-v1')
  const choices = { command_type: 'SetCharacterChoices', subclass: 'Воин милосердия (2024)', class_skill_proficiencies: ['acrobatics', 'stealth'], selected_feature_ids: [] }
  expectStatus(await run('second', { command_type: 'LevelUp', expected_level: 1 }))
  assert.equal(expectStatus(await run('early', choices), 400).code, 'CHARACTER_CHOICE_NOT_ALLOWED')
  expectStatus(await run('third', { command_type: 'LevelUp', expected_level: 2 }))
  assert.equal(expectStatus(await run('old', { ...choices, subclass: 'Путь милосердия' }), 400).code, 'CHARACTER_CHOICE_NOT_ALLOWED')
  expectStatus(await run('modern', choices))
  await server.restart()
  const restored = await hero()
  assert.equal(restored.subclass, choices.subclass)
  assert.equal(restored.characterSetupRequired, false)
  assert.ok(!restored.combatActions.some(card => card.id.startsWith('monk-put-')))
})

test('Все подклассы Асстохана 2014 выбираются с уровня своего класса и сохраняются событием', { timeout: runnerTimeout(120_000) }, async t => {
  const server = await startTestServer(t, { storagePrefix: 'skazanie-all-paths-' })
  const { client } = await setupAdmin(server)
  const { classes } = expectStatus(await client.get(strictCatalog))
  const levels = { barbarian: 3, bard: 3, cleric: 1, druid: 2, fighter: 3, monk: 3, paladin: 3, ranger: 3, rogue: 3, sorcerer: 1, warlock: 1, wizard: 2 }
  assert.deepEqual(classes.map(entry => entry.id).sort(), Object.keys(levels).sort())
  const call = (characterClass, subclass, level) => [
    'resolveCommand',
    { command_type: 'SetCharacterChoices', actor_id: 'hero', subclass, class_skill_proficiencies: [], selected_feature_ids: [] },
    { ruleset_id: classic, catalog_policy_id: policyId, players: [{ id: 'hero', characterClass, level, experience: [0, 0, 300, 900][level] }] },
    { fixed: 15, context: { allowedActorIds: ['hero'] } },
  ]
  assert.equal(classes.flatMap(entry => entry.subclasses).length, 114)
  for (const { id, subclasses, subclass_level } of classes) {
    assert.equal(subclass_level, levels[id], id)
    const choices = await serverBatch(subclasses.map(({ name }) => call(id, name, subclass_level)))
    assert.deepEqual(choices.map(result => result.state.players[0].subclass), subclasses.map(option => option.name), id)
    for (const result of choices) {
      const updated = result.events.find(event => event.event_type === 'CharacterChoicesUpdated')
      assert.equal(updated.payload.subclass, result.state.players[0].subclass)
    }
    const reject = (name, level) => assert.rejects(serverCall(...call(id, name, level)), { code: 'CHARACTER_CHOICE_NOT_ALLOWED' })
    if (subclass_level > 1) await reject(subclasses[0].name, subclass_level - 1)
    await reject(id === 'paladin' ? 'Путь великана' : 'Клятва славы', subclass_level)
    await reject('Воин милосердия (2024)', subclass_level)
  }
})
