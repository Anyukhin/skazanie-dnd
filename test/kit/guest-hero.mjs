// Документ для входа гостя с готовым героем, без импорта старого сервера.
export function importHero(actor_id, name) {
  const baseScores = { str: 15, dex: 13, con: 14, int: 10, wis: 12, cha: 8 }
  return {
    command_type: 'ImportCharacter', actor_id,
    document: {
      schema: 'skazanie.character', schema_version: 1,
      character: {
        character: name, name, role: 'Варвар · ур. 1', characterClass: 'barbarian', species: 'Человек', background: 'Солдат',
        level: 1, experience: 0, abilities: baseScores, baseSpeed: 30, hitPointIncreases: [],
        classSkillProficiencies: ['athletics', 'perception'], selectedFeatureIds: [], knownSpellIds: [], preparedSpellIds: [],
        abilityGeneration: {
          policyId: 'skazanie.character-abilities.standard-array', policyVersion: 1, method: 'standard_array', baseScores,
          originBonusProfileId: 'none', originBonuses: { str: 0, dex: 0, con: 0, int: 0, wis: 0, cha: 0 }, speciesOptionId: 'human',
        },
      },
    },
  }
}
