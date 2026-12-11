// Сравнение версий Рассказчика на статичных видимых исходах. Обе сборки
// работают через один общий бюджет, включая правки и оборванные обращения.
import { createHash } from 'node:crypto'
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { once } from 'node:events'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { startAstohanBudgetRouter } from './astohan-model-budget.mjs'
import { cases } from './narrator-table-cases.mjs'

export const casesHash = createHash('sha256').update(JSON.stringify(cases)).digest('hex')

export async function renderTable(binary, router, config, sample = cases) {
  const local = new URL(router.baseUrl)
  if (local.hostname !== '127.0.0.1' || local.protocol !== 'http:') throw new Error('Нужен локальный бюджетный шлюз')
  const env = {
    STAND_PORT: local.port,
    STAND_TOKEN: router.standKey,
    DND_AI_MODEL: config.DND_AI_MODEL,
    DND_AI_MAX_TOKENS: config.DND_AI_MAX_TOKENS,
    DND_AI_MODEL_TIMEOUT_MS: config.DND_AI_MODEL_TIMEOUT_MS,
  }
  for (const key of ['PATH', 'SystemRoot', 'TEMP', 'TMP', 'TMPDIR']) {
    if (process.env[key]) env[key] = process.env[key]
  }
  const child = spawn(resolve(binary), [], {
    windowsHide: true, timeout: (sample.length + 1) * 30_000, env,
    stdio: ['pipe', 'pipe', 'ignore'],
  })
  // Ошибка запуска или досрочное завершение не должны прерывать закрытие
  // шлюза и сверку уже отправленных запросов.
  const finished = once(child, 'close').catch(() => [null])
  child.stdin.on('error', () => child.kill())
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
  const rows = []
  try {
    for (const scene of sample) {
      const cursor = router.checkpoint()
      child.stdin.write(JSON.stringify(scene) + '\n')
      const line = await lines.next()
      if (line.done) throw new Error('Стенд не вернул реплику')
      const row = JSON.parse(line.value)
      if (row.id !== scene.id) throw new Error('Стенд вернул чужую сцену')
      rows.push(row)
      // Не тратим остаток бюджета при отказе шлюза или недоступности облака.
      if (router.stopReason(cursor) || row.error || router.report().exceeded_quote) break
    }
  } finally {
    child.stdin.end()
    const [exitCode] = await finished
    if (exitCode !== 0) throw new Error('Стенд прервался')
  }
  return rows
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [mode, ...binaries] = process.argv.slice(2)
  if (mode !== '--live' || !binaries.length) throw new Error('Для живого замера нужны --live и пути к сборкам narrator_table')
  const config = process.env
  if (!config.DND_AI_MODEL || !Number(config.DND_AI_MAX_TOKENS) || !Number(config.DND_AI_MODEL_TIMEOUT_MS)) {
    throw new Error('Не заданы игровая модель, лимит токенов или срок ответа')
  }
  const router = await startAstohanBudgetRouter({
    liveKey: config.ROUTERAI_API_KEY, upstream: config.ROUTERAI_BASE_URL || undefined, reserveBy: 'request',
  })
  const waves = []
  try {
    for (const binary of binaries) {
      const rows = await renderTable(binary, router, config)
      waves.push(rows)
      if (rows.length !== cases.length || rows.some(row => row.error) || router.report().exceeded_quote) break
    }
  } finally {
    await router.close()
    if (waves.length !== binaries.length || waves.some(rows => rows.length !== cases.length || rows.some(row => row.error))) process.exitCode = 1
    console.log(JSON.stringify({ casesHash, waves, budget: router.report() }, null, 2))
  }
}
