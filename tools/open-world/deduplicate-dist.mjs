import { createHash, randomUUID } from 'node:crypto'
import { linkSync, lstatSync, readFileSync, readdirSync, renameSync, unlinkSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const digest = bytes => createHash('sha256').update(bytes).digest('hex')

// Только для полностью записанной, неизменяемой сборки. Не следуем по
// символьным ссылкам и не присоединяемся к уже существующим жёстким ссылкам.
export function deduplicateDist(root, { hash = digest, link = linkSync, rename = renameSync } = {}) {
  const groups = new Map()
  function collect(path) {
    const stat = lstatSync(path)
    if (stat.isDirectory()) {
      for (const name of readdirSync(path)) collect(join(path, name))
    } else if (stat.isFile() && stat.nlink === 1 && stat.size) {
      const key = [stat.size, stat.mode, stat.uid, stat.gid].join('/')
      if (!groups.has(key)) groups.set(key, [])
      groups.get(key).push(path)
    }
  }
  collect(root)
  const result = { linked: 0, bytes: 0 }
  for (const files of groups.values()) {
    if (files.length < 2) continue
    const originals = new Map()
    for (const file of files) {
      const bytes = readFileSync(file)
      const key = hash(bytes)
      const original = originals.get(key)
      if (!original) {
        originals.set(key, file)
        continue
      }
      if (!bytes.equals(readFileSync(original))) continue
      // Замена одним rename. Даже если ФС запрещает ссылки или замену,
      // исходный путь всё время указывает на полноценный файл.
      const temp = join(root, '.pack-' + randomUUID())
      try {
        link(original, temp)
        try {
          rename(temp, file)
        } catch (error) {
          unlinkSync(temp)
          throw error
        }
      } catch (error) {
        if (['ENOTSUP', 'EOPNOTSUPP', 'ENOSYS', 'EXDEV', 'EPERM', 'EACCES', 'EMLINK', 'EINVAL'].includes(error.code)) {
          return { ...result, stopped: error.code }
        }
        throw error
      }
      result.linked++
      result.bytes += bytes.length
    }
  }
  return result
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const result = deduplicateDist(resolve(import.meta.dirname, '../../dist'))
  if (result.stopped) console.warn('Упаковка остановлена, остальные файлы оставлены без изменений:', result.stopped)
  console.log('Объединено повторных файлов:', result.linked, 'байт:', result.bytes)
}
