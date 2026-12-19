// После pnpm build, с SKAZANIE_RUST_SERVER_BIN (test-hooks). Два игрока в разных origin.
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { withBrowser, wait } from '../.agent-tasks/browser.mjs'
import { REPO_ROOT, addPlayer, createCampaign, expectStatus, setupAdmin, startTestServer } from '../test/kit/http.mjs'
import { createCampaignState, normalizeCampaignState, replayEvents, scenarioClueFactId, scenarioSecretsFor } from '../test/kit/fixtures.mjs'

const output = resolve(REPO_ROOT, process.env.DIALOGUE_REPORT_DIR || 'tmp/taste26/dialogue-features')
const code = 'COURT-ADVICE'
const players = ['Мирт', 'Лиса'].map((character, i) => ({
  id: i ? 'lisa' : 'mirt', character, name: character, characterClass: 'fighter', level: 7,
  hp: 60, maxHp: 60, armor: 16, abilities: { str: 16, dex: 10, con: 14, int: 9, wis: 14, cha: 10 }, inventory: [],
}))
const cleanup = []
const options = state => state.scene_dialogues['astohan-ares'].options
const room = async client => expectStatus(await client.get('/api/rooms/' + code)).state
const replies = '.npc-dialogue-options li'
const log = []
let foreground
async function front(page) {
  await page.command('Page.bringToFront')
  foreground = page
}
let recording = false
async function record(pages) {
  const folder = resolve(output, 'frames-' + Date.now())
  await mkdir(folder, { recursive: true })
  console.log(folder)
  let frame = 0
  while (recording) {
    const start = Date.now()
    const active = pages.indexOf(foreground)
    if (active >= 0) {
      const { data } = await pages[active].command('Page.captureScreenshot', { format: 'jpeg', quality: 85 })
      await writeFile(resolve(folder, String(frame++).padStart(5, '0') + '.jpg'), Buffer.from(data, 'base64'))
    }
    await wait(Math.max(0, 200 - (Date.now() - start)))
  }
}
let footage
async function setup(server) {
  const { client: gm } = await setupAdmin(server)
  const base = await normalizeCampaignState(await createCampaignState({
    code, worldTemplateId: 'astohan-plains', campaignMode: 'adventure', rulesetId: 'dnd_5e_2014', players,
  }))
  // Приватное показание Гедрика и страница из журнала, как в astohan-court-api.
  const secret = (await scenarioSecretsFor(base, 'astohan-quiet-watch-camp')).find(s => s.clue_id === 'camp-gedrik')
  base.worldMemory.facts.push({ id: secret.fact_id, subject_id: 'astohan-gedrik', predicate: 'gm_secret',
    summary: secret.clue, status: 'active', visibility: 'gm_only' })
  const seed = await Promise.all(['camp-gedrik', 'stormberg-journal-page'].map(async clue => ({
    event_type: 'KnowledgeRevealed', event_id: 'court-' + clue, actor_id: 'mirt', target_ids: ['mirt'], visibility: 'specific_player',
    payload: { fact_id: await scenarioClueFactId({ id: 'astohan-dragon-hunt' }, clue), source_kind: 'npc', source_event_ids: [clue] },
  })))
  const state = await replayEvents(base, seed)
  await createCampaign(gm, { code, state: { ...state, ares_departure_required: true, locationMaps: undefined, messages: [], battleLog: [] } })
  return Promise.all(players.map(async p => (await addPlayer(server, gm, code, { heroIds: [p.id] })).client))
}

