// Предпочтения только тестовой партии. Условия и доступность определяет
// сервер, у бота есть лишь карточка отряда из проекции игрока.
export function chooseTreatyOption(ballot) {
  if (!ballot?.scenarioTreaty || ballot.status !== 'open' || !Array.isArray(ballot.options)) return null
  for (const id of ['accept', 'protect', 'oath', 'surrender']) {
    const option = ballot.options.find((item) => item?.id === id && !item.disabled)
    if (option) return option
  }
  return null
}
