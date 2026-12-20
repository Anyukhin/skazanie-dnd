import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import * as THREE from 'three'
import { compileClientModules } from './kit/client-ts.mjs'
import { deserializeTacticalMap, serializeTacticalMap, setCell } from '../server/tactical-map.mjs'

const { modules: [council, scene3d, client, prologue, voices, catalog, performance] } = await compileClientModules([
  'src/astohan-council.ts', 'src/board3d-scene.ts', 'src/tactical-map-client.ts', 'src/astohan-prologue.ts', 'src/astohan-speech.ts', 'src/local-voices.ts', 'src/astohan-performance.ts',
])
const raw = JSON.parse(readFileSync(new URL('../data/authored-location-maps-v1.json', import.meta.url), 'utf8'))
  .maps.find(m => m.locationId === 'astohan-stormberg')

test('Арес делает паузу между предложениями и по-разному заканчивает вопрос и утверждение', () => {
  const pose = performance.phraseMotion('Куда? Сюда.', 4)
  assert.equal(pose(0).jaw, 0)
  assert.ok(pose(.5).jaw > .6)
  assert.ok(pose(1.7).nod < 0)
  assert.equal(pose(2).jaw, 0)
  assert.ok(pose(3.7).nod > 0)
  assert.equal(pose(4).jaw, 0)
})

function gallery(hidden = []) {
  const map = deserializeTacticalMap(raw)
  for (let y = 2; y < 14; y++) for (let x = 7; x < 17; x++) {
    setCell(map, x, y, { revealed: !hidden.includes(x + ',' + y) })
  }
  return client.decodeTacticalMap(serializeTacticalMap(map))
}

function opening() {
  return {
    scene: { turn: 1 },
    players: [{ id: 'hero', hp: 16, x: 9, y: 9 }],
    scene_npcs: [{ id: 'astohan-ares', stance: 'neutral', alive: true, x: 13, y: 5 }],
    worldMemory: { quests: [{ id: 'quest:astohan-crown-report', status: 'offered' }] },
    scene_dialogues: { 'astohan-ares': { options: [{ id: 'task', asked: false }] } },
  }
}

test('Арес обращается к готовому герою только до решения по первому поручению', () => {
  const map = gallery()
  const canPlay = (state, board = map, combat = false) => council.canShowAudience(state, board, 'hero', combat)
  assert.equal(canPlay(opening()), true)
  assert.equal(canPlay(opening(), map, true), false)
  assert.equal(canPlay(opening(), gallery(['13,5'])), false)
  assert.equal(canPlay(opening(), { ...map, props: [] }), false)
  assert.equal(canPlay(opening(), { ...map, locationId: 'other' }), false)
  for (const change of [
    s => { s.players[0].characterSetupRequired = true },
    s => { s.players[0].characterSetupStage = 'leveling' },
    s => { s.scene_npcs[0].stance = 'hostile' },
    s => { s.scene_npcs[0].alive = false },
    s => { s.scene.turn++ },
    s => { s.worldMemory.quests[0].status = 'active' },
    s => { s.scene_dialogues['astohan-ares'].options[0].asked = true },
    s => { delete s.scene_dialogues },
  ]) {
    const state = opening()
    change(state)
    assert.equal(canPlay(state), false)
  }
})

test('пролог открывается лишь в начале Асстохана, до первой аудиенции и один раз для игрока', () => {
  const state = opening()
  const map = deserializeTacticalMap(raw)
  for (const actor of [...state.players, ...state.scene_npcs]) setCell(map, actor.x, actor.y, { revealed: true })
  state.scene.map = serializeTacticalMap(map)
  state.sessionCode = 'ROOM'
  state.campaignConcept = { world_template_id: 'astohan-plains' }
  const seen = new Set()
  const start = () => prologue.canStartPrologue(state, 'hero', key => seen.has(key), 'skazanie-prologue:ROOM:player')
  assert.equal(start(), true)
  seen.add('skazanie-prologue:ROOM:other')
  assert.equal(start(), true)
  seen.add('skazanie-prologue:ROOM:player')
  assert.equal(start(), false)
  seen.clear()
  seen.add('skazanie-audience:ROOM:hero')
  assert.equal(start(), false)
  seen.clear()
  state.scene.turn++
  assert.equal(start(), false)
  state.scene.turn = 1
  state.campaignConcept.world_template_id = 'other'
  assert.equal(start(), false)
})

