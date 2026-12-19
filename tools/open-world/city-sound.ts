import { precipitation, thunder } from './weather'
import { buildings, inside, type Building } from './buildings'
import { harborDistance } from './harbor'
import { bridgeAt, roadDistance } from './terrain'
import { stormbergPaving } from './terrain-paving'
import { places } from './world'
import { toWorld, toAtlas } from './world-space'

const capital = places.find(p => p.id === 'astohan-stormberg')!
const forges = buildings.filter(b => b.kind === 'forge')
const mill = buildings.find(b => b.model === 'Mill')
type WorldPoint = { x: number, z: number }
type SceneSounds = { caravan?: { cart: WorldPoint, horse: WorldPoint }, fire?: WorldPoint, upstairs?: boolean }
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
  async function load(key: string, signal = pending.signal) {
    try {
      const file = await fetch('/assets/audio/' + key + '.ogg', { signal })
      if (!file.ok) return
      const buffer = await ctx.decodeAudioData(await file.arrayBuffer())
      if (!signal.aborted) return buffer
    } catch { /* Отсутствие одной записи не мешает остальным. */ }
  }
  function cache(key: string) {
    void load(key).then(buffer => { if (buffer) clips.set(key, buffer) })
  }
  for (const [kind, count] of Object.entries(surfaces)) {
    for (let i = 1; i <= count; i++) cache('actions/action-step-' + kind + '-' + i)
  }
  // Огибающая самой записи независима от перемещения слушателя.
  let nearby = new AbortController()
  const stops: Array<() => void> = []
  function local(key: string, gap: number, spread: number) {
    const gain = ctx.createGain(), pan = ctx.createStereoPanner()
    gain.gain.value = 0
    gain.connect(pan).connect(master)
    let buffer: AudioBuffer | undefined, source: AudioBufferSourceNode | undefined
    let level = 0, side = 0, next = 0, loading = false, last = -Infinity
    stops.push(() => {
      level = 0
      gain.gain.setTargetAtTime(0, ctx.currentTime, .02)
      buffer = undefined
      source?.stop(ctx.currentTime + .15)
      source = undefined
      next = 0
    })
    return (volume: number, position: number) => {
      const now = ctx.currentTime
      if (volume < .002) volume = 0
      if (level !== volume) {
        level = volume
        gain.gain.setTargetAtTime(level, now, .16)
      }
      if (!level) {
        if (now - last > 12) buffer = undefined
        return
      }
      last = now
      if (Math.abs(side - position) > .015) {
        side = position
        pan.pan.setTargetAtTime(side, now, .12)
      }
      if (loading || now < next) return
      if (!buffer) {
        loading = true
        const {signal} = nearby
        void load('places/' + key, signal).then(clip => {
          loading = false
          if (signal.aborted) return
          if (!clip) next = ctx.currentTime + 60
          else if (level && !pending.signal.aborted) buffer = clip
        })
        return
      }
      const player = ctx.createBufferSource(), envelope = ctx.createGain()
      player.buffer = buffer
      const rate = .97 + Math.random() * .06
      player.playbackRate.value = rate
      const end = now + buffer.duration / rate, fade = Math.min(.25, (end - now) / 3)
      envelope.gain.setValueAtTime(0, now)
      envelope.gain.linearRampToValueAtTime(1, now + fade)
      envelope.gain.setValueAtTime(1, end - fade)
      envelope.gain.linearRampToValueAtTime(0, end)
      player.connect(envelope).connect(gain)
      player.onended = () => {
        envelope.disconnect()
        if (source === player) source = undefined
      }
      source = player
      player.start(now)
      next = end + gap + Math.random() * spread
    }
  }
  const hammer = local('hammer', 6, 11)
  const lake = local('lake', .2, 1), shore = local('shore', 3, 5)
  const gears = local('347628', .4, 1.8), stream = local('156653', .3, 1)
  const cart = local('437092', .5, 1), carriage = local('479797', 1, 2)
  const trot = local('479730', .4, 1), hooves = local('549882', .5, 1)
  const hearth = local('717579', .4, 1), camp = local('220786', .4, 1)
  const guests = local('539811', 1, 3), kitchen = local('707262', .4, 1)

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
  let lastMix = -1
  function update(atlasX: number, atlasZ: number, yaw: number, interior: Building | undefined, scene: SceneSounds) {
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

    const [u,v] = toWorld(atlasX, atlasZ)
    function point(at: WorldPoint | undefined, radius: number) {
      if (!at) return { strength: 0, side: 0 }
      const dx = at.x - u, dz = at.z - v
      return { strength: near(Math.hypot(dx,dz), radius), side: pan(dx,dz) }
    }
    const sea = pan(1216 - x, Math.min(216, Math.max(164,z)) - z)
    lake(.095 * quay * outside, sea * .45)
    shore(.055 * quay * outside, sea)

    const forge = forges.reduce((a, b) => distance(a) < distance(b) ? a : b)
    const offset = forge.width / 2 - 1.6
    const [fx,fz] = toWorld(forge.x,forge.z)
    const anvil = point({x:fx-offset*Math.cos(forge.yaw), z:fz+offset*Math.sin(forge.yaw)}, 22)
    hammer(.105 * anvil.strength * (interior === forge ? 1 : outside), anvil.side)

    if (mill) {
      const [mx,mz] = toWorld(mill.x,mill.z)
      const wheel = point({x:mx,z:mz}, 21)
      gears(.12 * wheel.strength * (interior === mill ? 1 : outside), wheel.side)
      stream(.089 * wheel.strength * outside, pan(mx-u,mz-v-10))
    }
    const tavern = interior?.kind === 'tavern' && !scene.upstairs
    const fire = point(scene.upstairs ? undefined : scene.fire, 10)
    hearth(interior && !tavern ? .09 * fire.strength : 0, fire.side)
    camp(!interior ? .1 * fire.strength : 0, fire.side)
    kitchen(tavern ? .095 * fire.strength : 0, fire.side)
    if (tavern) {
      const [tx,tz] = toWorld(interior.x,interior.z)
      const hall = point({x:tx,z:tz}, 15)
      guests(.08 * hall.strength, hall.side)
    } else guests(0,0)

    // Ближайшая движущаяся упряжка. На брусчатке меняется звук копыт.
    const wagon = point(scene.caravan?.cart, 46), horse = point(scene.caravan?.horse, 24)
    const close = point(scene.caravan?.cart, 23).strength
    const paved = scene.caravan && stepSurface(scene.caravan.horse.x, scene.caravan.horse.z) === 'stone'
    cart(.1 * close * outside, wagon.side)
    carriage(.07 * wagon.strength * (1-close) * outside, wagon.side)
    trot(paved ? 0 : .072 * horse.strength * outside, horse.side)
    hooves(paved ? .072 * horse.strength * outside : 0, horse.side)
  }

  let pause: number | undefined
  function volume(level: number) {
    window.clearTimeout(pause)
    if (level) void ctx.resume().catch(() => {})
    master.gain.setTargetAtTime(level, ctx.currentTime, level ? .12 : .025)
    if (!level) {
      nearby.abort()
      nearby = new AbortController()
      for (const stop of stops) stop()
      pause = window.setTimeout(() => { void ctx.suspend().catch(() => {}) }, 200)
    }
  }
  function dispose() {
    window.clearTimeout(pause)
    pending.abort()
    nearby.abort()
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
  function update(x: number, z: number, yaw: number, room: Building | undefined, muted: boolean, scene: SceneSounds = {}) {
    if (quiet !== muted) { quiet = muted; sync() }
    if (enabled && !document.hidden) audio?.update(x, z, yaw, room, scene)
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
