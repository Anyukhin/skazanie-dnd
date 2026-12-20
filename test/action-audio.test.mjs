// Звуки действий: кнопки, кость, ход, шаги, двери, сундуки, падение.
//
// Движок — тот же `src/combat-audio.ts` (шина, лимит голосов, mute), записи —
// раздел `actions` манифеста. Пока записей нет, всё молчит без ошибок; эти
// тесты подставляют манифест с вымышленными адресами и проверяют выбор,
// порог частоты, уровни и сопоставление, а не сами файлы.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'

import { compileClientModules, repositoryRoot } from './kit/client-ts.mjs'

const { modules: [engine, mapping], load } = await compileClientModules(['src/combat-audio.ts', 'src/action-audio.ts'], { prefix: 'action-audio-' })
const { combatAnimationCuesFromEvents } = await load('src/combat-animation.ts')
const {
  createCombatAudio, combatAudioActionClips, combatAudioActionGain, combatAudioPhaseGain, combatAudioProfile,
  COMBAT_AUDIO_ACTION_LEVEL_DB, COMBAT_AUDIO_ACTION_THROTTLE_MS,
} = engine
const {
  ACTION_AUDIO_KEYS, ACTION_AUDIO_FAMILIES, actionAudioFamily, actionAudioKeyCandidates, actionAudioKeyForElement,
  stepAudioKeyForCell, moveStepAudioPlan, sceneAudioSnapshot, sceneActionAudioCues, turnStartAudioKey,
} = mapping

class FakeParam {
  constructor(value = 0) { this.value = value; this.events = [] }
  cancelScheduledValues(at) { this.events.push(['cancel', at]) }
  setValueAtTime(value, at) { this.value = value; this.events.push(['set', value, at]) }
  linearRampToValueAtTime(value, at) { this.value = value; this.events.push(['ramp', value, at]) }
}

class FakeGain {
  constructor() { this.gain = new FakeParam() }
  connect(destination) { this.destination = destination; return destination }
  disconnect() { this.disconnected = true }
}

class FakeSource {
  constructor() { this.listeners = new Map(); this.starts = []; this.stops = []; this.playbackRate = new FakeParam(1) }
  connect(destination) { this.destination = destination; return destination }
  disconnect() { this.disconnected = true }
  addEventListener(name, listener) { this.listeners.set(name, listener) }
  start(when) { this.starts.push(when) }
  // Плановая остановка в будущем (конец клипа) не завершает голос сразу.
  stop(when) { this.stops.push(when); if (when <= 10) this.listeners.get('ended')?.() }
}

class FakeContext {
  constructor() { this.state = 'suspended'; this.currentTime = 10; this.destination = {}; this.sources = []; this.gains = [] }
  createGain() { const gain = new FakeGain(); this.gains.push(gain); return gain }
  createBufferSource() { const source = new FakeSource(); this.sources.push(source); return source }
  async resume() { this.state = 'running' }
  async close() { this.state = 'closed' }
}

function timers() {
  const queue = []
  return {
    queue,
    setTimeout(handler, delay) { const timer = { handler, delay, cancelled: false }; queue.push(timer); return timer },
    clearTimeout(timer) { timer.cancelled = true },
    flush: async () => {
      for (const timer of [...queue].sort((left, right) => left.delay - right.delay)) {
        if (!timer.cancelled) timer.handler()
        for (let tick = 0; tick < 6; tick += 1) await Promise.resolve()
      }
      await new Promise((resolve) => setImmediate(resolve))
    },
  }
}

function clips(...ids) {
  return Object.fromEntries(ids.map((id) => [id, { url: `/sfx/${id}.ogg` }]))
}

/** Движок с управляемыми часами порога и загрузчиком, помнящим адреса. */
async function harness(manifest, extra = {}) {
  const context = new FakeContext()
  const clock = { now: 0 }
  const loader = async (url) => ({ duration: .2, url })
  const audio = createCombatAudio({ muted: false, audioContextFactory: () => context, manifest, loader, now: () => clock.now, ...extra })
  await audio.unlock()
  const played = () => context.sources.map((source) => source.buffer?.url)
  return { audio, context, clock, played }
}