test('вступление вместе с аудиенцией занимает около минуты, без скрытых поручений', () => {
  const count = prologue.prologueShots.length
  const wide = prologue.prologueScroll(464, Array(count).fill(365))
  assert.equal(wide.duration + prologue.address.at(-1).until * 1000, 61_000)
  const long = prologue.prologueScroll(360, Array(count).fill(600))
  assert.ok(long.duration > wide.duration)
  assert.ok(Math.abs(long.distance / long.duration * 1000 - 49) < .001)
  assert.equal(new Set(prologue.prologueShots.map(p => p.scene)).size, count)
  for (const { scene } of prologue.prologueShots) {
    assert.ok(readFileSync(new URL('../public/assets/scenes/' + scene + '.webp', import.meta.url)).length)
  }
  const story = [...prologue.prologueShots, ...prologue.address].map(p => p.text).join(' ')
  for (const term of ['Ивару', 'Мирой', 'Орену', 'отряд', 'донесения', 'Саргата']) assert.ok(story.includes(term))
  assert.doesNotMatch(story, /колокол|кладк|Гедрик|монет|изнутри/iu)
})

test('аудиенция проходит в столице до въезда в Штормберг, адрес первой карты сохранён', () => {
  const world = JSON.parse(readFileSync(new URL('../data/campaign-worlds-v1.json', import.meta.url), 'utf8'))
    .templates.find(t => t.id === 'astohan-plains')
  const city = world.world_map.locations.find(place => place.id === 'astohan-stormberg')
  assert.equal(city.kind, 'city')
  assert.equal(world.opening.scene.locationId, city.id)
  assert.equal(world.opening.npcs.find(n => n.id === 'astohan-ares').location, city.name)
  assert.match(world.opening.npcs.find(n => n.id === 'astohan-ares').summary, /за пределами Асстоханских равнин/)
  assert.match(city.cityOverview.summary, /ратуши/)
  assert.doesNotMatch(city.cityOverview.summary, /столиц|дворец Ареса/iu)
  for (const story of [prologue.prologueShots.map(p => p.text).join(' '), world.opening.narration]) {
    assert.match(story, /столиц[ау] Валедора.*Арес передаёт вам карту.*Штормберг/iu)
    assert.match(story, /первый город/iu)
  }
})

test('выбор системного голоса исключает сторонние сервисы и другие языки', () => {
  const online = { lang: 'ru-RU', name: 'Pavel', localService: false }
  const wrong = { lang: 'en-US', name: 'Irina', localService: true }
  assert.equal(catalog.localVoice([online, wrong], true), null)
  const pavel = { ...online, localService: true }
  const irina = { ...wrong, lang: 'ru_RU' }
  assert.equal(catalog.localVoice([online, irina, pavel], true), pavel)
  assert.equal(catalog.localVoice([online, irina, pavel], false), irina)
})

test('архивист, посланница и маршал смотрят через стол, Арес обращён к героям', () => {
  const map = gallery()
  for (const [id, y] of [['oren', 10], ['mira', 8], ['ivara', 9], ['ares', 5]]) {
    const npc = { id: 'astohan-' + id, x: 13, y, kind: 'neutral' }
    const angle = council.councilFacing(map, npc, false)
    assert.ok(Math.sin(angle) < -.5)
    assert.equal(Math.cos(angle) > 0, id === 'ares')
    assert.equal(council.councilFacing(map, { ...npc, defeated: true }, false), undefined)
    assert.equal(council.councilFacing({ ...map, props: [] }, npc, false), undefined)
  }
  const hero = { ...opening().players[0], kind: 'hero' }
  assert.ok(Math.sin(council.councilFacing(map, hero, true)) > 0)
  assert.equal(council.councilFacing(map, hero, false), undefined)
})

test('витраж освещает стол только в раскрытой галерее с включённым светом', () => {
  const light = (hidden, options = {}) => {
    const scene = scene3d.createBoard3DScene(gallery(hidden), options)
    try { return scene.group.getObjectByName('gallery-bounce')?.intensity ?? 0 }
    finally { scene.dispose() }
  }
  assert.ok(light([]) > light([], { darkness: .95 }))
  assert.equal(light(['12,2']), 0, 'скрыто окно')
  assert.equal(light(['12,5']), 0, 'скрыт след на полу')
  assert.equal(light([], { lighting: false }), 0)
  assert.equal(light([], { landscapeDetail: 'minimal' }), 0)
})

test('ковёр обходит туман, витражи не перехватывают выбор и уходят со стороны камеры', () => {
  const map = gallery(['9,4', '10,2'])
  map.props.find(prop => prop.id === 'war-table').interactive = true
  const scene = scene3d.createBoard3DScene(map)
  try {
    const carpet = scene.group.getObjectByName('council-carpet')
    const windows = scene.group.getObjectByName('gallery-windows')
    assert.equal(carpet.geometry.attributes.position.count, (8 * 8 - 1) * 6)
    assert.equal(windows.getObjectsByProperty('name', 'gallery-bay').length, 4)
    const targets = scene.getPropPickTargets()
    assert.ok(targets.some(t => t.propId === 'war-table'))
    assert.ok(targets.every(t => !t.object.getObjectByName('council-carpet') && !t.object.getObjectByName('gallery-windows')))
    const camera = new THREE.OrthographicCamera()
    scene.updatePropVisibility(camera)
    assert.equal(windows.visible, true)
    camera.rotation.y = Math.PI
    scene.updatePropVisibility(camera)
    assert.equal(windows.visible, false)
  } finally { scene.dispose() }
})

