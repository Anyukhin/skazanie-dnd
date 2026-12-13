// Автономная книга для ведущего. В сборку не входит публичная директория игры целиком.
import { build } from 'vite'
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { buildCast } from './build-cast.mjs'
import { buildCatalog } from './build-catalog.mjs'
import { blenderFigures } from '../../vite.figures.mjs'
import { blenderReplacements } from '../../vite.replacements.mjs'

const root = import.meta.dirname
const output = resolve(process.argv[2] ?? 'tmp/bestiary')
const site = join(output, 'site')
const catalog = await buildCatalog()
const cards = await buildCast(catalog.monsters)
const linked = new Set(cards.flatMap(c => c.statIds))
for (const m of catalog.monsters) {
  // У змея профиль крокодила. Сам крокодил тоже должен быть доступен под своим именем.
  if (linked.has(m.id) && m.id !== 'srd_5_2_1:giant-crocodile') continue
  cards.push({ id: m.id, number: cards.length + 1, name: m.name, group: 'Другие существа',
    role: '', spoiler: m.spoiler, actor: m.actorInput, side: m.side, portrait: m.image,
    locations: [], traits: [], statIds: [m.id] })
}
if (new Set(cards.map(c => c.id)).size !== cards.length) throw Error('Повтор карточки')
for (const c of cards) {
  if (c.statIds.some(id => !catalog.monsters.some(m => m.id === id))) throw Error('Нет листа для ' + c.id)
}
const fromPublic = url => join(root, '../../public', url)
const files = new Set(['/assets/scenes/road-01.webp'])
for (const alphabet of ['latin', 'cyrillic']) {
  for (const weight of ['variable', '400-italic', '500', '700']) {
    files.add('/assets/fonts/alegreya-' + (/^\d+$/.test(weight) ? 'sans-' : '') + alphabet + '-' + weight + '.woff2')
  }
}
for (const manifest of ['/assets/models/manifest.json', '/assets/models/equipment/manifest.json']) {
  files.add(manifest)
  const { models } = JSON.parse(await readFile(fromPublic(manifest), 'utf8'))
  for (const item of models) {
    if (item.url) files.add(item.url)
    if (item.equipmentUrl) files.add(item.equipmentUrl)
  }
}
// Для красного дракона есть собственная сетка вне манифеста.
const figures = await readFile(join(root, '../../src/astohan-enemy-figures.ts'), 'utf8')
for (const [url] of figures.matchAll(/\/assets\/models\/[\w./-]+\.glb/g)) files.add(url)
for (const card of cards) if (card.portrait) files.add(card.portrait)
for (const m of catalog.monsters) files.add(m.image)
for (const url of files) {
  if (!/^\/assets\/[\w./-]+\.(?:glb|json|woff2|webp|png|jpg)$/.test(url) || url.includes('..')) throw Error('Некорректный ресурс ' + url)
  const target = join(site, url)
  await mkdir(dirname(target), { recursive: true })
  await copyFile(fromPublic(url), target)
}
await build({
  plugins: [blenderFigures('display'), blenderReplacements('bestiary')],
  configFile: false, envDir: false, root, publicDir: join(root, '../../public'),
  build: { outDir: site, assetsDir: 'app', copyPublicDir: false, emptyOutDir: false, chunkSizeWarningLimit: 2000 },
})
await writeFile(join(site, 'book.json'), JSON.stringify({ ...catalog, cards }))
await writeFile(join(site, 'thumbnails.json'), '{}')
for (const file of ['serve.mjs', 'Start.cmd']) await copyFile(join(root, file), join(output, file))
console.log(cards.length, 'карточек,', catalog.monsters.length, 'боевых листов,', files.size, 'ресурсов')
