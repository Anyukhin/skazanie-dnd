// node tools/astohan-atlas/build.mjs [папка результата]
import { build } from 'vite'
import { blenderReplacements } from '../../vite.replacements.mjs'
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'

const root = import.meta.dirname
const output = resolve(process.argv[2] ?? 'tmp/astohan-atlas')
const site = join(output, 'site')
const read = async name => JSON.parse(await readFile(join(root, '../../data', name + '-v1.json'), 'utf8'))
const world = (await read('campaign-worlds')).templates.find(entry => entry.id === 'astohan-plains')
const scenario = (await read('campaign-scenarios')).scenarios.find(entry => entry.world_template_id === world.id)
const maps = (await read('authored-location-maps')).maps.filter(map => map.locationId.startsWith('astohan-'))
const { locations, backgroundImage, width, height } = world.world_map
const routes = world.world_map.routes.map(({ from, to }) => ({ from, to }))
const regions = world.world_map.regions.map(({ name, id }) => ({ name, id }))
const entries = []
for (const { location_id: id } of scenario.locations) {
  const { name, x, y, regionId } = locations.find(location => location.id === id)
  const versions = maps.filter(map => map.locationId === id)
  if (versions.length === 0) entries.push({ id, name, x, y, regionId, error: 'Авторской карты этого места пока нет в каталоге.' })
  versions.forEach((map, index) => {
    const key = versions.length === 1 ? id : id + '-' + index
    const label = versions.length === 1 ? name : name + ' · ' + (map.levelLabel || 'Вариант ' + (index + 1))
    entries.push({ id: key, name: label, x, y, regionId, width: map.width, height: map.height, map })
  })
}
for (const id of [...locations.map(entry => entry.id), ...maps.map(map => map.locationId)]) {
  if (!scenario.locations.some(entry => entry.location_id === id)) throw Error('Нет в сценарии ' + id)
}
await mkdir(site, { recursive: true })
await build({
  plugins: [blenderReplacements('atlas')],
  configFile: false, envDir: false, root, publicDir: join(root, '../../public'),
  build: { outDir: site, assetsDir: 'app', copyPublicDir: false, emptyOutDir: false, chunkSizeWarningLimit: 2000 },
})
const assets = new Set(JSON.parse(await readFile(join(root, 'resources.json'), 'utf8')))
// Обход карт запрашивает только начертания, нужные конкретному браузеру.
const fonts = await readFile(join(root, '../../src/fonts.css'), 'utf8')
for (const [, key] of fonts.matchAll(/\/assets\/(fonts\/[\w.-]+\.woff2)/gu)) assets.add(key)
for (const key of assets) {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._/-]*$/.test(key) || key.includes('..')) throw Error('Недопустимый путь ' + key)
  const target = join(site, 'assets', key)
  await mkdir(dirname(target), { recursive: true })
  await copyFile(join(root, '../../public/assets', key), target)
}
await writeFile(join(site, 'atlas.json'), JSON.stringify({ title: world.name, backgroundImage, width, height, entries, regions, routes }))
for (const file of ['serve.mjs', 'Start.cmd']) await copyFile(join(root, file), join(output, file))
console.log(entries.map(entry => entry.name + ' ' + (entry.error || entry.width + '×' + entry.height)).join('\n'))
