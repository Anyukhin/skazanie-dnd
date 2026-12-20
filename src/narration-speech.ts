export type { NarrationVoiceMode } from './narration-tts.mjs'
export { cancelNarration, chosenVoice, hasPausedVoice, observeVoices, type LocalVoice } from './local-voices'
export { useVoicePlayback } from './useVoicePlayback'

/** Проверяем управление именно у новой записи после обновления ленты.
 * Под фильтром «Бой», в закрытой колонке и за модальным окном читать нельзя. */
export function canReadInChronicle(id: string) {
  if (document.hidden) return false
  const control = document.querySelector<HTMLButtonElement>(
    `.chat-panel [data-narration-message="${CSS.escape(id)}"] > button`,
  )
  if (!control || control.disabled || control.closest('[hidden], [inert], [data-collapsed="true"]')) return false
  if (document.querySelector('dialog[open]:not(.chronicle-history), .npc-dialog-backdrop')) return false
  return control.getClientRects().length > 0 && getComputedStyle(control).visibility === 'visible'
}
