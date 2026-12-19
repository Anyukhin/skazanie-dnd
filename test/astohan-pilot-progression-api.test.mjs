import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import { compileClientModules } from './kit/client-ts.mjs'
import { experienceForLevel } from './kit/fixtures.mjs'
import { pilotImportDocument } from './kit/astohan-pilot.mjs'
import { addPlayer, createCampaign, expectStatus, registerUser, sendCommand, setupAdmin, startTestServer } from './kit/http.mjs'
import { readJournal } from './kit/journal.mjs'
import { runnerTimeout } from './shared-runner-timeout.mjs'

const RULESET = 'dnd_5e_2014'
// Каталог пилотных листов — данные (`astohanPilotBuildCatalog` отдаёт их копию).
const astohanPilotBuildCatalog = () => JSON.parse(readFileSync(new URL('../data/astohan-pilot-builds-v1.json', import.meta.url), 'utf8'))
// Шаги мастера героя после первого уровня — те, что шлёт клиент (`src/astohan-pilot-builds.ts`).
const stagedCommandsForPilotBuild = async (/** @type {any} */ recipe, /** @type {string} */ actorId) => {
  const { modules: [client] } = await compileClientModules(['src/astohan-pilot-builds.ts'])
  return client.stagedCommandsForPilotBuild(recipe, actorId)
}
const PILOT = 'PILOT-HTTP'
const ADVANCE = 'PILOT-LEVELS'

