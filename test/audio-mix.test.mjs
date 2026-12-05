// Раздельные музыка и эффекты (решение владельца 5 декабря 2026).
//
// Музыка — петля места и музыка мастеров (`src/atmosphere-audio.ts`,
// `src/screen-music.ts`), эффекты — бой, заклинания и звуки действий
// (`src/combat-audio.ts`). У каждого своя громкость и свой «без звука»;
// по умолчанию музыка молчит, эффекты звучат тихо. Плашка выбора звука
// показывается один раз при входе в комнату, кнопки «Проверить» играют
// существующие записи. Синтеза нет: проверка — тот же буфер записи.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'

import { compileClientModules, repositoryRoot } from './kit/client-ts.mjs'

const { modules: [atmosphere, combat] } = await compileClientModules(['src/atmosphere-audio.ts', 'src/combat-audio.ts'], { prefix: 'audio-mix-' })
const {
  ATMOSPHERE_SETTINGS_KEY, LEGACY_ATMOSPHERE_SETTINGS_KEY, LEGACY_COMBAT_EFFECTS_VOLUME_KEY, DEFAULT_ATMOSPHERE_SETTINGS,
  normalizeAtmosphereSettings, migrateLegacyAtmosphereSettings, loadAtmosphereSettings, saveAtmosphereSettings,
  shouldShowAudioMixerIntro, createAtmosphereAudio, ATMOSPHERE_MOODS, ATMOSPHERE_MOOD_LABELS,
} = atmosphere
const { createCombatAudio, combatAudioPreviewClipIds, DEFAULT_COMBAT_AUDIO_SETTINGS, normalizeCombatAudioSettings } = combat

class FakeParam {
  constructor(value = 0) { this.value = value; this.events = [] }
  cancelScheduledValues(at) { this.events.push(['cancel', at]) }
  setValueAtTime(value, at) { this.value = value; this.events.push(['set', value, at]) }
  linearRampToValueAtTime(value, at) { this.events.push(['ramp', value, at]) }
  setTargetAtTime(value, at, constant) { this.events.push(['target', value, at, constant]) }
}

class FakeGain {
  constructor() { this.gain = new FakeParam() }
  connect(destination) { return destination }
  disconnect() {}
}

class FakeSource {
  constructor() { this.listeners = new Map(); this.starts = []; this.stops = []; this.playbackRate = new FakeParam(1) }
  connect(destination) { return destination }
  disconnect() {}
  addEventListener(name, listener) { this.listeners.set(name, listener) }
  start(when) { this.starts.push(when) }
  stop(when) { this.stops.push(when) }
}

class FakeContext {
  constructor() { this.state = 'suspended'; this.currentTime = 5; this.destination = {}; this.gains = []; this.sources = []; this.decoded = 0 }
  createGain() { const gain = new FakeGain(); this.gains.push(gain); return gain }
  createBufferSource() { const source = new FakeSource(); this.sources.push(source); return source }
  async decodeAudioData() { this.decoded += 1; return { duration: 30 } }
  async resume() { this.state = 'running' }
  async close() { this.state = 'closed' }
}

const memoryStorage = (entries = {}) => {
  const values = new Map(Object.entries(entries))
  return { values, getItem: (key) => values.get(key) ?? null, setItem: (key, value) => values.set(key, String(value)) }
}

/** Сеть петель: адреса запросов и ответ «есть запись» или 404. */
function fakeFetch(ok = true) {
  const requests = []
  globalThis.fetch = async (url) => {
    requests.push(String(url))
    return ok ? { ok: true, status: 200, arrayBuffer: async () => new ArrayBuffer(8) } : { ok: false, status: 404 }
  }
  return requests
}

const close = (actual, expected, message) => assert.ok(Math.abs(actual - expected) < 1e-9, `${message}: ${actual} ≠ ${expected}`)
const targets = (bus) => bus.gain.events.filter((event) => event[0] === 'target')

