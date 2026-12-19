import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import { assignByOrder } from '../src/character-creation-draft.mjs'
import { pilotCreationChoicesFor } from '../src/pilot-build-choices.mjs'
import { compileClientModules } from './kit/client-ts.mjs'
import { addPlayer, createCampaign, expectStatus, registerUser, sendCommand, setupAdmin, startTestServer } from './kit/http.mjs'
import { readJournal } from './kit/journal.mjs'
import { runnerTimeout } from './shared-runner-timeout.mjs'

/*
 * Внешний плейтест Асстохана (2026-12-04): «Случайный герой» в кампании
 * 7-го уровня собирал только первый уровень, и герой оставался на нём в
 * поэтапной подготовке. Теперь мастер доводит его до стартового уровня
 * `nextRandomAdvancementCommand` — командами `SetCharacterChoices`,
 * `SetSpellSelections` и `LevelUp`, которые проверяет и считает сервер. Тест
 * гоняет этот выбор против бинаря для каждого класса: в Асстохане (2014,
 * 7-й уровень) и в «Своём мире» (2014, 12-й уровень и 5.2.1, 5-й уровень).
 */

const PRIMARY = {
  barbarian: 'str', bard: 'cha', cleric: 'wis', druid: 'wis', fighter: 'str', monk: 'dex',
  paladin: 'str', ranger: 'dex', rogue: 'dex', sorcerer: 'cha', warlock: 'cha', wizard: 'int',
}

const spellSources = new Map(JSON.parse(readFileSync(new URL('../data/dndsu-spells-0-6.json', import.meta.url), 'utf8')).spells.map((spell) => [spell.id, spell]))
const casterNames = { bard: 'бард', cleric: 'жрец', druid: 'друид', fighter: 'волшебник', paladin: 'паладин', ranger: 'следопыт', rogue: 'волшебник', sorcerer: 'чародей', warlock: 'колдун', wizard: 'волшебник' }

/** Детерминированный генератор вместо `Math.random`: прогон воспроизводим. */
function seeded(seed) {
  let value = seed >>> 0
  return () => {
    value = (value + 0x6d2b79f5) >>> 0
    let mixed = Math.imul(value ^ (value >>> 15), 1 | value)
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296
  }
}

/**
 * Лист первого уровня класса — те же поля, что отправляет мастер; каталог
 * создания приходит от сервера (`/api/rulesets/:id/character-creation`).
 * Стандартный массив — ведущая характеристика, затем Телосложение; варианты
 * групп и заклинания — первые по каталогу.
 */