test('при открытии, повторе и смене сцены звук выключен. Выход прерывает только свою реплику', t => {
  const calls = []
  const voice = { lang: 'ru-RU', name: 'Павел', localService: true }
  const synth = Object.assign(new EventTarget(), {
    getVoices: () => [voice],
    speak: u => calls.push(u),
    cancel: () => calls.push('cancel'),
    pause: () => calls.push('pause'),
    resume: () => calls.push('resume'),
  })
  const before = [globalThis.window, globalThis.SpeechSynthesisUtterance]
  globalThis.window = { speechSynthesis: synth }
  globalThis.SpeechSynthesisUtterance = class { constructor(text) { this.text = text } }
  t.after(() => {
    for (const [i, key] of ['window', 'SpeechSynthesisUtterance'].entries()) {
      if (before[i] === undefined) delete globalThis[key]
      else globalThis[key] = before[i]
    }
  })
  const button = { setAttribute() {} }
  for (const king of [false, true]) {
    const scene = voices.sceneSpeech(button, king)
    scene.say('На карте три донесения.')
    synth.dispatchEvent(new Event('voiceschanged'))
    assert.deepEqual(calls, [])
    button.onclick()
    const first = calls.shift()
    assert.equal(first.voice, voice)
    assert.equal(scene.hold(5), false)
    first.onstart()
    assert.equal(first.volume, .75)
    catalog.setVoiceVolume(.37)
    assert.equal(first.volume, .37)
    assert.equal(scene.hold(25), true)
    assert.equal(scene.hold(3000), false)
    scene.pause(true)
    scene.pause(true)
    catalog.setVoiceVolume(.75)
    assert.equal(first.volume, .75)
    scene.pause(false)
    scene.pause(false)
    scene.reset()
    scene.say('Повтор.')
    scene.dispose()
    assert.deepEqual(calls.splice(0), ['pause', 'resume', 'cancel'])
    const replay = voices.sceneSpeech(button, king)
    replay.say('Вторая сцена.')
    assert.deepEqual(calls, [])
    button.onclick()
    replay.dispose()
    assert.equal(calls.shift().text, 'Вторая сцена.')
    assert.equal(calls.shift(), 'cancel')
  }
  const speech = catalog.playVoice({ id: 'device:test', name: voice.name, device: voice }, ['Первая.', 'Вторая.'], 'ares')
  const first = calls.shift()
  first.onstart()
  speech.pause(true)
  assert.equal(catalog.hasPausedVoice(), true)
  first.onend()
  assert.deepEqual(calls.splice(0), ['pause'])
  catalog.setVoiceVolume(.25)
  speech.pause(false)
  assert.equal(catalog.hasPausedVoice(), false)
  assert.equal(calls.shift(), 'resume')
  const last = calls.shift()
  assert.equal(last.text, 'Вторая.')
  assert.equal(last.volume, .25)
  const lateStart = last.onstart
  const lateEnd = last.onend
  speech.cancel()
  lateStart()
  lateEnd()
  assert.deepEqual(calls, ['cancel'])
  catalog.setVoiceVolume(.75)
})

