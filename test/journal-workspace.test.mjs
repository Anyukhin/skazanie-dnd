import assert from 'node:assert/strict'
import test from 'node:test'
import { createServer } from 'vite'

const vite = await createServer({
  configFile: false, envDir: false,
  server: { middlewareMode: true, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true },
})
const { notebookKey, readNotebook, letterDraftKey, changeLetterDraft, journalMatches } =
  await vite.ssrLoadModule('/src/journal-workspace.ts').finally(() => vite.close())

test('Личная запись остаётся у одного читателя, в одной кампании и у одного героя', t => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage')
  t.after(() => {
    if (descriptor) Object.defineProperty(globalThis, 'sessionStorage', descriptor)
    else delete globalThis.sessionStorage
  })
  const book = { pin: 'quest-1', notes: [{ id: 'a', place: 'Гавань', turn: 8, text: 'Следы' }] }
  const key = notebookKey('m', 'town', 'r')
  const store = new Map([[key, JSON.stringify(book)]])
  Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: { getItem: id => store.get(id) } })
  assert.deepEqual(readNotebook(key), book)
  for (const other of [notebookKey('n', 'town', 'r'), notebookKey('m', 'port', 'r'), notebookKey('m', 'town', 'l')]) {
    assert.deepEqual(readNotebook(other), { pin: '', notes: [] })
  }
  for (const damaged of ['{', '{"pin":"q","notes":[null]}']) {
    store.set(key, damaged)
    assert.deepEqual(readNotebook(key), { pin: '', notes: [] })
  }
})

test('Подтверждение доставки команды не стирает правки или письмо другому адресату', () => {
  const key = letterDraftKey('town', 'r', 'npc', 'guard')
  const other = letterDraftKey('town', 'r', 'faction', 'guard')
  const drafted = changeLetterDraft(changeLetterDraft({}, key, '', 'до'), other, '', 'совету')
  assert.equal(drafted[key], 'до')
  assert.equal(drafted[other], 'совету')
  assert.equal(drafted[letterDraftKey('town', 'm', 'npc', 'guard')], undefined)
  assert.equal(drafted[letterDraftKey('port', 'r', 'npc', 'guard')], undefined)
  const edited = changeLetterDraft(drafted, key, 'до', 'после')
  assert.equal(changeLetterDraft(edited, key, 'до', '')[key], 'после')
  assert.deepEqual(changeLetterDraft(drafted, key, 'до', ''), { [other]: 'совету' })
})

test('Поиск в летописи учитывает весь текст и допускает е вместо ё', () => {
  assert.ok(journalMatches('  РЕШЕТКА ', 'Архив', 'Сломана решётка'))
  assert.ok(journalMatches('', 'Архив'))
  assert.equal(journalMatches('Башня', 'Архив', undefined), false)
})
