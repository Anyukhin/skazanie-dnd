import assert from 'node:assert/strict'
import test from 'node:test'

import { canIssueUiTacticalCommand, combatActionTargetGuard, ENERVATION_TARGET_REASON } from '../src/tactical-command-guard.mjs'

test('Согласие привязано к окну и адресату, отзыв доступен заклинателю вне очереди', () => {
  for (const active of [true, false]) {
    const state = { active, reaction_window: { id: 'current', trigger: 'spell-consent', actor_id: 'guest', source_actor_id: 'caster' } }
    const can = (actor_id, action_id, reaction_window_id = 'current') => canIssueUiTacticalCommand(state, {
      command_type: 'UseCombatAction', actor_id, action_id, reaction_window_id,
    }, 'other')
    assert.ok(can('caster', 'withdraw-spell'))
    assert.ok(can('guest', 'decline-reaction'))
    assert.ok(can('guest', 'accept-spell'))
    assert.equal(can('guest', 'accept-spell', 'old'), false)
    assert.equal(can('caster', 'accept-spell'), false)
    assert.equal(can('other', 'withdraw-spell'), false)
  }
})

test('Бросок требует актуального согласия адресата и не принимает ответ на заклинание', () => {
  const reaction_window = { id: 'one', trigger: 'throw-consent', actor_id: 'ally', source_actor_id: 'source' }
  const can = (actor_id, action_id, reaction_window_id) => canIssueUiTacticalCommand({ active: true, reaction_window }, {
    command_type: 'UseCombatAction', actor_id, action_id, reaction_window_id,
  }, 'source')
  assert.ok(can('source', 'withdraw-throw', 'one'))
  assert.ok(can('ally', 'accept-throw', 'one'))
  assert.ok(can('ally', 'decline-reaction', 'one'))
  assert.equal(can('source', 'accept-throw', 'one'), false)
  assert.equal(can('ally', 'withdraw-throw', 'one'), false)
  assert.equal(can('ally', 'accept-spell', 'one'), false)
  assert.equal(can('source', 'withdraw-spell', 'one'), false)
  assert.equal(can('ally', 'accept-throw', 'old'), false)
  assert.equal(can('ally', 'decline-reaction'), false)
})

const combat = {
  active: true,
  reaction_window: {
    actor_id: 'hero-guest',
    action_ids: ['opportunity-attack'],
  },
}

test('UI turn guard permits only the reaction owner to answer an off-turn reaction window', () => {
  assert.equal(canIssueUiTacticalCommand(combat, {
    command_type: 'UseCombatAction', actor_id: 'hero-guest', action_id: 'opportunity-attack',
  }, 'enemy-active'), true)
  assert.equal(canIssueUiTacticalCommand(combat, {
    command_type: 'UseCombatAction', actor_id: 'hero-guest', action_id: 'decline-reaction',
  }, 'enemy-active'), true)
  assert.equal(canIssueUiTacticalCommand(combat, {
    command_type: 'UseCombatAction', actor_id: 'hero-other', action_id: 'decline-reaction',
  }, 'enemy-active'), false)
  assert.equal(canIssueUiTacticalCommand(combat, {
    command_type: 'UseCombatAction', actor_id: 'hero-guest', action_id: 'forged-reaction',
  }, 'enemy-active'), false)
})

test('UI turn guard lets a hero change a reaction mode during another turn', () => {
  assert.equal(canIssueUiTacticalCommand(combat, {
    command_type: 'SetReactionPreference', actor_id: 'hero-guest', reaction_id: 'opportunity-attack', mode: 'never',
  }, 'enemy-active'), true)
})

test('UI turn guard continues to reject ordinary off-turn commands', () => {
  assert.equal(canIssueUiTacticalCommand(combat, {
    command_type: 'AttackNpc', actor_id: 'hero-active', npc_id: 'astohan-ares',
  }, 'hero-active'), false)
  assert.equal(canIssueUiTacticalCommand(combat, {
    command_type: 'MoveActor', actor_id: 'hero-guest', to: { x: 1, y: 1 },
  }, 'enemy-active'), false)
  assert.equal(canIssueUiTacticalCommand(combat, {
    command_type: 'EndTurn', actor_id: 'hero-guest',
  }, 'enemy-active'), false)
  assert.equal(canIssueUiTacticalCommand(combat, {
    command_type: 'MakeAttack', actor_id: 'hero-active', target_id: 'enemy-active',
  }, 'hero-active'), true)
})

test('UI turn guard allows each server-projected member of a group phase', () => {
  const grouped = { active: true, reaction_window: null }
  assert.equal(canIssueUiTacticalCommand(grouped, { command_type: 'MoveActor', actor_id: 'hero-a', to: { x: 1, y: 1 } }, 'hero-a', ['hero-a', 'hero-b']), true)
  assert.equal(canIssueUiTacticalCommand(grouped, { command_type: 'MoveActor', actor_id: 'hero-b', to: { x: 1, y: 1 } }, 'hero-a', ['hero-a', 'hero-b']), true)
  assert.equal(canIssueUiTacticalCommand(grouped, { command_type: 'MoveActor', actor_id: 'hero-c', to: { x: 1, y: 1 } }, 'hero-a', ['hero-a', 'hero-b']), false)
  assert.equal(canIssueUiTacticalCommand(grouped, { command_type: 'EndTurn', actor_id: 'hero-b' }, 'hero-a', ['hero-b']), true)
  assert.equal(canIssueUiTacticalCommand(grouped, { command_type: 'EndTurn', actor_id: 'hero-a' }, 'hero-a', ['hero-b']), false)
})

test('Повтор связанного луча ограничен исходной целью, касание можно перенаправить', () => {
  for (const id of ['enervation-repeat', 'witch-bolt-repeat']) {
    const continuation = { id, effect: { kind: 'enervation-continuation', target_id: 'enemy-source' } }
    assert.deepEqual(combatActionTargetGuard(continuation, 'enemy-source'), { allowed: true, reason: null })
    assert.deepEqual(combatActionTargetGuard(continuation, 'enemy-other'), { allowed: false, reason: ENERVATION_TARGET_REASON })
  }
  assert.deepEqual(combatActionTargetGuard({ id: 'vampiric-touch-repeat', effect: { target_id: 'enemy-source' } }, 'enemy-other'), { allowed: true, reason: null })
  assert.deepEqual(combatActionTargetGuard({ id: 'grapple', effect: { target_id: 'enemy-source' } }, 'enemy-other'), { allowed: true, reason: null })
  assert.deepEqual(combatActionTargetGuard({ id: 'enervation-repeat', effect: {} }, 'enemy-other'), { allowed: true, reason: null })
})
