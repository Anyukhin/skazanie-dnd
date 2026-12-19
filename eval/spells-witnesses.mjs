// SKAZANIE_RUST_SERVER_BIN со сборкой test-hooks. SKAZANIE_STAGED=1 для локальной сборки клиента.
// С --video записывает реальные кадры открытого мира, с --map проверяет вопросы на тактической карте.
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { promisify } from 'node:util'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { wait, withBrowser } from '../.agent-tasks/browser.mjs'
import { addPlayer, createCampaign, expectStatus, REPO_ROOT, sendCommand, setupAdmin, startTestServer } from '../test/kit/http.mjs'
import { authoredLocationMapFor, editMap } from '../test/kit/fixtures.mjs'

const output = resolve(REPO_ROOT, 'tmp/spell-wave/witness-frames', String(Date.now()))
const cleanup = [], errors = [], report = []
const video = process.argv.includes('--video')
const mapMode = process.argv.includes('--map')
const code = 'ASH-WITNESSES', location_id = 'astohan-ash-watch'
const spells = ['speak-with-animals', 'speak-with-dead', 'zone-of-truth']
const data = process.env.DND_DATA_DIR || (process.env.SKAZANIE_STAGED === '1' ? resolve(REPO_ROOT, 'tmp/open-world/integration') : REPO_ROOT)
await mkdir(output, { recursive: true })
console.log(output)
try {
  const server = await startTestServer({ after: fn => cleanup.push(fn) }, {
    env: { DND_DATA_DIR: data, PLAYTEST_DICE_SEED: '197' }, storagePrefix: 'skazanie-witnesses-',
  })
  const { client: admin } = await setupAdmin(server)
  const source = await authoredLocationMapFor(location_id)
  const { map, cells } = await editMap(source.map, source.cells
    .filter(({ x, y }) => Math.hypot(x - 44, y - 11) <= 5)
    .map(({ x, y }) => ({ cell: [x, y, { revealed: true }] })))
  const players = ['lada', 'gleb'].map((id, i) => ({
    id, name: i ? 'Глеб' : 'Лада', character: i ? 'Глеб' : 'Лада', characterClass: 'bard', level: 12,
    hp: 65, maxHp: 65, speed: 30, proficiency: 4, armor: 14, x: 44 - i, y: 11,
    knownSpellIds: spells, preparedSpellIds: spells,
    abilities: { str: 10, dex: 14, con: 12, int: 12, wis: 14, cha: 18 },
    inventory: [{ id: 'pouch-' + id, catalog_id: 'srd_5_2_1:component-pouch', component_pouch: true, quantity: 1 }],
  }))
  const slots = Object.fromEntries([1, 2, 3].map(n => ['spell_slots_' + n, { current: 3, max: 3 }]))
  const npc_id = 'astohan-halvar'
  await createCampaign(admin, { code, name: 'Пепельная застава', state: {
    sessionCode: code, partyMemberIds: ['lada', 'gleb'], activePlayerId: 'lada', players, enemies: [],
    campaign: 'Пепельная застава', partyName: 'Ночной дозор', ruleset_id: 'dnd_5e_2014', ruleset_version: '2014.1.0', engine_mode: 'enforce',
    scene: { turn: 1, title: 'Пепельная застава', location: 'Пепельная застава', location_id, map, cells },
    social: { npcs: [{ id: npc_id, name: 'Хальвар', role: 'Дозорный', location_id, available: true, visibility: 'party' }] },
    npc_world: { placements: [{ npc_id, location_id, x: 43, y: 10 }] },
    mechanics: { resources: { lada: slots, gleb: slots } },
  } })
  const { client } = await addPlayer(server, admin, code, { heroIds: ['lada'] })
  const { client: other } = await addPlayer(server, admin, code, { heroIds: ['gleb'] })
  const room = async who => expectStatus(await who.get('/api/rooms/' + code)).state
  const panel = async () => (await room(client)).mechanics.witness_panel
  const cast = async (spell_id, slot_level, target) => {
    const cmd = { command_type: 'CastSpell', spell_id, slot_level, actor_id: 'lada', ...target }
    expectStatus(await sendCommand(client, code, 'cast-' + spell_id, cmd))
    const { questions } = await panel()
    assert.ok(questions.some(q => q.spell_id === spell_id), JSON.stringify(questions))
    console.log(spell_id, questions.length)
  }
  if (mapMode) await cast(spells[0], 1, { target_id: 'lada' })
  await withBrowser({ gpu: true, pageCount: 1, timeoutMs: 90000, windowSize: { width: 1440, height: 900 } }, async browser => {
    const page = browser.page(0)
    await page.command('Emulation.setDeviceMetricsOverride', { width: 1440, height: 810, deviceScaleFactor: 1, mobile: false })
    const split = client.cookie.indexOf('=')
    await page.command('Network.enable')
    await page.command('Network.setCookie', { name: client.cookie.slice(0, split), value: client.cookie.slice(split + 1), url: server.baseUrl, httpOnly: true })
    await page.command('Page.addScriptToEvaluateOnNewDocument', { source: "localStorage.setItem('skazanie-audience:ASH-WITNESSES:lada','1')" })
    page.on('Runtime.exceptionThrown', ({ exceptionDetails: e }) => errors.push(e.exception?.description ?? e.text))
    const snap = async name => {
      await wait(video ? (name.endsWith('answer') ? 3100 : 1600) : 650)
      await page.screenshot(resolve(output, name + '.png'), { fullPage: false })
    }
    const prepare = async () => {
      await page.waitForSelector('.witness-dialogue, .witness-reopen', { timeoutMs: 45000 })
      if (await page.evaluate(() => Boolean(document.querySelector('.witness-reopen')))) await page.click('.witness-reopen')
      if (mapMode) {
        await page.waitForSelector('.open-world-party[open] > header button')
        await page.click('.open-world-party[open] > header button')
        await page.waitFor(() => !document.querySelector('.open-world-party[open]'))
        if (await page.evaluate(() => Boolean(document.querySelector('.audio-mixer-done')))) await page.click('.audio-mixer-done')
      }
      await wait(1200)
    }
    const choose = (selector, value) => page.evaluate((selector, value) => {
      const field = document.querySelector(selector)
      field.value = value
      field.dispatchEvent(new Event('change', { bubbles: true }))
    }, selector, value)
    const invoke = async (index, level, target) => {
      if (mapMode) {
        if (index) await cast(spells[index], level, target)
        return
      }
      const id = spells[index]
      const selector = '.witness-dialogue select[aria-label="Заклинание для свидетеля"]'
      await page.waitForSelector(selector)
      const offered = await page.evaluate(selector => Array.from(document.querySelector(selector).options, o => o.value), selector)
      assert.ok(offered.includes(id), JSON.stringify(offered))
      await choose(selector, id)
      await page.waitForSelector('.witness-cast:enabled')
      await snap('0' + (index + 1) + '-cast')
      await page.click('.witness-cast')
      await page.waitFor(() => !document.querySelector('.witness-cast') || document.querySelector('.witness-dialogue [role=alert]') !== null, { timeoutMs: 25000 })
      assert.equal(await page.evaluate(() => document.querySelector('.witness-dialogue [role=alert]')?.innerText ?? ''), '')
      assert.ok((await panel()).questions.some(q => q.spell_id === id), id)
      console.log(id)
    }
    const ask = async (id, label) => {
      await page.waitFor(id => Boolean(document.querySelector('.witness-dialogue select:enabled option[value="' + id + '"]')), { args: [id], timeoutMs: 30000 })
      await choose('.witness-dialogue select[aria-label="Вопрос свидетелю"]', id)
      await snap(label + '-question')
      await page.click('.witness-dialogue .game-action')
      await page.waitFor(() => Boolean(document.querySelector('.witness-dialogue blockquote p')), { timeoutMs: 15000 })
      for (let i = 0; i < 80 && (await panel()).last?.question.id !== id; i++) await wait(200)
      const result = (await panel()).last
      assert.equal(result.question.id, id)
      await page.waitFor(text => document.querySelector('.witness-dialogue blockquote p')?.textContent === text, { args: [result.answer] })
      await snap(label + '-answer')
      const second = await room(other)
      assert.ok(!second.mechanics.witness_panel && !second.mechanics.witness_magic)
      assert.ok(!JSON.stringify(second).includes(result.answer))
      report.push(result)
    }
    try {
      await page.navigate(server.baseUrl + '/?room=' + code)
      await prepare()
      const stop = video ? await recordScene(page, 'witnesses') : null
      await invoke(0, 1, { target_id: 'lada' })
      await ask('witness-hound-track', '01')
      await invoke(1, 3, { target_id: 'lada' })
      await ask('witness-scribe-gate', '02')
      await invoke(2, 2, { to: { x: 44, y: 11 } })
      await ask('witness-truth-' + npc_id, '03')
      if (stop) await stop()
      await page.command('Page.reload', { ignoreCache: true })
      await prepare()
      await page.waitFor(text => document.querySelector('.witness-dialogue blockquote p')?.textContent === text, { args: [report.at(-1).answer], timeoutMs: 45000 })
      await snap('04-reload')
      assert.deepEqual(errors, [])
    } catch (error) {
      await snap('failed')
      console.error(errors, await page.evaluate(() => document.body.innerText.slice(-600)))
      throw error
    }
  })
  if (video) await encodeScene('witnesses')
} finally {
  await writeFile(resolve(output, 'report.json'), JSON.stringify({ report, errors }, null, 2))
  for (const fn of cleanup.reverse()) await fn()
}

