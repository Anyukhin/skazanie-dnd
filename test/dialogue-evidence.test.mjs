import assert from 'node:assert/strict'
import test from 'node:test'
import { compileClientModules } from './kit/client-ts.mjs'

const { modules: [{ bookmarkKey, citedOptions, readBookmark, saveBookmark }] } =
  await compileClientModules(['src/dialogue-evidence.ts'])

test('закладка принадлежит герою одной партии и работает только для выданных сервером реплик', () => {
  const key = bookmarkKey('session', 'hero')
  const known = [{ id: 'page', text: 'Вырванная страница' }]
  const reply = { id: 'ask', evidence_ids: ['page'] }
  const options = [reply, { id: 'other', evidence_ids: ['letter'] }, { id: 'bye' }]
  saveBookmark(key, 'page')
  assert.equal(readBookmark(bookmarkKey('session', 'other')), null)
  assert.equal(readBookmark(bookmarkKey('other', 'hero')), null)
  const saved = readBookmark(key)
  assert.deepEqual(citedOptions(known, saved, options), { pinned: known[0], replies: [reply] })
  assert.deepEqual(citedOptions(known, saved, []), { pinned: known[0], replies: [] })
  assert.deepEqual(citedOptions([], saved, options), { pinned: undefined, replies: [] })
  assert.deepEqual(citedOptions(known, 'letter', options), { pinned: undefined, replies: [] })
  saveBookmark(key, null)
  assert.equal(readBookmark(key), null)
})