test('Звон не теряется при одновременной смене хода и не повторяется в той же пачке', async () => {
  const manifest = JSON.parse(readFileSync(join(repositoryRoot, 'public/assets/audio/combat/manifest.json'), 'utf8'))
  const { audio, played } = await harness(manifest)
  assert.equal(await audio.playAction('turn:start'), true)
  assert.equal(await audio.playAction('alarm:bell'), true)
  assert.equal(await audio.playAction('alarm:bell'), false)
  assert.equal(played().length, 2)
  await audio.dispose()
})

test('варианты действия чередуются без повтора подряд', async () => {
  const manifest = { version: 1, clips: clips('click-a', 'click-b', 'click-c'), profiles: {}, actions: { 'ui:click': ['click-a', 'click-b', 'click-c'] } }
  const { audio, clock, played } = await harness(manifest)
  for (let index = 0; index < 12; index += 1) {
    clock.now += 1_000
    assert.equal(await audio.playAction('ui:click'), true)
  }
  const urls = played()
  assert.equal(urls.length, 12)
  for (let index = 1; index < urls.length; index += 1) assert.notEqual(urls[index], urls[index - 1], `повтор подряд на ${index}`)
  assert.ok(new Set(urls).size >= 2)
  await audio.dispose()
})

test('порог частоты: шаги и щелчки не строчат пулемётом, семейства независимы', async () => {
  const manifest = { version: 1, clips: clips('step', 'click'), profiles: {}, actions: { step: 'step', 'ui:click': 'click' } }
  const { audio, clock, context } = await harness(manifest)
  assert.equal(await audio.playAction('step:stone'), true)
  clock.now += COMBAT_AUDIO_ACTION_THROTTLE_MS.step - 10
  assert.equal(await audio.playAction('step:wood'), false, 'второй шаг раньше порога молчит')
  assert.equal(await audio.playAction('ui:click'), true, 'щелчок — своё семейство')
  clock.now += 10
  assert.equal(await audio.playAction('step:stone'), true)
  // Пачка, пришедшая разом, не проскакивает порог, пока грузится первая запись.
  clock.now += 10_000
  const burst = await Promise.all([audio.playAction('ui:click'), audio.playAction('ui:click'), audio.playAction('ui:click')])
  assert.deepEqual(burst, [true, false, false])
  assert.equal(context.sources.length, 4)
  for (const family of ACTION_AUDIO_FAMILIES) assert.ok(COMBAT_AUDIO_ACTION_THROTTLE_MS[family] > 0, family)
  await audio.dispose()
})

test('mute, скрытая вкладка и закрытый жестом контекст молчат; mute снимает звучащий голос', async () => {
  const manifest = { version: 1, clips: clips('door'), profiles: {}, actions: { 'door:open': 'door' } }
  const muted = createCombatAudio({ muted: true, audioContextFactory: () => new FakeContext(), manifest, loader: async () => ({ duration: .2 }) })
  await muted.unlock()
  assert.equal(await muted.playAction('door:open'), false)
  await muted.dispose()

  const locked = createCombatAudio({ muted: false, audioContextFactory: () => new FakeContext(), manifest, loader: async () => ({ duration: .2 }) })
  assert.equal(await locked.playAction('door:open'), false, 'до жеста контекста нет')
  await locked.dispose()

  const hidden = await harness(manifest, { isVisible: () => false })
  assert.equal(await hidden.audio.playAction('door:open'), false)
  await hidden.audio.dispose()

  const { audio, context, clock } = await harness(manifest)
  assert.equal(await audio.playAction('door:open'), true)
  const [source] = context.sources
  audio.cancel()
  assert.equal(source.stops.length, 1, 'пропуск анимации и смена раздела не обрывают звук действия')
  audio.setMuted(true)
  assert.equal(source.stops.length, 2, 'mute снимает звучащий голос действия')
  clock.now += 10_000
  assert.equal(await audio.playAction('door:open'), false)
  audio.setMuted(false)
  audio.setVisible(false)
  clock.now += 10_000
  assert.equal(await audio.playAction('door:open'), false)
  await audio.dispose()
})

