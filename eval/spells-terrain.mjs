// Из корня с SKAZANIE_RUST_SERVER_BIN, собранным с test-hooks.
// Отдельный сервер, временное хранилище и Vite без записи в dist.
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'
import { withBrowser, wait } from '../.agent-tasks/browser.mjs'
import { addPlayer, createCampaign, expectStatus, REPO_ROOT, sendCommand, setupAdmin, startTestServer } from '../test/kit/http.mjs'
import { materializeCatalogItem, readMap, tacticalMap } from '../test/kit/fixtures.mjs'

const out = resolve(REPO_ROOT, 'tmp/terrain-proof', String(Date.now()))
mkdirSync(out, { recursive: true })
console.log(out)
const cleanup = []
const code = 'EARTH-PHB'
const spells = ['wall-of-stone', 'passwall', 'telekinesis', 'move-earth']
try {
  const server = await startTestServer({ after: fn => cleanup.push(fn) }, {
    storagePrefix: 'skazanie-terrain-', env: { DND_DATA_DIR: process.env.DND_DATA_DIR || REPO_ROOT },
  })
  const { client: admin } = await setupAdmin(server)
  const pouch = await materializeCatalogItem('srd_5_2_1:component-pouch', { id: 'mira-pouch', quantity: 1 })
  const hero = { level: 12, hp: 72, maxHp: 72, armor: 12, speed: 30, proficiency: 4, abilities: { str: 10, dex: 14, con: 12, int: 18, wis: 16, cha: 10 } }
  const players = [
    { ...hero, id: 'mira', name: 'Мира', character: 'Мира', characterClass: 'wizard', knownSpellIds: spells, preparedSpellIds: spells, inventory: [pouch], x: 2, y: 3 },
    { ...hero, id: 'boren', name: 'Борен', character: 'Борен', characterClass: 'fighter', inventory: [], x: 2, y: 4 },
  ]
  const map = tacticalMap({ width: 12, height: 8, locationId: 'yard', seed: code, fill: { passable: true, revealed: true, material: 'stone' } })
    .prop({ id: 'cargo', assetId: 'barrel', x: 3.5, y: 2.5, footprint: [{ x: 3, y: 2 }], looseWeightLb: 70, blocksMove: true })
    .prop({ id: 'granite', assetId: 'boulder', x: 4.5, y: 6.5, footprint: [{ x: 4, y: 6 }], looseWeightLb: 1250, blocksMove: true })
  for (let y = 0; y < 8; y++) map.edge(8, y, 9, y, { kind: 'wall', blocksMove: true, blocksSight: true })
  for (let y = 4; y < 8; y++) for (let x = 5; x < 9; x++) map.cell(x, y, { material: 'earth' })
  const state = {
    sessionCode: code, campaign: 'Школа преобразования', partyName: 'Искатели', partyMemberIds: ['mira', 'boren'], activePlayerId: 'mira',
    ruleset_id: 'dnd_5e_2014', ruleset_version: '2014.1.0', engine_mode: 'enforce', players, messages: [], enemies: [],
    scene: { title: 'Каменный двор', location: 'yard', turn: 1, ...await map.build() },
    mechanics: { resources: { mira: { spell_slots_5: { current: 3, max: 3 }, spell_slots_6: { current: 1, max: 1 } } } },
  }
  await createCampaign(admin, { code, state })
  const { client } = await addPlayer(server, admin, code, { heroIds: ['mira'] })
  const { client: other } = await addPlayer(server, admin, code, { heroIds: ['boren'] })
  const room = async (viewer = client) => expectStatus(await viewer.get('/api/rooms/' + code)).state
  const send = async (name, command) => {
    const request = () => sendCommand(client, code, name, { actor_id: 'mira', ...command })
    expectStatus(await request())
    expectStatus(await request())
    console.log(name)
  }
  const run = async (snap, drag) => {
    await snap('01-yard')
    const cast = (spell_id, x, y, fields) => ({ command_type: 'CastSpell', spell_id, to: { x, y }, ...fields })
    const cargo = (state) => state.scene.map.props.find(p => p.id === 'cargo')
    assert.equal(cargo(await room()).looseWeightLb, 70)
    const pickup = cast('telekinesis', 6, 2, { item_id: 'cargo' })
    const denied = await sendCommand(other, code, 'wrong-owner', { actor_id: 'mira', ...pickup })
    assert.ok(denied.status >= 400)
    const heavy = await sendCommand(client, code, 'heavy', { actor_id: 'mira', ...cast('telekinesis', 5, 6, { item_id: 'granite' }) })
    assert.ok(heavy.status >= 400)
    if (drag) await drag()
    else await send('carry', pickup)
    assert.equal(cargo(await room(other)).x, 6.5)
    await snap('02-cargo')
    await send('passage', cast('passwall', 8, 3, { spell_option: 'east' }))
    const has = (state, kind) => state.mechanics.active_effects?.some(e => e.barrier?.kind === kind)
    assert.ok(has(await room(other), 'passage'))
    await snap('03-passage')
    await send('wall', cast('wall-of-stone', 5, 3, { spell_option: 'panels-1' }))
    const blocked = await room(other)
    assert.ok(has(blocked, 'stone') && has(blocked, 'passage'))
    await snap('04-stone')
    if (process.argv.includes('--without-earth')) return
    await send('earth', cast('move-earth', 6, 5, { spell_option: 'raise' }))
    const result = await room(other)
    assert.ok(!has(result, 'stone') && has(result, 'passage'))
    assert.equal((await readMap(result.scene.map)).cellAt(6, 5).elevation, 5)
    await snap('05-earth')
  }
  if (process.argv.includes('--http')) await run(async () => {})
  else {
    let origin = server.baseUrl
    if (!process.argv.includes('--built')) {
      process.env.AGENT_PORT = new URL(server.baseUrl).port
      const vite = await (await import('vite')).createServer({ cacheDir: 'tmp/spell-wave/terrain-vite-cache',
        server: { host: '127.0.0.1', port: 0, watch: null, hmr: false } })
      await vite.listen()
      cleanup.push(() => vite.close())
      origin = new URL(vite.resolvedUrls.local[0]).origin
    }
    await withBrowser({ gpu: true, pageCount: 1, timeoutMs: 90000, windowSize: { width: 1600, height: 1150 } }, async browser => {
      const page = browser.page(0)
      const split = client.cookie.indexOf('=')
      await page.command('Network.enable')
      await page.command('Network.setCookie', { name: client.cookie.slice(0, split), value: client.cookie.slice(split + 1), url: origin, httpOnly: true })
      await page.navigate(origin + '/?room=' + code, { timeoutMs: 90000, waitUntil: 'domcontentloaded' })
      try {
        await page.waitForSelector('canvas', { timeoutMs: 45000 })
      } catch (error) {
        console.log(await page.evaluate(() => document.body.innerText.slice(0, 800)))
        await page.screenshot(resolve(out, 'failed.png'), { fullPage: false })
        throw error
      }
      const dismiss = async () => {
        await page.evaluate(() => Array.from(document.querySelectorAll('button')).find(el => el.innerText.trim() === 'Готово')?.click())
      }
      await wait(2200)
      await dismiss()
      await page.command('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 550, y: 430, deltaX: 0, deltaY: -560, modifiers: 1 })
      const recording = process.argv.includes('--record')
      const frames = []
      if (recording) {
        page.on('Page.screencastFrame', ({ data, metadata, sessionId }) => {
          writeFileSync(resolve(out, frames.length + '.jpg'), Buffer.from(data, 'base64'))
          frames.push(metadata.timestamp)
          void page.command('Page.screencastFrameAck', { sessionId }).catch(() => {})
        })
        await page.command('Page.startScreencast', { format: 'jpeg', quality: 90, everyNthFrame: 1 })
      }
      const drag = async () => {
        const click = async label => {
          const found = await page.evaluate(text => {
            const button = [...document.querySelectorAll('button')].find(el => !el.disabled && (el.innerText.trim() === text || el.ariaLabel?.startsWith(text + '.') || el.querySelector('strong')?.textContent === text))
            button?.click()
            return Boolean(button)
          }, label)
          if (!found) {
            await page.screenshot(resolve(out, 'missing-button.png'), { fullPage: false })
            throw Error('Нет кнопки ' + label)
          }
          await wait(550)
        }
        await click('Заклинания')
        await click('Книга')
        await click('Телекинез')
        await click('Выбрать заклинание')
        const mouse = (type, x, y, buttons) => page.command('Input.dispatchMouseEvent', { type, x, y, buttons, button: 'left', clickCount: 1 })
        await mouse('mouseMoved', 513, 333, 0)
        await mouse('mousePressed', 513, 333, 1)
        for (let n = 1; n <= 6; n++) {
          await mouse('mouseMoved', 513 + n * 20, 333 + n * 14, 1)
          await wait(95)
        }
        await page.screenshot(resolve(out, '01-lift.png'), { fullPage: false })
        await mouse('mouseReleased', 633, 417, 0)
        await wait(1200)
        console.log('Перенос мышью', (await room()).scene.map.props.find(p => p.id === 'cargo')?.x)
      }
      await run(async name => {
        await wait(2500)
        await page.evaluate(() => Array.from(document.querySelectorAll('button')).find(el => el.innerText.trim() === 'Пропустить анимацию')?.click())
        await wait(850)
        if (process.argv.includes('--reconnect') && name !== '01-yard') {
          await page.navigate(origin + '/?room=' + code)
          await page.waitForSelector('canvas')
          await wait(2200)
          await dismiss()
          await page.command('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 550, y: 430, deltaX: 0, deltaY: -560, modifiers: 1 })
          await wait(850)
        }
        await page.screenshot(resolve(out, name + '.png'), { fullPage: false })
      }, process.argv.includes('--drag') ? drag : undefined)
      if (recording) {
        await page.command('Page.stopScreencast')
        assert.ok(frames.length > 1)
        const segments = frames.map((stamp, i) => `file '${i}.jpg'\nduration ${Math.min(1.75, Math.max(.02, (frames[i+1] ?? stamp + 1.5) - stamp))}`)
        writeFileSync(resolve(out, 'frames.txt'), segments.join('\n') + "\nfile '" + (frames.length - 1) + ".jpg'\n")
        execFileSync('ffmpeg', ['-loglevel','error','-f','concat','-safe','1','-i','frames.txt','-vf','fps=24,scale=trunc(iw/2)*2:trunc(ih/2)*2','-pix_fmt','yuv420p','-c:v','libx264','-threads','2','-preset','veryfast','-crf','19','-movflags','+faststart','terrain.mp4'], { cwd: out, windowsHide: true })
      }
    })
  }
} finally { for (const fn of cleanup.reverse()) await fn() }
