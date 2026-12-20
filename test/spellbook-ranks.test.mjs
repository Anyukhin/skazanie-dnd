import assert from 'node:assert/strict'
import test from 'node:test'
import { compileClientModules } from './kit/client-ts.mjs'

const { modules: [{ spellRankSummary }] } = await compileClientModules(['src/spell-ranks.ts'])

test('сравнение кругов сохраняет базовое число снарядов и учитывает каждое повышение', () => {
  const spell = { level: 1, projectileCount: 3, upcastProjectilesPerLevel: 1 }
  assert.equal(spellRankSummary(spell, 1), 'Снарядов 3')
  assert.equal(spellRankSummary(spell, 3), 'Снарядов 5')
  assert.equal(spellRankSummary({ level: 2, upcastDicePerLevel: 2 }, 4), 'Кости урона +4')
})

test('сравнение не обещает неподдержанное усиление', () => {
  const spell = { level: 1, upcastDicePerLevel: 1 }
  for (const mechanicsSupport of ['heuristic', 'ruling-only']) {
    assert.equal(spellRankSummary({ ...spell, mechanicsSupport }, 3), 'Только справка')
  }
  assert.equal(spellRankSummary({ ...spell, higherLevels: null }, 3), 'Без усиления')
})
