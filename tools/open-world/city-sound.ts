import { precipitation, thunder } from './weather'
import { buildings, inside, type Building } from './buildings'
import { harborDistance } from './harbor'
import { bridgeAt, roadDistance } from './terrain'
import { stormbergPaving } from './terrain-paving'
import { places } from './world'
import { toWorld, toAtlas } from './world-space'

const capital = places.find(p => p.id === 'astohan-stormberg')!
const forges = buildings.filter(b => b.kind === 'forge')
const markets = [-45, 0, 45].map(dx => ({ x: capital.x + dx, z: capital.z }))
const surfaces = { stone: 4, wood: 4, earth: 3, grass: 4 }

// Положение ноги приходит с модели в метрах сцены, покрытия заданы на атласе.
export function stepSurface(u: number, v: number) {
  const [x,z]=toAtlas(u,v)
  const room = inside(x, z)
  if (room) return ['court', 'prison', 'temple', 'palace', 'forge'].includes(room.kind) ? 'stone' : 'wood'
  if (bridgeAt(x, z)) return 'wood'
  if (stormbergPaving(x - capital.x, z - capital.z) >= 0) return 'stone'
  return roadDistance(x, z) < 3 ? 'earth' : 'grass'
}

// Панораму и громкость считаем в одной системе с положением камеры.
export function soundListener(atlasX:number,atlasZ:number) {
  const [x,z]=toWorld(atlasX,atlasZ)
  const [cityX,cityZ]=toWorld(capital.x,capital.z)
  const distance=(point:{x:number,z:number})=>{
    const [u,v]=toWorld(point.x,point.z)
    return Math.hypot(u-x,v-z)
  }
  // Набережная и столица образуют единую площадку без растяжения.
  return {x:capital.x+x-cityX,z:capital.z+z-cityZ,distance}
}

function near(distance: number, radius: number) {
  const u = Math.max(0, 1 - distance / radius)
  return u * u * (3 - 2 * u)
}

// У дождя и дальнего грома общий источник шума и разные полосы частот.
// Создаём его только при первых осадках с включённым звуком.
function weatherAudio(ctx: AudioContext, master: GainNode) {
  const noise = ctx.createBuffer(2, 4 * ctx.sampleRate, ctx.sampleRate)
  for (let channel = 0; channel < 2; channel++) {
    const data = noise.getChannelData(channel)
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1
  }
  const source = ctx.createBufferSource()
  source.buffer = noise
  source.loop = true
  function band(type: BiquadFilterType, hz: number) {
    const filter = ctx.createBiquadFilter(), gain = ctx.createGain()
    filter.type = type
    filter.frequency.value = hz
    gain.gain.value = 0
    source.connect(filter).connect(gain).connect(master)
    return gain.gain
  }
  const shower = band('bandpass', 1780), rumble = band('lowpass', 135)
  source.start()
  return (indoors: boolean) => {
    const now = ctx.currentTime
    shower.setTargetAtTime(precipitation.value * (indoors ? .009 : .038), now, .24)
    rumble.setTargetAtTime(thunder.value * (indoors ? .12 : .32), now, .07)
  }
}

