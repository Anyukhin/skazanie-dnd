/**
 * node tools/spell-atlas/build.mjs [--base 44497d51] [--out tmp/spell-atlas.html]
 * Собирает локальный HTML из двух версий клиента, без сервера и .env.
 * Запускайте только с доверенной базовой ревизией.
 */
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { fileURLToPath } from 'node:url'
import { build, normalizePath } from 'vite'

const here = fileURLToPath(new URL('.', import.meta.url))
const root = resolve(here, '../..')
const { values } = parseArgs({ options: {
  base: { type: 'string', default: '44497d51' },
  out: { type: 'string', default: 'tmp/spell-atlas.html' },
} })
const output = resolve(values.out)
if (!/\.html$/iu.test(output)) throw new Error('Укажите файл .html для --out')
const git = (...args) => execFileSync('git', args, { cwd: root, maxBuffer: 32 * 1024 * 1024 })
const base = git('rev-parse', '--verify', '--end-of-options', values.base + '^{commit}').toString().trim()
const after = (path) => readFileSync(resolve(root, path))
const tree = git('ls-tree', '-r', base, '--', 'src', 'server', 'data', 'rust/data', 'public/assets/audio/combat')
const files = new Map(tree.toString().trim().split('\n').map(line => {
  const [meta, path] = line.split('\t')
  return [path, meta.split(' ')[2]]
}))
// Для неизменённых файлов сверяем идентификатор Git, чтобы не запускать
// отдельный процесс на каждую запись и каждый импорт.
function before(path) {
  if (existsSync(resolve(root, path))) {
    const raw = after(path)
    const bytes = path.endsWith('.ogg') ? raw : Buffer.from(raw.toString().replaceAll('\r\n', '\n'))
    const hash = createHash('sha1').update('blob ' + bytes.length + '\0').update(bytes).digest('hex')
    if (hash === files.get(path)) return bytes
  }
  return git('show', base + ':' + path)
}

// Два дерева модулей в одной сборке. Относительные импорты старого клиента
// остаются в старом дереве вплоть до данных, npm-пакеты (включая Three) общие.
const prefix = normalizePath(resolve(root, '.atlas-before')) + '/'
const entry = prefix + 'tools/spell-atlas/version.js'
const versions = {
  name: 'spell-atlas',
  enforce: 'pre',
  resolveId(id, importer) {
    if (id === 'atlas-before') return entry
    if (!importer?.startsWith(prefix) || !id.startsWith('.')) return
    const path = normalizePath(resolve(dirname(importer), id)).slice(prefix.length)
    for (const ext of ['', '.ts', '.tsx', '.js', '.mjs', '.json']) {
      if (files.has(path + ext)) return prefix + path + ext
    }
    throw new Error('Нет в базовой версии ' + path)
  },
  load(id) {
    if (id === entry) return after('tools/spell-atlas/version.js').toString()
    if (id.startsWith(prefix)) return before(id.slice(prefix.length)).toString()
  },
  transform(code, id) {
    // Поле и подписи берём из лаборатории без изменений в игровом клиенте.
    if (id.endsWith('/CombatEffectsLab.tsx')) return code + '\nexport { PREVIEW_CELLS, SOUND_LABELS }\n'
  },
}

const clips = {}
function soundtrack(read) {
  const manifest = JSON.parse(read('public/assets/audio/combat/manifest.json'))
  const assets = {}
  for (const { url } of Object.values(manifest.clips)) {
    if (!/^\/assets\/audio\/combat\/[\w-]+\.ogg$/u.test(url)) continue
    const bytes = read('public' + url)
    const key = createHash('sha256').update(bytes).digest('hex')
    clips[key] ??= bytes.toString('base64')
    assets[url] = key
  }
  return { manifest, assets }
}
const data = { tracks: [soundtrack(before), soundtrack(after)], clips }
const result = await build({
  root, configFile: false, envDir: false, publicDir: false, logLevel: 'warn',
  plugins: [versions],
  build: {
    write: false,
    lib: { entry: resolve(here, 'main.js'), formats: ['iife'], name: 'SpellAtlas' },
    rolldownOptions: { treeshake: { moduleSideEffects: false } },
  },
})
const chunks = [result].flat().flatMap(({ output }) => output.filter((item) => item.type === 'chunk'))
if (chunks.length !== 1) throw new Error('Ожидался один сценарий без внешних модулей')
const html = readFileSync(resolve(here, 'index.html'), 'utf8')
  .replace('<!--license-->', () => '<!--\n' + after('node_modules/three/LICENSE').toString() + '\n-->')
  .replace('<!--style-->', () => '<style>' + readFileSync(resolve(here, 'style.css'), 'utf8') + '</style>')
  .replace('<!--base-->', base.slice(0, 8))
  .replace('<!--script-->', () => '<script id="audio" type="application/json">' + JSON.stringify(data).replaceAll('<', '\\u003c') +
    '</script><script>' + chunks[0].code.replace(/<\/script/giu, '<\\/script') + '</script>')
mkdirSync(dirname(output), { recursive: true })
writeFileSync(output, html)
console.log(output, (Buffer.byteLength(html) / 1024 / 1024).toFixed(2) + ' МиБ', base.slice(0, 8))