async function click(page, selector, text = '') {
  await front(page)
  const locate = (selector, text) => {
    const node = [...document.querySelectorAll(selector)].find(el =>
      el.getClientRects().length && !el.disabled && el.textContent.includes(text))
    if (!node) return null
    node.scrollIntoView({ block: 'center', inline: 'nearest' })
    const box = node.getBoundingClientRect()
    const x = box.left + box.width / 2, y = box.top + box.height / 2
    return node.contains(document.elementFromPoint(x, y)) ? { x, y } : null
  }
  await page.waitFor(locate, { args: [selector, text], label: selector + ' ' + text, timeoutMs: 18000 })
  const point = await page.evaluate(locate, selector, text)
  assert.ok(point)
  for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) {
    await page.command('Input.dispatchMouseEvent', { type, ...point, button: 'left', clickCount: 1 })
  }
}
async function shot(page, file) {
  await front(page)
  await wait(450)
  await page.screenshot(resolve(output, file + '.png'), { fullPage: false })
  console.log(file)
}
async function open(page, origin, client) {
  await front(page)
  await page.command('Network.enable')
  const split = client.cookie.indexOf('=')
  await page.command('Network.setCookie', { name: client.cookie.slice(0,split), value: client.cookie.slice(split+1), url: origin, httpOnly: true })
  page.on('Network.requestWillBeSent', ({ request }) => {
    const { pathname, origin: source } = new URL(request.url)
    if (request.method === 'POST' && source === origin && pathname.startsWith('/api/') && !pathname.endsWith('/ambient')) {
      log.push(pathname)
    }
  })
  await page.navigate(origin + '/?room=' + code)
  const king = '.neutral-token[data-actor-id="astohan-ares"]'
  const skip = '.sp-skip, .royal-audience[open] [title*="Пропустить"], .audio-mixer-done'
  await page.waitForSelector(skip + ', ' + king, { timeoutMs: 45000 })
  let ready = 0
  for (let i = 0; i < 100 && ready < 4; i++) {
    await wait(300)
    if (await page.evaluate(s => !!document.querySelector(s), skip)) {
      await page.click(skip)
      ready = 0
    } else if (await page.evaluate(s => !!document.querySelector(s), king)) ready++
  }
  await page.waitForSelector(king)
  console.log('Двор', origin)
}
async function test(browser, server, clients, own, other) {
  const a = browser.page(0), b = browser.page(1)
  await open(b, server.baseUrl, clients[1])
  await open(a, server.baseUrl.replace('127.0.0.1', 'localhost'), clients[0])
  await a.click('.neutral-token[data-actor-id="astohan-ares"]')
  await click(a, '.merchant-approach-confirm, .npc-menu-primary')
  await a.waitForSelector(replies)
  recording = process.argv.includes('--record')
  if (recording) footage = record([a, b])
  await click(a, '.dialogue-advice button', 'Спросить совета · Лиса')
  const inbox = '.advice-inbox button[data-option-id]'
  await front(b)
  await b.waitForSelector(inbox)
  const shown = await b.evaluate(s => [...document.querySelectorAll(s)].map(el => [el.dataset.optionId, el.textContent]), inbox)
  for (const [id,label] of shown) {
    assert.equal(options(other).find(o => o.id === id)?.label, label)
    assert.ok(options(own).some(o => o.id === id))
  }
  const eyes = options(other).find(o => o.id === 'vulkanis-eyes')
  assert.equal(eyes.check.dc, 17)
  assert.equal(shown.length, 13)
  const controls = async labels => {
    await b.waitFor(expected => {
      const buttons = [...document.querySelectorAll('.advice-controls button')]
      return buttons.length === expected.length && buttons.every((btn, i) => {
        const r = btn.getBoundingClientRect()
        return !btn.disabled && btn.innerText === expected[i] && r.top >= 0 && r.bottom <= innerHeight &&
          btn.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2))
      })
    }, { args: [labels], label: labels.join(', ') })
  }
  await controls(['Отказаться'])
  await shot(b, '01-inbox')
  await click(b, inbox, eyes.label)
  await controls(['Отозвать совет', 'Отказаться'])
  assert.ok(await b.evaluate(() => document.querySelector('.advice-options').scrollTop > 0))
  await shot(b, '01-selected')
  const status = text => a.waitFor(t => document.querySelector('.dialogue-advice [role=status]')?.textContent.includes(t), { args: [text], label: text })
  await front(a)
  await status(eyes.label)
  await shot(a, '02-advice')
  assert.deepEqual(options(await room(clients[0])), options(own))
  await click(b, '.advice-inbox button', 'Отозвать совет')
  await front(a)
  await status('Ждём совета')
  await front(b)
  await controls(['Отказаться'])
  await click(b, '.advice-inbox button', 'Отказаться')
  await front(a)
  await a.waitFor(() => document.querySelector('.dialogue-advice button')?.textContent.includes('Спросить совета'))
  assert.deepEqual(options(await room(clients[0])), options(own))
  const suggest = async label => {
    await click(a, '.dialogue-advice button', 'Спросить совета · Лиса')
    await click(b, inbox, label)
    await front(a)
    await status(label)
  }
  const task = options(other).find(o => o.id === 'task')
  await suggest(task.label)
  await click(a, '.dialogue-advice button', 'Отклонить совет')
  await b.waitFor(() => !document.querySelector('.advice-inbox'))
  assert.deepEqual(options(await room(clients[0])), options(own))
  await suggest(eyes.label)
  const beforeFocus = log.length
  await click(a, '.advice-show', 'Показать реплику')
  await a.waitFor(id => {
    const button = document.activeElement
    const box = button.getBoundingClientRect()
    return button.dataset.dialogueOption === id &&
      button.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2))
  }, { args: [eyes.id], label: 'Фокус на предложенной реплике' })
  await shot(a, '02-focus')
  assert.deepEqual(log.slice(beforeFocus), [])
  assert.deepEqual(options(await room(clients[0])), options(own))
  const index = await a.evaluate((s,label) => [...document.querySelectorAll(s)].findIndex(el => el.textContent.includes(label)), replies, eyes.label)
  assert.ok(index >= 0)
  const item = replies + ':nth-child(' + (index + 1) + ')'
  const count = log.length
  await click(a, item + ' .dialogue-preview summary')
  await a.waitForSelector(item + ' .dialogue-preview[open] strong')
  const preview = await a.evaluate(s => document.querySelector(s + ' .dialogue-preview strong').innerText, item)
  assert.ok(preview.includes(String(options(own).find(o => o.id === eyes.id).check.preview.required_roll)))
  await shot(a, '03-preview')
  assert.deepEqual(log.slice(count), [])
  assert.deepEqual(options(await room(clients[0])), options(own))
  await click(a, item + ' button', eyes.label)
  await a.waitForSelector('.dice-cinematic--result')
  await shot(a, '03-roll')
  await click(a, '.dice-cinematic__continue', 'Продолжить')
  await wait(1200)
  if (!await a.evaluate(() => !!document.querySelector('.cinematic-history-toggle'))) {
    await a.click('.neutral-token[data-actor-id="astohan-ares"]')
    await click(a, '.merchant-approach-confirm, .npc-menu-primary')
  }
  await click(a, '.cinematic-history-toggle')
  await click(a, '.cinematic-history .dialogue-breakdown summary')
  await a.waitForSelector('.dialogue-breakdown[open] strong')
  await shot(a, '04-result')
  const history = await a.evaluate(() => document.querySelector('.cinematic-history').innerText)
  assert.ok(history.includes(eyes.label))
  const detail = state => state.social.conversations.find(row => row.hero_id === 'mirt' && row.player_message === eyes.label)?.check_breakdown
  const recorded = detail(await room(clients[0]))
  assert.equal(recorded.dc, 17)
  assert.equal(detail(await room(clients[1])), undefined)
  assert.ok(history.includes('= ' + recorded.total))
  assert.match(history, /СЛ 17/u)
  await click(a, '.cinematic-history .dialogue-evidence summary')
  await click(a, '.cinematic-history .dialogue-evidence button', 'Закрепить')
  await a.waitForSelector('.cinematic-history .dialogue-evidence [aria-pressed=true]')
  await shot(a, '05-bookmark')
  await click(a, '.cinematic-history-toggle')
  await click(a, '.cinematic-actions .dialogue-evidence summary', 'Сослаться')
  const cite = '.cinematic-actions .dialogue-evidence section button'
  await a.waitForSelector(cite)
  const claim = options(await room(clients[0])).find(o => o.id === 'accuse')
  await shot(a, '06-proof')
  await click(a, cite, claim.label)
  await a.waitForSelector('.dice-cinematic--result')
  await shot(a, '06-roll')
  await click(a, '.dice-cinematic__continue', 'Продолжить')
  await wait(1200)
  const after = await room(clients[0])
  assert.ok(!options(after).some(o => o.id === 'accuse'))
  assert.ok(after.social.conversations.some(row => row.hero_id === 'mirt' && row.player_message === claim.label))
  await shot(a, '07-hearing')
  await writeFile(resolve(output, 'checks.json'), JSON.stringify({ shown, preview, recorded, history, log, claim: claim.label }, null, 2))
}

