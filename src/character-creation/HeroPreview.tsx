import { useEffect, useRef, useState } from 'react'
import { Rotate3D } from 'lucide-react'
import { SpeciesEmblem } from './emblems'

type HeroPreviewProps = {
  classId: string
  speciesId: string
  raceId: string
  equipmentIds: string[]
  name: string
}

export function HeroPreview({ classId, speciesId, raceId, equipmentIds, name }: HeroPreviewProps) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [ready, setReady] = useState(false)
  const [angle, setAngle] = useState(20)
  const rotate = useRef<((angle: number) => void) | null>(null)
  useEffect(() => { if (ready) rotate.current?.(angle) }, [angle, ready])
  const drag = useRef<{ x: number; angle: number } | null>(null)
  const selection = equipmentIds.join(',')
  const species = speciesId || raceId
  const portrait = species === 'elf-drow' || species === 'human-variant' ? species : raceId || species
  const description = name.trim() || 'Герой'

  useEffect(() => {
    const target = canvas.current
    if (!target) return
    const controller = new AbortController()
    const { signal } = controller
    setReady(false)
    const stop = () => {
      controller.abort()
      setReady(false)
    }
    target.addEventListener('webglcontextlost', stop, { signal })
    // Загрузка движка и GLB начинается только при открытии шага с фигурой.
    import('./hero-scene').then(async ({ showHero }) => {
      if (signal.aborted) return
      const turn = await showHero(target, classId, species, selection.split(','), signal)
      if (!signal.aborted) {
        rotate.current = turn
        setReady(true)
      }
    }).catch(() => { if (!signal.aborted) stop() })
    return () => {
      controller.abort()
      rotate.current = null
    }
  }, [classId, species, selection])

  return <div className="hero-preview">
    {!ready && <div className="hero-preview-portrait" role="img" aria-label={description}>
      <SpeciesEmblem speciesId={portrait} label={description} />
    </div>}
    <canvas ref={canvas} hidden={!ready}
      role="slider" aria-label={`Повернуть фигурку · ${description}`}
      aria-valuemin={0} aria-valuemax={360} aria-valuenow={angle} aria-valuetext={`${angle}°`}
      tabIndex={0} title="Потяните в сторону или нажмите ← →"
      onKeyDown={(event) => {
        if (event.key === 'Home') setAngle(0)
        else if (event.key === 'End') setAngle(360)
        else if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') setAngle((angle + 345) % 360)
        else if (event.key === 'ArrowRight' || event.key === 'ArrowUp') setAngle((angle + 15) % 360)
        else return
        event.preventDefault()
      }}
      onPointerDown={(event) => {
        if (!event.isPrimary || event.button !== 0) return
        event.currentTarget.setPointerCapture(event.pointerId)
        drag.current = { x: event.clientX, angle }
      }}
      onPointerMove={(event) => {
        if (!drag.current || !event.currentTarget.hasPointerCapture(event.pointerId)) return
        const delta = Math.round(270 * (event.clientX - drag.current.x) / event.currentTarget.clientWidth)
        setAngle(((drag.current.angle + delta) % 360 + 360) % 360)
      }}
      onLostPointerCapture={() => { drag.current = null }} />
    {ready && <Rotate3D className="hero-preview-turn" aria-hidden="true" size={20} />}
  </div>
}
