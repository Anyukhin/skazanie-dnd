import type { WitnessPanel } from './types'

type Testimony = NonNullable<WitnessPanel['last']>

// Один и тот же ответ приходит с каждым обновлением проекции.
// В истории остаются только прочитанные пары, без доступных действий.
export function witnessHistory(history: Testimony[], last: WitnessPanel['last']) {
  if (!last) return []
  const same = (entry: Testimony) => entry.question.id === last.question.id
    && entry.question.name === last.question.name && entry.question.speaker === last.question.speaker
    && entry.answer === last.answer
  if (history[0] && same(history[0])) return history
  return [last, ...history.filter(entry => !same(entry))]
}
