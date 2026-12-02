import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'

import {
  createCampaign,
  registerUser,
  setupAdmin,
  startTestServer,
  sendCommand,
} from '../test/kit/http.mjs'
import { materializeCatalogItem } from '../test/kit/fixtures.mjs'

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)), '..')
const CAMPAIGN = 'GFX2-LIVE'
const DEFAULT_OUT = join(ROOT, 'tmp', 'gfx2-live-combat')

function argument(name, fallback = '') {
  const index = process.argv.indexOf(name)
  return index < 0 ? fallback : String(process.argv[index + 1] ?? fallback)
}

const OUT = resolve(argument('--out', DEFAULT_OUT))
const configuredBinary = argument('--server-bin', process.env.SKAZANIE_RUST_SERVER_BIN ?? '')
if (configuredBinary) process.env.SKAZANIE_RUST_SERVER_BIN = resolve(configuredBinary)

const economy = () => ({ action: true, bonus_action: true, reaction: true, movement: true, movement_spent: 0 })

function cells() {
  return Array.from({ length: 90 }, (_, index) => ({
    x: index % 15,
    y: Math.floor(index / 15),
    type: 'floor',
    revealed: true,
  }))
}

function hero(id, name, x, characterClass = 'fighter') {
  return {
    id,
    name,
    character: name,
    characterClass,
    level: characterClass === 'wizard' ? 5 : 3,
    hp: 100,
    maxHp: 100,
    armor: 16,
    speed: 30,
    proficiency: 2,
    abilities: characterClass === 'wizard'
      ? { str: 8, dex: 14, con: 14, int: 18, wis: 10, cha: 10 }
      : { str: 16, dex: 14, con: 14, int: 10, wis: 10, cha: 10 },
    attackBonus: characterClass === 'wizard' ? 5 : 7,
    damageDice: characterClass === 'wizard' ? 4 : 8,
    damageBonus: characterClass === 'wizard' ? 2 : 4,
    damageType: 'slashing',
    attackRange: 5,
    inventory: [],
    knownSpellIds: characterClass === 'wizard' ? ['fireball', 'web', 'magic-missile'] : [],
    preparedSpellIds: characterClass === 'wizard' ? ['fireball', 'web', 'magic-missile'] : [],
    x,
    y: 4,
    online: true,
    alive: true,
  }
}

function initialState() {
  const players = [hero('hero-a', 'Ада', 1), hero('hero-b', 'Борис', 3, 'wizard')]
  const enemy = {
    id: 'enemy',
    name: 'Учебный гоблин',
    character: 'Учебный гоблин',
    characterClass: 'fighter',
    level: 3,
    hp: 300,
    maxHp: 300,
    armor: 12,
    speed: 30,
    proficiency: 2,
    abilities: { str: 12, dex: 12, con: 12, int: 8, wis: 8, cha: 8 },
    attackBonus: 4,
    damageDice: 4,
    damageBonus: 1,
    damageType: 'piercing',
    attackRange: 5,
    attack_profile: { id: 'bite', kind: 'melee', range_feet: 5, damage: '1d4+1', damage_type: 'piercing', attack_bonus: 4 },
    action_profiles: [{ id: 'bite', kind: 'melee', range_feet: 5, damage: '1d4+1', damage_type: 'piercing', attack_bonus: 4 }],
    inventory: [],
    x: 2,
    y: 4,
    alive: true,
  }
  return {
    sessionCode: CAMPAIGN,
    campaign: 'GFX‑2 живой бой',
    partyName: 'Два игрока',
    partyMemberIds: players.map(({ id }) => id),
    activePlayerId: 'hero-a',
    ruleset_id: 'dnd_5e_2014',
    ruleset_version: '2014.1.0',
    enabled_house_rules: ['skazanie:2014-preview-legacy-catalogs-v1'],
    players,
    enemies: [enemy],
    scene: { turn: 1, title: 'Арена GFX‑2', location: 'gfx2-live', cells: cells() },
    mechanics: {
      resources: {
        'hero-a': { spell_slots_1: { current: 2, max: 2 } },
        'hero-b': {
          spell_slots_1: { current: 4, max: 4 },
          spell_slots_2: { current: 2, max: 2 },
          spell_slots_3: { current: 2, max: 2 },
        },
      },
      conditions: {},
      active_effects: [],
      concentration: {},
      combat: {
        active: true,
        round: 1,
        active_index: 0,
        initiative: [
          { actor_id: 'hero-a', total: 20 },
          { actor_id: 'hero-b', total: 18 },
          { actor_id: 'enemy', total: 1 },
        ],
        action_economy: { 'hero-a': economy(), 'hero-b': economy(), enemy: economy() },
      },
    },
    engine_mode: 'enforce',
  }
}

