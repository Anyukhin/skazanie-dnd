import type { HeroAppearanceV1 } from '../types'

export type Portrait = { classId: string; speciesId: string; customization: HeroAppearanceV1; feature?: 'hair' | 'beard' }
type Capture = (portrait: Portrait) => Promise<string | undefined>

export async function openStudio(signal: AbortSignal, size = 384): Promise<Capture> {
  const { previewInput, showHero } = await import('./hero-scene')
  const canvas = document.createElement('canvas')
  const scene = showHero(canvas, signal, size)
  return ({ classId, speciesId, customization, feature }) =>
    scene.select(previewInput(classId, speciesId, [], customization), signal, feature)
}

// Все подписчики одного ключа делят один кадр. Для HUD оставляем только PNG,
// редактор удерживает единственную сцену и её шейдеры между нажатиями.
export function portraitCache(open = openStudio, capacity = 24, beforeFrame?: () => Promise<void>) {
  type Listener = { ready: (url: string) => void; failed?: () => void }
  const pictures = new Map<string, string>()
  const jobs = new Map<string, { portrait: Portrait; listeners: Set<Listener> }>()
  let running = false
  let owners = 0
  let controller: AbortController | undefined
  let capture: Capture | undefined

  function close() {
    controller?.abort()
    controller = undefined
    capture = undefined
  }

  async function drain() {
    running = true
    try {
      controller ??= new AbortController()
      capture ??= await open(controller.signal)
      for (const [key, job] of jobs) {
        try {
          if (!job.listeners.size) continue
          if (beforeFrame) {
            await beforeFrame()
            if (!job.listeners.size) continue
          }
          const url = await capture(job.portrait)
          if (!url || url === 'data:,') throw new Error('Пустой кадр')
          if (pictures.size >= capacity) pictures.delete(pictures.keys().next().value!)
          pictures.set(key, url)
          for (const listener of job.listeners) listener.ready(url)
        } catch {
          for (const listener of job.listeners) listener.failed?.()
        } finally { jobs.delete(key) }
      }
    } catch {
      // WebGL или модуль редактора недоступен.
      close()
      for (const job of jobs.values()) for (const listener of job.listeners) listener.failed?.()
      jobs.clear()
    } finally {
      running = false
      if (!owners) close()
    }
  }

  return {
    retain() {
      owners++
      return () => {
        owners--
        if (!owners && !running) close()
      }
    },
    get: (key: string) => pictures.get(key),
    subscribe(key: string, portrait: Portrait, ready: (url: string) => void, failed?: () => void) {
      const cached = pictures.get(key)
      if (cached) {
        ready(cached)
        return
      }
      const job = jobs.get(key) ?? { portrait, listeners: new Set<Listener>() }
      jobs.set(key, job)
      const listener = { ready, failed }
      job.listeners.add(listener)
      if (!running) void drain()
      return () => { job.listeners.delete(listener) }
    },
  }
}