function levelOneDocument(catalog, classId, name) {
  const entry = catalog.classes.find((option) => option.id === classId)
  const phb = Boolean(catalog.phb)
  const species = catalog.ability_policy.species_options.find((option) => option.id === 'human')
  const background = catalog.backgrounds.options.find((option) => option.id === (phb ? 'sage' : 'guide'))
  const backgroundSkills = new Set((background.skillProficiencies ?? []).map((id) => id.replaceAll('-', '_')))
  const classSkills = (entry.class_skills?.options ?? []).map((skill) => skill.id)
    .filter((id) => !backgroundSkills.has(id.replaceAll('-', '_'))).slice(0, entry.class_skills?.choice_count ?? 0)
  const primary = PRIMARY[classId]
  const order = [primary, 'con', ...['dex', 'wis', 'str', 'int', 'cha'].filter((ability) => ability !== primary && ability !== 'con')]
  const choices = pilotCreationChoicesFor(catalog, { class: classId, species: species.id, background: background.id, class_skills: classSkills })
  const classChoices = !phb ? {}
    : classId === 'bard' ? { instruments: ['lute', 'drum', 'flute'] }
      : classId === 'rogue' ? { expertise: classSkills.slice(0, 2) }
        : classId === 'ranger' ? { favored_enemy: { type: 'undead', language: null }, natural_explorer: 'forest' }
          : classId === 'sorcerer' ? { draconic_ancestry: 'red' } : choices.classChoices
  const subclass = entry.subclass_level === 1 ? (classId === 'cleric' && phb ? 'Домен жизни' : entry.subclasses[0]?.name) : undefined
  const profile = catalog.ability_policy.bonus_source === 'species'
    ? catalog.ability_policy.origin_bonus_profiles.find((option) => option.id === species.bonus_profile_id)
    : null
  const mode = catalog.backgrounds.ability_modes[0]
  const baseScores = assignByOrder(order, catalog.ability_policy.standard_array)
  const originBonuses = { str: 0, dex: 0, con: 0, int: 0, wis: 0, cha: 0 }
  if (profile) for (const [ability, bonus] of Object.entries(profile.fixed_bonuses ?? {})) originBonuses[ability] += bonus
  else background.abilityOptions.slice(0, mode.increases.length).forEach((ability, index) => { originBonuses[ability] += mode.increases[index] })
  const abilities = Object.fromEntries(Object.entries(baseScores).map(([ability, score]) => [ability, Math.min(20, score + originBonuses[ability])]))
  const rules = entry.spell_selection
  const cantrips = (rules?.spells ?? []).filter((spell) => spell.level === 0).slice(0, rules?.cantrips ?? 0).map((spell) => spell.id)
  if (phb && classId === 'warlock' && !cantrips.includes('eldritch-blast')) cantrips[0] = 'eldritch-blast'
  const firstCircle = (rules?.spells ?? []).filter((spell) => spell.level === 1)
  const leveled = firstCircle.slice(0, rules?.mode === 'known' ? rules.spellsKnown : rules?.mode === 'spellbook' ? rules.spellbookMinimum : 0).map((spell) => spell.id)
  const prepared = rules?.mode === 'prepared' ? firstCircle.slice(0, 1).map((spell) => spell.id) : rules?.mode === 'spellbook' ? leveled.slice(0, 1) : []
  const equipment = catalog.starter_equipment?.backgrounds?.find((option) => option.background_id === background.id)
  const firstOptions = (groups = []) => Object.fromEntries(groups.map((group) => [group.id, group.options.slice(0, group.count).map((option) => option.id)]))
  return {
    schema: catalog.import_schema,
    schema_version: catalog.import_schema_version,
    character: {
      character: name, name, role: `${entry.label} · ур. 1`, characterClass: classId,
      species: species.label, background: background.name, backgroundId: background.id,
      level: 1, experience: 0, abilities, baseSpeed: species.base_speed, hitPointIncreases: [],
      abilityGeneration: {
        policyId: catalog.ability_policy.policy_id, policyVersion: catalog.ability_policy.policy_version,
        method: 'standard_array', baseScores, originBonusProfileId: profile ? profile.id : mode.id,
        originBonuses, speciesOptionId: species.id,
      },
      ...(profile ? {} : { backgroundAbilityChoice: { mode: mode.id, abilities: background.abilityOptions.slice(0, mode.increases.length) } }),
      classSkillProficiencies: classSkills,
      selectedFeatureIds: (entry.feature_choice_groups ?? []).flatMap((group) => group.options.slice(0, group.choiceCount).map((option) => option.id)),
      ...(subclass ? { subclass } : {}),
      knownSpellIds: [...cantrips, ...leveled], preparedSpellIds: prepared,
      speciesChoices: choices.speciesChoices,
      backgroundChoices: {
        tools: choices.backgroundTools, languages: choices.backgroundLanguages, replacementSkills: choices.backgroundReplacementSkills,
        ...(phb ? { replacementTools: choices.backgroundReplacementTools } : {}),
      },
      ...(phb ? { phbCreation: { schema_version: 1, classChoices, backgroundEquipmentChoices: firstOptions(equipment?.choice_groups) } } : {}),
      starterEquipmentChoices: firstOptions(entry.starter_equipment?.choice_groups),
    },
  }
}

const view = async (client, code, actorId) => expectStatus(await client.get(`/api/rooms/${code}`)).state.players.find((entry) => entry.id === actorId)

async function roomCatalog(client, state) {
  const suffix = state.catalog_policy_id ? `?catalog_policy_id=${encodeURIComponent(state.catalog_policy_id)}` : ''
  const catalog = expectStatus(await client.get(`/api/rulesets/${state.ruleset_id}/character-creation${suffix}`))
  assert.equal(catalog.catalog_policy?.id, state.catalog_policy_id)
  if (catalog.catalog_policy) {
    assert.ok(catalog.phb.feats.some((entry) => entry.id === 'magic-initiate'))
    for (const spell of catalog.phb.spells) {
      assert.ok(catalog.catalog_policy.spell_ids.includes(spell.id), `Выбор заклинания черты ${spell.id}`)
      for (const key of spell.classes) assert.ok(catalog.catalog_policy.class_spell_ids[key].includes(spell.id), `${key}: ${spell.id}`)
    }
  }
  return catalog
}

async function advance(next, client, code, actorId, target, rulesetId, random, policy) {
  for (let step = 0; step < 60; step += 1) {
    const state = expectStatus(await client.get(`/api/rooms/${code}`)).state
    assert.equal(state.catalog_policy_id, policy?.id, `${code}: каталог подготовки соответствует текущей комнате`)
    const hero = state.players.find((entry) => entry.id === actorId)
    if (rulesetId === 'dnd_5e_2014') {
      const label = `${code}/${hero.characterClass} ур. ${hero.level}`
      assert.equal(hero.maxHp, hero.characterSheet.hit_points.value, `${label}: максимум после изменения Телосложения`)
      assert.equal(hero.hp, hero.maxHp, `${label}: полные хиты при подготовке`)
      assert.equal(hero.proficiency, 2 + Math.floor((hero.level - 1) / 4), `${label}: владение`)
      assert.equal(hero.experience, [0, 300, 900, 2700, 6500, 14000, 23000, 34000, 48000, 64000, 85000, 100000][hero.level - 1], `${label}: опыт`)
      for (const [resource, max] of Object.entries(hero.characterSheet.class_resources.maximums)) {
        const pool = state.mechanics.resources[actorId][resource]
        assert.equal(pool?.max, max, `${label}: максимум ${resource}`)
        assert.equal(pool?.current, max, `${label}: доступно ${resource}`)
      }
    }
    const command = next(hero, target, rulesetId, random, policy)
    if (!command) return { hero, steps: step }
    const response = await sendCommand(client, code, `random-${actorId}-${step}`, command)
    assert.equal(response.status, 200, `${code}/${actorId} шаг ${step} ${command.command_type}: ${JSON.stringify(response.body)}`)
  }
  throw new Error(`${code}/${actorId}: подготовка не сошлась за 60 шагов`)
}