export const LIVE_DICE = Object.freeze({
  format: 'skazanie.test-dice/1',
  description: 'GFX-2 live deterministic combat',
  unmatched: 'random',
  rules: [
    { actor: '^hero-a$', purpose: '^attack$', sides: 20, values: [1, 10, 20], value: 20 },
    { actor: '^hero-a$', purpose: '^damage$', value: 'max' },
    { actor: '^hero-a$', purpose: '^shove:athletics$', sides: 20, value: 'max' },
    { actor: '^enemy$', purpose: '^shove:.*$', sides: 20, value: 'min' },
    { actor: '^hero-b$', purpose: '^saving_throw', sides: 20, value: 1 },
    { actor: '^enemy$', purpose: '^attack$', sides: 20, value: 19 },
    { actor: '^enemy$', purpose: '^damage$', value: 1 },
  ],
})

export const LIVE_COMMANDS = Object.freeze([
  ['hero-a-miss', 'hero-a', { command_type: 'MakeAttack', actor_id: 'hero-a', target_id: 'enemy' }],
  ['hero-a-end-turn', 'hero-a', { command_type: 'EndTurn', actor_id: 'hero-a' }],
  ['hero-b-fireball', 'hero-b', { command_type: 'CastSpell', actor_id: 'hero-b', spell_id: 'fireball', to: { x: 2, y: 4 }, slot_level: 3 }],
  ['hero-b-end-turn', 'hero-b', { command_type: 'EndTurn', actor_id: 'hero-b' }],
  ['hero-a-prone', 'hero-a', { command_type: 'UseCombatAction', actor_id: 'hero-a', action_id: 'shove', target_id: 'enemy', shove_mode: 'prone' }],
  ['hero-a-end-turn-2', 'hero-a', { command_type: 'EndTurn', actor_id: 'hero-a' }],
  ['hero-b-web', 'hero-b', { command_type: 'CastSpell', actor_id: 'hero-b', spell_id: 'web', to: { x: 2, y: 4 }, slot_level: 2 }],
  ['hero-b-end-turn-2', 'hero-b', { command_type: 'EndTurn', actor_id: 'hero-b' }],
  ['hero-a-end-turn-3', 'hero-a', { command_type: 'EndTurn', actor_id: 'hero-a' }],
  ['hero-b-magic-missile', 'hero-b', { command_type: 'CastSpell', actor_id: 'hero-b', spell_id: 'magic-missile', target_id: 'enemy', target_ids: ['enemy'], slot_level: 1 }],
  ['hero-b-end-turn-3', 'hero-b', { command_type: 'EndTurn', actor_id: 'hero-b' }],
  ['hero-a-hit', 'hero-a', { command_type: 'MakeAttack', actor_id: 'hero-a', target_id: 'enemy' }],
  ['hero-a-end-turn-4', 'hero-a', { command_type: 'EndTurn', actor_id: 'hero-a' }],
  ['hero-b-end-turn-4', 'hero-b', { command_type: 'EndTurn', actor_id: 'hero-b' }],
  ['hero-a-critical', 'hero-a', { command_type: 'MakeAttack', actor_id: 'hero-a', target_id: 'enemy' }],
])

function activeActor(state) {
  const combat = state?.mechanics?.combat
  return combat?.initiative?.[combat.active_index]?.actor_id ?? null
}

function publicEvent(event) {
  const payload = event?.payload
  return {
    event_id: event?.event_id,
    event_type: event?.event_type,
    actor_id: event?.actor_id,
    target_ids: event?.target_ids,
    payload: payload && typeof payload === 'object'
      ? Object.fromEntries(Object.entries(payload).filter(([key]) => !/secret|private|hidden|knowledge/iu.test(key)))
      : payload,
  }
}