test('нет раздела, ключа или клипа — false без исключений', async () => {
  const withoutSection = await harness({ version: 1, clips: clips('x'), profiles: {} })
  assert.equal(await withoutSection.audio.playAction('ui:click'), false)
  assert.equal(await withoutSection.audio.playAction('dice:roll'), false)
  assert.equal(withoutSection.context.sources.length, 0)
  await withoutSection.audio.dispose()

  const broken = await harness({ version: 1, clips: clips('x'), profiles: {}, actions: { 'ui:click': ['missing'], 'dice:roll': [], 'chest:open': 42 } })
  assert.equal(await broken.audio.playAction('ui:click'), false, 'id без клипа')
  assert.equal(await broken.audio.playAction('dice:roll'), false, 'пустой список')
  assert.equal(await broken.audio.playAction('chest:open'), false, 'неверный тип')
  assert.equal(await broken.audio.playAction('no-such-key'), false, 'ключ вне словаря')
  assert.equal(await broken.audio.playAction(''), false)
  await broken.audio.dispose()

  const failing = await harness({ version: 1, clips: clips('x'), profiles: {}, actions: { 'turn:start': 'x' } }, { loader: async () => { throw new Error('404') } })
  assert.equal(await failing.audio.playAction('turn:start'), false, 'ошибка загрузки — тишина')
  await failing.audio.dispose()

  assert.deepEqual(combatAudioActionClips(null, 'ui:click').clipIds, [])
  assert.deepEqual(combatAudioActionClips({ version: 1, clips: {}, profiles: {}, actions: [] }, 'ui:click').clipIds, [])
})

test('уровни семейств: интерфейс заметно тише удара, падение — почти как удар', async () => {
  const impact = combatAudioPhaseGain('impact')
  const gain = (key) => combatAudioActionGain(key)
  assert.ok(COMBAT_AUDIO_ACTION_LEVEL_DB.ui <= -12, 'щелчок минимум на 12 дБ тише попадания')
  assert.ok(gain('ui:click') < gain('step:stone'))
  assert.ok(gain('step:stone') < gain('dice:roll'))
  assert.ok(gain('dice:roll') < gain('door:open'))
  assert.ok(gain('door:open') < gain('turn:start'))
  assert.ok(gain('turn:start') < gain('death:fall'))
  assert.ok(gain('death:fall') <= impact)
  for (const key of ACTION_AUDIO_KEYS) assert.ok(gain(key) > 0 && gain(key) <= impact, key)
  assert.equal(gain('nope'), 0)

  // Уровень доходит до голоса: пик огибающей — уровень семейства с разбросом ±1.5 дБ.
  const manifest = { version: 1, clips: clips('click', 'door'), profiles: {}, actions: { 'ui:click': 'click', 'door:open': 'door' } }
  const { audio, context } = await harness(manifest)
  await audio.playAction('ui:click', { seed: 'a' })
  await audio.playAction('door:open', { seed: 'a' })
  const peaks = context.gains.slice(1).map((node) => node.gain.events.find((event) => event[0] === 'set')?.[1])
  const spread = 10 ** (1.5 / 20)
  assert.ok(peaks[0] <= gain('ui:click') * spread && peaks[0] >= gain('ui:click') / spread, `щелчок ${peaks[0]}`)
  assert.ok(peaks[1] <= gain('door:open') * spread && peaks[1] >= gain('door:open') / spread, `дверь ${peaks[1]}`)
  await audio.dispose()
})

test('действия не приглушают атмосферу, падение — приглушает; падение звучит записью death:fall', async () => {
  const requests = []
  const manifest = { version: 1, clips: clips('door', 'fall'), profiles: {}, actions: { 'door:open': 'door', 'death:fall': 'fall' } }
  const { audio, context } = await harness(manifest, { onDuck: (request) => requests.push(request) })
  await audio.playAction('door:open')
  assert.equal(requests.length, 0)
  const death = { id: 'evt-1:death', kind: 'death', targetId: 'goblin', durationMs: 900 }
  const profile = combatAudioProfile(death, 'start', manifest)
  assert.equal(profile.key, 'action:death:fall')
  assert.equal(profile.intent, 'death')
  assert.deepEqual(profile.candidates, ['/sfx/fall.ogg'])
  assert.equal(await audio.playCue(death, 'start'), true)
  assert.equal(context.sources.at(-1).buffer.url, '/sfx/fall.ogg')
  assert.equal(requests.length, 1)
  assert.ok(requests[0].depth > 0)
  assert.equal(await audio.playCue(death, 'start'), false, 'повтор того же падения не звучит')
  // Без записи падение молчит, как и прежде.
  assert.deepEqual(combatAudioProfile(death, 'start', { version: 1, clips: {}, profiles: {} }).clipIds, [])
  await audio.dispose()
})

