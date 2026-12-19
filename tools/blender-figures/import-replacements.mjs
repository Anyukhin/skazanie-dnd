import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { library } from '../../vite.figures.mjs'
import { checkedPath, checkReplacement, readReplacements } from '../../vite.replacements.mjs'

// Команда только копирует уже перечисленные в описях файлы. Список разрешений не обновляет.
export function importReplacements(root, { manifest, output = library, armorOnly = false } = {}) {
  const sources = new Map()
  const withArmor = armorOnly || existsSync(join(root, 'armor-atelier'))
  for (const { file, sha256 } of readReplacements(manifest)) {
    // Выкройки распространяются отдельно. Старая полная библиотека без них остаётся пригодной.
    if (file.startsWith('armor-atelier/') ? !withArmor : armorOnly) continue
    const input = checkedPath(root, file)
    checkReplacement(readFileSync(input), sha256)
    sources.set(sha256, input)
  }
  mkdirSync(output, { recursive: true })
  for (const [hash, path] of sources) {
    const name = hash + '.glb'
    const destination = join(output, name)
    if (existsSync(destination)) {
      checkReplacement(readFileSync(checkedPath(output, name)), hash)
      continue
    }
    const bytes = readFileSync(path)
    checkReplacement(bytes, hash)
    writeFileSync(destination, bytes, { flag: 'wx' })
  }
  return sources.size
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  if (process.argv.length !== 3) throw Error('Ожидается путь к каталогу blender-collection')
  console.log('Проверено локальных GLB', importReplacements(resolve(process.argv[2])))
}
