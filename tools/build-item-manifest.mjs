#!/usr/bin/env node
// Собирает явный список статичных рисунков предметов из public/.
//
// Vite не обходит public/assets через import.meta.glob, поэтому клиент не
// должен угадывать URL и ловить 404. Соглашение имён:
//   type-<Item.type>.png                 — запасной рисунок вида;
//   item-<normalized catalog/id>.png     — рисунок конкретного предмета.
//
// Запуск: pnpm items:manifest
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'

const ITEM_DIR = new URL('../public/assets/items/', import.meta.url)
const MANIFEST = new URL('../src/item-images.ts', import.meta.url)
// Для компонентов без отдельного изображения используем уже выпущенный
// предмет или значок заклинания. Свой рисунок предмета всегда приоритетнее.
const MATERIAL_ART = Object.freeze({
  'srd-5-2-1-material-familiar-incense': '/assets/items/starter-2014/incense.png',
  'srd-5-2-1-material-platinum-ring-50gp': '/assets/ui/action-icons/warding-bond.png',
  'srd-5-2-1-material-magic-mouth-10gp': '/assets/ui/action-icons/magic-mouth.png',
  'srd-5-2-1-material-ivory-statuette-1500gp': '/assets/ui/action-icons/contingency.png',
})
const STARTER_PRESENTATIONS = new URL('../data/starter-item-presentation.json', import.meta.url)

function starterPresentationItems() {
  return JSON.parse(readFileSync(STARTER_PRESENTATIONS, 'utf8')).items
}

function namedStarterPresentation(item, entries) {
  const name = String(item?.name ?? '').trim()
  return Object.hasOwn(entries, name) ? entries[name] : null
}

export function starterItemPresentationFor(item, entries = starterPresentationItems()) {
  if (item?.catalog_id || item?.catalogId) return null
  return namedStarterPresentation(item, entries)
}

export function legacyStarterItemPresentationFor(item, entries = starterPresentationItems()) {
  const runtime = String(item?.image ?? '').trim()
  if (!runtime) return null
  const presentation = namedStarterPresentation(item, entries)
  const legacyImages = Array.isArray(presentation?.legacy_images) ? presentation.legacy_images : []
  return legacyImages.includes(runtime) ? presentation : null
}

export const ITEM_TYPES = Object.freeze([
  'weapon',
  'armor',
  'consumable',
  'tool',
  'quest',
  'treasure',
  'document',
  'other',
])

export function normalizeItemIdentifier(value) {
  return String(value ?? '')
    .trim()
    .toLocaleLowerCase('en')
    .replace(/[^a-z0-9]+/gu, '-')
    .replace(/^-+|-+$/gu, '')
}

export function itemAssetsOnDisk() {
  const stems = readdirSync(ITEM_DIR)
    .filter((name) => name.endsWith('.png'))
    .map((name) => name.slice(0, -'.png'.length))
    .sort()
  return {
    itemIds: stems.filter((stem) => stem.startsWith('item-') && stem !== 'item-atlas'),
    typeIds: Object.fromEntries(ITEM_TYPES.flatMap((type) => (
      stems.includes(`type-${type}`) ? [[type, `type-${type}`]] : []
    ))),
  }
}

export function resolveItemImagePath(item, manifest = itemAssetsOnDisk(), entries = starterPresentationItems()) {
  if (item?.imageCustom && String(item?.image ?? '').trim()) return String(item.image).trim()
  const legacyStarter = legacyStarterItemPresentationFor(item, entries)
  if (legacyStarter?.image) return legacyStarter.image
  const runtime = String(item?.image ?? '').trim()
  if (runtime) return runtime
  const available = new Set(manifest.itemIds)
  if (!item?.catalog_id && (item?.capabilities?.use?.kind === 'goodberry' || item?.source_spell_id === 'goodberry')
    && available.has('item-goodberry')) return '/assets/items/item-goodberry.png'
  for (const value of [item?.id, item?.stock_id, item?.catalog_id]) {
    const normalized = normalizeItemIdentifier(value)
    if (normalized && available.has(`item-${normalized}`)) {
      return `/assets/items/item-${normalized}.png`
    }
  }
  for (const value of [item?.catalog_id, item?.stock_id, item?.id]) {
    const key = normalizeItemIdentifier(value)
    if (Object.hasOwn(MATERIAL_ART, key)) return MATERIAL_ART[key]
  }
  const starter = starterItemPresentationFor(item, entries)
  if (starter?.image) return starter.image
  const typeId = manifest.typeIds[String(item?.type ?? '')]
  return typeId ? `/assets/items/${typeId}.png` : null
}

