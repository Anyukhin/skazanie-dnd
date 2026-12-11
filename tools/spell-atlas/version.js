// Этот адаптер собирается дважды, каждый раз со своим графом импортов.
import { COMBAT_EFFECTS_SPELL_ENTRIES, buildPreviewEvents, previewActors, PREVIEW_CELLS, SOUND_LABELS } from '../../src/CombatEffectsLab'
import { tacticalMapFromCells } from '../../src/tactical-map-client'
import { combatAnimationCuesFromEvents } from '../../src/combat-animation'
import { isSpellAnimationCue } from '../../src/spell-effects'
export { drawSpellEffect } from '../../src/spell-effects'
export { createSpellEffect3D } from '../../src/board3d-spell-effects'
export { combatCastFrame } from '../../src/astohan-combat-motion'
export { createCombatAudio, resolveCombatAudioPlan } from '../../src/combat-audio'

export const map = tacticalMapFromCells(PREVIEW_CELLS)
export const entries = new Map(COMBAT_EFFECTS_SPELL_ENTRIES.map((entry) => [entry.spell.id, entry]))
export function preview(id) {
  const entry = entries.get(id)
  const cues = combatAnimationCuesFromEvents(buildPreviewEvents(entry, 0), { reducedMotion: false }).filter(isSpellAnimationCue)
  if (!cues.length) throw new Error('В лаборатории нет эффекта для ' + id)
  return { cues, actors: previewActors(entry), sound: SOUND_LABELS[entry.soundFamily] }
}
