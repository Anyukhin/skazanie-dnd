import { prepareTurn, readUtterance, responseFormat } from './mill-ai-context.mjs'
import { millCast } from './mill-ai-cast.mjs'
import { readFile } from 'node:fs/promises'
import { isAbsolute } from 'node:path'
import * as tls from 'node:tls'
import { parseEnv } from 'node:util'

const endpoint = 'https://routerai.ru/api/v1'
const model = 'openai/gpt-6-luna'

export async function millKey(file) {
  let env = process.env
  if (file) {
    // Путь задаёт запускающий процесс. Не ищем файлы в каталоге прогулки.
    if (!isAbsolute(file)) return ''
    try {
      env = parseEnv(await readFile(file, 'utf8'))
    } catch { return '' }
  }
  if (env.ROUTERAI_BASE_URL && env.ROUTERAI_BASE_URL.replace(/\/$/, '') !== endpoint) return ''
  return env.ROUTERAI_API_KEY?.trim() || ''
}

export function trustSystemRoots() {
  if (tls.setDefaultCACertificates && tls.getCACertificates) {
    tls.setDefaultCACertificates([...tls.getCACertificates('default'), ...tls.getCACertificates('system')])
  }
}

async function boundedJson(stream, max) {
  const chunks = []
  let size = 0
  for await (const chunk of stream) {
    size += chunk.length
    if (size > max) throw new RangeError()
    chunks.push(chunk)
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}

export function createMillAi({ key, origin, registry = millCast, fetchImpl = fetch, timeout = 18000 }) {
  let busy = false
  let next = 0
  return async function answer(req, res) {
    const reply = (status, data = {}) => {
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
      res.end(JSON.stringify(data))
    }
    if (req.method !== 'POST' || req.headers.origin !== origin || 'http://' + req.headers.host !== origin) return reply(403)
    if (!/^application\/json(?:;\s*charset=utf-8)?$/i.test(req.headers['content-type'] ?? '')) return reply(415)
    if (!key) return reply(503)
    const size = Number(req.headers['content-length'])
    if (!Number.isSafeInteger(size) || size < 1 || size > 16384) return reply(413)
    let turn
    try { turn = prepareTurn(registry, await boundedJson(req, 16384)) } catch { return reply(400) }
    if (!turn) return reply(400)
    if (busy || Date.now() < next) return reply(429)
    busy = true
    next = Date.now() + 1800
    const cancel = new AbortController()
    res.on('close', () => cancel.abort())
    const signal = AbortSignal.any([cancel.signal, AbortSignal.timeout(timeout)])
    try {
      const response = await fetchImpl(endpoint + '/chat/completions', {
        method: 'POST', redirect: 'error', signal,
        headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model, messages: turn.messages, response_format: responseFormat, reasoning: { enabled: false }, max_tokens: 240, stream: false }),
      })
      if (!response.ok) {
        await response.body?.cancel()
        return reply(response.status === 429 ? 429 : 502)
      }
      const result = await boundedJson(response.body, 65536)
      const text = result.choices?.[0]?.message?.content?.trim()
      const cost = Number(result.usage?.cost ?? NaN)
      if (!text || text.includes(key) || result.choices[0].finish_reason === 'length') return reply(502)
      return reply(200, { ...readUtterance(turn, text), cost: Number.isFinite(cost) && cost >= 0 ? cost : null })
    } catch {
      if (!res.destroyed) reply(signal.aborted ? 504 : 502)
    } finally { busy = false }
  }
}