test('пилотные листы 7–12-го уровня, Ярость и Безрассудная атака работают через HTTP', { timeout: runnerTimeout(180_000) }, async (t) => {
  const server = await startTestServer(t, { dice: { format: 'skazanie.test-dice/1', rules: [{ sides: 20, value: 14 }, { value: 'min' }] } })
  const { client: admin } = await setupAdmin(server)
  const { client: owner } = await registerUser(server)
  const { builds, target_level: startLevel } = astohanPilotBuildCatalog()
  const { state: fresh } = await createCampaign(owner, { code: PILOT, bootstrap: {
    worldTemplateId: 'astohan-plains', campaignMode: 'adventure', rulesetId: RULESET, startLevel, slotCount: builds.length,
  } })
  assert.equal(fresh.catalog_policy_id, 'phb-2014-core-v1')
  const catalog = expectStatus(await owner.get(`/api/rulesets/${RULESET}/character-creation?catalog_policy_id=${fresh.catalog_policy_id}`))
  const optionalFeatures = new Set(['instinctive-pounce', 'quickened-healing'])
  const view = async (client, code, actorId) => expectStatus(await client.get(`/api/rooms/${code}`)).state.players.find((entry) => entry.id === actorId)
  for (const [index, recipe] of builds.entries()) {
    const actorId = `hero-slot-${index + 1}`
    const player = index === 0 ? owner : (await addPlayer(server, owner, PILOT, { heroIds: [actorId] })).client
    const document = pilotImportDocument(catalog, recipe, `Герой ${index + 1}`)
    expectStatus(await sendCommand(player, PILOT, `pilot-import-${actorId}`, { command_type: 'ImportCharacter', actor_id: actorId, document }))
    for (const [step, command] of (await stagedCommandsForPilotBuild(recipe, actorId)).entries()) {
      expectStatus(await sendCommand(player, PILOT, `pilot-${actorId}-${step}`, command))
    }
    const hero = await view(player, PILOT, actorId)
    assert.equal(hero.characterClass, recipe.class)
    assert.equal(hero.level, startLevel)
    assert.equal(hero.characterSetupRequired, false)
    const actions = new Map(hero.combatActions.map((action) => [action.id, action]))
    for (const id of recipe.exposed_actions) {
      if (optionalFeatures.has(id)) assert.ok(!actions.has(id), `Книга игрока не даёт ${id}`)
      else assert.equal(actions.get(id)?.mechanicsSupport, 'verified', `${recipe.id}/${id}`)
    }
    const early = await sendCommand(player, PILOT, `early-${actorId}`, { command_type: 'LevelUp', actor_id: actorId, expected_level: startLevel })
    assert.equal(early.body?.code, 'LEVEL_UP_PROGRESSION_REQUIRED')
  }

  const { state: prepared } = await readJournal(server, PILOT)
  // Подготовка высокой награды тестовой кампании. Сами повышения и выбор
  // характеристики проходят через тот же маршрут, что в обычной игре.
  const twelfthLevelExperience = await experienceForLevel(12)
  await createCampaign(admin, { code: ADVANCE, state: {
    ruleset_id: RULESET, character_start_level: startLevel, activePlayerId: 'hero-slot-1', partyMemberIds: prepared.partyMemberIds,
    players: prepared.players.map((hero) => ({ ...hero, experience: twelfthLevelExperience })),
  } })
  for (const [index, recipe] of builds.entries()) {
    const actorId = `hero-slot-${index + 1}`
    const { client: player } = await addPlayer(server, admin, ADVANCE, { heroIds: [actorId] })
    const before = await view(player, ADVANCE, actorId)
    // У той же партии в прежней кампании без политики сохраняются
    // все прежние карточки рецепта, включая дополнительные возможности.
    const actions = new Map(before.combatActions.map((action) => [action.id, action]))
    for (const id of recipe.exposed_actions) assert.equal(actions.get(id)?.mechanicsSupport, 'verified', `${recipe.id}/${id}`)
    const ability = { fighter: 'con', monk: 'dex' }[recipe.class] ?? 'str'
    const features = [...recipe.features]
    for (let level = startLevel; level < 12; level += 1) {
      const command = { command_type: 'LevelUp', actor_id: actorId, expected_level: level }
      const key = `level-${actorId}-${level}`
      const raised = expectStatus(await sendCommand(player, ADVANCE, key, command))
      assert.equal((await view(player, ADVANCE, actorId)).level, level + 1)
      if (level === startLevel) {
        const retry = expectStatus(await sendCommand(player, ADVANCE, key, command))
        assert.equal(retry.idempotent_replay, true)
        assert.equal(retry.state_version, raised.state_version)
      }
      if (level === 9 && recipe.subclass === 'Чемпион') {
        features.push('fighting-style-dueling')
        expectStatus(await sendCommand(player, ADVANCE, `second-style-${actorId}`, {
          command_type: 'SetCharacterChoices', actor_id: actorId, subclass: recipe.subclass,
          class_skill_proficiencies: recipe.class_skills, selected_feature_ids: features,
        }))
        assert.deepEqual((await view(player, ADVANCE, actorId)).selectedFeatureIds, features)
      }
      if (level === 7 || level === 11) {
        const selected = level === 7 ? ability : 'int'
        expectStatus(await sendCommand(player, ADVANCE, `asi-${actorId}-${level + 1}`, {
          command_type: 'SetCharacterChoices', actor_id: actorId, subclass: recipe.subclass,
          class_skill_proficiencies: recipe.class_skills, selected_feature_ids: features,
          ability_score_level: level + 1, ability_score_increases: [selected],
        }))
        const updated = await view(player, ADVANCE, actorId)
        assert.equal(updated.maxHp, updated.characterSheet.hit_points.value, recipe.id)
        assert.deepEqual(updated.abilityScoreIncreases[String(level + 1)], [selected])
      }
    }
    const hero = await view(player, ADVANCE, actorId)
    assert.equal(hero.abilities[ability], Math.min(20, before.abilities[ability] + 2), recipe.id)
    assert.ok(hero.maxHp > before.maxHp, recipe.id)
  }
  await server.restart()
  const loaded = expectStatus(await admin.get(`/api/rooms/${ADVANCE}`)).state
  assert.deepEqual(loaded.players.map((hero) => hero.level), [12, 12, 12, 12])
  assert.equal(loaded.players.find((hero) => hero.characterClass === 'fighter').selectedFeatureIds.length, 2)

  const barbarian = prepared.players.find((hero) => hero.characterClass === 'barbarian')
  const actorId = barbarian.id
  const axe = barbarian.inventory.find((item) => /greataxe$/u.test(item.catalog_id ?? item.catalogId ?? ''))
  assert.ok(axe)
  const dexWeapon = { id: 'dex-weapon', name: 'Клинок', type: 'weapon', quantity: 1, equipped: true,
    combat: { kind: 'melee', ability: 'dex', damage: '1d6', damageType: 'piercing', normalRange: 5 },
  }
  const duel = 'PILOT-BARBARIAN'
  await createCampaign(admin, { code: duel, state: {
    ruleset_id: RULESET, character_start_level: startLevel, activePlayerId: actorId, partyMemberIds: [actorId],
    players: [{ ...barbarian, x: 0, y: 0, inventory: [{ ...axe, equipped: true }, dexWeapon] }],
    enemies: [{ id: 'target', name: 'Противник', x: 1, y: 0, hp: 40, maxHp: 40, armor: 10, alive: true }],
    scene: { turn: 1, cells: [0, 1].map((x) => ({ x, y: 0, type: 'floor', revealed: true })) },
    mechanics: { combat: { active: true, round: 1, active_index: 0, initiative: [{ actor_id: actorId }, { actor_id: 'target' }],
      action_economy: { [actorId]: { action: true, bonus_action: true } },
    } },
  } })
  const { client: player } = await addPlayer(server, admin, duel, { heroIds: [actorId] })
  const readBattle = async () => expectStatus(await player.get(`/api/rooms/${duel}`)).state
  const before = await readBattle()
  const action = (id) => before.players[0].combatActions.find((entry) => entry.id === id)
  const use = (id) => sendCommand(player, duel, id, { command_type: 'UseCombatAction', actor_id: actorId, action_id: id })
  for (const [id, condition] of [['rage', 'raging'], ['reckless-attack', 'reckless']]) {
    assert.ok(action(id), id)
    const result = expectStatus(await use(id))
    assert.ok(result.mechanics.some((event) => event.event_type === 'ConditionAdded' && event.payload.condition === condition))
  }
  assert.equal(expectStatus(await use('rage')).idempotent_replay, true)
  const denied = await sendCommand(player, duel, 'rage-again', { command_type: 'UseCombatAction', actor_id: actorId, action_id: 'rage' })
  expectStatus(denied, 400)
  const ready = await readBattle()
  assert.equal(ready.mechanics.resources[actorId].rage.current, before.mechanics.resources[actorId].rage.current - 1)
  const forecast = (itemId) => ready.combatForecast.targets.target.find((entry) => entry.item_id === itemId)
  assert.ok(forecast(axe.id).advantage_sources.includes('безрассудная атака'))
  assert.ok(!forecast(dexWeapon.id).advantage_sources.includes('безрассудная атака'))
  for (const [item, mode, rageBonus] of [[axe, 'advantage', 2], [dexWeapon, 'normal', 0]]) {
    const result = expectStatus(await sendCommand(player, duel, `attack-${item.id}`, {
      command_type: 'MakeAttack', actor_id: actorId, target_id: 'target', item_id: item.id,
    }))
    const events = result.mechanics
    assert.equal(events.find((event) => event.event_type === 'AttackResolved')?.payload.mode, mode)
    const rolled = events.find((event) => event.event_type === 'DieRolled' && event.payload.purpose === 'damage')?.payload.total
    assert.equal(events.find((event) => event.event_type === 'DamageApplied')?.payload.applied_amount, rolled + rageBonus)
  }
  const raging = (state) => state.mechanics.conditions[actorId]?.find((entry) => entry.id === 'raging')
  const command = (client, command_type) => sendCommand(client, duel, command_type, { command_type, actor_id: actorId })
  expectStatus(await command(admin, 'EndCombat'))
  assert.ok(raging(await readBattle()))
  const rest = expectStatus(await command(player, 'StartRest'))
  assert.equal(rest.mechanics.find((event) => event.event_type === 'TimeAdvanced')?.payload.elapsed_seconds, 3600)
  expectStatus(await command(player, 'CompleteRest'))
  assert.equal(raging(await readBattle()), undefined)
  await server.restart()
  expectStatus(await command(admin, 'StartCombat'))
  const next = await readBattle()
  assert.equal(next.mechanics.combat.active, true)
  assert.equal(raging(next), undefined)
  assert.equal(next.mechanics.resources[actorId].rage.current, ready.mechanics.resources[actorId].rage.current)
})
