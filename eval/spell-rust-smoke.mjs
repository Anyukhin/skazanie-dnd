// Поимённый дымовой тест D&D 2014. Данные и противники синтетические,
// команды, цена заклинания и replay проверяются реальным движком Rust.
// SKAZANIE_RUST_SERVER_BIN указывает на сборку с test-hooks.
// node eval/spell-rust-smoke.mjs [--output tmp/spell-rust-smoke.json]
import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { catalog } from './spell-runtime-audit.mjs'
import { rustSpellFixture } from './spell-rust-fixture.mjs'
import { replayEvents, resolveCommand } from '../test/kit/fixtures.mjs'

const spellRefusals = {
  heuristic: ['MECHANICS_NOT_VERIFIED', 'SPELL_CAST_TIME_TOO_LONG'],
  'ruling-only': ['RULING_REQUIRED'],
}
const options = (actor, fixed) => ({ context: { serverAuthoritativeCombat: true, allowedActorIds: [actor] }, fixed })

async function exercise({ state, command, profile, runtime }, fixed) {
  const executable = ['verified', 'partial'].includes(profile.mechanicsSupport)
  let cast
  try {
    cast = await resolveCommand(command, state, options('caster', fixed))
  } catch (error) {
    if (spellRefusals[profile.mechanicsSupport]?.includes(error.code)) return { outcome: 'blocked', code: error.code }
    throw error
  }
  assert.ok(executable, 'Выполнилась заблокированная карточка')
  assert.ok(cast.events.length, 'Нет событий')
  const events = [...cast.events]
  let live = cast.state
  let reactions = 0
  while (live.mechanics.combat.reaction_window) {
    assert.ok(++reactions <= 20, 'Цепочка реакций не завершается')
    const actor = live.mechanics.combat.reaction_window.actor_id
    const decline = await resolveCommand({
      command_type: 'UseCombatAction', command_id: `decline:${command.command_id}:${reactions}`,
      actor_id: actor, action_id: 'decline-reaction', server_authoritative: true,
    }, live, options(actor, fixed))
    events.push(...decline.events)
    live = decline.state
  }
  const replay = await replayEvents(state, events)
  assert.deepEqual(replay, live, 'Расхождение состояния после replay')
  if (command.spell_id === 'feather-fall') {
    assert.ok(events.some(e => e.event_type === 'ActorMoved' && e.target_ids.includes('caster')), 'Нет приземления')
    assert.equal(live.mechanics.positions.caster.altitude_ft ?? 0, 0)
    assert.equal(live.players[0].hp, state.players[0].hp, 'Падение нанесло урон')
  }
  const slot = runtime.slotResource
  const spent = events.filter(e => e.event_type === 'ResourceSpent' && e.actor_id === 'caster' && e.payload.resource === slot)
  assert.equal(spent.length, slot ? 1 : 0, 'Число списаний')
  if (slot) assert.equal(live.mechanics.resources.caster[slot].current, state.mechanics.resources.caster[slot].current - 1)
  return { outcome: 'executed', events: events.map(event => event.event_type), reactions }
}

async function audit(spell) {
  const row = { id: spell.id, name: spell.name, level: spell.level }
  try {
    const input = rustSpellFixture(spell.id)
    row.support = input.profile.mechanicsSupport
    await assert.rejects(resolveCommand(input.command, input.state, options('ally', 1)), { code: 'ACTOR_FORBIDDEN' })
    row.low = await exercise(input, 1)
    row.high = await exercise(input, 1000)
    assert.equal(row.low.outcome, row.high.outcome)
    row.status = row.low.outcome
  } catch (error) {
    row.status = 'investigate'
    row.code = error.code ?? error.name
    row.reason = String(error.message).slice(0, 250)
  }
  return row
}

const spells = []
for (let i = 0; i < catalog.length; i += 4) {
  spells.push(...await Promise.all(catalog.slice(i, i + 4).map(audit)))
}
assert.equal(new Set(spells.map(row => row.id)).size, catalog.length)
const count = key => Object.fromEntries([...new Set(spells.map(row => row[key]))].map(id => [id, spells.filter(row => row[key] === id).length]))
const summary = { total: spells.length, status: count('status'), support: count('support') }
const output = process.argv.indexOf('--output')
if (output >= 0) await writeFile(process.argv[output + 1], JSON.stringify({ ruleset: 'dnd_5e_2014', summary, spells }, null, 2) + '\n')
console.log(JSON.stringify(summary))
if (summary.status.investigate) {
  for (const row of spells.filter(row => row.status === 'investigate')) console.error(row.id, row.code, row.reason)
  process.exitCode = 1
}