await mkdir(output, { recursive: true })
try {
  const server = await startTestServer({ after: fn => cleanup.push(fn) }, {
    env: { DND_DATA_DIR: process.env.DND_DATA_DIR || REPO_ROOT }, storagePrefix: 'skazanie-dialogue-browser-', dice: { rules: [{ sides: 20, value: 'max' }] },
  })
  const clients = await setup(server)
  const [own, other] = await Promise.all(clients.map(room))
  assert.deepEqual(own.awaiting_departure,['mirt'])
  assert.equal(own.dialogue_evidence.length, 2)
  assert.equal(other.dialogue_evidence, undefined)
  assert.ok(options(own).some(o => o.id === 'confession'))
  assert.ok(!options(other).some(o => o.id === 'confession'))
  if (!process.argv.includes('--fixture-only')) {
    await withBrowser({ gpu: true, pageCount: 2, timeoutMs: 45000, windowSize: { width: 1440, height: 900 } }, async browser => {
      try { await test(browser, server, clients, own, other) }
      catch (error) {
        for (const i of [0, 1]) {
          const page = browser.page(i)
          console.error(await page.evaluate(() => [document.querySelector('.cinematic-dialogue')?.innerText.slice(0,600), [...document.querySelectorAll('dialog[open]')].map(e => e.className)]))
          await shot(page, 'failure-' + i)
        }
        throw error
      } finally {
        recording = false
        await footage
      }
    })
  }
} finally {
  for (const fn of cleanup.reverse()) await fn()
}
