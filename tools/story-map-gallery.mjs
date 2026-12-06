#!/usr/bin/env node
/**
 * Статический атлас проверенных сюжетных карт.
 *
 * Единственный входной контракт — assessment.json со строками `{ id, seed,
 * label, location, description, checks, beforeProblems, afterProblems }` и
 * папка frames с двумя файлами `{id}-{seed}-before.webp` и
 * `{id}-{seed}-after.webp` для каждой строки. Карты и старые JSON-форматы
 * здесь намеренно не читаются. Кадры штатного клиента открываются через
 * file://, а клик по кадру открывает полноразмерный WebP.
 *
 *   node tools/story-map-gallery.mjs \
 *     --assessment tmp/story-map-survey/assessment.json \
 *     --frames C:/.../story-maps/frames \
 *     --models C:/.../story-maps/models.html \
 *     --output C:/.../story-maps/atlas/index.html
 */
import { existsSync } from 'node:fs'
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(fileURLToPath(new URL('../', import.meta.url)))

/** @param {unknown} value */
function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/** @param {unknown} value */
function text(value) {
  return typeof value === 'string' ? value : value == null ? '' : String(value)
}

/** @param {unknown} value */
function html(value) {
  return text(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

/** @param {unknown} value */
function scriptJson(value) {
  return JSON.stringify(value)
    .replaceAll('<', '\\u003c')
    .replaceAll('>', '\\u003e')
    .replaceAll('&', '\\u0026')
}

/** @param {unknown} value */
function array(value) {
  return Array.isArray(value) ? value : []
}

/** @param {unknown} value */
function problemCodes(value) {
  const items = Array.isArray(value)
    ? value
    : isRecord(value)
      ? Object.values(value).flatMap((part) => Array.isArray(part) ? part : [])
      : []
  return [...new Set(items.map((item) => text(item?.code ?? item?.id ?? item)).filter(Boolean))]
}

/** @param {any} row */
function sceneType(row) {
  const label = text(row.label)
  const slash = label.indexOf(' / ')
  return slash > 0 ? label.slice(0, slash) : label.split(' · ')[0] || 'Сцена'
}

/** @param {any} raw @param {number} index */
function normalizeRow(raw, index) {
  if (!isRecord(raw)) throw new Error(`assessment.rows[${index}] должен быть объектом`)
  const id = text(raw.id)
  const seed = text(raw.seed)
  const label = text(raw.label || raw.location || id)
  if (!id || !seed || !label) throw new Error(`assessment.rows[${index}] требует id, seed и label`)
  const checks = array(raw.checks).map((check, checkIndex) => {
    if (!isRecord(check) || !text(check.label)) throw new Error(`assessment.rows[${index}].checks[${checkIndex}] требует label`)
    if (typeof check.before !== 'boolean' || typeof check.after !== 'boolean') {
      throw new Error(`assessment.rows[${index}].checks[${checkIndex}] требует boolean before и after`)
    }
    return {
      kind: text(check.kind),
      absent: Boolean(check.absent),
      label: text(check.label),
      before: check.before,
      after: check.after,
      oldCount: Number.isFinite(Number(check.oldCount)) ? Number(check.oldCount) : 0,
      nextCount: Number.isFinite(Number(check.nextCount)) ? Number(check.nextCount) : 0,
    }
  })
  if (!checks.length) throw new Error(`assessment.rows[${index}] не содержит checks`)
  return {
    id,
    seed,
    label,
    location: text(raw.location),
    description: text(raw.description),
    type: sceneType(raw),
    checks,
    beforeProblems: problemCodes(raw.beforeProblems),
    afterProblems: problemCodes(raw.afterProblems),
  }
}

/** @param {string} assessmentFile */
async function loadAssessment(assessmentFile) {
  const raw = JSON.parse(await readFile(assessmentFile, 'utf8').then((value) => value.replace(/^\uFEFF/u, '')))
  if (!isRecord(raw) || !Array.isArray(raw.rows)) throw new Error('assessment.json должен содержать массив rows')
  const rows = raw.rows.map(normalizeRow)
  const keys = new Set()
  for (const row of rows) {
    const key = `${row.id}\u0000${row.seed}`
    if (keys.has(key)) throw new Error(`Повтор строки assessment: ${row.id} / ${row.seed}`)
    keys.add(key)
  }
  return rows
}

/** @param {any[]} rows @param {string} framesDir */
function missingFrames(rows, framesDir, beforeDir) {
  const missing = []
  for (const row of rows) {
    for (const stage of ['before', 'after']) {
      const file = join(stage === 'before' ? beforeDir : framesDir, `${row.id}-${row.seed}-${stage}.webp`)
      if (!existsSync(file)) missing.push(file)
    }
  }
  return missing
}

/** @param {string} file @param {string} outputDir */
function relativeUrl(file, outputDir) {
  let url = relative(outputDir, file).replaceAll('\\', '/')
  if (!url.startsWith('.')) url = `./${url}`
  return encodeURI(url)
}

/** @param {any[]} rows @param {string} framesDir @param {string} outputDir @param {string|undefined} modelsFile */
function viewRows(rows, framesDir, outputDir, modelsFile, beforeDir) {
  const models = modelsFile && existsSync(modelsFile) ? relativeUrl(modelsFile, outputDir) : ''
  return rows.map((row) => ({
    id: row.id,
    seed: row.seed,
    label: row.label,
    location: row.location,
    type: row.type,
    description: row.description,
    checks: row.checks,
    beforeProblems: row.beforeProblems,
    afterProblems: row.afterProblems,
    beforeFrame: relativeUrl(join(beforeDir, `${row.id}-${row.seed}-before.webp`), outputDir),
    afterFrame: relativeUrl(join(framesDir, `${row.id}-${row.seed}-after.webp`), outputDir),
    models,
  }))
}

/** @param {any[]} rows @param {string} framesDir @param {string} outputDir @param {string|undefined} modelsFile */
function documentHtml(rows, framesDir, outputDir, modelsFile, beforeDir = framesDir) {
  const view = viewRows(rows, framesDir, outputDir, modelsFile, beforeDir)
  const types = [...new Set(view.map((row) => row.type))].sort((a, b) => a.localeCompare(b, 'ru'))
  const first = Math.max(0, view.findIndex((row) => row.id === 'neutral-oasis-description'))
  const modelsLink = modelsFile && existsSync(modelsFile)
    ? '<a class="models-link" id="models-link" target="_blank" rel="noreferrer">Открыть контакт-лист 3D-моделей</a>'
    : ''
  return `<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Сюжетные карты · сравнение</title><style>
:root { color-scheme:light; --ink:#25231f; --muted:#6d6a61; --paper:#f3f0e8; --panel:#fffdf8; --line:#d5cfc2; --accent:#873d2e; --accent-soft:#f0d7cb; --ok:#2d6846; --ok-soft:#e0efe2; --bad:#9a382b; --bad-soft:#fff0eb}
* { box-sizing:border-box}
body { margin:0; background:var(--paper); color:var(--ink); font:15px/1.45 system-ui,sans-serif}
.shell { max-width:1480px; margin:auto; padding:32px 28px 72px}
.masthead { display:grid; grid-template-columns:1.25fr .75fr; gap:28px; align-items:end; border-bottom:1px solid var(--line); padding-bottom:24px}
.eyebrow { margin:0 0 7px; color:var(--accent); font-size:11px; font-weight:700; letter-spacing:.11em; text-transform:uppercase}
.masthead h1 { margin:0; max-width:800px; font:500 clamp(32px,5vw,58px)/.98 Georgia,serif; letter-spacing:-.03em}
.lede { margin:15px 0 0; max-width:680px; color:var(--muted); font-size:16px}
.provenance { justify-self:end; max-width:370px; color:var(--muted); font-size:12px}
.controls { display:flex; flex-wrap:wrap; gap:12px; align-items:center; margin:24px 0}
.controls label { color:var(--muted); font-size:13px}
.controls select,.controls input { height:38px; border:1px solid var(--line); border-radius:3px; background:var(--panel); color:var(--ink); padding:0 10px}
.controls input { min-width:260px; flex:1}
.controls select { min-width:220px}
.hint { margin-left:auto; color:var(--muted); font-size:12px}
.scene { background:var(--panel); border:1px solid var(--line); box-shadow:0 12px 30px #2c22150d}
.scene-head { display:flex; justify-content:space-between; gap:20px; padding:22px 24px; border-bottom:1px solid var(--line)}
.scene-head h2 { margin:0; font:500 29px/1.05 Georgia,serif}
.description { max-width:900px; margin:9px 0 0; color:var(--muted)}
.scene-meta { min-width:170px; text-align:right; color:var(--muted); font-size:12px}
.scene-meta strong { display:block; color:var(--accent); font:500 29px/1 Georgia,serif}
.compare { display:grid; grid-template-columns:1fr 1fr; gap:1px; background:var(--line)}
.column { min-width:0; padding:20px; background:var(--panel)}
.column h3 { margin:0 0 10px; font-size:15px}
.column h3 span { float:right; color:var(--muted); font-size:11px; font-weight:400}
.frame { display:block; position:relative; background:#282722; border:1px solid #62584c}
.frame img { display:block; width:100%; height:auto; max-height:620px; object-fit:contain; cursor:zoom-in}
.audit { margin:12px 0 0; color:var(--muted); font-size:12px}
.criteria { display:flex; flex-wrap:wrap; gap:6px; margin:13px 0 0; padding:0; list-style:none}
.criteria li { padding:4px 6px; border:1px solid var(--line); font-size:11px}
.criteria li.ok { border-color:#b8d5be; background:var(--ok-soft); color:var(--ok)}
.criteria li.bad { border-color:#e4c3b9; background:var(--bad-soft); color:var(--bad)}
.criteria small { margin-left:4px}
.models-link { display:inline-block; margin-top:12px; color:var(--accent)}
.missing { margin-top:22px; padding:12px; border:1px solid #e4c3b9; background:var(--bad-soft); color:var(--bad); font-size:12px}
.hidden { display:none!important}
@media(max-width:850px) { .masthead { grid-template-columns:1fr}
.provenance { justify-self:start}
.compare { grid-template-columns:1fr}
.scene-meta { text-align:left}
}
@media(max-width:620px) { .shell { padding:22px 14px 52px}
.scene-head { padding:17px 14px; display:block}
.scene-meta { margin-top:14px}
.column { padding:15px}
}

</style></head><body><main class="shell"><header class="masthead"><div><p class="eyebrow">Story map survey · до / после</p><h1>Проверяем карту сценой, seed и кадром</h1><p class="lede">Выберите конкретную локацию и seed. Обе картинки пришли из одного запуска клиента, а критерии под ними — из проверенного assessment.</p></div><p class="provenance">${rows.length} пар сцен · ${types.length} типов<br>Рисованный стиль клиента, 28 px/клетку, туман раскрыт.<br>Кадры проверены перед сборкой атласа.</p></header><div class="controls"><label for="scene">Локация и seed</label><select id="scene">${view.map((row, i) => `<option value="${i}"${i === first ? ' selected' : ''}>${html(row.label)} · ${html(row.seed)}</option>`).join('')}</select><label for="type">Тип</label><select id="type"><option value="">Все</option>${types.map((type) => `<option value="${html(type)}">${html(type)}</option>`).join('')}</select><input id="search" type="search" placeholder="Поиск по названию" autocomplete="off"><span class="hint" id="hint"></span></div><article class="scene" id="scene-card"><header class="scene-head"><div><p class="eyebrow" id="scene-type"></p><h2 id="scene-label"></h2><p class="description" id="scene-description"></p></div><div class="scene-meta"><strong id="scene-score"></strong><span>критериев выполнено после</span></div></header><div class="compare"><section class="column"><h3>До <span id="before-meta"></span></h3><a class="frame" id="before-frame" target="_blank" rel="noreferrer"></a><p class="audit" id="before-audit"></p><ul class="criteria" id="before-criteria"></ul></section><section class="column"><h3>После <span id="after-meta"></span></h3><a class="frame" id="after-frame" target="_blank" rel="noreferrer"></a><p class="audit" id="after-audit"></p><ul class="criteria" id="after-criteria"></ul></section></div></article><p class="missing hidden" id="missing"></p>${modelsLink}</main><script>
const rows = ${scriptJson(view)}
const initialIndex = ${first}
const element = id => document.getElementById(id)
const sceneSelect = element('scene')
const typeSelect = element('type')
const search = element('search')
const modelsLink = element('models-link')
if (modelsLink && rows[0]?.models) modelsLink.href = rows[0].models

function showPanel(row, stage) {
  const before = stage === 'before'
  const frame = element(stage + '-frame')
  const image = new Image()
  image.src = before ? row.beforeFrame : row.afterFrame
  image.alt = row.label + (before ? ' до изменений' : ' после изменений')
  frame.href = image.src
  frame.replaceChildren(image)
  const problems = before ? row.beforeProblems : row.afterProblems
  element(stage + '-audit').textContent = problems.length ? problems.join(', ') : 'Структура и программа прошли проверку'
  const met = row.checks.filter(check => check[stage]).length
  element(stage + '-meta').textContent = met + '/' + row.checks.length
  const criteria = row.checks.map(check => {
    const item = document.createElement('li')
    item.className = check[stage] ? 'ok' : 'bad'
    const count = before ? check.oldCount : check.nextCount
    item.textContent = (check[stage] ? '✓ ' : '× ') + (check.absent ? 'Отсутствие ' : '') + check.label + ' · ' + count
    return item
  })
  element(stage + '-criteria').replaceChildren(...criteria)
}

function render() {
  const row = rows[Number(sceneSelect.value)]
  element('scene-type').textContent = row.type + ' · ' + row.seed
  element('scene-label').textContent = row.label
  element('scene-description').textContent = row.description
  element('scene-score').textContent = row.checks.filter(check => check.after).length + '/' + row.checks.length
  showPanel(row, 'before')
  showPanel(row, 'after')
}

function filterRows() {
  const needle = search.value.trim().toLocaleLowerCase('ru')
  const options = []
  for (const [index, row] of rows.entries()) {
    if (typeSelect.value && row.type !== typeSelect.value) continue
    const title = [row.label, row.location, row.description].join(' ').toLocaleLowerCase('ru')
    if (needle && !title.includes(needle)) continue
    options.push(new Option(row.label + ' · ' + row.seed, String(index)))
  }
  const preferred = sceneSelect.value || String(initialIndex)
  sceneSelect.replaceChildren(...options)
  if (options.some(option => option.value === preferred)) sceneSelect.value = preferred
  document.querySelector('.scene').hidden = !options.length
  element('hint').textContent = options.length ? 'Найдено пар: ' + options.length : 'Совпадений нет'
  if (options.length) render()
}
sceneSelect.addEventListener('change', render)
typeSelect.addEventListener('change', filterRows)
search.addEventListener('input', filterRows)
filterRows()
</script></body></html>`
}

/** @param {string[]} argv */
function parseOptions(argv) {
  const values = { assessment: '', frames: '', 'before-frames': '', models: '', output: '' }
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index]
    if (argument === '--help') {
      process.stdout.write('Использование: node tools/story-map-gallery.mjs --assessment assessment.json --frames frames --output atlas/index.html [--before-frames old] [--models models.html]\n')
      process.exit(0)
    }
    if (!['--assessment', '--frames', '--before-frames', '--models', '--output'].includes(argument)) throw new Error(`Неизвестный аргумент: ${argument}`)
    const value = argv[++index]
    if (!value || value.startsWith('--')) throw new Error(`${argument} требует значения`)
    values[argument.slice(2)] = resolve(value)
  }
  for (const required of ['assessment', 'frames', 'output']) if (!values[required]) throw new Error(`Нужен аргумент --${required}`)
  return values
}

async function main() {
  const options = parseOptions(process.argv.slice(2))
  if (!(await stat(options.frames)).isDirectory()) throw new Error(`Папка кадров не найдена: ${options.frames}`)
  const rows = await loadAssessment(options.assessment)
  const beforeDir = options['before-frames'] || options.frames
  const missing = missingFrames(rows, options.frames, beforeDir)
  if (missing.length) throw new Error(`Не хватает кадров (${missing.length}):\n${missing.map((file) => `- ${file}`).join('\n')}`)
  const outputDir = resolve(options.output, '..')
  const models = options.models || join(options.frames, '..', 'models.html')
  await mkdir(outputDir, { recursive: true })
  await writeFile(options.output, documentHtml(rows, options.frames, outputDir, models, beforeDir), 'utf8')
  process.stdout.write(`Атлас: ${options.output}\nПар: ${rows.length}; кадров: ${rows.length * 2}\n`)
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) main().catch((error) => { process.stderr.write(`${error.message}\n`); process.exitCode = 1 })

export { documentHtml, loadAssessment, normalizeRow }