function assertCompleteHero(hero, { target, label }) {
  assert.equal(hero.level, target, `${label}: уровень`)
  assert.equal(hero.characterSetupRequired, false, `${label}: подготовка закрыта`)
  assert.equal(hero.characterSetupStage, undefined, `${label}: стадии подготовки нет`)
  assert.equal(hero.hp, hero.maxHp, `${label}: хиты полные`)
  assert.equal(hero.hitPointIncreases.length, target - 1, `${label}: хиты за каждый уровень`)
  if (target >= 3) assert.ok(hero.subclass, `${label}: подкласс`)
  if (target >= 4) assert.ok(hero.abilityScoreIncreases?.['4'] || hero.levelFeats?.['4'], `${label}: улучшение 4-го уровня`)
}

test('Мистический рыцарь и Мистический ловкач изучают магию с 3-го уровня, расходуют ячейку и сохраняют выборы', { timeout: runnerTimeout(240_000) }, async (t) => {
  const server = await startTestServer(t)
  const { client: admin } = await setupAdmin(server)
  const { client: owner } = await registerUser(server)
  const { modules: [client] } = await compileClientModules(['src/random-hero-advancement.ts'], { args: ['--resolveJsonModule', 'src/phb-rules.d.ts'] })
  const rulesetId = 'dnd_5e_2014'
  const catalog = expectStatus(await owner.get(`/api/rulesets/${rulesetId}/character-creation`))
  const code = 'ARCANE-PATH'
  await createCampaign(owner, { code, bootstrap: { rulesetId, startLevel: 12, slotCount: 2, campaignMode: 'adventure', world: { premise: 'Ученики волшебника' } } })
  const { client: guest } = await addPlayer(server, owner, code, { heroIds: ['hero-slot-2'] })
  for (const [actorId, classId, subclass, player, other] of [
    ['hero-slot-1', 'fighter', 'Мистический рыцарь', owner, guest],
    ['hero-slot-2', 'rogue', 'Мистический ловкач', guest, owner],
  ]) {
    const document = levelOneDocument(catalog, classId, subclass)
    const run = async (id, command) => expectStatus(await sendCommand(player, code, `${actorId}-${id}`, { ...command, actor_id: actorId }))
    await run('import', { command_type: 'ImportCharacter', document })
    for (const level of [1, 2]) await run(`raise-${level}`, { command_type: 'LevelUp', expected_level: level })
    const hero = await view(player, code, actorId)
    assert.equal(hero.level, 3)
    assert.equal(hero.combatSpells.length, 0)
    await run('subclass', { command_type: 'SetCharacterChoices', subclass, class_skill_proficiencies: hero.classSkillProficiencies, selected_feature_ids: hero.selectedFeatureIds })
    const known = classId === 'fighter' ? ['fire-bolt', 'light', 'magic-missile', 'shield', 'sleep']
      : ['fire-bolt', 'light', 'mage-hand', 'magic-missile', 'sleep', 'charm-person']
    const selection = { command_type: 'SetSpellSelections', actor_id: actorId, known_spell_ids: known, prepared_spell_ids: [] }
    const forbidden = await sendCommand(other, code, `denied-${actorId}`, selection)
    assert.notEqual(forbidden.status, 200)
    const invalid = await sendCommand(player, code, `wrong-school-${actorId}`, { ...selection, known_spell_ids: [...known.slice(0, -2), 'identify', 'sleep'] })
    assert.equal(invalid.body.code, 'SPELL_SELECTION_NOT_ALLOWED')
    assert.deepEqual((await view(player, code, actorId)).knownSpellIds, [])
    await run('magic', selection)
    const { hero: final } = await advance(client.nextRandomAdvancementCommand, player, code, actorId, 12, rulesetId, seeded(12))
    assertCompleteHero(final, { target: 12, label: subclass })
    assert.equal(final.knownSpellIds.length, classId === 'fighter' ? 11 : 12)
    assert.equal(final.characterSheet.class_resources.maximums.spell_slots_2, 3)
    const missile = final.combatSpells.find((spell) => spell.id === 'magic-missile')
    assert.equal(missile.prepared, true)
    assert.equal(missile.spellcastingAbility, 'int')
  }
  await server.restart()
  const { state } = await readJournal(server, code)
  for (const hero of state.players) {
    assert.equal(hero.level, 12)
    assert.ok(hero.knownSpellIds.includes('magic-missile'))
    const arena = `CAST-${hero.characterClass.toUpperCase()}`
    await createCampaign(admin, { code: arena, state: {
      ruleset_id: rulesetId, activePlayerId: hero.id, partyMemberIds: [hero.id],
      players: [{ ...hero, x: 0, y: 0, inventory: [] }],
      enemies: [{ id: 'target', name: 'Противник', x: 1, y: 0, hp: 40, maxHp: 40, armor: 10, alive: true }],
      scene: { turn: 1, cells: [0, 1].map((x) => ({ x, y: 0, type: 'floor', revealed: true })) },
      mechanics: { combat: { active: true, round: 1, active_index: 0, initiative: [{ actor_id: hero.id }, { actor_id: 'target' }],
        action_economy: { [hero.id]: { action: true, bonus_action: true, reaction: true, movement: true, movement_spent: 0 } } } },
    } })
    const { client: caster } = await addPlayer(server, admin, arena, { heroIds: [hero.id] })
    const cast = { command_type: 'CastSpell', actor_id: hero.id, spell_id: 'magic-missile', target_id: 'target', slot_level: 2 }
    expectStatus(await sendCommand(caster, arena, 'cast', cast))
    assert.equal(expectStatus(await sendCommand(caster, arena, 'cast', cast)).idempotent_replay, true)
    const after = expectStatus(await caster.get(`/api/rooms/${arena}`)).state
    assert.equal(after.mechanics.resources[hero.id].spell_slots_2.current, 2)
    assert.equal(after.enemies[0].hp, undefined, 'точные хиты противника скрыты от игрока')
    const journal = await readJournal(server, arena)
    assert.ok(journal.state.enemies[0].hp < 40, 'сервер применил урон заклинания')
  }
})