function roomProjection(response) {
  const state = response.body?.state
  return {
    status: response.status,
    version: response.body?.version ?? state?.state_version ?? null,
    active_actor: activeActor(state),
    players: (state?.players ?? []).map((actor) => ({ id: actor.id, hp: actor.hp, x: actor.x, y: actor.y, alive: actor.alive })),
    enemies: (state?.enemies ?? []).map((actor) => ({ id: actor.id, hp: actor.hp, x: actor.x, y: actor.y, alive: actor.alive })),
    combat: state?.mechanics?.combat
      ? { active: state.mechanics.combat.active, round: state.mechanics.combat.round, active_index: state.mechanics.combat.active_index }
      : null,
    active_effects: state?.mechanics?.active_effects ?? [],
    conditions: state?.mechanics?.conditions ?? {},
    concentration: state?.mechanics?.concentration ?? {},
  }
}

function outcomeState({ code, heroHp, heroAlive = true, allyHp = 50, enemyHp = 30, activeActor = 'hero', initiative = null, death = null, truce = false }) {
  const heroActor = hero('hero', 'Герой проверки', 1)
  heroActor.hp = heroHp
  heroActor.alive = heroAlive
  const allyActor = hero('ally', 'Союзник проверки', 1, 'fighter')
  allyActor.hp = allyHp
  const enemy = {
    id: 'enemy', name: 'Предводитель проверки', hp: enemyHp, maxHp: Math.max(enemyHp, 30), armor: 10,
    speed: 30, attackBonus: 8, damageDice: 1, damageBonus: 4, damageType: 'piercing',
    attackRange: 5, attack_profile: { id: 'bite', kind: 'melee', range_feet: 5, damage: '1d6+4', damage_type: 'piercing', attack_bonus: 8 },
    action_profiles: [{ id: 'bite', kind: 'melee', range_feet: 5, damage: '1d6+4', damage_type: 'piercing', attack_bonus: 8 }],
    inventory: [], x: 2, y: 1, alive: enemyHp > 0,
  }
  const order = initiative ?? [activeActor, ...(activeActor === 'hero' ? ['enemy', 'ally'] : ['hero', 'enemy'])]
  return {
    sessionCode: code, campaign: 'GFX‑2 ' + code, partyName: 'Две сессии проверки',
    partyMemberIds: ['hero', 'ally'], activePlayerId: 'hero', ruleset_id: 'dnd_5e_2014',
    ruleset_version: '2014.1.0', enabled_house_rules: ['skazanie:2014-preview-legacy-catalogs-v1'],
    players: [heroActor, allyActor], enemies: [enemy],
    scene: { turn: 1, title: 'GFX‑2 ' + code, location: 'gfx2-live-outcome', cells: cells() },
    mechanics: {
      conditions: heroHp <= 0 ? { hero: [{ id: 'unconscious' }] } : {},
      combat: {
        active: true, round: 1, active_index: 0,
        initiative: order.map((actorId, index) => ({ actor_id: actorId, total: 20 - index })),
        action_economy: Object.fromEntries(['hero', 'ally', 'enemy'].map((id) => [id, economy()])),
        ...(truce ? { truce } : {}),
      },
      ...(death ? { death } : {}),
    },
    engine_mode: 'enforce',
  }
}

