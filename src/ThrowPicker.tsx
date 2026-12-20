import { useEffect, useState } from 'react'
import type { CombatPoint } from './world-combat-measures'

export type ThrowChoice = {
  key: string
  name: string
  detail: string
  reason?: string
  range?: number
  actorId?: string
  itemId?: string
  ally?: boolean
  attack?: () => void
}

type Draft = { scope: string; key?: string; point?: CombatPoint; error?: string }

export function finishThrow(current: Draft | undefined, submitted: Draft,
  result: { ok: true } | { ok: false; error: string; uncertain?: boolean }): Draft | undefined {
  if (current !== submitted) return current
  if (result.ok) return undefined
  return { scope: current.scope, key: current.key, error: result.uncertain
    ? 'Бросок не подтверждён. Дождитесь ответа на предыдущую команду.'
    : (result.error || 'Бросок недоступен.') + ' Укажите другое место.' }
}

export function useThrowDraft(scope: string, enabled: boolean) {
  const [draft, setDraft] = useState<Draft>()
  useEffect(() => {
    setDraft(current => enabled && current?.scope === scope ? current : undefined)
  }, [scope, enabled])
  return {
    draft: enabled && draft?.scope === scope ? draft : undefined,
    finish: (submitted: Draft, result: Parameters<typeof finishThrow>[2]) =>
      setDraft(current => finishThrow(current, submitted, result)),
    cancel: () => setDraft(undefined),
    choose: (key?: string) => setDraft({ scope, key }),
    aim: (point?: CombatPoint, error?: string) => setDraft(current => current && { ...current, point, error }),
  }
}

export function ThrowPicker({ choices, choice, message, confirmedPoint, choose, confirm, cancel }: {
  choices: ThrowChoice[]
  choice?: ThrowChoice
  message?: string
  confirmedPoint?: string
  choose: (key?: string) => void
  confirm: () => void
  cancel: () => void
}) {
  const consequence = choice?.actorId ? choice.ally
    ? 'Нужно согласие. Отказ без затрат. В зоне опасности возможен урон.'
    : 'Враг сопротивляется. При успехе он упадёт ничком. Действие тратится в любом случае.'
    : 'Предмет останется на земле.'
  return <section className="hud-choice throw-picker" aria-label="Бросок">
    <div role="status">
      <strong>{choice ? [choice.name, choice.detail, confirmedPoint].filter(Boolean).join(' · ') : 'Что или кого бросить?'}</strong>
      <span role={message ? 'alert' : undefined}>{message || (choice ? (confirmedPoint ? consequence : 'Укажите место на земле. ' + consequence) : 'Выберите из списка или на поле.')}</span>
    </div>
    {!choice ? <div className="hud-choice-targets" role="group" aria-label="Цели броска">
      {choices.map(option => <button type="button" key={option.key} data-throw-key={option.key} disabled={!!option.reason} onClick={() => option.attack ? option.attack() : choose(option.key)}>
        {option.name} · {option.detail}{option.reason && ' · ' + option.reason}
      </button>)}
    </div> : <button type="button" onClick={() => choose()}>Сменить цель</button>}
    {confirmedPoint && <button type="button" className="confirm" onClick={confirm}>Подтвердить бросок</button>}
    <button type="button" className="hud-choice-cancel" onClick={cancel}>Отмена · Esc</button>
  </section>
}
