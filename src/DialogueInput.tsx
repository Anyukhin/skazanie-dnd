import { useEffect, useEffectEvent, useRef, useState, type Ref } from 'react'
import { CornerDownLeft } from 'lucide-react'
import { VoiceInput } from './VoiceInput'
import './dialogue-input.css'

type Props = {
  value: string
  onChange: (text: string) => void
  onSubmit: () => void
  label: string
  placeholder: string
  disabled: boolean
  inputRef?: Ref<HTMLInputElement>
  inputClassName?: string
  maxLength?: number
  choiceCount?: number
  onChoice?: (index: number) => void
}

export function DialogueInput({ value, onChange, onSubmit, disabled, label, placeholder, inputRef,
  inputClassName, maxLength, choiceCount = 0, onChoice }: Props) {
  const [voiceSession, setVoiceSession] = useState(0)
  const form = useRef<HTMLFormElement>(null)
  const choose = useEffectEvent((event: KeyboardEvent) => {
    if (!onChoice || disabled || value || event.defaultPrevented || event.repeat || event.isComposing
      || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
    const focused = document.activeElement
    const dialog = form.current?.closest('dialog')
    if (!dialog?.contains(focused) || !form.current?.getClientRects().length) return
    if (focused instanceof HTMLTextAreaElement || focused instanceof HTMLSelectElement
      || (focused instanceof HTMLElement && focused.isContentEditable)
      || (focused instanceof HTMLInputElement && !form.current.contains(focused))) return
    const digit = /^(?:Digit|Numpad)([1-9])$/.exec(event.code)?.[1] ?? event.key
    if (!/^[1-9]$/.test(digit) || Number(digit) > choiceCount) return
    event.preventDefault()
    onChoice(Number(digit) - 1)
  })
  useEffect(() => {
    if (!choiceCount) return
    const keydown = (event: KeyboardEvent) => choose(event)
    window.addEventListener('keydown', keydown)
    return () => window.removeEventListener('keydown', keydown)
  }, [choiceCount])

  const blocked = disabled || !value.trim() || (maxLength !== undefined && value.length > maxLength)
  function submit() {
    if (blocked) return
    setVoiceSession(session => session + 1)
    onSubmit()
  }
  return <form className="dialogue-input" ref={form} onSubmit={event => {
    event.preventDefault()
    submit()
  }}>
    <input ref={inputRef} className={inputClassName} value={value} onChange={event => onChange(event.target.value)}
      disabled={disabled} aria-label={label} placeholder={placeholder} autoComplete="off" maxLength={maxLength}
      onKeyDown={event => {
        if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
          event.preventDefault()
          if (!event.repeat) submit()
        }
      }} />
    <VoiceInput key={voiceSession} value={value} onChange={onChange} disabled={disabled} />
    <button className="game-action is-primary is-compact" type="submit" disabled={blocked} aria-label="Сказать" title="Сказать">
      <CornerDownLeft size={17} /><span>Сказать</span>
    </button>
  </form>
}