test('кнопки, вкладки и data-sound: сопоставление элементов', () => {
  const element = (tagName, attributes = {}, parentElement = null, extra = {}) => ({
    tagName,
    parentElement,
    getAttribute: (name) => (name in attributes ? String(attributes[name]) : null),
    ...extra,
  })
  const root = element('DIV', { id: 'root' })
  const button = element('BUTTON', { type: 'button' }, root)
  assert.equal(actionAudioKeyForElement(button), 'ui:click')
  assert.equal(actionAudioKeyForElement(element('svg', {}, button)), 'ui:click', 'щелчок по значку внутри кнопки')
  assert.equal(actionAudioKeyForElement(element('BUTTON', { type: 'submit' }, root)), 'ui:confirm')
  assert.equal(actionAudioKeyForElement(element('BUTTON', { role: 'tab' }, root)), 'ui:tab')
  const tablist = element('NAV', { role: 'tablist' }, root)
  assert.equal(actionAudioKeyForElement(element('BUTTON', {}, tablist)), 'ui:tab', 'кнопка в ряду вкладок')
  assert.equal(actionAudioKeyForElement(element('A', { href: '#x' }, root)), 'ui:click')
  assert.equal(actionAudioKeyForElement(element('A', {}, root)), null, 'якорь без адреса — не ссылка')
  assert.equal(actionAudioKeyForElement(element('INPUT', { type: 'checkbox' }, root)), 'ui:click')
  assert.equal(actionAudioKeyForElement(element('INPUT', { type: 'text' }, root)), null)
  assert.equal(actionAudioKeyForElement(element('LABEL', {}, root)), null, 'подпись не звучит дважды')
  assert.equal(actionAudioKeyForElement(element('DIV', { role: 'button' }, root)), 'ui:click')
  assert.equal(actionAudioKeyForElement(element('P', {}, root)), null)
  // Отключённое молчит.
  assert.equal(actionAudioKeyForElement(element('BUTTON', {}, root, { disabled: true })), null)
  assert.equal(actionAudioKeyForElement(element('BUTTON', { 'aria-disabled': 'true' }, root)), null)
  // data-sound на кнопке и на контейнере.
  assert.equal(actionAudioKeyForElement(element('BUTTON', { 'data-sound': 'deny' }, root)), 'ui:deny')
  assert.equal(actionAudioKeyForElement(element('BUTTON', { 'data-sound': 'confirm', type: 'button' }, root)), 'ui:confirm')
  assert.equal(actionAudioKeyForElement(element('BUTTON', { 'data-sound': 'ui:tab' }, root)), 'ui:tab')
  assert.equal(actionAudioKeyForElement(element('BUTTON', { 'data-sound': 'none' }, root)), null)
  const board = element('DIV', { 'data-sound': 'none' }, root)
  assert.equal(actionAudioKeyForElement(element('BUTTON', { class: 'board-cell' }, board)), null, 'доска глушит клетки-кнопки')
  const loud = element('DIV', { 'data-sound': 'confirm' }, board)
  assert.equal(actionAudioKeyForElement(element('BUTTON', {}, loud)), 'ui:confirm', 'ближайший data-sound сильнее дальнего')
  assert.equal(actionAudioKeyForElement(element('BUTTON', { 'data-sound': 'death:fall' }, root)), 'ui:click', 'data-sound не вызывает звук мира')
  assert.equal(actionAudioKeyForElement(null), null)
})

