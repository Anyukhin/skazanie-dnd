#!/usr/bin/env node
// @ts-check
/**
 * Лист предпросмотра заготовок комнат: каждая заготовка из
 * `data/room-prefabs-v1.json` — сетка в клетках с предметами из атласов карт
 * (поворот, след, утварь на опорах), разрезом растяжения и наружными стенами.
 * Только чтение: страница HTML для приёмки глазами, сервер не нужен.
 *
 *   node tools/room-prefab-preview.mjs                        # tmp/room-prefab-preview.html
 *   node tools/room-prefab-preview.mjs --role bedroom --out tmp/bedrooms.html
 *   node tools/room-prefab-preview.mjs --use tavern --cell 40
 *
 * Реестр ассетов — эталон `sk-scene-base` (`fixtures/asset-registry.json`),
 * тот же, по которому проверяет каталог сервер.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
const option = (name, fallback) => {
  const index = args.indexOf(`--${name}`)
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback
}
const out = resolve(root, option('out', 'tmp/room-prefab-preview.html'))
const roleFilter = option('role', '')
const useFilter = option('use', '')
const cell = Number(option('cell', '32'))

const catalog = JSON.parse(readFileSync(resolve(root, 'data/room-prefabs-v1.json'), 'utf8'))
const registry = JSON.parse(readFileSync(resolve(root, 'rust/crates/sk-scene-base/fixtures/asset-registry.json'), 'utf8'))
const assets = new Map(registry.assets.map((asset) => [asset.id, asset]))
const atlases = new Map()
for (const file of ['maps/props/prop-atlas.json', 'maps/detail-v1/prop-atlas.json']) {
  const atlas = JSON.parse(readFileSync(resolve(root, 'public/assets', file), 'utf8'))
  // Путь картинки — от public/assets или от каталога атласа (набор детализации).
  const image = atlas.image.includes('/') ? atlas.image : `${dirname(file)}/${atlas.image}`
  const href = relative(dirname(out), resolve(root, 'public/assets', image)).replace(/\\/g, '/')
  atlases.set(image, { ...atlas, href })
}

const FLOOR_COLORS = { parquet: '#c9a46a', 'planks-dark': '#7a5636', flagstone: '#8d8a82', checker: '#d8c9b0', mosaic: '#9fb4b8', straw: '#c8b16a' }
const escape = (text) => String(text).replace(/[&<>"]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[char])

/** Кадр предмета в атласе: картинка и прямоугольник в пикселях. Без своей
 *  картинки предмет рисуется кадром своего вектора (`vector`), как у клиента. */
function frameOf(asset) {
  const [image, key] = String(asset.raster ?? '').split('#')
  const atlas = atlases.get(image)
  const frame = atlas?.frames?.[key ?? asset.id]
  if (atlas && frame) return { atlas, frame }
  for (const fallback of atlases.values()) {
    if (asset.vector && fallback.frames?.[asset.vector]) return { atlas: fallback, frame: fallback.frames[asset.vector] }
  }
  return null
}

function drawProp(prop, asset) {
  const rot = prop.rot ?? 0
  let [w, h] = [asset.baseFootprint.w, asset.baseFootprint.h]
  if (rot % 180) [w, h] = [h, w]
  const flat = !w || !h
  const [x, y] = prop.at
  const cx = (x + (flat ? 0.5 : w / 2)) * cell
  const cy = (y + (flat ? 0.5 : h / 2)) * cell
  const title = `<title>${escape(`${asset.id}${prop.id ? ` #${prop.id}` : ''} @${x},${y} rot ${rot}${prop.on ? ` на ${prop.on}` : ''}${prop.wall ? ` стена ${prop.wall}` : ''}${prop.loose ? ' loose' : ''}`)}</title>`
  const parts = []
  if (!flat) {
    const fill = asset.blocksMove ? 'rgba(120,40,30,.18)' : 'rgba(40,90,140,.14)'
    parts.push(`<rect x="${x * cell}" y="${y * cell}" width="${w * cell}" height="${h * cell}" fill="${fill}" stroke="rgba(0,0,0,.35)" stroke-dasharray="3 2"/>`)
  }
  const found = frameOf(asset)
  if (found) {
    const { atlas, frame } = found
    const scale = cell / (atlas.cellPixels ?? 96)
    const fw = frame.w * scale
    const fh = frame.h * scale
    parts.push(
      `<g transform="translate(${cx} ${cy}) rotate(${rot})"><svg x="${-fw / 2}" y="${-fh / 2}" width="${fw}" height="${fh}" viewBox="${frame.x} ${frame.y} ${frame.w} ${frame.h}" preserveAspectRatio="none">` +
        `<image href="${atlas.href}" width="${atlas.width}" height="${atlas.height}"/></svg></g>`,
    )
  } else {
    parts.push(`<circle cx="${cx}" cy="${cy}" r="${cell * 0.2}" fill="#b33"/>`)
  }
  if (!flat && asset.anchor !== 'center' && !prop.loose) {
    // Стрелка взгляда: от спины к лицу.
    const [dx, dy] = [[0, 1], [-1, 0], [0, -1], [1, 0]][(((rot % 360) + 360) % 360) / 90]
    parts.push(`<line x1="${cx}" y1="${cy}" x2="${cx + dx * cell * 0.4}" y2="${cy + dy * cell * 0.4}" stroke="#1d5" stroke-width="2"/>`)
  }
  return `<g>${title}${parts.join('')}</g>`
}

