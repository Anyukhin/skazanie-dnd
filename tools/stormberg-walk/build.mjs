import { build } from 'vite'
import { blenderReplacements } from '../../vite.replacements.mjs'
import { copyFile, mkdir, readFile, realpath, writeFile } from 'node:fs/promises'
import { join, dirname, resolve, sep } from 'node:path'

const root = import.meta.dirname
const output = resolve(process.argv[2] || 'tmp/stormberg-walk')
const site = join(output, 'site')
const assets = await realpath(join(root, '../../public/assets'))
const read = async file => JSON.parse(await readFile(file, 'utf8'))
const data = name => read(join(root, '../../data', name + '-v1.json'))
const { maps } = await data('authored-location-maps')
const world = (await data('campaign-worlds')).templates.find(entry => entry.id === 'astohan-plains')
const scenario = (await data('campaign-scenarios')).scenarios.find(entry => entry.world_template_id === world.id)
const entries = scenario.locations.map(({ location_id: id }) => {
  const versions = maps.filter(map => map.locationId === id)
  const name = world.world_map.locations.find(place => place.id === id)?.name
  if (versions.length !== 1 || !name) throw Error('Проверьте версию карты ' + id)
  return { id, name, map: versions[0] }
})
if (entries.length !== 14 || entries[0].id !== 'astohan-stormberg') throw Error('Проверьте набор карт Асстохана')
await mkdir(site, { recursive: true })
await build({
  plugins: [blenderReplacements('walk')],
  configFile: false, envDir: false, root, publicDir: false,
  build: { outDir: site, assetsDir: 'app', emptyOutDir: false, chunkSizeWarningLimit: 2400 },
})
await writeFile(join(site, 'app/maps.json'), JSON.stringify(entries))
console.log(entries.map(({ name, map }) => name + ' ' + map.width + '×' + map.height).join(', '))
for (const key of await read(join(root, 'resources.json'))) {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._/-]*$/.test(key) || key.includes('..')) throw Error('Недопустимый путь')
  const source = await realpath(join(assets, key))
  if (!source.startsWith(assets + sep)) throw Error('Ресурс вне каталога графики')
  const target = join(site, 'assets', key)
  await mkdir(dirname(target), { recursive: true })
  await copyFile(source, target)
}
await copyFile(join(root, 'serve.mjs'), join(output, 'serve.mjs'))
for (const file of ['mill-ai.mjs', 'mill-ai-context.mjs', 'mill-ai-cast.mjs']) {
  await copyFile(join(root, file), join(output, file))
}
const launch = (await readFile(join(root, 'Start.cmd'), 'utf8'))
  .replace('__MODE__', process.argv.includes('--mill-luna') ? '--mill-luna' : process.argv.includes('--mill') ? '--mill' : '')
await writeFile(join(output, 'Start.cmd'), launch.replace('__NODE__', () => process.execPath).replace(/\r?\n/g, '\r\n'))
