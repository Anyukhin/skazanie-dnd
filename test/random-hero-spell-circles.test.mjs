import assert from 'node:assert/strict'
import test from 'node:test'

import { compileClientModules } from './kit/client-ts.mjs'

// Вечер вдвоём, 2026-12-05: «Случайный герой» — чародей 7-го уровня в
// Асстохане — знал только заклинания 1–2 круга при ячейках 3 и 4 круга:
// каждое новое известное заклинание выбиралось из всего доступного пула
// наугад. Теперь новое заклинание уровня берётся из старшего круга.
const { modules: [advancement, spells] } = await compileClientModules(
  ['src/random-hero-advancement.ts', 'src/combat-spells.ts'],
  // `combat-spells.ts` читает `server/character-creation-feats.mjs` без `.d.mts`.
  { args: ['--noImplicitAny', 'false'] },
)

/** Доводит героя до `targetLevel` командами случайной подготовки, как мастер. */
function advance(characterClass, targetLevel, seed) {
  let state = seed
  const random = () => { state = (state * 16807) % 2147483647; return state / 2147483647 }
  const player = {
    id: 'hero', characterClass, level: 1, rulesetId: 'phb_2014',
    abilities: { str: 8, dex: 14, con: 14, int: 16, wis: 14, cha: 16 },
    knownSpellIds: [], preparedSpellIds: [], abilityScoreIncreases: {},
  }
  for (let level = 1; level <= targetLevel; level += 1) {
    player.level = level
    for (let step = 0; step < 8; step += 1) {
      const command = advancement.nextRandomAdvancementCommand({ ...player, characterSetupStage: 'ready' }, level, 'phb_2014', random)
      if (!command) break
      if (command.command_type === 'SetCharacterChoices') {
        player.subclass = command.subclass
        player.classSkillProficiencies = command.class_skill_proficiencies
        player.selectedFeatureIds = command.selected_feature_ids
        if (command.ability_score_level) player.abilityScoreIncreases[String(command.ability_score_level)] = command.ability_score_increases
      } else if (command.command_type === 'SetSpellSelections') {
        player.knownSpellIds = command.known_spell_ids
        player.preparedSpellIds = command.prepared_spell_ids
      } else break
    }
  }
  const levelOf = new Map(spells.fallbackCombatSpells(player, 'phb_2014').map((spell) => [spell.id, spell.level]))
  return { player, circles: player.knownSpellIds.map((id) => levelOf.get(id)).filter((level) => level > 0) }
}

for (const characterClass of ['sorcerer', 'bard', 'wizard']) {
  test(`случайный ${characterClass} 7-го уровня знает заклинания 3 и 4 круга`, () => {
    for (const seed of [1, 7, 42, 1234, 99991]) {
      const { player, circles } = advance(characterClass, 7, seed)
      const rules = spells.spellSelectionRules(player)
      const expected = rules.mode === 'known' ? rules.spellsKnown : rules.spellbookMinimum
      assert.equal(circles.length, expected, `${characterClass}, сид ${seed}: число известных заклинаний — по правилам класса`)
      assert.ok(circles.includes(4), `${characterClass}, сид ${seed}: есть заклинание 4 круга (${circles})`)
      assert.ok(circles.includes(3), `${characterClass}, сид ${seed}: есть заклинание 3 круга (${circles})`)
    }
  })
}