function drawPrefab(prefab) {
  const [W, H] = prefab.size
  const pad = 6
  const width = W * cell + pad * 2
  const height = H * cell + pad * 2
  const floor = FLOOR_COLORS[prefab.floor] ?? '#e9e2d4'
  const grid = []
  for (let x = 0; x <= W; x++) grid.push(`<line x1="${x * cell}" y1="0" x2="${x * cell}" y2="${H * cell}"/>`)
  for (let y = 0; y <= H; y++) grid.push(`<line x1="0" y1="${y * cell}" x2="${W * cell}" y2="${y * cell}"/>`)
  const walls = { n: [0, 0, W, 0], s: [0, H, W, H], w: [0, 0, 0, H], e: [W, 0, W, H] }
  const exterior = (prefab.exterior ?? []).map((side) => {
    const [x1, y1, x2, y2] = walls[side]
    return `<line x1="${x1 * cell}" y1="${y1 * cell}" x2="${x2 * cell}" y2="${y2 * cell}" stroke="#2a6fdb" stroke-width="5"/>`
  })
  const cuts = []
  if (prefab.stretch?.x) cuts.push(`<line x1="${prefab.stretch.x.at * cell}" y1="-4" x2="${prefab.stretch.x.at * cell}" y2="${H * cell + 4}" stroke="#d22" stroke-width="2" stroke-dasharray="6 4"/>`)
  if (prefab.stretch?.y) cuts.push(`<line x1="-4" y1="${prefab.stretch.y.at * cell}" x2="${W * cell + 4}" y2="${prefab.stretch.y.at * cell}" stroke="#d22" stroke-width="2" stroke-dasharray="6 4"/>`)
  const props = prefab.props.map((prop) => ({ prop, asset: assets.get(prop.asset) }))
  const layer = (entry) => (entry.asset?.kind === 'decal' ? 0 : entry.prop.on ? 2 : !entry.asset?.baseFootprint?.w ? 3 : 1)
  props.sort((a, b) => layer(a) - layer(b))
  const missing = props.filter((entry) => !entry.asset).map((entry) => entry.prop.asset)
  const svg =
    `<svg width="${width}" height="${height}" viewBox="${-pad} ${-pad} ${width} ${height}">` +
    `<rect x="0" y="0" width="${W * cell}" height="${H * cell}" fill="${floor}"/>` +
    `<g stroke="rgba(0,0,0,.15)">${grid.join('')}</g>` +
    props.filter((entry) => entry.asset).map((entry) => drawProp(entry.prop, entry.asset)).join('') +
    `<rect x="0" y="0" width="${W * cell}" height="${H * cell}" fill="none" stroke="#222" stroke-width="3"/>` +
    exterior.join('') +
    cuts.join('') +
    `</svg>`
  const stretch = ['x', 'y'].filter((axis) => prefab.stretch?.[axis]).map((axis) => `${axis}: перед ${prefab.stretch[axis].at}, до +${prefab.stretch[axis].max}`).join('; ')
  return `<figure><figcaption><b>${escape(prefab.id)}</b> · ${escape(prefab.role)} · ${W}×${H}<br>${escape(prefab.label)}<br><small>${escape((prefab.uses ?? ['любое здание']).join(', '))} · пол ${escape(prefab.floor ?? '—')}${stretch ? ` · ${escape(stretch)}` : ''}${missing.length ? ` · <span class="bad">нет ассета: ${escape(missing.join(', '))}</span>` : ''}</small></figcaption>${svg}</figure>`
}

const prefabs = catalog.prefabs.filter((prefab) => (!roleFilter || prefab.role === roleFilter) && (!useFilter || !prefab.uses || prefab.uses.includes(useFilter)))
const byRole = new Map()
for (const prefab of prefabs) {
  if (!byRole.has(prefab.role)) byRole.set(prefab.role, [])
  byRole.get(prefab.role).push(prefab)
}
const sections = [...byRole].map(([role, list]) => `<h2>${escape(role)} — ${list.length}</h2><div class="row">${list.map(drawPrefab).join('')}</div>`)
const html = `<!doctype html><html lang="ru"><meta charset="utf-8"><title>Заготовки комнат</title>
<style>body{font:13px system-ui,sans-serif;background:#1b1a18;color:#e8e2d6;margin:16px}h2{margin:24px 0 8px;font-size:16px}
.row{display:flex;flex-wrap:wrap;gap:16px;align-items:flex-start}figure{margin:0;background:#2a2825;padding:8px;border-radius:6px}
figcaption{margin-bottom:6px;max-width:${Math.max(220, cell * 8)}px}small{color:#b9b1a2}.bad{color:#f66}</style>
<h1>Заготовки комнат: ${prefabs.length} из ${catalog.prefabs.length}</h1>
<p>Пунктир — след предмета (красноватый — мешает пройти); зелёная черта — куда предмет смотрит (мебель «к стене»); красный пунктир — разрез растяжения; синяя стена — обязана быть наружной. Наведите на предмет — имя, поворот, опора.</p>
${sections.join('\n')}
</html>
`
mkdirSync(dirname(out), { recursive: true })
writeFileSync(out, html)
console.log(`${prefabs.length} заготовок → ${relative(root, out)}`)
