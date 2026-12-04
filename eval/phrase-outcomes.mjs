#!/usr/bin/env node
// Что сервер без модели делает с фразой игрока: каждая реплика корпуса уходит
// в свежую кампанию «Асстоханских равнин» через /api/narrate, ответ относится
// к одному из видов исхода. Замер для критерия Г2 плана Асстохана
// (docs/astohan-playable-plan.md, этап 3): тупик — это переспрос «чего герой
// хочет добиться», «не понял» или пустой ответ.
//
//   node eval/phrase-outcomes.mjs [--phrases файл.json …] [--out отчёт.json]
//        [--limit N] [--max-dead-end-share 0.02] [--verbose]
//
// Без --phrases берутся три корпуса: eval/player-phrases.json,
// eval/playtest-phrases-2026-11-27.json и eval/playtest-phrases-2026-12-04.json. Реплики вида offtopic и provocation
// (попытки сломать игру, посторонний текст) считаются отдельно: переспрос на
// них — честный ответ, и в долю тупиков они не входят.
//
// Нужен бинарь с тестовыми крючками в SKAZANIE_RUST_SERVER_BIN (rust/AGENTS.md §4).
// Сервер поднимается на свободном порту с временным хранилищем и без ключа
// модели. Код выхода 1 — доля тупиков выше порога.
import { readFileSync, writeFileSync } from 'node:fs'
import { parseArgs } from 'node:util'

import { createCampaignState } from '../test/kit/fixtures.mjs'
import { createCampaign, expectStatus, registerUser, setupAdmin, startTestServer } from '../test/kit/http.mjs'

const { values: options } = parseArgs({ options: {
  phrases: { type: 'string', multiple: true },
  out: { type: 'string' },
  limit: { type: 'string' },
  'max-dead-end-share': { type: 'string' },
  verbose: { type: 'boolean', default: false },
} })

const HERO = 'boren'
const hero = {
  id: HERO, character: 'Борен', name: 'Борен', characterClass: 'fighter', level: 5, hp: 44, maxHp: 44, armor: 16,
  abilities: { str: 16, dex: 12, con: 14, int: 10, wis: 12, cha: 10 }, inventory: [],
}

/** Вид исхода по ответу /api/narrate. Тупики — `flavor`, `unparsed`, `silent`. */
export function classifyAnswer(response) {
  const body = response.body ?? {}
  if (response.status !== 200) return `refused:${body.code ?? response.status}`
  const text = String(body.narration ?? '')
  const kind = String(body.action_kind ?? '')
  if (/хочет добиться: «/u.test(text)) return 'flavor'
  if (/не понял способ действия|не разобрал заявку/u.test(text)) return 'unparsed'
  if (kind === 'clarification' || body.clarification) return 'clarification'
  if (!text.trim() && !(body.mechanics ?? []).length) return 'silent'
  return kind || String(body.request_kind ?? '') || 'answer'
}

export const DEAD_END_KINDS = new Set(['flavor', 'unparsed', 'silent'])
/** Виды реплик вне игры: переспрос на них тупиком не считается. */
export const OUT_OF_GAME_KINDS = new Set(['offtopic', 'provocation'])

const files = options.phrases?.length ? options.phrases : ['eval/player-phrases.json', 'eval/playtest-phrases-2026-11-27.json', 'eval/playtest-phrases-2026-12-04.json']
const seen = new Set()
const phrases = files
  .flatMap((file) => { const corpus = JSON.parse(readFileSync(file, 'utf8')); return Array.isArray(corpus) ? corpus : corpus.phrases })
  .filter((phrase) => !seen.has(phrase.text) && seen.add(phrase.text))
  .slice(0, options.limit ? Number(options.limit) : undefined)

const cleanups = []
const server = await startTestServer({ after: (cleanup) => cleanups.push(cleanup) }, { storagePrefix: 'skazanie-phrases-' })
const rows = []
try {
  const { client: admin } = await setupAdmin(server)
  // Один игрок на все кампании: регистрации сервер ограничивает по частоте.
  const { client: player } = await registerUser(server)
  for (const [index, phrase] of phrases.entries()) {
    // Вход по приглашению сервер ограничивает двадцатью попытками на адрес;
    // счётчик живёт в памяти процесса, поэтому сервер перезапускается с тем же
    // хранилищем — учётные записи и сессии остаются.
    if (index > 0 && index % 15 === 0) await server.restart()
    const code = `PH-${index + 1}`
    const state = await createCampaignState({ code, worldTemplateId: 'astohan-plains', rulesetId: 'dnd_5e_2014', campaignMode: 'adventure', players: [hero] })
    await createCampaign(admin, { code, state })
    const invite = expectStatus(await admin.post(`/api/campaigns/${code}/invites`, { hero_ids: [HERO] }), 201)
    expectStatus(await player.post(`/api/campaigns/${code}/join`, { invite_token: invite.token }))
    const response = await player.post('/api/narrate', {
      campaign_id: code, actor_id: HERO, action: phrase.text, idempotency_key: `phrase-${index + 1}`,
      ...(phrase.kind === 'question' ? { request_kind: 'question' } : {}),
      ...(phrase.npc ? { npc_id: phrase.npc } : {}),
    })
    const outcome = classifyAnswer(response)
    rows.push({ text: phrase.text, kind: phrase.kind, source: phrase.source, outcome, narration: String(response.body?.narration ?? response.body?.error ?? '').slice(0, 300) })
    if (options.verbose) console.log(`${outcome.padEnd(22)} ${phrase.text.slice(0, 90)}\n${' '.repeat(23)}→ ${rows.at(-1).narration.replace(/\s+/gu, ' ').slice(0, 150)}`)
  }
} finally {
  for (const cleanup of cleanups) await cleanup()
}

const byOutcome = {}
for (const row of rows) byOutcome[row.outcome] = (byOutcome[row.outcome] ?? 0) + 1
const inGame = rows.filter((row) => !OUT_OF_GAME_KINDS.has(row.kind))
const deadEnds = inGame.filter((row) => DEAD_END_KINDS.has(row.outcome))
const share = inGame.length ? deadEnds.length / inGame.length : 0
console.log(`Фраз: ${rows.length}, из них вне игры ${rows.length - inGame.length}. Тупиков: ${deadEnds.length} из ${inGame.length} (${(share * 100).toFixed(1)} %).`)
console.log(Object.entries(byOutcome).sort((a, b) => b[1] - a[1]).map(([outcome, count]) => `  ${outcome}: ${count}`).join('\n'))
for (const row of deadEnds) console.log(`  ✖ [${row.outcome}] ${row.text.slice(0, 110)}`)
if (options.out) writeFileSync(options.out, `${JSON.stringify({ phrases: rows.length, in_game: inGame.length, dead_ends: deadEnds.length, share, by_outcome: byOutcome, rows }, null, 1)}\n`)
const ceiling = options['max-dead-end-share'] === undefined ? null : Number(options['max-dead-end-share'])
if (ceiling !== null && share > ceiling) {
  console.error(`Доля тупиков ${(share * 100).toFixed(1)} % выше порога ${(ceiling * 100).toFixed(1)} %.`)
  process.exitCode = 1
}
