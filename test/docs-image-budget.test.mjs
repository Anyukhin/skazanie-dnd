import assert from 'node:assert/strict'
import { lstatSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

function directoryBytes(directory, entries = readdirSync(directory, { withFileTypes: true })) {
  return entries.reduce((total, entry) => {
    const path = join(directory, entry.name)
    return total + (entry.isDirectory() ? directoryBytes(path) : lstatSync(path).size)
  }, 0)
}

test('документация GFX занимает не больше 3 МБ', () => {
  const images = fileURLToPath(new URL('../docs/images/', import.meta.url))
  const entries = readdirSync(images, { withFileTypes: true })
    .filter((entry) => entry.name.startsWith('gfx-'))
  const bytes = directoryBytes(images, entries)
  assert.ok(bytes <= 3_000_000,
    `docs/images/gfx-* занимает ${bytes} байт. Листы и кадры хранятся в Dnd-gfx-sheets вне Git.`)
})