test('шаг по материалу и покрытию клетки, туман молчит, запасные ключи', () => {
  const cell = (material, surface = 'none', revealed = true) => ({ material, surface, revealed })
  const expected = { stone: 'step:stone', marble: 'step:stone', wood: 'step:wood', earth: 'step:earth', grass: 'step:grass', sand: 'step:sand', metal: 'step:metal', ice: 'step:ice' }
  for (const [material, key] of Object.entries(expected)) assert.equal(stepAudioKeyForCell(cell(material)), key, material)
  assert.equal(stepAudioKeyForCell(cell('stone', 'water')), 'step:water')
  assert.equal(stepAudioKeyForCell(cell('earth', 'mud')), 'step:mud')
  assert.equal(stepAudioKeyForCell(cell('stone', 'ice')), 'step:ice')
  assert.equal(stepAudioKeyForCell(cell('stone', 'rubble')), 'step:rubble')
  assert.equal(stepAudioKeyForCell(cell('wood', 'oil')), 'step:wood', 'масло звучит полом')
  assert.equal(stepAudioKeyForCell(cell('stone', 'none', false)), null, 'шаг в тумане выдал бы невидимого')
  assert.equal(stepAudioKeyForCell(null), null)

  assert.deepEqual(actionAudioKeyCandidates('step:sand'), ['step:sand', 'step:earth', 'step'])
  assert.deepEqual(actionAudioKeyCandidates('door:break'), ['door:break', 'door:open'])
  assert.deepEqual(actionAudioKeyCandidates('nope'), [])
  for (const key of ACTION_AUDIO_KEYS) {
    const family = actionAudioFamily(key)
    assert.ok(ACTION_AUDIO_FAMILIES.includes(family), key)
    for (const fallback of actionAudioKeyCandidates(key)) assert.equal(actionAudioFamily(fallback), family, `${key} → ${fallback} вне семейства`)
  }
  const manifest = { version: 1, clips: clips('dirt'), profiles: {}, actions: { 'step:earth': 'dirt' } }
  assert.deepEqual(combatAudioActionClips(manifest, 'step:sand'), { key: 'step:earth', clipIds: ['dirt'] }, 'песок без своей записи звучит землёй')
  assert.deepEqual(combatAudioActionClips(manifest, 'step:wood').clipIds, [], 'дерево не звучит землёй')
})

test('план шагов: клетка за клеткой, кривая хода, телепорт и прыжок без шагов', () => {
  const keyAt = (point) => `step:${point.x}`
  const move = { id: 'm', kind: 'move', actorId: 'hero', from: { x: 0, y: 0 }, to: { x: 3, y: 0 }, path: [{ x: 1, y: 0 }, { x: 2, y: 0 }, { x: 3, y: 0 }], durationMs: 600 }
  const linear = moveStepAudioPlan(move, keyAt)
  assert.deepEqual(linear.map((entry) => [entry.index, entry.key, entry.atMs]), [[1, 'step:1', 100], [2, 'step:2', 300], [3, 'step:3', 500]])
  const eased = moveStepAudioPlan(move, keyAt, { easing: (progress) => 1 - (1 - progress) ** 3 })
  assert.equal(eased.length, 3)
  eased.forEach((entry, index) => assert.ok(entry.atMs < linear[index].atMs, 'ease-out: фигурка проходит клетку раньше, чем при ровном ходе'))
  for (let index = 1; index < eased.length; index += 1) assert.ok(eased[index].atMs > eased[index - 1].atMs)
  // Клетка, которая молчит (туман), пропускается, остальные звучат.
  assert.deepEqual(moveStepAudioPlan(move, (point) => point.x === 2 ? null : 'step').map((entry) => entry.index), [1, 3])
  // Сокращённое движение: фигурка встаёт сразу — один шаг на финише.
  assert.deepEqual(moveStepAudioPlan({ ...move, motion: 'reduced' }, keyAt).map((entry) => [entry.index, entry.atMs]), [[3, 0]])
  // Прыжок через клетки внутри маршрута — не шаг.
  assert.deepEqual(moveStepAudioPlan({ ...move, to: { x: 6, y: 0 }, path: [{ x: 6, y: 0 }] }, keyAt), [])
  assert.deepEqual(moveStepAudioPlan({ ...move, kind: 'channel' }, keyAt), [])
  // Телепорт из события сервера — реплика канала, а не перемещения.
  const [teleport] = combatAnimationCuesFromEvents([{ event_id: 'tp-1', event_type: 'ActorMoved', actor_id: 'mage', payload: { from: { x: 0, y: 0 }, to: { x: 6, y: 2 }, teleport: true } }])
  assert.equal(teleport.kind, 'channel')
  assert.deepEqual(moveStepAudioPlan(teleport, keyAt), [])
  const [walk] = combatAnimationCuesFromEvents([{ event_id: 'walk-1', event_type: 'ActorMoved', actor_id: 'hero', payload: { from: { x: 0, y: 0 }, to: { x: 2, y: 1 }, path: [{ x: 1, y: 0 }, { x: 2, y: 1 }] } }])
  assert.equal(walk.kind, 'move')
  assert.deepEqual(moveStepAudioPlan(walk, keyAt).map((entry) => entry.index), [1, 2])
})

