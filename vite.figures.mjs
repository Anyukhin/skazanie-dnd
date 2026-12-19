import { createHash } from 'node:crypto'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

export const library = join(import.meta.dirname, 'assets-src/blender-figures')
export const approvals = join(import.meta.dirname, 'tools/blender-figures/approved.json')
export const sha256 = bytes => createHash('sha256').update(bytes).digest('hex')
export const limits = { combat: 2 * 1024 ** 2, display: 12 * 1024 ** 2 }

// В чистом дереве и Docker библиотеки нет. Ни индекс, ни адреса отсутствующих
// файлов не попадут в клиент. Сборка книги получает только выставочные сетки.
export function blenderFigures(tier, directory = library, manifest = approvals) {
  const index = {}
  const files = new Map()
  if (existsSync(directory) && existsSync(manifest)) {
    const { models } = JSON.parse(readFileSync(manifest, 'utf8'))
    for (const { id, [tier]: hash } of models) {
      if (!/^[a-z][a-z0-9-]*$/.test(id) || !/^[a-f0-9]{64}$/.test(hash) || Object.hasOwn(index, id)) {
        throw Error('Некорректная запись Blender ' + id)
      }
      const path = join(directory, hash + '.glb')
      if (!existsSync(path)) continue
      const bytes = statSync(path).size
      if (!bytes || bytes > limits[tier]) {
        throw Error('Повреждён локальный экспорт Blender ' + id)
      }
      index[id] = [hash, bytes]
      files.set('/assets/models/blender/' + hash + '.glb', path)
    }
  }
  return blenderAssets({ name: 'skazanie-blender-figures', symbol: '__SKAZANIE_FIGURES__', index, files })
}

/** URL содержит полный хеш. Проверяем те же байты, которые получит клиент. */
export function blenderAssets({ name, symbol, files, index }) {
  function checked(url, path) {
    const bytes = readFileSync(path)
    if (url !== '/assets/models/blender/' + sha256(bytes) + '.glb') throw Error('Повреждён локальный экспорт ' + url)
    return bytes
  }
  return {
    name,
    config() { return { define: { [symbol]: JSON.stringify(index) } } },
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const path = files.get(request.url)
        if (!path) return next()
        const bytes = checked(request.url, path)
        response.writeHead(200, { 'Content-Type': 'model/gltf-binary', 'Cache-Control': 'private, max-age=3600' })
        response.end(bytes)
      })
    },
    generateBundle() {
      for (const [url, path] of files) {
        this.emitFile({ type: 'asset', fileName: url.slice(1), source: checked(url, path) })
      }
    },
  }
}