export function manifestSource({ itemIds, typeIds }) {
  const typeRows = ITEM_TYPES.flatMap((type) => (
    typeIds[type] ? [`  ${type}: '${typeIds[type]}',`] : []
  ))
  return `// Собран автоматически: pnpm items:manifest. Руками не править.
// Конкретный предмет выбирается по id/catalog_id, затем используется рисунок
// его вида. Файлы лежат в public/assets/items/<asset-id>.png.
import starterPresentation from '../data/starter-item-presentation.json'

const MATERIAL_ART: Readonly<Record<string, string>> = ${JSON.stringify(MATERIAL_ART, null, 2)}

export const ITEM_IMAGE_IDS: ReadonlySet<string> = new Set([
${itemIds.map((id) => `  '${id}',`).join('\n')}
])

export const ITEM_TYPE_IMAGE_IDS = Object.freeze({
${typeRows.join('\n')}
}) satisfies Readonly<Partial<Record<'weapon' | 'armor' | 'consumable' | 'tool' | 'quest' | 'treasure' | 'document' | 'other', string>>>

export type ItemImageInput = {
  name?: string
  id?: string
  stock_id?: string
  catalog_id?: string
  type?: string
  image?: string
  imagePosition?: string
  /** Картинку загрузил игрок или ведущий (этап В5): она важнее любой заготовки. */
  imageCustom?: boolean
  source_spell_id?: string
  capabilities?: { use?: { kind: string } | null }
}

type StarterPresentation = { description: string; image: string; imagePosition?: string; legacy_images?: string[] }

function namedStarterPresentation(item: ItemImageInput, entries: Record<string, StarterPresentation>) {
  const name = String(item.name ?? '').trim()
  return Object.hasOwn(entries, name) ? entries[name] : null
}

export function starterItemPresentationFor(item: ItemImageInput): StarterPresentation | null {
  if (item.catalog_id) return null
  const entries = starterPresentation.items as Record<string, StarterPresentation>
  return namedStarterPresentation(item, entries)
}

export function legacyStarterItemPresentationFor(item: ItemImageInput): StarterPresentation | null {
  const runtime = String(item.image ?? '').trim()
  if (!runtime) return null
  const entries = starterPresentation.items as Record<string, StarterPresentation>
  const presentation = namedStarterPresentation(item, entries)
  const legacyImages = Array.isArray(presentation?.legacy_images) ? presentation.legacy_images : []
  return legacyImages.includes(runtime) ? presentation : null
}

const normalizeItemIdentifier = (value?: string) => String(value ?? '')
  .trim()
  .toLocaleLowerCase('en')
  .replace(/[^a-z0-9]+/gu, '-')
  .replace(/^-+|-+$/gu, '')

export function itemImageFor(item: ItemImageInput): string | null {
  if (item.imageCustom && String(item.image ?? '').trim()) return String(item.image).trim()
  const legacyStarter = legacyStarterItemPresentationFor(item)
  if (legacyStarter?.image) return legacyStarter.image
  const runtime = String(item.image ?? '').trim()
  if (runtime) return runtime
  if (!item.catalog_id && (item.capabilities?.use?.kind === 'goodberry' || item.source_spell_id === 'goodberry')
    && ITEM_IMAGE_IDS.has('item-goodberry')) return '/assets/items/item-goodberry.png'
  for (const value of [item.id, item.stock_id, item.catalog_id]) {
    const normalized = normalizeItemIdentifier(value)
    const imageId = normalized ? \`item-\${normalized}\` : ''
    if (imageId && ITEM_IMAGE_IDS.has(imageId)) return \`/assets/items/\${imageId}.png\`
  }
  for (const value of [item.catalog_id, item.stock_id, item.id]) {
    const key = normalizeItemIdentifier(value)
    if (Object.hasOwn(MATERIAL_ART, key)) return MATERIAL_ART[key]
  }
  const starter = starterItemPresentationFor(item)
  if (starter?.image) return starter.image
  const typeId = ITEM_TYPE_IMAGE_IDS[item.type as keyof typeof ITEM_TYPE_IMAGE_IDS]
  return typeId ? \`/assets/items/\${typeId}.png\` : null
}
`
}

export function manifestIsCurrent() {
  const expected = manifestSource(itemAssetsOnDisk())
  let actual = ''
  try { actual = readFileSync(MANIFEST, 'utf8') } catch { return false }
  return actual.replace(/\r\n/gu, '\n') === expected
}

if (import.meta.url === `file://${process.argv[1]?.replace(/\\/gu, '/')}` || process.argv[1]?.endsWith('build-item-manifest.mjs')) {
  const assets = itemAssetsOnDisk()
  writeFileSync(MANIFEST, manifestSource(assets), 'utf8')
  console.log(JSON.stringify({
    ok: true,
    items: assets.itemIds.length,
    types: Object.keys(assets.typeIds).length,
    manifest: 'src/item-images.ts',
  }, null, 2))
}
