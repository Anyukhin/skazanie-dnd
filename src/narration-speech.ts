import { narrationSpeechChunks } from './narration-tts.mjs'
import { playVoice, type LocalVoice } from './local-voices'

export type { NarrationVoiceMode } from './narration-tts.mjs'
export { cancelNarration, chosenVoice, observeVoices, type LocalVoice } from './local-voices'

export function speakNarration(text: string, voice: LocalVoice | null, onError?: () => void) {
  if (voice) playVoice(voice, narrationSpeechChunks(text), 'narrator', { finish: failed => { if (failed) onError?.() } })
}
