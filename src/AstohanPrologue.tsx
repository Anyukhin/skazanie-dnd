import { useLayoutEffect, useRef, useState } from 'react'
import { BookOpen, Pause, Play, RotateCcw } from 'lucide-react'
import { canStartPrologue, prologueScroll, prologueShots } from './astohan-prologue'
import { sceneSpeech } from './astohan-speech'
import type { GameState } from './types'
import './astohan-prologue.css'

const opened = new Set<string>()

function seen(key: string) {
  if (opened.has(key)) return true
  try {
    return Boolean(localStorage.getItem(key))
  } catch { return false }
}

/** Выбор делаем до монтирования доски, чтобы аудиенция не шла за текстом.
 * Когда другой игрок берёт поручение, даём дочитать уже открытый пролог. */
export function useAstohanPrologue(state: GameState, accountId: string, heroId: string | undefined) {
  const [reading, setReading] = useState('')
  const key = 'skazanie-prologue:' + state.sessionCode + ':' + accountId
  const show = Boolean(heroId && state.sessionCode && (reading === key || canStartPrologue(state, heroId, seen, key)))
  useLayoutEffect(() => {
    if (!show) return setReading('')
    setReading(key)
    opened.add(key)
    try { localStorage.setItem(key, '1') } catch { /* В приватном режиме достаточно отметки в этой вкладке. */ }
  }, [show, key])
  return show ? <AstohanPrologue key={key} onFinish={() => setReading('')} /> : null
}

type Mode = 'play' | 'pause' | 'full' | 'end'
const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)')

function AstohanPrologue({ onFinish }: { onFinish: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const control = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const tale = useRef<HTMLDivElement>(null)
  const voice = useRef<HTMLButtonElement>(null)
  const speech = useRef<ReturnType<typeof sceneSpeech> | null>(null)
  const progress = useRef(0)
  const [mode, setMode] = useState<Mode>(() => reducedMotion().matches ? 'full' : 'play')
  const [readingAloud, setReadingAloud] = useState(false)
  const playing = mode === 'play'
  const full = mode === 'full'

  useLayoutEffect(() => {
    const element = dialog.current!
    const motion = reducedMotion()
    const reduce = () => { if (motion.matches) setMode('full') }
    const hide = () => { if (document.hidden) setMode(current => current === 'play' ? 'pause' : current) }
    element.showModal()
    control.current?.focus()
    speech.current = sceneSpeech(voice.current!, false, setReadingAloud)
    motion.addEventListener('change', reduce)
    document.addEventListener('visibilitychange', hide)
    return () => {
      speech.current?.dispose()
      element.close()
      motion.removeEventListener('change', reduce)
      document.removeEventListener('visibilitychange', hide)
    }
  }, [])

  useLayoutEffect(() => {
    const viewport = panel.current!, text = tale.current!, element = dialog.current!
    viewport.scrollTop = 0
    if (full || mode === 'end') speech.current?.reset()
    speech.current?.pause(!playing)
    if (full) {
      text.style.transform = ''
      viewport.focus()
      return
    }
    let frame = 0, last = performance.now()
    const paragraphs = Array.from(text.children) as HTMLElement[]
    const measure = () => prologueScroll(viewport.clientHeight, paragraphs.map(p => p.offsetHeight))
    let scroll = measure()
    let lastShot = -1
    function draw() {
      const shot = Math.min(prologueShots.length - 1, Math.floor(progress.current * prologueShots.length))
      if (shot !== lastShot) {
        lastShot = shot
        element.dataset.shot = String(shot)
        if (playing) speech.current?.say(prologueShots[shot].text)
      }
      text.style.transform = `translateY(${scroll.start - scroll.distance * progress.current}px)`
      element.style.setProperty('--read', progress.current * 100 + '%')
    }
    function tick(now: number) {
      const delta = Math.min(100, Math.max(0, now - last))
      const next = Math.min(1, progress.current + delta / scroll.duration)
      if (next * prologueShots.length < lastShot + 1 || !speech.current?.hold(delta)) progress.current = next
      last = now
      draw()
      if (progress.current === 1) setMode('end')
      else frame = requestAnimationFrame(tick)
    }
    draw()
    const resize = new ResizeObserver(() => {
      scroll = measure()
      draw()
    })
    resize.observe(viewport)
    resize.observe(text)
    if (playing) frame = requestAnimationFrame(tick)
    return () => {
      resize.disconnect()
      cancelAnimationFrame(frame)
    }
  }, [mode, playing, full])

  function toggle() {
    if (full || mode === 'end') progress.current = 0
    setMode(playing ? 'pause' : 'play')
  }
  const Icon = playing ? Pause : mode === 'pause' || (full && reducedMotion().matches) ? Play : RotateCcw
  return <dialog ref={dialog} className="sk-prologue" data-reading={mode} aria-labelledby="sk-prologue-title"
    onCancel={event => { event.preventDefault(); onFinish() }} onKeyDown={event => event.stopPropagation()}>
    {!full && <div className="sp-scenes" aria-hidden="true">
      {prologueShots.map(({ scene }) => <div key={scene} style={{ backgroundImage: `url(/assets/scenes/${scene}.webp)` }} />)}
    </div>}
    <div className="sp-top">
      <button type="button" className="sp-skip" onClick={onFinish}>Пропустить</button>
      <div className="sp-voice">
        <button type="button" className="sp-skip" ref={voice} />
        {readingAloud && <button type="button" className="sp-skip" onClick={toggle}>
          {playing ? 'Стоп' : 'Продолжить'}
        </button>}
      </div>
    </div>
    <div className="sp-head">
      <h1 id="sk-prologue-title">Асстоханские равнины</h1>
      <svg width="244" height="23" viewBox="0 0 244 23" aria-hidden="true" fill="none" stroke="currentColor">
        <path d="M1 12h83l12-3 12 3-12 3-12-3m159 0h-83l-12-3-12 3 12 3 12-3M110 12l12-10 12 10-12 9Z"/>
        <path fill="currentColor" d="m119 12 3-5 3 5-3 4Z"/>
      </svg>
    </div>
    <div ref={panel} className="sp-window" role="region" aria-label="Пролог" tabIndex={full ? 0 : -1}>
      <div ref={tale} className="sp-tale">
        {prologueShots.map(({ scene, text }) => <p key={scene}>{text}</p>)}
      </div>
    </div>
    <div className="sp-foot">
      <div className="sp-line" aria-hidden="true"><div /></div>
      <div className="sp-actions">
        <button type="button" ref={control} onClick={toggle}>
          <Icon size={18} aria-hidden="true" />
          {playing ? 'Пауза' : mode === 'pause' ? (readingAloud ? 'Продолжить пролог' : 'Продолжить') : full && reducedMotion().matches ? 'С прокруткой' : 'Сначала'}
        </button>
        {!full && <button type="button" onClick={() => setMode('full')}><BookOpen size={18} aria-hidden="true" />Весь текст</button>}
        <button type="button" className="sp-done" onClick={onFinish}>Я прочитал</button>
      </div>
    </div>
  </dialog>
}
