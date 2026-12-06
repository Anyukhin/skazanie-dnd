import {
  DEFAULT_BOARD_PALETTE, PROP_ATLAS_MANIFEST, TILE_CELLS, drawMapDecorations,
  drawTerrainTile, resolvePropAssetId, terrainKeysFor, visiblePropsOnBoard, visibleTiles, withStyleAssets,
} from '../src/board-render.ts'
import { validateGraphicsStylePack } from '../src/board3d-style.ts'
import { DETAIL_ASSET_ROOT, DETAIL_PROP_ATLAS_MANIFEST } from '../src/detail-props.ts'
import { loadPropModelCatalog, LEGACY_CATALOG_REVISION, propModelFor } from '../src/prop-model-catalog.ts'
import { decodeTacticalMap } from '../src/tactical-map-client.ts'

const CELL_SIZE = 28
const assets = new Map()
const modelAtlases = new Map()
const styleAtlases = new Map()

async function request(path, init) {
  const response = await fetch(path, init)
  if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`)
  return response
}

async function json(path) {
  return (await request(path)).json()
}

function texture(path) {
  if (!assets.has(path)) {
    const image = new Image()
    image.src = path
    assets.set(path, image.decode().then(() => ({ image, width: image.naturalWidth, height: image.naturalHeight })))
  }
  return assets.get(path)
}

async function stampAtlas(path, root) {
  const { frames, image } = await json(path)
  return { frames, texture: await texture(root + image), key: path }
}

function modelAtlas(revision) {
  if (!modelAtlases.has(revision)) {
    modelAtlases.set(revision, loadPropModelCatalog(revision).then(async (catalog) => {
      if (!catalog?.atlas) throw new Error(`Недоступен 2D-атлас окружения ${revision}`)
      return { catalog, texture: await texture(catalog.atlas.image), key: catalog.atlas.key }
    }))
  }
  return modelAtlases.get(revision)
}

function styleAtlas(stage, baseCatalog) {
  const key = `${stage}:${baseCatalog.revision}`
  if (!styleAtlases.has(key)) {
    styleAtlases.set(key, (async () => {
      const pathForStage = (path) => stage === 'before' ? path.replace('/assets/', '/assets-before/') : path
      const manifest = await json(pathForStage('/assets/styles/stylized/manifest.json'))
      const pack = validateGraphicsStylePack(manifest)
      if (!pack.atlas) throw new Error(`В пакете ${pack.revision} нет 2D-атласа`)
      const catalog = withStyleAssets(baseCatalog, pack, Object.keys(pack.props))
      const urls = new Set(catalog.models.map((entry) => entry.preview?.image).filter(Boolean))
      const [atlasTexture, previews] = await Promise.all([
        texture(pathForStage(pack.atlas.image)),
        Promise.all(Array.from(urls, async (url) => [url, await texture(pathForStage(url))])),
      ])
      return { catalog, texture: atlasTexture, key: pack.atlas.key, previewTextures: new Map(previews), revision: pack.revision }
    })())
  }
  return styleAtlases.get(key)
}

async function loadTerrain(manifest, map, root) {
  const keys = terrainKeysFor(map)
  const terrain = { cellsPerTile: manifest.cellsPerTile, key: manifest.version }
  await Promise.all(Object.entries(keys).map(async ([slot, names]) => {
    const entries = names.filter((name) => manifest[slot][name])
    terrain[slot] = new Map(await Promise.all(entries.map(async (name) => [name, await texture(root + manifest[slot][name])])))
  }))
  return terrain
}

function draw(scene) {
  const { map, cellSize } = scene
  const board = new OffscreenCanvas(map.width * cellSize, map.height * cellSize)
  const context = board.getContext('2d')
  const tileSize = TILE_CELLS * cellSize
  const surface = new OffscreenCanvas(tileSize, tileSize)
  const tileContext = surface.getContext('2d')
  for (const tile of visibleTiles(map, { x: 0, y: 0, width: map.width, height: map.height }, 0)) {
    tileContext.clearRect(0, 0, tileSize, tileSize)
    drawTerrainTile(tileContext, scene, tile)
    context.drawImage(surface, tile.tileX * tileSize, tile.tileY * tileSize)
  }
  drawMapDecorations(context, scene)
  return board
}

async function render() {
  const [{ jobs, style, terrainOnly }, terrainManifest, beforeTerrain, afterProps, afterDetail] = await Promise.all([
    json('./jobs'),
    json('/assets/maps/terrain/terrain-tiles.json'),
    json('/assets-before/maps/terrain/terrain-tiles.json'),
    stampAtlas(PROP_ATLAS_MANIFEST, '/assets/'),
    stampAtlas(DETAIL_PROP_ATLAS_MANIFEST, DETAIL_ASSET_ROOT),
  ])
  const [beforeProps, beforeDetail] = terrainOnly ? [afterProps, afterDetail] : await Promise.all([
    stampAtlas(PROP_ATLAS_MANIFEST.replace('/assets/', '/assets-before/'), '/assets-before/'),
    stampAtlas(DETAIL_PROP_ATLAS_MANIFEST.replace('/assets/', '/assets-before/'), DETAIL_ASSET_ROOT.replace('/assets/', '/assets-before/')),
  ])
  const records = []
  for (const { name, stage, raw, png } of jobs) {
    const map = decodeTacticalMap(raw)
    if (!map || map.props.length !== raw.props.length) throw new Error(`${name}: клиент потерял карту или предметы при декодировании`)
    // Раскрываем только существующие клетки в демонстрационной копии. Это
    // одинаково снимает туман и включает штатную отрисовку его реквизита.
    map.layers.revealed.set(map.layers.present)
    const [terrain, modelPropAtlas] = await Promise.all([
      loadTerrain(stage === 'before' ? beforeTerrain : terrainManifest, map, stage === 'before' ? '/assets-before/' : '/assets/'),
      modelAtlas(map.catalogRevision || LEGACY_CATALOG_REVISION),
    ])
    const [propAtlas, detailAtlas] = stage === 'before' ? [beforeProps, beforeDetail] : [afterProps, afterDetail]
    const styleModelPropAtlas = style === 'stylized' ? await styleAtlas(terrainOnly ? 'after' : stage, modelPropAtlas.catalog) : null
    const board = draw({ map, palette: DEFAULT_BOARD_PALETTE, cellSize: CELL_SIZE, terrain, propAtlas, detailAtlas, modelPropAtlas, styleModelPropAtlas })
    const formats = png ? ['webp', 'png'] : ['webp']
    for (const format of formats) {
      const body = await board.convertToBlob({ type: `image/${format}`, quality: 0.94 })
      if (body.type !== `image/${format}`) throw new Error(`${name}: браузер вернул ${body.type}`)
      await request(`./frame/${name}.${format}`, { method: 'POST', body })
    }
    const visible = new Set(visiblePropsOnBoard(map).map((prop) => prop.id))
    const props = new Set(map.props.map((prop) => prop.id))
    const missingMounts = map.props.filter((prop) => prop.mount?.kind === 'surface' && !props.has(prop.mount.propId))
      .map((prop) => ({ id: prop.id, assetId: prop.assetId, support: prop.mount.propId }))
    const storyMarkers = map.props.filter((prop) => ['broken_obelisk', 'reliquary'].includes(prop.assetId)).map((prop) => {
      const assetId = resolvePropAssetId(prop.assetId)
      const styled = propModelFor(styleModelPropAtlas?.catalog, assetId, prop.id)
      const styleEntry = styled?.source === 'style' ? styled : null
      const entry = styleEntry ?? propModelFor(modelPropAtlas.catalog, assetId, prop.id)
      const source = entry?.preview ? (styleEntry ? 'style-atlas' : 'model-atlas')
        : propAtlas.frames[prop.assetId] ? 'prop-atlas' : detailAtlas.frames[prop.assetId] ? 'detail-atlas' : 'vector'
      return { assetId: prop.assetId, visible: visible.has(prop.id), x: prop.x, y: prop.y, source, model: entry?.key, image: entry?.preview?.image }
    })
    records.push({ name, width: board.width, height: board.height, cellSize: CELL_SIZE, props: map.props.length, visibleProps: visible.size, missingMounts,
      floorTextures: [...terrain.floors.keys()], surfaceTextures: [...terrain.surfaces.keys()], wallTextures: [...terrain.walls.keys()],
      catalogRevision: map.catalogRevision, style, styleRevision: styleModelPropAtlas?.revision, storyMarkers })
  }
  await request('./done', { method: 'POST', body: JSON.stringify({ records }) })
}

render().catch(async (error) => {
  document.body.textContent = error.stack
  await request('./done', { method: 'POST', body: JSON.stringify({ error: error.stack }) })
})
