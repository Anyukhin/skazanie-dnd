/** Сроки в мастере определяет каталог кампании. Расхождения со справочником
 * 2024 показываем отдельно, пока сервер применяет прежнюю прогрессию. */
export function classMilestones(classId: string, level: number | undefined, rulesetId?: string) {
  const title = classId === 'paladin' ? 'Священная клятва' : classId === 'cleric' ? 'Домен' : 'Подкласс'
  const choice = level === 1 ? 'Владения → Умения' : level ? `Развитие · ${level}-й уровень` : 'По мере развития'
  const halfCaster = classId === 'paladin' || classId === 'ranger'
  const magic = halfCaster ? 'со 2-го уровня' : ''
  const difference = rulesetId !== 'srd_5_2_1' ? ''
    : halfCaster ? 'По правилам 2024 магия доступна с 1-го уровня. В этой кампании она открывается со 2-го, а число заклинаний рассчитывается по правилам 2014.'
      : level && level < 3 ? `По правилам 2024 подкласс выбирают на 3-м уровне. В этой кампании выбор нужен на ${level}-м.` : ''
  return { title, choice, magic, difference }
}
