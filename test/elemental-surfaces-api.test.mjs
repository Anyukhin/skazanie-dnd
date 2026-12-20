import assert from 'node:assert/strict'
import test from 'node:test'
import { expectStatus, setupAdmin, startTestServer } from './kit/http.mjs'
import { runnerTimeout } from './shared-runner-timeout.mjs'

test('На арене огонь поджигает масло, холод и молния меняют воду', { timeout: runnerTimeout(90_000) }, async t => {
  const { client } = await setupAdmin(await startTestServer(t))
  const play = '/api/admin/combat-lab/play'
  for (const [spell_id, surface] of [['burning-hands', 'fire'], ['lightning-bolt', 'charged'], ['ray-of-frost', 'ice']]) {
    const battle = expectStatus(await client.post(play, { seed: 1, scenario: 'surfaces' }))
    const aim = surface === 'ice' ? { target_id: 'enemy' } : { to: { x: 4, y: 2 } }
    const input = {
      id: battle.id, version: battle.version,
      command: { command_type: 'CastSpell', spell_id, actor_id: battle.actorId, ...aim },
    }
    const after = expectStatus(await client.post(play + '/step', input))
    assert.deepEqual(expectStatus(await client.post(play + '/step', input)), after)
    const mark = after.view.mechanics.terrain_marks?.find(m => m.spell_id === spell_id)
    assert.ok(mark, spell_id)
    if (surface === 'fire') assert.ok(mark.burning_cells.some(c => c.x === 3 && c.y === 2))
    else assert.ok(mark.cells.some(c => c.surface === surface && c.y === 2), surface)
  }
})
