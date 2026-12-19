import { useEffect, useEffectEvent, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowLeft, BookOpenText, ChevronDown, ChevronUp, LogOut, UserRound } from 'lucide-react'
import type { ActorModelInput } from './actor-models'
import { inferTone } from './dialogue-emotion'
import type { mountPortrait } from './dialogue-portrait'
import './cinematic-dialogue.css'

type Props = {
  actor: ActorModelInput
  location: string
  name: string
  role?: string
  reply: string
  playerLine?: string
  stance?: string
  history?: ReactNode
  heading?: string
  departure?: ReactNode
  actions?: ReactNode
  input?: ReactNode
  controls?: ReactNode
  onClose: () => void
}

const toneLabels = {
  warm: 'Говорит тепло', neutral: 'Говорит спокойно', wary: 'Говорит настороженно',
  angry: 'Говорит сердито', sad: 'Говорит с грустью',
}

export function CinematicDialogue({ actor, location, name, role, reply, playerLine, stance, history, heading = 'Разговор', departure, actions, input, controls, onClose }: Props) {
  const panel = useRef<HTMLDialogElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const back = useRef<HTMLCanvasElement>(null)
  const portrait = useRef<ReturnType<typeof mountPortrait> | null>(null)
  const quote = useRef<HTMLParagraphElement>(null)
  const [overflow, setOverflow] = useState<'more' | 'end' | null>(null)
  const [open, setOpen] = useState(false)
  const toggle = useRef<HTMLButtonElement>(null)
  const tone = inferTone(reply, playerLine, stance)
  const historyId = useId()
  const titleId = useId()
  useLayoutEffect(() => {
    const element = panel.current!
    element.showModal()
    return () => element.close()
  }, [])

  // Обновление проекции и набор текста не должны заново грузить модель.
  const identity = JSON.stringify([actor.id, actor.label, actor.kind, actor.modelKey, actor.archetype, actor.appearance, actor.species, actor.color, location])
  const speak = useEffectEvent(() => portrait.current?.speak(reply, tone))
  const mount = useEffectEvent((create: typeof mountPortrait) => {
    portrait.current = create(canvas.current!, back.current!, actor, location)
    speak()
  })
  useEffect(() => {
    let disposed = false
    const face = canvas.current!
    import('./dialogue-portrait').then(({ mountPortrait }) => {
      if (!disposed) mount(mountPortrait)
    }).catch(() => {
      if (!disposed) face.dataset.portrait = 'unavailable'
    })
    return () => {
      disposed = true
      portrait.current?.dispose()
      portrait.current = null
    }
  }, [identity])
  useEffect(() => {
    speak()
  }, [reply, playerLine, stance])
  useLayoutEffect(() => {
    const box = quote.current!
    box.scrollTop = 0
    const measure = () => {
      const remaining = box.scrollHeight - box.clientHeight
      setOverflow(remaining <= 1 ? null : box.scrollTop + 1 < remaining ? 'more' : 'end')
    }
    const observer = new ResizeObserver(measure)
    observer.observe(box)
    box.addEventListener('scroll', measure)
    measure()
    return () => {
      observer.disconnect()
      box.removeEventListener('scroll', measure)
    }
  }, [reply])
  function advanceQuote() {
    const box = quote.current!
    const line = parseFloat(getComputedStyle(box).lineHeight)
    box.scrollTop = overflow === 'end' ? 0 : box.scrollTop + line * Math.max(1, Math.floor(box.clientHeight / line))
  }

  return <dialog ref={panel} className="cinematic-dialogue npc-dialog" aria-modal="true" aria-labelledby={titleId}
    data-actor={actor.id} data-history={open} onCancel={event => {
      event.preventDefault()
      event.stopPropagation()
      if (open) { setOpen(false); toggle.current?.focus() }
      else onClose()
    }} onKeyDown={event => {
      if (event.key === 'Escape' || open) event.stopPropagation()
    }}>
    <div className="cinematic-stage" aria-hidden="true">
      <canvas ref={back} className="cinematic-back" />
      <canvas ref={canvas} className="cinematic-face" />
      <UserRound className="cinematic-silhouette" />
    </div>
    <div className="cinematic-heading">
      {history && <button ref={toggle} className="cinematic-history-toggle" type="button" aria-expanded={open}
        aria-controls={historyId} onClick={() => setOpen(current => !current)}>
        {open ? <><ArrowLeft />Назад</> : <><BookOpenText />История</>}
      </button>}
      <div>{location}{role && <small>{role}</small>}</div>
      <button className="cinematic-leave" type="button" onClick={onClose} aria-label="Закрыть разговор">Попрощаться<LogOut /></button>
    </div>
    <div className="cinematic-main">
      <div className="cinematic-npc">
        <small className="cinematic-tone">{toneLabels[tone]}</small>
        <h2 id={titleId}>{name}</h2>
        <p className="cinematic-quote npc-dialogue-greeting" tabIndex={0} aria-live="polite" ref={quote}>{reply}</p>
        {(controls || overflow) && <div className="cinematic-controls">
          {controls}
          {overflow && <button className="cinematic-more" type="button" onClick={advanceQuote}>
            {overflow === 'more' ? <><ChevronDown size={16} />Дальше</> : <><ChevronUp size={16} />К началу</>}
          </button>}
        </div>}
      </div>
      <div className="cinematic-response">
        {open && <aside id={historyId} className="cinematic-history" aria-label="История разговора">
          <h3>История разговора</h3>
          {history}
        </aside>}
        <h3>{heading}</h3>
        {actions && <div className="cinematic-actions">{actions}</div>}
        {input && <div className="cinematic-input">{input}</div>}
        {departure}
      </div>
    </div>
  </dialog>
}
