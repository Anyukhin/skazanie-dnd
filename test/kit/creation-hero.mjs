import {
  applyCharacterLifecycleEvent,
  characterImportEvent,
  createCharacterSlot,
  validateCharacterImportCommand,
} from '../../server/character-lifecycle.mjs'
import { pilotCreationChoicesFor } from '../../src/pilot-build-choices.mjs'
import { assignByOrder } from '../../src/character-creation-draft.mjs'
import { resolveCharacterCreationFeat } from '../../server/character-creation-feats.mjs'

/**
 * Документ импорта героя 1 уровня любого класса и вида — в тех же полях, что
 * отправляет мастер. Стандартный массив раскладывается по `recipe.order`,
 * выборы предыстории и замены повторов — `pilotCreationChoicesFor`, первые
 * варианты групп снаряжения — как у мастера по умолчанию.
 *
 * recipe: { class, species, background, order, class_skills, speciesBonus?,
 * speciesChoices?, classChoices?, feat?, features?, subclass? }
 */
export function creationImportDocument(catalog, recipe) {
  const species = catalog.ability_policy.species_options.find((entry) => entry.id === recipe.species)
  const entry = catalog.classes.find((option) => option.id === recipe.class)
  const background = catalog.backgrounds.options.find((option) => option.id === recipe.background)
  const profile = catalog.ability_policy.bonus_source === 'species'
    ? catalog.ability_policy.origin_bonus_profiles.find((option) => option.id === species.bonus_profile_id)
    : null
  const mode = catalog.backgrounds.ability_modes[0]
  const choices = pilotCreationChoicesFor(catalog, recipe)
  const baseScores = assignByOrder(recipe.order, catalog.ability_policy.standard_array)
  const originBonuses = { str: 0, dex: 0, con: 0, int: 0, wis: 0, cha: 0 }
  if (profile) {
    for (const [ability, bonus] of Object.entries(profile.fixed_bonuses ?? {})) originBonuses[ability] += bonus
    for (const ability of recipe.speciesBonus ?? []) originBonuses[ability] += profile.choice_amount
  } else {
    background.abilityOptions.slice(0, mode.increases.length).forEach((ability, index) => { originBonuses[ability] += mode.increases[index] })
  }
  // Прибавка черты вариантного человека ложится сверху, как в мастере (`originBonusFor`).
  const preFeat = Object.fromEntries(Object.entries(baseScores).map(([ability, score]) => [ability, score + originBonuses[ability]]))
  const feat = recipe.feat ? resolveCharacterCreationFeat(recipe.feat.id, recipe.feat.choices, { abilities: preFeat, armor: [], weapons: [], skills: [], tools: [], languages: [], canCastSpells: true }) : null
  const featBonuses = feat?.ok ? feat.benefits.ability_increases ?? {} : {}
  const abilities = Object.fromEntries(Object.entries(preFeat).map(([ability, score]) => [ability, Math.min(20, score + (featBonuses[ability] ?? 0))]))
  const equipment = catalog.starter_equipment?.backgrounds?.find((option) => option.background_id === recipe.background)
  const speciesChoices = { ...choices.speciesChoices, ...(recipe.speciesChoices ?? {}) }
  const classChoices = { ...choices.classChoices, ...(recipe.classChoices ?? {}) }
  // Заклинания — первые по каталогу, в пределах лимитов класса.
  const rules = entry.spell_selection
  const cantrips = (rules?.spells ?? []).filter((spell) => spell.level === 0).slice(0, rules?.cantrips ?? 0).map((spell) => spell.id)
  const firstCircle = (rules?.spells ?? []).filter((spell) => spell.level === 1)
  const leveled = firstCircle.slice(0, rules?.mode === 'known' ? rules.spellsKnown : rules?.mode === 'spellbook' ? rules.spellbookMinimum : 0).map((spell) => spell.id)
  const prepared = rules?.mode === 'prepared' ? firstCircle.slice(0, 1).map((spell) => spell.id) : rules?.mode === 'spellbook' ? leveled.slice(0, 1) : []
  return {
    document: {
      schema: catalog.import_schema,
      schema_version: catalog.import_schema_version,
      character: {
        character: 'Проверка', name: 'Проверка', role: `${entry.label} · ур. 1`, characterClass: recipe.class,
        species: species.label, background: background.name, backgroundId: background.id,
        level: 1, experience: 0, abilities, baseSpeed: species.base_speed, hitPointIncreases: [],
        abilityGeneration: {
          policyId: catalog.ability_policy.policy_id, policyVersion: catalog.ability_policy.policy_version,
          method: 'standard_array', baseScores, originBonusProfileId: profile ? profile.id : mode.id,
          originBonuses, speciesOptionId: species.id,
        },
        ...(profile ? {} : { backgroundAbilityChoice: { mode: mode.id, abilities: background.abilityOptions.slice(0, mode.increases.length) } }),
        classSkillProficiencies: recipe.class_skills,
        selectedFeatureIds: recipe.features ?? [],
        ...(recipe.subclass ?? (entry.subclass_level === 1 ? entry.subclasses[0]?.name : null) ? { subclass: recipe.subclass ?? entry.subclasses[0].name } : {}),
        knownSpellIds: [...cantrips, ...leveled], preparedSpellIds: prepared, speciesChoices,
        backgroundChoices: {
          tools: choices.backgroundTools, languages: choices.backgroundLanguages, replacementSkills: choices.backgroundReplacementSkills,
          ...(catalog.phb ? { replacementTools: choices.backgroundReplacementTools } : {}),
        },
        ...(catalog.phb ? {
          phbCreation: {
            schema_version: 1, classChoices, ...(recipe.feat ? { feat: recipe.feat } : {}),
            backgroundEquipmentChoices: Object.fromEntries((equipment?.choice_groups ?? []).map((group) => [group.id, group.options.slice(0, group.count).map((option) => option.id)])),
          },
        } : {}),
        starterEquipmentChoices: Object.fromEntries((entry.starter_equipment?.choice_groups ?? []).map((group) => [group.id, group.options.slice(0, group.count).map((option) => option.id)])),
      },
    },
    species, background, abilities, speciesChoices, classChoices, replacementSkills: choices.backgroundReplacementSkills,
  }
}

/** Импорт документа на чистое место героя — тем же путём, что у сервера. */
export function importCreationDocument(rulesetId, document, actorId = 'creation-check') {
  const state = { ruleset_id: rulesetId, character_start_level: 1, players: [createCharacterSlot({ id: actorId })], mechanics: { combat: { active: false } } }
  const command = validateCharacterImportCommand({ command_type: 'ImportCharacter', actor_id: actorId, document }, state, { allowedActorIds: [actorId] })
  return applyCharacterLifecycleEvent(state, characterImportEvent(command)).players[0]
}
