import { useEffect, useId, useRef } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import { dieMesh, drawDie } from './dice-geometry'

export type DiceRollResult = { value: number; modifier: number; total: number }

type Props = {
  sides: number
  value: number
  rolling: boolean
  reducedMotion: boolean
  playerName?: string
  title?: string
  freeRollHint?: string
  actualResult?: DiceRollResult | null
  modifierSource?: string
  check?: { success: boolean; details: string }
  /**
   * Кость легла: значение пришло от сервера и показано. Зовётся один раз на
   * бросок — по переходу из броска к результату или сразу, если сцена открыта
   * уже с результатом. Здесь звучит `dice:roll`.
   */
  onSettled?: () => void
  onClose: () => void
}

export function DiceRollScene({ sides, value, rolling, reducedMotion, playerName, title = 'Свободный бросок', freeRollHint, actualResult, modifierSource, check, onSettled, onClose }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const settled = useRef(false)
  const onSettledRef = useRef(onSettled)
  onSettledRef.current = onSettled
  useEffect(() => {
    // Сцена остаётся открытой между бросками подряд: новый бросок снова ждёт своего результата.
    if (rolling) settled.current = false
    if (rolling || settled.current) return
    settled.current = true
    onSettledRef.current?.()
  }, [rolling])
  const dialog = useRef<HTMLDialogElement>(null)
  const angle = useRef(0)
  const titleId = useId()
  const shownValue = actualResult?.value ?? value
  const modifier = actualResult?.modifier ?? 0
  const resultDetails = sides === 100 ? 'd100 · десятки и единицы' : `d${sides} · результат виден всем`
  useEffect(() => {
    const element = dialog.current!
    if (!element.open) element.showModal()
    return () => { if (element.open) element.close() }
  }, [])
  useEffect(() => {
    const element = canvas.current!
    const ctx = element.getContext('2d')
    if (!ctx) return
    const scale = Math.min(window.devicePixelRatio || 1, 2)
    element.width = 600 * scale
    element.height = 400 * scale
    ctx.scale(scale, scale)
    const mesh = dieMesh(sides)
    const start = performance.now()
    const initial = angle.current
    const landing = Math.ceil(initial / (Math.PI * 2)) * Math.PI * 2
    let frame = 0
    const render = (now: number) => {
      const elapsed = now - start
      const progress = reducedMotion ? 1 : Math.min(elapsed / 650, 1)
      angle.current = reducedMotion ? 0 : rolling ? initial + elapsed / 290 : initial + (landing - initial) * (1 - (1 - progress) ** 3)
      ctx.clearRect(0,0,600,400)
      ctx.save()
      // Два затухающих отскока. При остановке кость возвращается точно в центр.
      const flight = !rolling || reducedMotion ? 1 : Math.min(elapsed / 760, 1)
      const phase = flight < .6 ? flight / .6 : (flight - .6) / .4
      const lift = 4 * phase * (1 - phase) * (flight < .6 ? 42 : 15)
      const lateral = -76 * (1 - flight) ** 2
      ctx.save()
      ctx.translate(300 + lateral, sides === 100 ? 316 : 348)
      ctx.scale(1, .14)
      const shadow = ctx.createRadialGradient(0, 0, 0, 0, 0, 172)
      shadow.addColorStop(0, `rgba(0,0,0,${.86 - lift / 100})`)
      shadow.addColorStop(1, 'rgba(0,0,0,0)')
      ctx.fillStyle = shadow
      ctx.fillRect(-172, -172, 344, 344)
      ctx.restore()
      ctx.translate(lateral, -lift)
      if (sides === 100) {
        drawDie(ctx,mesh,angle.current,rolling ? null : Math.floor(shownValue % 100 / 10) || 10,100,190,105,true)
        drawDie(ctx,mesh,-angle.current,rolling ? null : shownValue % 10 || 10,100,410,105)
      } else drawDie(ctx,mesh,angle.current,rolling ? null : shownValue,sides,300,140)
      ctx.restore()
      if (!reducedMotion && (rolling || progress < 1)) frame = requestAnimationFrame(render)
    }
    frame = requestAnimationFrame(render)
    return () => cancelAnimationFrame(frame)
  }, [sides, shownValue, rolling, reducedMotion])

  return createPortal(<dialog ref={dialog} className={`dice-cinematic${freeRollHint ? ' dice-cinematic--free' : ''} ${rolling ? 'dice-cinematic--rolling' : 'dice-cinematic--result'}`} aria-labelledby={titleId} onCancel={event => { event.preventDefault(); onClose() }}>
    <button type="button" className="dice-cinematic__close" aria-label="Закрыть бросок" onClick={onClose}><X size={22} /></button>
    <div className="dice-cinematic__heading"><h2 id={titleId}>{title}</h2><p>{playerName || `Кость d${sides}`}</p></div>
    <div className="dice-cinematic__stage"><div className="dice-cinematic__circle" aria-hidden="true" /><canvas ref={canvas} aria-hidden="true" /></div>
    <div className="dice-cinematic__outcome" role="status" aria-live="polite">
      <p>{rolling ? 'Кость катится…' : check ? (check.success ? 'Успех' : 'Неудача') : `Выпало ${shownValue}`}</p>
      {!rolling && actualResult ? <div className="dice-sum">
        <div><small>Кость d{sides}</small><b>{actualResult.value}</b></div>
        <div><small>{modifierSource || 'Модификатор'}</small><b>{modifier >= 0 ? '+' : '−'}{Math.abs(modifier)}</b></div>
        <div><small>Итого</small><b>{actualResult.total}</b></div>
      </div> : <span>{rolling ? `d${sides}` : resultDetails}</span>}
      {freeRollHint && <small>{freeRollHint}</small>}
      {!rolling && check?.details && <div className="dialogue-roll-details">{check.details}</div>}
    </div>
    <button type="button" className="dice-cinematic__continue game-action" onClick={onClose}>{rolling ? 'Скрыть анимацию' : 'Продолжить'}</button>
  </dialog>, document.body)
}
