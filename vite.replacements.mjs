import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { isAbsolute, join, relative } from 'node:path'
import { blenderAssets, library, sha256 } from './vite.figures.mjs'

const approvals = join(import.meta.dirname, 'tools/blender-figures/replacements')
const publicDir = join(import.meta.dirname, 'public')
const hash = /^[a-f0-9]{64}$/
const targets = ['game', 'walk', 'bestiary', 'atlas']
const limit = 16 * 1024 ** 2

// Путь из описи не должен позволять чтение соседних каталогов или переход по ссылке за пределы библиотеки.
export function checkedPath(root, file) {
  if (typeof file !== 'string' || !file.endsWith('.glb') || file.split('/').some(part =>
    !part || part === '.' || part === '..' || /[:\\%?#\0]/.test(part))) throw Error('Недопустимый путь к GLB ' + file)
  const path = realpathSync(join(root, file))
  const local = relative(realpathSync(root), path)
  if (isAbsolute(local) || local.startsWith('..') || !statSync(path).isFile() || statSync(path).size > limit) {
    throw Error('Неподходящий файл GLB ' + file)
  }
  return path
}

export function readReplacements(directory = approvals) {
  if (!existsSync(directory)) return []
  const rows = []
  for (const file of readdirSync(directory).filter(name => name.endsWith('.json')).sort()) {
    const { models } = JSON.parse(readFileSync(join(directory, file), 'utf8'))
    if (!Array.isArray(models)) throw Error('Неверная опись ' + file)
    for (const m of models) {
      const wardrobe = /^wardrobe:[a-z0-9-]+$/.test(m.sourceUrl)
      if (!hash.test(m.sha256) || !Array.isArray(m.targets) || !m.targets.length || m.targets.some(t => !targets.includes(t))
        || (!wardrobe && (!hash.test(m.sourceSha256) || !/^\/assets\/.+\.glb$/.test(m.sourceUrl)))) {
        throw Error('Некорректная запись Blender ' + file + ' ' + m.sourceUrl)
      }
      rows.push(m)
    }
  }
  return rows
}

export function checkReplacement(data, expected) {
  if (data.length < 28 || data.length > limit || sha256(data) !== expected) throw Error('Не совпал SHA-256 или размер GLB ' + expected)
  const end = 20 + data.readUInt32LE(12)
  if (data.readUInt32LE(0) !== 0x46546c67 || data.readUInt32LE(4) !== 2 || data.readUInt32LE(8) !== data.length
    || data.readUInt32LE(16) !== 0x4e4f534a || end % 4 || end + 8 >= data.length
    || data.readUInt32LE(end + 4) !== 0x004e4942 || end + 8 + data.readUInt32LE(end) !== data.length) {
    throw Error('Повреждён контейнер GLB ' + expected)
  }
  const doc = JSON.parse(data.subarray(20, end), (key, value) => {
    if (key === 'uri') throw Error('Запрещена внешняя ссылка GLB ' + expected)
    return value
  })
  const size = doc.buffers?.[0]?.byteLength
  if (doc.asset?.version !== '2.0' || !doc.asset.generator?.includes('Blender')
    || !doc.meshes?.length || !doc.scenes?.[doc.scene ?? 0]?.nodes?.length
    || doc.buffers?.length !== 1 || !Number.isSafeInteger(size) || size < 1 || size > data.length - end - 8
    || !doc.bufferViews?.length || doc.bufferViews.some(v => v.buffer !== 0 || !Number.isSafeInteger(v.byteLength)
      || v.byteLength < 1 || !Number.isSafeInteger(v.byteOffset ?? 0) || (v.byteOffset ?? 0) < 0 || (v.byteOffset ?? 0) + v.byteLength > size)
    || doc.images?.some(tex => !doc.bufferViews[tex.bufferView])) throw Error('Недопустимый экспорт Blender ' + expected)
}

export function blenderReplacements(target, { directory = library, manifest = approvals, sources = publicDir } = {}) {
  if (!targets.includes(target)) throw Error('Неизвестная сборка ' + target)
  const index = {}
  const files = new Map()
  if (existsSync(directory)) {
    for (const m of readReplacements(manifest)) {
      if (!m.targets.includes(target)) continue
      const { sourceUrl, sourceSha256, sha256: digest } = m
      const file = digest + '.glb'
      if (!existsSync(join(directory, file))) continue
      if (sourceUrl.startsWith('/')) {
        const original = checkedPath(sources, sourceUrl.slice(1))
        if (sha256(readFileSync(original)) !== sourceSha256) throw Error('Изменился исходник ' + sourceUrl)
      }
      if (Object.hasOwn(index, sourceUrl) && index[sourceUrl] !== digest) throw Error('Конфликт замен ' + sourceUrl)
      const url = '/assets/models/blender/' + file
      if (!files.has(url)) {
        const path = checkedPath(directory, file)
        checkReplacement(readFileSync(path), digest)
        files.set(url, path)
      }
      index[sourceUrl] = digest
    }
  }
  return blenderAssets({ name: 'skazanie-blender-replacements', symbol: '__SKAZANIE_REPLACEMENTS__', index, files })
}
