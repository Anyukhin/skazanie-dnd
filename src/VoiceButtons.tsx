import { useEffect } from 'react'
import { Play, Square, Volume2, X } from 'lucide-react'
import type { LocalVoice, VoiceRole } from './local-voices'
import type { useVoicePlayback } from './useVoicePlayback'

export type VoicePlayer = ReturnType<typeof useVoicePlayback>

export function VoiceAction({ player, label }: { player: VoicePlayer; label?: string }) {
  const Icon = player.status?.paused ? Play : player.status?.since !== undefined ? X : Square
  return <button type="button" className="game-action is-compact" data-sound="none"
    aria-label={label ? player.action + ' — ' + label : undefined}
    onClick={player.pauseOrCancel}><Icon size={14} />{player.action}</button>
}

export function VoiceButtons({ player, id, text, voice, role = 'narrator', chronicle = false }: {
  player: VoicePlayer; id: string; text: string; voice: LocalVoice | null; role?: VoiceRole; chronicle?: boolean
}) {
  const active = player.playing === id
  // В хронике смена вида переносит кнопки в диалог. Там озвучкой владеет
  // вся панель, а у собеседника — отдельная реплика.
  useEffect(() => active && !chronicle ? player.bindControl() : undefined, [active, chronicle, player.bindControl, text])
  return <div className="voice-buttons" data-narration-message={chronicle ? id : undefined}>
    <button type="button" className="game-action is-compact" data-sound="none"
      title={voice?.name} aria-label={chronicle ? 'Озвучить рассказ' : undefined} disabled={active}
      onClick={() => player.play(id, text, role, voice)}><Volume2 size={16} />Озвучить</button>
    {active && <VoiceAction player={player} />}
    {player.status?.id === id && <small role="status">{player.status.message}</small>}
  </div>
}