test('BotChat озвучивает только выбранную роль. Отмена запроса и поздний ответ сохраняют тишину', async t => {
  const prior = globalThis.window
  const requests = [], waves = [], browser = new EventTarget()
  const device = { lang: 'ru-RU', name: 'Ирина', localService: true }
  const synth = Object.assign(new EventTarget(), {
    getVoices: () => [device, { ...device, name: 'Сетевой', localService: false }],
    speak: () => assert.fail('Неожиданный синтез в браузере'),
  })
  let respond
  globalThis.window = {
    speechSynthesis: synth,
    location: { hostname: '127.0.0.1' },
    addEventListener: browser.addEventListener.bind(browser),
    fetch: async (url, options) => {
      assert.equal(options.mode, 'same-origin')
      assert.equal(options.redirect, 'error')
      if (url === '/api/voices') return Response.json({ available: true, voices: [
        { id: 'tool', gender: 'male', name: 'Мастер' }, { id: 'reader', gender: 'female', name: 'Сказительница' },
      ] })
      assert.equal(url, '/api/voices/synthesize')
      requests.push({ ...JSON.parse(options.body), signal: options.signal })
      return new Promise(resolve => { respond = resolve })
    },
  }
  let source, context, level
  globalThis.window.AudioContext = class {
    currentTime = 0
    state = 'running'
    async resume() { context = this; this.state = 'running' }
    async suspend() { this.state = 'suspended' }
    async close() { this.state = 'closed' }
    createGain() { level = {}; return { gain: level, connect() {} } }
    async decodeAudioData(bytes) {
      assert.ok(bytes instanceof ArrayBuffer)
      return { duration: 1 }
    }
    createBufferSource() {
      source = {
        connect() {}, disconnect() {},
        start() { waves.push('play') },
        stop() { waves.push('pause') },
      }
      return source
    }
  }
  t.after(() => {
    if (prior === undefined) delete globalThis.window
    else globalThis.window = prior
  })
  const settle = () => new Promise(resolve => setImmediate(resolve))
  const wav = () => new Response('stub', { headers: { 'Content-Type': 'audio/wav' } })
  let voicesList
  const stop = catalog.observeVoices(v => { voicesList = v })
  t.after(stop)
  await settle()
  assert.equal(voicesList.length, 3)
  assert.equal(catalog.chosenVoice(voicesList, 'narrator').device, device)
  catalog.selectVoice('ares', 'bot:tool')
  catalog.selectVoice('narrator', 'bot:reader')
  const button = { setAttribute() {} }
  const king = voices.sceneSpeech(button, true)
  king.say('На карте три донесения.')
  assert.equal(requests.length, 0)
  button.onclick()
  assert.equal(requests[0].voice, 'tool')
  assert.equal(king.hold(150, false), true, 'таймер реплики ждёт WAV с начала подготовки')
  assert.match(button.title, /Отменить подготовку/)
  king.dispose()
  assert.equal(king.hold(150, false), false, 'после отмены таймер свободен')
  assert.ok(requests[0].signal.aborted)
  respond(wav())
  await settle()
  assert.deepEqual(waves, [])
  const prologue = voices.sceneSpeech(button, false)
  prologue.say('Вступление.')
  assert.equal(requests.length, 1)
  button.onclick()
  assert.equal(requests[1].voice, 'reader')
  prologue.pause(true)
  respond(wav())
  await settle()
  assert.deepEqual(waves, [])
  prologue.pause(false)
  assert.deepEqual(waves, ['play'])
  assert.equal(prologue.hold(150, false), false, 'готовая запись не задерживает начало реплики')
  assert.equal(prologue.hold(150, true), true, 'дожидаемся конца звучащей реплики')
  prologue.say('Следующий кадр.')
  assert.deepEqual(waves, ['play', 'pause'])
  respond(new Response(null, { status: 503 }))
  await settle()
  assert.equal(button.textContent, 'Повторить озвучку')
  prologue.say('Без голоса.')
  assert.equal(requests.length, 3)
  prologue.dispose()
  const playback = catalog.playVoice(catalog.chosenVoice(voicesList, 'ares'), ['Проверка'], 'ares')
  browser.dispatchEvent(new Event('pagehide'))
  assert.ok(requests[3].signal.aborted)
  respond(wav())
  await settle()
  assert.deepEqual(waves, ['play', 'pause'])
  playback.cancel()
  const progress = []
  const long = catalog.playVoice(catalog.chosenVoice(voicesList, 'ares'), ['Раз.', 'Два.'], 'ares', {
    preparing: (index, total) => progress.push([index, total]),
    start: () => progress.push('start'), finish: error => progress.push(error),
  })
  respond(wav())
  await settle()
  const first = source
  context.currentTime = .42
  long.pause(true)
  assert.equal(catalog.hasPausedVoice(), true)
  assert.equal(context.state, 'suspended')
  assert.equal(long.waveTime(), .42)
  catalog.setVoiceVolume(.33)
  assert.equal(level.value, .33)
  long.pause(false)
  assert.equal(context.state, 'running')
  assert.equal(long.waveTime(), .42)
  assert.equal(first, source)
  assert.equal(requests.length, 5)
  long.pause(true)
  const lateEnd = source.onended
  lateEnd()
  assert.equal(requests.length, 5, 'на паузе не запрашиваем следующую часть')
  long.pause(false)
  respond(wav())
  await settle()
  assert.equal(level.value, .33)
  assert.equal(long.waveTime(), 0)
  assert.notEqual(first, source)
  lateEnd()
  assert.equal(context.state, 'running')
  source.onended()
  assert.equal(context.state, 'closed')
  assert.equal(catalog.hasPausedVoice(), false)
  catalog.setVoiceVolume(.75)
  assert.deepEqual(progress, [[1, 2], 'start', [2, 2], 'start', false])
  globalThis.window.location.hostname = 'remote.example'
  let rejected = false
  catalog.playVoice(catalog.chosenVoice(voicesList, 'ares'), ['Проверка'], 'ares', {
    finish: error => { rejected = error },
  })
  assert.equal(rejected, true)
  assert.equal(requests.length, 6)
})
