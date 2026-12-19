import assert from 'node:assert/strict'
import test from 'node:test'
import { createCampaignState, normalizeCampaignState } from './kit/fixtures.mjs'
import { addPlayer, createCampaign, expectStatus, sendCommand, setupAdmin, startTestServer } from './kit/http.mjs'
import { readJournal } from './kit/journal.mjs'
import { runnerTimeout } from './shared-runner-timeout.mjs'

const code = 'CROWN-TRIAL'
const king = 'astohan-ares'
const players = ['boren', 'rina'].map((id, index) => ({
  id, character: index ? 'Рина' : 'Борен', name: index ? 'Рина' : 'Борен', characterClass: 'fighter', level: 7,
  hp: 60, maxHp: 60, armor: 8, inventory: [],
  abilities: { str: 16, dex: 16, con: 14, int: 9, wis: 10, cha: 10 },
}))

async function court(t, { death = false, staged = false, city = false } = {}) {
  const server = await startTestServer(t, {
    storagePrefix: 'skazanie-trial-',
    dice: { format: 'skazanie.test-dice/1', rules: [
      { purpose: '^crown_trial:stealth$', sides: 20, value: 2 },
      { purpose: '^crown_trial:persuasion$', sides: 20, value: 19 },
      { purpose: '^death_saving_throw$', sides: 20, value: death ? 2 : 13 },
      { actor: '^(boren|rina)$', sides: 20, value: 13 },
      { sides: 20, value: 19 }, { value: 'max' },
    ] },
  })
  const { client: admin } = await setupAdmin(server)
  const state = await normalizeCampaignState(await createCampaignState({
    code, worldTemplateId: 'astohan-plains', rulesetId: 'dnd_5e_2014', players, campaignMode: 'adventure',
  }))
  if (city) state.ares_departure_required = true
  if (staged) {
    Object.assign(state.players[0], { characterSetupRequired: true, characterSetupStage: 'leveling' })
    Object.assign(state.players[1], { hp: 0, alive: false })
    state.mechanics.death = { campaign_status: 'active', heroes: { rina: { status: 'dead' } }, saving_throws: {} }
    state.mechanics.encounter = { id: 'fight', enemy_ids: [king], status: 'ended', outcome: 'party_incapacitated' }
    state.mechanics.crown_trial = { schema_version: 1, encounter_id: 'fight', status: 'held', survivors: ['boren'], summary: 'Плен' }
  }
  await createCampaign(admin, { code, state: { ...state, locationMaps: undefined, messages: [], battleLog: [] } })
  const clients = []
  for (const hero of players) clients.push((await addPlayer(server, admin, code, { heroIds: [hero.id], name: hero.name })).client)
  const command = (index, key, input) => sendCommand(clients[index], code, key, { actor_id: players[index].id, ...input })
  const vote = (index, id, key, option = 'accept') => clients[index].post('/api/campaigns/' + code + '/party-decisions/' + id + '/votes', {
    actor_id: players[index].id, option_id: option, idempotency_key: key,
  })
  const room = async index => expectStatus(await clients[index].get('/api/rooms/' + code)).state
  const journal = () => readJournal(server, code)
  if (staged) return { command, vote, room, journal }
  if (city) {
    for (const i of [0, 1]) for (const option_id of ['task', 'depart']) {
      expectStatus(await command(i, option_id+'-'+i, { command_type: 'ChooseDialogueOption', npc_id: king, option_id }))
    }
  }
  const attack = expectStatus(await command(0, 'attack', { command_type: 'AttackNpc', npc_id: king })).authoritative_state.agentInteraction
  expectStatus(await vote(0, attack.id, 'attack-boren'))
  let current = expectStatus(await vote(1, attack.id, 'attack-rina')).state
  for (let turn = 0; turn < 30 && current.mechanics.combat.active; turn++) {
    const combat = current.mechanics.combat
    const actor = combat.reaction_window?.actor_id ?? combat.initiative[combat.active_index].actor_id
    const index = players.findIndex(hero => hero.id === actor)
    assert.ok(index >= 0, 'После хода короля сервер должен вернуть ход игроку')
    const pass = combat.reaction_window
      ? { command_type: 'UseCombatAction', action_id: 'decline-reaction' }
      : { command_type: 'EndTurn' }
    current = expectStatus(await command(index, 'pass-' + turn, pass)).authoritative_state
  }
  assert.equal(current.mechanics.combat.active, false)
  return { server, admin, clients, command, vote, room, journal }
}

