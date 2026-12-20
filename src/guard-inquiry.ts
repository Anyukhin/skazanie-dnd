import type { GameState, GuardCase, GuardCaseOption, GuardInquiry, PersonalResolution, SceneNpcProjection } from './types'

type QuestionAnswer = { resolution: 'explain'; explanation: string } | { resolution: 'withdraw' }
export type InquiryAnswer = QuestionAnswer
  | { resolution: 'fine' | 'bribe'; cost: number }
  | { resolution: 'surrender' | 'serve' | 'escape' | 'search' | 'hearing' }

export const guardLabels: Record<PersonalResolution | 'withdraw', string> = {
  explain: 'Объясниться', withdraw: 'Сбежать', search: 'Согласиться на обыск',
  fine: 'Оплатить штраф', bribe: 'Предложить взятку', surrender: 'Сдаться',
  serve: 'Отбыть срок', escape: 'Бежать из камеры', hearing: 'Потребовать суда',
}

export type InquiryCommand =
  | { command_type: 'ResolveGuardEncounter'; actor_id: string; resolution: Exclude<PersonalResolution, 'explain'>; case_key: string }
  | { command_type: 'ResolveGuardEncounter'; actor_id: string; resolution: 'explain'; case_key: string; explanation: string }
  | { command_type: 'MoveActor'; actor_id: string; guard_case_key: string; to: { x: number; y: number } }

// Имя берём только с видимой фишки. Одна лишь история вызова не даёт
// права отвечать на вопросы стража от имени другого персонажа.
export function guardInquiryFor(inquiry: GuardInquiry | null | undefined, hero: string, visible: readonly SceneNpcProjection[]) {
  if (!inquiry?.key || inquiry.actor_id !== hero || inquiry.guard_id === inquiry.witness_id) return
  const guard = visible.find(n => n.id === inquiry.guard_id && n.alive && n.guard_call?.role === 'guard'
    && n.guard_call.key === inquiry.key && n.guard_call.arrived)
  const witness = visible.find(n => n.id === inquiry.witness_id && n.alive && n.guard_call?.role === 'witness'
    && n.guard_call.key === inquiry.key)
  if (!guard || !witness) return
  const other = visible.find(n => n.id === inquiry.additional_witness_id && n.alive && n.id !== guard.id && n.id !== witness.id)
  const additional = other && inquiry.additional_testimony?.trim()
    ? { name: other.name, testimony: inquiry.additional_testimony } : undefined
  return { inquiry, guard: guard.name, witness: witness.name, ...(additional && { additional }) }
}

export function inquiryCommand(inquiry: GuardInquiry, answer: QuestionAnswer): InquiryCommand | undefined {
  if (answer.resolution === 'withdraw') {
    const to = inquiry.escape_to
    if (!to || !Number.isSafeInteger(to.x) || !Number.isSafeInteger(to.y)) return
    return { command_type: 'MoveActor', actor_id: inquiry.actor_id, guard_case_key: inquiry.key, to: { x: to.x, y: to.y } }
  }
  const explanation = answer.explanation.trim()
  if (!/\p{L}/u.test(explanation) || Array.from(explanation).length > 500) return
  return { command_type: 'ResolveGuardEncounter', actor_id: inquiry.actor_id, resolution: 'explain', case_key: inquiry.key, explanation }
}

export function personalCase(state: Pick<GameState, 'guard_case'>, hero: string): GuardCase | undefined {
  const card = state.guard_case
  if (hero && card?.actor_id === hero && card.key && ['inquiry', 'wanted', 'custody'].includes(card.phase)) return card
}

export function optionPrice(card: GuardCase, option: GuardCaseOption) {
  if (option.id === 'fine') return option.cost_cp ?? card.fine_cp
  if (option.id === 'bribe') return option.cost_cp ?? card.bribe_cp
}

export function guardOptionAvailable(card: GuardCase, option: GuardCaseOption) {
  if (!option.enabled || !Object.hasOwn(guardLabels, option.id)) return false
  if (card.phase === 'custody' ? !['serve', 'escape'].includes(option.id) : ['serve', 'escape'].includes(option.id)) return false
  if (option.id !== 'fine' && option.id !== 'bribe') return true
  const cost = optionPrice(card, option)
  return cost != null && Number.isSafeInteger(cost) && cost > 0 && cost <= card.balance_cp
}

// Пока открыто подтверждение, новый снимок может изменить доступность
// действия или сумму. Цена нужна только для сверки, списание считает сервер.
export function guardCommand(state: Pick<GameState, 'guard_inquiry' | 'guard_case'>, actorId: string, key: string, answer: InquiryAnswer): InquiryCommand | undefined {
  const inquiry = state.guard_inquiry
  const card = personalCase(state, actorId)
  if (state.guard_case && (!card || card.key !== key)) return
  const option = card?.options.find(row => row.id === answer.resolution)
  if (answer.resolution === 'withdraw' || answer.resolution === 'explain') {
    if (answer.resolution === 'withdraw' && card?.venue === 'court') return
    if (!inquiry || inquiry.actor_id !== actorId || inquiry.key !== key || (card && card.phase !== 'inquiry')) return
    if (answer.resolution === 'explain' && card && (!option || !guardOptionAvailable(card, option))) return
    return inquiryCommand(inquiry, answer)
  }
  if (!card || !option || !guardOptionAvailable(card, option)) return
  if ((answer.resolution === 'fine' || answer.resolution === 'bribe') && answer.cost !== optionPrice(card, option)) return
  return { command_type: 'ResolveGuardEncounter', actor_id: actorId, case_key: key, resolution: answer.resolution }
}
