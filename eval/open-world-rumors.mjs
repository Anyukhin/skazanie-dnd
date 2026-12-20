// В одну лавку приходят два героя. О первом есть молва, о втором нет свидетелей.
// Нужны собранный dist и SKAZANIE_RUST_SERVER_BIN с test-hooks.
import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { withBrowser, wait } from '../.agent-tasks/browser.mjs'
import { addPlayer, createCampaign, expectStatus, REPO_ROOT, setupAdmin, startTestServer } from '../test/kit/http.mjs'
import { createCampaignState } from '../test/kit/fixtures.mjs'
import { clickChoice, frame, openParty, press } from './open-world-errands.mjs'

const output = resolve(REPO_ROOT, 'tmp/open-world/seven/rumors')
const { residents } = JSON.parse(await readFile(new URL('../data/open-world-residents.json', import.meta.url)))
const seller = residents.find(r => r.role === 'алхимик' && r.location_id === 'astohan-stormberg')
const actors = ['lada', 'gleb'], code = 'CITY-RUMORS'
const cleanup = [], errors = [], report = []
const question = 'Что обо мне говорят?', free = 'Какие слухи ходят в городе?'
const button = '.world-choices > .world-choice:nth-of-type(4):enabled'
await mkdir(output, { recursive: true })

async function check(page, actor, client, origin) {
  const methods = []
  page.on('Network.requestWillBeSent', ({ request }) => {
    if (new URL(request.url).pathname.endsWith('/world-dialogue')) methods.push(request.method)
  })
  await page.command('Page.bringToFront')
  await openParty(page, origin, code, actor, client, errors)
  await page.waitFor((frame, name) => {
    const hint = document.querySelector(frame).contentDocument.querySelector('#hint')
    return !hint.hidden && hint.textContent.includes(name)
  }, { args: [frame, seller.name], label: 'Герой рядом с алхимиком' })
  await press(page, 'e', 'KeyE', 69)
  await page.waitFor((frame, id, button, question) => {
    const dialog = document.querySelector(frame).contentDocument.querySelector('.cinematic-dialogue[open]')
    return dialog?.dataset.actor === id && dialog.querySelector('.cinematic-face[data-portrait="ready"]')
      && dialog.querySelector(button)?.textContent.includes(question)
  }, { args: [frame, seller.id, button, question], timeoutMs: 30000, label: 'Алхимик отвечает на вопрос о репутации' })
  const quote = () => page.evaluate(frame => document.querySelector(frame).contentDocument.querySelector('.cinematic-quote').textContent.trim(), frame)
  const capture = async name => {
    await wait(500)
    await page.screenshot(resolve(output, actor + '-' + name + '.png'), { fullPage: false })
  }
  const greeting = await quote()
  await capture('meeting')
  await clickChoice(page, button, () => wait(50))
  const ready = () => page.waitFor(frame => {
    const doc = document.querySelector(frame).contentDocument
    return doc.querySelector('.world-line-input:enabled')?.value === '' &&
      doc.querySelector('.world-say [role=status]')?.textContent.includes('Без ИИ')
  }, { args: [frame], label: 'Готов локальный ответ' })
  await ready()
  const byButton = await quote()
  await page.evaluate(frame => document.querySelector(frame).contentDocument.querySelector('.world-line-input').focus(), frame)
  await page.command('Input.insertText', { text: free })
  await page.waitFor((frame, text) => document.querySelector(frame).contentDocument.querySelector('.world-line-input').value === text,
    { args: [frame, free], label: 'Свободный вопрос введён' })
  await clickChoice(page, '.world-say button[type=submit]:enabled', () => wait(50))
  await ready()
  const byText = await quote()
  await capture('reply')
  await clickChoice(page, '.cinematic-history-toggle', () => wait(50))
  await page.waitFor((frame, question, free) => {
    const log = document.querySelector(frame).contentDocument.querySelector('.world-log')
    return log?.getClientRects().length && [question, free].every(s => log.textContent.includes(s))
  }, { args: [frame, question, free], label: 'Оба вопроса записаны в истории' })
  await capture('history')
  const history = await page.evaluate(frame => document.querySelector(frame).contentDocument.querySelector('.world-log').textContent, frame)
  report.push({ actor, greeting, byButton, byText, methods })
  assert.deepEqual(methods, ['GET', 'GET', 'GET'])
  assert.equal(byText, byButton)
  assert.doesNotMatch(history, /private-witness|тайный предмет|напали|нападени/)
  if (actor === 'lada') {
    assert.match(byButton, /По рядам ходит слух/)
    assert.equal(greeting, byButton)
  } else {
    assert.match(byButton, /Имени вашего/)
    assert.doesNotMatch(history, /карманам|краже|Руки на виду/)
  }
  console.log(actor, byButton)
}

try {
  const server = await startTestServer({ after: fn => cleanup.push(fn) }, { storagePrefix: 'skazanie-rumors-', env: { DND_DATA_DIR: REPO_ROOT } })
  const { client: admin } = await setupAdmin(server)
  const state = await createCampaignState({ code, worldTemplateId: 'astohan-plains', campaignMode: 'adventure', rulesetId: 'dnd_5e_2014',
    players: actors.map((id, i) => ({ id, character: i ? 'Глеб' : 'Лада', characterClass: i ? 'fighter' : 'barbarian', level: 7, hp: 68, maxHp: 68, inventory: [] })) })
  delete state.ares_departure_required
  const location_id = seller.location_id
  state.mechanics.positions = Object.fromEntries(actors.map((id, i) => [id, {
    x: state.players[i].x ?? 3 + i, y: state.players[i].y ?? 3,
    world: { location_id, x: seller.x + (i ? .3 : -.3), z: seller.z + 2.1 },
  }]))
  state.world_deeds = { deeds: [
    { id: 'deed:seen', kind: 'theft', actor_ids: ['lada'], location_id, witness_ids: ['private-witness'], subject: 'тайный предмет', at_minutes: 0, spread_at_minutes: 0 },
    { id: 'deed:hidden', kind: 'violence', actor_ids: ['gleb'], location_id, witness_ids: [], at_minutes: 0, spread_at_minutes: 0 },
  ] }
  await createCampaign(admin, { code, state })
  const clients = []
  for (const hero of actors) clients.push((await addPlayer(server, admin, code, { heroIds: [hero] })).client)
  assert.equal(expectStatus(await clients[0].get('/api/campaigns/' + code + '/world-dialogue')).available, false)
  await withBrowser({ gpu: true, pageCount: 2, timeoutMs: 90000, windowSize: { width: 1440, height: 900 } }, async browser => {
    for (const [i, actor] of actors.entries()) {
      const page = browser.page(i)
      try {
        await check(page, actor, clients[i], i ? server.baseUrl : server.baseUrl.replace('127.0.0.1', 'localhost'))
      } catch (error) {
        await page.screenshot(resolve(output, actor + '-failed.png'), { fullPage: false }).catch(() => {})
        errors.push(error.message)
        throw error
      }
    }
    assert.deepEqual(errors, [])
  })
} finally {
  for (const fn of cleanup.reverse()) await fn()
  await writeFile(resolve(output, 'report.json'), JSON.stringify({ report, errors }, null, 2))
}