test('Арес берёт выживших под стражу, побег и защита требуют единогласия, после суда путь открыт', { timeout: runnerTimeout(150_000) }, async t => {
  const { server, admin, clients, command, vote, room, journal } = await court(t)
  for (const index of [0, 1]) {
    const view = await room(index)
    assert.equal(view.mechanics.crown_trial?.status, 'held')
    assert.equal(view.mechanics.crown_trial.venue, undefined)
    assert.equal(view.mechanics.positions.boren.world, undefined, 'столичная караульная не перемещает героев на равнины')
    assert.deepEqual(view.mechanics.crown_trial.survivors.sort(), ['boren', 'rina'])
    assert.doesNotMatch(JSON.stringify(view), /astohan:ares-v1|action_profiles|server-owned-authored-npc-profile/u)
  }
  for (const input of [
    { command_type: 'StartRest', kind: 'long' },
    { command_type: 'MoveActor', to: { x: 1, y: 1 } },
    { command_type: 'UseLevelTransition', prop_id: 'gallery' },
  ]) assert.equal((await command(0, input.command_type, input)).body.code, 'CROWN_CUSTODY')
  const forbidden = await clients[0].post('/api/narrate', {
    campaignId: code, actor_id: 'boren', idempotency_key: 'leave', request_kind: 'action', action: 'Покидаем Штормберг и идём на заставу.',
  })
  assert.equal(forbidden.body.code, 'CROWN_CUSTODY')
  const escape = { command_type: 'ProposeCrownTrial', choice: 'escape', statement: '' }
  assert.equal((await command(1, 'forged', { ...escape, actor_id: 'boren' })).status, 403)
  assert.equal((await sendCommand(admin, code, 'admin-speech', {
    ...escape, actor_id: 'boren', choice: 'defend', statement: 'Я признаю вину.',
  })).status, 403)
  assert.equal((await command(0, 'skip', { command_type: 'ResolveCrownTrialDecision' })).status, 403)
  const propose = async (key, input) => expectStatus(await command(0, key, input)).authoritative_state.agentInteraction
  const veto = await propose('veto', escape)
  assert.equal(veto.expiresAt, 0)
  assert.ok(!expectStatus(await vote(1, veto.id, 'veto-alone', 'decline')).state.agentInteraction)
  const split = await propose('split', escape)
  assert.equal(split.requiredVotes, 2)
  expectStatus(await vote(0, split.id, 'yes'))
  const declined = expectStatus(await vote(1, split.id, 'no', 'decline')).state
  assert.ok(!declined.agentInteraction)
  assert.equal(declined.mechanics.crown_trial.status, 'held')
  const flight = await propose('flight', escape)
  assert.equal(expectStatus(await command(0, 'flight', escape)).idempotent_replay, true)
  expectStatus(await vote(0, flight.id, 'run-one'))
  await server.restart()
  assert.equal((await room(1)).agentInteraction.id, flight.id)
  const caught = expectStatus(await vote(1, flight.id, 'run-two')).state.mechanics.crown_trial
  assert.equal(caught.status, 'caught')
  assert.equal(caught.roll.success, false)
  assert.equal((await command(0, 'again', escape)).body.code, 'INVALID_CROWN_PLEA')
  const statement = 'Не помню, как обнажил клинок. Проверьте, не наложены ли на меня чары.'
  const defense = { ...escape, choice: 'defend', statement }
  const hearing = await propose('plea', defense)
  assert.equal((await room(1)).agentInteraction.crownTrial.statement, statement)
  assert.equal((await command(0, 'plea', { ...defense, statement: 'Другая речь' })).status, 409)
  expectStatus(await vote(1, hearing.id, 'support'))
  const confirm = () => vote(0, hearing.id, 'confirm')
  const outcome = expectStatus(await confirm()).state.mechanics.crown_trial
  assert.equal(outcome.status, 'released')
  assert.equal(outcome.statement, statement)
  assert.equal(outcome.roll.success, true)
  await server.restart()
  expectStatus(await confirm())
  const after = await room(1)
  assert.deepEqual(after.mechanics.crown_trial, outcome)
  assert.equal(after.messages.filter(message => message.text?.includes(statement)).length, 1)
  const result = await journal()
  assert.ok(result.events.some(event => event.event_type === 'ActorMoved' && event.actor_id === king),
    'Арес должен сойти с поста и сам подойти к отряду')
  assert.equal(result.events.filter(event => event.event_type === 'CrownCustodyChanged').length, 3)
  assert.equal(result.state.worldMemory.facts.filter(fact => fact.id.startsWith('fact:crown-trial-')).length, 2)
  assert.ok(result.state.worldMemory.facts.some(fact => fact.id === 'fact:astohan-crown-conflict'))
  assert.ok(result.state.worldMemory.quests.some(quest => quest.id === 'quest:astohan-independent-investigation'))
  assert.equal((await command(0, 'late', defense)).body.code, 'CROWN_TRIAL_UNAVAILABLE')
  // Отряд снова может перемещаться по галерее. Часть соседних клеток
  // может быть занята героями, троном или столом.
  const { x, y } = result.state.mechanics.positions.boren
  let moved = false
  for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    const step = await command(0, 'walk-' + dx + '-' + dy, { command_type: 'MoveActor', to: { x: x + dx, y: y + dy } })
    if (step.status === 200) {
      moved = true
      break
    }
    assert.notEqual(step.body.code, 'CROWN_CUSTODY')
  }
  assert.ok(moved, 'После суда отряд может идти по галерее')
})

