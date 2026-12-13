import { ABILITY_LABELS } from './app-shared'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Square, Volume2 } from 'lucide-react'
import { kingId } from './astohan-council'
import { chosenVoice, observeVoices, type LocalVoice } from './local-voices'
import { useVoicePlayback } from './useVoicePlayback'
import { DiceRollScene } from './DiceRollScene'
import { DIALOGUE_SKILL_LABELS, type DialogueRoll } from './dialogue-roll'
import { NPC_CONVERSATION_STANCE_LABELS } from './dungeon-map-parts'
import type { Player, SocialProjection } from './types'

type Conversation = NonNullable<SocialProjection['conversations']>[number]

export function NpcTranscript({ entries, heroId, npcId, npcName, greeting, players, waiting }: {
  entries: Conversation[]
  heroId: string
  npcId: string
  npcName: string
  greeting: string
  players: Player[]
  waiting?: string
}) {
  const log = useRef<HTMLDivElement>(null)
  const latest = entries.at(-1)
  const role = npcId === kingId ? 'ares' : 'narrator'
  const [voices, setVoices] = useState<LocalVoice[]>([])
  useEffect(() => observeVoices(setVoices), [])
  const { playing, status, toggle } = useVoicePlayback()
  const voice = chosenVoice(voices, role)
  function playback(id: string, text: string) {
    return <div className="npc-read">
      <button type="button" className="game-action is-compact" data-sound="none"
        title={voice?.name} onClick={() => toggle(id, text, role, voice)}>
        {playing === id ? <><Square size={14} />Стоп</> : <><Volume2 size={16} />Озвучить</>}
      </button>
      {status?.id === id && <small role="status">{status.message}</small>}
    </div>
  }
  useLayoutEffect(() => {
    const box = log.current
    if (!box) return
    // Длинный ответ открываем с начала, короткий — вместе с предыдущей парой.
    const current = box.lastElementChild
    if (!current) return
    const reveal = () => {
      const first = current.querySelector('.npc-check-summary, .npc-answer') ?? current
      const start = first.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop
      box.scrollTop = Math.min(start - 6, box.scrollHeight - box.clientHeight)
    }
    reveal()
    const observer = new ResizeObserver(reveal)
    observer.observe(box)
    observer.observe(current)
    return () => observer.disconnect()
  }, [latest?.id, waiting])

  return <div ref={log} className="npc-transcript" role="log" tabIndex={0} aria-label="История разговора">
    {!entries.length && <div>
      <p className="npc-dialogue-greeting">{greeting}</p>
      {playback('greeting', greeting)}
    </div>}
    {entries.map((entry, index) => {
      const previous = entries[index - 1]?.stance ?? 'neutral'
      const note = [
        entry.stance !== previous && NPC_CONVERSATION_STANCE_LABELS[entry.stance],
        entry.visibility === 'specific_player' && 'личный разговор',
        entry.reply_source === 'fallback' && 'резервный ответ без модели',
        entry.reply_source === 'offline' && 'ответ без модели',
      ].filter(Boolean).join(' · ')
      const me = entry.hero_id === heroId
      const speaker = me ? 'Вы' : players.find(hero => hero.id === entry.hero_id)?.character || 'Спутник'
      return <article key={entry.id} className={entry === latest && !waiting ? 'npc-current-reply' : undefined}>
        <p className="npc-spoken"><b>{speaker}</b> {entry.player_message}</p>
        {entry.check && <p className="npc-check-summary">
          {DIALOGUE_SKILL_LABELS[entry.check.skill]} · {entry.check.total} · {entry.check.success ? 'Успех' : 'Неудача'}
        </p>}
        <p className="npc-answer"><b>{npcName}</b> {entry.npc_reply}</p>
        {playback(entry.id, entry.npc_reply)}
        {note && <small>{note}</small>}
      </article>
    })}
    {waiting && <article><p className="npc-spoken"><b>Вы</b> {waiting}</p><small>Ждём ответа…</small></article>}
  </div>
}

export function NpcCheckScene({ roll, reducedMotion, onClose, onSettled }: {
  roll: DialogueRoll
  reducedMotion: boolean
  onClose: () => void
  onSettled: () => void
}) {
  const [rolling, setRolling] = useState(!reducedMotion)
  useEffect(() => {
    if (!rolling) return
    const timer = window.setTimeout(() => setRolling(false), 880)
    return () => clearTimeout(timer)
  }, [rolling])
  return <DiceRollScene
    sides={20} value={roll.value} actualResult={roll} check={roll}
    title={roll.skill} playerName={roll.dc == null ? 'Проверка' : 'Сложность ' + roll.dc}
    modifierSource={[roll.skill, roll.ability && ABILITY_LABELS[roll.ability]].filter(Boolean).join(' · ')}
    rolling={rolling} reducedMotion={reducedMotion} onSettled={onSettled}
    onClose={() => rolling ? setRolling(false) : onClose()}
  />
}
