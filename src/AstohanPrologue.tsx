import { useLayoutEffect, useRef, useState } from 'react'
import { BookOpen, Pause, Play, RotateCcw } from 'lucide-react'
import { canStartPrologue, prologueScroll } from './astohan-prologue'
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
  const progress = useRef(0)
  const [mode, setMode] = useState<Mode>(() => reducedMotion().matches ? 'full' : 'play')
  const playing = mode === 'play'
  const full = mode === 'full'

  useLayoutEffect(() => {
    const element = dialog.current!
    const motion = reducedMotion()
    const reduce = () => { if (motion.matches) setMode('full') }
    const hide = () => { if (document.hidden) setMode(current => current === 'play' ? 'pause' : current) }
    element.showModal()
    control.current?.focus()
    motion.addEventListener('change', reduce)
    document.addEventListener('visibilitychange', hide)
    return () => {
      element.close()
      motion.removeEventListener('change', reduce)
      document.removeEventListener('visibilitychange', hide)
    }
  }, [])

  useLayoutEffect(() => {
    const viewport = panel.current!, text = tale.current!, element = dialog.current!
    viewport.scrollTop = 0
    if (full) {
      text.style.transform = ''
      viewport.focus()
      return
    }
    let frame = 0, last = performance.now()
    let scroll = prologueScroll(viewport.clientHeight, text.offsetHeight)
    function draw() {
      text.style.transform = `translateY(${scroll.start - scroll.distance * progress.current}px)`
      element.style.setProperty('--read', progress.current * 100 + '%')
    }
    function tick(now: number) {
      progress.current = Math.min(1, progress.current + Math.min(100, Math.max(0, now - last)) / scroll.duration)
      last = now
      draw()
      if (progress.current === 1) setMode('end')
      else frame = requestAnimationFrame(tick)
    }
    draw()
    const resize = new ResizeObserver(() => {
      scroll = prologueScroll(viewport.clientHeight, text.offsetHeight)
      draw()
    })
    resize.observe(viewport)
    resize.observe(text)
    if (playing) frame = requestAnimationFrame(tick)
    return () => {
      resize.disconnect()
      cancelAnimationFrame(frame)
    }
  }, [playing, full])

  function toggle() {
    if (full || mode === 'end') progress.current = 0
    setMode(playing ? 'pause' : 'play')
  }
  const Icon = playing ? Pause : mode === 'pause' || (full && reducedMotion().matches) ? Play : RotateCcw
  return <dialog ref={dialog} className="sk-prologue" data-reading={mode} aria-labelledby="sk-prologue-title"
    onCancel={event => { event.preventDefault(); onFinish() }} onKeyDown={event => event.stopPropagation()}>
    <div className="sp-top">
      <button type="button" className="sp-skip" onClick={onFinish}>Пропустить</button>
      <span>Пролог</span>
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
        <p>Первыми с юга вернулись лошади.<br/>Без всадников.</p>
        <p>На обгорелой упряжи ещё можно было разобрать клеймо королевской стражи. Так десять дней назад на дальних хуторах узнали, что пала Пепельная застава.</p>
        <p>Над полями снова и снова проходит крылатая тень. В гавани Штормберга, как всегда, пахнет солью и смолой. А со вчерашнего вечера, когда ветер повернул с юга, ещё и гарью.</p>
        <p>Тридцать лет в Валедоре поют о том, как Арес со своим отрядом убил Вулканиса. Арес уже тогда слыл драконоборцем. След зубов на правой руке остался от его первой схватки с драконом. Шрам через всю грудь оставил Вулканис. Это был самый тяжёлый бой Ареса.</p>
        <p>Два года на севере идёт война с Тарном. Король не может оставить войско и послал за вами.</p>
        <p>Вы столько лет в одном отряде, что понимаете друг друга с полувзгляда. У замковых ворот стража узнаёт вас раньше, чем глашатай успевает назвать первое имя.</p>
        <p>На столе в зале совета развёрнута королевская карта. Вот дорога к Пепельной заставе. Ни одного из хуторов, откуда бежали люди, на карте нет.</p>
        <p>Арес поднимает голову.</p>
      </div>
    </div>
    <div className="sp-foot">
      <div className="sp-line" aria-hidden="true"><div /></div>
      <div className="sp-actions">
        <button type="button" ref={control} onClick={toggle}>
          <Icon size={18} aria-hidden="true" />
          {playing ? 'Пауза' : mode === 'pause' ? 'Продолжить' : full && reducedMotion().matches ? 'С прокруткой' : 'Сначала'}
        </button>
        {!full && <button type="button" onClick={() => setMode('full')}><BookOpen size={18} aria-hidden="true" />Весь текст</button>}
        <button type="button" className="sp-done" onClick={onFinish}>Я прочитал</button>
      </div>
    </div>
  </dialog>
}