test('Окончательная гибель отряда в Штормберге не открывает суд и не лечит погибших', { timeout: runnerTimeout(120_000) }, async t => {
  const { room, journal } = await court(t, { death: true })
  const state = await room(0)
  assert.equal(state.mechanics.death.campaign_status, 'party_defeated')
  assert.ok(!state.mechanics.crown_trial)
  assert.ok(!(await journal()).events.some(event => event.event_type === 'CrownCustodyChanged'))
})

test('Единственный выживший с незавершённым повышением проходит суд и сохраняет подготовку героя', { timeout: runnerTimeout(75_000) }, async t => {
  const { command, vote, room, journal } = await court(t, { staged: true })
  assert.equal((await room(0)).players[0].characterSetupStage, 'leveling')
  assert.equal((await command(0, 'level', { command_type: 'LevelUp' })).body.code, 'CROWN_CUSTODY')
  const ask = expectStatus(await command(0, 'explain', {
    command_type: 'ProposeCrownTrial', choice: 'defend', statement: 'Прошу о снисхождении.',
  })).authoritative_state.agentInteraction
  assert.equal(ask.requiredVotes, 2)
  expectStatus(await vote(0, ask.id, 'vote0'))
  const done = expectStatus(await vote(1, ask.id, 'vote1')).state
  assert.equal(done.mechanics.crown_trial.status, 'released')
  assert.equal(done.players[0].characterSetupStage, 'leveling')
  assert.equal((await journal()).state.mechanics.death.heroes.rina.status, 'dead')
})

test('После личного отъезда выживших ведут в тюрьму, затем на слушание и к выходу из суда', { timeout: runnerTimeout(150_000) }, async t => {
  const { server, command, vote, room, journal } = await court(t, { city:true })
  const held = await room(0)
  assert.equal(held.mechanics.crown_trial.venue,'prison')
  const locations = state => players.map(p => state.mechanics.positions[p.id].world)
  const custody = (await journal()).state
  assert.deepEqual(locations(held), locations(custody))
  assert.ok(locations(held).every(p => p.location_id === custody.scene.location_id))
  assert.deepEqual(locations(held).map(p=>p.z),[192.65,192.65])
  assert.notEqual(locations(held)[0].x,locations(held)[1].x)
  const decide = async (choice,statement='') => {
    const proposal = expectStatus(await command(0,'request-'+choice,{ command_type:'ProposeCrownTrial', choice, statement })).authoritative_state.agentInteraction
    expectStatus(await vote(0,proposal.id,'first-'+choice))
    assert.deepEqual(locations(await room(1)), locations(held), 'первый голос не переводит группу')
    return expectStatus(await vote(1,proposal.id,'second-'+choice)).state
  }
  const returned = await decide('escape')
  assert.equal(returned.mechanics.crown_trial.status,'caught')
  assert.equal(returned.mechanics.crown_trial.venue,'prison')
  assert.deepEqual(locations(returned),locations(held))
  const free = await decide('defend','Прошу выслушать моих товарищей.')
  assert.equal(free.mechanics.crown_trial.status,'released')
  assert.deepEqual(locations(free).map(p=>p.z),[201.65,201.65])
  assert.equal(locations(free)[0].x,1084)
  const events=(await journal()).events.filter(e=>e.event_type==='CrownCustodyChanged')
  assert.deepEqual(events.map(e=>e.payload.venue),['prison','prison','court',undefined])
  assert.deepEqual(events[2].payload.city_transfer.party.map(row=>row.world.z),[194,194])
  await server.restart()
  assert.deepEqual(locations(await room(0)),locations(free))
  assert.deepEqual(locations((await readJournal(server,code,{useSnapshots:false})).state),locations(free))
})
