import { useEffect, useState, type CSSProperties, type ReactNode } from 'react'
import { HeroFaceInitials, hasHeroPortrait, heroFaceMode, heroFaceStyle } from './app-shared'
import { ancestryOf, validAppearance } from './character-creation/appearance'
import { AppearanceMiniature } from './character-creation/AppearanceMiniature'
import type { HeroAppearanceV1, Player } from './types'

type Portrait = { classId: string; speciesId: string; customization: HeroAppearanceV1 }
type Capture = (portrait: Portrait) => Promise<string | undefined>

async function openStudio(signal: AbortSignal): Promise<Capture> {
  const { previewInput, showHero } = await import('./character-creation/hero-scene')
  const canvas = document.createElement('canvas')
  // Three пишет ошибку в консоль при недоступном WebGL. Проверяем тот же
  // холст с параметрами редактора, повторный getContext вернёт этот контекст.
  if (!canvas.getContext('webgl2', { alpha: true, antialias: true })) throw new Error('WebGL недоступен')
  const scene = showHero(canvas, signal, 384)
  return ({ classId, speciesId, customization }) =>
    scene.select(previewInput(classId, speciesId, [], customization), signal)
}

// Медальон, отряд и инициатива делят один кадр. Пока есть работа, используем
// один холст последовательно, а после последнего кадра оставляем только PNG.
export function portraitCache(open = openStudio) {
  const pictures = new Map<string, string>()
  const jobs = new Map<string, { portrait: Portrait; listeners: Set<(url: string) => void> }>()
  let running = false

  async function drain() {
    running = true
    const controller = new AbortController()
    try {
      const capture = await open(controller.signal)
      for (const [key, job] of jobs) {
        try {
          if (!job.listeners.size) continue
          const url = await capture(job.portrait)
          if (!url || url === 'data:,') continue
          if (pictures.size >= 24) pictures.delete(pictures.keys().next().value!)
          pictures.set(key, url)
          for (const receive of job.listeners) receive(url)
        } catch {
          // Отказ одной модели не мешает остальным. На её месте остаётся SVG.
        } finally { jobs.delete(key) }
      }
    } catch {
      // WebGL или модуль редактора недоступен.
      jobs.clear()
    } finally {
      controller.abort()
      running = false
    }
  }

  return {
    get: (key: string) => pictures.get(key),
    subscribe(key: string, portrait: Portrait, receive: (url: string) => void) {
      const cached = pictures.get(key)
      if (cached) {
        receive(cached)
        return
      }
      const job = jobs.get(key) ?? { portrait, listeners: new Set<(url: string) => void>() }
      jobs.set(key, job)
      job.listeners.add(receive)
      if (!running) void drain()
      return () => { job.listeners.delete(receive) }
    },
  }
}

const cache = portraitCache()

function PortraitImage({ id, portrait }: { id: string; portrait: Portrait }) {
  const [url, setUrl] = useState(() => cache.get(id))
  useEffect(() => cache.subscribe(id, portrait, setUrl), [id])
  return url ? <img src={url} alt="" /> : <AppearanceMiniature {...portrait} />
}

type Props = { player: Player | undefined; className: string; style?: CSSProperties; children?: ReactNode; as?: 'span' | 'div' }

export function GameHeroPortrait({ player, className, style, children, as: Frame = 'span' }: Props) {
  const customization = player?.appearanceV1
  const source = player?.portrait?.trim()
  if (!player || player.portraitCustom || (source && source !== '/assets/party-portraits.png') || !validAppearance(customization)) {
    return <Frame className={className} data-face={heroFaceMode(player)} style={heroFaceStyle(player, style)}>
      {!hasHeroPortrait(player) && <HeroFaceInitials hero={player} />}{children}
    </Frame>
  }
  const speciesId = player.abilityGeneration?.speciesOptionId || ancestryOf(player.species || '')
  const portrait = { classId: player.characterClass ?? player.role, speciesId, customization }
  // Новый ключ сразу убирает предыдущего героя, даже до выполнения эффекта.
  const id = JSON.stringify(portrait)
  return <Frame className={className} data-face="appearance" style={style}>
    <PortraitImage key={id} id={id} portrait={portrait} />{children}
  </Frame>
}