test('scheduleSteps: шаги по таймерам, материал и панорама клетки, повтор и отмена', async () => {
  const manifest = { version: 1, clips: clips('stone', 'wood'), profiles: {}, actions: { 'step:stone': 'stone', 'step:wood': 'wood' } }
  const clock = timers()
  const { audio, context, clock: now } = await harness(manifest, { setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout })
  const move = { id: 'm-1', kind: 'move', actorId: 'hero', from: { x: 0, y: 0 }, to: { x: 2, y: 0 }, path: [{ x: 1, y: 0 }, { x: 2, y: 0 }], durationMs: 400 }
  const spatialCalls = []
  const options = {
    keyAt: (point) => point.x === 1 ? 'step:stone' : 'step:wood',
    spatialAt: (point) => { spatialCalls.push(point); return { pan: point.x === 1 ? -.5 : .5, gain: 1 } },
  }
  const schedule = audio.scheduleSteps(move, options)
  assert.ok(schedule)
  assert.deepEqual(clock.queue.map((timer) => timer.delay), [100, 300])
  assert.equal(audio.scheduleSteps({ ...move }, options), null, 'событие и запись журнала — одно перемещение')
  assert.equal(spatialCalls.length, 0, 'панорама берётся в момент шага, а не планирования')
  // Первый таймер; часы порога сдвигаем, как прошло бы реальное время.
  clock.queue[0].handler()
  for (let tick = 0; tick < 8; tick += 1) await Promise.resolve()
  await new Promise((resolve) => setImmediate(resolve))
  now.now += 200
  clock.queue[1].handler()
  for (let tick = 0; tick < 8; tick += 1) await Promise.resolve()
  await new Promise((resolve) => setImmediate(resolve))
  assert.deepEqual(context.sources.map((source) => source.buffer.url), ['/sfx/stone.ogg', '/sfx/wood.ogg'])
  assert.deepEqual(spatialCalls, [{ x: 1, y: 0 }, { x: 2, y: 0 }])

  // Пропуск анимации отменяет ещё не прозвучавшие шаги.
  const longer = audio.scheduleSteps({ ...move, id: 'm-2' }, options)
  assert.ok(longer)
  audio.cancel()
  await clock.flush()
  assert.equal(context.sources.length, 2)

  // Телепорт и не-перемещение шагов не планируют.
  assert.equal(audio.scheduleSteps({ id: 'tp', kind: 'channel', channelType: 'teleport', actorId: 'mage', targetId: 'mage', spellId: 'misty-step', school: 'conjuration', position: { x: 4, y: 4 }, durationMs: 400 }, options), null)
  audio.setMuted(true)
  assert.equal(audio.scheduleSteps({ ...move, id: 'm-3' }, options), null, 'в mute шаги не планируются')
  await audio.dispose()
})

