export const CREATION_DRAFT_VERSION: number

export function creationDraftKey(parts?: {
  campaignCode?: string | null
  accountId?: string | null
  playerId?: string | null
  rulesetId?: string | null
  catalogPolicyId?: string | null
}): string | null

export function sessionDraftStorage(): Storage | null

export interface StoredCreationDraft {
  draft: Record<string, unknown>
  step: string | null
  furthestStep: string | null
}

export function readCreationDraft(storage: Pick<Storage, 'getItem'> | null | undefined, key: string | null | undefined): StoredCreationDraft | null

export function writeCreationDraft(
  storage: Pick<Storage, 'setItem'> | null | undefined,
  key: string | null | undefined,
  payload: { draft: unknown; step?: string | null; furthestStep?: string | null },
): boolean

export function clearCreationDraft(storage: Pick<Storage, 'removeItem'> | null | undefined, key: string | null | undefined): void

export function mergeCreationDraft<T extends object>(
  base: T,
  stored: Record<string, unknown> | null | undefined,
  optional?: Record<string, 'boolean' | 'string' | 'number'>,
): T

export function goldLabel(copper: number): string

export interface StartingPurchaseBudget {
  spentCp: number
  budgetCp: number | null
  remainingCp: number | null
  overBudgetCp: number
}

export function startingPurchaseBudget(input?: {
  budgetGp?: number | null
  purchases?: ReadonlyArray<{ id: string; quantity: number }>
  items?: ReadonlyArray<{ id: string; price_cp: number }>
}): StartingPurchaseBudget

export function purchaseShortfallCp(input: { remainingCp: number | null; priceCp?: number; quantity?: number }): number

export function addStartingPurchase(
  purchases: ReadonlyArray<{ id: string; quantity: number }>,
  id: string,
  quantity: number,
): Array<{ id: string; quantity: number }>

export function isRolledAssignment(abilities: Readonly<Record<string, number>>, scores: ReadonlyArray<number>): boolean

export function firstIncompleteStepIndex(stepIds: ReadonlyArray<string>, validate: (stepId: string) => string): number

export function pointBuySpent(scores: Readonly<Record<string, number>>, costs: Readonly<Record<string | number, number>>): number

export function pointBuyStep(input: {
  scores: Readonly<Record<string, number>>
  ability: string
  delta: 1 | -1
  costs: Readonly<Record<string | number, number>>
  budget?: number
  minimum?: number
  maximum?: number
}): { ok: true; score: number; cost: number } | { ok: false; reason: string }

export interface AbilityPreview {
  hitPoints: number | null
  initiative: number
  proficiency: number
  savingThrows: Array<{ ability: string; bonus: number }>
  attack: { ability: string; bonus: number } | null
  spell: { ability: string; saveDc: number; attack: number } | null
}

export function abilityPreview(input: {
  abilities: Readonly<Record<string, number>>
  hitDie?: number | null
  savingThrows?: ReadonlyArray<string>
  spellcastingAbility?: string | null
  primaryAbility?: string | null
  proficiency?: number
  hitPointBonus?: number
  initiativeBonus?: number
}): AbilityPreview

export function restoredStepId(step: string | null | undefined, stepIds: ReadonlyArray<string>): string | null

export function assignByOrder(order: ReadonlyArray<string>, values: ReadonlyArray<number>, fallback?: number): Record<string, number>

export function dropDuplicateClassSkills(classSkillIds: ReadonlyArray<string>, grantedElsewhere: Iterable<string>): string[]

export function creationSkillSources(input: {
  classSkillIds?: ReadonlyArray<string>
  species?: { mechanics?: Record<string, unknown>; choice_groups?: ReadonlyArray<{ id: string; kind: string }> } | null
  speciesChoices?: Readonly<Record<string, ReadonlyArray<string>>>
  backgroundSkillIds?: ReadonlyArray<string>
  replacementSkillIds?: ReadonlyArray<string>
  classChoices?: Readonly<Record<string, unknown>>
  feat?: { id: string; choices?: Readonly<Record<string, unknown>> } | null
}): { class: string[]; species: string[]; background: string[]; other: string[] }

export interface SkillBonus {
  ability: string
  proficient: boolean
  expertise: boolean
  total: number
  sources: string[]
}

export function skillBonusPreview(input: {
  abilities: Readonly<Record<string, number>>
  skills: ReadonlyArray<{ id: string; ability: string }>
  sources: Readonly<Record<string, ReadonlyArray<string>>>
  expertise?: ReadonlyArray<string>
  proficiency?: number
  passivePerceptionBonus?: number
}): { skills: Record<string, SkillBonus>; passivePerception: number }

export function magicStepAvailable(input: { cantripLimit: number; leveledSpellCount: number }): boolean

export interface LoadoutWeapon {
  id: string
  name: string
}

export function creationSpeed(input: {
  base: number
  strength: number
  bonus?: number
  ignorePenalty?: boolean
  items?: ReadonlyArray<{ equipped?: boolean; strength_requirement?: number }>
}): number

export function starterItemName(
  item: { name?: string; catalog_id?: string } | null | undefined,
  catalogItems?: ReadonlyArray<{ id: string; name: string; catalog_id?: string }>,
): string | null

export function splitLoadoutOptions(
  options: ReadonlyArray<{
    id: string
    label: string
    items?: ReadonlyArray<{ catalog_id?: string; name?: string; quantity?: number }>
    narrative_items?: ReadonlyArray<{ name?: string; type?: string; quantity?: number }>
  }>,
): null | {
  shield: Array<{ optionId: string; weapon: LoadoutWeapon }>
  pair: Array<{ optionId: string; weapons: [LoadoutWeapon, LoadoutWeapon] }>
}

export function creationChecklist(
  steps: ReadonlyArray<{ id: string; title: string }>,
  validate: (stepId: string) => string,
): Array<{ id: string; title: string; done: boolean; message: string }>

export function alignBackgroundEquipmentWithTools(
  groups: ReadonlyArray<{ id: string; count: number; options: ReadonlyArray<{ id: string }> }> | undefined,
  choices: Record<string, string[]>,
  previousTools: ReadonlyArray<string>,
  nextTools: ReadonlyArray<string>,
): Record<string, string[]>

export function chosenSpeciesSkills(groups: ReadonlyArray<{ id: string; kind: string; options?: ReadonlyArray<{ id: string; kind?: string }> }> | undefined, choices: Readonly<Record<string, ReadonlyArray<string>>>): string[]
