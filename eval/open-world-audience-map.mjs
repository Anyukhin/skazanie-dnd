// Клиент из DND_DATA_DIR/dist, сервер с test-hooks. Только изолированная партия.
import { returnToBoard } from './return-to-board.mjs'
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { wait, withBrowser } from '../.agent-tasks/browser.mjs'
import { addPlayer, createCampaign, expectStatus, REPO_ROOT, setupAdmin, startTestServer } from '../test/kit/http.mjs'

const output = resolve(REPO_ROOT, 'tmp/open-world/audience-map', String(Date.now()))
await mkdir(output, { recursive: true })
console.log(output)
const code = 'COURT-MAP', cleanup = [], errors = []
const players = ['lada', 'gleb'].map((id, i) => ({ id, character: i ? 'Глеб' : 'Лада', characterClass: 'fighter', level: 7, hp: 60, maxHp: 60, inventory: [] }))
const map = '.rail-item[aria-label="Глобальная карта"]', king = '.neutral-token[data-actor-id="astohan-ares"]'
const frame = '.open-world-party iframe'
const front = page => page.command('Page.bringToFront')
const capture = (page, name) => page.screenshot(resolve(output, name + '.png'), { fullPage: false })
async function hotkey(page) {
  for (const type of ['keyDown','keyUp']) await page.command('Input.dispatchKeyEvent', { type, key:'m', code:'KeyM', windowsVirtualKeyCode:77 })
}
async function hidden(page) {
  await hotkey(page)
  await wait(300)
  assert.equal(await page.evaluate(map => !!document.querySelector(map + ', .world-map-page, .open-world-party, .open-world-entry, .leave-location-world-map')
    || [...document.querySelectorAll('.mobile-tab,.journal-shortcuts button')].some(b => ['Мир','К карте мира'].includes(b.textContent.trim())), map), false)
}
async function depart(page, client) {
  await audience(page)
  const talk = async () => {
    const button = '.merchant-approach-confirm:enabled, .npc-menu-primary:enabled'
    await page.click(king)
    await page.waitForSelector(button + ', .royal-audience[open]')
    await audience(page)
    if (!await page.evaluate(selector => !!document.querySelector(selector), button)) await page.click(king)
    await page.waitForSelector(button)
    await page.click(button)
    await page.waitForSelector('.npc-dialogue-options')
  }
  await talk()
  const state = expectStatus(await client.get('/api/rooms/' + code)).state
  const task = state.scene_dialogues['astohan-ares'].options.find(o => o.id === 'task')
  await page.waitFor(label => [...document.querySelectorAll('.npc-dialogue-options button:enabled')].some(b => b.textContent.includes(label)),
    { args: [task.label], label: 'Поручение Ареса' })
  await page.evaluate(label => [...document.querySelectorAll('.npc-dialogue-options button:enabled')].find(b => b.textContent.includes(label)).click(), task.label)
  await page.waitForSelector('.royal-departure button:enabled')
  await hidden(page)
  await capture(page, 'task')
  await page.click('.royal-departure button')
  await page.waitFor(frame => document.querySelector(frame)?.contentDocument?.querySelector('#loading')?.hidden,
    { args: [frame], timeoutMs: 90000, label: 'Штормберг после отправления' })
}
async function audience(page) {
  await front(page)
  await page.waitFor(king => {
    document.querySelector('.sp-skip')?.click()
    document.querySelector('.audio-mixer-done')?.click()
    document.querySelector('.royal-audience[open] [title*="Пропустить"]')?.click()
    return document.querySelector(king) && !document.querySelector('.royal-audience[open],.sp-skip,.audio-mixer-done')
  }, { args: [king], timeoutMs: 60000, label: 'Дворец Ареса' })
}
try {
  const server = await startTestServer({ after: fn => cleanup.push(fn) }, { storagePrefix: 'skazanie-audience-map-', env: { DND_DATA_DIR: process.env.DND_DATA_DIR || (process.env.SKAZANIE_STAGED === '1' ? resolve(REPO_ROOT, 'tmp/open-world/integration') : REPO_ROOT) } })
  const { client: admin } = await setupAdmin(server)
  await createCampaign(admin, { code, bootstrap: { worldTemplateId: 'astohan-plains', campaignMode: 'adventure', rulesetId: 'dnd_5e_2014', players } })
  const seats = await Promise.all(players.map(p => addPlayer(server, admin, code, { heroIds: [p.id] })))
  await withBrowser({ gpu: true, pageCount: 2, timeoutMs: 90000, windowSize: { width: 1440, height: 900 } }, async browser => {
    const pages = [browser.page(0), browser.page(1)]
    try {
      for (const [i, page] of pages.entries()) {
        const { client } = seats[i], origin = i ? server.baseUrl : server.baseUrl.replace('127.0.0.1','localhost')
        const split = client.cookie.indexOf('=')
        await page.command('Network.enable')
        await page.command('Network.setCookie', { name: client.cookie.slice(0,split), value: client.cookie.slice(split+1), url: origin, httpOnly: true })
        page.on('Runtime.exceptionThrown', ({ exceptionDetails: e }) => errors.push(e.exception?.description ?? e.text))
        await page.navigate(origin + '/?room=' + code)
        await audience(page)
        if (await page.evaluate(map => !!document.querySelector(map), map)) {
          await page.click(map)
          await page.waitForSelector('.world-map-page')
          await capture(page, 'before')
          assert.fail('Из дворца доступна карта равнин')
        }
        await hidden(page)
        await capture(page, 'court-' + i)
        await page.waitFor(() => {
          document.querySelector('.royal-audience[open] [title*="Пропустить"]')?.click()
          if (document.querySelector('.journal-shortcuts')) return true
          if (!document.querySelector('dialog[open]')) document.querySelector('.rail-item[aria-label="Задачи"]')?.click()
          return false
        }, { timeoutMs: 30000, intervalMs: 450, label: 'Задачи после аудиенции' })
        await hidden(page)
        await page.click('.rail-item[aria-label="Игровая комната"]')
        await audience(page)
      }
      await depart(pages[0], seats[0].client)
      await front(pages[1])
      await pages[1].command('Page.reload', { ignoreCache: true })
      await audience(pages[1])
      await hidden(pages[1])
      await capture(pages[1], 'other-still-at-court')
      const page = pages[0]
      await front(page)
      await returnToBoard(page)
      await page.waitFor(() => !document.querySelector('.open-world-party'), { label: 'Вернулись к сцене' })
      await page.waitForSelector(map)
      await page.click(map)
      await page.waitFor(frame => document.querySelector(frame)?.contentDocument?.querySelector('#markers')?.hidden === false,
        { args: [frame], label: 'Обзор 3D по кнопке Мир', timeoutMs: 90000 })
      assert.equal(await page.evaluate(() => !!document.querySelector('.world-map-page')), false)
      await wait(1800)
      await capture(page, 'overview')
      await page.evaluate(frame => document.querySelector(frame).contentWindow.focus(), frame)
      await hotkey(page)
      await page.waitFor(frame => document.querySelector(frame).contentDocument.querySelector('#markers').hidden, { args: [frame], label: 'М возвращает героя' })
      // Вторая и последующие команды из меню не должны заново грузить игру.
      const timeOrigin = await page.evaluate(frame => document.querySelector(frame).contentWindow.performance.timeOrigin, frame)
      for (let i=0;i<2;i++) {
        await page.click(map)
        await page.waitFor(frame => !document.querySelector(frame).contentDocument.querySelector('#markers').hidden,
          { args: [frame], label: 'Вкладка «Мир» из прогулки' })
        assert.equal(await page.evaluate(frame => document.querySelector(frame).contentWindow.performance.timeOrigin, frame), timeOrigin)
        await page.evaluate(frame => document.querySelector(frame).contentWindow.focus(), frame)
        await hotkey(page)
        await page.waitFor(frame => document.querySelector(frame).contentDocument.querySelector('#markers').hidden,
          {args:[frame],label:'Возврат с карты к тому же герою'})
      }
      await hotkey(page)
      await page.waitFor(frame => !document.querySelector(frame).contentDocument.querySelector('#markers').hidden, { args: [frame], label: 'М открывает обзор 3D' })
      assert.deepEqual(errors, [])
    } catch (error) {
      for (const [i, page] of pages.entries()) await capture(page, 'failed-' + i).catch(() => {})
      console.error(errors)
      throw error
    }
  })
} finally {
  for (const fn of cleanup.reverse()) await fn()
}
