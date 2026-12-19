import assert from 'node:assert/strict'
import test from 'node:test'
import { expectStatus, setupAdmin, startTestServer } from './kit/http.mjs'
import { runnerTimeout } from './shared-runner-timeout.mjs'

const play = '/api/admin/combat-lab/play'

test('Учебные герои личного стенда применяют черты и метамагию через обычные команды', { timeout: runnerTimeout(90_000) }, async t => {
  const server = await startTestServer(t)
  const { client } = await setupAdmin(server)
  const start = async scenario => expectStatus(await client.post(play, { seed: 1, scenario }))
  const step = async (battle, command) => expectStatus(await client.post(play + '/step', {
    id: battle.id, version: battle.version, command: { actor_id: battle.actorId, ...command },
  }))

  for (const [scenario, item_id, action_id] of [
    ['great-weapon-master', 'greatsword'],
    ['sharpshooter', 'longbow'],
    ['dual-wielder', 'longsword', 'offhand-attack'],
    ['polearm-master', 'glaive', 'polearm-butt-attack'],
  ]) await t.test(scenario, async () => {
    const battle = await start(scenario)
    const target_id = 'enemy'
    if (!action_id) {
      const forecast = battle.view.combatForecast.targets[target_id].find(row => row.item_id === item_id)
      assert.equal(forecast.power_attack_feat, scenario)
    }
    const hit = await step(battle, { command_type: 'MakeAttack', item_id, target_id, power_attack: !action_id })
    if (scenario === 'great-weapon-master') {
      const next = hit.view.combatForecast.targets['enemy-2'].find(row => row.item_id === item_id)
      assert.equal(next.great_weapon_bonus_available, true)
      const after = await step(hit, { command_type: 'MakeAttack', item_id, target_id: 'enemy-2', great_weapon_bonus: true })
      assert.equal(after.view.mechanics.combat.action_economy.hero.bonus_action, false)
    }
    if (action_id) {
      const after = await step(hit, { command_type: 'UseCombatAction', action_id, target_id })
      assert.equal(after.view.mechanics.combat.action_economy.hero.bonus_action, false)
    }
  })

  for (const [spell_id, cost] of [['ray-of-frost', 1], ['hold-person', 2], ['chromatic-orb', 1]]) await t.test(spell_id, async () => {
    const battle = await start('twinned-spell')
    assert.equal(battle.frame.actors.find(actor => actor.id === battle.actorId).name, 'Чародей')
    const card = battle.view.players[0].combatActions.find(action => action.effect?.kind === 'twinned_spell')
    assert.ok(card?.effect.spell_ids.includes(spell_id))
    assert.ok(battle.view.players[0].combatSpells.some(spell => spell.id === spell_id && spell.prepared))
    const target_ids = battle.view.enemies.map(enemy => enemy.id)
    assert.equal(target_ids.length, 2)
    const cast = await step(battle, {
      command_type: 'CastSpell', spell_id, target_ids, twinned: true,
      ...(spell_id === 'chromatic-orb' && { spell_option: 'cold' }),
    })
    assert.equal(cast.view.mechanics.resources.hero.sorcery_points.current, 3 - cost)
  })
  const ordinary = await start('duel')
  assert.equal(ordinary.view.players[0].level, 1)
  assert.equal(ordinary.view.enemies.length, 1)
})
