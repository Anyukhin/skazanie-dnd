import { mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { approvals, library, limits, sha256 } from '../../vite.figures.mjs'
import { checkedPath, checkReplacement } from '../../vite.replacements.mjs'

const read = async file => JSON.parse(await readFile(file, 'utf8'))
const slug = /^[a-z][a-z0-9-]*$/

// Формат экспортёра Blender для жёстких сеток. Два блока, один бинарный
// буфер, никаких адресов, внешних декодеров, клипов или сторонних сцен.
export function inspectGlb(data, tier) {
  if (data.length > limits[tier]) throw Error('Превышен размер файла')
  checkReplacement(data, sha256(data))
  const json = JSON.parse(data.subarray(20, 20 + data.readUInt32LE(12)))
  if (json.scenes[json.scene].nodes.length !== 1 || json.scenes.some((scene, i) => i !== json.scene && scene.nodes?.length)
    || json.extensionsUsed?.some(ext => ext !== 'KHR_materials_emissive_strength')
    || json.skins || json.animations || json.buffers.length !== 1 || json.nodes.length > 512
    || json.accessors.some(a => a.sparse || !Number.isSafeInteger(a.count) || a.count < 1 || a.count > 600000)
    || json.images?.some(tex => tex.mimeType !== 'image/png' || !json.bufferViews[tex.bufferView])) {
    throw Error('Неподдерживаемый экспорт Blender')
  }
  const triangles = json.meshes.flatMap(m => m.primitives).reduce((n, p) =>
    n + json.accessors[p.indices ?? p.attributes.POSITION].count, 0) / 3
  if (!Number.isInteger(triangles) || triangles <= 0 || triangles > 200000) throw Error('Некорректное число граней')
  return { triangles, joints: json.nodes.filter(n => n.mesh == null && n.name?.startsWith('rig-')).map(n => n.name).sort() }
}

function directory(root, { owner, id }) {
  if (!slug.test(id) || !slug.test(owner)) throw Error('Недопустимый путь к модели')
  return join(root, owner, id)
}

export async function inspectModel(root, model) {
  const { owner, id, key, name, rig, source, sha256: input } = model
  const dir = directory(root, model)
  if (source !== 'procedural' || !/^[a-f0-9]{64}$/.test(input) || !rig.length || !name) throw Error('Неизвестный источник')
  const record = { owner, id, key, name, input, blend: sha256(await readFile(join(dir, id + '.blend'))) }
  for (const tier of ['display', 'combat']) {
    const path = checkedPath(root, owner + '/' + id + '/' + (tier === 'display' ? id : 'combat') + '.glb')
    if ((await stat(path)).size > limits[tier]) throw Error('Превышен размер файла')
    const bytes = await readFile(path)
    const { triangles, joints } = inspectGlb(bytes, tier)
    const stats = await read(join(dir, tier === 'display' ? 'measurements.json' : 'combat.json'))
    if (stats.id !== id || stats.name !== name || stats.key !== key || stats.bytes !== bytes.length
      || stats.tests !== 30 || stats.after.triangles !== triangles || stats.after.calls <= 0
      || !(stats.maxBindError < .002 && stats.maxPivotError < .001 && Number.isFinite(stats.maxGroundingDelta))
      || JSON.stringify(joints) !== JSON.stringify([...rig].sort()) || JSON.stringify(stats.rig) !== JSON.stringify(rig)) {
      throw Error('Нет актуальной проверки ' + tier)
    }
    record[tier] = sha256(bytes)
  }
  return record
}

// Опись составляет отдельная команда. Сам импорт не даёт разрешения
// неизвестным моделям и не меняет уже принятый список или каталог игры.
export async function importLibrary(root, manifest = approvals, output = library) {
  const { models } = await read(manifest)
  await mkdir(output, { recursive: true })
  for (const model of models) {
    for (const tier of ['display', 'combat']) {
      const path = checkedPath(root, model.owner + '/' + model.id + '/' + (tier === 'display' ? model.id : 'combat') + '.glb')
      if ((await stat(path)).size > limits[tier]) throw Error('Превышен размер файла ' + path)
      const bytes = await readFile(path)
      if (sha256(bytes) !== model[tier]) throw Error('Хеш не совпал ' + path)
      inspectGlb(bytes, tier)
      const filename = model[tier] + '.glb'
      try { await writeFile(join(output, filename), bytes, { flag: 'wx' }) }
      catch (error) {
        if (error.code !== 'EEXIST') throw error
        if (sha256(await readFile(checkedPath(output, filename))) !== model[tier]) throw Error('Повреждён ' + filename)
      }
    }
  }
  return models.length
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const [command, root, registry, output, ...ids] = process.argv.slice(2)
  if (command === 'review' && root && registry && output) {
    const models = []
    for (const m of (await read(registry)).models) {
      if (m.source !== 'procedural' || (ids.length && !ids.includes(m.id))) continue
      try { models.push(await inspectModel(root, m)) }
      catch (error) { console.error(m.id, error.message); process.exitCode = 1 }
    }
    if (!models.length || ids.some(id => !models.some(m => m.id === id))) throw Error('Неполный список моделей')
    const description = { version: 1, source: 'Сказание, Blender MCP', license: 'original', models }
    await writeFile(output, JSON.stringify(description, null, 2) + '\n', { flag: 'wx' })
    console.log('К проверке', models.length)
  } else if (command === 'import' && root && !registry) {
    console.log('Импортировано пар GLB', await importLibrary(root))
  } else throw Error('Ожидается import <экспорты> или review <экспорты> <реестр> <новый файл> [id...]')
}