test('версии развития нельзя передать импортом, повышением или выбором вместо решения сервера', { timeout: runnerTimeout(90_000) }, async (t) => {
  const server = await startTestServer(t)
  const { client: player } = await registerUser(server)
  for (const [rulesetId, code] of [['dnd_5e_2014', 'PROFILE-14'], ['srd_5_2_1', 'PROFILE-24']]) {
    const catalog = expectStatus(await player.get(`/api/rulesets/${rulesetId}/character-creation`))
    await createCampaign(player, { code, bootstrap: { rulesetId, startLevel: 3, slotCount: 1, campaignMode: 'adventure', world: { premise: 'Учебная кампания' } } })
    const actorId = 'hero-slot-1'
    const document = levelOneDocument(catalog, 'fighter', 'Лин')
    const send = (key, command) => sendCommand(player, code, key, { ...command, actor_id: actorId })
    for (const version of [0, 1]) {
      const forged = { ...document, schema_version: version, character: { ...document.character, subclassProgressionVersion: 1 } }
      const refused = await send(`import-fake-${version}`, { command_type: 'ImportCharacter', document: forged })
      assert.equal(refused.body.code, 'IMPORT_UNKNOWN_FIELD')
    }
    const markers = { subclassProgressionVersion: 1, subclass_progression_version: 1, growth_version: 1 }
    expectStatus(await send('import', { command_type: 'ImportCharacter', document, ...markers }))
    const hero = await view(player, code, actorId)
    assert.equal(hero.subclassProgressionVersion, undefined)
    const choices = { command_type: 'SetCharacterChoices', class_skill_proficiencies: hero.classSkillProficiencies, selected_feature_ids: hero.selectedFeatureIds, ...markers }
    expectStatus(await send('choices', { ...choices, subclass: '' }))
    for (const level of [1, 2]) {
      expectStatus(await send(`level-${level}`, { command_type: 'LevelUp', expected_level: level, ...markers }))
      assert.equal((await view(player, code, actorId)).subclassProgressionVersion, undefined)
    }
    if (rulesetId === 'srd_5_2_1') {
      expectStatus(await send('subclass', { ...choices, subclass: 'Мистический рыцарь (2024)' }))
      const knight = await view(player, code, actorId)
      assert.equal(knight.subclassProgressionVersion, undefined)
      assert.equal(knight.characterSheet.class_resources.maximums.spell_slots_1, undefined)
      const learned = await send('magic', { command_type: 'SetSpellSelections', ...markers, known_spell_ids: ['magic-missile'], prepared_spell_ids: [] })
      assert.equal(learned.body.code, 'SPELLCASTING_NOT_AVAILABLE')
    }
  }
})