test('по умолчанию музыка выключена, эффекты звучат тихо, плашка ещё не закрыта', () => {
  assert.deepEqual({ ...DEFAULT_ATMOSPHERE_SETTINGS }, {
    ambientVolume: .28, muted: true, effectsVolume: .25, effectsMuted: false, mixerIntroDone: false,
  })
  // Около трети прежней громкости эффектов (0.72), которую слышал включивший звук.
  assert.ok(DEFAULT_ATMOSPHERE_SETTINGS.effectsVolume / .72 >= .3 && DEFAULT_ATMOSPHERE_SETTINGS.effectsVolume / .72 <= .36)
  assert.deepEqual(normalizeAtmosphereSettings(null), { ...DEFAULT_ATMOSPHERE_SETTINGS })
  assert.deepEqual(loadAtmosphereSettings(memoryStorage()), { ...DEFAULT_ATMOSPHERE_SETTINGS })
  assert.equal(shouldShowAudioMixerIntro(loadAtmosphereSettings(memoryStorage())), true)
  // Движок эффектов сам по себе тоже звучит тихо, а не молчит.
  assert.deepEqual({ ...DEFAULT_COMBAT_AUDIO_SETTINGS }, { muted: false, effectsVolume: .25 })
  assert.deepEqual(normalizeCombatAudioSettings({}), { muted: false, effectsVolume: .25 })
})

test('normalizeAtmosphereSettings хранит effectsVolume и раздельные выключатели', () => {
  assert.deepEqual(normalizeAtmosphereSettings({ ambientVolume: .6, muted: false, effectsVolume: .4, effectsMuted: true, mixerIntroDone: true }), {
    ambientVolume: .6, muted: false, effectsVolume: .4, effectsMuted: true, mixerIntroDone: true,
  })
  // Мусор и выход за пределы: громкости в [0, 1], флаги — только явное true/false.
  assert.deepEqual(normalizeAtmosphereSettings({ ambientVolume: 7, muted: 'нет', effectsVolume: -1, effectsMuted: 'да', mixerIntroDone: 1 }), {
    ambientVolume: 1, muted: true, effectsVolume: 0, effectsMuted: false, mixerIntroDone: false,
  })
  assert.equal(normalizeAtmosphereSettings({ effectsVolume: 'громко' }).effectsVolume, .25)
  assert.equal(normalizeAtmosphereSettings([1, 2]).effectsVolume, .25)
})

test('прежний общий переключатель переходит в настройки музыки, плашку видят все', () => {
  // Прежний игрок включал звук и сдвинул фон: музыка остаётся включённой на его громкости.
  const enabled = memoryStorage({ [LEGACY_ATMOSPHERE_SETTINGS_KEY]: JSON.stringify({ ambientVolume: .6, muted: false }) })
  assert.deepEqual(loadAtmosphereSettings(enabled), {
    ambientVolume: .6, muted: false, effectsVolume: .25, effectsMuted: false, mixerIntroDone: false,
  })
  // Прежний игрок со звуком «по умолчанию выключен»: музыка молчит, эффекты теперь тихо звучат.
  const silent = memoryStorage({ [LEGACY_ATMOSPHERE_SETTINGS_KEY]: JSON.stringify({ ambientVolume: .28, muted: true }) })
  assert.deepEqual(loadAtmosphereSettings(silent), { ...DEFAULT_ATMOSPHERE_SETTINGS })
  // Сдвинутая игроком громкость «Звуков боя» переносится, прежнее значение по умолчанию — нет.
  assert.equal(migrateLegacyAtmosphereSettings({ muted: true }, '0.5').effectsVolume, .5)
  assert.equal(migrateLegacyAtmosphereSettings({ muted: true }, '0.72').effectsVolume, .25)
  assert.equal(migrateLegacyAtmosphereSettings({ muted: true }, 'мусор').effectsVolume, .25)
  const combatOnly = memoryStorage({ [LEGACY_COMBAT_EFFECTS_VOLUME_KEY]: '0.4' })
  assert.equal(loadAtmosphereSettings(combatOnly).effectsVolume, .4)
  // Поле effectsVolume первой версии — громкость удалённого синтеза — не переносится.
  assert.equal(migrateLegacyAtmosphereSettings({ ambientVolume: .5, muted: false, effectsVolume: .9 }).effectsVolume, .25)
  // Вторая версия важнее первой: переход делается один раз.
  const both = memoryStorage({
    [LEGACY_ATMOSPHERE_SETTINGS_KEY]: JSON.stringify({ ambientVolume: .9, muted: false }),
    [ATMOSPHERE_SETTINGS_KEY]: JSON.stringify({ ambientVolume: .1, muted: true, effectsVolume: .3, effectsMuted: false, mixerIntroDone: true }),
  })
  assert.deepEqual(loadAtmosphereSettings(both), { ambientVolume: .1, muted: true, effectsVolume: .3, effectsMuted: false, mixerIntroDone: true })
  // Битая запись второй версии не роняет загрузку.
  const broken = memoryStorage({ [ATMOSPHERE_SETTINGS_KEY]: '{нет' })
  assert.deepEqual(loadAtmosphereSettings(broken), { ...DEFAULT_ATMOSPHERE_SETTINGS })
})

