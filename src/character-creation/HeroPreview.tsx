import { useEffect, useRef, useState } from 'react'
import { Rotate3D, RotateCcw, RotateCw } from 'lucide-react'
import { SpeciesEmblem } from './emblems'
import type { ActorAppearance, HeroAppearanceV1 } from '../types'
import type { previewInput, showHero } from './hero-scene'
import { AppearanceMiniature } from './AppearanceMiniature'

type HeroPreviewProps = {
  classId: string
  speciesId: string
  raceId: string
  equipmentIds: string[]
  name: string
  customization?: HeroAppearanceV1
  appearance?: ActorAppearance
  controls?: boolean
  portrait?: boolean
}

export function HeroPreview({ classId, speciesId, raceId, equipmentIds, name, customization, appearance, controls = false, portrait = false }: HeroPreviewProps) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [ready, setReady] = useState(false)
  const [angle, setAngle] = useState(speciesId === 'centaur' || speciesId === 'bariaur' ? 56 : 20)
  const [scene, setScene] = useState<(ReturnType<typeof showHero> & { input: typeof previewInput }) | null>(null)
  const height = customization?.heightCm
  useEffect(() => { scene?.view(angle, portrait, height) }, [scene, angle, portrait, height])
  const drag = useRef<{ x: number; angle: number } | null>(null)
  const selection = equipmentIds.join(',')
  const species = speciesId || raceId
  const emblem = species === 'elf-drow' || species === 'human-variant' ? species : raceId || species
  const description = name.trim() || 'Герой'
  const shape = JSON.stringify(customization && { ...customization, heightCm: undefined })
  const [generation, setGeneration] = useState(0)

  useEffect(() => {
    const target = canvas.current
    if (!target) return
    const controller = new AbortController()
    const { signal } = controller
    setReady(false)
    const stop = (event: Event) => {
      event.preventDefault()
      controller.abort()
      setScene(null)
      setReady(false)
    }
    target.addEventListener('webglcontextlost', stop, { signal })
    const restore = () => setGeneration(value => value + 1)
    target.addEventListener('webglcontextrestored', restore)
    import('./hero-scene').then(({ showHero, previewInput }) => {
      if (!signal.aborted) setScene({ ...showHero(target, signal, undefined, controls), input: previewInput })
    }).catch(() => { if (!signal.aborted) setReady(false) })
    return () => {
      target.removeEventListener('webglcontextrestored', restore)
      controller.abort()
    }
  }, [generation, controls])

  useEffect(() => {
    if (!scene) return
    const request = new AbortController()
    const model = scene.input(classId, species, selection.split(','), customization)
    if (appearance) model.appearance = appearance
    scene.select(model, request.signal).then(() => {
      if (!request.signal.aborted) setReady(true)
    }).catch(() => { if (!request.signal.aborted) setReady(false) })
    return () => request.abort()
  }, [classId, species, selection, shape, scene, appearance])

  return <div className="hero-preview">
    {!ready && <div className="hero-preview-portrait" role="img" aria-label={description}>
      {customization ? <AppearanceMiniature speciesId={species} customization={customization} />
        : <SpeciesEmblem speciesId={emblem} label={description} />}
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
    {ready && (controls ? <div className="hero-preview-controls" role="group" aria-label="Поворот модели">
      <button type="button" aria-label="Повернуть влево" onClick={() => setAngle(current => (current + 330) % 360)}><RotateCcw size={17} /></button>
      Поворот
      <button type="button" aria-label="Повернуть вправо" onClick={() => setAngle(current => (current + 30) % 360)}><RotateCw size={17} /></button>
    </div> : <Rotate3D className="hero-preview-turn" aria-hidden="true" size={20} />)}
  </div>
}