async function recordScene(page, name) {
  const frames = []
  await mkdir(resolve(output, 'frames'))
  page.on('Page.screencastFrame', ({ data, metadata, sessionId }) => {
    void page.command('Page.screencastFrameAck', { sessionId }).catch(() => {})
    if (frames.length && metadata.timestamp - frames.at(-1).time < .03) return
    const file = 'frames/' + frames.length + '.jpg'
    writeFileSync(resolve(output, file), Buffer.from(data, 'base64'))
    frames.push({ file, time: metadata.timestamp })
  })
  await page.command('Page.startScreencast', { format: 'jpeg', quality: 92 })
  return async () => {
    await wait(1200)
    await page.command('Page.stopScreencast')
    assert.ok(frames.length > 1, 'Нет записи беседы')
    const timeline = frames.map(({ file, time }, i) => 'file ' + file + '\nduration ' +
      (i === frames.length - 1 ? .04 : Math.max(.001, frames[i + 1].time - time)).toFixed(6))
    await writeFile(resolve(output, name + '.ffconcat'), 'ffconcat version 1.0\n' + timeline.join('\n') + '\n')
  }
}

async function encodeScene(name) {
  await promisify(execFile)('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-f', 'concat', '-i', name + '.ffconcat',
    '-an', '-vf', 'fps=30', '-c:v', 'libx264', '-threads', '4', '-preset', 'veryfast', '-crf', '17',
    '-pix_fmt', 'yuv420p', '-movflags', '+faststart', name + '.mp4'], { cwd: output, windowsHide: true })
}