test('Тайны магии барда хранят выборы 6-го и 10-го уровней и не выдают чужие списки раньше срока', { timeout: runnerTimeout(240_000) }, async (t) => {
  const server = await startTestServer(t)
  const { client: owner } = await registerUser(server)
  const { modules: [client] } = await compileClientModules(['src/random-hero-advancement.ts'], { args: ['--resolveJsonModule', 'src/phb-rules.d.ts'] })
  const rulesetId = 'dnd_5e_2014'
  const catalog = expectStatus(await owner.get(`/api/rulesets/${rulesetId}/character-creation`))
  const code = 'BARDS'
  await createCampaign(owner, { code, bootstrap: { rulesetId, startLevel: 12, slotCount: 2, campaignMode: 'adventure', world: { premise: 'Две коллегии' } } })
  const { client: guest } = await addPlayer(server, owner, code, { heroIds: ['hero-slot-2'] })
  for (const [actorId, subclass, player, other] of [
    ['hero-slot-1', 'Коллегия знаний', owner, guest],
    ['hero-slot-2', 'Коллегия доблести', guest, owner],
  ]) {
    const lore = subclass === 'Коллегия знаний'
    const random = seeded(41)
    const document = levelOneDocument(catalog, 'bard', subclass)
    expectStatus(await sendCommand(player, code, `import-${actorId}`, { command_type: 'ImportCharacter', actor_id: actorId, document }))
    for (let step = 0; step < 60; step++) {
      const hero = await view(player, code, actorId)
      const command = client.nextRandomAdvancementCommand(hero, 12, rulesetId, random)
      if (!command) break
      if (command.command_type === 'SetCharacterChoices') command.subclass = hero.level >= 3 ? subclass : ''
      if (hero.level === 9 && command.command_type === 'LevelUp') {
        const early = { command_type: 'SetSpellSelections', actor_id: actorId, known_spell_ids: [...hero.knownSpellIds.slice(0, -1), 'aura-of-life'], prepared_spell_ids: [] }
        assert.equal((await sendCommand(player, code, `early-${actorId}`, early)).body.code, 'SPELL_SELECTION_NOT_ALLOWED')
      }
      if (command.command_type === 'SetSpellSelections' && ((lore && hero.level === 6) || hero.level === 10)) {
        // Мастер предлагает список. Подменяем только два новых места
        // Тайн на заранее выбранные игроком заклинания.
        const ordinary = command.known_spell_ids.filter((id) => hero.knownSpellIds.includes(id) || spellSources.get(id).sourceClasses.includes('бард'))
        assert.equal(command.known_spell_ids.length - ordinary.length, 2)
        const chosen = hero.level === 6 ? ['fire-bolt', 'fireball'] : ['staggering-smite', 'swift-quiver']
        command.known_spell_ids = [...ordinary, ...chosen]
        assert.notEqual((await sendCommand(other, code, `stranger-${actorId}-${hero.level}`, command)).status, 200)
        const wrong = { ...command, known_spell_ids: [...ordinary, 'aura-of-purity', 'chain-lightning'] }
        assert.equal((await sendCommand(player, code, `over-${actorId}-${hero.level}`, wrong)).body.code, 'SPELL_SELECTION_NOT_ALLOWED')
      }
      const key = `learn-${actorId}-${step}`
      expectStatus(await sendCommand(player, code, key, command))
      if (hero.level === 10 && command.command_type === 'SetSpellSelections') {
        assert.equal(expectStatus(await sendCommand(player, code, key, command)).idempotent_replay, true)
      }
    }
    const final = await view(player, code, actorId)
    assertCompleteHero(final, { target: 12, label: subclass })
    assert.equal(final.knownSpellIds.length, lore ? 21 : 19)
    assert.deepEqual(final.bardSecrets['6'], lore ? ['fire-bolt', 'fireball'] : undefined)
    assert.deepEqual(final.bardSecrets['10'], ['staggering-smite', 'swift-quiver'])
    assert.equal(final.characterSheet.class_resources.maximums.spell_slots_5, 2)
    assert.equal(final.characterSheet.class_resources.maximums.spell_slots_6, 1)
  }
  await server.restart()
  for (const [player, id] of [[owner, 'hero-slot-1'], [guest, 'hero-slot-2']]) {
    const hero = await view(player, code, id)
    assert.equal(hero.level, 12)
    assert.deepEqual(hero.bardSecrets['10'], ['staggering-smite', 'swift-quiver'])
    const card = hero.combatSpells.find((entry) => entry.id === 'swift-quiver')
    assert.equal(card.prepared, true)
    assert.equal(card.spellcastingAbility, 'cha')
  }
})

const SETUPS = [
  { rulesetId: 'dnd_5e_2014', target: 7, bootstrap: { worldTemplateId: 'astohan-plains', campaignMode: 'adventure' }, prefix: 'RNDA' },
  { rulesetId: 'dnd_5e_2014', target: 12, bootstrap: { campaignMode: 'adventure', world: { premise: 'Двенадцать путей к вершине' } }, prefix: 'RNDP' },
  { rulesetId: 'srd_5_2_1', target: 5, bootstrap: { campaignMode: 'adventure', world: { premise: 'Пограничный городок у старого тракта' } }, prefix: 'RNDW' },
]

