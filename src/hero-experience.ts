import type { GameMechanics, Player } from './types'

const number = new Intl.NumberFormat('ru-RU', { useGrouping: true })

/** Веха даёт право на повышение независимо от накопленного опыта. */
export function heroExperience(player: Pick<Player, 'characterSheet' | 'level' | 'experience'>, progression?: GameMechanics['progression']) {
  const sheet = player.characterSheet
  const current = sheet?.experience ?? player.experience
  const threshold = sheet?.experience_for_next_level
  const level = sheet?.level ?? player.level
  const xp = Number.isSafeInteger(current) && current >= 0 ? `Опыт ${number.format(current)}` : ''
  const milestones = progression && progression.milestones_per_level > 0
    ? `Вехи отряда ${progression.milestones_since_level} из ${progression.milestones_per_level}. Вехи отмечают важные события приключения. Когда отряд соберёт все вехи, герои смогут повысить уровень независимо от опыта.`
    : ''
  let next = ''
  if (threshold === null) next = 'Высший уровень'
  else if (progression?.level_up_available) next = 'Уровень за вехи доступен'
  else if (xp && threshold != null && Number.isSafeInteger(threshold) && threshold > 0) {
    next = current >= threshold ? 'Опыт для повышения набран' : `До ${level + 1}-го ещё ${number.format(threshold - current)} опыта`
  }
  const details = [xp, next, threshold !== null && milestones].filter(Boolean).join(' · ')
  return { xp, next, details }
}
