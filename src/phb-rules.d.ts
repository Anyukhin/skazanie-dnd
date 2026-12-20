declare module '*character-creation-feats.mjs' {
  export function resolveCharacterCreationFeat(id: string, choices: Record<string, unknown>, context: Record<string, unknown>): { ok: boolean; code?: string; reason?: string; benefits?: { ability_increases: Record<string, number>; skill_proficiencies: string[]; tool_proficiencies: string[]; saving_throw_proficiencies?: string[]; hit_point_maximum_bonus_per_level?: number; initiative_bonus?: number; speed_bonus?: number; passive_skill_bonuses?: Record<string, number> } }
  export function isClassSpellAvailable(spell: { id?: string; level?: number; classes?: string[] }, classKey: string, actor?: { creationBenefits?: { expanded_spells?: string[] } } | null): boolean
}
declare module '*character-creation-class-options.mjs' {
  export const rangerHumanoids: Array<{ id: string; label: string; languages: string[] }>
  export function rangerLanguages(type: string, races: string[]): string[]
  export function validateClassChoices(id: string, choices: Record<string, unknown>, context: Record<string, unknown>): { ok: boolean; errors?: string[]; benefits?: { expertise?: string[]; max_hit_points_bonus_per_class_level?: number } }
}
