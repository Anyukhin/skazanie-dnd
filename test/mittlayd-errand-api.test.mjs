import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { addPlayer, createCampaign, expectStatus, sendCommand, setupAdmin, startTestServer } from './kit/http.mjs'
import { readJournal } from './kit/journal.mjs'
import { runnerTimeout } from './shared-runner-timeout.mjs'

const location_id = 'astohan-mittlayd'
const { residents } = JSON.parse(readFileSync(new URL('../data/open-world-residents.json', import.meta.url)))
const fema = location_id + '-tavern-0-resident-0'
const miller = location_id + '-shop-1-resident-0'
const jost = location_id + '-tavern-0-resident-1'
const errand_id = 'last-milling'
const heroes = ['runa', 'leif']
const balance = state => state.players.map(({currency: {platinum=0, gold=0, silver=0, copper=0}}) =>
  platinum*1000 + gold*100 + silver*10 + copper)

test('Последний помол. Два игрока выполняют одно поручение, Фема платит один раз за любой путь', {timeout: runnerTimeout(120_000)}, async t => {
  const server = await startTestServer(t)
  const {client: admin} = await setupAdmin(server)
  for (const route of ['mill', 'river']) {
    const code = 'MITT-' + route.toUpperCase()
    const addresses = [fema, miller, jost, fema]
    const positions = Object.fromEntries(heroes.map((id, i) => {
      const {x,z} = residents.find(r => r.id === addresses[i])
      return [id, {x: 2+i, y: 3, world: {location_id, x: i ? x + 2.2 : 1063.7, z: i ? z + 1.3 : 734.85}}]
    }))
    await createCampaign(admin, {code, state: {
      sessionCode: code, partyMemberIds: heroes, activePlayerId: heroes[0], engine_mode: 'enforce',
      campaignConcept: {campaign_mode: 'adventure', arc: {version: 'skazanie:scenario-arc-v1', scenario_id: 'astohan-dragon-hunt', scenario_version: 1}},
      players: heroes.map((id,i) => ({id, character: id, hp:20, maxHp:20, x:2+i, y:3, inventory:[], currency:{gold:1}})),
      scene: {title:'Таверна', location:'Митглайд', location_id, turn:1, cells:[]},
      mechanics: {positions},
      stormberg_errands: {salt: {stage:1, choice_id:'accept', actor_id:'runa'}},
    }})
    const first = (await addPlayer(server, admin, code, {heroIds: [heroes[0]]})).client
    const second = (await addPlayer(server, admin, code, {heroIds: heroes.slice(1)})).client
    const room = async client => expectStatus(await client.get('/api/rooms/' + code)).state.stormberg_errands
    assert.equal((await room(second)).salt.stage, 1)
    assert.equal((await room(second)).salt.resident_id, '')
    for (const [i,choice_id] of ['accept', route, 'collect-' + route, 'redeem'].entries()) {
      const client = i === 1 ? second : first
      if (i === 1) {
        expectStatus(await sendCommand(second, code, 'approach-miller', {command_type:'MoveActor', actor_id:heroes[1], world_walk:{version:1,path:[{x:1046.8,z:742.2}]}}))
      }
      if (i >= 2) {
        const point = i === 2 ? {x:1065.35, z:735.3} : {x:1063.7, z:734.85}
        expectStatus(await sendCommand(first, code, 'move-'+i, {command_type:'MoveActor', actor_id:heroes[0], world_walk:{version:1,path:[point]}}))
      }
      const step = (await room(client))[errand_id]
      assert.equal(step.stage, i)
      assert.equal(step.resident_id, addresses[i])
      assert.ok(step.choices.some(c => c.id === choice_id))
      const command = {command_type:'AdvanceErrand', actor_id:heroes[i === 1 ? 1 : 0], resident_id:addresses[i], errand_id, choice_id}
      if (i === 0) {
        assert.equal((await sendCommand(second, code, 'foreign', command)).body.code, 'ACTOR_FORBIDDEN')
        assert.equal((await sendCommand(second, code, 'far', {...command, actor_id:heroes[1]})).body.code, 'ERRAND_OUT_OF_REACH')
        assert.equal((await sendCommand(first, code, 'skip', {...command, choice_id:'redeem', receipt:'mill'})).body.code, 'ERRAND_STEP_UNAVAILABLE')
      }
      if (i === 2) {
        assert.equal(step.route,route)
        const wrong = route === 'mill' ? 'collect-river' : 'collect-mill'
        assert.equal((await sendCommand(client, code, 'wrong', {...command, choice_id:wrong})).body.code, 'ERRAND_STEP_UNAVAILABLE')
      }
      if (i === 3) assert.equal(step.receipt,route)
      const result = expectStatus(await sendCommand(client, code, choice_id, {...command, reward_cp:9999}))
      const next = result.authoritative_state.stormberg_errands[errand_id]
      assert.equal(next.stage,i+1)
      assert.equal(next.done,i === 3)
      assert.deepEqual(next,(await room(i === 1 ? first : second))[errand_id])
      assert.equal(expectStatus(await sendCommand(client, code, choice_id, command)).idempotent_replay,true)
      assert.equal((await sendCommand(client, code, 'repeat-'+i, command)).body.code,'ERRAND_STEP_UNAVAILABLE')
    }
    const head = await readJournal(server, code)
    const replay = await readJournal(server, code, {useSnapshots:false})
    assert.deepEqual(balance(head.state),[150,100])
    assert.deepEqual(balance(replay.state),balance(head.state))
    assert.deepEqual(replay.state.stormberg_errands,head.state.stormberg_errands)
    assert.equal(replay.state.stormberg_errands[errand_id].receipt,undefined)
    assert.equal(replay.state.stormberg_errands[errand_id].route,route)
    assert.equal(replay.state.stormberg_errands.salt.stage,1)
  }
})
