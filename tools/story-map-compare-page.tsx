/**
 * Страница стенда «образец | до | после» (`tools/story-map-compare.mjs`).
 *
 * Модули клиента берутся из корня дерева, которое отдаёт Vite (`/src/...`),
 * поэтому один и тот же стенд снимает «до» прежним клиентом и «после» новым.
 * 2D: штатные `drawTerrainTile` и `drawMapDecorations` по всем тайлам карты,
 * как у доски, с раскрытым туманом; кадр уходит POST-запросом.
 * 3D: штатный `TacticalBoard3D` с той же картой; кадр снимает CDP.
 */
import { createElement as h, useEffect, useMemo, useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  DEFAULT_BOARD_PALETTE, PROP_ATLAS_MANIFEST, TILE_CELLS, boardPaletteFrom, drawMapDecorations,
  drawTerrainTile, terrainKeysFor, visibleTiles, withStyleAssets,
} from '/src/board-render.ts'
import { validateGraphicsStylePack } from '/src/board3d-style.ts'
import { DETAIL_ASSET_ROOT, DETAIL_PROP_ATLAS_MANIFEST } from '/src/detail-props.ts'
import { loadPropModelCatalog, LEGACY_CATALOG_REVISION } from '/src/prop-model-catalog.ts'
import { cellAt, decodeTacticalMap } from '/src/tactical-map-client.ts'
import { resolveSceneTheme } from '/src/scene-art.ts'
import { boardVisualTheme } from '/src/dungeon-map-parts.tsx'
import TacticalBoard3D from '/src/TacticalBoard3D.tsx'
import '/src/styles.css'
import '/src/board3d.css'

type Job = { name: string; raw: Record<string, unknown>; center: { x: number; y: number }; theme: string }
type StandState = { phase: string; error?: string; info?: Record<string, unknown>; closeUp?: () => void }

const params = new URLSearchParams(location.search)
const view = params.get('view') === '3d' ? '3d' : '2d'
const jobName = params.get('job') ?? ''
const stand: StandState = { phase: 'loading' }
Object.assign(window, { __stand: stand })

