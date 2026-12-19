import { useEffect, useState } from 'react'
import type { HeroAppearanceV1 } from '../types'
import { openStudio, portraitCache } from './portrait-cache'

type Props = { feature: 'hair' | 'beard'; classId: string; speciesId: string; look: HeroAppearanceV1 }

const cache = portraitCache(signal => openStudio(signal, 192), 56,
  () => new Promise(resolve => requestAnimationFrame(() => resolve())))

export function styleKey({ feature, classId, speciesId, look }: Props) {
  // Рост меняет масштаб всей фигуры. В кадре от макушки до подбородка он сокращается.
  return JSON.stringify([feature, classId, speciesId, look.face, look.build, look.skinTone,
    look.eyeColor, look.hairColor, look.hair, look.beard])
}

export function StylePreview(props: Props) {
  const { classId, speciesId, look, feature } = props
  const id = styleKey(props)
  const [frame, setFrame] = useState<{ id: string; url?: string }>()
  useEffect(cache.retain, [])
  useEffect(() => cache.subscribe(id, { classId, speciesId, customization: look, feature },
    url => setFrame({ id, url }), () => setFrame({ id })), [id])
  const url = frame?.id === id ? frame.url : cache.get(id)
  const state = url ? 'ready' : frame?.id === id ? 'error' : 'loading'
  return <span aria-hidden="true" className="style-preview" data-state={state}>
    {url && <img alt="" src={url} />}
  </span>
}