test('случайный герой в кампании с повышенным стартом доходит до стартового уровня каждым классом', { timeout: runnerTimeout(600_000) }, async (t) => {
  const server = await startTestServer(t)
  const { modules: [client] } = await compileClientModules(['src/random-hero-advancement.ts'], { args: ['--resolveJsonModule', 'src/phb-rules.d.ts'] })
  const next = client.nextRandomAdvancementCommand
  const { client: owner } = await registerUser(server)
  // Те же четверо игроков создают героев в каждой кампании. Новые
  // регистрации на каждый класс исчерпывали обычный лимит сервера.
  const players = [owner]
  for (let index = 1; index < 4; index++) players.push((await registerUser(server)).client)
  for (const { rulesetId, target, bootstrap, prefix } of SETUPS) {
    const classes = Object.keys(PRIMARY)
    for (let start = 0; start < classes.length; start += 4) {
      const group = classes.slice(start, start + 4)
      const code = `${prefix}-${start / 4 + 1}`
      const { state } = await createCampaign(owner, { code, bootstrap: { ...bootstrap, rulesetId, startLevel: target, slotCount: group.length } })
      const catalog = await roomCatalog(owner, state)
      const policy = catalog.catalog_policy
      assert.deepEqual(catalog.classes.map((entry) => entry.id).sort(), [...classes].sort())
      for (const [index, classId] of group.entries()) {
        const actorId = `hero-slot-${index + 1}`
        const label = `${rulesetId} ${classId}`
        const player = players[index]
        if (index > 0) {
          const invite = expectStatus(await owner.post(`/api/campaigns/${code}/invites`, { hero_ids: [actorId] }), 201)
          expectStatus(await player.post(`/api/campaigns/${code}/join`, { invite_token: invite.token }))
        }
        const document = levelOneDocument(catalog, classId, `Случайный ${classId}`)
        // На втором прогоне 2014 проверяем рост с выбором вида гения.
        if (classId === 'warlock' && target === 12) {
          document.character.subclass = 'Гений'
          document.character.phbCreation.classChoices.genie_kind = 'dao'
          document.character.knownSpellIds[2] = 'sanctuary'
        }
        expectStatus(await sendCommand(player, code, `import-${actorId}`, { command_type: 'ImportCharacter', actor_id: actorId, document }))
        const imported = await view(player, code, actorId)
        // Так было после импорта: первый уровень и поэтапная подготовка.
        assert.equal(imported.level, 1, label)
        assert.equal(imported.characterSetupStage, 'leveling', label)
        const { hero } = await advance(next, player, code, actorId, target, rulesetId, seeded(start * 31 + index + target), policy)
        assertCompleteHero(hero, { target, label })
        if (classId === 'cleric' && rulesetId === 'dnd_5e_2014') {
          assert.deepEqual(hero.creationBenefits.domain_spells, ['bless', 'cure-wounds'])
          assert.ok(!hero.preparedSpellIds.some((id) => hero.creationBenefits.domain_spells.includes(id)), label)
        }
        if (classId === 'warlock' && target === 12) {
          assert.equal(hero.subclass, 'Гений')
          assert.deepEqual(hero.creationBenefits.expanded_spells, ['detect-evil-and-good', 'sanctuary'])
          assert.ok(hero.knownSpellIds.includes('sanctuary'), label)
        }
        if (policy) {
          const entry = catalog.classes.find((option) => option.id === classId)
          assert.ok(entry.subclasses.some((option) => option.name === hero.subclass), `${label}: подкласс доступен и в мастере`)
          assert.ok(hero.selectedFeatureIds.every((id) => policy.feature_ids.includes(id)), `${label}: доступные умения`)
        }
        if (target === 12) {
          const levels = classId === 'fighter' ? [4, 6, 8, 12] : classId === 'rogue' ? [4, 8, 10, 12] : [4, 8, 12]
          assert.deepEqual(Object.keys(hero.abilityScoreIncreases).map(Number), levels, label)
          if (hero.subclass === 'Чемпион') assert.equal(new Set(hero.selectedFeatureIds).size, 2, label)
          if (hero.subclass === 'Коллегия доблести') assert.ok(hero.combatActions.some((card) => card.id === 'extra-attack'), label)
        }
        if (target === 12 || policy) {
          for (const id of [...hero.knownSpellIds, ...hero.preparedSpellIds]) {
            const source = spellSources.get(id)
            assert.ok(source?.sourceBooks.some((book) => /^player's handbook$/iu.test(book)), `${label}: книга заклинания ${id}`)
            const secret = hero.bardSecrets?.['6']?.includes(id) || hero.bardSecrets?.['10']?.includes(id)
            assert.ok(source.sourceClasses.includes(casterNames[classId]) || hero.creationBenefits?.expanded_spells?.includes(id) || secret, `${label}: классовый список ${id}`)
          }
        }
        assert.ok(hero.maxHp > imported.maxHp, `${label}: хиты выросли`)
        // Выбор после подготовки ничего не меняет: повтор не шлёт команд.
        assert.equal(next(hero, target, rulesetId, seeded(7), policy), null, `${label}: подготовка закончена`)
        const casting = hero.combatSpells?.length > 0 || (hero.knownSpellIds ?? []).length > 0
        if (['bard', 'cleric', 'druid', 'sorcerer', 'warlock', 'wizard'].includes(classId)) {
          assert.ok(casting, `${label}: заклинания выбраны`)
          if (['cleric', 'druid', 'wizard'].includes(classId)) assert.ok((hero.preparedSpellIds ?? []).length > 0, `${label}: заклинания подготовлены`)
        }
      }
    }
  }

  // Подготовка переживает перезапуск: уровень и выборы — из журнала.
  await server.restart()
  const reloaded = await view(owner, 'RNDA-1', 'hero-slot-1')
  assertCompleteHero(reloaded, { target: 7, label: 'после перезапуска' })
  const twelfth = await view(owner, 'RNDP-1', 'hero-slot-1')
  assertCompleteHero(twelfth, { target: 12, label: '12-й уровень после перезапуска' })
  assert.equal(twelfth.maxHp, twelfth.characterSheet.hit_points.value)
})

test('случайная подготовка идёт тем же путём прав и повторов, что ручная', { timeout: runnerTimeout(120_000) }, async (t) => {
  const server = await startTestServer(t)
  const { modules: [client] } = await compileClientModules(['src/random-hero-advancement.ts'], { args: ['--resolveJsonModule', 'src/phb-rules.d.ts'] })
  const next = client.nextRandomAdvancementCommand
  const { client: owner } = await registerUser(server)
  const code = 'RND-RIGHTS'
  const { state } = await createCampaign(owner, { code, bootstrap: { worldTemplateId: 'astohan-plains', campaignMode: 'adventure', rulesetId: 'dnd_5e_2014', startLevel: 7, slotCount: 2 } })
  const catalog = await roomCatalog(owner, state)
  const { client: stranger } = await addPlayer(server, owner, code, { heroIds: ['hero-slot-2'] })
  expectStatus(await sendCommand(owner, code, 'import', { command_type: 'ImportCharacter', actor_id: 'hero-slot-1', document: levelOneDocument(catalog, 'fighter', 'Борен') }))

  // Недоготовленный герой не действует в мире — только команды подготовки.
  const blocked = await sendCommand(owner, code, 'early-move', { command_type: 'MoveActor', actor_id: 'hero-slot-1', to: { x: 1, y: 1 } })
  assert.equal(blocked.body?.code, 'CHARACTER_SETUP_REQUIRED')

  // Чужой игрок не может повысить и выбрать за владельца.
  const random = seeded(11)
  const first = next(await view(owner, code, 'hero-slot-1'), 7, 'dnd_5e_2014', random, catalog.catalog_policy)
  assert.ok(first)
  const forbidden = await sendCommand(stranger, code, 'stranger-step', first)
  assert.notEqual(forbidden.status, 200)
  assert.equal((await view(owner, code, 'hero-slot-1')).level, 1)

  // Шаг с тем же ключом не применяется дважды.
  const levelUp = { command_type: 'LevelUp', actor_id: 'hero-slot-1', expected_level: 1 }
  const raised = expectStatus(await sendCommand(owner, code, 'level-1', levelUp))
  const retry = expectStatus(await sendCommand(owner, code, 'level-1', levelUp))
  assert.equal(retry.idempotent_replay, true)
  assert.equal(retry.state_version, raised.state_version)
  assert.equal((await view(owner, code, 'hero-slot-1')).level, 2)

  // Подготовка продолжается с того места, где остановилась.
  const { hero } = await advance(next, owner, code, 'hero-slot-1', 7, 'dnd_5e_2014', random, catalog.catalog_policy)
  assertCompleteHero(hero, { target: 7, label: 'fighter после повтора' })
  const early = await sendCommand(owner, code, 'past-start', { command_type: 'LevelUp', actor_id: 'hero-slot-1', expected_level: 7 })
  assert.equal(early.body?.code, 'LEVEL_UP_PROGRESSION_REQUIRED')
})

async function magicCreationFixture(t) {
  const { replayEvents, resolveCommand } = await import('./kit/fixtures.mjs')
  const { client } = await setupAdmin(await startTestServer(t))
  const state = {
    ruleset_id: 'dnd_5e_2014', catalog_policy_id: 'phb-2014-core-v1', character_start_level: 3,
    players: [{ id: 'hero', characterSetupRequired: true }],
  }
  const catalog = await roomCatalog(client, state)
  const options = { fixed: 15, context: { allowedActorIds: ['hero'] } }
  const submit = (document) => resolveCommand({ command_type: 'ImportCharacter', actor_id: 'hero', document }, state, options)
  return { catalog, state, options, submit, resolveCommand, replayEvents }
}

test('2014 — после подтверждения первого уровня источник даров закреплён за героем', { timeout: runnerTimeout(120_000) }, async (t) => {
  const { catalog, options, submit, resolveCommand } = await magicCreationFixture(t)
  // Смена выбора до импорта разрешена. После подтверждения смена
  // источника дара без пересборки листа должна быть отклонена.
  for (const [key, other] of [['cleric', 'Домен света'], ['warlock', 'Исчадие'], ['sorcerer', 'Дикая магия']]) {
    const original = levelOneDocument(catalog, key, 'Ли')
    const created = await submit(original)
    const saved = created.state.players[0]
    assert.notEqual(saved.subclass, other)
    const choices = { command_type: 'SetCharacterChoices', actor_id: 'hero', class_skill_proficiencies: saved.classSkillProficiencies, selected_feature_ids: [] }
    for (const subclass of [other, '']) {
      await assert.rejects(resolveCommand({ ...choices, subclass }, created.state, options), { code: 'CHARACTER_CHOICE_NOT_ALLOWED' })
    }
    const kept = await resolveCommand(choices, created.state, options)
    assert.equal(kept.state.players[0].subclass, saved.subclass)
    assert.deepEqual(kept.state.players[0].creationBenefits, saved.creationBenefits)
    const legacy = structuredClone(created.state)
    delete legacy.players[0].phbCreation
    assert.equal((await resolveCommand({ ...choices, subclass: other }, legacy, options)).state.players[0].subclass, other)
  }
})

test('2014 — дары доменов и расширенные списки покровителей на первом уровне', { timeout: runnerTimeout(120_000) }, async (t) => {
  const { catalog, state, options, submit, resolveCommand, replayEvents } = await magicCreationFixture(t)
  const subclasses = (key) => catalog.phb.classes.find((entry) => entry.id === key).subclass_options
  const cardIds = new Set(catalog.phb.spells.map((spell) => spell.id))
  const canonical = (id) => id === 'tashas_hideous_laughter' ? 'tasha-s-hideous-laughter' : id.replaceAll('_', '-')
  assert.equal(subclasses('warlock').length, 9)
  for (const patron of subclasses('warlock')) {
    for (const [kind, bonus] of Object.entries(patron.genie_spells ?? { none: null })) {
      const pair = [...patron.expanded_spell_list[1], ...(bonus ? [bonus] : [])].map(canonical)
      assert.equal(pair.length, 2, patron.label)
      assert.ok(pair.every((id) => cardIds.has(id)), patron.label)
      const document = levelOneDocument(catalog, 'warlock', 'Ли')
      const hero = document.character
      hero.subclass = patron.label
      if (bonus) hero.phbCreation.classChoices.genie_kind = kind
      hero.knownSpellIds.splice(2, 2, ...pair)
      const result = await submit(document)
      const saved = result.state.players[0]
      assert.deepEqual(saved.knownSpellIds, hero.knownSpellIds)
      assert.deepEqual(saved.creationBenefits.expanded_spells, pair)
      assert.deepEqual(await replayEvents(state, result.events), result.state)
    }
  }
  const noKind = levelOneDocument(catalog, 'warlock', 'Ли')
  noKind.character.subclass = 'Гений'
  await assert.rejects(submit(noKind), { code: 'IMPORT_PHB_CHOICES_INVALID' })
  noKind.character.phbCreation.classChoices.genie_kind = 'unknown'
  await assert.rejects(submit(noKind), { code: 'IMPORT_PHB_CHOICES_INVALID' })
  const foreign = levelOneDocument(catalog, 'warlock', 'Ли')
  foreign.character.subclass = 'Архифея'
  foreign.character.knownSpellIds[2] = 'command'
  await assert.rejects(submit(foreign), /недоступн|заклинани/u)

  assert.equal(subclasses('cleric').length, 14)
  for (const domain of subclasses('cleric')) {
    const pair = domain.domain_spells[1].map(canonical)
    assert.equal(pair.length, 2, domain.label)
    assert.ok(pair.every((id) => cardIds.has(id)), domain.label)
    const document = levelOneDocument(catalog, 'cleric', 'Ли')
    const hero = document.character
    hero.subclass = domain.label
    const choices = hero.phbCreation.classChoices
    if (domain.id === 'knowledge') Object.assign(choices, { knowledge_skills: ['religion', 'nature'], knowledge_languages: ['celestial', 'orc'] })
    if (domain.id === 'nature') Object.assign(choices, { nature_skill: 'survival', nature_cantrip: 'guidance' })
    if (domain.id === 'nature' || domain.id === 'light') {
      await assert.rejects(submit(document), { code: 'IMPORT_PHB_SPELL_COUNT_INVALID' })
      hero.knownSpellIds = ['resistance', 'sacred-flame', 'thaumaturgy']
    }
    const prepared = ['healing-word', 'inflict-wounds', 'guiding-bolt', 'purify-food-and-drink']
    hero.preparedSpellIds = [...pair, ...prepared]
    const result = await submit(document)
    const saved = result.state.players[0]
    assert.deepEqual(saved.creationBenefits.domain_spells, pair)
    assert.deepEqual(saved.preparedSpellIds, prepared)
    assert.deepEqual(await replayEvents(state, result.events), result.state)
    if (domain.id === 'light' || domain.id === 'life') {
      // До исправления можно было сохранить повтор. Старое событие
      // воспроизводит исходный лист независимо от новых правил команды.
      const legacy = structuredClone(result.events)
      const patch = legacy.find((event) => event.event_type === 'CharacterImported').payload.patch
      if (domain.id === 'life') patch.preparedSpellIds = ['bless', 'cure-wounds']
      else patch.knownSpellIds[0] = 'light'
      const restored = (await replayEvents(state, legacy)).players[0]
      assert.deepEqual(restored.preparedSpellIds, patch.preparedSpellIds)
      assert.deepEqual(restored.knownSpellIds, patch.knownSpellIds)
    }
    if (domain.id === 'life') {
      const again = await resolveCommand({
        command_type: 'SetSpellSelections', actor_id: 'hero',
        known_spell_ids: saved.knownSpellIds, prepared_spell_ids: hero.preparedSpellIds,
      }, result.state, options)
      assert.deepEqual(again.state.players[0].preparedSpellIds, prepared)
    }
  }
})