test('плашка показывается один раз: «Готово» запоминается в localStorage', () => {
  const storage = memoryStorage({ [LEGACY_ATMOSPHERE_SETTINGS_KEY]: JSON.stringify({ ambientVolume: .5, muted: false }) })
  const first = loadAtmosphereSettings(storage)
  assert.equal(shouldShowAudioMixerIntro(first), true, 'прежний игрок видит плашку')
  // Подбор громкости без «Готово» плашку не закрывает.
  const tuned = saveAtmosphereSettings({ ...first, effectsVolume: .35 }, storage)
  assert.equal(shouldShowAudioMixerIntro(loadAtmosphereSettings(storage)), true)
  saveAtmosphereSettings({ ...tuned, mixerIntroDone: true }, storage)
  const reloaded = loadAtmosphereSettings(storage)
  assert.equal(shouldShowAudioMixerIntro(reloaded), false, 'после перезагрузки плашки нет')
  assert.deepEqual(reloaded, { ambientVolume: .5, muted: false, effectsVolume: .35, effectsMuted: false, mixerIntroDone: true })
  assert.ok(storage.values.has(ATMOSPHERE_SETTINGS_KEY))
})

const effectsManifest = {
  version: 1,
  clips: {
    'attack-sword-impact': { url: '/assets/audio/combat/attack-sword-impact.ogg' },
    'sig-lightning-bolt-impact': { url: '/assets/audio/combat/sig-lightning-bolt-impact.ogg' },
    door: { url: '/assets/audio/combat/door.ogg' },
  },
  profiles: {
    'attack:slash': { impact: ['attack-sword-impact'] },
    'spell-id:lightning-bolt': { impact: ['sig-lightning-bolt-impact'] },
  },
  actions: { 'door:open': ['door'] },
}

async function effectsHarness(settings) {
  const context = new FakeContext()
  const loaded = []
  const audio = createCombatAudio({
    ...settings, manifest: effectsManifest, audioContextFactory: () => context,
    loader: async (url) => { loaded.push(url); return { duration: .6, url } },
  })
  return { audio, context, loaded, bus: () => context.gains[0] }
}

