import assert from 'node:assert/strict'
import test from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'

test('Дневник эпилога оставляет личные записи читателю без действий записи и удаления', async t => {
  const vite = await createServer({
    configFile: false, envDir: false, esbuild: { jsx: 'automatic' },
    server: { middlewareMode: true, hmr: false, watch: null }, optimizeDeps: { noDiscovery: true },
  })
  t.after(() => vite.close())
  const { JournalNotes, CampaignEvents } = await vite.ssrLoadModule('/src/JournalTools.tsx')
  const book = { draft: 'Черновик', notes: [{ id: '1', place: 'Гавань', turn: 8, text: 'След у причала' }] }
  const scene = { turn: 8 }
  for (const readOnly of [true, false]) {
    const notes = renderToStaticMarkup(createElement(JournalNotes, { book, scene, hero: 'Руна', query: 'след', readOnly }))
    assert.match(notes, /След у причала/)
    assert.match(notes, /Записи остаются только в этой вкладке/)
    for (const word of ['Личная запись', 'Записать', 'Удалить запись', 'Черновик']) assert.equal(notes.includes(word), !readOnly)
    const events = renderToStaticMarkup(createElement(CampaignEvents, { state: { scene, messages: [] }, readOnly }))
    assert.equal(events.includes('К эпилогу'), readOnly)
    assert.equal(events.includes('К сцене'), !readOnly)
    assert.ok(!events.includes('След у причала'))
  }
})
