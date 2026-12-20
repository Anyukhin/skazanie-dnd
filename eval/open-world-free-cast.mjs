// Запуск из корня с SKAZANIE_RUST_SERVER_BIN (test-hooks) и DND_DATA_DIR собранной игры.
// --decline проверяет отказ второго игрока, --aftermath — переход к ходам без противников.
// --second продолжает бой после переподключения, --aim заканчивает на отмене.
// --before проверяет старую сборку, --street и --weapon проверяют нападения.
// --startup проверяет вход, --video пишет MP4 с помощью ffmpeg.
import { execFileSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { wait, withBrowser } from '../.agent-tasks/browser.mjs'
import { addPlayer, createCampaign, expectStatus, REPO_ROOT, setupAdmin, startTestServer } from '../test/kit/http.mjs'
import { prepareWeapon, turnCamera, watchStreet, field, checkInitiative, attack } from './open-world-assault.mjs'
import { cityState, origin } from '../test/shared-world-spell-fixture.mjs'
import { frame, openParty, press, waitForParty } from './open-world-errands.mjs'

const code = 'CITY-FREE-CAST'
const before = process.argv.includes('--before')
const weapon = process.argv.includes('--weapon')
const decline = process.argv.includes('--decline')
const aftermath = process.argv.includes('--aftermath')
const aimOnly = process.argv.includes('--aim')
const second = process.argv.includes('--second')
const street = second || before || (!weapon && decline) || aftermath || process.argv.includes('--street')
const patrol = street && !before && !aftermath
const output = resolve(REPO_ROOT, 'tmp/taste26/street-play', decline ? 'decline' : weapon ? 'weapon' : before ? 'before' : aftermath ? 'aftermath' : street ? 'after' : 'empty', String(Date.now()))
// --compact проверяет три ряда в окне 1280×720 и отмену клавишей Escape.
const compact = process.argv.includes('--compact')
const size = compact ? { width: 1280, height: 720 } : { width: 1440, height: 900 }
const snap = (page, name) => page.screenshot(resolve(output, name + '.png'), { fullPage: false })
const slots = state => state.mechanics.resources.mirta.spell_slots_3.current

await mkdir(output, { recursive: true })
console.log(output)
const cleanup = []
try {
  const server = await startTestServer({ after: fn => cleanup.push(fn) }, {
    storagePrefix: 'skazanie-free-cast-', env: { DND_DATA_DIR: process.env.DND_DATA_DIR || REPO_ROOT },
  })
  const { client: admin } = await setupAdmin(server)
  const state = await cityState(code)
  // Образы «Лунный луч» и «Искра» из мастера создания персонажа.
  Object.assign(state.players[0], { character: 'Мирта', species: 'Эльф', abilityGeneration: { speciesOptionId: 'elf' }, appearanceV1: {
    version: 1, heightCm: 170, face: 'oval', hair: 'long', beard: 'none', build: 'slim',
    skinTone: 'porcelain', hairColor: 'white', eyeColor: 'blue',
  } })
  Object.assign(state.players[1], { character: 'Руна', species: 'Человек', abilityGeneration: { speciesOptionId: 'human' }, appearanceV1: {
    version: 1, heightCm: 160, face: 'round', hair: 'braid', beard: 'none', build: 'slim',
    skinTone: 'umber', hairColor: 'black', eyeColor: 'green',
  } })
  // Переходим ближе к ратуше. Дозорный остаётся на маршруте патруля.
  if (patrol) state.mechanics.positions.mirta.world.z = 219
  if (weapon) await prepareWeapon(state)
  await createCampaign(admin, { code, state })
  const seats = await Promise.all(state.players.map(({ id }) => addPlayer(server, admin, code, { heroIds: [id] })))
  const read = async i => expectStatus(await seats[i].client.get('/api/rooms/' + code)).state
  const first = await read(0)
  assert.equal(slots(first), 2)
  for (const p of state.players) assert.deepEqual(first.actor_appearances[p.id].customization, p.appearanceV1)
  await withBrowser({ gpu: true, pageCount: 2, timeoutMs: 90000, windowSize: size }, async ({ pages }) => {
    const errors = []
    try {
      for (const i of [1, 0]) {
        const page = pages[i]
        await page.command('Page.bringToFront')
        await page.command('Emulation.setDeviceMetricsOverride', { ...size, deviceScaleFactor: 1, mobile: false })
        await observe(page)
        await openParty(page, server.baseUrl, code, state.players[i].id, seats[i].client, errors)
        await turnCamera(page, street, weapon, i)
        await wait(900)
        await snap(page, 'start-' + i)
        console.log('В мире', state.players[i].id)
      }
      for (const page of pages) assert.equal(await page.evaluate(() => document.visibilityState), 'visible')
      if (process.argv.includes('--startup')) {
        const finish = await record(pages[0])
        await wait(1200)
        await finish()
      } else await checkCast(pages, read)
      assert.deepEqual(errors, [])
    } catch (error) {
      for (const [i, page] of pages.entries()) await snap(page, 'error-' + i).catch(() => {})
      throw error
    }
  })
} finally {
  for (const fn of cleanup.reverse()) await fn()
}

async function record(page, outputDir = output) {
  if (!process.argv.includes('--video')) return async () => {}
  await mkdir(outputDir, { recursive: true })
  const audioStart = await page.evaluate(() => window.recordEffects?.())
  const frames = []
  const unsubscribe = page.on('Page.screencastFrame', ({ data, metadata, sessionId }) => {
    void page.command('Page.screencastFrameAck', { sessionId }).catch(() => {})
    const file = frames.length + '.jpg'
    writeFileSync(resolve(outputDir, file), Buffer.from(data, 'base64'))
    frames.push({ file, time: metadata.timestamp })
  })
  await page.command('Page.startScreencast', { format: 'jpeg', quality: 92 })
  return async () => {
    await page.command('Page.stopScreencast')
    unsubscribe()
    assert.ok(frames.length > 1)
    const timeline = frames.map(({ file, time }, i) => 'file ' + file + '\nduration ' +
      Math.max(.001, (frames[i + 1]?.time ?? time + .1) - time).toFixed(6))
    writeFileSync(resolve(outputDir, 'cast.ffconcat'), 'ffconcat version 1.0\n' + timeline.join('\n') + '\n')
    const track = []
    if (audioStart) {
      const audio = await page.evaluate(() => window.stopEffects())
      writeFileSync(resolve(outputDir, 'effects.webm'), Buffer.from(audio, 'base64'))
      track.push('-itsoffset', String(audioStart - frames[0].time), '-i', 'effects.webm', '-c:a', 'aac', '-b:a', '160k', '-af', 'apad=pad_dur=8', '-t', (frames.at(-1).time - frames[0].time).toFixed(3))
    }
    execFileSync('ffmpeg', ['-loglevel', 'error', '-f', 'concat', '-i', 'cast.ffconcat', ...track,
      '-vf', 'fps=30', '-c:v', 'libx264', '-threads', '4', '-preset', 'veryfast', '-crf', '17',
      '-pix_fmt', 'yuv420p', '-movflags', '+faststart', 'cast.mp4'], { cwd: outputDir, windowsHide: true })
  }
}


// Только в основном документе тестовой вкладки. Снимаем параллельный сигнал
// с выхода эффектов после настройки громкости. Фон и системный звук сюда не попадают.
function listenToEffects() {
  if (window !== top) return
  const connect = AudioNode.prototype.connect
  AudioNode.prototype.connect = function (target, ...args) {
    const value = connect.call(this, target, ...args)
    if (this instanceof DynamicsCompressorNode && target instanceof GainNode) {
      AudioNode.prototype.connect = connect
      const analyser = target.context.createAnalyser()
      analyser.fftSize = 4096
      target.connect(analyser)
      const samples = new Float32Array(analyser.fftSize)
      window.effects = { peak: 0 }
      function sample() {
        analyser.getFloatTimeDomainData(samples)
        for (const n of samples) window.effects.peak = Math.max(window.effects.peak, Math.abs(n))
        requestAnimationFrame(sample)
      }
      sample()
      window.recordEffects = () => {
        const output = target.context.createMediaStreamDestination()
        target.connect(output)
        const recorder = new MediaRecorder(output.stream, { mimeType: 'audio/webm;codecs=opus' })
        recorder.start()
        window.stopEffects = () => new Promise(resolve => {
          recorder.ondataavailable = ({ data }) => {
            const reader = new FileReader()
            reader.onload = () => resolve(reader.result.split(',')[1])
            reader.readAsDataURL(data)
          }
          recorder.stop()
        })
        return Date.now() / 1000
      }
    }
    return value
  }
}
async function observe(page) {
  await page.command('Page.addScriptToEvaluateOnNewDocument', { source: '(' + listenToEffects.toString() + ')()' })
  await page.command('Page.addScriptToEvaluateOnNewDocument', { source: `
    if (window === top) {
      window.fieldCues = []
      window.addEventListener('message', e => {
        if (e.origin === location.origin && e.source === document.querySelector('${frame}')?.contentWindow &&
            e.data?.channel === 'skazanie:stormberg' && e.data.type === 'fieldCue') window.fieldCues.push(e.data.id)
      })
    }` })
}

async function aim(page) {
  const tile = '[data-tile-id="fireball"]:enabled'
  if (!await page.evaluate(q => !!document.querySelector(q)?.getClientRects().length, tile)) {
    await page.click('[data-deck="magic"]')
  }
  await page.waitForSelector(tile)
  await page.click(tile)
  await page.waitFor(frame => !!document.querySelector(frame)?.contentDocument.querySelector('#world[data-casting="fireball"]'),
    { args: [frame], label: 'Прицел Огненного шара' })
  const rect = await page.evaluate(frame => document.querySelector(frame).getBoundingClientRect().toJSON(), frame)
  for (let ratio = .58; ratio > .47; ratio -= .01) {
    const [u, v] = patrol ? [.375, .475] : street ? [.45139, .442] : [.51, ratio]
    const point = { x: Math.round(rect.left + rect.width * u), y: Math.round(rect.top + rect.height * v) }
    await page.command('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point })
    const hint = await page.evaluate(async frame => {
      const w = document.querySelector(frame).contentWindow
      await new Promise(resolve => w.requestAnimationFrame(() => w.requestAnimationFrame(resolve)))
      return w.document.querySelector('.field-spell-hint[data-warning="false"]:not([hidden])')?.textContent
    }, frame)
    if (hint?.includes('радиус')) {
      console.log('Прицел', point, hint)
      return point
    }
  }
  throw Error('На площади не найдена точка вне зоны союзников')
}

async function clickGround(page, point, button) {
  for (const type of ['mousePressed', 'mouseReleased']) {
    await page.command('Input.dispatchMouseEvent', { type, ...point, button, clickCount: 1 })
  }
  await page.waitFor(frame => !!document.querySelector(frame)?.contentDocument.querySelector('#world:not([data-casting])'),
    { args: [frame], label: 'Завершён выбор цели' })
}

async function decide(page, guest, read, requests) {
  const panel = '.open-world-party .travel-vote[data-world-assault="true"]'
  const choice = panel + ' button[data-vote="' + (decline ? 'decline' : 'accept') + '"]:enabled'
  await Promise.all([page.waitForSelector(panel), guest.waitForSelector(choice)])
  const state = await read(0)
  assert.equal(state.agentInteraction?.scenarioHostility?.npcId, 'world-assault')
  assert.equal(state.agentInteraction.requiredVotes, 2)
  assert.equal(slots(state), 2)
  assert.ok(!state.mechanics.combat?.active)
  assert.ok(!(await field(page)).flight)
  assert.equal(requests.length, 1)
  await wait(1250)
  assert.ok(state.agentInteraction.createdAt > 0)
  for (const p of [page, guest]) {
    const paused = await p.evaluate(frame => document.querySelector(frame).contentWindow.partyState.patrolPauseAt, frame)
    assert.equal(paused, state.agentInteraction.createdAt, 'На обоих экранах патруль ждёт решения отряда')
  }
  await Promise.all([snap(page, 'proposal'), snap(guest, 'decision')])
  await guest.click(choice)
  await page.waitFor(panel => !document.querySelector(panel), { args: [panel], label: 'Отряд проголосовал' })
  if (!decline) return
  await wait(1300)
  for (const [i, client] of [page, guest].entries()) {
    await snap(client, 'decline-' + i)
    const result = await read(i)
    assert.ok(!result.mechanics.combat?.active)
    assert.ok(!result.battleLog?.some(e => e.worldWeapon || e.worldCast))
    assert.ok(!result.worldScorches?.length)
    assert.equal(slots(result), 2)
    const fx = await field(client)
    assert.ok(fx.same && !fx.flight && !fx.damage.length)
  }
  console.log('Руна отказалась. Урона, боя и расхода ячеек нет')
}

async function checkCast([page, guest], read) {
  const requests = []
  page.on('Network.requestWillBeSent', ({ requestId, request }) => {
    if (new URL(request.url).pathname !== '/api/campaigns/' + code + '/commands' || !request.postData) return
    const { command } = JSON.parse(request.postData)
    if (command?.command_type === (weapon ? 'MakeAttack' : 'CastSpell')) requests.push({ requestId, command })
  })
  page.on('Network.responseReceived', ({ requestId, response }) => {
    const req = requests.find(r => r.requestId === requestId)
    if (req) req.status = response.status
  })
  const toggle = '[data-toggle-ribbon]'
  const cues = p => p.evaluate(() => window.fieldCues)
  await page.waitForSelector(toggle + '[aria-expanded="true"]')
  for (const p of [guest, page]) {
    // Первый жест в верхнем документе разблокирует Web Audio у обоих игроков.
    await p.click(toggle)
    await p.waitForSelector(toggle + '[aria-expanded="false"]')
    await p.click(toggle)
    await p.waitForSelector(toggle + '[aria-expanded="true"]')
    await p.waitFor(() => !!window.effects, { label: 'Шина игровых эффектов' })
  }
  await page.waitForSelector('.turn-rail[data-rows="2"]')
  if (compact) {
    await page.click('[aria-label="Добавить ряд"]')
    await page.waitForSelector('.turn-rail[data-rows="3"]')
    await wait(350)
    await snap(page, 'three-rows')
  }
  for (const p of [page, guest]) {
    await watchStreet(p)
    await p.evaluate(() => {
      function measure() {
        const doc = window.streetWatch.doc
        const labels = [...doc.querySelectorAll('.field-spell-damage')].map(e => [e.textContent, e.hidden])
        if (labels.length > (window.streetWatch.allDamage?.length ?? 0)) window.streetWatch.allDamage = labels
        const ribbon = document.querySelector('.initiative-ribbon.combat')?.getBoundingClientRect()
        const banner = document.querySelector('.npc-tactic-banner')?.getBoundingClientRect()
        if (ribbon?.height && banner?.height) {
          window.streetWatch.bannerGap = Math.min(window.streetWatch.bannerGap ?? Infinity, banner.top - ribbon.bottom)
        }
        requestAnimationFrame(measure)
      }
      requestAnimationFrame(measure)
    })
  }
  const finish = await record(page)
  if (weapon) {
    await attack(page, snap)
    await decide(page, guest, read, requests)
    if (decline) return finish()
    await wait(840)
    await snap(page, 'strike')
    await wait(4160)
    await Promise.all([snap(page, 'outcome'), snap(guest, 'witness')])
    await finish()
    console.log(requests)
    assert.equal(requests.length, 1)
    if (requests[0].status !== 200) {
      const { body } = await page.command('Network.getResponseBody', { requestId: requests[0].requestId })
      console.log('Отказ атаки', JSON.parse(body).error)
    }
    assert.equal(requests[0].status, 200)
    assert.equal(requests[0].command.item_id, 'street-dagger')
    assert.ok(requests[0].command.resident_id)
    for (const [i, client] of [page, guest].entries()) {
      const current = await read(i)
      assert.ok(current.battleLog.some(row => row.worldWeapon && row.targetId === requests[0].command.resident_id))
      await checkInitiative(client, current)
    }
    return
  }
  await wait(600)
  await page.click(toggle)
  await page.waitForSelector(toggle + '[aria-expanded="false"]')
  await page.waitForSelector('.turn-rail[hidden]', { visible: false })
  await wait(450)
  await snap(page, 'hidden')
  await page.click(toggle)
  await page.waitForSelector('.turn-rail:not([hidden])')
  const cancel = await aim(page)
  await wait(1150)
  await snap(page, 'aim')
  if (!before) assert.equal((await field(page)).charge, 'fireball')
  const overlap = await page.evaluate(frame => {
    const doc = document.querySelector(frame).contentDocument
    const hint = doc.querySelector('#hint')
    if (!hint?.checkVisibility({ visibilityProperty: true, opacityProperty: true })) return false
    const a = hint.getBoundingClientRect()
    const b = doc.querySelector('.field-spell-hint').getBoundingClientRect()
    return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom
  }, frame)
  if (compact) {
    await press(page, 'Escape', 'Escape', 27)
    await page.waitFor(frame => !!document.querySelector(frame)?.contentDocument.querySelector('#world:not([data-casting])'),
      { args: [frame], label: 'Отмена через Escape' })
  } else await clickGround(page, cancel, 'right')
  await wait(950)
  await snap(page, 'cancel')
  assert.equal((await field(page)).charge, undefined)
  assert.equal(slots(await read(0)), 2)
  assert.equal(requests.length, 0)
  assert.deepEqual(await cues(page), [])
  assert.deepEqual(await cues(guest), [])
  if (aimOnly) return finish()
  const point = await aim(page)
  await wait(1100)
  for (const p of [page, guest]) await p.evaluate(() => { window.effects.peak = 0 })
  await clickGround(page, point, 'left')
  if (street && !before) await decide(page, guest, read, requests)
  if (decline) return finish()
  await page.waitFor(() => window.fieldCues.length, { label: 'Эффект и сигнал звука у заклинателя' })
  await wait(550)
  await snap(page, 'flight')
  await wait(1120)
  await Promise.all([snap(page, 'burst'), snap(guest, 'witness')])
  await wait(street && !before ? 4900 : 2100)
  await snap(page, 'outcome')
  await finish()
  assert.equal(requests.length, 1)
  const [{ requestId, command, status }] = requests
  assert.equal(status, 200)
  assert.equal(command.spell_id, 'fireball')
  assert.equal(command.actor_id, 'mirta')
  const result = JSON.parse((await page.command('Network.getResponseBody', { requestId })).body)
  const destination = { ...command.world_to, floor: 0 }
  console.log(command.world_to, result.mechanics.map(e => e.event_type))
  if (street && !before) {
    assert.equal(slots(result.authoritative_state), 2)
    assert.equal(result.mechanics.filter(e => e.event_type === 'PartyDecisionOpened').length, 1)
    assert.ok(!result.mechanics.some(e => e.event_type === 'SpellCast'))
  } else {
    assert.equal(slots(result.authoritative_state), 1)
    const events = result.mechanics.filter(e => e.event_type === 'SpellCast')
    assert.equal(events.length, 1)
    assert.equal(events[0].actor_id, 'mirta')
    assert.deepEqual(events[0].payload, {
      spell_id: 'fireball', world_cast: true, world_from: origin, world_to: destination, radius_feet: 20,
    })
  }
  for (const [i, client] of [page, guest].entries()) {
    await client.waitFor(() => window.fieldCues.length, { label: 'Сигнал эффекта на обоих экранах' })
    assert.deepEqual(await cues(client), ['fireball'])
    const peak = await client.evaluate(() => window.effects.peak)
    console.log('Пик эффектов', i, peak)
    assert.ok(peak > .0001, 'Нет сигнала после регулятора громкости')
    const state = await read(i)
    assert.equal(slots(state), 1)
    if (!before) {
      const fx = await field(client)
      console.log('На экране', i, fx)
      assert.ok(fx.flight && fx.scorches > 0)
      if (street) {
        const hits = state.battleLog.find(row => row.worldCast)?.worldHits
        console.log('Урон жителям', hits?.map(hit => [hit.residentId, hit.damage, hit.hp, hit.position.x, hit.position.z]))
        assert.ok(hits?.length >= 2, 'Должно быть несколько пострадавших')
        assert.ok(fx.alarms.length > 0, 'Нет видимой реакции прохожих')
        // Житель за краем кадра получает урон без видимой подписи. Сверяем каждое число
        // с журналом и отдельно требуем несколько видимых попаданий на обоих экранах.
        assert.deepEqual(fx.allDamage.map(([label]) => label), hits.map(hit => '−' + hit.damage))
        assert.ok(fx.damage.length >= 2)
        if (aftermath) {
          assert.ok(!state.mechanics.combat?.active)
          assert.equal(state.mechanics.world_turns?.actor_id, 'mirta')
        } else await checkInitiative(client, state)
      } else assert.deepEqual(fx.damage, [])
    }
    if (!street || before) assert.ok(!state.mechanics.combat?.active)
    const casts = state.battleLog.filter(e => e.worldCast)
    assert.equal(casts.length, 1)
    assert.deepEqual(casts[0].worldTo, destination)
    assert.equal(casts[0].actorId, 'mirta')
    assert.equal(casts[0].spellId, 'fireball')
  }
  await page.command('Page.reload', { ignoreCache: true })
  await waitForParty(page, 'mirta')
  if (!before) {
    await page.waitFor(frame => document.querySelector(frame).contentDocument.querySelector('#world').dataset.scorches > 0,
      { args: [frame], label: 'После входа снова виден след Огненного шара' })
    if (!street) await turnCamera(page, false, false, 0)
  }
  await wait(1000)
  await snap(page, 'reload')
  assert.deepEqual(await cues(page), [])
  assert.equal(slots(await read(0)), 1)
  assert.equal(requests.length, 1)
  assert.equal(overlap, false, 'Подсказка разговора перекрывает прицел')
  console.log('Один Огненный шар, два свидетеля, после входа осталась одна ячейка', destination)
  if (second) await secondBall(page, guest, read, requests)
}

// Второй шар уже во время боя. Кликом по земле выбираем прохожих к востоку от фонтана.
// Прогноз берём из тех же сообщений, которые получает открытая 3D-карта игрока.
async function secondBall(page, guest, read, requests) {
  const panel = '.open-world-party .travel-vote[data-world-assault="true"]'
  const tile = '[data-tile-id="fireball"]:enabled'
  const shown = (p, q) => p.evaluate(q => !!document.querySelector(q)?.getClientRects().length, q)
  for (let turn = 0; turn < 5; turn++) {
    const { mechanics: { combat } } = await read(0)
    const active = combat.initiative[combat.active_index].actor_id
    console.log('Ход', active, combat.round)
    if (active === 'mirta' && combat.round >= 2) break
    const client = active === 'mirta' ? page : active === 'runa' ? guest : null
    if (client) {
      const end = '.end-turn-hotbar:enabled'
      await client.waitForSelector(end)
      await client.click(end)
      await wait(600)
      const confirm = '.end-turn-confirm button.confirm'
      if (await shown(client, confirm)) await client.click(confirm)
    }
    await wait(2500)
  }
  await page.command('Page.bringToFront')
  // Поворачиваем камеру вправо, чтобы видеть прилавки у восточных домов.
  for (const [type, x, buttons] of [['mousePressed', 460, 1], ['mouseMoved', 578, 1], ['mouseReleased', 578, 0]]) {
    await page.command('Input.dispatchMouseEvent', { type, x, y: 460, buttons, button: 'left', clickCount: 1 })
  }
  await wait(500)
  await snap(page, 'second-turn')
  if (!await shown(page, tile)) await page.click('[data-deck="magic"]')
  await page.waitForSelector(tile)
  let moves = 0
  page.on('Network.requestWillBeSent', ({request}) => {
    if (new URL(request.url).pathname === '/api/campaigns/' + code + '/commands' && request.postData
      && JSON.parse(request.postData).command?.command_type === 'MoveActor') moves++
  })
  const noRoute = async () => {
    assert.equal(await page.evaluate(frame => {
      const combat = document.querySelector(frame).contentWindow.partyState.combat
      return !!combat && !combat.preview && !combat.selectedPoint && !combat.casting
    }, frame), true, 'Точка заклинания не должна превращаться в маршрут без нового наведения')
    assert.equal(moves, 0)
  }
  const finish = await record(page, resolve(output, 'second'))
  try {
    await page.click(tile)
    await page.waitFor(frame => document.querySelector(frame).contentWindow.partyState.combat?.pointTarget,
      { args: [frame], label: 'Прицел по площади в бою' })
    const rect = await page.evaluate(frame => document.querySelector(frame).getBoundingClientRect().toJSON(), frame)
    let target
    for (const y of [.34, .41, .29, .48]) {
      for (const x of [.77, .66, .55, .44, .33, .85, .21]) {
        const point = { x: Math.round(rect.left + rect.width * x), y: Math.round(rect.top + rect.height * y) }
        await page.command('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point })
        await wait(150)
        const aim = await page.evaluate(frame => {
          const { center, originCell, preview } = document.querySelector(frame).contentWindow.partyState.combat
          if (!preview?.valid || preview.danger || preview.spellId !== 'fireball') return
          return { x: center.x + preview.point.x - 1.524 * originCell.x, z: center.z + preview.point.z - 1.524 * originCell.y }
        }, frame)
        if (!aim) continue
        console.log('Восток', point, aim)
        if (Math.hypot(aim.x - 1114, aim.z - 218) < 3.9) { target = point; break }
      }
      if (target) break
    }
    assert.ok(target, 'У прилавков не нашлось доступной точки')
    await wait(750)
    await snap(page, 'second-aim')
    await press(page, 'Escape', 'Escape', 27)
    await page.waitFor(frame => !document.querySelector(frame).contentWindow.partyState.combat.pointTarget,
      { args: [frame], label: 'Отмена боевого прицела' })
    assert.equal(slots(await read(0)), 1)
    assert.equal(requests.length, 1)
    await wait(550)
    await snap(page, 'second-cancel')
    await noRoute()
    if (!await shown(page, tile)) await page.click('[data-deck="magic"]')
    await page.click(tile)
    await page.waitFor(frame => document.querySelector(frame).contentWindow.partyState.combat?.pointTarget,
      { args: [frame], label: 'Повторный выбор Огненного шара' })
    await page.command('Input.dispatchMouseEvent', { type: 'mouseMoved', ...target })
    await wait(900)
    await clickGround(page, target, 'left')
    await guest.waitForSelector(panel + ' [data-vote=accept]:enabled')
    const state = await read(0)
    assert.equal(slots(state), 1)
    assert.ok(state.mechanics.combat.active)
    assert.equal(state.agentInteraction?.scenarioHostility?.npcId, 'world-assault')
    await Promise.all([snap(guest, 'second-decision'), snap(page, 'second-proposal')])
    await guest.click(panel + ' [data-vote=accept]')
    await page.waitFor(panel => !document.querySelector(panel), { args: [panel], label: 'Согласие в бою' })
    await wait(1650)
    await Promise.all([snap(page, 'second-burst'), snap(guest, 'second-witness')])
    await wait(2700)
    await snap(page, 'second-outcome')
    await noRoute()
    await wait(800)
    await page.command('Input.dispatchMouseEvent', { type:'mouseMoved', x:target.x-6, y:target.y })
    await page.waitFor(frame => {
      const combat = document.querySelector(frame).contentWindow.partyState.combat
      return combat?.movementMode && combat.preview && !combat.preview.spellId
    }, {args:[frame],label:'Новое наведение снова показывает путь'})
    assert.equal(moves, 0)
    assert.equal(requests.length, 2)
    assert.ok(requests[1].command.to && !requests[1].command.world_to)
    for (const i of [0, 1]) {
      const next = await read(i)
      assert.equal(slots(next), 0)
      const hits = next.battleLog.find(row => row.spellId === 'fireball' && !row.worldCast && row.worldHits?.length)?.worldHits
      console.log('Вторая область', i, hits)
      assert.ok(hits?.length > 0)
      assert.equal(next.worldScorches?.length, 2)
    }
  } finally { await finish() }
}