// Записи из игрового каталога. До нажатия V нет ни контекста, ни загрузки.
function mixer(ctx: AudioContext) {
  const pending = new AbortController()
  const master = ctx.createGain()
  master.gain.value = 0
  master.connect(ctx.destination)
  const clips = new Map<string, AudioBuffer>()
  async function load(key: string) {
    try {
      const file = await fetch('/assets/audio/' + key + '.ogg', { signal: pending.signal })
      if (!file.ok) return
      const buffer = await ctx.decodeAudioData(await file.arrayBuffer())
      if (!pending.signal.aborted) return buffer
    } catch { /* Отсутствие одной записи не мешает остальным. */ }
  }
  function cache(key: string) {
    void load(key).then(buffer => { if (buffer) clips.set(key, buffer) })
  }
  for (const [kind, count] of Object.entries(surfaces)) {
    for (let i = 1; i <= count; i++) cache('actions/action-step-' + kind + '-' + i)
  }
  const water = ['combat/spell-water-cast', 'combat/spell-water-impact']
  const iron = 'combat/attack-blunt-impact', latch = 'actions/action-door-unlock-1'
  for (const key of [...water, iron, latch]) cache(key)

  function layer(key: string) {
    const gain = ctx.createGain()
    gain.gain.value = 0
    const pan = ctx.createStereoPanner()
    gain.connect(pan).connect(master)
    let requested = false, playing = false, level = 0, side = 0
    return (volume: number, position = 0) => {
      if (!requested && volume > .001) {
        requested = true
        void load('ambience/' + key).then(buffer => {
          if (!buffer || pending.signal.aborted) return
          const player = ctx.createBufferSource()
          player.buffer = buffer
          player.loop = true
          player.connect(gain)
          player.start()
          playing = true
          gain.gain.setTargetAtTime(level, ctx.currentTime, .43)
        })
      }
      if (Math.abs(level - volume) > .001 || (!volume && level)) {
        level = volume
        if (playing) gain.gain.setTargetAtTime(level, ctx.currentTime, .43)
      }
      if (Math.abs(position - side) > .015) {
        side = position
        pan.pan.setTargetAtTime(side, ctx.currentTime, .14)
      }
    }
  }
  const plaza = layer('settlement'), room = layer('building'), outdoors = layer('road')

  function play(key: string, volume: number, side: number, rate: number) {
    const buffer = clips.get(key)
    if (!buffer || volume < .001) return
    const player = ctx.createBufferSource(), gain = ctx.createGain(), pan = ctx.createStereoPanner()
    player.buffer = buffer
    player.playbackRate.value = rate
    gain.gain.value = volume
    pan.pan.value = side
    player.connect(gain).connect(pan).connect(master)
    player.start()
  }

  let previous = 0
  function step(x: number, z: number, run: number, foot: number) {
    const kind = stepSurface(x, z), count = surfaces[kind]
    let sample = 1 + Math.floor(Math.random() * count)
    if (sample === previous) sample = sample % count + 1
    previous = sample
    const level = kind === 'stone' || kind === 'wood' ? .115 : .16
    play('actions/action-step-' + kind + '-' + sample, level * (1 + .55 * run), foot * .09, .94 + Math.random() * .1)
  }

  let weather: ReturnType<typeof weatherAudio> | undefined
  let nextWave = 0, nextHit = 0, blows = 0, lastMix = -1
  function update(atlasX: number, atlasZ: number, yaw: number, interior?: Building) {
    const now = ctx.currentTime
    if (now - lastMix < .08) return
    lastMix = now
    if (!weather && precipitation.value > .001) weather = weatherAudio(ctx, master)
    weather?.(!!interior)
    const rightX = Math.cos(yaw), rightZ = Math.sin(yaw)
    function pan(dx: number, dz: number) {
      return .8 * (rightX * dx + rightZ * dz) / Math.max(3, Math.hypot(dx, dz))
    }
    const {x,z,distance}=soundListener(atlasX,atlasZ)
    const market = markets.reduce((a, b) => distance(a) < distance(b) ? a : b)
    const crowd = near(distance(market), 42)
    const city = near(distance(capital), capital.radius * 1.65)
    const quay = near(harborDistance(x, z), 37)
    const outside = interior ? .12 : 1
    plaza((.105 * city + .165 * crowd) * outside, pan(market.x - x, market.z - z) * .32)
    outdoors((.12 * (1 - city) + .04 * quay) * outside)
    room(interior ? .19 : 0)

    // Борта лодок попеременно слева и справа от настила. Разные длины
    // пауз и скорость записи не дают плеску совпадать с ритмом шагов.
    if (quay > .02 && now >= nextWave) {
      const dx = 1200 + Math.random() * 18 - x
      const dz = capital.z + Math.random() * 22 - 11 - z
      play(water[Math.floor(Math.random() * 2)], (.075 + .06 * Math.random()) * quay * outside,
        pan(dx, dz), .57 + .22 * Math.random())
      nextWave = now + 1.65 + Math.random() * 2.45
    }
    if (now < nextHit || !forges.length) return
    const forge = forges.reduce((a, b) => distance(a) < distance(b) ? a : b)
    const strength = near(distance(forge), 23) * (interior === forge ? 1 : outside)
    if (strength < .025) { blows = 0; return }
    // Наковальня стоит у левой стены мастерской.
    const side = forge.width / 2 - 1.6
    const [fx,fz]=toWorld(forge.x,forge.z),[u,v]=toWorld(atlasX,atlasZ)
    const direction = pan(fx - u - side * Math.cos(forge.yaw), fz - v + side * Math.sin(forge.yaw))
    if (!blows) blows = 2 + Math.floor(Math.random() * 3)
    const rate = .89 + Math.random() * .13
    play(iron, .052 * strength, direction, rate)
    play(latch, .048 * strength, direction, rate * 1.13)
    nextHit = now + (--blows ? .67 + Math.random() * .21 : 4 + Math.random() * 5)
  }

  let pause: number | undefined
  function volume(level: number) {
    window.clearTimeout(pause)
    if (level) void ctx.resume().catch(() => {})
    master.gain.setTargetAtTime(level, ctx.currentTime, level ? .12 : .025)
    if (!level) pause = window.setTimeout(() => { void ctx.suspend().catch(() => {}) }, 200)
  }
  function dispose() {
    window.clearTimeout(pause)
    pending.abort()
    clips.clear()
    void ctx.close().catch(() => {})
  }
  return { update, step, volume, dispose }
}

export function createCitySound() {
  let audio: ReturnType<typeof mixer> | undefined
  let enabled = false, quiet = false
  function sync() { audio?.volume(!enabled || document.hidden ? 0 : quiet ? .15 : 1) }
  function setSound(on: boolean) {
    if (listeners.signal.aborted) return
    if (on && !audio) {
      try { audio = mixer(new AudioContext({ sampleRate: 24000 })) }
      catch { return }
    }
    enabled = on
    sync()
  }
  function update(x: number, z: number, yaw: number, room: Building | undefined, muted: boolean) {
    if (quiet !== muted) { quiet = muted; sync() }
    if (enabled && !document.hidden) audio?.update(x, z, yaw, room)
  }
  function step(x: number, z: number, run: number, foot: number) {
    if (enabled && !quiet && !document.hidden) audio?.step(x, z, run, foot)
  }
  const listeners = new AbortController()
  function dispose() {
    listeners.abort()
    enabled = false
    audio?.dispose()
    audio = undefined
  }
  document.addEventListener('visibilitychange', sync, { signal: listeners.signal })
  window.addEventListener('pagehide', event => { if (!event.persisted) dispose() }, { signal: listeners.signal })
  return { update, step, setSound, dispose }
}