async function outcomeSegment({ name, dice, state, commands, required = [] }) {
  const cleanup = []
  const context = { after(callback) { cleanup.push(callback) } }
  const report = { name, steps: [], status: 'partial', coverage: {} }
  const server = await startTestServer(context, {
    storagePrefix: 'skazanie-gfx2-' + name + '-',
    setupToken: 'gfx2-' + name + '-setup',
    dice,
  })
  try {
    const admin = await setupAdmin(server, {
      name: 'GFX‑2 ' + name + ' мастер',
      email: 'gfx2-' + name + '-admin@example.test',
      password: 'gfx2-' + name + '-admin-password',
    })
    const player = await registerUser(server, {
      name: 'GFX‑2 ' + name + ' игрок',
      email: 'gfx2-' + name + '-player@example.test',
      password: 'gfx2-' + name + '-player-password',
    })
    const second = await registerUser(server, {
      name: 'GFX‑2 ' + name + ' союзник',
      email: 'gfx2-' + name + '-ally@example.test',
      password: 'gfx2-' + name + '-ally-password',
    })
    await createCampaign(admin.client, { code: state.sessionCode, name: state.campaign, state })
    const users = (await admin.client.get('/api/admin/users')).body.users
    const playerUser = users.find((candidate) => candidate.email === player.email)
    const secondUser = users.find((candidate) => candidate.email === second.email)
    assert.ok(playerUser && secondUser)
    await admin.client.patch('/api/admin/users/' + playerUser.id, { heroIds: ['hero'] })
    await admin.client.patch('/api/admin/users/' + secondUser.id, { heroIds: ['ally'] })
    const clients = { hero: player.client, ally: second.client }
    const projection = async (client) => {
      const response = await client.get('/api/rooms/' + state.sessionCode)
      const room = roomProjection(response)
      const mechanics = response.body?.state?.mechanics ?? {}
      return { ...room, death: mechanics.death ?? null, truce: mechanics.combat?.truce ?? null }
    }
    for (const [index, item] of commands.entries()) {
      const client = clients[item.actorId]
      assert.ok(client, 'нет сессии для ' + item.actorId)
      const result = await sendCommand(client, state.sessionCode, 'gfx2-' + name + '-' + (index + 1), item.command, {
        message: 'GFX‑2 ' + name + ': ' + item.label,
      })
      report.steps.push({
        label: item.label,
        command: item.command,
        status: result.status,
        code: result.body?.code,
        events: (result.body?.mechanics ?? []).map(publicEvent),
        projection: await projection(client),
      })
      if (item.roll) report.steps.push({ label: item.label + '-roll', status: item.roll.status, body: item.roll.body })
    }
    const events = report.steps.flatMap((step) => step.events ?? [])
    report.coverage = {
      unconscious: events.some((event) => (event.event_type === 'ConditionAdded' && event.payload?.condition === 'unconscious')
        || (event.event_type === 'HitPointsReducedToZero' && event.payload?.condition === 'unconscious'))
        || report.steps.some((step) => step.projection?.conditions?.hero?.some((condition) => condition.id === 'unconscious')),
      death: events.some((event) => event.event_type === 'HeroDied'
        || (event.event_type === 'DeathSavingThrowRolled' && event.payload?.result === 'died'))
        || report.steps.some((step) => step.projection?.death?.heroes?.hero?.status === 'dead'),
      surrendered: events.some((event) => event.event_type === 'ConditionAdded' && event.payload?.condition === 'surrendered')
        || report.steps.some((step) => step.projection?.truce?.outcomes?.includes('surrender') && step.label.includes('settle')),
      fled: events.some((event) => event.event_type === 'ConditionAdded' && event.payload?.condition === 'fled')
        || report.steps.some((step) => step.projection?.conditions?.['enemy-leader']?.some((condition) => condition.id === 'fled')),
    }
    report.status = required.every((key) => report.coverage[key]) && report.steps.every((step) => step.status === 200) ? 'passed' : 'partial'
    report.required = required
    return report
  } finally {
    await server.stop()
    for (const callback of cleanup.reverse()) await callback()
  }
}

