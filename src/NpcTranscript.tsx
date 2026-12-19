import { ABILITY_LABELS } from './app-shared'
import { useEffect, useState } from 'react'
import { DialogueHistory } from './DialogueHistory'
import { DialogueResult } from './DialogueCheck'
import { VoiceButtons } from './VoiceButtons'
import { kingId } from './astohan-council'
import { chosenVoice, observeVoices, type LocalVoice } from './local-voices'
import { useVoicePlayback } from './useVoicePlayback'
import { DiceRollScene } from './DiceRollScene'
import { DIALOGUE_SKILL_LABELS, type DialogueRoll } from './dialogue-roll'
import { NPC_CONVERSATION_STANCE_LABELS } from './dungeon-map-parts'
import type { Player, SocialProjection } from './types'

type Conversation = NonNullable<SocialProjection['conversations']>[number]

export function conversationCheck(entry: Conversation) {
  const check = entry.check ?? entry.check_breakdown
  if (!check) return
  const summary = [DIALOGUE_SKILL_LABELS[check.skill] ?? 'Проверка', check.total,
    check.success ? 'Успех' : 'Неудача'].join(' · ')
  const saved = entry.check_breakdown
  const matches = saved && saved.skill === check.skill && saved.total === check.total && saved.success === check.success
  return {
    check: summary,
    checkDetails: <DialogueResult summary={summary} saved={matches ? saved : undefined} abilities={ABILITY_LABELS} />,
  }
}

export function useNpcVoice(npcId?: string) {
  const role = npcId === kingId ? 'ares' : 'narrator'
  const [voices, setVoices] = useState<LocalVoice[]>([])
  useEffect(() => npcId ? observeVoices(setVoices) : undefined, [npcId])
  const player = useVoicePlayback()
  const voice = chosenVoice(voices, role)
  function playback(id: string, text: string) {
    return <VoiceButtons player={player} id={id} text={text} role={role} voice={voice} />
  }
  return playback
}

export function NpcTranscript({ entries, heroId, playback, npcName, greeting, players, waiting }: {
  entries: Conversation[]
  heroId: string
  playback: ReturnType<typeof useNpcVoice>
  npcName: string
  greeting: string
  players: Player[]
  waiting?: string
}) {
  const exchanges = entries.map((entry, index) => {
    const previous = entries[index - 1]?.stance ?? 'neutral'
    const note = [
      entry.stance !== previous && NPC_CONVERSATION_STANCE_LABELS[entry.stance],
      entry.visibility === 'specific_player' && 'личный разговор',
      entry.reply_source === 'fallback' && 'резервный ответ без модели',
      entry.reply_source === 'offline' && 'ответ без модели',
    ].filter(Boolean).join(' · ')
    const me = entry.hero_id === heroId
    const speaker = me ? 'Вы' : players.find(hero => hero.id === entry.hero_id)?.character || 'Спутник'
    return { id: entry.id, speaker, question: entry.player_message, answer: entry.npc_reply, ...conversationCheck(entry), note }
  })
  return <DialogueHistory npcName={npcName} playback={playback} waiting={waiting}
    exchanges={exchanges.length ? exchanges : [{ id: 'greeting', answer: greeting }]} />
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
