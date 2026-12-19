import assert from 'node:assert/strict'
import { linkSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { deduplicateDist } from '../tools/open-world/deduplicate-dist.mjs'

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'skazanie-pack-'))
  t.after(() => rmSync(root, { force: true, recursive: true }))
  const a = join(root, 'a.glb')
  const b = join(root, 'b.glb')
  writeFileSync(a, 'abc')
  writeFileSync(b, 'abc')
  return { root, a, b }
}

test('одинаковые байты занимают один файл, коллизия сохраняет оба варианта', t => {
  const { root, a, b } = fixture(t)
  const c = join(root, 'c.glb')
  writeFileSync(c, 'xyz')
  const result = deduplicateDist(root, { hash: () => 'same' })
  assert.equal(readFileSync(a, 'utf8'), 'abc')
  assert.equal(readFileSync(b, 'utf8'), 'abc')
  assert.equal(readFileSync(c, 'utf8'), 'xyz')
  if (result.stopped) return t.skip(result.stopped)
  assert.deepEqual(result, { linked: 1, bytes: 3 })
  assert.equal(statSync(a).nlink, 2)
  assert.equal(statSync(c).nlink, 1)
  assert.equal(deduplicateDist(root).linked, 0)
})

for (const operation of ['link', 'rename']) test(`отказ ${operation} сохраняет оба файла без временных записей`, t => {
  const { root, a, b } = fixture(t)
  const result = deduplicateDist(root, { [operation]() { throw Object.assign(new Error(), { code: 'ENOTSUP' }) } })
  assert.deepEqual(result, { linked: 0, bytes: 0, stopped: 'ENOTSUP' })
  assert.deepEqual(readdirSync(root).sort(), ['a.glb', 'b.glb'])
  for (const file of [a, b]) assert.equal(readFileSync(file, 'utf8'), 'abc')
})

test('сборка не присоединяется к ранее связанному исходнику', t => {
  const { root, a, b } = fixture(t)
  const source = fixture(t)
  try { linkSync(source.a, join(root, '0-original')) }
  catch (error) {
    if (['EPERM', 'ENOTSUP', 'EOPNOTSUPP'].includes(error.code)) return t.skip(error.code)
    throw error
  }
  deduplicateDist(root)
  writeFileSync(source.a, 'xyz')
  for (const file of [a, b]) assert.equal(readFileSync(file, 'utf8'), 'abc')
})