test('эффекты слышны при выключенной музыке, музыка — при выключенных эффектах', async () => {
  fakeFetch(true)
  // Музыка выключена, эффекты включены: шина фона молчит, дверь звучит.
  const silentMusic = createAtmosphereAudio({ settings: { ...DEFAULT_ATMOSPHERE_SETTINGS }, storage: null, audioContextFactory: () => new FakeContext() })
  await silentMusic.unlock()
  const effects = await effectsHarness({ volume: .25, muted: false })
  await effects.audio.unlock()
  assert.equal(await effects.audio.playAction('door:open'), true, 'эффект звучит без музыки')
  assert.equal(effects.bus().gain.value, .25, 'шина эффектов на своей громкости')
  assert.equal(silentMusic.getSettings().muted, true)
  await effects.audio.dispose()
  await silentMusic.dispose()

  // Музыка включена, эффекты выключены: фон звучит на своей громкости, дверь молчит.
  const musicContext = new FakeContext()
  const music = createAtmosphereAudio({ settings: { ...DEFAULT_ATMOSPHERE_SETTINGS, muted: false, ambientVolume: .5, effectsMuted: true }, storage: null, audioContextFactory: () => musicContext })
  await music.unlock()
  close(targets(musicContext.gains[0]).at(-1)[1], .5, 'фон на своей громкости')
  const mutedEffects = await effectsHarness({ volume: .25, muted: true })
  await mutedEffects.audio.unlock()
  assert.equal(await mutedEffects.audio.playAction('door:open'), false, 'выключенные эффекты молчат')
  assert.equal(mutedEffects.bus().gain.value, 0)
  await mutedEffects.audio.dispose()
  await music.dispose()
})

test('«Проверить» у эффектов: запись удара на выбранной громкости, даже если эффекты выключены', async () => {
  // Порядок записей проверки и круговой перебор при повторном нажатии.
  assert.deepEqual(combatAudioPreviewClipIds(effectsManifest, 0), ['attack-sword-impact', 'sig-lightning-bolt-impact'])
  assert.deepEqual(combatAudioPreviewClipIds(effectsManifest, 1), ['sig-lightning-bolt-impact', 'attack-sword-impact'])
  assert.deepEqual(combatAudioPreviewClipIds({ version: 1, clips: {}, profiles: {} }), [])
  // В настоящем манифесте все три записи проверки есть.
  const manifest = JSON.parse(readFileSync(join(repositoryRoot, 'public/assets/audio/combat/manifest.json'), 'utf8'))
  assert.equal(combatAudioPreviewClipIds(manifest).length, 3)

  const { audio, context, loaded, bus } = await effectsHarness({ volume: .3, muted: true })
  assert.equal(await audio.preview(), true, 'проверка сама разблокирует контекст')
  assert.equal(context.state, 'running')
  assert.deepEqual(loaded, ['/assets/audio/combat/attack-sword-impact.ogg'])
  assert.equal(context.sources.length, 1)
  assert.deepEqual(context.sources[0].starts, [5])
  const sets = bus().gain.events.filter((event) => event[0] === 'set')
  assert.equal(sets.at(-2)[1], .3, 'шина открыта на выбранную громкость')
  assert.equal(sets.at(-1)[1], 0, 'и закрыта после записи')
  // Конец записи: 0,6 с с разбросом скорости повтора (±5 %) и запасом 50 мс.
  assert.ok(sets.at(-1)[2] > 5 + .55 && sets.at(-1)[2] < 5 + .7, `момент закрытия — конец записи: ${sets.at(-1)[2]}`)
  // Игровые эффекты при этом по-прежнему молчат.
  assert.equal(await audio.playAction('door:open'), false)
  // Второе нажатие — другая запись.
  assert.equal(await audio.preview(), true)
  assert.equal(loaded.at(-1), '/assets/audio/combat/sig-lightning-bolt-impact.ogg')
  // «Без звука» посреди проверки глушит сразу.
  audio.setMuted(true)
  assert.equal(bus().gain.events.at(-1)[1], 0)
  await audio.dispose()

  const missing = createCombatAudio({ muted: false, manifest: { version: 1, clips: {}, profiles: {} }, audioContextFactory: () => new FakeContext(), loader: async () => ({ duration: .5 }) })
  assert.equal(await missing.preview(), false, 'без записи проверка честно сообщает о неудаче')
  await missing.dispose()
})

