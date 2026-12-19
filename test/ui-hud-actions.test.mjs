import assert from 'node:assert/strict'
import test from 'node:test'
import { compileClientModules } from './kit/client-ts.mjs'

const { modules: [layout, turn, dice] } = await compileClientModules(['src/hotbar-layout.ts', 'src/turn-hud.ts', 'src/dice-geometry.ts'])

test('перетаскивание меняет две соседние секции и сохраняет пропорцию после загрузки', () => {
  const counts = [24, 5, 2, 12]
  const before = layout.hotbarLayout(counts, 3, 840, 48)
  const shares = layout.resizeSections(before, 1, 20)
  const after = layout.hotbarLayout(counts, 3, 840, 48, JSON.parse(JSON.stringify(shares)))
  const widths = sections => sections.map(section => Math.round(section.size))
  const expected = widths(before)
  expected[0] += 20
  expected[1] -= 20
  assert.deepEqual(widths(after), expected)
  assert.deepEqual(layout.hotbarLayout(counts, 3, 840, 48, [1, null]), before)
})

test('на узком экране каждая непустая секция сохраняет целую плитку и доступ ко всем страницам', () => {
  const counts = [24, 17, 5, 3, 11]
  for (const width of [250, 510, 981]) {
    const initial = layout.hotbarLayout(counts, 2, width, 48)
    for (const delta of [-3000, 0, 3000]) {
      const shown = layout.hotbarLayout(counts, 2, width, 48, layout.resizeSections(initial, 2, delta))
      shown.forEach(({ cols, pages, size }, i) => {
        assert.ok(cols * pages * 2 >= counts[i])
        assert.ok(size + 0.01 >= cols * 52 - 4 + (pages > 1 ? layout.PAGER_WIDTH : 0))
      })
    }
  }
})

test('лимит атак сохраняется только для продолжения начатой Атаки и учитывает редакцию', () => {
  assert.equal(turn.attackBudget({ action: true, attacks_allowed: 2 }).left, 2)
  assert.equal(turn.attackBudget({ action: false, attacks_allowed: 2, attacks_used: 1 }).left, 1)
  assert.equal(turn.attackBudget({ action: false, attacks_allowed: 2, attacks_used: 0 }).left, 0)
  assert.equal(turn.attackBudget({ action: false, attacks_allowed: 2, attacks_used: 2 }).left, 0)
  for (const id of ['grapple', 'shove']) {
    assert.ok(turn.replacesAttack('dnd_5e_2014', id))
    assert.ok(!turn.replacesAttack('srd_5_2_1', id))
  }
  assert.ok(!turn.replacesAttack('dnd_5e_2014', 'dash'))
})

test('последняя серия спасбросков отделена от чужих бросков и прежних боёв', () => {
  const check = (die, result, actorId = 'hero') => ({ type: 'death-save', actorId, result, roll: { die } })
  const log = [check(20, 'revived'), { type: 'combat-start' }, check(19, 'success'), check(2, 'failure', 'ally'), check(11, 'success'), check(17, 'stabilized'), { type: 'combat-end' }]
  assert.equal(turn.recentDeathSaves(log, 'hero').rolls, '19 · 11 · 17')
  assert.equal(turn.recentDeathSaves(log, 'ally'), null)
  assert.equal(turn.recentDeathSaves([...log, { type: 'combat-start' }], 'hero'), null)
  assert.equal(turn.recentDeathSaves([...log, check(1, 'died')], 'hero'), null)
})

test('из Ускорения нельзя получить дополнительный захват', () => {
  const haste = { action: true, attack_action_kind: 'haste' }
  assert.ok(!turn.canReplaceStrike(haste))
  assert.ok(turn.canReplaceStrike({ ...haste, attack_action_stack: [{ kind: 'normal', limit: 2, attacks_used: 1 }] }))
  assert.ok(!turn.canReplaceStrike({ ...haste, attack_action_stack: [{ kind: 'normal', limit: 2, attacks_used: 2 }] }))
})

test('свободная кость показывает каждую выпавшую грань d20, включая две восьмёрки подряд', () => {
  const mesh = dice.dieMesh(20)
  const labels = []
  const ctx = new Proxy({ fillText: label => labels.push(label), createLinearGradient: () => ({ addColorStop() {} }) },
    { get: (target, key) => target[key] ?? (() => {}) })
  for (const result of [...Array.from({ length: 20 }, (_, i) => i + 1), 8, 8]) {
    labels.length = 0
    dice.drawDie(ctx, mesh, 0, result, 20, 300, 140)
    assert.equal(labels.at(-1), String(result))
  }
})

test('подъём расходует половину текущей скорости, включая дробный остаток в 2014', () => {
  const price = (remaining, currentSpeed = 25, prone = true, blockedReason = null, ruleset = 'dnd_5e_2014') =>
    turn.postureCost(ruleset, prone, { currentSpeed, remaining, blockedReason }, feet => (feet * .3048).toFixed(2) + ' м')
  assert.deepEqual(price(12.5), { cost: 12.5, blocked: null })
  assert.equal(price(12.5 - 1e-12).blocked, null)
  assert.match(price(12).blocked, /3.81 м.*3.66 м/)
  assert.equal(price(50).cost, 12.5)
  assert.equal(price(30, 30, true, 'Захват').blocked, 'Захват')
  assert.ok(price(0, 0).blocked)
  assert.ok(price(30, 30, false).blocked)
  assert.equal(price(12.5, 25, true, null, 'srd_5_2_1').cost, 13)
})

test('панель использует только присланные сервером действия и меняет положение по состоянию героя', () => {
  const initial = ['dash', 'stand-up', 'grapple', 'shove', 'drop-prone'].map(id => ({ id }))
  const ids = (prone, combat = true, edition = 'dnd_5e_2014', actions = initial) =>
    turn.turnActionCards(actions, edition, combat, prone).map(action => action.id)
  assert.deepEqual(ids(false), ['drop-prone', 'grapple', 'shove', 'dash'])
  assert.deepEqual(ids(true), ['stand-up', 'grapple', 'shove', 'dash'])
  assert.deepEqual(ids(false, false), ['dash', 'grapple', 'shove'])
  assert.deepEqual(ids(false, true, 'srd_5_2_1'), ['dash', 'grapple', 'shove'])
  assert.deepEqual(ids(false, true, undefined, initial.slice(0, 1)), ['dash'])
})