test('двери, сундуки и добыча звучат по смене проекции, а не по появлению', () => {
  const map = (doors, props = []) => ({ doors, props })
  const door = (id, state) => ({ id, x: 3, y: 4, state })
  const chest = (id, state) => ({ id, x: 5, y: 5, state, interaction: { kind: 'container', verbs: ['open'] } })
  const altar = (id, state) => ({ id, x: 6, y: 6, state, interaction: { kind: 'altar', verbs: ['use'] } })
  const snapshot = (sceneKey, doors, props, loot = []) => sceneAudioSnapshot({ sceneKey, map: map(doors, props), lootContainers: loot })
  const keys = (cues) => cues.map((cue) => cue.key)

  const before = snapshot('c|tavern|0', [door('d1', 'closed'), door('d2', 'open'), door('d3', 'locked'), door('d4', 'locked')],
    [chest('p1', 'closed'), chest('p2', 'open'), altar('p3', 'idle')],
    [{ id: 'corpse-1', item_count: 3, status: 'available', x: 2, y: 2 }, { id: 'corpse-2', item_count: 2, status: 'available', x: 1, y: 1 }])
  assert.deepEqual(sceneActionAudioCues(null, before), [], 'первый снимок ничего не объявляет')
  assert.deepEqual(sceneActionAudioCues(before, before), [])

  const after = snapshot('c|tavern|0', [door('d1', 'open'), door('d2', 'closed'), door('d3', 'closed'), door('d4', 'broken'), door('d5', 'open')],
    [chest('p1', 'open'), chest('p2', 'taken'), altar('p3', 'used'), chest('p4', 'open')],
    [{ id: 'corpse-1', item_count: 1, status: 'available', x: 2, y: 2 }, { id: 'corpse-3', item_count: 4, status: 'available', x: 0, y: 0 }])
  const cues = sceneActionAudioCues(before, after)
  assert.deepEqual(keys(cues), ['door:open', 'door:close', 'door:unlock', 'door:break', 'chest:open', 'loot:take', 'loot:take', 'loot:take'])
  assert.deepEqual(cues[0].point, { x: 3, y: 4 })
  assert.deepEqual(cues.map((cue) => cue.id).slice(5), ['prop:p2', 'loot:corpse-1', 'loot:corpse-2'])

  // Новый этаж или место — не перемена.
  const elsewhere = snapshot('c|tavern|1', [door('d1', 'open')], [chest('p1', 'open')])
  assert.deepEqual(sceneActionAudioCues(before, elsewhere), [])
  // Опустошённый раньше контейнер не звучит ещё раз.
  const emptied = snapshot('c|tavern|0', [], [], [{ id: 'corpse-1', item_count: 0, status: 'emptied', x: 2, y: 2 }])
  assert.deepEqual(sceneActionAudioCues(emptied, snapshot('c|tavern|0', [], [], [])), [])
})

test('начало своего хода: только переход очереди к своему герою в бою', () => {
  const base = { previousActorId: 'goblin', actorId: 'hero-1', combatActive: true, controlledActorIds: ['hero-1'] }
  assert.equal(turnStartAudioKey(base), 'turn:start')
  assert.equal(turnStartAudioKey({ ...base, actorId: 'hero-2' }), null, 'чужой герой')
  assert.equal(turnStartAudioKey({ ...base, combatActive: false }), null, 'вне боя')
  assert.equal(turnStartAudioKey({ ...base, previousActorId: 'hero-1' }), null, 'тот же ход')
  assert.equal(turnStartAudioKey({ ...base, previousActorId: null }), null, 'первый снимок кампании')
})

test('манифест: каждый id раздела actions есть в clips, ключи — из словаря', () => {
  const manifest = JSON.parse(readFileSync(join(repositoryRoot, 'public/assets/audio/combat/manifest.json'), 'utf8'))
  const actions = manifest.actions ?? {}
  assert.equal(typeof actions, 'object')
  assert.ok(!Array.isArray(actions))
  for (const [key, value] of Object.entries(actions)) {
    assert.ok(ACTION_AUDIO_KEYS.includes(key), `ключ ${key} вне словаря src/action-audio.ts`)
    const ids = Array.isArray(value) ? value : [value]
    assert.ok(ids.length, `${key}: пустой список`)
    for (const clipId of ids) assert.ok(manifest.clips[clipId]?.url, `${key} ссылается на отсутствующий клип ${clipId}`)
  }
})