async function main() {
  mkdirSync(OUT, { recursive: true })
  const cleanup = []
  const testContext = { after(callback) { cleanup.push(callback) } }
  const server = await startTestServer(testContext, {
    storagePrefix: 'skazanie-gfx2-live-',
    setupToken: 'gfx2-live-setup',
      dice: LIVE_DICE,
  })
  const report = {
    schema: 'skazanie-gfx2-live/v1',
    generated_at: new Date().toISOString(),
    server: { port: server.port, storage_isolated: true, model_provider: 'none' },
    campaign: CAMPAIGN,
    dice: LIVE_DICE,
    accounts: {},
    steps: [],
    coverage: {},
  }

  try {
    const admin = await setupAdmin(server, { name: 'GFX‑2 мастер', email: 'gfx2-admin@example.test', password: 'gfx2-admin-password' })
    const playerA = await registerUser(server, { name: 'Игрок А', email: 'gfx2-a@example.test', password: 'gfx2-player-a-password' })
    const playerB = await registerUser(server, { name: 'Игрок Б', email: 'gfx2-b@example.test', password: 'gfx2-player-b-password' })
    report.accounts = { admin_id: admin.user.id, player_a_id: playerA.user.id, player_b_id: playerB.user.id }

    const state = initialState()
    state.players.find((actor) => actor.id === 'hero-b').inventory = [
      await materializeCatalogItem('srd_5_2_1:component-pouch', { id: 'component-pouch', quantity: 1 }),
    ]
    await createCampaign(admin.client, { code: CAMPAIGN, name: 'GFX‑2 живой бой', state })
    const users = (await admin.client.get('/api/admin/users')).body.users
    const accountA = users.find((user) => user.email === playerA.email)
    const accountB = users.find((user) => user.email === playerB.email)
    assert.ok(accountA && accountB)
    await admin.client.patch(`/api/admin/users/${accountA.id}`, { heroIds: ['hero-a'] })
    await admin.client.patch(`/api/admin/users/${accountB.id}`, { heroIds: ['hero-b'] })

    const clients = { 'hero-a': playerA.client, 'hero-b': playerB.client }
    const snapshots = async () => ({
      'hero-a': roomProjection(await playerA.client.get(`/api/rooms/${CAMPAIGN}`)),
      'hero-b': roomProjection(await playerB.client.get(`/api/rooms/${CAMPAIGN}`)),
    })
    const run = async (name, actorId, command) => {
      const client = clients[actorId]
      assert.ok(client, `нет сессии для ${actorId}`)
      const response = await sendCommand(client, CAMPAIGN, `gfx2-${report.steps.length + 1}-${name}`, command, { message: `GFX‑2: ${name}` })
      const entry = {
        name,
        command,
        status: response.status,
        code: response.body?.code,
        idempotent_replay: response.body?.idempotent_replay === true,
        events: (response.body?.mechanics ?? []).map(publicEvent),
        projections: await snapshots(),
      }
      report.steps.push(entry)
      return entry
    }

    const initial = await snapshots()
    report.initial_projections = initial

    for (const [name, actorId, command] of LIVE_COMMANDS) await run(name, actorId, command)

    const events = report.steps.flatMap((step) => step.events)
    report.coverage = {
      hit: events.some((event) => event.event_type === 'AttackResolved' && event.payload?.hit === true && event.payload?.critical !== true),
      miss: events.some((event) => event.event_type === 'AttackResolved' && event.payload?.hit === false),
      critical: events.some((event) => event.event_type === 'AttackResolved' && event.payload?.critical === true),
      prone: events.some((event) => event.event_type === 'ConditionAdded' && event.payload?.condition === 'prone'),
      enemy_turn: events.some((event) => event.actor_id === 'enemy'),
      fireball: events.some((event) => event.event_type === 'SpellCast' && event.payload?.spell_id === 'fireball'),
      web: events.some((event) => event.event_type === 'SpellCast' && event.payload?.spell_id === 'web'),
      magic_missile: events.some((event) => event.event_type === 'SpellCast' && event.payload?.spell_id === 'magic-missile'),
      persistent_projection: report.steps.some((step) => Object.values(step.projections ?? {}).some((projection) => projection.active_effects.length > 0 || Object.keys(projection.concentration).length > 0)),
    }
    report.final_projections = await snapshots()
    const outcomeReports = []
    outcomeReports.push(await outcomeSegment({
      name: 'unconscious',
      required: ['unconscious'],
      dice: {
        format: 'skazanie.test-dice/1',
        unmatched: 'random',
        rules: [
          { actor: '^enemy$', purpose: '^attack$', sides: 20, value: 19 },
          { actor: '^enemy$', purpose: '^damage$', value: 'max' },
        ],
      },
      state: outcomeState({ code: 'GFX2-UNCONSCIOUS', heroHp: 1, activeActor: 'hero', initiative: ['hero', 'enemy', 'ally'] }),
      commands: [{ label: 'enemy-knocks-out-hero', actorId: 'hero', command: { command_type: 'EndTurn', actor_id: 'hero' } }],
    }))
    const deathState = outcomeState({
      code: 'GFX2-DEATH',
      heroHp: 0,
      activeActor: 'hero',
      initiative: ['hero', 'ally', 'enemy'],
      death: { campaign_status: 'active', heroes: {}, saving_throws: { hero: { successes: 0, failures: 0, stable: false } } },
    })
    outcomeReports.push(await outcomeSegment({
      name: 'death',
      required: ['death'],
      dice: {
        format: 'skazanie.test-dice/1',
        unmatched: 'random',
        rules: [{ actor: '^hero$', purpose: '^death_saving_throw$', sides: 20, value: 1 }],
      },
      state: deathState,
      commands: [
        { label: 'ally-turn-1', actorId: 'ally', command: { command_type: 'EndTurn', actor_id: 'ally' } },
        { label: 'ally-turn-2', actorId: 'ally', command: { command_type: 'EndTurn', actor_id: 'ally' } },
      ],
    }))
    const surrenderState = outcomeState({ code: 'GFX2-SURRENDER', heroHp: 48, activeActor: 'hero', initiative: ['hero', 'enemy'] })
    surrenderState.players[0].level = 9
    surrenderState.players[0].abilities.cha = 18
    surrenderState.players[0].proficiency = 4
    surrenderState.players[0].backgroundSkillProficiencies = ['persuasion']
    surrenderState.enemies = [{
      ...surrenderState.enemies[0], id: 'enemy-leader', name: 'Атаман', hp: 1, maxHp: 11,
      creature_type: 'humanoid', stat_block_id: 'srd_5_2_1:bandit', provenance: { xp: 25 }, x: 2, y: 1,
    }, ...['enemy-fallen-1', 'enemy-fallen-2', 'enemy-fallen-3'].map((id, index) => ({
      ...surrenderState.enemies[0], id, name: 'Разбойник ' + (index + 2), hp: 0, maxHp: 11, alive: false,
      creature_type: 'humanoid', stat_block_id: 'srd_5_2_1:bandit', provenance: { xp: 25 }, x: 5, y: index + 2,
    }))]
    surrenderState.mechanics.combat.initiative = [{ actor_id: 'hero', total: 18 }, { actor_id: 'enemy-leader', total: 9 }]
    outcomeReports.push(await outcomeSegment({
      name: 'surrender',
      required: ['surrendered'],
      dice: { format: 'skazanie.test-dice/1', unmatched: 'random', rules: [{ purpose: '^unused$', value: 1 }] },
      state: surrenderState,
      commands: [
        { label: 'propose-parley', actorId: 'hero', command: { command_type: 'ProposeParley', actor_id: 'hero', skill: 'persuasion' } },
        { label: 'settle-surrender', actorId: 'hero', command: { command_type: 'SettleParley', actor_id: 'hero', outcome: 'surrender' } },
      ],
    }))
    const withdrawState = structuredClone(surrenderState)
    withdrawState.sessionCode = 'GFX2-FLED'
    withdrawState.campaign = 'GFX‑2 GFX2-FLED'
    outcomeReports.push(await outcomeSegment({
      name: 'fled',
      required: ['fled'],
      dice: { format: 'skazanie.test-dice/1', unmatched: 'random', rules: [{ purpose: '^unused$', value: 1 }] },
      state: withdrawState,
      commands: [
        { label: 'propose-withdraw', actorId: 'hero', command: { command_type: 'ProposeParley', actor_id: 'hero', skill: 'persuasion' } },
        { label: 'settle-withdraw', actorId: 'hero', command: { command_type: 'SettleParley', actor_id: 'hero', outcome: 'withdraw' } },
      ],
    }))
    report.outcomes = outcomeReports
    report.outcome_coverage = Object.fromEntries(outcomeReports.map((segment) => [segment.name, segment.coverage]))
    report.status = Object.values(report.coverage).every(Boolean) && outcomeReports.every((segment) => segment.status === 'passed') ? 'passed' : 'partial'
  } finally {
    writeFileSync(join(OUT, 'report.json'), JSON.stringify(report, null, 2) + '\n', 'utf8')
    for (const callback of cleanup.reverse()) await callback()
  }
  console.log(JSON.stringify({ status: report.status, out: join(OUT, 'report.json'), coverage: report.coverage }, null, 2))
  if (report.status !== 'passed') process.exitCode = 2
}

export { cells, hero, initialState, roomProjection, publicEvent }

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main()
