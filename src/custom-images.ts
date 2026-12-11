// Свои картинки игрока (этап В5 плана docs/vision-plan.md): портрет героя и
// картинка вещи. Сервер решает всё сам — формат по байтам, размеры, права —
// и хранит файл по хешу; здесь только подготовка файла в браузере и запрос.
//
// Подготовка: файл расшифровывается браузером (не картинка — отказ сразу),
// слишком мелкий отклоняется, слишком крупный (больше 2048 px по стороне или
// 2 МБ), JPEG и форматы вне PNG/WebP перерисовываются холстом в WebP. Холст
// учитывает поворот снимка по EXIF и сам EXIF не переносит.
import { memoryTransportRequestInit } from './ai-client'
import type { GameState } from './types'

export const CUSTOM_IMAGE_MAX_BYTES = 2 * 1024 * 1024
export const CUSTOM_IMAGE_MIN_SIDE = 64
export const CUSTOM_IMAGE_MAX_SIDE = 2048
// JPEG всегда перерисовывается: сервер вырезает EXIF, а с ним и поворот
// снимка, — холст же применяет поворот при расшифровке.
const DIRECT_TYPES = new Set(['image/png', 'image/webp'])

export type CustomImageTarget =
  | { kind: 'hero'; heroId: string }
  | { kind: 'item'; heroId: string; itemId: string }

export type PreparedCustomImage = { blob: Blob; previewUrl: string; width: number; height: number }

export type CustomImageResult = {
  state: GameState
  version?: number
  image: { url: string; width: number; height: number; mime: string } | null
}

/** Адрес своей картинки кампании: `/api/campaigns/<код>/custom-images/<sha256>`. */
export function isCustomImageUrl(value: unknown): boolean {
  return /^\/api\/campaigns\/[^/?#]+\/custom-images\/[0-9a-f]{64}$/u.test(String(value ?? ''))
}

async function encode(canvas: HTMLCanvasElement, quality: number): Promise<Blob | null> {
  return await new Promise((resolve) => canvas.toBlob(resolve, 'image/webp', quality))
}

/** Проверить и при нужде уменьшить файл до отправки. Ошибка — текст для игрока. */
export async function prepareCustomImage(file: File): Promise<PreparedCustomImage> {
  let bitmap: ImageBitmap
  try {
    bitmap = await createImageBitmap(file)
  } catch {
    throw new Error('Файл не похож на картинку: подходят PNG, JPEG и WebP.')
  }
  try {
    const { width, height } = bitmap
    if (width < CUSTOM_IMAGE_MIN_SIDE || height < CUSTOM_IMAGE_MIN_SIDE) {
      throw new Error(`Картинка ${width}×${height}: нужно не меньше ${CUSTOM_IMAGE_MIN_SIDE}×${CUSTOM_IMAGE_MIN_SIDE} пикселей.`)
    }
    const fits = width <= CUSTOM_IMAGE_MAX_SIDE && height <= CUSTOM_IMAGE_MAX_SIDE
    if (fits && file.size <= CUSTOM_IMAGE_MAX_BYTES && DIRECT_TYPES.has(file.type)) {
      return { blob: file, previewUrl: URL.createObjectURL(file), width, height }
    }
    const scale = Math.min(1, CUSTOM_IMAGE_MAX_SIDE / Math.max(width, height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(CUSTOM_IMAGE_MIN_SIDE, Math.round(width * scale))
    canvas.height = Math.max(CUSTOM_IMAGE_MIN_SIDE, Math.round(height * scale))
    const context = canvas.getContext('2d')
    if (!context) throw new Error('Браузер не смог подготовить картинку. Выберите файл поменьше.')
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    for (const quality of [0.9, 0.8, 0.65, 0.5]) {
      const blob = await encode(canvas, quality)
      if (blob && blob.size <= CUSTOM_IMAGE_MAX_BYTES && blob.type === 'image/webp') {
        return { blob, previewUrl: URL.createObjectURL(blob), width: canvas.width, height: canvas.height }
      }
    }
    throw new Error('Не удалось ужать картинку до 2 МБ. Выберите файл поменьше.')
  } finally {
    bitmap.close()
  }
}

function targetQuery(target: CustomImageTarget): string {
  const params = new URLSearchParams({ target: target.kind, hero_id: target.heroId })
  if (target.kind === 'item') params.set('item_id', target.itemId)
  return params.toString()
}

export function customImageKey(): string {
  // В локальной сети без HTTPS доступен getRandomValues, но не randomUUID.
  return `custom-image:${crypto.randomUUID?.() ?? crypto.getRandomValues(new Uint32Array(4)).join('-')}`
}

async function send(campaignId: string, target: CustomImageTarget, method: 'POST' | 'DELETE', key: string, body?: Blob): Promise<CustomImageResult> {
  const response = await fetch(`/api/campaigns/${encodeURIComponent(campaignId)}/custom-images?${targetQuery(target)}`, memoryTransportRequestInit({
    method,
    headers: { 'X-Idempotency-Key': key, ...(body ? { 'Content-Type': body.type || 'application/octet-stream' } : {}) },
    ...(body ? { body } : {}),
  }))
  const parsed = await response.json().catch(() => null) as (Partial<CustomImageResult> & { error?: string }) | null
  if (!response.ok || !parsed?.state) throw new Error(parsed?.error || 'Сервер не принял картинку')
  return { state: parsed.state, version: parsed.version, image: parsed.image ?? null }
}

/** Поставить свою картинку герою или вещи. */
export function uploadCustomImage(campaignId: string, target: CustomImageTarget, blob: Blob, key: string): Promise<CustomImageResult> {
  return send(campaignId, target, 'POST', key, blob)
}

/** «Вернуть прежнюю»: снять свою картинку. */
export function resetCustomImage(campaignId: string, target: CustomImageTarget, key: string): Promise<CustomImageResult> {
  return send(campaignId, target, 'DELETE', key)
}