async function json(path: string) {
  const response = await fetch(path)
  if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`)
  return response.json()
}

function decode(job: Job) {
  const map = decodeTacticalMap(job.raw)
  if (!map) throw new Error(`${job.name}: клиент не разобрал карту`)
  // Туман раскрыт на существующих клетках: так видна вся карта и её реквизит.
  map.layers.revealed.set(map.layers.present)
  return map
}

const themeClasses = new Map<string, string>()
/**
 * Класс темы, как его выводит игра: по теме карты, а у незнакомой темы
 * («ruins») — по покрытиям клеток сцены (`resolveSceneTheme`).
 */
function themeClass(job: Job) {
  if (!themeClasses.has(job.name)) {
    const map = decodeTacticalMap(job.raw)
    const cells: Array<{ material: string }> = []
    if (map) for (let y = 0; y < map.height; y += 1) for (let x = 0; x < map.width; x += 1) {
      const cell = cellAt(map, x, y)
      if (cell) cells.push({ material: cell.material })
    }
    const scene = { map: { theme: job.theme }, theme: job.theme, location: '', title: '', cells, scene_kind: '' }
    themeClasses.set(job.name, boardVisualTheme(resolveSceneTheme({ scene } as never)))
  }
  return themeClasses.get(job.name)!
}

// ---------------------------------------------------------------- 2D

const textures = new Map<string, Promise<{ image: HTMLImageElement; width: number; height: number }>>()
function texture(path: string) {
  if (!textures.has(path)) {
    const image = new Image()
    image.src = path
    textures.set(path, image.decode().then(() => ({ image, width: image.naturalWidth, height: image.naturalHeight })))
  }
  return textures.get(path)!
}

async function stampAtlas(path: string, root: string) {
  const { frames, image } = await json(path)
  return { frames, texture: await texture(root + image), key: path }
}

async function styleAtlas(baseCatalog: never) {
  const pack = validateGraphicsStylePack(await json('/assets/styles/stylized/manifest.json'))
  if (!pack?.atlas) return null
  const catalog = withStyleAssets(baseCatalog, pack, Object.keys(pack.props))
  const urls = new Set(catalog.models.map((entry: { preview?: { image?: string } }) => entry.preview?.image).filter(Boolean) as string[])
  const [atlasTexture, previews] = await Promise.all([
    texture(pack.atlas.image),
    Promise.all(Array.from(urls, async (url) => [url, await texture(url)] as const)),
  ])
  return { catalog, texture: atlasTexture, key: pack.atlas.key, previewTextures: new Map(previews), revision: pack.revision }
}

async function loadTerrain(manifest: Record<string, never> & { cellsPerTile: number; version: string }, map: never) {
  const keys = terrainKeysFor(map) as Record<string, string[]>
  const terrain: Record<string, unknown> = { cellsPerTile: manifest.cellsPerTile, key: manifest.version }
  await Promise.all(Object.entries(keys).map(async ([slot, names]) => {
    const table = (manifest[slot] ?? {}) as Record<string, string>
    const entries = names.filter((name) => table[name])
    terrain[slot] = new Map(await Promise.all(entries.map(async (name) => [name, await texture('/assets/' + table[name])] as const)))
  }))
  return terrain
}

function paletteFor(job: Job) {
  const probe = document.createElement('div')
  probe.className = `map-stage ${themeClass(job)}`
  probe.style.cssText = 'position:absolute;width:1px;height:1px;left:-10px;top:-10px'
  document.body.append(probe)
  const css = getComputedStyle(probe)
  const palette = boardPaletteFrom((name: string) => css.getPropertyValue(name))
  probe.remove()
  return palette ?? DEFAULT_BOARD_PALETTE
}

function drawBoard(scene: Record<string, unknown> & { map: { width: number; height: number }; cellSize: number }) {
  const { map, cellSize } = scene
  const board = new OffscreenCanvas(map.width * cellSize, map.height * cellSize)
  const context = board.getContext('2d')!
  const tileSize = TILE_CELLS * cellSize
  const surface = new OffscreenCanvas(tileSize, tileSize)
  const tileContext = surface.getContext('2d')!
  for (const tile of visibleTiles(map as never, { x: 0, y: 0, width: map.width, height: map.height }, 0)) {
    tileContext.clearRect(0, 0, tileSize, tileSize)
    drawTerrainTile(tileContext as never, scene as never, tile)
    context.drawImage(surface, tile.tileX * tileSize, tile.tileY * tileSize)
  }
  drawMapDecorations(context as never, scene as never)
  return board
}

async function post(name: string, canvas: OffscreenCanvas) {
  const body = await canvas.convertToBlob({ type: 'image/png' })
  const response = await fetch(`/__stand/frame/${encodeURIComponent(name)}`, { method: 'POST', body, headers: { 'content-type': 'image/png' } })
  if (!response.ok) throw new Error(`Кадр ${name}: HTTP ${response.status}`)
}

async function render2D(job: Job) {
  const map = decode(job)
  const [terrainManifest, propAtlas, detailAtlas, modelCatalog] = await Promise.all([
    json('/assets/maps/terrain/terrain-tiles.json'),
    stampAtlas(PROP_ATLAS_MANIFEST, '/assets/'),
    stampAtlas(DETAIL_PROP_ATLAS_MANIFEST, DETAIL_ASSET_ROOT),
    loadPropModelCatalog(map.catalogRevision || LEGACY_CATALOG_REVISION),
  ])
  if (!modelCatalog?.atlas) throw new Error('Недоступен 2D-атлас окружения')
  const modelPropAtlas = { catalog: modelCatalog, texture: await texture(modelCatalog.atlas.image), key: modelCatalog.atlas.key }
  const [terrain, styleModelPropAtlas] = await Promise.all([loadTerrain(terrainManifest, map as never), styleAtlas(modelCatalog as never)])
  const palette = paletteFor(job)
  const base = { map, palette, terrain, propAtlas, detailAtlas, modelPropAtlas, styleModelPropAtlas }
  // Обычный масштаб: клетка 28 пикселей, карта целиком.
  await post(`${job.name}.png`, drawBoard({ ...base, cellSize: 28 }))
  // Крупный план сюжетного центра: клетка 64, окно 16×12 клеток.
  const close = 64
  const full = drawBoard({ ...base, cellSize: close })
  const width = Math.min(map.width, 16), height = Math.min(map.height, 12)
  const left = Math.max(0, Math.min(map.width - width, job.center.x + .5 - width / 2))
  const top = Math.max(0, Math.min(map.height - height, job.center.y + .5 - height / 2))
  const crop = new OffscreenCanvas(Math.round(width * close), Math.round(height * close))
  crop.getContext('2d')!.drawImage(full, left * close, top * close, width * close, height * close, 0, 0, crop.width, crop.height)
  await post(`${job.name}-close.png`, crop)
  stand.info = { width: map.width, height: map.height, props: map.props.length, styleRevision: styleModelPropAtlas?.revision ?? null }
  stand.phase = 'done'
}

// ---------------------------------------------------------------- 3D

function Board3D({ job }: { job: Job }) {
  const map = useMemo(() => decode(job), [job])
  const [focusRequest, setFocusRequest] = useState<{ x: number; y: number; nonce: number } | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    stand.closeUp = () => setFocusRequest({ x: job.center.x, y: job.center.y, nonce: Date.now() })
    stand.phase = 'mounted'
  }, [job])
  useEffect(() => { if (error) { stand.error = error; stand.phase = 'error' } }, [error])
  return h('div', { className: `map-stage ${themeClass(job)} story-stand-stage` },
    h(TacticalBoard3D as never, {
      map, columns: map.width, rows: map.height, irregular: true, ariaLabel: job.name, themeKey: themeClass(job),
      artUrl: null, cells: [], overlayCells: [], animationActors: [], campaignId: 'story-map-compare',
      viewResetKey: job.name, focusRequest, onUnavailable: setError, lighting: true,
    }))
}

async function render3D(job: Job) {
  const style = document.createElement('style')
  style.textContent = `html, body, #root { margin: 0; width: 100%; height: 100%; overflow: hidden; background: #111; }
    .story-stand-stage { position: fixed; inset: 0; display: block; }
    .story-stand-stage :is(.board3d-tools, .board3d-help, .board3d-skip, .board3d-fps, .board3d-quality-note) { visibility: hidden; }`
  document.head.append(style)
  createRoot(document.getElementById('root')!).render(h(Board3D, { job }))
}

async function main() {
  try {
    if (!jobName) throw new Error('Не указан job')
    const job: Job = await json(`/__stand/job/${encodeURIComponent(jobName)}`)
    if (view === '3d') await render3D(job)
    else await render2D(job)
  } catch (error) {
    stand.error = error instanceof Error ? error.stack ?? error.message : String(error)
    stand.phase = 'error'
  }
}

void main()
