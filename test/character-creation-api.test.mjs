import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { pilotImportDocument } from './kit/astohan-pilot.mjs'
import { createCampaign, expectStatus, registerUser, sendCommand, setupAdmin, startTestServer } from './kit/http.mjs'
import { readJournal } from './kit/journal.mjs'
import { runnerTimeout } from './shared-runner-timeout.mjs'

async function request(baseUrl, path, { method = 'GET', cookie = '', body, key = '' } = {}) {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...(cookie ? { Cookie: cookie } : {}),
      ...(key ? { 'X-Idempotency-Key': key } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  const text = await response.text()
  return { response, status: response.status, body: text ? JSON.parse(text) : null, text }
}

const cookie = (result) => result.response.headers.get('set-cookie')?.split(';')[0]

function importDocument(overrides = {}) {
  const baseScores = { str: 15, dex: 14, con: 13, int: 12, wis: 10, cha: 8 }
  return {
    schema: 'skazanie.character',
    schema_version: 1,
    character: {
      character: 'Бранн',
      name: 'Игрок',
      role: 'Воин · ур. 1',
      characterClass: 'fighter',
      species: 'Человек',
      background: 'Солдат',
      level: 1,
      experience: 0,
      abilities: baseScores,
      abilityGeneration: {
        policyId: 'skazanie.character-abilities.standard-array',
        policyVersion: 1,
        method: 'standard_array',
        baseScores,
        originBonusProfileId: 'none',
        originBonuses: { str: 0, dex: 0, con: 0, int: 0, wis: 0, cha: 0 },
        speciesOptionId: 'human',
      },
      baseSpeed: 30,
      hitPointIncreases: [],
      classSkillProficiencies: ['athletics', 'perception'],
      selectedFeatureIds: ['fighting-style-defense'],
      knownSpellIds: [],
      preparedSpellIds: [],
      ...overrides,
    },
  }
}

async function command(baseUrl, cookieValue, actorId, document, key, campaignCode = 'CREATE-HERO') {
  return request(baseUrl, `/api/campaigns/${campaignCode}/commands`, {
    method: 'POST',
    cookie: cookieValue,
    key,
    body: {
      idempotency_key: key,
      command: { command_type: 'ImportCharacter', actor_id: actorId, document },
    },
  })
}

test('каждый игрок заполняет свой серверный слот через replayable ImportCharacter', { timeout: runnerTimeout(60_000) }, async (t) => {
  const server = await startTestServer(t, { storagePrefix: 'skazanie-character-creation-', setupToken: 'character-creation-setup' })
  // Адрес меняется после каждого restart(): переменная обновляется ниже.
  let baseUrl = server.baseUrl
  const healthResponse = await fetch(`${baseUrl}/api/health`)
  assert.equal(healthResponse.status, 200)
  const health = await healthResponse.json()
  assert.equal(health.characterCreation.ability_policy.policy_id, 'skazanie.character-abilities.standard-array')
  assert.equal(health.characterCreation.classes.length, 12)
  assert.ok(health.characterCreation.classes.find((entry) => entry.id === 'wizard').spell_selection.spells.length > 0)
  const classicCatalog = await request(baseUrl, '/api/rulesets/dnd_5e_2014/character-creation')
  assert.equal(classicCatalog.status, 200, classicCatalog.text)
  assert.equal(classicCatalog.body.ruleset_id, 'dnd_5e_2014')
  assert.equal(classicCatalog.body.ability_policy.bonus_source, 'species')
  assert.equal(classicCatalog.body.ability_policy.species_options.length, 73)
  assert.equal(classicCatalog.body.phb.feats.length, 42)
  assert.ok(classicCatalog.body.phb.feats.every((feat) => Array.isArray(feat.description) && feat.description.length > 0), 'полные описания черт доступны мастеру через HTTP')
  assert.equal(classicCatalog.body.backgrounds.options.length, 13)
  assert.equal(classicCatalog.body.starter_equipment.policy_version, 2)
  assert.equal(classicCatalog.body.classes.find((entry) => entry.id === 'fighter').starter_equipment.choice_groups.length, 4)
  assert.ok(classicCatalog.body.ability_policy.species_options.find((entry) => entry.id === 'dragonborn').choice_groups[0].options.length === 10)

  const admin = await request(baseUrl, '/api/auth/setup-admin', { method: 'POST', body: {
    name: 'Setup', email: 'setup@creation.test', password: 'secure-setup-password', setupToken: 'character-creation-setup',
  } })
  assert.equal(admin.status, 201, admin.text)
  const owner = await request(baseUrl, '/api/auth/register', { method: 'POST', body: {
    name: 'Owner', email: 'owner@creation.test', password: 'secure-owner-password',
  } })
  const guest = await request(baseUrl, '/api/auth/register', { method: 'POST', body: {
    name: 'Guest', email: 'guest@creation.test', password: 'secure-guest-password',
  } })
  const ownerCookie = cookie(owner)
  const guestCookie = cookie(guest)

  const classicCreated = await request(baseUrl, '/api/campaigns', {
    method: 'POST',
    cookie: ownerCookie,
    body: { code: 'CLASSIC-HERO', name: 'Классический герой', bootstrap: { slotCount: 1, rulesetId: 'dnd_5e_2014' } },
  })
  assert.equal(classicCreated.status, 201, classicCreated.text)
  assert.equal(classicCreated.body.state.ruleset_id, 'dnd_5e_2014')
  const classicBase = { str: 15, dex: 14, con: 13, int: 12, wis: 10, cha: 8 }
  const classicImported = await command(baseUrl, ownerCookie, 'hero-slot-1', importDocument({
    character: 'Торин',
    species: 'Холмовой дварф',
    background: 'Солдат',
    backgroundId: 'soldier',
    backgroundChoices: { tools: ['dice_set'], languages: [] },
    speciesChoices: { 'artisan-tool': ['smiths_tools'] },
    phbCreation: { schema_version: 1, classChoices: {} },
    starterEquipmentChoices: {
      armor: ['chain-mail'], 'melee-loadout': ['longsword-shield'],
      secondary: ['light-crossbow'], pack: ['explorers-pack'],
    },
    abilities: { str: 15, dex: 14, con: 15, int: 12, wis: 11, cha: 8 },
    abilityGeneration: {
      policyId: 'skazanie.character-abilities.dnd-5e-2014', policyVersion: 2, method: 'standard_array',
      baseScores: classicBase,
      originBonusProfileId: 'dwarf-hill',
      originBonuses: { str: 0, dex: 0, con: 2, int: 0, wis: 1, cha: 0 },
      speciesOptionId: 'dwarf-hill',
    },
    baseSpeed: 25,
  }), 'classic-owner-character', 'CLASSIC-HERO')
  assert.equal(classicImported.status, 200, classicImported.text)
  const classicHero = classicImported.body.authoritative_state.players[0]
  assert.equal(classicHero.speciesBenefits.species_option_id, 'dwarf-hill')
  assert.equal(classicHero.backgroundBenefits.background_id, 'soldier')
  assert.equal(classicHero.currency.gold, 10)
  assert.deepEqual(classicHero.speciesToolProficiencies, ['smiths_tools'])
  assert.equal(classicHero.starterEquipmentChoices['melee-loadout'][0], 'longsword-shield')
  assert.ok(classicHero.inventory.some((item) => item.catalog_id === 'srd_5_2_1:chain-mail'))

  const rolledCampaign = await request(baseUrl, '/api/campaigns', { method: 'POST', cookie: ownerCookie,
    body: { code: 'PHB-ROLLS', name: 'PHB с бросками', bootstrap: { slotCount: 1, rulesetId: 'dnd_5e_2014' } },
  })
  assert.equal(rolledCampaign.status, 201, rolledCampaign.text)
  const rollBody = { idempotency_key: 'phb-ability-roll', command: { command_type: 'RollCharacterAbilities', actor_id: 'hero-slot-1', roll_index: 0 } }
  const rolled = await request(baseUrl, '/api/campaigns/PHB-ROLLS/commands', { method: 'POST', cookie: ownerCookie, key: rollBody.idempotency_key, body: rollBody })
  assert.equal(rolled.status, 200, rolled.text)
  let savedRoll = rolled.body.authoritative_state.players[0].characterCreationRolls.abilities
  assert.equal(savedRoll.scores.length, 1)
  const rolledAgain = await request(baseUrl, '/api/campaigns/PHB-ROLLS/commands', { method: 'POST', cookie: ownerCookie, key: rollBody.idempotency_key, body: rollBody })
  assert.equal(rolledAgain.status, 200, rolledAgain.text)
  assert.deepEqual(rolledAgain.body.authoritative_state.players[0].characterCreationRolls.abilities, savedRoll)
  await server.restart()
  baseUrl = server.baseUrl
  const resumedRolls = await request(baseUrl, '/api/rooms/PHB-ROLLS', { cookie: ownerCookie })
  assert.equal(resumedRolls.status, 200, resumedRolls.text)
  assert.deepEqual(resumedRolls.body.state.players[0].characterCreationRolls.abilities, savedRoll)
  const stale = await request(baseUrl, '/api/campaigns/PHB-ROLLS/commands', { method: 'POST', cookie: ownerCookie, key: 'stale-ability-roll', body: { ...rollBody, idempotency_key: 'stale-ability-roll' } })
  assert.notEqual(stale.status, 200, 'повторный клик со старым номером не бросает следующий набор')
  for (let index = 1; index < 6; index++) {
    const key = `phb-ability-roll-${index}`
    const next = await request(baseUrl, '/api/campaigns/PHB-ROLLS/commands', { method: 'POST', cookie: ownerCookie, key, body: { idempotency_key: key, command: { ...rollBody.command, roll_index: index } } })
    assert.equal(next.status, 200, next.text)
    const nextRoll = next.body.authoritative_state.players[0].characterCreationRolls.abilities
    assert.equal(nextRoll.id, savedRoll.id)
    assert.deepEqual(nextRoll.scores.slice(0, index), savedRoll.scores)
    assert.equal(nextRoll.scores.length, index + 1)
    savedRoll = nextRoll
  }
  const wealthBody = { idempotency_key: 'phb-wealth-roll', command: { command_type: 'RollCharacterWealth', actor_id: 'hero-slot-1', character_class: 'fighter' } }
  const wealth = await request(baseUrl, '/api/campaigns/PHB-ROLLS/commands', { method: 'POST', cookie: ownerCookie, key: wealthBody.idempotency_key, body: wealthBody })
  assert.equal(wealth.status, 200, wealth.text)
  const savedWealth = wealth.body.authoritative_state.players[0].characterCreationRolls.wealth
  const baseRolled = Object.fromEntries(['str', 'dex', 'con', 'int', 'wis', 'cha'].map((id, index) => [id, savedRoll.scores[index]]))
  const phbDocument = importDocument({
    abilities: Object.fromEntries(Object.entries(baseRolled).map(([id, value]) => [id, value + 1])),
    speciesChoices: { 'extra-language': ['dwarvish'] },
    backgroundId: 'acolyte', background: 'Прислужник', backgroundChoices: { tools: [], languages: ['elvish', 'giant'], replacementSkills: [], replacementTools: [] },
    abilityGeneration: { policyId: 'skazanie.character-abilities.dnd-5e-2014', policyVersion: 2, method: 'rolled', baseScores: baseRolled,
      originBonusProfileId: 'human', originBonuses: { str: 1, dex: 1, con: 1, int: 1, wis: 1, cha: 1 }, speciesOptionId: 'human', rollId: savedRoll.id },
    phbCreation: { schema_version: 1, classChoices: {}, equipmentMode: 'wealth', wealthRollId: savedWealth.id, purchases: [{ id: 'srd_5_2_1:dagger', quantity: 1 }] },
  })
  const purchased = await command(baseUrl, ownerCookie, 'hero-slot-1', phbDocument, 'phb-character', 'PHB-ROLLS')
  assert.equal(purchased.status, 200, purchased.text)
  const purchasedHero = purchased.body.authoritative_state.players[0]
  assert.equal(purchasedHero.inventory.length, 1, 'Покупки заменяют, а не дополняют бесплатные комплекты')
  assert.equal(purchasedHero.inventory[0].catalog_id, 'srd_5_2_1:dagger')
  assert.equal(purchasedHero.currency.gold, savedWealth.total_gp - 2)
  assert.equal(purchasedHero.creationBenefits.class.class_key, 'fighter')

  const featCampaign = await request(baseUrl, '/api/campaigns', { method: 'POST', cookie: ownerCookie,
    body: { code: 'FEAT-LEVEL', name: 'Черта четвёртого уровня', bootstrap: { slotCount: 1, startLevel: 4, rulesetId: 'dnd_5e_2014' } },
  })
  assert.equal(featCampaign.status, 201, featCampaign.text)
  const featDocument = structuredClone(phbDocument)
  const standardBase = { str: 15, dex: 14, con: 13, int: 12, wis: 10, cha: 8 }
  featDocument.character.abilities = Object.fromEntries(Object.entries(standardBase).map(([id, value]) => [id, value + 1]))
  featDocument.character.abilityGeneration = { ...featDocument.character.abilityGeneration, method: 'standard_array', baseScores: standardBase }
  delete featDocument.character.abilityGeneration.rollId
  featDocument.character.phbCreation = { schema_version: 1, classChoices: {} }
  const featImported = await command(baseUrl, ownerCookie, 'hero-slot-1', featDocument, 'feat-import', 'FEAT-LEVEL')
  assert.equal(featImported.status, 200, featImported.text)
  let featHero = featImported.body.authoritative_state.players[0]
  const featCommand = async (cmd, key, actorCookie = ownerCookie) => request(baseUrl, '/api/campaigns/FEAT-LEVEL/commands', {
    method: 'POST', cookie: actorCookie, key, body: { idempotency_key: key, command: { actor_id: 'hero-slot-1', ...cmd } },
  })
  for (let level = 1; level < 4; level++) {
    if (level === 3) {
      const choices = await featCommand({ command_type: 'SetCharacterChoices', subclass: 'Чемпион', class_skill_proficiencies: featHero.classSkillProficiencies, selected_feature_ids: featHero.selectedFeatureIds }, 'feat-subclass')
      assert.equal(choices.status, 200, choices.text)
    }
    const next = await featCommand({ command_type: 'LevelUp', expected_level: level }, `feat-level-${level}`)
    assert.equal(next.status, 200, next.text)
    featHero = next.body.authoritative_state.players[0]
  }
  const chooseFeat = { command_type: 'SetCharacterChoices', subclass: 'Чемпион', class_skill_proficiencies: featHero.classSkillProficiencies, selected_feature_ids: featHero.selectedFeatureIds, ability_score_level: 4, ability_score_feat: { id: 'tough', choices: {} } }
  const forbiddenFeat = await featCommand(chooseFeat, 'feat-forbidden', guestCookie)
  assert.equal(forbiddenFeat.status, 403)
  const chosen = await featCommand(chooseFeat, 'feat-choice')
  assert.equal(chosen.status, 200, chosen.text)
  const chosenHero = chosen.body.authoritative_state.players[0]
  assert.equal(chosenHero.levelFeats['4'].id, 'tough')
  assert.equal(chosenHero.maxHp, featHero.maxHp + 8)
  assert.deepEqual(chosenHero.abilities, featHero.abilities)
  assert.equal(chosenHero.characterSetupRequired, false)
  const duplicateFeat = await featCommand(chooseFeat, 'feat-choice')
  assert.equal(duplicateFeat.status, 200, duplicateFeat.text)
  assert.equal(duplicateFeat.body.state_version, chosen.body.state_version)
  await server.restart()
  baseUrl = server.baseUrl
  const restoredFeat = await request(baseUrl, '/api/rooms/FEAT-LEVEL', { cookie: ownerCookie })
  assert.deepEqual(restoredFeat.body.state.players[0].levelFeats, chosenHero.levelFeats)
  assert.equal(restoredFeat.body.state.players[0].maxHp, chosenHero.maxHp)

  const forgedPlayers = Array.from({ length: 4 }, (_, index) => ({
    id: `slot-${index + 1}`,
    character: `Подделка ${index + 1}`,
    abilities: { str: 30, dex: 30, con: 30, int: 30, wis: 30, cha: 30 },
    hp: 999,
  }))
  const created = await request(baseUrl, '/api/campaigns', {
    method: 'POST',
    cookie: ownerCookie,
    body: { code: 'CREATE-HERO', name: 'Создание героев', bootstrap: { slotCount: 4, players: forgedPlayers } },
  })
  assert.equal(created.status, 201, created.text)
  assert.deepEqual(created.body.user.campaignMemberships.find((entry) => entry.campaignId === 'CREATE-HERO').heroIds, ['slot-1'])
  assert.equal(created.body.state.players.length, 4)
  assert.ok(created.body.state.players.every((hero) => hero.characterSetupRequired))
  assert.notEqual(created.body.state.players[0].abilities.str, 30)

  const invite = await request(baseUrl, '/api/campaigns/CREATE-HERO/invites', {
    method: 'POST',
    cookie: ownerCookie,
    body: {},
  })
  assert.equal(invite.status, 201, invite.text)
  assert.deepEqual(invite.body.hero_ids, ['slot-2', 'slot-3', 'slot-4'])
  const joined = await request(baseUrl, '/api/campaigns/CREATE-HERO/join', {
    method: 'POST',
    cookie: guestCookie,
    body: { invite_token: invite.body.token },
  })
  assert.equal(joined.status, 200, joined.text)
  assert.deepEqual(joined.body.hero_ids, ['slot-2'])

  const beforeSetup = await request(baseUrl, '/api/campaigns/CREATE-HERO/commands', {
    method: 'POST',
    cookie: ownerCookie,
    body: { command: { command_type: 'StartCombat', actor_id: 'slot-1' } },
  })
  assert.equal(beforeSetup.status, 400, beforeSetup.text)
  assert.equal(beforeSetup.body.code, 'CHARACTER_SETUP_REQUIRED')

  const forged = await command(baseUrl, ownerCookie, 'slot-1', importDocument({
    abilities: { str: 30, dex: 30, con: 30, int: 30, wis: 30, cha: 30 },
  }), 'forged-abilities')
  assert.equal(forged.status, 400, forged.text)
  assert.equal(forged.body.code, 'IMPORT_ABILITY_BUDGET_INVALID')

  const imported = await command(baseUrl, ownerCookie, 'slot-1', importDocument(), 'owner-character')
  assert.equal(imported.status, 200, imported.text)
  const ownerHero = imported.body.authoritative_state.players.find((hero) => hero.id === 'slot-1')
  assert.equal(ownerHero.characterSetupRequired, false)
  assert.equal(ownerHero.character, 'Бранн')
  assert.equal(ownerHero.maxHp, 11)
  assert.equal(ownerHero.proficiency, 2)
  // Набор 2024 «вариант A» вместо прежнего «длинный меч, кожаный доспех, щит».
  assert.ok(ownerHero.inventory.some((item) => item.catalog_id === 'srd_5_2_1:chain-mail' || item.catalog_id === 'srd_5_2_1:studded-leather-armor'))

  const duplicate = await command(baseUrl, ownerCookie, 'slot-1', importDocument(), 'owner-character')
  assert.equal(duplicate.status, 200, duplicate.text)
  assert.equal(duplicate.body.state_version, imported.body.state_version)
  assert.deepEqual(duplicate.body.mechanics, imported.body.mechanics)

  const wrongOwner = await command(baseUrl, guestCookie, 'slot-1', importDocument({ character: 'Чужой герой' }), 'wrong-owner')
  assert.equal(wrongOwner.status, 403, wrongOwner.text)
  assert.equal(wrongOwner.body.code, 'ACTOR_FORBIDDEN')

  const guestImported = await command(baseUrl, guestCookie, 'slot-2', importDocument({ character: 'Мира' }), 'guest-character')
  assert.equal(guestImported.status, 200, guestImported.text)

  await server.restart()
  baseUrl = server.baseUrl
  const replayed = await request(baseUrl, '/api/rooms/CREATE-HERO', { cookie: ownerCookie })
  assert.equal(replayed.status, 200, replayed.text)
  const replayedOwner = replayed.body.state.players.find((hero) => hero.id === 'slot-1')
  assert.equal(replayedOwner.character, ownerHero.character)
  assert.deepEqual(replayedOwner.abilities, ownerHero.abilities)
  assert.equal(replayedOwner.maxHp, ownerHero.maxHp)
  assert.equal(replayedOwner.characterSetupRequired, false)
})

test('Официальные виды обеих редакций проходят импорт и полный replay. Скорость, прибавки и рост проверяет сервер', { timeout: runnerTimeout(120_000) }, async t => {
  const server = await startTestServer(t, { storagePrefix: 'skazanie-official-species-' })
  await setupAdmin(server)
  const { client: owner } = await registerUser(server)
  const first = 'hero-slot-1'
  const create = (code, key, character) => sendCommand(owner, code, key, {
    command_type: 'ImportCharacter', actor_id: first, document: { schema: 'skazanie.character', schema_version: 1, character },
  })
  const { state } = await createCampaign(owner, { code: 'GOBLIN-14', bootstrap: {
    rulesetId: 'dnd_5e_2014', worldTemplateId: 'astohan-plains', campaignMode: 'adventure', startLevel: 1, slotCount: 1,
  } })
  assert.equal(state.catalog_policy_id, 'phb-2014-core-v1')
  const catalog = expectStatus(await owner.get('/api/rulesets/dnd_5e_2014/character-creation?catalog_policy_id=phb-2014-core-v1'))
  const recipes = JSON.parse(readFileSync(new URL('../data/astohan-pilot-builds-v1.json', import.meta.url), 'utf8'))
  const recipe = { ...recipes.builds.find(x => x.class === 'fighter'), species: 'goblin' }
  const { character: goblin } = pilotImportDocument(catalog, recipe, 'Финн')
  goblin.appearanceV1 = { version: 1, heightCm: 108, face: 'angular', hair: 'short', beard: 'none', build: 'slim', skinTone: 'olive', hairColor: 'black', eyeColor: 'amber' }
  goblin.speciesChoices = { language: ['goblin'] }
  const generation = goblin.abilityGeneration
  const assign = bonuses => {
    generation.originBonuses = { str: 0, dex: 0, con: 0, int: 0, wis: 0, cha: 0, ...bonuses }
    goblin.abilities = Object.fromEntries(Object.entries(generation.baseScores).map(([id, value]) => [id, value + (bonuses[id] ?? 0)]))
  }
  assign({ dex: 3 })
  assert.equal(expectStatus(await create('GOBLIN-14', 'bad-budget', goblin), 400).code, 'IMPORT_ABILITY_BUDGET_INVALID')
  assign({ dex: 2, con: 1 })
  const bad = async (key, patch, code) => assert.equal(expectStatus(await create('GOBLIN-14', key, { ...goblin, ...patch }), 400).code, code)
  await bad('bad-speed', { baseSpeed: 35 }, 'IMPORT_SPECIES_SPEED_INVALID')
  await bad('bad-look', { appearanceV1: { ...goblin.appearanceV1, heightCm: 180 } }, 'IMPORT_APPEARANCE_INVALID')
  await bad('bad-profile', { abilityGeneration: { ...generation, originBonusProfileId: 'goblin-volo' } }, 'IMPORT_SPECIES_ABILITY_INVALID')
  assign({ dex: 1, con: 1, str: 1 })
  const response = expectStatus(await create('GOBLIN-14', 'goblin', goblin))
  const hero = response.authoritative_state.players[0]
  assert.equal(hero.species, 'Гоблин')
  assert.equal(hero.speciesBenefits.size, 'small')
  assert.equal(hero.speciesBenefits.mechanics.darkvision_feet, 60)
  assert.deepEqual(hero.speciesBenefits.languages, ['common', 'goblin'])
  assert.deepEqual(hero.abilities, goblin.abilities)
  assert.equal(expectStatus(await create('GOBLIN-14', 'goblin', goblin)).idempotent_replay, true)

  await createCampaign(owner, { code: 'GOLIATH-24', bootstrap: { rulesetId: 'srd_5_2_1', slotCount: 1 } })
  const modern = expectStatus(await owner.get('/api/rulesets/srd_5_2_1/character-creation')).ability_policy
  assert.equal(modern.bonus_source, 'background')
  const phb = modern.species_options.filter(row => row.source_book === 'Player’s Handbook 2024')
  assert.deepEqual(new Set(phb.map(row => row.race_id ?? row.id)), new Set(['human', 'aasimar', 'dragonborn', 'dwarf', 'elf', 'gnome', 'goliath', 'halfling', 'orc', 'tiefling']))
  assert.equal(phb.find(row => row.race_id === 'dwarf').base_speed, 30)
  assert.equal(modern.species_options.find(row => row.id === 'dwarf').base_speed, 25)
  assert.ok(modern.legacy_species_ids.includes('custom'))
  const { character: giant } = importDocument({ species: 'Голиаф', baseSpeed: 35, speciesChoices: { lineage: ['frost'] },
    appearanceV1: { ...goblin.appearanceV1, heightCm: 237, skinTone: 'ash' } })
  giant.abilityGeneration.speciesOptionId = 'goliath'
  const invalid = { ...giant, abilityGeneration: { ...giant.abilityGeneration, originBonusProfileId: 'flexible' } }
  assert.equal(expectStatus(await create('GOLIATH-24', 'wrong-edition', invalid), 400).code, 'IMPORT_ABILITY_POLICY_UNSUPPORTED')
  const imported = expectStatus(await create('GOLIATH-24', 'giant', giant)).authoritative_state.players[0]
  assert.equal(imported.speciesBenefits.base_speed, 35)
  assert.deepEqual(imported.speciesBenefits.choices, giant.speciesChoices)
  for (const [code, expected] of [['GOBLIN-14', hero], ['GOLIATH-24', imported]]) {
    const replay = await readJournal(server, code, { useSnapshots: false })
    const restored = replay.state.players[0]
    assert.equal(replay.events.filter(e => e.event_type === 'CharacterImported').length, 1)
    assert.deepEqual(restored.speciesBenefits, expected.speciesBenefits)
    assert.deepEqual(restored.appearanceV1, expected.appearanceV1)
    assert.deepEqual(restored.abilityGeneration, expected.abilityGeneration)
  }
})
