import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { CircleHelp } from 'lucide-react'
import './compact-stats.css'

export const abilityHints: Record<string, string> = {
  str: 'Удар оружием ближнего боя, переноска, Атлетика.',
  dex: 'Инициатива, КД без тяжёлого доспеха, лук, Скрытность.',
  con: 'Хиты на каждом уровне и удержание концентрации.',
  int: 'Знания, Расследование, магия волшебника.',
  wis: 'Восприятие, Проницательность, магия жреца и друида.',
  cha: 'Убеждение, обман, магия барда, чародея и колдуна.',
}

/** Справка открывается и у уже полученных владений, где выбор заблокирован. */
export function StatHelp({ label, hint, className, children }: {
  label: string; hint: string; className: string; children: ReactNode
}) {
  const box = useRef<HTMLDivElement>(null)
  const touching = useRef(false)
  const id = useId()
  const [position, setPosition] = useState<{ left: number; top?: number; bottom?: number }>()
  const open = () => {
    const rect = box.current?.getBoundingClientRect()
    if (!rect || !hint) return
    const left = Math.max(8, Math.min(rect.left, window.innerWidth - 288))
    setPosition(rect.top > window.innerHeight / 2
      ? { left, bottom: window.innerHeight - rect.top + 6 }
      : { left, top: rect.bottom + 6 })
  }
  useEffect(() => {
    if (!position) return
    const close = () => setPosition(undefined)
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.stopImmediatePropagation()
      close()
    }
    const away = (event: PointerEvent) => { if (!box.current?.contains(event.target as Node)) close() }
    window.addEventListener('keydown', escape, true)
    window.addEventListener('pointerdown', away)
    window.addEventListener('scroll', close, true)
    window.addEventListener('resize', close)
    return () => {
      window.removeEventListener('keydown', escape, true)
      window.removeEventListener('pointerdown', away)
      window.removeEventListener('scroll', close, true)
      window.removeEventListener('resize', close)
    }
  }, [position])
  return <div ref={box} className={`compact-stat ${className}`}
    onPointerEnter={event => { touching.current = event.pointerType === 'touch'; if (event.pointerType === 'mouse') open() }}
    onPointerLeave={event => { if (event.pointerType === 'mouse') setPosition(undefined) }}
    onFocus={event => { if (!touching.current || event.target.matches(':focus-visible')) open() }}
    onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setPosition(undefined) }}>
    {children}
    {hint && <button type="button" className="stat-help" aria-label={`Подробнее о «${label}»`}
      aria-expanded={!!position} aria-describedby={position ? id : undefined}
      onClick={() => { if (touching.current && position) setPosition(undefined); else open() }}>
      <CircleHelp size={15} aria-hidden="true" />
    </button>}
    {position && createPortal(<div role="tooltip" className="stat-tooltip" id={id} style={position}>
      <strong>{label}</strong>{hint}
    </div>, document.body)}
  </div>
}