test('«Проверить» у музыки: несколько секунд петли места при выключенной музыке', async () => {
  const requests = fakeFetch(true)
  const context = new FakeContext()
  const audio = createAtmosphereAudio({ settings: { ...DEFAULT_ATMOSPHERE_SETTINGS, ambientVolume: .4 }, storage: null, audioContextFactory: () => context })
  audio.setMood('forest')
  assert.equal(await audio.preview(4), true)
  assert.deepEqual(requests, ['/assets/audio/ambience/forest.ogg'], 'играет запись места, а не синтез')
  assert.equal(context.decoded, 1)
  const loop = context.sources.at(-1)
  assert.equal(loop.loop, true)
  assert.deepEqual(loop.starts, [5])
  const bus = context.gains[0]
  const scheduled = targets(bus)
  close(scheduled.at(-2)[1], .4, 'фон на выбранной громкости')
  assert.equal(scheduled.at(-1)[1], 0, 'после проверки — снова тишина')
  close(scheduled.at(-1)[2], 9, 'через четыре секунды')
  assert.equal(audio.getSettings().muted, true, 'проверка не включает музыку')
  // Ползунок во время проверки слышен сразу, и конец проверки сохраняется.
  audio.setAmbientVolume(.6)
  close(targets(bus).at(-2)[1], .6, 'новая громкость')
  assert.equal(targets(bus).at(-1)[1], 0)
  // «Без звука» во время проверки глушит сразу.
  audio.setMuted(true)
  assert.equal(targets(bus).at(-1)[1], 0)
  close(targets(bus).at(-1)[2], 5, 'сразу, а не в конце проверки')
  await audio.dispose()

  fakeFetch(false)
  const failed = createAtmosphereAudio({ settings: { ...DEFAULT_ATMOSPHERE_SETTINGS }, storage: null, audioContextFactory: () => new FakeContext() })
  assert.equal(await failed.preview(), false, 'запись не загрузилась — проверка это говорит')
  await failed.dispose()
  for (const mood of ATMOSPHERE_MOODS) assert.ok(ATMOSPHERE_MOOD_LABELS[mood], mood)
})

test('App: эффекты слушают свои ручки, плашка стоит в комнате, озвучку рассказчика ручки не трогают', () => {
  const app = readFileSync(join(repositoryRoot, 'src/App.tsx'), 'utf8')
  assert.match(app, /createCombatAudio\(\{ volume: atmosphereSettings\.effectsVolume, muted: atmosphereSettings\.effectsMuted/u)
  assert.match(app, /combatAudio\.setMuted\(atmosphereSettings\.effectsMuted\)/u)
  assert.doesNotMatch(app, /combatAudio\??\.setMuted\(atmosphereSettings\.muted\)/u, 'музыка не глушит эффекты')
  assert.doesNotMatch(app, /skazanie-combat-effects-volume-v1/u, 'громкость эффектов живёт в общих настройках')
  assert.match(app, /view === 'room' && !campaignsOpen && !creatingPlayerId && shouldShowAudioMixerIntro\(atmosphereSettings\) && <AudioMixerIntro/u)
  assert.match(app, /onDone=\{\(\) => updateAudioSettings\(\{ mixerIntroDone: true \}\)\}/u)
  // Движок фона не пишет в localStorage сам — иначе затёр бы выбор эффектов.
  assert.match(app, /createAtmosphereAudio\(\{ settings: atmosphereSettings, storage: null \}\)/u)
  const speech = readFileSync(join(repositoryRoot, 'src/narration-speech.ts'), 'utf8')
  assert.doesNotMatch(speech, /atmosphere|effectsVolume|ambientVolume/u)
  const mixer = readFileSync(join(repositoryRoot, 'src/AudioMixer.tsx'), 'utf8')
  assert.doesNotMatch(mixer, /createOscillator|OscillatorNode/u, 'синтеза нет')
  assert.match(mixer, /data-sound="none" disabled=\{status === 'loading'\} onClick=\{onPreview\}/u, 'кнопка проверки не щёлкает поверх записи')
})
