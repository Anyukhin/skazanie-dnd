import type { GameEvent } from './types'

export const DIALOGUE_SKILL_LABELS: Record<string, string> = {
  persuasion: 'Убеждение', deception: 'Обман', intimidation: 'Запугивание', insight: 'Проницательность',
  history: 'История', religion: 'Религия', arcana: 'Магия', performance: 'Выступление', medicine: 'Медицина',
}

function visible(event: GameEvent, hero: string) {
  return event.actor_id === hero && event.visibility !== 'gm_only' && event.visibility !== 'npc_private'
}

const integer = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value)
const face = (value: unknown): value is number => integer(value) && value >= 1 && value <= 20

/** Только события ответа на эту реплику. По сумме в истории нельзя восстановить грань или СЛ. */
export function dialogueRoll(events: GameEvent[] | undefined, hero: string, npc: string) {
  const spoken = events?.find(event => visible(event, hero) && event.event_type === 'DialogueOptionChosen'
    && event.payload?.npc_id === npc && event.payload?.hero_id === hero)
  const check = spoken?.payload?.check
  if (!events || !spoken || !check || typeof check !== 'object' || !('skill' in check) || typeof check.skill !== 'string') return
  const related = events.filter(event => visible(event, hero) && event.command_id === spoken.command_id)
  const roll = related.find(event => event.event_type === 'AbilityCheckResolved' && event.payload?.skill === check.skill)?.payload
  if (!roll || !face(roll.kept) || !integer(roll.modifier) || !integer(roll.total) || typeof roll.success !== 'boolean') return
  const extras: string[] = []
  if (Array.isArray(roll.dice) && roll.dice.length > 1 && roll.dice.every(face)) {
    const mode = roll.mode === 'advantage' ? 'Преимущество' : roll.mode === 'disadvantage' ? 'Помеха' : 'Кости'
    extras.push(mode + ' (' + roll.dice.join(', ') + ')')
  }
  if (integer(roll.proficiency_bonus) && roll.proficiency_bonus > 0) {
    extras.push((roll.expertise ? 'Компетентность +' : 'Владение +') + roll.proficiency_bonus)
  }
  const guidance = related.find(event => event.event_type === 'DieRolled' && event.payload?.purpose === 'spell:guidance')?.payload?.total
  if (integer(guidance) && guidance > 0) extras.push('Указание +' + guidance)
  if (integer(roll.bardic_inspiration) && roll.bardic_inspiration > 0) extras.push('Вдохновение барда +' + roll.bardic_inspiration)
  return {
    value: roll.kept, modifier: roll.total - roll.kept, total: roll.total, success: roll.success,
    ...(typeof roll.ability === 'string' && { ability: roll.ability }),
    skill: DIALOGUE_SKILL_LABELS[check.skill] ?? 'Проверка',
    dc: 'dc' in check && integer(check.dc) ? check.dc : undefined,
    details: extras.join(' · '),
  }
}

export type DialogueRoll = NonNullable<ReturnType<typeof dialogueRoll>>
